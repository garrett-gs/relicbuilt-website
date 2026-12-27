// Outbound events to Nexus 2.0. One helper per event type, each wrapping
// `sendToNexus` with the exact data shape Nexus expects. All helpers are
// best-effort: they log and swallow failures so an upstream write (saving an
// estimate, scheduling a build) still succeeds if Nexus is temporarily down.
// Nexus-side retries are handled by Nexus; in a follow-up we can add an
// outbox table on this side too.

import { sendToNexus, toCents } from "@/lib/nexus2";

type Photo = { url: string; name?: string };

async function fireAndForget(
  type: string,
  data: Record<string, unknown>
): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const { status, body } = await sendToNexus(type, data);
    const ok = status >= 200 && status < 300;
    if (!ok) {
      console.warn(`[nexus2] ${type} returned ${status}`, body);
    }
    return { ok, status };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Nexus publish failed";
    console.warn(`[nexus2] ${type} failed: ${message}`);
    return { ok: false, error: message };
  }
}

export function publishEstimateSent(args: {
  nexus_id: string;
  axiom_id: string;
  total_dollars: number;
  note?: string;
  lead_time_days?: number;
}) {
  return fireAndForget("estimate.sent", {
    nexus_id: args.nexus_id,
    axiom_id: args.axiom_id,
    total_cents: toCents(args.total_dollars),
    note: args.note || null,
    lead_time_days: typeof args.lead_time_days === "number" ? args.lead_time_days : null,
    sent_at: new Date().toISOString(),
  });
}

export function publishEstimateRevised(args: {
  nexus_id: string;
  axiom_id: string;
  total_dollars: number;
  note?: string;
  lead_time_days?: number;
}) {
  return fireAndForget("estimate.revised", {
    nexus_id: args.nexus_id,
    axiom_id: args.axiom_id,
    total_cents: toCents(args.total_dollars),
    note: args.note || null,
    lead_time_days: typeof args.lead_time_days === "number" ? args.lead_time_days : null,
    sent_at: new Date().toISOString(),
  });
}

export function publishBuildScheduled(args: {
  nexus_id: string;
  relic_number: string;
  start_date?: string | null;
  due_date?: string | null;
}) {
  return fireAndForget("build.scheduled", {
    nexus_id: args.nexus_id,
    relic_number: args.relic_number,
    start_date: args.start_date || null,
    due_date: args.due_date || null,
  });
}

export function publishBuildComplete(args: {
  nexus_id: string;
  relic_number: string;
  completed_at: string;
  note?: string;
  // When the original request set add_to_inventory, include the item payload
  // so Nexus creates an unpriced item on its side. Omit for other requests.
  item?: {
    name: string;
    description?: string;
    size_text?: string | null;
    cost_dollars: number;
    photos?: Photo[];
  };
}) {
  const data: Record<string, unknown> = {
    nexus_id: args.nexus_id,
    relic_number: args.relic_number,
    completed_at: args.completed_at,
    note: args.note || null,
  };
  if (args.item) {
    data.item = {
      name: args.item.name,
      description: args.item.description || null,
      size_text: args.item.size_text || null,
      cost_cents: toCents(args.item.cost_dollars),
      photos: args.item.photos || [],
    };
  }
  return fireAndForget("build.complete", data);
}

export function publishBuildDeclined(args: {
  nexus_id: string;
  reason?: string;
  stage: "pre_build" | "post_approval";
}) {
  return fireAndForget("build.declined", {
    nexus_id: args.nexus_id,
    reason: args.reason || null,
    stage: args.stage,
  });
}
