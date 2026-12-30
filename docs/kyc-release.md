# KYC and Green Badge opening at 2027-01-01 00:00 UTC (01:00 Algeria)

The approved one-shot is in docs/preflight/utc-launch.sql. Never replay it.
Both switches stay false until pg_cron runs at the deadline in GMT. This
is a scheduled transaction, so allow for scheduler and commit latency.
The first successful run removes itself even if the control row changed.
Failed transactions can retry each minute during the first hour only.
After a missed hour keep closed pending review. An administrator update
to the row invalidates the scheduled revision, even with unchanged values.
Existing invitation ticks run every five minutes, up to 150 per 72 hours.
A client may need to refresh. Telegram test-bot validation remains outstanding.

Check the current control row, job, and cron.job_run_details after launch.
Never replay historical migrations or call a membership RPC as a health check.

```sql
SELECT now(),opens_at,enabled,payments_enabled,xmin::text FROM public.apxn_kyc_mining_control;
SELECT jobid,active,schedule FROM cron.job WHERE jobname='apxn_launch_20270101_utc';
```

To cancel before launch, update both flags to false with the reviewed
revision in the guarded update below (omit the payments_enabled IS TRUE
condition), then unschedule the named job if present in the same transaction.
Keep the corrected UTC date. Verify disabled state and job absence.

## Emergency stop and rollback

Recheck the control row. Use the reviewed current revision to avoid overwriting
a newer admin decision. If zero rows change, escalate immediately for a fresh
read and owner decision. No automatic re-enable exists in this procedure.

```sql
UPDATE public.apxn_kyc_mining_control
SET payments_enabled = false
WHERE singleton IS TRUE AND xmin::text = '<CURRENT_REVIEWED_REVISION>'
  AND payments_enabled IS TRUE
RETURNING enabled, payments_enabled, opens_at, xmin::text;
```

This stops new orders, reservations and invitations while preserving enabled
for earned speed settlement. To disarm fully before launch, set both flags false
in the same guarded update instead. After launch a full shutdown can affect
earned mining settlement. Do not reverse balances or completed sales. Reconcile
in-flight orders: a previously reserved badge can still deliver, while a new
KYC paid callback with the gate closed can require a refund. Preserve the
webhook and its original charge identifiers. Never replay a charge as a new order.

## Verification

Repeat the initial read before and after the boundary. Check batch 0 and counts
after the five-minute tick, webhook latency, delivery failures and pending refunds.
Do not infer payment readiness from the client countdown.

```sql
SELECT batch_no, issued_at, invitations FROM public.apxn_kyc_invitation_batches
ORDER BY batch_no DESC LIMIT 3;
SELECT 'kyc' AS flow, outcome, count(*), min(received_at)
FROM public.apxn_kyc_star_payments GROUP BY outcome
UNION ALL
SELECT 'badge', outcome, count(*), min(received_at)
FROM public.apxn_badge_payments GROUP BY outcome;
```

For refund_required or webhook errors, reconcile Telegram receipts against
the matching order and charge before acting. Never mark an uncertain refund
complete. Preserve pending rows for manual review if redelivery stops.
For app rollback use the previous verified Worker version, independently of
the control row. No schema rollback or migration is required by this patch.

## Queued requests and stop verification

Before authorization, review preflight/recheck.sql on a matching PostgreSQL 17.6
staging copy. During an exclusive DDL window with both flags false, verify
function owners, signatures, privileges, search paths and the four expected
bodies. Apply only after separate release approval. Unexpected bodies abort
the transaction. Confirm both flags still false, compare definitions and test
as the actual service role. Avoid rerunning archived SQL.

The second check rejects work that waited on advisory locks across an emergency
stop under READ COMMITTED. Work past its final check may still finish. Drain and
reconcile in-flight receipts and invitation batches. This is not a cancellation
of previously confirmed sales. For rollback, close admission first, drain,
then use preflight/rollback.sql under the same safeguards. It restores the
prior four function bodies including their prior queue behavior. Keep closed
until independently verified. Neither file updates control flags.
