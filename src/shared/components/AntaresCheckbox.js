"use client";

import PropTypes from "prop-types";
import { cn } from "@/shared/utils/cn";

export default function AntaresCheckbox({
  checked,
  onChange,
  label,
  disabled = false,
  ariaLabel,
  className,
  compact = false,
}) {
  return (
    <label
      className={cn("an-checkbox relative", compact && "an-checkbox-compact", disabled && "an-checkbox-disabled", className)}
      aria-label={ariaLabel}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        className="peer sr-only"
      />
      <span className="an-checkbox-box" aria-hidden="true">
        <span className="material-symbols-outlined">check</span>
      </span>
      {label != null && <span className="an-checkbox-label">{label}</span>}
    </label>
  );
}

AntaresCheckbox.propTypes = {
  checked: PropTypes.bool,
  onChange: PropTypes.func,
  label: PropTypes.node,
  disabled: PropTypes.bool,
  ariaLabel: PropTypes.string,
  className: PropTypes.string,
  compact: PropTypes.bool,
};
