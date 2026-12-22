"use client";

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/components/axiom/AuthProvider";
import Button from "@/components/ui/Button";

/** Today as YYYYMMDD in shop time: the serial a piece finished today would get. */
const todaySerial = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date()).replace(/-/g, "");
const noSubscribe = () => () => {};

/** Sign-in for the RELIC deployment, drawn as the same title block a Relic wears. */
export default function RelicLogin() {
  const { signIn } = useAuth();
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Empty on the server so the prebuilt page never carries a stale date.
  const serial = useSyncExternalStore(noSubscribe, todaySerial, () => "");

  // RelicSkin only mounts after sign-in, so turn the look on here too.
  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute("data-relic-ui", "");
    return () => el.removeAttribute("data-relic-ui");
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    const { error } = await signIn(email, password);
    if (error) setError(error);
    setLoading(false);
  }

  const label = "mb-1.5 block text-[15px] text-muted";
  const field =
    "w-full min-h-[50px] border border-[#83827A] bg-background px-4 text-base text-foreground focus:border-[var(--accent-lit)]";

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 sm:p-6">
      <div className="w-full max-w-[940px] border-2 border-accent bg-card">
        <div className="flex min-h-[56px] items-center justify-between gap-4 bg-accent px-5 py-2 text-[var(--on-accent)] sm:px-7">
          <h1 className="font-blueprint text-base font-bold">Sign in</h1>
          <span aria-hidden="true" className="flex h-9 font-blueprint text-[17px] font-bold sm:text-[19px]">
            {serial && (
              <span className="flex border border-[var(--accent-lit)] bg-background text-foreground">
                {serial.split("").map((d, i) => (
                  <span key={i} className={"w-[23px] text-center leading-[34px] sm:w-7" + (i ? " border-l border-[var(--accent-lit)]" : "")}>{d}</span>
                ))}
              </span>
            )}
          </span>
        </div>

        <div className="flex flex-col md:flex-row">
          <div className="flex items-center gap-5 border-b border-border bg-background px-5 py-6 sm:px-7 md:w-[46%] md:flex-col md:justify-center md:gap-8 md:border-b-0 md:border-r md:py-14 md:text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/brand/relic/shield-bronze-lg.png"
              alt=""
              className="h-[76px] w-[76px] shrink-0 select-none rounded-full ring-1 ring-foreground md:h-[168px] md:w-[168px]"
              draggable={false}
            />
            <div>
              <p className="font-blueprint text-[34px] font-bold leading-none md:text-[58px]">RELIC</p>
              <div className="my-3 h-[3px] bg-accent md:my-4" />
              <p className="text-balance text-[15px] leading-snug text-muted md:text-[17px]">Architectural Furnishings &amp; Objects</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-1 flex-col justify-center gap-5 px-5 py-7 sm:px-7 md:px-10 md:py-14">
            <div>
              <label htmlFor={`${id}-email`} className={label}>Email</label>
              <input
                id={`${id}-email`}
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className={field}
              />
            </div>

            <div>
              <label htmlFor={`${id}-password`} className={label}>Password</label>
              <div className="relative">
                <input
                  id={`${id}-password`}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className={field + " pr-20"}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 px-4 text-[15px] text-[var(--accent-lit)] hover:text-foreground"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="bg-[var(--alert)] px-4 py-2.5 text-[15px] text-white">{error}</p>
            )}

            <Button type="submit" disabled={loading} className="mt-1 min-h-[50px] w-full">
              {loading ? "Signing in" : "Sign in"}
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}
