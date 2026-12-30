import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LOCAL_DB_CONTAINER, LOCAL_PROJECT_ID, SUPABASE_CLI_VERSION, validateLocalContainer,
  validateLocalDockerEndpoint, validateLocalProjectConfig } from './db-lint-baseline.mjs';

// Exact isolated local110 ->111 gate, not a production/recovery migration tool.
// Importing this module does not read fixtures, create files or start processes.
// SOURCE CANDIDATE: source/mock PASS is not an actual database upgrade PASS.
const root = fileURLToPath(new URL('..', import.meta.url));
const cli = join(root, 'node_modules', 'supabase', 'dist', 'supabase.js');
const migrationDirectory = join(root, 'supabase', 'migrations');
const manifestPath = join(root, 'supabase', 'migration-manifest.dev.json');
const migrationPattern = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const temporaryPrefix = 'post-approval-room-issue-upgrade-';
const baselineVersion = '20261005011912', ledgerVersion = '20261005023103';
// dev8bdaec3 + #376: only unapplied db_static_warning_remediation changes.
// SHA256(JSON.stringify(the exact ordered 110 manifest records)).
export const POST_APPROVAL_UPGRADE_PREFIX_SHA256 = '607b6a288718b250a74319027a4b63ba43dd47212c7fc8fec1f7985a1e5de6d5';
// Same reviewed prefix: SHA256(JSON.stringify(ordered {file,sha256} pairs)).
// Manifest records omit versions; this independently pins every filename too.
export const POST_APPROVAL_UPGRADE_FILE_PREFIX_SHA256 = 'c2d8a88d2d458fc7ae185fbbb4f358c12a5074fb96493aeb77a638070b6d90b9';
export const POST_APPROVAL_UPGRADE_TABLES = Object.freeze([
  'private.post_approval_room_issue_drafts', 'private.post_approval_room_issue_draft_revisions',
  'private.post_approval_room_issue_reports', 'private.post_approval_issue_collections',
  'private.post_approval_issue_upload_admissions', 'private.post_approval_issue_quota_permits',
  'private.post_approval_issue_quota_refreshes', 'private.post_approval_issue_quota_permit_uses',
  'private.post_approval_issue_upload_operations', 'private.post_approval_issue_upload_handovers',
  'private.post_approval_issue_upload_states', 'private.post_approval_issue_upload_events',
  'private.post_approval_issue_provider_objects', 'private.post_approval_issue_folder_bindings',
  'private.post_approval_issue_identity_tombstones', 'private.post_approval_issue_evidence_acceptances',
  'private.post_approval_issue_evidence_items', 'private.post_approval_issue_report_seals',
  'private.post_approval_issue_report_closures', 'private.post_approval_issue_quota_pending',
  'private.post_approval_issue_delete_barriers', 'private.post_approval_issue_purge_jobs',
  'private.post_approval_issue_purge_scan',
]);
export const POST_APPROVAL_UPGRADE_PATCHES = Object.freeze([
  { signature: 'private.photo_quota_context(timestamp with time zone)',
    needle: "return jsonb_build_object('revision',q.revision",
    replacement: "pending:=pending+(select coalesce(sum(reserved_bytes),0)::bigint from private.post_approval_issue_quota_pending where operation_id is not null or expires_at>p_at)\n    +307200*(select count(*) from (select distinct actor_profile_id,key_digest from private.post_approval_issue_quota_permits p where p.expires_at>p_at\n      and not exists(select 1 from private.post_approval_issue_upload_admissions ad where ad.actor_profile_id=p.actor_profile_id and ad.idempotency_key_digest=p.key_digest)) permits);\n    return jsonb_build_object('revision',q.revision" },
  { signature: 'public.admit_photo_upload(uuid,uuid,uuid,uuid,bigint,uuid,bigint,text)',
    needle: "'compensation_pending')))>=" + '8 then',
    replacement: "'compensation_pending')))+private.post_approval_issue_extra_inflight(p_actor_profile_id,at_time)>=8 then" },
  { signature: 'public.admit_photo_collection_upload(uuid,uuid,uuid,uuid,bigint,uuid,uuid,bigint,bigint,text)',
    needle: "'compensation_pending'))) >= 8 then",
    replacement: "'compensation_pending'))) + private.post_approval_issue_extra_inflight(p_actor_profile_id,at_time) >= 8 then" },
  { signature: 'public.begin_photo_upload(uuid,uuid,uuid,uuid,bigint,uuid,bigint,text,text,integer,text,text)',
    needle: "(select count(*) from private.photo_upload_states where actor_profile_id=p_actor_profile_id and status in ('reserved','provider_succeeded'))>=8",
    replacement: 'private.post_approval_issue_single_transition_inflight(p_actor_profile_id,p_attempt_id,p_assignment_id,p_assignment_revision,p_target_slot_id,p_expected_photo_revision,p_idempotency_key_digest,clock_timestamp())>=8' },
  { signature: 'private.capture_photo_identity_tombstone()',
    needle: 'insert into private.photo_provider_identity_tombstones(locator_digest,object_id,folder_registry_id)',
    replacement: "if exists(select 1 from private.post_approval_issue_identity_tombstones where locator_digest=dig) then raise exception using errcode='23505',message='PHOTO_PROVIDER_IDENTITY_CONFLICT'; end if; insert into private.photo_provider_identity_tombstones(locator_digest,object_id,folder_registry_id)" },
  { signature: 'private.maybe_retire_photo_folder(uuid,timestamp with time zone)', needle: 'if eligible then',
    replacement: 'if exists(select 1 from private.post_approval_issue_provider_objects o where o.provider_folder_id=folder.provider_folder_id and o.purged_at is null)\n    or exists(select 1 from private.post_approval_issue_folder_bindings b join private.post_approval_issue_provider_objects o on o.operation_id=b.operation_id\n      where b.folder_registry_id=folder.id and o.purged_at is null) then eligible:=false; end if; if eligible then' },
  { signature: 'private.notification_source_is_valid(text,uuid,uuid,text,uuid,uuid,uuid)', needle: '\nbegin\n',
    replacement: "\nbegin\n if p_event_family='post_approval_room_issue.reported_admin' then return private.post_approval_issue_notification_valid(p_actor,p_recipient,p_source_id,p_room,p_cleaning_target,p_deep_link_entity); end if;\n" },
].map(Object.freeze));
export const POST_APPROVAL_UPGRADE_NOTIFICATION = Object.freeze({
  event_family: 'post_approval_room_issue.reported_admin', category: 'room_issue_reported',
  source_entity_kind: 'post_approval_room_issue_report', recipient_capability: 'admin.inspection_queue',
  requires_action: false, push_eligible: true, resolver_kind: 'none', deep_link_kind: 'submission',
  group_family: 'post_approval_room_issue_reported', group_scope_kind: 'room', contract_version: 1,
});
const oldTableTriggers = Object.freeze({
  'private.photo_storage_quota_snapshot.post_approval_issue_refresh_quota': {
    table: 'private.photo_storage_quota_snapshot', name: 'post_approval_issue_refresh_quota', type: 21,
    function: 'private.post_approval_issue_sync_quota', when: null,
  },
  'public.audit_events.post_approval_issue_report_notification': {
    table: 'public.audit_events', name: 'post_approval_issue_report_notification', type: 5,
    function: 'private.dispatch_post_approval_issue_notification',
    when: "new.event_type = 'post_approval_room_issue.reported'::text",
  },
});
const foreignKeysToOldTables = Object.freeze([
  ['private.post_approval_room_issue_drafts', ['reported_by_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_room_issue_drafts', ['assignment_id'], 'public.cleaning_assignments', ['id']],
  ['private.post_approval_room_issue_drafts', ['original_performer_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_room_issue_drafts', ['room_id'], 'public.rooms', ['id']],
  ['private.post_approval_room_issue_drafts', ['source_submission_id', 'cleaning_attempt_id'], 'public.cleaning_submissions', ['id', 'cleaning_attempt_id']],
  ['private.post_approval_room_issue_drafts', ['cleaning_attempt_id', 'cleaning_target_id'], 'public.cleaning_attempts', ['id', 'cleaning_target_id']],
  ['private.post_approval_room_issue_draft_revisions', ['actor_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_room_issue_reports', ['reported_by_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_issue_upload_admissions', ['actor_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_issue_quota_permits', ['actor_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_issue_upload_handovers', ['previous_actor_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_issue_upload_handovers', ['actor_profile_id'], 'public.profiles', ['id']],
  ['private.post_approval_issue_folder_bindings', ['folder_registry_id'], 'private.photo_drive_folder_identities', ['id']],
  ['private.post_approval_issue_report_closures', ['closed_by_profile_id'], 'public.profiles', ['id']],
]);
const snapshotNames = ['public.get_cleaning_attempt_lifecycle_impact', 'public.get_limited_cleaning_attempt',
  'public.get_offline_event_quarantine', 'public.list_checkout_cleaning_templates', 'public.list_offline_event_quarantine',
  'public.list_room_type_catalog', 'public.get_room_board_projection'];
const freshNames = ['private.assert_photo_upload_actor', 'private.cancel_unavailable_cleaning_assignment_at',
  'private.complete_limited_attempt_at', 'private.create_cleaning_submission_session_core',
  'private.manage_cleaning_attempt_lifecycle_at', 'private.resolve_offline_quarantine_at', 'private.start_attempt_with_lease_at',
  'private.sync_attempt_event_at', 'public.correct_room_occupancy', 'public.get_photo_upload_receipt_with_session',
  'public.list_limited_cleaning_attempts', 'public.list_room_events', 'public.list_room_issues', 'public.list_room_issues_page',
  'public.list_room_operation_blocks', 'public.list_room_operation_blocks_page', 'public.override_room_display_status',
  'public.publish_checkout_cleaning_template', 'public.list_room_reports_page'];
const callerNeedles = ['private.assert_attempt_actor_session(', 'private.assert_attempt_actor_session_fresh(',
  'private.assert_attempt_actor_session_at_clock('];
const oldProtectedTables = ['public.rooms', 'public.cleaning_targets', 'public.cleaning_assignments', 'public.cleaning_attempts',
  'public.cleaning_submissions', 'public.inspection_decisions', 'public.earnings', 'public.payroll_cycles',
  'private.attempt_photo_versions', 'private.submission_photo_bindings', 'private.submission_photo_binding_sets',
  'private.photo_provider_objects', 'private.photo_upload_acceptances', 'private.photo_retention_records',
  'private.photo_retention_links', 'private.attempt_room_issue_reports'];
const freshRelations = [...oldProtectedTables.filter(table => table !== 'public.rooms'),
  'auth.users', 'auth.sessions', 'public.profiles', 'public.reservations', 'private.command_executions',
  'private.notification_delivery_outbox', 'private.photo_upload_admissions', 'private.photo_upload_operations',
  'private.photo_upload_states', 'private.photo_provider_identity_tombstones', 'private.photo_storage_names',
  'private.photo_drive_folder_identities', 'private.photo_quota_pending', ...POST_APPROVAL_UPGRADE_TABLES];
export const POST_APPROVAL_UPGRADE_FRESH_TABLES = Object.freeze([...freshRelations]);
const sha = value => createHash('sha256').update(value).digest('hex');
const literal = value => `'${value.replaceAll("'", "''")}'`;
const same = (actual, expected, message) => assert.deepEqual([...actual].sort(), [...expected].sort(), message);
const count = (source, needle) => source.split(needle).length - 1;
const normalizeType = type => ({ timestamptz: 'timestamp with time zone', int: 'integer', bool: 'boolean' })[type] ?? type;
const identity = (name, types) => `${name}(${types.map(normalizeType).join(',')})`;
const ownerAcl = { grantor: 'postgres', grantee: 'postgres', privilege: 'EXECUTE', grantable: false };
const serviceAcl = { ...ownerAcl, grantee: 'service_role' };

export function validatePostApprovalUpgradeSource(manifest, entries) {
  assert.equal(manifest.schemaVersion, 1); assert.equal(manifest.release, 'dev');
  assert.equal(manifest.hashAlgorithm, 'sha256-lf-utf8'); assert([111,112,113,114,115,116,117,118,119,120,121,122,123,124,125,126,127,128,129,130,131,132,133,134,135,136,137,138,139,140,141,142,143,144,145,146,147,148,149,150,151,152,153,154,155,156,157,158,159,160,161,162,163,164,165,166,167,168,169,170,171,172,173,174,175,176,177,178,179,180,181,182,183,184,185,186,187,188,189,190,191,192,193,194,195,196].includes(manifest.totalCount));
  assert.equal(manifest.migrations.length, manifest.totalCount); assert.equal(entries.length, manifest.totalCount);
  assert.equal(manifest.head, { 111: 'post_approval_room_issue_ledger', 112: 'room_event_effective_lookup_indexes', 113: 'common_auth_context_read', 114: 'room_board_issue_counts_single_scan', 115: 'assignment_tomorrow_backlog', 116: 'payroll_remittance_basis_materialized', 117: 'payroll_projection_materialization', 118: 'assignment_midnight_rollover', 119: 'room_pin_transfer', 120: 'photo_upload_pre_provider_retry', 121: 'photo_finalize_snapshot', 122: 'post_approval_memo_only', 123: 'cleaning_overdue_delivery_clock', 124: 'assignment_card_hydration', 125: 'developer_reset_preview', 126: 'photo_collection_upload_batch', 127: 'developer_reset_row_impact', 128: 'developer_operational_safety_gates', 129: 'developer_reset_template_inventory', 130: 'operation_admission_authority', 131: 'operation_atomic_audit_admission', 132: 'operation_worker_admission', 133: 'operation_scheduler_admission', 134: 'operation_pin_worker_admission', 135: 'developer_reset_receipt_store', 136: 'developer_template_handover_effect', 137: 'operation_lifecycle_admission', 138: 'room_ready_correction', 139: 'password_change_prepare_effect_marker', 140: 'assignment_instruction_memo', 141: 'operation_offline_resolution_admission', 142: 'password_effect_completion', 143: 'room_arrival_readiness_projection', 144: 'room_fixed_memo', 145: 'current_week_availability_approval', 146: 'db_lint_source_corrections', 147: 'availability_guard_unused_parameter', 148: 'room_type_cleaning_fee', 149: 'assignment_change_request_history_acl', 150: 'finite_service_role_authority', 151: 'availability_change_notifications', 152: 'all_notification_device_push', 153: 'assignment_force_recall', 154: 'assignment_planned_work_date', 155: 'assignment_live_updates', 156: 'room_pin_sheet_confirmation', 157: 'current_device_test_push', 158: 'admin_reclean_cleaning_template_publication', 159: 'assignment_push_summary', 160: 'inspection_reclean_without_published_template', 161: 'developer_room_catalog_bulk_import', 162: 'catalog_checkout_criteria', 163: 'photo_report_room_number_width', 164: 'dynamic_room_pin_sheet_resync', 165: 'complaint_inspected_sources', 166: 'maid_screen_read_summaries', 167: 'manual_payroll_additions', 168: 'inspection_written_rejection_reason', 169: 'retain_notified_cleaning_performer', 170: 'cleaning_performer_corrections', 171: 'manual_maid_penalties', 172: 'assignment_room_read_performance', 173: 'room_initial_readiness', 174: 'cancel_unentered_reservation_after_schedule', 175: 'request_room_pin_sheet_changes', 176: 'inspection_reclean_original_fee_and_current_work', 177: 'inspection_reclean_recovery', 178: 'complaint_administrative_close', 179: 'limited_submission_revision', 180: 'inspection_reclean_assigned_replacement', 181: 'day_use_reservation_type', 182: 'day_use_reservation_contract', 183: 'room_field_readiness_confirmation', 184: 'assignment_checkout_rounds', 185: 'reservation_arrival_evidence_guard', 186: 'operator_confirmed_assignment_schedule_evidence', 187: 'maid_parallel_room_execution', 188: 'room_fixed_memos_batch', 189: 'room_board_projection_reuse', 190: 'cleaning_history_search', 191: 'room_live_read_efficiency', 192: 'admin_no_show_cancellation', 193: 'assignment_request_during_cleaning', 194: 'restrict_maid_private_columns', 195: 'preserve_unstarted_extension_assignment', 196: 'allow_zero_feedback' }[manifest.totalCount]);
  assert.equal(manifest.pending.head, manifest.head); assert.equal(manifest.pending.count, manifest.totalCount - 78);
  assert.deepEqual(manifest.baseline, { count: 78, head: 'reservation_bookability_optional_guest_count' });
  assert.equal(sha(JSON.stringify(manifest.migrations.slice(0, 110))), POST_APPROVAL_UPGRADE_PREFIX_SHA256);
  let previous = '';
  const validated = [...entries].sort((a, b) => a.file.localeCompare(b.file)).map((entry, index) => {
    const match = migrationPattern.exec(entry.file), record = manifest.migrations[index];
    assert(entry.isFile === true && entry.isSymbolicLink === false && match && match[1] > previous);
    assert.deepEqual(Object.keys(record).sort(), ['name', 'order', 'sha256']);
    assert.equal(record.order, index + 1); assert.equal(record.name, match[2]);
    const bytes = Buffer.from(entry.raw), raw = bytes.toString('utf8');
    assert.deepEqual(Buffer.from(raw, 'utf8'), bytes, 'Reject non UTF-8 input instead of silently replacing bytes');
    const canonical = raw.replaceAll('\r\n', '\n'); assert(!canonical.includes('\r'));
    assert.equal(sha(canonical), record.sha256); previous = match[1];
    return { file: entry.file, version: match[1], name: match[2], sha256: record.sha256, rawSha256: sha(bytes), canonical };
  });
  assert.equal(sha(JSON.stringify(validated.slice(0, 110).map(({ file, sha256 }) => ({ file, sha256 })))),
    POST_APPROVAL_UPGRADE_FILE_PREFIX_SHA256, 'Exact dev110 filename/version and source SHA prefix required');
  assert.equal(validated[109].file, `${baselineVersion}_room_candle_session_hard_expiry.sql`);
  assert.equal(validated[110].file, `${ledgerVersion}_post_approval_room_issue_ledger.sql`);
  if (validated.length >= 112) {
    assert.equal(validated[111].file, '20261009081846_room_event_effective_lookup_indexes.sql');
    assert.equal(validated[111].sha256, 'dc9ee95371faa2b0daae9cd3b279c0b0d38c243581ca73bdc5e5260375aae41c',
      'Only the reviewed index-only112 tail is permitted, not arbitrary future migrations');
  }
  if (validated.length >= 113) {
    assert.equal(validated[112].file, '20261010143530_common_auth_context_read.sql');
    assert.equal(validated[112].sha256, '522b9c0c146243a0c78013f756a4711ac491569361faae24cbd8749969784ffd',
      'Only the source-reviewed auth-context113 tail is permitted, not arbitrary future migrations');
  }
  if (validated.length >= 114) {
    assert.equal(validated[113].file, '20261010153508_room_board_issue_counts_single_scan.sql');
    assert.equal(validated[113].sha256, '609b0846902173b91ca7f081d8e38329c1c0d3cd94ec2f5e194912819b59992c',
      'Only the source-reviewed issue-count114 tail is permitted, not arbitrary future migrations');
  }
  if (validated.length >= 115) {
    assert.equal(validated[114].file, '20261010154753_assignment_tomorrow_backlog.sql');
    assert.equal(validated[114].sha256, '3e1b9c6829ee4b7869c09471ccee289d49818633ff72c3b956550f1a82a33e2b',
      'Only the source-reviewed planning115 tail is permitted, not arbitrary future migrations');
  }
  if (validated.length >= 116) {
    assert.equal(validated[115].file, '20261013063440_payroll_remittance_basis_materialized.sql');
    assert.equal(validated[115].sha256, '3f6f47b6969a12ffe61b9a2ef56a5cef87dbd9b124a6ab5630889e1763248462',
      'Only the source-reviewed payroll-basis116 tail is permitted, not arbitrary future migrations');
  }
  if (validated.length >= 117) {
    assert.equal(validated[116].file, '20261013064056_payroll_projection_materialization.sql');
    assert.equal(validated[116].sha256, '02dd365a9e9356595b903becd7f07513c27c640d35118bee460f24589fd2094a',
      'Only the source-reviewed payroll117 tail is permitted, not arbitrary future migrations');
  }
  if (validated.length >= 118) {
    assert.equal(validated[117].file, '20261013065246_assignment_midnight_rollover.sql');
    assert.equal(validated[117].sha256, 'dc7fee28c3049c870072ff53f93427af14b11179c5e208321924d72c49613da8',
      'Only the source-reviewed midnight118 tail is permitted, not arbitrary future migrations');
  }
  if (validated.length >= 119) {
    assert.equal(validated[118].file, '20261013072848_room_pin_transfer.sql');
    assert.equal(validated[118].sha256, '77a5de1fcb89d355bb59a2247c6b36414defb4ec911e1e8afcc30aaaa8e64725',
      'Only the source-reviewed PIN-transfer119 tail is permitted');
  }
  if (validated.length >= 120) {
    assert.equal(validated[119].file, '20261021142440_photo_upload_pre_provider_retry.sql');
    assert.equal(validated[119].sha256, 'a2e2e5383ad8c280b38fcbb4df3d5c9fa02b1b5c750c78dced935b845446c814',
      'Only the source-reviewed photo-retry120 tail is permitted');
  }
  if (validated.length >= 121) {
    assert.equal(validated[120].file, '20261022041603_photo_finalize_snapshot.sql');
    assert.equal(validated[120].sha256, '739c075894943666b8a546a10d838fc406a4bacfd7ddcfc550383468b7bee415',
      'Only the source-reviewed photo-finalize121 tail is permitted');
  }
  if (validated.length >= 122) {
    assert.equal(validated[121].file, '20261022135443_post_approval_memo_only.sql');
    assert.equal(validated[121].sha256, '72402db775a83d683061eda1192765c8b1e9f27920ad987dfc5ab7511b3e1fa7',
      'Only the source-reviewed memo-only122 tail is permitted');
  }
  if (validated.length >= 123) {
    assert.equal(validated[122].file, '20261024041819_cleaning_overdue_delivery_clock.sql');
    assert.equal(validated[122].sha256, '7a517ff02679dbc8c7e895ea911e3d08fe337f78bb4a5f56b139444392bdd9cd',
      'Only the source-reviewed overdue-clock123 tail is permitted');
  }
  if (validated.length >= 124) {
    assert.equal(validated[123].file, '20261025020616_assignment_card_hydration.sql');
    assert.equal(validated[123].sha256, 'c82c9b3b950c1ec92460b4f597451791222b9bfeee9f7a5868ef6c3ed7e87607',
      'Only the source-reviewed card-hydration124 tail is permitted');
  }
  if (validated.length >= 125) {
    assert.equal(validated[124].file, '20261025021139_developer_reset_preview.sql');
    assert.equal(validated[124].sha256, 'b9c1f020cbfdcd741980fff1d5a92031a9eab45ee9183fe430f72b1988ed9677',
      'Only the source-reviewed read-only reset-preview tail is permitted');
  }
  if (validated.length >= 126) {
    assert.equal(validated[125].file, '20261025022445_photo_collection_upload_batch.sql');
    assert.equal(validated[125].sha256, '3a89a10f24a6dbcfd0eecf77935e7c580313f8f9039d4fc3b6148718ccee1c71',
      'Only the source-reviewed bounded photo-batch126 tail is permitted');
  }
  if (validated.length >= 127) {
    assert.equal(validated[126].file, '20261025024327_developer_reset_row_impact.sql');
    assert.equal(validated[126].sha256, '3ee8731e5fe1a5872e479a0015dd7427a0c2426a2ee9f45b5157b7253b6771fc',
      'Only the source-reviewed read-only row-impact127 tail is permitted');
  }
  if (validated.length >= 128) {
    assert.equal(validated[127].file, '20261025025742_developer_operational_safety_gates.sql');
    assert.equal(validated[127].sha256, '4e598b0a464bc8f59716c11a1e4ea87f84d527b00f5a4e0f788cbd0052583f90',
      'Only the source-reviewed operation-gates128 tail is permitted');
  }
  if (validated.length >= 129) {
    assert.equal(validated[128].file, '20261025031218_developer_reset_template_inventory.sql');
    assert.equal(validated[128].sha256, 'a36e78db633c8bdb92cf2382940d5937da17c554dca2228b77227e05880213ed',
      'Only the source-reviewed template-inventory129 tail is permitted');
  }
  if (validated.length >= 130) {
    assert.equal(validated[129].file, '20261025032719_operation_admission_authority.sql');
    assert.equal(validated[129].sha256, '03d67e06609adad00d72805332c53dc550000145368f428e21f2168bc6ca2b43',
      'Only the source-reviewed HTTP-admission130 tail is permitted');
  }
  if (validated.length >= 131) {
    assert.equal(validated[130].file, '20261025035331_operation_atomic_audit_admission.sql');
    assert.equal(validated[130].sha256, '93decb4aa53ce505a9cccfc95dcb1f7bb8f25644cca75cd9d80e881ea38dd628',
      'Only the source-reviewed atomic-audit131 tail is permitted');
  }
  if (validated.length >= 132) {
    assert.equal(validated[131].file, '20261025040854_operation_worker_admission.sql');
    assert.equal(validated[131].sha256, '8b047f6cb444411556943eb670f0f8f87282a7ae2415d4cf653c5bca31efe099',
      'Only the source-reviewed notification-worker132 tail is permitted');
  }
  if (validated.length >= 133) {
    assert.equal(validated[132].file, '20261025043054_operation_scheduler_admission.sql');
    assert.equal(validated[132].sha256, '769a44fff26efbf6b43643c045e8120a891e9076ec3705225489a4412a367bdd',
      'Only the source-reviewed scheduler-worker133 tail is permitted');
  }
  if (validated.length >= 134) {
    assert.equal(validated[133].file, '20261025043354_operation_pin_worker_admission.sql');
    assert.equal(validated[133].sha256, 'e9787e1da5e8203267547dba580fe4b09933c3751c89ad0bb94bb1d2268acbd1',
      'Only the source-reviewed pin-worker134 tail is permitted');
  }
  if (validated.length >= 135) {
    assert.equal(validated[134].file, '20261025051231_developer_reset_receipt_store.sql');
    assert.equal(validated[134].sha256, '3e9513bbfb8f071e173bd1b3838d389fab123dc827ee3ed55641bbcd74c77299',
      'Only the source-reviewed reset-receipt135 tail is permitted');
  }
  if (validated.length >= 136) {
    assert.equal(validated[135].file, '20261025072617_developer_template_handover_effect.sql');
    assert.equal(validated[135].sha256, '2d087c3d4db572fefd32b8068f7a0c5956ea8a3d4ae494f1f4d9a9f1c14b8cca',
      'Only the source-reviewed template-handover136 tail is permitted');
  }
  if (validated.length >= 137) {
    assert.equal(validated[136].file, '20261025081701_operation_lifecycle_admission.sql');
    assert.equal(validated[136].sha256, '937e54348e55994619894eb9350a55306d6dc8ce56012e6bb922ca9d4854c582',
      'Only the source-reviewed lifecycle-admission137 tail is permitted');
  }
  if (validated.length >= 138) {
    assert.equal(validated[137].file, '20261030123748_room_ready_correction.sql');
    assert.equal(validated[137].sha256, 'a24df12dc50e1a48f0e1fe1dc3b2b71a085481d3b3a422e082611b014423fff8',
      'Only the source-reviewed room-ready138 tail is permitted');
  }
  if (validated.length >= 139) {
    assert.equal(validated[138].file, '20261030141647_password_change_prepare_effect_marker.sql');
    assert.equal(validated[138].sha256, 'fba87ded4fd085d2d4da8659e32897f79dcebbfd224adaf19a42fb9317f4bf95',
      'Only the source-reviewed password-effect139 tail is permitted');
  }
  if (validated.length >= 140) {
    assert.equal(validated[139].file, '20261030143048_assignment_instruction_memo.sql');
    assert.equal(validated[139].sha256, '9bdadc1789d8971b920368af45f3483091e2bddc21af91f3fcb4d6a4d8fcf1e9',
      'Only the source-reviewed assignment-instruction140 tail is permitted');
  }
  if (validated.length >= 141) {
    assert.equal(validated[140].file, '20261030174256_operation_offline_resolution_admission.sql');
    assert.equal(validated[140].sha256, 'd5b55ad940fa9d22891f9df85edeaad161dafc9107bb883a28925600240d65dd',
      'Only the source-reviewed offline-resolution141 tail is permitted');
  }
  if (validated.length >= 142) {
    assert.equal(validated[141].file, '20261030183754_password_effect_completion.sql');
    assert.equal(validated[141].sha256, 'd376583cce221bfefa07c8839acf2b4b572dacee4428790373d106eefe1974c8', 'Only the source-reviewed password-completion142 tail is permitted');
  }
  if (validated.length >= 143) {
    assert.equal(validated[142].file, '20261101104125_room_arrival_readiness_projection.sql');
    assert.equal(validated[142].sha256, 'f63a47dbe170828c9f6126e004a7c398a9589373461e1999c94c7355eb91838a', 'Only the reviewed read-only arrival143 tail is permitted');
  }
  if (validated.length >= 144) {
    assert.equal(validated[143].file, '20261101131722_room_fixed_memo.sql');
    assert.equal(validated[143].sha256, '2b1f16198d6b2a16ccf83901e65a7e9b2d99fc439d446d25d49c97be41725eec', 'Only reviewed room memo144 tail permitted');
  }
  if (validated.length >= 145) {
    assert.equal(validated[144].file, '20261101230757_current_week_availability_approval.sql');
    assert.equal(validated[144].sha256, '7b4b70d2a506dd028aa02469369429c5971eb160769e168438cf6f8fa61aa70c', 'Only reviewed current-week approval145 tail permitted');
  }
  if (validated.length >= 146) {
    assert.equal(validated[145].file, '20261101235131_db_lint_source_corrections.sql');
    assert.equal(validated[145].sha256, 'b7f6834b471877e8a209116e669c566320bd2d67894952947abb351149377282', 'Only reviewed lint-correction146 tail permitted');
  }
  if (validated.length >= 147) {
    assert.equal(validated[146].file, '20261101235415_availability_guard_unused_parameter.sql');
    assert.equal(validated[146].sha256, 'a3d9e37ce45ebe1f1f6b5ad68e63feb79b401ffb4eb26c389520e9c18aec7d3f', 'Only reviewed availability-guard147 tail permitted');
  }
  if (validated.length >= 148) {
    assert.equal(validated[147].file, '20261102111756_room_type_cleaning_fee.sql');
    assert.equal(validated[147].sha256, '5f0f7f852c0833950a66800bbda245de16a4728aac35ca818e4747f4198ed535', 'Only reviewed admin cleaning-fee148 tail permitted');
  }
  if (validated.length >= 149) {
    assert.equal(validated[148].file, '20261104144746_assignment_change_request_history_acl.sql');
    assert.equal(validated[148].sha256, '9a08814b48ed04eea922cfa3badd5340900ae03ecaaaeb9302d35180b71356ef', 'Only reviewed request-history ACL149 tail permitted');
  }
  if (validated.length >= 150) {
    assert.equal(validated[149].file, '20261104211056_finite_service_role_authority.sql');
    assert.equal(validated[149].sha256, 'fc2005d02a4318e1ee76bd54c6bc6d645529cc5e409b35726021201468275586', 'Only reviewed finite-authority150 tail permitted');
  }
  if (validated.length >= 156) {
    assert.equal(validated[155].file, '20261204015253_room_pin_sheet_confirmation.sql');
    assert.equal(validated[155].sha256, '3fd33bfcca36513042373df7e6b4b4a1d0d0aeab202d4278304b593bd0fd4104');
  }
  if (validated.length >= 161) {
    assert.equal(validated[160].file, '20261205103413_developer_room_catalog_bulk_import.sql');
    assert.equal(validated[160].sha256, '709d07f78911746c908c130763ac3a021ed3a13d1e845ce35700e62f736345a9', 'Only the reviewed developer_room_catalog_bulk_import migration is permitted');
  }
  if (validated.length >= 162) {
    assert.equal(validated[161].file, '20261205103612_catalog_checkout_criteria.sql');
    assert.equal(validated[161].sha256, '7a9569770c4db3bb2fcd3708ca5ddd54894f5bc11262a3f8e0158d9b9136e9e6', 'Only the reviewed catalog_checkout_criteria migration is permitted');
  }
  if (validated.length >= 163) {
    assert.equal(validated[162].file, '20261205103856_photo_report_room_number_width.sql');
    assert.equal(validated[162].sha256, 'a099003603f45d2c09ee999752a4060db6d73c0796726f4b67ac86b6e2e3826b', 'Only the reviewed photo_report_room_number_width migration is permitted');
  }
  if (validated.length >= 167) {
    assert.equal(validated[166].file, '20261206082653_manual_payroll_additions.sql');
    assert.equal(validated[166].sha256, '1437c88a18554df5ae3ac98e5c1f27fe3479b77ae8a9142f2ccd217a56eb21aa',
      'Only the reviewed manual payroll additions migration is permitted');
  }
  if (validated.length >= 168) {
    assert.equal(validated[167].file, '20261206082723_inspection_written_rejection_reason.sql');
    assert.equal(validated[167].sha256, 'bb751ce94c739adb6a53493e8bb487a327165fdf52f10adc1374e085213d5420',
      'Only the reviewed inspection written rejection reason migration is permitted');
  }
  if (validated.length >= 169) {
    assert.equal(validated[168].file, '20261206082748_retain_notified_cleaning_performer.sql');
    assert.equal(validated[168].sha256, '2875ca49352d43a5f524d6e9adf486c00c695e80348cc54f0923d3fec5644033',
      'Only the reviewed notified cleaning performer carryover migration is permitted');
  }
  if (validated.length >= 177) {
    assert.equal(validated[176].file, '20261209141100_inspection_reclean_recovery.sql');
    assert.equal(validated[176].sha256, '7f05013860115b0489c9818b6a696b01fa4e9b46633c8961ba7f8b5e4a250ed1',
      'Only the reviewed inspection reclean recovery migration is permitted');
  }
  if (validated.length >= 178) {
    assert.equal(validated[177].file, '20261209141105_complaint_administrative_close.sql');
    assert.equal(validated[177].sha256, 'c6305b203949590b91d0abb42a965781fc09e70c34f47fc1545ab18717b9c638',
      'Only the reviewed administrative complaint closure migration is permitted');
  }
  if (validated.length >= 180) {
    assert.equal(validated[179].file, '20261209142818_inspection_reclean_assigned_replacement.sql');
    assert.equal(validated[179].sha256, 'c49ae3ecb5567867b4abfe2d751d5442fdc0d7a5ed91979eeee9768b2d6811bf',
      'Only the reviewed assigned reclean replacement migration is permitted');
  }
  if (validated.length >= 179) {
    assert.equal(validated[178].file, '20261209141934_limited_submission_revision.sql');
    assert.equal(validated[178].sha256, '04a02d3fd396d7d21a498c662882d6f19d35c5abea58cfe1ffa2c2001353a976',
      'Only the reviewed limited submission revision migration is permitted');
  }
  if (validated.length >= 175) {
    assert.equal(validated[174].file, '20261209123500_request_room_pin_sheet_changes.sql');
    assert.equal(validated[174].sha256, 'd1b5306a09cd2a76f2b4f9981be64a28498f838f2b7966a0ad61fd293d381e66',
      'Only the reviewed incremental PIN sheet request migration is permitted');
  }
  if (validated.length >= 176) {
    assert.equal(validated[175].file, '20261209125804_inspection_reclean_original_fee_and_current_work.sql');
    assert.equal(validated[175].sha256, '3b132d890b6ea813b30dcc1c7fab993cc8925c42fc0163f2e7c295163c6a4e39',
      'Only the reviewed original cleaning fee recovery migration is permitted');
  }
  if (validated.length >= 174) {
    assert.equal(validated[173].file, '20261209114930_cancel_unentered_reservation_after_schedule.sql');
    assert.equal(validated[173].sha256, 'b8d59bdc8dc115ed5417c7d7fe5626468a8a12579426b24d116e73ce0cadc856',
      'Only the reviewed late reservation cancellation migration is permitted');
  }
  if (validated.length >= 173) {
    assert.equal(validated[172].file, '20261209082722_room_initial_readiness.sql');
    assert.equal(validated[172].sha256, '40ba12cda3174ec82f86957350c9ae51e503e23bd384adfb671b817d0b30b678',
      'Only the reviewed initial room readiness migration is permitted');
  }
  if (validated.length >= 172) {
    assert.equal(validated[171].file, '20261208002539_assignment_room_read_performance.sql');
    assert.equal(validated[171].sha256, '40ceae752080f107ca3f78ebee0d25e51304f7caa08d1e8c308bea62558cd955',
      'Only the reviewed assignment and room read optimization is permitted');
  }
  if (validated.length >= 171) {
    assert.equal(validated[170].file, '20261207003649_manual_maid_penalties.sql');
    assert.equal(validated[170].sha256, '5ee92bbf2845fa4dfe111a694a5dfbb5224a8ddb2bd9656174cd2c9928c50f9c',
      'Only the reviewed manual maid penalties migration is permitted');
  }
  if (validated.length >= 170) {
    assert.equal(validated[169].file, '20261206082829_cleaning_performer_corrections.sql');
    assert.equal(validated[169].sha256, 'f4e027434d81de51ea49cb671d9fd6023757ea0fd6d4f07fd6fb86f049a2110d',
      'Only the reviewed cleaning performer corrections migration is permitted');
  }
  if (validated.length >= 166) {
    assert.equal(validated[165].file, '20261206000229_maid_screen_read_summaries.sql');
    assert.equal(validated[165].sha256, 'd47c46f1039f681c8a8b275a82c6bf950d14126ba60370c4bcd4ff8496f0f307',
      'Only the reviewed maid screen read summaries migration is permitted');
  }
  if (validated.length >= 165) {
    assert.equal(validated[164].file, '20261205133023_complaint_inspected_sources.sql');
    assert.equal(validated[164].sha256, '1188ab413ab6f70a348cea2d1fd7f669fa0381146aa775cb4f215df10ca08232',
      'Only the reviewed inspected complaint sources migration is permitted');
  }
  if (validated.length >= 164) {
    assert.equal(validated[163].file, '20261205113638_dynamic_room_pin_sheet_resync.sql');
    assert.equal(validated[163].sha256, '89d5db8bff233bf28e3b0e018d325c329b90ddcd16afc61e6f3191dca1519348',
      'Only the reviewed dynamic PIN sheet resync migration is permitted');
  }
  if (validated.length >= 160) {
    assert.equal(validated[159].file, '20261205015112_inspection_reclean_without_published_template.sql');
    assert.equal(validated[159].sha256, '187238c434b394d3657b3149df41916528db097a78e7158b6dfa2fcabcf5f1d2',
      'Only the reviewed inspection reclean decision migration is permitted');
  }
  if (validated.length >= 159) {
    assert.equal(validated[158].file, '20261205011104_assignment_push_summary.sql');
    assert.equal(validated[158].sha256, 'f4cfa4e9c1fa1e4991189f2cc3fc3d515a2eac4252a09eb2baeca143f9297155',
      'Only the reviewed assignment push summary migration is permitted');
  }
  if (validated.length >= 158) {
    assert.equal(validated[157].file, '20261204132909_admin_reclean_cleaning_template_publication.sql');
    assert.equal(validated[157].sha256, '916345e6f41634732e628f3636ed0c65c82e017c2bf7d0a2362aac7246fabcf7');
  }
  if (validated.length >= 157) {
    assert.equal(validated[156].file, '20261204015300_current_device_test_push.sql');
    assert.equal(validated[156].sha256, '3e2cc8378b340cb87ed0bc3f46c96c04203a432e1f8818d4a3b0dcc4051ec230');
  }
  if (validated.length >= 155) {
    assert.equal(validated[154].file, '20261125134408_assignment_live_updates.sql');
    assert.equal(validated[154].sha256, '10312576e4440fa8224d10d13c77a72c0b03fe2b3175e51f076ff2e789878e66');
  }
  if (validated.length >= 154) {
    assert.equal(validated[153].file, '20261106212331_assignment_planned_work_date.sql');
    assert.equal(validated[153].sha256, '40b2b3d05c3fc3ea39897dffeb057128db1ab27a8da3a60e5fd44600a6904125');
  }
  if (validated.length >= 153) {
    assert.equal(validated[152].file, '20261106041703_assignment_force_recall.sql');
    assert.equal(validated[152].sha256, 'e71024e549202e591e2fc9441134fca8ea165e606a1c0d6d623c9f69c5a26a26');
  }
  if (validated.length >= 152) {
    assert.equal(validated[151].file, '20261106010813_all_notification_device_push.sql');
    assert.equal(validated[151].sha256, '83d7c946f14b58c30b788daa64d807b3a55a454ba66a3d51d1451b10b19307f7', 'Only reviewed all-push152 tail permitted');
  }
  if (validated.length >= 151) {
    assert.equal(validated[150].file, '20261106002729_availability_change_notifications.sql');
    assert.equal(validated[150].sha256, '949a3eda43e59c156b9430106ea0e5b9f1ab49176c480912403fb89db1ded8cb', 'Only reviewed availability-notifications151 tail permitted');
  }
  if (validated.length >= 181) {
    assert.equal(validated[180].file, '20261210001358_day_use_reservation_type.sql');
    assert.equal(validated[180].sha256, '67426e451cbff3c1783e0746c580040796cb446164568240047959bedaa723ed',
      'Only the reviewed 20261210 day_use_reservation_type migration is permitted');
  }
  if (validated.length >= 182) {
    assert.equal(validated[181].file, '20261210001407_day_use_reservation_contract.sql');
    assert.equal(validated[181].sha256, 'a8fc30b0885361b3bb86891646a63321cad058a9c6b3a6972c625baec3759a47',
      'Only the reviewed 20261210 day_use_reservation_contract migration is permitted');
  }
  if (validated.length >= 183) {
    assert.equal(validated[182].file, '20261210001521_room_field_readiness_confirmation.sql');
    assert.equal(validated[182].sha256, '60ed04204f3ef521924d1e71b18885a566588e6c2135f40a77db057f8e5b8173',
      'Only the reviewed 20261210 room_field_readiness_confirmation migration is permitted');
  }
  if (validated.length >= 184) {
    assert.equal(validated[183].file, '20261210001536_assignment_checkout_rounds.sql');
    assert.equal(validated[183].sha256, '8e9decf06c9cb6f9b9a05939b5195f89d77d132ea88e98de6c5721fef40dc295',
      'Only the reviewed 20261210 assignment_checkout_rounds migration is permitted');
  }
  if (validated.length >= 185) {
    assert.equal(validated[184].file, '20261210002147_reservation_arrival_evidence_guard.sql');
    assert.equal(validated[184].sha256, '8513779df660f3a43f3f68b85ec2286cf793933dbb77daf39e76518f7c83d17b',
      'Only the reviewed 20261210 reservation_arrival_evidence_guard migration is permitted');
  }
  if (validated.length >= 186) {
    assert.equal(validated[185].file, '20261210003100_operator_confirmed_assignment_schedule_evidence.sql');
    assert.equal(validated[185].sha256, '682acab8e30811259e6d0da49b57c40722c4b3ac31c7f0f48a3a29a75ae7d7aa',
      'Only the reviewed 20261210 operator_confirmed_assignment_schedule_evidence migration is permitted');
  }
  if (validated.length >= 187) {
    assert.equal(validated[186].file, '20261210021445_maid_parallel_room_execution.sql');
    assert.equal(validated[186].sha256, '9c26f17e038ad72e5356afeb7551dd7373a5eb5cc7d7849ad546162cc52123d4',
      'Only the reviewed 20261210 maid_parallel_room_execution migration is permitted');
  }
  if (validated.length >= 188) {
    assert.equal(validated[187].file, '20261220003146_room_fixed_memos_batch.sql');
    assert.equal(validated[187].sha256, 'bbf4159c9a96bfcd95ac6070d82609de2b9e79673279530d59c6c1d5fbf98ebc',
      'Only the reviewed room_fixed_memos_batch migration is permitted');
  }
  if (validated.length >= 189) {
    assert.equal(validated[188].file, '20261220024515_room_board_projection_reuse.sql');
    assert.equal(validated[188].sha256, 'ad4c24c1c154ca19ac6ca837fa06a26b48f216f1f21bfa3dce76d72ad3f9512f',
      'Only the reviewed room_board_projection_reuse migration is permitted');
  }
  if (validated.length >= 190) {
    assert.equal(validated[189].file, '20261220081639_cleaning_history_search.sql');
    assert.equal(validated[189].sha256, '01c235fc69e1590f60dc19a2e02344aa7bc8e8500ceb8ef2e56ab67c060dbba4',
      'Only the reviewed cleaning_history_search migration is permitted');
  }
  if (validated.length >= 191) {
    assert.equal(validated[190].file, '20261220084218_room_live_read_efficiency.sql');
    assert.equal(validated[190].sha256, 'ebe842fedb8bf31f9b987a11e3eb9b3d507f0f4e4d8482128bdb97996662ba1f',
      'Only the reviewed room_live_read_efficiency migration is permitted');
  }
  if (validated.length >= 192) {
    assert.equal(validated[191].file, '20261229134140_admin_no_show_cancellation.sql');
    assert.equal(validated[191].sha256, '195fc35f16e62e3fa6ba413067258a2372b334b74e730cbbb0b2425e9119131d',
      'Only the reviewed admin_no_show_cancellation migration is permitted');
  }
  if (validated.length >= 193) {
    assert.equal(validated[192].file, '20261229134305_assignment_request_during_cleaning.sql');
    assert.equal(validated[192].sha256, '1eac8199ddce589129481a1699f992fa72281afa596aed7465d97e5534d34e7b',
      'Only the reviewed assignment_request_during_cleaning migration is permitted');
  }
  if (validated.length >= 194) {
    assert.equal(validated[193].file, '20261229135100_restrict_maid_private_columns.sql');
    assert.equal(validated[193].sha256, 'b3926fcd6ad9a06326e3727e0e392be62ea9fd2783e34a0cf48a66396b6bdcbb',
      'Only the reviewed restrict_maid_private_columns migration is permitted');
  }
  if (validated.length >= 195) {
    assert.equal(validated[194].file, '20261229135726_preserve_unstarted_extension_assignment.sql');
    assert.equal(validated[194].sha256, '812e5cdc4a3c9a43c9e858ef1c27c6a9b61237a1b925aba6be44bc603e27624a',
      'Only the reviewed preserve_unstarted_extension_assignment migration is permitted');
  }
  if (validated.length >= 196) {
    assert.equal(validated[195].file, '20261229135759_allow_zero_feedback.sql');
    assert.equal(validated[195].sha256, '87925d9d57bbf55a5bc2ff4a2087fb9466ed1ec52ae2f9f7cee5acbee58b970f',
      'Only the reviewed allow_zero_feedback migration is permitted');
  }
  return { entries: validated, ledger: validated[110].canonical };
}
export function validatePostApprovalUpgradeLocal({ args, env, config, endpoint, status, container, cliVersion }) {
  assert.deepEqual(args, [], 'No URL, target, version or skip override is accepted');
  for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH',
    'SUPABASE_WORKDIR', 'SUPABASE_PROJECT_ID', 'SUPABASE_DB_PORT', 'SUPABASE_SERVICES_HOSTNAME', 'SUPABASE_CLI_BINARY_OVERRIDE'])
    assert(!env[name], `Environment override is forbidden: ${name}`);
  const local = validateLocalProjectConfig(config); assert.equal(local.dbPort, 54322);
  const localEndpoint = validateLocalDockerEndpoint(endpoint); validateLocalContainer(container, local.dbPort);
  const address = new URL(status.API_URL);
  assert.equal(address.protocol, 'http:'); assert(['127.0.0.1', 'localhost'].includes(address.hostname));
  assert.equal(address.port, '54321'); assert.equal(address.pathname, '/');
  assert(!address.username && !address.password && !address.search && !address.hash);
  assert.equal(cliVersion.trim(), SUPABASE_CLI_VERSION);
  return { ...local, endpoint: localEndpoint };
}
export function assertPostApprovalUpgradeHistory(actual, source, installed = source.entries.length) {
  assert([110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194, 195, 196].includes(installed) && installed <= source.entries.length);
  assert.deepEqual(actual, source.entries.slice(0, installed).map(({ version, name }) => ({ version, name })),
    'Exact version/name history is required, not count/head only');
}
export function assertPostApprovalUpgradeFresh(value) {
  assert.deepEqual(value, { rooms: 121, roomTypes: 4, publicWithoutRls: 0,
    rows: Object.fromEntries(freshRelations.map(relation => [relation, 0])) }, 'Fresh disposable local business/Auth baseline required');
}
export function postApprovalUpgradeFreshSql() {
  // 51 relations exceed PostgreSQL's 100-argument limit if expanded into
  // jsonb_build_object directly. VALUES + aggregation has no variadic limit.
  return `select jsonb_build_object('rooms',(select count(*) from public.rooms),
    'roomTypes',(select count(*) from public.room_types),'publicWithoutRls',(select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' and not c.relrowsecurity),'rows',
    (select jsonb_object_agg(relation,row_count) from (values ${freshRelations.map(table => `(${literal(table)},(select count(*) from ${table}))`).join(',')}) counts(relation,row_count)));`;
}
export function parsePostApprovalUpgradePlan(source) {
  const tables = [...source.matchAll(/^create table (private\.[a-z_]+)\s*\(/gm)].map(match => match[1]);
  same(tables, POST_APPROVAL_UPGRADE_TABLES, 'Exactly the approved 23 new private tables');
  const patchCalls = [...source.matchAll(/select private\.post_approval_issue_patch\('([^']+)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'\);/g)]
    .map(match => ({ signature: match[1].replaceAll('timestamptz', 'timestamp with time zone'),
      needle: match[2].replaceAll("''", "'"), replacement: match[3].replaceAll("''", "'") }));
  assert.deepEqual(patchCalls, POST_APPROVAL_UPGRADE_PATCHES.slice(0, 6));
  assert(source.includes("extension:=needle||' if p_event_family=''post_approval_room_issue.reported_admin'' then return private.post_approval_issue_notification_valid(p_actor,p_recipient,p_source_id,p_room,p_cleaning_target,p_deep_link_entity); end if;'||E'\\n';"));
  assert(source.includes("needle text:=E'\\nbegin\\n'"));
  const functions = [...source.matchAll(/create function ((?:public|private)\.[a-z_]+)\(([\s\S]*?)\)\s*returns\s+([\s\S]*?)\bas \$\$([\s\S]*?)\$\$;/g)]
    .filter(match => match[1] !== 'private.post_approval_issue_patch').map(match => {
      const args = match[2].trim() ? match[2].split(',').map(arg => arg.trim().split(/\s+/)) : [];
      const header = match[3];
      return { signature: identity(match[1], args.map(parts => parts[1])), name: match[1], source: match[4],
        language: /\blanguage (sql|plpgsql)\b/.exec(header)?.[1], returns: header.split(/\s+language\s+/)[0].trim().replace(/^setof /, ''),
        returnsSet: /^setof /.test(header),
        volatility: /\bimmutable\b/.test(header) ? 'i' : /\bstable\b/.test(header) ? 's' : 'v',
        securityDefiner: /\bsecurity definer\b/.test(header), args: args.map(parts => parts[0]),
        defaults: args.filter(parts => parts[2] === 'default').map(parts => parts.slice(3).join(' ')).join(', ').toUpperCase(),
        defaultCount: args.filter(parts => parts[2] === 'default').length,
      };
    });
  assert.equal(functions.length, 64); assert.equal(new Set(functions.map(fn => fn.signature)).size, 64);
  for (const fn of functions) assert(['sql', 'plpgsql'].includes(fn.language));
  return { tables, functions };
}
function exactPatchedSource(previous, patch) {
  assert.equal(count(previous, patch.needle), 1, 'An approved source anchor must appear exactly once');
  return previous.replace(patch.needle, patch.replacement);
}
function aclEqual(actual, expected) {
  assert(Array.isArray(actual), 'NULL or missing function ACL is not owner-only');
  const tuple = permission => JSON.stringify([permission.grantor, permission.grantee, permission.privilege, permission.grantable]);
  same(actual.map(tuple), expected.map(tuple), 'Exact grantor/grantee/EXECUTE/no-grant-option ACL');
}
export function assertPostApprovalUpgradeCallers(functions, installed) {
  assert([110, 111].includes(installed));
  const expected = [[...snapshotNames], [...freshNames], ['private.assert_attempt_actor_session', 'private.assert_attempt_actor_session_fresh']];
  if (installed === 111) { expected[0].push('public.get_post_approval_room_issue_source'); expected[1].push('private.assert_post_approval_room_issue_actor_fresh'); }
  for (const [index, needle] of callerNeedles.entries()) {
    const callers = Object.values(functions).filter(fn => fn.source.includes(needle));
    same(callers.map(fn => fn.name), expected[index], 'Exact global public/private helper inventory; no overload/name/count exception');
    if (index < 2) for (const fn of callers) assert.equal(fn.volatility, index === 0 ? 's' : 'v');
  }
  if (installed === 111) for (const [signature, own, acl] of [
    ['public.get_post_approval_room_issue_source(uuid,uuid,uuid)', 0, [ownerAcl, serviceAcl]],
    ['private.assert_post_approval_room_issue_actor_fresh(uuid,uuid)', 1, [ownerAcl]],
  ]) {
    const fn = functions[signature]; assert(fn);
    for (const [index, needle] of callerNeedles.entries()) assert.equal(count(fn.source, needle), index === own ? 1 : 0);
    aclEqual(fn.acl, acl);
  }
}
export function assertPostApprovalUpgradeCatalog(before, after, plan) {
  const newSet = new Set(plan.tables);
  same(Object.keys(after.tables).filter(key => !Object.hasOwn(before.tables, key)), plan.tables);
  for (const group of ['tables', 'policies', 'indexes', 'constraints', 'triggers']) {
    for (const [key, value] of Object.entries(before[group])) assert.deepEqual(after[group][key], value, `Existing ${group} contract must remain exact`);
    if (group === 'tables' || group === 'triggers') continue;
    for (const [key, value] of Object.entries(after[group]).filter(([key]) => !Object.hasOwn(before[group], key))) {
      assert(newSet.has(value.table), `Unexpected ${group} addition outside new private tables: ${key}`);
      if (group === 'policies') assert.fail('New private tables must not gain a runtime policy');
    }
  }
  for (const table of plan.tables) {
    const contract = after.tables[table]; assert(contract);
    assert.equal(contract.owner, 'postgres'); assert.equal(contract.rls, true); assert.equal(contract.forceRls, true);
    assert.deepEqual(contract.runtimePrivileges, { anon: false, authenticated: false, service_role: false });
    assert.deepEqual(contract.runtimeColumnPrivileges, { anon: false, authenticated: false, service_role: false });
    assert(Array.isArray(contract.permissions) && contract.permissions.length > 0);
    for (const permission of contract.permissions) {
      assert.equal(permission.grantor, 'postgres'); assert.equal(permission.grantee, 'postgres'); assert.equal(permission.grantable, false);
    }
    assert(Array.isArray(contract.columns) && contract.columns.length > 0);
    for (const column of contract.columns) {
      assert(column.attribute && (column.attribute.attacl === null || Array.isArray(column.attribute.attacl)));
      assert(Array.isArray(column.permissions));
      if (column.attribute.attacl === null) assert.equal(column.permissions.length, 0);
      else assert(column.attribute.attacl.length > 0 && column.permissions.length > 0);
      for (const permission of column.permissions) {
        assert.equal(permission.grantor, 'postgres'); assert.equal(permission.grantee, 'postgres'); assert.equal(permission.grantable, false);
        assert(['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'].includes(permission.privilege));
      }
    }
  }
  const foreignKeys = Object.values(after.constraints).filter(value => !Object.values(before.constraints).some(old => old.oid === value.oid)
    && value.kind === 'f' && Object.hasOwn(before.tables, value.references));
  same(foreignKeys.map(fk => JSON.stringify([fk.table, fk.columns, fk.references, fk.referenceColumns])), foreignKeysToOldTables.map(fk => JSON.stringify(fk)));
  for (const fk of foreignKeys) {
    assert.equal(fk.onDelete, 'r'); assert.equal(fk.onUpdate, 'a'); assert.equal(fk.match, 's');
    assert.equal(fk.deferrable, false); assert.equal(fk.deferred, false); assert.equal(fk.validated, true);
  }
  const additions = Object.entries(after.triggers).filter(([key, value]) => !Object.hasOwn(before.triggers, key) && Object.hasOwn(before.tables, value.table));
  const ordinary = additions.filter(([, trigger]) => !trigger.internal), internal = additions.filter(([, trigger]) => trigger.internal);
  same(ordinary.map(([key]) => key), Object.keys(oldTableTriggers));
  for (const [key, trigger] of ordinary) {
    const expected = oldTableTriggers[key];
    for (const field of ['table', 'name', 'type', 'function', 'when']) assert.deepEqual(trigger[field], expected[field]);
    assert.equal(trigger.enabled, 'O'); assert.equal(trigger.constraintOid, 0); assert.equal(trigger.args, '');
  }
  assert.equal(internal.length, foreignKeys.length * 2, 'Only exact FK-generated action triggers may be added to old tables');
  for (const fk of foreignKeys) {
    const triggers = internal.filter(([, trigger]) => trigger.constraintOid === fk.oid);
    same(triggers.map(([, trigger]) => trigger.function), ['pg_catalog.RI_FKey_noaction_upd', 'pg_catalog.RI_FKey_restrict_del']);
    for (const [, trigger] of triggers) {
      assert.equal(trigger.table, fk.references); assert(/^RI_ConstraintTrigger_a_\d+$/.test(trigger.name));
      assert.equal(trigger.enabled, 'O'); assert.equal(trigger.when, null); assert.equal(trigger.args, '');
      assert.equal(trigger.type, trigger.function.endsWith('_upd') ? 17 : 9);
    }
  }
  const changed = [];
  for (const [signature, prior] of Object.entries(before.functions)) {
    const current = after.functions[signature]; assert(current, 'No existing function may be removed or renamed');
    const patch = POST_APPROVAL_UPGRADE_PATCHES.find(value => value.signature === signature);
    if (!patch) { assert.deepEqual(current, prior, 'All non-allowlisted functions stay byte-exact'); continue; }
    const { source: oldSource, definition: oldDefinition, ...oldContract } = prior;
    const { source: newSource, definition: newDefinition, ...newContract } = current;
    assert.deepEqual(newContract, oldContract, 'Patched function OID/ACL/owner/language/defaults/types/config/volatility contract is unchanged');
    assert.equal(newSource, exactPatchedSource(oldSource, patch), 'Only the one exact approved source replacement is allowed');
    assert.notEqual(newDefinition, oldDefinition); changed.push(signature);
  }
  same(changed, POST_APPROVAL_UPGRADE_PATCHES.map(patch => patch.signature));
  const added = Object.keys(after.functions).filter(key => !Object.hasOwn(before.functions, key));
  same(added, plan.functions.map(fn => fn.signature));
  for (const expected of plan.functions) {
    const fn = after.functions[expected.signature];
    for (const key of ['name', 'source', 'language', 'returns', 'volatility', 'securityDefiner', 'args', 'defaultCount']) assert.deepEqual(fn[key], expected[key]);
    assert.equal(fn.owner, 'postgres'); assert.equal(fn.kind, 'f'); assert.deepEqual(fn.config, ['search_path=""']);
    assert.equal(fn.defaults.replaceAll('NULL::UUID', 'NULL'), expected.defaults);
    assert.equal(fn.strict, false); assert.equal(fn.leakproof, false); assert.equal(fn.parallel, 'u'); assert.equal(fn.returnsSet, expected.returnsSet);
    aclEqual(fn.acl, expected.name.startsWith('public.') ? [ownerAcl, serviceAcl] : [ownerAcl]);
  }
  assertPostApprovalUpgradeCallers(before.functions, 110); assertPostApprovalUpgradeCallers(after.functions, 111);
}

const catalogSql = `select jsonb_build_object(
 'tables',(select coalesce(jsonb_object_agg(n.nspname||'.'||c.relname,jsonb_build_object(
  'oid',c.oid,'rowType',c.reltype,'owner',pg_get_userbyid(c.relowner),'acl',to_jsonb(c.relacl),'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,
  'kind',c.relkind,'persistence',c.relpersistence,'replicaIdentity',c.relreplident,
  'permissions',(select jsonb_agg(jsonb_build_object('grantor',pg_get_userbyid(a.grantor),'grantee',case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
   'privilege',a.privilege_type,'grantable',a.is_grantable) order by a.grantor,a.grantee,a.privilege_type,a.is_grantable)
   from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a),
  'runtimePrivileges',jsonb_build_object('anon',has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
   'authenticated',has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
   'service_role',has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
  'runtimeColumnPrivileges',jsonb_build_object('anon',has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'),
   'authenticated',has_any_column_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'),
   'service_role',has_any_column_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')),
  'columns',(select jsonb_agg(jsonb_build_object('attribute',to_jsonb(a),'default',pg_get_expr(d.adbin,d.adrelid),
   'permissions',(select coalesce(jsonb_agg(jsonb_build_object('grantor',pg_get_userbyid(p.grantor),
    'grantee',case when p.grantee=0 then 'PUBLIC' else pg_get_userbyid(p.grantee) end,
    'privilege',p.privilege_type,'grantable',p.is_grantable) order by p.grantor,p.grantee,p.privilege_type,p.is_grantable),'[]'::jsonb)
    from aclexplode(a.attacl) p)) order by a.attnum)
   from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped))), '{}')
  from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','private','auth') and c.relkind in('r','p')),
 'policies',(select coalesce(jsonb_object_agg(n.nspname||'.'||c.relname||'.'||p.polname,jsonb_build_object('table',n.nspname||'.'||c.relname,
  'catalog',to_jsonb(p),'using',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid))), '{}')
  from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','private','auth')),
 'indexes',(select coalesce(jsonb_object_agg(n.nspname||'.'||c.relname,jsonb_build_object('table',tn.nspname||'.'||t.relname,
  'catalog',to_jsonb(i),'definition',pg_get_indexdef(c.oid),'owner',pg_get_userbyid(c.relowner))), '{}')
  from pg_index i join pg_class c on c.oid=i.indexrelid join pg_namespace n on n.oid=c.relnamespace join pg_class t on t.oid=i.indrelid
  join pg_namespace tn on tn.oid=t.relnamespace where n.nspname in('public','private','auth')),
 'constraints',(select coalesce(jsonb_object_agg(n.nspname||'.'||c.relname||'.'||x.conname,jsonb_build_object('table',n.nspname||'.'||c.relname,
  'oid',x.oid::bigint,'kind',x.contype,'catalog',to_jsonb(x),'definition',pg_get_constraintdef(x.oid,true),'references',rn.nspname||'.'||rc.relname,
  'columns',(select jsonb_agg(a.attname order by keys.ordinality) from unnest(x.conkey) with ordinality keys(num,ordinality)
   join pg_attribute a on a.attrelid=x.conrelid and a.attnum=keys.num),
  'referenceColumns',(select jsonb_agg(a.attname order by keys.ordinality) from unnest(x.confkey) with ordinality keys(num,ordinality)
   join pg_attribute a on a.attrelid=x.confrelid and a.attnum=keys.num),
  'onDelete',x.confdeltype,'onUpdate',x.confupdtype,'match',x.confmatchtype,'deferrable',x.condeferrable,'deferred',x.condeferred,'validated',x.convalidated)), '{}')
  from pg_constraint x join pg_class c on c.oid=x.conrelid join pg_namespace n on n.oid=c.relnamespace
  left join pg_class rc on rc.oid=x.confrelid left join pg_namespace rn on rn.oid=rc.relnamespace where n.nspname in('public','private','auth')),
 'triggers',(select coalesce(jsonb_object_agg(n.nspname||'.'||c.relname||'.'||t.tgname,jsonb_build_object('table',n.nspname||'.'||c.relname,
  'name',t.tgname,'oid',t.oid,'catalog',to_jsonb(t),'definition',pg_get_triggerdef(t.oid,true),'internal',t.tgisinternal,'type',t.tgtype,
  'enabled',t.tgenabled,'constraintOid',t.tgconstraint::bigint,'function',fnn.nspname||'.'||fn.proname,'args',encode(t.tgargs,'hex'),
  'when',case when t.tgqual is null then null else substring(pg_get_triggerdef(t.oid,true) from ' WHEN \\((.*)\\) EXECUTE FUNCTION ') end)), '{}')
  from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
  join pg_proc fn on fn.oid=t.tgfoid join pg_namespace fnn on fnn.oid=fn.pronamespace where n.nspname in('public','private','auth')),
 'functions',(select coalesce(jsonb_object_agg(n.nspname||'.'||p.proname||'('||replace(oidvectortypes(p.proargtypes),', ',',')||')',jsonb_build_object(
  'name',n.nspname||'.'||p.proname,'oid',p.oid,'definition',pg_get_functiondef(p.oid),'source',p.prosrc,'kind',p.prokind,'owner',pg_get_userbyid(p.proowner),
  'acl',(select jsonb_agg(jsonb_build_object('grantor',pg_get_userbyid(a.grantor),'grantee',case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
   'privilege',a.privilege_type,'grantable',a.is_grantable) order by a.grantor,a.grantee,a.privilege_type,a.is_grantable)
   from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a),
  'rawAcl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'volatility',p.provolatile,'securityDefiner',p.prosecdef,'returns',p.prorettype::regtype::text,
  'language',l.lanname,'strict',p.proisstrict,'leakproof',p.proleakproof,'parallel',p.proparallel,'returnsSet',p.proretset,
  'args',coalesce(p.proargnames,array[]::text[]),'argumentTypes',p.proargtypes::text,'argumentModes',p.proargmodes,'allArgumentTypes',p.proallargtypes,
  'defaultCount',p.pronargdefaults,'defaults',upper(coalesce(pg_get_expr(p.proargdefaults,0),'')),'cost',p.procost,'rows',p.prorows,'variadic',p.provariadic)), '{}')
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname in('public','private','auth') and p.prokind='f'));`;

function readSource() {
  const manifestRaw = readFileSync(manifestPath), manifest = JSON.parse(manifestRaw.toString('utf8'));
  const entries = readdirSync(migrationDirectory).filter(file => file.endsWith('.sql')).map(file => {
    const path = join(migrationDirectory, file), info = lstatSync(path);
    assert(info.isFile() && !info.isSymbolicLink(), 'Only regular non-symlink migration source files');
    return { file, raw: readFileSync(path), isFile: info.isFile(), isSymbolicLink: info.isSymbolicLink() };
  });
  return { ...validatePostApprovalUpgradeSource(manifest, entries), manifestRawSha256: sha(manifestRaw) };
}
export function postApprovalUpgradeLegacyFixture(source) {
  const anchor = 'from (select id from public.rooms order by room_number limit 1) r cross join session_fixture_clock c;';
  assert.equal(count(source, anchor), 1, 'Exact legacy fixture room selector required');
  // The supplemental history uses rooms1/2. Keep the real legacy workflow in
  // a different room so its start guard sees a valid independent workflow.
  return source.replace(anchor, anchor.replace('order by room_number limit', 'order by room_number desc limit'));
}
function fixtureParts() {
  const source = readFileSync(join(root, 'supabase', 'tests', 'post_approval_room_issue_ledger.sql'), 'utf8').replaceAll('\r\n', '\n');
  const begin = '-- BEGIN POST APPROVAL ROOM ISSUE SHARED FIXTURE', end = '-- END POST APPROVAL ROOM ISSUE SHARED FIXTURE';
  assert.equal(count(source, begin), 1); assert.equal(count(source, end), 1);
  const shared = source.split(begin)[1].split(end)[0];
  const cut = shared.indexOf('create function pg_temp.old_digest()'); assert(cut > 0);
  const legacy = shared.slice(0, cut); assert(legacy.trimEnd().endsWith('set local session_replication_role=origin;'));
  const idEnd = legacy.indexOf('insert into auth.users'); assert(idEnd > 0);
  const idFunction = legacy.slice(0, idEnd);
  const start = source.indexOf('create function pg_temp.typed_upload('), finish = source.indexOf('end $$;', start);
  assert(start >= 0 && finish > start);
  const uploadHelper = source.slice(start, finish + 7);
  const old = postApprovalUpgradeLegacyFixture(readFileSync(join(root, 'supabase', 'tests', 'auth_session_hard_expiry_fixture.psql'), 'utf8').replaceAll('\r\n', '\n'));
  for (const fragment of [legacy, idFunction, uploadHelper, old]) assert(!/\\ir|\b(?:no_plan|plan|finish)\s*\(/i.test(fragment));
  return { legacy, idFunction, uploadHelper, old };
}
function assertGeneratedWorkspace(workspace) {
  const taskTmp = realpathSync(join(root, '.tmp')), target = realpathSync(workspace);
  assert.equal(relative(realpathSync(root), taskTmp), '.tmp');
  assert.equal(relative(taskTmp, target), basename(workspace));
  assert(basename(workspace).startsWith(temporaryPrefix)); assert(!lstatSync(workspace).isSymbolicLink());
  return target;
}
export function preparePostApprovalUpgradeWorkspace(source) {
  const taskTmp = join(root, '.tmp'); mkdirSync(taskTmp, { recursive: true });
  assert.equal(relative(realpathSync(root), realpathSync(taskTmp)), '.tmp');
  const workspace = mkdtempSync(join(taskTmp, temporaryPrefix));
  try {
    assertGeneratedWorkspace(workspace);
    const target = join(workspace, 'supabase', 'migrations'); mkdirSync(target, { recursive: true });
    copyFileSync(join(root, 'supabase', 'config.toml'), join(workspace, 'supabase', 'config.toml'), constants.COPYFILE_EXCL);
    for (const entry of source.entries) {
      const destination = join(target, entry.file);
      assert(migrationPattern.test(entry.file)); assert.equal(relative(target, destination), entry.file);
      assert.equal(sha(entry.canonical), entry.sha256);
      writeFileSync(destination, entry.canonical, { encoding: 'utf8', flag: 'wx' });
      assert.equal(sha(readFileSync(destination)), entry.sha256);
    }
    return workspace;
  } catch (error) {
    try { rmSync(assertGeneratedWorkspace(workspace), { recursive: true, force: false }); }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'POST_APPROVAL_UPGRADE_PREPARE_AND_CLEANUP_FAILED'); }
    throw error;
  }
}
export function postApprovalUpgradeSqlState(error) {
  if (!error || typeof error !== 'object') return null;
  const value = Object.getOwnPropertyDescriptor(error, 'stderr')?.value;
  const stderr = typeof value === 'string' ? value : Buffer.isBuffer(value) ? value.toString('utf8') : '';
  const states = [...stderr.matchAll(/^ERROR:\s+([0-9A-Z]{5})\s*$/gm)].map(match => match[1]);
  return states.length === 1 ? states[0] : null;
}
export function runPostApprovalRoomIssueUpgrade() {
  let phase = 'source-preflight', resetStarted = false, workspace, source;
  const failures = [];
  const workspaces = [];
  const options = { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000, maxBuffer: 64 * 1024 * 1024, windowsHide: true, shell: false };
  const run = (binary, args, settings = {}) => execFileSync(binary, args, { ...options, ...settings });
  let localEnv;
  const sql = input => {
    try { return run('docker', ['--context', 'default', 'exec', '-i', LOCAL_DB_CONTAINER, 'psql', '-X', '-qAt',
      '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate', '-U', 'postgres', '-d', 'postgres'], { input: `set statement_timeout='45s';set search_path='';${input}`, env: localEnv }).trim(); }
    catch (error) { throw Object.assign(new Error('POST_APPROVAL_UPGRADE_LOCAL_SQL_FAILED'), { sqlState: postApprovalUpgradeSqlState(error) }); }
  };
  const history = () => JSON.parse(sql("select coalesce(jsonb_agg(jsonb_build_object('version',version,'name',name) order by version),'[]'::jsonb) from supabase_migrations.schema_migrations;"));
  const fresh = () => assertPostApprovalUpgradeFresh(JSON.parse(sql(postApprovalUpgradeFreshSql())));
  const reset = version => run(process.execPath, [cli, '--workdir', assertGeneratedWorkspace(workspace), 'db', 'reset', '--local', '--no-seed',
    ...(version ? ['--version', version] : [])], { cwd: workspace, env: localEnv, timeout: 180000 });
  const rowsDigest = (tables, excludeNotification = false) => sql(`select md5(coalesce(string_agg(tag||':'||data,'|' order by tag,data),'')) from (
    ${tables.map(table => { assert(/^(public|private|auth)\.[a-z_][a-z_0-9]*$/.test(table));
      return `select ${literal(table)} tag,to_jsonb(t)::text data from ${table} t${excludeNotification && table === 'private.notification_event_catalog'
        ? " where event_family<>'post_approval_room_issue.reported_admin'" : ''}`; }).join(' union all ')}) old_whole_rows;`);
  const denied = (command, message) => sql(`do $deny$ begin begin ${command.replace(/^select /, 'perform ')}
    raise exception 'EXPECTED_POST_APPROVAL_UPGRADE_DENIAL'; exception when sqlstate '42501' then
      if sqlerrm<>${literal(message)} then raise exception 'UNEXPECTED_POST_APPROVAL_UPGRADE_DENIAL'; end if; end; end $deny$;`);
  const oldId = n => `f3520000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const id = n => `b3360000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const legacyCommand = (session = 201) => `select public.manage_cleaning_attempt_lifecycle('${oldId(1)}','${oldId(session)}',
    '${oldId(801)}',2,'${oldId(701)}',2,1,'allow_finish','{}','DEACTIVATION_FINISH_CURRENT','post-approval-upgrade-old-receipt',repeat('b',64));`;
  try {
    source = readSource(); const plan = parsePostApprovalUpgradePlan(source.ledger), fixtures = fixtureParts();
    phase = 'local-identity';
    assert.deepEqual(process.argv.slice(2), []);
    for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH',
      'SUPABASE_WORKDIR', 'SUPABASE_PROJECT_ID', 'SUPABASE_DB_PORT', 'SUPABASE_SERVICES_HOSTNAME', 'SUPABASE_CLI_BINARY_OVERRIDE']) assert(!process.env[name]);
    const endpoint = run('docker', ['--context', 'default', 'context', 'inspect', 'default', '--format', '{{json .Endpoints.docker.Host}}']);
    validateLocalDockerEndpoint(endpoint);
    const container = run('docker', ['--context', 'default', 'inspect', '--format', '{"name":{{json .Name}},"running":{{json .State.Running}},"project":{{json (index .Config.Labels "com.supabase.cli.project")}},"ports":{{json .NetworkSettings.Ports}}}', LOCAL_DB_CONTAINER]);
    const status = JSON.parse(run(process.execPath, [cli, '--workdir', root, 'status', '--output', 'json'],
      { env: { ...process.env, DOCKER_HOST: validateLocalDockerEndpoint(endpoint), DOCKER_CONTEXT: 'default' } }));
    const local = validatePostApprovalUpgradeLocal({ args: process.argv.slice(2), env: process.env,
      config: readFileSync(join(root, 'supabase', 'config.toml'), 'utf8'), endpoint, status, container,
      cliVersion: run(process.execPath, [cli, '--version']) });
    localEnv = { ...process.env, DOCKER_HOST: local.endpoint, DOCKER_CONTEXT: 'default', SUPABASE_PROJECT_ID: LOCAL_PROJECT_ID,
      SUPABASE_DB_PORT: String(local.dbPort), SUPABASE_SERVICES_HOSTNAME: '127.0.0.1' };
    phase = 'initial-exact-tip-fresh'; assertPostApprovalUpgradeHistory(history(), source); fresh();
    // Keep the historical110->111 experiment exact. Never let a later index
    // migration run before the original whole-row/catalog preservation checks.
    workspace = preparePostApprovalUpgradeWorkspace({ ...source, entries: source.entries.slice(0,111) });
    workspaces.push(workspace); resetStarted = true;
    phase = 'baseline110'; reset(baselineVersion); assertPostApprovalUpgradeHistory(history(), source, 110);
    phase = 'legacy-fixture-seed';
    // Only historical fixture seeding disables triggers. Migration, replay and
    // every new command run with origin triggers; no old workflow PASS claim.
    sql(`begin;${fixtures.legacy}${fixtures.old}
      set local session_replication_role=replica;
      insert into public.earnings(id,earning_entitlement_id,submission_id,maid_profile_id,earned_on,base_amount,bomb_room_bonus)
        values('${id(5602)}','${id(4002)}','${id(4002)}','${id(2)}',(clock_timestamp() at time zone 'Asia/Seoul')::date-9,10000,0);
      set local session_replication_role=origin;commit;`);
    phase = 'legacy-real-receipt';
    const receipt = JSON.parse(sql(legacyCommand()));
    phase = 'legacy-catalog-and-digest';
    const before = JSON.parse(sql(catalogSql)); assertPostApprovalUpgradeCallers(before.functions, 110);
    const tables = Object.keys(before.tables).sort();
    const oldDigest = rowsDigest(tables), protectedDigest = rowsDigest(oldProtectedTables);
    const oldDto = sql(`select private.submission_projection('${id(4002)}');`);
    phase = 'upgrade110-to111'; run(process.execPath, [cli, '--workdir', workspace, 'migration', 'up', '--local'], { cwd: workspace, env: localEnv, timeout: 180000 });
    assertPostApprovalUpgradeHistory(history(), source, 111);
    const after = JSON.parse(sql(catalogSql)); assertPostApprovalUpgradeCatalog(before, after, plan);
    assert.equal(rowsDigest(tables, true), oldDigest, 'Every old whole row is preserved except the exact one new notification catalog row');
    assert.deepEqual(JSON.parse(sql("select to_jsonb(c) from private.notification_event_catalog c where event_family='post_approval_room_issue.reported_admin';")), POST_APPROVAL_UPGRADE_NOTIFICATION);
    for (const table of plan.tables) assert.equal(sql(`select count(*) from ${table};`), '0', 'New private tables are empty; no historical backfill');
    phase = 'old-receipt-replay-and-expired-session-denial';
    assert.deepEqual(JSON.parse(sql(legacyCommand())), receipt);
    denied(legacyCommand(401), 'SESSION_REVOKED');
    assert.equal(rowsDigest(tables, true), oldDigest, 'Legacy replay and denial cannot renew or rewrite old rows/receipts');
    phase = 'new-minimal-report-flow';
    const draft = `select public.save_post_approval_room_issue_draft('${id(2)}','${id(202)}','${id(4002)}','${id(6601)}',0,'synthetic memo',repeat('6',64),repeat('7',64));`;
    const finalized = `select public.finalize_post_approval_room_issue_report('${id(2)}','${id(202)}','${id(4002)}','${id(6601)}',1,1,
      'synthetic memo',jsonb_build_array(jsonb_build_object('evidenceId','${id(6701)}','revision',1,'displayOrder',0)),repeat('8',64),repeat('9',64));`;
    const result = JSON.parse(sql(`begin;${fixtures.idFunction}${fixtures.uploadHelper}
      create temp table upgrade_results(label text primary key,value jsonb);
      select public.refresh_photo_storage_quota(clock_timestamp(),1000);
      insert into upgrade_results values('draft',(${draft.replace(/^select /, '').replace(/;$/, '')}));
      insert into upgrade_results values('upload',pg_temp.typed_upload(6601,6701));
      insert into upgrade_results values('report',(${finalized.replace(/^select /, '').replace(/;$/, '')}));
      select jsonb_object_agg(label,value) from upgrade_results;commit;`).split('\n').at(-1));
    assert.equal(result.draft.draft.draftRevision, 1); assert.equal(result.upload.status, 'accepted');
    const report = JSON.parse(sql(finalized)); assert.deepEqual(report, result.report);
    denied(`select public.get_post_approval_room_issue_source('${id(3)}','${id(203)}','${id(4002)}');`, 'POST_APPROVAL_ROOM_ISSUE_ACCESS_REQUIRED');
    denied(draft.replace(id(202), id(205)), 'SESSION_REVOKED');
    assert.equal(sql(`select count(*) from private.post_approval_room_issue_reports where source_submission_id='${id(4002)}' and client_report_id='${id(6601)}' and evidence_count=1;`), '1');
    assert.equal(sql(`select count(*) from private.post_approval_issue_report_seals s join private.post_approval_room_issue_reports r on r.id=s.report_id where r.client_report_id='${id(6601)}';`), '1');
    assert.equal(rowsDigest(oldProtectedTables), protectedDigest, 'New report cannot rewrite old submission/photos/inspection/earnings/room business state');
    assert.equal(sql(`select private.submission_projection('${id(4002)}');`), oldDto);
  } catch (error) {
    const sqlState = error?.sqlState;
    const sourceLine = error instanceof Error ? error.stack?.match(/test-post-approval-room-issue-upgrade\.mjs:(\d+):\d+/)?.[1] : null;
    failures.push({ phase, kind: error instanceof assert.AssertionError ? 'ASSERTION_FAILED' : 'VALIDATION_FAILED',
      sqlState: typeof sqlState === 'string' && /^[0-9A-Z]{5}$/.test(sqlState) ? sqlState : null,
      sourceLine: sourceLine ? Number(sourceLine) : null });
  }
  finally {
    if (resetStarted) {
      try {
        phase = 'final-fresh-tip-cleanup';
        if (source.entries.length > 111) {
          workspace = preparePostApprovalUpgradeWorkspace(source); workspaces.push(workspace);
        }
        reset(); assertPostApprovalUpgradeHistory(history(), source); fresh();
      }
      catch { failures.push({ phase, kind: 'FRESH_CLEANUP_FAILED' }); }
    }
    if (source) {
      try {
        assert.equal(sha(readFileSync(manifestPath)), source.manifestRawSha256);
        same(readdirSync(migrationDirectory).filter(file => file.endsWith('.sql')), source.entries.map(entry => entry.file));
        for (const entry of source.entries) {
          const path = join(migrationDirectory, entry.file), info = lstatSync(path);
          assert(info.isFile() && !info.isSymbolicLink()); assert.equal(sha(readFileSync(path)), entry.rawSha256);
        }
      }
      catch { failures.push({ phase: 'source-raw-preservation', kind: 'SOURCE_CHANGED' }); }
    }
    for (const generated of workspaces) {
      try { rmSync(assertGeneratedWorkspace(generated), { recursive: true, force: false }); }
      catch { failures.push({ phase: 'temporary-workspace-cleanup', kind: 'GENERATED_CLEANUP_FAILED' }); }
    }
  }
  if (failures.length) { console.error(`Post-approval room issue upgrade FAIL: ${JSON.stringify({ failures })}`); return false; }
  console.log(`Post-approval room issue upgrade110->111 PASS: exact frozen110 prefix +111; old whole rows, OID/ACL/RLS/catalog preserved; seven exact source patches/two old-table triggers plus exact FK action triggers; 23 empty new private tables; real old receipt replay/denial; actual new typed report; final fresh${source.entries.length} cleanup; raw originals unchanged.`);
  return true;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!runPostApprovalRoomIssueUpgrade()) process.exitCode = 1;
}
