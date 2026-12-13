/* ================================================================
   PERSONAL EXPENSE TRACKER — script.js
   ================================================================ */

const STORAGE_KEY = "expenses";
const THEME_KEY = "theme";
const BUDGET_KEY = "expense_monthly_budget";
const CURRENCY_KEY = "expense_currency";
const CUSTOM_CATS_KEY = "expense_custom_categories";
const RECURRING_KEY = "expense_recurring_bills";

const DEFAULT_CATEGORIES = [
  { name: "Food", icon: "🍔", color: "#f59e0b" },
  { name: "Travel", icon: "✈️", color: "#0ea5e9" },
  { name: "Shopping", icon: "🛍️", color: "#ec4899" },
  { name: "Education", icon: "📚", color: "#6366f1" },
  { name: "Entertainment", icon: "🎬", color: "#8b5cf6" },
  { name: "Health", icon: "💊", color: "#10b981" },
  { name: "Bills", icon: "🧾", color: "#ef4444" },
  { name: "Utilities", icon: "💡", color: "#eab308" },
  { name: "Other", icon: "🔖", color: "#64748b" }
];

const CUSTOM_COLORS = ["#06b6d4", "#a855f7", "#f43f5e", "#14b8a6", "#f97316", "#3b82f6"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

let editingExpenseId = null;
let deletingExpenseId = null;
let currentSort = { field: "date", dir: "desc" };
let lastFilteredExpenses = [];

/* ================================================================
   SAFE LOCALSTORAGE DATA LAYER
   ================================================================ */
function safeGetJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function loadExpenses() { return safeGetJSON(STORAGE_KEY, []); }
function saveExpenses(expenses) { localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses)); }

function loadTheme() { return localStorage.getItem(THEME_KEY) || "dark"; }
function saveTheme(theme) { localStorage.setItem(THEME_KEY, theme); }

function loadCurrency() { return localStorage.getItem(CURRENCY_KEY) || "₹"; }
function saveCurrency(sym) { localStorage.setItem(CURRENCY_KEY, sym); }

