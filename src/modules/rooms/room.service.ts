import { feeRoomTypeId, parseRoomTypeFeeInput, parseRoomTypeFeeResult, RoomTypeFeeError, type RoomTypeFeeResult } from './room-type-fee-contract.js';
import {
  fixedMemoErrors, fixedMemoRoomId, parseRoomFixedMemo, parseRoomFixedMemoInput,
  parseRoomFixedMemoBatch, parseRoomFixedMemoBatchInput, RoomFixedMemoError, type RoomFixedMemo
} from './room-fixed-memo-contract.js';
import { parseRoomArrival, type RoomArrival } from './room-arrival-contract.js';
import { randomInt, randomUUID } from 'node:crypto';
import type { Actor } from '../../domain/actor.js';
import { AppError } from '../../lib/app-error.js';
import { requestHash } from '../../lib/command.js';
import {
  parseRoomInitialReadinessInput, parseRoomInitialReadinessReceipt, parseRoomInitialReadinessStatus,
  roomInitialReadinessErrors, type RoomInitialReadinessReceipt, type RoomInitialReadinessStatus
} from './room-initial-readiness-contract.js';
import {
  parseRoomFieldReadinessInput, parseRoomFieldReadinessReceipt, parseRoomReadinessResolution,
  parseRoomFieldReadinessEventSummary, roomFieldReadinessErrors,
  type RoomFieldReadinessReceipt, type RoomReadinessResolution
} from './room-field-readiness-contract.js';
import type { SupabaseClients } from '../../lib/supabase.js';
import {
  parseRoomReadyPreviewRequest, parseRoomReadyCorrectionRequest, parseRoomReadyPreview, parseRoomReadyCorrectionResult,
  roomReadyUuid, roomReadyErrors, RoomReadyContractError, parseRoomReadyEventSummary,
  type RoomReadyPreviewRequest, type RoomReadyCorrectionRequest, type RoomReadyPreview, type RoomReadyCorrectionResult
} from './room-ready-correction-contract.js';
import {
  canonicalRoomPin,
  decryptRoomPin,
  encryptRoomPin,
  type RoomPinCryptoConfig,
  RoomPinCryptoError,
  type RoomPinEnvelope
} from './room-pin-crypto.js';
import {
  assertRoomOperationResponseSize,
  ROOM_OPERATION_PAGE_DEFAULT,
  RoomOperationCursorCodec,
  roomOperationCursorScope,
  type RoomOperationCursorPosition
} from './room-operation-cursor.js';

export type RoomReasonCode =
  | 'OCCUPIED'
  | 'RESERVATION_CURRENT'
  | 'CLEANING_REQUIRED'
  | 'CANDLE_PRESENT'
  | 'OPERATION_BLOCKED'
  | 'ROOM_ISSUE_BLOCKED'
  | 'DATA_UNCONFIRMED';

export type RoomReservationPhase = 'none' | 'upcoming' | 'current';

export type RoomOccupancyStatus = 'VACANT' | 'OCCUPIED';
export type RoomReservationLifecycle =
  | 'NONE'
  | 'FUTURE'
  | 'RESERVATION_PRESENT'
  | 'ARRIVAL_PENDING'
  | 'OCCUPIED';
export type RoomReadinessStatus = 'READY' | 'CLEANING_REQUIRED' | 'CHECKIN_BLOCKED';
export type RoomPrimaryDisplayStatus =
  | 'BLOCKED'
  | 'OCCUPIED'
  | 'ARRIVAL_PENDING'
  | 'RESERVATION_PRESENT'
  | 'CLEANING_REQUIRED'
  | 'READY';
export type RoomBlockingReasonCode =
  | 'CANDLE_PRESENT'
  | 'OPERATION_BLOCKED'
  | 'ROOM_ISSUE_BLOCKED'
  | 'DATA_UNCONFIRMED';
export type RoomReadinessReasonCode =
  | RoomBlockingReasonCode
  | 'OCCUPANCY_CORRECTION_REQUIRES_REVIEW'
  | 'STAY_SEGMENT_REQUIRES_REVIEW'
  | 'CLEANING_REQUIRED'
  | 'PIN_MISMATCH'
  | 'PIN_UNCONFIGURED';
export type RoomProjectionMode = 'LIVE' | 'PAST_END_OF_DAY' | 'FUTURE_START_OF_DAY';
export type RoomDetailConditionCode =
  | 'CHECKOUT_INSPECTION_REQUIRED'
  | 'EXTRA_GUESTS'
  | 'VACANT'
  | 'CANDLE_PRESENT'
  | 'ROOM_ISSUE_PRESENT'
  | 'EARLY_CHECK_IN'
  | 'LATE_CHECK_OUT'
  | 'DATA_VERIFICATION_REQUIRED'
  | 'PIN_SYNC_WARNING';

export interface RoomListInput {
  serviceDate?: string;
}

export interface RoomSummary {
  id: string;
  roomNumber: string;
  roomTypeCode: string;
  roomTypeName: string;
  elevatorZone: 'A' | 'B' | 'C' | null;
  dataStatus: 'verified' | 'verification_required';
  stateVersion: number;
  evaluatedAt: string;
  reservationPhase: RoomReservationPhase;
  serverTime: string;
  occupancyStatus: RoomOccupancyStatus;
  reservationLifecycle: RoomReservationLifecycle;
  readinessStatus: RoomReadinessStatus;
  initialReadinessStatus: RoomInitialReadinessStatus | null;
  primaryDisplayStatus: RoomPrimaryDisplayStatus;
  canonicalPrimaryDisplayStatus: RoomPrimaryDisplayStatus;
  displayStatusOverride: RoomPrimaryDisplayStatus | null;
  nextReservationId: string | null;
  nextCheckInAt: string | null;
  nextCheckOutAt: string | null;
  blockingReasonCodes: RoomBlockingReasonCode[];
  readinessReasonCodes: RoomReadinessReasonCode[];
  occupied: boolean;
  cleaningRequired: boolean;
  candleCount: number;
  pinSyncStatus: 'verified' | 'mismatch' | 'unconfigured';
  allocationBlocked: boolean;
  allocationReady: boolean;
  reasonCodes: RoomReasonCode[];
  serviceDate: string;
  projectionMode: RoomProjectionMode;
  detailConditionCodes: RoomDetailConditionCode[];
  displayReservationId: string | null;
  displayCheckInAt: string | null;
  displayCheckOutAt: string | null;
  displayGuestCount: number | null;
  displayBaseOccupancy: number;
  arrival: RoomArrival | null;
}

export interface ChangeRoomMasterDataInput {
  roomId: string;
  roomTypeId: string;
  elevatorZone: 'A' | 'B' | 'C' | null;
  dataStatus: 'verified' | 'verification_required';
  dataStatusReason?: string | null;
  expectedVersion: number;
  reasonCode: string;
  idempotencyKey: string;
}

export type RoomOperationAction =
  | 'create_block'
  | 'release_block'
  | 'set_candle_count'
  | 'report_issue'
  | 'resolve_issue'
  | 'record_pin_sync';

export interface RoomOperationInput {
  roomId: string;
  action: RoomOperationAction;
  expectedRoomVersion: number;
  reasonCode: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
}

export interface RoomOperationResult {
  entityId: string;
  roomId: string;
  roomStateVersion: number;
  recordedAt: string;
}

export interface CorrectRoomOccupancyInput {
  roomId: string;
  reservationId: string;
  occupied: boolean;
  effectiveAt: string;
  expectedRoomVersion: number;
  reasonCode: string;
  idempotencyKey: string;
}

export interface RoomOccupancyCorrectionResult {
  correctionId: string;
  roomId: string;
  reservationId: string;
  occupied: boolean;
  effectiveAt: string;
  roomStateVersion: number;
  recordedAt: string;
}

export interface OverrideRoomDisplayStatusInput {
  roomId: string;
  targetStatus: RoomPrimaryDisplayStatus | null;
  expectedRoomVersion: number;
  reasonCode: string;
  idempotencyKey: string;
}

export interface RoomDisplayStatusOverrideResult {
  overrideId: string;
  roomId: string;
  targetStatus: RoomPrimaryDisplayStatus | null;
  roomStateVersion: number;
  recordedAt: string;
}

export interface RoomPinWorkBinding {
  assignmentId?: string;
  attemptId?: string;
  accessLeaseId?: string;
}

export interface PrepareRoomPinChangeInput extends RoomPinWorkBinding {
  roomId: string;
  pinDigits: string;
  expectedPinVersion: number;
  reasonCode: 'ADMIN_INITIAL_PIN' | 'ADMIN_PHYSICAL_CHANGE' | 'MAID_CLEANING_CHANGE' | 'ACTUAL_PIN_REENTRY';
  idempotencyKey: string;
}

export interface RoomPinChangeResult {
  leaseId: string;
  roomId: string;
  currentPinVersion?: number;
  proposedPinVersion?: number;
  pinVersion?: number;
  accessLeaseId?: string;
  status: string;
  expiresAt?: string;
  confirmedAt?: string;
  resolvedAt?: string;
}

export interface ConfirmRoomPinChangeInput {
  roomId: string;
  leaseId: string;
  expectedPinVersion: number;
  idempotencyKey: string;
}

export interface RevealRoomPinInput extends RoomPinWorkBinding {
  roomId: string;
}

export interface RevealedRoomPin {
  roomId: string;
  credential: string;
  pinVersion: number;
  clearAfterSeconds: number;
  expiresAt: string;
}

export interface BootstrapRoomPinsInput {
  limit: number;
  idempotencyKey: string;
}

export interface RoomPinBootstrapResult {
  initializedRoomIds: string[];
  skippedRoomIds: string[];
  initializedCount: number;
  skippedCount: number;
  remainingCount: number;
  completedAt: string;
  generatedPins: RevealedRoomPin[];
}

export interface ConfirmGeneratedRoomPinInput {
  roomId: string;
  expectedPinVersion: number;
  idempotencyKey: string;
}

export interface GeneratedRoomPinConfirmation {
  roomId: string;
  pinVersion: number;
  status: 'verified';
  confirmedAt: string;
}

export interface RoomTypeCatalogItem {
  id: string;
  code: string;
  displayName: string;
  baseCleaningFee: number;
  baseOccupancy: number;
  maxOccupancy: number;
  active: boolean;
  version: number;
  roomCount: number;
}

export interface DeveloperRoomCatalogRoom {
  id: string;
  roomNumber: string;
  roomTypeId: string;
  roomTypeCode: string;
  active: boolean;
  version: number;
}

export type DeveloperRoomTypeCatalogItem = Omit<RoomTypeCatalogItem, 'baseCleaningFee'>;

export interface DeveloperRoomCatalog {
  generatedAt: string;
  summary: {
    total: number;
    active: number;
    inactive: number;
  };
  roomTypes: DeveloperRoomTypeCatalogItem[];
  rooms: DeveloperRoomCatalogRoom[];
}

