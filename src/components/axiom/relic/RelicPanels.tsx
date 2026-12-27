"use client";

import { useState, type ReactNode } from "react";
import FileUpload from "@/components/ui/FileUpload";
import StatusChip, { toneFor, type StatusTone } from "./StatusChip";
import { primaryEstimate, type RelicRecords } from "./useRelicRecords";
import { calcTotal, deriveStatus } from "@/lib/invoice-balance";
import { cn } from "@/lib/utils";
import { Star } from "lucide-react";
import type { Estimate } from "@/types/axiom";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n || 0);
const shortDate = (v: string) =>
  new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + "T12:00:00" : v).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Panel frame shared by the Overview panels. */
export function Panel({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("bg-card border border-border", className)}>
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <h3 className="font-blueprint font-bold text-sm">{title}</h3>
        {aside && <div className="text-sm text-muted">{aside}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

// ── Design ────────────────────────────────────────────────────────

export interface DesignPicture { url: string; caption: string }

/**
 * First picture that exists, in this order: Final Drawing, newest build_files
 * image, the linked estimate's images, then inspiration images.
 */
export function designPictures({
  finalDrawing, buildImages, estimateImages, inspiration,
}: {
  finalDrawing?: string | null;
  buildImages: { file_url: string; label?: string; created_at: string }[];
  estimateImages: string[];
  inspiration: string[];
}): DesignPicture[] {
  const out: DesignPicture[] = [];
  if (finalDrawing) out.push({ url: finalDrawing, caption: "Final drawing" });
  for (const f of buildImages) {
    const kind = f.label && f.label !== "Project Document" ? f.label : "Field note";
    out.push({ url: f.file_url, caption: `${kind}, ${shortDate(f.created_at)}` });
  }
  for (const u of estimateImages) out.push({ url: u, caption: "Estimate picture" });
  for (const u of inspiration) out.push({ url: u, caption: "Inspiration photo" });
  const seen = new Set<string>();
  return out.filter((p) => p.url && !seen.has(p.url) && seen.add(p.url));
}

export function DesignPanel({
  pictures, onAddPicture, onOpenDesign, heroUrl, onSetHero,
}: {
  pictures: DesignPicture[];
  onAddPicture: (file: { url: string; name: string; type: string; size: number }) => void;
  onOpenDesign: () => void;
  // When set, the picture whose url matches heroUrl is promoted to the
  // main slot. onSetHero fires when the user picks a new hero.
  heroUrl?: string | null;
  onSetHero?: (url: string) => void;
}) {
  const add = (
    <FileUpload
      onUploaded={onAddPicture}
      accept="image/*"
      label="Add picture"
      className="inline-block"
    />
  );
  if (pictures.length === 0) {
    return (
      <Panel title="Design">
        <p className="text-muted">
          No pictures yet. The first one you add shows here: a phone photo, a sketch, a render or a finished drawing.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {add}
          <button onClick={onOpenDesign} className="font-blueprint text-[13px] text-[var(--accent-lit)] hover:underline">
            Open design
          </button>
        </div>
      </Panel>
    );
  }
  // Promote the chosen hero to the front so it renders in the main slot.
  // If no hero is picked (or the saved url isn't in the list anymore),
  // the first picture stays in the main slot as before.
  const ordered = heroUrl
    ? [...pictures].sort((a, b) => (a.url === heroUrl ? -1 : b.url === heroUrl ? 1 : 0))
    : pictures;
  const [main, ...rest] = ordered;
  const isHero = (url: string) => !!heroUrl && url === heroUrl;
  const heroBtn = (url: string, size: number) => onSetHero ? (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSetHero(url); }}
      title={isHero(url) ? "Hero picture" : "Set as hero"}
      className={cn(
        "absolute top-1 left-1 w-6 h-6 rounded-full flex items-center justify-center transition-colors",
        isHero(url)
          ? "bg-[var(--accent-lit)] text-background"
          : "bg-background/70 text-muted hover:text-[var(--accent-lit)] opacity-0 group-hover:opacity-100"
      )}
    >
      <Star size={size} fill={isHero(url) ? "currentColor" : "none"} />
    </button>
  ) : null;
  return (
    <Panel title="Design" aside={<button onClick={onOpenDesign} className="font-blueprint text-[13px] text-[var(--accent-lit)] hover:underline">Open design</button>}>
      <div className="relative group">
        <a href={main.url} target="_blank" rel="noopener noreferrer" className="block bg-background border border-border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={main.url} alt={main.caption} className="h-64 w-full object-contain" />
        </a>
        {heroBtn(main.url, 14)}
      </div>
      <p className="mt-1.5 text-sm text-muted">{main.caption}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {rest.slice(0, 2).map((p) => (
          <div key={p.url} className="relative group">
            <a href={p.url} target="_blank" rel="noopener noreferrer" title={p.caption} className="block border border-border bg-background">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={p.caption} className="h-16 w-16 object-contain" />
            </a>
            {heroBtn(p.url, 11)}
          </div>
        ))}
        <span className="ml-1">{add}</span>
      </div>
    </Panel>
  );
}

