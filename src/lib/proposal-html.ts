import { CustomWork, Estimate, ProposalHighlight } from "@/types/axiom";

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

interface BizInfo {
  biz_name?: string;
  biz_address?: string;
  biz_city?: string;
  biz_state?: string;
  biz_zip?: string;
  biz_phone?: string;
  terms_text?: string;
  // Entity branding overrides (Phase 2b). When omitted, the templates fall
  // back to the historic Wallflower RELIC logo / website / footer.
  logo_url?: string;
  logo_width?: number; // header logo width in px (from the proposal assignment)
  website?: string;
  footer?: string;
  accent?: string;
  accent_dark?: string;
}

interface ProposalOptions {
  proposalNum: string;
  validUntil?: string;
  forEmail?: boolean;
  approveUrl?: string;
}

export function generateProposalHtml(
  project: CustomWork,
  biz: BizInfo = {},
  opts: ProposalOptions
): string {
  const { proposalNum, validUntil, forEmail = false, approveUrl } = opts;

  const highlights: ProposalHighlight[] = (project.proposal_highlights || []).filter((h) => h.included !== false);
  const scope = project.proposal_scope?.included !== false ? (project.proposal_scope?.body || "") : "";
  const costSection = project.proposal_cost_section?.included !== false ? project.proposal_cost_section : null;
  const images: string[] = project.proposal_images_included !== false ? (project.proposal_images || []) : [];
  const accent = biz.accent || "#5b642e";
  const accentDark = biz.accent_dark || "#454d23";
  const stripeColor = accentDark;
  const logoUrl = biz.logo_url ?? "https://axiom.relicbuilt.com/wr-logo-black.png";
  const headerLogoW = biz.logo_width ?? 220; // was a hardcoded 440px
  const website = biz.website ?? "wallflower-relic.com";

  const quotedAmount = project.quoted_amount || 0;

  const addressLine2 = [biz.biz_city, biz.biz_state, biz.biz_zip].filter(Boolean).join(", ");

  const wrap = forEmail
    ? `style="max-width:680px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;background:#fff;"`
    : `style="max-width:760px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;background:#fff;padding:48px;"`;

  if (project.entity === "relic") {
    const BRONZE = "#906a3a";
    const INK = "#1a1a17";
    const MUTED = "#6b6a63";
    const BORDER = "#e5e0d8";
    const CREAM = "#f8f4ea";
    const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || "https://relicbuilt.com").replace(/\/+$/, "");
    const shieldUrl = `${siteBase}/brand/relic/shield-bronze-lg.png`;
    const wordmarkUrl = `${siteBase}/brand/relic/wordmark.png`;
    const proposalLabelUrl = `${siteBase}/brand/relic/proposal-label.png`;
    // Blueprint PNG for every bronze section bar. Email clients strip
    // @font-face so we ship pixels. Regenerate with
    // scripts/render-relic-blueprint-assets.ts.
    const sectionBar = (slug: string, alt: string) => `
    <div style="background:${BRONZE};padding:11px 32px;">
      <img src="${siteBase}/brand/relic/${slug}.png" alt="${esc(alt)}" width="260" height="20" style="width:260px;height:20px;display:block;max-width:100%;" />
    </div>`;
    const numChars = String(proposalNum).split("");
    const relicWrap = forEmail
      ? `style="max-width:680px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};background:#fff;border:1px solid ${BRONZE};"`
      : `style="max-width:760px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};background:#fff;border:1px solid ${BRONZE};"`;
    // Address shown in the centered footer, same pattern as the invoice.
    const streetLine = biz.biz_address || "";
    const cityStateLine = addressLine2;
    // Simple map-link wrapper to beat Gmail/Apple Mail auto-linking of
    // address/phone/website text in blue.
    const fullAddr = [streetLine, cityStateLine].filter(Boolean).join(", ");
    const mapsHref = fullAddr ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}` : "";
    const noLinkStyle = `color:${MUTED};text-decoration:none;`;
    const addrLink = (txt: string) => mapsHref
      ? `<a href="${mapsHref}" style="${noLinkStyle}">${esc(txt)}</a>`
      : esc(txt);
    const telHref = (biz.biz_phone || "").replace(/\D+/g, "");
    const contactLinked = [
      website ? `<a href="https://${esc(website)}" style="${noLinkStyle}">${esc(website)}</a>` : "",
      biz.biz_phone && telHref ? `<a href="tel:${telHref}" style="${noLinkStyle}">${esc(biz.biz_phone)}</a>` : "",
    ].filter(Boolean).join(' · ');
    const costItems = costSection?.items || [];
    const costTotal = costItems.reduce((s, it) => s + (it.cost || 0), 0);
    const depositAmt = costSection?.deposit_amount || 0;
    const balanceAtCompletion = Math.max(0, costTotal - depositAmt);
    const displayTotal = costSection && costSection.show_total !== false ? costTotal : quotedAmount;

    return `
