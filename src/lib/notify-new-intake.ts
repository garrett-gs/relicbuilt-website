// New-intake notifier. Any new estimate request or Wallflower work order that
// lands in Axiom fires an immediate email to the owner so nothing inbound is
// missed. Work orders also land on the Wallflower Hub; website requests surface
// through this alert (and, going forward, as Lead Relics).
//
// NOTE: this used to also create a high-priority task per intake so the
// daily-task-digest cron would nag until it was marked done. That machinery
// (the deprecated Tracker) was retired — it piled up ~120 never-cleared tasks
// and a daily email — so task creation and the digest cron are both gone. Only
// the instant owner alert remains.
//
// Best-effort by contract: callers wrap nothing — every failure here is caught
// and logged, and never blocks the intake it was triggered from.

import { axiomAdmin } from "@/lib/axiom-admin";
import { AXIOM_URL } from "@/lib/axiom-url";

// Owner alert address — Garrett wants every new request to hit this inbox
// directly, on top of the daily digest.
const ALERT_EMAIL = "garrett@wallflower-relic.com";

export type IntakeKind = "estimate_request" | "work_order";

export interface NewIntakeInput {
  kind: IntakeKind;
  /** Short headline — item name, project name, or requester name. */
  title: string;
  clientName?: string | null;
  clientEmail?: string | null;
  clientPhone?: string | null;
  /** Free-text detail — description, scope, message, etc. */
  summary?: string | null;
}

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const LABEL: Record<IntakeKind, string> = {
  estimate_request: "Estimate Request",
  work_order: "Work Order",
};

/**
 * Fire the owner alert + create the daily-reminder task for a new intake.
 * Resolves its own service-role client and settings — callers just describe
 * what came in. Returns a small result for logging; never throws.
 */
export async function notifyNewIntake(input: NewIntakeInput): Promise<{ emailed: boolean }> {
  const result: { emailed: boolean } = { emailed: false };
  try {
    const supabase = axiomAdmin();

    const { data: settings } = await supabase
      .from("settings")
      .select("biz_name")
      .limit(1)
      .single();
    const bizName = settings?.biz_name || "Wallflower RELIC";

    const label = LABEL[input.kind];
    // Where the owner goes to act on it. Work orders live on the Wallflower
    // Hub; website estimate requests don't have a home record yet (Stage 2
    // turns them into Lead Relics), so they point at the Relics board. All
    // Axiom URLs live on axiom.relicbuilt.com.
    const actionPath = input.kind === "work_order" ? "/axiom/wallflower" : "/axiom/projects";
    const actionUrl = `${AXIOM_URL}${actionPath}`;

    const contactBits = [
      input.clientName ? `Client: ${input.clientName}` : "",
      input.clientEmail ? `Email: ${input.clientEmail}` : "",
      input.clientPhone ? `Phone: ${input.clientPhone}` : "",
    ].filter(Boolean);

    // Immediate owner alert email — the one notification per intake.
    const resendKey = process.env.RESEND_API_KEY;
    if (resendKey) {
      const contactRows = contactBits
        .map(
          (b) =>
            `<tr><td style="padding:4px 0;color:#555;font-size:13px;">${esc(b)}</td></tr>`
        )
        .join("");
      const html = `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#111;background:#fff;">
  <div style="padding:18px 28px;border-bottom:3px solid #5b642e;">
    <img src="https://axiom.relicbuilt.com/relic-shield-gold.png" alt="${esc(bizName)}" style="width:220px;max-width:60%;height:auto;display:block;" />
  </div>
  <div style="padding:28px;">
    <p style="margin:0 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:0.14em;color:#888;">New ${esc(label)}</p>
    <h2 style="margin:0 0 16px;font-size:20px;color:#111;">${esc(input.title)}</h2>
    ${contactRows ? `<table style="width:100%;border-collapse:collapse;margin-bottom:16px;">${contactRows}</table>` : ""}
    ${input.summary ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#333;white-space:pre-wrap;">${esc(input.summary)}</p>` : ""}
    <p style="margin:0 0 20px;font-size:13px;color:#777;">Open Axiom to start a Relic for this${input.kind === "work_order" ? " from the Wallflower Hub" : ""}.</p>
    <a href="${actionUrl}" style="display:inline-block;background:#5b642e;color:#0a0a0a;padding:12px 24px;text-decoration:none;font-weight:bold;letter-spacing:0.06em;font-size:13px;text-transform:uppercase;">
      Open in Axiom →
    </a>
  </div>
</div>`.trim();

      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `${bizName} <notifications@relicbuilt.com>`,
          to: [ALERT_EMAIL],
          subject: `New ${label} — ${input.title}`,
          html,
          reply_to: input.clientEmail || undefined,
        }),
      });
      result.emailed = r.ok;
      if (!r.ok) console.error("[notify-new-intake] email failed:", r.status, await r.text().catch(() => ""));
    }
  } catch (e) {
    console.error("[notify-new-intake] fatal:", e);
  }
  return result;
}
