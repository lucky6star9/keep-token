/**
 * 可选：网关中间件模板。
 *
 * 启用方式（任选其一）：
 *  1. 在 package.json 的 "magpie" 中加 "middleware": "./examples/middleware.js"
 *  2. 把本文件重命名为 xxx.middleware.js 放在插件根目录
 *
 * 注意：中间件运行在 magpie 网关的 Go 引擎 moejs 中，不在 Bun 宿主里。
 *  - 只能用标准 JavaScript 和 console.log（每分钟最多 60 行）
 *  - 没有 fetch、没有定时器、没有 Node API；只能用相对路径导入插件目录内的文件
 *  - 钩子可以是 async，但没有可等待的异步 IO
 *  - 抛异常 / 超时 会被视为“没有这个中间件”，请求按原样发送
 */

// 可选：让 onEvent 只处理这些名字的事件（Anthropic Messages / Responses 有事件名）。
// Chat Completions 与 Gemini 的事件没有名字，处理它们时不要声明 events。
export const events = ["message_start", "content_block_delta"];

/** 路由前拿到请求体（agent 自己的 API 格式）。改 body.model 即可改路由；ctx.reject 拒绝请求。 */
export function onRequest(body, ctx) {
  ctx.state.originalModel = body.model;

  // 示例：模型别名
  // if (body.model === "fast") body.model = "provider/model-name";

  // 示例：按插件选项拒绝请求（选项来自 plugins.json 的 options 或 magpie plugin options）
  // const blocked = ctx.options?.blocked ?? [];
  // if (blocked.includes(body.model)) return ctx.reject(403, "该模型已被禁用");

  return body;
}

/** 订阅账号即将被尝试时调用（API key 不会调用）。返回 { skip: true } 可跳过该账号。 */
export function onAccount(account, ctx) {
  // account: { ref, provider, name, kind, model }
  // if (account.kind === "codex" && ctx.options?.skipCodex) return { skip: true };
  return undefined;
}

/** 请求即将发给某个供应商时调用；此时已路由好，不能拒绝或改发别处。 */
export function onProvider(body, ctx) {
  // ctx.provider: { id, name, model, origin, account? }
  return body;
}

/** 流式回复的每个 SSE 事件；返回 null 可丢弃该事件。 */
export function onEvent(event, ctx) {
  // 示例：记录首条消息里的模型名（回复里保持 agent 请求的模型名）
  // if (event.type === "message_start" && ctx.state.originalModel) {
  //   event.message.model = ctx.state.originalModel;
  // }
  return event;
}

/** 非流式完整回复；ctx.status 是状态码。 */
export function onResponse(body, ctx) {
  return body;
}