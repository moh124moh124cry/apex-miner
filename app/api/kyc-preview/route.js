import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabase-admin';
import { validateTelegramInitData } from '../../../lib/telegram-auth';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req){
 const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
 try {
 const {initData,action='status',stage=null}=await req.json();
 let id; try{id=String(validateTelegramInitData(initData).user.id)}catch{return reply({error:'Invalid Telegram authentication'},401)}
 if(!['status','accept','stage'].includes(action))return reply({error:'Invalid action'},400);
 if(action==='stage'&&(!Number.isInteger(stage)||stage<1||stage>12))return reply({error:'Invalid stage'},400);
 const {data,error}=await supabaseAdmin.rpc('apxn_kyc_preview_action',{p_id:id,p_action:action,p_stage:stage});
 if(error)return reply({error:error.code==='P0001'?error.message:'Preview unavailable'},409);
 if(data?.eligible){
   const {data:hasBadge,error:badgeError}=await supabaseAdmin.rpc('apex_has_early_access_badge',{p_telegram_id:id});
   if(badgeError)return reply({error:'Preview badge status unavailable'},503);
   // Preview reflects the existing badge speed label; this is not a real mining entitlement.
   const preview = {...data,previewBadgeRate:hasBadge===true?0.005:0};
   // Only the identity from signed initData and an existing test membership qualify.
   delete preview.compactProfile;
   if (data.eligible === true && data.test === true && data.completedAt &&
       createHash('sha256').update('wallet-preview-v1:' + id).digest('hex') ===
       'fc5131bb03cbb444e0cc5aae4d3c243d8db64c6abdf1868ba98e53f19e62aa2b') {
     preview.compactProfile = true;
   }
   return reply(preview);
 }
 return reply(data);
 }catch{return reply({error:'Preview unavailable'},500)}
}