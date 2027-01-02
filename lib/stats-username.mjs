// Only call with validateTelegramInitData's result and the corresponding existing row.
// A long-lived app may bootstrap repeatedly with an old signed Telegram profile.
export async function refreshStatsUsername(db, telegram, current) {
  const age = Math.floor(Date.now() / 1000) - telegram.authDate;
  if (!Number.isSafeInteger(age) || age < 0 || age > 120) return current;
  const name = telegram.user.username;
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_]{1,32}$/.test(name) || name === current) return current;

  try {
    const update = db.from('users').update({username: name})
      .eq('telegram_id', String(telegram.user.id));
    // Never overwrite a concurrent change between reading the profile and saving it.
    const guarded = current == null ? update.is('username', null) : update.eq('username', current);
    const {data, error} = await guarded.select('username').maybeSingle()
      .abortSignal(AbortSignal.timeout(2000));
    if (!error && data?.username === name) return name;
  } catch { /* Profile refresh is optional for app startup. */ }
  return current;
}