function loadMonthlyBudget() {
  const n = Number(localStorage.getItem(BUDGET_KEY) || "0");
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function saveMonthlyBudget(val) { localStorage.setItem(BUDGET_KEY, String(Math.max(0, Number(val) || 0))); }

function loadCustomCategories() { return safeGetJSON(CUSTOM_CATS_KEY, []); }
function saveCustomCategories(cats) { localStorage.setItem(CUSTOM_CATS_KEY, JSON.stringify(cats)); }

function loadRecurringBills() { return safeGetJSON(RECURRING_KEY, []); }
function saveRecurringBills(list) { localStorage.setItem(RECURRING_KEY, JSON.stringify(list)); }

function getAllCategories() {
  return [...DEFAULT_CATEGORIES, ...loadCustomCategories()];
}

/* ================================================================
   UTILITY HELPERS
   ================================================================ */
function generateNextId(expenses) {
  if (expenses.length === 0) return 1;
  return Math.max(...expenses.map(e => Number(e.id) || 0)) + 1;
}

function formatCurrency(amount) {
  const sym = loadCurrency();
  const value = Number(amount);
  const safe = Number.isFinite(value) ? value : 0;
  const locale = sym === "₹" ? "en-IN" : "en-US";
  return sym + safe.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(isoDate) {
  if (!isoDate) return "-";
  const d = new Date(isoDate + "T00:00:00");
  if (Number.isNaN(d.getTime())) return isoDate;
  const day = String(d.getDate()).padStart(2, "0");
  const month = d.toLocaleString("en-US", { month: "short" });
  return `${day} ${month} ${d.getFullYear()}`;
}

function getCategoryInfo(name) {
  return getAllCategories().find(c => c.name === name) || { name, icon: "🔖", color: "#64748b" };
}

function escapeHtml(str) {
  if (str === undefined || str === null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeCsvCell(value) {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ================================================================
   EXPENSE CRUD (STABLE IDs — NO RENUMBERING ON DELETE)
   ================================================================ */
function addExpense(amount, category, description, date) {
  const expenses = loadExpenses();
  const newExpense = {
    id: generateNextId(expenses),
    amount: Math.round(parseFloat(amount) * 100) / 100,
    category,
    description: description.trim(),
    date
  };
  expenses.push(newExpense);
  saveExpenses(expenses);
  checkBudgetThreshold();
  return newExpense;
}

function updateExpense(id, amount, category, description, date) {
  const expenses = loadExpenses();
  const expense = expenses.find(e => e.id === id);
  if (!expense) return false;
  expense.amount = Math.round(parseFloat(amount) * 100) / 100;
  expense.category = category;
  expense.description = description.trim();
  expense.date = date;
  saveExpenses(expenses);
  return true;
}

function deleteExpense(id) {
  saveExpenses(loadExpenses().filter(e => e.id !== id));
}

function clearAllExpenses() {
  saveExpenses([]);
}

function checkBudgetThreshold() {
  const budget = loadMonthlyBudget();
  if (!budget) return;
  const stats = calculateOverallStats(loadExpenses());
  const pct = (stats.thisMonthTotal / budget) * 100;
  if (pct >= 100) {
    showToast(`Budget Exceeded! This month's spending is ${pct.toFixed(0)}% of your budget.`, "error");
  } else if (pct >= 80) {
    showToast(`Budget Alert: You've used ${pct.toFixed(0)}% of your monthly budget.`, "info");
  }
}

/* ================================================================
   SEARCH, FILTER & SORT LOGIC
   ================================================================ */
function searchExpenses(expenses, query) {
  if (!query) return expenses;
  const q = query.trim().toLowerCase();
  return expenses.filter(e =>
    String(e.id) === q ||
    e.category.toLowerCase().includes(q) ||
    e.description.toLowerCase().includes(q)
  );
}

function filterExpenses(expenses, { category = "all", month = "all", year = "all", minAmount = "", maxAmount = "" } = {}) {
  const minVal = minAmount !== "" && Number.isFinite(Number(minAmount)) ? Number(minAmount) : null;
  const maxVal = maxAmount !== "" && Number.isFinite(Number(maxAmount)) ? Number(maxAmount) : null;

  return expenses.filter(e => {
    const d = new Date(e.date + "T00:00:00");
    if (category !== "all" && e.category !== category) return false;
    if (month !== "all" && (d.getMonth() + 1) !== Number(month)) return false;
    if (year !== "all" && d.getFullYear() !== Number(year)) return false;
    if (minVal !== null && e.amount < minVal) return false;
    if (maxVal !== null && e.amount > maxVal) return false;
    return true;
  });
}

function sortExpensesList(list) {
  const dir = currentSort.dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    if (currentSort.field === "amount") return (a.amount - b.amount) * dir || (b.id - a.id);
    if (currentSort.field === "category") return a.category.localeCompare(b.category) * dir || (b.id - a.id);
    return (new Date(a.date) - new Date(b.date)) * dir || (b.id - a.id);
  });
}

function getDistinctYears(expenses) {
  const years = new Set(
    expenses
      .map(e => new Date(e.date + "T00:00:00").getFullYear())
      .filter(y => Number.isFinite(y))
  );
  years.add(new Date().getFullYear());
  return Array.from(years).sort((a, b) => b - a);
}

/* ================================================================
   ANALYTICS CALCULATIONS
   ================================================================ */
function calculateMonthlySummary(expenses, month, year) {
  const matched = expenses.filter(e => {
    const d = new Date(e.date + "T00:00:00");
    return (d.getMonth() + 1) === Number(month) && d.getFullYear() === Number(year);
  });
  if (matched.length === 0) {
    return { total: 0, count: 0, average: 0, highest: 0, lowest: 0, expenses: [] };
  }
  const amounts = matched.map(e => e.amount);
  const total = amounts.reduce((sum, a) => sum + a, 0);
  return {
    total,
    count: matched.length,
    average: total / matched.length,
    highest: Math.max(...amounts),
    lowest: Math.min(...amounts),
    expenses: matched
  };
}

function calculateCategorySpending(expenses) {
  const totals = {};
  let grandTotal = 0;
  getAllCategories().forEach(c => { totals[c.name] = 0; });

  expenses.forEach(e => {
    if (!(e.category in totals)) totals[e.category] = 0;
    totals[e.category] += e.amount;
    grandTotal += e.amount;
  });

  const breakdown = Object.keys(totals).map(name => ({
    category: name,
    amount: totals[name],
    percentage: grandTotal > 0 ? (totals[name] / grandTotal) * 100 : 0
  }));
  breakdown.sort((a, b) => b.amount - a.amount);
  return { breakdown, grandTotal };
}

function calculateMonthlyTotalsForYear(expenses, year) {
  const totals = new Array(12).fill(0);
  expenses.forEach(e => {
    const d = new Date(e.date + "T00:00:00");
    if (d.getFullYear() === Number(year)) totals[d.getMonth()] += e.amount;
  });
  return totals;
}

function calculateOverallStats(expenses) {
  const total = expenses.reduce((sum, e) => sum + e.amount, 0);
  const count = expenses.length;
  const average = count > 0 ? total / count : 0;
  const now = new Date();
  const thisMonthExpenses = expenses.filter(e => {
    const d = new Date(e.date + "T00:00:00");
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
  const thisMonthTotal = thisMonthExpenses.reduce((sum, e) => sum + e.amount, 0);
  return { total, count, average, thisMonthTotal, thisMonthCount: thisMonthExpenses.length };
}

/* ================================================================
   UI — NAVIGATION, TOASTS & MODALS
   ================================================================ */
function navigateTo(pageId) {
  document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
  document.getElementById(`page-${pageId}`).classList.add("active");

  document.querySelectorAll(".nav-item").forEach(btn => btn.classList.remove("active"));
  const activeBtn = document.querySelector(`.nav-item[data-page="${pageId}"]`);
  if (activeBtn) activeBtn.classList.add("active");

  if (pageId === "dashboard") renderDashboard();
  if (pageId === "all-expenses") renderAllExpensesPage();
  if (pageId === "monthly-summary") renderMonthlySummaryPage();
  if (pageId === "category-analysis") renderCategoryAnalysisPage();
  if (pageId === "add-expense") prefillAddExpenseDate();
  if (pageId === "settings") renderSettingsPage();

  closeMobileSidebar();
  window.scrollTo(0, 0);
}

function closeMobileSidebar() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("sidebarOverlay").classList.remove("show");
}
function openMobileSidebar() {
  document.getElementById("sidebar").classList.add("open");
  document.getElementById("sidebarOverlay").classList.add("show");
}

function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  const icons = { success: "✅", error: "⚠️", info: "ℹ️" };
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${icons[type] || ""}</span><span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("fade-out");
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function openEditModal(id) {
  const expense = loadExpenses().find(e => e.id === id);
  if (!expense) return;
  editingExpenseId = id;
  document.getElementById("editId").value = expense.id;
  document.getElementById("editAmount").value = expense.amount;
  const editCat = document.getElementById("editCategory");
  editCat.value = expense.category;
  syncGlassSelect(editCat);
  document.getElementById("editDescription").value = expense.description;
  const editDate = document.getElementById("editDate");
  editDate.value = expense.date;
  syncGlassDateDisplay(editDate);
  clearEditErrors();
  document.getElementById("editModal").classList.remove("hidden");
}
function closeEditModal() { document.getElementById("editModal").classList.add("hidden"); editingExpenseId = null; }

function openDeleteModal(id) { deletingExpenseId = id; document.getElementById("deleteModal").classList.remove("hidden"); }
function closeDeleteModal() { document.getElementById("deleteModal").classList.add("hidden"); deletingExpenseId = null; }

function clearEditErrors() {
  ["editErrorAmount", "editErrorCategory", "editErrorDescription", "editErrorDate"].forEach(id => {
    document.getElementById(id).textContent = "";
  });
}
function clearAddErrors() {
  ["errorAmount", "errorCategory", "errorDescription", "errorDate"].forEach(id => {
    document.getElementById(id).textContent = "";
  });
}

/* ================================================================
   DROPDOWN POPULATORS (PRESERVE USER SELECTIONS)
   ================================================================ */
function populateCategoryDropdowns() {
  const cats = getAllCategories();
  const options = cats.map(c => `<option value="${escapeHtml(c.name)}">${c.icon} ${escapeHtml(c.name)}</option>`).join("");

  const addCat = document.getElementById("expenseCategory");
  const editCat = document.getElementById("editCategory");
  const filterCat = document.getElementById("filterCategory");
  const prevFilter = filterCat.value || "all";

  addCat.innerHTML = `<option value="">Select category</option>` + options;
  editCat.innerHTML = options;
  filterCat.innerHTML = `<option value="all">All Categories</option>` + options;
  if (Array.from(filterCat.options).some(o => o.value === prevFilter)) filterCat.value = prevFilter;
  syncAllGlassSelects();
}

function populateMonthDropdowns() {
  const optionsWithAll = `<option value="all">All Months</option>` +
    MONTH_NAMES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join("");
  const optionsOnly = MONTH_NAMES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join("");

  document.getElementById("filterMonth").innerHTML = optionsWithAll;
  document.getElementById("summaryMonth").innerHTML = optionsOnly;
  document.getElementById("summaryMonth").value = new Date().getMonth() + 1;
  syncAllGlassSelects();
}

function populateYearDropdowns() {
  const years = getDistinctYears(loadExpenses());
  const currentYear = String(new Date().getFullYear());

  const filterYear = document.getElementById("filterYear");
  const prevFilterYear = filterYear.value || "all";
  filterYear.innerHTML = `<option value="all">All Years</option>` + years.map(y => `<option value="${y}">${y}</option>`).join("");
  if (Array.from(filterYear.options).some(o => o.value === prevFilterYear)) filterYear.value = prevFilterYear;

  const summaryYear = document.getElementById("summaryYear");
  const prevSummaryYear = summaryYear.value || currentYear;
  summaryYear.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join("");
  summaryYear.value = Array.from(summaryYear.options).some(o => o.value === prevSummaryYear) ? prevSummaryYear : currentYear;

  syncAllGlassSelects();
}

function prefillAddExpenseDate() {
  const dateInput = document.getElementById("expenseDate");
  if (!dateInput.value) {
    dateInput.value = todayISO();
    syncGlassDateDisplay(dateInput);
  }
}

/* ================================================================
   RENDERERS
   ================================================================ */
function renderGreeting() {
  const hour = new Date().getHours();
  let greeting = "Good evening 👋";
  if (hour < 12) greeting = "Good morning ☀️";
  else if (hour < 17) greeting = "Good afternoon 🌤️";

  document.getElementById("greetingText").textContent = greeting;
  const now = new Date();
  const dateStr = now.toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });
  document.getElementById("dateIndicator").textContent = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()} · ${dateStr}`;
}

function renderDashboard() {
  renderGreeting();
  document.getElementById("sidebarCurrencyLabel").textContent = `Currency: ${loadCurrency()}`;
  const expenses = loadExpenses();
  const stats = calculateOverallStats(expenses);

  document.getElementById("statTotalSpending").textContent = formatCurrency(stats.total);
  document.getElementById("statTotalSub").textContent = `${stats.count} transaction${stats.count !== 1 ? "s" : ""} recorded`;
  document.getElementById("statThisMonth").textContent = formatCurrency(stats.thisMonthTotal);
  document.getElementById("statMonthSub").textContent = `${stats.thisMonthCount} expense${stats.thisMonthCount !== 1 ? "s" : ""} this month`;
  document.getElementById("statCount").textContent = stats.count;
  document.getElementById("statAverage").textContent = formatCurrency(stats.average);

  // Budget Widget
  const budget = loadMonthlyBudget();
  const textEl = document.getElementById("budgetWidgetText");
  const fillEl = document.getElementById("budgetWidgetFill");
  fillEl.classList.remove("warn", "over");
  if (!budget) {
    textEl.textContent = "Not Set (Set in Settings)";
    fillEl.style.width = "0%";
  } else {
    const pct = Math.min(100, (stats.thisMonthTotal / budget) * 100);
    textEl.textContent = `${formatCurrency(stats.thisMonthTotal)} / ${formatCurrency(budget)}`;
    fillEl.style.width = `${pct}%`;
    if (stats.thisMonthTotal > budget) fillEl.classList.add("over");
    else if (pct >= 80) fillEl.classList.add("warn");
  }

  renderRecentExpenses(expenses);
  renderDashboardCategoryList(expenses);
  renderRecurringQuickList();
}

function renderRecentExpenses(expenses) {
  const container = document.getElementById("recentExpensesList");
  if (expenses.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🧾</div>
        <h3>No expenses yet</h3>
        <p>Start tracking your spending by adding your first expense.</p>
        <button class="btn btn-primary" data-nav="add-expense">+ Add Expense</button>
      </div>`;
    return;
  }
  const recent = [...expenses].sort((a, b) => new Date(b.date) - new Date(a.date) || b.id - a.id).slice(0, 5);
  container.innerHTML = recent.map(e => {
    const cat = getCategoryInfo(e.category);
    return `
      <div class="recent-expense-item">
        <div class="recent-icon" style="background:${cat.color}22; color:${cat.color}">${cat.icon}</div>
        <div class="recent-details">
          <span class="recent-desc">${escapeHtml(e.description)}</span>
          <span class="recent-meta">${escapeHtml(cat.name)} · ${formatDate(e.date)}</span>
        </div>
        <div class="recent-amount">${formatCurrency(e.amount)}</div>
      </div>`;
  }).join("");
}

