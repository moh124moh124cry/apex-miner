// Only the passive status endpoints may reuse an existing verification.
export function isCurrentAmbassadorVerification(status, now = Date.now()) {
  return status?.active === true && Date.parse(status.verifiedUntil ?? '') > now;
}

// Retry unavailable verifications after expiry without running the UI clock as a poll.
export function nextAmbassadorVerificationDelay(status, now = Date.now()) {
  const expiries = [status, status?.photo]
    .filter((value) => value?.active === true)
    .map((value) => Date.parse(value.verifiedUntil ?? ''))
    .filter(Number.isFinite);
  return expiries.length ? Math.max(0, Math.min(...expiries) - now) : null;
}
