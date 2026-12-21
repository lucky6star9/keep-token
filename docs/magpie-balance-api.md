# magpie 本地账号与额度接口实测记录

探测日期：2026-12-18；本机 magpie 版本：`0.1.6157`；监听地址：`127.0.0.1:2916`（来自 `~/.config/magpie/gateway.json` 的 `addr`）。

请求头：`Authorization: Bearer magpie-keep-token-magpie`（本机网关接受任意 key，带 `magpie-<应用id>` 前缀会按该应用记录用量）。

## 1. 网关地址发现

优先级（实现见 `src/balance/config.js`）：

1. 显式参数 `--base`
2. 环境变量 `MAGPIE_ADDR` / `MAGPIE_URL`
3. `~/.config/magpie/gateway.json` 的 `addr`（运行时写入的实际监听地址）
4. `~/.config/magpie/settings.json` 的 `port`
5. 默认 `127.0.0.1:3425`

配置目录：`$XDG_CONFIG_HOME/magpie`，未设置时为 `~/.config/magpie`（Windows 为 `%USERPROFILE%\.config\magpie`）。

## 2. `GET /v1/magpie/accounts`

返回：

```json
{
  "data": [
    {
      "provider": "workbuddy",
      "providerName": "WorkBuddy",
      "id": "16 位十六进制账号 id",
      "pin": "workbuddy/<id>",
      "kind": "account",
      "label": "账号显示名（可能是昵称 / 手机号 / 邮箱）",
      "user": "账号用户标识（昵称 / 邮箱 / 用户名）",
      "plan": "Free plan",
      "on": true
    }
  ],
  "object": "list"
}
```

实测（本机）：13 个账号、10 个供应商，`kind` 均为 `account`，其中 1 个 `on: false`。支持 `?provider=<id>` 过滤；`?models=1|full` 可附带模型列表。

## 3. `GET /v1/magpie/quotas?kept=1`

返回：

```json
{
  "data": [
    {
      "provider": "lobster",
      "name": "LobsterAI",
      "kind": "subscription",
      "plan": "免费",
      "user": "ur***om",
      "alias": "18***82",
      "windows": [
        {
          "name": "Credits",
          "used": 55.9,
          "remaining": 44.1,
          "display": "8609 / 15400",
          "amount": 8609.49,
          "limit": 15400,
          "unit": "credits",
          "resetsAt": "2026-12-19T00:00:00Z",
          "runsOutAt": "2026-12-20T00:00:00Z",
          "runsOut": 190.51,
          "aside": false,
          "balance": 8609,
          "balanceText": "8,609",
          "outlasts": 5788,
          "text": "…",
          "spent": 0,
          "spentSince": "…"
        }
      ],
      "balance": "$12.40",
      "readAt": "2026-12-18T07:59:00Z",
      "until": "2026-12-31T00:00:00Z",
      "lastServedAt": "…",
      "actions": [{ "id": "top-up", "label": "充值" }],
      "error": ""
    }
  ],
  "object": "list"
}
```

实测（本机）：12 条额度记录，对应 12 个启用账号；停用的 `codex` 账号没有额度记录。

- `?kept=1`：读缓存，响应不含 `actions`；
- 不带 `kept`：实时刷新，会多出 `actions`；
- `windows[].used` / `remaining` 为百分比；`amount` / `limit` 为窗口计数；`balance` / `balanceText` 用于预付钱包；
- 条目可带 `error` 字段（读取失败原因）。

## 4. 账号与额度的关联规则

额度条目**没有 `id` / `pin`**，因此按以下优先级在**同 provider** 内关联（每条 quota 只能使用一次）：

| 优先级 | 规则 | 说明 |
|---|---|---|
| 1 | `quota.alias === account.label` | 最强匹配。实测 `raccoon`、`lobster`、`wps-lingxi`、`astudio` 带 `alias`，均等于账号 `label` |
| 2 | `quota.user === account.user` | 实测 `workbuddy`、`minimax-code`、`trae-cn`、`loomy`、`monkeycode` 可用 |
| 3 | `quota.user === account.label` 或 `quota.alias === account.user` | 交叉兜底 |
| 4 | 该 provider 下唯一候选 | 账号与 quota 都只剩一个时直接匹配 |
| 5 | 多个同 `user` 的 quota（无 alias） | 按返回顺序依次分配（`matchedBy: "user-order"`） |
| 6 | 仍未匹配的 quota | 作为 `orphan` 条目输出，保留 `provider` / `alias` / `user` / `windows` |

本机实测：13 个账号中 12 个启用账号全部匹配成功（`matchedBy` 为 `alias` 或 `user`），无孤儿额度；1 个停用账号无额度，标记为 `disabled`。

## 5. 条目状态定义

| status | 含义 |
|---|---|
| `ok` | 启用且有额度数据（或来自 orphan 的额度条目） |
| `disabled` | 账号 `on: false` |
| `no_usage` | 账号启用，但没有对应的额度条目（例如按量付费 Key、不支持用量的供应商） |
| `error` | 额度条目带有 `error` 字段 |

## 6. 其他可用接口

- `GET /v1/magpie/quotas/history?days=7`：返回 `{ data: [ { provider, user, lines } ] }`，最多 45 天，后续可做额度趋势；
- `GET /v1/magpie/accounts?provider=<id>`：按 provider 过滤；
- `GET /v1/magpie/usage?period=today|7d|30d|all`：网关流量统计（不含额度）。