import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getWRClient } from "@/lib/wr-supabase";
import { buildPortalUrl, notifyNexusBuildLink } from "@/lib/notify-nexus-build-link";
import { notifyNexusBuildCost } from "@/lib/notify-nexus-build-cost";
import { publishEstimateSent, publishEstimateRevised } from "@/lib/nexus2-publish";
import { generateInternalBuildDoc } from "@/lib/internal-build-doc";
import { requireTeamMember } from "@/lib/api-auth";
import { axiomAdmin } from "@/lib/axiom-admin";

// Rendering the branded build-doc PDF uses headless Chromium (puppeteer), which
// needs the Node runtime and a longer budget than the default.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireTeamMember(req);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await req.json();
    const { estimate_id } = body;
    if (!estimate_id) {
      return NextResponse.json({ error: "estimate_id required" }, { status: 400 });
    }

    // Fetch the estimate from RELIC Axiom
    const axiom = axiomAdmin();

    const { data: estimate, error: estErr } = await axiom
      .from("estimates")
      .select("*")
      .eq("id", estimate_id)
      .single();

    if (estErr || !estimate) {
      return NextResponse.json({ error: "Estimate not found" }, { status: 404 });
    }

    // Settings carry the entity branding (for the proposal doc) and the internal
    // client identity. Load once and reuse.
    const { data: settings } = await axiom.from("settings").select("*").limit(1).single();

    // Nexus is Wallflower's system. A Relic estimate only goes there when the
    // Relic business is switched to Nexus-connected in Settings.
    if (estimate.entity === "relic") {
      if (!(settings?.relic_profile as { nexus_connected?: boolean } | null)?.nexus_connected) {
        return NextResponse.json({ error: "Relic estimates aren't sent to Nexus (Relic isn't Nexus-connected)" }, { status: 403 });
      }
    }

    // The internal client's back-of-house identity (name/logo), used to brand the
    // client-facing build document. Stored on relic_profile (Relic home) or at
    // the top level (other sites).
    const internalProfile = ((estimate.entity === "relic"
      ? (settings?.relic_profile as { internal_client_profile?: unknown } | null)?.internal_client_profile
      : (settings as { internal_client_profile?: unknown } | null)?.internal_client_profile) || {}) as {
      name?: string;
      logo_url?: string;
      labor_rate?: number;
    };

    // Internal build? (estimate is for our own business, e.g. Wallflower RELIC.)
    // Internal builds skip the whole client proposal/sign-off package, price at
    // cost (no markup), and go to Nexus as project spend only — no quote link.
    let internal = false;
    if (estimate.customer_id) {
      const { data: cust } = await axiom
        .from("customers")
        .select("internal")
        .eq("id", estimate.customer_id)
        .single();
      internal = !!cust?.internal;
    }

    // If there's a linked project, grab images and build files
    let mainImage = "";
    let allImages: string[] = [];
    let buildFiles: { name: string; url: string; type: string }[] = [];
    let projectDescription = "";

    if (estimate.custom_work_id) {
      const { data: project } = await axiom
        .from("custom_work")
        .select("image_url, inspiration_images, project_description")
        .eq("id", estimate.custom_work_id)
        .single();

      if (project) {
        mainImage = project.image_url || "";
        allImages = project.inspiration_images || [];
        if (mainImage) allImages.unshift(mainImage);
        projectDescription = project.project_description || "";
      }

      const { data: files } = await axiom
        .from("build_files")
        .select("file_name, file_url, file_type")
        .eq("custom_work_id", estimate.custom_work_id);

      if (files) {
        buildFiles = files.map((f) => ({
          name: f.file_name,
          url: f.file_url,
          type: f.file_type || "file",
        }));
      }
    }

    // Calculate total price for the build
    const lineItems = estimate.line_items || [];
    const laborItems = estimate.labor_items || [];
    const markupPct = estimate.markup_percent || 0;

    const materialTotal = lineItems.reduce(
      (s: number, li: { quantity: number; unit_price: number }) =>
        s + (li.quantity || 0) * (li.unit_price || 0),
      0
    );
    const laborTotal = laborItems.reduce(
      (s: number, l: { cost: number }) => s + (l.cost || 0),
      0
    );
    const subtotal = materialTotal + laborTotal;
    const markupAmount = subtotal * (markupPct / 100);
    // Internal builds transfer at cost — no markup, no rounding adjustment.
    const total = internal ? subtotal : subtotal + markupAmount + (estimate.adjustment || 0);

    // Client-facing proposal attachments (PDFs, spec sheets) travel with the
    // build so they're available on the Nexus side too.
    const proposalDocs = (estimate.proposal_documents || [])
      .filter((d: { url?: string }) => d && d.url)
      .map((d: { name?: string; url: string }) => ({ name: d.name || "Document", url: d.url, type: "document" }));
    buildFiles = [...buildFiles, ...proposalDocs];

    // ── Branded build document (internal clients) ──
    // For an internal build, render the client-facing proposal re-branded as the
    // internal client (their logo/name — Relic stays back-of-house) into a
    // print-ready PDF and publish it as a public, non-expiring link. It travels
    // to Nexus as a document (below) and rides along in the build's files.
    const documents: { name: string; url: string }[] = [];
    if (internal) {
      const doc = await generateInternalBuildDoc({
        supabase: axiom,
        estimate,
        settings: settings as Parameters<typeof generateInternalBuildDoc>[0]["settings"],
        internal: internalProfile,
        totals: { materialTotal, laborTotal, markupAmount, total },
      });
      if (doc) {
        documents.push(doc);
        buildFiles = [...buildFiles, { name: doc.name, url: doc.url, type: "document" }];
      }
    }

    // Determine type: labor-only (maintenance) vs custom build
    const isLaborOnly = lineItems.length === 0 && laborItems.length > 0;
    const buildType = isLaborOnly ? "maintenance" : "build";

    // Build the customer-facing portal URL. Ensure a proposal token exists, and
    // publish the proposal (mark "sent") so the customer can review + sign it
    // from Nexus's quote — sending to Nexus IS the "make it live" step here.
    //
    // Internal builds have no client to send to: no proposal token, no "sent"
    // status, no sign-off portal. The build simply records its cost.
    let proposalToken: string = internal ? "" : estimate.proposal_token || "";
    let buildUrl = "";
    const proposalUpdates: Record<string, unknown> = {};
    if (!internal) {
      if (!proposalToken) {
        proposalToken = `prop_${randomUUID().replace(/-/g, "")}`;
        proposalUpdates.proposal_token = proposalToken;
      }
      if (estimate.proposal_status !== "sent" && estimate.proposal_status !== "approved") {
        const nowIso = new Date().toISOString();
        proposalUpdates.proposal_status = "sent";
        proposalUpdates.proposal_sent_at = nowIso;
        proposalUpdates.proposal_expires_at = new Date(Date.now() + 30 * 86400000).toISOString();
        if (estimate.status === "draft") proposalUpdates.status = "sent";
      }
      buildUrl = buildPortalUrl(estimate.id, proposalToken);
    }

    // Push to WR's relic_builds table
    const wr = getWRClient();

    const payload = {
      relic_estimate_id: estimate.id,
      estimate_number: estimate.estimate_number,
      project_name: estimate.project_name || estimate.estimate_number,
      description: projectDescription || estimate.notes || "",
      build_type: buildType,
      line_items: lineItems,
      labor_items: laborItems,
      // Internal builds transfer at cost — report zero markup.
      markup_percent: internal ? 0 : markupPct,
      material_total: materialTotal,
      labor_total: laborTotal,
      total,
      image_url: mainImage || null,
      images: allImages,
      files: buildFiles,
      status: estimate.status,
      // Nexus added these columns to relic_builds — write the portal URL and
      // amount here so the "WR Builds" picker copies them onto the quote item.
      // Internal builds have no sign-off portal, so the URL is left empty.
      axiom_build_url: buildUrl || null,
      estimate_amount: total,
      sent_at: new Date().toISOString(),
    };

    // Upsert — if already sent, update it
    const { data: wrData, error: wrErr } = await wr
      .from("relic_builds")
      .upsert(payload, { onConflict: "relic_estimate_id" })
      .select("id")
      .single();

    if (wrErr) {
      console.error("WR upsert error:", wrErr);
      return NextResponse.json(
        { error: `Failed to send to WR: ${wrErr.message}` },
        { status: 500 }
      );
    }

    await axiom
      .from("estimates")
      .update({ sent_to_wr_at: new Date().toISOString(), ...proposalUpdates })
      .eq("id", estimate.id);

    // Also fire the relic-build-link webhook so Nexus keeps the quote's
    // items[] in sync with axiom_build_url (the direct relic_builds upsert
    // above doesn't touch the quote line). Best-effort. Skipped for internal
    // builds — there's no customer quote to link.
    if (!internal) {
      await notifyNexusBuildLink({
        estimateId: estimate.id,
        estimateNumber: estimate.estimate_number,
        proposalToken,
        relicBuildId: wrData.id,
        estimateAmount: total,
        status: "sent",
        event: "updated",
        documents,
      });
    }

    // Hand Nexus this build's material cost so it lands as project spend
    // (project_spend_lines). Keyed on the relic_builds.id. Dormant until
    // NEXUS_BUILD_COST_SECRET is configured. Best-effort.
    await notifyNexusBuildCost({
      buildId: wrData.id,
      materialTotal,
      laborTotal,
    });

    // Nexus 2.0: if this estimate was built from a nexus2 request, fire
    // estimate.sent (first time) or estimate.revised (every time after).
    // Discriminator is estimate.sent_to_wr_at being null *before* this call --
    // WO.status isn't reliable because createEstimateFromQuoteRequest already
    // flips the WO to "estimated" at estimate-creation time.
    try {
      const { data: wo } = await axiom
        .from("wallflower_work_orders")
        .select("id, nexus_id, source, status")
        .eq("estimate_id", estimate.id)
        .maybeSingle();
      if (wo?.source === "nexus2" && wo.nexus_id) {
        const total = (materialTotal || 0) + (laborTotal || 0);
        const args = {
          nexus_id: wo.nexus_id as string,
          axiom_id: estimate.id as string,
          total_dollars: total,
        };
        if (estimate.sent_to_wr_at) {
          await publishEstimateRevised(args);
        } else {
          await publishEstimateSent(args);
          if (wo.status !== "estimated") {
            await axiom
              .from("wallflower_work_orders")
              .update({ status: "estimated", updated_at: new Date().toISOString() })
              .eq("id", wo.id);
          }
        }
      }
    } catch (err) {
      console.warn("[nexus2] estimate publish skipped:", err instanceof Error ? err.message : err);
    }

    // ── Internal builds: deliver the branded document to Nexus ──
    // Internal (at-cost) builds skip the customer-quote pricing webhook, but the
    // printable, branded document still goes back so the end customer can view/
    // print it. documents_only → Nexus attaches the doc to the build's client
    // portal + stashes the link, and never touches quote pricing or appends a
    // line. Targeted at the Nexus quote the work order referenced, if any.
    if (internal && documents.length > 0) {
      let nexusRef: unknown = null;
      try {
        const { data: wo } = await axiom
          .from("wallflower_work_orders")
          .select("nexus_ref")
          .eq("estimate_id", estimate.id)
          .not("nexus_ref", "is", null)
          .limit(1)
          .maybeSingle();
        nexusRef = wo?.nexus_ref ?? null;
      } catch { /* leave null — Nexus falls back to relic_build_id matching */ }
      await notifyNexusBuildLink({
        estimateId: estimate.id,
        estimateNumber: estimate.estimate_number,
        proposalToken: "", // no client portal token for internal builds
        relicBuildId: wrData.id,
        event: "updated",
        documents,
        documentsOnly: true,
        nexusRef,
      });
    }

    // ── Auto-append this build onto a linked Nexus quote's items[] ──
    // If the estimate's work order references a Nexus quote (nexus_ref), the
    // build appears on that quote automatically — no manual "WR Builds" picker
    // step. Idempotent on relic_build_id (the relic_builds row id, which is the
    // exact key the Nexus picker uses). Nexus recomputes quotes.total on next
    // open, so we deliberately do NOT touch it here.
    //
    // GATED: the live write only happens when NEXUS_QUOTE_AUTOPUSH === "true".
    // Off by default → dry-run: we resolve the target + payload and report it
    // in the response, but write nothing. Flip the env var on once verified.
    let quoteAppend: Record<string, unknown> | null = null;
    try {
      // Internal builds don't ride on a customer quote — their cost goes to
      // Nexus project spend (the build-cost push above) only.
      const { data: wo } = internal
        ? { data: null }
        : await axiom
            .from("wallflower_work_orders")
            .select("nexus_ref")
            .eq("estimate_id", estimate.id)
            .not("nexus_ref", "is", null)
            .limit(1)
            .maybeSingle();
      const ref = (wo?.nexus_ref ?? null) as { type?: string; id?: string } | null;
      if (internal) quoteAppend = { internal: true, skipped: "no customer quote for internal builds" };

      if (ref?.type === "quote" && ref.id) {
        const buildItem = {
          name: estimate.project_name || estimate.estimate_number,
          qty: 1,
          price: String(total),
          image_url: mainImage || "",
          relic_build_id: wrData.id,
          axiom_build_url: buildUrl,
          taxable: true,
        };
        const enabled = process.env.NEXUS_QUOTE_AUTOPUSH === "true";

        if (!enabled) {
          quoteAppend = {
            enabled: false,
            dry_run: true,
            quote_id: ref.id,
            would_append: buildItem,
          };
        } else {
          const { data: q } = await wr
            .from("quotes")
            .select("id, items")
            .eq("id", ref.id)
            .maybeSingle();
          if (!q) {
            quoteAppend = { enabled: true, error: "linked quote not found in Nexus", quote_id: ref.id };
          } else {
            const items = Array.isArray(q.items) ? [...q.items] : [];
            const idx = items.findIndex(
              (it: { relic_build_id?: string }) => it?.relic_build_id === wrData.id
            );
            if (idx >= 0) items[idx] = { ...items[idx], ...buildItem };
            else items.push(buildItem);
            const { error: qErr } = await wr
              .from("quotes")
              .update({ items, updated_at: new Date().toISOString() })
              .eq("id", ref.id);
            quoteAppend = qErr
              ? { enabled: true, error: qErr.message, quote_id: ref.id }
              : { enabled: true, quote_id: ref.id, action: idx >= 0 ? "updated" : "appended", relic_build_id: wrData.id };
          }
        }
      }
    } catch (e) {
      quoteAppend = { error: e instanceof Error ? e.message : "quote append failed" };
    }

    return NextResponse.json({ success: true, internal, wr_id: wrData.id, build_url: buildUrl, documents: documents.length, quote_append: quoteAppend });
  } catch (err) {
    console.error("send-to-wr error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
