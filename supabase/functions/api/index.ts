import { performerCorrection } from "../_shared/performer-correction-api.ts";
import { setRoomTypeCleaningFee } from "../_shared/room-api.ts";
import { handleRoomCatalogImport } from "../_shared/room-catalog-import-api.ts";
import { roomFixedMemo, roomFixedMemosBatch } from "../_shared/room-api.ts";
import {
  installAtomicHttpAdmission,
  prepareHttpAdmission,
} from "../_shared/http-admission-api.ts";
import {
  type AdmissionConfig,
  type AdmissionRpc,
  HttpAdmissionError,
} from "../_shared/http-admission.ts";
import {
  changeAccountRole,
  changeAccountStatus,
  changePassword,
  createAccount,
  listAccounts,
  login,
  profileIdFromPath,
  resetAccountPassword,
  unlockAccount,
} from "../_shared/account-api.ts";
import {
  apiTimingEligible,
  apiTimingHeaders,
  AssignmentListTiming,
  type AuthReadDurations,
  ProjectionReadTiming,
} from "../_shared/api-timing.ts";
import { recordAuthorizationDenied } from "../_shared/activity-api.ts";
import {
  authorizationSourceForPath,
  isAuthorizationDeniedCode,
} from "../_shared/activity-contract.ts";
import {
  assignmentCommitImpact,
  assignmentHistory,
  assignmentTargetIdFromPath,
  commitAssignments,
  listAssignmentChangeRequests,
  listAssignments,
  prestartCommand,
  prestartPath,
  saveAssignmentDraft,
} from "../_shared/assignment-api.ts";
import {
  assignmentDurationPolicy,
  previewAssignments,
} from "../_shared/assignment-preview-api.ts";
import {
  attemptCommandPath,
  currentAttempt,
  executeAttempt,
  listCurrentAttemptSummaries,
} from "../_shared/attempt-api.ts";
import {
  completeLimitedAttempt,
  getLimitedAttempt,
  lifecycleImpact,
  lifecyclePath,
  limitedAttemptPath,
  listLimitedAttempts,
  manageAttemptLifecycle,
} from "../_shared/attempt-lifecycle-api.ts";
import {
  getOfflineQuarantine,
  listOfflineQuarantines,
  quarantinePath,
  resolveOfflineQuarantine,
  startWithLease,
  startWithLeasePath,
  syncOfflineEvent,
} from "../_shared/attempt-offline-api.ts";
import {
  availabilityDecisionRequestId,
  decideAvailabilityChange,
  listAvailability,
  listAvailabilityCandidates,
  listAvailabilityChangeRequests,
  requestAvailabilityChange,
  submitAvailability,
} from "../_shared/availability-api.ts";
import {
  checkoutIncidentPath,
  decideCheckoutIncident,
  getCheckoutIncident,
  listCheckoutIncidents,
  reportCheckoutIncident,
} from "../_shared/checkout-incident-api.ts";
import { recleanTemplates } from "../_shared/reclean-template-api.ts";
import { cleaningTemplates } from "../_shared/cleaning-template-api.ts";
import {
  getCleaningHistorySubmission,
  listCleaningHistory,
} from "../_shared/cleaning-history-api.ts";
import { listWorkHistory } from "../_shared/work-history-api.ts";
import {
  complaintDetail,
  complaintHistory,
  complaintPath,
  createComplaint,
  createManualMaidPenalty,
  listComplaintInspectionSources,
  listComplaints,
  mutateComplaint,
} from "../_shared/complaint-api.ts";
import { assertComplaintResponseSize } from "../_shared/complaint-cursor.ts";
import {
  changeDeveloperRoomTypeCapacity,
  createDeveloperRoom,
  deactivateDeveloperRoom,
  developerActivityEvents,
  developerAuditEvents,
  developerDatabaseStatus,
  developerOverview,
  developerRoomCatalog,
  developerRoomCatalogActionPath,
  developerRoomTypeCapacityPath,
  developerRuntimeStatus,
  developerSchedulerStatus,
  previewDeveloperRoomDeactivation,
  previewDeveloperRoomTypeCapacity,
  runDeveloperDiagnostics,
} from "../_shared/developer-api.ts";
import {
  getNotificationUnreadCount,
  listNotifications,
  markNotificationRead,
  notificationReadPath,
} from "../_shared/notification-api.ts";
import { openApiResponse, swaggerUiResponse } from "../_shared/openapi.ts";
import { developerResetPreview } from "../_shared/developer-reset-api.ts";
import {
  carryForwardPayroll,
  carryLatePayrollEarning,
  correctPayrollAdjustment,
  createManualPayrollAddition,
  getPayrollAdjustmentBook,
  getPayrollCycle,
  listPayroll,
  listPayrollEntries,
  recordPayrollPaymentCheck,
  recordPayrollPaymentPaid,
  reopenPayrollPayment,
  reversePayrollSource,
  startPayroll,
} from "../_shared/payroll-api.ts";
import { assertPayrollResponseSize } from "../_shared/payroll-cursor.ts";
import { listPayrollWorkDetails } from "../_shared/payroll-work-details-api.ts";
import {
  payrollRemittanceMarker,
  payrollRemittanceMarkers,
} from "../_shared/payroll-remittance-marker-api.ts";
import {
  configuredPhotoProvider,
  createPhotoService,
  initializePhotoDecoder,
} from "../_shared/photo-api.ts";
import { createSupabasePostApprovalModuleEdgeHandler } from "../_shared/post-approval-report.bundle.js";
import { PhotoError, photoFailureDiagnostic } from "../_shared/photo-binary.ts";
import {
  photoError,
  photoErrorHeaders,
  photoRoute,
  type PhotoService,
  PhotoTiming,
} from "../_shared/photo-service.ts";
import { PhotoUploadContractError } from "../_shared/photo-upload-contract.ts";
import {
  cancelManualCleaningRequest,
  cancelReservation,
  changeReservation,
  cleaningTargetIdFromPath,
  commitReservationRoomMove,
  createManualCleaningRequest,
  createReservation,
  getReservation,
  listReservations,
  manualCheckoutReservation,
  previewReservationBookability,
  previewReservationRoomMove,
  processReservationTransitions,
  reservationIdFromPath,
  reservationRoomMoveIdFromPath,
} from "../_shared/reservation-api.ts";
import {
  applyRoomReadyCorrection,
  changeRoomMasterData,
  confirmRoomFieldReadiness,
  confirmRoomInitialReadiness,
  correctRoomOccupancy,
  createRoomOperationBlock,
  getRoom,
  getRoomReadinessResolution,
  listRecoveryCandidates,
  listRoomCandles,
  listRoomEvents,
  listRoomIssues,
  listRoomOperationBlocks,
  listRoomReports,
  listRooms,
  listRoomTypes,
  overrideRoomDisplayStatus,
  previewRoomReadyCorrection,
  recordRoomPinSync,
  releaseRoomOperationBlock,
  reportRoomIssue,
  resolveRoomIssue,
  roomDetailIdFromPath,
  roomListServiceDate,
  roomPathIds,
  roomReadyCorrectionPath,
  setRoomCandleCount,
} from "../_shared/room-api.ts";
import {
  bootstrapRoomPins,
  confirmGeneratedRoomPin,
  finishRoomPinChange,
  prepareRoomPinChange,
  revealRoomPin,
  roomPinPath,
} from "../_shared/room-pin-api.ts";
import {
  requestRoomPinSheetFullResync,
  roomPinSheetSyncStatus,
} from "../_shared/room-pin-sheet-operations-api.ts";
import {
  authenticate,
  authenticateLimitedAttempt,
  cors,
  createEdgeClients,
  type EdgeActor,
  type EdgeClients,
  EdgeError,
  errorResponse,
  jsonResponse,
  requestId,
  requireDeveloper,
  requirePasswordChanged,
  verifiedRequestSessionId,
} from "../_shared/runtime.ts";
import {
  changeCleaningHistory,
  createSubmission,
  decideBombRoom,
  decideSubmission,
  getSubmission,
  listPendingInspections,
  listSubmissions,
  reportBombRoom,
  submissionPath,
} from "../_shared/submission-api.ts";
import {
  registerWebPushSubscription,
  requestCurrentDeviceTestPush,
  retireWebPushSubscription,
  type WebPushCryptoConfig,
  webPushPublicConfig,
  webPushRetirePath,
  webPushTestPath,
} from "../_shared/web-push-subscription-api.ts";

