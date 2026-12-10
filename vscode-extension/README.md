# CC Switch Agents（VS Code 插件）

在 VS Code 侧边栏一键启动 AI 编程 CLI，并方便地审查它们改动了哪些文件。

## 功能

- **Agent 列表**：内置 Claude Code（`claude`）、Codex（`codex`）、Gemini CLI（`gemini`）、Factory Droid（`droid`）、Amp（`amp`）、OpenCode（`opencode`）、Grok（`grok`）、Kimi Code（`kimi`）、GitHub Copilot CLI（`copilot`）、Qwen Code（`qwen`）、Cursor Agent（`cursor-agent`）、Pi（`pi`）。
  - 在 `PATH` 以及 `~/.local/bin`、`/opt/homebrew/bin`、`/usr/local/bin`、`~/.factory/bin`、`~/.amp/bin`、`~/.bun/bin`、`~/.npm-global/bin` 等常见目录中检测是否已安装。
  - 点击或行内 ▶ 启动；右键可选择「在右侧编辑器列启动」「在当前编辑器组启动」「在底部面板启动」「带提示词启动」「在指定目录启动」。
  - 未检测到时可「仍然启动」（终端里的 PATH 可能更完整）、复制安装命令或打开主页。
- **会话**：列出由本插件启动的 Agent 终端（名称、目录、开始时间），点击聚焦终端，行内可结束会话或审查本次会话的更改。终端关闭后会话标记为「已结束」，仍可审查。
- **更改**：通过内置 Git 扩展列出工作区各仓库的暂存/未暂存/未跟踪更改，点击打开差异，仓库状态变化时自动刷新。
  - 每次启动 Agent 时记录各仓库的 HEAD 与当时已改动的文件。
  - 「显示会话开始后的更改」：切换到会话模式，列出相对会话开始时 HEAD 的全部更改，并标注「会话前已改动」的文件。
  - 「审查本次会话的更改」：在多文件差异编辑器（`vscode.changes`）中一次性查看所有更改；「审查全部更改」则对比当前 HEAD。
- **状态栏**：显示运行中的 Agent 数量，点击打开侧边栏。

## 终端位置

VS Code 不允许把真正的终端嵌入侧边栏视图，所以默认（`ccSwitchAgents.terminalLocation = "editorBeside"`）把 Agent 终端以「编辑器终端」形式打开在当前编辑器右侧一列，效果类似右侧边栏；之后再启动的 Agent 会复用已有终端所在的列。也可以把该终端标签拖到辅助侧边栏（Secondary Side Bar）。

可选值：

- `editorBeside`（默认）：右侧编辑器列。
- `panel`：底部终端面板。
- `editor`：当前编辑器组。

命令通过 `terminal.sendText` 输入到你的默认 shell 中执行，因此 shell 配置（PATH、nvm、代理等）照常生效。

## 设置

| 设置 | 说明 |
| --- | --- |
| `ccSwitchAgents.terminalLocation` | 终端位置，见上文。 |
| `ccSwitchAgents.customAgents` | 自定义 Agent 列表；`id` 与内置相同时覆盖内置项。 |
| `ccSwitchAgents.hiddenAgents` | 要隐藏的 Agent id。 |
| `ccSwitchAgents.showNotInstalled` | 是否显示未检测到的 Agent（默认 `true`）。 |
| `ccSwitchAgents.extraSearchPaths` | 额外的可执行文件搜索目录。 |

自定义示例：

```jsonc
"ccSwitchAgents.customAgents": [
  // 覆盖内置 Claude Code 的参数和环境变量
  { "id": "claude", "args": ["--model", "opus"], "env": { "ANTHROPIC_BASE_URL": "http://127.0.0.1:15721" } },
  // 新增一个 Agent；prompt 为 "positional"（提示词作为位置参数）、"none" 或放在提示词前的参数，如 "-p"
  { "id": "aider", "label": "Aider", "command": "aider", "args": [], "prompt": "--message" }
]
```

## 安装

本插件是纯 JavaScript，无需构建、无运行时依赖。

```bash
cd vscode-extension
npx @vscode/vsce package
code --install-extension cc-switch-agents-*.vsix
```

开发调试：用 VS Code 打开 `vscode-extension/` 目录，按 F5 启动扩展开发宿主。

纯逻辑单测（不依赖 VS Code）：

```bash
node vscode-extension/test/run.js
```

## 限制

- 终端无法放进侧边栏视图本身，只能放在编辑器区域或面板（可手动拖到辅助侧边栏）。
- 会话模式对比的是会话开始时的 HEAD 提交。会话开始前就已改动的文件也会出现在列表中（会标注），差异包含会话前的改动。
- 安装检测基于扩展宿主进程的 PATH 和常见目录，可能与终端中的 PATH 不同；未检测到时仍可强制启动。
- Windows 下按默认 shell（PowerShell / cmd / Git Bash）转义参数；cmd 中的 `%VAR%` 无法完全转义。
- 插件重载后不会恢复之前的会话记录。

---

## English

CC Switch Agents adds an activity bar container with three views:

- **Agents**: built-in catalog of AI coding CLIs (Claude Code, Codex, Gemini CLI, Factory Droid, Amp, OpenCode, Grok, Kimi Code, GitHub Copilot CLI, Qwen Code, Cursor Agent, Pi) with installed/not-found detection, plus `ccSwitchAgents.customAgents`. Click to launch; the context menu offers launching beside the editor, in the current editor group, in the panel, with an initial prompt, or in another folder.
- **Sessions**: terminals started by the extension. Click to focus, kill inline, review the session's changes.
- **Changes**: Git changes per repository through the built-in Git extension, with click-to-diff. Each launch records HEAD; "Show Changes Since Session Start" and "Review Changes from This Session" (multi-diff editor, VS Code 1.86+) compare the working tree against that commit.

Terminals open as editor terminals beside the current editor by default (`ccSwitchAgents.terminalLocation`: `editorBeside` | `panel` | `editor`), because VS Code does not allow a real terminal inside a sidebar view. You can drag the terminal tab into the Secondary Side Bar.

Install: `cd vscode-extension && npx @vscode/vsce package && code --install-extension cc-switch-agents-*.vsix`. Pure-logic tests: `node vscode-extension/test/run.js`.
