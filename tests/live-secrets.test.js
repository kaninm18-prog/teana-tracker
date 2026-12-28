// The deploy must stop while the live code still holds the sheet ID or the password.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { hardcoded } = require('../scripts/check-live-secrets');

test('finds real values, in any quotes, commented out or not', () => {
  assert.deepEqual(hardcoded("var SHEET_ID = 'abc';\nvar SECRET   = \"pw\";"), ['SHEET_ID', 'SECRET']);
  assert.deepEqual(hardcoded('// const SECRET=`pw`'), ['SECRET']);
  assert.deepEqual(hardcoded("var SECRET = \"it's\";"), ['SECRET']);
});

test('accepts empty values, the placeholders and the new backend', () => {
  assert.deepEqual(hardcoded("var SHEET_ID = '';\nvar SECRET = 'PASTE_YOUR_SECRET_HERE';"), []);
  const src = path.join(__dirname, '..', 'src');
  assert.deepEqual(hardcoded(fs.readdirSync(src).map(f => fs.readFileSync(path.join(src, f), 'utf8')).join('\n')), []);
});
