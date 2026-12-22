/**
 * What applying a Claude-drafted estimate would change, so it can be shown
 * before Apply. Lines are matched by description (case and spacing ignored).
 */

export interface DiffLine { description: string; quantity?: number; unit_price?: number; unit?: string }
export interface DiffLabor { description: string; hours?: number; rate?: number; cost?: number }

export interface EstimateShape {
  line_items: DiffLine[];
  labor_items: DiffLabor[];
  markup_percent: number;
  adjustment?: number;
}

export type Change =
  | { kind: "added"; group: "material" | "labor"; description: string; detail: string }
  | { kind: "removed"; group: "material" | "labor"; description: string; detail: string }
  | { kind: "changed"; group: "material" | "labor"; description: string; detail: string };

export interface EstimateDiff {
  changes: Change[];
  markup: { from: number; to: number } | null;
  total: { from: number; to: number };
}

const key = (s: string) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
const num = (n: number | undefined) => Number(n) || 0;

/** Same formula as the estimate editor's calcTotals. */
export function estimateTotal(e: EstimateShape): number {
  const materials = e.line_items.reduce((s, li) => s + num(li.quantity) * num(li.unit_price), 0);
  const labor = e.labor_items.reduce((s, l) => s + num(l.cost), 0);
  const sub = materials + labor;
  return sub + sub * (num(e.markup_percent) / 100) + num(e.adjustment);
}

function lineDetail(l: DiffLine) {
  return `${num(l.quantity)}${l.unit ? " " + l.unit : ""} at ${usd(num(l.unit_price))}`;
}
function laborDetail(l: DiffLabor) {
  return num(l.hours) > 0 ? `${num(l.hours)} hrs at ${usd(num(l.rate))} = ${usd(num(l.cost))}` : usd(num(l.cost));
}

export function diffEstimate(current: EstimateShape, next: EstimateShape): EstimateDiff {
  const changes: Change[] = [];

  const compare = <T extends { description: string }>(
    group: "material" | "labor",
    from: T[], to: T[],
    same: (a: T, b: T) => boolean,
    detail: (x: T) => string,
    changed: (a: T, b: T) => string,
  ) => {
    const before = new Map<string, T>();
    for (const x of from) if (!before.has(key(x.description))) before.set(key(x.description), x);
    const seen = new Set<string>();
    for (const x of to) {
      const k = key(x.description);
      const old = before.get(k);
      seen.add(k);
      if (!old) changes.push({ kind: "added", group, description: x.description, detail: detail(x) });
      else if (!same(old, x)) changes.push({ kind: "changed", group, description: x.description, detail: changed(old, x) });
    }
    for (const [k, x] of before) if (!seen.has(k)) changes.push({ kind: "removed", group, description: x.description, detail: detail(x) });
  };

  compare<DiffLine>(
    "material", current.line_items, next.line_items,
    (a, b) => num(a.quantity) === num(b.quantity) && num(a.unit_price) === num(b.unit_price),
    lineDetail,
    (a, b) => {
      const parts: string[] = [];
      if (num(a.quantity) !== num(b.quantity)) parts.push(`quantity ${num(a.quantity)} → ${num(b.quantity)}`);
      if (num(a.unit_price) !== num(b.unit_price)) parts.push(`price ${usd(num(a.unit_price))} → ${usd(num(b.unit_price))}`);
      return parts.join(", ");
    },
  );
  compare<DiffLabor>(
    "labor", current.labor_items, next.labor_items,
    (a, b) => num(a.hours) === num(b.hours) && num(a.rate) === num(b.rate) && num(a.cost) === num(b.cost),
    laborDetail,
    (a, b) => {
      const parts: string[] = [];
      if (num(a.hours) !== num(b.hours)) parts.push(`hours ${num(a.hours)} → ${num(b.hours)}`);
      if (num(a.rate) !== num(b.rate)) parts.push(`rate ${usd(num(a.rate))} → ${usd(num(b.rate))}`);
      if (num(a.cost) !== num(b.cost)) parts.push(`cost ${usd(num(a.cost))} → ${usd(num(b.cost))}`);
      return parts.join(", ");
    },
  );

  const from = num(current.markup_percent);
  const to = num(next.markup_percent);
  return {
    changes,
    markup: from !== to ? { from, to } : null,
    total: { from: estimateTotal(current), to: estimateTotal(next) },
  };
}
