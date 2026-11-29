"use client";

import Soft3DLogo from "./Soft3DLogo";
import StarField from "./StarField";

export default function PageLoader({ message = "Loading...", className = "" }) {
  return (
    <div className={`an-scope an-shell flex items-center justify-center min-h-screen ${className}`}>
      <div className="an-shell-bg" aria-hidden>
        <StarField />
      </div>
      <div className="lf-loading-wrap">
        <Soft3DLogo className="size-10" />
        <div className="lf-loading-dots">
          <span /><span /><span />
        </div>
        <p className="lf-loading-text">{message}</p>
      </div>
    </div>
  );
}
