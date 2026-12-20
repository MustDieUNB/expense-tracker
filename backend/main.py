import csv
import io
import os
import re
import sqlite3
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Literal, Optional

import httpx
import jwt
from fastapi import Depends, FastAPI, File, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field, field_validator

from backend.database import get_db, hash_password, init_db, seed_default_data, verify_password

SECRET_KEY = os.getenv("SECRET_KEY", "").strip()
if not SECRET_KEY:
    raise RuntimeError("Переменная окружения SECRET_KEY не задана. Укажите её в .env или настройках окружения.")

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

security = HTTPBearer(auto_error=False)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="Дневник трат и доходов API", lifespan=lifespan)


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Имя не может состоять только из пробелов")
        return cleaned


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=6, max_length=128)


class CategoryCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    type: Literal["expense", "income"] = "expense"
    color: str = "#3a86ff"
    monthly_limit: Optional[float] = Field(default=None, gt=0)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Название категории не может быть пустым")
        return cleaned

    @field_validator("color")
    @classmethod
    def validate_color(cls, v: str) -> str:
        if not HEX_COLOR_RE.match(v.strip()):
            raise ValueError("Цвет должен быть в формате HEX (#RRGGBB)")
        return v.strip()


class CategoryUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    color: Optional[str] = None
    monthly_limit: Optional[float] = Field(default=None, ge=0)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Название категории не может быть пустым")
        return cleaned

    @field_validator("color")
    @classmethod
    def validate_color(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        if not HEX_COLOR_RE.match(v.strip()):
            raise ValueError("Цвет должен быть в формате HEX (#RRGGBB)")
        return v.strip()


class TransactionCreate(BaseModel):
    amount: float = Field(..., gt=0)
    category_id: int = Field(..., gt=0)
    type: Optional[Literal["expense", "income"]] = None
    date: date
    comment: str = Field(default="", max_length=300)

    @field_validator("comment")
    @classmethod
    def clean_comment(cls, v: str) -> str:
        return v.strip()


class TransactionUpdate(BaseModel):
    amount: Optional[float] = Field(default=None, gt=0)
    category_id: Optional[int] = Field(default=None, gt=0)
    type: Optional[Literal["expense", "income"]] = None
    date: Optional[date] = None
    comment: Optional[str] = Field(default=None, max_length=300)

    @field_validator("comment")
    @classmethod
    def clean_comment(cls, v: Optional[str]) -> Optional[str]:
        return v.strip() if v is not None else None


def create_access_token(user_id: int, token_version: int) -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS)
    payload = {"sub": str(user_id), "ver": token_version, "exp": expire}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Требуется авторизация")
    token = credentials.credentials
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id = int(payload.get("sub", 0))
        token_ver = int(payload.get("ver", 0))
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Недействительный или истёкший токен")

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, name, email, token_version FROM users WHERE id = ?", (user_id,))
        user = cur.fetchone()
    finally:
        conn.close()

    if not user or user["token_version"] != token_ver:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Сессия завершена. Выполните вход снова")

    return dict(user)


@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
def register(data: RegisterRequest):
    email_clean = data.email.strip().lower()
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO users (name, email, password_hash, token_version) VALUES (?, ?, ?, 1)",
            (data.name, email_clean, hash_password(data.password)),
        )
        user_id = cur.lastrowid
        seed_default_data(cur, user_id)
        conn.commit()
    except sqlite3.IntegrityError:
        conn.rollback()
        raise HTTPException(status_code=400, detail="Пользователь с таким email уже зарегистрирован")
    finally:
        conn.close()

    token = create_access_token(user_id, 1)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user_id, "name": data.name, "email": email_clean},
    }


@app.post("/api/auth/login")
def login(data: LoginRequest):
    email_clean = data.email.strip().lower()
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, name, email, password_hash, token_version FROM users WHERE email = ?", (email_clean,))
        user = cur.fetchone()
        if not user or not verify_password(data.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Неверный email или пароль")
        if not user["password_hash"].startswith("pbkdf2_sha256$"):
            cur.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (hash_password(data.password), user["id"]),
            )
            conn.commit()
    finally:
        conn.close()

    token = create_access_token(user["id"], user["token_version"])
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user["id"], "name": user["name"], "email": user["email"]},
    }


@app.post("/api/auth/logout")
def logout_user(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "UPDATE users SET token_version = token_version + 1 WHERE id = ?",
            (current_user["id"],),
        )
        conn.commit()
    finally:
        conn.close()
    return {"status": "logged_out"}


