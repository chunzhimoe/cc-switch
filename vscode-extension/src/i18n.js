'use strict';

const vscode = require('vscode');

const isZh = String(vscode.env.language || '')
  .toLowerCase()
  .startsWith('zh');

/** Pick the Chinese or English variant according to the VS Code display language. */
function t(zh, en) {
  return isZh ? zh : en;
}

module.exports = { t, isZh };
