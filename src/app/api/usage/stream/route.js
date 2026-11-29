import { statsEmitter, getActiveRequests } from "@/lib/usageDb";

export const dynamic = "force-dynamic";

const MIN_INTERVAL_MS = 1000;
const DEBOUNCE_MS = 250;

export async function GET() {
  const encoder = new TextEncoder();
  const state = { closed: false, keepalive: null, timer: null, lastSent: 0 };

  const teardown = (controller) => {
    if (state.closed) return;
    state.closed = true;
    statsEmitter.off("update", state.send);
    statsEmitter.off("pending", state.send);
    clearInterval(state.keepalive);
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    try { controller.close(); } catch {}
  };

  const buildPayload = async () => {
    const { activeRequests, recentRequests, errorProvider, pending } = await getActiveRequests();
    return { activeRequests, recentRequests, errorProvider, pending };
  };

  const stream = new ReadableStream({
    async start(controller) {
      state.send = async () => {
        if (state.closed) return;
        try {
          const payload = await buildPayload();
          if (state.closed) return;
          state.lastSent = Date.now();
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          teardown(controller);
        }
      };

      state.schedule = () => {
        if (state.closed) return;
        if (state.timer) return;
        const wait = Math.max(DEBOUNCE_MS, MIN_INTERVAL_MS - (Date.now() - state.lastSent));
        state.timer = setTimeout(() => {
          state.timer = null;
          state.send();
        }, wait);
      };

      await state.send();
      statsEmitter.on("update", state.schedule);
      statsEmitter.on("pending", state.schedule);

      state.keepalive = setInterval(() => {
        if (state.closed) { clearInterval(state.keepalive); return; }
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          teardown(controller);
        }
      }, 25000);
    },

    cancel() {
      teardown(null);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
