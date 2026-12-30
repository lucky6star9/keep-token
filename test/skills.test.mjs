import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { startServer } from "../server.mjs";
import { getSkillsSnapshot, parseSkillFrontmatter, sanitizeLibrary, updateSkillNote } from "../src/balance/skills.js";
import { createAgentFilter, readHiddenAgents } from "../src/balance/agent-filter.js";

const libraryFixture = {
  instructions: { agents: [], sets: [{ id: "default", on: true }], each: true },
  mcp: [{ name: "secret-mcp", headers: { "X-Api-Key": "should-not-leak" } }],
  icons: { big: "data:image/png;base64,AAAA" },
  applied: { claude: { skills: ["zeta-skill"] } },
  skills: [
    {
      name: "zeta-skill",
      source: { kind: "github", repo: "someone/zeta", path: "skills/zeta", headers: { auth: "x" } },
      agents: ["codex", "opencode", "codex"],
      commit: "1234567890abcdef1234567890abcdef12345678",
      hash: "ffff",
      own: "ffff",
      note: "  演示备注  ",
      files: { "SKILL.md": "c2VjcmV0" },
      left: ["big.bin"],
    },
    {
      name: "alpha-skill",
      home: { dir: "C:\\Users\\demo\\.agents\\skills\\alpha-skill", entries: [] },
      agents: ["workbuddy"],
    },
    {
      name: "beta-skill",
      source: { kind: "folder", dir: "D:\\skills\\beta-skill" },
      agents: [],
      note: "x".repeat(600),
    },
    { name: "gamma-skill", source: { kind: "gitlab", repo: "a/b" }, agents: ["codex"] },
    { name: "  ", agents: ["codex"] },
    null,
  ],
};

