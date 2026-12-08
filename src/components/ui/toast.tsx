"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, CircleAlert, X } from "lucide-react";

interface Toast {
  id: number;
  message: string;
  tone: "success" | "error";
}

const ToastContext = createContext<(message: string, tone?: Toast["tone"]) => void>(() => {});
const ToastViewportContext = createContext<(target: HTMLElement) => () => void>(() => () => undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [viewports, setViewports] = useState<HTMLElement[]>([]);
  const registerViewport = useCallback((target: HTMLElement) => {
    setViewports((current) => [...current, target]);
    return () => setViewports((current) => current.filter((item) => item !== target));
  }, []);
  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);
  const push = useCallback((message: string, tone: Toast["tone"] = "success") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current.filter((toast) => toast.message !== message), { id, message, tone }].slice(-3));
    if (tone === "success") setTimeout(() => dismiss(id), 5000);
  }, [dismiss]);
  const viewport = (
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-ink py-2.5 pl-3 pr-4 text-sm text-canvas shadow-[var(--shadow-lift)]"
            >
              <span className={`grid size-5 place-items-center rounded-full ${t.tone === "success" ? "bg-accent text-on-accent" : "bg-clay text-on-clay"}`}>
                {t.tone === "success" ? <Check className="size-3" strokeWidth={3} /> : <CircleAlert className="size-3" strokeWidth={3} />}
              </span>
              <span role={t.tone === "error" ? "alert" : "status"}>{t.message}</span>
              {t.tone === "error" && (
                <button type="button" aria-label="Dismiss error" className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-white/15" onClick={() => dismiss(t.id)}>
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
  );
  const target = viewports.at(-1);
  return (
    <ToastContext.Provider value={push}>
      <ToastViewportContext.Provider value={registerViewport}>
        {children}
      </ToastViewportContext.Provider>
      {target ? createPortal(viewport, target) : viewport}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
export const useToastViewport = () => useContext(ToastViewportContext);
