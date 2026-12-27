"use client";

import { useEffect, useState, useCallback, useRef, type DragEvent } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { logActivity } from "@/lib/activity";
import { useAuth } from "@/components/axiom/AuthProvider";
import { useAxiomRole } from "@/components/axiom/useAxiomRole";
import { useEntity } from "@/components/axiom/EntityProvider";
import ClaudeEstimatePanel from "@/components/axiom/relic/ClaudeEstimatePanel";
import { diffEstimate } from "@/lib/estimate-diff";
import StatusChip, { toneFor } from "@/components/axiom/relic/StatusChip";
import { proposalBiz } from "@/lib/entity-profile";
import { useAutosave } from "@/components/axiom/useAutosave";
import { persistEstimate, deleteEstimateById } from "@/lib/estimate-actions";
import { createEstimateFromQuoteRequest } from "@/lib/estimate-from-work-order";
import { Estimate, EstimateLineItem, EstimateLaborItem, CustomWork, Customer, Vendor, CatalogItem, ProposalHighlight, ProposalScope, ProposalScheduleItem, ProposalDocument, SalesNote, WallflowerWorkOrder } from "@/types/axiom";
import Button from "@/components/ui/Button";
import SaveButton from "@/components/ui/SaveButton";
import DateField from "@/components/ui/DateField";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { generateEstimateProposalHtml, generateMasterProposalHtml, composeClientAddress, type MasterProposalBuild } from "@/lib/proposal-html";
import RecordNotesPanel from "@/components/axiom/RecordNotesPanel";
import { fuzzyRank } from "@/lib/fuzzy-match";
import { Plus, Trash2, X, ChevronDown, ChevronRight, ChevronLeft, CheckCircle2, Search, Package, MessageSquare, Send, Loader2, Sparkles, Hammer, ExternalLink, RefreshCw, Copy, FileText, Paperclip, Layers, List, Eye, FileUp, Lock } from "lucide-react";
import { parseEstimateFile } from "@/lib/estimate-import";
import { useRouter } from "next/navigation";
import { authedFetch, openAuditTrail } from "@/lib/authed-fetch";

