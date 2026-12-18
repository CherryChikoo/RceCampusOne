"use client";

import { StartingPasswordAlert } from "@/components/users/starting-password-alert";
import React, { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useKeepHeightOnFilter } from "@/lib/ui/keep-height";
import { useBarSpace, useGlassSupport } from "@/lib/ui/bar-space";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { logoutAndClear, useAppStore } from "@/stores/app-store";
import { SigningOutOverlay } from "@/components/ui/signing-out-overlay";
import { LanguageToggle, useT } from "@/components/providers/language-provider";
import { Tooltip } from "@/components/ui/tooltip";
import { CampusOneLogo } from "@/components/ui/campus-one-logo";
import { PAGE_FOOTER_SLOT_ID } from "@/components/ui/pager-bar";
import { PasswordChangedNotice } from "@/components/users/password-changed-notice";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { AutoHideAlerts } from "@/components/providers/auto-hide-alerts";
import {
  ChevronDown,
  UserCheck,
  LayoutDashboard,
  FileText,
  LogOut,
  Menu,
  X,
  ClipboardCheck,
  History,
  DoorOpen,
  ScanLine,
  GraduationCap,
  Loader2,
  BookOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Briefcase,
  Activity as ActivityIcon,
  BedDouble,
  ContactRound,
  Inbox,
  Network,
  ScrollText,
  Settings as SettingsIcon,
  Ticket,
  UsersRound,
  UserCog,
  Bell as BellIcon,
  HardHat,
  Warehouse,
  Receipt,
  Truck,
  Home,
  Crown,
  ShieldCheck,
} from "lucide-react";
import { useVipPage } from "@/lib/vip/use-vip-nav";
import { useEstateReminders } from "@/lib/estate-reminders";
import { securityTabFor } from "@/lib/security-tab";

/** Used when a layout doesn't pass the person's own title */
const ROLE_FALLBACK: Record<string, string> = {
  ADMIN: "Administrator",
  FACULTY: "Faculty",
  FACULTY_ADMIN: "Head of Department",
  DEAN: "Dean",
  DIRECTOR: "Director",
  WARDEN: "Warden",
  SECURITY: "Security",
  SECURITY_SUPERVISOR: "Campus Supervisor",
  GUARD_SUPERVISOR: "Security Supervisor",
  ESTATE_MANAGER: "Estate Manager",
  CIVIL_ENGINEER: "Civil Engineer",
  CIVIL_SUPERVISOR: "Civil Supervisor",
  RECEPTION: "Reception",
  STUDENT: "Student",
};

export type NavItem = {
  label: string;
  /** Shorter name for the narrow phone bottom bar */
  short?: string;
  href: string;
  icon: React.ReactNode;
  badge?: number;
  /** Other pages of the same section (the item stays lit there too) */
  also?: string[];
};

interface DashboardLayoutProps {
  children: React.ReactNode;
  role: string;
  userName: string;
  userEmail: string;
  onLogout: () => void;
  defaultCollapsed?: boolean;
  /** Shown instead of "<ROLE> Dashboard", e.g. "Dean of Placements" */
  roleTitle?: string;
  /** Profile photo address (null: show the initial) */
  avatarUrl?: string | null;
}

/** College mark + the CampusOne logo + the role line (labels hide when the sidebar is collapsed). */
function BrandMark({ compact = false, roleLine, phoneLogoOnly = false }: { compact?: boolean; roleLine: string; phoneLogoOnly?: boolean }) {
  return (
    <div className="flex items-center min-w-0">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-zinc-900 border border-zinc-800 shadow-card">
        <Image src="/brand/logo-mark.webp" alt="Ramachandra College of Engineering" width={28} height={28} priority />
      </span>
      <div
        className={cn(
          "flex flex-col overflow-hidden whitespace-nowrap min-w-0 ml-3 transition-[opacity,width,margin] duration-[500ms] ease-[cubic-bezier(0.22,0.61,0.36,1)]",
          compact && "lg:w-0 lg:opacity-0 lg:ml-0",
          // Phones (Security): just the logo, so the buttons have room. Phones under 460px, every login:
          // the name does not fit beside the menu, bell, settings and sign-out buttons, so only the logo shows
          phoneLogoOnly ? "max-sm:hidden" : "max-[459px]:hidden"
        )}
      >
        {/* Just the name of the portal (the person's designation is in the top bar) */}
        <CampusOneLogo className="text-[18px] text-zinc-100" />
      </div>
    </div>
  );
}

// ── Laptop sidebar: wide or icons ──────────────────────────
// One value for the whole browser tab, changed only by Collapse / Expand.
// It used to live in the layout's own state, started from the value the server
// rendered; a layout started again from a cached page (router cache, see
// staleTimes in next.config.ts) took that page's old value, so the sidebar
// flipped between wide and icons while moving between sections.
const COLLAPSED_KEY = "gatepass_sidebar_collapsed";
let collapsedChoice: boolean | null = null;
const collapsedListeners = new Set<() => void>();

function readCollapsed(serverValue: boolean): boolean {
  if (collapsedChoice === null) {
    try {
      const saved = localStorage.getItem(COLLAPSED_KEY);
      if (saved === "true" || saved === "false") collapsedChoice = saved === "true";
    } catch {
      // storage blocked: the cookie (server value) decides
    }
  }
  return collapsedChoice ?? serverValue;
}

function saveCollapsed(value: boolean) {
  collapsedChoice = value;
  try {
    localStorage.setItem(COLLAPSED_KEY, String(value));
  } catch {
    // storage blocked: the cookie still keeps it
  }
  // The cookie lets the server draw the sidebar right on a full page load
  document.cookie = `${COLLAPSED_KEY}=${value}; path=/; max-age=31536000`;
  collapsedListeners.forEach((l) => l());
}

/** Nothing to listen to: only tells the server's first paint from the browser's */
const subscribeNothing = () => () => {};

function subscribeCollapsed(listener: () => void) {
  collapsedListeners.add(listener);
  return () => {
    collapsedListeners.delete(listener);
  };
}

/**
 * Kept between pages: some pages (Settings, My Visitors) draw their own copy of this layout, so the
 * sidebar is built afresh there. It reopens at the same scroll, with the highlight where it was.
 */
let lastSideNavScroll = 0;
let lastIndicator: { top: number; height: number } | null = null;

