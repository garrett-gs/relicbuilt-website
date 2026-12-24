import type { CapacitorConfig } from "@capacitor/cli";

// RELIC Tools iOS shell. Wraps axiom.relicbuilt.com/tools in a native webview
// and exposes native camera, haptics and push via Capacitor plugins — the
// web app detects Capacitor at runtime (src/lib/capacitor-bridge.ts) and
// swaps in native behavior when running inside this shell.
//
// server.url points at production so the app always runs the latest shipped
// web code without a resubmit. This matters for iteration speed while in
// TestFlight; when the app graduates to the public App Store we can switch
// to a bundled copy to pass Apple's "offline-capable" preference.
const config: CapacitorConfig = {
  appId: "com.relicbuilt.tools",
  appName: "RELIC Tools",
  webDir: "www",
  server: {
    url: "https://axiom.relicbuilt.com/tools",
    cleartext: false,
  },
  ios: {
    contentInset: "always",
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: "#121310",
      showSpinner: false,
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },
};

export default config;
