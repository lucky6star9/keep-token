/**
 * 可选：异步网关请求钩子模板（运行在 Bun 宿主，可以 fetch / 定时器 / 文件 IO）。
 *
 * 启用方式：在 package.json 的 "magpie" 中加 "hooks": "./examples/hooks.js"
 * （或把文件命名为 xxx.hooks.js 放在插件根目录）。
 *
 * 对所有供应商生效，位于 JS 网关中间件之前。
 *  - 默认每个钩子超时 1 秒，可用插件选项 gatewayTimeoutMs（100–30000）调整
 *  - 不能拒绝请求（拒绝请用中间件的 ctx.reject）
 *  - 不能改 model / stream / tools / tool_choice，这类改动会被回滚
 *  - 修改请求时请返回对象；返回 undefined 保留原请求
 */

/**
 * 路由前执行：适合召回项目上下文、调用外部服务等。
 * ctx: { protocol, model, stream, path, agent, caller, key, session, cwd, query, options, signal, report }
 */
export async function onRequest(body, ctx) {
  // 示例：把外部召回的内容追加到第一条 system / developer 消息上（按实际协议调整结构）
  // if (!ctx.query) return body;
  // const extra = await fetch("http://127.0.0.1:8000/recall?q=" + encodeURIComponent(ctx.query), { signal: ctx.signal })
  //   .then((r) => (r.ok ? r.text() : ""))
  //   .catch(() => "");
  // if (extra) ctx.report?.("ready", extra.length);
  return body;
}

/**
 * 响应完成后的一次性通知，只能读取，不能修改回复，不阻塞实时流。
 * reply 的结构随协议而定。
 */
export async function onResponse(reply, ctx) {
  // 示例：写入本地统计文件
}

/**
 * 账号登录状态事件：账号登出 / 即将到期时通知（每次失效只通知一次，不含任何令牌）。
 * event: { provider, providerName, account, state, endsAt? }
 *   state: "signed-out" | "ending"（例如 Claude 登录七天内到期）
 */
export async function onSignIn(event, ctx) {
  console.error(
    `[keep-token-remind] sign-in event: provider=${event.provider} state=${event.state} account=${event.account ?? "-"} endsAt=${event.endsAt ?? "-"}`,
  );
  // TODO: 在这里接入你的提醒渠道（Webhook、邮件、飞书机器人等）。
  // 注意：event 里不包含任何 token，只包含账号与状态。
}