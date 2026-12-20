const API_BASE = "/api";

function getToken() {
    return localStorage.getItem("token");
}

function setToken(token) {
    localStorage.setItem("token", token);
}

function clearSessionAndRedirect() {
    localStorage.removeItem("token");
    window.location.href = "index.html";
}

async function logout() {
    const token = getToken();
    if (token) {
        try {
            await fetch(`${API_BASE}/auth/logout`, {
                method: "POST",
                headers: { "Authorization": `Bearer ${token}` }
            });
        } catch (_) {
        }
    }
    clearSessionAndRedirect();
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

function extractErrorMessage(data, fallback = "Ошибка запроса к серверу") {
    if (!data) return fallback;
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail) && data.detail.length > 0) {
        return data.detail.map((item) => {
            if (typeof item === "string") return item;
            const loc = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : "";
            const msg = item.msg || "Некорректное значение";
            return loc ? `${loc}: ${msg}` : msg;
        }).join("; ");
    }
    return fallback;
}

async function apiRequest(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
    }
    const token = getToken();
    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers
    });

    if (res.status === 401 || res.status === 403) {
        clearSessionAndRedirect();
        throw new Error("Сессия истекла. Выполните вход снова");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(extractErrorMessage(data, `Ошибка сервера (${res.status})`));
    }
    return data;
}

async function withButtonLock(btn, asyncFn, loadingText = "Сохранение...") {
    if (!btn) {
        return await asyncFn();
    }
    if (btn.disabled) return;
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = loadingText;
    try {
        return await asyncFn();
    } finally {
        btn.disabled = false;
        btn.textContent = prevText;
    }
}

function formatMoney(amount, currency = "RUB") {
    const num = Number(amount) || 0;
    const symbols = { RUB: "₽", USD: "$", EUR: "€" };
    const sym = symbols[currency] || "₽";
    return num.toLocaleString("ru-RU", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }) + " " + sym;
}

function showAlert(el, message, type = "error") {
    if (!el) return;
    el.textContent = message;
    el.className = `alert ${type}`;
    el.classList.remove("hidden");
}

function hideAlert(el) {
    if (!el) return;
    el.classList.add("hidden");
}

function createEl(tag, className = "", text = "") {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== "") el.textContent = text;
    return el;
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
            hideAlert(alertBox);

            if (tab.dataset.tab === "register") {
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
            tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === "login"));
            registerForm?.classList.add("hidden");
            loginForm?.classList.remove("hidden");
            hideAlert(alertBox);

            const emailInput = document.getElementById("loginEmail");
            const passInput = document.getElementById("loginPassword");
            if (emailInput) emailInput.value = "demo@example.ru";
            if (passInput) passInput.value = "demo1234";
        });
    }

    if (loginForm) {
        loginForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            hideAlert(alertBox);
            const submitBtn = loginForm.querySelector('button[type="submit"]');
            await withButtonLock(submitBtn, async () => {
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
            }, "Вход...");
        });
    }

    if (registerForm) {
        registerForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            hideAlert(alertBox);
            const submitBtn = registerForm.querySelector('button[type="submit"]');
            await withButtonLock(submitBtn, async () => {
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
            }, "Регистрация...");
        });
    }
}

function buildCategoryTotals(transactions, categories, type) {
    const filtered = transactions.filter((tx) => (tx.type || "expense") === type);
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

    return Array.from(totals.values()).sort((a, b) => b.sum - a.sum);
}