function renderDashboardCategoryList(expenses) {
  const container = document.getElementById("dashboardCategoryList");
  const { breakdown } = calculateCategorySpending(expenses);
  const top = breakdown.filter(b => b.amount > 0).slice(0, 5);
  if (top.length === 0) {
    container.innerHTML = `<div class="empty-state" style="padding:20px;"><p>Category insights appear once you add expenses.</p></div>`;
    return;
  }
  container.innerHTML = top.map(b => {
    const cat = getCategoryInfo(b.category);
    return `
      <div class="mini-category-row">
        <span class="mini-cat-dot" style="background:${cat.color}"></span>
        <span class="mini-cat-name">${cat.icon} ${escapeHtml(cat.name)}</span>
        <span class="mini-cat-amount">${formatCurrency(b.amount)}</span>
      </div>`;
  }).join("");
}

function renderRecurringQuickList() {
  const container = document.getElementById("recurringQuickList");
  const bills = loadRecurringBills();
  if (bills.length === 0) {
    container.innerHTML = `<p style="font-size:12.5px;color:var(--text-muted);">Check "Save as Quick Recurring Bill" when adding an expense.</p>`;
    return;
  }
  container.innerHTML = bills.map(b => `
    <div class="recurring-item">
      <div>
        <strong>${escapeHtml(b.description)}</strong>
        <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(b.category)} · ${formatCurrency(b.amount)}</div>
      </div>
      <div class="recurring-actions">
        <button type="button" class="btn btn-primary btn-sm" data-rec-log="${b.id}">+ Log</button>
        <button type="button" class="btn btn-secondary btn-sm" data-rec-del="${b.id}">×</button>
      </div>
    </div>
  `).join("");
}

