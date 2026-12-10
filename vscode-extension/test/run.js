'use strict';

// Plain node tests for the vscode-free modules: `node vscode-extension/test/run.js`

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  BUILTIN_AGENTS,
  mergeCatalog,
  defaultSearchDirs,
  splitPathEnv,
  candidateNames,
  resolveCommand,
  supportsPrompt,
  buildLaunchArgs,
  launchCommand,
  expandHome,
} = require('../src/agents');
const {
  quotePosix,
  quoteFish,
  quotePowerShell,
  quoteCmd,
  buildCommandLine,
  shellKindFromPath,
} = require('../src/shell');
const { describeStatus, diffSides, shortSha } = require('../src/gitStatus');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('builtin catalog has unique ids and required commands', () => {
  const ids = BUILTIN_AGENTS.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of [
    'claude',
    'codex',
    'gemini',
    'droid',
    'amp',
    'opencode',
    'grok',
    'kimi',
    'copilot',
    'qwen',
    'cursor-agent',
    'pi',
  ]) {
    assert.ok(ids.includes(id), id);
  }
  assert.ok(BUILTIN_AGENTS.every((a) => a.command && a.label));
});

test('mergeCatalog overrides builtin, appends custom, hides and reports errors', () => {
  const { agents, errors } = mergeCatalog(
    BUILTIN_AGENTS,
    [
      { id: 'claude', args: ['--model', 'opus'], env: { FOO: 1 } },
      { id: 'mine', label: 'Mine', command: 'my-agent', prompt: '-p' },
      { id: 'broken' },
      'nope',
    ],
    ['grok'],
  );
  const claude = agents.find((a) => a.id === 'claude');
  assert.equal(claude.command, 'claude');
  assert.deepEqual(claude.args, ['--model', 'opus']);
  assert.deepEqual(claude.env, { FOO: '1' });
  assert.equal(claude.source, 'custom');
  assert.equal(claude.prompt, 'positional');
  assert.equal(agents[0].id, 'claude', 'override keeps builtin position');
  assert.equal(agents[agents.length - 1].id, 'mine');
  assert.ok(!agents.some((a) => a.id === 'grok'));
  assert.ok(!agents.some((a) => a.id === 'broken'));
  assert.equal(errors.length, 2);
});

test('mergeCatalog derives id from command', () => {
  const { agents } = mergeCatalog([], [{ command: ' aider ' }]);
  assert.equal(agents[0].id, 'aider');
  assert.equal(agents[0].label, 'aider');
  assert.equal(agents[0].prompt, 'none');
});

test('path helpers', () => {
  assert.deepEqual(splitPathEnv('/a:/b::/c', 'darwin'), ['/a', '/b', '/c']);
  assert.deepEqual(splitPathEnv('C:\\a;"C:\\b c";', 'win32'), ['C:\\a', 'C:\\b c']);
  assert.deepEqual(candidateNames('claude', 'darwin'), ['claude']);
  assert.deepEqual(candidateNames('claude', 'win32', '.EXE;.CMD'), [
    'claude.exe',
    'claude.cmd',
    'claude',
  ]);
  assert.deepEqual(candidateNames('claude.cmd', 'win32', '.EXE;.CMD'), ['claude.cmd']);
  assert.equal(expandHome('~/x', '/home/u'), path.join('/home/u', 'x'));
  const dirs = defaultSearchDirs('/home/u', 'darwin', {});
  for (const d of [
    '/home/u/.local/bin',
    '/opt/homebrew/bin',
    '/home/u/.factory/bin',
    '/home/u/.amp/bin',
    '/home/u/.bun/bin',
    '/home/u/.npm-global/bin',
  ]) {
    assert.ok(dirs.includes(d), d);
  }
  assert.ok(
    defaultSearchDirs('C:\\Users\\u', 'win32', { APPDATA: 'C:\\AppData' }).includes(
      'C:\\AppData\\npm',
    ),
  );
});

test('resolveCommand prefers PATH and flags extra-dir hits', async () => {
  const exists = new Set([
    '/usr/bin/codex',
    '/home/u/.factory/bin/droid',
    '/home/u/.local/bin/codex',
  ]);
  const opts = {
    pathEnv: '/usr/bin:/bin',
    extraDirs: ['~/.local/bin', '~/.factory/bin'],
    platform: 'linux',
    home: '/home/u',
    isExecutable: async (f) => exists.has(f),
  };
  assert.deepEqual(await resolveCommand('codex', opts), { path: '/usr/bin/codex', onPath: true });
  assert.deepEqual(await resolveCommand('droid', opts), {
    path: '/home/u/.factory/bin/droid',
    onPath: false,
  });
  assert.equal(await resolveCommand('amp', opts), undefined);
  assert.deepEqual(await resolveCommand('~/.factory/bin/droid', opts), {
    path: '/home/u/.factory/bin/droid',
    onPath: false,
  });
  assert.equal(await resolveCommand('', opts), undefined);
});