export function DashboardLayout({
  children,
  role,
  userName,
  userEmail,
  defaultCollapsed = false,
  roleTitle,
  avatarUrl = null,
}: DashboardLayoutProps) {
  const t = useT();
  // Who they are (designation / role), not "… Dashboard"
  // Their designation (never the login type); "" = none set: just the name shows
  const roleLine = roleTitle !== undefined ? (roleTitle ? t(roleTitle) : "") : t(ROLE_FALLBACK[role] || role);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Laptop sidebar wide / icons: the tab-wide choice (see readCollapsed), the server's value until hydrated
  const desktopCollapsed = useSyncExternalStore(subscribeCollapsed, () => readCollapsed(defaultCollapsed), () => defaultCollapsed);
  // The sidebar animates only after the page has settled: on opening, the saved open / closed
  // state is applied a moment after the first paint and must not show as an animation
  const [motionReady, setMotionReady] = useState(false);
  // Who is signed in, for code outside React (Security is never signed out by a stray 401)
  useEffect(() => {
    document.documentElement.dataset.role = role;
  }, [role]);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setMotionReady(true)));
    return () => cancelAnimationFrame(id);
  }, []);
  const pathname = usePathname();
  // Changing a filter never makes the page jump up or down
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useKeepHeightOnFilter(scrollRef, contentRef, pathname);
  // The page scrolls under the floating glass bars; keep their space measured
  const mainRef = useRef<HTMLElement>(null);
  const sideNavRef = useRef<HTMLElement>(null);
  // More sections above / below the fold: a soft fade at that edge and a small ▾ under the list
  const [navMore, setNavMore] = useState({ up: false, down: false });
  const navMask =
    navMore.up || navMore.down
      ? `linear-gradient(to bottom, ${navMore.up ? "transparent 0, rgba(0,0,0,0.35) 14px, #000 34px" : "#000 0"}, ${navMore.down ? "#000 calc(100% - 34px), rgba(0,0,0,0.35) calc(100% - 14px), transparent 100%" : "#000 100%"})`
      : undefined;
  useEffect(() => {
    const nav = sideNavRef.current;
    if (!nav) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const up = nav.scrollTop > 4;
      const down = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 4;
      setNavMore((m) => (m.up === up && m.down === down ? m : { up, down }));
    };
    // At most once a frame while scrolling (keeps the scroll smooth)
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    nav.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(nav);
    return () => {
      nav.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  // Same scroll as on the last page (set before it is drawn), and remembered as it changes
  useLayoutEffect(() => {
    const nav = sideNavRef.current;
    if (!nav) return;
    nav.scrollTop = lastSideNavScroll;
    const save = () => {
      lastSideNavScroll = nav.scrollTop;
    };
    nav.addEventListener("scroll", save, { passive: true });
    return () => nav.removeEventListener("scroll", save);
  }, []);
  // The section tapped in the sidebar lights up at once (before its page arrives); the real page takes over after
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [navPath, setNavPath] = useState(pathname);
  if (navPath !== pathname) {
    setNavPath(pathname);
    setPendingHref(null);
  }
  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const footerSlotRef = useRef<HTMLDivElement>(null);
  useBarSpace(mainRef, headerRef, navRef, footerSlotRef);
  // Security has solid bars (no glass): no frame-rate checks needed there
  useGlassSupport(role !== "SECURITY");

  // Clear all cached client data before ending the server session
  const [signingOut, setSigningOut] = useState(false);
  const handleLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSidebarOpen(false);
    // Success leaves for the sign-in page (the overlay stays until then); a failure says so
    // and lets the person try again
    if (!(await logoutAndClear())) setSigningOut(false);
  };

  // Estate logins: counts on Bills, Work vehicles and Coolie payments (live topics + opening a page, no polling)
  const estateReminders = useEstateReminders(role === "ESTATE_MANAGER" || role === "CIVIL_ENGINEER" || role === "CIVIL_SUPERVISOR");
  // Mentor approval: counts on Requests (live through the store; shown only in the browser so the server HTML matches)
  const mounted = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const mentorWaiting = useAppStore((s) => (role === "FACULTY" || role === "FACULTY_ADMIN" ? Number(s.data?.mentorPendingCount) || 0 : 0));
  const hodWaiting = useAppStore((s) => {
    if (role !== "FACULTY_ADMIN") return 0;
    const st = s.data?.dashboard?.stats;
    return Math.max(0, (Number(st?.facultyPending) || 0) + (Number(st?.studentPending) || 0));
  });
  // VIP Protocol: "VIP guests" after My Visitors for those who can add VIP guests
  const vipPage = useVipPage(role);
  let navItems: NavItem[] = [];
  if (role === "ADMIN") navItems = adminNavItems;
  else if (role === "FACULTY") {
    navItems = mounted && mentorWaiting > 0 ? facultyNavItems.map((i) => (i.href === "/faculty/requests" ? { ...i, badge: mentorWaiting } : i)) : facultyNavItems;
  } else if (role === "FACULTY_ADMIN") {
    const n = mentorWaiting + hodWaiting;
    navItems = mounted && n > 0 ? facultyAdminNavItems.map((i) => (i.href === "/faculty-admin/requests" ? { ...i, badge: n } : i)) : facultyAdminNavItems;
  }
  else if (role === "WARDEN") navItems = wardenNavItems;
  else if (role === "SECURITY") navItems = securityNavItems;
  else if (role === "DIRECTOR") navItems = directorNavItems;
  else if (role === "DEAN") navItems = deanNavItems;
  else if (role === "SECURITY_SUPERVISOR") navItems = supervisorNavItems;
  else if (role === "GUARD_SUPERVISOR") navItems = guardSupervisorNavItems;
  else if (role === "RECEPTION") navItems = receptionNavItems;
  else if (role === "CIVIL_SUPERVISOR") {
    // Home · Work vehicles · Registers (a count on Work vehicles: photos due + vehicles not started)
    const v = estateReminders?.vehicles;
    const due = v ? v.photoDue + v.notStarted : 0;
    navItems = civilSupervisorNavItems.map((i) => (i.href === "/estate/vehicles" && due ? { ...i, badge: due } : i));
  } else if (role === "ESTATE_MANAGER" || role === "CIVIL_ENGINEER") {
    const b = estateReminders;
    const badges: Record<string, number> = b
      ? {
          "/estate/bills": b.bills.none + b.bills.unpaid,
          "/estate/vehicles": b.vehicles.photoDue + b.vehicles.notStarted + b.vehicles.unpaid,
          "/estate/coolies": b.coolies.unpaidEarlier + b.coolies.unpaidToday,
        }
      : {};
    navItems = estateNavItems.map((i) => (badges[i.href] ? { ...i, badge: badges[i.href] } : i));
  }

  const handleNavigation = () => {
    setSidebarOpen(false);
  };

  if (vipPage && !navItems.some((i) => i.href === vipPage)) {
    const at = navItems.findIndex((i) => i.href.endsWith("/my-visitors"));
    const item: NavItem = { label: "VIP guests", href: vipPage, icon: <Crown className="h-5 w-5" /> };
    navItems = at >= 0 ? [...navItems.slice(0, at + 1), item, ...navItems.slice(at + 1)] : [...navItems, item];
  }

  // Security and the Civil Supervisor: simple screens, the bottom bar is their navigation on every size
  const simpleBar = role === "SECURITY" || role === "CIVIL_SUPERVISOR";
  const isMobileNavRole = role === "STUDENT" || simpleBar;
  // Staff sections whose page reads the browser store are pre-loaded in full (the
  // page, not just its loading screen), so a tap opens them at once. Pages that
  // load their own data on the server (see HEAVY_PAGE) are left
  // to load when tapped: pre-loading them all at once competed with the
  // dashboard's own data for database connections and slowed everything down.
  const fullPrefetch = (href: string) =>
    role !== "STUDENT" && !HEAVY_PAGE.test(href) ? true : undefined;
  // Security works from the bottom bar only (no sidebar / ☰ menu); Settings is the gear in the top bar
  const hasSidebar = navItems.length > 0 && !simpleBar;
  // Security's phone bar: 4 sections + the centre Scan button (Settings stays in the ☰ menu)
  // Reception: a phone-only (< md) bar with its five sections; Settings stays the gear in the top bar
  const receptionPhoneBar = role === "RECEPTION";
  const bottomNavItems =
    role === "SECURITY"
      ? navItems.filter((i) => i.href !== "/security/scan" && i.href !== "/settings")
      : receptionPhoneBar
        ? navItems.filter((i) => !i.href.endsWith("/settings")).map((i) => (i.href === "/reception/visitors" ? { ...i, label: "Visitors" } : i))
        : navItems;

  // (No page-scroll lock for the phone drawer: the page never scrolls behind its full-screen
  // overlay, and locking it re-styled the whole page in the first frame of the slide — the stutter)

  // Auto-close sidebar on route change
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const ROOT_PATHS = ["/admin", "/faculty", "/faculty-admin", "/director", "/dean", "/supervisor", "/warden", "/student", "/security", "/estate", "/reception"];
  // Marked only once running in the browser: the server's page address can differ
  // from the browser's (e.g. after a redirect), and a different highlight in the
  // first paint is a hydration error. The first paint has none; it follows at once.
  const inBrowser = useSyncExternalStore(subscribeNothing, () => true, () => false);
  // Security: every page lights its bottom tab (a book opened from Passes keeps Passes lit)
  const securityTab = role === "SECURITY" && inBrowser ? securityTabFor(pathname) : null;
  const isActivePath = (href: string, also?: string[]): boolean => {
    // Another page of the same section (e.g. Passes → Activity)
    if (also && inBrowser && also.some((p) => pathname === p || pathname.startsWith(p + "/"))) return true;
    if (role === "SECURITY" && href.startsWith("/security") && href !== "/security/scan") return securityTab === href;
    return (
      inBrowser &&
      (ROOT_PATHS.includes(href)
        ? pathname === href
        : pathname === href || (pathname.startsWith(href + "/") && href !== "/"))
    );
  };

  // Initials without the title: "Dr. G Chamundeswari" → "GC"
  const nameWords = userName.replace(/^(dr|prof|mr|mrs|ms|sri|smt)\.?\s+/i, "").split(/\s+/).filter(Boolean);
  const initial = ((nameWords[0]?.[0] ?? "") + (nameWords.length > 1 ? nameWords[nameWords.length - 1][0] : "")).toUpperCase() || userName.charAt(0).toUpperCase();
  // The page glides with the sidebar: it takes its new size in ONE layout, then slides from
  // where it was to its new place on the graphics card (transform + a soft fade only —
  // nothing is re-laid out or repainted during the animation, so no lag)
  const glideFrom = useRef<number | null>(null);
  const toggleCollapsed = () => {
    // Where the page is on screen right now (mid-glide too), so the next glide continues from there
    glideFrom.current = mainRef.current?.getBoundingClientRect().left ?? null;
    saveCollapsed(!desktopCollapsed);
  };
  useLayoutEffect(() => {
    const from = glideFrom.current;
    glideFrom.current = null;
    const el = mainRef.current;
    if (from === null || !el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const header = headerRef.current;
    const content = contentRef.current;
    // A tap during a glide: stop it first (no leftover animation)
    for (const x of [header, content]) x?.getAnimations().forEach((an) => an.cancel());
    const dx = from - el.getBoundingClientRect().left;
    if (Math.abs(dx) < 1) return;
    // The page is NOT slid (sliding the whole page cut off its right edge mid-way, and its cards
    // re-arranged in one step — the odd feel). Instead:
    // - the top bar glides from its old place with the sidebar (small, on its own layer);
    header?.animate([{ transform: `translateX(${dx}px)` }, { transform: "translateX(0)" }], {
      duration: 500,
      easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
    });
    // - the page content is briefly hidden and fades in already in its new layout, so the
    //   re-arranging is never seen (opacity only, on the graphics card).
    content?.animate(
      [
        { opacity: 0, transform: "translateY(4px)" },
        { opacity: 0, transform: "translateY(4px)", offset: 0.3 },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 520, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" }
    );
  }, [desktopCollapsed]);
  // The page the person is on (its name and icon in the top bar)
  const activeItem = navItems.find((i) => isActivePath(i.href, i.also));
  const activeHref = pendingHref ?? activeItem?.href ?? null;
  const warmed = useRef(new Set<string>());
  const navRouter = useRouter();
  // Hover intent: only a pointer that stays ~150 ms on a section loads it (scrolling past loads nothing)
  const warmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelWarmNav = () => {
    if (warmTimer.current) clearTimeout(warmTimer.current);
    warmTimer.current = null;
  };
  const warmNavSoon = (href: string) => {
    cancelWarmNav();
    warmTimer.current = setTimeout(() => warmNav(href), 150);
  };
  const warmNav = (href: string) => {
    if (warmed.current.has(href) || href === activeItem?.href) return;
    warmed.current.add(href);
    try {
      navRouter.prefetch(href);
    } catch {}
  };
  // Settings: this login's own page (inside the same frame) when it has one
  const settingsHref = navItems.find((i) => i.href.endsWith("/settings"))?.href ?? "/settings";
  const onSettings = pathname === "/settings" || pathname === settingsHref;

  // One highlight that slides from section to section (instead of jumping), and the list scrolls
  // smoothly to keep the chosen section in view
  const [indicator, setIndicator] = useState<{ top: number; height: number; animate: boolean } | null>(() =>
    lastIndicator ? { ...lastIndicator, animate: false } : null
  );
  useLayoutEffect(() => {
    const nav = sideNavRef.current;
    if (!nav) return;
    const place = (animate: boolean) => {
      const link = activeHref ? nav.querySelector<HTMLElement>(`[data-nav-href="${CSS.escape(activeHref)}"]`) : null;
      if (!link) return setIndicator(null);
      const top = link.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop;
      const height = link.offsetHeight;
      lastIndicator = { top, height };
      setIndicator((prev) => (prev && prev.top === top && prev.height === height ? prev : { top, height, animate: animate && !!prev }));
    };
    place(true);
    const link = activeHref ? nav.querySelector<HTMLElement>(`[data-nav-href="${CSS.escape(activeHref)}"]`) : null;
    // Only when it is not fully in view already (then a smooth glide, never a jump)
    if (link) {
      const n = nav.getBoundingClientRect();
      const r = link.getBoundingClientRect();
      if (r.top < n.top || r.bottom > n.bottom) link.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    const ro = new ResizeObserver(() => place(false));
    ro.observe(nav);
    return () => ro.disconnect();
  }, [activeHref, desktopCollapsed]);

  return (
    <div className="flex h-[100dvh] bg-zinc-950 overflow-hidden">
      {/* Mobile overlay: always there, fading in and out with the drawer (no blur: a blurred
          full-screen layer is redrawn on every frame of the slide — the stutter on phones) */}
      {hasSidebar && (
        <div
          aria-hidden="true"
          className={cn(
            "fixed inset-0 z-40 bg-zinc-100/45 transition-opacity duration-300 ease-out will-change-[opacity] lg:hidden",
            sidebarOpen ? "opacity-100" : "pointer-events-none opacity-0"
          )}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar: floating glass panel (drawer on mobile) */}
      {hasSidebar && (
        <aside
          className={cn(
            // Solid (not frosted): it slides over the page, where a blur would cost the most
            "fixed inset-y-0 left-0 z-50 flex flex-col glass-solid duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] lg:duration-[500ms] lg:ease-[cubic-bezier(0.22,0.61,0.36,1)]",
            // Phones: the drawer slides on the graphics card (its own layer, ready before the tap)
            "max-lg:will-change-transform max-lg:[contain:layout_paint]",
            // Phones: fully solid white with a clear edge, so nothing behind shows through the menu
            "max-lg:bg-white! max-lg:shadow-[12px_0_40px_-12px_rgba(16,24,40,0.35)]",
            motionReady && "transition-[translate,width]",
            // Labels and icons inside stay still while the page opens too
            !motionReady && "[&_*]:transition-none!",
            // Desktop: floats beside the page (not part of its layout), so opening / closing it
            // animates the sidebar alone instead of re-laying out the whole page on every frame
            "lg:inset-y-3 lg:left-3 lg:translate-x-0 lg:rounded-[28px] lg:shadow-card",
            sidebarOpen ? "translate-x-0" : "-translate-x-full",
            desktopCollapsed ? "lg:w-[84px]" : "lg:w-64",
            "w-72 rounded-r-[28px]"
          )}
        >
          <div className="flex items-center justify-between px-4 pt-5 pb-4">
            <BrandMark compact={desktopCollapsed} roleLine={roleLine} />
            <button
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden flex h-11 w-11 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-950 hover:text-zinc-200 transition-colors"
              aria-label={t("Close menu")}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col">
          {/* More above: a small round ▴ floating over the soft top edge (takes no space; tap to scroll up) */}
          <div className={cn("pointer-events-none absolute inset-x-0 z-20 flex justify-center transition-opacity duration-200", "top-1", navMore.up ? "opacity-100" : "opacity-0")}>
            <button
              type="button"
              tabIndex={navMore.up ? 0 : -1}
              onClick={() => sideNavRef.current?.scrollBy({ top: -sideNavRef.current.clientHeight * 0.7, behavior: "smooth" })}
              aria-label={t("More sections above")}
              className={cn("flex h-6 w-6 items-center justify-center rounded-full bg-white text-orange-600 shadow-[0_4px_10px_-6px_rgba(207,62,37,0.6)] ring-1 ring-orange-200 transition-colors hover:bg-orange-50", navMore.up && "pointer-events-auto")}
            >
              <ChevronDown className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
            </button>
          </div>
          {/* Where sections are hidden, the list itself dissolves softly into the edge (no hard cut) */}
          <nav ref={sideNavRef} className="scrollbar-none relative flex-1 overflow-y-auto px-3 py-2 space-y-1" style={navMask ? { maskImage: navMask, WebkitMaskImage: navMask } : undefined} aria-label="Main">
            {/* The chosen section's white card: one piece that glides to the section you pick */}
            {indicator && (
              <div
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-x-3 top-0 rounded-2xl border border-zinc-800/80 bg-zinc-900 shadow-card",
                  indicator.animate && "transition-[transform,height] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] motion-reduce:transition-none"
                )}
                style={{ transform: `translateY(${indicator.top}px)`, height: indicator.height }}
              />
            )}
            {navItems.map((item) => {
              const isActive = item.href === activeHref;
              return (
                <Tooltip key={item.href} label={t(item.label)} side="right" disabled={!desktopCollapsed} className="block">
                <Link
                  href={item.href}
                  data-nav-href={item.href}
                  prefetch={fullPrefetch(item.href)}
                  // Sections below the fold (never seen, so never pre-loaded) start loading the moment
                  // the pointer reaches them or a finger touches them
                  // Starts loading when the pointer rests on it (not while scrolling past), or on a tap / keyboard focus
                  onPointerEnter={() => warmNavSoon(item.href)}
                  onPointerLeave={cancelWarmNav}
                  onPointerDown={() => warmNav(item.href)}
                  onFocus={() => warmNav(item.href)}
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0 && item.href !== activeItem?.href) setPendingHref(item.href);
                    handleNavigation();
                  }}
                  aria-label={desktopCollapsed ? t(item.label) : undefined}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "group relative flex items-center rounded-2xl px-3 py-2.5 text-sm transition-colors duration-200 overflow-hidden border border-transparent",
                    isActive
                      ? // The white card under it is the gliding highlight (until it is measured, the link draws its own)
                        cn("text-zinc-100 font-medium", !indicator && "bg-zinc-900 shadow-card border-zinc-800/80")
                      : "text-zinc-400 hover:bg-zinc-900/70 hover:text-zinc-200"
                  )}
                >
                  <span
                    className={cn(
                      "relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors [&>svg]:h-[18px] [&>svg]:w-[18px]",
                      isActive ? "icon-tile" : "text-zinc-500 group-hover:text-zinc-300"
                    )}
                  >
                    {item.icon}
                    {/* Collapsed sidebar: the count sits on the icon */}
                    {desktopCollapsed && item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={cn(
                          // On the icon's top-right corner (never covering the icon), with a white edge
                          "absolute -right-2 -top-1.5 hidden h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ring-2 ring-white lg:flex",
                          isActive ? "bg-white text-orange-600 shadow-[0_2px_6px_rgba(16,24,40,0.2)]" : "bg-[#f2492f] text-white"
                        )}
                      >
                        {item.badge > 99 ? "99+" : item.badge}
                      </span>
                    )}
                  </span>
                  <span
                    className={cn(
                      "flex flex-1 items-center justify-between min-w-0 ml-3 whitespace-nowrap transition-[opacity,width,margin] duration-[500ms] ease-[cubic-bezier(0.22,0.61,0.36,1)]",
                      desktopCollapsed && "lg:w-0 lg:flex-none lg:opacity-0 lg:ml-0"
                    )}
                  >
                    <span className="truncate">{t(item.label)}</span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ff634a] text-[10px] font-semibold text-white px-1.5 shrink-0">
                        {item.badge > 99 ? "99+" : item.badge}
                      </span>
                    )}
                  </span>
                </Link>
                </Tooltip>
              );
            })}
          </nav>
          {/* More below: a small round ▾ sitting on the divider under the list (covers no section; tap to scroll down) */}
          <div className={cn("pointer-events-none absolute inset-x-0 z-20 flex justify-center transition-opacity duration-200", "-bottom-2 translate-y-1/2", navMore.down ? "opacity-100" : "opacity-0")}>
            <button
              type="button"
              tabIndex={navMore.down ? 0 : -1}
              onClick={() => sideNavRef.current?.scrollBy({ top: sideNavRef.current.clientHeight * 0.7, behavior: "smooth" })}
              aria-label={t("More sections below")}
              className={cn("flex h-6 w-6 items-center justify-center rounded-full bg-white text-orange-600 shadow-[0_4px_10px_-6px_rgba(207,62,37,0.6)] ring-1 ring-orange-200 transition-colors hover:bg-orange-50 motion-safe:animate-[navNudge_1.8s_ease-in-out_infinite]", navMore.down && "pointer-events-auto")}
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          </div>
          {/* Collapse toggle (desktop) + sign out: set apart from the pages by a hairline */}
          <div className="mx-3 mb-1 mt-2 h-px bg-gradient-to-r from-transparent via-zinc-800 to-transparent" aria-hidden="true" />
          <div className="px-3 pb-4 pt-2 space-y-1">
            <Tooltip label={desktopCollapsed ? t("Expand sidebar") : t("Collapse sidebar")} side="right" disabled={!desktopCollapsed} className="hidden lg:block">
            <button
              onClick={toggleCollapsed}
              className={cn(
                "hidden lg:flex w-full items-center overflow-hidden rounded-2xl px-3 py-2.5 text-sm text-zinc-400 hover:bg-zinc-900/70 hover:text-zinc-200 transition-colors"
              )}
              aria-label={desktopCollapsed ? t("Expand sidebar") : t("Collapse sidebar")}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center">
                {desktopCollapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
              </span>
              <span className={cn("ml-3 truncate whitespace-nowrap transition-[opacity,width,margin] duration-[500ms] ease-[cubic-bezier(0.22,0.61,0.36,1)]", desktopCollapsed && "w-0 opacity-0 ml-0")}>
                {t("Collapse")}
              </span>
            </button>
            </Tooltip>
            <Tooltip label={t("Sign out")} side="right" disabled={!desktopCollapsed} className="block">
            <button
              type="button"
              onClick={handleLogout}
              disabled={signingOut}
              aria-busy={signingOut}
              className={cn(
                "flex w-full items-center overflow-hidden rounded-2xl px-3 py-2.5 text-sm text-zinc-400 hover:bg-red-500/10 hover:text-red-400 transition-colors disabled:opacity-60 disabled:cursor-wait",
              )}
            >
              {/* Red tile: signing out stands apart from the pages */}
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#f87171] to-[#dc2626] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_6px_14px_-8px_rgba(220,38,38,0.6)]">
                {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
              </span>
              <span className={cn("ml-3 truncate whitespace-nowrap transition-[opacity,width,margin] duration-[500ms] ease-[cubic-bezier(0.22,0.61,0.36,1)]", desktopCollapsed && "lg:w-0 lg:opacity-0 lg:ml-0")}>{signingOut ? t("Signing out…") : t("Sign out")}</span>
            </button>
            </Tooltip>
          </div>
        </aside>
      )}

      {/* Main: the page scrolls under the floating glass bars (top bar, page
          controls, bottom bar); useBarSpace keeps the space they cover measured */}
      <main
        ref={mainRef}
        className={cn(
          "flex-1 flex flex-col min-w-0 max-w-full overflow-hidden relative",
          // Room for the floating desktop sidebar (12px gap + its width). Not animated: an
          // animated edge resizes and repaints every card on every frame (the lag); the page
          // takes its new place in one step while the sidebar alone glides
          hasSidebar && (desktopCollapsed ? "lg:ml-[96px]" : "lg:ml-[268px]")
        )}
      >
        {/* Top bar: glass */}
        <header
          ref={headerRef}
          // Same width as the page content (fills beside the sidebar, up to 100rem), so the edges line up
          className="absolute top-3 inset-x-3 sm:inset-x-4 lg:inset-x-6 max-w-[100rem] z-30 flex items-center gap-3 rounded-[22px] glass shadow-card px-3 sm:px-4 py-2.5"
        >
          {hasSidebar ? (
            <button
              onClick={() => setSidebarOpen(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-950 hover:text-zinc-200 transition-colors lg:hidden"
              aria-label={t("Open menu")}
            >
              <Menu className="h-5 w-5" />
            </button>
          ) : null}
          <div className={cn("min-w-0", hasSidebar ? "lg:hidden" : "")}>
            <BrandMark roleLine={roleLine} phoneLogoOnly={simpleBar} />
          </div>
          {/* Desktop: the page you are on, with its icon */}
          {hasSidebar && activeItem && (
            <div className="hidden min-w-0 items-center gap-3 pl-1 lg:flex">
              <span className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl [&>svg]:h-[18px] [&>svg]:w-[18px]">
                {activeItem.icon}
              </span>
              <span className="truncate text-[15px] font-semibold tracking-tight text-zinc-100">{t(activeItem.label)}</span>
            </div>
          )}

          <div className="flex-1" />

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {simpleBar && <LanguageToggle />}
            <NotificationBell showTest={role !== "SECURITY"} />
            {/* Settings: its own button for every login (lights up on the Settings page) */}
            {(
              <Tooltip label={t("Settings")} side="bottom" className="inline-flex">
                <Link
                  href={settingsHref}
                  aria-label={t("Settings")}
                  aria-current={onSettings ? "page" : undefined}
                  onClick={() => {
                    if (!onSettings && navItems.some((i) => i.href === settingsHref)) setPendingHref(settingsHref);
                  }}
                  className={cn(
                    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors",
                    onSettings
                      ? "border-orange-500/20 bg-orange-500/10 text-orange-400"
                      : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:bg-zinc-950 hover:text-zinc-200"
                  )}
                >
                  <SettingsIcon className="h-[18px] w-[18px]" />
                </Link>
              </Tooltip>
            )}
            {/* Profile: a fixed picture (their photo once uploaded, else initials), name and role — not a button */}
            <span className="hidden h-8 w-px bg-zinc-800 lg:block" aria-hidden="true" />
            <div className="hidden min-w-0 shrink-0 items-center gap-3 rounded-full border border-orange-500/15 bg-white py-1.5 pl-1.5 pr-1.5 shadow-[0_8px_20px_-16px_rgba(207,62,37,0.45)] sm:flex lg:pr-5">
              {/* One even coral ring, a white gap, then the photo / initial (block-level: no stray line height) */}
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt=""
                  width={36}
                  height={36}
                  className="block h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-white shadow-[0_6px_14px_-8px_rgba(207,62,37,0.6)]"
                />
              ) : (
                <span
                  className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold tracking-wide"
                  aria-hidden="true"
                >
                  {initial}
                </span>
              )}
              <span className="hidden min-w-0 flex-col justify-center leading-tight lg:flex">
                <span className="max-w-[210px] truncate text-sm font-semibold text-zinc-100">{userName}</span>
                {roleLine && <span className="mt-0.5 max-w-[220px] truncate text-[11px] font-semibold text-orange-600">{roleLine.split(" · ")[0]}</span>}
                {roleLine.includes(" · ") && (
                  <span className="max-w-[220px] truncate text-[11px] text-zinc-500">{roleLine.split(" · ").slice(1).join(" · ")}</span>
                )}
              </span>
            </div>
            {/* Sign out lives in the sidebar on desktop; keep it here for pages without a sidebar and on phones */}
            <button
              type="button"
              onClick={handleLogout}
              disabled={signingOut}
              aria-busy={signingOut}
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-xs font-medium text-zinc-300 hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-400 transition-colors disabled:opacity-60 disabled:cursor-wait",
                hasSidebar && "lg:hidden"
              )}
              title={t("Sign out")}
            >
              {signingOut ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
              <span className="sr-only">{signingOut ? t("Signing out…") : t("Sign out")}</span>
            </button>
          </div>
        </header>

        {/* Page content */}
        <div
          ref={scrollRef}
          data-page-scroll
          // Security has no sidebar: its pages stay centred under the bottom bar
          data-centred={simpleBar ? "" : undefined}
          // Solid page colour behind the scrolling content: Chrome can then scroll it on the
          // graphics card (a see-through scroll area is re-drawn by the processor instead)
          className="scrollbar-none flex-1 min-w-0 max-w-full overflow-y-auto overflow-x-hidden bg-zinc-950 px-3 sm:px-4 lg:px-6"
          style={{
            // Before the first measurement: the usual bar sizes
            paddingTop: "calc(var(--bar-top, 4.75rem) + 1.25rem)",
            // Anything scrolled into view (a heading, a field) stops below the floating top bar
            scrollPaddingTop: "calc(var(--bar-top, 4.75rem) + 0.75rem)",
            paddingBottom: `calc(var(--bar-bottom, ${role === "SECURITY" ? "8.5rem" : isMobileNavRole ? "6rem" : "0px"}) + 1.5rem)`,
          }}
        >
          <div ref={contentRef}>
            <PasswordChangedNotice />
            <StartingPasswordAlert />
            <AutoHideAlerts role={role} />
            <div key={pathname} className="page-enter">
              {children}
            </div>
          </div>
        </div>

        {/* Phones / tablets: pull down at the very top to reload (Chrome's own cannot, the page scrolls in a box) */}

        {/* Pagination bars (PagerBar) dock here: floating just above the bottom bar */}
        <div
          ref={footerSlotRef}
          id={PAGE_FOOTER_SLOT_ID}
          className="absolute inset-x-0 z-30 px-3 sm:px-4 lg:px-6 empty:hidden"
          style={{ bottom: "calc(var(--nav-space, 0px) + 0.75rem)" }}
        />
      </main>

      {signingOut && <SigningOutOverlay />}

      {/* Mobile bottom navigation: floating glass bar */}
      {(isMobileNavRole || receptionPhoneBar) && navItems.length > 0 && (
        <nav
          ref={navRef}
          className={cn(
            "fixed bottom-3 z-40 flex items-center justify-around rounded-[26px] glass shadow-card px-1 h-16",
            // Security has no sidebar: the bar is their navigation on every screen size
            simpleBar ? "left-3 right-3 lg:left-1/2 lg:right-auto lg:w-[520px] lg:-translate-x-1/2" : cn("left-3 right-3", receptionPhoneBar ? "md:hidden" : "lg:hidden"),
            // Security / Civil Supervisor: a clear orange edge so the bar stands out from the page
            simpleBar && "border-[1.5px]! border-orange-500/60!"
          )}
          style={{ marginBottom: "env(safe-area-inset-bottom)" }}
          aria-label="Main"
        >
          {bottomNavItems.map((item, index) => {
            const isActive = isActivePath(item.href, item.also);
            const link = (
              <Link
                key={item.href}
                href={item.href}
                // The whole page, not just its loading screen (see fullPrefetch)
                prefetch={fullPrefetch(item.href)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "relative flex min-w-0 flex-col items-center justify-center w-full h-full gap-0.5 px-0.5 transition-colors",
                  isActive ? "text-orange-400" : "text-zinc-500 hover:text-zinc-300"
                )}
              >
                <span
                  className={cn(
                    "flex h-8 w-12 items-center justify-center rounded-full transition-colors [&>svg]:h-5 [&>svg]:w-5",
                    isActive && "bg-orange-500/10"
                  )}
                >
                  {item.icon}
                </span>
                <span className="nav-label text-[10px] font-medium tracking-tight truncate max-w-full text-center">{t(item.short ?? item.label)}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute top-1 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ff634a] text-[9px] font-semibold text-white px-1">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                )}
              </Link>
            );
            // Security: the QR scanner is always one tap away, in the middle of the bar
            if (role !== "SECURITY" || index !== 1) return link;
            return (
              <React.Fragment key={item.href}>
                {link}
                <Link
                  href="/security/scan?scan=1"
                  prefetch
                  aria-label={t("Scan QR")}
                  onClick={(e) => {
                    // Already on the scan page (e.g. after a scan or Cancel): the
                    // address wouldn't change, so ask the page to open the camera now
                    if (pathname === "/security/scan") {
                      e.preventDefault();
                      window.dispatchEvent(new Event("gatepass:open-scanner"));
                    }
                  }}
                  className="relative -mt-8 flex w-full flex-col items-center gap-1"
                >
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-orange-600 text-white ring-4 ring-zinc-950 shadow-[0_14px_28px_-10px_rgba(207,62,37,0.75)] active:scale-95 transition-transform">
                    <ScanLine className="h-7 w-7" />
                  </span>
                  <span className="text-[10px] font-semibold text-orange-400">{t("Scan")}</span>
                </Link>
              </React.Fragment>
            );
          })}
        </nav>
      )}
    </div>
  );
}


