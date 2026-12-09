import { admissionConfig, assertAdmissionTarget, withAdmissionRpc, withAtomicAdmissionRpc } from './modules/developer-reset/http-admission.js';
import { installHttpAdmission } from './modules/developer-reset/http-admission-node.js';
import cors from '@fastify/cors';
import { randomUUID } from 'node:crypto';
import { roomPinOperation, roomPinFailureDiagnostic } from './lib/room-pin-diagnostic.js';
import { RoomPinTransfer } from './modules/rooms/room-pin-transfer.js';
import { GoogleRoomPinImportSource } from './modules/rooms/google-sheets-pin-import.js';
import { roomPinImportCredentials } from './modules/rooms/google-sheets-pin.js';
import { roomPinTransferDatabaseError } from './modules/rooms/room-pin-transfer-http.js';
import { createRoomPinTransferRoutes } from './modules/rooms/room-pin-transfer.routes.js';
import { RoomPinRecovery } from './modules/rooms/room-pin-recovery.js';
import { createRoomPinRecoveryRoutes } from './modules/rooms/room-pin-recovery.routes.js';
import { createDeveloperResetPreviewRoutes, SupabaseResetPreviewService, type ResetPreviewService } from './modules/developer-reset/reset-preview.routes.js';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { AppEnv } from './config/env.js';
import { loggerOptions, safeRequestLog } from './config/logger.js';
import { type Actor, canManageAccounts } from './domain/actor.js';
import { requestHash } from './lib/command.js';
import { AppError } from './lib/app-error.js';
import { apiTimingEligible, apiTimingHeaders } from './lib/api-timing.js';
import { createSupabaseClients, type SupabaseClients } from './lib/supabase.js';
import { createAccountRoutes } from './modules/accounts/account.routes.js';
import { type AccountService, SupabaseAccountService } from './modules/accounts/account.service.js';
import { createAuthRoutes } from './modules/auth/auth.routes.js';
import { type AuthService, SupabaseAuthService } from './modules/auth/auth.service.js';
import { createAvailabilityRoutes } from './modules/availability/availability.routes.js';
import {
  type AvailabilityService,
  SupabaseAvailabilityService
} from './modules/availability/availability.service.js';
import { createAssignmentRoutes } from './modules/assignments/assignment.routes.js';
import { type AssignmentService, SupabaseAssignmentService } from './modules/assignments/assignment.service.js';
import {
  createAssignmentDurationPolicyRoutes,
  createAssignmentPreviewRoutes
} from './modules/assignments/assignment-preview.routes.js';
import {
  type AssignmentPreviewService,
  SupabaseAssignmentPreviewService
} from './modules/assignments/assignment-preview.service.js';
import { checkoutIncidentCollectionGuard, createCheckoutIncidentRoutes } from './modules/checkout-incidents/checkout-incident.routes.js';
import { type CheckoutIncidentService, SupabaseCheckoutIncidentService } from './modules/checkout-incidents/checkout-incident.service.js';
import { RecleanTemplates } from './modules/cleaning-templates/reclean-templates.js';
import { createRecleanTemplateRoutes } from './modules/cleaning-templates/reclean-template.routes.js';
import { createRoomCatalogImportRoutes } from './modules/rooms/room-catalog-import.routes.js';
import { RoomCatalogImportService } from './modules/rooms/room-catalog-import.js';
import { createCleaningTemplateRoutes } from './modules/cleaning-templates/cleaning-template.routes.js';
import {
  type CleaningTemplateService,
  SupabaseCleaningTemplateService
} from './modules/cleaning-templates/cleaning-template.service.js';
import { createCleaningHistoryRoutes } from './modules/cleaning-history/cleaning-history.routes.js';
import { type CleaningHistoryService, SupabaseCleaningHistoryService } from './modules/cleaning-history/cleaning-history.service.js';
import { createWorkHistoryRoutes } from './modules/work-history/work-history.routes.js';
import { type WorkHistoryService, SupabaseWorkHistoryService } from './modules/work-history/work-history.service.js';
import { createComplaintRoutes } from './modules/complaints/complaint.routes.js';
import { type ComplaintService, SupabaseComplaintService } from './modules/complaints/complaint.service.js';
import { createNotificationRoutes } from './modules/notifications/notification.routes.js';
import { createPerformerCorrectionRoutes } from './modules/assignments/performer-corrections.routes.js';
import type { PerformerCorrectionRpc } from './modules/assignments/performer-corrections.js';
import { createCurrentAttemptBatchRoutes } from './modules/assignments/current-attempt-batch.routes.js';
import type { CurrentAttemptBatchRpc } from './modules/assignments/current-attempt-batch.js';
import {
  type NotificationService,
  SupabaseNotificationService
} from './modules/notifications/notification.service.js';
import { createPayrollRoutes } from './modules/payroll/payroll.routes.js';
import { payrollAdjustmentBookGuard } from './modules/payroll/payroll-adjustment-book.js';
import { payrollWorkDetailsGuard } from './modules/payroll/payroll-work-details-guard.js';
import { payrollRemittanceGuard } from './modules/payroll/payroll-remittance-guard.js';
import { type PayrollService, SupabasePayrollService } from './modules/payroll/payroll.service.js';
import { createPhotoHttpServices, createPhotoRoutes, type PhotoHttpServices, webRequest } from './modules/photos/photo.routes.js';
import { photoError } from './modules/photos/photo-service.js';
import { createPhotoRuntimeDependencies } from './modules/photos/photo.runtime.js';
import { createWebPushSubscriptionRoutes } from './modules/push-subscriptions/web-push-subscription.routes.js';
import { SupabaseWebPushSubscriptionService, type WebPushSubscriptionService } from './modules/push-subscriptions/web-push-subscription.service.js';
import { createReservationRoutes } from './modules/reservations/reservation.routes.js';
import {
  type ReservationService,
  SupabaseReservationService
} from './modules/reservations/reservation.service.js';
import { createDeveloperRoomCatalogRoutes, createRoomRoutes, createRoomTypeRoutes } from './modules/rooms/room.routes.js';
import { type RoomService, SupabaseRoomService } from './modules/rooms/room.service.js';
import { createRoomPinSheetOperationsRoutes } from './modules/rooms/room-pin-sheet-operations.routes.js';
import {
  type RoomPinSheetOperationsService,
  SupabaseRoomPinSheetOperationsService
} from './modules/rooms/room-pin-sheet-operations.service.js';
import { createSubmissionRoutes } from './modules/submissions/submission.routes.js';
import { createLimitedAttemptRoutes, limitedAttemptPathGuard } from './modules/limited-attempts/limited-attempt.routes.js';
import { LimitedAttemptService } from './modules/limited-attempts/limited-attempt.service.js';
import { type SubmissionService, SupabaseSubmissionService } from './modules/submissions/submission.service.js';
import { createPostApprovalRoomIssueModule, type PostApprovalRoomIssueModuleServices } from './modules/post-approval-room-issues/post-approval-room-issue.module.js';
import { createLazyPostApprovalRoomIssueRuntime, createPostApprovalRoomIssueRuntime } from './modules/post-approval-room-issues/post-approval-room-issue.runtime.js';

