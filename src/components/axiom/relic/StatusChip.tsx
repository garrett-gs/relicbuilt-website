"use client";

import type { ReactNode } from "react";
import { useEntity } from "@/components/axiom/EntityProvider";
import { cn } from "@/lib/utils";

/**
 * draft: draft, lead · sent: sent, quoting · done: approved, active, paid ·
 * needs: needs you · alert: overdue, rejected, losing money
 */
export type StatusTone = "draft" | "sent" | "done" | "needs" | "alert";

const TONES: Record<StatusTone, string> = {
  draft: "border border-dashed border-[#83827a] text-muted",
  sent: "border border-[var(--accent-lit)] text-[var(--accent-lit)]",
  done: "border border-accent bg-accent text-[var(--on-accent)]",
  needs: "border border-foreground bg-foreground text-[#14170f]",
  alert: "border border-[var(--alert)] bg-[var(--alert)] text-white",
};

/**
 * One status chip for the RELIC skin. On any other entity it renders
 * `fallback` (the screen's own badge) so Wallflower looks exactly as before.
 */
export default function StatusChip({
  tone,
  children,
  fallback,
  className,
}: {
  tone: StatusTone;
  children: ReactNode;
  fallback: ReactNode;
  className?: string;
}) {
  const { entity } = useEntity();
  if (entity !== "relic") return <>{fallback}</>;
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap px-2 py-0.5 font-sans text-xs font-semibold leading-snug",
        TONES[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

const sentence = (s: string) => {
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Tone and label for the statuses the app stores. */
export function toneFor(status: string): { tone: StatusTone; label: string } {
  switch (status) {
    case "draft":
    case "new":
    case "lead":
      return { tone: "draft", label: status === "new" ? "Lead" : sentence(status) };
    case "sent":
    case "quoted":
    case "in_review":
    case "pending":
    case "partial":
      return { tone: status === "pending" ? "needs" : "sent", label: sentence(status) };
    case "accepted":
    case "approved":
    case "in_progress":
    case "complete":
    case "paid":
      return { tone: "done", label: status === "in_progress" ? "Active" : sentence(status) };
    case "unpaid":
      return { tone: "needs", label: "Unpaid" };
    case "rejected":
    case "overdue":
      return { tone: "alert", label: sentence(status) };
    default:
      return { tone: "draft", label: sentence(status) };
  }
}
