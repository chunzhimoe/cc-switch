# Antigravity 家庭组用量上报与弹窗提醒

## 修改目标与背景

围绕 Google AI Ultra / Antigravity 家庭组补齐三层能力：

1. 在 cc-switch 本地按 Antigravity 账号维度归因会话用量，避免多个家庭成员或同一用户的多个账号混在一个 `_agy_session` 占位供应商里。
2. 提供一个可独立部署的 Cloudflare Workers + D1 家庭组用量聚合服务，供最多 5 名成员上报会话 token/费用和 `/usage` 配额快照。
3. 在 cc-switch 中按账号、日期、会话把 `/usage` 配额百分比变化归因到本地会话，上报到家庭组服务，并在个人阈值或剩余额度越线时弹出提醒，同时提供家庭组用量面板和配置界面。

相关工作分散在本仓库 cc-switch 与同级目录 `../agy-family-server`；后者是独立 Worker 项目，不属于本 Git 仓库。

## 第一阶段：Antigravity 账号维度会话用量

### 修改文件及核心符号

- `src-tauri/src/services/agy_account/mod.rs`：新增/完善 `agy_account_provider_id`、`parse_agy_account_provider_id`、`normalize_account_key`、当前 live account key 解析与账号状态读取辅助。
- `src-tauri/src/services/agy_account/tests.rs`：补充账号 key 规范化、provider id 解析和状态辅助测试。
- `src-tauri/src/services/session_usage_agy.rs`：会话导入时根据 Google 登录 profile/keychain 中的 email 或 subject 将请求写入 `_agy_account:<account>`；无法定位账号时保留 `_agy_session`；保留游标增量导入与 request id 去重，并为只被测试调用的 helper 添加 `#[cfg(test)]`。
- `src-tauri/src/services/usage_stats.rs`：把 `_agy_account:<account>` 显示为 `Antigravity (<account>)`，并保持 `_agy_session` 为 `Antigravity (Session)`。
- `src-tauri/src/services/usage_stats/tests.rs`：补充账号归因展示相关测试。
- `src/components/usage/providerLabel.ts`、`tests/components/usageProviderLabel.test.ts`：前端把账号维度 Antigravity 占位供应商名映射到正确图标/应用展示。
- `src-tauri/src/commands/auth.rs`：切换 Antigravity 默认账号前先把切出账号的最近会话落库，避免更换钥匙串后归错账号。

### 行为差异

修改前 Antigravity 本地会话导入只能使用 `_agy_session`，同一家庭组或同一设备上的账号无法区分。修改后能够解析当前登录账号并把每次会话用量写入账号专属 provider id；UI 中能看到具体账号，同时保留无法归因时的兼容占位。

## 第二阶段：独立家庭组聚合服务

在 `/Users/chunzhi/Documents/ccs/agy-family-server` 创建了零运行时依赖的 Cloudflare Workers + D1 项目：

- `wrangler.toml`：Worker 名称、入口、compatibility date 与 D1 binding。
- `package.json`、`tsconfig.json`：Wrangler/Workers TypeScript 项目配置；本机未执行 `npm install`。
- `schema.sql`：`usage_slices` 与 `quota_snapshots` 两张表及索引。
- `src/index.ts`：HTTP API 与嵌入式 Web Dashboard。
- `README.md`：中文部署说明。

API 要点：

- `GET /api/health` 公开健康检查。
- `POST /api/report` 接收 camelCase 的 `memberId`、`memberName`、`accountKey`、`slices`、`quotaSnapshot`，批量幂等 upsert 会话切片，返回 `todaySummary` 与 `weeklySummary`。
- `GET /api/summary` 按 `accountKey`、`range`、`memberId`、`scope` 返回家庭总计、成员排行、会话明细和最新配额快照；支持 `accountKey=all`。
- `GET /api/accounts` 返回已知账号列表。
- 配置了 `FAMILY_API_KEY` 时通过 Bearer token 保护 API，并对 token 做常量时间比较。
- `/` 是零外部 CDN 依赖的网页看板，包含配额卡片、家庭汇总、成员明细、最近会话和本地存储的 API key/member id 设置。

