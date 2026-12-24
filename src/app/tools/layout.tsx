import type { Metadata } from "next";

// Scope these routes (/tools, /receipts, /clock) to the RELIC Tools PWA
// manifest so "Add to Home Screen" from any of them creates a standalone
// "Tools" app icon that launches at /tools, not back into Axiom.
export const metadata: Metadata = {
  title: "RELIC Tools",
  manifest: "/manifest-tools.json",
  appleWebApp: {
    capable: true,
    title: "Tools",
    statusBarStyle: "black-translucent",
    startupImage: ["/brand/relic/icons/apple-touch-icon.png"],
  },
};

export default function ToolsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
