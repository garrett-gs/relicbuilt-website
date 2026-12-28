// ── Projects / Custom Work ──────────────────────────────────

export interface ProposalHighlight {
  title: string;
  body: string;
  included?: boolean;
}

export interface ProposalScope {
  body: string;
  included?: boolean;
}

export interface ProposalScheduleItem {
  phase: string; // e.g. "Design & approval", "Fabrication", "Delivery"
  timing: string; // free text, e.g. "1–2 weeks", "By Aug 30"
}

export interface ProposalSchedule {
  items: ProposalScheduleItem[];
  included?: boolean;
}

export interface ProposalDocument {
  name: string; // display/file name
  url: string;  // public storage URL
}

export interface ProposalCostItem {
  description: string;
  cost: number;
}

export interface ProposalCostSection {
  items: ProposalCostItem[];
  show_total?: boolean;
  deposit_amount?: number;
  included?: boolean;
}

// ── Project Checklist ────────────────────────────────────────

export interface ChecklistItem {
  id: string;
  label: string;
  completed: boolean;
  type?: string;
}

export interface ChecklistGroup {
  id: string;
  label: string;
  items: ChecklistItem[];
}

export interface ChecklistStep {
  id: string;
  label: string;
  completed: boolean;
}

export interface ChecklistSection {
  id: string;
  title: string;
  groups: ChecklistGroup[];
  steps: ChecklistStep[];
}

export interface ProjectChecklist {
  sections: ChecklistSection[];
}

// ── Custom Work ──────────────────────────────────────────────

// Which business a record belongs to. Defaults to Wallflower RELIC; "relic"
// is the separate, access-gated entity. See migration v29.
export type BusinessEntity = "wallflower_relic" | "relic";

export interface CustomWork {
  id: string;
  entity?: BusinessEntity;
  // Human-facing Relic identifier, REL-#### (e.g. REL-1042). Assigned at
  // creation. The record is surfaced in the UI as a "Relic"; the table name
  // stays custom_work (UI-labels-first).
  relic_number?: string;
  project_name: string;
  client_name: string;
  client_email: string;
  client_phone?: string;
  customer_id?: string;
  company_id?: string;
  company_name?: string;
  master_project_id?: string;
  // Iteration chain: when this build is a repeat of an earlier one, points at
  // the prior custom_work.id. Walked to compare cost/labor across rebuilds in
  // the Project Library.
  previous_build_id?: string;
  project_description?: string;
  budget_range?: string;
  timeline?: string;
  status: "new" | "in_review" | "quoted" | "accepted" | "in_progress" | "complete";
  internal_notes?: string;
  // Postmortem written at close-out — what changed, what to do differently
  // next build. Surfaced in the Project Library.
  postmortem?: string;
  // Wallflower builds are paid in Nexus (not Axiom). When Nexus reports a
  // payment (the build-paid webhook), these capture it so Projects can show a
  // "Paid"/"Deposit paid" badge. milestone: "deposit" | "balance" | "paid_in_full".
  nexus_paid_at?: string;
  nexus_paid_milestone?: string;
  quoted_amount: number;
  unit_count?: number;
  actual_cost: number;
  materials: Material[];
  labor_log: LaborEntry[];
  punch_list?: ProjectPunchItem[];
  start_date?: string;
  due_date?: string;
  // Actual production dates — set when the build really starts and finishes.
  // Filling actual_start moves the WR Hub WO to "In production" and fires
  // build.scheduled to Nexus; filling actual_end moves it to Complete and
  // fires build.complete. start_date / due_date above stay as planning dates.
  actual_start?: string;
  actual_end?: string;
  image_url?: string;
  inspiration_images: string[];
  folder_url?: string;
  proposal_highlights?: ProposalHighlight[];
  proposal_scope?: ProposalScope;
  proposal_cost_section?: ProposalCostSection;
  proposal_images?: string[];
  proposal_images_included?: boolean;
  proposal_cover_image_url?: string;
  proposal_final_drawing_url?: string;
  proposal_schedule?: ProposalSchedule;
  proposal_documents?: ProposalDocument[];
  proposal_notes?: string;
  proposal_terms?: string;
  // A per-proposal specialty amendment (e.g. "Delivery, Crane Lift & Installation
  // amendment"). Rendered on the client-facing page directly above the Approve
  // CTA so it's part of what they're signing on.
  proposal_amendment?: string;
  proposal_deposit_percent?: number;
  proposal_sent_at?: string;
  proposal_expires_at?: string;
  proposal_token?: string;
  proposal_status?: "draft" | "sent" | "approved" | "declined";
  proposal_approved_at?: string;
  // Set when the client clicks "Request Changes" on the approve page.
  proposal_declined_at?: string;
  proposal_decline_reason?: string;
  // Append-only sales communication log — phone calls, emails, visits.
  // Lived on the Estimate before Phase 2; now owned by the Relic so the
  // estimate stays purely financial.
  sales_notes?: SalesNote[];
  portal_enabled: boolean;
  portal_token?: string;
  portal_stage: PortalStage;
  checklist?: ProjectChecklist;
  created_at: string;
  updated_at: string;
}

