import { create } from "zustand";
import { persist } from "zustand/middleware";
import { ReaderSettings } from "@/types";
import { DEFAULT_READER_SETTINGS, sanitizeSettings } from "@/lib/readerStyle";

export { DEFAULT_READER_SETTINGS };

interface ReaderStoreState {
  settings: ReaderSettings;
  /** When true, reader theme (day/night) automatically tracks the sitewide theme. */
  themeFollowsSite: boolean;
  updateSettings: (partial: Partial<ReaderSettings>) => void;
  syncSiteTheme: (isDark: boolean) => void;
  toggleReaderMode: () => void;
  resetSettings: () => void;
}

export const useReaderStore = create<ReaderStoreState>()(
  persist(
    (set) => ({
      settings: DEFAULT_READER_SETTINGS,
      themeFollowsSite: true,
      updateSettings: (partial) =>
        set((state) => {
          const nextSettings = sanitizeSettings({ ...state.settings, ...partial });
          // Custom specialty reader themes detach from automatic site-theme syncing until Day/Night or Reset is used
          const nextFollows =
            partial.theme !== undefined
              ? partial.theme === "day" || partial.theme === "night"
              : state.themeFollowsSite;
          return { settings: nextSettings, themeFollowsSite: nextFollows };
        }),
      syncSiteTheme: (isDark) =>
        set((state) => {
          if (!state.themeFollowsSite) return state;
          const targetTheme = isDark ? "night" : "day";
          if (state.settings.theme === targetTheme) return state;
          return {
            settings: { ...state.settings, theme: targetTheme },
          };
        }),
      toggleReaderMode: () =>
        set((state) => ({ settings: { ...state.settings, readerMode: !state.settings.readerMode } })),
      resetSettings: () =>
        set((state) => ({
          settings: { ...DEFAULT_READER_SETTINGS, readerMode: state.settings.readerMode },
          themeFollowsSite: true,
        })),
    }),
    {
      name: "sunlit-reader-settings",
      version: 3,
      // Old versions stored a partial/unvalidated object; re-validate whatever is on disk.
      migrate: (persisted) => {
        const old = persisted as { settings?: Partial<ReaderSettings>; themeFollowsSite?: boolean } | undefined;
        const sanitized = sanitizeSettings(old?.settings);
        const follows =
          typeof old?.themeFollowsSite === "boolean"
            ? old.themeFollowsSite
            : sanitized.theme === "day" || sanitized.theme === "night";
        return { settings: sanitized, themeFollowsSite: follows } as Partial<ReaderStoreState>;
      },
      merge: (persisted, current) => {
        const old = persisted as { settings?: Partial<ReaderSettings>; themeFollowsSite?: boolean } | undefined;
        const sanitized = sanitizeSettings(old?.settings);
        const follows =
          typeof old?.themeFollowsSite === "boolean"
            ? old.themeFollowsSite
            : sanitized.theme === "day" || sanitized.theme === "night";
        return {
          ...current,
          settings: sanitized,
          themeFollowsSite: follows,
        };
      },
    }
  )
);
