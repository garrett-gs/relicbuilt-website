import { redirect } from "next/navigation";

// The Tracker is retired. It auto-created a high-priority task for every web
// inquiry / Nexus work order and emailed a daily digest of them, which piled up
// and never cleared. Task creation and the digest cron were removed; new intake
// now surfaces as an instant alert email (and, going forward, as Lead Relics on
// the Relics board). Any old /axiom/tracker link lands on the Dashboard.
export default function TrackerRedirect() {
  redirect("/axiom/dashboard");
}
