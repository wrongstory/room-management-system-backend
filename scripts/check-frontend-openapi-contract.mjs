#!/usr/bin/env node

import { openApiDocument } from '../supabase/functions/_shared/openapi.ts';

const document = structuredClone(openApiDocument);
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const operations = [];
for (const [path, pathItem] of Object.entries(document.paths)) {
  for (const [method, operation] of Object.entries(pathItem)) {
    if (['get', 'post', 'put', 'patch', 'delete'].includes(method)) operations.push({ path, method, operation, pathItem });
  }
}

const resolveRef = (value, seen = new Set()) => {
  if (!value?.$ref) return value;
  assert(!seen.has(value.$ref), `Circular OpenAPI reference while resolving ${value.$ref}.`);
  seen.add(value.$ref);
  const resolved = value.$ref.slice(2).split('/').reduce((current, key) => current?.[key], document);
  assert(resolved, `OpenAPI reference does not resolve: ${value.$ref}.`);
  return resolveRef(resolved, seen);
};
const effectiveParameters = (pathItem, operation) => {
  const parameters = new Map();
  for (const parameterInput of [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])]) {
    const parameter = resolveRef(parameterInput);
    parameters.set(`${parameter.in}:${parameter.name}`, parameter);
  }
  return [...parameters.values()];
};

assert(document.openapi === '3.1.1', `Frontend generator requires OpenAPI 3.1.1, received ${document.openapi}.`);
assert(document.info.version === '0.6.0', `Unexpected source API version ${document.info.version}.`);
assert(Object.keys(document.paths).length === 186, 'Update the frontend contract snapshot and reviewed path inventory.');
assert(operations.length === 202, 'Update the frontend contract snapshot and reviewed operation inventory.');
const fieldReadiness = document.paths['/v1/rooms/{roomId}/readiness/confirm']?.post;
const readinessResolution = document.paths['/v1/rooms/{roomId}/readiness-resolution']?.get;
assert(fieldReadiness?.operationId === 'confirmRoomFieldReadiness'
  && fieldReadiness['x-required-roles'].join(',') === 'admin'
  && readinessResolution?.operationId === 'getRoomReadinessResolution',
  'The frontend needs an explicit current readiness resolution and administrator physical confirmation command.');
assert(resolveRef(fieldReadiness.requestBody.content['application/json'].schema).properties.confirmed.const === true,
  'A past field completion must not replace a new explicit physical readiness confirmation.');
assert(document.components.schemas.ReservationType.enum.includes('day_use'),
  'The frontend must recognize same-day day-use reservations independently from overnight stays.');
const initialReadiness = document.paths['/v1/rooms/{roomId}/initial-readiness/confirm']?.post;
assert(initialReadiness?.operationId === 'confirmRoomInitialReadiness' && initialReadiness['x-required-roles'].join(',') === 'admin',
  'Only the administrator can confirm initial room readiness.');
assert(resolveRef(initialReadiness.requestBody.content['application/json'].schema).properties.confirmed.const === true,
  'The client must explicitly confirm the room readiness check.');
const noShow = document.paths['/v1/assignments/{cleaningTargetId}/cancel-no-show']?.post;
assert(noShow?.operationId === 'cancelNoShowCleaningAssignment' && noShow['x-required-roles'].join(',') === 'admin',
  'Only administrators may cancel a no-show checkout cleaning.');
const noShowBody = resolveRef(noShow.requestBody.content['application/json'].schema);
assert(noShowBody.properties.reasonCode.const === 'GUEST_NO_SHOW' && noShowBody.properties.confirmed.const === true &&
  document.components.schemas.AssignmentCard.properties.noShowCancellation &&
  !document.components.schemas.AssignmentCard.required.includes('noShowCancellation'),
  'The no-show action needs explicit confirmation and a separate optional assignment capability.');
const recleanRecovery = document.paths['/v1/assignments/{cleaningTargetId}/reclean-recovery']?.post;
assert(recleanRecovery?.operationId === 'resolveInspectionRecleanRecovery' && recleanRecovery['x-required-roles'].join(',') === 'admin',
  'The administrator must use the reclean recovery command.');
const recoveryRequest = resolveRef(recleanRecovery.requestBody.content['application/json'].schema);
assert(recoveryRequest.oneOf.map(option => option.properties.action.const).join(',') === 'resume_original,replace_unavailable',
  'The reclean recovery command must document both authorized actions.');
