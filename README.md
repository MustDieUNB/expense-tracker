# Учёт личных финансов

Веб-сервис для ведения бюджета: фиксация поступлений и трат, настройка категорий, подсчёт остатка и визуализация статистики через кольцевые диаграммы.

## Технологии
* **Клиент:** HTML, CSS (две темы оформления), JavaScript (JWT, SVG).
* **Сервер:** Python 3.11, FastAPI, Uvicorn, SQLite, интеграция с курсами валют ЦБ РФ.
* **Сборка:** Docker и Docker Compose.

## Основные каталоги
* `backend/` — серверная логика (`main.py`) и работа с базой данных (`database.py`).
* `css/` и `js/` — оформление интерфейса (`style.css`) и клиентские скрипты (`app.js`).
* `*.html` — экранные формы (`index.html`, `dashboard.html`, `transactions.html`, `add.html`, `operation.html`).

## Быстрый старт
```bash
pip install -r requirements.txt
uvicorn backend.main:app --reload
```
Для запуска в контейнере выполните `docker compose up --build` и откройте порт `8000` в браузере.

## Доступ по ссылке
```bash
https://expense-tracker-her9.onrender.com/index.html
```

## Тестовый вход
* **Логин:** `demo@example.ru`
* **Пароль:** `demo1234`
