"use client";

import { MotionConfig } from "motion/react";
import { createContext, useContext } from "react";
import { ThemeProvider } from "./theme";
import { ToastProvider } from "./ui/toast";
import { CookiePreferences } from "./cookie-preferences";

const LaunchFeaturesContext = createContext({ hostedAi: false, paidCheckout: false, sandbox: false });

export function useLaunchFeatures() {
  return useContext(LaunchFeaturesContext);
}

export function Providers({ children, hostedAi, paidCheckout, sandbox }: { children: React.ReactNode; hostedAi: boolean; paidCheckout: boolean; sandbox: boolean }) {
  return (
    <ThemeProvider>
      <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 380, damping: 34 }}>
        <LaunchFeaturesContext.Provider value={{ hostedAi, paidCheckout, sandbox }}>
          <ToastProvider><CookiePreferences>{children}</CookiePreferences></ToastProvider>
        </LaunchFeaturesContext.Provider>
      </MotionConfig>
    </ThemeProvider>
  );
}
