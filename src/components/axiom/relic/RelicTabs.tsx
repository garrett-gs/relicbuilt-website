"use client";

import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export const RELIC_TABS = [
  { key: "overview", label: "Overview" },
  { key: "estimate", label: "Estimate" },
  { key: "proposal", label: "Proposal" },
  { key: "design", label: "Design" },
  { key: "orders", label: "Orders" },
  { key: "time", label: "Time" },
  { key: "invoices", label: "Invoices" },
  { key: "notes", label: "Notes" },
] as const;

export type RelicTab = (typeof RELIC_TABS)[number]["key"];

export const isRelicTab = (v: string | null | undefined): v is RelicTab =>
  RELIC_TABS.some((t) => t.key === v);

/** Tabs under the title block. The current one is bold with a 4px bronze bar. */
export default function RelicTabs({
  tab, onTab, addOpen, onToggleAdd,
}: {
  tab: RelicTab;
  onTab: (t: RelicTab) => void;
  addOpen: boolean;
  onToggleAdd: () => void;
}) {
  return (
    <div className="flex items-end border-b border-border bg-background">
      <div role="tablist" aria-label="Relic sections" className="flex min-w-0 flex-1 overflow-x-auto">
        {RELIC_TABS.map((t) => {
          const current = t.key === tab;
          return (
            <button
              key={t.key}
              role="tab"
              id={`relic-tab-${t.key}`}
              aria-selected={current}
              onClick={() => onTab(t.key)}
              className={cn(
                "shrink-0 border-b-4 px-5 pb-3 pt-4 font-blueprint text-[13px] transition-colors",
                current ? "border-accent font-bold text-foreground" : "border-transparent text-muted hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <button
        onClick={onToggleAdd}
        aria-expanded={addOpen}
        className={cn(
          "axiom-btn mb-2.5 ml-3 inline-flex shrink-0 items-center gap-1 px-4 py-2",
          addOpen ? "bg-accent text-[var(--on-accent)]" : "border border-[var(--accent-lit)] text-[var(--accent-lit)] hover:bg-accent hover:text-[var(--on-accent)]"
        )}
      >
        <Plus size={14} aria-hidden="true" /> Add
      </button>
    </div>
  );
}
