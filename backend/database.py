import hashlib
import os
import secrets
import sqlite3
from datetime import date, timedelta

DB_PATH = os.getenv("DB_PATH", "data/expenses.db")


def get_db():
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 260000)
    return f"pbkdf2_sha256$260000${salt.hex()}${dk.hex()}"


def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash:
        return False
    if password_hash.startswith("pbkdf2_sha256$"):
        parts = password_hash.split("$")
        if len(parts) != 4:
            return False
        _, iter_str, salt_hex, hash_hex = parts
        try:
            iterations = int(iter_str)
            salt = bytes.fromhex(salt_hex)
            expected = bytes.fromhex(hash_hex)
        except ValueError:
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return secrets.compare_digest(dk, expected)
    legacy = hashlib.sha256(password.encode("utf-8")).hexdigest()
    return secrets.compare_digest(legacy, password_hash)


def _ensure_column(cursor, table: str, column: str, definition: str):
    cursor.execute(f"PRAGMA table_info({table})")
    existing = {row["name"] for row in cursor.fetchall()}
    if column not in existing:
        cursor.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def seed_default_data(conn_or_cur, user_id: int):
    cur = conn_or_cur.cursor() if hasattr(conn_or_cur, "cursor") else conn_or_cur
    cur.execute("SELECT COUNT(*) AS cnt FROM categories WHERE user_id = ?", (user_id,))
    row = cur.fetchone()
    count = row["cnt"] if isinstance(row, sqlite3.Row) else row[0]
    if count > 0:
        return

    defaults = [
        ("Продукты", "expense", "#3a86ff", 25000.0),
        ("Транспорт", "expense", "#f59e0b", 5000.0),
        ("Кафе и рестораны", "expense", "#ec4899", 8000.0),
        ("Жильё и связь", "expense", "#8b5cf6", 35000.0),
        ("Зарплата", "income", "#10b981", None),
        ("Фриланс", "income", "#06b6d4", None),
        ("Подарки", "income", "#84cc16", None),
    ]
    cur.executemany(
        "INSERT INTO categories (user_id, name, type, color, monthly_limit) VALUES (?, ?, ?, ?, ?)",
        [(user_id, name, c_type, color, limit) for name, c_type, color, limit in defaults],
    )


seed_default_categories = seed_default_data


def init_db():
    conn = get_db()
    cur = conn.cursor()

    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL DEFAULT 'Пользователь',
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            token_version INTEGER NOT NULL DEFAULT 1
        )
        """
    )

    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            type TEXT NOT NULL DEFAULT 'expense',
            color TEXT NOT NULL DEFAULT '#3a86ff',
            monthly_limit REAL DEFAULT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
        """
    )

    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            category_id INTEGER NOT NULL,
            type TEXT NOT NULL DEFAULT 'expense',
            amount REAL NOT NULL,
            date TEXT NOT NULL,
            comment TEXT DEFAULT '',
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
        )
        """
    )

    _ensure_column(cur, "users", "name", "TEXT NOT NULL DEFAULT 'Пользователь'")
    _ensure_column(cur, "users", "token_version", "INTEGER NOT NULL DEFAULT 1")
    _ensure_column(cur, "categories", "type", "TEXT NOT NULL DEFAULT 'expense'")
    _ensure_column(cur, "categories", "monthly_limit", "REAL DEFAULT NULL")
    _ensure_column(cur, "transactions", "type", "TEXT NOT NULL DEFAULT 'expense'")

    demo_email = "demo@example.ru"
    cur.execute("SELECT id FROM users WHERE email = ?", (demo_email,))
    row = cur.fetchone()

    if not row:
        cur.execute(
            "INSERT INTO users (name, email, password_hash, token_version) VALUES (?, ?, ?, 1)",
            ("Демо Пользователь", demo_email, hash_password("demo1234")),
        )
        demo_id = cur.lastrowid
        seed_default_data(cur, demo_id)

        cur.execute("SELECT id, name, type FROM categories WHERE user_id = ?", (demo_id,))
        cats = {(r["name"], r["type"]): r["id"] for r in cur.fetchall()}

        today = date.today()
        sample_tx = [
            (demo_id, cats[("Зарплата", "income")], "income", 85000.0, (today - timedelta(days=5)).isoformat(), "Аванс и оклад"),
            (demo_id, cats[("Фриланс", "income")], "income", 15000.0, (today - timedelta(days=2)).isoformat(), "Вёрстка макета"),
            (demo_id, cats[("Продукты", "expense")], "expense", 4850.0, (today - timedelta(days=3)).isoformat(), "Супермаркет"),
            (demo_id, cats[("Транспорт", "expense")], "expense", 1200.0, (today - timedelta(days=2)).isoformat(), "Проездной"),
            (demo_id, cats[("Кафе и рестораны", "expense")], "expense", 1800.0, (today - timedelta(days=1)).isoformat(), "Обед в городе"),
            (demo_id, cats[("Жильё и связь", "expense")], "expense", 27000.0, today.isoformat(), "Аренда и интернет"),
        ]
        cur.executemany(
            """
            INSERT INTO transactions (user_id, category_id, type, amount, date, comment)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            sample_tx,
        )
    else:
        seed_default_data(cur, row["id"])

    conn.commit()
    conn.close()
