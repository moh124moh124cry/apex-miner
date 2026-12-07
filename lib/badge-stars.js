import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from './supabase-admin';
export const BADGE_PRICE=300;
const prefix='apxnbadge:';
const pattern=/^apxnbadge:([1-9][0-9]{0,15}):[0-9a-f]{32}$/;
export const newBadgePayload=id=>prefix+id+':'+randomUUID().replaceAll('-','');
export async function badgeRpc(name,args,timeout=5500){
  const {data,error}=await supabaseAdmin.rpc(name,args).abortSignal(AbortSignal.timeout(timeout));
  if(error) throw new Error('Badge service unavailable');
  return data;
}
export async function createBadgeInvoice(payload){
  const token=process.env.BOT_TOKEN;
  if(!token) throw new Error('Badge checkout unavailable');
  try{
    const r=await fetch('https://api.telegram.org/bot'+token+'/createInvoiceLink',{
      method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(7000),
      body:JSON.stringify({title:'APXN Early Access Badge',description:'One-time badge purchase. Keep mining or completing eligible tasks to retain your badge. Future rewards are subject to official eligibility and claim rules.',payload,currency:'XTR',provider_token:'',prices:[{label:'Early Access Badge',amount:BADGE_PRICE}]})
    });
    const j=await r.json();
    if(!r.ok||j.ok!==true||typeof j.result!=='string'||!/^https:\/\/t\.me\//.test(j.result))throw new Error();
    return j.result;
  }catch{throw new Error('Telegram Stars invoice unavailable');}
}
const valid=(p,id)=>String(id)===pattern.exec(p?.invoice_payload??'')?.[1]&&p.currency==='XTR'&&p.total_amount===BADGE_PRICE;
export async function handleBadgePayment(update,telegram){
  const q=update?.pre_checkout_query;
  if(typeof q?.invoice_payload==='string'&&q.invoice_payload.startsWith(prefix)){
    let ok=false;
    if(valid(q,q.from?.id)){
      try{ok=await badgeRpc('apxn_badge_reserve',{p_id:String(q.from.id),p_payload:q.invoice_payload,p_checkout:q.id,p_price:BADGE_PRICE},4000)===true;}catch{}
    }
    await telegram.callApi('answerPreCheckoutQuery',{pre_checkout_query_id:q.id,ok,...(ok?{}:{error_message:'Badge purchase unavailable. Reopen APXN and check your badge status.'})},{signal:AbortSignal.timeout(3500)});
    return true;
  }
  const msg=update?.message, p=msg?.successful_payment;
  if(typeof p?.invoice_payload!=='string'||!p.invoice_payload.startsWith(prefix))return false;
  if(!valid(p,msg.from?.id)||!p.telegram_payment_charge_id)throw new Error('Invalid badge payment requires reconciliation');
  const id=String(msg.from.id), charge=p.telegram_payment_charge_id;
  const state=await badgeRpc('apxn_badge_paid',{p_id:id,p_payload:p.invoice_payload,p_charge:charge,p_price:BADGE_PRICE},7000);
  if(state?.outcome==='delivered'||state?.outcome==='refunded')return true;
  if(state?.outcome!=='refund_required')throw new Error('Badge payment requires reconciliation');
  try{
    const refunded=await telegram.callApi('refundStarPayment',{user_id:msg.from.id,telegram_payment_charge_id:charge},{signal:AbortSignal.timeout(7000)});
    if(refunded!==true)throw new Error('Refund not confirmed');
  }catch(e){
    if(!/CHARGE_ALREADY_REFUNDED|payment has already been refunded/i.test(String(e?.message)))throw e;
  }
  if(await badgeRpc('apxn_badge_refunded',{p_id:id,p_charge:charge})!==true)throw new Error('Badge refund recording failed');
  return true;
}
