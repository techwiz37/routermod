// Next.js evaluates instrumentation in every build worker too. Background
// services (tunnels, bots, catalog timers) must not run there: they spawn
// processes and timers once per worker instead of once per server.
const BUILD_PHASES = new Set([
  "phase-production-build",
  "phase-export",
  "phase-static",
]);
const isBuildPhase = BUILD_PHASES.has(process.env.NEXT_PHASE);

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("@/shared/services/bootstrap");

    if (!isBuildPhase) {
      const { startWarpAutoStart } = await import("@/lib/network/warpAutoStart");
      startWarpAutoStart();

      const { startBotSupervisor } = await import("@/lib/automate/botSupervisor");
      startBotSupervisor();

      const { initKiroFarmEnv } = await import("@/lib/automate/kiroFarmConfig");
      await initKiroFarmEnv();

      const { initConsoleLogCapture } = await import("@/lib/consoleLogBuffer");
      initConsoleLogCapture();
    }

    const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
    await installCatalogSource();

    if (!isBuildPhase) {
      const { startModelCatalogSync } = await import("@/lib/modelCatalog/sync.js");
      startModelCatalogSync();
    }
  }
}
