import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** 读取 settings.json 的 agentsHidden（与 magpie 的 Agents 页隐藏设置一致）。 */
export function readHiddenAgents(configDir) {
  try {
    const raw = JSON.parse(readFileSync(path.join(configDir, "settings.json"), "utf8"));
    if (!Array.isArray(raw?.agentsHidden)) return new Set();
    return new Set(raw.agentsHidden.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()));
  } catch {
    return new Set();
  }
}

/**
 * 解析 Agent 在本机的目录足迹与 magpie 写入技能的目录（近似 Target.Skills）。
 * mcpPaths 仅用于辅助判断配置目录是否存在，不解析文件内容。
 */
export function resolveAgentPaths(id, { homeDir = os.homedir(), env = process.env } = {}) {
  const j = (...parts) => path.join(homeDir, ...parts);
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : j(".config");
  const result = (dirs, skillsDirs, mcpPaths = []) => ({
    dirs: [...new Set(dirs)],
    skillsDirs: [...new Set(skillsDirs)],
    mcpPaths: [...new Set(mcpPaths)],
  });

  switch (id) {
    case "claude": {
      const dir = env.CLAUDE_CONFIG_DIR || j(".claude");
      return result([dir], [path.join(dir, "skills")], [j(".claude.json")]);
    }
    case "codex": {
      const dir = env.CODEX_HOME || j(".codex");
      return result([dir], [path.join(dir, "skills")], [path.join(dir, "config.toml")]);
    }
    case "opencode":
    case "deveco": {
      const dir = path.join(xdg, id === "deveco" ? "deveco" : "opencode");
      return result([dir], [path.join(dir, "skills"), path.join(dir, "skill")], [
        path.join(dir, "opencode.json"),
        path.join(dir, "opencode.jsonc"),
      ]);
    }
    case "cursor":
      return result([j(".cursor")], [j(".cursor", "skills")], [j(".cursor", "mcp.json")]);
    case "copilot":
      return result([j(".copilot")], [j(".copilot", "skills")], [j(".copilot", "mcp-config.json")]);
    case "commandcode":
      return result([j(".commandcode")], [j(".commandcode", "skills")], [j(".commandcode", "mcp.json")]);
    case "workbuddy":
      return result([j(".workbuddy")], [j(".workbuddy", "skills")], [j(".workbuddy", "mcp.json")]);
    case "workbuddy-ai":
      return result([j(".workbuddy-ai")], [j(".workbuddy-ai", "skills")], [j(".workbuddy-ai", "mcp.json")]);
    case "codebuddy": {
      const dir = env.CODEBUDDY_CONFIG_DIR || j(".codebuddy");
      return result([dir], [path.join(dir, "skills")]);
    }
    case "mimocode": {
      const dir = env.MIMOCODE_HOME || path.join(xdg, "mimocode");
      return result([dir, j(".mimocode")], [path.join(dir, "skills")]);
    }
    case "qoder":
    case "qoder-cn":
      return result([j(`.${id}`)], [j(`.${id}`, "skills")]);
    case "dsh": {
      const dir = env.DSH_HOME || j(".dsh");
      return result([dir], [path.join(dir, "skills")]);
    }
    case "minimax-code":
      return result([j(".minimax")], [j(".minimax", "skills")]);
    case "trae-cn":
      return result([j(".trae-cn")], [j(".trae-cn", "skills")]);
    case "pi-desktop": {
      const custom = env.PI_DESKTOP_AGENTS_DIR && path.isAbsolute(env.PI_DESKTOP_AGENTS_DIR)
        ? env.PI_DESKTOP_AGENTS_DIR
        : null;
      const dir = custom || j(".agents");
      return result([dir, j(".pi", "agent")], [path.join(dir, "skills")]);
    }
    case "openmausbot": {
      const custom = env.OMB_DATA_DIR && path.isAbsolute(env.OMB_DATA_DIR) ? env.OMB_DATA_DIR : null;
      const dir = custom || j(".openmausbot");
      return result([dir], [path.join(dir, "imported-skills"), path.join(dir, "skills")], [path.join(dir, "config.json")]);
    }
    case "openclaw":
      return result([j(".openclaw")], [j(".openclaw", "skills")], [j(".openclaw", "openclaw.json")]);
    case "gemini":
      return result([j(".gemini")], [j(".gemini", "skills")], [j(".gemini", "settings.json")]);
    default:
      return result([j(`.${id}`), path.join(xdg, id)], [j(`.${id}`, "skills"), path.join(xdg, id, "skills")], [
        j(`.${id}`, "mcp.json"),
        path.join(xdg, id, "mcp.json"),
      ]);
  }
}

/**
 * 本地近似 Agent 过滤器：
 * - 隐藏：排除 settings.json agentsHidden 中的 ID；
 * - 卸载残留：Skill 仅保留磁盘上仍有该技能目录、或 Agent 仍在且 applied 有记录的项；MCP 仅保留本机仍有目录足迹的 Agent。
 */
export function createAgentFilter({
  configDir,
  applied = {},
  homeDir = os.homedir(),
  env = process.env,
  exists = existsSync,
  hiddenAgents,
} = {}) {
  const hidden = hiddenAgents instanceof Set
    ? hiddenAgents
    : Array.isArray(hiddenAgents)
      ? new Set(hiddenAgents)
      : readHiddenAgents(configDir);
  const pathsCache = new Map();
  const presentCache = new Map();
  const skillDiskCache = new Map();

  const pathsFor = (id) => {
    if (!pathsCache.has(id)) pathsCache.set(id, resolveAgentPaths(id, { homeDir, env }));
    return pathsCache.get(id);
  };
  const isPresent = (id) => {
    if (!presentCache.has(id)) {
      const p = pathsFor(id);
      presentCache.set(id, [...p.dirs, ...p.skillsDirs, ...p.mcpPaths].some((target) => exists(target)));
    }
    return presentCache.get(id);
  };
  const hasSkillOnDisk = (id, skillName) => {
    const key = `${id}\0${skillName}`;
    if (!skillDiskCache.has(key)) {
      skillDiskCache.set(key, pathsFor(id).skillsDirs.some((dir) => exists(path.join(dir, skillName))));
    }
    return skillDiskCache.get(key);
  };
  const appliedList = (id, field) => {
    const list = applied?.[id]?.[field];
    return Array.isArray(list) ? list : [];
  };

  return {
    hidden,
    isHidden: (id) => hidden.has(id),
    isPresent,
    keepSkill(id, skillName) {
      if (hidden.has(id)) return false;
      if (hasSkillOnDisk(id, skillName)) return true;
      return isPresent(id) && appliedList(id, "skills").includes(skillName);
    },
    keepMcp(id) {
      if (hidden.has(id)) return false;
      return isPresent(id);
    },
  };
}
