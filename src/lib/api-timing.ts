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

function boundedMs(elapsed: number) {
  return Number.isFinite(elapsed) ? Math.min(3600000, Math.max(0, elapsed)) : 0;
}

/** Caller supplies server-owned response headers, never request header values. */
export function apiTimingHeaders(elapsed: number, timing = "", exposed = "") {
  const ms = boundedMs(elapsed);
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

export interface AuthReadDurations {
  getUser?: number;
  authContext?: number;
}

/** One successful Edge read. Never retain the request, RPC data or response. */
export class ProjectionReadTiming {
  private readonly auth: number;
  private rpc = 0;
  private convert = 0;

  constructor(
    private readonly prefix: "rooms" | "assignment_impact",
    authMs: number,
  ) {
    this.auth = boundedMs(authMs);
  }

  record(rpcStart: number, received: number, converted: number) {
    this.rpc = boundedMs(received - rpcStart);
    this.convert = boundedMs(converted - received);
  }

  header(): string {
    return [
      `${this.prefix}_auth;dur=${this.auth.toFixed(1)}`,
      `${this.prefix}_rpc;dur=${this.rpc.toFixed(1)}`,
      `${this.prefix}_convert;dur=${this.convert.toFixed(1)}`,
    ].join(", ");
  }

  metrics(count: number) {
    return {
      event: `${this.prefix}_read_timing`,
      rows: count === 0
        ? "0"
        : count <= 50
        ? "1-50"
        : count <= 100
        ? "51-100"
        : "101+",
      durationsMs: {
        auth: Math.round(this.auth),
        rpc: Math.round(this.rpc),
        convert: Math.round(this.convert),
      },
    };
  }

  roomMetrics(count: number, read: {
    firstRequest: boolean;
    defaultDate: boolean;
    projectionMode: unknown;
    auth?: AuthReadDurations;
    serialize: number;
    total: number;
  }) {
    // Use the DB's KST snapshot, not the clock after a slow read at midnight.
    const mode = read.defaultDate
      ? "LIVE_DEFAULT"
      : read.projectionMode === "LIVE"
      ? "LIVE_TODAY"
      : read.projectionMode === "PAST_END_OF_DAY"
      ? "PAST"
      : read.projectionMode === "FUTURE_START_OF_DAY"
      ? "FUTURE"
      : "UNKNOWN";
    const base = this.metrics(count);
    const { getUser, authContext } = read.auth ?? {};
    return {
      ...base,
      firstRequest: read.firstRequest,
      mode,
      durationsMs: {
        ...base.durationsMs,
        ...(getUser !== undefined && authContext !== undefined
          ? {
            getUser: Math.round(boundedMs(getUser)),
            authContext: Math.round(boundedMs(authContext)),
          }
          : {}),
        serialize: Math.round(boundedMs(read.serialize)),
        total: Math.round(boundedMs(read.total)),
      },
    };
  }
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
