import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from './supabase-admin';

export const AUTO7_PRICE = 20;
const prefix = 'apxnauto7:';
const pattern = /^apxnauto7:([1-9][0-9]{0,15}):[0-9a-f]{32}$/;
export const isAuto7Payload = (value) => typeof value === 'string' && value.startsWith(prefix);
export const newAuto7Payload = (id) => prefix + id + ':' + randomUUID().replaceAll('-', '');
export function validateAuto7Payment(payment, id) {
  return String(id) === pattern.exec(payment?.invoice_payload ?? '')?.[1] &&
    /^[1-9][0-9]{0,15}$/.test(String(id)) &&
    payment?.currency === 'XTR' && payment?.total_amount === AUTO7_PRICE;
}
export async function auto7Rpc(name, args, timeout = 5500) {
  const q = supabaseAdmin.rpc(name, args);
  const { data, error } = await q.abortSignal(AbortSignal.timeout(timeout));
  if (error) {
    console.error(JSON.stringify({tag:'APXN_AUTO7_DB',action:name,code:error.code}));
    throw new Error('APXN Auto 7D database request failed');
  }
  return data;
}
export async function createAuto7Invoice(payload) {
  const token = process.env.BOT_TOKEN;
  if (!token) throw new Error('Auto 7D unavailable');
  let data;
  try {
    const r = await fetch('https://api.telegram.org/bot'+token+'/createInvoiceLink',{
      method:'POST', headers:{'content-type':'application/json'}, signal:AbortSignal.timeout(7000),
      body:JSON.stringify({title:'APXN Auto 7D',description:'7 days of automatic mining restarts and Daily Check-In. One-time payment; no auto-renewal.',
        payload,currency:'XTR',provider_token:'',prices:[{label:'Auto 7D',amount:AUTO7_PRICE}]}),
    });
    data=await r.json();
    if(!r.ok || data?.ok!==true || typeof data.result!=='string' || !/^https:\/\/t\.me\//.test(data.result)) throw new Error();
  } catch { throw new Error('Telegram Stars invoice unavailable'); }
  return data.result;
}
export async function handleAuto7Payment(update, telegram) {
  const pre = update?.pre_checkout_query;
  if (isAuto7Payload(pre?.invoice_payload)) {
    let allowed = false;
    if (validateAuto7Payment(pre, pre.from?.id)) {
      try {
        allowed = await auto7Rpc('apxn_auto7_reserve',{
          p_telegram_id:String(pre.from.id),p_payload:pre.invoice_payload,p_checkout_id:pre.id,p_price:AUTO7_PRICE,
        }, 4000) === true;
      } catch { /* reject new charges if eligibility cannot be checked */ }
    }
    await telegram.callApi('answerPreCheckoutQuery',{
      pre_checkout_query_id:pre.id,ok:allowed,
      ...(allowed ? {} : {error_message:'This Auto 7D order is no longer available. Reopen the APXN app to check your status.'}),
    }, {signal:AbortSignal.timeout(3500)});
    return true;
  }
  const message = update?.message;
  const paid = message?.successful_payment;
  if (!isAuto7Payload(paid?.invoice_payload)) return false;
  if (!validateAuto7Payment(paid,message.from?.id) || !paid.telegram_payment_charge_id) {
    console.error('APXN_AUTO7_INVALID_PAYMENT');
    return true;
  }
  const state=await auto7Rpc('apxn_auto7_paid',{
    p_telegram_id:String(message.from.id),p_payload:paid.invoice_payload,
    p_charge_id:paid.telegram_payment_charge_id,p_price:AUTO7_PRICE,
  }, 7000);
  // Do not acknowledge a charge whose activation could not be committed. Telegram can retry it.
  if (state?.ok!==true) throw new Error('APXN Auto 7D charged order requires reconciliation');
  return true;
}
