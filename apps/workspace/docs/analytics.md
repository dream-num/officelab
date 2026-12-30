# OfficeLab 产品分析埋点契约（PostHog）

本文记录 OfficeLab 通过 PostHog 补充的产品指标埋点、事件契约、各模块的 HogQL 查询口径和已知缺口。
它不替代 `apps/metrics-api` 的数据库指标；现有数据库指标保持不变，本文只覆盖无法从产品库还原的部分。

## 同一个 PostHog 项目

官网 `univer.ai` 与 OfficeLab 必须写入**同一个 PostHog 项目**，否则官网访客无法与产品内注册关联。

- 浏览器（官网与 OfficeLab Web）使用同一个公开 project API key。
- OfficeLab Server 使用同一项目的 server key（`POSTHOG_API_KEY`），部署时由 pod 环境注入。
- 不引入 PostHog personal API key；本轮不新增 metrics-api 查询接口，查询在 PostHog 中执行。

## 配置

| 变量                             | 位置                                                                 | 说明                                                          |
| -------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------- |
| `VITE_POSTHOG_KEY`               | Web 构建期（Docker build-arg，由对应部署构建环境的 GitHub secret `POSTHOG_KEY` 传入） | 浏览器 project key；未设置时 Web 端全部 no-op                 |
| `VITE_POSTHOG_HOST`              | Web 构建期（Docker build-arg，由对应部署构建环境的 GitHub variable `POSTHOG_HOST` 传入） | 默认 `https://us.i.posthog.com`                               |
| `VITE_POSTHOG_EXCLUDED_USER_IDS` | Web 构建期（由对应部署构建环境的 GitHub variable `POSTHOG_EXCLUDED_USER_IDS` 传入） | 逗号分隔的内部/测试账号 user id，前端命中后不上报             |
| `POSTHOG_API_KEY`                | Server 运行期（pod env）                                             | 未设置时 Server 端全部 no-op；不写进 CI workflow              |
| `POSTHOG_HOST`                   | Server 运行期（pod env）                                             | 默认 `https://us.i.posthog.com`                               |
| `POSTHOG_EXCLUDED_USER_IDS`      | Server 运行期                                                        | 逗号分隔的用户 id                                             |
| `POSTHOG_EXCLUDED_EMAILS`        | Server 运行期                                                        | 逗号分隔的邮箱；在注册/邮箱验证码登录等能拿到邮箱的调用点生效 |
| `POSTHOG_EXCLUDED_EMAIL_DOMAINS` | Server 运行期                                                        | 逗号分隔的邮箱域，大小写不敏感                                |

`VITE_*` 不设置或本地开发/测试环境（`import.meta.env.PROD` 为 false）时 Web 端 no-op。
`POSTHOG_API_KEY` 未设置时 Server 端使用 no-op 实现，事件采集不会报错或阻塞请求。
浏览器端遵守 GPC（`navigator.globalPrivacyControl`）和 DNT，命中时不上报。

## 隐私边界

所有事件只发送显式事件，关闭 `autocapture`、pageview/pageleave、session replay、exception capture、
surveys、feature flags 和 heatmaps。属性经过白名单过滤，**不采集**文件名、文件内容、邮箱、展示名、
用户名、头像或完整 URL。仅使用：

- 第一方随机 id：`officelab_device_id`（浏览器持久化，1 年）、`website_visitor_id`（官网首访 7 天）、
  流程 id（`flow_id`、`attempt_id`、`upload_batch_id`、`session_id`）。
- 业务 id：`user_id`、`resource_id`、`node_id`。
- 非敏感属性：`method`、`file_type`、`source`、`save_source`、`active_ms`、`country_code` 等。

浏览器事件使用 PostHog GeoIP 从请求 IP 解析国家（需在 PostHog 项目 Settings → **GeoIP** 开启），
查询 `$geoip_country_code`。Server 端所有事件以 `disableGeoip: true` 发送，不会落到 pod 出口 IP；
其 `country_code` 来自 `users.country_code`（注册）或请求的 CloudFront Viewer Location / IP 兜底
（文件创建、打开、保存、上传完成）。

