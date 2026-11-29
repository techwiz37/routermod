
export const TOPUP_VALIDITY_DAYS = 30;

export const INVOICE_TTL_MINUTES = 20;
export const INVOICE_TTL_MS = INVOICE_TTL_MINUTES * 60 * 1000;

export function topupValidityMs() {
  return TOPUP_VALIDITY_DAYS * 24 * 60 * 60 * 1000;
}
