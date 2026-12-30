# Univer Workspace Metrics API

`apps/metrics-api` 是查询 Univer Workspace 数据库的只读指标服务。它通过
`/metrics-api/...` 返回按 UTC 天分组的时间序列，供内部看板或报表使用。服务只执行
`SELECT` 查询，不运行业务迁移，也不启动 Workspace 的其他模块。文件创建和用户注册来自产品库，
Univer 文件内容编辑来自协同库。

## API

所有端点只接受 `GET`，成功响应为 JSON。

| 端点                                                    | 说明                                            |
| ------------------------------------------------------- | ----------------------------------------------- |
| `GET /metrics-api`                                      | 列出可用指标和端点                              |
| `GET /metrics-api/health`                               | 检查服务与数据库连接                            |
| `GET /metrics-api/users/registrations?from=...&to=...`  | 每天注册的用户数                                |
| `GET /metrics-api/documents/created?from=...&to=...`    | 每天新建的文档数                                |
| `GET /metrics-api/users/activation?from=...&to=...`     | 每天新用户的激活率                              |
| `GET /metrics-api/users/signup-methods?from=...&to=...` | 每天按首次建号方式分组的账号数及占比            |
| `GET /metrics-api/edits/first-24h?from=...&to=...`      | 每天注册用户 24 小时内首次编辑率                |
| `GET /metrics-api/edits/repeat-7d?from=...&to=...`      | 24 小时内编辑者首次编辑日后第 1 至 7 天再编辑率 |
| `GET /metrics-api/edits/users-7d?from=...&to=...`       | 每天为终点的最近 7 个完整 UTC 自然日编辑人数    |
| `GET /metrics-api/users/registrations-by-country?from=...&to=...` | 每天按建号时国家/地区分组的注册人数及占比 |

`from` 和 `to` 必填，区间为左闭右开 `[from, to)`。每个值可以是：

- Unix 毫秒时间戳；
- 带 `Z` 或时区偏移的 ISO 8601 时间；
- `YYYY-MM-DD` UTC 日期。`from` 从该日 `00:00:00Z` 开始，`to` 包含该日，
  所以 `to=2026-01-02` 的右边界是 `2026-01-03T00:00:00Z`。

时间按 UTC 日历日分组；响应会为区间内每一天返回一个桶，没有数据的日期补 `0`。
`users.registrations` 只统计 `users.kind = 'human'` 的用户；
`documents.created` 统计 `resources` 表中的每一行，包括上传的 Blob 文件。
纯文件夹 Node 没有 Resource，因此不计入文档数。

### 新用户激活率

`users.activation` 按注册日给出新用户队列：

- 新用户：`users.kind = 'human'` 且 `created_at` 在注册日内的用户；
- 新建文件：`resources` 创建者（`nodes.created_by`），以及在 Worktree 中新建的
  `worktree_node_intents`；
- 编辑文件：已完成的 `replace_blob_content` Operation、协同库
  `collaboration_history_records` 中的主干编辑（`start_revision > 1`），以及
  `collaboration_worktree_changesets` 中的草稿编辑；
- 评论和创建纯文件夹不算激活。

`windowDays` 可选，默认 `1`（注册当天 UTC 日内激活），范围为 `1` 到 `365`。
激活窗口从用户注册时间开始，到注册 UTC 日之后第 `windowDays` 天的 `00:00:00Z` 结束。
端点返回每天的新用户数、已激活用户数和 `activationRate`（0 到 1，没有新用户时为 `null`）。
查询时间范围决定注册日队列，队列的激活窗口可以延伸到 `to` 之后。

响应示例：

```json
{
  "metric": "users.activation",
  "from": "2026-01-01T00:00:00.000Z",
  "to": "2026-01-03T00:00:00.000Z",
  "timezone": "UTC",
  "windowDays": 7,
  "summary": {
    "newUsers": 10,
    "activatedUsers": 4,
    "activationRate": 0.4
  },
  "buckets": [
    {
      "date": "2026-01-01",
      "newUsers": 10,
      "activatedUsers": 4,
      "activationRate": 0.4
    }
  ]
}
```

计数类指标的响应示例：

```json
{
  "metric": "users.registrations",
  "from": "2026-01-01T00:00:00.000Z",
  "to": "2026-01-03T00:00:00.000Z",
  "timezone": "UTC",
  "total": 2,
  "buckets": [
    { "date": "2026-01-01", "count": 1 },
    { "date": "2026-01-02", "count": 1 }
  ]
}
```

### 首次建号方式

`users.signup-methods` 按注册 UTC 日统计 `users.kind = 'human'` 的账号首次创建方式，
每个桶和汇总都返回各方式的 `count` 与 `share`（`count / 当日建号总数`，没有账号时为
`null`）。方式由创建账号时同事务写入的凭据推导：