export type PortalStage =
  | "consultation"
  | "design"
  | "approval"
  | "fabrication"
  | "finishing"
  | "delivery";

export interface Material {
  description: string;
  vendor: string;
  cost: number;
  receipt_id?: string;
  inventory_item_id?: string;
  quantity?: number;
  unit_cost?: number;
  allocated_by?: string;
}

export interface LaborEntry {
  date: string;
  description?: string;
  // Clock in/out times ("HH:MM", local to the entry's date). Optional — when
  // both are set, `hours` is auto-computed from them (overnight-aware). Entries
  // logged as a net figure leave these blank and keep hours as the source.
  clock_in?: string;
  clock_out?: string;
  hours: number;
  rate: number;
  cost: number;
  // "timeclock" for entries pushed here by the clock-in/out or manual-entry
  // flow; absent for rows added directly on the project. Used to decide whether
  // a hand-edit should leave an audit note.
  source?: string;
  // Set true once a timeclock-sourced entry is hand-edited on the project;
  // `notes` then records what it was originally clocked at.
  edited?: boolean;
  notes?: string;
  tasks?: string[];
  // Links this labor-log row back to the time_entry it came from, so an admin
  // edit/delete in Crew → Time Logs can reconcile the exact row (not a fuzzy
  // match). Absent on legacy rows and on hand-entered project labor.
  time_entry_id?: string;
}

// ── Receipts ─────────────────────────────────────────────────

export interface ReceiptLineItem {
  description: string;
  qty: number;
  unit_price: number;
  total: number;
}

export interface Receipt {
  id: string;
  image_url?: string;
  vendor?: string;
  receipt_date?: string;
  total?: number;
  line_items: ReceiptLineItem[];
  project_id?: string;
  project_name?: string;
  purchase_order_id?: string;
  notes?: string;
  created_at: string;
}

// ── Tasks ───────────────────────────────────────────────────

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: "todo" | "in_progress" | "done";
  priority: "high" | "medium" | "low";
  assignee?: string;
  due_date?: string;
  comments: TaskComment[];
  custom_work_id?: string;
  // Set when a task was mirrored from a lead follow-up; lets the lead-page
  // handlers find and update the corresponding task row when the follow-up
  // is toggled complete or removed.
  lead_id?: string;
  lead_followup_id?: string;
  created_at: string;
  updated_at: string;
}

export interface TaskComment {
  text: string;
  author?: string;
  created_at: string;
}

// ── Customers ───────────────────────────────────────────────

export interface Customer {
  id: string;
  entity?: BusinessEntity;
  name: string;
  email?: string;
  phone?: string;
  type: "Individual" | "Business" | "Contact";
  title?: string;
  address?: string;
  website?: string;
  industry?: string;
  status: "active" | "inactive" | "prospect";
  // The shop's own business as a customer (e.g. Wallflower RELIC). Internal
  // builds skip the client proposal/sign-off package, price at cost (no
  // markup), and push to Nexus as project spend only.
  internal?: boolean;
  notes: CustomerNote[];
  company_id?: string;
  company_name?: string;
  created_at: string;
  updated_at: string;
}