function renderAllExpensesPage() {
  populateYearDropdowns();
  renderExpensesTable();
}

function renderExpensesTable() {
  const expenses = loadExpenses();
  const state = {
    search: document.getElementById("searchInput").value,
    category: document.getElementById("filterCategory").value,
    month: document.getElementById("filterMonth").value,
    year: document.getElementById("filterYear").value,
    minAmount: document.getElementById("filterMinAmount").value,
    maxAmount: document.getElementById("filterMaxAmount").value
  };

  if (state.minAmount !== "" && state.maxAmount !== "" && Number(state.minAmount) > Number(state.maxAmount)) {
    showToast("Min Amount cannot be greater than Max Amount.", "error");
  }

  let result = filterExpenses(expenses, state);
  result = searchExpenses(result, state.search);
  result = sortExpensesList(result);
  lastFilteredExpenses = result;

  const tbody = document.getElementById("expensesTableBody");
  const emptyState = document.getElementById("expensesEmptyState");
  const tableWrapper = document.querySelector("#page-all-expenses .table-wrapper");

  if (expenses.length === 0) {
    tableWrapper.classList.add("hidden");
    emptyState.classList.remove("hidden");
    return;
  }
  tableWrapper.classList.remove("hidden");

  if (result.length === 0) {
    emptyState.classList.remove("hidden");
    emptyState.innerHTML = `<div class="empty-icon">🔍</div><h3>No matching expenses</h3><p>Try adjusting your search or filters.</p>`;
    tbody.innerHTML = "";
    return;
  }
  emptyState.classList.add("hidden");

  tbody.innerHTML = result.map(e => {
    const cat = getCategoryInfo(e.category);
    return `
      <tr>
        <td>#${e.id}</td>
        <td class="amount-cell">${formatCurrency(e.amount)}</td>
        <td><span class="badge" style="background:${cat.color}22; color:${cat.color}">${cat.icon} ${escapeHtml(cat.name)}</span></td>
        <td>${escapeHtml(e.description)}</td>
        <td>${formatDate(e.date)}</td>
        <td class="actions-cell">
          <button type="button" class="btn-icon-sm" title="Edit" data-exp-edit="${e.id}">✏️</button>
          <button type="button" class="btn-icon-sm" title="Delete" data-exp-del="${e.id}">🗑️</button>
        </td>
      </tr>`;
  }).join("");
}

function clearAllFilters() {
  document.getElementById("searchInput").value = "";
  document.getElementById("filterCategory").value = "all";
  document.getElementById("filterMonth").value = "all";
  document.getElementById("filterYear").value = "all";
  document.getElementById("filterMinAmount").value = "";
  document.getElementById("filterMaxAmount").value = "";
  syncAllGlassSelects();
  renderExpensesTable();
}

function renderMonthlySummaryPage() {
  populateYearDropdowns();
  updateMonthlySummary();
}

function updateMonthlySummary() {
  const month = document.getElementById("summaryMonth").value;
  const year = document.getElementById("summaryYear").value;
  const expenses = loadExpenses();
  const summary = calculateMonthlySummary(expenses, month, year);

  document.getElementById("msTotal").textContent = formatCurrency(summary.total);
  document.getElementById("msCount").textContent = summary.count;
  document.getElementById("msAverage").textContent = formatCurrency(summary.average);
  document.getElementById("msHighest").textContent = formatCurrency(summary.highest);
  document.getElementById("msLowest").textContent = formatCurrency(summary.lowest);
  document.getElementById("chartYearLabel").textContent = year;

  renderMonthlyBarChart(expenses, year, Number(month));

  const tbody = document.getElementById("monthlyExpensesBody");
  const emptyState = document.getElementById("monthlyEmptyState");
  const tableWrapper = document.querySelector("#page-monthly-summary .table-wrapper");

  if (summary.expenses.length === 0) {
    tableWrapper.classList.add("hidden");
    emptyState.classList.remove("hidden");
    return;
  }
  tableWrapper.classList.remove("hidden");
  emptyState.classList.add("hidden");

  const sorted = [...summary.expenses].sort((a, b) => new Date(b.date) - new Date(a.date) || b.id - a.id);
  tbody.innerHTML = sorted.map(e => {
    const cat = getCategoryInfo(e.category);
    return `
      <tr>
        <td>#${e.id}</td>
        <td class="amount-cell">${formatCurrency(e.amount)}</td>
        <td><span class="badge" style="background:${cat.color}22; color:${cat.color}">${cat.icon} ${escapeHtml(cat.name)}</span></td>
        <td>${escapeHtml(e.description)}</td>
        <td>${formatDate(e.date)}</td>
      </tr>`;
  }).join("");
}