function renderAnalyticsChart(transactions, categories, type, viewMode) {
    const chartBox = document.getElementById("donutChart");
    const viewLabel = document.getElementById("chartViewLabel");
    const viewTitles = {
        donut: "Кольцевая",
        bar: "Гистограмма",
        progress: "Шкала долей"
    };
    if (viewLabel) {
        viewLabel.textContent = viewTitles[viewMode] || "Кольцевая";
    }
    if (!chartBox) return;

    chartBox.replaceChildren();
    const items = buildCategoryTotals(transactions, categories, type);
    if (!items.length) {
        chartBox.appendChild(createEl("p", "text-muted", "Нет операций для отображения диаграммы"));
        return;
    }

    const totalSum = items.reduce((acc, item) => acc + item.sum, 0);

    if (viewMode === "bar") {
        const maxSum = Math.max(...items.map((i) => i.sum), 1);
        const barChart = createEl("div", "bar-chart");

        items.forEach((item) => {
            const pctHeight = Math.max(4, Math.round((item.sum / maxSum) * 100));
            const col = createEl("div", "bar-col");
            const valLabel = createEl("div", "bar-value", formatMoney(item.sum));
            const track = createEl("div", "bar-track");
            const fill = createEl("div", "bar-fill");
            fill.style.height = `${pctHeight}%`;
            fill.style.backgroundColor = item.color;
            track.appendChild(fill);

            const nameLabel = createEl("div", "bar-label", item.name);
            nameLabel.title = item.name;

            col.appendChild(valLabel);
            col.appendChild(track);
            col.appendChild(nameLabel);
            barChart.appendChild(col);
        });

        chartBox.appendChild(barChart);
        return;
    }

    if (viewMode === "progress") {
        const list = createEl("div", "progress-list");
        items.forEach((item) => {
            const pct = Math.round((item.sum / totalSum) * 100);
            const row = createEl("div", "progress-row");

            const head = createEl("div", "progress-head");
            const left = createEl("div", "legend-left");
            const dot = createEl("span", "cat-dot");
            dot.style.backgroundColor = item.color;
            left.appendChild(dot);
            left.appendChild(createEl("span", "", item.name));

            const right = createEl("strong", "", `${formatMoney(item.sum)} (${pct}%)`);
            head.appendChild(left);
            head.appendChild(right);

            const track = createEl("div", "progress-track");
            const fill = createEl("div", "progress-fill");
            fill.style.width = `${pct}%`;
            fill.style.backgroundColor = item.color;
            track.appendChild(fill);

            row.appendChild(head);
            row.appendChild(track);
            list.appendChild(row);
        });

        chartBox.appendChild(list);
        return;
    }

    const wrapper = createEl("div", "chart-wrapper");
    const size = 180;
    const stroke = 28;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`);

    items.forEach((item) => {
        const fraction = item.sum / totalSum;
        const dash = fraction * circumference;
        const circle = document.createElementNS(svgNS, "circle");
        circle.setAttribute("cx", String(size / 2));
        circle.setAttribute("cy", String(size / 2));
        circle.setAttribute("r", String(radius));
        circle.setAttribute("fill", "transparent");
        circle.setAttribute("stroke", item.color);
        circle.setAttribute("stroke-width", String(stroke));
        circle.setAttribute("stroke-dasharray", `${dash} ${circumference - dash}`);
        circle.setAttribute("stroke-dashoffset", String(-offset));
        circle.setAttribute("transform", `rotate(-90 ${size / 2} ${size / 2})`);
        svg.appendChild(circle);
        offset += dash;
    });

    const legend = createEl("div", "chart-legend");
    items.forEach((item) => {
        const pct = Math.round((item.sum / totalSum) * 100);
        const row = createEl("div", "legend-item");
        const left = createEl("div", "legend-left");
        const dot = createEl("span", "cat-dot");
        dot.style.backgroundColor = item.color;
        left.appendChild(dot);
        left.appendChild(createEl("span", "", `${item.name} (${pct}%)`));

        const right = createEl("strong", "", formatMoney(item.sum));
        row.appendChild(left);
        row.appendChild(right);
        legend.appendChild(row);
    });

    wrapper.appendChild(svg);
    wrapper.appendChild(legend);
    chartBox.appendChild(wrapper);
}

function renderMonthlyLimits(transactions, categories) {
    const container = document.getElementById("limitsContainer");
    const monthLabel = document.getElementById("currentMonthLabel");
    if (!container) return;

    const now = new Date();
    const ymPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    if (monthLabel) {
        monthLabel.textContent = now.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    }

    container.replaceChildren();
    const limitedCats = categories.filter((c) => c.type === "expense" && Number(c.monthly_limit) > 0);
    if (!limitedCats.length) {
        container.appendChild(createEl("p", "text-muted", "Лимиты по категориям не заданы. Вы можете указать лимит на странице добавления."));
        return;
    }

    const spentByCat = new Map();
    transactions.forEach((tx) => {
        if ((tx.type || "expense") === "expense" && String(tx.date || "").startsWith(ymPrefix)) {
            const prev = spentByCat.get(tx.category_id) || 0;
            spentByCat.set(tx.category_id, prev + (Number(tx.amount) || 0));
        }
    });

    limitedCats.forEach((cat) => {
        const limit = Number(cat.monthly_limit);
        const spent = spentByCat.get(cat.id) || 0;
        const rawPct = (spent / limit) * 100;
        const barWidth = Math.min(100, Math.round(rawPct));

        let barColor = "#10b981";
        if (rawPct > 100) barColor = "#ef4444";
        else if (rawPct >= 80) barColor = "#f59e0b";

        const row = createEl("div", "progress-row");
        const head = createEl("div", "progress-head");

        const left = createEl("div", "legend-left");
        const dot = createEl("span", "cat-dot");
        dot.style.backgroundColor = cat.color || "#3a86ff";
        left.appendChild(dot);
        left.appendChild(createEl("span", "", cat.name));

        const statusText = `${formatMoney(spent)} из ${formatMoney(limit)} (${Math.round(rawPct)}%)`;
        const right = createEl("strong", rawPct > 100 ? "expense-text" : "", statusText);

        head.appendChild(left);
        head.appendChild(right);

        const track = createEl("div", "progress-track");
        const fill = createEl("div", "progress-fill");
        fill.style.width = `${barWidth}%`;
        fill.style.backgroundColor = barColor;
        track.appendChild(fill);

        row.appendChild(head);
        row.appendChild(track);
        container.appendChild(row);
    });
}

function renderTxItems(container, transactions, categories, limit = null, append = false) {
    if (!container) return;
    if (!append) {
        container.replaceChildren();
    }
    const list = limit ? transactions.slice(0, limit) : transactions;
    if (!list.length && !append) {
        container.appendChild(createEl("p", "text-muted", "Операций пока нет"));
        return;
    }

    const catMap = new Map(categories.map((c) => [c.id, c]));
    list.forEach((tx) => {
        const isIncome = (tx.type || "expense") === "income";
        const cat = catMap.get(tx.category_id) || {
            name: tx.category_name || "Категория",
            color: tx.category_color || "#3a86ff"
        };

        const link = createEl("a", "tx-item");
        link.href = `operation.html?id=${encodeURIComponent(tx.id)}`;

        const left = createEl("div", "tx-left");
        const dot = createEl("span", "cat-dot");
        dot.style.backgroundColor = cat.color;

        const info = createEl("div");
        const title = createEl("div", "tx-title", cat.name);
        const metaText = tx.comment ? `${tx.date} • ${tx.comment}` : String(tx.date || "");
        const meta = createEl("div", "tx-meta", metaText);

        info.appendChild(title);
        info.appendChild(meta);
        left.appendChild(dot);
        left.appendChild(info);

        const sign = isIncome ? "+" : "−";
        const amountEl = createEl("div", `tx-amount ${isIncome ? "income-text" : "expense-text"}`, `${sign}${formatMoney(tx.amount)}`);

        link.appendChild(left);
        link.appendChild(amountEl);
        container.appendChild(link);
    });
}

async function initDashboardPage() {
    const alertBox = document.getElementById("dashboardAlert");
    try {
        const [transactions, categories, me] = await Promise.all([
            apiRequest("/transactions"),
            apiRequest("/categories"),
            apiRequest("/auth/me").catch(() => null)
        ]);

        const emailLabel = document.getElementById("userEmailLabel");
        if (emailLabel && me) {
            emailLabel.textContent = `${me.name} (${me.email})`;
        }

        let incomeRub = 0;
        let expenseRub = 0;
        transactions.forEach((tx) => {
            if ((tx.type || "expense") === "income") incomeRub += Number(tx.amount) || 0;
            else expenseRub += Number(tx.amount) || 0;
        });
        const balanceRub = incomeRub - expenseRub;

        const balanceEl = document.getElementById("balanceAmount");
        const incomeEl = document.getElementById("incomeAmount");
        const expenseEl = document.getElementById("expenseAmount");
        const incomeNote = document.getElementById("incomeCurrencyNote");
        const expenseNote = document.getElementById("expenseCurrencyNote");
        const rateEl = document.getElementById("currencyRate");

        let rates = null;
        let activeCurrency = "RUB";

        function updateSummaryCards() {
            const divisor = activeCurrency === "USD" && rates?.USD
                ? rates.USD
                : activeCurrency === "EUR" && rates?.EUR
                    ? rates.EUR
                    : 1;
            const curCode = divisor === 1 ? "RUB" : activeCurrency;
            const noteText = curCode === "RUB" ? "(в ₽)" : `(в ${curCode})`;

            if (balanceEl) balanceEl.textContent = formatMoney(balanceRub / divisor, curCode);
            if (incomeEl) incomeEl.textContent = "+" + formatMoney(incomeRub / divisor, curCode);
            if (expenseEl) expenseEl.textContent = "−" + formatMoney(expenseRub / divisor, curCode);
            if (incomeNote) incomeNote.textContent = noteText;
            if (expenseNote) expenseNote.textContent = noteText;
        }

        updateSummaryCards();

        const currencyBtns = document.querySelectorAll(".currency-btn");
        currencyBtns.forEach((btn) => {
            if (btn.dataset.currency !== "RUB") {
                btn.disabled = true;
            }
            btn.addEventListener("click", () => {
                const target = btn.dataset.currency;
                if (target !== "RUB" && (!rates || !rates[target])) return;
                activeCurrency = target;
                currencyBtns.forEach((b) => b.classList.toggle("active", b.dataset.currency === target));
                updateSummaryCards();
            });
        });

        apiRequest("/rates").then((r) => {
            if (r && r.available && r.USD && r.EUR) {
                rates = r;
                if (rateEl) rateEl.textContent = `Курс ЦБ РФ: 1 $ = ${r.USD} ₽ • 1 € = ${r.EUR} ₽`;
                currencyBtns.forEach((b) => { b.disabled = false; });
            } else {
                if (rateEl) rateEl.textContent = "Курс недоступен";
            }
        }).catch(() => {
            if (rateEl) rateEl.textContent = "Курс недоступен";
        });

        let currentChartType = "expense";
        const viewModes = ["donut", "bar", "progress"];
        let currentViewIdx = 0;

        renderAnalyticsChart(transactions, categories, currentChartType, viewModes[currentViewIdx]);
        renderMonthlyLimits(transactions, categories);

        document.querySelectorAll("[data-chart-type]").forEach((btn) => {
            btn.addEventListener("click", () => {
                currentChartType = btn.dataset.chartType;
                document.querySelectorAll("[data-chart-type]").forEach((b) => b.classList.remove("active"));
                btn.classList.add("active");
                renderAnalyticsChart(transactions, categories, currentChartType, viewModes[currentViewIdx]);
            });
        });

        document.getElementById("prevChartBtn")?.addEventListener("click", () => {
            currentViewIdx = (currentViewIdx - 1 + viewModes.length) % viewModes.length;
            renderAnalyticsChart(transactions, categories, currentChartType, viewModes[currentViewIdx]);
        });

        document.getElementById("nextChartBtn")?.addEventListener("click", () => {
            currentViewIdx = (currentViewIdx + 1) % viewModes.length;
            renderAnalyticsChart(transactions, categories, currentChartType, viewModes[currentViewIdx]);
        });

        const recentList = document.getElementById("recentTxList");
        renderTxItems(recentList, transactions, categories, 5);

        const pwdForm = document.getElementById("changePasswordForm");
        const pwdAlert = document.getElementById("passwordAlert");
        if (pwdForm) {
            pwdForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                hideAlert(pwdAlert);
                const btn = pwdForm.querySelector('button[type="submit"]');
                await withButtonLock(btn, async () => {
                    try {
                        const old_password = document.getElementById("oldPassword").value;
                        const new_password = document.getElementById("newPassword").value;
                        const res = await apiRequest("/auth/change-password", {
                            method: "POST",
                            body: JSON.stringify({ old_password, new_password })
                        });
                        if (res.access_token) {
                            setToken(res.access_token);
                        }
                        pwdForm.reset();
                        showAlert(pwdAlert, "Пароль изменён, все старые сессии завершены", "success");
                    } catch (err) {
                        showAlert(pwdAlert, err.message, "error");
                    }
                }, "Обновление...");
            });
        }
    } catch (err) {
        showAlert(alertBox, err.message, "error");
    }
}

async function initTransactionsPage() {
    const listEl = document.getElementById("txList");
    const typeSelect = document.getElementById("filterType");
    const catSelect = document.getElementById("filterCategory");
    const dateFromInput = document.getElementById("filterDateFrom");
    const dateToInput = document.getElementById("filterDateTo");
    const sortSelect = document.getElementById("sortOrder");
    const searchInput = document.getElementById("searchInput");
    const loadMoreBtn = document.getElementById("loadMoreBtn");
    const alertBox = document.getElementById("historyAlert");

    const PAGE_SIZE = 15;
    let currentOffset = 0;
    let categories = [];

    try {
        categories = await apiRequest("/categories");
        if (catSelect) {
            catSelect.replaceChildren();
            catSelect.appendChild(createEl("option", "", "Все категории"));
            categories.forEach((c) => {
                const opt = createEl("option", "", `${c.name} (${c.type === "income" ? "доход" : "расход"})`);
                opt.value = String(c.id);
                catSelect.appendChild(opt);
            });
        }
    } catch (err) {
        showAlert(alertBox, err.message, "error");
        return;
    }

    async function fetchPage(reset = true) {
        if (reset) {
            currentOffset = 0;
        }
        const params = new URLSearchParams();
        if (typeSelect?.value) params.set("type", typeSelect.value);
        if (catSelect?.value) params.set("category_id", catSelect.value);
        if (dateFromInput?.value) params.set("date_from", dateFromInput.value);
        if (dateToInput?.value) params.set("date_to", dateToInput.value);
        if (searchInput?.value.trim()) params.set("search", searchInput.value.trim());
        if (sortSelect?.value) params.set("sort", sortSelect.value);
        params.set("limit", String(PAGE_SIZE));
        params.set("offset", String(currentOffset));

        try {
            const items = await apiRequest(`/transactions?${params.toString()}`);
            renderTxItems(listEl, items, categories, null, !reset);
            currentOffset += items.length;
            if (loadMoreBtn) {
                loadMoreBtn.classList.toggle("hidden", items.length < PAGE_SIZE);
            }
        } catch (err) {
            showAlert(alertBox, err.message, "error");
        }
    }

    typeSelect?.addEventListener("change", () => fetchPage(true));
    catSelect?.addEventListener("change", () => fetchPage(true));
    dateFromInput?.addEventListener("change", () => fetchPage(true));
    dateToInput?.addEventListener("change", () => fetchPage(true));
    sortSelect?.addEventListener("change", () => fetchPage(true));

    let searchTimer = null;
    searchInput?.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => fetchPage(true), 250);
    });

    document.getElementById("resetFiltersBtn")?.addEventListener("click", () => {
        if (typeSelect) typeSelect.value = "";
        if (catSelect) catSelect.value = "";
        if (dateFromInput) dateFromInput.value = "";
        if (dateToInput) dateToInput.value = "";
        if (sortSelect) sortSelect.value = "date_desc";
        if (searchInput) searchInput.value = "";
        fetchPage(true);
    });

    loadMoreBtn?.addEventListener("click", async () => {
        await withButtonLock(loadMoreBtn, () => fetchPage(false), "Загрузка...");
    });

    document.getElementById("exportCsvBtn")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        await withButtonLock(btn, async () => {
            try {
                const res = await fetch(`${API_BASE}/transactions/export/csv`, {
                    headers: { "Authorization": `Bearer ${getToken()}` }
                });
                if (res.status === 401 || res.status === 403) {
                    clearSessionAndRedirect();
                    return;
                }
                if (!res.ok) throw new Error("Не удалось выгрузить CSV");
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "transactions.csv";
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
            } catch (err) {
                showAlert(alertBox, err.message, "error");
            }
        }, "Выгрузка...");
    });

    const importForm = document.getElementById("importCsvForm");
    if (importForm) {
        importForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            hideAlert(alertBox);
            const fileInput = document.getElementById("csvFileInput");
            const file = fileInput?.files?.[0];
            if (!file) return;

            const btn = importForm.querySelector('button[type="submit"]');
            await withButtonLock(btn, async () => {
                try {
                    const formData = new FormData();
                    formData.append("file", file);
                    const result = await apiRequest("/transactions/import/csv", {
                        method: "POST",
                        body: formData
                    });
                    fileInput.value = "";
                    let msg = `Импортировано записей: ${result.imported}.`;
                    if (Array.isArray(result.errors) && result.errors.length > 0) {
                        msg += ` Пропущено с ошибками: ${result.errors.length} (${result.errors[0]})`;
                    }
                    showAlert(alertBox, msg, result.imported > 0 ? "success" : "error");
                    await fetchPage(true);
                } catch (err) {
                    showAlert(alertBox, err.message, "error");
                }
            }, "Импорт...");
        });
    }

    await fetchPage(true);
}

async function initAddPage() {
    const addTxForm = document.getElementById("addTxForm");
    const addCatForm = document.getElementById("addCategoryForm");
    const catSelect = document.getElementById("txCategory");
    const dateInput = document.getElementById("txDate");
    const saveTxBtn = document.getElementById("saveTxBtn");
    const saveCatBtn = document.getElementById("saveCatBtn");
    const manageList = document.getElementById("categoriesManageList");
    const alertBox = document.getElementById("addAlert");

    if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().split("T")[0];
    }

    let selectedType = "expense";
    let allCategories = [];
    let categoriesLoaded = false;

    function populateCategorySelect() {
        if (!catSelect) return;
        catSelect.replaceChildren();

        if (!categoriesLoaded) {
            const opt = createEl("option", "", "Ошибка загрузки категорий");
            opt.value = "";
            catSelect.appendChild(opt);
            if (saveTxBtn) saveTxBtn.disabled = true;
            return;
        }

        const filtered = allCategories.filter((c) => c.type === selectedType);
        if (!filtered.length) {
            const opt = createEl("option", "", `Нет категорий типа «${selectedType === "income" ? "Доход" : "Расход"}» — создайте ниже`);
            opt.value = "";
            catSelect.appendChild(opt);
            if (saveTxBtn) saveTxBtn.disabled = true;
            return;
        }

        filtered.forEach((c) => {
            const opt = createEl("option", "", c.name);
            opt.value = String(c.id);
            catSelect.appendChild(opt);
        });
        if (saveTxBtn) saveTxBtn.disabled = false;
    }

    function renderManageCategories() {
        if (!manageList) return;
        manageList.replaceChildren();

        if (!allCategories.length) {
            manageList.appendChild(createEl("p", "text-muted", "У вас пока нет категорий"));
            return;
        }

        allCategories.forEach((cat) => {
            const row = createEl("div", "tx-item");
            row.style.flexWrap = "wrap";

            const left = createEl("div", "tx-left");
            const dot = createEl("span", "cat-dot");
            dot.style.backgroundColor = cat.color || "#3a86ff";

            const info = createEl("div");
            const typeLabel = cat.type === "income" ? "Доход" : "Расход";
            const limitLabel = cat.type === "expense" && cat.monthly_limit
                ? ` • Лимит: ${formatMoney(cat.monthly_limit)}/мес`
                : "";
            info.appendChild(createEl("div", "tx-title", cat.name));
            info.appendChild(createEl("div", "tx-meta", `${typeLabel}${limitLabel}`));

            left.appendChild(dot);
            left.appendChild(info);

            const actions = createEl("div");
            actions.style.display = "flex";
            actions.style.gap = "8px";

            const editBtn = createEl("button", "btn btn-secondary btn-sm", "Изменить");
            editBtn.type = "button";
            editBtn.addEventListener("click", async () => {
                const newName = prompt("Новое название категории:", cat.name);
                if (newName === null) return;
                const trimmed = newName.trim();
                if (!trimmed) {
                    showAlert(alertBox, "Название категории не может быть пустым", "error");
                    return;
                }

                const body = { name: trimmed };
                if (cat.type === "expense") {
                    const currentLim = cat.monthly_limit ? String(cat.monthly_limit) : "";
                    const limInput = prompt("Месячный лимит в ₽ (оставьте пустым или 0, чтобы убрать лимит):", currentLim);
                    if (limInput !== null) {
                        const cleanedLim = limInput.trim();
                        if (cleanedLim === "" || Number(cleanedLim) === 0) {
                            body.monthly_limit = 0;
                        } else if (!Number.isNaN(Number(cleanedLim)) && Number(cleanedLim) > 0) {
                            body.monthly_limit = Number(cleanedLim);
                        } else {
                            showAlert(alertBox, "Лимит должен быть положительным числом", "error");
                            return;
                        }
                    }
                }

                await withButtonLock(editBtn, async () => {
                    try {
                        await apiRequest(`/categories/${cat.id}`, {
                            method: "PATCH",
                            body: JSON.stringify(body)
                        });
                        await loadCategories();
                        showAlert(alertBox, "Категория обновлена", "success");
                    } catch (err) {
                        showAlert(alertBox, err.message, "error");
                    }
                }, "...");
            });

            const delBtn = createEl("button", "btn btn-danger btn-sm", "Удалить");
            delBtn.type = "button";
            delBtn.addEventListener("click", async () => {
                if (!confirm(`Удалить категорию «${cat.name}»?`)) return;
                await withButtonLock(delBtn, async () => {
                    try {
                        await apiRequest(`/categories/${cat.id}`, { method: "DELETE" });
                        await loadCategories();
                        showAlert(alertBox, `Категория «${cat.name}» удалена`, "success");
                    } catch (err) {
                        showAlert(alertBox, err.message, "error");
                    }
                }, "...");
            });

            actions.appendChild(editBtn);
            actions.appendChild(delBtn);

            row.appendChild(left);
            row.appendChild(actions);
            manageList.appendChild(row);
        });
    }

    async function loadCategories() {
        try {
            const data = await apiRequest("/categories");
            allCategories = Array.isArray(data) ? data : [];
            categoriesLoaded = true;
        } catch (err) {
            allCategories = [];
            categoriesLoaded = false;
            showAlert(alertBox, `Не удалось загрузить категории: ${err.message}`, "error");
        }
        populateCategorySelect();
        renderManageCategories();
    }

    document.querySelectorAll(".type-tab[data-type]").forEach((btn) => {
        btn.addEventListener("click", () => {
            selectedType = btn.dataset.type;
            document.querySelectorAll(".type-tab[data-type]").forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            populateCategorySelect();
        });
    });

    await loadCategories();

    if (addTxForm) {
        addTxForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            hideAlert(alertBox);
            if (!categoriesLoaded || !catSelect?.value) {
                showAlert(alertBox, "Выберите доступную категорию перед сохранением", "error");
                return;
            }

            await withButtonLock(saveTxBtn, async () => {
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
            }, "Сохранение...");
        });
    }

    if (addCatForm) {
        addCatForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            hideAlert(alertBox);
            await withButtonLock(saveCatBtn, async () => {
                try {
                    const type = document.getElementById("catType")?.value || "expense";
                    const name = document.getElementById("catName").value.trim();
                    const color = document.getElementById("catColor")?.value || "#3a86ff";
                    const limitRaw = (document.getElementById("catLimit")?.value || "").trim();
                    const monthly_limit = type === "expense" && limitRaw !== "" ? parseFloat(limitRaw) : null;

                    await apiRequest("/categories", {
                        method: "POST",
                        body: JSON.stringify({ name, type, color, monthly_limit })
                    });

                    document.getElementById("catName").value = "";
                    if (document.getElementById("catLimit")) document.getElementById("catLimit").value = "";
                    selectedType = type;
                    document.querySelectorAll(".type-tab[data-type]").forEach((b) => {
                        b.classList.toggle("active", b.dataset.type === type);
                    });
                    await loadCategories();
                    showAlert(alertBox, `Категория «${name}» добавлена`, "success");
                } catch (err) {
                    showAlert(alertBox, err.message, "error");
                }
            }, "Добавление...");
        });
    }
}

async function initOperationPage() {
    const card = document.getElementById("opDetailCard");
    const alertBox = document.getElementById("opAlert");
    if (!card) return;

    const params = new URLSearchParams(window.location.search);
    const id = params.get("id");
    if (!id) {
        card.replaceChildren(createEl("p", "text-muted", "Операция не найдена"));
        return;
    }

    try {
        const [tx, categories] = await Promise.all([
            apiRequest(`/transactions/${encodeURIComponent(id)}`),
            apiRequest("/categories")
        ]);

        const isIncome = (tx.type || "expense") === "income";

        function renderViewMode() {
            card.replaceChildren();

            const header = createEl("div", "card-header");
            const titleWrap = createEl("div", "tx-left");
            const dot = createEl("span", "cat-dot");
            dot.style.backgroundColor = tx.category_color || "#3a86ff";
            titleWrap.appendChild(dot);
            titleWrap.appendChild(createEl("h2", "", tx.category_name || "Без категории"));

            const sumEl = createEl(
                "span",
                `tx-amount ${isIncome ? "income-text" : "expense-text"}`,
                `${isIncome ? "+" : "−"}${formatMoney(tx.amount)}`
            );
            header.appendChild(titleWrap);
            header.appendChild(sumEl);

            const typeP = createEl("p", "text-muted", `Тип: ${isIncome ? "Доход" : "Расход"}`);
            typeP.style.marginBottom = "8px";
            const dateP = createEl("p", "text-muted", `Дата: ${tx.date}`);
            dateP.style.marginBottom = "8px";
            const commentP = createEl("p", "", `Комментарий: ${tx.comment || "—"}`);
            commentP.style.marginBottom = "18px";

            const btnRow = createEl("div");
            btnRow.style.display = "flex";
            btnRow.style.gap = "10px";
            btnRow.style.flexWrap = "wrap";

            const editBtn = createEl("button", "btn btn-primary", "Редактировать");
            editBtn.type = "button";
            editBtn.addEventListener("click", renderEditMode);

            const delBtn = createEl("button", "btn btn-danger", "Удалить операцию");
            delBtn.type = "button";
            delBtn.addEventListener("click", async () => {
                if (!confirm("Вы действительно хотите удалить эту операцию?")) return;
                await withButtonLock(delBtn, async () => {
                    try {
                        await apiRequest(`/transactions/${tx.id}`, { method: "DELETE" });
                        window.location.href = "transactions.html";
                    } catch (err) {
                        showAlert(alertBox, err.message, "error");
                    }
                }, "Удаление...");
            });

            const backLink = createEl("a", "btn btn-secondary", "Назад к списку");
            backLink.href = "transactions.html";

            btnRow.appendChild(editBtn);
            btnRow.appendChild(delBtn);
            btnRow.appendChild(backLink);

            card.appendChild(header);
            card.appendChild(typeP);
            card.appendChild(dateP);
            card.appendChild(commentP);
            card.appendChild(btnRow);
        }

        function renderEditMode() {
            card.replaceChildren();
            const header = createEl("div", "card-header");
            header.appendChild(createEl("h2", "", "Редактирование операции"));
            card.appendChild(header);

            const form = createEl("form");

            const gCat = createEl("div", "form-group");
            gCat.appendChild(createEl("label", "", "Категория"));
            const catSel = createEl("select");
            const sameTypeCats = categories.filter((c) => c.type === tx.type);
            (sameTypeCats.length ? sameTypeCats : categories).forEach((c) => {
                const opt = createEl("option", "", `${c.name} (${c.type === "income" ? "доход" : "расход"})`);
                opt.value = String(c.id);
                if (c.id === tx.category_id) opt.selected = true;
                catSel.appendChild(opt);
            });
            gCat.appendChild(catSel);

            const gAmt = createEl("div", "form-group");
            gAmt.appendChild(createEl("label", "", "Сумма (₽)"));
            const amtInput = createEl("input");
            amtInput.type = "number";
            amtInput.step = "0.01";
            amtInput.min = "0.01";
            amtInput.required = true;
            amtInput.value = String(tx.amount);
            gAmt.appendChild(amtInput);

            const gDate = createEl("div", "form-group");
            gDate.appendChild(createEl("label", "", "Дата"));
            const dateInp = createEl("input");
            dateInp.type = "date";
            dateInp.required = true;
            dateInp.value = String(tx.date);
            gDate.appendChild(dateInp);

            const gCom = createEl("div", "form-group");
            gCom.appendChild(createEl("label", "", "Комментарий"));
            const comInp = createEl("input");
            comInp.type = "text";
            comInp.maxLength = 300;
            comInp.value = tx.comment || "";
            gCom.appendChild(comInp);

            const actions = createEl("div");
            actions.style.display = "flex";
            actions.style.gap = "10px";
            actions.style.flexWrap = "wrap";

            const saveBtn = createEl("button", "btn btn-primary", "Сохранить изменения");
            saveBtn.type = "submit";

            const cancelBtn = createEl("button", "btn btn-secondary", "Отмена");
            cancelBtn.type = "button";
            cancelBtn.addEventListener("click", renderViewMode);

            actions.appendChild(saveBtn);
            actions.appendChild(cancelBtn);

            form.appendChild(gCat);
            form.appendChild(gAmt);
            form.appendChild(gDate);
            form.appendChild(gCom);
            form.appendChild(actions);

            form.addEventListener("submit", async (e) => {
                e.preventDefault();
                hideAlert(alertBox);
                await withButtonLock(saveBtn, async () => {
                    try {
                        const updated = await apiRequest(`/transactions/${tx.id}`, {
                            method: "PATCH",
                            body: JSON.stringify({
                                category_id: parseInt(catSel.value, 10),
                                amount: parseFloat(amtInput.value),
                                date: dateInp.value,
                                comment: comInp.value.trim()
                            })
                        });
                        Object.assign(tx, updated);
                        showAlert(alertBox, "Изменения сохранены", "success");
                        renderViewMode();
                    } catch (err) {
                        showAlert(alertBox, err.message, "error");
                    }
                }, "Сохранение...");
            });

            card.appendChild(form);
        }

        renderViewMode();
    } catch (err) {
        card.replaceChildren(createEl("p", "text-muted", err.message));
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
