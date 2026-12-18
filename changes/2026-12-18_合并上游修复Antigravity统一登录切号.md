# 合并上游：修复 Antigravity 统一登录下的切号与用量归属

## 背景与根因
- 本机 Antigravity 2.41.3 于 2026-12-18 04:11 UTC 切换到 Unified Google Session：生成 `~/.gemini/antigravity-unified-session` 标记文件，登录存入钥匙串 `gemini:antigravity-unified`，旧条目 `gemini:antigravity` 被移除。
- fork 4.0.58 的 `services/agy_account/keychain.rs` 只读写旧条目，导致：
  1. 切号写入旧条目，Antigravity 不读，切号无效。
  2. `agy_account::current_live_account_key_blocking` 读不到当前登录，`session_usage_agy` 把 04:11:58 之后的会话记为 `_agy_session`，家庭组上报只查 `_agy_account:<email>`，于是“手动上报”成功但服务器收不到当天用量（本机核实：`_agy_session` 29 条，04:11:58–05:07:28；服务器 chunzhi 最后活动停在 12-17 08:06）。
- 上游 `869907db5`（fix(agy): support Unified Google Session login and keychain switching）已修复；按用户要求整体合并上游 `upstream/main` = `4b7132360`（上游 4.0.57，ahead 336 / fork ahead 112，合并基 `62c1fce7f`）。

## 合并决策
- 原则同 `2026-12-02_合并上游v4.0.47.md`：上游结构为底，重挂 fork 功能。79 个冲突文件已解决。
- Antigravity：`agy_account/keychain.rs`、`subscription_agy.rs` 等采用上游实现（按标记文件选择 unified / legacy 槽位）；fork 仅在其上保留 `agy_account/mod.rs` 的账号归属函数（`AGY_ACCOUNT_PROVIDER_PREFIX`、`agy_account_provider_id`、`current_live_account_key_blocking`，现经上游 `AgyLogin` 读当前活动槽位）与 `session_usage_agy.rs` 的按账号 provider 归属。`agy_family` 相关文件与 4.0.58 完全一致。
- 数据库：上游与 fork 都占用了 v31（上游 `enabled_qoder`、fork `enabled_windsurf`）。保留上游 v30→v31 原样，新增 v31→v32 对 `mcp_servers`/`skills` 幂等补 `enabled_qoder` 与 `enabled_windsurf`，`SCHEMA_VERSION = 32`；`enabled_droid` 不占版本号，每次启动幂等补列；保留 fork v17/v18 修复。新增/调整测试 `migrate_v30_to_v32_adds_windsurf_columns_with_default_disabled` 及 fork-v31 库迁移测试。
- `src/whats-new/4.0.48`–`4.0.57.json` 保留 fork 版本；版本号保持 4.0.58；`labeler.yml` 保持删除；`ci.yml` 取上游并保留 fork 触发方式与 `agy_family`/`windsurf` 路径过滤。
- 应用注册、i18n（8 种语言键集合一致）、MCP/Skills DAO、deeplink、托盘测试等按并集合并（上游 Qoder 等新应用 + fork Windsurf/Droid）。
- `ProviderForm.presetRows.golden` 快照取上游版本，可能需在 CI 中重新生成。

## 验证
- 本机（按 AGENTS.md 不编译）：`cargo fmt --check` 通过；`pnpm typecheck` 通过；`pnpm format:check` 通过；8 个语言包 jq 校验与键一致性通过；`git diff --cached --check` 通过；无冲突标记。
- Rust 编译、clippy、单测/集成测试与前端单测交由 CI。

## 风险与后续
- 合并体量大（约 890 个文件），编译与测试以 CI 结果为准。
- 已记为 `_agy_session` 的 12-18 用量不会自动改回账号，需另行决定是否回填。
- agy CLI 1.5.25 当前 `/usage` 需要重新登录（额度采样失败，服务器额度快照停在 03:10:33 UTC）；是否因旧版 CLI 不识别统一登录尚未验证，brew 已有 1.5.31。

## Git
- 分支 `feat/droid`，以 merge commit 合入 `upstream/main`；推送状态见最终回复。

## 追加修复：家庭组低额度提醒每个周期只提醒一次
- 根因：`evaluate_alerts` 的 `low_quota` 键只有 `{account}:low_quota:{tier}`，只靠冷却时间限频；额度池耗尽后会低于阈值数天，冷却一到就重复弹窗，手动同步或手动重置传入 `bypass_cooldown=true` 时更会立即再弹。
- 新行为：低额度键改为 `{account}:low_quota:{tier}:{cycle}:{level}`，`cycle` 取该层额度的重置时间，没有重置时间时取当前 UTC 日期；`level` 区分 `low` 与 `critical`。相同周期和级别只弹一次，忽略冷却 bypass；从 low 升级到 critical 最多再弹一次。其他费用/占比/周额度提醒的冷却和 bypass 行为不变。
- 同时修剪 8 天前的提醒历史，避免本地状态无限增长；冷却上限为 1440 分钟，因此修剪不会影响既有冷却。
- 测试：调整 `evaluate_alerts_fire_and_respect_cooldown` 用冷却型提醒验证 bypass；新增 `low_quota_alert_fires_once_per_cycle_and_level`、`low_quota_alert_without_reset_time_fires_once_per_utc_day` 和 `alert_history_prunes_entries_older_than_eight_days`。受本机 AGENTS.md 限制未执行 Rust 测试，状态为 pending CI。

## 发布 v4.0.60
- `package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`（cc-switch 包）、`src-tauri/tauri.conf.json` 升到 4.0.60；应用内摘要为 `src/whats-new/4.0.60.json`。
- 发布前 CI run 50248645737（`c1ad2eef7`）全部通过：Ubuntu / Windows / macOS 后端检查与前端测试，包括 `low_quota_alert_fires_once_per_cycle_and_level`、`migrate_v30_to_v32_adds_windsurf_columns_with_default_disabled`、`unified_flag_controls_slot_routing_and_bidirectional_switching`。
- 先打的 tag `v4.0.59`（`88dd610e2`）在 Release workflow 的应用内摘要长度检查失败（第一条中文/繁中超过 40 字、日文超过 50 字），未构建也未发布 Release；按用户选择不改写远端 tag，缩短文案后改发 v4.0.60。`v4.0.59` tag 保留在远端但没有对应 Release。
- tag `v4.0.60` 触发 Actions 打 Windows / Linux 包；macOS DMG 应用户要求本机单独构建。
