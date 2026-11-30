APEX NETWORK (APXN) — DECEMBER 2026 BADGE UPDATE

GITHUB BRANCH: cloudflare-migration
NEW FILE PATH: app/api/apxn-december-badge/route.js

INSTALLATION (ONLY ONE NEW CODE FILE; NEVER MODIFY app/page.js)
1. Create a NEW FILE in GitHub: app/api/apxn-december-badge/route.js
2. Copy ONLY the JavaScript source after the line === BEGIN ROUTE.JS ===
3. Open the EXISTING GitHub file app/template.js and ADD ONE LINE after {children} inside its final return fragment:

<APXNBadgeDecemberLoader />

4. In the same app/template.js file, ADD the following loader function ABOVE its export default function APXNHomeScreenTemplate({ children }) line:

function APXNBadgeDecemberLoader() {
  useEffect(() => {
    const script = document.createElement('script');
    script.src = '/api/apxn-december-badge';
    script.async = true;
    document.body.appendChild(script);
    return () => { script.remove(); };
  }, []);
  return null;
}

NOTE: app/template.js ALREADY IMPORTS useEffect, so no import needed.
NO CHANGE to app/page.js. No additional component file.
This route handles POST (Telegram user status + stock) and GET (UI script) in one new file.
The Supabase migration was applied and independently verified in the connected project.

IMPORTANT: The existing React mining number/total UI does not yet include the green badge bonus in its original React counter. The green +0.005 badge rate is shown separately. Backend pays the bonus on mining settlement; actual new balance may be visible after the next fresh server read.

IMPORTANT: Telegram Stars BUY button remains DISABLED. Payment fulfillment is not installed; do NOT enable or claim payments are live.

