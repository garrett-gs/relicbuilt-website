"use client";

import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { amountDueNow, deriveStatus } from "@/lib/invoice-balance";
import { logActivity } from "@/lib/activity";
import { useAuth } from "@/components/axiom/AuthProvider";
import { useAxiomRole } from "@/components/axiom/useAxiomRole";
import { useEntity } from "@/components/axiom/EntityProvider";
import StatusChip, { type StatusTone } from "@/components/axiom/relic/StatusChip";
import RelicTitleBlock from "@/components/axiom/relic/RelicTitleBlock";
import DimensionTimeline from "@/components/axiom/relic/DimensionTimeline";
import RelicTabs, { isRelicTab, type RelicTab } from "@/components/axiom/relic/RelicTabs";
import { useRelicRecords, primaryEstimate } from "@/components/axiom/relic/useRelicRecords";
import {
  CostPanel, DesignPanel, InThisRelic, Panel, designPictures, estimateCosts, relicRows, timelineStages,
  type RelicOpeners,
} from "@/components/axiom/relic/RelicPanels";
import { EstimateEditor } from "@/components/axiom/EstimateDrawer";
import RelicsBoard from "@/components/axiom/relic/RelicsBoard";
import { useAutosave } from "@/components/axiom/useAutosave";
import { CustomWork, Material, LaborEntry, Customer, Company, ProposalHighlight, ProposalScope, ProposalCostSection, ProposalCostItem, BuildComment, ApprovalRequest, ProjectChecklist, Invoice, InventoryItem, TeamMember, EstimateLineItem, EstimateLaborItem, MasterProject, Estimate } from "@/types/axiom";
import MasterProjectHeader from "@/components/axiom/MasterProjectHeader";
import type { ExpenseLite } from "@/lib/master-pnl";
import ProjectPartsSection from "@/components/axiom/ProjectPartsSection";
import Button from "@/components/ui/Button";
import SaveButton from "@/components/ui/SaveButton";
import ImageUpload from "@/components/ui/ImageUpload";
import { cn, formatPhone, formatDueDate, suggestStartDate, formatDate, formatRelicNumberForClient } from "@/lib/utils";
import { resolveClientEmail } from "@/lib/resolve-email";
import DateField from "@/components/ui/DateField";
import FileUpload from "@/components/ui/FileUpload";
import { X, Plus, Trash2, ExternalLink, Copy, FileText, Search, Printer, Send, CheckCircle, ClipboardList, ImageIcon, ShoppingCart, FolderOpen, Pencil, Package, AlertTriangle, Coffee, ChevronDown, ChevronRight, ChevronLeft, Clock, Hammer } from "lucide-react";
import AddToPOModal, { AddToPOItem } from "@/components/ui/AddToPOModal";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { generateProposalHtml } from "@/lib/proposal-html";
import { AXIOM_URL } from "@/lib/axiom-url";
import { resolveEntityProfile, proposalBiz } from "@/lib/entity-profile";
import { generateProjectRecapHtml } from "@/lib/project-recap-html";
import RelicNotesPanel from "@/components/axiom/RelicNotesPanel";
import RelicTimeline from "@/components/axiom/RelicTimeline";
import EstimateDrawer from "@/components/axiom/EstimateDrawer";
import { notifyPortal } from "@/lib/notify-portal";
import { Settings } from "@/types/axiom";
import { authedFetch } from "@/lib/authed-fetch";

const STATUS_COLUMNS = [
  { key: "new", label: "New", color: "#4d9fff" },
  { key: "in_review", label: "In Review", color: "#f59e0b" },
  { key: "quoted", label: "Quoted", color: "#a78bfa" },
  { key: "accepted", label: "Ready for production", color: "#2dd4bf" },
  { key: "in_progress", label: "In production", color: "#3b82f6" },
  { key: "complete", label: "Complete", color: "#22c55e" },
] as const;

// The project lifecycle now begins at acceptance: an accepted estimate lands
// a project in the Pipeline; it's manually pulled into Active when work starts.
// New/In Review/Quoted no longer live on the board (those are estimate stages).
// Kept for label/color lookups on any legacy rows.
const PROJECT_STATUS_OPTIONS = STATUS_COLUMNS.filter((c) => ["accepted", "in_progress", "complete"].includes(c.key));
const statusMeta = (key: string) => STATUS_COLUMNS.find((c) => c.key === key);

type InvoiceStatusLite = { id: string; custom_work_id: string | null; invoice_type: string | null; status: string | null; subtotal?: number | null; delivery_fee?: number | null; discount?: number | null; tax_rate?: number | null; payments?: { amount?: number | null }[] | null };

const BUDGET_RANGES = [
  "Under $500", "$500 - $1,000", "$1,000 - $2,500", "$2,500 - $5,000",
  "$5,000 - $10,000", "$10,000 - $25,000", "$25,000+",
];

const PORTAL_STAGES = [
  { key: "consultation", label: "Consultation" },
  { key: "design", label: "Design & Drawings" },
  { key: "approval", label: "Client Approval" },
  { key: "fabrication", label: "Fabrication" },
  { key: "finishing", label: "Finishing" },
  { key: "delivery", label: "Delivery" },
];

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function fmt(n: number) {
  return n ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
}

// ── Change Orders panel ──────────────────────────────────────────
// Lists every estimate where change_order_for_id matches this project.
// Estimates can be created as change orders from the estimator's "New
// Estimate" modal — they reuse the same proposal/sign/deposit flow but
// don't spawn a new project on payment, just attach to this one.
function ChangeOrdersPanel({ projectId }: { projectId: string }) {
  const [orders, setOrders] = useState<{
    id: string;
    estimate_number: string;
    project_name?: string;
    status: string;
    proposal_status?: string;
    deposit_paid_at?: string;
    line_items?: { quantity?: number; unit_price?: number }[];
    labor_items?: { cost?: number }[];
    markup_percent?: number;
  }[]>([]);
  const router = useRouter();

  useEffect(() => {
    axiom.from("estimates")
      .select("id,estimate_number,project_name,status,proposal_status,deposit_paid_at,line_items,labor_items,markup_percent")
      .eq("change_order_for_id", projectId)
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        if (data) setOrders(data as typeof orders);
      });
  }, [projectId]);

  function totalFor(o: typeof orders[number]) {
    const m = (o.line_items || []).reduce((s, li) => s + (li.quantity || 0) * (li.unit_price || 0), 0);
    const l = (o.labor_items || []).reduce((s, li) => s + (li.cost || 0), 0);
    return Math.round((m + l) * (1 + (o.markup_percent || 0) / 100) * 100) / 100;
  }

  function statusBadge(o: typeof orders[number]): { text: string; color: string; tone: StatusTone } {
    if (o.deposit_paid_at) return { text: "Paid", color: "bg-green-500/20 text-green-400", tone: "done" };
    if (o.proposal_status === "approved") return { text: "Approved", color: "bg-accent/20 text-accent", tone: "done" };
    if (o.status === "sent" || o.proposal_status === "sent") return { text: "Sent", color: "bg-blue-400/20 text-blue-400", tone: "sent" };
    if (o.status === "rejected") return { text: "Rejected", color: "bg-red-500/20 text-red-400", tone: "alert" };
    return { text: "Draft", color: "bg-muted/30 text-muted", tone: "draft" };
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">
          Change Orders <span className="text-muted text-xs font-normal">({orders.length})</span>
        </h3>
        <button
          onClick={() => router.push("/axiom/estimator")}
          className="text-accent text-xs flex items-center gap-1"
        >
          <Plus size={12} /> New Change Order
        </button>
      </div>
      {orders.length === 0 ? (
        <p className="text-muted text-sm italic">
          No change orders yet. Create one from the Estimator and pick &ldquo;Change Order&rdquo; with this project as the target.
        </p>
      ) : (
        <div className="space-y-2">
          {orders.map((o) => {
            const total = totalFor(o);
            const badge = statusBadge(o);
            return (
              <button
                key={o.id}
                onClick={() => router.push("/axiom/estimator")}
                className="w-full flex items-center gap-3 px-3 py-2.5 bg-card border border-border hover:border-accent/50 transition-colors text-sm"
              >
                <span className="font-mono text-xs text-muted">{o.estimate_number}</span>
                <span className="flex-1 text-left text-foreground truncate">{o.project_name || "Change Order"}</span>
                <StatusChip tone={badge.tone} fallback={<span className={cn("text-xs px-2 py-0.5 font-medium", badge.color)}>{badge.text}</span>}>{badge.text}</StatusChip>
                <span className="font-mono text-sm text-accent w-24 text-right">{money(total)}</span>
              </button>
            );
          })}
          <p className="text-right text-xs text-muted mt-2">
            Combined: <strong className="text-accent font-mono">{money(orders.reduce((s, o) => s + totalFor(o), 0))}</strong>
          </p>
        </div>
      )}
    </div>
  );
}

// Collapsible, read-only view of the estimate that spawned this project —
// materials, labor, markup, total, and any estimate images. Pulls the
// ORIGINAL estimate (change_order_for_id is null) live, so it always reflects
// the current estimate and needs no data copy/migration. Collapsed by default
// to keep the project file short; expand for context without leaving the page.
interface LinkedEstimate {
  id: string;
  estimate_number: string;
  status: string;
  line_items?: EstimateLineItem[];
  labor_items?: EstimateLaborItem[];
  markup_percent?: number;
  images?: string[];
}

