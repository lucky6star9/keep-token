/**
 * 账号与额度条目归一化、关联规则（基于本机 magpie 0.1.6157 实测结果，见 docs/magpie-balance-api.md）：
 *
 * 1. 强匹配：同 provider 下，quota.alias === account.label（有 alias 的厂商用这个）
 * 2. 用户匹配：同 provider 下，quota.user === account.user
 * 3. 交叉匹配：quota.user === account.label 或 quota.alias === account.user
 * 4. 唯一回退：该 provider 下只剩一个未使用的 quota，且账号也只有一个
 * 5. 顺序回退：同 provider 下多个 quota 的 user 相同且无 alias 时，按返回顺序依次分配
 * 6. 剩余 quota 作为 orphan 条目保留，不丢失数据
 */

function toList(input) {
  if (Array.isArray(input)) return input;
  if (Array.isArray(input?.data)) return input.data;
  return [];
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeWindow(window) {
  if (!window || typeof window !== "object") return {};
  const out = { ...window };
  if (typeof out.used === "number" && out.remaining === undefined) {
    out.remaining = Math.max(0, 100 - out.used);
  }
  if (typeof out.used === "number" && !Number.isFinite(out.used)) delete out.used;
  if (finiteNumber(window.used) === undefined && "used" in out) delete out.used;
  return out;
}

export function normalizeAccount(account) {
  return {
    provider: String(account?.provider ?? ""),
    providerName: account?.providerName ?? account?.provider ?? "",
    id: account?.id ?? null,
    pin: account?.pin ?? null,
    kind: account?.kind ?? "account",
    label: account?.label ?? null,
    user: account?.user ?? null,
    plan: account?.plan ?? null,
    on: account?.on !== false,
  };
}

export function normalizeQuota(quota) {
  return {
    provider: String(quota?.provider ?? ""),
    name: quota?.name ?? quota?.provider ?? "",
    kind: quota?.kind ?? "subscription",
    plan: quota?.plan ?? null,
    user: quota?.user ?? null,
    alias: quota?.alias ?? null,
    windows: Array.isArray(quota?.windows) ? quota.windows.map(normalizeWindow) : [],
    balance: quota?.balance ?? null,
    readAt: quota?.readAt ?? null,
    until: quota?.until ?? null,
    lastServedAt: quota?.lastServedAt ?? null,
    actions: Array.isArray(quota?.actions) ? quota.actions : undefined,
    error: quota?.error ?? null,
  };
}

function buildEntry(account, quota, matchedBy) {
  let status;
  if (account && account.on === false) {
    status = "disabled";
  } else if (quota?.error) {
    status = "error";
  } else if (quota) {
    status = "ok";
  } else if (account) {
    status = "no_usage";
  } else {
    status = "ok";
  }

  return {
    provider: account?.provider ?? quota?.provider ?? "",
    providerName: account?.providerName ?? quota?.name ?? account?.provider ?? quota?.provider ?? "",
    accountId: account?.id ?? null,
    pin: account?.pin ?? null,
    kind: account?.kind ?? quota?.kind ?? "account",
    label: account?.label ?? quota?.alias ?? quota?.user ?? "",
    user: account?.user ?? quota?.user ?? null,
    alias: quota?.alias ?? null,
    plan: quota?.plan ?? account?.plan ?? null,
    enabled: account ? account.on : true,
    status,
    matchedBy,
    balance: quota?.balance ?? null,
    windows: quota?.windows ?? [],
    until: quota?.until ?? null,
    readAt: quota?.readAt ?? null,
    ...(quota?.actions ? { actions: quota.actions } : {}),
    error: quota?.error ?? null,
  };
}

/**
 * 把账号清单和额度清单合并成统一条目。
 * @returns {{ accounts: object[], unmatchedQuotas: object[] }}
 */
export function joinAccountsAndQuotas(accountsInput, quotasInput) {
  const accounts = toList(accountsInput).filter(Boolean).map(normalizeAccount);
  const quotas = toList(quotasInput).filter(Boolean).map(normalizeQuota);
  const usedQuotaIndexes = new Set();
  const result = [];

  function pickQuota(account) {
    const candidates = quotas
      .map((quota, index) => ({ quota, index }))
      .filter(({ quota, index }) => !usedQuotaIndexes.has(index) && quota.provider === account.provider);

    if (candidates.length === 0) return null;

    if (account.label) {
      const byAlias = candidates.find(({ quota }) => quota.alias && quota.alias === account.label);
      if (byAlias) return { ...byAlias, matchedBy: "alias" };
    }

    const byUser = account.user
      ? candidates.filter(({ quota }) => quota.user && quota.user === account.user)
      : [];
    if (byUser.length === 1) return { ...byUser[0], matchedBy: "user" };

    const byCross = candidates.find(
      ({ quota }) =>
        (quota.user && quota.user === account.label) ||
        (quota.alias && quota.alias === account.user),
    );
    if (byCross) return { ...byCross, matchedBy: "cross" };

    const sameProviderAccounts = accounts.filter((item) => item.provider === account.provider);
    if (candidates.length === 1 && sameProviderAccounts.length === 1) {
      return { ...candidates[0], matchedBy: "single" };
    }

    if (byUser.length > 1) return { ...byUser[0], matchedBy: "user-order" };
    return null;
  }

  for (const account of accounts) {
    const picked = pickQuota(account);
    if (picked) usedQuotaIndexes.add(picked.index);
    result.push(buildEntry(account, picked?.quota ?? null, picked?.matchedBy ?? null));
  }

  const unmatchedQuotas = [];
  quotas.forEach((quota, index) => {
    if (usedQuotaIndexes.has(index)) return;
    unmatchedQuotas.push(quota);
    result.push(buildEntry(null, quota, "orphan"));
  });

  return { accounts: result, unmatchedQuotas };
}

export function summarize(accounts) {
  const byStatus = { ok: 0, disabled: 0, no_usage: 0, error: 0 };
  for (const account of accounts) {
    byStatus[account.status] = (byStatus[account.status] ?? 0) + 1;
  }
  return {
    total: accounts.length,
    providers: new Set(accounts.map((account) => account.provider)).size,
    ...byStatus,
    withBalance: accounts.filter(
      (account) =>
        account.balance !== null ||
        account.windows.some((window) => typeof window.balance === "number"),
    ).length,
  };
}