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
  accepted: "Ready for production",
  in_progress: "In production",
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

  // Stats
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

  // Project counts by status
  const statusCounts = projects.reduce((acc, p) => {
    acc[p.status] = (acc[p.status] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  // Margins
  const completedWithQuotes = projects.filter((p) => p.status === "complete" && p.quoted_amount > 0);
  const avgMargin =
    completedWithQuotes.length > 0
      ? completedWithQuotes.reduce((s, p) => s + ((p.quoted_amount - p.actual_cost) / p.quoted_amount) * 100, 0) /
        completedWithQuotes.length
      : 0;

  return (
    <>
    {/* ─────────── Phone dashboard (< lg) ───────────
        The old app-shaped layout Garrett approved — Blueprint masthead,
        2-up stat tiles, stacked panels, cards-not-tables for Recent Builds.
        Hidden at lg+ where the richer desktop layout below takes over. */}
    <div className="lg:hidden max-w-2xl mx-auto">
      <div className="mb-8 pt-2">
        <div className="flex items-baseline gap-2.5">
          <span className="font-blueprint font-bold text-3xl tracking-[0.06em] text-foreground">DASHBOARD</span>
        </div>
        <p className="text-muted text-sm mt-2">Overview of your shop operations</p>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-8">
        <StatTile label="Active" value={activeProjects.length} highlight />
        <StatTile label="In production" value={inProgress.length} />
        <StatTile label="Total Quoted" value={money(totalQuoted)} wide />
        <StatTile label="Avg Margin" value={avgMargin > 0 ? `${avgMargin.toFixed(1)}%` : "—"} />
      </div>

      <div className="grid grid-cols-1 gap-4 mb-8">
        <div className="bg-card border border-border p-5">
          <h2 className="font-blueprint font-bold text-sm tracking-[0.15em] text-foreground mb-5">PROJECTS BY STATUS</h2>
          <div className="space-y-3.5">
            {Object.entries(statusLabels).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="w-3 h-3 rounded-full" style={{ background: statusColors[key] }} />
                  <span className="text-base">{label}</span>
                </div>
                <span className="font-blueprint font-bold text-lg">{statusCounts[key] || 0}</span>
              </div>
            ))}
          </div>
        </div>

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

      <div className="bg-card border border-border p-5 mb-8">
        <h2 className="font-blueprint font-bold text-sm tracking-[0.15em] text-foreground mb-5">RECENT BUILDS</h2>
        {projects.length === 0 ? (
          <p className="text-muted text-sm">No projects yet</p>
        ) : (
          <div className="space-y-3">
            {projects.slice(0, 8).map((p) => {
              const margin = p.quoted_amount > 0 ? ((p.quoted_amount - p.actual_cost) / p.quoted_amount) * 100 : 0;
              return (
                <div key={p.id} className="border border-border p-4">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <span className="font-blueprint font-bold text-base text-foreground flex-1 min-w-0 truncate">{p.project_name}</span>
                    <StatusChip
                      tone={toneFor(p.status).tone}
                      fallback={
                        <span className="text-xs px-2 py-0.5 rounded-full shrink-0" style={{ background: statusColors[p.status] + "20", color: statusColors[p.status] }}>
                          {statusLabels[p.status]}
                        </span>
                      }
                    >{statusLabels[p.status]}</StatusChip>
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
                      <p className="font-mono mt-0.5" style={{ color: margin >= 40 ? "#22c55e" : margin >= 20 ? "#f59e0b" : "#ef4444" }}>
                        {p.quoted_amount > 0 ? `${margin.toFixed(1)}%` : "—"}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-card border border-border p-5">
        <h2 className="font-blueprint font-bold text-sm tracking-[0.15em] text-foreground mb-5">RECENT ACTIVITY</h2>
        {activity.length === 0 ? (
          <p className="text-muted text-sm">No activity yet</p>
        ) : (
          <div className="space-y-2.5">
            {activity.map((a) => (
              <div key={a.id} className="flex items-start gap-3 text-sm py-1.5 border-b border-border/30">
                <span className="text-muted text-xs whitespace-nowrap mt-0.5 font-mono shrink-0">
                  {new Date(a.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                </span>
                <span className="text-foreground">{a.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>

    {/* ─────────── Desktop dashboard (lg+) ─────────── Untouched. */}
    <div className="hidden lg:block">
      <div className="mb-8">
        <h1 className="text-2xl font-heading font-bold">Dashboard</h1>
        <p className="text-muted text-sm mt-1">Overview of your shop operations</p>
      </div>

      {/* Top stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <StatCard label="Active Projects" value={activeProjects.length} />
        <StatCard label="In production" value={inProgress.length} />
        <StatCard label="Total Quoted" value={money(totalQuoted)} />
        <StatCard label="Avg Margin" value={avgMargin > 0 ? `${avgMargin.toFixed(1)}%` : "—"} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        {/* Projects by status */}
        <div className="bg-card border border-border p-5">
          <h2 className="text-sm uppercase tracking-wider text-muted mb-4">Projects by Status</h2>
          <div className="space-y-3">
            {Object.entries(statusLabels).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ background: statusColors[key] }}
                  />
                  <span className="text-sm">{label}</span>
                </div>
                <span className="text-sm font-mono">{statusCounts[key] || 0}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Financial summary */}
        <div className="bg-card border border-border p-5">
          <h2 className="text-sm uppercase tracking-wider text-muted mb-4">Financial Overview</h2>
          <div className="space-y-3">
            <div className="flex justify-between">
              <span className="text-sm text-muted">Outstanding Invoices</span>
              <span className="text-sm font-mono">{money(outstandingBalance)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-muted">Unpaid Invoices</span>
              <span className="text-sm font-mono">{unpaidInvoices.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-muted">Pending P.O.s</span>
              <span className="text-sm font-mono">{pendingPOs.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-muted">P.O. Total (All)</span>
              <span className="text-sm font-mono">{money(poTotal)}</span>
            </div>
            <div className="border-t border-border pt-3 flex justify-between">
              <span className="text-sm text-muted">Total Profit (Completed)</span>
              <span className="text-sm font-mono text-green-500">{money(totalProfit)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-muted">Total Cost (Completed)</span>
              <span className="text-sm font-mono">{money(totalCost)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Recent builds */}
      <div className="bg-card border border-border p-5 mb-8">
        <h2 className="text-sm uppercase tracking-wider text-muted mb-4">Recent Builds</h2>
        {projects.length === 0 ? (
          <p className="text-muted text-sm">No projects yet</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted text-xs uppercase tracking-wider border-b border-border">
                  <th className="pb-2 pr-4">Project</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2 pr-4 text-right">Quoted</th>
                  <th className="pb-2 pr-4 text-right">Cost</th>
                  <th className="pb-2 text-right">Margin</th>
                </tr>
              </thead>
              <tbody>
                {projects.slice(0, 8).map((p) => {
                  const margin =
                    p.quoted_amount > 0
                      ? ((p.quoted_amount - p.actual_cost) / p.quoted_amount) * 100
                      : 0;
                  return (
                    <tr key={p.id} className="border-b border-border/50">
                      <td className="py-2 pr-4">{p.project_name}</td>
                      <td className="py-2 pr-4">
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
                      <td className="py-2 pr-4 text-right font-mono">
                        {p.quoted_amount ? money(p.quoted_amount) : "—"}
                      </td>
                      <td className="py-2 pr-4 text-right font-mono">
                        {p.actual_cost ? money(p.actual_cost) : "—"}
                      </td>
                      <td
                        className="py-2 text-right font-mono"
                        style={{
                          color:
                            margin >= 40 ? "#22c55e" : margin >= 20 ? "#f59e0b" : "#ef4444",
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
        )}
      </div>

      {/* Recent activity */}
      <div className="bg-card border border-border p-5">
        <h2 className="text-sm uppercase tracking-wider text-muted mb-4">Recent Activity</h2>
        {activity.length === 0 ? (
          <p className="text-muted text-sm">No activity yet</p>
        ) : (
          <div className="space-y-2">
            {activity.map((a) => (
              <div key={a.id} className="flex items-start gap-3 text-sm py-1.5 border-b border-border/30">
                <span className="text-muted text-xs whitespace-nowrap mt-0.5">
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
    </>
  );
}

function StatTile({ label, value, highlight, wide }: { label: string; value: string | number; highlight?: boolean; wide?: boolean }) {
  return (
    <div className={`bg-card border border-border p-4 ${wide ? "col-span-2" : ""}`}>
      <p className="text-[10px] uppercase tracking-[0.15em] text-muted mb-2">{label}</p>
      <p className={`font-blueprint font-bold ${highlight ? "text-3xl text-accent" : "text-2xl text-foreground"} leading-none`}>{value}</p>
    </div>
  );
}

function FinRow({ label, value, accent }: { label: string; value: string | number; accent?: "green" }) {
  return (
    <div className="flex justify-between items-baseline">
      <span className="text-sm text-muted">{label}</span>
      <span className={`font-mono text-sm ${accent === "green" ? "text-green-500 font-bold" : ""}`}>{value}</span>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-card border border-border p-4">
      <p className="text-xs uppercase tracking-wider text-muted mb-1">{label}</p>
      <p className="text-xl font-bold font-mono">{value}</p>
    </div>
  );
}
