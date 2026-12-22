"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { axiom } from "@/lib/axiom-supabase";
import { Hammer } from "lucide-react";

type RelicPeek = { id: string; relic_number?: string | null; project_name?: string | null };

// Tiny cross-page cache so clicking around doesn't re-query the same Relic
// over and over. Lifetime of the tab.
const cache = new Map<string, RelicPeek>();

/**
 * Chip that labels a child record (invoice, PO, time entry, expense) with
 * the Relic it belongs to and opens the Relic detail page on click.
 * Renders null when customWorkId is missing — safe to drop in unconditionally.
 */
export default function RelicLink({
  customWorkId,
  variant = "chip",
}: {
  customWorkId: string | null | undefined;
  variant?: "chip" | "inline";
}) {
  const router = useRouter();
  const [peek, setPeek] = useState<RelicPeek | null>(
    customWorkId && cache.has(customWorkId) ? cache.get(customWorkId)! : null,
  );

  useEffect(() => {
    if (!customWorkId) return;
    if (cache.has(customWorkId)) {
      setPeek(cache.get(customWorkId)!);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await axiom
        .from("custom_work")
        .select("id,relic_number,project_name")
        .eq("id", customWorkId)
        .maybeSingle();
      if (cancelled || !data) return;
      cache.set(data.id, data as RelicPeek);
      setPeek(data as RelicPeek);
    })();
    return () => {
      cancelled = true;
    };
  }, [customWorkId]);

  if (!customWorkId) return null;
  const label = peek?.relic_number || "REL-????";
  const name = peek?.project_name || "";

  const onClick = () => router.push(`/axiom/projects?id=${customWorkId}`);

  if (variant === "inline") {
    return (
      <button
        type="button"
        onClick={onClick}
        className="text-xs text-accent hover:underline inline-flex items-center gap-1"
        title={name ? `Open ${label} · ${name}` : `Open ${label}`}
      >
        <Hammer size={11} />
        <span className="font-mono">{label}</span>
        {name && <span className="text-muted">· {name}</span>}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs inline-flex items-center gap-1.5 px-2 py-1 border border-border bg-card hover:bg-muted/10"
      title={name ? `Open ${label} · ${name}` : `Open ${label}`}
    >
      <Hammer size={12} className="text-accent" />
      <span className="font-mono">{label}</span>
      {name && <span className="text-muted truncate max-w-[180px]">· {name}</span>}
    </button>
  );
}
