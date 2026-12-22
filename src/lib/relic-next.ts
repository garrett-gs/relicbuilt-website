/**
 * What a Relic needs next, worked out from what is already saved.
 * First match wins. `needsYou` ones show as a "Needs you" chip and make up
 * the Need you count on the Relics list.
 */

export interface NextInput {
  status: "new" | "in_review" | "quoted" | "accepted" | "in_progress" | "complete";
  dueDate?: string | null;
  /** WR (Wallflower) work is paid in Nexus, so the money rules skip it. */
  relicWork: boolean;
  invoiceCount: number;
  /** Total invoiced minus paid, across this Relic's invoices. */
  invoiceBalance: number;
  estimate?: {
    status?: string | null;
    proposalStatus?: string | null;
    sentAt?: string | null;
    approvedAt?: string | null;
  } | null;
  poCount: number;
}

export interface NextStep {
  label: string;
  needsYou: boolean;
  /** Finished, but money still to collect: stays in Open. */
  collect: boolean;
}

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function relicNext(r: NextInput, now: Date = new Date()): NextStep {
  const today = ymd(now);
  const step = (label: string, needsYou = false, collect = false): NextStep => ({ label, needsYou, collect });
  const complete = r.status === "complete";

  if (!complete && r.dueDate && r.dueDate.slice(0, 10) < today) return step("Overdue", true);
  if (complete && r.relicWork && r.invoiceCount > 0 && r.invoiceBalance > 0.01) return step("Collect balance", true, true);
  if (complete && r.relicWork && r.invoiceCount === 0) return step("Send final invoice", true, true);
  if (complete) return step("Done");

  const approved =
    r.status === "accepted" || r.status === "in_progress" ||
    r.estimate?.proposalStatus === "approved" || r.estimate?.status === "accepted" || !!r.estimate?.approvedAt;

  // Pricing rules only apply before the work is approved.
  if (!approved) {
    const sent = r.estimate?.sentAt;
    if (sent) {
      const days = (now.getTime() - Date.parse(sent)) / DAY;
      return days >= 7 ? step("Follow up", true) : step("Waiting on client");
    }
    return step("Price it");
  }
  if (r.status === "in_progress") return step("In the shop");
  if (r.poCount === 0) return step("Order material");
  return step("Schedule");
}
