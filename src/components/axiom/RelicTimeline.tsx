"use client";

import { useEffect, useState } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils";
import {
  CustomWork,
  Estimate,
  Invoice,
  PurchaseOrder,
  TimeEntry,
  Expense,
  CustomWorkPart,
} from "@/types/axiom";
import { calcTotal, calcPaid, calcBalance } from "@/lib/invoice-balance";
import {
  FileText,
  Receipt,
  Hammer,
  Flag,
  CheckCircle2,
  ChevronRight,
  Package,
  Timer,
  CreditCard,
  Puzzle,
} from "lucide-react";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n || 0);

type OpenHandler = (id: string) => void;

export default function RelicTimeline({
  relic,
  onOpenEstimate,
  onOpenInvoice,
  onOpenPurchaseOrder,
  onOpenTimeEntry,
  onOpenExpense,
  onOpenPart,
}: {
  relic: CustomWork;
  onOpenEstimate?: OpenHandler;
  onOpenInvoice?: OpenHandler;
  onOpenPurchaseOrder?: OpenHandler;
  onOpenTimeEntry?: OpenHandler;
  onOpenExpense?: OpenHandler;
  onOpenPart?: OpenHandler;
}) {
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [pos, setPos] = useState<PurchaseOrder[]>([]);
  const [parts, setParts] = useState<CustomWorkPart[]>([]);
  const [times, setTimes] = useState<TimeEntry[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      const [e, i, p, prt, t, x] = await Promise.all([
        axiom.from("estimates").select("*").eq("custom_work_id", relic.id).order("created_at"),
        axiom.from("invoices").select("*").eq("custom_work_id", relic.id).order("created_at"),
        axiom.from("purchase_orders").select("*").eq("custom_work_id", relic.id).order("created_at"),
        axiom.from("custom_work_parts").select("*").eq("custom_work_id", relic.id).order("position"),
        axiom.from("time_entries").select("*").eq("custom_work_id", relic.id).order("clock_in"),
        axiom.from("expenses").select("*").eq("custom_work_id", relic.id).order("date"),
      ]);
      if (cancelled) return;
      setEstimates((e.data as Estimate[]) || []);
      setInvoices((i.data as Invoice[]) || []);
      setPos((p.data as PurchaseOrder[]) || []);
      setParts((prt.data as CustomWorkPart[]) || []);
      setTimes((t.data as TimeEntry[]) || []);
      setExpenses((x.data as Expense[]) || []);
      setLoading(false);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [relic.id]);

  const deposit = invoices.find((v) => v.invoice_type === "deposit");
  const finals = invoices.filter((v) => v.invoice_type === "final" || v.invoice_type === "standard" || !v.invoice_type);
  // If there's only one invoice total and it IS the deposit, no separate final.
  const finalInv = finals[finals.length - 1];

  const primaryEstimate = estimates.find((e) => !e.change_order_for_id) || estimates[0];
  const changeOrders = estimates.filter((e) => e.change_order_for_id);

  const hoursTotal = times.reduce((s, t) => s + (Number(t.hours) || 0), 0);
  const laborCost = times.reduce((s, t) => s + (Number(t.hours) || 0) * (Number(t.hourly_rate) || 0), 0);
  const poTotal = pos.reduce(
    (s, p) => s + (p.line_items || []).reduce((ls, li) => ls + (Number(li.quantity) || 0) * (Number(li.unit_price) || 0), 0),
    0,
  );
  const expenseTotal = expenses.reduce((s, x) => s + (Number(x.amount) || 0), 0);

  const depositState: StageState = !deposit
    ? primaryEstimate?.pay_in_full
      ? "skipped"
      : "pending"
    : calcBalance(deposit) <= 0.01
      ? "done"
      : calcPaid(deposit) > 0
        ? "active"
        : "pending";

  const estimateState: StageState = !primaryEstimate
    ? "pending"
    : primaryEstimate.proposal_status === "approved" || primaryEstimate.status === "accepted"
      ? "done"
      : "active";

  const buildStarted = relic.status === "in_progress" || relic.status === "complete" || pos.length + parts.length + times.length > 0;
  const buildState: StageState = relic.status === "complete" ? "done" : buildStarted ? "active" : "pending";

  const finalState: StageState = !finalInv
    ? relic.status === "complete"
      ? "skipped"
      : "pending"
    : calcBalance(finalInv) <= 0.01
      ? "done"
      : calcPaid(finalInv) > 0
        ? "active"
        : "pending";

  const completeState: StageState = relic.status === "complete" ? "done" : "pending";

  return (
    <div className="bg-card border border-border border-t-2 border-t-accent/30 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-foreground border-l-2 border-accent pl-3 flex items-center gap-2">
          Lifecycle
          {relic.relic_number && (
            <span className="text-xs font-mono px-1.5 py-0.5 bg-muted/20 border border-border rounded text-muted">
              {relic.relic_number}
            </span>
          )}
        </h3>
        {loading && <span className="text-xs text-muted">Loading…</span>}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
        <Stage icon={FileText} label="Estimate" state={estimateState}>
          {primaryEstimate ? (
            <Chip onClick={onOpenEstimate && (() => onOpenEstimate(primaryEstimate.id))}>
              <span className="font-mono">{primaryEstimate.estimate_number}</span>
              <span className="text-muted">{money(Number(relic.quoted_amount) || 0)}</span>
            </Chip>
          ) : (
            <Empty>No estimate linked</Empty>
          )}
          {changeOrders.map((co) => (
            <Chip key={co.id} onClick={onOpenEstimate && (() => onOpenEstimate(co.id))} dim>
              <span className="font-mono">CO · {co.estimate_number}</span>
              <span className="text-muted">
                {co.proposal_status === "approved" || co.status === "accepted" ? "accepted" : co.status}
              </span>
            </Chip>
          ))}
        </Stage>

        <Stage icon={CreditCard} label="Deposit" state={depositState}>
          {deposit ? (
            <Chip onClick={onOpenInvoice && (() => onOpenInvoice(deposit.id))}>
              <span className="font-mono">{deposit.invoice_number}</span>
              <span className="text-muted">
                {money(calcPaid(deposit))} / {money(calcTotal(deposit))}
              </span>
            </Chip>
          ) : primaryEstimate?.pay_in_full ? (
            <Empty>Paid in full — no deposit</Empty>
          ) : (
            <Empty>Not sent</Empty>
          )}
        </Stage>

        <Stage icon={Hammer} label="Build" state={buildState} wide>
          <SubCount
            icon={Package}
            label="POs"
            count={pos.length}
            meta={poTotal > 0 ? money(poTotal) : ""}
            onClick={pos[0] && onOpenPurchaseOrder ? () => onOpenPurchaseOrder(pos[0].id) : undefined}
          />
          <SubCount
            icon={Puzzle}
            label="Parts"
            count={parts.length}
            onClick={parts[0] && onOpenPart ? () => onOpenPart(parts[0].id) : undefined}
          />
          <SubCount
            icon={Timer}
            label="Hours"
            count={times.length}
            meta={hoursTotal > 0 ? `${hoursTotal.toFixed(1)}h · ${money(laborCost)}` : ""}
            onClick={times[0] && onOpenTimeEntry ? () => onOpenTimeEntry(times[0].id) : undefined}
          />
          <SubCount
            icon={Receipt}
            label="Expenses"
            count={expenses.length}
            meta={expenseTotal > 0 ? money(expenseTotal) : ""}
            onClick={expenses[0] && onOpenExpense ? () => onOpenExpense(expenses[0].id) : undefined}
          />
        </Stage>

        <Stage icon={Flag} label="Final Invoice" state={finalState}>
          {finalInv && finalInv.id !== deposit?.id ? (
            <Chip onClick={onOpenInvoice && (() => onOpenInvoice(finalInv.id))}>
              <span className="font-mono">{finalInv.invoice_number}</span>
              <span className="text-muted">
                {money(calcPaid(finalInv))} / {money(calcTotal(finalInv))}
              </span>
            </Chip>
          ) : deposit && calcBalance(deposit) > 0.01 ? (
            <Chip onClick={onOpenInvoice && (() => onOpenInvoice(deposit.id))}>
              <span className="font-mono">{deposit.invoice_number}</span>
              <span className="text-muted">balance {money(calcBalance(deposit))}</span>
            </Chip>
          ) : (
            <Empty>Not sent</Empty>
          )}
        </Stage>

        <Stage icon={CheckCircle2} label="Complete" state={completeState}>
          {relic.status === "complete" ? (
            <div className="text-xs text-muted">
              Closed{relic.updated_at ? ` · ${formatDate(relic.updated_at)}` : ""}
            </div>
          ) : (
            <Empty>Open</Empty>
          )}
        </Stage>
      </div>
    </div>
  );
}

