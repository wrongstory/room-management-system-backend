import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const roomReadyExtension = {
  reviseCompletedCleaning: { path: '/v1/cleaning-history/{submissionId}/revisions', hashMode: 'CALLER', rpc: 'revise_completed_cleaning', commandName: 'cleaning.revise_completed' },
  adjustCleaningSubmissionPay: { path: '/v1/cleaning-history/{submissionId}/pay-adjustments', hashMode: 'CALLER', rpc: 'adjust_cleaning_submission_pay', commandName: 'cleaning.submission_pay_adjustment' },
  cancelNoShowCleaningAssignment: { path: '/v1/assignments/{cleaningTargetId}/cancel-no-show', hashMode: 'CALLER', rpc: 'cancel_no_show_cleaning_assignment', commandName: 'assignment.cancel_no_show' },
  confirmRoomFieldReadiness: { path: '/v1/rooms/{roomId}/readiness/confirm', hashMode: 'CALLER', rpc: 'confirm_room_field_readiness', commandName: 'room.field_readiness.confirm' },
  resolveInspectionRecleanRecovery: { path: '/v1/assignments/{cleaningTargetId}/reclean-recovery', hashMode: 'CALLER', rpc: 'resolve_inspection_reclean_recovery', commandName: 'assignment.inspection_reclean_recovery' },
  confirmRoomInitialReadiness: { path: '/v1/rooms/{roomId}/initial-readiness/confirm', hashMode: 'CALLER', rpc: 'confirm_room_initial_readiness', commandName: 'room.initial_readiness.confirm' },
  previewCleaningPerformerCorrection: { path: '/v1/cleaning/performer-corrections/preview', hashMode: 'READ_ONLY', rpc: null, commandName: null },
  confirmCleaningPerformerCorrection: { path: '/v1/cleaning/performer-corrections', hashMode: 'CALLER', rpc: 'confirm_cleaning_performer_correction', commandName: 'cleaning.performer_correction' },
  createManualMaidPenalty: { path: '/v1/complaints/manual-penalties', hashMode: 'CALLER', rpc: 'create_manual_maid_penalty', commandName: 'complaint.manual_penalty' },
  administrativelyCloseComplaint: { path: '/v1/complaints/{complaintId}/administrative-close', hashMode: 'CALLER', rpc: 'administratively_close_complaint_case', commandName: 'complaint.administrative_close' },
  createManualPayrollAddition: { path: '/v1/payroll/manual-additions', hashMode: 'CALLER', rpc: 'create_manual_payroll_addition', commandName: 'payroll.manual_addition' },
  previewDeveloperRoomCatalogImport: { path: '/v1/developer/room-catalog/import/preview', hashMode: 'READ_ONLY', rpc: null, commandName: null },
  applyDeveloperRoomCatalogImport: { path: '/v1/developer/room-catalog/import/apply', hashMode: 'CALLER', rpc: 'apply_developer_room_catalog_import', commandName: 'developer.room_catalog.import' },
  publishRecleanTemplate: { path: '/v1/admin/reclean-templates', hashMode: 'CALLER', rpc: 'publish_reclean_cleaning_template', commandName: 'cleaning_template.publish_reclean' },
  confirmSheetRoomPin: { path: '/v1/rooms/{roomId}/pin-recovery/confirm-sheet', hashMode: 'NONE', rpc: null, commandName: null },
  requestCurrentDeviceTestPush: { path: '/v1/push-subscriptions/{subscriptionId}/test', hashMode: 'CALLER', rpc: 'request_current_device_test_push', commandName: 'web_push.test' },
  forceRecallCleaningAssignment: {path:'/v1/assignments/{cleaningTargetId}/force-recall',hashMode:'CALLER',rpc:'force_recall_cleaning_assignment',commandName:'assignment.force_recall'},
  setRoomTypeCleaningFee: { path: '/v1/room-types/{roomTypeId}/cleaning-fee', hashMode: 'CALLER', rpc: 'set_room_type_cleaning_fee', commandName: 'room_type.cleaning_fee.set' },
  setRoomFixedMemo: { path: '/v1/rooms/{roomId}/fixed-memo', hashMode: 'CALLER', rpc: 'set_room_fixed_memo', commandName: 'room.fixed_memo.set' },
  previewRoomReadyCorrection: { path: '/v1/rooms/{roomId}/ready-correction/preview',
    hashMode: 'READ_ONLY', rpc: null, commandName: null },
  applyRoomReadyCorrection: { path: '/v1/rooms/{roomId}/ready-correction',
    hashMode: 'CALLER', rpc: 'apply_room_ready_correction', commandName: 'room.ready_correction' },
};

