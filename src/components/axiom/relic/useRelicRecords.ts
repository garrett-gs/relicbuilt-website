"use client";

import { useCallback, useEffect, useState } from "react";
import { axiom } from "@/lib/axiom-supabase";
import type { CustomWorkPart, Estimate, Expense, Invoice, PurchaseOrder, TimeEntry } from "@/types/axiom";

export interface RelicRecords {
  estimates: Estimate[];
  invoices: Invoice[];
  pos: PurchaseOrder[];
  parts: CustomWorkPart[];
  times: TimeEntry[];
  expenses: Expense[];
  loading: boolean;
  reload: () => void;
}

/** Everything linked to a Relic by custom_work_id (same queries as RelicTimeline). */
export function useRelicRecords(relicId: string): RelicRecords {
  const [state, setState] = useState<Omit<RelicRecords, "reload">>({
    estimates: [], invoices: [], pos: [], parts: [], times: [], expenses: [], loading: true,
  });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      axiom.from("estimates").select("*").eq("custom_work_id", relicId).order("created_at"),
      axiom.from("invoices").select("*").eq("custom_work_id", relicId).order("created_at"),
      axiom.from("purchase_orders").select("*").eq("custom_work_id", relicId).order("created_at"),
      axiom.from("custom_work_parts").select("*").eq("custom_work_id", relicId).order("position"),
      axiom.from("time_entries").select("*").eq("custom_work_id", relicId).order("clock_in"),
      axiom.from("expenses").select("*").eq("custom_work_id", relicId).order("date"),
    ]).then(([e, i, p, prt, t, x]) => {
      if (cancelled) return;
      setState({
        estimates: (e.data as Estimate[]) || [],
        invoices: (i.data as Invoice[]) || [],
        pos: (p.data as PurchaseOrder[]) || [],
        parts: (prt.data as CustomWorkPart[]) || [],
        times: (t.data as TimeEntry[]) || [],
        expenses: (x.data as Expense[]) || [],
        loading: false,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [relicId, tick]);

  return { ...state, reload };
}

/** The Relic's own estimate: the first one that isn't a change order. */
export const primaryEstimate = (estimates: Estimate[]) =>
  estimates.find((e) => !e.change_order_for_id) || estimates[0];
