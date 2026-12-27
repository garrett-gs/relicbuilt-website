import { NextRequest, NextResponse } from "next/server";
import { axiomAdmin } from "@/lib/axiom-admin";
import {
  NEXUS_SIGNATURE_HEADER,
  copyInboundPhoto,
  nexusSecret,
  recordEvent,
  verifySignature,
} from "@/lib/nexus2";

// Inbound Nexus 2.0 webhook.
//
//  Contract — see src/lib/nexus2.ts for signing + src/lib/supabase...v56 for
//  the data columns. Response codes match what Nexus retries on:
//    200 {ok:true}              — applied
//    200 {duplicate:true}       — repeat event_id, nothing to do
//    200 {ok:true, app:"axiom"} — ping reply
//    401                        — bad or missing signature (don't retry)
//    422                        — bad payload shape or unknown nexus_id
//    500                        — anything else (retry)
//
//  Supported event types: ping, request.created, request.approved,
//  request.cancelled. Everything else returns 422.

export const runtime = "nodejs";

type ReferenceImage = { url: string; name?: string };

type RequestCreatedData = {
  nexus_id: string;
  source?: string | null;
  origin?: "quote" | "inventory" | "builds_page" | null;
  item_name: string;
  description?: string;
  quantity?: number;
  size_text?: string | null;
  needed_by?: string | null;
  billing_type: "billable" | "maintenance";
  add_to_inventory?: boolean;
  inventory_category?: string | null;
  repair_of?: { nexus_item_id: string; name: string } | null;
  more_of?: { nexus_item_id: string; name: string } | null;
  event?: {
    nexus_event_id?: string;
    title?: string;
    event_number?: string;
    event_date?: string;
    venue?: string;
    occasion?: string;
  } | null;
  client_name?: string | null;
  client_company?: string | null;
  reference_images?: ReferenceImage[];
  requested_by?: string | null;
};

function bad(code: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status: code });
}

