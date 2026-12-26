"use client";

import { useEffect, useState, useCallback } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { logActivity } from "@/lib/activity";
import { useAuth } from "@/components/axiom/AuthProvider";
import { useEntity } from "@/components/axiom/EntityProvider";
import { useAutosave } from "@/components/axiom/useAutosave";
import { Customer, CustomerNote, Company, CustomWork, Invoice } from "@/types/axiom";
import Button from "@/components/ui/Button";
import SaveButton from "@/components/ui/SaveButton";
import AddressAutocomplete from "@/components/ui/AddressAutocomplete";
import { cn, formatPhone, formatDate } from "@/lib/utils";
import { ArrowLeft } from "lucide-react";
import {
  Plus, X, Search, Trash2,
  ChevronRight, ChevronDown,
  Building2, User, UserPlus, ExternalLink, RefreshCw,
} from "lucide-react";
import { authedFetch } from "@/lib/authed-fetch";

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

const inp = "w-full bg-card border border-border px-4 py-3 text-foreground text-sm focus:outline-none focus:border-accent";
const lbl = "text-xs uppercase tracking-wider text-muted block mb-1.5";

// ── Main page ────────────────────────────────────────────────

export default function CustomersPage() {
  const { userEmail } = useAuth();
  const { entity, nexusConnected, internalClientEnabled } = useEntity();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const [expandedCompanies, setExpandedCompanies] = useState<Set<string>>(new Set());

  // Wallflower RELIC Nexus sync
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);

  // What's selected in the detail panel
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);

  // Detail panel data
  const [detailProjects, setDetailProjects] = useState<CustomWork[]>([]);
  const [detailInvoices, setDetailInvoices] = useState<Invoice[]>([]);

  // Modals
  const [showCreateCompany, setShowCreateCompany] = useState(false);
  const [showCreateIndividual, setShowCreateIndividual] = useState(false);
  const [showCreateContact, setShowCreateContact] = useState<string | null>(null); // company id

  const loadAll = useCallback(async () => {
    const [{ data: cos }, { data: custs }] = await Promise.all([
      axiom.from("companies").select("*").eq("entity", entity).order("name"),
      axiom.from("customers").select("*").eq("entity", entity).order("name"),
    ]);
    if (cos) setCompanies(cos as Company[]);
    if (custs) setCustomers(custs as Customer[]);
  }, [entity]);

  useEffect(() => { loadAll(); }, [loadAll]);

  // Load detail data when selection changes
  useEffect(() => {
    if (selectedCustomerId) {
      const cust = customers.find((c) => c.id === selectedCustomerId);
      if (!cust) return;
      Promise.all([
        axiom.from("custom_work").select("*").or(`customer_id.eq.${cust.id},client_name.ilike.%${cust.name}%`),
        axiom.from("invoices").select("*").ilike("client_name", `%${cust.name}%`),
      ]).then(([p, i]) => {
        if (p.data) setDetailProjects(p.data as CustomWork[]);
        if (i.data) setDetailInvoices(i.data as Invoice[]);
      });
    } else if (selectedCompanyId) {
      axiom.from("custom_work").select("*").eq("company_id", selectedCompanyId).then(({ data }) => {
        if (data) setDetailProjects(data as CustomWork[]);
        setDetailInvoices([]);
      });
    } else {
      setDetailProjects([]);
      setDetailInvoices([]);
    }
  }, [selectedCustomerId, selectedCompanyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Derived
  const contactsForCompany = (companyId: string) =>
    customers.filter((c) => c.company_id === companyId);

  const individualCustomers = customers.filter(
    (c) => !c.company_id && c.type !== "Contact"
  );

  const selectedCompany = companies.find((c) => c.id === selectedCompanyId) ?? null;
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) ?? null;
  const selectedCustomerCompany = selectedCustomer?.company_id
    ? companies.find((co) => co.id === selectedCustomer.company_id) ?? null
    : null;

  // Search filtering
  const sq = search.toLowerCase();
  const filteredCompanies = !sq ? companies : companies.filter((co) =>
    co.name.toLowerCase().includes(sq) ||
    co.industry?.toLowerCase().includes(sq) ||
    contactsForCompany(co.id).some((c) =>
      c.name.toLowerCase().includes(sq) || c.email?.toLowerCase().includes(sq)
    )
  );
  const filteredIndividuals = !sq ? individualCustomers : individualCustomers.filter((c) =>
    c.name.toLowerCase().includes(sq) ||
    c.email?.toLowerCase().includes(sq) ||
    c.phone?.includes(search)
  );

  function toggleExpand(id: string) {
    setExpandedCompanies((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function selectCompany(id: string) {
    setSelectedCompanyId(id);
    setSelectedCustomerId(null);
  }

  function selectCustomer(id: string) {
    setSelectedCustomerId(id);
    setSelectedCompanyId(null);
  }

  // ── CRUD ──

  async function syncFromWallflower() {
    if (syncing) return;
    if (!confirm("Pull companies and clients from Wallflower RELIC into Axiom? Matching records will be updated and new ones added.")) return;
    setSyncing(true);
    setSyncResult(null);
    try {
      const { data: { session } } = await axiom.auth.getSession();
      if (!session) { setSyncResult("Not signed in — please log in again."); return; }
      const res = await fetch("/api/axiom/sync-wallflower", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json();
      if (!res.ok) { setSyncResult(json.error || "Sync failed."); return; }
      const s = json.summary;
      setSyncResult(
        `Companies: +${s.companies.inserted} new, ${s.companies.updated} updated · ` +
        `Clients: +${s.customers.inserted} new, ${s.customers.updated} updated.`
      );
      await loadAll();
    } catch {
      setSyncResult("Sync failed — check your connection and try again.");
    } finally {
      setSyncing(false);
    }
  }

  async function createCompany(form: Record<string, string>) {
    const { data } = await axiom.from("companies").insert({
      entity,
      name: form.name, address: form.address, industry: form.industry,
      phone: form.phone, website: form.website,
    }).select().single();
    if (data) {
      await logActivity({ action: "created", entity: "company", entity_id: data.id, label: `Added company: ${data.name}`, user_name: userEmail });
      setShowCreateCompany(false);
      await loadAll();
      selectCompany(data.id);
    }
  }

  async function createIndividual(form: Record<string, string>) {
    const { data } = await axiom.from("customers").insert({
      entity,
      name: form.name, email: form.email, phone: form.phone, type: "Individual",
    }).select().single();
    if (data) {
      await logActivity({ action: "created", entity: "customer", entity_id: data.id, label: `Added customer: ${data.name}`, user_name: userEmail });
      setShowCreateIndividual(false);
      await loadAll();
      selectCustomer(data.id);
    }
  }

  async function createContact(companyId: string, form: Record<string, string>) {
    const co = companies.find((c) => c.id === companyId);
    const { data } = await axiom.from("customers").insert({
      entity,
      name: form.name, email: form.email, phone: form.phone,
      title: form.title, company_id: companyId, company_name: co?.name ?? null,
      type: "Contact",
    }).select().single();
    if (data) {
      await logActivity({ action: "created", entity: "customer", entity_id: data.id, label: `Added contact: ${data.name} at ${co?.name}`, user_name: userEmail });
      setShowCreateContact(null);
      setExpandedCompanies((prev) => new Set([...prev, companyId]));
      await loadAll();
      selectCustomer(data.id);
    }
  }

  // Only one internal client per workspace. Returns a message to show if setting
  // this record internal isn't allowed (capability off, or another is already
  // internal), else null. Backstops the UI, which also disables the option.
  function guardInternal(selfKind: "companies" | "customers", selfId: string): string | null {
    if (!internalClientEnabled) return "Turn on Internal client in Settings → General before marking a client internal.";
    const co = companies.find((c) => c.internal && !(selfKind === "companies" && c.id === selfId));
    const cu = customers.find((c) => c.internal && !(selfKind === "customers" && c.id === selfId));
    const other = co?.name || cu?.name;
    return other ? `Only one internal client per workspace — “${other}” is already the internal client. Set it to External first.` : null;
  }

  // Name of the OTHER internal record (not this one), for disabling the Internal
  // option in the editor. Null if none exists besides self.
  function otherInternalFor(selfKind: "companies" | "customers", selfId: string): string | null {
    const co = companies.find((c) => c.internal && !(selfKind === "companies" && c.id === selfId));
    const cu = customers.find((c) => c.internal && !(selfKind === "customers" && c.id === selfId));
    return co?.name || cu?.name || null;
  }

  async function updateCompany(id: string, fields: Partial<Company>) {
    if (fields.internal === true) {
      const blocked = guardInternal("companies", id);
      if (blocked) { alert(blocked); return; }
    }
    await axiom.from("companies").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id);
    // Keep the denormalized company_name on this company's contacts in sync so
    // the estimator customer search keeps finding them after a rename.
    if (typeof fields.name === "string") {
      await axiom.from("customers").update({ company_name: fields.name }).eq("company_id", id);
    }
    await loadAll();
  }

  async function updateCustomer(id: string, fields: Partial<Customer>) {
    if (fields.internal === true) {
      const blocked = guardInternal("customers", id);
      if (blocked) { alert(blocked); return; }
    }
    // If the contact's company link changes, refresh the cached company_name.
    const patch: Record<string, unknown> = { ...fields, updated_at: new Date().toISOString() };
    if ("company_id" in fields) {
      patch.company_name = fields.company_id
        ? companies.find((c) => c.id === fields.company_id)?.name ?? null
        : null;
    }
    await axiom.from("customers").update(patch).eq("id", id);
    await loadAll();
  }

  async function deleteCompany(id: string) {
    await axiom.from("companies").delete().eq("id", id);
    setSelectedCompanyId(null);
    loadAll();
  }

  async function deleteCustomer(id: string) {
    await axiom.from("customers").delete().eq("id", id);
    setSelectedCustomerId(null);
    loadAll();
  }

  async function addNote(customerId: string, text: string) {
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) return;
    const notes = [...(cust.notes || []), { text, created_at: new Date().toISOString() }];
    await axiom.from("customers").update({ notes }).eq("id", customerId);
    await loadAll();
  }

  const showingContactModal = showCreateContact
    ? companies.find((c) => c.id === showCreateContact)
    : null;

  const hasSelection = !!(selectedCustomer || selectedCompany);
  const clearSelection = () => {
    setSelectedCustomerId(null);
    setSelectedCompanyId(null);
  };

  return (
    <div className="lg:flex lg:gap-6 lg:h-[calc(100vh-6rem)]">

      {/* ── List pane ── On phone: full width when nothing selected; hidden
          when a company or contact is open (the detail takes the screen).
          On lg+: fixed 288px rail beside the detail. */}
      <div className={cn(
        "flex-col lg:w-72 lg:flex-shrink-0 lg:flex lg:overflow-hidden",
        hasSelection ? "hidden lg:flex" : "flex"
      )}>
        <div className="flex items-center justify-between mb-4">
          <h1 className="font-blueprint font-bold text-3xl tracking-[0.06em] leading-none text-foreground">ACCOUNTS</h1>
          {nexusConnected && (
          <button
            onClick={syncFromWallflower}
            disabled={syncing}
            title="Sync companies & clients from Wallflower RELIC"
            className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted hover:text-accent transition-colors disabled:opacity-50"
          >
            <RefreshCw size={13} className={cn(syncing && "animate-spin")} />
            {syncing ? "Syncing…" : "Sync"}
          </button>
          )}
        </div>

        {nexusConnected && syncResult && (
          <p className="mb-3 text-xs text-muted bg-card border border-border px-3 py-2 leading-relaxed">
            {syncResult}
          </p>
        )}

        <div className="relative mb-4">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="w-full bg-card border border-border pl-9 pr-4 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
          />
        </div>

        <div className="flex-1 lg:overflow-y-auto space-y-5">

          {/* Companies */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] uppercase tracking-widest text-muted font-semibold flex items-center gap-1">
                <Building2 size={10} /> Companies
              </p>
              <button onClick={() => setShowCreateCompany(true)} className="text-accent hover:text-accent/80">
                <Plus size={14} />
              </button>
            </div>
            <div className="space-y-0.5">
              {filteredCompanies.map((co) => {
                const contacts = contactsForCompany(co.id);
                const isExpanded = expandedCompanies.has(co.id);
                const isSelected = selectedCompanyId === co.id && !selectedCustomerId;
                return (
                  <div key={co.id}>
                    <div className={cn(
                      "flex items-center gap-1 px-2 py-2 rounded text-sm cursor-pointer group transition-colors",
                      isSelected ? "bg-accent/15 text-accent" : "hover:bg-card text-foreground"
                    )}>
                      <button
                        onClick={() => toggleExpand(co.id)}
                        className="shrink-0 text-muted hover:text-foreground p-0.5"
                      >
                        {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </button>
                      <button className="flex-1 text-left min-w-0" onClick={() => selectCompany(co.id)}>
                        <span className="font-medium truncate flex items-center gap-1.5">
                          <span className="truncate">{co.name}</span>
                          {co.internal && (
                            <span className="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/15 text-accent border border-accent/25">
                              Internal
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-muted">
                          {co.industry ? `${co.industry} · ` : ""}
                          {contacts.length} contact{contacts.length !== 1 ? "s" : ""}
                        </span>
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="ml-5 mt-0.5 mb-1 space-y-0.5">
                        {contacts.map((c) => (
                          <button
                            key={c.id}
                            onClick={() => selectCustomer(c.id)}
                            className={cn(
                              "w-full text-left px-2 py-1.5 rounded text-xs flex items-center gap-2 transition-colors",
                              selectedCustomerId === c.id
                                ? "bg-accent/15 text-accent"
                                : "text-muted hover:bg-card hover:text-foreground"
                            )}
                          >
                            <User size={10} className="shrink-0" />
                            <span className="truncate flex-1">{c.name}</span>
                            {c.title && <span className="opacity-50 truncate">{c.title}</span>}
                          </button>
                        ))}
                        <button
                          onClick={() => setShowCreateContact(co.id)}
                          className="w-full text-left px-2 py-1 text-xs text-accent hover:text-accent/80 flex items-center gap-1"
                        >
                          <UserPlus size={10} /> Add Contact
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredCompanies.length === 0 && (
                <p className="text-muted text-xs px-2 py-1">No companies yet</p>
              )}
            </div>
          </div>

          {/* Individuals */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[10px] uppercase tracking-widest text-muted font-semibold flex items-center gap-1">
                <User size={10} /> Individuals
              </p>
              <button onClick={() => setShowCreateIndividual(true)} className="text-accent hover:text-accent/80">
                <Plus size={14} />
              </button>
            </div>
            <div className="space-y-0.5">
              {filteredIndividuals.map((c) => (
                <button
                  key={c.id}
                  onClick={() => selectCustomer(c.id)}
                  className={cn(
                    "w-full text-left px-2 py-2 rounded text-sm transition-colors",
                    selectedCustomerId === c.id
                      ? "bg-accent/15 text-accent"
                      : "hover:bg-card text-foreground"
                  )}
                >
                  <p className="font-medium truncate flex items-center gap-1.5">
                    <span className="truncate">{c.name}</span>
                    {c.internal && (
                      <span className="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/15 text-accent border border-accent/25">
                        Internal
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted truncate">{c.email || c.phone || "No contact info"}</p>
                </button>
              ))}
              {filteredIndividuals.length === 0 && (
                <p className="text-muted text-xs px-2 py-1">No individuals yet</p>
              )}
            </div>
          </div>

        </div>
      </div>

      {/* ── Detail pane ── On phone: full width when something selected,
          hidden otherwise. On lg+: always visible as the right pane. */}
      <div className={cn(
        "flex-1 lg:overflow-y-auto lg:border-l lg:border-border lg:pl-6",
        hasSelection ? "block" : "hidden lg:block"
      )}>
        {hasSelection && (
          <button
            onClick={clearSelection}
            className="lg:hidden flex items-center gap-1.5 text-sm text-muted hover:text-foreground mb-4"
          >
            <ArrowLeft size={16} /> Back to Accounts
          </button>
        )}
        {selectedCustomer ? (
          <CustomerDetail
            key={selectedCustomer.id}
            customer={selectedCustomer}
            company={selectedCustomerCompany}
            companies={companies}
            projects={detailProjects}
            invoices={detailInvoices}
            onDelete={() => deleteCustomer(selectedCustomer.id)}
            onAddNote={(text) => addNote(selectedCustomer.id, text)}
            onUpdate={(fields) => updateCustomer(selectedCustomer.id, fields)}
            internalAllowed={internalClientEnabled}
            otherInternalName={otherInternalFor("customers", selectedCustomer.id)}
          />
        ) : selectedCompany ? (
          <CompanyDetail
            key={selectedCompany.id}
            company={selectedCompany}
            contacts={contactsForCompany(selectedCompany.id)}
            projects={detailProjects}
            onDelete={() => deleteCompany(selectedCompany.id)}
            onSelectContact={selectCustomer}
            onAddContact={() => setShowCreateContact(selectedCompany.id)}
            onUpdate={(fields) => updateCompany(selectedCompany.id, fields)}
            internalAllowed={internalClientEnabled}
            otherInternalName={otherInternalFor("companies", selectedCompany.id)}
          />
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-muted gap-2">
            <Building2 size={28} className="opacity-20" />
            <p className="text-sm">Select a company or account to view details</p>
          </div>
        )}
      </div>

      {/* ── Modals ── */}
      {showCreateCompany && (
        <CModal title="New Company" onClose={() => setShowCreateCompany(false)}>
          <CompanyForm onSubmit={createCompany} onCancel={() => setShowCreateCompany(false)} />
        </CModal>
      )}
      {showCreateIndividual && (
        <CModal title="New Individual" onClose={() => setShowCreateIndividual(false)}>
          <IndividualForm onSubmit={createIndividual} onCancel={() => setShowCreateIndividual(false)} />
        </CModal>
      )}
      {showCreateContact && showingContactModal && (
        <CModal title={`Add Contact — ${showingContactModal.name}`} onClose={() => setShowCreateContact(null)}>
          <ContactForm
            onSubmit={(form) => createContact(showCreateContact, form)}
            onCancel={() => setShowCreateContact(null)}
          />
        </CModal>
      )}
    </div>
  );
}

// ── Client type control (External / Internal) ────────────────

function ClientTypeControl({ internal, allowed, otherInternalName, onChange, internalHelp }: {
  internal: boolean;
  allowed: boolean;
  otherInternalName: string | null;
  onChange: (v: boolean) => void;
  internalHelp: string;
}) {
  // Internal is blocked when this record is currently External and either the
  // capability is off or another record is already the internal client.
  const internalBlocked = !internal && (!allowed || otherInternalName !== null);
  const blockedReason = !allowed
    ? "Turn on Internal client in Settings → General to use this."
    : otherInternalName
    ? `“${otherInternalName}” is already the internal client (one per workspace).`
    : "";
  return (
    <div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onChange(false)}
          className={cn(
            "flex-1 border px-3 py-2 text-sm transition-colors",
            !internal ? "border-accent text-accent bg-accent/10" : "border-border text-muted hover:text-foreground"
          )}
        >
          External
        </button>
        <button
          type="button"
          disabled={internalBlocked}
          onClick={() => onChange(true)}
          className={cn(
            "flex-1 border px-3 py-2 text-sm transition-colors",
            internal ? "border-accent text-accent bg-accent/10" : "border-border text-muted hover:text-foreground",
            internalBlocked && "opacity-40 cursor-not-allowed hover:text-muted"
          )}
        >
          Internal
        </button>
      </div>
      <p className="text-[11px] text-muted mt-1.5">
        {internal ? internalHelp : internalBlocked ? blockedReason : "Standard client — estimates, proposals, and invoices billed by Relic with margin."}
      </p>
    </div>
  );
}

// ── Company detail panel ─────────────────────────────────────

function CompanyDetail({ company, contacts, projects, onDelete, onSelectContact, onAddContact, onUpdate, internalAllowed, otherInternalName }: {
  company: Company;
  contacts: Customer[];
  projects: CustomWork[];
  onDelete: () => void;
  onSelectContact: (id: string) => void;
  onAddContact: () => void;
  onUpdate: (fields: Partial<Company>) => void;
  internalAllowed: boolean;
  otherInternalName: string | null;
}) {
  const [confirmDel, setConfirmDel] = useState(false);
  const [form, setForm] = useState({ name: company.name, industry: company.industry ?? "", address: company.address ?? "", phone: company.phone ?? "", website: company.website ?? "", internal: company.internal ?? false });
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0);
  function markDirty() { setDirty(true); setSaved(false); setRev((r) => r + 1); }
  const set = (k: string, v: string) => { setForm((f) => ({ ...f, [k]: v })); markDirty(); };
  const totalQuoted = projects.reduce((s, p) => s + (p.quoted_amount || 0), 0);

  function save() {
    if (!form.name) return;
    onUpdate({ name: form.name, industry: form.industry || undefined, address: form.address || undefined, phone: form.phone || undefined, website: form.website || undefined, internal: form.internal });
    setDirty(false);
    setSaved(true);
  }

  useAutosave(dirty, rev, save);

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <Building2 size={16} className="text-accent" />
            <h2 className="text-xl font-heading font-bold">{form.name || company.name}</h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SaveButton dirty={dirty} saved={saved} onClick={save} size="sm" />
          {confirmDel ? (
            <div className="flex items-center gap-2">
              <span className="text-red-500 text-sm">Delete company?</span>
              <button onClick={onDelete} className="text-xs border border-red-400 text-red-500 px-2 py-1 hover:bg-red-50/10">Yes</button>
              <button onClick={() => setConfirmDel(false)} className="text-xs border border-border text-muted px-2 py-1">No</button>
            </div>
          ) : (
            <button onClick={() => setConfirmDel(true)} className="text-muted hover:text-red-500"><Trash2 size={16} /></button>
          )}
        </div>
      </div>

      {/* Always-editable form */}
      <div className="bg-card border border-border p-4 space-y-3">
        <div><label className={lbl}>Company Name</label><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inp} /></div>
        <div><label className={lbl}>Industry</label><input value={form.industry} onChange={(e) => set("industry", e.target.value)} className={inp} /></div>
        <div>
          <label className={lbl}>Address</label>
          <AddressAutocomplete
            value={form.address}
            onChange={(v) => set("address", v)}
            onSelect={(r) => set("address", r.formatted)}
            className={inp}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>Phone</label><input type="tel" value={form.phone} onChange={(e) => set("phone", formatPhone(e.target.value))} placeholder="(###) ###-####" className={inp} /></div>
          <div>
            <label className={lbl}>Website</label>
            <input value={form.website} onChange={(e) => set("website", e.target.value)} placeholder="example.com" className={inp} />
            {form.website && (
              <a href={form.website.startsWith("http") ? form.website : `https://${form.website}`}
                target="_blank" rel="noopener noreferrer"
                className="text-accent hover:underline flex items-center gap-1 text-xs mt-1">
                Open <ExternalLink size={11} />
              </a>
            )}
          </div>
        </div>
        <div>
          <label className={lbl}>Client type</label>
          <ClientTypeControl
            internal={form.internal}
            allowed={internalAllowed}
            otherInternalName={otherInternalName}
            onChange={(v) => { setForm((f) => ({ ...f, internal: v })); markDirty(); }}
            internalHelp="Builds for this business price at cost and go to Nexus as project spend only. (Set it on the estimate's customer too, since builds send by customer.)"
          />
        </div>
      </div>


      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-card border border-border p-3">
          <p className="text-xs text-muted">Contacts</p>
          <p className="text-xl font-mono font-bold">{contacts.length}</p>
        </div>
        <div className="bg-card border border-border p-3">
          <p className="text-xs text-muted">Projects</p>
          <p className="text-xl font-mono font-bold">{projects.length}</p>
        </div>
        <div className="bg-card border border-border p-3">
          <p className="text-xs text-muted">Total Quoted</p>
          <p className="text-xl font-mono font-bold">{money(totalQuoted)}</p>
        </div>
      </div>

      {/* Contacts */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs uppercase tracking-wider text-muted">Contacts ({contacts.length})</h3>
          <button onClick={onAddContact} className="text-accent text-xs flex items-center gap-1 hover:text-accent/80">
            <UserPlus size={12} /> Add Contact
          </button>
        </div>
        {contacts.length === 0 ? (
          <p className="text-muted text-sm">No contacts yet — add one above.</p>
        ) : (
          <div className="space-y-2">
            {contacts.map((c) => (
              <button
                key={c.id}
                onClick={() => onSelectContact(c.id)}
                className="w-full text-left bg-card border border-border p-3 hover:border-accent/50 transition-colors flex items-center justify-between"
              >
                <div>
                  <p className="text-sm font-medium">{c.name}</p>
                  {c.title && <p className="text-xs text-accent">{c.title}</p>}
                  <p className="text-xs text-muted mt-0.5">{[c.email, c.phone].filter(Boolean).join(" · ") || "No contact info"}</p>
                </div>
                <ChevronRight size={14} className="text-muted shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Projects */}
      {projects.length > 0 && (
        <div>
          <h3 className="text-xs uppercase tracking-wider text-muted mb-3">Projects</h3>
          <div className="space-y-1">
            {projects.map((p) => (
              <div key={p.id} className="bg-card border border-border p-3 flex items-center justify-between text-sm">
                <div>
                  <p className="font-medium">{p.project_name}</p>
                  {p.client_name && <p className="text-xs text-muted">{p.client_name}</p>}
                </div>
                <div className="text-right shrink-0 ml-4">
                  <p className="text-xs text-muted capitalize">{p.status.replace("_", " ")}</p>
                  {p.quoted_amount > 0 && <p className="text-xs font-mono">{money(p.quoted_amount)}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Client Portal */}
      <CompanyPortalSection company={company} onUpdate={onUpdate} />
    </div>
  );
}

// ── Company portal section ───────────────────────────────────

function CompanyPortalSection({ company, onUpdate }: { company: Company; onUpdate: (fields: Partial<Company>) => void }) {
  const [copied, setCopied] = useState(false);

  const portalUrl = typeof window !== "undefined"
    ? `${window.location.origin}/client/${company.portal_token}`
    : "";

  async function enablePortal() {
    const token = crypto.randomUUID();
    onUpdate({ portal_token: token, portal_enabled: true });
  }

  async function disablePortal() {
    onUpdate({ portal_enabled: false });
  }

  function copyLink() {
    navigator.clipboard.writeText(portalUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div>
      <h3 className="text-xs uppercase tracking-wider text-muted mb-3 flex items-center gap-1.5">
        <ExternalLink size={11} /> Client Portal
      </h3>
      <div className="bg-card border border-border p-4 space-y-3">
        {!company.portal_enabled || !company.portal_token ? (
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted">No portal active for this company.</p>
            <button
              onClick={enablePortal}
              className="text-xs bg-accent text-white px-3 py-1.5 hover:bg-accent/80"
            >
              Enable Portal
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-green-500 shrink-0" />
              <p className="text-sm font-medium">Portal Active</p>
            </div>
            <div className="flex gap-2">
              <input
                readOnly
                value={portalUrl}
                className="flex-1 bg-background border border-border px-3 py-2 text-xs text-muted font-mono focus:outline-none"
              />
              <button
                onClick={copyLink}
                className="text-xs border border-border px-3 py-2 hover:border-accent hover:text-accent transition-colors whitespace-nowrap"
              >
                {copied ? "Copied!" : "Copy Link"}
              </button>
            </div>
            <div className="flex gap-3">
              <a
                href={portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-accent hover:underline flex items-center gap-1"
              >
                <ExternalLink size={11} /> Open Portal
              </a>
              <button
                onClick={disablePortal}
                className="text-xs text-muted hover:text-red-500 transition-colors"
              >
                Disable Portal
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── Customer / Contact detail panel ─────────────────────────

function CustomerDetail({ customer, company, companies, projects, invoices, onDelete, onAddNote, onUpdate, internalAllowed, otherInternalName }: {
  customer: Customer;
  company: Company | null;
  companies: Company[];
  projects: CustomWork[];
  invoices: Invoice[];
  onDelete: () => void;
  onAddNote: (text: string) => void;
  onUpdate: (fields: Partial<Customer>) => void;
  internalAllowed: boolean;
  otherInternalName: string | null;
}) {
  const [confirmDel, setConfirmDel] = useState(false);
  const [form, setForm] = useState({
    name: customer.name,
    title: customer.title ?? "",
    email: customer.email ?? "",
    phone: customer.phone ?? "",
    address: customer.address ?? "",
    company_id: customer.company_id ?? "",
    status: customer.status ?? "active",
    internal: customer.internal ?? false,
  });
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rev, setRev] = useState(0);
  const [w9State, setW9State] = useState<"idle" | "confirm" | "sending" | "sent" | "error">("idle");
  const [w9Msg, setW9Msg] = useState("");
  async function sendW9() {
    setW9State("sending");
    try {
      const res = await authedFetch("/api/send-w9", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customer_id: customer.id }),
      });
      const data = await res.json();
      if (!res.ok) { setW9State("error"); setW9Msg(data.error || "Send failed"); return; }
      setW9State("sent"); setW9Msg(data.sentTo || "");
    } catch {
      setW9State("error"); setW9Msg("Network error");
    }
  }
  function markDirty() { setDirty(true); setSaved(false); setRev((r) => r + 1); }
  const set = (k: string, v: string) => { setForm((f) => ({ ...f, [k]: v })); markDirty(); };
  const totalSpend = projects.reduce((s, p) => s + (p.quoted_amount || 0), 0);

  function save() {
    if (!form.name) return;
    const linkedCompany = form.company_id ? companies.find((c) => c.id === form.company_id) : null;
    // Pass null (not undefined) so Supabase actually clears the column when unlinking.
    onUpdate({
      name: form.name,
      title: form.title || undefined,
      email: form.email || undefined,
      phone: form.phone || undefined,
      address: form.address || undefined,
      company_id: (form.company_id || null) as unknown as string,
      company_name: (linkedCompany?.name || null) as unknown as string,
      status: form.status as Customer["status"],
      internal: form.internal,
    });
    setDirty(false);
    setSaved(true);
  }

  useAutosave(dirty, rev, save);

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <User size={16} className="text-accent" />
            <h2 className="text-xl font-heading font-bold">{form.name || customer.name}</h2>
          </div>
          <p className="text-muted text-sm">
            {company
              ? <span>Contact at <span className="text-accent font-medium">{company.name}</span></span>
              : "Individual"
            }
          </p>
        </div>
        <div className="flex items-center gap-2">
          {w9State === "confirm" ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted">Send W-9 to {customer.email}?</span>
              <button onClick={sendW9} className="text-xs border border-accent text-accent px-2 py-1 hover:bg-accent/10">Yes</button>
              <button onClick={() => setW9State("idle")} className="text-xs border border-border text-muted px-2 py-1">No</button>
            </div>
          ) : w9State === "sending" ? (
            <span className="text-xs text-muted">Sending W-9…</span>
          ) : w9State === "sent" ? (
            <span className="text-xs text-accent">W-9 sent to {w9Msg} ✓</span>
          ) : w9State === "error" ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-red-500">{w9Msg}</span>
              <button onClick={() => setW9State("idle")} className="text-xs border border-border text-muted px-2 py-1">Dismiss</button>
            </div>
          ) : (
            <button
              onClick={() => (customer.email ? setW9State("confirm") : (setW9Msg("No email on file — add one first."), setW9State("error")))}
              title="Send our signed W-9 to this customer"
              className="text-xs border border-border text-muted px-2 py-1 hover:text-accent hover:border-accent"
            >
              Send W-9
            </button>
          )}
          <SaveButton dirty={dirty} saved={saved} onClick={save} size="sm" />
          {confirmDel ? (
            <div className="flex items-center gap-2">
              <span className="text-red-500 text-sm">Delete?</span>
              <button onClick={onDelete} className="text-xs border border-red-400 text-red-500 px-2 py-1 hover:bg-red-50/10">Yes</button>
              <button onClick={() => setConfirmDel(false)} className="text-xs border border-border text-muted px-2 py-1">No</button>
            </div>
          ) : (
            <button onClick={() => setConfirmDel(true)} className="text-muted hover:text-red-500"><Trash2 size={16} /></button>
          )}
        </div>
      </div>

      {/* Always-editable form */}
      <div className="bg-card border border-border p-4 space-y-3">
        <div><label className={lbl}>Name</label><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inp} /></div>
        <div>
          <label className={lbl}>Company</label>
          <select value={form.company_id} onChange={(e) => set("company_id", e.target.value)} className={inp}>
            <option value="">— None (Individual) —</option>
            {companies.map((co) => (
              <option key={co.id} value={co.id}>{co.name}</option>
            ))}
          </select>
          <p className="text-[11px] text-muted mt-1 italic">
            Link this customer to a company they work for. The company name will appear on proposals alongside the customer.
          </p>
        </div>
        {(customer.type === "Contact" || form.company_id) && (
          <div><label className={lbl}>Title / Role</label><input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Event Coordinator, Project Manager" className={inp} /></div>
        )}
        <div>
          <label className={lbl}>Status</label>
          <select value={form.status} onChange={(e) => set("status", e.target.value)} className={inp}>
            <option value="prospect">Prospect</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
        <div>
          <label className={lbl}>Client type</label>
          <ClientTypeControl
            internal={form.internal}
            allowed={internalAllowed}
            otherInternalName={otherInternalName}
            onChange={(v) => { setForm((f) => ({ ...f, internal: v })); markDirty(); }}
            internalHelp="Builds for this customer skip the client proposal & sign-off, price at cost, and go to Nexus as project spend only."
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>Email</label><input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} className={inp} /></div>
          <div><label className={lbl}>Phone</label><input type="tel" value={form.phone} onChange={(e) => set("phone", formatPhone(e.target.value))} placeholder="(###) ###-####" className={inp} /></div>
        </div>
        <div><label className={lbl}>Address</label><AddressAutocomplete value={form.address} onChange={(v) => set("address", v)} onSelect={(r) => set("address", r.formatted)} className={inp} /></div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-card border border-border p-3">
          <p className="text-xs text-muted">Projects</p>
          <p className="text-xl font-mono font-bold">{projects.length}</p>
        </div>
        <div className="bg-card border border-border p-3">
          <p className="text-xs text-muted">Total Quoted</p>
          <p className="text-xl font-mono font-bold">{money(totalSpend)}</p>
        </div>
        <div className="bg-card border border-border p-3">
          <p className="text-xs text-muted">Open Invoices</p>
          <p className="text-xl font-mono font-bold">{invoices.filter((i) => i.status !== "paid").length}</p>
        </div>
      </div>

      {/* Projects */}
      {projects.length > 0 && (
        <div>
          <h3 className="text-xs uppercase tracking-wider text-muted mb-3">Projects</h3>
          <div className="space-y-1">
            {projects.map((p) => (
              <div key={p.id} className="bg-card border border-border p-3 flex items-center justify-between text-sm">
                <p className="font-medium">{p.project_name}</p>
                <div className="text-right shrink-0 ml-4">
                  <p className="text-xs text-muted capitalize">{p.status.replace("_", " ")}</p>
                  {p.quoted_amount > 0 && <p className="text-xs font-mono">{money(p.quoted_amount)}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notes */}
      <div>
        <h3 className="text-xs uppercase tracking-wider text-muted mb-3">Notes</h3>
        <div className="space-y-2 mb-3">
          {(customer.notes || []).map((n: CustomerNote, i: number) => (
            <div key={i} className="bg-card border border-border p-3 text-sm">
              <p>{n.text}</p>
              <p className="text-xs text-muted mt-1">{formatDate(n.created_at)}</p>
            </div>
          ))}
        </div>
        <NoteBox onSubmit={onAddNote} />
      </div>
    </div>
  );
}

// ── Modal wrapper ────────────────────────────────────────────

function CModal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50" onClick={onClose} />
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-background border border-border p-6 z-50 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-heading font-bold">{title}</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground"><X size={20} /></button>
        </div>
        {children}
      </div>
    </>
  );
}

// ── Company form ─────────────────────────────────────────────

function CompanyForm({ onSubmit, onCancel }: { onSubmit: (f: Record<string, string>) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ name: "", industry: "", address: "", phone: "", website: "" });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-4">
      <div><label className={lbl}>Company Name *</label><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inp} /></div>
      <div><label className={lbl}>Industry</label><input value={form.industry} onChange={(e) => set("industry", e.target.value)} className={inp} /></div>
      <div><label className={lbl}>Address</label><AddressAutocomplete value={form.address} onChange={(v) => set("address", v)} onSelect={(r) => set("address", r.formatted)} className={inp} /></div>
      <div className="grid grid-cols-2 gap-4">
        <div><label className={lbl}>Phone</label><input type="tel" value={form.phone} onChange={(e) => set("phone", formatPhone(e.target.value))} placeholder="(###) ###-####" className={inp} /></div>
        <div><label className={lbl}>Website</label><input value={form.website} onChange={(e) => set("website", e.target.value)} placeholder="wallflower-relic.com" className={inp} /></div>
      </div>
      <div className="flex gap-3">
        <Button onClick={() => onSubmit(form)} disabled={!form.name}>Add Company</Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Individual form ──────────────────────────────────────────

function IndividualForm({ onSubmit, onCancel }: { onSubmit: (f: Record<string, string>) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ name: "", email: "", phone: "" });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-4">
      <div><label className={lbl}>Name *</label><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inp} /></div>
      <div><label className={lbl}>Email</label><input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} className={inp} /></div>
      <div><label className={lbl}>Phone</label><input type="tel" value={form.phone} onChange={(e) => set("phone", formatPhone(e.target.value))} placeholder="(###) ###-####" className={inp} /></div>
      <div className="flex gap-3">
        <Button onClick={() => onSubmit(form)} disabled={!form.name}>Add Individual</Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Contact form ─────────────────────────────────────────────

function ContactForm({ onSubmit, onCancel }: { onSubmit: (f: Record<string, string>) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ name: "", title: "", email: "", phone: "" });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-4">
      <div><label className={lbl}>Name *</label><input value={form.name} onChange={(e) => set("name", e.target.value)} className={inp} /></div>
      <div><label className={lbl}>Title / Role</label><input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Project Manager" className={inp} /></div>
      <div><label className={lbl}>Email</label><input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} className={inp} /></div>
      <div><label className={lbl}>Phone</label><input type="tel" value={form.phone} onChange={(e) => set("phone", formatPhone(e.target.value))} placeholder="(###) ###-####" className={inp} /></div>
      <div className="flex gap-3">
        <Button onClick={() => onSubmit(form)} disabled={!form.name}>Add Contact</Button>
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Note box ─────────────────────────────────────────────────

function NoteBox({ onSubmit }: { onSubmit: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <div className="flex gap-2">
      <input
        value={text} onChange={(e) => setText(e.target.value)}
        placeholder="Add a note…"
        className="flex-1 bg-card border border-border px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
        onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) { onSubmit(text.trim()); setText(""); } }}
      />
      <Button size="sm" onClick={() => { if (text.trim()) { onSubmit(text.trim()); setText(""); } }}>Add</Button>
    </div>
  );
}