test("Skills 与 MCP 服务器同处数据看板下方的独立容器，通过标签切换显示", async () => {
  const html = await readFile(new URL("../ui/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /data-tab="skills"/);
  assert.doesNotMatch(html, /data-panel="skills"/);
  const boardIndex = html.indexOf('class="dashboard capability-board"');
  const dashboardIndex = html.indexOf('class="dashboard"');
  assert.ok(boardIndex > dashboardIndex, "Skills / MCP 容器应在数据看板之后");
  const section = html.slice(boardIndex, html.indexOf("</section>", boardIndex));
  assert.match(section, /id="capabilityTabs"[^>]*role="tablist"/);
  assert.match(section, /data-capability-tab="skills"[\s\S]*?data-capability-tab="mcp"/);
  assert.match(
    section,
    /data-capability-panel="skills"[\s\S]*?id="skillsMeta"[\s\S]*?id="skillsList"[\s\S]*?data-capability-panel="mcp"[^>]*hidden[\s\S]*?id="mcpMeta"[\s\S]*?id="mcpList"/,
  );
  const appJs = await readFile(new URL("../ui/app.js", import.meta.url), "utf8");
  assert.match(appJs, /function createSkillEditButton\(/);
  assert.match(appJs, /\["技能", "来源", "已启用 Agent", "备注", "操作"\]/);
  assert.match(appJs, /function openSkillDetailModal\(/);
  assert.match(appJs, /skill-detail-dialog/);
  assert.match(appJs, /createSkillDetailIcon\(/);
  assert.match(appJs, /skill\.description/);
  assert.match(appJs, /buildLocalDirValue\(/);
  assert.match(appJs, /copyTextToClipboard\(/);
  assert.match(appJs, /openSkillSource\(/);
  assert.match(appJs, /createRoundIconButton\("copy"/);
  assert.match(appJs, /createRoundIconButton\(\s*"external"/);
  assert.match(appJs, /\/api\/skills\/open/);
  assert.doesNotMatch(appJs, /电脑上的地址/);
  assert.match(appJs, /\/api\/skills\/note/);
  assert.doesNotMatch(appJs, /startEditSkillNote|skill-note-btn|skill-note-input/);
});

test("sanitizeLibrary 只保留 Skill 元数据并按名称排序", () => {
  const { skills, summary } = sanitizeLibrary(libraryFixture);
  assert.deepEqual(
    skills.map((skill) => skill.name),
    ["alpha-skill", "beta-skill", "gamma-skill", "zeta-skill"],
  );

  const zeta = skills.find((skill) => skill.name === "zeta-skill");
  assert.deepEqual(zeta.source, { kind: "github", repo: "someone/zeta", path: "skills/zeta" });
  assert.deepEqual(zeta.agents, ["codex", "opencode"]);
  assert.equal(zeta.note, "演示备注");
  assert.equal(zeta.commit, "1234567890abcdef1234567890abcdef12345678");
  for (const hidden of ["files", "left", "hash", "own", "headers"]) {
    assert.equal(hidden in zeta || hidden in zeta.source, false);
  }

  const alpha = skills.find((skill) => skill.name === "alpha-skill");
  assert.deepEqual(alpha.source, { kind: "home", dir: "C:\\Users\\demo\\.agents\\skills\\alpha-skill" });
  assert.equal(alpha.note, "");

  const beta = skills.find((skill) => skill.name === "beta-skill");
  assert.deepEqual(beta.source, { kind: "folder", dir: "D:\\skills\\beta-skill" });
  assert.equal(beta.note.length, 200);

  const gamma = skills.find((skill) => skill.name === "gamma-skill");
  assert.deepEqual(gamma.source, { kind: "other", detail: "gitlab" });

  assert.equal(summary.total, 4);
  assert.equal(summary.github, 1);
  assert.equal(summary.home, 1);
  assert.equal(summary.folder, 1);
  assert.equal(summary.local, 2);
  assert.equal(summary.other, 1);
  assert.deepEqual(summary.agents, ["codex", "opencode", "workbuddy"]);
});

test("getSkillsSnapshot 读取配置目录的 library.json，缺失时返回空列表", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-skills-"));
  try {
    const empty = await getSkillsSnapshot({ configDir: dir });
    assert.equal(empty.available, false);
    assert.deepEqual(empty.skills, []);
    assert.equal(empty.summary.total, 0);

    await writeFile(path.join(dir, "library.json"), JSON.stringify(libraryFixture), "utf8");
    const snapshot = await getSkillsSnapshot({ configDir: dir });
    assert.equal(snapshot.available, true);
    assert.equal(snapshot.source.type, "magpie-library");
    assert.equal(snapshot.skills.length, 4);
    assert.equal(snapshot.skills.find((s) => s.name === "alpha-skill").localPath, "");
    assert.equal(snapshot.skills.find((s) => s.name === "zeta-skill").localPath, "");

    await mkdir(path.join(dir, "library", "skills", "zeta-skill"), { recursive: true });
    await writeFile(
      path.join(dir, "library", "skills", "zeta-skill", "SKILL.md"),
      '---\nname: zeta-skill\ndescription: >\n  Toolkit for styling artifacts.\n  Works on slides and docs.\nlicense: MIT\n---\n\n# Zeta\n',
      "utf8",
    );
    const withLocal = await getSkillsSnapshot({ configDir: dir });
    const zeta = withLocal.skills.find((s) => s.name === "zeta-skill");
    assert.equal(zeta.localPath, path.join(dir, "library", "skills", "zeta-skill"));
    assert.equal(zeta.description, "Toolkit for styling artifacts. Works on slides and docs.");
    assert.equal(zeta.license, "MIT");
    const text = JSON.stringify(snapshot);
    assert.equal(text.includes("should-not-leak"), false);
    assert.equal(text.includes("c2VjcmV0"), false);
    assert.equal(text.includes("data:image/png"), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function request(port, pathname, { headers = {}, method = "GET", body } = {}) {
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
    req.end(body);
  });
}

test("parseSkillFrontmatter 解析单行引号、折叠与竖线多行描述", () => {
  const single = parseSkillFrontmatter('---\nname: demo\ndescription: "Hello \\"world\\": demo"\nlicense: MIT\n---\n');
  assert.equal(single.description, 'Hello "world": demo');
  assert.equal(single.license, "MIT");

  const folded = parseSkillFrontmatter("---\nname: demo\ndescription: >-\n  line one\n  line two\n---\n");
  assert.equal(folded.description, "line one line two");

  const literal = parseSkillFrontmatter("---\nname: demo\ndescription: |\n  line one\n  line two\n---\n");
  assert.equal(literal.description, "line one\nline two");

  const plain = parseSkillFrontmatter("---\nname: demo\ndescription: Plain text description\n---\n");
  assert.equal(plain.description, "Plain text description");
  assert.equal(plain.license, "");

  assert.deepEqual(parseSkillFrontmatter("no frontmatter"), { description: "", license: "" });
});

test("updateSkillNote 只修改目标 Skill 的 note 并保持其余内容不变", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-skill-note-"));
  const file = path.join(dir, "library.json");
  try {
    const raw = `${JSON.stringify({ mcp: [{ name: "keep-me" }], skills: libraryFixture.skills }, null, 2)}\n`;
    await writeFile(file, raw, "utf8");

    const saved = await updateSkillNote({ configDir: dir, name: "zeta-skill", note: "  新备注  " });
    assert.deepEqual(saved, { name: "zeta-skill", note: "新备注" });
    let next = await readFile(file, "utf8");
    assert.ok(next.endsWith("\n"));
    assert.match(next, /\n  "mcp":/);
    const parsed = JSON.parse(next);
    assert.equal(parsed.skills.find((s) => s.name === "zeta-skill").note, "新备注");
    assert.deepEqual(parsed.mcp, [{ name: "keep-me" }]);
    assert.equal(parsed.skills.find((s) => s.name === "alpha-skill").note, undefined);

    // 与 magpie checkNote 一致：折叠换行与连续空白成单行
    const multiline = await updateSkillNote({ configDir: dir, name: "zeta-skill", note: "  第一行\n\n  第二行   第三行  " });
    assert.deepEqual(multiline, { name: "zeta-skill", note: "第一行 第二行 第三行" });

    // 按 Unicode 字符（rune）计 200：200 个 emoji 可写可完整显示，201 个拒绝
    const emojiNote = "😀".repeat(200);
    await updateSkillNote({ configDir: dir, name: "zeta-skill", note: emojiNote });
    const emojiSnap = await getSkillsSnapshot({ configDir: dir });
    assert.equal(emojiSnap.skills.find((s) => s.name === "zeta-skill").note, emojiNote);
    await assert.rejects(
      () => updateSkillNote({ configDir: dir, name: "zeta-skill", note: "😀".repeat(201) }),
      (err) => err.status === 400,
    );

    // 清空备注会删除 note 字段
    await updateSkillNote({ configDir: dir, name: "zeta-skill", note: "   " });
    next = await readFile(file, "utf8");
    assert.equal("note" in JSON.parse(next).skills.find((s) => s.name === "zeta-skill"), false);

    await assert.rejects(() => updateSkillNote({ configDir: dir, name: "nope", note: "x" }), (err) => err.status === 404);
    await assert.rejects(() => updateSkillNote({ configDir: dir, name: "", note: "x" }), (err) => err.status === 400);
    await assert.rejects(
      () => updateSkillNote({ configDir: dir, name: "zeta-skill", note: "x".repeat(401) }),
      (err) => err.status === 400,
    );
    await assert.rejects(() => updateSkillNote({ configDir: dir, name: "zeta-skill", note: 123 }), (err) => err.status === 400);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("页面服务：/api/skills/note 需要口令并写回 library.json", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-skill-note-api-"));
  const file = path.join(dir, "library.json");
  await writeFile(file, JSON.stringify({ skills: libraryFixture.skills }, null, 2), "utf8");
  const info = await startServer({ port: 0, configDir: dir });
  const post = (body, headers) =>
    new Promise((resolve, reject) => {
      const payload = JSON.stringify(body);
      const req = http.request(
        {
          host: "127.0.0.1",
          port: info.port,
          path: "/api/skills/note",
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
    const noAuth = await post({ name: "alpha-skill", note: "x" }, {});
    assert.equal(noAuth.status, 401);

    const ok = await post({ name: "alpha-skill", note: "来自看板" }, { "x-plugin-key": info.pageKey });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, name: "alpha-skill", note: "来自看板" });
    assert.equal(JSON.parse(await readFile(file, "utf8")).skills.find((s) => s.name === "alpha-skill").note, "来自看板");

    const missing = await post({ name: "nope", note: "x" }, { "x-plugin-key": info.pageKey });
    assert.equal(missing.status, 404);

    const getRes = await request(info.port, "/api/skills/note", { headers: { "x-plugin-key": info.pageKey } });
    assert.equal(getRes.status, 405);
  } finally {
    await info.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("页面服务：/api/skills/open 按来源打开 Git 地址或本地目录", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-skill-open-"));
  const localDir = path.join(dir, "my-local-skill");
  await mkdir(localDir, { recursive: true });
  const opened = [];
  const fixture = {
    skills: [
      {
        name: "zeta-skill",
        source: { kind: "github", repo: "someone/zeta", path: "skills/zeta" },
        agents: ["codex"],
      },
      {
        name: "local-skill",
        source: { kind: "folder", dir: localDir },
        agents: [],
      },
    ],
  };
  await writeFile(path.join(dir, "library.json"), JSON.stringify(fixture, null, 2), "utf8");
  const info = await startServer({
    port: 0,
    configDir: dir,
    openBrowser: async (url) => opened.push(["browser", url]),
    openFolder: async (folder) => opened.push(["folder", folder]),
  });
  const postOpen = (body, headers = {}) =>
    new Promise((resolve, reject) => {
      const payload = JSON.stringify(body);
      const req = http.request(
        {
          host: "127.0.0.1",
          port: info.port,
          path: "/api/skills/open",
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
    const noAuth = await postOpen({ name: "zeta-skill" });
    assert.equal(noAuth.status, 401);

    const gh = await postOpen({ name: "zeta-skill" }, { "x-plugin-key": info.pageKey });
    assert.equal(gh.status, 200);
    assert.deepEqual(await gh.json(), {
      ok: true,
      type: "github",
      target: "https://github.com/someone/zeta/tree/HEAD/skills/zeta",
    });

    const local = await postOpen({ name: "local-skill" }, { "x-plugin-key": info.pageKey });
    assert.equal(local.status, 200);
    assert.deepEqual(await local.json(), { ok: true, type: "local", target: localDir });

    assert.deepEqual(opened, [
      ["browser", "https://github.com/someone/zeta/tree/HEAD/skills/zeta"],
      ["folder", localDir],
    ]);

    const missing = await postOpen({ name: "nope" }, { "x-plugin-key": info.pageKey });
    assert.equal(missing.status, 404);
    const noName = await postOpen({}, { "x-plugin-key": info.pageKey });
    assert.equal(noName.status, 400);

    const getRes = await request(info.port, "/api/skills/open", { headers: { "x-plugin-key": info.pageKey } });
    assert.equal(getRes.status, 405);
  } finally {
    await info.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("页面服务：/api/skills 需要口令并返回 Skill 摘要", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-skills-api-"));
  await writeFile(path.join(dir, "library.json"), JSON.stringify(libraryFixture), "utf8");
  const info = await startServer({ port: 0, configDir: dir });
  try {
    const noAuth = await request(info.port, "/api/skills");
    assert.equal(noAuth.status, 401);

    const wrongMethod = await request(info.port, "/api/skills", {
      method: "POST",
      headers: { "x-plugin-key": info.pageKey },
    });
    assert.equal(wrongMethod.status, 405);

    const ok = await request(info.port, "/api/skills", {
      headers: { "x-plugin-key": info.pageKey },
    });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.available, true);
    assert.equal(body.summary.total, 4);
    assert.equal(body.skills[0].name, "alpha-skill");
  } finally {
    await info.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getSkillsSnapshot 过滤隐藏 Agent、卸载残留与无残留勾选，同时更新 summary.agents", async () => {
  const configDir = await mkdtemp(path.join(os.tmpdir(), "magpie-skills-filter-cfg-"));
  const homeDir = await mkdtemp(path.join(os.tmpdir(), "magpie-skills-filter-home-"));
  try {
    await writeFile(path.join(configDir, "settings.json"), JSON.stringify({ agentsHidden: ["claude"] }), "utf8");
    const raw = {
      applied: {
        workbuddy: { skills: ["s1"] },
        cursor: { skills: [] },
      },
      skills: [
        { name: "s1", agents: ["codex", "claude", "commandcode", "workbuddy", "cursor"] },
        { name: "s2", agents: ["commandcode", "codex"] },
      ],
    };
    await writeFile(path.join(configDir, "library.json"), JSON.stringify(raw), "utf8");

    // codex 的 s1 直接落在技能目录（即使 applied 未记录）；commandcode 的 s2 目录残留仍在
    await mkdir(path.join(homeDir, ".codex", "skills", "s1"), { recursive: true });
    await mkdir(path.join(homeDir, ".codex", "skills", "s2"), { recursive: true });
    await mkdir(path.join(homeDir, ".workbuddy"), { recursive: true });
    await mkdir(path.join(homeDir, ".cursor"), { recursive: true });
    await mkdir(path.join(homeDir, ".commandcode", "skills", "s2"), { recursive: true });

    const snapshot = await getSkillsSnapshot({ configDir, homeDir });
    const s1 = snapshot.skills.find((s) => s.name === "s1");
    const s2 = snapshot.skills.find((s) => s.name === "s2");
    // cursor 虽然 ~/.cursor 目录还在，但 applied 无 s1 记录且磁盘也没有该技能目录，属于残留勾选
    assert.deepEqual(s1.agents, ["codex", "workbuddy"]);
    assert.deepEqual(s2.agents, ["commandcode", "codex"]);
    assert.deepEqual(snapshot.summary.agents, ["codex", "commandcode", "workbuddy"]);

    // 卸载 Agent 连最后的技能目录也删掉后，对应项不再显示
    await rm(path.join(homeDir, ".commandcode"), { recursive: true, force: true });
    const afterCleanup = await getSkillsSnapshot({ configDir, homeDir });
    assert.deepEqual(afterCleanup.skills.find((s) => s.name === "s2").agents, ["codex"]);
  } finally {
    await rm(configDir, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  }
});

test("updateSkillNote 并发写入冲突时重读最新快照重放 note，不覆盖 magpie 同时写入的改动", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-note-cas-"));
  const file = path.join(dir, "library.json");
  try {
    await writeFile(file, JSON.stringify({
      version: 1,
      skills: [{ name: "alpha-skill", note: "旧备注" }, { name: "beta-skill", note: "原值" }],
    }, null, 2) + "\n", "utf8");

    const saved = await updateSkillNote({
      configDir: dir,
      name: "alpha-skill",
      note: "新备注",
      hooks: {
        beforeWrite: async (attempt) => {
          if (attempt !== 0) return;
          // 模拟插件读取后 magpie 后台同步先写了文件
          const concurrent = JSON.parse(await readFile(file, "utf8"));
          concurrent.lastSyncAt = "2026-12-30T10:00:00Z";
          concurrent.skills[1].note = "magpie 写入的备注";
          await writeFile(file, JSON.stringify(concurrent, null, 2) + "\n", "utf8");
        },
      },
    });
    assert.deepEqual(saved, { name: "alpha-skill", note: "新备注" });
    const finalDoc = JSON.parse(await readFile(file, "utf8"));
    assert.equal(finalDoc.lastSyncAt, "2026-12-30T10:00:00Z");
    assert.equal(finalDoc.skills[1].note, "magpie 写入的备注");
    assert.equal(finalDoc.skills[0].note, "新备注");

    // 持续冲突时最多重试后返回 409，且不留下 .tmp 残留文件
    await assert.rejects(
      () => updateSkillNote({
        configDir: dir,
        name: "alpha-skill",
        note: "永远冲突",
        hooks: {
          beforeWrite: async () => {
            const cur = JSON.parse(await readFile(file, "utf8"));
            cur.touch = `${Date.now()}-${Math.random()}`;
            await writeFile(file, JSON.stringify(cur), "utf8");
          },
        },
      }),
      (err) => err.status === 409,
    );
    assert.deepEqual((await readdir(dir)).filter((n) => n.endsWith(".tmp")), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Skill source 保留 github ref 与 git 来源字段，打开链接使用 ref 与安全 git URL", async () => {
  const clean = sanitizeLibrary({
    skills: [
      { name: "gh-ref", source: { kind: "github", repo: "org/repo", path: "a/b", ref: "release/1.0", headers: { secret: 1 } } },
      { name: "git-src", source: { kind: "git", repo: "git@github.com:org/git-repo.git", ref: "v2.0.0", path: "skills/demo" } },
    ],
  });
  assert.deepEqual(clean.skills.find((s) => s.name === "gh-ref").source, {
    kind: "github", repo: "org/repo", path: "a/b", ref: "release/1.0",
  });
  assert.deepEqual(clean.skills.find((s) => s.name === "git-src").source, {
    kind: "git", repo: "git@github.com:org/git-repo.git", path: "skills/demo", ref: "v2.0.0",
  });
  assert.equal(clean.summary.other, 1);

  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-open-ref-"));
  try {
    await writeFile(path.join(dir, "library.json"), JSON.stringify({
      skills: [
        { name: "gh-ref", source: { kind: "github", repo: "org/repo", path: "a/b", ref: "release/1.0" } },
        { name: "git-src", source: { kind: "git", repo: "git@github.com:org/git-repo.git", ref: "v2.0.0", path: "skills/demo" } },
        { name: "git-ssh-web", source: { kind: "git", repo: "ssh://git@git.example.com/org/web.git" } },
      ],
    }), "utf8");
    const opened = [];
    const info = await startServer({ port: 0, configDir: dir, openBrowser: async (u) => opened.push(u) });
    try {
      const openOne = (name) => request(info.port, "/api/skills/open", {
        method: "POST",
        headers: { "x-plugin-key": info.pageKey, "content-type": "application/json" },
        body: JSON.stringify({ name }),
      }).then(async (r) => ({ status: r.status, body: await r.json() }));
      const r1 = await openOne("gh-ref");
      assert.equal(r1.status, 200);
      assert.equal(r1.body.target, "https://github.com/org/repo/tree/release/1.0/a/b");
      const r2 = await openOne("git-src");
      assert.equal(r2.status, 200);
      assert.equal(r2.body.type, "git");
      assert.equal(r2.body.target, "https://github.com/org/git-repo/tree/v2.0.0/skills/demo");
      const r3 = await openOne("git-ssh-web");
      assert.equal(r3.status, 200);
      assert.equal(r3.body.target, "https://git.example.com/org/web");
      assert.equal(opened.length, 3);
    } finally {
      await info.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("offHere 或 dangling 的 Skill 不把 s.agents 当成已启用", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-skills-offhere-"));
  try {
    await writeFile(
      path.join(dir, "library.json"),
      JSON.stringify({
        skills: [
          { name: "off-skill", offHere: true, agents: ["codex"] },
          { name: "dangling-skill", dangling: true, agents: ["claude"] },
          { name: "on-skill", agents: ["codex", "workbuddy"] },
        ],
      }),
      "utf8",
    );
    const snapshot = await getSkillsSnapshot({ configDir: dir, agentFilter: { keepSkill: () => true } });
    const byName = Object.fromEntries(snapshot.skills.map((s) => [s.name, s]));
    assert.deepEqual(byName["off-skill"].agents, []);
    assert.equal(byName["off-skill"].offHere, true);
    assert.deepEqual(byName["dangling-skill"].agents, []);
    assert.deepEqual(byName["on-skill"].agents, ["codex", "workbuddy"]);
    assert.deepEqual(snapshot.summary.agents, ["codex", "workbuddy"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("agent-filter 容错与路径覆盖：settings 缺失不隐藏，环境变量目录生效", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "magpie-agent-filter-"));
  try {
    assert.equal(readHiddenAgents(path.join(dir, "missing")).size, 0);
    await writeFile(path.join(dir, "settings.json"), "{bad json", "utf8");
    assert.equal(readHiddenAgents(dir).size, 0);

    const customCodex = path.join(dir, "custom-codex-home");
    await mkdir(path.join(customCodex, "skills", "custom-skill"), { recursive: true });
    const filter = createAgentFilter({
      configDir: dir,
      homeDir: path.join(dir, "home"),
      env: { CODEX_HOME: customCodex },
      applied: {},
    });
    assert.equal(filter.keepSkill("codex", "custom-skill"), true);
    assert.equal(filter.keepSkill("claude", "custom-skill"), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});