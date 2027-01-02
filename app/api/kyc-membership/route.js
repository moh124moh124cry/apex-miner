import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabase-admin';
import { validateTelegramInitData } from '../../../lib/telegram-auth';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request){
 try{
 const {initData,action='status',stage=null}=await request.json();
 if(typeof initData!=='string'||!initData||initData.length>8192)return reply({error:'Invalid Telegram authentication'},401);
 let id;try{id=String(validateTelegramInitData(initData).user.id);}catch{return reply({error:'Invalid Telegram authentication'},401);}
 if(!['status','accept','stage'].includes(action)||(action==='stage'&&(!Number.isInteger(stage)||stage<1||stage>4)))return reply({error:'Invalid action'},400);
 const {data,error}=await supabaseAdmin.rpc('apxn_kyc_membership_action',{p_id:id,p_action:action,p_stage:stage});
 if(error)return reply({error:'Membership service unavailable'},503);
 if(['invalid','locked','insufficient_balance'].includes(data?.outcome))return reply({error:data.outcome==='insufficient_balance'?'Insufficient mining balance':'Stage unavailable'},409);
 // A missing display snapshot must never fail an already completed stage.
 const {data:miningDisplay} = await supabaseAdmin.rpc('apxn_mining_display',{p_id:id});
 if (data && miningDisplay) data.miningDisplay = miningDisplay;
 if (data?.outcome === 'closed' || data?.outcome === 'not_invited') {
   return reply({ ...data, serverNow: new Date().toISOString() });
 }
 return reply(data);
 }catch{return reply({error:'Membership service unavailable'},503);}
}
