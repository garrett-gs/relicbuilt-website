"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { useEntity } from "./EntityProvider";
import { axiom } from "@/lib/axiom-supabase";
import { cn } from "@/lib/utils";
import {
  LayoutDashboard,
  Hammer,
  Clock,
  CalendarDays,
  Warehouse,
  Users,
  FileText,
  Calculator,
  ShoppingCart,
  Package,
  Receipt,
  Camera,
  Activity,
  Settings,
  LogOut,
  Menu,
  X,
  ExternalLink,
  HardHat,
  ClipboardList,
  Ruler,
  Martini,
  ScanLine,
  Library,
  ListChecks,
  Wrench,
} from "lucide-react";

const navSections = [
  {
    label: "Overview",
    items: [
      { href: "/axiom/dashboard", icon: LayoutDashboard, label: "Dashboard" },
      { href: "/axiom/crew", icon: HardHat, label: "Crew", adminOnly: true },
    ],
  },
  {
    label: "Tools",
    items: [
      { href: "/tools", icon: Wrench, label: "Tools App" },
      { href: "/receipts", icon: Camera, label: "Receipts" },
      { href: "/clock", icon: Clock, label: "Time Clock" },
      { href: "/axiom/inventory?scan=1", icon: ScanLine, label: "Scan to Inventory" },
    ],
  },
  {
    label: "Clients",
    items: [
      { href: "/axiom/customers", icon: Users, label: "Accounts" },
      { href: "/axiom/catalog", icon: Package, label: "Catalog" },
      { href: "/axiom/wallflower", icon: ClipboardList, label: "Wallflower Hub", wallflowerOnly: true },
    ],
  },
  {
    label: "Relics",
    items: [
      { href: "/axiom/projects", icon: Hammer, label: "Relics" },
      // Estimator lives inside a Relic now (open one → Estimate tab). The
      // standalone nav entry only shows on the Wallflower side, where estimating
      // still starts from a work order rather than a Relic hub.
      { href: "/axiom/estimator", icon: Calculator, label: "Estimator", hideOnRelic: true },
      { href: "/axiom/project-library", icon: Library, label: "Project Library" },
      { href: "/axiom/calendar", icon: CalendarDays, label: "Build Calendar" },
      { href: "/axiom/inventory", icon: Warehouse, label: "Inventory" },
    ],
  },
  {
    label: "Parts Studio",
    items: [
      { href: "/axiom/parts-studio", icon: Ruler, label: "Parts Studio" },
      { href: "/axiom/parts-library", icon: Library, label: "Parts Library" },
      { href: "/axiom/bar-designer", icon: Martini, label: "Bar Designer" },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/axiom/invoices", icon: FileText, label: "Invoices" },
      { href: "/axiom/purchase-orders", icon: ShoppingCart, label: "Purchase Orders" },
      { href: "/axiom/expenses", icon: Receipt, label: "Expenses" },
    ],
  },
  {
    label: "Integrations",
    items: [
      { href: "/axiom/hone", icon: ListChecks, label: "Hone" },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/axiom/activity", icon: Activity, label: "Activity Log" },
      { href: "/axiom/settings", icon: Settings, label: "Settings" },
    ],
  },
];

