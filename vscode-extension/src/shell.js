'use strict';

// Pure helpers for turning an argv into a line that can be typed into the
// user's interactive shell via terminal.sendText. No vscode dependency.

const POSIX_SAFE = /^[A-Za-z0-9_\-+=.,/:@%]+$/;
const POWERSHELL_SAFE = /^[A-Za-z0-9_\-+=./:\\]+$/;
const CMD_SAFE = /^[A-Za-z0-9_\-+=.,/:\\@]+$/;

function quotePosix(value) {
  const s = String(value);
  if (s === '') return "''";
  // zsh expands a leading "=" into a command path (=cmd), so quote it.
  if (POSIX_SAFE.test(s) && !s.startsWith('=')) return s;
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

function quoteFish(value) {
  const s = String(value);
  if (s === '') return "''";
  if (POSIX_SAFE.test(s) && !s.startsWith('=')) return s;
  // fish treats \\ and \' as escapes even inside single quotes.
  return "'" + s.replace(/[\\']/g, (m) => '\\' + m) + "'";
}

function quotePowerShell(value) {
  const s = String(value);
  if (s === '') return "''";
  if (POWERSHELL_SAFE.test(s)) return s;
  return "'" + s.replace(/'/g, "''") + "'";
}

function quoteCmd(value) {
  const s = String(value);
  if (s === '') return '""';
  if (CMD_SAFE.test(s)) return s;
  return '"' + s.replace(/"/g, '""') + '"';
}

const QUOTERS = {
  posix: quotePosix,
  fish: quoteFish,
  powershell: quotePowerShell,
  cmd: quoteCmd,
};

function quoteArg(value, kind) {
  return (QUOTERS[kind] || quotePosix)(value);
}

function buildCommandLine(command, args, kind) {
  const quote = QUOTERS[kind] || quotePosix;
  let head = quote(command);
  // A quoted string on its own is just an expression in PowerShell; the call
  // operator is needed to execute it.
  if (kind === 'powershell' && head !== String(command)) head = '& ' + head;
  const rest = (args || []).map((a) => quote(a));
  return [head, ...rest].join(' ');
}

function shellKindFromPath(shellPath, platform) {
  const base = String(shellPath || '')
    .split(/[\\/]/)
    .pop()
    .toLowerCase()
    .replace(/\.exe$/, '');
  if (base === 'pwsh' || base === 'powershell') return 'powershell';
  if (base === 'cmd') return 'cmd';
  if (base === 'fish') return 'fish';
  if (base === '') return platform === 'win32' ? 'powershell' : 'posix';
  return 'posix';
}

module.exports = {
  quotePosix,
  quoteFish,
  quotePowerShell,
  quoteCmd,
  quoteArg,
  buildCommandLine,
  shellKindFromPath,
};