export interface AppServices {
  auth: AuthService;
  accounts: AccountService;
  availability: AvailabilityService;
  assignments?: AssignmentService;
  assignmentPreview?: AssignmentPreviewService;
  currentAttemptBatchRpc?: CurrentAttemptBatchRpc;
  performerCorrectionRpc?: PerformerCorrectionRpc;
  rooms: RoomService;
  roomCatalogImport?: RoomCatalogImportService;
  roomPinSheetOperations?: RoomPinSheetOperationsService;
  roomPinTransfer?: RoomPinTransfer;
  roomPinRecovery?: RoomPinRecovery;
  resetPreview?: ResetPreviewService;
  reservations: ReservationService;
  payroll: PayrollService;
  complaints?: ComplaintService;
  notifications?: NotificationService;
  webPushSubscriptions?: WebPushSubscriptionService;
  checkoutIncidents?: CheckoutIncidentService;
  cleaningTemplates?: CleaningTemplateService;
  recleanTemplates?: RecleanTemplates;
  cleaningHistory?: CleaningHistoryService;
  workHistory?: WorkHistoryService;
}

export interface BuildAppOptions {
  env: AppEnv;
  services?: AppServices;
  logger?: boolean;
  photoServices?: PhotoHttpServices;
  submissionService?: SubmissionService;
  limitedAttemptService?: LimitedAttemptService;
  /** Optional dependency override; defaults to the shared backend runtime. */
  postApprovalRoomIssueServices?: PostApprovalRoomIssueModuleServices;
}

