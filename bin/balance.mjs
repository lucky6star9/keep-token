#!/usr/bin/env node
import { getBalances } from "../src/balance/service.js";
import { formatTable } from "../src/balance/format.js";
import { MagpieApiError } from "../src/balance/client.js";

const HELP = `用法：magpie-balance [选项]
      node bin/balance.mjs [选项]

获取 magpie 中所有已登录账号（含禁用的账号和 API Key）的余额与额度。

选项：
  --json              输出机器可读 JSON
  --live              实时刷新额度（不带 kept=1）；默认读取 magpie 缓存
  --provider <id>     只查询某个供应商
  --enabled-only      隐藏已停用的账号
  --base <url>        指定 magpie 网关地址（默认读取 MAGPIE_ADDR / gateway.json / settings.json）
  --timeout <ms>      请求超时毫秒数（默认 15000）
  -h, --help          显示帮助

示例：
  node bin/balance.mjs
  node bin/balance.mjs --provider workbuddy --live
  node bin/balance.mjs --json > balances.json
`;

function parseArgs(argv) {
  const options = {
    json: false,
    live: false,
    provider: undefined,
    enabledOnly: false,
    baseUrl: undefined,
    timeoutMs: undefined,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--live") options.live = true;
    else if (arg === "--enabled-only") options.enabledOnly = true;
    else if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "--provider" || arg === "--base" || arg === "--timeout") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`选项 ${arg} 需要一个值`);
      }
      if (arg === "--provider") options.provider = value;
      if (arg === "--base") options.baseUrl = value;
      if (arg === "--timeout") {
        const timeout = Number(value);
        if (!Number.isInteger(timeout) || timeout <= 0) {
          throw new Error("--timeout 必须是正整数（毫秒）");
        }
        options.timeoutMs = timeout;
      }
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return options;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`错误：${error.message}\n`);
    console.error(HELP);
    process.exitCode = 2;
    return;
  }

  if (options.help) {
    console.log(HELP);
    return;
  }

  try {
    const result = await getBalances({
      baseUrl: options.baseUrl,
      live: options.live,
      provider: options.provider,
      enabledOnly: options.enabledOnly,
      timeoutMs: options.timeoutMs,
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatTable(result));
    }
  } catch (error) {
    if (error instanceof MagpieApiError) {
      console.error(`错误[${error.code}]：${error.message}`);
    } else {
      console.error(`错误：${error?.message ?? error}`);
    }
    process.exitCode = 1;
  }
}

await main();