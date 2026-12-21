const STATUS_LABELS = {
  ok: "正常",
  disabled: "已停用",
  no_usage: "无额度数据",
  error: "读取失败",
};

export function statusLabel(status) {
  return STATUS_LABELS[status] ?? status;
}

function formatPercent(value) {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/** 把单个额度窗口压缩成一行短文本。 */
export function formatWindow(window = {}) {
  const name = window.name ?? window.model ?? window.family ?? "额度";
  const unit = window.unit ? ` ${window.unit}` : "";

  if (window.balance !== undefined && window.balance !== null && window.used === undefined) {
    const amount = window.balanceText ?? window.balance;
    return `${name} 剩 ${amount}${unit}`;
  }
  if (typeof window.used === "number") {
    const used = `${formatPercent(window.used)}%`;
    const remaining =
      typeof window.remaining === "number" ? `（剩 ${formatPercent(window.remaining)}%）` : "";
    const extra = window.display && !window.amount ? ` ${window.display}` : "";
    return `${name} 已用 ${used}${remaining}${extra}`;
  }
  if (window.display) return `${name} ${window.display}`;
  if (window.text) return `${name} ${window.text}`;
  return `${name} -`;
}

export function formatWindows(windows = []) {
  if (!Array.isArray(windows) || windows.length === 0) return "-";
  return windows.map(formatWindow).join("；");
}

export function formatSummaryLine(result) {
  const s = result.summary;
  const mode = result.source?.live ? "实时刷新" : "缓存";
  return (
    `共 ${s.total} 个账号 · ${s.providers} 个供应商 · ` +
    `正常 ${s.ok} · 已停用 ${s.disabled} · 无额度 ${s.no_usage} · 失败 ${s.error} · ` +
    `含余额 ${s.withBalance}（${result.source?.baseUrl ?? ""}，${mode}）`
  );
}

function charWidth(codePoint) {
  if (codePoint === 0) return 0;
  if (codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
  // 常见全角 / CJK / 表情符号按 2 列计算
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

export function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) width += charWidth(ch.codePointAt(0));
  return width;
}

function padDisplay(text, width) {
  const value = String(text ?? "");
  const diff = width - displayWidth(value);
  return diff > 0 ? value + " ".repeat(diff) : value;
}

function truncateDisplay(text, maxWidth) {
  const value = String(text ?? "");
  if (displayWidth(value) <= maxWidth) return value;
  let out = "";
  let width = 0;
  for (const ch of value) {
    const w = charWidth(ch.codePointAt(0));
    if (width + w > maxWidth - 1) break;
    out += ch;
    width += w;
  }
  return `${out}…`;
}

function shortTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 输出终端对齐表格。 */
export function formatTable(result) {
  const lines = [formatSummaryLine(result), ""];
  if (!result.accounts || result.accounts.length === 0) {
    lines.push("没有找到已登录的账号。");
    return lines.join("\n");
  }

  const headers = ["供应商", "账号", "状态", "套餐", "余额", "额度窗口", "更新时间"];
  const rows = result.accounts.map((account) => [
    account.providerName || account.provider,
    account.label || account.user || account.pin || "-",
    statusLabel(account.status),
    account.plan || "-",
    account.balance ?? "-",
    account.error ? `错误：${account.error}` : formatWindows(account.windows),
    shortTime(account.readAt),
  ]);

  const widths = headers.map((header, col) =>
    Math.min(
      col === 5 ? 60 : 28,
      Math.max(displayWidth(header), ...rows.map((row) => displayWidth(row[col]))),
    ),
  );

  const renderRow = (row) =>
    row
      .map((cell, col) => padDisplay(truncateDisplay(cell, widths[col]), widths[col]))
      .join("  ")
      .trimEnd();

  lines.push(renderRow(headers));
  lines.push(widths.map((width) => "-".repeat(width)).join("  "));
  for (const row of rows) lines.push(renderRow(row));
  return lines.join("\n");
}