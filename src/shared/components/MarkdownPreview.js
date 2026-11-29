"use client";

import { useMemo } from "react";
import { marked } from "marked";
import DOMPurify from "dompurify";


marked.setOptions({
  gfm: true,
  breaks: true,
});

const CALLOUT_STYLES = {
  NOTE: { icon: "info", tone: "border-sky-500/50 bg-sky-500/10 text-sky-300" },
  TIP: { icon: "lightbulb", tone: "border-emerald-500/50 bg-emerald-500/10 text-emerald-300" },
  IMPORTANT: { icon: "priority_high", tone: "border-violet-500/50 bg-violet-500/10 text-violet-300" },
  WARNING: { icon: "warning", tone: "border-amber-500/50 bg-amber-500/10 text-amber-300" },
  CAUTION: { icon: "dangerous", tone: "border-red-500/50 bg-red-500/10 text-red-300" },
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function transformCallouts(html) {
  return html.replace(
    /<blockquote>\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br\s*\/?>)?([\s\S]*?)<\/p>([\s\S]*?)<\/blockquote>/gi,
    (match, kind, first, rest) => {
      const style = CALLOUT_STYLES[kind.toUpperCase()] || CALLOUT_STYLES.NOTE;
      return `<div class="md-callout ${style.tone}">
        <span class="material-symbols-outlined md-callout-icon">${style.icon}</span>
        <div class="md-callout-body"><p>${first.trim()}</p>${rest}</div>
      </div>`;
    },
  );
}

function decorateCodeBlocks(html) {
  return html.replace(
    /<pre><code class="language-([\w+-]+)">/g,
    (match, lang) => `<pre data-lang="${escapeHtml(lang)}"><code class="language-${escapeHtml(lang)}">`,
  );
}

function decorateTaskLists(html) {
  return html
    .replace(/<li>\s*<input checked="" disabled="" type="checkbox">/g, '<li class="md-task"><span class="md-check md-check-on">☑</span>')
    .replace(/<li>\s*<input disabled="" type="checkbox">/g, '<li class="md-task"><span class="md-check">☐</span>')
    .replace(/<li class="task-list-item">/g, '<li class="md-task">')
    .replace(/<input checked="" disabled="" type="checkbox">/g, '<span class="md-check md-check-on">☑</span>')
    .replace(/<input disabled="" type="checkbox">/g, '<span class="md-check">☐</span>');
}

export function renderMarkdownHtml(source) {
  const raw = marked.parse(String(source || ""));
  const withCallouts = transformCallouts(raw);
  const withCode = decorateCodeBlocks(withCallouts);
  const withTasks = decorateTaskLists(withCode);
  return DOMPurify.sanitize(withTasks, {
    ADD_ATTR: ["target", "rel", "data-lang"],
    ADD_TAGS: ["details", "summary", "kbd", "mark", "sub", "sup"],
  });
}

export default function MarkdownPreview({ source, className = "" }) {
  const html = useMemo(() => renderMarkdownHtml(source), [source]);
  return (
    <div
      className={`md-preview ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
