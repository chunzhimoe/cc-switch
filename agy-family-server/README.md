# Antigravity 家庭组用量服务

这是一个零运行时依赖的 Cloudflare Workers + D1 小服务，用来汇总 5 位家庭成员在同一个 Google AI Ultra 家庭组下的 Antigravity 会话用量、费用估算和配额变化。

## 部署

1. 安装依赖并登录 Cloudflare，然后创建 D1：

   ```bash
   npm install
   wrangler login
   wrangler d1 create agy-family-usage
   ```

2. 把命令输出里的 `database_id` 填入 `wrangler.toml`。

3. 初始化远端表结构：

   ```bash
   npm run db:migrate:remote
   ```

   本地调试则使用：

   ```bash
   npm run db:migrate:local
   npm run dev
   ```

4. 设置家庭成员共用的访问密钥。请使用足够长的随机串：

   ```bash
   wrangler secret put FAMILY_API_KEY
   ```

   可选地在 `wrangler.toml` 的 `[vars]` 中设置 `FAMILY_NAME`；不设置时默认为 `Google AI Ultra 家庭组`。

5. 部署：

   ```bash
   npm run deploy
   ```

部署成功后打开 Worker 地址即可看到内置仪表盘。`GET /api/health` 不需要密钥，可用于检查服务是否在线。

## 家庭成员如何配置 cc-switch

每位成员在 cc-switch 的 Antigravity 家庭组用量设置中填写：

- Worker 地址，例如 `https://agy-family-usage.<account>.workers.dev`
- 同一个 `FAMILY_API_KEY`
- 自己的成员 ID 和显示名
- 当前使用的 Google 账号邮箱

cc-switch 会把本机 Antigravity 会话按 UTC 日期和会话聚合成切片，并按小时聚合成 `hourlyBuckets`，调用 `POST /api/report` 上报；新版客户端还会把每一次请求作为独立调用通过 `POST /api/calls` 上报（按请求精确归属时间、账号和设备）。额度快照和仪表盘摘要分别使用 `quotaSnapshot` 与 `GET /api/summary`。仪表盘支持 `1h` / `5h` / `24h` 以及 `range=custom&startAt=&endAt=` 自定义 Unix 秒时段查询，并展示“时段活跃分布”时间线、设备状态和未识别账号列表。

## 数据口径

- 服务器从不删除用量数据：`usage_slices`、`usage_hourly` 和 `usage_calls` 永久保留，跨周重置不影响 `7d` / `30d` / `all` 等历史区间；只有 `quota_snapshots` 仍按周期清理（保留边界前最近 1 条基线快照）。
- 每个 `(member_id, date_utc, session_id)` 只有一个来源参与计数，记录在 `usage_sources`：逐次调用（`calls`）、拆分切片（`split`）和旧版未拆分切片（`legacy`）中请求数最多者获胜，平局时 calls 优先于 split、split 优先于 legacy。同一批上报到达后立刻重算涉及的 key，与到达顺序无关；客户端只上传了当天一部分调用时切片仍然获胜，调用补齐后自动反超。
- 逐次调用按 `(member_id, call_id)` 幂等 upsert，重发可以修正计数和费用，但空账号永远不会覆盖已识别的账号；账号为空的调用不计入家庭合计，单独列在“未识别账号”里，可以在仪表盘把它归入某个成员的账号（`POST /api/assignments`，查询时生效、可撤销）。
- 用量切片按 `(member_id, account_key, date_utc, session_id, slice_part)` 幂等 upsert，重复上报同一切片不会重复累计。新版 cc-switch 把同一会话按额度池拆成 `slice_part = gemini` / `third_party` / `unknown`，重置当天在重置前的部分再加 `:pre` 后缀。
- Gemini 和 Claude / GPT 是两个独立额度池，费用、会话数、会话实测额度和个人分摊分别记录（`familyTotalByPool`、成员的 `poolUsage`）。模型名无法识别的记为 `unknown`，不会被算进任何一个池；旧版客户端没有拆分的混用会话只能按其 `model` 归类。`familyTotal` 是两个池在各自周期内的合计。
- Carbon 模型消耗额度是标价的 3 倍，所以费用按 3 倍计入合计、个人分摊、告警和“未统计”（`CARBON_QUOTA_WEIGHT`）。加权只在查询时做，库里保存的仍是原始费用，历史数据同样生效。旧版切片按该会话主要使用的模型判断；旧版小时数据不带分模型费用，混用其他模型的小时不加权。
- 日期统一使用 UTC 的 `YYYY-MM-DD`。
- 服务器只保存聚合后的会话切片、逐次调用的计数和配额快照，不保存 prompt、代码或会话内容。
- “本重置周期”（current_week）中，Gemini 用量只统计 Gemini 周期内的数据，Claude / GPT 用量只统计 Claude / GPT 周期内的数据（`poolWindows`）；逐次调用按自身的精确时间戳过滤，跨越重置的会话只有重置后的部分计入。页面顶部的时间窗口跟随 Gemini 周期。
- 重置按时清零：快照里的重置时间一旦过去，即使之后没人上报新快照，该池也立即视为 0% 已用、新周期从重置时刻开始（`latestQuota.rolledOverTiers`、`cycleTiers[].rolledOver`），上一周期的费用和分摊不再计入。没有重置时间的池（满额、新周期尚未开始计时）从最近一次已知的重置时刻起算。
- 在仪表盘设置套餐（pro / ultra5 / ultra20）和 pro 基准价格后，摘要会给出每个池的“未统计”用量：套餐容量 × 已用百分比减去所有成员已上报的用量；同时根据已上报用量反推基准价格供校准。
- 设备状态来自每次上报携带的 `deviceId` / `deviceName` / `clientVersion` / `os`，空调用批量也作为心跳更新在线时间；超过 15 分钟未见的设备在仪表盘标记为离线。
- 新旧客户端混用的过渡期内，同一小时同一账号可能既有旧客户端的 `usage_hourly` 聚合行（或旧设备 `default` 的行），又有新客户端的逐次调用：1h / 5h / 24h / 自定义区间和时间线只取逐次调用、具名设备聚合、旧设备 `default` 聚合三者中请求数最多的一方（平局时逐次调用优先于具名设备、具名设备优先于 `default`），避免升级后重复计数；按会话统计的区间（7d / 30d / all / 本重置周期）不受影响，仍按 `usage_sources` 的每会话来源裁决。

## 表结构升级

Fly.io / Node 后端（`server/node-server.mjs`）启动时自动迁移：`usage_slices` 重建为带 `slice_part` 的主键（原有行保留为 `slice_part = ''`），`usage_hourly` 增加 `bucket_usage_json` 列，并创建 `usage_calls`、`usage_sources`、`devices`、`account_assignments`、`settings` 表（同时为存量切片回填 `usage_sources`）。已有的 Cloudflare D1 库不会自动迁移；直连 D1（非 `UPSTREAM_URL` 代理）时需手动按 `schema.sql` 重建 `usage_slices`、给 `usage_hourly` 增加 `bucket_usage_json TEXT NOT NULL DEFAULT '{}'` 并创建新表。

## 测试

```bash
node test/verify_reset_windows.mjs
node test/verify_pool_split.mjs
node test/verify_calls.mjs
node test/verify_dashboard_render.mjs   # 需要能找到 cc-switch 的 node_modules/jsdom
```
