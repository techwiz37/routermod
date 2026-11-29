"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import PropTypes from "prop-types";
import { cn } from "@/shared/utils/cn";
import AntaresButton from "./AntaresButton";

export default function AntaresModal({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = "md",
  closeOnOverlay = true,
  className,
  hideScrollbar = false,
}) {
  const sizes = {
    sm: "max-w-sm",
    md: "max-w-md",
    lg: "max-w-lg sm:max-w-lg",
    xl: "max-w-xl sm:max-w-xl",
    full: "max-w-2xl sm:max-w-4xl",
  };

  const [portalRoot, setPortalRoot] = useState(null);

  useEffect(() => {
    let root = document.getElementById("routermod-modal-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "routermod-modal-root";
      document.body.appendChild(root);
    }
    setPortalRoot(root);
  }, []);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => { document.body.style.overflow = ""; };
  }, [isOpen]);

  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined" || !portalRoot) return null;

  return createPortal(
    <div className="an-scope fixed inset-0 z-[120] flex items-start sm:items-center justify-center overflow-hidden p-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-3 md:p-4">
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-[3px]"
        onClick={closeOnOverlay ? onClose : undefined}
      />

      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          "relative w-full my-0 sm:my-auto bg-[var(--t-card)] border border-[var(--t-line)] rounded-[14px]",
          "shadow-[0_24px_60px_rgba(0,0,0,0.55)]",
          "max-h-[calc(100svh-1rem)] sm:max-h-[calc(100svh-1.5rem)] md:max-h-[calc(100svh-2rem)] flex flex-col min-h-0 overflow-hidden",
          sizes[size],
          hideScrollbar && "scrollbar-none",
          className
        )}
      >
        {(title || subtitle) && (
          <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-5 py-3 sm:py-3.5 border-b border-[var(--t-line-soft)] bg-[var(--t-card)]">
            <div className="min-w-0 flex-1">
              {title && <h2 className="break-words text-[15px] font-medium text-[var(--t-ink)] leading-tight">{title}</h2>}
              {subtitle && <div className="an-panel-sub mt-1 break-words text-xs">{subtitle}</div>}
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="shrink-0 size-8 rounded-[9px] border border-[var(--t-line)] bg-transparent text-[var(--t-muted)] hover:text-[var(--t-ink)] hover:bg-[var(--t-raised)] transition-colors flex items-center justify-center"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        )}

        <div className={cn("p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain", hideScrollbar ? "scrollbar-none" : "custom-scrollbar")}>
          {children}
        </div>

        {footer && (
          <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 px-4 sm:px-5 py-3 border-t border-[var(--t-line-soft)] bg-[var(--t-card)]">
            {footer}
          </div>
        )}
      </div>
    </div>
  , portalRoot);
}

AntaresModal.propTypes = {
  isOpen: PropTypes.bool,
  onClose: PropTypes.func.isRequired,
  title: PropTypes.node,
  subtitle: PropTypes.node,
  children: PropTypes.node,
  footer: PropTypes.node,
  size: PropTypes.string,
  closeOnOverlay: PropTypes.bool,
  className: PropTypes.string,
  hideScrollbar: PropTypes.bool,
};

export { AntaresButton };
