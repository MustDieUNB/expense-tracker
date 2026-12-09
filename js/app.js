const API_BASE = "/api";

const FALLBACK_CATEGORIES = [
    { id: 1, name: "Продукты", type: "expense", color: "#3a86ff" },
    { id: 2, name: "Транспорт", type: "expense", color: "#f59e0b" },
    { id: 3, name: "Кафе и рестораны", type: "expense", color: "#ec4899" },
    { id: 4, name: "Жильё и связь", type: "expense", color: "#8b5cf6" },
    { id: 5, name: "Зарплата", type: "income", color: "#10b981" },
    { id: 6, name: "Фриланс", type: "income", color: "#06b6d4" },
    { id: 7, name: "Подарки", type: "income", color: "#84cc16" }
];

const CHART_MODES = [
    { id: "donut", label: "Кольцевая" },
    { id: "bar", label: "Гистограмма" },
    { id: "progress", label: "Шкала долей" }
];

function getToken() {
    return localStorage.getItem("token");
}

function setToken(token) {
    localStorage.setItem("token", token);
}

function logout() {
    localStorage.removeItem("token");
    window.location.href = "index.html";
}

function initTheme() {
    const saved = localStorage.getItem("theme") || "dark";
    document.documentElement.setAttribute("data-theme", saved);
    const btn = document.getElementById("themeToggle");
    if (btn) {
        btn.textContent = saved === "dark" ? "Кремовая тема" : "Тёмная тема";
        btn.addEventListener("click", () => {
            const current = document.documentElement.getAttribute("data-theme");
            const next = current === "dark" ? "cream" : "dark";
            document.documentElement.setAttribute("data-theme", next);
            localStorage.setItem("theme", next);
            btn.textContent = next === "dark" ? "Кремовая тема" : "Тёмная тема";
        });
    }
}

async function apiRequest(path, options = {}) {
    const headers = {
        "Content-Type": "application/json",
        ...(options.headers || {})
    };
    const token = getToken();
    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers
    });

    if (res.status === 401) {
        logout();
        throw new Error("Требуется авторизация");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.detail || "Ошибка запроса к серверу");
    }
    return data;
}

function formatMoney(amount, currency = "RUB") {
    const num = Number(amount) || 0;
    const symbols = { RUB: "₽", USD: "$", EUR: "€" };
    const symbol = symbols[currency] || "₽";
    return num.toLocaleString("ru-RU", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }) + " " + symbol;
}

function showAlert(el, message, type = "error") {
    if (!el) return;
    el.textContent = message;
    el.className = `alert ${type}`;
    el.classList.remove("hidden");
}

function initAuthPage() {
    if (getToken()) {
        window.location.href = "dashboard.html";
        return;
    }

    const tabs = document.querySelectorAll(".auth-tab");
    const loginForm = document.getElementById("loginForm");
    const registerForm = document.getElementById("registerForm");
    const alertBox = document.getElementById("authAlert");
    const demoBtn = document.getElementById("demoFillBtn");

    tabs.forEach((tab) => {
        tab.addEventListener("click", () => {
            tabs.forEach((t) => t.classList.remove("active"));
            tab.classList.add("active");
            if (alertBox) alertBox.classList.add("hidden");

            const target = tab.dataset.tab;
            if (target === "register") {
                loginForm?.classList.add("hidden");
                registerForm?.classList.remove("hidden");
            } else {
                registerForm?.classList.add("hidden");
                loginForm?.classList.remove("hidden");
            }
        });
    });

    if (demoBtn) {
        demoBtn.addEventListener("click", () => {
            tabs.forEach((t) => {
                t.classList.toggle("active", t.dataset.tab === "login");
            });
            registerForm?.classList.add("hidden");
            loginForm?.classList.remove("hidden");

            const emailInput = document.getElementById("loginEmail");
            const passInput = document.getElementById("loginPassword");
            if (emailInput) emailInput.value = "demo@example.ru";
            if (passInput) passInput.value = "demo1234";
        });
    }

    if (loginForm) {
        loginForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
                const email = document.getElementById("loginEmail").value.trim();
                const password = document.getElementById("loginPassword").value;
                const data = await apiRequest("/auth/login", {
                    method: "POST",
                    body: JSON.stringify({ email, password })
                });
                setToken(data.access_token);
                window.location.href = "dashboard.html";
            } catch (err) {
                showAlert(alertBox, err.message, "error");
            }
        });
    }

    if (registerForm) {
        registerForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
                const name = document.getElementById("regName").value.trim();
                const email = document.getElementById("regEmail").value.trim();
                const password = document.getElementById("regPassword").value;
                const data = await apiRequest("/auth/register", {
                    method: "POST",
                    body: JSON.stringify({ name, email, password })
                });
                setToken(data.access_token);
                window.location.href = "dashboard.html";
            } catch (err) {
                showAlert(alertBox, err.message, "error");
            }
        });
    }
}

