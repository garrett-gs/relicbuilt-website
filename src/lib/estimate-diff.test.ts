import { describe, expect, it } from "vitest";
import { diffEstimate, estimateTotal, type EstimateShape } from "./estimate-diff";

const current: EstimateShape = {
  line_items: [
    { description: "Walnut slab", quantity: 2, unit_price: 400, unit: "ea" },
    { description: "Steel tube", quantity: 10, unit_price: 12, unit: "ft" },
    { description: "Finish", quantity: 1, unit_price: 80 },
  ],
  labor_items: [{ description: "Fabrication", hours: 10, rate: 75, cost: 750 }],
  markup_percent: 20,
  adjustment: 0,
};

describe("diffEstimate", () => {
  it("finds added, removed and changed lines, matching descriptions loosely", () => {
    const next: EstimateShape = {
      line_items: [
        { description: "walnut  SLAB", quantity: 3, unit_price: 400, unit: "ea" },
        { description: "Steel tube", quantity: 10, unit_price: 12, unit: "ft" },
        { description: "Powder coat", quantity: 1, unit_price: 150 },
      ],
      labor_items: [
        { description: "Fabrication", hours: 12, rate: 75, cost: 900 },
        { description: "Install", hours: 4, rate: 75, cost: 300 },
      ],
      markup_percent: 25,
    };
    const d = diffEstimate(current, next);
    expect(d.changes).toEqual([
      { kind: "changed", group: "material", description: "walnut  SLAB", detail: "quantity 2 → 3" },
      { kind: "added", group: "material", description: "Powder coat", detail: "1 at $150.00" },
      { kind: "removed", group: "material", description: "Finish", detail: "1 at $80.00" },
      { kind: "changed", group: "labor", description: "Fabrication", detail: "hours 10 → 12, cost $750.00 → $900.00" },
      { kind: "added", group: "labor", description: "Install", detail: "4 hrs at $75.00 = $300.00" },
    ]);
    expect(d.markup).toEqual({ from: 20, to: 25 });
    expect(d.total.from).toBeCloseTo(estimateTotal(current));
    // (1200 + 120 + 150 + 900 + 300) * 1.25
    expect(d.total.to).toBeCloseTo(3337.5);
  });

  it("reports nothing when the draft matches", () => {
    const d = diffEstimate(current, { ...current, line_items: [...current.line_items] });
    expect(d.changes).toEqual([]);
    expect(d.markup).toBeNull();
    expect(d.total.to).toBeCloseTo(d.total.from);
  });

  it("matches the editor's total formula, including the adjustment", () => {
    // (800 + 120 + 80 + 750) * 1.2 - 50
    expect(estimateTotal({ ...current, adjustment: -50 })).toBeCloseTo(2050);
  });
});
