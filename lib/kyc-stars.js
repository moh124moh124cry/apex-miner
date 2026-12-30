import { settleStars } from './stars-settlement.mjs';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from './supabase-admin';

const prefix='apxnkyc:';
const pattern=/^apxnkyc:([1-9][0-9]{0,15}):[0-9a-f]{32}$/;
export const newKycStarsPayload=id=>prefix+id+':'+randomUUID().replaceAll('-','');
export async function kycStarsRpc(action,{id,payload,stage=null,amount=null,checkout=null,charge=null},timeout=5500){
  const {data,error}=await supabaseAdmin.rpc('apxn_kyc_stars',{p_action:action,p_id:id,p_payload:payload,p_stage:stage,p_amount:amount,p_checkout:checkout,p_charge:charge}).abortSignal(AbortSignal.timeout(timeout));
  if(error) throw new Error('KYC Stars service unavailable');
  return data;
}
export async function createKycInvoice(payload,amount,stage){
  const token=process.env.BOT_TOKEN;
  if(!token)throw new Error('KYC checkout unavailable');
  if(!Number.isInteger(amount)||amount<10||amount>80||!Number.isInteger(stage)||stage<5||stage>12)throw new Error('Invalid KYC invoice');
  try{
    const r=await fetch('https://api.telegram.org/bot'+token+'/createInvoiceLink',{
      method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(7000),
      body:JSON.stringify({title:'APXN Membership & Loyalty',description:'APXN KYC stage or mining speed upgrade. The selected stage and exact price are validated before payment. Rewards are subject to official eligibility and rules.',payload,currency:'XTR',provider_token:'',prices:[{label:'APXN Stage '+stage,amount}]})
    });
    const j=await r.json();
    if(!r.ok||j.ok!==true||typeof j.result!=='string'||!/^https:\/\/t\.me\//.test(j.result))throw new Error();
    return j.result;
  }catch{throw new Error('Telegram Stars invoice unavailable');}
}
const valid=(p,id)=>String(id)===pattern.exec(p?.invoice_payload??'')?.[1]&&p.currency==='XTR'&&Number.isInteger(p.total_amount)&&p.total_amount>0;
export async function handleKycStarsPayment(update,telegram){
  const q=update?.pre_checkout_query;
  if(typeof q?.invoice_payload==='string'&&q.invoice_payload.startsWith(prefix)){
    let ok=false;
    if(valid(q,q.from?.id) && typeof q.id==='string' && q.id.trim()){
      try{const result=await kycStarsRpc('reserve',{id:String(q.from.id),payload:q.invoice_payload,amount:q.total_amount,checkout:q.id},4000);ok=result?.outcome==='reserved';}catch{}
    }
    await telegram.callApi('answerPreCheckoutQuery',{pre_checkout_query_id:q.id,ok,...(ok?{}:{error_message:'KYC checkout is closed or the order is no longer valid. Please reopen APXN.'})},{signal:AbortSignal.timeout(3500)});
    return true;
  }
  const msg=update?.message,p=msg?.successful_payment;
  if(typeof p?.invoice_payload!=='string'||!p.invoice_payload.startsWith(prefix))return false;
  if (!valid(p, msg.from?.id)) throw new Error('Invalid payment requires reconciliation');
  const id = String(msg.from.id);
  const charge = p.telegram_payment_charge_id;
  const args = { id, payload: p.invoice_payload, amount: p.total_amount, charge };
  return settleStars({
    telegram, userId: msg.from.id, charge,
    deliver: () => kycStarsRpc('paid', args, 7000),
    recordRefund: async () => (await kycStarsRpc('refunded', args, 3000))?.outcome === 'refunded',
  });
}