export interface CustomerNote {
  text: string;
  created_at: string;
}

// ── Master Projects ─────────────────────────────────────────

export interface MasterProject {
  id: string;
  entity?: BusinessEntity;
  name: string;
  client_name?: string;
  customer_id?: string;
  site_address?: string;
  description?: string;
  status?: "active" | "complete" | "archived";
  // Actual billing for the whole grouped job (entered by hand, since the event
  // is often invoiced outside Axiom). When charged_amount is set, the P&L uses
  // net sales (charged − tax); otherwise it falls back to the quoted total.
  charged_amount?: number | null;
  tax_collected?: number | null;
  // Combined "master proposal" — one proposal/signature covering every build
  // grouped under this master. The token is the client's access link, same
  // shape as a single estimate's proposal_token.
  proposal_token?: string | null;
  proposal_status?: "draft" | "sent" | "approved" | null;
  proposal_sent_at?: string | null;
  proposal_expires_at?: string | null;
  proposal_approved_at?: string | null;
  proposal_signed_by?: string | null;
  created_at: string;
  updated_at: string;
}

// ── Notes ───────────────────────────────────────────────────

export interface Note {
  id: string;
  entity?: BusinessEntity;
  title?: string;
  body?: string;
  shared?: boolean;        // also visible on the other Axiom side
  customer_id?: string;    // optional link to a client
  custom_work_id?: string; // optional link to a build/project
  estimate_id?: string;    // optional link to a quote/estimate (v52)
  work_order_id?: string;  // optional link to a work order (v52)
  created_by?: string;
  created_at: string;
  updated_at: string;
}

// ── Companies ───────────────────────────────────────────────

export interface Company {
  id: string;
  entity?: BusinessEntity;
  name: string;
  address?: string;
  industry?: string;
  phone?: string;
  website?: string;
  // The shop's own business as a company (e.g. Wallflower RELIC). Mirrors the
  // Customer `internal` flag for the Companies list.
  internal?: boolean;
  portal_token?: string;
  portal_enabled?: boolean;
  created_at: string;
  updated_at: string;
}

// ── Estimates ───────────────────────────────────────────────

export interface EstimateLineItem {
  item_number: string;
  description: string;
  quantity: number;
  unit_price: number;
  unit: string;
}

export interface EstimateLaborItem {
  description: string;
  hours: number;
  rate: number;
  cost: number;
}

export interface Estimate {
  id: string;
  entity?: BusinessEntity;
  estimate_number: string;
  project_name?: string;
  custom_work_id?: string;
  master_project_id?: string;
  customer_id?: string;
  vendor_id?: string;
  vendor_name?: string;
  client_name?: string;
  client_email?: string;
  client_phone?: string;
  // Job-site address for the proposal's Project block. When
  // site_same_as_client is true (default), the proposal uses the client's
  // address instead; when false, site_address is shown.
  site_address?: string;
  site_same_as_client?: boolean;
  // Tentative build window for planning — lets an unapproved estimate show on
  // the Build Calendar before it becomes a project.
  start_date?: string;
  due_date?: string;
  status: "draft" | "sent" | "accepted" | "rejected";
  line_items: EstimateLineItem[];
  labor_items: EstimateLaborItem[];
  markup_percent: number;
  // Flat +/- dollar amount applied after markup — an internal lever to round
  // the total to a clean number. Never shown as its own line to the client.
  adjustment?: number;
  unit_count?: number;
  notes?: string;
  images?: string[];
  // Append-only timestamped sales communication log — phone calls, emails,
  // visits, anything worth recording for context on this estimate.
  sales_notes?: SalesNote[];
  chat_history?: { role: "user" | "assistant"; content: string }[];
  // Proposal — moved from CustomWork. Lets us send a proposal directly
  // from the estimate; only on client acceptance does it become a project.
  proposal_highlights?: ProposalHighlight[];
  proposal_scope?: ProposalScope;
  proposal_cost_section?: ProposalCostSection;
  proposal_images?: string[];
  proposal_images_included?: boolean;
  // URL of the cover image — renders as a full-page hero on page 1
  // of the proposal PDF with project + client name beneath
  proposal_cover_image_url?: string;
  // Design-proposal enrichment: the final build drawing (image URL) and an
  // optional phase/timing schedule.
  proposal_final_drawing_url?: string;
  proposal_schedule?: ProposalSchedule;
  // Client-facing attachments on the proposal (PDFs, spec sheets, etc.).
  proposal_documents?: ProposalDocument[];
  proposal_token?: string;
  // "declined" = the client rejected this build in a combined master proposal;
  // it drops out of the proposal and comes back to the shop to revise.
  proposal_status?: "draft" | "sent" | "approved" | "declined";
  proposal_sent_at?: string;
  proposal_approved_at?: string;
  proposal_signed_by?: string;
  proposal_declined_at?: string;
  proposal_decline_reason?: string;
  // 30 days from proposal_sent_at — also serves as the deposit due date
  // once the client accepts.
  proposal_expires_at?: string;
  // Override the business default deposit % for this specific estimate.
  // Falls back to settings.deposit_percent when null.
  deposit_percent?: number;
  // When true, the proposal shows "Paid in Full" terms — no deposit row,
  // no balance row, and acceptance creates a single full-amount invoice.
  // Overrides deposit_percent for display purposes when on.
  pay_in_full?: boolean;
  // Set when the deposit invoice is marked paid. The custom_work
  // project is created at this moment, not at proposal acceptance.
  deposit_paid_at?: string;
  // If set, this estimate is a CHANGE ORDER for an existing project,
  // not a brand-new project. On acceptance/payment, no new custom_work
  // is created — the change order is associated with this existing one.
  change_order_for_id?: string;
  created_at: string;
  updated_at: string;
}

