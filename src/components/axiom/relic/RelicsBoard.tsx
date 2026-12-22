"use client";

import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import Button from "@/components/ui/Button";
import StatusChip, { type StatusTone } from "./StatusChip";
import { relicNext, type NextStep } from "@/lib/relic-next";
import { cn, formatDueDate } from "@/lib/utils";
import type { CustomWork, Estimate } from "@/types/axiom";

type InvoiceLite = {
  custom_work_id: string | null;
  subtotal?: number | null; delivery_fee?: number | null; discount?: number | null; tax_rate?: number | null;
  payments?: { amount?: number | null }[] | null;
};

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n || 0);

// Pipeline stages in lifecycle order. null = no filter, show every stage in
// sequence. The headings in the table also act as these filters; clicking the
// active stage again clears the filter.
type Stage = "leads" | "quoting" | "build" | "complete";
type Business = "all" | "relic" | "wr";

const STAGE: Record<CustomWork["status"], { label: string; tone: StatusTone }> = {
  new: { label: "Lead", tone: "draft" },
  in_review: { label: "Lead", tone: "draft" },
  quoted: { label: "Quoting", tone: "sent" },
  accepted: { label: "Approved", tone: "done" },
  in_progress: { label: "In build", tone: "done" },
  complete: { label: "Complete", tone: "done" },
};

interface Row { p: CustomWork; next: NextStep; wr: boolean }

