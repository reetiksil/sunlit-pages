"use client";

import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTheme } from "next-themes";
import { Sun, Moon } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useReaderStore } from "@/stores/useReaderStore";

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition?: () => void;
};

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const updateReaderSettings = useReaderStore((s) => s.updateSettings);
  const [mounted, setMounted] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const activeTransitionRef = useRef<ViewTransitionLike | null>(null);
  const activeAnimRef = useRef<Animation | null>(null);
  const lastToggleAtRef = useRef(0);

  useEffect(() => {
    setMounted(true);
    return () => {
      activeAnimRef.current?.cancel();
      activeTransitionRef.current?.skipTransition?.();
      document.documentElement.classList.remove("theme-vt-active");
    };
  }, []);

  const toggleTheme = (e: React.MouseEvent<HTMLButtonElement>) => {
    const now = Date.now();
    const isRapid = now - lastToggleAtRef.current < 380;
    lastToggleAtRef.current = now;

    const nextTheme = resolvedTheme === "dark" ? "light" : "dark";
    const apply = () => {
      setTheme(nextTheme);
      updateReaderSettings({ theme: nextTheme === "dark" ? "night" : "day" });
    };
    setAnnouncement(
      nextTheme === "dark" ? "Switched to calm twilight night mode" : "Switched to sunny morning day mode"
    );

    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => ViewTransitionLike;
    };

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (
      isRapid ||
      activeTransitionRef.current ||
      !doc.startViewTransition ||
      reducedMotion
    ) {
      activeAnimRef.current?.cancel();
      activeAnimRef.current = null;
      if (activeTransitionRef.current) {
        activeTransitionRef.current.skipTransition?.();
        activeTransitionRef.current = null;
      }
      document.documentElement.classList.remove("theme-vt-active");
      apply();
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX || rect.left + rect.width / 2;
    const y = e.clientY || rect.top + rect.height / 2;
    const endRadius =
      Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 20;

    document.documentElement.classList.add("theme-vt-active");
    const transition = doc.startViewTransition(() => {
      flushSync(() => {
        apply();
      });
    });
    activeTransitionRef.current = transition;

    transition.ready
      .then(() => {
        if (activeTransitionRef.current !== transition) return;
        activeAnimRef.current = document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 380,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          }
        );
      })
      .catch(() => undefined);

    Promise.resolve(transition.finished)
      .catch(() => undefined)
      .finally(() => {
        if (activeTransitionRef.current === transition) {
          activeTransitionRef.current = null;
          activeAnimRef.current = null;
        }
        document.documentElement.classList.remove("theme-vt-active");
      });
  };

  if (!mounted) {
    return <div className="h-11 w-11 rounded-full bg-surface-soft" aria-hidden="true" />;
  }

  const isDark = resolvedTheme === "dark";

  return (
    <>
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? "Switch to sunny morning day mode" : "Switch to calm twilight night mode"}
        className="relative flex h-11 w-11 items-center justify-center rounded-full bg-surface-soft text-text hover:bg-primary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {isDark ? (
            <motion.span
              key="moon"
              initial={{ rotate: -35, opacity: 0, scale: 0.85 }}
              animate={{ rotate: 0, opacity: 1, scale: 1 }}
              exit={{ rotate: 35, opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
            >
              <Moon className="h-5 w-5 text-primary" />
            </motion.span>
          ) : (
            <motion.span
              key="sun"
              initial={{ rotate: 35, opacity: 0, scale: 0.85 }}
              animate={{ rotate: 0, opacity: 1, scale: 1 }}
              exit={{ rotate: -35, opacity: 0, scale: 0.85 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
            >
              <Sun className="h-5 w-5 text-amber-600" />
            </motion.span>
          )}
        </AnimatePresence>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}