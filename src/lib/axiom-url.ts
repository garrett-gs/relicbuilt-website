/**
 * Canonical public host for Axiom and every URL it emits.
 *
 * Axiom is RELIC. All client-facing links it generates — proposal approve
 * pages, deposit/pay links, Stripe success/cancel redirects, portal notify
 * emails, cron reminders — must point here, never at the pay.wallflower-relic.com
 * subdomain (which NEXT_PUBLIC_SITE_URL is configured to in this deploy) and
 * never at any wallflower-relic.com host.
 *
 * Axiom still shares data with Wallflower-RELIC's systems (Nexus intake,
 * build-link webhooks, the WR Supabase bridge) — that's server-to-server data
 * flow, not user-facing URLs, and goes through its own env vars.
 */
export const AXIOM_URL = "https://axiom.relicbuilt.com";
