import {
  assertNotificationResponseSize,
  decodeNotificationCursor,
  encodeNotificationCursor,
  notificationCursorScope,
} from "./notification-cursor.ts";
import {
  getNotificationUnreadCount,
  listNotifications,
  markNotificationRead,
  notificationReadPath,
} from "./notification-api.ts";
import type { EdgeActor, EdgeClients } from "./runtime.ts";
import { EdgeError } from "./runtime.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const actor = {
  authUserId: "10800000-0000-4000-8000-000000000101",
  profileId: "10800000-0000-4000-8000-000000000001",
  displayName: "알림 메이드",
  role: "maid",
  mustChangePassword: false,
} satisfies EdgeActor;
const sessionId = "10800000-0000-4000-8000-000000000901";
function token() {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `${encode({ alg: "none" })}.${encode({ session_id: sessionId })}.x`;
}
function request(method: string, path: string, body?: unknown) {
  return new Request(`http://local/functions/v1/api${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token()}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const notice = {
  id: "10800000-0000-4000-8000-000000001001",
  category: "assignment_changed",
  title: "배정이 변경되었습니다",
  body: "업무 앱에서 최신 배정을 확인해 주세요.",
  roomId: null,
  cleaningTargetId: null,
  deepLink: {
    kind: "availabilityRequest",
    entityId: "10800000-0000-4000-8000-000000001002",
  },
  groupId: null,
  requiresAction: true,
  readAt: null,
  resolvedAt: null,
  occurredAt: "2026-09-11T01:00:00Z",
};

Deno.test("unread badge returns only an exact recipient count from one RPC", async () => {
  let calls = 0;
  const clients = {
    admin: {
      rpc(name: string, args: Record<string, unknown>) {
        calls++;
        assert(name === "get_notification_unread_count", "badge-only RPC");
        assert(
          args.p_actor_profile_id === actor.profileId &&
            args.p_session_id === sessionId && Object.keys(args).length === 2,
          "authenticated recipient and exact live session",
        );
        return Promise.resolve({ data: calls === 1 ? 0 : 104, error: null });
      },
    },
  } as unknown as EdgeClients;
  const req = request("GET", "/v1/notifications/unread-count");
  const empty = await getNotificationUnreadCount(req, clients, actor);
  const full = await getNotificationUnreadCount(req, clients, {
    ...actor,
    role: "admin",
  });
  assert(JSON.stringify(empty) === '{"unreadCount":0}', "zero only");
  assert(JSON.stringify(full) === '{"unreadCount":104}', "all unread rows");
  assert(calls === 2, "one query per badge");
  for (
    const [url, viewer, code] of [
      ["?limit=100", actor, "VALIDATION_ERROR"],
      ["?actor=foreign", actor, "VALIDATION_ERROR"],
      ["", { ...actor, role: "developer" }, "NOTIFICATION_ACCESS_REQUIRED"],
      ["", { ...actor, mustChangePassword: true }, "PASSWORD_CHANGE_REQUIRED"],
    ] as const
  ) {
    try {
      await getNotificationUnreadCount(
        request("GET", "/v1/notifications/unread-count" + url),
        clients,
        viewer,
      );
      throw new Error("badge should reject");
    } catch (error) {
      assert(error instanceof EdgeError && error.code === code, code);
    }
  }
  assert(calls === 2, "invalid scopes never reached RPC");
});

Deno.test("notification cursor is dedicated, signed, and actor-role-stream-sort bound", async () => {
  Deno.env.set(
    "PAYROLL_CURSOR_HMAC_SECRET",
    "payroll-secret-distinct-from-notice-123456",
  );
  Deno.env.set(
    "NOTIFICATION_CURSOR_HMAC_SECRET",
    "notification-cursor-edge-test-secret-123456",
  );
  const scope = notificationCursorScope(actor);
  const cursor = await encodeNotificationCursor(scope, {
    occurredAt: notice.occurredAt,
    id: notice.id,
  });
  const decoded = await decodeNotificationCursor(cursor, scope);
  assert(decoded.id === notice.id, "signed cursor round trips");
  for (
    const [label, value, changedScope] of [
      ["tamper", `${cursor.slice(0, -1)}A`, scope],
      ["actor", cursor, {
        ...scope,
        actorProfileId: "10800000-0000-4000-8000-000000000002",
      }],
      ["role", cursor, { ...scope, actorRole: "admin" as const }],
      ["stream", cursor, { ...scope, stream: "another-stream" as never }],
      ["sort", cursor, { ...scope, sort: "id:asc" as never }],
    ] as const
  ) {
    let rejected = false;
    try {
      await decodeNotificationCursor(value, changedScope);
    } catch (error) {
      rejected = error instanceof EdgeError &&
        error.code === "INVALID_NOTIFICATION_CURSOR";
    }
    assert(rejected, `${label} scope/tamper rejected`);
  }
  Deno.env.set(
    "NOTIFICATION_CURSOR_HMAC_SECRET",
    "payroll-secret-distinct-from-notice-123456",
  );
  let reused = false;
  try {
    await encodeNotificationCursor(scope, {
      occurredAt: notice.occurredAt,
      id: notice.id,
    });
  } catch (error) {
    reused = error instanceof EdgeError &&
      error.code === "NOTIFICATION_CURSOR_NOT_CONFIGURED";
  }
  assert(reused, "notification secret cannot reuse payroll secret");
});

Deno.test("notification list and markRead expose only safe fields and exact request contract", async () => {
  Deno.env.set(
    "PAYROLL_CURSOR_HMAC_SECRET",
    "payroll-secret-distinct-from-notice-123456",
  );
  Deno.env.set(
    "NOTIFICATION_CURSOR_HMAC_SECRET",
    "notification-cursor-edge-test-secret-123456",
  );
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const clients = {
    admin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return Promise.resolve({
          error: null,
          data: name === "list_notifications_page"
            ? {
              notifications: [notice],
              hasMore: false,
              lastOccurredAt: null,
              lastId: null,
            }
            : { ...notice, readAt: "2026-09-11T02:00:00Z" },
        });
      },
    },
  } as unknown as EdgeClients;
  const list = await listNotifications(
    request("GET", "/v1/notifications?limit=50"),
    clients,
    actor,
  ) as {
    notifications: Array<Record<string, unknown>>;
    nextCursor: string | null;
  };
  assert(
    list.notifications.length === 1 && list.nextCursor === null,
    "safe list response",
  );
  assert(
    !("dedupeKey" in list.notifications[0]) &&
      !("groupKey" in list.notifications[0]) &&
      !("recipientProfileId" in list.notifications[0]) &&
      !("eventFamily" in list.notifications[0]) &&
      !("sourceEntityId" in list.notifications[0]),
    "internal fields absent",
  );
  assert(
    calls[0].args.p_session_id === sessionId,
    "live JWT session id reaches DB RPC",
  );

  const marked = await markNotificationRead(
    request("POST", `/v1/notifications/${notice.id}/read`, {}),
    clients,
    actor,
    notice.id,
  ) as { notification: Record<string, unknown> };
  assert(
    marked.notification.readAt === "2026-09-11T02:00:00Z",
    "server readAt returned",
  );
  for (
    const body of [{ readAt: "2099-01-01T00:00:00Z" }, { resolvedAt: null }, {
      title: "변조",
    }]
  ) {
    let rejected = false;
    try {
      await markNotificationRead(
        request("POST", `/v1/notifications/${notice.id}/read`, body),
        clients,
        actor,
        notice.id,
      );
    } catch (error) {
      rejected = error instanceof EdgeError &&
        error.code === "VALIDATION_ERROR";
    }
    assert(rejected, "markRead accepts no client-controlled fields");
  }
  assert(
    notificationReadPath(`/v1/notifications/${notice.id}/read`) === notice.id,
    "exact route accepted",
  );
  assert(
    notificationReadPath(`/v1/notifications/${notice.id}/read/extra`) === null,
    "route alias denied",
  );
});

for (
  const [category, eventFamily, role, kind] of [
    ["cleaning_overdue", "cleaning.overdue_admin", "admin", "cleaningTarget"],
    ["cleaning_started", "cleaning.started_admin", "admin", "cleaningTarget"],
    ["bomb_room_reported", "bomb.reported_admin", "admin", "cleaningTarget"],
    [
      "room_issue_reported",
      "room_issue.reported_admin",
      "admin",
      "cleaningTarget",
    ],
    ["bomb_room_decided", "bomb.decided_maid", "maid", "submission"],
    [
      "complaint_response_attention",
      "complaint.response_attention_admin",
      "admin",
      "complaintCase",
    ],
  ] as const
) {
  Deno.test(`${category} counterpart history uses the safe notification projection`, async () => {
    Deno.env.set(
      "NOTIFICATION_CURSOR_HMAC_SECRET",
      "notification-cursor-edge-test-secret-123456",
    );
    const target = "10800000-0000-4000-8000-000000003008";
    const overdue = {
      ...notice,
      category,
      title: "청소 업무 변경 안내",
      body: "업무 앱에서 변경된 내용을 확인해 주세요.",
      cleaningTargetId: target,
      deepLink: { kind, entityId: target },
      requiresAction: false,
      eventFamily,
      sourceEntityId: "private-enrollment",
      recipientProfileId: actor.profileId,
      actorProfileId: actor.profileId,
      dedupeKey: "private-dedupe",
    };
    const clients = {
      admin: {
        rpc: async () => ({
          data: {
            notifications: [overdue],
            hasMore: false,
            lastOccurredAt: null,
            lastId: null,
          },
          error: null,
        }),
      },
    } as unknown as EdgeClients;
    const result = await listNotifications(
      request("GET", "/v1/notifications"),
      clients,
      { ...actor, role },
    ) as { notifications: Array<Record<string, unknown>> };
    const projected = result.notifications[0];
    assert(
      projected.category === category &&
        projected.requiresAction === false,
      "work-state history is informational",
    );
    assert(
      JSON.stringify(projected.deepLink) === JSON.stringify(overdue.deepLink),
      "catalog-approved deep link is preserved",
    );
    assert(
      !/private-|sourceEntity|eventFamily|actorProfileId|recipientProfileId|dedupeKey/
        .test(JSON.stringify(projected)),
      "private provenance stays hidden",
    );
  });
}

Deno.test("notification responses fail closed above 128 KiB", () => {
  let rejected = false;
  try {
    assertNotificationResponseSize({
      notifications: [{ ...notice, body: "가".repeat(50000) }],
      nextCursor: null,
    });
  } catch (error) {
    rejected = error instanceof EdgeError &&
      error.code === "NOTIFICATION_RESPONSE_TOO_LARGE";
  }
  assert(rejected, "legacy unbounded text cannot exceed response cap");
});
