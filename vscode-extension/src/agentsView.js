'use strict';

const os = require('os');
const vscode = require('vscode');
const { t } = require('./i18n');
const {
  BUILTIN_AGENTS,
  mergeCatalog,
  defaultSearchDirs,
  resolveCommand,
  supportsPrompt,
} = require('./agents');

function tildify(p) {
  const home = os.homedir();
  return home && p.startsWith(home) ? '~' + p.slice(home.length) : p;
}

class AgentsProvider {
  constructor() {
    this._emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._emitter.event;
    this.agents = [];
    this._lastErrors = '';
    this._pending = undefined;
  }

  /** Re-read settings and re-run detection; concurrent calls share one run. */
  refresh() {
    if (!this._pending) {
      this._pending = this._load().finally(() => {
        this._pending = undefined;
      });
    }
    return this._pending;
  }

  async _load() {
    const cfg = vscode.workspace.getConfiguration('ccSwitchAgents');
    const { agents, errors } = mergeCatalog(
      BUILTIN_AGENTS,
      cfg.get('customAgents', []),
      cfg.get('hiddenAgents', []),
    );
    const home = os.homedir();
    const searchDirs = [
      ...cfg.get('extraSearchPaths', []),
      ...defaultSearchDirs(home, process.platform, process.env),
    ];
    const pathEnv = process.env.PATH || process.env.Path || '';
    this.agents = await Promise.all(
      agents.map(async (agent) => ({
        ...agent,
        resolved: await resolveCommand(agent.command, {
          pathEnv,
          extraDirs: [...agent.extraDirs, ...searchDirs],
          platform: process.platform,
          pathExt: process.env.PATHEXT,
          home,
        }),
      })),
    );
    const errorText = errors.join('\n');
    if (errorText && errorText !== this._lastErrors) {
      vscode.window.showWarningMessage(
        t('ccSwitchAgents.customAgents 配置有误：', 'Invalid ccSwitchAgents.customAgents: ') +
          errors.join('; '),
      );
    }
    this._lastErrors = errorText;
    this._emitter.fire();
    return this.agents;
  }

  async ensureLoaded() {
    if (this._pending) return this._pending;
    if (!this.agents.length) return this.refresh();
    return this.agents;
  }

  getAgent(id) {
    return this.agents.find((a) => a.id === id);
  }

  getTreeItem(agent) {
    const installed = Boolean(agent.resolved);
    const item = new vscode.TreeItem(agent.label, vscode.TreeItemCollapsibleState.None);
    item.id = 'agent:' + agent.id;
    item.description = installed ? tildify(agent.resolved.path) : t('未检测到', 'not found');
    item.iconPath = installed
      ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'))
      : new vscode.ThemeIcon('circle-large-outline', new vscode.ThemeColor('disabledForeground'));
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${agent.label}**  \n`);
    md.appendMarkdown(`${t('命令', 'Command')}: \`${agent.command}\`  \n`);
    if (installed) md.appendMarkdown(`${t('路径', 'Path')}: \`${agent.resolved.path}\`  \n`);
    if (agent.install) md.appendMarkdown(`${t('安装', 'Install')}: \`${agent.install}\`  \n`);
    if (agent.source === 'custom') md.appendMarkdown(t('（自定义）', '(custom)'));
    item.tooltip = md;
    item.contextValue =
      'agent;' + (installed ? 'installed' : 'missing') + (supportsPrompt(agent) ? ';prompt' : '');
    item.command = {
      command: 'ccSwitchAgents.launch',
      title: t('启动', 'Launch'),
      arguments: [agent],
    };
    return item;
  }

  getChildren(element) {
    if (element) return [];
    const show = vscode.workspace.getConfiguration('ccSwitchAgents').get('showNotInstalled', true);
    const installed = this.agents.filter((a) => a.resolved);
    const missing = this.agents.filter((a) => !a.resolved);
    return show ? [...installed, ...missing] : installed;
  }

  dispose() {
    this._emitter.dispose();
  }
}

module.exports = { AgentsProvider };
