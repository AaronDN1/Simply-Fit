import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import Script from "next/script";
import { Geist, Instrument_Serif } from "next/font/google";
import { Providers } from "@/components/providers";
import { THEME_BOOT, THEME_COLOR } from "@/lib/theme-boot";
import { hostedAiEnabled, liveCheckoutEnabled } from "@/lib/launch";
import { currentStripeLivemode } from "@/lib/stripe-server";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-serif", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL("https://www.smplyfit.com"),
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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const hostedAi = hostedAiEnabled();
  const stripeLive = currentStripeLivemode();
  const paidCheckout = stripeLive === false || (stripeLive === true && liveCheckoutEnabled());
  return (
    <html lang="en" className={`${geist.variable} ${serif.variable}`} suppressHydrationWarning>
      <body>
        <Script id="theme-boot" strategy="beforeInteractive" nonce={nonce}>
          {THEME_BOOT}
        </Script>
        <Script id="sw-reset" strategy="beforeInteractive" nonce={nonce}>
          {`(function(){if(!("serviceWorker"in navigator))return;navigator.serviceWorker.getRegistrations().then(function(regs){regs.forEach(function(reg){reg.unregister()})})})();`}
        </Script>
        <Providers hostedAi={hostedAi} paidCheckout={paidCheckout} sandbox={stripeLive === false}>{children}</Providers>
      </body>
    </html>
  );
}
