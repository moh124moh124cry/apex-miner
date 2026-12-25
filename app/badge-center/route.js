// APEX NETWORK (APXN) — Badge status, market preview, and purchase benefits
// NEW GITHUB PATH: app/badge-center/route.js
// BRANCH: cloudflare-migration
// This is ONE new route file. Does not modify app/page.js or app/template.js.
// Route URL: /badge-center
// The badge asset is the SAME image referenced in the existing GitHub app/page.js.
// IMPORTANT: Market checkout is intentionally disabled until payment fulfillment,
// atomic auction inventory, and scheduled badge expiry are installed securely.
// This module is read-only; it NEVER removes badges, changes speeds, or charges Stars.
// When payment settlement is wired later, the following perks require atomic server-side fulfillment.
// KYC refers ONLY to APXN membership and loyalty; NO identity documents are required.
// Do not treat the following planned benefits as already credited or activated.

import { NextResponse } from 'next/server';
import { APXN_LANGUAGES, APXN_RTL } from '../i18n/locales.js';
import { supabaseAdmin } from '../../lib/supabase-admin';
import { validateAPXNRequest } from '../../lib/pwa-session.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const START_MS = Date.parse('2026-12-01T00:00:00.000Z');
const EXPIRY_MS = 14 * 86400000;
const WARNING_MS = 7 * 86400000;
const DANGER_MS = 48 * 3600000;
const BADGE_IMAGE = 'https://apxn.network/apxn-early-access-badge.png';

