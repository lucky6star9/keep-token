/* 账号余额页面：从同源本地服务 /api/balances 拉取数据并渲染。 */

const PAGE_KEY = document.querySelector('meta[name="magpie-key"]')?.getAttribute("content") || "";
const params = new URLSearchParams(location.search);
const PAGE_LOADED_AT = Date.now();

// 应用 magpie 传入的主题与颜色变量。
(function applyTheme() {
  const theme = params.get("theme");
  if (theme === "dark" || theme === "light") {
    document.documentElement.dataset.theme = theme;
  }
  const raw = params.get("tokens");
  if (!raw) return;
  try {
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    const tokens = JSON.parse(new TextDecoder().decode(bytes));
    if (!tokens || typeof tokens !== "object") return;
    for (const [key, value] of Object.entries(tokens)) {
      if (!key || value === null || value === undefined) continue;
      const text = String(value).trim();
      if (text) document.documentElement.style.setProperty(`--magpie-${key}`, text);
    }
  } catch {
    // 主题色解析失败时用 CSS 默认值。
  }
})();

const lang = params.get("lang") || "zh";
if (lang) document.documentElement.lang = lang.startsWith("zh") ? "zh-CN" : "en";

const els = {
  stats: document.getElementById("stats"),
  content: document.getElementById("content"),
  notice: document.getElementById("notice"),
  updated: document.getElementById("updated"),
  refresh: document.getElementById("refresh"),
  live: document.getElementById("live"),
  feedback: document.getElementById("feedback"),
  search: document.getElementById("search"),
  provider: document.getElementById("provider"),
  sort: document.getElementById("sort"),
  sortDir: document.getElementById("sortDir"),
  enabledOnly: document.getElementById("enabledOnly"),
  maskAccounts: document.getElementById("maskAccounts"),
  requestsContent: document.getElementById("requestsContent"),
  requestsMeta: document.getElementById("requestsMeta"),
  dashboardTabs: document.getElementById("dashboardTabs"),
  capabilityTabs: document.getElementById("capabilityTabs"),
  capabilityRefresh: document.getElementById("capabilityRefresh"),
  printCard: document.getElementById("printCard"),
  printModal: document.getElementById("printModal"),
  printClose: document.getElementById("printClose"),
  printer: document.getElementById("printer"),
  printPaperWrap: document.getElementById("printPaperWrap"),
  printPaper: document.getElementById("printPaper"),
  printStatus: document.getElementById("printStatus"),
  usageOverview: document.getElementById("usageOverview"),
  usagePeriod: document.getElementById("usagePeriod"),
  usageMeta: document.getElementById("usageMeta"),
  usageRanking: document.getElementById("usageRanking"),
  rankingMeta: document.getElementById("rankingMeta"),
  quotaTrend: document.getElementById("quotaTrend"),
  trendMeta: document.getElementById("trendMeta"),
  accountStatus: document.getElementById("accountStatus"),
  accountStatusMeta: document.getElementById("accountStatusMeta"),
    modelUsage: document.getElementById("modelUsage"),
  modelsMeta: document.getElementById("modelsMeta"),
  skillsList: document.getElementById("skillsList"),
  skillsMeta: document.getElementById("skillsMeta"),
  mcpList: document.getElementById("mcpList"),
  mcpMeta: document.getElementById("mcpMeta"),
};

const state = {
  data: null,
  loading: false,
  live: false,
  error: "",
  query: "",
  provider: "",
  sort: "default",
  sortDir: "desc",
  enabledOnly: true,
  maskAccounts: false,
  pinned: new Set(),
  requests: null,
  requestsLoading: false,
  requestsError: "",
  activeTab: "overview",
  activeCapabilityTab: "skills",
  printModalOpen: false,
  usage: null,
  usageLoading: false,
  usageError: "",
  overviewPeriod: "today",
  overviewUsage: null,
  overviewLoading: false,
  overviewError: "",
  quotaHistory: null,
  quotaHistoryLoading: false,
  quotaHistoryError: "",
  skills: null,
  skillsLoading: false,
  skillsError: "",
  mcp: null,
  mcpLoading: false,
  mcpError: "",
};

const PREFS_KEY = "hao-xin:view-prefs:v1";
const SORT_VALUES = new Set(["default", "reset", "points"]);

function normalizePrefs(raw) {
  const data = raw && typeof raw === "object" ? raw : {};
  const sort = SORT_VALUES.has(data.sort) ? data.sort : "default";
  const sortDir =
    sort === "default"
      ? "desc"
      : data.sortDir === "asc" || data.sortDir === "desc"
        ? data.sortDir
        : sort === "reset"
          ? "asc"
          : "desc";
  const provider = typeof data.provider === "string" ? data.provider.slice(0, 120) : "";
  const maskAccounts = data.maskAccounts === true;
  const pinned = Array.isArray(data.pinned)
    ? [...new Set(data.pinned.filter((x) => typeof x === "string" && x.trim()).map((x) => x.slice(0, 160)))]
    : [];
  return { sort, sortDir, provider, maskAccounts, pinned };
}

function readLocalPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? normalizePrefs(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeLocalPrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 沙箱不透明源下 localStorage 不可用时，仍以服务端本地文件为准。
  }
}

function applyPrefsState(raw) {
  const prefs = normalizePrefs(raw);
  state.sort = prefs.sort;
  state.sortDir = prefs.sortDir;
  state.provider = prefs.provider;
  if (raw && typeof raw === "object" && typeof raw.maskAccounts === "boolean") {
    state.maskAccounts = prefs.maskAccounts;
  }
  state.pinned = new Set(prefs.pinned);
  if (els.sort) els.sort.value = state.sort;
  if (els.maskAccounts) els.maskAccounts.checked = state.maskAccounts;
}

function currentPrefs() {
  return normalizePrefs({
    sort: state.sort,
    sortDir: state.sortDir,
    provider: state.provider,
    maskAccounts: state.maskAccounts,
    pinned: [...state.pinned],
  });
}

function savePrefs() {
  const prefs = currentPrefs();
  writeLocalPrefs(prefs);
  try {
    fetch("/api/prefs", {
      method: "POST",
      headers: { "x-plugin-key": PAGE_KEY, "content-type": "application/json" },
      body: JSON.stringify(prefs),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // 忽略保存失败，不影响当前页面交互。
  }
}

async function fetchServerPrefs() {
  try {
    const response = await fetch("/api/prefs", {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = await response.json();
    const prefs = body?.prefs;
    return prefs && typeof prefs === "object" ? prefs : null;
  } catch {
    return null;
  }
}

const STATUS_LABELS = {
  ok: "正常",
  disabled: "已停用",
  no_usage: "无额度数据",
  error: "读取失败",
};

const CHECKIN_LABELS = {
  done: "已签到",
  manual: "待验证",
  failed: "失败",
  missing: "未签到",
  inactive: "无活动",
  unsupported: "—",
  none: "—",
  unknown: "—",
};

function h(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) node.append(...child.map((x) => (x instanceof Node ? x : document.createTextNode(String(x)))));
    else if (child instanceof Node) node.append(child);
    else node.append(document.createTextNode(String(child)));
  }
  return node;
}

const ICON_PATHS = {
  arrowUp: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  copy: '<rect width="12" height="12" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
};

function createIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "btn-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.innerHTML = ICON_PATHS[name] || "";
  return svg;
}

function setButtonLabel(btn, text) {
  const label = btn?.querySelector(".btn-label");
  if (label) label.textContent = text;
  else if (btn) btn.textContent = text;
}

function formatNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(n);
}

function formatCompactNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return formatNumber(n);
}


const PERIOD_LABELS = {
  today: "今日",
  "24h": "近 24 小时",
  "7d": "近 7 天",
  "30d": "近 30 天",
};

const OVERVIEW_PERIODS = new Set(["today", "7d", "30d"]);
const OVERVIEW_PERIOD_TEXT = { today: "今天", "7d": "7日", "30d": "30日" };

function overviewPeriodText(period) {
  return OVERVIEW_PERIOD_TEXT[period] || OVERVIEW_PERIOD_TEXT.today;
}

function periodLabel(period) {
  return PERIOD_LABELS[period] || (period ? `近 ${period}` : "近 30 天");
}

function clampPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.getFullYear() === now.getFullYear() ? `${day} ${time}` : `${date.getFullYear()}-${day} ${time}`;
}

function formatClock(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatRequestTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  if (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  ) {
    return `${hh}:${mm}:${ss}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hh}:${mm}`;
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hh}:${mm}`;
}

function formatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)}s`;
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.round((ms % 60000) / 1000);
  return `${minutes}m${seconds}s`;
}

function formatRequestCost(cost, priced = true) {
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return "—";
  if (priced === false) return "未计价";
  if (cost === 0) return "$0";
  if (cost < 0.001) return `$${cost.toFixed(6)}`;
  if (cost < 1) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}

function formatRequestTokens(row) {
  const input = row?.input;
  const output = row?.output;
  if (input === null || input === undefined) {
    if (output === null || output === undefined) return "—";
  }
  return `${formatNumber(input ?? 0)} / ${formatNumber(output ?? 0)}`;
}

function splitWindows(account) {
  const all = Array.isArray(account.windows) ? account.windows : [];
  const main = all.filter((w) => !w.aside);
  if (main.length > 0) {
    return { main, aside: all.filter((w) => w.aside) };
  }
  return { main: all, aside: [] };
}

/**
 * 额度窗口的剩余额度（数值）。
 * magpie 的 amount 是已用额度（amount/limit 对应 used 百分比），剩余 = limit - amount；
 * 但当已用为 0 时 magpie 可能不返回 amount（如 WorkBuddy 的 0 / 3400），
 * 这时按 remaining 百分比（或 display 里的「已用 / 总量」）推算剩余，避免直接把「0 / 3400」当成余额。
 */
function windowRemainingBalance(win) {
  if (typeof win?.limit !== "number" || !Number.isFinite(win.limit) || win.limit <= 0) {
    return null;
  }
  if (typeof win.amount === "number" && Number.isFinite(win.amount)) {
    const amountPct = (win.amount / win.limit) * 100;
    const amountIsUsed =
      (typeof win.used === "number" && Math.abs(win.used - amountPct) <= 1.5) ||
      (typeof win.remaining === "number" && Math.abs(win.remaining - (100 - amountPct)) <= 1.5);
    return amountIsUsed ? Math.max(0, win.limit - win.amount) : win.amount;
  }
  const pct = remainingPercent(win);
  if (pct !== null) return Math.max(0, (win.limit * pct) / 100);
  if (win.display) {
    const pair = String(win.display).match(/([\d,.]+)\s*\/\s*([\d,.]+)/);
    if (pair) {
      const used = parseNumberText(pair[1]);
      const limit = parseNumberText(pair[2]);
      if (used !== null && limit !== null && limit > 0) return Math.max(0, limit - used);
    }
  }
  return null;
}

function windowDisplay(win) {
  const remainingBalance = windowRemainingBalance(win);
  if (remainingBalance !== null) {
    const unit = win.unit ? ` ${win.unit}` : "";
    return `${formatNumber(remainingBalance)} / ${formatNumber(win.limit)}${unit}`;
  }
  if (win.display) return String(win.display);
  if (win.balanceText !== undefined && win.balanceText !== null) {
    return `${win.balanceText}${win.unit ? ` ${win.unit}` : ""}`;
  }
  if (typeof win.balance === "number") {
    return `${formatNumber(win.balance)}${win.unit ? ` ${win.unit}` : ""}`;
  }
  return "—";
}

function hasProgressBar(win) {
  if (win.text) return false;
  if (typeof win.remaining !== "number" && typeof win.used !== "number") return false;
  const balanceOnly =
    (typeof win.balance === "number" || win.balanceText !== undefined) &&
    win.limit === undefined &&
    win.amount === undefined;
  if (balanceOnly) return false;
  return true;
}

function remainingPercent(win) {
  if (typeof win.remaining === "number") return clampPercent(win.remaining);
  if (typeof win.used === "number") return clampPercent(100 - win.used);
  return null;
}

function numericText(value) {
  const matches = String(value ?? "").match(/\d[\d,]*(?:\.\d+)?/g);
  if (!matches || matches.length === 0) return "";
  return matches.join(" / ");
}

function heroValue(account) {
  if (account.balance !== null && account.balance !== undefined && String(account.balance).trim()) {
    return { caption: "", text: numericText(account.balance) || "—" };
  }
  const { main, aside } = splitWindows(account);
  const all = [...main, ...aside];

  const balanceWin = all.find(
    (w) =>
      (typeof w.balance === "number" && Number.isFinite(w.balance)) ||
      (w.balanceText !== undefined && w.balanceText !== null && String(w.balanceText).trim()),
  );
  if (balanceWin) {
    const unit = balanceWin.unit ? ` ${balanceWin.unit}` : "";
    const value =
      balanceWin.balanceText !== undefined && balanceWin.balanceText !== null
        ? String(balanceWin.balanceText)
        : formatNumber(balanceWin.balance);
    return { caption: "", text: numericText(`${value}${unit}`) || "—", windowRef: balanceWin };
  }

  const displayWin = main.find(
    (w) =>
      !w.text &&
      (w.display || (typeof w.amount === "number" && typeof w.limit === "number")),
  );
  if (displayWin) {
    const remainingBalance = windowRemainingBalance(displayWin);
    const text =
      remainingBalance !== null
        ? numericText(formatNumber(remainingBalance))
        : numericText(windowDisplay(displayWin));
    return { caption: "", text: text || "—", windowRef: displayWin };
  }

  if (account.status === "disabled") return { caption: "", text: "账号已停用", muted: true };
  if (account.status === "no_usage") return { caption: "", text: "—", muted: true };
  const textWin = main.find((w) => w.text && w.display);
  if (textWin) return { caption: textWin.name || "", text: String(textWin.display), windowRef: textWin };
  return { caption: "", text: "—", muted: true };
}

