'use strict';

const path = require('path');
const vscode = require('vscode');
const { t } = require('./i18n');
const { describeStatus, diffSides, shortSha } = require('./gitStatus');
const { formatTime } = require('./sessions');

/** Thin wrapper over the built-in git extension API (vscode.git, API v1). */
class GitBridge {
  constructor() {
    this._emitter = new vscode.EventEmitter();
    this.onDidChange = this._emitter.event;
    this.api = undefined;
    this._disposables = [];
    this._repoSubs = new Map();
    this._timer = undefined;
  }

  async init() {
    const ext = vscode.extensions.getExtension('vscode.git');
    if (!ext) return false;
    try {
      const exports = ext.isActive ? ext.exports : await ext.activate();
      if (!exports || exports.enabled === false) return false;
      this.api = exports.getAPI(1);
    } catch {
      return false;
    }
    const api = this.api;
    this._disposables.push(
      api.onDidOpenRepository((repo) => {
        this._watch(repo);
        this._fireSoon();
      }),
      api.onDidCloseRepository((repo) => {
        const sub = this._repoSubs.get(repo);
        if (sub) sub.dispose();
        this._repoSubs.delete(repo);
        this._fireSoon();
      }),
    );
    if (api.onDidChangeState) {
      this._disposables.push(api.onDidChangeState(() => this._fireSoon()));
    }
    api.repositories.forEach((repo) => this._watch(repo));
    this._fireSoon();
    return true;
  }

  _watch(repo) {
    if (this._repoSubs.has(repo)) return;
    this._repoSubs.set(
      repo,
      repo.state.onDidChange(() => this._fireSoon()),
    );
  }

  _fireSoon() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._emitter.fire(), 250);
  }

  get repositories() {
    return this.api ? this.api.repositories : [];
  }

  toGitUri(uri, ref) {
    return this.api.toGitUri(uri, ref);
  }

  /** Record HEAD and the currently dirty files of every open repository. */
  snapshot() {
    return this.repositories.map((repo) => {
      const st = repo.state;
      const changed = [
        ...st.indexChanges,
        ...st.workingTreeChanges,
        ...(st.untrackedChanges || []),
        ...st.mergeChanges,
      ].map((c) => c.uri.fsPath);
      return {
        root: repo.rootUri.fsPath,
        head: st.HEAD && st.HEAD.commit,
        branch: st.HEAD && st.HEAD.name,
        changed: Array.from(new Set(changed)),
      };
    });
  }

  findRepo(root) {
    return this.repositories.find((r) => r.rootUri.fsPath === root);
  }

  dispose() {
    clearTimeout(this._timer);
    this._disposables.forEach((d) => d.dispose());
    this._repoSubs.forEach((d) => d.dispose());
    this._emitter.dispose();
  }
}

function dedupeByPath(changes) {
  const seen = new Map();
  for (const c of changes) {
    if (!seen.has(c.uri.fsPath)) seen.set(c.uri.fsPath, c);
  }
  return Array.from(seen.values());
}

function untrackedOf(repo) {
  const st = repo.state;
  const fromWorkingTree = st.workingTreeChanges.filter(
    (c) => describeStatus(c.status).kind === 'untracked',
  );
  return [...fromWorkingTree, ...(st.untrackedChanges || [])];
}

/** All changes between `ref` and the working tree, including untracked files. */
async function changesSinceRef(repo, ref) {
  const diffed = ref === 'HEAD' ? await repo.diffWithHEAD() : await repo.diffWith(ref);
  return dedupeByPath([...diffed, ...untrackedOf(repo), ...repo.state.mergeChanges]);
}

function sortChanges(changes) {
  return [...changes].sort((a, b) => a.uri.fsPath.localeCompare(b.uri.fsPath));
}

/** Uri triple for the `vscode.changes` multi-diff editor. */
function multiDiffEntry(git, change, ref) {
  const info = describeStatus(change.status);
  if (info.kind === 'conflict') {
    return [change.uri, git.toGitUri(change.uri, ref), change.uri];
  }
  const sides = diffSides(info.kind);
  return [
    change.uri,
    sides.left ? git.toGitUri(change.originalUri || change.uri, ref) : undefined,
    sides.right ? change.uri : undefined,
  ];
}

