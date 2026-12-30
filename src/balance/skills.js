import { access, readFile } from "node:fs/promises";
import path from "node:path";

import { getMagpieConfigDir } from "./config.js";
import { createAgentFilter } from "./agent-filter.js";
import { displayNoteText, writeLibraryNote } from "./library-note.js";

const LIBRARY_FILE = "library.json";
export const SKILL_NOTE_MAX_LENGTH = 200;

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

function cleanText(value, maxLength = 400) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

/** 把 skill 的来源归一成 github / folder / home / other，不泄露无关字段。 */
function normalizeSource(skill) {
  const source = skill?.source && typeof skill.source === "object" ? skill.source : null;
  const kind = cleanText(source?.kind, 24).toLowerCase();
  if (kind === "github") {
    const out = { kind: "github", repo: cleanText(source?.repo, 160), path: cleanText(source?.path, 200) };
    const ref = cleanText(source?.ref, 120);
    if (ref) out.ref = ref;
    return out;
  }
  if (kind === "git") {
    const out = { kind: "git", repo: cleanText(source?.repo, 300), path: cleanText(source?.path, 200) };
    const ref = cleanText(source?.ref, 120);
    if (ref) out.ref = ref;
    return out;
  }
  if (kind === "folder") {
    return { kind: "folder", dir: cleanText(source?.dir, 320) };
  }
  if (kind) return { kind: "other", detail: kind };
  const homeDir = cleanText(skill?.home?.dir, 320);
  if (homeDir) return { kind: "home", dir: homeDir };
  return { kind: "unknown" };
}

function normalizeAgents(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    const agent = cleanText(item, 60);
    if (!agent || seen.has(agent)) continue;
    seen.add(agent);
    out.push(agent);
  }
  return out;
}

function normalizeSkill(skill, keepAgent) {
  if (!skill || typeof skill !== "object") return null;
  const name = cleanText(skill.name, 120);
  if (!name) return null;
  const offHere = skill.offHere === true || skill.dangling === true;
  return {
    name,
    source: normalizeSource(skill),
    offHere,
    agents: offHere
      ? []
      : normalizeAgents(skill.agents).filter((id) => (keepAgent ? keepAgent(id, name) : true)),
    note: displayNoteText(skill.note, SKILL_NOTE_MAX_LENGTH),
    commit: cleanText(skill.commit, 64),
  };
}

/**
 * 只保留看板需要的 skill 元数据，去掉文件内容、图标、安装包列表等大块数据。
 * 兼容 library.json 与 /v1/magpie/library 两种形态（后者 skills[].files 为 base64 文件内容）。
 */
export function sanitizeLibrary(raw, { keepAgent } = {}) {
  const skills = (Array.isArray(raw?.skills) ? raw.skills : [])
    .map((skill) => normalizeSkill(skill, keepAgent))
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, "en"));

  const counts = { github: 0, home: 0, folder: 0, git: 0, other: 0, unknown: 0 };
  const agents = new Set();
  for (const skill of skills) {
    const kind = skill.source.kind;
    counts[kind] = (counts[kind] ?? 0) + 1;
    for (const agent of skill.agents) agents.add(agent);
  }

  return {
    skills,
    summary: {
      total: skills.length,
      github: counts.github,
      home: counts.home,
      folder: counts.folder,
      local: counts.home + counts.folder,
      other: counts.other + counts.unknown + counts.git,
      agents: [...agents].sort((a, b) => a.localeCompare(b, "en")),
    },
  };
}

/**
 * 修改 magpie 配置目录 library.json 中某个 Skill 的备注（note 字段）。
 * 只改目标 Skill 的 note，其余字段与文件缩进风格保持不变；空备注会删除 note 字段。
 * 通过「写临时文件 + 重命名」原子替换，避免写入中断把 library.json 写坏。
 */
export async function updateSkillNote({ name, note, configDir, env = process.env, hooks } = {}) {
  return writeLibraryNote({
    configDir,
    collection: "skills",
    name,
    note,
    maxLength: SKILL_NOTE_MAX_LENGTH,
    env,
    hooks: hooks ?? {},
  });
}

