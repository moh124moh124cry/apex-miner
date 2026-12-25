import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { supabaseAdmin } from '../../../../lib/supabase-admin';
import { pwaConfig, validOrigin, randomValue, safeEqual, issue, verify, readCookie, cookie, getPwaSession, SESSION_COOKIE, FLOW_COOKIE, SESSION_TTL, FLOW_TTL } from '../../../../lib/pwa-session.js';
export const runtime='nodejs';
export const dynamic='force-dynamic';

const ISSUER='https://oauth.telegram.org';
const PATH='/api/pwa/session';
const headers=()=>new Headers({'Cache-Control':'no-store, private','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
function json(data,status=200) { const h=headers();h.set('Content-Type','application/json');return new Response(JSON.stringify(data),{status,headers:h}); }
function redirect(url,cookies=[]) { const h=headers();h.set('Location',url);for(const c of cookies)h.append('Set-Cookie',c);return new Response(null,{status:303,headers:h}); }
function fail(code) { return redirect('/?pwa_error='+code,[cookie(FLOW_COOKIE,'',0),cookie(SESSION_COOKIE,'',0)]); }
const decode=part=>JSON.parse(Buffer.from(part,'base64url').toString('utf8'));
let cachedKeys=null, keysUntil=0;
async function keys(refresh=false) {
  if(!refresh&&cachedKeys&&Date.now()<keysUntil) return cachedKeys;
  const r=await fetch(ISSUER+'/.well-known/jwks.json',{headers:{Accept:'application/json'}});
  if(!r.ok)throw new Error('Telegram verification unavailable');
  const j=await r.json();
  if(!Array.isArray(j.keys))throw new Error('Invalid signing keys');
  cachedKeys=j.keys;keysUntil=Date.now()+600000;return cachedKeys;
}
async function verifyIdentity(token,config) {
  if(typeof token!=='string'||token.length>16384)throw new Error('Invalid identity');
  const p=token.split('.');if(p.length!==3)throw new Error('Invalid identity');
  const h=decode(p[0]), claims=decode(p[1]);
  if(h.alg!=='RS256'||typeof h.kid!=='string'||!h.kid)throw new Error('Invalid signature algorithm');
  const find=ks=>ks.find(k=>k.kid===h.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
  let key=find(await keys());if(!key)key=find(await keys(true));
  if(!key||!verifySignature('RSA-SHA256',Buffer.from(p[0]+'.'+p[1]),createPublicKey({key,format:'jwk'}),Buffer.from(p[2],'base64url')))throw new Error('Invalid signature');
  const now=Math.floor(Date.now()/1000);
  const aud=Array.isArray(claims.aud)?claims.aud:[claims.aud];
  if(claims.iss!==ISSUER||!aud.includes(config.clientId)||
    (aud.length>1&&claims.azp!==config.clientId)||
    !Number.isInteger(claims.exp)||claims.exp<=now||!Number.isInteger(claims.iat)||claims.iat>now+60||now-claims.iat>FLOW_TTL||
    (typeof claims.nbf==='number'&&claims.nbf>now+30))throw new Error('Invalid token claims');
  // Match Telegram's explicit numeric ID (also used by the existing dashboard), never a username.
  const id=String(claims.id??'');if(!/^[1-9][0-9]{0,15}$/.test(id)||!Number.isSafeInteger(Number(id)))throw new Error('Invalid Telegram account');
  return {id,name:typeof claims.name==='string'?claims.name.slice(0,128):'',username:typeof claims.preferred_username==='string'?claims.preferred_username.slice(0,64):''};
}
export async function GET(request) {
  const config=pwaConfig();
  if(!validOrigin(request,config))return json({enabled:false,authenticated:false});
  const url=new URL(request.url);
  if(url.searchParams.has('error'))return fail('cancelled');
  if(url.searchParams.has('code')) {
    try {
      if(url.searchParams.getAll('code').length!==1||url.searchParams.getAll('state').length!==1)throw new Error('Invalid response');
      const flow=verify(config,'flow',readCookie(request,FLOW_COOKIE),FLOW_TTL);
      if(!safeEqual(url.searchParams.get('state'),flow.state))throw new Error('Invalid state');
      const body=new URLSearchParams({grant_type:'authorization_code',code:url.searchParams.get('code'),redirect_uri:config.origin+PATH,client_id:config.clientId,code_verifier:flow.verifier});
      const r=await fetch(ISSUER+'/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(config.clientId+':'+config.clientSecret).toString('base64'), 'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body});
      if(!r.ok)throw new Error('Login failed');
      const token=await r.json();
      const user=await verifyIdentity(token.id_token,config);
      // Beta only permits already registered accounts. Do not create, credit or alter any user here.
      const {data,error}=await supabaseAdmin.from('users').select('telegram_id').eq('telegram_id',user.id).maybeSingle();
      if(error)throw new Error('Account lookup failed');
      if(!data)return fail('register_in_telegram');
      return redirect('/',[cookie(FLOW_COOKIE,'',0),cookie(SESSION_COOKIE,issue(config,'session',user,SESSION_TTL),SESSION_TTL)]);
    }catch{return fail('login_failed');}
  }
  if(url.searchParams.get('action')==='login'){
    const state=randomValue(),verifier=randomValue(64);
    const authorize=new URL(ISSUER+'/auth');
    const params={client_id:config.clientId,redirect_uri:config.origin+PATH,response_type:'code',scope:'openid profile',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'};
    for(const [k,v] of Object.entries(params))authorize.searchParams.set(k,v);
    return redirect(authorize.toString(),[cookie(FLOW_COOKIE,issue(config,'flow',{state,verifier},FLOW_TTL),FLOW_TTL)]);
  }
  try {getPwaSession(request,config);return json({enabled:true,authenticated:true});}
  catch {return json({enabled:true,authenticated:false});}
}
export async function POST(request) {
  const config=pwaConfig();
  if(!validOrigin(request,config,true))return json({error:'Invalid origin'},403);
  const h=headers();h.append('Set-Cookie',cookie(SESSION_COOKIE,'',0));h.append('Set-Cookie',cookie(FLOW_COOKIE,'',0));h.set('Content-Type','application/json');
  return new Response(JSON.stringify({success:true}),{status:200,headers:h});
}
