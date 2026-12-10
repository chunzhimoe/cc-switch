'use strict';

const vscode = require('vscode');
const { buildCommandLine, shellKindFromPath } = require('./shell');
const { buildLaunchArgs, launchCommand } = require('./agents');

/**
 * Prefer an editor group that already hosts a terminal tab so repeated
 * launches stack in one "agent column" instead of drifting further right.
 */
function existingTerminalColumn() {
  const groups = vscode.window.tabGroups ? vscode.window.tabGroups.all : [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g.viewColumn > 1 && g.tabs.some((tab) => tab.input instanceof vscode.TabInputTerminal)) {
      return g.viewColumn;
    }
  }
  return undefined;
}

function resolveLocation(kind) {
  switch (kind) {
    case 'panel':
      return vscode.TerminalLocation.Panel;
    case 'editor':
      return { viewColumn: vscode.ViewColumn.Active, preserveFocus: false };
    case 'editorBeside':
    default:
      return {
        viewColumn: existingTerminalColumn() || vscode.ViewColumn.Beside,
        preserveFocus: false,
      };
  }
}

/**
 * Create a terminal running the user's default shell and type the agent
 * command into it, so shell profiles (PATH, nvm, proxies...) still apply.
 */
function launchAgentTerminal({ agent, resolved, cwd, location, prompt, name }) {
  const args = buildLaunchArgs(agent, prompt);
  const kind = shellKindFromPath(vscode.env.shell, process.platform);
  const commandLine = buildCommandLine(launchCommand(agent, resolved), args, kind);
  const terminal = vscode.window.createTerminal({
    name,
    cwd,
    env: agent.env && Object.keys(agent.env).length ? agent.env : undefined,
    iconPath: new vscode.ThemeIcon('hubot'),
    location: resolveLocation(location),
  });
  terminal.show(false);
  terminal.sendText(commandLine, true);
  return { terminal, commandLine };
}

module.exports = { launchAgentTerminal, resolveLocation };