type StageState = "pending" | "active" | "done" | "skipped";

function Stage({
  icon: Icon,
  label,
  state,
  wide,
  children,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  label: string;
  state: StageState;
  wide?: boolean;
  children?: React.ReactNode;
}) {
  const tone =
    state === "done"
      ? "border-l-accent bg-accent/5"
      : state === "active"
        ? "border-l-accent bg-card"
        : state === "skipped"
          ? "border-l-border bg-muted/5 opacity-60"
          : "border-l-border bg-card opacity-70";
  return (
    <div className={cn("border border-border border-l-4 p-2 flex flex-col gap-1.5 min-h-[76px]", tone, wide && "md:col-span-1")}>
      <div className="flex items-center gap-1.5">
        <Icon size={13} className={state === "done" || state === "active" ? "text-accent" : "text-muted"} />
        <span className="text-[10px] uppercase tracking-wider text-muted">{label}</span>
        <StatePill state={state} />
      </div>
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}

function StatePill({ state }: { state: StageState }) {
  const txt = state === "done" ? "done" : state === "active" ? "active" : state === "skipped" ? "—" : "pending";
  return (
    <span
      className={cn(
        "ml-auto text-[9px] uppercase tracking-wider px-1 py-px border",
        state === "done" && "border-accent text-accent",
        state === "active" && "border-accent/60 text-accent",
        state === "skipped" && "border-border text-muted",
        state === "pending" && "border-border text-muted",
      )}
    >
      {txt}
    </span>
  );
}

function Chip({ children, onClick, dim }: { children: React.ReactNode; onClick?: () => void; dim?: boolean }) {
  const content = (
    <div
      className={cn(
        "text-xs flex items-center justify-between gap-2 px-1.5 py-1 border border-border",
        onClick ? "hover:bg-muted/10 cursor-pointer" : "",
        dim && "opacity-70",
      )}
    >
      {children}
      {onClick && <ChevronRight size={11} className="text-muted shrink-0" />}
    </div>
  );
  return onClick ? <button onClick={onClick} className="text-left">{content}</button> : content;
}

function SubCount({
  icon: Icon,
  label,
  count,
  meta,
  onClick,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  label: string;
  count: number;
  meta?: string;
  onClick?: () => void;
}) {
  const content = (
    <div
      className={cn(
        "text-xs flex items-center gap-1.5 px-1.5 py-1 border border-border",
        count === 0 && "opacity-50",
        onClick ? "hover:bg-muted/10 cursor-pointer" : "",
      )}
    >
      <Icon size={11} className="text-muted shrink-0" />
      <span className="text-muted">{label}</span>
      <span className="ml-auto tabular-nums">{count}</span>
      {meta && <span className="text-muted">· {meta}</span>}
    </div>
  );
  return onClick && count > 0 ? (
    <button onClick={onClick} className="text-left">{content}</button>
  ) : (
    content
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="text-xs text-muted italic">{children}</div>;
}