function renderStat(label, value, hint, tone = "") {
  const node = h(
    "div",
    `stat ${tone}`.trim(),
    h("span", "label", label),
    h("span", "value", String(value)),
    hint ? h("span", "hint", hint) : null,
  );
  if (hint) node.title = hint;
  return node;
}

function renderStats() {
  els.stats.replaceChildren();
  const s = state.data?.summary;
  if (!s) return;
  els.stats.append(
    renderStat("账号总数", s.total ?? 0, `${s.providers ?? 0} 个供应商`),
    renderStat("正常", s.ok ?? 0, "已读取到额度状态", "green"),
    renderStat("已停用", s.disabled ?? 0, "停用账号不刷新额度", "amber"),
  );
}

function renderProviderOptions(accounts) {
  const current = state.provider;
  const map = new Map();
  for (const a of accounts) {
    if (!map.has(a.provider)) map.set(a.provider, a.providerName || a.provider);
  }
  const entries = [...map.entries()].sort((a, b) =>
    String(a[1]).localeCompare(String(b[1]), "zh-CN"),
  );
  if (current && accounts.length > 0 && !map.has(current)) state.provider = "";
  const allOption = h("option", "", "全部供应商");
  allOption.value = "";
  els.provider.replaceChildren(allOption);
  for (const [id, name] of entries) {
    const option = h("option", "", name || id);
    option.value = id;
    els.provider.append(option);
  }
  els.provider.value = state.provider;
}

function maskIdentifier(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (text.includes("*")) return text;
  if (text.includes("@")) {
    const at = text.lastIndexOf("@");
    const local = text.slice(0, at);
    const domain = text.slice(at + 1);
    const prefix = [...local].slice(0, 2).join("") || local.slice(0, 1);
    return `${prefix}***@${domain}`;
  }
  const compact = text.replace(/\s+/g, "");
  if (/^\d{7,}$/.test(compact)) {
    return `${compact.slice(0, 3)}****${compact.slice(-4)}`;
  }
  const chars = [...text];
  if (chars.length <= 3) return `${chars[0]}***`;
  return `${chars[0]}***${chars[chars.length - 1]}`;
}

function displayLabel(account) {
  const label = account.label || account.alias || account.user || account.pin || account.accountId || "未命名账号";
  return state.maskAccounts ? maskIdentifier(label) : label;
}

function providerInitial(providerName, providerId) {
  const text = String(providerName || providerId || "").trim();
  const match = text.match(/[\p{L}\p{N}]/u);
  if (!match) return "?";
  const ch = match[0];
  return /[a-z]/i.test(ch) ? ch.toUpperCase() : ch;
}

function providerHue(text) {
  let hash = 0;
  for (const ch of String(text || "")) {
    hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  }
  return hash % 360;
}

function createProviderIcon(account) {
  const id = String(account.provider || "");
  const name = account.providerName || id;
  const src = state.data?.providerIcons?.[id] || "";
  const box = h("span", "provider-icon");
  box.dataset.provider = id;
  const letter = h("span", "provider-icon-letter", providerInitial(name, id));

  const showFallback = () => {
    const img = box.querySelector("img");
    if (img) img.remove();
    box.classList.add("fallback");
    box.style.background = `hsl(${providerHue(id || name)} 58% 48%)`;
    letter.hidden = false;
  };

  if (src) {
    const img = h("img");
    img.alt = "";
    img.width = 14;
    img.height = 14;
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", showFallback);
    img.src = src;
    letter.hidden = true;
    box.append(img, letter);
  } else {
    showFallback();
    box.append(letter);
  }
  return box;
}

function providerChip(account) {
  const name = account.providerName || account.provider || "";
  if (!name) return null;
  return h(
    "span",
    "provider-chip",
    createProviderIcon(account),
    h("span", "provider-pill", name),
  );
}

function statusBadge(status) {
  return h("span", `badge ${status || "ok"}`, STATUS_LABELS[status] || status || "未知");
}

function checkinDetail(checkin) {
  if (!checkin || checkin.status === "none") return "未找到该供应商的签到记录";
  if (checkin.status === "unsupported") return "该供应商不支持每日签到";
  const label = CHECKIN_LABELS[checkin.status] || "未知";
  const bits = [label];
  if (checkin.credit) bits.push(`+${checkin.credit} 积分`);
  if (checkin.streak) bits.push(`连续 ${checkin.streak} 天`);
  if (checkin.at) bits.push(`签到时间 ${formatDateTime(checkin.at)}`);
  if (checkin.message) bits.push(String(checkin.message));
  return bits.join(" · ");
}

function checkinBadge(checkin) {
  const status = checkin?.status || "none";
  const credit =
    typeof checkin?.credit === "number" && Number.isFinite(checkin.credit) && checkin.credit > 0
      ? checkin.credit
      : null;
  const showCredit = credit !== null && status === "done";
  const node = h(
    "span",
    `badge ci-${status}`,
    h("span", "ci-label", CHECKIN_LABELS[status] ?? "—"),
    showCredit ? h("span", "ci-credit", `+${formatNumber(credit)}`) : null,
  );
  node.title = checkinDetail(checkin);
  return node;
}

function windowLine(win) {
  const name = win.name || win.model || win.family || "额度";
  const bits = [windowDisplay(win)];
  if (typeof win.remaining === "number") {
    bits.push(`剩 ${Math.round(win.remaining * 10) / 10}%`);
  } else if (typeof win.used === "number") {
    bits.push(`已用 ${Math.round(win.used * 10) / 10}%`);
  }
  const resetText = win.resetsAt ? formatDateTime(win.resetsAt) : "";
  const runsOutText = win.runsOutAt ? formatDateTime(win.runsOutAt) : "";
  if (resetText) bits.push(`重置 ${resetText}`);
  if (runsOutText && runsOutText !== resetText) bits.push(`预计耗尽 ${runsOutText}`);
  return `${name}：${bits.join(" · ")}`;
}

function accountTooltip(account) {
  const lines = [];
  lines.push(`${account.providerName || account.provider || ""}${account.providerName && account.provider ? ` (${account.provider})` : ""}`);
  const rawLabel = account.label || account.alias || account.user || account.pin || account.accountId || "未命名账号";
  const label = displayLabel(account);
  const rawUser = account.user;
  const shownUser = rawUser && state.maskAccounts ? maskIdentifier(rawUser) : rawUser;
  lines.push(`账号：${label}${rawUser && rawUser !== rawLabel ? ` / ${shownUser}` : ""}`);
  if (account.plan) lines.push(`套餐：${account.plan}`);
  lines.push(`状态：${STATUS_LABELS[account.status] || account.status || "未知"}`);
  lines.push(`签到：${checkinDetail(account.checkin)}`);
  if (account.balance) lines.push(`余额：${account.balance}`);
  for (const win of account.windows || []) lines.push(`· ${windowLine(win)}`);
  if (account.readAt) lines.push(`更新于 ${formatDateTime(account.readAt)}`);
  if (account.error) lines.push(`错误：${account.error}`);
  return lines.join("\n");
}

function pickPrimaryWindow(account, hero) {
  const { main } = splitWindows(account);
  const progress = main.find(hasProgressBar);
  if (progress) return progress;
  const other = main.find((win) => win !== hero?.windowRef && !win.text);
  if (other) return other;
  return main.find((win) => win.text && win.display) || null;
}

/**
 * 单个额度窗口的「重置/耗尽/过期」时间：有 resetsAt 用重置时间，
 * 没有时退回 runsOutAt（预计耗尽/过期时间）。
 */
function windowTiming(win) {
  if (!win) return null;
  const name = win.name || win.model || win.family || "额度";
  if (win.resetsAt) {
    const time = Date.parse(win.resetsAt);
    if (Number.isFinite(time)) {
      return { label: "重置", value: win.resetsAt, time, title: "重置时间", name };
    }
  }
  if (win.runsOutAt) {
    const time = Date.parse(win.runsOutAt);
    if (Number.isFinite(time)) {
      return { label: "耗尽", value: win.runsOutAt, time, title: "预计耗尽时间", name };
    }
  }
  return null;
}

/**
 * 账号的「重置/耗尽/过期」时间：汇总所有额度窗口（含 aside 窗口），
 * 每个窗口取自己的重置或耗尽时间，多个窗口时取最早发生且尚未过去的那一个
 * （例如 WorkBuddy 的 Extra credits 12-29 00:00 早于 Total credits 重置的 12-31 23:59，显示 12-29 00:00）；
 * 全部已过去时取最近过去的一个。
 */
function accountTiming(account) {
  const { main, aside } = splitWindows(account);
  const ordered = [];
  for (const win of [...main, ...aside]) {
    if (win && !ordered.includes(win)) ordered.push(win);
  }
  const items = ordered.map(windowTiming).filter(Boolean);
  if (items.length === 0) return null;
  const now = Date.now();
  const future = items.filter((item) => item.time >= now);
  if (future.length > 0) {
    future.sort((a, b) => a.time - b.time);
    return future[0];
  }
  items.sort((a, b) => b.time - a.time);
  return items[0];
}

function accountKey(account) {
  if (account.pin) return String(account.pin);
  const provider = String(account.provider || "");
  const id = account.accountId || account.label || account.user || account.alias || "";
  return `${provider}/${id}`;
}

function createPinButton(key, isPinned) {
  const pinBtn = h("button", `pin-btn${isPinned ? " active" : ""}`);
  pinBtn.type = "button";
  pinBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false" ' +
    'fill="' + (isPinned ? "currentColor" : "none") + '" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 17v5"/>' +
    '<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>' +
    "</svg>";
  pinBtn.setAttribute("aria-pressed", String(isPinned));
  pinBtn.setAttribute("aria-label", isPinned ? "取消置顶" : "置顶");
  pinBtn.title = isPinned ? "取消置顶" : "置顶到最前";
  pinBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (state.pinned.has(key)) state.pinned.delete(key);
    else state.pinned.add(key);
    savePrefs();
    renderContent();
  });
  return pinBtn;
}

function renderListQuota(hero, primary) {
  const cell = h("div", "list-quota");
  if (!primary) {
    cell.append(h("span", "list-quota-empty", "—"));
    return cell;
  }
  cell.title = windowLine(primary);
  const name = primary.name || primary.model || primary.family || "额度";
  const value = windowDisplay(primary);
  const remaining = remainingPercent(primary);
  const percentText =
    remaining !== null
      ? `剩 ${Math.round(remaining * 10) / 10}%`
      : typeof primary.used === "number"
        ? `已用 ${Math.round(primary.used * 10) / 10}%`
        : "";
  const sameAsHero = numericText(hero?.text) === numericText(value);
  if (hasProgressBar(primary)) {
    const pct = remaining ?? 0;
    const tone = pct <= 15 ? "low" : pct <= 40 ? "medium" : "";
    const bar = h("span", `bar mini ${tone}`.trim(), h("i"));
    bar.firstElementChild.style.width = `${pct}%`;
    cell.append(bar);
  }
  cell.append(h("span", "list-window-name", name));
  if (!sameAsHero || !percentText) {
    cell.append(h("span", "list-window-value", value));
  }
  if (sameAsHero && percentText) {
    cell.append(h("span", "list-window-pct", percentText));
  }
  return cell;
}

function renderListRow(account) {
  const key = accountKey(account);
  const isPinned = state.pinned.has(key);
  const row = h(
    "article",
    `list-row${account.enabled === false ? " disabled" : ""}${isPinned ? " pinned" : ""}`,
  );
  row.title = accountTooltip(account);

  const label = displayLabel(account);
  const hero = heroValue(account);
  const primary = pickPrimaryWindow(account, hero);
  const timing = accountTiming(account);

  const actionCell = h("span", "list-actions", createPinButton(key, isPinned));
  const providerCell = h("span", "list-provider", providerChip(account) || "—");
  const accountCell = h(
    "div",
    "list-account",
    h("span", "account-label", label),
  );
  const planCell = h("span", "list-plan", account.plan || "—");
  planCell.title = account.plan || "无套餐信息";
  const statusCell = h("span", "list-status", checkinBadge(account.checkin));
  const balanceCell = h(
    "div",
    `list-balance${hero?.muted ? " muted" : ""}`,
    hero?.caption ? h("span", "caption", hero.caption) : null,
    h("span", "amount", hero?.text || "—"),
  );
  const quotaCell = renderListQuota(hero, primary);

  const timingCell = h(
    "span",
    "list-timing",
    timing ? formatDateTime(timing.value) : "—",
  );
  timingCell.title = timing
    ? `${timing.title}：${formatDateTime(timing.value)}（${timing.name}）`
    : "无重置或耗尽时间";

  const refreshCell = h(
    "span",
    "list-refresh",
    account.readAt ? formatDateTime(account.readAt) : "—",
  );
  refreshCell.title = account.readAt ? `额度刷新时间：${formatDateTime(account.readAt)}` : "暂无刷新时间";

  row.append(
    providerCell,
    accountCell,
    planCell,
    balanceCell,
    timingCell,
    quotaCell,
    statusCell,
    refreshCell,
    actionCell,
  );
  return row;
}