=== BEGIN ROUTE.JS ===
// FILE: app/api/apxn-december-badge/route.js
// Read-only authenticated API. Never accepts purchases/payments here.
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabase-admin';
import { validateTelegramInitData } from '../../../lib/telegram-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const START = Date.parse('2026-12-01T00:00:00Z');
const DAY = 86400000;
const safeDate = (v) => { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : 0; };
function dayEnd(v) {
  const s = String(v || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? safeDate(s + 'T23:59:59.999Z') : 0;
}
const respond = (o, status = 200) => NextResponse.json(o, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request) {
  try {
    const body = await request.json();
    if (typeof body?.initData !== 'string' || !body.initData || body.initData.length > 8192)
      return respond({ error: 'Open APXN inside Telegram.' }, 401);
    const tid = String(validateTelegramInitData(body.initData).user.id);
    const [user, badge, article, staking, inventory] = await Promise.all([
      supabaseAdmin.from('users').select('last_claim,last_ad_reward_at,last_telegram_task_at,last_twitter_task_at,last_telegram_task,last_twitter_task,last_checkin_date,youtube_video_last_claim_date,article_last_claim_date').eq('telegram_id',tid).maybeSingle(),
      supabaseAdmin.from('user_badges').select('awarded_at').eq('telegram_id',tid).eq('badge_code','EARLY_MINER').order('awarded_at',{ascending:false}).limit(1),
      supabaseAdmin.from('website_task_claims').select('claimed_at').eq('telegram_id',tid).order('claimed_at',{ascending:false}).limit(1),
      supabaseAdmin.from('apxn_staking_events').select('created_at').eq('telegram_id',tid).order('created_at',{ascending:false}).limit(1),
      supabaseAdmin.from('apxn_badge_market_stock').select('*',{head:true,count:'exact'}).is('sold_at',null),
    ]);
    if ([user,badge,article,staking,inventory].some(x=>x.error)) return respond({ error:'Badge status unavailable' },503);
    if (!user.data) return respond({ error:'Account not found' },404);
    const u = user.data;
    const hasBadge = !!badge.data?.length;
    const recent = [u.last_claim,u.last_ad_reward_at,u.last_telegram_task_at,u.last_twitter_task_at,u.last_checkin_date,article.data?.[0]?.claimed_at,staking.data?.[0]?.created_at].map(safeDate);
    recent.push(...[u.last_telegram_task,u.last_twitter_task,u.youtube_video_last_claim_date,u.article_last_claim_date].map(dayEnd));
    const last = Math.max(START,...recent.filter(Number.isFinite));
    const heldSince = safeDate(badge.data?.[0]?.awarded_at);
    const timeFrom = Math.max(last,heldSince);
    const now=Date.now(); const remaining=Math.max(0,timeFrom + 14*DAY-now);
    const stage = !hasBadge?'no-badge':now<START?'upcoming':remaining<=0?'expired':remaining<=2*DAY?'danger':now-timeFrom>=7*DAY?'warning':'safe';
    return respond({success:true,hasBadge,stage,monitoringStartsAt:new Date(START).toISOString(),lastQualifiedActivityAt:Math.max(...recent)>0?new Date(Math.max(...recent)).toISOString():null,deadline:hasBadge?new Date(timeFrom+14*DAY).toISOString():null,market:{available:inventory.count||0,priceStars:300,checkoutReady:false},personalBadgeBonus:hasBadge&&now>=START&&remaining>0?0.005:0});
  } catch (e) {
    const msg=String(e?.message || '');
    const auth = /telegram|auth|BOT_TOKEN|init data/i.test(msg);
    return respond({error:auth?'Invalid Telegram authentication':'Unable to load badge status'},auth?401:503);
  }
}


export async function GET() {
  const javascript = "// APXN Badge December UI — loaded ONLY inside the existing Mini App template.\n(function () {\n  'use strict';\n  if (window.__apxnBadgeDecemberMounted) return;\n  window.__apxnBadgeDecemberMounted = true;\n  const IMG = 'https://apxn.network/apxn-early-access-badge.png';\n  const endpoint = '/api/apxn-december-badge';\n  const state = { payload: null, error: '', view: '', lastCheck: 0 };\n  const benefits = [\n    'Automatic KYC Loyalty & Commitment activation — no ID documents',\n    '+20,000 Verified APXN Points (one-time, subject to eligibility)',\n    'Up to 200 APXN airdrop eligibility (100 + 100, program rules apply)',\n    '50% Verified Points balance unlock eligibility',\n    'Pre-listing final balance withdrawal eligibility',\n    '+0.005 APXN Points/sec personal speed, ADDED to base speed',\n    'Up to 60% APXN pre-listing withdrawal privilege for Levels 1–5 (rules apply)'\n  ];\n  function mk(tag, css, text) {\n    const el = document.createElement(tag);\n    if (css) el.style.cssText = css;\n    if (text !== undefined) el.textContent = text;\n    return el;\n  }\n  const stageColor = () => ({warning:'#eab308',danger:'#fb7185',expired:'#fb7185'})[state.payload?.stage] || '#22c55e';\n  const stageTitle = () => ({safe:'🟢 BADGE SAFE',warning:'🟡 BADGE WARNING',danger:'🔴 FINAL 48 HOURS',expired:'🔴 INACTIVITY LIMIT REACHED',upcoming:'🟢 MONITORING STARTS DECEMBER 1','no-badge':'NO GREEN BADGE'})[state.payload?.stage] || 'CHECKING BADGE';\n  const left = iso => { const ms = Math.max(0, Date.parse(iso || '') - Date.now()); if (!Number.isFinite(ms)) return '—'; return Math.floor(ms/86400000)+'d '+Math.floor(ms%86400000/3600000)+'h '+Math.floor(ms%3600000/60000)+'m'; };\n  async function refresh() {\n    const initData = window.Telegram?.WebApp?.initData;\n    if (!initData) return;\n    try {\n      const r = await fetch(endpoint, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData}),cache:'no-store'});\n      const j=await r.json();\n      if (!r.ok) throw new Error(j.error || 'Unable to read badge status');\n      state.payload=j;state.error='';state.lastCheck=Date.now();\n    } catch (err) { state.error=String(err?.message || 'Status unavailable'); }\n    renderIcons();\n    if (state.view) showModal(state.view);\n  }\n  function badgeStyle() {const color=stageColor();return 'width:45px;height:45px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:linear-gradient(145deg,#152149,#130e2a);border:2px solid '+color+';box-shadow:0 0 18px '+color+'88;cursor:pointer;padding:3px;';}\n  function makeIcon(kind) {\n    const id='apxn-december-'+kind;\n    let btn=document.getElementById(id);\n    if (!btn) {\n      btn=mk('button');btn.id=id;btn.type='button';btn.addEventListener('click', () => showModal(kind));\n    }\n    btn.style.cssText=badgeStyle();\n    btn.setAttribute('aria-label',kind==='market'?'Recovered Badge Market':'Green Badge Status');\n    if(kind==='badge') {\n      if(!btn.firstChild){const img=mk('img','width:36px;height:36px;object-fit:contain');img.src=IMG;img.alt='EARLY ACCESS';btn.append(img);}\n      btn.firstChild.style.filter=state.payload?.stage==='warning'?'sepia(1) saturate(4) hue-rotate(345deg)':(['danger','expired'].includes(state.payload?.stage)?'sepia(1) saturate(4) hue-rotate(300deg)':'drop-shadow(0 0 8px #22c55e)');\n    } else {\n      btn.style.borderColor='#facc15';btn.style.boxShadow='0 0 16px #facc1588';btn.style.fontSize='25px';\n      if(btn.textContent!=='📦') btn.textContent='📦';\n    }\n    return btn;\n  }\n  function renderIcons(){\n    // Status icon: next to APXN Profile. No app/page.js changes.\n    const profile=[...document.querySelectorAll('button')].find(b=>(b.textContent||'').includes('APXN Profile'));\n    if(profile?.parentElement && !profile.closest('[data-apxn-dec-modal]')) {\n      let host=document.getElementById('apxn-december-badge-host');\n      if(!host) {host=mk('span','display:inline-flex;align-items:center;margin-left:4px;flex-shrink:0');host.id='apxn-december-badge-host';profile.parentElement.append(host);}\n      const icon=makeIcon('badge');if(icon.parentElement!==host) host.append(icon);\n    }\n    // Auction box icon: left of the APXN coin at the marked green circle.\n    const coin=document.querySelector('img[alt=\"Apex Coin\"]');\n    const ring=coin?.closest('div.w-56');\n    if(ring?.parentElement) {\n      let host=document.getElementById('apxn-december-market-host');\n      if(!host) {host=mk('div','position:absolute;left:8px;top:9%;z-index:30');host.id='apxn-december-market-host';ring.parentElement.append(host);}\n      const icon=makeIcon('market');if(icon.parentElement!==host) host.append(icon);\n    }\n    // Separate speed badge; never overwrite the authoritative referral/x3 display.\n    const speedLabel=[...document.querySelectorAll('span')].find(x=>x.textContent?.trim()==='TOTAL MINING SPEED');\n    if(speedLabel?.parentElement){\n      let speed=document.getElementById('apxn-december-speed-note');\n      if(!speed){speed=mk('small','display:block;font-size:10px;font-weight:800;color:#4ade80;margin-top:3px');speed.id='apxn-december-speed-note';speedLabel.parentElement.append(speed);}\n      const extra=state.payload?.personalBadgeBonus===0.005;\n      const value=extra?'🟢 Green Badge +0.005 APXN/sec (additional)':'';if(speed.textContent!==value)speed.textContent=value;\n    }\n  }\n  function showModal(kind){\n    state.view=kind;\n    let veil=document.getElementById('apxn-december-modal');\n    if(veil) veil.remove();\n    veil=mk('div','position:fixed;inset:0;z-index:2147483600;background:rgba(0,0,0,.83);display:flex;align-items:center;justify-content:center;padding:16px');\n    veil.id='apxn-december-modal';veil.dataset.apxnDecModal='true';\n    veil.addEventListener('click',e=>{if(e.target===veil)close()});\n    const box=mk('section','background:linear-gradient(145deg,#14203c,#080d22);border:1px solid #334766;border-radius:20px;max-width:420px;width:100%;padding:18px;color:white;font-family:Arial,sans-serif;max-height:85vh;overflow:auto;box-shadow:0 15px 60px #000');\n    box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');\n    const exit=mk('button','background:transparent;color:white;border:0;font-size:25px;float:right;cursor:pointer','×');exit.addEventListener('click',close);box.append(exit);\n    const p=state.payload;\n    const badge=mk('img','width:95px;height:95px;object-fit:contain;display:block;margin:8px auto 12px');badge.src=IMG;badge.alt='APXN Green Badge';box.append(badge);\n    if(kind==='badge') {\n      box.append(mk('h2','text-align:center;font-size:19px;color:'+stageColor(),stageTitle()));\n      box.append(mk('p','text-align:center;font-weight:700;color:#facc15',p?.hasBadge&&p.deadline?'Time remaining: '+left(p.deadline):'Monitoring starts December 1, 2026'));\n      box.append(mk('p','font-size:13px;color:#d4e0fa','Last eligible activity: '+(p?.lastQualifiedActivityAt?new Date(p.lastQualifiedActivityAt).toLocaleString():'Not recorded')));\n      box.append(mk('p','font-size:13px;color:#cbd5e1','Mining or eligible daily tasks count as activity. Reclaim after 14 days inactivity, no earlier than December 15, 2026.'));\n      box.append(mk('p','font-weight:700;color:#4ade80','Personal bonus: '+(p?.personalBadgeBonus?'+0.005 APXN/sec ACTIVE':'Not active')));\n      box.append(mk('p','font-size:12px;color:#a5b5d8','Referrals use the original 0.00025 base. x3, APXN name, APXN photo and paid boosts remain unchanged.'));\n    } else {\n      box.append(mk('h2','font-size:21px;text-align:center','🏆 APXN Recovered Badge Market'));\n      box.append(mk('p','font-size:15px;text-align:center','Available recovered badges: '+(p?.market?.available??'—')));\n      box.append(mk('p','text-align:center;font-size:28px;font-weight:900;color:#facc15','⭐ 300 Telegram Stars'));\n      box.append(mk('h3','font-size:17px;color:#4ade80','Exclusive badge benefits'));\n      const ul=mk('ul','font-size:13px;line-height:1.8;color:#d9e6ff;padding-left:20px');benefits.forEach(x=>ul.append(mk('li','',x)));box.append(ul);\n      box.append(mk('p','font-size:12px;color:#facc15','Keep mining or completing eligible tasks to maintain the badge.'));\n      const buy=mk('button','width:100%;padding:14px;border:0;border-radius:12px;background:#29334c;color:#a9b5cc;font-weight:800;','BUY BADGE · 300 ⭐ — COMING SOON');buy.disabled=true;box.append(buy);\n      box.append(mk('p','font-size:12px;color:#adc1e5','Purchase disabled until Telegram Stars payment confirmation and secure badge fulfillment are connected.'));\n    }\n    if(state.error)box.append(mk('p','font-size:12px;color:#fb7185',state.error));\n    veil.append(box);document.body.append(veil);\n    function close(){veil.remove();state.view='';}\n  }\n  let queued=false;\n  const observer=new MutationObserver(()=>{\n    if(queued)return;queued=true;\n    requestAnimationFrame(()=>{queued=false;renderIcons();});\n  });\n  observer.observe(document.body,{subtree:true,childList:true});\n  renderIcons();refresh();\n  setInterval(refresh,90000);\n  setInterval(()=>{if(state.view)showModal(state.view)},60000);\n})();\n";
  return new Response(javascript,{headers:{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}