<div ${relicWrap}>

  <!-- Title bar — bronze, Blueprint "Proposal" label + digit-cell number.
       Explicit gutter <td> ensures Gmail/Outlook keep real space. -->
  <div style="background:${BRONZE};color:#fff;padding:16px 32px;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      <tr>
        <td style="vertical-align:middle;width:1%;white-space:nowrap;">
          <img src="${proposalLabelUrl}" alt="Proposal" width="170" height="28" style="width:170px;height:28px;display:block;" />
        </td>
        <td style="width:32px;">&nbsp;</td>
        <td style="vertical-align:middle;text-align:right;">
          <div style="display:inline-block;border:1px solid #fff;" aria-label="${esc(proposalNum)}">
            ${numChars.map((c, i) => `<span style="display:inline-block;width:${c === "-" ? 10 : 15}px;line-height:28px;text-align:center;color:#fff;font-family:'Courier New',monospace;font-weight:bold;${i === 0 ? "" : "border-left:1px solid #fff;"}">${esc(c)}</span>`).join("")}
          </div>
        </td>
      </tr>
    </table>
  </div>

  <!-- Masthead — shield + RELIC wordmark centered. Address lives in the
       cream footer. -->
  <div style="padding:24px 32px 16px;text-align:center;">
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
  <div style="padding-bottom:20px;border-bottom:1px solid ${BORDER};"></div>

  <!-- Prepared For + Meta -->
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-bottom:1px solid ${BORDER};">
    <tr>
      <td style="width:50%;padding:24px 16px 24px 32px;vertical-align:top;">
        <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};">Prepared for</div>
        <div style="margin-top:8px;font-weight:600;font-size:15px;color:${INK};">${esc(project.client_name)}</div>
        ${project.company_name ? `<div style="font-size:13px;color:${MUTED};margin-top:2px;">${esc(project.company_name)}</div>` : ""}
        ${project.client_email ? `<div style="font-family:'Courier New',monospace;font-size:12px;color:${MUTED};margin-top:4px;">${esc(project.client_email)}</div>` : ""}
        ${project.client_phone ? `<div style="font-family:'Courier New',monospace;font-size:12px;color:${MUTED};">${esc(project.client_phone)}</div>` : ""}
      </td>
      <td style="width:50%;padding:24px 32px 24px 16px;vertical-align:top;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;">
          <tr><td style="padding:2px 12px 2px 0;text-align:right;color:${MUTED};">Prepared</td><td style="padding:2px 0;font-family:'Courier New',monospace;color:${INK};">${fmtDate(new Date().toISOString().split("T")[0])}</td></tr>
          ${validUntil ? `<tr><td style="padding:2px 12px 2px 0;text-align:right;color:${MUTED};">Valid until</td><td style="padding:2px 0;font-family:'Courier New',monospace;color:${INK};">${fmtDate(validUntil)}</td></tr>` : ""}
          ${project.start_date ? `<tr><td style="padding:2px 12px 2px 0;text-align:right;color:${MUTED};">Est. start</td><td style="padding:2px 0;font-family:'Courier New',monospace;color:${INK};">${fmtDate(project.start_date)}</td></tr>` : ""}
          ${project.due_date ? `<tr><td style="padding:2px 12px 2px 0;text-align:right;color:${MUTED};">Est. completion</td><td style="padding:2px 0;font-family:'Courier New',monospace;color:${INK};">${fmtDate(project.due_date)}</td></tr>` : ""}
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;background:${CREAM};border:1px solid ${BRONZE};">
          <tr>
            <td style="padding:14px 18px;vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.08em;color:${BRONZE};">Quoted amount</td>
            <td style="padding:14px 18px 14px 24px;vertical-align:middle;text-align:right;font-family:'Courier New',monospace;font-weight:bold;font-size:18px;color:${INK};white-space:nowrap;">${money(displayTotal)}</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>

  <!-- Project -->
  ${sectionBar("section-project", "Project")}
  <div style="padding:20px 32px;border-bottom:1px solid ${BORDER};">
    <div style="font-weight:600;font-size:15px;color:${INK};">${esc(project.project_name)}</div>
    ${project.project_description ? `<p style="margin:8px 0 0;font-size:13.5px;color:${INK};line-height:1.6;white-space:pre-wrap;">${esc(project.project_description)}</p>` : ""}
    ${project.timeline ? `<p style="margin:12px 0 0;font-size:12px;color:${MUTED};">Timeline: ${esc(project.timeline)}</p>` : ""}
  </div>

  <!-- Highlights -->
  ${highlights.length > 0 ? `
  ${sectionBar("section-project-highlights", "Project highlights")}
  <div style="padding:20px 32px;border-bottom:1px solid ${BORDER};">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      ${(() => {
        const rows: string[] = [];
        for (let i = 0; i < highlights.length; i += 2) {
          const a = highlights[i];
          const b = highlights[i + 1];
          rows.push(`<tr>
            <td style="width:50%;vertical-align:top;padding:4px 10px 12px 0;">
              <div style="border-left:3px solid ${BRONZE};padding-left:12px;">
                <div style="font-weight:600;font-size:14px;color:${INK};margin-bottom:4px;">${esc(a.title)}</div>
                <p style="margin:0;font-size:13px;color:${MUTED};line-height:1.5;white-space:pre-wrap;">${esc(a.body)}</p>
              </div>
            </td>
            ${b ? `<td style="width:50%;vertical-align:top;padding:4px 0 12px 10px;">
              <div style="border-left:3px solid ${BRONZE};padding-left:12px;">
                <div style="font-weight:600;font-size:14px;color:${INK};margin-bottom:4px;">${esc(b.title)}</div>
                <p style="margin:0;font-size:13px;color:${MUTED};line-height:1.5;white-space:pre-wrap;">${esc(b.body)}</p>
              </div>
            </td>` : `<td style="width:50%;"></td>`}
          </tr>`);
        }
        return rows.join("");
      })()}
    </table>
  </div>` : ""}

  <!-- Scope of Work -->
  ${scope ? `
  ${sectionBar("section-scope-of-work", "Scope of work")}
  <div style="padding:20px 32px;border-bottom:1px solid ${BORDER};">
    <p style="margin:0;font-size:13.5px;color:${INK};line-height:1.65;white-space:pre-wrap;">${esc(scope)}</p>
  </div>` : ""}

  <!-- What's included — descriptions only, no per-line pricing (RELIC rule) -->
  ${costItems.length > 0 ? `
  ${sectionBar("whats-included-label", "What's Included")}
  <div style="padding:0 32px 12px;">
    ${costItems.map((item, i) => `
    <div style="padding:14px 0;${i === costItems.length - 1 ? "" : `border-bottom:1px solid ${BORDER};`}">
      <div style="font-weight:600;font-size:14px;color:${INK};">${esc(item.description || "—")}</div>
    </div>`).join("")}
  </div>

  ${costSection && costSection.show_total !== false ? `
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid ${BORDER};">
    <tr>
      <td style="padding:24px 32px;">
        <table role="presentation" align="right" cellspacing="0" cellpadding="0" style="width:320px;font-size:13.5px;">
          <tr><td style="padding:2px 0;font-weight:bold;color:${INK};">Total</td><td style="padding:2px 0;text-align:right;font-family:'Courier New',monospace;font-weight:bold;color:${INK};">${money(costTotal)}</td></tr>
          ${depositAmt > 0 ? `
          <tr><td colspan="2" style="padding:10px 0 4px;border-top:1px solid ${BORDER};"></td></tr>
          <tr><td style="padding:2px 0;color:${MUTED};">Deposit due</td><td style="padding:2px 0;text-align:right;font-family:'Courier New',monospace;color:${INK};">${money(depositAmt)}</td></tr>
          <tr><td style="padding:2px 0;color:${MUTED};">Balance due at completion</td><td style="padding:2px 0;text-align:right;font-family:'Courier New',monospace;color:${MUTED};">${money(balanceAtCompletion)}</td></tr>` : ""}
          <tr><td colspan="2" style="padding-top:12px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${CREAM};border:1px solid ${BRONZE};">
              <tr>
                <td style="padding:12px 18px;vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.08em;color:${BRONZE};">Quoted amount</td>
                <td style="padding:12px 18px 12px 24px;vertical-align:middle;text-align:right;font-family:'Courier New',monospace;font-weight:bold;font-size:16px;color:${INK};white-space:nowrap;">${money(costTotal)}</td>
              </tr>
            </table>
          </td></tr>
        </table>
      </td>
    </tr>
  </table>` : ""}` : ""}

  <!-- Gallery -->
  ${images.length > 0 ? `
  ${sectionBar("section-gallery", "Gallery")}
  <div style="padding:16px 32px 20px;border-bottom:1px solid ${BORDER};">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      ${images.reduce<string[][]>((rows, img, i) => {
        if (i % 3 === 0) rows.push([]);
        rows[rows.length - 1].push(img);
        return rows;
      }, []).map((row) => `
      <tr>
        ${row.map((url) => `
        <td style="width:33.33%;padding:4px;vertical-align:top;">
          <img src="${url}" alt="" style="width:100%;display:block;object-fit:cover;border:1px solid ${BORDER};" />
        </td>`).join("")}
        ${row.length < 3 ? Array(3 - row.length).fill('<td style="width:33.33%;"></td>').join("") : ""}
      </tr>`).join("")}
    </table>
  </div>` : ""}

  <!-- Approve CTA (email only) -->
  ${forEmail && approveUrl ? `
  <div style="text-align:center;padding:24px 32px;background:${CREAM};border-top:1px solid ${BORDER};border-bottom:1px solid ${BORDER};">
    <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;font-size:15px;color:${INK};margin-bottom:6px;">Ready to move forward?</div>
    <p style="margin:0 0 16px;font-size:13px;color:${MUTED};">Review the full proposal and sign off on the next page.</p>
    <a href="${approveUrl}" style="display:inline-block;background:${BRONZE};color:#fff;text-decoration:none;padding:14px 36px;font-size:15px;font-weight:bold;letter-spacing:0.04em;font-family:Georgia,'Times New Roman',serif;">Review &amp; Approve &rarr;</a>
    <p style="margin:12px 0 0;font-size:11px;color:${MUTED};">By approving, you agree to the scope and pricing of this proposal.</p>
  </div>` : ""}

  <!-- Terms -->
  ${biz.terms_text ? `
  <div style="padding:20px 32px 24px;border-top:1px solid ${BORDER};">
    <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};margin-bottom:8px;">Terms</div>
    <p style="margin:0;font-size:11.5px;color:${MUTED};white-space:pre-wrap;line-height:1.6;">${esc(biz.terms_text)}</p>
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

  <!-- Header -->
  <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:28px;">
    ${logoUrl ? `<img src="${logoUrl}" alt="${esc(biz.biz_name || "Wallflower RELIC")}" style="width:${headerLogoW}px;max-width:64%;height:auto;object-fit:contain;" />` : `<p style="margin:0;font-size:26px;font-weight:bold;color:#111;letter-spacing:0.04em;">${esc(biz.biz_name || "RELIC")}</p>`}
    <div style="text-align:right;">
      <h1 style="margin:0 0 6px;font-size:32px;font-weight:bold;color:#111;letter-spacing:0.04em;">PROPOSAL</h1>
      <p style="margin:0 0 10px;font-size:13px;font-weight:bold;text-transform:uppercase;letter-spacing:0.16em;color:${accent};">Custom Fabrication</p>
      ${biz.biz_address ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(biz.biz_address)}</p>` : ""}
      ${addressLine2 ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(addressLine2)}</p>` : ""}
      ${(biz.biz_city || biz.biz_state) ? `<p style="margin:2px 0;font-size:12px;color:#666;">United States</p>` : ""}
      ${biz.biz_phone ? `<p style="margin:6px 0 0;font-size:12px;color:#666;">${esc(biz.biz_phone)}</p>` : ""}
      ${website ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(website)}</p>` : ""}
    </div>
  </div>

  <!-- Thin rule -->
  <div style="border-top:1px solid #e5e5e5;margin-bottom:28px;"></div>

  <!-- Prepared For / Proposal Meta -->
  <table style="width:100%;border-collapse:collapse;margin-bottom:28px;">
    <tr>
      <td style="width:50%;vertical-align:top;padding-right:24px;">
        <p style="margin:0 0 10px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.14em;color:${accent};">Prepared For</p>
        <p style="margin:0;font-size:15px;font-weight:bold;color:#111;">${esc(project.client_name)}</p>
        ${project.company_name ? `<p style="margin:4px 0 0;font-size:13px;color:#555;">${esc(project.company_name)}</p>` : ""}
        ${project.client_phone ? `<p style="margin:4px 0 0;font-size:13px;color:#555;">${esc(project.client_phone)}</p>` : ""}
        ${project.client_email ? `<p style="margin:4px 0 0;font-size:13px;color:#555;">${esc(project.client_email)}</p>` : ""}
      </td>
      <td style="width:50%;vertical-align:top;padding-left:24px;">
        <table style="width:100%;font-size:13px;border-collapse:collapse;">
          <tr><td style="padding:4px 0;color:#666;font-weight:600;">Proposal #:</td><td style="padding:4px 0;text-align:right;font-weight:bold;">${esc(proposalNum)}</td></tr>
          <tr><td style="padding:4px 0;color:#666;font-weight:600;">Prepared:</td><td style="padding:4px 0;text-align:right;">${fmtDate(new Date().toISOString().split("T")[0])}</td></tr>
          ${validUntil ? `<tr><td style="padding:4px 0;color:#666;font-weight:600;">Valid Until:</td><td style="padding:4px 0;text-align:right;">${fmtDate(validUntil)}</td></tr>` : ""}
          ${project.start_date ? `<tr><td style="padding:4px 0;color:#666;font-weight:600;">Est. Start:</td><td style="padding:4px 0;text-align:right;">${fmtDate(project.start_date)}</td></tr>` : ""}
          ${project.due_date ? `<tr><td style="padding:4px 0;color:#666;font-weight:600;">Est. Completion:</td><td style="padding:4px 0;text-align:right;">${fmtDate(project.due_date)}</td></tr>` : ""}
        </table>
        <table style="width:100%;border-collapse:collapse;margin-top:12px;background:#f0f0f0;">
          <tr>
            <td style="padding:10px 14px;font-size:13px;font-weight:bold;color:#111;">Quoted Amount:</td>
            <td style="padding:10px 14px;text-align:right;font-size:14px;font-weight:bold;font-family:monospace;color:#111;">${money(quotedAmount)}</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>

  <!-- Project stripe -->
  <div style="background:${stripeColor};padding:6px 20px;">
    <p style="margin:0;font-size:11px;font-weight:bold;color:#fff;text-transform:uppercase;letter-spacing:0.14em;">Project</p>
  </div>
  <div style="padding:18px 20px;border-bottom:1px solid #f0f0f0;">
    <p style="margin:0;font-size:15px;font-weight:bold;color:#111;">${esc(project.project_name)}</p>
    ${project.project_description ? `<p style="margin:8px 0 0;font-size:13px;color:#555;line-height:1.6;">${esc(project.project_description).replace(/\n/g, "<br>")}</p>` : ""}
    ${project.timeline ? `<p style="margin:10px 0 0;font-size:12px;color:#888;">Timeline: ${esc(project.timeline)}</p>` : ""}
  </div>

  <!-- Scope of Work -->
  ${scope ? `
  <div style="background:${stripeColor};padding:6px 20px;margin-top:0;">
    <p style="margin:0;font-size:11px;font-weight:bold;color:#fff;text-transform:uppercase;letter-spacing:0.14em;">Scope of Work</p>
  </div>
  <div style="padding:18px 20px;border-bottom:1px solid #f0f0f0;">
    <p style="margin:0;font-size:13px;color:#555;line-height:1.7;white-space:pre-wrap;">${esc(scope)}</p>
  </div>` : ""}

  <!-- Cost Line Items -->
  ${costSection && costSection.items.length > 0 ? `
  <div style="background:${stripeColor};padding:6px 20px;margin-top:0;">
    <p style="margin:0;font-size:11px;font-weight:bold;color:#fff;text-transform:uppercase;letter-spacing:0.14em;">Pricing</p>
  </div>
  ${costSection.items.map((item) => `
  <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 20px;border-bottom:1px solid #f5f5f5;">
    <span style="font-size:13px;color:#333;">${esc(item.description)}</span>
    <span style="font-size:13px;font-weight:bold;font-family:monospace;white-space:nowrap;margin-left:20px;">${money(item.cost || 0)}</span>
  </div>`).join("")}
  ${costSection.show_total !== false ? (() => {
    const costTotal = costSection.items.reduce((s, it) => s + (it.cost || 0), 0);
    const deposit = costSection.deposit_amount || 0;
    const balance = costTotal - deposit;
    return `
  <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 20px;background:#f0f0f0;border-bottom:1px solid #e5e5e5;">
    <span style="font-size:13px;font-weight:bold;color:#111;">Total:</span>
    <span style="font-size:13px;font-weight:bold;font-family:monospace;color:#111;">${money(costTotal)}</span>
  </div>
  ${deposit > 0 ? `
  <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 20px;border-bottom:1px solid #f0f0f0;">
    <span style="font-size:13px;font-weight:bold;color:#333;">Deposit Due:</span>
    <span style="font-size:13px;font-weight:bold;font-family:monospace;color:#333;">${money(deposit)}</span>
  </div>
  <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 20px;border-bottom:1px solid #f0f0f0;">
    <span style="font-size:12px;color:#888;">Balance Due at Completion:</span>
    <span style="font-size:12px;font-family:monospace;color:#888;">${money(balance)}</span>
  </div>` : ""}`;
  })() : ""}` : ""}

  <!-- Project Highlights -->
  ${highlights.length > 0 ? `
  <div style="background:${stripeColor};padding:6px 20px;margin-top:0;">
    <p style="margin:0;font-size:11px;font-weight:bold;color:#fff;text-transform:uppercase;letter-spacing:0.14em;">Project Highlights</p>
  </div>
  <div style="padding:20px;border-bottom:1px solid #f0f0f0;">
    <table style="width:100%;border-collapse:collapse;">
      <tr>
        ${highlights.map((h) => `
        <td style="width:50%;vertical-align:top;padding:0 10px 0 0;">
          <div style="border-left:3px solid ${accent};padding-left:12px;margin-bottom:16px;">
            <p style="margin:0 0 4px;font-size:13px;font-weight:bold;color:#111;">${esc(h.title)}</p>
            <p style="margin:0;font-size:12px;color:#555;line-height:1.6;white-space:pre-wrap;">${esc(h.body)}</p>
          </div>
        </td>`).slice(0, 2).join("")}
      </tr>
      ${highlights.length > 2 ? `<tr>
        ${highlights.slice(2).map((h) => `
        <td style="width:50%;vertical-align:top;padding:10px 10px 0 0;">
          <div style="border-left:3px solid ${accent};padding-left:12px;margin-bottom:16px;">
            <p style="margin:0 0 4px;font-size:13px;font-weight:bold;color:#111;">${esc(h.title)}</p>
            <p style="margin:0;font-size:12px;color:#555;line-height:1.6;white-space:pre-wrap;">${esc(h.body)}</p>
          </div>
        </td>`).slice(0, 2).join("")}
      </tr>` : ""}
    </table>
  </div>` : ""}


  <!-- Gallery -->
  ${images.length > 0 ? `
  <div style="background:${stripeColor};padding:6px 20px;margin-top:0;">
    <p style="margin:0;font-size:11px;font-weight:bold;color:#fff;text-transform:uppercase;letter-spacing:0.14em;">Gallery</p>
  </div>
  <div style="padding:16px 20px 20px;border-bottom:1px solid #f0f0f0;">
    <table style="width:100%;border-collapse:collapse;">
      ${images.reduce<string[][]>((rows, img, i) => {
        if (i % 3 === 0) rows.push([]);
        rows[rows.length - 1].push(img);
        return rows;
      }, []).map((row) => `
      <tr>
        ${row.map((url) => `
        <td style="width:33.33%;padding:4px;vertical-align:top;">
          <img src="${url}" alt="" style="width:100%;display:block;object-fit:cover;" />
        </td>`).join("")}
        ${row.length < 3 ? Array(3 - row.length).fill('<td style="width:33.33%;"></td>').join("") : ""}
      </tr>`).join("")}
    </table>
  </div>` : ""}

  <!-- Approve CTA at bottom (email only) -->
  ${forEmail && approveUrl ? `
  <div style="padding:28px 20px;background:#faf8f3;border-top:3px solid ${accent};border-bottom:3px solid ${accent};text-align:center;">
    <p style="margin:0 0 6px;font-size:15px;font-weight:bold;color:#111;">Ready to move forward?</p>
    <p style="margin:0 0 20px;font-size:13px;color:#555;">Click the button below to approve this proposal.</p>
    <a href="${approveUrl}" style="display:inline-block;background:${accentDark};color:#fff;text-decoration:none;padding:16px 40px;font-size:16px;font-weight:bold;letter-spacing:0.04em;">✓ &nbsp;Approve This Proposal</a>
    <p style="margin:14px 0 0;font-size:11px;color:#aaa;">By approving, you agree to the terms of this proposal.</p>
  </div>` : ""}

  <!-- Terms -->
  ${biz.terms_text ? `
  <div style="margin-top:28px;padding-top:16px;border-top:1px solid #eee;">
    <p style="margin:0 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Terms</p>
    <p style="margin:0;font-size:9px;color:#888;white-space:pre-wrap;line-height:1.6;">${esc(biz.terms_text)}</p>
  </div>` : ""}

  <!-- Footer -->
  <div style="margin-top:36px;padding-top:14px;border-top:1px solid #eee;font-size:11px;color:#ccc;text-align:center;">
    ${biz.footer || `Wallflower RELIC Creative Rentals and Custom Builds &nbsp;&middot;&nbsp; (402) 235-8179<br/><span style="display:inline-block;margin-top:5px;">wallflower-relic.com</span>`}
  </div>

