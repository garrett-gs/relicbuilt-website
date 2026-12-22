"use client";

import { useEffect, useState } from "react";
import { useAuth } from "./AuthProvider";
import Button from "@/components/ui/Button";
import { SITE_ENTITY } from "@/lib/axiom-site";

export default function AxiomLogin() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // On the RELIC-locked deployment the sign-in screen wears the Relic skin too
  // — AxiomShell only mounts RelicSkin once auth lands, so without this the
  // first screen you see is the stock Axiom theme and the brand shifts under
  // you on sign-in. Legacy / Wallflower deploys leave SITE_ENTITY unset here.
  useEffect(() => {
    if (SITE_ENTITY !== "relic") return;
    const el = document.documentElement;
    el.setAttribute("data-relic-ui", "");
    return () => el.removeAttribute("data-relic-ui");
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    const { error } = await signIn(email, password);
    if (error) {
      setError(error);
    }
    setLoading(false);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-6">
      <div className="w-full max-w-sm">
        {/* RELICON | AXIOM lockup + "FROM FIRST QUOTE TO FINAL BUILD" tagline,
            one piece per AXIOM_LOGO_RULES.md §3. No business logo on login. */}
        <div className="mb-10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/axiom/relicon-axiom-login-on-dark.svg"
            alt="Relicon Axiom — from first quote to final build"
            className="w-full h-auto select-none"
            draggable={false}
          />
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full bg-card border border-border px-4 py-3 text-foreground placeholder:text-muted/50 focus:outline-none focus:border-accent transition-colors"
              placeholder="you@relicbuilt.com"
            />
          </div>

          <div>
            <label className="text-xs uppercase tracking-wider text-muted block mb-1.5">
              Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full bg-card border border-border px-4 py-3 text-foreground placeholder:text-muted/50 focus:outline-none focus:border-accent transition-colors"
              placeholder="Enter password"
            />
          </div>

          {error && <p className="text-red-500 text-sm">{error}</p>}

          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Signing in..." : "Sign In"}
          </Button>
        </form>
      </div>
    </div>
  );
}
