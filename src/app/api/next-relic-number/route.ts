// Next Relic number — date-based, stamped on finished pieces.
//
// Relic entity:      REL-YYYYMMDD-N  (e.g. REL-20261221-1)
// Wallflower entity: WR-YYYYMMDD-N   (same shape, WR branding)
//
// Today's date is calendar-local to America/Chicago (Valley, NE) so a late-
// night Relic doesn't skip to tomorrow because the server's in UTC. The
// suffix N starts at 1 and increments per day; with the shop's cap of ~10
// Relics/day a single digit covers it. relic_number is unique across all
// tenants, so this runs with the service role and sees every row — a
// client-side "find max" under RLS would collide with another company's
// taken number.
import { NextRequest, NextResponse } from "next/server";
import { requireTeamMember } from "@/lib/api-auth";
import { axiomAdmin } from "@/lib/axiom-admin";

export const runtime = "nodejs";

function todayYmd(tz = "America/Chicago"): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "";
  const m = parts.find((p) => p.type === "month")?.value || "";
  const d = parts.find((p) => p.type === "day")?.value || "";
  return `${y}${m}${d}`;
}

export async function GET(req: NextRequest) {
  const auth = await requireTeamMember(req);
  if (auth instanceof NextResponse) return auth;

  const entity = (req.nextUrl.searchParams.get("entity") || "relic").toLowerCase();
  const prefix = entity === "wallflower_relic" ? "WR" : "REL";
  const ymd = todayYmd();
  const base = `${prefix}-${ymd}`;

  const db = axiomAdmin();
  const { data } = await db
    .from("custom_work")
    .select("relic_number")
    .like("relic_number", `${base}%`);

  // Find the highest same-day suffix already in use. A match is either the
  // bare base ("REL-20261221") or base + "-N" ("REL-20261221-3"). The bare
  // form is treated as ordinal 1 for legacy compat; new numbers always carry
  // an explicit suffix so stamped pieces are consistent.
  let maxSuffix = 0;
  for (const row of (data || []) as { relic_number?: string }[]) {
    const rn = row.relic_number || "";
    if (rn === base) {
      if (maxSuffix < 1) maxSuffix = 1;
      continue;
    }
    const m = rn.match(new RegExp(`^${base}-(\\d+)$`));
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSuffix) maxSuffix = n;
    }
  }

  const next = maxSuffix + 1;
  const relic_number = `${base}-${next}`;
  return NextResponse.json({ relic_number, date: ymd, prefix, suffix: next });
}