function renderMonthlyBarChart(expenses, year, activeMonth) {
  const totals = calculateMonthlyTotalsForYear(expenses, year);
  const maxValue = Math.max(...totals, 1);
  document.getElementById("monthlyBarChart").innerHTML = totals.map((amount, index) => {
    const heightPct = amount > 0 ? Math.max((amount / maxValue) * 100, 4) : 2;
    const isActive = (index + 1) === activeMonth;
    return `
      <div class="bar-column">
        <span class="bar-value-label">${amount > 0 ? formatCurrency(amount) : ""}</span>
        <div class="bar-fill-wrapper">
          <div class="bar-fill ${isActive ? "active-bar" : ""}" style="height:${heightPct}%" title="${MONTH_NAMES[index]}: ${formatCurrency(amount)}"></div>
        </div>
        <span class="bar-label">${MONTH_NAMES[index].slice(0, 3)}</span>
      </div>`;
  }).join("");
}

function renderCategoryAnalysisPage() {
  const { breakdown, grandTotal } = calculateCategorySpending(loadExpenses());
  renderDonutChart(breakdown, grandTotal);
  renderCategoryBreakdownList(breakdown, grandTotal);
}

function renderDonutChart(breakdown, grandTotal) {
  const donut = document.getElementById("donutChart");
  const legend = document.getElementById("donutLegend");
  document.getElementById("donutTotal").textContent = formatCurrency(grandTotal);

  const active = breakdown.filter(b => b.amount > 0);
  if (grandTotal === 0 || active.length === 0) {
    donut.style.background = "conic-gradient(var(--border) 0 100%)";
    legend.innerHTML = `<p style="color:var(--text-secondary);font-size:13.5px;">No spending data available yet.</p>`;
    return;
  }

  let cumulative = 0;
  const gradientParts = active.map((b, idx) => {
    const cat = getCategoryInfo(b.category);
    const start = cumulative;
    cumulative = idx === active.length - 1 ? 100 : cumulative + b.percentage;
    return `${cat.color} ${start.toFixed(4)}% ${cumulative.toFixed(4)}%`;
  });
  donut.style.background = `conic-gradient(${gradientParts.join(", ")})`;

  legend.innerHTML = active.map(b => {
    const cat = getCategoryInfo(b.category);
    return `
      <div class="legend-item">
        <span class="legend-dot" style="background:${cat.color}"></span>
        <span class="legend-name">${cat.icon} ${escapeHtml(cat.name)}</span>
        <span class="legend-pct">${b.percentage.toFixed(1)}%</span>
      </div>`;
  }).join("");
}

function renderCategoryBreakdownList(breakdown, grandTotal) {
  const container = document.getElementById("categoryBreakdownList");
  const emptyState = document.getElementById("categoryEmptyState");
  const totalRow = document.getElementById("categoryTotalRow");
  document.getElementById("categoryGrandTotal").textContent = formatCurrency(grandTotal);

  if (grandTotal === 0) {
    container.classList.add("hidden");
    totalRow.classList.add("hidden");
    emptyState.classList.remove("hidden");
    return;
  }
  container.classList.remove("hidden");
  totalRow.classList.remove("hidden");
  emptyState.classList.add("hidden");

  container.innerHTML = breakdown.map(b => {
    const cat = getCategoryInfo(b.category);
    return `
      <div class="category-row">
        <div class="category-row-top">
          <div class="category-name-group">
            <span class="category-icon-badge" style="background:${cat.color}22;color:${cat.color}">${cat.icon}</span>
            ${escapeHtml(cat.name)}
          </div>
          <div class="category-amounts">
            <span class="category-amount">${formatCurrency(b.amount)}</span>
            <span class="category-percent">${b.percentage.toFixed(1)}%</span>
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${b.percentage}%;background:${cat.color}"></div>
        </div>
      </div>`;
  }).join("");
}

function renderSettingsPage() {
  document.getElementById("monthlyBudgetInput").value = loadMonthlyBudget() || "";
  const currEl = document.getElementById("currencySelect");
  currEl.value = loadCurrency();
  syncGlassSelect(currEl);

  const custom = loadCustomCategories();
  const listEl = document.getElementById("customCategoriesList");
  listEl.innerHTML = custom.length === 0
    ? `<p style="font-size:12.5px;color:var(--text-muted);">No custom categories added yet.</p>`
    : custom.map(c => `
      <span class="custom-cat-chip">
        ${c.icon} ${escapeHtml(c.name)}
        <button type="button" data-del-cat="${escapeHtml(c.name)}">&times;</button>
      </span>
    `).join("");
}

/* ================================================================
   CSV EXPORT / IMPORT & JSON BACKUP
   ================================================================ */