function routePath(url: string): string {
  const segments = new URL(url).pathname.split("/").filter(Boolean);
  const functionIndex = segments.lastIndexOf("api");
  if (functionIndex < 0) {
    return "/";
  }
  return `/${segments.slice(functionIndex + 1).join("/")}`;
}

function postApprovalFamily(path: string): boolean {
  return (/^\/v1\/cleaning-history\/submissions\//.test(path) &&
    /\/supplemental-room-issues(?:\/|$)/.test(path)) ||
    /^\/v1\/post-approval-room-issue-evidence(?:-uploads)?(?:\/|$)/.test(path);
}
function postApprovalRoute(method: string, path: string): boolean {
  const base =
    "^/v1/cleaning-history/submissions/[^/]+/supplemental-room-issues";
  const patterns = method === "GET"
    ? [
      new RegExp(`${base}$`),
      new RegExp(`${base}/source$`),
      new RegExp(`${base}/drafts/[^/]+$`),
      // source/drafts are reserved report siblings, not report identities.
      new RegExp(`${base}/(?!source$|drafts$)[^/]+$`),
      /^\/v1\/post-approval-room-issue-evidence-uploads\/[^/]+$/,
      /^\/v1\/post-approval-room-issue-evidence\/[^/]+\/versions\/[^/]+\/content$/,
    ]
    : method === "POST"
    ? [
      new RegExp(`${base}$`),
      new RegExp(`${base}/drafts$`),
      new RegExp(`${base}/(?!source/|drafts/)[^/]+/close$`),
      new RegExp(`${base}/drafts/[^/]+/evidence/[^/]+/upload$`),
      /^\/v1\/post-approval-room-issue-evidence-uploads\/[^/]+\/handover$/,
    ]
    : [];
  return patterns.some((pattern) => pattern.test(path));
}

/** Read only during recovery, never startup/read/preflight. No secret values are
 * returned, logged, placed in errors, or borrowed from another key purpose. */