export interface PreviewRoomTypeCapacityInput {
  roomTypeId: string;
  baseOccupancy: number;
  maxOccupancy: number;
  expectedVersion: number;
}

export interface RoomTypeCapacityPreview {
  roomTypeId: string;
  current: { baseOccupancy: number; maxOccupancy: number; version: number };
  proposed: { baseOccupancy: number; maxOccupancy: number };
  roomCount: number;
  activeReservationCount: number;
  exceedingActiveReservationCount: number;
  reasonCodes: string[];
  impactFingerprint: string;
  evaluatedAt: string;
  expiresAt: string;
}

export interface ChangeRoomTypeCapacityInput extends PreviewRoomTypeCapacityInput {
  impactFingerprint: string;
  reasonCode: 'CAPACITY_POLICY_CHANGE';
  idempotencyKey: string;
}

export interface CreateDeveloperRoomInput {
  roomNumber: string;
  roomTypeId: string;
  expectedRoomTypeVersion: number;
  reasonCode: 'ROOM_CATALOG_ADD';
  idempotencyKey: string;
}

export interface PreviewRoomDeactivationInput {
  roomId: string;
  expectedVersion: number;
}

export interface RoomDeactivationPreview {
  roomId: string;
  currentlyOccupied: boolean;
  activeFutureReservationCount: number;
  activeCleaningTargetCount: number;
  activeAssignmentCount: number;
  activeAttemptCount: number;
  activePinChangeLease: boolean;
  unresolvedOperationCount: number;
  canDeactivate: boolean;
  reasonCodes: string[];
  impactFingerprint: string;
  evaluatedAt: string;
  expiresAt: string;
}

export interface DeactivateDeveloperRoomInput extends PreviewRoomDeactivationInput {
  impactFingerprint: string;
  reasonCode: 'ROOM_CATALOG_REMOVE';
  idempotencyKey: string;
}

export interface DeveloperRoomMutationResult {
  room: DeveloperRoomCatalogRoom;
  summary: DeveloperRoomCatalog['summary'];
  roomType?: DeveloperRoomTypeCatalogItem;
  effectiveAt: string;
}

export interface RoomTypeCapacityChangeResult {
  roomType: DeveloperRoomTypeCatalogItem;
  effectiveAt: string;
}

export interface RoomOperationBlockItem {
  id: string;
  reasonCode: string;
  startsAt: string;
  endsAt: string | null;
  status: 'scheduled' | 'active' | 'expired';
  createdAt: string;
}

export interface RoomIssueItem {
  id: string;
  category: string;
  severity: 'info' | 'warning' | 'critical';
  blocksGuestAssignment: boolean;
  description: string | null;
  status: 'open';
  reportedAt: string;
}

export interface RoomOperationBlocksResult {
  roomId: string;
  roomStateVersion: number;
  evaluatedAt: string;
  items: RoomOperationBlockItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface RoomIssuesResult {
  roomId: string;
  roomStateVersion: number;
  evaluatedAt: string;
  items: RoomIssueItem[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface RoomReportsResult extends Omit<RoomIssuesResult, 'items'> {
  items: Record<string, unknown>[];
}

export interface RoomOperationPageInput {
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface RoomEventItem {
  id: string;
  eventKey: string;
  source: 'room_command' | 'occupancy';
  category: 'room_configuration' | 'room_block' | 'room_issue' | 'room_candle' | 'room_pin' | 'occupancy';
  eventType: string;
  actorProfileId: string | null;
  actorDisplayName: string | null;
  entityId: string;
  reasonCode: string | null;
  effectiveAt: string;
  recordedAt: string;
  reservationId: string | null;
  summary: Record<string, unknown>;
}

export interface RoomEventsResult {
  roomId: string;
  roomStateVersion: number;
  evaluatedAt: string;
  items: RoomEventItem[];
}

export interface RoomService {
  getFixedMemo(actor: Actor, roomId: string): Promise<RoomFixedMemo>;
  getFixedMemosBatch(actor: Actor, body: unknown): Promise<{ items: RoomFixedMemo[] }>;
  setTypeCleaningFee(actor: Actor, input: {roomTypeId: string; body: unknown; idempotencyKey: string}): Promise<RoomTypeFeeResult>;
  setFixedMemo(actor: Actor, input: {roomId: string; body: unknown; idempotencyKey: string}): Promise<RoomFixedMemo>;
  previewReadyCorrection(actor: Actor, input: RoomReadyPreviewRequest & { roomId: string }): Promise<RoomReadyPreview>;
  confirmInitialReadiness(actor: Actor, input: { roomId: string; body: unknown; idempotencyKey: string }): Promise<RoomInitialReadinessReceipt>;
  getReadinessResolution(actor: Actor, roomId: string): Promise<RoomReadinessResolution>;
  confirmFieldReadiness(actor: Actor, input: { roomId: string; body: unknown; idempotencyKey: string }): Promise<RoomFieldReadinessReceipt>;
  applyReadyCorrection(actor: Actor, input: RoomReadyCorrectionRequest & { roomId: string; idempotencyKey: string }): Promise<RoomReadyCorrectionResult>;
  listCandles(actor: Actor, input: { roomId?: string | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<RoomCandlePage>;
  listTypes(actor: Actor): Promise<RoomTypeCatalogItem[]>;
  listOperationBlocks(actor: Actor, roomId: string, input: RoomOperationPageInput): Promise<RoomOperationBlocksResult>;
  listIssues(actor: Actor, roomId: string, input: RoomOperationPageInput): Promise<RoomIssuesResult>;
  listReports(actor: Actor, roomId: string, input: RoomOperationPageInput): Promise<RoomReportsResult>;
  listEvents(actor: Actor, roomId: string, limit: number): Promise<RoomEventsResult>;
  list(actor: Actor, input?: RoomListInput): Promise<RoomSummary[]>;
  get(actor: Actor, roomId: string): Promise<RoomSummary>;
  changeMasterData(actor: Actor, input: ChangeRoomMasterDataInput): Promise<RoomSummary>;
  mutateOperation(actor: Actor, input: RoomOperationInput): Promise<RoomOperationResult>;
  correctOccupancy(actor: Actor, input: CorrectRoomOccupancyInput): Promise<RoomOccupancyCorrectionResult>;
  overrideDisplayStatus(
    actor: Actor,
    input: OverrideRoomDisplayStatusInput
  ): Promise<RoomDisplayStatusOverrideResult>;
  preparePinChange(actor: Actor, input: PrepareRoomPinChangeInput): Promise<RoomPinChangeResult>;
  confirmPinChange(actor: Actor, input: ConfirmRoomPinChangeInput): Promise<RoomPinChangeResult>;
  rollbackPinChange(actor: Actor, input: ConfirmRoomPinChangeInput): Promise<RoomPinChangeResult>;
  revealPin(actor: Actor, input: RevealRoomPinInput): Promise<RevealedRoomPin>;
  bootstrapPins(actor: Actor, input: BootstrapRoomPinsInput): Promise<RoomPinBootstrapResult>;
  confirmGeneratedPin(actor: Actor, input: ConfirmGeneratedRoomPinInput): Promise<GeneratedRoomPinConfirmation>;
  getDeveloperCatalog(actor: Actor): Promise<DeveloperRoomCatalog>;
  previewRoomTypeCapacity(actor: Actor, input: PreviewRoomTypeCapacityInput): Promise<RoomTypeCapacityPreview>;
  changeRoomTypeCapacity(actor: Actor, input: ChangeRoomTypeCapacityInput): Promise<RoomTypeCapacityChangeResult>;
  createDeveloperRoom(actor: Actor, input: CreateDeveloperRoomInput): Promise<DeveloperRoomMutationResult>;
  previewRoomDeactivation(actor: Actor, input: PreviewRoomDeactivationInput): Promise<RoomDeactivationPreview>;
  deactivateDeveloperRoom(actor: Actor, input: DeactivateDeveloperRoomInput): Promise<DeveloperRoomMutationResult>;
}

interface RoomProjectionRow {
  id: string;
  room_number: string;
  room_type_code: string;
  room_type_name: string;
  elevator_zone: 'A' | 'B' | 'C' | null;
  data_status: 'verified' | 'verification_required';
  state_version: number;
  evaluated_at: string;
  reservation_phase: RoomReservationPhase;
  server_time: string;
  occupancy_status: RoomOccupancyStatus;
  reservation_lifecycle: RoomReservationLifecycle;
  readiness_status: RoomReadinessStatus;
  initial_readiness_status?: unknown;
  primary_display_status: RoomPrimaryDisplayStatus;
  canonical_primary_display_status: RoomPrimaryDisplayStatus;
  display_status_override: RoomPrimaryDisplayStatus | null;
  next_reservation_id: string | null;
  next_check_in_at: string | null;
  next_check_out_at: string | null;
  blocking_reason_codes: RoomBlockingReasonCode[];
  readiness_reason_codes: RoomReadinessReasonCode[];
  occupied: boolean;
  cleaning_required: boolean;
  candle_count: number;
  pin_sync_status: 'verified' | 'mismatch' | 'unconfigured';
  allocation_blocked: boolean;
  allocation_ready: boolean;
  reason_codes: RoomReasonCode[];
  service_date: string;
  projection_mode: RoomProjectionMode;
  detail_condition_codes: RoomDetailConditionCode[];
  display_reservation_id: string | null;
  display_check_in_at: string | null;
  display_check_out_at: string | null;
  display_guest_count: number | null;
  display_base_occupancy: number;
  arrival?: unknown;
}

interface RoomTypeCatalogRow {
  id: string;
  code: string;
  display_name: string;
  base_cleaning_fee: number;
  base_occupancy: number;
  max_occupancy: number;
  active: boolean;
  version: number;
  room_count: number;
}

function toRoomTypeCatalogItem(row: RoomTypeCatalogRow): RoomTypeCatalogItem {
  return {
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    baseCleaningFee: row.base_cleaning_fee,
    baseOccupancy: row.base_occupancy,
    maxOccupancy: row.max_occupancy,
    active: row.active,
    version: row.version,
    roomCount: row.room_count
  };
}

function toRoom(row: RoomProjectionRow): RoomSummary {
  return {
    arrival: parseRoomArrival(row.arrival),
    id: row.id,
    roomNumber: row.room_number,
    roomTypeCode: row.room_type_code,
    roomTypeName: row.room_type_name,
    elevatorZone: row.elevator_zone,
    dataStatus: row.data_status,
    stateVersion: row.state_version,
    evaluatedAt: row.evaluated_at,
    reservationPhase: row.reservation_phase,
    serverTime: row.server_time,
    occupancyStatus: row.occupancy_status,
    reservationLifecycle: row.reservation_lifecycle,
    readinessStatus: row.readiness_status,
    initialReadinessStatus: parseRoomInitialReadinessStatus(row.initial_readiness_status),
    primaryDisplayStatus: row.primary_display_status,
    canonicalPrimaryDisplayStatus: row.canonical_primary_display_status,
    displayStatusOverride: row.display_status_override,
    nextReservationId: row.next_reservation_id,
    nextCheckInAt: row.next_check_in_at,
    nextCheckOutAt: row.next_check_out_at,
    blockingReasonCodes: row.blocking_reason_codes,
    readinessReasonCodes: row.readiness_reason_codes,
    occupied: row.occupied,
    cleaningRequired: row.cleaning_required,
    candleCount: row.candle_count,
    pinSyncStatus: row.pin_sync_status,
    allocationBlocked: row.allocation_blocked,
    allocationReady: row.allocation_ready,
    reasonCodes: row.reason_codes,
    serviceDate: row.service_date,
    projectionMode: row.projection_mode,
    detailConditionCodes: row.detail_condition_codes,
    displayReservationId: row.display_reservation_id,
    displayCheckInAt: row.display_check_in_at,
    displayCheckOutAt: row.display_check_out_at,
    displayGuestCount: row.display_guest_count,
    displayBaseOccupancy: row.display_base_occupancy
  };
}

function ensureAdmin(actor: Actor): void {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'ADMIN_REQUIRED', '관리자만 객실 운영 현황을 조회할 수 있습니다.');
  }
}

export interface RoomCandlePage {
  items: Array<{ roomId: string; roomNumber: string; count: number; roomStateVersion: number }>;
  nextCursor: string | null;
}

function ensureCandleActor(actor: Actor): void {
  if (actor.role !== 'admin' && actor.role !== 'maid') throw new AppError(403, 'FORBIDDEN', '촛불 조정 권한이 필요합니다.');
}

function candleError(error: { message?: string } | null): AppError {
  if (error?.message?.includes('CANDLE_ACCESS_REQUIRED')) return new AppError(403, 'FORBIDDEN', '촛불 조정 권한이 필요합니다.');
  if (error?.message?.includes('PASSWORD_CHANGE_REQUIRED')) return new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호 변경이 필요합니다.');
  if (error?.message?.includes('CANDLE_VERIFICATION_REQUIRED')) return new AppError(400, 'VALIDATION_ERROR', '수량 감소는 현장 회수를 확인한 뒤 physicallyVerified=true로 요청해 주세요.');
  if (error?.message?.includes('INVALID_CANDLE_REQUEST')) return new AppError(400, 'VALIDATION_ERROR', '촛불 요청이 올바르지 않습니다.');
  return roomError(error);
}

function ensureDeveloper(actor: Actor): void {
  if (actor.role !== 'developer') {
    throw new AppError(403, 'DEVELOPER_REQUIRED', '개발자 권한이 필요합니다.');
  }
}

function roomProjectionError(): AppError {
  return new AppError(500, 'ROOM_PROJECTION_INVALID', '객실 운영 조회 결과가 올바르지 않습니다.');
}

function projectionRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw roomProjectionError();
  return value as Record<string, unknown>;
}

function projectionUuid(value: unknown): string {
  if (typeof value !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw roomProjectionError();
  }
  return value;
}

function projectionTimestamp(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw roomProjectionError();
  return value;
}

function projectionText(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw roomProjectionError();
  return value;
}

function projectionVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw roomProjectionError();
  return value as number;
}

function operationPage(value: unknown, expectedRoomId: string, expectedLimit: number) {
  const page = projectionRecord(value);
  if (
    !Array.isArray(page.items)
    || page.items.length > expectedLimit
    || typeof page.hasMore !== 'boolean'
  ) throw roomProjectionError();
  const roomId = projectionUuid(page.roomId);
  if (roomId.toLowerCase() !== expectedRoomId.toLowerCase()) throw roomProjectionError();
  let nextCursor: RoomOperationCursorPosition | null = null;
  if (page.hasMore) {
    const next = projectionRecord(page.nextCursor);
    nextCursor = {
      occurredAt: projectionTimestamp(next.occurredAt),
      id: projectionUuid(next.id)
    };
  } else if (page.nextCursor !== null) {
    throw roomProjectionError();
  }
  return {
    roomId,
    roomStateVersion: projectionVersion(page.roomStateVersion),
    evaluatedAt: projectionTimestamp(page.evaluatedAt),
    items: page.items,
    hasMore: page.hasMore,
    nextCursor
  };
}

function operationBlockItem(value: unknown): RoomOperationBlockItem {
  const row = projectionRecord(value);
  const status = projectionText(row.status);
  if (!['scheduled', 'active', 'expired'].includes(status)) throw roomProjectionError();
  return {
    id: projectionUuid(row.id),
    reasonCode: projectionText(row.reasonCode),
    startsAt: projectionTimestamp(row.startsAt),
    endsAt: row.endsAt === null ? null : projectionTimestamp(row.endsAt),
    status: status as RoomOperationBlockItem['status'],
    createdAt: projectionTimestamp(row.createdAt)
  };
}

function registeredReportItem(value: unknown): Record<string, unknown> {
  const fail = () => new AppError(500, 'ROOM_PROJECTION_INVALID', '신고 조회 결과가 올바르지 않습니다.');
  const object = (v: unknown): Record<string, unknown> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail();
    return v as Record<string, unknown>;
  };
  const text = (v: unknown): string => { if (typeof v !== 'string') throw fail(); return v; };
  const id = (v: unknown): string => {
    const s = text(v);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s)) throw fail();
    return s;
  };
  const time = (v: unknown): string => { const s = text(v); if (!Number.isFinite(Date.parse(s))) throw fail(); return s; };
  const choice = (v: unknown, allowed: string[]): string => { const s = text(v); if (!allowed.includes(s)) throw fail(); return s; };
  const row = object(value);
  const kind = choice(row.kind, ['room_issue', 'bomb_room']);
  const memo = text(row.memo);
  const unsealed = kind === 'room_issue' || row.status === 'reported';
  if (unsealed !== (row.sealedSubmissionId === null)) throw fail();
  if (!memo.trim() || memo.length > 500 || !Array.isArray(row.evidence) || row.evidence.length < 1 || row.evidence.length > (kind === 'room_issue' ? 10 : 20)) throw fail();
  return {
    id: id(row.id), attemptId: id(row.attemptId), kind, memo, reportedAt: time(row.reportedAt),
    status: choice(row.status, kind === 'room_issue' ? ['open', 'resolved'] : ['reported', 'pending', 'approved', 'rejected']),
    sealedSubmissionId: row.sealedSubmissionId === null ? null : id(row.sealedSubmissionId),
    evidence: row.evidence.map((v) => {
      const p = object(v);
      return {
        photoId: id(p.photoId), readState: choice(p.readState, ['available', 'expired', 'purged', 'unavailable']),
        retentionPolicy: choice(p.retentionPolicy, ['legacy_upload', 'cleaning_submission', 'room_issue', 'complaint', 'interruption', 'sync_conflict', 'mixed', 'orphan']),
        retentionStartsAt: p.retentionStartsAt === null ? null : time(p.retentionStartsAt),
        expiresAt: p.expiresAt === null ? null : time(p.expiresAt),
        purgedAt: p.purgedAt === null ? null : time(p.purgedAt),
        mediaAvailability: choice(p.mediaAvailability, ['available', 'purged', 'unavailable'])
      };
    })
  };
}

