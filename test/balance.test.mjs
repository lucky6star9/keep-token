import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveMagpieBaseUrl, normalizeBaseUrl } from "../src/balance/config.js";
import { createMagpieClient, MAGPIE_APP_AUTH } from "../src/balance/client.js";
import { joinAccountsAndQuotas, summarize } from "../src/balance/normalize.js";
import { loadProviderIcons, builtinProviderIcon } from "../src/balance/provider-icons.js";
import { getBalances } from "../src/balance/service.js";
import { getRecentRequests, sanitizeRecentRequests } from "../src/balance/recent-requests.js";
import {
  sanitizeUsage,
  sanitizeQuotaHistory,
  getUsageSnapshot,
  getQuotaHistorySnapshot,
} from "../src/balance/usage.js";
import { formatTable, formatWindow, displayWidth } from "../src/balance/format.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const accountsFixture = JSON.parse(
  await (await import("node:fs/promises")).readFile(
    path.join(here, "fixtures/magpie-accounts.json"),
    "utf8",
  ),
);
const quotasFixture = JSON.parse(
  await (await import("node:fs/promises")).readFile(
    path.join(here, "fixtures/magpie-quotas-kept.json"),
    "utf8",
  ),
);

test("normalizeBaseUrl 补全协议并去掉结尾斜杠", () => {
  assert.equal(normalizeBaseUrl("127.0.0.1:2916"), "http://127.0.0.1:2916");
  assert.equal(normalizeBaseUrl("http://127.0.0.1:2916/"), "http://127.0.0.1:2916");
  assert.equal(normalizeBaseUrl("https://magpie.local///"), "https://magpie.local");
});

