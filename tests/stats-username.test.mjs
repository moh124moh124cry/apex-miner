import { createHmac } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { refreshStatsUsername } from '../lib/stats-username.mjs';
import { createClient } from '@supabase/supabase-js';

let calls = [], records = [];
const db = createClient('https://fixture.invalid','fixture',{
  global:{fetch:async(url,options)=>{
    calls.push({url:new URL(url),method:options.method,body:options.body});
    if(String(url).includes('/rpc/'))return Response.json({server_now:new Date().toISOString()});
    if(options.method==='HEAD') return new Response(null,{headers:{'content-range':'0-0/1'}});
    return Response.json(records);
  }},
});
globalThis.mockStatsDb=db;
const hooks=registerHooks({resolve(name,ctx,next){
  if(name==='cloudflare:workers')return {url:'data:text/javascript,export const env={}',shortCircuit:true};
  if(name.endsWith('/telegram-auth')||name.endsWith('/week-session'))return next(name+'.js',ctx);
  if(name.endsWith('/supabase-admin'))return {url:'data:text/javascript,export const supabaseAdmin=globalThis.mockStatsDb',shortCircuit:true};
  if(name==='next/server')return {url:'data:text/javascript,export const NextResponse=Response',shortCircuit:true};
  return next(name,ctx);
}});
const {GET}=await import('../app/api/stats/route.js');
const {POST}=await import('../app/api/bootstrap/route.js');
hooks.deregister();
delete globalThis.mockStatsDb;
const search=username=>GET({nextUrl:{searchParams:new URLSearchParams({username})}});
test('escaped full username, no private identity, no first-row fallback',async()=>{
  const row={telegram_id:'9999999999',username:'Fake_123',balance:1};
  records=[row];
  for(const query of ['Fake_123',' @FAKE_123 ','fake_123']){
    calls=[];
    const reply=await search(query);
    assert.equal(reply.status,200);
    const params=calls[0].url.searchParams;
    assert.equal(params.get('username').toLowerCase(),'ilike.fake\\_123');
    assert.equal(params.get('limit'),'2');
    assert.doesNotMatch(await reply.text(),/9999999999/);
  }
  for(records of [[],[row,row],[{...row,username:'Fakex123'}]]){
    calls=[];
    assert.equal((await search('Fake_123')).status,404);
    assert.equal(calls.length,1);
  }
  for(const invalid of ['','@','Fake%123','Fake 123','*fake*'])assert.equal((await search(invalid)).status,400);
});
test('fresh signed profile only, scoped compare-and-set, stale and missing fields skipped',async()=>{
  const now=Math.floor(Date.now()/1000);
  const telegram={user:{id:123,username:'New_Name'},authDate:now};
  for(const previous of [null,'Old_Name']){
    calls=[];records=[{username:'New_Name'}];
    assert.equal(await refreshStatsUsername(db,telegram,previous),'New_Name');
    assert.equal(calls.length,1);
    const {method,url,body}=calls[0];
    assert.equal(method,'PATCH');
    assert.deepEqual(JSON.parse(body),{username:'New_Name'});
    assert.equal(url.searchParams.get('telegram_id'),'eq.123');
    assert.equal(url.searchParams.get('username'),previous?'eq.Old_Name':'is.null');
  }
  calls=[];
  for(const profile of [telegram,{...telegram,authDate:now-500},{...telegram,user:{id:123}},{...telegram,user:{id:123,username:'@spoof'}}]){
    await refreshStatsUsername(db,profile,profile===telegram?'New_Name':null);
  }
  assert.equal(calls.length,0);
  records=[];
  assert.equal(await refreshStatsUsername(db,telegram,'Old_Name'),'Old_Name');
});

test('bootstrap uses only the authenticated Telegram identity, never unsigned body fields',async t=>{
  const previous=process.env.BOT_TOKEN;
  process.env.BOT_TOKEN='offline-fixture';
  t.after(()=>{if(previous===undefined)delete process.env.BOT_TOKEN;else process.env.BOT_TOKEN=previous;});
  const fields=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:123,username:'Fixture_123'})});
  const key=createHmac('sha256','WebAppData').update(process.env.BOT_TOKEN).digest();
  fields.set('hash',createHmac('sha256',key).update([...fields].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
  const boot=()=>POST({json:async()=>({initData:fields.toString(),username:'Other',telegram_id:'888'})});
  calls=[];records=[{telegram_id:'123',country:'DZ',username:null}];
  assert.equal((await boot()).status,200);
  const writes=calls.filter(c=>c.method==='PATCH');
  assert.equal(writes.length,1);
  assert.equal(writes[0].url.searchParams.get('telegram_id'),'eq.123');
  assert.deepEqual(JSON.parse(writes[0].body),{username:'Fixture_123'});
  calls=[];
  fields.set('user',JSON.stringify({id:888,username:'Other'}));
  assert.equal((await boot()).status,401);
  assert.equal(calls.length,0);
});
