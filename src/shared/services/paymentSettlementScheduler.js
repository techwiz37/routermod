import { getGopaySession, saveGopaySession } from "@/lib/db/repos/paymentRepo.js";
import { settleKeyPurchaseInvoices } from "@/lib/db/repos/keyPurchaseRepo.js";
import { settleTopupInvoices } from "@/lib/db/repos/topupRepo.js";
import { fetchGopayMutations } from "@/lib/payment/gopay.js";

const INTERVAL_MS = 30_000;
const INITIAL_DELAY_MS = 10_000;
const g = globalThis;

async function runPaymentSettlementTick() {
  const session = await getGopaySession();
  if (!session?.authorized) return;

  const result = await fetchGopayMutations(session, "month");
  const nextSession = result.session || session;
  if (
    nextSession.access_token !== session.access_token
    || nextSession.refresh_token !== session.refresh_token
    || nextSession.merchant_id !== session.merchant_id
  ) {
    await saveGopaySession(nextSession);
  }
  if (result.error) {
    console.warn(`[PaymentSettlement] mutation fetch failed: ${result.error}`);
    return;
  }

  const [keySettled, topupSettled] = await Promise.all([
    settleKeyPurchaseInvoices(result.rows),
    settleTopupInvoices(result.rows),
  ]);
  if (keySettled.length || topupSettled.length) {
    console.log(`[PaymentSettlement] settled ${keySettled.length} key invoice(s), ${topupSettled.length} topup invoice(s)`);
  }
}

export function startPaymentSettlementScheduler() {
  if (g._paymentSettlementScheduler) return;
  const state = { timer: null, running: false };
  g._paymentSettlementScheduler = state;

  const tick = async () => {
    if (state.running) return;
    state.running = true;
    try {
      await runPaymentSettlementTick();
    } catch (error) {
      console.error(`[PaymentSettlement] tick failed: ${error?.message || error}`);
    } finally {
      state.running = false;
    }
  };

  state.timer = setInterval(tick, INTERVAL_MS);
  state.timer.unref?.();
  setTimeout(tick, INITIAL_DELAY_MS).unref?.();
}
