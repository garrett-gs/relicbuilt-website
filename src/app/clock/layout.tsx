import type { Metadata } from "next";

// Opt /clock into the RELIC Tools PWA — "Add to Home Screen" from here
// installs the Tools app, not Axiom. Same app surface as /tools and /receipts.
export const metadata: Metadata = {
  title: "Time Clock | RELIC Tools",
  manifest: "/manifest-tools.json",
  appleWebApp: {
    capable: true,
    title: "Tools",
    statusBarStyle: "black-translucent",
    startupImage: ["/brand/relic/icons/apple-touch-icon.png"],
  },
};

export default function ClockLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
