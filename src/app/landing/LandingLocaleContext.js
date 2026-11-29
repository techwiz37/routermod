"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { LOCALE_COOKIE, normalizeLocale } from "@/i18n/config";
import { LANDING_COPY, LANDING_LOCALES } from "./landingCopy";

const LandingLocaleContext = createContext(null);

function readCookieLocale() {
  if (typeof document === "undefined") return "id";
  const raw = document.cookie
    .split(";")
    .find((c) => c.trim().startsWith(`${LOCALE_COOKIE}=`));
  const value = raw ? decodeURIComponent(raw.split("=")[1]) : "id";
  const normalized = normalizeLocale(value);
  return LANDING_LOCALES.includes(normalized) ? normalized : "en";
}

export function LandingLocaleProvider({ children }) {
  const [locale, setLocaleState] = useState("en");

  useEffect(() => {
    const id = setTimeout(() => setLocaleState(readCookieLocale()), 0);
    return () => clearTimeout(id);
  }, []);

  const setLocale = useCallback(async (next) => {
    if (!LANDING_LOCALES.includes(next)) return;
    setLocaleState(next);
    try {
      await fetch("/api/locale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: next }),
      });
    } catch {
    }
  }, []);

  const value = useMemo(() => {
    const dict = LANDING_COPY[locale] || LANDING_COPY.en || LANDING_COPY.id;
    return {
      locale,
      setLocale,
      t: (key) => dict[key] ?? LANDING_COPY.en?.[key] ?? LANDING_COPY.id[key] ?? key,
    };
  }, [locale, setLocale]);

  return (
    <LandingLocaleContext.Provider value={value}>{children}</LandingLocaleContext.Provider>
  );
}

export function useLandingT() {
  const ctx = useContext(LandingLocaleContext);
  if (!ctx) {
    return {
      locale: "id",
      setLocale: () => {},
      t: (key) => LANDING_COPY.id[key] ?? key,
    };
  }
  return ctx;
}