function renderListView(accounts) {
  const head = h(
    "div",
    "list-head",
    h("span", "", "供应商"),
    h("span", "", "账号"),
    h("span", "", "套餐"),
    h("span", "", "余额"),
    h("span", "", "重置/耗尽/过期"),
    h("span", "", "额度"),
    h("span", "", "签到"),
    h("span", "list-refresh-head", "刷新时间"),
    h("span", "list-actions-head", "操作"),
  );
  return h("div", "list-view", head, ...accounts.map(renderListRow));
}

function filteredAccounts() {
  let list = state.data?.accounts ?? [];
  if (state.provider) list = list.filter((a) => a.provider === state.provider);
  if (state.enabledOnly) list = list.filter((a) => a.enabled !== false);
  const q = state.query.trim().toLowerCase();
  if (q) {
    list = list.filter((a) =>
      [a.providerName, a.provider, a.label, a.user, a.plan, a.alias]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }
  return list;
}

function parseNumberText(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/,/g, "");
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = Number(match[0]);
  return Number.isFinite(n) ? n : null;
}

/** 从一个额度窗口估算“剩余积分/额度”的数值。 */
function windowRemainingValue(win) {
  if (typeof win.balance === "number" && Number.isFinite(win.balance)) {
    return Math.max(0, win.balance);
  }
  if (win.balanceText !== undefined && win.balanceText !== null) {
    const n = parseNumberText(win.balanceText);
    if (n !== null) return Math.max(0, n);
  }
  if (typeof win.limit === "number" && Number.isFinite(win.limit) && win.limit > 0) {
    // 与列表显示一致：有 amount 用 limit - amount，缺失时按剩余百分比 / display 推算
    const remaining = windowRemainingBalance(win);
    if (remaining !== null) return remaining;
    return win.limit;
  }
  if (win.display) {
    const text = String(win.display);
    const pair = text.match(/([\d,.]+)\s*\/\s*([\d,.]+)/);
    if (pair) {
      const used = parseNumberText(pair[1]);
      const limit = parseNumberText(pair[2]);
      if (used !== null && limit !== null) return Math.max(0, limit - used);
    }
    const single = text.match(/([\d,.]+)/);
    if (single) {
      const n = parseNumberText(single[1]);
      if (n !== null) return n;
    }
  }
  return null;
}

/** 积分：窗口里明确的积分余额优先，其次按剩余额度（limit - amount / limit）估算。 */
function pointsSortValue(account) {
  const { main, aside } = splitWindows(account);
  const windows = main.length ? main : aside;
  let sum = 0;
  let found = false;
  for (const win of windows) {
    if (typeof win.balance === "number" && Number.isFinite(win.balance)) {
      sum += Math.max(0, win.balance);
      found = true;
    } else if (win.balanceText !== undefined && win.balanceText !== null) {
      const n = parseNumberText(win.balanceText);
      if (n !== null) {
        sum += Math.max(0, n);
        found = true;
      }
    }
  }
  if (found) return sum;

  let best = null;
  for (const win of windows) {
    if (win.text) continue;
    const n = windowRemainingValue(win);
    if (n === null) continue;
    best = best === null ? n : Math.max(best, n);
  }
  if (best !== null) return best;
  return parseNumberText(account.balance);
}

/** 重置时间排序：与列表「重置/耗尽/过期」列的显示值保持一致。 */
function resetSortValue(account) {
  const timing = accountTiming(account);
  return timing ? timing.time : null;
}

const SORT_GETTERS = {
  reset: resetSortValue,
  points: pointsSortValue,
};

function sortAccountsForDisplay(accounts) {
  let ordered = accounts;
  if (state.sort !== "default") {
    const getter = SORT_GETTERS[state.sort];
    if (getter) {
      const dir = state.sortDir === "asc" ? 1 : -1;
      ordered = accounts
        .map((account, index) => ({ account, index, value: getter(account) }))
        .sort((a, b) => {
          const aMissing = a.value === null || a.value === undefined || !Number.isFinite(a.value);
          const bMissing = b.value === null || b.value === undefined || !Number.isFinite(b.value);
          if (aMissing && bMissing) return a.index - b.index;
          if (aMissing) return 1;
          if (bMissing) return -1;
          const diff = (a.value - b.value) * dir;
          return diff !== 0 ? diff : a.index - b.index;
        })
        .map((item) => item.account);
    }
  }
  if (state.pinned.size === 0) return ordered;
  const pinned = [];
  const rest = [];
  for (const account of ordered) {
    if (state.pinned.has(accountKey(account))) pinned.push(account);
    else rest.push(account);
  }
  return [...pinned, ...rest];
}

function updateSortDirButton() {
  if (!els.sortDir) return;
  const active = state.sort !== "default";
  els.sortDir.hidden = !active;
  if (!active) return;
  els.sortDir.replaceChildren(
    createIcon(state.sortDir === "asc" ? "arrowUp" : "arrowDown"),
    h("span", "btn-label", state.sortDir === "asc" ? "升序" : "降序"),
  );
  const name = els.sort?.selectedOptions?.[0]?.textContent || state.sort;
  els.sortDir.title =
    state.sortDir === "asc" ? `${name}：升序（点击切换为降序）` : `${name}：降序（点击切换为升序）`;
  els.sortDir.setAttribute("aria-label", els.sortDir.title);
}

function renderContent() {
  const allAccounts = state.data?.accounts ?? [];
  renderProviderOptions(allAccounts);
  const accounts = sortAccountsForDisplay(filteredAccounts());
  updateSortDirButton();

  if (state.loading && !state.data) {
    els.content.replaceChildren(
      h("div", "skeleton-list", ...Array.from({ length: 12 }, () => h("div", "skeleton-row"))),
    );
    return;
  }

  if (!state.data) {
    els.content.replaceChildren(
      h("div", "empty", h("b", "", "还没有余额数据"), h("span", "", "点击右上角「刷新缓存」重新读取。")),
    );
    return;
  }

  if (accounts.length === 0) {
    const reset = h("button", "btn", createIcon("x"), h("span", "btn-label", "清除筛选"));
    reset.type = "button";
    reset.addEventListener("click", () => {
      state.query = "";
      state.provider = "";
      state.enabledOnly = false;
      els.search.value = "";
      els.enabledOnly.checked = false;
      savePrefs();
      render();
    });
    els.content.replaceChildren(
      h("div", "empty", h("b", "", "没有匹配的账号"), h("span", "", "试试换个关键词或清除筛选条件。"), reset),
    );
    return;
  }

  els.content.replaceChildren(renderListView(accounts));
}

function renderNotice() {
  if (!state.error) {
    els.notice.hidden = true;
    els.notice.replaceChildren();
    return;
  }
  const retry = h("button", "", createIcon("rotate"), h("span", "btn-label", "重试"));
  retry.type = "button";
  retry.addEventListener("click", () => load(state.live));
  els.notice.hidden = false;
  els.notice.replaceChildren(
    h("span", "", state.error),
    retry,
  );
}

function renderToolbarState() {
  const loading = state.loading;
  els.refresh.disabled = loading;
  els.live.disabled = loading;
  setButtonLabel(els.live, loading && state.live ? "实时刷新中…" : "实时刷新");
  setButtonLabel(els.refresh, loading && !state.live ? "读取中…" : "刷新缓存");
}

function renderUpdated() {
  if (!state.data) {
    els.updated.textContent = "";
    return;
  }
  const mode = state.data.source?.live ? "实时" : "缓存";
  els.updated.textContent = `更新于 ${formatClock(state.data.fetchedAt)} · ${mode}`;
}

function requestStatusBadge(status) {
  if (status === null || status === undefined) return h("span", "req-badge neutral", "—");
  const ok = status >= 200 && status < 300;
  return h("span", `req-badge ${ok ? "ok" : "error"}`, String(status));
}

function renderRequestRow(row) {
  const accountText = row.account
    ? state.maskAccounts
      ? maskIdentifier(row.account)
      : row.account
    : "";
  const providerName = row.providerName || row.provider || "—";
  const providerCell = h(
    "span",
    "req-provider",
    createProviderIcon({ provider: row.provider, providerName }),
    h("span", "req-provider-name", providerName),
  );
  providerCell.title = providerName;

  const accountCell = h("span", "req-account", accountText || "—");
  accountCell.title = accountText || "未知账号";

  const modelCell = h("span", "req-model", row.model || "—");
  modelCell.title = row.model || "未知模型";

  const timeCell = h("span", "req-time", formatRequestTime(row.at));
  timeCell.title = row.at || "未知时间";

  const durationCell = h("span", "req-duration", formatDuration(row.ms));
  durationCell.title = row.ms !== null && row.ms !== undefined ? `${Math.round(row.ms)} ms` : "无耗时数据";

  const tokenCell = h("span", "req-tokens", formatRequestTokens(row));
  const tokenBits = [];
  if (row.input !== null && row.input !== undefined) tokenBits.push(`输入 ${formatNumber(row.input)}`);
  if (row.output !== null && row.output !== undefined) tokenBits.push(`输出 ${formatNumber(row.output)}`);
  if (row.cacheRead) tokenBits.push(`缓存读取 ${formatNumber(row.cacheRead)}`);
  tokenCell.title = tokenBits.join(" · ") || "无 Token 数据";

  const costCell = h("span", "req-cost", formatRequestCost(row.cost, row.priced));
  costCell.title =
    row.priced === false ? "上游未提供计价" : row.cost !== null ? `费用：${formatRequestCost(row.cost, row.priced)}` : "无费用数据";

  return h(
    "div",
    "req-row",
    timeCell,
    providerCell,
    accountCell,
    modelCell,
    h("span", "req-status", requestStatusBadge(row.status)),
    durationCell,
    tokenCell,
    costCell,
  );
}

function renderRequests() {
  if (!els.requestsContent) return;
  const data = state.requests;
  const loading = state.requestsLoading;

  if (els.requestsMeta) {
    if (state.requestsError && !data) {
      els.requestsMeta.textContent = "";
    } else if (!data) {
      els.requestsMeta.textContent = loading ? "读取中…" : "";
    } else {
      const periodLabels = {
        today: "今日",
        "24h": "近 24 小时",
        "7d": "近 7 天",
        "30d": "近 30 天",
      };
      const parts = [];
      if (data.period) {
        parts.push(periodLabels[data.period] || `近 ${data.period}`);
      }
      if (Number.isFinite(data.total)) parts.push(`累计 ${formatNumber(data.total)} 条`);
      if (data.fetchedAt) parts.push(`更新于 ${formatClock(data.fetchedAt)}`);
      if (loading) parts.push("刷新中…");
      else if (state.requestsError) parts.push("刷新失败");
      els.requestsMeta.textContent = parts.join(" · ");
    }
  }

  if (state.requestsError && !data) {
    const retry = h("button", "btn req-retry", createIcon("rotate"), h("span", "btn-label", "重试"));
    retry.type = "button";
    retry.addEventListener("click", () => loadRequests());
    els.requestsContent.replaceChildren(
      h("div", "req-empty", h("span", "", `读取请求记录失败：${state.requestsError}`), retry),
    );
    return;
  }

  if (!data) {
    els.requestsContent.replaceChildren(
      h(
        "div",
        "req-skeleton",
        ...Array.from({ length: 4 }, () => h("div", "skeleton-row")),
      ),
    );
    return;
  }

  const rows = Array.isArray(data.rows) ? data.rows : [];
  if (rows.length === 0) {
    els.requestsContent.replaceChildren(
      h("div", "req-empty", h("span", "", "暂无最近请求记录")),
    );
    return;
  }

  const head = h(
    "div",
    "req-head",
    h("span", "", "时间"),
    h("span", "", "供应商"),
    h("span", "", "账号"),
    h("span", "", "模型"),
    h("span", "", "状态"),
    h("span", "", "耗时"),
    h("span", "", "Token 入 / 出"),
    h("span", "", "费用"),
  );
  els.requestsContent.replaceChildren(
    h("div", "req-table", head, ...rows.map(renderRequestRow)),
  );
}

function setPanelMeta(element, parts) {
  if (!element) return;
  element.textContent = parts.filter(Boolean).join(" · ");
}

function maskText(value) {
  const text = String(value ?? "");
  if (!text) return "";
  return state.maskAccounts ? maskIdentifier(text) : text;
}

function providerNameFor(providerId) {
  const id = String(providerId || "");
  if (!id) return "";
  const account = (state.data?.accounts || []).find((item) => item.provider === id);
  if (account?.providerName) return account.providerName;
  const provider = (state.usage?.providers || []).find((item) => item.provider === id && item.name);
  if (provider?.name) return provider.name;
  return id;
}

function providerInline(providerId, providerName) {
  const name = providerName || providerNameFor(providerId) || providerId || "—";
  const node = h(
    "span",
    "inline-provider",
    createProviderIcon({ provider: providerId, providerName: name }),
    h("span", "inline-provider-name", name),
  );
  node.title = name;
  return node;
}

function dashTable(cols, headers, rows) {
  const head = h("div", "dash-head", ...headers.map((text) => h("span", "", text)));
  head.style.setProperty("--cols", cols);
  const bodyRows = rows.map((cells) => {
    const row = h("div", "dash-row", ...cells);
    row.style.setProperty("--cols", cols);
    return row;
  });
  return h("div", "dash-table", head, ...bodyRows);
}

function panelSkeleton(rows = 4) {
  return h(
    "div",
    "req-skeleton",
    ...Array.from({ length: rows }, () => h("div", "skeleton-row")),
  );
}

