import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { startServer, FEEDBACK_URL } from "../server.mjs";
import plugin from "../index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const accountsFixture = JSON.parse(
  await readFile(path.join(here, "fixtures/magpie-accounts.json"), "utf8"),
);
const quotasFixture = JSON.parse(
  await readFile(path.join(here, "fixtures/magpie-quotas-kept.json"), "utf8"),
);

const usageFixture = {
  period: "30d",
  since: "2026-11-22T00:00:00+08:00",
  calls: 10,
  errors: 1,
  retried: 2,
  canceled: 1,
  loops: 0,
  input: 1200,
  output: 300,
  cache_read: 400,
  cache_write: 0,
  reasoning: 50,
  cost: 0.5,
  unpriced: 1,
  timed: 8,
  ttft_ms: 8000,
  decode_ms: 4000,
  decode_out: 200,
  decode_n: 4,
  sessionCount: 3,
  rates: { secret: true },
  sessions: [{ secret: "hidden" }],
  providers: [
    {
      id: "alpha",
      provider: "alpha",
      name: "Alpha",
      calls: 6,
      errors: 1,
      input: 800,
      output: 200,
      cache_read: 100,
      cost: 0.3,
      unpriced: 0,
      rates: { s: { 200: 6 } },
    },
  ],
  accounts: [
    {
      id: "alpha/u1",
      provider: "alpha",
      account: "alice@example.com",
      calls: 6,
      errors: 1,
      input: 800,
      output: 200,
      cache_read: 100,
      cost: 0.3,
      rates: { s: { 200: 6 } },
    },
  ],
  models: [
    {
      id: "alpha/alpha-1",
      provider: "alpha",
      model: "alpha-1",
      calls: 6,
      errors: 1,
      input: 800,
      output: 200,
      cache_read: 100,
      cost: 0.3,
      rates: { s: { 200: 6 } },
    },
  ],
};

const historyFixture = {
  data: [
    {
      provider: "alpha",
      user: "alice@example.com",
      lines: [
        {
          name: "Credits",
          points: [
            { at: "2026-12-20T00:00:00Z", left: 80, secret: "hidden" },
            { at: "2026-12-21T00:00:00Z", left: 60, secret: "hidden" },
          ],
        },
      ],
    },
  ],
};

