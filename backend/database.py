import hashlib
import os
import sqlite3
from datetime import date, timedelta

DB_PATH = os.getenv("DB_PATH", "data/expenses.db")


def get_db():
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def verify_password(password: str, password_hash: str) -> bool:
    return hash_password(password) == password_hash


def _ensure_column(cursor, table: str, column: str, definition: str):
    cursor.execute(f"PRAGMA table_info({table})")
    existing = {row["name"] for row in cursor.fetchall()}
    if column not in existing:
        cursor.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def seed_default_categories(cursor, user_id: int):
    cursor.execute("SELECT COUNT(*) FROM categories WHERE user_id = ?", (user_id,))
    if cursor.fetchone()[0] > 0:
        return

    defaults = [
        ("Продукты", "expense", "#3a86ff"),
        ("Транспорт", "expense", "#f59e0b"),
        ("Кафе и рестораны", "expense", "#ec4899"),
        ("Жильё и связь", "expense", "#8b5cf6"),
        ("Зарплата", "income", "#10b981"),
        ("Фриланс", "income", "#06b6d4"),
        ("Подарки", "income", "#84cc16"),
    ]
    cursor.executemany(
        "INSERT INTO categories (user_id, name, type, color) VALUES (?, ?, ?, ?)",
        [(user_id, name, c_type, color) for name, c_type, color in defaults],
    )


def seed_default_data(db_or_cursor, user_id: int):
    if isinstance(db_or_cursor, sqlite3.Connection):
        cur = db_or_cursor.cursor()
        seed_default_categories(cur, user_id)
        db_or_cursor.commit()
    else:
        seed_default_categories(db_or_cursor, user_id)


def init_db():
    conn = get_db()
    cur = conn.cursor()

    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL DEFAULT 'Пользователь',
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL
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
            FOREIGN KEY (user_id) REFERENCES users(id)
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
            FOREIGN KEY (user_id) REFERENCES users(id),
            FOREIGN KEY (category_id) REFERENCES categories(id)
        )
        """
    )

    _ensure_column(cur, "users", "name", "TEXT NOT NULL DEFAULT 'Пользователь'")
    _ensure_column(cur, "categories", "type", "TEXT NOT NULL DEFAULT 'expense'")
    _ensure_column(cur, "transactions", "type", "TEXT NOT NULL DEFAULT 'expense'")

    demo_email = "demo@example.ru"
    cur.execute("SELECT id FROM users WHERE email = ?", (demo_email,))
    row = cur.fetchone()

    if not row:
        cur.execute(
            "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
            ("Демо Пользователь", demo_email, hash_password("demo1234")),
        )
        demo_id = cur.lastrowid
        seed_default_categories(cur, demo_id)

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
        seed_default_categories(cur, row["id"])

    conn.commit()
    conn.close()
