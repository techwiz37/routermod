"use client";

import PropTypes from "prop-types";
import { translate } from "@/i18n/runtime";

export default function ModelSearchInput({ value, onChange, count, total, className = "" }) {
  const hasValue = value.trim().length > 0;
  const showCount = typeof count === "number" && typeof total === "number";

  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-2 ${className}`}>
      <div className="an-search">
        <span className="material-symbols-outlined" aria-hidden="true">search</span>
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={translate("Search models...")}
          className={`an-input${hasValue ? " !pr-9" : ""}`}
          aria-label={translate("Search models...")}
          autoComplete="off"
          spellCheck={false}
        />
        {hasValue && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={translate("Clear search")}
            className="absolute right-1.5 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-[var(--t-muted)] transition-colors hover:bg-[var(--t-hover)] hover:text-[var(--t-ink)]"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
          </button>
        )}
      </div>
      {showCount && (
        <span className="an-toolbar-count" aria-live="polite">{count} / {total}</span>
      )}
    </div>
  );
}

ModelSearchInput.propTypes = {
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  count: PropTypes.number,
  total: PropTypes.number,
  className: PropTypes.string,
};