const STATUS_STYLES: Record<Estimate["status"], { text: string; bg: string; border: string }> = {
  draft: { text: "text-amber-300", bg: "bg-amber-400/15", border: "border-amber-400/40" },
  sent: { text: "text-blue-400", bg: "bg-blue-400/15", border: "border-blue-400/40" },
  accepted: { text: "text-green-400", bg: "bg-green-500/15", border: "border-green-500/40" },
  rejected: { text: "text-red-400", bg: "bg-red-500/15", border: "border-red-500/40" },
};

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function pct(n: number) {
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

// Dedupe catalog items by SKU (falling back to description); first wins, so a
// vendor's own catalog entry takes precedence over the generic product row.
function dedupeCatalog(items: CatalogItem[]): CatalogItem[] {
  const seen = new Set<string>();
  const out: CatalogItem[] = [];
  for (const c of items) {
    const key = c.item_number?.toLowerCase() || c.description.toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

function calcTotals(est: Pick<Estimate, "line_items" | "labor_items" | "markup_percent" | "adjustment">) {
  const materialTotal = est.line_items.reduce((s, li) => s + (li.quantity || 0) * (li.unit_price || 0), 0);
  const laborTotal = est.labor_items.reduce((s, l) => s + (l.cost || 0), 0);
  const subtotal = materialTotal + laborTotal;
  const markupAmount = subtotal * ((est.markup_percent || 0) / 100);
  const total = subtotal + markupAmount + (est.adjustment || 0);
  return { materialTotal, laborTotal, subtotal, markupAmount, total };
}

// ── Customer / Company search dropdown ──────────────────────────────────

type SearchResult = {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  // For customer rows, the company they work at (if any) — shown next to the
  // name in the dropdown so the user can disambiguate "John at Acme" from
  // "John at Other Co" without leaving the picker.
  company_name?: string;
  type: "customer" | "company";
};

// Inline badge that resolves the parent project name and links back to it.
// Shown on a change order estimate so the team always knows the scope context.
function ChangeOrderBadge({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    axiom.from("custom_work").select("project_name").eq("id", projectId).single().then(({ data }) => {
      if (data?.project_name) setName(data.project_name);
    });
  }, [projectId]);
  return (
    <button
      onClick={() => router.push("/axiom/projects")}
      title="Click to view the parent project"
      className="text-xs px-2.5 py-1 border border-purple-400/40 bg-purple-400/10 text-purple-300 hover:bg-purple-400/20 transition-colors"
    >
      Change Order for: <strong className="text-purple-200">{name || "…"}</strong>
    </button>
  );
}

function CustomerSearch({ onSelect, initialName }: { onSelect: (c: SearchResult) => void; initialName?: string }) {
  const { entity } = useEntity();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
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

  const [searchError, setSearchError] = useState(false);

  async function search(q: string) {
    setQuery(q);
    if (!q.trim()) { setResults([]); setOpen(false); setSearchError(false); return; }
    // Most clients are individual contacts who happen to work at a company,
    // so we lead with customers — matched by their own name OR their cached
    // company_name (so typing "Acme" still surfaces every contact at Acme).
    // Companies appear at the bottom as a fallback for the rarer case where
    // the user wants to pick the company directly.
    //
    // Two parallel ilike queries instead of one .or() — PostgREST's .or()
    // can swallow rows where one side of the filter references a column
    // that's NULL (e.g. individual customers with no linked company_name),
    // which previously hid every newly-added individual customer from the
    // search. Running them separately and de-duping by id sidesteps that.
    const trimmed = q.trim().replace(/[%,]/g, "");
    try {
      const [byName, byCompany, companiesRes] = await Promise.all([
        axiom.from("customers").select("id,name,email,phone,company_name").eq("entity", entity).ilike("name", `%${trimmed}%`).limit(8),
        axiom.from("customers").select("id,name,email,phone,company_name").eq("entity", entity).ilike("company_name", `%${trimmed}%`).limit(8),
        axiom.from("companies").select("id,name,phone").eq("entity", entity).ilike("name", `%${trimmed}%`).limit(4),
      ]);
      if (byName.error) console.error("[customer-search] byName failed:", byName.error);
      if (byCompany.error) console.error("[customer-search] byCompany failed:", byCompany.error);
      if (companiesRes.error) console.error("[customer-search] companies failed:", companiesRes.error);

      const seenCustomerIds = new Set<string>();
      const customerRows = [...(byName.data || []), ...(byCompany.data || [])].filter((c) => {
        if (!c?.id || seenCustomerIds.has(c.id)) return false;
        seenCustomerIds.add(c.id);
        return true;
      });
      const merged: SearchResult[] = [
        ...customerRows.map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email || "",
          phone: c.phone || "",
          company_name: c.company_name || "",
          type: "customer" as const,
        })),
        ...((companiesRes.data || []).map((co) => ({
          id: co.id,
          name: co.name,
          email: "",
          phone: co.phone || "",
          type: "company" as const,
        }))),
      ];
      setResults(merged);
      setSearchError(false);
      setOpen(true);
    } catch (err) {
      // Unhandled rejection — most commonly a flaky fetch on iPad/cellular.
      // Surface this in the dropdown so the user knows it isn't "no match";
      // it's a network/auth issue worth retrying.
      console.error("[customer-search] search threw:", err);
      setResults([]);
      setSearchError(true);
      setOpen(true);
    }
  }

  function pick(c: SearchResult) {
    setSelectedName(c.name);
    setQuery("");
    setOpen(false);
    onSelect(c);
  }

  return (
    <div ref={ref} className="relative">
      <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Customer</label>
      <div className="flex items-center gap-2">
        {selectedName ? (
          <span className="flex items-center gap-1 bg-accent/10 text-accent text-sm px-3 py-2 border border-accent/30 flex-1 truncate">
            {selectedName}
            <button
              onClick={() => { setSelectedName(""); onSelect({} as SearchResult); }}
              className="ml-1 hover:text-foreground"
            >
              <X size={12} />
            </button>
          </span>
        ) : (
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
            <input
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Search by contact name or company…"
              className="w-full bg-card border border-border pl-9 pr-4 py-3 text-foreground focus:outline-none focus:border-accent"
              style={{ fontSize: 16 }}
            />
          </div>
        )}
      </div>
      {open && results.length > 0 && (
        <div className="absolute z-20 top-full left-0 right-0 bg-card border border-border shadow-lg mt-0.5 max-h-64 overflow-y-auto">
          {results.map((c) => (
            <button
              key={`${c.type}-${c.id}`}
              onMouseDown={() => pick(c)}
              className="w-full text-left px-4 py-2.5 text-sm hover:bg-background flex items-center justify-between gap-3"
            >
              <span className="min-w-0 flex-1 truncate">
                <span className="text-foreground">{c.name}</span>
                {c.type === "customer" && c.company_name && (
                  <span className="text-muted ml-1.5">— {c.company_name}</span>
                )}
                {c.type === "company" && (
                  <span className="text-blue-400 text-[10px] ml-2 uppercase tracking-wider">Company</span>
                )}
              </span>
              <span className="text-xs text-muted shrink-0 truncate max-w-[40%]">{c.email || c.phone || ""}</span>
            </button>
          ))}
        </div>
      )}
      {open && searchError && (
        <div className="absolute z-20 top-full left-0 right-0 bg-card border border-red-500/40 mt-0.5 px-4 py-3 text-sm text-red-400">
          Search failed — check your connection and try again.
        </div>
      )}
      {open && !searchError && results.length === 0 && query && (
        <div className="absolute z-20 top-full left-0 right-0 bg-card border border-border mt-0.5 px-4 py-3 text-sm text-muted">
          No results — <a href="/axiom/customers" className="text-accent underline">add a customer</a>
        </div>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────

export default function EstimatorPage() {
  const { userEmail } = useAuth();
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [selected, setSelected] = useState<Estimate | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [wizardEstimate, setWizardEstimate] = useState<Estimate | null>(null);
  // Working = anything still in the funnel (draft / sent / rejected / etc).
  // Accepted = the client signed off, so we get it out of the day-to-day list.
  const [tab, setTab] = useState<"working" | "accepted" | "archive">("working");
  const { isSuperAdmin } = useAxiomRole(); // Archive is super-admin only
  const { entity } = useEntity();
  // Master projects (id → name) so the list can group builds under their
  // parent. Loaded separately from estimates so names resolve for the tree.
  const [masters, setMasters] = useState<{ id: string; name: string }[]>([]);
  // Left-panel layout prefs — grouped tree vs flat list, and whether the
  // whole panel is collapsed to a rail. Both remembered per browser.
  const [listView, setListView] = useState<"flat" | "tree">("tree");
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const { data } = await axiom.from("estimates").select("*").eq("entity", entity).order("created_at", { ascending: false });
    if (data) setEstimates(data);
  }, [entity]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    axiom.from("master_projects").select("id, name").eq("entity", entity).then(({ data }) => { if (data) setMasters(data); });
  }, [entity]);

  // Restore / persist the panel prefs.
  useEffect(() => {
    try {
      const v = localStorage.getItem("estimator:listView");
      if (v === "flat" || v === "tree") setListView(v);
      if (localStorage.getItem("estimator:panelCollapsed") === "1") setPanelCollapsed(true);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => { try { localStorage.setItem("estimator:listView", listView); } catch { /* ignore */ } }, [listView]);
  useEffect(() => { try { localStorage.setItem("estimator:panelCollapsed", panelCollapsed ? "1" : "0"); } catch { /* ignore */ } }, [panelCollapsed]);

  // Deep-link: open a specific estimate when arrived via ?id= (e.g. a build
  // clicked from a Master Project). Read client-side to avoid a Suspense
  // boundary requirement from useSearchParams; select once.
  const deepLinkedRef = useRef(false);
  useEffect(() => {
    if (deepLinkedRef.current || estimates.length === 0) return;
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) return;
    const match = estimates.find((e) => e.id === id);
    if (match) { setSelected(match); deepLinkedRef.current = true; }
  }, [estimates]);

  // Working = anything still in the funnel that hasn't reached a terminal
  // state. Accepted + rejected are both terminal — accepted gets its own
  // tab so it stays easy to find for post-signature work, and rejected
  // goes to the Archive tab so it stops cluttering the day-to-day list.
  const workingEstimates = estimates.filter((e) => e.status !== "accepted" && e.status !== "rejected");
  const acceptedEstimates = estimates.filter((e) => e.status === "accepted");
  const archivedEstimates = estimates.filter((e) => e.status === "rejected");
  const visibleEstimates =
    tab === "working" ? workingEstimates
    : tab === "accepted" ? acceptedEstimates
    : archivedEstimates;

  async function createEstimate(form: { project_name: string; client_name: string; customer_id: string; change_order_for_id?: string }, opts?: { guided?: boolean }) {
    const year = new Date().getFullYear();
    const isChangeOrder = !!form.change_order_for_id;
    const prefix = isChangeOrder ? "CO" : "EST";

    // Next number from the GLOBAL max (server-side, service role) so it never
    // collides with another company's estimate in the shared table. Falls back
    // to a tenant-scoped guess only if the endpoint is unreachable.
    async function nextNumber(): Promise<string> {
      try {
        const res = await authedFetch(`/api/next-estimate-number?prefix=${prefix}&year=${year}`);
        if (res.ok) {
          const j = await res.json();
          if (j?.estimate_number) return j.estimate_number as string;
        }
      } catch { /* fall through */ }
      const { data: latest } = await axiom.from("estimates").select("estimate_number")
        .like("estimate_number", `${prefix}-${year}-%`).order("estimate_number", { ascending: false }).limit(1).maybeSingle();
      const n = latest?.estimate_number ? parseInt(latest.estimate_number.split("-").pop() || "0", 10) : 0;
      return `${prefix}-${year}-${String(n + 1).padStart(4, "0")}`;
    }

    let data: Estimate | null = null;
    let lastErr: { message?: string } | null = null;
    // Retry only on a number collision (a concurrent create grabbed it first).
    for (let attempt = 0; attempt < 4 && !data; attempt++) {
      const estimate_number = await nextNumber();
      const res = await axiom.from("estimates").insert({
        entity,
        estimate_number,
        project_name: form.project_name || "Untitled estimate",
        client_name: form.client_name,
        customer_id: form.customer_id || null,
        change_order_for_id: form.change_order_for_id || null,
        status: "draft",
        line_items: [],
        labor_items: [],
        markup_percent: 0,
      }).select().single();
      if (res.data) { data = res.data as Estimate; break; }
      lastErr = res.error;
      if (!res.error || !/duplicate key|unique constraint/i.test(res.error.message || "")) break;
    }
    if (!data) {
      console.error("[estimator] create failed:", lastErr);
      alert(
        `Couldn't create the estimate.\n\n${lastErr?.message
          || "The server returned no row — your login session may have expired. Sign out (bottom-left) and back in, then try again."}`,
      );
      return;
    }
    await logActivity({ action: "created", entity: "estimate", entity_id: data.id, label: `Created estimate ${data.estimate_number}`, user_name: userEmail });
    load();
    if (opts?.guided) setWizardEstimate(data); else setSelected(data);
    setShowCreate(false);
  }

  // Start an estimate from a Nexus quote request: create + link it (same as the
  // Nexus Intake board's Build Estimate), then open it here to price.
  async function createFromQuoteRequest(wo: WallflowerWorkOrder) {
    const res = await createEstimateFromQuoteRequest(wo, { entity, userEmail });
    if (!res) return;
    await load();
    const { data } = await axiom.from("estimates").select("*").eq("id", res.id).single();
    if (data) setSelected(data);
    setShowCreate(false);
  }

  async function updateEstimate(id: string, updates: Partial<Estimate>) {
    await persistEstimate(id, updates, userEmail);
    load();
    if (selected?.id === id) setSelected((prev) => prev ? { ...prev, ...updates } : prev);
  }

  async function deleteEstimate(id: string) {
    await deleteEstimateById(id, userEmail);
    setSelected(null);
    load();
  }

  const masterName = (id?: string | null) => masters.find((m) => m.id === id)?.name || "Master project";
  function toggleGroup(id: string) {
    setClosedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // Build the master-project groups for the current tab. Masters appear in the
  // order their first build shows in the list; estimates with no master fall
  // into a plain list rendered under the groups.
  const masterOrder: string[] = [];
  const byMaster = new Map<string, Estimate[]>();
  const ungrouped: Estimate[] = [];
  for (const est of visibleEstimates) {
    const mid = est.master_project_id;
    if (mid) {
      if (!byMaster.has(mid)) { byMaster.set(mid, []); masterOrder.push(mid); }
      byMaster.get(mid)!.push(est);
    } else {
      ungrouped.push(est);
    }
  }

  // One estimate card — shared by both the flat list and the tree.
  const renderCard = (est: Estimate) => {
    const { total } = calcTotals(est);
    const active = selected?.id === est.id;
    return (
      <div
        key={est.id}
        onClick={() => setSelected(est)}
        className={cn(
          "bg-card border border-border p-3 cursor-pointer transition-colors",
          active ? "border-accent" : "hover:border-accent/40"
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium text-sm truncate">{est.project_name || "—"}</p>
            <p className="text-muted text-xs font-mono">{est.estimate_number}</p>
            {est.client_name && <p className="text-muted text-xs truncate">{est.client_name}</p>}
          </div>
          <div className="text-right flex-shrink-0">
            <p className="text-accent text-sm font-mono">{money(total)}</p>
            <StatusChip
              tone={toneFor(est.status).tone}
              fallback={
                <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 border ${STATUS_STYLES[est.status].text} ${STATUS_STYLES[est.status].bg} ${STATUS_STYLES[est.status].border}`}>
                  {est.status}
                </span>
              }
            >
              {toneFor(est.status).label}
            </StatusChip>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex gap-6 h-[calc(100vh-8rem)]">
      {/* Left — collapsed rail */}
      {panelCollapsed && (
        <div className="w-12 flex-shrink-0 flex flex-col items-center gap-4 pt-1">
          <button
            onClick={() => setPanelCollapsed(false)}
            className="w-8 h-8 border border-border rounded-lg text-muted hover:text-foreground hover:border-accent/50 flex items-center justify-center transition-colors"
            title="Expand estimate list"
            aria-label="Expand estimate list"
          >
            <ChevronRight size={16} />
          </button>
          <Button size="sm" onClick={() => setShowCreate(true)} className="!px-0 !w-8 !h-8" title="New estimate">
            <Plus size={14} />
          </Button>
          <span className="[writing-mode:vertical-rl] text-[11px] uppercase tracking-[0.2em] text-muted mt-1 select-none">
            Estimates · {visibleEstimates.length}
          </span>
        </div>
      )}
      {/* Left — list */}
      <div className={cn("w-72 flex-shrink-0 flex-col", panelCollapsed ? "hidden" : "flex")}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-2xl font-heading font-bold">Estimator</h1>
            <p className="text-muted text-sm mt-0.5">{visibleEstimates.length} estimates</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="sm" onClick={() => setShowCreate(true)}>
              <Plus size={14} className="mr-1" /> New
            </Button>
            <button
              onClick={() => setPanelCollapsed(true)}
              className="w-8 h-8 border border-border rounded-lg text-muted hover:text-foreground hover:border-accent/50 flex items-center justify-center transition-colors flex-shrink-0"
              title="Collapse list"
              aria-label="Collapse estimate list"
            >
              <ChevronLeft size={16} />
            </button>
          </div>
        </div>
        <div className="flex border-b border-border mb-3 text-[11px] uppercase tracking-wider">
          <button
            onClick={() => {
              setTab("working");
              // Clear the selection if it belongs to a different tab so the
              // detail pane doesn't show something missing from the list.
              if (selected && (selected.status === "accepted" || selected.status === "rejected")) setSelected(null);
            }}
            className={cn(
              "flex-1 py-2 transition-colors",
              tab === "working" ? "text-foreground border-b-2 border-accent -mb-px" : "text-muted hover:text-foreground"
            )}
          >
            Working <span className="text-muted ml-1">({workingEstimates.length})</span>
          </button>
          <button
            onClick={() => {
              setTab("accepted");
              if (selected && selected.status !== "accepted") setSelected(null);
            }}
            className={cn(
              "flex-1 py-2 transition-colors",
              tab === "accepted" ? "text-foreground border-b-2 border-accent -mb-px" : "text-muted hover:text-foreground"
            )}
          >
            Accepted <span className="text-muted ml-1">({acceptedEstimates.length})</span>
          </button>
          {isSuperAdmin && (
            <button
              onClick={() => {
                setTab("archive");
                if (selected && selected.status !== "rejected") setSelected(null);
              }}
              className={cn(
                "flex-1 py-2 transition-colors",
                tab === "archive" ? "text-foreground border-b-2 border-accent -mb-px" : "text-muted hover:text-foreground"
              )}
            >
              Archive <span className="text-muted ml-1">({archivedEstimates.length})</span>
            </button>
          )}
        </div>
        {/* View toggle — group builds under their master project, or a flat list */}
        <div className="flex items-center gap-1 mb-3 text-[11px]">
          <button
            onClick={() => setListView("tree")}
            className={cn("flex items-center gap-1 px-2 py-1 border rounded-lg transition-colors",
              listView === "tree" ? "border-accent/50 bg-accent/10 text-accent" : "border-border text-muted hover:text-foreground")}
            title="Group by master project"
          >
            <Layers size={12} /> Tree
          </button>
          <button
            onClick={() => setListView("flat")}
            className={cn("flex items-center gap-1 px-2 py-1 border rounded-lg transition-colors",
              listView === "flat" ? "border-accent/50 bg-accent/10 text-accent" : "border-border text-muted hover:text-foreground")}
            title="Flat list"
          >
            <List size={12} /> Flat
          </button>
        </div>
        <div className="flex-1 overflow-y-auto space-y-2">
          {visibleEstimates.length === 0 && (
            <p className="text-muted text-sm">
              {tab === "working" ? "No estimates yet."
                : tab === "accepted" ? "No accepted estimates yet."
                : "No archived estimates yet. Rejected estimates land here."}
            </p>
          )}

          {listView === "flat" && visibleEstimates.map(renderCard)}

          {listView === "tree" && (
            <>
              {masterOrder.map((mid) => {
                const kids = byMaster.get(mid)!;
                const groupTotal = kids.reduce((s, e) => s + calcTotals(e).total, 0);
                const closed = closedGroups.has(mid);
                return (
                  <div key={mid} className="space-y-2">
                    <button
                      onClick={() => toggleGroup(mid)}
                      className="w-full flex items-center gap-1.5 px-2 py-1.5 border border-border/70 rounded-lg bg-accent/[0.04] hover:border-accent/40 transition-colors text-left"
                    >
                      {closed ? <ChevronRight size={13} className="text-muted flex-shrink-0" /> : <ChevronDown size={13} className="text-muted flex-shrink-0" />}
                      <Layers size={12} className="text-accent flex-shrink-0" />
                      <span className="text-xs font-semibold truncate flex-1 min-w-0">{masterName(mid)}
                        <span className="text-[10px] text-muted font-normal ml-1">· {kids.length} {kids.length === 1 ? "build" : "builds"}</span>
                      </span>
                      <span className="text-[11px] font-mono text-accent flex-shrink-0">{money(groupTotal)}</span>
                    </button>
                    {!closed && (
                      <div className="pl-3 border-l border-border/50 ml-2 space-y-2">
                        {kids.map(renderCard)}
                      </div>
                    )}
                  </div>
                );
              })}
              {ungrouped.length > 0 && (
                <>
                  {masterOrder.length > 0 && (
                    <p className="text-[10px] uppercase tracking-wider text-muted/70 px-1 pt-1">No master project</p>
                  )}
                  {ungrouped.map(renderCard)}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Right — detail */}
      <div className="flex-1 overflow-y-auto">
        {!selected ? (
          <div className="h-full flex items-center justify-center text-muted text-sm">
            Select an estimate or create a new one
          </div>
        ) : (
          <EstimateDetail
            key={selected.id}
            estimate={selected}
            onUpdate={(u) => updateEstimate(selected.id, u)}
            onDelete={() => deleteEstimate(selected.id)}
          />
        )}
      </div>

      {/* Create modal */}
      {showCreate && (
        <CreateModal
          onSubmit={createEstimate}
          onGuided={(f) => createEstimate(f, { guided: true })}
          onPickQuoteRequest={createFromQuoteRequest}
          onClose={() => setShowCreate(false)}
        />
      )}
      {wizardEstimate && (
        <GuidedEstimateWizard
          estimate={wizardEstimate}
          onClose={() => { setWizardEstimate(null); load(); }}
          onFinish={async (id) => {
            const { data } = await axiom.from("estimates").select("*").eq("id", id).single();
            setWizardEstimate(null);
            if (data) setSelected(data as Estimate);
            load();
          }}
        />
      )}
    </div>
  );
}

// ── Create modal ──────────────────────────────────────────────

function CreateModal({ onSubmit, onGuided, onPickQuoteRequest, onClose }: {
  onSubmit: (f: { project_name: string; client_name: string; customer_id: string; change_order_for_id?: string }) => void;
  onGuided: (f: { project_name: string; client_name: string; customer_id: string; change_order_for_id?: string }) => void;
  onPickQuoteRequest: (wo: WallflowerWorkOrder) => void;
  onClose: () => void;
}) {
  const { entity, nexusConnected } = useEntity();
  const [form, setForm] = useState({ project_name: "", client_name: "", customer_id: "", change_order_for_id: "" });
  const [estimateType, setEstimateType] = useState<"new" | "change_order" | "quote_request">("new");
  const [activeProjects, setActiveProjects] = useState<Array<{ id: string; project_name: string; client_name?: string }>>([]);
  // Un-started Nexus quote requests (request_type quote_request, not yet estimated).
  const [quoteRequests, setQuoteRequests] = useState<WallflowerWorkOrder[]>([]);
  const [selectedWoId, setSelectedWoId] = useState("");

  // When the Customer pick is a company, we load the contacts at that company
  // here so the Contact field below can offer them as suggestions.
  const [companyContacts, setCompanyContacts] = useState<{ id: string; name: string; email?: string; phone?: string }[]>([]);
  const [contactSuggestions, setContactSuggestions] = useState<{ id: string; name: string; email?: string; phone?: string }[]>([]);
  const [showContactSuggestions, setShowContactSuggestions] = useState(false);
  const contactRef = useRef<HTMLDivElement>(null);

  // Close suggestions when the user clicks outside the Contact field
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (contactRef.current && !contactRef.current.contains(e.target as Node)) setShowContactSuggestions(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  // Load active projects for the change order picker
  useEffect(() => {
    if (estimateType !== "change_order") return;
    axiom
      .from("custom_work")
      .select("id,project_name,client_name")
      .eq("entity", entity)
      .in("status", ["new", "in_review", "quoted", "accepted", "in_progress"])
      .order("project_name")
      .then(({ data }) => {
        if (data) setActiveProjects(data as Array<{ id: string; project_name: string; client_name?: string }>);
      });
  }, [estimateType, entity]);

  // Load un-started quote requests for the picker.
  useEffect(() => {
    if (estimateType !== "quote_request") return;
    axiom
      .from("wallflower_work_orders")
      .select("*")
      .eq("request_type", "quote_request")
      .is("estimate_id", null)
      .not("status", "in", "(complete,cancelled)")
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        if (data) setQuoteRequests(data as WallflowerWorkOrder[]);
      });
  }, [estimateType]);

  // When user picks a project for a change order, auto-fill the project_name
  // and client_name so they don't have to retype
  useEffect(() => {
    if (estimateType !== "change_order" || !form.change_order_for_id) return;
    const proj = activeProjects.find((p) => p.id === form.change_order_for_id);
    if (proj) {
      setForm((f) => ({
        ...f,
        project_name: f.project_name || `Change Order — ${proj.project_name}`,
        client_name: f.client_name || proj.client_name || "",
      }));
    }
  }, [form.change_order_for_id, estimateType, activeProjects]);

  function handleCustomerSelect(c: SearchResult) {
    if (!c.id) {
      // Cleared: drop the customer link, the contact name, and any company
      // contacts we'd loaded for the suggestion list.
      setForm((f) => ({ ...f, customer_id: "", client_name: "" }));
      setCompanyContacts([]);
      setShowContactSuggestions(false);
    } else if (c.type === "company") {
      // Company picked: load the contacts at that company. If there's only
      // one, auto-pick them as the contact. With multiple, leave the Contact
      // field empty and let the user pick from the suggestion list as they
      // type.
      setForm((f) => ({ ...f, customer_id: "", client_name: "" }));
      axiom.from("customers")
        .select("id,name,email,phone")
        .eq("company_id", c.id)
        .order("name")
        .then(({ data }) => {
          const contacts = (data || []) as { id: string; name: string; email?: string; phone?: string }[];
          setCompanyContacts(contacts);
          if (contacts.length === 1) {
            const sole = contacts[0];
            setForm((f) => ({ ...f, customer_id: sole.id, client_name: sole.name }));
          }
        });
    } else {
      // Individual customer picked: link them and auto-fill the Contact field
      // with their name. They become the contact.
      setForm((f) => ({ ...f, customer_id: c.id, client_name: c.name }));
      setCompanyContacts([]);
      setShowContactSuggestions(false);
    }
  }

  function handleContactInput(v: string) {
    setForm((f) => ({ ...f, client_name: v }));
    if (v.trim() && companyContacts.length > 0) {
      const q = v.toLowerCase();
      const matches = companyContacts.filter((c) => c.name.toLowerCase().includes(q));
      setContactSuggestions(matches);
      setShowContactSuggestions(matches.length > 0);
    } else {
      setShowContactSuggestions(false);
    }
  }

  function pickContactSuggestion(c: { id: string; name: string; email?: string; phone?: string }) {
    setForm((f) => ({ ...f, customer_id: c.id, client_name: c.name }));
    setShowContactSuggestions(false);
  }

  function submit(guided = false) {
    // If the user typed a contact name without picking from the suggestion
    // dropdown, try to match it against the loaded company contacts (or the
    // company contact with that exact name). This way a typed-but-correct
    // name still gets the customer_id link, which the detail view's
    // auto-fill keys off.
    let resolvedId = form.customer_id;
    if (!resolvedId && form.client_name && companyContacts.length > 0) {
      const q = form.client_name.trim().toLowerCase();
      const exact = companyContacts.find((c) => c.name.toLowerCase() === q);
      const partial = exact || companyContacts.find((c) => c.name.toLowerCase().includes(q));
      if (partial) resolvedId = partial.id;
    }
    const payload = {
      project_name: form.project_name,
      client_name: form.client_name,
      customer_id: resolvedId,
      change_order_for_id: estimateType === "change_order" ? form.change_order_for_id : undefined,
    };
    if (guided) onGuided(payload); else onSubmit(payload);
  }

  const submitDisabled = !form.project_name || (estimateType === "change_order" && !form.change_order_for_id);

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-background border border-border p-6 w-full max-w-md">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-heading font-bold">New Estimate</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={18} /></button>
        </div>
        <div className="space-y-4">
          {/* Estimate type tabs */}
          <div>
            <label className="text-xs uppercase tracking-wider text-muted block mb-2">Type</label>
            <div className="flex gap-2">
              <button
                onClick={() => setEstimateType("new")}
                className={cn(
                  "flex-1 border px-4 py-2.5 text-sm transition-colors",
                  estimateType === "new" ? "border-accent bg-accent/10 text-accent" : "border-border text-muted hover:text-foreground"
                )}
              >
                New Project
              </button>
              <button
                onClick={() => setEstimateType("change_order")}
                className={cn(
                  "flex-1 border px-4 py-2.5 text-sm transition-colors",
                  estimateType === "change_order" ? "border-accent bg-accent/10 text-accent" : "border-border text-muted hover:text-foreground"
                )}
              >
                Change Order
              </button>
              {nexusConnected && (
                <button
                  onClick={() => setEstimateType("quote_request")}
                  className={cn(
                    "flex-1 border px-4 py-2.5 text-sm transition-colors",
                    estimateType === "quote_request" ? "border-accent bg-accent/10 text-accent" : "border-border text-muted hover:text-foreground"
                  )}
                >
                  Quote Request
                </button>
              )}
            </div>
          </div>

          {estimateType === "quote_request" ? (
            <>
              <div>
                <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Quote Request *</label>
                <select
                  value={selectedWoId}
                  onChange={(e) => setSelectedWoId(e.target.value)}
                  className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
                >
                  <option value="">Select a quote request…</option>
                  {quoteRequests.map((wo) => (
                    <option key={wo.id} value={wo.id}>
                      {wo.item_name}{wo.work_type ? ` — ${wo.work_type}` : ""}{wo.nexus_ref?.number ? ` (${wo.nexus_ref.number})` : ""}
                    </option>
                  ))}
                </select>
                {quoteRequests.length === 0 && (
                  <p className="text-xs text-muted mt-1.5 italic">No un-priced quote requests. New ones arrive from Nexus in the Nexus Intake board.</p>
                )}
              </div>
              <p className="text-xs text-muted">Pulls the request in as a draft estimate, linked back to Nexus, and opens it here to price.</p>
              <div className="flex gap-3">
                <Button
                  onClick={() => { const wo = quoteRequests.find((w) => w.id === selectedWoId); if (wo) onPickQuoteRequest(wo); }}
                  disabled={!selectedWoId}
                >
                  Open in Estimator
                </Button>
                <Button variant="outline" onClick={onClose}>Cancel</Button>
              </div>
            </>
          ) : (
          <>
          {/* new / change-order fields */}

          {estimateType === "change_order" && (
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">For Project *</label>
              <select
                value={form.change_order_for_id}
                onChange={(e) => setForm((f) => ({ ...f, change_order_for_id: e.target.value }))}
                className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
              >
                <option value="">Select active project…</option>
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.project_name}{p.client_name ? ` — ${p.client_name}` : ""}
                  </option>
                ))}
              </select>
              {activeProjects.length === 0 && (
                <p className="text-xs text-muted mt-1.5 italic">No active projects to attach a change order to.</p>
              )}
            </div>
          )}

          <Field
            label={estimateType === "change_order" ? "Change Order Description" : "Project / Description"}
            value={form.project_name}
            onChange={(v) => setForm((f) => ({ ...f, project_name: v }))}
            required
          />
          <CustomerSearch onSelect={handleCustomerSelect} />
          <div ref={contactRef} className="relative">
            <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Contact</label>
            <input
              value={form.client_name}
              onChange={(e) => handleContactInput(e.target.value)}
              onFocus={() => {
                if (form.client_name.trim() && companyContacts.length > 0) {
                  const q = form.client_name.toLowerCase();
                  const matches = companyContacts.filter((c) => c.name.toLowerCase().includes(q));
                  setContactSuggestions(matches);
                  setShowContactSuggestions(matches.length > 0);
                }
              }}
              placeholder={companyContacts.length > 0 ? "Search this company's contacts…" : "Contact name"}
              className="w-full bg-card border border-border px-4 py-3 text-sm text-foreground focus:outline-none focus:border-accent"
            />
            {showContactSuggestions && contactSuggestions.length > 0 && (
              <div className="absolute z-30 top-full left-0 right-0 bg-card border border-border shadow-lg mt-0.5 max-h-48 overflow-y-auto">
                {contactSuggestions.map((c) => (
                  <button
                    key={c.id}
                    onMouseDown={() => pickContactSuggestion(c)}
                    className="w-full text-left px-4 py-2.5 text-sm hover:bg-background flex items-center justify-between gap-3"
                  >
                    <span className="text-foreground truncate">{c.name}</span>
                    <span className="text-xs text-muted shrink-0 truncate max-w-[50%]">{c.email || c.phone || ""}</span>
                  </button>
                ))}
              </div>
            )}
            {companyContacts.length === 0 && form.customer_id === "" && form.client_name === "" && (
              <p className="text-xs text-muted italic mt-1.5">Pick a customer above first, or type a name here.</p>
            )}
          </div>
          <div className="flex gap-3">
            <Button onClick={() => submit(false)} disabled={submitDisabled}>Create</Button>
            {estimateType === "new" && (
              <Button variant="outline" onClick={() => submit(true)}>
                <Sparkles size={14} className="mr-1" /> Guided
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
          </div>
          </>
          )}
        </div>
      </div>
    </>
  );
}

// ── Estimate detail ───────────────────────────────────────────

// Guided-wizard section keys; each maps to a data-sec tag on the blocks below.
export type EstimateWizardSection = "info" | "materials" | "pricing" | "proposal";

export function EstimateDetail({ estimate, onUpdate, onDelete, section }: {
  estimate: Estimate;
  onUpdate: (u: Partial<Estimate>) => Promise<void>;
  onDelete: () => void;
  // Guided wizard: when set, only the block(s) tagged with this section key
  // show (CSS in globals.css hides the rest). Undefined = the full editor.
  section?: EstimateWizardSection;
}) {
  const { userEmail: detailUserEmail } = useAuth();
  const { nexusConnected, entity: uiEntity } = useEntity();
  // RELIC skin: Ask Claude and Price sit beside the lines on wide screens
  // (not in the guided wizard, which shows one step at a time).
  const skin = uiEntity === "relic" && !section;
  const [customerId, setCustomerId] = useState(estimate.customer_id || "");
  const [customerName, setCustomerName] = useState("");
  // Flips true the moment the user picks or clears the Customer by hand. Once
  // set, the by-name fallback resolver below must never re-bind a customer —
  // otherwise clearing the link just snaps the old customer right back in,
  // because client_name (the contact) is left intact on purpose.
  const customerTouchedRef = useRef(false);
  // If the selected customer is linked to a company, this carries the
  // company's display info onto the estimate so it shows in the UI and
  // the proposal ("Prepared for [Customer] of [Company]").
  const [linkedCompanyName, setLinkedCompanyName] = useState("");
  const [clientAddress, setClientAddress] = useState("");
  const [clientEmail, setClientEmail] = useState(estimate.client_email || "");
  const [clientPhone, setClientPhone] = useState(estimate.client_phone || "");
  const [siteSameAsClient, setSiteSameAsClient] = useState(estimate.site_same_as_client !== false);
  const [siteAddress, setSiteAddress] = useState(estimate.site_address || "");
  const [startDate, setStartDate] = useState(estimate.start_date || "");
  const [dueDate, setDueDate] = useState(estimate.due_date || "");
  const [projectName, setProjectName] = useState(estimate.project_name || "");
  const [clientName, setClientName] = useState(estimate.client_name || "");
  const [masterProjectId, setMasterProjectId] = useState(estimate.master_project_id || "");
  const [masterProjects, setMasterProjects] = useState<{ id: string; name: string; client_name?: string; site_address?: string }[]>([]);
  const [creatingMaster, setCreatingMaster] = useState(false);
  const [newMasterName, setNewMasterName] = useState("");
  const [busyMaster, setBusyMaster] = useState(false);
  // Sibling builds grouped under the same master, plus the master's own
  // combined-proposal state — drives the "these go out together" panel.
  const [masterSiblings, setMasterSiblings] = useState<{ id: string; estimate_number: string; project_name: string | null }[]>([]);
  const [masterMeta, setMasterMeta] = useState<{ proposal_token: string | null; proposal_status: string | null } | null>(null);
  const [sendingMaster, setSendingMaster] = useState(false);
  const [previewingMaster, setPreviewingMaster] = useState(false);
  const [status, setStatus] = useState<Estimate["status"]>(estimate.status);
  // Set once this estimate has spawned its project (either already linked, or
  // just created on acceptance). Drives the "in pipeline" confirmation.
  const [createdProjectId, setCreatedProjectId] = useState<string>(estimate.custom_work_id || "");
  const [lineItems, setLineItems] = useState<EstimateLineItem[]>(estimate.line_items || []);
  // Import a vendor quote (PDF/image) and auto-fill the material lines.
  const [importingQuote, setImportingQuote] = useState(false);
  const [quoteMsg, setQuoteMsg] = useState("");
  const quoteInputRef = useRef<HTMLInputElement>(null);
  // Import a line-item list (JSON/CSV, e.g. built in Claude Desktop).
  const [importingList, setImportingList] = useState(false);
  const listInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [laborItems, setLaborItems] = useState<EstimateLaborItem[]>(estimate.labor_items || []);
  const [markupPct, setMarkupPct] = useState(estimate.markup_percent || 0);
  const [adjustment, setAdjustment] = useState(estimate.adjustment || 0);
  const [unitCount, setUnitCount] = useState(estimate.unit_count || 1);
  const [notes, setNotes] = useState(estimate.notes || "");

  // Sales notes — append-only communication log
  const [salesNotes, setSalesNotes] = useState<SalesNote[]>(estimate.sales_notes || []);
  const [newSalesNote, setNewSalesNote] = useState("");
  const [addingSalesNote, setAddingSalesNote] = useState(false);
  const [fieldNotes, setFieldNotes] = useState<string[]>(
    (estimate as Estimate & { images?: string[] }).images || []
  );

  // ── Proposal state (moved from project) ─────────────────────────────
  const [proposalHighlights, setProposalHighlights] = useState<ProposalHighlight[]>(
    estimate.proposal_highlights || []
  );
  const [proposalScope, setProposalScope] = useState<ProposalScope>(
    estimate.proposal_scope || { body: "", included: true }
  );
  const [proposalImagesIncluded, setProposalImagesIncluded] = useState<boolean>(
    estimate.proposal_images_included !== false
  );
  const [proposalImages, setProposalImages] = useState<string[]>(estimate.proposal_images || []);
  const [coverImageUrl, setCoverImageUrl] = useState<string>(estimate.proposal_cover_image_url || "");
  const [proposalDocuments, setProposalDocuments] = useState<ProposalDocument[]>(estimate.proposal_documents || []);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [proposalFinalDrawing, setProposalFinalDrawing] = useState<string>(estimate.proposal_final_drawing_url || "");
  const [uploadingDrawing, setUploadingDrawing] = useState(false);
  const [proposalSchedule, setProposalSchedule] = useState<ProposalScheduleItem[]>(estimate.proposal_schedule?.items || []);
  const [depositPercent, setDepositPercent] = useState<string>(
    estimate.deposit_percent != null ? String(estimate.deposit_percent) : ""
  );
  // When on, the proposal shows "Paid in Full" terms — deposit input is
  // disabled and the on-acceptance flow creates a single full invoice.
  const [payInFull, setPayInFull] = useState<boolean>(estimate.pay_in_full === true);
  const [proposalToken, setProposalToken] = useState<string>(estimate.proposal_token || "");
  const [proposalStatus, setProposalStatus] = useState<"draft" | "sent" | "approved" | "declined">(
    estimate.proposal_status || "draft"
  );
  const [proposalSentAt, setProposalSentAt] = useState<string>(estimate.proposal_sent_at || "");
  const [proposalExpiresAt, setProposalExpiresAt] = useState<string>(estimate.proposal_expires_at || "");
  const [proposalApprovedAt, setProposalApprovedAt] = useState<string>(
    estimate.proposal_approved_at || ""
  );
  const [sendingProposal, setSendingProposal] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailSubject, setEmailSubject] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  // The signed-in person's name, used to sign off proposal emails by default.
  const [signerName, setSignerName] = useState("");
  useEffect(() => {
    if (!detailUserEmail) return;
    let active = true;
    axiom.from("settings").select("team_members").limit(1).single().then(({ data }) => {
      if (!active) return;
      const me = (data?.team_members || []).find(
        (m: { email?: string }) => m.email?.toLowerCase() === detailUserEmail.toLowerCase()
      );
      const name = (me as { name?: string } | undefined)?.name;
      if (name) setSignerName(name);
    });
    return () => { active = false; };
  }, [detailUserEmail]);

  const [confirmDelete, setConfirmDelete] = useState(false);

  function removeFieldNote(url: string) {
    if (!confirm("Remove this field note from the estimate?")) return;
    const next = fieldNotes.filter((u) => u !== url);
    setFieldNotes(next);
    onUpdate({ images: next.length > 0 ? next : undefined } as Partial<Estimate>)
      .catch((e) => setSaveError(e instanceof Error ? e.message : "Couldn't save your changes."));
  }

  // ── Proposal helpers ────────────────────────────────────────────────
  function addHighlight() {
    setProposalHighlights([...proposalHighlights, { title: "", body: "", included: true }]);
    markDirty();
  }
  function updateHighlight(i: number, field: "title" | "body", value: string) {
    const updated = [...proposalHighlights];
    updated[i] = { ...updated[i], [field]: value };
    setProposalHighlights(updated);
    markDirty();
  }
  function removeHighlight(i: number) {
    setProposalHighlights(proposalHighlights.filter((_, idx) => idx !== i));
    markDirty();
  }

  // Append a timestamped note to the sales log. Saves directly to the DB
  // so notes are durable even if the user navigates away without saving
  // — they're a communication record, not a draft field.
  async function addSalesNote() {
    const text = newSalesNote.trim();
    if (!text || addingSalesNote) return;
    setAddingSalesNote(true);
    const note: SalesNote = {
      text,
      author: detailUserEmail || undefined,
      created_at: new Date().toISOString(),
    };
    const next = [...salesNotes, note];
    const { error } = await axiom
      .from("estimates")
      .update({ sales_notes: next, updated_at: new Date().toISOString() })
      .eq("id", estimate.id);
    if (error) {
      alert(`Could not save note: ${error.message}`);
      setAddingSalesNote(false);
      return;
    }
    setSalesNotes(next);
    setNewSalesNote("");
    setAddingSalesNote(false);
  }

  // ── Project images for the proposal ─────────────────────────────────
  async function uploadProposalImage(file: File) {
    if (!file.type.startsWith("image/")) {
      alert("Please pick an image file (JPG, PNG, etc.).");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      alert("Image must be under 15 MB.");
      return;
    }
    setUploadingImage(true);
    try {
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
      const path = `proposal-images/${estimate.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await axiom.storage.from("portal-images").upload(path, file, { upsert: false, contentType: file.type });
      if (upErr) {
        alert(`Upload failed: ${upErr.message}`);
        return;
      }
      const { data } = axiom.storage.from("portal-images").getPublicUrl(path);
      const next = [...proposalImages, data.publicUrl];
      setProposalImages(next);
      // Auto-set the first image as cover if none chosen yet
      if (!coverImageUrl) setCoverImageUrl(data.publicUrl);
      markDirty();
    } finally {
      setUploadingImage(false);
    }
  }

  async function uploadFinalDrawing(file: File) {
    if (!file.type.startsWith("image/")) {
      alert("Please pick an image file (JPG, PNG, etc.) — export the drawing as an image.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      alert("Image must be under 15 MB.");
      return;
    }
    setUploadingDrawing(true);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      const path = `proposal-images/${estimate.id}/drawing-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await axiom.storage.from("portal-images").upload(path, file, { upsert: false, contentType: file.type });
      if (upErr) { alert(`Upload failed: ${upErr.message}`); return; }
      const { data } = axiom.storage.from("portal-images").getPublicUrl(path);
      setProposalFinalDrawing(data.publicUrl);
      markDirty();
    } finally {
      setUploadingDrawing(false);
    }
  }

  async function uploadProposalDocument(file: File) {
    if (file.size > 25 * 1024 * 1024) {
      alert("Document must be under 25 MB.");
      return;
    }
    setUploadingDoc(true);
    try {
      const ext = (file.name.split(".").pop() || "pdf").toLowerCase();
      const path = `proposal-docs/${estimate.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await axiom.storage.from("portal-images").upload(path, file, { upsert: false, contentType: file.type || "application/octet-stream" });
      if (upErr) { alert(`Upload failed: ${upErr.message}`); return; }
      const { data } = axiom.storage.from("portal-images").getPublicUrl(path);
      setProposalDocuments([...proposalDocuments, { name: file.name, url: data.publicUrl }]);
      markDirty();
    } finally {
      setUploadingDoc(false);
    }
  }

  function removeProposalDocument(url: string) {
    if (!confirm("Remove this attachment from the proposal?")) return;
    setProposalDocuments(proposalDocuments.filter((d) => d.url !== url));
    markDirty();
  }

  function removeProposalImage(url: string) {
    if (!confirm("Remove this image from the proposal?")) return;
    const next = proposalImages.filter((u) => u !== url);
    setProposalImages(next);
    // Clear cover if that's the one removed; pick the next image as cover
    if (coverImageUrl === url) {
      setCoverImageUrl(next[0] || "");
    }
    markDirty();
  }

  function setAsCover(url: string) {
    setCoverImageUrl(url);
    markDirty();
  }

  // Open the editable email preview before sending. Prefills the subject and
  // message the client will see; the branded header, Review & Sign button,
  // PDF attachment, and footer are added automatically on send.
  function openEmailPreview() {
    if (sendingProposal) return;
    if (!clientName || !clientEmail) {
      alert("Add a client name and email above before sending the proposal.");
      return;
    }
    setEmailSubject(`Proposal for ${projectName || estimate.estimate_number}`);
    setEmailMessage(
      `Hi ${clientName || "there"},\n\n` +
        `Thanks for the opportunity to put this together. Your proposal for ` +
        `${projectName || "your project"} is ready to review` +
        `${total > 0 ? `, with a total investment of ${money(total)}` : ""}.\n\n` +
        `Sincerely,\n\n` +
        `${signerName}`
    );
    setShowEmailModal(true);
  }

  // Generate a public proposal URL token; copy a shareable link
  async function sendProposal() {
    if (sendingProposal) return;
    setSendingProposal(true);
    try {
      // Save any unsaved edits first so the proposal page reads fresh data
      if (dirty) await save();

      let token = proposalToken;
      if (!token) {
        token = `prop_${crypto.randomUUID().replace(/-/g, "")}`;
      }
      const sentAt = new Date().toISOString();
      // 30-day expiration — also doubles as the deposit due date when accepted
      const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
      const updates: Partial<Estimate> = {
        proposal_token: token,
        proposal_status: "sent",
        proposal_sent_at: sentAt,
        proposal_expires_at: expiresAt,
        // Auto-advance the estimate's overall status from draft to sent
        // so the list view shows the right state without manual edits.
        status: status === "draft" ? "sent" : status,
      };
      const { error } = await axiom.from("estimates").update({ ...updates, updated_at: sentAt }).eq("id", estimate.id);
      if (error) {
        alert(`Could not send proposal: ${error.message}`);
        return;
      }
      setProposalToken(token);
      setProposalStatus("sent");
      setProposalSentAt(sentAt);
      setProposalExpiresAt(expiresAt);
      if (status === "draft") setStatus("sent");

      // Mirror "sent" back to Wallflower if this estimate came from one.
      // No-op for non-Wallflower estimates.
      authedFetch("/api/wallflower-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: { estimateId: estimate.id }, status: "sent" }),
      }).catch((err) => console.error("[wallflower-status] notify failed:", err));

      // Email the proposal directly to the client with the PDF attached.
      // No more clipboard juggling — if there's no client email, we tell
      // the user to add one before sending.
      if (!clientEmail) {
        alert("Add a client email above before sending the proposal.");
        return;
      }

      const emailRes = await authedFetch("/api/send-proposal-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          estimate_id: estimate.id,
          subject: emailSubject || undefined,
          message: emailMessage || undefined,
        }),
      });
      const emailData = await emailRes.json();
      if (!emailRes.ok) {
        alert(`Could not send proposal: ${emailData.error || "unknown error"}`);
        return;
      }
      if (emailData.pdf_attached === false) {
        // The send succeeded but the PDF render failed — the client got
        // an email without the attached quote. Warn so we can re-send.
        alert(
          `Proposal sent to ${emailData.sent_to || clientEmail}, but the PDF attachment failed to generate.\n\n` +
          `The client got the email + the Review & Sign link, but no PDF copy.\n` +
          (emailData.pdf_error ? `Reason: ${emailData.pdf_error}\n\n` : "") +
          `Try resending — if it fails again, screenshot this and send to engineering.`
        );
      } else {
        alert(`Proposal sent to ${emailData.sent_to || clientEmail} with PDF attached.`);
      }

      await logActivity({
        action: "sent",
        entity: "estimate",
        entity_id: estimate.id,
        label: `Sent proposal for estimate ${estimate.estimate_number}`,
        user_name: detailUserEmail,
      });
    } finally {
      setSendingProposal(false);
    }
  }

  // Mark deposit paid → creates the project (custom_work) and stamps
  // deposit_paid_at on the estimate. Until this is clicked, an accepted
  // estimate doesn't appear in the projects tab.
  async function markDepositPaid() {
    if (proposalStatus !== "approved") {
      alert("This proposal hasn't been accepted yet.");
      return;
    }
    if (!confirm("Mark deposit as paid and create the project?")) return;

    try {
      const res = await authedFetch("/api/mark-deposit-paid", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estimate_id: estimate.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(`Could not mark paid: ${data.error || "unknown"}`);
        return;
      }
      alert(`Project created: ${data.project_name}`);
      // Refresh the local estimate so the button hides
      onUpdate({ deposit_paid_at: data.deposit_paid_at, custom_work_id: data.custom_work_id } as Partial<Estimate>)
        .catch((e) => setSaveError(e instanceof Error ? e.message : "Couldn't save your changes."));
    } catch (err) {
      alert(`Network error: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }

  function copyProposalUrl() {
    if (!proposalToken) return;
    const url = `${window.location.origin}/proposal/${proposalToken}`;
    navigator.clipboard.writeText(url).catch(() => {});
    alert(`Copied: ${url}`);
  }

  async function previewProposalPdf() {
    // Pull business info from settings so the proposal header is filled in
    const { data: settings } = await axiom
      .from("settings")
      .select("biz_name,biz_email,biz_phone,biz_address,biz_city,biz_state,biz_zip,deposit_percent,terms_text,relic_profile")
      .limit(1)
      .single();

    // Build a self-contained HTML document with the print dialog auto-fired
    const proposalBody = generateEstimateProposalHtml({
      estimate: {
        ...estimate,
        project_name: projectName,
        client_name: clientName,
        site_same_as_client: siteSameAsClient,
        site_address: siteAddress || undefined,
        line_items: lineItems,
        labor_items: laborItems,
        markup_percent: markupPct,
        adjustment,
        notes,
        images: fieldNotes,
        proposal_highlights: proposalHighlights,
        proposal_scope: proposalScope,
        proposal_images_included: proposalImagesIncluded,
      proposal_images: proposalImages,
      proposal_cover_image_url: coverImageUrl || undefined,
      proposal_final_drawing_url: proposalFinalDrawing || undefined,
      proposal_schedule: proposalSchedule.length ? { items: proposalSchedule, included: true } : undefined,
      proposal_documents: proposalDocuments,
        deposit_percent: depositPercent !== "" ? Number(depositPercent) : undefined,
        pay_in_full: payInFull || undefined,
      } as Estimate,
      biz: proposalBiz(estimate.entity, settings),
      totals: { materialTotal, laborTotal, markupAmount, total },
      clientCompany: linkedCompanyName || undefined,
      clientAddress: clientAddress || undefined,
    });

    const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Proposal — ${(projectName || estimate.estimate_number).replace(/[<>"']/g, "")}</title>
  <style>
    @page { margin: 0.5in; }
    @media print { .no-print { display: none !important; } body { background: #fff; } }
    body { margin: 0; padding: 0; background: #f0f0f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  </style>
</head>
<body>
  <div class="no-print" style="position:sticky;top:0;background:#111;padding:14px 24px;display:flex;justify-content:space-between;align-items:center;gap:16px;z-index:1000;">
    <div style="display:flex;align-items:center;gap:14px;">
      <button onclick="window.close()" aria-label="Close preview" style="background:transparent;border:1px solid #555;color:#fff;width:38px;height:38px;font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;">✕</button>
      <span style="color:#fff;font-size:14px;letter-spacing:1px;">Proposal Preview</span>
    </div>
    <button onclick="window.print()" style="background:#5b642e;color:#0a0a0a;border:none;padding:10px 22px;font-size:13px;font-weight:700;cursor:pointer;letter-spacing:1px;">SAVE AS PDF / PRINT</button>
  </div>
  ${proposalBody}
</body>
</html>`;

    const win = window.open("", "_blank");
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  }
  const [showLoadQuote, setShowLoadQuote] = useState(false);
  const [laborOpen, setLaborOpen] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null); // last failed save (e.g. expired session)
  const [rev, setRev] = useState(0); // bumps on every edit; drives autosave debounce

  // ── Claude chat ───────────────────────────────────────────────
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<{ role: "user" | "assistant"; content: string }[]>(estimate.chat_history || []);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatSaving, setChatSaving] = useState(false);
  const [chatSaved, setChatSaved] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<{ line_items: EstimateLineItem[]; labor_items: EstimateLaborItem[]; markup_percent: number; notes?: string } | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const router = useRouter();
  function markDirty() { setDirty(true); setSaved(false); setRev((r) => r + 1); }
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorId, setVendorId] = useState(estimate.vendor_id || "");
  const [vendorName, setVendorName] = useState(estimate.vendor_name || "");
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [showNewItem, setShowNewItem] = useState(false);
  // The whole pricing catalog (all products from inventory_items, populated
  // by receiving POs). Lets the search box find any item without first
  // picking a vendor.
  const [allCatalog, setAllCatalog] = useState<CatalogItem[]>([]);
  useEffect(() => {
    axiom.from("inventory_items")
      .select("id,item_number,description,unit_cost,unit")
      .eq("active", true).order("description").limit(1000)
      .then(({ data }) => {
        if (!data) return;
        setAllCatalog(data.map((i) => ({
          id: `inv-${i.id}`, vendor_id: "", item_number: i.item_number || undefined,
          description: i.description, unit_price: i.unit_cost, unit: i.unit,
          category: undefined, active: true, created_at: "",
        }) as CatalogItem));
      });
  }, []);

  // Load vendors list
  useEffect(() => {
    axiom.from("vendors").select("*").eq("status", "active").order("name").then(({ data }) => {
      if (data) setVendors(data);
    });
  }, []);

  // Load catalog + inventory items for this vendor when vendor changes.
  // Items added via Inventory (or the PDF scan) live in inventory_items —
  // we merge both sources so every Liberty SKU shows up here.
  useEffect(() => {
    if (!vendorId) { setCatalog([]); return; }
    Promise.all([
      axiom.from("vendor_catalog").select("*").eq("vendor_id", vendorId).eq("active", true).order("description").limit(1000),
      axiom.from("inventory_items").select("*").eq("vendor_id", vendorId).eq("active", true).order("description").limit(1000),
    ]).then(([{ data: catData }, { data: invData }]) => {
      const cat = (catData || []) as CatalogItem[];
      const inv = (invData || []) as Array<{ id: string; item_number?: string; description: string; unit_cost: number; unit: string }>;
      // Merge: catalog items kept as-is; inventory items appended unless an
      // item_number or description already exists in the catalog (in which
      // case we update the price from inventory if available).
      const numKeys = new Set(cat.map((c) => c.item_number?.toLowerCase()).filter(Boolean));
      const descKeys = new Set(cat.map((c) => c.description.toLowerCase().trim()));
      const merged: CatalogItem[] = [...cat];
      for (const i of inv) {
        const numKey = i.item_number?.toLowerCase();
        const descKey = i.description.toLowerCase().trim();
        if (numKey && numKeys.has(numKey)) {
          const idx = merged.findIndex((c) => c.item_number?.toLowerCase() === numKey);
          if (idx >= 0 && i.unit_cost) merged[idx] = { ...merged[idx], unit_price: i.unit_cost };
          continue;
        }
        if (descKeys.has(descKey)) continue;
        merged.push({
          id: `inv-${i.id}`,
          vendor_id: vendorId,
          item_number: i.item_number || undefined,
          description: i.description,
          unit_price: i.unit_cost,
          unit: i.unit,
          category: undefined,
          active: true,
          created_at: "",
        } as CatalogItem);
      }
      merged.sort((a, b) => a.description.localeCompare(b.description));
      setCatalog(merged);
    });
    const v = vendors.find((v) => v.id === vendorId);
    if (v) setVendorName(v.name);
  }, [vendorId, vendors]);

  // Resolve customer name for display if we have a customer_id.
  // Also auto-fill the estimate's client_email and client_phone from
  // the customer record IF they're not already set, and pull in the
  // linked company name if the customer works for one.
  useEffect(() => {
    if (!estimate.customer_id) return;
    axiom.from("customers")
      .select("name,email,phone,company_id,company_name,address")
      .eq("id", estimate.customer_id)
      .single()
      .then(({ data }) => {
        if (!data) return;
        setCustomerName(data.name);
        setClientAddress(composeClientAddress(data));
        // If customer has a linked company, show it on the estimate.
        // Prefer the cached company_name; fall back to looking up the
        // company table if only company_id is set.
        if (data.company_name) {
          setLinkedCompanyName(data.company_name);
        } else if (data.company_id) {
          axiom.from("companies").select("name").eq("id", data.company_id).single()
            .then(({ data: co }) => { if (co?.name) setLinkedCompanyName(co.name); });
        }
        // Only fill if the user hasn't already entered something
        // (preserves any per-estimate override they made by hand)
        setClientEmail((prev) => prev || data.email || "");
        setClientPhone((prev) => prev || data.phone || "");
      });
  }, [estimate.customer_id]);

  // Fallback resolver: if the estimate was saved with a client_name but no
  // customer_id (e.g. legacy estimates, or a Create-modal flow where the
  // contact was typed without picking from suggestions), try to resolve the
  // customer record by name. We require a unique match before linking, so
  // ambiguous names don't get auto-bound to the wrong person.
  useEffect(() => {
    if (estimate.customer_id) return;
    // Don't fight an explicit user action: if they just cleared or swapped the
    // customer, leave the link empty even though client_name still matches.
    if (customerTouchedRef.current) return;
    if (!estimate.client_name?.trim()) return;
    axiom
      .from("customers")
      .select("id,name,email,phone,company_id,company_name")
      .ilike("name", estimate.client_name.trim())
      .limit(2)
      .then(({ data }) => {
        if (!data || data.length !== 1) return;
        const c = data[0] as { id: string; name: string; email?: string; phone?: string; company_id?: string; company_name?: string };
        setCustomerId(c.id);
        setCustomerName(c.name);
        setClientEmail((prev) => prev || c.email || "");
        setClientPhone((prev) => prev || c.phone || "");
        if (c.company_name) {
          setLinkedCompanyName(c.company_name);
        } else if (c.company_id) {
          axiom.from("companies").select("name").eq("id", c.company_id).single()
            .then(({ data: co }) => { if (co?.name) setLinkedCompanyName(co.name); });
        }
        markDirty();
      });
  }, [estimate.customer_id, estimate.client_name]);

  function addFromCatalog(item: CatalogItem) {
    const existing = lineItems.findIndex((li) => li.item_number === item.item_number && li.description === item.description);
    if (existing >= 0) {
      const updated = [...lineItems];
      updated[existing].quantity += 1;
      setLineItems(updated);
      return;
    }
    setLineItems([...lineItems, {
      item_number: item.item_number || "",
      description: item.description,
      quantity: 1,
      unit_price: item.unit_price,
      unit: item.unit,
    }]);
  }

  const searchingCatalog = catalogSearch.trim().length > 0;
  // While searching, look across the whole catalog (current vendor's items +
  // every product), deduped, fuzzy-ranked. Otherwise show the vendor's list.
  const searchPool = searchingCatalog ? dedupeCatalog([...catalog, ...allCatalog]) : catalog;
  const filteredCatalog = searchingCatalog
    ? fuzzyRank(catalogSearch, searchPool, (c) => `${c.description} ${c.item_number || ""}`)
    : catalog;

  const catalogRow = (item: CatalogItem) => (
    <button
      key={item.id}
      onClick={() => addFromCatalog(item)}
      className="w-full text-left bg-card border border-border p-2.5 hover:border-accent/50 transition-colors"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          {item.item_number && <span className="text-[10px] font-mono text-muted mr-1.5">{item.item_number}</span>}
          <span className="text-sm truncate">{item.description}</span>
        </div>
        <div className="text-right flex-shrink-0">
          <span className="text-sm font-mono">{money(item.unit_price)}</span>
          <span className="text-xs text-muted ml-1">/{item.unit}</span>
        </div>
      </div>
    </button>
  );

  const { materialTotal, laborTotal, subtotal, markupAmount, total } = calcTotals({
    line_items: lineItems,
    labor_items: laborItems,
    markup_percent: markupPct,
    adjustment,
  });

  function addLine() {
    setLineItems([...lineItems, { item_number: "", description: "", quantity: 1, unit_price: 0, unit: "ea" }]); markDirty();
  }

  // Read a vendor quote (PDF/image), extract its line items with AI, and append
  // them to the materials. The user reviews/edits after — it's a head start.
  async function importQuote(file: File) {
    setImportingQuote(true);
    setQuoteMsg("");
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] || "");
        r.onerror = () => reject(new Error("read failed"));
        r.readAsDataURL(file);
      });
      const res = await authedFetch("/api/parse-quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_base64: base64, media_type: file.type || "application/pdf" }),
      });
      const data = await res.json();
      if (!res.ok) { setQuoteMsg(data.error || "Could not read that quote."); return; }
      const parsed: EstimateLineItem[] = (data.items || [])
        .map((it: { item_number?: string; description?: string; qty?: number; quantity?: number; unit?: string; unit_price?: number }) => ({
          item_number: String(it.item_number ?? "").trim(),
          description: String(it.description ?? "").trim(),
          quantity: Number(it.qty ?? it.quantity ?? 1) || 1,
          unit_price: Number(it.unit_price ?? 0) || 0,
          unit: String(it.unit ?? "ea").trim() || "ea",
        }))
        .filter((it: EstimateLineItem) => it.description);
      if (parsed.length === 0) { setQuoteMsg("No line items found in that file."); return; }
      setLineItems((prev) => [...prev, ...parsed]);
      markDirty();
      setQuoteMsg(`Added ${parsed.length} line ${parsed.length === 1 ? "item" : "items"}${data.vendor ? ` from ${data.vendor}` : ""}. Review the prices and units before sending.`);
    } catch {
      setQuoteMsg("Something went wrong reading the file.");
    } finally {
      setImportingQuote(false);
    }
  }
  // Import a line-item list (JSON or CSV) and append it. Materials + labor,
  // and the file may also set project name / markup / notes — filling blanks,
  // and confirming before overwriting anything you've already entered.
  async function importList(file: File) {
    setImportingList(true);
    setQuoteMsg("");
    try {
      const text = await file.text();
      const parsed = parseEstimateFile(file.name, text);
      if (parsed.lineItems.length === 0 && parsed.laborItems.length === 0) {
        setQuoteMsg("No line items or labor found in that file.");
        return;
      }
      if (parsed.lineItems.length) setLineItems((prev) => [...prev, ...parsed.lineItems]);
      if (parsed.laborItems.length) setLaborItems((prev) => [...prev, ...parsed.laborItems]);

      // Project name — fill only if blank.
      if (parsed.projectName && !projectName.trim()) setProjectName(parsed.projectName);

      // Markup — fill if unset, confirm before changing a value you've entered.
      if (parsed.markupPercent != null && parsed.markupPercent !== markupPct) {
        if (!markupPct) {
          setMarkupPct(parsed.markupPercent);
        } else if (
          confirm(`Replace the current ${markupPct}% markup with ${parsed.markupPercent}% from the file?`)
        ) {
          setMarkupPct(parsed.markupPercent);
        }
      }

      // Notes — fill if blank, otherwise offer to append.
      if (parsed.notes) {
        if (!notes.trim()) setNotes(parsed.notes);
        else if (confirm("Append the file's notes to your existing notes?")) {
          setNotes(`${notes}\n\n${parsed.notes}`);
        }
      }

      markDirty();
      const bits: string[] = [];
      if (parsed.lineItems.length)
        bits.push(`${parsed.lineItems.length} line ${parsed.lineItems.length === 1 ? "item" : "items"}`);
      if (parsed.laborItems.length)
        bits.push(`${parsed.laborItems.length} labor ${parsed.laborItems.length === 1 ? "item" : "items"}`);
      setQuoteMsg(`Imported ${bits.join(" + ")}. Review prices and units before sending.`);
    } catch (err) {
      setQuoteMsg(err instanceof Error ? err.message : "Could not read that file.");
    } finally {
      setImportingList(false);
    }
  }

  // Drag-and-drop onto the Materials column: a .json/.csv/.txt goes to the list
  // importer; a dropped PDF/image falls through to the vendor-quote reader.
  function handleMaterialsDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    const isList = /\.(json|csv|txt)$/i.test(f.name) || /json|csv|text\/plain/.test(f.type);
    if (isList) importList(f);
    else importQuote(f);
  }

  function updateLine(i: number, field: keyof EstimateLineItem, value: string | number) {
    const updated = [...lineItems];
    (updated[i] as unknown as Record<string, string | number>)[field] = value;
    setLineItems(updated); markDirty();
  }
  function removeLine(i: number) { setLineItems(lineItems.filter((_, idx) => idx !== i)); markDirty(); }

  function addLabor() {
    setLaborItems([...laborItems, { description: "", hours: 0, rate: 60, cost: 0 }]); markDirty();
  }
  function updateLabor(i: number, field: keyof EstimateLaborItem, value: string | number) {
    const updated = [...laborItems];
    (updated[i] as unknown as Record<string, string | number>)[field] = value;
    if (field === "hours" || field === "rate") {
      updated[i].cost = Number(updated[i].hours) * Number(updated[i].rate);
    }
    setLaborItems(updated); markDirty();
  }
  function removeLabor(i: number) { setLaborItems(laborItems.filter((_, idx) => idx !== i)); markDirty(); }

  // Track whether the selected entity is a customer or company
  const [selectedType, setSelectedType] = useState<"customer" | "company" | "">(estimate.customer_id ? "customer" : "");
  const [companyContacts, setCompanyContacts] = useState<{ id: string; name: string; email?: string; phone?: string }[]>([]);
  const [contactSuggestions, setContactSuggestions] = useState<{ id: string; name: string; email?: string; phone?: string }[]>([]);
  const [showContactSuggestions, setShowContactSuggestions] = useState(false);
  const contactRef = useRef<HTMLDivElement>(null);

  // Close contact suggestions on outside click
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (contactRef.current && !contactRef.current.contains(e.target as Node)) setShowContactSuggestions(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  function handleCustomerSelect(c: SearchResult) {
    // Picking (or clearing) a customer is an explicit user action, so we
    // always sync clientEmail / clientPhone to the picked entity — including
    // clearing them when the user removes the link or picks someone with no
    // contact info on file. The previous "only fill if empty" guard meant
    // switching customers left the prior person's email/phone behind.
    customerTouchedRef.current = true;
    if (!c.id) {
      setCustomerId("");
      setCustomerName("");
      setSelectedType("");
      setCompanyContacts([]);
      setClientEmail("");
      setClientPhone("");
      setLinkedCompanyName("");
    } else if (c.type === "company") {
      // Company: don't store as customer_id directly (FK mismatch), but if the
      // company has exactly one contact on file, pre-pick that person — that's
      // who the estimate will go to. With multiple contacts, we leave the
      // suggestion dropdown for the user to pick from as they type.
      setCustomerName(c.name);
      setSelectedType("company");
      setLinkedCompanyName(c.name);
      setClientEmail("");
      setClientPhone("");
      setCustomerId("");
      axiom.from("customers")
        .select("id,name,email,phone")
        .eq("company_id", c.id)
        .order("name")
        .then(({ data }) => {
          const contacts = (data || []) as { id: string; name: string; email?: string; phone?: string }[];
          setCompanyContacts(contacts);
          if (contacts.length === 1) {
            const sole = contacts[0];
            setCustomerId(sole.id);
            if (!clientName) setClientName(sole.name);
            setClientEmail(sole.email || "");
            setClientPhone(sole.phone || "");
          }
        });
    } else {
      // Individual customer — pre-fill the contact name AND pull their
      // email/phone onto the estimate so the proposal email can fire
      // without manual entry. Also pull in their linked company so the
      // proposal shows "Prepared for [Customer] of [Company]".
      setCustomerId(c.id);
      setCustomerName(c.name);
      setSelectedType("customer");
      setCompanyContacts([]);
      if (!clientName) setClientName(c.name);
      setClientEmail(c.email || "");
      setClientPhone(c.phone || "");
      // Look up the customer's linked company (if any)
      axiom.from("customers")
        .select("company_id,company_name")
        .eq("id", c.id)
        .single()
        .then(({ data }) => {
          if (data?.company_name) {
            setLinkedCompanyName(data.company_name);
          } else if (data?.company_id) {
            axiom.from("companies").select("name").eq("id", data.company_id).single()
              .then(({ data: co }) => { if (co?.name) setLinkedCompanyName(co.name); });
          } else {
            setLinkedCompanyName("");
          }
        });
    }
    markDirty();
  }

  function handleContactInput(v: string) {
    setClientName(v);
    markDirty();
    // Show suggestions from company contacts as user types
    if (v.trim() && companyContacts.length > 0) {
      const q = v.toLowerCase();
      const matches = companyContacts.filter((c) => c.name.toLowerCase().includes(q));
      setContactSuggestions(matches);
      setShowContactSuggestions(matches.length > 0);
    } else if (v.trim().length >= 2 && !companyContacts.length) {
      // No company selected — search all customers
      axiom.from("customers").select("id,name,email,phone").ilike("name", `%${v.trim()}%`).limit(5).then(({ data }) => {
        const rows = (data || []) as { id: string; name: string; email?: string; phone?: string }[];
        if (rows.length > 0) {
          setContactSuggestions(rows);
          setShowContactSuggestions(true);
        } else {
          setShowContactSuggestions(false);
        }
      });
    } else {
      setShowContactSuggestions(false);
    }
  }

  function pickContact(c: { id: string; name: string; email?: string; phone?: string }) {
    // Store customer_id alongside the contact info so the estimate is properly
    // linked. Without this, the next reload would have no customer to look up
    // against, and email/phone would silently disappear if cleared.
    if (c.id) setCustomerId(c.id);
    setClientName(c.name);
    setClientEmail(c.email || "");
    setClientPhone(c.phone || "");
    setShowContactSuggestions(false);
    markDirty();
  }

  // The full set of fields the Estimator manages, from current state.
  function buildFull(): Partial<Estimate> {
    return {
      // null (not undefined) so a cleared customer is actually written to the
      // DB — undefined gets stripped from the PATCH and the old link survives.
      customer_id: customerId || null,
      master_project_id: masterProjectId || undefined,
      vendor_id: vendorId || undefined,
      vendor_name: vendorName || undefined,
      project_name: projectName,
      client_name: clientName,
      client_email: clientEmail || undefined,
      client_phone: clientPhone || undefined,
      site_same_as_client: siteSameAsClient,
      site_address: siteAddress || undefined,
      start_date: startDate || undefined,
      due_date: dueDate || undefined,
      status,
      line_items: lineItems,
      labor_items: laborItems,
      markup_percent: markupPct,
      adjustment,
      unit_count: unitCount,
      notes,
      chat_history: chatMessages.length > 0 ? chatMessages : undefined,
      proposal_highlights: proposalHighlights,
      proposal_scope: proposalScope,
      proposal_images_included: proposalImagesIncluded,
      proposal_images: proposalImages,
      proposal_cover_image_url: coverImageUrl || undefined,
      proposal_final_drawing_url: proposalFinalDrawing || undefined,
      proposal_schedule: proposalSchedule.length ? { items: proposalSchedule, included: true } : undefined,
      proposal_documents: proposalDocuments,
      proposal_status: proposalStatus,
      deposit_percent: depositPercent !== "" ? Number(depositPercent) : undefined,
      pay_in_full: payInFull,
    } as Partial<Estimate>;
  }

  // Snapshot of those fields as first loaded. Autosave writes ONLY the fields
  // that differ from this baseline, so a full-row overwrite can't clobber a
  // field changed elsewhere (e.g. the assistant editing the scope) that the
  // user never touched in this tab. The baseline advances as we save.
  const baseRef = useRef<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (baseRef.current === null) baseRef.current = buildFull() as Record<string, unknown>;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Master projects available to group this build under.
  useEffect(() => {
    axiom.from("master_projects").select("id, name, client_name, site_address").eq("entity", estimate.entity || "wallflower_relic").order("name").then(({ data }) => { if (data) setMasterProjects(data); });
  }, [estimate.entity]);

  // Create a new master project on the fly from the estimator and link this
  // build to it, so you don't have to go elsewhere to set one up first.
  async function createMaster() {
    const name = newMasterName.trim();
    if (!name) return;
    setBusyMaster(true);
    const { data } = await axiom
      .from("master_projects")
      .insert({ entity: estimate.entity || "wallflower_relic", name, client_name: clientName || null, site_address: siteSameAsClient ? null : (siteAddress || null) })
      .select("id, name, client_name, site_address")
      .single();
    if (data) {
      await logActivity({ action: "created", entity: "master_project", entity_id: data.id, label: `Created master project: ${name}`, user_name: detailUserEmail });
      setMasterProjects((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      setMasterProjectId(data.id);
      markDirty();
    }
    setBusyMaster(false);
    setCreatingMaster(false);
    setNewMasterName("");
  }

  // When this build belongs to a master, load the sibling builds + the
  // master's combined-proposal state so we can show what will go out together.
  const loadMasterGroup = useCallback(async (mid: string) => {
    if (!mid) { setMasterSiblings([]); setMasterMeta(null); return; }
    const [{ data: sibs }, { data: m }] = await Promise.all([
      axiom.from("estimates").select("id, estimate_number, project_name").eq("master_project_id", mid).order("created_at", { ascending: true }),
      axiom.from("master_projects").select("proposal_token, proposal_status").eq("id", mid).single(),
    ]);
    setMasterSiblings(sibs || []);
    setMasterMeta(m ? { proposal_token: m.proposal_token ?? null, proposal_status: m.proposal_status ?? null } : null);
  }, []);

  useEffect(() => { loadMasterGroup(masterProjectId); }, [masterProjectId, loadMasterGroup]);

  // Send one combined proposal covering every build under the master.
  async function sendMasterProposal() {
    if (sendingMaster || !masterProjectId) return;
    setSendingMaster(true);
    try {
      if (dirty) await save();
      const res = await authedFetch("/api/send-master-proposal-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ master_project_id: masterProjectId, subject: emailSubject || undefined, message: emailMessage || undefined }),
      });
      const data = await res.json();
      if (!res.ok) { alert(`Could not send combined proposal: ${data.error || "unknown error"}`); return; }
      await loadMasterGroup(masterProjectId);
      const warn = data.pdf_attached === false ? "\n\nNote: the PDF attachment failed to generate — the client still got the Review & Sign link." : " with PDF attached.";
      alert(`Combined proposal for ${data.builds} ${data.builds === 1 ? "build" : "builds"} sent to ${data.sent_to}${warn}`);
    } catch (e) {
      alert(`Could not send combined proposal: ${e instanceof Error ? e.message : "unknown error"}`);
    } finally {
      setSendingMaster(false);
    }
  }

  // Build the exact combined proposal the client would receive and open it in a
  // new tab as a print-ready preview — no send, no DB writes. The master mirror
  // of previewProposalPdf(): assembles every build under the master the same way
  // /api/send-master-proposal-email does, then renders generateMasterProposalHtml.
  async function previewMasterProposalPdf() {
    if (previewingMaster || !masterProjectId) return;
    setPreviewingMaster(true);
    try {
      // Flush this build's unsaved edits so the preview reflects them.
      if (dirty) await save();

      const [{ data: settings }, { data: sibs }] = await Promise.all([
        axiom
          .from("settings")
          .select("biz_name,biz_email,biz_phone,biz_address,biz_city,biz_state,biz_zip,deposit_percent,terms_text,relic_profile")
          .limit(1)
          .single(),
        axiom
          .from("estimates")
          .select("*")
          .eq("master_project_id", masterProjectId)
          .order("created_at", { ascending: true }),
      ]);

      const builds = (sibs || []) as Estimate[];
      if (builds.length === 0) {
        alert("No builds are linked to this master project yet.");
        return;
      }

      // Resolve client company / address from the first linked customer — the
      // same resolution the send route uses, so the preview matches what ships.
      let clientCompany: string | undefined;
      let clientAddr: string | undefined;
      const customerId = builds.find((b) => b.customer_id)?.customer_id;
      if (customerId) {
        const { data: cust } = await axiom
          .from("customers")
          .select("company_id,company_name,address")
          .eq("id", customerId)
          .single();
        clientAddr = composeClientAddress(cust) || undefined;
        if (cust?.company_name) clientCompany = cust.company_name;
        else if (cust?.company_id) {
          const { data: co } = await axiom.from("companies").select("name").eq("id", cust.company_id).single();
          if (co?.name) clientCompany = co.name;
        }
      }

      const entity = builds[0]?.entity;
      const masterName = masterProjects.find((m) => m.id === masterProjectId)?.name || "Combined Proposal";
      const buildArgs: MasterProposalBuild[] = builds.map((e) => ({ estimate: e, totals: calcTotals(e) }));

      const proposalBody = generateMasterProposalHtml({
        masterName,
        builds: buildArgs,
        biz: proposalBiz(entity, settings),
        clientCompany,
        clientAddress: clientAddr,
        logoUrl: entity === "relic" ? `${window.location.origin}/relic-shield-gold.png` : undefined,
      });

      const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Combined Proposal — ${masterName.replace(/[<>"']/g, "")}</title>
  <style>
    @page { margin: 0.5in; }
    @media print { .no-print { display: none !important; } body { background: #fff; } }
    body { margin: 0; padding: 0; background: #f0f0f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  </style>
</head>
<body>
  <div class="no-print" style="position:sticky;top:0;background:#111;padding:14px 24px;display:flex;justify-content:space-between;align-items:center;gap:16px;z-index:1000;">
    <div style="display:flex;align-items:center;gap:14px;">
      <button onclick="window.close()" aria-label="Close preview" style="background:transparent;border:1px solid #555;color:#fff;width:38px;height:38px;font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;">✕</button>
      <span style="color:#fff;font-size:14px;letter-spacing:1px;">Combined Proposal Preview — ${builds.length} ${builds.length === 1 ? "build" : "builds"}</span>
    </div>
    <button onclick="window.print()" style="background:#5b642e;color:#0a0a0a;border:none;padding:10px 22px;font-size:13px;font-weight:700;cursor:pointer;letter-spacing:1px;">SAVE AS PDF / PRINT</button>
  </div>
  ${proposalBody}
</body>
</html>`;

      const win = window.open("", "_blank");
      if (win) {
        win.document.write(html);
        win.document.close();
      } else {
        alert("The preview was blocked by the browser. Allow pop-ups for this site and try again.");
      }
    } catch (e) {
      alert(`Could not build the combined preview: ${e instanceof Error ? e.message : "unknown error"}`);
    } finally {
      setPreviewingMaster(false);
    }
  }

  async function save() {
    const full = buildFull() as Record<string, unknown>;
    const base = baseRef.current || {};
    const changed: Record<string, unknown> = {};
    for (const k of Object.keys(full)) {
      if (JSON.stringify(full[k]) !== JSON.stringify(base[k])) changed[k] = full[k];
    }
    if (Object.keys(changed).length === 0) {
      setDirty(false);
      setSaved(true);
      setSaveError(null);
      return;
    }
    try {
      // Only advance the baseline and mark the form clean once the write is
      // confirmed. If it fails (e.g. an expired session), we leave the form
      // dirty with the edits intact so the next change or a manual Save retries,
      // and we surface why — instead of silently losing the work.
      await onUpdate(changed as Partial<Estimate>);
      baseRef.current = { ...base, ...changed };
      setDirty(false);
      setSaved(true);
      setSaveError(null);
    } catch (e) {
      setSaved(false);
      setSaveError(e instanceof Error ? e.message : "Couldn't save your changes.");
    }
  }

  // Autosave the estimate ~900ms after the last edit (rev bumps per change).
  useAutosave(dirty, rev, save);

  const [wrSending, setWrSending] = useState(false);
  const [wrSent, setWrSent] = useState(!!(estimate as { sent_to_wr_at?: string }).sent_to_wr_at);
  // Whether this estimate's customer is our own business (internal build).
  const [isInternalCustomer, setIsInternalCustomer] = useState(false);

  useEffect(() => {
    setWrSent(!!(estimate as { sent_to_wr_at?: string }).sent_to_wr_at);
  }, [estimate]);

  useEffect(() => {
    if (!customerId) { setIsInternalCustomer(false); return; }
    let active = true;
    axiom.from("customers").select("internal").eq("id", customerId).single().then(({ data }) => {
      if (active) setIsInternalCustomer(!!data?.internal);
    });
    return () => { active = false; };
  }, [customerId]);

  // Nexus-originated work: if a Wallflower work order points at this estimate,
  // the request came through Nexus (a Wallflower / Relic / internal request).
  // Nexus owns the client record and the client-facing quote, so Axiom shows
  // those details read-only and drops the proposal/send-to-client flow — here we
  // only build the at-cost estimate and post the number back. If a detail never
  // came over from Nexus we simply don't show it (nothing to fill in by hand).
  const [sourceWO, setSourceWO] = useState<WallflowerWorkOrder | null>(null);
  useEffect(() => {
    let active = true;
    axiom
      .from("wallflower_work_orders")
      .select("*")
      .eq("estimate_id", estimate.id)
      .maybeSingle()
      .then(({ data }) => { if (active) setSourceWO((data as WallflowerWorkOrder) || null); });
    return () => { active = false; };
  }, [estimate.id]);
  const fromNexus = !!sourceWO;

  async function sendToWR() {
    if (dirty) save();
    setWrSending(true);
    setWrSent(false);
    try {
      const res = await authedFetch("/api/send-to-wr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estimate_id: estimate.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setWrSent(true);
      // Sending to Nexus publishes the proposal — reflect "sent" immediately in
      // the UI (the server also flips these) so it doesn't linger as a draft.
      // Internal builds have no proposal/sign-off, so only stamp sent_to_wr_at.
      const sentPatch = { sent_to_wr_at: new Date().toISOString() } as Partial<Estimate>;
      if (!data.internal) {
        if (status === "draft") { setStatus("sent"); sentPatch.status = "sent"; }
        if (proposalStatus !== "sent" && proposalStatus !== "approved") {
          setProposalStatus("sent");
          sentPatch.proposal_status = "sent";
        }
      }
      onUpdate(sentPatch)
        .catch((e) => setSaveError(e instanceof Error ? e.message : "Couldn't save your changes."));
      await logActivity({
        action: "sent",
        entity: "estimate",
        entity_id: estimate.id,
        label: data.internal
          ? `Sent internal build ${estimate.estimate_number} to Nexus (project spend)`
          : `Sent estimate ${estimate.estimate_number} to WR Nexus`,
        user_name: detailUserEmail,
      });
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to send to WR");
    } finally {
      setWrSending(false);
    }
  }

  // Set the estimate status; accepting it sends the project into the Projects
  // pipeline automatically (no separate "Send to Project" step).
  async function handleStatusChange(newStatus: Estimate["status"]) {
    setStatus(newStatus);
    markDirty();
    if (newStatus === "accepted") {
      if (!estimate.custom_work_id && !createdProjectId) {
        // Standalone estimate — accepting it spawns the Relic (legacy path).
        await createProject();
      } else if (estimate.custom_work_id) {
        // Estimate was built inside an existing Relic — accepting it just moves
        // that Relic from Lead/Quoting to Active, never a second project. The
        // status guard avoids knocking an already in-progress build backward.
        await axiom.from("custom_work")
          .update({ status: "accepted", updated_at: new Date().toISOString() })
          .eq("id", estimate.custom_work_id)
          .in("status", ["new", "in_review", "quoted"]);
      }
    }
  }

  async function createProject() {
    // Never create a second project for the same estimate.
    if (estimate.custom_work_id || createdProjectId) {
      setCreatedProjectId(estimate.custom_work_id || createdProjectId);
      return;
    }
    save();

    // Calculate quoted total from estimate
    const materialsTotal = lineItems.reduce((s, li) => s + li.quantity * li.unit_price, 0);
    const laborTotal = laborItems.reduce((s, li) => s + li.cost, 0);
    const markup = markupPct > 0 ? (materialsTotal + laborTotal) * markupPct / 100 : 0;
    const quotedAmount = materialsTotal + laborTotal + markup;

    // Use captured email/phone, fall back to DB lookup if missing
    let resolvedEmail = clientEmail;
    let resolvedPhone = clientPhone;
    if (customerId && (!resolvedEmail || !resolvedPhone)) {
      const { data: cust } = await axiom.from("customers").select("email,phone").eq("id", customerId).single();
      if (cust) {
        if (!resolvedEmail) resolvedEmail = cust.email || "";
        if (!resolvedPhone) resolvedPhone = cust.phone || "";
      }
    }

    // Forward any photos that came from a Wallflower work order through the
    // estimate so they continue traveling onto the project as inspiration.
    const carriedImages = (estimate as Estimate & { images?: string[] }).images || [];

    const { data } = await axiom.from("custom_work").insert({
      entity: estimate.entity || "wallflower_relic",
      project_name: projectName || "Untitled Project",
      client_name: clientName || "",
      client_email: resolvedEmail,
      client_phone: resolvedPhone,
      customer_id: customerId || undefined,
      master_project_id: masterProjectId || undefined,
      quoted_amount: quotedAmount,
      project_description: notes || undefined,
      inspiration_images: carriedImages.length > 0 ? carriedImages : undefined,
      start_date: startDate || undefined,
      due_date: dueDate || undefined,
      // Lands in the Projects pipeline, ready to be made active when work starts.
      status: "accepted",
    }).select().single();

    if (data) {
      // Link the estimate to the new project.
      await axiom.from("estimates").update({ custom_work_id: data.id }).eq("id", estimate.id);
      onUpdate({ custom_work_id: data.id } as Partial<Estimate>)
        .catch((e) => setSaveError(e instanceof Error ? e.message : "Couldn't save your changes."));
      setCreatedProjectId(data.id);
    }
  }


  // Auto-scroll chat to bottom
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, chatLoading]);

  async function sendChat() {
    const text = chatInput.trim();
    if (!text || chatLoading) return;
    const newMessages = [...chatMessages, { role: "user" as const, content: text }];
    setChatMessages(newMessages);
    setChatInput("");
    setChatLoading(true);
    setPendingEstimate(null);
    try {
      const res = await authedFetch("/api/estimate-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: newMessages,
          estimate: { project_name: projectName, client_name: clientName, line_items: lineItems, labor_items: laborItems, markup_percent: markupPct },
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setChatMessages([...newMessages, { role: "assistant", content: data.message }]);
      if (data.estimateData) setPendingEstimate(data.estimateData);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Something went wrong";
      setChatMessages([...newMessages, { role: "assistant", content: `Error: ${msg}` }]);
    } finally {
      setChatLoading(false);
    }
  }

  function applyEstimate() {
    if (!pendingEstimate) return;
    setLineItems(pendingEstimate.line_items || []);
    setLaborItems(pendingEstimate.labor_items || []);
    setMarkupPct(pendingEstimate.markup_percent || 0);
    if (pendingEstimate.notes) setNotes(pendingEstimate.notes);
    setPendingEstimate(null);
    markDirty();
    setChatMessages((prev) => [...prev, { role: "assistant", content: "✓ Estimate applied. Review the numbers and make any adjustments, then hit Save." }]);
  }

  // What applying Claude's draft would change, shown before Apply.
  const pendingDiff = pendingEstimate
    ? diffEstimate(
        { line_items: lineItems, labor_items: laborItems, markup_percent: markupPct, adjustment },
        { line_items: pendingEstimate.line_items || [], labor_items: pendingEstimate.labor_items || [], markup_percent: pendingEstimate.markup_percent || 0, adjustment },
      )
    : null;

  // The side panel never closes, so save after each reply. Messages only: the
  // full saveChat also writes a recap into the notes every time.
  const savedChatLen = useRef((estimate.chat_history || []).length);
  useEffect(() => {
    if (!skin || chatLoading || chatMessages.length === 0 || chatMessages.length === savedChatLen.current) return;
    savedChatLen.current = chatMessages.length;
    axiom.from("estimates").update({ chat_history: chatMessages, updated_at: new Date().toISOString() }).eq("id", estimate.id)
      .then(({ error }) => { if (error) console.error("chat save failed:", error.message); });
  }, [skin, chatMessages, chatLoading, estimate.id]);

  async function saveChat() {
    if (chatMessages.length === 0) return;
    setChatSaving(true);
    setChatSaved(false);
    try {
      // Build estimate snapshot for the recap
      const snapshot = {
        materials: lineItems.map((li) => `${li.quantity}x ${li.description} @ ${money(li.unit_price)}/${li.unit}`).join("\n  "),
        materialTotal: money(materialTotal),
        labor: laborItems.map((l) => `${l.description}: ${l.hours}hrs @ ${money(l.rate)}/hr = ${money(l.cost)}`).join("\n  "),
        laborTotal: money(laborTotal),
        markup: `${markupPct}%`,
        total: money(total),
        unitCount,
      };

      // Ask Claude for a structured recap
      const res = await authedFetch("/api/estimate-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [
            ...chatMessages,
            { role: "user", content: `Give me a structured recap of this conversation for my records. Include:
1. **What was discussed** — key topics and project requirements
2. **Decisions made** — materials chosen, methods, design choices
3. **Assumptions** — anything we assumed or estimated without hard data
4. **Open questions** — anything unresolved or to verify
5. **Final estimate snapshot:**
   Materials (${snapshot.materialTotal}): ${snapshot.materials || "none"}
   Labor (${snapshot.laborTotal}): ${snapshot.labor || "none"}
   Markup: ${snapshot.markup}, Total: ${snapshot.total}${snapshot.unitCount > 1 ? `, Units: ${snapshot.unitCount}` : ""}

Keep it concise with bullet points. This is for troubleshooting later.` },
          ],
          estimate: { project_name: projectName, client_name: clientName, line_items: lineItems, labor_items: laborItems, markup_percent: markupPct },
        }),
      });
      const data = await res.json();
      const recap = data.message || "Chat saved (recap unavailable)";

      // Append recap to notes with separator
      const timestamp = formatDateTime(new Date());
      const recapBlock = `\n\n══ Claude Estimator Recap — ${timestamp} ══\n${recap}`;
      const updatedNotes = (notes || "") + recapBlock;
      setNotes(updatedNotes);

      // Save chat history + updated notes to DB
      await axiom.from("estimates").update({
        chat_history: chatMessages,
        notes: updatedNotes,
        updated_at: new Date().toISOString(),
      }).eq("id", estimate.id);

      setChatSaved(true);
      setChatMessages((prev) => [...prev, { role: "assistant", content: "✓ Chat saved. Full conversation stored on this estimate and recap added to notes." }]);
    } catch (err) {
      console.error("saveChat error:", err);
      // Fall back to saving just the raw chat without recap
      await axiom.from("estimates").update({
        chat_history: chatMessages,
        updated_at: new Date().toISOString(),
      }).eq("id", estimate.id);
      setChatSaved(true);
    } finally {
      setChatSaving(false);
    }
  }

  function closeChat() {
    // Auto-save chat if there are messages that haven't been saved yet
    if (chatMessages.length > 0 && !chatSaved && chatMessages.length !== (estimate.chat_history || []).length) {
      saveChat();
    }
    setChatOpen(false);
  }

  const pricingBlock = (
    <>
      {/* Markup + Totals */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4" data-sec="pricing">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 mb-4">Markup &amp; Totals</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm mb-4">
          <div>
            <span className="text-muted block text-xs mb-1">Materials</span>
            <span className="font-mono">{money(materialTotal)}</span>
          </div>
          <div>
            <span className="text-muted block text-xs mb-1">Labor</span>
            <span className="font-mono">{money(laborTotal)}</span>
          </div>
          <div>
            <span className="text-muted block text-xs mb-1">Subtotal</span>
            <span className="font-mono">{money(subtotal)}</span>
          </div>
          <div>
            <span className="text-muted block text-xs mb-1">Markup</span>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={markupPct || ""}
                onChange={(e) => { setMarkupPct(Number(e.target.value)); markDirty(); }}
                placeholder="0"
                className="w-16 bg-background border border-border px-2 py-1 text-sm text-foreground focus:outline-none focus:border-accent text-right font-mono"
              />
              <span className="text-muted text-sm">%</span>
            </div>
          </div>
          <div>
            <span className="text-muted block text-xs mb-1">Adjustment</span>
            <div className="flex items-center gap-2">
              <span className="text-muted text-sm">$</span>
              <input
                type="number"
                step="0.01"
                value={adjustment || ""}
                onChange={(e) => { setAdjustment(Number(e.target.value)); markDirty(); }}
                placeholder="0.00"
                title="Flat +/- to round the total to a clean number. Internal only — not shown to the client."
                className="w-20 bg-background border border-border px-2 py-1 text-sm text-foreground focus:outline-none focus:border-accent text-right font-mono"
              />
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-border pt-3">
          <div className="flex items-center gap-4 text-sm text-muted">
            {markupPct > 0 && <span>+ {money(markupAmount)} markup ({pct(markupPct)})</span>}
            {adjustment !== 0 && <span>{adjustment > 0 ? "+ " : "− "}{money(Math.abs(adjustment))} adjustment</span>}
            <div className="flex items-center gap-2">
              <span className="text-xs uppercase tracking-wider text-muted"># Units</span>
              <input
                type="number"
                min={1}
                value={unitCount}
                onChange={(e) => { setUnitCount(Math.max(1, parseInt(e.target.value) || 1)); markDirty(); }}
                className="w-14 bg-background border border-border px-2 py-1 text-sm text-foreground focus:outline-none focus:border-accent text-center font-mono"
              />
            </div>
          </div>
          <div className="text-right">
            <span className="text-xs uppercase tracking-wider text-muted mr-3">Grand Total</span>
            <span className="text-2xl font-mono font-bold text-accent">{money(total)}</span>
            {unitCount > 1 && (
              <span className="block text-sm font-mono text-muted mt-1">
                {money(total / unitCount)} / unit
              </span>
            )}
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div
      className={cn("pb-12", skin ? "flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start" : "")}
      data-wizsec={section || "all"}
      data-nexus={fromNexus ? "true" : "false"}
    >
    <div className={cn("min-w-0 space-y-6", skin && "order-2 xl:order-none")}>
      {/* Project Details */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4" data-sec="info">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">Project Details</h3>
      </div>
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 space-y-3">
          <Field label="Project / Description" value={projectName} onChange={(v) => { setProjectName(v); markDirty(); }} />
          {/* Nexus-originated requests: client details come from Nexus and are
              shown read-only. Only fields that actually came over are listed —
              nothing to fill in here. */}
          {fromNexus && sourceWO && (
            <div className="border border-accent/40 border-t-2 border-t-accent bg-accent/[0.06] p-4">
              <div className="flex items-center gap-2 mb-3">
                <span className="w-1.5 h-1.5 rounded-full bg-accent" />
                <span className="text-xs font-semibold uppercase tracking-wider text-accent">From Nexus</span>
                {sourceWO.wallflower_order_number && (
                  <span className="ml-auto text-xs text-muted font-mono">{sourceWO.wallflower_order_number}</span>
                )}
              </div>
              {(() => {
                const rows = ([
                  ["Client", sourceWO.client_name],
                  ["Company", sourceWO.client_company],
                  ["Email", sourceWO.client_email],
                  ["Phone", sourceWO.client_phone],
                  ["Occasion", sourceWO.occasion],
                  ["Event date", sourceWO.event_date],
                  ["Venue", sourceWO.venue],
                  ["Work type", sourceWO.work_type],
                  ["Submitted by", sourceWO.submitted_by],
                ] as [string, string | null | undefined][]).filter(([, v]) => v && String(v).trim());
                return rows.length > 0 ? (
                  <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                    {rows.map(([k, v]) => (
                      <div key={k}>
                        <p className="text-[10px] uppercase tracking-wider text-muted mb-0.5">{k}</p>
                        <p className="text-sm text-foreground break-words">{v}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted italic">No client details came over from Nexus — they live in the Nexus record.</p>
                );
              })()}
              <div className="mt-3 pt-3 border-t border-accent/20 flex items-center gap-2 text-xs text-muted">
                <Lock size={12} className="text-muted shrink-0" />
                Managed in Nexus — edit the client there. Nothing on this estimate is sent to the customer.
              </div>
            </div>
          )}
          <div data-ext-only className="space-y-3">
          {linkedCompanyName && customerId && selectedType === "customer" && (
            <div className="bg-accent/10 border border-accent/30 px-3 py-2 text-xs flex items-center gap-2">
              <span className="text-muted">Customer is linked to company:</span>
              <span className="text-accent font-semibold">{linkedCompanyName}</span>
              <span className="text-muted ml-auto">— shown on proposal</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <CustomerSearch onSelect={handleCustomerSelect} initialName={customerName} />
            <div ref={contactRef} className="relative">
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Contact</label>
              <input
                value={clientName}
                onChange={(e) => handleContactInput(e.target.value)}
                onFocus={() => { if (companyContacts.length > 0 && !clientName) { setContactSuggestions(companyContacts); setShowContactSuggestions(true); } }}
                placeholder={companyContacts.length > 0 ? "Type to search contacts…" : "Contact name"}
                className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
              />
              {showContactSuggestions && contactSuggestions.length > 0 && (
                <div className="absolute z-20 top-full left-0 right-0 bg-card border border-border shadow-lg mt-0.5 max-h-40 overflow-y-auto">
                  {contactSuggestions.map((c, i) => (
                    <button key={i} onMouseDown={() => pickContact(c)} className="w-full text-left px-4 py-2.5 text-sm hover:bg-background flex items-center justify-between">
                      <span>{c.name}</span>
                      <span className="text-xs text-muted">{c.email || c.phone || ""}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {/* Client email + phone — used for proposal & invoice emails */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
                Client Email
                <span className="text-[10px] text-muted/60 normal-case ml-1.5">(used for proposals & invoices)</span>
              </label>
              <input
                type="email"
                value={clientEmail}
                onChange={(e) => { setClientEmail(e.target.value); markDirty(); }}
                placeholder="client@example.com"
                className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Client Phone</label>
              <input
                type="tel"
                value={clientPhone}
                onChange={(e) => { setClientPhone(e.target.value); markDirty(); }}
                placeholder="(402) 555-0100"
                className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
              />
            </div>
          </div>
          {/* Job-site address — Relic proposals show it in the Project block */}
          {estimate.entity === "relic" && (
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
                Job-Site Address
                <span className="text-[10px] text-muted/60 normal-case ml-1.5">(shown on the proposal)</span>
              </label>
              <label className="flex items-center gap-2 mb-2 text-sm text-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={siteSameAsClient}
                  onChange={(e) => { setSiteSameAsClient(e.target.checked); markDirty(); }}
                  className="accent-accent"
                />
                Same as client address
              </label>
              {siteSameAsClient ? (
                <p className="text-xs text-muted italic">
                  {clientAddress ? `Using client address: ${clientAddress}` : "Uses the client's address once one is on file."}
                </p>
              ) : (
                <input
                  value={siteAddress}
                  onChange={(e) => { setSiteAddress(e.target.value); markDirty(); }}
                  placeholder="123 Job Site Rd, City, ST 00000"
                  className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
                />
              )}
            </div>
          )}
          </div>
          {/* Master project — optional parent grouping several builds together. */}
          <div>
            <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
              Master Project
              <span className="text-[10px] text-muted/60 normal-case ml-1.5">(optional — groups this build under a parent)</span>
            </label>
            {creatingMaster ? (
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={newMasterName}
                  onChange={(e) => setNewMasterName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); createMaster(); } if (e.key === "Escape") { setCreatingMaster(false); setNewMasterName(""); } }}
                  placeholder="New master project name…"
                  className="flex-1 bg-card border border-border px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent"
                />
                <button type="button" onClick={createMaster} disabled={busyMaster || !newMasterName.trim()} className="bg-accent text-black px-3 py-2.5 text-sm font-medium hover:opacity-90 disabled:opacity-40">Create &amp; link</button>
                <button type="button" onClick={() => { setCreatingMaster(false); setNewMasterName(""); }} className="text-muted hover:text-foreground px-2 py-2.5 text-sm">Cancel</button>
              </div>
            ) : (
              <select
                value={masterProjectId}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id === "__new__") { setCreatingMaster(true); setNewMasterName(""); return; }
                  setMasterProjectId(id);
                  markDirty();
                  const mp = masterProjects.find((m) => m.id === id);
                  if (mp) {
                    if (!clientName && mp.client_name) setClientName(mp.client_name);
                    if (!siteAddress && mp.site_address) { setSiteAddress(mp.site_address); setSiteSameAsClient(false); }
                  }
                }}
                className="w-full bg-card border border-border px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent"
              >
                <option value="">— None —</option>
                {masterProjects.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                <option value="__new__">＋ New master project…</option>
              </select>
            )}
            {masterProjectId && masterSiblings.length > 1 && (
              <div className="mt-2 flex items-start gap-2 bg-accent/5 border border-accent/30 px-3 py-2 text-xs">
                <Layers size={13} className="text-accent shrink-0 mt-0.5" />
                <span className="text-muted">
                  Grouped with {masterSiblings.length - 1} other {masterSiblings.length - 1 === 1 ? "build" : "builds"}:{" "}
                  <span className="text-foreground">{masterSiblings.filter((s) => s.id !== estimate.id).map((s) => s.project_name || s.estimate_number).join(", ")}</span>.
                  {" "}These can go out as <span className="text-accent font-medium">one combined proposal</span> — see the Send section below.
                </span>
              </div>
            )}
          </div>
          {/* Build window — places this job on the Build Calendar for planning,
              shown as "tentative" until the estimate is approved. */}
          <div>
            <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
              Build Window
              <span className="text-[10px] text-muted/60 normal-case ml-1.5">(shows on the Build Calendar, tentative until approved)</span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-muted mb-1">Start</label>
                <DateField
                  value={startDate}
                  onChange={(v) => { setStartDate(v); markDirty(); }}
                  className="w-full"
                  inputClassName="w-full text-left bg-card border border-border px-3 py-2.5 text-sm text-foreground hover:border-accent focus:outline-none focus:border-accent transition-colors"
                />
              </div>
              <div>
                <label className="block text-[11px] text-muted mb-1">Target / Due</label>
                <DateField
                  value={dueDate}
                  onChange={(v) => { setDueDate(v); markDirty(); }}
                  className="w-full"
                  inputClassName="w-full text-left bg-card border border-border px-3 py-2.5 text-sm text-foreground hover:border-accent focus:outline-none focus:border-accent transition-colors"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted mt-1 italic">Set just a target date and the calendar spans the block back by the labor estimate.</p>
          </div>
          {/* Change Order badge — links back to parent project */}
          {estimate.change_order_for_id && (
            <ChangeOrderBadge projectId={estimate.change_order_for_id} />
          )}
          <div className="flex items-center gap-4">
            <p className="text-xs text-muted font-mono">{estimate.estimate_number}</p>
            <select
              value={status}
              onChange={(e) => handleStatusChange(e.target.value as Estimate["status"])}
              className={`border px-3 py-1.5 text-sm font-semibold uppercase tracking-wider focus:outline-none ${STATUS_STYLES[status].bg} ${STATUS_STYLES[status].border} ${STATUS_STYLES[status].text}`}
            >
              {(["draft", "sent", "accepted", "rejected"] as const).map((s) => (
                <option key={s} value={s} className="bg-card text-foreground">{s.charAt(0).toUpperCase() + s.slice(1)}</option>
              ))}
            </select>
          </div>
        </div>
        {/* Total callout */}
        <div className="bg-card border border-accent/30 p-4 text-right flex-shrink-0">
          <p className="text-xs uppercase tracking-wider text-muted mb-1">Total</p>
          <p className="text-3xl font-mono font-bold text-accent">{money(total)}</p>
        </div>
      </div>
      </div>

      {/* Sales Notes — append-only communication log under client info */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4" data-sec="info">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">
            Sales Notes <span className="text-muted text-xs font-normal ml-1.5">({salesNotes.length})</span>
          </h3>
        </div>
        <p className="text-xs text-muted mb-3">
          Track communication, calls, site visits, and decisions on this estimate. Notes are timestamped and cannot be edited once added.
        </p>

        {/* Add note form */}
        <div className="flex gap-2 mb-4">
          <textarea
            value={newSalesNote}
            onChange={(e) => setNewSalesNote(e.target.value)}
            onKeyDown={(e) => {
              // ⌘/Ctrl + Enter to submit quickly
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                addSalesNote();
              }
            }}
            placeholder="Note — e.g. Called client 2pm, agreed to add the corner cabinet at +$400. Wants painted finish."
            rows={2}
            className="flex-1 bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent resize-y min-h-[60px]"
          />
          <Button
            onClick={addSalesNote}
            disabled={!newSalesNote.trim() || addingSalesNote}
            className="self-stretch"
          >
            {addingSalesNote ? "Adding…" : "Add Note"}
          </Button>
        </div>

        {/* Notes list — newest first, read-only */}
        {salesNotes.length === 0 ? (
          <p className="text-xs text-muted italic">No notes yet. Add one above.</p>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {[...salesNotes].reverse().map((n, i) => {
              const dt = new Date(n.created_at);
              return (
                <div key={`${n.created_at}-${i}`} className="bg-background border-l-2 border-accent/40 px-3 py-2">
                  <div className="flex items-center justify-between mb-1 text-xs text-muted">
                    <span className="font-medium text-foreground/80">
                      {n.author ? n.author.split("@")[0] : "Team"}
                    </span>
                    <span title={dt.toISOString()}>
                      {dt.toLocaleString("en-US", {
                        month: "short", day: "numeric", year: "numeric",
                        hour: "numeric", minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="text-sm text-foreground whitespace-pre-wrap">{n.text}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tagged notes — the threaded Notes feature, two-way with the Notes page
          (and anything Claude adds over MCP) for this quote. */}
      <div data-sec="info">
        <RecordNotesPanel recordType="quote" recordId={estimate.id} entity={estimate.entity || "relic"} />
      </div>

      {/* Line Items & Labor */}
      <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4" data-sec="materials">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">Line Items &amp; Labor</h3>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: line items — also a drag-and-drop target for list/quote files */}
        <div
          className="relative"
          onDragOver={(e) => { e.preventDefault(); if (!dragOver) setDragOver(true); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false); }}
          onDrop={handleMaterialsDrop}
        >
          {dragOver && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-accent bg-background/92 pointer-events-none text-center px-4">
              <FileUp size={24} className="text-accent" />
              <p className="text-sm font-medium text-foreground">Drop to import</p>
              <p className="text-[11px] text-muted">
                Lists: <span className="font-mono text-foreground">.json .csv .txt</span>
                {"  ·  "}
                Quotes: <span className="font-mono text-foreground">.pdf, images</span>
              </p>
            </div>
          )}
          <div className="flex items-center justify-between mb-1.5">
            <h3 className="text-xs uppercase tracking-wider text-muted">Materials & Line Items</h3>
            <div className="flex items-center gap-3">
              <button onClick={() => listInputRef.current?.click()} disabled={importingList} title="Load a JSON or CSV line-item list (e.g. built in Claude Desktop)" className="text-accent text-xs flex items-center gap-1 disabled:opacity-50">
                {importingList ? <Loader2 size={12} className="animate-spin" /> : <FileUp size={12} />} {importingList ? "Importing…" : "Import List"}
              </button>
              <button onClick={() => quoteInputRef.current?.click()} disabled={importingQuote} className="text-accent text-xs flex items-center gap-1 disabled:opacity-50">
                {importingQuote ? <Loader2 size={12} className="animate-spin" /> : <Paperclip size={12} />} {importingQuote ? "Reading quote…" : "Import Quote"}
              </button>
              <button onClick={addLine} className="text-accent text-xs flex items-center gap-1">
                <Plus size={12} /> Add Custom Item
              </button>
            </div>
            <input
              ref={quoteInputRef}
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) importQuote(f); e.target.value = ""; }}
            />
            <input
              ref={listInputRef}
              type="file"
              accept=".json,.csv,application/json,text/csv,text/plain"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) importList(f); e.target.value = ""; }}
            />
          </div>
          <p className="text-[11px] text-muted/70 mb-3 flex items-center gap-1.5">
            <FileUp size={11} className="shrink-0 text-muted/60" />
            Drag &amp; drop to import — lists <span className="font-mono text-muted">.json .csv .txt</span>, quotes <span className="font-mono text-muted">.pdf</span> / images
          </p>
          {quoteMsg && (
            <p className="text-xs text-muted mb-3 bg-card border border-border rounded-lg px-3 py-2">{quoteMsg}</p>
          )}
          {lineItems.length === 0 ? (
            <p className="text-muted text-sm bg-card border border-border p-4">
              {vendorId ? "Click catalog items to add, or use Add Custom Item." : "Select a vendor to load their catalog, or add custom items manually."}
            </p>
          ) : (
            <div>
              <div className="grid grid-cols-[60px_1fr_60px_90px_50px_75px_28px] gap-1.5 mb-1 px-1">
                {["Item #", "Description", "Qty", "Unit Price", "Unit", "Total", ""].map((h) => (
                  <span key={h} className="text-[10px] uppercase tracking-wider text-muted">{h}</span>
                ))}
              </div>
              <div className="space-y-1.5">
                {lineItems.map((li, i) => (
                  <div key={i} className="grid grid-cols-[60px_1fr_60px_90px_50px_75px_28px] gap-1.5 items-center">
                    <input value={li.item_number} onChange={(e) => updateLine(i, "item_number", e.target.value)} placeholder="—" className="bg-card border border-border px-2 py-2 text-xs text-foreground focus:outline-none focus:border-accent font-mono" />
                    <input value={li.description} onChange={(e) => updateLine(i, "description", e.target.value)} placeholder="Description" className="bg-card border border-border px-2 py-2 text-xs text-foreground focus:outline-none focus:border-accent" />
                    <input type="number" value={li.quantity || ""} onChange={(e) => updateLine(i, "quantity", Number(e.target.value))} className="bg-card border border-border px-2 py-2 text-xs text-foreground focus:outline-none focus:border-accent text-right" />
                    <div className="relative">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted pointer-events-none">$</span>
                      <input type="number" value={li.unit_price || ""} onChange={(e) => updateLine(i, "unit_price", Number(e.target.value))} className="bg-card border border-border pl-4 pr-2 py-2 text-xs text-foreground focus:outline-none focus:border-accent text-right w-full" />
                    </div>
                    <input value={li.unit} onChange={(e) => updateLine(i, "unit", e.target.value)} placeholder="ea" className="bg-card border border-border px-2 py-2 text-xs text-foreground focus:outline-none focus:border-accent" />
                    <span className="text-xs font-mono text-right">{money((li.quantity || 0) * (li.unit_price || 0))}</span>
                    <button onClick={() => removeLine(i)} className="text-muted hover:text-red-500"><Trash2 size={13} /></button>
                  </div>
                ))}
              </div>
              <div className="flex justify-between items-center mt-2">
                {unitCount > 1 ? (
                  <span className="text-xs font-mono text-muted">{money(materialTotal / unitCount)} / unit</span>
                ) : <span />}
                <span className="text-sm font-mono text-muted">Materials subtotal: <span className="text-foreground">{money(materialTotal)}</span></span>
              </div>
            </div>
          )}
        </div>

        {/* Right: vendor catalog */}
        <div>
          <div className="mb-3">
            <div className="flex items-end justify-between mb-1.5">
              <label className="text-xs uppercase tracking-wider text-muted">Vendor Catalog</label>
              <button
                type="button"
                onClick={() => setShowNewItem(true)}
                className="text-accent text-xs flex items-center gap-1 hover:underline"
                title="Add a new item to inventory and this estimate"
              >
                <Plus size={12} /> New item
              </button>
            </div>
            <select
              value={vendorId}
              onChange={(e) => { setVendorId(e.target.value); setCatalogSearch(""); }}
              className="w-full bg-card border border-border px-3 py-2.5 text-foreground text-sm focus:outline-none focus:border-accent"
            >
              <option value="">Select a vendor...</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            {vendors.length === 0 && (
              <p className="text-xs text-muted mt-1">No vendors yet. Add one in <a href="/axiom/inventory" className="text-accent underline">Inventory → Vendors</a>.</p>
            )}
          </div>

          {/* Search — always available; searches the whole catalog, no vendor needed */}
          <div className="relative mb-2">
            <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Search all products… e.g. 3/4 birch ply"
              className="w-full bg-card border border-border pl-8 pr-4 py-2 text-xs text-foreground focus:outline-none focus:border-accent"
            />
          </div>

          {searchingCatalog ? (
            filteredCatalog.length === 0 ? (
              <p className="text-muted text-sm bg-card border border-border p-3">
                No catalog matches for &ldquo;{catalogSearch}&rdquo;.
              </p>
            ) : (
              <>
                <p className="text-[11px] text-muted mb-1.5">{filteredCatalog.length} match{filteredCatalog.length === 1 ? "" : "es"} across your catalog</p>
                <div className="space-y-1 max-h-[320px] overflow-y-auto">
                  {filteredCatalog.map(catalogRow)}
                </div>
              </>
            )
          ) : vendorId ? (
            <>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-muted flex items-center gap-1">
                  <Package size={12} /> {vendorName} ({catalog.length} items)
                </span>
              </div>
              {catalog.length === 0 ? (
                <p className="text-muted text-sm bg-card border border-border p-3">No items in this vendor&apos;s catalog yet.</p>
              ) : (
                <div className="space-y-1 max-h-[320px] overflow-y-auto">
                  {catalog.map(catalogRow)}
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center justify-center h-24 text-muted text-sm border border-border bg-card text-center px-3">
              Search the full catalog above, or pick a vendor to browse.
            </div>
          )}
        </div>
      </div>

      {showNewItem && (
        <NewInventoryLineItemModal
          vendorId={vendorId}
          vendorName={vendorName}
          onClose={() => setShowNewItem(false)}
          onSaved={(line) => {
            setLineItems((prev) => [...prev, line]);
            markDirty();
            setShowNewItem(false);
          }}
        />
      )}

      {/* Labor */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <button onClick={() => setLaborOpen(!laborOpen)} className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted hover:text-foreground">
            {laborOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            Labor
          </button>
          <button onClick={addLabor} className="text-accent text-xs flex items-center gap-1">
            <Plus size={12} /> Add Labor
          </button>
        </div>
        {laborOpen && (
          laborItems.length === 0 ? (
            <p className="text-muted text-sm">No labor entries — click Add Labor.</p>
          ) : (
            <div>
              <div className="grid grid-cols-[1fr_80px_80px_90px_28px] gap-2 mb-1 px-1">
                {["Description", "Hours", "Rate", "Cost", ""].map((h) => (
                  <span key={h} className="text-[10px] uppercase tracking-wider text-muted">{h}</span>
                ))}
              </div>
              <div className="space-y-1.5">
                {laborItems.map((l, i) => (
                  <div key={i} className="grid grid-cols-[1fr_80px_80px_90px_28px] gap-2 items-center">
                    <input value={l.description} onChange={(e) => updateLabor(i, "description", e.target.value)} placeholder="Description" className="bg-card border border-border px-2 py-2 text-sm text-foreground focus:outline-none focus:border-accent" />
                    <input type="number" value={l.hours || ""} onChange={(e) => updateLabor(i, "hours", Number(e.target.value))} placeholder="hrs" className="bg-card border border-border px-2 py-2 text-sm text-foreground focus:outline-none focus:border-accent text-right" />
                    <input type="number" value={l.rate || ""} onChange={(e) => updateLabor(i, "rate", Number(e.target.value))} placeholder="$/hr" className="bg-card border border-border px-2 py-2 text-sm text-foreground focus:outline-none focus:border-accent text-right" />
                    <span className="text-sm font-mono text-right">{money(l.cost || 0)}</span>
                    <button onClick={() => removeLabor(i)} className="text-muted hover:text-red-500"><Trash2 size={13} /></button>
                  </div>
                ))}
              </div>
              <div className="flex justify-between items-center mt-2">
                {unitCount > 1 ? (
                  <span className="text-xs font-mono text-muted">{money(laborTotal / unitCount)} / unit</span>
                ) : <span />}
                <span className="text-sm font-mono text-muted">Labor subtotal: <span className="text-foreground">{money(laborTotal)}</span></span>
              </div>
            </div>
          )
        )}
      </div>
      </div>

      {!skin && pricingBlock}

      {/* Notes */}
      <div data-sec="info">
        <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Notes</label>
        <textarea value={notes} onChange={(e) => { setNotes(e.target.value); markDirty(); }} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent min-h-[80px] resize-y" />
      </div>

      {/* Field Notes — markup photos saved from the iPad app */}
      <div data-sec="proposal">
        <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
          Field Notes <span className="text-muted normal-case font-normal">({fieldNotes.length})</span>
        </label>
        {fieldNotes.length === 0 ? (
          <p className="text-muted text-xs italic">No field notes yet. Photos and sketches saved to this estimate from the iPad will appear here, and they'll travel onto the project when you Send to Project.</p>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-3">
            {fieldNotes.map((url) => (
              <div key={url} className="bg-card border border-border group relative aspect-square">
                <a href={url} target="_blank" rel="noopener noreferrer">
                  <img src={url} alt="Field note" className="w-full h-full object-cover hover:opacity-80 transition-opacity" />
                </a>
                <button
                  onClick={() => removeFieldNote(url)}
                  className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center hover:bg-red-600 opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Remove field note"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Internal (Nexus) requests send no client-facing proposal — the at-cost
          total posts back to Nexus, where Wallflower sends the quote. */}
      {fromNexus && (
        <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4" data-sec="proposal">
          <div className="flex items-start gap-3">
            <ExternalLink size={18} className="text-accent shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="text-foreground font-medium">At-cost total posts back to Nexus</p>
              <p className="text-muted text-xs mt-1 leading-relaxed">
                This is an internal (Nexus) request — no proposal, sign-off, or client-facing
                document is produced here. Wallflower sends the quote from Nexus; Axiom just
                returns the number. Use <span className="text-foreground">Send to Nexus (internal)</span> below.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Proposal — moved from project detail. Build the client-facing proposal here. */}
      <div data-ext-only className="bg-card border border-border border-t-2 border-t-accent/30 p-4" data-sec="proposal">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3">
            Proposal
          </h3>
          <span
            className={`text-[10px] uppercase tracking-wider px-2 py-1 border ${
              proposalStatus === "approved" ? "border-green-500 text-green-400 bg-green-500/10"
                : proposalStatus === "sent" ? "border-blue-400 text-blue-400 bg-blue-400/10"
                : "border-muted text-muted"
            }`}
          >
            {proposalStatus === "approved" ? "Approved by Client" : proposalStatus === "sent" ? "Sent" : "Draft"}
          </span>
        </div>

        {proposalStatus === "approved" && proposalApprovedAt && (
          <p className="text-xs text-green-400 mb-3">
            Approved {new Date(proposalApprovedAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}
          </p>
        )}
        {proposalStatus === "sent" && proposalSentAt && (
          <p className="text-xs text-blue-400 mb-3">
            Sent {new Date(proposalSentAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}
          </p>
        )}

        {/* Highlights */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wider text-muted">Highlights</p>
            <button onClick={addHighlight} className="text-accent text-xs flex items-center gap-1">
              <Plus size={12} /> Add Highlight
            </button>
          </div>
          {proposalHighlights.length === 0 ? (
            <p className="text-muted text-xs italic">No highlights yet. Add bullet points the client should see (e.g. &ldquo;Premium hardware&rdquo;, &ldquo;On-site finish&rdquo;).</p>
          ) : (
            <div className="space-y-2">
              {proposalHighlights.map((h, i) => (
                <div key={i} className="bg-background border border-border p-2">
                  <div className="flex items-center gap-2 mb-1.5">
                    <input
                      value={h.title}
                      onChange={(e) => updateHighlight(i, "title", e.target.value)}
                      placeholder="Title"
                      className="flex-1 bg-card border border-border px-2 py-1.5 text-sm font-medium text-foreground focus:outline-none focus:border-accent"
                    />
                    <button onClick={() => removeHighlight(i)} className="text-muted hover:text-red-500">
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <textarea
                    value={h.body}
                    onChange={(e) => updateHighlight(i, "body", e.target.value)}
                    placeholder="Description"
                    className="w-full bg-card border border-border px-2 py-1.5 text-xs text-foreground focus:outline-none focus:border-accent min-h-[50px] resize-y"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Scope */}
        <div className="mb-4">
          <p className="text-xs uppercase tracking-wider text-muted mb-1.5">{skin ? "Scope the client sees" : "Scope of Work"}</p>
          <textarea
            value={proposalScope.body}
            onChange={(e) => { setProposalScope({ ...proposalScope, body: e.target.value }); markDirty(); }}
            placeholder="Describe what's included in the project — materials, dimensions, finish, delivery, etc."
            className="w-full bg-background border border-border px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent min-h-[100px] resize-y"
          />
        </div>

        {/* Final Drawing — the approved build drawing shown on the proposal */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wider text-muted">Final Drawing</p>
            <label className="text-accent text-xs flex items-center gap-1 cursor-pointer hover:text-accent/80">
              <Plus size={12} /> {uploadingDrawing ? "Uploading…" : proposalFinalDrawing ? "Replace" : "Upload Drawing"}
              <input
                type="file"
                accept="image/*"
                disabled={uploadingDrawing}
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadFinalDrawing(f); e.target.value = ""; }}
              />
            </label>
          </div>
          {proposalFinalDrawing ? (
            <div className="relative border border-border group">
              <img src={proposalFinalDrawing} alt="Final drawing" className="w-full object-contain max-h-64 bg-background" />
              <button
                type="button"
                onClick={() => { setProposalFinalDrawing(""); markDirty(); }}
                className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity"
                title="Remove drawing"
              >
                <X size={10} />
              </button>
            </div>
          ) : (
            <p className="text-muted text-xs italic">
              Upload the approved build drawing (export from the bar designer / parts studio as an image, or a CAD render). Shown prominently on the proposal so the client approves the design, not just the words.
            </p>
          )}
        </div>

        {/* Schedule — optional phase/timing rows */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wider text-muted">Schedule <span className="text-muted/60 normal-case ml-1.5">(optional)</span></p>
            <button
              type="button"
              onClick={() => { setProposalSchedule([...proposalSchedule, { phase: "", timing: "" }]); markDirty(); }}
              className="text-accent text-xs flex items-center gap-1 hover:text-accent/80"
            >
              <Plus size={12} /> Add Phase
            </button>
          </div>
          {proposalSchedule.length === 0 ? (
            <p className="text-muted text-xs italic">
              Optional. Add phases (Design &amp; approval, Fabrication, Delivery…) with a timing so the client sees the timeline alongside the design and price.
            </p>
          ) : (
            <div className="space-y-2">
              {proposalSchedule.map((row, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={row.phase}
                    placeholder="Phase (e.g. Fabrication)"
                    onChange={(e) => { const next = [...proposalSchedule]; next[i] = { ...next[i], phase: e.target.value }; setProposalSchedule(next); markDirty(); }}
                    className="flex-1 bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
                  />
                  <input
                    value={row.timing}
                    placeholder="Timing (e.g. 1–2 weeks)"
                    onChange={(e) => { const next = [...proposalSchedule]; next[i] = { ...next[i], timing: e.target.value }; setProposalSchedule(next); markDirty(); }}
                    className="w-40 bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={() => { setProposalSchedule(proposalSchedule.filter((_, j) => j !== i)); markDirty(); }}
                    className="text-muted hover:text-red-500"
                    title="Remove phase"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Project Images — uploads for the proposal cover + body gallery */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wider text-muted">
              Project Images <span className="text-muted/60 normal-case ml-1.5">({proposalImages.length})</span>
            </p>
            <label className="text-accent text-xs flex items-center gap-1 cursor-pointer hover:text-accent/80">
              <Plus size={12} /> {uploadingImage ? "Uploading…" : "Upload Image"}
              <input
                type="file"
                accept="image/*"
                disabled={uploadingImage}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadProposalImage(file);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          {proposalImages.length === 0 ? (
            <p className="text-muted text-xs italic">
              Upload photos of similar work to show the client what to expect. The first image becomes the cover by default — click any image to mark it as the cover.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {proposalImages.map((url) => {
                const isCover = url === coverImageUrl;
                return (
                  <div
                    key={url}
                    className={cn(
                      "relative aspect-square border-2 group cursor-pointer",
                      isCover ? "border-accent" : "border-border hover:border-accent/50"
                    )}
                    onClick={() => setAsCover(url)}
                    title={isCover ? "Cover image" : "Click to set as cover"}
                  >
                    <img src={url} alt="Project" className="w-full h-full object-cover" />
                    {isCover && (
                      <div className="absolute top-1 left-1 bg-accent text-background text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5">
                        Cover
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); removeProposalImage(url); }}
                      className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Remove image"
                    >
                      <X size={10} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {coverImageUrl && proposalImages.length > 0 && (
            <p className="text-[11px] text-muted mt-2 italic">
              Cover image renders as a full first page in the proposal PDF, with the project + client name beneath.
            </p>
          )}
        </div>

        {/* Documents / Attachments — PDFs & files the client can download from the proposal */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs uppercase tracking-wider text-muted">
              Documents &amp; Attachments <span className="text-muted/60 normal-case ml-1.5">({proposalDocuments.length})</span>
            </p>
            <label className="text-accent text-xs flex items-center gap-1 cursor-pointer hover:text-accent/80">
              <Plus size={12} /> {uploadingDoc ? "Uploading…" : "Attach File"}
              <input
                type="file"
                accept=".pdf,application/pdf,.doc,.docx,.xls,.xlsx,.csv,image/*"
                disabled={uploadingDoc}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadProposalDocument(file);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          {proposalDocuments.length === 0 ? (
            <p className="text-muted text-xs italic">
              Attach a PDF or other document (spec sheet, drawing, warranty, etc.). It appears as a download link on the proposal for the client.
            </p>
          ) : (
            <div className="space-y-1.5">
              {proposalDocuments.map((doc) => (
                <div key={doc.url} className="flex items-center justify-between gap-2 bg-card border border-border px-3 py-2">
                  <a href={doc.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 min-w-0 text-sm text-foreground hover:text-accent">
                    <FileText size={14} className="shrink-0 text-muted" />
                    <span className="truncate">{doc.name}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => removeProposalDocument(doc.url)}
                    className="text-muted hover:text-red-500 shrink-0"
                    title="Remove attachment"
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Include field notes toggle */}
        <div className="mb-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={proposalImagesIncluded}
              onChange={(e) => { setProposalImagesIncluded(e.target.checked); markDirty(); }}
              className="accent-accent"
            />
            <span className="text-xs text-foreground">
              Include {fieldNotes.length} field note{fieldNotes.length === 1 ? "" : "s"} in the proposal
            </span>
          </label>
        </div>

        {/* Deposit % — overrides the global default for this estimate.
            Pay in Full toggle disables the deposit and switches the proposal
            language to a single "Paid in Full" line. */}
        <div className="mb-4">
          <p className="text-xs uppercase tracking-wider text-muted mb-1.5">Deposit %</p>
          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={payInFull ? "" : depositPercent}
              onChange={(e) => { setDepositPercent(e.target.value); markDirty(); }}
              disabled={payInFull}
              placeholder="Use business default"
              className={cn(
                "w-32 bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent",
                payInFull && "opacity-40 bg-black text-muted cursor-not-allowed"
              )}
            />
            <button
              type="button"
              onClick={() => { setPayInFull((v) => !v); markDirty(); }}
              className={cn(
                "text-xs px-3 py-2 border transition-colors",
                payInFull
                  ? "border-green-500/60 bg-green-500/15 text-green-400"
                  : "border-border text-muted hover:border-accent hover:text-foreground"
              )}
            >
              {payInFull ? "✓ Paid in Full" : "Pay in Full"}
            </button>
            <span className="text-xs text-muted">
              {payInFull
                ? `${money(total)} due in full`
                : depositPercent
                  ? `Deposit ${money((total * Number(depositPercent)) / 100)} · Balance ${money(total - (total * Number(depositPercent)) / 100)}`
                  : "Leave blank to use the deposit % from Settings"}
            </span>
          </div>
        </div>

        {/* Cost preview — auto-calculated from line items + labor + markup */}
        <div className="bg-background border border-border p-3 mb-4">
          <p className="text-xs uppercase tracking-wider text-muted mb-2">Cost (auto-calculated)</p>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-muted">Materials</span><span className="font-mono">{money(materialTotal)}</span></div>
            <div className="flex justify-between"><span className="text-muted">Labor</span><span className="font-mono">{money(laborTotal)}</span></div>
            {markupPct > 0 && (
              <div className="flex justify-between"><span className="text-muted">Markup ({markupPct}%)</span><span className="font-mono">{money(markupAmount)}</span></div>
            )}
            <div className="flex justify-between border-t border-border pt-1 mt-1">
              <span className="font-semibold">Total</span>
              <span className="font-mono font-bold text-accent">{money(total)}</span>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={previewProposalPdf}>
            <FileText size={14} className="mr-1" /> Preview PDF
          </Button>
          <Button onClick={openEmailPreview} disabled={sendingProposal || !clientName || !clientEmail}>
            {sendingProposal ? "Sending…" : proposalStatus === "draft" ? "Send Proposal to Client" : "Re-Send Proposal"}
          </Button>
          {proposalToken && (
            <>
              <Button variant="outline" onClick={copyProposalUrl}>
                <Copy size={14} className="mr-1" /> Copy Link
              </Button>
              <Button variant="outline" onClick={() => window.open(`/proposal/${proposalToken}`, "_blank")}>
                <ExternalLink size={14} className="mr-1" /> Open Live Proposal
              </Button>
              <Button variant="outline" onClick={() => openAuditTrail(estimate.id)}>
                <FileText size={14} className="mr-1" /> Audit Trail
              </Button>
            </>
          )}
        </div>
        {(!clientName || !clientEmail) && (
          <p className="text-xs text-muted mt-2 italic">
            Add a client {!clientName && !clientEmail ? "name and email" : !clientName ? "name" : "email"} above before sending the proposal.
          </p>
        )}

        {/* Combined master proposal — one proposal/signature covering every
            build grouped under this master. Only shown when there's more than
            one build to combine. */}
        {masterProjectId && masterSiblings.length > 1 && (
          <div className="mt-4 bg-accent/5 border border-accent/40 p-3">
            <div className="flex items-center gap-2 mb-1.5">
              <Layers size={14} className="text-accent" />
              <span className="text-sm font-semibold">Combined Master Proposal</span>
              {masterMeta?.proposal_status === "approved" && <span className="text-[10px] uppercase tracking-wider bg-green-600/20 text-green-500 px-1.5 py-0.5 rounded">Signed</span>}
              {masterMeta?.proposal_status === "sent" && <span className="text-[10px] uppercase tracking-wider bg-accent/20 text-accent px-1.5 py-0.5 rounded">Sent</span>}
            </div>
            <p className="text-xs text-muted mb-2.5">
              Sends <span className="text-foreground">one proposal</span> for all {masterSiblings.length} builds under this master — the client signs once and all are approved:
              {" "}<span className="text-foreground">{masterSiblings.map((s) => s.project_name || s.estimate_number).join(", ")}</span>.
            </p>
            <div className="flex gap-2 flex-wrap">
              <Button variant="outline" onClick={previewMasterProposalPdf} disabled={previewingMaster}>
                {previewingMaster ? <><Loader2 size={14} className="mr-1 animate-spin" /> Building…</> : <><Eye size={14} className="mr-1" /> Preview Combined</>}
              </Button>
              <Button onClick={sendMasterProposal} disabled={sendingMaster || !clientName || !clientEmail}>
                {sendingMaster ? <><Loader2 size={14} className="mr-1 animate-spin" /> Sending…</> : <><Send size={14} className="mr-1" /> {masterMeta?.proposal_status === "sent" || masterMeta?.proposal_status === "approved" ? "Re-Send Combined Proposal" : "Send Combined Proposal"}</>}
              </Button>
              {masterMeta?.proposal_token && (
                <>
                  <Button variant="outline" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/proposal/master/${masterMeta.proposal_token}`); }}>
                    <Copy size={14} className="mr-1" /> Copy Link
                  </Button>
                  <Button variant="outline" onClick={() => window.open(`/proposal/master/${masterMeta.proposal_token}`, "_blank")}>
                    <ExternalLink size={14} className="mr-1" /> Open Combined Proposal
                  </Button>
                </>
              )}
            </div>
            <p className="text-[11px] text-muted mt-2 italic">Each build still becomes its own project in the pipeline. Sent to the client email on these builds.</p>
          </div>
        )}

        {/* Proposal expiration — so you can see at a glance whether the live
            proposal is still valid before resending. The client's proposal
            page hard-blocks once past the expiry; re-sending refreshes it to a
            fresh 30-day window. Hidden once approved (expiry no longer gates). */}
        {proposalToken && proposalStatus === "sent" && proposalExpiresAt && (() => {
          const expMs = new Date(proposalExpiresAt).getTime();
          const daysLeft = Math.ceil((expMs - Date.now()) / 86400000);
          const expired = daysLeft < 0;
          const soon = !expired && daysLeft <= 5;
          return (
            <p className={cn(
              "text-xs mt-2",
              expired ? "text-red-500 font-semibold" : soon ? "text-amber-500" : "text-muted"
            )}>
              {proposalSentAt && <>Sent {formatDate(proposalSentAt)} · </>}
              {expired
                ? `Expired ${formatDate(proposalExpiresAt)} — re-send to refresh the 30-day window.`
                : `Valid through ${formatDate(proposalExpiresAt)} (${daysLeft} day${daysLeft === 1 ? "" : "s"} left)`}
            </p>
          );
        })()}

        {/* Deposit paid → creates the project. Only shown after acceptance. */}
        {proposalStatus === "approved" && !estimate.deposit_paid_at && (
          <div className="mt-4 pt-4 border-t border-border">
            <p className="text-xs uppercase tracking-wider text-muted mb-2">Next Step</p>
            <p className="text-sm text-foreground mb-3">
              Once the deposit is paid, mark it here to create the project.
            </p>
            <Button onClick={markDepositPaid} className="bg-green-600 hover:bg-green-700 text-white">
              <CheckCircle2 size={14} className="mr-1" /> Mark Deposit Paid &amp; Create Project
            </Button>
          </div>
        )}
        {estimate.deposit_paid_at && estimate.custom_work_id && (
          <div className="mt-4 pt-4 border-t border-border">
            <p className="text-xs text-green-400 mb-2">
              ✓ Deposit paid {formatDate(estimate.deposit_paid_at)}
            </p>
            <Button variant="outline" onClick={() => router.push("/axiom/projects")}>
              <Hammer size={14} className="mr-1" /> View Project
            </Button>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex gap-3 pt-4 border-t border-border flex-wrap items-center">
        <SaveButton dirty={dirty} saved={saved} onClick={save} />
        {saveError && (
          <span className="basis-full text-xs text-red-500 font-medium">
            {saveError}
          </span>
        )}
        {(estimate.custom_work_id || createdProjectId) ? (
          <a
            href={`/axiom/projects?id=${estimate.custom_work_id || createdProjectId}`}
            className="inline-flex items-center gap-1.5 text-sm text-green-500 hover:underline"
          >
            <Hammer size={14} /> In Projects pipeline — open
          </a>
        ) : (
          <span className="text-[11px] text-muted">Mark <span className="text-foreground font-medium">Accepted</span> to send to the Projects pipeline.</span>
        )}
        {nexusConnected && (
        <button
          onClick={sendToWR}
          disabled={wrSending}
          className={`flex items-center gap-2 px-3 py-2 border text-sm transition-colors ${
            wrSent
              ? dirty
                ? "border-amber-400/50 text-amber-300 bg-amber-400/10 hover:bg-amber-400/20"
                : "border-green-500/50 text-green-400 bg-green-500/10 hover:bg-green-500/20"
              : "border-blue-500/50 text-blue-400 hover:bg-blue-500/10"
          }`}
        >
          {wrSending ? (
            <><Loader2 size={14} className="animate-spin" /> Sending...</>
          ) : wrSent && dirty ? (
            <><ExternalLink size={14} /> {isInternalCustomer ? "Update Nexus (internal)" : "Update WR"}</>
          ) : wrSent ? (
            <><RefreshCw size={14} /> {isInternalCustomer ? "Resend (internal)" : "Resend to WR"}</>
          ) : (
            <><ExternalLink size={14} /> {isInternalCustomer ? "Send to Nexus (internal)" : "Send to WR Nexus"}</>
          )}
        </button>
        )}
        {nexusConnected && isInternalCustomer && (
          <span className="text-[11px] text-muted">Internal build — cost only, at cost, no proposal or sign-off.</span>
        )}
        <button
          onClick={() => setChatOpen(true)}
          className={cn(
            "flex items-center gap-2 px-3 py-2 border text-sm transition-colors",
            skin && "xl:hidden",
            (estimate.chat_history && estimate.chat_history.length > 0)
              ? "border-accent text-accent bg-accent/5 hover:bg-accent/10"
              : "border-accent/50 text-accent hover:bg-accent/10"
          )}
        >
          <Sparkles size={14} />
          {(estimate.chat_history && estimate.chat_history.length > 0) ? "View Chat" : "Ask Claude"}
          {(estimate.chat_history && estimate.chat_history.length > 0) && (
            <span className="text-[10px] bg-accent/20 px-1.5 py-0.5 rounded-full">{estimate.chat_history.length}</span>
          )}
        </button>
        {confirmDelete ? (
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-red-500 text-sm">Delete this estimate?</span>
            <Button variant="outline" size="sm" onClick={onDelete}>Yes, Delete</Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
          </div>
        ) : (
          <button onClick={() => setConfirmDelete(true)} className="text-muted hover:text-red-500 text-sm flex items-center gap-1 ml-auto">
            <Trash2 size={14} /> Delete
          </button>
        )}
      </div>

      {showLoadQuote && (
        <LoadQuoteModal
          total={total}
          currentProjectId={estimate.custom_work_id}
          onClose={() => setShowLoadQuote(false)}
          onLoad={async (projectId) => {
            await axiom.from("custom_work").update({ quoted_amount: total, updated_at: new Date().toISOString() }).eq("id", projectId);
            await axiom.from("estimates").update({ custom_work_id: projectId, status: "accepted", updated_at: new Date().toISOString() }).eq("id", estimate.id);
            setStatus("accepted");
            setShowLoadQuote(false);
            // Mirror "accepted" back to Wallflower if relevant.
            authedFetch("/api/wallflower-status", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ source: { estimateId: estimate.id }, status: "accepted" }),
            }).catch((err) => console.error("[wallflower-status] notify failed:", err));
          }}
        />
      )}

      {/* ── Claude chat drawer ── */}
      {chatOpen && (
        <>
          <div className="fixed inset-0 bg-black/30 z-40" onClick={closeChat} />
          <div className="fixed right-0 top-0 h-full w-full max-w-md bg-background border-l border-border z-50 flex flex-col shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="text-accent" />
                <span className="font-semibold text-sm">Claude — AI Estimator</span>
              </div>
              <div className="flex items-center gap-2">
                {chatMessages.length > 0 && (
                  <button
                    onClick={saveChat}
                    disabled={chatSaving || chatSaved}
                    className={cn(
                      "text-xs px-2.5 py-1.5 border transition-colors flex items-center gap-1",
                      chatSaved
                        ? "border-green-500/50 text-green-400"
                        : "border-border text-muted hover:text-accent hover:border-accent"
                    )}
                  >
                    {chatSaving ? (
                      <><Loader2 size={10} className="animate-spin" /> Saving...</>
                    ) : chatSaved ? (
                      <><CheckCircle2 size={10} /> Saved</>
                    ) : (
                      "Save Chat"
                    )}
                  </button>
                )}
                <button onClick={closeChat} className="text-muted hover:text-foreground"><X size={18} /></button>
              </div>
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {chatMessages.length === 0 && (
                <div className="text-center py-12 space-y-3">
                  <Sparkles size={32} className="text-accent/40 mx-auto" />
                  <p className="text-muted text-sm">Describe the project and I&apos;ll build the estimate.</p>
                  <div className="space-y-1 text-xs text-muted/60">
                    <p>Try: &quot;Steel and walnut dining table, 8ft, powder coat base&quot;</p>
                    <p>Or: &quot;Built-in bookcase, white oak, 10ft wide, floor to ceiling&quot;</p>
                  </div>
                </div>
              )}
              {chatMessages.map((msg, i) => (
                <div key={i} className={cn("flex", msg.role === "user" ? "justify-end" : "justify-start")}>
                  <div className={cn(
                    "max-w-[85%] px-3 py-2 text-sm rounded",
                    msg.role === "user"
                      ? "bg-accent text-white"
                      : "bg-card border border-border text-foreground"
                  )}>
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  </div>
                </div>
              ))}
              {chatLoading && (
                <div className="flex justify-start">
                  <div className="bg-card border border-border px-3 py-2 rounded flex items-center gap-2">
                    <Loader2 size={14} className="animate-spin text-accent" />
                    <span className="text-sm text-muted">Thinking…</span>
                  </div>
                </div>
              )}
              {/* Apply estimate button */}
              {pendingEstimate && (
                <div className="bg-accent/10 border border-accent/30 rounded p-3 space-y-2">
                  <p className="text-sm font-medium text-accent">Estimate ready</p>
                  <p className="text-xs text-muted">
                    {pendingEstimate.line_items?.length || 0} materials · {pendingEstimate.labor_items?.length || 0} labor items · {pendingEstimate.markup_percent || 0}% markup
                  </p>
                  <button
                    onClick={applyEstimate}
                    className="w-full bg-accent text-white py-2 text-sm font-medium hover:bg-accent/80 transition-colors"
                  >
                    Apply to Estimate
                  </button>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Input */}
            <div className="border-t border-border p-3">
              <div className="flex gap-2">
                <textarea
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } }}
                  placeholder="Describe the project…"
                  className="flex-1 bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent resize-none min-h-[42px] max-h-32"
                  rows={1}
                  disabled={chatLoading}
                />
                <button
                  onClick={sendChat}
                  disabled={chatLoading || !chatInput.trim()}
                  className="bg-accent text-white px-3 py-2 hover:bg-accent/80 disabled:opacity-40 transition-colors shrink-0"
                >
                  <Send size={16} />
                </button>
              </div>
              <p className="text-xs text-muted mt-1.5">Enter to send · Shift+Enter for new line</p>
            </div>
          </div>
        </>
      )}

      {/* ── Proposal email preview (editable, then send) ── */}
      {showEmailModal && (
        <>
          <div className="fixed inset-0 bg-black/60 z-50" onClick={() => !sendingProposal && setShowEmailModal(false)} />
          <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-background border border-border w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3 border-b border-border sticky top-0 bg-background">
              <span className="font-semibold text-sm">Review &amp; Send Proposal Email</span>
              <button onClick={() => !sendingProposal && setShowEmailModal(false)} className="text-muted hover:text-foreground" aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">To</label>
                <div className="bg-card border border-border px-3 py-2 text-sm text-foreground">{clientEmail}</div>
              </div>
              <div>
                <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Subject</label>
                <input
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  className="w-full bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Message</label>
                <textarea
                  value={emailMessage}
                  onChange={(e) => setEmailMessage(e.target.value)}
                  rows={7}
                  className="w-full bg-card border border-border px-3 py-2 text-sm text-foreground leading-relaxed focus:outline-none focus:border-accent resize-y"
                />
                <p className="text-xs text-muted mt-1.5">
                  Your logo header, a <span className="text-foreground">Review &amp; Sign</span> button, the PDF proposal
                  attachment, the validity date, and your footer are added automatically.
                </p>
              </div>

              {/* Live preview of the client-facing email */}
              <div>
                <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Preview</label>
                <div data-skin-off className="border border-border bg-white text-[#222] text-sm">
                  <div className="px-4 py-3 border-b-[3px]" style={{ borderColor: "var(--accent)" }}>
                    <span className="font-bold text-[#111]">{estimate.entity === "relic" ? "RELIC" : "Wallflower RELIC"}</span>
                  </div>
                  <div className="px-4 py-4 space-y-3">
                    <p className="font-semibold text-[#111] text-[15px] m-0">Your Proposal Is Ready</p>
                    <p className="text-[#666] text-xs m-0">{estimate.estimate_number}</p>
                    <div className="whitespace-pre-line text-[#555] leading-relaxed">{emailMessage}</div>
                    <div className="text-center py-2">
                      <span className="inline-block bg-[#5b642e] text-white px-5 py-2.5 text-xs font-bold uppercase tracking-wider" style={{ background: "var(--accent)" }}>
                        Review &amp; Sign Proposal
                      </span>
                    </div>
                    <p className="text-[#888] text-xs text-center m-0 flex items-center justify-center gap-1">
                      <Paperclip size={12} className="text-accent" /> PDF proposal attached
                    </p>
                  </div>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-border sticky bottom-0 bg-background">
              <Button variant="outline" onClick={() => setShowEmailModal(false)} disabled={sendingProposal}>
                Cancel
              </Button>
              <Button
                onClick={() => { setShowEmailModal(false); sendProposal(); }}
                disabled={sendingProposal || !emailSubject.trim() || !emailMessage.trim()}
              >
                {sendingProposal ? "Sending…" : "Send to Client"}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
    {skin && (
      <aside className="order-1 space-y-6 xl:order-none xl:sticky xl:top-4">
        <div className="hidden xl:block">
          <ClaudeEstimatePanel
            messages={chatMessages}
            input={chatInput}
            onInput={setChatInput}
            loading={chatLoading}
            onSend={sendChat}
            diff={pendingDiff}
            onApply={applyEstimate}
            onDiscard={() => setPendingEstimate(null)}
          />
        </div>
        {pricingBlock}
      </aside>
    )}
    </div>
  );
}

