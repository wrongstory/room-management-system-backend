import {
  recleanTemplateError,
  RecleanTemplates,
} from "../../../src/modules/cleaning-templates/reclean-templates.ts";
import { readJsonBody } from "./account-api.ts";
import { requestHash } from "./post-approval-report-command.ts";
import {
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  requireBusinessAdmin,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";

export async function recleanTemplates(
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
) {
  requirePasswordChanged(actor);
  requireBusinessAdmin(actor);
  const httpError = (status: number, code: string, message: string) =>
    new EdgeError(status, code, message);
  if (new URL(request.url).search) {
    throw recleanTemplateError(httpError, "INVALID_CLEANING_TEMPLATE");
  }
  const session = verifiedRequestSessionId(request);
  const service = new RecleanTemplates(
    (name, args) => clients.admin.rpc(name, args),
    requestHash,
    httpError,
  );
  if (request.method === "GET") {
    return await service.list(actor.profileId, session);
  }
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
  ) {
    throw new EdgeError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "JSON 요청이 필요합니다.",
    );
  }
  return await service.publish(
    actor.profileId,
    session,
    await readJsonBody(request),
    request.headers.get("idempotency-key"),
  );
}
