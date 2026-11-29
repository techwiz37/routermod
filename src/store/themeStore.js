"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { THEME_CONFIG } from "@/shared/constants/config";

const useThemeStore = create(
  persist(
    (set) => ({
      theme: "dark",

      setTheme: () => {
        set({ theme: "dark" });
        applyTheme();
      },

      toggleTheme: () => {
        set({ theme: "dark" });
        applyTheme();
      },

      initTheme: () => {
        set({ theme: "dark" });
        applyTheme();
      },
    }),
    {
      name: THEME_CONFIG.storageKey,
      merge: (persisted, current) => ({ ...current, ...persisted, theme: "dark" }),
    }
  )
);

function applyTheme() {
  if (typeof window === "undefined") return;

  const root = document.documentElement;
  root.classList.add("dark");
  root.style.colorScheme = "dark";
}

export default useThemeStore;

