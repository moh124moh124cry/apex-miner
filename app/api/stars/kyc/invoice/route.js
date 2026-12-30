import { NextResponse } from 'next/server';
import { validateTelegramInitData } from '../../../../../lib/telegram-auth';
import { newKycStarsPayload, kycStarsRpc, createKycInvoice } from '../../../../../lib/kyc-stars';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request){
  try{
    const body=await request.json();
    if(typeof body?.initData!=='string'||!body.initData||body.initData.length>8192)return reply({error:'Invalid Telegram authentication'},401);
    let id;
    try{id=String(validateTelegramInitData(body.initData).user.id);}catch{return reply({error:'Invalid Telegram authentication'},401);}
    const stage=body.stage;
    if(!Number.isInteger(stage)||stage<5||stage>12)return reply({error:'Invalid KYC stage'},400);
    const payload=newKycStarsPayload(id);
    const order=await kycStarsRpc('issue',{id,payload,stage});
    if(order?.outcome==='closed')return reply({error:'KYC payments are not open yet'},403);
    if(order?.outcome!=='issued')return reply({error:'KYC stage unavailable'},409);
    // Older clients omit the quote. New clients must see the current price
    // before Telegram opens, including a renewal across a term boundary.
    if(body.quotedStars!==undefined && body.quotedStars!==order.amount)
      return reply({error:'Price changed. Refresh the stage before paying.'},409);
    const invoiceLink=await createKycInvoice(payload,order.amount,stage);
    return reply({success:true,invoiceLink,stars:order.amount,stage});
  }catch{return reply({error:'KYC checkout unavailable'},503);}
}
