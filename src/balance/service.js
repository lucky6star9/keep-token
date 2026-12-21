import { createMagpieClient } from "./client.js";
import { resolveMagpieBaseUrl, normalizeBaseUrl, DEFAULT_TIMEOUT_MS } from "./config.js";
import { applyCheckins, loadCheckinIndex } from "./checkin.js";
import { joinAccountsAndQuotas, summarize } from "./normalize.js";
import { loadProviderIcons } from "./provider-icons.js";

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

  const { accounts: joined, unmatchedQuotas } = joinAccountsAndQuotas(accountsRaw, quotasRaw);

  let accounts = joined;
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