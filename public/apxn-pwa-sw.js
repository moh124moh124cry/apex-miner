// Deliberately never cache user pages, balances, authentication, invoices, or API responses.
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.mode!=='navigate'||url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return;
  event.respondWith(fetch(event.request).catch(()=>new Response('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>APXN offline</title><body style="font:16px system-ui;background:#080e24;color:white;padding:24px"><h1>APXN is offline</h1><p>Reconnect to the internet to securely access your account.</p><a style="color:#9ac5ff" href="/">Try again</a></body>',{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});
