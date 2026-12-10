'use strict';

// Agent catalog and PATH detection. Pure Node module (no vscode dependency)
// so it can be unit tested with plain node.

const fs = require('fs');
const path = require('path');

// prompt: "positional" -> `cmd "<prompt>"`, "none" -> unsupported,
// any other string is treated as a flag placed before the prompt (`cmd -i "<prompt>"`).
const BUILTIN_AGENTS = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    prompt: 'positional',
    install: 'npm install -g @anthropic-ai/claude-code',
    homepage: 'https://docs.anthropic.com/en/docs/claude-code',
    extraDirs: ['~/.claude/local'],
  },
  {
    id: 'codex',
    label: 'Codex',
    command: 'codex',
    prompt: 'positional',
    install: 'npm install -g @openai/codex',
    homepage: 'https://github.com/openai/codex',
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    command: 'gemini',
    prompt: '-i',
    install: 'npm install -g @google/gemini-cli',
    homepage: 'https://github.com/google-gemini/gemini-cli',
  },
  {
    id: 'droid',
    label: 'Factory Droid',
    command: 'droid',
    prompt: 'positional',
    install: 'curl -fsSL https://app.factory.ai/cli | sh',
    homepage: 'https://docs.factory.ai',
  },
  {
    id: 'amp',
    label: 'Amp',
    command: 'amp',
    prompt: 'none',
    install: 'npm install -g @sourcegraph/amp',
    homepage: 'https://ampcode.com',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    command: 'opencode',
    prompt: '--prompt',
    install: 'npm install -g opencode-ai',
    homepage: 'https://opencode.ai',
    extraDirs: ['~/.opencode/bin'],
  },
  {
    id: 'grok',
    label: 'Grok',
    command: 'grok',
    prompt: 'none',
    homepage: 'https://x.ai',
  },
  {
    id: 'kimi',
    label: 'Kimi Code',
    command: 'kimi',
    prompt: 'none',
    homepage: 'https://github.com/MoonshotAI/kimi-cli',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot CLI',
    command: 'copilot',
    prompt: '-i',
    install: 'npm install -g @github/copilot',
    homepage: 'https://github.com/github/copilot-cli',
  },
  {
    id: 'qwen',
    label: 'Qwen Code',
    command: 'qwen',
    prompt: '-i',
    install: 'npm install -g @qwen-code/qwen-code',
    homepage: 'https://github.com/QwenLM/qwen-code',
  },
  {
    id: 'cursor-agent',
    label: 'Cursor Agent',
    command: 'cursor-agent',
    prompt: 'positional',
    install: 'curl https://cursor.com/install -fsS | bash',
    homepage: 'https://cursor.com/cli',
  },
  {
    id: 'pi',
    label: 'Pi',
    command: 'pi',
    prompt: 'positional',
    install: 'npm install -g @mariozechner/pi-coding-agent',
    homepage: 'https://github.com/badlogic/pi-mono',
  },
];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function normalizeEnv(env) {
  if (!isPlainObject(env)) return {};
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (k && v !== undefined && v !== null) out[k] = String(v);
  }
  return out;
}

function normalizeAgent(raw, source) {
  const command = typeof raw.command === 'string' ? raw.command.trim() : '';
  const id = String(raw.id || command).trim();
  const prompt = typeof raw.prompt === 'string' && raw.prompt.trim() ? raw.prompt.trim() : 'none';
  return {
    id,
    label: String(raw.label || id),
    command,
    args: Array.isArray(raw.args) ? raw.args.map(String) : [],
    env: normalizeEnv(raw.env),
    prompt,
    install: typeof raw.install === 'string' ? raw.install : undefined,
    homepage: typeof raw.homepage === 'string' ? raw.homepage : undefined,
    extraDirs: Array.isArray(raw.extraDirs) ? raw.extraDirs.map(String) : [],
    source,
  };
}

/**
 * Merge built-in agents with user-configured ones. A custom entry whose id
 * matches a built-in overrides that built-in's fields; others are appended.
 * Returns { agents, errors } where errors describe skipped custom entries.
 */
function mergeCatalog(builtins, custom, hidden) {
  const hiddenSet = new Set(Array.isArray(hidden) ? hidden.map(String) : []);
  const byId = new Map();
  const order = [];
  for (const b of builtins) {
    byId.set(b.id, normalizeAgent(b, 'builtin'));
    order.push(b.id);
  }
  const errors = [];
  (Array.isArray(custom) ? custom : []).forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      errors.push(`customAgents[${index}]: not an object`);
      return;
    }
    const base = entry.id !== undefined ? byId.get(String(entry.id)) : undefined;
    const merged = normalizeAgent(
      base ? { ...base, ...entry, env: { ...base.env, ...(entry.env || {}) } } : entry,
      'custom',
    );
    if (!merged.command) {
      errors.push(`customAgents[${index}]: "command" is required`);
      return;
    }
    if (!byId.has(merged.id)) order.push(merged.id);
    byId.set(merged.id, merged);
  });
  const agents = order.map((id) => byId.get(id)).filter((a) => !hiddenSet.has(a.id));
  return { agents, errors };
}