export async function POST(req: NextRequest) {
  const secret = nexusSecret();
  if (!secret) {
    // Match Nexus's "not set up" posture on their side — a 503 tells Garrett
    // the integration is wired but still missing its shared secret.
    return NextResponse.json({ error: "Nexus link not configured" }, { status: 503 });
  }

  // Read the raw body ONCE — HMAC must be computed over the exact bytes
  // Nexus signed, and req.json() would reparse and reserialize differently.
  const rawBody = await req.text();
  const signature = req.headers.get(NEXUS_SIGNATURE_HEADER);
  if (!verifySignature(rawBody, signature, secret)) {
    return bad(401, { error: "Bad signature" });
  }

  type Envelope = { event_id?: string; type?: string; sent_at?: string; data?: Record<string, unknown> };
  let envelope: Envelope;
  try {
    envelope = JSON.parse(rawBody) as Envelope;
  } catch {
    return bad(422, { error: "Body is not JSON" });
  }
  const { event_id, type, data } = envelope;
  if (!event_id || !type || !data) {
    return bad(422, { error: "Missing event_id, type, or data" });
  }

  // Ping is signature-only; no dedupe, no DB touch.
  if (type === "ping") {
    return NextResponse.json({ ok: true, app: "axiom" });
  }

  // Dedupe before doing anything with side effects. If this id has been seen
  // before we short-circuit so Nexus marks it delivered and stops retrying.
  let firstSeen = false;
  try {
    firstSeen = await recordEvent(event_id, type);
  } catch {
    return bad(500, { error: "Could not record event id" });
  }
  if (!firstSeen) {
    return NextResponse.json({ duplicate: true });
  }

  const db = axiomAdmin();
  const response = await runHandler();
  // If the handler failed with 5xx after we recorded the event id, clear it
  // so Nexus's next retry actually re-processes instead of hitting
  // {duplicate:true} forever.
  if (response.status >= 500) {
    try {
      await db.from("processed_events").delete().eq("event_id", event_id);
    } catch {
      /* best-effort; a stuck dedup row can be cleared manually */
    }
  }
  return response;

  async function runHandler(): Promise<NextResponse> {
    try {
      switch (type) {
      case "request.created": {
        const d = data as RequestCreatedData;
        if (!d.nexus_id || !d.item_name || !d.billing_type) {
          return bad(422, { error: "request.created missing required fields" });
        }
        // Mutual exclusivity across the three "what happens on build.complete"
        // flags. Nexus validates this at request time; we double-check so bad
        // payloads don't land half-shaped.
        const flagsSet =
          (d.add_to_inventory ? 1 : 0) + (d.repair_of ? 1 : 0) + (d.more_of ? 1 : 0);
        if (flagsSet > 1) {
          return bad(422, { error: "At most one of add_to_inventory, repair_of, more_of" });
        }
        if (d.add_to_inventory && !d.inventory_category) {
          return bad(422, { error: "inventory_category required when add_to_inventory is true" });
        }

        // Copy inbound reference photos into Axiom's bucket so they outlive
        // Nexus's 7-day signed links.
        const incoming = d.reference_images || [];
        const copied: { url: string; name?: string }[] = await Promise.all(
          incoming.map(async (img, i) => {
            const url = await copyInboundPhoto(img.url, d.nexus_id, i, img.name);
            return { url, name: img.name };
          })
        );

        // work_type / scope are NOT NULL on our side. Axiom-side defaults
        // when Nexus doesn't send them separately.
        const workType = d.repair_of ? "repair" : (d.add_to_inventory || d.more_of ? "inventory" : "custom");
        const scope = d.description || d.item_name;
        const itemSource: "inventory" | "custom" = d.repair_of || d.more_of ? "inventory" : "custom";

        const row = {
          nexus_id: d.nexus_id,
          source: d.source || "nexus2",
          origin: d.origin || null,
          item_name: d.item_name,
          item_source: itemSource,
          request_type: "quote_request" as const,
          work_type: workType,
          scope,
          description: d.description || null,
          quantity: Number(d.quantity) || 1,
          size_text: d.size_text || null,
          deadline: d.needed_by || null,
          billing_type: d.billing_type,
          add_to_inventory: !!d.add_to_inventory,
          inventory_category: d.inventory_category || null,
          repair_of: d.repair_of || null,
          more_of: d.more_of || null,
          event_ref: d.event || null,
          event_date: d.event?.event_date || null,
          venue: d.event?.venue || null,
          occasion: d.event?.occasion || null,
          client_name: d.client_name || null,
          client_company: d.client_company || null,
          reference_images: copied,
          submitted_by: d.requested_by || null,
          status: "pending" as const,
        };

        const { error } = await db
          .from("wallflower_work_orders")
          .upsert(row, { onConflict: "nexus_id" });
        if (error) return bad(500, { error: error.message });
        return NextResponse.json({ ok: true });
      }

      case "request.approved": {
        const d = data as { nexus_id: string; approved_at?: string; approved_by?: string };
        if (!d.nexus_id) return bad(422, { error: "request.approved missing nexus_id" });
        const { data: wo, error: findErr } = await db
          .from("wallflower_work_orders")
          .select("id, notes")
          .eq("nexus_id", d.nexus_id)
          .maybeSingle();
        if (findErr) return bad(500, { error: findErr.message });
        if (!wo) return bad(422, { error: "Unknown nexus_id" });
        const approvalLine = `Approved by ${d.approved_by || "Wallflower"} at ${d.approved_at || new Date().toISOString()}`;
        const nextNotes = wo.notes ? `${wo.notes}\n${approvalLine}` : approvalLine;
        const { error } = await db
          .from("wallflower_work_orders")
          .update({ status: "accepted", notes: nextNotes, updated_at: new Date().toISOString() })
          .eq("id", wo.id);
        if (error) return bad(500, { error: error.message });
        return NextResponse.json({ ok: true });
      }

      case "request.cancelled": {
        const d = data as { nexus_id: string; reason?: string };
        if (!d.nexus_id) return bad(422, { error: "request.cancelled missing nexus_id" });
        const { data: wo, error: findErr } = await db
          .from("wallflower_work_orders")
          .select("id, notes")
          .eq("nexus_id", d.nexus_id)
          .maybeSingle();
        if (findErr) return bad(500, { error: findErr.message });
        if (!wo) return bad(422, { error: "Unknown nexus_id" });
        const line = d.reason ? `Cancelled by Wallflower: ${d.reason}` : "Cancelled by Wallflower";
        const nextNotes = wo.notes ? `${wo.notes}\n${line}` : line;
        const { error } = await db
          .from("wallflower_work_orders")
          .update({ status: "cancelled", notes: nextNotes, updated_at: new Date().toISOString() })
          .eq("id", wo.id);
        if (error) return bad(500, { error: error.message });
        return NextResponse.json({ ok: true });
      }

        default:
          return bad(422, { error: `Unknown event type: ${type}` });
      }
    } catch (err) {
      return bad(500, { error: err instanceof Error ? err.message : "Internal error" });
    }
  }
}
