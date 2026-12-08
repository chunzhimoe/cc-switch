# 修改归档

- [2026-12-08 Google 周重置额度归因与后台提醒](./2026-12-08_Google周重置额度归因与后台提醒.md) — 按 Google weekly resetsAt 归因共享账号本周额度，默认 20% 个人上限，并在托盘/轻量后台触发桌面通知、弹出主窗口与补拉 pending alerts。
- [2026-12-08 v4.0.50 发布](./2026-12-08_v4.0.50发布.md) — 版本号升到 4.0.50 并新增应用内更新摘要，发布 Antigravity 账号隔离、家庭组用量上报/面板、额度弹窗与 D1 增量上报。
- [2026-12-07 Antigravity 家庭组用量上报与弹窗提醒](./2026-12-07_Antigravity家庭组用量上报与弹窗提醒.md) — 新增 Antigravity 账号维度用量归因、独立 Cloudflare Workers + D1 家庭组聚合服务，以及 cc-switch 的会话配额百分比归因、阈值/低额度弹窗和家庭组用量面板；本机仅做格式/JSON/静态检查，编译与测试待 CI。
- [2026-12-05 v4.0.49 发布](./2026-12-05_v4.0.49发布.md) — 版本号升到 4.0.49 并新增应用内更新摘要，发布 Devin 会话用量导入、Devin 授权码登录与本机导入修复。
- [2026-12-05 Devin 会话用量导入](./2026-12-05_Devin会话用量导入.md) — 新增 Devin CLI/Desktop 本地 sessions.db 与 log.jsonl 逐请求 token 用量导入，按 request_id 跨存储去重，并在 Dashboard 以 windsurf/Devin 展示。
- [2026-12-05 Devin 本机导入修复与授权码登录](./2026-12-05_Devin导入与授权码登录.md) — 本机 Devin auth status 1.1MB 超过 512KiB 限制，上限提至 16MiB；删除已失效的 redirect_uri 浏览器 OAuth，改为 cockpit-tools 同款 Devin 授权码登录（ExchangeDevinCode）。
- [2026-12-05 v4.0.48 发布](./2026-12-05_v4.0.48发布.md) — 版本号升到 4.0.48 并新增应用内更新摘要，发布 Windsurf 面板布局修复与 macOS 仅 arm64 构建。
- [2026-12-05 macOS 发布只构建 arm64](./2026-12-05_macOS仅构建arm64.md) — Release 去掉 x86_64 macOS 编译与 universal 合并，改为 aarch64-apple-darwin 打包，latest.json 只写 darwin-aarch64。
- [2026-12-05 Windsurf 面板头部布局修复](./2026-12-05_Windsurf面板头部布局修复.md) — 头部按钮组 shrink-0 挤压左列；改为标题+按钮一行可换行，路径输入框移到下方整宽 grid。
- [2026-12-05 v4.0.47 发布无签名修复](./2026-12-05_v4.0.47发布无签名修复.md) — Release 的 Windows/Linux 资产整理和 latest.json 在缺 updater 签名时改为警告，恢复 fork 无私钥发布；重新发布 v4.0.47。
- [2026-12-02 合并上游 v4.0.47](./2026-12-02_合并上游v4.0.47.md) — 以 merge commit 合入上游 v4.0.47；schema 重编号为 v31 并修复分叉 v17/v18 库；Windsurf、分类器路由/跳过、compact 窗口、代理 tweaks、无签名 CI 全部移植到上游新架构。
- [2026-09-07 Windsurf v3.19.5-windsurf.5 发布](./2026-09-07_Windsurf-v3.19.5-windsurf.5发布.md) — 在登录注入修复和全绿 CI 上发布五平台公共预发布；13 个资产上传成功，`latest.json` 因无 updater 签名保持空 platforms。
- [2026-09-07 Windsurf 登录注入校验](./2026-09-07_Windsurf登录注入校验.md) — 修正 Auth1 session/IDE 映射、切号前刷新、精确 Keychain、解密回读与 pending migration 清除；成功文案不再声称客户端已登录。
- [2026-09-06 Windsurf v3.19.5-windsurf.4 发布](./2026-09-06_Windsurf-v3.19.5-windsurf.4发布.md) — 发布供应商级 `skipDangerousModePermissionPrompt` 投影、对称恢复和通用配置隔离修复。
- [2026-09-06 跳过危险模式确认提示](./2026-09-06_跳过危险模式确认提示.md) — 供应商级 Auto 分类器跳过开关新增 `skipDangerousModePermissionPrompt=true`，并保证直连/代理投影、切走恢复和通用配置隔离对称。
- [2026-09-06 Windsurf v3.19.5-windsurf.3 发布](./2026-09-06_Windsurf-v3.19.5-windsurf.3发布.md) — 在 macOS 切号修复与全绿 CI 之上发布 `v3.19.5-windsurf.3` 预发布标签。
- [2026-09-06 Windsurf macOS 切号与重启修复](./2026-09-06_Windsurf-macOS切号与重启修复.md) — 修复 Electron 漏检、关闭前置、LaunchServices 重启与 restarted:false 误报，增加原生 macOS CI 分支触发和回归测试。
- [2026-09-05 Windsurf Windows 切号重写](./2026-09-05_Windsurf-Windows切号重写.md) — 对齐 cockpit-tools 重写 Windows 预检、进程关闭、DPAPI/SQLite 注入与回读验证，并同步 Windsurf global_rules.md 和 Devin mcp_config.json。

