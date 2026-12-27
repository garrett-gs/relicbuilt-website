-- v56: Nexus 2.0 handoff — new columns on wallflower_work_orders + a
-- processed_events table for webhook idempotency.
--
-- Nexus 2.0 is Wallflower's rewritten app. It calls Axiom via a signed
-- webhook (HMAC-SHA256) with a shared secret, and Axiom calls back the
-- same way. Each event carries a stable event_id; Nexus retries non-2xx
-- up to 20 times at 10-minute intervals, so Axiom must dedupe.
--
-- New columns on wallflower_work_orders (all nullable so old rows survive):
--   nexus_id          text, UNIQUE — Nexus's stable id for the request.
--                     Also the idempotency key for request.* events on our
--                     side. Indexed for the webhook's lookup path.
--   source            text — "nexus" (legacy intake) or "nexus2" (new).
--   origin            text — "quote" | "inventory" | "builds_page", the
--                     WR-side surface that produced the request.
--   size_text         text — free-form size ("8' tall, 4' wide").
--   add_to_inventory  boolean — on build.complete, create a Nexus inventory
--                     item from the finished build.
--   inventory_category text — category NAME (not id) for the created item.
--                     Only populated when add_to_inventory is true.
--   repair_of         jsonb — {nexus_item_id, name} when the request is
--                     repair work on an existing Nexus inventory item.
--   more_of           jsonb — {nexus_item_id, name} when the request is to
--                     bulk-build more of an existing Nexus inventory item.
--                     On build.complete Nexus bumps that item's count by
--                     quantity instead of creating a new one.
--   event_ref         jsonb — {nexus_event_id, title, event_number,
--                     event_date, venue, occasion} when a WR event is
--                     attached (quote-origin requests, mostly). event_date
--                     and venue are also mirrored into the top-level columns
--                     for display.
--
-- The mutual exclusivity of add_to_inventory / repair_of / more_of is
-- enforced on the Nexus side at request time (the webhook also rejects with
-- 422 if more than one shows up); no DB constraint for now, to keep
-- backfills and manual fixes easy.
--
-- New table processed_events: one row per handled inbound event_id. The
-- webhook writes before applying effects — a duplicate id short-circuits
-- to 200 {duplicate: true}.
--
-- Idempotent — safe to re-run.

alter table public.wallflower_work_orders
  add column if not exists nexus_id text,
  add column if not exists source text,
  add column if not exists origin text,
  add column if not exists size_text text,
  add column if not exists add_to_inventory boolean not null default false,
  add column if not exists inventory_category text,
  add column if not exists repair_of jsonb,
  add column if not exists more_of jsonb,
  add column if not exists event_ref jsonb;

-- Unique only when set, so old rows (nexus_id NULL) are fine.
create unique index if not exists wallflower_work_orders_nexus_id_key
  on public.wallflower_work_orders (nexus_id)
  where nexus_id is not null;

create table if not exists public.processed_events (
  event_id uuid primary key,
  event_type text not null,
  received_at timestamptz not null default now()
);
