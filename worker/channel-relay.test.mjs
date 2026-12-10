import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APXNChannelRelay, handleChannelRelay, isOfficialPost, normalizePost, protectText, restoreText, buildOperations, communityTarget } from './channel-relay.js';

const fixed = 1800000000000;
const post = (id = 9, extra = {}) => ({
  chat: { id: -100001, type: 'channel', username: 'ApexMiner_Official' },
  date: Math.floor(fixed / 1000), message_id: id, ...extra,
});
const req = (body, secret = 'test-secret', path = '/api/webhook') => new Request('https://example.test' + path, {
  method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify(body),
});
test('accepts only recent official channel posts', () => {
  assert(isOfficialPost(post(), fixed));
  assert(!isOfficialPost(post(9, { chat: { ...post().chat, username: 'some_other_channel' } }), fixed));
  assert(!isOfficialPost(post(9, { chat: { ...post().chat, type: 'supergroup' } }), fixed));
  assert(!isOfficialPost(post(9, { date: post().date - 1801 }), fixed));
});
test('intercepts verified new channel updates only; duplicate updates use the same durable key', async () => {
  const keys = [];
  const env = {
    APXN_CHANNEL_RELAY_ON: 'true', TELEGRAM_WEBHOOK_SECRET: 'test-secret', BOT_TOKEN: 'fixture', APXN_TRANSLATE: {},
    APXN_CHANNEL_RELAY: { idFromName: (n) => n, get: (name) => ({ fetch: () => { keys.push(name); return new Response('OK'); } }) },
  };
  assert.equal(await handleChannelRelay(req({channel_post:post()}, 'wrong'), env, fixed), null);
  assert.equal(await handleChannelRelay(req({edited_channel_post:post()}), env, fixed), null);
  assert.equal(await handleChannelRelay(req({message:post()}), env, fixed), null);
  assert.equal(await handleChannelRelay(req({channel_post:post()}, 'test-secret', '/other'), env, fixed), null);
  assert.equal((await handleChannelRelay(req({channel_post:post(8,{new_chat_title:'x'})}), env, fixed)).status, 200);
  await handleChannelRelay(req({channel_post:post(8,{media_group_id:'332'})}), env, fixed);
  await handleChannelRelay(req({channel_post:post(9,{media_group_id:'332'})}), env, fixed);
  assert.deepEqual(keys,['-100001:album:332','-100001:album:332']);
  assert.equal((await handleChannelRelay(req({channel_post:post()}), {...env,BOT_TOKEN:undefined}, fixed)).status,503);
});
test('preserves formatted links, mentions, quantities, HTML literal text and rejects invented URLs', () => {
  const src = '🎄 APXN: 100 points. Read it & learn @Community';
  const start = src.indexOf('Read');
  const p = protectText(src, [{type:'text_link', offset:start,length:7,url:'https://apxn.network/?x=1&y=2'}]);
  const restored = restoreText(p.masked.replace('points.', 'poin.'), p.kept);
  assert.match(restored.html,/href="https:\/\/apxn.network\/\?x=1&amp;y=2"/);
  assert.match(restored.html,/100 poin/);
  assert.match(restored.html,/🎄/);
  assert.match(restored.html,/&amp; learn @Community/);
  assert.throws(() => restoreText(p.masked + ' https://example.net',p.kept));
  assert.throws(() => restoreText(p.masked + ' 99',p.kept));
  assert.throws(() => restoreText(p.masked.replace('[[APXNLOCK0]]',''),p.kept));
});
test('sends photo and video as one original album and uses translated captions', () => {
  const items = [normalizePost(post(1,{photo:[{file_id:'low'},{file_id:'high'}],caption:'News'})),normalizePost(post(2,{video:{file_id:'video'},has_protected_content:true}))];
  const result = buildOperations(items,[{plain:'Berita',html:'Berita'},null],-224);
  assert.equal(result.length,1);
  assert.deepEqual(result[0],['sendMediaGroup',{chat_id:-224, protect_content:true,media:[
    {type:'photo', media:'high',caption:'Berita',parse_mode:'HTML'},{type:'video',media:'video'},
  ]}]);
  assert.deepEqual(buildOperations([items[0]],[null],-224),[['sendPhoto',{ chat_id:-224, photo:'high' }]]);
});
test('long translated captions keep media and put full translation in a separate message', () => {
  const item = normalizePost(post(1,{photo:[{file_id:'file'}]}));
  const text = 'berita '.repeat(170);
  const result = buildOperations([item],[{html:text,plain:text}],-224);
  assert.equal(result[0][0],'sendPhoto'); assert(!result[0][1].caption);
  assert.equal(result[1][1].text,text);
});
test('all fixed groups receive one localized album without registration; a failed group alone retries; uncertain sends never repeat', async () => {
  let now = fixed;
  const realTime = Date.now, realFetch = globalThis.fetch;
  Date.now = () => now;
  const storage = () => {
    const values = new Map();
    let alarm;
    return { get: async k => structuredClone(values.get(k)),
      put: async (k,v) => { values.set(k,structuredClone(v)); },
      getAlarm:async()=>alarm, setAlarm:async v=>{alarm=v;}, deleteAll:async()=>values.clear() };
  };
  const scope = () => ({storage:storage(),blockConcurrencyWhile:async fn=>fn()});
  const sends = [], translations = [];
  let retry = true, registryEntries = [{ id:-99, name:'apexnetworkindia', lang:'English' }];
  const env = { APXN_CHANNEL_RELAY_ON:'true',BOT_TOKEN:'fixture',APXN_TRANSLATE:{run:async(_,args)=>{
    const targetLanguage = args.messages[0].content.match(/into (English|Indonesian|Hindi)\./)?.[1];
    const {translation:announcement} = JSON.parse(args.messages[1].content);
    translations.push(targetLanguage);
    return {response:{translation:announcement.replace('Launch', { English:'Launch', Indonesian:'Peluncuran', Hindi:'शुभारंभ' }[targetLanguage])}};
  }}, APXN_CHANNEL_RELAY:{idFromName:n=>n,get:()=>({fetch:(url)=>url.endsWith('/registry/list') ? Response.json(registryEntries) : new Response('ok')})}};
  const http = (body,status=200)=>Response.json(body,{status});
  globalThis.fetch = async (url,options) => {
    const method = url.split('/').at(-1), data = JSON.parse(options.body);
    if (method === 'getChat') return http({ok:true,result:{id:{'@apexnetworkindonesia':-31,'@apexnetworknigeria':-32,'@apexnetworkindia':-33}[data.chat_id],type:'supergroup',username:data.chat_id.slice(1)}});
    sends.push({method, data});
    if (data.chat_id === -32 && retry) { retry = false; return http({ok:false,error_code:429,parameters:{retry_after:10}},429); }
    return http({ok:true,result:[]});
  };
  const enqueue = (job,item) => job.fetch(new Request('https://relay.internal/enqueue',{method:'POST',body:JSON.stringify(item)}));
  try {
    const obj = new APXNChannelRelay(scope(),env);
    const first = normalizePost(post(2,{caption:'Launch APXN 25!',photo:[{file_id:'aa'}],media_group_id:'8'}));
    const second = normalizePost(post(3,{photo:[{file_id:'bb'}],media_group_id:'8'}));
    await enqueue(obj,second); await enqueue(obj,first); await enqueue(obj,first);
    now += 1000; await obj.alarm(); assert.equal(sends.length,0);
    now += 4000; await obj.alarm(); assert.equal(sends.length,3);
    assert.equal(sends[0].data.media[0].media,'aa');
    assert.equal(sends[0].data.media[0].caption,'Peluncuran APXN 25!');
    assert.equal(sends[1].data.media[0].caption,'Launch APXN 25!');
    assert.equal(sends[2].data.media[0].media,'aa');
    assert.equal(sends[2].data.media[0].caption,'शुभारंभ APXN 25!');
    now += 11000; await obj.alarm();
    await enqueue(obj,first); assert.equal(sends.length,4);
    assert.deepEqual(sends.map(s=>s.data.chat_id),[-31,-32,-33,-32]);
    assert.deepEqual(translations,['Indonesian','English','Hindi']);

    registryEntries = [];
    const another = new APXNChannelRelay(scope(),env);
    const f = globalThis.fetch;
    globalThis.fetch = async (url,opts) => {
      if (url.endsWith('/sendPhoto') && JSON.parse(opts.body).chat_id === -31) {
        sends.push({method:'uncertain',data:{chat_id:-31}});
        throw new Error('synthetic network loss after send');
      }
      return f(url,opts);
    };
    await enqueue(another, normalizePost(post(4,{photo:[{file_id:'c'}]})));
    now += 2000; await another.alarm();
    now += 30000; await enqueue(another, normalizePost(post(4,{photo:[{file_id:'c'}]})));
    assert.equal(sends.filter(s=>s.method==='uncertain').length,1);
    assert.equal(sends.filter(s=>s.method==='sendPhoto' && s.data.chat_id===-32).length,1);
    assert.equal(sends.filter(s=>s.method==='sendPhoto' && s.data.chat_id===-33).length,1);
  } finally { Date.now = realTime; globalThis.fetch = realFetch; }
});