function EstimatePanel({ projectId, reloadKey = 0 }: { projectId: string; reloadKey?: number }) {
  const [estimate, setEstimate] = useState<LinkedEstimate | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const router = useRouter();

  // Re-fetch whenever reloadKey bumps — the EstimateEditor above this panel
  // calls its onChange after every save, which the parent turns into a key
  // tick so the totals summary and line-item breakdown always reflect the
  // latest numbers instead of what loaded on mount.
  useEffect(() => {
    if (!projectId) return;
    axiom.from("estimates")
      .select("id,estimate_number,status,line_items,labor_items,markup_percent,images")
      .eq("custom_work_id", projectId)
      .is("change_order_for_id", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .then(({ data }) => {
        setEstimate((data?.[0] as LinkedEstimate) || null);
        setLoaded(true);
      });
  }, [projectId, reloadKey]);

  // Nothing to show for manually-created projects with no linked estimate.
  if (!loaded || !estimate) return null;

  // Hide blank stub rows the editor creates when you click "Add Material" /
  // "Add Labor" — they get autosaved as empty placeholders before you fill
  // them in, and leaving them in the summary shows ugly "—" rows and skews
  // the subtotal low until the typing catches up.
  const lineItems = (estimate.line_items || []).filter(
    (li) => (li.description && li.description.trim()) || li.quantity > 0 || li.unit_price > 0,
  );
  const laborItems = (estimate.labor_items || []).filter(
    (li) => (li.description && li.description.trim()) || li.hours > 0 || li.cost > 0,
  );
  const images = estimate.images || [];
  const materialsTotal = lineItems.reduce((s, li) => s + (li.quantity || 0) * (li.unit_price || 0), 0);
  const laborTotal = laborItems.reduce((s, li) => s + (li.cost || 0), 0);
  const markupPct = estimate.markup_percent || 0;
  const markup = (materialsTotal + laborTotal) * markupPct / 100;
  const total = materialsTotal + laborTotal + markup;

  return (
    <div className="bg-card border border-border">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 px-4 py-3 text-left">
        {open ? <ChevronDown size={16} className="text-accent shrink-0" /> : <ChevronRight size={16} className="text-accent shrink-0" />}
        <h3 className="text-sm font-semibold text-foreground">
          Estimate
          <span className="text-muted text-xs font-normal ml-2 font-mono">{estimate.estimate_number}</span>
        </h3>
        <span className="flex-1" />
        <span className="text-muted text-xs hidden sm:inline">{lineItems.length} materials · {laborItems.length} labor{images.length > 0 ? ` · ${images.length} images` : ""}</span>
        <span className="font-mono text-sm text-accent">{money(total)}</span>
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-5 border-t border-border pt-4">
          {/* Materials */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs uppercase tracking-wider text-muted">Materials</h4>
              <button onClick={() => router.push("/axiom/estimator")} className="text-accent text-xs flex items-center gap-1">
                <ExternalLink size={11} /> Open estimate
              </button>
            </div>
            {lineItems.length === 0 ? (
              <p className="text-muted text-sm italic">No materials on the estimate.</p>
            ) : (
              <div className="space-y-1">
                {lineItems.map((li, i) => (
                  <div key={i} className="flex items-center gap-3 text-sm py-1 border-b border-border/50">
                    <span className="flex-1 text-foreground">{li.description || "—"}</span>
                    <span className="text-muted text-xs whitespace-nowrap">{li.quantity} {li.unit || ""} × {money(li.unit_price)}</span>
                    <span className="font-mono text-foreground w-20 text-right">{money((li.quantity || 0) * (li.unit_price || 0))}</span>
                  </div>
                ))}
                <div className="flex justify-between text-sm pt-1">
                  <span className="text-muted">Materials subtotal</span>
                  <span className="font-mono text-foreground">{money(materialsTotal)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Labor */}
          <div>
            <h4 className="text-xs uppercase tracking-wider text-muted mb-2">Labor</h4>
            {laborItems.length === 0 ? (
              <p className="text-muted text-sm italic">No labor on the estimate.</p>
            ) : (
              <div className="space-y-1">
                {laborItems.map((li, i) => (
                  <div key={i} className="flex items-center gap-3 text-sm py-1 border-b border-border/50">
                    <span className="flex-1 text-foreground">{li.description || "—"}</span>
                    <span className="text-muted text-xs whitespace-nowrap">{li.hours} hr × {money(li.rate)}</span>
                    <span className="font-mono text-foreground w-20 text-right">{money(li.cost || 0)}</span>
                  </div>
                ))}
                <div className="flex justify-between text-sm pt-1">
                  <span className="text-muted">Labor subtotal</span>
                  <span className="font-mono text-foreground">{money(laborTotal)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Totals */}
          <div className="space-y-1 border-t border-border pt-3">
            {markupPct > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted">Markup ({markupPct}%)</span>
                <span className="font-mono text-foreground">{money(markup)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-semibold">
              <span className="text-foreground">Estimate total</span>
              <span className="font-mono text-accent">{money(total)}</span>
            </div>
          </div>

          {/* Images */}
          {images.length > 0 && (
            <div>
              <h4 className="text-xs uppercase tracking-wider text-muted mb-2">
                <ImageIcon size={11} className="inline mr-1.5" />
                Estimate Images ({images.length})
              </h4>
              <div className="grid grid-cols-4 gap-2">
                {images.map((url, i) => (
                  <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="aspect-square overflow-hidden border border-border hover:opacity-90 transition-opacity">
                    <img src={url} alt="" className="w-full h-full object-cover" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CurrencyInput({ value, onChange, placeholder = "0.00", className }: {
  value: number;
  onChange: (v: number) => void;
  placeholder?: string;
  className?: string;
}) {
  const [focused, setFocused] = useState(false);
  const [raw, setRaw] = useState("");
  return (
    <input
      type="text"
      inputMode="decimal"
      value={focused ? raw : fmt(value)}
      onFocus={() => { setFocused(true); setRaw(value ? String(value) : ""); }}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={() => {
        setFocused(false);
        const parsed = parseFloat(raw.replace(/,/g, ""));
        onChange(isNaN(parsed) ? 0 : parsed);
      }}
      placeholder={placeholder}
      className={className}
    />
  );
}

export default function ProjectsPage() {
  const { userEmail } = useAuth();
  const router = useRouter();
  const [projects, setProjects] = useState<CustomWork[]>([]);
  const [selected, setSelected] = useState<CustomWork | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showProposal, setShowProposal] = useState(false);
  // "One folder per Relic" intro banner — dismissible, remembered per browser.
  const [showBanner, setShowBanner] = useState(true);
  const [masters, setMasters] = useState<MasterProject[]>([]);
  // Estimates + expenses power the master-project rollup shown on each project.
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [expenses, setExpenses] = useState<ExpenseLite[]>([]);
  const [invoiceStatuses, setInvoiceStatuses] = useState<InvoiceStatusLite[]>([]);
  // Roll-up counts shown on each Relic card (est · PO · notes · hours) and the
  // COST figure in the stat grid. Loaded once alongside the master data.
  const [poRows, setPoRows] = useState<{ custom_work_id: string | null }[]>([]);
  const [noteRows, setNoteRows] = useState<{ custom_work_id: string | null }[]>([]);
  const [timeRows, setTimeRows] = useState<{ custom_work_id: string | null; hours: number | null }[]>([]);
  // Project-tagged receipts also count toward the project's cost rollup — a
  // Home Depot run saved to Relic #42 lands on #42's P&L alongside expenses.
  const [receiptRows, setReceiptRows] = useState<{ project_id: string | null; total: number | null }[]>([]);
  // Which chip is active on the Relics board (All / Active / Quoting / Leads /
  // Complete / Relic LLC / Wallflower).
  const [boardFilter, setBoardFilter] = useState<"all" | "active" | "quoting" | "leads" | "complete" | "relic" | "wallflower">("all");
  const { isSuperAdmin } = useAxiomRole(); // Archive is super-admin only
  const { entity } = useEntity();
  // Wallflower RELIC (internal-client) builds run on the project engine; on the
  // Relics board they show with a WR badge and are reachable via the WR chip.
  // Stage 1 identifies them by the system-applied "WR — " name prefix (legacy
  // rows use "Wallflower — "); Stage 2 swaps this for an explicit internal flag.

  const load = useCallback(async () => {
    const { data } = await axiom.from("custom_work").select("*").eq("entity", entity).order("created_at", { ascending: false });
    if (data) setProjects(data);
  }, [entity]);

  const loadMasterData = useCallback(async () => {
    const [{ data: m }, { data: e }, { data: x }, { data: inv }, { data: po }, { data: nt }, { data: tm }, { data: rc }] = await Promise.all([
      axiom.from("master_projects").select("*").eq("entity", entity).order("name"),
      axiom.from("estimates").select("*").eq("entity", entity),
      axiom.from("expenses").select("amount, category, custom_work_id").eq("entity", entity),
      axiom.from("invoices").select("id, custom_work_id, invoice_type, status, subtotal, delivery_fee, discount, tax_rate, payments").eq("entity", entity),
      axiom.from("purchase_orders").select("custom_work_id").eq("entity", entity),
      axiom.from("notes").select("custom_work_id").eq("entity", entity),
      axiom.from("time_entries").select("custom_work_id, hours"),
      axiom.from("receipts").select("project_id, total").not("project_id", "is", null),
    ]);
    if (m) setMasters(m);
    if (e) setEstimates(e);
    if (x) setExpenses(x);
    if (inv) setInvoiceStatuses(inv as InvoiceStatusLite[]);
    if (po) setPoRows(po as { custom_work_id: string | null }[]);
    if (nt) setNoteRows(nt as { custom_work_id: string | null }[]);
    if (tm) setTimeRows(tm as { custom_work_id: string | null; hours: number | null }[]);
    if (rc) setReceiptRows(rc as { project_id: string | null; total: number | null }[]);
  }, [entity]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadMasterData(); }, [loadMasterData]);
  useEffect(() => {
    try { if (localStorage.getItem("relics:bannerDismissed") === "1") setShowBanner(false); } catch { /* ignore */ }
  }, []);
  const dismissBanner = () => {
    setShowBanner(false);
    try { localStorage.setItem("relics:bannerDismissed", "1"); } catch { /* ignore */ }
  };

  // Deep-link: open a specific project when arrived via ?id= (e.g. a build
  // clicked from a Master Project). Client-side read, select once.
  const deepLinkedRef = useRef(false);
  useEffect(() => {
    if (deepLinkedRef.current || projects.length === 0) return;
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) return;
    const match = projects.find((p) => p.id === id);
    if (match) { setSelected(match); deepLinkedRef.current = true; }
  }, [projects]);

  async function createProject(form: Record<string, string>) {
    // Mint the next Relic number for today's date — REL-YYYYMMDD-N for Relic
    // entity, WR-YYYYMMDD-N for Wallflower. Best-effort: a Relic without one
    // still works, it just lacks a stamp-ready id until one is minted.
    let relic_number: string | undefined;
    try {
      const res = await authedFetch(`/api/next-relic-number?entity=${encodeURIComponent(entity)}`);
      if (res.ok) { const j = await res.json(); relic_number = j?.relic_number || undefined; }
    } catch { /* number is best-effort */ }
    const { data, error } = await axiom.from("custom_work").insert({
      entity,
      relic_number,
      project_name: form.project_name,
      client_name: form.client_name,
      client_email: form.client_email,
      client_phone: form.client_phone,
      project_description: form.project_description,
      budget_range: form.budget_range,
      customer_id: form.customer_id || null,
      company_id: form.company_id || null,
      company_name: form.company_name || null,
      due_date: form.due_date || null,
      // A Relic starts as a Lead — the estimate comes once the details are
      // figured out. Accepting that estimate later moves it to Active.
      status: "new",
    }).select().single();
    if (error || !data) {
      console.error("Start a Relic failed:", error?.message, error?.details, error?.hint);
      const missingCol = /relic_number/.test(error?.message || "") || error?.code === "PGRST204";
      alert(
        missingCol
          ? "Couldn't start the Relic — the database is missing the relic_number column. Run migration v53, then try again. Your entries are still here."
          : `Couldn't start the Relic — ${error?.message || "nothing was saved"}. Your entries are still here.`
      );
      return;
    }
    await logActivity({ action: "created", entity: "project", entity_id: data.id, label: `Started Relic: ${data.relic_number || data.project_name}`, user_name: userEmail });
    load();
    setShowCreate(false);
    setSelected(data as CustomWork);
  }

  async function updateProject(id: string, updates: Partial<CustomWork>) {
    const { error } = await axiom.from("custom_work").update({ ...updates, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      console.error("updateProject failed:", error.message, error.details, error.hint);
      alert(`Save failed: ${error.message}${error.hint ? `\nHint: ${error.hint}` : ""}`);
      return;
    }
    load();
    if (selected?.id === id) {
      setSelected((prev) => prev ? { ...prev, ...updates } : prev);
    }
    // Nexus 2.0: ACTUAL production dates drive both the WR Hub status flips
    // and the Nexus publishes. Planning dates (start_date/due_date) are just
    // for internal calendar use and don't notify anyone.
    //
    //   actual_start set -> WR Hub WO flips to in_progress, build.scheduled
    //                       to Nexus with the actual dates.
    //   actual_end set   -> WO flips to complete, build.complete to Nexus
    //                       (the route also carries the item payload for
    //                       add_to_inventory / more_of requests).
    //
    // Both routes no-op for non-nexus2 projects, so firing is safe to leave
    // unconditional on changes.
    if ("actual_start" in updates && updates.actual_start) {
      authedFetch("/api/nexus/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "build.scheduled", custom_work_id: id }),
      }).catch((err) => console.warn("[nexus publish build.scheduled] failed:", err));
    }
    if ("actual_end" in updates && updates.actual_end) {
      authedFetch("/api/nexus/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "build.complete", custom_work_id: id }),
      }).catch((err) => console.warn("[nexus publish build.complete] failed:", err));
    }
  }

  async function deleteProject(id: string) {
    await axiom.from("custom_work").delete().eq("id", id);
    await logActivity({ action: "deleted", entity: "project", entity_id: id, label: `Deleted project`, user_name: userEmail });
    setSelected(null);
    load();
  }

  async function moveProject(id: string, newStatus: string) {
    await updateProject(id, { status: newStatus as CustomWork["status"] });
    await logActivity({ action: "updated", entity: "project", entity_id: id, label: `Moved project to ${newStatus}`, user_name: userEmail });
    // Mirror the project's new status back to Wallflower. The route chains
    // custom_work → estimate → wallflower_work_order and no-ops for projects
    // that didn't originate from a Wallflower request, so this is safe to
    // fire on every Kanban move.
    authedFetch("/api/wallflower-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: { customWorkId: id },
        status: newStatus,
        completed: newStatus === "complete",
      }),
    }).catch((err) => console.error("[wallflower-status] notify failed:", err));
    // Nexus 2.0: on complete, fire build.complete (route no-ops for
    // projects not linked to a nexus2 request).
    if (newStatus === "complete") {
      authedFetch("/api/nexus/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "build.complete", custom_work_id: id }),
      }).catch((err) => console.warn("[nexus publish build.complete] failed:", err));
    }
  }

  async function togglePortal(project: CustomWork) {
    const enabled = !project.portal_enabled;
    const token = enabled && !project.portal_token
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : project.portal_token;
    await updateProject(project.id, { portal_enabled: enabled, portal_token: token });
  }

  async function generateInvoice(project: CustomWork) {
    const y = new Date().getFullYear();
    const n = Math.floor(1000 + Math.random() * 9000);
    const invoiceNumber = `INV-${y}-${n}`;

    const { data } = await axiom.from("invoices").insert({
      entity: project.entity || "wallflower_relic",
      invoice_number: invoiceNumber,
      custom_work_id: project.id,
      client_name: project.client_name || "",
      client_email: project.client_email || "",
      client_phone: project.client_phone || "",
      description: project.project_name,
      subtotal: project.quoted_amount || 0,
      issued_date: new Date().toISOString().split("T")[0],
      tax_rate: 8.75,
      status: "unpaid",
    }).select().single();

    if (data) {
      await logActivity({
        action: "created",
        entity: "invoice",
        entity_id: data.id,
        label: `Generated invoice ${invoiceNumber} from project: ${project.project_name}`,
        user_name: userEmail,
      });
      setSelected(null);
      router.push("/axiom/invoices");
    }
  }

  async function openRecap(project: CustomWork) {
    // Load receipts, invoices, and RELIC settings in parallel. Axiom project
    // recaps are RELIC-branded regardless of the row's entity field, so map
    // the resolved RELIC profile into the biz shape the recap template reads.
    const [receiptsRes, invoicesRes, settingsRes] = await Promise.all([
      axiom.from("receipts").select("*").eq("project_id", project.id).order("receipt_date", { ascending: false }),
      axiom.from("invoices").select("*").eq("custom_work_id", project.id).order("created_at"),
      axiom.from("settings").select("relic_profile").limit(1).single(),
    ]);
    const rp = resolveEntityProfile("relic", settingsRes.data || null);
    const html = generateProjectRecapHtml({
      project,
      receipts: receiptsRes.data || [],
      invoices: (invoicesRes.data || []) as Invoice[],
      biz: {
        biz_name: rp.name,
        biz_address: rp.address,
        biz_city: rp.city,
        biz_state: rp.state,
        biz_zip: rp.zip,
        biz_phone: rp.phone,
        biz_website: rp.website,
        logo_url: rp.logoUrl,
      },
    });
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); }
  }

  // Internal (Wallflower RELIC) builds are named "WR — <item>" (legacy rows use
  // the old "Wallflower — " prefix, so match both). Shown with the WR badge.
  const isWallflowerBuild = (p: CustomWork) => {
    const n = p.project_name || "";
    return n.startsWith("WR — ") || n.startsWith("Wallflower — ");
  };
  // Every Relic in this entity feeds the board; the filter chips (including
  // Relic LLC / Wallflower) narrow it. Lifecycle over the status enum:
  // Lead (new/in_review) → Quoting (quoted) → Active (accepted = pipeline,
  // in_progress = underway) → Complete.
  const visibleProjects = projects;

  // Per-Relic roll-up for the card stat grid (COST, INVOICED, PAID) and the
  // count chips (est · PO · notes · hours). QUOTED comes straight off the
  // custom_work row. Built once from the loaded related rows.
  const rollup = useMemo(() => {
    const m = new Map<string, { cost: number; invoiced: number; paid: number; est: number; po: number; notes: number; hours: number }>();
    const get = (id: string) => {
      let r = m.get(id);
      if (!r) { r = { cost: 0, invoiced: 0, paid: 0, est: 0, po: 0, notes: 0, hours: 0 }; m.set(id, r); }
      return r;
    };
    expenses.forEach((e) => { if (e.custom_work_id) get(e.custom_work_id).cost += e.amount || 0; });
    receiptRows.forEach((r) => { if (r.project_id) get(r.project_id).cost += r.total || 0; });
    estimates.forEach((e) => { if (e.custom_work_id) get(e.custom_work_id).est += 1; });
    invoiceStatuses.forEach((i) => {
      if (!i.custom_work_id) return;
      const r = get(i.custom_work_id);
      const taxable = (i.subtotal || 0) + (i.delivery_fee || 0) - (i.discount || 0);
      r.invoiced += taxable * (1 + (i.tax_rate || 0) / 100);
      r.paid += (i.payments || []).reduce((s, p) => s + (p?.amount || 0), 0);
    });
    poRows.forEach((p) => { if (p.custom_work_id) get(p.custom_work_id).po += 1; });
    noteRows.forEach((n) => { if (n.custom_work_id) get(n.custom_work_id).notes += 1; });
    timeRows.forEach((t) => { if (t.custom_work_id) get(t.custom_work_id).hours += t.hours || 0; });
    return m;
  }, [expenses, estimates, invoiceStatuses, poRows, noteRows, timeRows, receiptRows]);

  // Stage label + dot color for a Relic, from its status. Wallflower (internal)
  // builds get an "· INTERNAL" suffix on the stage, matching the mockup.
  const relicStage = (p: CustomWork): { label: string; dot: string; tone: StatusTone } => {
    const internal = isWallflowerBuild(p);
    const base: { label: string; dot: string; tone: StatusTone } =
      p.status === "complete" ? { label: "COMPLETE", dot: "#22c55e", tone: "done" } :
      p.status === "in_progress" ? { label: "ACTIVE", dot: "#6b8f4e", tone: "done" } :
      p.status === "accepted" ? { label: "PIPELINE", dot: "#2dd4bf", tone: "done" } :
      p.status === "quoted" ? { label: "QUOTING", dot: "#c98b4b", tone: "sent" } :
      { label: "LEAD", dot: "#a3a3a3", tone: "draft" };
    return internal && (p.status === "in_progress" || p.status === "accepted")
      ? { ...base, label: `${base.label} · INTERNAL` }
      : base;
  };

  const sortByDue = (list: CustomWork[]) =>
    list.slice().sort((a, b) => {
      const aDue = a.due_date || ""; const bDue = b.due_date || "";
      if (!aDue && !bDue) return (b.updated_at || "").localeCompare(a.updated_at || "");
      if (!aDue) return 1; if (!bDue) return -1;
      return aDue.localeCompare(bDue);
    });

  // The chip-filtered, due-sorted set the Relics grid renders.
  const boardProjects = sortByDue(
    visibleProjects.filter((p) => {
      if (boardFilter === "complete") return p.status === "complete";
      if (p.status === "complete") return false; // every other chip is non-complete
      if (boardFilter === "active") return p.status === "in_progress" || p.status === "accepted";
      if (boardFilter === "quoting") return p.status === "quoted";
      if (boardFilter === "leads") return p.status === "new" || p.status === "in_review";
      if (boardFilter === "relic") return !isWallflowerBuild(p);
      if (boardFilter === "wallflower") return isWallflowerBuild(p);
      return true; // "all"
    })
  );

  // Rich Relic card for the folder grid (the mockup view): REL number + stage
  // badge, title, business badge + client, a QUOTED/COST/INVOICED/PAID stat
  // grid, and count chips (est · PO · notes · hours). Click opens the folder.
  const moneyOrDash = (n: number) => (n > 0 ? money(n) : "—");
  const fmtHours = (h: number) => (h % 1 === 0 ? `${h}h` : `${h.toFixed(1)}h`);
  const renderRelicCard = (p: CustomWork) => {
    const stage = relicStage(p);
    const r = rollup.get(p.id) || { cost: 0, invoiced: 0, paid: 0, est: 0, po: 0, notes: 0, hours: 0 };
    const internal = isWallflowerBuild(p);
    const due = p.due_date ? formatDueDate(p.due_date) : null;
    const stats: [string, string][] = [
      ["QUOTED", moneyOrDash(p.quoted_amount || 0)],
      ["COST", moneyOrDash(r.cost)],
      ["INVOICED", moneyOrDash(r.invoiced)],
      ["PAID", moneyOrDash(r.paid)],
    ];
    const chips: { n: string; label: string; dot: string }[] = [];
    if (r.est > 0) chips.push({ n: String(r.est), label: "est", dot: "#c98b4b" });
    if (r.po > 0) chips.push({ n: String(r.po), label: "PO", dot: "#4e7f8f" });
    if (r.notes > 0) chips.push({ n: String(r.notes), label: "notes", dot: "#6b8f4e" });
    if (r.hours > 0) chips.push({ n: fmtHours(r.hours), label: "", dot: "#b8963c" });
    return (
      <div
        key={p.id}
        onClick={() => setSelected(p)}
        className="bg-card border border-border hover:border-accent/50 rounded-xl cursor-pointer transition-colors flex flex-col overflow-hidden"
      >
        {/* Hero picture, if the project has one. Shown edge-to-edge
            at the top of the card so it reads as the card's own image. */}
        {p.image_url && (
          <div className="aspect-[16/9] w-full bg-background border-b border-border overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.image_url} alt="" className="w-full h-full object-cover" />
          </div>
        )}
        <div className="p-4 flex flex-col gap-3">
        {/* REL number + stage */}
        <div className="flex items-start justify-between gap-2">
          <p className="text-[10px] font-heading tracking-[0.14em] text-accent/80">{p.relic_number || "—"}</p>
          <StatusChip
            tone={stage.tone}
            fallback={
              <span
                className="text-[9px] uppercase tracking-[0.1em] font-semibold rounded px-1.5 py-0.5 inline-flex items-center gap-1 whitespace-nowrap"
                style={{ color: stage.dot, background: `${stage.dot}22` }}
              >
                {stage.label}
              </span>
            }
          >
            {stage.label.charAt(0) + stage.label.slice(1).toLowerCase()}
          </StatusChip>
        </div>

        {/* title + business badge + client */}
        <div className="min-w-0">
          <h3 className="font-heading font-semibold text-base leading-snug text-balance">{p.project_name}</h3>
          <div className="flex items-center gap-2 mt-1.5 min-w-0">
            <span
              className={cn(
                "text-[9px] uppercase tracking-wider rounded px-1.5 py-0.5 border whitespace-nowrap shrink-0",
                internal ? "text-sky-300 border-sky-400/40 bg-sky-400/10" : "text-accent border-accent/40 bg-accent/10"
              )}
            >
              {internal ? "WR" : "RELIC LLC"}
            </span>
            <span className="text-muted text-xs truncate">
              {p.client_name || "—"}
              {p.company_name && <span className="italic"> · {p.company_name}</span>}
            </span>
          </div>
        </div>

        {/* stat grid */}
        <div className="grid grid-cols-4 gap-px bg-border rounded-lg overflow-hidden">
          {stats.map(([label, val]) => (
            <div key={label} className="bg-card py-2 px-1 text-center">
              <p className="text-[8px] uppercase tracking-[0.1em] text-muted">{label}</p>
              <p className={cn("text-xs font-mono mt-0.5 truncate", val === "—" ? "text-muted/50" : label === "QUOTED" ? "text-accent" : "text-foreground")}>{val}</p>
            </div>
          ))}
        </div>

        {/* count chips + due */}
        {(chips.length > 0 || due) && (
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {chips.map((c, i) => (
                <span key={i} className="text-[10px] text-muted bg-muted/10 rounded px-1.5 py-0.5 inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: c.dot }} />
                  {c.n}{c.label && <span className="text-muted/80"> {c.label}</span>}
                </span>
              ))}
            </div>
            {due && (
              <span className={cn("text-[10px] whitespace-nowrap", due.soon ? "text-orange-400 font-medium" : "text-muted")}>Due {due.text}</span>
            )}
          </div>
        )}
        </div>
      </div>
    );
  };

  // ── Folder detail (a single Relic opened full-width) ──────────
  if (selected && !showProposal) {
    return (
      <div>
        <div className="flex items-center justify-between gap-3 mb-4">
          <button
            onClick={() => { setSelected(null); load(); }}
            className="text-muted hover:text-foreground flex items-center gap-1.5 text-sm shrink-0"
          >
            <ChevronLeft size={18} /> All Relics
          </button>
          {/* On the RELIC side the number and name live in the title block */}
          {entity !== "relic" && (
          <div className="min-w-0 flex-1 text-right">
            {selected.relic_number && <p className="text-[10px] font-heading tracking-[0.14em] text-accent/80">{selected.relic_number}</p>}
            <h2 className="text-lg md:text-xl font-heading font-bold truncate">{selected.project_name}</h2>
          </div>
          )}
        </div>
        {/* RELIC side: the master project moves into the Overview tab */}
        {(() => { const masterHeader = (<MasterProjectHeader
              project={selected}
              projects={projects}
              estimates={estimates}
              expenses={expenses}
              masters={masters}
              entity={entity}
              userEmail={userEmail}
              onOpenProject={(id) => { const p = projects.find((x) => x.id === id); if (p) setSelected(p); }}
              onChanged={async () => {
                await Promise.all([load(), loadMasterData()]);
                // Refresh the open project so its new master_project_id takes effect.
                const { data } = await axiom.from("custom_work").select("*").eq("id", selected.id).single();
                if (data) setSelected(data);
              }}
            />);
            return (<>
            {entity !== "relic" && masterHeader}
            <ProjectDetail
              project={selected}
              masterHeader={entity === "relic" ? masterHeader : undefined}
              onUpdate={(updates) => updateProject(selected.id, updates)}
              onDelete={() => deleteProject(selected.id)}
              onTogglePortal={() => togglePortal(selected)}
              onGenerateInvoice={() => generateInvoice(selected)}
              onGenerateProposal={(pending) => {
                // Let the caller hand us a patch of edits that haven't been
                // persisted yet (the Proposal tab does this on Preview so
                // the modal reflects what's on screen, not what's in the DB
                // 600ms later). Apply to `selected` synchronously so the
                // ProposalPreview render that follows this setState sees it.
                if (pending && selected) {
                  setSelected({ ...selected, ...pending });
                  updateProject(selected.id, pending);
                }
                setShowProposal(true);
              }}
              onGenerateRecap={() => openRecap(selected)}
              onComplete={() => moveProject(selected.id, "complete")}
              onMakeActive={() => moveProject(selected.id, "in_progress")}
              userEmail={userEmail}
            />
            </>); })()}
      </div>
    );
  }

  // ── Board — the Relics folder grid (the mockup view) ──────────
  const chipDefs: { key: typeof boardFilter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "active", label: "Active" },
    { key: "quoting", label: "Quoting" },
    { key: "leads", label: "Leads" },
    ...(isSuperAdmin ? [{ key: "complete" as typeof boardFilter, label: "Complete" }] : []),
    { key: "relic", label: "Relic LLC" },
    { key: "wallflower", label: "WR" },
  ];

  return (
    <div className="pb-8">
      {/* One folder per Relic — workflow banner */}
      {showBanner && (
        <div className="relative border-l-2 border-accent bg-accent/[0.04] rounded-r-lg p-4 mb-6">
          <button
            onClick={dismissBanner}
            className="absolute top-2.5 right-2.5 text-muted hover:text-foreground"
            title="Dismiss"
            aria-label="Dismiss"
          >
            <X size={15} />
          </button>
          <p className="text-[10px] uppercase tracking-[0.2em] text-accent font-semibold mb-2.5">One folder per Relic</p>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-xs">
            {[
              "Start a Relic (Lead)",
              "Estimate inside it",
              "Accept = Relic goes Active",
              "POs · Materials · Time · Notes · Invoice",
              "Close out",
            ].map((step, i, arr) => (
              <span key={i} className="flex items-center gap-1.5">
                <span className="bg-card border border-border rounded px-2 py-1 text-foreground/90 whitespace-nowrap">{step}</span>
                {i < arr.length - 1 && <ChevronRight size={13} className="text-muted shrink-0" />}
              </span>
            ))}
          </div>
          <p className="text-muted text-xs mt-2.5 max-w-3xl">
            Everything that belongs to a piece of work lives in its Relic — no more hopping between the Estimator, Purchase Orders, Notes and Time to piece one job together.
          </p>
        </div>
      )}

      {entity === "relic" ? (
        <RelicsBoard
          projects={visibleProjects}
          estimates={estimates}
          invoices={invoiceStatuses}
          poRows={poRows}
          isSuperAdmin={isSuperAdmin}
          isWallflowerBuild={isWallflowerBuild}
          onOpen={(p) => setSelected(p)}
          onStart={() => setShowCreate(true)}
        />
      ) : (<>
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-2xl font-heading font-bold">Relics</h1>
          <p className="text-muted text-sm mt-0.5">Every build and work order, as a Relic you open.</p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus size={15} className="mr-1.5" /> Start a Relic
        </Button>
      </div>

      {/* Filter chips */}
      <div className="flex flex-wrap gap-1.5 mb-5">
        {chipDefs.map((c) => (
          <button
            key={c.key}
            onClick={() => setBoardFilter(c.key)}
            className={cn(
              "text-xs rounded-full px-3 py-1 border transition-colors",
              boardFilter === c.key
                ? "bg-accent/15 border-accent/60 text-accent font-medium"
                : "border-border text-muted hover:text-foreground hover:border-accent/40"
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Grid */}
      {boardProjects.length === 0 ? (
        <div className="border border-dashed border-border rounded-xl py-16 text-center">
          <p className="text-muted text-sm">
            {boardFilter === "all"
              ? <>No Relics yet. <span className="text-foreground font-medium">Start a Relic</span> to open your first folder.</>
              : "Nothing here under this filter."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {boardProjects.map((p) => renderRelicCard(p))}
        </div>
      )}
      </>)}

      {/* Create modal */}
      {showCreate && (
        <Modal title="Start a Relic" onClose={() => setShowCreate(false)}>
          <CreateProjectForm entity={entity} onSubmit={createProject} onCancel={() => setShowCreate(false)} />
        </Modal>
      )}

      {/* Proposal preview */}
      {showProposal && selected && (
        <ProposalPreview
          project={selected}
          onClose={() => setShowProposal(false)}
          userEmail={userEmail}
        />
      )}
    </div>
  );
}

// ── Modal wrapper ────────────────────────────────────────────

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className={cn("fixed top-4 bottom-4 right-4 z-50 bg-background border border-border overflow-y-auto", wide ? "left-4 md:left-[20%]" : "left-4 md:left-[42%]")}>
        <div className="sticky top-0 bg-background border-b border-border px-6 py-4 flex items-center justify-between z-10">
          <h2 className="text-lg font-heading font-bold">{title}</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={20} /></button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </>
  );
}

// ── Customer / Company unified search ────────────────────────

type ClientSearchResult = {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  type: "customer" | "company";
};

function CustomerSearch({ onSelect, initialName }: { onSelect: (r: ClientSearchResult | null) => void; initialName?: string }) {
  const { entity } = useEntity();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ClientSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [selectedName, setSelectedName] = useState(initialName || "");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialName) setSelectedName(initialName);
  }, [initialName]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  async function search(q: string) {
    setQuery(q);
    if (!q.trim()) { setResults([]); setOpen(false); return; }
    const [cust, comp] = await Promise.all([
      axiom.from("customers").select("id,name,email,phone").eq("entity", entity).ilike("name", `%${q}%`).limit(6),
      axiom.from("companies").select("id,name,phone").eq("entity", entity).ilike("name", `%${q}%`).limit(6),
    ]);
    const combined: ClientSearchResult[] = [
      ...((cust.data || []).map((c) => ({ ...c, type: "customer" as const }))),
      ...((comp.data || []).map((c) => ({ ...c, type: "company" as const }))),
    ];
    setResults(combined);
    setOpen(true);
  }

  function pick(r: ClientSearchResult) {
    setSelectedName(r.name);
    setQuery("");
    setOpen(false);
    onSelect(r);
  }

  return (
    <div ref={ref} className="relative">
      <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Customer / Company</label>
      <div className="flex items-center gap-2">
        {selectedName && (
          <span className="flex items-center gap-1 bg-accent/10 text-accent text-sm px-3 py-2 border border-accent/30 flex-1 truncate">
            {selectedName}
            <button onClick={() => { setSelectedName(""); onSelect(null); }} className="ml-1 hover:text-foreground"><X size={12} /></button>
          </span>
        )}
        {!selectedName && (
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
            <input
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Search customers or companies..."
              className="w-full bg-card border border-border pl-9 pr-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
            />
          </div>
        )}
      </div>
      {open && results.length > 0 && (
        <div className="absolute z-20 top-full left-0 right-0 bg-card border border-border shadow-lg mt-0.5 max-h-56 overflow-y-auto">
          {results.map((r) => (
            <button key={`${r.type}-${r.id}`} onMouseDown={() => pick(r)} className="w-full text-left px-4 py-2.5 text-sm hover:bg-background flex items-center justify-between gap-3">
              <span className="truncate">{r.name}</span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-muted">{r.email || r.phone || ""}</span>
                <span className={cn("text-[10px] px-1.5 py-0.5 rounded uppercase tracking-wider font-medium", r.type === "company" ? "bg-blue-500/15 text-blue-400" : "bg-accent/15 text-accent")}>
                  {r.type === "company" ? "Co." : "Client"}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
      {open && results.length === 0 && query && (
        <div className="absolute z-20 top-full left-0 right-0 bg-card border border-border mt-0.5 px-4 py-3 text-sm text-muted">
          No results — <a href="/axiom/customers" className="text-accent underline">add a customer</a>
        </div>
      )}
    </div>
  );
}

// ── Contact selector ──────────────────────────────────────────
// When a company is selected: dropdown of people linked to that company.
// When an individual is selected: read-only badge showing their name.
// When nothing is selected: plain text field for manual entry.

function ContactSelect({ companyId, selectedId, value, onChange, onSelect }: {
  companyId: string;
  selectedId: string;
  value: string;
  onChange: (name: string) => void;
  onSelect: (c: { id: string; name: string; email?: string; phone?: string }) => void;
}) {
  const [contacts, setContacts] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!companyId) { setContacts([]); return; }
    setLoading(true);
    axiom.from("customers").select("id,name,email,phone,title").eq("company_id", companyId).order("name").then(({ data }) => {
      setLoading(false);
      if (data) setContacts(data as Customer[]);
    });
  }, [companyId]);

  return (
    <div>
      <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Contact</label>
      {companyId ? (
        contacts.length > 0 ? (
          <select
            value={selectedId}
            onChange={(e) => {
              if (!e.target.value) { onSelect({ id: "", name: "", email: "", phone: "" }); return; }
              const c = contacts.find((c) => c.id === e.target.value);
              if (c) onSelect({ id: c.id, name: c.name, email: c.email, phone: c.phone });
            }}
            className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
          >
            <option value="">Select a contact...</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{c.title ? ` — ${c.title}` : ""}</option>
            ))}
          </select>
        ) : (
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={loading ? "Loading contacts…" : "No contacts linked — type manually"}
            className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
          />
        )
      ) : (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Contact name"
          className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
        />
      )}
    </div>
  );
}

// ── Create form ──────────────────────────────────────────────

function CreateProjectForm({ entity, onSubmit, onCancel }: {
  entity: "wallflower_relic" | "relic";
  onSubmit: (form: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({
    project_name: "", client_name: "", client_email: "", client_phone: "",
    project_description: "", budget_range: "", customer_id: "", company_id: "", company_name: "",
    due_date: "",
  });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Preview the Relic # this will be assigned. Local-date pattern only —
  // the real suffix is minted on submit, never here, so a form the user
  // abandons never burns a number.
  const previewDate = (() => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value || "";
    const m = parts.find((p) => p.type === "month")?.value || "";
    const d = parts.find((p) => p.type === "day")?.value || "";
    return `${y}${m}${d}`;
  })();
  const stampPrefix = entity === "wallflower_relic" ? "WR" : "REL";
  const relicStamp = `${stampPrefix}-${previewDate}-?`;

  function handleCustomerSelect(r: ClientSearchResult | null) {
    if (!r) {
      setForm((f) => ({ ...f, customer_id: "", client_name: "", client_email: "", client_phone: "", company_id: "", company_name: "" }));
    } else if (r.type === "company") {
      setForm((f) => ({ ...f, customer_id: "", client_name: r.name, client_phone: formatPhone(r.phone || ""), company_id: r.id, company_name: r.name }));
    } else {
      setForm((f) => ({ ...f, customer_id: r.id, client_name: r.name, client_email: r.email || "", client_phone: formatPhone(r.phone || "") }));
    }
  }

  const sectionLbl = "text-[10px] font-heading uppercase tracking-[0.18em] text-accent border-l-2 border-accent pl-2";

  return (
    <div className="space-y-6">
      {/* Relic # preview — the actual suffix is minted on submit. */}
      <div className="bg-card border border-border border-l-4 border-l-accent px-4 py-3 flex items-center justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-[0.18em] text-muted">Relic #</p>
          <p className="font-mono text-base mt-0.5">{relicStamp}</p>
        </div>
        <p className="text-[10px] text-muted text-right max-w-[180px] leading-snug">
          Assigned on create.<br />Suffix is the day's ordinal (1–9).
        </p>
      </div>

      {/* Description of work */}
      <div className="space-y-3">
        <p className={sectionLbl}>Description of Work</p>
        <Field label="Project Name" value={form.project_name} onChange={(v) => set("project_name", v)} required />
        <div>
          <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">What is this build?</label>
          <textarea
            value={form.project_description}
            onChange={(e) => set("project_description", e.target.value)}
            placeholder="e.g. 30' custom bank seat with back wall, oak slab top, wrought-iron trim."
            className="w-full bg-card border border-border px-4 py-3 text-foreground focus:outline-none focus:border-accent min-h-[90px] resize-y"
          />
        </div>
      </div>

      {/* Client details */}
      <div className="space-y-3">
        <p className={sectionLbl}>Client</p>
        <CustomerSearch onSelect={handleCustomerSelect} />
        <ContactSelect
          companyId={form.company_id}
          selectedId={form.customer_id}
          value={form.client_name}
          onChange={(v) => set("client_name", v)}
          onSelect={(c) => setForm((f) => ({ ...f, customer_id: c.id, client_name: c.name, client_email: c.email || "", client_phone: formatPhone(c.phone || "") }))}
        />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Email" value={form.client_email} onChange={(v) => set("client_email", v)} type="email" />
          <Field label="Phone" value={form.client_phone} onChange={(v) => set("client_phone", formatPhone(v))} />
        </div>
      </div>

      {/* Project specifics */}
      <div className="space-y-3">
        <p className={sectionLbl}>Project Specifics</p>
        <div>
          <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Budget Range</label>
          <select value={form.budget_range} onChange={(e) => set("budget_range", e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground focus:outline-none focus:border-accent">
            <option value="">Select…</option>
            {BUDGET_RANGES.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Due Date</label>
          <DateField value={form.due_date} onChange={(v) => set("due_date", v)} inputClassName="w-full bg-card border border-border px-4 py-3 text-foreground text-left hover:border-accent transition-colors focus:outline-none focus:border-accent" />
        </div>
      </div>

      <div className="flex gap-3 pt-2 border-t border-border">
        <Button onClick={() => onSubmit(form)} disabled={!form.project_name}>Create Relic</Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Detail view ──────────────────────────────────────────────

// Relic lifecycle label for a custom_work status (UI-labels-first).
function relicStageLabel(status?: string): string {
  switch (status) {
    case "new":
    case "in_review": return "Lead";
    case "quoted": return "Quoting";
    case "accepted":
    case "in_progress": return "Active";
    case "complete": return "Complete";
    default: return status || "";
  }
}

function ProjectDetail({ project, onUpdate, onDelete, onTogglePortal, onGenerateInvoice, onGenerateProposal, onGenerateRecap, onComplete, onMakeActive, userEmail, masterHeader }: {
  project: CustomWork;
  /** RELIC side: the master project header, shown in the Overview tab. */
  masterHeader?: React.ReactNode;
  onUpdate: (u: Partial<CustomWork>) => void;
  onDelete: () => void;
  onTogglePortal: () => void;
  onGenerateInvoice: () => void;
  onGenerateProposal: (pending?: Partial<CustomWork>) => void;
  onGenerateRecap: () => void;
  onComplete: () => void;
  onMakeActive: () => void;
  userEmail: string;
}) {
  const router = useRouter();
  // RELIC skin: title block + tabs. Wallflower keeps the single long page.
  const { entity: uiEntity } = useEntity();
  const skin = uiEntity === "relic";
  const [tab, setTabState] = useState<RelicTab>(() => {
    if (typeof window === "undefined") return "overview";
    const t = new URLSearchParams(window.location.search).get("tab");
    return isRelicTab(t) ? t : "overview";
  });
  // Tabs are hidden, never unmounted (autosave). The inline estimate editor
  // mounts the first time its tab opens and then stays.
  const [visited, setVisited] = useState<Set<RelicTab>>(() => new Set([tab]));
  const [addOpen, setAddOpen] = useState(false);
  const setTab = (t: RelicTab) => {
    setTabState(t);
    setVisited((v) => (v.has(t) ? v : new Set(v).add(t)));
    const url = new URL(window.location.href);
    if (t === "overview") url.searchParams.delete("tab"); else url.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", url);
  };
  const records = useRelicRecords(project.id);
  /** Wrap a section so it shows only on its tab (RELIC side only). */
  const pane = (t: RelicTab, node: React.ReactNode) =>
    skin ? <div role="tabpanel" aria-labelledby={`relic-tab-${t}`} hidden={tab !== t} className="space-y-8">{node}</div> : node;
  const [projectName, setProjectName] = useState(project.project_name || "");
  const [customerId, setCustomerId] = useState(project.customer_id || "");
  // Seed with client_name so the badge shows immediately; async lookup will refine it
  const [customerName, setCustomerName] = useState(project.customer_id ? (project.client_name || "") : "");
  const [clientName, setClientName] = useState(project.client_name || "");
  const [clientEmail, setClientEmail] = useState(project.client_email || "");
  const [clientPhone, setClientPhone] = useState(project.client_phone || "");
  const [companyId, setCompanyId] = useState(project.company_id || "");
  const [companyName, setCompanyName] = useState(project.company_name || "");
  const [budgetRange, setBudgetRange] = useState(project.budget_range || "");
  const [description, setDescription] = useState(project.project_description || "");
  const [materials, setMaterials] = useState<Material[]>(project.materials || []);
  const [labor, setLabor] = useState<LaborEntry[]>(project.labor_log || []);
  const [poItem, setPoItem] = useState<AddToPOItem | null>(null);
  const [linkedReceipts, setLinkedReceipts] = useState<{ id: string; vendor?: string; receipt_date?: string; total?: number; line_items: { description: string; qty: number; unit_price: number; total: number }[] }[]>([]);
  const [receiptsExpanded, setReceiptsExpanded] = useState<Record<string, boolean>>({});

  // Inventory allocation state
  const [showNonInvForm, setShowNonInvForm] = useState(false);
  const [niDesc, setNiDesc] = useState("");
  const [niVendor, setNiVendor] = useState("");
  const [niCost, setNiCost] = useState(0);
  const [breakRowIdx, setBreakRowIdx] = useState<number | null>(null);
  const [breakRowHours, setBreakRowHours] = useState("");
  const [breakRowReason, setBreakRowReason] = useState("");
  const [quoted, setQuoted] = useState(project.quoted_amount || 0);
  const [unitCount, setUnitCount] = useState(project.unit_count || 1);
  const [notes, setNotes] = useState(project.internal_notes || "");
  const [startDate, setStartDate] = useState(project.start_date || "");
  const [dueDate, setDueDate] = useState(project.due_date || "");
  // True while start_date is showing the auto-suggested value. Flips back
  // to false the moment the user types into the field. Drives the orange
  // tint so the user can tell at a glance whether the date is locked in.
  const [startDateAuto, setStartDateAuto] = useState(false);
  // Sum of `hours` across the linked estimate's labor_items. Used to suggest
  // a start date when the user sets/changes the due date. We pick the original
  // estimate (change_order_for_id is null) so change orders don't inflate it.
  const [estimateLaborHours, setEstimateLaborHours] = useState(0);
  // Images from the linked estimate, surfaced alongside the project's own
  // inspiration_images in the proposal image picker so they're available
  // without copying data. Read live from the original estimate.
  const [estimateImages, setEstimateImages] = useState<string[]>([]);
  // The estimate that lives inside this Relic (first non-change-order one).
  const [linkedEstimateId, setLinkedEstimateId] = useState<string | null>(null);
  const [estimateDrawerOpen, setEstimateDrawerOpen] = useState(false);
  const [buildingEstimate, setBuildingEstimate] = useState(false);
  // Bumped whenever the inline EstimateEditor or the drawer save, so the
  // summary panel below (and anything else that caches estimate data) can
  // refetch instead of showing stale totals.
  const [estimateTick, setEstimateTick] = useState(0);
  useEffect(() => {
    if (!project.id) return;
    axiom.from("estimates")
      .select("id, labor_items, images, change_order_for_id, created_at")
      .eq("custom_work_id", project.id)
      .is("change_order_for_id", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .then(({ data }) => {
        const row = data?.[0] as { id?: string; labor_items?: { hours?: number }[]; images?: string[] } | undefined;
        const hours = (row?.labor_items || []).reduce((s, it) => s + (Number(it?.hours) || 0), 0);
        setEstimateLaborHours(hours);
        setEstimateImages(Array.isArray(row?.images) ? row.images : []);
        setLinkedEstimateId(row?.id || null);
      });
  }, [project.id]);

  // Build (or re-open) the estimate that lives inside this Relic. Creating one
  // links it to this project up front (custom_work_id) and moves a Lead to
  // Quoting, so the estimate is born in the folder rather than floating on the
  // Estimator page.
  async function buildEstimate() {
    setBuildingEstimate(true);
    try {
      const year = new Date().getFullYear();
      let estimate_number = "";
      try {
        const res = await authedFetch(`/api/next-estimate-number?prefix=EST&year=${year}`);
        if (res.ok) { const j = await res.json(); estimate_number = j?.estimate_number || ""; }
      } catch { /* fall through to a tenant-scoped guess */ }
      if (!estimate_number) {
        const { data: latest } = await axiom.from("estimates").select("estimate_number")
          .like("estimate_number", `EST-${year}-%`).order("estimate_number", { ascending: false }).limit(1).maybeSingle();
        const n = latest?.estimate_number ? parseInt(latest.estimate_number.split("-").pop() || "0", 10) : 0;
        estimate_number = `EST-${year}-${String(n + 1).padStart(4, "0")}`;
      }
      const { data, error } = await axiom.from("estimates").insert({
        entity: project.entity,
        estimate_number,
        project_name: project.project_name,
        client_name: project.client_name,
        client_email: project.client_email,
        client_phone: project.client_phone,
        customer_id: project.customer_id || null,
        custom_work_id: project.id,
        status: "draft",
        line_items: [],
        labor_items: [],
        markup_percent: 0,
      }).select().single();
      if (error || !data) {
        alert(error?.message || "Couldn't start the estimate — nothing was saved. Try again.");
        return;
      }
      await logActivity({ action: "created", entity: "estimate", entity_id: data.id, label: `Built estimate ${data.estimate_number} in ${project.relic_number || project.project_name}`, user_name: userEmail });
      // Lead → Quoting the moment an estimate exists inside the Relic.
      if (project.status === "new" || project.status === "in_review") onUpdate({ status: "quoted" });
      setLinkedEstimateId(data.id);
      setEstimateDrawerOpen(true);
    } finally {
      setBuildingEstimate(false);
    }
  }

  // The project's image pool for the proposal picker: its own inspiration
  // images plus any estimate images that aren't already there (deduped).
  const projectImagePool = [
    ...(project.inspiration_images || []),
    ...estimateImages.filter((u) => !(project.inspiration_images || []).includes(u)),
  ];

  function handleDueDateChange(v: string) {
    setDueDate(v);
    if (v && estimateLaborHours > 0) {
      const suggested = suggestStartDate(v, estimateLaborHours);
      if (suggested) {
        setStartDate(suggested);
        setStartDateAuto(true);
      }
    }
    markDirty();
  }

  function handleStartDateChange(v: string) {
    setStartDate(v);
    setStartDateAuto(false);
    markDirty();
  }

  // Auto-fill start_date for projects that pre-date this feature: when the
  // panel opens and we find a due_date but no start_date, drop the suggestion
  // in (orange) so the user can save it without having to re-pick the due date.
  useEffect(() => {
    if (startDate || !dueDate || estimateLaborHours <= 0) return;
    const suggested = suggestStartDate(dueDate, estimateLaborHours);
    if (!suggested) return;
    setStartDate(suggested);
    setStartDateAuto(true);
    markDirty();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estimateLaborHours, dueDate]);
  const [portalStage, setPortalStage] = useState(project.portal_stage || "consultation");
  const [folderUrl, setFolderUrl] = useState(project.folder_url || "");
  const [editingFolder, setEditingFolder] = useState(false);

  // build_files holds every file attached to the project — iPad Field
  // Notes (image/jpeg PNGs), and any documents (PDFs, Word, etc.) uploaded
  // from the Documents section below. Same table, different file_type;
  // we split locally so each section shows what it should.
  type BuildFileRow = { id: string; file_url: string; file_name?: string; file_type?: string; label?: string; uploaded_by?: string; created_at: string };
  const [buildFiles, setBuildFiles] = useState<BuildFileRow[]>([]);
  const loadBuildFiles = useCallback(async () => {
    const { data } = await axiom.from("build_files")
      .select("id, file_url, file_name, file_type, label, uploaded_by, created_at")
      .eq("custom_work_id", project.id)
      .order("created_at", { ascending: false });
    if (data) setBuildFiles(data);
  }, [project.id]);
  useEffect(() => { loadBuildFiles(); }, [loadBuildFiles]);

  const buildImages = buildFiles.filter((f) => (f.file_type || "").startsWith("image/"));
  const projectDocs = buildFiles.filter((f) => !(f.file_type || "").startsWith("image/"));

  async function attachDocument(file: { url: string; name: string; type: string; size: number }) {
    const { data, error } = await axiom.from("build_files").insert({
      custom_work_id: project.id,
      file_url: file.url,
      file_name: file.name,
      file_type: file.type,
      label: "Project Document",
      uploaded_by: userEmail,
    }).select().single();
    if (error) {
      alert(`Could not attach document: ${error.message}`);
      return;
    }
    if (data) setBuildFiles((prev) => [data as BuildFileRow, ...prev]);
    await logActivity({
      action: "updated",
      entity: "project",
      entity_id: project.id,
      label: `Attached document "${file.name}" to ${project.project_name}`,
      user_name: userEmail,
    });
  }

  async function deleteDocument(id: string, name: string) {
    if (!confirm(`Delete "${name}"?`)) return;
    await axiom.from("build_files").delete().eq("id", id);
    setBuildFiles((prev) => prev.filter((f) => f.id !== id));
  }
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0); // bumps on every edit; drives autosave debounce

  // Proposal & Invoices
  const [projectInvoices, setProjectInvoices] = useState<Invoice[]>([]);
  const [creatingInvoices, setCreatingInvoices] = useState(false);
  const [markingApproved, setMarkingApproved] = useState(false);

  // Communication state
  const [comments, setComments] = useState<BuildComment[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [approvalDesc, setApprovalDesc] = useState("");
  const [approvalImages, setApprovalImages] = useState<string[]>([]);
  const [newApprovalImage, setNewApprovalImage] = useState("");
  const [newComment, setNewComment] = useState("");
  const [commentImage, setCommentImage] = useState("");

  // Load comments & approvals for this project
  useEffect(() => {
    if (!project.id) return;
    Promise.all([
      axiom.from("build_comments").select("*").eq("custom_work_id", project.id).order("created_at"),
      axiom.from("approval_requests").select("*").eq("custom_work_id", project.id).order("created_at", { ascending: false }),
    ]).then(([c, a]) => {
      if (c.data) setComments(c.data);
      if (a.data) setApprovals(a.data);
    });
  }, [project.id]);

  const portalClientUrl = `${AXIOM_URL}/axiom/portal/${project.portal_token}`;

  async function sendApprovalRequest() {
    if (!approvalDesc.trim()) return;
    await axiom.from("approval_requests").insert({
      custom_work_id: project.id,
      description: approvalDesc.trim(),
      images: approvalImages,
      status: "pending",
    });
    setApprovalDesc("");
    setApprovalImages([]);
    setNewApprovalImage("");
    const { data } = await axiom.from("approval_requests").select("*").eq("custom_work_id", project.id).order("created_at", { ascending: false });
    if (data) setApprovals(data);
    notifyPortal({
      event: "approval_sent",
      project_name: project.project_name,
      from_name: "Relic",
      portal_url: portalClientUrl,
      message: approvalDesc.trim(),
      to_client: true,
      client_email: project.client_email,
      client_name: project.client_name,
    });
  }

  async function sendComment() {
    if (!newComment.trim() && !commentImage) return;
    await axiom.from("build_comments").insert({
      custom_work_id: project.id,
      author: "Relic",
      body: newComment.trim() || " ",
      is_change_request: false,
      image_url: commentImage || null,
    });
    setNewComment("");
    setCommentImage("");
    const { data } = await axiom.from("build_comments").select("*").eq("custom_work_id", project.id).order("created_at");
    if (data) setComments(data);
    notifyPortal({
      event: "comment_sent",
      project_name: project.project_name,
      from_name: "Relic",
      portal_url: portalClientUrl,
      message: newComment.trim() || undefined,
      to_client: true,
      client_email: project.client_email,
      client_name: project.client_name,
    });
  }

  // Resolve full customer name from customers table
  useEffect(() => {
    if (project.customer_id) {
      axiom.from("customers").select("name,email,phone").eq("id", project.customer_id).single().then(({ data, error }) => {
        if (data) {
          setCustomerName(data.name);
          // Backfill contact fields if they're empty on the project
          if (!clientEmail && data.email) setClientEmail(data.email);
          if (!clientPhone && data.phone) setClientPhone(data.phone);
        }
        if (error) console.error("Customer lookup failed:", error.message);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.customer_id]);

  // Load receipts linked to this project
  useEffect(() => {
    axiom.from("receipts").select("*").eq("project_id", project.id).order("receipt_date", { ascending: false }).then(({ data }) => {
      if (data) setLinkedReceipts(data);
    });
  }, [project.id]);

  // Load deposit/final invoices for this project
  useEffect(() => {
    axiom.from("invoices").select("*").eq("custom_work_id", project.id).in("invoice_type", ["deposit", "final", "standard", "full"]).order("created_at").then(({ data }) => {
      if (data) setProjectInvoices(data as Invoice[]);
    });
  }, [project.id]);

  const receiptTotal = linkedReceipts.reduce((s, r) => s + (r.total || 0), 0);
  const materialTotal = materials.reduce((s, m) => s + (m.cost || 0), 0);
  const laborTotal = labor.reduce((s, l) => s + (l.cost || 0), 0);
  const actualCost = materialTotal + laborTotal + receiptTotal;
  const margin = quoted > 0 ? ((quoted - actualCost) / quoted) * 100 : 0;

  function markDirty() { setDirty(true); setSaved(false); setRev((r) => r + 1); }

  // ── Add material ──
  // Simple per-Relic cost ledger. No inventory stock sync — materials are
  // tracked here only so we have a list we can bundle into a change order.
  async function addMaterial() {
    if (!niDesc.trim()) return;
    const newMaterial: Material = {
      description: niDesc.trim(),
      vendor: niVendor.trim(),
      cost: niCost,
    };
    const updated = [...materials, newMaterial];
    setMaterials(updated);
    onUpdate({ materials: updated });

    await logActivity({
      action: "updated",
      entity: "project",
      entity_id: project.id,
      label: `Added material: ${niDesc.trim()} (${money(niCost)}) to ${project.project_name}`,
      user_name: userEmail,
    });

    setNiDesc("");
    setNiVendor("");
    setNiCost(0);
    setShowNonInvForm(false);
    markDirty();
  }

  function removeMaterial(i: number) {
    setMaterials(materials.filter((_, idx) => idx !== i));
    markDirty();
  }

  function updateMaterial(i: number, field: keyof Material, value: string | number) {
    const updated = [...materials];
    (updated[i] as unknown as Record<string, string | number>)[field] = value;
    setMaterials(updated); markDirty();
  }

  // Net hours between two "HH:MM" clock times, overnight-aware (clock-out
  // earlier than clock-in rolls to the next day). Null unless both are valid.
  function hoursBetween(cin?: string, cout?: string): number | null {
    if (!cin || !cout) return null;
    const [h1, m1] = cin.split(":").map(Number);
    const [h2, m2] = cout.split(":").map(Number);
    if ([h1, m1, h2, m2].some((n) => Number.isNaN(n))) return null;
    let mins = (h2 * 60 + m2) - (h1 * 60 + m1);
    if (mins < 0) mins += 24 * 60;
    return Math.round((mins / 60) * 100) / 100;
  }

  function addLabor() { setLabor([...labor, { date: new Date().toISOString().split("T")[0], description: "", clock_in: "", clock_out: "", hours: 0, rate: 60, cost: 0 }]); markDirty(); }
  function updateLabor(i: number, field: keyof LaborEntry, value: string | number) {
    const updated = [...labor];
    const prev = labor[i];
    // First hand-edit of a timeclock-sourced entry: leave an audit note of what
    // it was originally clocked at, so an adjusted entry is never mistaken for
    // the raw clocked time.
    const tracked = field === "clock_in" || field === "clock_out" || field === "hours" || field === "rate";
    if (tracked && prev.source === "timeclock" && !updated[i].edited) {
      const clockPart = (prev.clock_in || prev.clock_out) ? `clocked ${prev.clock_in || "—"}–${prev.clock_out || "—"}` : "";
      const hoursPart = prev.hours ? `${prev.hours}h` : "";
      const orig = [clockPart, hoursPart].filter(Boolean).join(", ");
      const stamp = new Date().toISOString().split("T")[0];
      const note = orig ? `Edited ${stamp} — originally ${orig}` : `Edited ${stamp}`;
      updated[i] = { ...updated[i], edited: true, notes: updated[i].notes ? `${updated[i].notes}; ${note}` : note };
    }
    (updated[i] as unknown as Record<string, string | number | boolean>)[field] = value;
    // Clock in/out drive hours when both are present; otherwise hours stays
    // manual. Rate/hours edits just recompute cost.
    if (field === "clock_in" || field === "clock_out") {
      const gross = hoursBetween(updated[i].clock_in, updated[i].clock_out);
      if (gross !== null) {
        // Preserve any break already deducted (tagged on the description) so
        // re-editing a clock time doesn't silently restore break hours.
        const m = (updated[i].description || "").match(/\[break:\s*-([\d.]+)h/);
        const brk = m ? parseFloat(m[1]) || 0 : 0;
        const net = Math.max(0, Math.round((gross - brk) * 100) / 100);
        updated[i].hours = net;
        updated[i].cost = Math.round(net * Number(updated[i].rate || 0) * 100) / 100;
      }
    } else if (field === "hours" || field === "rate") {
      updated[i].cost = Number(updated[i].hours) * Number(updated[i].rate);
    }
    setLabor(updated); markDirty();
  }
  function removeLabor(i: number) { setLabor(labor.filter((_, idx) => idx !== i)); markDirty(); }

  function applyBreakToLabor(i: number) {
    const deduct = Math.max(0, parseFloat(breakRowHours) || 0);
    if (deduct <= 0) { setBreakRowIdx(null); return; }
    const updated = [...labor];
    const current = updated[i];
    const newHours = Math.max(0, Math.round((Number(current.hours || 0) - deduct) * 100) / 100);
    const rate = Number(current.rate || 0);
    const reasonStr = breakRowReason.trim() ? ` (${breakRowReason.trim()})` : "";
    const breakTag = ` [break: -${deduct}h${reasonStr}]`;
    const existingDesc = (current.description || "").replace(/\s*\[break:[^\]]*\]/g, "");
    updated[i] = {
      ...current,
      hours: newHours,
      cost: Math.round(newHours * rate * 100) / 100,
      description: `${existingDesc}${breakTag}`,
    };
    setLabor(updated);
    setBreakRowIdx(null);
    setBreakRowHours("");
    setBreakRowReason("");
    markDirty();
  }

  async function loadProjectInvoices() {
    const { data } = await axiom.from("invoices").select("*").eq("custom_work_id", project.id).in("invoice_type", ["deposit", "final", "standard", "full"]).order("created_at");
    if (data) setProjectInvoices(data as Invoice[]);
  }

  async function createProposalInvoices() {
    setCreatingInvoices(true);
    const y = new Date().getFullYear();
    const savedCost = project.proposal_cost_section;
    const totalAmt = project.quoted_amount || 0;
    // Deposit = amount due up front; default is the full total (100%). A
    // smaller saved deposit leaves a balance on the same invoice.
    const rawDeposit = savedCost?.deposit_amount || 0;
    const depositAmt = rawDeposit > 0 ? Math.min(rawDeposit, totalAmt) : totalAmt;
    const balanceAmt = Math.round((totalAmt - depositAmt) * 100) / 100;
    const now = new Date().toISOString().split("T")[0];
    const n1 = Math.floor(1000 + Math.random() * 9000);
    // One invoice for the full total; the deposit is collected as a payment
    // against it and the balance stays on the same invoice.
    await axiom.from("invoices").insert([
      {
        invoice_number: `INV-${y}-${n1}`,
        custom_work_id: project.id,
        entity: project.entity || "wallflower_relic",
        client_name: clientName,
        client_email: clientEmail,
        client_phone: clientPhone,
        description: project.project_name,
        subtotal: totalAmt,
        ...(balanceAmt > 0 ? { deposit_amount: depositAmt } : {}),
        issued_date: now,
        tax_rate: 0, delivery_fee: 0, discount: 0, reminders_sent: 0, payments: [], status: "unpaid",
        invoice_type: "standard",
      },
    ]);
    await loadProjectInvoices();
    setCreatingInvoices(false);
  }

  async function manualMarkApproved() {
    setMarkingApproved(true);
    onUpdate({ proposal_status: "approved", proposal_approved_at: new Date().toISOString() });
    const hasDeposit = projectInvoices.some((inv) => inv.invoice_type === "deposit");
    if (!hasDeposit) await createProposalInvoices();
    setMarkingApproved(false);
  }

  function handleCustomerSelect(r: ClientSearchResult | null) {
    if (!r) {
      setCustomerId("");
      setCustomerName("");
    } else if (r.type === "company") {
      setCustomerId("");
      setCustomerName(r.name);
      setClientName(r.name);
      setClientPhone(formatPhone(r.phone || ""));
      setCompanyId(r.id);
      setCompanyName(r.name);
    } else {
      setCustomerId(r.id);
      setCustomerName(r.name);
      setClientName(r.name);
      setClientEmail(r.email || "");
      setClientPhone(formatPhone(r.phone || ""));
    }
    markDirty();
  }

  function addReceiptToLabor(r: { id: string; vendor?: string; receipt_date?: string; total?: number }) {
    const entry = { date: r.receipt_date || new Date().toISOString().split("T")[0], description: r.vendor || "Receipt", hours: 0, rate: 0, cost: r.total || 0 };
    setLabor((prev) => { const updated = [...prev, entry]; onUpdate({ labor_log: updated }); return updated; });
    markDirty();
  }

  function save() {
    onUpdate({
      project_name: projectName.trim() || project.project_name,
      customer_id: customerId || undefined,
      company_id: companyId || undefined,
      company_name: companyName || undefined,
      client_name: clientName,
      client_email: clientEmail,
      client_phone: clientPhone,
      budget_range: budgetRange,
      project_description: description,
      quoted_amount: quoted,
      unit_count: unitCount,
      actual_cost: actualCost,
      materials,
      labor_log: labor,
      folder_url: folderUrl || undefined,
      internal_notes: notes,
      start_date: startDate || undefined,
      due_date: dueDate || undefined,
      portal_stage: portalStage as CustomWork["portal_stage"],
    });
    setDirty(false);
    setSaved(true);
  }

  // Autosave the project ~900ms after the last edit (rev bumps per change).
  useAutosave(dirty, rev, save);

  const portalUrl = project.portal_token
    ? `${AXIOM_URL}/axiom/portal/${project.portal_token}`
    : "";

  // Payment status for the header. RELIC reflects the linked Axiom invoice
  // (online Stripe payment flips it to paid on its own). Wallflower reflects
  // the Nexus payment flag (paid in Nexus) and only shows once paid.
  const isRelic = project.entity === "relic";
  const payInvoice = isRelic ? (projectInvoices.find((i) => ["standard", "deposit", "full"].includes(i.invoice_type || "")) || projectInvoices[0]) : undefined;
  const nexusPaid = !isRelic && (!!project.nexus_paid_milestone || !!project.nexus_paid_at);
  const showPay = isRelic ? !!payInvoice : nexusPaid;
  // RELIC: status derived from payments vs the full total; a deposit payment
  // reads as "partial" with a balance still on the same invoice.
  const payStatus = payInvoice ? deriveStatus(payInvoice) : undefined;
  const payHasBalance = isRelic && payStatus === "partial";
  const payIsPaid = isRelic ? payStatus === "paid" : nexusPaid;
  const payAmt = isRelic && payInvoice ? amountDueNow(payInvoice) : 0;
  const nexusIsDeposit = !isRelic && (project.nexus_paid_milestone || "").toLowerCase() === "deposit";
  const payLabel = isRelic
    ? (payIsPaid ? "Paid in full" : payHasBalance ? "Balance due" : "Amount due")
    : (nexusIsDeposit ? (nexusPaid ? "Deposit paid" : "Deposit due") : (nexusPaid ? "Paid" : "Unpaid"));
  const paySub = isRelic ? payInvoice?.invoice_number : "via Nexus";

  // ── RELIC skin: title block stage, Design pictures, openers ──
  const stageWord: Record<CustomWork["status"], string> = {
    new: "Lead", in_review: "Lead", quoted: "Quoting", accepted: "Approved", in_progress: "In build", complete: "Complete",
  };
  const dueShown = dueDate || project.due_date;
  const dueText = dueShown && project.status !== "complete"
    ? new Date(dueShown + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : null;
  const pastDue = !!dueShown && project.status !== "complete" && dueShown < new Date().toISOString().slice(0, 10);
  const titleStage = `${stageWord[project.status] || relicStageLabel(project.status)}${dueText ? `, ${pastDue ? "was due" : "due"} ${dueText}` : ""}`;
  const mainEstimate = primaryEstimate(records.estimates);
  const pictures = designPictures({
    finalDrawing: mainEstimate?.proposal_final_drawing_url,
    buildImages,
    estimateImages,
    inspiration: project.inspiration_images || [],
  });
  async function addPicture(file: { url: string; name: string; type: string; size: number }) {
    const { data, error } = await axiom.from("build_files").insert({
      custom_work_id: project.id,
      file_url: file.url,
      file_name: file.name,
      file_type: file.type || "image/jpeg",
      label: "Picture",
      uploaded_by: userEmail,
    }).select().single();
    if (error) { alert(`Could not add picture: ${error.message}`); return; }
    if (data) setBuildFiles((prev) => [data as BuildFileRow, ...prev]);
    // First picture added? Auto-set it as the hero so the project always has
    // one; the user can swap later with the star buttons.
    if (!project.image_url) setHero(file.url);
  }

  async function setHero(url: string) {
    const { error } = await axiom.from("custom_work").update({ image_url: url }).eq("id", project.id);
    if (error) { alert(`Could not set hero picture: ${error.message}`); return; }
    onUpdate({ image_url: url } as Partial<CustomWork>);
  }
  function openEstimateTab() {
    setTab("estimate");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const openers: RelicOpeners = {
    estimate: (id) => router.push(`/axiom/estimator?id=${id}`),
    invoice: (id) => router.push(`/axiom/invoices?id=${id}`),
    purchaseOrder: (id) => router.push(`/axiom/purchase-orders?id=${id}`),
    time: () => router.push(`/axiom/crew?tab=time&project=${project.id}`),
    expense: () => router.push(`/axiom/expenses?project=${project.id}`),
    part: () => {
      setTab("design");
      setTimeout(() => document.getElementById("project-parts")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    },
  };
  const allRows = skin ? relicRows(records, openers) : [];
  const rowsOf = (...kinds: string[]) => allRows.filter((r) => kinds.includes(r.record));

  return (
    <div className="space-y-8">
      {skin && (
        <div>
          <RelicTitleBlock
            number={project.relic_number}
            stage={titleStage}
            name={projectName || project.project_name}
            description={description}
            client={project.company_name || clientName || project.client_name}
            clientNote={project.company_name ? (clientName || project.client_name) : null}
          />
          <RelicTabs tab={tab} onTab={setTab} addOpen={addOpen} onToggleAdd={() => setAddOpen((v) => !v)} />
        </div>
      )}

      {skin && pane("overview", <>
        <DimensionTimeline
          stages={timelineStages(project, records)}
          due={project.due_date || dueDate || null}
          complete={project.status === "complete"}
        />
        <div className="grid gap-6 lg:grid-cols-2">
          <DesignPanel
            pictures={pictures}
            onAddPicture={addPicture}
            onOpenDesign={() => setTab("design")}
            heroUrl={project.image_url || null}
            onSetHero={setHero}
          />
          <CostPanel
            estimated={estimateCosts(primaryEstimate(records.estimates))}
            actual={{ materials: materialTotal + receiptTotal, labor: laborTotal }}
            quoted={quoted}
            payment={showPay ? { label: payLabel, tone: payIsPaid ? "done" : payHasBalance ? "sent" : "needs" } : null}
            onAskClaude={() => openEstimateTab()}
            onEnterLines={() => openEstimateTab()}
          />
        </div>
        <InThisRelic rows={relicRows(records, openers)} loading={records.loading} />
        {masterHeader}
      </>)}

      {/* Lifecycle spine: Estimate → Deposit → Build → Final → Complete. One
          read of every artifact tied to this Relic — click any chip to open it. */}
      {isRelic && !skin && (
        <RelicTimeline
          relic={project}
          onOpenEstimate={(id) => router.push(`/axiom/estimator?id=${id}`)}
          onOpenInvoice={(id) => router.push(`/axiom/invoices?id=${id}`)}
          onOpenPurchaseOrder={(id) => router.push(`/axiom/purchase-orders?id=${id}`)}
          onOpenTimeEntry={() => router.push(`/axiom/crew?tab=time&project=${project.id}`)}
          onOpenExpense={() => router.push(`/axiom/expenses?project=${project.id}`)}
          onOpenPart={() => {
            if (typeof window !== "undefined") {
              const el = document.getElementById("project-parts");
              if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
            }
          }}
        />
      )}

      {/* Quick add: everything created here lands pre-linked to this Relic
          via custom_work_id, so the Lifecycle spine fills itself without a
          hunt. Estimate opens the drawer in-page; the rest mint a bare record
          and open its detail. */}
      {isRelic && (!skin || addOpen) && (
        <div className="bg-card border border-border p-3 flex items-center gap-2 flex-wrap">
          <span className="text-[10px] uppercase tracking-[0.18em] text-muted mr-2">Add to Relic</span>
          <Button size="sm" variant="outline" onClick={() => { if (skin) { setAddOpen(false); openEstimateTab(); } else setEstimateDrawerOpen(true); }}>
            <Plus size={12} className="mr-1" /> Estimate
          </Button>
          <Button size="sm" variant="outline" onClick={async () => {
            const { data } = await axiom.from("invoices").insert({
              entity: project.entity,
              invoice_number: `INV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
              client_name: project.client_name,
              client_email: project.client_email,
              client_phone: project.client_phone,
              description: project.project_name,
              custom_work_id: project.id,
              subtotal: 0, delivery_fee: 0, discount: 0, tax_rate: 8.75,
              line_items: [], payments: [],
              status: "unpaid",
            }).select().single();
            if (data) {
              await logActivity({ action: "created", entity: "invoice", entity_id: data.id, label: `Created invoice ${data.invoice_number} on Relic ${project.relic_number || project.project_name}`, user_name: userEmail });
              router.push(`/axiom/invoices?id=${data.id}`);
            }
          }}>
            <Plus size={12} className="mr-1" /> Invoice
          </Button>
          <Button size="sm" variant="outline" onClick={async () => {
            const { data } = await axiom.from("purchase_orders").insert({
              entity: project.entity,
              po_number: "PO-TEMP",
              vendor_name: "",
              quantity: 0,
              unit_price: 0,
              line_items: [],
              custom_work_id: project.id,
              status: "pending",
            }).select().single();
            if (data) {
              const poNum = `PO-${new Date().getFullYear()}-${String(data.id).slice(0, 4).toUpperCase()}`;
              await axiom.from("purchase_orders").update({ po_number: poNum }).eq("id", data.id);
              await logActivity({ action: "created", entity: "purchase_order", entity_id: data.id, label: `Created PO on Relic ${project.relic_number || project.project_name}`, user_name: userEmail });
              router.push(`/axiom/purchase-orders?id=${data.id}`);
            }
          }}>
            <Plus size={12} className="mr-1" /> Purchase Order
          </Button>
          <Button size="sm" variant="outline" onClick={async () => {
            const today = new Date().toISOString().split("T")[0];
            const { data } = await axiom.from("expenses").insert({
              entity: project.entity,
              date: today,
              description: "",
              amount: 0,
              custom_work_id: project.id,
            }).select().single();
            if (data) {
              await logActivity({ action: "created", entity: "expense", entity_id: data.id, label: `Created expense on Relic ${project.relic_number || project.project_name}`, user_name: userEmail });
              router.push(`/axiom/expenses?id=${data.id}`);
            }
          }}>
            <Plus size={12} className="mr-1" /> Expense
          </Button>
        </div>
      )}

      {pane("invoices", <>
      {/* Payment status. RELIC: from the Axiom invoice (updates itself when
          paid). Wallflower: shown once paid in Nexus. */}
      {showPay && (
        <div className={cn(
          "flex items-center gap-2 px-3 py-2 text-sm border",
          payIsPaid ? "border-green-500/40 bg-green-500/10 text-green-400" : "border-border bg-card text-muted"
        )}>
          {payIsPaid ? <CheckCircle size={15} /> : <Clock size={15} />}
          <span className="font-medium">{payLabel}</span>
          {payAmt > 0 && <span className="font-mono ml-1">{money(payAmt)}</span>}
          {paySub && <span className="text-xs opacity-70 ml-auto">{paySub}</span>}
        </div>
      )}
      </>)}

      {pane("estimate", <>
      {/* Relic identity + the estimate that lives inside this Relic. For a Lead
          with no estimate yet, this is the "start": build the estimate here and
          the Relic moves to Quoting. Once one exists, edit it in place. */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {skin ? (
            <p className="font-blueprint font-bold text-sm">{linkedEstimateId ? "Estimate" : "No estimate yet"}</p>
          ) : (<>
          {project.relic_number && <p className="text-[11px] font-heading tracking-[0.14em] text-accent">{project.relic_number}</p>}
          <p className="text-xs text-muted mt-0.5">{relicStageLabel(project.status)}{linkedEstimateId ? "" : " · no estimate yet"}</p>
          </>)}
        </div>
        {linkedEstimateId ? (
          skin ? null : (
          <Button size="sm" variant="outline" onClick={() => setEstimateDrawerOpen(true)}>
            <FileText size={14} className="mr-1.5" /> Edit estimate
          </Button>
          )
        ) : (
          <Button size="sm" onClick={buildEstimate} disabled={buildingEstimate}>
            <Plus size={14} className="mr-1.5" /> {buildingEstimate ? "Creating…" : "Build the estimate"}
          </Button>
        )}
      </div>

      {/* RELIC side: the full editor sits in the Estimate tab instead of a drawer */}
      {skin && linkedEstimateId && visited.has("estimate") && (
        <EstimateEditor
          estimateId={linkedEstimateId}
          onChange={() => { onUpdate({}); records.reload(); setEstimateTick((t) => t + 1); }}
          onDeleted={() => { setLinkedEstimateId(null); records.reload(); setEstimateTick((t) => t + 1); }}
        />
      )}

      {estimateDrawerOpen && linkedEstimateId && (
        <EstimateDrawer
          estimateId={linkedEstimateId}
          onClose={() => setEstimateDrawerOpen(false)}
          onChange={() => { onUpdate({}); setEstimateTick((t) => t + 1); }}
        />
      )}
      </>)}

      {pane("proposal", <ProposalTab project={project} linkedEstimateId={linkedEstimateId} onUpdate={onUpdate} onPreview={onGenerateProposal} estimateTick={estimateTick} />)}

      {pane("overview", <>
      {/* Project Details */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">Project Details</h3>
      </div>
      <div className="space-y-4">
      {/* Customer / Contact */}
      <div className="space-y-4">
        <CustomerSearch
          onSelect={handleCustomerSelect}
          initialName={customerName}
        />
        <ContactSelect
          companyId={companyId}
          selectedId={customerId}
          value={clientName}
          onChange={(v) => { setClientName(v); markDirty(); }}
          onSelect={(c) => {
            setCustomerId(c.id);
            setClientName(c.name);
            setClientEmail(c.email || "");
            setClientPhone(formatPhone(c.phone || ""));
            markDirty();
          }}
        />
      </div>

      {/* Project name — editable so typos / renames can be fixed without
          having to delete and recreate the project. Save button at the
          bottom of the detail commits it. */}
      <div>
        <Field
          label="Project Name"
          value={projectName}
          onChange={(v) => { setProjectName(v); markDirty(); }}
          required
        />
      </div>

      {/* Contact info */}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Contact Email" value={clientEmail} onChange={(v) => { setClientEmail(v); markDirty(); }} type="email" />
        <Field label="Contact Phone" value={clientPhone} onChange={(v) => { setClientPhone(formatPhone(v)); markDirty(); }} />
      </div>
      <div>
        <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Description</label>
        <textarea value={description} onChange={(e) => { setDescription(e.target.value); markDirty(); }} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent min-h-[80px] resize-y" />
      </div>

      {/* Planning dates + status + money.
          Est. Start / Est. Completion are the tentative planning dates
          (set at estimator time). Actual Start / Actual End below are
          what move the WR Hub status and notify Nexus 2.0. */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Field label="Est. Start" type="date" value={startDate} onChange={handleStartDateChange} highlight={startDateAuto} />
        <Field label="Est. Completion" type="date" value={dueDate} onChange={handleDueDateChange} />
        <div>
          <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Status</label>
          <select value={project.status} onChange={(e) => onUpdate({ status: e.target.value as CustomWork["status"] })} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent">
            {/* Legacy rows may carry an old stage; keep it selectable so the value shows. */}
            {!PROJECT_STATUS_OPTIONS.some((s) => s.key === project.status) && statusMeta(project.status) && (
              <option value={project.status}>{statusMeta(project.status)!.label}</option>
            )}
            {PROJECT_STATUS_OPTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Quoted Amount</label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted pointer-events-none">$</span>
            <CurrencyInput value={quoted} onChange={(v) => { setQuoted(v); markDirty(); }} className="w-full bg-card border border-border pl-7 pr-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent text-right" />
          </div>
        </div>
        <div>
          <label className="text-xs uppercase tracking-wider text-muted block mb-1.5"># of Units</label>
          <input
            type="number"
            min={1}
            value={unitCount}
            onChange={(e) => { setUnitCount(Math.max(1, parseInt(e.target.value) || 1)); markDirty(); }}
            className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent text-center"
          />
        </div>
      </div>

      {/* Actual production dates — filling Actual Start moves the WR Hub WO
          to In production and fires build.scheduled to Nexus (for nexus2
          requests); filling Actual End moves it to Complete and fires
          build.complete. Saves immediately via onUpdate so the WR Hub + any
          Nexus listener see the transition the moment a date is entered. */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Field
          label="Actual Start"
          type="date"
          value={project.actual_start || ""}
          onChange={(v) => onUpdate({ actual_start: v || undefined })}
        />
        <Field
          label="Actual End"
          type="date"
          value={project.actual_end || ""}
          onChange={(v) => onUpdate({ actual_end: v || undefined })}
        />
      </div>

      {/* File Folder */}
      <div>
        <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">File Folder</label>
        {folderUrl && !editingFolder ? (
          <div className="flex items-center gap-2 bg-card border border-border px-4 py-3">
            <FolderOpen size={16} className="text-blue-400 shrink-0" />
            <a
              href={folderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-blue-400 hover:text-blue-300 transition-colors truncate flex-1"
            >
              {(() => {
                try {
                  const u = new URL(folderUrl);
                  const parts = decodeURIComponent(u.pathname).split("/").filter(Boolean);
                  return parts.length > 0 ? parts[parts.length - 1] : u.hostname;
                } catch { return folderUrl; }
              })()}
            </a>
            <ExternalLink size={12} className="text-blue-400/60 shrink-0" />
            <button onClick={() => setEditingFolder(true)} className="text-muted hover:text-foreground ml-2 shrink-0" title="Edit link">
              <Pencil size={13} />
            </button>
            <button onClick={() => { setFolderUrl(""); markDirty(); }} className="text-muted hover:text-red-400 shrink-0" title="Remove link">
              <X size={14} />
            </button>
          </div>
        ) : (
          <div className="flex gap-2">
            <input
              value={folderUrl}
              onChange={(e) => { setFolderUrl(e.target.value); markDirty(); }}
              placeholder="Paste Dropbox (or any) folder link…"
              className="flex-1 bg-card border border-border px-4 py-3 text-sm text-foreground focus:outline-none focus:border-accent"
              autoFocus={editingFolder}
            />
            {editingFolder && (
              <button
                onClick={() => setEditingFolder(false)}
                className="px-4 py-3 bg-accent text-background text-sm font-medium hover:bg-accent/90 transition-colors shrink-0"
              >
                Done
              </button>
            )}
          </div>
        )}
      </div>
      </div>
      </div>
      </>)}

      {pane("orders", <>
      {/* Profit box */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 mb-4">Profit Analysis</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <span className="text-muted block text-xs">Quoted</span>
            <span className="font-mono">{money(quoted)}</span>
          </div>
          <div>
            <span className="text-muted block text-xs">Actual Cost</span>
            <span className="font-mono">{money(actualCost)}</span>
          </div>
          <div>
            <span className="text-muted block text-xs">Profit</span>
            <span className="font-mono text-green-500">{money(quoted - actualCost)}</span>
          </div>
          <div>
            <span className="text-muted block text-xs">Margin</span>
            <span className="font-mono" style={{ color: margin >= 40 ? "#22c55e" : margin >= 20 ? "#f59e0b" : "#ef4444" }}>
              {quoted > 0 ? `${margin.toFixed(1)}%` : "—"}
            </span>
          </div>
          {unitCount > 1 && (
            <div>
              <span className="text-muted block text-xs">Cost / Unit ({unitCount} units)</span>
              <span className="font-mono">{money(actualCost / unitCount)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Receipts */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">Receipts</h3>
        </div>
        {linkedReceipts.length === 0 ? (
          <p className="text-muted text-sm">No receipts linked to this project</p>
        ) : (
          <div className="space-y-2">
            {linkedReceipts.map((r) => (
              <div key={r.id} className="border border-border rounded overflow-hidden">
                <button
                  onClick={() => setReceiptsExpanded((p) => ({ ...p, [r.id]: !p[r.id] }))}
                  className="w-full flex items-center justify-between bg-card px-3 py-2 hover:bg-card/80 transition-colors"
                >
                  <div className="flex items-center gap-3 text-sm">
                    <span className="font-medium text-foreground">{r.vendor || "Receipt"}</span>
                    {r.receipt_date && <span className="text-muted text-xs">{formatDate(r.receipt_date)}</span>}
                    <span className="text-muted text-xs">{r.line_items?.length || 0} items</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-mono text-foreground">{money(r.total || 0)}</span>
                    <button
                      onClick={(e) => { e.stopPropagation(); addReceiptToLabor(r); }}
                      className="text-[10px] px-2 py-0.5 border border-border hover:border-accent hover:text-accent text-muted transition-colors"
                      title="Add to Labor"
                    >+ Labor</button>
                    <span className="text-muted text-xs">{receiptsExpanded[r.id] ? "▲" : "▼"}</span>
                  </div>
                </button>
                {receiptsExpanded[r.id] && (
                  <div className="divide-y divide-border border-t border-border">
                    {(r.line_items || []).map((li, i) => (
                      <div key={i} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                        <span className="flex-1 text-foreground truncate">{li.description}</span>
                        <button onClick={() => setPoItem({ description: li.description, qty: li.qty, unit_price: li.unit_price, vendor_name: r.vendor })} className="text-muted hover:text-accent shrink-0" title="Add to P.O."><ShoppingCart size={12} /></button>
                        <span className="font-mono text-muted shrink-0">{money(li.total)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <p className="text-right text-sm font-mono text-muted">Total: {money(receiptTotal)}</p>
          </div>
        )}
      </div>

      {/* Materials — per-Relic vendor/cost ledger. Feeds change orders; no
          inventory stock sync anymore (that machinery lived in the removed
          "Allocate from Inventory" flow). */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">Materials</h3>
          <button onClick={() => setShowNonInvForm(true)} className="text-accent text-xs flex items-center gap-1"><Plus size={12} /> Add Material</button>
        </div>

        {materials.length === 0 ? (
          <p className="text-muted text-sm">No materials yet.</p>
        ) : (
          <div className="space-y-2">
            {materials.map((m, i) => (
              <div key={i} className="flex items-center gap-2 px-3 py-2 border bg-card border-border text-sm">
                <input value={m.description || ""} onChange={(e) => updateMaterial(i, "description", e.target.value)} placeholder="Description" className="flex-1 bg-background border border-border px-2 py-1 text-xs text-foreground focus:outline-none focus:border-accent" />
                <input value={m.vendor} onChange={(e) => updateMaterial(i, "vendor", e.target.value)} placeholder="Vendor" className="w-28 bg-background border border-border px-2 py-1 text-xs text-foreground focus:outline-none focus:border-accent" />
                <CurrencyInput value={m.cost || 0} onChange={(v) => updateMaterial(i, "cost", v)} className="w-24 bg-background border border-border px-2 py-1 text-xs text-foreground focus:outline-none focus:border-accent text-right" />
                <button onClick={() => removeMaterial(i)} className="text-muted hover:text-red-500 shrink-0" title="Remove"><Trash2 size={14} /></button>
              </div>
            ))}
            <p className="text-right text-sm font-mono text-muted">Total: {money(materialTotal)}</p>
          </div>
        )}

        {/* Inline add form */}
        {showNonInvForm && (
          <div className="mt-3 p-3 border border-border bg-card space-y-2">
            <input value={niDesc} onChange={(e) => setNiDesc(e.target.value)} placeholder="Description — e.g. Satin Black spray paint" className="w-full bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent" autoFocus />
            <div className="grid grid-cols-2 gap-2">
              <input value={niVendor} onChange={(e) => setNiVendor(e.target.value)} placeholder="Vendor" className="bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent" />
              <CurrencyInput value={niCost} onChange={setNiCost} placeholder="Cost" className="bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent text-right" />
            </div>
            <div className="flex gap-2">
              <button onClick={() => { setShowNonInvForm(false); setNiDesc(""); setNiVendor(""); setNiCost(0); }} className="px-3 py-2 border border-border text-xs text-muted hover:text-foreground">Cancel</button>
              <button onClick={addMaterial} disabled={!niDesc.trim()} className="flex-1 px-3 py-2 bg-accent text-background text-xs font-medium disabled:opacity-50">Add</button>
            </div>
          </div>
        )}
      </div>
      </>)}

      {pane("time", <>
      {/* Labor */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">Labor Log</h3>
          <button onClick={addLabor} className="text-accent text-xs flex items-center gap-1"><Plus size={12} /> Add</button>
        </div>
        {labor.length === 0 ? (
          <p className="text-muted text-sm">No labor logged</p>
        ) : (
          <div className="space-y-2">
            {labor.map((l, i) => (
              <div key={i} className="space-y-1">
                <div className="flex gap-2 items-center">
                  <DateField
                    value={l.date}
                    onChange={(v) => updateLabor(i, "date", v)}
                    className="w-36 shrink-0"
                  />
                  <input type="text" value={l.description || ""} onChange={(e) => updateLabor(i, "description", e.target.value)} placeholder="Description…" className="flex-1 bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent min-w-0" />
                  <input type="time" value={l.clock_in || ""} onChange={(e) => updateLabor(i, "clock_in", e.target.value)} title="Clock in" aria-label="Clock in" className="w-[108px] bg-card border border-border px-2 py-2 text-sm text-foreground focus:outline-none focus:border-accent shrink-0" />
                  <span className="text-muted text-xs shrink-0">→</span>
                  <input type="time" value={l.clock_out || ""} onChange={(e) => updateLabor(i, "clock_out", e.target.value)} title="Clock out" aria-label="Clock out" className="w-[108px] bg-card border border-border px-2 py-2 text-sm text-foreground focus:outline-none focus:border-accent shrink-0" />
                  <input type="number" value={l.hours || ""} onChange={(e) => updateLabor(i, "hours", Number(e.target.value))} placeholder="Hrs" title={l.clock_in && l.clock_out ? "Auto-calculated from clock in/out — edit to override" : "Net hours"} className="w-16 bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent text-right shrink-0" />
                  <input type="number" value={l.rate || ""} onChange={(e) => updateLabor(i, "rate", Number(e.target.value))} placeholder="Rate" className="w-20 bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent text-right shrink-0" />
                  <span className="text-sm font-mono text-right w-20 shrink-0">{money(l.cost || 0)}</span>
                  <button
                    onClick={() => {
                      if (breakRowIdx === i) { setBreakRowIdx(null); }
                      else { setBreakRowIdx(i); setBreakRowHours(""); setBreakRowReason(""); }
                    }}
                    className="text-muted hover:text-amber-400 shrink-0"
                    title="Apply break deduction"
                  >
                    <Coffee size={14} />
                  </button>
                  <button onClick={() => removeLabor(i)} className="text-muted hover:text-red-500 shrink-0"><Trash2 size={14} /></button>
                </div>
                {(l.notes || l.source === "timeclock") && (
                  <p className="text-[10px] text-muted pl-1 flex items-center gap-1.5 flex-wrap">
                    {l.source === "timeclock" && (
                      <span className="text-accent/70 inline-flex items-center gap-1"><Clock size={9} /> from timeclock</span>
                    )}
                    {l.edited && <span className="text-amber-400/90">✎ edited</span>}
                    {l.notes && <span>{l.notes}</span>}
                  </p>
                )}
                {breakRowIdx === i && (
                  <div className="flex gap-2 items-center pl-3 pr-16 py-2 bg-amber-950/20 border border-amber-800/30">
                    <Coffee size={12} className="text-amber-400 shrink-0" />
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={breakRowHours}
                      onChange={(e) => setBreakRowHours(e.target.value)}
                      placeholder="Hrs to deduct"
                      autoFocus
                      className="w-28 bg-background border border-border px-2 py-1.5 text-xs text-foreground text-right focus:outline-none focus:border-accent"
                    />
                    <input
                      value={breakRowReason}
                      onChange={(e) => setBreakRowReason(e.target.value)}
                      placeholder="Reason — e.g. lunch"
                      className="flex-1 bg-background border border-border px-2 py-1.5 text-xs text-foreground focus:outline-none focus:border-accent"
                      onKeyDown={(e) => { if (e.key === "Enter") applyBreakToLabor(i); }}
                    />
                    {parseFloat(breakRowHours) > 0 && (
                      <span className="text-[10px] text-amber-400 whitespace-nowrap">
                        {(Number(l.hours || 0)).toFixed(2)} → {Math.max(0, Number(l.hours || 0) - parseFloat(breakRowHours)).toFixed(2)}h
                      </span>
                    )}
                    <button
                      onClick={() => applyBreakToLabor(i)}
                      disabled={!parseFloat(breakRowHours)}
                      className="px-3 py-1.5 bg-amber-600 text-white text-xs font-medium disabled:opacity-40 shrink-0"
                    >
                      Apply
                    </button>
                    <button
                      onClick={() => { setBreakRowIdx(null); setBreakRowHours(""); setBreakRowReason(""); }}
                      className="px-2 py-1.5 text-xs text-muted hover:text-foreground shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            ))}
            <p className="text-right text-sm font-mono text-muted">Total: {money(laborTotal)}</p>
          </div>
        )}
      </div>
      </>)}

      {pane("overview", <>
      {/* Notes */}
      <div>
        <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Internal Notes</label>
        <textarea value={notes} onChange={(e) => { setNotes(e.target.value); markDirty(); }} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent min-h-[80px] resize-y" />
      </div>
      </>)}

      {pane("notes", <>
      {/* Per-Relic notes. Simple log, newest-first. Scoped to this Relic by
          custom_work_id — nothing global, nothing cross-entity. */}
      <RelicNotesPanel relicId={project.id} entity={project.entity || "relic"} />
      </>)}

      {pane("design", <>
      {/* Documents — PDFs, Word docs, drawings, anything that isn't an
          image. Lives separate from the Dropbox / File Folder link below
          so smaller one-off files (signed proposals, spec sheets,
          delivery confirmations, etc.) can be attached directly to the
          project without round-tripping through Dropbox. */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">
            Documents <span className="text-muted text-xs font-normal">({projectDocs.length})</span>
          </h3>
          <FileUpload onUploaded={attachDocument} label="Add Document" />
        </div>
        {projectDocs.length === 0 ? (
          <p className="text-muted text-xs italic">No documents attached. Upload PDFs, Word, Excel, or drawings (DWG/DXF) up to 25 MB each.</p>
        ) : (
          <div className="space-y-2">
            {projectDocs.map((doc) => {
              const ext = (doc.file_name || "").split(".").pop()?.toUpperCase() || "FILE";
              return (
                <div key={doc.id} className="flex items-center gap-3 bg-card border border-border px-3 py-2 group">
                  <span className="text-[10px] font-bold text-accent border border-accent/40 px-1.5 py-0.5 shrink-0 tracking-wider">{ext.slice(0, 4)}</span>
                  <div className="min-w-0 flex-1">
                    <a
                      href={doc.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-foreground hover:text-accent truncate block"
                    >
                      {doc.file_name || "Document"}
                    </a>
                    <p className="text-[10px] text-muted">
                      {new Date(doc.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                      {doc.uploaded_by && ` · ${doc.uploaded_by.split("@")[0]}`}
                    </p>
                  </div>
                  <button
                    onClick={() => deleteDocument(doc.id, doc.file_name || "this document")}
                    className="text-muted hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                    title="Delete document"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      </>)}

      {pane("estimate", <>
      {/* Linked estimate — collapsible materials / labor / images for context */}
      <EstimatePanel projectId={project.id} reloadKey={estimateTick} />

      <ChangeOrdersPanel projectId={project.id} />
      </>)}

      {pane("design", <>
      <div id="project-parts" className="bg-card border border-border p-4 scroll-mt-16">
        <ProjectPartsSection customWorkId={project.id} userEmail={userEmail} />
      </div>
      </>)}

      {pane("invoices", <>
      {/* Proposal & Invoices */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 mb-4">Proposal &amp; Invoices</h3>

        {/* Proposal status row */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted">Proposal:</span>
            <span className={cn(
              "text-xs px-2 py-0.5 font-medium",
              project.proposal_status === "approved" ? "bg-green-500/20 text-green-400" :
              project.proposal_status === "declined" ? "bg-amber-500/20 text-amber-500" :
              project.proposal_status === "sent" ? "bg-accent/20 text-accent" :
              "bg-border text-muted"
            )}>
              {project.proposal_status === "approved" ? "Approved" :
               project.proposal_status === "declined" ? "Changes Requested" :
               project.proposal_status === "sent" ? "Sent" : "Draft"}
            </span>
            {project.proposal_approved_at && (
              <span className="text-xs text-muted">{formatDate(project.proposal_approved_at)}</span>
            )}
          </div>
          {project.proposal_status === "sent" && (
            <button
              onClick={manualMarkApproved}
              disabled={markingApproved}
              className="text-xs px-3 py-1.5 bg-green-500/10 text-green-400 border border-green-500/30 hover:bg-green-500/20 transition-colors disabled:opacity-50"
            >
              {markingApproved ? "Marking…" : "✓ Mark Approved"}
            </button>
          )}
        </div>

        {/* Invoice rows */}
        {projectInvoices.length > 0 ? (
          <div className="space-y-2 mb-3">
            {projectInvoices.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between border border-border px-3 py-2.5 text-sm">
                <div>
                  <span className="font-medium text-foreground">
                    {inv.invoice_type === "deposit" ? "Deposit Invoice" : inv.invoice_type === "final" ? "Balance Invoice" : "Invoice"}
                  </span>
                  <span className="text-muted ml-2 text-xs">{inv.invoice_number}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm">{money(inv.subtotal)}</span>
                  <span className={cn(
                    "text-xs px-2 py-0.5 capitalize",
                    inv.status === "paid" ? "bg-green-500/20 text-green-400" :
                    inv.status === "partial" ? "bg-yellow-500/20 text-yellow-400" :
                    "bg-border text-muted"
                  )}>
                    {inv.status}
                  </span>
                  <a href="/axiom/invoices" className="text-xs text-accent hover:underline">View</a>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted mb-3">No deposit or final invoices yet.</p>
        )}

        {/* Create invoices button */}
        {projectInvoices.length === 0 && (
          <button
            onClick={createProposalInvoices}
            disabled={creatingInvoices}
            className="text-xs px-3 py-1.5 border border-border hover:border-accent hover:text-accent text-muted transition-colors disabled:opacity-50 flex items-center gap-1"
          >
            <Plus size={11} /> {creatingInvoices ? "Creating…" : "Create Deposit & Final Invoices"}
          </button>
        )}
      </div>


      {/* Portal */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">Client Portal</h3>
          <button onClick={onTogglePortal} className={cn("text-xs px-3 py-1 border rounded", project.portal_enabled ? "border-green-500 text-green-500" : "border-border text-muted")}>
            {project.portal_enabled ? "Enabled" : "Disabled"}
          </button>
        </div>
        {project.portal_enabled && (
          <>
            <div className="flex items-center gap-2 mb-3">
              <input value={portalUrl} readOnly className="flex-1 bg-background border border-border px-3 py-2 text-xs text-muted font-mono case-text" />
              <button onClick={() => navigator.clipboard.writeText(portalUrl)} className="text-muted hover:text-accent"><Copy size={14} /></button>
              <a href={portalUrl} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-accent"><ExternalLink size={14} /></a>
            </div>
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Portal Stage</label>
              <div className="flex w-full border border-border overflow-hidden">
                {PORTAL_STAGES.map((s) => (
                  <button
                    key={s.key}
                    onClick={() => { setPortalStage(s.key as CustomWork["portal_stage"]); markDirty(); }}
                    className={cn(
                      "flex-1 text-xs py-2 px-1 text-center transition-colors border-r border-border last:border-r-0",
                      portalStage === s.key
                        ? "bg-accent text-white font-semibold"
                        : "bg-background text-muted hover:text-foreground hover:bg-card"
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Send Approval Request */}
            <div className="border-t border-border pt-4">
              <h4 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 mb-3">Send Approval Request</h4>
              <div className="space-y-2">
                <input
                  value={approvalDesc}
                  onChange={(e) => setApprovalDesc(e.target.value)}
                  placeholder="Describe what needs approval…"
                  className="w-full bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
                />
                <div className="flex flex-wrap gap-2">
                  {approvalImages.map((url, i) => (
                    <div key={i} className="relative">
                      <img src={url} alt="" className="h-16 w-16 object-cover border border-border" />
                      <button onClick={() => setApprovalImages((prev) => prev.filter((_, j) => j !== i))} className="absolute -top-1.5 -right-1.5 bg-red-500 text-white rounded-full p-0.5"><X size={10} /></button>
                    </div>
                  ))}
                  <ImageUpload
                    label="Add image"
                    onUploaded={(url) => { setApprovalImages((prev) => [...prev, url]); setNewApprovalImage(url); }}
                    preview={newApprovalImage && !approvalImages.includes(newApprovalImage) ? newApprovalImage : undefined}
                    onRemove={() => setNewApprovalImage("")}
                  />
                </div>
                <Button size="sm" onClick={sendApprovalRequest} disabled={!approvalDesc.trim()}>
                  <Send size={12} className="mr-1" /> Send to Client
                </Button>
              </div>
            </div>

            {/* Approvals list */}
            {approvals.length > 0 && (
              <div className="border-t border-border pt-4 space-y-2">
                <h4 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 mb-2">Approval Requests</h4>
                {approvals.map((a) => (
                  <div key={a.id} className="bg-background border border-border p-3 text-xs space-y-1">
                    <div className="flex justify-between items-start gap-2">
                      <p className="text-foreground">{a.description}</p>
                      <span className={cn("px-2 py-0.5 shrink-0 font-medium", a.status === "approved" ? "bg-green-500/20 text-green-400" : a.status === "rejected" ? "bg-red-500/20 text-red-400" : "bg-accent/20 text-accent")}>
                        {a.status === "pending" ? "Awaiting" : a.status}
                      </span>
                    </div>
                    {a.client_notes && <p className="text-muted italic">&ldquo;{a.client_notes}&rdquo;</p>}
                    {a.response_images && a.response_images.length > 0 && (
                      <div className="flex gap-1 flex-wrap pt-1">
                        {a.response_images.map((url, i) => (
                          <a key={i} href={url} target="_blank" rel="noopener noreferrer">
                            <img src={url} alt="" className="h-12 w-12 object-cover border border-border hover:border-accent" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Communication thread */}
            <div className="border-t border-border pt-4">
              <h4 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 mb-3">Communication</h4>
              <div className="space-y-2 mb-3 max-h-64 overflow-y-auto">
                {comments.length === 0 && <p className="text-muted text-xs">No messages yet.</p>}
                {comments.map((c) => (
                  <div key={c.id} className={cn("p-3 text-xs border", c.author === "Relic" ? "bg-accent/5 border-accent/20 ml-4" : "bg-background border-border mr-4")}>
                    <p className="font-medium mb-0.5 text-muted">{c.author}</p>
                    {c.body.trim() && <p className="text-foreground">{c.body}</p>}
                    {c.image_url && (
                      <a href={c.image_url} target="_blank" rel="noopener noreferrer" className="block mt-1.5">
                        <img src={c.image_url} alt="Attachment" className="max-h-32 max-w-full object-contain border border-border hover:border-accent" />
                      </a>
                    )}
                    <p className="text-muted mt-1">{formatDate(c.created_at)}</p>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") sendComment(); }}
                    placeholder="Send a message to the client…"
                    className="flex-1 bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
                  />
                  <button onClick={sendComment} disabled={!newComment.trim() && !commentImage} className="bg-accent text-white px-3 py-2 text-xs hover:bg-accent/80 disabled:opacity-40">
                    <Send size={13} />
                  </button>
                </div>
                <ImageUpload
                  label="Attach image"
                  preview={commentImage}
                  onUploaded={setCommentImage}
                  onRemove={() => setCommentImage("")}
                />
              </div>
            </div>
          </>
        )}
      </div>
      </>)}

      {skin && pane("design", <>
        <Panel title="All pictures" aside={pictures.length ? `${pictures.length}` : undefined}>
          {pictures.length === 0 ? (
            <p className="text-muted">No pictures yet. Add one from the Design panel on Overview, or as a field note.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {pictures.map((pic) => (
                <li key={pic.url}>
                  <a href={pic.url} target="_blank" rel="noopener noreferrer" className="block border border-border bg-background">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={pic.url} alt={pic.caption} className="h-36 w-full object-contain" />
                  </a>
                  <p className="mt-1 text-sm text-muted">{pic.caption}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </>)}

      {skin && pane("orders", <InThisRelic title="Purchase orders and expenses" rows={rowsOf("Purchase order", "Expense")} loading={records.loading} empty="No purchase orders or expenses yet. Use + Add to start one." />)}

      {skin && pane("time", <InThisRelic title="Time entries" rows={rowsOf("Time")} loading={records.loading} empty="No time clocked to this Relic yet." />)}

      {skin && pane("invoices", <InThisRelic title="Invoices on this Relic" rows={rowsOf("Invoice")} loading={records.loading} empty="No invoices yet." />)}

      {pane("overview", <>
      {/* Actions */}
      <div className="flex gap-3 pt-4 border-t border-border flex-wrap">
        <SaveButton dirty={dirty} saved={saved} onClick={save} />
        <Button variant="outline" onClick={() => onGenerateProposal()}>
          <ClipboardList size={14} className="mr-1" /> Generate Proposal
        </Button>
        <Button variant="outline" onClick={onGenerateInvoice}>
          <FileText size={14} className="mr-1" /> Generate Invoice
        </Button>
        <Button variant="outline" onClick={onGenerateRecap}>
          <Printer size={14} className="mr-1" /> Project Recap
        </Button>
        {project.status === "accepted" && (
          <Button onClick={onMakeActive} className="bg-blue-600 hover:bg-blue-700 text-white">
            <Hammer size={14} className="mr-1" /> Make Active
          </Button>
        )}
        {project.status === "complete" ? (
          <Link href="/axiom/project-library" className="inline-flex items-center gap-1.5 text-sm text-green-500 hover:underline px-2">
            <CheckCircle size={14} /> Completed — view in Project Library
          </Link>
        ) : (
          <Button onClick={onComplete} className="bg-green-600 hover:bg-green-700 text-white">
            <CheckCircle size={14} className="mr-1" /> Complete Project
          </Button>
        )}
        {confirmDelete ? (
          <div className="flex items-center gap-2">
            <span className="text-red-500 text-sm">Are you sure?</span>
            <Button variant="outline" size="sm" onClick={() => onDelete()}>Yes, Delete</Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
          </div>
        ) : (
          <button onClick={() => setConfirmDelete(true)} className="text-muted hover:text-red-500 text-sm flex items-center gap-1">
            <Trash2 size={14} /> Delete
          </button>
        )}
      </div>
      </>)}

      {poItem && (
        <AddToPOModal
          item={poItem}
          entity={project.entity || "wallflower_relic"}
          onClose={() => setPoItem(null)}
          onAdded={() => setPoItem(null)}
        />
      )}
    </div>
  );
}

// ── Reusable field ───────────────────────────────────────────

function Field({ label, value, onChange, type = "text", required, prefix, highlight }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; required?: boolean; prefix?: string; highlight?: boolean;
}) {
  // For date fields we delegate to DateField so the rendering is locale-
  // independent (always "May 4, 2026" form) rather than at the mercy of
  // the browser's locale-driven native date input.
  if (type === "date") {
    return (
      <div>
        <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
          {label}{required && <span className="text-accent ml-1">*</span>}
        </label>
        <DateField
          value={value}
          onChange={onChange}
          highlight={highlight}
          inputClassName={cn(
            "w-full bg-card border px-4 py-3 text-sm focus:outline-none focus:border-accent text-left transition-colors hover:border-accent",
            highlight ? "border-orange-400 text-orange-400" : "border-border text-foreground"
          )}
        />
      </div>
    );
  }
  return (
    <div>
      <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
        {label}{required && <span className="text-accent ml-1">*</span>}
      </label>
      <div className="relative">
        {prefix && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted pointer-events-none">{prefix}</span>}
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            "w-full bg-card border py-3 text-sm focus:outline-none focus:border-accent",
            prefix ? "pl-7 pr-4" : "px-4",
            highlight ? "border-orange-400 text-orange-400" : "border-border text-foreground"
          )}
        />
      </div>
    </div>
  );
}

// ── Proposal Tab (Relic side) ────────────────────────────────────────────────
// The new home for client-facing proposal composition. Owns scope + highlights
// (persisted to custom_work.proposal_scope / proposal_highlights). Pulls the
// quoted total live from the linked estimate. Preview button renders through
// generateProposalHtml so this and the emailed proposal always match.
//
// Phase 2: images, documents, cover, deposit %, and valid-until move here too
// (schema already carries proposal_images / proposal_cost_section; the rest
// needs a small migration).

function ProposalTab({ project, linkedEstimateId, onUpdate, onPreview, estimateTick }: {
  project: CustomWork;
  linkedEstimateId: string | null;
  onUpdate: (u: Partial<CustomWork>) => void;
  /** Bumped whenever the EstimateEditor saves, so this tab's cached estimate
   *  totals (and the quoted_amount it mirrors onto custom_work) refresh. */
  estimateTick: number;
  // Opens the real client-facing proposal modal (RelicProposalDocument) —
  // the same one the Overview's "Generate Proposal" button opens, so the
  // Proposal tab and the Overview CTA always render identically. Accepts
  // a pending patch that gets applied to `selected` synchronously so the
  // modal renders with what's on screen, not with DB state from before
  // the last upload/edit.
  onPreview: (pending?: Partial<CustomWork>) => void;
}) {
  const [biz, setBiz] = useState<Partial<Settings> | null>(null);
  const [est, setEst] = useState<{ number: string; total: number } | null>(null);
  const [scope, setScope] = useState(project.proposal_scope?.body || "");
  const [highlights, setHighlights] = useState<ProposalHighlight[]>(project.proposal_highlights || []);
  const [notes, setNotes] = useState(project.proposal_notes || "");
  const [terms, setTerms] = useState(project.proposal_terms || "");
  const [amendment, setAmendment] = useState(project.proposal_amendment || "");
  const [cover, setCover] = useState(project.proposal_cover_image_url || "");
  const [finalDrawing, setFinalDrawing] = useState(project.proposal_final_drawing_url || "");
  const [images, setImages] = useState<string[]>(project.proposal_images || []);
  const [documents, setDocuments] = useState(project.proposal_documents || []);
  const [schedule, setSchedule] = useState(project.proposal_schedule?.items || []);
  const [depositPct, setDepositPct] = useState<string>(
    project.proposal_deposit_percent != null ? String(project.proposal_deposit_percent) : "50"
  );
  // Default to 30 days from today whenever the Relic doesn't have a saved
  // valid-until yet. The debounced autosave below persists it, so the field
  // isn't just a display default — it lands in proposal_expires_at too.
  const [validUntil, setValidUntil] = useState(() => {
    if (project.proposal_expires_at) return project.proposal_expires_at;
    return new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
  });
  // Once a proposal has been sent or approved, the valid-until is locked —
  // it represents the window the client was actually told about.
  const validUntilLocked = project.proposal_status === "sent" || project.proposal_status === "approved";

  useEffect(() => {
    axiom
      .from("settings")
      .select("biz_name,biz_phone,biz_address,biz_city,biz_state,biz_zip,terms_text,relic_profile")
      .limit(1)
      .single()
      .then(({ data }) => setBiz(data || {}));
  }, []);

  useEffect(() => {
    if (!linkedEstimateId) { setEst(null); return; }
    axiom
      .from("estimates")
      .select("estimate_number,line_items,labor_items,markup_percent,adjustment")
      .eq("id", linkedEstimateId)
      .single()
      .then(({ data }) => {
        if (!data) { setEst(null); return; }
        const li = (data.line_items || []) as EstimateLineItem[];
        const lb = (data.labor_items || []) as EstimateLaborItem[];
        const mat = li.reduce((s, x) => s + (x.quantity || 0) * (x.unit_price || 0), 0);
        const lab = lb.reduce((s, x) => s + (x.cost || 0), 0);
        const mkp = (mat + lab) * ((data.markup_percent || 0) / 100);
        const adj = (data as { adjustment?: number }).adjustment || 0;
        setEst({ number: data.estimate_number, total: mat + lab + mkp + adj });
      });
  }, [linkedEstimateId, estimateTick]);

  useEffect(() => {
    if (!est) return;
    if ((project.quoted_amount || 0) === est.total) return;
    onUpdate({ quoted_amount: est.total });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [est?.total]);

  // Build one debounced patch for every tracked field so the keystroke→save
  // path is a single network round-trip, not one per field.
  useEffect(() => {
    const t = setTimeout(() => {
      const patch: Partial<CustomWork> = {};
      if ((project.proposal_scope?.body || "") !== scope) patch.proposal_scope = { body: scope, included: true };
      if (JSON.stringify(project.proposal_highlights || []) !== JSON.stringify(highlights)) patch.proposal_highlights = highlights;
      if ((project.proposal_notes || "") !== notes) patch.proposal_notes = notes;
      if ((project.proposal_terms || "") !== terms) patch.proposal_terms = terms;
      if ((project.proposal_amendment || "") !== amendment) patch.proposal_amendment = amendment;
      if ((project.proposal_cover_image_url || "") !== cover) patch.proposal_cover_image_url = cover;
      if ((project.proposal_final_drawing_url || "") !== finalDrawing) patch.proposal_final_drawing_url = finalDrawing;
      if (JSON.stringify(project.proposal_images || []) !== JSON.stringify(images)) patch.proposal_images = images;
      if (JSON.stringify(project.proposal_documents || []) !== JSON.stringify(documents)) patch.proposal_documents = documents;
      const nextSched = { items: schedule, included: true };
      if (JSON.stringify(project.proposal_schedule?.items || []) !== JSON.stringify(schedule)) patch.proposal_schedule = nextSched;
      const pctNum = depositPct === "" ? undefined : Number(depositPct);
      if ((project.proposal_deposit_percent ?? undefined) !== pctNum) patch.proposal_deposit_percent = pctNum;
      if ((project.proposal_expires_at || "") !== validUntil) patch.proposal_expires_at = validUntil || undefined;
      if (Object.keys(patch).length) onUpdate(patch);
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, highlights, notes, terms, amendment, cover, finalDrawing, images, documents, schedule, depositPct, validUntil]);

  const statusLabel =
    project.proposal_status === "declined" ? "Changes requested" :
    project.proposal_status || "Draft";
  const liveTotal = est?.total ?? project.quoted_amount ?? 0;
  const depositNum = depositPct === "" ? 0 : Number(depositPct);
  const depositAmount = Math.round(liveTotal * (depositNum / 100) * 100) / 100;

  return (
    <div className="space-y-6">

      {/* Client requested changes — only renders when the client hit
          "Request Changes" on /approve/[token]. Revise & Resend flips the
          proposal back to draft so the Email flow re-opens on the same link.
          Light-gray panel with dark text so it reads on the dark theme. */}
      {project.proposal_status === "declined" && (
        <div className="bg-gray-200 border-l-4 border-[#906a3a] p-4">
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[10px] uppercase tracking-[0.14em] text-[#906a3a] font-bold">Changes requested</span>
                {project.proposal_declined_at && (
                  <span className="text-[10px] uppercase tracking-[0.14em] text-gray-600">
                    {formatDate(project.proposal_declined_at)}
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-gray-900 mb-2">
                {project.client_name || "The client"} asked for changes on this proposal.
              </p>
              {project.proposal_decline_reason ? (
                <div className="bg-white border border-gray-300 px-3 py-2 text-sm text-gray-900 whitespace-pre-wrap">
                  {project.proposal_decline_reason}
                </div>
              ) : (
                <p className="text-sm italic text-gray-700">No message was left — reach out to the client for specifics.</p>
              )}
            </div>
            <button
              onClick={() => onUpdate({ proposal_status: "draft" })}
              className="shrink-0 bg-[#906a3a] text-white px-4 py-2 text-xs font-bold uppercase tracking-wide hover:opacity-90"
            >
              Revise &amp; Resend
            </button>
          </div>
        </div>
      )}

      {/* Linked estimate reference */}
      {linkedEstimateId && est ? (
        <div className="bg-[#0a0a0a] text-white px-5 py-4 flex items-center gap-5">
          <div className="flex-1 min-w-0">
            <p className="text-[10px] uppercase tracking-[0.14em] text-gray-400 font-bold">Pulled from estimate</p>
            <p className="mt-1 text-sm font-mono text-gray-100 truncate">{est.number}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[10px] uppercase tracking-[0.14em] text-gray-400 font-bold">Quoted total</p>
            <p className="mt-1 text-xl font-mono font-bold">{money(est.total)}</p>
          </div>
        </div>
      ) : (
        <div className="bg-[#fafaf9] border border-border p-4 text-sm text-muted">
          No linked estimate yet. Build one in the Estimate tab — its total flows into the proposal&apos;s Quoted Amount block.
        </div>
      )}

      {/* Scope of work */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30">
        <div className="px-4 py-3 border-b border-border text-xs font-semibold uppercase tracking-[0.1em] text-foreground">Scope of work</div>
        <div className="p-4">
          <textarea
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            rows={5}
            placeholder={'e.g. 14\' solid walnut dining table, 40" wide × 29¾" tall, built from 8/4 stock…'}
            className="w-full border border-border px-3 py-2 text-sm text-foreground bg-background resize-y font-sans focus:outline-none focus:border-accent"
          />
        </div>
      </div>

      {/* Highlights */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-[0.1em] text-foreground">Highlights</span>
          <Button size="sm" variant="outline" onClick={() => setHighlights([...highlights, { title: "", body: "", included: true }])}>
            <Plus size={12} className="mr-1" /> Add highlight
          </Button>
        </div>
        <div className="p-4 space-y-3">
          {highlights.length === 0 ? (
            <p className="text-sm text-muted italic">No highlights yet. Each prints as a bronze-bordered callout in the proposal.</p>
          ) : (
            highlights.map((h, i) => (
              <div key={i} className="border-l-[3px] border-accent/80 pl-3 py-1 flex items-start gap-2">
                <div className="flex-1 space-y-1">
                  <input
                    value={h.title}
                    onChange={(e) => { const u = [...highlights]; u[i] = { ...u[i], title: e.target.value }; setHighlights(u); }}
                    placeholder="Title"
                    className="w-full border-0 bg-transparent text-sm font-semibold text-foreground focus:outline-none px-0"
                  />
                  <textarea
                    value={h.body}
                    onChange={(e) => { const u = [...highlights]; u[i] = { ...u[i], body: e.target.value }; setHighlights(u); }}
                    placeholder="Describe this highlight…"
                    rows={2}
                    className="w-full border-0 bg-transparent text-xs text-muted focus:outline-none resize-y px-0"
                  />
                </div>
                <button onClick={() => setHighlights(highlights.filter((_, j) => j !== i))} className="text-muted hover:text-foreground" aria-label="Remove highlight">
                  <X size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Images (cover + gallery + final drawing) */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30">
        <div className="px-4 py-3 border-b border-border text-xs font-semibold uppercase tracking-[0.1em] text-foreground">Imagery</div>
        <div className="p-4 space-y-5">
          {/* Cover */}
          <div>
            <label className="block text-[10px] uppercase tracking-[0.14em] text-muted font-bold mb-2">Cover image</label>
            {cover ? (
              <div className="flex items-start gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cover} alt="Cover" className="w-40 h-28 object-cover border border-border" />
                <button onClick={() => setCover("")} className="axiom-btn px-2 py-1 text-xs text-muted hover:text-foreground">
                  Remove
                </button>
              </div>
            ) : (
              <ImageUpload onUploaded={(url) => setCover(url)} label="Attach cover image" />
            )}
          </div>

          {/* Final drawing */}
          <div>
            <label className="block text-[10px] uppercase tracking-[0.14em] text-muted font-bold mb-2">Final drawing</label>
            {finalDrawing ? (
              <div className="flex items-start gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={finalDrawing} alt="Final drawing" className="w-40 h-28 object-cover border border-border" />
                <button onClick={() => setFinalDrawing("")} className="axiom-btn px-2 py-1 text-xs text-muted hover:text-foreground">
                  Remove
                </button>
              </div>
            ) : (
              <ImageUpload onUploaded={(url) => setFinalDrawing(url)} label="Attach final drawing" />
            )}
          </div>

          {/* Gallery */}
          <div>
            <label className="block text-[10px] uppercase tracking-[0.14em] text-muted font-bold mb-2">Project images (gallery)</label>
            {images.length > 0 && (
              <div className="grid grid-cols-4 gap-2 mb-3">
                {images.map((url, i) => (
                  <div key={i} className="relative group aspect-video border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" className="w-full h-full object-cover" />
                    <button
                      onClick={() => setImages(images.filter((_, j) => j !== i))}
                      className="absolute top-1 right-1 bg-background/90 border border-border p-1 opacity-0 group-hover:opacity-100 transition-opacity"
                      aria-label="Remove image"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <ImageUpload onUploaded={(url) => setImages([...images, url])} label="Add gallery image" />
          </div>
        </div>
      </div>

      {/* Schedule */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-[0.1em] text-foreground">Schedule</span>
          <Button size="sm" variant="outline" onClick={() => setSchedule([...schedule, { phase: "", timing: "" }])}>
            <Plus size={12} className="mr-1" /> Add row
          </Button>
        </div>
        <div className="p-4">
          {schedule.length === 0 ? (
            <p className="text-sm text-muted italic">No schedule rows yet — leave this empty to omit the section.</p>
          ) : (
            <div className="space-y-2">
              {schedule.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={s.phase || ""}
                    onChange={(e) => { const u = [...schedule]; u[i] = { ...u[i], phase: e.target.value }; setSchedule(u); }}
                    placeholder="Phase (e.g. Material lead time)"
                    className="flex-1 border border-border px-3 py-1.5 text-sm text-foreground bg-background focus:outline-none focus:border-accent"
                  />
                  <input
                    value={s.timing || ""}
                    onChange={(e) => { const u = [...schedule]; u[i] = { ...u[i], timing: e.target.value }; setSchedule(u); }}
                    placeholder="Timing (e.g. 2 weeks)"
                    className="w-48 border border-border px-3 py-1.5 text-sm font-mono text-foreground bg-background focus:outline-none focus:border-accent"
                  />
                  <button onClick={() => setSchedule(schedule.filter((_, j) => j !== i))} className="text-muted hover:text-foreground" aria-label="Remove row">
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Attachments */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30">
        <div className="px-4 py-3 border-b border-border text-xs font-semibold uppercase tracking-[0.1em] text-foreground">Client documents</div>
        <div className="p-4 space-y-3">
          {documents.length > 0 && (
            <div className="space-y-2">
              {documents.map((d, i) => (
                <div key={i} className="flex items-center gap-3 bg-background border border-border px-3 py-2">
                  <FileText size={14} className="text-muted shrink-0" />
                  <input
                    value={d.name || ""}
                    onChange={(e) => { const u = [...documents]; u[i] = { ...u[i], name: e.target.value }; setDocuments(u); }}
                    placeholder="Document name"
                    className="flex-1 border-0 bg-transparent text-sm text-foreground focus:outline-none px-0"
                  />
                  <a href={d.url} target="_blank" rel="noopener noreferrer" className="text-xs text-muted hover:text-foreground">
                    View
                  </a>
                  <button onClick={() => setDocuments(documents.filter((_, j) => j !== i))} className="text-muted hover:text-foreground" aria-label="Remove document">
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <FileUpload
            onUploaded={(file) => setDocuments([...documents, { name: file.name, url: file.url }])}
            label="Attach document"
          />
          {documents.length === 0 && (
            <p className="text-xs text-muted italic">PDFs, drawings, finish specs — anything the client needs to see.</p>
          )}
        </div>
      </div>

      {/* Client notes */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30">
        <div className="px-4 py-3 border-b border-border text-xs font-semibold uppercase tracking-[0.1em] text-foreground">Notes to client</div>
        <div className="p-4">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="Printable notes the client should read — anything that doesn't fit scope or highlights."
            className="w-full border border-border px-3 py-2 text-sm text-foreground bg-background resize-y focus:outline-none focus:border-accent"
          />
          <p className="mt-2 text-[11px] text-muted">For internal sales notes (calls, visits), use the Notes tab instead.</p>
        </div>
      </div>

      {/* Terms + deposit + valid until */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30">
        <div className="px-4 py-3 border-b border-border text-xs font-semibold uppercase tracking-[0.1em] text-foreground">Terms &amp; conditions</div>
        <div className="p-4 space-y-4">
          <div>
            <label className="block text-[10px] uppercase tracking-[0.14em] text-muted font-bold mb-1">Terms text (leave blank to use the business default)</label>
            <textarea
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
              rows={14}
              placeholder={biz?.terms_text || "Business default will print."}
              className="w-full border border-border px-3 py-2 text-sm text-foreground bg-background resize-y focus:outline-none focus:border-accent leading-relaxed min-h-[320px]"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-[0.14em] text-muted font-bold mb-1">
              Specialty amendment <span className="text-muted font-normal normal-case tracking-normal">— optional, one-off addendum shown above the signature</span>
            </label>
            <textarea
              value={amendment}
              onChange={(e) => setAmendment(e.target.value)}
              rows={4}
              placeholder={`e.g. By signing below, the Client accepts this proposal, Relic LLC's standard Terms and Conditions, and the Delivery, Crane Lift & Installation amendment, including the Client's responsibility for the crane lift and for any damage that occurs during it.`}
              className="w-full border border-border border-l-2 border-l-accent/70 px-3 py-2 text-sm text-foreground bg-background resize-y focus:outline-none focus:border-accent leading-relaxed"
            />
            {amendment && (
              <p className="text-[11px] text-muted mt-1 italic">Prints in a bronze callout directly above the Approve button.</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] uppercase tracking-[0.14em] text-muted font-bold mb-1">Deposit %</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={5}
                  value={depositPct}
                  onChange={(e) => setDepositPct(e.target.value)}
                  className="w-20 border border-border px-2 py-1.5 text-sm font-mono text-foreground bg-background focus:outline-none focus:border-accent"
                />
                <span className="text-sm font-mono text-foreground">{money(depositAmount)}</span>
                <span className="text-xs text-muted">of {money(liveTotal)}</span>
              </div>
            </div>
            <div>
              <label className="block text-[10px] uppercase tracking-[0.14em] text-muted font-bold mb-1">Valid until</label>
              {validUntilLocked ? (
                <div className="flex items-center gap-2 px-3 py-2 border border-border bg-background/50 text-sm font-mono text-foreground">
                  {validUntil ? formatDate(validUntil) : "—"}
                  <span className="text-[10px] uppercase tracking-[0.14em] text-muted font-bold ml-1">Locked (sent)</span>
                </div>
              ) : (
                <DateField
                  value={validUntil}
                  onChange={(v) => setValidUntil(v || "")}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-[10px] uppercase tracking-[0.14em] text-muted font-bold">Proposal status</span>
        <span className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide bg-foreground/10 text-foreground">{statusLabel}</span>
        <div className="flex-1" />
        <Button
          onClick={() => {
            // Hand the latest form state straight to the preview opener.
            // Parent applies it to `selected` synchronously so the modal
            // renders what's on screen (including any photo you just
            // uploaded) — then persists it in the background.
            onPreview({
              proposal_scope: { body: scope, included: true },
              proposal_highlights: highlights,
              proposal_notes: notes,
              proposal_terms: terms,
              proposal_amendment: amendment,
              proposal_cover_image_url: cover,
              proposal_final_drawing_url: finalDrawing,
              proposal_images: images,
              proposal_images_included: true,
              proposal_documents: documents,
              proposal_schedule: { items: schedule, included: true },
              proposal_deposit_percent: depositPct === "" ? undefined : Number(depositPct),
              proposal_expires_at: validUntil || undefined,
            });
          }}
          variant="outline"
        >
          <FileText size={14} className="mr-1.5" /> Preview proposal
        </Button>
      </div>
    </div>
  );
}

// ── Proposal Preview ─────────────────────────────────────────────────────────

function ProposalPreview({ project, onClose, userEmail }: {
  project: CustomWork;
  onClose: () => void;
  userEmail: string;
}) {
  const [biz, setBiz] = useState<Partial<Settings> | null>(null);
  // Default "Valid until" to 30 days out — matches the Terms copy
  // ("Valid 30 days") so the proposal says the same thing in two places by
  // default, without Garrett having to pick a date every time.
  // Prefer the Relic's own saved Valid-until (authored on the Proposal tab);
  // fall back to today+30 so an unset proposal still has a sensible default.
  const [validUntil, setValidUntil] = useState(() => {
    if (project.proposal_expires_at) return project.proposal_expires_at;
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().split("T")[0];
  });
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [sendTo, setSendTo] = useState(project.client_email || "");
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<"success" | "error" | null>(null);
  // Email subject + intro message — editable so Garrett can proof and tweak
  // before each send. Defaults are seeded from the project / biz on open.
  const [emailSubject, setEmailSubject] = useState("");
  const [emailMessage, setEmailMessage] = useState("");

  // Client-facing output prints the bare Relic number — no prefix, and
  // in the normalized digits-only shape (e.g. 2026122101). Dashes stay
  // reserved for revision suffixes (change orders, invoice splits).
  const proposalNum = project.relic_number
    ? formatRelicNumberForClient(project.relic_number)
    : `PROP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  useEffect(() => {
    axiom.from("settings")
      .select("biz_name,biz_phone,biz_address,biz_city,biz_state,biz_zip,terms_text,relic_profile")
      .limit(1).single()
      .then(({ data }) => setBiz(data || {}));
  }, []);

  // Fall back to the linked customer's email when the project itself
  // doesn't carry one cached. Saves Garrett from typing it in.
  useEffect(() => {
    if (sendTo) return;
    let cancelled = false;
    resolveClientEmail(axiom, {
      client_email: project.client_email,
      customer_id: project.customer_id,
    }).then((email) => {
      if (!cancelled && email) setSendTo(email);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const quotedAmount = project.quoted_amount || 0;
  const proposalScope = project.proposal_scope?.included !== false ? (project.proposal_scope?.body || "") : "";
  const costSection = project.proposal_cost_section?.included !== false ? project.proposal_cost_section : null;
  const proposalImages = project.proposal_images_included !== false ? (project.proposal_images || []) : [];
  const highlights = (project.proposal_highlights || []).filter((h) => h.included !== false);

  const fmtDate = (d?: string) => d
    ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
    : "";

  function money(n: number) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
  }

  async function handleSend() {
    if (!biz) return;
    // Split the To field on commas/semicolons so one row can address multiple
    // people. Keep only well-formed addresses; refuse the send if none survive.
    const recipients = sendTo
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter((s) => /.+@.+\..+/.test(s));
    if (recipients.length === 0) return;
    setSending(true); setSendResult(null);
    try {
      // Generate or reuse approval token
      const token = project.proposal_token || crypto.randomUUID().replace(/-/g, "");
      const approveUrl = `${AXIOM_URL}/approve/${token}`;

      // Save token + mark as sent
      await axiom.from("custom_work").update({
        proposal_token: token,
        proposal_status: "sent",
      }).eq("id", project.id);

      // Axiom is RELIC — force the RELIC profile for sender identity.
      const profile = resolveEntityProfile("relic", biz);
      const proposalHtml = generateProposalHtml(project, proposalBiz("relic", biz), {
        proposalNum, validUntil, forEmail: true, approveUrl,
      });
      // Garrett's proofed intro message sits above the proposal, same font
      // family + palette as the proposal itself so it reads as one piece.
      const messageHtml = emailMessage.trim()
        ? `<div style="max-width:680px;margin:0 auto 20px;padding:0 4px;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1a1a17;line-height:1.6;white-space:pre-wrap;">${emailMessage
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")}</div>`
        : "";
      const html = `<div style="background:#fff;padding:24px 12px;">${messageHtml}${proposalHtml}</div>`;
      const res = await authedFetch("/api/send-po", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: recipients,
          subject: emailSubject.trim() || `Proposal from ${profile.name} — ${project.project_name}`,
          html,
          from_name: profile.fromName,
          from_email: profile.fromEmail,
        }),
      });
      setSendResult(res.ok ? "success" : "error");
      if (res.ok) setShowEmailForm(false);
    } catch { setSendResult("error"); }
    setSending(false);
  }

  function openEmailForm() {
    setShowEmailForm(true);
    setSendResult(null);
    if (!sendTo) setSendTo(project.client_email || "");
    // Axiom is RELIC — ignore the project's entity field for branding so the
    // outgoing email always reads as a RELIC proposal.
    const profile = resolveEntityProfile("relic", biz);
    const firstName = (project.client_name || "").trim().split(/\s+/)[0] || "there";
    const validLine = validUntil
      ? `\n\nThis proposal is valid through ${new Date(validUntil + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.`
      : "";
    setEmailSubject(`Proposal from ${profile.name} — ${project.project_name}`);
    setEmailMessage(
      `Hi ${firstName},\n\nPlease find your proposal for ${project.project_name} below. You can review it in full and either approve it or request changes using the buttons inside.${validLine}\n\nLet me know if any questions come up.\n\nThanks,\nGarrett`,
    );
  }

  if (!biz) {
    return <div className="fixed inset-0 bg-gray-100 z-[100] flex items-center justify-center text-gray-500 text-sm">Loading…</div>;
  }

  const profile = resolveEntityProfile(project.entity, biz);
  const addressLine2 = [profile.city, profile.state, profile.zip].filter(Boolean).join(", ");
  const stripeColor = "#454d23";

  return (
    <div data-skin-off className="fixed inset-0 bg-gray-100 z-[100] overflow-auto">

      {/* Toolbar */}
      <div className="print:hidden sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-2.5 flex items-center gap-3 flex-wrap">
        <button onClick={onClose} className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900 font-medium">
          <X size={16} /> Close Preview
        </button>

        {/* Options */}
        <div className="flex items-center gap-4 text-sm text-gray-600 border-l border-gray-200 pl-3">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-gray-400 uppercase tracking-wider">Valid Until</span>
            <DateField
              value={validUntil}
              onChange={setValidUntil}
              inputClassName="border border-gray-300 bg-white text-gray-800 px-2 py-1 text-sm focus:outline-none focus:border-[#5b642e] hover:border-[#5b642e] transition-colors text-left"
            />
          </div>
        </div>

        <div className="flex-1" />

        {sendResult === "success" && !showEmailForm && (
          <span className="flex items-center gap-1 text-green-600 text-sm"><CheckCircle size={14} /> Sent!</span>
        )}
        {!showEmailForm && (
          <button
            onClick={openEmailForm}
            className="flex items-center gap-1.5 bg-gray-500 text-white px-4 py-1.5 text-sm rounded hover:bg-gray-600"
          >
            <Send size={14} /> Email
          </button>
        )}
        <button
          onClick={() => window.print()}
          className="flex items-center gap-1.5 bg-gray-900 text-white px-4 py-1.5 text-sm rounded hover:bg-gray-700"
        >
          <Printer size={14} /> Print / Save as PDF
        </button>
      </div>

      {/* Compose panel — slides under the toolbar when Email is clicked.
          Subject + intro message are pre-filled from a template so Garrett
          can proofread and tweak before the proposal goes out. */}
      {showEmailForm && (
        <div className="print:hidden sticky top-[49px] z-10 bg-white border-b border-gray-200 px-4 py-4">
          <div className="max-w-3xl mx-auto">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-bold uppercase tracking-wider text-gray-700">Compose Proposal Email</p>
              <button onClick={() => { setShowEmailForm(false); setSendResult(null); }} className="text-gray-500 hover:text-gray-900"><X size={16} /></button>
            </div>
            <div className="space-y-3">
              <div className="flex items-start gap-2">
                <label className="text-[11px] uppercase tracking-wider text-gray-700 font-bold w-16 pt-2">To</label>
                <div className="flex-1">
                  <input
                    type="text" value={sendTo} onChange={(e) => setSendTo(e.target.value)}
                    placeholder="client@email.com, partner@email.com"
                    className="w-full border border-gray-400 px-3 py-2 text-sm rounded text-gray-900 placeholder-gray-400 focus:outline-none focus:border-[#906a3a]"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">Separate multiple recipients with commas — everyone gets the same approval link.</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] uppercase tracking-wider text-gray-700 font-bold w-16">Subject</label>
                <input
                  type="text" value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)}
                  className="flex-1 border border-gray-400 px-3 py-2 text-sm rounded text-gray-900 placeholder-gray-400 focus:outline-none focus:border-[#906a3a]"
                />
              </div>
              <div className="flex items-start gap-2">
                <label className="text-[11px] uppercase tracking-wider text-gray-700 font-bold w-16 pt-2">Message</label>
                <textarea
                  value={emailMessage} onChange={(e) => setEmailMessage(e.target.value)}
                  rows={9}
                  className="flex-1 border border-gray-400 px-3 py-2.5 text-[14px] rounded text-gray-900 placeholder-gray-400 focus:outline-none focus:border-[#906a3a] font-sans leading-relaxed resize-y"
                />
              </div>
              <p className="text-[11px] text-gray-600 italic ml-[72px]">
                The proposal below is attached as the body of the email. This message appears above it.
              </p>
              <div className="flex items-center gap-2 pt-1">
                <div className="w-16" />
                <button
                  onClick={handleSend} disabled={!sendTo || sending}
                  className="bg-[#906a3a] text-white px-5 py-2 text-sm rounded font-semibold disabled:opacity-50 hover:opacity-90"
                >{sending ? "Sending…" : "Send Proposal"}</button>
                <button
                  onClick={() => { setShowEmailForm(false); setSendResult(null); }}
                  className="px-4 py-2 text-sm text-gray-700 hover:text-gray-900"
                >Cancel</button>
                {sendResult === "error" && (
                  <span className="text-red-600 text-sm">Send failed — try again.</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Proposal document — RELIC entity renders the bronze-on-white
          document; Wallflower keeps the existing layout. Both print on white
          (house rule). */}
      {project.entity === "relic" ? (
        <RelicProposalDocument
          project={project}
          profile={profile}
          biz={biz}
          proposalNum={proposalNum}
          validUntil={validUntil}
          proposalScope={proposalScope}
          costSection={costSection}
          proposalImages={proposalImages}
          highlights={highlights}
          quotedAmount={quotedAmount}
          fmtDate={fmtDate}
          money={money}
        />
      ) : (
      <div className="max-w-5xl mx-auto my-8 bg-white print:my-0 print:max-w-none print:shadow-none shadow-sm">

        {/* Header */}
        <div className="flex justify-between items-start px-10 pt-10 pb-8 print:px-8 print:pt-8">
          {profile.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={profile.logoUrl} alt={profile.name} className="h-10 object-contain object-left print:h-10" />
          ) : (
            <p className="text-2xl font-bold text-gray-900 tracking-wide">{profile.name}</p>
          )}
          <div className="text-right">
            <h1 className="text-4xl font-bold text-gray-900 mb-3 tracking-wide">PROPOSAL</h1>
            {profile.name && <p className="text-sm font-semibold text-gray-800">{profile.name}</p>}
            {profile.address && <p className="text-xs text-gray-500 mt-0.5">{profile.address}</p>}
            {addressLine2 && <p className="text-xs text-gray-500">{addressLine2}</p>}
            {(profile.state || profile.city) && <p className="text-xs text-gray-500">United States</p>}
            {profile.phone && <p className="text-xs text-gray-500 mt-1">{profile.phone}</p>}
            {profile.website && <p className="text-xs text-gray-500">{profile.website}</p>}
          </div>
        </div>

        <div className="mx-10 border-t border-gray-200 print:mx-8" />

        {/* Prepared For / Proposal meta */}
        <div className="grid grid-cols-2 gap-10 px-10 py-8 print:px-8">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider mb-3" style={{ color: "#5b642e" }}>Prepared For</p>
            <p className="font-bold text-gray-900 text-base">{project.client_name}</p>
            {project.company_name && <p className="text-sm text-gray-600 mt-0.5">{project.company_name}</p>}
            {project.client_phone && <p className="text-sm text-gray-600 mt-1">{project.client_phone}</p>}
            {project.client_email && <p className="text-sm text-gray-600 mt-0.5">{project.client_email}</p>}
          </div>
          <div>
            <div className="space-y-2 text-sm mb-5">
              <div className="flex justify-between"><span className="font-semibold text-gray-500">Proposal #:</span><span className="font-bold text-gray-900">{proposalNum}</span></div>
              <div className="flex justify-between"><span className="font-semibold text-gray-500">Prepared:</span><span className="text-gray-900">{fmtDate(new Date().toISOString().split("T")[0])}</span></div>
              {validUntil && <div className="flex justify-between"><span className="font-semibold text-gray-500">Valid Until:</span><span className="text-gray-900">{fmtDate(validUntil)}</span></div>}
              {project.start_date && <div className="flex justify-between"><span className="font-semibold text-gray-500">Est. Start:</span><span className="text-gray-900">{fmtDate(project.start_date)}</span></div>}
              {project.due_date && <div className="flex justify-between"><span className="font-semibold text-gray-500">Est. Completion:</span><span className="text-gray-900">{fmtDate(project.due_date)}</span></div>}
            </div>
            <div className="bg-gray-100 px-4 py-3 flex justify-between font-bold text-sm text-gray-900">
              <span>Quoted Amount:</span>
              <span className="font-mono">{money(quotedAmount)}</span>
            </div>
          </div>
        </div>

        {/* Project stripe */}
        <div className="px-10 py-1.5 print:px-8" style={{ background: stripeColor }}>
          <p className="text-sm font-bold text-white uppercase tracking-widest">Project</p>
        </div>
        <div className="px-10 py-6 border-b border-gray-100 print:px-8">
          <p className="font-bold text-gray-900 text-base">{project.project_name}</p>
          {project.project_description && (
            <p className="text-sm text-gray-600 mt-2 leading-relaxed whitespace-pre-wrap">{project.project_description}</p>
          )}
          {project.timeline && <p className="text-xs text-gray-400 mt-3">Timeline: {project.timeline}</p>}
        </div>

        {/* Highlights */}
        {highlights.length > 0 && (
          <>
            <div className="px-10 py-1.5 print:px-8" style={{ background: stripeColor }}>
              <p className="text-sm font-bold text-white uppercase tracking-widest">Project Highlights</p>
            </div>
            <div className="px-10 py-6 border-b border-gray-100 print:px-8">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:grid-cols-2">
                {highlights.map((h, i) => (
                  <div key={i} className="border-l-4 pl-4 py-1" style={{ borderColor: "#5b642e" }}>
                    <p className="font-semibold text-gray-900 text-sm mb-1">{h.title}</p>
                    <p className="text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">{h.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Scope of Work */}
        {proposalScope && (
          <>
            <div className="px-10 py-1.5 print:px-8" style={{ background: stripeColor }}>
              <p className="text-sm font-bold text-white uppercase tracking-widest">Scope of Work</p>
            </div>
            <div className="px-10 py-6 border-b border-gray-100 print:px-8">
              <p className="text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">{proposalScope}</p>
            </div>
          </>
        )}

        {/* Cost Line Items */}
        {costSection && costSection.items.length > 0 && (
          <>
            <div className="px-10 py-1.5 print:px-8" style={{ background: stripeColor }}>
              <p className="text-sm font-bold text-white uppercase tracking-widest">Pricing</p>
            </div>
            {costSection.items.map((item, i) => (
              <div key={i} className="flex items-center justify-between px-10 py-4 border-b border-gray-100 print:px-8">
                <span className="text-gray-800">{item.description}</span>
                <span className="font-bold font-mono text-gray-900 ml-8 shrink-0">{money(item.cost || 0)}</span>
              </div>
            ))}
            {costSection.show_total !== false && (() => {
              const costTotal = costSection.items.reduce((s, it) => s + (it.cost || 0), 0);
              const deposit = costSection.deposit_amount || 0;
              const balance = costTotal - deposit;
              return (
                <div className="flex justify-end px-10 py-4 print:px-8">
                  <div className="w-80 space-y-1 text-sm">
                    <div className="bg-gray-100 px-4 py-3 flex justify-between font-bold text-gray-900">
                      <span>Total:</span>
                      <span className="font-mono">{money(costTotal)}</span>
                    </div>
                    {deposit > 0 && (
                      <>
                        <div className="flex justify-between px-4 py-2 text-gray-700 border border-gray-200">
                          <span className="font-semibold">Deposit Due:</span>
                          <span className="font-mono font-semibold">{money(deposit)}</span>
                        </div>
                        <div className="flex justify-between px-4 py-1 text-gray-500 text-xs">
                          <span>Balance Due at Completion:</span>
                          <span className="font-mono">{money(balance)}</span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}
          </>
        )}

        {/* Gallery */}
        {proposalImages.length > 0 && (
          <>
            <div className="px-10 py-1.5 print:px-8" style={{ background: stripeColor }}>
              <p className="text-sm font-bold text-white uppercase tracking-widest">Gallery</p>
            </div>
            <div className="px-10 py-6 border-b border-gray-100 print:px-8">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3 print:grid-cols-3">
                {proposalImages.map((url, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={i}
                    src={url}
                    alt=""
                    className="w-full aspect-video object-cover"
                  />
                ))}
              </div>
            </div>
          </>
        )}

        {/* Terms */}
        {biz.terms_text && (
          <div className="px-10 pb-8 border-t border-gray-100 print:px-8">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2 mt-6">Terms</p>
            <p className="text-xs text-gray-500 whitespace-pre-wrap leading-relaxed">{biz.terms_text}</p>
          </div>
        )}

        {/* Footer */}
        <div className="px-10 pb-10 print:px-8 print:pb-8">
          <p className="text-xs text-gray-300 text-center">
            {profile.footer}
          </p>
        </div>

      </div>
      )}
    </div>
  );
}

// RELIC proposal document — bronze-on-white; same identity + totals
// treatment as the RELIC invoice document (title bar with digit-cell number,
// shield wordmark, Prepared For + Amount block, bronze section bars, items
// listed as descriptions only per the no-itemized-pricing rule, cream footer).
// Prints and emails on white; the Axiom preview branches above sits in front
// of this and the Wallflower variant kept its existing layout.
function RelicProposalDocument({
  project, profile, biz, proposalNum, validUntil,
  proposalScope, costSection, proposalImages, highlights, quotedAmount,
  fmtDate, money,
}: {
  project: CustomWork;
  profile: ReturnType<typeof resolveEntityProfile>;
  biz: Partial<Settings>;
  proposalNum: string;
  validUntil: string;
  proposalScope: string;
  costSection: CustomWork["proposal_cost_section"] | null;
  proposalImages: string[];
  highlights: NonNullable<CustomWork["proposal_highlights"]>;
  quotedAmount: number;
  fmtDate: (d?: string) => string;
  money: (n: number) => string;
}) {
  const BRONZE = "#906a3a";
  const INK = "#1a1a17";
  const MUTED = "#6b6a63";
  const BORDER = "#e5e0d8";
  const CREAM = "#f8f4ea";
  const addressLine2 = [profile.city, profile.state, profile.zip].filter(Boolean).join(", ");
  const numChars = proposalNum.split("");
  const costItems = costSection?.items || [];
  const costTotal = costItems.reduce((s, it) => s + (it.cost || 0), 0);
  const deposit = costSection?.deposit_amount || 0;
  const balanceAtCompletion = Math.max(0, costTotal - deposit);
  const displayTotal = costSection && costSection.show_total !== false ? costTotal : quotedAmount;

  // Cover image — prefer the Proposal tab's dedicated Cover upload, fall
  // back to the first gallery image, then to the Relic's hero image so
  // older records without a dedicated cover still get one.
  const coverImage = project.proposal_cover_image_url
    || (project.proposal_images || [])[0]
    || project.image_url
    || "";

  return (
    <div className="max-w-5xl mx-auto my-8 bg-white print:my-0 print:max-w-none print:shadow-none shadow-sm" style={{ color: INK, border: `1px solid ${BRONZE}` }}>

      {/* Cover page — lead the proposal with shield + RELIC wordmark on
          top, cover image in the middle, and the project name centered in
          whatever space is left between the image and the sheet bottom.
          Breaks to its own page on print. */}
      <div
        className="flex flex-col print:break-after-page print:min-h-screen"
        style={{ minHeight: 1120, borderBottom: `1px solid ${BORDER}` }}
      >
        {/* Top: shield + RELIC wordmark */}
        <div className="flex flex-col items-center gap-3.5" style={{ padding: "72px 48px 32px" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/relic/shield-bronze-lg.png" alt="" style={{ width: 96, height: 96, borderRadius: "50%", border: `1px solid ${INK}` }} />
          <div className="font-blueprint font-bold leading-none" style={{ fontSize: 72, color: INK, letterSpacing: "0.06em" }}>RELIC</div>
          <div className="font-blueprint uppercase font-bold" style={{ fontSize: 12, color: MUTED, letterSpacing: "0.26em" }}>Architectural Furnishings &amp; Objects</div>
        </div>

        {/* Image */}
        <div className="flex justify-center" style={{ padding: "32px 48px 0" }}>
          {coverImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={coverImage}
              alt={project.project_name}
              style={{ maxWidth: "100%", maxHeight: 520, objectFit: "contain", border: `1px solid ${BORDER}` }}
            />
          ) : (
            <div className="flex items-center justify-center" style={{ width: 640, height: 420, border: `1px dashed ${BORDER}` }}>
              <span className="font-blueprint font-bold uppercase" style={{ color: MUTED, fontSize: 12, letterSpacing: "0.3em" }}>Cover image</span>
            </div>
          )}
        </div>

        {/* Lower section — vertically centered between the image and the
            sheet bottom. */}
        <div className="flex flex-col items-center justify-center" style={{ flex: 1, padding: "0 48px", gap: 10 }}>
          <div className="font-blueprint font-bold uppercase" style={{ fontSize: 11, color: BRONZE, letterSpacing: "0.34em" }}>Proposal for</div>
          <div className="font-blueprint font-bold text-center leading-tight" style={{ fontSize: 48, color: INK, letterSpacing: "0.02em" }}>{project.project_name}</div>
          {project.client_name && (
            <div className="font-blueprint font-bold uppercase" style={{ fontSize: 13, color: MUTED, letterSpacing: "0.22em", marginTop: 6 }}>{project.client_name}</div>
          )}
        </div>
      </div>

      {/* Title bar */}
      <div className="flex items-center justify-between gap-4 px-8 py-3.5" style={{ background: BRONZE, color: "#fff" }}>
        <div className="font-blueprint font-bold text-lg tracking-wide">Proposal</div>
        <div className="inline-flex gap-[3px]" aria-label={proposalNum}>
          {numChars.map((c, i) => (
            <span
              key={i}
              className="font-blueprint font-bold text-center"
              style={{
                width: c === "-" ? 18 : 28,
                height: 36,
                lineHeight: "36px",
                fontSize: 22,
                background: "#ffffff",
                color: "#6b6a63",
              }}
            >{c}</span>
          ))}
        </div>
      </div>

      {/* Identity row */}
      <div className="flex items-center gap-4 px-10 py-5 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/relic/shield-bronze-lg.png" alt="" style={{ width: 54, height: 54, borderRadius: "50%", border: `1px solid ${INK}` }} />
        <div>
          <div className="font-blueprint font-bold leading-none" style={{ fontSize: 34, color: INK }}>RELIC</div>
          <div className="text-base mt-1" style={{ color: MUTED }}>Architectural Furnishings &amp; Objects</div>
        </div>
        <div className="ml-auto text-right">
          {profile.address && <div className="font-mono text-xs" style={{ color: MUTED }}>{profile.address}</div>}
          {addressLine2 && <div className="font-mono text-xs mt-0.5" style={{ color: MUTED }}>{addressLine2}</div>}
          {(profile.website || profile.phone) && (
            <div className="font-mono text-xs mt-0.5" style={{ color: MUTED }}>
              {profile.website}{profile.website && profile.phone ? " · " : ""}{profile.phone}
            </div>
          )}
        </div>
      </div>

      {/* Prepared For + Meta */}
      <div className="grid grid-cols-2 gap-7 px-10 py-6 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
        <div>
          <div className="font-blueprint font-bold uppercase text-[17px]" style={{ color: BRONZE, letterSpacing: "0.1em" }}>Prepared for</div>
          <div className="mt-2 font-semibold text-[17px]" style={{ color: INK }}>{project.client_name}</div>
          {project.company_name && <div className="text-[17px] mt-0.5" style={{ color: MUTED }}>{project.company_name}</div>}
          {project.client_email && <div className="font-mono text-base mt-1" style={{ color: MUTED }}>{project.client_email}</div>}
          {project.client_phone && <div className="font-mono text-base" style={{ color: MUTED }}>{project.client_phone}</div>}
        </div>
        <div>
          <div className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1.5 text-[17px]">
            <div className="text-right" style={{ color: MUTED }}>Prepared</div>
            <div className="font-mono" style={{ color: INK }}>{fmtDate(new Date().toISOString().split("T")[0])}</div>
            {validUntil && (<>
              <div className="text-right" style={{ color: MUTED }}>Valid until</div>
              <div className="font-mono" style={{ color: INK }}>{fmtDate(validUntil)}</div>
            </>)}
            {project.start_date && (<>
              <div className="text-right" style={{ color: MUTED }}>Est. start</div>
              <div className="font-mono" style={{ color: INK }}>{fmtDate(project.start_date)}</div>
            </>)}
            {project.due_date && (<>
              <div className="text-right" style={{ color: MUTED }}>Est. completion</div>
              <div className="font-mono" style={{ color: INK }}>{fmtDate(project.due_date)}</div>
            </>)}
          </div>
          <div className="mt-4" style={{ background: CREAM, border: `1px solid ${BRONZE}` }}>
            <div className="px-3.5 py-3 flex justify-between items-baseline">
              <div className="font-blueprint font-bold uppercase text-[18px]" style={{ color: BRONZE, letterSpacing: "0.08em" }}>Quoted amount</div>
              <div className="font-mono font-bold text-lg" style={{ color: INK }}>{money(displayTotal)}</div>
            </div>
            {project.proposal_deposit_percent != null && project.proposal_deposit_percent > 0 && project.proposal_deposit_percent < 100 && (
              <div className="font-blueprint px-3.5 pb-3 pt-2 text-[11px] leading-snug" style={{ color: MUTED, borderTop: `1px solid ${BORDER}` }}>
                <div className="whitespace-nowrap">
                  <span className="font-bold" style={{ color: INK }}>{money(Math.round(displayTotal * project.proposal_deposit_percent) / 100)}</span>{" "}
                  deposit ({project.proposal_deposit_percent}%) due immediately to schedule
                </div>
                <div className="whitespace-nowrap">
                  <span className="font-bold" style={{ color: INK }}>{money(Math.round(displayTotal * (100 - project.proposal_deposit_percent)) / 100)}</span>{" "}
                  balance due on completion, prior to delivery
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Project */}
      <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
        <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>Project</div>
      </div>
      <div className="px-10 py-6 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
        <div className="font-semibold text-[17px]" style={{ color: INK }}>{project.project_name}</div>
        {project.project_description && (
          <p className="text-[17px] mt-2 leading-relaxed whitespace-pre-wrap" style={{ color: INK }}>{project.project_description}</p>
        )}
        {project.timeline && <p className="text-base mt-3" style={{ color: MUTED }}>Timeline: {project.timeline}</p>}
      </div>

      {/* Highlights */}
      {highlights.length > 0 && (<>
        <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
          <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>Project highlights</div>
        </div>
        <div className="px-10 py-6 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:grid-cols-2">
            {highlights.map((h, i) => (
              <div key={i} className="pl-4 py-1" style={{ borderLeft: `3px solid ${BRONZE}` }}>
                <div className="font-semibold text-base mb-1" style={{ color: INK }}>{h.title}</div>
                <p className="text-[17px] leading-relaxed whitespace-pre-wrap" style={{ color: MUTED }}>{h.body}</p>
              </div>
            ))}
          </div>
        </div>
      </>)}

      {/* Scope of Work */}
      {proposalScope && (<>
        <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
          <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>Scope of work</div>
        </div>
        <div className="px-10 py-6 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
          <p className="text-[17px] leading-relaxed whitespace-pre-wrap" style={{ color: INK }}>{proposalScope}</p>
        </div>
      </>)}

      {/* What's included — services only, no per-line pricing (RELIC rule) */}
      {costItems.length > 0 && (<>
        <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
          <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>What&rsquo;s included</div>
        </div>
        <div className="px-10 pb-3 print:px-8">
          {costItems.map((item, i) => (
            <div key={i} className="py-3.5" style={{ borderBottom: i === costItems.length - 1 ? "none" : `1px solid ${BORDER}` }}>
              <div className="font-semibold" style={{ color: INK }}>{item.description || "—"}</div>
            </div>
          ))}
        </div>

        {/* Totals block — Total + optional Deposit / Balance due at completion */}
        {costSection?.show_total !== false && (
          <div className="flex justify-end px-10 py-6 print:px-8" style={{ borderTop: `1px solid ${BORDER}` }}>
            <div style={{ width: 320 }} className="text-[17px]">
              <div className="flex justify-between pt-1 font-bold" style={{ color: INK }}>
                <span>Total</span>
                <span className="font-mono">{money(costTotal)}</span>
              </div>
              {deposit > 0 && (
                <>
                  <div className="flex justify-between pt-2.5 mt-1.5" style={{ borderTop: `1px solid ${BORDER}`, color: MUTED }}>
                    <span>Deposit due</span>
                    <span className="font-mono" style={{ color: INK }}>{money(deposit)}</span>
                  </div>
                  <div className="flex justify-between py-1" style={{ color: MUTED }}>
                    <span>Balance due at completion</span>
                    <span className="font-mono">{money(balanceAtCompletion)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between items-baseline px-3.5 py-2.5 mt-2.5" style={{ background: CREAM, border: `1px solid ${BRONZE}` }}>
                <span className="font-blueprint font-bold uppercase text-[18px]" style={{ color: BRONZE, letterSpacing: "0.08em" }}>Quoted amount</span>
                <span className="font-mono font-bold text-base" style={{ color: INK }}>{money(costTotal)}</span>
              </div>
            </div>
          </div>
        )}
      </>)}

      {/* Gallery — drop any empty/blank entries so a failed upload doesn't
          leave a ghost grid cell in the client's proposal. */}
      {proposalImages.filter(Boolean).length > 0 && (<>
        <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
          <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>Gallery</div>
        </div>
        <div className="px-10 py-6 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 print:grid-cols-3">
            {proposalImages.filter(Boolean).map((url, i) => (
              // Wrap each tile so we can show a tiny inline diagnostic when
              // the URL fails to load (broken link, private bucket). Prod
              // users just see the image; a broken one shows the URL text
              // so Garrett can click it and see what Supabase said.
              <div key={i} style={{ border: `1px solid ${BORDER}`, background: "#fafaf9" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt=""
                  className="w-full aspect-video object-cover"
                  onError={(e) => {
                    const img = e.currentTarget;
                    img.style.display = "none";
                    const parent = img.parentElement;
                    if (parent && !parent.querySelector("[data-img-err]")) {
                      const note = document.createElement("div");
                      note.setAttribute("data-img-err", "");
                      note.style.cssText = "padding:10px;font-family:'Courier New',monospace;font-size:10px;color:#b22;word-break:break-all;line-height:1.5;";
                      note.textContent = `⚠ Image failed to load:\n${url || "(empty URL)"}`;
                      parent.appendChild(note);
                    }
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      </>)}

      {/* Final drawing (Phase 2) */}
      {project.proposal_final_drawing_url && (<>
        <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
          <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>Final drawing</div>
        </div>
        <div className="px-10 py-6 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={project.proposal_final_drawing_url} alt="Final drawing" className="w-full" style={{ border: `1px solid ${BORDER}` }} />
        </div>
      </>)}

      {/* Schedule (Phase 2) */}
      {project.proposal_schedule?.items && project.proposal_schedule.items.length > 0 && project.proposal_schedule?.included !== false && (<>
        <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
          <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>Schedule</div>
        </div>
        <div className="px-10 py-4 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
          <table className="w-full">
            <tbody>
              {project.proposal_schedule.items.filter((s) => s.phase || s.timing).map((s, i, arr) => (
                <tr key={i} style={{ borderBottom: i === arr.length - 1 ? undefined : `1px solid ${BORDER}` }}>
                  <td className="py-2.5 text-base font-semibold" style={{ color: INK }}>{s.phase || ""}</td>
                  <td className="py-2.5 text-base text-right font-mono" style={{ color: MUTED }}>{s.timing || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}

      {/* Documents (Phase 2) */}
      {project.proposal_documents && project.proposal_documents.filter((d) => d && d.url).length > 0 && (<>
        <div className="px-10 py-2.5 print:px-8" style={{ background: BRONZE }}>
          <div className="font-blueprint font-bold uppercase text-base tracking-widest" style={{ color: "#fff" }}>Attachments</div>
        </div>
        <div className="px-10 py-4 print:px-8 space-y-2" style={{ borderBottom: `1px solid ${BORDER}` }}>
          {project.proposal_documents.filter((d) => d && d.url).map((d, i) => (
            <a key={i} href={d.url} className="block text-base no-underline" style={{ color: BRONZE }}>
              {d.name || "Document"}
            </a>
          ))}
        </div>
      </>)}

      {/* Client notes (Phase 2) */}
      {project.proposal_notes && (
        <div className="px-10 pt-5 pb-5 print:px-8" style={{ borderTop: `1px solid ${BORDER}` }}>
          <div className="font-blueprint font-bold uppercase text-[13px] mb-2" style={{ color: BRONZE, letterSpacing: "0.1em" }}>Notes</div>
          <p className="text-[13px] whitespace-pre-wrap leading-relaxed" style={{ color: INK }}>{project.proposal_notes}</p>
        </div>
      )}

      {/* Terms — per-proposal override wins, else business default */}
      {(project.proposal_terms || biz.terms_text) && (
        <div className="px-10 pt-5 pb-6 print:px-8" style={{ borderTop: `1px solid ${BORDER}` }}>
          <div className="font-blueprint font-bold uppercase text-[13px] mb-2" style={{ color: BRONZE, letterSpacing: "0.1em" }}>Terms</div>
          <p className="text-[11.5px] whitespace-pre-wrap leading-relaxed" style={{ color: MUTED }}>{project.proposal_terms || biz.terms_text}</p>
        </div>
      )}

      {/* Per-proposal specialty amendment — bronze callout directly above the
          signature so the client reads it as part of what they're signing. */}
      {project.proposal_amendment && (
        <div className="px-10 pt-5 pb-5 print:px-8" style={{ borderTop: `1px solid ${BORDER}`, background: CREAM }}>
          <div className="font-blueprint font-bold uppercase text-[13px] mb-2" style={{ color: BRONZE, letterSpacing: "0.1em" }}>Amendment</div>
          <div className="px-4 py-3 text-[13px] whitespace-pre-wrap leading-relaxed" style={{ color: INK, borderLeft: `3px solid ${BRONZE}`, background: "#fff" }}>
            {project.proposal_amendment}
          </div>
        </div>
      )}

      {/* Approve & Pay — virtual sign-off. The client types their name
          (that's the e-signature) and clicks Approve, which marks the
          proposal approved and pulls the deposit in the same transaction.
          In Axiom's own preview the fields are inert for demo only; the
          live client-facing page passes a real handler. When the proposal
          is already approved, the sign-off collapses to a stamped
          confirmation. */}
      <div className="px-10 pt-6 pb-10 print:px-8 print:break-before-page" style={{ borderTop: `1px solid ${BRONZE}`, background: CREAM }}>
        {project.proposal_status === "approved" && project.proposal_approved_at ? (
          <div>
            <div className="font-blueprint font-bold uppercase text-[14px] mb-2" style={{ color: BRONZE, letterSpacing: "0.12em" }}>Approved</div>
            <div className="text-[14px]" style={{ color: INK }}>
              Signed by <strong>{project.client_name || "Client"}</strong> on {fmtDate(project.proposal_approved_at.split("T")[0])}.
            </div>
            <div className="text-[12px] mt-1.5" style={{ color: MUTED }}>
              Deposit charged in the same transaction. Project is scheduled and queued for production.
            </div>
          </div>
        ) : (
          <>
            <div className="font-blueprint font-bold uppercase text-[14px] mb-3" style={{ color: BRONZE, letterSpacing: "0.12em" }}>Approve &amp; Pay Deposit</div>
            <p className="text-[12.5px] leading-relaxed mb-5" style={{ color: INK }}>
              Typing your full legal name below is your electronic signature. It accepts the scope,
              pricing, schedule, and terms of this proposal and authorizes RELIC to charge the
              deposit shown in the Quoted Amount block above. On submit, you&apos;ll be taken
              straight to payment — approval and deposit happen in one step.
            </p>
            <div className="grid grid-cols-[1.4fr_auto] gap-3 items-end">
              <div>
                <label className="font-blueprint font-bold uppercase text-[10px]" style={{ color: MUTED, letterSpacing: "0.22em" }}>Your full legal name</label>
                <input
                  type="text"
                  defaultValue={project.client_name || ""}
                  placeholder="Jane A. Smith"
                  disabled
                  className="w-full mt-1 bg-white px-3 py-2.5 text-[15px] font-mono disabled:opacity-60"
                  style={{ border: `1px solid ${BORDER}`, color: INK }}
                />
              </div>
              <button
                type="button"
                disabled
                className="font-blueprint font-bold uppercase text-[13px] px-6 py-3 disabled:opacity-60"
                style={{ background: BRONZE, color: "#fff", letterSpacing: "0.14em", border: `1px solid ${BRONZE}` }}
              >
                Approve &amp; Pay &rarr;
              </button>
            </div>
            <div className="text-[11px] mt-3" style={{ color: MUTED }}>
              Preview — on the client&apos;s own view these fields are live and charge the deposit through Stripe on submit.
            </div>
          </>
        )}
      </div>

      {/* Footer */}
      <div className="px-10 py-3.5 print:px-8 flex justify-between items-center text-base" style={{ background: CREAM, borderTop: `1px solid ${BORDER}`, color: MUTED }}>
        <div>Thank you — RELIC</div>
        <div className="font-mono">{profile.website || "relicbuilt.com"}</div>
      </div>
    </div>
  );
}
