import { cn } from "@/lib/utils";

export interface TimelineStage { label: string; date?: string | null }

const DAY = 86_400_000;

/** Calendar day (as UTC midnight) of a "YYYY-MM-DD" date or a timestamp, in shop time. */
function toDay(v: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return Date.parse(v);
  return Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(v)));
}
const short = (d: number) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/**
 * Job timeline drawn as a dimension string: a slash at each date, and the days
 * between written above the line. Stages without a date are skipped.
 */
export default function DimensionTimeline({
  stages, due, complete, now,
}: {
  stages: TimelineStage[];
  due?: string | null;
  complete?: boolean;
  /** Tests only. Defaults to the current time. */
  now?: string;
}) {
  const today = toDay(now || new Date().toISOString());
  const past = stages
    .filter((s): s is { label: string; date: string } => !!s.date)
    .map((s) => ({ label: s.label, day: toDay(s.date) }))
    .filter((s) => s.day <= today)
    .sort((a, b) => a.day - b.day);
  const dueDay = due ? toDay(due) : null;
  const late = dueDay !== null && dueDay < today && !complete;

  type Mark = { label: string; day: number | null; kind: "past" | "today" | "due" };
  const marks: Mark[] = past.map((p) => ({ ...p, kind: "past" as const }));
  if (!complete) {
    if (late) marks.push({ label: "Due", day: dueDay, kind: "due" });
    marks.sort((a, b) => (a.day ?? 0) - (b.day ?? 0));
    marks.push({ label: "Today", day: today, kind: "today" });
    if (!late) marks.push({ label: "Due", day: dueDay, kind: "due" });
  }
  if (marks.length < 2) return null;

  const gaps = marks.slice(0, -1).map((m, i) => {
    const next = marks[i + 1];
    return m.day !== null && next.day !== null ? Math.round((next.day - m.day) / DAY) : null;
  });
  const total = gaps.reduce<number>((s, g) => s + (g || 0), 0) || 1;
  const share = (g: number | null) => (g === null ? total * 0.3 : Math.min(Math.max(g, total * 0.14), total * 0.5));

  return (
    <section aria-label="Timeline" className="overflow-x-auto">
      <ol className="flex min-w-[760px] px-3 pt-2 pb-1">
        {marks.map((m, i) => {
          const last = i === marks.length - 1;
          const gap = gaps[i];
          const current = marks[i + 1]?.kind === "today";
          const ahead = m.kind === "today";
          const text = last || gap === null ? "" : ahead ? `${days(gap)} left` : current && late ? `${days(gap)} late` : current ? `${days(gap)} so far` : days(gap);
          return (
            <li key={m.label + i} className="flex flex-col gap-3" style={last ? { flex: "0 0 110px" } : { flex: `${share(gap)} 1 0` }}>
              <span className={cn("h-4 text-center font-blueprint text-[13px] leading-4",
                ahead ? "text-muted" : current && late ? "font-bold text-foreground" : "text-[var(--accent-lit)]", current && "font-bold")}>{text}</span>
              <span className="relative h-[18px]" aria-hidden="true">
                {!last && (
                  <span className={cn("absolute inset-x-0",
                    ahead ? "top-2 border-t-2 border-dashed border-muted/60"
                      : current ? cn("top-[7px] h-1", late ? "bg-[var(--alert)]" : "bg-[var(--accent-lit)]")
                      : "top-2 h-0.5 bg-accent")} />
                )}
                <span className={cn("absolute -left-px top-0 h-[18px] w-0.5 rotate-45", m.kind === "past" ? "bg-[var(--accent-lit)]" : "bg-foreground")} />
              </span>
              <span>
                <span className="block font-blueprint font-bold text-sm">{m.label}</span>
                <span className="mt-1 block text-muted">{m.day === null ? "No date" : short(m.day)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
