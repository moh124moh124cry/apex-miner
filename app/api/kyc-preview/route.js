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
   return reply({...data,previewBadgeRate:hasBadge===true?0.005:0});
 }
 return reply(data);
 }catch{return reply({error:'Preview unavailable'},500)}
}