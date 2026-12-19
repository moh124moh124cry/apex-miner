'use client';
import {getAPXNAuth,canOpenStarsInvoice,openStarsInvoice,isPwaSession} from '../pwa-client';
import { apText, apFormat, useAPXNLanguage } from "../i18n/client";

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

function Robot({className=''}) {
  const locale = useAPXNLanguage();
  return <svg viewBox="0 0 34 34" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16 5v5m0-8v.1M5 18H3m25 0h3" />
    <rect x="5" y="10" width="23" height="19" rx="5.5"/>
    <circle cx="12" cy="18" r="1" fill="currentColor"/><circle cx="21" cy="18" r="1" fill="currentColor"/>
    <path d="M11 23c2.8 2.2 7.3 2.2 10 0M25 5a5.5 5.5 0 1 1 4 8m3-1.5v-3h-3"/>
  </svg>;
}
async function auto7Request(action) {
  const initData=getAPXNAuth();
  if (!initData) throw new Error('Open Apex Network inside Telegram to continue.');
  const res=await fetch('/api/stars/auto7',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({action,initData}),cache:'no-store'});
  const data=await res.json();
  if (!res.ok) throw new Error(data.error||'Auto 7D is temporarily unavailable.');
  return data;
}
const displayDate=(v,locale)=>v?new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(new Date(v)):'—';
export default function Auto7Widget() {
  const locale = useAPXNLanguage();
  const [open,setOpen]=useState(false);
  const [details,setDetails]=useState(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(!open)return;
    let closed=false;
    const refresh=()=>auto7Request('status').then(v=>{if(!closed)setDetails(v)}).catch(e=>{if(!closed)setMessage(e.message)});
    refresh();
    const timer=setInterval(refresh,20000);
    const closeOnEscape=e=>{if(e.key==='Escape')setOpen(false)};
    document.addEventListener('keydown',closeOnEscape);
    return ()=>{closed=true;clearInterval(timer);document.removeEventListener('keydown',closeOnEscape)};
  },[open]);
  async function buy() {
    if (!canOpenStarsInvoice()) return setMessage('Open in the Telegram app to pay with Stars.');
    setBusy(true);setMessage('');
    try {
      const {invoiceLink}=await auto7Request('invoice');
      openStarsInvoice(invoiceLink,async status=>{
        if(status!=='paid' && status!=='pending'){
          setBusy(false);if(status==='failed')setMessage('Payment did not go through.');return;
        }
        setMessage('Waiting for Telegram to confirm your payment…');
        for(let j=0;j<7;j++){
          await new Promise(resolve=>setTimeout(resolve,1000));
          try {const v=await auto7Request('status');setDetails(v);if(v.active){setMessage('');setBusy(false);return;}} catch {}
        }
        setMessage('Payment is being confirmed. Check this screen again shortly. Do not pay again while it is pending.');
        setBusy(false);
      });
    } catch(e) {setMessage(e.message);setBusy(false);}
  }
  return <>
    <button type="button" aria-label="Auto 7D" aria-haspopup="dialog"
      onClick={()=>{setMessage('');setOpen(true)}}
      style={{top:"calc(50% - 1rem)"}}
      className="absolute -left-1 -translate-y-1/2 z-20 box-border h-12 w-12 rounded-full border-2 border-cyan-400 flex flex-col items-center justify-center text-cyan-200 shadow-[0_0_10px_rgba(34,211,238,0.26)] bg-gradient-to-br from-[#164377] via-[#14316a] to-[#292075] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300">
      <Robot className="h-6 w-6"/><span className="text-white whitespace-nowrap text-[8px] font-black leading-none pb-0.5">Auto 7D</span>
    </button>
    {/* Home KYC shortcut: mirror Auto 7D and reuse the existing Boosts navigation. */}
    <button
      type="button"
      data-apxn-kyc-shortcut
      aria-label="KYC — APXN Membership & Loyalty"
      title="KYC — APXN Membership & Loyalty"
      onClick={() => {
        const boostsTab = document.querySelector('button[data-apxn-tab="boosts"]');
        if (!boostsTab) return;
        boostsTab.click();
        // Reset after React has switched tabs, not while Mine is still visible.
        window.requestAnimationFrame(() => {
          if (boostsTab.getAttribute('aria-current') === 'page') {
            window.scrollTo({ top: 0, behavior: 'instant' });
          }
        });
      }}
      style={{top:"calc(50% - 1rem)"}}
      className="absolute -right-1 -translate-y-1/2 z-20 box-border h-12 w-12 rounded-full border-2 border-yellow-400 flex flex-col items-center justify-center gap-px text-yellow-300 shadow-[0_0_14px_rgba(250,204,21,0.55)] bg-gradient-to-br from-[#164377] via-[#14316a] to-[#172554] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300 active:scale-95"
    >
      <svg viewBox="0 0 44 44" className="block h-full w-full shrink-0" aria-hidden="true" style={{overflow:'hidden', WebkitTextSizeAdjust:'none', textSizeAdjust:'none'}}>
        <g transform="translate(14 2) scale(0.6667)" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2 21 6v5c0 5.4-3.4 8.7-9 11-5.6-2.3-9-5.6-9-11V6l9-4Z"/>
          <path d="m8 12 3 3 5-6"/>
        </g>
        <g fill="white" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="6" textAnchor="middle">
          <text x="22" y="23" textLength="33" lengthAdjust="spacingAndGlyphs">KYC — APXN</text>
          <text x="22" y="29.5" textLength="34" lengthAdjust="spacingAndGlyphs">Membership &amp;</text>
          <text x="22" y="36" textLength="20" lengthAdjust="spacingAndGlyphs">Loyalty</text>
        </g>
      </svg>
    </button>
    {open && createPortal(<div className="fixed inset-0 z-[2147483600] flex items-center justify-center bg-slate-950/85 p-4"
       onClick={e=>{if(e.target===e.currentTarget)setOpen(false)}}>
      <section role="dialog" aria-modal="true" aria-labelledby="auto7-title" className="w-full max-w-sm overflow-y-auto rounded-3xl border border-cyan-500/30 bg-slate-900 p-5 text-white shadow-2xl" style={{maxHeight:'min(86vh,48rem)'}}>
        <button type="button" onClick={()=>setOpen(false)} aria-label={apText("Close Auto 7D")} className="float-right rounded-lg px-3 py-1 text-xl text-slate-300" autoFocus>×</button>
        <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full border-2 border-cyan-400 bg-gradient-to-br from-sky-800 to-indigo-900 text-cyan-200"><Robot className="h-8 w-8"/></div>
        <h2 id="auto7-title" className="text-center text-2xl font-black">Auto 7D</h2>
        <p className="mt-1 text-center text-sm text-slate-300">{apText("7 days · One-time payment · No auto-renewal")}</p>
        <div className="mt-4 space-y-3 text-sm text-slate-200">
          <p><strong className="text-cyan-200">{apText("Automatic mining restarts:")}</strong>{" " + apText("collects completed sessions and starts the next one, even when the app is closed. Mining speed stays unchanged.")}</p>
          <p><strong className="text-cyan-200">{apText("Daily Check-In:")}</strong>{" " + apText("checks in once per day, up to 7 days. You receive the normal reward when eligible.")}</p>
          <p><strong className="text-emerald-300">{apText("Green Badge:")}</strong>{" " + apText("completed auto restarts and check-ins count as activity and help you keep your existing badge and its airdrop benefits. All other badge and airdrop eligibility rules still apply.")}</p>
          <p className="text-xs text-slate-400">{apText("Does not grant or restore a badge. Social tasks, Staking, and X3 are unchanged.")}</p>
        </div>
        {details?.active ? <div className="mt-4 rounded-xl border border-emerald-600/30 bg-emerald-950/50 p-3 text-center">
          <strong className="text-emerald-300">{apText("Active")}</strong>
          <p className="text-sm text-slate-200">{apText("Ends:") + " "}{displayDate(details.endsAt,locale)}</p>
          {details.lastActivityAt && <p className="text-xs text-slate-300">{apText("Last auto activity:") + " "}{displayDate(details.lastActivityAt,locale)}</p>}
        </div> : <button type="button" onClick={buy} disabled={busy||!details?.available}
           className="mt-4 w-full rounded-xl bg-cyan-400 px-4 py-3 font-black text-slate-950 disabled:bg-slate-700 disabled:text-slate-300">
          {busy?apText('Please wait…'):!details?apText('Checking availability…'):details.available?apText('Activate for 20 ⭐'):apText('Temporarily unavailable')}
        </button>}
        <p aria-live="polite" className="mt-2 text-sm text-amber-200">{apText(message)}</p>
        <p className="mt-2 text-center text-xs text-slate-400">{apText("Payment support: contact@apxn.network")}</p>
      </section>
    </div>,document.body)}
  </>;
}
