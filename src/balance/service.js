import { readFile } from "node:fs/promises";
import path from "node:path";

import { createMagpieClient } from "./client.js";
import { getMagpieConfigDir, resolveMagpieBaseUrl, normalizeBaseUrl, DEFAULT_TIMEOUT_MS } from "./config.js";
import { applyCheckins, loadCheckinIndex } from "./checkin.js";
import { joinAccountsAndQuotas, summarize } from "./normalize.js";
import { loadProviderIcons } from "./provider-icons.js";

async function loadHiddenOrOffProviders(configDir, env) {
  try {
    const dir = configDir ?? getMagpieConfigDir(env);
    const raw = JSON.parse(await readFile(path.join(dir, "providers.json"), "utf8"));
    const list = Array.isArray(raw?.providers) ? raw.providers : [];
    return new Set(
      list
        .filter((item) => item && item.id && (item.hidden === true || item.off === true))
        .map((item) => String(item.id)),
    );
  } catch {
    return new Set();
  }
}

/**
 * 获取 magpie 中所有已登录账号（含禁用的和 API Key）及其余额/额度。
 *
 * @param {object} options
 * @param {string} [options.baseUrl] 显式指定 magpie 地址
 * @param {boolean} [options.live] true：不带 kept=1，实时向厂商刷新额度；默认读缓存
 * @param {string} [options.provider] 只查询某个供应商
 * @param {boolean} [options.enabledOnly] 隐藏已停用的账号
 * @param {number} [options.timeoutMs]
 * @param {Function} [options.fetchImpl] 测试注入
 */
export async function getBalances({
  baseUrl,
  live = false,
  provider,
  enabledOnly = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
  env,
  configDir,
} = {}) {
  const resolvedBase = baseUrl
    ? normalizeBaseUrl(baseUrl)
    : await resolveMagpieBaseUrl({ env, configDir });

  const client = createMagpieClient({ baseUrl: resolvedBase, timeoutMs, fetchImpl });

  const [accountsRaw, quotasRaw, providerIcons] = await Promise.all([
    client.listAccounts({ provider }),
    client.listQuotas({ kept: !live, provider }),
    loadProviderIcons({ configDir, env }),
  ]);

  const { accounts: joined } = joinAccountsAndQuotas(accountsRaw, quotasRaw);

  // magpie providers.json 中标记 hidden 或 off 的供应商不进入看板（避免历史勾选或孤儿额度把它们带回来）。
  const hiddenOrOffProviders = await loadHiddenOrOffProviders(configDir, env);
  let accounts = joined.filter((account) => !hiddenOrOffProviders.has(account.provider));
  if (provider) accounts = accounts.filter((account) => account.provider === provider);
  if (enabledOnly) accounts = accounts.filter((account) => account.enabled !== false);

  accounts.sort(
    (a, b) =>
      a.provider.localeCompare(b.provider) ||
      String(a.label).localeCompare(String(b.label), "zh-CN"),
  );

  // 今日签到状态来自 magpie 配置目录的 plugin-checkin.json + logins.json；
  // 读不到时不影响余额主流程，账号上的 checkin 只是为空。
  const checkinIndex = await loadCheckinIndex({ configDir, env }).catch(() => null);
  if (checkinIndex) accounts = applyCheckins(accounts, checkinIndex);

  const usedProviders = new Set(accounts.map((account) => account.provider));
  const accountIcons = Object.fromEntries(
    Object.entries(providerIcons).filter(([id]) => usedProviders.has(id)),
  );

  return {
    fetchedAt: new Date().toISOString(),
    source: {
      type: "magpie-local-api",
      baseUrl: resolvedBase,
      live: Boolean(live),
      mode: live ? "live" : "kept",
    },
    summary: summarize(accounts),
    providerIcons: accountIcons,
    accounts,
  };
}