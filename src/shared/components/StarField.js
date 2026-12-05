/* CSS-only star field — replaces the old <canvas> implementation.
   The background now paints with the very first render (no JavaScript,
   no hydration, no rAF), so it can no longer become a late-LCP element.
   Twinkle is handled purely in CSS (see .an-stars::after in globals.css). */
export default function StarField() {
  return <div className="an-stars" aria-hidden />;
}