## 事件契约

所有 OfficeLab 事件带 `app: 'officelab'`、`surface: 'web' | 'server'`、`schema_version`。

### 身份与登录（Server）

| 事件                        | 触发点                                                   | 关键属性                                                                                  |
| --------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `officelab_login_attempted` | 密码登录、邮箱验证码发送、GitHub/Google/Discord 登录跳转 | `method`（password/email/github/google/discord）、`attempt_id`、`website_visitor_id`      |
| `officelab_login_succeeded` | 登录成功（含邮箱/OAuth 首次建号）                        | `method`、`is_new_account`、`attempt_id`、`user_id`、`country_code`、`website_visitor_id` |
| `officelab_user_registered` | 密码注册、邮箱验证码首次建号、OAuth 首次建号             | `method`、`is_new_account: true`、`user_id`、`country_code`、`website_visitor_id`         |

`login_attempted` 使用浏览器匿名 `device_id` 作为 distinct id（没有时用 `attempt_id`）；
`login_succeeded` 使用 `user_id`，并向 PostHog alias 匿名 id → `user_id`。`attempt_id` 通过
24 小时有效的 HttpOnly cookie `workspace_login_attempt` 在发起与成功之间传递。CLI/AOuth 自动
登录、Discord bot 登录、Agent 账号认证不发送登录事件；Agent/机器人账号一律不发送任何事件。

### 文件创建与上传

| 事件                            | 来源                                                                 | 触发点                                                  | 关键属性                                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `officelab_file_create_started` | Web                                                                  | 在新建对话框选定文件类型                                | `file_type`、`source: "new"`、`flow_id`                                                                                    |
| `officelab_file_created`        | Server（同步 201）/ Web（异步 202 完成后 ACK）                       | 资源创建成功                                            | `resource_id`、`node_id`、`file_type`、`source: "new"`、`flow_id`、`country_code`（server）                                |
| `officelab_upload_clicked`      | Web                                                                  | 选择文件或拖放上传时，一次选择一个 `upload_batch_id`    | `upload_batch_id`、`file_count`、`entry`（picker/drop）                                                                    |
| `officelab_upload_completed`    | Server（Blob 上传完成）/ Web（Office 导入 ACK）                      | 上传文件创建成功                                        | `resource_id`、`node_id`、`file_type`、`upload_batch_id`、`flow_id`；导入为 `file_type: "import"`                          |
| `officelab_file_opened`         | Server                                                               | `POST /api/resources/:id/open` 成功（仅登录的人类用户） | `resource_id`、`node_id`、`file_type`、`source`（known created/uploaded）、`flow_id`、`country_code`、`website_visitor_id` |
| `officelab_file_saved`          | Server（Blob 内容替换成功）/ Web（协作文档本地 mutation 后同步成功） | 本人修改并保存成功                                      | `resource_id`、`file_type`、`save_source`（blob_replace/univer_collaboration）、`save_result: "success"`                   |

`file_type`：Univer Unit 为 `sheet`/`doc`/`slide`/`board`/`base`/`pdf`；Blob 使用 media type
（如 `application/pdf`）；Office 导入 ACK 使用 `import`。
`flow_id` 由浏览器在选定类型时生成并通过请求头传递到同一创建请求；`upload_batch_id` 贯穿一次上传
选择中的每个文件。服务端在注册/创建/上传时通过第一方 header/cookie 读取 `website_visitor_id`。

### 文件使用与前台时长（Web）

| 事件                           | 触发点                                                  | 关键属性                                                                                                   |
| ------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `officelab_file_active_10s`    | 单个 Resource 单个 UTC 日累计有效前台时长首次达到 10 秒 | `resource_id`、`file_type`、`source`、`active_ms`                                                          |
| `officelab_file_usage_session` | 编辑器关闭、切走或页面隐藏时                            | `resource_id`、`file_type`、`source`、`session_id`、`active_ms`、`opened`、`edited`、`saved`、`end_reason` |