function makeFetchMock(seen) {
  return async (input, init) => {
    const url = new URL(String(input));
    seen.push({ url: String(input), headers: init?.headers });
    const data =
      url.pathname === "/v1/magpie/accounts"
        ? accountsFixture
        : url.pathname === "/v1/magpie/usage"
          ? { ...usageFixture, period: url.searchParams.get("period") || usageFixture.period }
          : url.pathname === "/v1/magpie/quotas/history"
            ? historyFixture
            : url.pathname === "/v1/magpie/usage/requests"
              ? {
                  period: "30d",
                  total: 12,
                  rows: [
                    {
                      route_id: 101,
                      t: "2026-12-21T09:00:00+08:00",
                      provider: "alpha",
                      providerName: "Alpha",
                      providerAccount: "a***1",
                      model: "alpha-1",
                      status: 200,
                      ms: 1200,
                      cost: 0.01,
                      priced: true,
                      in: 100,
                      out: 200,
                      secret: "hidden",
                    },
                  ],
                }
              : quotasFixture;
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

function request(port, pathname, { headers = {}, method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: pathname, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          const text = buffer.toString("utf8");
          resolve({
            status: res.statusCode,
            headers: res.headers,
            buffer,
            text: async () => text,
            json: async () => JSON.parse(text),
          });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

test("插件入口提供 default.server 供 magpie 启动页面服务", () => {
  assert.equal(typeof plugin?.server, "function");
  assert.equal(plugin.id, "keep-token-magpie");
});

test("页面服务：反馈接口调用系统浏览器打开 GitHub 新建 Issue 页", async () => {
  const opened = [];
  const configDir = await mkdtemp(path.join(os.tmpdir(), "magpie-page-feedback-"));
  const info = await startServer({
    port: 0,
    configDir,
    openBrowser: async (url) => {
      opened.push(url);
    },
  });
  const port = info.port;
  try {
    const pageRes = await request(port, "/", { headers: { "sec-fetch-mode": "navigate" } });
    const key = (await pageRes.text()).match(/<meta name="magpie-key" content="([^"]+)"/)?.[1];
    assert.ok(key && key.length > 10);

    const noAuth = await request(port, "/api/feedback", { method: "POST" });
    assert.equal(noAuth.status, 401);

    const wrongMethod = await request(port, "/api/feedback", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(wrongMethod.status, 405);

    const ok = await request(port, "/api/feedback", {
      method: "POST",
      headers: { "x-plugin-key": key },
    });
    assert.equal(ok.status, 200);
    assert.match(FEEDBACK_URL, /^https:\/\/github\.com\/lucky6star9\/keep-token\/issues\/new\?title=%E3%80%8C%E5%8A%9F%E8%83%BD%E5%8F%8D%E9%A6%88%E3%80%8D&body=/);
    assert.match(decodeURIComponent(FEEDBACK_URL), /title=「功能反馈」&body=### 功能反馈/);
    assert.match(decodeURIComponent(FEEDBACK_URL), /\*\*标题填写规范\*\*/);
    assert.match(decodeURIComponent(FEEDBACK_URL), /功能反馈：具体需求/);
    assert.match(decodeURIComponent(FEEDBACK_URL), /例如：希望看板支持导出 CSV/);
    assert.deepEqual(await ok.json(), { ok: true, url: FEEDBACK_URL });
    assert.deepEqual(opened, [FEEDBACK_URL]);
  } finally {
    await info.close();
    await rm(configDir, { recursive: true, force: true });
  }
});

test("页面服务：静态页注入口令、API 鉴权与余额查询", async () => {
  const seen = [];
  const configDir = await mkdtemp(path.join(os.tmpdir(), "magpie-page-auth-"));
  const info = await startServer({
    port: 0,
    configDir,
    baseUrl: "http://magpie.test",
    fetchImpl: makeFetchMock(seen),
  });
  const port = info.port;
  try {
    const ping = await request(port, "/api/ping").then((r) => r.json());
    assert.equal(ping.ok, true);
    assert.equal(ping.service, "keep-token-magpie-balance");
    assert.equal(ping.port, port);

    // 带路页本身的静态文件存在
    const boot = await readFile(path.join(here, "..", "page", "index.html"), "utf8");
    assert.match(boot, /_magpie\/bridge\.js/);

    // 导航打开主页面：CSP 允许同源连接，HTML 注入一次性口令
    const pageRes = await request(port, "/", {
      headers: { "sec-fetch-mode": "navigate" },
    });
    assert.equal(pageRes.status, 200);
    const csp = pageRes.headers["content-security-policy"] || "";
    assert.match(csp, /connect-src 'self'/);
    assert.match(csp, /img-src 'self' data: https:/);
    const html = await pageRes.text();
    const key = html.match(/<meta name="magpie-key" content="([^"]+)"/)?.[1];
    assert.ok(key && key.length > 10);

    // 跨源 fetch 不能读主页面（否则会拿到口令）
    const crossPage = await request(port, "/", {
      headers: { "sec-fetch-mode": "cors", origin: "https://evil.example" },
    });
    assert.equal(crossPage.status, 403);

    // 没有口令不能调用 API
    const unauth = await request(port, "/api/balances");
    assert.equal(unauth.status, 401);

    // 跨源请求即使带口令也被拒绝
    const crossApi = await request(port, "/api/balances", {
      headers: { "x-plugin-key": key, origin: "https://evil.example" },
    });
    assert.equal(crossApi.status, 403);

    // 正常查询：缓存模式向 magpie 请求 kept=1
    const cached = await request(port, "/api/balances", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(cached.status, 200);
    const body = await cached.json();
    assert.ok(body.accounts.length >= accountsFixture.data.length);
    assert.equal(body.source.live, false);
    assert.ok(body.summary.total > 0);
    assert.ok(
      seen.some((item) => item.url.includes("/v1/magpie/quotas") && item.url.includes("kept=1")),
    );

    // 实时刷新：不带 kept=1
    seen.length = 0;
    const live = await request(port, "/api/balances?live=1", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(live.status, 200);
    const liveBody = await live.json();
    assert.equal(liveBody.source.live, true);
    assert.ok(seen.some((item) => item.url.includes("/v1/magpie/quotas")));
    assert.ok(seen.every((item) => !item.url.includes("kept=1")));

    const reqUnauth = await request(port, "/api/requests");
    assert.equal(reqUnauth.status, 401);
    const reqRes = await request(port, "/api/requests?limit=5", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(reqRes.status, 200);
    const reqBody = await reqRes.json();
    assert.equal(reqBody.total, 12);
    assert.equal(reqBody.period, "30d");
    assert.equal(reqBody.rows.length, 1);
    assert.equal(reqBody.rows[0].providerName, "Alpha");
    assert.equal(reqBody.rows[0].model, "alpha-1");
    assert.equal(reqBody.rows[0].status, 200);
    assert.equal("secret" in reqBody.rows[0], false);

    const usageUnauth = await request(port, "/api/usage");
    assert.equal(usageUnauth.status, 401);
    seen.length = 0;
    const usageRes = await request(port, "/api/usage?period=30d", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(usageRes.status, 200);
    const usageBody = await usageRes.json();
    assert.equal(usageBody.period, "30d");
    assert.equal(usageBody.overview.calls, 10);
    assert.equal(usageBody.overview.cacheRead, 400);
    assert.equal(usageBody.providers.length, 1);
    assert.equal(usageBody.accounts.length, 1);
    assert.equal(usageBody.models.length, 1);
    assert.equal("rates" in usageBody.providers[0], false);
    assert.equal(JSON.stringify(usageBody).includes("secret"), false);
    assert.ok(seen.some((item) => item.url.includes("/v1/magpie/usage") && item.url.includes("period=30d")));

    seen.length = 0;
    const todayRes = await request(port, "/api/usage?period=today", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(todayRes.status, 200);
    assert.equal((await todayRes.json()).period, "today");
    assert.ok(seen.some((item) => item.url.includes("/v1/magpie/usage") && item.url.includes("period=today")));

    const historyUnauth = await request(port, "/api/usage-history");
    assert.equal(historyUnauth.status, 401);
    seen.length = 0;
    const historyRes = await request(port, "/api/usage-history?days=7", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(historyRes.status, 200);
    const historyBody = await historyRes.json();
    assert.equal(historyBody.days, 7);
    assert.equal(historyBody.entries.length, 1);
    assert.equal(historyBody.entries[0].lines[0].points.length, 2);
    assert.equal(JSON.stringify(historyBody).includes("secret"), false);
    assert.ok(seen.some((item) => item.url.includes("/v1/magpie/quotas/history") && item.url.includes("days=7")));

    // 静态资源可访问
    const js = await request(port, "/app.js");
    assert.equal(js.status, 200);
    assert.match(js.headers["content-type"] || "", /javascript/);
    const jsText = await js.text();
    assert.match(jsText, /\/api\/balances/);
    assert.match(jsText, /\/api\/usage/);
    assert.doesNotMatch(jsText, /exportSnapshot/);
    assert.match(jsText, /\/api\/usage\?period=\$\{encodeURIComponent\(period\)\}/);

    const css = await request(port, "/style.css");
    assert.equal(css.status, 200);
    assert.match(css.headers["content-type"] || "", /css/);
    const cssText = await css.text();
    assert.match(cssText, /scrollbar-width:\s*none/);
    assert.match(cssText, /\*::-webkit-scrollbar\s*\{[\s\S]*?display:\s*none/);

    const icon = await request(port, "/icon.png");
    assert.equal(icon.status, 200);
    assert.match(icon.headers["content-type"] || "", /png/);
    assert.deepEqual([...icon.buffer.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const missing = await request(port, "/../package.json");
    assert.equal(missing.status, 404);
  } finally {
    await info.close();
    await rm(configDir, { recursive: true, force: true });
  }
});

test("页面服务：排序与供应商偏好保存到本地文件并在重启后恢复", async () => {
  const configDir = await mkdtemp(path.join(os.tmpdir(), "magpie-prefs-"));
  let info = await startServer({ port: 0, configDir });
  try {
    const port = info.port;
    const pageRes = await request(port, "/", { headers: { "sec-fetch-mode": "navigate" } });
    const html = await pageRes.text();
    const key = html.match(/<meta name="magpie-key" content="([^"]+)"/)?.[1];
    assert.ok(key);

    const empty = await request(port, "/api/prefs", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(empty.status, 200);
    assert.equal((await empty.json()).prefs, null);

    const unauth = await request(port, "/api/prefs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sort: "points", provider: "wps-lingxi" }),
    });
    assert.equal(unauth.status, 401);

    const saved = await request(port, "/api/prefs", {
      method: "POST",
      headers: { "x-plugin-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        sort: "points",
        sortDir: "asc",
        provider: "wps-lingxi",
        maskAccounts: true,
        pinned: ["alpha/a1", "beta/b1", "alpha/a1", ""],
      }),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).prefs, {
      sort: "points",
      sortDir: "asc",
      provider: "wps-lingxi",
      maskAccounts: true,
      pinned: ["alpha/a1", "beta/b1"],
    });

    const file = path.join(configDir, "keep-token-magpie-prefs.json");
    const onDisk = JSON.parse(await readFile(file, "utf8"));
    assert.equal(onDisk.sort, "points");
    assert.equal(onDisk.provider, "wps-lingxi");
    assert.equal(onDisk.maskAccounts, true);
    assert.deepEqual(onDisk.pinned, ["alpha/a1", "beta/b1"]);

    await info.close();
    info = await startServer({ port: 0, configDir });
    const page2 = await request(info.port, "/", { headers: { "sec-fetch-mode": "navigate" } });
    const key2 = (await page2.text()).match(/<meta name="magpie-key" content="([^"]+)"/)?.[1];
    const restored = await request(info.port, "/api/prefs", {
      headers: { "x-plugin-key": key2 },
    });
    assert.deepEqual((await restored.json()).prefs, {
      sort: "points",
      sortDir: "asc",
      provider: "wps-lingxi",
      maskAccounts: true,
      pinned: ["alpha/a1", "beta/b1"],
    });
  } finally {
    await info.close();
    await rm(configDir, { recursive: true, force: true });
  }
});

test("构建产物：页面脚本兼容 magpie 的沙箱 iframe（非 module、无 crossorigin）", async () => {
  const html = await readFile(path.join(here, "..", "ui", "index.html"), "utf8");
  const css = await readFile(path.join(here, "..", "ui", "style.css"), "utf8");
  assert.match(html, /<script src="\/app\.js" defer><\/script>/);
  assert.doesNotMatch(html, /type="module"/);
  assert.doesNotMatch(html, /crossorigin/);
  assert.match(html, /id="dashboardTabs"/);
  assert.match(html, /data-tab="overview"/);
  assert.match(html, /data-tab="ranking"/);
  assert.match(html, /data-tab="trend"/);
  assert.match(html, /data-tab="accounts"/);
  assert.doesNotMatch(html, /data-tab="freshness"/);
  assert.match(html, /data-tab="models"/);
  assert.doesNotMatch(html, /id="exportSnapshot"/);
  assert.match(html, /class="search-icon"[\s\S]*?<svg[\s\S]*?<circle cx="11" cy="11" r="7"/);
  assert.match(css, /\.search-icon\s*\{[\s\S]*?align-items:\s*center/);
  assert.match(css, /\.search-icon svg\s*\{[\s\S]*?width:\s*16px;[\s\S]*?height:\s*16px/);
  assert.match(html, /id="printCard"/);
  assert.match(html, /id="live"[\s\S]*?<\/button>\s*<a id="feedback"[\s\S]*?href="https:\/\/github\.com\/lucky6star9\/keep-token\/issues\/new\?title=%E3%80%8C%E5%8A%9F%E8%83%BD%E5%8F%8D%E9%A6%88%E3%80%8D&amp;body=[^"]+"[\s\S]*?target="_blank"/);
  assert.match(html, /id="printModal"/);
  assert.doesNotMatch(html, /printDownload|下载小卡|下载 PNG/);
  assert.match(html, /data-usage-period="today"/);
  assert.match(html, /data-usage-period="7d"/);
  assert.match(html, /data-usage-period="30d"/);
  assert.doesNotMatch(html, /id="printAgain"|再打一张/);
  const js = await readFile(path.join(here, "..", "ui", "app.js"), "utf8");
  assert.doesNotMatch(js, /\bimport\.meta\b/);
  assert.match(js, /\/api\/usage-history/);
  assert.doesNotMatch(js, /keep-dashboard-snapshot/);
  assert.match(js, /renderPrintPaper/);
  assert.match(js, /"img", "paper-mark"[\s\S]{0,80}\/icon\.png/);
  assert.match(js, /"b",\s*"paper-provider-value",\s*createProviderIcon/);
  assert.match(js, /function setOverviewPeriod/);
  assert.match(js, /function loadPeriodPrint/);
  assert.doesNotMatch(js, /downloadPrintCard|buildPrintCardCanvas|PRINT_LOGO_SRC|canvasToPngBlob|printDownload/);
  assert.match(js, /全部供应商/);
  assert.doesNotMatch(js, /主要供应商/);
  assert.match(js, /全部模型/);
  assert.doesNotMatch(js, /主要模型/);
  assert.match(js, /PRINT_LIST_LIMIT = 6/);
  assert.match(js, /paper-more-mark/);
  assert.match(js, /renderPrintPaper\(body, period\)/);
  assert.match(js, /OVERVIEW_PERIOD_TEXT = \{ today: "今天", "7d": "7日", "30d": "30日" \}/);
  assert.match(js, /els\.usagePeriod\.hidden = !overviewActive/);
  assert.match(js, /els\.printCard\.hidden = !overviewActive/);
  assert.match(js, /\/api\/usage\?period=\$\{encodeURIComponent\(period\)\}/);
  assert.doesNotMatch(js, /printAgain|setPrintAgainLabel|再打一张/);
});

test("页面服务：网关不可达时返回 502 和可读错误", async () => {
  const info = await startServer({
    port: 0,
    baseUrl: "http://magpie.test",
    fetchImpl: async () => {
      throw new Error("connect ECONNREFUSED");
    },
  });
  const port = info.port;
  try {
    const pageRes = await request(port, "/", { headers: { "sec-fetch-mode": "navigate" } });
    const html = await pageRes.text();
    const key = html.match(/<meta name="magpie-key" content="([^"]+)"/)?.[1];
    const res = await request(port, "/api/balances", {
      headers: { "x-plugin-key": key },
    });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.code, "MAGPIE_UNREACHABLE");
    assert.match(body.error, /无法连接 magpie 网关/);
  } finally {
    await info.close();
  }
});