// ── Cost ──────────────────────────────────────────────────────────

export function estimateCosts(e?: Estimate) {
  const materials = (e?.line_items || []).reduce((s, li) => s + (Number(li.quantity) || 0) * (Number(li.unit_price) || 0), 0);
  const labor = (e?.labor_items || []).reduce((s, li) => s + (Number(li.cost) || 0), 0);
  return { materials, labor };
}

export function CostPanel({
  estimated, actual, quoted, payment, onAskClaude, onEnterLines,
}: {
  estimated: { materials: number; labor: number };
  /** Split of the same actualCost Profit Analysis uses. */
  actual: { materials: number; labor: number };
  quoted: number;
  payment?: { label: string; tone: StatusTone } | null;
  onAskClaude: () => void;
  onEnterLines: () => void;
}) {
  const estTotal = estimated.materials + estimated.labor;
  const actTotal = actual.materials + actual.labor;
  if (quoted <= 0 && estTotal <= 0) {
    return (
      <Panel title="Cost">
        <p className="text-muted">No price yet. Tell Claude about the job and it drafts the estimate, or enter the lines yourself.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={onAskClaude} className="axiom-btn bg-accent px-4 py-2 text-[var(--on-accent)]">Ask Claude</button>
          <button onClick={onEnterLines} className="axiom-btn border border-border px-4 py-2 hover:border-[var(--accent-lit)]">Enter lines</button>
        </div>
      </Panel>
    );
  }
  const spent = estTotal > 0 ? Math.round((actTotal / estTotal) * 100) : null;
  const profit = quoted - actTotal;
  const left = (est: number, act: number) => {
    const n = est - act;
    return n >= 0 ? `${money(n)} left to spend` : `${money(-n)} over`;
  };
  const row = (label: string, est: number, act: number, note?: string) => (
    <tr className="border-t border-[var(--hairline)]">
      <th scope="row" className="py-2 pr-3 text-left font-medium">
        {label}
        {note && <span className={cn("block text-sm font-normal", est - act < 0 ? "text-[#e07a63]" : "text-muted")}>{note}</span>}
      </th>
      <td className="py-2 pr-3 text-right font-mono">{money(est)}</td>
      <td className={cn("py-2 text-right font-mono", est > 0 && act > est && "text-[#e07a63]")}>{money(act)}</td>
    </tr>
  );
  return (
    <Panel title="Cost" aside={spent !== null ? `${spent}% spent` : undefined}>
      <table className="w-full text-[15px]">
        <thead>
          <tr className="text-sm text-muted">
            <th className="pb-1 text-left font-normal"><span className="sr-only">Cost</span></th>
            <th className="pb-1 pr-3 text-right font-normal">Estimated</th>
            <th className="pb-1 text-right font-normal">Actual</th>
          </tr>
        </thead>
        <tbody>
          {row("Materials", estimated.materials, actual.materials, estimated.materials > 0 ? left(estimated.materials, actual.materials) : undefined)}
          {row("Labor", estimated.labor, actual.labor, estimated.labor > 0 ? left(estimated.labor, actual.labor) : undefined)}
          <tr className="border-t-2 border-border font-semibold">
            <th scope="row" className="py-2 pr-3 text-left">Total</th>
            <td className="py-2 pr-3 text-right font-mono">{money(estTotal)}</td>
            <td className="py-2 text-right font-mono">{money(actTotal)}</td>
          </tr>
        </tbody>
      </table>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-border pt-3 text-[15px]">
        <dt className="text-muted">Quoted</dt>
        <dd className="text-right font-mono">{quoted > 0 ? money(quoted) : "Not quoted"}</dd>
        {payment && (
          <>
            <dt className="text-muted">Payment</dt>
            <dd className="text-right"><StatusChip tone={payment.tone} fallback={payment.label}>{payment.label}</StatusChip></dd>
          </>
        )}
        {quoted > 0 && (
          <>
            <dt className="text-muted">Profit</dt>
            <dd className={cn("text-right font-mono", profit < 0 && "text-[#e07a63]")}>
              {money(profit)} <span className="text-muted">({Math.round((profit / quoted) * 100)}%)</span>
            </dd>
          </>
        )}
      </dl>
    </Panel>
  );
}