export function configuredPostApprovalHandoverKey(): Uint8Array | undefined {
  try {
    const encoded = Deno.env.get(
      "POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64",
    );
    if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return undefined;
    const decoded = atob(encoded);
    if (decoded.length !== 32 || btoa(decoded) !== encoded) return undefined;
    const otherSecrets = [
      "SUPABASE_ANON_KEY",
      "SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
      "SUPABASE_SECRET_KEY",
      "ACCOUNT_PHONE_PEPPER",
      "RESERVATION_PII_KEY_BASE64",
      "RESERVATION_GUEST_NAME_PEPPER",
      "ROOM_PIN_KEY_BASE64",
      "PAYROLL_CURSOR_HMAC_SECRET",
      "NOTIFICATION_CURSOR_HMAC_SECRET",
      "INSPECTION_CURSOR_HMAC_SECRET",
      "WEB_PUSH_SUBSCRIPTION_KEY_BASE64",
      "WEB_PUSH_BINDING_DIGEST_SECRET",
      "GOOGLE_DRIVE_CLIENT_ID",
      "GOOGLE_DRIVE_CLIENT_SECRET",
      "GOOGLE_DRIVE_REFRESH_TOKEN",
      "GOOGLE_DRIVE_ROOT_FOLDER_ID",
      "GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY",
      "SCHEDULER_INVOKE_SECRET",
      "PHOTO_PURGE_INVOKE_SECRET",
      "NOTIFICATION_DELIVERY_INVOKE_SECRET",
      "ROOM_PIN_SHEET_SYNC_INVOKE_SECRET",
      "VAPID_PRIVATE_KEY",
    ];
    if (otherSecrets.some((name) => Deno.env.get(name) === encoded)) {
      return undefined;
    }
    for (
      const name of [
        "ROOM_PIN_KEYRING_JSON",
        "RESERVATION_PII_KEYRING_JSON",
        "WEB_PUSH_SUBSCRIPTION_KEYRING_JSON",
      ]
    ) {
      const keyring: unknown = JSON.parse(Deno.env.get(name) || "{}");
      if (
        !keyring || typeof keyring !== "object" || Array.isArray(keyring) ||
        Object.values(keyring).some((value) =>
          typeof value !== "string" || value === encoded
        )
      ) return undefined;
    }
    const vapid: unknown = JSON.parse(
      Deno.env.get("VAPID_KEYRING_JSON") || "{}",
    );
    if (!vapid || typeof vapid !== "object" || Array.isArray(vapid)) {
      return undefined;
    }
    for (const value of Object.values(vapid)) {
      if (
        !value || typeof value !== "object" || Array.isArray(value) ||
        ("privateKey" in value && value.privateKey === encoded)
      ) return undefined;
    }
    return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}

export interface ApiHandlerDependencies {
  operationAdmissionConfig?: AdmissionConfig | null;
  operationAdmissionRpc?: AdmissionRpc;
  createClients: () => EdgeClients;
  authenticateRequest: typeof authenticate;
  authenticateLimitedRequest?: typeof authenticateLimitedAttempt;
  photoService?: (clients: EdgeClients) => PhotoService;
  webPushCryptoConfig?: WebPushCryptoConfig;
  /** Override for isolated tests; the default uses the reviewed generated JS bundle. */
  supplementalRoomIssueHandler?: (
    request: Request,
    path: string,
    clients: EdgeClients,
  ) => Promise<Response | null>;
}

const defaultDependencies: ApiHandlerDependencies = {
  createClients: createEdgeClients,
  authenticateRequest: authenticate,
  supplementalRoomIssueHandler: async (request, path, clients) =>
    await createSupabasePostApprovalModuleEdgeHandler({
      clients,
      provider: configuredPhotoProvider,
      initializeDecoder: initializePhotoDecoder,
      handoverFenceKey: configuredPostApprovalHandoverKey,
    })(request, path) ?? null,
};

// First handler entry per module instance, including OPTIONS and failed requests.
// Mark synchronously before awaiting anything. This is not a boot duration.
let firstEntry = true;

export async function handleApiRequest(
  request: Request,
  dependencies: ApiHandlerDependencies = defaultDependencies,
): Promise<Response> {
  const started = performance.now();
  const firstRequest = firstEntry;
  firstEntry = false;
  const response = await handleApiRequestCore(
    request,
    dependencies,
    started,
    firstRequest,
  );
  const path = routePath(request.url);
  if (!apiTimingEligible(request.method, path, response.status)) {
    return response;
  }
  const headers = new Headers(response.headers);
  for (
    const [name, value] of Object.entries(apiTimingHeaders(
      performance.now() - started,
      headers.get("server-timing") ?? "",
      headers.get("access-control-expose-headers") ?? "",
    ))
  ) headers.set(name, value);
  // Preserve the body stream. Timing never reads, clones or logs business payloads.
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleApiRequestCore(
  request: Request,
  dependencies: ApiHandlerDependencies,
  started: number,
  firstRequest: boolean,
): Promise<Response> {
  let id = requestId(request);
  let corsHeaders: Record<string, string> = {};
  let clients: EdgeClients | undefined;
  let actor: EdgeActor | undefined;
  let photoTiming: PhotoTiming | undefined;
  let path = "/";
  try {
    path = routePath(request.url);
    if (roomPinOperation(request.method, path)) id = crypto.randomUUID();
    corsHeaders = cors(request);
    const importPrefix = "/v1/developer/room-catalog/import/";
    const catalogImport = path.startsWith(importPrefix)
      ? path.slice(importPrefix.length)
      : "";
    if (catalogImport) corsHeaders["cache-control"] = "no-store";
    const initialReadiness = request.method === "POST"
      ? /^\/v1\/rooms\/([^/]+)\/initial-readiness\/confirm$/.exec(path)
      : null;
    if (initialReadiness) corsHeaders["cache-control"] = "no-store";
    const readinessResolution = request.method === "GET"
      ? /^\/v1\/rooms\/([^/]+)\/readiness-resolution$/.exec(path)
      : null;
    const fieldReadiness = request.method === "POST"
      ? /^\/v1\/rooms\/([^/]+)\/readiness\/confirm$/.exec(path)
      : null;
    if (readinessResolution || fieldReadiness) {
      corsHeaders["cache-control"] = "no-store";
    }
    const recoveryRoute = request.method === "GET"
      ? /^\/v1\/rooms\/([^/]+)\/pin-recovery$/.exec(path)
      : request.method === "POST"
      ? /^\/v1\/rooms\/([^/]+)\/pin-recovery\/confirm-sheet$/.exec(path)
      : null;
    if (recoveryRoute) corsHeaders["cache-control"] = "no-store";
    if (path === "/v1/developer/reset/preview") {
      corsHeaders["cache-control"] = "no-store";
    }
    const decodedLimitedPath = path.split("/").map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    }).join("/");
    // Decode/collapse for family recognition only. Raw spelling remains the
    // authority; routePath must not turn aliases into accepted commands.
    const supplementalFamilyPath = decodedLimitedPath.replace(/\/+/g, "/")
      .replace(/\/+$/, "");
    const decodedMountSegments = new URL(request.url).pathname.split("/")
      .map((segment) => {
        try {
          return decodeURIComponent(segment);
        } catch {
          return segment;
        }
      }).join("/").split("/").filter(Boolean);
    const decodedFunctionIndex = decodedMountSegments.lastIndexOf("api");
    const decodedMountPath = decodedFunctionIndex < 0
      ? "/"
      : `/${decodedMountSegments.slice(decodedFunctionIndex + 1).join("/")}`;
    const supplementalFamily = postApprovalFamily(supplementalFamilyPath) ||
      postApprovalFamily(decodedMountPath);
    if (supplementalFamily) {
      corsHeaders["cache-control"] = "no-store";
      const pathname = new URL(request.url).pathname;
      const rawPath = pathname.slice(pathname.lastIndexOf("/api") + 4);
      if (
        request.method !== "OPTIONS" &&
        (rawPath !== path || path !== supplementalFamilyPath ||
          !postApprovalRoute(request.method, rawPath))
      ) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
    }
    if (
      decodedLimitedPath === "/v1/limited/attempts" ||
      decodedLimitedPath.startsWith("/v1/limited/attempts/")
    ) {
      corsHeaders["cache-control"] = "no-store";
      const pathname = new URL(request.url).pathname;
      if (
        path !== decodedLimitedPath ||
        pathname.slice(pathname.lastIndexOf("/api") + 4) !== path
      ) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
    }
    const markerPath = "/v1/payroll/remittance-marker";
    const markerBatchPath = "/v1/payroll/remittance-markers";
    const markerFamily = path.split("/").map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    }).join("/").replace(/\/+/g, "/").replace(/\/+$/, "");
    if (
      [markerPath, markerBatchPath].some((prefix) =>
        markerFamily === prefix || markerFamily.startsWith(`${prefix}/`)
      )
    ) {
      corsHeaders["cache-control"] = "no-store";
      const pathname = new URL(request.url).pathname;
      const rawPath = pathname.slice(pathname.lastIndexOf("/api") + 4);
      const allowed =
        (rawPath === markerBatchPath && request.method === "GET") ||
        (rawPath === markerPath && ["GET", "PUT"].includes(request.method)) ||
        (rawPath === `${markerPath}/reconfirm` && request.method === "POST") ||
        (rawPath === `${markerPath}/history` && request.method === "GET");
      if (request.method !== "OPTIONS" && !allowed) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
    }
    const workDetailsPath = "/v1/payroll/work-details";
    const workDetailsFamily = path.split("/").map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    }).join("/").replace(/\/+/g, "/").replace(/\/+$/, "");
    if (
      workDetailsFamily === workDetailsPath ||
      workDetailsFamily.startsWith(`${workDetailsPath}/`)
    ) {
      corsHeaders["cache-control"] = "no-store";
      const pathname = new URL(request.url).pathname;
      if (
        request.method !== "OPTIONS" &&
        (request.method !== "GET" ||
          pathname.slice(pathname.lastIndexOf("/api") + 4) !== workDetailsPath)
      ) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
    }
    const adjustmentBookPath = "/v1/payroll/adjustment-book";
    // Recognize only this route family after one percent decode. The raw
    // spelling below remains authoritative; decoding must never allow an alias.
    const adjustmentBookFamily = path.split("/").map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        // A malformed segment cannot crash the guard or rewrite another route.
        return segment;
      }
    }).join("/").replace(/\/+/g, "/").replace(/\/+$/, "");
    if (
      adjustmentBookFamily === adjustmentBookPath ||
      adjustmentBookFamily.startsWith(`${adjustmentBookPath}/`)
    ) {
      corsHeaders["cache-control"] = "no-store";
      const pathname = new URL(request.url).pathname;
      if (
        request.method !== "OPTIONS" &&
        (request.method !== "GET" ||
          pathname.slice(pathname.lastIndexOf("/api") + 4) !==
            adjustmentBookPath)
      ) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method === "GET" && path === "/health") {
      return jsonResponse(
        {
          status: "ok",
          service: "room-management-system-edge-api",
          timestamp: new Date().toISOString(),
        },
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/openapi.json") {
      return openApiResponse(corsHeaders);
    }
    if (request.method === "GET" && path === "/docs") {
      return swaggerUiResponse(corsHeaders);
    }

    clients = { ...dependencies.createClients() };
    installAtomicHttpAdmission(clients, dependencies);
    const requestClients = clients;
    const prepareAdmission = async () =>
      prepareHttpAdmission(
        request,
        path,
        requestClients,
        async () => actor,
        dependencies,
      );
    if (supplementalFamily) {
      const handler = dependencies.supplementalRoomIssueHandler ??
        defaultDependencies.supplementalRoomIssueHandler;
      if (!handler) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
      await prepareHttpAdmission(request, path, clients, async () => {
        actor ??= await dependencies.authenticateRequest(
          request,
          requestClients,
        );
        return actor;
      }, dependencies);
      const supplemental = await handler(
        request,
        path,
        clients,
      );
      if (supplemental) {
        for (const [key, value] of Object.entries(corsHeaders)) {
          supplemental.headers.set(key, value);
        }
        return supplemental;
      }
      throw new EdgeError(
        404,
        "ROUTE_NOT_FOUND",
        "요청한 API 경로를 찾을 수 없습니다.",
      );
    }
    if (request.method === "POST" && path === "/v1/auth/login") {
      await prepareAdmission();
      return jsonResponse(await login(request, clients), 200, corsHeaders);
    }

    const photo = photoRoute(request.method, path);
    if (photo) {
      if (!new URL(request.url).pathname.endsWith(path)) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
      let service = (dependencies.photoService ?? createPhotoService)(
        clients,
      );
      if (photo.kind === "content" || photo.kind === "thumbnail") {
        actor = await dependencies.authenticateRequest(request, clients);
        requirePasswordChanged(actor);
        photoTiming = new PhotoTiming();
        service = service.withTiming(photoTiming);
        const result = await service.content(
          request,
          {
            profileId: actor.profileId,
            sessionId: verifiedRequestSessionId(request),
            role: actor.role,
            profileStatus: "active",
          },
          photo.photoId,
          photo.kind,
        );
        for (const [key, value] of Object.entries(corsHeaders)) {
          result.headers.set(key, value);
        }
        result.headers.set("server-timing", service.timingHeader() ?? "");
        result.headers.set(
          "access-control-expose-headers",
          "Content-Disposition, Server-Timing",
        );
        return result;
      }
      const identity = await authenticateLimitedAttempt(request, clients);
      actor = identity.actor;
      await prepareAdmission();
      photoTiming = new PhotoTiming();
      service = service.withTiming(photoTiming);
      const context = {
        profileId: actor.profileId,
        sessionId: identity.sessionId,
        role: actor.role,
        profileStatus: identity.profileStatus,
      };
      const result = photo.kind === "admit-batch"
        ? await service.admitBatch(
          request,
          context,
          photo.attemptId,
          photo.slotId,
        )
        : photo.kind === "upload"
        ? await service.upload(
          request,
          context,
          photo.attemptId,
          photo.slotId,
          photo.photoItemId,
        )
        : photo.kind === "delete-item"
        ? await service.deleteItem(
          request,
          context,
          photo.attemptId,
          photo.slotId,
          photo.photoItemId,
        )
        : photo.kind === "slots"
        ? await service.slots(request, context, photo.attemptId)
        : await service.status(request, context, photo.operationId);
      return jsonResponse(result, 200, {
        ...corsHeaders,
        "server-timing": service.timingHeader() ?? "",
        "access-control-expose-headers": "Server-Timing",
      });
    }

    // 늦은 기록 수신은 수행 권한이 아니다. 이 단일 경로만 3-state identity를 검증한 뒤 DB에서 lease를 다시 검사한다.
    if (request.method === "POST" && path === "/v1/offline-events") {
      const identity = await authenticateLimitedAttempt(request, clients);
      actor = identity.actor;
      await prepareAdmission();
      return jsonResponse(
        await syncOfflineEvent(request, clients, identity),
        200,
        corsHeaders,
      );
    }

    // 기존 세션 전용 discovery. 인증 결과만으로 capability를 부여하지 않는다.
    if (request.method === "GET" && path === "/v1/limited/attempts") {
      const pathname = new URL(request.url).pathname;
      if (pathname.slice(pathname.lastIndexOf("/api") + 4) !== path) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
      const identity = await authenticateLimitedAttempt(request, clients);
      actor = identity.actor;
      await prepareAdmission();
      return jsonResponse(
        await listLimitedAttempts(request, clients, identity),
        200,
        corsHeaders,
      );
    }
    // 제한 capability는 전용 경로만 사용한다. 일반 인증의 active-only 조건은 변경하지 않는다.
    const limited = limitedAttemptPath(path);
    if (
      limited && ((limited.action === "read" && request.method === "GET") ||
        (limited.action === "complete" && request.method === "POST"))
    ) {
      const identity = await authenticateLimitedAttempt(request, clients);
      actor = identity.actor;
      await prepareAdmission();
      const result = limited.action === "read"
        ? await getLimitedAttempt(request, clients, identity, limited.attemptId)
        : await completeLimitedAttempt(
          request,
          clients,
          identity,
          limited.attemptId,
        );
      return jsonResponse(result, 200, corsHeaders);
    }

    // 제출은 upload_submit capability가 살아 있는 제한 상태 메이드도 허용한다.
    // bomb 신고/조회/검수는 계속 active-only 일반 인증 경계를 사용한다.
    const limitedSubmissionRoute = request.method === "POST"
      ? submissionPath(path)
      : null;
    if (limitedSubmissionRoute?.kind === "submit") {
      const identity = await (
        dependencies.authenticateLimitedRequest ?? authenticateLimitedAttempt
      )(request, clients);
      actor = identity.actor;
      await prepareAdmission();
      return jsonResponse(
        {
          submission: await createSubmission(
            request,
            clients,
            actor,
            limitedSubmissionRoute.attemptId,
            identity.sessionId,
          ),
        },
        201,
        corsHeaders,
      );
    }

    const authTiming: AuthReadDurations | undefined =
      request.method === "GET" && path === "/v1/rooms" ? {} : undefined;
    const authStart = performance.now();
    actor = await dependencies.authenticateRequest(
      request,
      clients,
      authTiming,
    );
    const authMs = performance.now() - authStart;
    await prepareAdmission();
    if (recoveryRoute) {
      const body = await handleRoomPinRecovery(
        request,
        clients,
        actor,
        recoveryRoute[1],
      );
      return jsonResponse(body, 200, corsHeaders);
    }
    if (
      (request.method === "GET" && path === "/v1/rooms/pins/export") ||
      (request.method === "POST" &&
        ["/v1/rooms/pins/import/preview", "/v1/rooms/pins/import/apply"]
          .includes(path))
    ) {
      return await roomPinTransferResponse(
        request,
        clients,
        actor,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/rooms/pins/bootstrap") {
      const response = jsonResponse(
        {
          bootstrap: await bootstrapRoomPins(
            request,
            clients,
            actor,
            verifiedRequestSessionId(request),
          ),
        },
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (request.method === "GET" && path === "/v1/room-pin-sheet-sync/status") {
      return jsonResponse(
        { sync: await roomPinSheetSyncStatus(request, clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path === "/v1/room-pin-sheet-sync/full-resync"
    ) {
      const runtime = (globalThis as typeof globalThis & {
        EdgeRuntime?: { waitUntil(task: Promise<unknown>): void };
      }).EdgeRuntime;
      return jsonResponse(
        {
          sync: await requestRoomPinSheetFullResync(
            request,
            clients,
            actor,
            runtime?.waitUntil.bind(runtime),
          ),
        },
        202,
        corsHeaders,
      );
    }
    const roomPinRoute = request.method === "POST" ? roomPinPath(path) : null;
    if (roomPinRoute) {
      const sessionId = verifiedRequestSessionId(request);
      const result = roomPinRoute.kind === "prepare"
        ? await prepareRoomPinChange(
          request,
          clients,
          actor,
          sessionId,
          roomPinRoute.roomId,
        )
        : roomPinRoute.kind === "reveal"
        ? await revealRoomPin(
          request,
          clients,
          actor,
          sessionId,
          roomPinRoute.roomId,
        )
        : roomPinRoute.kind === "generated-confirm"
        ? await confirmGeneratedRoomPin(
          request,
          clients,
          actor,
          sessionId,
          roomPinRoute.roomId,
        )
        : await finishRoomPinChange(
          request,
          clients,
          actor,
          sessionId,
          roomPinRoute,
        );
      const response = jsonResponse(
        roomPinRoute.kind === "reveal"
          ? { pin: result }
          : roomPinRoute.kind === "generated-confirm"
          ? { confirmation: result }
          : { change: result },
        roomPinRoute.kind === "prepare" ? 201 : 200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const startLeaseId = request.method === "POST"
      ? startWithLeasePath(path)
      : null;
    if (startLeaseId) {
      return jsonResponse(
        await startWithLease(request, clients, actor, startLeaseId),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/offline-quarantines") {
      return jsonResponse(
        await listOfflineQuarantines(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    const quarantineRoute = quarantinePath(path);
    if (
      quarantineRoute &&
      ((!quarantineRoute.resolve && request.method === "GET") ||
        (quarantineRoute.resolve && request.method === "POST"))
    ) {
      return jsonResponse(
        quarantineRoute.resolve
          ? await resolveOfflineQuarantine(
            request,
            clients,
            actor,
            quarantineRoute.id,
          )
          : await getOfflineQuarantine(
            request,
            clients,
            actor,
            quarantineRoute.id,
          ),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/attempts/lifecycle-impact") {
      return jsonResponse(
        await lifecycleImpact(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    const lifecycleAttemptId = request.method === "POST"
      ? lifecyclePath(path)
      : null;
    if (lifecycleAttemptId) {
      return jsonResponse(
        await manageAttemptLifecycle(
          request,
          clients,
          actor,
          lifecycleAttemptId,
        ),
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/assignments/preview") {
      const preview = await previewAssignments(request, clients, actor);
      return jsonResponse(
        preview,
        preview.decisionReady ? 200 : 409,
        corsHeaders,
      );
    }
    if (
      (request.method === "GET" || request.method === "POST") &&
      path === "/v1/assignment-preview/duration-policy"
    ) {
      return jsonResponse(
        {
          durationPolicy: await assignmentDurationPolicy(
            request,
            clients,
            actor,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      (request.method === "GET" || request.method === "POST") &&
      path === "/v1/cleaning-templates"
    ) {
      const result = await cleaningTemplates(request, clients, actor);
      return jsonResponse(
        request.method === "GET" ? { templates: result } : { template: result },
        request.method === "GET" ? 200 : 201,
        corsHeaders,
      );
    }
    if (
      (request.method === "GET" || request.method === "POST") &&
      path === "/v1/admin/reclean-templates"
    ) {
      return jsonResponse(
        await recleanTemplates(request, clients, actor),
        request.method === "GET" ? 200 : 201,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path.startsWith("/v1/cleaning-history/")) {
      return jsonResponse(
        await getCleaningHistorySubmission(
          request,
          clients,
          actor,
          path.slice("/v1/cleaning-history/".length),
        ),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/cleaning-history") {
      return jsonResponse(
        await listCleaningHistory(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/work-history") {
      return jsonResponse(
        await listWorkHistory(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/assignment-change-requests") {
      return jsonResponse(
        await listAssignmentChangeRequests(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" ||
      (request.method === "GET" &&
        /^\/v1\/assignments\/[^/]+\/force-recall$/.test(path))
    ) {
      const prestart = prestartPath(path);
      if (prestart) {
        return jsonResponse(
          await prestartCommand(
            request,
            clients,
            actor,
            prestart.id,
            prestart.action,
            verifiedRequestSessionId(request),
          ),
          200,
          corsHeaders,
        );
      }
    }
    if (request.method === "GET" && path === "/v1/auth/me") {
      return jsonResponse({ user: actor }, 200, corsHeaders);
    }
    if (request.method === "POST" && path === "/v1/auth/password") {
      await changePassword(request, clients, actor);
      return new Response(null, {
        status: 204,
        headers: { "cache-control": "no-store", ...corsHeaders },
      });
    }

    if (request.method === "GET" && path === "/v1/inspections") {
      return jsonResponse(
        await listPendingInspections(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    const submissionRoute = submissionPath(path);
    if (submissionRoute) {
      if (
        request.method === "POST" &&
        (submissionRoute.kind === "revisions" ||
          submissionRoute.kind === "pay-adjustments")
      ) {
        return jsonResponse(
          await changeCleaningHistory(
            request,
            clients,
            actor,
            submissionRoute.submissionId,
            submissionRoute.kind,
          ),
          200,
          corsHeaders,
        );
      }
      if (submissionRoute.kind === "issue" && request.method === "POST") {
        return jsonResponse(
          {
            roomIssue: await reportBombRoom(
              request,
              clients,
              actor,
              submissionRoute.attemptId,
              true,
            ),
          },
          201,
          corsHeaders,
        );
      }
      if (submissionRoute.kind === "report" && request.method === "POST") {
        return jsonResponse(
          {
            bombReport: await reportBombRoom(
              request,
              clients,
              actor,
              submissionRoute.attemptId,
            ),
          },
          201,
          corsHeaders,
        );
      }
      if (submissionRoute.kind === "submit" && request.method === "GET") {
        return jsonResponse(
          {
            submissions: await listSubmissions(
              request,
              clients,
              actor,
              submissionRoute.attemptId,
            ),
          },
          200,
          corsHeaders,
        );
      }
      if (submissionRoute.kind === "detail" && request.method === "GET") {
        return jsonResponse(
          {
            submission: await getSubmission(
              request,
              clients,
              actor,
              submissionRoute.submissionId,
            ),
          },
          200,
          corsHeaders,
        );
      }
      if (
        submissionRoute.kind === "bomb-decision" && request.method === "POST"
      ) {
        return jsonResponse(
          {
            bombDecision: await decideBombRoom(
              request,
              clients,
              actor,
              submissionRoute.submissionId,
            ),
          },
          200,
          corsHeaders,
        );
      }
      if (
        (submissionRoute.kind === "approve" ||
          submissionRoute.kind === "reject") && request.method === "POST"
      ) {
        return jsonResponse(
          {
            inspection: await decideSubmission(
              request,
              clients,
              actor,
              submissionRoute.submissionId,
              submissionRoute.kind,
            ),
          },
          200,
          corsHeaders,
        );
      }
    }

    if (request.method === "GET" && path === "/v1/accounts") {
      return jsonResponse(
        { accounts: await listAccounts(clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/accounts") {
      return jsonResponse(
        await createAccount(request, clients, actor),
        201,
        corsHeaders,
      );
    }

    const roleProfileId = profileIdFromPath(path, "role");
    if (request.method === "PATCH" && roleProfileId) {
      return jsonResponse(
        {
          account: await changeAccountRole(
            request,
            clients,
            actor,
            roleProfileId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    const statusProfileId = profileIdFromPath(path, "status");
    if (request.method === "PATCH" && statusProfileId) {
      return jsonResponse(
        {
          account: await changeAccountStatus(
            request,
            clients,
            actor,
            statusProfileId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    const unlockProfileId = profileIdFromPath(path, "unlock");
    if (request.method === "POST" && unlockProfileId) {
      return jsonResponse(
        {
          account: await unlockAccount(
            request,
            clients,
            actor,
            unlockProfileId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    const resetProfileId = profileIdFromPath(path, "password-reset");
    if (request.method === "POST" && resetProfileId) {
      return jsonResponse(
        {
          account: await resetAccountPassword(
            request,
            clients,
            actor,
            resetProfileId,
          ),
        },
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/developer/reset/preview") {
      return jsonResponse(
        { preview: await developerResetPreview(request, clients, actor) },
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/developer/room-catalog") {
      return jsonResponse(
        { catalog: await developerRoomCatalog(clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (
      (request.method === "GET" && catalogImport === "template") ||
      (request.method === "POST" &&
        (catalogImport === "preview" || catalogImport === "apply"))
    ) {
      return await handleRoomCatalogImport(
        catalogImport,
        request,
        clients,
        actor,
        corsHeaders,
      );
    }
    const developerCapacityRoute = developerRoomTypeCapacityPath(path);
    if (
      developerCapacityRoute && request.method === "POST" &&
      developerCapacityRoute.preview
    ) {
      return jsonResponse(
        {
          preview: await previewDeveloperRoomTypeCapacity(
            request,
            clients,
            actor,
            developerCapacityRoute.roomTypeId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      developerCapacityRoute && request.method === "PATCH" &&
      !developerCapacityRoute.preview
    ) {
      return jsonResponse(
        {
          change: await changeDeveloperRoomTypeCapacity(
            request,
            clients,
            actor,
            developerCapacityRoute.roomTypeId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/developer/rooms") {
      return jsonResponse(
        { creation: await createDeveloperRoom(request, clients, actor) },
        201,
        corsHeaders,
      );
    }
    const developerRoomActionRoute = developerRoomCatalogActionPath(path);
    if (
      developerRoomActionRoute && request.method === "POST" &&
      developerRoomActionRoute.preview
    ) {
      return jsonResponse(
        {
          preview: await previewDeveloperRoomDeactivation(
            request,
            clients,
            actor,
            developerRoomActionRoute.roomId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      developerRoomActionRoute && request.method === "POST" &&
      !developerRoomActionRoute.preview
    ) {
      return jsonResponse(
        {
          deactivation: await deactivateDeveloperRoom(
            request,
            clients,
            actor,
            developerRoomActionRoute.roomId,
          ),
        },
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/developer/overview") {
      requireDeveloper(actor);
      return jsonResponse(
        { overview: await developerOverview(clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/developer/runtime-status") {
      requireDeveloper(actor);
      return jsonResponse(
        { runtime: developerRuntimeStatus() },
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/developer/database-status") {
      requireDeveloper(actor);
      return jsonResponse(
        { database: await developerDatabaseStatus(clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/developer/scheduler-status") {
      requireDeveloper(actor);
      return jsonResponse(
        { scheduler: await developerSchedulerStatus(clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/developer/audit-events") {
      requireDeveloper(actor);
      return jsonResponse(
        await developerAuditEvents(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/developer/activity-events") {
      requireDeveloper(actor);
      return jsonResponse(
        await developerActivityEvents(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/developer/diagnostics") {
      requireDeveloper(actor);
      return jsonResponse(
        { diagnostics: await runDeveloperDiagnostics(request, clients, actor) },
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/availability") {
      return jsonResponse(
        { availability: await listAvailability(request, clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path === "/v1/availability/submissions"
    ) {
      return jsonResponse(
        { availability: await submitAvailability(request, clients, actor) },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path === "/v1/availability/change-requests"
    ) {
      return jsonResponse(
        {
          changeRequest: await requestAvailabilityChange(
            request,
            clients,
            actor,
          ),
        },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "GET" &&
      path === "/v1/availability/change-requests"
    ) {
      return jsonResponse(
        {
          changeRequests: await listAvailabilityChangeRequests(
            request,
            clients,
            actor,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/availability/change-requests/") &&
      path.endsWith("/decision")
    ) {
      const changeRequestId = availabilityDecisionRequestId(path);
      return jsonResponse(
        {
          changeRequest: await decideAvailabilityChange(
            request,
            clients,
            actor,
            changeRequestId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "GET" &&
      path === "/v1/availability/candidates"
    ) {
      return jsonResponse(
        {
          candidates: await listAvailabilityCandidates(
            request,
            clients,
            actor,
          ),
        },
        200,
        corsHeaders,
      );
    }

    if (
      request.method === "POST" &&
      path === "/v1/cleaning/performer-corrections/preview"
    ) {
      return jsonResponse(
        await performerCorrection(request, clients, actor, "preview"),
        200,
        corsHeaders,
      );
    }
    if (
      path === "/v1/cleaning/performer-corrections" &&
      ["POST", "GET"].includes(request.method)
    ) {
      const confirm = request.method === "POST";
      return jsonResponse(
        await performerCorrection(
          request,
          clients,
          actor,
          confirm ? "confirm" : "history",
        ),
        confirm ? 201 : 200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/attempts/current/batch") {
      return jsonResponse(
        await listCurrentAttemptSummaries(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/attempts/current") {
      return jsonResponse(
        { attempt: await currentAttempt(request, clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST") {
      const incidentRoute = checkoutIncidentPath(path);
      if (incidentRoute?.kind === "report") {
        return jsonResponse(
          {
            incident: await reportCheckoutIncident(
              request,
              clients,
              actor,
              incidentRoute.id,
            ),
          },
          201,
          corsHeaders,
        );
      }
      const attemptRoute = attemptCommandPath(path);
      if (attemptRoute) {
        return jsonResponse(
          {
            attempt: await executeAttempt(
              request,
              clients,
              actor,
              attemptRoute.attemptId,
              attemptRoute.action,
            ),
          },
          200,
          corsHeaders,
        );
      }
    }
    if (path === "/v1/checkout-incidents") {
      if (
        request.method !== "GET" ||
        !new URL(request.url).pathname.endsWith("/api/v1/checkout-incidents")
      ) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
      return jsonResponse(
        await listCheckoutIncidents(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    const incidentRoute = checkoutIncidentPath(path);
    if (request.method === "GET" && incidentRoute?.kind === "detail") {
      return jsonResponse(
        {
          incident: await getCheckoutIncident(
            request,
            clients,
            actor,
            incidentRoute.id,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && incidentRoute?.kind === "decision") {
      return jsonResponse(
        {
          incident: await decideCheckoutIncident(
            request,
            clients,
            actor,
            incidentRoute.id,
          ),
        },
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/assignments") {
      const timing = new AssignmentListTiming();
      const assignments = await listAssignments(
        request,
        clients,
        actor,
        undefined,
        timing,
      );
      const response = jsonResponse({ assignments }, 200, {
        ...corsHeaders,
        "server-timing": timing.header(),
      });
      console.info(JSON.stringify(timing.metrics(assignments.length)));
      return response;
    }
    if (
      request.method === "GET" &&
      path === "/v1/assignments/commit-impact"
    ) {
      const timing = new ProjectionReadTiming("assignment_impact", authMs);
      const impact = await assignmentCommitImpact(
        request,
        clients,
        actor,
        timing,
      );
      const response = jsonResponse({ impact }, 200, {
        ...corsHeaders,
        "server-timing": timing.header(),
      });
      const count = impact.committableDrafts.length +
        impact.blockedDrafts.length +
        impact.remainingUnassignedTargets.length;
      console.info(JSON.stringify(timing.metrics(count)));
      return response;
    }
    if (request.method === "POST" && path === "/v1/assignments/commit") {
      return jsonResponse(
        { result: await commitAssignments(request, clients, actor) },
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/assignments/drafts") {
      return jsonResponse(
        { assignment: await saveAssignmentDraft(request, clients, actor) },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "GET" &&
      /^\/v1\/assignments\/[^/]+\/history$/.test(path)
    ) {
      const cleaningTargetId = assignmentTargetIdFromPath(path);
      if (!cleaningTargetId) {
        throw new EdgeError(
          404,
          "ROUTE_NOT_FOUND",
          "요청한 API 경로를 찾을 수 없습니다.",
        );
      }
      return jsonResponse(
        {
          assignments: await assignmentHistory(
            request,
            clients,
            actor,
            cleaningTargetId,
          ),
        },
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/notifications/unread-count") {
      return jsonResponse(
        await getNotificationUnreadCount(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    if (request.method === "GET" && path === "/v1/notifications") {
      return jsonResponse(
        await listNotifications(request, clients, actor),
        200,
        corsHeaders,
      );
    }
    const notificationId = request.method === "POST"
      ? notificationReadPath(path)
      : null;
    if (notificationId) {
      return jsonResponse(
        await markNotificationRead(request, clients, actor, notificationId),
        200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/push-subscriptions/config") {
      if ([...new URL(request.url).searchParams.keys()].length) {
        throw new EdgeError(
          400,
          "INVALID_WEB_PUSH_SUBSCRIPTION",
          "query 항목은 허용되지 않습니다.",
        );
      }
      return jsonResponse(
        await webPushPublicConfig(
          request,
          actor,
          dependencies.webPushCryptoConfig,
        ),
        200,
        { ...corsHeaders, "cache-control": "no-store" },
      );
    }
    if (request.method === "POST" && path === "/v1/push-subscriptions") {
      return jsonResponse(
        await registerWebPushSubscription(
          request,
          clients,
          actor,
          dependencies.webPushCryptoConfig,
        ),
        201,
        corsHeaders,
      );
    }
    const pushTestId = request.method === "POST" ? webPushTestPath(path) : null;
    if (pushTestId) {
      return jsonResponse(
        await requestCurrentDeviceTestPush(
          request,
          clients,
          actor,
          pushTestId,
          dependencies.webPushCryptoConfig,
        ),
        202,
        { ...corsHeaders, "cache-control": "no-store" },
      );
    }
    const pushRetireId = request.method === "POST"
      ? webPushRetirePath(path)
      : null;
    if (pushRetireId) {
      return jsonResponse(
        await retireWebPushSubscription(request, clients, actor, pushRetireId),
        200,
        corsHeaders,
      );
    }

    if (path === "/v1/payroll/adjustment-book") {
      const response = {
        adjustmentBook: await getPayrollAdjustmentBook(
          request,
          clients,
          actor,
          verifiedRequestSessionId(request),
        ),
      };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (
      path === markerBatchPath
    ) {
      const response = await payrollRemittanceMarkers(
        request,
        clients,
        actor,
        verifiedRequestSessionId(request),
      );
      return jsonResponse(response, 200, corsHeaders);
    }
    if (
      path === markerPath || path === `${markerPath}/history` ||
      path === `${markerPath}/reconfirm`
    ) {
      const action = path.endsWith("/history")
        ? "history"
        : path.endsWith("/reconfirm")
        ? "reconfirm"
        : request.method === "PUT"
        ? "set"
        : "get";
      const response = await payrollRemittanceMarker(
        request,
        clients,
        actor,
        verifiedRequestSessionId(request),
        action,
      );
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (path === "/v1/payroll/work-details") {
      const response = await listPayrollWorkDetails(
        request,
        clients,
        actor,
        verifiedRequestSessionId(request),
      );
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (request.method === "GET" && path === "/v1/payroll") {
      const response = await listPayroll(request, clients, actor);
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (request.method === "GET" && path === "/v1/payroll/entries") {
      const response = await listPayrollEntries(request, clients, actor);
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    const payrollCycleMatch = path.match(/^\/v1\/payroll\/([0-9A-Fa-f-]{36})$/);
    if (request.method === "GET" && payrollCycleMatch) {
      const response = {
        payroll: await getPayrollCycle(
          request,
          clients,
          actor,
          payrollCycleMatch[1] ?? "",
        ),
      };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (request.method === "POST" && path === "/v1/payroll/manual-additions") {
      const result = await createManualPayrollAddition(
        request,
        clients,
        actor,
        verifiedRequestSessionId(request),
      );
      return jsonResponse(result, 201, {
        ...corsHeaders,
        "cache-control": "no-store",
      });
    }
    if (request.method === "POST" && path === "/v1/payroll/start") {
      const response = { payroll: await startPayroll(request, clients, actor) };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (
      request.method === "POST" &&
      path === "/v1/payroll/adjustments/corrections"
    ) {
      const response = {
        adjustment: await correctPayrollAdjustment(request, clients, actor),
      };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 201, corsHeaders);
    }
    if (
      request.method === "POST" && path === "/v1/payroll/adjustments/reversals"
    ) {
      const response = {
        adjustment: await reversePayrollSource(request, clients, actor),
      };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 201, corsHeaders);
    }
    if (request.method === "POST" && path === "/v1/payroll/carry-forward") {
      const response = {
        payroll: await carryForwardPayroll(request, clients, actor),
      };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    const lateCarryMatch = path.match(
      /^\/v1\/payroll\/late-earnings\/([^/]+)\/carry$/,
    );
    if (request.method === "POST" && lateCarryMatch) {
      const response = {
        adjustment: await carryLatePayrollEarning(
          request,
          clients,
          actor,
          lateCarryMatch[1] ?? "",
        ),
      };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 201, corsHeaders);
    }
    const paymentResultMatch = path.match(
      /^\/v1\/payroll\/payment-attempts\/([^/]+)\/(check|paid|reopen)$/,
    );
    if (request.method === "POST" && paymentResultMatch) {
      const attemptId = paymentResultMatch[1] ?? "";
      const action = paymentResultMatch[2];
      const paymentResult = action === "check"
        ? await recordPayrollPaymentCheck(request, clients, actor, attemptId)
        : action === "paid"
        ? await recordPayrollPaymentPaid(request, clients, actor, attemptId)
        : await reopenPayrollPayment(request, clients, actor, attemptId);
      const response = { paymentResult };
      assertPayrollResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }

    if (request.method === "GET" && path === "/v1/complaints/sources") {
      const response = await listComplaintInspectionSources(
        request,
        clients,
        actor,
      );
      assertComplaintResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (request.method === "GET" && path === "/v1/complaints") {
      const response = await listComplaints(request, clients, actor);
      assertComplaintResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (request.method === "POST" && path === "/v1/complaints") {
      const response = {
        complaint: await createComplaint(request, clients, actor),
      };
      assertComplaintResponseSize(response);
      return jsonResponse(response, 201, corsHeaders);
    }
    if (
      request.method === "POST" && path === "/v1/complaints/manual-penalties"
    ) {
      const response = {
        complaint: await createManualMaidPenalty(request, clients, actor),
      };
      assertComplaintResponseSize(response);
      return jsonResponse(response, 201, corsHeaders);
    }
    const complaintRoute = complaintPath(path);
    if (
      complaintRoute &&
      request.method === "GET" &&
      complaintRoute.kind === "detail"
    ) {
      const response = {
        complaint: await complaintDetail(
          clients,
          actor,
          complaintRoute.complaintId,
        ),
      };
      assertComplaintResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (
      complaintRoute &&
      request.method === "GET" &&
      complaintRoute.kind === "history"
    ) {
      const response = await complaintHistory(
        request,
        clients,
        actor,
        complaintRoute.complaintId,
      );
      assertComplaintResponseSize(response);
      return jsonResponse(response, 200, corsHeaders);
    }
    if (
      complaintRoute &&
      request.method === "POST" &&
      complaintRoute.kind !== "detail" &&
      complaintRoute.kind !== "history"
    ) {
      const mutation = await mutateComplaint(
        request,
        clients,
        actor,
        complaintRoute.complaintId,
        complaintRoute.kind,
      );
      const response = complaintRoute.kind === "rework"
        ? mutation
        : { complaint: mutation };
      assertComplaintResponseSize(response);
      return jsonResponse(
        response,
        complaintRoute.kind === "rework" ? 201 : 200,
        corsHeaders,
      );
    }

    if (request.method === "GET" && path === "/v1/reservations") {
      const result = await listReservations(request, clients, actor);
      return jsonResponse(
        Array.isArray(result) ? { reservations: result } : result,
        200,
        corsHeaders,
      );
    }
    if (request.method === "POST" && path === "/v1/reservations") {
      return jsonResponse(
        { reservation: await createReservation(request, clients, actor) },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path === "/v1/reservations/bookability/preview"
    ) {
      return jsonResponse(
        {
          preview: await previewReservationBookability(
            request,
            clients,
            actor,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path === "/v1/reservations/cleaning-requests"
    ) {
      return jsonResponse(
        {
          cleaningRequest: await createManualCleaningRequest(
            request,
            clients,
            actor,
          ),
        },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/reservations/cleaning-requests/") &&
      path.endsWith("/cancel")
    ) {
      return jsonResponse(
        {
          cleaningRequest: await cancelManualCleaningRequest(
            request,
            clients,
            actor,
            cleaningTargetIdFromPath(path),
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path === "/v1/reservations/transitions/process"
    ) {
      return jsonResponse(
        {
          transitions: await processReservationTransitions(
            request,
            clients,
            actor,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/reservations/") &&
      path.endsWith("/room-change/preview")
    ) {
      return jsonResponse(
        {
          preview: await previewReservationRoomMove(
            request,
            clients,
            actor,
            reservationRoomMoveIdFromPath(path, "preview"),
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/reservations/") &&
      /^\/v1\/reservations\/[^/]+\/room-change$/.test(path)
    ) {
      return jsonResponse(
        {
          result: await commitReservationRoomMove(
            request,
            clients,
            actor,
            reservationRoomMoveIdFromPath(path, "commit"),
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/reservations/") &&
      path.endsWith("/manual-checkout")
    ) {
      return jsonResponse(
        {
          reservation: await manualCheckoutReservation(
            request,
            clients,
            actor,
            reservationIdFromPath(path, "manual-checkout"),
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/reservations/") &&
      path.endsWith("/cancel")
    ) {
      return jsonResponse(
        {
          reservation: await cancelReservation(
            request,
            clients,
            actor,
            reservationIdFromPath(path, "cancel"),
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "PATCH" &&
      path.startsWith("/v1/reservations/")
    ) {
      return jsonResponse(
        {
          reservation: await changeReservation(
            request,
            clients,
            actor,
            reservationIdFromPath(path),
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "GET" &&
      path.startsWith("/v1/reservations/")
    ) {
      return jsonResponse(
        {
          reservation: await getReservation(
            request,
            clients,
            actor,
            reservationIdFromPath(path),
          ),
        },
        200,
        corsHeaders,
      );
    }

    if (
      request.method === "PUT" &&
      /^\/v1\/room-types\/[^/]+\/cleaning-fee$/.test(path)
    ) {
      const response = jsonResponse(
        {
          roomType: await setRoomTypeCleaningFee(
            request,
            clients,
            actor,
            path.split("/")[3],
          ),
        },
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (request.method === "GET" && path === "/v1/room-types") {
      const response = jsonResponse(
        { items: await listRoomTypes(request, clients, actor) },
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (request.method === "POST" && path === "/v1/rooms/fixed-memos/batch") {
      const response = jsonResponse(
        await roomFixedMemosBatch(request, clients, actor),
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (
      (request.method === "GET" || request.method === "PUT") &&
      /^\/v1\/rooms\/[^/]+\/fixed-memo$/.test(path)
    ) {
      const { roomId } = roomPathIds(path);
      const response = jsonResponse(
        { fixedMemo: await roomFixedMemo(request, clients, actor, roomId) },
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (request.method === "GET" && path === "/v1/rooms/candles") {
      const response = jsonResponse(
        await listRoomCandles(request, clients, actor),
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (request.method === "GET" && path === "/v1/rooms/recovery-candidates") {
      const response = jsonResponse(
        await listRecoveryCandidates(request, clients, actor),
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (request.method === "GET" && path === "/v1/rooms") {
      const timing = new ProjectionReadTiming("rooms", authMs);
      const serviceDate = roomListServiceDate(request);
      const rooms = await listRooms(
        request,
        clients,
        actor,
        serviceDate,
        timing,
      );
      const serializeStart = performance.now();
      const response = jsonResponse({ rooms }, 200, {
        ...corsHeaders,
        "cache-control": "no-store",
        "server-timing": timing.header(),
      });
      const serialized = performance.now();
      console.info(JSON.stringify(timing.roomMetrics(rooms.length, {
        firstRequest,
        defaultDate: serviceDate === null,
        projectionMode: rooms[0]?.projectionMode,
        auth: authTiming,
        serialize: serialized - serializeStart,
        total: serialized - started,
      })));
      return response;
    }
    const operationBlocksReadMatch = request.method === "GET"
      ? /^\/v1\/rooms\/([^/]+)\/operation-blocks$/.exec(path)
      : null;
    if (operationBlocksReadMatch) {
      const response = jsonResponse(
        await listRoomOperationBlocks(
          request,
          clients,
          actor,
          operationBlocksReadMatch[1],
        ),
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const roomReportsMatch = request.method === "GET"
      ? /^\/v1\/rooms\/([^/]+)\/reports$/.exec(path)
      : null;
    if (roomReportsMatch) {
      const response = jsonResponse(
        await listRoomReports(request, clients, actor, roomReportsMatch[1]),
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const roomIssuesReadMatch = request.method === "GET"
      ? /^\/v1\/rooms\/([^/]+)\/issues$/.exec(path)
      : null;
    if (roomIssuesReadMatch) {
      const response = jsonResponse(
        await listRoomIssues(
          request,
          clients,
          actor,
          roomIssuesReadMatch[1],
        ),
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const roomEventsReadMatch = request.method === "GET"
      ? /^\/v1\/rooms\/([^/]+)\/events$/.exec(path)
      : null;
    if (roomEventsReadMatch) {
      const params = new URL(request.url).searchParams;
      const limitValues = params.getAll("limit");
      if (
        [...params.keys()].some((key) => key !== "limit") ||
        limitValues.length > 1
      ) {
        throw new EdgeError(
          400,
          "VALIDATION_ERROR",
          "limit 외의 query 또는 중복 limit은 사용할 수 없습니다.",
        );
      }
      const rawLimit = limitValues[0] ?? "30";
      if (!/^(?:[1-9]|[1-4]\d|50)$/.test(rawLimit)) {
        throw new EdgeError(
          400,
          "VALIDATION_ERROR",
          "limit은 1~50의 정수여야 합니다.",
        );
      }
      const limit = Number(rawLimit);
      const response = jsonResponse(
        await listRoomEvents(
          request,
          clients,
          actor,
          roomEventsReadMatch[1],
          limit,
        ),
        200,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (
      request.method === "PATCH" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/master-data")
    ) {
      const { roomId } = roomPathIds(path);
      return jsonResponse(
        { room: await changeRoomMasterData(request, clients, actor, roomId) },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/operation-blocks")
    ) {
      const { roomId } = roomPathIds(path);
      return jsonResponse(
        {
          operation: await createRoomOperationBlock(
            request,
            clients,
            actor,
            roomId,
          ),
        },
        201,
        corsHeaders,
      );
    }
    if (readinessResolution) {
      const resolution = await getRoomReadinessResolution(
        request,
        clients,
        actor,
        readinessResolution[1],
      );
      return jsonResponse({ resolution }, 200, corsHeaders);
    }
    if (fieldReadiness) {
      const confirmation = await confirmRoomFieldReadiness(
        request,
        clients,
        actor,
        fieldReadiness[1],
      );
      return jsonResponse({ confirmation }, 200, corsHeaders);
    }
    if (initialReadiness) {
      const confirmation = await confirmRoomInitialReadiness(
        request,
        clients,
        actor,
        initialReadiness[1],
      );
      return jsonResponse({ confirmation }, 200, corsHeaders);
    }
    const readyCorrectionPath = request.method === "POST"
      ? roomReadyCorrectionPath(path)
      : null;
    if (readyCorrectionPath) {
      const response = readyCorrectionPath.preview
        ? {
          preview: await previewRoomReadyCorrection(
            request,
            clients,
            actor,
            readyCorrectionPath.roomId,
          ),
        }
        : {
          correction: await applyRoomReadyCorrection(
            request,
            clients,
            actor,
            readyCorrectionPath.roomId,
          ),
        };
      return jsonResponse(response, 200, {
        ...corsHeaders,
        "cache-control": "no-store",
      });
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/occupancy-corrections")
    ) {
      const { roomId } = roomPathIds(path);
      return jsonResponse(
        {
          correction: await correctRoomOccupancy(
            request,
            clients,
            actor,
            roomId,
          ),
        },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") &&
      path.endsWith("/display-status-overrides")
    ) {
      const { roomId } = roomPathIds(path);
      return jsonResponse(
        {
          statusOverride: await overrideRoomDisplayStatus(
            request,
            clients,
            actor,
            roomId,
          ),
        },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/release")
    ) {
      const { roomId, blockId } = roomPathIds(path);
      if (!blockId) {
        throw new EdgeError(
          400,
          "VALIDATION_ERROR",
          "객실 차단 경로가 올바르지 않습니다.",
        );
      }
      return jsonResponse(
        {
          operation: await releaseRoomOperationBlock(
            request,
            clients,
            actor,
            roomId,
            blockId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/candles")
    ) {
      const { roomId } = roomPathIds(path);
      const response = jsonResponse(
        {
          operation: await setRoomCandleCount(request, clients, actor, roomId),
        },
        201,
        corsHeaders,
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/issues")
    ) {
      const { roomId } = roomPathIds(path);
      return jsonResponse(
        { operation: await reportRoomIssue(request, clients, actor, roomId) },
        201,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/resolve")
    ) {
      const { roomId, issueId } = roomPathIds(path);
      if (!issueId) {
        throw new EdgeError(
          400,
          "VALIDATION_ERROR",
          "객실 이슈 경로가 올바르지 않습니다.",
        );
      }
      return jsonResponse(
        {
          operation: await resolveRoomIssue(
            request,
            clients,
            actor,
            roomId,
            issueId,
          ),
        },
        200,
        corsHeaders,
      );
    }
    if (
      request.method === "POST" &&
      path.startsWith("/v1/rooms/") && path.endsWith("/pin-sync-events")
    ) {
      const { roomId } = roomPathIds(path);
      return jsonResponse(
        { operation: await recordRoomPinSync(request, clients, actor, roomId) },
        201,
        corsHeaders,
      );
    }
    const roomDetailId = request.method === "GET"
      ? roomDetailIdFromPath(path)
      : null;
    if (roomDetailId) {
      return jsonResponse(
        { room: await getRoom(request, clients, actor, roomDetailId) },
        200,
        corsHeaders,
      );
    }

    throw new EdgeError(
      404,
      "ROUTE_NOT_FOUND",
      "요청한 API 경로를 찾을 수 없습니다.",
    );
  } catch (error) {
    if (error instanceof HttpAdmissionError) {
      error = new EdgeError(
        error.status,
        error.code,
        "현재 작업을 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.",
      );
    }
    const photoDiagnostic = photoFailureDiagnostic(error, id);
    if (photoDiagnostic) console.error(JSON.stringify(photoDiagnostic));
    const safeError =
      error instanceof PhotoError || error instanceof PhotoUploadContractError
        ? photoError(error)
        : null;
    let responseError = safeError
      ? new EdgeError(
        safeError.statusCode,
        safeError.code,
        "사진 작업 조건을 확인해 주세요.",
        photoErrorHeaders(safeError.code, photoTiming?.header()),
      )
      : error;
    const source = authorizationSourceForPath(path);
    if (
      responseError instanceof EdgeError && actor && clients && source &&
      isAuthorizationDeniedCode(responseError.code)
    ) {
      try {
        await recordAuthorizationDenied(
          clients,
          actor,
          source,
          responseError.code,
        );
      } catch (activityError) {
        responseError = activityError;
      }
    }
    const pinOperation = roomPinOperation(request.method, path);
    if (pinOperation) {
      corsHeaders["cache-control"] = "no-store";
      const diagnostic = roomPinFailureDiagnostic(
        pinOperation,
        id,
        responseError instanceof EdgeError ? responseError.status : 500,
        responseError instanceof EdgeError
          ? responseError.code
          : "INTERNAL_SERVER_ERROR",
      );
      if (diagnostic) console.error(JSON.stringify(diagnostic));
      // The generic handler must not emit a second unbounded error record.
      if (!(responseError instanceof EdgeError)) {
        responseError = new EdgeError(
          500,
          "INTERNAL_SERVER_ERROR",
          "서버 오류가 발생했습니다.",
        );
      }
    }
    return errorResponse(responseError, id, corsHeaders);
  }
}

if (import.meta.main) {
  Deno.serve((request) => handleApiRequest(request));
}
import { roomPinTransferResponse } from "../_shared/room-pin-transfer-api.ts";
import { handleRoomPinRecovery } from "../_shared/room-pin-recovery-api.ts";
import {
  roomPinFailureDiagnostic,
  roomPinOperation,
} from "../_shared/room-pin-diagnostic.ts";
