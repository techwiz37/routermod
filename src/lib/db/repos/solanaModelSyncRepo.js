import { makeKv } from "../helpers/kvStore.js";

// Bookkeeping for the Solana live model sync: which custom model ids were
// added by the sync itself, so a model the user added or deleted by hand is
// never touched by the reconciler.
const syncKv = makeKv("solanaModelSync");

export async function getSyncedModelIds() {
  return await syncKv.get("syncedIds", []);
}

export async function setSyncedModelIds(ids) {
  await syncKv.set("syncedIds", Array.isArray(ids) ? [...new Set(ids)] : []);
}
