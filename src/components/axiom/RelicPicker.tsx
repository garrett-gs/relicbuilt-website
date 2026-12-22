"use client";

import { useEffect, useMemo, useState } from "react";
import { axiom } from "@/lib/axiom-supabase";
import { CustomWork, BusinessEntity } from "@/types/axiom";
import { Hammer, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

type RelicRow = Pick<CustomWork, "id" | "relic_number" | "project_name" | "client_name" | "status">;

/**
 * Searchable Relic picker. Scoped by entity; hides completed projects by
 * default (toggle to include). Emits the selected custom_work.id, or null
 * when the user picks the explicit "Shop / non-project" option.
 */
export default function RelicPicker({
  entity,
  value,
  onChange,
  required,
  allowNone = true,
  noneLabel = "Shop / non-project",
  label = "Relic",
}: {
  entity: BusinessEntity;
  value: string | null;
  onChange: (id: string | null) => void;
  required?: boolean;
  allowNone?: boolean;
  noneLabel?: string;
  label?: string;
}) {
  const [relics, setRelics] = useState<RelicRow[]>([]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [showComplete, setShowComplete] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await axiom
        .from("custom_work")
        .select("id,relic_number,project_name,client_name,status")
        .eq("entity", entity)
        .order("created_at", { ascending: false })
        .limit(300);
      if (!cancelled && data) setRelics(data as RelicRow[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [entity]);

  const selected = value ? relics.find((r) => r.id === value) || null : null;

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return relics
      .filter((r) => (showComplete ? true : r.status !== "complete"))
      .filter((r) => {
        if (!term) return true;
        return (
          (r.relic_number || "").toLowerCase().includes(term) ||
          (r.project_name || "").toLowerCase().includes(term) ||
          (r.client_name || "").toLowerCase().includes(term)
        );
      })
      .slice(0, 50);
  }, [relics, q, showComplete]);

  return (
    <div>
      <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
        {label}
        {required && " *"}
      </label>

      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn(
            "w-full bg-card border px-4 py-3 text-sm text-left flex items-center gap-2 focus:outline-none focus:border-accent",
            required && !value ? "border-red-500/40" : "border-border",
          )}
        >
          <Hammer size={14} className="text-muted shrink-0" />
          {selected ? (
            <span className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-xs">{selected.relic_number || "REL-????"}</span>
              <span className="text-muted truncate">{selected.project_name}</span>
            </span>
          ) : value === null && !required ? (
            <span className="text-muted">{noneLabel}</span>
          ) : (
            <span className="text-muted">Select a Relic…</span>
          )}
          <span className="ml-auto text-xs text-muted">Change</span>
        </button>
      )}

      {open && (
        <div className="border border-border bg-card">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
            <Search size={14} className="text-muted" />
            <input
              autoFocus
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by REL-####, project, or client…"
              className="flex-1 bg-transparent text-sm focus:outline-none"
            />
            <button type="button" onClick={() => setOpen(false)} className="text-muted hover:text-foreground">
              <X size={14} />
            </button>
          </div>
          <div className="px-3 py-1.5 border-b border-border flex items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={showComplete}
                onChange={(e) => setShowComplete(e.target.checked)}
                className="accent-accent"
              />
              Include completed
            </label>
            <span className="ml-auto text-muted">{filtered.length} shown</span>
          </div>
          <div className="max-h-[280px] overflow-y-auto">
            {allowNone && (
              <button
                type="button"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-xs italic text-muted hover:bg-muted/10 border-b border-border"
              >
                {noneLabel}
              </button>
            )}
            {filtered.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  onChange(r.id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full text-left px-3 py-2 text-sm hover:bg-muted/10 border-b border-border/50 flex items-center gap-2",
                  value === r.id && "bg-accent/10",
                )}
              >
                <span className="font-mono text-xs text-muted shrink-0">{r.relic_number || "REL-????"}</span>
                <span className="truncate">{r.project_name}</span>
                {r.client_name && <span className="text-xs text-muted truncate">· {r.client_name}</span>}
                <span className="ml-auto text-[10px] uppercase tracking-wider text-muted">{r.status}</span>
              </button>
            ))}
            {filtered.length === 0 && (
              <p className="px-3 py-4 text-center text-xs text-muted">No matches.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