// ── Load into Quote modal ─────────────────────────────────────

function LoadQuoteModal({ total, currentProjectId, onClose, onLoad }: {
  total: number;
  currentProjectId?: string;
  onClose: () => void;
  onLoad: (projectId: string) => Promise<void>;
}) {
  const [projects, setProjects] = useState<CustomWork[]>([]);
  const [projectId, setProjectId] = useState(currentProjectId || "");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    axiom.from("custom_work").select("id,project_name,client_name,status").neq("status", "complete").order("created_at", { ascending: false }).then(({ data }) => {
      if (data) setProjects(data as CustomWork[]);
    });
  }, []);

  async function handleLoad() {
    if (!projectId) return;
    setLoading(true);
    await onLoad(projectId);
    setLoading(false);
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-background border border-border p-6 w-full max-w-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-heading font-bold">Load into Quote</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={18} /></button>
        </div>
        <p className="text-sm text-muted mb-4">
          This will set the quoted amount on the selected project to <span className="text-accent font-mono font-bold">{money(total)}</span>.
        </p>
        <div className="mb-4">
          <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Project</label>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent">
            <option value="">Select a project...</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.project_name}{p.client_name ? ` — ${p.client_name}` : ""}</option>
            ))}
          </select>
        </div>
        <div className="flex gap-3">
          <Button onClick={handleLoad} disabled={!projectId || loading}>{loading ? "Loading..." : "Apply"}</Button>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </>
  );
}