test("resolveMagpieBaseUrl 优先级：参数 > MAGPIE_ADDR > gateway.json > settings.json > 默认", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "magpie-balance-config-"));
  try {
    const dir = path.join(root, "magpie");
    await mkdir(dir, { recursive: true });

    assert.equal(
      await resolveMagpieBaseUrl({ baseUrl: "localhost:9999", env: { MAGPIE_ADDR: "1.2.3.4:1" }, configDir: dir }),
      "http://localhost:9999",
    );
    assert.equal(
      await resolveMagpieBaseUrl({ env: { MAGPIE_ADDR: "127.0.0.1:3499" }, configDir: dir }),
      "http://127.0.0.1:3499",
    );
    assert.equal(
      await resolveMagpieBaseUrl({ env: {}, configDir: dir }),
      "http://127.0.0.1:3425",
    );

    await writeFile(path.join(dir, "settings.json"), JSON.stringify({ port: 2916 }));
    assert.equal(
      await resolveMagpieBaseUrl({ env: {}, configDir: dir }),
      "http://127.0.0.1:2916",
    );

    await writeFile(path.join(dir, "gateway.json"), JSON.stringify({ addr: "127.0.0.1:3916" }));
    assert.equal(
      await resolveMagpieBaseUrl({ env: {}, configDir: dir }),
      "http://127.0.0.1:3916",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("joinAccountsAndQuotas 关联规则：alias > user > 交叉 > 未匹配保留", () => {
  const { accounts, unmatchedQuotas } = joinAccountsAndQuotas(accountsFixture, quotasFixture);

  const alphaAlice = accounts.find((a) => a.pin === "alpha/a1");
  assert.equal(alphaAlice.status, "ok");
  assert.equal(alphaAlice.matchedBy, "user");
  assert.equal(alphaAlice.balance, "$12.40");
  assert.equal(alphaAlice.windows[0].used, 37);

  // 同 provider 下两个账号 user 相同，必须靠 alias 精确对应各自 label
  const beta1 = accounts.find((a) => a.pin === "beta/b1");
  const beta2 = accounts.find((a) => a.pin === "beta/b2");
  assert.equal(beta1.matchedBy, "alias");
  assert.equal(beta2.matchedBy, "alias");
  assert.equal(beta1.windows[0].balance, 900);
  assert.equal(beta2.windows[0].balance, 200);
  assert.equal(beta1.label, "138****0001");
  assert.equal(beta2.label, "138****0002");

  const gamma = accounts.find((a) => a.pin === "gamma/g1");
  assert.equal(gamma.status, "disabled");
  assert.equal(gamma.enabled, false);
  assert.equal(gamma.matchedBy, null);

  const epsilon = accounts.find((a) => a.pin === "epsilon/e1");
  assert.equal(epsilon.status, "error");
  assert.match(epsilon.error, /upstream answered 500/);

  const zeta = accounts.find((a) => a.pin === "zeta/z1");
  assert.equal(zeta.status, "no_usage");
  assert.equal(zeta.enabled, true);

  assert.equal(unmatchedQuotas.length, 1);
  assert.equal(unmatchedQuotas[0].provider, "delta");
  const orphan = accounts.find((a) => a.provider === "delta");
  assert.equal(orphan.matchedBy, "orphan");
  assert.equal(orphan.status, "ok");
  assert.equal(orphan.balance, "$3.00");

  const summary = summarize(accounts);
  assert.deepEqual(summary, {
    total: 8,
    providers: 6,
    ok: 5,
    disabled: 1,
    no_usage: 1,
    error: 1,
    withBalance: 4,
  });
});

test("loadProviderIcons 优先使用 magpie icon，缺失时回退内置图标", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "magpie-icons-"));
  try {
    await writeFile(
      path.join(root, "plugin-providers.json"),
      JSON.stringify([
        { id: "workbuddy", icon: "https://example.com/workbuddy.png" },
        { id: "minimax-code" },
        { id: "lobster", icon: "javascript:alert(1)" },
        { id: "acme" },
      ]),
    );
    const icons = await loadProviderIcons({ configDir: root, env: {} });
    assert.equal(icons.workbuddy, "https://example.com/workbuddy.png");
    assert.match(icons["minimax-code"], /^data:image\/svg\+xml;base64,/);
    assert.match(icons.codex, /^data:image\/svg\+xml;base64,/);
    assert.equal(icons.lobster, undefined);
    assert.equal(icons.acme, undefined);
    assert.ok(builtinProviderIcon("trae-cn").startsWith("data:image/png;base64,"));
    assert.equal(builtinProviderIcon("unknown"), "");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("getBalances 使用本地 API、默认 kept=1 并附带鉴权头", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.authorization });
    if (String(url).includes("/v1/magpie/accounts")) {
      return new Response(JSON.stringify(accountsFixture), { status: 200 });
    }
    if (String(url).includes("/v1/magpie/quotas")) {
      return new Response(JSON.stringify(quotasFixture), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-balance-empty-cfg-"));
  try {
    const result = await getBalances({
      baseUrl: "127.0.0.1:2916",
      configDir: dir,
      fetchImpl,
      env: {},
    });

    assert.equal(result.source.baseUrl, "http://127.0.0.1:2916");
    assert.equal(result.source.live, false);
    assert.equal(result.summary.total, 8);
    assert.ok(result.providerIcons);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.auth === MAGPIE_APP_AUTH));
    assert.ok(calls.some((call) => call.url.endsWith("/v1/magpie/accounts")));
    assert.ok(calls.some((call) => call.url.endsWith("/v1/magpie/quotas?kept=1")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("getBalances 支持 live / provider / enabledOnly", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes("/v1/magpie/accounts")) {
      return new Response(JSON.stringify({ data: accountsFixture.data.filter((a) => a.provider === "beta") }), { status: 200 });
    }
    return new Response(
      JSON.stringify({ data: quotasFixture.data.filter((q) => q.provider === "beta") }),
      { status: 200 },
    );
  };

  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-balance-empty-cfg-"));
  try {
    const result = await getBalances({
      baseUrl: "http://127.0.0.1:2916",
      configDir: dir,
      live: true,
      provider: "beta",
      enabledOnly: true,
      fetchImpl,
      env: {},
    });

    assert.equal(result.source.live, true);
    assert.equal(result.summary.total, 2);
    assert.equal(result.accounts.length, 2);
    assert.ok(result.accounts.every((a) => a.provider === "beta"));
    assert.ok(calls.some((url) => url.endsWith("/v1/magpie/quotas?provider=beta")));
    assert.ok(calls.every((url) => !url.includes("kept=1")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("getBalances 显式过滤 providers.json 中 hidden 或 off 的供应商（含孤儿额度）", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-hidden-providers-"));
  try {
    await writeFile(
      path.join(dir, "providers.json"),
      JSON.stringify({
        providers: [
          { id: "baizhi", hidden: true },
          { id: "off-provider", off: true },
          { id: "alpha", hidden: false },
        ],
      }),
      "utf8",
    );
    const fetchImpl = async (url) => {
      if (String(url).includes("/v1/magpie/accounts")) {
        return new Response(JSON.stringify({
          data: [
            { provider: "alpha", label: "a1", on: true },
            { provider: "baizhi", label: "b1", on: true },
            { provider: "off-provider", label: "o1", on: true },
          ],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        data: [
          { provider: "alpha", user: "a1", windows: [] },
          { provider: "baizhi", user: "b1", windows: [] },
          { provider: "off-provider", user: "o1", windows: [] },
          { provider: "off-provider", alias: "orphan-off", windows: [] },
        ],
      }), { status: 200 });
    };
    const result = await getBalances({ baseUrl: "127.0.0.1:2916", configDir: dir, env: {}, fetchImpl });
    assert.deepEqual(result.accounts.map((a) => a.provider), ["alpha"]);
    assert.equal(result.summary.total, 1);
    assert.equal(result.summary.providers, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("MagpieApiClient 错误分类：无法连接 / 超时 / HTTP 错误 / 格式异常", async () => {
  await assert.rejects(
    () => createMagpieClient({ baseUrl: "127.0.0.1:1", fetchImpl: async () => { throw new TypeError("fetch failed"); }, timeoutMs: 1000 }).listAccounts(),
    (error) => error.code === "MAGPIE_UNREACHABLE",
  );

  await assert.rejects(
    () => createMagpieClient({ baseUrl: "127.0.0.1:1", fetchImpl: async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); }, timeoutMs: 1000 }).listAccounts(),
    (error) => error.code === "MAGPIE_TIMEOUT",
  );

  await assert.rejects(
    () => createMagpieClient({ baseUrl: "127.0.0.1:1", fetchImpl: async () => new Response("{\"error\":\"boom\"}", { status: 500 }), timeoutMs: 1000 }).listAccounts(),
    (error) => error.code === "MAGPIE_HTTP_ERROR" && error.status === 500,
  );

  await assert.rejects(
    () => createMagpieClient({ baseUrl: "127.0.0.1:1", fetchImpl: async () => new Response("{}", { status: 200 }), timeoutMs: 1000 }).listAccounts(),
    (error) => error.code === "MAGPIE_BAD_RESPONSE",
  );
});

test("getRecentRequests 只保留白名单字段并限制条数", async () => {
  const calls = [];
  const result = await getRecentRequests({
    baseUrl: "127.0.0.1:2916",
    limit: 2,
    fetchImpl: async (input, init) => {
      calls.push({ url: new URL(String(input)), headers: init?.headers });
      return new Response(
        JSON.stringify({
          period: "30d",
          total: 99,
          rows: [
            {
              route_id: 1,
              t: "2026-12-21T09:00:00+08:00",
              provider: "loomy",
              providerName: "Loomy（讯飞）",
              providerAccount: "187****9682",
              model: "Hy4-Flash",
              status: 200,
              ms: 4015,
              cost: 0.000188,
              priced: true,
              in: 165,
              out: 628,
              cache_read: 0,
              secret: "should-not-leak",
            },
            {
              route_id: 2,
              t: "2026-12-21T08:00:00+08:00",
              provider: "minimax-code",
              providerAccount: "M***4",
              model: "MiniMax-M2",
              status: 429,
              ms: 120,
              cost: 0,
              priced: false,
              in: 0,
              out: 0,
            },
            { route_id: 3, provider: "ignored" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get("limit"), "2");
  assert.equal(calls[0].headers.authorization, MAGPIE_APP_AUTH);
  assert.equal(result.total, 99);
  assert.equal(result.period, "30d");
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows[0], {
    id: 1,
    at: "2026-12-21T09:00:00+08:00",
    provider: "loomy",
    providerName: "Loomy（讯飞）",
    account: "187****9682",
    model: "Hy4-Flash",
    status: 200,
    ms: 4015,
    cost: 0.000188,
    priced: true,
    input: 165,
    output: 628,
    cacheRead: 0,
  });
  assert.equal("secret" in result.rows[0], false);
  assert.equal(result.rows[1].priced, false);
  assert.equal(sanitizeRecentRequests({ rows: [] }).length, 0);
});

test("sanitizeUsage 只保留看板字段并去掉 rates / sessions", () => {
  const result = sanitizeUsage(
    {
      period: "7d",
      since: "2026-12-14T00:00:00+08:00",
      calls: 12,
      errors: 2,
      input: 1000,
      output: 500,
      cache_read: 300,
      cache_write: 10,
      reasoning: 40,
      cost: 1.25,
      unpriced: 3,
      timed: 10,
      ttft_ms: 5000,
      decode_ms: 2000,
      decode_out: 100,
      decode_n: 5,
      sessionCount: 4,
      rates: { s: { 200: 12 } },
      sessions: [{ secret: "no" }],
      providers: [
        {
          id: "alpha",
          provider: "alpha",
          name: "Alpha",
          calls: 12,
          cost: 1.25,
          rates: { s: { 200: 12 } },
          secret: "no",
        },
      ],
      accounts: [
        { id: "alpha/u1", provider: "alpha", account: "alice", calls: 12, rates: {} },
        { provider: "", account: "bad" },
      ],
      models: [
        { id: "alpha/m1", provider: "alpha", model: "m1", calls: 12, rates: {} },
        { provider: "alpha", model: "" },
      ],
    },
    { period: "30d" },
  );
  assert.equal(result.period, "7d");
  assert.equal(result.overview.calls, 12);
  assert.equal(result.overview.cacheRead, 300);
  assert.equal(result.overview.sessionCount, 4);
  assert.equal(result.providers.length, 1);
  assert.equal(result.providers[0].provider, "alpha");
  assert.equal(result.providers[0].name, "Alpha");
  assert.equal("rates" in result.providers[0], false);
  assert.equal("secret" in result.providers[0], false);
  assert.equal(result.accounts.length, 1);
  assert.equal(result.accounts[0].account, "alice");
  assert.equal(result.models.length, 1);
  assert.equal(result.models[0].model, "m1");
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("sanitizeQuotaHistory 清洗采样点、限制点数并过滤空行", () => {
  const entries = sanitizeQuotaHistory(
    [
      {
        provider: "alpha",
        user: "alice",
        secret: "no",
        lines: [
          {
            name: "Credits",
            points: [
              { at: "2026-12-19T00:00:00Z", left: 90, secret: "no" },
              { at: "2026-12-20T00:00:00Z", left: 80 },
              { at: "2026-12-21T00:00:00Z", left: 70 },
            ],
          },
          { name: "Empty", points: [] },
        ],
      },
      { provider: "", user: "x", lines: [{ name: "A", points: [{ left: 1 }] }] },
      { provider: "beta", user: "bob", lines: [{ points: [{ left: "bad" }] }] },
    ],
    { maxPoints: 2 },
  );
  assert.equal(entries.length, 1);
  assert.equal(entries[0].lines.length, 1);
  assert.deepEqual(entries[0].lines[0].points, [
    { at: "2026-12-20T00:00:00Z", left: 80 },
    { at: "2026-12-21T00:00:00Z", left: 70 },
  ]);
  assert.equal(JSON.stringify(entries).includes("secret"), false);
});

test("getUsageSnapshot 与 getQuotaHistorySnapshot 调用正确接口并附带鉴权", async () => {
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, auth: init?.headers?.authorization });
    if (url.pathname === "/v1/magpie/usage") {
      return new Response(
        JSON.stringify({
          period: "7d",
          calls: 3,
          providers: [{ provider: "alpha", calls: 3 }],
          accounts: [{ provider: "alpha", account: "alice", calls: 3 }],
          models: [{ provider: "alpha", model: "m1", calls: 3 }],
        }),
        { status: 200 },
      );
    }
    if (url.pathname === "/v1/magpie/quotas/history") {
      return new Response(
        JSON.stringify({
          data: [
            {
              provider: "alpha",
              user: "alice",
              lines: [{ name: "Credits", points: [{ at: "2026-12-21T00:00:00Z", left: 50 }] }],
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const usage = await getUsageSnapshot({
    baseUrl: "127.0.0.1:2916",
    period: "7d",
    fetchImpl,
    env: {},
  });
  assert.equal(usage.period, "7d");
  assert.equal(usage.overview.calls, 3);
  assert.ok(usage.fetchedAt);
  assert.equal(usage.source.baseUrl, "http://127.0.0.1:2916");

  const history = await getQuotaHistorySnapshot({
    baseUrl: "127.0.0.1:2916",
    days: 14,
    fetchImpl,
    env: {},
  });
  assert.equal(history.days, 14);
  assert.equal(history.entries.length, 1);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.auth === MAGPIE_APP_AUTH));
  assert.equal(calls[0].url.searchParams.get("period"), "7d");
  assert.equal(calls[1].url.searchParams.get("days"), "14");
});

test("formatWindow 与 formatTable 输出可读文本", () => {
  assert.equal(formatWindow({ name: "5 小时", used: 37, remaining: 63 }), "5 小时 已用 37%（剩 63%）");
  assert.equal(
    formatWindow({ name: "Credits", balance: 6291, balanceText: "6,291", unit: "credits" }),
    "Credits 剩 6,291 credits",
  );
  assert.equal(
    formatWindow({ name: "Monthly", used: 5, remaining: 95, display: "95 / 100" }),
    "Monthly 已用 5%（剩 95%） 95 / 100",
  );
  assert.equal(displayWidth("供应商"), 6);
  assert.equal(displayWidth("abc"), 3);

  const { accounts } = joinAccountsAndQuotas(accountsFixture, quotasFixture);
  const table = formatTable({
    source: { baseUrl: "http://127.0.0.1:2916", live: false },
    summary: summarize(accounts),
    accounts,
  });
  assert.match(table, /共 8 个账号 · 6 个供应商/);
  assert.match(table, /Alpha/);
  assert.match(table, /\$12\.40/);
  assert.match(table, /已停用/);
  assert.match(table, /读取失败/);
  assert.match(table, /无额度数据/);
});