export interface SalesNote {
  text: string;
  author?: string;
  created_at: string;
}

// ── Invoices ────────────────────────────────────────────────

export interface InvoiceLineItem {
  category: string;
  description: string;
  quantity: number;
  unit_price: number;
}

export interface Invoice {
  id: string;
  entity?: BusinessEntity;
  invoice_number: string;
  custom_work_id?: string;
  estimate_id?: string;
  client_name: string;
  client_email?: string;
  client_phone?: string;
  description?: string;
  reference_number?: string;
  issued_date?: string;
  due_date?: string;
  subtotal: number;
  delivery_fee: number;
  discount: number;
  tax_rate: number;
  line_items?: InvoiceLineItem[];
  payments: Payment[];
  status: "unpaid" | "partial" | "paid";
  notes?: string;
  reminders_sent: number;
  last_reminder_sent?: string;
  next_reminder_date?: string;
  // Late-fee accrual. late_fee_apr = 0.18 means 18%/yr, accruing daily (simple
  // interest) on the outstanding balance once past due, from late_fee_start
  // (falls back to due_date). When set, the reminder cron also duns daily.
  late_fee_apr?: number | null;
  late_fee_start?: string | null;
  // Amount due up front (the deposit). The invoice total is always the full
  // project amount; the deposit is recorded as a payment against it and the
  // balance stays on the same invoice. null/absent ⇒ full total due now (100%).
  deposit_amount?: number;
  invoice_type?: "standard" | "deposit" | "final" | "full";
  created_at: string;
  updated_at: string;
}

export interface Payment {
  amount: number;
  method: string;
  date: string;
  note?: string;
  ref?: string;
  created_at: string;
}

// ── Vendors ─────────────────────────────────────────────────

export interface Vendor {
  id: string;
  name: string;
  contact_name?: string;
  email?: string;
  phone?: string;
  address?: string;
  website?: string;
  notes?: string;
  status: "active" | "inactive";
  created_at: string;
}

export interface CatalogItem {
  id: string;
  vendor_id: string;
  item_number?: string;
  description: string;
  unit_price: number;
  unit: string;
  category?: string;
  active: boolean;
  created_at: string;
}

// ── Purchase Orders ─────────────────────────────────────────

export interface POLineItem {
  item_number?: string;
  description: string;
  // Free-text spec for THIS order only (e.g. "S3S, straight-line rip, 13/16
  // thick"). Not written back to inventory — keeps one catalog product from
  // fanning out into dozens of near-duplicate SKUs.
  details?: string;
  quantity: number;
  unit_price: number;
  unit: string;
}