</div>`;
}

// ── Estimate-based proposal (new flow) ────────────────────────────────
// Used by the estimator page to render a print-friendly proposal directly
// from the estimate. Pulls in the estimate's proposal_* fields and computes
// totals from line_items + labor_items + markup.

interface EstimateProposalArgs {
  estimate: Estimate;
  biz?: BizInfo & { biz_email?: string; deposit_percent?: number };
  totals: { materialTotal: number; laborTotal: number; markupAmount: number; total: number };
  approveUrl?: string;
  forEmail?: boolean;
  // Suppress the per-estimate acceptance/signature block. Used when this
  // estimate is rendered as one section inside a combined master proposal,
  // where a single signature at the end covers every build.
  hideAcceptance?: boolean;
  // If the customer on this estimate works for a company, pass the
  // company's display name so the proposal can show "[Client] of [Company]"
  // in the "Prepared for" sections of the cover and body pages.
  clientCompany?: string;
  // The client's address (composed from their customer record). Shown under
  // both the client and the project on the proposal — the work site is the
  // client's address for this kind of work.
  clientAddress?: string;
}

/**
 * The customer's address for the proposal. Customers store the full address
 * in a single `address` column (e.g. "133 Antelope Circle, Tuscola, TX
 * 79562"), so this just normalizes it.
 */
export function composeClientAddress(
  c?: { address?: string | null } | null
): string {
  return (c?.address || "").trim();
}

export function generateEstimateProposalHtml({
  estimate,
  biz = {},
  totals,
  approveUrl,
  forEmail = false,
  hideAcceptance = false,
  clientCompany,
  clientAddress,
}: EstimateProposalArgs): string {
  // Address on the proposal is a Relic-only touch for now. The client's
  // address comes from their customer record; the job-site address is either
  // the same (default) or a separate address stored on the estimate.
  const isRelic = estimate.entity === "relic";
  const projectAddress =
    estimate.site_same_as_client === false && estimate.site_address
      ? estimate.site_address
      : clientAddress;
  const showClientAddress = isRelic && !!clientAddress;
  const showProjectAddress = isRelic && !!projectAddress;
  // Build a "Prepared for" string that includes the company if present.
  // Example: "Sarah Johnson of Acme Events"
  const preparedFor = estimate.client_name
    ? clientCompany
      ? `${estimate.client_name} of ${clientCompany}`
      : estimate.client_name
    : (clientCompany || "—");
  const highlights: ProposalHighlight[] = (estimate.proposal_highlights || []).filter((h) => h.included !== false);
  const scope = estimate.proposal_scope?.included !== false ? (estimate.proposal_scope?.body || "") : "";
  const includeImages = estimate.proposal_images_included !== false;
  const fieldNoteImages: string[] = includeImages ? (estimate.images || []) : [];
  // Project images — uploaded specifically for the proposal (separate
  // from field notes). Used in the body gallery and as a candidate for
  // the cover. Cover image is filtered out so it doesn't repeat.
  const coverImage = estimate.proposal_cover_image_url || "";
  const projectImages: string[] = (estimate.proposal_images || []).filter((u) => u !== coverImage);
  const logoUrl = biz.logo_url ?? "https://axiom.relicbuilt.com/wr-logo-black.png";
  const headerLogoW = biz.logo_width ?? 220; // was a hardcoded 440px
  const accent = biz.accent || "#5b642e";
  const accentDark = biz.accent_dark || "#454d23";

  const sentDate = estimate.proposal_sent_at
    ? new Date(estimate.proposal_sent_at)
    : new Date();
  const dateText = sentDate.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  // Proposal expires 30 days after it's sent. Same date is used as the
  // deposit due date once the client accepts.
  const expiresDate = estimate.proposal_expires_at
    ? new Date(estimate.proposal_expires_at)
    : new Date(sentDate.getTime() + 30 * 86400000);
  const expiresText = expiresDate.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  const addressLine2 = [biz.biz_city, biz.biz_state, biz.biz_zip].filter(Boolean).join(", ");

  // For email rendering, keep the layout simple (no shadows, no gaps).
  // For everything else (preview / public proposal page / PDF), render
  // each "page" as a separate sheet-of-paper card so it's obvious where
  // page 1 ends and page 2 begins. Print CSS resets the cards back to a
  // continuous flow so the PDF still page-breaks cleanly.
  const wrap = forEmail
    ? `style="max-width:680px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;background:#fff;"`
    : `style="max-width:760px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;"`;
  const pageGapHtml = forEmail
    ? ""
    : `<div class="proposal-page-gap" style="height:32px;background:transparent;"></div>`;

  const acceptanceStatement = "This is acceptance of the scope and the details provided in this proposal. Once signed and approved, we will add it to your project.";

  const acceptanceSection = hideAcceptance
    ? ""
    : approveUrl
    ? `
  <div style="margin-top:36px;padding:24px;background:#fafafa;border:1px solid #e5e5e5;border-left:3px solid ${accent};page-break-inside:avoid;">
    <h2 style="margin:0 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:0.16em;color:#111;font-weight:bold;">Accept This Proposal</h2>
    <p style="margin:0 0 16px;font-size:13px;color:#555;line-height:1.6;">
      ${acceptanceStatement}
    </p>
    <a href="${approveUrl}" style="display:inline-block;background:${accentDark};color:#fff;padding:14px 28px;text-decoration:none;font-weight:bold;letter-spacing:0.08em;font-size:13px;text-transform:uppercase;">
      Review &amp; Sign
    </a>
  </div>`
    : `
  <div style="margin-top:36px;border-top:2px solid #111;padding-top:24px;page-break-inside:avoid;">
    <h2 style="margin:0 0 16px;font-size:13px;text-transform:uppercase;letter-spacing:0.16em;color:#111;font-weight:bold;">Acceptance</h2>
    <p style="margin:0 0 32px;font-size:12px;color:#444;line-height:1.6;">
      ${acceptanceStatement}
    </p>
    <div style="display:flex;gap:32px;">
      <div style="flex:1;">
        <div style="border-bottom:1px solid #999;height:32px;"></div>
        <p style="margin:6px 0 0;font-size:11px;color:#666;text-transform:uppercase;letter-spacing:0.1em;">Client Signature</p>
      </div>
      <div style="width:160px;">
        <div style="border-bottom:1px solid #999;height:32px;"></div>
        <p style="margin:6px 0 0;font-size:11px;color:#666;text-transform:uppercase;letter-spacing:0.1em;">Date</p>
      </div>
    </div>
  </div>`;

  const highlightsHtml = highlights.length > 0 ? `
  <section style="margin-bottom:28px;">
    <p style="margin:0 0 10px;font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.14em;color:${accent};">Highlights</p>
    ${highlights.map((h) => `
      <div style="margin-bottom:12px;padding:14px 16px;background:#faf9f5;border-left:3px solid ${accent};page-break-inside:avoid;">
        ${h.title ? `<h3 style="margin:0 0 6px;font-size:15px;color:#111;font-weight:bold;">${esc(h.title)}</h3>` : ""}
        ${h.body ? `<p style="margin:0;font-size:13px;color:#333;line-height:1.75;white-space:pre-wrap;">${esc(h.body)}</p>` : ""}
      </div>
    `).join("")}
  </section>
  ` : "";

  const scopeHtml = scope ? `
  <section style="margin-bottom:28px;page-break-inside:avoid;">
    <p style="margin:0 0 10px;font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.14em;color:${accent};">Scope of Work</p>
    <div style="padding:16px 18px;background:#fafafa;border:1px solid #eee;">
      <p style="margin:0;font-size:13px;color:#333;line-height:1.8;white-space:pre-wrap;">${esc(scope)}</p>
    </div>
  </section>
  ` : "";

  // Final drawing: the approved build drawing, shown prominently so the
  // customer approves the design, not just the words.
  const finalDrawing = estimate.proposal_final_drawing_url || "";
  const finalDrawingHtml = finalDrawing ? `
  <section style="margin-bottom:32px;page-break-inside:avoid;">
    <p style="margin:0 0 12px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Final Drawing</p>
    <img src="${finalDrawing}" alt="Final drawing" style="width:100%;border:1px solid #e5e5e5;display:block;" />
  </section>
  ` : "";

  // Schedule: optional phase/timing rows so the customer sees the timeline
  // alongside the design and price.
  const scheduleItems = estimate.proposal_schedule?.included !== false
    ? (estimate.proposal_schedule?.items || []).filter((s) => s.phase || s.timing)
    : [];
  // Attachments: PDFs / documents the client can download from the proposal.
  const documents = (estimate.proposal_documents || []).filter((d) => d && d.url);
  const clip = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:6px;"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`;
  const documentsHtml = documents.length > 0 ? `
  <section style="margin-bottom:32px;page-break-inside:avoid;">
    <p style="margin:0 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Attachments</p>
    ${documents.map((d) => `
      <a href="${d.url}" style="display:block;margin:0 0 7px;font-size:13px;color:${accent};text-decoration:none;">${clip}${esc(d.name || "Document")}</a>
    `).join("")}
  </section>
  ` : "";

  const scheduleHtml = scheduleItems.length > 0 ? `
  <section style="margin-bottom:32px;page-break-inside:avoid;">
    <p style="margin:0 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Schedule</p>
    <table style="width:100%;border-collapse:collapse;">
      ${scheduleItems.map((s) => `
        <tr style="border-bottom:1px solid #eee;">
          <td style="padding:9px 0;font-size:13px;color:#111;font-weight:bold;">${esc(s.phase)}</td>
          <td style="padding:9px 0;text-align:right;font-size:13px;color:#666;">${esc(s.timing)}</td>
        </tr>
      `).join("")}
    </table>
  </section>
  ` : "";

  // Project images: dedicated proposal images, excluding the cover (which
  // gets its own page). Two-column gallery in the body of the proposal.
  const projectImagesHtml = projectImages.length > 0 ? `
  <section style="margin-bottom:32px;">
    <p style="margin:0 0 12px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Project Images</p>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px;">
      ${projectImages.map((url) => `
        <img src="${url}" alt="Project image" style="width:100%;border:1px solid #e5e5e5;display:block;page-break-inside:avoid;" />
      `).join("")}
    </div>
  </section>
  ` : "";

  // Field-note images: from iPad markup app, optional inclusion.
  const fieldNoteImagesHtml = fieldNoteImages.length > 0 ? `
  <section style="margin-bottom:32px;">
    <p style="margin:0 0 12px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Reference Notes</p>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px;">
      ${fieldNoteImages.map((url) => `
        <img src="${url}" alt="Field note" style="width:100%;border:1px solid #e5e5e5;display:block;page-break-inside:avoid;" />
      `).join("")}
    </div>
  </section>
  ` : "";

  // Inline styles for the cover and body cards. They share the page card
  // look (white bg, padding, shadow on screen) but the cover layout is
  // a centered flex column and forces a page break after.
  const cardBaseStyle = forEmail
    ? "background:#fff;padding:32px 40px;"
    : "background:#fff;padding:48px;box-shadow:0 2px 12px rgba(0,0,0,0.08);";

  // Cover page: logo + title block at the top, large hero image below.
  // Renders only if a cover image is selected. Wrapped in its own page
  // card so it visually separates from the body on screen, and uses
  // page-break-after for the printed PDF.
  //
  // Sizing: Letter is 11in tall. With 0.5in @page margins on each side
  // and the page card's 48px padding, the available area is ~9in. Keep
  // the section min-height comfortably under that so it doesn't
  // overflow into a second page before the page-break-after fires.
  const coverPageHtml = coverImage ? `
  <section class="proposal-page proposal-cover" style="${cardBaseStyle}page-break-after:always;display:flex;flex-direction:column;align-items:center;text-align:center;min-height:8.25in;">
    ${logoUrl ? `<img src="${logoUrl}" alt="${esc(biz.biz_name || "RELIC")}" style="width:88%;max-width:660px;height:auto;object-fit:contain;margin-bottom:18px;" />` : `<p style="margin:0 0 18px;font-size:34px;font-weight:bold;color:#111;">${esc(biz.biz_name || "RELIC")}</p>`}
    <div style="margin-bottom:18px;">
      <p style="margin:0;font-size:10px;text-transform:uppercase;letter-spacing:0.16em;color:#bbb;">Proposal</p>
      <p style="margin:4px 0 0;font-size:13px;font-weight:bold;text-transform:uppercase;letter-spacing:0.18em;color:${accent};">Custom Fabrication</p>
      <h1 style="margin:8px 0 0;font-size:30px;font-weight:bold;color:#111;letter-spacing:0.02em;">${esc(estimate.project_name || "")}</h1>
      <p style="margin:10px 0 0;font-size:17px;color:#555;">Prepared for ${esc(preparedFor)}</p>
      <p style="margin:10px 0 0;font-size:12px;color:#999;font-family:monospace;">${esc(estimate.estimate_number)} &nbsp;·&nbsp; ${dateText}</p>
    </div>
    <div style="flex:1;display:flex;align-items:center;justify-content:center;width:100%;">
      <img src="${coverImage}" alt="Project cover" style="max-width:100%;max-height:5.25in;object-fit:contain;border:1px solid #e5e5e5;" />
    </div>
  </section>
  ` : "";

  // Lump-sum cost — client sees just the total + deposit + balance.
  // The materials/labor/markup breakdown is intentionally hidden so the
  // proposal reads as a fixed-price quote.
  const depositPct = Number((estimate as { deposit_percent?: number }).deposit_percent ?? biz.deposit_percent ?? 0);
  const payInFull = (estimate as { pay_in_full?: boolean }).pay_in_full === true;
  const depositAmt = Math.round(totals.total * (depositPct / 100) * 100) / 100;
  const balanceAmt = Math.round((totals.total - depositAmt) * 100) / 100;
  const showSchedule = !payInFull && depositPct > 0 && depositPct < 100;
  const costHtml = `
  <section style="margin-bottom:32px;page-break-inside:avoid;">
    <p style="margin:0 0 8px;font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.14em;color:${accent};">Investment</p>
    <table style="width:100%;border-collapse:collapse;">
      <tr style="border-top:2px solid ${accent};border-bottom:2px solid ${accent};">
        <td style="padding:14px 0;font-size:18px;font-weight:bold;color:#111;">Project Total</td>
        <td style="padding:14px 0;text-align:right;font-size:22px;font-family:monospace;font-weight:bold;color:#111;">${money(totals.total)}</td>
      </tr>
      ${showSchedule ? `
      <tr>
        <td style="padding:12px 0 4px;font-size:13px;color:#555;">Deposit (${depositPct}%) — to schedule &amp; begin work</td>
        <td style="padding:12px 0 4px;text-align:right;font-size:14px;font-family:monospace;color:#111;">${money(depositAmt)}</td>
      </tr>
      <tr>
        <td style="padding:2px 0;font-size:13px;color:#555;">Balance (${100 - depositPct}%) — due on completion</td>
        <td style="padding:2px 0;text-align:right;font-size:14px;font-family:monospace;color:#111;">${money(balanceAmt)}</td>
      </tr>` : ""}
    </table>
    <p style="margin:14px 0 0;font-size:11px;color:#999;font-style:italic;line-height:1.5;">
      This proposal is valid through <strong style="color:#555;font-style:normal;">${expiresText}</strong>.
    </p>
  </section>
  `;

  const termsHtml = biz.terms_text ? `
  <section style="margin-bottom:24px;page-break-inside:avoid;">
    <p style="margin:0 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Terms</p>
    <p style="margin:0;font-size:9px;color:#888;white-space:pre-wrap;line-height:1.6;">${esc(biz.terms_text)}</p>
  </section>
  ` : "";

  // ── RELIC estimate proposal ─────────────────────────────────────────
  // Entire bronze-on-white render. Same multi-page structure (cover +
  // body card, acceptance block, Investment section) but reskinned to
  // match the RELIC invoice/proposal documents. Preserves acceptance,
  // approveUrl, hideAcceptance, forEmail and cover-page behavior.
  if (isRelic) {
    const BRONZE = "#906a3a";
    const INK = "#1a1a17";
    const MUTED = "#6b6a63";
    const BORDER = "#e5e0d8";
    const CREAM = "#f8f4ea";
    const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || "https://relicbuilt.com").replace(/\/+$/, "");
    const shieldUrl = `${siteBase}/brand/relic/shield-bronze-lg.png`;
    const wordmarkUrl = `${siteBase}/brand/relic/wordmark.png`;
    const proposalLabelUrl = `${siteBase}/brand/relic/proposal-label.png`;
    const numChars = String(estimate.estimate_number || "").split("");
    // Centered address strip for the footer; map-link wrapping defeats
    // Gmail's blue auto-link styling.
    const streetLine = biz.biz_address || "";
    const cityStateLine = addressLine2;
    const fullAddr = [streetLine, cityStateLine].filter(Boolean).join(", ");
    const mapsHref = fullAddr ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}` : "";
    const noLinkStyle = `color:${MUTED};text-decoration:none;`;
    const addrLink = (txt: string) => mapsHref
      ? `<a href="${mapsHref}" style="${noLinkStyle}">${esc(txt)}</a>`
      : esc(txt);
    const telHref = (biz.biz_phone || "").replace(/\D+/g, "");
    const website = biz.website ?? "relicbuilt.com";
    const contactLinked = [
      website ? `<a href="https://${esc(website)}" style="${noLinkStyle}">${esc(website)}</a>` : "",
      biz.biz_phone && telHref ? `<a href="tel:${telHref}" style="${noLinkStyle}">${esc(biz.biz_phone)}</a>` : "",
    ].filter(Boolean).join(' · ');
    // Shared title bar + masthead block, reused on both the cover and the
    // body card.
    const titleBar = `
      <div style="background:${BRONZE};color:#fff;padding:16px 32px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="vertical-align:middle;width:1%;white-space:nowrap;">
              <img src="${proposalLabelUrl}" alt="Proposal" width="170" height="28" style="width:170px;height:28px;display:block;" />
            </td>
            <td style="width:32px;">&nbsp;</td>
            <td style="vertical-align:middle;text-align:right;">
              <div style="display:inline-block;border:1px solid #fff;">
                ${numChars.map((c, i) => `<span style="display:inline-block;width:${c === "-" ? 10 : 15}px;line-height:28px;text-align:center;color:#fff;font-family:'Courier New',monospace;font-weight:bold;${i === 0 ? "" : "border-left:1px solid #fff;"}">${esc(c)}</span>`).join("")}
              </div>
            </td>
          </tr>
        </table>
      </div>`;
    const masthead = `
      <div style="padding:24px 32px 16px;text-align:center;">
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
      <div style="padding-bottom:20px;border-bottom:1px solid ${BORDER};"></div>`;

    const relicWrap = forEmail
      ? `style="max-width:680px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};background:#fff;"`
      : `style="max-width:760px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};"`;
    const relicCardStyle = forEmail
      ? `background:#fff;border:1px solid ${BRONZE};`
      : `background:#fff;border:1px solid ${BRONZE};box-shadow:0 2px 12px rgba(0,0,0,0.06);`;

    // Cover page (optional) — bronze title bar, shield + wordmark, project
    // name, prepared-for line, cover image hero.
    const relicCoverHtml = coverImage ? `
    <section class="proposal-page proposal-cover" style="${relicCardStyle}page-break-after:always;min-height:8.25in;display:flex;flex-direction:column;">
      ${titleBar}
      ${masthead}
      <div style="padding:28px 32px;text-align:center;">
        <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-weight:bold;font-size:28px;color:${INK};letter-spacing:0.02em;">${esc(estimate.project_name || "")}</h1>
        <p style="margin:10px 0 0;font-size:15px;color:${MUTED};">Prepared for <strong style="color:${INK};font-weight:600;">${esc(preparedFor)}</strong></p>
        <p style="margin:6px 0 0;font-family:'Courier New',monospace;font-size:12px;color:${MUTED};">${esc(estimate.estimate_number)} &middot; ${dateText}</p>
      </div>
      <div style="flex:1;display:flex;align-items:center;justify-content:center;padding:0 32px 32px;">
        <img src="${coverImage}" alt="Project cover" style="max-width:100%;max-height:5.25in;object-fit:contain;border:1px solid ${BORDER};" />
      </div>
    </section>` : "";

    // Section bar — Blueprint PNG for every bronze header; the <img> src
    // is a baked asset (scripts/render-relic-blueprint-assets.ts) because
    // email clients strip @font-face.
    const bar = (slug: string, alt: string) => `
    <div style="background:${BRONZE};padding:11px 32px;">
      <img src="${siteBase}/brand/relic/${slug}.png" alt="${esc(alt)}" width="260" height="20" style="width:260px;height:20px;display:block;max-width:100%;" />
    </div>`;

    const relicHighlights = highlights.length > 0 ? `
      ${bar("section-project-highlights", "Project highlights")}
      <div style="padding:20px 32px;border-bottom:1px solid ${BORDER};">
        ${highlights.map((h) => `
          <div style="margin-bottom:14px;padding:14px 16px;background:${CREAM};border-left:3px solid ${BRONZE};page-break-inside:avoid;">
            ${h.title ? `<div style="font-weight:600;font-size:14.5px;color:${INK};margin-bottom:4px;">${esc(h.title)}</div>` : ""}
            ${h.body ? `<p style="margin:0;font-size:13px;color:${INK};line-height:1.7;white-space:pre-wrap;">${esc(h.body)}</p>` : ""}
          </div>`).join("")}
      </div>` : "";

    const relicScope = scope ? `
      ${bar("section-scope-of-work", "Scope of work")}
      <div style="padding:20px 32px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
        <p style="margin:0;font-size:13.5px;color:${INK};line-height:1.7;white-space:pre-wrap;">${esc(scope)}</p>
      </div>` : "";

    const relicFinalDrawing = finalDrawing ? `
      ${bar("section-final-drawing", "Final drawing")}
      <div style="padding:16px 32px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
        <img src="${finalDrawing}" alt="Final drawing" style="width:100%;display:block;border:1px solid ${BORDER};" />
      </div>` : "";

    const relicProjectImages = projectImages.length > 0 ? `
      ${bar("section-project-images", "Project images")}
      <div style="padding:16px 32px;border-bottom:1px solid ${BORDER};">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${projectImages.reduce<string[][]>((rows, img, i) => {
            if (i % 2 === 0) rows.push([]);
            rows[rows.length - 1].push(img);
            return rows;
          }, []).map((row) => `
          <tr>
            ${row.map((url) => `<td style="width:50%;padding:4px;vertical-align:top;"><img src="${url}" alt="" style="width:100%;display:block;object-fit:cover;border:1px solid ${BORDER};" /></td>`).join("")}
            ${row.length < 2 ? '<td style="width:50%;"></td>' : ""}
          </tr>`).join("")}
        </table>
      </div>` : "";

    const relicFieldNotes = fieldNoteImages.length > 0 ? `
      ${bar("section-reference-notes", "Reference notes")}
      <div style="padding:16px 32px;border-bottom:1px solid ${BORDER};">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${fieldNoteImages.reduce<string[][]>((rows, img, i) => {
            if (i % 2 === 0) rows.push([]);
            rows[rows.length - 1].push(img);
            return rows;
          }, []).map((row) => `
          <tr>
            ${row.map((url) => `<td style="width:50%;padding:4px;vertical-align:top;"><img src="${url}" alt="" style="width:100%;display:block;object-fit:cover;border:1px solid ${BORDER};" /></td>`).join("")}
            ${row.length < 2 ? '<td style="width:50%;"></td>' : ""}
          </tr>`).join("")}
        </table>
      </div>` : "";

    const relicSchedule = scheduleItems.length > 0 ? `
      ${bar("section-schedule", "Schedule")}
      <div style="padding:8px 32px 16px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
        <table style="width:100%;border-collapse:collapse;">
          ${scheduleItems.map((s) => `
            <tr>
              <td style="padding:10px 0;border-bottom:1px solid ${BORDER};font-size:13.5px;font-weight:600;color:${INK};">${esc(s.phase)}</td>
              <td style="padding:10px 0;border-bottom:1px solid ${BORDER};font-size:13px;color:${MUTED};text-align:right;font-family:'Courier New',monospace;">${esc(s.timing)}</td>
            </tr>`).join("")}
        </table>
      </div>` : "";

    const clipRelic = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="${BRONZE}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:6px;"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`;
    const relicDocuments = documents.length > 0 ? `
      ${bar("section-attachments", "Attachments")}
      <div style="padding:14px 32px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
        ${documents.map((d) => `<a href="${d.url}" style="display:block;margin:0 0 7px;font-size:13px;color:${BRONZE};text-decoration:none;">${clipRelic}${esc(d.name || "Document")}</a>`).join("")}
      </div>` : "";

    // Investment — lump-sum Total + optional deposit/balance row; cream
    // "Project Total" highlight block.
    const relicCost = `
      ${bar("section-investment", "Investment")}
      <div style="padding:20px 32px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
        <table style="width:100%;border-collapse:collapse;">
          <tr style="border-top:2px solid ${BRONZE};border-bottom:1px solid ${BORDER};">
            <td style="padding:14px 0;font-size:16px;font-weight:bold;color:${INK};">Project total</td>
            <td style="padding:14px 0;text-align:right;font-size:20px;font-family:'Courier New',monospace;font-weight:bold;color:${INK};">${money(totals.total)}</td>
          </tr>
          ${showSchedule ? `
          <tr>
            <td style="padding:12px 0 4px;font-size:13px;color:${MUTED};">Deposit (${depositPct}%) — to schedule &amp; begin work</td>
            <td style="padding:12px 0 4px;text-align:right;font-size:14px;font-family:'Courier New',monospace;color:${INK};">${money(depositAmt)}</td>
          </tr>
          <tr>
            <td style="padding:2px 0;font-size:13px;color:${MUTED};">Balance (${100 - depositPct}%) — due on completion</td>
            <td style="padding:2px 0;text-align:right;font-size:14px;font-family:'Courier New',monospace;color:${INK};">${money(balanceAmt)}</td>
          </tr>` : ""}
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:14px;background:${CREAM};border:1px solid ${BRONZE};">
          <tr>
            <td style="padding:12px 18px;vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.08em;color:${BRONZE};">Quoted amount</td>
            <td style="padding:12px 18px 12px 24px;vertical-align:middle;text-align:right;font-family:'Courier New',monospace;font-weight:bold;font-size:16px;color:${INK};white-space:nowrap;">${money(totals.total)}</td>
          </tr>
        </table>
        <p style="margin:14px 0 0;font-size:11.5px;color:${MUTED};font-style:italic;line-height:1.5;">
          This proposal is valid through <strong style="color:${INK};font-style:normal;">${expiresText}</strong>.
        </p>
      </div>`;

    const relicTerms = biz.terms_text ? `
      <div style="padding:20px 32px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
        <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};margin-bottom:8px;">Terms</div>
        <p style="margin:0;font-size:11.5px;color:${MUTED};white-space:pre-wrap;line-height:1.6;">${esc(biz.terms_text)}</p>
      </div>` : "";

    const relicAcceptance = hideAcceptance
      ? ""
      : approveUrl
      ? `
      <div style="padding:28px 32px;background:${CREAM};border-top:1px solid ${BRONZE};border-bottom:1px solid ${BRONZE};text-align:center;page-break-inside:avoid;">
        <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;font-size:15px;color:${INK};margin-bottom:6px;">Ready to move forward?</div>
        <p style="margin:0 0 16px;font-size:13px;color:${MUTED};line-height:1.6;">${esc(acceptanceStatement)}</p>
        <a href="${approveUrl}" style="display:inline-block;background:${BRONZE};color:#fff;text-decoration:none;padding:14px 36px;font-size:15px;font-weight:bold;letter-spacing:0.04em;font-family:Georgia,'Times New Roman',serif;">Review &amp; Sign &rarr;</a>
        <p style="margin:12px 0 0;font-size:11px;color:${MUTED};">By approving, you agree to the scope and pricing of this proposal.</p>
      </div>`
      : `
      <div style="padding:28px 32px;border-top:1px solid ${BORDER};page-break-inside:avoid;">
        <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};margin-bottom:10px;">Acceptance</div>
        <p style="margin:0 0 24px;font-size:12.5px;color:${INK};line-height:1.6;">${esc(acceptanceStatement)}</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="width:70%;padding-right:24px;vertical-align:bottom;">
              <div style="border-bottom:1px solid ${INK};height:36px;"></div>
              <p style="margin:6px 0 0;font-size:11px;color:${MUTED};text-transform:uppercase;letter-spacing:0.1em;">Client signature</p>
            </td>
            <td style="width:30%;vertical-align:bottom;">
              <div style="border-bottom:1px solid ${INK};height:36px;"></div>
              <p style="margin:6px 0 0;font-size:11px;color:${MUTED};text-transform:uppercase;letter-spacing:0.1em;">Date</p>
            </td>
          </tr>
        </table>
      </div>`;

    return `
