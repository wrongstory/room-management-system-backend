import {
  importApplyBytes,
  importPreviewBytes,
  RoomCatalogImportService,
  workbookDisposition,
  workbookMediaType,
} from "../../../src/modules/rooms/room-catalog-import.ts";
import { buildRoomCatalogImportTemplate } from "./room-import-template.ts";
import { readJsonBody } from "./account-api.ts";
import { requestHash } from "./post-approval-report-command.ts";
import {
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  jsonResponse,
  requireDeveloper,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "./runtime.ts";

export async function handleRoomCatalogImport(
  operation: "template" | "preview" | "apply",
  request: Request,
  clients: EdgeClients,
  actor: EdgeActor,
  headers: Record<string, string>,
): Promise<Response> {
  requirePasswordChanged(actor);
  requireDeveloper(actor);
  if (new URL(request.url).search) {
    throw new EdgeError(
      400,
      "INVALID_ROOM_IMPORT",
      "조회 조건은 허용되지 않습니다.",
    );
  }
  if (operation === "template") {
    return new Response(new Uint8Array(buildRoomCatalogImportTemplate()), {
      headers: {
        ...headers,
        "cache-control": "no-store",
        "content-type": workbookMediaType,
        "content-disposition": workbookDisposition,
        "access-control-expose-headers": "Content-Disposition, Server-Timing",
      },
    });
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
  const service = new RoomCatalogImportService(
    (name, args) => clients.admin.rpc(name, args),
    requestHash,
    (status, code, message) => new EdgeError(status, code, message),
  );
  const session = verifiedRequestSessionId(request);
  const body = await readJsonBody(
    request,
    operation === "preview" ? importPreviewBytes : importApplyBytes,
  );
  const result = operation === "preview"
    ? await service.preview(actor.profileId, session, body)
    : await service.apply(
      actor.profileId,
      session,
      body,
      request.headers.get("idempotency-key"),
    );
  return jsonResponse(result, 200, { ...headers, "cache-control": "no-store" });
}
