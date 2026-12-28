import { NextRequest, NextResponse } from "next/server";
import { axiomAdmin } from "@/lib/axiom-admin";
import { resolveEntityProfile } from "@/lib/entity-profile";

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Axiom's actual home. NEXT_PUBLIC_SITE_URL is the pay subdomain in this
// deploy (pay.wallflower-relic.com), so it cannot be used for deep links.
const AXIOM_URL = "https://axiom.relicbuilt.com";

function adminNotifyHtml(opts: {
  clientName: string;
  projectName: string;
  reason: string;
  projectId: string;
}) {
  const { clientName, projectName, reason, projectId } = opts;
  // RELIC wordmark rendered as styled text — the /brand/relic/wordmark.png
  // asset is actually the combined Wallflower RELIC logo and must not be
  // used in Axiom-originated email.
  return `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#222;">
  <div style="padding:20px 24px;border-bottom:3px solid #906a3a;margin-bottom:0;">
    <div style="font-family:Georgia,serif;font-size:26px;font-weight:bold;letter-spacing:0.18em;color:#1a1a17;">R E L I C</div>
    <div style="font-size:10px;letter-spacing:0.22em;color:#906a3a;margin-top:4px;text-transform:uppercase;">Architectural Furnishings &amp; Objects</div>
  </div>
  <div style="padding:24px;">
    <p style="font-size:11px;text-transform:uppercase;letter-spacing:.14em;color:#888;margin:0 0 6px;">Proposal — Changes Requested</p>
    <h2 style="margin:0 0 16px;font-size:20px;color:#111;">${esc(clientName)} asked for changes on ${esc(projectName)}</h2>
    <div style="background:#fff7e6;border:1px solid #f3dca7;padding:14px 18px;margin:0 0 20px;font-size:14px;color:#5a4a1b;line-height:1.6;">
      ${reason ? esc(reason).replace(/\n/g, "<br/>") : "<em>No message provided.</em>"}
    </div>
    <a href="${AXIOM_URL}/axiom/projects?project=${projectId}" style="display:inline-block;background:#906a3a;color:#fff;text-decoration:none;padding:11px 22px;font-size:13px;font-weight:bold;text-transform:uppercase;letter-spacing:.05em;">Open in Axiom →</a>
    <p style="font-size:12px;color:#aaa;margin-top:28px;">The proposal is marked <strong>declined</strong>. Revise it in the proposal tab, then click "Revise &amp; Resend" to re-open the client link.</p>
  </div>
</div>`;
}

export async function POST(req: NextRequest) {
  try {
    const { token, reason } = await req.json();
    if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 });

    const supabase = axiomAdmin();

    const { data: project, error } = await supabase
      .from("custom_work")
      .select("*")
      .eq("proposal_token", token)
      .single();

    if (error || !project) {
      return NextResponse.json({ error: "Proposal not found" }, { status: 404 });
    }

    // Guard: an already-approved proposal can't be reopened by a decline click.
    if (project.proposal_status === "approved") {
      return NextResponse.json({ error: "This proposal has already been approved." }, { status: 409 });
    }

    const trimmed = typeof reason === "string" ? reason.trim().slice(0, 4000) : "";
    const nowIso = new Date().toISOString();

    const { error: updErr } = await supabase
      .from("custom_work")
      .update({
        proposal_status: "declined",
        proposal_declined_at: nowIso,
        proposal_decline_reason: trimmed || null,
        updated_at: nowIso,
      })
      .eq("id", project.id);

    if (updErr) {
      console.error("[decline-proposal] update failed:", updErr);
      return NextResponse.json({ error: "Could not record your response. Please try again." }, { status: 500 });
    }

    // Activity log — surfaces in Recent Activity. Best-effort.
    try {
      await supabase.from("activity_log").insert({
        action: "declined",
        entity: "project",
        entity_id: project.id,
        label: `Changes requested on proposal: ${project.project_name}`,
        user_name: project.client_email || project.client_name || undefined,
        meta: { project_id: project.id, reason: trimmed || null },
      });
    } catch (e) {
      console.error("[decline-proposal] activity log failed:", e);
    }

    // Email notification. Best-effort.
    const resendKey = process.env.RESEND_API_KEY;
    if (resendKey) {
      try {
        const { data: settings } = await supabase
          .from("settings")
          .select("biz_email,team_members,relic_profile")
          .limit(1)
          .single();
        // Axiom is RELIC — every proposal notification goes out on the RELIC
        // profile. Wallflower RELIC is a Nexus concept, not an Axiom brand,
        // so we ignore the project's entity field here and force "relic".
        const profile = resolveEntityProfile("relic", settings);
        const teamMembers: Array<{ name: string; email: string; notifications?: { portal_updates?: boolean } }> =
          settings?.team_members || [];
        const recipients = new Set<string>();
        if (settings?.biz_email) recipients.add(settings.biz_email.trim());
        for (const m of teamMembers) {
          if (m.email && m.notifications?.portal_updates !== false) recipients.add(m.email.trim());
        }
        if (recipients.size === 0) recipients.add("garrett@relicbuilt.com");

        const html = adminNotifyHtml({
          clientName: project.client_name || "Client",
          projectName: project.project_name || "a project",
          reason: trimmed,
          projectId: project.id,
        });

        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: `${profile.fromName} <${profile.fromEmail}>`,
            to: Array.from(recipients),
            subject: `Changes requested — ${project.project_name || project.client_name || "proposal"}`,
            html,
            reply_to: project.client_email || undefined,
          }),
        });
      } catch (e) {
        console.error("[decline-proposal] email failed:", e);
      }
    }

    return NextResponse.json({
      ok: true,
      project_name: project.project_name,
      client_name: project.client_name,
    });
  } catch (err) {
    console.error("[decline-proposal] error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
