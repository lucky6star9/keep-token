import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  applyCheckins,
  buildCheckinIndex,
  describeCheckin,
  loadCheckinIndex,
  todayString,
} from "../src/balance/checkin.js";

const TODAY = "2026-12-21";

const logins = [
  { id: "a1", agent: "plugin:workbuddy", home: "workbuddy", user: "陈🌟🌟" },
  { id: "a2", agent: "plugin:workbuddy", home: "workbuddy#lupc7l", user: "🌀🌀" },
  { id: "a3", agent: "plugin:monkeycode", home: "monkeycode", user: "🌀🌀" },
  { id: "a4", agent: "raccoon", home: "raccoon", user: "Raccoon-pu" },
  { id: "a5", agent: "plugin:qoder-cn", home: "qoder-cn", user: "qoder" },
  { id: "a6", agent: "codex", home: "", user: "lucky6star9@foxmail.com" },
];

const checkins = {
  "workbuddy|workbuddy": { day: TODAY, at: `${TODAY}T00:00:44+08:00`, outcome: "claimed", credit: 100, streak: 75 },
  "workbuddy|workbuddy#lupc7l": { day: TODAY, at: `${TODAY}T00:00:45+08:00`, outcome: "claimed", credit: 100, streak: 34 },
  "monkeycode|monkeycode": { day: TODAY, at: `${TODAY}T00:00:46+08:00`, outcome: "claimed", credit: 100 },
  "raccoon|raccoon": { day: "2026-12-18", at: "2026-12-18T00:00:46+08:00", outcome: "captcha" },
  "qoder-cn|qoder-cn": { day: "2026-11-19", at: "2026-11-19T00:00:46+08:00", outcome: "inactive" },
};

const index = buildCheckinIndex({ checkins, logins });

test("按 home 与账号名建立索引，忽略 plugin: 前缀", () => {
  assert.equal(index.byRef.get("workbuddy|workbuddy#lupc7l").streak, 34);
  assert.equal(index.byUser.get("workbuddy|🌀🌀").credit, 100);
  assert.equal(index.byUser.get("raccoon|Raccoon-pu").outcome, "captcha");
});

test("今日已领取判定为已签到，并保留积分与连续天数", () => {
  const result = describeCheckin({ provider: "workbuddy", user: "陈🌟🌟" }, index, TODAY);
  assert.equal(result.status, "done");
  assert.equal(result.credit, 100);
  assert.equal(result.streak, 75);
  assert.equal(result.outcome, "claimed");
});

test("同供应商多个账号按账号名区分，不会互相串号", () => {
  const first = describeCheckin({ provider: "workbuddy", user: "陈🌟🌟" }, index, TODAY);
  const second = describeCheckin({ provider: "workbuddy", user: "🌀🌀" }, index, TODAY);
  assert.equal(first.streak, 75);
  assert.equal(second.streak, 34);
});

test("验证码映射为待验证，历史失败记录在今天算未签到且保留原因", () => {
  const manual = describeCheckin({ provider: "raccoon", user: "Raccoon-pu" }, index, "2026-12-18");
  assert.equal(manual.status, "manual");
  const failedIndex = buildCheckinIndex({
    checkins: { "loomy|loomy": { day: "2026-12-18", outcome: "failed", msg: "缺少网页会话" } },
    logins: [{ agent: "plugin:loomy", home: "loomy", user: "187****9682" }],
  });
  const failed = describeCheckin({ provider: "loomy", user: "187****9682" }, failedIndex, TODAY);
  assert.equal(failed.status, "missing");
  assert.equal(failed.message, "缺少网页会话");
});

test("今天没有记录时算未签到，历史为 inactive 时算无活动", () => {
  assert.equal(describeCheckin({ provider: "raccoon", user: "Raccoon-pu" }, index, TODAY).status, "missing");
  assert.equal(describeCheckin({ provider: "qoder-cn", user: "qoder" }, index, TODAY).status, "inactive");
});

test("没有签到记录的供应商返回 none，home 为空时按供应商兜底", () => {
  assert.equal(describeCheckin({ provider: "codex", user: "lucky6star9@foxmail.com" }, index, TODAY).status, "none");
  assert.equal(describeCheckin({ provider: "unknown" }, index, TODAY).status, "none");
});

test("兜底映射只在该供应商仅有一条签到记录时生效", () => {
  const single = buildCheckinIndex({
    checkins: { "trae-cn|trae-cn": { day: TODAY, outcome: "claimed", credit: 50 } },
    logins: [{ agent: "plugin:trae-cn", home: "trae-cn", user: "LUCKYSTAR" }],
  });
  const result = describeCheckin({ provider: "trae-cn", user: "另一个未匹配账号" }, single, TODAY);
  assert.equal(result.status, "done");
});

test("applyCheckins 不修改原数组元素", () => {
  const accounts = [{ provider: "workbuddy", user: "陈🌟🌟", label: "陈🌟🌟" }];
  const result = applyCheckins(accounts, index, TODAY);
  assert.equal(result[0].checkin.status, "done");
  assert.equal("checkin" in accounts[0], false);
});

test("loadCheckinIndex 能读取真实目录中的两个文件，缺文件时返回空索引", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "keep-checkin-"));
  try {
    await writeFile(path.join(dir, "logins.json"), JSON.stringify(logins), "utf8");
    await writeFile(path.join(dir, "plugin-checkin.json"), JSON.stringify(checkins), "utf8");
    const loaded = await loadCheckinIndex({ configDir: dir });
    assert.equal(describeCheckin({ provider: "monkeycode", user: "🌀🌀" }, loaded, TODAY).status, "done");

    const emptyDir = await mkdtemp(path.join(dir, "empty-"));
    const empty = await loadCheckinIndex({ configDir: emptyDir });
    assert.equal(describeCheckin({ provider: "workbuddy", user: "陈🌟🌟" }, empty, TODAY).status, "none");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("todayString 使用本地日期", () => {
  assert.equal(todayString(new Date(2026, 11, 21, 23, 59)), "2026-12-21");
});

test("按 plugin-providers.json 区分不支持签到与今日未签", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "keep-checkin-cap-"));
  try {
    await writeFile(path.join(dir, "logins.json"), JSON.stringify([
      { agent: "plugin:workbuddy", home: "workbuddy", user: "陈🌟🌟" },
    ]), "utf8");
    await writeFile(path.join(dir, "plugin-checkin.json"), JSON.stringify({}), "utf8");
    await writeFile(path.join(dir, "plugin-providers.json"), JSON.stringify([
      { id: "workbuddy", checkin: true },
      { id: "freepi" },
    ]), "utf8");

    const idx = await loadCheckinIndex({ configDir: dir });
    assert.equal(describeCheckin({ provider: "codex" }, idx, TODAY).status, "unsupported");
    assert.equal(describeCheckin({ provider: "freepi" }, idx, TODAY).status, "unsupported");
    assert.equal(describeCheckin({ provider: "workbuddy", user: "陈🌟🌟" }, idx, TODAY).status, "missing");

    // plugin-providers.json 缺失时退回原有兜底，不误判为不支持
    await rm(path.join(dir, "plugin-providers.json"));
    const fallbackIdx = await loadCheckinIndex({ configDir: dir });
    assert.equal(describeCheckin({ provider: "codex" }, fallbackIdx, TODAY).status, "none");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
