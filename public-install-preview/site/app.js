'use strict';
let deferredPrompt=null;
const mode=window.matchMedia('(display-mode: standalone)');
let standalone=mode.matches||navigator.standalone===true;
const en={intro:'Open your existing Apex Network account in Telegram.',telegram:'Open APXN in Telegram',note:'Mining, points and Stars payments remain in the Telegram app.',install:'Install APXN',how:'Add APXN to your home screen',android:'Android: open the Chrome menu and select Install app.',ios:'iPhone: open Safari’s Share menu and select Add to Home Screen.',safe:'Official APXN domain · HTTPS · No APK required.',done:'Confirm the installation on your phone, then open the APXN icon.',cancel:'You can install later using this button or the browser menu.',fallback:'If the browser does not offer an install prompt, follow the steps below.'};
const ar={intro:'افتح حسابك الحالي في Apex Network على تليغرام.',telegram:'الدخول إلى APXN على تليغرام',note:'التعدين والنقاط والدفع بنجوم تليغرام تبقى داخل تطبيق تليغرام.',install:'تثبيت APXN',how:'أضف APXN إلى شاشة هاتفك الرئيسية',android:'أندرويد: افتح قائمة Chrome واختر تثبيت التطبيق.',ios:'آيفون: افتح قائمة المشاركة في Safari واختر إضافة إلى الشاشة الرئيسية.',safe:'نطاق APXN الرسمي · اتصال HTTPS مشفّر · لا حاجة لملف APK.',done:'أكّد التثبيت على هاتفك، ثم افتح أيقونة APXN.',cancel:'تستطيع التثبيت لاحقًا من هذا الزر أو قائمة المتصفح.',fallback:'إذا لم يظهر إشعار التثبيت، اتبع الخطوات التالية.'};
function getLang(){try{return localStorage.getItem('apxn-beta-lang')||(navigator.language.startsWith('ar')?'ar':'en');}catch{return navigator.language.startsWith('ar')?'ar':'en';}}
let lang=getLang()==='ar'?'ar':'en',statusKey='';
const installArea=document.getElementById('install-area'),btn=document.getElementById('install'),help=document.getElementById('help'),status=document.getElementById('install-status');
function render(){const t=lang==='ar'?ar:en;document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.querySelectorAll('[data-t]').forEach(e=>e.textContent=t[e.dataset.t]);document.getElementById('language').textContent=lang==='ar'?'English':'العربية';installArea.hidden=standalone;status.hidden=!statusKey;if(statusKey)status.textContent=t[statusKey];}
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferredPrompt=event;});
window.addEventListener('appinstalled',()=>{standalone=true;deferredPrompt=null;statusKey='';render();});
if(mode.addEventListener)mode.addEventListener('change',()=>{standalone=mode.matches||navigator.standalone===true;render();});
btn.addEventListener('click',async()=>{if(standalone)return;if(deferredPrompt){try{await deferredPrompt.prompt();const choice=await deferredPrompt.userChoice;statusKey=choice.outcome==='accepted'?'done':'cancel';}catch{statusKey='fallback';help.hidden=false;}finally{deferredPrompt=null;render();}}else{help.hidden=false;statusKey='fallback';render();}});
document.getElementById('language').addEventListener('click',()=>{lang=lang==='en'?'ar':'en';try{localStorage.setItem('apxn-beta-lang',lang);}catch{}render();});
render();
if('serviceWorker' in navigator)navigator.serviceWorker.register('/apxn-pwa-sw.js',{scope:'/'}).catch(()=>{});
