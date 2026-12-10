'use strict';

// Mapping of the built-in git extension's Status enum (extensions/git/src/api/git.d.ts)
// to display letters and diff sides. Pure module.

const STATUS = {
  0: { name: 'INDEX_MODIFIED', letter: 'M', kind: 'modified' },
  1: { name: 'INDEX_ADDED', letter: 'A', kind: 'added' },
  2: { name: 'INDEX_DELETED', letter: 'D', kind: 'deleted' },
  3: { name: 'INDEX_RENAMED', letter: 'R', kind: 'renamed' },
  4: { name: 'INDEX_COPIED', letter: 'C', kind: 'added' },
  5: { name: 'MODIFIED', letter: 'M', kind: 'modified' },
  6: { name: 'DELETED', letter: 'D', kind: 'deleted' },
  7: { name: 'UNTRACKED', letter: 'U', kind: 'untracked' },
  8: { name: 'IGNORED', letter: 'I', kind: 'untracked' },
  9: { name: 'INTENT_TO_ADD', letter: 'A', kind: 'added' },
  10: { name: 'INTENT_TO_RENAME', letter: 'R', kind: 'renamed' },
  11: { name: 'TYPE_CHANGED', letter: 'T', kind: 'modified' },
  12: { name: 'ADDED_BY_US', letter: '!', kind: 'conflict' },
  13: { name: 'ADDED_BY_THEM', letter: '!', kind: 'conflict' },
  14: { name: 'DELETED_BY_US', letter: '!', kind: 'conflict' },
  15: { name: 'DELETED_BY_THEM', letter: '!', kind: 'conflict' },
  16: { name: 'BOTH_ADDED', letter: '!', kind: 'conflict' },
  17: { name: 'BOTH_DELETED', letter: '!', kind: 'conflict' },
  18: { name: 'BOTH_MODIFIED', letter: '!', kind: 'conflict' },
};

const UNKNOWN = { name: 'UNKNOWN', letter: '?', kind: 'modified' };

function describeStatus(status) {
  return STATUS[status] || UNKNOWN;
}

/** Which sides of a "ref vs. newer" diff exist for a change of this kind. */
function diffSides(kind) {
  switch (kind) {
    case 'added':
    case 'untracked':
      return { left: false, right: true };
    case 'deleted':
      return { left: true, right: false };
    default:
      return { left: true, right: true };
  }
}

function shortSha(sha) {
  return sha ? String(sha).slice(0, 7) : '';
}

module.exports = { STATUS, describeStatus, diffSides, shortSha };
