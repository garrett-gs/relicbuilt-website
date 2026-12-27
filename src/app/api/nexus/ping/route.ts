import { NextResponse } from "next/server";
import { sendToNexus, nexusSecret, nexusWebhookUrl } from "@/lib/nexus2";

// Sends a signed `ping` event to Nexus 2.0 and returns Nexus's reply.
// Used by the Settings "Test the link" button so Garrett can confirm the
// handshake works end to end.

export const runtime = "nodejs";

export async function POST() {
  if (!nexusSecret() || !nexusWebhookUrl()) {
    return NextResponse.json(
      { ok: false, error: "Set NEXUS_SHARED_SECRET and NEXUS_WEBHOOK_URL in Axiom's env." },
      { status: 503 }
    );
  }
  try {
    const { status, body } = await sendToNexus("ping", { from: "axiom" });
    return NextResponse.json({ ok: status === 200, status, body });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Ping failed" },
      { status: 500 }
    );
  }
}
