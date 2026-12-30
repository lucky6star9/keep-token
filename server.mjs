// 插件页面本地服务：给 magpie 窗口里的「KEEP-看板」页面提供静态页面和本地 API。
//
// 页面运行在沙箱 iframe（CSP connect-src 'none'）里，不能直接 fetch 外部地址；
// 因此由 magpie 托管的带路页 page/index.html 跳转到本服务（桌面用 127.0.0.1:port，
// magpie web 下用 magpie.service 反代地址），再由本服务托管真正的前端。
// 服务只监听 127.0.0.1，所有 /api/*（除 /api/ping）都要求页面启动时注入的一次性随机口令。

import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getMagpieConfigDir } from "./src/balance/config.js";
import { getBalances } from "./src/balance/service.js";
import { getRecentRequests } from "./src/balance/recent-requests.js";
import { getSkillsSnapshot, updateSkillNote } from "./src/balance/skills.js";
import { getMcpSnapshot, updateMcpNote } from "./src/balance/mcp.js";
import { getUsageSnapshot, getQuotaHistorySnapshot } from "./src/balance/usage.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const UI_ROOT = path.join(ROOT, "ui");
const SERVICE_ID = "keep-token-magpie-balance";
const DEFAULT_PORT = 3478;
const DEFAULT_RETRY_MS = 8000;
const FEEDBACK_TITLE = "「功能反馈」";
const FEEDBACK_BODY = [
  "### 功能反馈",
  "",
  "**标题填写规范**",
  "标题请写成「功能反馈：具体需求」，例如：`功能反馈：用量排行支持导出 CSV`；不要只保留「功能反馈」，也不要只写「建议」「优化」这类笼统字样。",
  "",
  "**想解决什么问题 / 希望新增或改进什么功能**",
  "<!-- 例如：希望看板支持导出 CSV，方便做月度汇总 -->",
  "",
  "**使用场景**",
  "<!-- 例如：每月月底需要把各账号的用量和费用整理成表格汇报 -->",
  "",
  "**期望效果**",
  "<!-- 例如：在「用量排行」右上角加「导出」按钮 -->",
  "",
  "**补充信息**",
  "<!-- 可附上截图、配置或相关链接 -->",
  "",
].join("\n");
export const FEEDBACK_URL =
  "https://github.com/lucky6star9/keep-token/issues/new" +
  `?title=${encodeURIComponent(FEEDBACK_TITLE)}` +
  `&body=${encodeURIComponent(FEEDBACK_BODY)}`;