function panelMessage(message, retry) {
  const children = [h("span", "", message)];
  if (retry) {
    const button = h("button", "btn req-retry", createIcon("rotate"), h("span", "btn-label", "重试"));
    button.type = "button";
    button.addEventListener("click", retry);
    children.push(button);
  }
  return h("div", "req-empty", ...children);
}

function sortUsageRows(rows) {
  return [...(Array.isArray(rows) ? rows : [])].sort(
    (a, b) =>
      (b.calls || 0) - (a.calls || 0) ||
      (b.cost || 0) - (a.cost || 0) ||
      String(a.id || a.provider || a.model || "").localeCompare(String(b.id || b.provider || b.model || "")),
  );
}

let overviewUsageSeq = 0;

function overviewUsageState() {
  if (state.overviewPeriod === "30d") {
    return { data: state.usage, loading: state.usageLoading, error: state.usageError };
  }
  return { data: state.overviewUsage, loading: state.overviewLoading, error: state.overviewError };
}

function retryOverviewUsage() {
  if (state.overviewPeriod === "30d") loadBaseUsage();
  else loadOverviewUsage();
}

function updateUsagePeriodButtons() {
  if (!els.usagePeriod) return;
  for (const button of els.usagePeriod.querySelectorAll("[data-usage-period]")) {
    const active = button.dataset.usagePeriod === state.overviewPeriod;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
  if (els.printCard) {
    els.printCard.title = `打印${overviewPeriodText(state.overviewPeriod)} Token 消耗汇总小卡`;
  }
}

function setOverviewPeriod(period) {
  if (!OVERVIEW_PERIODS.has(period) || period === state.overviewPeriod) return;
  state.overviewPeriod = period;
  overviewUsageSeq += 1;
  state.overviewUsage = null;
  state.overviewError = "";
  state.overviewLoading = false;
  updateUsagePeriodButtons();
  renderUsageOverview();
  if (period === "30d") {
    if (!state.usage && !state.usageLoading) loadBaseUsage();
  } else {
    loadOverviewUsage();
  }
}

function renderUsageOverview() {
  if (!els.usageOverview) return;
  updateUsagePeriodButtons();
  const { data, loading, error } = overviewUsageState();
  if (els.usageMeta) {
    if (!data) {
      els.usageMeta.textContent = loading ? "读取中…" : "";
    } else {
      setPanelMeta(els.usageMeta, [
        periodLabel(data.period || state.overviewPeriod),
        data.since ? `起始 ${formatDateTime(data.since)}` : "",
        data.fetchedAt ? `更新于 ${formatClock(data.fetchedAt)}` : "",
        loading ? "刷新中…" : "",
        error ? "刷新失败" : "",
      ]);
    }
  }
  if (error && !data) {
    els.usageOverview.replaceChildren(
      panelMessage(`读取用量概览失败：${error}`, retryOverviewUsage),
    );
    return;
  }
  if (!data) {
    els.usageOverview.replaceChildren(panelSkeleton(6));
    return;
  }
  const overview = data.overview || {};
  const errorRate =
    overview.calls > 0 ? (overview.errors / overview.calls) * 100 : null;
  const avgTtft = overview.timed > 0 ? overview.ttftMs / overview.timed : null;
  const decodeSpeed =
    overview.decodeMs > 0 ? overview.decodeOut / (overview.decodeMs / 1000) : null;
  const cacheShare =
    overview.input + overview.cacheRead > 0
      ? (overview.cacheRead / (overview.input + overview.cacheRead)) * 100
      : null;
  const cards = [
    ["请求总数", formatNumber(overview.calls), `重试 ${formatNumber(overview.retried)} · 取消 ${formatNumber(overview.canceled)}`],
    ["错误率", errorRate === null ? "—" : `${errorRate.toFixed(1)}%`, `${formatNumber(overview.errors)} 次错误`],
    ["输入 Token", formatCompactNumber(overview.input), `缓存写入 ${formatCompactNumber(overview.cacheWrite)}`],
    ["输出 Token", formatCompactNumber(overview.output), `推理 ${formatCompactNumber(overview.reasoning)}`],
    ["缓存读取", formatCompactNumber(overview.cacheRead), cacheShare === null ? "无缓存数据" : `占 Token 读取 ${cacheShare.toFixed(1)}%`],
    ["总费用", formatRequestCost(overview.cost), `未计价 ${formatNumber(overview.unpriced)} 次`],
    ["平均首字耗时", avgTtft === null ? "—" : formatDuration(avgTtft), `${formatNumber(overview.timed)} 次计时`],
    ["解码速度", decodeSpeed === null ? "—" : `${formatNumber(decodeSpeed)} tok/s`, `输出 ${formatCompactNumber(overview.decodeOut)}`],
  ];
  els.usageOverview.replaceChildren(
    h(
      "div",
      "metric-grid",
      ...cards.map(([label, value, hint]) => {
        const card = h(
          "div",
          "metric-card",
          h("span", "metric-label", label),
          h("strong", "metric-value", value),
          h("span", "metric-sub", hint),
        );
        card.title = `${label}：${value}（${hint}）`;
        return card;
      }),
    ),
  );
}

function resolveUsageAccount(row) {
  const raw = String(row?.account || "");
  const needle = raw.toLowerCase();
  if (needle) {
    const matched = (state.data?.accounts || []).find(
      (account) =>
        account.provider === row.provider &&
        [account.user, account.label, account.alias].some(
          (value) => String(value || "").trim().toLowerCase() === needle,
        ),
    );
    if (matched) return { label: displayLabel(matched), raw };
  }
  return { label: raw ? maskText(raw) : "—", raw };
}

function providerUsageCell(row) {
  const name = row.name || providerNameFor(row.provider);
  return providerInline(row.provider, name);
}

function accountUsageCell(row) {
  const matched = resolveUsageAccount(row);
  const providerName = providerNameFor(row.provider);
  const cell = h(
    "span",
    "inline-provider",
    createProviderIcon({ provider: row.provider, providerName }),
    h("span", "inline-provider-name", `${providerName} · ${matched.label}`),
  );
  cell.title = `${providerName} · ${matched.label}${matched.raw && matched.raw !== matched.label ? `（${matched.raw}）` : ""}`;
  return cell;
}

function usageRankTable(rows, kind) {
  const tokenOf = (row) => (row.input || 0) + (row.output || 0);
  const cells = rows.map((row) => {
    const nameCell = kind === "provider" ? providerUsageCell(row) : accountUsageCell(row);
    const callsCell = h("span", "dash-num", formatNumber(row.calls));
    callsCell.title = `请求 ${formatNumber(row.calls)} 次 · 错误 ${formatNumber(row.errors)} 次`;
    const tokenCell = h("span", "dash-num", formatCompactNumber(tokenOf(row)));
    tokenCell.title = `输入 ${formatNumber(row.input)} · 输出 ${formatNumber(row.output)} · 缓存读取 ${formatNumber(row.cacheRead)}`;
    const costCell = h("span", "dash-num", formatRequestCost(row.cost));
    costCell.title = `费用 ${formatRequestCost(row.cost)}${row.unpriced ? ` · 未计价 ${formatNumber(row.unpriced)} 次` : ""}`;
    return [nameCell, callsCell, tokenCell, costCell];
  });
  return dashTable(
    "minmax(110px, 1.6fr) 58px 78px 76px",
    ["名称", "请求", "Token", "费用"],
    cells,
  );
}

function renderUsageRanking() {
  if (!els.usageRanking) return;
  const data = state.usage;
  const loading = state.usageLoading;
  if (els.rankingMeta) {
    if (!data) {
      els.rankingMeta.textContent = loading ? "读取中…" : "";
    } else {
      setPanelMeta(els.rankingMeta, [
        periodLabel(data.period),
        "按请求数排序",
        data.fetchedAt ? `更新于 ${formatClock(data.fetchedAt)}` : "",
        loading ? "刷新中…" : "",
        state.usageError ? "刷新失败" : "",
      ]);
    }
  }
  if (state.usageError && !data) {
    els.usageRanking.replaceChildren(
      panelMessage(`读取用量排行失败：${state.usageError}`, () => loadUsage()),
    );
    return;
  }
  if (!data) {
    els.usageRanking.replaceChildren(panelSkeleton(5));
    return;
  }
  const providers = sortUsageRows(data.providers);
  const accounts = sortUsageRows(data.accounts);
  if (providers.length === 0 && accounts.length === 0) {
    els.usageRanking.replaceChildren(panelMessage("暂无用量的聚合数据"));
    return;
  }
  const columns = [];
  if (providers.length > 0) {
    columns.push(
      h(
        "section",
        "rank-column",
        h("h3", "rank-title", "供应商用量排行"),
        usageRankTable(providers, "provider"),
      ),
    );
  }
  if (accounts.length > 0) {
    columns.push(
      h(
        "section",
        "rank-column",
        h("h3", "rank-title", "账号用量排行"),
        usageRankTable(accounts, "account"),
      ),
    );
  }
  els.usageRanking.replaceChildren(h("div", "rank-grid", ...columns));
}

const SVG_NS = "http://www.w3.org/2000/svg";

function createSparkline(points) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "sparkline");
  svg.setAttribute("viewBox", "0 0 120 24");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const values = (Array.isArray(points) ? points : [])
    .map((point) => Number(point?.left))
    .filter(Number.isFinite);
  if (values.length === 0) return svg;
  const width = 120;
  const height = 24;
  const pad = 2;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const xFor = (index) =>
    values.length === 1 ? width / 2 : pad + (index / (values.length - 1)) * (width - pad * 2);
  const yFor = (value) =>
    span > 0 ? height - pad - ((value - min) / span) * (height - pad * 2) : height / 2;
  if (values.length > 1) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute(
      "d",
      values
        .map((value, index) => `${index === 0 ? "M" : "L"}${xFor(index).toFixed(2)} ${yFor(value).toFixed(2)}`)
        .join(" "),
    );
    svg.append(path);
  }
  const last = document.createElementNS(SVG_NS, "circle");
  last.setAttribute("cx", xFor(values.length - 1).toFixed(2));
  last.setAttribute("cy", yFor(values[values.length - 1]).toFixed(2));
  last.setAttribute("r", values.length === 1 ? "2.2" : "1.9");
  svg.append(last);
  return svg;
}

function formatPercentValue(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return `${formatNumber(Math.round(n * 10) / 10)}%`;
}

function formatDelta(first, last) {
  const a = Number(first);
  const b = Number(last);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { text: "—", tone: "flat" };
  const delta = Math.round((b - a) * 10) / 10;
  if (delta === 0) return { text: "0%", tone: "flat" };
  return {
    text: `${delta > 0 ? "+" : ""}${formatNumber(delta)}%`,
    tone: delta > 0 ? "up" : "down",
  };
}

function resolveHistoryAccount(entry) {
  const accounts = state.data?.accounts || [];
  const needle = String(entry?.user || "").trim().toLowerCase();
  const sameProvider = accounts.filter((account) => account.provider === entry.provider);
  if (needle) {
    const exact = sameProvider.find((account) =>
      [account.user, account.label, account.alias].some(
        (value) => String(value || "").trim().toLowerCase() === needle,
      ),
    );
    if (exact) return exact;
  }
  if (sameProvider.length === 1) return sameProvider[0];
  if (needle.length >= 3) {
    const fuzzy = sameProvider.find((account) => {
      const user = String(account.user || "").trim().toLowerCase();
      return user.length >= 3 && (user.includes(needle) || needle.includes(user));
    });
    if (fuzzy) return fuzzy;
  }
  return null;
}

function renderQuotaTrend() {
  if (!els.quotaTrend) return;
  const data = state.quotaHistory;
  const loading = state.quotaHistoryLoading;
  if (state.quotaHistoryError && !data) {
    setPanelMeta(els.trendMeta, []);
    els.quotaTrend.replaceChildren(
      panelMessage(`读取额度历史失败：${state.quotaHistoryError}`, () => loadQuotaHistory()),
    );
    return;
  }
  if (!data) {
    setPanelMeta(els.trendMeta, [loading ? "读取中…" : ""]);
    els.quotaTrend.replaceChildren(panelSkeleton(5));
    return;
  }
  const allEntries = Array.isArray(data.entries) ? data.entries : [];
  const providerSet = new Set((state.data?.accounts || []).map((account) => account.provider));
  const entries = providerSet.size > 0
    ? allEntries.filter((entry) => providerSet.has(entry.provider))
    : allEntries;
  setPanelMeta(els.trendMeta, [
    `近 ${data.days || 7} 天`,
    `${entries.length} 个账号`,
    data.fetchedAt ? `更新于 ${formatClock(data.fetchedAt)}` : "",
    loading ? "刷新中…" : "",
    state.quotaHistoryError ? "刷新失败" : "",
  ]);

  const rows = [];
  for (const entry of entries) {
    const account = resolveHistoryAccount(entry);
    const label = account ? displayLabel(account) : maskText(entry.user || "未命名账号");
    const providerName = providerNameFor(entry.provider);
    const makeAccountCell = () => {
      const cell = h(
        "span",
        "inline-provider",
        createProviderIcon({ provider: entry.provider, providerName }),
        h("span", "inline-provider-name", `${providerName} · ${label}`),
      );
      cell.title = `${providerName} · ${label}${entry.user ? ` · ${maskText(entry.user)}` : ""}`;
      return cell;
    };
    for (const line of entry.lines || []) {
      const points = Array.isArray(line.points) ? line.points : [];
      if (points.length === 0) continue;
      const first = Number(points[0].left);
      const last = Number(points[points.length - 1].left);
      const delta = formatDelta(first, last);
      const sparkCell = h("span", "trend-spark-cell", createSparkline(points));
      const firstAt = formatDateTime(points[0].at);
      const lastAt = formatDateTime(points[points.length - 1].at);
      sparkCell.title = `${points.length} 个采样点${firstAt ? ` · ${firstAt} → ${lastAt || "—"}` : ""}`;
      const nameCell = h("span", "trend-line-name", line.name || "额度");
      nameCell.title = line.name || "额度";
      rows.push([
        makeAccountCell(),
        nameCell,
        sparkCell,
        h("span", "dash-num", formatPercentValue(last)),
        h("span", `trend-delta ${delta.tone}`.trim(), delta.text),
      ]);
    }
  }
  if (rows.length === 0) {
    els.quotaTrend.replaceChildren(panelMessage("暂无额度变化记录"));
    return;
  }
  const table = dashTable(
    "minmax(140px, 1.4fr) 100px 136px 68px 68px",
    ["账号", "额度项", "近 7 天趋势", "当前", "变化"],
    rows,
  );
  els.quotaTrend.replaceChildren(
    h(
      "div",
      "dash-wrap",
      h("div", "trend-table", table),
    ),
  );
}

