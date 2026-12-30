import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { getMagpieConfigDir } from "./config.js";

const MAX_WRITE_ATTEMPTS = 4;

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** 与 magpie checkNote 一致：折叠所有连续空白为单空格单行。 */
export function normalizeNoteText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim();
}

export function displayNoteText(value, maxLength) {
  return Array.from(normalizeNoteText(value)).slice(0, maxLength).join("");
}

/**
 * 写入 library.json 中某个 Skill 或 MCP 的 note。
 * magpie 后台同步也可能改写同一文件，因此在替换前做内容快照比对；
 * 若发现文件已被外部更新，重新读取最新内容并只重放本次 note 修改，最多尝试 4 次。
 * hooks.beforeRename 仅供测试注入并发写入。
 */
export async function writeLibraryNote({
  configDir,
  collection,
  name,
  note,
  maxLength,
  env = process.env,
  hooks = {},
}) {
  const itemName = typeof name === "string" ? name.trim().slice(0, 120) : "";
  if (!itemName) {
    throw httpError(400, collection === "skills" ? "缺少 Skill 名称" : "缺少 MCP 服务器名称");
  }
  if (note !== undefined && note !== null && typeof note !== "string") {
    throw httpError(400, "备注必须是文本");
  }
  const trimmed = typeof note === "string" ? normalizeNoteText(note) : "";
  if (Array.from(trimmed).length > maxLength) {
    throw httpError(400, `备注最多 ${maxLength} 个字符`);
  }

  const dir = configDir ?? getMagpieConfigDir(env);
  const file = path.join(dir, "library.json");

  const buildNext = (raw) => {
    let library;
    try {
      library = JSON.parse(raw);
    } catch {
      throw httpError(500, "library.json 不是有效的 JSON，未做修改");
    }
    if (!library || typeof library !== "object" || !Array.isArray(library[collection])) {
      throw httpError(404, collection === "skills" ? "library.json 中没有 Skill 记录" : "library.json 中没有 MCP 服务器记录");
    }
    const target = library[collection].find(
      (entry) => entry && typeof entry === "object" && typeof entry.name === "string" && entry.name.trim().slice(0, 120) === itemName,
    );
    if (!target) {
      throw httpError(404, collection === "skills" ? `Skill「${itemName}」不存在` : `MCP 服务器「${itemName}」不存在`);
    }

    if (trimmed) target.note = trimmed;
    else delete target.note;

    const indent = raw.includes("\n") ? 2 : 0;
    const text = `${JSON.stringify(library, null, indent)}${raw.endsWith("\n") ? "\n" : ""}`;
    return text;
  };

  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    let raw;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      throw httpError(404, "未找到 magpie 的 library.json");
    }
    const next = buildNext(raw);

    if (typeof hooks.beforeWrite === "function") await hooks.beforeWrite(attempt);

    // 写完临时文件后再确认原文件内容未变；不一致则丢弃本次临时文件并基于最新快照重试
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await writeFile(tmp, next, "utf8");
    let latest = null;
    try {
      latest = await readFile(file, "utf8");
    } catch {
      latest = null;
    }
    if (latest !== raw) {
      await unlink(tmp).catch(() => {});
      continue;
    }

    try {
      await rename(tmp, file);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    return { name: itemName, note: trimmed };
  }

  throw httpError(409, "library.json 正在被 magpie 更新，请稍后重试");
}
