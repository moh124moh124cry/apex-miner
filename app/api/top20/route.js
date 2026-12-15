import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabase-admin';
import { validateTelegramInitData } from '../../../lib/telegram-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TOP_LIMIT = 100;
const SNAPSHOT_FIELDS = 'month_start, created_at, top20';
// Only the December snapshot made by the previous 20-place release needs rebuilding.
// Keep the stored table and column names for compatibility.
const LEGACY_MONTH = '2026-12-01';
const LEGACY_CUTOFF = '2026-12-15T23:02:14.000Z';

function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function currentAlgiersMonth() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Algiers', year: 'numeric', month: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === 'year').value;
  const month = parts.find((part) => part.type === 'month').value;
  return `${year}-${month}-01`;
}

export async function POST(request) {
  try {
    const body = await request.json();
    const telegram = validateTelegramInitData(body?.initData);
    const telegramId = String(telegram.user.id);
    const { data: member, error: memberError } = await supabaseAdmin
      .from('users').select('telegram_id').eq('telegram_id', telegramId).maybeSingle();
    if (memberError) return reply({ error: 'Database unavailable' }, 500);
    if (!member) return reply({ error: 'Member not found' }, 403);

    const monthStart = currentAlgiersMonth();
    let { data: snapshot, error: snapshotError } = await supabaseAdmin
      .from('apxn_monthly_top20_snapshots')
      .select(SNAPSHOT_FIELDS)
      .eq('month_start', monthStart).maybeSingle();

    if (snapshotError) {
      console.error('Top 100 snapshot read failed', snapshotError.code);
      return reply({ error: 'Leaderboard unavailable' }, 500);
    }

    const refreshLegacy = snapshot && monthStart === LEGACY_MONTH
      && Date.parse(snapshot.created_at) < Date.parse(LEGACY_CUTOFF)
      && Array.isArray(snapshot.top20) && snapshot.top20.length === 20;

    if (!snapshot || refreshLegacy) {
      const { data: users, error: usersError } = await supabaseAdmin
        .from('users').select('first_name, country, balance')
        .order('balance', { ascending: false })
        .order('telegram_id', { ascending: true }).limit(TOP_LIMIT);
      if (usersError) {
        console.error('Top 100 ranking failed', usersError.code);
        return reply({ error: 'Leaderboard unavailable' }, 500);
      }
      const top20 = (users || []).map((user, index) => ({
        rank: index + 1,
        // Display first name only. Never include Telegram @username.
        name: String(user.first_name || 'APXN Miner').trim().slice(0, 50) || 'APXN Miner',
        country: /^[A-Z]{2}$/.test(String(user.country || '').toUpperCase())
          ? String(user.country).toUpperCase() : '',
        points: Number(user.balance || 0),
      }));
      const snapshots = supabaseAdmin.from('apxn_monthly_top20_snapshots');
      // Match the old timestamp so competing requests cannot overwrite the new snapshot.
      const save = refreshLegacy
        ? snapshots.update({ top20, created_at: new Date().toISOString() })
          .eq('month_start', monthStart).eq('created_at', snapshot.created_at)
        : snapshots.insert({ month_start: monthStart, top20 });
      const { data: saved, error: saveError } = await save.select(SNAPSHOT_FIELDS).maybeSingle();
      if (saveError && saveError.code !== '23505') {
        console.error('Top 100 snapshot save failed', saveError.code);
        return reply({ error: 'Leaderboard unavailable' }, 500);
      }
      if (saved) {
        snapshot = saved;
      } else {
        const { data: existing, error: existingError } = await supabaseAdmin
          .from('apxn_monthly_top20_snapshots')
          .select(SNAPSHOT_FIELDS)
          .eq('month_start', monthStart).single();
        if (existingError) return reply({ error: 'Leaderboard unavailable' }, 500);
        snapshot = existing;
      }
    }

    return reply({ success: true, month: monthStart.slice(0, 7),
      updatedAt: snapshot.created_at,
      users: Array.isArray(snapshot.top20) ? snapshot.top20 : [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const authError = /Telegram|BOT_TOKEN|Expired|signature|init data/i.test(message);
    if (!authError) console.error('Top 100 request failed', message);
    return reply({ error: authError ? 'Invalid Telegram authentication' : 'Request failed' }, authError ? 401 : 500);
  }
}

