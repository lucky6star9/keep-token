import { createMagpieClient } from "./client.js";
import { resolveMagpieBaseUrl, normalizeBaseUrl, DEFAULT_TIMEOUT_MS } from "./config.js";

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function stringOrEmpty(value) {
  return typeof value === "string" ? value : "";
}

function sanitizeUsageRow(row, kind) {
  const out = {
    id: stringOrEmpty(row?.id),
    provider: stringOrEmpty(row?.provider),
    calls: numberOrZero(row?.calls),
    errors: numberOrZero(row?.errors),
    retried: numberOrZero(row?.retried),
    canceled: numberOrZero(row?.canceled),
    input: numberOrZero(row?.input),
    output: numberOrZero(row?.output),
    cacheRead: numberOrZero(row?.cache_read),
    cacheWrite: numberOrZero(row?.cache_write),
    reasoning: numberOrZero(row?.reasoning),
    cost: numberOrZero(row?.cost),
    unpriced: numberOrZero(row?.unpriced),
    timed: numberOrZero(row?.timed),
    ttftMs: numberOrZero(row?.ttft_ms),
    decodeMs: numberOrZero(row?.decode_ms),
    decodeOut: numberOrZero(row?.decode_out),
  };
  if (kind === "provider") {
    if (out.provider === "") out.provider = out.id;
    out.name = stringOrEmpty(row?.name);
  } else if (kind === "account") {
    out.account = stringOrEmpty(row?.account);
  } else if (kind === "model") {
    out.model = stringOrEmpty(row?.model) || out.id;
  }
  return out;
}

/** 只保留看板需要的聚合字段，去掉 rates / sessions 等大块原始数据。 */
export function sanitizeUsage(payload, { period = "30d" } = {}) {
  const raw = payload && typeof payload === "object" ? payload : {};
  const overview = {
    calls: numberOrZero(raw.calls),
    errors: numberOrZero(raw.errors),
    retried: numberOrZero(raw.retried),
    canceled: numberOrZero(raw.canceled),
    loops: numberOrZero(raw.loops),
    input: numberOrZero(raw.input),
    output: numberOrZero(raw.output),
    cacheRead: numberOrZero(raw.cache_read),
    cacheWrite: numberOrZero(raw.cache_write),
    reasoning: numberOrZero(raw.reasoning),
    cost: numberOrZero(raw.cost),
    unpriced: numberOrZero(raw.unpriced),
    timed: numberOrZero(raw.timed),
    ttftMs: numberOrZero(raw.ttft_ms),
    decodeMs: numberOrZero(raw.decode_ms),
    decodeOut: numberOrZero(raw.decode_out),
    decodeN: numberOrZero(raw.decode_n),
    sessionCount: numberOrZero(raw.sessionCount),
  };
  return {
    period: stringOrEmpty(raw.period) || period,
    since: typeof raw.since === "string" ? raw.since : null,
    overview,
    providers: (Array.isArray(raw.providers) ? raw.providers : [])
      .map((row) => sanitizeUsageRow(row, "provider"))
      .filter((row) => row.provider || row.name),
    accounts: (Array.isArray(raw.accounts) ? raw.accounts : [])
      .map((row) => sanitizeUsageRow(row, "account"))
      .filter((row) => row.provider && row.account),
    models: (Array.isArray(raw.models) ? raw.models : [])
      .map((row) => sanitizeUsageRow(row, "model"))
      .filter((row) => row.provider && row.model),
  };
}

export function sanitizeQuotaHistory(entries, { maxPoints = 60 } = {}) {
  return (Array.isArray(entries) ? entries : [])
    .map((item) => {
      const lines = (Array.isArray(item?.lines) ? item.lines : [])
        .map((line) => {
          const points = (Array.isArray(line?.points) ? line.points : [])
            .map((point) => {
              const left = Number(point?.left);
              if (!Number.isFinite(left)) return null;
              return { at: typeof point?.at === "string" ? point.at : null, left };
            })
            .filter(Boolean);
          return {
            name: stringOrEmpty(line?.name) || "额度",
            points: maxPoints > 0 ? points.slice(-maxPoints) : points,
          };
        })
        .filter((line) => line.points.length > 0);
      return {
        provider: stringOrEmpty(item?.provider),
        user: stringOrEmpty(item?.user),
        lines,
      };
    })
    .filter((item) => item.provider && item.lines.length > 0);
}

export async function getUsageSnapshot({
  baseUrl,
  period = "30d",
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
  env,
  configDir,
} = {}) {
  const resolvedBase = baseUrl
    ? normalizeBaseUrl(baseUrl)
    : await resolveMagpieBaseUrl({ env, configDir });
  const client = createMagpieClient({ baseUrl: resolvedBase, timeoutMs, fetchImpl });
  const payload = await client.getUsage({ period });
  return {
    fetchedAt: new Date().toISOString(),
    source: { type: "magpie-local-api", baseUrl: resolvedBase },
    ...sanitizeUsage(payload, { period }),
  };
}

export async function getQuotaHistorySnapshot({
  baseUrl,
  days = 7,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
  env,
  configDir,
} = {}) {
  const resolvedBase = baseUrl
    ? normalizeBaseUrl(baseUrl)
    : await resolveMagpieBaseUrl({ env, configDir });
  const client = createMagpieClient({ baseUrl: resolvedBase, timeoutMs, fetchImpl });
  const entries = await client.quotaHistory({ days });
  return {
    fetchedAt: new Date().toISOString(),
    source: { type: "magpie-local-api", baseUrl: resolvedBase },
    days,
    entries: sanitizeQuotaHistory(entries),
  };
}