import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
import jwt
from fastapi import Depends, FastAPI, HTTPException, Response, status
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field

from backend.database import (
    get_db,
    hash_password,
    init_db,
    seed_default_data,
    verify_password,
)

SECRET_KEY = os.getenv("SECRET_KEY", "expense-tracker-secret-key-2026")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24

security = HTTPBearer()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="Expense Tracker API", lifespan=lifespan)


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class CategoryCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    type: str = Field(default="expense", pattern="^(expense|income)$")
    color: str = Field(default="#3a86ff", max_length=20)


class TransactionCreate(BaseModel):
    amount: float = Field(..., gt=0)
    category_id: int
    type: str = Field(default="expense", pattern="^(expense|income)$")
    date: str
    comment: Optional[str] = ""


def create_access_token(user_id: int) -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS)
    payload = {"sub": str(user_id), "exp": expire}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def get_current_user_id(
    credentials: HTTPAuthorizationCredentials = Depends(security),
) -> int:
    token = credentials.credentials
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id = int(payload.get("sub"))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Недействительный или истёкший токен",
        )
    return user_id


@app.post("/api/auth/register")
def register(data: RegisterRequest):
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT id FROM users WHERE email = ?", (data.email.lower(),))
    if cur.fetchone():
        conn.close()
        raise HTTPException(status_code=400, detail="Пользователь с таким email уже существует")

    cur.execute(
        "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
        (data.name.strip(), data.email.lower(), hash_password(data.password)),
    )
    user_id = cur.lastrowid
    seed_default_data(cur, user_id)
    conn.commit()
    conn.close()

    token = create_access_token(user_id)
    return {"access_token": token, "token_type": "bearer"}


@app.post("/api/auth/login")
def login(data: LoginRequest):
    conn = get_db()
    cur = conn.cursor()
    cur.execute(
        "SELECT id, password_hash FROM users WHERE email = ?",
        (data.email.lower(),),
    )
    user = cur.fetchone()
    if not user or not verify_password(data.password, user["password_hash"]):
        conn.close()
        raise HTTPException(status_code=401, detail="Неверный email или пароль")

    seed_default_data(cur, user["id"])
    conn.commit()
    conn.close()

    token = create_access_token(user["id"])
    return {"access_token": token, "token_type": "bearer"}


@app.get("/api/categories")
def list_categories(user_id: int = Depends(get_current_user_id)):
    conn = get_db()
    cur = conn.cursor()
    seed_default_data(cur, user_id)
    conn.commit()
    cur.execute(
        "SELECT id, name, COALESCE(type, 'expense') AS type, color FROM categories WHERE user_id = ? ORDER BY id ASC",
        (user_id,),
    )
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


@app.post("/api/categories")
def create_category(data: CategoryCreate, user_id: int = Depends(get_current_user_id)):
    conn = get_db()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO categories (user_id, name, type, color) VALUES (?, ?, ?, ?)",
        (user_id, data.name.strip(), data.type, data.color),
    )
    cat_id = cur.lastrowid
    conn.commit()
    conn.close()
    return {"id": cat_id, "name": data.name.strip(), "type": data.type, "color": data.color}


@app.get("/api/transactions")
def list_transactions(user_id: int = Depends(get_current_user_id)):
    conn = get_db()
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
            COALESCE(c.name, 'Без категории') AS category_name,
            COALESCE(c.color, '#3a86ff') AS category_color
        FROM transactions t
        LEFT JOIN categories c ON t.category_id = c.id
        WHERE t.user_id = ?
        ORDER BY t.date DESC, t.id DESC
        """,
        (user_id,),
    )
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


@app.post("/api/transactions")
def create_transaction(data: TransactionCreate, user_id: int = Depends(get_current_user_id)):
    conn = get_db()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO transactions (user_id, category_id, type, amount, date, comment)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (user_id, data.category_id, data.type, data.amount, data.date, data.comment or ""),
    )
    tx_id = cur.lastrowid
    conn.commit()
    conn.close()
    return {
        "id": tx_id,
        "category_id": data.category_id,
        "type": data.type,
        "amount": data.amount,
        "date": data.date,
        "comment": data.comment or "",
    }


@app.delete("/api/transactions/{tx_id}")
def delete_transaction(tx_id: int, user_id: int = Depends(get_current_user_id)):
    conn = get_db()
    cur = conn.cursor()
    cur.execute("DELETE FROM transactions WHERE id = ? AND user_id = ?", (tx_id, user_id))
    deleted = cur.rowcount
    conn.commit()
    conn.close()
    if not deleted:
        raise HTTPException(status_code=404, detail="Операция не найдена")
    return {"status": "deleted"}


@app.get("/api/rates")
async def get_currency_rates():
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get("https://www.cbr-xml-daily.ru/daily_json.js")
            resp.raise_for_status()
            data = resp.json()
            valute = data.get("Valute", {})
            usd = round(valute.get("USD", {}).get("Value", 0), 2)
            eur = round(valute.get("EUR", {}).get("Value", 0), 2)
            return {"USD": usd, "EUR": eur}
    except Exception:
        return {"USD": 90.0, "EUR": 98.0}


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return Response(status_code=204)


if os.path.isdir("css"):
    app.mount("/css", StaticFiles(directory="css"), name="css")
if os.path.isdir("js"):
    app.mount("/js", StaticFiles(directory="js"), name="js")


@app.get("/")
def serve_index():
    return FileResponse("index.html")


@app.get("/{page_name}.html")
def serve_html(page_name: str):
    allowed = {"index", "dashboard", "transactions", "add", "operation"}
    if page_name not in allowed or not os.path.isfile(f"{page_name}.html"):
        raise HTTPException(status_code=404, detail="Страница не найдена")
    return FileResponse(f"{page_name}.html")