export default function Sidebar() {
  const pathname = usePathname();
  const { signOut, userEmail } = useAuth();
  const { entity, setEntity, hasRelicAccess, locked, brandName, brandEmail, nexusConnected } = useEntity();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isAdminOrManager, setIsAdminOrManager] = useState(false);
  const [isStaff, setIsStaff] = useState(false);
  const [wfPendingCount, setWfPendingCount] = useState(0);
  // The RELIC skin (bronze on black, Relic Blueprint) only on the Relic entity
  const isRelic = entity === "relic";

  // Derive the current page's wordmark from the pathname so the mobile header
  // reads "AXIOM · <PAGE>" the way Nexus reads "NEXUS · <PAGE>". Longest-prefix
  // match so a nested route (/axiom/projects/abc123) still lights up its parent.
  const PAGE_TITLES: Record<string, string> = {
    "/axiom/dashboard": "DASHBOARD",
    "/axiom/projects": "RELICS",
    "/axiom/master-projects": "MASTER PROJECTS",
    "/axiom/project-library": "PROJECT LIBRARY",
    "/axiom/estimator": "ESTIMATOR",
    "/axiom/invoices": "INVOICES",
    "/axiom/purchase-orders": "PURCHASE ORDERS",
    "/axiom/expenses": "EXPENSES",
    "/axiom/receipts": "RECEIPTS",
    "/axiom/timeclock": "TIME CLOCK",
    "/axiom/crew": "CREW",
    "/axiom/customers": "CUSTOMERS",
    "/axiom/companies": "COMPANIES",
    "/axiom/catalog": "CATALOG",
    "/axiom/inventory": "INVENTORY",
    "/axiom/parts-library": "PARTS",
    "/axiom/parts-studio": "PARTS STUDIO",
    "/axiom/bar-designer": "BAR DESIGN",
    "/axiom/wallflower": "WALLFLOWER HUB",
    "/axiom/activity": "ACTIVITY",
    "/axiom/calendar": "CALENDAR",
    "/axiom/hone": "HONE",
    "/axiom/my-tasks": "MY TASKS",
    "/axiom/tasks": "TASKS",
    "/axiom/tracker": "TRACKER",
    "/axiom/shopping": "SHOPPING",
    "/axiom/settings": "SETTINGS",
    "/axiom/portal": "PORTAL",
  };
  const pageTitle = (() => {
    if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname];
    const prefix = Object.keys(PAGE_TITLES)
      .filter((k) => pathname.startsWith(k + "/"))
      .sort((a, b) => b.length - a.length)[0];
    return prefix ? PAGE_TITLES[prefix] : null;
  })();

  useEffect(() => {
    if (!userEmail) return;
    axiom
      .from("settings")
      .select("team_members")
      .limit(1)
      .single()
      .then(({ data }) => {
        if (!data) return;
        const me = (data.team_members || []).find(
          (m: { email?: string }) =>
            m.email?.toLowerCase() === userEmail.toLowerCase()
        );
        if (me && (me.role === "admin" || me.role === "manager" || me.role === "superadmin")) {
          setIsAdminOrManager(true);
        }
        setIsStaff(me?.role === "staff");
      });
  }, [userEmail]);

  // Poll for pending Wallflower work orders. Skip entirely when this
  // deployment isn't connected to a Nexus — there are no work orders to count,
  // and the table shouldn't be hit from the RELIC site.
  useEffect(() => {
    if (!nexusConnected) return;
    function fetchCount() {
      axiom
        .from("wallflower_work_orders")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending")
        .then(({ count }) => {
          setWfPendingCount(count || 0);
        });
    }
    fetchCount();
    const interval = setInterval(fetchCount, 30000);
    return () => clearInterval(interval);
  }, [nexusConnected]);

  const nav = (
    <>
      {/* Product brand — Axiom by Relicon. Consistent across every tenant; a
          tenant's own brand/logo lives on client-facing documents, not here. */}
      {isRelic ? (
      <div className="px-5 py-5 border-b border-border">
        <Link href="/axiom/dashboard" className="flex items-center gap-3" aria-label="RELIC Axiom, dashboard">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/relic/shield-bronze.png"
            alt=""
            className="h-[46px] w-[46px] shrink-0 rounded-full object-cover ring-1 ring-foreground"
          />
          <span className="flex flex-col min-w-0">
            <span className="font-blueprint font-bold text-[22px] leading-none text-foreground">RELIC</span>
            <span className="my-1.5 h-0.5 w-full bg-[var(--accent-lit)]" aria-hidden="true" />
            <span className="font-blueprint text-xs leading-none text-foreground">Axiom</span>
          </span>
        </Link>
      </div>
      ) : (
      <div className="px-5 py-6 border-b border-border">
        <Link href="/axiom/dashboard" className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/shared/relicon-mark-on-dark.svg"
            alt="Axiom by Relicon"
            className="h-7 w-7 shrink-0 object-contain"
          />
          <span className="flex flex-col leading-tight min-w-0">
            <span className="text-lg font-heading font-bold tracking-wide text-foreground">
              Axiom
            </span>
            {brandName && (
              <span className="text-[11px] text-muted font-medium tracking-wide truncate">
                {brandName}
              </span>
            )}
          </span>
        </Link>
      </div>
      )}

      {/* Business entity switcher — only for members granted Relic access, and
          never on a deployment pinned to a single entity. */}
      {hasRelicAccess && !locked && (
        <div className="px-3 pt-3">
          <div className="flex gap-1 bg-background border border-border rounded p-1">
            <button
              onClick={() => setEntity("wallflower_relic")}
              className={cn(
                "flex-1 text-[11px] py-1 rounded transition-colors",
                entity === "wallflower_relic" ? "bg-accent/20 text-accent font-medium" : "text-muted hover:text-foreground"
              )}
            >
              Wallflower
            </button>
            <button
              onClick={() => setEntity("relic")}
              className={cn(
                "flex-1 text-[11px] py-1 rounded transition-colors",
                entity === "relic" ? "bg-accent/20 text-accent font-medium" : "text-muted hover:text-foreground"
              )}
            >
              Relic
            </button>
          </div>
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {navSections.map((section) => {
          const items = section.items
            .filter((item) => !("adminOnly" in item && item.adminOnly) || isAdminOrManager)
            // The Wallflower Hub (internal-client work fed from Nexus) now lives
            // in the single Relic-home workspace, so it is NO LONGER hidden on
            // the Relic entity — only when this workspace has no Nexus at all.
            .filter((item) => !("wallflowerOnly" in item && item.wallflowerOnly && !nexusConnected))
            // Estimator-shaped entries are hidden on the Relic side — open a
            // Relic to estimate; the Estimator route itself still resolves for
            // the drawer and any bookmarked links.
            .filter((item) => !("hideOnRelic" in item && item.hideOnRelic && isRelic))
            // Staff accounts only ever see the Time Clock.
            .filter((item) => !isStaff || item.href === "/clock");
          if (items.length === 0) return null;
          return (
          <div key={section.label} className="mb-5">
            <p className={cn("px-3 mb-1.5",
              isRelic
                ? "text-[13px] font-medium text-[var(--accent-lit)]"
                : "text-[10px] uppercase tracking-widest text-muted/60 font-medium")}>
              {section.label}
            </p>
            {items
              .map((item) => {
              const active = pathname === item.href;
              const isSub = "sub" in item && item.sub;
              const isExternal = "external" in item && item.external;
              if (isExternal) {
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      "flex items-center gap-2 py-1.5 rounded text-xs transition-colors text-muted hover:text-accent",
                      isSub ? "pl-9 pr-3" : "px-3"
                    )}
                  >
                    <ExternalLink size={11} className="shrink-0" />
                    {item.label}
                  </a>
                );
              }
              const badge = item.href === "/axiom/wallflower" && wfPendingCount > 0 ? wfPendingCount : 0;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2 rounded text-sm transition-colors",
                    isRelic && "font-blueprint text-[13px]",
                    active
                      ? isRelic
                        ? "bg-accent text-[var(--on-accent)] font-bold"
                        : "bg-accent/15 text-accent font-medium"
                      : isRelic
                        ? "text-foreground/85 hover:text-foreground hover:bg-[var(--raised)]"
                        : "text-muted hover:text-foreground hover:bg-card"
                  )}
                >
                  <item.icon size={16} className={cn(isRelic && "md:hidden")} />
                  <span className="flex-1">{item.label}</span>
                  {badge > 0 && (
                    <span className={cn(
                      "text-white text-[10px] font-bold min-w-[18px] h-[18px] flex items-center justify-center rounded-full px-1",
                      isRelic ? "bg-[var(--alert)] font-sans" : "bg-red-500"
                    )}>
                      {badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="px-5 py-4 border-t border-border">
        <p className="text-xs text-muted truncate mb-2">{brandEmail}</p>
        <button
          onClick={signOut}
          className="flex items-center gap-2 text-xs text-muted hover:text-foreground transition-colors"
        >
          <LogOut size={14} />
          Sign Out
        </button>
        {/* Powered by Relicon — small + muted, per AXIOM_LOGO_RULES.md §4 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/shared/powered-by-relicon-on-dark.svg"
          alt="Powered by Relicon"
          className="h-5 w-auto mt-4 opacity-75 select-none"
          draggable={false}
        />
      </div>
    </>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className={cn("hidden md:flex flex-col w-56 h-screen border-r border-border fixed left-0 top-0 z-40", isRelic ? "bg-[var(--rail)]" : "bg-card")}>
        {nav}
      </aside>

      {/* Mobile header — matches Nexus's pattern: hamburger on the left,
          RELIC shield + AXIOM wordmark + the current page name centered.
          Replaces the earlier floating hamburger-only button, which left
          every Axiom page feeling un-branded above the fold. */}
      <header
        className={cn(
          "md:hidden fixed top-0 inset-x-0 z-40 border-b border-border backdrop-blur-md",
          isRelic ? "bg-[var(--rail)]/90" : "bg-card/90"
        )}
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="h-14 flex items-center px-4">
          <button
            onClick={() => setMobileOpen(true)}
            className="p-2 -ml-2 text-foreground"
            aria-label="Open navigation"
          >
            <Menu size={22} />
          </button>
          <div className="flex-1 flex items-center justify-center gap-2.5 min-w-0 px-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/relic/shield-bronze-lg.png" alt="" className="h-6 w-6 object-contain shrink-0" />
            <span className="font-blueprint font-bold text-lg tracking-[0.08em] text-foreground">AXIOM</span>
            {pageTitle && (
              <span className="font-blueprint text-sm tracking-[0.1em] text-muted truncate">{pageTitle}</span>
            )}
          </div>
          {/* Spacer matches the hamburger width so the center group stays centered */}
          <div className="w-10 shrink-0" />
        </div>
      </header>

      {/* Mobile drawer */}
      {mobileOpen && (
        <>
          <div
            className="fixed inset-0 bg-black/60 z-50 md:hidden"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            className={cn("fixed left-0 top-0 h-full w-64 border-r border-border z-50 flex flex-col md:hidden overflow-y-auto", isRelic ? "bg-[var(--rail)]" : "bg-card")}
            style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
          >
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-4 text-muted z-10"
              style={{ top: "calc(env(safe-area-inset-top, 0px) + 1rem)" }}
            >
              <X size={20} />
            </button>
            {nav}
          </aside>
        </>
      )}
    </>
  );
}