export interface PurchaseOrder {
  id: string;
  entity?: BusinessEntity;
  po_number: string;
  vendor_name: string;
  vendor_id?: string;
  item_description?: string;
  purchase_url?: string;
  quantity: number;
  unit_price: number;
  line_items: POLineItem[];
  notes?: string;
  // Sidemark / customer reference number that travels with the goods —
  // shown prominently on the supplier-facing PO so anything that ships
  // can be tagged or staged correctly on the vendor's side.
  sidemark?: string;
  custom_work_id?: string;
  work_order_id?: string;
  status: "pending" | "approved" | "rejected";
  received_at?: string;
  need_by_date?: string;
  delivery_method?: "pickup" | "will_call" | "ship";
  delivery_date?: string;
  ship_to_address?: string;
  attachments: string[];
  approved_by?: string;
  approved_at?: string;
  created_at: string;
}

// ── Expenses ────────────────────────────────────────────────

export interface Expense {
  id: string;
  entity?: BusinessEntity;
  date: string;
  description?: string;
  amount: number;
  category?: string;
  custom_work_id?: string;
  vendor_name?: string;
  receipt_url?: string;
  notes?: string;
  created_at: string;
}

// ── Portal ──────────────────────────────────────────────────

export interface BuildFile {
  id: string;
  custom_work_id: string;
  file_url: string;
  file_name?: string;
  file_type?: string;
  label?: string;
  uploaded_by?: string;
  created_at: string;
}

export interface BuildComment {
  id: string;
  custom_work_id: string;
  author: string;
  body: string;
  is_change_request: boolean;
  image_url?: string;
  created_at: string;
}

export interface ApprovalRequest {
  id: string;
  custom_work_id: string;
  description?: string;
  status: "pending" | "approved" | "rejected";
  client_notes?: string;
  images?: string[];
  response_images?: string[];
  responded_at?: string;
  created_at: string;
}

// ── Wallflower Work Orders ──────────────────────────────────

export interface WallflowerWorkOrder {
  id: string;
  item_name: string;
  item_source: "inventory" | "custom";
  // Intake category. "quote_request" = a custom price request: build an estimate,
  // send the price, and if accepted it becomes a custom build (project).
  // "work_order" = work on existing inventory (repair, paint, alteration),
  // executed on the board. Defaults to "work_order" at the DB level.
  request_type: "quote_request" | "work_order";
  // Who it's for, from the Nexus quote/order. Carried into the estimate (and on
  // through proposal → project → invoice) when the request is priced.
  client_name?: string | null;
  client_email?: string | null;
  client_phone?: string | null;
  client_company?: string | null;
  event_date?: string | null;
  venue?: string | null;
  occasion?: string | null;
  work_type: string;
  scope: string;
  assigned_to?: string;
  deadline?: string;
  status: "pending" | "accepted" | "in_progress" | "estimated" | "complete" | "cancelled";
  description?: string;
  quantity: number;
  // Billing posture set on the Nexus side. "maintenance" = do the work for
  // cost-tracking only, never produce a customer-facing price. Defaults to
  // "billable" when Nexus omits it.
  billing_type?: "billable" | "maintenance";
  estimate_id?: string;
  notes?: string;
  images?: string[];
  submitted_by?: string;
  // Inbound from Wallflower's send-to-RELIC payload (read-only on our side).
  // item_image_url is the item photo; reference_images are inspiration shots.
  item_image_url?: string;
  reference_images?: { url: string; name?: string; uploaded_at?: string }[];
  // Optional reference to a Nexus order/quote this work order relates to.
  nexus_ref?: NexusRef | null;
  // Wallflower/Nexus-side human number for this order. For internal (Nexus-fed)
  // work this becomes the Axiom estimate identity, kept end-to-end so Nexus sees
  // its own number return. Absent on work created directly in Axiom.
  wallflower_order_number?: string | null;
  // Nexus 2.0 handoff fields. See supabase/axiom-migration-v56.sql for the
  // rationale and lifecycle details.
  nexus_id?: string | null;
  source?: "nexus" | "nexus2" | null;
  origin?: "quote" | "inventory" | "builds_page" | null;
  size_text?: string | null;
  add_to_inventory?: boolean;
  inventory_category?: string | null;
  repair_of?: { nexus_item_id: string; name: string } | null;
  more_of?: { nexus_item_id: string; name: string } | null;
  event_ref?: {
    nexus_event_id?: string;
    title?: string;
    event_number?: string;
    event_date?: string;
    venue?: string;
    occasion?: string;
  } | null;
  // Record-only labor bill derived from logged hours × the flat shop rate.
  // No pay rail — a reference document for the internal client. See LaborBill.
  labor_bill?: LaborBill | null;
  // Time & material tracking, mirroring custom_work (see migration v28).
  // materials/labor_log are JSONB arrays; actual_cost is the rolled-up total
  // (materials + labor); active_clock holds an in-progress clock between a
  // clock-in and clock-out.
  materials?: Material[];
  labor_log?: LaborEntry[];
  actual_cost?: number;
  active_clock?: { member_name: string; hourly_rate: number; clock_in: string } | null;
  created_at: string;
  updated_at: string;
}

