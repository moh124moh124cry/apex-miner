import { validateTelegramInitData } from '../../../../lib/telegram-auth';
import { auto7Rpc, createAuto7Invoice, newAuto7Payload, AUTO7_PRICE } from '../../../../lib/auto7';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
const errors={
  ALREADY_ACTIVE:['Auto 7D is already active.',409],
  UNAVAILABLE:['Auto 7D checkout is temporarily unavailable.',503],
  TRY_LATER:['Please wait and try again.',429],
  USER_NOT_FOUND:['Open the APXN app and finish registration first.',404],
};
export async function POST(request) {
  let data;
  try { data=await request.json(); } catch { return reply({error:'Invalid request.'},400); }
  if (typeof data?.initData!=='string' || !data.initData || data.initData.length>8192) return reply({error:'Open APXN inside Telegram.'},401);
  if (!['status','invoice'].includes(data.action)) return reply({error:'Invalid action.'},400);
  let id;
  try {
    id=String(validateTelegramInitData(data.initData).user.id);
    if (!/^[1-9][0-9]{0,15}$/.test(id)) throw new Error();
  } catch { return reply({error:'Open APXN inside Telegram and try again.'},401); }
  try {
    const payload=data.action==='invoice'?newAuto7Payload(id):null;
    const stat=await auto7Rpc('apxn_auto7_order',{p_telegram_id:id,p_payload:payload});
    if (stat?.ok!==true) {
      const [error,status]=errors[stat?.code]??['Auto 7D is unavailable.',503];
      return reply({error},status);
    }
    if (payload) return reply({invoiceLink:await createAuto7Invoice(payload),price:AUTO7_PRICE});
    return reply({available:stat.available,active:stat.active,endsAt:stat.endsAt,lastActivityAt:stat.lastActivityAt,price:AUTO7_PRICE});
  } catch { return reply({error:'Auto 7D is temporarily unavailable. Please try again.'},503); }
}
