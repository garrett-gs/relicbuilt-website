"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { useEntity } from "@/components/axiom/EntityProvider";
import RecordNotesPanel from "@/components/axiom/RecordNotesPanel";
import { logActivity } from "@/lib/activity";
import { useAuth } from "@/components/axiom/AuthProvider";
import { useAutosave } from "@/components/axiom/useAutosave";
import { WallflowerWorkOrder, TeamMember, NexusRef, Material, LaborEntry, InventoryItem, LaborBill } from "@/types/axiom";
import NexusRefPicker from "@/components/axiom/NexusRefPicker";
import Button from "@/components/ui/Button";
import SaveButton from "@/components/ui/SaveButton";
import DateField from "@/components/ui/DateField";
import EstimateDrawer from "@/components/axiom/EstimateDrawer";
import { createEstimateFromQuoteRequest } from "@/lib/estimate-from-work-order";
import { cn, formatDueDate, formatDate } from "@/lib/utils";
import {
  Plus, X, Search, Trash2, Calculator, ClipboardList,
  Image as ImageIcon, Loader2, Upload, Paperclip,
  Clock, Play, Square, Package, DollarSign, Receipt,
} from "lucide-react";
import { authedFetch } from "@/lib/authed-fetch";

const STATUS_COLORS: Record<string, string> = {
  pending: "#f59e0b",
  accepted: "#3b82f6",
  in_progress: "#8b5cf6",
  estimated: "#22c55e",
  complete: "#6b7280",
  cancelled: "#ef4444",
};

const STATUS_OPTIONS = ["pending", "accepted", "in_progress", "estimated", "complete", "cancelled"];
// Union of Nexus's work-type vocabulary (the source for inbound orders:
// New Build, Touch-Up, Clean, Repaint, Structural Fix, Upholstery,
// Hardware Replace) and Axiom's own local types (Fabrication, Install, …),
// so a category set in Nexus always has a matching option here.
const WORK_TYPES = [
  "New Build", "Repair", "Touch-Up", "Refinish", "Clean", "Repaint",
  "Structural Fix", "Upholstery", "Hardware Replace",
  "Fabrication", "Install", "Custom Build", "Modification",
  "Other",
];
// If a stored value isn't in the list (e.g. a new Nexus category we don't
// know yet), surface it as its own option so the select never silently
// falls back to showing the wrong type.
function workTypeOptions(current?: string): string[] {
  return current && !WORK_TYPES.includes(current) ? [current, ...WORK_TYPES] : WORK_TYPES;
}
const SCOPES = ["Internal", "External", "Client-Facing", "Warranty"];

// One display label per status value, shared by the board columns and the
// detail status dropdown so they never drift. "pending" reads as "New"
// (inbound Nexus orders land here); "cancelled" reads as "Canceled".
const STATUS_LABELS: Record<string, string> = {
  pending: "New",
  estimated: "Estimated",
  accepted: "Ready for production",
  in_progress: "In production",
  complete: "Complete",
  cancelled: "Canceled",
};

// Board columns, left→right in workflow order. Each maps to a status value.
// "In Progress" is included so accepted-and-underway orders aren't hidden —
// every possible status has a home here (nothing silently drops off the board).
const COLUMNS: { key: WallflowerWorkOrder["status"]; label: string }[] = [
  { key: "pending", label: STATUS_LABELS.pending },
  { key: "estimated", label: STATUS_LABELS.estimated },
  { key: "accepted", label: STATUS_LABELS.accepted },
  { key: "in_progress", label: STATUS_LABELS.in_progress },
  { key: "complete", label: STATUS_LABELS.complete },
  { key: "cancelled", label: STATUS_LABELS.cancelled },
];
const COLUMN_KEYS = new Set<string>(COLUMNS.map((c) => c.key));

// Quote requests run the full estimate pipeline (above). Work orders skip
// estimating/accepting and go straight to execution on existing inventory.
const QUOTE_COLUMNS = COLUMNS;
const WORK_COLUMNS: { key: WallflowerWorkOrder["status"]; label: string }[] = [
  { key: "pending", label: STATUS_LABELS.pending },
  { key: "in_progress", label: STATUS_LABELS.in_progress },
  { key: "complete", label: STATUS_LABELS.complete },
  { key: "cancelled", label: STATUS_LABELS.cancelled },
];
// Normalize a possibly-missing request_type (older rows) to a tab.
const typeOf = (o: WallflowerWorkOrder): "quote_request" | "work_order" =>
  o.request_type === "quote_request" ? "quote_request" : "work_order";

