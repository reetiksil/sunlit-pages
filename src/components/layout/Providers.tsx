"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ThemeProvider, useTheme } from "next-themes";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { AUTH_SYNC_STORAGE_KEY, useAuthStore } from "@/stores/useAuthStore";
import { useBookshelfStore } from "@/stores/useBookshelfStore";
import { useReaderStore } from "@/stores/useReaderStore";
import { THEME_OPTIONS } from "@/lib/readerStyle";

function ThemeChromeSync() {
  const pathname = usePathname();
  const { resolvedTheme } = useTheme();
  const readerTheme = useReaderStore((s) => s.settings.theme);
  const syncSiteTheme = useReaderStore((s) => s.syncSiteTheme);

  // Ensure reader default (day/night) stays aligned with the overall website theme
  useEffect(() => {
    if (resolvedTheme === "dark" || resolvedTheme === "light") {
      syncSiteTheme(resolvedTheme === "dark");
    }
  }, [resolvedTheme, syncSiteTheme]);

  // Extend the active theme to browser tab/address-bar theme-color & native color-scheme
  useEffect(() => {
    const isChapterView = pathname.includes("/chapter/");
    const readerOpt = THEME_OPTIONS.find((t) => t.value === readerTheme);

    let activeColor = resolvedTheme === "dark" ? "#141B2D" : "#FFF9EF";
    let isDarkColor = resolvedTheme === "dark";

    if (isChapterView && readerOpt) {
      activeColor = readerOpt.bg;
      isDarkColor = readerTheme === "night" || readerTheme === "true-dark";
    }

    document.documentElement.style.colorScheme = isDarkColor ? "dark" : "light";

    let meta = document.head.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", activeColor);

    const statusBarMeta = document.head.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (statusBarMeta) {
      statusBarMeta.setAttribute("content", isDarkColor ? "black-translucent" : "default");
    }
  }, [resolvedTheme, readerTheme, pathname]);

  return null;
}

function AuthBootstrap() {
  const queryClient = useQueryClient();
  const refresh = useAuthStore((s) => s.refresh);
  const user = useAuthStore((s) => s.user);
  const status = useAuthStore((s) => s.status);
  const syncWithServer = useBookshelfStore((s) => s.syncWithServer);
  const resetLocalShelf = useBookshelfStore((s) => s.resetLocalShelf);
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    void refresh();

    const syncAcrossTabs = () => {
      void refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTH_SYNC_STORAGE_KEY) {
        void refresh();
      }
    };

    window.addEventListener("focus", syncAcrossTabs);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", syncAcrossTabs);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh]);

  useEffect(() => {
    if (status === "loading") return;
    const nextUserId = user?.id ?? null;
    const prevUserId = prevUserIdRef.current;
    prevUserIdRef.current = nextUserId;

    if (prevUserId !== undefined && prevUserId !== nextUserId) {
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      queryClient.invalidateQueries({ queryKey: ["user-notifications"] });
      queryClient.invalidateQueries({ queryKey: ["comments"] });
      queryClient.invalidateQueries({ queryKey: ["reviews"] });
      queryClient.invalidateQueries({ queryKey: ["reaction"] });
    }

    if (user) {
      void syncWithServer(user.id);
    } else if (prevUserId) {
      resetLocalShelf(null);
    }
  }, [user, status, syncWithServer, resetLocalShelf, queryClient]);

  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 60 * 1000, refetchOnWindowFocus: false },
        },
      })
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange={false}>
      <QueryClientProvider client={queryClient}>
        <ThemeChromeSync />
        <AuthBootstrap />
        {children}
      </QueryClientProvider>
    </ThemeProvider>
  );
}