const ACCOUNT_KIND_LABELS = {
  account: "账号登录",
  key: "API Key",
  apikey: "API Key",
  "api-key": "API Key",
  oauth: "OAuth",
  token: "Token",
  cookie: "Cookie",
};

function accountKindLabel(kind) {
  const raw = String(kind || "").trim();
  if (!raw) return "—";
  const normalized = raw.toLowerCase();
  return ACCOUNT_KIND_LABELS[normalized] || raw;
}

function renderAccountStatus() {
  if (!els.accountStatus) return;
  const accounts = state.data?.accounts;
  if (!accounts) {
    setPanelMeta(els.accountStatusMeta, [state.loading ? "读取中…" : ""]);
    els.accountStatus.replaceChildren(panelSkeleton(5));
    return;
  }
  const enabledCount = accounts.filter((account) => account.enabled !== false).length;
  setPanelMeta(els.accountStatusMeta, [
    `共 ${accounts.length} 个账号`,
    `已启用 ${enabledCount}`,
    `已停用 ${accounts.length - enabledCount}`,
  ]);
  if (accounts.length === 0) {
    els.accountStatus.replaceChildren(panelMessage("暂无账号"));
    return;
  }
  const rows = accounts.map((account) => {
    const rawLabel = account.label || account.alias || account.user || "未命名账号";
    const label = displayLabel(account);
    const accountCell = h("span", "dash-account", label);
    accountCell.title = `${rawLabel}${account.user && account.user !== rawLabel ? ` / ${maskText(account.user)}` : ""}`;
    const enabled = account.enabled !== false;
    const planCell = h("span", "dash-muted", account.plan || "—");
    planCell.title = account.plan || "无套餐信息";
    return [
      providerInline(account.provider, account.providerName),
      accountCell,
      h("span", "dash-muted", accountKindLabel(account.kind)),
      h("span", "", h("span", `badge ${enabled ? "ok" : "disabled"}`, enabled ? "已启用" : "已停用")),
      h("span", "", statusBadge(account.status)),
      planCell,
    ];
  });
  const table = dashTable(
    "150px minmax(150px, 1.4fr) 96px 78px 92px minmax(90px, 1fr)",
    ["供应商", "账号", "登录类型", "账号状态", "额度状态", "套餐"],
    rows,
  );
  els.accountStatus.replaceChildren(h("div", "dash-wrap", table));
}

function renderModels() {
  if (!els.modelUsage) return;
  const data = state.usage;
  const loading = state.usageLoading;
  if (els.modelsMeta) {
    if (!data) {
      els.modelsMeta.textContent = loading ? "读取中…" : "";
    } else {
      setPanelMeta(els.modelsMeta, [
        periodLabel(data.period),
        `${Array.isArray(data.models) ? data.models.length : 0} 个模型`,
        data.fetchedAt ? `更新于 ${formatClock(data.fetchedAt)}` : "",
        loading ? "刷新中…" : "",
        state.usageError ? "刷新失败" : "",
      ]);
    }
  }
  if (state.usageError && !data) {
    els.modelUsage.replaceChildren(
      panelMessage(`读取模型分布失败：${state.usageError}`, () => loadUsage()),
    );
    return;
  }
  if (!data) {
    els.modelUsage.replaceChildren(panelSkeleton(5));
    return;
  }
  const rows = sortUsageRows(data.models);
  if (rows.length === 0) {
    els.modelUsage.replaceChildren(panelMessage("暂无模型用量数据"));
    return;
  }
  const totalCalls =
    rows.reduce((sum, row) => sum + (row.calls || 0), 0) || (data.overview?.calls || 0);
  const tableRows = rows.map((row) => {
    const tokenTotal = (row.input || 0) + (row.output || 0);
    const modelCell = h("span", "dash-model", row.model || "—");
    modelCell.title = row.model || "未知模型";
    const share = totalCalls > 0 ? (row.calls / totalCalls) * 100 : null;
    let shareCell = h("span", "dash-muted", "—");
    if (share !== null) {
      const fill = h("i");
      fill.style.width = `${clampPercent(share)}%`;
      shareCell = h(
        "span",
        "share-cell",
        h("span", "share-track", fill),
        h("span", "share-pct", `${share.toFixed(1)}%`),
      );
    }
    const callsCell = h("span", "dash-num", formatNumber(row.calls));
    callsCell.title = `错误 ${formatNumber(row.errors)} 次`;
    const tokenCell = h("span", "dash-num", formatCompactNumber(tokenTotal));
    tokenCell.title = `输入 ${formatNumber(row.input)} · 输出 ${formatNumber(row.output)} · 缓存读取 ${formatNumber(row.cacheRead)}`;
    const costCell = h("span", "dash-num", formatRequestCost(row.cost));
    costCell.title = `费用 ${formatRequestCost(row.cost)}${row.unpriced ? ` · 未计价 ${formatNumber(row.unpriced)} 次` : ""}`;
    return [
      modelCell,
      providerInline(row.provider, providerNameFor(row.provider)),
      callsCell,
      tokenCell,
      costCell,
      shareCell,
    ];
  });
  const table = dashTable(
    "minmax(160px, 1.5fr) 130px 62px 92px 78px minmax(110px, 1.2fr)",
    ["模型", "供应商", "请求", "Token", "费用", "占比"],
    tableRows,
  );
  els.modelUsage.replaceChildren(h("div", "dash-wrap", table));
}

const SKILL_SOURCE_LABELS = {
  github: "GitHub",
  git: "Git",
  home: "本地目录",
  folder: "本地目录",
  other: "其他",
  unknown: "未知",
};

const SKILL_AGENT_CHIP_LIMIT = 4;

function buildAgentChips(agents) {
  const cell = h("span", "agent-chips");
  const list = Array.isArray(agents) ? agents : [];
  for (const agent of list.slice(0, SKILL_AGENT_CHIP_LIMIT)) {
    cell.append(h("span", "agent-chip", agent));
  }
  if (list.length > SKILL_AGENT_CHIP_LIMIT) {
    cell.append(h("span", "agent-chip more", `+${list.length - SKILL_AGENT_CHIP_LIMIT}`));
  }
  if (list.length === 0) cell.append(h("span", "dash-muted", "—"));
  cell.title = list.length ? `已启用（${list.length}）：${list.join("、")}` : "还没有 Agent 启用";
  return cell;
}

function skillSourceText(skill) {
  const source = skill?.source || {};
  if (source.kind === "github") return "GitHub";
  if (source.kind === "home" || source.kind === "folder") return "本地";
  return SKILL_SOURCE_LABELS[source.kind] || source.detail || "未知";
}

function skillSourceTitle(skill) {
  const source = skill?.source || {};
  const bits = [];
  if (source.kind === "github") {
    bits.push(`GitHub 仓库：${source.repo || "—"}`);
    if (source.ref) bits.push(`分支/标签：${source.ref}`);
    if (source.path) bits.push(`路径：${source.path}`);
  } else if (source.kind === "git") {
    bits.push(`Git 仓库：${source.repo || "—"}`);
    if (source.ref) bits.push(`分支/标签：${source.ref}`);
    if (source.path) bits.push(`路径：${source.path}`);
  } else if (source.kind === "home" || source.kind === "folder") {
    bits.push(`本地目录：${source.dir || "—"}`);
  } else {
    bits.push(`来源：${skillSourceText(skill)}`);
  }
  if (skill?.commit) bits.push(`提交：${String(skill.commit).slice(0, 7)}`);
  return bits.join(" · ");
}

const SKILL_NOTE_LIMIT = 200;

function normalizeNoteInput(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function noteCharCount(value) {
  return Array.from(value || "").length;
}
let skillDetailModal = null;
let lastSkillDetailFocus = null;

function skillSourceKindLabel(skill) {
  const kind = skill?.source?.kind;
  if (kind === "github") return "GitHub 仓库";
  if (kind === "home" || kind === "folder") return "本地目录";
  return SKILL_SOURCE_LABELS[kind] || kind || "未知";
}

function buildSkillDetailRow(label, ...content) {
  const value = h("div", "skill-detail-value", ...content);
  return [h("dt", "skill-detail-label", label), h("dd", "skill-detail-row", value)];
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 继续尝试降级方案
    }
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.setAttribute("readonly", "");
  helper.style.position = "fixed";
  helper.style.top = "0";
  helper.style.left = "0";
  helper.style.opacity = "0";
  document.body.append(helper);
  helper.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  helper.remove();
  return ok;
}

function createRoundIconButton(iconName, ariaLabel, title) {
  const button = h("button", "skill-detail-icon-btn");
  button.type = "button";
  button.title = title;
  button.setAttribute("aria-label", ariaLabel);
  button.append(createIcon(iconName));
  return button;
}

async function openSkillSource(skill, button) {
  if (!skill || !button || button.disabled) return;
  const originalTitle = button.dataset.idleTitle || button.title;
  button.dataset.idleTitle = originalTitle;
  button.disabled = true;
  try {
    const response = await fetch("/api/skills/open", {
      method: "POST",
      headers: {
        "x-plugin-key": PAGE_KEY,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ name: skill.name }),
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) throw new Error(body?.error || `打开失败（HTTP ${response.status}）`);
    button.title = body?.target ? `已打开：${body.target}` : "已打开";
    button.classList.add("done");
    setTimeout(() => {
      button.title = originalTitle;
      button.classList.remove("done");
      button.disabled = false;
    }, 1500);
  } catch (err) {
    button.title = `打开失败：${String(err?.message || err)}`;
    button.classList.add("failed");
    setTimeout(() => {
      button.title = originalTitle;
      button.classList.remove("failed");
      button.disabled = false;
    }, 2200);
  }
}

function buildSourceValue(skill) {
  const source = skill?.source || {};
  const isRemote = source.kind === "github" || source.kind === "git";
  const openBtn = createRoundIconButton(
    "external",
    `打开 ${skill?.name || "Skill"} 的${isRemote ? " Git 地址" : "本地目录"}`,
    isRemote ? "在系统浏览器中打开 Git 仓库地址" : "在文件管理器中打开本地目录",
  );
  openBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    openSkillSource(skill, openBtn);
  });
  return h("div", "skill-detail-source-wrap",
    h("span", "skill-detail-badge", skillSourceKindLabel(skill)),
    openBtn,
  );
}

function buildLocalDirValue(dirPath) {
  if (!dirPath) return h("span", "dash-muted", "未找到本地目录");
  const copyBtn = createRoundIconButton("copy", `复制本地目录 ${dirPath}`, "复制本地目录路径");
  let resetTimer = null;
  copyBtn.addEventListener("click", async (event) => {
    event.stopPropagation();
    const ok = await copyTextToClipboard(dirPath);
    copyBtn.title = ok ? "已复制" : "复制失败";
    copyBtn.classList.toggle("done", ok);
    copyBtn.classList.toggle("failed", !ok);
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      copyBtn.title = "复制本地目录路径";
      copyBtn.classList.remove("done", "failed");
    }, 1500);
  });
  return h("div", "skill-detail-copy-wrap",
    h("span", "skill-detail-mono skill-detail-dir", dirPath),
    copyBtn,
  );
}

function closeSkillDetailModal() {
  if (!skillDetailModal) return;
  skillDetailModal.overlay.remove();
  skillDetailModal = null;
  document.body.classList.remove("modal-open");
  if (lastSkillDetailFocus && typeof lastSkillDetailFocus.focus === "function") {
    lastSkillDetailFocus.focus({ preventScroll: true });
  }
  lastSkillDetailFocus = null;
}