<style>
  @media print {
    .proposal-page { box-shadow: none !important; border: none !important; }
    .proposal-page-gap { display: none !important; }
  }
</style>
<div ${relicWrap}>

  ${relicCoverHtml}
  ${coverImage ? pageGapHtml : ""}

  <section class="proposal-page proposal-body" style="${relicCardStyle}">

    ${titleBar}
    ${masthead}

    <!-- Prepared For + Meta -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-bottom:1px solid ${BORDER};">
      <tr>
        <td style="width:50%;padding:22px 16px 22px 32px;vertical-align:top;">
          <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};">Prepared for</div>
          <div style="margin-top:8px;font-weight:600;font-size:15px;color:${INK};">${esc(preparedFor)}</div>
          ${showClientAddress ? `<div style="font-size:12.5px;color:${MUTED};margin-top:4px;">${esc(clientAddress!)}</div>` : ""}
        </td>
        <td style="width:50%;padding:22px 32px 22px 16px;vertical-align:top;">
          <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};">Project</div>
          <div style="margin-top:8px;font-weight:600;font-size:15px;color:${INK};">${esc(estimate.project_name || "—")}</div>
          ${showProjectAddress ? `<div style="font-size:12.5px;color:${MUTED};margin-top:4px;">${esc(projectAddress!)}</div>` : ""}
          <div style="margin-top:10px;font-family:'Courier New',monospace;font-size:12px;color:${MUTED};">${esc(estimate.estimate_number)} &middot; ${dateText}</div>
        </td>
      </tr>
    </table>

    ${relicHighlights}
    ${relicScope}
    ${relicFinalDrawing}
    ${relicProjectImages}
    ${relicFieldNotes}
    ${relicSchedule}
    ${relicDocuments}
    ${relicCost}
    ${relicTerms}
    ${relicAcceptance}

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

  </section>

