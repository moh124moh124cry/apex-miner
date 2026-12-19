// Official Telegram shortcut: no account data or API responses are fetched or cached.
const CACHE='apxn-beta-public-v2';
const PUBLIC=['/','/app.css','/app.js','/manifest.webmanifest','/apxn-icon-192.png'];
self.addEventListener('install',e=>e.waitUntil((async()=>{await (await caches.open(CACHE)).addAll(PUBLIC);await self.skipWaiting();})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith('apxn-beta-public-')&&k!==CACHE).map(k=>caches.delete(k)));await self.clients.claim();})()));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/'))return;
  if(e.request.mode==='navigate'){
    if(u.pathname!=='/'&&u.pathname!=='/install'&&u.pathname!=='/install/')return;
    // Never cache a navigation response. The pre-cached install shell is public-only.
    e.respondWith(fetch(e.request).catch(()=>caches.open(CACHE).then(c=>c.match('/')).then(r=>r||new Response('APXN is offline. Reconnect to continue.',{status:503}))));
  }else if(PUBLIC.includes(u.pathname)){
    e.respondWith(fetch(e.request).catch(()=>caches.open(CACHE).then(c=>c.match(u.pathname)).then(r=>r||new Response('',{status:503}))));
  }
});
