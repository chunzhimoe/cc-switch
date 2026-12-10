'use strict';

const path = require('path');
const vscode = require('vscode');
const { t } = require('./i18n');

const MAX_ENDED = 20;

function formatTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

class SessionStore {
  constructor() {
    this._emitter = new vscode.EventEmitter();
    this.onDidChange = this._emitter.event;
    this.sessions = [];
    this._seq = 0;
  }

  add({ agent, terminal, cwd, commandLine, baseline }) {
    const session = {
      id: String(++this._seq),
      agentId: agent.id,
      label: agent.label,
      name: terminal.name,
      terminal,
      cwd,
      commandLine,
      startedAt: Date.now(),
      endedAt: undefined,
      exitCode: undefined,
      baseline: baseline || [],
    };
    this.sessions.unshift(session);
    this._emitter.fire();
    return session;
  }

  get(id) {
    return this.sessions.find((s) => s.id === id);
  }

  running() {
    return this.sessions.filter((s) => !s.endedAt);
  }

  countRunningLabel(label) {
    return this.running().filter((s) => s.label === label).length;
  }

  handleClosed(terminal) {
    const s = this.sessions.find((x) => x.terminal === terminal && !x.endedAt);
    if (!s) return;
    s.endedAt = Date.now();
    s.exitCode = terminal.exitStatus ? terminal.exitStatus.code : undefined;
    s.terminal = undefined;
    const ended = this.sessions.filter((x) => x.endedAt);
    if (ended.length > MAX_ENDED) {
      const drop = new Set(ended.slice(MAX_ENDED));
      this.sessions = this.sessions.filter((x) => !drop.has(x));
    }
    this._emitter.fire();
  }

  clearEnded() {
    this.sessions = this.sessions.filter((s) => !s.endedAt);
    this._emitter.fire();
  }

  dispose() {
    this._emitter.dispose();
  }
}

class SessionsProvider {
  constructor(store) {
    this.store = store;
    this._emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._emitter.event;
    this._sub = store.onDidChange(() => this._emitter.fire());
  }

  getTreeItem(session) {
    const running = !session.endedAt;
    const item = new vscode.TreeItem(session.name, vscode.TreeItemCollapsibleState.None);
    item.id = 'session:' + session.id;
    const folder = session.cwd ? path.basename(session.cwd) : '~';
    item.description = running
      ? `${formatTime(session.startedAt)} · ${folder}`
      : `${t('已结束', 'ended')} ${formatTime(session.endedAt)} · ${folder}`;
    item.iconPath = running
      ? new vscode.ThemeIcon('terminal', new vscode.ThemeColor('terminal.ansiGreen'))
      : new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground'));
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${session.name}**  \n`);
    md.appendMarkdown(`${t('目录', 'Folder')}: \`${session.cwd || '~'}\`  \n`);
    md.appendMarkdown(`${t('命令', 'Command')}: \`${session.commandLine}\`  \n`);
    md.appendMarkdown(
      `${t('开始', 'Started')}: ${new Date(session.startedAt).toLocaleString()}  \n`,
    );
    if (session.endedAt && session.exitCode !== undefined) {
      md.appendMarkdown(`${t('退出码', 'Exit code')}: ${session.exitCode}  \n`);
    }
    item.tooltip = md;
    item.contextValue = running ? 'session;running' : 'session;ended';
    item.command = running
      ? { command: 'ccSwitchAgents.focusSession', title: 'Focus', arguments: [session] }
      : { command: 'ccSwitchAgents.showSessionChanges', title: 'Changes', arguments: [session] };
    return item;
  }

  getChildren(element) {
    return element ? [] : this.store.sessions;
  }

  dispose() {
    this._sub.dispose();
    this._emitter.dispose();
  }
}

module.exports = { SessionStore, SessionsProvider, formatTime };