@app.post("/api/auth/change-password")
def change_password(data: ChangePasswordRequest, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT password_hash, token_version FROM users WHERE id = ?", (current_user["id"],))
        row = cur.fetchone()
        if not row or not verify_password(data.old_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Текущий пароль указан неверно")
        new_ver = row["token_version"] + 1
        cur.execute(
            "UPDATE users SET password_hash = ?, token_version = ? WHERE id = ?",
            (hash_password(data.new_password), new_ver, current_user["id"]),
        )
        conn.commit()
    finally:
        conn.close()

    new_token = create_access_token(current_user["id"], new_ver)
    return {"access_token": new_token, "token_type": "bearer", "message": "Пароль успешно изменён"}


@app.get("/api/auth/me")
def get_me(current_user: dict = Depends(get_current_user)):
    return {"id": current_user["id"], "name": current_user["name"], "email": current_user["email"]}


@app.get("/api/categories")
def list_categories(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, name, COALESCE(type, 'expense') AS type, color, monthly_limit
            FROM categories
            WHERE user_id = ?
            ORDER BY id ASC
            """,
            (current_user["id"],),
        )
        return [dict(row) for row in cur.fetchall()]
    finally:
        conn.close()


@app.post("/api/categories", status_code=status.HTTP_201_CREATED)
def create_category(data: CategoryCreate, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT id FROM categories WHERE user_id = ? AND LOWER(name) = LOWER(?) AND type = ?",
            (current_user["id"], data.name, data.type),
        )
        if cur.fetchone():
            raise HTTPException(status_code=400, detail="Категория с таким названием и типом уже существует")
        cur.execute(
            "INSERT INTO categories (user_id, name, type, color, monthly_limit) VALUES (?, ?, ?, ?, ?)",
            (current_user["id"], data.name, data.type, data.color, data.monthly_limit),
        )
        cat_id = cur.lastrowid
        conn.commit()
        return {
            "id": cat_id,
            "name": data.name,
            "type": data.type,
            "color": data.color,
            "monthly_limit": data.monthly_limit,
        }
    finally:
        conn.close()


@app.patch("/api/categories/{category_id}")
def update_category(category_id: int, data: CategoryUpdate, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT id, name, type, color, monthly_limit FROM categories WHERE id = ? AND user_id = ?",
            (category_id, current_user["id"]),
        )
        cat = cur.fetchone()
        if not cat:
            raise HTTPException(status_code=404, detail="Категория не найдена")

        new_name = data.name if data.name is not None else cat["name"]
        new_color = data.color if data.color is not None else cat["color"]
        fields_set = data.model_fields_set
        new_limit = (None if data.monthly_limit == 0 else data.monthly_limit) if "monthly_limit" in fields_set else cat["monthly_limit"]

        cur.execute(
            "SELECT id FROM categories WHERE user_id = ? AND LOWER(name) = LOWER(?) AND type = ? AND id != ?",
            (current_user["id"], new_name, cat["type"], category_id),
        )
        if cur.fetchone():
            raise HTTPException(status_code=400, detail="Категория с таким названием уже существует")

        cur.execute(
            "UPDATE categories SET name = ?, color = ?, monthly_limit = ? WHERE id = ? AND user_id = ?",
            (new_name, new_color, new_limit, category_id, current_user["id"]),
        )
        conn.commit()
        return {
            "id": category_id,
            "name": new_name,
            "type": cat["type"],
            "color": new_color,
            "monthly_limit": new_limit,
        }
    finally:
        conn.close()


@app.delete("/api/categories/{category_id}")
def delete_category(category_id: int, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, name FROM categories WHERE id = ? AND user_id = ?", (category_id, current_user["id"]))
        cat = cur.fetchone()
        if not cat:
            raise HTTPException(status_code=404, detail="Категория не найдена")

        cur.execute(
            "SELECT COUNT(*) AS cnt FROM transactions WHERE category_id = ? AND user_id = ?",
            (category_id, current_user["id"]),
        )
        tx_count = cur.fetchone()["cnt"]
        if tx_count > 0:
            raise HTTPException(
                status_code=400,
                detail=f"Нельзя удалить категорию «{cat['name']}», так как с ней связано операций: {tx_count}. Сначала удалите или перенесите операции.",
            )

        cur.execute("DELETE FROM categories WHERE id = ? AND user_id = ?", (category_id, current_user["id"]))
        conn.commit()
        return {"status": "deleted", "id": category_id}
    finally:
        conn.close()


@app.get("/api/transactions")
def list_transactions(
    type: Optional[Literal["expense", "income"]] = None,
    category_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    search: Optional[str] = None,
    sort: Literal["date_desc", "date_asc", "amount_desc", "amount_asc"] = "date_desc",
    limit: Optional[int] = Query(default=None, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user),
):
    conn = get_db()
    try:
        cur = conn.cursor()
        where = ["t.user_id = ?"]
        params: list = [current_user["id"]]

        if type:
            where.append("COALESCE(t.type, c.type, 'expense') = ?")
            params.append(type)
        if category_id:
            where.append("t.category_id = ?")
            params.append(category_id)
        if date_from:
            where.append("t.date >= ?")
            params.append(date_from.isoformat())
        if date_to:
            where.append("t.date <= ?")
            params.append(date_to.isoformat())
        if search and search.strip():
            where.append("LOWER(COALESCE(t.comment, '')) LIKE ?")
            params.append(f"%{search.strip().lower()}%")

        order_map = {
            "date_desc": "t.date DESC, t.id DESC",
            "date_asc": "t.date ASC, t.id ASC",
            "amount_desc": "t.amount DESC, t.date DESC",
            "amount_asc": "t.amount ASC, t.date DESC",
        }
        where_sql = " AND ".join(where)
        sql = f"""
            SELECT
                t.id,
                t.category_id,
                COALESCE(t.type, c.type, 'expense') AS type,
                t.amount,
                t.date,
                COALESCE(t.comment, '') AS comment,
                c.name AS category_name,
                c.color AS category_color
            FROM transactions t
            INNER JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
            WHERE {where_sql}
            ORDER BY {order_map[sort]}
        """
        if limit is not None:
            sql += " LIMIT ? OFFSET ?"
            params.extend([limit, offset])

        cur.execute(sql, params)
        return [dict(row) for row in cur.fetchall()]
    finally:
        conn.close()


@app.get("/api/transactions/export/csv")
def export_transactions_csv(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                t.date,
                COALESCE(t.type, c.type, 'expense') AS type,
                c.name AS category,
                t.amount,
                COALESCE(t.comment, '') AS comment
            FROM transactions t
            INNER JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
            WHERE t.user_id = ?
            ORDER BY t.date DESC, t.id DESC
            """,
            (current_user["id"],),
        )
        rows = cur.fetchall()
    finally:
        conn.close()

    output = io.StringIO()
    output.write("﻿")
    writer = csv.writer(output, delimiter=";")
    writer.writerow(["date", "type", "category", "amount", "comment"])
    for r in rows:
        writer.writerow([r["date"], r["type"], r["category"], r["amount"], r["comment"]])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=transactions.csv"},
    )


@app.post("/api/transactions/import/csv")
async def import_transactions_csv(file: UploadFile = File(...), current_user: dict = Depends(get_current_user)):
    raw = await file.read()
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Размер CSV-файла не должен превышать 2 МБ")

    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = raw.decode("cp1251")
        except UnicodeDecodeError:
            raise HTTPException(status_code=400, detail="Неподдерживаемая кодировка файла. Используйте UTF-8")

    sample = text[:2048]
    delimiter = ";" if sample.count(";") >= sample.count(",") else ","
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)

    required_cols = {"date", "type", "category", "amount"}
    if not reader.fieldnames or not required_cols.issubset({f.strip().lower() for f in reader.fieldnames if f}):
        raise HTTPException(
            status_code=400,
            detail="CSV должен содержать заголовки: date, type, category, amount (и необязательный comment)",
        )

    conn = get_db()
    imported = 0
    errors = []
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, name, type FROM categories WHERE user_id = ?", (current_user["id"],))
        user_cats = {(r["name"].strip().lower(), r["type"]): r["id"] for r in cur.fetchall()}

        for idx, raw_row in enumerate(reader, start=2):
            row = {(k.strip().lower() if k else ""): (v.strip() if v else "") for k, v in raw_row.items()}
            if not any(row.values()):
                continue

            tx_date_str = row.get("date", "")
            tx_type = row.get("type", "").lower()
            cat_name = row.get("category", "")
            amount_str = row.get("amount", "").replace(",", ".")
            comment = row.get("comment", "")[:300]

            try:
                parsed_date = date.fromisoformat(tx_date_str)
            except ValueError:
                errors.append(f"Строка {idx}: некорректная дата '{tx_date_str}' (ожидается YYYY-MM-DD)")
                continue

            if tx_type not in ("expense", "income"):
                errors.append(f"Строка {idx}: тип должен быть expense или income")
                continue

            try:
                amount_val = float(amount_str)
                if amount_val <= 0:
                    raise ValueError()
            except ValueError:
                errors.append(f"Строка {idx}: некорректная сумма '{amount_str}'")
                continue

            cat_id = user_cats.get((cat_name.lower(), tx_type))
            if not cat_id:
                errors.append(f"Строка {idx}: категория «{cat_name}» ({tx_type}) не найдена в ваших категориях")
                continue

            cur.execute(
                """
                INSERT INTO transactions (user_id, category_id, type, amount, date, comment)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (current_user["id"], cat_id, tx_type, amount_val, parsed_date.isoformat(), comment),
            )
            imported += 1

        conn.commit()
    finally:
        conn.close()

    return {"imported": imported, "errors": errors[:20]}


@app.get("/api/transactions/{transaction_id}")
def get_transaction(transaction_id: int, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                t.id,
                t.category_id,
                COALESCE(t.type, c.type, 'expense') AS type,
                t.amount,
                t.date,
                COALESCE(t.comment, '') AS comment,
                c.name AS category_name,
                c.color AS category_color
            FROM transactions t
            INNER JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
            WHERE t.id = ? AND t.user_id = ?
            """,
            (transaction_id, current_user["id"]),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Операция не найдена")
        return dict(row)
    finally:
        conn.close()


@app.post("/api/transactions", status_code=status.HTTP_201_CREATED)
def create_transaction(data: TransactionCreate, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT id, type, name, color FROM categories WHERE id = ? AND user_id = ?",
            (data.category_id, current_user["id"]),
        )
        cat = cur.fetchone()
        if not cat:
            raise HTTPException(status_code=400, detail="Выбранная категория не найдена среди ваших категорий")

        if data.type and data.type != cat["type"]:
            raise HTTPException(status_code=400, detail="Тип операции не совпадает с типом выбранной категории")

        actual_type = cat["type"]
        cur.execute(
            """
            INSERT INTO transactions (user_id, category_id, type, amount, date, comment)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (current_user["id"], cat["id"], actual_type, data.amount, data.date.isoformat(), data.comment),
        )
        tx_id = cur.lastrowid
        conn.commit()
        return {
            "id": tx_id,
            "category_id": cat["id"],
            "type": actual_type,
            "amount": data.amount,
            "date": data.date.isoformat(),
            "comment": data.comment,
            "category_name": cat["name"],
            "category_color": cat["color"],
        }
    finally:
        conn.close()


@app.patch("/api/transactions/{transaction_id}")
def update_transaction(transaction_id: int, data: TransactionUpdate, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT id, category_id, type, amount, date, comment FROM transactions WHERE id = ? AND user_id = ?",
            (transaction_id, current_user["id"]),
        )
        existing = cur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Операция не найдена")

        target_cat_id = data.category_id if data.category_id is not None else existing["category_id"]
        cur.execute(
            "SELECT id, type, name, color FROM categories WHERE id = ? AND user_id = ?",
            (target_cat_id, current_user["id"]),
        )
        cat = cur.fetchone()
        if not cat:
            raise HTTPException(status_code=400, detail="Указанная категория не найдена среди ваших категорий")

        if data.type and data.type != cat["type"]:
            raise HTTPException(status_code=400, detail="Тип операции не совпадает с типом категории")

        new_amount = data.amount if data.amount is not None else existing["amount"]
        new_date = data.date.isoformat() if data.date is not None else existing["date"]
        new_comment = data.comment if data.comment is not None else existing["comment"]
        actual_type = cat["type"]

        cur.execute(
            """
            UPDATE transactions
            SET category_id = ?, type = ?, amount = ?, date = ?, comment = ?
            WHERE id = ? AND user_id = ?
            """,
            (cat["id"], actual_type, new_amount, new_date, new_comment, transaction_id, current_user["id"]),
        )
        conn.commit()
        return {
            "id": transaction_id,
            "category_id": cat["id"],
            "type": actual_type,
            "amount": new_amount,
            "date": new_date,
            "comment": new_comment,
            "category_name": cat["name"],
            "category_color": cat["color"],
        }
    finally:
        conn.close()


@app.delete("/api/transactions/{transaction_id}")
def delete_transaction(transaction_id: int, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("DELETE FROM transactions WHERE id = ? AND user_id = ?", (transaction_id, current_user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Операция не найдена")
        conn.commit()
        return {"status": "deleted", "id": transaction_id}
    finally:
        conn.close()


@app.get("/api/rates")
async def get_currency_rates():
    url = "https://www.cbr-xml-daily.ru/daily_json.js"
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            payload = resp.json()
            valute = payload.get("Valute", {})
            usd = valute.get("USD", {}).get("Value")
            eur = valute.get("EUR", {}).get("Value")
            if not usd or not eur:
                raise ValueError("Отсутствуют данные по USD/EUR")
            return {"available": True, "USD": round(float(usd), 2), "EUR": round(float(eur), 2)}
    except Exception:
        raise HTTPException(status_code=503, detail="Курс валют ЦБ РФ временно недоступен")


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return Response(status_code=204)


HTML_PAGES = ["index.html", "dashboard.html", "transactions.html", "add.html", "operation.html"]


@app.get("/", include_in_schema=False)
def serve_root():
    return FileResponse("index.html")


@app.get("/{page_name}", include_in_schema=False)
def serve_html(page_name: str):
    if page_name in HTML_PAGES and os.path.isfile(page_name):
        return FileResponse(page_name)
    raise HTTPException(status_code=404, detail="Страница не найдена")


if os.path.isdir("css"):
    app.mount("/css", StaticFiles(directory="css"), name="css")
if os.path.isdir("js"):
    app.mount("/js", StaticFiles(directory="js"), name="js")
