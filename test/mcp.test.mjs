import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { startServer } from "../server.mjs";
import { getMcpSnapshot, sanitizeMcpLibrary, updateMcpNote } from "../src/balance/mcp.js";

const libraryFixture = {
  skills: [{ name: "zeta-skill", agents: ["codex"] }],
  mcp: [
    {
      name: "zeta",
      transport: "http",
      url: "https://user:pass@api.example.com/mcp?token=should-not-leak#frag",
      agents: ["codex", "opencode", "codex"],
      note: "  演示备注  ",
      headers: { "X-Api-Key": "should-not-leak" },
    },
    {
      name: "alpha",
      transport: "stdio",
      command: "D:\\tools\\pencil.exe",
      args: ["--token", "should-not-leak"],
      agents: [],
    },
    {
      name: "beta",
      transport: "http",
      url: "https://beta.example.com/mcp/",
      local: true,
      plugin: "@scope/beta-plugin",
      hidden: true,
      note: "x".repeat(300),
    },
    { name: "", transport: "http" },
    null,
  ],
  applied: {
    claude: { mcp: ["alpha"] },
    codex: { mcp: ["alpha", "zeta"] },
  },
  icons: {
    "https://beta.example.com/mcp/": "https://example.com/beta.png",
    "https://beta.example.com/mcp/evil": "javascript:alert(1)",
    "alpha mcp server": "https://example.com/alpha.ico",
  },
};

