"use client";

// Capacitor runtime bridge. Lets the web pages (/receipts, /clock, /tools)
// detect when they're running inside the RELIC Tools iOS shell and swap in
// native camera + haptics instead of the web fallbacks. In a plain browser
// (Safari, Chrome, add-to-home-screen PWA) none of the native bits exist,
// so every function here is safe to call: it either does the native thing
// or quietly no-ops.
//
// Capacitor's iOS shell injects a global `window.Capacitor` object with
// `Plugins.<Name>` accessors. We call those directly without importing
// @capacitor/* npm packages — keeps the web build dependency-free.

type Platform = "ios" | "android" | "web";

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  isNative?: boolean;
  getPlatform?: () => Platform;
  Plugins?: {
    Camera?: {
      getPhoto: (opts: Record<string, unknown>) => Promise<{ dataUrl?: string; format?: string }>;
    };
    Haptics?: {
      impact: (opts: { style: string }) => Promise<void>;
    };
    PushNotifications?: {
      requestPermissions: () => Promise<{ receive: "granted" | "denied" | "prompt" }>;
      register: () => Promise<void>;
      addListener: (event: string, cb: (payload: { value: string }) => void) => Promise<unknown>;
    };
    NativeBiometric?: {
      isAvailable: () => Promise<{ isAvailable: boolean; biometryType?: number | string }>;
      verifyIdentity: (opts: { reason?: string; title?: string; subtitle?: string; description?: string; useFallback?: boolean }) => Promise<void>;
    };
  };
}

function getCap(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null;
}

export function isNative(): boolean {
  const cap = getCap();
  if (!cap) return false;
  if (typeof cap.isNativePlatform === "function") return cap.isNativePlatform();
  return !!cap.isNative;
}

export function platform(): Platform {
  return getCap()?.getPlatform?.() ?? "web";
}

// ── Camera ─────────────────────────────────────────────────────────────
// Returns a File (same shape input[type=file] produces) so caller's
// existing handleFile() pipeline works without change.
export async function pickPhotoNative(): Promise<File | null> {
  const cap = getCap();
  const Camera = cap?.Plugins?.Camera;
  if (!Camera || !isNative()) return null;
  try {
    const shot = await Camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: "dataUrl",       // CameraResultType.DataUrl
      source: "PROMPT",             // CameraSource.Prompt — iOS picker: Camera / Photo Library
      saveToGallery: false,
      correctOrientation: true,
    });
    if (!shot?.dataUrl) return null;
    const res = await fetch(shot.dataUrl);
    const blob = await res.blob();
    const ext = shot.format || "jpeg";
    return new File([blob], `receipt-${Date.now()}.${ext}`, { type: blob.type || `image/${ext}` });
  } catch {
    return null;
  }
}

// ── Haptics ────────────────────────────────────────────────────────────
// Tap feedback on CLOCK IN / CLOCK OUT / SCAN RECEIPT. No-ops on web.
export async function haptic(style: "light" | "medium" | "heavy" = "medium"): Promise<void> {
  const cap = getCap();
  const Haptics = cap?.Plugins?.Haptics;
  if (!Haptics || !isNative()) return;
  const styleMap = { light: "LIGHT", medium: "MEDIUM", heavy: "HEAVY" } as const;
  try { await Haptics.impact({ style: styleMap[style] }); } catch { /* ignore */ }
}

// ── Biometric auth (Face ID / Touch ID) ────────────────────────────────
// Prompts Face ID (or Touch ID on older iPhones). Resolves true on success,
// false on cancel/failure/unavailable. Web always returns true so pages
// aren't blocked outside the native shell.
export async function biometricUnlock(reason = "Unlock RELIC Tools"): Promise<boolean> {
  const cap = getCap();
  const Bio = cap?.Plugins?.NativeBiometric;
  if (!Bio || !isNative()) return true;
  try {
    const avail = await Bio.isAvailable();
    if (!avail?.isAvailable) return true;
    await Bio.verifyIdentity({
      reason,
      title: "RELIC Tools",
      subtitle: "Face ID required",
      description: reason,
      useFallback: true,
    });
    return true;
  } catch {
    return false;
  }
}

// ── Push notifications registration ────────────────────────────────────
// Returns the device token when granted, which the server can store on the
// user's row for shift reminders / receipt-saved confirmations.
export async function registerPushNotifications(): Promise<{ token?: string; permission: "granted" | "denied" | "prompt" }> {
  const cap = getCap();
  const Push = cap?.Plugins?.PushNotifications;
  if (!Push || !isNative()) return { permission: "prompt" };
  try {
    const perm = await Push.requestPermissions();
    if (perm.receive !== "granted") return { permission: perm.receive };
    let token: string | undefined;
    await Push.addListener("registration", (p) => { token = p.value; });
    await Push.register();
    return { token, permission: "granted" };
  } catch {
    return { permission: "prompt" };
  }
}