function renderChart(transactions, categories, type, modeIndex) {
    const chartBox = document.getElementById("donutChart") || document.getElementById("chartContainer");
    const labelEl = document.getElementById("chartViewLabel") || document.getElementById("chartModeLabel");
    const mode = CHART_MODES[modeIndex] || CHART_MODES[0];

    if (labelEl) {
        labelEl.textContent = mode.label;
    }

    if (!chartBox) return;

    const filtered = transactions.filter((tx) => (tx.type || "expense") === type);
    if (!filtered.length) {
        chartBox.innerHTML = `<p class="text-muted">Нет операций для отображения диаграммы</p>`;
        return;
    }

    const catMap = new Map(categories.map((c) => [c.id, c]));
    const totals = new Map();

    filtered.forEach((tx) => {
        const cat = catMap.get(tx.category_id) || {
            name: tx.category_name || "Без категории",
            color: tx.category_color || "#3a86ff"
        };
        const prev = totals.get(cat.name) || { name: cat.name, color: cat.color, sum: 0 };
        prev.sum += Number(tx.amount) || 0;
        totals.set(cat.name, prev);
    });

    const items = Array.from(totals.values()).sort((a, b) => b.sum - a.sum);
    const totalSum = items.reduce((acc, item) => acc + item.sum, 0);
    const maxSum = Math.max(...items.map((item) => item.sum), 1);

    if (mode.id === "bar") {
        const bars = items.map((item) => {
            const heightPct = Math.max(Math.round((item.sum / maxSum) * 100), 6);
            const shortAmount = Math.round(item.sum).toLocaleString("ru-RU") + " ₽";
            return `
                <div class="bar-col">
                    <div class="bar-value">${shortAmount}</div>
                    <div class="bar-track">
                        <div class="bar-fill" style="height:${heightPct}%; background:${item.color};"></div>
                    </div>
                    <div class="bar-label" title="${item.name}">${item.name}</div>
                </div>
            `;
        }).join("");

        chartBox.innerHTML = `<div class="bar-chart">${bars}</div>`;
        return;
    }

    if (mode.id === "progress") {
        const rows = items.map((item) => {
            const pct = Math.round((item.sum / totalSum) * 100);
            return `
                <div class="progress-row">
                    <div class="progress-header">
                        <div class="legend-left">
                            <span class="cat-dot" style="background:${item.color}"></span>
                            <span>${item.name}</span>
                        </div>
                        <span><strong>${formatMoney(item.sum)}</strong> (${pct}%)</span>
                    </div>
                    <div class="progress-track">
                        <div class="progress-fill" style="width:${pct}%; background:${item.color};"></div>
                    </div>
                </div>
            `;
        }).join("");

        chartBox.innerHTML = `<div class="progress-list">${rows}</div>`;
        return;
    }

    const size = 180;
    const stroke = 28;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    const circles = items.map((item) => {
        const fraction = item.sum / totalSum;
        const dash = fraction * circumference;
        const circle = `<circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="transparent"
            stroke="${item.color}" stroke-width="${stroke}"
            stroke-dasharray="${dash} ${circumference - dash}"
            stroke-dashoffset="${-offset}" transform="rotate(-90 ${size / 2} ${size / 2})" />`;
        offset += dash;
        return circle;
    }).join("");

    const legend = items.map((item) => {
        const pct = Math.round((item.sum / totalSum) * 100);
        return `
            <div class="legend-item">
                <div class="legend-left">
                    <span class="cat-dot" style="background:${item.color}"></span>
                    <span>${item.name} (${pct}%)</span>
                </div>
                <strong>${formatMoney(item.sum)}</strong>
            </div>
        `;
    }).join("");

    chartBox.innerHTML = `
        <div class="chart-wrapper">
            <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
                ${circles}
            </svg>
            <div class="chart-legend">${legend}</div>
        </div>
    `;
}