function expandHome(p, home) {
  if (!p) return p;
  if (p === '~') return home;
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(home, p.slice(2));
  return p;
}

function defaultSearchDirs(home, platform, env) {
  const e = env || {};
  if (platform === 'win32') {
    const dirs = [
      e.APPDATA && path.win32.join(e.APPDATA, 'npm'),
      e.LOCALAPPDATA && path.win32.join(e.LOCALAPPDATA, 'Programs'),
      path.win32.join(home, '.local', 'bin'),
      path.win32.join(home, '.factory', 'bin'),
      path.win32.join(home, '.amp', 'bin'),
      path.win32.join(home, '.bun', 'bin'),
      path.win32.join(home, 'scoop', 'shims'),
    ];
    return dirs.filter(Boolean);
  }
  return [
    path.posix.join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.posix.join(home, '.factory', 'bin'),
    path.posix.join(home, '.amp', 'bin'),
    path.posix.join(home, '.bun', 'bin'),
    path.posix.join(home, '.npm-global', 'bin'),
    path.posix.join(home, '.volta', 'bin'),
    path.posix.join(home, '.cargo', 'bin'),
  ];
}

function splitPathEnv(pathEnv, platform) {
  const sep = platform === 'win32' ? ';' : ':';
  return String(pathEnv || '')
    .split(sep)
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
}

function candidateNames(command, platform, pathExt) {
  if (platform !== 'win32') return [command];
  const exts = String(pathExt || '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  const lower = command.toLowerCase();
  if (exts.some((x) => lower.endsWith(x))) return [command];
  // Bare name too: npm also drops extension-less shell shims on Windows.
  return [...exts.map((x) => command + x), command];
}

async function defaultIsExecutable(file, platform) {
  try {
    const st = await fs.promises.stat(file);
    if (!st.isFile()) return false;
    if (platform === 'win32') return true;
    await fs.promises.access(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Locate an executable. Returns { path, onPath } or undefined. onPath tells
 * whether the shell can be expected to find it by bare name.
 */
async function resolveCommand(command, options) {
  const opts = options || {};
  const platform = opts.platform || process.platform;
  const home = opts.home || '';
  const isExecutable = opts.isExecutable || ((f) => defaultIsExecutable(f, platform));
  const p = platform === 'win32' ? path.win32 : path.posix;
  const cmd = expandHome(String(command || '').trim(), home);
  if (!cmd) return undefined;

  const names = candidateNames(cmd, platform, opts.pathExt);
  if (cmd.includes('/') || (platform === 'win32' && cmd.includes('\\'))) {
    for (const n of names) {
      if (await isExecutable(n)) return { path: n, onPath: false };
    }
    return undefined;
  }

  const pathDirs = splitPathEnv(opts.pathEnv, platform);
  const pathSet = new Set(pathDirs);
  const seen = new Set();
  const dirs = [];
  for (const d of [...pathDirs, ...(opts.extraDirs || []).map((x) => expandHome(x, home))]) {
    if (d && !seen.has(d)) {
      seen.add(d);
      dirs.push(d);
    }
  }
  for (const dir of dirs) {
    for (const n of names) {
      const full = p.join(dir, n);
      if (await isExecutable(full)) return { path: full, onPath: pathSet.has(dir) };
    }
  }
  return undefined;
}

function supportsPrompt(agent) {
  return Boolean(agent && agent.prompt && agent.prompt !== 'none');
}

function buildLaunchArgs(agent, prompt) {
  const args = [...(agent.args || [])];
  const text = typeof prompt === 'string' ? prompt : '';
  if (text && supportsPrompt(agent)) {
    if (agent.prompt === 'positional') args.push(text);
    else args.push(agent.prompt, text);
  }
  return args;
}

/** The command to type: bare name when the shell will find it, else absolute path. */
function launchCommand(agent, resolved) {
  if (resolved && !resolved.onPath) return resolved.path;
  return agent.command;
}

module.exports = {
  BUILTIN_AGENTS,
  normalizeAgent,
  mergeCatalog,
  expandHome,
  defaultSearchDirs,
  splitPathEnv,
  candidateNames,
  resolveCommand,
  supportsPrompt,
  buildLaunchArgs,
  launchCommand,
};
