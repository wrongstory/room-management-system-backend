/** Fixed, successful business routes only; no auth/public/error timing disclosure. */
export function apiTimingEligible(
  method: string,
  path: string,
  status: number,
): boolean {
  return method !== "OPTIONS" && method !== "HEAD" && status >= 200 &&
    status < 300 &&
    /^\/v1\/(?:rooms|room-types|reservations|assignments|availability|payroll|cleaning-history|work-history|inspections|attempts|submissions|notifications|complaints|cleaning-templates|photos|photo-uploads)(?:\/|$)/
      .test(path);
}

/** Caller supplies server-owned response headers, never request header values. */
export function apiTimingHeaders(elapsed: number, timing = "", exposed = "") {
  const ms = Number.isFinite(elapsed)
    ? Math.min(3600000, Math.max(0, elapsed))
    : 0;
  const names = exposed.split(",").map((name) => name.trim()).filter(Boolean);
  if (!names.some((name) => name.toLowerCase() === "server-timing")) {
    names.push("Server-Timing");
  }
  return {
    "server-timing": [timing, `api_total;dur=${ms.toFixed(1)}`].filter(Boolean)
      .join(", "),
    "access-control-expose-headers": names.join(", "),
  };
}

type AssignmentReadStage =
  | "planned"
  | "day"
  | "backlog"
  | "cards"
  | "schedules";

/** One successful listing only. Counts are for server metrics, not response metadata. */
export class AssignmentListTiming {
  mode: "today" | "tomorrow" | "exact" | "history" = "exact";
  candidates = 0;
  private readonly milliseconds = new Map<AssignmentReadStage, number>();
  private batches = 0;

  async read<T>(stage: AssignmentReadStage, query: PromiseLike<T>): Promise<T> {
    const start = performance.now();
    const value = await query;
    const elapsed = performance.now() - start;
    this.milliseconds.set(stage, (this.milliseconds.get(stage) ?? 0) + elapsed);
    if (stage === "cards") this.batches++;
    return value;
  }

  header(): string {
    return [...this.milliseconds].map(([stage, ms]) =>
      `assignment_${stage};dur=${Math.min(3600000, Math.max(0, ms)).toFixed(1)}`
    ).join(", ");
  }

  metrics(returned: number) {
    return {
      event: "assignment_list_timing",
      mode: this.mode,
      candidates: this.candidates,
      returned,
      batches: this.batches,
      durationsMs: Object.fromEntries(
        [...this.milliseconds].map(([stage, ms]) => [stage, Math.round(ms)]),
      ),
    };
  }
}