const administrativeClose = document.paths['/v1/complaints/{complaintId}/administrative-close']?.post;
assert(administrativeClose?.operationId === 'administrativelyCloseComplaint' && administrativeClose['x-required-roles'].join(',') === 'admin',
  'An administrator can close an unanswered complaint by an unavailable original maid.');
const errorCodes = document.components.schemas.ErrorCode.enum;
for (const [suffix, id, role] of [
  ['revisions', 'reviseCompletedCleaning', 'maid'],
  ['pay-adjustments', 'adjustCleaningSubmissionPay', 'admin']
]) {
  const command = document.paths['/v1/cleaning-history/{submissionId}/' + suffix]?.post;
  assert(command?.operationId === id && command['x-required-roles'].join(',') === role
    && command.parameters.some(p => p.name === 'Idempotency-Key' && p.required)
    && command.requestBody.required && command.responses['409'], 'Submission history commands need role, receipt and conflict guards.');
}
for (const code of ['CLEANING_PAY_STALE', 'CLEANING_PAY_UNCHANGED', 'CLEANING_BONUS_UNAVAILABLE',
  'CLEANING_REVISION_CLOSED', 'SUBMISSION_VERSION_CONFLICT', 'CLEANING_PAY_SOURCE_NOT_FOUND']) {
  assert(errorCodes.includes(code), `Cleaning history must expose ${code}.`);
}
for (const code of ['RECLEAN_WINDOW_NOT_AVAILABLE', 'INSPECTION_RECLEAN_RECOVERY_REQUIRED',
  'COMPLAINT_ADMINISTRATIVE_CLOSE_NOT_ELIGIBLE', 'PHOTO_BODY_TIMEOUT']) {
  assert(errorCodes.includes(code), `The source error inventory must include ${code}.`);
}
const complaintSources = document.paths['/v1/complaints/sources']?.get;
const attempts = document.paths['/v1/attempts/current/batch']?.post;
const memoBatch = document.paths['/v1/rooms/fixed-memos/batch']?.post;
assert(memoBatch?.operationId === 'getRoomFixedMemosBatch' && memoBatch['x-required-roles'].join(',') === 'admin'
  && !memoBatch.parameters?.length && memoBatch.requestBody.required, 'Room memo batches are admin-only JSON reads.');
const memoInput = resolveRef(memoBatch.requestBody.content['application/json'].schema);
const roomIds = memoInput.properties.roomIds;
assert(memoInput.required.join(',') === 'roomIds' && memoInput.additionalProperties === false
  && roomIds.uniqueItems && roomIds.minItems === 1 && roomIds.maxItems === 50 && roomIds.items.format === 'uuid',
  'Room memo batches must use 1–50 unique room UUIDs.');
const memoOk = memoBatch.responses['200'];
const memoOutput = resolveRef(memoOk.content['application/json'].schema);
assert(memoOk.headers['Cache-Control'].schema.const === 'no-store' && memoOutput.required.join(',') === 'items'
  && memoOutput.properties.items.items.$ref === '#/components/schemas/RoomFixedMemo',
  'Batch reads must return private memo items with single-room semantics.');
const badge = document.paths['/v1/notifications/unread-count']?.get;
assert(attempts?.operationId === 'listCurrentAttemptSummaries' && attempts['x-required-roles'].join(',') === 'maid',
  'Attempt summaries must be a maid-only batch read.');
const ids = resolveRef(attempts.requestBody.content['application/json'].schema).properties.assignmentIds;
assert(ids.uniqueItems && ids.minItems === 1 && ids.maxItems === 1000 && ids.items.format === 'uuid',
  'The client needs the bounded, unique assignment ID contract.');
assert(badge?.operationId === 'getNotificationUnreadCount' && badge['x-required-roles'].join(',') === 'admin,maid',
  'Unread counts must use the caller’s inbox.');
const unread = resolveRef(badge.responses['200'].content['application/json'].schema);
assert(unread.additionalProperties === false && Object.keys(unread.properties).join() === 'unreadCount'
  && unread.required.join() === 'unreadCount' && unread.properties.unreadCount.minimum === 0,
  'The badge response must only contain an exact nonnegative count.');
