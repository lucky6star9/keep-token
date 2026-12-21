/**
 * 可选：Agent 适配插件模板（运行在网关的 moejs 引擎中，无 Node API）。
 *
 * 启用方式：在 package.json 的 "magpie" 中加 "agent": "./examples/agent.js"
 * （或把文件命名为 xxx.agent.js 放在插件根目录）。
 *
 * 作用：把第三方 CLI Agent 接入 magpie——magpie 会把网关地址和该 Agent 自己的 key
 * 写入它的配置文件；关闭开关或切回 Agent 自己的模型时恢复原值。
 *
 * 下面的字段与配置路径都是占位示例，请按目标 Agent 的实际配置文件修改。
 */
export const agent = {
  id: "toy-cli", // 小写字母、数字、.、_、-；不能与内置 Agent 重名
  name: "Toy CLI",
  bin: "toy", // PATH 上的命令，用于判断是否已安装
  config: "~/.toy/config.json", // magpie 修改的文件（会展开 ~ 和 $VAR）
  format: "json", // json / yaml / toml / env，文件名看不出格式时才需要写
  model: "model", // 文件里保存模型的键（JSON/YAML/TOML 用点分路径）
  prefix: "", // 写在 magpie 模型 id 前的前缀，例如 LiteLLM 用 "openai/"
  ua: ["toy-cli"], // 请求 User-Agent 里的标识词，用于在用量记录里识别该 Agent
  notice: "Toy CLI 在启动时读取配置，修改后请重启它。",
};

/**
 * 返回要写在模型旁边的其他键值（按键路径给出，magpie 原地修改并保留用户原有内容）。
 * gateway: { url, v1, key }
 * model:   { id, name, context, output, images, efforts, native_endpoints, pricing }
 */
export function connect({ gateway }) {
  return {
    "api.baseUrl": gateway.v1,
    "api.key": gateway.key,
  };
}