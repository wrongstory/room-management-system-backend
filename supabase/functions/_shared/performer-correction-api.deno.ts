import { performerCorrection } from "./performer-correction-api.ts";
import { type EdgeActor, type EdgeClients, EdgeError } from "./runtime.ts";

Deno.test("performer history binds the verified session and refuses a maid's write", async () => {
  const id = "a6570000-0000-4000-8000-000000000001",
    session = "a6570000-0000-4000-8000-000000000002";
  const actor: EdgeActor = {
    authUserId: id,
    profileId: id,
    role: "maid",
    displayName: "합성",
    mustChangePassword: false,
  };
  const args: Array<[string, Record<string, unknown>]> = [];
  const clients = {
    admin: {
      rpc: (name: string, params: Record<string, unknown>) => {
        args.push([name, params]);
        return Promise.resolve({
          data: { items: [], hasMore: false, nextBeforeRevision: null },
          error: null,
        });
      },
    },
  } as unknown as EdgeClients;
  const token = "header." +
    btoa(JSON.stringify({ session_id: session })).replaceAll("=", "") + ".sig";
  const headers = {
    authorization: "Bearer " + token,
    "content-type": "application/json",
  };
  const url = "http://localhost/v1/cleaning/performer-corrections";
  const result = await performerCorrection(
    new Request(url + "?assignmentId=" + id, { headers }),
    clients,
    actor,
    "history",
  );
  if (
    !Array.isArray(result.items) || result.items.length ||
    args[0]?.[1].p_session_id !== session
  ) throw Error("unexpected history");
  let status = 0;
  try {
    await performerCorrection(
      new Request(url, {
        method: "POST",
        headers,
        body: '{"previewToken":"test"}',
      }),
      clients,
      actor,
      "confirm",
    );
  } catch (e) {
    if (e instanceof EdgeError) status = e.status;
    else throw e;
  }
  if (status !== 403 || args.length !== 1) throw Error("unexpected write");
});
