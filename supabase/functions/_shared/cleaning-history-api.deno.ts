import {
  getCleaningHistorySubmission,
  listCleaningHistory,
} from "./cleaning-history-api.ts";
import { type EdgeActor, type EdgeClients, EdgeError } from "./runtime.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const session = "20400000-0000-4000-8000-000000000001";
const payload = btoa(JSON.stringify({ session_id: session })).replaceAll(
  "+",
  "-",
).replaceAll("/", "_").replaceAll("=", "");
const token = `e30.${payload}.x`;
const maid: EdgeActor = {
  authUserId: "20400000-0000-4000-8000-000000000002",
  profileId: "20400000-0000-4000-8000-000000000003",
  displayName: "이력 메이드",
  role: "maid",
  mustChangePassword: false,
};
function request(query: string) {
  return new Request(`http://localhost/v1/cleaning-history${query}`, {
    headers: { authorization: `Bearer ${token}` },
  });
}
function clients(data: unknown, error: string | null = null) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  return {
    calls,
    value: {
      admin: {
        rpc(name: string, args: Record<string, unknown>) {
          calls.push({ name, args });
          return Promise.resolve({
            data,
            error: error ? { message: error } : null,
          });
        },
      },
    } as unknown as EdgeClients,
  };
}

Deno.test("history detail uses a live actor session and strict submission route", async () => {
  const reason = "탁자 먼지\n다시 확인해 주세요.";
  const mock = clients({
    id: session,
    inspectionReasonText: reason,
    photos: [],
  });
  const result = await getCleaningHistorySubmission(
    request("/" + session),
    mock.value,
    maid,
    session,
  );
  assert(
    (result.submission as Record<string, unknown>).inspectionReasonText ===
      reason,
    "submission envelope preserves the stored text",
  );
  assert(
    JSON.stringify(mock.calls).includes("get_cleaning_history_submission"),
    "detail RPC",
  );
  assert(JSON.stringify(mock.calls).includes(session), "session binding");
  try {
    await getCleaningHistorySubmission(
      request("/" + session + "?extra=1"),
      mock.value,
      maid,
      session,
    );
    throw new Error("accepted query");
  } catch (error) {
    assert(error instanceof EdgeError, "query rejected");
  }
});

function historyPage() {
  return {
    date: "2026-09-19",
    fromDate: "2026-09-13",
    toDate: "2026-09-19",
    items: [{
      submissionId: null,
      attemptId: "20400000-0000-4000-8000-000000000004",
      cleaningTargetId: "20400000-0000-4000-8000-000000000005",
      roomId: "20400000-0000-4000-8000-000000000006",
      roomNumber: "101",
      roomTypeCode: "standard",
      roomTypeName: "스탠다드",
      performerProfileId: maid.profileId,
      performerDisplayName: maid.displayName,
      cleaningKind: "checkout",
      originalServiceDate: "2026-09-19",
      serviceDate: "2026-09-19",
      startedAt: "2026-09-19T00:00:00Z",
      fieldCompletedAt: "2026-09-19T01:00:00Z",
      submittedAt: null,
      inspectionStatus: "not_submitted",
      decidedAt: null,
      photoCount: 0,
      mediaAvailability: "not_submitted",
      expiresAt: null,
      baseFeeSnapshot: 16000,
      earningTotalAmount: null,
    }],
    nextCursor: {
      fieldCompletedAt: "2026-09-19T01:00:00Z",
      attemptId: "20400000-0000-4000-8000-000000000004",
    },
  };
}