const inp = "w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent";
const lbl = "text-xs uppercase tracking-wider text-muted block mb-1.5";

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
}
// Local "HH:MM" (24h) from an ISO timestamp — carried onto labor entries.
function hhmmLocal(iso: string) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
// Net hours between two "HH:MM" times, overnight-aware. Null unless both valid.
function hoursBetween(cin?: string, cout?: string): number | null {
  if (!cin || !cout) return null;
  const [h1, m1] = cin.split(":").map(Number);
  const [h2, m2] = cout.split(":").map(Number);
  if ([h1, m1, h2, m2].some((n) => Number.isNaN(n))) return null;
  let mins = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (mins < 0) mins += 24 * 60;
  return Math.round((mins / 60) * 100) / 100;
}
// Live HH:MM:SS elapsed since an ISO clock-in.
function formatElapsed(clockIn: string, nowMs: number) {
  const diff = Math.max(0, Math.floor((nowMs - new Date(clockIn).getTime()) / 1000));
  const h = Math.floor(diff / 3600), m = Math.floor((diff % 3600) / 60), s = diff % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function WallflowerPage() {
  const { userEmail } = useAuth();
  const { nexusConnected, entity } = useEntity();
  const [orders, setOrders] = useState<WallflowerWorkOrder[]>([]);
  const [selected, setSelected] = useState<WallflowerWorkOrder | null>(null);
  const [drawerEstimateId, setDrawerEstimateId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [clientFilter, setClientFilter] = useState("all");
  // null = show every status (default). Set a status key to narrow to one.
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [tab, setTab] = useState<"quote_request" | "work_order">("quote_request");
  const [showCreate, setShowCreate] = useState(false);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  // Flat shop labor rate ($/hr) for record-only labor bills, from the Internal
  // Client Identity in Settings (relic_profile on the Relic home, else top-level).
  const [flatLaborRate, setFlatLaborRate] = useState(0);
  // woId → hero url, resolved through estimate → custom_work.image_url. Lets
  // a WR Hub card show the project's hero once it's progressed to a Relic.
  const [heroByWo, setHeroByWo] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const { data } = await axiom
      .from("wallflower_work_orders")
      .select("*")
      .order("created_at", { ascending: false });
    if (!data) return;
    setOrders(data);

    // Two-hop: WO.estimate_id → estimate.custom_work_id → custom_work.image_url.
    // One query per hop, then build the woId → heroUrl map.
    const estimateIds = (data as WallflowerWorkOrder[])
      .map((wo) => wo.estimate_id)
      .filter((id): id is string => !!id);
    if (estimateIds.length === 0) { setHeroByWo({}); return; }
    const { data: ests } = await axiom
      .from("estimates")
      .select("id,custom_work_id")
      .in("id", estimateIds);
    const estToCW: Record<string, string> = {};
    for (const e of (ests || []) as { id: string; custom_work_id?: string }[]) {
      if (e.custom_work_id) estToCW[e.id] = e.custom_work_id;
    }
    const cwIds = Object.values(estToCW);
    if (cwIds.length === 0) { setHeroByWo({}); return; }
    const { data: cws } = await axiom
      .from("custom_work")
      .select("id,image_url")
      .in("id", cwIds);
    const cwToHero: Record<string, string> = {};
    for (const c of (cws || []) as { id: string; image_url?: string }[]) {
      if (c.image_url) cwToHero[c.id] = c.image_url;
    }
    const map: Record<string, string> = {};
    for (const wo of data as WallflowerWorkOrder[]) {
      const estId = wo.estimate_id;
      const cwId = estId ? estToCW[estId] : undefined;
      const hero = cwId ? cwToHero[cwId] : undefined;
      if (hero) map[wo.id] = hero;
    }
    setHeroByWo(map);
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    axiom.from("settings").select("team_members, relic_profile, internal_client_profile").limit(1).single().then(({ data }) => {
      if (data?.team_members) setTeamMembers(data.team_members.filter((m: TeamMember) => m.name));
      const icp =
        (entity === "relic" ? data?.relic_profile?.internal_client_profile : data?.internal_client_profile) || {};
      setFlatLaborRate(Number(icp.labor_rate) || 0);
    });
  }, [entity]);

  // Tab counts (ignore the search box so the badges reflect the whole queue).
  const quoteCount = orders.filter((o) => typeOf(o) === "quote_request").length;
  const workCount = orders.filter((o) => typeOf(o) === "work_order").length;

  // Distinct end-clients across the whole queue, for the client filter. These
  // are the read-only names carried in from Nexus (client_company preferred,
  // falling back to client_name) — not linked Axiom customer records.
  const clientOptions = [
    ...new Set(
      orders.map((o) => o.client_company || o.client_name).filter((v): v is string => !!v)
    ),
  ].sort((a, b) => a.localeCompare(b));

  const filtered = orders.filter((o) => {
    if (typeOf(o) !== tab) return false;
    if (clientFilter !== "all" && (o.client_company || o.client_name) !== clientFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        o.item_name.toLowerCase().includes(q) ||
        (o.description || "").toLowerCase().includes(q) ||
        (o.work_type || "").toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Columns for the active tab: quote requests use the full pipeline, work
  // orders a shorter execute-only set.
  const tabColumns = tab === "quote_request" ? QUOTE_COLUMNS : WORK_COLUMNS;
  const tabColumnKeys = new Set<string>(tabColumns.map((c) => c.key));

  // Bucket orders into their status column. Any status with no column in this
  // tab lands in a trailing "Other" column so an order can never vanish.
  const grouped = filtered.reduce<Record<string, WallflowerWorkOrder[]>>((acc, o) => {
    const key = tabColumnKeys.has(o.status) ? o.status : "__other";
    (acc[key] ||= []).push(o);
    return acc;
  }, {});
  const boardColumns: { key: string; label: string }[] = [...tabColumns];
  if (grouped["__other"]?.length) boardColumns.push({ key: "__other", label: "Other" });

  async function createOrder(form: Partial<WallflowerWorkOrder>) {
    const { data } = await axiom.from("wallflower_work_orders").insert({
      item_name: form.item_name || "Untitled",
      item_source: form.item_source || "custom",
      request_type: form.request_type || "work_order",
      work_type: form.work_type || "Repair",
      scope: form.scope || "Internal",
      assigned_to: form.assigned_to || null,
      deadline: form.deadline || null,
      status: "pending",
      description: form.description || null,
      quantity: form.quantity || 1,
      submitted_by: form.submitted_by || userEmail,
      nexus_ref: form.nexus_ref || null,
    }).select().single();
    if (data) {
      await logActivity({
        action: "created",
        entity: "wallflower_work_order",
        entity_id: data.id,
        label: `New Wallflower work order: ${form.item_name}`,
        user_name: userEmail,
      });
      load();
      setTab(typeOf(data));
      setSelected(data);
      setShowCreate(false);
    }
  }

  async function updateOrder(id: string, updates: Partial<WallflowerWorkOrder>) {
    await axiom.from("wallflower_work_orders").update({ ...updates, updated_at: new Date().toISOString() }).eq("id", id);
    load();
    if (selected?.id === id) setSelected((prev) => prev ? { ...prev, ...updates } : prev);
    // Mirror status changes back to Wallflower. The /api/wallflower-status
    // route looks up the wallflower_order_id, dedupes against the last sent
    // value, and swallows errors so we never block the local update.
    if (updates.status) {
      authedFetch("/api/wallflower-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: { workOrderId: id }, status: updates.status }),
      }).catch((err) => console.error("[wallflower-status] notify failed:", err));
      // Nexus 2.0: cancelled on our side == declined. The route no-ops for
      // non-nexus2 rows, and picks pre_build vs post_approval from the
      // prior status itself.
      if (updates.status === "cancelled") {
        authedFetch("/api/nexus/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: "build.declined", wallflower_work_order_id: id }),
        }).catch((err) => console.warn("[nexus publish build.declined] failed:", err));
      }
    }
  }

  async function deleteOrder(id: string) {
    await axiom.from("wallflower_work_orders").delete().eq("id", id);
    await logActivity({ action: "deleted", entity: "wallflower_work_order", entity_id: id, label: "Deleted Wallflower work order", user_name: userEmail });
    setSelected(null);
    load();
  }

  async function createEstimate(wo: WallflowerWorkOrder) {
    const res = await createEstimateFromQuoteRequest(wo, { entity, userEmail });
    if (res) {
      // Reflect the new link locally and open the editor inline.
      setSelected((prev) => prev && prev.id === wo.id ? { ...prev, estimate_id: res.id, status: "estimated" } : prev);
      load();
      setDrawerEstimateId(res.id);
    }
  }

  // ── Drag a card between columns to change its status ─────────
  // One Pointer Events path covers mouse, touch (iPad) and pencil. Drag is
  // initiated from the grip handle only, so tapping a card still opens it and
  // a column still scrolls normally under touch. setPointerCapture keeps the
  // move/up events flowing to the handle even as the finger leaves it.
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const dragRef = useRef<{ id: string; from: string } | null>(null);
  const overColRef = useRef<string | null>(null);
  const cloneRef = useRef<HTMLDivElement | null>(null);
  const clonePos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragWo = dragId ? orders.find((o) => o.id === dragId) || null : null;

  function resetDrag() {
    dragRef.current = null;
    overColRef.current = null;
    setDragId(null);
    setDragOverCol(null);
  }

  function onHandleDown(e: React.PointerEvent, wo: WallflowerWorkOrder) {
    e.preventDefault();
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
    dragRef.current = { id: wo.id, from: wo.status };
    overColRef.current = wo.status;
    clonePos.current = { x: e.clientX, y: e.clientY };
    setDragId(wo.id);
    setDragOverCol(wo.status);
  }

  function onHandleMove(e: React.PointerEvent) {
    if (!dragRef.current) return;
    const x = e.clientX, y = e.clientY;
    clonePos.current = { x, y };
    if (cloneRef.current) cloneRef.current.style.transform = `translate(${x + 12}px, ${y + 12}px) rotate(2deg)`;
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const key = el?.closest("[data-col-key]")?.getAttribute("data-col-key") || null;
    if (key !== overColRef.current) { overColRef.current = key; setDragOverCol(key); }
  }

  function onHandleUp(e: React.PointerEvent) {
    if (!dragRef.current) return;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* noop */ }
    const d = dragRef.current;
    const target = overColRef.current;
    resetDrag();
    // Drop onto a real, different status column → move it there. "__other" and
    // the source column are no-ops.
    if (target && COLUMN_KEYS.has(target) && target !== d.from) {
      const status = target as WallflowerWorkOrder["status"];
      setOrders((prev) => prev.map((o) => (o.id === d.id ? { ...o, status } : o))); // optimistic
      updateOrder(d.id, { status }); // persists + notifies Nexus + reloads
    }
  }

  // The Work Orders inbox is a Nexus-only surface. On a deployment that isn't
  // connected to a Nexus, the nav item is already hidden; this guard also
  // blocks direct navigation to the route.
  if (!nexusConnected) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-8rem)] text-center px-6">
        <ClipboardList size={28} className="text-muted mb-3" />
        <p className="text-sm text-muted max-w-sm">
          Work Orders aren&apos;t available on this workspace.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100vh-8rem)]">
      {/* Header — stacks on phone, inlines on desktop. Title + New up top so
          the primary action stays reachable; filters drop to a second row on
          narrow viewports so none of the controls crowds the title. */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-4">
        <div className="flex items-start justify-between gap-3 lg:block">
          <div className="min-w-0">
            <h1 className="font-blueprint font-bold text-2xl lg:text-3xl tracking-[0.06em] leading-none text-foreground flex items-center gap-2">
              <ClipboardList size={22} className="text-accent" />
              WR HUB
            </h1>
            <p className="text-muted text-xs lg:text-sm mt-2">
              {tab === "quote_request" ? "Custom price requests — build an estimate, send the quote." : "Work on existing inventory — repairs, paint, alterations."}
            </p>
          </div>
          <span className="lg:hidden shrink-0">
            <Button size="sm" onClick={() => setShowCreate(true)}>
              <Plus size={14} className="mr-1" /> New
            </Button>
          </span>
        </div>
        <div className="flex items-center gap-2">
          {clientOptions.length > 0 && (
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              title="Filter by end-client"
              className="max-w-[12rem] bg-card border border-border px-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent"
            >
              <option value="all">All clients</option>
              {clientOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          )}
          <div className="relative flex-1 lg:flex-none">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === "quote_request" ? "Search…" : "Search…"}
              className="w-full lg:w-56 bg-card border border-border pl-9 pr-3 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent"
            />
          </div>
          <span className="hidden lg:inline-flex shrink-0">
            <Button size="sm" onClick={() => setShowCreate(true)}>
              <Plus size={14} className="mr-1" /> New
            </Button>
          </span>
        </div>
      </div>

      {/* Tabs: quote requests vs work orders */}
      <div className="flex items-center gap-1 mb-4 border-b border-border">
        {([
          { key: "quote_request" as const, label: "Quote Requests", count: quoteCount },
          { key: "work_order" as const, label: "Work Orders", count: workCount },
        ]).map((t) => (
          <button
            key={t.key}
            onClick={() => { setTab(t.key); setSelected(null); }}
            className={cn(
              "flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors",
              tab === t.key ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground"
            )}
          >
            {t.label}
            <span className={cn("text-xs tabular-nums px-1.5 py-0.5 rounded", tab === t.key ? "bg-accent/15 text-accent" : "bg-card text-muted")}>{t.count}</span>
          </button>
        ))}
      </div>

      {/* Status filter chips — tap one to narrow the list, tap again to clear.
          Replaces the former per-status kanban column layout: a single stacked
          list reads cleanly on phone and desktop alike, and changing an
          order's status happens inside the detail drawer (not by dragging
          between columns, which never felt right on touch anyway). */}
      {orders.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-4">
          <button
            onClick={() => setStatusFilter(null)}
            className={cn(
              "text-xs rounded-full px-3 py-1 border transition-colors",
              statusFilter === null
                ? "bg-accent/15 border-accent/60 text-accent font-medium"
                : "border-border text-muted hover:text-foreground hover:border-accent/40"
            )}
          >
            All <span className="ml-1 tabular-nums">{filtered.length}</span>
          </button>
          {boardColumns.map((col) => {
            const count = (grouped[col.key] || []).length;
            if (count === 0) return null;
            const dot = STATUS_COLORS[col.key] || "#6b7280";
            return (
              <button
                key={col.key}
                onClick={() => setStatusFilter((prev) => (prev === col.key ? null : col.key))}
                className={cn(
                  "text-xs rounded-full px-3 py-1 border transition-colors flex items-center gap-1.5",
                  statusFilter === col.key
                    ? "bg-accent/15 border-accent/60 text-accent font-medium"
                    : "border-border text-muted hover:text-foreground hover:border-accent/40"
                )}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: dot }} />
                {col.label} <span className="ml-0.5 tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Single stacked list, sorted by status then most-recent. Shows every
          order when no chip is selected, or only the chip's status otherwise. */}
      {orders.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-muted text-sm gap-3">
          <ClipboardList size={48} className="text-muted/20" />
          <p>Nothing here yet. Quote requests and work orders arrive from Nexus, or add one with “New”.</p>
        </div>
      ) : (() => {
        const statusOrder = boardColumns.map((c) => c.key);
        const list = (statusFilter ? filtered.filter((o) => (tabColumnKeys.has(o.status) ? o.status : "__other") === statusFilter) : [...filtered])
          .sort((a, b) => {
            const sa = statusOrder.indexOf(tabColumnKeys.has(a.status) ? a.status : "__other");
            const sb = statusOrder.indexOf(tabColumnKeys.has(b.status) ? b.status : "__other");
            if (sa !== sb) return sa - sb;
            return (b.created_at || "").localeCompare(a.created_at || "");
          });
        if (list.length === 0) {
          return <p className="text-muted/60 text-sm text-center py-8">Nothing matches this filter.</p>;
        }
        return (
          <div className="flex-1 overflow-y-auto space-y-2.5 pb-4">
            {list.map((wo) => {
              const active = selected?.id === wo.id;
              // Thumbnail falls back through: project hero (once the WO has
              // progressed to a Relic with image_url set) → Wallflower-inbound
              // item photo → Wallflower-inbound reference photo → photos we
              // uploaded on the work-order detail view (wo.images). Hero wins
              // because once Garrett picks one, that's the card he wants to see.
              const projectHero = heroByWo[wo.id];
              const thumbUrl = projectHero || wo.item_image_url || wo.reference_images?.[0]?.url || wo.images?.[0];
              const imgCount = (wo.item_image_url ? 1 : 0) + (wo.reference_images?.length || 0) + (wo.images?.length || 0);
              const statusKey = tabColumnKeys.has(wo.status) ? wo.status : "__other";
              const statusLabel = boardColumns.find((c) => c.key === statusKey)?.label || wo.status;
              const dot = STATUS_COLORS[statusKey] || "#6b7280";
              return (
                <div
                  key={wo.id}
                  onClick={() => setSelected(wo)}
                  className={cn(
                    "bg-card border p-3 cursor-pointer transition-colors",
                    active ? "border-accent" : "border-border hover:border-accent/40"
                  )}
                >
                  <div className="flex items-start gap-3">
                    {thumbUrl && (
                      <div className="relative shrink-0">
                        <img src={thumbUrl} alt="" className="w-14 h-14 object-cover border border-border" />
                        {imgCount > 1 && (
                          <span className="absolute -bottom-1 -right-1 bg-background border border-border text-[9px] leading-none px-1 py-0.5 text-muted flex items-center gap-0.5">
                            <Paperclip size={8} />{imgCount}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-sm truncate flex-1">
                          {wo.more_of ? `Build more · ${wo.item_name}` : wo.item_name}
                        </p>
                        <span
                          className="shrink-0 inline-flex items-center gap-1 text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full"
                          style={{ background: dot + "20", color: dot }}
                        >
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: dot }} />
                          {statusLabel}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        {wo.source === "nexus2" && (
                          <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/10 text-accent" title="Request came through the new Nexus">
                            Nexus 2
                          </span>
                        )}
                        {wo.origin && (
                          <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-muted/15 text-muted" title={`From the WR ${wo.origin.replace("_", " ")} surface`}>
                            From {wo.origin.replace("_", " ")}
                          </span>
                        )}
                        <p className="text-muted text-xs truncate">{wo.work_type} · {wo.scope}</p>
                      </div>
                      {wo.client_name && (
                        <p className="text-xs truncate text-foreground/70 mt-0.5" title={[wo.client_name, wo.occasion, wo.event_date].filter(Boolean).join(" · ")}>
                          For: {wo.client_name}{wo.occasion ? ` · ${wo.occasion}` : ""}
                        </p>
                      )}
                      <div className="flex items-center gap-3 mt-1 flex-wrap">
                        {wo.billing_type === "maintenance" && (
                          <span
                            className="text-[10px] uppercase tracking-wider px-1.5 py-0.5"
                            style={{ background: "#f59e0b20", color: "#f59e0b" }}
                            title="Maintenance — cost tracking only, no customer-facing price"
                          >
                            Maintenance · No Quote
                          </span>
                        )}
                        {wo.nexus_ref && (
                          <span className="text-accent/80 text-[11px] truncate" title={`Nexus ${wo.nexus_ref.type} ${wo.nexus_ref.number}`}>
                            ↗ {wo.nexus_ref.number}
                          </span>
                        )}
                        {wo.deadline && (() => {
                          const due = formatDueDate(wo.deadline);
                          return (
                            <span className={`text-xs ${due.soon ? "text-orange-400 font-medium" : "text-muted"}`}>
                              Due: {due.text}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* Floating drag preview — follows the pointer, ignores hit-testing */}
      {dragWo && (
        <div
          ref={cloneRef}
          className="fixed left-0 top-0 z-[60] w-60 pointer-events-none bg-card border border-accent p-3 shadow-2xl"
          style={{ transform: `translate(${clonePos.current.x + 12}px, ${clonePos.current.y + 12}px) rotate(2deg)` }}
        >
          <p className="font-medium text-sm truncate">{dragWo.item_name}</p>
          <p className="text-muted text-xs truncate">{dragWo.work_type} · {dragWo.scope}</p>
        </div>
      )}

      {/* Detail — slide-over drawer */}
      {selected && (
        <>
          <div className="fixed inset-0 bg-black/50 z-40" onClick={() => setSelected(null)} />
          <div className="fixed top-0 right-0 h-full w-full max-w-2xl bg-background border-l border-border z-40 overflow-y-auto p-6">
            <button
              onClick={() => setSelected(null)}
              className="absolute top-4 right-4 text-muted hover:text-foreground"
              title="Close"
            >
              <X size={20} />
            </button>
            <OrderDetail
              key={selected.id}
              order={selected}
              teamMembers={teamMembers}
              flatLaborRate={flatLaborRate}
              onUpdate={(u) => updateOrder(selected.id, u)}
              onDelete={() => deleteOrder(selected.id)}
              onCreateEstimate={() => createEstimate(selected)}
              onViewEstimate={() => selected.estimate_id && setDrawerEstimateId(selected.estimate_id)}
            />
            {/* Tagged notes — two-way with the Notes page / MCP for this order. */}
            <RecordNotesPanel recordType="order" recordId={selected.id} entity={entity} className="mt-6" />
          </div>
        </>
      )}

      {/* Create modal */}
      {showCreate && (
        <CreateModal
          teamMembers={teamMembers}
          defaultType={tab}
          onSubmit={createOrder}
          onClose={() => setShowCreate(false)}
        />
      )}

      {/* Inline estimate editor */}
      {drawerEstimateId && (
        <EstimateDrawer
          estimateId={drawerEstimateId}
          onClose={() => setDrawerEstimateId(null)}
          onChange={load}
        />
      )}
    </div>
  );
}

// ── Create Modal ─────────────────────────────────────────────

function CreateModal({ teamMembers, defaultType, onSubmit, onClose }: {
  teamMembers: TeamMember[];
  defaultType: "quote_request" | "work_order";
  onSubmit: (f: Partial<WallflowerWorkOrder>) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    item_name: "",
    request_type: defaultType,
    item_source: (defaultType === "work_order" ? "inventory" : "custom") as "inventory" | "custom",
    work_type: defaultType === "quote_request" ? "New Build" : "Repair",
    scope: "Internal",
    assigned_to: "",
    deadline: "",
    description: "",
    quantity: 1,
    nexus_ref: null as NexusRef | null,
  });
  const isQuote = form.request_type === "quote_request";
  function setType(t: "quote_request" | "work_order") {
    setForm((f) => ({
      ...f,
      request_type: t,
      item_source: t === "work_order" ? "inventory" : "custom",
      work_type: t === "quote_request" ? "New Build" : "Repair",
    }));
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-background border border-border p-6 w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-heading font-bold">{isQuote ? "New Quote Request" : "New Work Order"}</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={18} /></button>
        </div>
        <div className="space-y-4">
          <div>
            <label className={lbl}>Type</label>
            <div className="grid grid-cols-2 gap-2">
              {([
                { key: "quote_request" as const, label: "Quote Request", hint: "Custom price → estimate" },
                { key: "work_order" as const, label: "Work Order", hint: "Repair / paint / alter" },
              ]).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setType(t.key)}
                  className={cn(
                    "text-left border px-3 py-2 transition-colors",
                    form.request_type === t.key ? "border-accent bg-accent/5" : "border-border hover:border-accent/40"
                  )}
                >
                  <p className="text-sm font-medium">{t.label}</p>
                  <p className="text-[11px] text-muted">{t.hint}</p>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className={lbl}>Item Name <span className="text-accent">*</span></label>
            <input className={inp} value={form.item_name} onChange={(e) => setForm((f) => ({ ...f, item_name: e.target.value }))} placeholder="e.g. Oak Dining Table Repair" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Item Source</label>
              <select className={inp} value={form.item_source} onChange={(e) => setForm((f) => ({ ...f, item_source: e.target.value as "inventory" | "custom" }))}>
                <option value="custom">Custom Item</option>
                <option value="inventory">From Inventory</option>
              </select>
            </div>
            <div>
              <label className={lbl}>Quantity</label>
              <input type="number" min={1} className={inp} value={form.quantity} onChange={(e) => setForm((f) => ({ ...f, quantity: parseInt(e.target.value) || 1 }))} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Work Type</label>
              <select className={inp} value={form.work_type} onChange={(e) => setForm((f) => ({ ...f, work_type: e.target.value }))}>
                {workTypeOptions(form.work_type).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Scope</label>
              <select className={inp} value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))}>
                {SCOPES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Assigned To</label>
              <select className={inp} value={form.assigned_to} onChange={(e) => setForm((f) => ({ ...f, assigned_to: e.target.value }))}>
                <option value="">— Unassigned —</option>
                {teamMembers.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Deadline</label>
              <DateField
                value={form.deadline}
                onChange={(v) => setForm((f) => ({ ...f, deadline: v }))}
                inputClassName={`${inp} hover:border-accent transition-colors text-left`}
              />
            </div>
          </div>

          <div>
            <label className={lbl}>Description of Work</label>
            <textarea className={inp + " min-h-[80px] resize-y"} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Describe the work needed..." />
          </div>

          <NexusRefPicker
            value={form.nexus_ref}
            onChange={(ref) => setForm((f) => ({ ...f, nexus_ref: ref }))}
          />

          <div className="flex gap-3 pt-2">
            <Button onClick={() => onSubmit(form)} disabled={!form.item_name.trim()}>{isQuote ? "Create Quote Request" : "Create Work Order"}</Button>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </div>
    </>
  );
}

// ── Order Detail ─────────────────────────────────────────────

function OrderDetail({ order, teamMembers, flatLaborRate, onUpdate, onDelete, onCreateEstimate, onViewEstimate }: {
  order: WallflowerWorkOrder;
  teamMembers: TeamMember[];
  flatLaborRate: number;
  onUpdate: (u: Partial<WallflowerWorkOrder>) => void;
  onDelete: () => void;
  onCreateEstimate: () => void;
  onViewEstimate: () => void;
}) {
  const { userEmail } = useAuth();
  const [itemName, setItemName] = useState(order.item_name);
  const [itemSource, setItemSource] = useState(order.item_source);
  const [workType, setWorkType] = useState(order.work_type);
  const [scope, setScope] = useState(order.scope);
  const [assignedTo, setAssignedTo] = useState(order.assigned_to || "");
  const [deadline, setDeadline] = useState(order.deadline || "");
  const [status, setStatus] = useState(order.status);
  const [description, setDescription] = useState(order.description || "");
  const [quantity, setQuantity] = useState(order.quantity || 1);
  const [notes, setNotes] = useState(order.notes || "");
  const [images, setImages] = useState<string[]>(order.images || []);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // ── Time & materials ──────────────────────────────────────
  const [materials, setMaterials] = useState<Material[]>(order.materials || []);
  const [labor, setLabor] = useState<LaborEntry[]>(order.labor_log || []);
  const [activeClock, setActiveClock] = useState(order.active_clock || null);
  const [clockMember, setClockMember] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [quotedTotal, setQuotedTotal] = useState(0);
  // Inventory allocation modal
  const [showAllocate, setShowAllocate] = useState(false);
  const [invSearch, setInvSearch] = useState("");
  const [invResults, setInvResults] = useState<InventoryItem[]>([]);
  const [allocItem, setAllocItem] = useState<InventoryItem | null>(null);
  const [allocQty, setAllocQty] = useState("");
  const [allocSaving, setAllocSaving] = useState(false);
  // Non-inventory expense form
  const [showExpense, setShowExpense] = useState(false);
  const [exDesc, setExDesc] = useState("");
  const [exVendor, setExVendor] = useState("");
  const [exCost, setExCost] = useState(0);

  const [laborBill, setLaborBill] = useState<LaborBill | null>(order.labor_bill || null);

  const materialTotal = materials.reduce((s, m) => s + (m.cost || 0), 0);
  const laborTotal = labor.reduce((s, l) => s + (l.cost || 0), 0);
  const laborHours = Math.round(labor.reduce((s, l) => s + (l.hours || 0), 0) * 100) / 100;
  const actualCost = Math.round((materialTotal + laborTotal) * 100) / 100;
  const margin = quotedTotal > 0 ? ((quotedTotal - actualCost) / quotedTotal) * 100 : 0;

  // Live-tick the elapsed clock display once per second while clocked in.
  useEffect(() => {
    if (!activeClock) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [activeClock]);

  // Pull the linked estimate's total to compare actual cost against.
  useEffect(() => {
    if (!order.estimate_id) return; // stays at its default 0
    axiom.from("estimates").select("line_items,labor_items,markup_percent").eq("id", order.estimate_id).single().then(({ data }) => {
      if (!data) return;
      const mat = (data.line_items || []).reduce((s: number, li: { quantity?: number; unit_price?: number }) => s + (li.quantity || 0) * (li.unit_price || 0), 0);
      const lab = (data.labor_items || []).reduce((s: number, li: { cost?: number }) => s + (li.cost || 0), 0);
      const markup = (mat + lab) * ((data.markup_percent || 0) / 100);
      setQuotedTotal(Math.round((mat + lab + markup) * 100) / 100);
    });
  }, [order.estimate_id]);

  function markDirty() { setDirty(true); setSaved(false); setRev((r) => r + 1); }

  // ── Clock in / out (attributed to a team member, their hourly_rate) ──
  function clockIn() {
    if (!clockMember) return;
    const member = teamMembers.find((m) => m.name === clockMember);
    const clock = { member_name: clockMember, hourly_rate: member?.hourly_rate || 60, clock_in: new Date().toISOString() };
    setActiveClock(clock);
    setNowMs(Date.now());
    onUpdate({ active_clock: clock }); // persist immediately so a clock survives closing the drawer
  }
  function clockOut() {
    if (!activeClock) return;
    const outIso = new Date().toISOString();
    const hours = Math.round(((new Date(outIso).getTime() - new Date(activeClock.clock_in).getTime()) / 3600000) * 100) / 100;
    const rate = activeClock.hourly_rate || 60;
    const entry: LaborEntry = {
      date: activeClock.clock_in.split("T")[0],
      description: activeClock.member_name,
      clock_in: hhmmLocal(activeClock.clock_in),
      clock_out: hhmmLocal(outIso),
      hours, rate,
      cost: Math.round(hours * rate * 100) / 100,
      source: "timeclock",
    };
    const nextLabor = [...labor, entry];
    setLabor(nextLabor);
    setActiveClock(null);
    onUpdate({ labor_log: nextLabor, active_clock: null, actual_cost: Math.round((materialTotal + nextLabor.reduce((s, l) => s + (l.cost || 0), 0)) * 100) / 100 });
  }

  // ── Labor rows ──
  function addLabor() { setLabor([...labor, { date: new Date().toISOString().split("T")[0], description: "", clock_in: "", clock_out: "", hours: 0, rate: 60, cost: 0 }]); markDirty(); }
  function updateLabor(i: number, field: keyof LaborEntry, value: string | number) {
    const updated = [...labor];
    (updated[i] as unknown as Record<string, string | number | boolean>)[field] = value;
    if (field === "clock_in" || field === "clock_out") {
      const gross = hoursBetween(updated[i].clock_in, updated[i].clock_out);
      if (gross !== null) { updated[i].hours = gross; updated[i].cost = Math.round(gross * Number(updated[i].rate || 0) * 100) / 100; }
    } else if (field === "hours" || field === "rate") {
      updated[i].cost = Math.round(Number(updated[i].hours) * Number(updated[i].rate) * 100) / 100;
    }
    setLabor(updated); markDirty();
  }
  function removeLabor(i: number) { setLabor(labor.filter((_, idx) => idx !== i)); markDirty(); }

  // ── Record-only labor bill ──
  // Totals the logged hours at the flat shop rate (Internal Client Identity),
  // numbered as a child of the order's Nexus number (e.g. WF-8832-L1). No pay
  // rail — a reference the internal client carries to their own customer.
  // Re-generating recomputes from current hours and bumps the child index.
  function generateLaborBill() {
    const base =
      order.wallflower_order_number || order.nexus_ref?.number || `WO-${order.id.slice(0, 8)}`;
    const prevIdx = laborBill
      ? parseInt(laborBill.number.match(/-L(\d+)$/)?.[1] || "0", 10) || 0
      : 0;
    const bill: LaborBill = {
      number: `${base}-L${prevIdx + 1}`,
      hours: laborHours,
      rate: flatLaborRate,
      total: Math.round(laborHours * flatLaborRate * 100) / 100,
      created_at: new Date().toISOString(),
      created_by: userEmail,
    };
    setLaborBill(bill);
    onUpdate({ labor_bill: bill }); // persist immediately
  }

  // ── Materials: inventory allocation + freeform expense (mirrors Projects) ──
  async function searchInventory(q: string) {
    setInvSearch(q);
    if (q.trim().length < 2) { setInvResults([]); return; }
    const { data } = await axiom.from("inventory_items").select("*").eq("active", true).ilike("description", `%${q.trim()}%`).order("description").limit(20);
    if (data) setInvResults(data as InventoryItem[]);
  }
  async function allocateFromInventory() {
    if (!allocItem || !allocQty) return;
    const q = Number(allocQty);
    if (q <= 0) return;
    setAllocSaving(true);
    const cost = Math.round(q * allocItem.unit_cost * 100) / 100;
    // Log the stock movement and decrement on-hand (negative allowed), the same
    // way Projects do. Attribution rides in `notes` since inventory_transactions
    // keys on custom_work_id, not work orders.
    await axiom.from("inventory_transactions").insert({
      inventory_item_id: allocItem.id, type: "out", quantity: q, unit_cost: allocItem.unit_cost,
      custom_work_id: null, notes: `Allocated to work order: ${order.item_name} (${order.id})`,
      date: new Date().toISOString().split("T")[0], created_by: userEmail,
    });
    await axiom.from("inventory_items").update({ quantity_on_hand: allocItem.quantity_on_hand - q, updated_at: new Date().toISOString() }).eq("id", allocItem.id);
    const newMaterial: Material = { description: `${allocItem.description} (×${q} ${allocItem.unit})`, vendor: "Inventory", cost, inventory_item_id: allocItem.id, quantity: q, unit_cost: allocItem.unit_cost, allocated_by: userEmail };
    const updated = [...materials, newMaterial];
    setMaterials(updated);
    onUpdate({ materials: updated, actual_cost: Math.round((laborTotal + updated.reduce((s, m) => s + (m.cost || 0), 0)) * 100) / 100 });
    await logActivity({ action: "updated", entity: "inventory", entity_id: allocItem.id, label: `Allocated ${q} ${allocItem.unit} of ${allocItem.description} → WO ${order.item_name}`, user_name: userEmail });
    setAllocItem(null); setAllocQty(""); setInvSearch(""); setInvResults([]); setShowAllocate(false); setAllocSaving(false);
    markDirty();
  }
  function addExpense() {
    if (!exDesc.trim()) return;
    const updated = [...materials, { description: exDesc.trim(), vendor: exVendor.trim(), cost: exCost, allocated_by: userEmail } as Material];
    setMaterials(updated);
    onUpdate({ materials: updated, actual_cost: Math.round((laborTotal + updated.reduce((s, m) => s + (m.cost || 0), 0)) * 100) / 100 });
    setExDesc(""); setExVendor(""); setExCost(0); setShowExpense(false);
    markDirty();
  }
  async function removeMaterial(i: number) {
    const m = materials[i];
    if (m.inventory_item_id && m.quantity) {
      await axiom.from("inventory_transactions").insert({
        inventory_item_id: m.inventory_item_id, type: "in", quantity: m.quantity, unit_cost: m.unit_cost || 0,
        custom_work_id: null, notes: `Reversed allocation from work order: ${order.item_name} (${order.id})`,
        date: new Date().toISOString().split("T")[0], created_by: userEmail,
      });
      const { data: invItem } = await axiom.from("inventory_items").select("quantity_on_hand").eq("id", m.inventory_item_id).single();
      if (invItem) await axiom.from("inventory_items").update({ quantity_on_hand: invItem.quantity_on_hand + m.quantity, updated_at: new Date().toISOString() }).eq("id", m.inventory_item_id);
      await logActivity({ action: "updated", entity: "inventory", entity_id: m.inventory_item_id, label: `Reversed ${m.quantity} of ${m.description} from WO ${order.item_name}`, user_name: userEmail });
    }
    const updated = materials.filter((_, idx) => idx !== i);
    setMaterials(updated);
    onUpdate({ materials: updated, actual_cost: Math.round((laborTotal + updated.reduce((s, mm) => s + (mm.cost || 0), 0)) * 100) / 100 });
    markDirty();
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploadError("");
    setUploading(true);
    const newUrls: string[] = [];
    for (const file of Array.from(fileList)) {
      // JPEG and PNG only — keeps the gallery clean and Supabase happy
      if (file.type !== "image/jpeg" && file.type !== "image/png") {
        setUploadError("Only JPEG and PNG images are supported.");
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        setUploadError(`"${file.name}" is over 15 MB.`);
        continue;
      }
      const ext = file.type === "image/png" ? "png" : "jpg";
      const path = `wallflower-photos/${order.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: upErr } = await axiom.storage.from("portal-images").upload(path, file, { upsert: false, contentType: file.type });
      if (upErr) {
        setUploadError(`Upload failed for "${file.name}".`);
        continue;
      }
      const { data } = axiom.storage.from("portal-images").getPublicUrl(path);
      newUrls.push(data.publicUrl);
    }
    if (newUrls.length > 0) {
      setImages((prev) => [...prev, ...newUrls]);
      markDirty();
    }
    setUploading(false);
  }

  function removeImage(url: string) {
    setImages((prev) => prev.filter((u) => u !== url));
    markDirty();
  }

  function save() {
    onUpdate({
      item_name: itemName,
      item_source: itemSource,
      work_type: workType,
      scope,
      assigned_to: assignedTo || undefined,
      deadline: deadline || undefined,
      status,
      description: description || undefined,
      quantity,
      notes: notes || undefined,
      images: images.length > 0 ? images : undefined,
      materials,
      labor_log: labor,
      actual_cost: actualCost,
    });
    setDirty(false);
    setSaved(true);
  }

  useAutosave(dirty, rev, save);

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <input
            value={itemName}
            onChange={(e) => { setItemName(e.target.value); markDirty(); }}
            className="text-2xl font-heading font-bold bg-transparent border-none focus:outline-none text-foreground w-full"
          />
          <div className="flex items-center gap-3 mt-1 text-sm text-muted">
            <span>{workType}</span>
            <span>·</span>
            <span>{scope}</span>
            {order.submitted_by && (
              <>
                <span>·</span>
                <span>Submitted by {order.submitted_by}</span>
              </>
            )}
          </div>
        </div>
        <select
          value={status}
          onChange={(e) => { setStatus(e.target.value as WallflowerWorkOrder["status"]); markDirty(); }}
          className="bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent shrink-0"
          style={{ color: STATUS_COLORS[status] }}
        >
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>{STATUS_LABELS[s] || s}</option>
          ))}
        </select>
      </div>

      {/* Inbound from Wallflower — item photo + reference images (read-only).
          These live on Wallflower's public storage; we only render the URLs. */}
      {(order.item_image_url || (order.reference_images && order.reference_images.length > 0)) && (
        <div className="bg-card border border-border p-4 space-y-4">
          <p className="text-xs uppercase tracking-wider text-muted">From Wallflower</p>

          {order.item_image_url && (
            <div>
              <div className={lbl}>Item</div>
              <a href={order.item_image_url} target="_blank" rel="noopener noreferrer">
                <img
                  src={order.item_image_url}
                  alt={order.item_name}
                  className="w-32 h-32 object-cover border border-border hover:opacity-90 transition-opacity"
                />
              </a>
            </div>
          )}

          {order.reference_images && order.reference_images.length > 0 && (
            <div>
              <div className={cn(lbl, "flex items-center gap-1.5")}>
                <Paperclip size={12} />
                Reference / Inspiration ({order.reference_images.length})
              </div>
              <div className="grid grid-cols-4 gap-2">
                {order.reference_images.map((img, i) => (
                  <a
                    key={i}
                    href={img.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={img.name || ""}
                    className="aspect-square overflow-hidden border border-border bg-card hover:opacity-90 transition-opacity"
                  >
                    <img src={img.url} alt={img.name || ""} className="w-full h-full object-cover" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Details grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        <div>
          <label className={lbl}>Item Source</label>
          <select className={inp} value={itemSource} onChange={(e) => { setItemSource(e.target.value as "inventory" | "custom"); markDirty(); }}>
            <option value="custom">Custom Item</option>
            <option value="inventory">From Inventory</option>
          </select>
        </div>
        <div>
          <label className={lbl}>Work Type</label>
          <select className={inp} value={workType} onChange={(e) => { setWorkType(e.target.value); markDirty(); }}>
            {workTypeOptions(workType).map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label className={lbl}>Scope</label>
          <select className={inp} value={scope} onChange={(e) => { setScope(e.target.value); markDirty(); }}>
            {SCOPES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className={lbl}>Assigned To</label>
          <select className={inp} value={assignedTo} onChange={(e) => { setAssignedTo(e.target.value); markDirty(); }}>
            <option value="">— Unassigned —</option>
            {teamMembers.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
          </select>
        </div>
        <div>
          <label className={lbl}>Deadline</label>
          <DateField
            value={deadline}
            onChange={(v) => { setDeadline(v); markDirty(); }}
            inputClassName={`${inp} hover:border-accent transition-colors text-left`}
          />
        </div>
        <div>
          <label className={lbl}>Quantity</label>
          <input type="number" min={1} className={inp} value={quantity} onChange={(e) => { setQuantity(parseInt(e.target.value) || 1); markDirty(); }} />
        </div>
      </div>

      {/* Description */}
      <div>
        <label className={lbl}>Description of Work</label>
        <textarea
          value={description}
          onChange={(e) => { setDescription(e.target.value); markDirty(); }}
          className={inp + " min-h-[120px] resize-y"}
          placeholder="Detailed description of work requested..."
        />
      </div>

      {/* Notes */}
      <div>
        <label className={lbl}>Internal Notes</label>
        <textarea
          value={notes}
          onChange={(e) => { setNotes(e.target.value); markDirty(); }}
          className={inp + " min-h-[80px] resize-y"}
          placeholder="Internal notes (not visible to Wallflower)..."
        />
      </div>

      {/* Photos */}
      <div>
        <label className={lbl}>
          <ImageIcon size={12} className="inline mr-1.5" />
          Photos
          {images.length > 0 && <span className="text-muted ml-2">({images.length})</span>}
        </label>
        {images.length > 0 && (
          <div className="grid grid-cols-4 gap-2 mb-3">
            {images.map((url) => (
              <div key={url} className="relative group aspect-square">
                <a href={url} target="_blank" rel="noopener noreferrer">
                  <img src={url} alt="Work order photo" className="w-full h-full object-cover border border-border" />
                </a>
                <button
                  type="button"
                  onClick={() => removeImage(url)}
                  title="Remove photo"
                  className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-6 h-6 flex items-center justify-center hover:bg-red-600 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        <label className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-foreground border border-dashed border-border px-4 py-3 hover:border-accent/50 transition-colors cursor-pointer">
          {uploading ? (
            <><Loader2 size={13} className="animate-spin" /> Uploading…</>
          ) : (
            <><Upload size={13} /> Add Photos (JPEG / PNG)</>
          )}
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png"
            className="hidden"
            disabled={uploading}
            onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
          />
        </label>
        {uploadError && <p className="text-xs text-red-500 mt-2">{uploadError}</p>}
        <p className="text-xs text-muted mt-2">Photos transfer to the estimate and project when you convert this work order.</p>
      </div>

      {/* ── Time Clock ── */}
      <div className="bg-card border border-border p-4">
        <div className="flex items-center gap-2 mb-3">
          <Clock size={14} className="text-accent" />
          <span className="text-xs uppercase tracking-wider text-muted">Time Clock</span>
        </div>
        {activeClock ? (
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">{activeClock.member_name} · clocked in</p>
              <p className="text-3xl font-mono text-accent tabular-nums leading-tight">{formatElapsed(activeClock.clock_in, nowMs)}</p>
              <p className="text-xs text-muted">Since {hhmmLocal(activeClock.clock_in)} · {money(activeClock.hourly_rate)}/hr</p>
            </div>
            <Button variant="outline" onClick={clockOut}><Square size={14} className="mr-1" /> Clock Out</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <select className={inp + " flex-1"} value={clockMember} onChange={(e) => setClockMember(e.target.value)}>
              <option value="">— Who&apos;s working? —</option>
              {teamMembers.map((m) => <option key={m.name} value={m.name}>{m.name}{m.hourly_rate ? ` (${money(m.hourly_rate)}/hr)` : ""}</option>)}
            </select>
            <Button onClick={clockIn} disabled={!clockMember}><Play size={14} className="mr-1" /> Clock In</Button>
          </div>
        )}
      </div>

      {/* ── Labor Log ── */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className={cn(lbl, "mb-0")}>Labor {labor.length > 0 && <span className="text-muted normal-case tracking-normal">· {money(laborTotal)}</span>}</label>
          <button onClick={addLabor} className="text-xs text-accent hover:underline flex items-center gap-1"><Plus size={12} /> Add row</button>
        </div>
        {labor.length === 0 ? (
          <p className="text-muted text-sm">No labor logged yet — clock in above, or add a row.</p>
        ) : (
          <div className="space-y-1.5">
            {labor.map((l, i) => (
              <div key={i} className="bg-card border border-border p-2">
                <div className="flex items-center gap-2">
                  <DateField value={l.date || ""} onChange={(v) => updateLabor(i, "date", v)} className="w-32" inputClassName="w-32 text-left bg-transparent border border-border px-2 py-1 text-xs text-foreground hover:border-accent focus:outline-none focus:border-accent" />
                  <input className="bg-transparent border border-border px-2 py-1 text-sm flex-1 min-w-0 text-foreground" placeholder="Who / what" value={l.description || ""} onChange={(e) => updateLabor(i, "description", e.target.value)} />
                  <input type="number" step="0.25" className="bg-transparent border border-border px-2 py-1 text-sm w-14 text-foreground" value={l.hours} onChange={(e) => updateLabor(i, "hours", parseFloat(e.target.value) || 0)} title="Hours" />
                  <span className="text-muted text-xs">h ×</span>
                  <input type="number" step="1" className="bg-transparent border border-border px-2 py-1 text-sm w-16 text-foreground" value={l.rate} onChange={(e) => updateLabor(i, "rate", parseFloat(e.target.value) || 0)} title="Rate ($/hr)" />
                  <span className="w-20 text-right text-sm font-mono">{money(l.cost)}</span>
                  <button onClick={() => removeLabor(i)} className="text-muted hover:text-red-500"><Trash2 size={13} /></button>
                </div>
                {(l.clock_in || l.clock_out) && (
                  <p className="text-[11px] text-muted mt-1 pl-1">🕐 {l.clock_in || "—"}–{l.clock_out || "—"}{l.source === "timeclock" ? " · clocked" : ""}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Materials ── */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className={cn(lbl, "mb-0")}>Materials {materials.length > 0 && <span className="text-muted normal-case tracking-normal">· {money(materialTotal)}</span>}</label>
          <div className="flex items-center gap-3">
            <button onClick={() => setShowAllocate(true)} className="text-xs text-accent hover:underline flex items-center gap-1"><Package size={12} /> From inventory</button>
            <button onClick={() => setShowExpense((v) => !v)} className="text-xs text-accent hover:underline flex items-center gap-1"><Plus size={12} /> Expense</button>
          </div>
        </div>
        {showExpense && (
          <div className="flex items-center gap-2 mb-2 bg-card border border-border p-2">
            <input className="bg-transparent border border-border px-2 py-1 text-sm flex-1 min-w-0 text-foreground" placeholder="Description" value={exDesc} onChange={(e) => setExDesc(e.target.value)} />
            <input className="bg-transparent border border-border px-2 py-1 text-sm w-28 text-foreground" placeholder="Vendor" value={exVendor} onChange={(e) => setExVendor(e.target.value)} />
            <input type="number" className="bg-transparent border border-border px-2 py-1 text-sm w-24 text-foreground" placeholder="Cost" value={exCost || ""} onChange={(e) => setExCost(parseFloat(e.target.value) || 0)} />
            <Button size="sm" onClick={addExpense} disabled={!exDesc.trim()}>Add</Button>
          </div>
        )}
        {materials.length === 0 ? (
          <p className="text-muted text-sm">No materials yet.</p>
        ) : (
          <div className="space-y-1.5">
            {materials.map((m, i) => (
              <div key={i} className="flex items-center gap-2 bg-card border border-border p-2 text-sm">
                <div className="flex-1 min-w-0">
                  <p className="truncate">{m.description}</p>
                  {(m.vendor || m.allocated_by) && <p className="text-xs text-muted truncate">{m.vendor}{m.allocated_by ? ` · ${m.allocated_by}` : ""}</p>}
                </div>
                <span className="font-mono">{money(m.cost)}</span>
                <button onClick={() => removeMaterial(i)} className="text-muted hover:text-red-500"><Trash2 size={13} /></button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Cost Summary ── */}
      <div className="bg-card border border-accent/30 p-4">
        <div className="flex items-center gap-2 mb-3"><DollarSign size={14} className="text-accent" /><span className="text-xs uppercase tracking-wider text-muted">Cost Summary</span></div>
        <div className="grid grid-cols-2 gap-y-2 text-sm">
          <span className="text-muted">Materials</span><span className="text-right font-mono">{money(materialTotal)}</span>
          <span className="text-muted">Labor</span><span className="text-right font-mono">{money(laborTotal)}</span>
          <span className="font-medium border-t border-border pt-2">Actual Cost</span><span className="text-right font-mono font-medium border-t border-border pt-2">{money(actualCost)}</span>
          {quotedTotal > 0 && (
            <>
              <span className="text-muted">Estimate</span><span className="text-right font-mono">{money(quotedTotal)}</span>
              <span className="text-muted">Profit</span><span className={cn("text-right font-mono", quotedTotal - actualCost >= 0 ? "text-green-500" : "text-red-500")}>{money(quotedTotal - actualCost)}</span>
              <span className="text-muted">Margin</span><span className={cn("text-right font-mono", margin >= 0 ? "text-green-500" : "text-red-500")}>{margin.toFixed(1)}%</span>
            </>
          )}
        </div>
        {!order.estimate_id && <p className="text-xs text-muted mt-2">Link or create an estimate to compare against a quote.</p>}
      </div>

      {/* ── Labor Bill (record-only) ── */}
      <div className="bg-card border border-border p-4">
        <div className="flex items-center gap-2 mb-3"><Receipt size={14} className="text-accent" /><span className="text-xs uppercase tracking-wider text-muted">Labor Bill</span><span className="text-[10px] uppercase tracking-wider text-muted/60">record-only</span></div>
        {laborBill ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-y-2 text-sm">
              <span className="text-muted">Number</span><span className="text-right font-mono">{laborBill.number}</span>
              <span className="text-muted">Hours</span><span className="text-right font-mono">{laborBill.hours}</span>
              <span className="text-muted">Rate</span><span className="text-right font-mono">{money(laborBill.rate)}/hr</span>
              <span className="font-medium border-t border-border pt-2">Labor Total</span><span className="text-right font-mono font-medium border-t border-border pt-2">{money(laborBill.total)}</span>
            </div>
            <p className="text-xs text-muted">Generated {formatDate(laborBill.created_at)}{laborBill.created_by ? ` · ${laborBill.created_by}` : ""}. No payment is collected here.</p>
            <button
              type="button"
              onClick={generateLaborBill}
              disabled={flatLaborRate <= 0 || laborHours <= 0}
              className="text-xs font-semibold text-accent hover:underline disabled:text-muted disabled:no-underline disabled:cursor-not-allowed"
            >
              Regenerate from current hours ({laborHours}h × {money(flatLaborRate)})
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-muted">{laborHours > 0 ? `${laborHours} logged hour${laborHours === 1 ? "" : "s"} × ${money(flatLaborRate)}/hr = ` : "No logged hours yet. "}{laborHours > 0 && <span className="font-mono text-foreground">{money(Math.round(laborHours * flatLaborRate * 100) / 100)}</span>}</p>
            <Button
              variant="secondary"
              onClick={generateLaborBill}
              disabled={flatLaborRate <= 0 || laborHours <= 0}
            >
              <Receipt size={14} className="mr-1" /> Generate labor bill
            </Button>
            {flatLaborRate <= 0 && <p className="text-xs text-muted">Set a flat shop rate in Settings → Internal Client Identity first.</p>}
          </div>
        )}
      </div>

      {/* Nexus reference — link to a Nexus order or quote */}
      <NexusRefPicker
        value={order.nexus_ref ?? null}
        onChange={(ref) => onUpdate({ nexus_ref: ref })}
      />

      {/* Allocate-from-inventory modal */}
      {showAllocate && (
        <>
          <div className="fixed inset-0 bg-black/60 z-50" onClick={() => setShowAllocate(false)} />
          <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-background border border-border p-6 w-full max-w-md">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-heading font-bold">Allocate from Inventory</h3>
              <button onClick={() => setShowAllocate(false)} className="text-muted hover:text-foreground"><X size={18} /></button>
            </div>
            {!allocItem ? (
              <>
                <input autoFocus className={inp} placeholder="Search inventory…" value={invSearch} onChange={(e) => searchInventory(e.target.value)} />
                <div className="mt-2 max-h-64 overflow-y-auto space-y-1">
                  {invResults.map((it) => (
                    <button key={it.id} onClick={() => setAllocItem(it)} className="w-full text-left bg-card border border-border p-2 hover:border-accent/50 text-sm">
                      <p className="font-medium">{it.description}</p>
                      <p className="text-xs text-muted">{money(it.unit_cost)}/{it.unit} · {it.quantity_on_hand} on hand</p>
                    </button>
                  ))}
                  {invSearch.trim().length >= 2 && invResults.length === 0 && <p className="text-muted text-sm py-2">No matches.</p>}
                </div>
              </>
            ) : (
              <>
                <p className="text-sm font-medium">{allocItem.description}</p>
                <p className="text-xs text-muted mb-3">{money(allocItem.unit_cost)}/{allocItem.unit} · {allocItem.quantity_on_hand} on hand</p>
                <label className={lbl}>Quantity</label>
                <input autoFocus type="number" step="any" className={inp} value={allocQty} onChange={(e) => setAllocQty(e.target.value)} />
                {allocQty && Number(allocQty) > 0 && <p className="text-sm mt-2">Cost: <span className="font-mono">{money(Number(allocQty) * allocItem.unit_cost)}</span></p>}
                <div className="flex gap-2 mt-4">
                  <Button onClick={allocateFromInventory} disabled={allocSaving || !allocQty || Number(allocQty) <= 0}>{allocSaving ? "Allocating…" : "Allocate"}</Button>
                  <Button variant="outline" onClick={() => { setAllocItem(null); setAllocQty(""); }}>Back</Button>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* Linked estimate */}
      {order.estimate_id && (
        <div className="bg-card border border-accent/30 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs uppercase tracking-wider text-muted mb-1">Linked Estimate</p>
            <p className="text-sm text-accent font-mono">Estimate created</p>
          </div>
          <Button variant="outline" size="sm" onClick={onViewEstimate}>
            <Calculator size={14} className="mr-1" /> View / Edit Estimate
          </Button>
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-3 pt-4 border-t border-border flex-wrap items-center">
        <SaveButton dirty={dirty} saved={saved} onClick={save} />

        {typeOf(order) === "quote_request" && !order.estimate_id && (
          <Button variant="outline" onClick={onCreateEstimate}>
            <Calculator size={14} className="mr-1" /> Build Estimate
          </Button>
        )}

        {confirmDelete ? (
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-red-500 text-sm">Delete this work order?</span>
            <Button variant="outline" size="sm" onClick={onDelete}>Yes, Delete</Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
          </div>
        ) : (
          <button onClick={() => setConfirmDelete(true)} className="text-muted hover:text-red-500 text-sm flex items-center gap-1 ml-auto">
            <Trash2 size={14} /> Delete
          </button>
        )}
      </div>
    </div>
  );
}
