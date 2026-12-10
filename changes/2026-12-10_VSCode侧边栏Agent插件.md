# 2026-12-10 VS Code 侧边栏 Agent 插件

## 背景

在 VS Code 里使用 Claude Code、Codex、Droid 等 CLI 时，需要手动开终端、切目录、输入命令；Agent 改完代码后，还要自己去源代码管理里逐个找改动。希望有一个侧边栏能一键启动这些 CLI，并集中审查它们的改动。

## 修改

新增独立目录 `vscode-extension/`（VS Code 插件 `chunzhimoe.cc-switch-agents`），纯 JavaScript（CommonJS），无构建步骤、无运行时依赖，`engines.vscode` 为 `^1.86.0`。

- 活动栏新增「CC Switch Agents」容器，包含三个视图：
  - **Agent**：内置 Claude Code、Codex、Gemini CLI、Factory Droid、Amp、OpenCode、Grok、Kimi Code、GitHub Copilot CLI、Qwen Code、Cursor Agent、Pi；在 `PATH` 和 `~/.local/bin`、`/opt/homebrew/bin`、`~/.factory/bin`、`~/.amp/bin`、`~/.bun/bin`、`~/.npm-global/bin` 等目录检测安装状态。支持 `ccSwitchAgents.customAgents` 自定义/覆盖、`hiddenAgents` 隐藏。点击启动，右键可选右侧编辑器列/当前编辑器组/底部面板、带提示词、指定目录启动。
  - **会话**：由插件启动的终端（名称、目录、开始时间），点击聚焦，行内结束；通过 `onDidCloseTerminal` 标记已结束，结束后仍可审查。
  - **更改**：基于内置 Git 扩展 API 按仓库列出暂存/未暂存/未跟踪更改，点击打开差异，`repository.state.onDidChange` 自动刷新。
- 启动 Agent 时记录各仓库 HEAD 与当时的已改动文件：
  - 「显示会话开始后的更改」：更改视图切到会话模式，列出相对记录 HEAD 的更改，并标注「会话前已改动」。
  - 「审查本次会话的更改」/「审查全部更改」：用 `vscode.changes` 多文件差异编辑器一次查看。
- 终端位置 `ccSwitchAgents.terminalLocation`：默认 `editorBeside`（当前编辑器右侧的编辑器终端，后续启动复用已有终端所在列），可选 `panel`、`editor`。命令通过 `sendText` 输入默认 shell，按 shell 类型（POSIX / fish / PowerShell / cmd）转义参数。
- 工作目录：当前编辑器所属工作区文件夹，否则第一个工作区文件夹；「在指定目录启动...」可手选。
- 状态栏显示运行中的 Agent 数量，点击打开侧边栏。
- 命令标题、设置说明提供中英文（`package.nls.json` / `package.nls.zh-cn.json`），运行时提示按 VS Code 显示语言切换。

模块划分：

- `src/agents.js`：内置目录、配置合并、PATH 检测、启动参数（纯 Node）。
- `src/shell.js`：各 shell 的参数转义与命令行拼接（纯 Node）。
- `src/gitStatus.js`：Git 状态码到字母/差异两侧的映射（纯 Node）。
- `src/agentsView.js`、`src/sessions.js`、`src/changes.js`、`src/terminal.js`、`extension.js`：VS Code 相关部分。
- `test/run.js`：纯逻辑单测（`node:assert`）。

根仓库配置：

- `knip.json` 的 `ignore` 增加 `vscode-extension/**`，避免插件文件被当成未使用文件、`vscode` 被当成未声明依赖。
- `.gitignore` 增加 `vscode-extension/*.vsix`。
- 根目录 `tsconfig*.json`、`vitest` 只包含 `src/`、`tests/`，`format:check` 只检查 `src/`、`tests/`，`pnpm-workspace.yaml` 的 `packages` 为空，CI 不受影响，无需改动。

## 验证

本机仓库规则禁止前端构建、tsc、vitest，以下均为轻量检查：

```text
node vscode-extension/test/run.js
# 12/12 passed

node --check vscode-extension/extension.js vscode-extension/src/*.js vscode-extension/test/run.js
# PASS

./node_modules/.bin/prettier --check "vscode-extension/**/*.{js,json}"
# All matched files use Prettier code style!
```

另用 mock 的 `vscode` 模块跑了一遍激活冒烟测试（临时脚本，未入库）：`package.json` 声明的命令全部注册、菜单引用的命令都已声明、nls 键齐全；启动、带提示词启动、指定目录启动、结束会话、更改树、会话模式、`vscode.diff` / `vscode.changes` 参数均符合预期。

## 风险 / 待确认

- VS Code 不允许把终端嵌入侧边栏视图，只能用右侧编辑器列模拟；用户可把终端标签拖到辅助侧边栏。
- 会话模式对比的是会话开始时的 HEAD，会话前已有的改动也会出现在差异里（已标注）。
- 安装检测基于扩展宿主 PATH 与常见目录，可能与终端 PATH 不一致；未检测到时可「仍然启动」。
- Gemini / Qwen / Copilot 使用 `-i`、OpenCode 使用 `--prompt` 传初始提示词，Amp、Grok、Kimi 暂不支持带提示词启动；如 CLI 参数变化，可用 `customAgents` 覆盖 `prompt`。
- 已用 `@vscode/vsce@4.1.1 package` 打出 `chunzhimoe.cc-switch-agents-0.1.0.vsix`（17 files, 25.5 KB），产物不入库。尚未在真实 VS Code 中安装试用。
