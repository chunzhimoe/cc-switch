'use strict';

const path = require('path');
const vscode = require('vscode');
const { t } = require('./src/i18n');
const { supportsPrompt } = require('./src/agents');
const { AgentsProvider } = require('./src/agentsView');
const { SessionStore, SessionsProvider, formatTime } = require('./src/sessions');
const { launchAgentTerminal } = require('./src/terminal');
const {
  GitBridge,
  ChangesProvider,
  openChangeNode,
  reviewAgainstHead,
  reviewSession,
} = require('./src/changes');

function config() {
  return vscode.workspace.getConfiguration('ccSwitchAgents');
}

function defaultCwd() {
  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
    if (folder) return folder.uri.fsPath;
  }
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length ? folders[0].uri.fsPath : undefined;
}

function activate(context) {
  const agents = new AgentsProvider();
  const store = new SessionStore();
  const sessionsProvider = new SessionsProvider(store);
  const git = new GitBridge();
  const changes = new ChangesProvider(git);

  const changesView = vscode.window.createTreeView('ccSwitchAgents.changes', {
    treeDataProvider: changes,
    showCollapseAll: true,
  });
  context.subscriptions.push(
    agents,
    store,
    sessionsProvider,
    git,
    changes,
    changesView,
    vscode.window.registerTreeDataProvider('ccSwitchAgents.agents', agents),
    vscode.window.registerTreeDataProvider('ccSwitchAgents.sessions', sessionsProvider),
  );

  agents.refresh();
  git.init().then((ok) => {
    vscode.commands.executeCommand('setContext', 'ccSwitchAgents.gitAvailable', ok);
  });
  vscode.commands.executeCommand('setContext', 'ccSwitchAgents.changesMode', 'workspace');

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'workbench.view.extension.ccSwitchAgents';
  const updateStatus = () => {
    const n = store.running().length;
    status.text = n ? `$(hubot) ${n}` : '$(hubot)';
    status.tooltip = n
      ? t(`CC Switch Agents：${n} 个 Agent 运行中`, `CC Switch Agents: ${n} running`)
      : t('CC Switch Agents：打开侧边栏', 'CC Switch Agents: open sidebar');
    status.show();
  };
  updateStatus();
  context.subscriptions.push(status, store.onDidChange(updateStatus));

  context.subscriptions.push(
    vscode.window.onDidCloseTerminal((term) => store.handleClosed(term)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('ccSwitchAgents')) agents.refresh();
    }),
  );

  async function pickAgent(placeHolder, filter) {
    const list = (await agents.ensureLoaded()).filter(filter || (() => true));
    const items = [...list]
      .sort((a, b) => Number(Boolean(b.resolved)) - Number(Boolean(a.resolved)))
      .map((agent) => ({
        label: agent.label,
        description: agent.resolved ? agent.command : t('未检测到', 'not found'),
        agent,
      }));
    const picked = await vscode.window.showQuickPick(items, { placeHolder });
    return picked && picked.agent;
  }

  async function resolveAgent(arg, placeHolder, filter) {
    await agents.ensureLoaded();
    if (arg && arg.id) return agents.getAgent(arg.id) || arg;
    return pickAgent(placeHolder || t('选择要启动的 Agent', 'Select an agent to launch'), filter);
  }

  async function confirmMissing(agent) {
    const launchAnyway = t('仍然启动', 'Launch Anyway');
    const copy = t('复制安装命令', 'Copy Install Command');
    const homepage = t('打开主页', 'Open Homepage');
    const buttons = [launchAnyway];
    if (agent.install) buttons.push(copy);
    if (agent.homepage) buttons.push(homepage);
    const choice = await vscode.window.showWarningMessage(
      t(
        `未检测到 ${agent.label}（${agent.command}）。终端中的 PATH 可能不同，仍可尝试启动。`,
        `${agent.label} (${agent.command}) was not found. Your terminal PATH may differ; you can still try.`,
      ),
      ...buttons,
    );
    if (choice === copy) {
      await vscode.env.clipboard.writeText(agent.install);
      vscode.window.showInformationMessage(t('已复制：', 'Copied: ') + agent.install);
    } else if (choice === homepage) {
      vscode.env.openExternal(vscode.Uri.parse(agent.homepage));
    }
    return choice === launchAnyway;
  }

  async function launch(agent, opts) {
    const o = opts || {};
    if (!agent) return undefined;
    if (!agent.resolved && !(await confirmMissing(agent))) return undefined;
    const cwd = o.cwd || defaultCwd();
    const location = o.location || config().get('terminalLocation', 'editorBeside');
    const folder = cwd ? path.basename(cwd) : '~';
    const dup = store.countRunningLabel(agent.label);
    const name = `${agent.label}${dup ? ' #' + (dup + 1) : ''} · ${folder}`;
    const baseline = git.snapshot();
    const { terminal, commandLine } = launchAgentTerminal({
      agent,
      resolved: agent.resolved,
      cwd,
      location,
      prompt: o.prompt,
      name,
    });
    return store.add({ agent, terminal, cwd, commandLine, baseline });
  }

  async function pickSession(placeHolder, sessions) {
    if (!sessions.length) {
      vscode.window.showInformationMessage(
        t('还没有由本插件启动的会话。', 'No sessions started by this extension yet.'),
      );
      return undefined;
    }
    if (sessions.length === 1) return sessions[0];
    const picked = await vscode.window.showQuickPick(
      sessions.map((s) => ({
        label: s.name,
        description: `${formatTime(s.startedAt)}${s.endedAt ? ' · ' + t('已结束', 'ended') : ''}`,
        session: s,
      })),
      { placeHolder },
    );
    return picked && picked.session;
  }

  function sessionArg(arg) {
    return arg && arg.id ? store.get(arg.id) || arg : undefined;
  }

  function setChangesMode(mode) {
    changes.setMode(mode);
    vscode.commands.executeCommand('setContext', 'ccSwitchAgents.changesMode', mode.type);
    changesView.description =
      mode.type === 'session'
        ? `${mode.session.name} · ${t('自', 'since')} ${formatTime(mode.session.startedAt)}`
        : undefined;
  }

  const register = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  register('ccSwitchAgents.refreshAgents', () => agents.refresh());
  register('ccSwitchAgents.openSettings', () =>
    vscode.commands.executeCommand('workbench.action.openSettings', 'ccSwitchAgents'),
  );
  register('ccSwitchAgents.launch', async (arg) => launch(await resolveAgent(arg)));
  register('ccSwitchAgents.launchBeside', async (arg) =>
    launch(await resolveAgent(arg), { location: 'editorBeside' }),
  );
  register('ccSwitchAgents.launchInEditor', async (arg) =>
    launch(await resolveAgent(arg), { location: 'editor' }),
  );
  register('ccSwitchAgents.launchInPanel', async (arg) =>
    launch(await resolveAgent(arg), { location: 'panel' }),
  );
  register('ccSwitchAgents.launchWithPrompt', async (arg) => {
    const agent = await resolveAgent(
      arg,
      t('选择支持初始提示词的 Agent', 'Select an agent that accepts an initial prompt'),
      supportsPrompt,
    );
    if (!agent) return;
    if (!supportsPrompt(agent)) {
      vscode.window.showInformationMessage(
        t(
          `${agent.label} 不支持命令行初始提示词。`,
          `${agent.label} does not accept an initial prompt.`,
        ),
      );
      return;
    }
    const prompt = await vscode.window.showInputBox({
      title: t(`启动 ${agent.label}`, `Launch ${agent.label}`),
      prompt: t('初始提示词', 'Initial prompt'),
      ignoreFocusOut: true,
    });
    if (!prompt) return;
    await launch(agent, { prompt });
  });
  register('ccSwitchAgents.launchInFolder', async (arg) => {
    const agent = await resolveAgent(arg);
    if (!agent) return;
    const start = defaultCwd();
    const uris = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: start ? vscode.Uri.file(start) : undefined,
      openLabel: t('在此目录启动', 'Launch Here'),
    });
    if (uris && uris[0]) await launch(agent, { cwd: uris[0].fsPath });
  });

  register('ccSwitchAgents.focusSession', async (arg) => {
    const session =
      sessionArg(arg) || (await pickSession(t('选择会话', 'Select a session'), store.running()));
    if (session && session.terminal) session.terminal.show(false);
  });
  register('ccSwitchAgents.killSession', async (arg) => {
    const session =
      sessionArg(arg) ||
      (await pickSession(t('选择要结束的会话', 'Select a session to kill'), store.running()));
    if (session && session.terminal) session.terminal.dispose();
  });
  register('ccSwitchAgents.clearEndedSessions', () => store.clearEnded());

  register('ccSwitchAgents.refreshChanges', () => changes.refresh());
  register('ccSwitchAgents.openChange', (node) => node && node.change && openChangeNode(git, node));
  register('ccSwitchAgents.openFile', (node) => {
    if (node && node.change) vscode.commands.executeCommand('vscode.open', node.change.uri);
  });
  register('ccSwitchAgents.reviewAllChanges', () => {
    if (!git.api) {
      vscode.window.showWarningMessage(
        t('Git 扩展不可用。', 'The Git extension is not available.'),
      );
      return undefined;
    }
    return reviewAgainstHead(git);
  });
  register('ccSwitchAgents.reviewSessionChanges', async (arg) => {
    const session =
      sessionArg(arg) ||
      (await pickSession(t('选择要审查的会话', 'Select a session to review'), store.sessions));
    if (session) await reviewSession(git, session);
  });
  register('ccSwitchAgents.showSessionChanges', async (arg) => {
    const session =
      sessionArg(arg) || (await pickSession(t('选择会话', 'Select a session'), store.sessions));
    if (!session) return;
    setChangesMode({ type: 'session', session });
    vscode.commands.executeCommand('ccSwitchAgents.changes.focus');
  });
  register('ccSwitchAgents.showWorkspaceChanges', () => setChangesMode({ type: 'workspace' }));
}

function deactivate() {}

module.exports = { activate, deactivate };