</div>`;
  }

  return `
<style>
  /* On screen: each "page" is a sheet of paper with shadow + gap.
     In print/PDF: collapse those styles so pages render seamlessly. */
  @media print {
    .proposal-page { box-shadow: none !important; padding: 0 !important; min-height: 0 !important; }
    .proposal-page-gap { display: none !important; }
  }
</style>
<div ${wrap}>

  ${coverPageHtml}
  ${coverImage ? pageGapHtml : ""}

  <section class="proposal-page proposal-body" style="${cardBaseStyle}">

  <!-- Header -->
  <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:28px;">
    ${logoUrl ? `<img src="${logoUrl}" alt="${esc(biz.biz_name || "Wallflower RELIC")}" style="width:${headerLogoW}px;max-width:64%;height:auto;object-fit:contain;" />` : `<p style="margin:0;font-size:26px;font-weight:bold;color:#111;letter-spacing:0.04em;">${esc(biz.biz_name || "RELIC")}</p>`}
    <div style="text-align:right;">
      <h1 style="margin:0 0 6px;font-size:32px;font-weight:bold;color:#111;letter-spacing:0.04em;">PROPOSAL</h1>
      <p style="margin:0 0 10px;font-size:13px;font-weight:bold;text-transform:uppercase;letter-spacing:0.16em;color:${accent};">Custom Fabrication</p>
      ${biz.biz_address ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(biz.biz_address)}</p>` : ""}
      ${addressLine2 ? `<p style="margin:2px 0;font-size:12px;color:#666;">${esc(addressLine2)}</p>` : ""}
      ${biz.biz_phone ? `<p style="margin:6px 0 0;font-size:12px;color:#666;">${esc(biz.biz_phone)}</p>` : ""}
    </div>
  </div>

  <div style="border-top:1px solid #e5e5e5;margin-bottom:28px;"></div>

  <!-- Project / Client / Number -->
  <div style="display:flex;gap:24px;margin-bottom:32px;">
    <div style="flex:1;">
      <p style="margin:0 0 4px;font-size:10px;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Prepared For</p>
      <p style="margin:0;font-size:15px;font-weight:bold;color:#111;">${esc(preparedFor)}</p>
      ${showClientAddress ? `<p style="margin:4px 0 0;font-size:12px;color:#666;">${esc(clientAddress!)}</p>` : ""}
    </div>
    <div style="flex:1;">
      <p style="margin:0 0 4px;font-size:10px;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Project</p>
      <p style="margin:0;font-size:15px;font-weight:bold;color:#111;">${esc(estimate.project_name || "—")}</p>
      ${showProjectAddress ? `<p style="margin:4px 0 0;font-size:12px;color:#666;">${esc(projectAddress!)}</p>` : ""}
    </div>
    <div style="text-align:right;">
      <p style="margin:0 0 4px;font-size:10px;text-transform:uppercase;letter-spacing:0.12em;color:#bbb;">Proposal #</p>
      <p style="margin:0;font-size:13px;font-family:monospace;color:#555;">${esc(estimate.estimate_number)}</p>
      <p style="margin:4px 0 0;font-size:12px;color:#666;">${dateText}</p>
    </div>
  </div>

  ${highlightsHtml}
  ${scopeHtml}
  ${finalDrawingHtml}
  ${projectImagesHtml}
  ${fieldNoteImagesHtml}
  ${scheduleHtml}
  ${documentsHtml}
  ${costHtml}
  ${termsHtml}
  ${acceptanceSection}

  <div style="margin-top:36px;padding-top:14px;border-top:1px solid #eee;font-size:11px;color:#ccc;text-align:center;">
    ${biz.footer || `Wallflower RELIC Creative Rentals and Custom Builds &nbsp;&middot;&nbsp; (402) 235-8179<br/><span style="display:inline-block;margin-top:5px;">wallflower-relic.com</span>`}
  </div>

  </section>

</div>`;
}