const complaintCreate = resolveRef(document.paths['/v1/complaints'].post.requestBody.content['application/json'].schema);
assert(complaintSources?.operationId === 'listComplaintInspectionSources'
  && complaintSources['x-required-roles'].join(',') === 'admin', 'Inspection sources must be admin-only.');
const selectors = ['originalEarningId', 'inspectionDecisionId'];
assert(complaintCreate.oneOf.length === selectors.length && complaintCreate.oneOf.every((choice, index) => {
  const source = resolveRef(choice);
  const fields = [selectors[index], 'category', 'expectedVersion'].sort().join(',');
  return source.additionalProperties === false && [...source.required].sort().join(',') === fields
    && Object.keys(source.properties).sort().join(',') === fields
    && source.properties[selectors[index]].format === 'uuid' && source.properties.expectedVersion.const === 0;
}), 'Complaint intake needs one closed, typed request per source selector, including category and expectedVersion.');
const manualPenalty = document.paths['/v1/complaints/manual-penalties'].post;
const manualPenaltyRequest = resolveRef(manualPenalty.requestBody.content['application/json'].schema);
assert(manualPenalty['x-required-roles'].join(',') === 'admin'
  && manualPenaltyRequest.required.join(',') === 'maidProfileId,penaltyScore,reason,expectedVersion'
  && manualPenaltyRequest.additionalProperties === false
  && manualPenaltyRequest.properties.penaltyScore.type === 'integer'
  && manualPenaltyRequest.properties.penaltyScore.minimum === 0
  && manualPenaltyRequest.properties.penaltyScore.maximum === 10
  && manualPenaltyRequest.properties.reason.maxLength === 500
  && manualPenaltyRequest.properties.expectedVersion.const === 0,
  'Manual feedback needs a score from 0 to 10 and a reason without a cleaning source.');
const reclean = document.paths['/v1/admin/reclean-templates'];
const rejection = document.paths['/v1/inspections/{submissionId}/reject'].post;
const rejectionBody = resolveRef(rejection.requestBody.content['application/json'].schema);
assert(rejection.operationId === 'rejectSubmission' && rejectionBody.additionalProperties === false
  && rejectionBody.required.join(',') === 'reasonCode'
  && Object.keys(rejectionBody.properties).sort().join(',') === 'reasonCode,reasonText'
  && rejectionBody.properties.reasonText.type === 'string'
  && rejectionBody.properties.reasonText.minLength === 1 && rejectionBody.properties.reasonText.maxLength === 500
  && rejectionBody.properties.reasonCode.enum.includes('QUALITY_REWORK'),
  'Rejection must support the existing code-only request and advertise an optional 1-500 character written reason.');
assert(reclean?.get?.operationId === 'listRecleanTemplates' && reclean?.post?.operationId === 'publishRecleanTemplate'
  && [reclean.get, reclean.post].every(op => op['x-required-roles']?.join(',') === 'admin'), 'Reclean template management must remain admin-only.');
const recleanRequest = resolveRef(reclean.post.requestBody.content['application/json'].schema);
assert(recleanRequest.required.join(',') === 'roomTypeCode,expectedVersion,instructions,durationMinutes'
  && recleanRequest.additionalProperties === false && recleanRequest.properties.instructions.maxLength === 2000
  && recleanRequest.properties.durationMinutes.minimum === 1, 'Reclean publication requires explicit instructions, duration and the current version.');
const fee = document.paths['/v1/room-types/{roomTypeId}/cleaning-fee']?.put;
assert(fee?.operationId==='setRoomTypeCleaningFee' && fee['x-required-roles']?.join(',')==='admin', 'Admin fee contract is missing.');
const feeBody=fee.requestBody.content['application/json'].schema;
assert(feeBody.additionalProperties===false && feeBody.properties.confirmFutureTargetsOnly.const===true && feeBody.properties.baseCleaningFee.maximum===1073741823, 'Fee input scope or integer bounds changed.');
const remittanceBatch = document.paths['/v1/payroll/remittance-markers']?.get;
assert(remittanceBatch?.operationId === 'listPayrollRemittanceMarkers', 'Bounded remittance batch contract is missing.');
const batchIds = remittanceBatch.parameters.find((parameter) => parameter.name === 'maidProfileIds');
assert(batchIds?.style === 'form' && batchIds.explode === false && batchIds.schema.type === 'string'
  && batchIds.schema.minLength === 36 && batchIds.schema.maxLength === 369
  && batchIds.schema.pattern.endsWith('{0,9}$'), 'Batch UUID CSV bounds changed.');