function exportExpensesListToCSV(expenses, filenamePrefix) {
  if (!expenses || expenses.length === 0) {
    showToast("No expenses available to export.", "error");
    return;
  }
  const headers = ["ID", "Amount", "Category", "Description", "Date"];
  const lines = [headers.map(sanitizeCsvCell).join(",")];
  expenses.forEach(e => {
    lines.push([e.id, e.amount, e.category, e.description, e.date].map(sanitizeCsvCell).join(","));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filenamePrefix}_${todayISO()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  showToast("Expenses exported successfully", "success");
}

function downloadJsonBackup() {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    expenses: loadExpenses(),
    customCategories: loadCustomCategories(),
    recurringBills: loadRecurringBills(),
    monthlyBudget: loadMonthlyBudget(),
    currency: loadCurrency()
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `expense_tracker_backup_${todayISO()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  showToast("JSON backup downloaded", "success");
}

/* ================================================================
   THEME & FORM VALIDATION
   ================================================================ */
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  document.getElementById("themeIcon").textContent = theme === "dark" ? "☀️" : "🌙";
  document.getElementById("mobileThemeBtn").textContent = theme === "dark" ? "☀️" : "🌙";
  document.getElementById("darkModeSwitch").checked = theme === "dark";
  saveTheme(theme);
}
function toggleTheme() {
  applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
}

function validateExpenseForm({ amount, category, description, date }, errorIds) {
  let isValid = true;
  const num = parseFloat(amount);
  if (!amount || !Number.isFinite(num) || num <= 0) {
    document.getElementById(errorIds.amount).textContent = "Enter a valid finite amount greater than 0.";
    isValid = false;
  }
  if (!category) {
    document.getElementById(errorIds.category).textContent = "Please select a category.";
    isValid = false;
  }
  if (!description || description.trim() === "") {
    document.getElementById(errorIds.description).textContent = "Description is required.";
    isValid = false;
  }
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    document.getElementById(errorIds.date).textContent = "Please select a valid date.";
    isValid = false;
  }
  return isValid;
}

/* ================================================================
   CUSTOM GLASSMORPHIC DATE PICKER & SELECT DROPDOWNS
   ================================================================ */
let activePop = null;
function closeAllPopovers() { if (activePop) { activePop.remove(); activePop = null; } }
function syncGlassDateDisplay(input) {
  if (input && input._lbl) input._lbl.textContent = input.value ? formatDate(input.value) : "Select Date";
}
function syncGlassSelect(select) {
  if (select && select._lbl) {
    select._lbl.textContent = select.options[select.selectedIndex]?.textContent || "Select";
  }
}
function syncAllGlassSelects() { document.querySelectorAll("select").forEach(syncGlassSelect); }

function initGlassWidgets() {
  document.querySelectorAll('input[type="date"]').forEach(input => {
    if (input.dataset.glassInit) return;
    input.dataset.glassInit = "1";
    const wrap = document.createElement("div");
    wrap.className = "glass-date-wrap";
    input.parentNode.insertBefore(wrap, input);
    input.classList.add("hidden");
    wrap.appendChild(input);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "glass-date-trigger";
    const lbl = document.createElement("span");
    lbl.textContent = input.value ? formatDate(input.value) : "Select Date";
    btn.appendChild(lbl);
    btn.insertAdjacentHTML("beforeend", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`);
    wrap.appendChild(btn);
    input._lbl = lbl;

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const same = activePop && activePop._target === input;
      closeAllPopovers();
      if (!same) openDatePopover(input, btn);
    });
  });

  document.querySelectorAll("select").forEach(select => {
    if (select.dataset.glassInit) return;
    select.dataset.glassInit = "1";
    const wrap = document.createElement("div");
    wrap.className = "glass-select-wrap";
    select.parentNode.insertBefore(wrap, select);
    select.classList.add("hidden");
    wrap.appendChild(select);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "glass-select-trigger";
    const lbl = document.createElement("span");
    btn.appendChild(lbl);
    btn.insertAdjacentHTML("beforeend", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>`);
    wrap.appendChild(btn);
    select._lbl = lbl;
    syncGlassSelect(select);

    select.addEventListener("change", () => syncGlassSelect(select));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const same = activePop && activePop._target === select;
      closeAllPopovers();
      if (!same) openSelectPopover(select, btn);
    });
  });

  document.addEventListener("click", (e) => {
    if (activePop && !e.target.closest(".glass-date-popover") && !e.target.closest(".glass-select-popover")) {
      closeAllPopovers();
    }
  });
}

function openDatePopover(input, trigger) {
  const base = input.value ? new Date(input.value + "T00:00:00") : new Date();
  let y = base.getFullYear(), m = base.getMonth();
  const pop = document.createElement("div");
  pop.className = "glass-date-popover";
  pop._target = input;
  document.body.appendChild(pop);
  activePop = pop;

  const rect = trigger.getBoundingClientRect();
  pop.style.top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 320)) + "px";
  pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 286)) + "px";

  function render() {
    const title = new Date(y, m, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
    const first = new Date(y, m, 1).getDay();
    const total = new Date(y, m + 1, 0).getDate();
    const todayStr = todayISO();
    let cells = "";
    for (let i = 0; i < first; i++) cells += `<button type="button" class="gdp-day muted" disabled></button>`;
    for (let d = 1; d <= total; d++) {
      const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells += `<button type="button" class="gdp-day ${iso === todayStr ? "today" : ""} ${iso === input.value ? "selected" : ""}" data-iso="${iso}">${d}</button>`;
    }
    pop.innerHTML = `
      <div class="gdp-header"><span>${escapeHtml(title)}</span><div class="gdp-nav"><button type="button" data-n="-1">‹</button><button type="button" data-n="1">›</button></div></div>
      <div class="gdp-weekdays"><span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span></div>
      <div class="gdp-days">${cells}</div>
      <div class="gdp-footer"><button type="button" data-a="clear">Clear</button><button type="button" data-a="today">Today</button></div>
    `;
    pop.querySelectorAll("[data-n]").forEach(b => b.addEventListener("click", (e) => {
      e.stopPropagation(); m += Number(b.dataset.n);
      if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; }
      render();
    }));
    pop.querySelectorAll("[data-iso]").forEach(b => b.addEventListener("click", (e) => {
      e.stopPropagation(); input.value = b.dataset.iso; syncGlassDateDisplay(input);
      input.dispatchEvent(new Event("change", { bubbles: true })); closeAllPopovers();
    }));
    pop.querySelector('[data-a="clear"]').addEventListener("click", (e) => {
      e.stopPropagation(); input.value = ""; syncGlassDateDisplay(input);
      input.dispatchEvent(new Event("change", { bubbles: true })); closeAllPopovers();
    });
    pop.querySelector('[data-a="today"]').addEventListener("click", (e) => {
      e.stopPropagation(); input.value = todayStr; syncGlassDateDisplay(input);
      input.dispatchEvent(new Event("change", { bubbles: true })); closeAllPopovers();
    });
  }
  render();
}

function openSelectPopover(select, trigger) {
  const pop = document.createElement("div");
  pop.className = "glass-select-popover";
  pop._target = select;
  pop.innerHTML = Array.from(select.options).map((o, i) => `
    <button type="button" class="gsp-option ${i === select.selectedIndex ? "selected" : ""}" data-idx="${i}">${escapeHtml(o.textContent)}</button>
  `).join("");
  document.body.appendChild(pop);
  activePop = pop;

  const rect = trigger.getBoundingClientRect();
  const minW = Math.max(rect.width, 170);
  pop.style.minWidth = minW + "px";
  pop.style.top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 260)) + "px";
  pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - minW - 10)) + "px";

  pop.querySelectorAll(".gsp-option").forEach(b => b.addEventListener("click", (e) => {
    e.stopPropagation();
    select.selectedIndex = Number(b.dataset.idx);
    syncGlassSelect(select);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    closeAllPopovers();
  }));
}

/* ================================================================
   EVENT BINDINGS & INIT
   ================================================================ */
document.addEventListener("DOMContentLoaded", () => {
  applyTheme(loadTheme());
  initGlassWidgets();
  populateCategoryDropdowns();
  populateMonthDropdowns();
  populateYearDropdowns();
  prefillAddExpenseDate();
  navigateTo("dashboard");

  // Navigation (with delegated data-nav support)
  document.querySelectorAll(".nav-item").forEach(btn => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.page));
  });
  document.body.addEventListener("click", (e) => {
    const navBtn = e.target.closest("[data-nav]");
    if (navBtn) navigateTo(navBtn.dataset.nav);
  });

  document.getElementById("mobileMenuBtn").addEventListener("click", openMobileSidebar);
  document.getElementById("sidebarCloseBtn").addEventListener("click", closeMobileSidebar);
  document.getElementById("sidebarOverlay").addEventListener("click", closeMobileSidebar);

  document.getElementById("themeToggleBtn").addEventListener("click", toggleTheme);
  document.getElementById("mobileThemeBtn").addEventListener("click", toggleTheme);
  document.getElementById("darkModeSwitch").addEventListener("change", toggleTheme);

  // Add Expense
  document.getElementById("addExpenseForm").addEventListener("submit", (e) => {
    e.preventDefault();
    clearAddErrors();
    const amount = document.getElementById("expenseAmount").value;
    const category = document.getElementById("expenseCategory").value;
    const description = document.getElementById("expenseDescription").value;
    const date = document.getElementById("expenseDate").value;
    const isRec = document.getElementById("saveAsRecurring").checked;

    const ok = validateExpenseForm(
      { amount, category, description, date },
      { amount: "errorAmount", category: "errorCategory", description: "errorDescription", date: "errorDate" }
    );
    if (!ok) { showToast("Please fill all required fields correctly.", "error"); return; }

    addExpense(amount, category, description, date);
    if (isRec) {
      const bills = loadRecurringBills();
      bills.push({ id: Date.now(), amount: parseFloat(amount), category, description: description.trim() });
      saveRecurringBills(bills);
    }

    document.getElementById("addExpenseForm").reset();
    syncAllGlassSelects();
    prefillAddExpenseDate();
    showToast("Expense added successfully", "success");
    navigateTo("all-expenses");
  });

  // Quick Recurring Bills (Log / Delete)
  document.getElementById("recurringQuickList").addEventListener("click", (e) => {
    const logBtn = e.target.closest("[data-rec-log]");
    if (logBtn) {
      const bill = loadRecurringBills().find(b => b.id === Number(logBtn.dataset.recLog));
      if (bill) {
        addExpense(bill.amount, bill.category, bill.description, todayISO());
        renderDashboard();
        showToast(`Logged recurring bill: ${bill.description}`, "success");
      }
      return;
    }
    const delBtn = e.target.closest("[data-rec-del]");
    if (delBtn) {
      saveRecurringBills(loadRecurringBills().filter(b => b.id !== Number(delBtn.dataset.recDel)));
      renderRecurringQuickList();
    }
  });

  // Search, Filters & Sortable Columns
  document.getElementById("searchInput").addEventListener("input", renderExpensesTable);
  ["filterCategory", "filterMonth", "filterYear", "filterMinAmount", "filterMaxAmount"].forEach(id => {
    document.getElementById(id).addEventListener("input", renderExpensesTable);
    document.getElementById(id).addEventListener("change", renderExpensesTable);
  });
  document.getElementById("clearFiltersBtn").addEventListener("click", clearAllFilters);
  document.getElementById("exportFilteredCsvBtn").addEventListener("click", () => {
    exportExpensesListToCSV(lastFilteredExpenses, "filtered_expenses");
  });

  document.querySelectorAll("th.sortable").forEach(th => {
    th.addEventListener("click", () => {
      const field = th.dataset.sort;
      if (currentSort.field === field) currentSort.dir = currentSort.dir === "asc" ? "desc" : "asc";
      else { currentSort.field = field; currentSort.dir = "desc"; }
      ["Amount", "Category", "Date"].forEach(name => {
        const el = document.getElementById("sortInd" + name);
        if (el) el.textContent = name.toLowerCase() === currentSort.field ? (currentSort.dir === "asc" ? "▲" : "▼") : "";
      });
      renderExpensesTable();
    });
  });

  // Table Row Actions (Event Delegation)
  document.getElementById("expensesTableBody").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-exp-edit]");
    if (editBtn) { openEditModal(Number(editBtn.dataset.expEdit)); return; }
    const delBtn = e.target.closest("[data-exp-del]");
    if (delBtn) openDeleteModal(Number(delBtn.dataset.expDel));
  });

  // Edit & Delete Modals
  document.getElementById("editExpenseForm").addEventListener("submit", (e) => {
    e.preventDefault();
    clearEditErrors();
    const amount = document.getElementById("editAmount").value;
    const category = document.getElementById("editCategory").value;
    const description = document.getElementById("editDescription").value;
    const date = document.getElementById("editDate").value;

    const ok = validateExpenseForm(
      { amount, category, description, date },
      { amount: "editErrorAmount", category: "editErrorCategory", description: "editErrorDescription", date: "editErrorDate" }
    );
    if (!ok) { showToast("Please fill all required fields correctly.", "error"); return; }

    updateExpense(editingExpenseId, amount, category, description, date);
    closeEditModal();
    showToast("Expense updated successfully", "success");
    renderExpensesTable();
    renderDashboard();
  });
  document.getElementById("editCancelBtn").addEventListener("click", closeEditModal);
  document.getElementById("editModalClose").addEventListener("click", closeEditModal);
  document.getElementById("deleteCancelBtn").addEventListener("click", closeDeleteModal);
  document.getElementById("deleteModalClose").addEventListener("click", closeDeleteModal);

  document.getElementById("deleteConfirmBtn").addEventListener("click", () => {
    if (deletingExpenseId === null) return;
    if (deletingExpenseId === "ALL") {
      clearAllExpenses();
      closeDeleteModal();
      document.querySelector("#deleteModal .modal-message").textContent =
        "Are you sure you want to delete this expense? This action cannot be undone.";
      showToast("All expense data cleared", "success");
      renderDashboard();
      renderAllExpensesPage();
    } else {
      deleteExpense(deletingExpenseId);
      closeDeleteModal();
      showToast("Expense deleted successfully", "success");
      renderExpensesTable();
      renderDashboard();
    }
  });

  // Close Modals on Backdrop or Escape
  ["editModal", "deleteModal"].forEach(id => {
    document.getElementById(id).addEventListener("click", (e) => {
      if (e.target.id === id) {
        closeEditModal();
        closeDeleteModal();
      }
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeEditModal();
      closeDeleteModal();
      closeAllPopovers();
    }
  });

  // Monthly Summary
  document.getElementById("summaryMonth").addEventListener("change", updateMonthlySummary);
  document.getElementById("summaryYear").addEventListener("change", updateMonthlySummary);

  // Settings: Budget, Currency, Custom Categories, Backup/Restore, CSV Import
  document.getElementById("budgetCurrencyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    saveMonthlyBudget(document.getElementById("monthlyBudgetInput").value);
    saveCurrency(document.getElementById("currencySelect").value);
    renderDashboard();
    showToast("Budget & currency preferences saved!", "success");
  });

  document.getElementById("addCategoryForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("customCatName").value.trim();
    const icon = document.getElementById("customCatIcon").value.trim() || "🏷️";
    if (!name) return;
    if (getAllCategories().some(c => c.name.toLowerCase() === name.toLowerCase())) {
      showToast("Category already exists.", "error");
      return;
    }
    const custom = loadCustomCategories();
    custom.push({ name, icon, color: CUSTOM_COLORS[custom.length % CUSTOM_COLORS.length] });
    saveCustomCategories(custom);
    e.target.reset();
    populateCategoryDropdowns();
    renderSettingsPage();
    showToast(`Added category "${name}"`, "success");
  });

  document.getElementById("customCategoriesList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-del-cat]");
    if (!btn) return;
    saveCustomCategories(loadCustomCategories().filter(c => c.name !== btn.dataset.delCat));
    populateCategoryDropdowns();
    renderSettingsPage();
    showToast("Custom category removed", "info");
  });

  document.getElementById("exportCsvBtn").addEventListener("click", () => {
    exportExpensesListToCSV(loadExpenses(), "expenses");
  });
  document.getElementById("exportJsonBtn").addEventListener("click", downloadJsonBackup);

  document.getElementById("importJsonInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.expenses)) { showToast("Invalid JSON backup.", "error"); return; }
        saveExpenses(data.expenses);
        if (Array.isArray(data.customCategories)) saveCustomCategories(data.customCategories);
        if (Array.isArray(data.recurringBills)) saveRecurringBills(data.recurringBills);
        if (data.monthlyBudget !== undefined) saveMonthlyBudget(data.monthlyBudget);
        if (data.currency) saveCurrency(data.currency);
        populateCategoryDropdowns();
        populateYearDropdowns();
        renderSettingsPage();
        renderDashboard();
        showToast("Backup restored successfully!", "success");
      } catch {
        showToast("Failed to parse JSON file.", "error");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  document.getElementById("importCsvInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const lines = reader.result.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      let added = 0;
      const expenses = loadExpenses();
      lines.forEach((line, idx) => {
        const parts = line.split(",").map(p => p.trim().replace(/^"|"$/g, ""));
        if (parts.length < 4) return;
        const [amt, cat, desc, dt] = parts;
        if (idx === 0 && amt.toLowerCase().includes("amount")) return;
        const n = parseFloat(amt);
        if (!Number.isFinite(n) || n <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dt)) return;
        expenses.push({ id: generateNextId(expenses), amount: Math.round(n * 100) / 100, category: cat || "Other", description: desc || "Imported", date: dt });
        added++;
      });
      saveExpenses(expenses);
      populateYearDropdowns();
      renderDashboard();
      showToast(`Imported ${added} expense(s) from CSV.`, added > 0 ? "success" : "info");
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  document.getElementById("clearAllBtn").addEventListener("click", () => {
    deletingExpenseId = "ALL";
    document.querySelector("#deleteModal .modal-message").textContent =
      "Are you sure you want to permanently delete ALL expenses? This action cannot be undone.";
    document.getElementById("deleteModal").classList.remove("hidden");
  });
});
