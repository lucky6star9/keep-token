import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_MAGPIE_ADDR = "127.0.0.1:3425";
export const DEFAULT_TIMEOUT_MS = 15000;

/** magpie 配置目录：$XDG_CONFIG_HOME/magpie 或 ~/.config/magpie。 */
export function getMagpieConfigDir(env = process.env) {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  const base = xdg || path.join(os.homedir(), ".config");
  return path.join(base, "magpie");
}

/** 把 "127.0.0.1:2916" / "http://127.0.0.1:2916/" 规范成不带结尾斜杠的 http URL。 */
export function normalizeBaseUrl(value) {
  let text = String(value ?? "").trim();
  if (!text) throw new Error("magpie 地址不能为空");
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  return text.replace(/\/+$/, "");
}

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * 解析 magpie 本地网关地址，优先级：
 *  1. 显式传入的 baseUrl
 *  2. 环境变量 MAGPIE_ADDR（或 MAGPIE_URL）
 *  3. 配置目录下 gateway.json 的 addr（magpie 运行时写入的实际监听地址）
 *  4. 配置目录下 settings.json 的 port
 *  5. 默认 127.0.0.1:3425
 */
export async function resolveMagpieBaseUrl({ baseUrl, env = process.env, configDir } = {}) {
  if (baseUrl) return normalizeBaseUrl(baseUrl);

  const fromEnv = env.MAGPIE_ADDR?.trim() || env.MAGPIE_URL?.trim();
  if (fromEnv) return normalizeBaseUrl(fromEnv);

  const dir = configDir ?? getMagpieConfigDir(env);

  const gateway = await readJsonFile(path.join(dir, "gateway.json"));
  if (typeof gateway?.addr === "string" && gateway.addr.trim()) {
    return normalizeBaseUrl(gateway.addr);
  }

  const settings = await readJsonFile(path.join(dir, "settings.json"));
  const port = Number(settings?.port);
  if (Number.isInteger(port) && port > 0 && port < 65536) {
    return `http://127.0.0.1:${port}`;
  }

  return `http://${DEFAULT_MAGPIE_ADDR}`;
}