function renderTxItems(container, transactions, categories, limit = null) {
    if (!container) return;
    const list = limit ? transactions.slice(0, limit) : transactions;
    if (!list.length) {
        container.innerHTML = `<p class="text-muted">Операций пока нет</p>`;
        return;
    }

    const catMap = new Map(categories.map((c) => [c.id, c]));
    container.innerHTML = list.map((tx) => {
        const isIncome = (tx.type || "expense") === "income";
        const cat = catMap.get(tx.category_id) || {
            name: tx.category_name || "Категория",
            color: tx.category_color || "#3a86ff"
        };
        const sign = isIncome ? "+" : "−";
        const cls = isIncome ? "income-text" : "expense-text";
        return `
            <a href="operation.html?id=${tx.id}" class="tx-item">
                <div class="tx-left">
                    <span class="cat-dot" style="background:${cat.color}"></span>
                    <div>
                        <div class="tx-title">${cat.name}</div>
                        <div class="tx-meta">${tx.date}${tx.comment ? " • " + tx.comment : ""}</div>
                    </div>
                </div>
                <div class="tx-amount ${cls}">${sign}${formatMoney(tx.amount)}</div>
            </a>
        `;
    }).join("");
}

async function initDashboardPage() {
    try {
        const [transactions, categories] = await Promise.all([
            apiRequest("/transactions"),
            apiRequest("/categories").catch(() => FALLBACK_CATEGORIES)
        ]);
        const cats = categories.length ? categories : FALLBACK_CATEGORIES;

        let income = 0;
        let expense = 0;
        transactions.forEach((tx) => {
            if ((tx.type || "expense") === "income") income += Number(tx.amount) || 0;
            else expense += Number(tx.amount) || 0;
        });

        const balanceRub = income - expense;
        let selectedCurrency = "RUB";
        let rates = { RUB: 1, USD: null, EUR: null };

        const balanceEl = document.getElementById("balanceAmount");
        const incomeEl = document.getElementById("incomeAmount");
        const expenseEl = document.getElementById("expenseAmount");
        const rateEl = document.getElementById("currencyRate");

        function updateBalanceDisplay() {
            if (!balanceEl) return;
            if (selectedCurrency === "RUB") {
                balanceEl.textContent = formatMoney(balanceRub, "RUB");
                if (rateEl && rates.USD && rates.EUR) {
                    rateEl.textContent = `USD: ${rates.USD} ₽ • EUR: ${rates.EUR} ₽`;
                }
            } else {
                const rate = rates[selectedCurrency];
                if (rate && rate > 0) {
                    balanceEl.textContent = formatMoney(balanceRub / rate, selectedCurrency);
                    if (rateEl) {
                        rateEl.textContent = `По курсу ЦБ: 1 ${selectedCurrency} = ${rate} ₽`;
                    }
                } else {
                    balanceEl.textContent = "Нет курса";
                }
            }
        }

        if (incomeEl) incomeEl.textContent = "+" + formatMoney(income);
        if (expenseEl) expenseEl.textContent = "−" + formatMoney(expense);
        updateBalanceDisplay();

        document.querySelectorAll(".currency-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                const curr = btn.dataset.currency;
                if (!curr) return;
                selectedCurrency = curr;
                document.querySelectorAll(".currency-btn").forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                updateBalanceDisplay();
            });
        });

        let currentChartType = "expense";
        let currentModeIndex = 0;
        renderChart(transactions, cats, currentChartType, currentModeIndex);

        document.querySelectorAll("[data-chart-type]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const t = btn.dataset.chartType;
                if (!t) return;
                currentChartType = t;
                btn.parentElement?.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                renderChart(transactions, cats, currentChartType, currentModeIndex);
            });
        });

        const prevBtn = document.getElementById("prevChartBtn");
        const nextBtn = document.getElementById("nextChartBtn");

        prevBtn?.addEventListener("click", () => {
            currentModeIndex = (currentModeIndex - 1 + CHART_MODES.length) % CHART_MODES.length;
            renderChart(transactions, cats, currentChartType, currentModeIndex);
        });

        nextBtn?.addEventListener("click", () => {
            currentModeIndex = (currentModeIndex + 1) % CHART_MODES.length;
            renderChart(transactions, cats, currentChartType, currentModeIndex);
        });

        const recentList = document.getElementById("recentTxList") || document.getElementById("txList");
        renderTxItems(recentList, transactions, cats, 5);

        if (rateEl) {
            apiRequest("/rates").then((r) => {
                if (r.USD) rates.USD = Number(r.USD);
                if (r.EUR) rates.EUR = Number(r.EUR);
                if (rates.USD && rates.EUR) {
                    updateBalanceDisplay();
                } else {
                    rateEl.textContent = "Курс валют недоступен";
                }
            }).catch(() => {
                rateEl.textContent = "Курс валют недоступен";
            });
        }
    } catch (err) {
        console.error(err);
    }
}

