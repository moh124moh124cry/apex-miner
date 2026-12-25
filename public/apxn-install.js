// Capture browser install prompt before React hydration; no auto-popup.
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();window.apxnInstallPrompt=event;});
window.addEventListener('appinstalled',()=>{window.apxnInstallPrompt=null;});
window.addEventListener('load',()=>{
  if(window.Telegram?.WebApp?.initData||!('serviceWorker' in navigator))return;
  fetch('/api/pwa/session',{cache:'no-store'}).then(r=>r.json()).then(data=>{
    if(data.enabled)navigator.serviceWorker.register('/apxn-pwa-sw.js',{scope:'/'}).catch(()=>{});
  }).catch(()=>{});
});
