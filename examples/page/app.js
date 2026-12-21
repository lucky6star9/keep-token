// 页面运行在沙盒 iframe 中：禁止 fetch / WebSocket，只能通过 magpie bridge API 读取已声明权限的数据。
// 启用页面需要在 package.json 的 "magpie" 中声明：
//   "page": { "title": "用量速览", "file": "examples/page/index.html" },
//   "permissions": ["usage:summary", "providers:list"]
await magpie.ready;

const summaryEl = document.getElementById("summary");
const providersEl = document.getElementById("providers");

try {
  const s = await magpie.read("usage:summary", { period: "today" });
  const calls = s?.calls ?? 0;
  const errors = s?.errors ?? 0;
  const tokens = s?.tokens ?? 0;
  const cost = s?.cost ?? 0;
  summaryEl.textContent = `今日调用 ${calls} 次 · 错误 ${errors} 次 · token ${tokens} · 费用 ${cost}`;
} catch (error) {
  summaryEl.textContent = `读取用量失败：${error?.message ?? error}`;
}

try {
  const providers = await magpie.read("providers:list");
  providersEl.textContent = `供应商：${(providers ?? []).map((p) => p.name ?? p.id).join("、") || "无"}`;
} catch (error) {
  providersEl.textContent = `读取供应商失败：${error?.message ?? error}`;
}