function roomIssueItem(value: unknown): RoomIssueItem {
  const row = projectionRecord(value);
  const severity = projectionText(row.severity);
  if (!['info', 'warning', 'critical'].includes(severity)
    || row.status !== 'open' || typeof row.blocksGuestAssignment !== 'boolean') {
    throw roomProjectionError();
  }
  return {
    id: projectionUuid(row.id),
    category: projectionText(row.category),
    severity: severity as RoomIssueItem['severity'],
    blocksGuestAssignment: row.blocksGuestAssignment,
    description: row.description === null ? null : projectionText(row.description),
    status: 'open',
    reportedAt: projectionTimestamp(row.reportedAt)
  };
}

export function generateUniqueFourDigitPins(
  count: number,
  draw: () => number = () => randomInt(10_000)
): string[] {
  if (!Number.isSafeInteger(count) || count < 0 || count > 25) {
    throw new RangeError('PIN generation count must be between 0 and 25');
  }
  const values = new Set<number>();
  while (values.size < count) {
    const value = draw();
    if (!Number.isSafeInteger(value) || value < 0 || value >= 10_000) {
      throw new RangeError('PIN generator returned a value outside 0000-9999');
    }
    values.add(value);
  }
  return [...values].map((value) => value.toString().padStart(4, '0'));
}