/** The Relics list on the RELIC side: header strip, stage tabs, one table per stage. */
export default function RelicsBoard({
  projects, estimates, invoices, poRows, isSuperAdmin, isWallflowerBuild, onOpen, onStart,
}: {
  projects: CustomWork[];
  estimates: Estimate[];
  invoices: InvoiceLite[];
  poRows: { custom_work_id: string | null }[];
  isSuperAdmin: boolean;
  isWallflowerBuild: (p: CustomWork) => boolean;
  onOpen: (p: CustomWork) => void;
  onStart: () => void;
}) {
  const [stage, setStage] = useState<Stage | null>(null);
  const [business, setBusiness] = useState<Business>("all");
  const [query, setQuery] = useState("");

  const rows: Row[] = useMemo(() => {
    const money = new Map<string, { count: number; balance: number }>();
    for (const i of invoices) {
      if (!i.custom_work_id) continue;
      const m = money.get(i.custom_work_id) || { count: 0, balance: 0 };
      const taxable = (i.subtotal || 0) + (i.delivery_fee || 0) - (i.discount || 0);
      const paid = (i.payments || []).reduce((s, p) => s + (p?.amount || 0), 0);
      m.count += 1;
      m.balance += taxable * (1 + (i.tax_rate || 0) / 100) - paid;
      money.set(i.custom_work_id, m);
    }
    const pos = new Map<string, number>();
    for (const p of poRows) if (p.custom_work_id) pos.set(p.custom_work_id, (pos.get(p.custom_work_id) || 0) + 1);
    const mainEstimate = new Map<string, Estimate>();
    for (const e of [...estimates].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""))) {
      if (!e.custom_work_id || e.change_order_for_id || mainEstimate.has(e.custom_work_id)) continue;
      mainEstimate.set(e.custom_work_id, e);
    }
    return projects.map((p) => {
      const wr = isWallflowerBuild(p);
      const m = money.get(p.id) || { count: 0, balance: 0 };
      const e = mainEstimate.get(p.id);
      const next = relicNext({
        status: p.status,
        dueDate: p.due_date,
        relicWork: !wr,
        invoiceCount: m.count,
        invoiceBalance: m.balance,
        estimate: e ? { status: e.status, proposalStatus: e.proposal_status, sentAt: e.proposal_sent_at, approvedAt: e.proposal_approved_at } : null,
        poCount: pos.get(p.id) || 0,
      });
      return { p, next, wr };
    });
  }, [projects, estimates, invoices, poRows, isWallflowerBuild]);

  // Search and business filter apply everywhere
  const q = query.trim().toLowerCase();
  const filtered = rows.filter(({ p, wr }) => {
    if (business === "relic" && wr) return false;
    if (business === "wr" && !wr) return false;
    if (!q) return true;
    return [p.project_name, p.client_name, p.company_name, p.relic_number].some((v) => (v || "").toLowerCase().includes(q));
  });

  // "Open" = not complete, per the user's definition. Lifecycle sequence is
  // Leads → Quoting → Build → Complete. "Build" merges accepted (queued) and
  // in_progress (on the bench) into one pipeline bucket, because operationally
  // the whole queue from "client signed" through "in progress" is one group.
  const isOpen = (r: Row) => r.p.status !== "complete";
  const isLead = (r: Row) => r.p.status === "new" || r.p.status === "in_review";
  const isQuoting = (r: Row) => r.p.status === "quoted";
  const isBuild = (r: Row) => r.p.status === "accepted" || r.p.status === "in_progress";
  const isComplete = (r: Row) => r.p.status === "complete";

  const byDue = (a: Row, b: Row) => {
    const ad = a.p.due_date || ""; const bd = b.p.due_date || "";
    if (!ad && !bd) return (b.p.updated_at || "").localeCompare(a.p.updated_at || "");
    if (!ad) return 1; if (!bd) return -1;
    return ad.localeCompare(bd);
  };
  const groupsAll: { key: Stage; title: string; rows: Row[] }[] = ([
    { key: "leads", title: "Leads", rows: filtered.filter(isLead) },
    { key: "quoting", title: "Quoting", rows: filtered.filter(isQuoting) },
    { key: "build", title: "Build", rows: filtered.filter(isBuild) },
    { key: "complete", title: "Complete", rows: filtered.filter(isComplete) },
  ] as const).map((g) => ({ ...g, rows: [...g.rows].sort(byDue) }));
  // No stage selected = every stage shows in sequence; a selected stage filters
  // to just that one. Complete is gated to superadmins (preserves prior rule).
  const groups = stage ? groupsAll.filter((g) => g.key === stage) : groupsAll;
  const visible = groups
    .filter((g) => g.key !== "complete" || isSuperAdmin)
    .filter((g) => g.rows.length > 0);

  // Header strip numbers: over all of this business's Relics, ignoring search
  const scope = rows.filter(({ wr }) => business === "all" || (business === "wr") === wr);
  const openCount = scope.filter(isOpen).length;
  const approvedWork = scope.filter((r) => r.p.status === "accepted" || r.p.status === "in_progress").reduce((s, r) => s + (r.p.quoted_amount || 0), 0);
  const needYou = scope.filter((r) => isOpen(r) && r.next.needsYou).length;

  // The four stage chips. Headings below them also act as these filters; the
  // chip row stays visible when one is picked so you can switch without clearing.
  const stageChips: { key: Stage; label: string; count: number }[] = [
    { key: "leads", label: "Leads", count: scope.filter(isLead).length },
    { key: "quoting", label: "Quoting", count: scope.filter(isQuoting).length },
    { key: "build", label: "Build", count: scope.filter(isBuild).length },
    ...(isSuperAdmin ? [{ key: "complete" as Stage, label: "Complete", count: scope.filter(isComplete).length }] : []),
  ];

  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

  const nextChip = (n: NextStep) =>
    n.needsYou
      ? <StatusChip tone={n.label === "Overdue" ? "alert" : "needs"} fallback={n.label}>{n.label}</StatusChip>
      : <span className="text-muted">{n.label}</span>;
  const dueCell = (p: CustomWork) => {
    if (!p.due_date) return <span className="text-muted">—</span>;
    const d = formatDueDate(p.due_date);
    return <span className={cn("whitespace-nowrap", d.soon && p.status !== "complete" && "text-foreground font-semibold")}>{d.text}</span>;
  };

  return (
    <div>
      {/* Header strip */}
      <header className="border-b-2 border-accent">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-3">
          <div>
            <p className="text-sm text-muted">{today}</p>
            <h1 className="font-blueprint font-bold text-[32px] leading-tight">Relics</h1>
          </div>
          <dl className="flex flex-wrap gap-x-14 gap-y-2">
            <div><dt className="text-sm text-muted">Open</dt><dd className="font-blueprint font-bold text-2xl">{openCount}</dd></div>
            <div><dt className="text-sm text-muted">Approved work</dt><dd className="font-blueprint font-bold text-2xl">{money(approvedWork)}</dd></div>
            <div>
              <dt className="text-sm text-muted">Need you</dt>
              <dd className={cn("font-blueprint font-bold text-2xl", needYou > 0 && "text-[var(--accent-lit)]")}>{needYou}</dd>
            </div>
          </dl>
          <Button onClick={onStart}><Plus size={15} className="mr-1.5" /> Start a Relic</Button>
        </div>
      </header>

      {/* Stage chips, business filter, search. A stage chip toggles its filter —
          click again to clear and get every stage back in sequence below. */}
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-border">
        <div role="tablist" aria-label="Pipeline stages" className="flex overflow-x-auto">
          {stageChips.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={stage === t.key}
              onClick={() => setStage((prev) => (prev === t.key ? null : t.key))}
              className={cn(
                "shrink-0 border-b-4 px-7 pb-2 pt-3 font-blueprint text-[13px] transition-colors",
                stage === t.key ? "border-accent font-bold text-foreground" : "border-transparent text-muted hover:text-foreground"
              )}
            >
              {t.label} <span className="ml-1.5 font-sans font-normal text-muted">{t.count}</span>
            </button>
          ))}
        </div>
        <div className="mb-2 ml-auto flex flex-wrap items-center gap-3">
          <div className="flex border border-border" role="group" aria-label="Business">
            {([["all", "All"], ["relic", "Relic LLC"], ["wr", "WR"]] as [Business, string][]).map(([k, label]) => (
              <button
                key={k}
                aria-pressed={business === k}
                onClick={() => setBusiness(k)}
                className={cn("px-3 py-1 text-sm", business === k ? "bg-accent text-[var(--on-accent)] font-semibold" : "text-muted hover:text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 border border-border bg-card px-2.5 py-1 focus-within:border-[var(--accent-lit)]">
            <Search size={14} className="text-muted" aria-hidden="true" />
            <span className="sr-only">Search Relics</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, client or number"
              className="w-48 bg-transparent text-sm outline-none placeholder:text-muted"
            />
          </label>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="py-16 text-center text-muted">
          {q ? "No Relics match that search." : rows.length === 0 ? "No Relics yet. Start a Relic to open your first folder." : "Nothing here right now."}
        </p>
      ) : (
        visible.map((g) => (
          <section key={g.key} className="mt-6" aria-label={g.title}>
            <div className="flex items-baseline justify-between gap-3 border-b border-accent pb-1.5">
              <button
                onClick={() => setStage((prev) => (prev === g.key ? null : g.key))}
                aria-pressed={stage === g.key}
                title={stage === g.key ? "Show every stage" : `Show only ${g.title}`}
                className="font-blueprint font-bold text-base text-accent hover:text-[var(--accent-lit)] transition-colors"
              >
                {g.title}
              </button>
              <p className="text-sm text-muted">
                {g.rows.length} {g.rows.length === 1 ? "Relic" : "Relics"} · <span className="font-mono text-foreground">{money(g.rows.reduce((s, r) => s + (r.p.quoted_amount || 0), 0))}</span>
              </p>
            </div>

            {/* Desktop: table. table-fixed + explicit column widths so every
                section's columns land at the same x — otherwise each table
                auto-sizes to its own content and columns drift across sections.
                Wrapped in overflow-x-auto so a narrow viewport scrolls the
                table instead of pushing the whole page past the viewport. */}
            <div className="hidden overflow-x-auto md:block">
            <table className="w-full table-fixed text-[15px]">
              <thead>
                <tr className="text-left text-sm text-muted">
                  <th className="w-[200px] py-2 pr-6 font-normal">Number</th>
                  <th className="min-w-[180px] py-2 pr-3 font-normal">Relic</th>
                  <th className="w-[180px] py-2 pr-3 font-normal">Client</th>
                  <th className="w-[160px] py-2 pr-3 font-normal">Next</th>
                  <th className="w-[110px] py-2 pr-3 font-normal">Due</th>
                  <th className="w-[110px] py-2 text-right font-normal">Quoted</th>
                </tr>
              </thead>
              <tbody>
                {g.rows.map(({ p, next, wr }) => (
                  <tr key={p.id} onClick={() => onOpen(p)} className="cursor-pointer border-t border-[var(--hairline)] hover:bg-[var(--raised)]">
                    <td className="py-2.5 pr-6 font-mono whitespace-nowrap">{p.relic_number || "—"}</td>
                    <td className="py-2.5 pr-3">
                      <button onClick={(e) => { e.stopPropagation(); onOpen(p); }} className="block w-full truncate text-left font-semibold hover:text-[var(--accent-lit)]">
                        {p.project_name}
                        {wr && <span className="ml-2 text-sm text-muted">WR</span>}
                      </button>
                    </td>
                    <td className="truncate py-2.5 pr-3">{p.company_name || p.client_name || "—"}</td>
                    <td className="py-2.5 pr-3">{nextChip(next)}</td>
                    <td className="py-2.5 pr-3">{dueCell(p)}</td>
                    <td className="py-2.5 text-right font-mono whitespace-nowrap">{p.quoted_amount ? money(p.quoted_amount) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>

            {/* Phones: cards */}
            <ul className="mt-3 space-y-3 md:hidden">
              {g.rows.map(({ p, next, wr }) => (
                <li key={p.id}>
                  <button onClick={() => onOpen(p)} className="block w-full border border-border bg-card p-4 text-left hover:border-[var(--accent-lit)]">
                    <span className="flex items-start justify-between gap-2">
                      <span className="font-mono text-sm text-[var(--accent-lit)]">{p.relic_number || "—"}</span>
                      <StatusChip tone={STAGE[p.status].tone} fallback={STAGE[p.status].label}>{STAGE[p.status].label}</StatusChip>
                    </span>
                    <span className="mt-2 block font-semibold leading-snug">{p.project_name}</span>
                    <span className="mt-0.5 block text-sm text-muted">{wr ? "WR · " : ""}{p.company_name || p.client_name || "No client yet"}</span>
                    <span className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                      {nextChip(next)}
                      <span className="flex items-center gap-3">
                        {p.due_date && <span>Due {dueCell(p)}</span>}
                        {p.quoted_amount ? <span className="font-mono">{money(p.quoted_amount)}</span> : null}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
