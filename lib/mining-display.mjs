// Display only. Settlement remains entirely server-side.
export function pendingExtras(snapshot, sessionEnd, now) {
  if (!snapshot || !sessionEnd) return 0;
  const start = Date.parse(snapshot.from);
  const end = Math.min(now, sessionEnd, start + 86400000);
  if (Date.parse(snapshot.until) !== sessionEnd || !(end > start)) return 0;

  const badgeStart = Math.max(start, Date.parse(snapshot.badge), Date.UTC(2026, 11, 1));
  let points = badgeStart < end ? (end - badgeStart) * 0.005 / 1000 : 0;
  // Split at each activation/expiry. Overlapping KYC speeds never stack.
  const periods = (snapshot.periods || []).map(([a,b,rate]) =>
    [Math.max(start,Date.parse(a)), Math.min(end,Date.parse(b)), Number(rate)]
  ).filter(([a,b,rate]) => b > a && rate > 0 && Number.isFinite(rate));
  const cuts = [...new Set(periods.flatMap(([a,b]) => [a,b]))].sort((a,b) => a-b);
  for (let i=1; i<cuts.length; i++) {
    const a = cuts[i-1], b = cuts[i];
    const rate = periods.reduce((max,[left,right,r]) =>
      left <= a && right >= b ? Math.max(max,r) : max, 0);
    points += (b-a) * rate / 1000;
  }
  return points;
}
