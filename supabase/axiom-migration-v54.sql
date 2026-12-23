-- v54: Auditable sign-off on invoices.
--
-- The customer-facing /pay/:id page now presents a sign-off before Pay that
-- the client fills in with their typed name. The signature attests to three
-- things at a specific amount: the design/work delivered, the pricing on the
-- invoice, and the processing fee for the method they picked (which the
-- client assumes — the fee is added to their total, not absorbed by RELIC).
-- Before the Stripe session opens, /api/pay-invoice writes this record so we
-- always have proof of what the client agreed to, even if the payment itself
-- never completes.
--
-- Idempotent — safe to re-run.

alter table public.invoices
  add column if not exists signed_name text,
  add column if not exists signed_at timestamptz,
  add column if not exists signed_amount numeric,
  add column if not exists signed_method text;

-- An invoice can be re-signed if the client picks a different method before
-- paying (fee differs), so no uniqueness here — only one signature per row
-- at a time, overwritten on method change.