- 与 `users.created_at` 同时创建的 `password_credentials` 记为 `password`；
- 与 `users.created_at` 同时创建的 `external_identities` 记为对应 `github`、`google`
  或 `discord`；
- 以上都没有但 `users.email` 非空记为 `email`（邮箱验证码建号）；
- 其余记为 `unknown`。

这个指标只统计**首次建号**。换一种方式登录已有账号不会产生新的 `users` 行，因此不计入。
数据库没有登录尝试、登录成功或"老账号主动登录"的持久化事件：
`email_login_codes` 只保留约一小时且没有 `user_id`，OAuth 与密码登录不落库，
`login_sessions` 不记录登录方式且过期会被删除。因此"各方式发起人数、24 小时内成功人数及
完成率、老账号主动登录人数"不能从当前数据库还原。

### 编辑行为

有效编辑事件与 `users.activation` 的编辑口径一致，只取 `users.kind = 'human'` 的用户：

- 协同库 `collaboration_history_records` 中 `start_revision > 1` 的主干编辑；
- 协同库 `collaboration_worktree_changesets` 中的草稿编辑（payload 的 `userID`）；
- 产品库已完成的 `replace_blob_content` Operation。

新建文件、上传、打开文件、同步他人修改都不是有效编辑。

- `edits.first-24h`：按注册 UTC 日分队列，分子是注册后 `[registered_at,
registered_at + 24h)` 内至少有一次有效编辑的用户数，分母是同日注册人数；窗口从每个
  用户自己的注册时间起算，不按日界截断。
- `edits.repeat-7d`：按同样的注册 UTC 日分队列，分母是该队列中上述 24 小时内编辑者，
  分子是这些人中在首次编辑 UTC 日之后的第 1 至 7 个 UTC 自然日
  （`[first_edit_day + 1d, first_edit_day + 8d)`）再次有效编辑的用户数。

两个端点都返回每天的分子、分母和比例，并带 `observing` 标记。`observing: true` 表示到
服务端当前时间为止，该队列的 24 小时或再编辑观察窗口还没有走完，比例是观察中的暂定值。

### 7 个完整自然日编辑人数

`edits.users-7d` 的每个桶以日期 `D` 为终点，统计 UTC 日 `[D-6, D]` 内有效编辑过的新老
人类用户去重人数。`summary.users` 是最后一个桶的 7 天窗口人数，并返回该窗口的
`windowStart` / `windowEnd`。如果桶的最后一天还没有过完，`observing` 为 `true`。

### 注册账号国家/地区

`users.registrations-by-country` 按注册 UTC 日统计 `users.kind = 'human'` 的新账号，按建号时
`users.country_code` 分组，每个桶和汇总返回各国家/地区的 `count` 与 `share`。`country_code`
为空（或未知）的账号单列为 `unknown`，并计入当日总数分母；没有账号时 `share` 为 `null`。
`country_code` 来自建号时的网络位置：优先取 CloudFront 的 `CloudFront-Viewer-Country`
请求头，缺失或无效时用 `X-Forwarded-For` / `request.ip` 的 IPv4 地址经 `ip3country` 兜底
（详见 `apps/workspace/docs/data-model.md`），不是用户自填的值。`users.region_code` 也随账号
保存（IP 兜底时为空），当前指标只按国家分组。

这里只覆盖模块 1 的"新注册"分组；"官网首访"和"活跃用户期内首次活跃"的网络位置由 PostHog 埋点补齐
（事件与口径见 [docs/analytics.md](../workspace/docs/analytics.md)）。内部/测试人类账号在 PostHog 侧
通过项目 Internal and test filters 或环境变量名单排除，数据库表结构未改。

## 暂未提供的分享指标

以下指标不能从当前数据库还原：

- 分享带来的注册用户数：注册来源只写入现有的 Prometheus counter 和 `workspace.signup`
  日志，没有落库到 `users` 或单独的归因表；
- 分享文件数：`node_link_sharing` 只保存每个 Node 的当前设置和首次创建时间，没有开启、
  关闭和重新开启的历史，无法按天还原准确的分享操作；
- 分享页面的访问人数：分享页访问只写入 Prometheus counter 和 `workspace.share_page`
  日志，且没有访客身份，无法区分独立访客，也会包含链接预览爬虫；
- 分享注册转化率：依赖分享注册用户数和分享页面访问人数，因此同样无法从数据库计算。

要做这些指标，需要 Workspace 先持久化归因和分享事件；仅凭当前表只能给出近似值或当前快照。

## 「OfficeLab 新增数据需求与统计口径」支持情况