export interface NexusRef {
  type: "order" | "quote";
  id: string;
  number: string;
  client_name?: string;
  event_date?: string;
}

// Record-only labor bill for an internal-client work order: logged hours at the
// flat shop rate, numbered as a child of the order (e.g. WF-8832-L1). There is
// no pay button — it's a reference the internal client (Wallflower) carries back
// to their own customer, not a billable Axiom invoice.
export interface LaborBill {
  /** Child number derived from the order's Nexus number, e.g. "WF-8832-L1". */
  number: string;
  /** Total logged hours rolled into this bill. */
  hours: number;
  /** Flat shop rate ($/hr) applied, captured at generation time. */
  rate: number;
  /** hours × rate. */
  total: number;
  created_at: string;
  created_by?: string;
}

// ── Activity ────────────────────────────────────────────────

export interface ActivityEntry {
  id: string;
  action: string;
  entity: string;
  entity_id?: string;
  label: string;
  user_name?: string;
  meta: Record<string, unknown>;
  created_at: string;
}

// ── Settings ────────────────────────────────────────────────

// ── Brand logo library + per-placement assignment ──────────────
// A business can load a few logos (e.g. a horizontal wordmark for documents, a
// square emblem for tight spots) and choose which one — and at what size —
// prints on each document/email. Per-entity: Wallflower stores this in
// settings.branding; Relic in relic_profile.branding. When a placement has no
// assignment, templates fall back to the single `logo_url` then their built-in
// default, so existing rows render exactly as before.
export interface BrandLogo {
  id: string;        // stable id (crypto.randomUUID)
  url: string;       // absolute or app-root URL (same bucket as logo_url uploads)
  label: string;     // user-facing name, e.g. "RELIC wordmark", "Shield"
}

// Where a logo can be placed. Keep in sync with LOGO_PLACEMENTS in entity-profile.
export type LogoPlacement = "po" | "invoice" | "proposal" | "email";

export interface LogoAssignment {
  logo_id?: string;  // which library logo (empty → use the default logo_url)
  width?: number;    // render width in px (empty → the placement's default)
}

export interface BrandingConfig {
  logos?: BrandLogo[];
  assignments?: Partial<Record<LogoPlacement, LogoAssignment>>;
}

// Back-of-house identity for the one internal client (e.g. Wallflower RELIC).
// Relic is the builder, but the internal client's own end-customer sees their
// brand: this holds the name + logo placed on the branded build document, and
// the flat shop rate used for record-only labor bills. One per workspace.
export interface InternalClientProfile {
  /** Display name on the end-customer document, e.g. "Wallflower RELIC". */
  name?: string;
  /** Horizontal logo URL (branding bucket) placed on the branded build doc. */
  logo_url?: string;
  /** Flat shop labor rate in dollars/hour for record-only labor bills. */
  labor_rate?: number;
}

