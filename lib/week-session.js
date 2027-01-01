import { supabaseAdmin } from './supabase-admin';

// Only call after Telegram signature verification. Repeated bootstrap refreshes
// belong to the original signed app opening, not to a new day.
export async function recordWeekSession(telegram, wallet = false) {
  try {
    const { error } = await supabaseAdmin.rpc('apxn_week_session', {
      p_id: String(telegram.user.id), p_auth: telegram.authDate, p_wallet: wallet,
    }).abortSignal(AbortSignal.timeout(1800));
    if (!error) return;
  } catch { /* A telemetry failure must never block app access. */ }
  console.warn('Weekly activity unavailable');
}
