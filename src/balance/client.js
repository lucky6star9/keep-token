import { normalizeBaseUrl, DEFAULT_TIMEOUT_MS } from "./config.js";

/** 本机请求使用的标识 key（magpie 本机网关接受任意 key，带这个前缀会记为 keep-token-magpie）。 */
export const MAGPIE_APP_AUTH = "Bearer magpie-keep-token-magpie";

export class MagpieApiError extends Error {
  constructor(message, { code = "MAGPIE_API_ERROR", status, url, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "MagpieApiError";
    this.code = code;
    this.status = status;
    this.url = url;
  }
}

/**
 * magpie 本地统计 API 客户端。
 *  - GET /v1/magpie/accounts           { data: [...] }
 *  - GET /v1/magpie/quotas?kept=1      { data: [...] }（kept=1 读缓存，不重新问厂商）
 *  - GET /v1/magpie/quotas/history     { data: [...] }
 */
export function createMagpieClient({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  const base = normalizeBaseUrl(baseUrl);

  async function requestJson(pathname, params = {}) {
    const url = new URL(`${base}${pathname}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }

    let response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          authorization: MAGPIE_APP_AUTH,
          accept: "application/json",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw new MagpieApiError(
          `请求 magpie 超时（${timeoutMs}ms）：${url.pathname}。可以检查 magpie 是否正忙，或用 --timeout 调大超时。`,
          { code: "MAGPIE_TIMEOUT", url: String(url), cause: error },
        );
      }
      throw new MagpieApiError(
        `无法连接 magpie 网关（${base}）。请确认 magpie 正在运行，或设置 MAGPIE_ADDR / 使用 --base 指定地址。`,
        { code: "MAGPIE_UNREACHABLE", url: String(url), cause: error },
      );
    }

    const text = await response.text();
    let body = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }

    if (!response.ok) {
      const detail = body?.error?.message ?? body?.error ?? body?.message ?? "";
      throw new MagpieApiError(
        `magpie 接口 ${url.pathname} 返回 HTTP ${response.status}${detail ? `：${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`,
        {
          code:
            response.status === 401 || response.status === 403
              ? "MAGPIE_UNAUTHORIZED"
              : "MAGPIE_HTTP_ERROR",
          status: response.status,
          url: String(url),
        },
      );
    }

    return { body, status: response.status, url: String(url) };
  }

  async function getJson(pathname, params = {}) {
    const { body, status, url } = await requestJson(pathname, params);
    if (!body || typeof body !== "object" || !Array.isArray(body.data)) {
      throw new MagpieApiError(
        `magpie 接口 ${pathname} 返回格式异常：缺少 data 数组`,
        { code: "MAGPIE_BAD_RESPONSE", status, url },
      );
    }
    return body.data;
  }

  return {
    baseUrl: base,

    listAccounts({ provider } = {}) {
      return getJson("/v1/magpie/accounts", provider ? { provider } : {});
    },

    listQuotas({ kept = true, provider } = {}) {
      return getJson("/v1/magpie/quotas", {
        ...(kept ? { kept: 1 } : {}),
        ...(provider ? { provider } : {}),
      });
    },

    quotaHistory({ days = 7 } = {}) {
      return getJson("/v1/magpie/quotas/history", { days });
    },

    /** GET /v1/magpie/usage → { period, calls, providers, accounts, models, ... } */
    async getUsage({ period = "30d" } = {}) {
      const { body, status, url } = await requestJson("/v1/magpie/usage", { period });
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new MagpieApiError(
          "magpie 接口 /v1/magpie/usage 返回格式异常：缺少对象",
          { code: "MAGPIE_BAD_RESPONSE", status, url },
        );
      }
      return body;
    },

    /** GET /v1/magpie/usage/requests → { rows, total, period, ... } */
    async listUsageRequests({ limit = 10 } = {}) {
      const { body, status, url } = await requestJson("/v1/magpie/usage/requests", { limit });
      if (!body || typeof body !== "object" || !Array.isArray(body.rows)) {
        throw new MagpieApiError(
          "magpie 接口 /v1/magpie/usage/requests 返回格式异常：缺少 rows 数组",
          { code: "MAGPIE_BAD_RESPONSE", status, url },
        );
      }
      return body;
    },
  };
}