function fixedMemoAppError(error: unknown): unknown {
  if(error instanceof RoomFixedMemoError) return new AppError(error.output?500:400,
    error.output?'ROOM_FIXED_MEMO_RESPONSE_INVALID':'ROOM_FIXED_MEMO_INVALID',error.output?'객실 메모를 불러오지 못했습니다.':'객실 메모 입력을 확인해 주세요.');
  return error;
}
function roomError(error: { message?: string } | null): AppError {
  const fixed=fixedMemoErrors.find(([code])=>error?.message?.includes(code));
  if(fixed) return new AppError(fixed[1],fixed[0],fixed[2]);
  const correctionError = [...roomReadyErrors, ...roomInitialReadinessErrors, ...roomFieldReadinessErrors].find(([code]) => error?.message?.includes(code));
  if (correctionError) return new AppError(correctionError[1], correctionError[0], correctionError[2]);
  const message = error?.message ?? '';
  if (message.includes('ROOM_OPERATION_PAGE_LIMIT_INVALID')) {
    return new AppError(400, 'ROOM_OPERATION_PAGE_LIMIT_INVALID', '객실 운영 page 크기가 올바르지 않습니다.');
  }
  if (message.includes('INVALID_ROOM_OPERATION_CURSOR')) {
    return new AppError(400, 'INVALID_ROOM_OPERATION_CURSOR', '객실 운영 cursor가 올바르지 않습니다.');
  }
  if (message.includes('ROOM_TYPE_CAPACITY_INVALID')) {
    return new AppError(400, 'ROOM_TYPE_CAPACITY_INVALID', '기본 인원은 1명 이상이고 최대 인원을 넘을 수 없습니다.');
  }
  if (message.includes('ROOM_TYPE_CAPACITY_ACTIVE_RESERVATION_CONFLICT')) {
    return new AppError(409, 'ROOM_TYPE_CAPACITY_ACTIVE_RESERVATION_CONFLICT', '새 최대 인원을 초과하는 활성 예약이 있습니다.');
  }
  if (message.includes('ROOM_TYPE_CAPACITY_PREVIEW_STALE')) {
    return new AppError(409, 'ROOM_TYPE_CAPACITY_PREVIEW_STALE', '정원 변경 미리보기가 만료되었거나 영향 범위가 달라졌습니다.');
  }
  if (message.includes('ROOM_DEACTIVATION_PREVIEW_STALE')) {
    return new AppError(409, 'ROOM_DEACTIVATION_PREVIEW_STALE', '객실 비활성화 미리보기가 만료되었거나 영향 범위가 달라졌습니다.');
  }
  if (message.includes('ROOM_DEACTIVATION_BLOCKED')) {
    return new AppError(409, 'ROOM_DEACTIVATION_BLOCKED', '활성 예약 또는 진행 중인 운영 업무가 있어 객실을 비활성화할 수 없습니다.');
  }
  if (message.includes('ROOM_TYPE_VERSION_CONFLICT')) {
    return new AppError(409, 'ROOM_TYPE_VERSION_CONFLICT', '다른 객실 유형 변경이 먼저 반영됐습니다.');
  }
  if (message.includes('ROOM_VERSION_CONFLICT')) {
    return new AppError(409, 'ROOM_VERSION_CONFLICT', '다른 객실 변경이 먼저 반영됐습니다.');
  }
  if (message.includes('ROOM_NUMBER_ALREADY_EXISTS')) {
    return new AppError(409, 'ROOM_NUMBER_ALREADY_EXISTS', '이미 사용 중인 객실 번호입니다.');
  }
  if (message.includes('ROOM_TYPE_INACTIVE')) {
    return new AppError(409, 'ROOM_TYPE_INACTIVE', '비활성 객실 유형에는 객실을 추가할 수 없습니다.');
  }
  if (message.includes('ROOM_ALREADY_INACTIVE')) {
    return new AppError(409, 'ROOM_ALREADY_INACTIVE', '이미 비활성화된 객실입니다.');
  }
  if (message.includes('ROOM_TYPE_NOT_FOUND')) {
    return new AppError(404, 'ROOM_TYPE_NOT_FOUND', '객실 유형을 찾을 수 없습니다.');
  }
  if (message.includes('INVALID_ROOM_NUMBER')) {
    return new AppError(400, 'INVALID_ROOM_NUMBER', '객실 번호는 1~4자리 숫자여야 합니다.');
  }
  if (message.includes('CHECKOUT_INCIDENT_OPEN')) {
    return new AppError(409, 'CHECKOUT_INCIDENT_OPEN', '퇴실 미진행 사건을 관리자가 처리한 뒤 PIN 작업을 진행해 주세요.');
  }
  if (message.includes('STALE_VERSION')) {
    return new AppError(409, 'STALE_VERSION', '다른 객실 변경이 먼저 반영됐습니다.');
  }
  if (message.includes('OCCUPANCY_CORRECTION_ALREADY_APPLIED')) {
    return new AppError(409, 'OCCUPANCY_CORRECTION_ALREADY_APPLIED', '이미 요청한 점유 상태가 반영되어 있습니다.');
  }
  if (message.includes('OCCUPANCY_CORRECTION_ROOM_MISMATCH')) {
    return new AppError(409, 'OCCUPANCY_CORRECTION_ROOM_MISMATCH', '해당 시각의 투숙 객실과 요청 객실이 일치하지 않습니다.');
  }
  if (message.includes('ROOM_OCCUPANCY_CONFLICT')) {
    return new AppError(409, 'ROOM_OCCUPANCY_CONFLICT', '해당 시간에는 다른 예약이 객실을 점유하고 있습니다.');
  }
  if (message.includes('OCCUPANCY_CORRECTION_NOT_ALLOWED')) {
    return new AppError(409, 'OCCUPANCY_CORRECTION_NOT_ALLOWED', '현재 예약 상태에서는 점유 상태를 보정할 수 없습니다.');
  }
  if (message.includes('INVALID_OCCUPANCY_CORRECTION')) {
    return new AppError(400, 'INVALID_OCCUPANCY_CORRECTION', '점유 보정 요청이 올바르지 않습니다.');
  }
  if (message.includes('DISPLAY_STATUS_OVERRIDE_ALREADY_APPLIED')) {
    return new AppError(409, 'DISPLAY_STATUS_OVERRIDE_ALREADY_APPLIED', '이미 요청한 표시 상태가 적용되어 있습니다.');
  }
  if (message.includes('INVALID_DISPLAY_STATUS_OVERRIDE')) {
    return new AppError(400, 'INVALID_DISPLAY_STATUS_OVERRIDE', '표시 상태 보정 요청이 올바르지 않습니다.');
  }
  if (message.includes('RESERVATION_NOT_FOUND')) {
    return new AppError(404, 'RESERVATION_NOT_FOUND', '예약을 찾을 수 없습니다.');
  }
  if (message.includes('STAY_SEGMENT_CONTRACT_MISMATCH')) {
    return new AppError(409, 'STAY_SEGMENT_CONTRACT_MISMATCH', '예약의 투숙 구간 정보가 현재 상태와 일치하지 않습니다.');
  }
  if (message.includes('IDEMPOTENCY_KEY_REUSED')) {
    return new AppError(409, 'IDEMPOTENCY_KEY_REUSED', '이미 다른 요청에 사용한 Idempotency-Key입니다.');
  }
  if (message.includes('STALE_PIN_VERSION')) {
    return new AppError(409, 'STALE_PIN_VERSION', '다른 PIN 변경이 먼저 반영됐습니다.');
  }
  if (message.includes('ROOM_NUMBER_CHANGED')) {
    return new AppError(409, 'ROOM_NUMBER_CHANGED', '객실 번호가 변경되어 PIN 준비 요청을 다시 시작해야 합니다.');
  }
  if (message.includes('INVALID_PIN_BOOTSTRAP_LIMIT')) {
    return new AppError(400, 'INVALID_PIN_BOOTSTRAP_LIMIT', '초기화 batch 크기는 1~25여야 합니다.');
  }
  if (message.includes('INVALID_PIN_BOOTSTRAP')) {
    return new AppError(400, 'INVALID_PIN_BOOTSTRAP', '객실 초기 PIN 요청이 올바르지 않습니다.');
  }
  if (message.includes('ROOM_PIN_REISSUE_REQUIRED')) {
    return new AppError(409, 'ROOM_PIN_REISSUE_REQUIRED', '객실 번호 변경 전 PIN 재발급 절차가 필요합니다.');
  }
  if (message.includes('ROOM_PIN_MISMATCH_UNRESOLVED')) {
    return new AppError(409, 'ROOM_PIN_MISMATCH_UNRESOLVED', '물리 도어락과 저장 상태의 불일치를 먼저 해소해 주세요.');
  }
  if (message.includes('INVALID_PIN_CHANGE_REASON')) {
    return new AppError(409, 'INVALID_PIN_CHANGE_REASON', '현재 PIN 상태와 변경 사유가 일치하지 않습니다.');
  }
  if (message.includes('PIN_CHANGE_IN_PROGRESS_REQUIRED')) {
    return new AppError(403, 'PIN_CHANGE_IN_PROGRESS_REQUIRED', 'PIN 변경은 현재 청소가 진행 중일 때만 가능합니다.');
  }
  if (message.includes('PIN_CHANGE_IN_PROGRESS')) {
    return new AppError(409, 'PIN_CHANGE_IN_PROGRESS', '이 객실의 PIN 변경 절차가 이미 진행 중입니다.');
  }
  if (message.includes('PIN_CHANGE_LEASE_EXPIRED')) {
    return new AppError(409, 'PIN_CHANGE_LEASE_EXPIRED', 'PIN 변경 확인 시간이 만료되었습니다.');
  }
  if (message.includes('PIN_CHANGE_LEASE_NOT_PREPARED') || message.includes('PIN_CHANGE_LEASE_NOT_RESOLVABLE')) {
    return new AppError(409, 'PIN_CHANGE_LEASE_NOT_RESOLVABLE', '현재 PIN 변경 절차를 확인하거나 해소할 수 없습니다.');
  }
  if (message.includes('PIN_REVEAL_AUTHORIZATION_CHANGED')) {
    return new AppError(403, 'PIN_REVEAL_AUTHORIZATION_CHANGED', 'PIN 응답 전 권한 또는 업무 상태가 변경되었습니다.');
  }
  if (message.includes('PIN_ENTITLEMENT_REQUIRED')) {
    return new AppError(403, 'PIN_ENTITLEMENT_REQUIRED', '현재 통보된 배정의 PIN 열람 권한이 필요합니다.');
  }
  if (message.includes('GENERATED_PIN_REVEAL_NOT_ALLOWED')) {
    return new AppError(409, 'GENERATED_PIN_REVEAL_NOT_ALLOWED', '생성된 PIN의 초기 열람 가능 상태가 아닙니다.');
  }
  if (message.includes('GENERATED_PIN_CONFIRMATION_NOT_ALLOWED')) {
    return new AppError(409, 'GENERATED_PIN_CONFIRMATION_NOT_ALLOWED', '생성된 PIN을 물리 도어락에 확인할 수 있는 상태가 아닙니다.');
  }
  if (message.includes('ROOM_PIN_UNCONFIGURED')) {
    return new AppError(404, 'ROOM_PIN_UNCONFIGURED', '등록된 객실 PIN이 없습니다.');
  }
  if (message.includes('SESSION_REVOKED')) {
    return new AppError(401, 'SESSION_REVOKED', '로그인이 만료되었습니다.');
  }
  if (message.includes('PIN_ACCESS_LEASE_REQUIRED')) {
    return new AppError(403, 'PIN_ACCESS_LEASE_REQUIRED', '현재 업무의 유효한 PIN 접근 권한이 필요합니다.');
  }
  if (message.includes('PIN_ACCESS_REQUIRED')) {
    return new AppError(403, 'PIN_ACCESS_REQUIRED', '현재 업무 상태에서는 객실 PIN에 접근할 수 없습니다.');
  }
  if (message.includes('ROOM_NOT_FOUND')) {
    return new AppError(404, 'ROOM_NOT_FOUND', '객실을 찾을 수 없습니다.');
  }
  if (message.includes('NOT_FOUND')) {
    return new AppError(404, 'ROOM_OPERATION_NOT_FOUND', '객실 운영 기록을 찾을 수 없습니다.');
  }
  if (message.includes('ALREADY_') || message.includes('INVALID_')) {
    return new AppError(409, 'INVALID_TRANSITION', '현재 객실 운영 상태에서는 요청을 처리할 수 없습니다.');
  }
  if (message.includes('ADMIN_REQUIRED') || message.includes('ACTIVE_ACCOUNT_REQUIRED')) {
    return new AppError(403, 'FORBIDDEN', '현재 계정으로 객실을 변경할 수 없습니다.');
  }
  if (message.includes('DEVELOPER_REQUIRED') || message.includes('PASSWORD_CHANGE_REQUIRED')) {
    return new AppError(403, 'DEVELOPER_REQUIRED', '개발자 권한이 필요합니다.');
  }
  return new AppError(500, 'ROOM_COMMAND_FAILED', '객실 정보를 처리하지 못했습니다.');
}