// Relic entity's business identity (Phase 2). Wallflower RELIC keeps using the
// biz_* fields on Settings; this JSONB blob holds Relic's separate branding for
// invoices/POs/proposals and outbound email.
export interface RelicProfile {
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  website?: string;
  logo_url?: string;
  /** Square-ish logo shown in the Axiom sidebar header (distinct from the
   *  horizontal logo_url used on documents). Falls back to the emblem. */
  app_logo_url?: string;
  footer?: string;
  from_name?: string;
  from_email?: string;
  /** Venmo username (with or without the leading @) shown as a payment option
   *  on the public Pay page. Empty → Venmo isn't offered for this entity. */
  venmo_handle?: string;
  accent_color?: string;
  terms?: string;
  /** Logo library + per-document assignments for this (Relic) entity. */
  branding?: BrandingConfig;
  /** Whether this (RELIC) workspace is connected to a Nexus rental side. */
  nexus_connected?: boolean;
  /** Whether this (RELIC) workspace has the internal-client capability on —
   *  lets one client be billed at cost with work orders + the Nexus bridge.
   *  Admin-toggleable; falls back to the INTERNAL_CLIENT_ENABLED env (off). */
  internal_client_enabled?: boolean;
  /** Back-of-house identity (name/logo/flat labor rate) for this (RELIC)
   *  workspace's one internal client. Branded docs + labor bills read this. */
  internal_client_profile?: InternalClientProfile;
}

export interface Settings {
  id: string;
  biz_name: string;
  biz_email?: string;
  biz_phone?: string;
  biz_address?: string;
  biz_city?: string;
  biz_state?: string;
  biz_zip?: string;
  biz_website?: string;
  /** Venmo username (with or without the leading @) shown as a payment option
   *  on the public Pay page. Empty → Venmo isn't offered for this entity. */
  venmo_handle?: string;
  /** Whether this (default/Wallflower) workspace is connected to a Nexus
   *  rental side. Admin-toggleable; falls back to the NEXUS_CONNECTED env. */
  nexus_connected?: boolean;
  /** Whether this (default/Wallflower) workspace has the internal-client
   *  capability on — lets one client be billed at cost with work orders + the
   *  Nexus bridge. Admin-toggleable; falls back to INTERNAL_CLIENT_ENABLED (off). */
  internal_client_enabled?: boolean;
  /** Back-of-house identity (name/logo/flat labor rate) for this (default/
   *  Wallflower) workspace's one internal client. */
  internal_client_profile?: InternalClientProfile | null;
  logo_url?: string;
  /** Dormant: former per-entity sidebar logo (sidebar now shows the Axiom
   *  product mark). Kept so existing rows don't error. */
  app_logo_url?: string;
  accent_color: string;
  terms_text?: string;
  deposit_percent: number;
  balance_due_days: number;
  invoice_send_days: number;
  reminder_interval_days: number;
  team_members: TeamMember[];
  categories: string[];
  inventory_locations: string[];
  delivery_addresses?: SavedAddress[];
  receipts_pin?: string;
  /** Logo library + per-document assignments for the default (Wallflower) entity. */
  branding?: BrandingConfig | null;
  relic_profile?: RelicProfile | null;
  created_at: string;
}

export interface SavedAddress {
  label: string;
  address: string;
}

export interface TeamMember {
  name: string;
  email: string;
  phone?: string;
  role: "superadmin" | "admin" | "manager" | "staff";
  // Grants access to the separate "Relic" business entity. Superadmins always
  // have access; for everyone else this must be toggled on (Phase 1: UI-gated).
  relic_access?: boolean;
  hourly_rate: number;
  pin?: string;
  color?: string;
  notifications?: {
    portal_updates?: boolean;
  };
}

// ── Shopping Lists ──────────────────────────────────────────

export interface ShoppingItem {
  id: string;
  text: string;
  purchased: boolean;
  purchased_at?: string;
  created_at: string;
}

export interface ShoppingList {
  id: string;
  name: string;
  items: ShoppingItem[];
  created_at: string;
  updated_at: string;
}

// ── Project Punch List ──────────────────────────────────────
// Per-project to-do items shown on the Tracker page's Projects tab.
// Stored as a jsonb array on the custom_work row.

export interface ProjectPunchItem {
  id: string;
  text: string;
  completed: boolean;
  completed_at?: string;
  created_at: string;
}

