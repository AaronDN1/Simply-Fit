import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Geist, Instrument_Serif } from "next/font/google";
import { Providers } from "@/components/providers";
import { THEME_BOOT, THEME_COLOR } from "@/lib/theme-boot";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-serif", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Simply Fit | Plan less. Do more.", template: "%s · Simply Fit" },
  description: "Your food, training, and recovery plan is calculated from your answers. AI estimates meals, and the app handles the daily math.",
  applicationName: "Simply Fit",
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR.light,
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${serif.variable}`} suppressHydrationWarning>
      <body>
        <Script id="theme-boot" strategy="beforeInteractive">
          {THEME_BOOT}
        </Script>
        <Script id="sw-reset" strategy="beforeInteractive">
          {`(function(){if(!("serviceWorker"in navigator))return;navigator.serviceWorker.getRegistrations().then(function(regs){regs.forEach(function(reg){reg.unregister()})})})();`}
        </Script>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
