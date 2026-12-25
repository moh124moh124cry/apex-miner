import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { pwaConfig,issue,verify,getPwaSession,validateAPXNRequest,PWA_MARKER,SESSION_COOKIE,SESSION_TTL,FLOW_TTL,readCookie,validOrigin } from '../lib/pwa-session.js';
const configEnv={APXN_PWA_ENABLED:'true',APXN_PWA_ORIGIN:'https://app.apxn.network',APXN_PWA_SESSION_KEY:'test-only-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',APXN_PWA_TELEGRAM_CLIENT_ID:'1234',APXN_PWA_TELEGRAM_CLIENT_SECRET:'test-secret'};
const config=pwaConfig(configEnv);
const makeRequest=({origin=config.origin,host=config.origin,token='',fetchSite='same-origin',method='POST'}={})=>new Request(host+'/api/bootstrap',{method,headers:{origin,'sec-fetch-site':fetchSite,cookie:SESSION_COOKIE+'='+token}});
test('configuration fails closed when disabled or incomplete',()=>{
 assert.equal(pwaConfig({}),null);assert.equal(pwaConfig({...configEnv,APXN_PWA_ORIGIN:'http://app.apxn.network'}),null);assert.equal(pwaConfig({...configEnv,APXN_PWA_SESSION_KEY:'short'}),null);
});
test('session purpose, expiry, signature and audience validated',()=>{
 const t=issue(config,'session',{id:'99999'},SESSION_TTL,1000);
 assert.equal(verify(config,'session',t,SESSION_TTL,1001).id,'99999');
 assert.throws(()=>verify(config,'flow',t,FLOW_TTL,1001));
 assert.throws(()=>verify(config,'session',t,SESSION_TTL,1000+SESSION_TTL));
 assert.throws(()=>verify(config,'session',t.slice(0,-1)+(t.endsWith('A')?'B':'A'),SESSION_TTL,1001));
 assert.throws(()=>verify({...config,origin:'https://other.example'},'session',t,SESSION_TTL,1001));
});
test('only signed cookie bound to same origin supplies the existing Telegram ID',()=>{
 const t=issue(config,'session',{id:'987654321',name:'Test'},SESSION_TTL);
 const req=makeRequest({token:t});
 assert.equal(getPwaSession(req,config).user.id,987654321);
 assert.throws(()=>getPwaSession(makeRequest({token:'fake'}),config));
 assert.throws(()=>getPwaSession(makeRequest({host:'https://wrong.example',token:t}),config));
 assert.equal(validOrigin(makeRequest({origin:'https://evil.example',token:t}),config,true),false);
 assert.equal(validOrigin(makeRequest({fetchSite:'cross-site',token:t}),config,true),false);
 assert.equal(readCookie(new Request(config.origin,{headers:{cookie:SESSION_COOKIE+'=one; '+SESSION_COOKIE+'=two'}}),SESSION_COOKIE),'');
});
test('web marker requires full configuration, same-origin POST and valid cookie; cannot forge an ID',()=>{
 const previous={...process.env};
 try{
   Object.assign(process.env,configEnv);
   const t=issue(config,'session',{id:'987654321'},SESSION_TTL);
   assert.equal(validateAPXNRequest(makeRequest({token:t}),PWA_MARKER).user.id,987654321);
   assert.throws(()=>validateAPXNRequest(makeRequest({token:''}),PWA_MARKER));
   assert.throws(()=>validateAPXNRequest(makeRequest({token:t,origin:'https://evil.example'}),PWA_MARKER));
   assert.throws(()=>validateAPXNRequest(makeRequest({token:t,method:'GET'}),PWA_MARKER));
   process.env.APXN_PWA_ENABLED='false';
   assert.throws(()=>validateAPXNRequest(makeRequest({token:t}),PWA_MARKER));
 }finally{for(const k of Object.keys(configEnv)){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}}
});
test('existing Telegram Mini App validation still works without the browser feature',()=>{
 const prior=process.env.BOT_TOKEN;process.env.BOT_TOKEN='test-only-bot-token';
 try{
   const fields=new URLSearchParams({user:JSON.stringify({id:12345,first_name:'Test'}),auth_date:String(Math.floor(Date.now()/1000)),start_param:'23456'});
   const check=[...fields].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');
   const key=createHmac('sha256','WebAppData').update(process.env.BOT_TOKEN).digest();
   fields.set('hash',createHmac('sha256',key).update(check).digest('hex'));
   const result=validateAPXNRequest(makeRequest(),fields.toString());
   assert.equal(result.user.id,12345);assert.equal(result.startParam,'23456');
   fields.set('user',JSON.stringify({id:99999}));assert.throws(()=>validateAPXNRequest(makeRequest(),fields.toString()));
 }finally{if(prior===undefined)delete process.env.BOT_TOKEN;else process.env.BOT_TOKEN=prior;}
});
