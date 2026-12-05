"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const GoogleAnalytics = dynamic(
  () => import("@next/third-parties/google").then((module) => module.GoogleAnalytics),
  { ssr: false }
);

export default function DeferredGoogleAnalytics({ gaId }) {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let timerId;
    let started = false;
    let onInteraction;

    const removeInteractionListeners = () => {
      if (!onInteraction) return;
      window.removeEventListener("pointerdown", onInteraction);
      window.removeEventListener("keydown", onInteraction);
      window.removeEventListener("touchstart", onInteraction);
    };

    const enable = () => {
      if (started) return;
      started = true;
      clearTimeout(timerId);
      removeInteractionListeners();
      setEnabled(true);
    };

    const scheduleEnable = (delay) => {
      clearTimeout(timerId);
      timerId = window.setTimeout(enable, delay);
    };

    onInteraction = () => {
      removeInteractionListeners();
      scheduleEnable(5000);
    };

    const startAfterLoad = () => {
      scheduleEnable(10000);
      window.addEventListener("pointerdown", onInteraction, { once: true, passive: true });
      window.addEventListener("keydown", onInteraction, { once: true });
      window.addEventListener("touchstart", onInteraction, { once: true, passive: true });
    };

    if (document.readyState === "complete") startAfterLoad();
    else window.addEventListener("load", startAfterLoad, { once: true });

    return () => {
      window.removeEventListener("load", startAfterLoad);
      removeInteractionListeners();
      clearTimeout(timerId);
    };
  }, []);

  return enabled ? <GoogleAnalytics gaId={gaId} /> : null;
}