async function openMultiDiff(title, entries) {
  if (!entries.length) {
    vscode.window.showInformationMessage(t('没有可查看的更改。', 'No changes to review.'));
    return;
  }
  try {
    await vscode.commands.executeCommand('vscode.changes', title, entries);
  } catch (err) {
    vscode.window.showErrorMessage(
      t(
        '无法打开多文件差异（需要 VS Code 1.86+）：',
        'Cannot open multi-diff (VS Code 1.86+ required): ',
      ) + (err && err.message ? err.message : String(err)),
    );
  }
}

async function reviewAgainstHead(git) {
  const entries = [];
  for (const repo of git.repositories) {
    if (!repo.state.HEAD || !repo.state.HEAD.commit) continue;
    const changes = sortChanges(await changesSinceRef(repo, 'HEAD'));
    changes.forEach((c) => entries.push(multiDiffEntry(git, c, 'HEAD')));
  }
  await openMultiDiff(t('全部更改（对比 HEAD）', 'All changes (vs HEAD)'), entries);
}

async function reviewSession(git, session) {
  const entries = [];
  const skipped = [];
  for (const base of session.baseline) {
    const repo = git.findRepo(base.root);
    if (!repo) continue;
    if (!base.head) {
      skipped.push(path.basename(base.root));
      continue;
    }
    const changes = sortChanges(await changesSinceRef(repo, base.head));
    changes.forEach((c) => entries.push(multiDiffEntry(git, c, base.head)));
  }
  if (skipped.length) {
    vscode.window.showWarningMessage(
      t(
        '以下仓库启动时没有提交，已跳过：',
        'Skipped repositories without a commit at session start: ',
      ) + skipped.join(', '),
    );
  }
  await openMultiDiff(
    `${session.name} · ${t('自', 'since')} ${formatTime(session.startedAt)}`,
    entries,
  );
}

async function openChangeNode(git, node) {
  const { change, group, ref } = node;
  const info = describeStatus(change.status);
  const name = path.basename(change.uri.fsPath);
  if (info.kind === 'conflict') {
    await vscode.commands.executeCommand('vscode.open', change.uri);
    return;
  }
  const sides = diffSides(info.kind);
  let left;
  let right;
  let label;
  if (group === 'index') {
    left = git.toGitUri(change.originalUri || change.uri, 'HEAD');
    right = git.toGitUri(change.uri, '');
    label = t('HEAD ↔ 暂存区', 'HEAD ↔ Index');
  } else if (group === 'workingTree') {
    // '~' is the git extension's ref for the index side of a working-tree diff.
    left = git.toGitUri(change.uri, '~');
    right = change.uri;
    label = t('暂存区 ↔ 工作区', 'Index ↔ Working Tree');
  } else {
    left = git.toGitUri(change.originalUri || change.uri, ref);
    right = change.uri;
    label = `${shortSha(ref)} ↔ ${t('工作区', 'Working Tree')}`;
  }
  if (!sides.left) {
    await vscode.commands.executeCommand('vscode.open', right);
  } else if (!sides.right) {
    await vscode.commands.executeCommand('vscode.open', left);
  } else {
    await vscode.commands.executeCommand('vscode.diff', left, right, `${name} (${label})`);
  }
}

class ChangesProvider {
  constructor(git) {
    this.git = git;
    this.mode = { type: 'workspace' };
    this._emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._emitter.event;
    this._sub = git.onDidChange(() => this._emitter.fire());
  }

  refresh() {
    this._emitter.fire();
  }

  setMode(mode) {
    this.mode = mode;
    this._emitter.fire();
  }