// ── Product Catalog ─────────────────────────────────────────
// Reusable product templates for repeat-client work (e.g. Wallflower
// Relic). A Catalog groups products; each Product has full estimator-
// style cost breakdown plus a documents bucket.

export interface ProductMaterial {
  id: string;
  description: string;
  quantity: number;
  unit: string;             // "ea", "ft", "sq ft", "lf", etc.
  unit_cost: number;
  notes?: string;
  // When set, this row is linked to a row in inventory_items. Future
  // price-sync features will use this to pull the latest unit_cost or
  // push a manual edit back to inventory.
  inventory_item_id?: string;
}

export interface ProductPart {
  id: string;
  description: string;
  quantity: number;
  source?: string;          // vendor or "in-house"
  cost?: number;            // optional per-part cost
  notes?: string;
}

export interface ProductLaborItem {
  id: string;
  description: string;      // "Fabrication", "Finishing", etc.
  hours: number;
  rate: number;
}

export interface ProductDocument {
  id: string;
  name: string;
  url: string;
  kind: "upload" | "link";  // "upload" stored in portal-images, "link" external
  size_bytes?: number;
  uploaded_at: string;
}

export interface ProductCatalog {
  id: string;
  name: string;
  client_name?: string;
  customer_id?: string;
  company_id?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  catalog_id: string;
  name: string;
  sku?: string;
  description?: string;
  image_url?: string;
  materials: ProductMaterial[];
  parts: ProductPart[];
  labor_items: ProductLaborItem[];
  markup_percent: number;
  documents: ProductDocument[];
  notes?: string;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

// ── Time Entries ────────────────────────────────────────────

export interface TimeEntry {
  id: string;
  member_name: string;
  custom_work_id?: string;
  // Set when the time entry was clocked against a Catalog product instead
  // of a project. custom_work_id stays null in that case; the project_name
  // string is filled with the product's display name so existing reports
  // and lists keep working without a join.
  product_id?: string;
  project_name?: string;
  clock_in: string;
  clock_out?: string;
  hours?: number;
  hourly_rate: number;
  tasks?: string[];
  notes?: string;
  // Admin sign-off (Crew → Time Logs). An entry is "approved" once a manager
  // has confirmed the times are accurate; editing an approved entry clears it.
  approved?: boolean;
  approved_by?: string;
  approved_at?: string;
  created_at: string;
}

// ── Inventory ──────────────────────────────────────────────────

export interface InventoryCategory {
  id: string;
  name: string;
  description?: string;
  subcategories: string[];
  color: string;
  sort_order: number;
  created_at: string;
}

export interface InventoryItem {
  id: string;
  catalog_item_id?: string;
  vendor_id?: string;
  category_id?: string;
  item_number?: string;
  description: string;
  unit: string;
  unit_cost: number;
  quantity_on_hand: number;
  min_stock_level: number;
  location?: string;
  notes?: string;
  active: boolean;
  created_at: string;
  updated_at: string;
  // joined
  vendor_name?: string;
  category_name?: string;
  category_color?: string;
}

export interface InventoryTransaction {
  id: string;
  inventory_item_id: string;
  type: "in" | "out" | "adjustment";
  quantity: number;
  unit_cost: number;
  custom_work_id?: string;
  notes?: string;
  date: string;
  created_by?: string;
  created_at: string;
  // joined
  item_description?: string;
  project_name?: string;
}

// ── Axiom Navigation ────────────────────────────────────────

export type AxiomPage =
  | "dashboard"
  | "projects"
  | "tasks"
  | "customers"
  | "invoices"
  | "purchase-orders"
  | "expenses"
  | "calendar"
  | "activity"
  | "settings";

// A parametric part saved against a Custom Work project. `spec` is the
// generator input and `generator_version` is stamped at export so a
// later change to solve() doesn't silently re-solve old rows to
// different geometry than what was actually cut.
export interface CustomWorkPart {
  id: string;
  custom_work_id: string;
  generator_id: string;
  generator_version: number;
  spec: Record<string, string | number>;
  label?: string;
  position: number;
  created_at: string;
  updated_at: string;
}
