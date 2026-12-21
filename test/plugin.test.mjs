import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import plugin, { KeepTokenRemindPlugin } from "../index.js";

const here = path.dirname(fileURLToPath(import.meta.url));

test("插件只提供页面服务，不注册占位供应商登录", async () => {
  const hooks = await KeepTokenRemindPlugin({ magpie: {} }, {});
  assert.deepEqual(hooks, {});
  assert.equal("auth" in hooks, false);
  assert.equal("config" in hooks, false);
  assert.equal("provider" in hooks, false);
  assert.equal("chat.headers" in hooks, false);
});

test("默认导出保留页面服务入口与插件 id", () => {
  assert.equal(plugin.id, "keep-token-magpie");
  assert.equal(typeof plugin.server, "function");
});

test("package.json 使用看板名称且不包含占位供应商关键词", async () => {
  const pkg = JSON.parse(await readFile(path.join(here, "..", "package.json"), "utf8"));
  assert.equal(pkg.magpie.name, "KEEP-看板");
  assert.equal(pkg.keywords.includes("acme"), false);
  assert.equal(pkg.keywords.includes("opencode"), false);
});