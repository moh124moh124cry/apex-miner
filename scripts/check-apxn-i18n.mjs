import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APXN_LANGUAGES, APXN_RTL } from '../app/i18n/locales.js';

const assets = new URL('../public/i18n/', import.meta.url);
const names = APXN_LANGUAGES.map(([code]) => code);
assert.equal(names.length, 31);
assert.ok(names.includes('mn'));
assert.equal(new Set(names).size, names.length);
assert.equal(names[0], 'en');
assert.deepEqual([...APXN_RTL].sort(), ['ar', 'fa', 'ur']);
const mandatory = [
  'Choose language', 'Mine', 'Earn', 'Friends', 'Boosts', 'Discover',
  'APXN Profile', 'Total Points', 'Daily Check-In', 'Badge Shop',
  '7 days · One-time payment · No auto-renewal', 'Activate for 20 ⭐',
  'Payment is being confirmed. Check this screen again shortly. Do not pay again while it is pending.',
];
const keys = s => [...s.matchAll(/\{v\d+\}/g)].map(x => x[0]).sort();
let keyset;
for (const code of names.slice(1)) {
  const messages = JSON.parse(fs.readFileSync(new URL(code + '.json', assets), 'utf-8'));
  const all = Object.keys(messages).sort();
  if (!keyset) keyset = all;
  assert.deepEqual(all, keyset, code + ' has a different catalog');
  for (const key of mandatory) assert.ok(messages[key], code + ': ' + key);
  for (const [key, value] of Object.entries(messages)) {
    assert.equal(typeof value, 'string', code + ': ' + key);
    assert.ok(value.trim(), code + ': empty text');
    assert.doesNotMatch(value, /987[\s,.]*0[1-9]\d|\uFFFD|⁇/, code + ': leaked model marker in ' + key);
    assert.deepEqual(keys(value), keys(key), code + ': placeholder mismatch in ' + key);
  }
  const cta = messages['Activate for 20 ⭐'].normalize('NFKC').replace(/[০-৯]/g, digit => String(digit.charCodeAt(0) - 2534));
  assert.ok(/20.*⭐/.test(cta), code + ': checkout price text changed');
}
console.log(names.length + ' locale choices, ' + keyset.length + ' matched messages per non-English catalog, correct payment label and runtime placeholders');