| 模块                    | 判定           | 依据与缺口 |
| ----------------------- | -------------- | ---------- |
| 1. 国家/地区 | 数据库部分支持；PostHog 补齐 | 已实现：`users.registrations-by-country` 给出"新注册"分组（`users.country_code`，未知单列并计入分母）。PostHog 埋点补齐"官网首访"（`officelab_page_view` 的 `$geoip_country_code`）和"活跃用户期内首次活跃"（`officelab_user_registered`/文件/活跃事件的 `country_code` 或 `$geoip_country_code`）。事件契约与口径见 [docs/analytics.md](../workspace/docs/analytics.md)。内部/测试账号通过 PostHog 内部账号过滤或环境变量排除。 |
| 2. 官网转化             | PostHog 埋点支持（非 metrics-api 端点） | 官网新增 `officelab_page_view`、`officelab_cta_click`（带 7 天 `website_visitor_id`、`ref=website`），产品新增 `officelab_arrival`、`officelab_user_registered`（带 `website_visitor_id`）。官网与产品必须使用同一个 PostHog 项目。入口点击率、30 分钟内产品到达率、7 天内注册率的口径见 [docs/analytics.md](../workspace/docs/analytics.md)。官网访客数按 OfficeLab 落地页访客统计。 |
| 3. 登录与注册           | 数据库部分支持；PostHog 补齐 | 已实现：`users.signup-methods` 给出各方式首次建号人数及占比。PostHog 新增 `officelab_login_attempted`、`officelab_login_succeeded`、`officelab_user_registered`（`method`、`is_new_account`、`attempt_id`、`user_id`），可算各方式发起人数、24 小时内成功人数及完成率、首次建号人数及占比、老账号主动登录人数（换方式不计入新增）。CLI/Discord bot/自动登录不纳入。口径见 [docs/analytics.md](../workspace/docs/analytics.md)。 |
| 4. 新建文件             | PostHog 埋点支持（非 metrics-api 端点） | 新增 `officelab_file_create_started`、`officelab_file_created`、`officelab_file_opened`、`officelab_file_saved`，带 `resource_id`/`file_type`/`flow_id`，可算每步人数、流失率、30 分钟完成率。创建成功在服务端 201 或异步 ACK 上报，打开在服务端真实成功点上报。已知近似见文档。 |
| 5. 上传文件             | PostHog 埋点支持（非 metrics-api 端点） | 新增 `officelab_upload_clicked`（`upload_batch_id`）、`officelab_upload_completed`（同批次）、`officelab_file_opened`（同批 `resource_id`），可算每步人数、流失率和 30 分钟内打开同批至少一份的完成率。Office 导入走客户端 ACK 且无 `resource_id`，无法进入打开步骤。 |
| 6. 编辑行为             | 支持           | 已实现 `edits.first-24h`、`edits.repeat-7d`、`edits.users-7d`。详见上文"编辑行为"和"7 个完整自然日编辑人数"，未用 PostHog 重做。 |
| 7. 文件使用             | PostHog 埋点支持（非 metrics-api 端点） | 新增 `officelab_file_usage_session`（`session_id`、`active_ms`、`file_type`、`source`、`opened`/`edited`/`saved`）、`officelab_file_active_10s`、`officelab_file_opened`。客户端只在可见+聚焦+60 秒内有输入时累计前台时长。可算按类型和来源的打开人数/次数、编辑人数/会话数、人均有效前台时长。 |
| 8. 活跃用户 DAU/WAU/MAU | PostHog 埋点支持（非 metrics-api 端点） | 活跃口径用 `officelab_file_created`、`officelab_upload_completed`、`officelab_file_saved`、`officelab_file_active_10s` 去重人类用户；按 UTC 日计算当天/滚动 7 天/滚动 30 天。 |
| 9. 用户留存 D1/D7/D30   | PostHog 埋点支持（非 metrics-api 端点） | 按 `officelab_user_registered` 的注册 UTC 日分队列，分子是第 1/7/30 天当天出现模块 8 活跃事件的同批用户；观察期未满标 `observing`。 |
| 10. Agent 使用人数      | PostHog 埋点支持（仅浏览器 Agent，非 metrics-api 端点） | 新增 `officelab_agent_request_accepted`（已登录人类用户在浏览器 Agent 中主动发送且本地 runtime 受理成功，按 `user_id` 去重）。本地 DSH Agent（`apps/agent`）的本地受理点未埋点；MCP/CLI 自动调用、Agent 账号认证、token 签发、仅打开入口不计。 |

