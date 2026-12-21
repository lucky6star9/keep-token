# KEEP-看板（keep-token-remind）

**KEEP-看板** 是一个本地 magpie 插件：读取 magpie 中已登录账号的余额、额度、今日签到状态与用量，在插件内提供实时账号列表、数据看板和可打印的 Token 消耗小卡。

- 纯 ESM JavaScript，零运行时依赖，Node 22+ / magpie 自带 Bun 均可运行
- 只监听本机 `127.0.0.1`，不代理模型请求，不收集或上传任何账号信息
- 不注册占位供应商与登录方式，插件管理页不会出现本插件的「登录」按钮

## 页面截图

**主页面**：账号余额列表 + 用量概览（已开启账号打码）

![KEEP-看板 主页面](https://raw.githubusercontent.com/lucky6star9/keep-token/main/docs/main.png)

**数据小卡**：Token 消耗小票，由「打印小卡」弹出，展示当前选中周期（今天 / 7日 / 30日）的汇总

![KEEP-看板 数据小卡](https://raw.githubusercontent.com/lucky6star9/keep-token/main/docs/xiaoka.png)

## 功能特性

### 账号余额列表

- 汇总 magpie 全部已登录账号（含停用账号、API Key），显示账号总数、正常数、已停用数
- 列表列：**供应商 / 账号 / 套餐 / 余额 / 重置/耗尽/过期 / 额度 / 签到 / 刷新时间 / 操作**
- 签到：原「状态」列改为今日签到状态，读取 magpie 内置签到记录（`plugin-checkin.json` + `logins.json`），显示今日`已签到`、`待验证`、`失败`、`未签到`、`无活动`，无签到记录的账号显示 `—`
- 签到积分：今日已签到的账号在徽标中附带本次所得积分（如 `已签到 +100`、`已签到 +400`），其余状态不显示积分；悬停可看积分、连续天数、签到时间与原因
- 账号自身状态（正常 / 已停用 / 无额度数据 / 读取失败）仍保留在账号悬停提示中，「账号状态」看板标签页不变
- 余额列只保留数字，无额度数据显示为 `—`
- 账号打码：隐藏手机号、邮箱、名称等敏感文本
- 只看启用、供应商筛选、关键词搜索（供应商 / 账号 / 套餐）
- 排序：默认排序、重置时间、积分，支持升序 / 降序切换
- 置顶按钮位于最右侧「操作」列，仅显示图标
- 刷新缓存（读取 magpie 缓存 `kept=1`，不请求厂商）与实时刷新（向厂商实时查询）
- 列表内容左对齐、表头居中对齐；蓝色主题、紧凑列表布局、页面隐藏滚动条
- 供应商图标优先使用 magpie `plugin-providers.json` 中的 icon，缺失时使用内置品牌图标，最后以供应商首字母保底

### 数据看板

位于账号列表下方，通过标签切换：

| 看板 | 内容 |
| --- | --- |
| 用量概览 | 请求总数、错误率、输入 / 输出 / 缓存 / 推理 Token、总费用、平均首字耗时、解码速度等；支持「今天 / 7日 / 30日」切换，默认选中「今天」 |
| 最近请求 | magpie 最近的请求记录：时间、供应商、账号、模型、状态、耗时、Token、费用 |
| 用量排行 | 供应商与账号用量排行 |
| 额度趋势 | 各账号额度窗口的历史变化趋势 |
| 账号状态 | 账号登录类型、启用状态与额度状态 |
| 模型分布 | 各模型调用次数与 Token 消耗分布 |

「今天 / 7日 / 30日」切换（默认选中「今天」）与「打印小卡」按钮只在「用量概览」中显示；周期切换影响用量概览和打印小卡，「用量排行」「模型分布」固定读取近 30 日数据。

### 打印小卡

点击「打印小卡」打开打印机风格弹窗，小票从出纸口滑出，展示当前选中周期的 Token 消耗汇总：

- 日期、周期、输入 + 输出 Token 合计
- 输入 / 输出 / 缓存读取 / 推理 Token
- 请求次数、错误次数、平均首字耗时、未计价请求、预估费用
- 全部供应商（带供应商图标）与全部模型：各自最多显示 6 项，超出时追加省略标记 `…`
- 条码、出票状态与打印时间
- 底部圆形图标按钮：**关闭**（位于右侧）

### 偏好与主题

- 排序方式、排序方向、供应商筛选、账号打码、置顶账号会保存到 `~/.config/magpie/keep-token-remind-prefs.json`
- 页面跟随 magpie 的明暗主题，主色为蓝色
- 内置插件图标同时用于插件列表、页面标题与打印小卡

## 安装与启用

从 npm 安装（推荐）：

```powershell
magpie plugin add keep-token-magpie
```

或直接加载本地目录：

```powershell
magpie plugin add D:\Project_AI\keep-token-magpie
```

> 包名是 `keep-token-magpie`，插件 id `keep-token-remind` 和偏好文件 `keep-token-remind-prefs.json` 保持不变，避免影响已有配置与缓存。

或在 `magpie` 的「扩展 → 插件 → 已安装」中确认 **KEEP-看板** 已启用，然后从侧边栏点击 **KEEP-看板** 打开页面。

要求：

- magpie 已启动，本机网关可访问（默认 `127.0.0.1:2916` 或配置中的端口）
- 页面服务默认使用 `127.0.0.1:3478`；端口被占用时可在插件选项中修改 `port`

修改 `ui/` 下的前端文件后刷新插件页面即可生效；修改 `index.js`、`server.mjs` 后需要在 magpie 中停用再启用插件，或重启 magpie。

## 目录结构

```
keep-token-magpie/
├─ package.json                 # 包元数据、脚本与 magpie 页面声明
├─ index.js                     # 插件入口：空钩子 + default.server 页面服务入口
├─ server.mjs                   # 本地网页服务、接口、鉴权、偏好读写
├─ page/                        # magpie 托管的带路页（iframe 沙箱内跳转到本地服务）
│  ├─ index.html
│  ├─ boot.js
│  ├─ icon.png                  # 插件页面图标
│  └─ icon.svg                  # 图标矢量源文件
├─ ui/                          # 看板前端页面（由 server.mjs 托管）
│  ├─ index.html
│  ├─ app.js
│  └─ style.css
├─ src/balance/                 # magpie 数据查询与归一化
│  ├─ config.js                 # 网关地址与配置目录发现
│  ├─ client.js                 # magpie 本地 API 客户端
│  ├─ normalize.js              # 账号与额度关联、归一化、汇总
│  ├─ checkin.js                # 今日签到状态判定（读取 plugin-checkin.json + logins.json）
│  ├─ service.js                # getBalances 聚合入口
│  ├─ usage.js                  # 用量快照与额度历史
│  ├─ recent-requests.js        # 最近请求记录
│  ├─ provider-icons.js         # 供应商图标加载与品牌兜底
│  └─ format.js                 # CLI 表格与摘要格式化
├─ bin/balance.mjs              # 命令行：查询账号余额、额度与今日签到状态
├─ docs/magpie-balance-api.md   # magpie 本机接口实测结构说明
├─ examples/                    # 可选扩展模板（默认不加载）
├─ test/                        # Node 内置测试：插件入口、余额、签到判定、页面服务
└─ scripts/                     # 独立沙箱测试脚本（PowerShell / Shell）
```

## 数据来源与处理规则

### magpie 接口

本插件通过本机网关读取以下接口（请求头 `Authorization: Bearer magpie-keep-token-remind`）：

| magpie 接口 | 用途 |
| --- | --- |
| `GET /v1/magpie/accounts` | 已登录账号列表 |
| `GET /v1/magpie/quotas?kept=1` | 账号额度（缓存）或实时额度（不带 `kept=1`） |
| `GET /v1/magpie/usage?period=today\|7d\|30d` | 用量概览、供应商 / 账号 / 模型聚合 |
| `GET /v1/magpie/usage/requests?limit=N` | 最近请求记录 |
| `GET /v1/magpie/quotas/history?days=N` | 额度历史趋势 |

网关地址按以下优先级解析：显式 `--base` / `baseUrl` → 环境变量 `MAGPIE_ADDR`、`MAGPIE_URL` → `gateway.json` 的 `addr` → `settings.json` 的 `port` → 默认 `127.0.0.1:3425`。

### 账号与额度关联

1. 同 provider 下 `quota.alias === account.label`
2. 同 provider 下 `quota.user === account.user`
3. 交叉匹配 `quota.user === account.label` / `quota.alias === account.user`
4. 该 provider 下唯一账号与唯一 quota 时直接匹配
5. 多个相同 `user` 且无 `alias` 的 quota 按返回顺序分配
6. 未匹配的 quota 作为 `orphan` 条目保留

账号状态：`ok` 正常、`disabled` 已停用、`no_usage` 启用但无额度条目、`error` 额度查询出错。

### 签到状态

签到状态不经过网关接口，直接读取 magpie 配置目录（`~/.config/magpie`，或 `$XDG_CONFIG_HOME/magpie`）下的两个本地文件：

| 本地文件 | 用途 |
| --- | --- |
| `plugin-checkin.json` | magpie 内置签到记录，键为 `供应商\|home`，值包含 `day`、`at`、`outcome`、`credit`、`streak`、`msg` 等字段 |
| `logins.json` | 已登录账号记录，用其 `agent`（去掉 `plugin:` 前缀）与 `home` 把账号对应到签到记录 |

1. 以 `供应商|home` 建立索引，同时按 `供应商|user` 建立账号名索引
2. 账号优先按 `供应商 + 账号名` 匹配；匹配不到且该供应商只有一条登录记录时，按 `供应商|供应商` 兜底；该供应商有多条记录时不做兜底，避免串号
3. 记录日期等于本地今天时按 `outcome` 判定：`claimed` / `done` / `success` → `已签到`（`done`），`captcha` → `待验证`（`manual`），`failed` / `error` → `失败`（`failed`），`inactive` → `无活动`（`inactive`）
4. 记录日期不是今天时，除 `inactive` 仍显示 `无活动` 外，一律算 `未签到`（`missing`），并保留最近一次记录的时间与原因供悬停查看
5. 完全没有签到记录的账号返回 `none`，列表显示 `—`
6. 列表「签到」列仅在今日已签到时附带本次积分（`已签到 +100`），其他状态只显示徽标；悬停提示包含状态、积分、连续天数、签到时间与失败原因
7. 签到文件缺失或解析失败不影响余额查询，账号签到状态为空，列表显示 `—`

### 额度显示

- 额度进度条显示在文本前，优先展示主额度窗口；重置 / 耗尽 / 过期列只显示时间
- WorkBuddy 等包含总额度的账号按总额度口径显示余额（例如总额度减已用额度），而不是直接显示备用额度明细
- 缓存字段、无额度等缺失值统一显示为 `—`

## 页面服务与接口

页面运行在 magpie 的沙箱 iframe 内，无法直接访问本地端口，因此：

1. `page/index.html` + `page/boot.js` 作为带路页，读取 `magpie.ready`、`magpie.options`、`magpie.service` 后跳转到本地服务（桌面端 `http://127.0.0.1:3478/`，`magpie web` 下使用反代地址）
2. `server.mjs` 托管真正的看板前端并提供接口；根页面注入一次性随机页面口令到 `<meta name="magpie-key">`，前端请求接口时携带 `x-plugin-key`

`server.mjs` 提供的接口（除 `/api/ping` 外均需页面口令）：

| 接口 | 说明 |
| --- | --- |
| `GET /api/ping` | 服务标识与版本，免鉴权 |
| `GET /api/balances` | 账号余额与额度，每个账号附带今日签到 `checkin`（`status`、`day`、`at`、`outcome`、`credit`、`streak`、`message`）；支持 `live=1`、`provider=<id>`、`enabledOnly=1` |
| `GET /api/usage?period=today\|24h\|7d\|30d` | 用量快照 |
| `GET /api/usage-history?days=N` | 额度历史，`days` 范围 1–90，默认 7 |
| `GET /api/requests?limit=N` | 最近请求，`limit` 最大 50，默认 10 |
| `GET /api/prefs` | 读取已保存偏好 |
| `POST /api/prefs` | 保存偏好字段 `sort`、`sortDir`、`provider`、`maskAccounts`、`pinned` |

安全约束：

- 仅监听 `127.0.0.1`，只接受回环 `Host`
- 页面 HTML 仅响应导航请求；接口校验一次性口令，禁止跨站读取
- 返回数据只保留看板需要的字段，不透传 magpie 原始账号密钥
- CSP 限制为同源脚本 / 样式与内联样式，禁止 `object`、`base-uri`

单独调试页面服务（不经过 magpie 宿主）：

```powershell
npm run page
# 浏览器打开 http://127.0.0.1:3478/

# 或指定端口
node .\server.mjs --port 3480
```

## 命令行工具

`bin/balance.mjs` 可在终端输出全部账号余额与额度，npm link 后命令名为 `magpie-balance`；`--json` 输出中每个账号额外带有今日签到对象 `checkin`（`status`、`day`、`at`、`outcome`、`credit`、`streak`、`message`）：

```powershell
# 默认读取 magpie 缓存（kept=1）
node .\bin\balance.mjs

# 输出 JSON
node .\bin\balance.mjs --json

# 实时刷新、只看某个供应商、隐藏停用账号
node .\bin\balance.mjs --live --provider workbuddy --enabled-only

# 指定网关地址与超时
node .\bin\balance.mjs --base 127.0.0.1:2916 --timeout 20000
```

## 开发与测试

要求 Node.js 22+，无需安装依赖。

```powershell
npm test            # 运行插件入口、余额查询、签到判定、页面服务测试
npm run page        # 单独启动看板页面服务
npm run balance     # 运行命令行余额查询
npm run sandbox     # Windows 独立沙箱中加载真实 magpie 验证
```

在独立沙箱（不会修改本机 magpie 配置与登录信息）中测试：

```powershell
pwsh -File .\scripts\sandbox-test.ps1
```

```bash
bash ./scripts/sandbox-test.sh
```

### 扩展模板

`examples/` 中提供网关钩子、中间件、Agent 适配与独立页面模板，默认不会被加载。需要时在 `package.json` 的 `magpie` 字段中声明对应入口即可，详见文件内注释。

## 常见问题

**页面打不开或提示本地服务未运行**

确认 magpie 正在运行、插件已启用，且 `127.0.0.1:3478` 未被其他程序占用；也可以在 magpie 插件选项中修改 `port`。修改入口或服务端文件后需要停用再启用插件，或重启 magpie。

**插件列表仍显示旧的供应商或登录按钮**

本插件不提供任何登录方式。如果之前加载过旧版占位供应商，magpie 可能把旧记录缓存在 `~/.config/magpie/plugin-providers.json`。退出 magpie，删除其中 `spec` 指向本插件目录的旧条目（例如 `id: "acme"`），再重新启动 magpie。

**刷新后数据没有变化**

「刷新缓存」只读取 magpie 已保存的额度结果；需要向厂商重新查询时请点击「实时刷新」。用量数据来自 magpie 本地统计接口，与 magpie 自身的统计周期一致。

**签到列显示「未签到」或「—」**

签到列读取 magpie 内置签到记录（`plugin-checkin.json` + `logins.json`），记录会在 magpie 完成每日签到后更新。显示「未签到」表示今天还没有该账号的成功签到记录（悬停可查看最近一次失败或待验证的原因），显示「—」表示该供应商没有每日签到活动或 magpie 未记录。在 magpie 完成签到后刷新页面即可看到「已签到」及本次积分。

**供应商图标缺失**

优先使用 magpie 的供应商图标缓存，缺失时使用内置品牌图标，再退化到供应商首字母色块；可在 magpie 中刷新供应商信息后重新打开页面。

## 许可

MIT