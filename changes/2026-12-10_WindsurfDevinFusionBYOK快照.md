# 2026-12-10 Windsurf Devin Fusion BYOK 快照

## 背景

Windsurf 页面需要管理 Devin Fusion BYOK 插件的原生配置，但不能把 API Key 经 IPC 返回前端，也不能接入云同步或 WebDAV。插件实际配置位于所选 Devin/Windsurf 用户数据目录下的 `User/globalStorage/local.devin-fusion-byok/config.json`。

## 修改

- 新增 `src-tauri/src/windsurf/byok.rs`：按 `paths::user_data_candidates()` 的顺序定位配置，只使用用户覆盖目录或默认 Devin、Windsurf 候选，优先已有真实配置文件、其次已初始化扩展目录，不做账号探测或评分。
- 后端有界读取本机 JSON（8 MiB 上限）、校验根对象含 `providers` 数组；状态只返回路径、是否存在、启用状态、供应商数量和是否有快照，不返回配置内容或密钥。
- `sync` 将有效本机配置按原字节原子写入 CC Switch 私有 `devin_fusion_byok.json`；`restore` 先校验快照，覆盖前把当前内容保存为 `devin_fusion_byok_before_restore.json`；启用/禁用只改 `enabled` 并保留 providers、models、presets、keys 和未知字段。
- 新增 5 个 Tauri 命令并注册：状态、同步快照、恢复快照、设置启用状态、用系统应用打开原始 JSON；写操作和打开都校验前端展示的路径，避免配置目录切换后误写新目标。
- Windsurf 设置页在路径设置和账号列表之间新增 BYOK 卡片：刷新状态、打开原始 JSON、同步快照、启用/禁用，以及带确认的恢复操作；恢复提示说明会覆盖当前配置且本地保留 before-restore 副本。
- 8 个 locale 增加 `windsurf.byok` 文案。

## 测试与验证

已在 `byok.rs` 增加临时目录单元测试，覆盖原字节快照、恢复前备份、损坏快照不改 live、启用开关保留密钥和未知字段、损坏/缺失配置状态，以及候选路径顺序；`WindsurfAccountsPanel` 测试增加 QueryClient 挂载和恢复需显式确认且绑定展示路径的回归。按仓库规则本机未执行 Cargo test/check、Vitest、tsc 或前端构建，等待 CI。

本机只检查真实文件结构和字段名，未显示值、未写入真实配置，未打开用户应用，未接触 installed extension 或用户 dirty 的 `vscode-extension/`。已执行并通过：

```text
rustfmt --edition 2021 --check src-tauri/src/windsurf/byok.rs src-tauri/src/commands/windsurf.rs
pnpm exec prettier --check src/components/windsurf/WindsurfByokSection.tsx src/components/windsurf/WindsurfAccountsPanel.tsx src/lib/api/windsurf.ts tests/components/WindsurfAccountsPanel.test.tsx
git diff --check
```

## 风险与 Git

- 剩余风险集中在未执行的 Rust 编译/单元测试、TypeScript 检查和 UI 集成验证，需要远端 CI 判定。
- 当前分支 `feat/droid`；归档写入时这些修改尚未 commit、尚未 push。
