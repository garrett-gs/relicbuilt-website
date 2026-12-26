"use client";

import { useEffect, useState, useCallback } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { useEntity } from "@/components/axiom/EntityProvider";
import StatusChip, { toneFor } from "@/components/axiom/relic/StatusChip";
import { CustomWork, Invoice, PurchaseOrder, ActivityEntry } from "@/types/axiom";

const statusColors: Record<string, string> = {
  new: "#4d9fff",
  in_review: "#f59e0b",
  quoted: "#a78bfa",
  accepted: "#2dd4bf",
  in_progress: "#3b82f6",
  complete: "#22c55e",
};

const statusLabels: Record<string, string> = {
  new: "New",
  in_review: "In Review",
  quoted: "Quoted",
  accepted: "Accepted",
  in_progress: "In Progress",
  complete: "Complete",
};

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

export default function DashboardPage() {
  const { entity } = useEntity();
  const [projects, setProjects] = useState<CustomWork[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [pos, setPos] = useState<PurchaseOrder[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);

  const load = useCallback(async () => {
    const [p, i, po, a] = await Promise.all([
      axiom.from("custom_work").select("*").eq("entity", entity).order("created_at", { ascending: false }),
      axiom.from("invoices").select("*").eq("entity", entity).order("created_at", { ascending: false }),
      axiom.from("purchase_orders").select("*").eq("entity", entity).order("created_at", { ascending: false }),
      axiom.from("activity_log").select("*").order("created_at", { ascending: false }).limit(10),
    ]);
    if (p.data) setProjects(p.data);
    if (i.data) setInvoices(i.data);
    if (po.data) setPos(po.data);
    if (a.data) setActivity(a.data);
  }, [entity]);

  useEffect(() => { load(); }, [load]);

  const activeProjects = projects.filter((p) => p.status !== "complete");
  const inProgress = projects.filter((p) => p.status === "in_progress");
  const totalQuoted = projects.reduce((s, p) => s + (p.quoted_amount || 0), 0);
  const totalCost = projects.filter((p) => p.status === "complete").reduce((s, p) => s + (p.actual_cost || 0), 0);
  const totalProfit = projects.filter((p) => p.status === "complete").reduce((s, p) => s + ((p.quoted_amount || 0) - (p.actual_cost || 0)), 0);

  const unpaidInvoices = invoices.filter((i) => i.status !== "paid");
  const outstandingBalance = unpaidInvoices.reduce((s, inv) => {
    const taxable = (inv.subtotal || 0) + (inv.delivery_fee || 0) - (inv.discount || 0);
    const total = taxable + taxable * ((inv.tax_rate || 0) / 100);
    const paid = (inv.payments || []).reduce((sum: number, p: { amount: number }) => sum + p.amount, 0);
    return s + (total - paid);
  }, 0);

  const pendingPOs = pos.filter((p) => p.status === "pending");
  const poTotal = pos.reduce((s, p) => s + (p.quantity || 0) * (p.unit_price || 0), 0);

  const statusCounts = projects.reduce((acc, p) => {
    acc[p.status] = (acc[p.status] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const completedWithQuotes = projects.filter((p) => p.status === "complete" && p.quoted_amount > 0);
  const avgMargin =
    completedWithQuotes.length > 0
      ? completedWithQuotes.reduce((s, p) => s + ((p.quoted_amount - p.actual_cost) / p.quoted_amount) * 100, 0) /
        completedWithQuotes.length
      : 0;

  return (
    <div className="max-w-2xl mx-auto">
      {/* Blueprint-style masthead — matches the /tools, /receipts, /clock
          pattern: subject word in gray next to the RELIC wordmark. The sidebar
          hamburger still lives above this on mobile. */}
      <div className="mb-8 pt-2">
        <div className="flex items-baseline gap-2.5">
          <span className="font-blueprint font-bold text-3xl tracking-[0.06em] text-foreground">DASHBOARD</span>
        </div>
        <p className="text-muted text-sm mt-2">Overview of your shop operations</p>
      </div>

      {/* Top stats — 2-column stacked tiles on phone, 4 across on desktop. Big
          Blueprint numerals, bronze accent on the hero numbers. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
        <StatTile label="Active" value={activeProjects.length} highlight />
        <StatTile label="In Progress" value={inProgress.length} />
        <StatTile label="Total Quoted" value={money(totalQuoted)} wide />
        <StatTile label="Avg Margin" value={avgMargin > 0 ? `${avgMargin.toFixed(1)}%` : "—"} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8">
        {/* Projects by status */}
        <div className="bg-card border border-border p-5">
          <h2 className="font-blueprint font-bold text-sm tracking-[0.15em] text-foreground mb-5">PROJECTS BY STATUS</h2>
          <div className="space-y-3.5">
            {Object.entries(statusLabels).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span
                    className="w-3 h-3 rounded-full"
                    style={{ background: statusColors[key] }}
                  />
                  <span className="text-base">{label}</span>
                </div>
                <span className="font-blueprint font-bold text-lg">{statusCounts[key] || 0}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Financial summary */}
        <div className="bg-card border border-border p-5">
          <h2 className="font-blueprint font-bold text-sm tracking-[0.15em] text-foreground mb-5">FINANCIAL OVERVIEW</h2>
          <div className="space-y-3">
            <FinRow label="Outstanding Invoices" value={money(outstandingBalance)} />
            <FinRow label="Unpaid Invoices" value={unpaidInvoices.length} />
            <FinRow label="Pending P.O.s" value={pendingPOs.length} />
            <FinRow label="P.O. Total (All)" value={money(poTotal)} />
            <div className="border-t border-border pt-3">
              <FinRow label="Total Profit (Completed)" value={money(totalProfit)} accent="green" />
            </div>
            <FinRow label="Total Cost (Completed)" value={money(totalCost)} />
          </div>
        </div>
      </div>

      {/* Recent Builds — stacked cards on phone, table on desktop. Same data,
          two layouts: cramming a 5-column table into 375px always loses. */}
      <div className="bg-card border border-border p-5 mb-8">
        <h2 className="font-blueprint font-bold text-sm tracking-[0.15em] text-foreground mb-5">RECENT BUILDS</h2>
        {projects.length === 0 ? (
          <p className="text-muted text-sm">No projects yet</p>
        ) : (
          <>
            {/* Mobile: stacked cards */}
            <div className="lg:hidden space-y-3">
              {projects.slice(0, 8).map((p) => {
                const margin = p.quoted_amount > 0 ? ((p.quoted_amount - p.actual_cost) / p.quoted_amount) * 100 : 0;
                return (
                  <div key={p.id} className="border border-border p-4">
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <span className="font-blueprint font-bold text-base text-foreground flex-1 min-w-0 truncate">
                        {p.project_name}
                      </span>
                      <StatusChip
                        tone={toneFor(p.status).tone}
                        fallback={
                          <span
                            className="text-xs px-2 py-0.5 rounded-full shrink-0"
                            style={{
                              background: statusColors[p.status] + "20",
                              color: statusColors[p.status],
                            }}
                          >
                            {statusLabels[p.status]}
                          </span>
                        }
                      >
                        {statusLabels[p.status]}
                      </StatusChip>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-sm">
                      <div>
                        <p className="text-[10px] text-muted uppercase tracking-wider">Quoted</p>
                        <p className="font-mono mt-0.5">{p.quoted_amount ? money(p.quoted_amount) : "—"}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted uppercase tracking-wider">Cost</p>
                        <p className="font-mono mt-0.5">{p.actual_cost ? money(p.actual_cost) : "—"}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted uppercase tracking-wider">Margin</p>
                        <p
                          className="font-mono mt-0.5"
                          style={{
                            color: margin >= 40 ? "#22c55e" : margin >= 20 ? "#f59e0b" : "#ef4444",
                          }}
                        >
                          {p.quoted_amount > 0 ? `${margin.toFixed(1)}%` : "—"}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop: full table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left font-blueprint font-bold text-xs tracking-[0.15em] text-foreground border-b border-border">
                    <th className="pb-3 pr-4">PROJECT</th>
                    <th className="pb-3 pr-4">STATUS</th>
                    <th className="pb-3 pr-4 text-right">QUOTED</th>
                    <th className="pb-3 pr-4 text-right">COST</th>
                    <th className="pb-3 text-right">MARGIN</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.slice(0, 8).map((p) => {
                    const margin = p.quoted_amount > 0 ? ((p.quoted_amount - p.actual_cost) / p.quoted_amount) * 100 : 0;
                    return (
                      <tr key={p.id} className="border-b border-border/50">
                        <td className="py-3 pr-4">{p.project_name}</td>
                        <td className="py-3 pr-4">
                          <StatusChip
                            tone={toneFor(p.status).tone}
                            fallback={
                              <span
                                className="text-xs px-2 py-0.5 rounded-full"
                                style={{
                                  background: statusColors[p.status] + "20",
                                  color: statusColors[p.status],
                                }}
                              >
                                {statusLabels[p.status]}
                              </span>
                            }
                          >
                            {statusLabels[p.status]}
                          </StatusChip>
                        </td>
                        <td className="py-3 pr-4 text-right font-mono">{p.quoted_amount ? money(p.quoted_amount) : "—"}</td>
                        <td className="py-3 pr-4 text-right font-mono">{p.actual_cost ? money(p.actual_cost) : "—"}</td>
                        <td
                          className="py-3 text-right font-mono"
                          style={{
                            color: margin >= 40 ? "#22c55e" : margin >= 20 ? "#f59e0b" : "#ef4444",
                          }}
                        >
                          {p.quoted_amount > 0 ? `${margin.toFixed(1)}%` : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Recent activity */}
      <div className="bg-card border border-border p-5">
        <h2 className="font-blueprint font-bold text-sm tracking-[0.15em] text-foreground mb-5">RECENT ACTIVITY</h2>
        {activity.length === 0 ? (
          <p className="text-muted text-sm">No activity yet</p>
        ) : (
          <div className="space-y-2.5">
            {activity.map((a) => (
              <div key={a.id} className="flex items-start gap-3 text-sm py-1.5 border-b border-border/30">
                <span className="text-muted text-xs whitespace-nowrap mt-0.5 font-mono shrink-0">
                  {new Date(a.created_at).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
                <span className="text-foreground">{a.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  highlight,
  wide,
}: {
  label: string;
  value: string | number;
  highlight?: boolean;
  wide?: boolean;
}) {
  return (
    <div
      className={`bg-card border border-border p-4 ${wide ? "col-span-2 lg:col-span-1" : ""}`}
    >
      <p className="text-[10px] uppercase tracking-[0.15em] text-muted mb-2">{label}</p>
      <p
        className={`font-blueprint font-bold ${
          highlight ? "text-3xl text-accent" : "text-2xl text-foreground"
        } leading-none`}
      >
        {value}
      </p>
    </div>
  );
}

function FinRow({
  label,
  value,
  accent,
}: {
  label: string;
  value: string | number;
  accent?: "green";
}) {
  return (
    <div className="flex justify-between items-baseline">
      <span className="text-sm text-muted">{label}</span>
      <span
        className={`font-mono text-sm ${accent === "green" ? "text-green-500 font-bold" : ""}`}
      >
        {value}
      </span>
    </div>
  );
}
