"use client";

import { useCallback, useEffect, useState } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { logActivity } from "@/lib/activity";
import { useAuth } from "@/components/axiom/AuthProvider";
import { useAutosave } from "@/components/axiom/useAutosave";
import { Vendor, CatalogItem } from "@/types/axiom";
import Button from "@/components/ui/Button";
import SaveButton from "@/components/ui/SaveButton";
import { cn } from "@/lib/utils";
import { Plus, Search, Trash2, X } from "lucide-react";

export default function VendorsManager() {
  const { userEmail } = useAuth();
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [selected, setSelected] = useState<Vendor | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  const loadVendors = useCallback(async () => {
    const { data } = await axiom.from("vendors").select("*").order("name");
    if (data) setVendors(data);
  }, []);

  useEffect(() => { loadVendors(); }, [loadVendors]);

  useEffect(() => {
    if (!selected) { setCatalog([]); return; }
    axiom.from("vendor_catalog").select("*").eq("vendor_id", selected.id).order("description").then(({ data }) => {
      if (data) setCatalog(data);
    });
  }, [selected]);

  const filtered = vendors.filter((v) =>
    !search || v.name.toLowerCase().includes(search.toLowerCase())
  );

  async function createVendor(form: Record<string, string>) {
    const { data } = await axiom.from("vendors").insert({
      name: form.name,
      contact_name: form.contact_name || null,
      email: form.email || null,
      phone: form.phone || null,
      address: form.address || null,
      website: form.website || null,
    }).select().single();
    if (data) {
      await logActivity({ action: "created", entity: "purchase_order", label: `Added vendor: ${data.name}`, user_name: userEmail });
      loadVendors();
      setShowCreate(false);
      setSelected(data);
    }
  }

  async function deleteVendor(id: string) {
    await axiom.from("vendors").delete().eq("id", id);
    setSelected(null);
    loadVendors();
  }

  async function addCatalogItem(vendorId: string) {
    const { data } = await axiom.from("vendor_catalog").insert({
      vendor_id: vendorId,
      description: "New Item",
      unit_price: 0,
      unit: "ea",
    }).select().single();
    if (data) {
      setCatalog((prev) => [...prev, data]);
    }
  }

  const [catalogDirty, setCatalogDirty] = useState(false);
  const [catalogSaved, setCatalogSaved] = useState(false);
  const [catalogRev, setCatalogRev] = useState(0);

  function updateCatalogItem(id: string, field: string, value: string | number | boolean) {
    setCatalog((prev) => prev.map((c) => c.id === id ? { ...c, [field]: value } : c));
    setCatalogDirty(true);
    setCatalogSaved(false);
    setCatalogRev((r) => r + 1);
  }

  async function saveCatalog() {
    await Promise.all(catalog.map((item) =>
      axiom.from("vendor_catalog").update({
        item_number: item.item_number,
        description: item.description,
        unit_price: item.unit_price,
        unit: item.unit,
        category: item.category,
      }).eq("id", item.id)
    ));
    setCatalogDirty(false);
    setCatalogSaved(true);
  }

  useAutosave(catalogDirty, catalogRev, saveCatalog);

  async function deleteCatalogItem(id: string) {
    await axiom.from("vendor_catalog").delete().eq("id", id);
    setCatalog((prev) => prev.filter((c) => c.id !== id));
  }

  const [vendorDirty, setVendorDirty] = useState(false);
  const [vendorSaved, setVendorSaved] = useState(false);
  const [vendorRev, setVendorRev] = useState(0);

  function updateVendorField(field: string, value: string) {
    setSelected((prev) => prev ? { ...prev, [field]: value } : prev);
    setVendorDirty(true);
    setVendorSaved(false);
    setVendorRev((r) => r + 1);
  }

  async function saveVendor() {
    if (!selected) return;
    await axiom.from("vendors").update({
      name: selected.name,
      contact_name: selected.contact_name,
      email: selected.email,
      phone: selected.phone,
      address: selected.address,
      website: selected.website,
      notes: selected.notes,
    }).eq("id", selected.id);
    setVendorDirty(false);
    setVendorSaved(true);
    loadVendors();
  }

  useAutosave(vendorDirty, vendorRev, saveVendor);

  return (
    <div className="flex gap-6 h-[calc(100vh-14rem)]">
      {/* Vendor list */}
      <div className="w-72 flex-shrink-0 flex flex-col">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-heading font-bold">Vendors</h2>
          <button onClick={() => setShowCreate(true)} className="text-accent"><Plus size={20} /></button>
        </div>
        <div className="relative mb-3">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search..." className="w-full bg-card border border-border pl-9 pr-4 py-2 text-sm text-foreground focus:outline-none focus:border-accent" />
        </div>
        <div className="flex-1 overflow-y-auto space-y-1">
          {filtered.map((v) => (
            <button
              key={v.id}
              onClick={() => setSelected(v)}
              className={cn("w-full text-left px-3 py-2.5 rounded text-sm transition-colors", selected?.id === v.id ? "bg-accent/15 text-accent" : "hover:bg-card text-foreground")}
            >
              <p className="font-medium">{v.name}</p>
              <p className="text-xs text-muted">{v.contact_name || v.email || "No contact"}</p>
            </button>
          ))}
          {filtered.length === 0 && <p className="text-muted text-sm text-center py-4">No vendors yet</p>}
        </div>
      </div>

      {/* Vendor detail */}
      <div className="flex-1 overflow-y-auto">
        {selected ? (
          <div className="space-y-6">
            <div className="flex items-start justify-between">
              <div className="flex-1 mr-4">
                <input
                  value={selected.name}
                  onChange={(e) => updateVendorField("name", e.target.value)}
                  className="text-xl font-heading font-bold bg-transparent border-none focus:outline-none focus:bg-card px-0 py-0 w-full"
                />
                <p className="text-muted text-sm">{selected.status}</p>
              </div>
              <div className="flex items-center gap-2">
                <SaveButton dirty={vendorDirty} saved={vendorSaved} onClick={saveVendor} size="sm" />
                <button onClick={() => deleteVendor(selected.id)} className="text-muted hover:text-red-500"><Trash2 size={16} /></button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 bg-card border border-border p-4">
              <div>
                <span className="text-xs text-muted block mb-1">Contact</span>
                <input value={selected.contact_name || ""} onChange={(e) => updateVendorField("contact_name", e.target.value)} placeholder="—" className="w-full bg-background/50 border border-border/50 px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent rounded-sm" />
              </div>
              <div>
                <span className="text-xs text-muted block mb-1">Email</span>
                <input type="email" value={selected.email || ""} onChange={(e) => updateVendorField("email", e.target.value)} placeholder="—" className="w-full bg-background/50 border border-border/50 px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent rounded-sm" />
              </div>
              <div>
                <span className="text-xs text-muted block mb-1">Phone</span>
                <input value={selected.phone || ""} onChange={(e) => updateVendorField("phone", e.target.value)} placeholder="—" className="w-full bg-background/50 border border-border/50 px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent rounded-sm" />
              </div>
              <div>
                <span className="text-xs text-muted block mb-1">Website</span>
                <input value={selected.website || ""} onChange={(e) => updateVendorField("website", e.target.value)} placeholder="—" className="w-full bg-background/50 border border-border/50 px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent rounded-sm" />
              </div>
              <div className="col-span-2">
                <span className="text-xs text-muted block mb-1">Address</span>
                <input value={selected.address || ""} onChange={(e) => updateVendorField("address", e.target.value)} placeholder="—" className="w-full bg-background/50 border border-border/50 px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent rounded-sm" />
              </div>
            </div>

            <div>
              <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Notes</label>
              <textarea
                value={selected.notes || ""}
                onChange={(e) => updateVendorField("notes", e.target.value)}
                className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent min-h-[60px] resize-y"
                placeholder="Notes about this vendor..."
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm uppercase tracking-wider text-muted">Material Catalog ({catalog.length} items)</h3>
                <div className="flex items-center gap-3">
                  <SaveButton dirty={catalogDirty} saved={catalogSaved} onClick={saveCatalog} size="sm" />
                  <button onClick={() => addCatalogItem(selected.id)} className="text-accent text-xs flex items-center gap-1"><Plus size={12} /> Add Item</button>
                </div>
              </div>

              {catalog.length === 0 ? (
                <p className="text-muted text-sm bg-card border border-border p-4">No catalog items yet. Click &quot;Add Item&quot; to start building the catalog.</p>
              ) : (
                <div className="bg-card border border-border">
                  <div className="grid grid-cols-[100px_1fr_100px_80px_100px_28px] gap-2 px-3 py-2 text-xs uppercase tracking-wider text-muted border-b border-border">
                    <span>Item #</span>
                    <span>Description</span>
                    <span className="text-right">Price</span>
                    <span>Unit</span>
                    <span>Category</span>
                    <span></span>
                  </div>
                  {catalog.map((item) => (
                    <div key={item.id} className="grid grid-cols-[100px_1fr_100px_80px_100px_28px] gap-2 px-3 py-1.5 border-b border-border/30 items-center">
                      <input
                        value={item.item_number || ""}
                        onChange={(e) => updateCatalogItem(item.id, "item_number", e.target.value)}
                        className="bg-background/50 border border-border/50 text-xs font-mono text-foreground focus:outline-none focus:border-accent px-2 py-1.5 rounded-sm"
                        placeholder="—"
                      />
                      <input
                        value={item.description}
                        onChange={(e) => updateCatalogItem(item.id, "description", e.target.value)}
                        className="bg-background/50 border border-border/50 text-xs text-foreground focus:outline-none focus:border-accent px-2 py-1.5 rounded-sm"
                      />
                      <input
                        type="number"
                        value={item.unit_price || ""}
                        onChange={(e) => updateCatalogItem(item.id, "unit_price", Number(e.target.value))}
                        className="bg-background/50 border border-border/50 text-xs font-mono text-foreground focus:outline-none focus:border-accent px-2 py-1.5 rounded-sm text-right"
                      />
                      <input
                        value={item.unit}
                        onChange={(e) => updateCatalogItem(item.id, "unit", e.target.value)}
                        className="bg-background/50 border border-border/50 text-xs text-foreground focus:outline-none focus:border-accent px-2 py-1.5 rounded-sm"
                      />
                      <input
                        value={item.category || ""}
                        onChange={(e) => updateCatalogItem(item.id, "category", e.target.value)}
                        className="bg-background/50 border border-border/50 text-xs text-muted focus:outline-none focus:border-accent px-2 py-1.5 rounded-sm"
                        placeholder="—"
                      />
                      <button onClick={() => deleteCatalogItem(item.id)} className="text-muted hover:text-red-500"><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-muted text-sm">Select a vendor to view details and catalog</div>
        )}
      </div>

      {showCreate && (
        <>
          <div className="fixed inset-0 bg-black/60 z-50" onClick={() => setShowCreate(false)} />
          <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-lg bg-background border border-border p-6 z-50">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-heading font-bold">New Vendor</h2>
              <button onClick={() => setShowCreate(false)} className="text-muted"><X size={20} /></button>
            </div>
            <VendorForm onSubmit={createVendor} onCancel={() => setShowCreate(false)} />
          </div>
        </>
      )}
    </div>
  );
}

function VendorForm({ onSubmit, onCancel }: { onSubmit: (f: Record<string, string>) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ name: "", contact_name: "", email: "", phone: "", address: "", website: "" });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-4">
      <div><label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Vendor Name *</label><input value={form.name} onChange={(e) => set("name", e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" /></div>
      <div className="grid grid-cols-2 gap-4">
        <div><label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Contact Name</label><input value={form.contact_name} onChange={(e) => set("contact_name", e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" /></div>
        <div><label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Email</label><input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" /></div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div><label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Phone</label><input value={form.phone} onChange={(e) => set("phone", e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" /></div>
        <div><label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Website</label><input value={form.website} onChange={(e) => set("website", e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" /></div>
      </div>
      <div><label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Address</label><input value={form.address} onChange={(e) => set("address", e.target.value)} className="w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent" /></div>
      <div className="flex gap-3">
        <Button onClick={() => onSubmit(form)} disabled={!form.name}>Add Vendor</Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
