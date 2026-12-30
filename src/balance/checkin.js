import { readFile } from "node:fs/promises";
import path from "node:path";

import { getMagpieConfigDir } from "./config.js";

const CHECKIN_FILE = "plugin-checkin.json";
const LOGINS_FILE = "logins.json";
const PLUGIN_PROVIDERS_FILE = "plugin-providers.json";

/** 签到状态：done=今日已签，manual=需人工验证，failed=失败，missing=今日未签，inactive=无活动，unsupported=不支持签到，none=无签到记录兜底 */
export const CHECKIN_STATUS = {
  done: "done",
  manual: "manual",
  failed: "failed",
  missing: "missing",
  inactive: "inactive",
  unsupported: "unsupported",
  none: "none",
  unknown: "unknown",
};

/** magpie 内置签到插件记录的结果值到状态码的映射。 */
const OUTCOME_STATUS = {
  claimed: CHECKIN_STATUS.done,
  done: CHECKIN_STATUS.done,
  success: CHECKIN_STATUS.done,
  captcha: CHECKIN_STATUS.manual,
  failed: CHECKIN_STATUS.failed,
  error: CHECKIN_STATUS.failed,
  inactive: CHECKIN_STATUS.inactive,
};

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/** 本地日期 YYYY-MM-DD，用于判断签到记录是不是今天的。 */
export function todayString(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function providerOfLogin(login) {
  return String(login?.agent ?? login?.provider ?? "")
    .replace(/^plugin:/, "")
    .trim();
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 建立签到索引：magpie 的 plugin-checkin.json 以 `供应商|home` 为键，
 * 而 home 只存在于 logins.json，所以需要用它把账号与签到记录对上。
 *
 * @param {{ checkins?: object, logins?: object[], pluginProviders?: object[] }} input
 */
export function buildCheckinIndex({ checkins, logins, pluginProviders } = {}) {
  const byRef = new Map();
  const byUser = new Map();
  const providers = new Map();
  const records = checkins && typeof checkins === "object" ? checkins : {};
  const capabilityKnown = Array.isArray(pluginProviders) || (pluginProviders && typeof pluginProviders === "object");
  const providerList = Array.isArray(pluginProviders)
    ? pluginProviders
    : capabilityKnown
      ? Object.values(pluginProviders)
      : [];
  const supportedProviders = new Set();
  for (const item of providerList) {
    const id = String(item?.id ?? item?.provider ?? "").trim();
    if (id && item?.checkin === true) supportedProviders.add(id);
  }

  for (const login of Array.isArray(logins) ? logins : []) {
    const provider = providerOfLogin(login);
    if (!provider) continue;
    const home = String(login.home || provider);
    const record = records[`${provider}|${home}`];
    if (!record || typeof record !== "object") continue;
    byRef.set(`${provider}|${home}`, record);
    if (login.user) byUser.set(`${provider}|${String(login.user)}`, record);
    providers.set(provider, (providers.get(provider) ?? 0) + 1);
  }

  return { byRef, byUser, providers, capabilityKnown: Boolean(capabilityKnown), supportedProviders };
}

/**
 * 给单个账号判定今日签到状态。
 * 优先按「供应商 + 账号名」找登录记录，其次在该供应商只有一条记录时按 `供应商|供应商` 兜底。
 */
export function describeCheckin(account, index, today = todayString()) {
  const provider = String(account?.provider ?? "");
  if (index?.capabilityKnown && !index.supportedProviders?.has(provider)) {
    return {
      status: CHECKIN_STATUS.unsupported,
      day: null,
      at: null,
      outcome: null,
      credit: null,
      streak: null,
      message: null,
    };
  }
  const user = account?.user ?? account?.label ?? "";
  let record = null;

  if (index?.byUser && user) {
    record = index.byUser.get(`${provider}|${String(user)}`) ?? null;
  }
  if (!record && index?.byRef) {
    const fallback = index.byRef.get(`${provider}|${provider}`);
    if (fallback && (index.providers?.get(provider) ?? 0) === 1) record = fallback;
  }

  const empty = {
    status: CHECKIN_STATUS.none,
    day: null,
    at: null,
    outcome: null,
    credit: null,
    streak: null,
    message: null,
  };
  if (!record) {
    return index?.capabilityKnown ? { ...empty, status: CHECKIN_STATUS.missing } : empty;
  }

  const outcome = String(record.outcome ?? "");
  const status = OUTCOME_STATUS[outcome] ?? CHECKIN_STATUS.unknown;
  const detail = {
    day: record.day ?? null,
    at: record.at ?? null,
    outcome: outcome || null,
    credit: toNumber(record.credit),
    streak: toNumber(record.streak),
    message: record.msg ?? null,
  };

  if (record.day === today) return { status, ...detail };
  if (status === CHECKIN_STATUS.inactive) return { status: CHECKIN_STATUS.inactive, ...detail };
  return { status: CHECKIN_STATUS.missing, ...detail };
}

/** 把签到状态附加到账号列表，返回新数组，不修改入参。 */
export function applyCheckins(accounts, index, today = todayString()) {
  return (accounts ?? []).map((account) => ({
    ...account,
    checkin: describeCheckin(account, index, today),
  }));
}

/** 读取 magpie 配置目录中的签到与登录记录；文件缺失时返回空索引而不是报错。 */
export async function loadCheckinIndex({ configDir, env = process.env } = {}) {
  const dir = configDir ?? getMagpieConfigDir(env);
  const [checkins, logins, pluginProviders] = await Promise.all([
    readJsonFile(path.join(dir, CHECKIN_FILE)),
    readJsonFile(path.join(dir, LOGINS_FILE)),
    readJsonFile(path.join(dir, PLUGIN_PROVIDERS_FILE)),
  ]);
  return buildCheckinIndex({ checkins, logins, pluginProviders });
}