// ── In this Relic ─────────────────────────────────────────────────

export interface RelicOpeners {
  estimate: (id: string) => void;
  invoice: (id: string) => void;
  purchaseOrder: (id: string) => void;
  time: () => void;
  expense: () => void;
  part: () => void;
}

interface Row { key: string; record: string; number: string; what: string; status: { tone: StatusTone; label: string } | null; amount: number | null; at: string; open: () => void }

export function relicRows(r: RelicRecords, open: RelicOpeners): Row[] {
  const rows: Row[] = [];
  const main = primaryEstimate(r.estimates);
  for (const e of r.estimates) {
    const sub = (e.line_items || []).reduce((s, li) => s + (Number(li.quantity) || 0) * (Number(li.unit_price) || 0), 0)
      + (e.labor_items || []).reduce((s, li) => s + (Number(li.cost) || 0), 0);
    const approved = e.proposal_status === "approved" || e.status === "accepted";
    rows.push({
      key: "e" + e.id,
      record: e.change_order_for_id ? "Change order" : "Estimate",
      number: e.estimate_number || "",
      what: e.project_name || (e === main ? "Estimate" : "Change"),
      status: approved ? { tone: "done", label: "Approved" } : toneFor(e.proposal_status === "sent" ? "sent" : e.status),
      amount: Math.round(sub * (1 + (Number(e.markup_percent) || 0) / 100) * 100) / 100,
      at: e.proposal_approved_at || e.proposal_sent_at || e.updated_at || e.created_at,
      open: () => open.estimate(e.id),
    });
  }
  for (const i of r.invoices) {
    const st = deriveStatus(i);
    const payDates = (i.payments || []).map((p) => p.date || p.created_at).filter(Boolean).sort();
    rows.push({
      key: "i" + i.id,
      record: "Invoice",
      number: i.invoice_number || "",
      what: i.invoice_type === "deposit" ? "Deposit" : i.invoice_type === "final" ? "Final" : i.description || "Invoice",
      status: toneFor(st),
      amount: calcTotal(i),
      at: payDates[payDates.length - 1] || i.created_at,
      open: () => open.invoice(i.id),
    });
  }
  for (const p of r.pos) {
    rows.push({
      key: "p" + p.id,
      record: "Purchase order",
      number: p.po_number || "",
      what: p.vendor_name || p.item_description || "Purchase order",
      status: p.status === "pending" ? { tone: "needs", label: "Needs approval" } : toneFor(p.status),
      amount: (p.line_items || []).reduce((s, li) => s + (Number(li.quantity) || 0) * (Number(li.unit_price) || 0), 0),
      at: p.created_at,
      open: () => open.purchaseOrder(p.id),
    });
  }
  for (const x of r.expenses) {
    rows.push({
      key: "x" + x.id,
      record: "Expense",
      number: "",
      what: x.description || x.vendor_name || "Expense",
      status: null,
      amount: Number(x.amount) || 0,
      at: x.date || x.created_at,
      open: open.expense,
    });
  }
  if (r.times.length > 0) {
    const hours = r.times.reduce((s, t) => s + (Number(t.hours) || 0), 0);
    const cost = r.times.reduce((s, t) => s + (Number(t.hours) || 0) * (Number(t.hourly_rate) || 0), 0);
    rows.push({
      key: "time",
      record: "Time",
      number: "",
      what: `${r.times.length} ${r.times.length === 1 ? "entry" : "entries"}, ${hours % 1 === 0 ? hours : hours.toFixed(1)} hours`,
      status: null,
      amount: cost,
      at: r.times[r.times.length - 1].clock_in,
      open: open.time,
    });
  }
  for (const p of r.parts) {
    rows.push({ key: "pt" + p.id, record: "Part", number: "", what: p.label || "Part", status: null, amount: null, at: p.updated_at || p.created_at, open: open.part });
  }
  return rows.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

export function InThisRelic({
  rows, loading, title = "In this Relic",
  empty = "Nothing linked yet. Use + Add to start an estimate, invoice, purchase order or expense.",
}: { rows: Row[]; loading: boolean; title?: string; empty?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <Panel title={title} aside={rows.length > 0 ? `${rows.length} ${rows.length === 1 ? "record" : "records"}` : undefined}>
      {loading ? (
        <p className="text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-muted">{empty}</p>
      ) : (
        <div className="-mx-4 -my-2 overflow-x-auto">
          <table className="w-full min-w-[560px] text-[15px]">
            <thead>
              <tr className="text-left text-sm text-muted">
                <th className="px-4 py-2 font-normal">Record</th>
                <th className="px-2 py-2 font-normal">Number</th>
                <th className="px-2 py-2 font-normal">What it is</th>
                <th className="px-2 py-2 font-normal">Status</th>
                <th className="px-4 py-2 text-right font-normal">Amount</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} onClick={r.open} className="cursor-pointer border-t border-[var(--hairline)] hover:bg-[var(--raised)]">
                  <td className="px-4 py-2">
                    <button onClick={(e) => { e.stopPropagation(); r.open(); }} className="font-blueprint text-[13px] font-bold hover:text-[var(--accent-lit)]">
                      {r.record}
                    </button>
                  </td>
                  <td className="px-2 py-2 font-mono whitespace-nowrap">{r.number || "—"}</td>
                  <td className="px-2 py-2 max-w-[260px] truncate">{r.what}</td>
                  <td className="px-2 py-2">{r.status && <StatusChip tone={r.status.tone} fallback={r.status.label}>{r.status.label}</StatusChip>}</td>
                  <td className="px-4 py-2 text-right font-mono whitespace-nowrap">{r.amount === null ? "" : money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 6 && (
            <button onClick={() => setAll((v) => !v)} className="mx-4 my-2 font-blueprint text-[13px] text-[var(--accent-lit)] hover:underline">
              {all ? "Show fewer" : `Show all ${rows.length}`}
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}

// ── Timeline stages ───────────────────────────────────────────────

/** Dates for the dimension timeline, from what is already saved. */
export function timelineStages(
  relic: { created_at?: string; updated_at?: string; status: string; entity?: string; nexus_paid_at?: string },
  r: RelicRecords,
) {
  const est = primaryEstimate(r.estimates);
  const payDates = r.invoices.flatMap((i) => (i.payments || []).map((p) => p.date || p.created_at)).filter(Boolean).sort();
  const paid = relic.entity === "relic" ? payDates[0] : relic.nexus_paid_at || payDates[0];
  const stages: { label: string; date?: string | null }[] = [];
  if (!est?.proposal_sent_at) stages.push({ label: "Started", date: relic.created_at });
  stages.push({ label: "Estimate sent", date: est?.proposal_sent_at });
  stages.push({ label: "Approved", date: est?.proposal_approved_at });
  stages.push({ label: "Paid", date: paid });
  if (relic.status === "complete") stages.push({ label: "Complete", date: relic.updated_at });
  return stages;
}
