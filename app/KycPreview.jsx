'use client';
import {getAPXNAuth,canOpenStarsInvoice,openStarsInvoice,isPwaSession} from './pwa-client';
import {useEffect,useState} from 'react';
const prices=[5000,10000,15000,20000,10,20,30,40,50,60,70,80];
const names=['Nano Miner','Micro Rig','Mini Core','Eco Miner','Stellar Rig','Nova Core','Pulsar Miner','Nebula Unit','Apex Quantum','Titan Node','Cyber Miner','Genesis Rig'];
export default function KycPreview({onEligibility}){
 const [s,setS]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now());
 async function run(action='status',stage=null){
  setBusy(true);setError('');
  try{const initData=getAPXNAuth();if(!initData)return;
   const res=await fetch('/api/kyc-preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData,action,stage}),cache:'no-store'});
   const data=await res.json();if(!res.ok)throw Error(data.error||'Preview unavailable');setS(data);onEligibility?.(!!data.eligible);
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 useEffect(()=>{run();const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer)},[]);
 if(!s?.eligible)return null;
 const left=Math.max(0,Math.floor((Date.parse(s.expiresAt)-now)/1000)||0),active=!!s.acceptedAt&&left>0&&!s.completedAt,level=Math.floor(s.stages.length/2);
 const fmt=n=>Number(n||0).toLocaleString('en-US',{maximumFractionDigits:2});
 return <section className="mb-6 rounded-xl border border-blue-500 p-4 text-white bg-slate-900">
 <h2 className="font-bold text-blue-300">KYC — APXN Membership &amp; Loyalty</h2>
 <p className="text-xs text-yellow-300">TEST MODE · No real points, Stars or rewards are changed.</p>
 {!s.acceptedAt?<button disabled={busy} onClick={()=>run('accept')} className="mt-3 w-full bg-blue-600 rounded p-3">Accept Invitation</button>:null}
 {active?<><p className="my-3 font-mono text-center">{Math.floor(left/86400)}d {Math.floor(left%86400/3600)}h {Math.floor(left%3600/60)}m {left%60}s</p><p>Test balance: {fmt(s.testBalance)} · Simulated Stars: {s.simulatedStars}</p></>:null}
 {s.acceptedAt&&!active&&!s.completedAt?<p>Invitation expired.</p>:null}
 {s.completedAt?<div className="my-4 text-center text-green-300"><h3 className="font-bold">Congratulations! You have successfully completed KYC Membership &amp; Loyalty.</h3><p>{s.premium?'Premium Partner':'Partner'}</p><p>+20,000 Verified Points</p><p>{s.premium?'50%':'20%'} converted: {fmt(s.convertedPoints)}</p><p>Test verified balance: {fmt(s.verifiedPoints)}</p><p>Test mining balance: {fmt(s.testBalance)}</p></div>:null}
 {[0,1,2].map(l=><div key={l} className="mt-4"><h3 className="font-bold">Level {l+1} · {s.stages.filter(x=>Math.floor((x-1)/4)===l).length}/2</h3><div className="grid grid-cols-2 gap-2">{prices.slice(l*4,l*4+4).map((price,i)=>{const id=l*4+i+1,done=s.stages.includes(id);return <button key={id} disabled={busy||!active||level!==l||done} onClick={()=>run('stage',id)} className="rounded border border-slate-600 bg-slate-800 p-3 disabled:opacity-40"><span className="block">{names[id-1]}</span>{done?'✓ Done':fmt(price)+(l===0?' Points':' Stars (test)')}</button>})}</div></div>)}
 {error?<p role="alert" className="text-red-300">{error}</p>:null}
 </section>
}