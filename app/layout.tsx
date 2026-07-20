import type { Metadata } from "next";
import { IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

// Body / UI face
const ibmPlexSans = IBM_Plex_Sans({
  variable: "--font-ibm-plex-sans",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
});

// Timestamps, MCP call tags, round labels, coordinates
const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

// Display face for civic/industrial headers — panel titles, "Analysis
// Complete", agent legend names. Loaded via CSS @import instead of
// next/font/google to avoid a non-critical "font override values" warning
// that Next.js 16 emits for Big Shoulders specifically. The font still
// loads and renders correctly — only the auto-generated fallback font
// metrics are skipped, which is fine since we have explicit fallbacks in
// CSS.

export const metadata: Metadata = {
  title: "Cityloom — Multi-Agent Urban Planning Simulator",
  description:
    "A multi-agent urban planning negotiation system where AI agents collaborate over real-world city parcels. Powered by OpenStreetMap, Qwen Cloud, and deck.gl.",
  applicationName: "Cityloom",
  icons: {
    icon: [{ url: "/cityloom-mark.svg", type: "image/svg+xml" }],
    apple: [{ url: "/cityloom-mark.svg", type: "image/svg+xml" }],
    shortcut: ["/cityloom-mark.svg"],
  },
  openGraph: {
    title: "Cityloom — Multi-Agent Urban Planning Simulator",
    description:
      "Four specialist agents negotiate over real city parcels — conflicts visualized, plans you can take home.",
    siteName: "Cityloom",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: browser extensions (e.g. Dark Reader) inject
    // attributes like data-darkreader-mode onto <html>/<body> before React
    // hydrates, which is a known false-positive mismatch — not app state drift.
    <html
      lang="en"
      className={`${ibmPlexSans.variable} ${ibmPlexMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <link
          href="https://fonts.googleapis.com/css2?family=Big+Shoulders:wght@500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        className="h-full flex flex-col bg-background text-foreground overflow-hidden"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