async function initTransactionsPage() {
    const listEl = document.getElementById("txList");
    const typeSelect = document.getElementById("filterType");
    const catSelect = document.getElementById("filterCategory");
    const sortSelect = document.getElementById("sortOrder");
    const searchInput = document.getElementById("searchInput");

    try {
        const [transactions, categories] = await Promise.all([
            apiRequest("/transactions"),
            apiRequest("/categories").catch(() => FALLBACK_CATEGORIES)
        ]);
        const cats = categories.length ? categories : FALLBACK_CATEGORIES;

        if (catSelect) {
            catSelect.innerHTML = `<option value="">Все категории</option>` +
                cats.map((c) => `<option value="${c.id}">${c.name}</option>`).join("");
        }

        function applyFilters() {
            const typeVal = typeSelect?.value || "";
            const catVal = catSelect?.value || "";
            const sortVal = sortSelect?.value || "date_desc";
            const query = (searchInput?.value || "").trim().toLowerCase();

            const filtered = transactions.filter((tx) => {
                const txType = tx.type || "expense";
                if (typeVal && txType !== typeVal) return false;
                if (catVal && String(tx.category_id) !== String(catVal)) return false;
                if (query && !(tx.comment || "").toLowerCase().includes(query)) return false;
                return true;
            });

            filtered.sort((a, b) => {
                if (sortVal === "date_asc") {
                    return String(a.date).localeCompare(String(b.date)) || (a.id - b.id);
                }
                if (sortVal === "amount_desc") {
                    return (Number(b.amount) || 0) - (Number(a.amount) || 0);
                }
                if (sortVal === "amount_asc") {
                    return (Number(a.amount) || 0) - (Number(b.amount) || 0);
                }
                return String(b.date).localeCompare(String(a.date)) || (b.id - a.id);
            });

            renderTxItems(listEl, filtered, cats);
        }

        typeSelect?.addEventListener("change", applyFilters);
        catSelect?.addEventListener("change", applyFilters);
        sortSelect?.addEventListener("change", applyFilters);
        searchInput?.addEventListener("input", applyFilters);

        applyFilters();
    } catch (err) {
        console.error(err);
    }
}

