/**
 * magpie 插件入口。
 *
 * KEEP-看板只读取 magpie 已登录账号的余额与额度，不注册占位供应商：
 * 不返回 auth / config / provider / chat.headers 钩子，因此插件页不会出现登录按钮。
 * 入口模块导出的每个顶层函数都会被 magpie 当作插件调用，所以这里只保留插件函数本身。
 */
import { startServer } from "./server.mjs";

// 页面宿主入口：magpie 的插件宿主会读取 default.server 来启动 page.service。
let pageService = null;

async function startPageService(input = {}, options = {}) {
  if (!pageService) {
    const rawPort = Number(options?.port);
    const port =
      Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536 ? rawPort : undefined;
    pageService = startServer({
      port,
      configDir: input?.directory,
      baseUrl: typeof options?.gateway === "string" ? options.gateway : undefined,
    }).catch((error) => {
      pageService = null;
      throw error;
    });
  }
  const info = await pageService;
  return { ok: true, port: info.port };
}

export const KeepTokenRemindPlugin = async () => ({});

export default {
  id: "keep-token-magpie",
  server: startPageService,
};