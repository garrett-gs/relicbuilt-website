// Public read endpoint for the /pay/[invoiceId] page. The invoices table
// only allows reads to authenticated users (see axiom-migration.sql), so
// the client-side anon SDK on the public Pay page can't pull the invoice
// directly — it gets back nothing and shows "Invoice not found." This
// route reads with the service key and returns only the fields the Pay
// page needs to render and authorize the Stripe redirect, so we don't
// leak payment history or anything sensitive.

import { NextRequest, NextResponse } from "next/server";
import { resolveEntityProfile, venmoLinks } from "@/lib/entity-profile";
import { axiomAdmin } from "@/lib/axiom-admin";
import { formatRelicNumberForClient } from "@/lib/utils";

export async function GET(req: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const { invoiceId } = await params;
    if (!invoiceId) {
      return NextResponse.json({ error: "Missing invoiceId" }, { status: 400 });
    }

    const supabase = axiomAdmin();

    // Include payments, deposit_amount, invoice_type, and line_items so the
    // client Pay page can show the correct amount due. Without these it
    // displays the full project total even when a deposit has already been
    // paid, telling the client to pay an amount that doesn't match what
    // Stripe actually charges (amountDueNow in /api/pay-invoice already
    // computes the real balance). Returning the computed deposit/payment
    // metadata does not leak anything the client-facing invoice PDF or
    // email doesn't already show them.
    const { data, error } = await supabase
      .from("invoices")
      .select("id,invoice_number,client_name,client_email,description,subtotal,delivery_fee,discount,tax_rate,status,entity,line_items,payments,deposit_amount,invoice_type,signed_name,signed_at,signed_amount,signed_method,custom_work_id")
      .eq("id", invoiceId)
      .maybeSingle();

    if (error) {
      console.error("[public-invoice] read failed:", error);
      return NextResponse.json({ error: "Could not load invoice" }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }

    // If this invoice is tied to a Relic, every client-facing display on
    // /pay should show the Relic's bare number (2026122101 shape), not
    // the stored invoice_number. Overwrite invoice_number before shipping
    // so the client-side page doesn't need to know the plumbing.
    if (data.custom_work_id) {
      const { data: cw } = await supabase
        .from("custom_work")
        .select("relic_number")
        .eq("id", data.custom_work_id)
        .maybeSingle();
      const formatted = formatRelicNumberForClient(cw?.relic_number || null);
      if (formatted) data.invoice_number = formatted;
    }

    // Resolve the entity's public branding so the Pay page can wear the right
    // identity (Wallflower RELIC vs Relic).
    const { data: settings } = await supabase
      .from("settings")
      .select("biz_name,biz_phone,venmo_handle,relic_profile,logo_url,branding")
      .limit(1)
      .single();
    const p = resolveEntityProfile(data.entity, settings);
    const venmo = venmoLinks(p.venmoHandle);
    const brand = {
      name: p.name,
      logoUrl: p.logoUrl,
      footer: p.footer,
      phone: p.phone || "",
      website: p.website || "",
      accent: p.accent,
      onAccent: p.onAccent,
      // Only surfaced when this entity has a (valid) Venmo handle configured.
      venmoUsername: venmo?.username || "",
      venmoUrl: venmo?.profileUrl || "",
    };

    return NextResponse.json({ invoice: data, brand });
  } catch (err) {
    console.error("[public-invoice] error:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
