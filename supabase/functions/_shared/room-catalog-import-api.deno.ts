import { handleApiRequest } from "../api/index.ts";
import { type EdgeActor, type EdgeClients } from "./runtime.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
Deno.test("#632 workbook download, preview and apply traverse the developer-only Edge router", async () => {
  const session = "63200000-0000-4000-8000-000000000001";
  const token = "e30." + btoa(JSON.stringify({ session_id: session })) +
    ".test";
  const headers = {
    authorization: "Bearer " + token,
    "idempotency-key": "synthetic-catalog-import",
    "content-type": "application/json",
  };
  const actor: EdgeActor = {
    profileId: "63200000-0000-4000-8000-000000000002",
    authUserId: "63200000-0000-4000-8000-000000000003",
    role: "developer",
    displayName: "합성 개발자",
    mustChangePassword: false,
  };
  const input = {
    roomTypes: [],
    rooms: [{ rowNumber: 2, roomNumber: "0003", roomTypeCode: "standard" }],
  };
  const impactFingerprint = "a".repeat(64);
  const applyInput = { ...input, impactFingerprint };
  const preview = {
    canApply: true,
    expiresAt: "2030-01-01T00:05:00Z",
    impactFingerprint,
    rows: [{ sheet: "rooms", rowNumber: 2, status: "new", reasonCode: null }],
    counts: { newTypes: 0, newRooms: 1, unchanged: 0, errors: 0 },
  };
  const applied = { createdTypes: 0, createdRooms: 1, skippedRows: 0 };
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const clients = {
    admin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return Promise.resolve({
          data: name === "preview_developer_room_catalog_import"
            ? preview
            : applied,
          error: null,
        });
      },
    },
  } as unknown as EdgeClients;
  const send = (
    path: string,
    method: string,
    payload?: unknown,
    auth = actor,
    extraHeaders: Record<string, string> = {},
  ) =>
    handleApiRequest(
      new Request(
        "http://localhost/functions/v1/api/v1/developer/room-catalog/import/" +
          path,
        {
          method,
          headers: { ...headers, ...extraHeaders },
          body: payload === undefined ? null : JSON.stringify(payload),
        },
      ),
      {
        createClients: () => clients,
        authenticateRequest: () => Promise.resolve(auth),
      },
    );
  for (const role of ["admin", "maid"] as const) {
    for (const op of ["template", "preview", "apply"]) {
      assert(
        (await send(
          op,
          op === "template" ? "GET" : "POST",
          op === "template" ? undefined : input,
          { ...actor, role },
        )).status === 403,
        "developer only",
      );
    }
  }
  assert(
    (await send("template", "GET", undefined, {
      ...actor,
      mustChangePassword: true,
    })).status === 403,
    "password change",
  );
  const template = await send("template", "GET");
  assert(
    template.status === 200 &&
      template.headers.get("content-disposition")?.includes(
        "room-catalog-template.xlsx",
      ),
    "template",
  );
  const zip = new Uint8Array(await template.arrayBuffer());
  assert(
    zip[0] === 0x50 && zip[1] === 0x4b &&
      template.headers.get("cache-control") === "no-store",
    "download",
  );
  assert(
    (await send("preview?extra=1", "POST", input)).status === 400,
    "query",
  );
  assert(
    (await send("preview", "POST", { ...input, pin: "not-a-field" })).status ===
      400,
    "unknown field",
  );
  assert(
    (await send("apply", "POST", { impactFingerprint })).status === 400,
    "confirmation must include the same workbook",
  );
  assert(
    (await send("apply", "POST", applyInput, { ...actor }, {
      "idempotency-key": "",
    })).status === 400,
    "key",
  );
  assert(
    (await send("apply", "POST", applyInput, { ...actor }, {
      "content-type": "text/plain",
    })).status === 415,
    "media",
  );
  assert(
    (await send("apply", "POST", { impactFingerprint: "x".repeat(262273) }))
      .status === 413,
    "bound",
  );
  assert(
    calls.every((call) => call.name === "record_authorization_denial"),
    "denied requests can only append the existing authorization audit",
  );
  calls.length = 0;
  const plan = await send("preview", "POST", input);
  assert(
    plan.status === 200 &&
      (await plan.json()).preview.impactFingerprint === impactFingerprint,
    "preview payload",
  );
  assert(
    calls[0]?.name === "preview_developer_room_catalog_import" &&
      calls[0].args.p_actor_profile_id === actor.profileId &&
      calls[0].args.p_session_id === session &&
      JSON.stringify(calls[0].args.p_workbook) === JSON.stringify(input),
    "text ID preserved",
  );
  const result = await send("apply", "POST", applyInput);
  assert(
    result.status === 200 && (await result.json()).result.createdRooms === 1 &&
      result.headers.get("cache-control") === "no-store",
    "apply receipt",
  );
  assert(
    calls[1]?.name === "apply_developer_room_catalog_import" &&
      calls[1].args.p_idempotency_key === headers["idempotency-key"] &&
      calls[1].args.p_session_id === session &&
      calls[1].args.p_impact_fingerprint === impactFingerprint &&
      JSON.stringify(calls[1].args.p_workbook) === JSON.stringify(input),
    "apply uses preview and same session",
  );
});