有效前台时长只在页面可见、窗口聚焦且最近 60 秒内有输入（指针/键盘/滚轮/触摸）时累计；
切到后台、失焦或空闲满 60 秒暂停。`officelab_file_active_10s` 通过 localStorage 按
`UTC 日期 + resource_id` 去重，同一文件同一天只发一次。

### Agent（Web）

| 事件                               | 触发点                                                             | 关键属性                                    |
| ---------------------------------- | ------------------------------------------------------------------ | ------------------------------------------- |
| `officelab_agent_request_accepted` | 已登录人类用户在浏览器 Agent 中主动发送消息，本地 runtime 受理成功 | `user_id`、`agent_surface: "browser_agent"` |

覆盖范围：内置 **浏览器 Agent**（`web/src/features/agents`）的用户主动 `start`/`send`。
本地 DSH Agent（`apps/agent`）通过本地 `/api/uwh/session-prompt` 受理，不经过 Workspace Server，
本轮未埋点；MCP/CLI 自动调用、Agent 账号认证、token 签发、仅打开入口都不发送该事件，避免
与“用户主动发起”重复计数。该事件是浏览器事件，按 `user_id` 去重统计使用人数；不是服务端
持久化请求记录，页面离线或 SDK 被拦截时可能缺失。

### 官网归因（univer.ai 与原产品）

官网（univer.ai，同一个 PostHog 项目）新增并由现有 consent/allowlist 发送：

| 事件                  | 触发点                                            | 关键属性                                                           |
| --------------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| `officelab_page_view` | OfficeLab 落地页每次页面加载                      | `website_visitor_id`、`page_path`、`locale`                        |
| `officelab_cta_click` | 点击指向 `https://officelab.univer.ai` 的产品入口 | `website_visitor_id`、`placement`、`destination`、`ref: "website"` |

官网在 analytics 允许时创建并持久化 7 天的首访 `website_visitor_id`；拒绝 consent 时清除且不传。
点击产品入口时把 `ref=website&website_visitor_id=<id>` 加到跳转 URL；产品首屏上报
`officelab_arrival` 并把它保存 7 天（localStorage + 同名 cookie），注册事件带上该 id。

产品端：

| 事件                | 触发点       | 关键属性                                 |
| ------------------- | ------------ | ---------------------------------------- |
| `officelab_arrival` | 产品首屏加载 | `website_visitor_id`、`ref`、`page_path` |

## 指标口径与 HogQL

所有时间按 UTC 日。比例都必须同时返回分子与分母。观察期未满的队列标 `observing`。
下面的查询以 `properties.app = 'officelab'` 或官网事件为准；需要调整内部账号时，在查询里再排除
内部/测试账号 user id，或使用 PostHog 项目级 Internal and test filters。

### 1. 国家/地区

三组人群分别取**首次**事件的网络位置：

- 官网首访：`officelab_page_view` 第一次出现时按 `$geoip_country_code` 分组。分母为全部首访访客，
  未知（`''`/`null`）单列并计入分母。
- 新注册：`officelab_user_registered` 的 `country_code` 分组；也可继续用 metrics-api 的
  `users.registrations-by-country`（DB 已实现）。
- 活跃用户期内首次活跃：下面模块 8 的活跃用户集合里，每个用户在该周期内第一次活跃事件的
  `country_code`（Server 事件）或 `$geoip_country_code`（Web 事件），未知单列计入分母。

```sql
-- 官网首访国家（按首次出现，未知计入分母）
SELECT coalesce(nullif(properties.$geoip_country_code, ''), 'unknown') AS country, count() AS visitors
FROM events
WHERE event = 'officelab_page_view' AND properties.app IS NULL
  AND timestamp >= toDateTime('2026-01-01 00:00:00', 'UTC')
GROUP BY country ORDER BY visitors DESC
```

### 2. 官网转化

