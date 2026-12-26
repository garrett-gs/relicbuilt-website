"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Session } from "@supabase/supabase-js";
import { ArrowLeft, LogIn, LogOut, Loader2, Hammer, Package, Check } from "lucide-react";
import { axiom } from "@/lib/axiom-supabase";
import { CustomWork, TeamMember, TimeEntry } from "@/types/axiom";
import {
  clockOutEntry,
  emitClockChanged,
  getActiveEntry,
  hoursFromEntry,
} from "@/lib/timeclock";
import { haptic } from "@/lib/capacitor-bridge";

// ── /clock ──────────────────────────────────────────────────────
// Phone-first time clock. Mirrors the /receipts pattern: BARE route, no
// Axiom sidebar, RELIC skin applied by setting data-relic-ui on <html>.
// Identity comes from the Axiom login session, same as /receipts.

// Shop bucket — always available when there's no specific project.
const SHOP_BUCKET_ID = "__shop__";

function ClockHeader() {
  return (
    <div className="border-b border-border bg-background/80 backdrop-blur-md sticky top-0 z-40">
      <div className="max-w-lg mx-auto px-4 h-14 flex items-center justify-center">
        {/* Linear masthead: seal · RELIC · Time Clock (gray, smaller). */}
        <div className="flex items-baseline gap-2.5 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/relic/shield-bronze-lg.png" alt="RELIC" className="h-7 w-7 object-contain shrink-0 self-center" />
          <span className="font-blueprint font-bold text-xl tracking-[0.06em] text-foreground">RELIC</span>
          <span className="font-blueprint text-sm text-muted">Time Clock</span>
        </div>
      </div>
    </div>
  );
}

// Thumb-friendly footer back-link — mirrors /receipts so both phone apps
// have the same one-handed escape hatch in the bottom thumb zone. Goes to
// /tools (the hub), not Axiom directly — the Tools hub has its own BACK TO
// AXIOM for when you actually want to leave the phone apps entirely.
function BackToToolsFooter() {
  return (
    <div
      className="max-w-lg mx-auto px-4 pt-6"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.5rem)" }}
    >
      <Link
        href="/tools"
        className="w-full bg-card border border-border hover:border-accent active:scale-[0.99] transition-all flex items-center justify-center gap-2 py-5 text-foreground"
      >
        <ArrowLeft size={16} className="text-muted" />
        <span className="font-blueprint font-bold text-sm tracking-[0.1em]">BACK TO TOOLS</span>
      </Link>
    </div>
  );
}

function formatElapsed(clockIn: string) {
  const diff = Math.floor((Date.now() - new Date(clockIn).getTime()) / 1000);
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function ClockPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [member, setMember] = useState<TeamMember | null>(null);

  // Turn the RELIC skin on for this BARE route (same pattern as /receipts).
  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute("data-relic-ui", "");
    return () => el.removeAttribute("data-relic-ui");
  }, []);

  useEffect(() => {
    axiom.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: { subscription } } = axiom.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  const email = session?.user?.email?.toLowerCase() || "";
  useEffect(() => {
    if (!email) { setMember(null); return; }
    let active = true;
    axiom.from("settings").select("team_members").limit(1).single().then(({ data }) => {
      if (!active) return;
      const members = (data?.team_members || []) as TeamMember[];
      const m = members.find((x) => x.email?.toLowerCase() === email);
      setMember(m || null);
    });
    return () => { active = false; };
  }, [email]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 size={20} className="animate-spin text-muted" />
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <ClockHeader />
        <div className="flex-1 flex flex-col items-center justify-center px-6 gap-6 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/relic/shield-bronze-lg.png" alt="" className="w-16 h-16 object-contain" />
          <div>
            <h1 className="font-blueprint font-bold text-2xl text-foreground">RELIC Time Clock</h1>
            <p className="text-muted text-sm mt-2 max-w-xs">
              Sign in to Axiom to clock in — each shift is saved under your name.
            </p>
          </div>
          <Link
            href="/axiom/dashboard"
            className="bg-accent text-background font-blueprint font-bold px-5 py-2.5 text-sm hover:opacity-90 transition-opacity"
          >
            Go to Axiom to sign in
          </Link>
        </div>
      </div>
    );
  }

  return <ClockMain session={session} memberHint={member} />;
}

type Step = "idle" | "picking_project" | "clocked_in" | "just_clocked_out" | "working";

