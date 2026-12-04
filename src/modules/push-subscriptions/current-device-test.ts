/** Runtime-neutral, response allowlist for the current-device test command. */
const states = [
  "queued",
  "processing",
  "provider_accepted",
  "registration_expired",
  "provider_failed",
  "outcome_unknown",
] as const;
export interface CurrentDeviceTestResult {
  id: string;
  requestedAt: string;
  status: typeof states[number];
}

export function parseCurrentDeviceTest(
  value: unknown,
  isTimestamp: (value: unknown) => value is string,
): CurrentDeviceTestResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).sort().join(",") !== "id,requestedAt,status" ||
    typeof row.id !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
      .test(row.id) ||
    !isTimestamp(row.requestedAt) ||
    !states.some((state) => state === row.status)
  ) return null;
  return {
    id: row.id,
    requestedAt: row.requestedAt,
    status: row.status as CurrentDeviceTestResult["status"],
  };
}

export function testPushRetryAfter(details: unknown): string {
  return typeof details === "string" && /^([1-9]|[1-5][0-9]|60)$/.test(details)
    ? details
    : "60";
}