function dateMs(date) {
  const ms = Date.parse(date || '');
  return Number.isFinite(ms) ? ms : 0;
}
function dayEndMs(day) {
  const value = String(day || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 0;
  return dateMs(value + 'T23:59:59.999Z');
}
function json(value, status = 200) {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request) {
  let telegramId;
  try {
    const data = await request.json();
    if (typeof data?.initData !== 'string' || !data.initData || data.initData.length > 8192) {
      throw new Error('Invalid Telegram data');
    }
    telegramId = String(validateAPXNRequest(request, data.initData).user.id);
  } catch {
    return json({ error: 'Please open this page inside the APXN Telegram Mini App.' }, 401);
  }

  try {
    const [userResult, badgeResult, webResult, stakeResult] = await Promise.all([
      supabaseAdmin.from('users')
        .select('last_claim,last_ad_reward_at,last_telegram_task_at,last_twitter_task_at,last_telegram_task,last_twitter_task,last_checkin_date,youtube_video_last_claim_date,article_last_claim_date')
        .eq('telegram_id', telegramId).maybeSingle(),
      supabaseAdmin.from('user_badges')
        .select('awarded_at').eq('telegram_id', telegramId)
        .eq('badge_code', 'EARLY_MINER').limit(1),
      supabaseAdmin.from('website_task_claims')
        .select('claimed_at').eq('telegram_id', telegramId)
        .order('claimed_at', { ascending: false }).limit(1),
      supabaseAdmin.from('apxn_staking_events')
        .select('created_at').eq('telegram_id', telegramId)
        .order('created_at', { ascending: false }).limit(1),
    ]);
    if (userResult.error || badgeResult.error || webResult.error || stakeResult.error) {
      return json({ error: 'Badge status is temporarily unavailable.' }, 503);
    }
    if (!userResult.data) return json({ error: 'APXN account not found.' }, 404);

    const user = userResult.data;
    const hasBadge = (badgeResult.data || []).length > 0;
    const now = Date.now();
    const candidateActivityMs = [
      dateMs(user.last_claim),
      dateMs(user.last_ad_reward_at),
      dateMs(user.last_telegram_task_at),
      dateMs(user.last_twitter_task_at),
      dateMs(user.last_checkin_date),
      dayEndMs(user.last_telegram_task),
      dayEndMs(user.last_twitter_task),
      dayEndMs(user.youtube_video_last_claim_date),
      dayEndMs(user.article_last_claim_date),
      dateMs(webResult.data?.[0]?.claimed_at),
      dateMs(stakeResult.data?.[0]?.created_at),
    ].filter((time) => time > 0 && time <= now);
    const lastActivityMs = Math.max(START_MS, ...candidateActivityMs);
    const deadlineMs = lastActivityMs + EXPIRY_MS;
    const timeLeftMs = Math.max(0, deadlineMs - now);
    const hasStarted = now >= START_MS;
    let stage;
    if (!hasBadge) stage = 'no-badge';
    else if (!hasStarted) stage = 'upcoming';
    else if (timeLeftMs <= 0) stage = 'expired';
    else if (timeLeftMs <= DANGER_MS) stage = 'danger';
    else if (now - lastActivityMs >= WARNING_MS) stage = 'warning';
    else stage = 'safe';

    return json({
      success: true,
      hasBadge,
      stage,
      monitoringStartsAt: new Date(START_MS).toISOString(),
      lastQualifiedActivityAt: candidateActivityMs.length ? new Date(Math.max(...candidateActivityMs)).toISOString() : null,
      inactivityClockFrom: new Date(lastActivityMs).toISOString(),
      deadline: hasBadge ? new Date(deadlineMs).toISOString() : null,
      remainingSeconds: hasBadge ? Math.ceil(timeLeftMs / 1000) : null,
      // Auction functionality is not activated. Never pretend that inventory
      // exists or that a 300 Stars payment has been processed.
      market: { priceStars: 300, available: null, ready: false },
    });
  } catch (error) {
    console.error('Badge center read-only lookup failed', error instanceof Error ? error.message : 'error');
    return json({ error: 'Badge status could not be loaded.' }, 503);
  }
}

export async function GET() {
  const html = `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>APXN Badge Center</title><style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Arial,sans-serif}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at top,#152750,#050817 60%);color:white;min-height:100dvh;padding:24px 16px 60px}
main{max-width:440px;margin:0 auto}.top{text-align:center;padding:10px 0 20px}.brand{font-size:14px;font-weight:800;color:#ffcf41;letter-spacing:1px}
h1{font-size:25px;margin:12px 0 8px}.muted{color:#a5b2cd;font-size:13px;line-height:1.65}
.card{border:1px solid #324269;background:linear-gradient(160deg,#101b38,#080e20);border-radius:23px;padding:20px;margin:15px 0;box-shadow:0 8px 32px #0004}
.badge{display:block;width:155px;height:155px;object-fit:contain;margin:8px auto 18px;filter:drop-shadow(0 0 16px #27e77b88)}
.safe .badge{filter:drop-shadow(0 0 18px #20ed72)}.warning .badge{filter:sepia(1) saturate(3) hue-rotate(354deg) drop-shadow(0 0 17px #ffdf1e)}
.danger .badge,.expired .badge{filter:sepia(1) saturate(5) hue-rotate(300deg) drop-shadow(0 0 18px #ff4242)}
.status{text-align:center;font-size:17px;font-weight:900;color:#3ff28b}.warning .status{color:#ffcf32}.danger .status,.expired .status{color:#ff6464}
.line{display:flex;justify-content:space-between;gap:15px;align-items:center;border-top:1px solid #26324f;padding:13px 0;font-size:13px}.line strong{text-align:right}
.counter{font-size:23px;text-align:center;font-weight:900;color:#f9ca43;margin:14px 0;font-variant-numeric:tabular-nums}
.price{font-size:32px;font-weight:900;color:#ffc93b;margin:14px 0;text-align:center}
button{border:0;border-radius:15px;padding:15px;width:100%;font-size:16px;font-weight:800;background:linear-gradient(100deg,#17a977,#713bea);color:white}
button:disabled{background:#29324c;color:#a9b2c9;cursor:not-allowed}
.msg{margin-top:14px;text-align:center;color:#b7c5e4;font-size:13px;line-height:1.6}
.perks-title{color:#8fffd0;font-size:16px;margin:20px 0 10px}
.perks{list-style:none;margin:0;padding:0;display:grid;gap:9px}
.perks li{background:#112445;border:1px solid #294c69;padding:10px;border-radius:12px;font-size:12.5px;line-height:1.55;color:#e8f4ff}
.perks strong{color:#fff}.footnote{font-size:11px;line-height:1.6;color:#aebedd;margin:14px 0 2px}
.info{border-left:3px solid #1fc878;padding-left:9px;color:#c6f9da;font-size:12px;line-height:1.6}
</style><script src="https://telegram.org/js/telegram-web-app.js"></script></head><body><main>
<header class="top"><div class="brand">APEX NETWORK (APXN)</div><h1>🛡️ Green Badge Center</h1><div class="muted">Your EARLY ACCESS status and recovered badge marketplace</div></header>
<section id="badge-card" class="card safe"><img class="badge" src="${BADGE_IMAGE}" alt="APXN Green EARLY ACCESS Badge"><div id="status" class="status">Checking your badge…</div>
<div id="timer" class="counter">—</div>
<div class="line"><span>Last qualified activity</span><strong id="last">—</strong></div>
<div class="line"><span>Inactivity limit</span><strong>14 days</strong></div>
<div class="line"><span>Monitoring starts</span><strong>December 1, 2026 (UTC)</strong></div>
<p class="muted">Mining and eligible completed tasks count as activity. Yellow after 7 days; red when 48 hours remain.</p></section>
<section class="card" id="market"><h2>🏆 Recovered Badge Market</h2>
<p class="muted">Recovered EARLY ACCESS Badges will be offered at a fixed price once secure Telegram Stars checkout and automatic delivery are activated.</p>
<div class="line"><span>Available recovered badges</span><strong id="stock">Not launched</strong></div>
<div class="price">⭐ 300 Telegram Stars</div>
<h3 class="perks-title">💚 Your Green Badge Benefits</h3>
<ul class="perks">
<li>✅ <strong>Automatic KYC Loyalty &amp; Commitment Activation</strong> — APXN membership verification is activated with confirmed eligible badge purchase. <strong>No ID, passport, or personal identity check.</strong></li>
<li>✅ <strong>+20,000 Verified APXN Points</strong> — one-time KYC membership benefit, applied only once per eligible account under the program rules.</li>
<li>✅ <strong>Up to 200 APXN Airdrop Eligibility</strong> — 100 APXN in Airdrop 1 and 100 APXN in Airdrop 2, subject to the official eligibility rules and claim schedules.</li>
<li>✅ <strong>50% Verified Balance Unlock</strong> — eligible access to unlock 50% of Verified APXN Points according to the pre-listing program.</li>
<li>✅ <strong>Final Pre-Listing Withdrawal Level Eligibility</strong> — participation in the final pre-listing withdrawal eligibility system, according to official level rules.</li>
<li>✅ <strong>+0.005 APXN Points / sec Personal Mining Speed</strong> — additional to the original 0.00025 Points/sec. Referral rewards continue to use only the original 0.00025 base speed.</li>
<li>✅ <strong>Up to 60% APXN Pre-Listing Withdrawal Privilege</strong> — for eligible Green Badge holders at Levels 1–5, subject to their allocations and official withdrawal rules.</li>
</ul>
<p class="info">🛡️ Keep the badge active: mining or completing an eligible task protects your badge. Inactivity tracking begins December 1, 2026; recovery can first occur after 14 consecutive inactive days.</p>
<p class="footnote">A badge purchase does not mean the airdrop tokens are immediately issued or withdrawable. Token claims and withdrawal windows follow the official roadmap. These are planned purchase privileges; real crediting is not active in this preview.</p>
<button type="button" disabled aria-disabled="true" title="Payment and badge fulfillment are not yet active">BUY BADGE — 300 STARS (COMING SOON)</button>
<p class="msg">Checkout is disabled until Telegram confirms payment and an atomic server-side process transfers a recovered badge and activates the applicable benefits. No Stars can be charged from this page yet.</p>
</section>
<p class="msg" id="notice" role="status">Opening inside Telegram is required to check your account.</p>
</main><script>
(async function(){
const supported = new Set(${JSON.stringify(APXN_LANGUAGES.map(([code]) => code))});
let lang='en', dictionary={};
try {
  const prior=localStorage.getItem('apxn.ui-language.v1');
  if(prior && prior!=='en' && supported.has(prior)){
    const response=await fetch('/i18n/'+prior+'.json',{cache:'force-cache'});
    if(response.ok){ dictionary=await response.json();lang=prior; }
  }
} catch {}
function L(text) {
  if(typeof text!=='string')return text;
  const key=text.trim().replace(/\\s+/g,' ');
  return Object.hasOwn(dictionary,key)?dictionary[key]:text;
}
document.documentElement.lang=lang;
document.documentElement.dir=${JSON.stringify([...APXN_RTL])}.includes(lang)?'rtl':'ltr';
document.title=L(document.title);
const walker=document.createTreeWalker(document.querySelector('main'),NodeFilter.SHOW_TEXT);
for(let n=walker.nextNode();n;n=walker.nextNode()) {
  const prev=n.textContent;
  const mapped=L(prev);
  if(mapped!==prev) n.textContent=(prev.match(/^\\s*/)[0])+mapped+(prev.match(/\\s*$/)[0]);
}
document.querySelectorAll('main [alt],main [title]').forEach(el=>['alt','title'].forEach(key=>{
  if(el.hasAttribute(key))el.setAttribute(key,L(el.getAttribute(key)));
}));
var endpoint = location.pathname;
var note=document.getElementById('notice');
var tg=window.Telegram&&window.Telegram.WebApp;
function txt(id,value){document.getElementById(id).textContent=L(value);}
function nice(iso){if(!iso)return 'Not recorded';var d=new Date(iso);return Number.isFinite(d.getTime())?d.toLocaleString(lang):'Not recorded';}
function refreshClock(deadline){var ms=Math.max(0,new Date(deadline).getTime()-Date.now());var days=Math.floor(ms/86400000);var hours=Math.floor(ms%86400000/3600000);var minutes=Math.floor(ms%3600000/60000);txt('timer',days+'d '+hours+'h '+minutes+'m remaining');}
async function load(){
 try{
  var auth=tg&&tg.initData; if(!auth){var session=await fetch('/api/pwa/session',{cache:'no-store'}).then(r=>r.json());if(session.authenticated)auth='apxn-web-session-v1';}
  if(!auth){note.textContent=L('Sign in to APXN to view your personal status.');txt('status','Telegram authentication required');return;}
  if(tg&&tg.initData)tg.ready&&tg.ready();
  var response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:auth}),cache:'no-store'});
  var result=await response.json();if(!response.ok)throw Error(result.error||'Status unavailable');
  var titles={safe:'🟢 BADGE SAFE',warning:'🟡 7-DAY WARNING',danger:'🔴 48-HOUR DANGER',expired:'🔴 INACTIVITY LIMIT REACHED',upcoming:'🟢 MONITORING STARTS DEC 1','no-badge':'NO GREEN BADGE'};
  document.getElementById('badge-card').className='card '+result.stage;
  txt('status',titles[result.stage]||'Badge Status');txt('last',nice(result.lastQualifiedActivityAt));
  if(result.hasBadge&&result.deadline){refreshClock(result.deadline);setInterval(function(){refreshClock(result.deadline)},60000)}
  else txt('timer',result.hasBadge?'Monitoring begins December 1':'No active badge');
  note.textContent=L(result.hasBadge?'Continue mining or completing eligible tasks to protect your badge.':'You do not currently hold an EARLY ACCESS badge.');
 }catch(e){note.textContent=L(String(e.message||e));txt('status','Unable to load badge status')}
}
load();
})();
</script></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' } });
}