function ClockMain({ session, memberHint }: { session: Session; memberHint: TeamMember | null }) {
  const email = session.user?.email?.toLowerCase() || "";
  const displayName = memberHint?.name || email;

  const [projects, setProjects] = useState<CustomWork[]>([]);
  const [active, setActive] = useState<TimeEntry | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [elapsed, setElapsed] = useState("00:00:00");
  const [savedHours, setSavedHours] = useState<number | null>(null);
  const [savedProject, setSavedProject] = useState<string>("");
  const [error, setError] = useState("");
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    if (!memberHint?.name) return;
    const entry = await getActiveEntry(memberHint.name);
    setActive(entry);
    setStep(entry ? "clocked_in" : "idle");
  }, [memberHint?.name]);

  useEffect(() => { refresh(); }, [refresh]);

  // Load projects for the picker.
  useEffect(() => {
    axiom.from("custom_work")
      .select("*")
      .in("status", ["new", "in_review", "quoted", "accepted", "in_progress"])
      .order("project_name")
      .then(({ data }) => { if (data) setProjects(data as CustomWork[]); });
  }, []);

  // Tick the elapsed timer while clocked in.
  useEffect(() => {
    if (!active) {
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = null;
      return;
    }
    setElapsed(formatElapsed(active.clock_in));
    tickRef.current = setInterval(() => setElapsed(formatElapsed(active.clock_in)), 1000);
    return () => { if (tickRef.current) clearInterval(tickRef.current); };
  }, [active]);

  async function clockIn(project: { id: string; name: string } | null) {
    haptic("heavy"); // satisfying thump on the native iOS shell; no-op on web
    if (!memberHint?.name) {
      setError("No team member is matched to your login — ask an admin to add you in Settings.");
      return;
    }
    setError("");
    setStep("working");

    // Close any stale open entries for this member before clocking in.
    const { data: stale } = await axiom.from("time_entries")
      .select("id, clock_in, hourly_rate, custom_work_id")
      .eq("member_name", memberHint.name)
      .is("clock_out", null);
    if (stale && stale.length > 0) {
      for (const s of stale) {
        const clockOut = new Date().toISOString();
        const hours = hoursFromEntry({ ...s, clock_out: clockOut } as TimeEntry);
        await axiom.from("time_entries").update({ clock_out: clockOut, hours }).eq("id", s.id);
      }
    }

    const isShop = !project || project.id === SHOP_BUCKET_ID;
    const { data, error: insErr } = await axiom.from("time_entries").insert({
      member_name: memberHint.name,
      custom_work_id: isShop ? null : project!.id,
      project_name: isShop ? "Shop" : project!.name,
      clock_in: new Date().toISOString(),
      hourly_rate: memberHint.hourly_rate || 60,
    }).select().single();

    if (insErr || !data) {
      setError(insErr?.message || "Couldn't clock in. Try again.");
      setStep("idle");
      return;
    }
    setActive(data);
    setStep("clocked_in");
    emitClockChanged();
  }

  async function clockOut() {
    haptic("heavy");
    if (!active) return;
    setStep("working");
    try {
      const { hours } = await clockOutEntry(active, {
        tasks: [],
        memberName: memberHint?.name || active.member_name,
        breakHours: 0,
        breakReason: "",
      });
      setSavedHours(hours);
      setSavedProject(active.project_name || "");
      setActive(null);
      setStep("just_clocked_out");
      emitClockChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't clock out.");
      setStep("clocked_in");
    }
  }

  // ── Views ─────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-background">
      <ClockHeader />
      <div className="max-w-lg mx-auto px-4 pt-5 pb-8 flex flex-col gap-4">

        {/* Picking a project to clock into */}
        {step === "picking_project" && (
          <>
            <div>
              <h1 className="font-blueprint font-bold text-xl text-foreground">What are you working on?</h1>
              <p className="text-muted text-sm mt-1">Pick a project — or tap Shop for general shop time.</p>
            </div>
            <button
              onClick={() => clockIn({ id: SHOP_BUCKET_ID, name: "Shop" })}
              className="w-full bg-accent text-background hover:opacity-95 active:scale-[0.99] transition-all flex items-center gap-4 p-5"
            >
              <Package size={28} />
              <div className="text-left">
                <p className="font-blueprint font-bold text-lg tracking-[0.08em]">SHOP</p>
                <p className="text-xs opacity-80">Cleanup, organization, training, general shop time</p>
              </div>
            </button>
            <div className="text-xs uppercase tracking-wider text-muted mt-2">Projects</div>
            <div className="flex flex-col gap-2">
              {projects.length === 0 && (
                <p className="text-sm text-muted italic">No active projects — clock into Shop instead.</p>
              )}
              {projects.map((p) => (
                <button
                  key={p.id}
                  onClick={() => clockIn({ id: p.id, name: p.project_name || "" })}
                  className="w-full bg-card border border-border hover:border-accent transition-colors flex items-center gap-3 px-4 py-4 text-left"
                >
                  <Hammer size={20} className="text-accent shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground truncate">{p.project_name}</p>
                    {p.client_name && <p className="text-xs text-muted truncate">{p.client_name}</p>}
                  </div>
                </button>
              ))}
            </div>
            <button
              onClick={() => setStep("idle")}
              className="mt-3 text-sm text-muted hover:text-foreground"
            >
              ← Back
            </button>
          </>
        )}

        {/* Idle — big "CLOCK IN" hero button */}
        {step === "idle" && (
          <>
            <button
              onClick={() => setStep("picking_project")}
              className="w-full bg-accent text-background hover:opacity-95 active:scale-[0.99] transition-all flex flex-col items-center justify-center gap-4 py-16 shadow-sm"
              style={{ minHeight: "min(60vh, 440px)" }}
            >
              <LogIn size={80} strokeWidth={1.5} />
              <div className="text-center px-6">
                <p className="font-blueprint font-bold text-3xl tracking-[0.12em]">CLOCK IN</p>
                <p className="text-sm mt-2 opacity-80">Tap to start a shift</p>
              </div>
            </button>
            <p className="text-center text-xs text-muted">
              Signed in as <span className="text-foreground font-medium">{displayName}</span>
            </p>
            {error && <p className="text-sm text-red-500 text-center">{error}</p>}
          </>
        )}

        {/* Clocked in — elapsed timer + big "CLOCK OUT" button */}
        {step === "clocked_in" && active && (
          <>
            <div className="bg-card border border-border p-5 text-center">
              <p className="text-xs uppercase tracking-wider text-muted">On the clock</p>
              <p className="font-blueprint font-bold text-lg text-foreground mt-2 truncate">
                {active.project_name || "Shop"}
              </p>
              <p className="font-mono text-4xl mt-3 text-accent tracking-wider">{elapsed}</p>
              <p className="text-xs text-muted mt-2">
                Started {new Date(active.clock_in).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
              </p>
            </div>

            <button
              onClick={clockOut}
              className="w-full bg-foreground text-background hover:opacity-95 active:scale-[0.99] transition-all flex flex-col items-center justify-center gap-4 py-16 shadow-sm"
              style={{ minHeight: "min(50vh, 380px)" }}
            >
              <LogOut size={80} strokeWidth={1.5} />
              <div className="text-center px-6">
                <p className="font-blueprint font-bold text-3xl tracking-[0.12em]">CLOCK OUT</p>
                <p className="text-sm mt-2 opacity-80">Tap to end your shift</p>
              </div>
            </button>
            {error && <p className="text-sm text-red-500 text-center">{error}</p>}
          </>
        )}

        {/* Just clocked out — confirmation */}
        {step === "just_clocked_out" && (
          <>
            <div className="bg-card border border-accent/50 p-6 text-center">
              <div className="w-14 h-14 rounded-full bg-accent/20 flex items-center justify-center mx-auto">
                <Check size={30} className="text-accent" />
              </div>
              <p className="font-blueprint font-bold text-xl text-foreground mt-4">Shift saved</p>
              {savedHours != null && (
                <p className="text-muted text-sm mt-2">
                  {savedHours.toFixed(2)} h on <span className="text-foreground">{savedProject || "Shop"}</span>
                </p>
              )}
            </div>
            <button
              onClick={() => { setSavedHours(null); setSavedProject(""); setStep("idle"); }}
              className="w-full bg-accent text-background hover:opacity-95 py-5 font-blueprint font-bold tracking-wider"
            >
              DONE
            </button>
          </>
        )}

        {/* Transient working spinner */}
        {step === "working" && (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={28} className="animate-spin text-accent" />
          </div>
        )}

      </div>
      <BackToToolsFooter />
    </div>
  );
}