const operationIds = operations.map(({ operation }) => operation.operationId);
assert(operationIds.every(Boolean), 'Every frontend-visible operation requires operationId.');
assert(new Set(operationIds).size === operationIds.length, 'Frontend-visible operationId values must be unique.');

const requiredAreas = {
  auth: /^\/v1\/auth\//,
  account: /^\/v1\/accounts(?:\/|$)/,
  room: /^\/v1\/rooms(?:\/|$)/,
  reservation: /^\/v1\/reservations(?:\/|$)/,
  availability: /^\/v1\/availability(?:\/|$)/,
  assignment: /^\/v1\/(?:assignments|assignment-change-requests|assignment-preview)(?:\/|$)/,
  attempt: /^\/v1\/(?:attempts|limited\/attempts)(?:\/|$)/,
  submission: /^\/v1\/attempts\/\{attemptId\}\/submissions$/,
  inspection: /^\/v1\/inspections(?:\/|$)/,
  checkoutIncident: /^\/v1\/checkout-incidents(?:\/|$)/,
  payroll: /^\/v1\/payroll(?:\/|$)/,
  notification: /^\/v1\/(?:notifications|push-subscriptions)(?:\/|$)/,
  pin: /^\/v1\/(?:rooms\/.*pin|room-pin-sheet-sync)(?:\/|$)/,
};
for (const [area, pattern] of Object.entries(requiredAreas)) assert(operations.some(({ path }) => pattern.test(path)), `Frontend ${area} API area is missing.`);

// Read-only POST previews and the retired 410 endpoint have no mutation receipt.
const allowedWithoutIdempotency = new Set([
  'previewCleaningPerformerCorrection', 'previewRoomPinImport', 'login', 'runDeveloperDiagnostics', 'syncOfflineCompletion', 'previewAssignments',
  'previewDeveloperRoomTypeCapacity', 'previewDeveloperRoomDeactivation', 'previewDeveloperRoomCatalogImport',
  'previewReservationBookability', 'previewReservationRoomMove', 'previewRoomReadyCorrection',
  'confirmAssignmentDurationPolicy', 'listCurrentAttemptSummaries', 'getRoomFixedMemosBatch', 'markNotificationRead', 'revealRoomPin',
]);
const missingIdempotency = [];
for (const { operation, pathItem } of operations.filter(({ method }) => method !== 'get')) {
  const parameters = effectiveParameters(pathItem, operation);
  if (!allowedWithoutIdempotency.has(operation.operationId) && !parameters.some((parameter) => parameter.name === 'Idempotency-Key' && parameter.in === 'header' && parameter.required === true)) missingIdempotency.push(operation.operationId);
}
assert(missingIdempotency.length === 0, `${missingIdempotency.join(', ')} missing the frontend Idempotency-Key contract.`);

const errorEnvelopeRef = '#/components/schemas/ErrorEnvelope';
for (const { path, method, operation } of operations) {
  for (const [status, response] of Object.entries(operation.responses ?? {})) {
    if (Number(status) < 400) continue;
    const responseRef = response.content?.['application/json']?.schema?.$ref;
    const previewConflict = operation.operationId === 'previewAssignments' && status === '409' && responseRef === '#/components/schemas/AssignmentPreviewUnconfirmed';
    const roomChangeConflict = path.startsWith('/v1/reservations/{reservationId}/room-change') && status === '409' && responseRef === '#/components/schemas/RoomChangeConflictEnvelope';
    assert(responseRef === errorEnvelopeRef || previewConflict || roomChangeConflict, `${method.toUpperCase()} ${path} ${status} lost the stable error contract.`);
  }
}

const forbidden = ['serviceRoleKey', 'supabaseServiceRoleKey', 'pinPlaintext', 'pinHash', 'pinCiphertext', 'accessTokenHash', 'refreshTokenHash'];
const serializedSchemas = JSON.stringify(document.components?.schemas);
for (const property of forbidden) assert(!serializedSchemas.includes(`"${property}"`), `Sensitive property ${property} must not enter the frontend OpenAPI.`);

process.stdout.write(`Frontend OpenAPI source contract passed: ${Object.keys(document.paths).length} paths / ${operations.length} operations.\n`);
