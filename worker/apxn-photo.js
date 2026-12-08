import { validateTelegramInitData } from '../lib/telegram-auth.js';
import { supabaseAdmin } from '../lib/supabase-admin.js';
import { refreshAmbassador } from '../lib/apxn-ambassador.js';
import { isCurrentAmbassadorVerification } from '../lib/ambassador-verification-window.mjs';

const SIZE = 64, MAX_BYTES = 2 * 1024 * 1024;
const attempts = new Map();
const references = new WeakMap();
const verifiedPhotos = new Map();
const RETRY_MS = 3000;
const AUTO_RETRY_MS = 30000;
const VERIFY_BUDGET_MS = 6000;
const PHOTO_CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2000;
const inFlight = new Set();
class PhotoCheckError extends Error {
  constructor(stage) { super(stage); this.stage = stage; }
}
async function stage(label, fn) {
  try { return await fn(); }
  catch (e) { throw e instanceof PhotoCheckError ? e : new PhotoCheckError(label); }
}
function deadline(fn) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new PhotoCheckError('TIMEOUT')); }, VERIFY_BUDGET_MS);
  });
  return Promise.race([Promise.resolve().then(() => fn(controller.signal)), timeout])
    .finally(() => clearTimeout(timer));
}
const now = () => Date.now();
async function readBytes(response, max) {
  if (!response.ok || !response.body || Number(response.headers.get('Content-Length') || 0) > max) throw Error('Image unavailable');
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try {
    for (;;) { const {done,value} = await reader.read(); if (done) break; length += value.length; if (length > max) throw Error('Image too large'); chunks.push(value); }
  } finally { await reader.cancel().catch(()=>{}); }
  const bytes = new Uint8Array(length); let offset=0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length; }
  return bytes;
}
function paeth(a,b,c) { const p=a+b-c, x=Math.abs(p-a), y=Math.abs(p-b), z=Math.abs(p-c); return x<=y && x<=z?a:y<=z?b:c; }
// Decode only the small, non-interlaced, 8-bit PNG produced by the trusted Images binding.
export async function decodePNG(bytes) {
  const d = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if (bytes.length<33 || d.getUint32(0)!==0x89504e47 || d.getUint32(4)!==0x0d0a1a0a) throw Error('Unsupported PNG');
  let w,h,depth,type,interlace,palette,alpha; const chunks=[];
  for(let i=8;i+12<=bytes.length;) {
    const n=d.getUint32(i), tag=d.getUint32(i+4), start=i+8; if(n>bytes.length-start-4) throw Error('Bad PNG');
    const v=bytes.subarray(start,start+n);
    if(tag===0x49484452) { if(n!==13) throw Error('Bad header'); w=d.getUint32(start);h=d.getUint32(start+4);depth=v[8];type=v[9];interlace=v[12]; }
    if(tag===0x504c5445) palette=v;
    if(tag===0x74524e53) alpha=v;
    if(tag===0x49444154) chunks.push(v);
    if(tag===0x49454e44) break;
    i=start+n+4;
  }
  const channels=({0:1,2:3,3:1,4:2,6:4})[type];
  if(w!==SIZE || h!==SIZE || depth!==8 || interlace!==0 || !channels || (type===3&&!palette)) throw Error('Unsupported normalized image');
  const stride=w*channels, length=(stride+1)*h;
  const raw=await readBytes(new Response(new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate'))),length);
  if(raw.length!==length) throw Error('Bad image data');
  const scan=new Uint8Array(stride*h), rgb=new Uint8Array(w*h*3);
  for(let y=0;y<h;y++) { const filter=raw[y*(stride+1)]; if(filter>4) throw Error('Bad filter');
    for(let x=0;x<stride;x++) { const j=y*stride+x, a=x>=channels?scan[j-channels]:0,b=y?scan[j-stride]:0,c=y&&x>=channels?scan[j-stride-channels]:0;
      scan[j]=(raw[y*(stride+1)+1+x]+[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][filter])&255;
    }
  }
  for(let i=0;i<w*h;i++) { const j=i*channels; let r,g,b,a=255;
    if(type===0||type===4){r=g=b=scan[j];if(type===4)a=scan[j+1];}
    else if(type===3){const p=scan[j];r=palette[p*3];g=palette[p*3+1];b=palette[p*3+2];a=alpha?.[p]??255;if(r===undefined)throw Error('Bad palette');}
    else {r=scan[j];g=scan[j+1];b=scan[j+2];if(type===6)a=scan[j+3];}
    rgb[i*3]=Math.round((r*a+255*(255-a))/255);rgb[i*3+1]=Math.round((g*a+255*(255-a))/255);rgb[i*3+2]=Math.round((b*a+255*(255-a))/255);
  }
  return rgb;
}
async function normalized(env,response) {
  const bytes=await readBytes(response,MAX_BYTES);
  const out=(await env.IMAGES.input(new Blob([bytes]).stream()).transform({width:SIZE,height:SIZE,fit:'cover'}).output({format:'image/png',anim:false})).response();
  return decodePNG(await readBytes(out,128*1024));
}
async function reference(env, request) {
  const cached = references.get(env);
  if (cached) return cached;
  const pixels = await stage('REFERENCE_IMAGE', async () => normalized(env,
    await env.ASSETS.fetch(new Request(new URL('/logo2.png',request.url)))));
  // Cache completed bytes, never another request's pending I/O promise.
  references.set(env,pixels);
  return pixels;
}
// Compare color and white-logo silhouette within the central circle, allowing small crop shifts.
// A borderline result is indeterminate, never a reason to take points away.
export function compareLogo(ref,photo) {
  let best=Infinity;
  // Try the normal framing first, then common Telegram crop variations.
  for(const scale of [1,0.92,1.08,0.84,1.16,0.76,1.25,0.70,1.35]) for(const dx of [0,-2,2,-4,4]) for(const dy of [0,-2,2,-4,4]) {
    let err=0,n=0,intersection=0,union=0;
    for(let y=0;y<SIZE;y++) for(let x=0;x<SIZE;x++) {
      if((x-31.5)**2+(y-31.5)**2>625) continue;
      const rx=Math.round((x-31.5)*scale+31.5+dx), ry=Math.round((y-31.5)*scale+31.5+dy);
      if(rx<0||ry<0||rx>=SIZE||ry>=SIZE)continue;
      const a=(ry*SIZE+rx)*3,b=(y*SIZE+x)*3;
      err+=Math.abs(ref[a]-photo[b])+Math.abs(ref[a+1]-photo[b+1])+Math.abs(ref[a+2]-photo[b+2]); n++;
      const white=(v,i)=>Math.min(v[i],v[i+1],v[i+2])>190&&Math.max(v[i],v[i+1],v[i+2])-Math.min(v[i],v[i+1],v[i+2])<45;
      const rw=white(ref,a),pw=white(photo,b); if(rw||pw)union++;if(rw&&pw)intersection++;
    }
    // Require enough overlapping pixels; never accept a tiny matching crop.
    if(n>=1700&&union)best=Math.min(best,err/(n*3*255)+0.35*(1-intersection/union));
    if(best<=0.14)return true;
  }
  return best<=0.14 ? true : best>=0.30 ? false : null;
}
async function telegram(token,method,body,signal) {
  const label=method==='getChat'?'TELEGRAM_CHAT':method==='getUserProfilePhotos'?'TELEGRAM_PROFILE_PHOTOS':'TELEGRAM_FILE';
  return stage(label, async () => {
    const r=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'manual',signal});
    // Workers supports manual redirects, not redirect:error. Never follow a redirect containing a bot token.
    if(r.status>=300&&r.status<400)throw new PhotoCheckError(label+'_REDIRECT');
    if(!r.ok)throw new PhotoCheckError(label+'_HTTP_'+r.status);
    const j=await r.json();
    if(!j.ok)throw new PhotoCheckError(label+'_API_'+(Number.isInteger(j.error_code)?j.error_code:'ERROR'));
    if(!j.result)throw new PhotoCheckError(label+'_EMPTY');
    return j.result;
  });
}
function safeFilePath(path) {
  return typeof path === 'string' && path.length <= 256 &&
    /^[A-Za-z0-9_./-]+$/.test(path) && path.split('/').every(p=>p && p!=='.' && p!=='..');
}
async function getPhotoPixels(token,fileId,env,signal) {
  const file=await telegram(token,'getFile',{file_id:fileId},signal);
  if(!safeFilePath(file?.file_path)||Number(file.file_size||0)>MAX_BYTES)throw new PhotoCheckError('TELEGRAM_FILE_PATH');
  const response=await stage('TELEGRAM_DOWNLOAD', async()=> {
    const r=await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`,{redirect:'manual',signal});
    if(r.status>=300&&r.status<400)throw new PhotoCheckError('TELEGRAM_DOWNLOAD_REDIRECT');
    if(!r.ok)throw new PhotoCheckError('TELEGRAM_DOWNLOAD_HTTP_'+r.status);
    return r;
  });
  return stage('IMAGE_PROCESSING',()=>normalized(env,response));
}
// Use the current chat photo when available. Otherwise request only the
// newest visible profile photo (never search the user's old photo history).
export async function currentPhoto(token,id,signal) {
  const chat=await telegram(token,'getChat',{chat_id:id},signal);
  if(chat?.type!=='private'||String(chat.id)!==id)throw new PhotoCheckError('TELEGRAM_CHAT_ID');
  if(chat.photo?.big_file_id||chat.photo?.small_file_id) {
    return {...chat.photo,source:'chat'};
  }
  const list=await telegram(token,'getUserProfilePhotos',{user_id:Number(id),offset:0,limit:1},signal);
  // A successful private getChat without a photo AND a successful empty
  // profile-photo list confirm that the required visible logo is absent.
  // Privacy hiding has the same eligibility effect as removing the logo.
  if(list?.total_count===0 && Array.isArray(list.photos) && list.photos.length===0) {
    return {source:'confirmed_no_visible_photo'};
  }
  const sizes=Array.isArray(list?.photos?.[0])?list.photos[0].filter(p=>
    typeof p?.file_id==='string'&&p.file_id.length>0&&Number.isFinite(p.width)&&Number.isFinite(p.height)&&p.width>0&&p.height>0):[];
  if(!sizes.length)throw new PhotoCheckError('PHOTO_NOT_VISIBLE');
  sizes.sort((a,b)=>a.width*a.height-b.width*b.height);
  const small=sizes[0],big=sizes[sizes.length-1];
  return {small_file_id:small.file_id,big_file_id:big.file_id,
    big_file_unique_id:big.file_unique_id,source:'latest_visible'};
}
async function observe(id,env,request,signal) {
  const token=process.env.BOT_TOKEN||env.BOT_TOKEN;
  if(!token)throw new PhotoCheckError('SERVICE_CONFIG');
  const photo=await currentPhoto(token,id,signal);
  if(photo.source==='confirmed_no_visible_photo')return false;
  if(!env.IMAGES||!env.ASSETS)throw new PhotoCheckError('SERVICE_CONFIG');
  const unique=photo.big_file_unique_id;
  const key=typeof unique==='string'&&unique.length<=256 ? unique : null;
  // Always fetch the current visible photo identity before using cached matches.
  if(key && (verifiedPhotos.get(key)||0)>now())return true;
  const firstId=photo.small_file_id||photo.big_file_id;
  const [ref,small]=await Promise.all([reference(env,request),getPhotoPixels(token,firstId,env,signal)]);
  const smallMatch=compareLogo(ref,small);
  let match=smallMatch;
  if(match!==true) {
    if(photo.big_file_id && photo.big_file_id!==firstId) {
      const large=await getPhotoPixels(token,photo.big_file_id,env,signal);
      const largeMatch=compareLogo(ref,large);
      // Revoke only on two clear negative matches of the current chat photo.
      match=largeMatch===true?true:smallMatch===false&&largeMatch===false?false:null;
    } else {
      // A single negative or ambiguous size is not enough to remove points.
      match=null;
    }
  }
  if(match===true && key) {
    if(verifiedPhotos.size>=MAX_CACHE_ENTRIES)verifiedPhotos.delete(verifiedPhotos.keys().next().value);
    verifiedPhotos.set(key,now()+PHOTO_CACHE_MS);
  }
  // A fallback list can be affected by privacy or cached Telegram data.
  // Never revoke based solely on the fallback profile list.
  if(match===false&&photo.source!=='chat')return null;
  return match;
}
async function sync(id,matches=null,observed=null,activate=false) {
  const {data,error}=await supabaseAdmin.rpc('apxn_photo_sync',{p_id:id,p_matches:matches,p_observed_at:observed,p_activate:activate});
  if(error||!data)throw Error('Photo service unavailable');return data;
}
async function refresh(id,manual,env,request,reuseValidVerification=false) {
  const current=await sync(id);
  if(reuseValidVerification && !manual && isCurrentAmbassadorVerification(current,now()))return current;
  const t=now();
  const wait=manual?RETRY_MS:AUTO_RETRY_MS;
  // Automatic checks include inactive accounts so new logos are activated.
  // Never reset the database's one-time reward flag.
  if(inFlight.has(id)||t-Date.parse(current.checkedAt||'')<wait || (attempts.get(id)||0)>t-wait)return manual?{...current,photoMessage:'Please wait 3 seconds before verifying again.'}:current;
  if(attempts.size>=5000){for(const [k,v] of attempts)if(v<t-AUTO_RETRY_MS)attempts.delete(k);if(attempts.size>=5000)return {...current,photoMessage:'Try again later.'};}
  attempts.set(id,t); inFlight.add(id);
  try {
    const matches=await deadline(signal=>observe(id,env,request,signal));
    if(matches===null)return {...current,photoMessage:'Logo match uncertain. Use the original APXN logo without editing or zooming. No credited rewards removed.'};
    const status=await sync(id,matches,new Date(t).toISOString(),true);
    return {...status,photoMessage:status.reviewNeeded||(!status.active&&Number(status.credited)>0)?'Balance review required.':matches&&status.active?'APXN profile picture verified!':matches?'Unable to activate.':current.active||Number(current.credited)>0?'APXN photo no longer eligible. Conditional photo rewards revoked.':'Set the official APXN logo as your current photo.'};
  } catch (e) {
    const code=e instanceof PhotoCheckError ? e.stage : 'REWARD_SYNC';
    // Only safe stage labels: no bot tokens, URLs, IDs, or profile bytes.
    console.warn('APXN photo verification:',code);
    return {...current,photoMessage:code==='PHOTO_NOT_VISIBLE'
      ? 'Telegram cannot see your profile photo. Check Settings > Privacy and Security > Profile Photos. No credited rewards removed.'
      : `Photo verification unavailable (${code}). No credited rewards removed.`};
  } finally { inFlight.delete(id); }
}

// Called before mining settlement; failures never interrupt the existing application.
export async function photoMiddleware(request,env,ctx,handler) {
  const path=new URL(request.url).pathname;
  if(request.method!=='POST'||!['/api/ambassador','/api/mining/restart','/api/mining/claim'].includes(path))return handler.fetch(request,env,ctx);
  let body,id;
  try{body=await request.clone().json();id=String(validateTelegramInitData(body?.initData).user.id);}catch{return handler.fetch(request,env,ctx);}
  let photo;
  // The ambassador route owns name status and manual name checks.
  // Keep the existing stronger checks before mining settlement.
  // Keep the name and photo failures independent.
  const nameCheck=path==='/api/ambassador'?Promise.resolve():refreshAmbassador(id,true).catch(()=>{console.warn('APXN name verification unavailable');});
  const photoCheck=refresh(id,path==='/api/ambassador'&&body.activatePhoto===true,env,request,path==='/api/ambassador').then(value=>{photo=value;}).catch(()=>{console.warn('APXN photo verification: STATUS_SYNC');photo=null;});
  await Promise.all([nameCheck,photoCheck]);
  const response=await handler.fetch(request,env,ctx);
  if(path!=='/api/ambassador'||!response.ok)return response;
  try {
    const data=await response.clone().json(); if(!data.success)return response;
    const headers=new Headers(response.headers);headers.delete('Content-Length');headers.delete('Content-Encoding');headers.set('Cache-Control','no-store');
    return Response.json({...data,changed:data.changed||Boolean(photo?.changed),photo,photoUnavailable:!photo},{status:response.status,headers});
  } catch{return response;}
}

// APXN PHOTO VERIFICATION UPDATE - END OF FILE
