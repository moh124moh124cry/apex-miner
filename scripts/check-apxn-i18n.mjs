import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APXN_LANGUAGES, APXN_RTL } from '../app/i18n/locales.js';

const assets = new URL('../public/i18n/', import.meta.url);
const names = APXN_LANGUAGES.map(([code]) => code);
assert.equal(names.length, 32);
assert.ok(names.includes('mn'));
assert.ok(names.includes('tw'));
assert.equal(new Set(names).size, names.length);
assert.equal(names[0], 'en');
assert.deepEqual([...APXN_RTL].sort(), ['ar', 'fa', 'ur']);
const mandatory = [
  'Choose language', 'Mine', 'Earn', 'Friends', 'Boosts', 'Discover',
  'APXN Profile', 'Total Points', 'Daily Check-In', 'Badge Shop',
  '7 days · One-time payment · No auto-renewal', 'Activate for 20 ⭐',
  'Payment is being confirmed. Check this screen again shortly. Do not pay again while it is pending.',
];
// Newer UI strings missing from the original shared catalogs.
const twExtras = [
  "to unlock your",
  "2 stages in every level",
  "and access the level system, which determines your eligible share for airdrop withdrawals before listing.",
  "Open APXN official website",
  "Added directly to your verified balance when you successfully complete KYC.",
  "APXN Wallet",
  "Opening January 1, 2027",
  "Unlock at least"
];
const keys = s => [...s.matchAll(/\{v\d+\}/g)].map(x => x[0]).sort();
const numbers = s => (s.match(/\d+(?:[.,]\d+)*/g) || []).sort();
let keyset;
for (const code of names.slice(1)) {
  const messages = JSON.parse(fs.readFileSync(new URL(code + '.json', assets), 'utf-8'));
  const all = Object.keys(messages).sort();
  if (!keyset) keyset = all;
  const expected = code === 'tw' ? [...keyset, ...twExtras].sort() : keyset;
  assert.deepEqual(all, expected, code + ' has a different catalog');
  for (const key of mandatory) assert.ok(messages[key], code + ': ' + key);
  for (const [key, value] of Object.entries(messages)) {
    assert.equal(typeof value, 'string', code + ': ' + key);
    assert.ok(value.trim(), code + ': empty text');
    assert.doesNotMatch(value, /987[\s,.]*0[1-9]\d|\uFFFD|⁇/, code + ': leaked model marker in ' + key);
    if (code === 'tw') assert.deepEqual(numbers(value), numbers(key), 'Twi numeric mismatch in ' + key);
    assert.deepEqual(keys(value), keys(key), code + ': placeholder mismatch in ' + key);
  }
  const cta = messages['Activate for 20 ⭐'].normalize('NFKC').replace(/[০-৯]/g, digit => String(digit.charCodeAt(0) - 2534));
  assert.ok(/20.*⭐/.test(cta), code + ': checkout price text changed');
}
console.log(names.length + ' locale choices, ' + keyset.length + ' shared messages plus Twi additions, correct payment label and runtime placeholders');