## 第三阶段：cc-switch 家庭组上报、配额归因、提醒与 UI

### 后端

- `src-tauri/src/services/agy_family.rs`：新增核心服务。
  - `AgyFamilyConfig` 持久化到 settings key `agy_family_config_v1`。
  - `AgyFamilyQuotaState` 持久化到 settings key `agy_family_quota_state_v1`，不改数据库 schema version。
  - `known_local_agy_accounts` 汇总代理日志、本地账号文件和最近账号状态。
  - `attribute_quota_delta` 记录 `/usage` tier baseline；首次采样只建基线，后续 utilization delta 按会话 token 增量比例分摊到 session，`resetsAt` 变化视为窗口重置。
  - `collect_account_slices` 严格只读取 `_agy_account:<tracked-account>`，按 UTC 日期和 session 聚合 token、费用、首尾时间，并附带已累计的 `quotaDeltas`。
  - `evaluate_alerts` 支持每日费用、每周费用、每日 token、家庭费用占比、低剩余额度五类提醒及冷却时间。
  - `report_and_check_alerts` 先刷新本地 Antigravity 会话导入，再按需采样 `/usage`，逐账号 POST `/api/report` 并通过 Tauri 事件发出提醒；全局 async mutex 防止并发上报破坏配额归因状态。
  - `fetch_summary`、`test_connection` 和完整 server DTO 与 Worker camelCase 合约对齐。
- `src-tauri/src/commands/agy_family.rs`：新增六个 Tauri command：`get_agy_family_status`、`save_agy_family_config`、`sync_agy_family_now`、`fetch_agy_family_summary`、`test_agy_family_connection`、`emit_test_agy_family_alert`。
- `src-tauri/src/services/mod.rs`、`src-tauri/src/commands/mod.rs`、`src-tauri/src/lib.rs`：注册模块和命令；启动后增加轻量后台循环，按配置间隔自动上报，错误只记录日志，不影响启动。

### 前端

- `src/lib/api/agyFamily.ts`：新增 TypeScript DTO、默认配置和六个 Tauri command wrapper。
- `src/lib/api/index.ts`：导出 `agyFamilyApi`。
- `src/components/usage/agyFamilyFormat.ts`：新增数字、金额、时间和 tier 名称格式化辅助。
- `src/components/usage/AgyFamilyAlertDialog.tsx`：全局监听 `agy-family-alert` 事件，按账号队列弹出提醒，展示严重级别、当前值、阈值、额度窗口和操作按钮。
- `src/App.tsx`：全局挂载提醒 Dialog；“查看家庭组用量”切换到 usage 页面并发出打开面板事件。
- `src/components/usage/AgyFamilySheet.tsx`：新增家庭组用量 Sheet。
  - 概览页：账号和范围选择、立即采样上报、打开网页看板、最新配额卡片、个人汇总、成员排行、我的/全部会话明细。
  - 配置页：启用、服务端地址、共享密钥、成员信息、上报间隔、自动采样、追踪账号、测试连接、保存、阈值、冷却时间和测试弹窗。
  - 评审后修正：概览页是否已配置、默认账号、打开网页 URL 和“我的 member id”都只读取已保存的 `status.config`，未保存的 `draft` 仅用于设置表单；手动同步后同时刷新状态与 summary。
- `src/components/usage/UsageDashboard.tsx`：新增 Users 图标入口，并监听 `cc-switch:open-agy-family-sheet`。
- `src/i18n/locales/{en,zh,zh-TW,ja,ko,de,ru,tr}.json`：补齐结构一致的 `usage.agyFamily` 文案。

## 评审修正

