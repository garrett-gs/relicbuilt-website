"use client";

import { useEffect, useState, useCallback } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { logActivity } from "@/lib/activity";
import { syncInventoryUnitCost } from "@/lib/inventory-price-sync";
import { useAuth } from "@/components/axiom/AuthProvider";
import { useEntity } from "@/components/axiom/EntityProvider";
import StatusChip, { toneFor } from "@/components/axiom/relic/StatusChip";
import { useAutosave } from "@/components/axiom/useAutosave";
import { Invoice, InvoiceLineItem, Payment, Settings } from "@/types/axiom";
import { calcTotal, calcPaid, deriveStatus as calcStatus, lateFee, daysOverdue, amountDueWithLateFee } from "@/lib/invoice-balance";
import Button from "@/components/ui/Button";
import SaveButton from "@/components/ui/SaveButton";
import { cn, formatPhone, formatRelicNumberForClient } from "@/lib/utils";
import { resolveClientEmail } from "@/lib/resolve-email";
import DateField from "@/components/ui/DateField";
import { Plus, X, Trash2, Printer, DollarSign, Send, CheckCircle, Eye, Search, ArrowLeft, Copy, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";

interface Customer { id: string; name: string; email?: string; phone?: string; }
import { generateInvoiceHtml } from "@/lib/invoice-html";
import { resolveEntityProfile, venmoLinks, termsFor } from "@/lib/entity-profile";
import { authedFetch } from "@/lib/authed-fetch";
import RelicLink from "@/components/axiom/RelicLink";
import RelicPicker from "@/components/axiom/RelicPicker";
import { BusinessEntity } from "@/types/axiom";

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function fmtDate(d?: string) {
  return d
    ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
    : "";
}

const statusColors = { unpaid: "#ef4444", partial: "#f59e0b", paid: "#22c55e" };
const METHODS = ["Credit Card", "Cash", "Check", "Venmo", "Zelle", "Bank Transfer", "Other"];

function genInvoiceNum() {
  const y = new Date().getFullYear();
  return `INV-${y}-${Math.floor(1000 + Math.random() * 9000)}`;
}

// ── Page ────────────────────────────────────────────────────────────────────────

export default function InvoicesPage() {
  const { userEmail } = useAuth();
  const { entity } = useEntity();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const load = useCallback(async () => {
    const { data } = await axiom.from("invoices").select("*").eq("entity", entity).order("created_at", { ascending: false });
    if (data) setInvoices(data);
  }, [entity]);

  useEffect(() => { load(); }, [load]);

  async function createInvoice(form: {
    client_name: string; client_email: string; client_phone: string;
    description: string; reference_number: string;
    issued_date: string; due_date: string; tax_rate: number;
    custom_work_id: string | null;
  }) {
    const { data } = await axiom.from("invoices").insert({
      entity,
      invoice_number: genInvoiceNum(),
      client_name: form.client_name, client_email: form.client_email,
      client_phone: form.client_phone, description: form.description,
      reference_number: form.reference_number,
      subtotal: 0, delivery_fee: 0, discount: 0,
      tax_rate: form.tax_rate || 8.75,
      issued_date: form.issued_date || new Date().toISOString().split("T")[0],
      due_date: form.due_date, line_items: [],
      custom_work_id: form.custom_work_id,
    }).select().single();
    if (data) {
      await logActivity({ action: "created", entity: "invoice", entity_id: data.id, label: `Created invoice ${data.invoice_number} for ${data.client_name}`, user_name: userEmail });
      setInvoices((p) => [data, ...p]);
      setShowCreate(false);
      setSelected(data);
    }
  }

  async function deleteInvoice(id: string) {
    await axiom.from("invoices").delete().eq("id", id);
    setSelected(null);
    load();
  }

  function handleUpdate(updated: Invoice) {
    setSelected(updated);
    setInvoices((p) => p.map((i) => (i.id === updated.id ? updated : i)));
  }

  const outstanding = invoices.filter((i) => i.status !== "paid").reduce((s, i) => s + calcTotal(i) - calcPaid(i), 0);
  const collected = invoices.reduce((s, i) => s + calcPaid(i), 0);
  const unpaidCount = invoices.filter((i) => i.status !== "paid").length;

  return (
    <div>
      <div className="flex items-start justify-between gap-3 mb-6">
        <div>
          <Link href="/axiom/dashboard" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-accent transition-colors mb-2">
            <ArrowLeft size={12} /> Back to Axiom
          </Link>
          <h1 className="font-blueprint font-bold text-3xl tracking-[0.06em] leading-none text-foreground">INVOICES</h1>
          <p className="text-muted text-sm mt-2">{invoices.length} total</p>
        </div>
        <Button onClick={() => setShowCreate(true)} size="sm"><Plus size={14} className="mr-1" />New Invoice</Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3 mb-6">
        <div className="bg-card border border-border p-4">
          <p className="font-blueprint text-[10px] tracking-[0.15em] text-muted mb-2">OUTSTANDING</p>
          <p className="font-blueprint font-bold text-2xl lg:text-xl text-red-400 leading-none">{money(outstanding)}</p>
        </div>
        <div className="bg-card border border-border p-4">
          <p className="font-blueprint text-[10px] tracking-[0.15em] text-muted mb-2">COLLECTED</p>
          <p className="font-blueprint font-bold text-2xl lg:text-xl text-green-400 leading-none">{money(collected)}</p>
        </div>
        <div className="bg-card border border-border p-4">
          <p className="font-blueprint text-[10px] tracking-[0.15em] text-muted mb-2">UNPAID</p>
          <p className="font-blueprint font-bold text-2xl lg:text-xl text-foreground leading-none">{unpaidCount}</p>
        </div>
      </div>

      {/* Mobile: stacked cards. Cramming a 7-column table into 375px always
          loses — phone list is pure cards; desktop keeps the full table. */}
      <div className="lg:hidden space-y-3">
        {invoices.map((inv) => {
          const total = calcTotal(inv); const paid = calcPaid(inv); const status = calcStatus(inv); const bal = total - paid;
          return (
            <button
              key={inv.id}
              onClick={() => setSelected(inv)}
              className="w-full bg-card border border-border p-4 text-left hover:border-accent/50 transition-colors"
            >
              <div className="flex items-start justify-between gap-3 mb-2">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-xs text-accent">{inv.invoice_number}</p>
                  <p className="font-blueprint font-bold text-base mt-0.5 truncate">{inv.client_name}</p>
                </div>
                <StatusChip tone={toneFor(status).tone} fallback={<span className="text-[10px] px-2 py-0.5 rounded-full shrink-0" style={{ background: statusColors[status] + "20", color: statusColors[status] }}>{status}</span>}>{toneFor(status).label}</StatusChip>
              </div>
              <div className="border-t border-border pt-3 flex items-end justify-between gap-3">
                <div className="text-xs text-muted">
                  {inv.due_date ? <>Due {inv.due_date}</> : inv.issued_date ? <>Issued {inv.issued_date}</> : "—"}
                </div>
                <div className="text-right">
                  <p className="font-mono text-xs text-muted">{money(total)}</p>
                  <p className="font-mono font-bold text-base">{money(bal)}</p>
                </div>
              </div>
            </button>
          );
        })}
        {invoices.length === 0 && <p className="text-center py-8 text-muted text-sm">No invoices yet</p>}
      </div>

      {/* Desktop: table */}
      <div className="hidden lg:block bg-card border border-border overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left font-blueprint text-xs tracking-[0.15em] text-muted border-b border-border">
              <th className="px-4 py-3">INVOICE #</th>
              <th className="px-4 py-3">CLIENT</th>
              <th className="px-4 py-3">ISSUED</th>
              <th className="px-4 py-3">DUE</th>
              <th className="px-4 py-3 text-right">TOTAL</th>
              <th className="px-4 py-3 text-right">BALANCE</th>
              <th className="px-4 py-3">STATUS</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => {
              const total = calcTotal(inv); const paid = calcPaid(inv); const status = calcStatus(inv);
              return (
                <tr key={inv.id} onClick={() => setSelected(inv)} className="border-b border-border/50 cursor-pointer hover:bg-background/50">
                  <td className="px-4 py-3 font-mono">{inv.invoice_number}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>{inv.client_name}</span>
                      {inv.custom_work_id && (
                        <span onClick={(e) => e.stopPropagation()}>
                          <RelicLink customWorkId={inv.custom_work_id} variant="inline" />
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted">{inv.issued_date || "—"}</td>
                  <td className="px-4 py-3 text-muted">{inv.due_date || "—"}</td>
                  <td className="px-4 py-3 text-right font-mono">{money(total)}</td>
                  <td className="px-4 py-3 text-right font-mono">{money(total - paid)}</td>
                  <td className="px-4 py-3">
                    <StatusChip tone={toneFor(status).tone} fallback={<span className="text-xs px-2 py-0.5 rounded-full" style={{ background: statusColors[status] + "20", color: statusColors[status] }}>{status}</span>}>{toneFor(status).label}</StatusChip>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {invoices.length === 0 && <p className="text-center py-8 text-muted text-sm">No invoices yet</p>}
      </div>

      {/* Create modal */}
      {showCreate && (
        <SlideModal title="New Invoice" onClose={() => setShowCreate(false)}>
          <CreateInvoiceForm entity={entity} onSubmit={createInvoice} onCancel={() => setShowCreate(false)} />
        </SlideModal>
      )}

      {/* Detail modal */}
      {selected && !showPreview && (
        <SlideModal title={selected.invoice_number} onClose={() => { setSelected(null); load(); }} wide>
          <InvoiceDetail
            invoice={selected}
            onDelete={() => deleteInvoice(selected.id)}
            onPreview={() => setShowPreview(true)}
            onUpdate={handleUpdate}
            userEmail={userEmail}
          />
        </SlideModal>
      )}

      {/* Full-screen preview */}
      {showPreview && selected && (
        <InvoicePreview
          invoice={selected}
          onClose={() => setShowPreview(false)}
          userEmail={userEmail}
        />
      )}
    </div>
  );
}

// ── Slide modal shell ──────────────────────────────────────────────────────────

function SlideModal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className={cn("fixed top-4 bottom-4 right-4 z-50 bg-background border border-border overflow-y-auto", wide ? "left-4 md:left-[10%]" : "left-4 md:left-[30%]")}>
        <div className="sticky top-0 bg-background border-b border-border px-6 py-4 flex items-center justify-between z-10">
          <h2 className="text-lg font-heading font-bold">{title}</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={20} /></button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </>
  );
}

// ── Customer search dropdown ───────────────────────────────────────────────────

function CustomerSearch({ onSelect }: { onSelect: (c: Customer) => void }) {
  const { entity } = useEntity();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Customer[]>([]);
  const [open, setOpen] = useState(false);
  const [selectedName, setSelectedName] = useState("");
  const ref = useRef<HTMLDivElement>(null);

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
    const { data } = await axiom.from("customers").select("*").eq("entity", entity).ilike("name", `%${q}%`).limit(8);
    if (data) { setResults(data); setOpen(true); }
  }

  function pick(c: Customer) {
    setSelectedName(c.name);
    setQuery("");
    setOpen(false);
    onSelect(c);
  }

  function clear() {
    setSelectedName("");
    onSelect({} as Customer);
  }

  return (
    <div ref={ref} className="relative">
      <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">Customer</label>
      <div className="flex items-center gap-2">
        {selectedName ? (
          <span className="flex items-center gap-1 bg-accent/10 text-accent text-sm px-3 py-2 border border-accent/30 flex-1 truncate">
            {selectedName}
            <button onClick={clear} className="ml-1 hover:text-foreground"><X size={12} /></button>
          </span>
        ) : (
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
            <input
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Search customers…"
              className="w-full bg-card border border-border pl-9 pr-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent"
            />
          </div>
        )}
      </div>
      {open && results.length > 0 && (
        <div className="absolute z-20 top-full left-0 right-0 bg-card border border-border shadow-lg mt-0.5 max-h-48 overflow-y-auto">
          {results.map((c) => (
            <button key={c.id} onMouseDown={() => pick(c)} className="w-full text-left px-4 py-2.5 text-sm hover:bg-background flex items-center justify-between">
              <span>{c.name}</span>
              <span className="text-xs text-muted">{c.email || c.phone || ""}</span>
            </button>
          ))}
        </div>
      )}
      {open && results.length === 0 && query && (
        <div className="absolute z-20 top-full left-0 right-0 bg-card border border-border mt-0.5 px-4 py-3 text-sm text-muted">
          No customers found — <a href="/axiom/customers" className="text-accent underline">add one first</a>
        </div>
      )}
    </div>
  );
}

// ── Create form ────────────────────────────────────────────────────────────────

function CreateInvoiceForm({ entity, onSubmit, onCancel }: {
  entity: BusinessEntity;
  onSubmit: (f: { client_name: string; client_email: string; client_phone: string; description: string; reference_number: string; issued_date: string; due_date: string; tax_rate: number; custom_work_id: string | null }) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({ client_name: "", client_email: "", client_phone: "", description: "", reference_number: "", tax_rate: "8.75", issued_date: new Date().toISOString().split("T")[0], due_date: "" });
  const [customWorkId, setCustomWorkId] = useState<string | null>(null);
  const [customWorkPicked, setCustomWorkPicked] = useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const inp = "w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent";
  const lbl = "text-xs uppercase tracking-wider text-muted block mb-1.5";

  function handleCustomerSelect(c: Customer) {
    if (!c.id) {
      setForm((f) => ({ ...f, client_name: "", client_email: "", client_phone: "" }));
    } else {
      setForm((f) => ({ ...f, client_name: c.name, client_email: c.email || "", client_phone: formatPhone(c.phone || "") }));
    }
  }

  return (
    <div className="space-y-4">
      <CustomerSearch onSelect={handleCustomerSelect} />
      <div className="grid grid-cols-2 gap-4">
        <div><label className={lbl}>Client Name *</label><input value={form.client_name} onChange={(e) => set("client_name", e.target.value)} className={inp} /></div>
        <div><label className={lbl}>Client Email</label><input type="email" value={form.client_email} onChange={(e) => set("client_email", e.target.value)} className={inp} /></div>
        <div><label className={lbl}>Client Phone</label><input type="tel" value={form.client_phone} onChange={(e) => set("client_phone", formatPhone(e.target.value))} placeholder="(###) ###-####" className={inp} /></div>
        <div><label className={lbl}>P.O. / Reference #</label><input value={form.reference_number} onChange={(e) => set("reference_number", e.target.value)} className={inp} /></div>
      </div>
      <div><label className={lbl}>Project / Description</label><input value={form.description} onChange={(e) => set("description", e.target.value)} className={inp} /></div>
      <div className="grid grid-cols-3 gap-4">
        <div><label className={lbl}>Issued Date</label><DateField value={form.issued_date} onChange={(v) => set("issued_date", v)} inputClassName={`${inp} hover:border-accent transition-colors text-left`} /></div>
        <div><label className={lbl}>Due Date</label><DateField value={form.due_date} onChange={(v) => set("due_date", v)} inputClassName={`${inp} hover:border-accent transition-colors text-left`} /></div>
        <div><label className={lbl}>Tax Rate %</label><input type="number" value={form.tax_rate} onChange={(e) => set("tax_rate", e.target.value)} className={inp} /></div>
      </div>
      <RelicPicker
        entity={entity}
        value={customWorkPicked ? customWorkId : null}
        onChange={(id) => { setCustomWorkId(id); setCustomWorkPicked(true); }}
        allowNone
        noneLabel="No Relic — standalone invoice"
        label="Attach to Relic"
      />
      <p className="text-xs text-muted">Line items are added after creating the invoice.</p>
      <div className="flex gap-3">
        <Button onClick={() => onSubmit({ ...form, tax_rate: Number(form.tax_rate), custom_work_id: customWorkPicked ? customWorkId : null })} disabled={!form.client_name}>Create Invoice</Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Invoice detail (edit panel) ────────────────────────────────────────────────

function InvoiceDetail({ invoice: init, onDelete, onPreview, onUpdate, userEmail }: {
  invoice: Invoice; onDelete: () => void; onPreview: () => void; onUpdate: (inv: Invoice) => void; userEmail: string;
}) {
  const [inv, setInv] = useState<Invoice>(init);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [showPayment, setShowPayment] = useState(false);
  // Send-invoice email: biz settings power the branded HTML; the inline form
  // lets Garrett confirm/fix the recipient before it goes out.
  const [bizSettings, setBizSettings] = useState<Partial<Settings> | null>(null);
  const [showSend, setShowSend] = useState(false);
  const [sendTo, setSendTo] = useState(init.client_email || "");
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<"success" | "error" | null>(null);
  const [copiedPay, setCopiedPay] = useState(false);
  // Which method the Record Payment form opens on — the Venmo shortcut presets it.
  const [paymentPreset, setPaymentPreset] = useState("Credit Card");

  // Client Pay page link — same base the emailed invoice uses, so what you copy
  // here is the exact page the client gets.
  const payBase = (process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== "undefined" ? window.location.origin : "https://relicbuilt.com")).replace(/\/+$/, "");
  const payUrl = `${payBase}/pay/${init.id}`;

  useEffect(() => {
    axiom.from("settings").select("categories").limit(1).single().then(({ data }) => {
      if (data?.categories) setCategories(data.categories || []);
    });
    axiom.from("settings").select("biz_name,biz_email,biz_phone,biz_address,biz_city,biz_state,biz_zip,terms_text,venmo_handle,relic_profile,logo_url,branding").limit(1).single()
      .then(({ data }) => setBizSettings(data || {}));
  }, []);

  async function copyPayLink() {
    try { await navigator.clipboard.writeText(payUrl); } catch { /* clipboard blocked */ }
    setCopiedPay(true);
    setTimeout(() => setCopiedPay(false), 2000);
  }

  // Entity's Venmo handle, for prefilling the note when recording a Venmo payment.
  const venmoHandle = (() => {
    try { return venmoLinks(resolveEntityProfile(inv.entity, bizSettings || {}).venmoHandle)?.username; }
    catch { return undefined; }
  })();

  async function handleSend() {
    if (!sendTo || !bizSettings) return;
    setSending(true); setSendResult(null);
    try {
      // Persist any pending edits first so the emailed doc + pay link match
      // what's on screen and what's in the DB.
      if (dirty) await save();
      // Read settings LIVE so the latest Terms are used, not a stale snapshot
      // loaded when the page first mounted.
      const { data: fresh } = await axiom.from("settings")
        .select("biz_name,biz_email,biz_phone,biz_address,biz_city,biz_state,biz_zip,terms_text,venmo_handle,relic_profile,logo_url,branding").limit(1).single();
      const s = fresh || bizSettings;
      const profile = resolveEntityProfile(inv.entity, s);
      // When this invoice is tied to a Relic, print the Relic's number on
      // the client-facing invoice so every document for the build shares
      // one identifier. No INV- prefix on the client side — Garrett adds
      // that only for his own internal navigation. The display form is the
      // normalized digits-only shape (2026122101), dashes reserved for
      // revision suffixes.
      const relicRaw = inv.custom_work_id
        ? (await axiom.from("custom_work").select("relic_number").eq("id", inv.custom_work_id).single()).data?.relic_number || null
        : null;
      const relicNumber = relicRaw ? formatRelicNumberForClient(relicRaw) : null;
      const html = generateInvoiceHtml(inv, termsFor(inv.entity, s), true, profile, relicNumber);
      const subjectNum = relicNumber || inv.invoice_number;
      const res = await authedFetch("/api/send-po", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: sendTo, subject: `Invoice ${subjectNum} from ${profile.name}`, html, from_name: profile.fromName }),
      });
      setSendResult(res.ok ? "success" : "error");
      if (res.ok) {
        setShowSend(false);
        // Count prior sends BEFORE logging this one so we can label it as a
        // resend in the project note body. Garrett wants the project's notes
        // panel to carry the whole send history alongside manual notes — not
        // just the global activity log — so he can read it on the project
        // page without hopping to Activity.
        const { count: priorSends } = await axiom
          .from("activity_log")
          .select("*", { count: "exact", head: true })
          .eq("entity", "invoice")
          .eq("entity_id", inv.id)
          .eq("action", "sent");
        await logActivity({ action: "sent", entity: "invoice", entity_id: inv.id, label: `Emailed ${inv.invoice_number} to ${sendTo}`, user_name: userEmail });
        if (inv.custom_work_id) {
          const verb = (priorSends ?? 0) >= 1 ? "Resent" : "Sent";
          await axiom.from("notes").insert({
            entity: inv.entity,
            body: `${verb} invoice ${inv.invoice_number} to ${sendTo}`,
            custom_work_id: inv.custom_work_id,
            created_by: userEmail || null,
          });
        }
      }
    } catch { setSendResult("error"); }
    setSending(false);
  }

  function mark(updates: Partial<Invoice>) { setInv((i) => ({ ...i, ...updates })); setDirty(true); setSaved(false); }
  function addLine() { mark({ line_items: [...(inv.line_items || []), { category: "", description: "", quantity: 1, unit_price: 0 }] }); }
  function updateLine(idx: number, field: keyof InvoiceLineItem, value: string | number) {
    const items = [...(inv.line_items || [])];
    items[idx] = { ...items[idx], [field]: value };
    mark({ line_items: items });
  }
  function removeLine(idx: number) { mark({ line_items: (inv.line_items || []).filter((_, i) => i !== idx) }); }

  const lineItems = inv.line_items || [];
  const subtotal = lineItems.reduce((s, li) => s + (li.quantity || 0) * (li.unit_price || 0), 0);
  const taxable = subtotal - (inv.discount || 0);
  const taxAmt = taxable * ((inv.tax_rate || 0) / 100);
  const total = taxable + taxAmt;
  const paid = calcPaid(inv);
  const balance = total - paid;

  async function save() {
    // Optimistic concurrency: only write if nobody else has updated this
    // invoice since we loaded it. Without this, a tab that was open before a
    // server-side update (SQL fix, another device, the master-proposal flow)
    // can autosave its stale local snapshot and silently revert the change.
    const expectedUpdatedAt = inv.updated_at;
    const updated: Invoice = { ...inv, subtotal, updated_at: new Date().toISOString() };
    const { data: rows, error } = await axiom
      .from("invoices")
      .update(updated)
      .eq("id", inv.id)
      .eq("updated_at", expectedUpdatedAt)
      .select("id");
    if (error) { console.error("[invoice save] error:", error); return; }
    if (!rows || rows.length === 0) {
      const { data: fresh } = await axiom.from("invoices").select("*").eq("id", inv.id).single();
      if (fresh) {
        setInv(fresh as Invoice); setDirty(false); setSaved(false);
        onUpdate(fresh as Invoice);
        if (typeof window !== "undefined") {
          window.alert("This invoice was changed elsewhere since you opened it. We reloaded the latest version — please reapply your edit if needed.");
        }
      }
      return;
    }
    // Newest price wins: sync any changed material prices to inventory.
    await syncInventoryUnitCost(inv.line_items || []);
    setInv(updated); setDirty(false); setSaved(true); onUpdate(updated);
  }

  // Autosave ~900ms after the last edit; `inv` is a fresh object per change.
  useAutosave(dirty, inv, save);

  async function addPayment(payment: Payment) {
    const payments = [...(inv.payments || []), payment];
    const newStatus: Invoice["status"] = calcStatus({ ...inv, payments });
    const updated: Invoice = { ...inv, payments, status: newStatus, updated_at: new Date().toISOString() };
    await axiom.from("invoices").update({ payments, status: newStatus, updated_at: updated.updated_at }).eq("id", inv.id);
    await logActivity({ action: "updated", entity: "invoice", entity_id: inv.id, label: `Recorded ${money(payment.amount)} payment on ${inv.invoice_number}`, user_name: userEmail });
    setInv(updated); setShowPayment(false); onUpdate(updated);
  }

  const inp = "w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent";
  const lbl = "text-xs uppercase tracking-wider text-muted block mb-1.5";

  return (
    <div className="space-y-6">
      {/* Client info */}
      <div className="grid grid-cols-2 gap-4">
        <div><label className={lbl}>Client Name</label><input value={inv.client_name} onChange={(e) => mark({ client_name: e.target.value })} className={inp} /></div>
        <div><label className={lbl}>Email</label><input type="email" value={inv.client_email || ""} onChange={(e) => mark({ client_email: e.target.value })} className={inp} /></div>
        <div><label className={lbl}>Phone</label><input type="tel" value={inv.client_phone || ""} onChange={(e) => mark({ client_phone: formatPhone(e.target.value) })} placeholder="(###) ###-####" className={inp} /></div>
        <div><label className={lbl}>P.O. / Reference #</label><input value={inv.reference_number || ""} onChange={(e) => mark({ reference_number: e.target.value })} className={inp} /></div>
        <div><label className={lbl}>Issued Date</label><DateField value={inv.issued_date || ""} onChange={(v) => mark({ issued_date: v })} inputClassName={`${inp} hover:border-accent transition-colors text-left`} /></div>
        <div><label className={lbl}>Due Date</label><DateField value={inv.due_date || ""} onChange={(v) => mark({ due_date: v })} inputClassName={`${inp} hover:border-accent transition-colors text-left`} /></div>
      </div>
      <div><label className={lbl}>Description / Project Name</label><input value={inv.description || ""} onChange={(e) => mark({ description: e.target.value })} className={inp} /></div>
      {/* Attach-to-Relic: lets a one-off or legacy invoice be retroactively
          tied to the Relic it's for, so it shows up on the Lifecycle spine. */}
      {inv.entity && (
        <RelicPicker
          entity={inv.entity}
          value={inv.custom_work_id || null}
          onChange={(id) => mark({ custom_work_id: id || undefined })}
          allowNone
          noneLabel="No Relic — standalone invoice"
          label="Attached Relic"
        />
      )}
      <div>
        <label className={lbl}>Payment Terms / Notes</label>
        <textarea
          value={inv.notes || ""}
          onChange={(e) => mark({ notes: e.target.value })}
          rows={2}
          placeholder='e.g. "Deposit (50%) — Balance of $X due prior to delivery." or "Paid in Full."'
          className={`${inp} resize-y min-h-[60px]`}
        />
      </div>

      {/* Line items */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Line Items</h3>
          <button onClick={addLine} className="text-accent text-sm flex items-center gap-1"><Plus size={14} /> Add Item</button>
        </div>
        <div className="border border-border overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-muted bg-card border-b border-border">
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2">Description</th>
                <th className="px-3 py-2 text-right w-20">Qty</th>
                <th className="px-3 py-2 text-right w-32">Unit Price</th>
                <th className="px-3 py-2 text-right w-28">Total</th>
                <th className="px-3 py-2 w-8"></th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map((li, i) => (
                <tr key={i} className="border-b border-border/40">
                  <td className="px-2 py-1.5 min-w-[120px]">
                    {categories.length > 0 ? (
                      <select value={li.category} onChange={(e) => updateLine(i, "category", e.target.value)} className="w-full bg-background border border-border px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent">
                        <option value="">—</option>
                        {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    ) : (
                      <input value={li.category} onChange={(e) => updateLine(i, "category", e.target.value)} placeholder="Category" className="w-full bg-background border border-border px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent" />
                    )}
                  </td>
                  <td className="px-2 py-1.5 min-w-[180px]">
                    <input value={li.description} onChange={(e) => updateLine(i, "description", e.target.value)} placeholder="Description" className="w-full bg-background border border-border px-2 py-1.5 text-sm text-foreground focus:outline-none focus:border-accent" />
                  </td>
                  <td className="px-2 py-1.5">
                    <input type="number" value={li.quantity} onChange={(e) => updateLine(i, "quantity", Number(e.target.value))} className="w-full bg-background border border-border px-2 py-1.5 text-sm text-right font-mono text-foreground focus:outline-none focus:border-accent" />
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="relative">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted pointer-events-none">$</span>
                      <input type="number" value={li.unit_price} onChange={(e) => updateLine(i, "unit_price", Number(e.target.value))} className="w-full bg-background border border-border pl-5 pr-2 py-1.5 text-sm text-right font-mono text-foreground focus:outline-none focus:border-accent" />
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono font-bold text-sm">{money((li.quantity || 0) * (li.unit_price || 0))}</td>
                  <td className="px-2 py-1.5"><button onClick={() => removeLine(i)} className="text-muted hover:text-red-500"><X size={14} /></button></td>
                </tr>
              ))}
              {lineItems.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-muted text-sm">No items yet — <button onClick={addLine} className="text-accent hover:underline">add the first line</button></td></tr>
              )}
            </tbody>
          </table>
        </div>
        {lineItems.length > 0 && (
          <button onClick={addLine} className="mt-2 text-accent text-sm flex items-center gap-1"><Plus size={14} /> Add Line Item</button>
        )}
      </div>

      {/* Totals */}
      <div className="flex justify-end">
        <div className="w-72 space-y-1 text-sm">
          <div className="flex justify-between py-1.5"><span className="text-muted">Subtotal</span><span className="font-mono">{money(subtotal)}</span></div>
          <div className="flex justify-between items-center py-1">
            <span className="text-muted">Discount ($)</span>
            <input type="number" value={inv.discount || ""} onChange={(e) => mark({ discount: Number(e.target.value) || 0 })} placeholder="0.00" className="w-28 bg-card border border-border px-2 py-1 text-sm text-right font-mono text-foreground focus:outline-none focus:border-accent" />
          </div>
          <div className="flex justify-between items-center py-1">
            <span className="text-muted">Tax Rate (%)</span>
            <input type="number" value={inv.tax_rate || ""} onChange={(e) => mark({ tax_rate: Number(e.target.value) || 0 })} placeholder="0.00" className="w-28 bg-card border border-border px-2 py-1 text-sm text-right font-mono text-foreground focus:outline-none focus:border-accent" />
          </div>
          <div className="flex justify-between py-1.5"><span className="text-muted">Tax Amount</span><span className="font-mono">{money(taxAmt)}</span></div>
          <div className="border-t border-border pt-2 flex justify-between font-bold text-base"><span>Total</span><span className="font-mono">{money(total)}</span></div>
          {paid > 0 && <>
            <div className="flex justify-between py-1"><span className="text-green-500">Paid</span><span className="font-mono text-green-500">{money(paid)}</span></div>
            <div className="flex justify-between font-bold border-t border-border pt-1"><span>Balance Due</span><span className="font-mono" style={{ color: balance > 0 ? "#ef4444" : "#22c55e" }}>{money(balance)}</span></div>
          </>}
        </div>
      </div>

      {/* Overdue / late-fee calculator */}
      <OverdueCalculator inv={inv} balance={balance} onChange={mark} />


      {/* Payment history */}
      {(inv.payments || []).length > 0 && (
        <div>
          <h3 className="text-xs uppercase tracking-wider text-muted mb-2">Payment History</h3>
          <div className="space-y-1">
            {inv.payments.map((p, i) => (
              <div key={i} className="bg-card border border-border p-2 flex justify-between text-sm">
                <span className="text-muted">{p.method} · {p.date}{p.ref ? ` · Ref: ${p.ref}` : ""}{p.note ? ` — ${p.note}` : ""}</span>
                <span className="font-mono text-green-500">{money(p.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap gap-3 items-center border-t border-border pt-4">
        <SaveButton dirty={dirty} saved={saved} onClick={save} size="sm" />
        <Button onClick={() => { setPaymentPreset("Credit Card"); setShowPayment(true); }} size="sm" variant="outline"><DollarSign size={14} className="mr-1" />Record Payment</Button>
        {venmoHandle && (
          <Button onClick={() => { setPaymentPreset("Venmo"); setShowPayment(true); }} size="sm" variant="outline"><DollarSign size={14} className="mr-1" />Paid via Venmo</Button>
        )}
        <Button variant="outline" size="sm" onClick={onPreview}><Eye size={14} className="mr-1" />Preview / Print</Button>
        <Button variant="outline" size="sm" onClick={copyPayLink}>
          {copiedPay ? <><CheckCircle size={14} className="mr-1" />Copied</> : <><Copy size={14} className="mr-1" />Copy Pay Link</>}
        </Button>
        <Button variant="outline" size="sm" onClick={() => window.open(payUrl, "_blank", "noopener")}><ExternalLink size={14} className="mr-1" />Open Pay Page</Button>

        {/* Send Invoice — emails the branded invoice (with a Pay Online button)
            straight from here. Inline field confirms the recipient first. */}
        {showSend ? (
          <div className="flex items-center gap-2">
            <input
              type="email" value={sendTo} onChange={(e) => setSendTo(e.target.value)}
              placeholder="client@email.com"
              className="bg-card border border-border px-3 py-1.5 text-sm text-foreground w-56 focus:outline-none focus:border-accent"
            />
            <Button size="sm" onClick={handleSend} disabled={!sendTo || sending}>{sending ? "Sending…" : "Send"}</Button>
            <button onClick={() => { setShowSend(false); setSendResult(null); }} className="text-muted hover:text-foreground"><X size={16} /></button>
          </div>
        ) : (
          <Button size="sm" variant="outline" onClick={() => { setShowSend(true); setSendResult(null); setSendTo(inv.client_email || ""); }}>
            <Send size={14} className="mr-1" />Send Invoice
          </Button>
        )}
        {sendResult === "success" && !showSend && <span className="flex items-center gap-1 text-green-500 text-sm"><CheckCircle size={14} /> Sent!</span>}
        {sendResult === "error" && !showSend && <span className="text-red-500 text-sm">Send failed — try again</span>}

        <button onClick={onDelete} className="text-muted hover:text-red-500 ml-auto"><Trash2 size={14} /></button>
      </div>

      {/* Payment modal */}
      {showPayment && (
        <>
          <div className="fixed inset-0 bg-black/60 z-[60]" onClick={() => setShowPayment(false)} />
          <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-background border border-border p-6 z-[60]">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-heading font-bold">Record Payment</h3>
              <button onClick={() => setShowPayment(false)} className="text-muted hover:text-foreground"><X size={18} /></button>
            </div>
            <PaymentForm invoice={inv} total={total} onSubmit={addPayment} onCancel={() => setShowPayment(false)} initialMethod={paymentPreset} initialNote={paymentPreset === "Venmo" && venmoHandle ? `Venmo @${venmoHandle}` : ""} />
          </div>
        </>
      )}
    </div>
  );
}

// ── Payment form ───────────────────────────────────────────────────────────────

function PaymentForm({ invoice, total, onSubmit, onCancel, initialMethod = "Credit Card", initialNote = "" }: { invoice: Invoice; total: number; onSubmit: (p: Payment) => void; onCancel: () => void; initialMethod?: string; initialNote?: string }) {
  const paid = calcPaid(invoice);
  const balance = total - paid;
  const [amount, setAmount] = useState(balance > 0 ? balance.toFixed(2) : "");
  const [method, setMethod] = useState(initialMethod);
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [note, setNote] = useState(initialNote);
  const [ref, setRef] = useState("");
  const inp = "w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent";
  const lbl = "text-xs uppercase tracking-wider text-muted block mb-1.5";
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Balance due: <span className="font-mono text-foreground">{money(balance)}</span></p>
      <div className="grid grid-cols-2 gap-4">
        <div><label className={lbl}>Amount *</label><input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className={inp} /></div>
        <div><label className={lbl}>Method</label>
          <select value={method} onChange={(e) => setMethod(e.target.value)} className={inp}>{METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</select>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div><label className={lbl}>Date</label><DateField value={date} onChange={setDate} inputClassName={`${inp} hover:border-accent transition-colors text-left`} /></div>
        <div><label className={lbl}>Reference #</label><input value={ref} onChange={(e) => setRef(e.target.value)} className={inp} /></div>
      </div>
      <div><label className={lbl}>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} className={inp} /></div>
      <div className="flex gap-3">
        <Button onClick={() => onSubmit({ amount: Number(amount), method, date, note, ref, created_at: new Date().toISOString() })} disabled={!amount}>Record Payment</Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Full-screen preview ────────────────────────────────────────────────────────

function InvoicePreview({ invoice, onClose, userEmail }: { invoice: Invoice; onClose: () => void; userEmail: string }) {
  const [bizSettings, setBizSettings] = useState<Partial<Settings> | null>(null);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [sendTo, setSendTo] = useState(invoice.client_email || "");
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<"success" | "error" | null>(null);

  useEffect(() => {
    axiom.from("settings").select("biz_name,biz_email,biz_phone,biz_address,biz_city,biz_state,biz_zip,terms_text,relic_profile,logo_url,branding").limit(1).single()
      .then(({ data }) => setBizSettings(data || {}));
  }, []);

  // If the invoice doesn't carry its own client_email, walk the linked
  // estimate/project/customer chain so the Send-to field is pre-populated
  // without the user having to type it.
  useEffect(() => {
    if (sendTo) return;
    let cancelled = false;
    resolveClientEmail(axiom, {
      client_email: invoice.client_email,
      estimate_id: (invoice as Invoice & { estimate_id?: string }).estimate_id,
      custom_work_id: invoice.custom_work_id,
    }).then((email) => {
      if (!cancelled && email) setSendTo(email);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice.id]);

  const lineItems = invoice.line_items || [];
  const subtotal = lineItems.length > 0
    ? lineItems.reduce((s, li) => s + (li.quantity || 0) * (li.unit_price || 0), 0)
    : (invoice.subtotal || 0) + (invoice.delivery_fee || 0);
  const discountAmt = invoice.discount || 0;
  const taxable = subtotal - discountAmt;
  const taxAmt = taxable * ((invoice.tax_rate || 0) / 100);
  const total = taxable + taxAmt;
  const paid = calcPaid(invoice);
  const balance = total - paid;
  const amountDue = balance > 0 ? balance : total;

  async function handleSend() {
    if (!sendTo || !bizSettings) return;
    setSending(true); setSendResult(null);
    try {
      // Read settings LIVE so the latest Terms are used, not a stale snapshot.
      const { data: fresh } = await axiom.from("settings")
        .select("biz_name,biz_email,biz_phone,biz_address,biz_city,biz_state,biz_zip,terms_text,venmo_handle,relic_profile,logo_url,branding").limit(1).single();
      const s = fresh || bizSettings;
      const profile = resolveEntityProfile(invoice.entity, s);
      const relicRaw = invoice.custom_work_id
        ? (await axiom.from("custom_work").select("relic_number").eq("id", invoice.custom_work_id).single()).data?.relic_number || null
        : null;
      const relicNumber = relicRaw ? formatRelicNumberForClient(relicRaw) : null;
      const html = generateInvoiceHtml(invoice, termsFor(invoice.entity, s), true, profile, relicNumber);
      const subjectNum = relicNumber || invoice.invoice_number;
      const res = await authedFetch("/api/send-po", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: sendTo, subject: `Invoice ${subjectNum} from ${profile.name}`, html, from_name: profile.fromName }),
      });
      setSendResult(res.ok ? "success" : "error");
      if (res.ok) { setShowEmailForm(false); }
    } catch { setSendResult("error"); }
    setSending(false);
  }

  if (!bizSettings) {
    return <div className="fixed inset-0 bg-gray-100 z-[100] flex items-center justify-center text-gray-500 text-sm">Loading preview…</div>;
  }

  const biz = bizSettings;
  const profile = resolveEntityProfile(invoice.entity, bizSettings);
  const addressLine2 = [profile.city, profile.state, profile.zip].filter(Boolean).join(", ");

  return (
    <div data-skin-off className="fixed inset-0 bg-gray-100 z-[100] overflow-auto">

      {/* Toolbar */}
      <div className="print:hidden sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-2.5 flex items-center gap-3">
        <button onClick={onClose} className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900 font-medium">
          <X size={16} /> Close Preview
        </button>
        <div className="flex-1" />

        {/* Email form (inline in toolbar) */}
        {showEmailForm && (
          <div className="flex items-center gap-2">
            <input
              type="email" value={sendTo} onChange={(e) => setSendTo(e.target.value)}
              placeholder="client@email.com"
              className="border border-gray-300 px-3 py-1.5 text-sm rounded focus:outline-none focus:border-[#5b642e] w-52"
            />
            <button
              onClick={handleSend} disabled={!sendTo || sending}
              className="bg-[#5b642e] text-white px-3 py-1.5 text-sm rounded disabled:opacity-50 hover:bg-[#b3913c]"
            >{sending ? "Sending…" : "Send"}</button>
            <button onClick={() => { setShowEmailForm(false); setSendResult(null); }} className="text-gray-400 hover:text-gray-600"><X size={16} /></button>
          </div>
        )}
        {sendResult === "success" && !showEmailForm && (
          <span className="flex items-center gap-1 text-green-600 text-sm"><CheckCircle size={14} /> Sent!</span>
        )}
        {sendResult === "error" && !showEmailForm && (
          <span className="text-red-500 text-sm">Send failed — try again</span>
        )}

        {!showEmailForm && (
          <button
            onClick={() => { setShowEmailForm(true); setSendResult(null); setSendTo(invoice.client_email || ""); }}
            className="flex items-center gap-1.5 border border-gray-300 px-3 py-1.5 text-sm rounded hover:bg-gray-50"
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

      {/* Invoice document — RELIC entity renders the new bronze-on-white
          document (see RelicInvoiceDocument below). Wallflower keeps the
          existing layout. Both surfaces print on white per the house rule
          — no dark backgrounds on paper. */}
      {invoice.entity === "relic" ? (
        <RelicInvoiceDocument
          invoice={invoice}
          profile={profile}
          biz={biz}
          lineItems={lineItems}
          subtotal={subtotal}
          discountAmt={discountAmt}
          taxAmt={taxAmt}
          total={total}
          paid={paid}
          amountDue={amountDue}
        />
      ) : (
      <div className="max-w-4xl mx-auto my-8 bg-white text-gray-900 print:my-0 print:max-w-none print:shadow-none shadow-sm">

        {/* Header */}
        <div className="flex justify-between items-start px-10 pt-10 pb-8 print:px-8 print:pt-8">
          <div>
            {profile.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.logoUrl} alt={profile.name} className="h-10 object-contain object-left print:h-10" />
            ) : (
              <p className="text-2xl font-bold text-gray-900 tracking-wide">{profile.name}</p>
            )}
          </div>
          <div className="text-right">
            <h1 className="text-4xl font-bold text-gray-900 mb-3 tracking-wide">INVOICE</h1>
            {profile.name && <p className="text-sm font-semibold text-gray-800">{profile.name}</p>}
            {profile.address && <p className="text-xs text-gray-500 mt-0.5">{profile.address}</p>}
            {addressLine2 && <p className="text-xs text-gray-500">{addressLine2}</p>}
            {(profile.state || profile.city) && <p className="text-xs text-gray-500">United States</p>}
            {profile.phone && <p className="text-xs text-gray-500 mt-1">{profile.phone}</p>}
            {profile.website && <p className="text-xs text-gray-500">{profile.website}</p>}
          </div>
        </div>

        {/* Thin rule */}
        <div className="mx-10 border-t border-gray-200 print:mx-8" />

        {/* Bill To / Invoice meta — no box */}
        <div className="grid grid-cols-2 gap-10 px-10 py-8 print:px-8">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider mb-3" style={{ color: profile.accent }}>Bill To</p>
            <p className="font-bold text-gray-900 text-base">{invoice.client_name}</p>
            {invoice.client_phone && <p className="text-sm text-gray-600 mt-1">{invoice.client_phone}</p>}
            {invoice.client_email && <p className="text-sm text-gray-600 mt-0.5">{invoice.client_email}</p>}
            {invoice.description && <p className="text-sm text-gray-500 mt-2">{invoice.description}</p>}
          </div>
          <div>
            <div className="space-y-2 text-sm mb-5">
              <div className="flex justify-between"><span className="font-semibold text-gray-500">Invoice Number:</span><span className="font-bold">{invoice.invoice_number}</span></div>
              {invoice.reference_number && <div className="flex justify-between"><span className="font-semibold text-gray-500">P.O./S.O. Number:</span><span>{invoice.reference_number}</span></div>}
              {invoice.issued_date && <div className="flex justify-between"><span className="font-semibold text-gray-500">Invoice Date:</span><span>{fmtDate(invoice.issued_date)}</span></div>}
              {invoice.due_date && <div className="flex justify-between"><span className="font-semibold text-gray-500">Payment Due:</span><span>{fmtDate(invoice.due_date)}</span></div>}
            </div>
            <div className="bg-gray-100 px-4 py-3 flex justify-between font-bold text-sm">
              <span>Amount Due (USD):</span>
              <span className="font-mono">{money(amountDue)}</span>
            </div>
          </div>
        </div>

        {/* Items bar — full width, entity-themed (gold for RELIC) */}
        <div className="px-10 py-3 print:px-8" style={{ background: profile.invoiceBarBg }}>
          <p className="text-sm font-bold uppercase tracking-widest" style={{ color: profile.invoiceBarText }}>Items</p>
        </div>

        {/* Line items — single row per item, no outer border */}
        {lineItems.length > 0 ? lineItems.map((li, i) => (
          <div key={i} className="flex items-center justify-between px-10 py-4 border-b border-gray-100 last:border-0 print:px-8">
            <div className="flex items-center gap-3 flex-1 min-w-0 mr-8">
              {li.category && <span className="font-bold text-gray-900 shrink-0">{li.category}</span>}
              {li.category && li.description && <span className="text-gray-300 shrink-0">—</span>}
              {li.description && <span className="text-gray-700 truncate">{li.description}</span>}
              {!li.category && !li.description && <span className="text-gray-400 italic">—</span>}
            </div>
            <span className="font-bold font-mono text-gray-900 shrink-0">{money((li.quantity || 0) * (li.unit_price || 0))}</span>
          </div>
        )) : (
          <div className="px-10 py-8 text-gray-400 text-sm text-center print:px-8">No line items added yet</div>
        )}

        {/* Thin rule before totals */}
        <div className="mx-10 border-t border-gray-200 mt-2 print:mx-8" />

        {/* Totals — no outer border */}
        <div className="flex justify-end px-10 py-8 print:px-8">
          <div className="w-80 text-sm space-y-2">
            {(discountAmt > 0 || invoice.tax_rate > 0) && (
              <div className="flex justify-between text-gray-500"><span>Subtotal:</span><span className="font-mono">{money(subtotal)}</span></div>
            )}
            {discountAmt > 0 && (
              <div className="flex justify-between text-gray-500"><span>Discount:</span><span className="font-mono text-green-600">-{money(discountAmt)}</span></div>
            )}
            {invoice.tax_rate > 0 && (
              <div className="flex justify-between text-gray-500"><span>Tax ({invoice.tax_rate}%):</span><span className="font-mono">{money(taxAmt)}</span></div>
            )}
            <div className="flex justify-between font-bold text-gray-900 pt-1 border-t border-gray-200">
              <span>Total:</span><span className="font-mono">{money(total)}</span>
            </div>
            {paid > 0 && (
              <div className="flex justify-between text-green-600"><span>Paid:</span><span className="font-mono">{money(paid)}</span></div>
            )}
            <div className="bg-gray-100 px-4 py-3 flex justify-between font-bold mt-1">
              <span>Amount Due (USD):</span>
              <span className="font-mono" style={{ color: balance > 0 ? "#111" : "#22c55e" }}>{money(amountDue)}</span>
            </div>
          </div>
        </div>

        {/* Payment Terms — invoice-specific notes (deposit/balance/paid-in-full).
            Distinct from the global Terms below, which carries boilerplate
            payment-and-policy language from Settings. */}
        {invoice.notes && (
          <div className="px-10 pb-2 pt-0 border-t border-gray-100 print:px-8">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2 mt-6">Payment Terms</p>
            <p className="text-xs text-gray-700 whitespace-pre-wrap leading-relaxed">{invoice.notes}</p>
          </div>
        )}

        {/* Terms */}
        {biz.terms_text && (
          <div className="px-10 pb-8 pt-0 border-t border-gray-100 print:px-8">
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

// RELIC invoice document — white card, bronze accents, Relic Blueprint on
// display headings, services listed without per-line pricing. Prints as a
// white page (no dark backgrounds on paper — house rule). Sits behind the
// entity branch above; Wallflower keeps its existing document layout.
function RelicInvoiceDocument({
  invoice, profile, biz, lineItems, subtotal, discountAmt, taxAmt, total, paid, amountDue,
}: {
  invoice: Invoice;
  profile: ReturnType<typeof resolveEntityProfile>;
  biz: Partial<Settings>;
  lineItems: Invoice["line_items"];
  subtotal: number;
  discountAmt: number;
  taxAmt: number;
  total: number;
  paid: number;
  amountDue: number;
}) {
  const BRONZE = "#906a3a";
  const INK = "#1a1a17";
  const MUTED = "#6b6a63";
  const BORDER = "#e5e0d8";
  const CREAM = "#f8f4ea";
  const items = lineItems || [];
  const addressLine2 = [profile.city, profile.state, profile.zip].filter(Boolean).join(", ");
  const invoiceChars = invoice.invoice_number.split("");

  return (
    <div className="max-w-4xl mx-auto my-8 bg-white print:my-0 print:max-w-none print:shadow-none shadow-sm" style={{ color: INK, border: `1px solid ${BRONZE}` }}>

      {/* Title bar — solid bronze, Blueprint lettering, digit-cell number */}
      <div className="flex items-center justify-between gap-4 px-7 py-3.5" style={{ background: BRONZE, color: "#ffffff" }}>
        <div className="font-blueprint font-bold text-lg tracking-wide">Invoice</div>
        <div className="inline-flex" style={{ border: "1px solid #ffffff" }} aria-label={invoice.invoice_number}>
          {invoiceChars.map((c, i) => (
            <span
              key={i}
              className="font-blueprint font-bold text-center"
              style={{
                width: 20,
                lineHeight: "28px",
                color: "#ffffff",
                borderLeft: i === 0 ? "none" : "1px solid #ffffff",
              }}
            >{c}</span>
          ))}
        </div>
      </div>

      {/* Identity row */}
      <div className="flex items-center gap-4 px-8 py-5 print:px-8" style={{ borderBottom: `1px solid ${BORDER}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/relic/shield-bronze-lg.png" alt="" style={{ width: 54, height: 54, borderRadius: "50%", border: `1px solid ${INK}` }} />
        <div>
          <div className="font-blueprint font-bold leading-none" style={{ fontSize: 28, color: INK }}>RELIC</div>
          <div className="text-xs mt-1" style={{ color: MUTED }}>Architectural Furnishings &amp; Objects</div>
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

      {/* Bill To + Meta */}
      <div className="grid grid-cols-2 gap-7 px-8 py-6" style={{ borderBottom: `1px solid ${BORDER}` }}>
        <div>
          <div className="font-blueprint font-bold uppercase text-[11px]" style={{ color: BRONZE, letterSpacing: "0.1em" }}>Bill to</div>
          <div className="mt-2 font-semibold text-[15px]" style={{ color: INK }}>{invoice.client_name}</div>
          {invoice.client_email && <div className="font-mono text-xs mt-0.5" style={{ color: MUTED }}>{invoice.client_email}</div>}
          {invoice.client_phone && <div className="font-mono text-xs" style={{ color: MUTED }}>{invoice.client_phone}</div>}
          {invoice.description && <div className="text-[13px] mt-2.5 leading-snug" style={{ color: INK }}>{invoice.description}</div>}
        </div>
        <div>
          <div className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1.5 text-[13px]">
            {invoice.issued_date && (<>
              <div className="text-right" style={{ color: MUTED }}>Invoice date</div>
              <div className="font-mono" style={{ color: INK }}>{fmtDate(invoice.issued_date)}</div>
            </>)}
            {invoice.due_date && (<>
              <div className="text-right" style={{ color: MUTED }}>Payment due</div>
              <div className="font-mono" style={{ color: INK }}>{fmtDate(invoice.due_date)}</div>
            </>)}
            {invoice.reference_number && (<>
              <div className="text-right" style={{ color: MUTED }}>Reference</div>
              <div className="font-mono" style={{ color: INK }}>{invoice.reference_number}</div>
            </>)}
          </div>
          <div className="mt-4 px-3.5 py-3 flex justify-between items-baseline" style={{ background: CREAM, border: `1px solid ${BRONZE}` }}>
            <div className="font-blueprint font-bold uppercase text-[11px]" style={{ color: BRONZE, letterSpacing: "0.08em" }}>Amount due</div>
            <div className="font-mono font-bold text-lg" style={{ color: INK }}>{money(amountDue)}</div>
          </div>
        </div>
      </div>

      {/* Items bar */}
      <div className="px-8 py-2.5" style={{ background: BRONZE }}>
        <div className="font-blueprint font-bold uppercase text-xs tracking-widest" style={{ color: "#ffffff" }}>What&rsquo;s included</div>
      </div>

      {/* Services — descriptions only, no per-line pricing */}
      <div className="px-8 pb-3">
        {items.length === 0 ? (
          <div className="py-6 text-sm text-center" style={{ color: MUTED }}>No line items added yet</div>
        ) : items.map((li, i) => (
          <div key={i} className="py-3.5" style={{ borderBottom: i === items.length - 1 ? "none" : `1px solid ${BORDER}` }}>
            <div className="font-semibold" style={{ color: INK }}>
              {li.category && li.description ? `${li.category} — ${li.description}` : (li.category || li.description || "—")}
            </div>
          </div>
        ))}
      </div>

      {/* Totals — right-aligned block, single project-level breakdown */}
      <div className="flex justify-end px-8 py-6" style={{ borderTop: `1px solid ${BORDER}` }}>
        <div style={{ width: 320 }} className="text-[13.5px]">
          <div className="flex justify-between py-1" style={{ color: MUTED }}>
            <span>Project total</span>
            <span className="font-mono" style={{ color: INK }}>{money(subtotal)}</span>
          </div>
          {discountAmt > 0 && (
            <div className="flex justify-between py-1" style={{ color: MUTED }}>
              <span>Discount</span>
              <span className="font-mono text-green-700">−{money(discountAmt)}</span>
            </div>
          )}
          {invoice.tax_rate > 0 && (
            <div className="flex justify-between py-1" style={{ color: MUTED }}>
              <span>Tax ({invoice.tax_rate}%)</span>
              <span className="font-mono" style={{ color: INK }}>{money(taxAmt)}</span>
            </div>
          )}
          {paid > 0 && (
            <div className="flex justify-between py-1" style={{ color: MUTED }}>
              <span>Paid to date</span>
              <span className="font-mono" style={{ color: MUTED }}>−{money(paid)}</span>
            </div>
          )}
          <div className="flex justify-between pt-2.5 mt-1.5 font-bold" style={{ borderTop: `1px solid ${BORDER}`, color: INK }}>
            <span>Total</span>
            <span className="font-mono">{money(total)}</span>
          </div>
          <div className="flex justify-between items-baseline px-3.5 py-2.5 mt-2.5" style={{ background: CREAM, border: `1px solid ${BRONZE}` }}>
            <span className="font-blueprint font-bold uppercase text-[11px]" style={{ color: BRONZE, letterSpacing: "0.08em" }}>Amount due</span>
            <span className="font-mono font-bold text-base" style={{ color: INK }}>{money(amountDue)}</span>
          </div>
        </div>
      </div>

      {/* Terms — legal boilerplate from Settings. Per-invoice Payment Terms
          are intentionally omitted on the RELIC document; the pay page's
          sign-off carries that acknowledgment. */}
      {biz.terms_text && (
        <div className="px-8 pt-5 pb-6" style={{ borderTop: `1px solid ${BORDER}` }}>
          <div className="font-blueprint font-bold uppercase text-[11px] mb-2" style={{ color: BRONZE, letterSpacing: "0.1em" }}>Terms</div>
          <p className="text-[11.5px] whitespace-pre-wrap leading-relaxed" style={{ color: MUTED }}>{biz.terms_text}</p>
        </div>
      )}

      {/* Footer */}
      <div className="px-8 py-3.5 flex justify-between items-center text-xs" style={{ background: CREAM, borderTop: `1px solid ${BORDER}`, color: MUTED }}>
        <div>Thank you — RELIC</div>
        <div className="font-mono">{profile.website || "relicbuilt.com"}</div>
      </div>
    </div>
  );
}

// Overdue / late-fee calculator shown under the invoice totals. Enables a
// simple daily finance charge (default 18% APR) on the outstanding balance once
// the invoice is past due. When on, the reminder cron also emails the client
// the updated overdue amount every day until it's paid.
function OverdueCalculator({ inv, balance, onChange }: { inv: Invoice; balance: number; onChange: (u: Partial<Invoice>) => void }) {
  const enabled = (Number(inv.late_fee_apr) || 0) > 0;
  const aprPct = enabled ? +(((inv.late_fee_apr as number) || 0) * 100).toFixed(2) : 18;
  const [draftPct, setDraftPct] = useState(String(aprPct));
  useEffect(() => { setDraftPct(String(aprPct)); }, [aprPct]);

  // Live figures using the current (possibly just-edited) rate.
  const preview: Invoice = { ...inv, late_fee_apr: enabled ? (Number(draftPct) || 0) / 100 : 0, late_fee_start: inv.late_fee_start || inv.due_date };
  const days = daysOverdue(preview);
  const fee = lateFee(preview);
  const dueWith = amountDueWithLateFee(preview);
  const hasDue = !!inv.due_date;

  function toggle(on: boolean) {
    if (on) onChange({ late_fee_apr: (Number(draftPct) || 18) / 100, late_fee_start: inv.late_fee_start || inv.due_date });
    else onChange({ late_fee_apr: null });
  }
  function commitPct() {
    const pct = Number(draftPct);
    if (!Number.isFinite(pct) || pct < 0) { setDraftPct(String(aprPct)); return; }
    onChange({ late_fee_apr: pct / 100, late_fee_start: inv.late_fee_start || inv.due_date });
  }

  return (
    <div className="border border-border bg-card/40 p-4 space-y-3">
      <label className="flex items-center gap-2 cursor-pointer select-none">
        <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} className="accent-accent w-4 h-4" />
        <span className="text-xs font-bold uppercase tracking-wider text-muted">Charge a late fee on overdue balance</span>
      </label>
      {enabled && (
        <>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-muted">Annual rate (APR)</span>
            <div className="relative">
              <input
                type="number" value={draftPct}
                onChange={(e) => setDraftPct(e.target.value)}
                onBlur={commitPct}
                className="w-24 bg-card border border-border pl-3 pr-6 py-1.5 text-sm text-right font-mono text-foreground focus:outline-none focus:border-accent"
              />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-sm text-muted pointer-events-none">%</span>
            </div>
            <span className="text-xs text-muted">accrues daily · client dunned daily until paid</span>
          </div>
          {!hasDue ? (
            <p className="text-xs" style={{ color: "#f59e0b" }}>Set a Due Date above — the fee accrues from the due date.</p>
          ) : balance <= 0 ? (
            <p className="text-xs text-muted">No outstanding balance — nothing is accruing.</p>
          ) : days <= 0 ? (
            <p className="text-xs text-muted">Not past due yet — the fee begins accruing after {fmtDate(inv.due_date)}.</p>
          ) : (
            <div className="grid grid-cols-3 gap-2 text-sm pt-1">
              <div><p className="text-xs text-muted">Days overdue</p><p className="font-mono font-bold">{days}</p></div>
              <div><p className="text-xs text-muted">Late fee accrued</p><p className="font-mono font-bold" style={{ color: "#ef4444" }}>{money(fee)}</p></div>
              <div><p className="text-xs text-muted">Total due today</p><p className="font-mono font-bold" style={{ color: "#ef4444" }}>{money(dueWith)}</p></div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
