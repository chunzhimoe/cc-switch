# 2026-12-10 Factory 账号与 Droid 用量

## 背景

Factory Droid 已作为累加式应用接入，但官方额度还要去 Factory 控制台看，会话用量也不会进用量面板。

## 修改

- 授权中心新增 Factory 账号卡（`factory_oauth`），只在 Droid 应用可见时出现。账号存在本机 `factory_accounts.json`（0600），不写入 `~/.factory`，也不改变 Droid 自己的登录。
- 登录走 Droid CLI 同款 WorkOS 设备码；也可添加 `fk-` 开头的 API Key（不续期）。「默认」账号供 Droid 官方卡查额度。
- 额度来自 `GET {api}/api/billing/limits`，标准窗口映射到已有档，Droid Core 窗口单独命名。托盘分组补上 Core 三档。
- `sync_droid_usage` 读 `<droid dir>/sessions/.../*.settings.json` 的累计 `tokenUsage`，按差值写入 `proxy_request_logs`（`app_type = droid`，`provider_id = _droid_session`）。忽略 `inclusiveTokenUsage`，避免和子代理会话重复计算。

## 验证

```text
cargo test --offline --lib services::factory_account
# 10 passed

cargo test --offline --lib session_usage_droid
# 4 passed

cargo check --offline --tests
# lib 与 integration 测试编译通过

./node_modules/.bin/tsc --noEmit
# 通过

./node_modules/.bin/vitest run tests/components/AuthCenterPanel.test.tsx tests/config/localeParity.test.ts
# 通过
```

未跑完整前端构建，也未跑 `cargo test` 全量（仓库规则：本机不做前端构建；全量 cargo 测试留给 CI）。

## 风险

- 官方卡只查默认账号，和授权中心某一行的额度缓存不是同一份。
- Core 档的托盘短名是英文缩写，不随界面语言切换。
