export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("@/shared/services/bootstrap");

    const { startWarpAutoStart } = await import("@/lib/network/warpAutoStart");
    startWarpAutoStart();

    const { startBotSupervisor } = await import("@/lib/automate/botSupervisor");
    startBotSupervisor();

    const { initKiroFarmEnv } = await import("@/lib/automate/kiroFarmConfig");
    await initKiroFarmEnv();

    const { initConsoleLogCapture } = await import("@/lib/consoleLogBuffer");
    initConsoleLogCapture();

    const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
    await installCatalogSource();

    const { startModelCatalogSync } = await import("@/lib/modelCatalog/sync.js");
    startModelCatalogSync();
  }
}
