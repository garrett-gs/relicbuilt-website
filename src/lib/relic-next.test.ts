import { describe, expect, it } from "vitest";
import { relicNext, type NextInput } from "./relic-next";

const now = new Date("2026-12-21T18:00:00Z");
const base: NextInput = { status: "new", relicWork: true, invoiceCount: 0, invoiceBalance: 0, estimate: null, poCount: 0 };
const next = (o: Partial<NextInput>) => relicNext({ ...base, ...o }, now);

describe("relicNext", () => {
  it("past due and not complete is Overdue, before anything else", () => {
    expect(next({ status: "in_progress", dueDate: "2026-12-20" })).toMatchObject({ label: "Overdue", needsYou: true });
    expect(next({ status: "in_progress", dueDate: "2026-12-21" }).label).toBe("In the shop");
  });

  it("finished RELIC work: collect a balance or send the final invoice", () => {
    expect(next({ status: "complete", invoiceCount: 1, invoiceBalance: 500 })).toEqual({ label: "Collect balance", needsYou: true, collect: true });
    expect(next({ status: "complete" })).toEqual({ label: "Send final invoice", needsYou: true, collect: true });
    expect(next({ status: "complete", invoiceCount: 1, invoiceBalance: 0 })).toMatchObject({ label: "Done", collect: false });
  });

  it("Wallflower work is paid in Nexus, so the money rules skip it", () => {
    expect(next({ status: "complete", relicWork: false })).toMatchObject({ label: "Done", needsYou: false });
  });

  it("a sent estimate is a follow-up after 7 days", () => {
    expect(next({ status: "quoted", estimate: { sentAt: "2026-12-14T17:00:00Z" } })).toMatchObject({ label: "Follow up", needsYou: true });
    expect(next({ status: "quoted", estimate: { sentAt: "2026-12-18T17:00:00Z" } })).toMatchObject({ label: "Waiting on client", needsYou: false });
  });

  it("no estimate or a draft one is Price it", () => {
    expect(next({}).label).toBe("Price it");
    expect(next({ status: "in_review", estimate: { status: "draft" } }).label).toBe("Price it");
  });

  it("approved work: order material, then schedule, then in the shop", () => {
    expect(next({ status: "accepted" }).label).toBe("Order material");
    expect(next({ status: "accepted", poCount: 2 }).label).toBe("Schedule");
    expect(next({ status: "quoted", estimate: { proposalStatus: "approved", sentAt: "2026-12-01" } }).label).toBe("Order material");
    expect(next({ status: "in_progress" })).toMatchObject({ label: "In the shop", needsYou: false });
  });
});