async function saveSkillNote(skill, value, ui) {
  const trimmed = normalizeNoteInput(value);
  if (noteCharCount(trimmed) > SKILL_NOTE_LIMIT) {
    ui.error.textContent = `备注最多 ${SKILL_NOTE_LIMIT} 个字符`;
    ui.error.hidden = false;
    return;
  }
  if (trimmed === (skill.note || "")) {
    closeSkillDetailModal();
    return;
  }
  ui.saving = true;
  ui.textarea.disabled = true;
  ui.saveBtn.disabled = true;
  ui.cancelBtn.disabled = true;
  ui.error.hidden = true;
  try {
    const response = await fetch("/api/skills/note", {
      method: "POST",
      headers: {
        "x-plugin-key": PAGE_KEY,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ name: skill.name, note: trimmed }),
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      throw new Error(body?.error || `保存失败（HTTP ${response.status}）`);
    }
    const savedNote = typeof body?.note === "string" ? body.note : trimmed;
    skill.note = savedNote;
    const target = (state.skills?.skills || []).find((item) => item.name === skill.name);
    if (target) target.note = savedNote;
    ui.saving = false;
    renderSkills();
    closeSkillDetailModal();
  } catch (err) {
    ui.saving = false;
    ui.textarea.disabled = false;
    ui.saveBtn.disabled = false;
    ui.cancelBtn.disabled = false;
    ui.error.textContent = `保存失败：${String(err?.message || err)}`;
    ui.error.hidden = false;
    ui.textarea.focus();
  }
}

function createSkillDetailIcon(skill) {
  const source = skill?.source || {};
  const owner = source.kind === "github" ? String(source.repo || "").split("/")[0].trim() : "";
  const box = h("div", "skill-detail-icon");
  const showFallback = () => {
    const letter = String(skill?.name || "?").trim().charAt(0).toUpperCase() || "?";
    box.replaceChildren(h("span", "skill-detail-icon-letter", letter));
  };
  if (owner) {
    const img = document.createElement("img");
    img.className = "skill-detail-icon-img";
    img.alt = "";
    img.width = 36;
    img.height = 36;
    img.referrerPolicy = "no-referrer";
    img.src = `https://github.com/${encodeURIComponent(owner)}.png?size=96`;
    img.addEventListener("error", showFallback);
    box.append(img);
  } else {
    showFallback();
  }
  return box;
}

function openSkillDetailModal(skill) {
  if (!skill) return;
  closeSkillDetailModal();
  lastSkillDetailFocus = document.activeElement;

  const source = skill.source || {};
  const detailRows = [
    h("dt", "skill-detail-label", "来源"),
    h("dd", "skill-detail-row", buildSourceValue(skill)),
  ];
  if (source.kind === "github") {
    detailRows.push(...buildSkillDetailRow("仓库", h("span", "skill-detail-mono", source.repo || "—")));
    if (source.path) detailRows.push(...buildSkillDetailRow("路径", h("span", "skill-detail-mono", source.path)));
    detailRows.push(...buildSkillDetailRow("本地目录", buildLocalDirValue(skill.localPath)));
  } else if (source.dir) {
    detailRows.push(...buildSkillDetailRow("本地目录", buildLocalDirValue(source.dir)));
  }
  if (skill.license) {
    detailRows.push(...buildSkillDetailRow("许可证", h("span", "skill-detail-license", skill.license)));
  }

  const agents = Array.isArray(skill.agents) ? skill.agents : [];
  const agentBox = h("div", "skill-detail-agents");
  if (agents.length === 0) agentBox.append(h("span", "dash-muted", "还没有 Agent 启用"));
  else agentBox.append(...agents.map((name) => h("span", "agent-chip", name)));
  detailRows.push(...buildSkillDetailRow("已启用 Agent",
    h("div", "skill-detail-agent-count", `共 ${agents.length} 个`),
    agentBox,
  ));

  const textarea = h("textarea", "skill-detail-note-input");
  textarea.value = skill.note || "";
  textarea.rows = 4;
  textarea.placeholder = "输入备注，留空保存会清除备注…";
  textarea.setAttribute("aria-label", `编辑 ${skill.name} 的备注`);

  const counter = h("span", "skill-detail-count", `${noteCharCount(skill.note)}/${SKILL_NOTE_LIMIT}`);
  const error = h("div", "skill-detail-error");
  error.hidden = true;
  error.setAttribute("role", "alert");

  const cancelBtn = h("button", "btn skill-detail-btn", "取消");
  cancelBtn.type = "button";
  const saveBtn = h("button", "btn primary skill-detail-btn", "保存备注");
  saveBtn.type = "button";
  const ui = { textarea, saveBtn, cancelBtn, error, saving: false };

  textarea.addEventListener("input", () => {
    counter.textContent = `${noteCharCount(textarea.value)}/${SKILL_NOTE_LIMIT}`;
  });
  cancelBtn.addEventListener("click", closeSkillDetailModal);
  saveBtn.addEventListener("click", () => {
    if (ui.saving) return;
    saveSkillNote(skill, textarea.value, ui);
  });

  const noteBlock = h("div", "skill-detail-section",
    h("div", "skill-detail-section-head",
      h("span", "skill-detail-label", "备注"),
      counter,
    ),
    textarea,
    error,
    h("div", "skill-detail-actions", cancelBtn, saveBtn),
  );

  const closeBtn = h("button", "skill-detail-close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "关闭 Skill 详情");
  closeBtn.title = "关闭";
  closeBtn.append(createIcon("x"));
  closeBtn.addEventListener("click", closeSkillDetailModal);

  const dialog = h("div", "skill-detail-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", `Skill 详情：${skill.name || ""}`);
  const descText = String(skill.description || "").trim();
  dialog.append(h("div", "skill-detail-head",
    h("div", "skill-detail-head-main",
      createSkillDetailIcon(skill),
      h("div", "skill-detail-title-wrap",
        h("div", "skill-detail-title", skill.name || "—"),
        h("div", "skill-detail-subtitle", "Skill 详情"),
      ),
    ),
    closeBtn,
  ));
  if (descText) dialog.append(h("p", "skill-detail-desc", descText));
  dialog.append(h("dl", "skill-detail-list", detailRows), noteBlock);

  const overlay = h("div", "skill-modal");
  const backdrop = h("div", "skill-modal-backdrop");
  overlay.append(backdrop, dialog);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target === backdrop) closeSkillDetailModal();
  });
  document.body.append(overlay);
  document.body.classList.add("modal-open");
  skillDetailModal = { overlay, dialog, skill };
  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

/** 技能列表「操作」列的编辑按钮：打开该 Skill 的详情与备注编辑弹窗。 */
function createSkillEditButton(skill) {
  const button = h("button", "skill-edit-btn");
  button.type = "button";
  button.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 20h9"/>' +
    '<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>' +
    "</svg>";
  button.setAttribute("aria-label", `编辑 ${skill.name || "技能"}`);
  button.title = "查看详情并编辑备注";
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openSkillDetailModal(skill);
  });
  return button;
}

const MCP_NOTE_LIMIT = 200;

function createMcpDetailIcon(server) {
  const box = h("div", "skill-detail-icon");
  const showFallback = () => {
    const letter = String(server?.name || "?").trim().charAt(0).toUpperCase() || "?";
    box.replaceChildren(h("span", "skill-detail-icon-letter", letter));
  };
  if (server?.icon) {
    const img = document.createElement("img");
    img.className = "skill-detail-icon-img";
    img.alt = "";
    img.width = 36;
    img.height = 36;
    img.referrerPolicy = "no-referrer";
    img.src = server.icon;
    img.addEventListener("error", showFallback);
    box.append(img);
  } else {
    showFallback();
  }
  return box;
}

async function openMcpEndpoint(server, button) {
  if (!server || !button || button.disabled) return;
  const isHttp = server.transport === "http";
  const originalTitle = button.dataset.idleTitle || button.title;
  button.dataset.idleTitle = originalTitle;
  button.disabled = true;
  try {
    const response = await fetch("/api/mcp/open", {
      method: "POST",
      headers: {
        "x-plugin-key": PAGE_KEY,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ name: server.name }),
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) throw new Error(body?.error || `打开失败（HTTP ${response.status}）`);
    button.title = body?.target ? `已打开：${body.target}` : isHttp ? "已打开 MCP 地址" : "已打开命令所在目录";
    button.classList.add("done");
    setTimeout(() => {
      button.title = originalTitle;
      button.classList.remove("done");
      button.disabled = false;
    }, 1500);
  } catch (err) {
    button.title = `打开失败：${String(err?.message || err)}`;
    button.classList.add("failed");
    setTimeout(() => {
      button.title = originalTitle;
      button.classList.remove("failed");
      button.disabled = false;
    }, 2200);
  }
}

function buildMcpEndpointValue(server) {
  const isHttp = server.transport === "http";
  const text = isHttp ? String(server.url || "") : String(server.command || "");
  if (!text) return h("span", "dash-muted", isHttp ? "未记录 URL" : "未记录命令");
  const copyBtn = createRoundIconButton(
    "copy",
    `复制 MCP ${isHttp ? "地址" : "命令"} ${text}`,
    isHttp ? "复制 MCP 地址" : "复制命令",
  );
  let resetTimer = null;
  copyBtn.addEventListener("click", async (event) => {
    event.stopPropagation();
    const ok = await copyTextToClipboard(text);
    copyBtn.title = ok ? "已复制" : "复制失败";
    copyBtn.classList.toggle("done", ok);
    copyBtn.classList.toggle("failed", !ok);
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      copyBtn.title = isHttp ? "复制 MCP 地址" : "复制命令";
      copyBtn.classList.remove("done", "failed");
    }, 1500);
  });
  const openBtn = createRoundIconButton(
    isHttp ? "external" : "folder",
    `打开 ${server.name || "MCP 服务器"} 的${isHttp ? " MCP 地址" : "命令所在目录"}`,
    isHttp ? "在系统浏览器中打开 MCP 地址" : "在文件管理器中打开命令所在目录",
  );
  openBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    openMcpEndpoint(server, openBtn);
  });
  return h("div", "skill-detail-copy-wrap",
    h("span", "skill-detail-mono skill-detail-dir", text),
    copyBtn,
    openBtn,
  );
}

async function saveMcpNote(server, value, ui) {
  const trimmed = normalizeNoteInput(value);
  if (noteCharCount(trimmed) > MCP_NOTE_LIMIT) {
    ui.error.textContent = `备注最多 ${MCP_NOTE_LIMIT} 个字符`;
    ui.error.hidden = false;
    return;
  }
  if (trimmed === (server.note || "")) {
    closeSkillDetailModal();
    return;
  }
  ui.saving = true;
  ui.textarea.disabled = true;
  ui.saveBtn.disabled = true;
  ui.cancelBtn.disabled = true;
  ui.error.hidden = true;
  try {
    const response = await fetch("/api/mcp/note", {
      method: "POST",
      headers: {
        "x-plugin-key": PAGE_KEY,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ name: server.name, note: trimmed }),
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      throw new Error(body?.error || `保存失败（HTTP ${response.status}）`);
    }
    const savedNote = typeof body?.note === "string" ? body.note : trimmed;
    server.note = savedNote;
    const target = (state.mcp?.servers || []).find((item) => item.name === server.name);
    if (target) target.note = savedNote;
    ui.saving = false;
    renderMcp();
    closeSkillDetailModal();
  } catch (err) {
    ui.saving = false;
    ui.textarea.disabled = false;
    ui.saveBtn.disabled = false;
    ui.cancelBtn.disabled = false;
    ui.error.textContent = `保存失败：${String(err?.message || err)}`;
    ui.error.hidden = false;
    ui.textarea.focus();
  }
}

function openMcpDetailModal(server) {
  if (!server) return;
  closeSkillDetailModal();
  lastSkillDetailFocus = document.activeElement;

  const isHttp = server.transport === "http";
  const transportLabel = isHttp ? "HTTP" : server.transport === "stdio" ? "stdio" : String(server.transport || "未知");
  const detailRows = [
    ...buildSkillDetailRow("传输", h("span", "skill-detail-badge", transportLabel)),
  ];

  const flags = mcpFlags(server);
  const flagBox = h("div", "skill-detail-agents");
  if (flags.length === 0) flagBox.append(h("span", "dash-muted", "—"));
  else flagBox.append(...flags.map((flag) => h("span", "agent-chip", flag)));
  const flagTitle = mcpFlagTitle(server);
  if (flagTitle) flagBox.title = flagTitle;
  detailRows.push(...buildSkillDetailRow("标记", flagBox));
  if (server.plugin) {
    detailRows.push(...buildSkillDetailRow("插件", h("span", "skill-detail-mono", server.plugin)));
  }
  detailRows.push(...buildSkillDetailRow(isHttp ? "地址" : "命令", buildMcpEndpointValue(server)));

  const agents = Array.isArray(server.agents) ? server.agents : [];
  const agentBox = h("div", "skill-detail-agents");
  if (agents.length === 0) agentBox.append(h("span", "dash-muted", "还没有 Agent 启用"));
  else agentBox.append(...agents.map((name) => h("span", "agent-chip", name)));
  detailRows.push(...buildSkillDetailRow("已启用 Agent",
    h("div", "skill-detail-agent-count", `共 ${agents.length} 个`),
    agentBox,
  ));

  const textarea = h("textarea", "skill-detail-note-input");
  textarea.value = server.note || "";
  textarea.rows = 4;
  textarea.placeholder = "输入备注，留空保存会清除备注…";
  textarea.setAttribute("aria-label", `编辑 ${server.name} 的备注`);

  const counter = h("span", "skill-detail-count", `${noteCharCount(server.note)}/${MCP_NOTE_LIMIT}`);
  const error = h("div", "skill-detail-error");
  error.hidden = true;
  error.setAttribute("role", "alert");

  const cancelBtn = h("button", "btn skill-detail-btn", "取消");
  cancelBtn.type = "button";
  const saveBtn = h("button", "btn primary skill-detail-btn", "保存备注");
  saveBtn.type = "button";
  const ui = { textarea, saveBtn, cancelBtn, error, saving: false };

  textarea.addEventListener("input", () => {
    counter.textContent = `${noteCharCount(textarea.value)}/${MCP_NOTE_LIMIT}`;
  });
  cancelBtn.addEventListener("click", closeSkillDetailModal);
  saveBtn.addEventListener("click", () => {
    if (ui.saving) return;
    saveMcpNote(server, textarea.value, ui);
  });

  const noteBlock = h("div", "skill-detail-section",
    h("div", "skill-detail-section-head",
      h("span", "skill-detail-label", "备注"),
      counter,
    ),
    textarea,
    error,
    h("div", "skill-detail-actions", cancelBtn, saveBtn),
  );

  const closeBtn = h("button", "skill-detail-close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "关闭 MCP 服务器详情");
  closeBtn.title = "关闭";
  closeBtn.append(createIcon("x"));
  closeBtn.addEventListener("click", closeSkillDetailModal);

  const dialog = h("div", "skill-detail-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", `MCP 服务器详情：${server.name || ""}`);
  dialog.append(
    h("div", "skill-detail-head",
      h("div", "skill-detail-head-main",
        createMcpDetailIcon(server),
        h("div", "skill-detail-title-wrap",
          h("div", "skill-detail-title", server.name || "—"),
          h("div", "skill-detail-subtitle", "MCP 服务器"),
        ),
      ),
      closeBtn,
    ),
    h("dl", "skill-detail-list", detailRows),
    noteBlock,
  );

  const overlay = h("div", "skill-modal");
  const backdrop = h("div", "skill-modal-backdrop");
  overlay.append(backdrop, dialog);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target === backdrop) closeSkillDetailModal();
  });
  document.body.append(overlay);
  document.body.classList.add("modal-open");
  skillDetailModal = { overlay, dialog, server };
  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