export function admissionRouteRows(routes) {
  if (!Array.isArray(routes) || !routes.length) throw new Error('ADMISSION_MANIFEST_INVALID');
  const seen = new Set();
  const literal = value => value === null ? 'null' : `'${value.replaceAll("'", "''")}'`;
  return routes.flatMap(route => {
    if (!route || !/^[A-Za-z][A-Za-z0-9_]+$/.test(route.routeId) || seen.has(route.routeId)
      || !['ACTIVE_SESSION', 'LIMITED_SESSION', 'LOGIN'].includes(route.authority)
      || !['BUSINESS_WRITE', 'AUTH_WRITE'].includes(route.kind)
      || !['CALLER', 'SQL_AVAILABILITY', 'NONE', 'READ_ONLY', 'ATOMIC_RPC'].includes(route.hashMode)
      || (route.authority === 'LOGIN') !== (route.routeId === 'AUTH_LOGIN')
      || !['p_idempotency_key', 'p_idempotency_key_digest'].includes(route.keyArgument)) {
      throw new Error('ADMISSION_MANIFEST_INVALID');
    }
    seen.add(route.routeId);
    if (route.sqlExtension !== undefined) {
      const expected = roomReadyExtension[route.routeId];
      const extensionName = {
        reviseCompletedCleaning: 'CLEANING_COMPLETION_716',
        adjustCleaningSubmissionPay: 'CLEANING_COMPLETION_716',
        cancelNoShowCleaningAssignment: 'ASSIGNMENT_CANCEL_NO_SHOW_720',
        confirmRoomFieldReadiness: 'ROOM_FIELD_READINESS',
        resolveInspectionRecleanRecovery: 'INSPECTION_RECLEAN_RECOVERY',
        confirmRoomInitialReadiness: 'ROOM_INITIAL_READINESS_678',
        previewCleaningPerformerCorrection: 'CLEANING_PERFORMER_CORRECTION_657',
        confirmCleaningPerformerCorrection: 'CLEANING_PERFORMER_CORRECTION_657',
        createManualMaidPenalty: 'MANUAL_MAID_PENALTIES_647',
        administrativelyCloseComplaint: 'COMPLAINT_ADMINISTRATIVE_CLOSE',
        createManualPayrollAddition: 'MANUAL_PAYROLL_ADDITION_658',
        previewDeveloperRoomCatalogImport: 'ROOM_CATALOG_IMPORT_632',
        applyDeveloperRoomCatalogImport: 'ROOM_CATALOG_IMPORT_632',
        publishRecleanTemplate: 'RECLEAN_TEMPLATE_PUBLICATION_633',
        requestCurrentDeviceTestPush: 'CURRENT_DEVICE_TEST_PUSH_622',
        confirmSheetRoomPin: 'ROOM_PIN_RECOVERY_625',
        forceRecallCleaningAssignment: 'ASSIGNMENT_FORCE_RECALL_607',
        setRoomTypeCleaningFee: 'ROOM_TYPE_CLEANING_FEE_577',
        setRoomFixedMemo: 'ROOM_FIXED_MEMO_551',
      }[route.routeId] ?? 'ROOM_READY_CORRECTION_532';
      if (route.sqlExtension !== extensionName || !expected
        || route.method !== (['setRoomFixedMemo','setRoomTypeCleaningFee'].includes(route.routeId) ? 'PUT' : 'POST') || route.path !== expected.path
        || route.hashMode !== expected.hashMode || route.rpc !== expected.rpc
        || route.commandName !== expected.commandName || route.kind !== 'BUSINESS_WRITE'
        || route.authority !== 'ACTIVE_SESSION' || route.keyArgument !== 'p_idempotency_key'
        || !Array.isArray(route.rpcAliases) || route.rpcAliases.length !== 0
        || Object.keys(route.bindings ?? {}).length !== 0
        || Object.keys(route.hashArgs ?? {}).length !== 0) {
        throw new Error('ADMISSION_MANIFEST_INVALID');
      }
    } else if (Object.hasOwn(roomReadyExtension, route.routeId)) {
      throw new Error('ADMISSION_MANIFEST_INVALID');
    }
    // The append137 adapter reuses the fixed source130 opaque route in the same
    // transaction. This tag must never regenerate a different historical SQL.
    const completionAdapters = { manageAttemptLifecycle: 'LIFECYCLE_V137',
      resolveOfflineQuarantine: 'OFFLINE_RESOLUTION_V141' };
    if (route.completionAdapter !== undefined && (route.completionAdapter !== completionAdapters[route.routeId]
      || !Object.hasOwn(completionAdapters, route.routeId) || route.hashMode !== 'NONE'
      || route.rpc !== null || route.commandName !== null || route.kind !== 'BUSINESS_WRITE'
      || route.authority !== 'ACTIVE_SESSION' || route.keyArgument !== 'p_idempotency_key'
      || route.rpcAliases.length !== 0 || Object.keys(route.bindings).length !== 0
      || Object.keys(route.hashArgs).length !== 0)) {
      throw new Error('ADMISSION_MANIFEST_INVALID');
    }
    if (route.hashMode === 'ATOMIC_RPC') {
      if (route.routeId !== 'markNotificationRead' || route.rpc !== 'mark_notification_read'
        || route.commandName !== null || route.authority !== 'ACTIVE_SESSION') {
        throw new Error('ADMISSION_MANIFEST_INVALID');
      }
      return [];
    }
    const receipt = ['CALLER', 'SQL_AVAILABILITY'].includes(route.hashMode);
    if (receipt ? !/^[a-z][a-z0-9_.]+$/.test(route.commandName ?? '') || !route.rpc
      : route.commandName !== null || route.rpc !== null) throw new Error('ADMISSION_MANIFEST_INVALID');
    if (route.hashMode === 'SQL_AVAILABILITY'
      && !['submitAvailability', 'requestAvailabilityChange', 'decideAvailabilityChange'].includes(route.routeId)) {
      throw new Error('ADMISSION_MANIFEST_INVALID');
    }
    if (route.hashMode === 'READ_ONLY') return [];
    return [`    (${[route.routeId, route.kind, route.authority, route.hashMode,
      route.commandName, route.keyArgument].map(literal).join(', ')})`];
  }).join(',\n');
}

export function generateAdmissionSql(routes, template) {
  if (template.split('@@HTTP_ROUTES@@').length !== 2) throw new Error('ADMISSION_TEMPLATE_INVALID');
  // Source130 is immutable. Later, explicitly reviewed routes are registered by
  // their append-only migration, never by rewriting the historical SQL file.
  admissionRouteRows(routes);
  return template.replaceAll('\r\n', '\n').replace('@@HTTP_ROUTES@@',
    admissionRouteRows(routes.filter(route => route.sqlExtension === undefined)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const routes = JSON.parse(readFileSync('src/modules/developer-reset/http-admission-routes.json', 'utf8'));
  const output = generateAdmissionSql(routes, readFileSync('scripts/operation-admission.sql.in', 'utf8'));
  const target = 'supabase/migrations/20261025032719_operation_admission_authority.sql';
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== output) throw new Error('ADMISSION_SQL_SOURCE_DRIFT');
  } else writeFileSync(target, output);
}
