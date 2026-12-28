import { NextRequest, NextResponse } from "next/server";
import { axiomAdmin } from "@/lib/axiom-admin";
import { resolveEntityProfile } from "@/lib/entity-profile";

// GET /api/portal/proposal/<token> → the project proposal shown on /approve/<token>.
// (Approving goes through /api/approve-proposal.)

const FIELDS =
  "id,entity,project_name,client_name,client_email,quoted_amount,proposal_status,proposal_approved_at,proposal_declined_at,proposal_decline_reason,proposal_amendment,proposal_scope,proposal_cost_section,proposal_highlights,project_description,start_date,due_date";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const sb = axiomAdmin();
  const { data } = await sb.from("custom_work").select(FIELDS).eq("proposal_token", token).maybeSingle();
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // Axiom is RELIC — resolve the brand identity from settings so the approve
  // page can show the correct name, phone, website, logo without hardcoding.
  // Always force "relic" regardless of the project's `entity` field:
  // Wallflower RELIC lives on Nexus and must never surface as an Axiom brand.
  const { data: settings } = await sb
    .from("settings")
    .select("biz_email,relic_profile")
    .limit(1)
    .single();
  const profile = resolveEntityProfile("relic", settings);
  return NextResponse.json(
    {
      project: data,
      brand: {
        name: profile.name,
        phone: profile.phone || "",
        website: profile.website || "",
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
