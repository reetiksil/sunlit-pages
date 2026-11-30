"use client";

import React, { useEffect, useRef, useState } from "react";
import { ThemeProvider } from "next-themes";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { AUTH_SYNC_STORAGE_KEY, useAuthStore } from "@/stores/useAuthStore";
import { useBookshelfStore } from "@/stores/useBookshelfStore";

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
        <AuthBootstrap />
        {children}
      </QueryClientProvider>
    </ThemeProvider>
  );
}
