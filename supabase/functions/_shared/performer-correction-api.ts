import {
  type PerformerCorrectionAction,
  runPerformerCorrection,
} from "../../../src/modules/assignments/performer-corrections.ts";
import { readJsonBody } from "./account-api.ts";
import {
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";

export async function performerCorrection(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  action: PerformerCorrectionAction,
) {
  requirePasswordChanged(actor);
  if (
    action !== "history" &&
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
  ) {
    throw new EdgeError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "JSON 요청이 필요합니다.",
    );
  }
  return runPerformerCorrection(
    (name, args) => clients.admin.rpc(name, args),
    action,
    actor,
    verifiedRequestSessionId(request),
    new URL(request.url).searchParams,
    action === "history" ? undefined : await readJsonBody(request, 32768),
    request.headers.get("idempotency-key"),
    (status, code, message) => new EdgeError(status, code, message),
  );
}
