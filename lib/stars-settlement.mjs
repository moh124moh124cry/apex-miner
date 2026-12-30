// The database owns charge deduplication and delivery. Never infer failure
// from a timeout or a client callback and never refund an unknown outcome.
export async function settleStars({ telegram, userId, charge, deliver, recordRefund }) {
  if (typeof charge !== 'string' || !charge.trim() || charge.length > 256) {
    throw new Error('Invalid Stars receipt');
  }
  const result = await deliver();
  if (result?.outcome === 'delivered' || result?.outcome === 'refunded') return true;
  if (result?.outcome !== 'refund_required') {
    throw new Error('Stars payment requires reconciliation');
  }

  try {
    const confirmed = await telegram.callApi('refundStarPayment', {
      user_id: userId,
      telegram_payment_charge_id: charge,
    }, { signal: AbortSignal.timeout(7000) });
    if (confirmed !== true) throw new Error('Refund not confirmed');
  } catch (error) {
    // A prior refund may have succeeded before its database acknowledgement.
    // Require a structured Telegram rejection for this exact receipt.
    const response = error?.response;
    if (response?.error_code !== 400 ||
        !/^(?:Bad Request: )?(?:CHARGE_ALREADY_REFUNDED|payment has already been refunded)\.?$/i.test(response.description)) {
      throw new Error('Stars refund not confirmed');
    }
  }

  // These writes are idempotent. Retry only the acknowledgement, never the
  // external refund, if the first database response was lost.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (await recordRefund() === true) return true;
      break;
    } catch {
      if (attempt === 1) break;
    }
  }
  // The webhook returns 500 for redelivery. Do not acknowledge an unresolved charge.
  throw new Error('Stars refund recording failed');
}
