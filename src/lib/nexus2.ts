// Shared utilities for the Nexus 2.0 ↔ Axiom handoff.
//
// Contract (see Nexus 2.0 messages):
//   Each POST body is {event_id (uuid), type, sent_at (ISO), data}.
//   Header x-relic-signature = lowercase hex HMAC-SHA256 of the raw body,
//   keyed with the shared secret. Repeats of an event_id dedupe to 200.
//   Transport money is integer cents; Axiom stores dollars (number).
//
// Secret names:
//   NEXUS_SHARED_SECRET   — HMAC key, same string on both sides.
//   NEXUS_WEBHOOK_URL     — Nexus's inbound URL for events we send out.

import { createHmac, timingSafeEqual, randomUUID } from "crypto";
import { axiomAdmin } from "@/lib/axiom-admin";

export const NEXUS_SIGNATURE_HEADER = "x-relic-signature";

export function nexusSecret(): string | null {
  return process.env.NEXUS_SHARED_SECRET || null;
}

export function nexusWebhookUrl(): string | null {
  return process.env.NEXUS_WEBHOOK_URL || null;
}

/** Lowercase hex HMAC-SHA256 of the raw body with the shared secret. */
export function signBody(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

/**
 * Constant-time compare of a provided signature header against the body's
 * expected signature. False if the header is missing, mis-cased, or mis-length.
 */
export function verifySignature(body: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const expected = signBody(body, secret);
  if (expected.length !== header.length) return false;
  try {
    return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(header, "utf8"));
  } catch {
    return false;
  }
}

/** Dollars (Axiom's internal unit) → integer cents (wire unit). */
export function toCents(dollars: number | null | undefined): number {
  return Math.round((Number(dollars) || 0) * 100);
}

/** Integer cents (wire unit) → dollars (Axiom's internal unit). */
export function fromCents(cents: number | null | undefined): number {
  return (Number(cents) || 0) / 100;
}

/**
 * Deduped recorder for inbound event_ids. Returns true if this is the first
 * time we've seen the id; false if it's a duplicate.
 */
export async function recordEvent(eventId: string, eventType: string): Promise<boolean> {
  const db = axiomAdmin();
  const { error } = await db.from("processed_events").insert({
    event_id: eventId,
    event_type: eventType,
  });
  // 23505 = unique_violation. Any other error we rethrow so the webhook
  // 500s and Nexus retries.
  if (error) {
    if ((error as { code?: string }).code === "23505") return false;
    throw error;
  }
  return true;
}

/**
 * Copy an inbound reference photo into Axiom's own portal-images bucket so
 * the file survives Nexus's 7-day signed-link expiry. Returns the public URL
 * of the copy, or the original URL if the fetch fails (we don't block the
 * webhook on a photo problem — the image still points somewhere).
 */
export async function copyInboundPhoto(
  sourceUrl: string,
  nexusId: string,
  idx: number,
  originalName?: string
): Promise<string> {
  try {
    const res = await fetch(sourceUrl);
    if (!res.ok) return sourceUrl;
    const buf = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get("content-type") || "image/jpeg";
    const extFromType = contentType.split("/")[1]?.split(";")[0] || "jpg";
    const base = (originalName || `photo-${idx}`).replace(/[^a-zA-Z0-9._-]/g, "_");
    const hasExt = /\.[a-zA-Z0-9]{2,5}$/.test(base);
    const name = hasExt ? base : `${base}.${extFromType}`;
    const path = `wallflower-inbound/${nexusId}/${idx}-${name}`;
    const db = axiomAdmin();
    const { error } = await db.storage.from("portal-images").upload(path, buf, {
      contentType,
      upsert: true,
    });
    if (error) return sourceUrl;
    const { data } = db.storage.from("portal-images").getPublicUrl(path);
    return data?.publicUrl || sourceUrl;
  } catch {
    return sourceUrl;
  }
}

/**
 * Post a signed event to Nexus. Returns the parsed response body and status.
 * Caller decides what to do on non-2xx; nothing is persisted here.
 */
export async function sendToNexus(
  type: string,
  data: Record<string, unknown>
): Promise<{ status: number; body: unknown }> {
  const url = nexusWebhookUrl();
  const secret = nexusSecret();
  if (!url || !secret) {
    throw new Error("Nexus link not configured — set NEXUS_SHARED_SECRET and NEXUS_WEBHOOK_URL.");
  }
  const payload = {
    event_id: randomUUID(),
    type,
    sent_at: new Date().toISOString(),
    data,
  };
  const body = JSON.stringify(payload);
  const signature = signBody(body, secret);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [NEXUS_SIGNATURE_HEADER]: signature,
    },
    body,
  });
  let parsed: unknown = null;
  try { parsed = await res.json(); } catch { /* non-JSON response */ }
  return { status: res.status, body: parsed };
}