function pinCryptoError(error: unknown): AppError {
  if (error instanceof RoomPinCryptoError) {
    if (error.code === 'INVALID_ROOM_PIN') {
      return new AppError(400, 'INVALID_ROOM_PIN', 'PIN은 비어 있지 않은 128바이트 이하 문자열이어야 합니다.');
    }
    if (error.code === 'ROOM_PIN_KEY_UNAVAILABLE') {
      return new AppError(503, 'ROOM_PIN_KEY_UNAVAILABLE', '해당 PIN 암호화 키를 사용할 수 없습니다.');
    }
    return new AppError(503, error.code, '객실 PIN 암호화 설정을 확인해 주세요.');
  }
  return new AppError(500, 'ROOM_PIN_COMMAND_FAILED', '객실 PIN을 처리하지 못했습니다.');
}

function verifiedSessionId(accessToken: string): string {
  try {
    const encoded = accessToken.split('.')[1];
    if (!encoded) throw new Error();
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as { session_id?: unknown };
    if (typeof claims.session_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(claims.session_id)) throw new Error();
    return claims.session_id;
  } catch {
    throw new AppError(401, 'INVALID_ACCESS_TOKEN', '로그인이 필요합니다.');
  }
}

function envelopeFromRow(row: Record<string, unknown>): RoomPinEnvelope {
  return {
    envelopeFormat: row.envelope_format as 1,
    keyVersion: String(row.key_version),
    ciphertextBase64: String(row.ciphertext_base64),
    nonceBase64: String(row.nonce_base64),
    authTagBase64: String(row.auth_tag_base64)
    ,aadEnvironment: String(row.aad_environment)
    ,aadProjectRef: String(row.aad_project_ref)
  };
}

