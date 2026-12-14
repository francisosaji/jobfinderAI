'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full);
    else if (name.endsWith('.js')) execFileSync(process.execPath, ['--check', full], { stdio: 'inherit' });
  }
}

walk(path.join(__dirname, '..', 'src'));
console.log('syntax OK');