// ──────────────────────────────────────────────────────────────
// Pre-built nav items per role
// ──────────────────────────────────────────────────────────────

export const adminNavItems: NavItem[] = [
  { label: "Dashboard", href: "/admin", icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: "User Management", href: "/admin/users", icon: <UsersRound className="h-5 w-5" /> },
  { label: "Gate Management", href: "/admin/gates", icon: <DoorOpen className="h-5 w-5" /> },
  { label: "Mentors", href: "/admin/mentors", icon: <UserCog className="h-5 w-5" /> },
  { label: "Promotion", href: "/admin/promotion", icon: <GraduationCap className="h-5 w-5" /> },
  { label: "Activity Logs", href: "/admin/activity", icon: <ActivityIcon className="h-5 w-5" /> },
  { label: "Registers", href: "/admin/registers", icon: <BookOpen className="h-5 w-5" /> },
  { label: "Notifications", href: "/admin/notifications", icon: <BellIcon className="h-5 w-5" /> },
  { label: "Settings", href: "/admin/settings", icon: <SettingsIcon className="h-5 w-5" /> },
  // The following pages are not yet implemented in the initial build:
  // { label: "All Permissions", href: "/admin/permissions", icon: <ClipboardCheck className="h-5 w-5" /> },
  // { label: "Movement Log", href: "/admin/movements", icon: <History className="h-5 w-5" /> },
  // { label: "Audit Log", href: "/admin/audit", icon: <FileText className="h-5 w-5" /> },
];


