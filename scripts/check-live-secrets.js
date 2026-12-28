#!/usr/bin/env node
// Stops the deploy (exit code 1) while the live Apps Script code still has SHEET_ID or SECRET written in it.
// Deploying would erase them, and the backup of the live code can be downloaded from this public repo.
// Only names are printed, never values.
//
// Usage: node scripts/check-live-secrets.js <files>
'use strict';
const fs = require('fs');

function hardcoded(code) {
  const found = new Set();
  // Any assignment of a non-empty string, commented out or not, except the old placeholders
  for (const m of code.matchAll(/\b(SHEET_ID|SECRET)\b\s*=(?!=)\s*(["'`])(.*?)\2/g))
    if (m[3].trim() && !/^PASTE_YOUR_\w+_HERE$/.test(m[3])) found.add(m[1]);
  return [...found];
}
module.exports = { hardcoded };

if (require.main === module) {
  const files = process.argv.slice(2);
  const names = files.length ? hardcoded(files.map(f => fs.readFileSync(f, 'utf8')).join('\n')) : null;
  if (!names) { console.log('No files to check'); process.exit(1); }
  if (names.length) {
    console.log(`${names.join(' and ')} still written in the live code. In Apps Script: add SHEET_ID and SECRET under ` +
      `Project Settings → Script Properties, then empty both values in the code ('') and save. Stopping; nothing was changed.`);
    process.exit(1);
  }
}
