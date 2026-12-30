import {
  postApprovalOpenApiErrorCodes,
  postApprovalOpenApiFragment,
} from "./post-approval-openapi.js";
// #532 source candidate. Runtime publication follows the separately approved release.
const {
  roomReadyCorrectionErrorCodes,
  roomReadyCorrectionPaths,
  roomReadyCorrectionSchemas,
} = (() => {
  const uuid = { type: "string", format: "uuid" };
  const nullableUuid = { type: ["string", "null"], format: "uuid" };
  const version = { type: "integer", minimum: 1, maximum: 9007199254740991 };
  const timestamp = {
    type: "string",
    format: "date-time",
    description:
      "초·UTC offset을 포함한 실제 달력의 RFC 3339 시각. 소수 초는 최대 6자리.",
  };
  const uuidArray = {
    type: "array",
    maxItems: 100,
    uniqueItems: true,
    items: uuid,
  };
  const base = {
    targetStatus: { const: "READY" },
    reasonCode: { const: "ADMIN_ROOM_READY_CORRECTION" },
  };
  const proof = {
    impactFingerprint: {
      type: "string",
      pattern: "^[0-9a-f]{64}$",
      minLength: 64,
      maxLength: 64,
    },
    evaluatedAt: timestamp,
    expiresAt: timestamp,
  };
  const identity = {
    roomId: uuid,
    targetStatus: { const: "READY" },
    roomStateVersion: version,
  };
  function object(properties: Record<string, unknown>) {
    return {
      type: "object",
      additionalProperties: false,
      required: Object.keys(properties),
      properties,
    };
  }

  const roomReadyCorrectionErrorCodes = [
    "ROOM_READY_CORRECTION_INVALID_INPUT",
    "ROOM_READY_CONFIRMATION_REQUIRED",
    "ROOM_READY_EARNING_ACKNOWLEDGEMENT_REQUIRED",
    "ROOM_READY_CANDLE_CONFIRMATION_REQUIRED",
    "ROOM_READY_PREVIEW_STALE",
    "ROOM_READY_CORRECTION_BLOCKED",
    "ROOM_READY_CORRECTION_LIMIT_EXCEEDED",
    "ROOM_READY_CORRECTION_REQUIRED",
    "ROOM_READY_CORRECTION_RESPONSE_INVALID",
    "CLEANING_DUE_REPLAN_REQUIRED",
  ];
  const roomReadyCorrectionSchemas = {
    RoomReadyPreviewRequest: object(base),
    RoomReadyCorrectionRequest: object({
      ...base,
      expectedRoomVersion: version,
      ...proof,
      confirmed: { const: true },
      acknowledgeNoNewEarnings: {
        type: "boolean",
        description:
          "시작·현장 완료·미승인 제출을 취소하면 새 수당이 적립되지 않는다는 별도 확인. 기존 확정 수당은 유지. 먼저 검수 승인을 권고합니다.",
      },
      confirmPhysicalCandleRemoval: {
        type: "boolean",
        description:
          "현재 촛불이 남아 있으면 실제 회수 확인 true 필수. 물리적 회수를 자동 실행하지 않습니다.",
      },
    }),
    RoomReadyPreview: object({
      ...identity,
      canApply: { type: "boolean" },
      blockingReasons: {
        type: "array",
        uniqueItems: true,
        items: {
          type: "string",
          enum: [
            "ROOM_INACTIVE",
            "ROOM_TYPE_INACTIVE",
            "DATA_UNCONFIRMED",
            "OCCUPIED",
            "RESERVATION_CURRENT",
            "CHECKOUT_NOT_COMPLETED",
            "UNSUPPORTED_CLEANING_CHAIN",
            "PHOTO_UPLOAD_IN_PROGRESS",
            "ASSIGNMENT_CHANGE_PENDING",
            "LIMIT_EXCEEDED",
          ],
        },
      },
      requiresConfirmation: { const: true },
      requiresEarningAcknowledgement: { type: "boolean" },
      effects: object({
        cleaningTargets: {
          type: "array",
          maxItems: 100,
          items: object({
            cleaningTargetId: uuid,
            assignmentId: nullableUuid,
            attemptId: nullableUuid,
            attemptStatus: {
              type: ["string", "null"],
              enum: [
                null,
                "scheduled",
                "in_progress",
                "field_completed",
                "upload_pending",
                "submitted",
                "approved",
                "rejected",
                "interrupted",
                "superseded",
              ],
            },
            hasSubmission: { type: "boolean" },
            fieldCompleted: { type: "boolean" },
          }),
        },
        operationBlockIds: uuidArray,
        roomIssueIds: uuidArray,
        candleCount: { type: "integer", minimum: 0, maximum: 2147483647 },
        displayStatusOverride: {
          type: ["string", "null"],
          enum: [
            null,
            "BLOCKED",
            "OCCUPIED",
            "ARRIVAL_PENDING",
            "RESERVATION_PRESENT",
            "CLEANING_REQUIRED",
            "READY",
          ],
        },
      }),
      warnings: {
        type: "array",
        uniqueItems: true,
        items: {
          type: "string",
          enum: [
            "CANCEL_WITHOUT_NEW_EARNINGS",
            "APPROVE_BEFORE_CANCEL_TO_PRESERVE_EARNINGS",
            "PHYSICAL_CANDLE_REMOVAL_REQUIRED",
          ],
        },
      },
      ...proof,
    }),
    RoomReadyCorrectionResult: object({
      ...identity,
      recordedAt: timestamp,
      cancelledCleaningTargetIds: uuidArray,
      releasedOperationBlockIds: uuidArray,
      resolvedRoomIssueIds: uuidArray,
      candlesCleared: { type: "boolean" },
    }),
  };
  const noStore = {
    "Cache-Control": { schema: { type: "string", const: "no-store" } },
  };
  const error = {
    description:
      "안전한 error.code·message·requestId만 반환합니다. 상태 변경 시 미리보기부터 다시 확인하며 내부 DB 오류는 노출하지 않습니다.",
    headers: noStore,
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/ErrorEnvelope" },
      },
    },
  };
  function operation(preview: boolean) {
    const request = preview
      ? "RoomReadyPreviewRequest"
      : "RoomReadyCorrectionRequest";
    const response = preview ? "RoomReadyPreview" : "RoomReadyCorrectionResult";
    const responseKey = preview ? "preview" : "correction";
    return {
      tags: ["Rooms"],
      operationId: preview
        ? "previewRoomReadyCorrection"
        : "applyRoomReadyCorrection",
      summary: preview
        ? "객실 준비 완료 변경 영향 조회 (미배포 후보)"
        : "확인한 객실 상태를 실제 준비 완료로 변경 (미배포 후보)",
      description:
        (preview
          ? "읽기 전용 5분 미리보기입니다. 청소 취소·중단, 운영 차단·이슈 해제, 촛불 회수 영향과 별도 수당 확인을 팝업으로 안내하세요. 예약·실제 점유는 일괄 종료하지 않으며 차단되면 기존 예약 취소/체크아웃 화면으로 안내합니다. canApply=false이면 확정 금지."
          : "미리보기의 정확한 fingerprint/version/evaluatedAt/expiresAt을 다시 보내 명시 확인한 범위만 원자 변경합니다. 현장 완료·미승인 제출 취소는 새 수당 미적립 별도 동의가 필요하므로 먼저 검수 승인하도록 권고하세요. 과거 이력·사진·기존 확정 수당을 삭제하지 않으며 예약/실제 점유·PIN은 변경하지 않습니다. 같은 key/본문 재시도는 만료 검사보다 완료 receipt를 먼저 반환합니다. stale이면 최신 영향으로 다시 확인해야 합니다.") +
        " 비밀번호 변경을 완료한 활성 업무 관리자와 유효한 세션만 허용합니다. #532 source 계약이며 현재 운영 제공을 뜻하지 않습니다. 성공 후 객실·선택 날짜 projection·배정/진행·예약·bookability를 재조회하세요.",
      security: [{ bearerAuth: [] }],
      "x-required-roles": ["admin"],
      "x-release-status": "candidate",
      parameters: [
        { name: "roomId", in: "path", required: true, schema: uuid },
        ...(preview ? [] : [{
          name: "Idempotency-Key",
          in: "header",
          required: true,
          schema: {
            type: "string",
            minLength: 8,
            maxLength: 128,
            pattern: "^[A-Za-z0-9._:-]{8,128}$",
          },
        }]),
      ],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { $ref: `#/components/schemas/${request}` },
          },
        },
      },
      responses: {
        "200": {
          description: preview
            ? "변경 영향. 차단 상태도 200/canApply=false로 안내합니다."
            : "확인한 변경 결과 또는 같은 요청의 완료 receipt",
          headers: noStore,
          content: {
            "application/json": {
              schema: object({
                [responseKey]: { $ref: `#/components/schemas/${response}` },
              }),
            },
          },
        },
        "400": error,
        "401": error,
        "403": error,
        "404": error,
        "409": error,
        "500": error,
        "503": error,
      },
    };
  }
  const roomReadyCorrectionPaths = {
    "/v1/rooms/{roomId}/ready-correction/preview": { post: operation(true) },
    "/v1/rooms/{roomId}/ready-correction": { post: operation(false) },
  };
  return {
    roomReadyCorrectionErrorCodes,
    roomReadyCorrectionPaths,
    roomReadyCorrectionSchemas,
  };
})();

// #331: display-only remittance contracts, never actual payout commands.
const integer = { type: "integer", minimum: 0, maximum: 9007199254740991 };
const signed = { ...integer, minimum: -9007199254740991 };
const uuid = { type: "string", format: "uuid" };
const batchUuid =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}";
const date = {
  type: "string",
  format: "date",
  minLength: 10,
  maxLength: 10,
  pattern: "^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$",
};
const timestamp = { type: ["string", "null"], format: "date-time" };
const fingerprint = {
  type: "string",
  pattern: "^[0-9a-f]{64}$",
  minLength: 64,
  maxLength: 64,
};
const basisRef = { $ref: "#/components/schemas/PayrollRemittanceBasis" };
const error = {
  description:
    "error.code로 분기하며 원문 DB 오류·민감 정보를 반환하지 않습니다.",
  headers: { "Cache-Control": { schema: { const: "no-store" } } },
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorEnvelope" },
    },
  },
};
const idem = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  schema: {
    type: "string",
    minLength: 8,
    maxLength: 128,
    pattern: "^[A-Za-z0-9._:-]{8,128}$",
  },
  description:
    "응답 유실 시 같은 본문·key로 재시도합니다. 다른 본문은 새 key를 사용합니다.",
};
const identity = { maidProfileId: uuid, weekStart: date };
const command = {
  ...identity,
  expectedVersion: integer,
  expectedBasisFingerprint: fingerprint,
};
const readParameters = [
  { name: "maidProfileId", in: "query", required: true, schema: uuid },
  {
    name: "weekStart",
    in: "query",
    required: true,
    schema: date,
    description:
      "실제 달력의 KST 월요일. 현재·과거 조회 가능, 미래 주차는 409입니다.",
  },
];
function responses(ref: string) {
  return {
    "200": {
      description:
        "표시 전용 결과입니다. 은행 이체나 실제 지급 원장 변경을 뜻하지 않습니다.",
      headers: { "Cache-Control": { schema: { const: "no-store" } } },
      content: {
        "application/json": { schema: { $ref: `#/components/schemas/${ref}` } },
      },
    },
    "400": error,
    "401": error,
    "403": error,
    "404": error,
    "409": error,
    "500": error,
    "503": error,
  };
}
const common = { tags: ["Payroll"], security: [{ bearerAuth: [] }] };
const payrollRemittancePaths = {
  "/v1/payroll/remittance-markers": {
    get: {
      ...common,
      operationId: "listPayrollRemittanceMarkers",
      summary: "주차별 송금 표시 일괄 조회 (최대 10명)",
      "x-required-roles": ["admin", "maid"],
      description:
        "관리자는 최대 10명, 메이드는 본인만 조회합니다. maidProfileIds는 쉼표로 구분한 UUID이며 중복(대소문자 포함)·빈 값·반복 query는 거부합니다. 입력 순서를 유지하고 내부 조회 동시성은 3입니다. 각 항목은 기존 세션·권한 검사와 basisFingerprint/version/needsReconfirmation을 유지합니다. 항목 간 동일 DB snapshot은 보장하지 않으며 DB RPC 개수는 인원수와 같습니다. 한 항목이라도 실패하면 전체 오류이며 미조회 항목을 marked=false로 추측하지 마세요. 기존 단건 GET은 유지합니다. 조회는 지급·표시를 변경하지 않고 128KiB/no-store를 적용합니다.",
      parameters: [
        {
          name: "maidProfileIds",
          in: "query",
          required: true,
          style: "form",
          explode: false,
          schema: {
            type: "string",
            minLength: 36,
            maxLength: 369,
            pattern: `^${batchUuid}(,${batchUuid}){0,9}$`,
          },
        },
        readParameters[1],
      ],
      responses: responses("PayrollRemittanceBatch"),
    },
  },
  "/v1/payroll/remittance-marker": {
    get: {
      ...common,
      operationId: "getPayrollRemittanceMarker",
      summary: "주차별 송금 표시 조회",
      "x-required-roles": ["admin", "maid"],
      description:
        "관리자 또는 본인 메이드 조회. cycle.status/PAID와 독립된 표시이며, 기존 PAID에서 표시를 추측하지 않습니다. canSet/canClear/canReconfirm은 advisory이고 메이드는 모두 false입니다. basis 중 lockedAmount metadata를 제외한 7개 금액 근거의 변화는 on을 유지하며 needsReconfirmation으로 표시합니다. 지급 시작·book/cycle version 변화 자체는 재확인 사유가 아닙니다. 읽기는 원장·표시·receipt를 만들지 않습니다. 별칭·HEAD·중복 query는 거부하고 JSON 128KiB 상한을 적용합니다.",
      parameters: readParameters,
      responses: responses("PayrollRemittanceMarker"),
    },
    put: {
      ...common,
      operationId: "setPayrollRemittanceMarker",
      summary: "송금 표시 on/off 저장",
      "x-required-roles": ["admin"],
      parameters: [idem],
      description:
        "관리자 전용. 새로운 on은 종료된 KST 주차·양수 (lockedAmount ?? payableAmount)에서만 허용합니다. off는 오표시 정정이며 실제 PAID/지급 잠금/원장/재지급 가능 상태는 변경하지 않습니다. 참조번호·확인창을 요구하지 않고 이체/provider를 호출하지 않습니다. 조회한 표시 expectedVersion과 expectedBasisFingerprint를 재검증하며 충돌 409 후 GET을 재조회합니다. 같은 값은 새 revision 없이 no-op receipt입니다. 같은 key 재시도는 당시 응답만 반환하므로 성공/replay 뒤 GET을 갱신합니다. 금액 변동 경고는 이 endpoint의 동일 on 요청으로 지우지 않고 별도 reconfirm을 사용합니다.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/PayrollRemittanceSetInput" },
          },
        },
      },
      responses: responses("PayrollRemittanceMarker"),
    },
  },
  "/v1/payroll/remittance-marker/reconfirm": {
    post: {
      ...common,
      operationId: "reconfirmPayrollRemittanceMarker",
      summary: "on 유지 상태에서 금액 근거 재확인",
      "x-required-roles": ["admin"],
      parameters: [idem],
      description:
        "표시가 on이고 금액 근거가 달라졌을 때 관리자만 현재 basis를 확인한 새 불변 revision을 저장합니다. on 및 lastChangedBy/At은 유지하고 confirmedBy/At과 확인 근거·표시 version만 갱신합니다. 추가 이체/PAID 기록이 아니며 지금 0원이어도 기존 표시 재확인은 가능합니다. off는 PAYROLL_REMITTANCE_MARKER_NOT_SET, 변화 없음은 PAYROLL_REMITTANCE_RECONFIRM_NOT_REQUIRED 409입니다. 표시 CAS·basis fingerprint·멱등성·최신 역할/세션을 재검증합니다.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              $ref: "#/components/schemas/PayrollRemittanceReconfirmInput",
            },
          },
        },
      },
      responses: responses("PayrollRemittanceMarker"),
    },
  },
  "/v1/payroll/remittance-marker/history": {
    get: {
      ...common,
      operationId: "listPayrollRemittanceMarkerHistory",
      summary: "송금 표시 불변 이력 조회",
      "x-required-roles": ["admin", "maid"],
      description:
        "관리자 또는 본인 메이드만 marked/cleared/reconfirmed 이력을 version ASC keyset으로 조회합니다. HMAC cursor는 actor·role·live session·maid·주차에 묶이고 기존 payroll cursor와 호환되지 않습니다. 기본20/최대100, 128KiB/no-store이며 전체 페이지에 걸친 영구 snapshot은 보장하지 않습니다. raw session/token/은행 참조번호는 반환하지 않습니다.",
      parameters: [...readParameters, {
        name: "limit",
        in: "query",
        required: false,
        schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      }, {
        name: "cursor",
        in: "query",
        required: false,
        schema: { type: "string", minLength: 1, maxLength: 1024 },
      }],
      responses: responses("PayrollRemittanceHistory"),
    },
  },
};
const basisFields = {
  accrualAmount: integer,
  totalAmount: integer,
  adjustmentAmount: signed,
  carryInAmount: { ...signed, maximum: 0 },
  carryOutAmount: { ...signed, maximum: 0 },
  payableAmount: signed,
  lateEarningAmount: integer,
  lockedAmount: { ...integer, minimum: 1, type: ["integer", "null"] },
};
const markerFields = {
  ...identity,
  marked: { type: "boolean" },
  version: integer,
  lastChangedBy: { ...uuid, type: ["string", "null"] },
  lastChangedAt: timestamp,
  confirmedBy: { ...uuid, type: ["string", "null"] },
  confirmedAt: timestamp,
  needsReconfirmation: { type: "boolean" },
  basis: basisRef,
  confirmedBasis: { anyOf: [basisRef, { type: "null" }] },
  basisFingerprint: fingerprint,
  canSet: { type: "boolean" },
  canClear: { type: "boolean" },
  canReconfirm: { type: "boolean" },
  setBlockedReason: {
    type: ["string", "null"],
    enum: [
      null,
      "ADMIN_REQUIRED",
      "PAYROLL_WEEK_NOT_CLOSED",
      "NO_PAYROLL_AMOUNT",
    ],
  },
};
const eventFields = {
  revisionId: uuid,
  version: { ...integer, minimum: 1 },
  eventType: { type: "string", enum: ["marked", "cleared", "reconfirmed"] },
  marked: { type: "boolean" },
  actorProfileId: uuid,
  occurredAt: { type: "string", format: "date-time" },
  basis: basisRef,
};
function exact<T extends Record<string, unknown>>(properties: T) {
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  };
}
const payrollRemittanceSchemas = {
  PayrollRemittanceBatch: exact({
    weekStart: date,
    markers: {
      type: "array",
      minItems: 1,
      maxItems: 10,
      items: { $ref: "#/components/schemas/PayrollRemittanceMarker" },
    },
  }),
  PayrollRemittanceBasis: exact(basisFields),
  PayrollRemittanceMarker: exact(markerFields),
  PayrollRemittanceSetInput: exact({ ...command, marked: { type: "boolean" } }),
  PayrollRemittanceReconfirmInput: exact(command),
  PayrollRemittanceHistoryEvent: exact(eventFields),
  PayrollRemittanceHistory: exact({
    ...identity,
    entries: {
      type: "array",
      maxItems: 100,
      items: { $ref: "#/components/schemas/PayrollRemittanceHistoryEvent" },
    },
    nextCursor: { type: ["string", "null"], minLength: 1, maxLength: 1024 },
  }),
};

const swaggerUiVersion = "5.32.11";
const swaggerCss =
  `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${swaggerUiVersion}/swagger-ui.css`;
const swaggerBundle =
  `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${swaggerUiVersion}/swagger-ui-bundle.js`;
const swaggerCssIntegrity =
  "sha384-9Q2fpS+xeS4ffJy6CagnwoUl+4ldAYhOs9pgZuEKxypVModhmZFzeMlvVsAjf7uT";
const swaggerBundleIntegrity =
  "sha384-vfl/klfTFrIz5urj0HnhcXLAbzPdRHezizfy+XgFB6GqcKkhlk0lS3bIbyB39NLA";

const errorResponse = {
  description:
    "안정적인 `error.code`로 분기합니다. 화면 문구는 `message`를 그대로 계약으로 고정하지 말고 프론트에서 code 기준으로 관리합니다.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorEnvelope" },
    },
  },
};

const roomChangeConflictResponse = {
  description:
    "객실 변경 충돌입니다. error.code로 분기하고 error.conflict의 허용된 리소스와 최신 version만 다시 조회합니다.",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/RoomChangeConflictEnvelope" },
    },
  },
};

const idempotencyHeader = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  schema: {
    type: "string",
    minLength: 8,
    maxLength: 128,
    pattern: "^[A-Za-z0-9._:-]{8,128}$",
  },
  description:
    "사용자 동작 한 번마다 생성합니다. 네트워크 오류로 **같은 요청 본문을 재시도할 때만 같은 값**을 재사용하고, 다른 본문에는 새 값을 사용합니다. `crypto.randomUUID()`를 권장합니다.",
};

const manualTransitionIdempotencyHeader = {
  ...idempotencyHeader,
  schema: {
    ...idempotencyHeader.schema,
    not: { pattern: "^reservation-scheduler-" },
  },
  description:
    `${idempotencyHeader.description} \`reservation-scheduler-\` 접두사는 scheduler 전용 namespace이므로 수동 실행에서는 \`RESERVED_IDEMPOTENCY_KEY\`로 거부됩니다.`,
};

const noStoreHeader = {
  description: "인증·개인정보 응답은 브라우저나 중간 캐시에 저장하지 않습니다.",
  schema: { const: "no-store" },
};

const payrollWorkAmount = {
  type: "integer",
  minimum: 0,
  maximum: 9007199254740991,
};
const payrollWorkSignedAmount = {
  type: "integer",
  minimum: -9007199254740991,
  maximum: 9007199254740991,
};
const payrollWorkCommon = {
  entryId: { type: "string", format: "uuid" },
  entryDate: { type: "string", format: "date" },
  cleaningTargetId: { type: "string", format: "uuid" },
  assignmentId: { type: "string", format: "uuid" },
  attemptId: { type: "string", format: "uuid" },
  submissionId: { type: ["string", "null"], format: "uuid" },
  inspectionDecisionId: { type: ["string", "null"], format: "uuid" },
  roomNumber: { type: ["string", "null"] },
  roomTypeCode: { type: ["string", "null"] },
  roomTypeName: { type: ["string", "null"] },
  cleaningKind: {
    type: "string",
    enum: ["checkout", "stayover", "additional", "reclean"],
  },
  sourceKind: {
    type: "string",
    enum: [
      "scheduled_checkout",
      "manual_checkout",
      "stayover_request",
      "manual_room_request",
      "inspection_reclean",
      "post_approval_complaint_reclean",
    ],
  },
  fieldCompletedAt: { type: ["string", "null"], format: "date-time" },
  feeSnapshot: payrollWorkAmount,
  attemptStatus: {
    type: "string",
    enum: [
      "scheduled",
      "in_progress",
      "field_completed",
      "upload_pending",
      "submitted",
      "approved",
      "rejected",
      "interrupted",
      "superseded",
    ],
  },
  submissionStatus: {
    type: ["string", "null"],
    enum: ["submitted", "superseded", "approved", "rejected", null],
  },
  inspectionDecision: {
    type: ["string", "null"],
    enum: ["approved", "rejected", null],
  },
};
const payrollWorkCommonRequired = [
  "entryId",
  "entryDate",
  "cleaningTargetId",
  "assignmentId",
  "attemptId",
  "submissionId",
  "inspectionDecisionId",
  "roomNumber",
  "roomTypeCode",
  "roomTypeName",
  "cleaningKind",
  "sourceKind",
  "fieldCompletedAt",
  "feeSnapshot",
  "attemptStatus",
  "submissionStatus",
  "inspectionDecision",
];

// #326: common read-only metadata. Legacy completed commit receipts are not
// hydrated with current target/catalog state; unknown added fields stay null.
const recleanAssignmentBlockReason = {
  type: ["string", "null"],
  enum: [
    "RECLEAN_ORIGINAL_MAID_UNAVAILABLE",
    "RECLEAN_WINDOW_NOT_AVAILABLE",
    "CLEANING_TEMPLATE_NOT_CONFIGURED",
    null,
  ],
  description: "반려는 확정됐으며 관리자가 확인할 미배정 재청소입니다.",
} as const;

const assignmentTargetReadProperties = {
  recleanAssignmentBlockReason,
  cleaningKind: { type: ["string", "null"] },
  sourceKind: {
    type: ["string", "null"],
    description: "실제 target.source입니다. cleaningKind로 추측하지 않습니다.",
  },
  roomTypeSnapshot: {
    anyOf: [
      { $ref: "#/components/schemas/AssignmentRoomTypeSnapshot" },
      { type: "null" },
    ],
    description:
      "생성 당시 타입·구역 정본입니다. 현재 catalog로 누락을 채우지 않습니다. 과거 receipt에 metadata가 없으면 null입니다.",
  },
  roomTypeCode: { type: ["string", "null"] },
  roomTypeName: { type: ["string", "null"] },
  elevatorZone: { type: ["string", "null"] },
  feeSnapshot: {
    type: ["integer", "null"],
    minimum: 0,
    description:
      "불변 target 요금입니다. 0원은 0원이며 과거 receipt의 미확인은 null입니다.",
  },
  originalServiceDate: { type: ["string", "null"], format: "date" },
  effectiveServiceDate: {
    type: ["string", "null"],
    format: "date",
    description:
      "impact/preview는 target 유효일, 카드는 조회한 assignment의 고정 서비스일입니다. 최상위 계획일과 구분합니다.",
  },
  rolloverCount: {
    type: ["integer", "null"],
    minimum: 0,
    description:
      "carryover_count 상한과 조회 revision까지의 실제 ROLLED_OVER evidence를 함께 적용합니다. 단순 지연/날짜 변경은 0, 과거 receipt 미확인은 null입니다.",
  },
  rolloverReason: {
    type: ["string", "null"],
    enum: ["ROLLED_OVER_UNASSIGNED", "ROLLED_OVER_NOT_STARTED", null],
  },
  canCancel: {
    type: "boolean",
    description:
      "관리자의 수동 target 취소 안내입니다. 담당 해제 권한이 아니며 최신 command의 session/상태/CAS/멱등성 검사를 대체하지 않습니다. PIN 공개·기한·stale 일정으로 제한하지 않습니다. 완료 receipt replay의 안내는 당시 snapshot입니다.",
  },
  cancelReasonCode: {
    type: ["string", "null"],
    enum: [
      "NOT_MANUAL_CLEANING_REQUEST",
      "CLEANING_REQUEST_CANCEL_CONFLICT",
      "ASSIGNMENT_NOT_CURRENT",
      "ADMIN_REQUIRED",
      "CAPABILITY_UNAVAILABLE",
      null,
    ],
    description:
      "canCancel=true이면 null입니다. ADMIN_REQUIRED/ASSIGNMENT_NOT_CURRENT/CAPABILITY_UNAVAILABLE는 조회 UI의 적용불가 코드이며 POST의 HTTP error code를 약속하지 않습니다.",
  },
} as const;

function assignmentTargetReadRequired(existing: string[]): string[] {
  return [
    ...new Set([
      ...existing,
      ...Object.keys(assignmentTargetReadProperties).filter((key) =>
        key !== "recleanAssignmentBlockReason"
      ),
    ]),
  ];
}

const checkoutIncidentTimestampSchema = {
  type: "string",
  format: "date-time",
  pattern:
    "^\\d{4}-\\d{2}-\\d{2}T(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)$",
} as const;

const photoRetentionRequired = [
  "retentionPolicy",
  "retentionStartsAt",
  "expiresAt",
  "purgedAt",
  "mediaAvailability",
] as const;
const photoRetentionProperties = {
  retentionPolicy: {
    type: "string",
    enum: [
      "cleaning_submission",
      "room_issue",
      "complaint",
      "interruption",
      "sync_conflict",
      "mixed",
      "orphan",
      "legacy_upload",
    ],
    description:
      "서버가 domain binding과 immutable 종료 사건으로 계산한 보존 정책입니다.",
  },
  retentionStartsAt: {
    anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    description:
      "보존 기산점입니다. 검수 대기 중인 청소 제출 사진은 null입니다.",
  },
  expiresAt: {
    anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    description:
      "원본 media 만료 시각입니다. null은 아직 최종 검사 결정을 기다리는 보존 상태입니다.",
  },
  purgedAt: {
    anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
  },
  mediaAvailability: {
    type: "string",
    enum: ["available", "purged", "unavailable"],
    description:
      "메타데이터는 영구 보존되며 원본 media의 현재 가용성만 별도로 나타냅니다.",
  },
} as const;

const pinRecoveryErrorResponse = {
  ...errorResponse,
  headers: { "Cache-Control": noStoreHeader },
};

const complaintErrorResponse = {
  ...errorResponse,
  headers: { "Cache-Control": noStoreHeader },
};

const assignmentPreviewErrorResponse = {
  ...errorResponse,
  headers: { "Cache-Control": noStoreHeader },
};

const accountManagerRoles = ["developer", "admin"] as const;
const photoPathId = (name: string) => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
});
const includePhotoSlotsParameter = {
  name: "includePhotoSlots",
  in: "query",
  required: false,
  schema: { type: "boolean", enum: [true] },
  description:
    "선택적 true만 허용. accepted 후 같은 actor/session으로 조회한 photoSlots를 반환합니다. 조회 실패·배정 변경이면 null이며 accepted를 취소하지 않습니다. null/미지원은 GET photo-slots로 복구하고 새 key로 업로드하지 않습니다. snapshot은 별도 조회 시점이며 다음 CAS 성공 보장이 아닙니다.",
};
function photoOperation(
  operationId: string,
  summary: string,
  schema: string,
  roles: readonly string[] = ["maid"],
) {
  return {
    tags: ["Photos"],
    operationId,
    summary,
    security: [{ bearerAuth: [] }],
    "x-required-roles": roles,
    responses: {
      "200": {
        description:
          "최신 DB 권한과 상태를 검증한 안전한 결과. Drive ID·locator·OAuth·원문 hash는 반환하지 않습니다.",
        headers: {
          "Cache-Control": noStoreHeader,
          "Server-Timing": {
            schema: { type: "string" },
            description:
              "인증된 성공 응답의 요청별 고정 단계 duration(ms). photo_total은 인증 후 서비스 범위이며 전체 사용자 대기시간이 아닙니다. 사용자/파일/Drive ID·URL·비밀정보는 포함하지 않습니다.",
          },
        },
        content: {
          "application/json": {
            schema: { $ref: `#/components/schemas/${schema}` },
          },
        },
      },
      "400": errorResponse,
      "401": errorResponse,
      "403": errorResponse,
      "404": errorResponse,
      "409": {
        ...errorResponse,
        description:
          "상태·version 충돌. provider 삭제 permit 이후 보호 링크 경합은 PHOTO_RETENTION_DELETE_PREPARED로 반환합니다.",
      },
      "413": errorResponse,
      "415": errorResponse,
      "429": errorResponse,
      "500": errorResponse,
      "503": errorResponse,
    },
  };
}

function submissionOperation(
  operationId: string,
  summary: string,
  role: "maid" | "admin",
  responseSchema: string,
  status = "200",
) {
  return {
    tags: [role === "maid" ? "Attempts" : "Inspections"],
    operationId,
    summary,
    description: role === "maid"
      ? "메이드는 본인의 현재 통보 배정에 연결된 수행 회차만 조회·제출할 수 있습니다. 요청마다 최신 계정·세션·소유권·current revision을 다시 검증합니다."
      : "활성 업무 관리자만 current 제출본을 조회·판정할 수 있습니다. 오래된 제출본과 중복 판정은 version 및 멱등성 계약으로 차단합니다.",
    security: [{ bearerAuth: [] }],
    "x-required-roles": [role],
    responses: {
      [status]: {
        description: "검증된 current version의 안전한 projection",
        headers: { "Cache-Control": noStoreHeader },
        content: {
          "application/json": {
            schema: { $ref: `#/components/schemas/${responseSchema}` },
          },
        },
      },
      "400": errorResponse,
      "401": errorResponse,
      "403": errorResponse,
      "404": errorResponse,
      "409": {
        ...errorResponse,
        description:
          "제출·검수 상태 충돌. provider 삭제 permit 이후 증빙 binding 경합은 PHOTO_RETENTION_DELETE_PREPARED로 반환합니다.",
      },
      "500": errorResponse,
    },
  };
}

function complaintMutationResponses() {
  return {
    "200": {
      description:
        "원자적으로 갱신된 current projection 또는 동일 command receipt replay",
      headers: { "Cache-Control": noStoreHeader },
      content: {
        "application/json": {
          schema: { $ref: "#/components/schemas/ComplaintEnvelope" },
        },
      },
    },
    "400": complaintErrorResponse,
    "401": complaintErrorResponse,
    "403": complaintErrorResponse,
    "404": complaintErrorResponse,
    "409": complaintErrorResponse,
    "500": complaintErrorResponse,
  };
}

function attemptMutationOperation(
  operationId: string,
  summary: string,
  description: string,
) {
  return {
    tags: ["Attempts"],
    operationId,
    summary,
    description,
    security: [{ bearerAuth: [] }],
    "x-required-roles": ["maid"],
    parameters: [
      idempotencyHeader,
      {
        name: "attemptId",
        in: "path",
        required: true,
        schema: { type: "string", format: "uuid" },
        description: "본인의 현재 통보 배정에 연결된 수행 회차 ID",
      },
    ],
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: { $ref: "#/components/schemas/AttemptExecutionRequest" },
        },
      },
    },
    responses: {
      "200": {
        description:
          "원자적으로 저장된 수행 결과 또는 동일 요청의 성공 receipt replay",
        content: {
          "application/json": {
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["attempt"],
              properties: {
                attempt: { $ref: "#/components/schemas/AttemptExecution" },
              },
            },
          },
        },
      },
      "400": errorResponse,
      "401": errorResponse,
      "403": errorResponse,
      "404": errorResponse,
      "409": errorResponse,
      "500": errorResponse,
    },
  };
}

function lifecycleOperation(
  operationId: string,
  summary: string,
  description: string,
  role: "admin" | "maid",
  responseSchema: string,
) {
  return {
    tags: ["Attempts"],
    operationId,
    summary,
    description,
    security: [{ bearerAuth: [] }],
    "x-required-roles": [role],
    responses: {
      "200": {
        description:
          "현재 scope의 안전한 수명주기 결과. credential·PIN·원문 snapshot은 반환하지 않습니다.",
        headers: { "Cache-Control": noStoreHeader },
        content: {
          "application/json": {
            schema: { $ref: `#/components/schemas/${responseSchema}` },
          },
        },
      },
      "400": errorResponse,
      "401": errorResponse,
      "403": errorResponse,
      "409": errorResponse,
      "500": errorResponse,
    },
  };
}
const attemptPathParameter = {
  name: "attemptId",
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
  description: "서버 발급 수행 회차 ID이며 인증 credential이 아닙니다.",
};
const lifecycleCasProperties = {
  expectedExecutionVersion: {
    type: "integer",
    minimum: 1,
    maximum: Number.MAX_SAFE_INTEGER,
  },
  expectedAssignmentId: { type: "string", format: "uuid" },
  expectedAssignmentRevision: {
    type: "integer",
    minimum: 1,
    maximum: Number.MAX_SAFE_INTEGER,
  },
  expectedProfileVersion: {
    type: "integer",
    minimum: 1,
    maximum: Number.MAX_SAFE_INTEGER,
  },
};
function lifecycleRequestVariant(
  action: string,
  reasonCode: string[],
  payload: unknown,
) {
  return {
    type: "object",
    additionalProperties: false,
    required: [
      ...Object.keys(lifecycleCasProperties),
      "action",
      "payload",
      "reasonCode",
    ],
    properties: {
      ...lifecycleCasProperties,
      action: { const: action },
      reasonCode: { type: "string", enum: reasonCode },
      payload,
    },
  };
}

const reservationRequired = [
  "id",
  "roomId",
  "reservationType",
  "checkInAt",
  "checkOutAt",
  "guestCount",
  "status",
  "preparationObligationId",
  "checkoutObligationId",
  "version",
  "actualCheckInAt",
  "actualCheckoutAt",
  "cancelledAt",
  "createdAt",
  "updatedAt",
] as const;

const reservationProperties = {
  id: { type: "string", format: "uuid" },
  roomId: { type: "string", format: "uuid" },
  reservationType: { $ref: "#/components/schemas/ReservationType" },
  checkInAt: { type: "string", format: "date-time" },
  checkOutAt: {
    type: ["string", "null"],
    format: "date-time",
    description:
      "standard/day_use에서는 필수 시각, 종료 미정 long_stay에서는 null",
  },
  guestCount: { type: "integer", minimum: 1 },
  status: { $ref: "#/components/schemas/ReservationStatus" },
  preparationObligationId: { type: "string", format: "uuid" },
  checkoutObligationId: {
    type: ["string", "null"],
    format: "uuid",
    description: "종료 미정 long_stay에서는 checkout graph가 아직 없어 null",
  },
  version: {
    type: "integer",
    minimum: 1,
    description: "변경·취소·수동 체크아웃의 expectedVersion CAS 값",
  },
  roomStateVersion: {
    type: "integer",
    minimum: 1,
    description: "객실 상태도 함께 변경된 명령에서만 반환",
  },
  actualCheckInAt: { type: ["string", "null"], format: "date-time" },
  actualCheckoutAt: { type: ["string", "null"], format: "date-time" },
  cancelledAt: { type: ["string", "null"], format: "date-time" },
  createdAt: { type: "string", format: "date-time" },
  updatedAt: { type: "string", format: "date-time" },
} as const;

const roomImportRole = {
  tags: ["Developer"],
  security: [{ bearerAuth: [] }],
  "x-required-roles": ["developer"],
};
const roomImportCell = {
  type: ["string", "number", "boolean", "null"],
  description:
    "Excel 셀 값. 빈 셀이나 잘못된 유형은 행 오류로 표시합니다. 호실 번호는 앞자리 0을 보존하는 숫자 1~4자리 문자열이어야 합니다.",
};
const roomImportRowNumber = { type: "integer", minimum: 2, maximum: 1000000 };
const roomImportCount = { type: "integer", minimum: 0, maximum: 1000 };
const roomImportFingerprint = { type: "string", pattern: "^[a-f0-9]{64}$" };
function roomImportRows(keys: string[]) {
  return {
    type: "array",
    maxItems: 500,
    items: {
      type: "object",
      additionalProperties: false,
      required: ["rowNumber"],
      properties: {
        rowNumber: roomImportRowNumber,
        ...Object.fromEntries(keys.map((key) => [key, roomImportCell])),
      },
    },
  };
}
const roomImportSchemas = {
  DeveloperRoomCatalogWorkbook: {
    type: "object",
    additionalProperties: false,
    required: ["roomTypes", "rooms"],
    description:
      "객실 타입·객실 시트의 원래 행 번호와 셀만 전달합니다. 두 시트 중 하나에 최소 한 행이 필요합니다. JSON 본문 최대 256 KiB.",
    properties: {
      roomTypes: roomImportRows([
        "code",
        "name",
        "baseOccupancy",
        "maxOccupancy",
        "defaultDurationMinutes",
        "baseCleaningFee",
      ]),
      rooms: roomImportRows(["roomNumber", "roomTypeCode"]),
    },
    anyOf: [{ properties: { roomTypes: { minItems: 1 } } }, {
      properties: { rooms: { minItems: 1 } },
    }],
  },
  DeveloperRoomCatalogImportPreview: {
    type: "object",
    additionalProperties: false,
    required: ["impactFingerprint", "expiresAt", "canApply", "rows", "counts"],
    properties: {
      impactFingerprint: { anyOf: [roomImportFingerprint, { type: "null" }] },
      expiresAt: { type: ["string", "null"], format: "date-time" },
      canApply: { type: "boolean" },
      rows: {
        type: "array",
        maxItems: 1000,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["sheet", "rowNumber", "status", "reasonCode"],
          properties: {
            sheet: { enum: ["roomTypes", "rooms"] },
            rowNumber: roomImportRowNumber,
            status: { enum: ["new", "unchanged", "error"] },
            reasonCode: {
              enum: [
                null,
                "INVALID_ROW",
                "DUPLICATE_ROW",
                "DUPLICATE_TYPE_CODE",
                "DUPLICATE_ROOM_NUMBER",
                "TYPE_INACTIVE",
                "TYPE_MISMATCH",
                "TYPE_NOT_FOUND",
                "TYPE_INVALID",
                "ROOM_INACTIVE",
                "ROOM_TYPE_MISMATCH",
              ],
            },
          },
        },
      },
      counts: {
        type: "object",
        additionalProperties: false,
        required: ["newTypes", "newRooms", "unchanged", "errors"],
        properties: {
          newTypes: roomImportCount,
          newRooms: roomImportCount,
          unchanged: roomImportCount,
          errors: roomImportCount,
        },
      },
    },
  },
  DeveloperRoomCatalogImportResult: {
    type: "object",
    additionalProperties: false,
    required: ["createdTypes", "createdRooms", "skippedRows"],
    properties: {
      createdTypes: roomImportCount,
      createdRooms: roomImportCount,
      skippedRows: roomImportCount,
    },
  },
};
const roomImportErrors = {
  "400": errorResponse,
  "401": errorResponse,
  "403": errorResponse,
  "409": errorResponse,
  "413": errorResponse,
  "415": errorResponse,
  "500": errorResponse,
  "503": errorResponse,
};

const performerUuid = { type: "string", format: "uuid" };
const performerNullableUuid = { type: ["string", "null"], format: "uuid" };
const performerWeek = { type: "string", format: "date" };
const performerDelta = { type: "integer" };
const performerTime = { type: "string", format: "date-time" };
function performerResult<T extends Record<string, unknown>>(fields: T) {
  const properties = {
    targetId: performerUuid,
    assignmentId: performerUuid,
    submissionId: performerNullableUuid,
    previousMaidProfileId: performerUuid,
    maidProfileId: performerUuid,
    previousDelta: performerDelta,
    newDelta: performerDelta,
    sourceWeekStart: performerWeek,
    settlementWeekStart: performerWeek,
    stage: {
      type: "string",
      enum: [
        "unstarted",
        "in_progress",
        "field_completed",
        "submitted",
        "rejected",
        "approved",
        "paid",
      ],
    },
    ...fields,
  };
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  };
}

export const openApiDocument = {
  openapi: "3.1.1",
  info: {
    title: "CASTLE THE ART Room Management API",
    version: "0.6.0",
    description: [
      "Supabase Edge API의 인증·계정·객실·주간 가능일·예약 계약입니다. 이 문서는 프론트 코드 생성의 정본이며 실제 자격증명과 운영 환경값은 포함하지 않습니다.",
      "",
      "## 프론트 연동 순서",
      "1. `POST /v1/auth/login`으로 세션 토큰과 `user.mustChangePassword`를 받습니다.",
      "2. 보호 API에는 `Authorization: Bearer {accessToken}`을 보냅니다.",
      "3. `mustChangePassword=true`이면 계정·객실 화면으로 보내지 말고 `POST /v1/auth/password`만 허용합니다.",
      "4. 변경 API에는 사용자 동작별 `Idempotency-Key`를 보내며, 같은 본문 재시도에만 같은 키를 재사용합니다.",
      "5. 실패 처리는 HTTP 상태와 함께 안정적인 `error.code`를 기준으로 분기합니다.",
      "공통 인증 확인 장애는 503 AUTH_CONTEXT_UNAVAILABLE입니다. 계정 폐기/로그인 만료(401 SESSION_REVOKED)와 다르므로 자동 로그아웃하거나 빈 데이터로 대체하지 마세요. 재시도 UI를 제공하고 변경 요청은 같은 본문·Idempotency-Key를 유지합니다.",
      "",
      "## 역할 경계",
      "- `developer`: 계정 관리·운영 상태와 별도의 안전한 객실 기준정보 카탈로그만 관리할 수 있으며 예약·점유·청소·PIN 운영 데이터는 금지됩니다.",
      "- `admin`: 계정 관리와 객실 업무가 가능합니다.",
      "- `maid`: 계정·전체 객실 API는 사용할 수 없고 본인의 주간 가능일만 조회·제출·변경 요청할 수 있습니다.",
      "",
      "## 성능 계측",
      "선택 업무 경로의 성공 응답은 Server-Timing: api_total;dur=<ms>를 제공합니다. 허용된 브라우저 Origin에서 응답 헤더를 읽을 수 있습니다. 오류·인증/공개 경로·HEAD/OPTIONS는 제외하며 고정 숫자만 반환합니다. api_total은 handler 시작부터 응답 생성까지이며 전체 업로드/다운로드·렌더링·콜드 시작 시간 또는 DB 단독 시간이 아닙니다. 계약·권한·캐시 정책은 바뀌지 않습니다. 운영 적용 여부와 경로 목록은 docs/API_PERFORMANCE_413.md를 확인하세요.",
      "",
      "프론트 구현 절차와 타입 생성 명령은 저장소의 `docs/FRONTEND_API_INTEGRATION.md`를 참고하세요.",
    ].join("\n"),
  },
  externalDocs: {
    description: "프론트엔드 Codex용 연동 가이드",
    url:
      "https://github.com/wrongstory/room-management-system-backend/blob/main/docs/FRONTEND_API_INTEGRATION.md",
  },
  "x-adapters": ["fastify", "supabase-edge"],
  servers: [{ url: ".", description: "현재 Edge api Function" }],
  tags: [
    {
      name: "Post-approval Room Issues",
      description:
        "제출·승인 뒤 별도 특이사항 신고·증빙·관리자 공동 처리를 제공하는 source 등록 계약입니다. 현재 운영 배포 완료를 뜻하지 않습니다.",
    },
    {
      name: "Push Subscriptions",
      description:
        "active admin/maid 본인의 Web Push 구독을 암호화된 revision 원장으로 등록·회전·폐기합니다. 실제 provider 전송은 #111/#112 범위입니다.",
    },
    {
      name: "Photos",
      description:
        "서버가 bytes·형식·디코딩·EXIF 제거·최종 SHA를 검증하는 사진 업로드/상태/원본 proxy입니다. limited upload capability는 원본 조회 권한이 아닙니다. 저장 완료는 제출·검수·입실 준비 완료를 뜻하지 않습니다.",
    },
    {
      name: "System",
      description: "인증 없이 확인하는 Edge runtime·API 문서 상태입니다.",
    },
    {
      name: "Auth",
      description:
        "로그인, 현재 사용자 확인, 최초 비밀번호 변경입니다. 토큰과 비밀번호를 로그·Issue·캡처에 남기지 않습니다.",
    },
    {
      name: "Accounts",
      description:
        "비밀번호 변경을 완료한 active developer 또는 active admin의 계정 관리 API입니다. developer 계정 자체는 변경할 수 없습니다.",
    },
    {
      name: "Developer",
      description:
        "singleton active developer 전용 운영 상태 API입니다. Supabase 내부 schema 원문, secret 값, 고객 개인정보를 반환하지 않습니다.",
    },
    {
      name: "Rooms",
      description:
        "비밀번호 변경을 완료한 active business admin 전용 객실 운영 projection입니다. developer는 접근할 수 없습니다.",
    },
    {
      name: "Availability",
      description:
        "메이드의 현재·다음 주 가능일 직접 제출·변경과 관리자의 변경 요청 승인·후보 조회 API입니다. 일요일은 주간 계획의 주 제출일이지만 제출 자체는 어느 요일이든 가능합니다.",
    },
    {
      name: "Work History",
      description:
        "한 주의 가능일 제출, 실제 통보, 현장 완료를 합치지 않고 메이드별 날짜 축으로 조회합니다.",
    },
    {
      name: "Attempts",
      description:
        "통보된 본인 업무의 온라인 시작·물리 완료 및 실행 version 조회입니다. 오프라인 lease·인계·사진 제출·검수·수익은 후속 단계입니다.",
    },
    {
      name: "Inspections",
      description:
        "active business admin 전용 검수 대상·폭탄방 선판정·최종 승인/반려 API입니다. 승인·반려 side effect는 DB transaction 하나로 처리됩니다.",
    },
    {
      name: "Assignments",
      description:
        "미통보 청소 배정 draft의 담당 메이드·서비스 날짜·순서 immutable revision API입니다. 알림·outbox·청소 attempt는 이 API에서 만들지 않습니다.",
    },
    {
      name: "Reservations",
      description:
        "비밀번호 변경을 완료한 active business admin 전용 예약·점유·수동 청소 요청 API입니다. 고객명은 목록에 포함하지 않고 권한을 재검증한 단건 상세에서만 복호화합니다.",
    },
    {
      name: "Payroll",
      description:
        "종료된 KST 주차의 확정 수익만 조회하고 active business admin이 PAYING snapshot을 잠그는 API입니다. 실제 외부 송금 성공을 의미하지 않습니다.",
    },
    {
      name: "Notifications",
      description:
        "비밀번호 변경을 완료한 active admin/maid의 본인 알림함 API입니다. 원본 dedupe/group 내부값은 노출하지 않고 읽음 시각은 서버가 최초 한 번만 기록합니다.",
    },
  ],
  paths: {
    ...roomReadyCorrectionPaths,
    ...postApprovalOpenApiFragment.paths,
    "/v1/rooms/pins/export": {
      get: {
        tags: ["Rooms"],
        operationId: "exportRoomPins",
        "x-required-roles": ["admin"],
        security: [{ bearerAuth: [] }],
        summary: "객실 번호·비밀번호 Excel 내보내기",
        description:
          "active admin 전용. 시트 1의 B/C열에 문자열로 저장합니다. 미설정 PIN은 빈 셀입니다. 현재 저장값이며 도어락 확인을 의미하지 않습니다. no-store 다운로드만 허용하며 원본 Drive에 쓰지 않습니다.",
        responses: {
          "200": {
            description: "Excel 파일",
            headers: {
              "Cache-Control": {
                schema: { type: "string", const: "no-store" },
              },
            },
            content: {
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
                { schema: { type: "string", format: "binary" } },
            },
          },
          "401": {
            description: "세션 만료",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "403": {
            description: "관리자 권한 필요",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "409": {
            description: "객실 변경 또는 미해결 PIN 변경 lease",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "503": {
            description: "설정 오류",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
        },
      },
    },
    "/v1/rooms/pins/import/preview": {
      post: {
        tags: ["Rooms"],
        operationId: "previewRoomPinImport",
        "x-required-roles": ["admin"],
        security: [{ bearerAuth: [] }],
        summary: "지정 Drive 시트 객실 비밀번호 검증",
        description:
          "active admin 전용. 서버 설정의 정확한 시트 1 B2:C1001만 읽습니다. PIN 원문 없이 행 번호·오류 코드·건수 및 5분 유효 previewToken을 반환합니다. 요일·특이사항은 읽지 않습니다. 최대 300실/1000행이며 숫자나 수식 PIN 셀을 거절합니다.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", additionalProperties: false },
            },
          },
        },
        responses: {
          "200": {
            description: "no-store 검증 결과",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["preview"],
                  properties: {
                    preview: {
                      type: "object",
                      additionalProperties: false,
                      required: [
                        "valid",
                        "total",
                        "changed",
                        "unchanged",
                        "ignored",
                        "issues",
                        "expiresAt",
                        "previewToken",
                      ],
                      properties: {
                        valid: { type: "boolean" },
                        total: { type: "integer", minimum: 0, maximum: 300 },
                        changed: { type: "integer", minimum: 0, maximum: 300 },
                        unchanged: {
                          type: "integer",
                          minimum: 0,
                          maximum: 300,
                        },
                        ignored: { type: "integer", minimum: 0, maximum: 1000 },
                        expiresAt: { type: "string", format: "date-time" },
                        previewToken: {
                          type: ["string", "null"],
                          maxLength: 160,
                        },
                        issues: {
                          type: "array",
                          maxItems: 1000,
                          items: {
                            type: "object",
                            additionalProperties: false,
                            required: ["row", "code"],
                            properties: {
                              row: {
                                type: "integer",
                                minimum: 0,
                                maximum: 1001,
                              },
                              code: {
                                type: "string",
                                enum: [
                                  "INVALID_SHEET_HEADER",
                                  "UNKNOWN_ROOM",
                                  "DUPLICATE_ROOM",
                                  "INVALID_ROOM_CREDENTIAL",
                                  "NO_ROOM_ROWS",
                                ],
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          "400": {
            description: "요청 형식 오류",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "401": {
            description: "세션 만료",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "403": {
            description: "관리자 권한 필요",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "409": {
            description: "객실 정보 변경/lease 충돌",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "503": {
            description: "Google 연결·시트 형식·서버 설정 확인 필요",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
        },
      },
    },
    "/v1/rooms/pins/import/apply": {
      post: {
        tags: ["Rooms"],
        operationId: "applyRoomPinImport",
        "x-required-roles": ["admin"],
        security: [{ bearerAuth: [] }],
        summary: "검증한 Drive 비밀번호를 원자 적용",
        description:
          "active admin 전용. 동일 actor/session의 previewToken과 Idempotency-Key가 필요합니다. 원본·객실/PIN 버전 변경 또는 5분 만료 시 409로 재검증합니다. 동일 요청 재시도는 receipt를 반환합니다. 변경한 객실은 물리 확인 전 mismatch이며 기존 ACTUAL_PIN_REENTRY 절차로 도어락 확인을 완료합니다. 자동 Sheet 쓰기 없음.",
        parameters: [{
          in: "header",
          name: "Idempotency-Key",
          required: true,
          schema: { type: "string", pattern: "^[A-Za-z0-9._:-]{8,128}$" },
        }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["previewToken"],
                properties: {
                  previewToken: {
                    type: "string",
                    pattern: "^\\d{13}\\.[a-f0-9]{64}\\.[a-f0-9]{64}$",
                    maxLength: 160,
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "no-store 적용 결과",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["imported"],
                  properties: {
                    imported: {
                      type: "object",
                      additionalProperties: false,
                      required: ["updated", "unchanged"],
                      properties: {
                        updated: { type: "integer", minimum: 0, maximum: 300 },
                        unchanged: {
                          type: "integer",
                          minimum: 0,
                          maximum: 300,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          "400": {
            description: "잘못된 token/요청",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "401": {
            description: "세션 만료",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "403": {
            description: "관리자 권한 필요",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "409": {
            description: "미리보기 만료·변경·lease 충돌·멱등키 재사용",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
          "503": {
            description: "Google 연결/서버 설정 오류",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              },
            },
          },
        },
      },
    },
    "/v1/rooms/{roomId}/reports": {
      get: {
        tags: ["Rooms"],
        operationId: "listRoomReports",
        summary: "등록된 청소 신고와 증빙 조회",
        description:
          "active business admin 전용 읽기 API입니다. 제출 전부터 실제 등록된 room_issue·bomb_room 신고만 조회하며 미신고 업로드는 제외합니다. 기존 room issue ID를 재사용합니다. reportedAt,id 내림차순, limit 기본 5·최대 10, actor/room/stream별 서명 cursor입니다. 해결·판정 뒤에도 이력을 보존하며 빈 items는 등록된 신고 없음입니다. readState는 증빙 열람 가능/만료/삭제/미준비 상태이고 provider 장애는 content 요청에서 별도 오류로 반환합니다. 사진은 기존 GET /v1/photos/{photoId}/content로 읽습니다. 조회만으로 제출·검수·수익이 생성되지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          roomIdParameter(),
          {
            name: "status",
            in: "query",
            schema: {
              type: "string",
              enum: ["registered"],
              default: "registered",
            },
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 10, default: 5 },
          },
          {
            name: "cursor",
            in: "query",
            schema: { type: "string", minLength: 1, maxLength: 1024 },
          },
        ],
        responses: {
          "200": {
            description: "등록 신고의 immutable evidence와 현재 보존 상태",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomReportsEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
        },
      },
    },

    ...payrollRemittancePaths,
    "/v1/attempts/{attemptId}/room-issues": {
      post: {
        ...submissionOperation(
          "reportAttemptRoomIssue",
          "담당 청소의 특이사항 신고",
          "maid",
          "RoomIssueReportEnvelope",
          "201",
        ),
        parameters: [photoPathId("attemptId"), idempotencyHeader],
        description:
          "제출 전 담당 메이드가 별도 issue-proof 사진 1~10장과 메모를 등록합니다. 일반 청소 필수 사진을 대신하지 않습니다.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["evidencePhotoIds", "memo"],
                properties: {
                  evidencePhotoIds: {
                    type: "array",
                    minItems: 1,
                    maxItems: 10,
                    uniqueItems: true,
                    items: { type: "string", format: "uuid" },
                  },
                  memo: { type: "string", minLength: 1, maxLength: 500 },
                },
              },
            },
          },
        },
      },
    },
    "/v1/attempts/{attemptId}/bomb-room-reports": {
      post: {
        ...submissionOperation(
          "reportBombRoom",
          "본인 수행 회차의 폭탄방 신고",
          "maid",
          "BombRoomReportEnvelope",
          "201",
        ),
        description:
          "current full submission 전에만 신고하며 증빙 1~20장을 현재 verified photo version으로 고정합니다. inspection_reclean에는 신고할 수 없습니다. memo와 사진 원문/locator는 audit에 복제하지 않습니다.",
        parameters: [photoPathId("attemptId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/BombRoomReportRequest" },
            },
          },
        },
      },
    },
    "/v1/attempts/{attemptId}/submissions": {
      get: {
        ...submissionOperation(
          "listAttemptSubmissions",
          "본인 회차의 immutable 제출 이력 조회",
          "maid",
          "SubmissionListEnvelope",
        ),
        parameters: [photoPathId("attemptId")],
        description:
          "active maid가 본인 attempt의 current 및 과거 immutable submission version을 조회합니다. 다른 maid, 미통보 draft와 관리자 전용 review context/photo binding은 노출하지 않습니다.",
      },
      post: {
        ...submissionOperation(
          "createSubmissionVersion",
          "청소 증빙을 봉인하고 최종 제출",
          "maid",
          "SubmissionEnvelope",
          "201",
        ),
        description:
          "현장 완료와 필수 사진을 확인합니다. 신규 일반 청소는 최초 제출 시 완료(approved, FINAL_SUBMISSION)하고 기본급을 한 번 적립합니다. completion이 있으면 청소 이력에서 수정하며 폭탄방 추가금은 별도 결정합니다. 기존 검수 대기와 재청소는 종전 승인 절차를 따르고 봉인된 폭탄방 재제출은 BOMB_REPORT_SEALED(409)입니다. 최초 제출 권한은 active maid 또는 유효한 upload_submit 권한을 가진 원 담당자에게 있습니다. deactivation_pending 상태 자체가 제출 권한으로 확장되지 않습니다.",
        parameters: [photoPathId("attemptId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateSubmissionRequest" },
            },
          },
        },
      },
    },
    "/v1/inspections": {
      get: {
        ...submissionOperation(
          "listPendingInspections",
          "검수 대상 목록 조회",
          "admin",
          "InspectionPageEnvelope",
        ),
        description:
          "current submitted version만 submittedAt, id 오름차순 keyset으로 반환합니다. limit 기본 50, 최대 100이며 opaque cursor는 관리자 ID·역할·검수 queue·고정 정렬에 서명됩니다. 각 항목에는 immutable 검수 reviewContext가 포함되고 전체 응답은 UTF-8 JSON 128 KiB로 제한됩니다. developer/maid, 비활성·비밀번호 변경 필요·폐기 session은 관리자 queue를 볼 수 없습니다.",
        parameters: [
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description:
              "직전 응답 nextCursor의 opaque 서명값. 다른 관리자·queue·정렬에 재사용하거나 수정하지 않습니다.",
          },
        ],
      },
    },
    "/v1/inspections/{submissionId}": {
      get: {
        ...submissionOperation(
          "getInspectionSubmission",
          "검수 제출 상세 조회",
          "admin",
          "SubmissionEnvelope",
        ),
        parameters: [photoPathId("submissionId")],
      },
    },
    "/v1/inspections/{submissionId}/bomb-room-decision": {
      post: {
        ...submissionOperation(
          "decideBombRoom",
          "폭탄방 신고 선판정",
          "admin",
          "BombRoomDecisionEnvelope",
        ),
        description:
          "current submission에 seal된 신고만 1회 판정합니다. current pointer와 다른 제출은 STALE_VERSION(409), 다른 idempotency key의 동시·후속 판정은 BOMB_DECISION_ALREADY_RECORDED(409)로 거부되며, 폭탄방 판정만으로 earning은 생성되지 않습니다.",
        parameters: [photoPathId("submissionId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/BombRoomDecisionRequest" },
            },
          },
        },
      },
    },
    "/v1/inspections/{submissionId}/approve": {
      post: {
        ...submissionOperation(
          "approveSubmission",
          "current 제출 최종 승인",
          "admin",
          "InspectionDecisionEnvelope",
        ),
        description:
          "current pointer와 다른 제출은 STALE_VERSION(409)로 거부합니다. 제출·attempt·target 승인, notification/outbox/audit, 유상 원청소 earning을 한 transaction에서 정확히 한 번 생성합니다. 승인된 폭탄방 bonus는 base snapshot과 정확히 같습니다.",
        parameters: [photoPathId("submissionId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/InspectionDecisionRequest",
              },
            },
          },
        },
      },
    },
    "/v1/inspections/{submissionId}/reject": {
      post: {
        ...submissionOperation(
          "rejectSubmission",
          "current 제출 최종 반려",
          "admin",
          "InspectionDecisionEnvelope",
        ),
        description:
          "업무 관리자가 현재 제출을 반려하면 원 담당자에게 0원 재청소를 배정합니다. 즉시 배정할 수 없어도 반려는 확정되며 재청소는 사유가 있는 미배정으로 남습니다. 이미 교체된 제출은 STALE_VERSION(409)입니다.",
        parameters: [photoPathId("submissionId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/InspectionRejectionRequest",
              },
            },
          },
        },
      },
    },
    "/v1/attempts/{attemptId}/photo-slots": {
      get: {
        ...photoOperation(
          "getAttemptPhotoSlots",
          "본인 회차의 사진 슬롯과 current revision 조회",
          "AttemptPhotoSlots",
        ),
        parameters: [photoPathId("attemptId")],
        description:
          "업로드 전에 slotId와 currentRevision을 얻습니다. active maid의 본인 현재 회차 또는 해당 회차의 유효 upload_evidence capability만 허용합니다. 제한 계정/과거 인계 회차에는 photoId=null이며 원본 조회를 제공하지 않습니다. 슬롯 snapshot 미확정은 PHOTO_SLOT_INVALID로 차단하고 현재 template으로 추측하지 않습니다.",
      },
    },
    "/v1/attempts/{attemptId}/photo-slots/{slotId}/upload": {
      post: {
        ...photoOperation(
          "uploadAttemptPhoto",
          "스마트폰 JPEG/WebP/HEIC/HEIF 사진을 슬롯에 업로드",
          "PhotoUploadResponse",
        ),
        responses: {
          ...photoOperation(
            "uploadAttemptPhoto",
            "사진 업로드",
            "PhotoUploadResponse",
          ).responses,
          "408": {
            ...errorResponse,
            description:
              "PHOTO_BODY_TIMEOUT: raw body 수신 제한시간 초과. 부분 본문은 업로드하지 않습니다.",
          },
        },
        description:
          "multipart/base64가 아닌 raw binary body입니다. Content-Length 유무와 무관하게 JPEG/WebP/HEIC/HEIF 원문 최대 5242880 bytes(5MiB)를 허용하고 초과 byte에서 취소합니다. 원본 magic·전체 decode·자원상한을 검사하고 방향 보정·EXIF 등 metadata 제거·축소/품질 조정 후 JPEG/WebP 최종본 307200 bytes(300KiB) 이하와 output decode/SHA를 다시 검증합니다. HEIC/HEIF는 JPEG로 저장합니다. assignmentId/assignmentRevision/expectedPhotoRevision 및 선택 includePhotoSlots=true query만 허용합니다. Idempotency-Key는 같은 최종 효과 재시도에 재사용하며 DB에는 scoped digest만 저장합니다. quota/현재 권한 admission은 디코딩과 Drive 호출 전입니다. 업로드 응답 유실 시 같은 key 재시도 또는 operation status 조회를 사용하고 새 파일을 임의 생성하지 않습니다. accepted만 current 사진 연결 완료이며 provider_succeeded/불확실 상태는 완료가 아닙니다. Google createdTime의 KST 날짜와 사전예약 폴더 날짜가 다르면 PHOTO_PROVIDER_DATE_MISMATCH로 fail-closed합니다. 실제 운영 OAuth/배포 준비가 없으면 503이며 이 source 문서만으로 운영 활성화가 되지 않습니다.",
        parameters: [
          photoPathId("attemptId"),
          photoPathId("slotId"),
          idempotencyHeader,
          includePhotoSlotsParameter,
          {
            name: "assignmentId",
            in: "query",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "assignmentRevision",
            in: "query",
            required: true,
            schema: {
              type: "integer",
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER - 1,
            },
          },
          {
            name: "expectedPhotoRevision",
            in: "query",
            required: true,
            schema: {
              type: "integer",
              minimum: 0,
              maximum: Number.MAX_SAFE_INTEGER - 1,
            },
            description:
              "슬롯 조회의 currentRevision. 최초는0, 교체는 최신CAS revision.",
          },
        ],
        requestBody: {
          required: true,
          content: {
            "image/jpeg": {
              schema: {
                type: "string",
                format: "binary",
                maxLength: 5242880,
                "x-max-bytes": 5242880,
              },
            },
            "image/webp": {
              schema: {
                type: "string",
                format: "binary",
                maxLength: 5242880,
                "x-max-bytes": 5242880,
              },
            },
            "image/heic": {
              schema: {
                type: "string",
                format: "binary",
                maxLength: 5242880,
                "x-max-bytes": 5242880,
              },
            },
            "image/heif": {
              schema: {
                type: "string",
                format: "binary",
                maxLength: 5242880,
                "x-max-bytes": 5242880,
              },
            },
          },
        },
      },
    },
    "/v1/attempts/{attemptId}/photo-slots/{slotId}/upload-batches": {
      post: {
        ...photoOperation(
          "admitAttemptPhotoCollectionBatch",
          "같은 사진 묶음의 두 업로드 원자 예약",
          "PhotoUploadBatchAdmission",
        ),
        description:
          "정확히 두 개의 서로 다른 item/key를 하나의 transaction에서 예약합니다. 두 binary 업로드는 기존 photos/{photoItemId}/upload에 같은 item key와 원래 collection revision으로 전송합니다. 최대 두 전송만 허용하며 일반 20장/선택 10장·item CAS·권한·quota는 유지합니다. 예약은 사진 저장/제출 성공이 아닙니다. 실패/응답 유실은 동일 key/입력으로만 재시도합니다. 새 binary/멀티파트 형식이나 사진 삭제 권한은 추가하지 않습니다.",
        parameters: [
          photoPathId("attemptId"),
          photoPathId("slotId"),
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: [
                  "assignmentId",
                  "assignmentRevision",
                  "expectedCollectionRevision",
                  "items",
                ],
                properties: {
                  assignmentId: { type: "string", format: "uuid" },
                  assignmentRevision: {
                    type: "integer",
                    minimum: 1,
                    maximum: 9007199254740990,
                  },
                  expectedCollectionRevision: {
                    type: "integer",
                    minimum: 0,
                    maximum: 9007199254740988,
                  },
                  items: {
                    type: "array",
                    minItems: 2,
                    maxItems: 2,
                    items: {
                      type: "object",
                      additionalProperties: false,
                      required: [
                        "photoItemId",
                        "expectedItemRevision",
                        "idempotencyKey",
                      ],
                      properties: {
                        photoItemId: { type: "string", format: "uuid" },
                        expectedItemRevision: {
                          type: "integer",
                          minimum: 0,
                          maximum: 9007199254740990,
                        },
                        idempotencyKey: {
                          type: "string",
                          pattern: "^[A-Za-z0-9._:-]{8,128}$",
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/v1/attempts/{attemptId}/photo-slots/{slotId}/photos/{photoItemId}/upload":
      {
        post: {
          ...photoOperation(
            "uploadAttemptPhotoCollectionItem",
            "사진 컬렉션 추가 또는 교체",
            "PhotoUploadResponse",
          ),
          description:
            "v9+ cleaning-proof는 최대 20장, bomb-proof와 issue-proof는 각각 최대 10장입니다. 기존 v8+ extra-proof는 최대 10장을 유지합니다. raw binary 업로드에서 새 UUID와 expectedItemRevision=0은 append, 기존 UUID와 최신 item revision은 replace입니다. expectedCollectionRevision도 일치해야 하며 상한을 초과하는 append는 PHOTO_COLLECTION_LIMIT_EXCEEDED로 실패합니다. 단일 사진 슬롯에는 사용할 수 없습니다.",
          parameters: [
            photoPathId("attemptId"),
            photoPathId("slotId"),
            photoPathId("photoItemId"),
            idempotencyHeader,
            includePhotoSlotsParameter,
            {
              name: "assignmentId",
              in: "query",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
            {
              name: "assignmentRevision",
              in: "query",
              required: true,
              schema: {
                type: "integer",
                minimum: 1,
                maximum: Number.MAX_SAFE_INTEGER - 1,
              },
            },
            {
              name: "expectedCollectionRevision",
              in: "query",
              required: true,
              schema: {
                type: "integer",
                minimum: 0,
                maximum: Number.MAX_SAFE_INTEGER - 1,
              },
            },
            {
              name: "expectedItemRevision",
              in: "query",
              required: true,
              schema: {
                type: "integer",
                minimum: 0,
                maximum: Number.MAX_SAFE_INTEGER - 1,
              },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "image/jpeg": {
                schema: {
                  type: "string",
                  format: "binary",
                  maxLength: 5242880,
                  "x-max-bytes": 5242880,
                },
              },
              "image/webp": {
                schema: {
                  type: "string",
                  format: "binary",
                  maxLength: 5242880,
                  "x-max-bytes": 5242880,
                },
              },
              "image/heic": {
                schema: {
                  type: "string",
                  format: "binary",
                  maxLength: 5242880,
                  "x-max-bytes": 5242880,
                },
              },
              "image/heif": {
                schema: {
                  type: "string",
                  format: "binary",
                  maxLength: 5242880,
                  "x-max-bytes": 5242880,
                },
              },
            },
          },
        },
      },
    "/v1/attempts/{attemptId}/photo-slots/{slotId}/photos/{photoItemId}": {
      delete: {
        ...photoOperation(
          "deleteAttemptPhotoCollectionItem",
          "사진 컬렉션 개별 삭제",
          "PhotoCollectionDeleteResponse",
        ),
        description:
          "cleaning-proof, bomb-proof, issue-proof 및 기존 extra-proof current collection의 한 item만 tombstone 처리합니다. collection/item CAS와 Idempotency-Key가 필수이며 형제 item 및 이미 봉인된 제출 binding은 변경하지 않습니다.",
        parameters: [
          photoPathId("attemptId"),
          photoPathId("slotId"),
          photoPathId("photoItemId"),
          idempotencyHeader,
          {
            name: "assignmentId",
            in: "query",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "assignmentRevision",
            in: "query",
            required: true,
            schema: {
              type: "integer",
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER - 1,
            },
          },
          {
            name: "expectedCollectionRevision",
            in: "query",
            required: true,
            schema: {
              type: "integer",
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER - 1,
            },
          },
          {
            name: "expectedItemRevision",
            in: "query",
            required: true,
            schema: {
              type: "integer",
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER - 1,
            },
          },
        ],
      },
    },
    "/v1/photo-uploads/{operationId}": {
      get: {
        ...photoOperation(
          "getPhotoUploadOperation",
          "본인 업로드 작업의 안전한 상태 조회",
          "PhotoUploadOperation",
        ),
        parameters: [photoPathId("operationId")],
        description:
          "본인 회차·현재 session·해당 업로드 capability를 DB에서 재검증합니다. Drive file ID/URL/claim digest는 노출하지 않습니다. accepted 결과도 현재 권한이 없으면 조회할 수 없으며 내부 reconciliation의 accepted 보존 판정과는 별도입니다.",
      },
    },
    "/v1/photos/{photoId}/content": {
      get: {
        ...photoOperation(
          "getPhotoContent",
          "권한을 다시 확인한 사진 원본 proxy",
          "PhotoUploadOperation",
          ["admin", "maid"],
        ),
        parameters: [photoPathId("photoId")],
        description:
          "비밀번호 변경을 완료한 active business admin 또는 본인의 현재 유효 회차에 속한 active maid만 허용합니다. developer와 upload_only/deactivation_pending/과거 인계 회차의 원본 읽기는 금지합니다. provider bytes를 bounded download/SHA 검증한 뒤 응답 첫 byte 전에 session/ownership/보존 만료를 다시 확인합니다. redirect/Range/공개 URL은 지원하지 않으며 Cache-Control:no-store, nosniff, 서버 고정 filename만 반환합니다. 새 사진의 불변 날짜·유형·호실·순번 이름은 UTF-8 filename*로 제공하고 legacy는 photo.jpg/webp를 유지합니다. client가 파일명을 지정할 수 없습니다.",
        responses: {
          ...photoOperation("unused", "unused", "PhotoUploadOperation")
            .responses,
          "200": {
            description:
              "검증 완료된 저장본 JPEG/WebP(최대 300KiB). 스마트폰 입력 원본은 저장하지 않으며 Drive 응답 header/Location/filename은 전달하지 않습니다.",
            headers: {
              "Cache-Control": noStoreHeader,
              "Server-Timing": {
                schema: { type: "string" },
                description:
                  "권한 재검증 성공 후 photo_db/photo_drive/photo_total의 duration(ms)만 제공.",
              },
              "X-Content-Type-Options": { schema: { const: "nosniff" } },
              "Content-Disposition": {
                description:
                  "서버 검증 이름만 사용합니다. 새 사진은 날짜_유형_호실_번호 UTF-8 filename*, legacy는 photo.jpg/webp이며 Drive 원문 헤더나 locator를 전달하지 않습니다.",
                schema: { type: "string" },
              },
            },
            content: {
              "image/jpeg": { schema: { type: "string", format: "binary" } },
              "image/webp": { schema: { type: "string", format: "binary" } },
            },
          },
        },
      },
    },
    "/v1/photos/{photoId}/thumbnail": {
      get: {
        ...photoOperation(
          "getPhotoThumbnail",
          "동일 사진 권한의 비공개 목록 미리보기",
          "PhotoUploadOperation",
          ["admin", "maid"],
        ),
        parameters: [photoPathId("photoId")],
        description:
          "개발 후보입니다. 원본 content와 같은 active admin/본인 현재 회차 maid·live session·보존 조건을 전후 재검증합니다. 기존 Drive 객체의 자동 미리보기만 서버에서 읽으며 새 객체/보존 clock/공개 URL/캐시를 만들지 않습니다. 원본을 매번 decode하지 않습니다. 미리보기 미생성·checksum 부재·지원하지 않는 provider 응답은 PHOTO_THUMBNAIL_UNAVAILABLE(503)이며 클라이언트가 기존 content를 별도 요청할 수 있습니다. 원본 자동 전송·업로드 재시도·Range·query는 지원하지 않습니다.",
        responses: {
          ...photoOperation("unused", "unused", "PhotoUploadOperation")
            .responses,
          "200": {
            description:
              "최대64KiB/가로세로512px JPEG 미리보기. 실제 provider 생성 여부와 성능은 운영 검증 전입니다.",
            headers: {
              "Cache-Control": noStoreHeader,
              "X-Content-Type-Options": { schema: { const: "nosniff" } },
              "Content-Disposition": {
                schema: { const: 'inline; filename="thumbnail.jpg"' },
              },
              "Server-Timing": {
                schema: { type: "string" },
                description: "고정 숫자 구간만 반환; URL/locator/token 없음",
              },
            },
            content: {
              "image/jpeg": { schema: { type: "string", format: "binary" } },
            },
          },
        },
      },
    },
    "/health": {
      get: {
        tags: ["System"],
        operationId: "getHealth",
        summary: "Edge API 상태 확인",
        description:
          "인증 없이 runtime 응답 여부를 확인합니다. DB·Auth의 전체 정상 여부를 보장하는 readiness 검사는 아닙니다.",
        responses: {
          "200": {
            description: "Edge runtime 정상",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["status", "service", "timestamp"],
                  properties: {
                    status: {
                      const: "ok",
                      description:
                        "runtime이 요청에 응답할 수 있음을 뜻합니다.",
                    },
                    service: {
                      type: "string",
                      description: "응답한 서비스 식별자",
                    },
                    timestamp: {
                      type: "string",
                      format: "date-time",
                      description: "서버가 응답을 만든 RFC 3339 시각",
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/openapi.json": {
      get: {
        tags: ["System"],
        operationId: "getOpenApiDocument",
        summary: "OpenAPI 3.1 JSON 계약 내려받기",
        description:
          "프론트 타입 생성과 Codex 연동에 사용하는 기계 판독 정본입니다. 배포 환경별 API base URL 뒤에 이 path를 붙여 내려받습니다.",
        responses: {
          "200": {
            description: "현재 배포된 API 계약",
            content: {
              "application/json": {
                schema: { type: "object", additionalProperties: true },
              },
            },
          },
        },
      },
    },
    "/docs": {
      get: {
        tags: ["System"],
        operationId: "getSwaggerUi",
        summary: "Swagger UI 열기",
        description:
          "한글 설명, Bearer Authorize, Idempotency-Key 입력, Try it out을 제공하는 개발자 문서 화면입니다. 입력한 bearer token은 브라우저 저장소에 유지하지 않습니다.",
        responses: {
          "200": {
            description: "Swagger UI HTML",
            content: {
              "text/html": { schema: { type: "string" } },
            },
          },
        },
      },
    },
    "/v1/auth/login": {
      post: {
        tags: ["Auth"],
        operationId: "login",
        summary: "로그인하고 세션 토큰 받기",
        description:
          "로그인 ID는 NFKC·trim·소문자로 정규화됩니다. 알 수 없는 ID와 잘못된 비밀번호는 모두 `INVALID_CREDENTIALS`입니다. Supabase gateway가 확인한 client별 30회/분, ID별 10회/분, 프로젝트 emergency 600회/분 durable 제한을 순서대로 적용하고 계정별 5회 실패/15분 잠금도 유지합니다. 응답의 `mustChangePassword`가 true이면 비밀번호 변경 화면으로 이동하세요.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/LoginRequest" },
            },
          },
        },
        responses: {
          "200": {
            description: "로그인 성공",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/LoginResponse" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "423": errorResponse,
          "429": {
            ...errorResponse,
            headers: {
              "Retry-After": { schema: { type: "integer", minimum: 1 } },
            },
          },
        },
      },
    },
    "/v1/auth/me": {
      get: {
        tags: ["Auth"],
        operationId: "getCurrentUser",
        summary: "현재 로그인 사용자와 최신 역할 확인",
        description:
          "Bearer token의 Auth 사용자, 최신 active profile, 현재 active session을 모두 다시 검증합니다. 앱 시작·새로고침·세션 복구 후 이 응답을 화면 권한의 기준으로 사용하세요.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer", "admin", "maid"],
        responses: {
          "200": {
            description: "현재 사용자",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["user"],
                  properties: { user: { $ref: "#/components/schemas/Actor" } },
                },
              },
            },
          },
          "401": errorResponse,
          "403": errorResponse,
        },
      },
    },
    "/v1/auth/password": {
      post: {
        tags: ["Auth"],
        operationId: "changePassword",
        summary: "현재 또는 임시 비밀번호를 개인 비밀번호로 변경",
        description:
          "모든 active 역할이 본인 비밀번호를 변경할 때 사용합니다. 새 비밀번호는 숫자 6~72자리 또는 10~72자의 영문 대·소문자·숫자·특수문자 조합입니다. timeout/응답 유실 시 같은 Idempotency-Key와 원래 요청 body를 다시 보내세요. 서버는 비밀번호 파생 fingerprint를 저장하지 않으므로 currentPassword의 byte equality는 durable receipt에 포함하지 않습니다. 대신 Auth 비밀번호 변경 때만 회전하는 private effect version과 재전송한 newPassword가 현재 Auth 상태에 함께 일치할 때만 동일한 의도 효과로 증명하여 204를 replay합니다. 이후 변경·관리자 초기화·별도 Auth password 변경으로 version이 바뀐 과거 key는 409가 됩니다. 모든 Auth 비밀번호 확인은 세션·client·key 회전으로 우회할 수 없는 actor 단위 durable rate limit을 먼저 소비하며, 한도 초과는 429입니다. 처리 중에는 PASSWORD_CHANGE_IN_PROGRESS이며 성공하면 현재 세션을 제외한 다른 세션이 폐기됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer", "admin", "maid"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PasswordChangeRequest" },
            },
          },
        },
        responses: {
          "204": {
            description: "비밀번호 변경 완료. 응답 본문은 없습니다.",
            headers: { "Cache-Control": noStoreHeader },
          },
          "400": errorResponse,
          "401": errorResponse,
          "409": errorResponse,
          "429": {
            ...errorResponse,
            headers: {
              "Retry-After": { schema: { type: "integer", minimum: 1 } },
            },
          },
          "500": errorResponse,
          "502": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/accounts": {
      get: {
        tags: ["Accounts"],
        operationId: "listAccounts",
        summary: "개발자·관리자·메이드 계정 목록 조회",
        description:
          "비밀번호 변경을 완료한 active developer 또는 active admin만 호출할 수 있습니다. 전체 휴대전화 번호와 내부 Auth 이메일은 반환하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": accountManagerRoles,
        responses: {
          "200": {
            description: "계정 목록",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["accounts"],
                  properties: {
                    accounts: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Account" },
                    },
                  },
                },
              },
            },
          },
          "401": errorResponse,
          "403": errorResponse,
        },
      },
      post: {
        tags: ["Accounts"],
        operationId: "createAccount",
        summary: "business admin 또는 maid 계정 생성",
        description:
          "role은 `admin | maid`만 허용됩니다. 전체 휴대전화 번호는 중복 검사용 HMAC과 마지막 4자리로만 처리되며 응답에 원문을 돌려주지 않습니다. 생성 응답의 4자리 임시 비밀번호는 권한 있는 생성자에게 한 번 전달하고 로그나 영속 브라우저 저장소에 보관하지 마세요.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": accountManagerRoles,
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateAccountRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "계정 생성 완료",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["account", "temporaryPassword"],
                  properties: {
                    account: { $ref: "#/components/schemas/Account" },
                    temporaryPassword: {
                      type: "string",
                      pattern: "^[0-9]{4}$",
                      readOnly: true,
                      description:
                        "권한 있는 생성자에게만 반환하며 로그에 기록하지 않음",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "502": errorResponse,
        },
      },
    },
    "/v1/accounts/{profileId}/role": accountMutationPath("changeAccountRole", {
      $ref: "#/components/schemas/RoleChangeRequest",
    }),
    "/v1/accounts/{profileId}/status": accountMutationPath(
      "changeAccountStatus",
      { $ref: "#/components/schemas/StatusChangeRequest" },
    ),
    "/v1/accounts/{profileId}/unlock": accountMutationPath("unlockAccount"),
    "/v1/accounts/{profileId}/password-reset": accountMutationPath(
      "resetAccountPassword",
    ),
    "/v1/developer/reset/preview": {
      get: {
        tags: ["Developer"],
        operationId: "getDeveloperResetPreview",
        summary: "초기화 후보 영향 읽기 전용 조회",
        description:
          "active developer/session을 수집 전후 재검증합니다. 한 statement snapshot에서 테이블별 최대 10,001행의 독립 건수와 역할별 행 후보·실제 FK 참조 영향을 집계합니다. diagnosticComplete는 inventory 수집 완전성뿐이며 rowImpact는 별도 수집 완전성/지원 FK 결과를 표시합니다. 동일 건수의 행 교체·내용 drift·논리 JSON 참조·삭제 순서·실행 승인·복구는 증명하지 않습니다. 후보 건수는 확정 삭제 건수가 아니며 실행은 항상 false입니다. 신규 migration과 API 배포 전에는 운영 사용 불가입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        responses: {
          "200": developerResponse("읽기 전용 후보 영향", "preview", {
            $ref: "#/components/schemas/DeveloperResetPreview",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "429": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/developer/room-catalog/import/template": {
      get: {
        ...roomImportRole,
        operationId: "downloadDeveloperRoomCatalogImportTemplate",
        summary: "객실 타입·호실 Excel 빈 양식 다운로드",
        description:
          "개발자 세션으로 양식을 내려받아 호실 열에 숫자 1~4자리를 텍스트로 입력합니다. 두 시트를 작성한 뒤 일괄 등록 미리보기를 요청하세요.",
        responses: {
          "200": {
            description:
              "객실 타입과 객실 두 시트. 호실 열은 텍스트 서식입니다.",
            headers: {
              "Cache-Control": noStoreHeader,
              "Content-Disposition": { schema: { type: "string" } },
            },
            content: {
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
                { schema: { type: "string", format: "binary" } },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/developer/room-catalog/import/preview": {
      post: {
        ...roomImportRole,
        operationId: "previewDeveloperRoomCatalogImport",
        summary: "객실 타입과 호실의 행별 일괄 등록 미리보기",
        description:
          "개발자 전용. 신규·동일·충돌을 분류하고 오류가 없으면 현재 세션에서 확정 가능한 5분 유효 확인값을 발급합니다.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/DeveloperRoomCatalogWorkbook",
              },
            },
          },
        },
        responses: {
          ...roomImportErrors,
          "200": developerResponse("행별 결과", "preview", {
            $ref: "#/components/schemas/DeveloperRoomCatalogImportPreview",
          }),
        },
      },
    },
    "/v1/developer/room-catalog/import/apply": {
      post: {
        ...roomImportRole,
        operationId: "applyDeveloperRoomCatalogImport",
        summary: "검토한 객실 타입과 호실을 한 번에 등록",
        description:
          "미리보기에 사용한 두 시트의 행과 확인값을 다시 보냅니다. 서버는 원본 행 지문과 현재 카탈로그를 검증한 뒤 신규 항목을 함께 반영합니다. 응답 유실 시 같은 본문·키로 재시도합니다.",
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                ...roomImportSchemas.DeveloperRoomCatalogWorkbook,
                description:
                  "미리본 행과 행 순서를 그대로 전송합니다. JSON 본문 최대 262272바이트.",
                required: ["impactFingerprint", "roomTypes", "rooms"],
                properties: {
                  ...roomImportSchemas.DeveloperRoomCatalogWorkbook.properties,
                  impactFingerprint: roomImportFingerprint,
                },
              },
            },
          },
        },
        responses: {
          ...roomImportErrors,
          "200": developerResponse("일괄 등록 결과", "result", {
            $ref: "#/components/schemas/DeveloperRoomCatalogImportResult",
          }),
        },
      },
    },
    "/v1/developer/room-catalog": {
      get: {
        tags: ["Developer"],
        operationId: "getDeveloperRoomCatalog",
        summary: "개발자 객실 기준정보 조회",
        description:
          "비밀번호 변경을 완료한 active developer 전용입니다. 객실 유형 정원과 객실 번호·유형·활성 여부·CAS version만 반환하며 예약, 점유, 청소, PIN, 고객·메이드 정보는 포함하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        responses: {
          "200": developerResponse("객실 기준정보", "catalog", {
            $ref: "#/components/schemas/DeveloperRoomCatalog",
          }),
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/room-types/{roomTypeId}/capacity/preview": {
      post: {
        tags: ["Developer"],
        operationId: "previewDeveloperRoomTypeCapacity",
        summary: "객실 유형 정원 변경 영향 확인",
        description:
          "active developer가 변경할 기준·최대 인원과 expectedVersion을 검증합니다. 현재·미래 active 예약 가운데 새 최대 인원을 초과할 건수를 PII 없이 계산하고 5분 TTL fingerprint를 반환하며 상태는 변경하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        parameters: [photoPathId("roomTypeId")],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref:
                  "#/components/schemas/DeveloperRoomTypeCapacityPreviewRequest",
              },
              example: {
                baseOccupancy: 2,
                maxOccupancy: 4,
                expectedVersion: 3,
              },
            },
          },
        },
        responses: {
          "200": developerResponse("정원 변경 영향", "preview", {
            $ref: "#/components/schemas/DeveloperRoomTypeCapacityPreview",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/room-types/{roomTypeId}/capacity": {
      patch: {
        tags: ["Developer"],
        operationId: "changeDeveloperRoomTypeCapacity",
        summary: "객실 유형 정원 변경 확정",
        description:
          "active developer가 preview와 동일한 값·version·영향 fingerprint를 Idempotency-Key와 함께 확정합니다. 초과 active 예약이 있거나 영향이 변하면 409이며 기존 예약 인원은 소급 변경하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        parameters: [photoPathId("roomTypeId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref:
                  "#/components/schemas/DeveloperRoomTypeCapacityChangeRequest",
              },
              example: {
                baseOccupancy: 2,
                maxOccupancy: 4,
                expectedVersion: 3,
                impactFingerprint: "a".repeat(64),
                reasonCode: "CAPACITY_POLICY_CHANGE",
              },
            },
          },
        },
        responses: {
          "200": developerResponse("정원 변경 결과", "change", {
            $ref: "#/components/schemas/DeveloperRoomTypeCapacityChange",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/rooms": {
      post: {
        tags: ["Developer"],
        operationId: "createDeveloperRoom",
        summary: "객실 기준정보 추가",
        description:
          "active developer가 숫자 문자열 객실 번호와 active 객실 유형을 지정해 객실을 추가합니다. 객실 유형 version을 CAS로 확인하고 새 객실은 운영 준비 확인이 필요한 verification_required 상태로 시작합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/DeveloperRoomCreateRequest",
              },
              example: {
                roomNumber: "516",
                roomTypeId: "10000000-0000-4000-8000-000000000004",
                expectedRoomTypeVersion: 3,
                reasonCode: "ROOM_CATALOG_ADD",
              },
            },
          },
        },
        responses: {
          "201": developerResponse("객실 추가 결과", "creation", {
            $ref: "#/components/schemas/DeveloperRoomMutationResult",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/rooms/{roomId}/deactivation/preview": {
      post: {
        tags: ["Developer"],
        operationId: "previewDeveloperRoomDeactivation",
        summary: "객실 비활성화 영향 확인",
        description:
          "active developer가 객실 version을 CAS로 확인하고 현재 점유, active·future 예약, 진행 중 청소, PIN 변경 lease, 미해결 운영 건수를 PII 없이 조회합니다. 5분 TTL fingerprint만 만들며 이력이나 상태는 변경하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        parameters: [photoPathId("roomId")],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref:
                  "#/components/schemas/DeveloperRoomDeactivationPreviewRequest",
              },
              example: { expectedVersion: 4 },
            },
          },
        },
        responses: {
          "200": developerResponse("객실 비활성화 영향", "preview", {
            $ref: "#/components/schemas/DeveloperRoomDeactivationPreview",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/rooms/{roomId}/deactivate": {
      post: {
        tags: ["Developer"],
        operationId: "deactivateDeveloperRoom",
        summary: "객실 안전 비활성화",
        description:
          "active developer가 preview fingerprint와 expectedVersion을 Idempotency-Key로 확정합니다. blocker가 있으면 409이며 성공 시 hard delete 없이 inactive로 전환해 기존 예약·청소·PIN·감사 참조를 보존합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        parameters: [photoPathId("roomId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/DeveloperRoomDeactivationRequest",
              },
              example: {
                expectedVersion: 4,
                impactFingerprint: "a".repeat(64),
                reasonCode: "ROOM_CATALOG_REMOVE",
              },
            },
          },
        },
        responses: {
          "200": developerResponse("객실 비활성화 결과", "deactivation", {
            $ref: "#/components/schemas/DeveloperRoomMutationResult",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/overview": {
      get: {
        tags: ["Developer"],
        operationId: "getDeveloperOverview",
        summary: "개발자 운영 대시보드 요약 조회",
        description:
          "active developer 전용입니다. 계정·객실 집계와 runtime·DB·scheduler의 app-owned projection을 한 번에 반환합니다. 전체 전화번호, 고객명, secret 값, 내부 catalog row는 포함하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        responses: {
          "200": developerResponse("운영 대시보드 요약", "overview", {
            $ref: "#/components/schemas/DeveloperOverview",
          }),
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/runtime-status": {
      get: {
        tags: ["Developer"],
        operationId: "getDeveloperRuntimeStatus",
        summary: "Edge runtime과 설정 여부 조회",
        description:
          "환경 badge, project ref, adapter와 allowlist 설정의 configured 여부만 반환합니다. 환경변수를 열거하거나 secret 값·길이·해시를 노출하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        responses: {
          "200": developerResponse("Edge runtime 상태", "runtime", {
            $ref: "#/components/schemas/DeveloperRuntimeStatus",
          }),
          "401": errorResponse,
          "403": errorResponse,
        },
      },
    },
    "/v1/developer/database-status": {
      get: {
        tags: ["Developer"],
        operationId: "getDeveloperDatabaseStatus",
        summary: "DB migration·RLS·핵심 RPC 상태 조회",
        description:
          "source가 기대하는 migration head와 실제 DB head를 비교하고 public base table RLS 누락과 허용된 핵심 RPC 존재 여부만 반환합니다. auth·vault·migration 원본 row는 반환하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        responses: {
          "200": developerResponse("DB 운영 상태", "database", {
            $ref: "#/components/schemas/DeveloperDatabaseStatus",
          }),
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/scheduler-status": {
      get: {
        tags: ["Developer"],
        operationId: "getDeveloperSchedulerStatus",
        summary: "예약 scheduler·Cron 상태 조회",
        description:
          "Cron 활성 여부, exact-admin actor 유효성, 최근 실행 메타데이터와 app-owned heartbeat를 안전한 projection으로 반환합니다. Cron SQL, Authorization header, Vault 값, HTTP 응답 본문은 노출하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        responses: {
          "200": developerResponse("scheduler 운영 상태", "scheduler", {
            $ref: "#/components/schemas/DeveloperSchedulerStatus",
          }),
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/room-pin-sheet-sync/status": {
      get: {
        tags: ["Rooms"],
        operationId: "getRoomPinSheetSyncStatus",
        summary: "PIN Sheet 동기화 안전 상태 조회",
        description:
          "비밀번호 변경을 완료한 active developer/admin이 pending·failed·operatorBlocked·oldestPendingAt·lastSuccessAt·lastErrorCode와 command CAS version만 조회합니다. PIN, envelope, Google 응답·credential·token, spreadsheet/tab identity는 반환하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer", "admin"],
        responses: {
          "200": {
            description: "민감정보가 제거된 PIN Sheet 운영 상태",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["sync"],
                  properties: {
                    sync: {
                      $ref: "#/components/schemas/RoomPinSheetOperatorStatus",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/room-pin-sheet-sync/full-resync": {
      post: {
        tags: ["Rooms"],
        operationId: "requestRoomPinSheetFullResync",
        summary: "아직 반영되지 않은 객실 PIN을 시트에 반영",
        description:
          "기본 요청은 아직 반영되지 않은 최신 객실 PIN만 기존 시트 동기화 작업에서 처리합니다. roomCount는 요청 시점의 대상 객실 수이며 변경이 없으면 0입니다. 전체 시트를 복구할 때만 mode: full을 보냅니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer", "admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/RoomPinSheetFullResyncRequest",
              },
            },
          },
        },
        responses: {
          "202": {
            description: "PIN 시트 업데이트 요청 접수",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["sync"],
                  properties: {
                    sync: {
                      $ref:
                        "#/components/schemas/RoomPinSheetFullResyncAccepted",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/developer/audit-events": {
      get: {
        tags: ["Developer"],
        operationId: "listDeveloperAuditEvents",
        summary: "허용된 운영 감사 이벤트 조회",
        description:
          "계정·운영 event allowlist만 최대 31일, 페이지당 100건으로 조회합니다. cursor는 응답 값을 그대로 사용하고 raw before_state/after_state 대신 이벤트별 허용 필드 summary만 표시합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        parameters: [
          {
            name: "eventType",
            in: "query",
            schema: {
              type: "array",
              maxItems: 75,
              items: { $ref: "#/components/schemas/DeveloperAuditEventType" },
            },
            style: "form",
            explode: true,
            description: "반복 query로 전달하는 이벤트 allowlist 필터",
          },
          {
            name: "actorProfileId",
            in: "query",
            schema: { type: "string", format: "uuid" },
            description: "특정 행위자 profile ID 필터",
          },
          {
            name: "from",
            in: "query",
            schema: { type: "string", format: "date-time" },
            description: "조회 시작. 생략 시 최근 7일",
          },
          {
            name: "to",
            in: "query",
            schema: { type: "string", format: "date-time" },
            description: "조회 종료. from과 최대 31일 간격",
          },
          {
            name: "cursor",
            in: "query",
            schema: { type: "string", maxLength: 512 },
            description:
              "직전 응답의 nextCursor. 내부 구조를 수정하지 않습니다.",
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
            description: "페이지당 최대 이벤트 수",
          },
        ],
        responses: {
          "200": {
            description: "민감정보를 제거한 감사 이벤트 페이지",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/DeveloperAuditPage" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/developer/activity-events": {
      get: {
        tags: ["Developer"],
        operationId: "listDeveloperActivityEvents",
        summary: "인증·권한·민감접근 활동 로그 조회",
        description:
          "업무 상태 변경 감사와 분리된 보안 활동을 최대 31일, 페이지당 100건으로 조회합니다. 알 수 없는 로그인과 권한 거부 반복은 원문 request metadata 없이 분 단위 aggregate summary로 반환합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        parameters: [
          {
            name: "actorProfileId",
            in: "query",
            schema: { type: "string", format: "uuid" },
            description: "알려진 특정 행위자 profile ID 필터",
          },
          {
            name: "role",
            in: "query",
            schema: { $ref: "#/components/schemas/AppRole" },
            description: "이벤트 발생 시점 역할 snapshot 필터",
          },
          {
            name: "category",
            in: "query",
            schema: {
              type: "array",
              maxItems: 3,
              items: { $ref: "#/components/schemas/ActivityCategory" },
            },
            style: "form",
            explode: true,
          },
          {
            name: "eventType",
            in: "query",
            schema: {
              type: "array",
              maxItems: 4,
              items: { $ref: "#/components/schemas/ActivityEventType" },
            },
            style: "form",
            explode: true,
          },
          {
            name: "outcome",
            in: "query",
            schema: {
              type: "array",
              maxItems: 3,
              items: { $ref: "#/components/schemas/ActivityOutcome" },
            },
            style: "form",
            explode: true,
          },
          {
            name: "from",
            in: "query",
            schema: { type: "string", format: "date-time" },
            description: "조회 시작. 생략 시 최근 7일",
          },
          {
            name: "to",
            in: "query",
            schema: { type: "string", format: "date-time" },
            description: "조회 종료. from과 최대 31일 간격",
          },
          {
            name: "cursor",
            in: "query",
            schema: { type: "string", maxLength: 512 },
            description: "직전 응답의 nextCursor를 그대로 전달합니다.",
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
        ],
        responses: {
          "200": {
            description: "민감 원문을 저장·노출하지 않는 활동 로그 페이지",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/DeveloperActivityPage" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/developer/diagnostics": {
      post: {
        tags: ["Developer"],
        operationId: "runDeveloperDiagnostics",
        summary: "허용된 운영 진단 일괄 실행",
        description:
          "요청 본문·임의 URL·SQL·RPC 이름을 받지 않고 Auth/session 검증 후 runtime·DB·scheduler read-only 검사만 수행합니다. 분당 10회 durable 제한과 개별 timeout을 적용합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["developer"],
        responses: {
          "200": developerResponse("운영 진단 결과", "diagnostics", {
            $ref: "#/components/schemas/DeveloperDiagnostics",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "429": {
            ...errorResponse,
            headers: {
              "Retry-After": { schema: { type: "integer", minimum: 1 } },
            },
          },
          "500": errorResponse,
        },
      },
    },
    "/v1/availability": {
      get: {
        tags: ["Availability"],
        operationId: "listAvailability",
        summary: "현재 주간 가능일 조회",
        description:
          "비밀번호 변경을 완료한 active maid 또는 active business admin 전용입니다. maid는 본인 자료만 조회할 수 있으며, admin만 maidProfileId로 특정 메이드를 선택할 수 있습니다. weekStart는 조회할 주의 월요일 날짜입니다. 최대 1,000건의 전체 결과만 성공하며 DB 행 제한으로 잘리거나 7일 상세가 불완전하면 500 AVAILABILITY_COMMAND_FAILED로 거부합니다. 오류를 미제출이나 근무 불가로 해석하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid", "admin"],
        parameters: [
          {
            name: "weekStart",
            in: "query",
            required: true,
            schema: { type: "string", format: "date" },
            description: "대상 주의 월요일(YYYY-MM-DD)",
          },
          {
            name: "maidProfileId",
            in: "query",
            schema: { type: "string", format: "uuid" },
            description:
              "admin 선택 필터. maid가 다른 profile ID를 전달하면 403입니다.",
          },
        ],
        responses: {
          "200": availabilityListResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/availability/submissions": {
      post: {
        tags: ["Availability"],
        operationId: "submitAvailability",
        summary: "다음 주 가능일 제출 또는 변경",
        description:
          "비밀번호 변경을 완료한 active maid가 KST 기준 다음 주를 어느 요일이든 직접 제출·변경합니다. 이번 주는 change-requests와 관리자 승인이 필요하며 직접 제출은 AVAILABILITY_APPROVAL_REQUIRED(409)로 차단됩니다. expectedVersion CAS와 Idempotency-Key로 동시 수정·중복 제출을 막습니다. 빈 availableDates는 전일 불가능을 뜻합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/AvailabilitySubmissionRequest",
              },
            },
          },
        },
        responses: {
          "201": availabilityItemResponse("가능일 제출 완료"),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/availability/change-requests": {
      post: {
        tags: ["Availability"],
        operationId: "requestAvailabilityChange",
        summary: "관리자 승인형 가능일 변경 요청",
        description:
          "비밀번호 변경을 완료한 active maid가 KST 기준 이번 주 가능일 변경을 요청합니다. 승인 전 기존 가능일을 유지하며 같은 메이드·주차의 pending 요청은 하나만 허용됩니다. 미제출 주는 expectedVersion=0, availabilityVersionId=null로 요청하며 승인 시 최초 version이 생성됩니다. 지난 날짜 변경은 금지됩니다. 다음 주는 submissions로 직접 제출합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/AvailabilityChangeRequestInput",
              },
            },
          },
        },
        responses: {
          "201": availabilityChangeResponse("변경 요청 접수 완료"),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
      get: {
        tags: ["Availability"],
        operationId: "listAvailabilityChangeRequests",
        summary: "가능일 변경 요청 목록 조회",
        description:
          "active maid는 본인 요청만, active business admin은 전체 요청을 조회합니다. status·weekStart·maidProfileId 필터는 모두 선택이며 maid가 다른 profile ID를 전달하면 403입니다. 최대 1,000건의 전체 결과만 성공하며 DB 행 제한으로 잘리거나 전체 건수를 확인할 수 없으면 500 AVAILABILITY_COMMAND_FAILED입니다. 필요하면 기존 주차·상태·메이드 필터로 범위를 좁힙니다. 오류를 요청 0건으로 해석하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid", "admin"],
        parameters: [
          {
            name: "status",
            in: "query",
            schema: {
              $ref: "#/components/schemas/AvailabilityChangeRequestStatus",
            },
            description: "요청 처리 상태 필터",
          },
          {
            name: "weekStart",
            in: "query",
            schema: { type: "string", format: "date" },
            description: "대상 주의 월요일 날짜 필터",
          },
          {
            name: "maidProfileId",
            in: "query",
            schema: { type: "string", format: "uuid" },
            description: "admin용 메이드 profile 필터",
          },
        ],
        responses: {
          "200": availabilityChangeListResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/availability/change-requests/{requestId}/decision": {
      post: {
        tags: ["Availability"],
        operationId: "decideAvailabilityChange",
        summary: "가능일 변경 요청 승인 또는 반려",
        description:
          "비밀번호 변경을 완료한 active business admin만 호출합니다. 승인하면 새 가능일 version을 만들고 current pointer를 이동하며, 반려하면 요청 결과만 append합니다. 승인 시 최신 sourceVersion, KST 이번 주, 지난 날짜 변경 금지, 활성 메이드, 통보된 배정 충돌을 재검증합니다. 지난 주·오래된 version 요청도 sourceVersion이 맞으면 반려할 수 있습니다. developer는 관리자 권한을 상속하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "requestId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
            description: "변경 요청 ID",
          },
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/AvailabilityDecisionRequest",
              },
            },
          },
        },
        responses: {
          "200": availabilityChangeResponse("변경 요청 결정 완료"),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/availability/candidates": {
      get: {
        tags: ["Availability"],
        operationId: "listAvailabilityCandidates",
        summary: "날짜별 배정 가능 메이드 후보 조회",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. 해당 날짜가 가능하다고 제출한 현재 version의 active maid만 반환하며 developer와 maid는 조회할 수 없습니다. 최대 1,000건의 전체 결과만 성공하며 DB 행 제한으로 잘리거나 전체 건수를 확인할 수 없으면 500 AVAILABILITY_COMMAND_FAILED입니다. 오류를 후보 없음으로 해석하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "workDate",
            in: "query",
            required: true,
            schema: { type: "string", format: "date" },
            description: "후보를 조회할 근무 날짜",
          },
        ],
        responses: {
          "200": availabilityCandidateListResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/assignments/{cleaningTargetId}/change": {
      post: prestartOperation(
        "changeCleaningAssignmentPrestart",
        "시작 전 담당·순서·접근 시간 변경",
        "AssignmentPrestartChangeRequest",
        "Assignment",
        "admin",
        "cleaningTargetId",
      ),
    },
    "/v1/assignments/{cleaningTargetId}/unassign": {
      post: prestartOperation(
        "unassignCleaningAssignmentPrestart",
        "시작 전 담당 해제 — 청소 target 취소 아님",
        "AssignmentPrestartUnassignRequest",
        "Assignment",
        "admin",
        "cleaningTargetId",
      ),
    },
    "/v1/assignments/{cleaningTargetId}/force-recall": {
      get: {
        tags: ["Assignments"],
        operationId: "getAssignmentForceRecallCandidate",
        summary: "관리자 강제 회수 가능 여부",
        description:
          "관리자가 회수할 수 있으면 현재 배정·수행 버전을 반환합니다. candidate가 null이면 회수 버튼을 숨깁니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [{
          name: "cleaningTargetId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
        }],
        responses: {
          "200": {
            description: "가능하면 POST 입력, 불가하면 candidate=null",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["candidate"],
                  additionalProperties: false,
                  properties: {
                    candidate: {
                      anyOf: [{
                        $ref:
                          "#/components/schemas/AssignmentForceRecallRequest",
                      }, { type: "null" }],
                    },
                  },
                },
              },
            },
          },
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
      post: {
        ...prestartOperation(
          "forceRecallCleaningAssignment",
          "관리자 강제 회수",
          "AssignmentForceRecallRequest",
          "AssignmentForceRecallResult",
          "admin",
          "cleaningTargetId",
        ),
        description:
          "현장 완료·미제출 업무를 관리자가 강제 회수합니다. 기존 수행과 사진을 보존하며 응답의 reassignTargetId로 새 담당자를 배정/통보합니다.",
      },
    },
    "/v1/assignments/{cleaningTargetId}/cancel-no-show": {
      post: {
        ...prestartOperation(
          "cancelNoShowCleaningAssignment",
          "관리자 노쇼 퇴실 청소 취소",
          "AssignmentNoShowRequest",
          "AssignmentNoShowReceipt",
          "admin",
          "cleaningTargetId",
        ),
        description:
          "현재 배정 목록에서 noShowCancellation이 있는 퇴실 청소만 관리자가 취소합니다. 메이드는 담당 취소 요청만 가능하며 직접 취소 시 403입니다. 예약은 유지하고 새 청소비를 만들지 않습니다. 상태·버전 충돌은 409입니다. 응답 유실 시 같은 Idempotency-Key와 본문으로 재확인하세요.",
      },
    },
    "/v1/assignments/{cleaningTargetId}/reclean-recovery": {
      post: {
        ...prestartOperation(
          "resolveInspectionRecleanRecovery",
          "검수 반려 후 미배정 재청소 처리",
          "InspectionRecleanRecoveryRequest",
          "InspectionRecleanRecoveryResult",
          "admin",
          "cleaningTargetId",
        ),
        description:
          "객실 접근 시간과 배정 버전을 재검증합니다. 원 담당 업무를 배정 가능한 상태로 전환하거나, 수행 불가를 확인해 유상 대체 건을 미배정으로 생성합니다.",
      },
    },
    "/v1/assignments/{cleaningTargetId}/unavailable-cancel": {
      post: {
        ...prestartOperation(
          "cancelUnavailableCleaningAssignment",
          "수행 불가 메이드 담당 종료 및 일반 재배정 대기",
          "AssignmentUnavailabilityCancellationRequest",
          "AssignmentUnavailabilityCancellation",
          "admin",
          "cleaningTargetId",
        ),
        description:
          "active business admin이 현재 assignment/target/attempt CAS를 확인한 뒤 퇴사·부상·기타 수행 불가 담당을 종료합니다. scheduled attempt는 superseded, in_progress attempt는 interrupted로 보존하며 PIN·offline·제한 capability를 회수합니다. 일반 작업은 같은 target을 unassigned로 유지하고, 0원 inspection reclean은 과거 원장을 취소 보존한 뒤 정상 fee snapshot을 가진 별도 미배정 replacement target을 만듭니다. 후임자는 이 명령에서 정하지 않으며 기존 draft/commit 경로로 배정합니다. 이전 메이드 earning은 만들지 않고 관리자에게 재배정 알림을 남깁니다.",
      },
    },
    "/v1/assignments/{cleaningTargetId}/cancellation-requests": {
      post: prestartOperation(
        "requestAssignmentCancellation",
        "본인 통보 배정 취소 요청",
        "AssignmentCancellationRequest",
        "AssignmentChangeRequest",
        "maid",
        "cleaningTargetId",
      ),
    },
    "/v1/assignment-change-requests/{requestId}/decision": {
      post: prestartOperation(
        "decideAssignmentCancellationRequest",
        "메이드 담당 취소 요청 승인·반려",
        "AssignmentCancellationDecisionRequest",
        "AssignmentChangeRequest",
        "admin",
        "requestId",
      ),
    },
    "/v1/assignment-change-requests": {
      get: {
        tags: ["Assignments"],
        operationId: "listAssignmentChangeRequests",
        summary: "담당 취소 요청 이력 조회",
        description:
          "active admin은 전체, active maid는 본인만 조회합니다. developer는 거부됩니다. 최대 31일/100건이며 cursor로 다음 페이지를 조회합니다. reasonDetail에는 개인정보·PIN·인증정보를 입력하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "maidProfileId",
            in: "query",
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "status",
            in: "query",
            schema: {
              type: "string",
              enum: ["pending", "approved", "rejected", "superseded"],
            },
          },
          ...["from", "to"].map((name) => ({
            name,
            in: "query",
            schema: { type: "string", format: "date-time" },
          })),
          {
            name: "cursor",
            in: "query",
            schema: { type: "string", maxLength: 256 },
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
        ],
        responses: {
          "200": {
            description: "취소 요청 목록",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/AssignmentChangeRequestPage",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/attempts/{attemptId}/start-with-lease": {
      post: {
        ...lifecycleOperation(
          "startAttemptWithLease",
          "온라인 청소 시작과 오프라인 완료 lease 발급",
          "active 본인 maid의 online start 성공과 lease 발급을 원자적으로 수행합니다. 기존 /start 응답은 바뀌지 않으며 기존 /start만 사용한 회차에는 lease가 없습니다. 2시간 TTL·lease 발급 시각 기준 90일 metadata/replay 만료는 재시도·다른 key로 연장할 수 없습니다. lease ID는 credential이 아니며 재연결 때 유효 Supabase Auth 세션이 필요합니다. PIN·사진·개인정보는 lease/오프라인 큐에 저장하지 않습니다.",
          "maid",
          "AttemptWithOfflineLease",
        ),
        parameters: [idempotencyHeader, attemptPathParameter],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AttemptExecutionRequest" },
            },
          },
        },
      },
    },
    "/v1/offline-events": {
      post: {
        ...lifecycleOperation(
          "syncOfflineCompletion",
          "본인 lease의 단일 오프라인 완료 이벤트 동기화",
          "인증된 maid의 active/deactivation_pending/upload_only 상태와 현재 세션을 검증하고, 본인에게 서버가 발급한 lease의 complete_field_work 한 슬롯만 처리합니다. offline start·batch·임의 action은 없습니다(본문 최대 2048 bytes). eventId는 재시도 UUID이며 같은 UUID+payload만 90일 안에서 원 응답을 replay합니다. 같은 lease의 다른 UUID도 새 효과/무제한 row를 만들지 않습니다. 90일은 lease.issuedAt 기준이며 이후 거부하고 영구 tombstone은 남기지 않습니다. 보존 중 만료 lease는 OFFLINE_EVENT_EXPIRED, 이미 삭제/unknown lease는 OFFLINE_LEASE_UNKNOWN이며 모두 재실행하지 않습니다. normalizedOccurredAt=occurredAt+serverOffsetMs이며 ±5분 skew/server anchor/시작~lease 만료/KST 경계를 DB가 검증합니다. 잠금 후 수신이 TTL 이상이거나 취소/인계/시계·날짜 충돌이면 quarantined이고 수행 성공이 아닙니다. unknown/타인 lease와 revoked session은 거부합니다. Idempotency-Key/X-Request-ID를 이벤트 원장 식별로 사용하지 않습니다.",
          "maid",
          "OfflineSyncResult",
        ),
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/OfflineCompletionRequest" },
            },
          },
        },
      },
    },
    "/v1/offline-quarantines": {
      get: {
        ...lifecycleOperation(
          "listOfflineQuarantines",
          "관리자 오프라인 격리 기록 조회",
          "active business admin 전용입니다. 최대 31일·100건·cursor 조회이며 90일 metadata horizon 밖 기록은 반환하지 않습니다. 기본 조회는 최근 7일입니다. 원 client event UUID/hash/offset/body는 반환하지 않고 발생 시각은 서버가 계산한 후보 시각이며 신뢰된 수행 완료를 뜻하지 않습니다.",
          "admin",
          "OfflineQuarantinePage",
        ),
        parameters: [
          {
            name: "from",
            in: "query",
            schema: { type: "string", format: "date-time" },
          },
          {
            name: "to",
            in: "query",
            schema: { type: "string", format: "date-time" },
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
          {
            name: "cursor",
            in: "query",
            schema: { type: "string", minLength: 1, maxLength: 256 },
          },
        ],
      },
    },
    "/v1/offline-quarantines/{quarantineId}": {
      get: {
        ...lifecycleOperation(
          "getOfflineQuarantine",
          "관리자 격리 기록과 현재 수행 CAS 확인",
          "과거 회차 복구 권한을 부여하지 않습니다. currentAttempt는 현재 유효 배정에 연결된 안전한 DTO 또는 null이며 correction 전에 status/executionVersion을 확인합니다. 원문 event UUID/clock offset/PII/PIN은 반환하지 않습니다.",
          "admin",
          "OfflineQuarantine",
        ),
        parameters: [
          {
            name: "quarantineId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
      },
    },
    "/v1/offline-quarantines/{quarantineId}/resolve": {
      post: {
        ...lifecycleOperation(
          "resolveOfflineQuarantine",
          "관리자 격리 기록 판정 또는 현재 회차 완료 정정",
          "record_only/reject_effect는 수행 상태를 바꾸지 않습니다. correction_link는 현재 유효 in_progress 회차·본인 소유/source/CAS와 검증 가능한 기존 normalizedOccurredAt만 명시 확인하여 별도 correction audit로 연결합니다. 새 correctedAt 입력·과거 인계/종료 회차 복구·ready/검수/수익 생성은 금지합니다. 격리 원 이벤트는 그대로 보존됩니다. 응답 effectiveAt/recordedAt은 관리자 결정 시각이며 물리 완료 정본은 attempt.fieldCompletedAt입니다. 판정 receipt도 lease 발급 기준 90일 안에서만 보존합니다.",
          "admin",
          "OfflineResolutionResult",
        ),
        parameters: [
          idempotencyHeader,
          {
            name: "quarantineId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/OfflineResolutionRequest" },
            },
          },
        },
      },
    },
    "/v1/attempts/lifecycle-impact": {
      get: {
        ...lifecycleOperation(
          "getAttemptLifecycleImpact",
          "관리자 수행 수명주기 영향 조회",
          "현재 assignment 한 건의 attempt, 계정 lifecycle version, target version 및 제한 권한 metadata만 조회합니다. 명령 전에 CAS 입력을 확보하고 최신 값을 다시 확인합니다. business admin 전용이며 무제한 목록·PII 조회가 아닙니다.",
          "admin",
          "AttemptLifecycleImpact",
        ),
        parameters: [
          {
            name: "assignmentId",
            in: "query",
            required: true,
            schema: { type: "string", format: "uuid" },
            description:
              "명령을 검토할 현재 통보 배정 한 건. 추가·중복 query는 거부합니다.",
          },
        ],
      },
    },
    "/v1/attempts/{attemptId}/lifecycle": {
      post: {
        ...lifecycleOperation(
          "manageAttemptLifecycle",
          "관리자 수행 중단·인계 및 제한 권한 결정",
          "active business admin이 영향 조회의 CAS로 현재 한 건 2시간 마무리, 완료 뒤 24시간 업로드·제출 권한, 즉시 중단·인계, 만료된 미착수 scheduled 해소 중 하나를 명시합니다. TTL은 서버가 고정하며 연장 입력은 없습니다. 인계의 새 일정은 현재 예약/source/점유로 재검증하고 새 maid 시작 검증도 유지합니다. 재청소의 다른 maid 인계는 금지합니다. 일반 계정 변경의 Auth ban/session 폐기 경로를 재사용하지 않습니다. 사진·제출 API는 아직 구현하지 않습니다.",
          "admin",
          "AttemptLifecycleResult",
        ),
        parameters: [idempotencyHeader, attemptPathParameter],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AttemptLifecycleRequest" },
            },
          },
        },
      },
    },
    "/v1/limited/attempts": {
      get: {
        ...lifecycleOperation(
          "listLimitedAttempts",
          "기존 로그인 세션의 본인 제한 업무 찾기",
          "최초 제한 전환 때 동결한 기존 live Supabase session만 허용합니다. 새 로그인·bearer 복구 credential·TTL 연장은 없으며 일반 login/me는 active-only입니다. 본인 live capability의 최소 ID/version/status/kind/actions/발급·만료 metadata만 UUID 오름차순으로 반환합니다. query는 없으며 1000건 초과는 partial response 대신 안전하게 실패합니다. 적격 세션에 live grant가 없으면 items=[]입니다. PIN·객실·고객정보·raw grant/session/digest를 반환하지 않습니다. 프런트 cold-boot 복원 구현·운영 제공은 별도입니다.",
          "maid",
          "LimitedAttemptDiscovery",
        ),
      },
    },
    "/v1/limited/attempts/{attemptId}": {
      get: {
        ...lifecycleOperation(
          "getLimitedAttempt",
          "본인 제한 수행 범위 조회",
          "기존 Supabase Auth 사용자와 최초 제한 전환 때 동결한 유효 세션, 최신 maid profile, 정확한 attempt/revision, 미만료 DB capability를 모두 확인합니다. active(인계 뒤 증빙 범위)·deactivation_pending·upload_only만 후보이며 상태만으로 허용하지 않습니다. 별도 bearer capability token을 발급하지 않고 PIN·사진·현재 target 상세를 노출하지 않습니다. 이 조회는 실행 endpoint가 아닙니다. upload/validate/submit은 각각 현재 photo/submission 전용 경로에서 다시 검증하며 evidence_upload로 전체 제출하거나 사진 원본을 읽을 수 없습니다.",
          "maid",
          "LimitedAttempt",
        ),
        parameters: [
          attemptPathParameter,
          {
            name: "assignmentRevision",
            in: "query",
            required: true,
            schema: {
              type: "integer",
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER,
            },
            description:
              "제한 권한에 동결된 배정 revision. 추가·중복 query는 거부합니다.",
          },
        ],
      },
    },
    "/v1/limited/attempts/{attemptId}/complete-field-work": {
      post: {
        ...lifecycleOperation(
          "completeLimitedFieldWork",
          "현재 한 건 제한 권한으로 물리 완료",
          "finish_current의 2시간 hard expiry 안에서 본인 in_progress 한 건만 완료합니다. 현재 세션·권한·revision·execution CAS를 transaction에서 재검증합니다. 성공 후 execution capability를 종료하고 upload_only로 전환합니다. 응답 유실 뒤 동일 요청 receipt replay는 허용하지만 TTL 연장·새 수행 권한을 만들지 않습니다. revoked session은 replay도 차단합니다. 사진은 선행조건이 아니며 제출·검수·ready·earning을 생성하지 않습니다.",
          "maid",
          "LimitedAttemptLifecycleResult",
        ),
        parameters: [idempotencyHeader, attemptPathParameter],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AttemptExecutionRequest" },
            },
          },
        },
      },
    },
    "/v1/cleaning/performer-corrections/preview": {
      "post": {
        "tags": [
          "Assignments",
        ],
        "operationId": "previewCleaningPerformerCorrection",
        "summary": "청소 담당 변경 미리보기",
        "description":
          "배정 ID 또는 제출 ID 중 하나와 새 메이드 및 사유를 전달합니다. 금액은 부호가 있는 원 단위입니다. 토큰 유효기간은 5분입니다.",
        "security": [
          {
            "bearerAuth": [],
          },
        ],
        "x-required-roles": [
          "admin",
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/PerformerCorrectionPreviewInput",
              },
            },
          },
        },
        "responses": {
          "200": {
            "description": "청소 담당 변경 미리보기",
            "headers": {
              "Cache-Control": noStoreHeader,
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/PerformerCorrectionPreview",
                },
              },
            },
          },
          "400": error,
          "401": error,
          "403": error,
          "404": error,
          "409": error,
          "413": error,
          "415": error,
          "500": error,
          "503": error,
        },
      },
    },
    "/v1/cleaning/performer-corrections": {
      "post": {
        "tags": [
          "Assignments",
        ],
        "operationId": "confirmCleaningPerformerCorrection",
        "summary": "청소 담당 변경 확정",
        "description":
          "마지막 미리보기 토큰과 요청 키로 확정합니다. 상태가 달라졌다면 새 미리보기를 요청합니다.",
        "security": [
          {
            "bearerAuth": [],
          },
        ],
        "x-required-roles": [
          "admin",
        ],
        "parameters": [
          idempotencyHeader,
        ],
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/PerformerCorrectionConfirmInput",
              },
            },
          },
        },
        "responses": {
          "201": {
            "description": "청소 담당 변경 확정",
            "headers": {
              "Cache-Control": noStoreHeader,
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/PerformerCorrectionReceipt",
                },
              },
            },
          },
          "400": error,
          "401": error,
          "403": error,
          "404": error,
          "409": error,
          "413": error,
          "415": error,
          "500": error,
          "503": error,
        },
      },
      "get": {
        "tags": [
          "Assignments",
        ],
        "operationId": "listCleaningPerformerCorrections",
        "summary": "업무별 담당 변경 이력",
        "description":
          "배정 ID 또는 제출 ID 중 하나를 지정합니다. 메이드는 자신이 참여한 변경 이력만 조회합니다.",
        "security": [
          {
            "bearerAuth": [],
          },
        ],
        "x-required-roles": [
          "admin",
          "maid",
        ],
        "parameters": [
          {
            "name": "assignmentId",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "format": "uuid",
            },
          },
          {
            "name": "submissionId",
            "in": "query",
            "required": false,
            "schema": {
              "type": "string",
              "format": "uuid",
            },
          },
          {
            "name": "beforeRevision",
            "in": "query",
            "required": false,
            "schema": {
              "type": "integer",
              "minimum": 1,
            },
          },
          {
            "name": "limit",
            "in": "query",
            "required": false,
            "schema": {
              "type": "integer",
              "minimum": 1,
              "maximum": 100,
              "default": 50,
            },
          },
        ],
        "responses": {
          "200": {
            "description": "업무별 담당 변경 이력",
            "headers": {
              "Cache-Control": noStoreHeader,
            },
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/PerformerCorrectionHistory",
                },
              },
            },
          },
          "400": error,
          "401": error,
          "403": error,
          "404": error,
          "409": error,
          "500": error,
          "503": error,
        },
      },
    },
    "/v1/attempts/current/batch": {
      post: {
        tags: ["Attempts"],
        operationId: "listCurrentAttemptSummaries",
        summary: "내 업무 카드의 현재 수행 상태 일괄 조회",
        description:
          "본인에게 현재 통보된 배정만 입력 순서로 반환합니다. 수행 회차 생성 전이면 attempt는 null입니다. 권한이 없거나 회수된 배정 및 미존재 ID는 항목을 생략합니다. 대소문자만 다른 중복 ID도 거부합니다. 최대 64 KiB JSON의 읽기 전용 요청입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid"],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/CurrentAttemptBatchRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "접근 가능한 배정의 수행 상태와 버전",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CurrentAttemptBatchResponse",
                },
              },
            },
          },
          "400": error,
          "401": error,
          "403": error,
          "413": error,
          "415": error,
          "500": error,
          "503": error,
        },
      },
    },
    "/v1/attempts/current": {
      get: {
        tags: ["Attempts"],
        operationId: "getCurrentAttempt",
        summary: "본인 통보 배정의 수행 회차와 CAS version 조회",
        description:
          "비밀번호 변경을 완료한 active maid 전용입니다. 정확한 본인 current/notified assignmentId 한 건만 조회하며 attempt 활성화 전에는 null을 반환합니다. 미통보·종료 배정·다른 메이드·존재하지 않는 배정은 ATTEMPT_ACCESS_REQUIRED로 차단합니다. 목록/history API가 아니며 현재 객실·PIN·고객명·사진 snapshot은 반환하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid"],
        parameters: [
          {
            name: "assignmentId",
            in: "query",
            required: true,
            schema: { type: "string", format: "uuid" },
            description:
              "본인에게 실제 통보된 현재 assignment revision ID. 중복·추가 query는 금지합니다.",
          },
        ],
        responses: {
          "200": {
            description: "허용된 배정의 수행 회차 또는 활성화 대기 null",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["attempt"],
                  properties: {
                    attempt: {
                      anyOf: [
                        { $ref: "#/components/schemas/AttemptExecution" },
                        { type: "null" },
                      ],
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/attempts/{attemptId}/start": {
      post: attemptMutationOperation(
        "startCleaning",
        "온라인 현장 청소 시작",
        "active maid 본인의 현재 통보 배정과 scheduled attempt만 시작합니다. executionVersion·assignment ID/revision CAS와 최신 접근 시각·source·실제 점유를 DB에서 검증하며 한 메이드의 in_progress는 최대 한 건입니다. 온라인 시작만 허용하고 lease/PIN/사진/오프라인 claim을 발급하지 않습니다. 같은 Idempotency-Key와 같은 본문은 기존 결과를 replay하고 다른 본문은 IDEMPOTENCY_KEY_REUSED입니다.",
      ),
    },
    "/v1/attempts/{attemptId}/complete-field-work": {
      post: attemptMutationOperation(
        "completeFieldWork",
        "물리적인 현장 청소 완료 선언",
        "active maid 본인의 현재 통보 배정에 연결된 in_progress attempt만 field_completed로 전이합니다. 사진은 선행조건이 아니며 사진 완전성은 이후 submission gate입니다. 이미 적법하게 시작한 수행은 자정·마감 경과·정상 checkout만으로 완료를 막지 않지만 최신 권한·취소 여부·assignment identity·execution CAS는 다시 검증합니다. room ready·검수 승인·earning·payroll·submission·upload capability는 생성하지 않습니다. client timestamp와 임의 payload는 금지하며 같은 요청 재시도는 성공 receipt를 replay합니다.",
      ),
    },
    "/v1/attempts/{attemptId}/checkout-not-completed": {
      post: {
        tags: ["Checkout incidents"],
        operationId: "reportCheckoutNotCompleted",
        summary: "자동 체크아웃 객실의 고객 잔류 신고",
        description:
          "비밀번호 변경을 완료한 active maid가 본인 current/notified checkout attempt에서 field completion 전에만 신고합니다. PIN 공개 전후와 청소 시작 전후를 지원하며 신고 즉시 이후 PIN 접근, 수행 완료, 제출·검수, 재배정을 차단합니다. 이미 화면에 공개된 PIN을 회수했다고 표현하지 않으며 향후 접근 lease만 폐기합니다. 신고·감사·모든 active business admin 알림과 delivery intent는 같은 transaction으로 commit됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid"],
        parameters: [photoPathId("attemptId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/CheckoutIncidentReportRequest",
              },
            },
          },
        },
        responses: {
          "201": {
            description: "중복 없이 생성되거나 replay된 open 사건",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CheckoutIncidentEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/checkout-incidents": {
      get: {
        tags: ["Checkout incidents"],
        operationId: "listCheckoutIncidents",
        summary: "관리자 미해결 퇴실 미진행 사건 목록",
        description:
          "active/password-complete business admin만 현재 open 사건을 조회합니다. roomId·cleaningTargetId·serviceDate를 조합하여 필터링하며 serviceDate는 신고에 연결된 불변 assignment 날짜입니다. reportedAt·incidentId 내림차순의 서명 cursor는 actor와 모든 필터에 바인딩되고 microsecond를 보존합니다. 페이지마다 현재 open 상태를 읽으므로 새 신고는 첫 페이지를 새로고침합니다. allowedDecisions는 메뉴 안내일 뿐 권한이나 확정 snapshot이 아닙니다. 결정 전 기존 상세 조회에서 최신 version·impactFingerprint를 받아야 합니다. 조회는 사건 freeze·coordination·원장·알림을 변경하지 않습니다. 고객·신고자·예약 정보와 PIN은 반환하지 않습니다. 모든 응답은 no-store입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "roomId",
            in: "query",
            required: false,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "cleaningTargetId",
            in: "query",
            required: false,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "serviceDate",
            in: "query",
            required: false,
            schema: { type: "string", format: "date" },
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
          },
        ],
        responses: {
          "200": {
            description:
              "최대 limit개의 open 사건과 마지막 반환 행에 연결된 nullable cursor",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CheckoutIncidentListEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/checkout-incidents/{incidentId}": {
      get: {
        tags: ["Checkout incidents"],
        operationId: "getCheckoutIncident",
        summary: "퇴실 미진행 사건 조회",
        description:
          "active/password-complete business admin 또는 신고·통보 이력이 있는 maid만 안전한 사건 projection을 조회합니다. 고객명·전화번호·PIN·lease·request hash는 반환하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [photoPathId("incidentId")],
        responses: {
          "200": {
            description: "권한이 검증된 사건과 현재 결정",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CheckoutIncidentEnvelope",
                },
              },
            },
          },
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/checkout-incidents/{incidentId}/decision": {
      post: {
        tags: ["Checkout incidents"],
        operationId: "decideCheckoutIncident",
        summary: "퇴실 미진행 사건 확인·일정·책임 구간 확정",
        description:
          "active/password-complete business admin만 EXTEND_CHECKOUT, CONFIRM_DEPARTED, FALSE_REPORT 중 하나를 version CAS와 조회 응답의 서버 계산 impact fingerprint로 확정합니다. 기존 checkout target과 과거 assignment/attempt는 보존하고 새 assignment revision 및 필요 시 새 scheduled attempt를 생성합니다. 중단된 수행에는 earning·penalty를 만들지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("incidentId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/CheckoutIncidentDecisionRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "원자적으로 해결된 사건과 결정",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CheckoutIncidentEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/assignments": {
      get: {
        tags: ["Assignments"],
        operationId: "listAssignments",
        summary: "서비스 날짜별 청소 배정 조회",
        description:
          "비밀번호 변경을 완료한 active business admin은 날짜 전체를, active maid는 본인에게 실제 통보된 revision만 조회합니다. includeHistory=false가 기본이며 현재 통보 배정만 반환합니다. true이면 본인의 과거 실제 통보된 superseded revision도 포함하지만 미통보 draft와 다른 메이드의 revision은 숨깁니다. 카드에는 target 생성 당시 종류·객실 타입·구역·요금·nullable 예상시간과 assignment별 이월·attempt·submission 상태를 함께 반환합니다. scheduleSnapshot은 해당 revision의 불변 일정이며 legacy 부재는 null입니다. currentDeparture는 현재 목록의 exact current notified 업무만 별도로 관찰하며 includeHistory=true에서는 모든 행이 null입니다. 예정/실제 퇴실·다음 guest check-in·객실 이동 시각을 구분하고 일정 표시만으로 수행 권한을 부여하지 않습니다. 메이드의 기본 업무 조회에서는 반려 회차를 숨기고 최종 승인된 재청소를 완료일 또는 승인일에 포함합니다. 예정일은 배정 스냅숏 값을 보존합니다. developer는 업무 배정을 조회할 수 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "serviceDate",
            in: "query",
            required: true,
            schema: { type: "string", format: "date" },
            description:
              "조회할 예정 청소일(YYYY-MM-DD, 한국 시간). 과거 날짜와 includeHistory 조회는 각 배정 버전의 planningDate를 사용합니다.",
          },
          {
            name: "maidProfileId",
            in: "query",
            schema: { type: "string", format: "uuid" },
            description:
              "admin 선택 필터. maid가 다른 profile ID를 전달하면 ASSIGNMENT_ACCESS_REQUIRED입니다.",
          },
          {
            name: "includeHistory",
            in: "query",
            schema: { type: "boolean", default: false },
            description:
              "종료된 과거 immutable revision 포함 여부. maid는 본인에게 실제 통보된 과거 revision만 포함하며 target의 모든 이력을 조회하는 권한이 아닙니다.",
          },
        ],
        responses: {
          "200": assignmentListResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/assignments/{cleaningTargetId}/history": {
      get: {
        tags: ["Assignments"],
        operationId: "getAssignmentHistory",
        summary: "청소 대상의 배정 revision 이력 조회",
        description:
          "active business admin은 전체 revision을 조회하고 active maid는 본인에게 실제 통보된 revision만 조회합니다. 과거 superseded revision도 통보 사실이 있으면 읽기 전용으로 보존합니다. 한 번 통보받은 target이라도 미통보 draft·다른 메이드의 revision·현재 target version은 공개하지 않습니다. 객실 ID/번호는 당시 notified snapshot이고 타입·요금·template은 target 생성 snapshot이므로 현재 master-data로 덮지 않습니다. scheduleSnapshot도 해당 통보 revision에 고정되며 현재 다른 담당자의 예약/일정으로 재수화하지 않습니다. currentDeparture는 현재 행을 포함해 항상 null입니다. 본인의 실제 통보 이력이 없으면 ASSIGNMENT_ACCESS_REQUIRED입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "cleaningTargetId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
            description: "청소 대상 ID",
          },
        ],
        responses: {
          "200": assignmentListResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/assignments/drafts": {
      post: {
        tags: ["Assignments"],
        operationId: "saveAssignmentDraft",
        summary: "미통보 청소 배정 draft 저장",
        description:
          "비밀번호 변경을 완료한 active business admin만 호출합니다. cleaning target row lock, expectedAssignmentVersion CAS, scoped Idempotency-Key로 현재 draft를 새 immutable revision으로 교체합니다. 이 명령은 알림·outbox·attempt를 생성하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AssignmentDraftRequest" },
            },
          },
        },
        responses: {
          "201": assignmentItemResponse("청소 배정 draft 저장 완료"),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/assignments/preview": {
      post: {
        tags: ["Assignments"],
        operationId: "previewAssignments",
        summary: "배정 가능 수·요금 균형·동선 기반 배정 초안 계산",
        description:
          "비밀번호 변경을 완료한 active business admin 전용이며 KST 오늘/내일만 허용합니다. 예상 시간 정책은 폐기되어 없어도 실행되며 template durationMinutes, 객실 타입 기본값, 임의 1분을 판단에 사용하지 않습니다. availableFrom/dueAt과 실제 예약 구간처럼 명시된 사실만 검증하고 가상 종료시각을 만들지 않습니다. 진행 중인 메이드도 현재 업무를 고정한 채 당일 후속 sequence의 계획 후보가 될 수 있으나 동시 현장 시작은 허용하지 않습니다. 성공 preview는 assignment/attempt/audit/receipt/알림을 만들지 않습니다. 기존 담당·순서·재청소 귀속을 유지하며 추천 순위는 strategy를 따릅니다. previewSeed는 상관관계 호환 필드이며 동률 결정을 바꾸지 않습니다. 관리자가 수정한 뒤 저장과 통보는 기존 draft/commit API에서 CAS를 다시 검증해야 합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AssignmentPreviewRequest" },
            },
          },
        },
        responses: {
          "200": {
            description: "저장되지 않은 배정 초안",
            headers: {
              "Cache-Control": {
                schema: { type: "string", const: "no-store" },
              },
            },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/AssignmentPreviewResult",
                },
              },
            },
          },
          "400": assignmentPreviewErrorResponse,
          "401": assignmentPreviewErrorResponse,
          "403": assignmentPreviewErrorResponse,
          "409": assignmentPreviewErrorResponse,
          "422": assignmentPreviewErrorResponse,
          "500": assignmentPreviewErrorResponse,
        },
      },
    },
    "/v1/assignment-preview/duration-policy": {
      get: {
        tags: ["Assignments"],
        operationId: "getAssignmentDurationPolicy",
        summary: "폐기된 청소시간 정책의 과거 확정본 조회",
        deprecated: true,
        description:
          "active business admin 전용 과거 호환 read-only API입니다. 반환되는 정책은 신규 배정 preview 판단에 사용되지 않으며 미확정 이력은 durationPolicy=null입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        responses: {
          "200": {
            description: "현재 확정 정책 또는 null",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/AssignmentDurationPolicyEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
      post: {
        tags: ["Assignments"],
        operationId: "confirmAssignmentDurationPolicy",
        summary: "폐기된 청소시간 정책 확정 API",
        deprecated: true,
        description:
          "예상 시간 정책 폐기로 더 이상 새 version을 생성하지 않습니다. 과거 client 호환을 위해 경로만 유지하고 active business admin 요청에 ASSIGNMENT_DURATION_POLICY_RETIRED(410)를 반환합니다. 기존 정책·감사·receipt 이력은 변경하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/AssignmentDurationPolicyRequest",
              },
            },
          },
        },
        responses: {
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "410": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/admin/reclean-templates": {
      get: {
        tags: ["Cleaning Templates"],
        operationId: "listRecleanTemplates",
        summary: "객실 타입별 재청소 기준 게시 상태 조회",
        description:
          "활성 업무 관리자가 타입별 선택 작업 지시를 조회합니다. 첫 게시 전에는 configured=false, expectedVersion=0, currentPublished=null입니다. 검수 반려는 이 조회나 게시 여부와 관계없이 가능합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        responses: {
          "200": developerResponse("타입별 재청소 기준", "templates", {
            $ref: "#/components/schemas/RecleanTemplateCatalog",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
      post: {
        tags: ["Cleaning Templates"],
        operationId: "publishRecleanTemplate",
        summary: "한 객실 타입의 재청소 작업 지시와 소요 시간 게시",
        description:
          "관리자가 공통 작업 지시와 소요 시간을 지정할 때 사용하는 선택 기능입니다. 게시 후 새로 생성되는 재청소에만 적용합니다. 이미 배정된 재청소는 당시 지시를 유지합니다. 같은 요청 키와 내용은 같은 결과를 반환합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: reservationRequestBody("PublishRecleanTemplateRequest"),
        responses: {
          "201": developerResponse("게시한 재청소 기준", "template", {
            $ref: "#/components/schemas/NewlyPublishedRecleanTemplate",
          }),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "413": errorResponse,
          "415": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/cleaning-templates": {
      get: {
        tags: ["Cleaning Templates"],
        operationId: "listCleaningTemplates",
        summary: "객실 유형별 현재 퇴실 청소 템플릿 조회",
        description:
          "비밀번호 변경을 완료한 active business admin의 live session 전용입니다. 기존 네 유형과 활성 신규 타입을 반환하고 미설정 유형은 configured=false/currentPublished=null입니다. 예약 차단을 숨기는 fallback이나 운영 seed를 만들지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [{
          name: "cleaningKind",
          in: "query",
          required: true,
          schema: { const: "checkout" },
          description: "현재 확정 범위는 checkout만 지원합니다.",
        }],
        responses: {
          "200": {
            description: "객실 유형별 현재 게시 상태",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CleaningTemplateCatalogEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
      post: {
        tags: ["Cleaning Templates"],
        operationId: "publishCleaningTemplate",
        summary: "퇴실 청소 템플릿의 불변 새 버전 게시",
        description:
          "active business admin/live session 전용 command입니다. 한 객실 유형의 current published version을 expectedVersion(최초 0)으로 CAS 검증하고, 기존 published를 retired로 보존한 뒤 immutable version과 normalized slot rows를 원자 게시합니다. 기본 v9 요청은 cleaning-proof/bomb-proof/issue-proof의 정규 3개 사진 모음이며 사진 3장이나 업로드 순서를 뜻하지 않습니다. 기존 v8 A-contract 게시도 호환되고, maxPhotos 없는 pre-A 요청은 완료 receipt 재생만 허용하며 과거 snapshot은 재작성하지 않습니다. 같은 actor/command/Idempotency-Key와 canonical request hash는 replay되고 다른 payload 재사용은 409입니다. #382에 따라 역할별 정규 객체의 배열 위치만 다른 6개 순서를 모두 허용합니다. 서버는 displayOrder로 정렬해 canonical request hash·저장·응답을 유지하고 역할별 key/order/label/필수 여부/최대 수 및 중복·누락 검증은 바꾸지 않습니다. 신규 타입의 일반 청소 기준은 cleaning-proof의 description에 직접 작성합니다. 게시 전에는 해당 타입을 배정할 수 없습니다. 게시 자체는 수신자의 행동을 요구하지 않아 notification/outbox를 만들지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/PublishCleaningTemplateRequest",
              },
            },
          },
        },
        responses: {
          "201": {
            description: "새로 게시된 불변 템플릿 버전",
            content: {
              "application/json": {
                schema: {
                  $ref:
                    "#/components/schemas/PublishedCleaningTemplateEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/cleaning-history": {
      get: {
        tags: ["Cleaning History"],
        operationId: "listCleaningHistory",
        summary: "청소 완료 이력 기간·객실·실제 수행자 검색",
        description:
          "date 단독 또는 fromDate와 toDate를 함께 지정합니다. KST 현장 완료일 양끝 포함 최대 31일입니다. 실제 수행자·호실·유형과 검색어를 모두 적용한 뒤 최신순으로 나눕니다. 메이드는 본인 이력만 조회합니다. 객실 표시는 수행 당시 정보이며 수행자 이름은 현재 표시명입니다. 급여 정정 화면은 상세에서 최신 pay와 completion을 확인하세요.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "date",
            in: "query",
            required: false,
            schema: { type: "string", format: "date" },
            description:
              "기존 7일 조회의 마지막 날짜입니다. 기간과 함께 사용할 수 없습니다.",
          },
          ...["fromDate", "toDate"].map((name) => ({
            name,
            in: "query",
            required: false,
            schema: { type: "string", format: "date" },
            description: name === "fromDate" ? "기간 시작일" : "기간 종료일",
          })),
          ...["roomNumber", "roomTypeCode"].map((name) => ({
            name,
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 40 },
            description: "수행 당시 기록과 정확히 일치하는 값",
          })),
          {
            name: "cleaningKind",
            in: "query",
            required: false,
            schema: {
              type: "string",
              enum: ["checkout", "stayover", "additional", "reclean"],
            },
          },
          {
            name: "maidProfileId",
            in: "query",
            required: false,
            schema: { type: "string", format: "uuid" },
            description: "admin 선택 필터입니다. maid는 본인 ID만 허용됩니다.",
          },
          {
            name: "query",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 80 },
            description:
              "객실 snapshot 번호·타입 code/name 또는 현재 수행자 표시명 검색",
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 4096 },
            description:
              "이전과 동일한 검색 조건으로 nextCursor를 전달합니다. 기존 조회는 최대 1024자입니다.",
          },
        ],
        responses: {
          "200": {
            description: "청소 완료 이력",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CleaningHistoryPage" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/cleaning-history/{submissionId}/revisions": {
      post: {
        ...submissionOperation(
          "reviseCompletedCleaning",
          "본인 청소 제출본 당일 수정",
          "maid",
          "CleaningRevisionResult",
        ),
        tags: ["Cleaning History"],
        description:
          "최초 제출 다음 한국 자정 전까지 전체 수정본을 보냅니다. 증빙은 항목 전체에서 중복 금지, 특이사항 사진은 총 10장까지입니다. 담당 변경·후속 투숙·기한 만료는 CLEANING_REVISION_CLOSED, 오래된 화면은 SUBMISSION_VERSION_CONFLICT입니다. 원 제출, 이미 적립된 금액과 사진 보존 기한은 유지됩니다.",
        parameters: [photoPathId("submissionId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CleaningRevisionRequest" },
            },
          },
        },
      },
    },
    "/v1/cleaning-history/{submissionId}/pay-adjustments": {
      post: {
        ...submissionOperation(
          "adjustCleaningSubmissionPay",
          "관리자 청소비 총액 정정 또는 폭탄방 추가금 결정",
          "admin",
          "CleaningPayResult",
        ),
        tags: ["Cleaning History"],
        description:
          "제출 상세를 확인한 관리자가 total에 변경 후 총액, bomb_bonus에 최초 추가금(0원은 미지급)을 지정합니다. 두 경우 모두 사유가 필요합니다. 제출·급여 버전 또는 금액이 달라지면 CLEANING_PAY_STALE, 동일 총액이면 CLEANING_PAY_UNCHANGED, 이미 판정한 추가금은 CLEANING_BONUS_UNAVAILABLE입니다. 지급한 기록을 보존하고 차액만 정산합니다.",
        parameters: [photoPathId("submissionId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CleaningPayRequest" },
              example: {
                expectedRevision: 1,
                expectedPayRevision: 0,
                expectedAmount: 12000,
                kind: "total",
                amount: 15000,
                reason: "현장 추가 작업 확인",
              },
            },
          },
        },
      },
    },
    "/v1/cleaning-history/{submissionId}": {
      get: {
        tags: ["Cleaning History"],
        operationId: "getCleaningHistorySubmission",
        summary: "청소 이력 사진·제출 상세 조회",
        description:
          "관리자 또는 실제 수행자만 조회합니다. 사진은 인증된 content API로 별도 조회하며 일반 사진은 검수 결정 후 168시간 보관합니다. 이력과 정산 metadata는 보존합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [{
          name: "submissionId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
        }],
        responses: {
          "200": {
            description: "본인 또는 관리자 청소 이력 상세",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["submission"],
                  properties: {
                    submission: {
                      $ref: "#/components/schemas/CleaningHistorySubmission",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/work-history": {
      get: {
        tags: ["Work History"],
        operationId: "listWorkHistory",
        summary: "주간 업무 기록 조회",
        description:
          "active/password-complete admin과 maid의 live session 전용입니다. KST 월요일부터 일요일까지 current availability의 가능일, 각 배정 버전의 예정 청소일 기준 담당 통보 이력, fieldCompletedAt의 실제 KST 완료일을 독립 flag로 반환합니다. 같은 메이드·날짜의 여러 작업은 1일로 집계합니다. maidDisplayName은 과거 snapshot이 아니라 현재 profile 표시명입니다. 잘못된 query/cursor는 각각 INVALID_WORK_HISTORY_QUERY/INVALID_WORK_HISTORY_CURSOR로 반환하며 Fastify와 Edge가 같은 stable 오류 계약을 사용합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "weekStart",
            in: "query",
            required: true,
            schema: { type: "string", format: "date" },
            description: "Asia/Seoul 업무 주차의 월요일 날짜",
          },
          {
            name: "maidProfileId",
            in: "query",
            required: false,
            schema: { type: "string", format: "uuid" },
            description: "admin 선택 필터입니다. maid는 본인 ID만 허용됩니다.",
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description: "응답 nextCursor를 그대로 전달합니다.",
          },
        ],
        responses: {
          "200": {
            description: "주간 업무 기록",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/WorkHistoryPage" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/assignments/commit-impact": {
      get: {
        tags: ["Assignments"],
        operationId: "getAssignmentCommitImpact",
        summary: "청소 배정 알림 확정 사전 영향도 조회",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. 오늘/내일 서비스 날짜의 현재 draft를 최신 객실 일정·메이드 상태·가능일 version과 다시 대조합니다. 예약 저장 시 생성된 미래 checkout 계획도 포함하지만 실제 checkout 전 attempt/PIN/현장 시작은 금지됩니다. 일정 변경으로 stale이 된 draft는 재저장하고 통보된 계획은 explicit replan해야 합니다. 응답 fingerprint는 POST /v1/assignments/commit의 optimistic concurrency gate이며 이 조회는 상태를 변경하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "serviceDate",
            in: "query",
            required: true,
            schema: { type: "string", format: "date" },
            description: "KST 기준 오늘 또는 내일인 서비스 날짜",
          },
        ],
        responses: {
          "200": assignmentCommitImpactResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/assignments/commit": {
      post: {
        tags: ["Assignments"],
        operationId: "commitAndNotifyAssignments",
        summary: "선택한 청소 배정 알림 확정",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. preflight fingerprint와 선택한 draft의 assignment/availability version을 모두 재검증한 뒤 선택 부분집합을 단일 transaction으로 notified 상태로 전환하고 메이드 notification 및 persistent outbox를 기록합니다. 일부 항목만 실패하는 처리는 없으며 attempt나 외부 네트워크 호출은 생성하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AssignmentCommitRequest" },
            },
          },
        },
        responses: {
          "200": assignmentCommitResultResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/push-subscriptions": {
      post: {
        tags: ["Push Subscriptions"],
        operationId: "registerWebPushSubscription",
        summary: "본인 Web Push 구독 등록·회전",
        description:
          "비밀번호 변경을 완료한 active admin/maid와 현재 live Auth session만 허용합니다. 먼저 config에서 받은 actor/session-bound bindingProof를 그대로 보내야 하며 client가 keyVersion을 선택할 수 없습니다. 최초 등록과 exact replay는 expectedCurrent 없이, endpoint·key·session 변경은 현재 subscriptionId/version CAS와 함께 요청합니다. live session당 1개, profile당 5개, 동일 endpoint 전역 1개이며 다른 profile 충돌은 소유자 정보 없이 409입니다. endpoint와 key는 응답·로그·감사에 노출되지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/WebPushSubscriptionRegisterRequest",
              },
            },
          },
        },
        responses: {
          "201": {
            description: "등록 또는 회전된 안전한 logical subscription",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/WebPushSubscriptionEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "429": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/push-subscriptions/config": {
      get: {
        tags: ["Push Subscriptions"],
        operationId: "getWebPushSubscriptionConfig",
        summary: "현재 Web Push 공개 VAPID 설정 조회",
        description:
          "비밀번호 변경을 완료한 active admin/maid의 live Auth session에만 현재 서버 선택 VAPID 공개키와 10분짜리 actor/profile/session-bound opaque bindingProof를 반환합니다. client는 keyVersion을 등록 요청에 보내거나 선택하지 않습니다. rotation 뒤에도 proof version이 prior public keyring에 남은 동안 같은 proof replay가 가능합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        responses: {
          "200": {
            description: "현재 공개 VAPID key version과 공개키",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: [
                    "keyVersion",
                    "publicKey",
                    "bindingProof",
                    "proofExpiresAt",
                  ],
                  properties: {
                    keyVersion: {
                      type: "string",
                      pattern: "^[A-Za-z0-9._-]{1,32}$",
                    },
                    publicKey: {
                      type: "string",
                      description:
                        "canonical base64url P-256 uncompressed public key",
                    },
                    bindingProof: {
                      type: "string",
                      minLength: 1,
                      maxLength: 2048,
                      description:
                        "actor/profile/live session과 공개키 identity·발급/만료를 HMAC으로 결합한 opaque proof",
                    },
                    proofExpiresAt: { type: "string", format: "date-time" },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/push-subscriptions/{subscriptionId}/test": {
      post: {
        tags: ["Push Subscriptions"],
        operationId: "requestCurrentDeviceTestPush",
        summary: "현재 등록한 메이드 기기에 테스트 알림 발송 요청",
        description:
          "현재 브라우저 구독과 최신 로그인 세션의 등록 버전을 확인해 한 기기에만 발송합니다. 응답 유실 후 같은 키와 본문으로 현재 처리 상태를 다시 확인할 수 있습니다. 공급자 수락 후 실제 잠금 화면 수신은 기기에서 확인합니다. 업무 알림과 읽지 않은 수는 유지됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid"],
        parameters: [
          {
            name: "subscriptionId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/CurrentDeviceTestPushRequest",
              },
            },
          },
        },
        responses: {
          "202": {
            description: "발송 요청의 현재 상태",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/CurrentDeviceTestPushEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "410": errorResponse,
          "429": {
            ...errorResponse,
            headers: {
              "Retry-After": {
                description: "기기별 재시도 대기 시간(초)",
                schema: { type: "integer", minimum: 1 },
              },
            },
          },
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/push-subscriptions/{subscriptionId}/retire": {
      post: {
        tags: ["Push Subscriptions"],
        operationId: "retireWebPushSubscription",
        summary: "본인 Web Push 구독 폐기",
        description:
          "현재 version CAS로 본인 logical subscription을 영구 retired 처리하고 같은 transaction에서 current ciphertext를 crypto-shred합니다. 동일 명령 재시도는 최초 retiredAt을 반환하며 resurrect는 금지됩니다. unknown과 다른 소유자의 ID는 같은 404입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [{
          name: "subscriptionId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
          description: "폐기할 본인 logical subscription ID",
        }, idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/WebPushSubscriptionRetireRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "최초 retiredAt이 보존된 안전한 logical subscription",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/WebPushSubscriptionEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/notifications": {
      get: {
        tags: ["Notifications"],
        operationId: "listNotifications",
        summary: "본인 알림함 조회",
        description:
          "active admin/maid가 본인 수신 알림만 occurredAt, id 내림차순 keyset으로 조회합니다. limit 기본 50, 최대 100이며 opaque cursor는 actor ID·role·stream·고정 sort에 서명됩니다. dedupeKey, groupKey, 수신자 및 내부 actor/session 정보는 반환하지 않고 전체 응답은 UTF-8 JSON 128 KiB로 제한됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
            description: "알림 page 크기. DB도 최대 100을 독립 강제합니다.",
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description:
              "직전 응답 nextCursor의 opaque 서명값. 해석하거나 다른 사용자·역할·stream에 재사용하지 않습니다.",
          },
        ],
        responses: {
          "200": {
            description: "본인 알림의 안전한 bounded projection",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/NotificationListEnvelope",
                },
              },
            },
          },
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "500": complaintErrorResponse,
          "503": complaintErrorResponse,
        },
      },
    },
    "/v1/notifications/unread-count": {
      get: {
        tags: ["Notifications"],
        operationId: "getNotificationUnreadCount",
        summary: "본인 알림 배지의 정확한 미읽음 수 조회",
        description:
          "현재 세션 수신자의 readAt이 null인 개별 알림 수입니다. 해결 여부와 관계없이 세며 알림 목록, 그룹, 커서 또는 본문을 반환하지 않습니다. 요청 매개변수는 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        responses: {
          "200": {
            description: "정확한 미읽음 수 (없으면 0)",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/NotificationUnreadCount",
                },
              },
            },
          },
          "400": error,
          "401": error,
          "403": error,
          "500": error,
          "503": error,
        },
      },
    },
    "/v1/notifications/{notificationId}/read": {
      post: {
        tags: ["Notifications"],
        operationId: "markNotificationRead",
        summary: "본인 알림 읽음 처리",
        description:
          "경로의 알림이 현재 actor 본인 수신분일 때만 서버 시각으로 최초 readAt을 기록합니다. 재시도와 동시 호출은 같은 최초 readAt을 반환하며 client timestamp, unread 복귀, content/resolution 변경은 허용하지 않습니다. 다른 수신자의 ID도 NOTIFICATION_NOT_FOUND로 응답합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [{
          name: "notificationId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
          description: "읽음 처리할 본인 알림 ID",
        }],
        responses: {
          "200": {
            description: "최초 readAt이 보존된 알림 projection",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/NotificationEnvelope" },
              },
            },
          },
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "404": complaintErrorResponse,
          "500": complaintErrorResponse,
        },
      },
    },
    "/v1/complaints": {
      get: {
        tags: ["Complaints"],
        operationId: "listComplaints",
        summary: "컴플레인 목록 조회",
        description:
          "비밀번호 변경을 완료한 active admin은 전체, active maid는 본인 원 청소에 연결된 사건만 조회합니다. from/to는 반열린 RFC 3339 구간이며 최대 31일, limit은 최대 100입니다. opaque cursor는 actor·기간·정렬에 서명되고 전체 응답은 128 KiB로 제한됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "from",
            in: "query",
            required: true,
            schema: { type: "string", format: "date-time" },
            description: "조회 시작 시각(포함)",
          },
          {
            name: "to",
            in: "query",
            required: true,
            schema: { type: "string", format: "date-time" },
            description: "조회 종료 시각(미포함), from부터 최대 31일",
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
            description: "DB에서도 강제하는 page 크기",
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description:
              "동일 actor·기간에서만 유효한 opaque continuation. 빈 값·변조·scope 불일치는 INVALID_COMPLAINT_CURSOR(400)입니다.",
          },
        ],
        responses: {
          "200": {
            description: "안전한 current projection의 bounded page",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ComplaintListEnvelope" },
              },
            },
          },
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "500": complaintErrorResponse,
          "503": complaintErrorResponse,
        },
      },
      post: {
        tags: ["Complaints"],
        operationId: "createComplaint",
        summary: "검수를 마친 원청소 또는 재청소의 컴플레인 접수",
        description:
          "관리자는 조회한 inspectionDecisionId로 해당 검수 건을 지정합니다. 승인·반려 및 수익 유무와 관계없이 접수하며 기한 제한은 없습니다. 기존 originalEarningId 방식도 지원합니다. 두 ID 중 하나만 전달합니다. 접수는 새 재청소 배정이나 금전 기록을 생성하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                oneOf: [
                  { $ref: "#/components/schemas/ComplaintCreateRequest" },
                  {
                    $ref:
                      "#/components/schemas/InspectedComplaintCreateRequest",
                  },
                ],
              },
            },
          },
        },
        responses: {
          "201": {
            description: "원자적으로 접수된 사건 또는 동일 receipt replay",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ComplaintEnvelope" },
              },
            },
          },
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "404": complaintErrorResponse,
          "409": complaintErrorResponse,
          "500": complaintErrorResponse,
        },
      },
    },
    "/v1/complaints/manual-penalties": {
      post: {
        tags: ["Complaints"],
        operationId: "createManualMaidPenalty",
        summary: "청소 이력과 독립된 메이드 근무 피드백 등록",
        description:
          "활성 업무 관리자가 활성 메이드에게 사유와 정수 0~10점을 기록합니다. 0점은 벌점 없는 피드백입니다. 메이드에게 점수는 공개되지 않습니다. 최초 판정·이력은 한 트랜잭션으로 작성합니다. 배정·재청소·수익·주급에는 영향이 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ManualMaidPenaltyRequest" },
            },
          },
        },
        responses: {
          "201": complaintMutationResponses()["200"],
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "409": complaintErrorResponse,
          "500": complaintErrorResponse,
          "503": complaintErrorResponse,
        },
      },
    },
    "/v1/complaints/sources": {
      get: {
        tags: ["Complaints"],
        operationId: "listComplaintInspectionSources",
        summary: "청소일·객실별 컴플레인 접수 대상 조회",
        description:
          "한국 시간의 현장 완료일을 기준으로 검수 결과가 있는 업무를 조회합니다. 원청소와 재청소에는 각각 고유한 inspectionDecisionId가 있습니다. 과거 일자도 조회할 수 있습니다. 다음 페이지는 같은 날짜·객실 조건에 nextAfterDecisionId를 전달합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          { name: "workDate", in: "query", required: true, schema: date },
          { name: "roomId", in: "query", required: false, schema: uuid },
          {
            name: "afterDecisionId",
            in: "query",
            required: false,
            schema: uuid,
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 40 },
          },
        ],
        responses: {
          "200": {
            description: "검수 결정별 접수 대상과 다음 페이지 위치",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ComplaintSourcePage" },
              },
            },
          },
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "500": complaintErrorResponse,
          "503": complaintErrorResponse,
        },
      },
    },
    "/v1/complaints/{complaintId}": {
      get: {
        tags: ["Complaints"],
        operationId: "getComplaint",
        summary: "컴플레인 current projection 조회",
        description:
          "active admin 또는 사건의 원 담당 maid만 현재 상태·판정·단일 응답을 조회합니다. 자유문 고객정보와 증빙 locator는 반환하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [photoPathId("complaintId")],
        responses: {
          "200": {
            description: "권한 범위의 current projection",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ComplaintEnvelope" },
              },
            },
          },
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "404": complaintErrorResponse,
          "500": complaintErrorResponse,
        },
      },
    },
    "/v1/complaints/{complaintId}/history": {
      get: {
        tags: ["Complaints"],
        operationId: "listComplaintHistory",
        summary: "컴플레인 불변 이력 조회",
        description:
          "active admin 또는 원 담당 maid가 append-only event·decision·response 이력을 eventId 내림차순 keyset으로 조회합니다. limit은 최대 100이며 cursor는 actor와 complaint ID에 서명됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          photoPathId("complaintId"),
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
            description: "이력 page 크기",
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description:
              "동일 actor·사건 전용 continuation. 빈 값·변조·scope 불일치는 INVALID_COMPLAINT_CURSOR(400)입니다.",
          },
        ],
        responses: {
          "200": {
            description: "bounded append-only history page",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/ComplaintHistoryEnvelope",
                },
              },
            },
          },
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "404": complaintErrorResponse,
          "500": complaintErrorResponse,
          "503": complaintErrorResponse,
        },
      },
    },
    "/v1/complaints/{complaintId}/review": {
      post: {
        tags: ["Complaints"],
        operationId: "startComplaintReview",
        summary: "컴플레인 검토 시작",
        description:
          "active business admin이 expectedVersion CAS와 멱등성 키로 received 사건을 under_review로 전이합니다. 사건 원천과 과거 event는 변경하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("complaintId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ComplaintCasRequest" },
            },
          },
        },
        responses: complaintMutationResponses(),
      },
    },
    "/v1/complaints/{complaintId}/decision": {
      post: {
        tags: ["Complaints"],
        operationId: "decideComplaint",
        summary: "컴플레인 최초 판정",
        description:
          "active business admin이 finding, 평가 전용 penaltyScore 0..10, reworkRequired를 불변 decision version으로 기록합니다. 벌점은 수익·주급·정정 원장을 자동 변경하지 않습니다. responseDeadline은 관리자 주의 기준이며 응답 권한을 만료시키지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("complaintId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ComplaintDecisionRequest" },
            },
          },
        },
        responses: complaintMutationResponses(),
      },
    },
    "/v1/complaints/{complaintId}/response": {
      post: {
        tags: ["Complaints"],
        operationId: "respondComplaint",
        summary: "담당 메이드 판정 확인 또는 이의",
        description:
          "active 원 담당 maid만 최초 current decision에 정확히 한 번 acknowledged 또는 source-controlled appeal을 제출합니다. 경과 시간은 이 권한을 만료시키지 않으며 finding·벌점·재작업 판정은 변경할 수 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["maid"],
        parameters: [photoPathId("complaintId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ComplaintResponseRequest" },
            },
          },
        },
        responses: complaintMutationResponses(),
      },
    },
    "/v1/complaints/{complaintId}/close": {
      post: {
        tags: ["Complaints"],
        operationId: "closeComplaint",
        summary: "컴플레인 종결",
        description:
          "active business admin만 메이드가 확인한 사건 또는 correction으로 해결된 이의 사건을 종결합니다. 시간 경과만으로 미응답 사건을 종결할 수 없고 closed 사건을 reopen하는 API는 존재하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("complaintId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ComplaintCasRequest" },
            },
          },
        },
        responses: complaintMutationResponses(),
      },
    },
    "/v1/complaints/{complaintId}/administrative-close": {
      post: {
        tags: ["Complaints"],
        operationId: "administrativelyCloseComplaint",
        summary: "미응답 컴플레인 관리자 종결",
        description:
          "활성 업무 관리자가 원 담당 메이드의 현재 비활성 또는 퇴사 상태를 근거로 미응답 판정 건을 종결합니다. 기존 판정과 담당자, 미응답 사실을 보존합니다. 목록·상세의 administrativeCloseEligibleReasonCode 값을 확인하고 현재 version과 함께 전달합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("complaintId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref:
                  "#/components/schemas/ComplaintAdministrativeCloseRequest",
              },
            },
          },
        },
        responses: complaintMutationResponses(),
      },
    },
    "/v1/complaints/{complaintId}/corrections": {
      post: {
        tags: ["Complaints"],
        operationId: "correctComplaintDecision",
        summary: "컴플레인 판정 정정 version 추가",
        description:
          "active business admin이 현재 판정을 priorDecisionId로 가리키는 correction version을 append하고 pointer만 CAS 교체합니다. closed 상태는 유지되고 새 응답 창·수익·주급·자동 재작업 side effect는 생기지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("complaintId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ComplaintDecisionRequest" },
            },
          },
        },
        responses: complaintMutationResponses(),
      },
    },
    "/v1/complaints/{complaintId}/rework": {
      post: {
        tags: ["Complaints"],
        operationId: "materializeComplaintRework",
        summary: "확정 컴플레인 재작업·보상 결정 생성",
        description:
          "active business admin이 current confirmed+rework decision과 expectedVersion을 CAS 검증해 게시된 재청소 템플릿, 안전한 현재 접근 창, notified assignment, immutable compensation decision을 원자적으로 확정합니다. client는 일정이나 금액 snapshot을 지정할 수 없습니다. 같은 원 maid는 금액 0이고 earning이 없으며, 다른 active maid는 승인 후 0원 포함 typed entitlement와 earning이 정확히 한 번 생성됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("complaintId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ComplaintReworkRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "원자적으로 고정된 재작업 결정과 notified assignment",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/ComplaintReworkEnvelope",
                },
              },
            },
          },
          "400": complaintErrorResponse,
          "401": complaintErrorResponse,
          "403": complaintErrorResponse,
          "404": complaintErrorResponse,
          "409": complaintErrorResponse,
          "500": complaintErrorResponse,
        },
      },
    },

    "/v1/payroll": {
      get: {
        tags: ["Payroll"],
        operationId: "listPayrollCycles",
        summary: "현재·과거 주차의 메이드별 주급 조회",
        description:
          "비밀번호 변경을 완료한 active admin은 전체 또는 선택 메이드를, active maid는 본인만 조회합니다. cycle이 아직 없으면 쓰기 없이 cycleId=null, version=0인 conceptual OPEN을 반환합니다. admin 전체 조회는 maidProfileId 오름차순 keyset cursor이며 page 최대 10개입니다. opaque cursor는 actor 역할/ID, weekStart, 적용된 maid filter, 고정 sort와 stream kind에 묶여 있으므로 저장한 URL 전체를 그대로 이어서 사용해야 합니다. 각 cycle의 items/lateEarnings는 최대 10개 preview이며 정확한 count/amount 합계와 별도 continuation을 제공합니다. 모든 payroll HTTP 응답은 UTF-8 JSON 128 KiB 상한을 초과하면 실패합니다. totalAmount는 현재 OPEN에 편입 가능한 확정 수익이며 검수 대기 예상액을 포함하지 않습니다. PAYING 이후 늦게 확정된 수익은 lateEarnings로 분리하며 lockedAmount를 바꾸지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "weekStart",
            in: "query",
            required: true,
            schema: { type: "string", format: "date" },
            description:
              "KST 기준 월요일인 현재 또는 과거 주차 시작일. 현재 주 조회는 가능하지만 지급 시작은 주차 종료 후에만 가능합니다.",
          },
          {
            name: "maidProfileId",
            in: "query",
            required: false,
            schema: { type: "string", format: "uuid" },
            description: "admin 선택 필터. maid는 본인 ID만 허용됩니다.",
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 10, default: 10 },
            description:
              "cycle page 크기. 10진 양의 정수만 허용되며 DB도 최대 10을 독립 강제합니다.",
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description:
              "직전 응답 nextCursor의 opaque 서명값. 해석하거나 다른 사용자/주차/필터에 재사용하지 않습니다.",
          },
        ],
        responses: {
          "200": {
            description: "확정 earning만 포함한 주급 projection",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PayrollListEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/payroll/{cycleId}": {
      get: {
        tags: ["Payroll"],
        operationId: "getPayrollCycle",
        summary: "주급 주기 단건 조회",
        description:
          "이미 생성된 주급 주기를 stable cycleId로 조회합니다. 비밀번호 변경을 완료한 active admin은 모든 메이드 주기를, active maid는 본인 주기만 조회합니다. conceptual OPEN은 cycle ID가 없으므로 이 경로의 대상이 아닙니다. 기존 PayrollCycle과 nested preview/continuation 계약, UTF-8 JSON 128 KiB 상한을 그대로 사용합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [{
          name: "cycleId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
          description: "이미 materialize된 주급 주기의 불변 ID",
        }],
        responses: {
          "200": {
            description: "bounded 주급 주기 projection",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PayrollCycleEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/payroll/manual-additions": {
      post: {
        tags: ["Payroll"],
        operationId: "createManualPayrollAddition",
        summary: "메이드 주급에 추가 급여 등록",
        description:
          "관리자가 청소 실적과 관계없이 대상 주차에 양의 원화 금액과 사유를 기록합니다. 잠긴 주차는 지급 기록을 보존하고 availableWeekStart의 미지급 항목으로 합산합니다. 같은 키와 본문은 기존 결과를 반환합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: reservationRequestBody("ManualPayrollAdditionRequest"),
        responses: {
          "201": {
            description: "등록한 추가 급여",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/ManualPayrollAdditionEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/payroll/entries": {
      get: {
        tags: ["Payroll"],
        operationId: "listPayrollEntries",
        summary: "주급 item 또는 늦은 확정 수익 연속 조회",
        description:
          "cycle preview의 itemsNextCursor 또는 lateEarningsNextCursor를 사용해 earnedOn, earningId 오름차순 keyset으로 이어서 조회합니다. limit 기본 25, 최대 50이며 OFFSET을 사용하지 않습니다. cursor는 actor 역할/ID, weekStart, maidProfileId, kind와 고정 sort에 서명되어 scope가 달라지거나 위변조되면 거부됩니다. 전체 응답은 UTF-8 JSON 128 KiB 상한을 적용합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "weekStart",
            in: "query",
            required: true,
            schema: { type: "string", format: "date" },
            description: "KST 기준 월요일인 현재 또는 과거 주차 시작일",
          },
          {
            name: "maidProfileId",
            in: "query",
            required: true,
            schema: { type: "string", format: "uuid" },
            description: "조회 대상 메이드. maid는 본인 ID만 허용됩니다.",
          },
          {
            name: "kind",
            in: "query",
            required: true,
            schema: {
              type: "string",
              enum: ["items", "lateEarnings", "adjustments"],
            },
            description:
              "items, lateEarnings, adjustments는 서로 다른 cursor stream입니다.",
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 50, default: 25 },
            description: "상세 page 크기. DB도 최대 50을 독립 강제합니다.",
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description: "동일 scope 직전 응답의 opaque nextCursor",
          },
        ],
        responses: {
          "200": {
            description: "최대 50개의 주급 상세 keyset page",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PayrollEntriesEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/payroll/adjustment-book": {
      get: {
        tags: ["Payroll"],
        operationId: "getPayrollAdjustmentBook",
        summary: "관리자 주급 조정 원장의 최신 CAS 버전 조회",
        description:
          "active/password-complete 관리자와 정확한 현재 Auth 세션을 DB에서 재검증한 read-only 조회입니다. 원장은 maidProfileId별 전역 CAS이며 weekStart는 KST 기준 현재 또는 과거 월요일의 화면 문맥일 뿐 원장 identity가 아닙니다. 같은 메이드의 다른 유효 주차도 같은 currentBookVersion을 반환합니다. 유효한 메이드의 원장이 없을 때만 서버가 0을 반환하고 원장을 생성하지 않습니다. 기존 adjustment.bookVersion은 생성 당시 불변 버전이므로 최신 CAS로 재사용하지 않습니다. 조회는 정정·반전 가능 여부나 이후 명령 성공을 보장하지 않으며 stale 409 뒤 이 조회를 다시 실행해야 합니다. query는 maidProfileId/weekStart 각 한 건만 허용합니다. HEAD·다른 method·slash alias는 404, 모든 응답은 no-store 및 UTF-8 JSON 128 KiB 상한입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "maidProfileId",
            in: "query",
            required: true,
            schema: { type: "string", format: "uuid" },
            description:
              "조회할 메이드 profile UUID. 비활성·퇴사한 메이드의 과거 원장도 조회할 수 있습니다.",
          },
          {
            name: "weekStart",
            in: "query",
            required: true,
            schema: {
              type: "string",
              format: "date",
              minLength: 10,
              maxLength: 10,
              pattern: "^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$",
            },
            description:
              "실제 달력의 0001~9999년 YYYY-MM-DD, 현재 또는 과거 KST 월요일. 미래 주차는 409입니다.",
          },
        ],
        responses: {
          "200": {
            description: "현재 메이드 전역 조정 원장 CAS 버전 (없는 원장은 0)",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollAdjustmentBookEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/payroll/work-details": {
      get: {
        tags: ["Payroll"],
        operationId: "listPayrollWorkDetails",
        summary: "객실별 확정 수익과 미확정 청소 산출 상세",
        description:
          "현재·과거 KST 월요일 주차의 read-only 조회입니다. active/password-complete 관리자 또는 본인 메이드의 정확한 live session 및 최신 DB role을 재검증합니다. earnings는 earnedOn 주차의 불변 수익이며 0원 보상과 이미 이월된 수익도 포함하고 합계는 summary.accrualAmount와 비교합니다. workflow의 entryDate는 현장 완료 전에는 예정 청소일, 완료 후에는 실제 한국 시간 완료일입니다. workflow는 earning이 없는 실제 수행 회차이며 예상·검수 대기 기여액만 설명하고 확정 지급액이 아닙니다. 기존 totalAmount/lateEarningAmount/adjustment/carry/payable 산식을 변경하지 않습니다. 객실·타입·요금은 당시 snapshot만 사용하고 사진 7일 목록이나 현재 카탈로그로 재구성하지 않습니다. 기본25/최대50, entryDate ASC/entryId ASC의 별도 actor·role·session·주차·메이드·kind bound HMAC cursor를 사용합니다. 기존 entries cursor는 거부합니다. 각 요청 summary/page는 동일 SQL snapshot이지만 여러 HTTP 페이지 사이 영구 snapshot은 보장하지 않으므로 상태 변경 뒤 첫 페이지부터 다시 조회합니다. HEAD·다른 method·slash·encoded alias는404이고 모든 응답은 no-store, UTF-8 JSON128KiB 상한입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "weekStart",
            in: "query",
            required: true,
            schema: {
              type: "string",
              format: "date",
              minLength: 10,
              maxLength: 10,
              pattern: "^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$",
            },
            description:
              "현재 또는 과거 KST 월요일. 실제 달력 날짜만 허용하고 미래 주차는409입니다.",
          },
          {
            name: "maidProfileId",
            in: "query",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "kind",
            in: "query",
            required: true,
            schema: { type: "string", enum: ["earnings", "workflow"] },
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 50, default: 25 },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
          },
        ],
        responses: {
          "200": {
            description: "합계와 독립된 확정 수익/미확정 업무 page",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollWorkDetailsEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/payroll/start": {
      post: {
        tags: ["Payroll"],
        operationId: "startPayrollCycle",
        summary: "OPEN 주급을 PAYING snapshot으로 잠금",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. 종료된 주차의 아직 claim되지 않은 positive earning을 서버가 계산해 원자적으로 잠급니다. 응답과 동일 command replay는 정확한 합계와 최대 10개 nested preview/continuation만 반환하며 UTF-8 JSON 128 KiB 상한을 적용합니다. 응답은 지급 처리 시작 상태일 뿐 실제 송금 성공이 아닙니다. amount나 earning ID는 클라이언트가 입력할 수 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PayrollStartRequest" },
            },
          },
        },
        responses: {
          "200": {
            description:
              "원자적으로 잠긴 PAYING snapshot 또는 동일 command replay",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PayrollCycleEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/payroll/adjustments/corrections": {
      post: {
        tags: ["Payroll"],
        operationId: "recordPayrollCorrection",
        summary: "signed 주급 정정 원장 추가",
        description:
          "active password-complete business admin만 실제 선행 earning 또는 adjustment를 typed source로 지정합니다. amount는 0이 아닌 정수 KRW이고, 음수여도 root 누적 지급 권리를 0원 미만으로 만들 수 없습니다. reasonCode는 서버가 source에 따라 고정하며 자유문을 받지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PayrollCorrectionRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "immutable correction",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollAdjustmentEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/payroll/adjustments/reversals": {
      post: {
        tags: ["Payroll"],
        operationId: "reversePayrollSource",
        summary: "선행 원장의 미반전 전액 반전",
        description:
          "source earning/adjustment 금액의 정확한 반대 부호를 서버가 계산합니다. source별 1회만 가능하고 partial reversal은 허용하지 않습니다. reversal-of-reversal도 같은 immutable exact-inverse chain과 root cumulative floor를 따릅니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PayrollReversalRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "immutable full reversal",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollAdjustmentEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/payroll/carry-forward": {
      post: {
        tags: ["Payroll"],
        operationId: "carryForwardPayrollCycle",
        summary: "0원 이하 OPEN 주차 상계·순차 이월",
        description:
          "net payable이 0원 이하일 때만 immutable offset settlement를 기록하고 cycle version을 증가시킵니다. payment event는 만들지 않으며 net 0이면 residual row도 없습니다. 음수 residual은 정확히 다음 KST week에만 한 번 적용되고 더 늦은 주차 선점은 거부됩니다. offset-settled cycle은 status=open을 유지하지만 경제적으로 동결됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PayrollStartRequest" },
            },
          },
        },
        responses: {
          "200": {
            description: "offset-settled projection",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PayrollCycleEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/payroll/late-earnings/{earningId}/carry": {
      post: {
        tags: ["Payroll"],
        operationId: "carryLatePayrollEarning",
        summary: "동결 주차의 늦은 earning을 다음 주차로 명시 이월",
        description:
          "PAID 또는 offset-settled cycle의 아직 claim되지 않은 positive earning을 원본 변경 없이 unique late_earning_carry adjustment로 정확히 다음 주차에 반영합니다. PAYING/CHECK에서는 #103 결과 전 fail-closed합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "earningId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/PayrollLateCarryRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "server-derived late earning carry adjustment",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollAdjustmentEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/payroll/payment-attempts/{attemptId}/check": {
      post: {
        tags: ["Payroll"],
        operationId: "recordPayrollPaymentCheck",
        summary: "외부 송금 결과 불확실 CHECK 기록",
        description:
          "active password-complete business admin이 현재 PAYING attempt에 고정 코드 TRANSFER_RESULT_UNCERTAIN만 기록합니다. 외부 provider 호출이나 자유문·증빙 업로드는 하지 않으며 immutable 결과, audit, 알림/outbox가 한 transaction에 기록됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("attemptId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/PayrollPaymentCheckRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "immutable CHECK result",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollPaymentResultEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/payroll/payment-attempts/{attemptId}/paid": {
      post: {
        tags: ["Payroll"],
        operationId: "recordPayrollPaymentPaid",
        summary: "외부 전액 송금 완료 PAID 기록",
        description:
          "POST 자체가 현재 PAYING/CHECK attempt의 잠긴 양수 KRW 전액 외부 송금 완료 attestation입니다. client는 amount·paidAt·계좌·수취인·영수증을 보내지 않습니다. paymentMethod는 bank_transfer만, providerReferenceId는 현재 미확정 은행 형식을 대신하는 fail-closed ASCII 계약이며 서버가 uppercase canonical로 저장합니다. 시스템은 provider HTTP를 호출하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("attemptId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/PayrollPaymentPaidRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "immutable full-payment result",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollPaymentResultEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/payroll/payment-attempts/{attemptId}/reopen": {
      post: {
        tags: ["Payroll"],
        operationId: "reopenPayrollPaymentAttempt",
        summary: "송금 없음 확인 후 OPEN 재개",
        description:
          "PAYING/CHECK에서 외부 송금이 없음을 확인한 active business admin만 고정 코드 NO_TRANSFER_CONFIRMED로 OPEN에 되돌립니다. PAID는 재개할 수 없고, 다음 지급 시작은 새 immutable attempt를 생성합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [photoPathId("attemptId"), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/PayrollPaymentReopenRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "immutable no-transfer reopen result",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/PayrollPaymentResultEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/reservations": {
      get: {
        tags: ["Reservations"],
        operationId: "listReservations",
        summary: "예약 목록 조회",
        description:
          "비밀번호 변경을 완료한 active business admin만 조회합니다. from/to를 모두 생략하면 기존 전체 목록 응답을 그대로 유지합니다. from/to를 함께 보내면 최대 31일의 [from,to) 구간과 겹치는 예약을 checkInAt ASC, id ASC로 최대 50개 반환하며 serverTime과 다음 opaque cursor를 제공합니다. roomId는 해당 구간과 겹치는 과거·현재 stay segment 기준으로 필터합니다. 목록은 guestName과 암호문을 절대 포함하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "from",
            in: "query",
            schema: { type: "string", format: "date-time" },
            description:
              "범위 모드 시작 시각(포함). to와 함께 전달하며 최대 31일",
          },
          {
            name: "to",
            in: "query",
            schema: { type: "string", format: "date-time" },
            description: "범위 모드 종료 시각(미포함). from과 함께 전달",
          },
          {
            name: "roomId",
            in: "query",
            schema: { type: "string", format: "uuid" },
            description:
              "특정 객실 stay segment가 요청 구간과 겹치는 예약만 조회하는 선택 필터",
          },
          {
            name: "cursor",
            in: "query",
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description:
              "직전 범위 응답의 opaque cursor. actor/from/to/roomId/sort에 고정되어 다른 조회에 재사용할 수 없습니다.",
          },
        ],
        responses: {
          "200": reservationListResponse(),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
      post: {
        tags: ["Reservations"],
        operationId: "createReservation",
        summary: "예약 생성",
        description:
          "active business admin이 객실 일정을 생성합니다. standard는 최소 1박이며 day_use는 같은 한국 날짜에서 checkOutAt > checkInAt인 대실입니다. 두 유형 모두 checkOutAt은 필수이고 고정 이용시간·최소 시간 조건을 두지 않습니다. long_stay는 null인 종료 미정 예약을 허용합니다. 종료 미정 예약은 checkInAt 이후 객실을 무기한 점유하지만 checkout 의무·청소 target은 종료 확정 또는 수동 퇴실 전까지 만들지 않습니다. expectedRoomVersion은 객실 CAS 값이며 guestName은 Edge에서 AES-256-GCM으로 암호화되고 명령 응답에 돌려주지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: reservationRequestBody("ReservationCreateRequest"),
        responses: reservationMutationResponses(201),
      },
    },
    "/v1/reservations/bookability/preview": {
      post: {
        tags: ["Reservations"],
        operationId: "previewReservationBookability",
        summary: "임의 기간 객실 예약 가능성 미리보기",
        description:
          "비밀번호 변경을 완료한 active business admin 전용 read-only preview입니다. standard와 day_use는 실제 [checkInAt,checkOutAt) 구간을, checkOutAt=null인 long_stay는 checkInAt 이후 무기한 점유 구간을 canonical stay-segment overlap과 create/change 운영 차단 축으로 계산합니다. guestCount 생략/null은 임의 기본값 없이 인원 상한 필터를 적용하지 않고, 양의 정수일 때만 최신 객실 유형 최대 인원을 검사합니다. PIN mismatch/unconfigured는 evaluatedAt에 실제 current check-in pending인 경우에만 checkInReady와 reasonCodes에 나타나며 intervalBookable을 바꾸지 않습니다. excludeReservationId 생략/null은 무제외이고, UUID는 존재하고 아직 체크인하지 않은 active 예약 하나만 정확히 제외합니다. 이 결과는 commit 성공 보장이 아니며 create/change transaction이 최종 overlap·인원 상한 권위입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref:
                  "#/components/schemas/ReservationBookabilityPreviewRequest",
              },
              example: {
                reservationType: "standard",
                checkInAt: "2026-10-01T16:00:00+09:00",
                checkOutAt: "2026-10-02T11:00:00+09:00",
                roomTypeIds: [],
                excludeReservationId: null,
              },
            },
          },
        },
        responses: {
          "200": {
            description: "객실별 기간 가용성과 현재 체크인 준비 축",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref:
                    "#/components/schemas/ReservationBookabilityPreviewEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/reservations/{reservationId}": {
      get: {
        tags: ["Reservations"],
        operationId: "getReservation",
        summary: "예약 상세와 고객명 조회",
        description:
          "active business admin 전용 민감정보 조회입니다. 암호화된 고객명이 있을 때만 복호화하고 #58 sensitive.read 활동 원장을 성공적으로 기록한 뒤 반환합니다. 기록 실패 시 요청은 fail-closed됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [reservationIdParameter()],
        responses: {
          "200": reservationObjectResponse(
            "예약 상세",
            "#/components/schemas/ReservationDetail",
          ),
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
      patch: {
        tags: ["Reservations"],
        operationId: "changeReservation",
        summary: "예약 일정·고객정보 변경",
        description:
          "active business admin이 expectedVersion CAS로 예약을 변경합니다. 409는 퇴실 후 변경 불가(CHECKED_OUT_RESERVATION_IMMUTABLE), 청소 착수 또는 기존 출입 권한 충돌(RESERVATION_EXTENSION_ACCESS_CONFLICT), 새 일정에 기존 담당을 유지할 수 없음(RESERVATION_EXTENSION_REPLAN_REQUIRED), 미퇴실 신고 처리 필요(CHECKOUT_INCIDENT_OPEN), 실제 입실 후 입실 일정 고정(OCCUPIED_RESERVATION_SCHEDULE_LOCKED), 직접 퇴실 필요(MANUAL_CHECKOUT_REQUIRED)를 구분합니다. reservationType은 생성 후 불변이며 종료 미정 long_stay는 이 명령으로 fixed end를 확정할 수 있지만 다시 null로 되돌릴 수 없습니다. 종료 확정 시 checkout 의무·planned target을 exactly-once로 만듭니다. guestName 필드 생략은 기존값 유지, null은 삭제, 문자열은 새 암호문 설정을 뜻합니다. roomId는 하위 호환을 위해 전달하지만 기존 객실과 같아야 하며, 실제 객실 변경은 전용 preview/commit API만 허용합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [reservationIdParameter(), idempotencyHeader],
        requestBody: reservationRequestBody("ReservationChangeRequest"),
        responses: reservationMutationResponses(),
      },
    },
    "/v1/reservations/{reservationId}/room-change/preview": {
      post: {
        tags: ["Reservations"],
        operationId: "previewReservationRoomMove",
        summary: "예약 객실 변경 영향 미리보기",
        description:
          "active business admin 전용 read-only 미리보기입니다. 체크인 전 effectiveAt은 생략 시 예약 checkInAt이며, 투숙 중에는 필수이고 서버 현재 이후·예약 checkOutAt 이전이어야 합니다. 5분 TTL의 evaluatedAt/expiresAt과 stay/segment까지 묶은 fingerprint를 반환합니다. 변경 불가 상태는 200 ineligible projection과 안정적인 rejection code로 반환하고 아무 원장도 변경하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [reservationIdParameter()],
        requestBody: reservationRequestBody(
          "ReservationRoomMovePreviewRequest",
        ),
        responses: {
          "200": {
            description: "객실 변경 가능 여부와 원자적 commit 입력",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["preview"],
                  properties: {
                    preview: {
                      $ref: "#/components/schemas/ReservationRoomMovePreview",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": roomChangeConflictResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/reservations/{reservationId}/room-change": {
      post: {
        tags: ["Reservations"],
        operationId: "commitReservationRoomMove",
        summary: "예약 객실 변경 확정",
        description:
          "preview payload의 reasonCode/effectiveAt과 발급된 정확한 evaluatedAt/expiresAt/fingerprint, 세 CAS version을 검증합니다. 체크인 전에는 기존 private planned checkout graph를 이동하고, 투숙 중에는 과거 segment를 닫고 새 segment·원 객실 checkout 청소 target·PIN 접근 종료를 한 transaction에 기록합니다. 동일 Idempotency-Key와 동일 payload의 성공 응답은 TTL 이후에도 replay됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [reservationIdParameter(), idempotencyHeader],
        requestBody: reservationRequestBody("ReservationRoomMoveCommitRequest"),
        responses: {
          "200": {
            description:
              "체크인 전 또는 투숙 중 객실 변경 결과와 동일 성공 receipt replay",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["result"],
                  properties: {
                    result: {
                      $ref: "#/components/schemas/ReservationRoomMoveResult",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": roomChangeConflictResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/reservations/{reservationId}/cancel": reservationCommandPath(
      "cancelReservation",
      "실제 입실 전 활성 예약 취소",
      "관리자는 예정 checkInAt이 지났어도 status가 active이고 actualCheckInAt과 actualCheckoutAt이 모두 null인 예약의 취소를 요청할 수 있습니다. 최신 expectedVersion과 reasonCode를 보내면 예약 및 연결 이력을 보존합니다. 서버가 확인한 예약 상태에 따라 RESERVATION_CANCELLATION_NOT_ALLOWED, 버전 변경 시 STALE_VERSION, 연결된 청소 업무가 취소를 막으면 CLEANING_WORKFLOW_CANCEL_CONFLICT로 409를 반환합니다.",
    ),
    "/v1/reservations/{reservationId}/manual-checkout": reservationCommandPath(
      "manualCheckoutReservation",
      "예정 전 수동 체크아웃",
      "예약 취소와 다른 명령입니다. 실제 체크아웃 event를 append하고 같은 퇴실 청소 의무를 재사용하며, PIN 공개·수행 중 충돌은 409로 거부합니다.",
    ),
    "/v1/reservations/cleaning-requests": {
      post: {
        tags: ["Reservations"],
        operationId: "createManualCleaningRequest",
        summary: "연박 또는 추가 청소 요청 생성",
        description:
          "active business admin이 투숙 객실에 stayover, 공실에 additional 요청을 생성합니다. stayover는 active reservationId가 필수이며 서버가 점유·접근 구간·기존 target 충돌을 재검증합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: reservationRequestBody("ManualCleaningRequestCreate"),
        responses: cleaningRequestMutationResponses(201),
      },
    },
    "/v1/reservations/cleaning-requests/{targetId}/cancel": {
      post: {
        tags: ["Reservations"],
        operationId: "cancelManualCleaningRequest",
        summary: "미착수 수동 청소 요청 soft cancel",
        description:
          "active business admin이 연박·추가 수동 요청을 expectedVersion CAS로 soft cancel합니다. 배정·통보 또는 PIN 조회 여부와 무관하게 실제 착수 전이면 허용하며, 기존 통보 담당자에게 취소를 알리고 해당 배정의 이후 PIN 접근을 종료합니다. 자동 퇴실 의무나 이미 시작·현장 완료·제출·검수 단계인 작업은 취소할 수 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "targetId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
            description: "수동 청소 target ID",
          },
          idempotencyHeader,
        ],
        requestBody: reservationRequestBody("ReservationMutationRequest"),
        responses: cleaningRequestMutationResponses(),
      },
    },
    "/v1/reservations/transitions/process": {
      post: {
        tags: ["Reservations"],
        operationId: "processReservationTransitions",
        summary: "관리자가 due 예약 전이 수동 실행",
        description:
          "active business admin이 현재 서버 시각까지의 체크인·체크아웃·고객명 보존 전이를 수동으로 catch-up합니다. scheduler Function의 x-scheduler-secret·scheduledAt·heartbeat 경계를 재사용하지 않으며, 사용자 Idempotency-Key로 독립적으로 실행합니다. `reservation-scheduler-` 접두사는 scheduler 전용이므로 사용할 수 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [manualTransitionIdempotencyHeader],
        responses: {
          "200": {
            description: "예약 전이 batch 결과",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["transitions"],
                  properties: {
                    transitions: {
                      $ref: "#/components/schemas/ReservationTransitionResult",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/room-types/{roomTypeId}/cleaning-fee": {
      put: {
        tags: ["Rooms"],
        operationId: "setRoomTypeCleaningFee",
        summary: "객실 타입별 기본 청소 단가 변경",
        description:
          "#577 개발 후보. 변경 후 카탈로그 단가로 생성하는 일반 청소에만 적용. 이미 생성된 미래 청소·진행 청소·확정 수당·재청소 승계금액은 변경하지 않습니다. 금액은 정수 원화이며 폭탄방 동액 보너스 합계의 DB integer 범위를 보호합니다. 현재 타입 version과 적용범위 확인이 필요합니다. 성공·재전송 뒤 GET /v1/room-types를 다시 조회하세요.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [{
          name: "roomTypeId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
        }, idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: [
                  "baseCleaningFee",
                  "expectedVersion",
                  "confirmFutureTargetsOnly",
                ],
                properties: {
                  baseCleaningFee: {
                    type: "integer",
                    minimum: 0,
                    maximum: 1073741823,
                  },
                  expectedVersion: {
                    type: "integer",
                    minimum: 1,
                    maximum: 9007199254740990,
                  },
                  confirmFutureTargetsOnly: { type: "boolean", const: true },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description:
              "확정 결과 또는 동일 요청의 기존 receipt. 현재 목록을 다시 조회합니다.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["roomType"],
                  properties: {
                    roomType: {
                      type: "object",
                      additionalProperties: false,
                      required: [
                        "roomTypeId",
                        "baseCleaningFee",
                        "version",
                        "effectiveFor",
                      ],
                      properties: {
                        roomTypeId: { type: "string", format: "uuid" },
                        baseCleaningFee: {
                          type: "integer",
                          minimum: 0,
                          maximum: 1073741823,
                        },
                        version: {
                          type: "integer",
                          minimum: 1,
                          maximum: 9007199254740991,
                        },
                        effectiveFor: {
                          type: "string",
                          const: "NEW_TARGETS_ONLY",
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/room-types": {
      get: {
        tags: ["Rooms"],
        operationId: "listRoomTypes",
        summary: "객실 타입 카탈로그 조회",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. 비활성 타입도 기존 객실 참조 현황을 위해 포함하지만 신규 객실 기준정보 선택에는 사용할 수 없습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        responses: {
          "200": {
            description: "객실 타입 카탈로그",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/RoomTypeCatalogEnvelope",
                },
              },
            },
          },
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms/recovery-candidates": {
      get: {
        tags: ["Rooms"],
        operationId: "listRoomRecoveryCandidates",
        description:
          "업무 관리자가 조회 조건 없이 호출합니다. 점검할 객실을 선택하면 해당 객실의 복구 미리보기를 새로 조회하세요. 빈 목록은 조회 성공을 뜻하며 실패 응답은 별도로 안내합니다.",
        summary: "예약 가능 표시와 현재 청소 의무가 충돌하는 객실 조회",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        responses: {
          "200": {
            description:
              "현재 시점의 점검 목록. 복구 전 개별 미리보기가 필요합니다.",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["evaluatedAt", "candidates"],
                  properties: {
                    evaluatedAt: { type: "string", format: "date-time" },
                    candidates: {
                      type: "array",
                      items: {
                        type: "object",
                        required: [
                          "roomId",
                          "roomNumber",
                          "displayStatus",
                          "readinessStatus",
                          "reasonCodes",
                          "recommendedAction",
                        ],
                        properties: {
                          roomId: { type: "string", format: "uuid" },
                          roomNumber: { type: "string" },
                          displayStatus: { type: "string", const: "READY" },
                          readinessStatus: {
                            type: "string",
                            enum: ["CLEANING_REQUIRED", "CHECKIN_BLOCKED"],
                          },
                          reasonCodes: {
                            type: "array",
                            items: {
                              type: "string",
                              const: "CLEANING_REQUIRED",
                            },
                          },
                          recommendedAction: {
                            type: "string",
                            const: "PREVIEW_READY_CORRECTION",
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms": {
      get: {
        tags: ["Rooms"],
        operationId: "listRooms",
        summary: "날짜별 전체 객실 운영 projection 조회",
        description:
          "active business admin 전용입니다. `serviceDate`를 생략하면 오늘의 LIVE projection을 반환합니다. 과거 날짜는 Asia/Seoul 영업일 종료 시점, 미래 날짜는 영업일 시작 시점을 기준으로 계산합니다. `occupied`, `cleaningRequired`, `allocationBlocked`, `allocationReady`는 서로 독립된 축이며 하나의 영구 status enum으로 합치지 않습니다. `detailConditionCodes`는 관리자 객실 현황의 상세 조건 필터 계약입니다. `pinSyncStatus`는 별도 운영 경고이며 예약 등록 가능 여부에는 포함되지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          {
            name: "serviceDate",
            in: "query",
            required: false,
            schema: { type: "string", format: "date" },
            description:
              "객실 현황 기준 영업일(YYYY-MM-DD). 생략=오늘 LIVE, 과거=Asia/Seoul 23:59:59.999999, 미래=Asia/Seoul 00:00:00 기준입니다.",
          },
        ],
        responses: {
          "200": {
            description: "active business admin 전용 객실 projection",
            headers: {
              "Cache-Control": noStoreHeader,
              "Server-Timing": {
                schema: { type: "string" },
                description:
                  "Edge 성공 응답의 rooms_auth, rooms_rpc, rooms_convert 및 api_total 소요 시간(ms). RPC는 DB 요청 왕복을 포함합니다.",
              },
            },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["rooms"],
                  properties: {
                    rooms: {
                      type: "array",
                      items: { $ref: "#/components/schemas/RoomProjection" },
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}": {
      get: {
        tags: ["Rooms"],
        operationId: "getRoom",
        summary: "객실 단건 운영 projection 조회",
        description:
          "비밀번호 변경을 완료한 active business admin만 조회합니다. 목록과 동일하게 `evaluatedAt` 시점의 camelCase projection만 반환하며 객실 PIN 원문이나 provider 인증정보는 반환하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [roomIdParameter()],
        responses: roomReadResponses(),
      },
    },
    "/v1/rooms/{roomId}/events": {
      get: {
        tags: ["Rooms"],
        operationId: "listRoomEvents",
        summary: "객실 업무 이벤트 타임라인 조회",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. 객실 command 감사 원장과 실제 점유 전이 원장을 최신순으로 합쳐 반환합니다. raw beforeState/afterState, request hash, PIN, 고객 개인정보는 노출하지 않으며 청소·근무 이력은 이 API 범위가 아닙니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          roomIdParameter(),
          {
            name: "limit",
            in: "query",
            required: false,
            schema: {
              type: "string",
              pattern: "^(?:[1-9]|[1-4][0-9]|50)$",
              default: "30",
            },
            description:
              "최신순 반환 개수. 1~50의 canonical decimal만 허용하며 01, 1.0, +1은 거부합니다. cursor/기간 통계는 지원하지 않습니다.",
          },
        ],
        responses: {
          "200": {
            description:
              "객실 command와 실제 점유 전이의 안전한 최신순 projection",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomEventsEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/readiness-resolution": {
      get: {
        tags: ["Rooms"],
        operationId: "getRoomReadinessResolution",
        summary: "현재 객실 입실 준비 해결 경로 조회",
        description:
          "active admin 전용 현재 시점 조회입니다. 청소 작업 여부와 준비 증명을 구분합니다. 과거 취소된 field_completed는 검수 승인이 아니므로 initialReadinessStatus가 NOT_APPLICABLE로 유지됩니다. 정확한 정상화 감사 근거가 있고 이후 사용·작업이 없으면 fieldReadinessStatus=NEEDS_CONFIRMATION 및 CONFIRM_FIELD_READINESS를 반환합니다. 추가 청소가 필요하면 CREATE_ADDITIONAL_CLEANING_REQUEST에 따라 기존 POST /v1/reservations/cleaning-requests에 cleaningKind=additional을 사용합니다. allowedActions는 조회 시점 안내이며 각 명령이 현재 버전·점유·작업·시간 겹침을 다시 검증합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        "x-release-status": "candidate",
        parameters: [roomIdParameter()],
        responses: {
          "200": {
            description: "현재 객실 준비 판정 및 허용 업무",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["resolution"],
                  properties: {
                    resolution: {
                      $ref: "#/components/schemas/RoomReadinessResolution",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/readiness/confirm": {
      post: {
        ...roomMutationOperation(
          "confirmRoomFieldReadiness",
          "감사된 정상화 이후 현재 현장 입실 준비 확인",
          "RoomFieldReadinessRequest",
          "confirmation",
          200,
          "CONFIRM_FIELD_READINESS가 허용된 공실에 대해 관리자가 지금 현장 준비를 확인한 사실을 기록합니다. 과거 취소 이력과 수행·제출·검수·급여는 보존하며 승인이나 수당을 만들지 않습니다. PIN 미등록·불일치는 현장 청결 확인과 독립이며 확인 후에도 PIN 입실 차단은 유지합니다. 현장 차단 사유가 있으면 ROOM_FIELD_READINESS_BLOCKED, 적용 조건이 바뀌면 ROOM_FIELD_READINESS_NOT_ELIGIBLE, 버전이 바뀌면 STALE_VERSION입니다. 새 실제 이용·청소 작업은 이 근거를 무효화합니다. 성공 후 readiness-resolution과 객실/예약을 다시 조회하세요.",
        ),
        "x-release-status": "candidate",
      },
    },
    "/v1/rooms/{roomId}/initial-readiness/confirm": {
      post: {
        ...roomMutationOperation(
          "confirmRoomInitialReadiness",
          "청소 이력 없는 공실의 입실 준비 확인",
          "RoomInitialReadinessRequest",
          "confirmation",
          200,
          "initialReadinessStatus가 NEEDS_CONFIRMATION인 공실의 현장 준비를 기록합니다. FIRST_USE_READY인 미사용 객실은 별도 확인이 필요 없습니다. 다음 입실의 청결 근거만 제공하며 다른 입실 차단 사유는 그대로 적용합니다. 완료 후 객실과 현재 예약을 다시 조회하세요.",
        ),
        "x-release-status": "candidate",
      },
    },
    "/v1/rooms/fixed-memos/batch": {
      post: {
        tags: ["Rooms"],
        operationId: "getRoomFixedMemosBatch",
        summary: "관리자 객실 고정 메모 일괄 조회",
        description:
          "활성 관리자 전용 읽기 요청입니다. 서로 다른 객실 ID를 1~50개 전달합니다. 대소문자만 다른 중복도 거부합니다. 요청 순서로 모든 객실의 최신 메모를 반환하며 없는 객실이 섞이면 전체 요청이 실패합니다. 미작성은 version 0과 memo·updatedAt null, 비운 메모는 최신 버전·시각과 memo null입니다. JSON은 최대 16 KiB입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["roomIds"],
                properties: {
                  roomIds: {
                    type: "array",
                    minItems: 1,
                    maxItems: 50,
                    uniqueItems: true,
                    items: { type: "string", format: "uuid" },
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "요청한 모든 객실의 현재 메모와 메모 버전",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["items"],
                  properties: {
                    items: {
                      type: "array",
                      minItems: 1,
                      maxItems: 50,
                      items: { $ref: "#/components/schemas/RoomFixedMemo" },
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "413": errorResponse,
          "415": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/fixed-memo": {
      get: roomFixedMemoOperation(false),
      put: roomFixedMemoOperation(true),
    },
    "/v1/rooms/{roomId}/master-data": {
      patch: roomMutationOperation(
        "changeRoomMasterData",
        "객실 기준정보 변경",
        "RoomMasterDataRequest",
        "room",
        200,
        "expectedVersion은 현재 room.stateVersion입니다. 객실 타입·엘리베이터 구역·기준정보 확인 상태를 기존 DB CAS·감사·멱등성 command로 변경합니다.",
      ),
    },
    "/v1/rooms/{roomId}/operation-blocks": {
      get: {
        tags: ["Rooms"],
        operationId: "listRoomOperationBlocks",
        summary: "객실 운영 차단 조회",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. actionable은 해제되지 않은 차단 전체를 뜻하며 미래 scheduled, 현재 active, 시간이 지난 expired 항목을 모두 반환합니다. startsAt,id 내림차순 keyset으로 limit 기본 50·최대 100이며 opaque cursor는 actor·roomId·status·stream·sort에 서명됩니다. 반환된 id와 roomStateVersion은 차단 해제 명령에 그대로 사용합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          roomIdParameter(),
          {
            name: "status",
            in: "query",
            required: false,
            schema: {
              type: "string",
              enum: ["actionable"],
              default: "actionable",
            },
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description: "직전 응답 nextCursor의 opaque 서명값",
          },
        ],
        responses: {
          "200": {
            description: "해제되지 않은 객실 운영 차단과 현재 room CAS version",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/RoomOperationBlocksEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
      post: roomMutationOperation(
        "createRoomOperationBlock",
        "객실 운영 차단 생성",
        "RoomOperationBlockRequest",
        "operation",
        201,
        "객실 운영 차단을 append합니다. startsAt을 생략하면 DB 시각을 사용하며 endsAt은 null일 수 있습니다.",
      ),
    },
    "/v1/rooms/{roomId}/operation-blocks/{blockId}/release": {
      post: roomMutationOperation(
        "releaseRoomOperationBlock",
        "객실 운영 차단 해제",
        "RoomOperationDecisionRequest",
        "operation",
        200,
        "기존 차단을 삭제하지 않고 release 이력과 객실 CAS version을 기록합니다.",
        roomEntityIdParameter("blockId", "해제할 운영 차단 ID"),
      ),
    },
    "/v1/rooms/{roomId}/occupancy-corrections": {
      post: roomMutationOperation(
        "correctRoomOccupancy",
        "객실 점유 상태 보정",
        "RoomOccupancyCorrectionRequest",
        "correction",
        201,
        "예약·투숙 segment의 현재 점유 경계를 관리자 보정 이력으로 append합니다. UI 대표 status를 덮어쓰지 않으며 reasonCode, effectiveAt, room CAS, 멱등 receipt와 감사를 보존합니다.",
      ),
    },
    "/v1/rooms/{roomId}/display-status-overrides": {
      post: roomMutationOperation(
        "overrideRoomDisplayStatus",
        "객실 표시 분류 강제 조정",
        "RoomDisplayStatusOverrideRequest",
        "statusOverride",
        201,
        "표시/운영 분류만 append-only override로 조정하거나 null로 해제합니다. canonicalPrimaryDisplayStatus와 점유·예약·readiness·bookability 원장은 바뀌지 않습니다. BLOCKED 표시만으로 실제 배정을 막지 않으며 실제 차단에는 operation-block command를 사용해야 합니다.",
      ),
    },
    "/v1/rooms/candles": {
      get: {
        tags: ["Rooms"],
        operationId: "listRoomCandles",
        summary: "객실 촛불 최소 정보 조회",
        description:
          "active/password-complete 관리자와 모든 메이드의 live session 전용. 담당·제출·승인·7일 조건 없이 객실 식별/현재 수량/CAS만 조회합니다. UUID 오름차순 keyset, 기본/최대 50건이며 nextCursor가 null일 때 종료합니다. roomId 단건 필터와 cursor는 함께 사용할 수 없습니다. 다른 객실 정보·이력·PIN 권한은 부여하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          {
            name: "roomId",
            in: "query",
            required: false,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: {
              type: "string",
              pattern: "^(?:[1-9]|[1-4]\\d|50)$",
              default: "50",
            },
          },
        ],
        responses: {
          "200": {
            description: "촛불 최소 조회 page",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomCandlePage" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/candles": {
      post: roomMutationOperation(
        "setRoomCandleCount",
        "객실 촛불 수량 기록",
        "RoomCandleRequest",
        "operation",
        201,
        "active/password-complete 관리자와 모든 메이드가 live session으로 현재 수량을 조정합니다. 담당 여부·제출·승인·7일 제한이나 관리자 재승인은 없습니다. 감소/0 초기화는 실제 회수 확인인 physicallyVerified=true를 요구하며 관리자 승인 필드가 아닙니다. CAS와 기존 멱등 receipt를 유지합니다. 0은 촛불 사유만 해소하며 다른 차단·준비 조건과 제출/검수/수익 이력은 바꾸지 않습니다.",
        undefined,
        ["admin", "maid"],
      ),
    },
    "/v1/rooms/{roomId}/issues": {
      get: {
        tags: ["Rooms"],
        operationId: "listRoomIssues",
        summary: "객실 미해결 이슈 조회",
        description:
          "비밀번호 변경을 완료한 active business admin 전용입니다. status=open인 미해결 이슈를 reportedAt,id 내림차순 keyset으로 조회합니다. limit 기본 50·최대 100이며 opaque cursor는 actor·roomId·status·stream·sort에 서명됩니다. 반환된 id와 roomStateVersion은 이슈 해결 명령에 그대로 사용합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          roomIdParameter(),
          {
            name: "status",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["open"], default: "open" },
          },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            schema: { type: "string", minLength: 1, maxLength: 1024 },
            description: "직전 응답 nextCursor의 opaque 서명값",
          },
        ],
        responses: {
          "200": {
            description: "객실 미해결 이슈와 현재 room CAS version",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomIssuesEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
      post: roomMutationOperation(
        "reportRoomIssue",
        "객실 이슈 등록",
        "RoomIssueRequest",
        "operation",
        201,
        "객실 이슈를 등록합니다. description에 전화번호나 이메일 등 연락처를 넣으면 SENSITIVE_TEXT_NOT_ALLOWED로 거부합니다.",
      ),
    },
    "/v1/rooms/{roomId}/issues/{issueId}/resolve": {
      post: roomMutationOperation(
        "resolveRoomIssue",
        "객실 이슈 해결",
        "RoomOperationDecisionRequest",
        "operation",
        200,
        "이슈 원장을 삭제하지 않고 해결 상태와 사유를 기록합니다.",
        roomEntityIdParameter("issueId", "해결할 객실 이슈 ID"),
      ),
    },
    "/v1/rooms/{roomId}/pin-sync-events": {
      post: {
        ...roomMutationOperation(
          "recordRoomPinSync",
          "객실 PIN 동기화 상태 기록(legacy)",
          "RoomPinSyncRequest",
          "operation",
          201,
          "기존 클라이언트 호환용 상태 기록 endpoint입니다. current PIN을 생성하거나 초기화하지 않으므로 신규 프론트는 사용하지 말고 bootstrap/prepare/confirm/rollback API를 사용합니다. PIN 원문 필드는 허용하지 않습니다.",
        ),
        deprecated: true,
      },
    },
    "/v1/rooms/pins/bootstrap": {
      post: {
        tags: ["Rooms"],
        operationId: "bootstrapRoomPins",
        summary: "누락된 객실 initial PIN 자동 생성",
        description:
          "active business admin 전용 원자적 bounded command입니다. 서버 CSPRNG가 batch 안에서 중복되지 않는 4자리 PIN을 생성하고 current PIN이 없으며 unresolved 물리 변경도 없는 객실만 최대 25실씩 version 1 mismatch 상태로 초기화합니다. initialized는 이 transaction에서 신규 PIN 원장 전체가 확정된 객실이고 skipped는 기존 current 또는 unresolved 물리 변경을 보존한 객실이며 오류 은폐용이 아닙니다. 생성 credential은 관리자 전용 30초 reveal lease와 no-store 응답으로만 반환되며 DB receipt·로그·감사·알림에는 평문이나 envelope를 저장하지 않습니다. 응답 유실 시 같은 Idempotency-Key로 receipt를 재생하고 아직 현장 확인 전인 generated PIN을 다시 열람할 수 있습니다. 현장 도어락 설정 후 generated confirm을 완료해야 verified 및 Sheet 동기화 상태가 됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RoomPinBootstrapRequest" },
            },
          },
        },
        responses: {
          "200": {
            description:
              "30초 표시용 generated credential을 포함한 bounded 초기화 결과",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/RoomPinBootstrapEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/pin/generated/confirm": {
      post: {
        tags: ["Rooms"],
        operationId: "confirmGeneratedRoomPin",
        summary: "자동 생성 PIN 현장 적용 확인",
        description:
          "active business admin이 generated PIN을 실제 도어락에 설정한 뒤 호출합니다. current version과 generated-pending mismatch를 CAS로 재검증하고 verified sync event와 Sheet outbox를 한 transaction에 기록합니다. 같은 Idempotency-Key 재시도는 최초 confirmation receipt를 반환합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [roomIdParameter(), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/GeneratedRoomPinConfirmRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "현장 적용 확인 결과",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref:
                    "#/components/schemas/GeneratedRoomPinConfirmationEnvelope",
                },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/pin-recovery": {
      get: {
        tags: ["Rooms"],
        operationId: "getRoomPinRecovery",
        summary: "객실 PIN 현장 확인 상태 조회",
        description:
          "활성 관리자가 현재 PIN 버전, 동기화 상태와 가능한 다음 절차를 확인합니다. 비밀번호와 암호화 자료는 응답에 포함하지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [roomIdParameter()],
        responses: {
          "200": {
            description: "현재 객실의 복구 상태",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/RoomPinRecoveryEnvelope",
                },
              },
            },
          },
          "400": pinRecoveryErrorResponse,
          "401": pinRecoveryErrorResponse,
          "403": pinRecoveryErrorResponse,
          "404": pinRecoveryErrorResponse,
          "500": pinRecoveryErrorResponse,
          "503": pinRecoveryErrorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/pin-recovery/confirm-sheet": {
      post: {
        tags: ["Rooms"],
        operationId: "confirmSheetRoomPin",
        summary: "시트에서 가져온 객실 PIN의 현장 일치 확인",
        description:
          "상태 조회의 confirm_sheet 동작이 허용될 때만 현장에서 확인한 값을 입력합니다. 일치하면 해당 PIN 버전의 확인 이력을 남깁니다. 값이 다르면 불일치를 유지합니다. 응답 유실은 동일 입력과 요청 키로 확인하고 버전 충돌 시 상태와 현장을 다시 확인합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [roomIdParameter(), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/ConfirmSheetRoomPinRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "요청한 PIN 버전의 확인 기록",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/SheetRoomPinConfirmationEnvelope",
                },
              },
            },
          },
          "400": pinRecoveryErrorResponse,
          "401": pinRecoveryErrorResponse,
          "403": pinRecoveryErrorResponse,
          "404": pinRecoveryErrorResponse,
          "409": pinRecoveryErrorResponse,
          "413": pinRecoveryErrorResponse,
          "415": pinRecoveryErrorResponse,
          "429": {
            ...pinRecoveryErrorResponse,
            headers: {
              ...pinRecoveryErrorResponse.headers,
              "Retry-After": {
                description: "다시 확인할 수 있을 때까지 기다릴 초",
                schema: { type: "integer", minimum: 1 },
              },
            },
          },
          "500": pinRecoveryErrorResponse,
          "503": pinRecoveryErrorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/pin-changes/prepare": {
      post: {
        tags: ["Rooms"],
        operationId: "prepareRoomPinChange",
        summary: "물리 도어락 PIN 변경 준비",
        description:
          "서버가 현재 roomNumber와 128 UTF-8 바이트 이하 pinDigits를 결합해 암호화한 뒤 5분 이하 변경 lease를 만듭니다. current PIN version이 0인 최초 등록에서 admin client가 일반 수정 사유 ADMIN_PHYSICAL_CHANGE를 보내도 서버가 ADMIN_INITIAL_PIN으로 정규화하며, request hash와 감사 사유도 정규화된 값을 사용합니다. 이 단계는 current PIN을 바꾸지 않고 즉시 mismatch로 전환하므로 실제 체크인과 admin 일반 reveal은 차단하지만 현재 통보된 담당 메이드의 일반 reveal과 예약 등록은 차단하지 않습니다. maid mismatch reveal은 authoritative current stored PIN을 반환하며 물리 도어락 일치를 의미하지 않습니다. maid는 본인의 현재 통보 assignment·in_progress attempt·현재 pinVersion의 unrevoked accessLeaseId를 모두 보내야 합니다. 응답 유실 시 같은 Idempotency-Key와 같은 PIN을 재전송하며, 다른 PIN은 IDEMPOTENCY_KEY_REUSED입니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [roomIdParameter(), idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/RoomPinChangePrepareRequest",
              },
            },
          },
        },
        responses: {
          "201": {
            description: "물리 변경 대기 lease",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomPinChangeEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/pin-changes/{leaseId}/confirm": {
      post: {
        tags: ["Rooms"],
        operationId: "confirmRoomPinChange",
        summary: "물리 도어락 PIN 변경 확인·저장",
        description:
          "현장에서 준비한 PIN이 실제 도어락에 적용된 뒤에만 호출합니다. current pointer CAS, immutable revision, verified sync event, 비밀 없는 sheet outbox, audit와 receipt를 한 transaction에서 기록합니다. maid 권한은 준비 lease에 결합된 assignment·attempt·access lease를 다시 확인합니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [
          roomIdParameter(),
          roomEntityIdParameter("leaseId", "확인할 PIN 변경 lease ID"),
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/RoomPinChangeFinishRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "확인된 새 PIN revision",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomPinChangeEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/pin-changes/{leaseId}/rollback": {
      post: {
        tags: ["Rooms"],
        operationId: "rollbackRoomPinChange",
        summary: "기존 물리 PIN 복구 확인",
        description:
          "active business admin이 실제 도어락을 기존 current PIN으로 되돌렸음을 확인한 경우에만 unresolved mismatch를 해소합니다. PIN 원문이나 자유 입력 사유는 받지 않습니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin"],
        parameters: [
          roomIdParameter(),
          roomEntityIdParameter("leaseId", "복구할 PIN 변경 lease ID"),
          idempotencyHeader,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/RoomPinChangeFinishRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "기존 current PIN으로 복구 확인",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomPinChangeEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
        },
      },
    },
    "/v1/rooms/{roomId}/pin/reveal": {
      post: {
        tags: ["Rooms"],
        operationId: "revealRoomPin",
        summary: "현재 객실 PIN 일시 표시",
        description:
          "30초 이하의 private reveal lease로 복호화한 뒤 세션·비밀번호·current PIN revision과 maid의 exact current/notified assignment entitlement를 DB에서 최종 재검증하고 sensitive.read append가 성공한 경우에만 plaintext credential을 반환합니다. 담당 메이드에게는 pinSyncStatus와 물리 도어락 확인이 reveal 권한 조건이 아니므로 mismatch에서도 현재 저장 PIN을 즉시 반환하며, 이 값이 물리 도어락과 일치한다는 의미는 아닙니다. admin 일반 reveal은 기존 verified sync 조건을 유지합니다. entitlement는 통보 delivery outbox와 함께 확정되어 availableFrom 전에도 유효하고 field completion·upload·submission·inspection pending 동안 유지되며, 최종 승인/반려·승인 취소·재배정·계정 비활성화 workflow의 최종 정리·PIN rotation 때 즉시 종료됩니다. deactivation_pending/upload_only 동안 원장 이력은 유지되지만 active가 아닌 계정의 실제 reveal은 차단됩니다. 클라이언트는 clearAfterSeconds와 expiresAt 중 더 이른 시점 또는 화면 이동·background·pagehide·device lock·assignment removal·relock 즉시 plaintext를 지워야 하며 URL, clipboard, cache, offline 또는 영구 저장소에 기록하면 안 됩니다.",
        security: [{ bearerAuth: [] }],
        "x-required-roles": ["admin", "maid"],
        parameters: [roomIdParameter()],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RoomPinRevealRequest" },
            },
          },
        },
        responses: {
          "200": {
            description:
              "최대 30초 동안만 메모리에 표시할 plaintext credential",
            headers: { "Cache-Control": noStoreHeader },
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RoomPinRevealEnvelope" },
              },
            },
          },
          "400": errorResponse,
          "401": errorResponse,
          "403": errorResponse,
          "404": errorResponse,
          "409": errorResponse,
          "500": errorResponse,
          "503": errorResponse,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description:
          "로그인 응답의 accessToken만 입력합니다. `Bearer ` 접두사는 Swagger UI가 자동으로 붙이며 토큰을 저장하거나 공유하지 않습니다.",
      },
    },
    schemas: {
      ...roomImportSchemas,
      ...roomReadyCorrectionSchemas,
      ...payrollRemittanceSchemas,
      CheckoutIncidentReportRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedExecutionVersion",
          "expectedAssignmentId",
          "expectedAssignmentRevision",
        ],
        properties: {
          expectedExecutionVersion: { type: "integer", minimum: 1 },
          expectedAssignmentId: { type: "string", format: "uuid" },
          expectedAssignmentRevision: { type: "integer", minimum: 1 },
        },
      },
      CheckoutIncidentReassignment: {
        type: "object",
        additionalProperties: false,
        required: [
          "maidProfileId",
          "sequenceNumber",
          "serviceDate",
          "availableFrom",
          "dueAt",
        ],
        properties: {
          maidProfileId: { type: "string", format: "uuid" },
          sequenceNumber: { type: "integer", minimum: 1 },
          serviceDate: { type: "string", format: "date" },
          availableFrom: { ...checkoutIncidentTimestampSchema },
          dueAt: { ...checkoutIncidentTimestampSchema },
        },
      },
      CheckoutIncidentDecisionRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedVersion",
          "expectedImpactFingerprint",
          "decision",
          "reasonCode",
          "newCheckoutAt",
          "reassignment",
        ],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          expectedImpactFingerprint: {
            type: "string",
            pattern: "^[0-9a-f]{64}$",
            description: "사건 조회 응답의 서버 계산 영향 범위 fingerprint",
          },
          decision: {
            type: "string",
            enum: ["EXTEND_CHECKOUT", "CONFIRM_DEPARTED", "FALSE_REPORT"],
          },
          reasonCode: {
            type: "string",
            enum: [
              "GUEST_STILL_PRESENT_EXTENDED",
              "GUEST_DEPARTURE_CONFIRMED",
              "REPORT_FALSE_CONFIRMED",
            ],
          },
          newCheckoutAt: {
            anyOf: [{ ...checkoutIncidentTimestampSchema }, { type: "null" }],
          },
          reassignment: {
            $ref: "#/components/schemas/CheckoutIncidentReassignment",
          },
        },
      },
      CheckoutIncident: {
        type: "object",
        additionalProperties: false,
        required: [
          "incidentId",
          "reservationId",
          "roomId",
          "cleaningTargetId",
          "assignmentId",
          "attemptId",
          "reportedBy",
          "reasonCode",
          "status",
          "version",
          "impactFingerprint",
          "reportedAt",
        ],
        properties: {
          incidentId: { type: "string", format: "uuid" },
          reservationId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid" },
          reportedBy: { type: "string", format: "uuid" },
          reasonCode: { type: "string", enum: ["GUEST_STILL_PRESENT"] },
          status: { type: "string", enum: ["open", "resolved"] },
          version: { type: "integer", minimum: 1 },
          impactFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
          reportedAt: { ...checkoutIncidentTimestampSchema },
          resolvedAt: {
            anyOf: [{ ...checkoutIncidentTimestampSchema }, { type: "null" }],
          },
          currentDecisionId: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
          decision: {
            anyOf: [{ $ref: "#/components/schemas/CheckoutIncidentDecision" }, {
              type: "null",
            }],
          },
        },
      },
      CheckoutIncidentDecision: {
        type: "object",
        additionalProperties: false,
        required: [
          "decisionId",
          "incidentId",
          "incidentVersion",
          "decision",
          "reasonCode",
          "decidedBy",
          "decidedAt",
          "nextAssignmentId",
        ],
        properties: {
          decisionId: { type: "string", format: "uuid" },
          incidentId: { type: "string", format: "uuid" },
          incidentVersion: { type: "integer", minimum: 1 },
          decision: {
            type: "string",
            enum: ["EXTEND_CHECKOUT", "CONFIRM_DEPARTED", "FALSE_REPORT"],
          },
          reasonCode: { type: "string" },
          decidedBy: { type: "string", format: "uuid" },
          decidedAt: { ...checkoutIncidentTimestampSchema },
          newCheckoutAt: { ...checkoutIncidentTimestampSchema },
          nextAssignmentId: { type: "string", format: "uuid" },
          nextAttemptId: { type: "string", format: "uuid" },
        },
      },
      CheckoutIncidentListItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "incidentId",
          "status",
          "roomId",
          "roomNumber",
          "cleaningTargetId",
          "assignmentId",
          "attemptId",
          "reportedAt",
          "serviceDate",
          "allowedDecisions",
        ],
        properties: {
          incidentId: { type: "string", format: "uuid" },
          status: { type: "string", enum: ["open"] },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          cleaningTargetId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid" },
          reportedAt: {
            type: "string",
            format: "date-time",
            pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{6}Z$",
            description: "UTC 6자리 microsecond를 그대로 보존하는 seek anchor",
          },
          serviceDate: {
            type: "string",
            format: "date",
            description: "신고에 연결된 assignment의 불변 service_date",
          },
          allowedDecisions: {
            type: "array",
            minItems: 3,
            maxItems: 3,
            uniqueItems: true,
            prefixItems: [
              { type: "string", enum: ["EXTEND_CHECKOUT"] },
              { type: "string", enum: ["CONFIRM_DEPARTED"] },
              { type: "string", enum: ["FALSE_REPORT"] },
            ],
            items: {
              type: "string",
              enum: ["EXTEND_CHECKOUT", "CONFIRM_DEPARTED", "FALSE_REPORT"],
            },
            description:
              "이 순서의 메뉴 안내이며 결정 전에 최신 상세 version·impactFingerprint 조회 필수",
          },
        },
      },
      CheckoutIncidentListEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["items", "nextCursor"],
        properties: {
          items: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/CheckoutIncidentListItem" },
          },
          nextCursor: {
            anyOf: [{ type: "string", minLength: 1, maxLength: 1024 }, {
              type: "null",
            }],
          },
        },
      },
      CheckoutIncidentEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["incident"],
        properties: {
          incident: { $ref: "#/components/schemas/CheckoutIncident" },
        },
      },
      BombRoomReportRequest: {
        type: "object",
        additionalProperties: false,
        required: ["evidencePhotoIds", "memo"],
        properties: {
          evidencePhotoIds: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            uniqueItems: true,
            items: { type: "string", format: "uuid" },
            description: "본인 attempt의 현재 verified 사진 version ID",
          },
          memo: {
            type: "string",
            minLength: 1,
            maxLength: 500,
            description:
              "검수용 신고 메모. audit/notification에는 복제되지 않습니다.",
          },
        },
      },
      CreateSubmissionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["clientSubmissionId", "expectedRevision", "candleCount"],
        properties: {
          clientSubmissionId: { type: "string", format: "uuid" },
          expectedRevision: {
            type: "integer",
            minimum: 0,
            description: "최초0, 이후 current submission pointer revision CAS",
          },
          candleCount: { type: "integer", minimum: 0, maximum: 2147483647 },
        },
      },
      BombRoomDecisionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["decision", "reasonCode"],
        properties: {
          decision: { type: "string", enum: ["approved", "rejected"] },
          reasonCode: {
            type: "string",
            enum: [
              "BOMB_CONFIRMED",
              "BOMB_NOT_CONFIRMED",
              "BOMB_EVIDENCE_INSUFFICIENT",
            ],
            description:
              "approved는 BOMB_CONFIRMED만, rejected는 나머지 두 코드만 허용합니다.",
          },
        },
      },
      InspectionDecisionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["reasonCode"],
        properties: {
          reasonCode: {
            type: "string",
            enum: ["QUALITY_OK"],
          },
        },
      },
      InspectionRejectionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["reasonCode"],
        properties: {
          reasonCode: {
            type: "string",
            enum: [
              "QUALITY_REWORK",
              "EVIDENCE_INCOMPLETE",
              "CLEANING_INCOMPLETE",
            ],
          },
          reasonText: {
            type: "string",
            minLength: 1,
            maxLength: 500,
            description:
              "선택 입력. 앞뒤 공백을 정리한 뒤 1~500자여야 하며 본문 안의 줄바꿈을 보존합니다. 같은 요청을 재시도할 때는 같은 본문과 멱등성 키를 사용합니다.",
          },
        },
      },
      CleaningSubmission: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "attemptId",
          "version",
          "status",
          "submittedBy",
          "submittedAt",
          "currentRevision",
          "current",
          "photoCount",
          "candleCount",
        ],
        properties: {
          completion: { $ref: "#/components/schemas/SubmissionCompletion" },
          pay: { $ref: "#/components/schemas/SubmissionPay" },
          id: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid" },
          version: { type: "integer", minimum: 1 },
          status: {
            type: "string",
            enum: ["submitted", "superseded", "approved", "rejected"],
          },
          submittedBy: { type: "string", format: "uuid" },
          submittedAt: { type: "string", format: "date-time" },
          currentRevision: { type: "integer", minimum: 1 },
          current: { type: "boolean" },
          photoCount: { type: "integer", minimum: 1, maximum: 100 },
          candleCount: { type: "integer", minimum: 0 },
          bombReportId: { type: ["string", "null"], format: "uuid" },
          roomIssues: { $ref: "#/components/schemas/SubmissionRoomIssues" },
          bombDecision: {
            type: ["string", "null"],
            enum: ["approved", "rejected", null],
          },
          inspectionDecision: {
            type: ["string", "null"],
            enum: ["approved", "rejected", null],
          },
          inspectionReasonCode: { type: ["string", "null"] },
          inspectionReasonText: {
            type: ["string", "null"],
            maxLength: 500,
            description:
              "검수 관리자 또는 해당 제출 담당자의 상세 조회에 제공하는 반려 문장. 코드만 기록했으면 null입니다.",
          },
          decidedAt: { type: ["string", "null"], format: "date-time" },
          bombReport: {
            type: "object",
            additionalProperties: false,
            required: [
              "id",
              "attemptId",
              "memo",
              "evidenceCount",
              "evidencePhotoIds",
              "reportedAt",
            ],
            properties: {
              id: { type: "string", format: "uuid" },
              attemptId: { type: "string", format: "uuid" },
              memo: { type: "string", minLength: 1, maxLength: 500 },
              evidenceCount: { type: "integer", minimum: 1, maximum: 20 },
              evidencePhotoIds: {
                type: "array",
                minItems: 1,
                maxItems: 20,
                uniqueItems: true,
                items: { type: "string", format: "uuid" },
                description:
                  "봉인된 증빙 photo version ID. 관리자만 기존 사진 content API에서 조회합니다.",
              },
              reportedAt: { type: "string", format: "date-time" },
            },
          },
          photos: {
            type: "array",
            maxItems: 100,
            description:
              "관리자 검수 상세에만 포함되는 immutable 제출 증빙 목록입니다. photoId는 기존 사진 content API 조회에 사용하며 provider locator/hash는 노출하지 않습니다.",
            items: { $ref: "#/components/schemas/SubmissionPhotoBinding" },
          },
          photoSlots: {
            type: "array",
            maxItems: 100,
            description:
              "관리자 검수 상세의 슬롯별 immutable 사진 배열. 같은 슬롯에서는 사진 displayOrder를 보존합니다.",
            items: { $ref: "#/components/schemas/SubmissionPhotoSlot" },
          },
          reviewContext: {
            $ref: "#/components/schemas/SubmissionReviewContext",
          },
        },
      },
      SubmissionPhotoBinding: {
        type: "object",
        additionalProperties: false,
        required: [
          "photoId",
          "targetPhotoSlotId",
          "slotKey",
          "label",
          "displayOrder",
          "required",
          "photoVersion",
          ...photoRetentionRequired,
        ],
        properties: {
          photoId: { type: "string", format: "uuid" },
          photoItemId: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
          itemRevision: {
            anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }],
          },
          photoDisplayOrder: {
            anyOf: [{ type: "integer", minimum: 0, maximum: 19 }, {
              type: "null",
            }],
          },
          targetPhotoSlotId: { type: "string", format: "uuid" },
          slotKey: { type: "string" },
          label: { type: "string" },
          displayOrder: { type: "integer", minimum: 0, maximum: 99 },
          required: { type: "boolean" },
          photoVersion: { type: "integer", minimum: 1 },
          ...photoRetentionProperties,
        },
      },
      SubmissionPhotoSlot: {
        type: "object",
        additionalProperties: false,
        required: [
          "targetPhotoSlotId",
          "slotKey",
          "label",
          "displayOrder",
          "required",
          "photos",
        ],
        properties: {
          targetPhotoSlotId: { type: "string", format: "uuid" },
          slotKey: { type: "string" },
          label: { type: "string" },
          displayOrder: { type: "integer", minimum: 0, maximum: 99 },
          required: { type: "boolean" },
          photos: {
            type: "array",
            minItems: 1,
            maxItems: 10,
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "photoId",
                "photoItemId",
                "itemRevision",
                "displayOrder",
                "photoVersion",
                ...photoRetentionRequired,
              ],
              properties: {
                photoId: { type: "string", format: "uuid" },
                photoItemId: {
                  anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
                },
                itemRevision: {
                  anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }],
                },
                displayOrder: { type: "integer", minimum: 0, maximum: 19 },
                photoVersion: { type: "integer", minimum: 1 },
                ...photoRetentionProperties,
              },
            },
          },
        },
      },
      SubmissionReviewContext: {
        type: "object",
        additionalProperties: false,
        required: [
          "cleaningTargetId",
          "cleaningKind",
          "roomNumber",
          "serviceDate",
          "maidProfileId",
        ],
        properties: {
          cleaningTargetId: { type: "string", format: "uuid" },
          cleaningKind: {
            type: "string",
            enum: ["checkout", "stayover", "additional", "reclean"],
          },
          roomNumber: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          maidProfileId: { type: "string", format: "uuid" },
        },
      },
      SubmissionRoomIssues: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            memo: { type: "string" },
            reportedAt: { type: "string", format: "date-time" },
            evidencePhotoIds: {
              type: "array",
              items: { type: "string", format: "uuid" },
            },
          },
        },
      },
      RoomIssueReportEnvelope: {
        type: "object",
        required: ["roomIssue"],
        properties: {
          roomIssue: {
            type: "object",
            required: ["id", "attemptId", "evidenceCount"],
            properties: {
              id: { type: "string", format: "uuid" },
              attemptId: { type: "string", format: "uuid" },
              evidenceCount: { type: "integer", minimum: 1, maximum: 10 },
            },
          },
        },
      },
      SubmissionCompletion: {
        type: ["object", "null"],
        description:
          "신규 제출 완료 시에만 제공됩니다. revision은 제출 내용 수정용 버전입니다.",
        required: ["revision", "editableUntil", "canEdit", "bombReported"],
        properties: {
          revision: { type: "integer", minimum: 1 },
          editableUntil: { type: "string", format: "date-time" },
          canEdit: { type: "boolean" },
          bombReported: { type: "boolean" },
        },
      },
      SubmissionPay: {
        type: ["object", "null"],
        required: [
          "payRevision",
          "currentAmount",
          "bonusStatus",
          "bonusAmount",
        ],
        properties: {
          payRevision: { type: "integer", minimum: 0 },
          currentAmount: { type: ["integer", "null"], minimum: 0 },
          bonusStatus: {
            type: "string",
            enum: ["none", "pending", "confirmed", "declined"],
          },
          bonusAmount: { type: ["integer", "null"], minimum: 0 },
        },
      },
      CleaningRevisionReport: {
        type: "object",
        additionalProperties: false,
        required: ["memo", "evidencePhotoIds"],
        properties: {
          memo: { type: "string", minLength: 1, maxLength: 500 },
          evidencePhotoIds: {
            type: "array",
            uniqueItems: true,
            maxItems: 10,
            items: { type: "string", format: "uuid" },
          },
        },
      },
      CleaningRevisionBombReport: {
        type: "object",
        additionalProperties: false,
        required: ["memo", "evidencePhotoIds"],
        properties: {
          memo: { type: "string", minLength: 1, maxLength: 500 },
          evidencePhotoIds: {
            type: "array",
            uniqueItems: true,
            minItems: 1,
            maxItems: 10,
            items: { type: "string", format: "uuid" },
          },
        },
      },
      CleaningRevisionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRevision", "changes"],
        properties: {
          expectedRevision: { type: "integer", minimum: 1 },
          changes: {
            type: "object",
            additionalProperties: false,
            required: ["photoIds", "candleCount", "roomIssues", "bombReport"],
            properties: {
              photoIds: {
                type: "array",
                minItems: 1,
                maxItems: 20,
                uniqueItems: true,
                items: { type: "string", format: "uuid" },
              },
              candleCount: { type: "integer", minimum: 0, maximum: 2147483647 },
              roomIssues: {
                type: "array",
                maxItems: 10,
                items: { $ref: "#/components/schemas/CleaningRevisionReport" },
              },
              bombReport: {
                anyOf: [
                  { type: "null" },
                  { $ref: "#/components/schemas/CleaningRevisionBombReport" },
                ],
              },
            },
          },
        },
      },
      CleaningRevisionResult: {
        type: "object",
        required: [
          "submissionId",
          "revision",
          "editableUntil",
          "canEdit",
          "bombReported",
        ],
        properties: {
          submissionId: { type: "string", format: "uuid" },
          revision: { type: "integer", minimum: 1 },
          editableUntil: { type: "string", format: "date-time" },
          canEdit: { type: "boolean" },
          bombReported: { type: "boolean" },
        },
      },
      CleaningPayRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedRevision",
          "expectedPayRevision",
          "expectedAmount",
          "kind",
          "amount",
          "reason",
        ],
        properties: {
          expectedRevision: {
            type: "integer",
            minimum: 1,
            description: "completion.revision, 기존 검수 건은 currentRevision",
          },
          expectedPayRevision: { type: "integer", minimum: 0 },
          expectedAmount: { type: "integer", minimum: 0, maximum: 2147483647 },
          kind: { type: "string", enum: ["total", "bomb_bonus"] },
          amount: { type: "integer", minimum: 0, maximum: 2147483647 },
          reason: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
      CleaningPayHistoryEntry: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["total", "bomb_bonus"] },
          revision: { type: "integer", minimum: 1 },
          payRevision: { type: "integer", minimum: 0 },
          previousAmount: { type: "integer", minimum: 0 },
          currentAmount: { type: "integer", minimum: 0 },
          reason: { type: "string", maxLength: 200 },
          decidedBy: { type: "string", format: "uuid" },
          decidedAt: { type: "string", format: "date-time" },
        },
      },
      CleaningPayResult: {
        type: "object",
        required: [
          "submissionId",
          "kind",
          "revision",
          "payRevision",
          "previousAmount",
          "currentAmount",
          "delta",
          "bonusStatus",
          "bonusAmount",
          "adjustmentId",
          "availableWeekStart",
        ],
        properties: {
          submissionId: { type: "string", format: "uuid" },
          kind: { type: "string", enum: ["total", "bomb_bonus"] },
          revision: { type: "integer", minimum: 1 },
          payRevision: { type: "integer", minimum: 0 },
          currentAmount: { type: "integer", minimum: 0, maximum: 2147483647 },
          bonusStatus: {
            type: "string",
            enum: ["none", "pending", "confirmed", "declined"],
          },
          bonusAmount: { type: ["integer", "null"], minimum: 0 },
          previousAmount: { type: "integer", minimum: 0 },
          delta: { type: "integer" },
          adjustmentId: { type: ["string", "null"], format: "uuid" },
          availableWeekStart: { type: ["string", "null"], format: "date" },
        },
      },
      CleaningHistorySubmission: {
        type: "object",
        required: [
          "id",
          "attemptId",
          "status",
          "photos",
          "fieldCompletedAt",
          "reviewContext",
        ],
        properties: {
          completion: { $ref: "#/components/schemas/SubmissionCompletion" },
          pay: { $ref: "#/components/schemas/SubmissionPay" },
          payHistory: {
            type: ["array", "null"],
            maxItems: 50,
            description:
              "관리자 전용 정정 기록입니다. 최신순으로 최대 50건을 표시합니다.",
            items: { $ref: "#/components/schemas/CleaningPayHistoryEntry" },
          },
          version: { type: "integer", minimum: 1 },
          current: { type: ["boolean", "null"] },
          currentRevision: { type: ["integer", "null"], minimum: 1 },
          submittedBy: { type: "string", format: "uuid" },
          performerProfileId: { type: "string", format: "uuid" },
          performerDisplayName: { type: "string" },
          roomNumber: { type: ["string", "null"] },
          roomTypeCode: { type: ["string", "null"] },
          roomTypeName: { type: ["string", "null"] },
          id: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid" },
          status: {
            type: "string",
            enum: ["submitted", "superseded", "approved", "rejected"],
          },
          inspectionReasonCode: { type: ["string", "null"] },
          inspectionReasonText: { type: ["string", "null"], maxLength: 500 },
          roomIssues: { $ref: "#/components/schemas/SubmissionRoomIssues" },
          fieldCompletedAt: { type: ["string", "null"], format: "date-time" },
          submittedAt: { type: "string", format: "date-time" },
          candleCount: { type: "integer", minimum: 0 },
          reviewContext: {
            $ref: "#/components/schemas/SubmissionReviewContext",
          },
          bombReport: {
            type: ["object", "null"],
            properties: {
              id: { type: "string", format: "uuid" },
              memo: { type: "string" },
              reportedAt: { type: "string", format: "date-time" },
              evidencePhotoIds: {
                type: "array",
                maxItems: 20,
                items: { type: "string", format: "uuid" },
              },
            },
          },
          photos: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              required: [
                "photoId",
                "slotKey",
                "label",
                "mediaAvailability",
                "expiresAt",
              ],
              properties: {
                photoId: { type: "string", format: "uuid" },
                slotKey: { type: "string" },
                label: { type: ["string", "null"] },
                mediaAvailability: {
                  type: "string",
                  enum: ["available", "expired", "purged", "unavailable"],
                },
                expiresAt: { type: ["string", "null"], format: "date-time" },
              },
            },
          },
        },
      },
      CleaningHistoryItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "submissionId",
          "attemptId",
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "roomTypeCode",
          "roomTypeName",
          "performerProfileId",
          "performerDisplayName",
          "cleaningKind",
          "originalServiceDate",
          "serviceDate",
          "startedAt",
          "fieldCompletedAt",
          "submittedAt",
          "inspectionStatus",
          "decidedAt",
          "photoCount",
          "mediaAvailability",
          "expiresAt",
          "baseFeeSnapshot",
          "earningTotalAmount",
        ],
        properties: {
          submissionVersion: { type: ["integer", "null"], minimum: 1 },
          currentRevision: { type: ["integer", "null"], minimum: 1 },
          completion: { $ref: "#/components/schemas/SubmissionCompletion" },
          pay: { $ref: "#/components/schemas/SubmissionPay" },
          submissionId: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
          attemptId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: {
            anyOf: [{ type: "string" }, { type: "null" }],
            description:
              "완료 attempt room snapshot 값이며 누락 시 현재 객실로 보정하지 않습니다.",
          },
          roomTypeCode: { anyOf: [{ type: "string" }, { type: "null" }] },
          roomTypeName: { anyOf: [{ type: "string" }, { type: "null" }] },
          performerProfileId: { type: "string", format: "uuid" },
          performerDisplayName: {
            type: "string",
            description:
              "현재 프로필 표시명입니다. 과거 수행 시점의 불변 snapshot은 아닙니다.",
          },
          cleaningKind: {
            type: "string",
            enum: ["checkout", "stayover", "additional", "reclean"],
          },
          originalServiceDate: { type: "string", format: "date" },
          serviceDate: { type: "string", format: "date" },
          startedAt: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
          },
          fieldCompletedAt: { type: "string", format: "date-time" },
          submittedAt: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
          },
          inspectionStatus: {
            type: "string",
            enum: ["not_submitted", "pending", "approved", "rejected"],
          },
          decidedAt: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
          },
          photoCount: { type: "integer", minimum: 0, maximum: 100 },
          mediaAvailability: {
            type: "string",
            enum: ["not_submitted", "available", "purged", "unavailable"],
          },
          expiresAt: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
          },
          baseFeeSnapshot: { type: "integer", minimum: 0 },
          earningTotalAmount: {
            anyOf: [{ type: "integer", minimum: 0 }, { type: "null" }],
          },
        },
      },
      CleaningHistoryPage: {
        type: "object",
        additionalProperties: false,
        required: ["date", "fromDate", "toDate", "items", "nextCursor"],
        properties: {
          date: { type: "string", format: "date" },
          fromDate: { type: "string", format: "date" },
          toDate: { type: "string", format: "date" },
          items: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/CleaningHistoryItem" },
          },
          nextCursor: {
            anyOf: [{ type: "string", minLength: 1, maxLength: 4096 }, {
              type: "null",
            }],
          },
        },
      },
      WorkHistoryDay: {
        type: "object",
        additionalProperties: false,
        required: [
          "date",
          "availableSubmitted",
          "assignmentNotified",
          "fieldCompleted",
        ],
        properties: {
          date: { type: "string", format: "date" },
          availableSubmitted: { type: "boolean" },
          assignmentNotified: { type: "boolean" },
          fieldCompleted: { type: "boolean" },
        },
      },
      WorkHistoryItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "maidProfileId",
          "maidDisplayName",
          "maidDisplayNameSource",
          "availabilitySubmittedAt",
          "availabilityCurrentVersion",
          "availabilityVersionCount",
          "days",
        ],
        properties: {
          maidProfileId: { type: "string", format: "uuid" },
          maidDisplayName: {
            type: "string",
            description:
              "현재 프로필 표시명이며 과거 시점의 불변 이름 snapshot이 아닙니다.",
          },
          maidDisplayNameSource: { type: "string", enum: ["current_profile"] },
          availabilitySubmittedAt: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
          },
          availabilityCurrentVersion: {
            anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }],
          },
          availabilityVersionCount: { type: "integer", minimum: 0 },
          days: {
            type: "array",
            minItems: 7,
            maxItems: 7,
            items: { $ref: "#/components/schemas/WorkHistoryDay" },
          },
        },
      },
      WorkHistorySummary: {
        type: "object",
        additionalProperties: false,
        required: [
          "maidCount",
          "availabilityMaidCount",
          "availabilityDayCount",
          "notifiedMaidCount",
          "notifiedDayCount",
          "fieldCompletedMaidCount",
          "fieldCompletedDayCount",
        ],
        properties: {
          maidCount: { type: "integer", minimum: 0 },
          availabilityMaidCount: { type: "integer", minimum: 0 },
          availabilityDayCount: { type: "integer", minimum: 0 },
          notifiedMaidCount: { type: "integer", minimum: 0 },
          notifiedDayCount: { type: "integer", minimum: 0 },
          fieldCompletedMaidCount: { type: "integer", minimum: 0 },
          fieldCompletedDayCount: { type: "integer", minimum: 0 },
        },
      },
      WorkHistoryPage: {
        type: "object",
        additionalProperties: false,
        required: [
          "weekStart",
          "weekEnd",
          "timezone",
          "summary",
          "items",
          "nextCursor",
        ],
        properties: {
          weekStart: { type: "string", format: "date" },
          weekEnd: { type: "string", format: "date" },
          timezone: { type: "string", enum: ["Asia/Seoul"] },
          summary: { $ref: "#/components/schemas/WorkHistorySummary" },
          items: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/WorkHistoryItem" },
          },
          nextCursor: {
            anyOf: [{ type: "string", minLength: 1, maxLength: 1024 }, {
              type: "null",
            }],
          },
        },
      },
      SubmissionEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["submission"],
        properties: {
          submission: { $ref: "#/components/schemas/CleaningSubmission" },
        },
      },
      SubmissionListEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["submissions"],
        properties: {
          submissions: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/CleaningSubmission" },
          },
        },
      },
      InspectionPageEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["submissions", "hasMore", "nextCursor"],
        properties: {
          submissions: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/CleaningSubmission" },
          },
          hasMore: {
            type: "boolean",
            description: "후속 page가 존재하는지 여부",
          },
          nextCursor: {
            type: ["string", "null"],
            maxLength: 1024,
            description:
              "다음 페이지가 있을 때만 반환하는 opaque signed cursor",
          },
        },
      },
      BombRoomReportEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["bombReport"],
        properties: {
          bombReport: {
            type: "object",
            additionalProperties: false,
            required: ["id", "attemptId", "evidenceCount", "reportedAt"],
            properties: {
              id: { type: "string", format: "uuid" },
              attemptId: { type: "string", format: "uuid" },
              evidenceCount: { type: "integer", minimum: 1, maximum: 20 },
              reportedAt: { type: "string", format: "date-time" },
            },
          },
        },
      },
      BombRoomDecisionEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["bombDecision"],
        properties: {
          bombDecision: {
            type: "object",
            additionalProperties: false,
            required: [
              "id",
              "submissionId",
              "decision",
              "reasonCode",
              "decidedAt",
            ],
            properties: {
              id: { type: "string", format: "uuid" },
              submissionId: { type: "string", format: "uuid" },
              decision: { type: "string", enum: ["approved", "rejected"] },
              reasonCode: { type: "string" },
              decidedAt: { type: "string", format: "date-time" },
            },
          },
        },
      },
      InspectionDecisionEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["inspection"],
        properties: {
          inspection: {
            type: "object",
            additionalProperties: false,
            required: [
              "submissionId",
              "decisionId",
              "decision",
              "reasonCode",
              "decidedAt",
              "earningId",
              "recleanTargetId",
              "recleanAssignmentId",
            ],
            oneOf: [
              { properties: { decision: { const: "approved" } } },
              {
                properties: { decision: { const: "rejected" } },
                required: ["reasonText"],
              },
            ],
            properties: {
              submissionId: { type: "string", format: "uuid" },
              decisionId: { type: "string", format: "uuid" },
              decision: { type: "string", enum: ["approved", "rejected"] },
              reasonCode: { type: "string" },
              reasonText: {
                type: ["string", "null"],
                maxLength: 500,
                description:
                  "반려 응답에 포함되는 문장. 코드만 보낸 반려는 null입니다.",
              },
              decidedAt: { type: "string", format: "date-time" },
              earningId: { type: ["string", "null"], format: "uuid" },
              recleanTargetId: { type: ["string", "null"], format: "uuid" },
              recleanAssignmentBlockReason,
              recleanAssignmentId: {
                type: ["string", "null"],
                format: "uuid",
              },
            },
          },
        },
      },
      AttemptPhotoSlots: {
        type: "object",
        additionalProperties: false,
        required: ["attemptId", "assignmentId", "assignmentRevision", "slots"],
        properties: {
          attemptId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          assignmentRevision: { type: "integer", minimum: 1 },
          slots: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "slotId",
                "slotKey",
                "required",
                "displayOrder",
                "maxPhotos",
                "currentRevision",
                "collectionRevision",
                "photoCount",
                "uploadStatus",
                "photoId",
                "photos",
              ],
              properties: {
                slotId: { type: "string", format: "uuid" },
                slotKey: { type: "string", pattern: "^[a-z][a-z0-9-]{0,79}$" },
                required: { type: "boolean" },
                displayOrder: { type: "integer", minimum: 0, maximum: 99 },
                maxPhotos: { type: "integer", enum: [1, 10, 20] },
                currentRevision: { type: "integer", minimum: 0 },
                collectionRevision: {
                  anyOf: [{ type: "integer", minimum: 0 }, { type: "null" }],
                },
                photoCount: { type: "integer", minimum: 0, maximum: 20 },
                uploadStatus: {
                  type: "string",
                  enum: [
                    "missing",
                    "cleared",
                    "verified",
                    "pending",
                    "failed",
                    "purged",
                    "expired",
                    "unavailable",
                  ],
                },
                photoId: {
                  anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
                  description:
                    "원본 읽기 권한이 있는 active 현재 회차+accepted+미만료 사진만 ID를 반환합니다. 업로드 전용 권한에는 null.",
                },
                photos: {
                  type: "array",
                  maxItems: 20,
                  items: { $ref: "#/components/schemas/AttemptPhotoItem" },
                },
                ...photoRetentionProperties,
              },
            },
          },
        },
      },
      PhotoUploadResponse: {
        allOf: [
          { $ref: "#/components/schemas/PhotoUploadOperation" },
          { type: "object", required: ["quotaWarning"] },
        ],
        description:
          "초기 업로드와 동일 key 재시도 모두 quotaWarning을 반환합니다. includePhotoSlots=true일 때만 photoSlots를 포함합니다. accepted 이외 또는 후속 조회 실패·배정 변경이면 null입니다. 재시도의 photoSlots는 새 조회 시점 결과이며 불변 receipt가 아닙니다. quota raw 사용량/Google 계정 정보는 반환하지 않습니다.",
      },
      AttemptPhotoItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "photoItemId",
          "itemRevision",
          "displayOrder",
          "photoId",
          "photoVersion",
          "uploadStatus",
          ...photoRetentionRequired,
        ],
        properties: {
          photoItemId: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
          itemRevision: { type: "integer", minimum: 1 },
          displayOrder: { type: "integer", minimum: 0, maximum: 19 },
          photoId: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
          photoVersion: { type: "integer", minimum: 1 },
          uploadStatus: {
            type: "string",
            enum: [
              "verified",
              "pending",
              "failed",
              "purged",
              "expired",
              "unavailable",
            ],
          },
          ...photoRetentionProperties,
        },
      },
      PhotoUploadBatchAdmission: {
        type: "object",
        additionalProperties: false,
        required: ["batchId", "maximumConcurrentTransfers", "items"],
        properties: {
          batchId: { type: "string", format: "uuid" },
          maximumConcurrentTransfers: { const: 2 },
          items: {
            type: "array",
            minItems: 2,
            maxItems: 2,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["photoItemId", "expiresAt", "quotaWarning"],
              properties: {
                photoItemId: { type: "string", format: "uuid" },
                expiresAt: { type: "string", format: "date-time" },
                quotaWarning: { type: "boolean" },
              },
            },
          },
        },
      },
      PhotoCollectionDeleteResponse: {
        type: "object",
        additionalProperties: false,
        required: [
          "attemptId",
          "targetSlotId",
          "photoItemId",
          "collectionRevision",
          "itemRevision",
          "deleted",
        ],
        properties: {
          attemptId: { type: "string", format: "uuid" },
          targetSlotId: { type: "string", format: "uuid" },
          photoItemId: { type: "string", format: "uuid" },
          collectionRevision: { type: "integer", minimum: 1 },
          itemRevision: { type: "integer", minimum: 2 },
          deleted: { const: true },
        },
      },
      PhotoUploadOperation: {
        type: "object",
        additionalProperties: false,
        // Only pre-provider/uncertain operations may lack retention metadata.
        // Keep the shared photo-item retention contract non-nullable.
        allOf: [
          {
            if: {
              properties: {
                status: {
                  enum: [
                    "provider_succeeded",
                    "accepted",
                    "compensation_pending",
                    "compensated",
                  ],
                },
              },
            },
            // biome-ignore lint/suspicious/noThenProperty: JSON Schema conditional keyword; value is data, not a callable thenable.
            then: {
              properties: {
                retentionPolicy: photoRetentionProperties.retentionPolicy,
                mediaAvailability: photoRetentionProperties.mediaAvailability,
              },
            },
          },
          {
            if: { properties: { retentionPolicy: { type: "null" } } },
            // biome-ignore lint/suspicious/noThenProperty: JSON Schema conditional keyword; value is data, not a callable thenable.
            then: { properties: { mediaAvailability: { type: "null" } } },
            else: {
              properties: {
                mediaAvailability: photoRetentionProperties.mediaAvailability,
              },
            },
          },
        ],
        required: [
          "operationId",
          "objectId",
          "attemptId",
          "targetSlotId",
          "photoItemId",
          "status",
          "leaseVersion",
          "leaseExpiresAt",
          "photoId",
          "photoVersion",
          "collectionRevision",
          "itemRevision",
          "uploadedAt",
          "purgeAfter",
          ...photoRetentionRequired,
          "compensationAllowed",
        ],
        properties: {
          operationId: { type: "string", format: "uuid" },
          objectId: {
            type: "string",
            format: "uuid",
            description: "앱 object UUID이며 Google Drive ID가 아닙니다.",
          },
          attemptId: { type: "string", format: "uuid" },
          targetSlotId: { type: "string", format: "uuid" },
          photoItemId: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
          status: {
            type: "string",
            enum: [
              "reserved",
              "provider_succeeded",
              "reconciliation_pending",
              "accepted",
              "compensation_pending",
              "compensated",
            ],
          },
          leaseVersion: { type: "integer", minimum: 0 },
          leaseExpiresAt: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
          },
          photoId: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
          photoVersion: {
            anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }],
          },
          collectionRevision: {
            anyOf: [{ type: "integer", minimum: 0 }, { type: "null" }],
          },
          itemRevision: {
            anyOf: [{ type: "integer", minimum: 0 }, { type: "null" }],
          },
          uploadedAt: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
            description:
              "서버가 identity/parent/MIME/size/SHA를 확인한 Google immutable createdTime. 클라이언트 촬영시각이 아닙니다.",
          },
          purgeAfter: {
            anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
            deprecated: true,
            description:
              "호환 별칭입니다. 새 클라이언트는 expiresAt을 사용합니다.",
          },
          ...photoRetentionProperties,
          retentionPolicy: {
            anyOf: [photoRetentionProperties.retentionPolicy, { type: "null" }],
            description:
              "reserved/reconciliation_pending에서 아직 보존 메타데이터가 없으면 null. mediaAvailability와 함께 null이며 저장 후에는 기존 정책 enum을 유지합니다.",
          },
          mediaAvailability: {
            anyOf: [photoRetentionProperties.mediaAvailability, {
              type: "null",
            }],
            description:
              "보존 메타데이터가 없는 미완료 operation에서만 null. 업로드 완료나 삭제 성공을 뜻하지 않습니다.",
          },
          compensationAllowed: {
            type: "boolean",
            description:
              "내부 fenced worker용 상태 표시입니다. 이 값은 클라이언트 삭제 capability가 아니며 공개 delete/worker endpoint는 없습니다.",
          },
          quotaWarning: {
            type: "boolean",
            description:
              "업로드 응답에서 필수. admission 기준 decimal10GB 이상 경고이며 raw 사용량은 노출하지 않습니다. 상태 조회에는 생략됩니다.",
          },
          photoSlots: {
            anyOf: [{ $ref: "#/components/schemas/AttemptPhotoSlots" }, {
              type: "null",
            }],
            description:
              "업로드 includePhotoSlots=true 전용. 기존 photo-slots GET과 같은 권한·projection. null이면 별도 GET fallback. 다음 변경은 snapshot의 최신 collection/item revision을 사용하며 409를 처리해야 합니다.",
          },
        },
      },
      AssignmentPreviewRequest: {
        type: "object",
        additionalProperties: false,
        required: ["serviceDate"],
        properties: {
          serviceDate: {
            type: "string",
            format: "date",
            description: "KST 오늘 또는 내일",
          },
          strategy: {
            type: "string",
            enum: [
              "proximity",
              "fee_balance",
              "room_count_balance",
              "balanced_zone_fee",
            ],
            default: "proximity",
            description:
              "근거리, 요금 균등, 건수 균등, 동선·요금 균형 중 선택합니다. balanced_zone_fee는 같은 구역의 가까운 층과 기본요금을 함께 비교합니다. 격차가 최고 기본요금 한 건을 넘고 충분히 줄어들 때만 A↔B 또는 B↔C 인접 층 이동을 하루 한 번까지 허용합니다. 1명 근무 시 다른 구역에 남은 객실은 수동 조정할 수 있습니다.",
          },
          previewSeed: {
            type: "string",
            minLength: 1,
            maxLength: 128,
            pattern: "^[A-Za-z0-9_-]{1,128}$",
            description:
              "응답 상관관계 호환 필드. 생략하면 서버 UUID 생성. 배정 판단이나 동률 결정에는 사용하지 않으며 개인정보 입력 금지",
          },
        },
      },
      AssignmentDurationPolicyRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedVersion",
          "standardMinutes",
          "premiumMinutes",
          "oceanPremiumMinutes",
          "oceanFamilyMinutes",
        ],
        properties: {
          expectedVersion: {
            type: "integer",
            minimum: 0,
            maximum: 9007199254740991,
          },
          standardMinutes: { type: "integer", minimum: 1, maximum: 2147483647 },
          premiumMinutes: { type: "integer", minimum: 1, maximum: 2147483647 },
          oceanPremiumMinutes: {
            type: "integer",
            minimum: 1,
            maximum: 2147483647,
          },
          oceanFamilyMinutes: {
            type: "integer",
            minimum: 1,
            maximum: 2147483647,
          },
        },
      },
      AssignmentDurationPolicy: {
        type: "object",
        additionalProperties: false,
        required: [
          "version",
          "status",
          "standardMinutes",
          "premiumMinutes",
          "oceanPremiumMinutes",
          "oceanFamilyMinutes",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          version: { type: "integer", minimum: 1 },
          status: { const: "confirmed" },
          standardMinutes: { type: "integer", minimum: 1 },
          premiumMinutes: { type: "integer", minimum: 1 },
          oceanPremiumMinutes: { type: "integer", minimum: 1 },
          oceanFamilyMinutes: { type: "integer", minimum: 1 },
          createdAt: { type: "string", format: "date-time" },
          confirmedAt: { type: "string", format: "date-time" },
        },
      },
      AssignmentDurationPolicyEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["durationPolicy"],
        properties: {
          durationPolicy: {
            anyOf: [
              { $ref: "#/components/schemas/AssignmentDurationPolicy" },
              {
                type: "null",
              },
            ],
          },
        },
      },
      PublishRecleanTemplateRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomTypeCode",
          "expectedVersion",
          "instructions",
          "durationMinutes",
        ],
        properties: {
          roomTypeCode: {
            $ref: "#/components/schemas/CleaningTemplateRoomTypeCode",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            maximum: 2147483647,
            description: "조회한 게시 버전. 최초 게시 시 0.",
          },
          instructions: {
            type: "string",
            minLength: 1,
            maxLength: 2000,
            pattern: "\\S",
            description:
              "메이드에게 전달할 재청소 지시문. 앞뒤 공백을 정리합니다.",
          },
          durationMinutes: { type: "integer", minimum: 1, maximum: 10080 },
        },
      },
      PublishedRecleanTemplate: publishedRecleanSchema(true),
      NewlyPublishedRecleanTemplate: publishedRecleanSchema(false),
      RecleanTemplateCatalog: {
        type: "object",
        additionalProperties: false,
        required: ["cleaningKind", "roomTypes"],
        properties: {
          cleaningKind: { const: "reclean" },
          roomTypes: {
            type: "array",
            maxItems: 4,
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "roomTypeCode",
                "roomTypeName",
                "cleaningKind",
                "configured",
                "expectedVersion",
                "currentPublished",
              ],
              properties: {
                roomTypeCode: {
                  $ref: "#/components/schemas/CleaningTemplateRoomTypeCode",
                },
                roomTypeName: { type: "string", minLength: 1 },
                cleaningKind: { const: "reclean" },
                configured: { type: "boolean" },
                expectedVersion: {
                  type: "integer",
                  minimum: 0,
                  maximum: 2147483647,
                },
                currentPublished: {
                  anyOf: [{
                    $ref: "#/components/schemas/PublishedRecleanTemplate",
                  }, { type: "null" }],
                },
              },
            },
          },
        },
      },
      CatalogRoomTypeCode: {
        type: "string",
        pattern: "^[A-Za-z][A-Za-z0-9_]{0,63}$",
      },
      CleaningTemplateRoomTypeCode: {
        type: "string",
        enum: ["standard", "premium", "oceanPremium", "oceanFamily"],
      },
      CleaningTemplateSlot: {
        type: "object",
        additionalProperties: false,
        required: ["slotKey", "displayOrder", "required", "label"],
        properties: {
          slotKey: {
            type: "string",
            pattern: "^[a-z][a-z0-9-]{0,79}$",
            maxLength: 80,
          },
          displayOrder: { type: "integer", minimum: 0, maximum: 99 },
          required: { type: "boolean" },
          label: { type: "string", minLength: 1, maxLength: 80 },
          maxPhotos: {
            type: "integer",
            minimum: 1,
            maximum: 20,
            description:
              "일반 청소 사진은 필수 1~20장, 별도 폭탄방·특이사항 증빙은 각 최대 10장입니다. 과거 슬롯은 기존 제한을 유지합니다.",
          },
          description: { type: "string", minLength: 1, maxLength: 200 },
          section: { type: "string", minLength: 1, maxLength: 80 },
          instanceKey: {
            type: "string",
            pattern: "^[a-z][a-z0-9-]{0,79}$",
            maxLength: 80,
          },
        },
      },
      CheckoutCleaningTemplateV8Slot: {
        allOf: [{ $ref: "#/components/schemas/CleaningTemplateSlot" }, {
          type: "object",
          required: ["maxPhotos"],
        }],
      },
      CheckoutCleaningTemplateV9Slot: {
        oneOf: [
          ["cleaning-proof", 0, true, "청소 사진", 20],
          ["bomb-proof", 1, false, "폭탄방 증빙", 10],
          ["issue-proof", 2, false, "특이사항 증빙", 10],
        ].map(([slotKey, displayOrder, required, label, maxPhotos]) => ({
          type: "object",
          additionalProperties: false,
          required: [
            "slotKey",
            "displayOrder",
            "required",
            "label",
            "maxPhotos",
          ],
          properties: {
            slotKey: { const: slotKey },
            displayOrder: { const: displayOrder },
            required: { const: required },
            label: { const: label },
            maxPhotos: { const: maxPhotos },
          },
        })),
        description:
          "v9 역할별 정규 슬롯 객체. stable slotKey와 displayOrder(0/1/2), required, label, maxPhotos의 결합을 유지하며 label 변경이나 선택 메타데이터 추가를 지원하지 않습니다.",
      },
      CheckoutCleaningTemplateV9Slots: {
        type: "array",
        minItems: 3,
        maxItems: 3,
        items: { $ref: "#/components/schemas/CheckoutCleaningTemplateV9Slot" },
        allOf: ["cleaning-proof", "bomb-proof", "issue-proof"].map((
          slotKey,
        ) => ({
          contains: {
            type: "object",
            required: ["slotKey"],
            properties: { slotKey: { const: slotKey } },
          },
          minContains: 1,
          maxContains: 1,
        })),
        description:
          "새 v9 일반 사진 계약. 역할별 정규 객체를 정확히 하나씩 보내며 배열 위치만 다른 6개 순서를 모두 허용합니다. 서버는 displayOrder로 정렬하며 역할/order 값, label, 필수 여부, 수량과 추가 필드 금지 계약은 바꾸지 않습니다. 중복/누락 역할은 contains의 정확히 한 번 조건으로 거부합니다.",
      },
      CatalogCheckoutCriteriaSlot: {
        oneOf: [
          ["cleaning-proof", 0, true, "청소 사진", 20],
          ["bomb-proof", 1, false, "폭탄방 증빙", 10],
          ["issue-proof", 2, false, "특이사항 증빙", 10],
        ].map(([slotKey, displayOrder, required, label, maxPhotos]) => ({
          type: "object",
          additionalProperties: false,
          required: [
            "slotKey",
            "displayOrder",
            "required",
            "label",
            "maxPhotos",
            ...(displayOrder === 0 ? ["description"] : []),
          ],
          properties: {
            slotKey: { const: slotKey },
            displayOrder: { const: displayOrder },
            required: { const: required },
            label: { const: label },
            maxPhotos: { const: maxPhotos },
            description: {
              type: "string",
              minLength: 1,
              maxLength: 200,
              pattern: "\\S",
            },
          },
        })),
        description:
          "신규 타입의 v9 고정 사진 역할. 일반 청소 사진의 description에는 관리자가 작성한 해당 타입의 청소 기준이 필요합니다.",
      },
      CatalogCheckoutCriteriaSlots: {
        type: "array",
        minItems: 3,
        maxItems: 3,
        items: { $ref: "#/components/schemas/CatalogCheckoutCriteriaSlot" },
        allOf: ["cleaning-proof", "bomb-proof", "issue-proof"].map((
          slotKey,
        ) => ({
          contains: {
            type: "object",
            required: ["slotKey"],
            properties: { slotKey: { const: slotKey } },
          },
          minContains: 1,
          maxContains: 1,
        })),
        description:
          "같은 세 역할의 개수·순서값·표시는 유지되며, 역할별 작성한 설명을 보존합니다.",
      },
      CheckoutCleaningTemplateV8Slots: {
        type: "array",
        minItems: 9,
        maxItems: 14,
        uniqueItems: true,
        items: { $ref: "#/components/schemas/CheckoutCleaningTemplateV8Slot" },
        description:
          "기존 v8 A-contract 호환 형식. 현재 RPC는 새 게시와 완료 receipt 재생 모두 허용합니다. 서버가 타입별 개수, slotKey/displayOrder 유일성, 필수 tv-on·entry-storage, entry-number 금지, 마지막 선택 extra-proof(10), 나머지 필수 슬롯(1)을 재검증합니다. 새 UI의 기본 형식은 v9입니다.",
      },
      CheckoutCleaningTemplateLegacyReplaySlots: {
        type: "array",
        minItems: 10,
        maxItems: 15,
        uniqueItems: true,
        items: {
          allOf: [
            { $ref: "#/components/schemas/CleaningTemplateSlot" },
            { not: { required: ["maxPhotos"] } },
          ],
        },
        description:
          "maxPhotos 없는 pre-A v7+ 요청의 완료 receipt 재생 전용. 원 actor·Idempotency-Key·정규 요청 hash가 일치해야 합니다. JSON Schema 통과는 새 게시 허용이 아니며 receipt가 없으면 DB가 INVALID_CLEANING_TEMPLATE_SLOTS로 거부합니다. 과거 version은 7보다 클 수 있습니다.",
      },
      PublishCleaningTemplateRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomTypeCode",
          "cleaningKind",
          "expectedVersion",
          "slots",
        ],
        properties: {
          roomTypeCode: {
            $ref: "#/components/schemas/CatalogRoomTypeCode",
          },
          cleaningKind: { const: "checkout" },
          expectedVersion: { type: "integer", minimum: 0, maximum: 2147483647 },
          durationMinutes: {
            anyOf: [
              { type: "integer", minimum: 1, maximum: 10080 },
              { type: "null" },
            ],
            description:
              "선택적인 과거 호환 메타데이터입니다. 미입력/null이어도 예약을 차단하지 않으며 실제 청소시간은 attempt.startedAt부터 fieldCompletedAt까지 계산합니다. 배정 Preview는 이 값을 사용하지 않습니다.",
          },
          slots: {
            oneOf: [
              { $ref: "#/components/schemas/CheckoutCleaningTemplateV9Slots" },
              { $ref: "#/components/schemas/CatalogCheckoutCriteriaSlots" },
              { $ref: "#/components/schemas/CheckoutCleaningTemplateV8Slots" },
              {
                $ref:
                  "#/components/schemas/CheckoutCleaningTemplateLegacyReplaySlots",
              },
            ],
            description:
              "v9 신규 게시, v8 호환 게시, pre-A 완료 receipt 재생을 구별합니다. expectedVersion=0은 미설정 타입의 최초 게시이며, 기존 타입은 조회한 current version을 사용합니다. stale version과 key/hash 충돌은 409입니다.",
          },
        },
        allOf: [
          {
            if: {
              properties: {
                roomTypeCode: {
                  enum: ["standard", "premium", "oceanPremium", "oceanFamily"],
                },
              },
            },
            // biome-ignore lint/suspicious/noThenProperty: JSON Schema conditional keyword.
            then: {
              properties: {
                slots: {
                  not: {
                    $ref: "#/components/schemas/CatalogCheckoutCriteriaSlots",
                  },
                },
              },
            },
            else: {
              properties: {
                slots: {
                  $ref: "#/components/schemas/CatalogCheckoutCriteriaSlots",
                },
              },
            },
          },
          ...Object.entries({
            standard: 9,
            premium: 10,
            oceanPremium: 12,
            oceanFamily: 14,
          }).map(([roomTypeCode, count]) => ({
            if: { properties: { roomTypeCode: { const: roomTypeCode } } },
            // biome-ignore lint/suspicious/noThenProperty: JSON Schema conditional keyword, not a JavaScript thenable.
            then: {
              properties: {
                slots: {
                  anyOf: [
                    { minItems: 3, maxItems: 3 },
                    {
                      minItems: count,
                      maxItems: count,
                      items: { required: ["maxPhotos"] },
                    },
                    {
                      minItems: count + 1,
                      maxItems: count + 1,
                      items: { not: { required: ["maxPhotos"] } },
                    },
                  ],
                },
              },
            },
          })),
        ],
      },
      PublishedCleaningTemplate: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "version",
          "status",
          "durationMinutes",
          "slots",
          "publishedAt",
          "createdAt",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          version: { type: "integer", minimum: 7, maximum: 2147483647 },
          status: { const: "published" },
          durationMinutes: {
            anyOf: [
              { type: "integer", minimum: 1, maximum: 10080 },
              { type: "null" },
            ],
            description:
              "미설정 가능. 실제 청소시간이나 배정 Preview 정책의 정본이 아닙니다.",
          },
          slots: {
            type: "array",
            minItems: 3,
            maxItems: 15,
            items: { $ref: "#/components/schemas/CleaningTemplateSlot" },
            description:
              "새 v9 일반 사진·폭탄방·특이사항은 3개 collection입니다. 과거 v7/v8 snapshot도 읽을 수 있습니다.",
          },
          publishedAt: { type: "string", format: "date-time" },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      CleaningTemplateRoomTypeState: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomTypeCode",
          "roomTypeName",
          "cleaningKind",
          "configured",
          "expectedVersion",
          "currentPublished",
        ],
        properties: {
          roomTypeCode: {
            $ref: "#/components/schemas/CatalogRoomTypeCode",
          },
          roomTypeName: { type: "string" },
          cleaningKind: { const: "checkout" },
          configured: { type: "boolean" },
          expectedVersion: { type: "integer", minimum: 0 },
          currentPublished: {
            anyOf: [
              { $ref: "#/components/schemas/PublishedCleaningTemplate" },
              { type: "null" },
            ],
          },
        },
      },
      CleaningTemplateCatalog: {
        type: "object",
        additionalProperties: false,
        required: ["cleaningKind", "roomTypes"],
        properties: {
          cleaningKind: { const: "checkout" },
          roomTypes: {
            type: "array",
            minItems: 4,
            items: {
              $ref: "#/components/schemas/CleaningTemplateRoomTypeState",
            },
          },
        },
      },
      CleaningTemplateCatalogEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["templates"],
        properties: {
          templates: { $ref: "#/components/schemas/CleaningTemplateCatalog" },
        },
      },
      PublishedCleaningTemplateEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["template"],
        properties: {
          template: { $ref: "#/components/schemas/PublishedCleaningTemplate" },
        },
      },
      AssignmentRoomTypeSnapshot: {
        type: "object",
        additionalProperties: false,
        required: ["code", "name", "elevatorZone"],
        properties: {
          code: { type: ["string", "null"] },
          name: { type: ["string", "null"] },
          elevatorZone: { type: ["string", "null"] },
        },
        description:
          "target 생성 snapshot의 whitelist입니다. legacy 누락 key는 null, 현재 객실 타입/구역 대체는 금지합니다.",
      },
      AssignmentPreviewRow: {
        type: "object",
        additionalProperties: false,
        required: assignmentTargetReadRequired([
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "roomTypeCode",
          "elevatorZone",
          "maidProfileId",
          "maidDisplayName",
          "proposedSequenceNumber",
          "serviceDate",
          "expectedAssignmentVersion",
          "expectedAvailabilityVersion",
          "feeSnapshot",
          "durationMinutes",
          "availableFrom",
          "dueAt",
          "targetAssignmentVersion",
        ]),
        properties: {
          ...assignmentTargetReadProperties,
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          roomTypeCode: {
            type: "string",
            pattern: "^[A-Za-z][A-Za-z0-9_]{0,63}$",
          },
          elevatorZone: { type: "string" },
          maidProfileId: { type: "string", format: "uuid" },
          maidDisplayName: { type: "string" },
          proposedSequenceNumber: {
            type: "integer",
            minimum: 1,
            description:
              "고정 행에서는 기존 sequence, 신규 행은 고정 순서 이후 연속 번호",
          },
          serviceDate: { type: "string", format: "date" },
          expectedAssignmentVersion: { type: "integer", minimum: 1 },
          targetAssignmentVersion: {
            type: "integer",
            minimum: 1,
            description:
              "expectedAssignmentVersion과 같은 target CAS입니다. assignment row revision과 혼동하지 않습니다.",
          },
          expectedAvailabilityVersion: {
            type: ["integer", "null"],
            minimum: 1,
          },
          feeSnapshot: { type: "integer", minimum: 0 },
          durationMinutes: {
            type: "null",
            description:
              "과거 client 호환 필드이며 preview에서는 항상 null입니다. 예상 시간은 배정 판단에 사용하지 않습니다.",
          },
          availableFrom: { type: "string", format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      AssignmentPreviewBlockedTarget: {
        type: "object",
        additionalProperties: false,
        required: assignmentTargetReadRequired([
          "cleaningTargetId",
          "reason",
          "roomId",
          "roomNumber",
          "serviceDate",
          "targetAssignmentVersion",
          "expectedAssignmentVersion",
          "durationMinutes",
          "availableFrom",
          "dueAt",
        ]),
        properties: {
          ...assignmentTargetReadProperties,
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
          expectedAssignmentVersion: { type: "integer", minimum: 1 },
          durationMinutes: { type: "null" },
          availableFrom: { type: "string", format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
          reason: {
            type: "string",
            description:
              "서버의 target source/schedule 검증 reason code. 인원 제외와 별개",
          },
        },
      },
      AssignmentPreviewRemainingTarget: {
        type: "object",
        additionalProperties: false,
        required: assignmentTargetReadRequired([
          "cleaningTargetId",
          "reason",
          "reasonCodes",
          "roomId",
          "roomNumber",
          "serviceDate",
          "targetAssignmentVersion",
          "expectedAssignmentVersion",
          "durationMinutes",
          "availableFrom",
          "dueAt",
        ]),
        properties: {
          ...assignmentTargetReadProperties,
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
          expectedAssignmentVersion: { type: "integer", minimum: 1 },
          durationMinutes: { type: "null" },
          availableFrom: { type: "string", format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
          reason: {
            type: "string",
            enum: ["NO_ELIGIBLE_MAID", "RECLEAN_MAID_UNAVAILABLE"],
          },
          reasonCodes: {
            type: "array",
            minItems: 1,
            maxItems: 1,
            items: {
              type: "string",
              enum: [
                "NO_ACTIVE_MAID",
                "AVAILABILITY_NOT_SUBMITTED",
                "NO_AVAILABLE_MAID",
                "FIXED_ASSIGNMENT_CONFLICT",
                "RECLEAN_MAID_UNAVAILABLE",
                "RECLEAN_MAID_FIXED_ASSIGNMENT_CONFLICT",
                "NO_FEASIBLE_ASSIGNMENT",
              ],
            },
          },
        },
      },
      AssignmentPreviewDiagnostics: {
        type: "object",
        additionalProperties: false,
        description:
          "동일 RPC snapshot의 누적 필터 인원. eligible은 reclean 소유권 적용 전이며 target별 배정 보장이 아님",
        required: [
          "evaluatedAt",
          "activeMaidCount",
          "submittedAvailabilityMaidCount",
          "availableMaidCount",
          "fixedExcludedMaidCount",
          "eligibleMaidCount",
          "fixedExclusions",
        ],
        properties: {
          evaluatedAt: { type: "string", format: "date-time" },
          activeMaidCount: { type: "integer", minimum: 0, maximum: 1000 },
          submittedAvailabilityMaidCount: {
            type: "integer",
            minimum: 0,
            maximum: 1000,
          },
          availableMaidCount: { type: "integer", minimum: 0, maximum: 20 },
          fixedExcludedMaidCount: { type: "integer", minimum: 0, maximum: 20 },
          eligibleMaidCount: { type: "integer", minimum: 0, maximum: 20 },
          fixedExclusions: {
            type: "array",
            maxItems: 242,
            description:
              "가능일 후보의 기존 고정 업무 충돌. target별 복수 사유이며 인원 합계로 더하지 않음. 미래 scheduled 생략과 별개",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["maidProfileId", "cleaningTargetId", "reasonCodes"],
              properties: {
                maidProfileId: { type: "string", format: "uuid" },
                cleaningTargetId: { type: "string", format: "uuid" },
                reasonCodes: {
                  type: "array",
                  minItems: 1,
                  maxItems: 7,
                  uniqueItems: true,
                  items: {
                    type: "string",
                    enum: [
                      "FIXED_SEQUENCE_CONFLICT",
                      "FIXED_SERVICE_DATE_MISMATCH",
                      "FIXED_ASSIGNMENT_VERSION_MISMATCH",
                      "FIXED_SCHEDULE_MISMATCH",
                      "FIXED_SOURCE_BLOCKED",
                      "FIXED_ATTEMPT_OWNER_MISMATCH",
                      "FIXED_ATTEMPT_WORKFLOW_UNRESOLVED",
                    ],
                  },
                },
              },
            },
          },
        },
      },
      AssignmentPreviewResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "serviceDate",
          "previewSeed",
          "durationPolicy",
          "durationPolicyStatus",
          "durationPolicyRequired",
          "decisionReady",
          "inputFingerprint",
          "diagnostics",
          "fixedAssignments",
          "proposedAssignments",
          "remainingUnassignedTargets",
          "blockedTargets",
          "maidSummaries",
          "objectiveScore",
        ],
        properties: {
          serviceDate: { type: "string", format: "date" },
          previewSeed: { type: "string" },
          durationPolicy: {
            type: "null",
          },
          durationPolicyStatus: { const: "retired" },
          durationPolicyRequired: { const: false },
          decisionReady: { const: true },
          inputFingerprint: {
            type: "string",
            pattern: "^[a-f0-9]{64}$",
            description:
              "정렬된 현재 업무 snapshot SHA-256. 폐기된 duration policy와 previewSeed는 제외하며 최종 DB CAS를 대체하지 않음",
          },
          fixedAssignments: {
            type: "array",
            maxItems: 242,
            items: { $ref: "#/components/schemas/AssignmentPreviewRow" },
          },
          proposedAssignments: {
            type: "array",
            maxItems: 121,
            items: { $ref: "#/components/schemas/AssignmentPreviewRow" },
          },
          remainingUnassignedTargets: {
            type: "array",
            maxItems: 121,
            items: {
              $ref: "#/components/schemas/AssignmentPreviewRemainingTarget",
            },
          },
          diagnostics: {
            $ref: "#/components/schemas/AssignmentPreviewDiagnostics",
          },
          blockedTargets: {
            type: "array",
            maxItems: 242,
            items: {
              $ref: "#/components/schemas/AssignmentPreviewBlockedTarget",
            },
          },
          maidSummaries: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "maidProfileId",
                "totalFee",
                "fixedCount",
                "proposedCount",
              ],
              properties: {
                maidProfileId: { type: "string", format: "uuid" },
                totalFee: { type: "integer", minimum: 0 },
                fixedCount: { type: "integer", minimum: 0 },
                proposedCount: { type: "integer", minimum: 0 },
              },
            },
          },
          objectiveScore: {
            type: "object",
            additionalProperties: false,
            required: [
              "completedTargetCount",
              "feeSpread",
              "feeDeviation",
              "routeScore",
            ],
            properties: {
              completedTargetCount: { type: "integer", minimum: 0 },
              feeSpread: { type: "integer", minimum: 0 },
              feeDeviation: {
                type: "string",
                pattern: "^[0-9]+$",
                description:
                  "정수 편차 Σ(n*fee - Σfee)^2. 고정 workload 포함, float 오차 없이 decimal string 반환",
              },
              routeScore: {
                type: "object",
                additionalProperties: false,
                required: ["zoneChanges", "roomDistance"],
                properties: {
                  zoneChanges: { type: "integer", minimum: 0 },
                  floorDistance: {
                    type: "integer",
                    minimum: 0,
                    description:
                      "연속 객실의 층수 차이 합. 요금·엘리베이터 점수 동률 시 호수 거리보다 먼저 비교한다. 객실 번호의 마지막 두 자리 앞을 층으로 계산하며 100 미만 번호는 층 비교에서 제외한다.",
                  },
                  roomDistance: { type: "integer", minimum: 0 },
                },
              },
            },
          },
        },
      },
      AppRole: {
        type: "string",
        enum: ["developer", "admin", "maid"],
        description:
          "developer는 계정 관리 전용, admin은 업무 관리자, maid는 본인 현장 업무 역할입니다.",
      },
      ManagedRole: {
        type: "string",
        enum: ["admin", "maid"],
        description:
          "일반 계정 API에서 생성·변경할 수 있는 역할입니다. developer는 허용되지 않습니다.",
      },
      AccountStatus: {
        type: "string",
        enum: [
          "active",
          "deactivation_pending",
          "upload_only",
          "inactive",
          "departed",
        ],
        description:
          "프론트가 직접 설정할 수 있는 값은 active, inactive, departed입니다. deactivation_pending과 upload_only는 서버가 제한 capability를 나타낼 때만 반환합니다.",
      },
      ErrorCode: {
        type: "string",
        description:
          "프론트 분기용 안정적 코드입니다. 사용자 표시 문구는 message가 아니라 이 코드 기준으로 관리합니다.",
        enum: [
          ...new Set([
            "VALIDATION_ERROR",
            "CLEANING_HISTORY_MAID_SCOPE_REQUIRED",
            "CLEANING_HISTORY_ACCESS_REQUIRED",
            "ACTIVE_SESSION_REQUIRED",
            "INVALID_CLEANING_HISTORY_QUERY",
            "CLEANING_HISTORY_QUERY_FAILED",
            "CLEANING_REVISION_ACCESS_REQUIRED",
            "CLEANING_REVISION_CLOSED",
            "INVALID_CLEANING_REVISION",
            "INVALID_CLEANING_PAY_QUERY",
            "CLEANING_PAY_SOURCE_NOT_FOUND",
            "CLEANING_PAY_STALE",
            "CLEANING_PAY_UNCHANGED",
            "CLEANING_BONUS_UNAVAILABLE",
            "SUBMISSION_VERSION_CONFLICT",
            "PHOTO_MEDIA_UNAVAILABLE",
            "PHOTO_EVIDENCE_INCOMPLETE",
            "BOMB_REPORT_SEALED",
            "SUBMISSION_INVALID_TRANSITION",
            "INVALID_ROOM_ISSUE_REPORT",
            "INVALID_ROOM_IMPORT",
            "DEVELOPER_ROOM_CATALOG_FAILED",
            "ROOM_ISSUE_EVIDENCE_INVALID",
            "ROOM_ISSUE_REPORT_ACCESS_REQUIRED",
            "INVALID_PHONE",
            "REQUEST_TOO_LARGE",
            "PHOTO_BODY_TIMEOUT",
            "MISSING_ACCESS_TOKEN",
            "INVALID_ACCESS_TOKEN",
            "PROFILE_NOT_FOUND",
            "ACCOUNT_INACTIVE",
            "ACCOUNT_EXECUTION_LIFECYCLE_REQUIRED",
            "ATTEMPT_ACCESS_REQUIRED",
            "ATTEMPT_NOT_FOUND",
            "ATTEMPT_VERSION_CONFLICT",
            "ASSIGNMENT_NOT_NOTIFIED",
            "ATTEMPT_INVALID_TRANSITION",
            "MAID_ALREADY_IN_PROGRESS",
            "ATTEMPT_COMMAND_FAILED",
            "ATTEMPT_SUMMARY_QUERY_FAILED",
            "PERFORMER_CORRECTION_FAILED",
            "PERFORMER_CORRECTION_INVALID",
            "PERFORMER_CORRECTION_NOT_FOUND",
            "PERFORMER_CORRECTION_CONFLICT",
            "PERFORMER_CORRECTION_STALE",
            "CAPABILITY_ACCESS_REQUIRED",
            "LIMITED_DISCOVERY_LIMIT_EXCEEDED",
            "LIMITED_SESSION_LIMIT_EXCEEDED",
            "PHOTO_RETENTION_DELETE_PREPARED",
            "ACCOUNT_VERSION_CONFLICT",
            "CLEANING_WINDOW_NOT_EXPIRED",
            "ASSIGNMENT_SCHEDULE_INVALID",
            "ROLLOVER_NOT_ALLOWED",
            "INVALID_ATTEMPT_COMMAND",
            "ATTEMPT_ACTIVATION_NOT_ALLOWED",
            "CLEANING_SERVICE_DATE_NOT_DUE",
            "CLEANING_SERVICE_DATE_EXPIRED",
            "CLEANING_WINDOW_NOT_OPEN",
            "CLEANING_WINDOW_EXPIRED",
            "CHECKOUT_NOT_MATERIALIZED",
            "RECLEAN_MAID_IMMUTABLE",
            "RECLEAN_ORIGINAL_MAID_UNAVAILABLE",
            "RECLEAN_WINDOW_NOT_AVAILABLE",
            "INSPECTION_RECLEAN_RECOVERY_REQUIRED",
            "INSPECTION_RECLEAN_RECOVERY_INPUT_INVALID",
            "INSPECTION_RECLEAN_RECOVERY_NOT_ALLOWED",
            "INSPECTION_RECLEAN_RECOVERY_FAILED",
            "PREVIOUS_ROOM_WORKFLOW_ACTIVE",
            "SESSION_REVOKED",
            "AUTH_CONTEXT_UNAVAILABLE",
            "INVALID_CREDENTIALS",
            "ACCOUNT_LOCKED",
            "LOGIN_RATE_LIMITED",
            "LOGIN_CLIENT_ID_UNAVAILABLE",
            "LOGIN_RATE_LIMIT_UNAVAILABLE",
            "ACTIVITY_LOG_UNAVAILABLE",
            "AUTH_LOOKUP_FAILED",
            "LOGIN_STATE_UPDATE_FAILED",
            "INVALID_CURRENT_PASSWORD",
            "AUTH_PASSWORD_CHANGE_FAILED",
            "PASSWORD_STATE_INCONSISTENT",
            "PASSWORD_STATE_UPDATE_FAILED",
            "PASSWORD_CHANGE_RECEIPT_FAILED",
            "PASSWORD_CHANGE_IN_PROGRESS",
            "PASSWORD_CHANGE_SESSION_MISMATCH",
            "PASSWORD_VERIFICATION_RATE_LIMITED",
            "PASSWORD_VERIFICATION_RATE_LIMIT_UNAVAILABLE",
            "PASSWORD_VERIFICATION_SESSION_REVOKE_FAILED",
            "PASSWORD_RESET_STATE_UPDATE_FAILED",
            "PASSWORD_CHANGE_REQUIRED",
            "ACCOUNT_MANAGER_REQUIRED",
            "ADMIN_REQUIRED",
            "ASSIGNMENT_ACCESS_REQUIRED",
            "ASSIGNMENT_INSTRUCTION_INVALID",
            "ASSIGNMENT_NO_SHOW_INVALID",
            "ASSIGNMENT_NO_SHOW_CONFLICT",
            "ASSIGNMENT_NO_SHOW_FAILED",
            "DEVELOPER_REQUIRED",
            "DEVELOPER_PROJECTION_FAILED",
            "DATABASE_UNREACHABLE",
            "MIGRATION_DRIFT",
            "RLS_CONFIGURATION_INVALID",
            "SCHEDULER_NOT_CONFIGURED",
            "SCHEDULER_ACTOR_INVALID",
            "SCHEDULER_DEGRADED",
            "SCHEDULER_HEARTBEAT_FAILED",
            "DIAGNOSTIC_TIMEOUT",
            "DIAGNOSTICS_RATE_LIMITED",
            "ACCOUNT_NOT_FOUND",
            "DEVELOPER_ACCOUNT_PROTECTED",
            "LAST_ACTIVE_ADMIN_REQUIRED",
            "ACCOUNT_MUST_BE_INACTIVE",
            "DEPARTED_ACCOUNT_IMMUTABLE",
            "IDEMPOTENCY_KEY_REUSED",
            "RESERVED_IDEMPOTENCY_KEY",
            "DEACTIVATION_MUST_BE_FINISHED",
            "PHONE_ALREADY_REGISTERED",
            "LOGIN_ID_CONFLICT",
            "PHONE_REQUIRED_FOR_RESET",
            "AUTH_USER_CREATE_FAILED",
            "AUTH_USER_UPDATE_FAILED",
            "AUTH_PASSWORD_RESET_FAILED",
            "ACCOUNT_AUTH_STATE_INCONSISTENT",
            "ACCOUNT_COMMAND_FAILED",
            "FORBIDDEN",
            "MAID_REQUIRED",
            "AVAILABILITY_ACCESS_REQUIRED",
            "ACTIVE_MAID_REQUIRED",
            "CLEANING_TARGET_NOT_FOUND",
            "ASSIGNMENT_VERSION_CONFLICT",
            "ASSIGNMENT_TARGET_STATE_INVALID",
            "ASSIGNMENT_SEQUENCE_CONFLICT",
            "ASSIGNMENT_NOT_FOUND",
            "ASSIGNMENT_IMPACT_CHANGED",
            "ASSIGNMENT_DRAFT_STALE_SCHEDULE",
            "ASSIGNMENT_AVAILABILITY_REQUIRED",
            "ASSIGNMENT_AVAILABILITY_STALE",
            "ASSIGNMENT_MAID_UNAVAILABLE",
            "ASSIGNMENT_WINDOW_EXPIRED",
            "ASSIGNMENT_COMMIT_NOT_ALLOWED",
            "ASSIGNMENT_COMMAND_FAILED",
            "ASSIGNMENT_PREVIEW_DATE_NOT_ALLOWED",
            "ASSIGNMENT_DURATION_POLICY_RETIRED",
            "ASSIGNMENT_PREVIEW_LIMIT_EXCEEDED",
            "ASSIGNMENT_PREVIEW_FAILED",
            "INVALID_ASSIGNMENT_DURATION_POLICY",
            "ASSIGNMENT_DURATION_POLICY_VERSION_CONFLICT",
            "ACTIVE_ADMIN_REQUIRED",
            "AVAILABILITY_APPROVAL_REQUIRED",
            "AVAILABILITY_WEEK_OUT_OF_RANGE",
            "PAST_AVAILABILITY_DATE_NOT_ALLOWED",
            "CHANGE_REQUEST_BEFORE_DEADLINE",
            "STALE_VERSION",
            "PENDING_CHANGE_REQUEST_EXISTS",
            "INVALID_TRANSITION",
            "AVAILABILITY_NOT_FOUND",
            "CHANGE_REQUEST_NOT_FOUND",
            "WEEK_START_MUST_BE_MONDAY",
            "AVAILABILITY_DATES_MUST_BE_UNIQUE",
            "AVAILABILITY_DATE_OUTSIDE_WEEK",
            "AVAILABILITY_COMMAND_FAILED",
            "INVALID_GUEST_NAME",
            "INVALID_GUEST_COUNT",
            "INVALID_RESERVATION_SCHEDULE",
            "STANDARD_RESERVATION_REQUIRES_END",
            "DAY_USE_RESERVATION_REQUIRES_END",
            "DAY_USE_DATE_MISMATCH",
            "RESERVATION_TYPE_IMMUTABLE",
            "RESERVATION_END_IMMUTABLE",
            "BOOKABILITY_RANGE_TOO_LARGE",
            "INVALID_ROOM_TYPE_FILTER",
            "EXCLUDE_RESERVATION_NOT_FOUND",
            "EXCLUDE_RESERVATION_NOT_ELIGIBLE",
            "INVALID_RESERVATION_RANGE",
            "RESERVATION_RANGE_TOO_LARGE",
            "INVALID_RESERVATION_CURSOR",
            "RESERVATION_CURSOR_NOT_CONFIGURED",
            "INVALID_MOVE_EFFECTIVE_AT",
            "RESERVATION_OVERLAP",
            "TARGET_ROOM_OVERLAP",
            "TARGET_ROOM_BLOCKED",
            "TARGET_ROOM_NOT_READY",
            "PIN_LEASE_ACTIVE",
            "OPEN_ENDED_STAY_REQUIRES_END",
            "ROOM_ALLOCATION_BLOCKED",
            "RESERVATION_NOT_FOUND",
            "CLEANING_REQUEST_NOT_FOUND",
            "CLEANING_TEMPLATE_NOT_CONFIGURED",
            "INVALID_CLEANING_TEMPLATE",
            "INVALID_CLEANING_TEMPLATE_SLOTS",
            "CLEANING_TEMPLATE_VERSION_CONFLICT",
            "ACTIVE_ACCOUNT_REQUIRED",
            "UNSUPPORTED_MEDIA_TYPE",
            "IDEMPOTENCY_CONFLICT",
            "IDEMPOTENCY_KEY_CONFLICT",
            "CLEANING_TEMPLATE_VERSION_EXHAUSTED",
            "CLEANING_TEMPLATE_COMMAND_FAILED",
            "INVALID_MANUAL_CLEANING_REQUEST",
            "ACTIVE_STAY_RESERVATION_REQUIRED",
            "STAYOVER_ACCESS_WINDOW_INVALID",
            "VACANT_ROOM_REQUIRED",
            "RESERVATION_ROOM_MISMATCH",
            "NOT_MANUAL_CLEANING_REQUEST",
            "REPLAN_REQUIRED",
            "CHECKED_OUT_RESERVATION_IMMUTABLE",
            "RESERVATION_EXTENSION_ACCESS_CONFLICT",
            "RESERVATION_EXTENSION_REPLAN_REQUIRED",
            "CHECKOUT_INCIDENT_OPEN",
            "OCCUPIED_RESERVATION_SCHEDULE_LOCKED",
            "MANUAL_CHECKOUT_REQUIRED",
            "SCHEDULE_LOCKED",
            "CONFLICT",
            "RESERVATION_COMMAND_FAILED",
            "RESERVATION_PII_KEY_INVALID",
            "RESERVATION_PII_KEYRING_INVALID",
            "RESERVATION_PII_DECRYPT_FAILED",
            "COMPLAINT_ACCESS_REQUIRED",
            "COMPLAINT_MAID_MISMATCH",
            "COMPLAINT_NOT_FOUND",
            "INVALID_COMPLAINT_CATEGORY",
            "INVALID_COMPLAINT_SOURCE_QUERY",
            "INVALID_COMPLAINT_FINDING",
            "INVALID_COMPLAINT_PENALTY",
            "INVALID_REWORK_DECISION",
            "INVALID_COMPLAINT_RESPONSE",
            "COMPLAINT_APPEAL_REASON_REQUIRED",
            "COMPLAINT_APPEAL_REASON_FORBIDDEN",
            "COMPLAINT_PERIOD_INVALID",
            "COMPLAINT_PAGE_LIMIT_INVALID",
            "INVALID_COMPLAINT_CURSOR",
            "INVALID_COMPLAINT_REWORK",
            "COMPLAINT_COMPENSATION_AMOUNT_INVALID",
            "COMPLAINT_SOURCE_NOT_APPROVED",
            "COMPLAINT_SOURCE_NOT_INSPECTED",
            "COMPLAINT_RESPONSE_REQUIRED",
            "INVALID_COMPLAINT_ADMINISTRATIVE_CLOSE_REASON",
            "COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE",
            "COMPLAINT_APPEAL_UNRESOLVED",
            "COMPLAINT_RESPONSE_ALREADY_RECORDED",
            "COMPLAINT_DECISION_REQUIRED",
            "COMPLAINT_REWORK_MAID_UNAVAILABLE",
            "COMPLAINT_REWORK_WINDOW_UNAVAILABLE",
            "COMPLAINT_REWORK_NOT_CONFIRMED",
            "COMPLAINT_REWORK_ALREADY_MATERIALIZED",
            "COMPLAINT_REWORK_DECISION_STALE",
            "COMPLAINT_REWORK_PRESTART_FROZEN",
            "RECLEAN_TEMPLATE_NOT_CONFIGURED",
            "COMPLAINT_INVALID_TRANSITION",
            "COMPLAINT_COMMAND_FAILED",
            "INVALID_INSPECTION_CURSOR",
            "INSPECTION_CURSOR_NOT_CONFIGURED",
            "INSPECTION_PAGE_LIMIT_INVALID",
            "INSPECTION_RESPONSE_TOO_LARGE",
            "INVALID_WORK_HISTORY_QUERY",
            "INVALID_WORK_HISTORY_CURSOR",
            "WORK_HISTORY_ACCESS_REQUIRED",
            "WORK_HISTORY_MAID_SCOPE_REQUIRED",
            "WORK_HISTORY_MAID_NOT_FOUND",
            "WORK_HISTORY_QUERY_FAILED",
            "INVALID_ROOM_OPERATION_QUERY",
            "INVALID_ROOM_OPERATION_CURSOR",
            "ROOM_OPERATION_CURSOR_NOT_CONFIGURED",
            "ROOM_OPERATION_PAGE_LIMIT_INVALID",
            "ROOM_OPERATION_RESPONSE_TOO_LARGE",
            "NOTIFICATION_ACCESS_REQUIRED",
            "NOTIFICATION_NOT_FOUND",
            "INVALID_NOTIFICATION_CURSOR",
            "NOTIFICATION_CURSOR_NOT_CONFIGURED",
            "NOTIFICATION_RESPONSE_TOO_LARGE",
            "NOTIFICATION_QUERY_FAILED",
            "PAYROLL_ACCESS_REQUIRED",
            "PAYROLL_MAID_NOT_FOUND",
            "PAYROLL_WEEK_MUST_START_MONDAY",
            "PAYROLL_PAGE_LIMIT_INVALID",
            "PAYROLL_PAGE_KIND_INVALID",
            "PAYROLL_CURSOR_INVALID",
            "PAYROLL_CURSOR_NOT_CONFIGURED",
            "PAYROLL_RESPONSE_TOO_LARGE",
            "INVALID_EXPECTED_VERSION",
            "PAYROLL_WEEK_NOT_CLOSED",
            "PAYROLL_CYCLE_NOT_OPEN",
            "NO_PAYROLL_AMOUNT",
            "PAYROLL_NONPOSITIVE_REQUIRES_CARRY",
            "PAYROLL_POSITIVE_REQUIRES_START",
            "PAYROLL_CYCLE_ECONOMICALLY_FROZEN",
            "PAYROLL_SOURCE_PAYMENT_UNCERTAIN",
            "PAYROLL_SOURCE_ALREADY_REVERSED",
            "PAYROLL_ROOT_ENTITLEMENT_NEGATIVE",
            "STALE_ADJUSTMENT_VERSION",
            "PAYROLL_LATE_EARNING_ALREADY_CARRIED",
            "PAYROLL_EARNING_NOT_LATE",
            "PAYROLL_LATE_CARRY_TARGET_FROZEN",
            "PAYROLL_EARLIER_CARRY_PENDING",
            "PAYROLL_PRIOR_LATE_EARNING_PENDING",
            "PAYROLL_SOURCE_NOT_FOUND",
            "PAYROLL_ADJUSTMENT_INVALID",
            "PAYROLL_ADDITION_INVALID",
            "PAYROLL_AMOUNT_LIMIT_EXCEEDED",
            "PAYROLL_PAYMENT_ATTEMPT_NOT_FOUND",
            "PAYROLL_PAYMENT_ATTEMPT_TERMINAL",
            "PAYROLL_PAYMENT_TRANSITION_INVALID",
            "PAYROLL_PAYMENT_REFERENCE_ALREADY_USED",
            "PAYROLL_PAYMENT_REFERENCE_INVALID",
            "PAYROLL_PAYMENT_METHOD_INVALID",
            "PAYROLL_PAYMENT_REASON_INVALID",
            "PAYROLL_PAYMENT_REOPEN_REASON_INVALID",
            "PAYROLL_PAYMENT_RESULT_AMOUNT_MISMATCH",
            "PAYROLL_COMMAND_FAILED",
            "ROOM_NOT_FOUND",
            "ROOM_FIXED_MEMO_FORBIDDEN",
            "ROOM_FIXED_MEMO_INVALID",
            "ROOM_FIXED_MEMO_RESPONSE_INVALID",
            "ROOM_TYPE_NOT_FOUND",
            "ROOM_TYPE_CAPACITY_INVALID",
            "ROOM_TYPE_CAPACITY_ACTIVE_RESERVATION_CONFLICT",
            "ROOM_TYPE_CAPACITY_PREVIEW_STALE",
            "ROOM_TYPE_VERSION_CONFLICT",
            "ROOM_NUMBER_ALREADY_EXISTS",
            "ROOM_TYPE_INACTIVE",
            "ROOM_INACTIVE",
            "ROOM_ALREADY_INACTIVE",
            "ROOM_DEACTIVATION_BLOCKED",
            "ROOM_DEACTIVATION_PREVIEW_STALE",
            "ROOM_VERSION_CONFLICT",
            "GUEST_COUNT_EXCEEDS_ROOM_TYPE_CAPACITY",
            "ROOM_OPERATION_NOT_FOUND",
            "INVALID_ROOM_PIN",
            "INVALID_PIN_TRANSFER_REQUEST",
            "ROOM_PIN_TRANSFER_NOT_CONFIGURED",
            "ROOM_PIN_TRANSFER_STALE",
            "ROOM_PIN_TRANSFER_BUSY",
            "ROOM_PIN_IMPORT_SOURCE_UNAVAILABLE",
            "ROOM_PIN_TRANSFER_FAILED",

            "INVALID_PIN_BOOTSTRAP_LIMIT",
            "INVALID_PIN_BOOTSTRAP",
            "ROOM_PIN_BOOTSTRAP_CONFIG_INVALID",
            "ROOM_PIN_BOOTSTRAP_FAILED",
            "ROOM_PIN_KEY_UNAVAILABLE",
            "ROOM_PIN_CRYPTO_CONFIG_INVALID",
            "ROOM_PIN_DECRYPT_FAILED",
            "ROOM_PIN_COMMAND_FAILED",
            "STALE_PIN_VERSION",
            "ROOM_NUMBER_CHANGED",
            "ROOM_PIN_REISSUE_REQUIRED",
            "ROOM_PIN_MISMATCH_UNRESOLVED",
            "SHEET_PIN_CONFIRMATION_NOT_ALLOWED",
            "SHEET_PIN_CONFIRMATION_RATE_LIMITED",
            "SHEET_PIN_NOT_MATCHED",
            "ROOM_PIN_RECOVERY_NOT_CONFIGURED",
            "ROOM_PIN_RECOVERY_FAILED",
            "WEB_PUSH_TEST_RATE_LIMITED",
            "WEB_PUSH_TEST_RESULT_EXPIRED",
            "WEB_PUSH_SUBSCRIPTION_NOT_FOUND",
            "WEB_PUSH_ACCESS_REQUIRED",
            "WEB_PUSH_STALE_VERSION",
            "WEB_PUSH_REGISTRATION_EXPIRED",
            "INVALID_PIN_CHANGE_REASON",
            "PIN_CHANGE_IN_PROGRESS_REQUIRED",
            "PIN_CHANGE_IN_PROGRESS",
            "PIN_CHANGE_LEASE_EXPIRED",
            "PIN_CHANGE_LEASE_NOT_RESOLVABLE",
            "PIN_REVEAL_AUTHORIZATION_CHANGED",
            "GENERATED_PIN_REVEAL_NOT_ALLOWED",
            "GENERATED_PIN_CONFIRMATION_NOT_ALLOWED",
            "ROOM_PIN_UNCONFIGURED",
            "ROOM_PIN_SHEET_OPERATOR_REQUIRED",
            "ROOM_PIN_SHEET_NOT_CONFIGURED",
            "ROOM_PIN_SHEET_OPERATION_FAILED",
            "ROOM_PIN_SHEET_RESPONSE_TOO_LARGE",
            "ROOM_PIN_SHEET_FULL_RESYNC_STALE",
            "ROOM_PIN_SHEET_WORKER_BUSY",
            "ROOM_PIN_SHEET_FULL_RESYNC_PENDING",
            "ROOM_PIN_SHEET_ROOM_MASTER_INVALID",
            "PIN_ACCESS_LEASE_REQUIRED",
            "PIN_ENTITLEMENT_REQUIRED",
            "PIN_ACCESS_REQUIRED",
            "SENSITIVE_TEXT_NOT_ALLOWED",
            "PIN_MATERIAL_NOT_ALLOWED",
            "ROOM_TYPE_CLEANING_FEE_INVALID",
            "ROOM_TYPE_CLEANING_FEE_RESPONSE_INVALID",
            "ROOM_COMMAND_FAILED",
            "ORIGIN_NOT_ALLOWED",
            "ROUTE_NOT_FOUND",
            "RUNTIME_NOT_CONFIGURED",
            "INTERNAL_SERVER_ERROR",
            ...postApprovalOpenApiErrorCodes,
            ...roomReadyCorrectionErrorCodes,
            "ROOM_INITIAL_READINESS_INVALID_INPUT",
            "ROOM_INITIAL_READINESS_NOT_ELIGIBLE",
            "ROOM_INITIAL_READINESS_RESPONSE_INVALID",
            "ROOM_FIELD_READINESS_INVALID_INPUT",
            "ROOM_FIELD_READINESS_NOT_ELIGIBLE",
            "ROOM_FIELD_READINESS_BLOCKED",
            "ROOM_FIELD_READINESS_RESPONSE_INVALID",
          ]),
        ],
      },
      RoomChangeConflict: {
        type: "object",
        additionalProperties: false,
        required: ["reloadResources", "latestVersions"],
        properties: {
          reloadResources: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            uniqueItems: true,
            items: {
              type: "string",
              enum: [
                "reservation",
                "sourceRoom",
                "targetRoom",
                "roomMovePreview",
              ],
            },
          },
          latestVersions: {
            type: "object",
            additionalProperties: false,
            required: [
              "reservationVersion",
              "sourceRoomVersion",
              "targetRoomVersion",
            ],
            properties: {
              reservationVersion: {
                anyOf: [
                  { type: "integer", minimum: 1 },
                  { type: "null" },
                ],
              },
              sourceRoomVersion: {
                anyOf: [
                  { type: "integer", minimum: 1 },
                  { type: "null" },
                ],
              },
              targetRoomVersion: {
                anyOf: [
                  { type: "integer", minimum: 1 },
                  { type: "null" },
                ],
              },
            },
          },
        },
      },
      RoomChangeConflictEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["error", "requestId"],
        properties: {
          error: {
            type: "object",
            additionalProperties: false,
            required: ["code", "message", "conflict"],
            properties: {
              code: { $ref: "#/components/schemas/ErrorCode" },
              message: { type: "string" },
              conflict: {
                $ref: "#/components/schemas/RoomChangeConflict",
              },
            },
          },
          requestId: { type: "string" },
        },
      },
      ErrorEnvelope: {
        type: "object",
        required: ["error", "requestId"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message"],
            properties: {
              code: {
                $ref: "#/components/schemas/ErrorCode",
              },
              message: {
                type: "string",
                description:
                  "현재 요청을 위한 한국어 안내입니다. 장기적인 프론트 분기는 error.code를 사용합니다.",
              },
            },
          },
          requestId: {
            type: "string",
            description:
              "운영 문의·로그 추적용 요청 ID입니다. 인증정보 대신 이 값을 전달합니다.",
          },
        },
      },
      Actor: {
        type: "object",
        required: [
          "authUserId",
          "profileId",
          "displayName",
          "role",
          "mustChangePassword",
        ],
        properties: {
          authUserId: {
            type: "string",
            format: "uuid",
            description:
              "Supabase Auth 사용자 ID입니다. 화면 엔티티 연결에는 profileId를 우선 사용합니다.",
          },
          profileId: {
            type: "string",
            format: "uuid",
            description: "앱 전 영역에서 사용하는 불변 사용자 ID",
          },
          displayName: {
            type: "string",
            description: "현재 화면 표시 이름",
          },
          role: { $ref: "#/components/schemas/AppRole" },
          mustChangePassword: {
            type: "boolean",
            description:
              "true이면 비밀번호 변경과 현재 사용자 확인 외 업무 화면을 차단합니다.",
          },
        },
      },
      LoginRequest: {
        type: "object",
        additionalProperties: false,
        required: ["loginId", "password"],
        properties: {
          loginId: {
            type: "string",
            minLength: 1,
            maxLength: 80,
            description:
              "사용자에게 발급된 이름형 로그인 ID. 서버가 NFKC·trim·소문자로 정규화합니다.",
          },
          password: {
            type: "string",
            format: "password",
            writeOnly: true,
            description:
              "최초/초기화 시 휴대전화 뒤 4자리 또는 허용된 개인 비밀번호",
          },
        },
      },
      LoginResponse: {
        type: "object",
        required: ["accessToken", "refreshToken", "expiresIn", "user"],
        properties: {
          accessToken: {
            type: "string",
            readOnly: true,
            description:
              "보호 API의 Bearer token. 로그·Issue·캡처에 남기지 않습니다.",
          },
          refreshToken: {
            type: "string",
            readOnly: true,
            description:
              "Supabase Auth 표준 세션 갱신용 토큰. 서버 API 요청 본문에 보내지 않습니다.",
          },
          expiresIn: {
            type: "integer",
            minimum: 1,
            description: "access token 만료까지 남은 초",
          },
          user: { $ref: "#/components/schemas/Actor" },
        },
      },
      PasswordChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: ["currentPassword", "newPassword"],
        properties: {
          currentPassword: {
            type: "string",
            format: "password",
            writeOnly: true,
            description: "현재 4자리 임시 비밀번호 또는 현재 개인 비밀번호",
          },
          newPassword: {
            type: "string",
            format: "password",
            writeOnly: true,
            description:
              "숫자 6~72자리 또는 10~72자의 영문 대·소문자·숫자·특수문자 조합",
          },
        },
      },
      CreateAccountRequest: {
        type: "object",
        additionalProperties: false,
        required: ["displayName", "role", "phone"],
        properties: {
          displayName: {
            type: "string",
            minLength: 2,
            maxLength: 40,
            description:
              "화면 표시 이름. 동명이인은 서버가 안정적인 login ID suffix로 구분합니다.",
          },
          role: { $ref: "#/components/schemas/ManagedRole" },
          phone: {
            type: "string",
            writeOnly: true,
            minLength: 10,
            maxLength: 30,
            description:
              "010으로 시작하는 국내 휴대전화 번호. 하이픈은 허용하지만 요청 처리 중에만 사용하며 원문을 응답·로그·감사 원장에 저장하지 않습니다.",
          },
        },
      },
      RoleChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: ["role"],
        properties: { role: { $ref: "#/components/schemas/ManagedRole" } },
      },
      StatusChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: ["status", "reasonCode"],
        properties: {
          status: {
            type: "string",
            enum: ["active", "inactive", "departed"],
            description:
              "퇴사는 active에서 바로 전이할 수 없습니다. 먼저 inactive로 변경한 뒤 departed로 처리합니다.",
          },
          reasonCode: {
            type: "string",
            pattern: "^[A-Z0-9_]{2,80}$",
            description:
              "감사 이력에 남는 안정적인 영문 대문자 사유 코드. 자유입력 문구를 보내지 않습니다.",
          },
        },
      },
      Account: {
        type: "object",
        required: [
          "id",
          "displayName",
          "loginId",
          "role",
          "status",
          "phoneLastFour",
          "mustChangePassword",
          "failedLoginCount",
          "lockedUntil",
          "createdAt",
          "updatedAt",
        ],
        properties: {
          id: {
            type: "string",
            format: "uuid",
            description: "profile ID. 계정 변경 path의 profileId로 사용합니다.",
          },
          displayName: { type: "string", description: "현재 표시 이름" },
          loginId: {
            type: "string",
            description:
              "현재 로그인 ID. 별도 ID 변경 기능은 제공하지 않습니다.",
          },
          role: { $ref: "#/components/schemas/AppRole" },
          status: { $ref: "#/components/schemas/AccountStatus" },
          phoneLastFour: {
            type: ["string", "null"],
            pattern: "^[0-9]{4}$",
            description:
              "비밀번호 초기화 가능 여부 확인용 마지막 4자리. 전체 번호는 반환하지 않습니다.",
          },
          mustChangePassword: {
            type: "boolean",
            description: "다음 로그인에서 개인 비밀번호 변경이 필요한지 여부",
          },
          failedLoginCount: {
            type: "integer",
            minimum: 0,
            description: "현재 연속 로그인 실패 횟수",
          },
          lockedUntil: {
            type: ["string", "null"],
            format: "date-time",
            description: "로그인 잠금 종료 시각. 잠금이 없으면 null",
          },
          createdAt: {
            type: "string",
            format: "date-time",
            description: "계정 생성 시각",
          },
          updatedAt: {
            type: "string",
            format: "date-time",
            description: "현재 계정 projection 갱신 시각",
          },
        },
      },
      DeveloperAuditEventType: {
        type: "string",
        enum: [
          "account.bootstrap_developer_created",
          "account.bootstrap_admin_created",
          "account.created",
          "account.role_changed",
          "account.status_changed",
          "account.unlocked",
          "account.password_reset_requested",
          "account.password_changed",
          "availability.submitted",
          "availability.change_requested",
          "availability.change_decided",
          "assignment.draft_saved",
          "assignment.notified",
          "assignment.prestart_changed",
          "assignment.prestart_unassigned",
          "assignment.cancellation_requested",
          "assignment.cancellation_decided",
          "assignment.unavailability_cancelled",
          "assignment.attempt_activated",
          "assignment.rolled_over",
          "assignment.duration_policy_confirmed",
          "cleaning_template.published",
          "cleaning.attempt_started",
          "cleaning.field_completed",
          "cleaning.finish_current_allowed",
          "cleaning.upload_only_allowed",
          "cleaning.interrupted_handover",
          "cleaning.scheduled_expired",
          "cleaning.offline_event_resolved",
          "photo.upload_accepted",
          "photo.collection_item_deleted",
          "reservation.created",
          "reservation.changed",
          "reservation.room_moved",
          "reservation.cancelled",
          "reservation.manual_checkout",
          "reservation.scheduled_check_in",
          "reservation.scheduled_checkout",
          "reservation.guest_name_retention_purged",
          "checkout.presence_reported",
          "checkout.presence_decided",
          "cleaning.manual_request.created",
          "cleaning.manual_request.cancelled",
          "room.master_data_changed",
          "room.create_block",
          "room.release_block",
          "room.set_candle_count",
          "room.report_issue",
          "room.resolve_issue",
          "room.record_pin_sync",
          "room.occupancy_corrected",
          "room.display_status_overridden",
          "room.ready_corrected",
          "room.pin_change_prepared",
          "room.pin_change_confirmed",
          "room.pin_mismatch_resolved",
          "room.pin_generated",
          "room.generated_pin_confirmed",
          "room_pin_sheet.full_resync_requested",
          "room_pin_sheet.full_resync_succeeded",
          "submission.bomb_reported",
          "submission.created",
          "inspection.bomb_decided",
          "inspection.approved",
          "inspection.rejected",
          "complaint.rework_materialized",
          "compensation.earned",
          "payroll.adjustment_recorded",
          "payroll.adjustment_reversed",
          "payroll.offset_settled",
          "payroll.late_earning_carried",
          "payroll.payment_started",
          "payroll.payment_check_recorded",
          "payroll.payment_paid",
          "payroll.payment_reopened",
        ],
        description:
          "운영 콘솔에 노출할 수 있도록 서버에서 고정한 감사 이벤트 allowlist",
      },
      DeveloperRuntimeStatus: {
        type: "object",
        additionalProperties: false,
        required: [
          "adapter",
          "environment",
          "projectRef",
          "runtime",
          "source",
          "configuration",
          "checkedAt",
        ],
        properties: {
          adapter: { const: "supabase-edge" },
          environment: {
            type: "string",
            enum: ["production", "recovery", "local", "unknown"],
            description:
              "색상만으로 구분하지 말고 이 텍스트와 projectRef를 함께 표시합니다.",
          },
          projectRef: {
            type: "string",
            description:
              "현재 연결 대상 확인용 공개 project ref 또는 local/unknown",
          },
          runtime: {
            type: "object",
            additionalProperties: false,
            required: ["name", "version"],
            properties: {
              name: { const: "deno" },
              version: { type: "string" },
            },
          },
          source: {
            type: "object",
            additionalProperties: false,
            required: [
              "releaseVersion",
              "apiSchemaVersion",
              "apiVersion",
              "expectedMigration",
              "fastifyRollbackBaseline",
            ],
            properties: {
              releaseVersion: {
                type: "string",
                description: "Bundled backend source release (no v prefix).",
                example: "1.0.0",
              },
              apiSchemaVersion: {
                type: "string",
                description: "Bundled OpenAPI info.version, not the release.",
                example: "0.6.0",
              },
              apiVersion: {
                type: "string",
                deprecated: true,
                description: "Compatibility alias of apiSchemaVersion.",
              },
              expectedMigration: {
                type: "string",
                pattern: "^[a-z][a-z0-9_]{2,100}$",
                description:
                  "원격 적용 시각과 무관한 Git migration의 안정적인 name",
              },
              fastifyRollbackBaseline: {
                type: "string",
                enum: ["available", "retired"],
              },
            },
          },
          configuration: {
            type: "object",
            description:
              "소스 allowlist에 포함된 이름별 configured boolean. 값·길이·해시는 절대 포함하지 않습니다.",
            additionalProperties: false,
            required: [
              "ACCOUNT_PHONE_PEPPER",
              "RESERVATION_PII_KEY_BASE64",
              "RESERVATION_PII_KEY_VERSION",
              "RESERVATION_PII_KEYRING_JSON",
              "RESERVATION_GUEST_NAME_PEPPER",
              "RESERVATION_SCHEDULER_ACTOR_PROFILE_ID",
              "SCHEDULER_INVOKE_SECRET",
              "CORS_ORIGINS",
              "GOOGLE_DRIVE_CLIENT_ID",
              "GOOGLE_DRIVE_CLIENT_SECRET",
              "GOOGLE_DRIVE_REFRESH_TOKEN",
              "GOOGLE_DRIVE_ROOT_FOLDER_ID",
              "PHOTO_PURGE_INVOKE_SECRET",
              "POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64",
              "PAYROLL_CURSOR_HMAC_SECRET",
              "NOTIFICATION_CURSOR_HMAC_SECRET",
              "INSPECTION_CURSOR_HMAC_SECRET",
              "WEB_PUSH_SUBSCRIPTION_KEY_BASE64",
              "WEB_PUSH_SUBSCRIPTION_KEY_VERSION",
              "WEB_PUSH_SUBSCRIPTION_KEYRING_JSON",
              "WEB_PUSH_BINDING_DIGEST_SECRET",
              "VAPID_SUBJECT",
              "VAPID_CURRENT_KEY_VERSION",
              "VAPID_PUBLIC_KEY",
              "VAPID_PUBLIC_KEYRING_JSON",
              "VAPID_PRIVATE_KEY",
              "VAPID_KEYRING_JSON",
              "NOTIFICATION_DELIVERY_INVOKE_SECRET",
              "ROOM_PIN_KEY_BASE64",
              "ROOM_PIN_KEY_VERSION",
              "ROOM_PIN_KEYRING_JSON",
              "ROOM_PIN_SHEET_SYNC_INVOKE_SECRET",
              "GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL",
              "GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY",
              "GOOGLE_SHEETS_SPREADSHEET_ID",
              "GOOGLE_SHEETS_ROOM_PIN_TAB",
            ],
            properties: Object.fromEntries(
              [
                "ACCOUNT_PHONE_PEPPER",
                "RESERVATION_PII_KEY_BASE64",
                "RESERVATION_PII_KEY_VERSION",
                "RESERVATION_PII_KEYRING_JSON",
                "RESERVATION_GUEST_NAME_PEPPER",
                "RESERVATION_SCHEDULER_ACTOR_PROFILE_ID",
                "SCHEDULER_INVOKE_SECRET",
                "CORS_ORIGINS",
                "GOOGLE_DRIVE_CLIENT_ID",
                "GOOGLE_DRIVE_CLIENT_SECRET",
                "GOOGLE_DRIVE_REFRESH_TOKEN",
                "GOOGLE_DRIVE_ROOT_FOLDER_ID",
                "PHOTO_PURGE_INVOKE_SECRET",
                "POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64",
                "PAYROLL_CURSOR_HMAC_SECRET",
                "NOTIFICATION_CURSOR_HMAC_SECRET",
                "INSPECTION_CURSOR_HMAC_SECRET",
                "WEB_PUSH_SUBSCRIPTION_KEY_BASE64",
                "WEB_PUSH_SUBSCRIPTION_KEY_VERSION",
                "WEB_PUSH_SUBSCRIPTION_KEYRING_JSON",
                "WEB_PUSH_BINDING_DIGEST_SECRET",
                "VAPID_SUBJECT",
                "VAPID_CURRENT_KEY_VERSION",
                "VAPID_PUBLIC_KEY",
                "VAPID_PUBLIC_KEYRING_JSON",
                "VAPID_PRIVATE_KEY",
                "VAPID_KEYRING_JSON",
                "NOTIFICATION_DELIVERY_INVOKE_SECRET",
                "ROOM_PIN_KEY_BASE64",
                "ROOM_PIN_KEY_VERSION",
                "ROOM_PIN_KEYRING_JSON",
                "ROOM_PIN_SHEET_SYNC_INVOKE_SECRET",
                "GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL",
                "GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY",
                "GOOGLE_SHEETS_SPREADSHEET_ID",
                "GOOGLE_SHEETS_ROOM_PIN_TAB",
              ].map((name) => [
                name,
                {
                  type: "object",
                  additionalProperties: false,
                  required: ["configured"],
                  properties: { configured: { type: "boolean" } },
                },
              ]),
            ),
          },
          checkedAt: { type: "string", format: "date-time" },
        },
      },
      RoomPinSheetOperatorStatus: {
        type: "object",
        additionalProperties: false,
        required: [
          "pending",
          "failed",
          "operatorBlocked",
          "oldestPendingAt",
          "lastSuccessAt",
          "lastErrorCode",
          "version",
          "checkedAt",
        ],
        properties: {
          pending: { type: "integer", minimum: 0, maximum: 1000 },
          failed: { type: "integer", minimum: 0, maximum: 1000 },
          operatorBlocked: { type: "boolean" },
          oldestPendingAt: { type: ["string", "null"], format: "date-time" },
          lastSuccessAt: { type: ["string", "null"], format: "date-time" },
          lastErrorCode: {
            type: ["string", "null"],
            pattern: "^[A-Z0-9_]{2,80}$",
          },
          version: {
            type: "integer",
            minimum: 0,
            description: "full-resync command용 singleton fence CAS version",
          },
          checkedAt: { type: "string", format: "date-time" },
        },
      },
      RoomPinSheetFullResyncRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: {
          expectedVersion: { type: "integer", minimum: 0 },
          mode: {
            const: "full",
            description: "전체 시트 복구를 명시적으로 요청할 때만 사용합니다.",
          },
        },
      },
      RoomPinSheetFullResyncAccepted: {
        type: "object",
        additionalProperties: false,
        required: ["status", "roomCount", "version"],
        properties: {
          status: { const: "pending" },
          roomCount: { type: "integer", minimum: 0 },
          version: { type: "integer", minimum: 0 },
        },
      },
      RoomPinSheetSyncStatus: {
        type: "object",
        additionalProperties: false,
        required: [
          "status",
          "lastHeartbeat",
          "backlog",
          "worker",
          "activation",
          "checkedAt",
        ],
        properties: {
          status: {
            type: "string",
            enum: [
              "awaiting_first_run",
              "healthy",
              "degraded",
              "failed",
              "operator_blocked",
            ],
          },
          lastHeartbeat: {
            type: ["object", "null"],
            additionalProperties: false,
            required: [
              "status",
              "claimed",
              "projected",
              "alreadyCurrent",
              "superseded",
              "retrying",
              "blocked",
              "errorCode",
              "recordedAt",
            ],
            properties: {
              status: {
                type: "string",
                enum: ["succeeded", "degraded", "failed", "operator_blocked"],
              },
              claimed: { type: "integer", minimum: 0, maximum: 10 },
              projected: { type: "integer", minimum: 0, maximum: 10 },
              alreadyCurrent: { type: "integer", minimum: 0, maximum: 10 },
              superseded: { type: "integer", minimum: 0, maximum: 10 },
              retrying: { type: "integer", minimum: 0, maximum: 10 },
              blocked: { type: "integer", minimum: 0, maximum: 10 },
              errorCode: {
                type: ["string", "null"],
                pattern: "^[A-Z0-9_]{2,80}$",
              },
              recordedAt: { type: "string", format: "date-time" },
            },
          },
          backlog: {
            type: "object",
            additionalProperties: false,
            required: [
              "due",
              "retrying",
              "blocked",
              "expiredLeases",
              "oldestDueAt",
            ],
            properties: {
              due: { type: "integer", minimum: 0, maximum: 1000 },
              retrying: { type: "integer", minimum: 0, maximum: 1000 },
              blocked: { type: "integer", minimum: 0, maximum: 1000 },
              expiredLeases: { type: "integer", minimum: 0, maximum: 1000 },
              oldestDueAt: { type: ["string", "null"], format: "date-time" },
            },
          },
          worker: {
            type: "object",
            additionalProperties: false,
            required: ["operatorBlocked", "blockedReasonCode"],
            properties: {
              operatorBlocked: { type: "boolean" },
              blockedReasonCode: {
                type: ["string", "null"],
                pattern: "^[A-Z0-9_]{2,80}$",
              },
            },
          },
          activation: {
            type: "object",
            additionalProperties: false,
            required: ["functionSecretsConfigured", "targetApproved"],
            properties: {
              functionSecretsConfigured: { type: "boolean" },
              targetApproved: { type: "boolean" },
            },
          },
          checkedAt: { type: "string", format: "date-time" },
        },
      },
      DeveloperDatabaseStatus: {
        type: "object",
        additionalProperties: false,
        required: [
          "databaseReachable",
          "currentMigration",
          "currentMigrationVersion",
          "expectedMigration",
          "migrationDrift",
          "rlsMissingCount",
          "rlsValid",
          "criticalRpcs",
          "rowCounts",
          "photoPurge",
          "notificationDelivery",
          "roomPinSheetSync",
          "environment",
          "projectRef",
          "checkedAt",
        ],
        properties: {
          databaseReachable: { type: "boolean" },
          currentMigration: {
            type: ["string", "null"],
            pattern: "^[a-z][a-z0-9_]{2,100}$",
          },
          currentMigrationVersion: {
            type: ["string", "null"],
            pattern: "^[0-9]{14}$",
            description:
              "현재 환경이 부여한 원격 migration version. source identity로 사용하지 않습니다.",
          },
          expectedMigration: {
            type: "string",
            pattern: "^[a-z][a-z0-9_]{2,100}$",
          },
          migrationDrift: {
            type: "string",
            enum: ["ahead", "equal", "behind", "unknown"],
          },
          rlsMissingCount: { type: "integer", minimum: 0 },
          rlsValid: { type: "boolean" },
          criticalRpcs: {
            type: "object",
            additionalProperties: { type: "boolean" },
          },
          rowCounts: {
            type: "object",
            additionalProperties: false,
            required: ["profiles", "rooms", "auditEventsEstimate"],
            properties: {
              profiles: { type: "integer", minimum: 0 },
              rooms: { type: "integer", minimum: 0 },
              auditEventsEstimate: {
                type: "integer",
                minimum: 0,
                description:
                  "append-only 감사 원장의 catalog 추정치. dashboard를 위해 전체 count scan을 하지 않습니다.",
              },
            },
          },
          photoPurge: {
            type: "object",
            additionalProperties: false,
            required: ["status", "lastHeartbeat", "backlog", "checkedAt"],
            properties: {
              status: {
                type: "string",
                enum: ["awaiting_first_run", "healthy", "degraded", "failed"],
              },
              lastHeartbeat: {
                type: ["object", "null"],
                additionalProperties: false,
                properties: {
                  status: {
                    type: "string",
                    enum: ["succeeded", "degraded", "failed"],
                  },
                  claimed: { type: "integer", minimum: 0, maximum: 10 },
                  purged: { type: "integer", minimum: 0, maximum: 10 },
                  retrying: { type: "integer", minimum: 0, maximum: 10 },
                  blocked: { type: "integer", minimum: 0, maximum: 10 },
                  acceptedClaimed: { type: "integer", minimum: 0, maximum: 10 },
                  orphanClaimed: { type: "integer", minimum: 0, maximum: 10 },
                  folderClaimed: { type: "integer", minimum: 0, maximum: 10 },
                  errorCode: { type: ["string", "null"] },
                  recordedAt: { type: "string", format: "date-time" },
                },
              },
              backlog: {
                type: "object",
                additionalProperties: false,
                required: ["acceptedDue", "orphanDue", "folderDue", "blocked"],
                properties: Object.fromEntries(
                  ["acceptedDue", "orphanDue", "folderDue", "blocked"].map(
                    (name) => [
                      name,
                      { type: "integer", minimum: 0, maximum: 1000 },
                    ],
                  ),
                ),
              },
              checkedAt: { type: "string", format: "date-time" },
            },
          },
          notificationDelivery: {
            type: "object",
            additionalProperties: false,
            required: [
              "status",
              "lastHeartbeat",
              "backlog",
              "activation",
              "checkedAt",
            ],
            properties: {
              status: {
                type: "string",
                enum: ["awaiting_first_run", "healthy", "degraded", "failed"],
              },
              lastHeartbeat: {
                type: ["object", "null"],
                additionalProperties: false,
                properties: {
                  status: {
                    type: "string",
                    enum: ["succeeded", "degraded", "failed"],
                  },
                  claimed: { type: "integer", minimum: 0, maximum: 10 },
                  delivered: { type: "integer", minimum: 0, maximum: 10 },
                  retrying: { type: "integer", minimum: 0, maximum: 10 },
                  suppressed: { type: "integer", minimum: 0, maximum: 10 },
                  deadLetter: { type: "integer", minimum: 0, maximum: 10 },
                  blocked: { type: "integer", minimum: 0, maximum: 10 },
                  deferred: { type: "integer", minimum: 0, maximum: 10 },
                  errorCode: { type: ["string", "null"] },
                  recordedAt: { type: "string", format: "date-time" },
                },
              },
              backlog: {
                type: "object",
                additionalProperties: false,
                required: [
                  "due",
                  "retrying",
                  "deadLetter",
                  "jobOnlyDeadLetter",
                  "blocked",
                  "expiredLeases",
                  "oldestDueAt",
                ],
                properties: {
                  due: { type: "integer", minimum: 0, maximum: 1000 },
                  retrying: { type: "integer", minimum: 0, maximum: 1000 },
                  deadLetter: { type: "integer", minimum: 0, maximum: 1000 },
                  jobOnlyDeadLetter: {
                    type: "integer",
                    minimum: 0,
                    maximum: 1000,
                  },
                  blocked: { type: "integer", minimum: 0, maximum: 1000 },
                  expiredLeases: { type: "integer", minimum: 0, maximum: 1000 },
                  oldestDueAt: {
                    type: ["string", "null"],
                    format: "date-time",
                  },
                },
              },
              activation: {
                type: "object",
                additionalProperties: false,
                required: [
                  "cronConfigured",
                  "cronActive",
                  "functionSecretsConfigured",
                  "providerConfigurationValid",
                ],
                properties: {
                  cronConfigured: { type: "boolean" },
                  cronActive: { type: "boolean" },
                  functionSecretsConfigured: { type: "boolean" },
                  providerConfigurationValid: { type: "boolean" },
                },
              },
              checkedAt: { type: "string", format: "date-time" },
            },
          },
          roomPinSheetSync: {
            $ref: "#/components/schemas/RoomPinSheetSyncStatus",
          },
          environment: {
            type: "string",
            enum: ["production", "recovery", "local", "unknown"],
          },
          projectRef: { type: "string" },
          checkedAt: { type: "string", format: "date-time" },
        },
      },
      DeveloperSchedulerStatus: {
        type: "object",
        additionalProperties: false,
        required: [
          "status",
          "cronCatalogAvailable",
          "cronConfigured",
          "cronActive",
          "cadence",
          "schedulerActorConfigured",
          "schedulerActorValid",
          "invokeSecretConfigured",
          "lastCronRun",
          "lastHeartbeat",
          "checkedAt",
        ],
        properties: {
          status: {
            type: "string",
            enum: [
              "not_configured",
              "actor_invalid",
              "awaiting_first_run",
              "degraded",
              "healthy",
            ],
          },
          cronCatalogAvailable: { type: "boolean" },
          cronConfigured: { type: "boolean" },
          cronActive: { type: "boolean" },
          cadence: { type: ["string", "null"] },
          schedulerActorConfigured: { type: "boolean" },
          schedulerActorValid: { type: "boolean" },
          invokeSecretConfigured: { type: "boolean" },
          lastCronRun: {
            type: ["object", "null"],
            additionalProperties: false,
            properties: {
              status: { type: "string" },
              startedAt: { type: ["string", "null"], format: "date-time" },
              endedAt: { type: ["string", "null"], format: "date-time" },
            },
          },
          lastHeartbeat: {
            type: ["object", "null"],
            additionalProperties: false,
            properties: {
              invocationKey: { type: "string" },
              scheduledAt: { type: "string", format: "date-time" },
              status: { type: "string", enum: ["succeeded", "failed"] },
              transitionCount: { type: ["integer", "null"], minimum: 0 },
              errorCode: { type: ["string", "null"] },
              attemptCount: { type: "integer", minimum: 1 },
              completedAt: { type: "string", format: "date-time" },
            },
          },
          checkedAt: { type: "string", format: "date-time" },
        },
      },
      DeveloperAuditEvent: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "eventType",
          "entityType",
          "entityId",
          "actorProfileId",
          "actorDisplayName",
          "effectiveAt",
          "recordedAt",
          "reasonCode",
          "summary",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          eventType: { $ref: "#/components/schemas/DeveloperAuditEventType" },
          entityType: { type: "string" },
          entityId: { type: ["string", "null"], format: "uuid" },
          actorProfileId: { type: ["string", "null"], format: "uuid" },
          actorDisplayName: { type: ["string", "null"] },
          effectiveAt: { type: "string", format: "date-time" },
          recordedAt: { type: "string", format: "date-time" },
          reasonCode: { type: ["string", "null"] },
          summary: {
            type: "object",
            description:
              "이벤트 종류별로 서버가 승인한 표시 필드만 포함하며 raw before_state/after_state는 반환하지 않습니다.",
            additionalProperties: false,
            properties: {
              displayName: { type: "string" },
              loginId: { type: "string" },
              role: { $ref: "#/components/schemas/AppRole" },
              status: { type: "string" },
              mustChangePassword: { type: "boolean" },
              maidProfileId: { type: "string", format: "uuid" },
              cleaningTargetId: { type: "string", format: "uuid" },
              assignmentId: { type: "string", format: "uuid" },
              replacementTargetId: { type: "string", format: "uuid" },
              previousAssignmentId: { type: "string", format: "uuid" },
              previousMaidProfileId: { type: "string", format: "uuid" },
              requestId: { type: "string", format: "uuid" },
              decision: { type: "string", enum: ["approved", "rejected"] },
              checkoutDecision: {
                type: "string",
                enum: [
                  "EXTEND_CHECKOUT",
                  "CONFIRM_DEPARTED",
                  "FALSE_REPORT",
                ],
              },
              reasonCode: { type: "string" },
              weekStart: { type: "string", format: "date" },
              version: { type: "integer", minimum: 0 },
              sourceVersion: { type: "integer", minimum: 0 },
              approvedVersionId: { type: "string", format: "uuid" },
              roomId: { type: "string", format: "uuid" },
              leaseId: { type: "string", format: "uuid" },
              checkInAt: { type: "string", format: "date-time" },
              checkOutAt: { type: "string", format: "date-time" },
              purgedCount: { type: "integer", minimum: 0 },
              reservationId: { type: "string", format: "uuid" },
              cleaningKind: { type: "string" },
              serviceDate: { type: "string", format: "date" },
              sequenceNumber: { type: "integer", minimum: 1 },
              revision: { type: "integer", minimum: 1 },
              targetAssignmentVersion: { type: "integer", minimum: 1 },
              attemptId: { type: "string", format: "uuid" },
              incidentId: { type: "string", format: "uuid" },
              decisionId: { type: "string", format: "uuid" },
              nextAssignmentId: { type: "string", format: "uuid" },
              submissionId: { type: "string", format: "uuid" },
              bombReportId: { type: "string", format: "uuid" },
              earningId: { type: "string", format: "uuid" },
              recleanTargetId: { type: "string", format: "uuid" },
              evidenceCount: { type: "integer", minimum: 1, maximum: 20 },
              photoCount: { type: "integer", minimum: 1 },
              currentRevision: { type: "integer", minimum: 1 },
              attemptNumber: { type: "integer", minimum: 1 },
              assignmentRevision: { type: "integer", minimum: 1 },
              executionVersion: { type: "integer", minimum: 1 },
              startedAt: { type: "string", format: "date-time" },
              fieldCompletedAt: { type: "string", format: "date-time" },
              endedAt: { type: "string", format: "date-time" },
              capabilityKind: {
                type: "string",
                enum: ["finish_current", "upload_submit", "evidence_upload"],
              },
              expiresAt: { type: "string", format: "date-time" },
              profileStatus: {
                type: "string",
                enum: [
                  "active",
                  "deactivation_pending",
                  "upload_only",
                  "inactive",
                  "departed",
                ],
              },
              profileVersion: { type: "integer", minimum: 1 },
              nextAttemptId: { type: "string", format: "uuid" },
              targetSlotId: { type: "string", format: "uuid" },
              photoId: { type: "string", format: "uuid" },
              photoItemId: { type: "string", format: "uuid" },
              photoVersion: { type: "integer", minimum: 1 },
              collectionRevision: { type: "integer", minimum: 1 },
              itemRevision: { type: "integer", minimum: 1 },
              uploadedAt: { type: "string", format: "date-time" },
              purgeAfter: { type: "string", format: "date-time" },
              offlineQuarantineId: {
                type: "string",
                format: "uuid",
                description:
                  "서버 발급 격리 기록 ID. 원 client event UUID가 아닙니다.",
              },
              resolution: {
                type: "string",
                enum: ["record_only", "reject_effect", "correction_link"],
              },
              rolloverFromDate: { type: "string", format: "date" },
              rolloverToDate: { type: "string", format: "date" },
              carryoverCount: { type: "integer", minimum: 0 },
              policyVersion: { type: "integer", minimum: 1 },
              roomTypeCode: {
                $ref: "#/components/schemas/CleaningTemplateRoomTypeCode",
              },
              durationMinutes: { type: "integer", minimum: 1 },
              slotCount: { type: "integer", minimum: 1, maximum: 100 },
              standardMinutes: { type: "integer", minimum: 1 },
              premiumMinutes: { type: "integer", minimum: 1 },
              oceanPremiumMinutes: { type: "integer", minimum: 1 },
              oceanFamilyMinutes: { type: "integer", minimum: 1 },
              availableFrom: { type: "string", format: "date-time" },
              dueAt: { type: "string", format: "date-time" },
              roomTypeId: { type: "string" },
              elevatorZone: { type: "string" },
              dataStatus: { type: "string" },
              stateVersion: { type: "integer", minimum: 0 },
              blockId: { type: "string", format: "uuid" },
              active: { type: "boolean" },
              count: { type: "integer", minimum: 0 },
              issueId: { type: "string", format: "uuid" },
              category: { type: "string" },
              severity: { type: "string" },
              blocksGuestAssignment: { type: "boolean" },
              pinSyncEventId: { type: "string", format: "uuid" },
              syncStatus: { type: "string" },
              pinVersion: { type: "integer", minimum: 0 },
              roomCount: { type: "integer", minimum: 0 },
              reconciliation: { type: "boolean" },
              complaintId: { type: "string", format: "uuid" },
              sourceComplaintDecisionId: { type: "string", format: "uuid" },
              compensationDecisionId: { type: "string", format: "uuid" },
              reworkCleaningTargetId: { type: "string", format: "uuid" },
              inspectionDecisionId: { type: "string", format: "uuid" },
              sameMaid: { type: "boolean" },
              compensationAmount: { type: "integer", minimum: 0 },
              amount: { type: "integer", minimum: 0 },
              currency: { type: "string", enum: ["KRW"] },
              caseVersion: { type: "integer", minimum: 1 },
              paymentAttemptNumber: { type: "integer", minimum: 1 },
              paymentMethod: { type: "string", enum: ["bank_transfer"] },
              occupied: { type: "boolean" },
              cancelledCleaningCount: {
                type: "integer",
                minimum: 0,
                maximum: 100,
              },
              releasedOperationBlockCount: {
                type: "integer",
                minimum: 0,
                maximum: 100,
              },
              resolvedRoomIssueCount: {
                type: "integer",
                minimum: 0,
                maximum: 100,
              },
              candlesCleared: { type: "boolean" },
              displayStatusOverride: {
                oneOf: [
                  { $ref: "#/components/schemas/RoomPrimaryDisplayStatus" },
                  { type: "null" },
                ],
                description:
                  "표시 분류 override 값. null은 override 해제를 뜻하며 실제 점유·예약·readiness·bookability를 변경하지 않습니다.",
              },
              roomStateVersion: { type: "integer", minimum: 1 },
            },
          },
        },
      },
      DeveloperAuditPage: {
        type: "object",
        additionalProperties: false,
        required: ["events", "nextCursor"],
        properties: {
          events: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/DeveloperAuditEvent" },
          },
          nextCursor: {
            type: ["string", "null"],
            description: "다음 페이지 요청에 그대로 전달할 opaque cursor",
          },
        },
      },
      ActivityCategory: {
        type: "string",
        enum: ["auth", "authorization", "sensitive_access"],
      },
      ActivityEventType: {
        type: "string",
        enum: [
          "auth.login_succeeded",
          "auth.login_failed",
          "authorization.denied",
          "sensitive.read",
        ],
      },
      ActivityOutcome: {
        type: "string",
        enum: ["succeeded", "failed", "denied"],
      },
      DeveloperActivityEvent: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "category",
          "eventType",
          "outcome",
          "actorProfileId",
          "actorRole",
          "source",
          "resourceType",
          "resourceId",
          "reasonCode",
          "requestId",
          "occurredAt",
          "recordedAt",
          "summary",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          category: { $ref: "#/components/schemas/ActivityCategory" },
          eventType: { $ref: "#/components/schemas/ActivityEventType" },
          outcome: { $ref: "#/components/schemas/ActivityOutcome" },
          actorProfileId: { type: ["string", "null"], format: "uuid" },
          actorRole: {
            anyOf: [{ $ref: "#/components/schemas/AppRole" }, { type: "null" }],
          },
          source: {
            type: "string",
            description: "소스 코드에 고정된 capability category",
          },
          resourceType: { type: ["string", "null"] },
          resourceId: { type: ["string", "null"], format: "uuid" },
          reasonCode: { type: ["string", "null"] },
          requestId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "개별 이벤트에만 존재하는 Edge 생성 UUID v4입니다. caller X-Request-ID나 세션 ID가 아닙니다.",
          },
          occurredAt: { type: "string", format: "date-time" },
          recordedAt: { type: "string", format: "date-time" },
          summary: {
            type: "object",
            additionalProperties: false,
            description:
              "unknown login과 authorization denial aggregate에 count/lastOccurredAt/bucketMinutes를 반환합니다.",
            properties: {
              aggregateCount: { type: "integer", minimum: 1, maximum: 600 },
              lastOccurredAt: { type: "string", format: "date-time" },
              bucketMinutes: { const: 1 },
            },
          },
        },
      },
      DeveloperActivityPage: {
        type: "object",
        additionalProperties: false,
        required: ["events", "nextCursor"],
        properties: {
          events: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/DeveloperActivityEvent" },
          },
          nextCursor: { type: ["string", "null"] },
        },
      },
      DeveloperDiagnostics: {
        type: "object",
        additionalProperties: false,
        required: ["status", "checks", "checkedAt"],
        properties: {
          status: { type: "string", enum: ["passed", "degraded"] },
          checks: {
            type: "array",
            maxItems: 8,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "status"],
              properties: {
                id: { type: "string" },
                status: {
                  type: "string",
                  enum: ["passed", "failed", "timed_out"],
                },
                errorCode: { type: "string" },
                detail: { type: "object", additionalProperties: true },
              },
            },
          },
          checkedAt: { type: "string", format: "date-time" },
        },
      },
      DeveloperOverview: {
        type: "object",
        additionalProperties: false,
        required: [
          "generatedAt",
          "accounts",
          "rooms",
          "auditEventsLast24Hours",
          "runtime",
          "database",
          "scheduler",
        ],
        properties: {
          generatedAt: { type: "string", format: "date-time" },
          accounts: {
            type: "object",
            additionalProperties: false,
            required: ["total", "active", "byRole"],
            properties: {
              total: { type: "integer", minimum: 0 },
              active: { type: "integer", minimum: 0 },
              byRole: {
                type: "object",
                additionalProperties: false,
                required: ["developer", "admin", "maid"],
                properties: {
                  developer: { type: "integer", minimum: 0 },
                  admin: { type: "integer", minimum: 0 },
                  maid: { type: "integer", minimum: 0 },
                },
              },
            },
          },
          rooms: {
            type: "object",
            additionalProperties: false,
            required: ["total"],
            properties: { total: { type: "integer", minimum: 0 } },
          },
          auditEventsLast24Hours: { type: "integer", minimum: 0 },
          runtime: { $ref: "#/components/schemas/DeveloperRuntimeStatus" },
          database: { $ref: "#/components/schemas/DeveloperDatabaseStatus" },
          scheduler: { $ref: "#/components/schemas/DeveloperSchedulerStatus" },
        },
      },
      AssignmentPrestartChangeRequest: prestartRequestSchema("change"),
      AssignmentNoShowRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedCurrentAssignmentId",
          "expectedAssignmentVersion",
          "expectedAttemptId",
          "expectedExecutionVersion",
          "reasonCode",
          "confirmed",
        ],
        properties: {
          expectedCurrentAssignmentId: { type: "string", format: "uuid" },
          expectedAssignmentVersion: { type: "integer", minimum: 1 },
          expectedAttemptId: { type: ["string", "null"], format: "uuid" },
          expectedExecutionVersion: { type: ["integer", "null"], minimum: 1 },
          reasonCode: { type: "string", const: "GUEST_NO_SHOW" },
          confirmed: { type: "boolean", const: true },
        },
        oneOf: [
          {
            properties: {
              expectedAttemptId: { type: "null" },
              expectedExecutionVersion: { type: "null" },
            },
          },
          {
            properties: {
              expectedAttemptId: { type: "string" },
              expectedExecutionVersion: { type: "integer" },
            },
          },
        ],
      },
      AssignmentNoShowReceipt: {
        type: "object",
        additionalProperties: false,
        required: [
          "status",
          "cleaningTargetId",
          "assignmentId",
          "attemptId",
          "reasonCode",
        ],
        properties: {
          status: { type: "string", const: "cancelled" },
          cleaningTargetId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          attemptId: { type: ["string", "null"], format: "uuid" },
          reasonCode: { type: "string", const: "GUEST_NO_SHOW" },
        },
      },
      AssignmentForceRecallRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedCurrentAssignmentId",
          "expectedAssignmentVersion",
          "expectedAttemptId",
          "expectedExecutionVersion",
        ],
        properties: {
          expectedCurrentAssignmentId: { type: "string", format: "uuid" },
          expectedAssignmentVersion: { type: "integer", minimum: 1 },
          expectedAttemptId: { type: "string", format: "uuid" },
          expectedExecutionVersion: { type: "integer", minimum: 1 },
        },
      },
      AssignmentForceRecallResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "cleaningTargetId",
          "assignmentId",
          "attemptId",
          "reassignTargetId",
          "assignmentVersion",
          "status",
        ],
        properties: {
          cleaningTargetId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid" },
          reassignTargetId: { type: "string", format: "uuid" },
          assignmentVersion: { type: "integer", minimum: 1 },
          status: { type: "string", const: "unassigned" },
        },
      },
      AssignmentPrestartUnassignRequest: prestartRequestSchema("unassign"),
      InspectionRecleanRecoveryRequest: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["action", "expectedAssignmentVersion"],
            properties: {
              action: { const: "resume_original" },
              expectedAssignmentVersion: { type: "integer", minimum: 1 },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["action", "expectedAssignmentVersion", "reasonCode"],
            properties: {
              action: { const: "replace_unavailable" },
              expectedAssignmentVersion: { type: "integer", minimum: 1 },
              reasonCode: {
                type: "string",
                enum: ["MAID_DEPARTED", "MAID_INJURED", "MAID_UNAVAILABLE"],
              },
            },
          },
        ],
      },
      InspectionRecleanRecoveryResult: {
        type: "object",
        additionalProperties: false,
        required: ["recovery"],
        properties: {
          recovery: {
            type: "object",
            additionalProperties: false,
            required: [
              "action",
              "cleaningTargetId",
              "replacementTargetId",
              "targetAssignmentVersion",
              "availableFrom",
              "dueAt",
            ],
            properties: {
              action: {
                type: "string",
                enum: ["resume_original", "replace_unavailable"],
              },
              cleaningTargetId: { type: "string", format: "uuid" },
              replacementTargetId: { type: ["string", "null"], format: "uuid" },
              targetAssignmentVersion: { type: "integer", minimum: 1 },
              availableFrom: { type: "string", format: "date-time" },
              dueAt: { type: ["string", "null"], format: "date-time" },
            },
          },
        },
      },
      AssignmentUnavailabilityCancellationRequest: prestartRequestSchema(
        "unavailable",
      ),
      AssignmentUnavailabilityCancellation: {
        type: "object",
        additionalProperties: false,
        required: [
          "cancellationId",
          "cleaningTargetId",
          "assignmentId",
          "attemptId",
          "maidProfileId",
          "reasonCode",
          "replacementTargetId",
          "status",
          "targetAssignmentVersion",
          "effectiveAt",
          "recordedAt",
        ],
        properties: {
          cancellationId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          attemptId: { type: ["string", "null"], format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          reasonCode: {
            type: "string",
            enum: ["MAID_DEPARTED", "MAID_INJURED", "MAID_UNAVAILABLE"],
          },
          replacementTargetId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "inspection reclean 예외에서만 생성되는 정상 유상 대체 target",
          },
          status: { type: "string", const: "unassigned" },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
          effectiveAt: { type: "string", format: "date-time" },
          recordedAt: { type: "string", format: "date-time" },
        },
      },
      AssignmentCancellationRequest: prestartRequestSchema("request"),
      AssignmentCancellationDecisionRequest: prestartRequestSchema("decision"),
      AssignmentChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "requestId",
          "cleaningTargetId",
          "assignmentId",
          "maidProfileId",
          "requestType",
          "reasonCode",
          "reasonDetail",
          "status",
          "sourceAssignmentRevision",
          "sourceTargetAssignmentVersion",
          "requestedAt",
          "decision",
          "decisionReasonCode",
          "decidedAt",
        ],
        properties: {
          requestId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          requestType: { type: "string", const: "cancel_assignment" },
          reasonCode: { type: "string" },
          reasonDetail: { type: ["string", "null"], maxLength: 200 },
          status: {
            type: "string",
            enum: ["pending", "approved", "rejected", "superseded"],
          },
          sourceAssignmentRevision: { type: "integer", minimum: 1 },
          sourceTargetAssignmentVersion: { type: "integer", minimum: 1 },
          requestedAt: { type: "string", format: "date-time" },
          decision: {
            type: ["string", "null"],
            enum: ["approved", "rejected", null],
          },
          decisionReasonCode: { type: ["string", "null"] },
          decidedAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      AssignmentChangeRequestPage: {
        type: "object",
        additionalProperties: false,
        required: ["requests", "nextCursor"],
        properties: {
          requests: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/AssignmentChangeRequest" },
          },
          nextCursor: { type: ["string", "null"] },
        },
      },
      AttemptLifecycleRequest: {
        description:
          "action별 payload/reason은 고정 계약입니다. 예정 기한 경과만으로 업무를 종료하는 expire_scheduled는 허용하지 않습니다. raw body·자유문·session ID·capability token·TTL은 입력하지 않습니다.",
        oneOf: [
          lifecycleRequestVariant(
            "allow_finish",
            ["DEACTIVATION_FINISH_CURRENT"],
            { type: "object", additionalProperties: false, maxProperties: 0 },
          ),
          lifecycleRequestVariant(
            "allow_upload",
            ["DEACTIVATION_UPLOAD_ONLY"],
            { type: "object", additionalProperties: false, maxProperties: 0 },
          ),
          lifecycleRequestVariant(
            "interrupt_handover",
            ["ADMIN_HANDOVER", "DEACTIVATION_HANDOVER"],
            {
              type: "object",
              additionalProperties: false,
              required: [
                "maidProfileId",
                "sequenceNumber",
                "serviceDate",
                "availableFrom",
                "dueAt",
                "deactivateOld",
              ],
              properties: {
                maidProfileId: { type: "string", format: "uuid" },
                sequenceNumber: {
                  type: "integer",
                  minimum: 1,
                  maximum: Number.MAX_SAFE_INTEGER,
                },
                serviceDate: { type: "string", format: "date" },
                availableFrom: { type: "string", format: "date-time" },
                dueAt: { type: "string", format: "date-time" },
                deactivateOld: {
                  type: "boolean",
                  description:
                    "true는 DEACTIVATION_HANDOVER, false는 ADMIN_HANDOVER 사유만 허용",
                },
              },
            },
          ),
        ],
      },
      AttemptCapability: {
        type: "object",
        additionalProperties: false,
        description:
          "서버 DB 권한 metadata이며 bearer credential이 아닙니다. 반환된 ID만으로 접근할 수 없습니다. 사진/검증/submit action은 후속 구현을 위한 계약뿐입니다.",
        required: [
          "capabilityId",
          "attemptId",
          "assignmentId",
          "assignmentRevision",
          "kind",
          "allowedActions",
          "issuedAt",
          "expiresAt",
          "revokedAt",
        ],
        properties: {
          capabilityId: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          assignmentRevision: { type: "integer", minimum: 1 },
          kind: {
            type: "string",
            enum: ["finish_current", "upload_submit", "evidence_upload"],
          },
          allowedActions: {
            type: "array",
            minItems: 1,
            maxItems: 3,
            uniqueItems: true,
            items: {
              type: "string",
              enum: [
                "complete_field_work",
                "upload_evidence",
                "validate_evidence",
                "submit",
              ],
            },
          },
          issuedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
          revokedAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      LimitedAttemptDiscoveryItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "attemptId",
          "assignmentId",
          "assignmentRevision",
          "executionVersion",
          "status",
          "kind",
          "allowedActions",
          "issuedAt",
          "expiresAt",
        ],
        properties: {
          attemptId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          assignmentRevision: {
            type: "integer",
            minimum: 1,
            maximum: Number.MAX_SAFE_INTEGER,
          },
          executionVersion: {
            type: "integer",
            minimum: 1,
            maximum: Number.MAX_SAFE_INTEGER,
          },
          status: {
            type: "string",
            enum: [
              "in_progress",
              "field_completed",
              "upload_pending",
              "interrupted",
            ],
          },
          kind: {
            type: "string",
            enum: ["finish_current", "upload_submit", "evidence_upload"],
          },
          allowedActions: {
            type: "array",
            minItems: 1,
            maxItems: 3,
            uniqueItems: true,
            items: {
              type: "string",
              enum: [
                "complete_field_work",
                "upload_evidence",
                "validate_evidence",
                "submit",
              ],
            },
            description:
              "kind별 고정 순서: finish_current=[complete_field_work], upload_submit=[upload_evidence,validate_evidence,submit], evidence_upload=[upload_evidence,validate_evidence].",
          },
          issuedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
        },
      },
      LimitedAttemptDiscovery: {
        type: "object",
        additionalProperties: false,
        required: ["profileStatus", "evaluatedAt", "items"],
        properties: {
          profileStatus: {
            type: "string",
            enum: ["active", "deactivation_pending", "upload_only"],
          },
          evaluatedAt: { type: "string", format: "date-time" },
          items: {
            type: "array",
            maxItems: 1000,
            items: { $ref: "#/components/schemas/LimitedAttemptDiscoveryItem" },
          },
        },
      },
      LimitedAttempt: {
        type: "object",
        additionalProperties: false,
        required: ["attempt", "capability", "profileStatus"],
        description:
          "upload_submit 권한으로 submit이 가능한 상세 응답에만 submissionRevision이 있습니다. 처음 제출할 때 이 값을 expectedRevision에 그대로 전달합니다. 0은 현재 제출 포인터가 없음을 DB가 확인한 값입니다.",
        if: {
          properties: {
            capability: {
              type: "object",
              required: ["kind"],
              properties: { kind: { const: "upload_submit" } },
            },
          },
        },
        // biome-ignore lint/suspicious/noThenProperty: JSON Schema uses if/then/else to describe this conditional field.
        then: { required: ["submissionRevision"] },
        else: { not: { required: ["submissionRevision"] } },
        properties: {
          submissionRevision: {
            type: "integer",
            minimum: 0,
            maximum: Number.MAX_SAFE_INTEGER,
          },
          attempt: { $ref: "#/components/schemas/AttemptExecution" },
          capability: {
            anyOf: [
              { $ref: "#/components/schemas/AttemptCapability" },
              {
                type: "null",
              },
            ],
          },
          profileStatus: {
            type: "string",
            enum: ["active", "deactivation_pending", "upload_only"],
          },
        },
      },
      AttemptLifecycleImpact: {
        type: "object",
        additionalProperties: false,
        required: [
          "attempt",
          "capability",
          "profileStatus",
          "profileVersion",
          "targetAssignmentVersion",
        ],
        properties: {
          attempt: { $ref: "#/components/schemas/AttemptExecution" },
          capability: {
            anyOf: [
              { $ref: "#/components/schemas/AttemptCapability" },
              {
                type: "null",
              },
            ],
          },
          profileStatus: {
            type: "string",
            enum: [
              "active",
              "deactivation_pending",
              "upload_only",
              "inactive",
              "departed",
            ],
          },
          profileVersion: { type: "integer", minimum: 1 },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
        },
      },
      OfflineWorkLease: {
        type: "object",
        additionalProperties: false,
        required: [
          "leaseId",
          "version",
          "attemptId",
          "assignmentId",
          "assignmentRevision",
          "issuedAt",
          "expiresAt",
          "metadataExpiresAt",
          "allowedActions",
        ],
        properties: {
          leaseId: { type: "string", format: "uuid" },
          version: { type: "integer", const: 1 },
          attemptId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          assignmentRevision: { type: "integer", minimum: 1 },
          issuedAt: { type: "string", format: "date-time" },
          expiresAt: {
            type: "string",
            format: "date-time",
            description: "서버 발급 +2시간 hard TTL",
          },
          metadataExpiresAt: {
            type: "string",
            format: "date-time",
            description: "서버 발급 +90일 absolute retention/replay horizon",
          },
          allowedActions: {
            type: "array",
            minItems: 1,
            maxItems: 1,
            items: { type: "string", const: "complete_field_work" },
          },
        },
      },
      AttemptWithOfflineLease: {
        type: "object",
        additionalProperties: false,
        required: ["attempt", "lease", "serverTime"],
        properties: {
          attempt: { $ref: "#/components/schemas/AttemptExecution" },
          lease: { $ref: "#/components/schemas/OfflineWorkLease" },
          serverTime: {
            type: "string",
            format: "date-time",
            description:
              "현재 응답의 서버 clock anchor. 재시도에서 갱신되어도 lease TTL은 불변입니다.",
          },
        },
      },
      OfflineCompletionRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "leaseId",
          "eventId",
          "expectedExecutionVersion",
          "occurredAt",
          "serverOffsetMs",
        ],
        properties: {
          leaseId: { type: "string", format: "uuid" },
          eventId: {
            type: "string",
            format: "uuid",
            description:
              "단일 완료 이벤트의 client UUID. 비밀값을 넣거나 로그로 출력하지 않습니다.",
          },
          expectedExecutionVersion: {
            type: "integer",
            minimum: 1,
            maximum: Number.MAX_SAFE_INTEGER,
          },
          occurredAt: {
            type: "string",
            format: "date-time",
            description: "client 발생 시각. 그 자체로 신뢰하지 않습니다.",
          },
          serverOffsetMs: {
            type: "integer",
            minimum: -86400000,
            maximum: 86400000,
            description:
              "서버-클라이언트 clock 차이. ±300000ms 초과는 CLOCK_CONFLICT 격리이며 허용 skew 확대가 아닙니다.",
          },
        },
      },
      OfflineQuarantineReason: {
        type: "string",
        enum: [
          "LEASE_EXPIRED",
          "LEASE_REVOKED",
          "ASSIGNMENT_CHANGED",
          "CLOCK_CONFLICT",
          "KST_DATE_CONFLICT",
        ],
      },
      OfflineSyncResult: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: [
              "eventId",
              "outcome",
              "receivedAt",
              "metadataExpiresAt",
              "attempt",
            ],
            properties: {
              eventId: { type: "string", format: "uuid" },
              outcome: { type: "string", const: "applied" },
              receivedAt: { type: "string", format: "date-time" },
              metadataExpiresAt: { type: "string", format: "date-time" },
              attempt: { $ref: "#/components/schemas/AttemptExecution" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: [
              "eventId",
              "outcome",
              "receivedAt",
              "metadataExpiresAt",
              "reasonCode",
              "quarantineId",
            ],
            properties: {
              eventId: { type: "string", format: "uuid" },
              outcome: { type: "string", const: "quarantined" },
              receivedAt: { type: "string", format: "date-time" },
              metadataExpiresAt: { type: "string", format: "date-time" },
              reasonCode: {
                $ref: "#/components/schemas/OfflineQuarantineReason",
              },
              quarantineId: { type: "string", format: "uuid" },
            },
          },
        ],
      },
      OfflineResolution: {
        type: "string",
        enum: ["record_only", "reject_effect", "correction_link"],
      },
      OfflineQuarantine: {
        type: "object",
        additionalProperties: false,
        required: [
          "quarantineId",
          "attemptId",
          "assignmentId",
          "assignmentRevision",
          "actorProfileId",
          "reasonCode",
          "occurredAt",
          "receivedAt",
          "metadataExpiresAt",
          "resolution",
          "currentAttempt",
        ],
        properties: {
          quarantineId: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          assignmentRevision: { type: "integer", minimum: 1 },
          actorProfileId: { type: "string", format: "uuid" },
          reasonCode: { $ref: "#/components/schemas/OfflineQuarantineReason" },
          occurredAt: {
            type: "string",
            format: "date-time",
            description:
              "계산된 후보 normalizedOccurredAt. clock 검증 여부에 따라 정정이 거부될 수 있습니다.",
          },
          receivedAt: { type: "string", format: "date-time" },
          metadataExpiresAt: { type: "string", format: "date-time" },
          resolution: {
            anyOf: [
              { $ref: "#/components/schemas/OfflineResolution" },
              {
                type: "null",
              },
            ],
          },
          currentAttempt: {
            anyOf: [
              { $ref: "#/components/schemas/AttemptExecution" },
              {
                type: "null",
              },
            ],
          },
        },
      },
      OfflineQuarantinePage: {
        type: "object",
        additionalProperties: false,
        required: ["items", "nextCursor"],
        properties: {
          items: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/OfflineQuarantine" },
          },
          nextCursor: { type: ["string", "null"] },
        },
      },
      OfflineResolutionRequest: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["resolution", "expectedExecutionVersion", "reasonCode"],
            properties: {
              resolution: { type: "string", const: "record_only" },
              expectedExecutionVersion: { type: "null" },
              reasonCode: { type: "string", const: "OFFLINE_RECORD_ONLY" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["resolution", "expectedExecutionVersion", "reasonCode"],
            properties: {
              resolution: { type: "string", const: "reject_effect" },
              expectedExecutionVersion: { type: "null" },
              reasonCode: { type: "string", const: "OFFLINE_REJECT_EFFECT" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["resolution", "expectedExecutionVersion", "reasonCode"],
            properties: {
              resolution: { type: "string", const: "correction_link" },
              expectedExecutionVersion: {
                type: "integer",
                minimum: 1,
                maximum: Number.MAX_SAFE_INTEGER,
              },
              reasonCode: {
                type: "string",
                const: "OFFLINE_CORRECTION_APPROVED",
              },
            },
          },
        ],
      },
      OfflineResolutionResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "quarantineId",
          "resolution",
          "attempt",
          "effectiveAt",
          "recordedAt",
        ],
        properties: {
          quarantineId: { type: "string", format: "uuid" },
          resolution: { $ref: "#/components/schemas/OfflineResolution" },
          attempt: {
            anyOf: [
              { $ref: "#/components/schemas/AttemptExecution" },
              {
                type: "null",
              },
            ],
          },
          effectiveAt: {
            type: "string",
            format: "date-time",
            description:
              "관리자 결정 시각. 물리 완료는 attempt.fieldCompletedAt 확인",
          },
          recordedAt: { type: "string", format: "date-time" },
        },
      },
      AttemptLifecycleResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "attempt",
          "capability",
          "profileStatus",
          "profileVersion",
          "nextAttempt",
          "effectiveAt",
          "recordedAt",
        ],
        properties: {
          attempt: { $ref: "#/components/schemas/AttemptExecution" },
          capability: {
            anyOf: [
              { $ref: "#/components/schemas/AttemptCapability" },
              {
                type: "null",
              },
            ],
          },
          profileStatus: {
            type: "string",
            enum: [
              "active",
              "deactivation_pending",
              "upload_only",
              "inactive",
              "departed",
            ],
            description:
              "관리자의 미착수 만료 정리는 inactive/departed 상태를 그대로 보존하며 계정을 재활성화하거나 새 제한 권한을 발급하지 않습니다.",
          },
          nextAttempt: {
            anyOf: [
              { $ref: "#/components/schemas/AttemptExecution" },
              {
                type: "null",
              },
            ],
          },
          profileVersion: { type: "integer", minimum: 1 },
          effectiveAt: { type: "string", format: "date-time" },
          recordedAt: { type: "string", format: "date-time" },
        },
      },
      LimitedAttemptLifecycleResult: {
        description:
          "제한 완료 응답은 inactive/departed 계정에 반환하지 않습니다. 성공 receipt replay도 현재 유효한 세션과 DB capability 계약을 적용합니다.",
        allOf: [
          { $ref: "#/components/schemas/AttemptLifecycleResult" },
          {
            type: "object",
            properties: {
              profileStatus: {
                type: "string",
                enum: ["active", "deactivation_pending", "upload_only"],
              },
            },
          },
        ],
      },
      AttemptExecutionRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedExecutionVersion",
          "expectedAssignmentId",
          "expectedAssignmentRevision",
        ],
        properties: {
          expectedExecutionVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
          expectedAssignmentId: { type: "string", format: "uuid" },
          expectedAssignmentRevision: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
        },
        description:
          "직전 조회의 수행 version과 본인 배정 ID/revision만 보냅니다. 사용자 ID·시각·사진·PIN·lease·오프라인 payload는 서버가 받지 않습니다.",
      },
      "PerformerCorrectionPreviewInput": {
        "oneOf": [
          {
            "$ref":
              "#/components/schemas/AssignmentPerformerCorrectionPreviewInput",
          },
          {
            "$ref":
              "#/components/schemas/SubmissionPerformerCorrectionPreviewInput",
          },
        ],
      },
      AssignmentPerformerCorrectionPreviewInput: {
        type: "object",
        additionalProperties: false,
        required: ["assignmentId", "maidProfileId", "reason"],
        properties: {
          assignmentId: uuid,
          maidProfileId: uuid,
          reason: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
      SubmissionPerformerCorrectionPreviewInput: {
        type: "object",
        additionalProperties: false,
        required: ["submissionId", "maidProfileId", "reason"],
        properties: {
          submissionId: uuid,
          maidProfileId: uuid,
          reason: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
      "PerformerCorrectionConfirmInput": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "previewToken",
        ],
        "properties": {
          "previewToken": {
            "type": "string",
            "minLength": 1,
            "maxLength": 8192,
          },
        },
      },
      PerformerCorrectionPreview: performerResult({
        previewToken: { type: "string", minLength: 1, maxLength: 8192 },
        expiresAt: performerTime,
        canConfirm: { type: "boolean", const: true },
      }),
      PerformerCorrectionReceipt: performerResult({
        correctionId: performerUuid,
        operationalAssignmentId: performerNullableUuid,
      }),
      PerformerCorrectionHistoryItem: performerResult({
        correctionId: performerUuid,
        revision: { type: "integer", minimum: 1 },
        reason: { type: "string", minLength: 1, maxLength: 200 },
        recordedAt: performerTime,
        postedPreviousDelta: performerDelta,
        postedNewDelta: performerDelta,
        lastPostedWeekStart: { type: ["string", "null"], format: "date" },
      }),
      "PerformerCorrectionHistory": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "items",
          "hasMore",
          "nextBeforeRevision",
        ],
        "properties": {
          "items": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/PerformerCorrectionHistoryItem",
            },
          },
          "hasMore": {
            "type": "boolean",
          },
          "nextBeforeRevision": {
            "type": [
              "integer",
              "null",
            ],
            "minimum": 1,
          },
        },
      },
      CurrentAttemptBatchRequest: {
        type: "object",
        additionalProperties: false,
        required: ["assignmentIds"],
        properties: {
          assignmentIds: {
            type: "array",
            minItems: 1,
            maxItems: 1000,
            uniqueItems: true,
            items: uuid,
          },
        },
      },
      CurrentAttemptBatchResponse: {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
          items: {
            type: "array",
            maxItems: 1000,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["assignmentId", "assignmentRevision", "attempt"],
              properties: {
                assignmentId: uuid,
                assignmentRevision: { type: "integer", minimum: 1 },
                attempt: {
                  anyOf: [
                    { $ref: "#/components/schemas/CurrentAttemptSummary" },
                    { type: "null" },
                  ],
                },
              },
            },
          },
        },
      },
      CurrentAttemptSummary: {
        type: "object",
        additionalProperties: false,
        required: [
          "attemptId",
          "status",
          "executionVersion",
          "startedAt",
          "fieldCompletedAt",
        ],
        properties: {
          attemptId: uuid,
          status: {
            type: "string",
            enum: [
              "scheduled",
              "in_progress",
              "field_completed",
              "upload_pending",
              "submitted",
              "approved",
              "rejected",
              "interrupted",
            ],
          },
          executionVersion: { type: "integer", minimum: 1 },
          startedAt: timestamp,
          fieldCompletedAt: timestamp,
        },
      },
      NotificationUnreadCount: {
        type: "object",
        additionalProperties: false,
        required: ["unreadCount"],
        properties: { unreadCount: integer },
      },
      AttemptExecution: {
        type: "object",
        additionalProperties: false,
        required: [
          "attemptId",
          "cleaningTargetId",
          "assignmentId",
          "maidProfileId",
          "assignmentRevision",
          "executionVersion",
          "status",
          "startedAt",
          "fieldCompletedAt",
          "endedAt",
          "effectiveAt",
          "recordedAt",
          "instructionMemo",
        ],
        properties: {
          attemptId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          assignmentId: { type: "string", format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          assignmentRevision: { type: "integer", minimum: 1 },
          executionVersion: { type: "integer", minimum: 1 },
          status: {
            type: "string",
            enum: [
              "scheduled",
              "in_progress",
              "field_completed",
              "upload_pending",
              "submitted",
              "approved",
              "rejected",
              "interrupted",
              "superseded",
            ],
          },
          startedAt: { type: ["string", "null"], format: "date-time" },
          fieldCompletedAt: { type: ["string", "null"], format: "date-time" },
          endedAt: { type: ["string", "null"], format: "date-time" },
          effectiveAt: { type: "string", format: "date-time" },
          recordedAt: { type: "string", format: "date-time" },
          instructionMemo: assignmentInstructionMemoSchema(),
        },
        description:
          "서버가 검증한 수행 identity/version/timestamp만 포함합니다. 일반 상태 enum의 후속 단계가 보이더라도 이번 API는 scheduled→in_progress→field_completed만 변경합니다. 현장 상태는 attempt.status·fieldCompletedAt·endedAt이 정본이며 target의 거친 in_progress 값만으로 청소중 표시를 판단하지 않습니다. 전체 room/template snapshot·고객명·PIN·사진·token은 공개하지 않습니다.",
      },
      Assignment: {
        type: "object",
        additionalProperties: false,
        required: [
          "assignmentId",
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "maidProfileId",
          "maidDisplayName",
          "serviceDate",
          "sequenceNumber",
          "revision",
          "isCurrent",
          "targetAssignmentVersion",
          "availableFrom",
          "dueAt",
          "notifiedAt",
          "endedAt",
          "createdAt",
          "instructionMemo",
        ],
        properties: {
          assignmentId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "maid는 통보 당시 객실 snapshot입니다. 복원 근거가 없는 과거 이력은 null이며 현재 target 객실로 대체하지 않습니다. admin은 현재 객실 ID입니다.",
          },
          roomNumber: {
            type: ["string", "null"],
            description:
              "maid는 통보 당시 객실 번호이며 과거 snapshot 부재 시 null입니다. admin은 현재 객실 번호입니다.",
          },
          maidProfileId: { type: "string", format: "uuid" },
          maidDisplayName: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          sequenceNumber: { type: "integer", minimum: 1 },
          revision: { type: "integer", minimum: 1 },
          isCurrent: { type: "boolean" },
          planningDate: {
            type: "string",
            format: "date",
            description:
              "불변 통보/변경 근거의 배정 계획일. 원 serviceDate와 구분하며 메이드 오늘/내일 목록 및 실행일 판정에 사용.",
          },
          targetAssignmentVersion: {
            type: "integer",
            minimum: 1,
            description:
              "admin은 현재 target의 expectedAssignmentVersion CAS 값입니다. maid는 본인 통보 revision에 고정된 version이며 다른 담당의 현재 target version을 노출하지 않습니다. 과거 이력 조회는 mutation 권한이 아닙니다.",
          },
          availableFrom: { type: ["string", "null"], format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
          notifiedAt: { type: ["string", "null"], format: "date-time" },
          endedAt: { type: ["string", "null"], format: "date-time" },
          createdAt: { type: "string", format: "date-time" },
          instructionMemo: assignmentInstructionMemoSchema(),
        },
        description:
          "배정 당시 서비스 날짜·접근 가능 시각·마감 시각을 보존하는 revision projection입니다. 전화번호, 고객명, PIN, provider 식별자는 포함하지 않습니다.",
      },
      AssignmentScheduleSnapshot: {
        type: "object",
        additionalProperties: false,
        required: [
          "capturedAt",
          "scheduleRevision",
          "scheduleReasonCode",
          "sourceReservationVersion",
          "plannedCheckoutAt",
          "actualCheckoutAt",
          "plannedRoomDepartureAt",
          "actualRoomDepartureAt",
          "nextCheckInAt",
          "nextRoomArrivalAt",
          "nextArrivalKind",
          "isEarlyCheckIn",
          "isLateCheckout",
          "isScheduleUpdated",
        ],
        properties: {
          capturedAt: { type: "string", format: "date-time" },
          scheduleRevision: {
            type: "integer",
            minimum: 1,
            description:
              "실제 cleaning_target_schedule_revisions의 revision입니다. assignment CAS나 현재 예약 version에서 추측하지 않습니다.",
          },
          scheduleReasonCode: {
            type: "string",
            minLength: 1,
            description:
              "해당 불변 schedule revision의 source-controlled 사유 코드입니다.",
          },
          sourceReservationVersion: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "snapshot 캡처 당시 연결 source 예약의 version입니다. 고객 정보·예약 상세 접근 권한을 제공하지 않습니다.",
          },
          plannedCheckoutAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "source 예약의 예정 퇴실입니다. 실제 퇴실·접근 가능 시각과 구분합니다.",
          },
          actualCheckoutAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "최초 통보 write의 DB 캡처 시 확인된 source 예약의 실제 퇴실입니다. 계획 capturedAt/notifiedAt과 구분하며 이후 사실로 덮지 않습니다.",
          },
          plannedRoomDepartureAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "해당 객실의 예정 점유 종료입니다. 투숙 중 이동이면 이동 effective time이며 예약의 최종 checkout과 다를 수 있습니다.",
          },
          actualRoomDepartureAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "최초 통보 write의 DB 캡처 시 확인된 해당 객실의 실제 점유 종료입니다. 미래 객실 이동은 실제 퇴실로 표시하지 않습니다.",
          },
          nextCheckInAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "다음 객실 점유 source의 예약 예정 guest check-in입니다. segment 시작/객실 이동 시각이 아니며 dueAt에서 역산하지 않습니다.",
          },
          nextRoomArrivalAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "canonical stay segment에 근거한 다음 객실 점유 시작입니다.",
          },
          nextArrivalKind: {
            type: ["string", "null"],
            enum: ["check_in", "room_move", null],
          },
          isEarlyCheckIn: {
            type: ["boolean", "null"],
            description:
              "nextArrivalKind=check_in의 예정 nextCheckInAt이 KST 16:00보다 빠른지 표시합니다. 신규 캡처에서 다음 예약이 day_use이면 false이며 room_move 또는 근거 없음은 null입니다. 기존 불변 snapshot은 재계산하지 않습니다.",
          },
          isLateCheckout: {
            type: ["boolean", "null"],
            description:
              "연결 source 예약의 예정 plannedCheckoutAt이 KST 11:00보다 늦은지 표시합니다. 신규 캡처에서 source 예약이 day_use이면 false입니다. 청소 종류로 제한하지 않으며 room_move/해당 근거 없음은 null입니다. 기존 불변 snapshot은 재계산하지 않습니다.",
          },
          isScheduleUpdated: {
            type: "boolean",
            description:
              "실제 이전 schedule의 날짜/접근/마감 차이와 명시적 일정 변경 사유가 함께 증명될 때만 true입니다. CAS 증가나 시각 경과 자체는 변경 근거가 아닙니다.",
          },
        },
        description:
          "불변 계획 snapshot과 통보 당시 알려진 실제 사실입니다. 예약 없는 요청·종료 미정의 시각은 null로 유지하며 고객명·연락처·PIN·내부 lineage ID를 노출하지 않습니다.",
      },
      AssignmentCurrentDeparture: {
        type: "object",
        additionalProperties: false,
        required: ["evaluatedAt", "actualCheckoutAt", "actualRoomDepartureAt"],
        properties: {
          evaluatedAt: { type: "string", format: "date-time" },
          actualCheckoutAt: { type: ["string", "null"], format: "date-time" },
          actualRoomDepartureAt: {
            type: ["string", "null"],
            format: "date-time",
          },
        },
        description:
          "현재 목록의 exact current notified assignment에만 허용하는 source-bound 실제 퇴실 관찰입니다. history/includeHistory는 항상 null이며 점유 재개로 무효화된 퇴실을 현재 사실로 반환하지 않습니다. 계획 snapshot이나 수행 권한을 변경하지 않습니다.",
      },
      AssignmentCard: {
        type: "object",
        additionalProperties: false,
        required: assignmentTargetReadRequired([
          "assignmentId",
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "maidProfileId",
          "maidDisplayName",
          "serviceDate",
          "sequenceNumber",
          "revision",
          "instructionMemo",
          "isCurrent",
          "targetAssignmentVersion",
          "cleaningKind",
          "roomTypeCode",
          "roomTypeName",
          "elevatorZone",
          "feeSnapshot",
          "durationMinutes",
          "originalServiceDate",
          "rolloverCount",
          "rolloverReason",
          "targetStatus",
          "attemptStatus",
          "submissionStatus",
          "scheduleSnapshot",
          "currentDeparture",
          "availableFrom",
          "dueAt",
          "notifiedAt",
          "endedAt",
          "createdAt",
        ]),
        properties: {
          ...assignmentTargetReadProperties,
          noShowCancellation: {
            description:
              "관리자 현재 목록에서 취소 가능한 퇴실 청소에만 제공합니다. 누락 또는 null이면 버튼을 숨기세요. 수행 전에는 두 값이 모두 null입니다. 최신 assignmentId와 targetAssignmentVersion을 함께 보내세요.",
            anyOf: [
              { type: "null" },
              {
                type: "object",
                required: ["attemptId", "executionVersion"],
                additionalProperties: false,
                properties: {
                  attemptId: { type: "null" },
                  executionVersion: { type: "null" },
                },
              },
              {
                type: "object",
                required: ["attemptId", "executionVersion"],
                additionalProperties: false,
                properties: {
                  attemptId: { type: "string", format: "uuid" },
                  executionVersion: { type: "integer", minimum: 1 },
                },
              },
            ],
          },
          checkoutInstructions: {
            type: "array",
            minItems: 1,
            maxItems: 3,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["slotKey", "description"],
              properties: {
                slotKey: {
                  enum: ["cleaning-proof", "bomb-proof", "issue-proof"],
                },
                description: { type: "string", minLength: 1, maxLength: 200 },
              },
            },
            description:
              "배정의 퇴실 청소 기준에 저장된 사진 역할별 지침입니다. 작성된 역할만 displayOrder 순으로 반환합니다. 지침이 없는 과거 작업과 다른 청소 종류에서는 생략합니다.",
          },
          recleanInstructions: {
            type: "string",
            minLength: 1,
            maxLength: 2000,
            description:
              "재청소 배정 생성 당시의 지시문. 일반 청소 및 지시문이 없는 과거 배정에서는 생략합니다.",
          },
          instructionMemo: assignmentInstructionMemoSchema(),
          assignmentId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "maid는 통보 당시 객실 snapshot입니다. 복원 근거가 없는 과거 이력은 null이며 현재 target 객실로 대체하지 않습니다. admin은 현재 객실 ID입니다.",
          },
          roomNumber: {
            type: ["string", "null"],
            description:
              "maid는 통보 당시 객실 번호이며 과거 snapshot 부재 시 null입니다. admin은 현재 객실 번호입니다.",
          },
          maidProfileId: { type: "string", format: "uuid" },
          maidDisplayName: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          sequenceNumber: { type: "integer", minimum: 1 },
          revision: { type: "integer", minimum: 1 },
          isCurrent: { type: "boolean" },
          targetAssignmentVersion: {
            type: "integer",
            minimum: 1,
            description:
              "admin은 현재 target CAS 값입니다. maid는 본인 통보 revision에 고정된 값이며 과거 조회는 mutation 권한이 아닙니다.",
          },
          planningDate: {
            type: "string",
            format: "date",
            description:
              "해당 배정의 예정 청소일. 현재 배정에는 이월을 반영하고 종료된 배정은 그 버전의 통보 기록을 따릅니다.",
          },
          cleaningKind: {
            type: "string",
            enum: ["checkout", "stayover", "additional", "reclean"],
          },
          roomTypeCode: { type: ["string", "null"] },
          roomTypeName: { type: ["string", "null"] },
          elevatorZone: { type: ["string", "null"] },
          feeSnapshot: { type: "integer", minimum: 0 },
          durationMinutes: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "target 생성 당시 template snapshot 값입니다. 예상시간 미확정 checkout은 null이며 임의 기본값을 넣지 않습니다.",
          },
          originalServiceDate: { type: "string", format: "date" },
          rolloverCount: {
            type: "integer",
            minimum: 0,
            description:
              "target carryoverCount를 상한으로 삼아 해당 assignment revision까지 확인된 ROLLED_OVER schedule evidence만 센 값입니다. 예약 일정 변경이나 근거 없는 날짜 차이는 0입니다.",
          },
          rolloverReason: {
            type: ["string", "null"],
            description:
              "이월된 revision의 schedule reason code입니다. 이월이 아니거나 legacy 근거가 없으면 null입니다.",
          },
          targetStatus: {
            type: ["string", "null"],
            enum: [
              "unassigned",
              "draft_assigned",
              "notified",
              "in_progress",
              "upload_pending",
              "inspection_pending",
              "approved",
              "rejected",
              "cancelled",
              null,
            ],
            description:
              "admin은 현재 target 상태를 봅니다. maid 과거 revision은 새 계획을 노출하지 않도록 null입니다.",
          },
          attemptStatus: {
            type: ["string", "null"],
            enum: [
              "scheduled",
              "in_progress",
              "field_completed",
              "upload_pending",
              "submitted",
              "approved",
              "rejected",
              "interrupted",
              "superseded",
              null,
            ],
          },
          submissionStatus: {
            type: ["string", "null"],
            enum: ["submitted", "superseded", "approved", "rejected", null],
          },
          scheduleSnapshot: {
            anyOf: [
              { $ref: "#/components/schemas/AssignmentScheduleSnapshot" },
              { type: "null" },
            ],
            description:
              "생성 schedule에 고정한 계획 및 최초 통보의 실제 사실입니다. 명시적 재계획/재통보는 새 revision으로만 반영하고 legacy 부재는 전체 null이며 현재 예약으로 재수화/backfill하지 않습니다.",
          },
          currentDeparture: {
            anyOf: [
              { $ref: "#/components/schemas/AssignmentCurrentDeparture" },
              { type: "null" },
            ],
            description:
              "현재 목록에서만 exact current notified source의 실제 퇴실을 별도 관찰합니다. history/includeHistory에서는 항상 null입니다.",
          },
          availableFrom: { type: ["string", "null"], format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
          notifiedAt: { type: ["string", "null"], format: "date-time" },
          endedAt: { type: ["string", "null"], format: "date-time" },
          createdAt: { type: "string", format: "date-time" },
        },
        description:
          "배정 카드용 additive projection입니다. 객실·타입·요금·template·일정은 업무 snapshot을 사용하고 PIN·고객 PII·사진 locator를 포함하지 않습니다. 일정 표시는 수행/PIN 권한이 아니며 현재 실제 퇴실 관찰과 불변 통보 snapshot을 구분합니다.",
      },
      AssignmentDraftRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "cleaningTargetId",
          "maidProfileId",
          "sequenceNumber",
          "expectedAssignmentVersion",
        ],
        properties: {
          instructionMemo: assignmentInstructionMemoSchema(true),
          cleaningTargetId: { type: "string", format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          sequenceNumber: { type: "integer", minimum: 1 },
          expectedAssignmentVersion: { type: "integer", minimum: 1 },
        },
      },
      AssignmentCommitCandidate: {
        type: "object",
        additionalProperties: false,
        required: assignmentTargetReadRequired([
          "assignmentId",
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "maidProfileId",
          "maidDisplayName",
          "serviceDate",
          "sequenceNumber",
          "revision",
          "instructionMemo",
          "targetAssignmentVersion",
          "expectedAvailabilityVersion",
          "availableFrom",
          "dueAt",
        ]),
        properties: {
          ...assignmentTargetReadProperties,
          instructionMemo: assignmentInstructionMemoSchema(),
          assignmentId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          maidProfileId: { type: "string", format: "uuid" },
          maidDisplayName: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          sequenceNumber: { type: "integer", minimum: 1 },
          revision: { type: "integer", minimum: 1 },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
          expectedAvailabilityVersion: { type: "integer", minimum: 1 },
          availableFrom: { type: ["string", "null"], format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      AssignmentCommitBlockedCandidate: {
        type: "object",
        additionalProperties: false,
        required: assignmentTargetReadRequired([
          "assignmentId",
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "maidProfileId",
          "maidDisplayName",
          "serviceDate",
          "sequenceNumber",
          "revision",
          "instructionMemo",
          "targetAssignmentVersion",
          "currentAvailabilityVersion",
          "reasonCodes",
          "availableFrom",
          "dueAt",
        ]),
        properties: {
          ...assignmentTargetReadProperties,
          instructionMemo: assignmentInstructionMemoSchema(),
          assignmentId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          maidProfileId: { type: "string", format: "uuid" },
          maidDisplayName: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          sequenceNumber: { type: "integer", minimum: 1 },
          revision: { type: "integer", minimum: 1 },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
          currentAvailabilityVersion: {
            type: ["integer", "null"],
            minimum: 1,
          },
          reasonCodes: {
            type: "array",
            minItems: 1,
            items: { type: "string" },
          },
          availableFrom: { type: ["string", "null"], format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      AssignmentCommitUnassignedTarget: {
        type: "object",
        additionalProperties: false,
        required: assignmentTargetReadRequired([
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "serviceDate",
          "status",
          "targetAssignmentVersion",
          "availableFrom",
          "dueAt",
        ]),
        properties: {
          ...assignmentTargetReadProperties,
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          status: { const: "unassigned" },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
          availableFrom: { type: ["string", "null"], format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      AssignmentCommitImpact: {
        type: "object",
        additionalProperties: false,
        required: [
          "serviceDate",
          "impactFingerprint",
          "committableDrafts",
          "blockedDrafts",
          "remainingUnassignedTargets",
        ],
        properties: {
          serviceDate: { type: "string", format: "date" },
          impactFingerprint: {
            type: "string",
            pattern: "^[0-9a-f]{64}$",
            description:
              "commit 직전 동일 impact인지 검증하는 SHA-256 fingerprint",
          },
          committableDrafts: {
            type: "array",
            items: { $ref: "#/components/schemas/AssignmentCommitCandidate" },
          },
          blockedDrafts: {
            type: "array",
            items: {
              $ref: "#/components/schemas/AssignmentCommitBlockedCandidate",
            },
          },
          remainingUnassignedTargets: {
            type: "array",
            items: {
              $ref: "#/components/schemas/AssignmentCommitUnassignedTarget",
            },
          },
        },
      },
      AssignmentCommitItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "cleaningTargetId",
          "expectedAssignmentVersion",
          "expectedAvailabilityVersion",
        ],
        properties: {
          cleaningTargetId: { type: "string", format: "uuid" },
          expectedAssignmentVersion: { type: "integer", minimum: 1 },
          expectedAvailabilityVersion: { type: "integer", minimum: 1 },
        },
      },
      AssignmentCommitRequest: {
        type: "object",
        additionalProperties: false,
        required: ["serviceDate", "expectedImpactFingerprint", "items"],
        properties: {
          serviceDate: { type: "string", format: "date" },
          expectedImpactFingerprint: {
            type: "string",
            pattern: "^[0-9a-f]{64}$",
          },
          items: {
            type: "array",
            minItems: 1,
            maxItems: 121,
            items: { $ref: "#/components/schemas/AssignmentCommitItem" },
          },
        },
      },
      AssignmentNotified: {
        type: "object",
        additionalProperties: false,
        required: [
          "assignmentId",
          "cleaningTargetId",
          "roomId",
          "roomNumber",
          "maidProfileId",
          "maidDisplayName",
          "serviceDate",
          "sequenceNumber",
          "revision",
          "targetAssignmentVersion",
          "expectedAvailabilityVersion",
          "availableFrom",
          "dueAt",
          "notifiedAt",
        ],
        properties: {
          assignmentId: { type: "string", format: "uuid" },
          cleaningTargetId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string" },
          maidProfileId: { type: "string", format: "uuid" },
          maidDisplayName: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          sequenceNumber: { type: "integer", minimum: 1 },
          revision: { type: "integer", minimum: 1 },
          targetAssignmentVersion: { type: "integer", minimum: 1 },
          expectedAvailabilityVersion: { type: "integer", minimum: 1 },
          availableFrom: { type: ["string", "null"], format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
          notifiedAt: { type: "string", format: "date-time" },
        },
        description:
          "알림 확정 결과입니다. expectedAvailabilityVersion은 preflight 입력 version을 나타냅니다.",
      },
      AssignmentCommitResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "serviceDate",
          "impactFingerprint",
          "notifiedAssignments",
          "remainingDrafts",
          "blockedDrafts",
          "unassignedTargets",
        ],
        properties: {
          serviceDate: { type: "string", format: "date" },
          impactFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
          notifiedAssignments: {
            type: "array",
            items: { $ref: "#/components/schemas/AssignmentNotified" },
          },
          remainingDrafts: {
            type: "array",
            items: { $ref: "#/components/schemas/AssignmentCommitCandidate" },
          },
          blockedDrafts: {
            type: "array",
            items: {
              $ref: "#/components/schemas/AssignmentCommitBlockedCandidate",
            },
          },
          unassignedTargets: {
            type: "array",
            items: {
              $ref: "#/components/schemas/AssignmentCommitUnassignedTarget",
            },
          },
        },
      },
      AvailabilityDay: {
        type: "object",
        additionalProperties: false,
        required: ["workDate", "available"],
        properties: {
          workDate: {
            type: "string",
            format: "date",
            description: "대상 주차의 근무 날짜",
          },
          available: {
            type: "boolean",
            description: "해당 날짜 근무 가능 여부",
          },
        },
      },
      AvailabilityVersion: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "maidProfileId",
          "weekStart",
          "version",
          "status",
          "current",
          "submittedAt",
          "days",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          maidProfileId: {
            type: "string",
            format: "uuid",
            description: "가능일을 제출한 메이드 profile ID",
          },
          weekStart: {
            type: "string",
            format: "date",
            description: "대상 주의 월요일",
          },
          version: {
            type: "integer",
            minimum: 1,
            description: "다음 변경 요청의 expectedVersion으로 사용할 CAS 값",
          },
          status: {
            type: "string",
            enum: ["submitted", "superseded"],
            description: "제출 version의 이력 상태",
          },
          current: {
            type: "boolean",
            description: "해당 메이드·주차의 현재 version 여부",
          },
          submittedAt: { type: "string", format: "date-time" },
          days: {
            type: "array",
            minItems: 7,
            maxItems: 7,
            items: { $ref: "#/components/schemas/AvailabilityDay" },
            description: "월요일부터 일요일까지 날짜순 7개 projection",
          },
        },
      },
      AvailabilityChangeRequestStatus: {
        type: "string",
        enum: ["pending", "approved", "rejected"],
      },
      AvailabilityChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "availabilityVersionId",
          "maidProfileId",
          "weekStart",
          "sourceVersion",
          "requestedAvailableDates",
          "reasonCode",
          "status",
          "requestedAt",
          "decidedBy",
          "decidedAt",
          "decisionReasonCode",
          "approvedVersionId",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          availabilityVersionId: {
            type: ["string", "null"],
            format: "uuid",
            description: "요청 기준 version ID. 최초 요청은 null",
          },
          maidProfileId: { type: "string", format: "uuid" },
          weekStart: { type: "string", format: "date" },
          sourceVersion: {
            type: "integer",
            minimum: 0,
            description: "요청 생성 시점의 CAS version",
          },
          requestedAvailableDates: {
            type: "array",
            maxItems: 7,
            uniqueItems: true,
            items: { type: "string", format: "date" },
          },
          reasonCode: {
            type: "string",
            pattern: "^[A-Z0-9_]{2,80}$",
            description: "메이드가 제출한 변경 사유 코드",
          },
          status: {
            $ref: "#/components/schemas/AvailabilityChangeRequestStatus",
          },
          requestedAt: { type: "string", format: "date-time" },
          decidedBy: { type: ["string", "null"], format: "uuid" },
          decidedAt: { type: ["string", "null"], format: "date-time" },
          decisionReasonCode: {
            type: ["string", "null"],
            pattern: "^[A-Z0-9_]{2,80}$",
          },
          approvedVersionId: {
            type: ["string", "null"],
            format: "uuid",
            description: "승인으로 생성된 새 version ID. 반려·대기 중에는 null",
          },
        },
      },
      AvailabilityCandidate: {
        type: "object",
        additionalProperties: false,
        required: [
          "workDate",
          "weekStart",
          "availabilityVersion",
          "maidProfileId",
          "displayName",
        ],
        properties: {
          workDate: { type: "string", format: "date" },
          weekStart: { type: "string", format: "date" },
          availabilityVersion: { type: "integer", minimum: 1 },
          maidProfileId: { type: "string", format: "uuid" },
          displayName: {
            type: "string",
            description: "현재 메이드 표시 이름",
          },
        },
      },
      AvailabilitySubmissionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["weekStart", "availableDates", "expectedVersion"],
        properties: {
          weekStart: {
            type: "string",
            format: "date",
            description: "KST 기준 다음 주의 월요일",
          },
          availableDates: {
            type: "array",
            maxItems: 7,
            uniqueItems: true,
            items: { type: "string", format: "date" },
            description: "근무 가능한 날짜만 전달. 빈 배열은 전일 불가능",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "최초 제출은 0, 재제출은 현재 version",
          },
        },
      },
      AvailabilityChangeRequestInput: {
        type: "object",
        additionalProperties: false,
        required: [
          "weekStart",
          "requestedAvailableDates",
          "expectedVersion",
        ],
        properties: {
          weekStart: { type: "string", format: "date" },
          requestedAvailableDates: {
            type: "array",
            maxItems: 7,
            uniqueItems: true,
            items: { type: "string", format: "date" },
          },
          reasonCode: {
            type: "string",
            pattern: "^[A-Z0-9_]{2,80}$",
            default: "WORK_SCHEDULE",
            description:
              "생략 시 WORK_SCHEDULE로 접수합니다. 빈 문자열과 null은 허용하지 않습니다.",
          },
          expectedVersion: { type: "integer", minimum: 0 },
        },
      },
      AvailabilityDecisionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["decision", "reasonCode", "expectedVersion"],
        properties: {
          decision: {
            type: "string",
            enum: ["approved", "rejected"],
          },
          reasonCode: {
            type: "string",
            pattern: "^[A-Z0-9_]{2,80}$",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "요청의 sourceVersion과 비교할 CAS 값",
          },
        },
      },
      ReasonCode: {
        type: "string",
        pattern: "^[A-Z0-9_]{2,80}$",
        description: "서버·감사 이력에 사용하는 안정적인 영문 사유 코드",
      },
      ReservationStatus: {
        type: "string",
        enum: ["active", "cancelled", "checked_out"],
        description: "예약 일정 상태. 점유·청소 상태와 합치지 않습니다.",
      },
      ReservationType: {
        type: "string",
        enum: ["standard", "long_stay", "day_use"],
        description:
          "standard는 최소 1박, day_use는 같은 한국 날짜의 입실보다 뒤인 퇴실 시각을 요구합니다. 고정 이용시간·최소 시간은 없으며 기존 분 단위 정밀도를 유지합니다. long_stay는 확정 종료 또는 null을 허용합니다. 생성 후 유형을 변경할 수 없습니다.",
      },
      Reservation: {
        type: "object",
        additionalProperties: false,
        required: reservationRequired,
        properties: reservationProperties,
        description:
          "목록과 mutation 응답에 사용하는 예약 projection입니다. guestName과 암호문은 이 schema에 없습니다.",
      },
      ReservationDetail: {
        type: "object",
        additionalProperties: false,
        required: [...reservationRequired, "guestName"],
        properties: {
          ...reservationProperties,
          guestName: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 80,
            description:
              "암호화 보존 기간 내의 고객명. active business admin 단건 조회에서만 복호화됩니다.",
          },
          transitionReview: {
            type: "object",
            additionalProperties: false,
            required: ["checkInReasonCodes", "checkoutReasonCode"],
            properties: {
              checkInReasonCodes: {
                type: "array",
                items: {
                  type: "string",
                  enum: [
                    "OCCUPANCY_CORRECTION_REQUIRES_REVIEW",
                    "STAY_SEGMENT_REQUIRES_REVIEW",
                  ],
                },
              },
              checkoutReasonCode: {
                type: ["string", "null"],
                enum: [
                  "DAY_USE_ACTUAL_ARRIVAL_REQUIRED",
                  "CHECKOUT_REQUIRES_REVIEW",
                  null,
                ],
              },
            },
            description:
              "현재 실제 입퇴실 사실을 검토해야 자동 처리를 재개할 수 있는 예약입니다. 관리자 읽기 전용 안내입니다.",
          },
        },
      },
      ReservationListEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["reservations"],
        properties: {
          reservations: {
            type: "array",
            items: { $ref: "#/components/schemas/Reservation" },
          },
        },
        description:
          "from/to/cursor를 생략한 legacy 조회 응답입니다. 기존 전체 목록과 roomId-only 목록은 50건 제한을 적용하지 않습니다.",
      },
      ReservationRangePageEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["reservations", "nextCursor", "serverTime"],
        properties: {
          reservations: {
            type: "array",
            maxItems: 50,
            items: { $ref: "#/components/schemas/Reservation" },
          },
          nextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
            description:
              "다음 범위 페이지 opaque cursor. null이면 마지막 페이지",
          },
          serverTime: {
            type: "string",
            format: "date-time",
            description:
              "범위 페이지와 roomId projection을 평가한 단일 서버 snapshot 시각",
          },
        },
        description: "from/to 범위 조회의 최대 50건 bounded page입니다.",
      },
      ReservationBookabilityReasonCode: {
        type: "string",
        enum: [
          "RESERVATION_OVERLAP",
          "OCCUPIED",
          "RESERVATION_CURRENT",
          "CLEANING_REQUIRED",
          "CANDLE_PRESENT",
          "OPERATION_BLOCKED",
          "ROOM_ISSUE_BLOCKED",
          "DATA_UNCONFIRMED",
          "PIN_MISMATCH",
          "PIN_UNCONFIGURED",
          "GUEST_COUNT_EXCEEDS_ROOM_TYPE_CAPACITY",
        ],
      },
      ReservationBookabilityStandardPreviewRequest: {
        type: "object",
        additionalProperties: false,
        required: ["reservationType", "checkInAt", "checkOutAt"],
        properties: {
          reservationType: { type: "string", const: "standard" },
          checkInAt: {
            type: "string",
            format: "date-time",
            description: "예약 구간 시작(포함), 분 단위 RFC 3339",
          },
          checkOutAt: {
            type: "string",
            format: "date-time",
            description:
              "예약 구간 종료(미포함). standard는 null을 허용하지 않음",
          },
          guestCount: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "선택값. 생략/null이면 인원 상한을 적용하지 않고 기간 가용성만 판정하며, 양의 정수이면 객실 유형 최대 인원을 함께 검사함",
          },
          excludeReservationId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "자기 예약 변경 preview에서만 사용하는 active·체크인 전 예약 ID",
          },
          roomTypeIds: {
            type: "array",
            minItems: 0,
            maxItems: 20,
            uniqueItems: true,
            items: { type: "string", format: "uuid" },
            description: "생략하거나 빈 배열이면 모든 객실 유형",
          },
        },
      },
      ReservationBookabilityDayUsePreviewRequest: {
        type: "object",
        additionalProperties: false,
        description:
          "같은 한국 날짜에서 checkOutAt > checkInAt인 대실. 분 단위이며 고정 이용시간·최소 시간 조건은 없습니다.",
        required: ["reservationType", "checkInAt", "checkOutAt"],
        properties: {
          reservationType: { type: "string", const: "day_use" },
          checkInAt: {
            type: "string",
            format: "date-time",
            description: "예약 구간 시작(포함), 분 단위 RFC 3339",
          },
          checkOutAt: {
            type: "string",
            format: "date-time",
            description:
              "예약 구간 종료(미포함). day_use는 같은 한국 날짜의 입실보다 뒤인 퇴실 시각이 필요함",
          },
          guestCount: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "선택값. 생략/null이면 인원 상한을 적용하지 않고 기간 가용성만 판정하며, 양의 정수이면 객실 유형 최대 인원을 함께 검사함",
          },
          excludeReservationId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "자기 예약 변경 preview에서만 사용하는 active·체크인 전 예약 ID",
          },
          roomTypeIds: {
            type: "array",
            minItems: 0,
            maxItems: 20,
            uniqueItems: true,
            items: { type: "string", format: "uuid" },
            description: "생략하거나 빈 배열이면 모든 객실 유형",
          },
        },
      },
      ReservationBookabilityLongStayPreviewRequest: {
        type: "object",
        additionalProperties: false,
        required: ["reservationType", "checkInAt", "checkOutAt"],
        properties: {
          reservationType: { type: "string", const: "long_stay" },
          checkInAt: {
            type: "string",
            format: "date-time",
            description: "예약 구간 시작(포함), 분 단위 RFC 3339",
          },
          checkOutAt: {
            type: ["string", "null"],
            format: "date-time",
            description: "null이면 checkInAt 이후 미래 전체를 점유하는 preview",
          },
          guestCount: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "선택값. 생략/null이면 인원 상한을 적용하지 않고 기간 가용성만 판정하며, 양의 정수이면 객실 유형 최대 인원을 함께 검사함",
          },
          excludeReservationId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "자기 예약 변경 preview에서만 사용하는 active·체크인 전 예약 ID",
          },
          roomTypeIds: {
            type: "array",
            minItems: 0,
            maxItems: 20,
            uniqueItems: true,
            items: { type: "string", format: "uuid" },
            description: "생략하거나 빈 배열이면 모든 객실 유형",
          },
        },
      },
      ReservationBookabilityPreviewRequest: {
        oneOf: [
          {
            $ref:
              "#/components/schemas/ReservationBookabilityStandardPreviewRequest",
          },
          {
            $ref:
              "#/components/schemas/ReservationBookabilityDayUsePreviewRequest",
          },
          {
            $ref:
              "#/components/schemas/ReservationBookabilityLongStayPreviewRequest",
          },
        ],
        discriminator: {
          propertyName: "reservationType",
          mapping: {
            standard:
              "#/components/schemas/ReservationBookabilityStandardPreviewRequest",
            day_use:
              "#/components/schemas/ReservationBookabilityDayUsePreviewRequest",
            long_stay:
              "#/components/schemas/ReservationBookabilityLongStayPreviewRequest",
          },
        },
      },
      ReservationBookabilityCandidate: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "roomNumber",
          "roomTypeId",
          "roomStateVersion",
          "intervalBookable",
          "checkInReady",
          "reasonCodes",
          "evaluatedAt",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string", minLength: 1, maxLength: 20 },
          roomTypeId: { type: "string", format: "uuid" },
          roomStateVersion: { type: "integer", minimum: 1 },
          intervalBookable: {
            type: "boolean",
            description:
              "요청 기간 overlap·운영 차단 축 결과. PIN 상태는 이 값을 바꾸지 않음",
          },
          checkInReady: {
            type: "boolean",
            description:
              "evaluatedAt 현재 시점의 별도 입실 준비 축. PIN 사유는 실제 current check-in pending일 때만 반영",
          },
          reasonCodes: {
            type: "array",
            uniqueItems: true,
            items: {
              $ref: "#/components/schemas/ReservationBookabilityReasonCode",
            },
          },
          evaluatedAt: { type: "string", format: "date-time" },
        },
      },
      ReservationBookabilityPreview: {
        type: "object",
        additionalProperties: false,
        required: [
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "excludeReservationId",
          "evaluatedAt",
          "candidates",
          "commitAuthority",
        ],
        properties: {
          reservationType: { $ref: "#/components/schemas/ReservationType" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: ["string", "null"], format: "date-time" },
          guestCount: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "요청에서 생략/null이면 null, 양의 정수이면 해당 인원 수",
          },
          excludeReservationId: { type: ["string", "null"], format: "uuid" },
          evaluatedAt: { type: "string", format: "date-time" },
          candidates: {
            type: "array",
            items: {
              $ref: "#/components/schemas/ReservationBookabilityCandidate",
            },
          },
          commitAuthority: {
            type: "string",
            const: "CREATE_OR_CHANGE_REVALIDATES",
            description:
              "preview는 보장이 아니며 create/change가 transaction 안에서 최종 재검증",
          },
        },
      },
      ReservationBookabilityPreviewEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["preview"],
        properties: {
          preview: {
            $ref: "#/components/schemas/ReservationBookabilityPreview",
          },
        },
      },
      ReservationStandardCreateRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "expectedRoomVersion",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          reservationType: { type: "string", const: "standard" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: "string", format: "date-time" },
          guestCount: { type: "integer", minimum: 1 },
          guestName: { type: ["string", "null"], minLength: 1, maxLength: 80 },
          expectedRoomVersion: { type: "integer", minimum: 1 },
        },
      },
      ReservationDayUseCreateRequest: {
        type: "object",
        additionalProperties: false,
        description:
          "같은 한국 날짜에서 checkOutAt > checkInAt인 대실. 분 단위이며 고정 이용시간·최소 시간 조건은 없습니다.",
        required: [
          "roomId",
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "expectedRoomVersion",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          reservationType: { type: "string", const: "day_use" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: "string", format: "date-time" },
          guestCount: { type: "integer", minimum: 1 },
          guestName: { type: ["string", "null"], minLength: 1, maxLength: 80 },
          expectedRoomVersion: { type: "integer", minimum: 1 },
        },
      },
      ReservationLongStayCreateRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "expectedRoomVersion",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          reservationType: { type: "string", const: "long_stay" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: ["string", "null"], format: "date-time" },
          guestCount: { type: "integer", minimum: 1 },
          guestName: { type: ["string", "null"], minLength: 1, maxLength: 80 },
          expectedRoomVersion: { type: "integer", minimum: 1 },
        },
      },
      ReservationCreateRequest: {
        oneOf: [
          { $ref: "#/components/schemas/ReservationStandardCreateRequest" },
          { $ref: "#/components/schemas/ReservationDayUseCreateRequest" },
          { $ref: "#/components/schemas/ReservationLongStayCreateRequest" },
        ],
        discriminator: {
          propertyName: "reservationType",
          mapping: {
            standard: "#/components/schemas/ReservationStandardCreateRequest",
            day_use: "#/components/schemas/ReservationDayUseCreateRequest",
            long_stay: "#/components/schemas/ReservationLongStayCreateRequest",
          },
        },
      },
      ReservationStandardChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "expectedVersion",
          "reasonCode",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          reservationType: { type: "string", const: "standard" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: "string", format: "date-time" },
          guestCount: { type: "integer", minimum: 1 },
          guestName: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 80,
            description: "생략하면 유지, null이면 삭제, 문자열이면 재암호화",
          },
          expectedVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/ReasonCode" },
        },
      },
      ReservationDayUseChangeRequest: {
        type: "object",
        additionalProperties: false,
        description:
          "같은 한국 날짜에서 checkOutAt > checkInAt인 대실. 분 단위이며 고정 이용시간·최소 시간 조건은 없습니다.",
        required: [
          "roomId",
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "expectedVersion",
          "reasonCode",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          reservationType: { type: "string", const: "day_use" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: "string", format: "date-time" },
          guestCount: { type: "integer", minimum: 1 },
          guestName: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 80,
            description: "생략하면 유지, null이면 삭제, 문자열이면 재암호화",
          },
          expectedVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/ReasonCode" },
        },
      },
      ReservationLongStayChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "expectedVersion",
          "reasonCode",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          reservationType: { type: "string", const: "long_stay" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: ["string", "null"], format: "date-time" },
          guestCount: { type: "integer", minimum: 1 },
          guestName: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 80,
            description: "생략하면 유지, null이면 삭제, 문자열이면 재암호화",
          },
          expectedVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/ReasonCode" },
        },
      },
      ReservationChangeRequest: {
        oneOf: [
          { $ref: "#/components/schemas/ReservationStandardChangeRequest" },
          { $ref: "#/components/schemas/ReservationDayUseChangeRequest" },
          { $ref: "#/components/schemas/ReservationLongStayChangeRequest" },
        ],
        discriminator: {
          propertyName: "reservationType",
          mapping: {
            standard: "#/components/schemas/ReservationStandardChangeRequest",
            day_use: "#/components/schemas/ReservationDayUseChangeRequest",
            long_stay: "#/components/schemas/ReservationLongStayChangeRequest",
          },
        },
      },
      ReservationMutationRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "reasonCode"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/ReasonCode" },
        },
      },
      ReservationRoomMoveReasonCode: {
        type: "string",
        enum: ["GUEST_REQUEST", "ROOM_UNAVAILABLE", "OPERATIONAL_ADJUSTMENT"],
        description:
          "체크인 전·투숙 중 객실 변경의 source-controlled 감사 사유",
      },
      ReservationRoomMoveMode: {
        type: "string",
        enum: ["BEFORE_CHECKIN", "DURING_STAY"],
      },
      ReservationRoomMoveRejectionReasonCode: {
        type: "string",
        enum: [
          "RESERVATION_NOT_ACTIVE",
          "SAME_ROOM",
          "INVALID_MOVE_EFFECTIVE_AT",
          "OPEN_ENDED_STAY_REQUIRES_END",
          "CLEANING_WORKFLOW_PUBLIC",
          "PLANNED_CHECKOUT_NOT_PRIVATE",
          "CLEANING_WORKFLOW_ASSIGNED",
          "CLEANING_WORKFLOW_NOTIFIED",
          "CLEANING_WORKFLOW_STARTED",
          "ACTIVE_PIN_ACCESS_EXISTS",
          "TARGET_ROOM_BLOCKED",
          "TARGET_ROOM_NOT_READY",
          "RESERVATION_OVERLAP",
        ],
      },
      ReservationRoomMoveBlockingReasonCode: {
        type: "string",
        enum: [
          "RESERVATION_VERSION_CONFLICT",
          "SOURCE_ROOM_VERSION_CONFLICT",
          "TARGET_ROOM_VERSION_CONFLICT",
          "TARGET_ROOM_OVERLAP",
          "ROOM_CHANGE_PREVIEW_STALE",
          "CLEANING_ASSIGNMENT_LOCKED",
          "PIN_LEASE_ACTIVE",
          "TARGET_ROOM_BLOCKED",
          "TARGET_ROOM_NOT_READY",
        ],
        description:
          "commit HTTP 오류 taxonomy와 같은 고수준 차단 코드입니다. rejectionReasonCodes는 안전한 세부 진단 축입니다.",
      },
      ReservationRoomMoveOutcome: {
        type: "object",
        additionalProperties: false,
        required: ["occupancyStatus", "readinessStatus", "stateVersion"],
        properties: {
          occupancyStatus: { $ref: "#/components/schemas/RoomOccupancyStatus" },
          readinessStatus: { $ref: "#/components/schemas/RoomReadinessStatus" },
          stateVersion: { type: "integer", minimum: 1 },
        },
        description:
          "preview와 commit 모두 이동 발효시각 effectiveAt 기준으로 계산한 PII/PIN 비노출 객실 결과입니다. 미래 이동의 현재 객실은 stay.currentRoomId로 별도 확인합니다.",
      },
      ReservationRoomMovePreviewRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "targetRoomId",
          "reasonCode",
          "expectedReservationVersion",
          "expectedSourceRoomVersion",
          "expectedTargetRoomVersion",
        ],
        properties: {
          targetRoomId: { type: "string", format: "uuid" },
          effectiveAt: {
            type: "string",
            format: "date-time",
            description:
              "체크인 전에는 생략 시 예약 checkInAt이며 제공 시 그 값과 같아야 합니다. 투숙 중에는 필수이며 현재 이후·checkOutAt 이전이어야 합니다.",
          },
          reasonCode: {
            $ref: "#/components/schemas/ReservationRoomMoveReasonCode",
          },
          expectedReservationVersion: { type: "integer", minimum: 1 },
          expectedSourceRoomVersion: { type: "integer", minimum: 1 },
          expectedTargetRoomVersion: { type: "integer", minimum: 1 },
        },
      },
      ReservationRoomMoveCommitRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "targetRoomId",
          "expectedReservationVersion",
          "expectedSourceRoomVersion",
          "expectedTargetRoomVersion",
          "evaluatedAt",
          "expiresAt",
          "effectiveAt",
          "impactFingerprint",
          "reasonCode",
        ],
        properties: {
          targetRoomId: { type: "string", format: "uuid" },
          expectedReservationVersion: { type: "integer", minimum: 1 },
          expectedSourceRoomVersion: { type: "integer", minimum: 1 },
          expectedTargetRoomVersion: { type: "integer", minimum: 1 },
          evaluatedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
          effectiveAt: { type: "string", format: "date-time" },
          impactFingerprint: {
            type: "string",
            pattern: "^[0-9a-f]{64}$",
          },
          reasonCode: {
            $ref: "#/components/schemas/ReservationRoomMoveReasonCode",
          },
        },
      },
      ReservationRoomMovePreview: {
        type: "object",
        additionalProperties: false,
        required: [
          "mode",
          "eligible",
          "rejectionReasonCodes",
          "blockingReasonCodes",
          "warnings",
          "targetBlockReasonCodes",
          "sourceOutcome",
          "targetOutcome",
          "impactFingerprint",
          "evaluatedAt",
          "expiresAt",
          "effectiveAt",
          "reservationId",
          "reservationVersion",
          "stayId",
          "stayVersion",
          "sourceSegmentId",
          "sourceSegmentVersion",
          "sourceRoomId",
          "sourceRoomVersion",
          "targetRoomId",
          "targetRoomVersion",
          "reservationType",
          "checkInAt",
          "checkOutAt",
          "guestCount",
          "preparationObligationId",
          "checkoutObligationId",
          "checkoutObligationVersion",
          "plannedCheckoutTargetId",
          "plannedCheckoutTargetVersion",
        ],
        properties: {
          mode: { $ref: "#/components/schemas/ReservationRoomMoveMode" },
          eligible: { type: "boolean" },
          rejectionReasonCodes: {
            type: "array",
            uniqueItems: true,
            items: {
              $ref:
                "#/components/schemas/ReservationRoomMoveRejectionReasonCode",
            },
          },
          blockingReasonCodes: {
            type: "array",
            uniqueItems: true,
            items: {
              $ref:
                "#/components/schemas/ReservationRoomMoveBlockingReasonCode",
            },
          },
          warnings: {
            type: "array",
            maxItems: 0,
            items: { type: "string" },
            description:
              "Phase B source-controlled 경고. 현재 정의된 경고는 없어 빈 배열입니다.",
          },
          targetBlockReasonCodes: {
            type: "array",
            uniqueItems: true,
            items: { $ref: "#/components/schemas/RoomBlockingReasonCode" },
          },
          sourceOutcome: {
            $ref: "#/components/schemas/ReservationRoomMoveOutcome",
          },
          targetOutcome: {
            $ref: "#/components/schemas/ReservationRoomMoveOutcome",
          },
          impactFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
          evaluatedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
          effectiveAt: { type: "string", format: "date-time" },
          reservationId: { type: "string", format: "uuid" },
          reservationVersion: { type: "integer", minimum: 1 },
          stayId: { type: "string", format: "uuid" },
          stayVersion: { type: "integer", minimum: 1 },
          sourceSegmentId: { type: "string", format: "uuid" },
          sourceSegmentVersion: { type: "integer", minimum: 1 },
          sourceRoomId: { type: "string", format: "uuid" },
          sourceRoomVersion: { type: "integer", minimum: 1 },
          targetRoomId: { type: "string", format: "uuid" },
          targetRoomVersion: { type: "integer", minimum: 1 },
          reservationType: { $ref: "#/components/schemas/ReservationType" },
          checkInAt: { type: "string", format: "date-time" },
          checkOutAt: { type: ["string", "null"], format: "date-time" },
          guestCount: { type: "integer", minimum: 1 },
          preparationObligationId: { type: "string", format: "uuid" },
          checkoutObligationId: { type: ["string", "null"], format: "uuid" },
          checkoutObligationVersion: { type: ["integer", "null"], minimum: 1 },
          plannedCheckoutTargetId: { type: ["string", "null"], format: "uuid" },
          plannedCheckoutTargetVersion: {
            type: ["integer", "null"],
            minimum: 1,
          },
        },
      },
      ReservationRoomMoveResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "reservation",
          "mode",
          "evaluatedAt",
          "expiresAt",
          "effectiveAt",
          "movedAt",
          "sourceRoomId",
          "targetRoomId",
          "sourceRoomVersion",
          "targetRoomVersion",
          "plannedCheckoutTargetId",
          "plannedCheckoutTargetVersion",
          "sourceOutcome",
          "targetOutcome",
        ],
        properties: {
          reservation: { $ref: "#/components/schemas/Reservation" },
          mode: { $ref: "#/components/schemas/ReservationRoomMoveMode" },
          evaluatedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
          effectiveAt: { type: "string", format: "date-time" },
          movedAt: { type: "string", format: "date-time" },
          sourceRoomId: { type: "string", format: "uuid" },
          targetRoomId: { type: "string", format: "uuid" },
          sourceRoomVersion: { type: "integer", minimum: 1 },
          targetRoomVersion: { type: "integer", minimum: 1 },
          plannedCheckoutTargetId: { type: ["string", "null"], format: "uuid" },
          plannedCheckoutTargetVersion: {
            type: ["integer", "null"],
            minimum: 1,
          },
          sourceOutcome: {
            $ref: "#/components/schemas/ReservationRoomMoveOutcome",
          },
          targetOutcome: {
            $ref: "#/components/schemas/ReservationRoomMoveOutcome",
          },
          stay: {
            $ref: "#/components/schemas/ReservationRoomMoveStay",
            description: "DURING_STAY 성공에서만 반환되는 현재 stay 요약",
          },
          segments: {
            type: "array",
            minItems: 2,
            maxItems: 2,
            items: {
              $ref: "#/components/schemas/ReservationRoomMoveSegment",
            },
            description: "DURING_STAY 성공에서 닫힌 원 segment와 새 segment",
          },
          sourceCleaningTargetId: {
            type: "string",
            format: "uuid",
            description:
              "DURING_STAY 이동으로 원 객실에 생성된 checkout 청소 target",
          },
          pinAccessEndsAt: {
            type: "string",
            format: "date-time",
            description: "DURING_STAY 원 객실 PIN 접근 권한의 유효 종료 시각",
          },
        },
      },
      ReservationRoomMoveStay: {
        type: "object",
        additionalProperties: false,
        required: ["id", "version", "currentRoomId"],
        properties: {
          id: { type: "string", format: "uuid" },
          version: { type: "integer", minimum: 1 },
          currentRoomId: { type: "string", format: "uuid" },
        },
      },
      ReservationRoomMoveSegment: {
        type: "object",
        additionalProperties: false,
        required: ["id", "roomId", "startsAt", "endsAt"],
        properties: {
          id: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      ManualCleaningRequestCreate: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "cleaningKind",
          "serviceDate",
          "availableFrom",
          "expectedRoomVersion",
          "reasonCode",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          reservationId: {
            type: ["string", "null"],
            format: "uuid",
            description: "stayover에서 필수, additional에서는 일반적으로 null",
          },
          cleaningKind: { type: "string", enum: ["stayover", "additional"] },
          serviceDate: { type: "string", format: "date" },
          availableFrom: { type: "string", format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
          expectedRoomVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/ReasonCode" },
        },
      },
      ManualCleaningRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "roomId",
          "reservationId",
          "cleaningKind",
          "status",
          "serviceDate",
          "availableFrom",
          "dueAt",
          "version",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          reservationId: { type: ["string", "null"], format: "uuid" },
          cleaningKind: { type: "string", enum: ["stayover", "additional"] },
          status: { type: "string" },
          serviceDate: { type: "string", format: "date" },
          availableFrom: { type: "string", format: "date-time" },
          dueAt: { type: ["string", "null"], format: "date-time" },
          version: { type: "integer", minimum: 1 },
        },
      },
      ReservationTransitionResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "asOf",
          "checkedInCount",
          "checkedOutCount",
          "blockedCheckInCount",
          "purgedGuestNameCount",
        ],
        properties: {
          asOf: { type: "string", format: "date-time" },
          checkedInCount: { type: "integer", minimum: 0 },
          checkedOutCount: { type: "integer", minimum: 0 },
          blockedCheckInCount: { type: "integer", minimum: 0 },
          blockedCheckoutCount: {
            type: "integer",
            minimum: 0,
            description:
              "점유 정정 또는 종료된 체류 구간으로 자동 퇴실을 보류한 예약 수. 명시적 실제 입퇴실 확인이 필요합니다.",
          },
          purgedGuestNameCount: { type: "integer", minimum: 0 },
        },
      },
      RoomReasonCode: {
        type: "string",
        enum: [
          "OCCUPIED",
          "RESERVATION_CURRENT",
          "CLEANING_REQUIRED",
          "CANDLE_PRESENT",
          "OPERATION_BLOCKED",
          "ROOM_ISSUE_BLOCKED",
          "DATA_UNCONFIRMED",
        ],
        description:
          "객실 예약 배정이 준비되지 않은 독립 사유입니다. RESERVATION_CURRENT는 evaluatedAt이 예약의 [checkInAt, checkOutAt) 구간에 있음을 뜻합니다. 여러 값이 동시에 올 수 있습니다. PIN 상태는 이 enum이 아니라 RoomProjection.pinSyncStatus의 별도 경고 축입니다.",
      },
      RoomProjectionMode: {
        type: "string",
        enum: ["LIVE", "PAST_END_OF_DAY", "FUTURE_START_OF_DAY"],
        description:
          "선택 날짜의 projection 평가 방식입니다. 오늘은 요청 시점 LIVE, 과거는 영업일 종료, 미래는 영업일 시작 시점을 사용합니다.",
      },
      RoomDetailConditionCode: {
        type: "string",
        enum: [
          "CHECKOUT_INSPECTION_REQUIRED",
          "EXTRA_GUESTS",
          "VACANT",
          "CANDLE_PRESENT",
          "ROOM_ISSUE_PRESENT",
          "EARLY_CHECK_IN",
          "LATE_CHECK_OUT",
          "DATA_VERIFICATION_REQUIRED",
          "PIN_SYNC_WARNING",
        ],
        description:
          "프런트 와이어프레임의 객실 현황 상세 조건과 직접 대응하는 서버 계산 코드입니다. 수동 퇴실점검 완료 workflow는 포함하지 않습니다.",
      },
      RoomOccupancyStatus: {
        type: "string",
        enum: ["VACANT", "OCCUPIED"],
        description: "실제 check-in/out 이력 기준 현재 점유 축입니다.",
      },
      RoomReservationLifecycle: {
        type: "string",
        enum: [
          "NONE",
          "FUTURE",
          "RESERVATION_PRESENT",
          "ARRIVAL_PENDING",
          "OCCUPIED",
        ],
        description:
          "Asia/Seoul 날짜와 serverTime을 기준으로 계산한 예약 임박 축입니다. 현재 [checkInAt, checkOutAt) 또는 실제 active 점유는 OCCUPIED가 우선합니다.",
      },
      RoomReadinessStatus: {
        type: "string",
        enum: ["READY", "CLEANING_REQUIRED", "CHECKIN_BLOCKED"],
        description:
          "현재 준비 축입니다. PIN 경고는 예약 가능 여부가 아니라 현재 check-in 준비에만 반영됩니다.",
      },
      RoomPrimaryDisplayStatus: {
        type: "string",
        enum: [
          "BLOCKED",
          "OCCUPIED",
          "ARRIVAL_PENDING",
          "RESERVATION_PRESENT",
          "CLEANING_REQUIRED",
          "READY",
        ],
        description:
          "카드의 표시/운영 분류입니다. 기본값은 BLOCKED → OCCUPIED → ARRIVAL_PENDING → RESERVATION_PRESENT → CLEANING_REQUIRED → READY 우선순위의 canonical projection이고, 관리자 display override가 있으면 표시값에만 우선 적용됩니다. 예약·점유·readiness·bookability 원본 상태가 아닙니다.",
      },
      RoomBlockingReasonCode: {
        type: "string",
        enum: [
          "CANDLE_PRESENT",
          "OPERATION_BLOCKED",
          "ROOM_ISSUE_BLOCKED",
          "DATA_UNCONFIRMED",
        ],
        description: "청소·예약 일정과 분리된 현재 운영/입실 차단 사유입니다.",
      },
      RoomReadinessReasonCode: {
        type: "string",
        enum: [
          "OCCUPANCY_CORRECTION_REQUIRES_REVIEW",
          "STAY_SEGMENT_REQUIRES_REVIEW",
          "CANDLE_PRESENT",
          "OPERATION_BLOCKED",
          "ROOM_ISSUE_BLOCKED",
          "DATA_UNCONFIRMED",
          "CLEANING_REQUIRED",
          "PIN_MISMATCH",
          "PIN_UNCONFIGURED",
        ],
        description:
          "현재 준비 상태의 사유입니다. PIN_MISMATCH/PIN_UNCONFIGURED는 current check-in에만 나타나며 예약 bookability 사유가 아닙니다.",
      },
      RoomTypeCatalogItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "code",
          "displayName",
          "baseCleaningFee",
          "baseOccupancy",
          "maxOccupancy",
          "active",
          "version",
          "roomCount",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          code: { type: "string", minLength: 1, description: "불변 타입 코드" },
          displayName: {
            type: "string",
            minLength: 1,
            description: "현재 표시명",
          },
          baseCleaningFee: {
            type: "integer",
            minimum: 0,
            description: "원 단위 기본 청소비",
          },
          baseOccupancy: {
            type: "integer",
            minimum: 1,
            description:
              "기준 인원. 이를 넘겨도 예약 가능하며 프런트 강조 기준으로만 사용합니다.",
          },
          maxOccupancy: {
            type: "integer",
            minimum: 1,
            description: "이 객실 유형에 허용되는 예약 총 인원 상한입니다.",
          },
          active: {
            type: "boolean",
            description: "신규 객실 기준정보 선택 가능 여부",
          },
          version: {
            type: "integer",
            minimum: 1,
            description: "실제 객실 타입 변경 시 증가하는 버전",
          },
          roomCount: {
            type: "integer",
            minimum: 0,
            description: "현재 참조 객실 수",
          },
        },
      },
      RoomTypeCatalogEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
          items: {
            type: "array",
            items: { $ref: "#/components/schemas/RoomTypeCatalogItem" },
          },
        },
      },
      DeveloperResetCandidateImpact: {
        type: "object",
        additionalProperties: false,
        required: ["relations", "observedRows", "exact"],
        properties: {
          relations: integer,
          observedRows: integer,
          exact: { type: "boolean" },
        },
      },
      DeveloperResetRowImpact: {
        type: "object",
        additionalProperties: false,
        required: [
          "available",
          "diagnosticComplete",
          "referencesValid",
          "candidateCounts",
          "authAccounts",
          "preservedToRemoved",
          "missingTargets",
          "partialNulls",
          "unresolvedTargets",
          "unsupportedForeignKeys",
          "blockers",
        ],
        properties: {
          available: { type: "boolean" },
          diagnosticComplete: { type: "boolean" },
          referencesValid: { type: "boolean" },
          candidateCounts: {
            type: ["object", "null"],
            additionalProperties: false,
            required: [
              "preserve",
              "roomBaseline",
              "resetCandidate",
              "templateSource",
              "photoHold",
              "unresolved",
            ],
            properties: Object.fromEntries(
              [
                "preserve",
                "roomBaseline",
                "resetCandidate",
                "templateSource",
                "photoHold",
                "unresolved",
              ].map((label) => [label, integer]),
            ),
          },
          authAccounts: {
            type: ["object", "null"],
            additionalProperties: false,
            required: [
              "observedRows",
              "preserve",
              "resetCandidate",
              "unresolved",
            ],
            properties: Object.fromEntries(
              ["observedRows", "preserve", "resetCandidate", "unresolved"].map(
                (label) => [label, integer],
              ),
            ),
          },
          ...Object.fromEntries(
            [
              "preservedToRemoved",
              "missingTargets",
              "partialNulls",
              "unresolvedTargets",
              "unsupportedForeignKeys",
            ].map(
              (label) => [label, { type: ["integer", "null"], minimum: 0 }],
            ),
          ),
          blockers: { type: "array", items: { type: "string" } },
        },
      },
      DeveloperOperationGates: {
        type: ["object", "null"],
        additionalProperties: false,
        required: [
          "lifecycle",
          "maintenance",
          "policyConfigured",
          "controlVersion",
          "unfinishedAdmissions",
          "expiredUnfinishedAdmissions",
          "unresolvedPasswordChanges",
          "preparedPasswordResets",
          "coverage",
          "recentReauthentication",
          "executionEnabled",
          "blockers",
        ],
        properties: {
          lifecycle: {
            type: "string",
            enum: ["UNKNOWN", "PROVISIONING", "STARTED"],
          },
          maintenance: {
            type: "string",
            enum: ["UNKNOWN", "OPEN", "REQUESTED"],
          },
          policyConfigured: { type: "boolean" },
          controlVersion: {
            type: ["string", "null"],
            pattern: "^[1-9][0-9]{0,18}$",
            maxLength: 19,
          },
          unfinishedAdmissions: integer,
          expiredUnfinishedAdmissions: integer,
          unresolvedPasswordChanges: integer,
          preparedPasswordResets: integer,
          coverage: { type: "string", enum: ["NOT_INTEGRATED"] },
          recentReauthentication: { type: "string", enum: ["NOT_EVALUATED"] },
          executionEnabled: { type: "boolean", enum: [false] },
          blockers: { type: "array", items: { type: "string" } },
        },
      },
      DeveloperResetTemplateEvidence: {
        type: "object",
        additionalProperties: false,
        description:
          "모든 template 상태의 내용·slot 및 명시 역사 참조 수집. diagnosticComplete는 수집 완전성이고 복구/새 게시/초기화 승인이 아니다. 두 source 후보는 draft/retired 상태 처리나 제외를 결정하지 않는다.",
        required: [
          "available",
          "diagnosticComplete",
          "executionEnabled",
          "templateCount",
          "slotCount",
          "contentFingerprintsCollected",
          "statusCounts",
          "referenceCounts",
          "selectionAlternatives",
          "historicallyUnreadable",
          "registrationShapeInvalid",
          "unsupportedPublicationPaths",
          "slotProjectionMismatches",
          "missingCreators",
          "exhaustedVersions",
          "blockers",
        ],
        properties: {
          available: { type: "boolean" },
          diagnosticComplete: { type: "boolean" },
          executionEnabled: { type: "boolean", enum: [false] },
          ...Object.fromEntries(
            [
              "templateCount",
              "slotCount",
              "contentFingerprintsCollected",
              "historicallyUnreadable",
              "registrationShapeInvalid",
              "unsupportedPublicationPaths",
              "slotProjectionMismatches",
              "missingCreators",
              "exhaustedVersions",
            ].map((
              label,
            ) => [label, { type: ["integer", "null"], minimum: 0 }]),
          ),
          statusCounts: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["draft", "published", "retired"],
            properties: Object.fromEntries(
              ["draft", "published", "retired"].map((
                label,
              ) => [label, integer]),
            ),
          },
          referenceCounts: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["edges", "absent", "malformed", "detached", "matched"],
            properties: Object.fromEntries(
              ["edges", "absent", "malformed", "detached", "matched"].map((
                label,
              ) => [label, integer]),
            ),
          },
          selectionAlternatives: {
            type: ["array", "null"],
            maxItems: 2,
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "scope",
                "selected",
                "excludedDraft",
                "excludedRetired",
                "statusPolicyDecided",
              ],
              properties: {
                scope: {
                  type: "string",
                  enum: ["currentPublished", "allVersions"],
                },
                selected: integer,
                excludedDraft: integer,
                excludedRetired: integer,
                statusPolicyDecided: { type: "boolean", enum: [false] },
              },
            },
          },
          blockers: { type: "array", items: { type: "string" } },
        },
      },
      DeveloperResetPreview: {
        type: "object",
        additionalProperties: false,
        required: [
          "readOnly",
          "diagnosticComplete",
          "executionEnabled",
          "capturedAt",
          "snapshotId",
          "relationCount",
          "missingRelations",
          "unknownRelations",
          "unsupportedRelations",
          "truncatedRelations",
          "candidateImpact",
          "rowImpact",
          "operationGates",
          "templateEvidence",
          "blockers",
        ],
        properties: {
          readOnly: { type: "boolean", enum: [true] },
          diagnosticComplete: { type: "boolean" },
          executionEnabled: { type: "boolean", enum: [false] },
          capturedAt: { type: "string", format: "date-time" },
          snapshotId: fingerprint,
          relationCount: integer,
          missingRelations: integer,
          unknownRelations: integer,
          unsupportedRelations: integer,
          truncatedRelations: integer,
          candidateImpact: {
            type: "object",
            additionalProperties: false,
            required: ["preserve", "mixed", "reseed", "clear", "review"],
            properties: Object.fromEntries(
              ["preserve", "mixed", "reseed", "clear", "review"].map(
                (group) => [group, {
                  $ref: "#/components/schemas/DeveloperResetCandidateImpact",
                }],
              ),
            ),
          },
          rowImpact: { $ref: "#/components/schemas/DeveloperResetRowImpact" },
          operationGates: {
            $ref: "#/components/schemas/DeveloperOperationGates",
          },
          templateEvidence: {
            $ref: "#/components/schemas/DeveloperResetTemplateEvidence",
          },
          blockers: { type: "array", items: { type: "string" } },
        },
      },
      DeveloperRoomCatalogSummary: {
        type: "object",
        additionalProperties: false,
        required: ["total", "active", "inactive"],
        properties: {
          total: { type: "integer", minimum: 0 },
          active: { type: "integer", minimum: 0 },
          inactive: { type: "integer", minimum: 0 },
        },
      },
      DeveloperRoomTypeCatalogItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "code",
          "displayName",
          "baseOccupancy",
          "maxOccupancy",
          "active",
          "version",
          "roomCount",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          code: { type: "string", minLength: 1 },
          displayName: { type: "string", minLength: 1 },
          baseOccupancy: { type: "integer", minimum: 1 },
          maxOccupancy: { type: "integer", minimum: 1 },
          active: { type: "boolean" },
          version: { type: "integer", minimum: 1 },
          roomCount: { type: "integer", minimum: 0 },
        },
      },
      DeveloperRoomCatalogItem: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "roomNumber",
          "roomTypeId",
          "roomTypeCode",
          "active",
          "version",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          roomNumber: { type: "string", pattern: "^[0-9]{1,20}$" },
          roomTypeId: { type: "string", format: "uuid" },
          roomTypeCode: { type: "string", minLength: 1 },
          active: { type: "boolean" },
          version: { type: "integer", minimum: 1 },
        },
      },
      DeveloperRoomCatalog: {
        type: "object",
        additionalProperties: false,
        required: ["generatedAt", "summary", "roomTypes", "rooms"],
        properties: {
          generatedAt: { type: "string", format: "date-time" },
          summary: { $ref: "#/components/schemas/DeveloperRoomCatalogSummary" },
          roomTypes: {
            type: "array",
            items: {
              $ref: "#/components/schemas/DeveloperRoomTypeCatalogItem",
            },
          },
          rooms: {
            type: "array",
            items: { $ref: "#/components/schemas/DeveloperRoomCatalogItem" },
          },
        },
      },
      DeveloperRoomTypeCapacityPreviewRequest: {
        type: "object",
        additionalProperties: false,
        required: ["baseOccupancy", "maxOccupancy", "expectedVersion"],
        properties: {
          baseOccupancy: { type: "integer", minimum: 1 },
          maxOccupancy: { type: "integer", minimum: 1 },
          expectedVersion: { type: "integer", minimum: 1 },
        },
        description: "baseOccupancy는 maxOccupancy 이하여야 합니다.",
      },
      DeveloperRoomTypeCapacityChangeRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "baseOccupancy",
          "maxOccupancy",
          "expectedVersion",
          "impactFingerprint",
          "reasonCode",
        ],
        properties: {
          baseOccupancy: { type: "integer", minimum: 1 },
          maxOccupancy: { type: "integer", minimum: 1 },
          expectedVersion: { type: "integer", minimum: 1 },
          impactFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
          reasonCode: { type: "string", const: "CAPACITY_POLICY_CHANGE" },
        },
        description:
          "baseOccupancy는 maxOccupancy 이하여야 하며 preview와 모든 값이 같아야 합니다.",
      },
      DeveloperRoomTypeCapacityPreview: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomTypeId",
          "current",
          "proposed",
          "roomCount",
          "activeReservationCount",
          "exceedingActiveReservationCount",
          "reasonCodes",
          "impactFingerprint",
          "evaluatedAt",
          "expiresAt",
        ],
        properties: {
          roomTypeId: { type: "string", format: "uuid" },
          current: {
            type: "object",
            additionalProperties: false,
            required: ["baseOccupancy", "maxOccupancy", "version"],
            properties: {
              baseOccupancy: { type: "integer", minimum: 1 },
              maxOccupancy: { type: "integer", minimum: 1 },
              version: { type: "integer", minimum: 1 },
            },
          },
          proposed: {
            type: "object",
            additionalProperties: false,
            required: ["baseOccupancy", "maxOccupancy"],
            properties: {
              baseOccupancy: { type: "integer", minimum: 1 },
              maxOccupancy: { type: "integer", minimum: 1 },
            },
          },
          roomCount: { type: "integer", minimum: 0 },
          activeReservationCount: { type: "integer", minimum: 0 },
          exceedingActiveReservationCount: { type: "integer", minimum: 0 },
          reasonCodes: {
            type: "array",
            uniqueItems: true,
            items: {
              type: "string",
              enum: ["ROOM_TYPE_CAPACITY_ACTIVE_RESERVATION_CONFLICT"],
            },
          },
          impactFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
          evaluatedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
        },
      },
      DeveloperRoomTypeCapacityChange: {
        type: "object",
        additionalProperties: false,
        required: ["roomType", "effectiveAt"],
        properties: {
          roomType: {
            $ref: "#/components/schemas/DeveloperRoomTypeCatalogItem",
          },
          effectiveAt: { type: "string", format: "date-time" },
        },
      },
      DeveloperRoomCreateRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomNumber",
          "roomTypeId",
          "expectedRoomTypeVersion",
          "reasonCode",
        ],
        properties: {
          roomNumber: { type: "string", pattern: "^[0-9]{1,4}$" },
          roomTypeId: { type: "string", format: "uuid" },
          expectedRoomTypeVersion: { type: "integer", minimum: 1 },
          reasonCode: { type: "string", const: "ROOM_CATALOG_ADD" },
        },
      },
      DeveloperRoomDeactivationPreviewRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: { expectedVersion: { type: "integer", minimum: 1 } },
      },
      DeveloperRoomDeactivationRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "impactFingerprint", "reasonCode"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          impactFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
          reasonCode: { type: "string", const: "ROOM_CATALOG_REMOVE" },
        },
      },
      DeveloperRoomDeactivationPreview: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "currentlyOccupied",
          "activeFutureReservationCount",
          "activeCleaningTargetCount",
          "activeAssignmentCount",
          "activeAttemptCount",
          "activePinChangeLease",
          "unresolvedOperationCount",
          "canDeactivate",
          "reasonCodes",
          "impactFingerprint",
          "evaluatedAt",
          "expiresAt",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          currentlyOccupied: { type: "boolean" },
          activeFutureReservationCount: { type: "integer", minimum: 0 },
          activeCleaningTargetCount: { type: "integer", minimum: 0 },
          activeAssignmentCount: { type: "integer", minimum: 0 },
          activeAttemptCount: { type: "integer", minimum: 0 },
          activePinChangeLease: { type: "boolean" },
          unresolvedOperationCount: { type: "integer", minimum: 0 },
          canDeactivate: { type: "boolean" },
          reasonCodes: {
            type: "array",
            uniqueItems: true,
            items: {
              type: "string",
              enum: [
                "ROOM_CURRENTLY_OCCUPIED",
                "ROOM_ACTIVE_OR_FUTURE_RESERVATION_EXISTS",
                "ROOM_CLEANING_WORKFLOW_ACTIVE",
                "ROOM_PIN_CHANGE_ACTIVE",
                "ROOM_OPERATION_UNRESOLVED",
              ],
            },
          },
          impactFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
          evaluatedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
        },
      },
      DeveloperRoomMutationResult: {
        type: "object",
        additionalProperties: false,
        required: ["room", "summary", "effectiveAt"],
        properties: {
          room: { $ref: "#/components/schemas/DeveloperRoomCatalogItem" },
          summary: { $ref: "#/components/schemas/DeveloperRoomCatalogSummary" },
          roomType: {
            $ref: "#/components/schemas/DeveloperRoomTypeCatalogItem",
          },
          effectiveAt: { type: "string", format: "date-time" },
        },
      },
      RoomReadinessResolution: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "roomStateVersion",
          "evaluatedAt",
          "initialReadinessStatus",
          "fieldReadinessStatus",
          "readinessReasonCodes",
          "allowedActions",
          "activeCleaningTargetIds",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomStateVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740990,
          },
          evaluatedAt: { type: "string", format: "date-time" },
          initialReadinessStatus: {
            type: "string",
            enum: [
              "FIRST_USE_READY",
              "NEEDS_CONFIRMATION",
              "CONFIRMED",
              "NOT_APPLICABLE",
            ],
          },
          fieldReadinessStatus: {
            type: "string",
            enum: ["NOT_APPLICABLE", "NEEDS_CONFIRMATION", "CONFIRMED"],
          },
          readinessReasonCodes: {
            type: "array",
            maxItems: 100,
            uniqueItems: true,
            items: { type: "string", pattern: "^[A-Z][A-Z0-9_]{1,79}$" },
          },
          allowedActions: {
            type: "array",
            maxItems: 100,
            uniqueItems: true,
            items: {
              type: "string",
              enum: [
                "CONFIRM_INITIAL_READINESS",
                "CONFIRM_FIELD_READINESS",
                "CREATE_ADDITIONAL_CLEANING_REQUEST",
                "PROCESS_ACTIVE_CLEANING",
                "RESOLVE_ROOM_BLOCKS",
                "REVIEW_CLEANING_HISTORY",
              ],
            },
          },
          activeCleaningTargetIds: {
            type: "array",
            maxItems: 100,
            uniqueItems: true,
            items: { type: "string", format: "uuid" },
          },
        },
      },
      RoomFieldReadinessRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRoomVersion", "confirmed"],
        properties: {
          expectedRoomVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740990,
          },
          confirmed: { type: "boolean", const: true },
        },
      },
      RoomFieldReadinessReceipt: {
        type: "object",
        additionalProperties: false,
        required: ["roomId", "roomStateVersion", "confirmedAt"],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomStateVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
          confirmedAt: { type: "string", format: "date-time" },
        },
      },
      RoomInitialReadinessRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRoomVersion", "confirmed"],
        properties: {
          expectedRoomVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740990,
          },
          confirmed: { type: "boolean", const: true },
        },
      },
      RoomInitialReadinessReceipt: {
        type: "object",
        additionalProperties: false,
        required: ["roomId", "roomStateVersion", "confirmedAt"],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomStateVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
          confirmedAt: { type: "string", format: "date-time" },
        },
      },
      RoomFixedMemo: {
        type: "object",
        additionalProperties: false,
        required: ["roomId", "memo", "version", "updatedAt"],
        properties: {
          roomId: { type: "string", format: "uuid" },
          memo: { type: ["string", "null"], maxLength: 500 },
          version: { type: "integer", minimum: 0, maximum: 9007199254740991 },
          updatedAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      RoomArrival: {
        type: "object",
        additionalProperties: false,
        description:
          "실제 입실 처리 상태. 예약 일정상 occupied와 독립. LIVE에서만 제공하며 과거·미래 날짜 조회는 null. 지연 등록을 실제 입실/청소 승인으로 간주하지 않음.",
        required: [
          "status",
          "checkInReady",
          "reasonCodes",
          "actualCheckInAt",
          "recordedAt",
        ],
        properties: {
          status: {
            type: "string",
            enum: [
              "NONE",
              "SCHEDULED",
              "CHECKIN_PENDING",
              "CHECKED_IN",
              "ROOM_MOVE_PENDING",
            ],
          },
          checkInReady: {
            type: ["boolean", "null"],
            description:
              "선택한 미입실 예약의 현재 입실 준비. 미래 일자·실제 입실 후·예약 없음은 null.",
          },
          reasonCodes: {
            type: ["array", "null"],
            items: {
              type: "string",
              enum: [
                "OCCUPIED",
                "RESERVATION_CURRENT",
                "CLEANING_REQUIRED",
                "CANDLE_PRESENT",
                "OPERATION_BLOCKED",
                "ROOM_ISSUE_BLOCKED",
                "DATA_UNCONFIRMED",
                "PIN_MISMATCH",
                "CHECKOUT_NOT_COMPLETED",
                "ROOM_INACTIVE",
                "OCCUPANCY_CORRECTION_REQUIRES_REVIEW",
                "STAY_SEGMENT_REQUIRES_REVIEW",
              ],
            },
          },
          actualCheckInAt: { type: ["string", "null"], format: "date-time" },
          actualCheckInSource: {
            type: ["string", "null"],
            enum: [
              "OPERATOR_CONFIRMED",
              "SCHEDULER_PROCESSING_TIME",
              "LEGACY_UNVERIFIED",
              null,
            ],
            description:
              "입실 시각의 근거. 자동 처리 시각은 손님의 실제 도착을 확인한 시각이 아닙니다. 구버전 DB 응답에는 생략될 수 있습니다.",
          },
          actualCheckInRecordedAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "해당 입실 시각의 확인 또는 자동 처리 기록이 저장된 시각. 예약 등록 시각 recordedAt과 구분합니다.",
          },
          recordedAt: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "예약을 서버에 실제 등록한 시각. displayCheckInAt과 별도로 보존.",
          },
        },
      },
      RoomProjection: {
        type: "object",
        additionalProperties: false,
        required: [
          "arrival",
          "id",
          "roomNumber",
          "roomTypeCode",
          "roomTypeName",
          "elevatorZone",
          "dataStatus",
          "stateVersion",
          "serviceDate",
          "projectionMode",
          "detailConditionCodes",
          "evaluatedAt",
          "reservationPhase",
          "serverTime",
          "occupancyStatus",
          "reservationLifecycle",
          "readinessStatus",
          "initialReadinessStatus",
          "primaryDisplayStatus",
          "canonicalPrimaryDisplayStatus",
          "displayStatusOverride",
          "nextReservationId",
          "nextCheckInAt",
          "nextCheckOutAt",
          "displayReservationId",
          "displayCheckInAt",
          "displayCheckOutAt",
          "displayGuestCount",
          "displayBaseOccupancy",
          "blockingReasonCodes",
          "readinessReasonCodes",
          "occupied",
          "cleaningRequired",
          "candleCount",
          "pinSyncStatus",
          "allocationBlocked",
          "allocationReady",
          "reasonCodes",
        ],
        properties: {
          arrival: {
            anyOf: [{ $ref: "#/components/schemas/RoomArrival" }, {
              type: "null",
            }],
          },
          id: { type: "string", format: "uuid", description: "불변 객실 ID" },
          roomNumber: {
            type: "string",
            description: "사용자에게 표시하는 안정적인 객실 번호",
          },
          roomTypeCode: {
            type: "string",
            description: "타입 표시명이 바뀌어도 유지되는 객실 타입 코드",
          },
          roomTypeName: {
            type: "string",
            description: "현재 객실 타입 표시명",
          },
          elevatorZone: {
            type: ["string", "null"],
            enum: ["A", "B", "C", null],
            description: "엘리베이터 구역",
          },
          dataStatus: {
            type: "string",
            enum: ["verified", "verification_required"],
            description: "객실 기준정보 확인 상태",
          },
          stateVersion: {
            type: "integer",
            minimum: 1,
            description:
              "후속 객실 변경 command에서 expectedVersion으로 사용할 CAS version",
          },
          serviceDate: {
            type: "string",
            format: "date",
            description: "요청 또는 서버 기본값으로 확정된 Asia/Seoul 영업일",
          },
          projectionMode: {
            $ref: "#/components/schemas/RoomProjectionMode",
          },
          detailConditionCodes: {
            type: "array",
            uniqueItems: true,
            items: { $ref: "#/components/schemas/RoomDetailConditionCode" },
            description:
              "해당 평가 시점에 성립하는 관리자 객실 현황 상세 조건 목록",
          },
          evaluatedAt: {
            type: "string",
            format: "date-time",
            description:
              "선택한 영업일 규칙에 따라 객실 상태 판정에 사용한 RFC 3339 timestamp",
          },
          reservationPhase: {
            type: "string",
            enum: ["none", "upcoming", "current"],
            description:
              "evaluatedAt 기준 예약 일정 축. current는 checkInAt <= evaluatedAt < checkOutAt, upcoming은 아직 시작하지 않은 active 예약, none은 현재·향후 active 예약이 없음을 뜻합니다.",
          },
          serverTime: {
            type: "string",
            format: "date-time",
            description:
              "응답을 계산한 실제 서버 snapshot timestamp입니다. 오늘 LIVE projection에서는 evaluatedAt과 같고 과거·미래 조회에서는 다를 수 있습니다.",
          },
          occupancyStatus: {
            $ref: "#/components/schemas/RoomOccupancyStatus",
          },
          reservationLifecycle: {
            $ref: "#/components/schemas/RoomReservationLifecycle",
          },
          readinessStatus: {
            $ref: "#/components/schemas/RoomReadinessStatus",
          },
          primaryDisplayStatus: {
            $ref: "#/components/schemas/RoomPrimaryDisplayStatus",
          },
          canonicalPrimaryDisplayStatus: {
            $ref: "#/components/schemas/RoomPrimaryDisplayStatus",
            description:
              "점유·예약·운영 차단·readiness 원장으로 계산한 override 적용 전 표시 분류입니다.",
          },
          initialReadinessStatus: {
            type: ["string", "null"],
            enum: [
              "FIRST_USE_READY",
              "NEEDS_CONFIRMATION",
              "CONFIRMED",
              "NOT_APPLICABLE",
              null,
            ],
            description:
              "현재 객실의 청결 근거. FIRST_USE_READY는 미사용 객실, NEEDS_CONFIRMATION은 관리자 현장 확인 대상, CONFIRMED는 확인 완료입니다. 다른 입실 조건은 allocationReady와 arrival.checkInReady에서 확인하세요. 과거·미래 조회는 null입니다.",
          },
          displayStatusOverride: {
            oneOf: [
              { $ref: "#/components/schemas/RoomPrimaryDisplayStatus" },
              { type: "null" },
            ],
            description:
              "관리자가 강제 지정한 표시/운영 분류입니다. null이면 override가 없으며 실제 점유·예약·readiness·bookability를 변경하지 않습니다.",
          },
          nextReservationId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "evaluatedAt 뒤 가장 이른 future active 예약 ID. 현재 예약 자체는 포함하지 않습니다.",
          },
          nextCheckInAt: {
            type: ["string", "null"],
            format: "date-time",
          },
          nextCheckOutAt: {
            type: ["string", "null"],
            format: "date-time",
          },
          displayReservationId: {
            type: ["string", "null"],
            format: "uuid",
            description:
              "선택 시점의 현재 예약 또는 다음 예약 중 객실 카드에 표시할 예약 ID",
          },
          displayCheckInAt: {
            type: ["string", "null"],
            format: "date-time",
          },
          displayCheckOutAt: {
            type: ["string", "null"],
            format: "date-time",
          },
          displayGuestCount: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "표시 예약의 투숙 인원. 고객 식별정보는 포함하지 않습니다.",
          },
          displayBaseOccupancy: {
            type: "integer",
            minimum: 1,
            description:
              "현재 객실 타입의 기준 인원. 표시 예약이 있으면 EXTRA_GUESTS 계산에 사용합니다.",
          },
          blockingReasonCodes: {
            type: "array",
            items: { $ref: "#/components/schemas/RoomBlockingReasonCode" },
            description:
              "청소·점유·예약 임박과 분리된 현재 운영/입실 차단 사유입니다.",
          },
          readinessReasonCodes: {
            type: "array",
            items: { $ref: "#/components/schemas/RoomReadinessReasonCode" },
            description:
              "readinessStatus의 근거입니다. PIN 경고는 current check-in일 때만 여기에 나타납니다.",
          },
          occupied: {
            type: "boolean",
            description:
              "evaluatedAt이 canonical non-retired stay segment의 [startsAt,endsAt) 안에 있는지 여부. null end는 명시 종료 전까지 점유입니다.",
          },
          cleaningRequired: {
            type: "boolean",
            description:
              "evaluatedAt 기준 현재 활성화된 청소 의무 존재 여부. 미래 예약의 준비 의무만으로 true가 되지 않습니다.",
          },
          candleCount: {
            type: "integer",
            minimum: 0,
            description: "evaluatedAt 기준 촛불 수량",
          },
          pinSyncStatus: {
            type: "string",
            enum: ["verified", "mismatch", "unconfigured"],
            description:
              "객실 PIN 동기화 경고 상태. PIN 원문은 포함하지 않으며 mismatch/unconfigured만으로 예약 등록을 막지 않습니다. 실제 체크인과 PIN 접근은 verified 전까지 차단됩니다.",
          },
          allocationBlocked: {
            type: "boolean",
            description:
              "운영 차단·배정 차단 이슈·촛불·기준정보 오류 같은 객실 문제 사유 존재 여부. 점유와 청소만으로 true가 되지 않습니다.",
          },
          allocationReady: {
            type: "boolean",
            description:
              "점유·청소·객실 문제와 current-check-in readiness 경고를 모두 통과했는지 여부",
          },
          reasonCodes: {
            type: "array",
            items: { $ref: "#/components/schemas/RoomReasonCode" },
            description:
              "allocationReady=false의 근거 목록. UI 대표 상태로 덮어쓰지 않습니다.",
          },
        },
      },
      RoomMasterDataRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomTypeId",
          "elevatorZone",
          "dataStatus",
          "expectedVersion",
          "reasonCode",
        ],
        properties: {
          roomTypeId: { type: "string", format: "uuid" },
          elevatorZone: {
            type: ["string", "null"],
            enum: ["A", "B", "C", null],
          },
          dataStatus: {
            type: "string",
            enum: ["verified", "verification_required"],
          },
          dataStatusReason: {
            type: ["string", "null"],
            minLength: 2,
            maxLength: 200,
            description:
              "verification_required일 때 필요한 운영 사유. 앞뒤 공백은 제거됩니다.",
          },
          expectedVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
        },
      },
      RoomOperationDecisionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRoomVersion", "reasonCode"],
        properties: {
          expectedRoomVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
        },
      },
      RoomOccupancyCorrectionRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "reservationId",
          "occupied",
          "effectiveAt",
          "expectedRoomVersion",
          "reasonCode",
        ],
        properties: {
          reservationId: { type: "string", format: "uuid" },
          occupied: { type: "boolean" },
          effectiveAt: {
            type: "string",
            format: "date-time",
            description: "현재 또는 과거의 실제 점유 경계 시각",
          },
          expectedRoomVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
        },
      },
      RoomDisplayStatusOverrideRequest: {
        type: "object",
        additionalProperties: false,
        required: ["targetStatus", "expectedRoomVersion", "reasonCode"],
        properties: {
          targetStatus: {
            oneOf: [
              { $ref: "#/components/schemas/RoomPrimaryDisplayStatus" },
              { type: "null" },
            ],
            description: "강제 표시 분류. null은 현재 override 해제입니다.",
          },
          expectedRoomVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
        },
      },
      RoomOperationBlockRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRoomVersion", "reasonCode"],
        properties: {
          expectedRoomVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      RoomOperationBlockStatus: {
        type: "string",
        enum: ["scheduled", "active", "expired"],
      },
      RoomOperationBlock: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "reasonCode",
          "startsAt",
          "endsAt",
          "status",
          "createdAt",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: ["string", "null"], format: "date-time" },
          status: { $ref: "#/components/schemas/RoomOperationBlockStatus" },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      RoomOperationBlocksEnvelope: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "roomStateVersion",
          "evaluatedAt",
          "items",
          "hasMore",
          "nextCursor",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomStateVersion: { type: "integer", minimum: 1 },
          evaluatedAt: { type: "string", format: "date-time" },
          items: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/RoomOperationBlock" },
          },
          hasMore: { type: "boolean" },
          nextCursor: { type: ["string", "null"], maxLength: 1024 },
        },
      },
      RoomCandleItem: {
        type: "object",
        additionalProperties: false,
        required: ["roomId", "roomNumber", "count", "roomStateVersion"],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomNumber: { type: "string", minLength: 1 },
          count: { type: "integer", minimum: 0, maximum: 2147483647 },
          roomStateVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
        },
      },
      RoomCandlePage: {
        type: "object",
        additionalProperties: false,
        required: ["items", "nextCursor"],
        properties: {
          items: {
            type: "array",
            maxItems: 50,
            items: { $ref: "#/components/schemas/RoomCandleItem" },
          },
          nextCursor: {
            anyOf: [{ type: "string", format: "uuid" }, { type: "null" }],
          },
        },
      },
      RoomCandleRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRoomVersion", "reasonCode", "count"],
        properties: {
          expectedRoomVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
          count: { type: "integer", minimum: 0, maximum: 2147483647 },
          physicallyVerified: { type: "boolean", default: false },
        },
      },
      RoomIssueRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedRoomVersion",
          "reasonCode",
          "category",
          "severity",
          "blocksGuestAssignment",
        ],
        properties: {
          expectedRoomVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
          category: { type: "string", pattern: "^[A-Z0-9_]{2,80}$" },
          severity: { type: "string", enum: ["info", "warning", "critical"] },
          blocksGuestAssignment: { type: "boolean" },
          description: {
            type: "string",
            maxLength: 500,
            description:
              "선택적 운영 설명. 전화번호·이메일은 허용하지 않습니다.",
          },
        },
      },
      RoomIssue: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "category",
          "severity",
          "blocksGuestAssignment",
          "description",
          "status",
          "reportedAt",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          category: { type: "string", pattern: "^[A-Z0-9_]{2,80}$" },
          severity: { type: "string", enum: ["info", "warning", "critical"] },
          blocksGuestAssignment: { type: "boolean" },
          description: { type: ["string", "null"], maxLength: 500 },
          status: { type: "string", enum: ["open"] },
          reportedAt: { type: "string", format: "date-time" },
        },
      },
      RegisteredReportEvidence: {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "photoId",
          "readState",
          "retentionPolicy",
          "retentionStartsAt",
          "expiresAt",
          "purgedAt",
          "mediaAvailability",
        ],
        "properties": {
          "photoId": {
            "type": "string",
            "format": "uuid",
          },
          "readState": {
            "type": "string",
            "enum": [
              "available",
              "expired",
              "purged",
              "unavailable",
            ],
          },
          "retentionPolicy": {
            "type": "string",
            "enum": [
              "legacy_upload",
              "cleaning_submission",
              "room_issue",
              "complaint",
              "interruption",
              "sync_conflict",
              "mixed",
              "orphan",
            ],
          },
          "retentionStartsAt": {
            "type": [
              "string",
              "null",
            ],
            "format": "date-time",
          },
          "expiresAt": {
            "type": [
              "string",
              "null",
            ],
            "format": "date-time",
          },
          "purgedAt": {
            "type": [
              "string",
              "null",
            ],
            "format": "date-time",
          },
          "mediaAvailability": {
            "type": "string",
            "enum": [
              "available",
              "purged",
              "unavailable",
            ],
          },
        },
      },
      RegisteredRoomReport: {
        description:
          "kind=room_issue의 status는 open/resolved입니다. kind=bomb_room의 reported는 제출에 미봉인, pending은 제출 봉인 후 판정 대기, approved/rejected는 기존 검수 흐름에서 기록된 폭탄방 판정입니다. 조회 API는 판정을 수행하지 않습니다. sealedSubmissionId는 폭탄방의 최초 봉인 제출에만 연결되며 room_issue는 null입니다.",
        "type": "object",
        "additionalProperties": false,
        "required": [
          "id",
          "attemptId",
          "kind",
          "memo",
          "reportedAt",
          "status",
          "sealedSubmissionId",
          "evidence",
        ],
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid",
          },
          "attemptId": {
            "type": "string",
            "format": "uuid",
          },
          "kind": {
            "type": "string",
            "enum": [
              "room_issue",
              "bomb_room",
            ],
          },
          "memo": {
            "type": "string",
            "minLength": 1,
            "maxLength": 500,
          },
          "reportedAt": {
            "type": "string",
            "format": "date-time",
          },
          "status": {
            "type": "string",
            "enum": [
              "open",
              "resolved",
              "reported",
              "pending",
              "approved",
              "rejected",
            ],
          },
          "sealedSubmissionId": {
            "type": [
              "string",
              "null",
            ],
            "format": "uuid",
          },
          "evidence": {
            "type": "array",
            "minItems": 1,
            "maxItems": 20,
            "items": {
              "$ref": "#/components/schemas/RegisteredReportEvidence",
            },
          },
        },
      },
      RoomReportsEnvelope: {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "roomId",
          "roomStateVersion",
          "evaluatedAt",
          "items",
          "hasMore",
          "nextCursor",
        ],
        "properties": {
          "roomId": {
            "type": "string",
            "format": "uuid",
          },
          "roomStateVersion": {
            "type": "integer",
            "minimum": 1,
          },
          "evaluatedAt": {
            "type": "string",
            "format": "date-time",
          },
          "items": {
            "type": "array",
            "maxItems": 10,
            "items": {
              "$ref": "#/components/schemas/RegisteredRoomReport",
            },
          },
          "hasMore": {
            "type": "boolean",
          },
          "nextCursor": {
            "type": [
              "string",
              "null",
            ],
            "maxLength": 1024,
          },
        },
      },
      RoomIssuesEnvelope: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "roomStateVersion",
          "evaluatedAt",
          "items",
          "hasMore",
          "nextCursor",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomStateVersion: { type: "integer", minimum: 1 },
          evaluatedAt: { type: "string", format: "date-time" },
          items: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/RoomIssue" },
          },
          hasMore: { type: "boolean" },
          nextCursor: { type: ["string", "null"], maxLength: 1024 },
        },
      },
      RoomEventSource: {
        type: "string",
        enum: ["room_command", "occupancy"],
      },
      RoomEventCategory: {
        type: "string",
        enum: [
          "room_configuration",
          "room_block",
          "room_issue",
          "room_candle",
          "room_pin",
          "occupancy",
        ],
      },
      RoomEventType: {
        type: "string",
        enum: [
          "room.field_readiness_confirmed",
          "room.ready_corrected",
          "room.master_data_changed",
          "room.create_block",
          "room.release_block",
          "room.set_candle_count",
          "room.report_issue",
          "room.resolve_issue",
          "room.record_pin_sync",
          "room.pin_change_prepared",
          "room.pin_change_confirmed",
          "room.pin_mismatch_resolved",
          "scheduled_check_in",
          "manual_checkout",
          "scheduled_checkout",
          "occupancy_resumed",
          "occupancy_correction",
        ],
      },
      RoomEventSummary: {
        type: "object",
        additionalProperties: false,
        properties: {
          roomStateVersion: { type: "integer", minimum: 1 },
          confirmedAt: { type: "string", format: "date-time" },
          cancelledCleaningCount: { type: "integer", minimum: 0, maximum: 100 },
          releasedOperationBlockCount: {
            type: "integer",
            minimum: 0,
            maximum: 100,
          },
          resolvedRoomIssueCount: { type: "integer", minimum: 0, maximum: 100 },
          candlesCleared: { type: "boolean" },
          roomTypeId: { type: "string", format: "uuid" },
          elevatorZone: {
            type: ["string", "null"],
            enum: ["A", "B", "C", null],
          },
          dataStatus: {
            type: "string",
            enum: ["verified", "verification_required"],
          },
          stateVersion: { type: "integer", minimum: 1 },
          blockId: { type: "string", format: "uuid" },
          startsAt: { type: "string", format: "date-time" },
          endsAt: { type: ["string", "null"], format: "date-time" },
          active: { type: "boolean" },
          candleEventId: { type: "string", format: "uuid" },
          count: { type: "integer", minimum: 0 },
          issueId: { type: "string", format: "uuid" },
          category: { type: "string" },
          severity: { type: "string", enum: ["info", "warning", "critical"] },
          blocksGuestAssignment: { type: "boolean" },
          status: { type: "string" },
          pinSyncEventId: { type: "string", format: "uuid" },
          syncStatus: {
            type: "string",
            enum: ["verified", "mismatch", "unconfigured"],
          },
          pinVersion: { type: ["integer", "null"], minimum: 1 },
          occupiedBefore: { type: ["boolean", "null"] },
          occupiedAfter: { type: "boolean" },
        },
      },
      RoomEvent: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "eventKey",
          "source",
          "category",
          "eventType",
          "actorProfileId",
          "actorDisplayName",
          "entityId",
          "reasonCode",
          "effectiveAt",
          "recordedAt",
          "reservationId",
          "summary",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          eventKey: {
            type: "string",
            pattern:
              "^(?:room_command|occupancy):[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
          },
          source: { $ref: "#/components/schemas/RoomEventSource" },
          category: { $ref: "#/components/schemas/RoomEventCategory" },
          eventType: { $ref: "#/components/schemas/RoomEventType" },
          actorProfileId: { type: ["string", "null"], format: "uuid" },
          actorDisplayName: { type: ["string", "null"] },
          entityId: { type: "string", format: "uuid" },
          reasonCode: { type: ["string", "null"] },
          effectiveAt: { type: "string", format: "date-time" },
          recordedAt: { type: "string", format: "date-time" },
          reservationId: { type: ["string", "null"], format: "uuid" },
          summary: { $ref: "#/components/schemas/RoomEventSummary" },
        },
      },
      RoomEventsEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["roomId", "roomStateVersion", "evaluatedAt", "items"],
        properties: {
          roomId: { type: "string", format: "uuid" },
          roomStateVersion: { type: "integer", minimum: 1 },
          evaluatedAt: { type: "string", format: "date-time" },
          items: {
            type: "array",
            maxItems: 50,
            items: { $ref: "#/components/schemas/RoomEvent" },
          },
        },
      },
      RoomPinSyncRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedRoomVersion", "reasonCode", "syncStatus"],
        properties: {
          expectedRoomVersion: { type: "integer", minimum: 1 },
          reasonCode: { $ref: "#/components/schemas/RoomCommandReasonCode" },
          syncStatus: {
            type: "string",
            enum: ["verified", "mismatch", "unconfigured"],
          },
          pinVersion: { type: ["integer", "null"], minimum: 1 },
        },
        description:
          "PIN 원문·door code·credential·provider secret은 요청할 수 없습니다.",
      },
      RoomPinChangePrepareRequest: {
        type: "object",
        additionalProperties: false,
        required: ["pinDigits", "expectedPinVersion", "reasonCode"],
        properties: {
          pinDigits: {
            type: "string",
            minLength: 1,
            maxLength: 128,
            writeOnly: true,
            description:
              "선행 0과 원문을 보존하는 문자열. 숙박 유형별 길이/숫자 제한 없음. 공백만 있는 값, 제어문자, 잘못된 Unicode를 거절하며 UTF-8 128바이트 이하. roomNumber 접두사는 서버가 추가합니다.",
          },
          expectedPinVersion: { type: "integer", minimum: 0 },
          reasonCode: {
            type: "string",
            enum: [
              "ADMIN_INITIAL_PIN",
              "ADMIN_PHYSICAL_CHANGE",
              "MAID_CLEANING_CHANGE",
              "ACTUAL_PIN_REENTRY",
            ],
            description:
              "현재 PIN version 0에서 ADMIN_PHYSICAL_CHANGE는 서버가 ADMIN_INITIAL_PIN으로 정규화합니다. 그 밖의 사유와 maid/re-entry 계약은 그대로 검증합니다.",
          },
          assignmentId: {
            type: "string",
            format: "uuid",
            description: "maid에게 현재 통보된 assignment ID",
          },
          attemptId: {
            type: "string",
            format: "uuid",
            description: "동일 assignment의 현재 in_progress attempt ID",
          },
          accessLeaseId: {
            type: "string",
            format: "uuid",
            description:
              "maid에게 발급된 현재 pinVersion의 unrevoked authoritative PIN access lease ID",
          },
        },
        description:
          "admin은 work binding을 생략하며 maid는 assignmentId/attemptId/accessLeaseId를 모두 보내야 합니다.",
      },
      RoomPinChangeFinishRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedPinVersion"],
        properties: { expectedPinVersion: { type: "integer", minimum: 0 } },
      },
      RoomPinBootstrapRequest: {
        type: "object",
        additionalProperties: false,
        properties: {
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 25,
            default: 20,
            description: "한 command에서 초기화할 최대 객실 수",
          },
        },
      },
      RoomPinBootstrapResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "initializedRoomIds",
          "skippedRoomIds",
          "initializedCount",
          "skippedCount",
          "remainingCount",
          "completedAt",
          "generatedPins",
        ],
        properties: {
          initializedRoomIds: {
            type: "array",
            maxItems: 25,
            items: { type: "string", format: "uuid" },
            description:
              "이 batch transaction에서 신규 PIN 원장 전체가 확정된 객실 ID",
          },
          skippedRoomIds: {
            type: "array",
            maxItems: 25,
            items: { type: "string", format: "uuid" },
            description:
              "기존 current PIN 또는 미해결 물리 변경을 보존해 의도적으로 건너뛴 객실 ID",
          },
          initializedCount: { type: "integer", minimum: 0, maximum: 25 },
          skippedCount: { type: "integer", minimum: 0, maximum: 25 },
          remainingCount: { type: "integer", minimum: 0 },
          completedAt: { type: "string", format: "date-time" },
          generatedPins: {
            type: "array",
            maxItems: 25,
            items: { $ref: "#/components/schemas/RoomPinReveal" },
            description:
              "관리자에게만 30초 동안 표시할 generated credential. initializedRoomIds와 같은 객실 집합이며 순서는 보장하지 않습니다.",
          },
        },
        description:
          "generatedPins 외에는 PIN, ciphertext 또는 provider 정보가 없는 원자적 초기화 결과입니다. generatedPins는 no-store 응답 전용이며 DB receipt에는 포함되지 않고, DB validation 실패는 성공 응답의 skipped가 아니며 전체 batch가 rollback됩니다.",
      },
      RoomPinBootstrapEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["bootstrap"],
        properties: {
          bootstrap: { $ref: "#/components/schemas/RoomPinBootstrapResult" },
        },
      },
      GeneratedRoomPinConfirmRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedPinVersion"],
        properties: {
          expectedPinVersion: { type: "integer", minimum: 1 },
        },
      },
      GeneratedRoomPinConfirmation: {
        type: "object",
        additionalProperties: false,
        required: ["roomId", "pinVersion", "status", "confirmedAt"],
        properties: {
          roomId: { type: "string", format: "uuid" },
          pinVersion: { type: "integer", minimum: 1 },
          status: { type: "string", enum: ["verified"] },
          confirmedAt: { type: "string", format: "date-time" },
        },
      },
      GeneratedRoomPinConfirmationEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["confirmation"],
        properties: {
          confirmation: {
            $ref: "#/components/schemas/GeneratedRoomPinConfirmation",
          },
        },
      },
      RoomPinChangeResult: {
        type: "object",
        additionalProperties: false,
        required: ["leaseId", "roomId", "status"],
        properties: {
          leaseId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          currentPinVersion: { type: "integer", minimum: 0 },
          proposedPinVersion: { type: "integer", minimum: 1 },
          pinVersion: { type: "integer", minimum: 1 },
          accessLeaseId: {
            type: "string",
            format: "uuid",
            description:
              "maid confirm 시 기존 권한 lease를 새 pinVersion으로 원자 재발급한 ID. admin 응답에는 없습니다.",
          },
          status: {
            type: "string",
            enum: ["prepared", "confirmed", "rolled_back"],
          },
          expiresAt: { type: "string", format: "date-time" },
          confirmedAt: { type: "string", format: "date-time" },
          resolvedAt: { type: "string", format: "date-time" },
        },
      },
      RoomPinChangeEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["change"],
        properties: {
          change: { $ref: "#/components/schemas/RoomPinChangeResult" },
        },
      },
      RoomPinRevealRequest: {
        type: "object",
        additionalProperties: false,
        properties: {
          assignmentId: { type: "string", format: "uuid" },
          attemptId: { type: "string", format: "uuid", deprecated: true },
          accessLeaseId: { type: "string", format: "uuid", deprecated: true },
        },
        description:
          "admin은 빈 객체, maid는 exact current/notified assignmentId를 전송합니다. attemptId/accessLeaseId는 이전 클라이언트 호환 입력이며 PIN 공개 권한으로 사용하지 않습니다.",
      },
      RoomPinReveal: {
        type: "object",
        additionalProperties: false,
        required: [
          "roomId",
          "credential",
          "pinVersion",
          "clearAfterSeconds",
          "expiresAt",
        ],
        properties: {
          roomId: { type: "string", format: "uuid" },
          credential: {
            type: "string",
            minLength: 3,
            maxLength: 161,
            readOnly: true,
            description:
              "일시 표시 전용 plaintext. clipboard/cache/offline/persistent storage 금지.",
          },
          pinVersion: { type: "integer", minimum: 1 },
          clearAfterSeconds: {
            type: "integer",
            minimum: 1,
            maximum: 30,
            description:
              "응답 시점에 남은 lease TTL(최대 30초). 클라이언트는 이 값과 expiresAt 중 더 이른 시점에 plaintext를 제거합니다.",
          },
          expiresAt: { type: "string", format: "date-time" },
        },
      },
      RoomPinRevealEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["pin"],
        properties: { pin: { $ref: "#/components/schemas/RoomPinReveal" } },
      },
      RoomCommandReasonCode: {
        type: "string",
        pattern: "^[A-Z0-9_]{2,80}$",
        description: "감사 이력에 남는 소스 제어 가능한 안정적 사유 코드",
      },
      RoomOperationResult: {
        type: "object",
        additionalProperties: false,
        required: ["entityId", "roomId", "roomStateVersion", "recordedAt"],
        properties: {
          entityId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          roomStateVersion: { type: "integer", minimum: 1 },
          recordedAt: { type: "string", format: "date-time" },
        },
      },
      RoomOccupancyCorrection: {
        type: "object",
        additionalProperties: false,
        required: [
          "correctionId",
          "roomId",
          "reservationId",
          "occupied",
          "effectiveAt",
          "roomStateVersion",
          "recordedAt",
        ],
        properties: {
          correctionId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          reservationId: { type: "string", format: "uuid" },
          occupied: { type: "boolean" },
          effectiveAt: { type: "string", format: "date-time" },
          roomStateVersion: { type: "integer", minimum: 1 },
          recordedAt: { type: "string", format: "date-time" },
        },
      },
      RoomDisplayStatusOverride: {
        type: "object",
        additionalProperties: false,
        required: [
          "overrideId",
          "roomId",
          "targetStatus",
          "roomStateVersion",
          "recordedAt",
        ],
        properties: {
          overrideId: { type: "string", format: "uuid" },
          roomId: { type: "string", format: "uuid" },
          targetStatus: {
            oneOf: [
              { $ref: "#/components/schemas/RoomPrimaryDisplayStatus" },
              { type: "null" },
            ],
          },
          roomStateVersion: { type: "integer", minimum: 1 },
          recordedAt: { type: "string", format: "date-time" },
        },
      },
      ComplaintCategory: {
        type: "string",
        enum: [
          "cleanliness_general",
          "bathroom_cleanliness",
          "bedding_quality",
          "trash_not_removed",
          "amenity_missing",
          "damage_or_loss",
          "odor_or_smoke",
          "access_or_handover",
        ],
      },
      ComplaintFinding: {
        type: "string",
        enum: ["confirmed", "unverifiable", "false"],
      },
      ComplaintStatus: {
        type: "string",
        enum: [
          "received",
          "under_review",
          "decided",
          "acknowledged",
          "appealed",
          "closed",
        ],
      },
      ComplaintDecision: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "complaintId",
          "decisionVersion",
          "decisionKind",
          "priorDecisionId",
          "finding",
          "reworkRequired",
          "decidedAt",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          complaintId: { type: "string", format: "uuid" },
          decisionVersion: { type: "integer", minimum: 1 },
          decisionKind: { type: "string", enum: ["initial", "correction"] },
          priorDecisionId: { type: ["string", "null"], format: "uuid" },
          finding: { $ref: "#/components/schemas/ComplaintFinding" },
          penaltyScore: {
            type: "integer",
            minimum: 0,
            maximum: 10,
            description:
              "관리자에게만 제공하는 평가 점수입니다. 메이드의 목록·상세·응답·이력에서는 생략하며 급여(payroll)를 자동 차감하지 않습니다.",
          },
          reworkRequired: { type: "boolean" },
          decidedAt: { type: "string", format: "date-time" },
        },
      },
      RoomPinRecoveryEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["recovery"],
        properties: {
          recovery: {
            type: "object",
            additionalProperties: false,
            required: [
              "roomId",
              "pinVersion",
              "pinSyncStatus",
              "recoveryState",
              "allowedActions",
            ],
            properties: {
              roomId: { type: "string", format: "uuid" },
              pinVersion: {
                type: "integer",
                minimum: 0,
                maximum: 9007199254740991,
              },
              pinSyncStatus: {
                type: "string",
                enum: ["verified", "mismatch", "unconfigured"],
              },
              recoveryState: {
                type: "string",
                enum: [
                  "unconfigured",
                  "generated_pending",
                  "change_pending",
                  "change_expired",
                  "sheet_pending",
                  "verified",
                  "unresolved",
                ],
              },
              allowedActions: {
                type: "array",
                maxItems: 1,
                items: {
                  type: "string",
                  enum: [
                    "initial_register",
                    "confirm_generated",
                    "resume_change",
                    "resolve_expired",
                    "confirm_sheet",
                  ],
                },
              },
            },
          },
        },
      },
      ConfirmSheetRoomPinRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedPinVersion", "observedPin"],
        properties: {
          expectedPinVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
          observedPin: {
            type: "string",
            minLength: 1,
            maxLength: 128,
            writeOnly: true,
            description:
              "현장에서 확인한 PIN 부분만 입력합니다. 앞자리 0과 공백을 보존하며, 공백만 있는 값과 제어문자는 거부합니다. UTF-8 최대 128바이트입니다.",
          },
        },
      },
      SheetRoomPinConfirmationEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["confirmation"],
        properties: {
          confirmation: {
            type: "object",
            additionalProperties: false,
            required: ["roomId", "pinVersion", "pinSyncStatus"],
            properties: {
              roomId: { type: "string", format: "uuid" },
              pinVersion: {
                type: "integer",
                minimum: 1,
                maximum: 9007199254740991,
              },
              pinSyncStatus: { type: "string", const: "verified" },
            },
          },
        },
      },
      CurrentBrowserPushSubscription: {
        type: "object",
        additionalProperties: false,
        required: ["endpoint", "expirationTime", "keys"],
        properties: {
          endpoint: {
            type: "string",
            format: "uri",
            minLength: 1,
            maxLength: 4096,
            pattern: "^https://",
            description:
              "브라우저가 발급한 opaque capability URL. 저장·로그·응답에서는 원문이 노출되지 않습니다.",
          },
          expirationTime: {
            type: ["integer", "null"],
            minimum: 0,
            description:
              "PushSubscription expirationTime epoch milliseconds. null 또는 서버 현재보다 미래만 허용합니다.",
          },
          keys: {
            type: "object",
            additionalProperties: false,
            required: ["p256dh", "auth"],
            properties: {
              p256dh: {
                type: "string",
                minLength: 1,
                maxLength: 256,
                description:
                  "padding 없는 canonical base64url 65-byte uncompressed P-256 public point",
              },
              auth: {
                type: "string",
                minLength: 1,
                maxLength: 128,
                description:
                  "padding 없는 canonical base64url 16-byte auth secret",
              },
            },
          },
        },
      },
      CurrentDeviceTestPushRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "subscription"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1, maximum: 2147483647 },
          subscription: {
            $ref: "#/components/schemas/CurrentBrowserPushSubscription",
          },
        },
      },
      CurrentDeviceTestPushEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["testPush"],
        properties: {
          testPush: {
            type: "object",
            additionalProperties: false,
            required: ["id", "status", "requestedAt"],
            properties: {
              id: { type: "string", format: "uuid" },
              status: {
                type: "string",
                enum: [
                  "queued",
                  "processing",
                  "provider_accepted",
                  "registration_expired",
                  "provider_failed",
                  "outcome_unknown",
                ],
              },
              requestedAt: { type: "string", format: "date-time" },
            },
          },
        },
      },
      WebPushSubscriptionRegisterRequest: {
        type: "object",
        additionalProperties: false,
        required: ["bindingProof", "subscription"],
        properties: {
          bindingProof: {
            type: "string",
            minLength: 1,
            maxLength: 2048,
            description:
              "동일 session에서 config endpoint가 발급한 opaque proof. 만료·변조·타 actor/session·removed version은 거부됩니다.",
          },
          subscription: {
            $ref: "#/components/schemas/CurrentBrowserPushSubscription",
          },
          expectedCurrent: {
            type: "object",
            additionalProperties: false,
            required: ["subscriptionId", "version"],
            properties: {
              subscriptionId: { type: "string", format: "uuid" },
              version: { type: "integer", minimum: 1 },
            },
          },
        },
      },
      WebPushSubscriptionRetireRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: { expectedVersion: { type: "integer", minimum: 1 } },
      },
      WebPushSubscription: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "version",
          "status",
          "createdAt",
          "updatedAt",
          "retiredAt",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          version: { type: "integer", minimum: 1 },
          status: { type: "string", enum: ["active", "retired"] },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
          retiredAt: { type: ["string", "null"], format: "date-time" },
        },
        description:
          "endpoint, host/path, key, cipher/nonce/tag, digest, session/device 정보를 포함하지 않는 공개 projection.",
      },
      WebPushSubscriptionEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["subscription"],
        properties: {
          subscription: { $ref: "#/components/schemas/WebPushSubscription" },
        },
      },
      Notification: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "category",
          "title",
          "body",
          "roomId",
          "cleaningTargetId",
          "deepLink",
          "groupId",
          "requiresAction",
          "readAt",
          "resolvedAt",
          "occurredAt",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          category: { type: "string", minLength: 1 },
          title: { type: "string", minLength: 1 },
          body: { type: "string", minLength: 1 },
          roomId: { type: ["string", "null"], format: "uuid" },
          cleaningTargetId: { type: ["string", "null"], format: "uuid" },
          deepLink: {
            oneOf: [{
              type: "object",
              additionalProperties: false,
              required: ["kind", "entityId"],
              properties: {
                kind: {
                  type: "string",
                  enum: [
                    "cleaningTarget",
                    "assignmentRequest",
                    "submission",
                    "complaintCase",
                    "payrollCycle",
                    "payrollProfile",
                    "availabilityRequest",
                  ],
                },
                entityId: { type: "string", format: "uuid" },
              },
            }, { type: "null" }],
          },
          groupId: { type: ["string", "null"], format: "uuid" },
          requiresAction: { type: "boolean" },
          readAt: { type: ["string", "null"], format: "date-time" },
          resolvedAt: { type: ["string", "null"], format: "date-time" },
          occurredAt: { type: "string", format: "date-time" },
        },
        description:
          "본인 알림의 안전한 projection. typed 알림은 허용된 deepLink와 비민감 UUID groupId만 추가하며 recipientProfileId, dedupeKey, groupKey, provenance와 내부 actor/session은 포함하지 않습니다.",
      },
      NotificationEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["notification"],
        properties: {
          notification: { $ref: "#/components/schemas/Notification" },
        },
      },
      NotificationListEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["notifications", "nextCursor"],
        properties: {
          notifications: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/Notification" },
          },
          nextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
          },
        },
      },
      ComplaintMaidResponse: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "complaintId",
          "decisionId",
          "maidProfileId",
          "responseType",
          "appealReasonCode",
          "respondedAt",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          complaintId: { type: "string", format: "uuid" },
          decisionId: { type: "string", format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          responseType: { type: "string", enum: ["acknowledged", "appealed"] },
          appealReasonCode: {
            type: ["string", "null"],
            enum: [
              "work_completed_as_required",
              "evidence_misinterpreted",
              "not_responsible",
              "timeline_mismatch",
              null,
            ],
          },
          respondedAt: { type: "string", format: "date-time" },
        },
      },
      Complaint: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "roomId",
          "cleaningTargetId",
          "cleaningAttemptId",
          "submissionId",
          "inspectionDecisionId",
          "originalEarningId",
          "maidProfileId",
          "category",
          "status",
          "version",
          "currentDecisionId",
          "firstDecidedAt",
          "responseDeadline",
          "receivedAt",
          "updatedAt",
          "currentDecision",
          "maidResponse",
          "reworkDecision",
        ],
        properties: {
          id: { type: "string", format: "uuid" },
          roomId: { type: ["string", "null"], format: "uuid" },
          cleaningTargetId: { type: ["string", "null"], format: "uuid" },
          cleaningAttemptId: { type: ["string", "null"], format: "uuid" },
          submissionId: { type: ["string", "null"], format: "uuid" },
          inspectionDecisionId: { type: ["string", "null"], format: "uuid" },
          originalEarningId: { type: ["string", "null"], format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          category: {
            oneOf: [
              { $ref: "#/components/schemas/ComplaintCategory" },
              { type: "string", const: "manual_penalty" },
            ],
          },
          reason: {
            type: "string",
            minLength: 1,
            maxLength: 500,
            description: "직접 등록한 벌점의 사유입니다.",
          },
          status: { $ref: "#/components/schemas/ComplaintStatus" },
          version: { type: "integer", minimum: 1 },
          currentDecisionId: { type: ["string", "null"], format: "uuid" },
          firstDecidedAt: { type: ["string", "null"], format: "date-time" },
          responseDeadline: {
            type: ["string", "null"],
            format: "date-time",
            description:
              "관리자 주의 알림 기준 시각입니다. 이 시각이 지나도 메이드의 최초 응답 권한은 만료되지 않습니다.",
          },
          receivedAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
          currentDecision: {
            oneOf: [
              { $ref: "#/components/schemas/ComplaintDecision" },
              {
                type: "null",
              },
            ],
          },
          maidResponse: {
            oneOf: [
              { $ref: "#/components/schemas/ComplaintMaidResponse" },
              {
                type: "null",
              },
            ],
          },
          reworkDecision: {
            oneOf: [
              { $ref: "#/components/schemas/ComplaintReworkDecision" },
              { type: "null" },
            ],
          },
          administrativeCloseEligibleReasonCode: {
            $ref: "#/components/schemas/ComplaintAdministrativeCloseReason",
            description:
              "현재 관리자 종결 대상인 사건의 업무 관리자 조회에만 표시됩니다.",
          },
          administrativeClosure: {
            type: "object",
            additionalProperties: false,
            required: ["reasonCode", "occurredAt"],
            description: "미응답 관리자 종결이 기록된 사건에 표시됩니다.",
            properties: {
              reasonCode: {
                $ref: "#/components/schemas/ComplaintAdministrativeCloseReason",
              },
              occurredAt: { type: "string", format: "date-time" },
              actorProfileId: {
                type: "string",
                format: "uuid",
                description:
                  "업무 관리자 조회에 표시되는 실제 종결 처리자입니다.",
              },
            },
          },
        },
      },
      ComplaintReworkDecision: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["view", "sameMaid", "sourceDecisionIsCurrent"],
            properties: {
              view: { const: "originalMaid", type: "string" },
              sameMaid: { type: "boolean" },
              sourceDecisionIsCurrent: { type: "boolean" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: [
              "view",
              "id",
              "reworkCleaningTargetId",
              "compensationAmount",
              "currency",
              "sourceDecisionIsCurrent",
            ],
            properties: {
              view: { const: "assigneeMaid", type: "string" },
              id: { type: "string", format: "uuid" },
              reworkCleaningTargetId: { type: "string", format: "uuid" },
              compensationAmount: { type: "integer", minimum: 0 },
              currency: { const: "KRW", type: "string" },
              sourceDecisionIsCurrent: { type: "boolean" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: [
              "view",
              "id",
              "complaintId",
              "sourceComplaintDecisionId",
              "currentComplaintDecisionId",
              "sourceDecisionIsCurrent",
              "originalCleaningTargetId",
              "reworkCleaningTargetId",
              "originalMaidProfileId",
              "assigneeMaidProfileId",
              "sameMaid",
              "originalBaseFeeSnapshot",
              "compensationAmount",
              "currency",
              "sourceCaseVersion",
              "decisionVersion",
              "decidedAt",
            ],
            properties: {
              view: { const: "admin", type: "string" },
              id: { type: "string", format: "uuid" },
              complaintId: { type: "string", format: "uuid" },
              sourceComplaintDecisionId: { type: "string", format: "uuid" },
              currentComplaintDecisionId: { type: "string", format: "uuid" },
              sourceDecisionIsCurrent: { type: "boolean" },
              originalCleaningTargetId: { type: "string", format: "uuid" },
              reworkCleaningTargetId: { type: "string", format: "uuid" },
              originalMaidProfileId: { type: "string", format: "uuid" },
              assigneeMaidProfileId: { type: "string", format: "uuid" },
              sameMaid: { type: "boolean" },
              originalBaseFeeSnapshot: { type: "integer", minimum: 0 },
              compensationAmount: { type: "integer", minimum: 0 },
              currency: { const: "KRW", type: "string" },
              sourceCaseVersion: { type: "integer", minimum: 1 },
              decisionVersion: { const: 1, type: "integer" },
              decidedAt: { type: "string", format: "date-time" },
            },
          },
        ],
      },
      ComplaintSourcePage: {
        type: "object",
        additionalProperties: false,
        required: ["items", "nextAfterDecisionId"],
        properties: {
          items: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "inspectionDecisionId",
                "submissionId",
                "roomId",
                "roomNumber",
                "maidProfileId",
                "workDate",
                "inspectionOutcome",
                "sourceKind",
                "decidedAt",
              ],
              properties: {
                inspectionDecisionId: uuid,
                submissionId: uuid,
                roomId: uuid,
                roomNumber: { type: "string" },
                maidProfileId: uuid,
                workDate: date,
                inspectionOutcome: {
                  type: "string",
                  enum: ["approved", "rejected"],
                },
                sourceKind: {
                  type: "string",
                  enum: ["original", "inspection_reclean", "complaint_reclean"],
                },
                decidedAt: { type: "string", format: "date-time" },
              },
            },
          },
          nextAfterDecisionId: { type: ["string", "null"], format: "uuid" },
        },
      },
      ManualMaidPenaltyRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "maidProfileId",
          "penaltyScore",
          "reason",
          "expectedVersion",
        ],
        properties: {
          maidProfileId: { type: "string", format: "uuid" },
          penaltyScore: { type: "integer", minimum: 0, maximum: 10 },
          reason: { type: "string", minLength: 1, maxLength: 500 },
          expectedVersion: { type: "integer", const: 0 },
        },
      },
      ComplaintCreateRequest: {
        type: "object",
        additionalProperties: false,
        required: ["originalEarningId", "category", "expectedVersion"],
        properties: {
          originalEarningId: uuid,
          category: { $ref: "#/components/schemas/ComplaintCategory" },
          expectedVersion: { const: 0, type: "integer" },
        },
      },
      InspectedComplaintCreateRequest: {
        type: "object",
        additionalProperties: false,
        required: ["inspectionDecisionId", "category", "expectedVersion"],
        properties: {
          inspectionDecisionId: uuid,
          category: { $ref: "#/components/schemas/ComplaintCategory" },
          expectedVersion: { const: 0, type: "integer" },
        },
      },
      ComplaintCasRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: { expectedVersion: { type: "integer", minimum: 1 } },
      },
      ComplaintAdministrativeCloseReason: {
        type: "string",
        enum: ["MAID_INACTIVE", "MAID_DEPARTED"],
      },
      ComplaintAdministrativeCloseRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "reasonCode"],
        properties: {
          expectedVersion: {
            type: "integer",
            minimum: 1,
            maximum: 9007199254740991,
          },
          reasonCode: {
            $ref: "#/components/schemas/ComplaintAdministrativeCloseReason",
          },
        },
      },
      ComplaintDecisionRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedVersion",
          "finding",
          "penaltyScore",
          "reworkRequired",
        ],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          finding: { $ref: "#/components/schemas/ComplaintFinding" },
          penaltyScore: { type: "integer", minimum: 0, maximum: 10 },
          reworkRequired: { type: "boolean" },
        },
      },
      ComplaintReworkRequest: {
        type: "object",
        additionalProperties: false,
        required: [
          "expectedVersion",
          "complaintDecisionId",
          "assigneeMaidProfileId",
          "compensationAmount",
        ],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          complaintDecisionId: { type: "string", format: "uuid" },
          assigneeMaidProfileId: { type: "string", format: "uuid" },
          compensationAmount: { type: "integer", minimum: 0 },
        },
      },
      ComplaintResponseRequest: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["expectedVersion", "responseType"],
            properties: {
              expectedVersion: { type: "integer", minimum: 1 },
              responseType: { const: "acknowledged", type: "string" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["expectedVersion", "responseType", "appealReasonCode"],
            properties: {
              expectedVersion: { type: "integer", minimum: 1 },
              responseType: { const: "appealed", type: "string" },
              appealReasonCode: {
                type: "string",
                enum: [
                  "work_completed_as_required",
                  "evidence_misinterpreted",
                  "not_responsible",
                  "timeline_mismatch",
                ],
              },
            },
          },
        ],
      },
      ComplaintEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["complaint"],
        properties: { complaint: { $ref: "#/components/schemas/Complaint" } },
      },
      ComplaintReworkEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["complaint", "reworkDecision", "assignment"],
        properties: {
          complaint: { $ref: "#/components/schemas/Complaint" },
          reworkDecision: {
            $ref: "#/components/schemas/ComplaintReworkDecision",
          },
          assignment: {
            type: "object",
            additionalProperties: false,
            required: [
              "id",
              "cleaningTargetId",
              "maidProfileId",
              "sequenceNumber",
              "revision",
              "serviceDate",
              "availableFrom",
              "dueAt",
            ],
            properties: {
              id: { type: "string", format: "uuid" },
              cleaningTargetId: { type: "string", format: "uuid" },
              maidProfileId: { type: "string", format: "uuid" },
              sequenceNumber: { type: "integer", minimum: 1 },
              revision: { type: "integer", minimum: 1 },
              serviceDate: { type: "string", format: "date" },
              availableFrom: { type: "string", format: "date-time" },
              dueAt: { type: ["string", "null"], format: "date-time" },
            },
          },
        },
      },
      ComplaintListEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["complaints", "nextCursor"],
        properties: {
          complaints: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/Complaint" },
          },
          nextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
          },
        },
      },
      ComplaintHistoryEvent: {
        type: "object",
        additionalProperties: false,
        required: [
          "eventId",
          "eventType",
          "toStatus",
          "caseVersion",
          "occurredAt",
        ],
        properties: {
          reason: {
            type: "string",
            minLength: 1,
            maxLength: 500,
            description: "직접 등록한 벌점의 최초 접수 사유입니다.",
          },
          eventId: { type: "integer", minimum: 1 },
          eventType: {
            type: "string",
            enum: [
              "received",
              "review_started",
              "decided",
              "acknowledged",
              "appealed",
              "closed",
              "corrected",
              "rework_materialized",
            ],
          },
          fromStatus: {
            type: "string",
            enum: [
              "received",
              "under_review",
              "decided",
              "acknowledged",
              "appealed",
              "closed",
            ],
          },
          toStatus: { $ref: "#/components/schemas/ComplaintStatus" },
          caseVersion: { type: "integer", minimum: 1 },
          occurredAt: { type: "string", format: "date-time" },
          decision: { $ref: "#/components/schemas/ComplaintDecision" },
          maidResponse: { $ref: "#/components/schemas/ComplaintMaidResponse" },
          compensationDecisionId: { type: "string", format: "uuid" },
          administrativeCloseReasonCode: {
            $ref: "#/components/schemas/ComplaintAdministrativeCloseReason",
            description: "미응답 사건의 관리자 종결 이벤트에 표시됩니다.",
          },
          actorProfileId: {
            type: "string",
            format: "uuid",
            description:
              "업무 관리자가 조회한 관리자 종결 이벤트의 실제 처리자입니다.",
          },
        },
      },
      ComplaintHistoryEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["events", "nextCursor"],
        properties: {
          events: {
            type: "array",
            maxItems: 100,
            items: { $ref: "#/components/schemas/ComplaintHistoryEvent" },
          },
          nextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
          },
        },
      },

      PayrollStatus: {
        type: "string",
        enum: ["open", "paying", "check", "paid"],
        description:
          "지급 상태 enum은 유지합니다. offset-settled는 별도 boolean projection입니다.",
      },
      PayrollItem: {
        type: "object",
        additionalProperties: false,
        required: ["earningId", "earnedOn", "amount", "alreadyClaimed"],
        properties: {
          earningId: { type: "string", format: "uuid" },
          earnedOn: {
            type: "string",
            format: "date",
            description: "현장 완료 KST 날짜",
          },
          amount: { type: "integer", minimum: 1 },
          alreadyClaimed: {
            type: "boolean",
            description: "이미 이 OPEN cycle item에 편입된 확정 수익 여부",
          },
        },
      },
      PayrollLateEarning: {
        type: "object",
        additionalProperties: false,
        required: ["earningId", "earnedOn", "amount"],
        properties: {
          earningId: { type: "string", format: "uuid" },
          earnedOn: { type: "string", format: "date" },
          amount: { type: "integer", minimum: 1 },
        },
        description:
          "PAYING/CHECK/PAID snapshot 잠금 뒤 확정되어 현재 lockedAmount에는 포함되지 않은 수익입니다.",
      },
      PayrollCycle: {
        type: "object",
        additionalProperties: false,
        required: [
          "cycleId",
          "maidProfileId",
          "weekStart",
          "status",
          "version",
          "lockedAmount",
          "paymentStartedAt",
          "itemCount",
          "totalAmount",
          "items",
          "itemsNextCursor",
          "lateEarningCount",
          "lateEarningAmount",
          "lateEarnings",
          "lateEarningsNextCursor",
          "offsetSettled",
          "adjustmentAmount",
          "carryInAmount",
          "carryOutAmount",
          "payableAmount",
          "adjustmentCount",
          "paymentAttemptId",
          "paymentAttemptNumber",
          "paidAt",
          "checkReasonCode",
          "lastReopenReasonCode",
        ],
        properties: {
          cycleId: { type: ["string", "null"], format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          weekStart: { type: "string", format: "date" },
          status: { $ref: "#/components/schemas/PayrollStatus" },
          version: { type: "integer", minimum: 0 },
          lockedAmount: {
            type: ["integer", "null"],
            minimum: 1,
            description:
              "PAYING 시작 시 고정된 금액. late earnings를 포함해 다시 계산하지 않습니다.",
          },
          paymentStartedAt: { type: ["string", "null"], format: "date-time" },
          itemCount: { type: "integer", minimum: 0 },
          accrualAmount: {
            type: ["integer", "null"],
            minimum: 0,
            description:
              "선택 주차 귀속 승인 수익 합계. 지급 잠금 금액과 별도입니다.",
          },
          expectedAmount: {
            type: ["integer", "null"],
            minimum: 0,
            description:
              "승인 수익과 통보된 유상 청소 예상액. 반려·재청소·취소는 제외합니다.",
          },
          performerAccrualAmount: {
            type: "integer",
            minimum: 0,
            description:
              "실제 완료 주차에 현재 담당자에게 귀속되는 청소 수익(KRW). 청소비 정정·반전을 포함합니다.",
          },
          performerExpectedAmount: {
            type: "integer",
            minimum: 0,
            description:
              "현재 담당자의 귀속 청소 수익과 미승인 유상 업무 예상액의 합계(KRW). 지급 주차의 실제 차액은 payableAmount에 반영합니다.",
          },
          pendingAmount: {
            type: ["integer", "null"],
            minimum: 0,
            description: "검수 대기 제출의 고정 단가 합계",
          },
          pendingCount: { type: ["integer", "null"], minimum: 0 },
          totalAmount: {
            type: "integer",
            minimum: 0,
            description:
              "OPEN이면 현재 편입 가능한 확정 수익 합계, PAYING 이후에는 lockedAmount 합계",
          },
          items: {
            type: "array",
            maxItems: 10,
            items: { $ref: "#/components/schemas/PayrollItem" },
          },
          itemsNextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
            description:
              "items preview가 더 있으면 동일 actor/week/maid/items scope의 opaque continuation",
          },
          lateEarningCount: { type: "integer", minimum: 0 },
          lateEarningAmount: {
            type: "integer",
            minimum: 0,
            description: "현재 lockedAmount와 분리된 늦은 확정 수익 합계",
          },
          lateEarnings: {
            type: "array",
            maxItems: 10,
            items: { $ref: "#/components/schemas/PayrollLateEarning" },
          },
          lateEarningsNextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
            description:
              "lateEarnings preview가 더 있으면 별도 opaque continuation",
          },
          offsetSettled: {
            type: "boolean",
            description:
              "0원 이하 상계가 완료되어 경제적으로 동결된 OPEN cycle 여부",
          },
          adjustmentAmount: {
            type: "integer",
            description: "이번 cycle의 signed adjustment 합계",
          },
          carryInAmount: {
            type: "integer",
            maximum: 0,
            description: "이전 주차 residual의 signed 차감액",
          },
          carryOutAmount: {
            type: "integer",
            maximum: 0,
            description: "다음 주차로 넘긴 signed residual. 없으면 0",
          },
          payableAmount: {
            type: "integer",
            description: "earning + adjustment + carry-in의 signed net",
          },
          adjustmentCount: { type: "integer", minimum: 0 },
          paymentAttemptId: { type: ["string", "null"], format: "uuid" },
          paymentAttemptNumber: { type: ["integer", "null"], minimum: 1 },
          paidAt: { type: ["string", "null"], format: "date-time" },
          checkReasonCode: {
            type: ["string", "null"],
            enum: ["TRANSFER_RESULT_UNCERTAIN", null],
          },
          lastReopenReasonCode: {
            type: ["string", "null"],
            enum: ["NO_TRANSFER_CONFIRMED", null],
          },
        },
      },
      PayrollStartRequest: {
        type: "object",
        additionalProperties: false,
        required: ["maidProfileId", "weekStart", "expectedVersion"],
        properties: {
          maidProfileId: { type: "string", format: "uuid" },
          weekStart: { type: "string", format: "date" },
          expectedVersion: { type: "integer", minimum: 0 },
        },
        description:
          "금액과 earning ID는 서버가 계산하므로 입력할 수 없습니다.",
      },
      ManualPayrollAdditionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["maidProfileId", "weekStart", "amount", "reason"],
        properties: {
          maidProfileId: uuid,
          weekStart: {
            type: "string",
            format: "date",
            description: "한국 시간 월요일",
          },
          amount: { type: "integer", minimum: 1, maximum: 2147483647 },
          reason: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
      ManualPayrollAdditionEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["addition"],
        properties: {
          addition: {
            type: "object",
            additionalProperties: false,
            required: [
              "id",
              "maidProfileId",
              "weekStart",
              "amount",
              "reason",
              "availableWeekStart",
            ],
            properties: {
              id: uuid,
              maidProfileId: uuid,
              weekStart: { type: "string", format: "date" },
              amount: { type: "integer", minimum: 1, maximum: 2147483647 },
              reason: { type: "string" },
              availableWeekStart: { type: "string", format: "date" },
            },
          },
        },
      },
      PayrollAdjustmentReason: {
        type: "string",
        enum: [
          "earning_correction",
          "adjustment_correction",
          "earning_reversal",
          "adjustment_reversal",
          "late_earning_carry",
          "performer_transfer_out",
          "performer_transfer_in",
          "MANUAL_PAYROLL_ADDITION",
        ],
      },
      PayrollAdjustmentEntry: {
        type: "object",
        additionalProperties: false,
        required: [
          "adjustmentId",
          "availableWeekStart",
          "amount",
          "reasonCode",
          "alreadyClaimed",
        ],
        properties: {
          adjustmentId: { type: "string", format: "uuid" },
          availableWeekStart: { type: "string", format: "date" },
          amount: { type: "integer" },
          reasonCode: { $ref: "#/components/schemas/PayrollAdjustmentReason" },
          reason: {
            type: "string",
            description:
              "관리자 전용 추가 급여 지급 사유. 메이드 본인 조회 시 생략합니다.",
          },
          weekStart: {
            type: "string",
            format: "date",
            description: "원 대상 주차",
          },
          paidWeekStart: {
            type: ["string", "null"],
            format: "date",
            description: "실제 지급 처리된 주차, 미지급이면 null",
          },
          alreadyClaimed: { type: "boolean" },
        },
      },
      PayrollAdjustment: {
        type: "object",
        // OpenAPI 3.1 conditionals preserve the root XOR and the concrete
        // PayrollAdjustment model used by existing generated clients.
        not: {
          anyOf: [
            { required: ["rootEarningId", "manualAdditionId"] },
            {
              not: {
                anyOf: [{ required: ["rootEarningId"] }, {
                  required: ["manualAdditionId"],
                }],
              },
            },
          ],
        },
        additionalProperties: false,
        required: [
          "adjustmentId",
          "maidProfileId",
          "bookVersion",
          "availableWeekStart",
          "amount",
          "currency",
          "reasonCode",
          "alreadyClaimed",
          "createdAt",
        ],
        properties: {
          adjustmentId: { type: "string", format: "uuid" },
          maidProfileId: { type: "string", format: "uuid" },
          bookVersion: { type: "integer", minimum: 1 },
          availableWeekStart: { type: "string", format: "date" },
          amount: { type: "integer" },
          currency: { const: "KRW" },
          reasonCode: { $ref: "#/components/schemas/PayrollAdjustmentReason" },
          manualAdditionId: { type: "string", format: "uuid" },
          rootEarningId: { type: "string", format: "uuid" },
          correctionOfEarningId: { type: "string", format: "uuid" },
          correctionOfAdjustmentId: { type: "string", format: "uuid" },
          reversalOfEarningId: { type: "string", format: "uuid" },
          reversalOfAdjustmentId: { type: "string", format: "uuid" },
          lateCarriedEarningId: { type: "string", format: "uuid" },
          alreadyClaimed: { type: "boolean" },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      PayrollCorrectionRequest: {
        oneOf: [
          { $ref: "#/components/schemas/PayrollEarningCorrectionRequest" },
          { $ref: "#/components/schemas/PayrollAdjustmentCorrectionRequest" },
        ],
      },
      PayrollEarningCorrectionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["sourceEarningId", "amount", "expectedVersion"],
        properties: {
          sourceEarningId: { type: "string", format: "uuid" },
          amount: { type: "integer", not: { const: 0 } },
          expectedVersion: { type: "integer", minimum: 0 },
        },
      },
      PayrollAdjustmentCorrectionRequest: {
        type: "object",
        additionalProperties: false,
        required: ["sourceAdjustmentId", "amount", "expectedVersion"],
        properties: {
          sourceAdjustmentId: { type: "string", format: "uuid" },
          amount: { type: "integer", not: { const: 0 } },
          expectedVersion: { type: "integer", minimum: 0 },
        },
      },
      PayrollReversalRequest: {
        oneOf: [
          { $ref: "#/components/schemas/PayrollEarningReversalRequest" },
          { $ref: "#/components/schemas/PayrollAdjustmentReversalRequest" },
        ],
      },
      PayrollEarningReversalRequest: {
        type: "object",
        additionalProperties: false,
        required: ["sourceEarningId", "expectedVersion"],
        properties: {
          sourceEarningId: { type: "string", format: "uuid" },
          expectedVersion: { type: "integer", minimum: 0 },
        },
      },
      PayrollAdjustmentReversalRequest: {
        type: "object",
        additionalProperties: false,
        required: ["sourceAdjustmentId", "expectedVersion"],
        properties: {
          sourceAdjustmentId: { type: "string", format: "uuid" },
          expectedVersion: { type: "integer", minimum: 0 },
        },
      },
      PayrollLateCarryRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: { expectedVersion: { type: "integer", minimum: 0 } },
      },
      PayrollPaymentCheckRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "reasonCode"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          reasonCode: { const: "TRANSFER_RESULT_UNCERTAIN" },
        },
      },
      PayrollPaymentPaidRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "paymentMethod", "providerReferenceId"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          paymentMethod: { const: "bank_transfer" },
          providerReferenceId: {
            type: "string",
            minLength: 8,
            maxLength: 64,
            pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$",
            description:
              "ASCII letter와 digit을 각각 포함하고 7자리 연속 숫자·URL-like 문자열을 금지합니다. 응답에서는 uppercase canonical 값입니다.",
          },
        },
      },
      PayrollPaymentReopenRequest: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "reasonCode"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          reasonCode: { const: "NO_TRANSFER_CONFIRMED" },
        },
      },
      PayrollPaymentResult: {
        type: "object",
        additionalProperties: false,
        required: [
          "paymentResultId",
          "paymentAttemptId",
          "payrollCycleId",
          "resultType",
          "beforeStatus",
          "afterStatus",
          "cycleVersion",
          "lockedAmount",
          "occurredAt",
        ],
        properties: {
          paymentResultId: { type: "string", format: "uuid" },
          paymentAttemptId: { type: "string", format: "uuid" },
          payrollCycleId: { type: "string", format: "uuid" },
          resultType: { type: "string", enum: ["check", "paid", "reopened"] },
          beforeStatus: { type: "string", enum: ["paying", "check"] },
          afterStatus: { type: "string", enum: ["check", "paid", "open"] },
          cycleVersion: { type: "integer", minimum: 1 },
          lockedAmount: {
            type: "integer",
            minimum: 1,
            description:
              "attempt 시작 시 서버가 잠근 전액 snapshot. CHECK/reopen에서는 지급액을 뜻하지 않으며 client 입력이 아닙니다.",
          },
          paymentMethod: { type: "string", const: "bank_transfer" },
          providerReferenceId: {
            type: "string",
            minLength: 8,
            maxLength: 64,
            readOnly: true,
            description:
              "admin command result 전용 canonical reference. maid/developer/audit/notification에는 노출되지 않습니다.",
          },
          reasonCode: {
            type: "string",
            enum: ["TRANSFER_RESULT_UNCERTAIN", "NO_TRANSFER_CONFIRMED"],
          },
          occurredAt: {
            type: "string",
            format: "date-time",
            description: "서버 기록 시각",
          },
        },
      },
      PayrollPaymentResultEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["paymentResult"],
        properties: {
          paymentResult: { $ref: "#/components/schemas/PayrollPaymentResult" },
        },
      },
      PayrollListEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["payroll", "nextCursor"],
        properties: {
          payroll: {
            type: "array",
            maxItems: 10,
            items: { $ref: "#/components/schemas/PayrollCycle" },
          },
          nextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
            description: "admin-all cycle keyset의 opaque continuation",
          },
        },
      },
      PayrollEntriesEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "entries", "nextCursor"],
        properties: {
          kind: {
            type: "string",
            enum: ["items", "lateEarnings", "adjustments"],
          },
          entries: {
            type: "array",
            maxItems: 50,
            items: {
              oneOf: [
                { $ref: "#/components/schemas/PayrollItem" },
                { $ref: "#/components/schemas/PayrollLateEarning" },
                { $ref: "#/components/schemas/PayrollAdjustmentEntry" },
              ],
            },
          },
          nextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
          },
        },
      },
      PayrollCycleEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["payroll"],
        properties: {
          payroll: { $ref: "#/components/schemas/PayrollCycle" },
        },
      },
      PayrollWorkSummary: {
        type: "object",
        additionalProperties: false,
        required: [
          "cycleId",
          "cycleStatus",
          "cycleVersion",
          "accrualAmount",
          "expectedAmount",
          "performerAccrualAmount",
          "performerExpectedAmount",
          "pendingAmount",
          "pendingCount",
          "totalAmount",
          "lateEarningAmount",
          "adjustmentAmount",
          "carryInAmount",
          "carryOutAmount",
          "payableAmount",
          "offsetSettled",
          "lockedAmount",
        ],
        properties: {
          cycleId: { type: ["string", "null"], format: "uuid" },
          cycleStatus: { $ref: "#/components/schemas/PayrollStatus" },
          cycleVersion: payrollWorkAmount,
          accrualAmount: payrollWorkAmount,
          expectedAmount: payrollWorkAmount,
          performerAccrualAmount: {
            type: ["integer", "null"],
            minimum: 0,
            description:
              "원 수행 주차의 현재 담당자 기준 확정 청소 수익(KRW). 이전 DB 버전에서는 null.",
          },
          performerExpectedAmount: {
            type: ["integer", "null"],
            minimum: 0,
            description:
              "현재 담당자의 청소 수익과 미승인 유상 업무 예상액(KRW). 이전 DB 버전에서는 null.",
          },
          pendingAmount: payrollWorkAmount,
          pendingCount: payrollWorkAmount,
          totalAmount: payrollWorkAmount,
          lateEarningAmount: payrollWorkAmount,
          adjustmentAmount: payrollWorkSignedAmount,
          carryInAmount: payrollWorkSignedAmount,
          carryOutAmount: payrollWorkSignedAmount,
          payableAmount: payrollWorkSignedAmount,
          offsetSettled: { type: "boolean" },
          lockedAmount: { ...payrollWorkAmount, type: ["integer", "null"] },
        },
      },
      PayrollWorkEarning: {
        type: "object",
        additionalProperties: false,
        required: [
          ...payrollWorkCommonRequired,
          "earningId",
          "earnedOn",
          "earningSource",
          "baseAmount",
          "bombRoomBonus",
          "totalAmount",
          "itemContributionAmount",
          "lateContributionAmount",
          "alreadyClaimed",
          "lateCarried",
        ],
        properties: {
          ...payrollWorkCommon,
          earningId: { type: "string", format: "uuid" },
          earnedOn: { type: "string", format: "date" },
          earningSource: { type: "string", enum: ["cleaning", "compensation"] },
          baseAmount: payrollWorkAmount,
          bombRoomBonus: payrollWorkAmount,
          totalAmount: payrollWorkAmount,
          itemContributionAmount: payrollWorkAmount,
          lateContributionAmount: payrollWorkAmount,
          alreadyClaimed: {
            type: "boolean",
            description:
              "payroll item membership를 뜻하며 실제 송금 완료 표시가 아닙니다.",
          },
          lateCarried: { type: "boolean" },
        },
      },
      PayrollWorkWorkflow: {
        type: "object",
        additionalProperties: false,
        required: [
          ...payrollWorkCommonRequired,
          "earningId",
          "baseAmount",
          "bombRoomBonus",
          "totalAmount",
          "expectedContributionAmount",
          "pendingContributionAmount",
          "includedInPendingCount",
          "expectedBaseContributionAmount",
          "expectedBombContributionAmount",
        ],
        properties: {
          ...payrollWorkCommon,
          earningId: { type: "null" },
          baseAmount: { type: "null" },
          bombRoomBonus: { type: "null" },
          totalAmount: { type: "null" },
          expectedContributionAmount: payrollWorkAmount,
          pendingContributionAmount: payrollWorkAmount,
          includedInPendingCount: { type: "boolean" },
          expectedBaseContributionAmount: payrollWorkAmount,
          expectedBombContributionAmount: payrollWorkAmount,
        },
      },
      PayrollWorkDetailsEnvelope: {
        type: "object",
        additionalProperties: false,
        required: [
          "weekStart",
          "maidProfileId",
          "kind",
          "summary",
          "entries",
          "nextCursor",
        ],
        properties: {
          weekStart: { type: "string", format: "date" },
          maidProfileId: { type: "string", format: "uuid" },
          kind: { type: "string", enum: ["earnings", "workflow"] },
          summary: { $ref: "#/components/schemas/PayrollWorkSummary" },
          entries: {
            type: "array",
            maxItems: 50,
            items: {
              oneOf: [{ $ref: "#/components/schemas/PayrollWorkEarning" }, {
                $ref: "#/components/schemas/PayrollWorkWorkflow",
              }],
            },
          },
          nextCursor: {
            type: ["string", "null"],
            minLength: 1,
            maxLength: 1024,
          },
        },
      },
      PayrollAdjustmentBook: {
        type: "object",
        additionalProperties: false,
        required: ["maidProfileId", "weekStart", "currentBookVersion"],
        properties: {
          maidProfileId: { type: "string", format: "uuid" },
          weekStart: { type: "string", format: "date" },
          currentBookVersion: {
            type: "integer",
            minimum: 0,
            maximum: 9007199254740991,
            description:
              "메이드 전역 원장의 최신 CAS 버전. 과거 조정 row 생성 버전이나 주차별 버전이 아닙니다.",
          },
        },
      },
      PayrollAdjustmentBookEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["adjustmentBook"],
        properties: {
          adjustmentBook: {
            $ref: "#/components/schemas/PayrollAdjustmentBook",
          },
        },
      },
      PayrollAdjustmentEnvelope: {
        type: "object",
        additionalProperties: false,
        required: ["adjustment"],
        properties: {
          adjustment: { $ref: "#/components/schemas/PayrollAdjustment" },
        },
      },
    },
  },
} as const;

// Authentication availability is independent of domain-specific 503 contracts.
for (const [path, item] of Object.entries(openApiDocument.paths)) {
  for (const [method, raw] of Object.entries(item)) {
    if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
    const operation = raw as unknown as {
      security?: Array<Record<string, unknown>>;
      tags?: string[];
      responses: Record<string, {
        description?: string;
        headers?: Record<string, unknown>;
      }>;
    };
    if (!operation.security?.some((security) => "bearerAuth" in security)) {
      continue;
    }
    // Match the router's separate limited identity paths, not broad UI tags:
    // photo content uses ordinary auth; upload/slots/status use limited identity.
    if (
      path.startsWith("/v1/limited/") || path === "/v1/offline-events" ||
      (path === "/v1/attempts/{attemptId}/submissions" && method === "post") ||
      (operation.tags?.includes("Photos") &&
        path !== "/v1/photos/{photoId}/content" &&
        path !== "/v1/photos/{photoId}/thumbnail")
    ) {
      continue;
    }
    const existing = operation.responses["503"];
    if (existing?.headers?.["Cache-Control"]) continue;
    const unavailable = {
      ...(existing ?? {
        ...errorResponse,
        description:
          "공통 인증 조회 불가 시 AUTH_CONTEXT_UNAVAILABLE. 401과 구분하며 자동 로그아웃하지 않고 재시도합니다.",
      }),
      headers: { ...existing?.headers, "Cache-Control": noStoreHeader },
    };
    Object.assign(item, {
      [method]: {
        ...operation,
        responses: { ...operation.responses, "503": unavailable },
      },
    });
  }
}

function roomIdParameter(): Record<string, unknown> {
  return {
    name: "roomId",
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
    description: "불변 객실 ID",
  };
}

function roomEntityIdParameter(
  name: "blockId" | "issueId" | "leaseId",
  description: string,
): Record<string, unknown> {
  return {
    name,
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
    description,
  };
}

function roomReadResponses(): Record<string, unknown> {
  return {
    "200": {
      description: "객실 운영 projection",
      headers: { "Cache-Control": noStoreHeader },
      content: {
        "application/json": {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["room"],
            properties: {
              room: { $ref: "#/components/schemas/RoomProjection" },
            },
          },
        },
      },
    },
    "400": errorResponse,
    "401": errorResponse,
    "403": errorResponse,
    "404": errorResponse,
    "500": errorResponse,
  };
}

function roomFixedMemoOperation(write: boolean): Record<string, unknown> {
  return {
    tags: ["Rooms"],
    operationId: write ? "setRoomFixedMemo" : "getRoomFixedMemo",
    summary: write ? "객실 고정 메모 수정·비우기" : "객실 고정 메모 조회",
    description:
      "#551 개발 후보·운영 미반영. 관리자 수정/현재 통보 배정 메이드 조회. 500 UTF-16자, null은 비우기, 독립 메모 버전 CAS. 개인정보·PIN·링크 금지. 자동 배정 없음.",
    security: [{ bearerAuth: [] }],
    "x-required-roles": write ? ["admin"] : ["admin", "maid"],
    parameters: [roomIdParameter(), ...(write ? [idempotencyHeader] : [])],
    ...(write
      ? {
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["memo", "expectedVersion"],
                properties: {
                  memo: { type: ["string", "null"], maxLength: 500 },
                  expectedVersion: {
                    type: "integer",
                    minimum: 0,
                    maximum: 9007199254740990,
                  },
                },
              },
            },
          },
        },
      }
      : {}),
    responses: {
      "200": {
        description: "객실 고정 메모",
        headers: { "Cache-Control": noStoreHeader },
        content: {
          "application/json": {
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["fixedMemo"],
              properties: {
                fixedMemo: { $ref: "#/components/schemas/RoomFixedMemo" },
              },
            },
          },
        },
      },
      "400": errorResponse,
      "401": errorResponse,
      "403": errorResponse,
      "404": errorResponse,
      "409": errorResponse,
      "500": errorResponse,
      "503": errorResponse,
    },
  };
}

function roomMutationOperation(
  operationId: string,
  summary: string,
  requestSchema: string,
  responseKey:
    | "room"
    | "operation"
    | "correction"
    | "statusOverride"
    | "confirmation",
  successStatus: 200 | 201,
  description: string,
  entityParameter?: Record<string, unknown>,
  allowedRoles: string[] = ["admin"],
): Record<string, unknown> {
  const responseSchema = responseKey === "room"
    ? "#/components/schemas/RoomProjection"
    : responseKey === "confirmation"
    ? operationId === "confirmRoomFieldReadiness"
      ? "#/components/schemas/RoomFieldReadinessReceipt"
      : "#/components/schemas/RoomInitialReadinessReceipt"
    : responseKey === "correction"
    ? "#/components/schemas/RoomOccupancyCorrection"
    : responseKey === "statusOverride"
    ? "#/components/schemas/RoomDisplayStatusOverride"
    : "#/components/schemas/RoomOperationResult";
  return {
    tags: ["Rooms"],
    operationId,
    summary,
    description: `${description} 비밀번호 변경을 완료한 active ${
      allowedRoles.join("/")
    }만 실행할 수 있고, Idempotency-Key 재시도와 expected version CAS를 적용합니다.`,
    security: [{ bearerAuth: [] }],
    "x-required-roles": allowedRoles,
    parameters: [
      roomIdParameter(),
      ...(entityParameter ? [entityParameter] : []),
      idempotencyHeader,
    ],
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: { $ref: `#/components/schemas/${requestSchema}` },
        },
      },
    },
    responses: {
      [String(successStatus)]: {
        description: `${summary} 완료`,
        headers: { "Cache-Control": noStoreHeader },
        content: {
          "application/json": {
            schema: {
              type: "object",
              additionalProperties: false,
              required: [responseKey],
              properties: { [responseKey]: { $ref: responseSchema } },
            },
          },
        },
      },
      "400": errorResponse,
      "401": errorResponse,
      "403": errorResponse,
      "404": errorResponse,
      "409": errorResponse,
      ...(responseKey === "confirmation" ? { "503": errorResponse } : {}),
      "500": errorResponse,
    },
  };
}

function reservationIdParameter(): Record<string, unknown> {
  return {
    name: "reservationId",
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
    description: "불변 예약 ID",
  };
}

function publishedRecleanSchema(includeHistorical: boolean) {
  const text = includeHistorical ? ["string", "null"] : "string";
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "id",
      "version",
      "status",
      "instructions",
      "durationMinutes",
      "createdAt",
      "publishedAt",
    ],
    properties: {
      id: { type: "string", format: "uuid" },
      version: {
        type: "integer",
        minimum: includeHistorical ? 1 : 9,
        maximum: 2147483647,
      },
      status: { const: "published" },
      instructions: { type: text, minLength: 1, maxLength: 2000 },
      durationMinutes: {
        type: "integer",
        minimum: 1,
        maximum: includeHistorical ? 2147483647 : 10080,
        description:
          "새로 작성한 기준은 최대 10,080분입니다. 지시문을 도입하기 전 게시본은 저장된 기존 시간을 표시합니다.",
      },
      createdAt: { type: "string", format: "date-time" },
      publishedAt: { type: text, format: "date-time" },
    },
  };
}

function reservationRequestBody(schemaName: string): Record<string, unknown> {
  return {
    required: true,
    content: {
      "application/json": {
        schema: { $ref: `#/components/schemas/${schemaName}` },
      },
    },
  };
}

function reservationObjectResponse(
  description: string,
  reference = "#/components/schemas/Reservation",
): Record<string, unknown> {
  return {
    description,
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["reservation"],
          properties: { reservation: { $ref: reference } },
        },
      },
    },
  };
}

function reservationListResponse(): Record<string, unknown> {
  return {
    description: "guestName을 포함하지 않는 예약 목록",
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          oneOf: [
            { $ref: "#/components/schemas/ReservationListEnvelope" },
            { $ref: "#/components/schemas/ReservationRangePageEnvelope" },
          ],
        },
      },
    },
  };
}

function reservationMutationResponses(
  successStatus = 200,
): Record<string, unknown> {
  return {
    [String(successStatus)]: reservationObjectResponse("예약 명령 완료"),
    "400": errorResponse,
    "401": errorResponse,
    "403": errorResponse,
    "404": errorResponse,
    "409": errorResponse,
    "500": errorResponse,
    "503": errorResponse,
  };
}

function cleaningRequestMutationResponses(
  successStatus = 200,
): Record<string, unknown> {
  return {
    [String(successStatus)]: {
      description: "수동 청소 요청 명령 완료",
      headers: { "Cache-Control": noStoreHeader },
      content: {
        "application/json": {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["cleaningRequest"],
            properties: {
              cleaningRequest: {
                $ref: "#/components/schemas/ManualCleaningRequest",
              },
            },
          },
        },
      },
    },
    "400": errorResponse,
    "401": errorResponse,
    "403": errorResponse,
    "404": errorResponse,
    "409": errorResponse,
    "500": errorResponse,
  };
}

function reservationCommandPath(
  operationId: string,
  summary: string,
  description: string,
): Record<string, unknown> {
  return {
    post: {
      tags: ["Reservations"],
      operationId,
      summary,
      description,
      security: [{ bearerAuth: [] }],
      "x-required-roles": ["admin"],
      parameters: [reservationIdParameter(), idempotencyHeader],
      requestBody: reservationRequestBody("ReservationMutationRequest"),
      responses: reservationMutationResponses(),
    },
  };
}

function availabilityListResponse(): Record<string, unknown> {
  return availabilityArrayResponse(
    "현재 가능일 version 목록",
    "availability",
    "#/components/schemas/AvailabilityVersion",
  );
}

function availabilityChangeListResponse(): Record<string, unknown> {
  return availabilityArrayResponse(
    "가능일 변경 요청 목록",
    "changeRequests",
    "#/components/schemas/AvailabilityChangeRequest",
  );
}

function availabilityCandidateListResponse(): Record<string, unknown> {
  return availabilityArrayResponse(
    "배정 가능한 active maid 후보 목록",
    "candidates",
    "#/components/schemas/AvailabilityCandidate",
  );
}

function availabilityArrayResponse(
  description: string,
  property: string,
  itemReference: string,
): Record<string, unknown> {
  return {
    description,
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: [property],
          properties: {
            [property]: {
              type: "array",
              items: { $ref: itemReference },
            },
          },
        },
      },
    },
  };
}

function availabilityItemResponse(
  description: string,
): Record<string, unknown> {
  return availabilityObjectResponse(
    description,
    "availability",
    "#/components/schemas/AvailabilityVersion",
  );
}

function availabilityChangeResponse(
  description: string,
): Record<string, unknown> {
  return availabilityObjectResponse(
    description,
    "changeRequest",
    "#/components/schemas/AvailabilityChangeRequest",
  );
}

function availabilityObjectResponse(
  description: string,
  property: string,
  reference: string,
): Record<string, unknown> {
  return {
    description,
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: [property],
          properties: { [property]: { $ref: reference } },
        },
      },
    },
  };
}

function assignmentListResponse(): Record<string, unknown> {
  return {
    description: "청소 배정 revision 목록",
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["assignments"],
          properties: {
            assignments: {
              type: "array",
              items: { $ref: "#/components/schemas/AssignmentCard" },
            },
          },
        },
      },
    },
  };
}

function prestartOperation(
  operationId: string,
  summary: string,
  input: string,
  output: string,
  role: string,
  id: string,
) {
  return {
    tags: ["Assignments"],
    operationId,
    summary,
    description: operationId === "requestAssignmentCancellation"
      ? "본인에게 통보된 배정은 시작 전과 청소 중에 담당 취소 요청을 보낼 수 있습니다. 사유 생략 시 OPERATIONAL_CHANGE입니다. 예약·업무·수당은 바뀌지 않습니다. 동일 키 재시도는 기존 요청을 반환합니다."
      : operationId === "decideAssignmentCancellationRequest"
      ? "관리자는 진행 중에도 rejected로 담당을 유지할 수 있습니다. 수행 회차가 생긴 뒤 실제 회수·교체·노쇼 취소는 수행 버전을 검증하는 별도 명령을 사용합니다. 사유를 생략하면 결정에 따라 APPROVED 또는 REJECTED를 기록합니다."
      : "active 역할·최신 session·비밀번호 변경 완료를 검증합니다. non-superseded attempt가 있으면 ASSIGNMENT_ALREADY_STARTED입니다. expectedCurrentAssignmentId와 expectedAssignmentVersion을 함께 전달합니다. 변경은 새 immutable revision이며 draft는 통보하지 않고 notified는 알림/outbox를 원자적으로 기록합니다. 예정 checkout identity와 실행 금지 경계를 유지합니다. 같은 key/본문 재시도는 동일 결과, 다른 본문은 IDEMPOTENCY_KEY_REUSED입니다.",
    security: [{ bearerAuth: [] }],
    "x-required-roles": [role],
    parameters: [
      {
        name: id,
        in: "path",
        required: true,
        schema: { type: "string", format: "uuid" },
      },
      idempotencyHeader,
    ],
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: { $ref: `#/components/schemas/${input}` },
        },
      },
    },
    responses: {
      "200": {
        description: "명령 완료",
        headers: { "Cache-Control": noStoreHeader },
        content: {
          "application/json": {
            schema: { $ref: `#/components/schemas/${output}` },
          },
        },
      },
      "400": errorResponse,
      "401": errorResponse,
      "403": errorResponse,
      "404": errorResponse,
      "409": errorResponse,
      "500": errorResponse,
    },
  };
}

function assignmentInstructionMemoSchema(input = false) {
  return {
    type: ["string", "null"],
    minLength: input ? 0 : 1,
    maxLength: 500,
    description: input
      ? "#534 미배포 후보. 선택 작업 요청사항. 원문 최대 500 UTF-16 code units이며 앞뒤 공백을 제거합니다. 생략은 같은 청소 대상의 직전 배정 메모 유지, null/공백만 입력은 지우기입니다. 수량·호실·줄바꿈을 허용하고 개인정보·PIN·인증정보 입력은 금지합니다. 내용 변경은 새 요청 키를 사용합니다."
      : "#534 미배포 후보. 해당 assignment revision에 저장된 작업 요청사항. 메모 없음·legacy receipt 부재는 null이며 현재 다른 배정으로 보충하지 않습니다. 사진 보존기한과 분리해 작업 이력으로 남습니다. 메모가 청소 종류·사진 필수조건·수당을 변경하지 않습니다.",
  };
}

function prestartRequestSchema(
  action: "change" | "unassign" | "request" | "decision" | "unavailable",
) {
  const properties: Record<string, unknown> = {
    expectedCurrentAssignmentId: { type: "string", format: "uuid" },
    expectedAssignmentVersion: { type: "integer", minimum: 1 },
    reasonCode: {
      type: "string",
      enum: action === "request"
        ? [
          "PERSONAL_REASON",
          "HEALTH_REASON",
          "MAID_UNAVAILABLE",
          "OPERATIONAL_CHANGE",
        ]
        : action === "decision"
        ? ["APPROVED", "REJECTED", "OPERATIONAL_CHANGE", "MAID_UNAVAILABLE"]
        : action === "unavailable"
        ? ["MAID_DEPARTED", "MAID_INJURED", "MAID_UNAVAILABLE"]
        : [
          "MAID_UNAVAILABLE",
          "SCHEDULE_CHANGED",
          "SEQUENCE_CHANGED",
          "OPERATIONAL_CHANGE",
        ],
    },
  };
  const required = Object.keys(properties).filter((name) =>
    name !== "reasonCode" || action === "unavailable"
  );
  if (action === "change") {
    properties.instructionMemo = assignmentInstructionMemoSchema(true);
    properties.serviceDate = {
      type: "string",
      format: "date",
      description:
        "오늘/내일 배정 탭에서 선택한 KST 계획일. 과거 업무 담당 변경 시 반드시 전달. 생략은 기존 통보 계획일/원 날짜 호환이며 생성일·통보일이 아님.",
    };
    properties.maidProfileId = { type: "string", format: "uuid" };
    properties.sequenceNumber = { type: "integer", minimum: 1 };
    required.push("maidProfileId", "sequenceNumber");
    properties.availableFrom = {
      type: "string",
      format: "date-time",
      description:
        "수동 청소의 기존 접근 창 안에서 같은 KST 날짜로 좁히기만 허용. checkout 원장 시간 변경은 불가.",
    };
    properties.dueAt = {
      type: "string",
      format: "date-time",
      description: "기존 마감 이후로 늘릴 수 없음. 생략하면 기존 값 유지.",
    };
  }
  if (action === "request") {
    properties.reasonDetail = {
      type: "string",
      minLength: 1,
      maxLength: 200,
      pattern: "^[^0-9@:/]+$",
      description:
        "선택 상세 사유. PIN·고객정보·연락처·인증정보 입력 금지. 감사/알림에는 복제하지 않음.",
    };
  }
  if (action === "decision") {
    properties.decision = { type: "string", enum: ["approved", "rejected"] };
    required.push("decision");
  }
  if (action === "unavailable") {
    properties.expectedAttemptId = {
      type: ["string", "null"],
      format: "uuid",
      description:
        "attempt가 아직 없으면 null. 현재 scheduled/in_progress attempt면 exact ID.",
    };
    properties.expectedExecutionVersion = {
      type: ["integer", "null"],
      minimum: 1,
      description:
        "expectedAttemptId가 null이면 null, 아니면 exact execution version.",
    };
    required.push("expectedAttemptId", "expectedExecutionVersion");
  }
  return { type: "object", additionalProperties: false, required, properties };
}

function assignmentItemResponse(description: string): Record<string, unknown> {
  return {
    description,
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["assignment"],
          properties: {
            assignment: { $ref: "#/components/schemas/Assignment" },
          },
        },
      },
    },
  };
}

function assignmentCommitImpactResponse(): Record<string, unknown> {
  return {
    description: "배정 알림 확정 사전 영향도",
    headers: {
      "Cache-Control": noStoreHeader,
      "Server-Timing": {
        schema: { type: "string" },
        description:
          "Edge 성공 응답의 assignment_impact_auth, assignment_impact_rpc, assignment_impact_convert 및 api_total 소요 시간(ms). RPC는 DB 요청 왕복을 포함합니다.",
      },
    },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["impact"],
          properties: {
            impact: { $ref: "#/components/schemas/AssignmentCommitImpact" },
          },
        },
      },
    },
  };
}

function assignmentCommitResultResponse(): Record<string, unknown> {
  return {
    description: "선택한 배정 알림 확정 결과와 남은 작업",
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["result"],
          properties: {
            result: { $ref: "#/components/schemas/AssignmentCommitResult" },
          },
        },
      },
    },
  };
}

function developerResponse(
  description: string,
  property: string,
  schema: Record<string, unknown>,
): Record<string, unknown> {
  return {
    description,
    headers: { "Cache-Control": noStoreHeader },
    content: {
      "application/json": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: [property],
          properties: { [property]: schema },
        },
      },
    },
  };
}

function accountMutationDescription(operationId: string): {
  summary: string;
  description: string;
  success: string;
} {
  const descriptions: Record<
    string,
    { summary: string; description: string; success: string }
  > = {
    changeAccountRole: {
      summary: "계정의 business role 변경",
      description:
        "admin과 maid 사이에서만 변경할 수 있습니다. developer 대상과 developer로의 승격은 금지되며 마지막 active admin 보호를 DB가 경쟁 상황에서도 재검증합니다.",
      success: "역할 변경 완료",
    },
    changeAccountStatus: {
      summary: "계정 활성·비활성·퇴사 상태 변경",
      description:
        "developer 대상은 금지됩니다. 퇴사 처리는 먼저 inactive 상태가 되어야 하며, 마지막 active admin 비활성화는 거부됩니다. reasonCode에는 사전에 합의된 영문 대문자 코드를 보냅니다.",
      success: "상태 변경 완료",
    },
    unlockAccount: {
      summary: "계정 로그인 잠금 해제",
      description:
        "5회 로그인 실패로 잠긴 admin 또는 maid 계정의 실패 횟수와 잠금을 해제합니다. developer 대상은 일반 계정 명령으로 처리할 수 없습니다.",
      success: "잠금 해제 완료",
    },
    resetAccountPassword: {
      summary: "계정 비밀번호를 휴대전화 뒤 4자리로 초기화",
      description:
        "admin 또는 maid의 Supabase Auth 비밀번호를 서버 내부 namespace의 임시값으로 초기화하고 `mustChangePassword=true`로 전환합니다. 외부 Auth 성공 뒤 password-specific private effect version을 확인한 후에만 충돌한 개인 비밀번호 변경 receipt를 supersede하므로 Auth 실패가 복구 원장을 허위 완료하지 않습니다. 전체 휴대전화 번호나 임시 내부 변환값은 응답하지 않습니다. developer는 본인 비밀번호 변경 API만 사용합니다.",
      success: "비밀번호 초기화 완료",
    },
  };
  const description = descriptions[operationId];
  if (!description) {
    throw new Error(`Unknown account mutation operation: ${operationId}`);
  }
  return description;
}

function accountMutationPath(
  operationId: string,
  requestSchema?: Record<string, unknown>,
): Record<string, unknown> {
  const post = operationId === "unlockAccount" ||
    operationId === "resetAccountPassword";
  const documentation = accountMutationDescription(operationId);
  return {
    [post ? "post" : "patch"]: {
      tags: ["Accounts"],
      operationId,
      summary: documentation.summary,
      description: documentation.description,
      security: [{ bearerAuth: [] }],
      "x-required-roles": accountManagerRoles,
      parameters: [
        {
          name: "profileId",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
          description:
            "계정 목록 응답의 `account.id`. Auth user ID가 아닙니다.",
        },
        idempotencyHeader,
      ],
      ...(requestSchema
        ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema: requestSchema } },
          },
        }
        : {}),
      responses: {
        "200": {
          description: documentation.success,
          headers: { "Cache-Control": noStoreHeader },
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["account"],
                properties: {
                  account: { $ref: "#/components/schemas/Account" },
                },
              },
            },
          },
        },
        "400": errorResponse,
        "401": errorResponse,
        "403": errorResponse,
        "404": errorResponse,
        "409": errorResponse,
        "502": errorResponse,
      },
    },
  };
}

export function openApiResponse(corsHeaders: Record<string, string>): Response {
  return Response.json(openApiDocument, {
    status: 200,
    headers: {
      "cache-control": "public, max-age=300",
      ...corsHeaders,
    },
  });
}

export function swaggerUiResponse(
  corsHeaders: Record<string, string>,
): Response {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>객실관리 API 문서</title>
  <link rel="stylesheet" href="${swaggerCss}" integrity="${swaggerCssIntegrity}" crossorigin="anonymous" />
  <style>
    body { margin: 0; background: #f7f8fa; }
    .api-guide { padding: 16px 24px; background: #101828; color: #fff; font-family: sans-serif; }
    .api-guide h1 { margin: 0 0 8px; font-size: 20px; }
    .api-guide p { margin: 0 0 10px; color: #d0d5dd; line-height: 1.5; }
    .api-guide a { color: #84caff; margin-right: 16px; font-weight: 700; }
  </style>
</head>
<body>
  <header class="api-guide">
    <h1>CASTLE THE ART 프론트 연동 API</h1>
    <p>Authorize에는 access token만 입력하고, 변경 요청에는 사용자 동작별 Idempotency-Key를 사용하세요. 실제 토큰·비밀번호·휴대전화는 캡처나 Issue에 남기지 않습니다.</p>
    <a href="./openapi.json" download="room-management-openapi.json">OpenAPI JSON 내려받기</a>
    <a href="https://github.com/wrongstory/room-management-system-backend/blob/main/docs/FRONTEND_API_INTEGRATION.md" target="_blank" rel="noreferrer">프론트 연동 가이드</a>
  </header>
  <div id="swagger-ui"></div>
  <script src="${swaggerBundle}" integrity="${swaggerBundleIntegrity}" crossorigin="anonymous"></script>
  <script nonce="${nonce}">
    window.ui = SwaggerUIBundle({
      url: "./openapi.json",
      dom_id: "#swagger-ui",
      deepLinking: true,
      displayRequestDuration: true,
      docExpansion: "list",
      filter: true,
      showCommonExtensions: true,
      persistAuthorization: false,
      validatorUrl: null,
      tryItOutEnabled: true
    });
  </script>
</body>
</html>`;
  const cdn = "https://cdn.jsdelivr.net";
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}' ${cdn}`,
        `style-src 'unsafe-inline' ${cdn}`,
        "connect-src 'self'",
        "img-src data:",
        "font-src data:",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      ...corsHeaders,
    },
  });
}