test('recognizes supported country groups and excludes global or unknown groups', () => {
  const chat = (username,title='') => ({id:-123,type:'supergroup',username,title});
  assert.deepEqual(communityTarget(chat('ApexNetworkIndia')), {id:-123,name:'apexnetworkindia',lang:'Hindi'});
  assert.equal(communityTarget(chat('ApexNetworkPakistan')).lang,'Urdu');
  assert.equal(communityTarget(chat('ApexNetworkBangladesh')).lang,'Bengali');
  assert.equal(communityTarget(chat('ApexNetworkIndia_ta')).lang,'Tamil');
  assert.equal(communityTarget(chat('ApexNetworkIndia','India [en]')).lang,'English');
  assert.equal(communityTarget(chat('ApexNetworkGlobal')),null);
  assert.equal(communityTarget(chat('ApexNetworkUnknown')),null);
});
test('registered communities persist and can be removed', async () => {
  const store = new Map();
  const ctx = {storage:{get:async k=>store.get(k),put:async(k,v)=>store.set(k,v)},blockConcurrencyWhile:fn=>fn()};
  const obj = new APXNChannelRelay(ctx,{});
  const req = (action,body) => new Request('https://relay.internal/registry/'+action,{method:'POST',body:body?JSON.stringify(body):undefined});
  const india = {id:-123,name:'apexnetworkindia',lang:'Hindi'};
  assert.equal((await obj.fetch(req('upsert',india))).status,200);
  assert.deepEqual(await (await obj.fetch(req('list'))).json(),[india]);
  await obj.fetch(req('remove',{id:-123}));
  assert.deepEqual(await (await obj.fetch(req('list'))).json(),[]);
});
test('registration requires a verified source-channel admin and bot admin membership',async()=>{
  const realFetch=globalThis.fetch, calls=[];
  let authorized=false;
  const group={id:-123,type:'supergroup',username:'ApexNetworkPakistan'};
  const env={APXN_CHANNEL_RELAY_ON:'true',TELEGRAM_WEBHOOK_SECRET:'test-secret',BOT_TOKEN:'fixture',
    APXN_CHANNEL_RELAY:{idFromName:n=>n,get:()=>({fetch:async(url,opts)=>{calls.push([url,JSON.parse(opts.body)]);return new Response('ok');}})}};
  globalThis.fetch=async(url,opts)=>{
    const method=url.split('/').at(-1), data=JSON.parse(opts.body);
    const result=method==='getChat'?(data.chat_id===group.id?group:{id:-100001,type:'channel'}):
      method==='getMe'?{id:99}: {status:data.user_id===99||authorized?'administrator':'member'};
    return Response.json({ok:true,result});
  };
  try {
    const update={my_chat_member:{chat:group,from:{id:55},new_chat_member:{status:'administrator'}}};
    await handleChannelRelay(req(update),env,fixed);
    assert.equal(calls.length,0);
    authorized=true;
    await handleChannelRelay(req(update),env,fixed);
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0][1],{id:-123,name:'apexnetworkpakistan',lang:'Urdu'});
    await handleChannelRelay(req({my_chat_member:{...update.my_chat_member,new_chat_member:{status:'left'}}}),env,fixed);
    assert.match(calls[1][0],/registry\/remove$/);
  } finally {globalThis.fetch=realFetch;}
});