function parseFrontmatterBlock(lines) {
  const map = new Map();
  let current = null;
  for (const line of lines) {
    const match = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(line);
    if (match) {
      current = { key: match[1], head: match[2].trim(), body: [] };
      map.set(current.key, current);
    } else if (current && (/^\s/.test(line) || line.trim() === "")) {
      current.body.push(line);
    } else if (line.trim() !== "") {
      current = null;
    }
  }
  return map;
}

function decodeFrontmatterText(entry) {
  if (!entry) return "";
  let value = entry.head;
  const blockMatch = /^([>|])([+-]?)\d*$/.exec(value) || /^([>|])[-+]?$/.exec(value);
  if (blockMatch) {
    const style = blockMatch[1];
    const bodyLines = entry.body.map((line) => line.replace(/^\s+/, ""));
    while (bodyLines.length && bodyLines[bodyLines.length - 1].trim() === "") bodyLines.pop();
    if (style === ">") {
      const paragraphs = [];
      let buf = [];
      for (const line of bodyLines) {
        if (line.trim() === "") {
          if (buf.length) paragraphs.push(buf.join(" "));
          buf = [];
        } else buf.push(line.trim());
      }
      if (buf.length) paragraphs.push(buf.join(" "));
      return paragraphs.join("\n").trim();
    }
    return bodyLines.join("\n").trim();
  }
  if (value === "" && entry.body.length) {
    value = entry.body.map((line) => line.trim()).filter(Boolean).join(" ");
  }
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return String(JSON.parse(value)).trim();
    } catch {
      return value.slice(1, -1).trim();
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'").trim();
  }
  return value.trim();
}

/** 读取 SKILL.md frontmatter 中的 description / license（只取需要的字段）。 */
export function parseSkillFrontmatter(text) {
  if (typeof text !== "string") return { description: "", license: "" };
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return { description: "", license: "" };
  const map = parseFrontmatterBlock(match[1].split(/\r?\n/));
  const description = decodeFrontmatterText(map.get("description"));
  const license = decodeFrontmatterText(map.get("license"));
  return {
    description: description.slice(0, 1500),
    license: license.slice(0, 200),
  };
}

async function readSkillMeta(localPath) {
  if (!localPath) return { description: "", license: "" };
  try {
    const text = await readFile(path.join(localPath, "SKILL.md"), "utf8");
    return parseSkillFrontmatter(text);
  } catch {
    return { description: "", license: "" };
  }
}

/** 找到 Skill 在本机的实际存放地址：优先 magpie 技能库目录 library/skills/<name>，其次本地来源目录。 */
async function resolveSkillLocalPath(configRoot, skill) {
  const base = path.join(configRoot, "library", "skills");
  const name = cleanText(skill?.name, 120);
  if (name && path.basename(name) === name) {
    const candidate = path.join(base, name);
    try {
      await access(candidate);
      return candidate;
    } catch {
      // 继续尝试本地来源目录
    }
  }
  const dir = skill?.source?.dir;
  if (typeof dir === "string" && dir.trim()) {
    try {
      await access(dir);
      return dir;
    } catch {
      // 路径不存在时不显示
    }
  }
  return "";
}

/** 读取 magpie 配置目录中的 skill 库记录（library.json）；文件缺失时返回空列表而不是报错。 */
export async function getSkillsSnapshot({ configDir, env = process.env, homeDir, agentFilter } = {}) {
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
  const { skills, summary } = sanitizeLibrary(data, { keepAgent: (id, name) => filter.keepSkill(id, name) });
  const skillsWithPath = await Promise.all(
    skills.map(async (skill) => {
      const localPath = await resolveSkillLocalPath(dir, skill);
      const meta = await readSkillMeta(localPath);
      return { ...skill, localPath, description: meta.description, license: meta.license };
    }),
  );
  return {
    fetchedAt: new Date().toISOString(),
    available,
    source: { type: "magpie-library", file: LIBRARY_FILE },
    summary,
    skills: skillsWithPath,
  };
}