  getTreeItem(node) {
    if (node.type === 'info') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
      item.iconPath = new vscode.ThemeIcon('info');
      return item;
    }
    if (node.type === 'repo') {
      const item = new vscode.TreeItem(
        path.basename(node.repo.rootUri.fsPath),
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.id = `${this.mode.type}:repo:${node.repo.rootUri.fsPath}`;
      item.iconPath = new vscode.ThemeIcon('repo');
      const head = node.repo.state.HEAD;
      item.description =
        node.baseline && node.baseline.head
          ? `${t('自', 'since')} ${shortSha(node.baseline.head)}`
          : head && head.name
            ? head.name
            : shortSha(head && head.commit);
      item.tooltip = node.repo.rootUri.fsPath;
      item.contextValue = 'repo';
      return item;
    }
    if (node.type === 'group') {
      const item = new vscode.TreeItem(
        node.group === 'index' ? t('暂存的更改', 'Staged Changes') : t('更改', 'Changes'),
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.id = `${this.mode.type}:group:${node.repo.rootUri.fsPath}:${node.group}`;
      item.description = String(node.changes.length);
      item.contextValue = 'group';
      return item;
    }
    const { change, repo } = node;
    const info = describeStatus(change.status);
    const item = new vscode.TreeItem(change.uri, vscode.TreeItemCollapsibleState.None);
    item.id = `${this.mode.type}:file:${node.group}:${change.uri.fsPath}`;
    item.label = path.basename(change.uri.fsPath);
    const dir = path.relative(repo.rootUri.fsPath, path.dirname(change.uri.fsPath));
    const parts = [info.letter];
    if (dir) parts.push(dir);
    if (node.preExisting) parts.push(t('会话前已改动', 'dirty before session'));
    item.description = parts.join(' · ');
    item.tooltip = `${change.uri.fsPath}\n${info.name}`;
    item.contextValue = 'change';
    item.command = {
      command: 'ccSwitchAgents.openChange',
      title: t('打开差异', 'Open Diff'),
      arguments: [node],
    };
    return item;
  }

  async getChildren(node) {
    if (!node) return this._roots();
    if (node.type === 'repo') {
      return this.mode.type === 'session' ? this._sessionFiles(node) : this._groups(node.repo);
    }
    if (node.type === 'group') {
      return sortChanges(node.changes).map((change) => ({
        type: 'file',
        repo: node.repo,
        change,
        group: node.group,
      }));
    }
    return [];
  }

  _roots() {
    const repos = this.git.repositories;
    if (this.mode.type === 'session') {
      const nodes = [];
      for (const baseline of this.mode.session.baseline) {
        const repo = this.git.findRepo(baseline.root);
        if (repo) nodes.push({ type: 'repo', repo, baseline });
      }
      return nodes.length
        ? nodes
        : [
            {
              type: 'info',
              label: t('该会话没有记录 Git 仓库。', 'No Git repository recorded for this session.'),
            },
          ];
    }
    return repos
      .filter((repo) => {
        const st = repo.state;
        return (
          st.indexChanges.length ||
          st.workingTreeChanges.length ||
          st.mergeChanges.length ||
          (st.untrackedChanges && st.untrackedChanges.length)
        );
      })
      .map((repo) => ({ type: 'repo', repo }));
  }

  _groups(repo) {
    const st = repo.state;
    const groups = [];
    if (st.indexChanges.length) {
      groups.push({ type: 'group', repo, group: 'index', changes: st.indexChanges });
    }
    const working = [...st.mergeChanges, ...st.workingTreeChanges, ...(st.untrackedChanges || [])];
    if (working.length) {
      groups.push({ type: 'group', repo, group: 'workingTree', changes: working });
    }
    return groups;
  }

  async _sessionFiles(node) {
    const { repo, baseline } = node;
    if (!baseline.head) {
      return [
        {
          type: 'info',
          label: t('会话开始时仓库没有提交。', 'Repository had no commit at session start.'),
        },
      ];
    }
    let changes;
    try {
      changes = await changesSinceRef(repo, baseline.head);
    } catch (err) {
      return [{ type: 'info', label: String(err && err.message ? err.message : err) }];
    }
    if (!changes.length) return [{ type: 'info', label: t('没有更改。', 'No changes.') }];
    const before = new Set(baseline.changed);
    return sortChanges(changes).map((change) => ({
      type: 'file',
      repo,
      change,
      group: 'ref',
      ref: baseline.head,
      preExisting: before.has(change.uri.fsPath),
    }));
  }

  dispose() {
    this._sub.dispose();
    this._emitter.dispose();
  }
}

module.exports = {
  GitBridge,
  ChangesProvider,
  openChangeNode,
  reviewAgainstHead,
  reviewSession,
};
