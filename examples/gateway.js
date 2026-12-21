/**
 * 可选：路由策略与用量回调模板。
 *
 * 启用方式（任选其一）：
 *  1. 在 package.json 的 "magpie" 中加 "gateway": "./examples/gateway.js"
 *  2. 把本文件重命名为 xxx.gateway.js 放在插件根目录
 *
 * 与中间件一样运行在网关的 moejs 引擎中：无 fetch / 定时器 / Node API。
 */

/**
 * 自定义路由策略：策略名为 "<插件短名>/<name>"，可在路由组的策略下拉里选择。
 * 参数：
 *   pool  号池 / 分组信息
 *   seats 座位（账号或 key）数组，每项含：
 *         key、account、known、learns、used、soon（额度窗口刷新时间，毫秒）、
 *         pace、weight、resting、tokens（最近发给它的量）
 *   options 插件选项（plugins.json 的 options）
 * 返回尝试座位的下标顺序；有 5 秒时限，出错/超时则按列表顺序尝试。
 */
export const strategies = {
  "fewest-tokens": (pool, seats) =>
    seats
      .map((_, index) => index)
      .sort(
        (a, b) =>
          seats[a].resting - seats[b].resting ||
          seats[a].tokens - seats[b].tokens ||
          seats[a].used - seats[b].used,
      ),
};

/**
 * 用量记录回调：每个请求结束后调用一次，单独运行、不阻塞请求（有 1 秒时限）。
 * row 不含请求体、提示词或错误文本。
 */
export function onUsage(row, options = {}) {
  const slowMs = options.slowMs ?? 30000;
  if (row.ms > slowMs) {
    console.log(
      `[keep-token-magpie] slow request: ${row.provider} ${row.model} ${row.ms}ms`,
    );
  }
}