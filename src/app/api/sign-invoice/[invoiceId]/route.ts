// Auditable sign-off capture for the customer-facing /pay/[invoiceId] page.
// Called by the client BEFORE kicking off the Stripe session (or the Venmo
// out-of-band flow), so we always have the client's signed acknowledgment of
// the design, the pricing, and the processing fee for the method they picked
// — even if the payment itself never completes. Columns live on invoices
// (see axiom-migration-v54.sql). Overwrites on method change because the
// fee (and therefore the signed amount) differs per method.

import { NextRequest, NextResponse } from "next/server";
import { axiomAdmin } from "@/lib/axiom-admin";

const METHODS = new Set(["ach", "card", "venmo"]);

export async function POST(req: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const { invoiceId } = await params;
    const body = await req.json();
    const signedName = typeof body?.signedName === "string" ? body.signedName.trim() : "";
    const method = typeof body?.method === "string" ? body.method : "";
    const signedAmount = Number(body?.signedAmount);

    if (!invoiceId) {
      return NextResponse.json({ error: "Missing invoiceId" }, { status: 400 });
    }
    if (!signedName) {
      return NextResponse.json({ error: "A signature is required." }, { status: 400 });
    }
    if (!METHODS.has(method)) {
      return NextResponse.json({ error: "Unknown payment method." }, { status: 400 });
    }
    if (!Number.isFinite(signedAmount) || signedAmount <= 0) {
      return NextResponse.json({ error: "Invalid signed amount." }, { status: 400 });
    }

    const supabase = axiomAdmin();
    const { error } = await supabase
      .from("invoices")
      .update({
        signed_name: signedName,
        signed_at: new Date().toISOString(),
        signed_amount: signedAmount,
        signed_method: method,
      })
      .eq("id", invoiceId);

    if (error) {
      console.error("[sign-invoice] write failed:", error);
      return NextResponse.json({ error: "Could not record signature." }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[sign-invoice] error:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
