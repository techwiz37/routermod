"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const PageReadyContext = createContext(null);

let nextId = 0;

export function PageReadyProvider({ children }) {
  const pathname = usePathname();
  const [state, setState] = useState({ path: pathname, ids: new Set() });

  useEffect(() => {
    if (pathname === "/landing") return;
    window.__routermodHydrated = true;
    window.dispatchEvent(new Event("routermod:hydrated"));
  }, [pathname]);

  const register = useCallback(() => {
    const id = ++nextId;
    setState((prev) => {
      const ids = prev.path === pathname ? new Set(prev.ids) : new Set();
      ids.add(id);
      return { path: pathname, ids };
    });
    return id;
  }, [pathname]);

  const settle = useCallback((id) => {
    setState((prev) => {
      if (prev.path !== pathname || !prev.ids.has(id)) return prev;
      const ids = new Set(prev.ids);
      ids.delete(id);
      return { path: prev.path, ids };
    });
  }, [pathname]);

  const pendingCount = state.path === pathname ? state.ids.size : 0;

  const value = useMemo(
    () => ({ register, settle, pendingCount }),
    [register, settle, pendingCount]
  );

  return <PageReadyContext.Provider value={value}>{children}</PageReadyContext.Provider>;
}

export function usePageReady(loading) {
  const ctx = useContext(PageReadyContext);
  const idRef = useRef(null);
  const register = ctx?.register;
  const settle = ctx?.settle;

  useEffect(() => {
    if (!register) return undefined;
    idRef.current = register();
    return () => {
      if (idRef.current != null) settle?.(idRef.current);
      idRef.current = null;
    };
  }, [register, settle]);

  useEffect(() => {
    if (!settle || idRef.current == null) return;
    if (!loading) settle(idRef.current);
  }, [settle, loading]);
}

export function usePageReadyState() {
  return useContext(PageReadyContext);
}

export function PagePendingMarker({ active }) {
  if (!active) return null;
  return <span data-page-pending="" aria-hidden="true" hidden />;
}
