import { createMagpieClient } from "./client.js";
import { resolveMagpieBaseUrl, normalizeBaseUrl, DEFAULT_TIMEOUT_MS } from "./config.js";

/** 只向前端暴露最近请求展示需要的安全字段。 */
export function sanitizeRecentRequests(payload, { limit = 10 } = {}) {
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  return rows.slice(0, limit).map((row) => {
    const status = Number(row?.status);
    const ms = Number(row?.ms);
    const cost = Number(row?.cost);
    return {
      id: row?.route_id ?? null,
      at: typeof row?.t === "string" ? row.t : null,
      provider: typeof row?.provider === "string" ? row.provider : "",
      providerName:
        typeof row?.providerName === "string" && row.providerName
          ? row.providerName
          : typeof row?.provider === "string"
            ? row.provider
            : "",
      account: typeof row?.providerAccount === "string" ? row.providerAccount : "",
      model:
        typeof row?.model === "string" && row.model
          ? row.model
          : typeof row?.served === "string" && row.served
            ? row.served
            : typeof row?.req_name === "string"
              ? row.req_name
              : "",
      status: Number.isFinite(status) ? status : null,
      ms: Number.isFinite(ms) && ms >= 0 ? ms : null,
      cost: Number.isFinite(cost) && cost >= 0 ? cost : null,
      priced: row?.priced !== false,
      input: typeof row?.in === "number" && Number.isFinite(row.in) ? row.in : null,
      output: typeof row?.out === "number" && Number.isFinite(row.out) ? row.out : null,
      cacheRead:
        typeof row?.cache_read === "number" && Number.isFinite(row.cache_read)
          ? row.cache_read
          : null,
    };
  });
}

export async function getRecentRequests({
  baseUrl,
  limit = 10,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
  env,
  configDir,
} = {}) {
  const resolvedBase = baseUrl
    ? normalizeBaseUrl(baseUrl)
    : await resolveMagpieBaseUrl({ env, configDir });

  const client = createMagpieClient({ baseUrl: resolvedBase, timeoutMs, fetchImpl });
  const payload = await client.listUsageRequests({ limit });

  return {
    fetchedAt: new Date().toISOString(),
    source: {
      type: "magpie-local-api",
      baseUrl: resolvedBase,
    },
    total: Number.isFinite(Number(payload?.total)) ? Number(payload.total) : null,
    period: typeof payload?.period === "string" ? payload.period : null,
    rows: sanitizeRecentRequests(payload, { limit }),
  };
}