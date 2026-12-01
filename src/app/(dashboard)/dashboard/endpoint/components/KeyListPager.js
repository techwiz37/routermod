"use client";

import { Children, useEffect, useState } from "react";
import AntaresSelect from "@/shared/components/AntaresSelect";
import { translate } from "@/i18n/runtime";

const PAGE_SIZES = [5, 10, 25, 50];
const MAX_PAGE_BUTTONS = 7;

// Build the page button list with ellipsis gaps: 1 … 4 5 6 … 12
function pageItems(current, count) {
  if (count <= MAX_PAGE_BUTTONS) {
    return Array.from({ length: count }, (_, i) => i + 1);
  }
  const pages = [...new Set(
    [1, 2, current - 1, current, current + 1, count - 1, count]
      .filter((page) => page >= 1 && page <= count)
  )].sort((a, b) => a - b);
  const items = [];
  let previous = 0;
  for (const page of pages) {
    if (page - previous > 1) items.push("gap");
    items.push(page);
    previous = page;
  }
  return items;
}

export default function KeyListPager({ children, search }) {
  const cards = Children.toArray(children);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(cards.length / pageSize));
  const current = Math.min(page, pageCount);
  const visible = cards.slice((current - 1) * pageSize, current * pageSize);
  const from = cards.length === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(current * pageSize, cards.length);

  // A new search restarts the list at page 1.
  useEffect(() => { setPage(1); }, [search]);
  // Keep the page in range when the list shrinks (deletion, filter change).
  useEffect(() => {
    setPage((previous) => Math.min(previous, pageCount));
  }, [pageCount]);

  if (!cards.length) return null;

  return (
    <section className="min-w-0" aria-label={translate("API Keys")}>
      <div className="keys-grid">
        {visible}
      </div>

      <div className="keys-pager">
        <p className="keys-pager-info" aria-live="polite">
          {translate("Showing {from}\u2013{to} of {total} keys")
            .replace("{from}", String(from))
            .replace("{to}", String(to))
            .replace("{total}", String(cards.length))}
        </p>

        <nav className="an-pagination keys-pager-nav" aria-label={translate("Pagination")}>
          <button
            type="button"
            className="an-page-btn"
            disabled={current <= 1}
            onClick={() => setPage(current - 1)}
            aria-label={translate("Previous page")}
            title={translate("Previous page")}
          >
            <span className="material-symbols-outlined" aria-hidden="true">chevron_left</span>
          </button>

          {pageItems(current, pageCount).map((item, index) => (
            item === "gap" ? (
              <span key={`gap-${index}`} className="keys-pager-gap" aria-hidden="true">…</span>
            ) : (
              <button
                key={item}
                type="button"
                className={`an-page-btn ${item === current ? "active" : ""}`}
                aria-current={item === current ? "page" : undefined}
                onClick={() => setPage(item)}
              >
                {item}
              </button>
            )
          ))}

          <button
            type="button"
            className="an-page-btn"
            disabled={current >= pageCount}
            onClick={() => setPage(current + 1)}
            aria-label={translate("Next page")}
            title={translate("Next page")}
          >
            <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>
          </button>
        </nav>

        <div className="keys-pager-size">
          <label htmlFor="keys-page-size" className="keys-pager-size-label">
            {translate("Per page")}
          </label>
          <AntaresSelect
            id="keys-page-size"
            value={String(pageSize)}
            onChange={(event) => {
              setPageSize(Number(event.target.value) || 10);
              setPage(1);
            }}
            ariaLabel={translate("Keys per page")}
            buttonClassName="h-8 text-xs"
            options={PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
          />
        </div>
      </div>
    </section>
  );
}
