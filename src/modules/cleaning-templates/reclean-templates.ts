/** Shared by Fastify and Edge. The instructions apply to a single published version. */
const roomCodes: readonly string[] = [
  "standard",
  "premium",
  "oceanPremium",
  "oceanFamily",
];
const maxVersion = 2_147_483_647;
const receiptKey = /^[A-Za-z0-9._:-]{8,128}$/;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function fields(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key));
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min &&
    value <= max;
}
function validInstructions(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 &&
    value === value.trim() &&
    !value.includes("\0") && Array.from(value).every((char) => {
      const point = char.codePointAt(0) ?? 0;
      return point < 0xD800 || point > 0xDFFF;
    }) && Array.from(value).length <= 2000;
}
export function assignmentRecleanInstructions(
  kind: string,
  snapshot: Record<string, unknown>,
): { recleanInstructions?: string } {
  if (kind !== "reclean" || snapshot.recleanInstructions == null) return {};
  if (!validInstructions(snapshot.recleanInstructions)) {
    throw new Error("Invalid frozen reclean instructions");
  }
  return { recleanInstructions: snapshot.recleanInstructions };
}
function timestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) &&
    Number.isFinite(Date.parse(value));
}
function published(data: unknown) {
  if (
    !record(data) ||
    !fields(data, [
      "id",
      "version",
      "status",
      "instructions",
      "durationMinutes",
      "publishedAt",
      "createdAt",
    ]) ||
    typeof data.id !== "string" || !uuid.test(data.id) ||
    !integer(data.version, 1, maxVersion) || data.status !== "published" ||
    (data.instructions !== null && !validInstructions(data.instructions)) ||
    !integer(
      data.durationMinutes,
      1,
      data.instructions === null ? maxVersion : 10080,
    ) ||
    (data.publishedAt !== null && !timestamp(data.publishedAt)) ||
    !timestamp(data.createdAt)
  ) return null;
  return {
    id: data.id,
    version: data.version,
    status: "published" as const,
    instructions: data.instructions,
    durationMinutes: data.durationMinutes,
    publishedAt: data.publishedAt,
    createdAt: data.createdAt,
  };
}
function catalog(data: unknown) {
  if (
    !record(data) || !fields(data, ["cleaningKind", "roomTypes"]) ||
    data.cleaningKind !== "reclean" ||
    !Array.isArray(data.roomTypes) || data.roomTypes.length > roomCodes.length
  ) return null;
  const seen = new Set<string>();
  const roomTypes = [];
  for (const room of data.roomTypes as unknown[]) {
    if (
      !record(room) ||
      !fields(room, [
        "roomTypeCode",
        "roomTypeName",
        "cleaningKind",
        "configured",
        "expectedVersion",
        "currentPublished",
      ]) ||
      typeof room.roomTypeCode !== "string" ||
      !roomCodes.includes(room.roomTypeCode) || seen.has(room.roomTypeCode) ||
      typeof room.roomTypeName !== "string" || !room.roomTypeName.trim() ||
      room.cleaningKind !== "reclean"
    ) return null;
    const currentPublished = published(room.currentPublished);
    if (
      (room.currentPublished !== null && !currentPublished) ||
      room.configured !== Boolean(currentPublished) ||
      room.expectedVersion !== (currentPublished?.version ?? 0)
    ) return null;
    seen.add(room.roomTypeCode);
    roomTypes.push({
      roomTypeCode: room.roomTypeCode,
      roomTypeName: room.roomTypeName,
      cleaningKind: "reclean" as const,
      configured: room.configured,
      expectedVersion: room.expectedVersion,
      currentPublished,
    });
  }
  return { cleaningKind: "reclean" as const, roomTypes };
}

type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
type HttpError = (status: number, code: string, message: string) => Error;
type Hash = (value: unknown) => string | Promise<string>;

