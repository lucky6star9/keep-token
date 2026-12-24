import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as entry from "../index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = entry.default;

test("入口只导出 default，不额外导出会被 magpie 当作插件调用的函数", () => {
  assert.deepEqual(Object.keys(entry), ["default"]);
  assert.equal("auth" in plugin, false);
  assert.equal("config" in plugin, false);
  assert.equal("provider" in plugin, false);
  assert.equal("chat.headers" in plugin, false);
});

test("默认导出保留页面服务入口与插件 id", () => {
  assert.equal(plugin.id, "keep-token-magpie");
  assert.equal(typeof plugin.server, "function");
});

test("package.json 使用看板名称且不包含占位供应商关键词", async () => {
  const pkg = JSON.parse(await readFile(path.join(here, "..", "package.json"), "utf8"));
  assert.equal(pkg.magpie.name, "KEEP-看板");
  assert.equal(pkg.keywords.includes("magpie-page"), true);
  assert.equal(pkg.keywords.includes("acme"), false);
  assert.equal(pkg.keywords.includes("opencode"), false);
});

test("package.json 的 magpie.icon 与 page/icon.png 是同一个蓝色 K 图标", async () => {
  const pkg = JSON.parse(await readFile(path.join(here, "..", "package.json"), "utf8"));
  const icon = pkg.magpie.icon;
  assert.match(icon, /^data:image\/png;base64,/);
  const bytes = Buffer.from(icon.slice("data:image/png;base64,".length), "base64");
  const png = await readFile(path.join(here, "..", "page", "icon.png"));
  assert.equal(bytes.equals(png), true);
});