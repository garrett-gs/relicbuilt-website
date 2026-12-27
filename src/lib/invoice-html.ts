import { Invoice, InvoiceLineItem } from "@/types/axiom";
import { EntityProfile, logoForPlacement } from "@/lib/entity-profile";

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function esc(s: string | number | undefined | null) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtDate(d?: string) {
  return d
    ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
    : "";
}

export function generateInvoiceHtml(
  inv: Invoice,
  terms = "",
  forEmail = false,
  profile?: EntityProfile,
  // Client-facing: the invoice shows ONLY the Relic's number when the
  // invoice is tied to one, no INV- prefix. Garrett's internal views add
  // the prefix for navigation; customers don't see it.
  relicNumber?: string | null,
): string {
  const displayNumber = relicNumber || inv.invoice_number || "";
  const lineItems: InvoiceLineItem[] = inv.line_items && inv.line_items.length > 0 ? inv.line_items : [];
  const subtotal =
    lineItems.length > 0
      ? lineItems.reduce((s, li) => s + (li.quantity || 0) * (li.unit_price || 0), 0)
      : (inv.subtotal || 0) + (inv.delivery_fee || 0);
  const discountAmt = inv.discount || 0;
  const taxable = subtotal - discountAmt;
  const taxAmt = taxable * ((inv.tax_rate || 0) / 100);
  const total = taxable + taxAmt;
  const paid = (inv.payments || []).reduce((s, p) => s + p.amount, 0);
  const balance = total - paid;
  // Late fee: simple daily finance charge on the outstanding balance once past
  // due (18%/yr ⇒ late_fee_apr 0.18). Accrues from late_fee_start or due_date.
  const lateApr = Number(inv.late_fee_apr) || 0;
  const lateStart = inv.late_fee_start || inv.due_date || "";
  const lateDays =
    lateApr > 0 && lateStart
      ? Math.max(0, Math.floor((Date.now() - new Date(lateStart + "T00:00:00").getTime()) / 86400000))
      : 0;
  const lateFeeAmt =
    lateApr > 0 && balance > 0 && lateDays > 0
      ? Math.round(balance * (lateApr / 365) * lateDays * 100) / 100
      : 0;
  const amountDue = (balance > 0 ? balance : total) + lateFeeAmt;

  const bizName = profile?.name || "Wallflower RELIC";
  // Invoice logo from branding assignment; falls back to the entity logo.
  // Sized by width when assigned, else the historic height:36px look.
  const invoiceLogo = logoForPlacement(profile, "invoice");
  const logoUrl = profile ? invoiceLogo.url : "https://axiom.relicbuilt.com/wr-logo-black.png";
  const logoStyle = invoiceLogo.width
    ? `width:${invoiceLogo.width}px;max-width:100%;height:auto;object-fit:contain;`
    : "height:36px;object-fit:contain;";
  const website = profile ? (profile.website || "") : "wallflower-relic.com";
  const footer = profile?.footer || "Wallflower RELIC  ·  (402) 235-8179  ·  wallflower-relic.com";
  const accent = profile?.accent || "#5b642e";
  const onAccent = profile?.onAccent || "#fff";
  const stripeColor = profile?.invoiceBarBg || "#454d23";
  const stripeText = profile?.invoiceBarText || "#fff";
  const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || "https://axiom.relicbuilt.com").replace(/\/+$/, "");
  const payUrl = `${siteBase}/pay/${inv.id}`;

  const wrap = forEmail
    ? `style="max-width:680px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;background:#fff;"`
    : `style="max-width:760px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;background:#fff;padding:48px;"`;

  const addressLine2 = [profile?.city, profile?.state, profile?.zip].filter(Boolean).join(", ");

  if (inv.entity === "relic") {
    const BRONZE = "#906a3a";
    const INK = "#1a1a17";
    const MUTED = "#6b6a63";
    const BORDER = "#e5e0d8";
    const CREAM = "#f8f4ea";
    const shieldUrl = `${siteBase}/brand/relic/shield-bronze-lg.png`;
    // Pre-rendered Relic Blueprint lettering baked as PNGs so the real
    // font survives email clients that strip @font-face. Regenerate with
    // scripts/render-relic-blueprint-assets.ts.
    const wordmarkUrl = `${siteBase}/brand/relic/wordmark.png`;
    const invoiceLabelUrl = `${siteBase}/brand/relic/invoice-label.png`;
    const whatsIncludedLabelUrl = `${siteBase}/brand/relic/whats-included-label.png`;
    const invoiceChars = displayNumber.split("");
    // Beat Gmail/Apple Mail auto-linking: wrap every address, phone, email
    // and website in a real <a> with EXPLICIT color + no underline. Gmail
    // strips <style> blocks from the body and `color:inherit` can resolve
    // to its default blue, so these need hardcoded values.
    const noLinkStyle = `color:${MUTED};text-decoration:none;`;
    const telHref = (profile?.phone || "").replace(/\D+/g, "");
    const phoneLink = (txt: string) => telHref
      ? `<a href="tel:${telHref}" style="${noLinkStyle}">${esc(txt)}</a>`
      : esc(txt);
    const webLink = (host: string) =>
      `<a href="https://${esc(host)}" style="${noLinkStyle}">${esc(host)}</a>`;
    // Right-column contact: website · phone, each wrapped so Gmail doesn't
    // restyle them blue/underlined.
    const contactLinked = [
      profile?.website ? webLink(profile.website) : "",
      profile?.phone ? phoneLink(profile.phone) : "",
    ].filter(Boolean).join(' · ');
    // Address block → wrap each line as a Google Maps link so Gmail's
    // address auto-detector finds an existing <a> and leaves it alone.
    const fullAddr = [profile?.address, addressLine2].filter(Boolean).join(", ");
    const mapsHref = fullAddr ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}` : "";
    const addrLink = (txt: string) => mapsHref
      ? `<a href="${mapsHref}" style="${noLinkStyle}">${esc(txt)}</a>`
      : esc(txt);
    const relicWrap = forEmail
      ? `style="max-width:680px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};background:#fff;border:1px solid ${BRONZE};"`
      : `style="max-width:760px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};background:#fff;border:1px solid ${BRONZE};"`;
    // Three stacked lines in the RELIC identity row: street / city-state-zip /
    // website · phone — matches the mockup, no more wrapped-comma noise.
    const streetLine = profile?.address || "";
    const cityStateLine = addressLine2;

    return `
