import { readFile } from "node:fs/promises";
import path from "node:path";

import { getMagpieConfigDir } from "./config.js";
import { createAgentFilter } from "./agent-filter.js";
import { displayNoteText, writeLibraryNote } from "./library-note.js";

const LIBRARY_FILE = "library.json";
export const MCP_NOTE_MAX_LENGTH = 200;

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

function cleanText(value, maxLength = 300) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}



function normalizeList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    const text = cleanText(item, 60);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

/** 只保留协议 + 主机 + 路径，去掉用户信息、查询串和片段，避免把 URL 里的凭据带出去。 */
function sanitizeUrl(raw) {
  const text = cleanText(raw, 600);
  if (!text) return "";
  try {
    const url = new URL(text);
    return `${url.origin}${url.pathname}`;
  } catch {
    return text.split("?")[0].split("#")[0];
  }
}

function pickIcon(raw, item, name) {
  const icons = raw?.icons && typeof raw.icons === "object" ? raw.icons : null;
  if (!icons) return "";
  const isUsable = (value) =>
    typeof value === "string" && /^(https?:\/\/|data:image\/)/i.test(value.trim());
  const keys = [item.url, name, item.title, name.replace(/-/g, " ")].filter(Boolean);
  for (const key of keys) {
    const value = icons[key];
    if (isUsable(value)) return value.trim().slice(0, 600);
  }
  // 模糊匹配：icons 的 key 用空格分词且包含 Skill / 服务器名里的所有词（如 magpie-artifacts → "magpie mcp artifacts"）。
  const tokens = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.length) {
    for (const [key, value] of Object.entries(icons)) {
      if (!isUsable(value)) continue;
      const keyTokens = String(key).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      if (tokens.every((token) => keyTokens.includes(token))) {
        return value.trim().slice(0, 600);
      }
    }
  }
  return "";
}

/**
 * 只保留 MCP 服务器的展示字段：名称、传输方式、脱敏 URL / 命令、已启用 Agent、备注、图标与来源标记。
 * 不返回 headers（可能含 API Key）、args 等敏感或无关字段；agents 缺失时退回 applied 里各 Agent 已启用的列表。
 */
export function sanitizeMcpLibrary(raw, { keepAgent } = {}) {
  const list = Array.isArray(raw?.mcp) ? raw.mcp : [];
  const applied = raw?.applied && typeof raw.applied === "object" ? raw.applied : {};

  const appliedByServer = new Map();
  for (const [agent, info] of Object.entries(applied)) {
    for (const name of normalizeList(info?.mcp)) {
      if (!appliedByServer.has(name)) appliedByServer.set(name, []);
      appliedByServer.get(name).push(agent);
    }
  }

  const servers = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const name = cleanText(item.name, 120);
    if (!name) continue;
    const transport =
      cleanText(item.transport, 16).toLowerCase() || (item.url ? "http" : "stdio");
    const hidden = Boolean(item.hidden);
    const agents = hidden
      ? []
      : normalizeList([
          ...(Array.isArray(item.agents) ? item.agents : []),
          ...(appliedByServer.get(name) || []),
        ]).filter((id) => (keepAgent ? keepAgent(id, name) : true));
    servers.push({
      name,
      transport,
      url: transport === "http" ? sanitizeUrl(item.url) : "",
      command: transport === "stdio" ? cleanText(item.command, 260) : "",
      agents,
      note: displayNoteText(item.note, MCP_NOTE_MAX_LENGTH),
      icon: pickIcon(raw, item, name),
      local: Boolean(item.local),
      hidden,
      plugin: cleanText(item.plugin, 120),
    });
  }
  servers.sort((a, b) => a.name.localeCompare(b.name, "en"));

  const agentSet = new Set();
  for (const server of servers) for (const agent of server.agents) agentSet.add(agent);
  let http = 0;
  let stdio = 0;
  let local = 0;
  let hidden = 0;
  for (const server of servers) {
    if (server.transport === "http") http += 1;
    else if (server.transport === "stdio") stdio += 1;
    if (server.local) local += 1;
    if (server.hidden) hidden += 1;
  }

  return {
    servers,
    summary: {
      total: servers.length,
      http,
      stdio,
      other: servers.length - http - stdio,
      local,
      hidden,
      agents: [...agentSet].sort((a, b) => a.localeCompare(b, "en")),
    },
  };
}

/**
 * 修改 magpie 配置目录 library.json 中某个 MCP 服务器的备注（note 字段）。
 * 只改目标服务器的 note，其余字段与文件缩进风格保持不变；空备注会删除 note 字段。
 */
export async function updateMcpNote({ name, note, configDir, env = process.env, hooks } = {}) {
  return writeLibraryNote({
    configDir,
    collection: "mcp",
    name,
    note,
    maxLength: MCP_NOTE_MAX_LENGTH,
    env,
    hooks: hooks ?? {},
  });
}

/** 读取 magpie 配置目录中记录的 MCP 服务器（library.json 的 mcp 字段）。 */
export async function getMcpSnapshot({ configDir, env = process.env, homeDir, agentFilter } = {}) {
  const dir = configDir ?? getMagpieConfigDir(env);
  const raw = await readJsonFile(path.join(dir, LIBRARY_FILE));
  const available = Boolean(raw && typeof raw === "object");
  const data = available ? raw : {};
  const filter = agentFilter ?? createAgentFilter({
    configDir: dir,
    applied: data.applied,
    env,
    ...(homeDir ? { homeDir } : {}),
  });
  const { servers, summary } = sanitizeMcpLibrary(data, { keepAgent: (id) => filter.keepMcp(id) });
  return {
    fetchedAt: new Date().toISOString(),
    available,
    source: { type: "magpie-library", file: LIBRARY_FILE, field: "mcp" },
    summary,
    servers,
  };
}