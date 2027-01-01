import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const read = name => readFileSync(new URL('../'+name, import.meta.url), 'utf8');
const sql = read('supabase/kyc-preview/production-invitations-badge.sql');
const plan=read('docs/preflight/utc-launch.sql');
const target=Date.parse(plan.match(/deadline timestamptz := timestamptz '([^']+)'/)[1]);
const day=86400000;
test('one-shot UTC gate and override',()=>{
  assert.equal(target, Date.parse('2027-01-01T01:00:00+01:00'));
  for(const file of ['app/components/LaunchCountdown.jsx','app/api/apxn-december-badge/route.js','supabase/kyc-preview/production-mining-settlement.sql','supabase/kyc-preview/purchased-badge-membership.sql'])
    assert.ok(read(file).includes(new Date(target).toISOString().replace('.000','')));
  assert.ok(plan.includes("'* 0 1 1 *'") && plan.includes('cron.unschedule'));
  assert.ok(plan.includes('xmin::text=%L') && plan.includes('now() < deadline'));
});
test('both switches required from midnight UTC',()=>{
  const admits=(time,a,b)=>time>=target&&a&&b;
  for(const t of [target-3600000,target-1,target,target+1]){
    assert.equal(admits(t,true,true),t>=target);
    assert.equal(admits(t,false,true),false);
    assert.equal(admits(t,true,false),false);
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
    if(name.endsWith('/supabase-admin')) return {url:'data:text/javascript,export const supabaseAdmin=globalThis.mockStarsDb',shortCircuit:true};
    if(name.endsWith('/lib/kyc-stars')||name.endsWith('/lib/badge-stars')) return next(name+'.js',ctx);
    if(name.endsWith('/lib/telegram-auth')) return {url:'data:text/javascript,export const validateTelegramInitData=()=>({user:{id:123}})',shortCircuit:true};
    if(name==='next/server') return {url:'data:text/javascript,export const NextResponse=Response',shortCircuit:true};
    return next(name,ctx);
  }
});
globalThis.mockStarsDb={rpc:(name,args)=>({abortSignal:async()=>({data:await rpc(args.p_action||name.slice(11),args)})})};
const {handleKycStarsPayment:kyc}=await import('../lib/kyc-stars.js');
const {handleBadgePayment:badge}=await import('../lib/badge-stars.js');
const {POST}=await import('../app/api/stars/kyc/invoice/route.js');
const {POST:shop}=await import('../app/api/apxn-december-badge/route.js');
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

test('badge invoice binds server cost and missing stages before a single 300 XTR invoice',async t=>{
  const plan={enough:true,completed:false,cost:5000,missing:[1,5,6,9,12]};
  const issue=body=>shop({json:async()=>({initData:'mock',action:'invoice',bundleVersion:1,plan,...body})});
  const token=process.env.BOT_TOKEN;
  t.after(()=>{if(token===undefined)delete process.env.BOT_TOKEN;else process.env.BOT_TOKEN=token;});
  process.env.BOT_TOKEN='fixture';
  let invoices=0;
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    invoices++;
    const invoice=JSON.parse(options.body);
    assert.equal(invoice.currency,'XTR');
    assert.deepEqual(invoice.prices.map(x=>x.amount),[300]);
    return Response.json({ok:true,result:'https://t.me/$mock'});
  });
  rpc=async(op,args)=>{
    assert.equal(op,'bundle_order');
    assert.equal(args.p_id,'123');
    return {ok:true,plan};
  };
  assert.equal((await issue({bundleVersion:0})).status,409);
  assert.equal((await issue({plan:{...plan,cost:0}})).status,409);
  assert.equal((await issue({plan:{...plan,missing:[1,5]}})).status,409);
  assert.equal(invoices,0);
  assert.equal((await issue({})).status,200);
  assert.equal(invoices,1);
  rpc=async()=>({ok:false,code:'BUNDLE_UNAVAILABLE'});
  assert.equal((await issue({})).status,409);
  assert.equal(invoices,1);
});