// 用系统默认浏览器打开外部链接。插件的页面运行在 magpie 的沙箱 iframe 里，
// target="_blank" / window.open 在桌面 WebView 中不会弹出窗口，所以由本机服务代开。
function openInBrowser(url) {
  const opts = { stdio: "ignore", detached: true, windowsHide: true };
  let child;
  if (process.platform === "win32") {
    child = spawn("cmd.exe", ["/d", "/c", "start", '""', `"${url}"`], {
      ...opts,
      windowsVerbatimArguments: true,
    });
  } else if (process.platform === "darwin") {
    child = spawn("open", [url], opts);
  } else {
    child = spawn("xdg-open", [url], opts);
  }
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
// 在系统文件管理器里打开本地目录（Skill 来源目录）。
function openLocalFolder(dir) {
  const opts = { stdio: "ignore", detached: true, windowsHide: true };
  let child;
  if (process.platform === "win32") {
    child = spawn("explorer.exe", [String(dir)], opts);
  } else if (process.platform === "darwin") {
    child = spawn("open", [String(dir)], opts);
  } else {
    child = spawn("xdg-open", [String(dir)], opts);
  }
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function safeRefPart(ref) {
  const raw = String(ref || "").trim();
  if (!raw) return "HEAD";
  const segments = raw.split("/").filter(Boolean);
  if (!segments.length || segments.some((seg) => seg === "." || seg === ".." || /[\s\\?#\u0000-\u001f]/.test(seg))) return "HEAD";
  return segments.map((seg) => encodeURIComponent(seg)).join("/");
}

function encodeSubPath(value) {
  const segments = String(value || "")
    .split("/")
    .filter(Boolean);
  if (segments.some((seg) => seg === "." || seg === ".." || /[\s\\?#]/.test(seg))) return null;
  return segments.map((seg) => encodeURIComponent(seg)).join("/");
}

function buildGithubSkillUrl(source) {
  const repo = String(source?.repo || "").trim();
  if (!/^[A-Za-z0-9-_.]+\/[A-Za-z0-9-_.]+$/.test(repo)) return "";
  const pathPart = encodeSubPath(source?.path);
  if (pathPart === null) return "";
  const ref = safeRefPart(source?.ref);
  if (pathPart) return `https://github.com/${repo}/tree/${ref}/${pathPart}`;
  return ref === "HEAD" ? `https://github.com/${repo}` : `https://github.com/${repo}/tree/${ref}`;
}

function buildGitSkillUrl(source) {
  const rawRepo = String(source?.repo || "").trim();
  let base = "";
  const scp = rawRepo.match(/^([A-Za-z0-9_.-]+)@([A-Za-z0-9.-]+):(.+)$/);
  if (scp) {
    const sub = encodeSubPath(scp[3].replace(/\.git$/i, ""));
    if (!sub) return "";
    base = `https://${scp[2]}/${sub}`;
  } else {
    try {
      const url = new URL(rawRepo);
      if (url.protocol === "ssh:") {
        base = `https://${url.host}${url.pathname}`.replace(/\/+$/, "").replace(/\.git$/i, "");
      } else {
        if (url.protocol !== "http:" && url.protocol !== "https:") return "";
        url.username = "";
        url.password = "";
        url.search = "";
        url.hash = "";
        base = url.toString().replace(/\/+$/, "").replace(/\.git$/i, "");
      }
    } catch {
      return "";
    }
  }
  if (new URL(base).hostname.toLowerCase() === "github.com") {
    const pathPart = encodeSubPath(source?.path);
    if (pathPart === null) return "";
    const ref = safeRefPart(source?.ref);
    return pathPart ? `${base}/tree/${ref}/${pathPart}` : ref === "HEAD" ? base : `${base}/tree/${ref}`;
  }
  return base;
}
const PKG = (() => {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  } catch {
    return {};
  }
})();
const VERSION = PKG.version || "0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

const STATIC_FILES = {
  "/app.js": path.join(UI_ROOT, "app.js"),
  "/style.css": path.join(UI_ROOT, "style.css"),
  "/icon.png": path.join(ROOT, "page", "icon.png"),
};

function computeBuildId() {
  const hash = createHash("sha256");
  hash.update(VERSION);
  for (const rel of [
    "server.mjs",
    "src/balance/client.js",
    "src/balance/usage.js",
    "src/balance/recent-requests.js",
    "page/icon.png",
    "ui/index.html",
    "ui/app.js",
    "ui/style.css",
  ]) {
    try {
      hash.update(readFileSync(path.join(ROOT, rel)));
    } catch {
      // 缺文件不影响启动
    }
  }
  return hash.digest("hex").slice(0, 12);
}
const BUILD_ID = computeBuildId();

function normalizePort(value) {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : undefined;
}

function loopbackPeer(socket) {
  const ra = String(socket?.remoteAddress || "");
  return ra === "::1" || ra.startsWith("127.") || ra.startsWith("::ffff:127.");
}

function safeKeyEqual(got, want) {
  const a = Buffer.from(String(got || ""), "utf8");
  const b = Buffer.from(String(want || ""), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 启动页面服务。
 *
 * @param {object} [options]
 * @param {number} [options.port] 监听端口；0 表示随机端口（测试用）
 * @param {string} [options.configDir] magpie 配置目录（由插件宿主 input.directory 传入）
 * @param {string} [options.baseUrl] 覆盖 magpie 网关地址
 * @param {Function} [options.fetchImpl] 测试注入的 fetch
 * @param {Function} [options.openBrowser] 测试注入的外部链接打开函数
 * @param {Function} [options.openFolder] 测试注入的本地目录打开函数
 * @param {number} [options.retryMs] 端口被占用时的重试窗口
 */
export async function startServer({
  port,
  configDir,
  baseUrl,
  fetchImpl,
  openBrowser = openInBrowser,
  openFolder = openLocalFolder,
  retryMs = DEFAULT_RETRY_MS,
} = {}) {
  const envPort = normalizePort(
    process.env.MAGPIE_KEEP_TOKEN_MAGPIE_PORT ?? process.env.MAGPIE_KEEP_TOKEN_REMIND_PORT,
  );
  const target = normalizePort(port) ?? envPort ?? DEFAULT_PORT;
  const pageKey = randomBytes(24).toString("base64url");
  const prefsDir = configDir ?? getMagpieConfigDir();
  const prefsFile = path.join(prefsDir, "keep-token-magpie-prefs.json");
  const legacyPrefsFile = path.join(prefsDir, "keep-token-remind-prefs.json");
  let prefsQueue = Promise.resolve();

  const normalizePrefs = (raw) => {
    const data = raw && typeof raw === "object" ? raw : {};
    const sort = ["default", "reset", "points"].includes(data.sort) ? data.sort : "default";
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
  };

  const readPrefs = async () => {
    for (const file of [prefsFile, legacyPrefsFile]) {
      try {
        const raw = await readFile(file, "utf8");
        return normalizePrefs(JSON.parse(raw));
      } catch {
        // 文件不存在或损坏时继续尝试下一个
      }
    }
    return null;
  };

  const writePrefs = (raw) => {
    const next = normalizePrefs(raw);
    prefsQueue = prefsQueue
      .catch(() => {})
      .then(async () => {
        await mkdir(path.dirname(prefsFile), { recursive: true });
        const tmp = `${prefsFile}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
        await rename(tmp, prefsFile);
      })
      .then(() => next);
    return prefsQueue;
  };

  const readJsonBody = (req, limit = 4096) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > limit) {
          const err = new Error("request body too large");
          err.status = 413;
          reject(err);
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          const text = Buffer.concat(chunks).toString("utf8").trim();
          resolve(text ? JSON.parse(text) : {});
        } catch {
          const err = new Error("invalid json body");
          err.status = 400;
          reject(err);
        }
      });
      req.on("error", reject);
    });

  let actualPort = target || 0;
  let closed = false;
  let takeoverTimer = null;
  let reused = false;

  const ownOrigins = () => {
    const p = actualPort;
    return new Set([`http://127.0.0.1:${p}`, `http://localhost:${p}`]);
  };

  const hostAllowed = (req) => {
    const host = String(req.headers.host || "").trim().toLowerCase();
    if (!host || /[@/\\\s]/.test(host)) return false;
    const p = actualPort;
    const allowed = new Set([`127.0.0.1:${p}`, `localhost:${p}`]);
    if (p === 80) {
      allowed.add("127.0.0.1");
      allowed.add("localhost");
    }
    return allowed.has(host);
  };

  const originAllowed = (req) => {
    const origin = req.headers.origin;
    if (origin === undefined || origin === "null") return true;
    return ownOrigins().has(String(origin));
  };

  const corsHeaders = (req) => {
    const origin = req.headers.origin;
    const headers = { vary: "Origin" };
    if (origin === "null") headers["access-control-allow-origin"] = "null";
    else if (origin && ownOrigins().has(String(origin))) {
      headers["access-control-allow-origin"] = String(origin);
    }
    return headers;
  };

  const send = (req, res, status, body, type = "application/json; charset=utf-8", withCors = true) => {
    const data =
      typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
    res.writeHead(status, {
      "content-type": type,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(withCors ? corsHeaders(req) : {}),
    });
    res.end(data);
  };

  const keyOK = (req) => {
    const headerKey = req.headers["x-plugin-key"] || req.headers["x-magpie-key"] || "";
    const auth = String(req.headers.authorization || "");
    const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    return safeKeyEqual(headerKey, pageKey) || safeKeyEqual(bearer, pageKey);
  };

  const buildCsp = () => {
    const p = actualPort;
    const loop =
      p > 0 ? `http://127.0.0.1:${p} http://localhost:${p}` : "http://127.0.0.1:* http://localhost:*";
    return [
      "default-src 'self'",
      `script-src 'self' ${loop}`,
      `style-src 'self' 'unsafe-inline' ${loop}`,
      `img-src 'self' data: https: ${loop}`,
      `connect-src 'self' ${loop}`,
      `font-src 'self' data: ${loop}`,
      "object-src 'none'",
      "base-uri 'none'",
    ].join("; ");
  };

  const server = createServer(async (req, res) => {
    try {
      if (!loopbackPeer(req.socket)) {
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        res.end("only connections from this computer are served");
        return;
      }
      if (!hostAllowed(req)) {
        res.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
        res.end("misdirected request: only loopback hosts are served");
        return;
      }

      const url = new URL(req.url || "/", `http://${req.headers.host}`);
      const pathname = url.pathname;

      if (pathname === "/api/ping") {
        return send(req, res, 200, {
          ok: true,
          service: SERVICE_ID,
          version: VERSION,
          build: BUILD_ID,
          port: actualPort,
        });
      }

      if (pathname.startsWith("/api/")) {
        if (req.method === "OPTIONS") {
          if (!originAllowed(req)) {
            res.writeHead(403);
            res.end();
            return;
          }
          res.writeHead(204, {
            ...corsHeaders(req),
            "access-control-allow-methods": "GET, POST, OPTIONS",
            "access-control-allow-headers": "x-plugin-key, x-magpie-key, content-type, authorization",
            "access-control-max-age": "86400",
          });
          res.end();
          return;
        }
        if (!originAllowed(req)) {
          return send(req, res, 403, { error: "cross-origin reads are not allowed" });
        }
        if (!keyOK(req)) {
          return send(req, res, 401, { error: "unauthorized: 缺少或无效的页面口令" });
        }
        if (pathname === "/api/prefs") {
          if (req.method === "GET") {
            return send(req, res, 200, { prefs: await readPrefs() });
          }
          if (req.method === "POST") {
            try {
              const body = await readJsonBody(req);
              const saved = await writePrefs(body);
              return send(req, res, 200, { ok: true, prefs: saved });
            } catch (err) {
              return send(req, res, err?.status || 500, {
                error: String(err?.message || err),
              });
            }
          }
          return send(req, res, 405, { error: "method not allowed" });
        }
        if (pathname === "/api/feedback") {
          if (req.method !== "POST") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          try {
            await openBrowser(FEEDBACK_URL);
            return send(req, res, 200, { ok: true, url: FEEDBACK_URL });
          } catch (err) {
            return send(req, res, 500, {
              error: `无法打开系统浏览器：${String(err?.message || err)}`,
            });
          }
        }
        if (pathname === "/api/usage") {
          if (req.method !== "GET") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          const rawPeriod = url.searchParams.get("period") || "30d";
          const period = ["today", "24h", "7d", "30d"].includes(rawPeriod) ? rawPeriod : "30d";
          try {
            const result = await getUsageSnapshot({
              baseUrl,
              period,
              configDir,
              fetchImpl,
            });
            return send(req, res, 200, result);
          } catch (err) {
            const status =
              err?.code === "MAGPIE_UNREACHABLE" || err?.code === "MAGPIE_TIMEOUT"
                ? 502
                : err?.code === "MAGPIE_UNAUTHORIZED"
                  ? 403
                  : 500;
            return send(req, res, status, {
              error: String(err?.message || err),
              code: err?.code || "USAGE_QUERY_FAILED",
            });
          }
        }
        if (pathname === "/api/usage-history") {
          if (req.method !== "GET") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          const rawDays = Number(url.searchParams.get("days"));
          const days = Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= 90 ? rawDays : 7;
          try {
            const result = await getQuotaHistorySnapshot({
              baseUrl,
              days,
              configDir,
              fetchImpl,
            });
            return send(req, res, 200, result);
          } catch (err) {
            const status =
              err?.code === "MAGPIE_UNREACHABLE" || err?.code === "MAGPIE_TIMEOUT"
                ? 502
                : err?.code === "MAGPIE_UNAUTHORIZED"
                  ? 403
                  : 500;
            return send(req, res, status, {
              error: String(err?.message || err),
              code: err?.code || "USAGE_HISTORY_QUERY_FAILED",
            });
          }
        }
        if (pathname === "/api/requests") {
          if (req.method !== "GET") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          const rawLimit = Number(url.searchParams.get("limit"));
          const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 10;
          try {
            const result = await getRecentRequests({
              baseUrl,
              limit,
              configDir,
              fetchImpl,
            });
            return send(req, res, 200, result);
          } catch (err) {
            const status =
              err?.code === "MAGPIE_UNREACHABLE" || err?.code === "MAGPIE_TIMEOUT"
                ? 502
                : err?.code === "MAGPIE_UNAUTHORIZED"
                  ? 403
                  : 500;
            return send(req, res, status, {
              error: String(err?.message || err),
              code: err?.code || "REQUEST_QUERY_FAILED",
            });
          }
        }
        if (pathname === "/api/skills") {
          if (req.method !== "GET") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          try {
            const result = await getSkillsSnapshot({ configDir });
            return send(req, res, 200, result);
          } catch (err) {
            return send(req, res, 500, {
              error: String(err?.message || err),
              code: "SKILLS_QUERY_FAILED",
            });
          }
        }
        if (pathname === "/api/mcp") {
          if (req.method !== "GET") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          try {
            const result = await getMcpSnapshot({ configDir });
            return send(req, res, 200, result);
          } catch (err) {
            return send(req, res, 500, {
              error: String(err?.message || err),
              code: "MCP_QUERY_FAILED",
            });
          }
        }
        if (pathname === "/api/skills/note") {
          if (req.method !== "POST") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          try {
            const body = await readJsonBody(req);
            const saved = await updateSkillNote({
              name: body?.name,
              note: body?.note,
              configDir,
            });
            return send(req, res, 200, { ok: true, ...saved });
          } catch (err) {
            return send(req, res, err?.status || 500, {
              error: String(err?.message || err),
              code: "SKILL_NOTE_SAVE_FAILED",
            });
          }
        }
        if (pathname === "/api/skills/open") {
          if (req.method !== "POST") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          try {
            const body = await readJsonBody(req);
            const name = typeof body?.name === "string" ? body.name.trim() : "";
            if (!name) return send(req, res, 400, { error: "缺少 Skill 名称" });
            const snapshot = await getSkillsSnapshot({ configDir });
            const skill = snapshot.skills.find((item) => item.name === name);
            if (!skill) return send(req, res, 404, { error: `Skill「${name}」不存在` });
            const source = skill.source || {};
            if (source.kind === "github" || source.kind === "git") {
              const url = source.kind === "git" ? buildGitSkillUrl(source) : buildGithubSkillUrl(source);
              if (!url) {
                return send(req, res, 400, {
                  error: source.kind === "git" ? "这个 Skill 的 Git 地址无效" : "这个 Skill 的 GitHub 地址无效",
                });
              }
              await openBrowser(url);
              return send(req, res, 200, { ok: true, type: source.kind, target: url });
            }
            const dir = source.dir || skill.localPath;
            if (!dir) return send(req, res, 404, { error: "这个 Skill 没有本地目录" });
            try {
              await access(dir);
            } catch {
              return send(req, res, 404, { error: `本地目录不存在：${dir}` });
            }
            await openFolder(dir);
            return send(req, res, 200, { ok: true, type: "local", target: dir });
          } catch (err) {
            return send(req, res, 500, {
              error: `无法打开：${String(err?.message || err)}`,
            });
          }
        }
        if (pathname === "/api/mcp/note") {
          if (req.method !== "POST") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          try {
            const body = await readJsonBody(req);
            const saved = await updateMcpNote({
              name: body?.name,
              note: body?.note,
              configDir,
            });
            return send(req, res, 200, { ok: true, ...saved });
          } catch (err) {
            return send(req, res, err?.status || 500, {
              error: String(err?.message || err),
              code: "MCP_NOTE_SAVE_FAILED",
            });
          }
        }
        if (pathname === "/api/mcp/open") {
          if (req.method !== "POST") {
            return send(req, res, 405, { error: "method not allowed" });
          }
          try {
            const body = await readJsonBody(req);
            const name = typeof body?.name === "string" ? body.name.trim() : "";
            if (!name) return send(req, res, 400, { error: "缺少 MCP 服务器名称" });
            const snapshot = await getMcpSnapshot({ configDir });
            const server = snapshot.servers.find((item) => item.name === name);
            if (!server) return send(req, res, 404, { error: `MCP 服务器「${name}」不存在` });
            if (server.transport === "http") {
              const url = String(server.url || "");
              if (!/^https?:\/\//i.test(url)) {
                return send(req, res, 400, { error: "这个 MCP 服务器没有可打开的 HTTP 地址" });
              }
              await openBrowser(url);
              return send(req, res, 200, { ok: true, type: "http", target: url });
            }
            const command = String(server.command || "");
            if (!command || !path.isAbsolute(command)) {
              return send(req, res, 400, { error: "这个命令不是本地文件，无法打开所在目录" });
            }
            try {
              await access(command);
            } catch {
              return send(req, res, 404, { error: `命令文件不存在：${command}` });
            }
            const folder = path.dirname(command);
            await openFolder(folder);
            return send(req, res, 200, { ok: true, type: "folder", target: folder });
          } catch (err) {
            return send(req, res, 500, {
              error: `无法打开：${String(err?.message || err)}`,
            });
          }
        }
        if (pathname !== "/api/balances") {
          return send(req, res, 404, { error: "not found" });
        }
        if (req.method !== "GET") {
          return send(req, res, 405, { error: "method not allowed" });
        }

        const live = url.searchParams.get("live") === "1" || url.searchParams.get("live") === "true";
        const provider = url.searchParams.get("provider") || undefined;
        const enabledOnly =
          url.searchParams.get("enabledOnly") === "1" ||
          url.searchParams.get("enabledOnly") === "true";

        try {
          const result = await getBalances({
            baseUrl,
            live,
            provider,
            enabledOnly,
            configDir,
            fetchImpl,
          });
          return send(req, res, 200, result);
        } catch (err) {
          const status =
            err?.code === "MAGPIE_UNREACHABLE" || err?.code === "MAGPIE_TIMEOUT"
              ? 502
              : err?.code === "MAGPIE_UNAUTHORIZED"
                ? 403
                : 500;
          return send(req, res, status, {
            error: String(err?.message || err),
            code: err?.code || "BALANCE_QUERY_FAILED",
          });
        }
      }

      // 真正的前端页面：只允许导航请求拿到注入口令后的 HTML。
      if (pathname === "/" || pathname === "/index.html") {
        const mode = String(req.headers["sec-fetch-mode"] || "");
        if (mode && mode !== "navigate") {
          return send(req, res, 403, { error: "cross-origin page read not allowed" }, undefined, false);
        }
        const raw = await readFile(path.join(UI_ROOT, "index.html"), "utf8").catch(() => null);
        if (raw === null) {
          return send(req, res, 500, "ui/index.html is missing", "text/plain; charset=utf-8", false);
        }
        const html = raw.replace(
          "<head>",
          `<head>\n    <meta name="magpie-key" content="${pageKey}">`,
        );
        res.writeHead(200, {
          "content-type": MIME[".html"],
          "cache-control": "no-store",
          "content-security-policy": buildCsp(),
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        });
        res.end(html);
        return;
      }

      const filePath = STATIC_FILES[pathname];
      if (filePath && req.method === "GET") {
        const data = await readFile(filePath).catch(() => null);
        if (data === null) {
          return send(req, res, 404, "not found", "text/plain; charset=utf-8", false);
        }
        res.writeHead(200, {
          "content-type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
          "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
        });
        res.end(data);
        return;
      }

      return send(req, res, 404, "not found", "text/plain; charset=utf-8", false);
    } catch (err) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {}
        return;
      }
      return send(req, res, 500, { error: String(err?.message || err) });
    }
  });

  const bindOnce = (p) =>
    new Promise((resolve, reject) => {
      const cleanup = () => {
        server.off("listening", onOk);
        server.off("error", onErr);
      };
      const onOk = () => {
        cleanup();
        resolve(true);
      };
      const onErr = (err) => {
        cleanup();
        if (err?.code === "EADDRINUSE" || err?.code === "EACCES") resolve(false);
        else reject(err);
      };
      server.once("listening", onOk);
      server.once("error", onErr);
      server.listen(p, "127.0.0.1");
    });

  const probe = async (p) => {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/api/ping`, {
        signal: AbortSignal.timeout(1000),
      });
      if (!r.ok) return null;
      const body = await r.json();
      return body && body.service === SERVICE_ID ? body : null;
    } catch {
      return null;
    }
  };

  // 旧宿主还占着端口时，先复用它，等它退出后再接管。
  const scheduleTakeover = (p) => {
    const tick = async () => {
      if (closed || server.listening) return;
      try {
        const ok = await bindOnce(p);
        if (ok) {
          actualPort = server.address()?.port || p;
          console.log(`[keep-token-magpie] 已接管页面服务端口 ${actualPort}`);
          return;
        }
      } catch {
        return;
      }
      if (closed) return;
      takeoverTimer = setTimeout(tick, 1000);
      takeoverTimer.unref?.();
    };
    takeoverTimer = setTimeout(tick, 1000);
    takeoverTimer.unref?.();
  };

  const close = () => {
    closed = true;
    if (takeoverTimer) {
      clearTimeout(takeoverTimer);
      takeoverTimer = null;
    }
    if (!server.listening) return Promise.resolve();
    return new Promise((resolve) => server.close(() => resolve()));
  };

  const deadline = Date.now() + retryMs;
  let bound = false;
  while (!bound) {
    const ok = await bindOnce(target);
    if (ok) {
      actualPort = server.address()?.port || target;
      bound = true;
      break;
    }
    const existing = await probe(target);
    if (existing?.service === SERVICE_ID) {
      actualPort = target;
      reused = true;
      scheduleTakeover(target);
      console.log(
        `[keep-token-magpie] 端口 ${target} 上已有页面服务（build=${existing.build}），先复用它`,
      );
      bound = true;
      break;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `端口 ${target} 已被其他程序占用。请在 magpie 插件选项里修改 port（例如 {"port": ${target + 1}}）。`,
      );
    }
    await sleep(200);
  }

  if (!reused) {
    console.log(`[keep-token-magpie] 页面服务已启动：http://127.0.0.1:${actualPort}/`);
  }

  return {
    port: actualPort,
    reused,
    server,
    pageKey,
    close,
  };
}

/** 手动启动：node server.mjs [--port 3478] */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argIndex = process.argv.indexOf("--port");
  const argPort = argIndex > 0 ? process.argv[argIndex + 1] : undefined;
  const configDir = getMagpieConfigDir();
  startServer({ port: normalizePort(argPort), configDir })
    .then((info) => {
      console.log(`[keep-token-magpie] listening on http://127.0.0.1:${info.port}`);
    })
    .catch((err) => {
      console.error("[keep-token-magpie] 启动失败：", err?.message || err);
      process.exit(1);
    });
}