function bearerToken(authorization: string | undefined): string {
  if (!authorization?.startsWith('Bearer ')) {
    throw new AppError(401, 'MISSING_ACCESS_TOKEN', '로그인이 필요합니다.');
  }

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) {
    throw new AppError(401, 'MISSING_ACCESS_TOKEN', '로그인이 필요합니다.');
  }
  return token;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger === false ? false : { ...loggerOptions(options.env.LOG_LEVEL), serializers: { req: safeRequestLog } },
    requestIdHeader: false,
    genReqId: request => {
      if (roomPinOperation(request.method ?? '', request.url ?? '')) return randomUUID();
      const supplied = request.headers['x-request-id'];
      return typeof supplied === 'string' && supplied ? supplied : randomUUID();
    },
    trustProxy: true
  });
  const requestStarts = new WeakMap<object, number>();
  app.addHook('onRequest', async (request) => { requestStarts.set(request, performance.now()); });
  app.addHook('onSend', async (request, reply, payload) => {
    const started = requestStarts.get(request);
    const path = (request.raw.url ?? '/').split('?')[0] ?? '/';
    if (started !== undefined && apiTimingEligible(request.method, path, reply.statusCode)) {
      const headers = apiTimingHeaders(performance.now() - started,
        String(reply.getHeader('server-timing') ?? ''), String(reply.getHeader('access-control-expose-headers') ?? ''));
      reply.headers(headers);
    }
    return payload;
  });

  let services = options.services;
  let submissionService = options.submissionService;
  let runtimeClients: SupabaseClients | undefined;
  const operationConfig = admissionConfig(options.env.DEVELOPER_OPERATION_ADMISSION_MODE,
    options.env.DEVELOPER_OPERATION_TARGET, options.env.DEVELOPER_OPERATION_BUDGET_MS);
  assertAdmissionTarget(operationConfig, options.env.SUPABASE_URL);
  const clientsForRuntime = () => {
    if (!runtimeClients) {
      runtimeClients = createSupabaseClients(options.env);
      if (operationConfig) {
        runtimeClients.operationAdmission = operationAdmission;
        runtimeClients.admin = withAdmissionRpc(withAtomicAdmissionRpc(runtimeClients.admin, {
          config: operationConfig,
          error: () => new AppError(503, 'OPERATION_ATOMIC_RPC_UNAVAILABLE', '현재 작업을 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.'),
        }), operationAdmission);
      }
    }
    return runtimeClients;
  };
  const operationAdmission = installHttpAdmission(app, {
    config: operationConfig,
    clients: clientsForRuntime,
  });
  const photoRuntime = createPhotoRuntimeDependencies(options.env);
  if (!services) {
    const clients = clientsForRuntime();
    services = {
      auth: new SupabaseAuthService(clients, options.env.ACCOUNT_PHONE_PEPPER),
      accounts: new SupabaseAccountService(clients, options.env.ACCOUNT_PHONE_PEPPER),
      roomCatalogImport: new RoomCatalogImportService((name, args) => clients.admin.rpc(name, args), requestHash,
        (status, code, message) => new AppError(status, code, message)),
      availability: new SupabaseAvailabilityService(clients),
      resetPreview: new SupabaseResetPreviewService(async (name, args, signal) => {
        const { data, error } = await clients.admin.rpc(name, args).abortSignal(signal);
        return { data, error };
      }),
      roomPinRecovery: new RoomPinRecovery((name, args) => clients.admin.rpc(name, args), () => ({
        key: options.env.ROOM_PIN_KEY_BASE64, keyVersion: options.env.ROOM_PIN_KEY_VERSION,
        keyring: JSON.parse(options.env.ROOM_PIN_KEYRING_JSON) as Record<string, string>,
        environment: options.env.APP_ENV, projectRef: options.env.SUPABASE_PROJECT_REF ?? 'local'
      }), () => options.env.ROOM_PIN_TRANSFER_HMAC_SECRET),
      roomPinTransfer: new RoomPinTransfer(async (name, args) => {
        const { data, error } = await clients.admin.rpc(name, args);
        if (error) throw roomPinTransferDatabaseError(error.message);
        return data;
      }, {
        key: options.env.ROOM_PIN_KEY_BASE64, keyVersion: options.env.ROOM_PIN_KEY_VERSION,
        keyring: JSON.parse(options.env.ROOM_PIN_KEYRING_JSON) as Record<string, string>,
        environment: options.env.APP_ENV, projectRef: options.env.SUPABASE_PROJECT_REF ?? 'local'
      }, new GoogleRoomPinImportSource(options.env.ROOM_PIN_IMPORT_SPREADSHEET_ID ?? '',
        options.env.ROOM_PIN_IMPORT_SHEET_ID ? Number(options.env.ROOM_PIN_IMPORT_SHEET_ID) : -1,
        roomPinImportCredentials(name => options.env[name as keyof typeof options.env] as string | undefined),
        options.env.GOOGLE_SHEETS_SPREADSHEET_ID), options.env.ROOM_PIN_TRANSFER_HMAC_SECRET),
      assignments: new SupabaseAssignmentService(clients),
      assignmentPreview: new SupabaseAssignmentPreviewService(clients),
      rooms: new SupabaseRoomService(clients, {
        key: options.env.ROOM_PIN_KEY_BASE64,
        keyVersion: options.env.ROOM_PIN_KEY_VERSION,
        keyring: JSON.parse(options.env.ROOM_PIN_KEYRING_JSON) as Record<string, string>,
        environment: options.env.APP_ENV,
        projectRef: options.env.SUPABASE_PROJECT_REF ?? 'local'
      }, options.env.INSPECTION_CURSOR_HMAC_SECRET),
      roomPinSheetOperations: new SupabaseRoomPinSheetOperationsService(clients, {
        target: {
          environment: options.env.APP_ENV,
          projectRef: options.env.SUPABASE_PROJECT_REF ?? 'local',
          spreadsheetId: options.env.GOOGLE_SHEETS_SPREADSHEET_ID ?? '',
          tab: options.env.GOOGLE_SHEETS_ROOM_PIN_TAB ?? ''
        },
        serviceAccount: {
          email: options.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL ?? '',
          privateKeyPem: options.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY ?? ''
        },
        crypto: {
          key: options.env.ROOM_PIN_KEY_BASE64,
          keyVersion: options.env.ROOM_PIN_KEY_VERSION,
          keyring: JSON.parse(options.env.ROOM_PIN_KEYRING_JSON) as Record<string, string>,
          environment: options.env.APP_ENV,
          projectRef: options.env.SUPABASE_PROJECT_REF ?? 'local'
        }
      }, operationConfig ? { admission: { target: operationConfig.target } } : {}),
      reservations: new SupabaseReservationService(
        clients,
        options.env.RESERVATION_PII_KEY_BASE64,
        options.env.RESERVATION_PII_KEY_VERSION,
        options.env.RESERVATION_GUEST_NAME_PEPPER,
        JSON.parse(options.env.RESERVATION_PII_KEYRING_JSON) as Record<string, string>
      ),
      payroll: new SupabasePayrollService(clients, options.env.PAYROLL_CURSOR_HMAC_SECRET),
      complaints: new SupabaseComplaintService(clients, options.env.PAYROLL_CURSOR_HMAC_SECRET),
      notifications: new SupabaseNotificationService(
        clients,
        options.env.NOTIFICATION_CURSOR_HMAC_SECRET
      ),
      webPushSubscriptions: new SupabaseWebPushSubscriptionService(clients, {
        key: options.env.WEB_PUSH_SUBSCRIPTION_KEY_BASE64,
        keyVersion: options.env.WEB_PUSH_SUBSCRIPTION_KEY_VERSION,
        keyring: JSON.parse(options.env.WEB_PUSH_SUBSCRIPTION_KEYRING_JSON) as Record<string,string>,
        bindingSecret: options.env.WEB_PUSH_BINDING_DIGEST_SECRET,
        vapidKeyVersion: options.env.VAPID_CURRENT_KEY_VERSION,
        vapidPublicKey: options.env.VAPID_PUBLIC_KEY,
        vapidPublicKeyring: JSON.parse(options.env.VAPID_PUBLIC_KEYRING_JSON) as Record<string,string>
      }),
      checkoutIncidents: new SupabaseCheckoutIncidentService(clients, options.env.INSPECTION_CURSOR_HMAC_SECRET),
      cleaningTemplates: new SupabaseCleaningTemplateService(clients),
      recleanTemplates: new RecleanTemplates((name, args) => clients.admin.rpc(name, args), requestHash,
        (status, code, message) => new AppError(status, code, message)),
      cleaningHistory: new SupabaseCleaningHistoryService(clients),
      workHistory: new SupabaseWorkHistoryService(clients)
    };
    submissionService ??= new SupabaseSubmissionService(
      clients,
      options.env.INSPECTION_CURSOR_HMAC_SECRET
    );
  }

  if (services.checkoutIncidents) app.addHook('onRequest', checkoutIncidentCollectionGuard);
  app.addHook('onRequest', payrollAdjustmentBookGuard);
  app.addHook('onRequest', payrollWorkDetailsGuard);
  app.addHook('onRequest', payrollRemittanceGuard);
  app.addHook('onRequest', limitedAttemptPathGuard);
  await app.register(helmet, { global: true });
  await app.register(rateLimit, { global: true, max: 120, timeWindow: '1 minute' });
  await app.register(cors, {
    credentials: true,
    origin(origin, callback) {
      if (!origin || options.env.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('허용되지 않은 Origin입니다.'), false);
    }
  });

  // Fastify automatically adds HEAD for GET and decodes path parameters.
  // Supplemental APIs intentionally expose only the reviewed canonical methods
  // and paths; keep this guard scoped so existing siblings retain their policy.
  // CORS precedes this guard so browser clients can read safe 404 responses.
  app.addHook('onRequest', async (request, reply) => {
    const rawPath = (request.raw.url ?? '/').split('?')[0] ?? '/';
    const decoded = rawPath.split('/').map(segment => {
      try { return decodeURIComponent(segment); } catch { return segment; }
    }).join('/');
    const familyPath = decoded.replace(/\/+/g, '/').replace(/\/+$/, '');
    const supplemental = /^\/v1\/cleaning-history\/submissions\/[^/]+\/supplemental-room-issues(?:\/|$)/.test(familyPath)
      || /^\/v1\/post-approval-room-issue-evidence(?:-uploads)?(?:\/|$)/.test(familyPath);
    if (!supplemental) return;
    reply.header('cache-control', 'no-store');
    if (rawPath !== decoded || rawPath !== familyPath || !['GET', 'POST', 'OPTIONS'].includes(request.method)) {
      return reply.code(404).send({
        error: { code: 'ROUTE_NOT_FOUND', message: '요청한 API 경로를 찾을 수 없습니다.' },
        requestId: 'unavailable'
      });
    }
  });

  app.decorateRequest('actor');
  app.decorate('authenticate', async (request) => {
    request.actor = await services.auth.authenticate(bearerToken(request.headers.authorization));
  });
  app.decorate('requirePasswordChanged', async (request) => {
    if (request.actor.mustChangePassword) {
      throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '계속하려면 먼저 임시 비밀번호를 변경해 주세요.');
    }
  });
  app.decorate('requireAccountManager', async (request) => {
    if (!canManageAccounts(request.actor.role)) {
      throw new AppError(403, 'ACCOUNT_MANAGER_REQUIRED', '계정 관리 권한이 필요합니다.');
    }
  });
  app.decorate('requireAdmin', async (request) => {
    if (request.actor.role !== 'admin') {
      throw new AppError(403, 'ADMIN_REQUIRED', '관리자만 접근할 수 있습니다.');
    }
  });
  app.decorate('requireDeveloper', async (request) => {
    if (request.actor.role !== 'developer') {
      throw new AppError(403, 'DEVELOPER_REQUIRED', '개발자만 접근할 수 있습니다.');
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (request.method === 'POST' && request.routeOptions.url === '/v1/rooms/:roomId/initial-readiness/confirm') {
      reply.header('Cache-Control', 'no-store');
      if (error instanceof Error && 'code' in error &&
          (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY')) {
        error = new AppError(400, 'ROOM_INITIAL_READINESS_INVALID_INPUT', '현재 객실 버전과 현장 확인이 필요합니다.');
      }
    }
    const roomReadyCorrection = request.method === 'POST'
      && ['/v1/rooms/:roomId/ready-correction', '/v1/rooms/:roomId/ready-correction/preview'].includes(request.routeOptions.url ?? '');
    if (roomReadyCorrection) {
      // Parsing and authorization can fail before the route sets its response headers.
      reply.header('Cache-Control', 'no-store');
      if (error instanceof Error && 'code' in error
        && (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY')) {
        error = new AppError(400, 'ROOM_READY_CORRECTION_INVALID_INPUT', '객실 상태 변경 입력이 올바르지 않습니다.');
      }
    }
    const roomTypeFee = request.method === 'PUT'
      && request.routeOptions.url === '/v1/room-types/:roomTypeId/cleaning-fee';
    if (roomTypeFee) {
      reply.header('Cache-Control','no-store');
      if (error instanceof Error && 'code' in error
        && (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY')) {
        error = new AppError(400,'ROOM_TYPE_CLEANING_FEE_INVALID','청소 단가 입력이 올바르지 않습니다.');
      }
    }
    const pinOperation = roomPinOperation(request.method, request.raw.url ?? '');
    if (pinOperation) {
      reply.header('Cache-Control', 'no-store');
      if (pinOperation === 'confirm-sheet' && error instanceof Error && 'code' in error) {
        if (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
          error = new AppError(400, 'VALIDATION_ERROR', '올바른 JSON 요청이 필요합니다.');
        } else if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
          error = new AppError(413, 'REQUEST_TOO_LARGE', '요청 본문이 너무 큽니다.');
        } else if (error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
          error = new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON 요청이 필요합니다.');
        }
      }
      const diagnostic = roomPinFailureDiagnostic(pinOperation, request.id,
        error instanceof AppError ? error.statusCode : error instanceof ZodError ? 400 : 500,
        error instanceof AppError ? error.code : 'INTERNAL_SERVER_ERROR');
      if (diagnostic) app.log.error(diagnostic, 'PIN request failed');
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: '요청 값이 올바르지 않습니다.',
          details: error.issues
        },
        requestId: request.id
      });
    }
    if (error instanceof AppError) {
      if (error.headers) {
        reply.headers(error.headers);
      }
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.conflict ? { conflict: error.conflict } : {})
        },
        requestId: request.id
      });
    }

    if (!pinOperation) request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send({
      error: { code: 'INTERNAL_SERVER_ERROR', message: '서버 오류가 발생했습니다.' },
      requestId: request.id
    });
  });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'room-management-system-backend',
    timestamp: new Date().toISOString()
  }));

  await app.register(createAuthRoutes(services.auth), { prefix: '/v1/auth' });
  await app.register(createAccountRoutes(services.accounts), { prefix: '/v1/accounts' });
  await app.register(createAvailabilityRoutes(services.availability), { prefix: '/v1/availability' });
  await app.register(createPerformerCorrectionRoutes(
    services.performerCorrectionRpc ?? ((name, args) => clientsForRuntime().admin.rpc(name, args))
  ));
  await app.register(createCurrentAttemptBatchRoutes(
    services.currentAttemptBatchRpc ?? ((name, args) => clientsForRuntime().admin.rpc(name, args))
  ));
  if (services.assignments) {
    await app.register(createAssignmentRoutes(services.assignments), { prefix: '/v1/assignments' });
  }
  if (services.assignmentPreview) {
    await app.register(createAssignmentPreviewRoutes(services.assignmentPreview), {
      prefix: '/v1/assignments'
    });
    await app.register(createAssignmentDurationPolicyRoutes(services.assignmentPreview), {
      prefix: '/v1/assignment-preview'
    });
  }
  await app.register(createRoomTypeRoutes(services.rooms), { prefix: '/v1/room-types' });
  await app.register(createRoomRoutes(services.rooms), { prefix: '/v1/rooms' });
  if (services.roomPinRecovery) {
    await app.register(createRoomPinRecoveryRoutes(services.roomPinRecovery), { prefix: '/v1/rooms' });
  }
  if (services.roomPinTransfer) {
    await app.register(createRoomPinTransferRoutes(services.roomPinTransfer), { prefix: '/v1/rooms/pins' });
  }
  await app.register(createDeveloperRoomCatalogRoutes(services.rooms), { prefix: '/v1/developer' });
  if (services.roomCatalogImport) {
    await app.register(createRoomCatalogImportRoutes(services.roomCatalogImport), { prefix: '/v1/developer/room-catalog/import' });
  }
  if (services.resetPreview) await app.register(createDeveloperResetPreviewRoutes(services.resetPreview), { prefix: '/v1/developer' });
  if (services.roomPinSheetOperations) {
    await app.register(createRoomPinSheetOperationsRoutes(services.roomPinSheetOperations), {
      prefix: '/v1/room-pin-sheet-sync'
    });
  }
  await app.register(createReservationRoutes(services.reservations), { prefix: '/v1/reservations' });
  await app.register(createPayrollRoutes(services.payroll), { prefix: '/v1/payroll' });
  if (services.complaints) {
    await app.register(createComplaintRoutes(services.complaints), { prefix: '/v1/complaints' });
  }
  if (services.notifications) {
    await app.register(createNotificationRoutes(services.notifications), { prefix: '/v1/notifications' });
  }
  if (services.webPushSubscriptions) {
    await app.register(createWebPushSubscriptionRoutes(services.webPushSubscriptions), { prefix: '/v1/push-subscriptions' });
  }
  if (services.checkoutIncidents) {
    await app.register(createCheckoutIncidentRoutes(services.checkoutIncidents));
  }
  if (services.cleaningTemplates) {
    await app.register(createCleaningTemplateRoutes(services.cleaningTemplates), {
      prefix: '/v1/cleaning-templates'
    });
  }
  if (services.recleanTemplates) {
    await app.register(createRecleanTemplateRoutes(services.recleanTemplates), { prefix: '/v1/admin/reclean-templates' });
  }
  if (services.cleaningHistory) {
    await app.register(createCleaningHistoryRoutes(services.cleaningHistory), {
      prefix: '/v1/cleaning-history'
    });
  }
  if (services.workHistory) {
    await app.register(createWorkHistoryRoutes(services.workHistory), {
      prefix: '/v1/work-history'
    });
  }
  const photoServices = options.photoServices ?? createPhotoHttpServices(clientsForRuntime(), options.env, photoRuntime);
  await app.register(createPhotoRoutes(photoServices));
  await app.register(createLimitedAttemptRoutes(
    options.limitedAttemptService ?? new LimitedAttemptService({ rpc: async (name, args) => {
      return clientsForRuntime().admin.rpc(name, args);
    } }),
    photoServices.authenticate,
  ));
  if (submissionService) {
    await app.register(createSubmissionRoutes(submissionService, async (request) => {
      try {
        const identity = await photoServices.authenticate(webRequest(request), false);
        return { profileId: identity.profileId, role: identity.role, mustChangePassword: false, sessionId: identity.sessionId };
      } catch (error) {
        const safe = photoError(error);
        throw new AppError(safe.statusCode, safe.code, '허용된 제한 수행 권한이 필요합니다.');
      }
    }));
  }

  const schedulerActorId = options.env.RESERVATION_SCHEDULER_ACTOR_PROFILE_ID;
  const handoverKey = options.env.POST_APPROVAL_ROOM_ISSUE_HANDOVER_KEY_BASE64;
  const supplementalServices = options.postApprovalRoomIssueServices ?? createLazyPostApprovalRoomIssueRuntime(() => createPostApprovalRoomIssueRuntime({
    clients: clientsForRuntime(), ...photoRuntime,
    ...(handoverKey !== undefined ? { handoverFenceKey: Buffer.from(handoverKey, 'base64') } : {})
  }));
  await app.register(createPostApprovalRoomIssueModule(supplementalServices));

  if (schedulerActorId) {
    const schedulerActor: Actor = {
      authUserId: 'system-reservation-scheduler',
      profileId: schedulerActorId,
      displayName: '예약 전환 스케줄러',
      role: 'admin',
      mustChangePassword: false,
      accessToken: 'system-reservation-scheduler'
    };
    const runScheduledTransitions = async (failFast = false) => {
      const bucket = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      try {
        await services.reservations.processDue(schedulerActor, `reservation-scheduler-${bucket}`);
      } catch (error) {
        app.log.error({ err: error }, 'Reservation transition scheduler failed');
        if (failFast) {
          throw error;
        }
      }
    };
    let timer: NodeJS.Timeout | undefined;
    app.addHook('onReady', async () => {
      await runScheduledTransitions(options.env.APP_ENV === 'production');
      timer = setInterval(
        () => void runScheduledTransitions(),
        options.env.RESERVATION_SCHEDULER_INTERVAL_SECONDS * 1_000
      );
      timer.unref();
    });
    app.addHook('onClose', async () => {
      if (timer) {
        clearInterval(timer);
      }
    });
  }

  return app;
}
