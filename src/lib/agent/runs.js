import crypto from "node:crypto";


const MAX_EVENTS = 4000;
const MAX_RUNS = 60;
const RUN_TTL_MS = 6 * 60 * 60 * 1000;

const runs = new Map();
let eventSeq = 0;

function prune() {
  const now = Date.now();
  for (const [id, run] of runs) {
    const stale = now - (run.finishedAt || run.createdAt) > RUN_TTL_MS;
    if (stale) runs.delete(id);
  }
  const finished = [...runs.values()]
    .filter((r) => r.status !== "running")
    .sort((a, b) => a.createdAt - b.createdAt);
  while (runs.size - finished.length + finished.length > MAX_RUNS) {
    const oldest = finished.shift();
    if (!oldest) break;
    runs.delete(oldest.id);
  }
}

export function createRun({ project, sessionId, providerId, model } = {}) {
  const id = crypto.randomUUID();
  const run = {
    id,
    project: project || "",
    sessionId: sessionId || "",
    providerId: providerId || "",
    model: model || "",
    status: "running",
    events: [],
    createdAt: Date.now(),
    finishedAt: null,
    subscribers: new Set(),
    controller: new AbortController(),
    cancelled: false,
  };
  runs.set(id, run);
  prune();
  return run;
}

export function getRun(id) {
  return runs.get(id) || null;
}

export function listRuns(project) {
  return [...runs.values()]
    .filter((r) => !project || r.project === project)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => ({
      id: r.id,
      project: r.project,
      sessionId: r.sessionId,
      providerId: r.providerId,
      model: r.model,
      status: r.status,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
      eventCount: r.events.length,
    }));
}

export function appendRunEvent(run, event) {
  if (!run) return;
  const stored = { ...event, _seq: ++eventSeq };
  run.events.push(stored);
  if (run.events.length > MAX_EVENTS) {
    run.events.splice(0, run.events.length - MAX_EVENTS);
  }
  for (const fn of [...run.subscribers]) {
    try {
      fn(stored);
    } catch {
    }
  }
}

export function finishRun(run, status = "done") {
  if (!run) return;
  run.status = status;
  run.finishedAt = Date.now();
  for (const fn of [...run.subscribers]) {
    try {
      fn({ type: "__end__", status });
    } catch {
    }
  }
  run.subscribers.clear();
}

export function cancelRun(id) {
  const run = getRun(id);
  if (!run) return null;
  if (run.status !== "running") {
    return { id: run.id, status: run.status, stopped: false };
  }
  run.cancelled = true;
  try {
    run.controller?.abort(new Error("stopped by user"));
  } catch {
  }
  for (const fn of [...run.subscribers]) {
    try {
      fn({ type: "cancelled" });
    } catch {
    }
  }
  finishRun(run, "cancelled");
  return { id: run.id, status: run.status, stopped: true };
}

export function subscribeRun(run, fn, afterSeq = 0) {
  if (!run) return () => {};
  for (const event of run.events) {
    if ((event._seq || 0) <= afterSeq) continue;
    try {
      fn(event);
    } catch {
    }
  }
  if (run.status !== "running") {
    try {
      fn({ type: "__end__", status: run.status });
    } catch {
    }
    return () => {};
  }
  run.subscribers.add(fn);
  return () => run.subscribers.delete(fn);
}
