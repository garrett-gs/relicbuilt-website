"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Camera, Clock, ShieldCheck } from "lucide-react";
import { biometricUnlock, isNative } from "@/lib/capacitor-bridge";

// ── /tools ──────────────────────────────────────────────────────
// The RELIC Tools app home: a landing page with big tiles for the two
// phone-first surfaces (Receipts + Time Clock). Installed on the iPhone
// home screen (Share → Add to Home Screen), this becomes a standalone
// "RELIC Tools" app with its own icon that launches here — tap a tile to
// jump into /receipts or /clock, each shown without Safari chrome.
//
// Lives on a BARE route, so the Axiom shell / marketing nav don't render.

export default function ToolsHome() {
  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute("data-relic-ui", "");
    return () => el.removeAttribute("data-relic-ui");
  }, []);

  // Face ID gate — only active inside the native iOS shell. On web/PWA
  // `isNative()` is false and biometricUnlock() returns true immediately,
  // so the page renders normally. "Remember for the session": once Face ID
  // passes, we cache it in sessionStorage. Backgrounding the app keeps the
  // webview alive so the flag persists; killing it from the app switcher
  // tears down the webview process and the flag disappears — Face ID again
  // on next launch.
  const SESSION_KEY = "relic-tools-unlocked";
  const [unlocked, setUnlocked] = useState(() => {
    if (!isNative()) return true;
    if (typeof window === "undefined") return false;
    return sessionStorage.getItem(SESSION_KEY) === "1";
  });
  const [locking, setLocking] = useState(false);
  const prompt = useCallback(async () => {
    setLocking(true);
    const ok = await biometricUnlock("Unlock RELIC Tools");
    setLocking(false);
    if (ok) {
      try { sessionStorage.setItem(SESSION_KEY, "1"); } catch { /* ignore */ }
      setUnlocked(true);
    }
  }, []);
  useEffect(() => {
    if (!unlocked) prompt();
  }, [unlocked, prompt]);

  if (!unlocked) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-6 gap-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/relic/shield-bronze-lg.png" alt="RELIC" className="h-24 w-24 object-contain" />
        <div className="text-center">
          <p className="font-blueprint font-bold text-3xl tracking-[0.06em] text-foreground">RELIC <span className="text-muted">Tools</span></p>
          <p className="text-sm text-muted mt-2">Locked</p>
        </div>
        <button
          onClick={prompt}
          disabled={locking}
          className="mt-4 bg-accent text-background hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 px-8 py-4 disabled:opacity-60"
        >
          <ShieldCheck size={20} strokeWidth={2} />
          <span className="font-blueprint font-bold tracking-[0.1em] text-sm">
            {locking ? "WAITING…" : "UNLOCK WITH FACE ID"}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* Masthead: centered RELIC shield + TOOLS wordmark. No back link up
          top — the tiles are the primary action; "Back to Axiom" lives in
          the thumb zone below. */}
      <div className="border-b border-border bg-background/80 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-lg mx-auto px-4 h-14 flex items-center justify-center">
          {/* Linear masthead — seal, then RELIC big, then Tools small+gray
              inline to the right. All on one baseline. */}
          <div className="flex items-baseline gap-2.5 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/relic/shield-bronze-lg.png" alt="RELIC" className="h-7 w-7 object-contain shrink-0 self-center" />
            <span className="font-blueprint font-bold text-xl tracking-[0.06em] text-foreground">RELIC</span>
            <span className="font-blueprint text-sm text-muted">Tools</span>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto w-full px-4 pt-5 pb-8 flex-1 flex flex-col gap-4">
        {/* Primary tile: Receipts. Bronze fill, giant camera icon, Blueprint
            wordmark — same visual language as the SCAN RECEIPT hero on the
            /receipts capture step. */}
        <Link
          href="/receipts"
          className="w-full bg-accent text-background hover:opacity-95 active:scale-[0.99] transition-all flex flex-col items-center justify-center gap-4 py-14 shadow-sm"
          style={{ minHeight: "min(36vh, 280px)" }}
        >
          <Camera size={72} strokeWidth={1.5} />
          <div className="text-center px-6">
            <p className="font-blueprint font-bold text-2xl tracking-[0.12em]">RECEIPTS</p>
            <p className="text-sm mt-2 opacity-80">Scan or upload</p>
          </div>
        </Link>

        {/* Secondary tile: Time Clock. Ink (dark) fill so the two tiles read
            as a matched pair with different roles, not two "primary" buttons
            competing for attention. */}
        <Link
          href="/clock"
          className="w-full bg-foreground text-background hover:opacity-95 active:scale-[0.99] transition-all flex flex-col items-center justify-center gap-4 py-14 shadow-sm"
          style={{ minHeight: "min(36vh, 280px)" }}
        >
          <Clock size={72} strokeWidth={1.5} />
          <div className="text-center px-6">
            <p className="font-blueprint font-bold text-2xl tracking-[0.12em]">TIME CLOCK</p>
            <p className="text-sm mt-2 opacity-80">Clock in / out</p>
          </div>
        </Link>

        <p className="text-center text-[11px] text-muted mt-2">
          Add to Home Screen for an app icon.
        </p>

        <div className="flex-1" />

        {/* Thumb-zone escape hatch — stays reachable with one hand. */}
        <div
          className="pt-4"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}
        >
          <Link
            href="/axiom/dashboard"
            className="w-full bg-card border border-border hover:border-accent active:scale-[0.99] transition-all flex items-center justify-center gap-2 py-5 text-foreground"
          >
            <span className="font-blueprint font-bold text-sm tracking-[0.1em]">BACK TO AXIOM</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
