'use strict';
/**
 * Build identity for /api/version. The commit comes from, in order:
 *   1. the deploy environment (GIT_COMMIT / JOBFINDA_COMMIT),
 *   2. server/build-info.json, written by the Docker build from its
 *      GIT_COMMIT build arg (the image has no .git checkout, so `git
 *      rev-parse` cannot work there),
 *   3. `git rev-parse` in a live checkout (local dev).
 * When none of those is available it is null, never a guess.
 */
const fs = require('fs');
const path = require('path');

function readBuildInfo(buildInfoPath) {
  try {
    const info = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
    if (info && typeof info.commit === 'string' && info.commit.trim()) return info.commit.trim();
  } catch { /* no build-info file */ }
  return null;
}

function readGitCommit(cwd) {
  try {
    return require('child_process')
      .execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8', timeout: 5000 })
      .trim() || null;
  } catch { return null; }
}

function resolveCommit({ env = process.env, buildInfoPath = path.join(__dirname, '..', 'build-info.json'), cwd = __dirname } = {}) {
  return env.GIT_COMMIT || env.JOBFINDA_COMMIT || readBuildInfo(buildInfoPath) || readGitCommit(cwd);
}

module.exports = { resolveCommit, readBuildInfo, readGitCommit };
