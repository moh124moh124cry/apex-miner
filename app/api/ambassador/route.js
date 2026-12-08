// REPLACE: app/api/ambassador/route.js
// Branch: cloudflare-migration
// Photo verification and photo reward mutations belong exclusively to
// worker/apxn-photo.js (called by worker/index.js before this route).
// This route handles name verification and reads the authoritative balance.
import { NextResponse } from 'next/server';
import { validateTelegramInitData } from '../../../lib/telegram-auth';
import { refreshAmbassador } from '../../../lib/apxn-ambassador';
import { supabaseAdmin } from '../../../lib/supabase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const response = (data, status = 200) => NextResponse.json(data, {
  status,
  headers: { 'Cache-Control': 'no-store' },
});

export async function POST(request) {
  let id;
  let verifyName = false;
  try {
    const body = await request.json();
    const initData = body?.initData;
    if (typeof initData !== 'string' || !initData || initData.length > 8192) {
      return response({ error: 'Invalid Telegram authentication' }, 401);
    }
    id = String(validateTelegramInitData(initData).user.id);
    verifyName = body.activate === true;
  } catch {
    return response({ error: 'Invalid Telegram authentication' }, 401);
  }

  try {
    // Passive status reads may reuse a still-valid result. Explicit name
    // verification and the separate pre-mining settlement check never do.
    const name = await refreshAmbassador(id, true, { reuseValidVerification: !verifyName });

    // Never grant or revoke photo rewards here. In Cloudflare the worker
    // has already checked the photo, when required, against /logo2.png.
    // Read the balance after both the worker and the name verification.
    const { data: user, error } = await supabaseAdmin.from('users')
      .select('balance').eq('telegram_id', id).single();
    if (error || !user) throw new Error('BALANCE_UNAVAILABLE');

    // The existing worker adds the authoritative photo status and merges
    // its changed flag into this response. A direct call without that
    // middleware cannot activate or revoke photo rewards.
    return response({
      success: true,
      ...name,
      balance: user.balance,
      changed: Boolean(name.changed),
      photo: null,
      photoUnavailable: true,
    });
  } catch {
    return response({ error: 'Ambassador service temporarily unavailable' }, 503);
  }
}