export interface MasterProposalBuild {
  estimate: Estimate;
  totals: { materialTotal: number; laborTotal: number; markupAmount: number; total: number };
}

/**
 * A combined "master proposal" — the client-facing document covering every
 * build grouped under a master project. Client-facing means NO itemization:
 * each build shows only its lump-sum total, a plain-language "What's included"
 * scope, and any visuals / documents attached to that build. Used for the PDF
 * and the email; the live page renders its own interactive per-build sign-off.
 */
export function generateMasterProposalHtml({
  masterName,
  builds,
  biz = {},
  clientCompany,
  clientAddress,
  forEmail = false,
  sentAt,
  expiresAt,
  logoUrl,
  brandName = "RELIC",
}: {
  masterName: string;
  builds: MasterProposalBuild[];
  biz?: BizInfo & { biz_email?: string; deposit_percent?: number };
  clientCompany?: string;
  clientAddress?: string;
  forEmail?: boolean;
  sentAt?: string;
  expiresAt?: string;
  logoUrl?: string;
  brandName?: string;
}): string {
  const accent = biz.accent || "#5b642e";
  // Only builds the client can still act on (not already declined) appear.
  const activeBuilds = builds.filter((b) => b.estimate.proposal_status !== "declined");
  const grandTotal = activeBuilds.reduce((s, b) => s + (b.totals.total || 0), 0);
  const first = activeBuilds[0]?.estimate || builds[0]?.estimate;
  const clientName = first?.client_name || "";
  const preparedFor = clientName
    ? clientCompany ? `${clientName} of ${clientCompany}` : clientName
    : (clientCompany || "—");
  const dateText = (sentAt ? new Date(sentAt) : new Date()).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const expiresText = expiresAt
    ? new Date(expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
    : "";
  const wrapMax = forEmail ? 680 : 760;
  const shield = logoUrl || biz.logo_url || "";

  // ── RELIC master proposal ──────────────────────────────────────────
  // Bronze-on-white render when the master's first (and all) builds are a
  // RELIC estimate. Keeps cover + per-build section structure; per-build
  // sections are services-only (no per-line pricing) with a cream total.
  const isRelicMaster = (first?.entity || activeBuilds[0]?.estimate?.entity) === "relic";
  if (isRelicMaster) {
    const BRONZE = "#906a3a";
    const INK = "#1a1a17";
    const MUTED = "#6b6a63";
    const BORDER = "#e5e0d8";
    const CREAM = "#f8f4ea";
    const siteBase = (process.env.NEXT_PUBLIC_SITE_URL || "https://relicbuilt.com").replace(/\/+$/, "");
    const shieldUrl = `${siteBase}/brand/relic/shield-bronze-lg.png`;
    const wordmarkUrl = `${siteBase}/brand/relic/wordmark.png`;
    const proposalLabelUrl = `${siteBase}/brand/relic/proposal-label.png`;
    const whatsIncludedLabelUrl = `${siteBase}/brand/relic/whats-included-label.png`;

    const wrapAttr = forEmail
      ? `style="max-width:${wrapMax}px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};background:#fff;"`
      : `style="max-width:${wrapMax}px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:${INK};"`;
    const cardStyle = forEmail
      ? `background:#fff;border:1px solid ${BRONZE};`
      : `background:#fff;border:1px solid ${BRONZE};box-shadow:0 2px 12px rgba(0,0,0,0.06);margin-bottom:24px;`;

    const summaryRowsRelic = activeBuilds.map((b, i) => `
      <tr>
        <td style="padding:12px 0;${i === activeBuilds.length - 1 ? "" : `border-bottom:1px solid ${BORDER};`}font-size:14px;color:${INK};">${esc(b.estimate.project_name || b.estimate.estimate_number)}</td>
        <td style="padding:12px 0;${i === activeBuilds.length - 1 ? "" : `border-bottom:1px solid ${BORDER};`}font-size:14px;color:${INK};font-family:'Courier New',monospace;text-align:right;white-space:nowrap;font-weight:600;">${money(b.totals.total)}</td>
      </tr>`).join("");

    const coverRelic = `
    <section style="${cardStyle}">
      <!-- Title bar — Blueprint "Proposal" label + date on the right -->
      <div style="background:${BRONZE};color:#fff;padding:16px 32px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="vertical-align:middle;width:1%;white-space:nowrap;">
              <img src="${proposalLabelUrl}" alt="Combined Proposal" width="170" height="28" style="width:170px;height:28px;display:block;" />
            </td>
            <td style="width:32px;">&nbsp;</td>
            <td style="vertical-align:middle;text-align:right;font-family:'Courier New',monospace;font-size:12px;letter-spacing:0.04em;">${esc(dateText)}</td>
          </tr>
        </table>
      </div>

      <!-- Masthead: shield + wordmark centered -->
      <div style="padding:24px 32px 16px;text-align:center;">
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
      <div style="padding-bottom:20px;border-bottom:1px solid ${BORDER};"></div>

      <!-- Project title block -->
      <div style="padding:24px 32px;border-bottom:1px solid ${BORDER};">
        <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-weight:bold;font-size:24px;color:${INK};letter-spacing:0.02em;">${esc(masterName)}</h1>
        <p style="margin:8px 0 0;font-size:14px;color:${MUTED};">Prepared for <strong style="color:${INK};font-weight:600;">${esc(preparedFor)}</strong>${clientAddress ? ` &middot; ${esc(clientAddress)}` : ""}</p>
      </div>

      <!-- What's included — Blueprint PNG label + Courier build-count suffix -->
      <div style="background:${BRONZE};padding:11px 32px;">
        <table role="presentation" cellspacing="0" cellpadding="0">
          <tr>
            <td style="vertical-align:middle;padding-right:12px;">
              <img src="${whatsIncludedLabelUrl}" alt="What's Included" width="200" height="20" style="width:200px;height:20px;display:block;" />
            </td>
            <td style="vertical-align:middle;font-family:'Courier New',monospace;font-size:13px;color:#fff;font-weight:bold;">(${activeBuilds.length} ${activeBuilds.length === 1 ? "build" : "builds"})</td>
          </tr>
        </table>
      </div>
      <div style="padding:8px 32px 20px;">
        <table style="width:100%;border-collapse:collapse;">
          <tbody>${summaryRowsRelic}</tbody>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:14px;background:${CREAM};border:1px solid ${BRONZE};">
          <tr>
            <td style="padding:14px 18px;vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.08em;color:${BRONZE};">Total investment</td>
            <td style="padding:14px 18px 14px 24px;vertical-align:middle;text-align:right;font-family:'Courier New',monospace;font-weight:bold;font-size:18px;color:${INK};white-space:nowrap;">${money(grandTotal)}</td>
          </tr>
        </table>
        <p style="margin:16px 0 0;font-size:13px;color:${INK};line-height:1.6;">
          Each build can be approved on its own — review the details below and sign off on the ones you&rsquo;d like to move forward with.
        </p>
        ${expiresText ? `<p style="margin:10px 0 0;font-size:12px;color:${MUTED};">This proposal is valid through <strong style="color:${INK};">${esc(expiresText)}</strong>.</p>` : ""}
      </div>

      <!-- Footer — centered address + "Thank you — RELIC" -->
      ${(() => {
        const streetLine = biz.biz_address || "";
        const cityStateLine = [biz.biz_city, biz.biz_state, biz.biz_zip].filter(Boolean).join(", ");
        const fullAddr = [streetLine, cityStateLine].filter(Boolean).join(", ");
        const mapsHref = fullAddr ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}` : "";
        const noLinkStyle = `color:${MUTED};text-decoration:none;`;
        const addrLink = (txt: string) => mapsHref
          ? `<a href="${mapsHref}" style="${noLinkStyle}">${esc(txt)}</a>`
          : esc(txt);
        const telHref = (biz.biz_phone || "").replace(/\D+/g, "");
        const website = biz.website ?? "relicbuilt.com";
        const contactLinked = [
          website ? `<a href="https://${esc(website)}" style="${noLinkStyle}">${esc(website)}</a>` : "",
          biz.biz_phone && telHref ? `<a href="tel:${telHref}" style="${noLinkStyle}">${esc(biz.biz_phone)}</a>` : "",
        ].filter(Boolean).join(' · ');
        const bits = [streetLine ? addrLink(streetLine) : "", cityStateLine ? addrLink(cityStateLine) : "", contactLinked].filter(Boolean);
        return `
      <div style="background:${CREAM};border-top:1px solid ${BORDER};padding:18px 32px;text-align:center;font-size:12px;color:${MUTED};">
        ${bits.length ? `
        <div style="font-family:'Courier New',monospace;font-size:12px;color:${MUTED};line-height:1.6;">
          ${bits.join(' <span style="color:' + MUTED + ';">&nbsp;·&nbsp;</span> ')}
        </div>
        <div style="margin-top:8px;font-family:Georgia,'Times New Roman',serif;font-size:12px;color:${MUTED};letter-spacing:0.04em;">Thank you &mdash; RELIC</div>
        ` : `<div>Thank you &mdash; RELIC</div>`}
      </div>`;
      })()}
    </section>`;

    const buildSectionsRelic = activeBuilds.map((b) => {
      const e = b.estimate;
      const scopeLocal = e.proposal_scope?.included !== false ? (e.proposal_scope?.body || "") : "";
      const includeImagesLocal = e.proposal_images_included !== false;
      const coverLocal = e.proposal_cover_image_url || "";
      const galleryLocal = includeImagesLocal ? [coverLocal, ...((e.proposal_images || []).filter((u) => u !== coverLocal))].filter(Boolean) : [];
      const docsLocal = (e.proposal_documents || []) as { name?: string; url?: string }[];

      const scopeH = scopeLocal ? `
        <div style="padding:16px 32px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
          <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};margin-bottom:8px;">What&rsquo;s included</div>
          <p style="margin:0;font-size:13.5px;color:${INK};line-height:1.7;white-space:pre-wrap;">${esc(scopeLocal)}</p>
        </div>` : "";

      const galleryH = galleryLocal.length ? `
        <div style="padding:16px 32px;border-bottom:1px solid ${BORDER};">
          <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};margin-bottom:10px;">Visuals</div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            ${galleryLocal.reduce<string[][]>((rows, img, i) => {
              if (i % 2 === 0) rows.push([]);
              rows[rows.length - 1].push(img);
              return rows;
            }, []).map((row) => `
            <tr>
              ${row.map((url) => `<td style="width:50%;padding:4px;vertical-align:top;"><img src="${url}" alt="" style="width:100%;display:block;object-fit:cover;border:1px solid ${BORDER};" /></td>`).join("")}
              ${row.length < 2 ? '<td style="width:50%;"></td>' : ""}
            </tr>`).join("")}
          </table>
        </div>` : "";

      const docsH = docsLocal.length ? `
        <div style="padding:16px 32px;border-bottom:1px solid ${BORDER};page-break-inside:avoid;">
          <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:0.1em;color:${BRONZE};margin-bottom:8px;">Attachments</div>
          ${docsLocal.map((d) => {
            const label = esc(d.name || "Document");
            return forEmail && d.url
              ? `<a href="${d.url}" style="display:inline-block;margin:0 8px 8px 0;padding:8px 12px;border:1px solid ${BORDER};font-size:13px;color:${BRONZE};text-decoration:none;">${label}</a>`
              : `<span style="display:inline-block;margin:0 8px 8px 0;padding:8px 12px;border:1px solid ${BORDER};font-size:13px;color:${INK};">${label}</span>`;
          }).join("")}
        </div>` : "";

      return `
    <section style="${cardStyle}page-break-inside:avoid;">
      <!-- Build header: bronze bar with project name + total -->
      <div style="background:${BRONZE};color:#fff;padding:12px 32px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;font-size:16px;letter-spacing:0.02em;">${esc(e.project_name || e.estimate_number)}</div>
        <div style="font-family:'Courier New',monospace;font-weight:bold;font-size:16px;white-space:nowrap;">${money(b.totals.total)}</div>
      </div>
      ${scopeH}
      ${galleryH}
      ${docsH}
    </section>`;
    }).join("");

    return `
