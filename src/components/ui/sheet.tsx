"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToastViewport } from "./toast";

/** Bottom sheet on mobile, centered dialog on larger screens. */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  className,
  wide,
  titleHidden,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
  wide?: boolean;
  titleHidden?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const registerToastViewport = useToastViewport();
  const titleId = useId();
  const descriptionId = useId();
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previousFocus = document.activeElement;
    const prev = document.body.style.overflow;
    dialog.showModal();
    const unregisterToast = toastRef.current ? registerToastViewport(toastRef.current) : undefined;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      unregisterToast?.();
      document.body.style.overflow = prev;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [open, registerToastViewport]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          onCancel={(event) => { event.preventDefault(); onClose(); }}
          onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
          className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 text-ink open:flex backdrop:bg-black/40 backdrop:backdrop-blur-[2px] sm:items-center sm:p-6"
        >
          <motion.div
            initial={reducedMotion ? false : { y: 40, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 420, damping: 36 }}
            className={cn(
              "relative max-h-[92dvh] w-full overflow-y-auto rounded-t-[28px] border border-line bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[var(--shadow-lift)] sm:rounded-[24px] sm:p-6",
              wide ? "sm:max-w-2xl" : "sm:max-w-md",
              className
            )}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line sm:hidden" />
            <div className={cn("flex items-start justify-between gap-4", titleHidden ? "absolute right-5 top-5 z-10" : "mb-4")}>
              <div className={titleHidden ? "sr-only" : undefined}>
                <h2 id={titleId} className="text-lg font-semibold tracking-tight">{title}</h2>
                {description && <p id={descriptionId} className="mt-0.5 text-sm text-muted">{description}</p>}
              </div>
              <button type="button" onClick={onClose} className="-mr-1 grid size-8 place-items-center rounded-full text-muted hover:bg-sunken hover:text-ink" aria-label="Close">
                <X className="size-4" />
              </button>
            </div>
            {children}
          </motion.div>
          <div ref={toastRef} />
        </dialog>,
    document.body
  );
}
