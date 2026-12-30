import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { admissionRouteRows, generateAdmissionSql } from '../scripts/generate-operation-admission-sql.mjs';

const require = createRequire(import.meta.url);
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const routes = JSON.parse(read('src/modules/developer-reset/http-admission-routes.json'));
const template = read('scripts/operation-admission.sql.in');
const source = read('supabase/migrations/20261025032719_operation_admission_authority.sql');
const receipt = routes.filter(r => ['CALLER', 'SQL_AVAILABILITY'].includes(r.hashMode));

describe('finite HTTP admission SQL contract', () => {
  it('generates the committed migration from the exact canonical routes', () => {
    expect(generateAdmissionSql(routes, template)).toBe(source);
    expect(receipt).toHaveLength(82);
    expect(routes.find(r => r.routeId === 'createSubmissionVersion')).toMatchObject({
      authority: 'LIMITED_SESSION', rpc: 'complete_cleaning_submission_with_session', commandName: 'submission.create',
    });
    expect(routes.find(r => r.routeId === 'reviseCompletedCleaning')).toMatchObject({
      path: '/v1/cleaning-history/{submissionId}/revisions', authority: 'ACTIVE_SESSION',
      rpc: 'revise_completed_cleaning', commandName: 'cleaning.revise_completed', sqlExtension: 'CLEANING_COMPLETION_716',
    });
    expect(routes.find(r => r.routeId === 'adjustCleaningSubmissionPay')).toMatchObject({
      path: '/v1/cleaning-history/{submissionId}/pay-adjustments', authority: 'ACTIVE_SESSION',
      rpc: 'adjust_cleaning_submission_pay', commandName: 'cleaning.submission_pay_adjustment', sqlExtension: 'CLEANING_COMPLETION_716',
    });
    expect(routes.find(r => r.routeId === 'cancelNoShowCleaningAssignment')).toMatchObject({
      path: '/v1/assignments/{cleaningTargetId}/cancel-no-show', method: 'POST', authority: 'ACTIVE_SESSION',
      rpc: 'cancel_no_show_cleaning_assignment', commandName: 'assignment.cancel_no_show',
      hashMode: 'CALLER', sqlExtension: 'ASSIGNMENT_CANCEL_NO_SHOW_720',
    });
    expect(routes.find(r => r.routeId === 'confirmRoomFieldReadiness')).toMatchObject({
      path: '/v1/rooms/{roomId}/readiness/confirm', method: 'POST', authority: 'ACTIVE_SESSION',
      rpc: 'confirm_room_field_readiness', commandName: 'room.field_readiness.confirm',
      hashMode: 'CALLER', sqlExtension: 'ROOM_FIELD_READINESS',
    });
    expect(routes.find(r => r.routeId === 'confirmRoomInitialReadiness')).toMatchObject({
      path: '/v1/rooms/{roomId}/initial-readiness/confirm', method: 'POST', authority: 'ACTIVE_SESSION',
      rpc: 'confirm_room_initial_readiness', commandName: 'room.initial_readiness.confirm',
      hashMode: 'CALLER', sqlExtension: 'ROOM_INITIAL_READINESS_678',
    });
    expect(routes.find(r => r.routeId === 'createManualMaidPenalty')).toMatchObject({
      path: '/v1/complaints/manual-penalties', method: 'POST', authority: 'ACTIVE_SESSION',
      rpc: 'create_manual_maid_penalty', commandName: 'complaint.manual_penalty',
      hashMode: 'CALLER', sqlExtension: 'MANUAL_MAID_PENALTIES_647',
    });
    expect(routes.find(r => r.routeId === 'resolveInspectionRecleanRecovery')).toMatchObject({
      path: '/v1/assignments/{cleaningTargetId}/reclean-recovery', method: 'POST', authority: 'ACTIVE_SESSION',
      rpc: 'resolve_inspection_reclean_recovery', commandName: 'assignment.inspection_reclean_recovery',
      hashMode: 'CALLER', sqlExtension: 'INSPECTION_RECLEAN_RECOVERY',
    });
    expect(routes.find(r => r.routeId === 'administrativelyCloseComplaint')).toMatchObject({
      path: '/v1/complaints/{complaintId}/administrative-close', method: 'POST', authority: 'ACTIVE_SESSION',
      rpc: 'administratively_close_complaint_case', commandName: 'complaint.administrative_close',
      hashMode: 'CALLER', sqlExtension: 'COMPLAINT_ADMINISTRATIVE_CLOSE',
    });
    expect(routes.find(r => r.routeId === 'applyDeveloperRoomCatalogImport')).toMatchObject({
      path: '/v1/developer/room-catalog/import/apply', rpc: 'apply_developer_room_catalog_import',
      commandName: 'developer.room_catalog.import', authority: 'ACTIVE_SESSION', hashMode: 'CALLER',
    });
    expect(routes.find(r => r.routeId === 'publishRecleanTemplate')).toMatchObject({
      path: '/v1/admin/reclean-templates', method: 'POST', authority: 'ACTIVE_SESSION',
      rpc: 'publish_reclean_cleaning_template', commandName: 'cleaning_template.publish_reclean',
    });
    expect(routes.filter(r => r.hashMode === 'NONE')).toHaveLength(28);
    expect(routes.find(r => r.routeId === 'confirmSheetRoomPin')).toMatchObject({
      path: '/v1/rooms/{roomId}/pin-recovery/confirm-sheet', method: 'POST',
      hashMode: 'NONE', rpc: null, authority: 'ACTIVE_SESSION', sqlExtension: 'ROOM_PIN_RECOVERY_625',
    });
    expect(routes.filter(r => r.hashMode === 'READ_ONLY')).toHaveLength(11);
    expect(routes.find(r => r.routeId === 'getRoomFixedMemosBatch')).toMatchObject({
      method: 'POST', path: '/v1/rooms/fixed-memos/batch', hashMode: 'READ_ONLY', rpc: null, commandName: null,
    });
    expect(routes.find(r => r.routeId === 'listCurrentAttemptSummaries')).toMatchObject({
      method: 'POST', path: '/v1/attempts/current/batch', hashMode: 'READ_ONLY', rpc: null, commandName: null,
    });
    expect(routes.find(r => r.routeId === 'previewDeveloperRoomCatalogImport')).toMatchObject({
      path: '/v1/developer/room-catalog/import/preview', hashMode: 'READ_ONLY', rpc: null, commandName: null,
    });
    expect(routes.filter(r => r.hashMode === 'ATOMIC_RPC')).toHaveLength(1);
  });
  it('never grants ordinary admission to read-only or same-transaction dispatch routes', () => {
    const rows = admissionRouteRows(routes);
    for (const route of routes.filter(r => ['READ_ONLY', 'ATOMIC_RPC'].includes(r.hashMode))) {
      expect(rows).not.toContain(`('${route.routeId}',`);
    }
  });
  it.each(receipt.map(r => [r.routeId, r.commandName, r.keyArgument, r.kind]))(
    'binds %s to the reviewed command receipt, never an HTTP body hash', (route, command, key, kind) => {
      expect(admissionRouteRows(routes)).toContain(`'${route}', '${kind}'`);
      const row = admissionRouteRows(routes).split('\n').find(s => s.includes(`'${route}',`));
      expect(row).toContain(`'${command}', '${key}'`);
    },
  );
  it.each([
    r => { r[0].routeId = "x'); select dangerous(); --"; },
    r => { r.push({ ...r[0] }); },
    r => { r[0].hashMode = 'TRUST_HTTP_200'; },
    r => { r[0].commandName = null; },
    r => { r[0].commandName = "' or true --"; },
    r => { r[0].rpc = null; },
    r => { r[0].authority = 'LOGIN'; },
    r => { r[0].authority = 'CALLER_BOOLEAN'; },
    r => { r[0].keyArgument = 'caller_token'; },
    r => { r[0].hashMode = 'SQL_AVAILABILITY'; },
    r => { r[0].hashMode = 'ATOMIC_RPC'; },
    r => { r.find(x => x.hashMode === 'READ_ONLY').rpc = 'mutate_everything'; },
  ])('fails closed for unreviewed manifest substitutions', mutate => {
    const changed = structuredClone(routes); mutate(changed);
    expect(() => admissionRouteRows(changed)).toThrow('ADMISSION_MANIFEST_INVALID');
  });
  it('requires exactly one template binding position', () => {
    expect(() => generateAdmissionSql(routes, '')).toThrow('ADMISSION_TEMPLATE_INVALID');
    expect(() => generateAdmissionSql(routes, '@@HTTP_ROUTES@@@@HTTP_ROUTES@@')).toThrow('ADMISSION_TEMPLATE_INVALID');
  });
  it.each(['v15', 'v17'])('parses source and prepared rollback-only regressions with %s without a DB connection', async version => {
    const parser = require(`@pgsql/parser/${version}`);
    for (const file of ['supabase/migrations/20261025032719_operation_admission_authority.sql',
      'supabase/tests/operation_http_admission.sql']) {
      const parsed = await parser.parse(read(file));
      expect(parsed.stmts.length).toBeGreaterThan(8);
    }
  });
  it('preserves the source128 preview collector and source127 classification fingerprint', () => {
    expect(source).not.toContain('create or replace function private.collect_developer_reset_impact_preview');
    expect(source).not.toContain('create table');
    expect(source).not.toMatch(/\b(?:delete from|truncate)\b/i);
  });
});
