'use strict';
// Where a hook helper should report: the running Claudeface's current token and the tab that a
// Claude conversation belongs to. Read from a file the server keeps up to date, because Claude
// Code's background sessions can carry HUB_* values left over from an earlier Claudeface run.
const fs = require('fs');
const path = require('path');

module.exports = function hubTarget(sessionId) {
  let info;
  try { info = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'hub-live.json'), 'utf8')); } catch { return null; }
  const sid = (sessionId && info.sessions && info.sessions[sessionId]) || '';
  if (!/^[a-f0-9]+$/.test(info.token || '') || !/^[\w-]+$/.test(sid)) return null;
  return { token: info.token, sid };
};