export function assertNoContactInformation(value: string | undefined): void {
  if (!value) {
    return;
  }
  const containsEmail = /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/.test(value);
  const containsPhone = /(?:\+?82[-.\s]?)?0?1[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/.test(value);
  if (containsEmail || containsPhone) {
    throw new AppError(400, 'SENSITIVE_TEXT_NOT_ALLOWED', '특이사항에는 전화번호나 이메일을 입력할 수 없습니다.');
  }
}

export function roomReadyContractAppError(error: unknown): unknown {
  if (error instanceof RoomReadyContractError) return new AppError(error.response ? 500 : 400,
    error.response ? 'ROOM_READY_CORRECTION_RESPONSE_INVALID' : 'ROOM_READY_CORRECTION_INVALID_INPUT', error.message);
  return error;
}

export function roomReadySessionId(actor: Actor): string {
  try { return roomReadyUuid(verifiedSessionId(actor.accessToken)); }
  catch { throw new AppError(401, 'INVALID_ACCESS_TOKEN', '로그인이 필요합니다.'); }
}

export class SupabaseRoomService implements RoomService {
  async getReadinessResolution(actor: Actor, rawRoomId: string): Promise<RoomReadinessResolution> {
    ensureAdmin(actor);
    if (actor.mustChangePassword) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 변경해 주세요.');
    const roomId = roomReadyUuid(rawRoomId);
    try {
      const { data, error } = await this.clients.admin.rpc('get_room_readiness_resolution', {
        p_actor_profile_id: actor.profileId, p_session_id: roomReadySessionId(actor), p_room_id: roomId
      });
      if (error) throw roomError(error);
      return parseRoomReadinessResolution(data, roomId);
    } catch (error) {
      if (error instanceof Error && roomFieldReadinessErrors.some(([code]) => code === error.message)) throw roomError(error);
      throw error;
    }
  }

  async confirmFieldReadiness(actor: Actor, input: { roomId: string; body: unknown; idempotencyKey: string }): Promise<RoomFieldReadinessReceipt> {
    ensureAdmin(actor);
    if (actor.mustChangePassword) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 변경해 주세요.');
    const roomId = roomReadyUuid(input.roomId);
    try {
      const body = parseRoomFieldReadinessInput(input.body);
      if (!/^[A-Za-z0-9._:-]{8,128}$/.test(input.idempotencyKey)) throw new Error('ROOM_FIELD_READINESS_INVALID_INPUT');
      const { data, error } = await this.clients.admin.rpc('confirm_room_field_readiness', {
        p_actor_profile_id: actor.profileId, p_session_id: roomReadySessionId(actor), p_room_id: roomId,
        p_expected_room_version: body.expectedRoomVersion, p_confirmed: body.confirmed,
        p_idempotency_key: input.idempotencyKey, p_request_hash: requestHash({ roomId, ...body })
      });
      if (error) throw roomError(error);
      return parseRoomFieldReadinessReceipt(data, roomId, body.expectedRoomVersion);
    } catch (error) {
      if (error instanceof Error && roomFieldReadinessErrors.some(([code]) => code === error.message)) throw roomError(error);
      throw error;
    }
  }

  async confirmInitialReadiness(actor: Actor, input: { roomId: string; body: unknown; idempotencyKey: string }): Promise<RoomInitialReadinessReceipt> {
    ensureAdmin(actor);
    if (actor.mustChangePassword) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 변경해 주세요.');
    const roomId = roomReadyUuid(input.roomId);
    try {
      const body = parseRoomInitialReadinessInput(input.body);
      if (!/^[A-Za-z0-9._:-]{8,128}$/.test(input.idempotencyKey)) throw new Error('ROOM_INITIAL_READINESS_INVALID_INPUT');
      const { data, error } = await this.clients.admin.rpc('confirm_room_initial_readiness', {
        p_actor_profile_id: actor.profileId, p_session_id: roomReadySessionId(actor), p_room_id: roomId,
        p_expected_room_version: body.expectedRoomVersion, p_confirmed: body.confirmed,
        p_idempotency_key: input.idempotencyKey, p_request_hash: requestHash({ roomId, ...body })
      });
      if (error) throw roomError(error);
      return parseRoomInitialReadinessReceipt(data, roomId, body.expectedRoomVersion);
    } catch (error) {
      if (error instanceof Error && roomInitialReadinessErrors.some(([code]) => code === error.message)) throw roomError(error);
      throw error;
    }
  }

  async getFixedMemosBatch(actor: Actor, body: unknown): Promise<{ items: RoomFixedMemo[] }> {
    ensureAdmin(actor);
    if (actor.mustChangePassword) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 변경해 주세요.');
    try {
      const roomIds = parseRoomFixedMemoBatchInput(body);
      const { data, error } = await this.clients.admin.rpc('get_room_fixed_memos_batch', {
        p_actor_profile_id: actor.profileId,
        p_session_id: roomReadySessionId(actor),
        p_room_ids: roomIds
      });
      if (error) throw roomError(error);
      return parseRoomFixedMemoBatch(data, roomIds);
    } catch (error) {
      throw fixedMemoAppError(error);
    }
  }

  async getFixedMemo(actor: Actor, rawRoomId: string): Promise<RoomFixedMemo> {
    if (!['admin','maid'].includes(actor.role)) throw new AppError(403,'ROOM_FIXED_MEMO_FORBIDDEN','객실 메모 조회 권한이 없습니다.');
    if (actor.mustChangePassword) throw new AppError(403,'PASSWORD_CHANGE_REQUIRED','비밀번호를 먼저 변경해 주세요.');
    try {
      const roomId=fixedMemoRoomId(rawRoomId);
      const {data,error}=await this.clients.admin.rpc('get_room_fixed_memo', {
        p_actor_profile_id:actor.profileId,p_session_id:verifiedSessionId(actor.accessToken),p_room_id:roomId
      });
      if(error) throw roomError(error);
      return parseRoomFixedMemo(data,roomId);
    } catch(error) { throw fixedMemoAppError(error); }
  }
  async setFixedMemo(actor: Actor, input: {roomId:string;body:unknown;idempotencyKey:string}): Promise<RoomFixedMemo> {
    ensureAdmin(actor);
    if(actor.mustChangePassword) throw new AppError(403,'PASSWORD_CHANGE_REQUIRED','비밀번호를 먼저 변경해 주세요.');
    try {
      const roomId=fixedMemoRoomId(input.roomId), parsed=parseRoomFixedMemoInput(input.body);
      if(!/^[A-Za-z0-9._:-]{8,128}$/.test(input.idempotencyKey)) throw new RoomFixedMemoError();
      const {data,error}=await this.clients.admin.rpc('set_room_fixed_memo', {
        p_actor_profile_id:actor.profileId,p_session_id:verifiedSessionId(actor.accessToken),p_room_id:roomId,
        p_expected_version:parsed.expectedVersion,p_memo:parsed.memo,p_idempotency_key:input.idempotencyKey,
        p_request_hash:requestHash({roomId,...parsed})
      });
      if(error) throw roomError(error);
      return parseRoomFixedMemo(data,roomId);
    } catch(error) { throw fixedMemoAppError(error); }
  }

  async previewReadyCorrection(actor: Actor, input: RoomReadyPreviewRequest & { roomId: string }): Promise<RoomReadyPreview> {
    ensureAdmin(actor);
    if (actor.mustChangePassword) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 변경해 주세요.');
    try {
      const roomId = roomReadyUuid(input.roomId);
      const { roomId: _roomId, ...body } = input;
      const parsed = parseRoomReadyPreviewRequest(body);
      const { data, error } = await this.clients.admin.rpc('preview_room_ready_correction', {
        p_actor_profile_id: actor.profileId, p_session_id: roomReadySessionId(actor),
        p_room_id: roomId, p_reason_code: parsed.reasonCode
      });
      if (error) throw roomError(error);
      return parseRoomReadyPreview(data, roomId);
    } catch (error) { throw roomReadyContractAppError(error); }
  }

  async applyReadyCorrection(actor: Actor, input: RoomReadyCorrectionRequest & { roomId: string; idempotencyKey: string }): Promise<RoomReadyCorrectionResult> {
    ensureAdmin(actor);
    if (actor.mustChangePassword) throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '비밀번호를 먼저 변경해 주세요.');
    try {
      const roomId = roomReadyUuid(input.roomId);
      const { roomId: _roomId, idempotencyKey, ...body } = input;
      if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) throw new RoomReadyContractError(false);
      const parsed = parseRoomReadyCorrectionRequest(body);
      const { data, error } = await this.clients.admin.rpc('apply_room_ready_correction', {
        p_actor_profile_id: actor.profileId, p_session_id: roomReadySessionId(actor), p_room_id: roomId,
        p_expected_room_version: parsed.expectedRoomVersion, p_impact_fingerprint: parsed.impactFingerprint,
        p_evaluated_at: parsed.evaluatedAt, p_expires_at: parsed.expiresAt, p_confirmed: parsed.confirmed,
        p_acknowledge_no_new_earnings: parsed.acknowledgeNoNewEarnings, p_confirm_physical_candle_removal: parsed.confirmPhysicalCandleRemoval,
        p_reason_code: parsed.reasonCode, p_idempotency_key: idempotencyKey, p_request_hash: requestHash({ roomId, ...parsed })
      });
      if (error) throw roomError(error);
      return parseRoomReadyCorrectionResult(data, roomId);
    } catch (error) { throw roomReadyContractAppError(error); }
  }

  async listCandles(actor: Actor, input: { roomId?: string | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<RoomCandlePage> {
    ensureCandleActor(actor);
    const limit = input.limit ?? 50;
    const { data, error } = await this.clients.admin.rpc('list_room_candles', {
      p_actor_profile_id: actor.profileId, p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: input.roomId ?? null, p_after_room_id: input.cursor ?? null, p_limit: limit
    });
    if (error || !data) throw candleError(error);
    const page = projectionRecord(data);
    if (!Array.isArray(page.items) || page.items.length > limit) throw roomProjectionError();
    const items = page.items.map((item) => {
      const row = projectionRecord(item);
      if (!Number.isInteger(row.count) || (row.count as number) < 0 || (row.count as number) > 2147483647) throw roomProjectionError();
      const roomId = projectionUuid(row.roomId);
      if (input.roomId && roomId.toLowerCase() !== input.roomId.toLowerCase()) throw roomProjectionError();
      return { roomId, roomNumber: projectionText(row.roomNumber), count: row.count as number, roomStateVersion: projectionVersion(row.roomStateVersion) };
    });
    const nextCursor = page.nextCursor === null ? null : projectionUuid(page.nextCursor);
    if (nextCursor && (items.length !== limit || nextCursor !== items.at(-1)?.roomId || input.roomId)) throw roomProjectionError();
    return { items, nextCursor };
  }
  private readonly roomOperationCursor?: RoomOperationCursorCodec;

  constructor(
    private readonly clients: SupabaseClients,
    private readonly pinConfig?: RoomPinCryptoConfig,
    roomOperationCursorSecret?: string
  ) {
    if (roomOperationCursorSecret !== undefined) {
      this.roomOperationCursor = new RoomOperationCursorCodec(roomOperationCursorSecret);
    }
  }

  private operationCursor(): RoomOperationCursorCodec {
    if (!this.roomOperationCursor) {
      throw new AppError(
        503,
        'ROOM_OPERATION_CURSOR_NOT_CONFIGURED',
        '객실 운영 cursor 서명 설정이 필요합니다.'
      );
    }
    return this.roomOperationCursor;
  }

  private cryptoConfig(): RoomPinCryptoConfig {
    if (!this.pinConfig) throw new AppError(503, 'ROOM_PIN_NOT_CONFIGURED', '객실 PIN 암호화 설정이 필요합니다.');
    return this.pinConfig;
  }

  private async revealGeneratedPin(
    actor: Actor,
    sessionId: string,
    roomId: string
  ): Promise<RevealedRoomPin> {
    const requestId = randomUUID();
    const { data, error } = await this.clients.admin.rpc('begin_generated_room_pin_reveal', {
      p_actor_profile_id: actor.profileId,
      p_session_id: sessionId,
      p_room_id: roomId,
      p_request_id: requestId
    });
    if (error || !data) throw roomError(error);
    const row = data as Record<string, unknown>;
    let credential: string;
    try {
      credential = await decryptRoomPin(
        envelopeFromRow(row),
        roomId,
        String(row.room_number),
        Number(row.pin_version),
        this.cryptoConfig()
      );
    } catch (cryptoError) {
      throw pinCryptoError(cryptoError);
    }
    const { error: finalError } = await this.clients.admin.rpc('finalize_generated_room_pin_reveal', {
      p_actor_profile_id: actor.profileId,
      p_session_id: sessionId,
      p_room_id: roomId,
      p_reveal_lease_id: row.lease_id,
      p_request_id: requestId
    });
    if (finalError) throw roomError(finalError);
    const expiresAt = String(row.expires_at);
    const clearAfterSeconds = Math.min(30, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    if (!Number.isFinite(clearAfterSeconds) || clearAfterSeconds <= 0) {
      throw new AppError(403, 'PIN_REVEAL_AUTHORIZATION_CHANGED', 'PIN 열람 권한이 변경되었습니다.');
    }
    return { roomId, credential, pinVersion: Number(row.pin_version), clearAfterSeconds, expiresAt };
  }

  async setTypeCleaningFee(actor: Actor, input: {roomTypeId: string; body: unknown; idempotencyKey: string}): Promise<RoomTypeFeeResult> {
    ensureAdmin(actor);
    if (actor.mustChangePassword) throw new AppError(403,'PASSWORD_CHANGE_REQUIRED','비밀번호를 먼저 변경해 주세요.');
    try {
      const roomTypeId = feeRoomTypeId(input.roomTypeId), parsed = parseRoomTypeFeeInput(input.body);
      const {data,error} = await this.clients.admin.rpc('set_room_type_cleaning_fee', {
        p_actor_profile_id: actor.profileId, p_session_id: verifiedSessionId(actor.accessToken),
        p_room_type_id: roomTypeId, p_expected_version: parsed.expectedVersion,
        p_base_cleaning_fee: parsed.baseCleaningFee, p_confirm_future_targets_only: parsed.confirmFutureTargetsOnly,
        p_idempotency_key: input.idempotencyKey, p_request_hash: requestHash({roomTypeId,...parsed})
      });
      if (error) {
        if (error.message?.includes('ROOM_TYPE_CLEANING_FEE_INVALID')) throw new AppError(400,'ROOM_TYPE_CLEANING_FEE_INVALID','청소 단가와 적용 범위 확인을 확인해 주세요.');
        if (error.message?.includes('ROOM_TYPE_NOT_FOUND')) throw new AppError(404,'ROOM_TYPE_NOT_FOUND','객실 타입을 찾을 수 없습니다.');
        throw roomError(error);
      }
      return parseRoomTypeFeeResult(data,roomTypeId,parsed);
    } catch (error) {
      if (error instanceof RoomTypeFeeError) throw new AppError(error.output?500:400,
        error.output?'ROOM_TYPE_CLEANING_FEE_RESPONSE_INVALID':'ROOM_TYPE_CLEANING_FEE_INVALID',
        error.output?'청소 단가 변경 결과를 확인하지 못했습니다.':'청소 단가와 적용 범위 확인을 확인해 주세요.');
      throw error;
    }
  }

  async listTypes(actor: Actor): Promise<RoomTypeCatalogItem[]> {
    ensureAdmin(actor);
    const { data, error } = await this.clients.admin.rpc('list_room_type_catalog', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken)
    });
    if (error) {
      throw roomError(error);
    }
    return ((data ?? []) as RoomTypeCatalogRow[]).map(toRoomTypeCatalogItem);
  }

  async getDeveloperCatalog(actor: Actor): Promise<DeveloperRoomCatalog> {
    ensureDeveloper(actor);
    const { data, error } = await this.clients.admin.rpc('get_developer_room_catalog', {
      p_actor_profile_id: actor.profileId
    });
    if (error || !data) throw roomError(error);
    return data as unknown as DeveloperRoomCatalog;
  }

  async previewRoomTypeCapacity(
    actor: Actor,
    input: PreviewRoomTypeCapacityInput
  ): Promise<RoomTypeCapacityPreview> {
    ensureDeveloper(actor);
    const { data, error } = await this.clients.admin.rpc('preview_developer_room_type_capacity', {
      p_actor_profile_id: actor.profileId,
      p_room_type_id: input.roomTypeId,
      p_base_occupancy: input.baseOccupancy,
      p_max_occupancy: input.maxOccupancy,
      p_expected_version: input.expectedVersion
    });
    if (error || !data) throw roomError(error);
    return data as unknown as RoomTypeCapacityPreview;
  }

  async changeRoomTypeCapacity(
    actor: Actor,
    input: ChangeRoomTypeCapacityInput
  ): Promise<RoomTypeCapacityChangeResult> {
    ensureDeveloper(actor);
    const fingerprint = {
      roomTypeId: input.roomTypeId,
      baseOccupancy: input.baseOccupancy,
      maxOccupancy: input.maxOccupancy,
      expectedVersion: input.expectedVersion,
      impactFingerprint: input.impactFingerprint,
      reasonCode: input.reasonCode
    };
    const { data, error } = await this.clients.admin.rpc('change_developer_room_type_capacity', {
      p_actor_profile_id: actor.profileId,
      p_room_type_id: input.roomTypeId,
      p_base_occupancy: input.baseOccupancy,
      p_max_occupancy: input.maxOccupancy,
      p_expected_version: input.expectedVersion,
      p_impact_fingerprint: input.impactFingerprint,
      p_reason_code: input.reasonCode,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    return data as unknown as RoomTypeCapacityChangeResult;
  }

  async createDeveloperRoom(
    actor: Actor,
    input: CreateDeveloperRoomInput
  ): Promise<DeveloperRoomMutationResult> {
    ensureDeveloper(actor);
    const fingerprint = {
      roomNumber: input.roomNumber,
      roomTypeId: input.roomTypeId,
      expectedRoomTypeVersion: input.expectedRoomTypeVersion,
      reasonCode: input.reasonCode
    };
    const { data, error } = await this.clients.admin.rpc('create_developer_room', {
      p_actor_profile_id: actor.profileId,
      p_room_id: randomUUID(),
      p_room_number: input.roomNumber,
      p_room_type_id: input.roomTypeId,
      p_expected_room_type_version: input.expectedRoomTypeVersion,
      p_reason_code: input.reasonCode,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    return data as unknown as DeveloperRoomMutationResult;
  }

  async previewRoomDeactivation(
    actor: Actor,
    input: PreviewRoomDeactivationInput
  ): Promise<RoomDeactivationPreview> {
    ensureDeveloper(actor);
    const { data, error } = await this.clients.admin.rpc('preview_developer_room_deactivation', {
      p_actor_profile_id: actor.profileId,
      p_room_id: input.roomId,
      p_expected_version: input.expectedVersion
    });
    if (error || !data) throw roomError(error);
    return data as unknown as RoomDeactivationPreview;
  }

  async deactivateDeveloperRoom(
    actor: Actor,
    input: DeactivateDeveloperRoomInput
  ): Promise<DeveloperRoomMutationResult> {
    ensureDeveloper(actor);
    const fingerprint = {
      roomId: input.roomId,
      expectedVersion: input.expectedVersion,
      impactFingerprint: input.impactFingerprint,
      reasonCode: input.reasonCode
    };
    const { data, error } = await this.clients.admin.rpc('deactivate_developer_room', {
      p_actor_profile_id: actor.profileId,
      p_room_id: input.roomId,
      p_expected_version: input.expectedVersion,
      p_impact_fingerprint: input.impactFingerprint,
      p_reason_code: input.reasonCode,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    return data as unknown as DeveloperRoomMutationResult;
  }

  async listOperationBlocks(
    actor: Actor,
    roomId: string,
    input: RoomOperationPageInput
  ): Promise<RoomOperationBlocksResult> {
    ensureAdmin(actor);
    const scope = roomOperationCursorScope(actor, roomId, 'operation-blocks');
    const cursor = input.cursor ? this.operationCursor().decode(input.cursor, scope) : null;
    const { data, error } = await this.clients.admin.rpc('list_room_operation_blocks_page', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: roomId,
      p_status: 'actionable',
      p_limit: input.limit ?? ROOM_OPERATION_PAGE_DEFAULT,
      p_cursor_at: cursor?.occurredAt ?? null,
      p_cursor_id: cursor?.id ?? null
    });
    if (error) throw roomError(error);
    const page = operationPage(data, roomId, input.limit ?? ROOM_OPERATION_PAGE_DEFAULT);
    const result: RoomOperationBlocksResult = {
      roomId: page.roomId,
      roomStateVersion: page.roomStateVersion,
      evaluatedAt: page.evaluatedAt,
      items: page.items.map(operationBlockItem),
      hasMore: page.hasMore,
      nextCursor: page.nextCursor === null
        ? null
        : this.operationCursor().encode(scope, page.nextCursor)
    };
    assertRoomOperationResponseSize(result);
    return result;
  }

  async listIssues(actor: Actor, roomId: string, input: RoomOperationPageInput): Promise<RoomIssuesResult> {
    ensureAdmin(actor);
    const scope = roomOperationCursorScope(actor, roomId, 'issues');
    const cursor = input.cursor ? this.operationCursor().decode(input.cursor, scope) : null;
    const { data, error } = await this.clients.admin.rpc('list_room_issues_page', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: roomId,
      p_status: 'open',
      p_limit: input.limit ?? ROOM_OPERATION_PAGE_DEFAULT,
      p_cursor_at: cursor?.occurredAt ?? null,
      p_cursor_id: cursor?.id ?? null
    });
    if (error) throw roomError(error);
    const page = operationPage(data, roomId, input.limit ?? ROOM_OPERATION_PAGE_DEFAULT);
    const result: RoomIssuesResult = {
      roomId: page.roomId,
      roomStateVersion: page.roomStateVersion,
      evaluatedAt: page.evaluatedAt,
      items: page.items.map(roomIssueItem),
      hasMore: page.hasMore,
      nextCursor: page.nextCursor === null
        ? null
        : this.operationCursor().encode(scope, page.nextCursor)
    };
    assertRoomOperationResponseSize(result);
    return result;
  }

  async listReports(actor: Actor, roomId: string, input: RoomOperationPageInput): Promise<RoomReportsResult> {
    ensureAdmin(actor);
    const scope = roomOperationCursorScope(actor, roomId, 'reports');
    const cursor = input.cursor ? this.operationCursor().decode(input.cursor, scope) : null;
    const { data, error } = await this.clients.admin.rpc('list_room_reports_page', {
      p_actor_profile_id: actor.profileId, p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: roomId, p_limit: input.limit ?? 5,
      p_cursor_at: cursor?.occurredAt ?? null, p_cursor_id: cursor?.id ?? null
    });
    if (error?.message === 'PASSWORD_CHANGE_REQUIRED') {
      throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', '먼저 비밀번호를 변경해 주세요.');
    }
    if (error) throw roomError(error);
    const page = operationPage(data, roomId, input.limit ?? 5);
    const result = {
      roomId: page.roomId, roomStateVersion: page.roomStateVersion, evaluatedAt: page.evaluatedAt,
      items: page.items.map(registeredReportItem), hasMore: page.hasMore,
      nextCursor: page.nextCursor === null ? null : this.operationCursor().encode(scope, page.nextCursor)
    };
    assertRoomOperationResponseSize(result);
    return result;
  }

  async listEvents(actor: Actor, roomId: string, limit: number): Promise<RoomEventsResult> {
    ensureAdmin(actor);
    const { data, error } = await this.clients.admin.rpc('list_room_events', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: roomId,
      p_limit: limit
    });
    if (error) throw roomError(error);
    const page = data as unknown as RoomEventsResult;
    try {
      return { ...page, items: page.items.map(item => item.eventType === 'room.ready_corrected'
        ? { ...item, summary: parseRoomReadyEventSummary(item.summary) }
        : item.eventType === 'room.field_readiness_confirmed'
          ? { ...item, summary: parseRoomFieldReadinessEventSummary(item.summary) } : item) };
    } catch (error) {
      if (error instanceof Error && roomFieldReadinessErrors.some(([code]) => code === error.message)) throw roomError(error);
      throw roomReadyContractAppError(error);
    }
  }

  async list(actor: Actor, input: RoomListInput = {}): Promise<RoomSummary[]> {
    ensureAdmin(actor);
    const { data, error } = await this.clients.admin.rpc('get_room_board_arrival_projection', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_service_date: input.serviceDate ?? null,
      p_room_id: null
    });
    if (error) {
      throw roomError(error);
    }
    if (!Array.isArray(data)) throw roomProjectionError();
    return (data as RoomProjectionRow[]).map(toRoom);
  }

  async get(actor: Actor, roomId: string): Promise<RoomSummary> {
    ensureAdmin(actor);
    const { data, error } = await this.clients.admin.rpc('get_room_board_arrival_projection', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_service_date: null,
      p_room_id: roomId
    });
    if (error) {
      throw roomError(error);
    }
    const row = (data as RoomProjectionRow[] | null)?.[0];
    if (!row) {
      throw new AppError(404, 'ROOM_NOT_FOUND', '객실을 찾을 수 없습니다.');
    }
    return toRoom(row);
  }

  async changeMasterData(actor: Actor, input: ChangeRoomMasterDataInput): Promise<RoomSummary> {
    const fingerprint = {
      roomId: input.roomId,
      roomTypeId: input.roomTypeId,
      elevatorZone: input.elevatorZone,
      dataStatus: input.dataStatus,
      dataStatusReason: input.dataStatusReason ?? null,
      expectedVersion: input.expectedVersion,
      reasonCode: input.reasonCode
    };
    const { error } = await this.clients.admin.rpc('change_room_master_data', {
      p_actor_profile_id: actor.profileId,
      p_room_id: input.roomId,
      p_room_type_id: input.roomTypeId,
      p_elevator_zone: input.elevatorZone,
      p_data_status: input.dataStatus,
      p_data_status_reason: input.dataStatusReason ?? null,
      p_expected_version: input.expectedVersion,
      p_reason_code: input.reasonCode,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error) {
      throw roomError(error);
    }
    return this.get(actor, input.roomId);
  }

  async mutateOperation(actor: Actor, input: RoomOperationInput): Promise<RoomOperationResult> {
    const candle = input.action === 'set_candle_count';
    if (candle) ensureCandleActor(actor); else ensureAdmin(actor);
    if (input.action === 'report_issue') {
      assertNoContactInformation(input.payload.description as string | undefined);
    }
    const payload = {
      ...input.payload,
      entityId: (input.payload.entityId as string | undefined) ?? randomUUID()
    };
    const fingerprint = {
      roomId: input.roomId,
      action: input.action,
      expectedRoomVersion: input.expectedRoomVersion,
      reasonCode: input.reasonCode,
      payload: input.payload
    };
    const { data, error } = await this.clients.admin.rpc(candle ? 'set_room_candle_count' : 'mutate_room_operation', {
      p_actor_profile_id: actor.profileId,
      p_room_id: input.roomId,
      ...(candle ? { p_session_id: verifiedSessionId(actor.accessToken) } : { p_action: input.action }),
      p_expected_room_version: input.expectedRoomVersion,
      p_reason_code: input.reasonCode,
      p_payload: payload,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) {
      throw candle ? candleError(error) : roomError(error);
    }
    const row = data as {
      entity_id: string;
      room_id: string;
      room_state_version: number;
      recorded_at: string;
    };
    return {
      entityId: row.entity_id,
      roomId: row.room_id,
      roomStateVersion: row.room_state_version,
      recordedAt: row.recorded_at
    };
  }

  async correctOccupancy(
    actor: Actor,
    input: CorrectRoomOccupancyInput
  ): Promise<RoomOccupancyCorrectionResult> {
    ensureAdmin(actor);
    const fingerprint = {
      roomId: input.roomId,
      reservationId: input.reservationId,
      occupied: input.occupied,
      effectiveAt: input.effectiveAt,
      expectedRoomVersion: input.expectedRoomVersion,
      reasonCode: input.reasonCode
    };
    const { data, error } = await this.clients.admin.rpc('correct_room_occupancy', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: input.roomId,
      p_reservation_id: input.reservationId,
      p_occupied: input.occupied,
      p_effective_at: input.effectiveAt,
      p_expected_room_version: input.expectedRoomVersion,
      p_reason_code: input.reasonCode,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    const row = data as Record<string, unknown>;
    return {
      correctionId: String(row.correction_id),
      roomId: String(row.room_id),
      reservationId: String(row.reservation_id),
      occupied: Boolean(row.occupied),
      effectiveAt: String(row.effective_at),
      roomStateVersion: Number(row.room_state_version),
      recordedAt: String(row.recorded_at)
    };
  }

  async overrideDisplayStatus(
    actor: Actor,
    input: OverrideRoomDisplayStatusInput
  ): Promise<RoomDisplayStatusOverrideResult> {
    ensureAdmin(actor);
    const fingerprint = {
      roomId: input.roomId,
      targetStatus: input.targetStatus,
      expectedRoomVersion: input.expectedRoomVersion,
      reasonCode: input.reasonCode
    };
    const { data, error } = await this.clients.admin.rpc('override_room_display_status', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: input.roomId,
      p_target_status: input.targetStatus,
      p_expected_room_version: input.expectedRoomVersion,
      p_reason_code: input.reasonCode,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    const row = data as Record<string, unknown>;
    return {
      overrideId: String(row.override_id),
      roomId: String(row.room_id),
      targetStatus: row.target_status as RoomPrimaryDisplayStatus | null,
      roomStateVersion: Number(row.room_state_version),
      recordedAt: String(row.recorded_at)
    };
  }

  async preparePinChange(actor: Actor, input: PrepareRoomPinChangeInput): Promise<RoomPinChangeResult> {
    const sessionId = verifiedSessionId(actor.accessToken);
    const binding = {
      p_assignment_id: input.assignmentId ?? null,
      p_attempt_id: input.attemptId ?? null,
      p_access_lease_id: input.accessLeaseId ?? null
    };
    const { data: contextData, error: contextError } = await this.clients.admin.rpc('get_room_pin_change_context', {
      p_actor_profile_id: actor.profileId,
      p_session_id: sessionId,
      p_room_id: input.roomId,
      p_expected_pin_version: input.expectedPinVersion,
      ...binding
    });
    if (contextError || !contextData) throw roomError(contextError);
    const context = contextData as Record<string, unknown>;
    const roomNumber = String(context.room_number);
    const currentPinVersion = Number(context.current_pin_version);
    const proposedVersion = Number(context.proposed_pin_version);
    const effectiveReasonCode = currentPinVersion === 0 && input.reasonCode === 'ADMIN_PHYSICAL_CHANGE'
      ? 'ADMIN_INITIAL_PIN'
      : input.reasonCode;
    let canonical: string;
    let envelope: RoomPinEnvelope;
    try {
      canonical = canonicalRoomPin(roomNumber, input.pinDigits);
      envelope = await encryptRoomPin(canonical, input.roomId, proposedVersion, this.cryptoConfig());
    } catch (error) {
      throw pinCryptoError(error);
    }
    const fingerprint = {
      roomId: input.roomId,
      roomNumber,
      expectedPinVersion: input.expectedPinVersion,
      assignmentId: input.assignmentId ?? null,
      attemptId: input.attemptId ?? null,
      accessLeaseId: input.accessLeaseId ?? null,
      reasonCode: effectiveReasonCode
    };
    const { data, error } = await this.clients.admin.rpc('prepare_room_pin_change', {
      p_actor_profile_id: actor.profileId,
      p_session_id: sessionId,
      p_room_id: input.roomId,
      p_expected_pin_version: input.expectedPinVersion,
      p_room_number_snapshot: roomNumber,
      ...binding,
      p_reason_code: effectiveReasonCode,
      p_envelope_format: envelope.envelopeFormat,
      p_ciphertext_base64: envelope.ciphertextBase64,
      p_nonce_base64: envelope.nonceBase64,
      p_auth_tag_base64: envelope.authTagBase64,
      p_key_version: envelope.keyVersion,
      p_aad_environment: envelope.aadEnvironment,
      p_aad_project_ref: envelope.aadProjectRef,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    const row = data as Record<string, unknown>;
    if (row.replay === true) {
      try {
        const replayed = await decryptRoomPin(envelopeFromRow(row), input.roomId, roomNumber,
          Number(row.proposed_pin_version), this.cryptoConfig());
        if (replayed !== canonical) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', '이미 다른 요청에 사용한 Idempotency-Key입니다.');
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (error instanceof RoomPinCryptoError && error.code === 'ROOM_PIN_DECRYPT_FAILED') {
          throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', '이미 다른 요청에 사용한 Idempotency-Key입니다.');
        }
        throw pinCryptoError(error);
      }
    }
    return {
      leaseId: String(row.lease_id), roomId: String(row.room_id),
      currentPinVersion: Number(row.current_pin_version), proposedPinVersion: Number(row.proposed_pin_version),
      status: String(row.status), expiresAt: String(row.expires_at)
    };
  }

  async confirmPinChange(actor: Actor, input: ConfirmRoomPinChangeInput): Promise<RoomPinChangeResult> {
    const fingerprint = { roomId: input.roomId, leaseId: input.leaseId, expectedPinVersion: input.expectedPinVersion };
    const { data, error } = await this.clients.admin.rpc('confirm_room_pin_change', {
      p_actor_profile_id: actor.profileId, p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: input.roomId, p_lease_id: input.leaseId, p_expected_pin_version: input.expectedPinVersion,
      p_idempotency_key: input.idempotencyKey, p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    const row = data as Record<string, unknown>;
    return {
      leaseId: String(row.lease_id), roomId: String(row.room_id), pinVersion: Number(row.pin_version),
      ...(row.access_lease_id === undefined ? {} : { accessLeaseId: String(row.access_lease_id) }),
      status: String(row.status), confirmedAt: String(row.confirmed_at)
    };
  }

  async rollbackPinChange(actor: Actor, input: ConfirmRoomPinChangeInput): Promise<RoomPinChangeResult> {
    const fingerprint = { roomId: input.roomId, leaseId: input.leaseId, expectedPinVersion: input.expectedPinVersion };
    const { data, error } = await this.clients.admin.rpc('rollback_room_pin_change', {
      p_actor_profile_id: actor.profileId, p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: input.roomId, p_lease_id: input.leaseId, p_expected_pin_version: input.expectedPinVersion,
      p_idempotency_key: input.idempotencyKey, p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    const row = data as Record<string, unknown>;
    return {
      leaseId: String(row.lease_id), roomId: String(row.room_id), pinVersion: Number(row.pin_version),
      status: String(row.status), resolvedAt: String(row.resolved_at)
    };
  }

  async revealPin(actor: Actor, input: RevealRoomPinInput): Promise<RevealedRoomPin> {
    const sessionId = verifiedSessionId(actor.accessToken);
    const requestId = randomUUID();
    const { data, error } = await this.clients.admin.rpc('begin_room_pin_reveal', {
      p_actor_profile_id: actor.profileId, p_session_id: sessionId, p_room_id: input.roomId,
      p_assignment_id: input.assignmentId ?? null, p_attempt_id: input.attemptId ?? null,
      p_access_lease_id: input.accessLeaseId ?? null, p_request_id: requestId
    });
    if (error || !data) throw roomError(error);
    const row = data as Record<string, unknown>;
    let credential: string;
    try {
      credential = await decryptRoomPin(envelopeFromRow(row), input.roomId, String(row.room_number),
        Number(row.pin_version), this.cryptoConfig());
    } catch (cryptoError) {
      throw pinCryptoError(cryptoError);
    }
    const { error: finalError } = await this.clients.admin.rpc('finalize_room_pin_reveal', {
      p_actor_profile_id: actor.profileId, p_session_id: sessionId, p_room_id: input.roomId,
      p_reveal_lease_id: row.lease_id, p_request_id: requestId
    });
    if (finalError) throw roomError(finalError);
    const expiresAt = String(row.expires_at);
    const clearAfterSeconds = Math.min(30, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    if (!Number.isFinite(clearAfterSeconds) || clearAfterSeconds <= 0) {
      throw new AppError(403, 'PIN_REVEAL_AUTHORIZATION_CHANGED', 'PIN 열람 권한이 변경되었습니다.');
    }
    return { roomId: input.roomId, credential, pinVersion: Number(row.pin_version), clearAfterSeconds, expiresAt };
  }

  async bootstrapPins(actor: Actor, input: BootstrapRoomPinsInput): Promise<RoomPinBootstrapResult> {
    ensureAdmin(actor);
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 25) {
      throw new AppError(400, 'INVALID_PIN_BOOTSTRAP_LIMIT', '초기화 batch 크기는 1~25여야 합니다.');
    }
    const sessionId = verifiedSessionId(actor.accessToken);
    const { data: contextData, error: contextError } = await this.clients.admin.rpc(
      'get_room_pin_bootstrap_context',
      {
        p_actor_profile_id: actor.profileId,
        p_session_id: sessionId,
        p_limit: input.limit
      }
    );
    if (contextError || !contextData) throw roomError(contextError);
    const context = contextData as Record<string, unknown>;
    if (!Array.isArray(context.candidates)) {
      throw new AppError(500, 'ROOM_PIN_BOOTSTRAP_FAILED', '객실 초기 PIN 대상을 확인하지 못했습니다.');
    }
    const digitsByCandidate = generateUniqueFourDigitPins(context.candidates.length);
    const candidates = await Promise.all(context.candidates.map(async (value, index) => {
      const candidate = value as Record<string, unknown>;
      const roomId = String(candidate.room_id ?? '');
      const roomNumber = String(candidate.room_number ?? '');
      const proposedPinVersion = Number(candidate.proposed_pin_version);
      const pinDigits = digitsByCandidate[index];
      if (!/^[0-9a-f-]{36}$/i.test(roomId) || !roomNumber || proposedPinVersion !== 1 || !pinDigits) {
        throw new AppError(500, 'ROOM_PIN_BOOTSTRAP_FAILED', '객실 초기 PIN 대상이 올바르지 않습니다.');
      }
      let envelope: RoomPinEnvelope;
      try {
        envelope = await encryptRoomPin(
          canonicalRoomPin(roomNumber, pinDigits),
          roomId,
          proposedPinVersion,
          this.cryptoConfig()
        );
      } catch (error) {
        throw pinCryptoError(error);
      }
      return {
        roomId,
        roomNumber,
        envelopeFormat: envelope.envelopeFormat,
        ciphertextBase64: envelope.ciphertextBase64,
        nonceBase64: envelope.nonceBase64,
        authTagBase64: envelope.authTagBase64,
        keyVersion: envelope.keyVersion,
        aadEnvironment: envelope.aadEnvironment,
        aadProjectRef: envelope.aadProjectRef
      };
    }));
    const { data, error } = await this.clients.admin.rpc('bootstrap_room_pins', {
      p_actor_profile_id: actor.profileId,
      p_session_id: sessionId,
      p_candidates: candidates,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash({ operation: 'room.pin.bootstrap', limit: input.limit })
    });
    if (error || !data) throw roomError(error);
    const result = data as Record<string, unknown>;
    const initializedRoomIds = result.initialized_room_ids as string[];
    const generatedPins = await Promise.all(
      initializedRoomIds.map((roomId) => this.revealGeneratedPin(actor, sessionId, roomId))
    );
    return {
      initializedRoomIds,
      skippedRoomIds: result.skipped_room_ids as string[],
      initializedCount: Number(result.initialized_count),
      skippedCount: Number(result.skipped_count),
      remainingCount: Number(result.remaining_count),
      completedAt: String(result.completed_at),
      generatedPins
    };
  }

  async confirmGeneratedPin(
    actor: Actor,
    input: ConfirmGeneratedRoomPinInput
  ): Promise<GeneratedRoomPinConfirmation> {
    ensureAdmin(actor);
    const fingerprint = {
      roomId: input.roomId,
      expectedPinVersion: input.expectedPinVersion
    };
    const { data, error } = await this.clients.admin.rpc('confirm_generated_room_pin', {
      p_actor_profile_id: actor.profileId,
      p_session_id: verifiedSessionId(actor.accessToken),
      p_room_id: input.roomId,
      p_expected_pin_version: input.expectedPinVersion,
      p_idempotency_key: input.idempotencyKey,
      p_request_hash: requestHash(fingerprint)
    });
    if (error || !data) throw roomError(error);
    const result = data as Record<string, unknown>;
    return {
      roomId: String(result.room_id),
      pinVersion: Number(result.pin_version),
      status: 'verified',
      confirmedAt: String(result.confirmed_at)
    };
  }
}
