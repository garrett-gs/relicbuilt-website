import type { Metadata, Viewport } from "next";
import { Raleway, Geist, Barlow } from "next/font/google";
import "./globals.css";
import SiteShell from "@/components/layout/SiteShell";
import { CartProvider } from "@/components/shop/CartProvider";
import PwaRegistrar from "@/components/layout/PwaRegistrar";
import { SITE_ENTITY } from "@/lib/axiom-site";

const IS_RELIC = SITE_ENTITY === "relic";

// Per-deployment tab/title branding (see axiom-site.ts). The RELIC site shows
// RELIC marks; the Wallflower (default) deployment keeps its historic metadata.
const BRAND = IS_RELIC
  ? {
      name: "RELIC",
      titleDefault: "RELIC · Axiom",
      icon: "/brand/relic/icons/icon-512.png",
      themeColor: "#906a3a",
      url: "https://axiom.relicbuilt.com",
    }
  : {
      name: "Wallflower RELIC",
      titleDefault: "Wallflower RELIC | Custom Woodworking & Metalworks",
      icon: "/favicon.ico",
      themeColor: "#5b642e",
      url: "https://www.relicbuilt.com",
    };

const raleway = Raleway({
  variable: "--font-raleway",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Body face for the RELIC skin (src/app/relic-skin.css).
const barlow = Barlow({
  variable: "--font-barlow",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: {
    default: BRAND.titleDefault,
    template: `%s | ${BRAND.name}`,
  },
  description:
    "Custom woodworking and metalworks shop. We build with dedication to craftsmanship, purpose, and care. Residential and commercial projects.",
  keywords: [
    "custom woodworking",
    "metalworks",
    "custom furniture",
    "cabinetry",
    "millwork",
  ],
  manifest: IS_RELIC ? "/manifest-relic.json" : "/manifest.json",
  appleWebApp: {
    capable: true,
    title: "Axiom",
    statusBarStyle: "black-translucent",
    // Pinned to the larger 180x180 apple-touch-icon so iPad/iPhone home
    // screen icons render crisp rather than scaling a 32px icon up to 180px
    // and looking pixelated.
    startupImage: [IS_RELIC ? "/brand/relic/icons/apple-touch-icon.png" : "/apple-touch-icon.png"],
  },
  // RELIC deployments serve the bronze shield icon set (public/brand/relic/
  // icons/), generated from shield-bronze-lg.png. Wallflower keeps its
  // historic favicon set.
  icons: IS_RELIC
    ? {
        icon: [
          { url: "/brand/relic/icons/favicon-32.png", type: "image/png", sizes: "32x32" },
          { url: "/brand/relic/icons/favicon-16.png", type: "image/png", sizes: "16x16" },
          { url: "/brand/relic/icons/icon-192.png", type: "image/png", sizes: "192x192" },
          { url: "/brand/relic/icons/icon-512.png", type: "image/png", sizes: "512x512" },
        ],
        apple: [{ url: "/brand/relic/icons/apple-touch-icon.png", sizes: "180x180" }],
        shortcut: ["/brand/relic/icons/favicon-32.png"],
      }
    : {
        icon: [
          { url: "/favicon.ico", sizes: "any" },
          { url: "/favicon-32.png", type: "image/png", sizes: "32x32" },
          { url: "/favicon-16.png", type: "image/png", sizes: "16x16" },
        ],
        apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
        shortcut: ["/favicon.ico"],
      },
  openGraph: {
    title: BRAND.titleDefault,
    description:
      "Custom woodworking and metalworks shop built on craftsmanship and care.",
    url: BRAND.url,
    siteName: BRAND.name,
    type: "website",
  },
};

// Pinned theme color matches the manifest accent so installed PWAs render
// the status bar / title bar in RELIC gold instead of the default white.
export const viewport: Viewport = {
  themeColor: BRAND.themeColor,
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en-US"
      className={`${raleway.variable} ${geistSans.variable} ${barlow.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <CartProvider>
          <SiteShell>{children}</SiteShell>
          <PwaRegistrar />
        </CartProvider>
      </body>
    </html>
  );
}
