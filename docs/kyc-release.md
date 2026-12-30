# KYC and Green Badge release, 2027-01-01 Africa/Algiers

Draft for operator review only. Nothing in this file runs on build, deploy or migration.
Do not run the authorization step until the owner approves this release and payment
readiness independently. No new timer service, scheduled writes or client authority.

## Preconditions

* Confirm the target project and sign off Telegram test-environment checkout, late and duplicate callbacks,
  refund reconciliation, concurrent last-stock behavior and load within the pre-checkout deadline.
  Resolve product decisions on benefits and expiry. Confirm the deployed Worker and webhook destination.
* Inspect the live definitions of apxn_kyc_membership_action, apxn_kyc_finish, apxn_kyc_stars,
  apxn_kyc_invitation_tick, apxn_badge_order and apxn_badge_reserve. All admission paths must check
  both flags and database time against opens_at. Confirm apxn_kyc_mining_settle checks enabled and
  opens_at. Confirm the invitation tick is scheduled once every five minutes, 150 per 259200 seconds.
  Do not rerun historical SQL files. The quota in production is already 150.
* Inspect any independent writers and existing reserved payments. Stop if there are conflicting schedules,
  pending transactions or unexpected settings. Take the control row version from this read-only review.
  Treat an intervening edit, even an edit back to the same values, as a new decision.

```sql
SELECT clock_timestamp() AS database_time, opens_at, enabled, payments_enabled,
       xmin::text AS reviewed_revision,
       enabled AND payments_enabled AND now() >= opens_at AS admitting_new_orders
FROM public.apxn_kyc_mining_control WHERE singleton IS TRUE;
```

## One-time authorization template, NOT a migration

Only after separate approval, during the last 24 hours before launch, a privileged
operator can replace the placeholder ONCE using the previously reviewed revision.
Never generate the revision automatically. As supplied the template matches no row.
This arms BOTH flags in advance. Admission still requires the fixed server timestamp.
If flags must stay false right up to midnight, do not use this pre-arm procedure.
No stored job will turn them on later. Never move opens_at to force an opening.

```sql
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
UPDATE public.apxn_kyc_mining_control
SET enabled = true, payments_enabled = true
WHERE singleton IS TRUE
  AND xmin::text = '<APPROVED_REVISION>'
  AND enabled IS FALSE AND payments_enabled IS FALSE
  AND opens_at = timestamptz '2026-12-31 23:00:00+00'
  AND clock_timestamp() >= opens_at - interval '24 hours'
  AND clock_timestamp() < opens_at
RETURNING opens_at, enabled, payments_enabled, xmin::text AS armed_revision;
-- Check exactly one row, date, flags and revision. The safe default is to abort.
ROLLBACK;
```

For the approved real operation only, execute interactively and replace the final
rollback with COMMIT after inspection. Zero rows means stop and reread. Never
repeat with a fresh revision without new authorization. Under concurrent changes
the row version and flags must still match. A missed window stays closed and
requires a separate late-release decision. Preserve the returned armed revision.

The database gates use transaction start time. A transaction begun before the
deadline remains closed. The first eligible request at or after 23:00 UTC can
enter. The invitation job can lag by one scheduling interval. Avoid calling status
RPCs for verification because they can complete memberships.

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
