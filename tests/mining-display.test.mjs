import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingExtras } from '../lib/mining-display.mjs';

const t = seconds => Date.UTC(2027,0,1) + 1000*seconds;
const stamp = seconds => new Date(t(seconds)).toISOString();
const session = {from:stamp(0),until:stamp(86400)};
const full = {...session,badge:stamp(-100),periods:[[stamp(-50),stamp(90000),0.06]]};
const extra = (data,sec) => pendingExtras(data,t(86400),t(sec));

test('5h09 adds both independent components once to existing boost earnings',()=>{
  assert.equal((643.0691 + extra(full,18540)).toFixed(4),'1848.1691');
  assert.equal(extra(session,18540),0);
  assert.equal(extra({...session,badge:stamp(100)},200),0.5);
  assert.equal(extra({...session,periods:full.periods},100),6);
});
test('mid-session awards, nested renewals, expiry, duplicate periods and gaps',()=>{
  const data = {...session,badge:stamp(200),periods:[
    [stamp(100),stamp(300),.03],[stamp(150),stamp(250),.06],
    [stamp(150),stamp(250),.06],[stamp(400),stamp(500),.01]
  ]};
  assert.equal(extra(data,100),0);
  assert.equal(extra(data,200),4.5);
  assert.equal(extra(data,500),11.5);
});
test('session cap and stale response after restart',()=>{
  assert.equal(extra(full,0),0);
  assert.equal(extra(full,90000),5616);
  assert.equal(pendingExtras(full,t(172800),t(90000)),0);
  assert.equal(extra(null,3600),0);
});
