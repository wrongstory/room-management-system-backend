import { readJsonBody } from "./account-api.ts";
import { config } from "./room-pin-api.ts";
import { pinRecoveryFailure, RoomPinRecovery } from "./room-pin-recovery.ts";
import {
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";

export async function handleRoomPinRecovery(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  roomId: string,
) {
  requirePasswordChanged(actor);
  if (actor.role !== "admin") {
    throw new EdgeError(403, "ADMIN_REQUIRED", "관리자 권한이 필요합니다.");
  }
  if (new URL(request.url).search) {
    throw new EdgeError(
      400,
      "VALIDATION_ERROR",
      "조회 조건은 허용되지 않습니다.",
    );
  }
  const identity = {
    profileId: actor.profileId,
    sessionId: verifiedRequestSessionId(request),
  };
  if (
    request.method === "POST" &&
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  ) {
    throw new EdgeError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "JSON 요청이 필요합니다.",
    );
  }
  const input = request.method === "POST"
    ? await readJsonBody(request, 2048)
    : null;
  const service = new RoomPinRecovery(
    (name, args) => clients.admin.rpc(name, args),
    config,
    () => Deno.env.get("ROOM_PIN_TRANSFER_HMAC_SECRET"),
  );
  try {
    if (request.method === "GET") {
      return { recovery: await service.state(identity, roomId) };
    }
    return {
      confirmation: await service.confirm(
        identity,
        roomId,
        input,
        request.headers.get("idempotency-key"),
      ),
    };
  } catch (error) {
    const failure = pinRecoveryFailure(error);
    throw new EdgeError(
      failure.status,
      failure.code,
      failure.message,
      failure.headers,
    );
  }
}
