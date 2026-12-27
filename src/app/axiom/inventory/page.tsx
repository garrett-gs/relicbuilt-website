"use client";

import React, { useState, useEffect, useCallback } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { useAuth } from "@/components/axiom/AuthProvider";
import { useAutosave } from "@/components/axiom/useAutosave";
import { logActivity } from "@/lib/activity";
import SaveButton from "@/components/ui/SaveButton";
import { InventoryCategory, InventoryItem, InventoryTransaction } from "@/types/axiom";
import { cn } from "@/lib/utils";
import {
  Search,
  Plus,
  Minus,
  X,
  Pencil,
  Trash2,
  Package,
  ArrowDownCircle,
  ArrowUpCircle,
  RefreshCw,
  AlertTriangle,
  Printer,
  ArrowLeft,
  FileUp,
  Check,
  Loader2,
  Globe,
} from "lucide-react";
import Link from "next/link";
import { authedFetch } from "@/lib/authed-fetch";
import VendorsManager from "@/components/axiom/VendorsManager";
import AddressAutocomplete from "@/components/ui/AddressAutocomplete";

const inp = "w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent";
const lbl = "text-xs uppercase tracking-wider text-muted block mb-1.5";

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

type Tab = "inventory" | "categories" | "vendors" | "locations" | "addresses" | "transactions";

// ── Helpers ──────────────────────────────────────────────────────────────────

interface SimpleProject { id: string; project_name: string }
interface SimpleVendor { id: string; name: string }

// ── Main Page ────────────────────────────────────────────────────────────────

