import "./globals.css";
import { ThemeProvider } from "@/shared/components/ThemeProvider";
import "@/lib/network/initOutboundProxy";
import "@/shared/services/bootstrap";
import { initConsoleLogCapture } from "@/lib/consoleLogBuffer";
import { RuntimeI18nProvider } from "@/i18n/RuntimeI18nProvider";
import { PagePreloader } from "@/shared/components/PageLoadBadge";
import { PageReadyProvider } from "@/shared/components/PageReadyContext";
import DeferredGoogleAnalytics from "@/shared/components/DeferredGoogleAnalytics";

initConsoleLogCapture();

const orbitron      = { variable: "--font-terminator" };
const chakraPetch   = { variable: "--font-ui" };
const jetbrainsMono = { variable: "--font-mono" };
const inter         = { variable: "--font-inter" };

export const metadata = {
  title: "RouterMod - AI Infrastructure Management",
  description: "One endpoint for all your AI providers. Manage keys, monitor usage, and scale effortlessly.",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon.svg",
    apple: "/icons/icon-192.svg",
  },
};

export const viewport = {
  themeColor: "#08090a",
  colorScheme: "dark",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preload" href="/fonts/orbitron-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/jetbrains-mono-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <script src="/load-fonts.js?v=4" defer />
        {}
        <noscript>
          <style>{`html .material-symbols-outlined { visibility: visible !important; }`}</style>
        </noscript>
        {}
      </head>
      <body
        suppressHydrationWarning
        className={`${orbitron.variable} ${chakraPetch.variable} ${jetbrainsMono.variable} ${inter.variable} font-sans antialiased`}
      >
        <ThemeProvider>
          <RuntimeI18nProvider>
            <PageReadyProvider>
              <PagePreloader>{children}</PagePreloader>
            </PageReadyProvider>
          </RuntimeI18nProvider>
        </ThemeProvider>
        <DeferredGoogleAnalytics gaId="G-LC959F603F" />
      </body>
    </html>
  );
}