<div ${relicWrap}>

  <!-- Masthead — shield + RELIC wordmark centered, sits at the top so
       the brand lockup leads the document. -->
  <div style="padding:24px 32px 20px;text-align:center;">
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 auto;">
      <tr>
        <td style="padding-right:18px;vertical-align:middle;">
          <img src="${shieldUrl}" alt="" width="60" height="60" style="width:60px;height:60px;border-radius:50%;border:1px solid ${INK};display:block;" />
        </td>
        <td style="vertical-align:middle;">
          <img src="${wordmarkUrl}" alt="RELIC — Architectural Furnishings & Objects" width="304" height="46" style="width:304px;height:46px;display:block;" />
        </td>
      </tr>
    </table>
  </div>

  <!-- Title bar — bronze, "Invoice" Blueprint label + digit-cell number.
       Label and digit cells live in their own <td>s with a 32px gutter
       <td> between them so no email client crunches the gap away. -->
  <div style="background:${BRONZE};color:#fff;padding:16px 32px;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      <tr>
        <td style="vertical-align:middle;width:1%;white-space:nowrap;">
          <img src="${invoiceLabelUrl}" alt="Invoice" width="160" height="28" style="width:160px;height:28px;display:block;" />
        </td>
        <td style="width:32px;">&nbsp;</td>
        <td style="vertical-align:middle;text-align:right;">
          <div style="display:inline-block;border:1px solid #fff;" aria-label="${esc(displayNumber)}">
            ${invoiceChars.map((c, i) => `<span style="display:inline-block;width:20px;line-height:28px;text-align:center;color:#fff;font-family:'Courier New',monospace;font-weight:bold;${i === 0 ? "" : "border-left:1px solid #fff;"}">${esc(c)}</span>`).join("")}
          </div>
        </td>
      </tr>
    </table>
  </div>

  <!-- Bill To + Meta -->
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-bottom:1px solid ${BORDER};">
    <tr>
      <td style="width:50%;padding:24px 16px 24px 32px;vertical-align:top;">
        <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};">Bill to</div>
        <div style="margin-top:8px;font-weight:600;font-size:15px;color:${INK};">${esc(inv.client_name)}</div>
        ${inv.client_email ? `<div style="font-family:'Courier New',monospace;font-size:12px;color:${MUTED};margin-top:2px;"><a href="mailto:${esc(inv.client_email)}" style="${noLinkStyle}">${esc(inv.client_email)}</a></div>` : ""}
        ${inv.client_phone ? `<div style="font-family:'Courier New',monospace;font-size:12px;color:${MUTED};"><a href="tel:${inv.client_phone.replace(/\D+/g, "")}" style="${noLinkStyle}">${esc(inv.client_phone)}</a></div>` : ""}
        ${inv.description ? `<div style="font-size:13px;color:${INK};margin-top:10px;line-height:1.4;">${esc(inv.description)}</div>` : ""}
      </td>
      <td style="width:50%;padding:24px 32px 24px 16px;vertical-align:top;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;">
          ${inv.issued_date ? `<tr><td style="padding:2px 12px 2px 0;text-align:right;color:${MUTED};">Invoice date</td><td style="padding:2px 0;font-family:'Courier New',monospace;color:${INK};">${fmtDate(inv.issued_date)}</td></tr>` : ""}
          ${inv.due_date ? `<tr><td style="padding:2px 12px 2px 0;text-align:right;color:${MUTED};">Payment due</td><td style="padding:2px 0;font-family:'Courier New',monospace;color:${INK};">${fmtDate(inv.due_date)}</td></tr>` : ""}
          ${inv.reference_number ? `<tr><td style="padding:2px 12px 2px 0;text-align:right;color:${MUTED};">Reference</td><td style="padding:2px 0;font-family:'Courier New',monospace;color:${INK};">${esc(inv.reference_number)}</td></tr>` : ""}
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;background:${CREAM};border:1px solid ${BRONZE};">
          <tr>
            <td style="padding:14px 18px;vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.08em;color:${BRONZE};">Amount due</td>
            <td style="padding:14px 18px 14px 24px;vertical-align:middle;text-align:right;font-family:'Courier New',monospace;font-weight:bold;font-size:18px;color:${INK};white-space:nowrap;">${money(amountDue)}</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>

  <!-- Items bar — "What's Included" baked as a Blueprint PNG -->
  <div style="background:${BRONZE};padding:11px 32px;">
    <img src="${whatsIncludedLabelUrl}" alt="What's Included" width="180" height="20" style="width:180px;height:20px;display:block;" />
  </div>

  <!-- Services — descriptions only, no per-line pricing -->
  <div style="padding:0 32px 12px;">
    ${lineItems.length > 0
      ? lineItems.map((li, i) => `
    <div style="padding:14px 0;${i === lineItems.length - 1 ? "" : `border-bottom:1px solid ${BORDER};`}">
      <div style="font-weight:600;color:${INK};font-size:14px;">${esc(li.category && li.description ? `${li.category} — ${li.description}` : (li.category || li.description || "—"))}</div>
    </div>`).join("")
      : `<div style="padding:24px 0;text-align:center;font-size:13px;color:${MUTED};">No line items added yet</div>`}
  </div>

  <!-- Totals -->
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid ${BORDER};">
    <tr>
      <td style="padding:24px 32px;">
        <table role="presentation" align="right" cellspacing="0" cellpadding="0" style="width:320px;font-size:13.5px;">
          <tr><td style="padding:4px 0;color:${MUTED};">Project total</td><td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;color:${INK};">${money(subtotal)}</td></tr>
          ${discountAmt > 0 ? `<tr><td style="padding:4px 0;color:${MUTED};">Discount</td><td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;color:#15803d;">-${money(discountAmt)}</td></tr>` : ""}
          ${inv.tax_rate > 0 ? `<tr><td style="padding:4px 0;color:${MUTED};">Tax (${inv.tax_rate}%)</td><td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;color:${INK};">${money(taxAmt)}</td></tr>` : ""}
          ${paid > 0 ? `<tr><td style="padding:4px 0;color:${MUTED};">Paid to date</td><td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;color:${MUTED};">-${money(paid)}</td></tr>` : ""}
          ${lateFeeAmt > 0 ? `<tr><td style="padding:4px 0;color:#b91c1c;">Late fee (${+(lateApr * 100).toFixed(2)}% APR · ${lateDays} day${lateDays === 1 ? "" : "s"} overdue)</td><td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;color:#b91c1c;">${money(lateFeeAmt)}</td></tr>` : ""}
          <tr><td colspan="2" style="padding:10px 0 4px;border-top:1px solid ${BORDER};"></td></tr>
          <tr><td style="padding:2px 0;font-weight:bold;color:${INK};">Total</td><td style="padding:2px 0;text-align:right;font-family:'Courier New',monospace;font-weight:bold;color:${INK};">${money(total)}</td></tr>
          <tr><td colspan="2" style="padding-top:12px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${CREAM};border:1px solid ${BRONZE};">
              <tr>
                <td style="padding:12px 18px;vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.08em;color:${BRONZE};">Amount due</td>
                <td style="padding:12px 18px 12px 24px;vertical-align:middle;text-align:right;font-family:'Courier New',monospace;font-weight:bold;font-size:16px;color:${INK};white-space:nowrap;">${money(amountDue)}</td>
              </tr>
            </table>
          </td></tr>
        </table>
      </td>
    </tr>
  </table>

  ${forEmail && amountDue > 0 && inv.status !== "paid" ? `
  <!-- Pay-online CTA -->
  <div style="text-align:center;padding:4px 32px 28px;">
    <a href="${payUrl}" style="display:inline-block;background:${BRONZE};color:#fff;text-decoration:none;padding:14px 40px;font-size:15px;font-weight:bold;letter-spacing:0.04em;font-family:Georgia,'Times New Roman',serif;">Review &amp; Pay Invoice &rarr;</a>
    <p style="margin:10px 0 0;font-size:11px;color:${MUTED};">Sign-off and payment are handled together on the next page.</p>
  </div>` : ""}

  <!-- Terms — legal boilerplate only. Per-invoice Payment Terms are
       intentionally omitted on the RELIC document; the pay page's sign-off
       carries that acknowledgment. -->
  ${terms ? `
  <div style="padding:20px 32px 24px;border-top:1px solid ${BORDER};">
    <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};margin-bottom:8px;">Terms</div>
    <p style="margin:0;font-size:11.5px;color:${MUTED};white-space:pre-wrap;line-height:1.6;">${esc(terms)}</p>
  </div>` : ""}

  <!-- Footer — centered address + "Thank you — RELIC" -->
  <div style="background:${CREAM};border-top:1px solid ${BORDER};padding:18px 32px;text-align:center;font-size:12px;color:${MUTED};">
    ${(streetLine || cityStateLine || contactLinked) ? `
    <div style="font-family:'Courier New',monospace;font-size:12px;color:${MUTED};line-height:1.6;">
      ${[streetLine ? addrLink(streetLine) : "", cityStateLine ? addrLink(cityStateLine) : "", contactLinked]
        .filter(Boolean)
        .join(' <span style="color:' + MUTED + ';">&nbsp;·&nbsp;</span> ')}
    </div>
    <div style="margin-top:8px;font-family:Georgia,'Times New Roman',serif;font-size:12px;color:${MUTED};letter-spacing:0.04em;">Thank you &mdash; RELIC</div>
    ` : `<div>Thank you &mdash; RELIC</div>`}
  </div>