/** MCP 服务器列表「操作」列的编辑按钮：打开该服务器的详情与备注编辑弹窗。 */
function createMcpEditButton(server) {
  const button = h("button", "skill-edit-btn");
  button.type = "button";
  button.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 20h9"/>' +
    '<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>' +
    "</svg>";
  button.setAttribute("aria-label", `编辑 ${server.name || "MCP 服务器"}`);
  button.title = "查看详情并编辑备注";
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openMcpDetailModal(server);
  });
  return button;
}

function renderSkills() {
  updateCapabilityRefreshButton();
  if (!els.skillsList) return;
  const data = state.skills;
  const loading = state.skillsLoading;
  if (els.skillsMeta) {
    if (state.skillsError && !data) {
      els.skillsMeta.textContent = "";
    } else if (!data) {
      els.skillsMeta.textContent = loading ? "读取中…" : "";
    } else if (data.available === false) {
      els.skillsMeta.textContent = "未找到 library.json";
    } else {
      const summary = data.summary || {};
      setPanelMeta(els.skillsMeta, [
        `共 ${formatNumber(summary.total ?? 0)} 个 Skill`,
        data.fetchedAt ? `更新于 ${formatClock(data.fetchedAt)}` : "",
        loading ? "刷新中…" : "",
        state.skillsError ? "刷新失败" : "",
      ]);
    }
  }
  if (state.skillsError && !data) {
    els.skillsList.replaceChildren(
      panelMessage(`读取 Skill 失败：${state.skillsError}`, () => loadSkills()),
    );
    return;
  }
  if (!data) {
    els.skillsList.replaceChildren(panelSkeleton(5));
    return;
  }
  if (data.available === false) {
    els.skillsList.replaceChildren(
      panelMessage("未找到 magpie 的 library.json（在 magpie 里启用 Skill 后这里会显示）"),
    );
    return;
  }
  const skills = Array.isArray(data.skills) ? data.skills : [];
  if (skills.length === 0) {
    els.skillsList.replaceChildren(panelMessage("magpie 里还没有 Skill 记录"));
    return;
  }

  const rows = skills.map((skill) => {
    const nameCell = h("span", "dash-model", skill.name || "—");
    nameCell.title = skill.name || "";

    const sourceCell = h("span", "skill-source", skillSourceText(skill));
    sourceCell.title = skillSourceTitle(skill);

    const agentCell = buildAgentChips(skill.agents);

    const noteCell = h("span", "skill-note", skill.note || "—");
    noteCell.title = skill.note || "暂无备注";
    const actionCell = h("span", "skill-action-cell", createSkillEditButton(skill));

    return [nameCell, sourceCell, agentCell, noteCell, actionCell];
  });

  const table = dashTable(
    "minmax(80px, 0.7fr) 68px minmax(140px, 1.3fr) minmax(170px, 2.1fr) 40px",
    ["技能", "来源", "已启用 Agent", "备注", "操作"],
    rows,
  );
  els.skillsList.replaceChildren(h("div", "dash-wrap", table));
}

function mcpFlags(server) {
  const flags = [];
  if (server.local) flags.push("本地");
  if (server.hidden) flags.push("隐藏");
  if (server.plugin) flags.push("插件");
  return flags;
}

function mcpFlagTitle(server) {
  const bits = [];
  if (server.plugin) bits.push(`由插件 ${server.plugin} 提供`);
  if (server.local) bits.push("本机本地配置");
  if (server.hidden) bits.push("在 magpie 中设为隐藏");
  return bits.join(" · ");
}

