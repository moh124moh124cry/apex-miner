// REPLACE EXACT FILE: app/api/ambassador/route.js
// APXN Ambassador verification: server-side, no app/page.js changes.
// Name: verify on every request, auto-activate on confirmed APXN, revoke conditional rewards on confirmed removal.
// Photo: inspect the current Telegram profile photo on each request.
// Confirming the APXN logo needs APXN_APPROVED_LOGO_PHOTO_UNIQUE_IDS.
// Never accept an arbitrary Telegram profile photo as the APXN logo.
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

async function rpcPhoto(id, matches = null, observed = null, activate = false) {
  const { data, error } = await supabaseAdmin.rpc('apxn_photo_sync', {
    p_id: id,
    p_matches: matches,
    p_observed_at: observed,
    p_activate: activate,
  });
  if (error || !data) throw new Error('PHOTO_DATABASE_UNAVAILABLE');
  return data;
}

async function telegramProfilePhoto(id) {
  if (!process.env.BOT_TOKEN) return { type: 'unavailable' };
  const observed = new Date().toISOString();
  try {
    const controller = AbortSignal.timeout(7000);
    const url = `https://api.telegram.org/bot${process.env.BOT_TOKEN}/getUserProfilePhotos`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: Number(id), offset: 0, limit: 1 }),
      signal: controller,
      cache: 'no-store',
    });
    const body = await res.json();
    if (!res.ok || !body.ok || !body.result || !Number.isInteger(body.result.total_count)) {
      return { type: 'unavailable' };
    }
    if (body.result.total_count === 0) return { type: 'missing', observed };
    const sizes = body.result.photos?.[0];
    if (!Array.isArray(sizes) || sizes.length === 0) return { type: 'unavailable' };
    const largest = sizes[sizes.length - 1];
    const uniqueId = String(largest?.file_unique_id || '');
    if (!uniqueId) return { type: 'unavailable' };
    // Optional explicit Telegram file identity allowlist for a *verified* APXN logo.
    // IMPORTANT: This is NOT visual matching: different Telegram uploads may have
    // different file_unique_id values. Do not configure without verified reference IDs.
    const known = String(process.env.APXN_APPROVED_LOGO_PHOTO_UNIQUE_IDS || '')
      .split(',').map(s => s.trim()).filter(Boolean);
    if (known.length === 0) return { type: 'unknown', observed };
    return { type: known.includes(uniqueId) ? 'approved' : 'different', observed };
  } catch {
    return { type: 'unavailable' };
  }
}

export async function POST(request) {
  let id, body;
  try {
    body = await request.json();
    const initData = body?.initData;
    if (typeof initData !== 'string' || !initData || initData.length > 8192) {
      return response({ error: 'Invalid Telegram authentication' }, 401);
    }
    id = String(validateTelegramInitData(initData).user.id);
  } catch {
    return response({ error: 'Invalid Telegram authentication' }, 401);
  }

  try {
    // Always verify the name when the app requests status; the original helper
    // otherwise waits up to 24 h and cannot detect an earlier name removal.
    // activate=true also allows the boost to start automatically after adding APXN.
    const name = await refreshAmbassador(id, true);

    // Read photo status first. Telegram outages must NEVER be counted as removal.
    let photo = await rpcPhoto(id);
    let photoUnavailable = false;
    let photoMessage = '';
    const shouldCheck = true; // Refresh the current Telegram photo on each authenticated status request.
    if (shouldCheck) {
      const result = await telegramProfilePhoto(id);
      if (result.type === 'missing') {
        // Telegram confirms there is no visible profile photo: revoke just the
        // photo bonus and its conditional credited points, not name/badge/base.
        photo = await rpcPhoto(id, false, result.observed, false);
        photoMessage = 'APXN profile photo removed. Conditional photo bonus revoked.';
      } else if (result.type === 'approved') {
        photo = await rpcPhoto(id, true, result.observed, true);
        photoMessage = 'APXN photo verified.';
      } else if (result.type === 'different') {
        photo = await rpcPhoto(id, false, result.observed, false);
        photoMessage = 'A different Telegram profile photo was detected.';
      } else {
        photoUnavailable = true;
        photoMessage = result.type === 'unknown'
          ? 'Photo detected, but logo identity could not be confirmed. Existing rewards were not removed.'
          : 'Telegram photo verification temporarily unavailable. No photo rewards were removed.';
      }
    }

    // Name verification may alter balance; photo verification may alter it again.
    // Return the authoritative current DB balance after both operations.
    const { data: user, error } = await supabaseAdmin.from('users')
      .select('balance').eq('telegram_id', id).single();
    if (error || !user) throw new Error('BALANCE_UNAVAILABLE');

    return response({
      success: true,
      ...name,
      balance: user.balance,
      changed: Boolean(name.changed || photo.changed),
      photo: { ...photo, photoMessage },
      photoUnavailable,
    });
  } catch {
    return response({ error: 'Ambassador service temporarily unavailable' }, 503);
  }
}
