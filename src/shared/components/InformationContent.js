"use client";

import { useEffect, useMemo, useRef, useState } from "react";

const HEIGHT_MESSAGE = "rm-information-height";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function looksLikeMarkup(value) {
  return /<[a-zA-Z][^>]*>/.test(String(value ?? ""));
}

function resolveBackground(host) {
  if (typeof window === "undefined") return "#0b0b0f";
  let element = host;
  while (element && element !== document.documentElement) {
    const value = window.getComputedStyle(element).backgroundColor;
    if (value && value !== "transparent" && value !== "rgba(0, 0, 0, 0)") return value;
    element = element.parentElement;
  }
  const body = window.getComputedStyle(document.body).backgroundColor;
  return body && body !== "rgba(0, 0, 0, 0)" ? body : "#0b0b0f";
}

function luminance(color) {
  const match = String(color).match(/rgba?\(([^)]+)\)/);
  if (!match) return 0;
  const [r, g, b] = match[1].split(",").map((part) => Number.parseFloat(part));
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function resolveColors(host) {
  if (typeof window === "undefined" || !host) {
    return { text: "#e5e7eb", muted: "#9ca3af", accent: "#ef4444", background: "#0b0b0f", scheme: "dark", font: "inherit" };
  }
  const style = window.getComputedStyle(host);
  const root = window.getComputedStyle(document.documentElement);
  const pick = (name, fallback) => (style.getPropertyValue(name) || root.getPropertyValue(name) || fallback).trim();
  const background = resolveBackground(host);
  return {
    text: pick("--t-ink", "#e5e7eb"),
    muted: pick("--t-muted", "#9ca3af"),
    accent: pick("--t-accent", "#ef4444"),
    background,
    scheme: luminance(background) > 0.5 ? "light" : "dark",
    font: style.fontFamily || "inherit",
  };
}

function buildDocument(body, colors, instanceId) {
  const markup = looksLikeMarkup(body)
    ? String(body ?? "")
    : escapeHtml(body).replace(/\r?\n/g, "<br>");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<base target="_blank" />
<style>
  html { background: ${colors.background}; color-scheme: ${colors.scheme}; }
  html, body { margin: 0; padding: 0; }
  body { background: ${colors.background}; }
  body {
    color: ${colors.text};
    font-family: ${colors.font};
    font-size: 12.5px;
    line-height: 1.6;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  a { color: ${colors.accent}; }
  img, video, svg, canvas, iframe { max-width: 100%; height: auto; }
  table { border-collapse: collapse; max-width: 100%; }
  th, td { border: 1px solid ${colors.muted}55; padding: 4px 8px; }
  pre, code { white-space: pre-wrap; overflow-wrap: anywhere; }
  pre { background: ${colors.muted}1a; padding: 8px; border-radius: 6px; }
  blockquote { margin: 0; padding-left: 10px; border-left: 2px solid ${colors.muted}66; color: ${colors.muted}; }
  hr { border: 0; border-top: 1px solid ${colors.muted}44; }
  .rm-badge {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid currentColor;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.6;
    vertical-align: middle;
  }
  .rm-btn {
    display: inline-block;
    margin: 2px 0;
    padding: 6px 12px;
    border-radius: 8px;
    background: ${colors.accent};
    color: #ffffff;
    font-weight: 600;
    text-decoration: none;
  }
  .rm-btn:hover { opacity: 0.9; }
</style>
</head>
<body>${markup}
<script>
(function () {
  var id = ${JSON.stringify(instanceId)};
  function report() {
    try {
      var height = Math.max(
        document.body ? document.body.scrollHeight : 0,
        document.documentElement ? document.documentElement.scrollHeight : 0
      );
      parent.postMessage({ type: "${HEIGHT_MESSAGE}", id: id, height: height }, "*");
    } catch (error) {}
  }
  if (typeof ResizeObserver === "function") {
    try { new ResizeObserver(report).observe(document.body); } catch (error) {}
  }
  window.addEventListener("load", report);
  document.addEventListener("DOMContentLoaded", report);
  report();
  setTimeout(report, 120);
  setTimeout(report, 400);
})();
</script>
</body>
</html>`;
}

export default function InformationContent({ html, className = "", maxHeight = 560, minHeight = 40 }) {
  const frameRef = useRef(null);
  const hostRef = useRef(null);
  const instanceId = useMemo(() => `info-${Math.random().toString(36).slice(2, 10)}`, []);
  const [colors, setColors] = useState(() => resolveColors(null));
  const [height, setHeight] = useState(minHeight);

  useEffect(() => {
    setColors(resolveColors(hostRef.current));
  }, [html]);

  useEffect(() => {
    function onMessage(event) {
      const data = event.data;
      if (!data || data.type !== HEIGHT_MESSAGE || data.id !== instanceId) return;
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const next = Math.min(Math.max(Number(data.height) || minHeight, minHeight), maxHeight);
      setHeight(next);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [instanceId, maxHeight, minHeight]);

  const document = useMemo(() => buildDocument(html, colors, instanceId), [html, colors, instanceId]);

  if (!String(html ?? "").trim()) return null;

  return (
    <div ref={hostRef} className={className}>
      <iframe
        ref={frameRef}
        title="Information content"
        sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
        referrerPolicy="no-referrer"
        loading="lazy"
        srcDoc={document}
        style={{ width: "100%", height, border: 0, display: "block", background: colors.background, colorScheme: colors.scheme }}
      />
    </div>
  );
}

export function informationPreviewText(body, limit = 220) {
  const text = String(body ?? "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
