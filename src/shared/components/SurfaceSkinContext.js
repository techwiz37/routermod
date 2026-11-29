"use client";

import { createContext, useContext } from "react";

export const SurfaceSkinContext = createContext("default");

export function useSurfaceSkin() {
  return useContext(SurfaceSkinContext);
}
