-- Actual production dates on projects. The existing start_date / due_date
-- stay as planning / estimated dates (set at estimator time). The new actual
-- dates are what the production team enters as the build really starts and
-- finishes -- and are what drive the WR Hub status transitions (Ready for
-- production -> In production -> Complete) and the Nexus 2.0 build.scheduled /
-- build.complete publishes.
alter table public.custom_work
  add column if not exists actual_start date,
  add column if not exists actual_end date;
