// 带路页：把 magpie 沙箱 iframe 导航到插件的本地余额服务。
// 页面 CSP 是 connect-src 'none'，不能先 fetch 探测，只能直接跳转；
// 桌面应用使用 http://127.0.0.1:<port>/，magpie web 下使用 magpie.service 提供的反代地址。
(async () => {
  const DEFAULT_PORT = 3478;
  const BRIDGE_TIMEOUT_MS = 1800;

  const words = {
    zh: {
      title: "KEEP-看板",
      connecting: "正在连接本地余额服务…",
      ready: "已连接，正在打开…",
      stopped: (port) => `本地余额服务没有在运行（127.0.0.1:${port}），请确认插件已启用并重启 magpie。`,
      remote: (port) => `服务只监听运行 magpie 的本机 127.0.0.1:${port}，请在本机打开或做端口转发。`,
      retry: "重试",
    },
    en: {
      title: "KEEP-看板",
      connecting: "Connecting to the local balance service...",
      ready: "Connected, opening...",
      stopped: (port) => `The local balance service is not running (127.0.0.1:${port}).`,
      remote: (port) => `The service listens on 127.0.0.1:${port} on the machine running magpie.`,
      retry: "Retry",
    },
  };

  function withTimeout(promise, ms, fallback) {
    if (!promise || typeof promise.then !== "function") return Promise.resolve(promise);
    let timer = null;
    return Promise.race([
      Promise.resolve(promise).finally(() => {
        if (timer !== null) clearTimeout(timer);
      }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  }

  let port = DEFAULT_PORT;
  let lang = String(navigator.language || "zh").toLowerCase().startsWith("zh") ? "zh" : "en";
  let theme = "";
  let tokens = null;
  let service = "";

  // 先读 URL 上带过来的语言，没带再看桥接。
  const incoming = new URLSearchParams(location.search);
  const incomingLang = String(incoming.get("lang") || "").toLowerCase();
  if (incomingLang) lang = incomingLang.startsWith("zh") ? "zh" : "en";

  const applyWords = () => {
    const w = words[lang] || words.zh;
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.title = w.title;
    const title = document.getElementById("title");
    const said = document.getElementById("said");
    const retry = document.getElementById("retry");
    if (title) title.textContent = w.title;
    if (said) said.textContent = w.connecting;
    if (retry) retry.textContent = w.retry;
    return w;
  };
  applyWords();

  try {
    const current = await withTimeout(window.magpie?.ready, BRIDGE_TIMEOUT_MS, null);
    if (current) {
      if (typeof current.lang === "string" && current.lang) {
        lang = current.lang.toLowerCase().startsWith("zh") ? "zh" : "en";
      }
      if (typeof current.dark === "boolean") theme = current.dark ? "dark" : "light";
      if (current.tokens && typeof current.tokens === "object") tokens = current.tokens;
    }
  } catch {
    // 没有桥接时按本机页面处理。
  }

  try {
    const options = await withTimeout(window.magpie?.options?.get?.(), BRIDGE_TIMEOUT_MS, null);
    const value = Number(options?.port);
    if (Number.isInteger(value) && value > 0 && value < 65536) port = value;
  } catch {
    // 使用默认端口。
  }

  try {
    const value = window.magpie?.service;
    if (typeof value === "string" && value.trim()) {
      const resolved = new URL(value.trim(), location.href);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        service = resolved.href;
      }
    }
  } catch {
    // 桌面窗口直接跳 127.0.0.1。
  }

  const w = applyWords();
  const said = document.getElementById("said");
  const retry = document.getElementById("retry");
  if (retry) {
    retry.hidden = false;
    retry.addEventListener("click", () => location.reload());
  }

  const query = new URLSearchParams();
  query.set("lang", lang);
  if (theme) query.set("theme", theme);
  query.set("_", String(Date.now()));
  if (tokens) {
    try {
      const slim = {};
      for (const [key, value] of Object.entries(tokens)) {
        const text = String(value ?? "").trim();
        if (text) slim[key] = text;
      }
      if (Object.keys(slim).length) {
        query.set("tokens", btoa(unescape(encodeURIComponent(JSON.stringify(slim)))));
      }
    } catch {
      // 主题色带不过去就用页面默认值。
    }
  }

  if (service) {
    said.textContent = w.ready;
    const target = new URL(service, location.href);
    if (!target.pathname.endsWith("/")) target.pathname += "/";
    for (const [k, v] of query) target.searchParams.set(k, v);
    location.replace(target.href);
    return;
  }

  const host = String(location.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  const local =
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    /^127\./.test(host);
  if (!local) {
    said.textContent = w.remote(port);
    if (retry) retry.hidden = true;
    return;
  }

  const target = new URL(`http://127.0.0.1:${port}/`);
  for (const [k, v] of query) target.searchParams.set(k, v);

  setTimeout(() => {
    if (said) said.textContent = w.stopped(port);
  }, 4500);
  location.replace(target.href);
})();