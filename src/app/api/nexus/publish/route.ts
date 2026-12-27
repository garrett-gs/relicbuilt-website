import { NextRequest, NextResponse } from "next/server";
import { requireTeamMember } from "@/lib/api-auth";
import { axiomAdmin } from "@/lib/axiom-admin";
import {
  publishBuildScheduled,
  publishBuildComplete,
  publishBuildDeclined,
} from "@/lib/nexus2-publish";

// Thin wrapper the client calls when a project/WR Hub change should produce
// a Nexus 2.0 outbound event. The server resolves the linked
// wallflower_work_order, pulls nexus_id, and fires the right publisher. All
// best-effort — a Nexus outage never fails the originating save.

export const runtime = "nodejs";

type Body =
  | { event: "build.scheduled"; custom_work_id: string }
  | { event: "build.complete"; custom_work_id: string }
  | { event: "build.declined"; wallflower_work_order_id: string; reason?: string };

export async function POST(req: NextRequest) {
  const auth = await requireTeamMember(req);
  if (auth instanceof NextResponse) return auth;

  const body = (await req.json()) as Body;
  const db = axiomAdmin();

  async function resolveWoFromProject(custom_work_id: string) {
    // custom_work ← estimate.custom_work_id ← wallflower_work_order.estimate_id
    const { data: ests } = await db
      .from("estimates")
      .select("id")
      .eq("custom_work_id", custom_work_id);
    const estIds = (ests || []).map((e: { id: string }) => e.id);
    if (estIds.length === 0) return null;
    const { data: wo } = await db
      .from("wallflower_work_orders")
      .select("id, nexus_id, source, status")
      .in("estimate_id", estIds)
      .maybeSingle();
    return wo as { id: string; nexus_id: string | null; source: string | null; status: string } | null;
  }

  try {
    if (body.event === "build.scheduled") {
      const wo = await resolveWoFromProject(body.custom_work_id);
      if (!wo || wo.source !== "nexus2" || !wo.nexus_id) {
        return NextResponse.json({ ok: true, skipped: "not a nexus2 project" });
      }
      const { data: proj } = await db
        .from("custom_work")
        .select("relic_number, actual_start, actual_end")
        .eq("id", body.custom_work_id)
        .maybeSingle();
      if (!proj) return NextResponse.json({ error: "project not found" }, { status: 404 });
      const result = await publishBuildScheduled({
        nexus_id: wo.nexus_id,
        relic_number: (proj.relic_number as string) || "",
        start_date: (proj.actual_start as string) || null,
        due_date: (proj.actual_end as string) || null,
      });
      // Actual start is what moves a build from "Ready for production" to
      // "In production" on the WR Hub: putting a real start date on it IS
      // the start.
      if (wo.status === "accepted") {
        await db
          .from("wallflower_work_orders")
          .update({ status: "in_progress", updated_at: new Date().toISOString() })
          .eq("id", wo.id);
      }
      return NextResponse.json({ ok: true, result });
    }

    if (body.event === "build.complete") {
      const wo = await resolveWoFromProject(body.custom_work_id);
      if (!wo || wo.source !== "nexus2" || !wo.nexus_id) {
        return NextResponse.json({ ok: true, skipped: "not a nexus2 project" });
      }
      // Pull the item payload for add_to_inventory / more_of requests.
      const { data: full } = await db
        .from("wallflower_work_orders")
        .select("add_to_inventory, more_of, item_name, description, size_text, actual_cost, images, reference_images")
        .eq("id", wo.id)
        .maybeSingle();
      const { data: proj } = await db
        .from("custom_work")
        .select("relic_number, actual_cost")
        .eq("id", body.custom_work_id)
        .maybeSingle();
      if (!proj) return NextResponse.json({ error: "project not found" }, { status: 404 });

      // Nexus wants an item payload for add_to_inventory AND more_of (both
      // land in inventory — add creates, more_of bumps count). Skip for
      // plain quote-origin builds that just need the completion ping.
      const includeItem = !!(full?.add_to_inventory || full?.more_of);
      const photos: { url: string; name?: string }[] = [];
      if (includeItem) {
        const refImages = (full?.reference_images || []) as { url: string; name?: string }[];
        const woImages = (full?.images || []) as string[];
        for (const img of refImages) photos.push({ url: img.url, name: img.name });
        for (const u of woImages) photos.push({ url: u });
      }

      const result = await publishBuildComplete({
        nexus_id: wo.nexus_id,
        relic_number: (proj.relic_number as string) || "",
        completed_at: new Date().toISOString(),
        item: includeItem
          ? {
              name: (full?.item_name as string) || "",
              description: (full?.description as string) || undefined,
              size_text: (full?.size_text as string | null) || null,
              cost_dollars: Number(proj.actual_cost ?? full?.actual_cost ?? 0),
              photos,
            }
          : undefined,
      });
      // Finishing the build flips the WR Hub WO to Complete regardless of
      // where it was (in_progress is the usual path, but accepted -> complete
      // works too if a short job skipped the in-progress state).
      if (wo.status !== "complete") {
        await db
          .from("wallflower_work_orders")
          .update({ status: "complete", updated_at: new Date().toISOString() })
          .eq("id", wo.id);
      }
      return NextResponse.json({ ok: true, result });
    }

    if (body.event === "build.declined") {
      const { data: wo } = await db
        .from("wallflower_work_orders")
        .select("id, nexus_id, source, status")
        .eq("id", body.wallflower_work_order_id)
        .maybeSingle();
      if (!wo || wo.source !== "nexus2" || !wo.nexus_id) {
        return NextResponse.json({ ok: true, skipped: "not a nexus2 request" });
      }
      // Stage: pre_build if we hadn't accepted yet, post_approval otherwise.
      // "accepted" or anything downstream (in_progress / estimated after
      // acceptance) counts as post_approval.
      const stage: "pre_build" | "post_approval" =
        wo.status === "pending" ? "pre_build" : "post_approval";
      const result = await publishBuildDeclined({
        nexus_id: wo.nexus_id,
        reason: body.reason,
        stage,
      });
      return NextResponse.json({ ok: true, result });
    }

    return NextResponse.json({ error: "unknown event" }, { status: 400 });
  } catch (err) {
    console.error("[nexus publish] error:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Internal" }, { status: 500 });
  }
}
