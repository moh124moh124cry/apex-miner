import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const read = name => readFileSync(new URL('../'+name, import.meta.url), 'utf8');
const sql = read('supabase/kyc-preview/production-invitations-badge.sql');
const doc = read('docs/kyc-release.md');
const target = Date.parse(doc.match(/opens_at = timestamptz '([^']+)'/)[1]);
const day = 86400000;

// Pure model of the reviewed SQL and admission gates. No SQL is executed.
function arm(row, revision, now) {
  if (!row.singleton || row.revision !== revision || row.enabled !== false ||
      row.payments !== false || row.opens !== target || now < target-day || now >= target) return row;
  return {...row, revision: row.revision+1, enabled:true, payments:true};
}
const closed = {singleton:true,revision:7,enabled:false,payments:false,opens:target};
const admits = (row, now) => row.enabled && row.payments && now >= row.opens;
test('fixed Algeria instant and both gates before, at and after launch', () => {
  assert.equal(target, Date.parse('2027-01-01T00:00:00+01:00'));
  assert.equal(target, Date.parse(read('app/components/LaunchCountdown.jsx').match(/Date.parse\('([^']+)'/)[1]));
  assert.match(sql,/enabled and payments_enabled and now\(\)>=opens_at/);
  assert.match(doc,/xmin::text = '<APPROVED_REVISION>'/);
  assert.match(doc,/clock_timestamp\(\) < opens_at/);
  const ready=arm(closed,7,target-day);
  for(const t of [target-1,target,target+1]) {
    assert.equal(admits(ready,t), t>=target);
    assert.equal(admits(closed,t),false);
    assert.equal(admits({...ready,payments:false},t),false);
    assert.equal(admits({...ready,enabled:false},t),false);
  }
});
test('missed window, replay, override and emergency stop remain closed',()=>{
  for (const t of [target-day-1,target,target+1]) assert.equal(arm(closed,7,t),closed);
  const ready=arm(closed,7,target-10);
  for(const row of [ready,{...closed,revision:9},{...closed,opens:target+day},
    {...closed,opens:target-day},{...closed,enabled:true},{...closed,payments:true},
    {...ready,payments:false,revision:9},{...closed,singleton:false}]) {
    assert.equal(arm(row,7,target-1),row);
  }
});
test('one 150-slot batch per 72h, seven days from acceptance',()=>{
  assert.match(sql,/v_batch:=floor.*259200/);
  assert.match(sql,/v_batch::text\) limit 150\b/);
  assert.match(sql,/accepted_at=v_now,expires_at=v_now\+interval '7 days'/);
  assert.match(sql,/not exists\(select 1 from public.apxn_kyc_invitation_batches where batch_no=v_batch\)/);
  const batch=t=>Math.floor((t-target)/(3*day));
  assert.deepEqual([target,target+3*day-1,target+3*day].map(batch),[0,0,1]);
});

// Exercise the actual payment adapters. Replace only their I/O dependencies.
let rpc;
const hooks=registerHooks({
  resolve(name,ctx,next) {
    if(name==='./supabase-admin') return {url:'data:text/javascript,export const supabaseAdmin=globalThis.mockStarsDb',shortCircuit:true};
    if(name.endsWith('/lib/kyc-stars')) return next(name+'.js',ctx);
    if(name.endsWith('/lib/telegram-auth')) return {url:'data:text/javascript,export const validateTelegramInitData=()=>({user:{id:123}})',shortCircuit:true};
    if(name==='next/server') return {url:'data:text/javascript,export const NextResponse=Response',shortCircuit:true};
    return next(name,ctx);
  }
});
globalThis.mockStarsDb={rpc:(name,args)=>({abortSignal:async()=>({data:await rpc(args.p_action||name.slice(11),args)})})};
const {handleKycStarsPayment:kyc}=await import('../lib/kyc-stars.js');
const {handleBadgePayment:badge}=await import('../lib/badge-stars.js');
const {POST}=await import('../app/api/stars/kyc/invoice/route.js');
hooks.deregister();
delete globalThis.mockStarsDb;
const payload=(kind,id)=>({currency:'XTR',total_amount:kind==='badge'?300:20,invoice_payload:'apxn'+kind+':'+id+':'+'a'.repeat(32)});
const checkout=(kind,id=123)=>({pre_checkout_query:{id:'test-'+id,from:{id},...payload(kind,id)}});
const receipt=(kind,id=123)=>({message:{from:{id},successful_payment:{...payload(kind,id),telegram_payment_charge_id:'local-'+id}}});
const unavailable={callApi:async()=>{throw Error('unexpected outbound action')}};
test('a stale displayed quote cannot open a higher priced invoice',async()=>{
  rpc=async op=>{assert.equal(op,'issue');return {outcome:'issued',amount:40}};
  const req={json:async()=>({initData:'local',stage:8,quotedStars:10})};
  assert.equal((await POST(req)).status,409);
});
for(const [kind,handle] of Object.entries({badge,kyc})){
  test(kind+' precheckout accepts only a matching owner, XTR and reserved order',async()=>{
    for(const [changes,allowed] of [[{},true],[{currency:'USD'},false],[{from:{id:321}},false],[{id:''},false],[{total_amount:11},false]]){
      let result;
      rpc=async(op,a)=>{
        assert.equal(op,'reserve');
        return kind==='badge'?a.p_price===300:{outcome:a.p_amount===20?'reserved':'unavailable'};
      };
      const q=checkout(kind);Object.assign(q.pre_checkout_query,changes);
      await handle(q,{callApi:async(name,args)=>{assert.equal(name,'answerPreCheckoutQuery');result=args.ok}});
      assert.equal(result,allowed);
    }
  });
  test(kind+' repeated receipt, unknown delivery and invalid charge',async()=>{
    let calls=0;
    rpc=async op=>{assert.equal(op,'paid');calls++;return {outcome:'delivered'}};
    for(let i=0;i<3;i++)assert.equal(await handle(receipt(kind),unavailable),true);
    const bad=receipt(kind);bad.message.successful_payment.telegram_payment_charge_id=' ';
    await assert.rejects(handle(bad,unavailable),/Invalid Stars receipt/);assert.equal(calls,3);
    rpc=async()=>({outcome:'invalid'});
    await assert.rejects(handle(receipt(kind),unavailable),/reconciliation/);
    rpc=async()=>{throw Error('database timeout')};
    await assert.rejects(handle(receipt(kind),unavailable),/database timeout/);
  });
  test(kind+' refund acknowledgement retry never repeats the external refund',async()=>{
    let refunded=false,acks=0,requests=0;
    rpc=async op=>{
      if(op==='paid')return {outcome:refunded?'refunded':'refund_required'};
      assert.equal(op,'refunded');
      if(++acks===1)throw Error('reply lost');
      refunded=true;return kind==='badge'?true:{outcome:'refunded'};
    };
    const tg={callApi:async(name,a)=>{assert.equal(name,'refundStarPayment');assert.equal(a.telegram_payment_charge_id,'local-123');requests++;return true}};
    await handle(receipt(kind),tg);await handle(receipt(kind),tg);
    assert.deepEqual([requests,acks],[1,2]);
  });
  test(kind+' ambiguous refund stays pending, structured already-refunded response recovers',async()=>{
    let acks=0;
    rpc=async op=>{if(op==='paid')return {outcome:'refund_required'};acks++;return kind==='badge'?true:{outcome:'refunded'}};
    for(const result of [false,new Error('payment has already been refunded'),{response:{error_code:500,description:'CHARGE_ALREADY_REFUNDED'}}]){
      await assert.rejects(handle(receipt(kind),{callApi:async()=>{if(result)throw result;return false}}),/not confirmed/);
    }
    assert.equal(acks,0);
    await handle(receipt(kind),{callApi:async()=>{throw {response:{error_code:400,description:'Bad Request: CHARGE_ALREADY_REFUNDED'}}}});
    assert.equal(acks,1);
    rpc=async op=>op==='paid'?{outcome:'refund_required'}:false;
    await assert.rejects(handle(receipt(kind),{callApi:async()=>true}),/recording failed/);
  });
}
test('concurrent last badge: serialized ledger model, real webhook adapters', async()=>{
  let reserved,stock=1,grants=0;
  const replies=[],charges=new Map();
  rpc=async(op,a)=>{
    await new Promise(resolve=>setImmediate(resolve));
    // Synchronous critical section models the single stock lock in the live RPC.
    if(op==='reserve'){
      if(reserved && reserved!==a.p_id)return false;
      reserved=a.p_id;return true;
    }
    if(charges.has(a.p_charge))return charges.get(a.p_charge);
    assert.equal(a.p_id,reserved);assert.equal(stock,1);
    stock--;grants++;charges.set(a.p_charge,{outcome:'delivered'});return charges.get(a.p_charge);
  };
  await Promise.all(Array.from({length:32},(_,i)=>badge(checkout('badge',101+i),{callApi:async(_,a)=>replies.push(a.ok)})));
  assert.equal(replies.filter(Boolean).length,1);
  await Promise.all(Array.from({length:16},()=>badge(receipt('badge',Number(reserved)),unavailable)));
  assert.deepEqual([stock,grants,charges.size],[0,1,1]);
});

test('offline invoice requests use one XTR price and exact payload for each flow',async t=>{
  const previous=process.env.BOT_TOKEN;
  process.env.BOT_TOKEN='offline-only';
  t.after(()=>{if(previous===undefined)delete process.env.BOT_TOKEN;else process.env.BOT_TOKEN=previous});
  const bodies=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://api.telegram.org/botoffline-only/createInvoiceLink');
    assert.equal(options.method,'POST');
    bodies.push(JSON.parse(options.body));
    return Response.json({ok:true,result:'https://t.me/offline'});
  });
  const {createKycInvoice}=await import('../lib/kyc-stars.js');
  const {createBadgeInvoice}=await import('../lib/badge-stars.js');
  await createKycInvoice(payload('kyc',123).invoice_payload,20,6);
  await createBadgeInvoice(payload('badge',123).invoice_payload);
  assert.equal(bodies.length,2);
  for(const [index,kind] of ['kyc','badge'].entries()){
    const body=bodies[index], expected=payload(kind,123);
    assert.equal(body.payload,expected.invoice_payload);
    assert.equal(body.currency,'XTR');
    assert.equal(body.provider_token,'');
    assert.deepEqual(body.prices.map(p=>p.amount),[expected.total_amount]);
  }
});