export function recleanTemplateError(error: HttpError, code = "") {
  switch (code) {
    case "INVALID_CLEANING_TEMPLATE":
      return error(
        400,
        code,
        "객실 타입, 재청소 기준과 소요 시간을 확인해 주세요.",
      );
    case "SESSION_REVOKED":
      return error(401, code, "세션이 만료되었습니다. 다시 로그인해 주세요.");
    case "ADMIN_REQUIRED":
    case "ACTIVE_ACCOUNT_REQUIRED":
    case "PASSWORD_CHANGE_REQUIRED":
      return error(
        403,
        code,
        "현재 계정으로 재청소 기준을 관리할 수 없습니다.",
      );
    case "ROOM_TYPE_NOT_FOUND":
      return error(404, code, "활성 객실 타입을 찾을 수 없습니다.");
    case "CLEANING_TEMPLATE_VERSION_EXHAUSTED":
      return error(
        409,
        code,
        "재청소 기준 버전 한도에 도달했습니다. 운영 담당자에게 문의해 주세요.",
      );
    case "CLEANING_TEMPLATE_VERSION_CONFLICT":
      return error(
        409,
        code,
        "재청소 기준이 변경되었습니다. 최신 버전을 확인해 주세요.",
      );
    case "IDEMPOTENCY_KEY_REUSED":
    case "IDEMPOTENCY_KEY_CONFLICT":
    case "IDEMPOTENCY_CONFLICT":
      return error(409, code, "다른 게시 요청에 사용한 요청 키입니다.");
    default:
      return error(
        500,
        "CLEANING_TEMPLATE_COMMAND_FAILED",
        "재청소 기준을 처리하지 못했습니다.",
      );
  }
}

export class RecleanTemplates {
  constructor(
    private readonly rpc: Rpc,
    private readonly hash: Hash,
    private readonly error: HttpError,
  ) {}

  async list(profileId: string, sessionId: string) {
    const { data, error } = await this.rpc("list_reclean_cleaning_templates", {
      p_actor_profile_id: profileId,
      p_session_id: sessionId,
    });
    if (error) throw recleanTemplateError(this.error, error.message);
    const templates = catalog(data);
    if (!templates) throw recleanTemplateError(this.error);
    return { templates };
  }

  async publish(
    profileId: string,
    sessionId: string,
    body: unknown,
    key: unknown,
  ) {
    if (
      !record(body) ||
      !fields(body, [
        "roomTypeCode",
        "expectedVersion",
        "instructions",
        "durationMinutes",
      ]) ||
      typeof body.roomTypeCode !== "string" ||
      !roomCodes.includes(body.roomTypeCode) ||
      !integer(body.expectedVersion, 0, maxVersion) ||
      !integer(body.durationMinutes, 1, 10080) ||
      typeof body.instructions !== "string" ||
      !validInstructions(body.instructions.trim())
    ) {
      throw recleanTemplateError(this.error, "INVALID_CLEANING_TEMPLATE");
    }
    if (typeof key !== "string" || !receiptKey.test(key)) {
      throw this.error(
        400,
        "VALIDATION_ERROR",
        "유효한 Idempotency-Key 헤더가 필요합니다.",
      );
    }
    const instructions = body.instructions.trim();
    const fingerprint = {
      command: "cleaning_template.publish_reclean",
      roomTypeCode: body.roomTypeCode,
      expectedVersion: body.expectedVersion,
      durationMinutes: body.durationMinutes,
      instructions,
    };
    const { data, error } = await this.rpc(
      "publish_reclean_cleaning_template",
      {
        p_actor_profile_id: profileId,
        p_session_id: sessionId,
        p_room_type_code: body.roomTypeCode,
        p_expected_version: body.expectedVersion,
        p_instructions: instructions,
        p_duration_minutes: body.durationMinutes,
        p_idempotency_key: key,
        p_request_hash: await this.hash(fingerprint),
      },
    );
    if (error) throw recleanTemplateError(this.error, error.message);
    const template = published(data);
    if (
      !template || template.publishedAt === null || template.version < 9 ||
      template.version <= body.expectedVersion ||
      template.instructions !== instructions ||
      template.durationMinutes !== body.durationMinutes
    ) throw recleanTemplateError(this.error);
    return { template };
  }
}
