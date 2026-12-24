-- v55: Category on receipts.
--
-- Receipts and expenses are the two sides of spend tracking: receipts are
-- the evidence (image/PDF + parsed line items + total + project tag),
-- expenses are the manual ledger (date + amount + category + optional
-- project tag). Expenses already carry a category (Materials, Labor,
-- Subcontractor, Transport, Shop Supplies, Tools/Equipment, Admin, Other);
-- receipts did not, so a photographed Home Depot run could not be
-- categorized the same way an expense row could.
--
-- Adds a plain text `category` column to receipts so the phone scanner can
-- tag each receipt with the same category set the Expenses page uses. No
-- enum constraint — the picker enforces the list and bad data stays easy
-- to repair in place.
--
-- Idempotent — safe to re-run.

alter table public.receipts
  add column if not exists category text;