Deno.test("cleaning history Edge adapter binds KST date, session, projection and cursor", async () => {
  const mock = clients(historyPage());
  const result = await listCleaningHistory(
    request("?date=2026-09-19&limit=1"),
    mock.value,
    maid,
  );
  assert(
    Array.isArray(result.items) && result.items.length === 1,
    "one safe item",
  );
  assert(
    (result.items as Record<string, unknown>[])[0].expiresAt === null,
    "a meaningful null retention expiry remains null",
  );
  assert(typeof result.nextCursor === "string", "opaque cursor");
  assert(!("submissionVersion" in result.items[0]), "legacy item preserved");
  assert(
    mock.calls[0].name === "list_cleaning_history" &&
      !("p_from_date" in mock.calls[0].args),
    "legacy signature unchanged",
  );
  const legacyCursor = btoa(JSON.stringify({
    ...historyPage().nextCursor,
    scope: maid.profileId + "|2026-09-19||",
  })).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  assert(result.nextCursor === legacyCursor, "legacy cursor unchanged");
  assert(
    JSON.stringify(result).includes("스탠다드") &&
      !JSON.stringify(result).includes("locator"),
    "safe labels only",
  );
  assert(JSON.stringify(mock.calls).includes(session), "session bound");
});

Deno.test("history search binds the inclusive range and all filters before pagination", async () => {
  const page = historyPage();
  const mock = clients({
    ...page,
    fromDate: "2026-08-20",
    items: [
      {
        ...page.items[0],
        submissionId: session,
        submissionVersion: 3,
        currentRevision: 4,
        completion: {
          revision: 1,
          editableUntil: "2026-09-20T00:00:00+09:00",
          canEdit: true,
          bombReported: true,
        },
        pay: {
          payRevision: 0,
          currentAmount: 16000,
          bonusStatus: "pending",
          bonusAmount: null,
        },
      },
      {
        ...page.items[0],
        submissionVersion: null,
        currentRevision: null,
        completion: null,
        pay: null,
      },
    ],
    nextCursor: {
      ...page.nextCursor,
      fieldCompletedAt: "2026-09-19T10:00:00.123456+09:00",
    },
  });
  const params = new URLSearchParams({
    fromDate: "2026-08-20",
    toDate: "2026-09-19",
    maidProfileId: maid.profileId,
    query: " 청소|담당 ",
    roomNumber: " 101 ",
    roomTypeCode: " standard ",
    cleaningKind: "checkout",
    limit: "2",
  });
  const first = await listCleaningHistory(
    request("?" + params),
    mock.value,
    maid,
  );
  const { name, args } = mock.calls[0];
  assert(name === "search_cleaning_history", "search RPC");
  assert(
    args.p_actor_profile_id === maid.profileId &&
      args.p_session_id === session &&
      args.p_date === "2026-09-19" && args.p_from_date === "2026-08-20" &&
      args.p_maid_profile_id === maid.profileId &&
      args.p_query === "청소|담당" &&
      args.p_room_number === "101" && args.p_room_type_code === "standard" &&
      args.p_cleaning_kind === "checkout" && args.p_limit === 2,
    "search filters and session are passed to the database",
  );
  assert(
    Array.isArray(first.items) && first.items[0].submissionVersion === 3 &&
      first.items[0].currentRevision === 4 &&
      first.items[0].completion.canEdit &&
      first.items[0].pay.bonusStatus === "pending" &&
      first.items[1].completion === null && first.items[1].pay === null &&
      first.items[1].currentRevision === null &&
      first.items[1].submissionVersion === null,
    "revision metadata is nullable and independent of submission version",
  );
  assert(typeof first.nextCursor === "string", "search cursor");
  params.set("cursor", first.nextCursor);
  await listCleaningHistory(request("?" + params), mock.value, maid);
  assert(
    mock.calls[1].args.p_cursor_field_completed_at ===
        "2026-09-19T10:00:00.123456+09:00" &&
      mock.calls[1].args.p_cursor_attempt_id === page.nextCursor.attemptId,
    "cursor keeps full database precision",
  );
  for (
    const key of [
      "fromDate",
      "toDate",
      "roomNumber",
      "roomTypeCode",
      "cleaningKind",
      "maidProfileId",
      "query",
    ]
  ) {
    const other = new URLSearchParams(params);
    if (key === "fromDate") other.set(key, "2026-08-21");
    else if (key === "toDate") other.set(key, "2026-09-18");
    else other.delete(key);
    await rejectSearch(
      "?" + other,
      mock.value,
      "INVALID_CLEANING_HISTORY_CURSOR",
    );
  }
  assert(mock.calls.length === 2, "changed scope rejected before RPC");
});