async function initAddPage() {
    const addTxForm = document.getElementById("addTxForm");
    const addCatForm = document.getElementById("addCategoryForm");
    const catSelect = document.getElementById("txCategory") || document.getElementById("categorySelect");
    const dateInput = document.getElementById("txDate");
    const alertBox = document.getElementById("addAlert");

    if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().split("T")[0];
    }

    let selectedType = "expense";
    let allCategories = [];

    function populateCategorySelect() {
        if (!catSelect) return;
        const filtered = allCategories.filter((c) => (c.type || "expense") === selectedType);
        const listToShow = filtered.length ? filtered : allCategories;

        if (!listToShow.length) {
            catSelect.innerHTML = `<option value="">Нет доступных категорий</option>`;
            return;
        }

        catSelect.innerHTML = listToShow
            .map((c) => `<option value="${c.id}">${c.name}</option>`)
            .join("");
    }

    async function loadCategories() {
        try {
            const data = await apiRequest("/categories");
            allCategories = Array.isArray(data) && data.length ? data : FALLBACK_CATEGORIES;
        } catch {
            allCategories = FALLBACK_CATEGORIES;
        }
        populateCategorySelect();
    }

    document.querySelectorAll("[data-type], .type-tab, .type-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const t = btn.dataset.type;
            if (!t) return;
            selectedType = t;
            btn.parentElement?.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            populateCategorySelect();
        });
    });

    await loadCategories();

    if (addTxForm) {
        addTxForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
                const amount = parseFloat(document.getElementById("txAmount").value);
                const category_id = parseInt(catSelect.value, 10);
                const date = dateInput.value;
                const comment = (document.getElementById("txComment")?.value || "").trim();

                await apiRequest("/transactions", {
                    method: "POST",
                    body: JSON.stringify({
                        amount,
                        category_id,
                        type: selectedType,
                        date,
                        comment
                    })
                });
                window.location.href = "dashboard.html";
            } catch (err) {
                showAlert(alertBox, err.message, "error");
            }
        });
    }

    if (addCatForm) {
        addCatForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
                const type = document.getElementById("catType")?.value || "expense";
                const name = document.getElementById("catName").value.trim();
                const color = document.getElementById("catColor")?.value || "#3a86ff";

                await apiRequest("/categories", {
                    method: "POST",
                    body: JSON.stringify({ name, type, color })
                });

                document.getElementById("catName").value = "";
                selectedType = type;
                document.querySelectorAll("[data-type]").forEach((b) => {
                    b.classList.toggle("active", b.dataset.type === type);
                });
                await loadCategories();
                showAlert(alertBox, `Категория «${name}» добавлена`, "success");
            } catch (err) {
                showAlert(alertBox, err.message, "error");
            }
        });
    }
}

async function initOperationPage() {
    const card = document.getElementById("opDetailCard");
    if (!card) return;

    const params = new URLSearchParams(window.location.search);
    const id = params.get("id");
    if (!id) {
        card.innerHTML = `<p class="text-muted">Операция не найдена</p>`;
        return;
    }

    try {
        const [transactions, categories] = await Promise.all([
            apiRequest("/transactions"),
            apiRequest("/categories").catch(() => FALLBACK_CATEGORIES)
        ]);
        const tx = transactions.find((item) => String(item.id) === String(id));
        if (!tx) {
            card.innerHTML = `<p class="text-muted">Запись удалена или не существует</p>`;
            return;
        }

        const cat = categories.find((c) => c.id === tx.category_id) || {
            name: tx.category_name || "Без категории",
            color: tx.category_color || "#3a86ff"
        };
        const isIncome = (tx.type || "expense") === "income";

        card.innerHTML = `
            <div class="card-header">
                <h2>${cat.name}</h2>
                <span class="tx-amount ${isIncome ? "income-text" : "expense-text"}">
                    ${isIncome ? "+" : "−"}${formatMoney(tx.amount)}
                </span>
            </div>
            <p class="text-muted" style="margin-bottom:8px;">Тип: ${isIncome ? "Доход" : "Расход"}</p>
            <p class="text-muted" style="margin-bottom:8px;">Дата: ${tx.date}</p>
            <p style="margin-bottom:18px;">Комментарий: ${tx.comment || "—"}</p>
            <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button type="button" id="deleteOpBtn" class="btn btn-danger">Удалить операцию</button>
                <a href="transactions.html" class="btn btn-secondary">Назад к списку</a>
            </div>
        `;

        document.getElementById("deleteOpBtn")?.addEventListener("click", async () => {
            await apiRequest(`/transactions/${tx.id}`, { method: "DELETE" });
            window.location.href = "transactions.html";
        });
    } catch (err) {
        card.innerHTML = `<p class="text-muted">${err.message}</p>`;
    }
}

document.addEventListener("DOMContentLoaded", () => {
    initTheme();

    const logoutBtn = document.getElementById("logoutBtn");
    if (logoutBtn) {
        logoutBtn.addEventListener("click", logout);
    }

    const path = window.location.pathname;
    const isAuth = path.endsWith("index.html") || path === "/" || path.endsWith("/");

    if (isAuth) {
        initAuthPage();
        return;
    }

    if (!getToken()) {
        window.location.href = "index.html";
        return;
    }

    if (path.endsWith("dashboard.html")) initDashboardPage();
    else if (path.endsWith("transactions.html")) initTransactionsPage();
    else if (path.endsWith("add.html")) initAddPage();
    else if (path.endsWith("operation.html")) initOperationPage();
});