<div ${wrapAttr}>
  ${coverRelic}
  ${buildSectionsRelic}
</div>`;
  }

  const summaryRows = activeBuilds.map((b) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #eee;font-size:14px;color:#222;">${esc(b.estimate.project_name || b.estimate.estimate_number)}</td>
      <td style="padding:10px 0 10px 16px;border-bottom:1px solid #eee;font-size:14px;color:#111;font-family:monospace;text-align:right;white-space:nowrap;font-weight:600;">${money(b.totals.total)}</td>
    </tr>`).join("");

  const brandBlock = shield
    ? `<span style="display:inline-flex;align-items:center;gap:12px;"><img src="${shield}" alt="${esc(brandName)}" style="height:40px;width:auto;display:block;" /><span style="font-weight:800;letter-spacing:0.16em;font-size:24px;color:#111;">${esc(brandName)}</span></span>`
    : `<span style="font-weight:800;letter-spacing:0.16em;font-size:22px;color:#111;">${esc(brandName)}</span>`;

  const cover = `
  <section style="padding:${forEmail ? "28px" : "40px"};">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:3px solid ${accent};padding-bottom:16px;margin-bottom:24px;">
      ${brandBlock}
      <div style="text-align:right;">
        <p style="margin:0;font-size:11px;text-transform:uppercase;letter-spacing:0.16em;color:#888;">Combined Proposal</p>
        <p style="margin:4px 0 0;font-size:13px;color:#555;">${dateText}</p>
      </div>
    </div>
    <h1 style="margin:0 0 6px;font-size:26px;color:#111;">${esc(masterName)}</h1>
    <p style="margin:0 0 24px;font-size:14px;color:#666;">Prepared for <strong>${esc(preparedFor)}</strong>${clientAddress ? ` &middot; ${esc(clientAddress)}` : ""}</p>

    <p style="margin:0 0 10px;font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.14em;color:${accent};">What's Included (${activeBuilds.length} ${activeBuilds.length === 1 ? "build" : "builds"})</p>
    <table style="width:100%;border-collapse:collapse;margin-bottom:8px;">
      <tbody>${summaryRows}</tbody>
      <tfoot>
        <tr>
          <td style="padding:14px 0 0;font-size:15px;font-weight:bold;color:#111;">Total Investment</td>
          <td style="padding:14px 0 0 16px;font-size:18px;font-weight:bold;color:${accent};font-family:monospace;text-align:right;">${money(grandTotal)}</td>
        </tr>
      </tfoot>
    </table>
    <p style="margin:18px 0 0;font-size:13px;color:#555;line-height:1.6;">
      Each build can be approved on its own — review the details below and sign off on the ones you&apos;d like to move forward with.
    </p>
    ${expiresText ? `<p style="margin:12px 0 0;font-size:12px;color:#888;">This proposal is valid through <strong>${expiresText}</strong>.</p>` : ""}
  </section>`;

  const buildSections = activeBuilds.map((b) => {
    const e = b.estimate;
    const scope = e.proposal_scope?.included !== false ? (e.proposal_scope?.body || "") : "";
    const includeImages = e.proposal_images_included !== false;
    const cover = e.proposal_cover_image_url || "";
    const gallery = includeImages ? [cover, ...((e.proposal_images || []).filter((u) => u !== cover))].filter(Boolean) : [];
    const docs = (e.proposal_documents || []) as { name?: string; url?: string }[];

    const scopeHtml = scope ? `
      <p style="margin:14px 0 6px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:${accent};">What's included</p>
      <p style="margin:0;font-size:14px;color:#444;line-height:1.75;white-space:pre-wrap;">${esc(scope)}</p>` : "";

    const imagesHtml = gallery.length ? `
      <p style="margin:18px 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:${accent};">Visuals</p>
      <div style="display:flex;flex-wrap:wrap;gap:10px;">
        ${gallery.map((u) => `<img src="${u}" alt="" style="width:${gallery.length === 1 ? "100%" : "calc(50% - 5px)"};max-width:100%;border-radius:8px;border:1px solid #eee;display:block;" />`).join("")}
      </div>` : "";

    const docsHtml = docs.length ? `
      <p style="margin:18px 0 8px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.12em;color:${accent};">Attachments</p>
      <div>
        ${docs.map((d) => {
          const label = esc(d.name || "Document");
          return forEmail && d.url
            ? `<a href="${d.url}" style="display:inline-block;margin:0 8px 8px 0;padding:8px 12px;border:1px solid #e5e5e5;border-radius:8px;font-size:13px;color:#111;text-decoration:none;">📄 ${label}</a>`
            : `<span style="display:inline-block;margin:0 8px 8px 0;padding:8px 12px;border:1px solid #e5e5e5;border-radius:8px;font-size:13px;color:#111;">${label}</span>`;
        }).join("")}
      </div>` : "";

    return `
  <section style="padding:${forEmail ? "20px 28px" : "28px 40px"};border-top:1px solid #eee;page-break-inside:avoid;">
    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;border-left:3px solid ${accent};padding-left:12px;">
      <h2 style="margin:0;font-size:20px;color:#111;">${esc(e.project_name || e.estimate_number)}</h2>
      <span style="font-size:17px;font-weight:bold;color:${accent};font-family:monospace;white-space:nowrap;">${money(b.totals.total)}</span>
    </div>
    ${scopeHtml}
    ${imagesHtml}
    ${docsHtml}
  </section>`;
  }).join("");

  const wrap = forEmail
    ? `style="max-width:${wrapMax}px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;background:#fff;"`
    : `style="max-width:${wrapMax}px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#222;"`;

  return `
<div ${wrap}>
  ${cover}
  ${buildSections}
</div>`;
}