async function rejectSearch(query: string, api: EdgeClients, expected: string) {
  try {
    await listCleaningHistory(request(query), api, maid);
    throw new Error("invalid search accepted");
  } catch (error) {
    assert(error instanceof EdgeError && error.code === expected, expected);
  }
}

Deno.test("history permits a single day and optional exact filters with a legacy date", async () => {
  const mock = clients(historyPage());
  await listCleaningHistory(
    request("?fromDate=2028-02-29&toDate=2028-02-29"),
    mock.value,
    maid,
  );
  assert(
    mock.calls[0].args.p_date === "2028-02-29" &&
      mock.calls[0].args.p_from_date === "2028-02-29" &&
      mock.calls[0].args.p_room_number === null &&
      mock.calls[0].args.p_room_type_code === null &&
      mock.calls[0].args.p_cleaning_kind === null,
    "leap day and null filters",
  );
  for (
    const filter of ["roomNumber=101", "roomTypeCode=A", "cleaningKind=reclean"]
  ) {
    await listCleaningHistory(
      request("?date=2026-09-19&" + filter),
      mock.value,
      maid,
    );
    const call = mock.calls.at(-1);
    assert(
      call?.name === "search_cleaning_history" &&
        call.args.p_from_date === null &&
        call.args.p_date === "2026-09-19",
      "exact filters keep the seven day window",
    );
  }
});

Deno.test("history rejects ambiguous dates, invalid filters and unusable cursor times", async () => {
  const mock = clients(historyPage());
  for (
    const query of [
      "",
      "date=0000-01-01",
      "fromDate=2026-09-19",
      "toDate=2026-09-19",
      "date=2026-09-19&fromDate=2026-09-19&toDate=2026-09-19",
      "fromDate=2026-02-29&toDate=2026-03-01",
      "fromDate=2026-08-19&toDate=2026-09-19",
      "fromDate=2026-09-19&toDate=2026-09-18",
      "date=2026-09-19&roomNumber=%20",
      "date=2026-09-19&roomTypeCode=" + "x".repeat(41),
      "date=2026-09-19&roomNumber=101&roomNumber=102",
      "date=2026-09-19&cleaningKind=unknown",
    ]
  ) {
    await rejectSearch(
      "?" + query,
      mock.value,
      "INVALID_CLEANING_HISTORY_QUERY",
    );
  }
  for (
    const fieldCompletedAt of [
      "0000-01-01T00:00:00Z",
      "2026-02-30T12:00:00Z",
      "2026-09-19T24:00:00Z",
      "2026-09-19T00:60:00Z",
      "2026-09-19T00:00:60Z",
      "2026-09-19T00:00:00+16:00",
    ]
  ) {
    const cursor = btoa(JSON.stringify({
      fieldCompletedAt,
      attemptId: historyPage().nextCursor.attemptId,
      scope: maid.profileId + "|2026-09-19||",
    })).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    await rejectSearch(
      "?date=2026-09-19&cursor=" + cursor,
      mock.value,
      "INVALID_CLEANING_HISTORY_CURSOR",
    );
  }
  assert(mock.calls.length === 0, "invalid query rejected before RPC");
});

Deno.test("cleaning history rejects malformed dates and other-maid denial is stable", async () => {
  const mock = clients(null, "CLEANING_HISTORY_MAID_SCOPE_REQUIRED");
  try {
    await listCleaningHistory(request("?date=2026-02-30"), mock.value, maid);
    throw new Error("expected validation error");
  } catch (error) {
    assert(
      error instanceof EdgeError &&
        error.code === "INVALID_CLEANING_HISTORY_QUERY",
      "invalid date",
    );
  }
  try {
    await listCleaningHistory(
      request(
        "?date=2026-09-19&maidProfileId=20400000-0000-4000-8000-000000000099",
      ),
      mock.value,
      maid,
    );
    throw new Error("expected scope error");
  } catch (error) {
    assert(
      error instanceof EdgeError &&
        error.code === "CLEANING_HISTORY_MAID_SCOPE_REQUIRED",
      "other maid denied",
    );
  }
});