</div>`;
  }

  return `
<div ${wrap}>

  <!-- Header: full logo left, INVOICE + address right -->
  <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:28px;">
    ${logoUrl
      ? `<img src="${logoUrl}" alt="${esc(bizName)}" style="${logoStyle}" />`
      : `<p style="margin:0;font-size:22px;font-weight:bold;color:#111;letter-spacing:0.04em;">${esc(bizName)}</p>`}
    <div style="text-align:right;">
      <h1 style="margin:0 0 10px;font-size:32px;font-weight:bold;color:#111;letter-spacing:0.04em;">INVOICE</h1>
      <p style="margin:0;font-size:13px;font-weight:bold;color:#222;">${esc(bizName)}</p>
      ${profile?.address ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(profile.address)}</p>` : ""}
      ${addressLine2 ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(addressLine2)}</p>` : ""}
      ${(profile?.city || profile?.state) ? `<p style="margin:2px 0;font-size:12px;color:#666;">United States</p>` : ""}
      ${profile?.phone ? `<p style="margin:6px 0 0;font-size:12px;color:#666;">${esc(profile.phone)}</p>` : ""}
      ${website ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(website)}</p>` : ""}
    </div>
  </div>

  <!-- Thin rule -->
  <div style="border-top:1px solid #e5e5e5;margin-bottom:28px;"></div>

  <!-- Bill To / Invoice Meta — no boxes -->
  <div style="display:flex;gap:40px;margin-bottom:28px;">
    <div style="flex:1;">
      <p style="margin:0 0 10px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.14em;color:${accent};">Bill To</p>
      <p style="margin:0;font-size:15px;font-weight:bold;color:#111;">${esc(inv.client_name)}</p>
      ${inv.client_phone ? `<p style="margin:4px 0 0;font-size:13px;color:#555;">${esc(inv.client_phone)}</p>` : ""}
      ${inv.client_email ? `<p style="margin:2px 0 0;font-size:13px;color:#555;">${esc(inv.client_email)}</p>` : ""}
      ${inv.description ? `<p style="margin:8px 0 0;font-size:12px;color:#888;">${esc(inv.description)}</p>` : ""}
    </div>
    <div style="flex:1;">
      <table style="width:100%;font-size:13px;border-collapse:collapse;">
        <tr><td style="padding:3px 0;color:#666;font-weight:600;">Invoice Number:</td><td style="padding:3px 0;text-align:right;font-weight:bold;">${esc(displayNumber)}</td></tr>
        ${inv.reference_number ? `<tr><td style="padding:3px 0;color:#666;font-weight:600;">P.O./S.O. Number:</td><td style="padding:3px 0;text-align:right;">${esc(inv.reference_number)}</td></tr>` : ""}
        ${inv.issued_date ? `<tr><td style="padding:3px 0;color:#666;font-weight:600;">Invoice Date:</td><td style="padding:3px 0;text-align:right;">${fmtDate(inv.issued_date)}</td></tr>` : ""}
        ${inv.due_date ? `<tr><td style="padding:3px 0;color:#666;font-weight:600;">Payment Due:</td><td style="padding:3px 0;text-align:right;">${fmtDate(inv.due_date)}</td></tr>` : ""}
      </table>
      <div style="background:#f0f0f0;padding:10px 14px;display:flex;justify-content:space-between;margin-top:12px;">
        <span style="font-size:13px;font-weight:bold;color:#000;">Amount Due (USD):</span>
        <span style="font-size:14px;font-weight:bold;font-family:monospace;color:#000;">${money(amountDue)}</span>
      </div>
    </div>
  </div>

  <!-- Gold Items bar — full width -->
  <div style="background:${stripeColor};padding:10px 20px;margin-bottom:0;">
    <p style="margin:0;font-size:11px;font-weight:bold;color:${stripeText};text-transform:uppercase;letter-spacing:0.14em;">Items</p>
  </div>

  <!-- Line items — single row per item -->
  ${lineItems.length > 0
    ? lineItems.map((li) => `
  <div style="display:flex;justify-content:space-between;align-items:center;padding:13px 20px;border-bottom:1px solid #f0f0f0;">
    <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;margin-right:24px;">
      ${li.category ? `<span style="font-size:13px;font-weight:bold;color:#111;white-space:nowrap;">${esc(li.category)}</span>` : ""}
      ${li.category && li.description ? `<span style="color:#ccc;">—</span>` : ""}
      ${li.description ? `<span style="font-size:13px;color:#444;">${esc(li.description)}</span>` : ""}
    </div>
    <span style="font-size:13px;font-weight:bold;font-family:monospace;white-space:nowrap;">${money((li.quantity || 0) * (li.unit_price || 0))}</span>
  </div>`).join("")
    : `<div style="padding:16px 20px;color:#bbb;font-size:13px;">No line items</div>`}

  <!-- Thin rule before totals -->
  <div style="border-top:1px solid #e5e5e5;margin:8px 0 20px;"></div>

  <!-- Totals — right-aligned, no outer border -->
  <div style="display:flex;justify-content:flex-end;margin-bottom:24px;">
    <table style="width:300px;font-size:13px;border-collapse:collapse;">
      ${(discountAmt > 0 || inv.tax_rate > 0) ? `<tr><td style="padding:4px 0;color:#777;">Subtotal:</td><td style="padding:4px 0;text-align:right;font-family:monospace;">${money(subtotal)}</td></tr>` : ""}
      ${discountAmt > 0 ? `<tr><td style="padding:4px 0;color:#777;">Discount:</td><td style="padding:4px 0;text-align:right;font-family:monospace;color:#22c55e;">-${money(discountAmt)}</td></tr>` : ""}
      ${inv.tax_rate > 0 ? `<tr><td style="padding:4px 0;color:#777;">Tax (${inv.tax_rate}%):</td><td style="padding:4px 0;text-align:right;font-family:monospace;">${money(taxAmt)}</td></tr>` : ""}
      <tr style="border-top:1px solid #ddd;">
        <td style="padding:8px 0 4px;font-weight:bold;color:#111;">Total:</td>
        <td style="padding:8px 0 4px;text-align:right;font-family:monospace;font-weight:bold;">${money(total)}</td>
      </tr>
      ${paid > 0 ? `<tr><td style="padding:4px 0;color:#22c55e;">Paid:</td><td style="padding:4px 0;text-align:right;font-family:monospace;color:#22c55e;">${money(paid)}</td></tr>` : ""}
      ${lateFeeAmt > 0 ? `<tr><td style="padding:4px 0;color:#b91c1c;">Late fee (${+(lateApr * 100).toFixed(2)}% APR · ${lateDays} day${lateDays === 1 ? "" : "s"} overdue):</td><td style="padding:4px 0;text-align:right;font-family:monospace;color:#b91c1c;">${money(lateFeeAmt)}</td></tr>` : ""}
      <tr>
        <td colspan="2" style="padding-top:8px;">
          <div style="background:#f0f0f0;padding:10px 14px;display:flex;justify-content:space-between;">
            <span style="font-size:13px;font-weight:bold;">Amount Due (USD):</span>
            <span style="font-size:14px;font-weight:bold;font-family:monospace;">${money(amountDue)}</span>
          </div>
        </td>
      </tr>
    </table>
  </div>

  ${forEmail && amountDue > 0 && inv.status !== "paid" ? `
  <!-- Pay-online CTA — email only, when there's a balance to collect -->
  <div style="text-align:center;margin:0 0 28px;">
    <a href="${payUrl}" style="display:inline-block;background:${accent};color:${onAccent};text-decoration:none;padding:14px 40px;font-size:15px;font-weight:bold;letter-spacing:0.04em;">Pay Invoice Online &rarr;</a>
    <p style="margin:10px 0 0;font-size:11px;color:#999;">Pay securely by card or bank transfer.</p>
  </div>` : ""}

  <!-- Payment Terms — per-invoice notes (deposit / balance / paid in full) -->
  ${inv.notes ? `
  <div style="margin-top:28px;padding-top:16px;border-top:1px solid #eee;">
    <p style="margin:0 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Payment Terms</p>
    <p style="margin:0;font-size:12px;color:#444;white-space:pre-wrap;line-height:1.7;">${esc(inv.notes)}</p>
  </div>` : ""}

  <!-- Terms -->
  ${terms ? `
  <div style="margin-top:${inv.notes ? "16" : "28"}px;padding-top:16px;border-top:1px solid #eee;">
    <p style="margin:0 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Terms</p>
    <p style="margin:0;font-size:12px;color:#888;white-space:pre-wrap;line-height:1.7;">${esc(terms)}</p>
  </div>` : ""}

  <!-- Footer -->
  <div style="margin-top:36px;padding-top:14px;border-top:1px solid #eee;font-size:11px;color:#ccc;text-align:center;">
    ${esc(footer)}
  </div>

</div>`;
}
