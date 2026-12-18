import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import NextTopLoader from 'nextjs-toploader';
import "./globals.css";
import '@/lib/config/validate-env';
import { VersionWatcher } from "@/components/providers/version-watcher";
import { IdleWarmup } from "@/components/providers/idle-warmup";
import { SignOutNotice } from "@/components/providers/sign-out-notice";
import { AppToast } from "@/components/providers/app-toast";
import { SearchLift } from "@/components/providers/search-lift";
import { TableScrollAssist } from "@/components/providers/table-scroll-assist";

// Font files are kept in the app (src/app/fonts), so the build never depends on
// downloading them from Google — a failed download there once broke a deployment.
const poppins = localFont({
  src: [
    { path: "./fonts/poppins-300.woff2", weight: "300", style: "normal" },
    { path: "./fonts/poppins-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/poppins-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/poppins-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/poppins-700.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-poppins",
});

// Outfit: the display font of the dashboard greeting (one small variable file, kept in the app too)
const outfit = localFont({
  src: "./fonts/outfit-latin.woff2",
  weight: "300 700",
  display: "swap",
  variable: "--font-outfit",
});

// CampusOne word logo (Plus Jakarta Sans ExtraBold, one small file, kept in the app too)
const brand = localFont({
  src: "./fonts/plus-jakarta-800.woff2",
  weight: "800",
  display: "swap",
  variable: "--font-jakarta",
});

// Telugu letters for the Security screens (Poppins has none). Not preloaded, and
// limited to Telugu letters: the browser only fetches it when Telugu text is on
// screen, so other pages pay nothing.
const telugu = localFont({
  src: "./fonts/noto-sans-telugu.woff2",
  weight: "400 700",
  display: "swap",
  preload: false,
  variable: "--font-telugu",
  declarations: [
    {
      prop: "unicode-range",
      value: "U+0951-0952, U+0964-0965, U+0B83, U+0C00-0C7F, U+1CD5-1CD6, U+1CD8, U+1CDA, U+1CF2, U+200C-200D, U+25CC",
    },
  ],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  // Tablets / phones: the keyboard shrinks the page, so a form never hides behind it
  interactiveWidget: "resizes-content",
  themeColor: "#f4f4f6",
};

export const metadata: Metadata = {
  title: "CampusOne",
  description:
    "Campus gate pass and movement management for students, faculty, wardens and security.",
  keywords: ["campus", "gate pass", "student management", "permission system"],
  robots: "noindex, nofollow",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${poppins.variable} ${outfit.variable} ${brand.variable} ${telugu.variable}`} data-scroll-behavior="smooth">
      <body className="font-sans min-h-[100dvh] bg-zinc-950 text-zinc-100 antialiased">
        <NextTopLoader color="#f2492f" showSpinner={false} />
        <VersionWatcher />
        <IdleWarmup />
        <SignOutNotice />
        <AppToast />
        <SearchLift />
        <TableScrollAssist />
        {children}
      </body>
    </html>
  );
}
