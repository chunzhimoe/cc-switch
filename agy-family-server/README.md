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

cc-switch 会把本机 Antigravity 会话按 UTC 日期和会话聚合成切片，并按小时聚合成 `hourlyBuckets`，调用 `POST /api/report` 上报；额度快照和仪表盘摘要分别使用 `quotaSnapshot` 与 `GET /api/summary`。仪表盘支持 `1h` / `5h` / `24h` 以及 `range=custom&startAt=&endAt=` 自定义 Unix 秒时段查询，并展示“时段活跃分布”时间线。

## 数据口径

- 用量按 `(member_id, account_key, date_utc, session_id, slice_part)` 幂等 upsert，重复上报同一切片不会重复累计。新版 cc-switch 把同一会话按额度池拆成 `slice_part = gemini` / `third_party` / `unknown`，重置当天在重置前的部分再加 `:pre` 后缀；收到拆分切片时会删除同一会话、同一天旧版客户端上报的未拆分行（`slice_part = ''`），避免重复计费。
- Gemini 和 Claude / GPT 是两个独立额度池，费用、会话数、会话实测额度和个人分摊分别记录（`familyTotalByPool`、成员的 `poolUsage`）。模型名无法识别的记为 `unknown`，不会被算进任何一个池；旧版客户端没有拆分的混用会话只能按其 `model` 归类。`familyTotal` 是两个池在各自周期内的合计。
- 日期统一使用 UTC 的 `YYYY-MM-DD`。
- 服务器只保存聚合后的会话切片和配额快照，不保存 prompt、代码或会话内容。
- “本重置周期”（current_week）中，Gemini 用量只统计 Gemini 周期内的数据，Claude / GPT 用量只统计 Claude / GPT 周期内的数据（`poolWindows`）；页面顶部的时间窗口跟随 Gemini 周期。
- 重置按时清零：快照里的重置时间一旦过去，即使之后没人上报新快照，该池也立即视为 0% 已用、新周期从重置时刻开始（`latestQuota.rolledOverTiers`、`cycleTiers[].rolledOver`），上一周期的费用和分摊不再计入。没有重置时间的池（满额、新周期尚未开始计时）从最近一次已知的重置时刻起算。
- 周期清理以所有每周额度中最早的当前周期起点为界（周期起点未知的池至少保留最近 7 天），避免 Gemini 重置时删掉 Claude 窗口内的数据；没有新快照的上报也会按已过去的重置时间清理旧周期数据。
- 服务器自动清理周期边界之前的 `usage_slices`、`usage_hourly` 和过期 `quota_snapshots`，但会保留边界前最近 1 条基线快照，确保新周期个人额度从 0% 起算。无法识别重置周期时仅以 5000 条快照作为极端兜底，并跳过 60 秒内内容完全相同的重复快照。

## 表结构升级

Fly.io / Node 后端（`server/node-server.mjs`）启动时自动迁移：`usage_slices` 重建为带 `slice_part` 的主键（原有行保留为 `slice_part = ''`），`usage_hourly` 增加 `bucket_usage_json` 列。已有的 Cloudflare D1 库不会自动迁移；直连 D1（非 `UPSTREAM_URL` 代理）时需手动按 `schema.sql` 重建 `usage_slices` 并给 `usage_hourly` 增加 `bucket_usage_json TEXT NOT NULL DEFAULT '{}'`。

## 测试

```bash
node test/verify_reset_windows.mjs
node test/verify_pool_split.mjs
node test/verify_dashboard_render.mjs   # 需要能找到 cc-switch 的 node_modules/jsdom
```
