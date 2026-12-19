'use client';
import {useEffect,useState} from 'react';
import {nativeTelegram,logoutPwa} from '../pwa-client';
export default function PwaInstall({gate,installPage=false}){
  const [prompt,setPrompt]=useState(null),[standalone,setStandalone]=useState(false),[message,setMessage]=useState('');
  const [native,setNative]=useState(false),[error,setError]=useState(null);
  useEffect(()=>{
    setNative(Boolean(nativeTelegram()?.initData));setError(new URLSearchParams(window.location.search).get('pwa_error'));
    const installed=()=>{setStandalone(true);setPrompt(null);};
    const before=e=>{e.preventDefault();setPrompt(e);};
    if(window.matchMedia('(display-mode: standalone)').matches||navigator.standalone)installed();
    if(window.apxnInstallPrompt)setPrompt(window.apxnInstallPrompt);
    window.addEventListener('beforeinstallprompt',before);window.addEventListener('appinstalled',installed);
    return()=>{window.removeEventListener('beforeinstallprompt',before);window.removeEventListener('appinstalled',installed);};
  },[]);
  const install=async()=>{
    if(prompt){try{await prompt.prompt();const result=await prompt.userChoice;if(result.outcome==='accepted')setMessage('Follow your phone’s installation confirmation.');}catch{setMessage('Use your browser menu to install APXN.');}setPrompt(null);window.apxnInstallPrompt=null;}
    else setMessage('Android: Chrome menu → Install app. iPhone: Safari → Share → Add to Home Screen.');
  };
  return <main className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-5">
    <section className="w-full max-w-sm text-center rounded-3xl border border-indigo-500/50 bg-slate-900 p-7 shadow-xl">
      <img src="/apxn-icon-192.png" alt="Apex Network" width="92" height="92" className="mx-auto rounded-2xl"/>
      <h1 className="mt-5 text-2xl font-black">APXN Mobile App</h1>
      <p className="mt-3 text-sm leading-relaxed text-slate-300">Install the official web app on your home screen. No APK download or Google Play required.</p>
      <p className="mt-3 text-xs leading-relaxed text-emerald-300">Official APXN website · Encrypted HTTPS connection · No wallet recovery phrase or Telegram password requested by APXN.</p>
      {gate==='disabled'?<p className="mt-4 text-sm text-amber-300">The standalone beta is not open yet. Continue in Telegram.</p>:gate==='error'?<p role="alert" className="mt-4 text-sm text-amber-300">We could not verify your account. Try signing in again.</p>:null}
      {error&&<p role="alert" className="mt-3 text-sm text-amber-300">{error==='register_in_telegram'?'Register with APXN in Telegram first.':error==='cancelled'?'Sign-in cancelled.':'Telegram sign-in failed. Please retry.'}</p>}
      {!native&&gate!=='disabled'&&!standalone&&<button type="button" onClick={install} className="mt-5 w-full rounded-xl bg-indigo-600 p-3 font-bold">Install APXN</button>}
      {standalone&&<p className="mt-5 text-sm text-emerald-300">APXN is installed on your phone.</p>}
      {message&&<p role="status" className="mt-3 text-sm text-cyan-200">{message}</p>}
      {native?<a href="/" className="mt-4 block rounded-xl border border-indigo-400 p-3 font-bold">Open APXN</a>:gate!=='disabled'&&<a href="/api/pwa/session?action=login" className="mt-4 block rounded-xl border border-indigo-400 p-3 font-bold">Sign in with Telegram</a>}
      <a href="https://t.me/ApxMinerBot/app" rel="noopener noreferrer" className="mt-4 block text-sm text-sky-300">Continue in Telegram Mini App ↗</a>
      {installPage&&<a href="/" className="mt-4 block text-sm text-slate-300">Return to APXN</a>}
    </section>
  </main>;
}