- 入口点击率 = 点击产品入口人数 ÷ 同期官网访客数。
  分子：`officelab_cta_click` 去重 `distinct_id`；分母：`officelab_page_view` 去重 `distinct_id`。
- 产品到达率 = 带跳转标识（`ref = 'website'` 且 `website_visitor_id` 非空）的点击中，
  30 分钟内出现对应 `officelab_arrival`（同 `website_visitor_id`）的比例。
- 官网访客注册率 = 首访后 7 天内首次建号的访客数 ÷ 同批官网首访人数。
  分子：`officelab_user_registered` 中 `website_visitor_id` 非空的去重修过的访客，且注册时间
  ≤ 首访时间 + 7 天；分母：同期 `officelab_page_view` 去重 `distinct_id`。
  **假设**：官网访客数按 OfficeLab 落地页访客统计，不含全站其他页面。

```sql
-- 产品到达率分子（30 分钟内到达）
SELECT count(DISTINCT c.properties.website_visitor_id) AS arrived
FROM events c
JOIN events a
  ON a.properties.website_visitor_id = c.properties.website_visitor_id
 AND a.event = 'officelab_arrival'
 AND a.timestamp BETWEEN c.timestamp AND c.timestamp + INTERVAL 30 MINUTE
WHERE c.event = 'officelab_cta_click'
  AND c.properties.ref = 'website'
  AND c.properties.website_visitor_id != ''
```

### 3. 登录与注册

- 每种方式发起人数：`officelab_login_attempted` 按 `method` 去重 `distinct_id`（匿名设备/attempt）。
- 24 小时内成功人数及完成率 = `officelab_login_succeeded` 中对应 `method` 且在该次发起后 24 小时内
  成功的去重人数 ÷ 发起人数。因登录成功后 alias 到 `user_id`，人数按 PostHog person 去重。
- 各方式首次建号人数及占比：`officelab_user_registered` 按 `method` 计数 ÷ 全部注册人数
  （也可继续用 `users.signup-methods`）。
- 老账号主动登录人数：`officelab_login_succeeded` 中 `is_new_account = false` 的去重 `user_id`。
- 换方式登录不算新增：只有 `officelab_user_registered`（首次建号）计入首次建号；登录成功但
  `is_new_account = false` 不计入。**已知近似**：邮箱验证码多次请求只保留最后一次 `attempt_id`，
  发起与成功的配对按最近一次发起计算。

### 4. 新建文件

漏斗：`officelab_file_create_started` → `officelab_file_created` → `officelab_file_opened`
（同一 `resource_id`，创建后 30 分钟内）→ `officelab_file_saved`（同一 `resource_id`，创建后
30 分钟内本人保存成功）。

- 每步人数按去重用户；流失率 = 未进入下一步人数 ÷ 到达本步人数；完成率 = 30 分钟内走完流程
  的人数 ÷ 流程发起人数。
- “注册后 24 小时内第一次新建”取 `officelab_file_created` 中用户注册时间后 24 小时内最早一次；
  需要与该用户的 `officelab_user_registered.timestamp` 关联。
- 创建成功：正常路径在 Server 201 的上报；只有异步创建（202）在客户端轮询完成后补报。
- 已知近似：`file_saved` 对 Univer Unit 是本地 mutation 后协作者状态回到 SYNCED 时上报，不区分
  具体命令是否改变了内容；Blob 保存走服务端替换成功点。

### 5. 上传文件

漏斗：`officelab_upload_clicked`（一次选择一个 `upload_batch_id`）→ `officelab_upload_completed`
（同批至少一份，按 `upload_batch_id`）→ `officelab_file_opened`（同批任一 `resource_id`）。

- 每步人数按去重用户；流失率/完成率同上；完成率为 30 分钟内打开同批至少一份的比例。
- “注册后 24 小时内第一次上传”按 `officelab_upload_completed` 的最早时间。
- 已知近似：Office 文档导入（`import`）走客户端 ACK 上报，没有 `resource_id`，无法进入“打开”
  步骤；只上传 Blob 的批次可完整关联。

