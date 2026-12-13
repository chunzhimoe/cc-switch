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

- 用量按 `(member_id, account_key, date_utc, session_id)` 幂等 upsert，重复上报同一切片不会重复累计。
- 日期统一使用 UTC 的 `YYYY-MM-DD`。
- 服务器只保存聚合后的会话切片和配额快照，不保存 prompt、代码或会话内容。
- “本重置周期”（current_week）的用量、会话和时间线按 Gemini 每周额度的重置时间划分；Claude / GPT 每周额度的个人分摊按其自身的重置窗口单独计算；周期清理以所有每周额度中最早的窗口起点为界，避免 Gemini 重置时删掉 Claude 窗口内的数据。
- 服务器自动清理周期边界之前的 `usage_slices`、`usage_hourly` 和过期 `quota_snapshots`，但会保留边界前最近 1 条基线快照，确保新周期个人额度从 0% 起算。无法识别重置周期时仅以 5000 条快照作为极端兜底，并跳过 60 秒内内容完全相同的重复快照。