export default function InventoryPage() {
  const { userEmail } = useAuth();
  const [tab, setTab] = useState<Tab>("inventory");
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [projects, setProjects] = useState<SimpleProject[]>([]);
  const [vendors, setVendors] = useState<SimpleVendor[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [deliveryAddresses, setDeliveryAddresses] = useState<{ label: string; address: string }[]>([]);
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [catsRes, itemsRes, txnRes, projRes, vendRes, settRes] = await Promise.all([
      axiom.from("inventory_categories").select("*").order("sort_order"),
      axiom.from("inventory_items").select("*").eq("active", true).order("description"),
      axiom.from("inventory_transactions").select("*").order("date", { ascending: false }).order("created_at", { ascending: false }).limit(200),
      axiom.from("custom_work").select("id,project_name").in("status", ["new", "in_review", "quoted", "accepted", "in_progress"]).order("project_name"),
      axiom.from("vendors").select("id,name").eq("status", "active").order("name"),
      axiom.from("settings").select("id,inventory_locations,delivery_addresses").limit(1).single(),
    ]);
    setCategories((catsRes.data ?? []) as InventoryCategory[]);
    setItems((itemsRes.data ?? []) as InventoryItem[]);
    setTransactions((txnRes.data ?? []) as InventoryTransaction[]);
    setProjects((projRes.data ?? []) as SimpleProject[]);
    setVendors((vendRes.data ?? []) as SimpleVendor[]);
    setLocations((settRes.data?.inventory_locations ?? []) as string[]);
    setDeliveryAddresses((settRes.data?.delivery_addresses ?? []) as { label: string; address: string }[]);
    setSettingsId((settRes.data?.id ?? null) as string | null);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const tabs: { key: Tab; label: string }[] = [
    { key: "inventory", label: "Inventory" },
    { key: "categories", label: "Categories" },
    { key: "vendors", label: "Vendors" },
    { key: "locations", label: "Locations" },
    { key: "addresses", label: "Addresses" },
    { key: "transactions", label: "Transactions" },
  ];

  return (
    <div className="min-h-screen">
      {/* Header */}
      <div className="border-b border-border bg-card px-6 pt-6 pb-0 flex items-end justify-between">
        <div>
          <Link href="/axiom/dashboard" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-accent transition-colors mb-2">
            <ArrowLeft size={12} /> Back to Axiom
          </Link>
          <h1 className="font-blueprint font-bold text-2xl lg:text-3xl tracking-[0.06em] leading-none text-foreground">INVENTORY</h1>
          <div className="flex gap-0">
            {tabs.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`px-5 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                  tab === t.key
                    ? "border-accent text-accent"
                    : "border-transparent text-muted hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="px-6 py-16 text-center text-muted text-sm">Loading…</div>
      ) : (
        <div className="px-6 py-6">
          {tab === "inventory" && (
            <InventoryTab
              items={items}
              categories={categories}
              projects={projects}
              vendors={vendors}
              locations={locations}
              userEmail={userEmail || ""}
              onReload={load}
            />
          )}
          {tab === "categories" && (
            <CategoriesTab
              categories={categories}
              onReload={load}
            />
          )}
          {tab === "vendors" && <VendorsManager />}
          {tab === "locations" && (
            <LocationsTab
              locations={locations}
              settingsId={settingsId}
              onReload={load}
            />
          )}
          {tab === "addresses" && (
            <AddressesTab
              addresses={deliveryAddresses}
              settingsId={settingsId}
              onReload={load}
            />
          )}
          {tab === "transactions" && (
            <TransactionsTab
              transactions={transactions}
              items={items}
              projects={projects}
              categories={categories}
              onReload={load}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ── Inventory Tab ────────────────────────────────────────────────────────────

function InventoryTab({
  items, categories, projects, vendors, locations, userEmail, onReload,
}: {
  items: InventoryItem[];
  categories: InventoryCategory[];
  projects: SimpleProject[];
  vendors: SimpleVendor[];
  locations: string[];
  userEmail: string;
  onReload: () => void;
}) {
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<string>("all");
  // "Drift" = items where on-hand has gone negative because allocations
  // outpaced received quantity. Surfaces the loose items (paint, etc.)
  // that need a physical count to reconcile.
  const [driftOnly, setDriftOnly] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [addFromUrl, setAddFromUrl] = useState(false);
  const [showScan, setShowScan] = useState(false);
  const [txnModal, setTxnModal] = useState<{ item: InventoryItem; type: "in" | "out" } | null>(null);
  const [editItem, setEditItem] = useState<InventoryItem | null>(null);

  // Open the scanner straight away when arrived via the Tools → "Scan to
  // Inventory" sidebar shortcut (/axiom/inventory?scan=1).
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("scan") === "1") setShowScan(true);
  }, []);

  const filtered = items.filter((it) => {
    const q = search.toLowerCase();
    const matchSearch = !q || it.description.toLowerCase().includes(q) || (it.item_number ?? "").toLowerCase().includes(q);
    const matchCat = catFilter === "all" || it.category_id === catFilter;
    const matchDrift = !driftOnly || it.quantity_on_hand < 0;
    return matchSearch && matchCat && matchDrift;
  });

  // Group by category
  const grouped = categories
    .filter((c) => catFilter === "all" || c.id === catFilter)
    .map((cat) => ({
      category: cat,
      items: filtered.filter((it) => it.category_id === cat.id),
    }))
    .filter((g) => g.items.length > 0);

  const uncategorized = filtered.filter((it) => !it.category_id);

  const lowStock = items.filter((it) => it.min_stock_level > 0 && it.quantity_on_hand <= it.min_stock_level);
  const driftItems = items.filter((it) => it.quantity_on_hand < 0);
  const totalValue = items.reduce((s, it) => s + it.quantity_on_hand * it.unit_cost, 0);

  function printTakeSheet() {
    const today = new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });

    // Build grouped items for the sheet
    const groups = categories
      .map((cat) => ({
        category: cat,
        items: items.filter((it) => it.category_id === cat.id).sort((a, b) => a.description.localeCompare(b.description)),
      }))
      .filter((g) => g.items.length > 0);
    const uncat = items.filter((it) => !it.category_id).sort((a, b) => a.description.localeCompare(b.description));

    function renderRows(list: InventoryItem[]) {
      return list
        .map(
          (it) => `
          <tr>
            <td style="padding:6px 10px;border-bottom:1px solid #ddd;font-size:13px;font-family:monospace;color:#666;">${it.item_number || "—"}</td>
            <td style="padding:6px 10px;border-bottom:1px solid #ddd;font-size:13px;">${it.description}</td>
            <td style="padding:6px 10px;border-bottom:1px solid #ddd;font-size:13px;text-align:center;">${it.unit}</td>
            <td style="padding:6px 10px;border-bottom:1px solid #ddd;font-size:13px;text-align:center;font-family:monospace;">${it.quantity_on_hand}</td>
            <td style="padding:6px 10px;border-bottom:1px solid #ddd;width:120px;">
              <div style="border-bottom:1.5px solid #999;height:20px;"></div>
            </td>
            <td style="padding:6px 10px;border-bottom:1px solid #ddd;width:140px;">
              <div style="border-bottom:1.5px solid #999;height:20px;"></div>
            </td>
          </tr>`
        )
        .join("");
    }

    const tableHead = `
      <tr style="background:#f5f5f5;">
        <th style="padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;border-bottom:2px solid #333;">Item #</th>
        <th style="padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;border-bottom:2px solid #333;">Description</th>
        <th style="padding:8px 10px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;border-bottom:2px solid #333;">Unit</th>
        <th style="padding:8px 10px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;border-bottom:2px solid #333;">On Hand</th>
        <th style="padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;border-bottom:2px solid #333;width:120px;">Count</th>
        <th style="padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;border-bottom:2px solid #333;width:140px;">Notes</th>
      </tr>`;

    let sectionsHtml = "";
    for (const g of groups) {
      sectionsHtml += `
        <div style="margin-bottom:28px;page-break-inside:avoid;">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
            <div style="width:12px;height:12px;border-radius:2px;background:${g.category.color};"></div>
            <h2 style="margin:0;font-size:15px;text-transform:uppercase;letter-spacing:2px;font-weight:700;">${g.category.name}</h2>
            <span style="font-size:12px;color:#999;">(${g.items.length} items)</span>
          </div>
          <table style="width:100%;border-collapse:collapse;">
            ${tableHead}
            ${renderRows(g.items)}
          </table>
        </div>`;
    }
    if (uncat.length > 0) {
      sectionsHtml += `
        <div style="margin-bottom:28px;page-break-inside:avoid;">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
            <div style="width:12px;height:12px;border-radius:2px;background:#ccc;"></div>
            <h2 style="margin:0;font-size:15px;text-transform:uppercase;letter-spacing:2px;font-weight:700;">Uncategorized</h2>
            <span style="font-size:12px;color:#999;">(${uncat.length} items)</span>
          </div>
          <table style="width:100%;border-collapse:collapse;">
            ${tableHead}
            ${renderRows(uncat)}
          </table>
        </div>`;
    }

    const html = `<!DOCTYPE html>
<html>
<head>
  <title>Inventory Take Sheet — ${today}</title>
  <style>
    @page { margin: 0.5in; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111; margin: 0; padding: 0; }
    @media print { .no-print { display: none !important; } }
  </style>
</head>
<body>
  <div class="no-print" style="padding:12px 20px;background:#111;display:flex;justify-content:space-between;align-items:center;gap:16px;">
    <div style="display:flex;align-items:center;gap:14px;">
      <button onclick="window.close()" aria-label="Close" style="background:transparent;border:1px solid #555;color:#fff;width:34px;height:34px;font-size:18px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;">✕</button>
      <span style="color:#fff;font-size:14px;">Inventory Take Sheet</span>
    </div>
    <button onclick="window.print()" style="background:#c8a55a;color:#111;border:none;padding:8px 20px;font-size:13px;font-weight:600;cursor:pointer;letter-spacing:1px;">PRINT</button>
  </div>

  <div style="padding:24px 20px;">
    <!-- Header -->
    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:24px;border-bottom:3px solid #111;padding-bottom:16px;">
      <div>
        <h1 style="margin:0;font-size:22px;text-transform:uppercase;letter-spacing:3px;font-weight:800;">Inventory Take Sheet</h1>
        <p style="margin:6px 0 0;font-size:13px;color:#666;">Physical Count Worksheet</p>
      </div>
      <div style="text-align:right;">
        <p style="margin:0;font-size:15px;font-weight:700;">${today}</p>
        <p style="margin:6px 0 0;font-size:13px;color:#666;">${items.length} total items</p>
      </div>
    </div>

    <!-- Counted By -->
    <div style="display:flex;gap:40px;margin-bottom:24px;">
      <div style="flex:1;">
        <span style="font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;">Counted By:</span>
        <div style="border-bottom:1.5px solid #999;height:24px;margin-top:4px;"></div>
      </div>
      <div style="flex:1;">
        <span style="font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#666;">Verified By:</span>
        <div style="border-bottom:1.5px solid #999;height:24px;margin-top:4px;"></div>
      </div>
    </div>

    ${sectionsHtml}

    <!-- Footer -->
    <div style="margin-top:32px;padding-top:16px;border-top:2px solid #111;display:flex;justify-content:space-between;">
      <p style="margin:0;font-size:11px;color:#666;">Wallflower RELIC — Inventory Take Sheet</p>
      <p style="margin:0;font-size:11px;color:#666;">Printed: ${today}</p>
    </div>
  </div>
</body>
</html>`;

    const win = window.open("", "_blank");
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  }

  // Determine which location columns to show — only locations that have items
  const activeLocations = locations.filter(Boolean).length > 0
    ? locations.filter(Boolean)
    : [...new Set(items.map((it) => it.location).filter(Boolean))] as string[];
  const noLocItems = items.filter((it) => !it.location || !activeLocations.includes(it.location)).length;

  return (
    <>
      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-card border border-border p-4">
          <p className="text-xs text-muted uppercase tracking-wider">Total Items</p>
          <p className="text-2xl font-bold text-foreground mt-1">{items.length}</p>
        </div>
        <div className="bg-card border border-border p-4">
          <p className="text-xs text-muted uppercase tracking-wider">Categories</p>
          <p className="text-2xl font-bold text-foreground mt-1">{categories.length}</p>
        </div>
        <div className="bg-card border border-border p-4">
          <p className="text-xs text-muted uppercase tracking-wider">Low Stock</p>
          <p className={`text-2xl font-bold mt-1 ${lowStock.length > 0 ? "text-red-400" : "text-foreground"}`}>{lowStock.length}</p>
        </div>
        {/* Click to filter the table down to just drift items — the loose
            ones (paint, etc.) that need a physical count to reconcile. */}
        <button
          onClick={() => setDriftOnly((v) => !v)}
          className={cn(
            "bg-card border p-4 text-left transition-colors",
            driftOnly ? "border-amber-400" : "border-border hover:border-amber-400/50"
          )}
          title="Items where on-hand has gone negative — click to filter the list to these"
        >
          <p className="text-xs text-muted uppercase tracking-wider">Drift</p>
          <p className={`text-2xl font-bold mt-1 ${driftItems.length > 0 ? "text-amber-400" : "text-foreground"}`}>{driftItems.length}</p>
        </button>
        <div className="bg-card border border-border p-4">
          <p className="text-xs text-muted uppercase tracking-wider">Total Value</p>
          <p className="text-2xl font-bold text-foreground mt-1">{money(totalValue)}</p>
        </div>
      </div>

      {/* Search + filters */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search items…" className="w-full bg-card border border-border pl-9 pr-4 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent" />
        </div>
        <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="bg-card border border-border px-4 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent">
          <option value="all">All Categories</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button onClick={printTakeSheet} className="flex items-center gap-1.5 border border-border text-muted hover:text-foreground px-4 py-2.5 text-sm font-medium transition-colors">
          <Printer size={14} /> Take Sheet
        </button>
        <button onClick={() => setShowScan(true)} className="flex items-center gap-1.5 border border-accent/50 text-accent px-4 py-2.5 text-sm font-medium hover:bg-accent/10 transition-colors">
          <FileUp size={14} /> Scan PDF
        </button>
        <button onClick={() => { setAddFromUrl(true); setShowAdd(true); }} className="flex items-center gap-1.5 border border-accent/50 text-accent px-4 py-2.5 text-sm font-medium hover:bg-accent/10 transition-colors">
          <Globe size={14} /> From URL
        </button>
        <button onClick={() => { setAddFromUrl(false); setShowAdd(true); }} className="flex items-center gap-1.5 bg-accent text-background px-4 py-2.5 text-sm font-medium hover:bg-accent/90 transition-colors">
          <Plus size={14} /> Add Item
        </button>
      </div>

      {/* Low stock alert */}
      {lowStock.length > 0 && (
        <div className="bg-red-500/10 border border-red-500/30 px-4 py-3 mb-5 flex items-start gap-2">
          <AlertTriangle size={16} className="text-red-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-red-400">Low Stock Alert</p>
            <p className="text-xs text-red-400/80 mt-0.5">{lowStock.map((i) => i.description).join(", ")}</p>
          </div>
        </div>
      )}

      {/* Inventory table */}
      {filtered.length > 0 ? (
        <div className="bg-card border border-border overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-background/50">
                <th className="text-left px-4 py-2.5 text-[11px] uppercase tracking-wider text-muted font-semibold">Description</th>
                <th className="text-left px-3 py-2.5 text-[11px] uppercase tracking-wider text-muted font-semibold">Item #</th>
                <th className="text-left px-3 py-2.5 text-[11px] uppercase tracking-wider text-muted font-semibold">Unit</th>
                <th className="text-right px-3 py-2.5 text-[11px] uppercase tracking-wider text-muted font-semibold">Price</th>
                {activeLocations.map((loc) => (
                  <th key={loc} className="text-center px-3 py-2.5 text-[11px] uppercase tracking-wider text-accent font-semibold min-w-[80px]">{loc}</th>
                ))}
                {noLocItems > 0 && (
                  <th className="text-center px-3 py-2.5 text-[11px] uppercase tracking-wider text-muted font-semibold min-w-[80px]">Unassigned</th>
                )}
                <th className="text-center px-3 py-2.5 text-[11px] uppercase tracking-wider text-accent font-bold min-w-[70px] border-l border-border">Total</th>
                <th className="text-center px-3 py-2.5 text-[11px] uppercase tracking-wider text-muted font-semibold w-[100px]">Actions</th>
              </tr>
            </thead>
            <tbody>
              {grouped.map(({ category, items: catItems }) => {
                const productGroups = groupByProduct(catItems);
                return (
                  <React.Fragment key={category.id}>
                    <tr className="bg-background/30">
                      <td colSpan={5 + activeLocations.length + (noLocItems > 0 ? 1 : 0) + 1} className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <div className="w-2.5 h-2.5 rounded-sm" style={{ background: category.color }} />
                          <span className="text-xs font-semibold text-foreground uppercase tracking-wider">{category.name}</span>
                          <span className="text-[10px] text-muted">({catItems.length})</span>
                        </div>
                      </td>
                    </tr>
                    {productGroups.map((pg) => {
                      const locQtys = buildLocationQtys(pg.items, activeLocations);
                      const unassignedQty = pg.items.filter((it) => !it.location || !activeLocations.includes(it.location)).reduce((s, it) => s + it.quantity_on_hand, 0);
                      const anyLow = pg.items.some((it) => it.min_stock_level > 0 && it.quantity_on_hand <= it.min_stock_level);
                      const vendor = vendors.find((v) => v.id === pg.vendor_id);
                      return (
                        <tr key={pg.key} className="border-t border-border/40 hover:bg-background/40 transition-colors">
                          <td className="px-4 py-2.5">
                            <span className="font-medium text-foreground">{pg.description}</span>
                            {vendor && <span className="text-[10px] text-muted ml-2">{vendor.name}</span>}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-muted text-xs">{pg.item_number || "—"}</td>
                          <td className="px-3 py-2.5 text-muted">{pg.unit}</td>
                          <td className="px-3 py-2.5 text-right font-mono">{money(pg.unit_cost)}</td>
                          {activeLocations.map((loc) => {
                            const q = locQtys[loc] || 0;
                            const locItem = pg.items.find((it) => it.location === loc);
                            const isLow = locItem && locItem.min_stock_level > 0 && locItem.quantity_on_hand <= locItem.min_stock_level;
                            return (
                              <td key={loc} className="px-3 py-2.5 text-center">
                                <span className={`font-mono font-bold ${q === 0 ? "text-muted/40" : isLow ? "text-red-400" : "text-foreground"}`}>
                                  {q}
                                </span>
                              </td>
                            );
                          })}
                          {noLocItems > 0 && (
                            <td className="px-3 py-2.5 text-center">
                              <span className={`font-mono font-bold ${unassignedQty === 0 ? "text-muted/40" : "text-muted"}`}>{unassignedQty}</span>
                            </td>
                          )}
                          <td className="px-3 py-2.5 text-center border-l border-border">
                            <span className={`font-mono font-bold text-base ${anyLow ? "text-red-400" : "text-accent"}`}>{pg.totalQty}</span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center justify-center gap-1">
                              <button onClick={() => setTxnModal({ item: pg.items[0], type: "in" })} title="Receive (in)" className="p-1.5 text-green-500 hover:bg-green-500/10 rounded transition-colors">
                                <ArrowDownCircle size={15} />
                              </button>
                              <button onClick={() => setTxnModal({ item: pg.items[0], type: "out" })} title="Use (out)" className="p-1.5 text-red-400 hover:bg-red-400/10 rounded transition-colors">
                                <ArrowUpCircle size={15} />
                              </button>
                              <button onClick={() => setEditItem(pg.items[0])} title="Edit" className="p-1.5 text-muted hover:text-foreground hover:bg-card rounded transition-colors">
                                <Pencil size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })}

              {uncategorized.length > 0 && (() => {
                const productGroups = groupByProduct(uncategorized);
                return (
                  <React.Fragment>
                    <tr className="bg-background/30">
                      <td colSpan={5 + activeLocations.length + (noLocItems > 0 ? 1 : 0) + 1} className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <div className="w-2.5 h-2.5 rounded-sm bg-muted/40" />
                          <span className="text-xs font-semibold text-foreground uppercase tracking-wider">Uncategorized</span>
                          <span className="text-[10px] text-muted">({uncategorized.length})</span>
                        </div>
                      </td>
                    </tr>
                    {productGroups.map((pg) => {
                      const locQtys = buildLocationQtys(pg.items, activeLocations);
                      const unassignedQty = pg.items.filter((it) => !it.location || !activeLocations.includes(it.location)).reduce((s, it) => s + it.quantity_on_hand, 0);
                      const anyLow = pg.items.some((it) => it.min_stock_level > 0 && it.quantity_on_hand <= it.min_stock_level);
                      const vendor = vendors.find((v) => v.id === pg.vendor_id);
                      return (
                        <tr key={pg.key} className="border-t border-border/40 hover:bg-background/40 transition-colors">
                          <td className="px-4 py-2.5">
                            <span className="font-medium text-foreground">{pg.description}</span>
                            {vendor && <span className="text-[10px] text-muted ml-2">{vendor.name}</span>}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-muted text-xs">{pg.item_number || "—"}</td>
                          <td className="px-3 py-2.5 text-muted">{pg.unit}</td>
                          <td className="px-3 py-2.5 text-right font-mono">{money(pg.unit_cost)}</td>
                          {activeLocations.map((loc) => {
                            const q = locQtys[loc] || 0;
                            return (
                              <td key={loc} className="px-3 py-2.5 text-center">
                                <span className={`font-mono font-bold ${q === 0 ? "text-muted/40" : "text-foreground"}`}>{q}</span>
                              </td>
                            );
                          })}
                          {noLocItems > 0 && (
                            <td className="px-3 py-2.5 text-center">
                              <span className={`font-mono font-bold ${unassignedQty === 0 ? "text-muted/40" : "text-muted"}`}>{unassignedQty}</span>
                            </td>
                          )}
                          <td className="px-3 py-2.5 text-center border-l border-border">
                            <span className={`font-mono font-bold text-base ${anyLow ? "text-red-400" : "text-accent"}`}>{pg.totalQty}</span>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center justify-center gap-1">
                              <button onClick={() => setTxnModal({ item: pg.items[0], type: "in" })} title="Receive (in)" className="p-1.5 text-green-500 hover:bg-green-500/10 rounded transition-colors">
                                <ArrowDownCircle size={15} />
                              </button>
                              <button onClick={() => setTxnModal({ item: pg.items[0], type: "out" })} title="Use (out)" className="p-1.5 text-red-400 hover:bg-red-400/10 rounded transition-colors">
                                <ArrowUpCircle size={15} />
                              </button>
                              <button onClick={() => setEditItem(pg.items[0])} title="Edit" className="p-1.5 text-muted hover:text-foreground hover:bg-card rounded transition-colors">
                                <Pencil size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })()}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-center text-muted text-sm py-12">
          {items.length === 0 ? "No inventory items yet. Add items from the vendor catalog or manually." : "No matches."}
        </div>
      )}

      {/* Modals */}
      {showAdd && (
        <AddItemModal
          categories={categories}
          vendors={vendors}
          locations={locations}
          startWithUrl={addFromUrl}
          onClose={() => setShowAdd(false)}
          onSaved={onReload}
        />
      )}
      {txnModal && (
        <TransactionModal
          item={txnModal.item}
          type={txnModal.type}
          projects={projects}
          locations={locations}
          userEmail={userEmail}
          onClose={() => setTxnModal(null)}
          onSaved={onReload}
        />
      )}
      {editItem && (
        <EditItemModal
          item={editItem}
          categories={categories}
          vendors={vendors}
          locations={locations}
          onClose={() => setEditItem(null)}
          onSaved={onReload}
        />
      )}
      {showScan && (
        <ScanPDFModal
          categories={categories}
          vendors={vendors}
          onClose={() => setShowScan(false)}
          onSaved={onReload}
        />
      )}
    </>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function buildLocationQtys(items: InventoryItem[], locs: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const loc of locs) map[loc] = 0;
  for (const it of items) {
    if (it.location && locs.includes(it.location)) {
      map[it.location] = (map[it.location] || 0) + it.quantity_on_hand;
    }
  }
  return map;
}

// Group items by product (same item_number or description) to show per-location breakdown
interface ProductGroup {
  key: string;
  description: string;
  item_number?: string;
  unit: string;
  unit_cost: number;
  vendor_id?: string;
  items: InventoryItem[];
  totalQty: number;
}

function groupByProduct(items: InventoryItem[]): ProductGroup[] {
  const map = new Map<string, ProductGroup>();
  for (const item of items) {
    // Key by item_number if available, otherwise by description (lowercased)
    const key = item.item_number
      ? `num:${item.item_number}`
      : `desc:${item.description.toLowerCase().trim()}`;
    const existing = map.get(key);
    if (existing) {
      existing.items.push(item);
      existing.totalQty += item.quantity_on_hand;
    } else {
      map.set(key, {
        key,
        description: item.description,
        item_number: item.item_number || undefined,
        unit: item.unit,
        unit_cost: item.unit_cost,
        vendor_id: item.vendor_id || undefined,
        items: [item],
        totalQty: item.quantity_on_hand,
      });
    }
  }
  return Array.from(map.values());
}

// ── Add Item Modal ───────────────────────────────────────────────────────────

function AddItemModal({
  categories, vendors, locations, startWithUrl, onClose, onSaved,
}: {
  categories: InventoryCategory[];
  vendors: SimpleVendor[];
  locations: string[];
  startWithUrl?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { session } = useAuth();
  const [desc, setDesc] = useState("");
  const [itemNum, setItemNum] = useState("");
  const [unit, setUnit] = useState("ea");
  const [unitCost, setUnitCost] = useState("");
  const [qty, setQty] = useState("");
  const [catId, setCatId] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [location, setLocation] = useState("");
  const [minStock, setMinStock] = useState("");
  const [saving, setSaving] = useState(false);
  // Pull-from-URL
  const [url, setUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchMsg, setFetchMsg] = useState("");

  async function fetchFromUrl() {
    if (!url.trim() || fetching) return;
    setFetching(true);
    setFetchMsg("");
    try {
      const res = await fetch("/api/axiom/price-from-url", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFetchMsg(data.error || "Couldn't read that page.");
        return;
      }
      const p = data.product;
      if (p.name) setDesc(p.name);
      if (p.sku) setItemNum(p.sku);
      if (p.unit) setUnit(p.unit);
      if (typeof p.price === "number") setUnitCost(String(p.price));
      setFetchMsg(`Found: ${p.name || "item"} — $${p.price}${p.method === "ai" ? " (read from page text)" : ""}. Review below, then Add.`);
    } catch {
      setFetchMsg("Couldn't reach that page.");
    } finally {
      setFetching(false);
    }
  }

  async function save() {
    if (!desc.trim()) return;
    setSaving(true);
    await axiom.from("inventory_items").insert({
      description: desc.trim(),
      item_number: itemNum.trim() || null,
      unit,
      unit_cost: Number(unitCost) || 0,
      quantity_on_hand: Number(qty) || 0,
      category_id: catId || null,
      vendor_id: vendorId || null,
      location: location.trim() || null,
      min_stock_level: Number(minStock) || 0,
    });
    await logActivity({ action: "created", entity: "inventory", label: `Added inventory item: ${desc}` });
    onSaved();
    onClose();
  }

  return (
    <Modal title="Add Inventory Item" onClose={onClose}>
      <div className="space-y-4">
        <div className={cn("border p-3", startWithUrl ? "border-accent/50 bg-accent/5" : "border-border bg-card")}>
          <label className={lbl}>Pull from a product URL</label>
          <div className="flex gap-2">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); fetchFromUrl(); } }}
              placeholder="https://…  (public product page)"
              className={inp}
            />
            <button
              onClick={fetchFromUrl}
              disabled={fetching || !url.trim()}
              className="flex items-center gap-1.5 bg-accent text-background px-4 text-sm font-medium hover:bg-accent/90 disabled:opacity-50 shrink-0"
            >
              {fetching ? <Loader2 size={14} className="animate-spin" /> : <Globe size={14} />} Fetch
            </button>
          </div>
          {fetchMsg && <p className="text-xs text-muted mt-1.5">{fetchMsg}</p>}
        </div>
        <div>
          <label className={lbl}>Description *</label>
          <input value={desc} onChange={(e) => setDesc(e.target.value)} className={inp} placeholder="Item description" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Item #</label>
            <input value={itemNum} onChange={(e) => setItemNum(e.target.value)} className={inp} />
          </div>
          <div>
            <label className={lbl}>Unit</label>
            <input value={unit} onChange={(e) => setUnit(e.target.value)} className={inp} placeholder="ea, bd ft, lbs…" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Unit Cost ($)</label>
            <input type="number" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className={inp} />
          </div>
          <div>
            <label className={lbl}>Starting Qty</label>
            <input type="number" value={qty} onChange={(e) => setQty(e.target.value)} className={inp} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Category</label>
            <select value={catId} onChange={(e) => setCatId(e.target.value)} className={inp}>
              <option value="">None</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>Vendor</label>
            <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={inp}>
              <option value="">None</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Location</label>
            <select value={location} onChange={(e) => setLocation(e.target.value)} className={inp}>
              <option value="">None</option>
              {locations.filter(Boolean).map((loc) => <option key={loc} value={loc}>{loc}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>Min Stock Level</label>
            <input type="number" value={minStock} onChange={(e) => setMinStock(e.target.value)} className={inp} />
          </div>
        </div>
      </div>
      <div className="flex gap-3 mt-6">
        <button onClick={save} disabled={saving || !desc.trim()} className="flex-1 bg-accent text-background px-4 py-2.5 text-sm font-semibold hover:bg-accent/90 disabled:opacity-50">
          {saving ? "Saving…" : "Add Item"}
        </button>
        <button onClick={onClose} className="flex-1 border border-border px-4 py-2.5 text-sm text-muted hover:text-foreground">Cancel</button>
      </div>
    </Modal>
  );
}

// ── Edit Item Modal ──────────────────────────────────────────────────────────

function EditItemModal({
  item, categories, vendors, locations, onClose, onSaved,
}: {
  item: InventoryItem;
  categories: InventoryCategory[];
  vendors: SimpleVendor[];
  locations: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [catId, setCatId] = useState(item.category_id ?? "");
  const [vendorId, setVendorId] = useState(item.vendor_id ?? "");
  const [location, setLocation] = useState(item.location ?? "");
  const [minStock, setMinStock] = useState(String(item.min_stock_level || ""));
  const [desc, setDesc] = useState(item.description);
  const [itemNum, setItemNum] = useState(item.item_number ?? "");
  const [unitCost, setUnitCost] = useState(String(item.unit_cost || ""));
  const [unit, setUnit] = useState(item.unit);
  const [notes, setNotes] = useState(item.notes ?? "");
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Skip the initial mount snapshot so opening the modal doesn't save.
  const initialMount = React.useRef(true);
  useEffect(() => {
    if (initialMount.current) { initialMount.current = false; return; }
    setDirty(true);
    setSaved(false);
    setRev((r) => r + 1);
  }, [catId, vendorId, location, minStock, desc, itemNum, unitCost, unit, notes]);

  async function save() {
    if (!desc.trim()) return;
    await axiom.from("inventory_items").update({
      description: desc.trim(),
      item_number: itemNum.trim() || null,
      category_id: catId || null,
      vendor_id: vendorId || null,
      location: location.trim() || null,
      min_stock_level: Number(minStock) || 0,
      unit_cost: Number(unitCost) || 0,
      unit,
      notes: notes.trim() || null,
      updated_at: new Date().toISOString(),
    }).eq("id", item.id);
    setDirty(false);
    setSaved(true);
    onSaved();
  }

  useAutosave(dirty, rev, save);

  async function handleDelete() {
    await axiom.from("inventory_items").update({ active: false, updated_at: new Date().toISOString() }).eq("id", item.id);
    await logActivity({ action: "deleted", entity: "inventory", entity_id: item.id, label: `Removed inventory item: ${item.description}` });
    onSaved();
    onClose();
  }

  return (
    <Modal title="Edit Item" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <label className={lbl}>Description</label>
          <input value={desc} onChange={(e) => setDesc(e.target.value)} className={inp} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Item #</label>
            <input value={itemNum} onChange={(e) => setItemNum(e.target.value)} className={inp} placeholder="SKU / part number" />
          </div>
          <div>
            <label className={lbl}>Vendor / Supplier</label>
            <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={inp}>
              <option value="">None</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Unit Cost ($)</label>
            <input type="number" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className={inp} />
          </div>
          <div>
            <label className={lbl}>Unit</label>
            <input value={unit} onChange={(e) => setUnit(e.target.value)} className={inp} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Category</label>
            <select value={catId} onChange={(e) => setCatId(e.target.value)} className={inp}>
              <option value="">None</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>Location</label>
            <select value={location} onChange={(e) => setLocation(e.target.value)} className={inp}>
              <option value="">None</option>
              {locations.filter(Boolean).map((loc) => <option key={loc} value={loc}>{loc}</option>)}
              {location && !locations.includes(location) && <option value={location}>{location}</option>}
            </select>
          </div>
        </div>
        <div>
          <label className={lbl}>Min Stock Level</label>
          <input type="number" value={minStock} onChange={(e) => setMinStock(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Notes</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} className={inp + " min-h-[60px] resize-y"} />
        </div>
      </div>
      <div className="flex gap-3 mt-6 items-center">
        <div className="flex-1"><SaveButton dirty={dirty} saved={saved} onClick={save} /></div>
        <button onClick={onClose} className="flex-1 border border-border px-4 py-2.5 text-sm text-muted hover:text-foreground">Close</button>
      </div>
      <div className="mt-4 pt-4 border-t border-border">
        {!confirmDelete ? (
          <button onClick={() => setConfirmDelete(true)} className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1">
            <Trash2 size={12} /> Remove from inventory
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-xs text-red-400">Confirm removal?</span>
            <button onClick={handleDelete} className="text-xs bg-red-500 text-white px-2 py-1 hover:bg-red-600">Yes</button>
            <button onClick={() => setConfirmDelete(false)} className="text-xs border border-border px-2 py-1 text-muted hover:text-foreground">No</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ── Transaction Modal ────────────────────────────────────────────────────────

function TransactionModal({
  item, type, projects, locations, userEmail, onClose, onSaved,
}: {
  item: InventoryItem;
  type: "in" | "out";
  projects: SimpleProject[];
  locations: string[];
  userEmail: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [qty, setQty] = useState("");
  const [projectId, setProjectId] = useState("");
  const [locationName, setLocationName] = useState(item.location || "");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const q = Number(qty);
    if (!q || q <= 0) return;
    setSaving(true);

    // Determine which inventory item to update — same location stays on this item,
    // different location finds/creates the item at that location
    let targetId = item.id;
    let targetQty = item.quantity_on_hand;

    if (type === "in" && locationName !== (item.location || "")) {
      // Look for an existing item with same product at the chosen location
      const { data: existing } = await axiom.from("inventory_items")
        .select("id,quantity_on_hand")
        .eq("description", item.description)
        .eq("location", locationName || "")
        .eq("active", true)
        .limit(1)
        .maybeSingle();

      if (existing) {
        targetId = existing.id;
        targetQty = existing.quantity_on_hand;
      } else {
        // Create new item at this location
        const { data: newItem } = await axiom.from("inventory_items").insert({
          description: item.description,
          item_number: item.item_number || null,
          unit: item.unit,
          unit_cost: item.unit_cost,
          quantity_on_hand: 0,
          category_id: item.category_id || null,
          vendor_id: item.vendor_id || null,
          location: locationName || null,
          min_stock_level: 0,
        }).select("id,quantity_on_hand").single();
        if (newItem) {
          targetId = newItem.id;
          targetQty = 0;
        }
      }
    }

    // Insert transaction
    const isAdjustment = projectId === "__adjustment__";
    const txnType = isAdjustment ? "adjustment" as const : type;
    await axiom.from("inventory_transactions").insert({
      inventory_item_id: targetId,
      type: txnType,
      quantity: q,
      unit_cost: item.unit_cost,
      custom_work_id: isAdjustment ? null : (projectId || null),
      notes: (isAdjustment && !notes.trim() ? "Inventory adjustment" : notes.trim()) || null,
      date: new Date().toISOString().split("T")[0],
      created_by: userEmail,
    });

    // Update quantity on hand
    const delta = type === "out" ? -q : q;
    const newQty = targetQty + delta;
    await axiom.from("inventory_items").update({
      quantity_on_hand: newQty,
      updated_at: new Date().toISOString(),
    }).eq("id", targetId);

    // If allocating OUT to a project, add material to project's materials array
    const proj = !isAdjustment ? projects.find((p) => p.id === projectId) : null;
    if (type === "out" && proj && !isAdjustment) {
      const allocationCost = Math.round(q * item.unit_cost * 100) / 100;
      const { data: projData } = await axiom.from("custom_work").select("materials, actual_cost").eq("id", projectId).single();
      if (projData) {
        const existingMaterials = projData.materials || [];
        const newMaterial = {
          description: `${item.description} (×${q} ${item.unit})`,
          vendor: "Inventory",
          cost: allocationCost,
          inventory_item_id: targetId,
          quantity: q,
          unit_cost: item.unit_cost,
        };
        await axiom.from("custom_work").update({
          materials: [...existingMaterials, newMaterial],
          actual_cost: (projData.actual_cost || 0) + allocationCost,
          updated_at: new Date().toISOString(),
        }).eq("id", projectId);
      }
    }

    const locLabel = locationName ? ` @ ${locationName}` : "";
    const actionLabel = isAdjustment
      ? `Adjustment: -${q} ${item.unit} of ${item.description}${locLabel}`
      : `${type === "in" ? "Received" : "Used"} ${q} ${item.unit} of ${item.description}${locLabel}${proj ? ` → ${proj.project_name}` : ""}`;
    await logActivity({
      action: "updated",
      entity: "inventory",
      entity_id: targetId,
      label: actionLabel,
      user_name: userEmail,
    });

    onSaved();
    onClose();
  }

  return (
    <Modal title={type === "in" ? "Receive Inventory" : "Use Inventory"} onClose={onClose}>
      <div className="bg-card border border-border p-3 mb-4 flex items-center gap-3">
        <Package size={18} className="text-muted shrink-0" />
        <div>
          <p className="text-sm font-medium text-foreground">{item.description}</p>
          <p className="text-xs text-muted">Current stock: <strong>{item.quantity_on_hand} {item.unit}</strong></p>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <label className={lbl}>Quantity *</label>
          <input type="number" min="0" step="1" value={qty} onChange={(e) => setQty(e.target.value)} className={inp} placeholder={`How many ${item.unit}?`} autoFocus />
        </div>
        {type === "in" && locations.length > 0 && (
          <div>
            <label className={lbl}>Location</label>
            <select value={locationName} onChange={(e) => setLocationName(e.target.value)} className={inp}>
              <option value="">No location</option>
              {locations.filter(Boolean).map((loc) => <option key={loc} value={loc}>{loc}</option>)}
              {locationName && !locations.includes(locationName) && <option value={locationName}>{locationName}</option>}
            </select>
          </div>
        )}
        {type === "out" && (
          <div>
            <label className={lbl}>Allocate To *</label>
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={inp} style={projectId === "__adjustment__" ? { color: "#f59e0b" } : undefined}>
              <option value="">Select…</option>
              <option value="__adjustment__" style={{ color: "#f59e0b" }}>⬤ Inventory Adjustment</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className={lbl}>Notes</label>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className={inp} placeholder="Optional notes…" />
        </div>
      </div>
      <div className="flex gap-3 mt-6">
        <button
          onClick={save}
          disabled={saving || !qty || Number(qty) <= 0 || (type === "out" && !projectId)}
          className={`flex-1 px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 ${
            type === "in"
              ? "bg-green-600 text-white hover:bg-green-700"
              : "bg-red-500 text-white hover:bg-red-600"
          }`}
        >
          {saving ? "Saving…" : type === "in" ? "Receive" : "Use"}
        </button>
        <button onClick={onClose} className="flex-1 border border-border px-4 py-2.5 text-sm text-muted hover:text-foreground">Cancel</button>
      </div>
    </Modal>
  );
}

// ── Scan PDF Modal ──────────────────────────────────────────────────────────

interface ScanResult {
  item_number: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  unit: string;
  status: "match" | "new";
  matched_inventory_id: string | null;
  matched_description: string | null;
  notes: string | null;
}

function ScanPDFModal({
  categories, vendors, onClose, onSaved,
}: {
  categories: InventoryCategory[];
  vendors: SimpleVendor[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [step, setStep] = useState<"upload" | "scanning" | "review" | "saving" | "done">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [results, setResults] = useState<ScanResult[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [vendorId, setVendorId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [error, setError] = useState("");
  const [addedCount, setAddedCount] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  async function handleScan(f: File) {
    setFile(f);
    setStep("scanning");
    setError("");

    const formData = new FormData();
    formData.append("file", f);

    try {
      const res = await authedFetch("/api/scan-to-inventory", { method: "POST", body: formData });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Scan failed");
        setStep("upload");
        return;
      }

      const items: ScanResult[] = data.items || [];
      setResults(items);
      // Auto-select all new items
      const newIdxs = new Set<number>();
      items.forEach((item, i) => { if (item.status === "new") newIdxs.add(i); });
      setSelected(newIdxs);
      setStep("review");
    } catch {
      setError("Failed to scan document. Please try again.");
      setStep("upload");
    }
  }

  function toggleItem(idx: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }

  function toggleAll() {
    const newIdxs = results.map((r, i) => ({ r, i })).filter(({ r }) => r.status === "new").map(({ i }) => i);
    if (newIdxs.every((i) => selected.has(i))) {
      // Deselect all
      setSelected(new Set());
    } else {
      setSelected(new Set(newIdxs));
    }
  }

  async function addSelected() {
    const toAdd = results.filter((_, i) => selected.has(i) && results[i].status === "new");
    if (toAdd.length === 0) return;

    setStep("saving");

    const rows = toAdd.map((item) => ({
      description: item.description,
      item_number: item.item_number || null,
      unit: item.unit || "ea",
      unit_cost: item.unit_price || 0,
      quantity_on_hand: 0,
      min_stock_level: 0,
      category_id: categoryId || null,
      vendor_id: vendorId || null,
      active: true,
    }));

    const { error: insertError } = await axiom.from("inventory_items").insert(rows);

    if (insertError) {
      setError("Failed to add items: " + insertError.message);
      setStep("review");
      return;
    }

    await logActivity({
      action: "created",
      entity: "inventory",
      label: `Scanned ${toAdd.length} new item${toAdd.length !== 1 ? "s" : ""} from ${file?.name || "document"}`,
    });

    setAddedCount(toAdd.length);
    setStep("done");
    onSaved();
  }

  const newCount = results.filter((r) => r.status === "new").length;
  const matchCount = results.filter((r) => r.status === "match").length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="bg-background border border-border w-full max-w-3xl mx-4 p-6 shadow-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
            <FileUp size={18} className="text-accent" />
            {step === "upload" && "Scan Document to Inventory"}
            {step === "scanning" && "Scanning Document…"}
            {step === "review" && "Review Scanned Items"}
            {step === "saving" && "Adding Items…"}
            {step === "done" && "Items Added"}
          </h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={18} /></button>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 px-4 py-3 mb-4 text-sm text-red-400 flex items-start gap-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Upload Step */}
        {step === "upload" && (
          <div>
            <p className="text-sm text-muted mb-4">
              Upload a vendor quote, estimate, or price list. Items will be extracted and compared against your existing inventory.
              New items can be added to your catalog (quantity will be set to 0).
            </p>
            <div
              className={`border-2 border-dashed rounded-sm p-12 text-center transition-colors cursor-pointer ${
                dragOver ? "border-accent bg-accent/5" : "border-border hover:border-accent/50"
              }`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files[0];
                if (f) handleScan(f);
              }}
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = ".pdf,image/*";
                input.onchange = () => {
                  const f = input.files?.[0];
                  if (f) handleScan(f);
                };
                input.click();
              }}
            >
              <FileUp size={40} className="mx-auto text-muted/40 mb-3" />
              <p className="text-sm text-foreground font-medium">Drop a PDF or image here</p>
              <p className="text-xs text-muted mt-1">or click to browse</p>
              <p className="text-[10px] text-muted/60 mt-3">Supports PDF, JPG, PNG</p>
            </div>
          </div>
        )}

        {/* Scanning Step */}
        {step === "scanning" && (
          <div className="py-16 text-center">
            <Loader2 size={32} className="mx-auto text-accent animate-spin mb-4" />
            <p className="text-sm text-foreground font-medium">Analyzing {file?.name}…</p>
            <p className="text-xs text-muted mt-2">Extracting line items and comparing against inventory</p>
          </div>
        )}

        {/* Review Step */}
        {step === "review" && (
          <div>
            {/* Summary */}
            <div className="flex gap-4 mb-4">
              <div className="bg-card border border-border px-4 py-3 flex-1">
                <p className="text-xs text-muted uppercase tracking-wider">Total Items</p>
                <p className="text-xl font-bold text-foreground">{results.length}</p>
              </div>
              <div className="bg-card border border-border px-4 py-3 flex-1">
                <p className="text-xs text-green-400 uppercase tracking-wider">Already in Inventory</p>
                <p className="text-xl font-bold text-green-400">{matchCount}</p>
              </div>
              <div className="bg-card border border-border px-4 py-3 flex-1">
                <p className="text-xs text-accent uppercase tracking-wider">New Items</p>
                <p className="text-xl font-bold text-accent">{newCount}</p>
              </div>
            </div>

            {/* Assign vendor/category to all new items */}
            {newCount > 0 && (
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div>
                  <label className={lbl}>Assign Vendor (all new items)</label>
                  <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={inp}>
                    <option value="">None</option>
                    {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={lbl}>Assign Category (all new items)</label>
                  <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inp}>
                    <option value="">None</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              </div>
            )}

            {/* Items table */}
            <div className="border border-border overflow-x-auto max-h-[400px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-background z-10">
                  <tr className="border-b border-border">
                    <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-muted font-semibold w-8">
                      {newCount > 0 && (
                        <input
                          type="checkbox"
                          checked={results.filter((r) => r.status === "new").every((_, i) => {
                            const realIdx = results.findIndex((r2, j) => r2.status === "new" && results.slice(0, j + 1).filter((x) => x.status === "new").length === i + 1);
                            return selected.has(realIdx);
                          })}
                          onChange={toggleAll}
                          className="accent-accent"
                        />
                      )}
                    </th>
                    <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-muted font-semibold">Status</th>
                    <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-muted font-semibold">Item #</th>
                    <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-muted font-semibold">Description</th>
                    <th className="text-right px-3 py-2 text-[11px] uppercase tracking-wider text-muted font-semibold">Price</th>
                    <th className="text-center px-3 py-2 text-[11px] uppercase tracking-wider text-muted font-semibold">Unit</th>
                    <th className="text-left px-3 py-2 text-[11px] uppercase tracking-wider text-muted font-semibold">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((item, idx) => {
                    const isMatch = item.status === "match";
                    const isSelected = selected.has(idx);
                    return (
                      <tr
                        key={idx}
                        className={`border-b border-border/40 transition-colors ${
                          isMatch ? "opacity-60" : isSelected ? "bg-accent/5" : "hover:bg-background/40"
                        }`}
                      >
                        <td className="px-3 py-2">
                          {isMatch ? (
                            <Check size={14} className="text-green-400" />
                          ) : (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleItem(idx)}
                              className="accent-accent"
                            />
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <span className={`text-xs font-semibold px-1.5 py-0.5 ${
                            isMatch ? "bg-green-500/15 text-green-400" : "bg-accent/15 text-accent"
                          }`}>
                            {isMatch ? "MATCH" : "NEW"}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-muted">{item.item_number || "—"}</td>
                        <td className="px-3 py-2 text-foreground">
                          <div>{item.description}</div>
                          {isMatch && item.matched_description && (
                            <div className="text-[10px] text-green-400/70 mt-0.5">
                              Matched: {item.matched_description}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{item.unit_price > 0 ? money(item.unit_price) : "—"}</td>
                        <td className="px-3 py-2 text-center text-muted">{item.unit}</td>
                        <td className="px-3 py-2 text-xs text-muted max-w-[180px] truncate">{item.notes || ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-between mt-5">
              <p className="text-xs text-muted">
                {selected.size} item{selected.size !== 1 ? "s" : ""} selected to add
              </p>
              <div className="flex gap-3">
                <button onClick={onClose} className="border border-border px-4 py-2.5 text-sm text-muted hover:text-foreground">
                  Cancel
                </button>
                <button
                  onClick={addSelected}
                  disabled={selected.size === 0}
                  className="bg-accent text-background px-5 py-2.5 text-sm font-semibold hover:bg-accent/90 disabled:opacity-50 flex items-center gap-2"
                >
                  <Plus size={14} /> Add {selected.size} Item{selected.size !== 1 ? "s" : ""} to Inventory
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Saving Step */}
        {step === "saving" && (
          <div className="py-16 text-center">
            <Loader2 size={32} className="mx-auto text-accent animate-spin mb-4" />
            <p className="text-sm text-foreground font-medium">Adding items to inventory…</p>
          </div>
        )}

        {/* Done Step */}
        {step === "done" && (
          <div className="py-12 text-center">
            <div className="w-14 h-14 bg-green-500/15 rounded-full flex items-center justify-center mx-auto mb-4">
              <Check size={28} className="text-green-400" />
            </div>
            <p className="text-lg font-semibold text-foreground">
              {addedCount} Item{addedCount !== 1 ? "s" : ""} Added
            </p>
            <p className="text-sm text-muted mt-2">
              New items have been added to your inventory catalog with quantity set to 0.
              Update stock levels through the receive flow.
            </p>
            <button
              onClick={onClose}
              className="mt-6 bg-accent text-background px-6 py-2.5 text-sm font-semibold hover:bg-accent/90"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Categories Tab ───────────────────────────────────────────────────────────

function CategoriesTab({
  categories, onReload,
}: {
  categories: InventoryCategory[];
  onReload: () => void;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [editCat, setEditCat] = useState<InventoryCategory | null>(null);

  return (
    <>
      <div className="flex items-center justify-between mb-5">
        <p className="text-sm text-muted">{categories.length} categories</p>
        <button onClick={() => setShowAdd(true)} className="flex items-center gap-1.5 bg-accent text-background px-4 py-2.5 text-sm font-medium hover:bg-accent/90">
          <Plus size={14} /> Add Category
        </button>
      </div>

      <div className="space-y-3">
        {categories.map((cat) => (
          <div key={cat.id} className="bg-card border border-border p-4 flex items-start gap-4">
            <div className="w-4 h-4 rounded-sm shrink-0 mt-1" style={{ background: cat.color }} />
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-semibold text-foreground">{cat.name}</h3>
              {cat.description && <p className="text-xs text-muted mt-0.5">{cat.description}</p>}
              {cat.subcategories.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {cat.subcategories.map((sub) => (
                    <span key={sub} className="text-xs px-2 py-0.5 bg-muted/15 text-muted">{sub}</span>
                  ))}
                </div>
              )}
            </div>
            <button onClick={() => setEditCat(cat)} className="p-1.5 text-muted hover:text-foreground hover:bg-background rounded shrink-0">
              <Pencil size={14} />
            </button>
          </div>
        ))}
      </div>

      {showAdd && <CategoryModal onClose={() => setShowAdd(false)} onSaved={onReload} />}
      {editCat && <CategoryModal category={editCat} onClose={() => setEditCat(null)} onSaved={onReload} />}
    </>
  );
}

// ── Category Modal ───────────────────────────────────────────────────────────

const COLORS = ["#f59e0b", "#22c55e", "#3b82f6", "#6366f1", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#6b7280"];

function CategoryModal({
  category, onClose, onSaved,
}: {
  category?: InventoryCategory;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [desc, setDesc] = useState(category?.description ?? "");
  const [color, setColor] = useState(category?.color ?? "#6b7280");
  const [subs, setSubs] = useState<string[]>(category?.subcategories ?? []);
  const [newSub, setNewSub] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function addSub() {
    if (newSub.trim() && !subs.includes(newSub.trim())) {
      setSubs([...subs, newSub.trim()]);
      setNewSub("");
    }
  }

  // Autosave applies to edit mode only. Create mode still requires clicking
  // Create so the record isn't inserted while the user is still typing.
  const initialMount = React.useRef(true);
  useEffect(() => {
    if (initialMount.current) { initialMount.current = false; return; }
    if (!category) return;
    setDirty(true);
    setSaved(false);
    setRev((r) => r + 1);
  }, [name, desc, color, subs, category]);

  async function save() {
    if (!name.trim()) return;
    setSaving(true);
    const payload = {
      name: name.trim(),
      description: desc.trim() || null,
      color,
      subcategories: subs,
    };
    if (category) {
      await axiom.from("inventory_categories").update(payload).eq("id", category.id);
      setDirty(false);
      setSaved(true);
      onSaved();
      setSaving(false);
    } else {
      const maxOrder = Math.max(0, ...((await axiom.from("inventory_categories").select("sort_order")).data ?? []).map((c: { sort_order: number }) => c.sort_order));
      await axiom.from("inventory_categories").insert({ ...payload, sort_order: maxOrder + 1 });
      onSaved();
      onClose();
    }
  }

  useAutosave(dirty, rev, save);

  async function handleDelete() {
    if (!category) return;
    // Unlink items first
    await axiom.from("inventory_items").update({ category_id: null }).eq("category_id", category.id);
    await axiom.from("inventory_categories").delete().eq("id", category.id);
    onSaved();
    onClose();
  }

  return (
    <Modal title={category ? "Edit Category" : "Add Category"} onClose={onClose}>
      <div className="space-y-4">
        <div>
          <label className={lbl}>Name *</label>
          <input value={name} onChange={(e) => setName(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Description</label>
          <input value={desc} onChange={(e) => setDesc(e.target.value)} className={inp} />
        </div>
        <div>
          <label className={lbl}>Color</label>
          <div className="flex gap-2">
            {COLORS.map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                className="w-7 h-7 rounded-sm transition-transform"
                style={{ background: c, outline: color === c ? "2px solid #fff" : "none", outlineOffset: "1px", transform: color === c ? "scale(1.15)" : "scale(1)" }}
              />
            ))}
          </div>
        </div>
        <div>
          <label className={lbl}>Subcategories / Descriptors</label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {subs.map((s) => (
              <span key={s} className="text-xs px-2 py-1 bg-muted/15 text-foreground flex items-center gap-1">
                {s}
                <button onClick={() => setSubs(subs.filter((x) => x !== s))} className="text-muted hover:text-red-400"><X size={10} /></button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              value={newSub}
              onChange={(e) => setNewSub(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSub(); } }}
              placeholder="Type and press Enter…"
              className={inp}
            />
            <button onClick={addSub} className="bg-accent text-background px-3 text-sm shrink-0 hover:bg-accent/90">Add</button>
          </div>
        </div>
      </div>
      <div className="flex gap-3 mt-6 items-center">
        {category ? (
          <div className="flex-1"><SaveButton dirty={dirty} saved={saved} onClick={save} /></div>
        ) : (
          <button onClick={save} disabled={saving || !name.trim()} className="flex-1 bg-accent text-background px-4 py-2.5 text-sm font-semibold hover:bg-accent/90 disabled:opacity-50">
            {saving ? "Saving…" : "Create"}
          </button>
        )}
        <button onClick={onClose} className="flex-1 border border-border px-4 py-2.5 text-sm text-muted hover:text-foreground">{category ? "Close" : "Cancel"}</button>
      </div>
      {category && (
        <div className="mt-4 pt-4 border-t border-border">
          {!confirmDelete ? (
            <button onClick={() => setConfirmDelete(true)} className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1">
              <Trash2 size={12} /> Delete category
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-400">Items will become uncategorized. Delete?</span>
              <button onClick={handleDelete} className="text-xs bg-red-500 text-white px-2 py-1 hover:bg-red-600">Yes</button>
              <button onClick={() => setConfirmDelete(false)} className="text-xs border border-border px-2 py-1 text-muted hover:text-foreground">No</button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ── Locations Tab ────────────────────────────────────────────────────────────

function LocationsTab({
  locations, settingsId, onReload,
}: {
  locations: string[];
  settingsId: string | null;
  onReload: () => void;
}) {
  const [list, setList] = useState<string[]>(locations);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0);

  useEffect(() => { setList(locations); }, [locations]);

  function update(next: string[]) {
    setList(next);
    setDirty(true);
    setSaved(false);
    setRev((r) => r + 1);
  }

  async function save() {
    if (!settingsId) return;
    await axiom.from("settings").update({ inventory_locations: list }).eq("id", settingsId);
    setDirty(false);
    setSaved(true);
    onReload();
  }

  useAutosave(dirty, rev, save);

  return (
    <div className="max-w-md">
      <div className="flex items-center justify-between mb-5">
        <p className="text-sm text-muted">Storage locations for inventory tracking. Each item can be tracked across these locations.</p>
        <SaveButton dirty={dirty} saved={saved} onClick={save} size="sm" />
      </div>
      <div className="space-y-2 mb-4">
        {list.map((loc, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              value={loc}
              onChange={(e) => {
                const next = [...list];
                next[i] = e.target.value;
                update(next);
              }}
              className="flex-1 bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
              placeholder="e.g. Shop, Warehouse, Trailer…"
            />
            <button
              onClick={() => update(list.filter((_, idx) => idx !== i))}
              className="text-muted hover:text-red-500"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <button onClick={() => update([...list, ""])} className="text-accent text-sm flex items-center gap-1">
        <Plus size={14} /> Add Location
      </button>
    </div>
  );
}

// ── Addresses Tab ────────────────────────────────────────────────────────────

function AddressesTab({
  addresses, settingsId, onReload,
}: {
  addresses: { label: string; address: string }[];
  settingsId: string | null;
  onReload: () => void;
}) {
  const [list, setList] = useState<{ label: string; address: string }[]>(addresses);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0);

  useEffect(() => { setList(addresses); }, [addresses]);

  function update(next: { label: string; address: string }[]) {
    setList(next);
    setDirty(true);
    setSaved(false);
    setRev((r) => r + 1);
  }

  async function save() {
    if (!settingsId) return;
    await axiom.from("settings").update({ delivery_addresses: list }).eq("id", settingsId);
    setDirty(false);
    setSaved(true);
    onReload();
  }

  useAutosave(dirty, rev, save);

  return (
    <div className="max-w-2xl">
      <div className="flex items-center justify-between mb-5">
        <p className="text-sm text-muted">Saved delivery addresses for purchase orders. These show up as a dropdown on the PO ship-to field.</p>
        <SaveButton dirty={dirty} saved={saved} onClick={save} size="sm" />
      </div>
      <div className="space-y-3 mb-4">
        {list.map((addr, i) => (
          <div key={i} className="bg-card border border-border p-3 space-y-2">
            <div className="flex items-center gap-2">
              <input
                value={addr.label}
                onChange={(e) => {
                  const next = [...list];
                  next[i] = { ...next[i], label: e.target.value };
                  update(next);
                }}
                className="flex-1 bg-background border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
                placeholder="Label — e.g. RELIC Shop, Garrett's Garage, Main Warehouse"
              />
              <button
                onClick={() => update(list.filter((_, idx) => idx !== i))}
                className="text-muted hover:text-red-500"
              >
                <Trash2 size={14} />
              </button>
            </div>
            <AddressAutocomplete
              value={addr.address}
              onChange={(v) => {
                const next = [...list];
                next[i] = { ...next[i], address: v };
                update(next);
              }}
              onSelect={(r) => {
                const next = [...list];
                next[i] = { ...next[i], address: r.formatted };
                update(next);
              }}
              className="w-full bg-background border border-border px-3 py-2 text-foreground text-sm focus:outline-none focus:border-accent"
            />
          </div>
        ))}
      </div>
      <button
        onClick={() => update([...list, { label: "", address: "" }])}
        className="text-accent text-sm flex items-center gap-1"
      >
        <Plus size={14} /> Add Address
      </button>
    </div>
  );
}

// ── Transactions Tab ─────────────────────────────────────────────────────────

function TransactionsTab({
  transactions, items, projects, categories, onReload,
}: {
  transactions: InventoryTransaction[];
  items: InventoryItem[];
  projects: SimpleProject[];
  categories: InventoryCategory[];
  onReload: () => void;
}) {
  const [typeFilter, setTypeFilter] = useState<"all" | "in" | "out" | "adjustment">("all");
  const [projectFilter, setProjectFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");

  const filtered = transactions.filter((txn) => {
    const matchType = typeFilter === "all" || txn.type === typeFilter;
    const matchProject = !projectFilter || txn.custom_work_id === projectFilter;
    const matchItem = !itemFilter || txn.inventory_item_id === itemFilter;
    return matchType && matchProject && matchItem;
  });

  return (
    <>
      {/* Filters */}
      <div className="flex flex-wrap gap-3 mb-5">
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)} className="bg-card border border-border px-4 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent">
          <option value="all">All Types</option>
          <option value="in">Received (In)</option>
          <option value="out">Used (Out)</option>
          <option value="adjustment">Adjustments</option>
        </select>
        <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} className="bg-card border border-border px-4 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent">
          <option value="">All Projects</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}
        </select>
        <select value={itemFilter} onChange={(e) => setItemFilter(e.target.value)} className="bg-card border border-border px-4 py-2.5 text-sm text-foreground focus:outline-none focus:border-accent">
          <option value="">All Items</option>
          {items.map((it) => <option key={it.id} value={it.id}>{it.description}</option>)}
        </select>
      </div>

      {/* Transaction table */}
      <div className="bg-card border border-border">
        {/* Header */}
        <div className="grid grid-cols-12 gap-2 px-4 py-2.5 border-b border-border text-xs text-muted uppercase tracking-wider font-semibold">
          <div className="col-span-2">Date</div>
          <div className="col-span-3">Item</div>
          <div className="col-span-1">Type</div>
          <div className="col-span-1 text-right">Qty</div>
          <div className="col-span-2">Project</div>
          <div className="col-span-2">Notes</div>
          <div className="col-span-1">By</div>
        </div>
        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted">No transactions found.</div>
        ) : (
          filtered.map((txn) => {
            const item = items.find((it) => it.id === txn.inventory_item_id);
            const project = projects.find((p) => p.id === txn.custom_work_id);
            return (
              <div key={txn.id} className="grid grid-cols-12 gap-2 px-4 py-2.5 border-b border-border last:border-b-0 items-center text-sm hover:bg-background/50 transition-colors">
                <div className="col-span-2 text-muted text-xs">
                  {new Date(txn.date + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                </div>
                <div className="col-span-3 text-foreground truncate">{item?.description ?? "—"}</div>
                <div className="col-span-1">
                  <span className={`text-xs font-semibold px-1.5 py-0.5 ${
                    txn.type === "in" ? "bg-green-500/15 text-green-400" :
                    txn.type === "out" ? "bg-red-500/15 text-red-400" :
                    "bg-yellow-500/15 text-yellow-400"
                  }`}>
                    {txn.type === "in" ? "IN" : txn.type === "out" ? "OUT" : "ADJ"}
                  </span>
                </div>
                <div className="col-span-1 text-right font-mono text-foreground">{txn.quantity}</div>
                <div className="col-span-2 text-muted truncate text-xs">{project?.project_name ?? "—"}</div>
                <div className="col-span-2 text-muted truncate text-xs">{txn.notes ?? ""}</div>
                <div className="col-span-1 text-muted truncate text-xs">{txn.created_by?.split("@")[0] ?? ""}</div>
              </div>
            );
          })
        )}
      </div>

      <p className="text-xs text-muted mt-3">{filtered.length} transaction{filtered.length !== 1 ? "s" : ""}</p>
    </>
  );
}

// ── Shared Modal Shell ───────────────────────────────────────────────────────

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="bg-background border border-border w-full max-w-lg mx-4 p-6 shadow-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
