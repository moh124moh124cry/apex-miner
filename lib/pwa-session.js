import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { validateTelegramInitData } from './telegram-auth.js';

// This marker is deliberately public. The HttpOnly cookie (not the marker)
// authenticates browser requests. Existing Mini App HMAC validation is unchanged.
export const PWA_MARKER = 'apxn-web-session-v1';
export const SESSION_COOKIE = '__Host-apxn_pwa';
export const FLOW_COOKIE = '__Host-apxn_pwa_flow';
export const SESSION_TTL = 12 * 60 * 60;
export const FLOW_TTL = 10 * 60;
export function pwaConfig(env = process.env) {
  if (env.APXN_PWA_ENABLED !== 'true') return null;
  try {
    const origin = new URL(env.APXN_PWA_ORIGIN);
    if (origin.protocol !== 'https:' || origin.origin !== env.APXN_PWA_ORIGIN ||
        !env.APXN_PWA_SESSION_KEY || env.APXN_PWA_SESSION_KEY.length < 43 ||
        !env.APXN_PWA_TELEGRAM_CLIENT_ID || !env.APXN_PWA_TELEGRAM_CLIENT_SECRET) return null;
    return {origin:origin.origin, secret:env.APXN_PWA_SESSION_KEY,
      clientId:String(env.APXN_PWA_TELEGRAM_CLIENT_ID), clientSecret:env.APXN_PWA_TELEGRAM_CLIENT_SECRET};
  } catch { return null; }
}
export function randomValue(bytes = 32) { return randomBytes(bytes).toString('base64url'); }
export function safeEqual(a, b) {
  if(typeof a !== 'string' || typeof b !== 'string') return false;
  const x=Buffer.from(a), y=Buffer.from(b);
  return x.length===y.length && timingSafeEqual(x,y);
}
function mac(config, purpose, encoded) {
  return createHmac('sha256', config.secret).update('apxn-pwa-v1:'+purpose+':'+encoded).digest('base64url');
}
export function issue(config, purpose, data, ttl, now=Math.floor(Date.now()/1000)) {
  const encoded=Buffer.from(JSON.stringify({ ...data, purpose, aud:config.origin, iat:now, exp:now+ttl })).toString('base64url');
  return encoded+'.'+mac(config,purpose,encoded);
}
export function verify(config,purpose,token,ttl,now=Math.floor(Date.now()/1000)) {
  if(typeof token!=='string'||token.length>4096) throw new Error('Invalid browser session');
  const parts=token.split('.');
  if(parts.length!==2||!safeEqual(parts[1],mac(config,purpose,parts[0]))) throw new Error('Invalid browser session');
  const data=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
  if(data.purpose!==purpose||data.aud!==config.origin||!Number.isInteger(data.iat)||!Number.isInteger(data.exp)||
     data.iat>now+60||data.exp<=now||data.exp-data.iat!==ttl) throw new Error('Expired browser session');
  return data;
}
export function readCookie(request,name) {
  const matches=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));
  return matches.length===1 ? matches[0].slice(name.length+1) : '';
}
export function cookie(name,value,maxAge) {
  return name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+maxAge;
}
export function validOrigin(request,config,requireHeader=false) {
  if(!config || new URL(request.url).origin!==config.origin) return false;
  if(requireHeader && (request.headers.get('origin')!==config.origin ||
      (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site')!=='same-origin'))) return false;
  return true;
}
export function getPwaSession(request,config=pwaConfig()) {
  if(!validOrigin(request,config)) throw new Error('Web login unavailable');
  const data=verify(config,'session',readCookie(request,SESSION_COOKIE),SESSION_TTL);
  if(!/^[1-9][0-9]{0,15}$/.test(String(data.id))||!Number.isSafeInteger(Number(data.id))) throw new Error('Invalid Telegram identity');
  return {user:{id:Number(data.id),first_name:String(data.name||'').slice(0,128),username:String(data.username||'').slice(0,64)},
    authDate:data.iat,queryId:null,startParam:null,source:'pwa'};
}
export function validateAPXNRequest(request,initData) {
  if(initData!==PWA_MARKER) return validateTelegramInitData(initData);
  const config=pwaConfig();
  if(request.method!=='POST'||!validOrigin(request,config,true)) throw new Error('Invalid browser authentication');
  return getPwaSession(request,config);
}