- [2026-08-28 Windsurf v3.19.5 发布候选](./2026-08-28_Windsurf-v3.19.5发布.md) — 统一升级到 3.19.5，补齐 Windsurf Skills/目录覆盖、macOS SecretStorage 和 schema v18，并准备 v3.19.5-windsurf.1 构建。
- [2026-08-28 Windsurf macOS SecretStorage 写入](./2026-08-28_Windsurf-macOS-SecretStorage写入.md) — 在 `auth_write.rs` 新增 macOS Keychain + PBKDF2/AES-128-CBC 分支，使 macOS 可写入 `state.vscdb` 的 SecretStorage 密文。
- [2026-08-27 供应商级跳过 Auto 分类器](./2026-08-27_供应商跳过Auto分类器.md) — 在每个 Claude 供应商设置中增加高风险开关，按供应商投影 sandbox 与 bypassPermissions，并对称恢复 live 配置。
- [2026-08-27 Windsurf v3.19.4 发布](./2026-08-27_Windsurf-v3.19.4发布.md) — 统一版本元数据并准备 Windsurf prerelease，包含 OAuth、多账号、静默切号和分类器直连修复。
- [2026-08-27 Auto 分类器外部直连启用修复](./2026-08-27_Auto分类器外部直连修复.md) — 通过 Claude Code 的 `CLAUDE_CODE_AUTO_MODE_MODEL` 支持外部 API 直连，并修复本地代理 billing header 漏判与诊断。
- [2026-08-27 Windsurf OAuth 与静默切号](./2026-08-27_Windsurf-OAuth与静默切号.md) — 浏览器 OAuth wait-callback（含手动粘贴回调）与 Windows 静默 taskkill / 同目录自然恢复上次页面。
- [2026-08-26 供应商 Auto 模式分类器分流](./2026-08-26_供应商Auto分类器分流.md) — 在 Claude 供应商高级选项中增加 provider-scoped Auto 安全分类器模型分流，并接入 Claudish marker 检测。
- [2026-08-26 Windsurf 多账号切换](./2026-08-26_Windsurf多账号切换.md) — 接入 Windsurf 本机导入、Token/Auth1、邮箱密码登录与切号重启。
- [2026-08-25 Claude 供应商上下文与自动压缩配置](./2026-08-25_Claude供应商上下文与自动压缩配置.md) — 在编辑供应商中加入三个独立的 400K 上下文/压缩配置，并保证类型与公共配置隔离。