test('resolveCommand handles PATHEXT on windows', async () => {
  const exists = new Set(['C:\\npm\\claude.cmd']);
  const r = await resolveCommand('claude', {
    pathEnv: 'C:\\Windows;C:\\npm',
    platform: 'win32',
    pathExt: '.EXE;.CMD',
    home: 'C:\\Users\\u',
    isExecutable: async (f) => exists.has(f),
  });
  assert.deepEqual(r, { path: 'C:\\npm\\claude.cmd', onPath: true });
});

test('resolveCommand with real fs finds node', async () => {
  const r = await resolveCommand(path.basename(process.execPath), {
    pathEnv: path.dirname(process.execPath),
    platform: process.platform,
    pathExt: process.env.PATHEXT,
  });
  assert.ok(r && r.onPath, JSON.stringify(r));
});

test('prompt args', () => {
  const pos = { args: ['--x'], prompt: 'positional' };
  const flag = { args: [], prompt: '-i' };
  const none = { args: ['a'], prompt: 'none' };
  assert.deepEqual(buildLaunchArgs(pos, 'hi there'), ['--x', 'hi there']);
  assert.deepEqual(buildLaunchArgs(flag, 'go'), ['-i', 'go']);
  assert.deepEqual(buildLaunchArgs(none, 'ignored'), ['a']);
  assert.deepEqual(buildLaunchArgs(pos, ''), ['--x']);
  assert.equal(supportsPrompt(none), false);
  assert.equal(supportsPrompt(flag), true);
  assert.equal(
    launchCommand({ command: 'droid' }, { path: '/x/droid', onPath: false }),
    '/x/droid',
  );
  assert.equal(launchCommand({ command: 'droid' }, { path: '/x/droid', onPath: true }), 'droid');
  assert.equal(launchCommand({ command: 'droid' }, undefined), 'droid');
});

test('posix quoting', () => {
  assert.equal(quotePosix('claude'), 'claude');
  assert.equal(quotePosix('--model=opus'), '--model=opus');
  assert.equal(quotePosix(''), "''");
  assert.equal(quotePosix('hello world'), "'hello world'");
  assert.equal(quotePosix("it's"), "'it'\\''s'");
  assert.equal(quotePosix('$HOME `x` !'), "'$HOME `x` !'");
  assert.equal(quotePosix('=foo'), "'=foo'");
  assert.equal(quotePosix('~/x'), "'~/x'");
  assert.equal(quoteFish("a\\b 'c'"), "'a\\\\b \\'c\\''");
  assert.equal(
    buildCommandLine('codex', ['fix "bug"; rm -rf /'], 'posix'),
    `codex 'fix "bug"; rm -rf /'`,
  );
});

test('windows quoting', () => {
  assert.equal(quotePowerShell('C:\\tools\\a.exe'), 'C:\\tools\\a.exe');
  assert.equal(quotePowerShell('a b'), "'a b'");
  assert.equal(quotePowerShell("it's $x"), "'it''s $x'");
  assert.equal(quotePowerShell('a,b'), "'a,b'");
  assert.equal(
    buildCommandLine('C:\\Program Files\\x\\a.exe', ['-i', 'hi'], 'powershell'),
    "& 'C:\\Program Files\\x\\a.exe' -i hi",
  );
  assert.equal(buildCommandLine('claude', ['a b'], 'powershell'), "claude 'a b'");
  assert.equal(quoteCmd('say "hi" & x'), '"say ""hi"" & x"');
  assert.equal(quoteCmd(''), '""');
  assert.equal(buildCommandLine('claude', ['x y'], 'cmd'), 'claude "x y"');
});

test('shellKindFromPath', () => {
  assert.equal(shellKindFromPath('/bin/zsh', 'darwin'), 'posix');
  assert.equal(shellKindFromPath('/opt/homebrew/bin/fish', 'darwin'), 'fish');
  assert.equal(
    shellKindFromPath('C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'win32'),
    'powershell',
  );
  assert.equal(shellKindFromPath('C:\\Windows\\System32\\cmd.exe', 'win32'), 'cmd');
  assert.equal(shellKindFromPath('C:\\Program Files\\Git\\bin\\bash.exe', 'win32'), 'posix');
  assert.equal(shellKindFromPath('', 'win32'), 'powershell');
  assert.equal(shellKindFromPath(undefined, 'linux'), 'posix');
});

test('git status mapping', () => {
  assert.equal(describeStatus(5).letter, 'M');
  assert.equal(describeStatus(7).kind, 'untracked');
  assert.equal(describeStatus(1).kind, 'added');
  assert.equal(describeStatus(6).kind, 'deleted');
  assert.equal(describeStatus(18).kind, 'conflict');
  assert.equal(describeStatus(99).letter, '?');
  assert.deepEqual(diffSides('added'), { left: false, right: true });
  assert.deepEqual(diffSides('untracked'), { left: false, right: true });
  assert.deepEqual(diffSides('deleted'), { left: true, right: false });
  assert.deepEqual(diffSides('modified'), { left: true, right: true });
  assert.equal(shortSha('0123456789abcdef'), '0123456');
  assert.equal(shortSha(undefined), '');
});

(async () => {
  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`ok   ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL ${name}\n${err && err.stack ? err.stack : err}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exitCode = failed ? 1 : 0;
})();
