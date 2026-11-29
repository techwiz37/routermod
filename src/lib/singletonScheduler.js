export function claimScheduler(key) {
  const symbol = Symbol.for(`routermod.scheduler.${key}`);
  if (globalThis[symbol]) return false;
  globalThis[symbol] = true;
  return true;
}

export function releaseScheduler(key) {
  const symbol = Symbol.for(`routermod.scheduler.${key}`);
  delete globalThis[symbol];
}
