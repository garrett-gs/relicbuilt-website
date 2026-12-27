-- Phase 2 of the estimate/proposal restructure: the client-facing
-- proposal lives on custom_work (the Relic). Add the missing fields
-- so everything a client sees can be composed from the Proposal tab,
-- and move the sales-notes log over too.

alter table public.custom_work
  add column if not exists proposal_documents jsonb,
  add column if not exists proposal_cover_image_url text,
  add column if not exists proposal_final_drawing_url text,
  add column if not exists proposal_schedule jsonb,
  add column if not exists proposal_sent_at timestamptz,
  add column if not exists proposal_expires_at date,
  add column if not exists proposal_deposit_percent numeric,
  add column if not exists proposal_notes text,
  add column if not exists proposal_terms text,
  add column if not exists sales_notes jsonb;

-- Backfill from each Relic's linked estimate so nothing authored on the
-- old estimator side gets lost. Only fills where the Relic's own value
-- is still null (idempotent).
update public.custom_work cw
set
  proposal_documents = coalesce(cw.proposal_documents, e.proposal_documents),
  proposal_cover_image_url = coalesce(cw.proposal_cover_image_url, e.proposal_cover_image_url),
  proposal_final_drawing_url = coalesce(cw.proposal_final_drawing_url, e.proposal_final_drawing_url),
  proposal_schedule = coalesce(cw.proposal_schedule, e.proposal_schedule),
  proposal_sent_at = coalesce(cw.proposal_sent_at, e.proposal_sent_at),
  proposal_expires_at = coalesce(cw.proposal_expires_at, e.proposal_expires_at::date),
  sales_notes = coalesce(cw.sales_notes, e.sales_notes)
from public.estimates e
where e.custom_work_id = cw.id
  and e.change_order_for_id is null;