export const facultyNavItems: NavItem[] = [
  { label: "Dashboard", href: "/faculty", icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: "My Passes", href: "/faculty/apply", icon: <Ticket className="h-5 w-5" /> },
  { label: "Passes", href: "/faculty/requests", icon: <Inbox className="h-5 w-5" />, also: ["/faculty/activity"] },
  { label: "My Students", href: "/faculty/students", icon: <GraduationCap className="h-5 w-5" /> },
  { label: "My Visitors", href: "/faculty/my-visitors", icon: <UserCheck className="h-5 w-5" /> },
  { label: "Settings", href: "/faculty/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

export const facultyAdminNavItems: NavItem[] = [
  { label: "Dashboard", href: "/faculty-admin", icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: "Passes", href: "/faculty-admin/requests", icon: <Inbox className="h-5 w-5" />, also: ["/faculty-admin/activity"] },
  { label: "Students", href: "/faculty-admin/students", icon: <GraduationCap className="h-5 w-5" /> },
  { label: "Faculty", href: "/faculty-admin/faculty", icon: <Briefcase className="h-5 w-5" /> },
  { label: "Mentors", href: "/faculty-admin/mentors", icon: <UserCog className="h-5 w-5" /> },
  { label: "My Visitors", href: "/faculty-admin/my-visitors", icon: <UserCheck className="h-5 w-5" /> },
  { label: "Settings", href: "/faculty-admin/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

export const wardenNavItems: NavItem[] = [
  { label: "Dashboard", href: "/warden", icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: "Hostel Students", href: "/warden/students", icon: <BedDouble className="h-5 w-5" /> },
  { label: "Passes", href: "/warden/requests", icon: <Inbox className="h-5 w-5" />, also: ["/warden/activity"] },
  { label: "Scan Hostel Pass", href: "/warden/scan", icon: <ScanLine className="h-5 w-5" /> },
  { label: "My Visitors", href: "/warden/my-visitors", icon: <UserCheck className="h-5 w-5" /> },
  { label: "Settings", href: "/warden/settings", icon: <SettingsIcon className="h-5 w-5" /> },
  // Unimplemented:
  // { label: "Approval History", href: "/warden/history", icon: <History className="h-5 w-5" /> },
];

/**
 * Sections that still load their own (larger) data on the server: not pre-loaded.
 * Passes (and the old Activity paths, which redirect to it) and My Visitors open at
 * once and load in the browser, so they are pre-loaded like the rest.
 */
const HEAVY_PAGE = /\/settings(\/|$)/;

export const securityNavItems: NavItem[] = [
  // Home is the registers list; on phones "Scan QR" is the raised centre button
  { label: "Registers", href: "/security", icon: <BookOpen className="h-5 w-5" /> },
  { label: "Scan QR", href: "/security/scan", icon: <ScanLine className="h-5 w-5" /> },
  // Bar: Registers · Daily labours · (Scan) · Passes · Siros — each of the other three shows only its books
  { label: "Daily labours", short: "Labours", href: "/security/labours", icon: <HardHat className="h-5 w-5" /> },
  { label: "Passes", href: "/security/passes", icon: <Ticket className="h-5 w-5" /> },
  { label: "Siros", href: "/security/siros", icon: <Warehouse className="h-5 w-5" /> },
  { label: "Settings", href: "/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

export const directorNavItems: NavItem[] = [
  { label: "Dashboard", href: "/director", icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: "All Students", href: "/director/students", icon: <GraduationCap className="h-5 w-5" /> },
  { label: "All HODs", href: "/director/hods", icon: <Network className="h-5 w-5" /> },
  { label: "All Faculty", href: "/director/faculty", icon: <Briefcase className="h-5 w-5" /> },
  { label: "Passes", href: "/director/requests", icon: <Inbox className="h-5 w-5" />, also: ["/director/activity"] },
  { label: "My Visitors", href: "/director/my-visitors", icon: <UserCheck className="h-5 w-5" /> },
  { label: "Settings", href: "/director/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

export const deanNavItems: NavItem[] = [
  { label: "Dashboard", href: "/dean", icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: "Passes", href: "/dean/requests", icon: <Inbox className="h-5 w-5" />, also: ["/dean/activity"] },
  { label: "All Students", href: "/dean/students", icon: <GraduationCap className="h-5 w-5" /> },
  { label: "All HODs", href: "/dean/hods", icon: <Network className="h-5 w-5" /> },
  { label: "All Faculty", href: "/dean/faculty", icon: <Briefcase className="h-5 w-5" /> },
  { label: "My Visitors", href: "/dean/my-visitors", icon: <UserCheck className="h-5 w-5" /> },
  { label: "Settings", href: "/dean/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

// Campus Supervisor / Security Supervisor: view-only oversight (no approve / reject anywhere)
/** Estate Manager / Civil Engineer: the books to verify, the bills, and settings */
/** Civil Supervisor: simple bottom bar — Home (with the registers) and Work vehicles; Settings is the gear in the top bar */
export const civilSupervisorNavItems: NavItem[] = [
  // A book opened from Home keeps Home lit
  { label: "Home", href: "/estate", also: ["/estate/registers"], icon: <Home className="h-5 w-5" /> },
  { label: "Work vehicles", href: "/estate/vehicles", icon: <Truck className="h-5 w-5" /> },
];

export const estateNavItems: NavItem[] = [
  // A book opened from To verify keeps To verify lit
  { label: "To verify", href: "/estate", also: ["/estate/registers"], icon: <ClipboardCheck className="h-5 w-5" /> },
  { label: "Bills", href: "/estate/bills", icon: <Receipt className="h-5 w-5" /> },
  { label: "Work vehicles", href: "/estate/vehicles", icon: <Truck className="h-5 w-5" /> },
  { label: "Coolie payments", href: "/estate/coolies", icon: <HardHat className="h-5 w-5" /> },
  { label: "Settings", href: "/estate/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

/** Reception: visitors waiting (attend + exit code) first, then the lookups */
export const receptionNavItems: NavItem[] = [
  { label: "Faculty visitors", href: "/reception", icon: <DoorOpen className="h-5 w-5" /> },
  { label: "Attended", href: "/reception/attended", icon: <ClipboardCheck className="h-5 w-5" /> },
  { label: "Faculty", href: "/reception/faculty", icon: <Briefcase className="h-5 w-5" /> },
  { label: "Students", href: "/reception/students", icon: <GraduationCap className="h-5 w-5" /> },
  { label: "Today's visitors", href: "/reception/visitors", icon: <UsersRound className="h-5 w-5" /> },
  { label: "Settings", href: "/reception/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

export const supervisorNavItems: NavItem[] = [
  { label: "Dashboard", href: "/supervisor", icon: <LayoutDashboard className="h-5 w-5" /> },
  { label: "Passes", href: "/supervisor/requests", icon: <Inbox className="h-5 w-5" />, also: ["/supervisor/activity"] },
  { label: "Students", href: "/supervisor/students", icon: <GraduationCap className="h-5 w-5" /> },
  { label: "Faculty", href: "/supervisor/faculty", icon: <Briefcase className="h-5 w-5" /> },
  { label: "Registers", href: "/supervisor/registers", icon: <BookOpen className="h-5 w-5" /> },
  { label: "My Visitors", href: "/supervisor/my-visitors", icon: <UserCheck className="h-5 w-5" /> },
  { label: "Settings", href: "/supervisor/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];

/** Security Supervisor: only the guards' side — the gate registers (view) and Guards (duty plan, attendance, guard accounts) */
export const guardSupervisorNavItems: NavItem[] = [
  { label: "Registers", href: "/supervisor/registers", icon: <BookOpen className="h-5 w-5" /> },
  { label: "Guards", href: "/supervisor/guards", icon: <ShieldCheck className="h-5 w-5" /> },
  { label: "Settings", href: "/supervisor/settings", icon: <SettingsIcon className="h-5 w-5" /> },
];