const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const full = new Intl.NumberFormat("en-US");

export function formatCompact(value) {
  return compact.format(Number(value) || 0);
}

export function formatFull(value) {
  return full.format(Number(value) || 0);
}
