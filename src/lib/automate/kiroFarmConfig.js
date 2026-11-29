import { getAutomateConfig } from "@/lib/db/repos/automateRepo";


export const DEFAULT_KIRO_FARM = Object.freeze({
  kiroFarmProxy: true,
  kiroFarmHuman: true,
});

export function applyKiroFarmEnv(config = {}) {
  const proxy = config.kiroFarmProxy !== false;
  const human = config.kiroFarmHuman !== false;

  process.env.KRG_PROXY = proxy ? "auto" : "off";
  process.env.KRG_HUMAN = human ? "1" : "0";

  return {
    kiroFarmProxy: proxy,
    kiroFarmHuman: human,
    env: { KRG_PROXY: process.env.KRG_PROXY, KRG_HUMAN: process.env.KRG_HUMAN },
  };
}

export async function initKiroFarmEnv() {
  try {
    const config = await getAutomateConfig();
    return applyKiroFarmEnv(config);
  } catch {
    return applyKiroFarmEnv(DEFAULT_KIRO_FARM);
  }
}