// ── New inventory item + line item modal ──────────────────────
// A "+" inside the vendor catalog area lets you create a brand-new
// inventory item and drop it onto the estimate in one shot. If a
// vendor is picked, the new item is linked to it so it shows up in
// that vendor's catalog going forward.

function NewInventoryLineItemModal({
  vendorId, vendorName, onClose, onSaved,
}: {
  vendorId: string;
  vendorName: string;
  onClose: () => void;
  onSaved: (line: EstimateLineItem) => void;
}) {
  const [description, setDescription] = useState("");
  const [itemNumber, setItemNumber] = useState("");
  const [unit, setUnit] = useState("ea");
  const [unitPrice, setUnitPrice] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!description.trim()) { setError("Description is required."); return; }
    setSaving(true);
    setError("");
    const price = Number(unitPrice) || 0;
    const qty = Number(quantity) || 1;
    try {
      // 1) Add to inventory_items. If a vendor is picked, link it so
      // it shows up in that vendor's catalog for future estimates/POs.
      await axiom.from("inventory_items").insert({
        description: description.trim(),
        item_number: itemNumber.trim() || null,
        unit,
        unit_cost: price,
        vendor_id: vendorId || null,
        quantity_on_hand: 0,
        active: true,
      });
      // 2) Append to the estimate's line items.
      onSaved({
        item_number: itemNumber.trim() || "",
        description: description.trim(),
        quantity: qty,
        unit_price: price,
        unit,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the item.");
      setSaving(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-background border border-border p-6 w-full max-w-md">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-heading font-bold">New Item</h2>
            <p className="text-xs text-muted mt-0.5">
              {vendorId ? <>Adds to inventory for <span className="text-foreground">{vendorName}</span> and this estimate.</> : <>Adds to inventory (no vendor) and this estimate.</>}
            </p>
          </div>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={18} /></button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Description <span className="text-accent ml-1">*</span></label>
            <input autoFocus value={description} onChange={(e) => setDescription(e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" placeholder="e.g. 3/4 Birch Ply" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Item #</label>
              <input value={itemNumber} onChange={(e) => setItemNumber(e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm font-mono focus:outline-none focus:border-accent" placeholder="optional" />
            </div>
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Unit</label>
              <input value={unit} onChange={(e) => setUnit(e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" placeholder="ea, bd ft, lbs…" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Unit Price</label>
              <input type="number" step="0.01" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm font-mono focus:outline-none focus:border-accent" placeholder="0.00" />
            </div>
            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Qty on estimate</label>
              <input type="number" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm font-mono focus:outline-none focus:border-accent" />
            </div>
          </div>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <div className="flex gap-3 pt-2">
            <Button onClick={save} disabled={saving || !description.trim()}>{saving ? "Saving…" : "Add to inventory + estimate"}</Button>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </div>
    </>
  );
}

// ── Reusable field ────────────────────────────────────────────

function Field({ label, value, onChange, required }: {
  label: string; value: string; onChange: (v: string) => void; required?: boolean;
}) {
  return (
    <div>
      <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
        {label}{required && <span className="text-accent ml-1">*</span>}
      </label>
      <input value={value} onChange={(e) => onChange(e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" />
    </div>
  );
}

// ── Guided Estimate wizard ────────────────────────────────────
// Walks a new estimate through the sections one step at a time, reusing the
// full EstimateDetail editor (gated by its `section` prop + globals.css). Each
// step autosaves; Finish opens the estimate in the normal editor.
const WIZARD_STEPS: { key: EstimateWizardSection | "review"; label: string; hint: string; optional?: boolean }[] = [
  { key: "info", label: "Project Info", hint: "Name the build and who it's for." },
  { key: "materials", label: "Materials & Labor", hint: "Add your line items and labor." },
  { key: "pricing", label: "Pricing", hint: "Set the markup and check the totals." },
  { key: "proposal", label: "Proposal", hint: "Scope, highlights, visuals, documents, and deposit.", optional: true },
  { key: "review", label: "Review & Finish", hint: "Look it over, then open the full editor to preview or send." },
];

function GuidedEstimateWizard({ estimate, onClose, onFinish }: {
  estimate: Estimate;
  onClose: () => void;
  onFinish: (id: string) => void;
}) {
  const { userEmail } = useAuth();
  const [stepIdx, setStepIdx] = useState(0);
  const [preview, setPreview] = useState<{ total: number; html: string } | null>(null);
  const step = WIZARD_STEPS[stepIdx];
  const isReview = step.key === "review";

  const onUpdate = useCallback(
    async (u: Partial<Estimate>) => { await persistEstimate(estimate.id, u, userEmail); },
    [estimate.id, userEmail],
  );
  const onDelete = useCallback(
    async () => { await deleteEstimateById(estimate.id, userEmail); onClose(); },
    [estimate.id, userEmail, onClose],
  );

  useEffect(() => {
    if (!isReview) return;
    let active = true;
    setPreview(null);
    (async () => {
      // Pull the freshly-autosaved estimate, settings (for branding/terms) and
      // the customer, then render the real client-facing proposal.
      const [{ data: est }, { data: settings }] = await Promise.all([
        axiom.from("estimates").select("*").eq("id", estimate.id).single(),
        axiom.from("settings").select("*").limit(1).single(),
      ]);
      if (!active || !est) return;
      const li = est.line_items || [];
      const lab = est.labor_items || [];
      const materialTotal = li.reduce((s: number, x: { quantity?: number; unit_price?: number }) => s + (x.quantity || 0) * (x.unit_price || 0), 0);
      const laborTotal = lab.reduce((s: number, x: { cost?: number }) => s + (x.cost || 0), 0);
      const markupAmount = Math.round((materialTotal + laborTotal) * ((est.markup_percent || 0) / 100) * 100) / 100;
      const total = Math.round((materialTotal + laborTotal + markupAmount + (est.adjustment || 0)) * 100) / 100;
      let clientCompany: string | undefined, clientAddress: string | undefined;
      if (est.customer_id) {
        const { data: c } = await axiom.from("customers").select("*").eq("id", est.customer_id).maybeSingle();
        if (c) { clientCompany = c.company_name || undefined; clientAddress = composeClientAddress(c) || undefined; }
      }
      const body = generateEstimateProposalHtml({
        estimate: est as Estimate,
        biz: proposalBiz(est.entity, settings),
        totals: { materialTotal, laborTotal, markupAmount, total },
        approveUrl: "#",
        forEmail: false,
        clientCompany,
        clientAddress,
      });
      const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#e9e8e4;padding:16px;font-family:Arial,Helvetica,sans-serif;color:#222}</style></head><body>${body}</body></html>`;
      if (active) setPreview({ total, html });
    })();
    return () => { active = false; };
  }, [isReview, estimate.id]);

  const go = (i: number) => setStepIdx(Math.max(0, Math.min(WIZARD_STEPS.length - 1, i)));

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className="fixed inset-2 md:inset-8 z-50 bg-background border border-border flex flex-col md:flex-row overflow-hidden rounded">
        {/* Step rail */}
        <div className="md:w-60 shrink-0 border-b md:border-b-0 md:border-r border-border bg-card/40 p-4 overflow-x-auto">
          <div className="flex items-center justify-between mb-3 md:mb-6">
            <h2 className="font-heading font-bold text-base">Guided Estimate</h2>
            <button onClick={onClose} className="text-muted hover:text-foreground md:hidden"><X size={18} /></button>
          </div>
          <ol className="flex md:flex-col gap-1">
            {WIZARD_STEPS.map((s, i) => {
              const done = i < stepIdx, current = i === stepIdx;
              return (
                <li key={s.key} className="shrink-0">
                  <button onClick={() => go(i)} className={cn("w-full text-left flex items-center gap-2.5 px-3 py-2 rounded text-sm whitespace-nowrap transition-colors", current ? "bg-accent/10 text-accent" : done ? "text-foreground hover:bg-card" : "text-muted hover:text-foreground")}>
                    <span className={cn("w-5 h-5 shrink-0 rounded-full border flex items-center justify-center text-[11px] font-mono", current ? "border-accent text-accent" : done ? "border-accent bg-accent text-background" : "border-border")}>
                      {done ? <CheckCircle2 size={13} /> : i + 1}
                    </span>
                    {s.label}{s.optional ? <span className="text-muted/60 text-[10px] ml-auto hidden md:inline">optional</span> : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        {/* Body */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="flex items-start justify-between gap-4 px-5 md:px-6 py-4 border-b border-border">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-wider text-accent mb-0.5">Step {stepIdx + 1} of {WIZARD_STEPS.length}</p>
              <h3 className="text-lg font-heading font-bold truncate">{step.label}</h3>
              <p className="text-sm text-muted mt-0.5">{step.hint}</p>
            </div>
            <button onClick={onClose} className="text-muted hover:text-foreground hidden md:block shrink-0"><X size={20} /></button>
          </div>
          <div className="flex-1 overflow-y-auto p-5 md:p-6">
            {isReview && (
              <div className="h-full flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <p className="text-sm text-muted">
                    {estimate.estimate_number}
                    {preview ? <> · <span className="text-foreground font-mono font-semibold">{money(preview.total)}</span> total</> : null}
                  </p>
                  <p className="text-xs text-muted">This is the client-facing proposal. Open the full editor to add a signature line or send it.</p>
                </div>
                <div className="flex-1 min-h-[60vh] border border-border rounded overflow-hidden" style={{ background: "#e9e8e4" }}>
                  {preview
                    ? <iframe title="Proposal preview" srcDoc={preview.html} className="w-full h-full" style={{ border: 0, minHeight: "60vh" }} />
                    : <div className="p-6 text-sm text-muted">Building the proposal preview…</div>}
                </div>
              </div>
            )}
            <div style={{ display: isReview ? "none" : undefined }}>
              <EstimateDetail estimate={estimate} onUpdate={onUpdate} onDelete={onDelete} section={(isReview ? "proposal" : step.key) as EstimateWizardSection} />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 px-5 md:px-6 py-4 border-t border-border">
            <Button variant="outline" onClick={() => go(stepIdx - 1)} disabled={stepIdx === 0}><ChevronLeft size={14} className="mr-1" /> Back</Button>
            <div className="flex items-center gap-2">
              {step.optional && !isReview && (
                <button onClick={() => go(stepIdx + 1)} className="text-sm text-muted hover:text-foreground px-2">Skip</button>
              )}
              {isReview
                ? <Button onClick={() => onFinish(estimate.id)}>Open in Full Editor</Button>
                : <Button onClick={() => go(stepIdx + 1)}>Next <ChevronRight size={14} className="ml-1" /></Button>}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