### 6. 编辑行为

继续使用 metrics-api 的 `edits.first-24h`、`edits.repeat-7d`、`edits.users-7d`，不用 PostHog 重做。
`officelab_file_saved` 只用于新建/上传漏斗的“本人保存成功”步骤。

### 7. 文件使用

按 `file_type` 分组并区分 `source`（created/uploaded/unknown）：

- 打开人数/次数：`officelab_file_opened` 去重用户数 / 事件数（也可用 `officelab_file_usage_session`
  的 `opened`）。
- 编辑人数/会话数：`officelab_file_usage_session` 中 `edited = true` 去重用户数 / 去重 `session_id`。
- 人均时长 = 有效前台总时长（`officelab_file_usage_session.active_ms` 之和）÷ 可测的打开人数
  （去重 `distinct_id`，仅包含有 session 事件的用户）。
- 切后台/失焦/空闲 60 秒暂停由客户端计时器保证；页面崩溃或强制结束可能丢失最后一个 session（近似）。
- `officelab_file_active_10s` 用于“当日单文件有效前台使用满 10 秒”的活跃判定。

```sql
SELECT properties.file_type, properties.source,
  count(DISTINCT distinct_id) AS users,
  count() AS sessions,
  sum(coalesce(toInt64(properties.active_ms), 0)) AS active_ms
FROM events
WHERE event = 'officelab_file_usage_session'
GROUP BY properties.file_type, properties.source
```

### 8. 活跃用户 DAU/WAU/MAU

活跃 = 当天出现以下任一事件的去重人类用户：
`officelab_file_created`、`officelab_upload_completed`、`officelab_file_saved`（有效编辑/保存）、
`officelab_file_active_10s`（单文件当日有效前台使用满 10 秒）。Agent 请求、打开文件、同步他人修改、
官网事件不算活跃。按 UTC 日汇总后取当天、滚动 7 天、滚动 30 天的去重人数。
**已知近似**：`file_saved` 的编辑口径可能包含空保存；Agent/机器人账号已排除。

### 9. 用户留存 D1/D7/D30

按注册 UTC 日分队列：分母是该队列 `officelab_user_registered` 去重用户数；分子是注册后第 1、7、30 天
（UTC 自然日内）当天出现模块 8 任一活跃事件的同批用户数。观察期未满的队列（服务端当前时间 <
注册日 + N 天）标 `observing`。需要同一套事件，已知近似同模块 8。

### 10. Agent 使用人数

`officelab_agent_request_accepted` 去重 `property user_id`（或 `distinct_id`，已 identify 到账号），
即“用户主动发起且被受理”的使用人数；只打开入口、自动调用不计。覆盖浏览器 Agent；
本地 DSH Agent 入口本轮没有受理埋点，如实说明不在覆盖范围。

## 已知不可测/近似汇总

- 官网转化依赖官网与产品写入同一 PostHog 项目，且浏览器/服务端事件都开启并正确配置 key。
- `website_visitor_id` 只来自 OfficeLab 官网落地页跳转；直接从搜索/其他入口进入产品没有该 id，
  不参与官网访客注册率的分母/分子关联。
- 活跃国家/日期依赖客户端事件是否成功上报；PostHog 默认异步发送，离线或拦截时可能缺失。
- 内部/测试账号：Server 端按 `POSTHOG_EXCLUDED_USER_IDS`/`_EMAILS`/`_EMAIL_DOMAINS` 排除，前端按
  `VITE_POSTHOG_EXCLUDED_USER_IDS` 排除；若需覆盖所有来源（含邮箱未知的登录事件），建议同时在
  PostHog 项目 Settings → **Internal and test filters** 配置内部账号过滤。
- 本地 DSH Agent（`apps/agent`）的用户主动请求未埋点。
- metrics-api 不新增 PostHog 查询接口，上述查询需在 PostHog 中运行；不引入 personal API key。