- `evaluate_alerts` 有 8 个参数，显式添加 `#[allow(clippy::too_many_arguments)]`；原 `alert` helper 已有同样豁免。
- `/usage` 采样分支由 `is_some + expect` 改为 `if let Some(account) = live_tracked.as_ref().filter(...).cloned()`，避免 clippy `unnecessary_unwrap`。
- `AgyFamilySheet.tsx` 改为从 `@/lib/api` 消费 `agyFamilyApi`/`settingsApi`，避免 `agyFamilyApi` 桶导出未被使用导致 knip 报 unused export。
- 手工复查了 `agy_family.rs` 与 `commands/agy_family.rs` 中明显的 `too_many_arguments`、`unnecessary_unwrap`、`needless_borrow`、`redundant_closure` 和未使用符号风险；本机未运行真实 clippy。

## 验证命令与结果

本仓库规则禁止本机执行 `cargo build/test/check/clippy`、前端构建、tsc、vitest 或 npm install；验证只能交给 CI/远程环境。

已执行并通过：

```text
rustfmt --edition 2021 --check <所有相关 Rust 文件>
# PASS

npx prettier --check <所有相关 TypeScript/TSX/JSON 文件>
# PASS: All matched files use Prettier code style!

jq empty src/i18n/locales/*.json
# PASS

# 递归比较 8 个 locale 文件中的 usage.agyFamily key paths
# PASS：8 个文件结构一致

git diff --check
# PASS

# 新增未跟踪文件 trailing whitespace grep
# PASS
```

独立 Worker 项目曾额外执行过：

```text
/Users/chunzhi/Documents/ccs/cc-switch/node_modules/.bin/prettier --check src/index.ts package.json tsconfig.json
# PASS

sqlite3 :memory: ".read schema.sql" ".tables"
# quota_snapshots  usage_slices

node --check <提取出的 dashboard 内联 JS>
# dashboard js syntax: OK
```

## 未验证事项与风险

- Rust 单元测试已写入 `agy_family.rs`、`session_usage_agy.rs`、`agy_account/tests.rs`、`usage_stats/tests.rs`，但从未在本机执行；结果待 CI。
- TypeScript 严格类型检查、knip、vitest 均未运行；大面积 `AgyFamilySheet.tsx` 仍有待 CI 确认。
- Worker 项目未执行 `npm install`、`tsc`、`wrangler dev` 或部署。
- 服务器端 low-quota 快照是账号级共享状态，可能来自任一成员的采样；个人阈值依赖服务端 `memberId` 与本地配置一致。
- 首次 `/usage` 采样只建立 baseline，不会把采样前已经存在的 utilization 错误归到当前会话。
- API key 按需求保存在本地 settings key-value 存储中，不是系统钥匙串。

## Git 状态

- 仓库：`/Users/chunzhi/Documents/ccs/cc-switch`
- 分支：`merge/upstream-v4.0.47`
- 本次全部代码、测试、i18n 与本归档在工作树中尚未提交。
- 未执行 `git commit` 或 `git push`，因此没有本次修改的 commit hash，也不能声称已上传。
- `../agy-family-server` 是仓库外独立目录，同样未在本次流程中提交/推送。

## 追加：上报间隔与 D1 写入节省

- `report_interval_secs` 的可配置范围从 `60..=3600` 放宽到 `60..=86400`（1 分钟到 24 小时）。
- 家庭组设置页在自定义秒数输入框下新增 5m、15m、30m、1h、2h 快捷预设，并补充本地化说明。
- 后台/定时上报现在为每个 `(account, UTC date, session)` 保存紧凑指纹；只有请求数、四类 token、费用、会话 5h/周配额消耗或模型发生变化的切片才会重新 upsert 到 D1。手动“立即采样并上报”仍发送全部切片，可作为重建 D1 后的全量回填。
- 上报成功后按账号最多保留 2000 个切片指纹，避免本地 state 无限增长。