test("MCP 面板参考 Skill：操作列、详情弹窗、备注编辑与打开接口", async () => {
  const appJs = await readFile(new URL("../ui/app.js", import.meta.url), "utf8");
  assert.match(appJs, /\["服务器", "传输", "已启用 Agent", "地址 \/ 命令", "备注", "操作"\]/);
  assert.match(appJs, /function createMcpEditButton\(/);
  assert.match(appJs, /function openMcpDetailModal\(/);
  assert.match(appJs, /\/api\/mcp\/note/);
  assert.match(appJs, /\/api\/mcp\/open/);
  assert.match(appJs, /createRoundIconButton\(\s*isHttp \? "external" : "folder"/);
  const indexHtml = await readFile(new URL("../ui/index.html", import.meta.url), "utf8");
  assert.match(indexHtml, /id="capabilityRefresh"/);
  assert.match(appJs, /capabilityRefresh\?\.addEventListener\("click"/);
});

test("sanitizeMcpLibrary 脱敏并汇总 MCP 服务器", () => {
  const { servers, summary } = sanitizeMcpLibrary(libraryFixture);
  assert.deepEqual(
    servers.map((server) => server.name),
    ["alpha", "beta", "zeta"],
  );

  const zeta = servers.find((server) => server.name === "zeta");
  assert.equal(zeta.transport, "http");
  assert.equal(zeta.url, "https://api.example.com/mcp");
  assert.deepEqual(zeta.agents, ["codex", "opencode"]);
  assert.equal(zeta.note, "演示备注");
  assert.equal("headers" in zeta, false);
  assert.equal("args" in zeta, false);

  const alpha = servers.find((server) => server.name === "alpha");
  assert.equal(alpha.transport, "stdio");
  assert.equal(alpha.command, "D:\\tools\\pencil.exe");
  assert.equal(alpha.url, "");
  // 条目 agents 为空时并上 applied 中各 Agent 已启用的列表
  assert.deepEqual(alpha.agents, ["claude", "codex"]);
  assert.equal(alpha.icon, "https://example.com/alpha.ico");

  const beta = servers.find((server) => server.name === "beta");
  assert.equal(beta.url, "https://beta.example.com/mcp/");
  assert.equal(beta.local, true);
  assert.equal(beta.hidden, true);
  assert.equal(beta.plugin, "@scope/beta-plugin");
  assert.equal(beta.note.length, 200);
  assert.equal(beta.icon, "https://example.com/beta.png");
  assert.equal(zeta.icon, "");

  assert.equal(summary.total, 3);
  assert.equal(summary.http, 2);
  assert.equal(summary.stdio, 1);
  assert.equal(summary.local, 1);
  assert.equal(summary.hidden, 1);
  assert.deepEqual(summary.agents, ["claude", "codex", "opencode"]);

  const text = JSON.stringify({ servers, summary });
  assert.equal(text.includes("should-not-leak"), false);
  assert.equal(text.includes("user:pass"), false);
});

test("getMcpSnapshot 读取配置目录的 library.json，缺失时返回空列表", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-mcp-"));
  try {
    const empty = await getMcpSnapshot({ configDir: dir });
    assert.equal(empty.available, false);
    assert.deepEqual(empty.servers, []);
    assert.equal(empty.summary.total, 0);

    await writeFile(path.join(dir, "library.json"), JSON.stringify(libraryFixture), "utf8");
    const snapshot = await getMcpSnapshot({ configDir: dir });
    assert.equal(snapshot.available, true);
    assert.equal(snapshot.source.field, "mcp");
    assert.equal(snapshot.servers.length, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function request(port, pathname, { headers = {}, method = "GET" } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: pathname, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode, json: async () => JSON.parse(text) });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("updateMcpNote 只修改目标 MCP 的 note 并保持其余内容不变", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-mcp-note-"));
  const file = path.join(dir, "library.json");
  try {
    const raw = `${JSON.stringify({ skills: [{ name: "keep-me" }], mcp: libraryFixture.mcp }, null, 2)}\n`;
    await writeFile(file, raw, "utf8");

    const saved = await updateMcpNote({ configDir: dir, name: "zeta", note: "  新备注  " });
    assert.deepEqual(saved, { name: "zeta", note: "新备注" });
    let next = await readFile(file, "utf8");
    assert.ok(next.endsWith("\n"));
    assert.match(next, /\n  "skills":/);
    const parsed = JSON.parse(next);
    assert.equal(parsed.mcp.find((m) => m.name === "zeta").note, "新备注");
    assert.deepEqual(parsed.skills, [{ name: "keep-me" }]);
    assert.equal(parsed.mcp.find((m) => m.name === "alpha").note, undefined);

    const multiline = await updateMcpNote({ configDir: dir, name: "zeta", note: "  多行\n\n  备注  " });
    assert.deepEqual(multiline, { name: "zeta", note: "多行 备注" });

    const emojiNote = "😀".repeat(200);
    await updateMcpNote({ configDir: dir, name: "zeta", note: emojiNote });
    const emojiSnap = await getMcpSnapshot({ configDir: dir });
    assert.equal(emojiSnap.servers.find((s) => s.name === "zeta").note, emojiNote);
    await assert.rejects(
      () => updateMcpNote({ configDir: dir, name: "zeta", note: "😀".repeat(201) }),
      (err) => err.status === 400,
    );

    await updateMcpNote({ configDir: dir, name: "zeta", note: "   " });
    next = await readFile(file, "utf8");
    assert.equal("note" in JSON.parse(next).mcp.find((m) => m.name === "zeta"), false);

    await assert.rejects(() => updateMcpNote({ configDir: dir, name: "nope", note: "x" }), (err) => err.status === 404);
    await assert.rejects(() => updateMcpNote({ configDir: dir, name: "", note: "x" }), (err) => err.status === 400);
    await assert.rejects(
      () => updateMcpNote({ configDir: dir, name: "zeta", note: "x".repeat(201) }),
      (err) => err.status === 400,
    );
    await assert.rejects(() => updateMcpNote({ configDir: dir, name: "zeta", note: 123 }), (err) => err.status === 400);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("页面服务：/api/mcp/note 与 /api/mcp/open 的口令、保存与打开目标", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-mcp-api2-"));
  const toolFile = path.join(dir, "tool.exe");
  await writeFile(toolFile, "bin", "utf8");
  const fixture = {
    mcp: [
      { name: "web", transport: "http", url: "https://api.example.com/mcp?token=secret", agents: [] },
      { name: "local-tool", transport: "stdio", command: toolFile, agents: [] },
      { name: "bare", transport: "stdio", command: "npx", agents: [] },
      { name: "zeta", transport: "http", url: "https://zeta.example.com/mcp", note: "旧备注" },
    ],
  };
  await writeFile(path.join(dir, "library.json"), JSON.stringify(fixture, null, 2), "utf8");
  const opened = [];
  const info = await startServer({
    port: 0,
    configDir: dir,
    openBrowser: async (url) => opened.push(["browser", url]),
    openFolder: async (folder) => opened.push(["folder", folder]),
  });
  const postJson = (pathname, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const payload = JSON.stringify(body);
      const req = http.request(
        {
          host: "127.0.0.1",
          port: info.port,
          path: pathname,
          method: "POST",
          headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload), ...headers },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode, json: async () => JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        },
      );
      req.on("error", reject);
      req.end(payload);
    });
  try {
    const noAuth = await postJson("/api/mcp/note", { name: "zeta", note: "x" });
    assert.equal(noAuth.status, 401);

    const saved = await postJson("/api/mcp/note", { name: "zeta", note: " 来自弹窗 " }, { "x-plugin-key": info.pageKey });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { ok: true, name: "zeta", note: "来自弹窗" });
    assert.equal(JSON.parse(await readFile(path.join(dir, "library.json"), "utf8")).mcp.find((m) => m.name === "zeta").note, "来自弹窗");

    const missingNote = await postJson("/api/mcp/note", { name: "nope", note: "x" }, { "x-plugin-key": info.pageKey });
    assert.equal(missingNote.status, 404);
    const tooLong = await postJson("/api/mcp/note", { name: "zeta", note: "x".repeat(201) }, { "x-plugin-key": info.pageKey });
    assert.equal(tooLong.status, 400);

    const openHttp = await postJson("/api/mcp/open", { name: "web" }, { "x-plugin-key": info.pageKey });
    assert.equal(openHttp.status, 200);
    assert.deepEqual(await openHttp.json(), { ok: true, type: "http", target: "https://api.example.com/mcp" });

    const openStdio = await postJson("/api/mcp/open", { name: "local-tool" }, { "x-plugin-key": info.pageKey });
    assert.equal(openStdio.status, 200);
    assert.deepEqual(await openStdio.json(), { ok: true, type: "folder", target: dir });

    const openBare = await postJson("/api/mcp/open", { name: "bare" }, { "x-plugin-key": info.pageKey });
    assert.equal(openBare.status, 400);
    const openMissing = await postJson("/api/mcp/open", { name: "nope" }, { "x-plugin-key": info.pageKey });
    assert.equal(openMissing.status, 404);
    const openNoName = await postJson("/api/mcp/open", {}, { "x-plugin-key": info.pageKey });
    assert.equal(openNoName.status, 400);
    const openGet = await request(info.port, "/api/mcp/open", { headers: { "x-plugin-key": info.pageKey } });
    assert.equal(openGet.status, 405);

    assert.deepEqual(opened, [
      ["browser", "https://api.example.com/mcp"],
      ["folder", dir],
    ]);
  } finally {
    await info.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("页面服务：/api/mcp 需要口令并返回脱敏后的 MCP 服务器", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-mcp-api-"));
  await writeFile(path.join(dir, "library.json"), JSON.stringify(libraryFixture), "utf8");
  const info = await startServer({ port: 0, configDir: dir });
  try {
    const noAuth = await request(info.port, "/api/mcp");
    assert.equal(noAuth.status, 401);

    const wrongMethod = await request(info.port, "/api/mcp", {
      method: "POST",
      headers: { "x-plugin-key": info.pageKey },
    });
    assert.equal(wrongMethod.status, 405);

    const ok = await request(info.port, "/api/mcp", {
      headers: { "x-plugin-key": info.pageKey },
    });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.available, true);
    assert.equal(body.summary.total, 3);
    assert.equal(body.servers[0].name, "alpha");
    assert.equal(JSON.stringify(body).includes("should-not-leak"), false);
  } finally {
    await info.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getMcpSnapshot 过滤隐藏与卸载残留 Agent，保留已安装 Agent 的勾选", async () => {
  const configDir = await mkdtemp(path.join(os.tmpdir(), "magpie-mcp-filter-cfg-"));
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "magpie-mcp-filter-home-"));
  try {
    await writeFile(path.join(configDir, "settings.json"), JSON.stringify({ agentsHidden: ["claude"] }), "utf8");
    const raw = {
      mcp: [
        { name: "context7", url: "https://mcp.example.com", agents: ["codex", "claude", "commandcode", "cursor"] },
        { name: "dsh-only", url: "https://dsh.example.com", agents: ["dsh"] },
      ],
      // cursor 的 applied 记录会把 cursor 合入候选，但它本机目录已不存在，必须一并过滤
      applied: { cursor: { mcp: ["context7"] } },
    };
    await writeFile(path.join(configDir, "library.json"), JSON.stringify(raw), "utf8");
    await mkdir(path.join(homeDir, ".codex"), { recursive: true });
    await mkdir(path.join(homeDir, ".dsh"), { recursive: true });

    const snapshot = await getMcpSnapshot({ configDir, homeDir });
    assert.deepEqual(snapshot.servers.map((s) => [s.name, s.agents]), [
      ["context7", ["codex"]],
      ["dsh-only", ["dsh"]],
    ]);
    assert.deepEqual(snapshot.summary.agents, ["codex", "dsh"]);
  } finally {
    await rm(configDir, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  }
});

test("hidden: true 的 MCP 已关闭，不从 item.agents 或 applied 带出已启用 Agent", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-mcp-hidden-"));
  try {
    await writeFile(
      path.join(dir, "library.json"),
      JSON.stringify({
        mcp: [
          { name: "off-server", url: "https://off.example.com", hidden: true, agents: ["codex", "claude"] },
          { name: "on-server", url: "https://on.example.com", agents: ["codex"] },
        ],
        applied: { claude: { mcp: ["off-server"] } },
      }),
      "utf8",
    );
    const snapshot = await getMcpSnapshot({ configDir: dir, agentFilter: { keepMcp: () => true } });
    const off = snapshot.servers.find((s) => s.name === "off-server");
    assert.equal(off.hidden, true);
    assert.deepEqual(off.agents, []);
    assert.deepEqual(snapshot.summary.agents, ["codex"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});