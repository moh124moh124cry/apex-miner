// Browser authentication marker is not a credential. The server verifies the HttpOnly cookie.
export const PWA_MARKER='apxn-web-session-v1';
let browserAuthenticated=false;
const memoryCache=new Map();
export function nativeTelegram(){return typeof window==='undefined'?null:window.Telegram?.WebApp;}
export function getAPXNAuth(){return nativeTelegram()?.initData||(browserAuthenticated?PWA_MARKER:'');}
export function isPwaSession(){return browserAuthenticated&&!nativeTelegram()?.initData;}
export async function checkPwaSession(){
  const r=await fetch('/api/pwa/session',{cache:'no-store',credentials:'same-origin'});
  if(!r.ok)throw new Error('Web login unavailable');
  const data=await r.json();browserAuthenticated=Boolean(data.enabled&&data.authenticated);return data;
}
export function userCacheStorage(){
  if(isPwaSession())return {getItem:k=>memoryCache.get(k)??null,setItem:(k,v)=>memoryCache.set(k,v),removeItem:k=>memoryCache.delete(k)};
  return window.localStorage;
}
export async function logoutPwa(){
  const res=await fetch('/api/pwa/session',{method:'POST',credentials:'same-origin',cache:'no-store'});
  if(!res.ok)throw new Error('Sign out unsuccessful');
  browserAuthenticated=false;memoryCache.clear();window.location.replace('/');
}
export function canOpenStarsInvoice(){return !!(nativeTelegram()?.initData&&typeof nativeTelegram()?.openInvoice==='function')||isPwaSession();}
export function openStarsInvoice(link,callback=()=>{}){
  const tg=nativeTelegram();
  if(tg?.initData&&typeof tg.openInvoice==='function'){tg.openInvoice(link,callback);return;}
  if(!isPwaSession())throw new Error('Please sign in to APXN.');
  const url=new URL(link);
  if(url.origin!=='https://t.me'||!url.pathname.startsWith('/'))throw new Error('Invalid Telegram invoice.');
  // A real click opens Telegram; returning does NOT count as a successful payment.
  if(document.getElementById('apxn-web-invoice'))throw new Error('An invoice is already open.');
  const d=document.createElement('dialog');d.id='apxn-web-invoice';
  d.style.cssText='background:#101a36;color:#fff;border:1px solid #6576c7;border-radius:20px;padding:22px;width:min(360px,90vw);box-shadow:0 20px 80px #0008';
  const h=document.createElement('h2');h.textContent='Telegram Stars';h.style.cssText='font-size:20px;font-weight:800;margin-bottom:12px';
  const p=document.createElement('p');p.textContent='Confirm the invoice in Telegram using the same Telegram account. Return here after payment. APXN only activates a purchase after the bot verifies it.';
  const a=document.createElement('a');a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Open Telegram invoice ↗';a.style.cssText='display:block;background:#365fcb;color:white;padding:12px;border-radius:10px;margin:16px 0;text-align:center;font-weight:bold;text-decoration:none';
  const done=document.createElement('button');done.type='button';done.textContent='Back — check payment';done.style.cssText='display:block;width:100%;padding:10px;background:#1d345c;border-radius:9px';
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.style.cssText='display:block;width:100%;padding:10px;color:#cbd5e1';
  let finished=false;
  const finish=status=>{if(finished)return;finished=true;d.close();d.remove();callback(status);};
  done.onclick=()=>finish('pending');cancel.onclick=()=>finish('cancelled');d.addEventListener('cancel',e=>{e.preventDefault();finish('cancelled');});
  d.append(h,p,a,done,cancel);document.body.append(d);d.showModal();
}
if(typeof window!=='undefined'){
  // Legacy injected badge interface shares the same helpers without mocking Telegram.
  window.apxnGetAuth=getAPXNAuth;
  window.apxnCanOpenStarsInvoice=canOpenStarsInvoice;
  window.apxnOpenStarsInvoice=openStarsInvoice;
}