function mcpEndpointInfo(server) {
  if (server.transport === "http") {
    const url = String(server.url || "");
    if (!url) return { text: "—", title: "未记录 URL" };
    return { text: url.replace(/^https?:\/\//i, ""), title: `URL：${url}` };
  }
  if (server.transport === "stdio") {
    const command = String(server.command || "");
    if (!command) return { text: "—", title: "未记录命令" };
    const leaf = command.split(/[\\/]/).filter(Boolean).pop() || command;
    return { text: leaf, title: `命令：${command}` };
  }
  return { text: "—", title: "未知传输方式" };
}

function updateCapabilityRefreshButton() {
  const button = els.capabilityRefresh;
  if (!button) return;
  const loading = Boolean(state.skillsLoading || state.mcpLoading);
  button.disabled = loading;
  setButtonLabel(button, loading ? "刷新中…" : "刷新");
}

function renderMcp() {
  updateCapabilityRefreshButton();
  if (!els.mcpList) return;
  const data = state.mcp;
  const loading = state.mcpLoading;
  if (els.mcpMeta) {
    if (state.mcpError && !data) {
      els.mcpMeta.textContent = "";
    } else if (!data) {
      els.mcpMeta.textContent = loading ? "读取中…" : "";
    } else if (data.available === false) {
      els.mcpMeta.textContent = "未找到 library.json";
    } else {
      const summary = data.summary || {};
      setPanelMeta(els.mcpMeta, [
        `共 ${formatNumber(summary.total ?? 0)} 个服务器`,
        data.fetchedAt ? `更新于 ${formatClock(data.fetchedAt)}` : "",
        loading ? "刷新中…" : "",
        state.mcpError ? "刷新失败" : "",
      ]);
    }
  }
  if (state.mcpError && !data) {
    els.mcpList.replaceChildren(
      panelMessage(`读取 MCP 服务器失败：${state.mcpError}`, () => loadMcp()),
    );
    return;
  }
  if (!data) {
    els.mcpList.replaceChildren(panelSkeleton(3));
    return;
  }
  if (data.available === false) {
    els.mcpList.replaceChildren(
      panelMessage("未找到 magpie 的 library.json（在 magpie 里添加 MCP 服务器后这里会显示）"),
    );
    return;
  }
  const servers = Array.isArray(data.servers) ? data.servers : [];
  if (servers.length === 0) {
    els.mcpList.replaceChildren(panelMessage("magpie 里还没有 MCP 服务器记录"));
    return;
  }

  const rows = servers.map((server) => {
    const serverCell = h("span", "mcp-server-cell");
    const nameText = h("span", "dash-model", server.name || "—");
    nameText.title = server.name || "";
    serverCell.append(nameText);
    for (const flag of mcpFlags(server)) {
      serverCell.append(h("span", "agent-chip", flag));
    }
    const flagTitle = mcpFlagTitle(server);
    if (flagTitle) serverCell.title = flagTitle;

    const transportCell = h("span", "dash-muted", server.transport || "—");
    transportCell.title = `传输方式：${server.transport || "未知"}`;

    const endpoint = mcpEndpointInfo(server);
    const endpointCell = h("span", "skill-source", endpoint.text);
    endpointCell.title = endpoint.title;

    const noteCell = h("span", "skill-note", server.note || "—");
    noteCell.title = server.note || "暂无备注";

    const actionCell = h("span", "skill-action-cell", createMcpEditButton(server));

    return [serverCell, transportCell, buildAgentChips(server.agents), endpointCell, noteCell, actionCell];
  });

  const table = dashTable(
    "minmax(80px, 0.7fr) 44px minmax(110px, 1.15fr) minmax(100px, 1.05fr) minmax(130px, 1.8fr) 40px",
    ["服务器", "传输", "已启用 Agent", "地址 / 命令", "备注", "操作"],
    rows,
  );
  els.mcpList.replaceChildren(h("div", "dash-wrap", table));
}

function renderDashboard() {
  updateDashboardTabs();
  updateCapabilityTabs();
  renderRequests();
  renderUsageOverview();
  renderUsageRanking();
  renderModels();
  renderQuotaTrend();
  renderAccountStatus();
  renderSkills();
  renderMcp();
}

function updateCapabilityTabs() {
  if (!els.capabilityTabs) return;
  const tabs = els.capabilityTabs.querySelectorAll("[data-capability-tab]");
  tabs.forEach((button) => {
    const active = button.dataset.capabilityTab === state.activeCapabilityTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll(".capability-panel").forEach((panel) => {
    panel.hidden = panel.dataset.capabilityPanel !== state.activeCapabilityTab;
  });
}

function updateDashboardTabs() {
  const tabs = els.dashboardTabs?.querySelectorAll("[data-tab]") || [];
  tabs.forEach((button) => {
    const active = button.dataset.tab === state.activeTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll(".dashboard-panel").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== state.activeTab;
  });
  const overviewActive = state.activeTab === "overview";
  if (els.usagePeriod) els.usagePeriod.hidden = !overviewActive;
  if (els.printCard) els.printCard.hidden = !overviewActive;
}

let printRequestSeq = 0;
let printLedTimer = null;
let lastPrintFocus = null;

function openPrintModal() {
  if (!els.printModal) return;
  lastPrintFocus = document.activeElement;
  state.printModalOpen = true;
  els.printModal.hidden = false;
  document.body.classList.add("modal-open");
  els.printClose?.focus({ preventScroll: true });
  loadPeriodPrint();
}

function closePrintModal() {
  if (!els.printModal || els.printModal.hidden) return;
  printRequestSeq += 1;
  state.printModalOpen = false;
  clearTimeout(printLedTimer);
  els.printModal.hidden = true;
  document.body.classList.remove("modal-open");
  els.printer?.classList.remove("is-printing");
  if (lastPrintFocus && typeof lastPrintFocus.focus === "function") {
    lastPrintFocus.focus({ preventScroll: true });
  }
  lastPrintFocus = null;
}

function renderPrintPaper(data, period = state.overviewPeriod) {
  if (!els.printPaper) return;
  const overview = data.overview || {};
  const periodText = overviewPeriodText(period);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const dateLabel = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const totalTokens = (Number(overview.input) || 0) + (Number(overview.output) || 0);

  const heading = h("strong", "", "KEEP-看板");
  heading.id = "printCardHeading";
  const mark = h("img", "paper-mark");
  mark.src = "/icon.png";
  mark.alt = "";
  const header = h(
    "header",
    "paper-head",
    h(
      "div",
      "paper-brand",
      mark,
      h(
        "div",
        "paper-titles",
        heading,
        h("span", "", `${periodText} Token 消耗小卡`),
      ),
    ),
    h("span", "paper-date", dateLabel),
  );

  const totalSection = h(
    "div",
    "paper-total",
    h("span", "paper-total-label", `${periodText} Token 消耗`),
    h("strong", "paper-total-value", formatNumber(totalTokens)),
    h("span", "paper-total-sub", "输入 + 输出合计"),
  );

  const rowNodes = [];
  const addRow = (label, value, className = "") => {
    const valueNode = h("b", "", value);
    valueNode.title = value;
    rowNodes.push(
      h("div", `paper-row ${className}`.trim(), h("span", "", label), valueNode),
    );
  };
  addRow("输入 Token", formatNumber(overview.input));
  addRow("输出 Token", formatNumber(overview.output));
  addRow("缓存读取", formatNumber(overview.cacheRead));
  addRow("推理 Token", formatNumber(overview.reasoning));
  addRow("请求次数", formatNumber(overview.calls));
  addRow("错误次数", formatNumber(overview.errors));
  if (overview.timed > 0) {
    addRow("平均首字耗时", formatDuration(overview.ttftMs / overview.timed));
  }
  addRow("未计价请求", formatNumber(overview.unpriced));
  addRow("预估费用", formatRequestCost(overview.cost), "highlight");

  const providerList = sortUsageRows(data.providers);
  const modelList = sortUsageRows(data.models);
  const topRows = [];
  if (providerList.length > 0) {
    const items = providerList.slice(0, PRINT_LIST_LIMIT).map((row) => {
      const providerId = row.provider || "";
      const name = row.name || providerNameFor(providerId) || providerId || "—";
      const valueNode = h(
        "b",
        "paper-provider-value",
        createProviderIcon({ provider: providerId, providerName: name }),
        h("span", "paper-provider-name", name),
      );
      valueNode.title = name;
      return valueNode;
    });
    if (providerList.length > PRINT_LIST_LIMIT) {
      items.push(h("b", "paper-more-mark", "…"));
    }
    topRows.push(
      h(
        "div",
        "paper-row paper-provider-row",
        h("span", "", "全部供应商"),
        h("div", "paper-provider-list", ...items),
      ),
    );
  }
  const modelNames = [...new Set(modelList.map((row) => String(row.model || "").trim()).filter(Boolean))];
  if (modelNames.length > 0) {
    const items = modelNames.slice(0, PRINT_LIST_LIMIT).map((model) => {
      const valueNode = h("b", "paper-model-value", model);
      valueNode.title = model;
      return valueNode;
    });
    if (modelNames.length > PRINT_LIST_LIMIT) {
      items.push(h("b", "paper-more-mark", "…"));
    }
    topRows.push(
      h(
        "div",
        "paper-row paper-model-row",
        h("span", "", "全部模型"),
        h("div", "paper-model-list", ...items),
      ),
    );
  }

  const footer = h(
    "footer",
    "paper-footer",
    h("div", "paper-barcode", ""),
    h("div", "", (Number(overview.calls) || 0) > 0 ? `${periodText}用量 · 已出票` : `${periodText}暂无 Token 消耗`),
    h("div", "", `打印于 ${formatClock(now)}`),
  );

  const children = [
    header,
    totalSection,
    h("div", "paper-divider", ""),
    h("div", "paper-rows", ...rowNodes),
  ];
  if (topRows.length > 0) {
    children.push(
      h("div", "paper-divider", ""),
      h("div", "paper-section-label", `${periodText}明细`),
      h("div", "paper-rows", ...topRows),
    );
  }
  children.push(footer);

  els.printPaper.replaceChildren(...children);
  els.printPaperWrap.hidden = false;
  els.printStatus.hidden = true;
  els.printPaper.classList.remove("print-anim");
  void els.printPaper.offsetWidth;
  els.printPaper.classList.add("print-anim");
}

async function loadPeriodPrint() {
  const period = state.overviewPeriod;
  const periodText = overviewPeriodText(period);
  const seq = ++printRequestSeq;
  clearTimeout(printLedTimer);
  els.printPaperWrap.hidden = true;
  els.printPaper.replaceChildren();
  els.printPaper.classList.remove("print-anim");
  els.printStatus.hidden = false;
  els.printStatus.textContent = `正在读取${periodText}用量…`;
  els.printer?.classList.add("is-printing");
  try {
    const response = await fetch(`/api/usage?period=${encodeURIComponent(period)}`, {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || typeof body !== "object" || !body.overview || !Array.isArray(body.providers)) {
      throw new Error("用量服务返回格式异常");
    }
    if (seq !== printRequestSeq || !state.printModalOpen) return;
    renderPrintPaper(body, period);
    printLedTimer = setTimeout(() => {
      if (seq === printRequestSeq) els.printer?.classList.remove("is-printing");
    }, 1000);
  } catch (err) {
    if (seq !== printRequestSeq || !state.printModalOpen) return;
    els.printer?.classList.remove("is-printing");
    els.printStatus.hidden = false;
    els.printStatus.textContent = `打印失败：${String(err?.message || err)}`;
  }
}

const PRINT_LIST_LIMIT = 6;

function render() {
  renderToolbarState();
  renderUpdated();
  renderStats();
  renderNotice();
  renderContent();
  renderDashboard();
}

async function load(live) {
  if (state.loading) return;
  state.loading = true;
  state.live = Boolean(live);
  render();
  try {
    const query = new URLSearchParams();
    if (live) query.set("live", "1");
    const qs = query.toString();
    const response = await fetch(`/api/balances${qs ? `?${qs}` : ""}`, {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    // 页面口令随插件宿主每次启动重新生成：若宿主或页面服务刚重启过，
    // 旧页面里的口令会失效（401）。自动带标记重新加载一次，拿到新口令后再请求。
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || !Array.isArray(body.accounts)) {
      throw new Error("余额服务返回格式异常");
    }
    state.data = body;
    state.error = "";
    // 成功后去掉重载标记，避免以后再次遇到口令轮换时被误判为循环重载。
    try {
      const clean = new URL(location.href);
      if (clean.searchParams.has("auth_retry")) {
        clean.searchParams.delete("auth_retry");
        history.replaceState(null, "", clean.pathname + clean.search + clean.hash);
      }
    } catch {
      // 沙箱不透明源下 History API 可能不可用，不影响功能。
    }
  } catch (err) {
    const message = String(err?.message || err);
    state.error = state.data ? `刷新失败：${message}（下面显示的是上一次的数据）` : `读取余额失败：${message}`;
  } finally {
    state.loading = false;
    render();
  }
}

async function loadRequests() {
  if (state.requestsLoading) return;
  state.requestsLoading = true;
  renderRequests();
  try {
    const response = await fetch("/api/requests?limit=10", {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || !Array.isArray(body.rows)) {
      throw new Error("请求记录服务返回格式异常");
    }
    state.requests = body;
    state.requestsError = "";
  } catch (err) {
    state.requestsError = String(err?.message || err);
  } finally {
    state.requestsLoading = false;
    renderRequests();
  }
}

async function loadBaseUsage() {
  if (state.usageLoading) return;
  state.usageLoading = true;
  renderUsageOverview();
  renderUsageRanking();
  renderModels();
  try {
    const response = await fetch("/api/usage?period=30d", {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || typeof body !== "object" || !body.overview || !Array.isArray(body.providers)) {
      throw new Error("用量服务返回格式异常");
    }
    state.usage = body;
    state.usageError = "";
  } catch (err) {
    state.usageError = String(err?.message || err);
  } finally {
    state.usageLoading = false;
    renderUsageOverview();
    renderUsageRanking();
    renderModels();
  }
}

function loadUsage() {
  loadBaseUsage();
  if (state.overviewPeriod !== "30d") loadOverviewUsage();
}

async function loadOverviewUsage() {
  const period = state.overviewPeriod;
  if (period === "30d") {
    renderUsageOverview();
    return;
  }
  if (state.overviewLoading) return;
  const seq = ++overviewUsageSeq;
  state.overviewLoading = true;
  state.overviewError = "";
  renderUsageOverview();
  try {
    const response = await fetch(`/api/usage?period=${encodeURIComponent(period)}`, {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    if (seq !== overviewUsageSeq || state.overviewPeriod !== period) return;
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (seq !== overviewUsageSeq || state.overviewPeriod !== period) return;
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || typeof body !== "object" || !body.overview || !Array.isArray(body.providers)) {
      throw new Error("用量服务返回格式异常");
    }
    state.overviewUsage = body;
    state.overviewError = "";
  } catch (err) {
    if (seq !== overviewUsageSeq || state.overviewPeriod !== period) return;
    state.overviewError = String(err?.message || err);
  } finally {
    if (seq === overviewUsageSeq && state.overviewPeriod === period) {
      state.overviewLoading = false;
      renderUsageOverview();
    }
  }
}

async function loadQuotaHistory() {
  if (state.quotaHistoryLoading) return;
  state.quotaHistoryLoading = true;
  renderQuotaTrend();
  try {
    const response = await fetch("/api/usage-history?days=7", {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || typeof body !== "object" || !Array.isArray(body.entries)) {
      throw new Error("额度历史服务返回格式异常");
    }
    state.quotaHistory = body;
    state.quotaHistoryError = "";
  } catch (err) {
    state.quotaHistoryError = String(err?.message || err);
  } finally {
    state.quotaHistoryLoading = false;
    renderQuotaTrend();
  }
}

async function loadSkills() {
  if (state.skillsLoading) return;
  state.skillsLoading = true;
  renderSkills();
  try {
    const response = await fetch("/api/skills", {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || typeof body !== "object" || !Array.isArray(body.skills)) {
      throw new Error("Skill 服务返回格式异常");
    }
    state.skills = body;
    state.skillsError = "";
  } catch (err) {
    state.skillsError = String(err?.message || err);
  } finally {
    state.skillsLoading = false;
    renderSkills();
  }
}

async function loadMcp() {
  if (state.mcpLoading) return;
  state.mcpLoading = true;
  renderMcp();
  try {
    const response = await fetch("/api/mcp", {
      method: "GET",
      headers: { "x-plugin-key": PAGE_KEY, accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (response.status === 401) {
      const retryUrl = new URL(location.href);
      const alreadyRetried = retryUrl.searchParams.get("auth_retry") === "1";
      if (!alreadyRetried || Date.now() - PAGE_LOADED_AT > 5000) {
        retryUrl.searchParams.set("auth_retry", "1");
        location.replace(retryUrl.href);
        return;
      }
    }
    if (!response.ok) {
      throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
    }
    if (!body || typeof body !== "object" || !Array.isArray(body.servers)) {
      throw new Error("MCP 服务返回格式异常");
    }
    state.mcp = body;
    state.mcpError = "";
  } catch (err) {
    state.mcpError = String(err?.message || err);
  } finally {
    state.mcpLoading = false;
    renderMcp();
  }
}

els.refresh.addEventListener("click", () => {
  load(false);
  loadRequests();
  loadUsage();
  loadQuotaHistory();
  loadSkills();
  loadMcp();
});
els.live.addEventListener("click", () => {
  load(true);
  loadRequests();
  loadUsage();
  loadQuotaHistory();
  loadSkills();
  loadMcp();
});
els.feedback?.addEventListener("click", async (event) => {
  // 桌面 magpie 的页面在沙箱 iframe 里，target="_blank" 不会打开系统浏览器；
  // 本机页面改由本地服务调起默认浏览器，浏览器 / magpie web 下保留原生链接。
  const host = String(location.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  const local =
    !host || host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host);
  if (!local) return;
  event.preventDefault();
  const url = els.feedback.href;
  try {
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: { "x-plugin-key": PAGE_KEY },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch {
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (!opened && els.notice) {
      els.notice.hidden = false;
      els.notice.replaceChildren(
        h("span", "", "未能自动打开浏览器，请手动访问："),
        h("span", "", url),
      );
    }
  }
});
els.search.addEventListener("input", () => {
  state.query = els.search.value;
  renderContent();
});
els.provider.addEventListener("change", () => {
  state.provider = els.provider.value;
  savePrefs();
  renderContent();
});
els.sort.addEventListener("change", () => {
  state.sort = els.sort.value;
  state.sortDir = state.sort === "reset" ? "asc" : "desc";
  savePrefs();
  updateSortDirButton();
  renderContent();
});
els.sortDir.addEventListener("click", () => {
  state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
  savePrefs();
  updateSortDirButton();
  renderContent();
});
els.enabledOnly.addEventListener("change", () => {
  state.enabledOnly = els.enabledOnly.checked;
  renderContent();
});
els.maskAccounts?.addEventListener("change", () => {
  state.maskAccounts = els.maskAccounts.checked;
  savePrefs();
  renderContent();
  renderDashboard();
});
els.dashboardTabs?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (!button || !els.dashboardTabs.contains(button)) return;
  state.activeTab = button.dataset.tab;
  updateDashboardTabs();
});
els.capabilityRefresh?.addEventListener("click", () => {
  if (state.skillsLoading || state.mcpLoading) return;
  loadSkills();
  loadMcp();
});

els.capabilityTabs?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-capability-tab]");
  if (!button || !els.capabilityTabs.contains(button)) return;
  state.activeCapabilityTab = button.dataset.capabilityTab;
  updateCapabilityTabs();
});
els.printCard?.addEventListener("click", openPrintModal);
els.printClose?.addEventListener("click", closePrintModal);
els.printModal?.addEventListener("click", (event) => {
  if (event.target.closest("[data-print-close]")) closePrintModal();
});
els.usagePeriod?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-usage-period]");
  if (!button || !els.usagePeriod.contains(button)) return;
  setOverviewPeriod(button.dataset.usagePeriod);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && skillDetailModal) {
    closeSkillDetailModal();
    return;
  }
  if (event.key === "Escape" && !els.printModal?.hidden) closePrintModal();
});

const localPrefs = readLocalPrefs();
if (localPrefs) applyPrefsState(localPrefs);
updateSortDirButton();
render();

(async () => {
  const serverPrefs = await fetchServerPrefs();
  if (serverPrefs) {
    applyPrefsState(serverPrefs);
    writeLocalPrefs(currentPrefs());
    updateSortDirButton();
    render();
  }
  load(false);
  loadRequests();
  loadUsage();
  loadQuotaHistory();
  loadSkills();
  loadMcp();
})();

// 页面可见时每分钟静默刷新一次缓存数据。
setInterval(() => {
  if (!document.hidden && !state.loading) load(false);
  if (!document.hidden && !state.requestsLoading) loadRequests();
  if (!document.hidden && !state.usageLoading) loadUsage();
  if (!document.hidden && !state.quotaHistoryLoading) loadQuotaHistory();
  if (!document.hidden && !state.skillsLoading) loadSkills();
  if (!document.hidden && !state.mcpLoading) loadMcp();
}, 60_000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.data) {
    const fetched = new Date(state.data.fetchedAt).getTime();
    if (!Number.isFinite(fetched) || Date.now() - fetched > 60_000) load(false);
  }
  if (!document.hidden && !state.requestsLoading) loadRequests();
  if (!document.hidden && !state.usageLoading) loadUsage();
  if (!document.hidden && !state.quotaHistoryLoading) loadQuotaHistory();
  if (!document.hidden && !state.skillsLoading) loadSkills();
  if (!document.hidden && !state.mcpLoading) loadMcp();
});