统一规则中的"排除内部、测试和机器人账号"：数据库按 `users.kind = 'agent'` 排除 Agent 账号；
人类内部/测试账号在 PostHog 侧通过项目 Internal and test filters 或 `POSTHOG_EXCLUDED_USER_IDS` /
`POSTHOG_EXCLUDED_EMAILS` / `POSTHOG_EXCLUDED_EMAIL_DOMAINS`（以及前端 `VITE_POSTHOG_EXCLUDED_USER_IDS`）
排除，未新增 `users` 列。新指标的比例都同时返回分子和分母；`observing` 为 `true` 表示观察期
未满，应标注"观察中"。上述 PostHog 指标不在 metrics-api 中提供端点，查询口径见
[docs/analytics.md](../workspace/docs/analytics.md)。

## 配置

| 变量                          | 默认值                                                    | 说明                                                                                       |
| ----------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `HOST`                        | `127.0.0.1`                                               | 监听地址                                                                                   |
| `PORT`                        | `3030`                                                    | 监听端口                                                                                   |
| `LOG_LEVEL`                   | `info`                                                    | Pino 日志级别                                                                              |
| `METRICS_API_TOKEN`           | 未设置                                                    | 设置后所有 `/metrics-api` 请求必须携带 `Authorization: Bearer <token>`；令牌至少 32 个字符 |
| `DATABASE_PROVIDER`           | `sqlite`                                                  | `sqlite` 或 `postgres`                                                                     |
| `DATABASE_FILE`               | `.data/univer-workspace.sqlite`                           | SQLite 产品数据库文件，路径相对于进程工作目录                                              |
| `COLLABORATION_DATABASE_FILE` | 与 `DATABASE_FILE` 同目录的 `univer-collaboration.sqlite` | SQLite 协同数据库文件                                                                      |
| `DATABASE_URL`                | 未设置                                                    | `DATABASE_PROVIDER=postgres` 时的 PostgreSQL 连接 URL                                      |

服务以只读模式打开 SQLite，也只发送查询语句。部署时仍应使用只读数据库账号或只读网络权限。
PostgreSQL 的产品库和协同库在同一个数据库中，激活率会读取 `collaboration` schema。
生产环境应设置 `METRICS_API_TOKEN`，或用网络策略限制访问。
启动时连接数据库失败会每秒重试一次，最多尝试 5 次；仍然失败则启动失败退出。

## 本地运行

在仓库根目录安装依赖后，将 `DATABASE_FILE` 指向 Workspace 的数据文件。通过
`pnpm --filter` 启动时工作目录是 `apps/metrics-api`，因此使用
`../workspace/.data/univer-workspace.sqlite`。协同库默认使用同目录下的
`univer-collaboration.sqlite`：

```bash
DATABASE_FILE="$PWD/apps/workspace/.data/univer-workspace.sqlite" \
  pnpm --filter @univerjs/univer-workspace-metrics-api dev
```

也可以把 [`apps/metrics-api/.env.example`](.env.example) 复制为
`apps/metrics-api/.env`。

```bash
curl 'http://127.0.0.1:3030/metrics-api/users/registrations?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/documents/created?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/users/activation?from=2026-01-01&to=2026-01-31&windowDays=7'
curl 'http://127.0.0.1:3030/metrics-api/users/signup-methods?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/edits/first-24h?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/edits/repeat-7d?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/edits/users-7d?from=2026-01-01&to=2026-01-31'
curl 'http://127.0.0.1:3030/metrics-api/users/registrations-by-country?from=2026-01-01&to=2026-01-31'
```

## 镜像

CI 的 `Deploy Workspace` 工作流在 `BuildDockerImage` 任务中构建并推送
`colla-workspace-metrics-api` 镜像，标签与 Workspace 镜像一致。该步骤只推送镜像，不触发
Metrics API 的 Helm 部署。

```bash
docker build -f apps/metrics-api/Dockerfile -t univer-workspace-metrics-api .
```

使用 SQLite 时，把 Workspace 的数据目录挂载进容器，并指定数据库文件。协同库默认从产品库
所在目录查找：

```bash
docker run --rm -p 3030:3030 \
  -v "$PWD/apps/workspace/.data:/data" \
  -e DATABASE_FILE=/data/univer-workspace.sqlite \
  -e METRICS_API_TOKEN="$METRICS_API_TOKEN" \
  univer-workspace-metrics-api
```

使用 PostgreSQL 时：

```bash
docker run --rm -p 3030:3030 \
  -e DATABASE_PROVIDER=postgres \
  -e DATABASE_URL='postgresql://workspace@db/workspace' \
  -e METRICS_API_TOKEN="$METRICS_API_TOKEN" \
  univer-workspace-metrics-api
```

SQLite 数据库处于 WAL 模式时，执行查询还需要能读取与它同目录的 `-wal` 和 `-shm` 文件。
