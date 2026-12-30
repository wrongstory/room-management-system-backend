import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { fingerprint } from '../scripts/db-validation-gate.mjs';

// Pure source/catalog mocks only; never execute the exported DB runner here.
const { execFileSync } = vi.hoisted(() => ({ execFileSync: vi.fn(() => { throw new Error('PROCESS_ACCESS_FORBIDDEN_IN_SOURCE_TEST'); }) }));
vi.mock('node:child_process', () => ({ execFileSync }));
const { filesystem } = vi.hoisted(() => ({ filesystem: Object.fromEntries([
  'mkdirSync', 'mkdtempSync', 'copyFileSync', 'writeFileSync', 'readFileSync', 'rmSync', 'realpathSync', 'lstatSync',
].map(name => [name, vi.fn<(...args: unknown[]) => unknown>(() => { throw new Error('FILESYSTEM_ACCESS_FORBIDDEN_IN_SOURCE_TEST'); })])) }));
vi.mock('node:fs', async importOriginal => ({ ...await importOriginal<typeof import('node:fs')>(), ...filesystem }));
import { POST_APPROVAL_UPGRADE_FILE_PREFIX_SHA256, POST_APPROVAL_UPGRADE_FRESH_TABLES, POST_APPROVAL_UPGRADE_PATCHES, POST_APPROVAL_UPGRADE_PREFIX_SHA256,
  POST_APPROVAL_UPGRADE_TABLES, assertPostApprovalUpgradeCallers, assertPostApprovalUpgradeCatalog,
  assertPostApprovalUpgradeFresh, assertPostApprovalUpgradeHistory, parsePostApprovalUpgradePlan, postApprovalUpgradeFreshSql, preparePostApprovalUpgradeWorkspace,
  validatePostApprovalUpgradeLocal, validatePostApprovalUpgradeSource, postApprovalUpgradeSqlState, postApprovalUpgradeLegacyFixture,
  type UpgradeFunctionSpec, type UpgradeSourceEntry } from '../scripts/test-post-approval-room-issue-upgrade.mjs';

const sourceUrl = new URL('../scripts/test-post-approval-room-issue-upgrade.mjs', import.meta.url);
describe('upgrade SQL diagnostics', () => {
  it('keeps the real legacy workflow separate from both historical source rooms without changing its commands', async () => {
    const source = await readFile(new URL('../supabase/tests/auth_session_hard_expiry_fixture.psql', import.meta.url), 'utf8');
    const result = postApprovalUpgradeLegacyFixture(source);
    expect(result.replace('order by room_number desc limit', 'order by room_number limit')).toBe(source);
    expect(result).toContain('private.execute_cleaning_attempt_at(');
    expect(() => postApprovalUpgradeLegacyFixture(source + source)).toThrow('Exact legacy fixture room selector required');
    expect(() => postApprovalUpgradeLegacyFixture(source.replace('order by room_number limit', 'order by id limit'))).toThrow();
  });
  it('returns only one SQLSTATE and never raw SQL, identifiers or canary secrets', () => {
    expect(postApprovalUpgradeSqlState({ stderr: 'ERROR: 23505\n' })).toBe('23505');
    expect(postApprovalUpgradeSqlState({ stderr: Buffer.from('ERROR: 42P01\r\n') })).toBe('42P01');
    for (const value of [null, 'synthetic-secret', {}, { stderr: 'ERROR: raw-synthetic-secret' },
      { stderr: 'ERROR: 23505 raw-synthetic-secret' }, { stderr: 'ERROR: 23505\nERROR: 42P01\n' }]) {
      expect(postApprovalUpgradeSqlState(value)).toBeNull();
    }
    const getter = Object.defineProperty({}, 'stderr', { get() { throw new Error('synthetic-secret'); } });
    expect(postApprovalUpgradeSqlState(getter)).toBeNull();
  });
});
const script = await readFile(sourceUrl, 'utf8');
const manifest = JSON.parse(await readFile(new URL('../supabase/migration-manifest.dev.json', import.meta.url), 'utf8')) as {
  totalCount: number; migrations: { order: number; name: string; sha256: string }[];
};
const config = await readFile(new URL('../supabase/config.toml', import.meta.url), 'utf8');
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
// Independent literal inventory: all prior 27 gates must remain in this exact
// order. The candidate is gate28, never a replacement for an older upgrade.
const previousUpgradeCommands = Object.freeze([
  'test-production-v56-upgrade.mjs', 'test-production-v73-upgrade.mjs',
  'test-payroll-payment-upgrade.mjs', 'test-room-pin-nonce-upgrade.mjs',
  'test-checkout-incident-upgrade.mjs', 'test-cleaning-template-duration-upgrade.mjs',
  'test-reservation-during-stay-upgrade.mjs', 'test-photo-retention-upgrade.mjs',
  'test-room-pin-entitlement-upgrade.mjs', 'test-reservation-long-stay-upgrade.mjs',
  'test-reservation-bookability-upgrade.mjs', 'test-flat-evidence-upgrade.mjs',
  'test-cleaning-overdue-upgrade.mjs', 'test-cleaning-started-upgrade.mjs',
  'test-cleaning-overdue-preview-upgrade.mjs', 'test-cleaning-overdue-commit-upgrade.mjs',
  'test-cleaning-report-notifications-upgrade.mjs', 'test-complaint-response-attention-upgrade.mjs',
  'test-manual-cleaning-cancel-upgrade.mjs', 'test-assignment-target-read-upgrade.mjs',
  'test-assignment-reservation-schedule-upgrade.mjs', 'test-checkout-incident-list-upgrade.mjs',
  'test-payroll-adjustment-book-upgrade.mjs', 'test-payroll-work-details-upgrade.mjs',
  'test-payroll-remittance-marker-upgrade.mjs', 'test-auth-session-hard-expiry-upgrade.mjs',
  'test-limited-existing-session-upgrade.mjs',
].map(file => `node scripts/${file}`));
const candidateUpgradeCommand = 'node scripts/test-post-approval-room-issue-upgrade.mjs';
const fullSqlCommand = 'supabase test db supabase/tests --local';
const expectedDbCommands = [...previousUpgradeCommands, candidateUpgradeCommand, fullSqlCommand];
const decemberMigrations = [
  [180, '20261210001358_day_use_reservation_type.sql', 'day_use_reservation_type'],
  [181, '20261210001407_day_use_reservation_contract.sql', 'day_use_reservation_contract'],
  [182, '20261210001521_room_field_readiness_confirmation.sql', 'room_field_readiness_confirmation'],
  [183, '20261210001536_assignment_checkout_rounds.sql', 'assignment_checkout_rounds'],
  [184, '20261210002147_reservation_arrival_evidence_guard.sql', 'reservation_arrival_evidence_guard'],
  [185, '20261210003100_operator_confirmed_assignment_schedule_evidence.sql', 'operator_confirmed_assignment_schedule_evidence'],
] as const;
const decemberSqlFixtures = [
  'assignment_checkout_rounds.sql', 'day_use_cleaning_lifecycle.sql',
  'operator_confirmed_assignment_schedule_evidence.sql', 'reservation_arrival_review.sql',
  'reservation_day_use.sql', 'room_field_readiness.sql',
] as const;
function assertRequiredDbTestCommand(command: string): void {
  const commands = command.split(' && ');
  expect(commands).toEqual(expectedDbCommands);
  expect(new Set(commands).size).toBe(29);
}
const migrationRoot = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(migrationRoot)).filter(file => file.endsWith('.sql')).sort();
const entries: UpgradeSourceEntry[] = await Promise.all(files.map(async file => ({ file,
  raw: await readFile(new URL(file, migrationRoot)), isFile: true, isSymbolicLink: false })));
const source = validatePostApprovalUpgradeSource(manifest, entries);
describe('#376 reviewed prefix transition', () => {
  it('differs from the previous pinned prefix only in the unapplied remediation hash', () => {
    const previous = structuredClone(manifest.migrations.slice(0, 110));
    const remediation = previous.find(row => row.name === 'db_static_warning_remediation');
    expect(remediation?.sha256).toBe('3a1e8ac07b23b04e5f4745f5a079d5bb9493e4bc6d07b0033d14905385c3338b');
    if (!remediation) throw new Error('REMEDIATION_MISSING');
    remediation.sha256 = '9f6eab7b1389b5c552ace273726533a69a1b0aebc6813090771b068d28f16dc8';
    expect(createHash('sha256').update(JSON.stringify(previous)).digest('hex'))
      .toBe('42bc765c49aa9bf5e31fd0ef775afc1182420a3eb73860c465d44eca51080c66');
    expect(createHash('sha256').update(JSON.stringify(files.slice(0, 110).map((file, i) =>
      ({ file, sha256: previous[i]?.sha256 })))).digest('hex'))
      .toBe('508f635d1981de6f9a881ab5cc60c1188a152019094f8a23bc97ea369d0deaa0');
  });
});
const plan = parsePostApprovalUpgradePlan(source.ledger);
const clone = <T>(value: T): T => structuredClone(value);
function get<T>(record: Record<string, T>, key: string): T {
  const value = record[key]; if (!value) throw new Error('SYNTHETIC_CATALOG_ENTRY_MISSING'); return value;
}
const ownerAcl = { grantor: 'postgres', grantee: 'postgres', privilege: 'EXECUTE', grantable: false };
const serviceAcl = { ...ownerAcl, grantee: 'service_role' };
type Acl = typeof ownerAcl;
type Fn = Partial<UpgradeFunctionSpec> & { name: string; source: string; definition: string; volatility: string;
  oid: number; owner: string; acl: Acl[] | null; kind: string; config: string[] | null;
  strict: boolean; leakproof: boolean; parallel: string; returnsSet: boolean };
type Table = { owner: string; rls: boolean; forceRls: boolean; columns: { attribute: { attname: string; attacl: string[] | null }; default: null; permissions: Acl[] }[];
  runtimePrivileges: { anon: boolean; authenticated: boolean; service_role: boolean };
  runtimeColumnPrivileges: { anon: boolean; authenticated: boolean; service_role: boolean }; permissions: Acl[] };
type Constraint = { table: string; oid: number; kind: string; references: string | null;
  columns: string[]; referenceColumns: string[]; onDelete: string; onUpdate: string; match: string;
  deferrable: boolean; deferred: boolean; validated: boolean };
type Trigger = { table: string; name: string; oid: number; internal: boolean; type: number;
  enabled: string; function: string; when: string | null; args: string; constraintOid: number };
type Catalog = { tables: Record<string, Table>; policies: Record<string, { table: string; check: string }>;
  indexes: Record<string, { table: string; definition: string }>; constraints: Record<string, Constraint>;
  triggers: Record<string, Trigger>; functions: Record<string, Fn> };
function namesFromMigration(needle: string): string[] {
  const immutable = source.entries[100]?.canonical; if (!immutable) throw new Error('SYNTHETIC_BASELINE_MISSING');
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const section = immutable.match(new RegExp(`\\('${escaped}',array\\[([\\s\\S]*?)\\]::text\\[\\]\\)`))?.[1];
  if (!section) throw new Error('SYNTHETIC_BASELINE_CALLERS_MISSING');
  return [...section.matchAll(/'((?:public|private)\.[a-z_]+)'/gu)].map(match => String(match[1]));
}
const needles = ['private.assert_attempt_actor_session(', 'private.assert_attempt_actor_session_fresh(', 'private.assert_attempt_actor_session_at_clock('];
const snapshotNames = [...namesFromMigration(String(needles[0])), 'public.get_room_board_projection'];
const freshNames = [...namesFromMigration(String(needles[1])), 'public.list_room_reports_page'];
const coreNames = namesFromMigration(String(needles[2]));
function table(): Table {
  return { owner: 'postgres', rls: true, forceRls: true, columns: [{ attribute: { attname: 'id', attacl: null }, default: null, permissions: [] }],
    runtimePrivileges: { anon: false, authenticated: false, service_role: false },
    runtimeColumnPrivileges: { anon: false, authenticated: false, service_role: false }, permissions: [clone(ownerAcl)] };
}
function fn(name: string, body: string, volatility = 'v', oid = 100): Fn {
  return { name, source: body, definition: `CREATE FUNCTION ${name}\n${body}`, volatility,
    oid, owner: 'postgres', acl: [clone(ownerAcl)], kind: 'f', config: ['search_path=""'],
    strict: false, leakproof: false, parallel: 'u', returnsSet: false };
}
function baseline(): Catalog {
  const result: Catalog = { tables: {}, policies: {}, indexes: {}, constraints: {}, triggers: {}, functions: {} };
  for (const name of ['public.profiles', 'public.cleaning_assignments', 'public.rooms', 'public.cleaning_submissions',
    'public.cleaning_attempts', 'private.photo_drive_folder_identities', 'private.photo_storage_quota_snapshot', 'public.audit_events'])
    result.tables[name] = table();
  result.policies.old = { table: 'public.profiles', check: 'own identity' };
  result.indexes.old = { table: 'public.profiles', definition: 'CREATE UNIQUE INDEX old' };
  result.constraints.old = { table: 'public.profiles', oid: 50, kind: 'p', references: null, columns: ['id'], referenceColumns: [],
    onDelete: ' ', onUpdate: ' ', match: ' ', deferrable: false, deferred: false, validated: true };
  result.triggers.old = { table: 'public.profiles', name: 'old', oid: 51, internal: false, type: 7,
    enabled: 'O', function: 'private.old', when: null, args: '', constraintOid: 0 };
  for (const [index, names] of [snapshotNames, freshNames, coreNames].entries()) for (const name of names)
    result.functions[`${name}(uuid)`] = fn(name, String(needles[index]), index === 0 ? 's' : index === 1 ? 'v' : 's');
  for (const patch of POST_APPROVAL_UPGRADE_PATCHES) result.functions[patch.signature] = fn(patch.signature.split('(')[0] ?? '', `prefix${patch.needle}suffix`);
  return result;
}
function installed(before: Catalog): Catalog {
  const result = clone(before);
  for (const name of plan.tables) result.tables[name] = table();
  for (const patch of POST_APPROVAL_UPGRADE_PATCHES) {
    const value = get(result.functions, patch.signature); value.source = value.source.replace(patch.needle, patch.replacement);
    value.definition = `CREATE FUNCTION ${value.name}\n${value.source}`;
  }
  for (const spec of plan.functions) result.functions[spec.signature] = { ...spec,
    defaults: spec.defaults === 'NULL' ? 'NULL::UUID' : spec.defaults,
    oid: 500 + Object.keys(result.functions).length, owner: 'postgres', definition: `CREATE FUNCTION ${spec.name}\n${spec.source}`,
    acl: clone(spec.name.startsWith('public.') ? [ownerAcl, serviceAcl] : [ownerAcl]), kind: 'f', config: ['search_path=""'],
    strict: false, leakproof: false, parallel: 'u' };
  result.triggers['private.photo_storage_quota_snapshot.post_approval_issue_refresh_quota'] = { table: 'private.photo_storage_quota_snapshot',
    name: 'post_approval_issue_refresh_quota', oid: 800, internal: false, type: 21, enabled: 'O',
    function: 'private.post_approval_issue_sync_quota', when: null, args: '', constraintOid: 0 };
  result.triggers['public.audit_events.post_approval_issue_report_notification'] = { table: 'public.audit_events',
    name: 'post_approval_issue_report_notification', oid: 801, internal: false, type: 5, enabled: 'O',
    function: 'private.dispatch_post_approval_issue_notification', when: "new.event_type = 'post_approval_room_issue.reported'::text", args: '', constraintOid: 0 };
  // Derive source-declared FK pairs independently; do not import validator's
  // allowlist or exempt every internal trigger indiscriminately.
  for (const match of source.ledger.matchAll(/^create table (private\.[a-z_]+)\s*\(([\s\S]*?)^\);/gmu)) {
    const name = String(match[1]), body = String(match[2]);
    const refs = [...body.matchAll(/(?:^|,)\s*((?!foreign\b)[a-z_]+) [^,\n]*?references ((?:public|private)\.[a-z_]+)\(([^)]+)\) on delete restrict/gmu)]
      .map(fk => ({ columns: [String(fk[1])], target: String(fk[2]), targetColumns: String(fk[3]).split(',') }));
    refs.push(...[...body.matchAll(/foreign key\(([^)]+)\)\s+references ((?:public|private)\.[a-z_]+)\(([^)]+)\) on delete restrict/gu)]
      .map(fk => ({ columns: String(fk[1]).split(','), target: String(fk[2]), targetColumns: String(fk[3]).split(',') })));
    for (const reference of refs.filter(fk => Object.hasOwn(before.tables, fk.target))) {
      const oid = 1000 + Object.keys(result.constraints).length;
      result.constraints[`${name}.fk_${oid}`] = { table: name, oid, kind: 'f', references: reference.target,
        columns: reference.columns, referenceColumns: reference.targetColumns, onDelete: 'r', onUpdate: 'a', match: 's',
        deferrable: false, deferred: false, validated: true };
      for (const action of ['upd', 'del']) {
        const trigger = `RI_ConstraintTrigger_a_${oid * 2 + (action === 'del' ? 1 : 0)}`;
        result.triggers[`${reference.target}.${trigger}`] = { table: reference.target, name: trigger, oid: oid * 2,
          internal: true, type: action === 'upd' ? 17 : 9, enabled: 'O', function: `pg_catalog.RI_FKey_${action === 'upd' ? 'noaction_upd' : 'restrict_del'}`,
          when: null, args: '', constraintOid: oid };
      }
    }
  }
  return result;
}
const localInput = { args: [], env: {}, config, endpoint: JSON.stringify('unix:///var/run/docker.sock'),
  status: { API_URL: 'http://127.0.0.1:54321' }, cliVersion: '2.115.0',
  container: JSON.stringify({ name: '/supabase_db_room-management-system-backend', running: true,
    project: 'room-management-system-backend', ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '54322' }] } }) };

describe('#336 isolated110->111 source/preflight only (no DB PASS claim)', () => {
  it.each(decemberMigrations)('rejects self-rehashed candidate at index %i (%s)', (index, file, name) => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[index], record = changedManifest.migrations[index];
    if (!tail || !record) throw new Error('EXPECTED_20261210_TAIL');
    expect(tail.file).toBe(file);
    expect(record.name).toBe(name);
    // Model an attacker updating both SQL and the manifest consistently. The
    // independent reviewed pin must still reject the newly privileged body.
    tail.raw = Buffer.from(`${Buffer.from(tail.raw).toString('utf8').replaceAll('\r\n', '\n')}\ngrant execute on all functions in schema private to service_role;\n`);
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(record.sha256).not.toBe(manifest.migrations[index]?.sha256);
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed))
      .toThrow(`Only the reviewed 20261210 ${name} migration is permitted`);
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it.each(decemberMigrations)('rejects a timestamp rename at index %i (%s)', (index, file) => {
    const changed = clone(entries), tail = changed[index];
    if (!tail) throw new Error('EXPECTED_20261210_TAIL');
    tail.file = file.replace(/^\d{14}/, timestamp => String(Number(timestamp) + 1));
    // Same SQL and same canonical hash cannot authorize a different migration identity.
    expect(() => validatePostApprovalUpgradeSource(manifest, changed)).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('accepts the preserved146 prefix and exact reviewed147 extension', () => {
    expect(source.entries[146]?.file).toBe('20261101235415_availability_guard_unused_parameter.sql');
    expect(source.entries[146]?.sha256).toBe('a3d9e37ce45ebe1f1f6b5ad68e63feb79b401ffb4eb26c389520e9c18aec7d3f');
    const historical = clone(manifest) as typeof manifest & { head: string; pending: { head: string; count: number } };
    historical.totalCount = 146;
    historical.head = 'db_lint_source_corrections';
    historical.pending.head = historical.head;
    historical.pending.count = 146 - 78;
    historical.migrations = historical.migrations.slice(0, 146);
    expect(validatePostApprovalUpgradeSource(historical, entries.slice(0, 146)).entries)
      .toEqual(source.entries.slice(0, 146));
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it('rejects self-rehashed147 helper replacements and timestamp renames', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[146], record = changedManifest.migrations[146];
    if (!tail || !record) throw new Error('EXPECTED147_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only reviewed availability-guard147 tail');
    const renamed = clone(entries), renamedTail = renamed[146];
    if (!renamedTail) throw new Error('EXPECTED147_TAIL');
    renamedTail.file = renamedTail.file.replace('20261101235415_', '20261101235416_');
    expect(() => validatePostApprovalUpgradeSource(manifest, renamed)).toThrow();
  });

  it('rejects self-rehashed149 privilege expansion and timestamp renames', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[148], record = changedManifest.migrations[148];
    if (!tail || !record) throw new Error('EXPECTED149_TAIL');
    tail.raw = Buffer.from('grant truncate on public.assignment_change_requests to service_role;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only reviewed request-history ACL149 tail');
    const renamed = clone(entries), renamedTail = renamed[148];
    if (!renamedTail) throw new Error('EXPECTED149_TAIL');
    renamedTail.file = renamedTail.file.replace('20261104144746_', '20261104144747_');
    expect(() => validatePostApprovalUpgradeSource(manifest, renamed)).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('rejects self-rehashed150 privilege expansion and timestamp renames', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[149], record = changedManifest.migrations[149];
    if (!tail || !record) throw new Error('EXPECTED150_TAIL');
    tail.raw = Buffer.from('grant truncate on public.assignment_change_requests to service_role;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only reviewed finite-authority150 tail');
    const renamed = clone(entries), renamedTail = renamed[149];
    if (!renamedTail) throw new Error('EXPECTED150_TAIL');
    renamedTail.file = renamedTail.file.replace('20261104211056_', '20261104211057_');
    expect(() => validatePostApprovalUpgradeSource(manifest, renamed)).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('accepts the unchanged historical145 prefix and exact reviewed146 extension', () => {
    expect(source.entries).toHaveLength(196);
    expect(source.entries.slice(180).map(entry => entry.name)).toEqual([
      'day_use_reservation_type', 'day_use_reservation_contract', 'room_field_readiness_confirmation',
      'assignment_checkout_rounds', 'reservation_arrival_evidence_guard', 'operator_confirmed_assignment_schedule_evidence',
      'maid_parallel_room_execution', 'room_fixed_memos_batch', 'room_board_projection_reuse',
      'cleaning_history_search', 'room_live_read_efficiency', 'admin_no_show_cancellation', 'assignment_request_during_cleaning', 'restrict_maid_private_columns', 'preserve_unstarted_extension_assignment', 'allow_zero_feedback'
    ]);
    expect(source.entries[179]?.file).toBe('20261209142818_inspection_reclean_assigned_replacement.sql');
    expect(source.entries[176]?.file).toBe('20261209141100_inspection_reclean_recovery.sql');
    expect(source.entries[177]?.file).toBe('20261209141105_complaint_administrative_close.sql');
    expect(source.entries[178]?.file).toBe('20261209141934_limited_submission_revision.sql');
    expect(source.entries[174]?.file).toBe('20261209123500_request_room_pin_sheet_changes.sql');
    expect(source.entries[173]?.file).toBe('20261209114930_cancel_unentered_reservation_after_schedule.sql');
    expect(source.entries[172]?.file).toBe('20261209082722_room_initial_readiness.sql');
    expect(source.entries[171]?.file).toBe('20261208002539_assignment_room_read_performance.sql');
    expect(source.entries[145]?.file).toBe('20261101235131_db_lint_source_corrections.sql');
    expect(source.entries[145]?.sha256).toBe('b7f6834b471877e8a209116e669c566320bd2d67894952947abb351149377282');
    const historical = clone(manifest) as typeof manifest & { head: string; pending: { head: string; count: number } };
    historical.totalCount = 145;
    historical.head = 'current_week_availability_approval';
    historical.pending.head = historical.head;
    historical.pending.count = 145 - 78;
    historical.migrations = historical.migrations.slice(0, 145);
    expect(validatePostApprovalUpgradeSource(historical, entries.slice(0, 145)).entries)
      .toEqual(source.entries.slice(0, 145));
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it('rejects a self-rehashed lint146 body replacement without weakening the historical prefix', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[145], record = changedManifest.migrations[145];
    if (!tail || !record) throw new Error('EXPECTED146_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only reviewed lint-correction146 tail');
  });
  it.each([
    [158, 'Only the reviewed assignment push'],
    [159, 'Only the reviewed inspection reclean decision'],
    [160, 'Only the reviewed developer_room_catalog_bulk_import'],
    [161, 'Only the reviewed catalog_checkout_criteria'],
    [162, 'Only the reviewed photo_report_room_number_width'],
    [163, 'Only the reviewed dynamic PIN sheet resync'],
    [164, 'Only the reviewed inspected complaint sources'],
    [165, 'Only the reviewed maid screen read summaries'],
    [166, 'Only the reviewed manual payroll additions'],
    [167, 'Only the reviewed inspection written rejection reason'],
    [168, 'Only the reviewed notified cleaning performer carryover'],
    [169, 'Only the reviewed cleaning performer corrections'],
    [172, 'Only the reviewed initial room readiness migration'],
    [173, 'Only the reviewed late reservation cancellation migration'],
    [174, 'Only the reviewed incremental PIN sheet request migration'],
    [175, 'Only the reviewed original cleaning fee recovery migration'],
    [176, 'Only the reviewed inspection reclean recovery migration'],
    [177, 'Only the reviewed administrative complaint closure migration'],
    [178, 'Only the reviewed limited submission revision migration'],
    [179, 'Only the reviewed assigned reclean replacement migration'],
    [187, 'Only the reviewed room_fixed_memos_batch migration'],
    [188, 'Only the reviewed room_board_projection_reuse migration'],
    [189, 'Only the reviewed cleaning_history_search migration'],
    [190, 'Only the reviewed room_live_read_efficiency migration'],
    [191, 'Only the reviewed admin_no_show_cancellation migration'],
    [192, 'Only the reviewed assignment_request_during_cleaning migration'],
    [193, 'Only the reviewed restrict_maid_private_columns migration'],
    [194, 'Only the reviewed preserve_unstarted_extension_assignment migration'],
    [195, 'Only the reviewed allow_zero_feedback migration'],
  ] as const)('rejects replacement of migration at index %i even with an updated manifest digest', (index, message) => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[index], record = changedManifest.migrations[index];
    if (!tail || !record) throw new Error('Expected a migration and its manifest entry');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow(message);
  });
  it('rejects renamed146 timestamps even with identical body and manifest hash', () => {
    const changed = clone(entries), tail = changed[145];
    if (!tail) throw new Error('EXPECTED146_TAIL');
    tail.file = tail.file.replace('20261101235131_', '20261101235132_');
    expect(() => validatePostApprovalUpgradeSource(manifest, changed)).toThrow();
  });
  it('pins completion142 and rejects a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[141], record = changedManifest.migrations[141];
    if (!tail || !record) throw new Error('EXPECTED142_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed password-completion142 tail');
  });
  it('pins offline resolution141 without accepting a self-rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[140], record = changedManifest.migrations[140];
    if (!tail || !record) throw new Error('EXPECTED141_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed offline-resolution141 tail');
  });
  it('pins photo finalize121 without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[120];
    const changedManifest = clone(manifest), record = changedManifest.migrations[120];
    if (!last || !record) throw new Error('EXPECTED121_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed photo-finalize121 tail');
  });
  it('pins photo retry120 without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[119];
    const changedManifest = clone(manifest), record = changedManifest.migrations[119];
    if (!last || !record) throw new Error('EXPECTED120_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed photo-retry120 tail');
  });
  it('pins reset row-impact127 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[126], record = changedManifest.migrations[126];
    if (!tail || !record) throw new Error('EXPECTED127_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed read-only row-impact127 tail');
  });
  it('pins HTTP admission130 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[129], record = changedManifest.migrations[129];
    if (!tail || !record) throw new Error('EXPECTED130_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed HTTP-admission130 tail');
  });
  it('pins atomic audit131 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[130], record = changedManifest.migrations[130];
    if (!tail || !record) throw new Error('EXPECTED131_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed atomic-audit131 tail');
  });
  it('pins finite lifecycle admission137 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[136], record = changedManifest.migrations[136];
    if (!tail || !record) throw new Error('EXPECTED137_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed lifecycle-admission137 tail');
  });
  it('pins room ready correction138 without accepting a self-rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[137], record = changedManifest.migrations[137];
    if (!tail || !record) throw new Error('EXPECTED138_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed room-ready138 tail');
  });
  it('pins assignment instruction140 without accepting a self-rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[139], record = changedManifest.migrations[139];
    if (!tail || !record) throw new Error('EXPECTED140_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed assignment-instruction140 tail');
  });
  it('pins password effect139 without accepting a self-rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[138], record = changedManifest.migrations[138];
    if (!tail || !record) throw new Error('EXPECTED139_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed password-effect139 tail');
  });
  it('pins inactive template handover136 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[135], record = changedManifest.migrations[135];
    if (!tail || !record) throw new Error('EXPECTED136_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed template-handover136 tail');
  });
  it('pins durable reset receipt135 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[134], record = changedManifest.migrations[134];
    if (!tail || !record) throw new Error('EXPECTED135_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed reset-receipt135 tail');
  });
  it('pins incremental PIN worker134 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[133], record = changedManifest.migrations[133];
    if (!tail || !record) throw new Error('EXPECTED134_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed pin-worker134 tail');
  });
  it('pins scheduler worker133 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[132], record = changedManifest.migrations[132];
    if (!tail || !record) throw new Error('EXPECTED133_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed scheduler-worker133 tail');
  });
  it('pins notification worker132 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[131], record = changedManifest.migrations[131];
    if (!tail || !record) throw new Error('EXPECTED132_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed notification-worker132 tail');
  });
  it('pins template inventory129 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[128], record = changedManifest.migrations[128];
    if (!tail || !record) throw new Error('EXPECTED129_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed template-inventory129 tail');
  });
  it('pins operation gates128 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[127], record = changedManifest.migrations[127];
    if (!tail || !record) throw new Error('EXPECTED128_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed operation-gates128 tail');
  });
  it('pins photo batch126 without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[125], record = changedManifest.migrations[125];
    if (!tail || !record) throw new Error('EXPECTED126_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed bounded photo-batch126 tail');
  });
  it('pins the read-only preview125 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[124], record = changedManifest.migrations[124];
    if (!tail || !record) throw new Error('EXPECTED125_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed read-only reset-preview tail');
  });
  it('pins the hydration124 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), changedManifest = clone(manifest);
    const tail = changed[123], record = changedManifest.migrations[123];
    if (!tail || !record) throw new Error('EXPECTED124_TAIL');
    tail.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(tail.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed card-hydration124 tail');
  });
  it('pins the midnight118 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[117];
    const changedManifest = clone(manifest), record = changedManifest.migrations[117];
    if (!last || !record) throw new Error('EXPECTED118_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed midnight118 tail');
  });
  it('pins the payroll117 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[116];
    const changedManifest = clone(manifest), record = changedManifest.migrations[116];
    if (!last || !record) throw new Error('EXPECTED117_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed payroll117 tail');
  });
  it('pins the source-reviewed116 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[115];
    const changedManifest = clone(manifest), record = changedManifest.migrations[115];
    if (!last || !record) throw new Error('EXPECTED116_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed payroll-basis116 tail');
  });
  it('pins the planning115 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[114];
    const changedManifest = clone(manifest), record = changedManifest.migrations[114];
    if (!last || !record) throw new Error('EXPECTED115_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed planning115 tail');
  });
  it('pins the source-reviewed114 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[113];
    const changedManifest = clone(manifest), record = changedManifest.migrations[113];
    if (!last || !record) throw new Error('EXPECTED114_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed issue-count114 tail');
  });
  it('pins the source-reviewed113 tail without accepting a rehashed replacement', () => {
    const changed = clone(entries), last = changed[112];
    const changedManifest = clone(manifest), record = changedManifest.migrations[112];
    if (!last || !record) throw new Error('EXPECTED113_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the source-reviewed auth-context113 tail');
  });
  it('accepts historical111 and only the reviewed112 tail despite a matching altered manifest hash', () => {
    const historical = { ...manifest, totalCount: 111, head: 'post_approval_room_issue_ledger',
      pending: { count: 33, head: 'post_approval_room_issue_ledger' }, migrations: manifest.migrations.slice(0,111) };
    expect(() => validatePostApprovalUpgradeSource(historical, entries.slice(0,111))).not.toThrow();
    const changed = clone(entries), last = changed[111];
    const changedManifest = clone(manifest), record = changedManifest.migrations[111];
    if (!last || !record) throw new Error('EXPECTED112_TAIL');
    last.raw = Buffer.from('select 1;\n');
    record.sha256 = createHash('sha256').update(last.raw).digest('hex');
    expect(() => validatePostApprovalUpgradeSource(changedManifest, changed)).toThrow('Only the reviewed index-only112 tail');
    const renamed = clone(entries), tail = renamed[111];
    if (!tail) throw new Error('EXPECTED112_TAIL');
    tail.file = '20261009081847_room_event_effective_lookup_indexes.sql';
    expect(() => validatePostApprovalUpgradeSource(manifest, renamed)).toThrow();
  });
  it('runs every prior27 upgrade in order, the candidate exactly once as28, then the unchanged full local SQL suite', async () => {
    expect(previousUpgradeCommands).toHaveLength(27);
    expect(get(packageJson.scripts, 'db:test')).toBe('node scripts/run-db-upgrade-suite.mjs');
    const { runDbUpgradeSuite } = await import(new URL('../scripts/run-db-upgrade-suite.mjs', import.meta.url).href);
    const commands: string[] = [];
    runDbUpgradeSuite({ env: {}, run(executable: string, args: string[]) {
      expect(executable).toBe(process.execPath);
      if (args[0] === 'node_modules/supabase/dist/supabase.js') commands.push(['supabase', ...args.slice(1)].join(' '));
      else commands.push(['node', ...args].join(' '));
    } });
    assertRequiredDbTestCommand(commands.join(' && '));
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it.each(decemberSqlFixtures)('discovers %s in the full SQL directory and binds it to release proof inputs', async file => {
    const directory = new URL('../supabase/tests/', import.meta.url);
    const discovered = await readdir(directory, { withFileTypes: true });
    expect(discovered.find(entry => entry.name === file)?.isFile()).toBe(true);
    const raw = await readFile(new URL(file, directory));
    const sql = raw.toString('utf8').replaceAll('\r\n', '\n');
    expect(sql).toMatch(/^begin;$/m);
    expect(sql).toMatch(/^select no_plan\(\);$/m);
    expect(sql).toMatch(/^select \* from finish\(\);\nrollback;\s*$/m);
    // The suite command above discovers every .sql in this directory. Adding,
    // changing or omitting any new scenario must invalidate an older DB proof.
    const base = `100644 blob ${'a'.repeat(40)}\tpackage.json`;
    const blob = createHash('sha1').update(`blob ${raw.byteLength}\0`).update(raw).digest('hex');
    const added = `${base}\0${`100644 blob ${blob}\tsupabase/tests/${file}`}`;
    const changed = added.replace(blob, 'b'.repeat(40));
    expect(fingerprint(added)).not.toBe(fingerprint(base));
    expect(fingerprint(changed)).not.toBe(fingerprint(added));
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it.each(['omit-old', 'reorder-old', 'duplicate-old', 'omit-candidate', 'duplicate-candidate', 'candidate-before-old', 'omit-sql', 'linked-sql', 'skip-on-failure'])
    ('rejects requiredCI db:test %s bypass without executing database commands', (kind) => {
      const commands = [...expectedDbCommands];
      if (kind === 'omit-old') commands.splice(12, 1);
      if (kind === 'reorder-old') commands.splice(0, 2, String(previousUpgradeCommands[1]), String(previousUpgradeCommands[0]));
      if (kind === 'duplicate-old') commands.splice(13, 0, String(previousUpgradeCommands[12]));
      if (kind === 'omit-candidate') commands.splice(27, 1);
      if (kind === 'duplicate-candidate') commands.splice(28, 0, candidateUpgradeCommand);
      if (kind === 'candidate-before-old') { commands.splice(27, 1); commands.unshift(candidateUpgradeCommand); }
      if (kind === 'omit-sql') commands.pop();
      if (kind === 'linked-sql') commands[28] = 'supabase test db supabase/tests --linked';
      if (kind === 'skip-on-failure') commands[27] = `${candidateUpgradeCommand} || true`;
      expect(() => assertRequiredDbTestCommand(commands.join(' && '))).toThrow();
      expect(execFileSync).not.toHaveBeenCalled();
    });
  it('rejects omission of each individual prior27 gate, not merely a runner count mismatch', () => {
    for (const [index, command] of previousUpgradeCommands.entries()) {
      const commands = [...expectedDbCommands];
      expect(commands[index]).toBe(command); commands.splice(index, 1);
      expect(() => assertRequiredDbTestCommand(commands.join(' && '))).toThrow();
    }
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it('imports the pure module without processes and keeps destructive work behind an exact main guard', () => {
    expect(execFileSync).not.toHaveBeenCalled();
    expect(script).toContain('if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)');
    expect(script).toContain("'SOURCE_CHANGED'"); expect(script).toContain('entry.rawSha256');
    expect(script).toContain('source.manifestRawSha256');
    expect(script).toContain("same(readdirSync(migrationDirectory).filter(file => file.endsWith('.sql')), source.entries.map(entry => entry.file))");
    expect(script).toContain("flag: 'wx'"); expect(script).toContain('constants.COPYFILE_EXCL');
    expect(script).toContain('rmSync(assertGeneratedWorkspace(workspace), { recursive: true, force: false })');
    expect(script).toContain("phase = 'final-fresh-tip-cleanup'");
    expect(script).toContain('entries: source.entries.slice(0,111)');
    expect(script).toContain('assertPostApprovalUpgradeHistory(history(), source, 111)');
    expect(script).not.toMatch(/--linked|--db-url|--project-ref|docker desktop start|Docker Desktop\.exe|SUPABASE_ACCESS_TOKEN/iu);
  });
  it('pins the exact dev110 prefix and exact111 manifest without modifying original CRLF bytes', () => {
    expect(createHash('sha256').update(JSON.stringify(manifest.migrations.slice(0, 110))).digest('hex')).toBe(POST_APPROVAL_UPGRADE_PREFIX_SHA256);
    expect(createHash('sha256').update(JSON.stringify(source.entries.slice(0, 110).map(({ file, sha256 }) => ({ file, sha256 })))).digest('hex'))
      .toBe(POST_APPROVAL_UPGRADE_FILE_PREFIX_SHA256);
    const crlf = entries.map(entry => ({ ...entry, raw: Buffer.from(Buffer.from(entry.raw).toString('utf8').replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')) }));
    const before = crlf.map(entry => createHash('sha256').update(entry.raw).digest('hex'));
    const checked = validatePostApprovalUpgradeSource(manifest, crlf);
    expect(checked.entries.every(entry => !entry.canonical.includes('\r'))).toBe(true);
    expect(crlf.map(entry => createHash('sha256').update(entry.raw).digest('hex'))).toEqual(before);
    expect(checked.entries.map(entry => entry.rawSha256)).toEqual(before);
  });
  it.each(['old-sha', 'old-order', 'new-sha', 'new-name', 'count', 'extra-record'])('rejects manifest %s drift', (kind) => {
    const changed = clone(manifest);
    if (kind === 'old-sha') get(Object.fromEntries(changed.migrations.map((entry, index) => [String(index), entry])), '0').sha256 = '0'.repeat(64);
    if (kind === 'old-order') { const entry = changed.migrations[0]; if (entry) entry.order = 2; }
    if (kind === 'new-sha') { const entry = changed.migrations[110]; if (entry) entry.sha256 = '0'.repeat(64); }
    if (kind === 'new-name') { const entry = changed.migrations[110]; if (entry) entry.name = 'unknown'; }
    if (kind === 'count') changed.totalCount = manifest.totalCount + 1;
    if (kind === 'extra-record') changed.migrations.push({ order: 112, name: 'unknown', sha256: '0'.repeat(64) });
    expect(() => validatePostApprovalUpgradeSource(changed, entries)).toThrow();
  });
  it.each(['content', 'name', 'version-rename', 'duplicate', 'missing', 'directory', 'symlink', 'lone-cr', 'invalid-utf8'])('rejects source %s drift before any process', (kind) => {
    const changed = clone(entries), entry = changed[0]; if (!entry) throw new Error('SYNTHETIC_SOURCE_MISSING');
    if (kind === 'content') entry.raw = Buffer.concat([Buffer.from(entry.raw), Buffer.from('\n-- drift')]);
    if (kind === 'name') entry.file = '../remote.sql';
    // Same name, SHA, order and contents: only the old migration timestamp changes.
    if (kind === 'version-rename') entry.file = entry.file.replace('20260825141441_', '20260825141442_');
    if (kind === 'duplicate') changed.push(clone(entry));
    if (kind === 'missing') changed.shift();
    if (kind === 'directory') entry.isFile = false;
    if (kind === 'symlink') entry.isSymbolicLink = true;
    if (kind === 'lone-cr') entry.raw = Buffer.concat([Buffer.from(entry.raw), Buffer.from('\r')]);
    if (kind === 'invalid-utf8') entry.raw = Uint8Array.of(0xff);
    expect(() => validatePostApprovalUpgradeSource(manifest, changed)).toThrow(); expect(execFileSync).not.toHaveBeenCalled();
  });
  it.each(['mkdir', 'copy', 'write', 'hash', 'cleanup'])('cleans partial isolated LF workspace on preparation %s failure without file/process access', (fault) => {
    const taskRoot = resolve(fileURLToPath(new URL('..', sourceUrl)));
    const workspace = join(taskRoot, '.tmp', 'post-approval-room-issue-upgrade-source-mock');
    const io = (name: string) => get(filesystem, name);
    for (const mock of Object.values(filesystem)) mock.mockReset();
    io('mkdirSync').mockImplementationOnce(() => undefined).mockImplementation(() => {
      if (fault === 'mkdir') throw new Error('SYNTHETIC_PREPARE_FAILURE');
    });
    io('mkdtempSync').mockReturnValue(workspace);
    io('realpathSync').mockImplementation(value => resolve(String(value)));
    io('lstatSync').mockReturnValue({ isSymbolicLink: () => false });
    io('copyFileSync').mockImplementation(() => { if (fault === 'copy' || fault === 'cleanup') throw new Error('SYNTHETIC_PREPARE_FAILURE'); });
    io('writeFileSync').mockImplementation(() => { if (fault === 'write') throw new Error('SYNTHETIC_PREPARE_FAILURE'); });
    io('readFileSync').mockReturnValue(Buffer.from('synthetic hash drift'));
    io('rmSync').mockImplementation(() => { if (fault === 'cleanup') throw new Error('SYNTHETIC_CLEANUP_FAILURE'); });
    try {
      expect(() => preparePostApprovalUpgradeWorkspace(source)).toThrow();
      if (fault === 'cleanup') {
        try { preparePostApprovalUpgradeWorkspace(source); }
        catch (error) {
          expect(error).toBeInstanceOf(AggregateError);
          if (!(error instanceof AggregateError)) throw error;
          expect(error.errors).toHaveLength(2);
        }
        io('rmSync').mockClear();
        expect(() => preparePostApprovalUpgradeWorkspace(source)).toThrow('POST_APPROVAL_UPGRADE_PREPARE_AND_CLEANUP_FAILED');
      }
      expect(io('rmSync')).toHaveBeenCalledExactlyOnceWith(workspace, { recursive: true, force: false });
      expect(execFileSync).not.toHaveBeenCalled();
    } finally {
      for (const mock of Object.values(filesystem)) mock.mockReset().mockImplementation(() => { throw new Error('FILESYSTEM_ACCESS_FORBIDDEN_IN_SOURCE_TEST'); });
    }
  });
  it('accepts only an approved local project/container/endpoint and CLI version', () => {
    expect(validatePostApprovalUpgradeLocal(localInput)).toEqual({ projectId: 'room-management-system-backend', dbPort: 54322, endpoint: 'unix:///var/run/docker.sock' });
  });
  it.each(['args', 'env', 'project', 'port', 'remote-docker', 'remote-api', 'api-credentials', 'api-path', 'api-port', 'wrong-container', 'stopped', 'wrong-label', 'cli'])('rejects local identity %s drift', (kind) => {
    const changed = clone(localInput) as Parameters<typeof validatePostApprovalUpgradeLocal>[0];
    if (kind === 'args') changed.args = ['--target', 'production'];
    if (kind === 'env') changed.env = { DOCKER_CONTEXT: 'remote' };
    if (kind === 'project') changed.config = config.replace('room-management-system-backend', 'recovery');
    if (kind === 'port') changed.config = config.replace('port = 54322', 'port = 15432');
    if (kind === 'remote-docker') changed.endpoint = JSON.stringify('tcp://remote:2376');
    if (kind.startsWith('api-') || kind === 'remote-api') changed.status = { API_URL: kind === 'remote-api' ? 'https://remote.supabase.co'
      : kind === 'api-credentials' ? 'http://password@127.0.0.1:54321' : kind === 'api-path' ? 'http://127.0.0.1:54321/remote' : 'http://127.0.0.1:12345' };
    const container = JSON.parse(changed.container) as { name: string; running: boolean; project: string };
    if (kind === 'wrong-container') container.name = '/supabase_db_other';
    if (kind === 'stopped') container.running = false;
    if (kind === 'wrong-label') container.project = 'recovery';
    changed.container = JSON.stringify(container);
    if (kind === 'cli') changed.cliVersion = '2.120.0';
    expect(() => validatePostApprovalUpgradeLocal(changed)).toThrow(); expect(execFileSync).not.toHaveBeenCalled();
  });
  it('compares whole installed history, not count/head only, and exact fresh business/Auth/new-table state', () => {
    const history = source.entries.map(({ version, name }) => ({ version, name }));
    expect(() => assertPostApprovalUpgradeHistory(history, source)).not.toThrow();
    expect(() => assertPostApprovalUpgradeHistory(history.slice(0, 110), source, 110)).not.toThrow();
    const wrong = clone(history); if (wrong[0]) wrong[0].name = 'unknown';
    expect(() => assertPostApprovalUpgradeHistory(wrong, source)).toThrow();
    const fresh = { rooms: 121, roomTypes: 4, publicWithoutRls: 0, rows: Object.fromEntries(POST_APPROVAL_UPGRADE_FRESH_TABLES.map(table => [table, 0])) };
    expect(() => assertPostApprovalUpgradeFresh(fresh)).not.toThrow();
    for (const table of POST_APPROVAL_UPGRADE_FRESH_TABLES) {
      const changed = clone(fresh); changed.rows[table] = 1; expect(() => assertPostApprovalUpgradeFresh(changed)).toThrow();
    }
  });
  it('queries every fresh relation without exceeding PostgreSQL variadic argument limits', () => {
    const query = postApprovalUpgradeFreshSql();
    expect(POST_APPROVAL_UPGRADE_FRESH_TABLES).toHaveLength(51);
    expect(query).toContain('jsonb_object_agg(relation,row_count)');
    expect(query.match(/jsonb_build_object\(/gu)).toHaveLength(1);
    for (const table of POST_APPROVAL_UPGRADE_FRESH_TABLES) expect(query).toContain(`('${table}',(select count(*) from ${table}))`);
    expect(execFileSync).not.toHaveBeenCalled();
  });
  it('bounds source patches/new tables/new function signatures and does not call old fixture SQL a workflow PASS', () => {
    expect(plan.tables).toHaveLength(23); expect([...plan.tables].sort()).toEqual([...POST_APPROVAL_UPGRADE_TABLES].sort());
    expect(plan.functions).toHaveLength(64); expect(POST_APPROVAL_UPGRADE_PATCHES).toHaveLength(7);
    expect(plan.functions.filter(spec => spec.returnsSet).map(spec => spec.name)).toEqual(['private.post_approval_issue_notified_assignment']);
    expect(() => parsePostApprovalUpgradePlan(source.ledger.replace('if eligible then', 'if drift then'))).toThrow();
    expect(() => parsePostApprovalUpgradePlan(source.ledger.replace('private.post_approval_issue_purge_scan', 'private.unknown_table'))).toThrow();
    expect(script).toContain('no old workflow PASS claim');
    expect(script).toContain('Every old whole row is preserved except the exact one new notification catalog row');
    expect(script).toContain('New private tables are empty; no historical backfill');
    expect(script).toContain('old-receipt-replay-and-expired-session-denial');
    expect(script).toContain('new-minimal-report-flow');
  });
});

describe('#336 upgrade strict catalog mock matrix (not actual pg_proc)', () => {
  it('accepts exact7/19/core2->8/20/core2 and approved function/catalog additions only', () => {
    const before = baseline(), after = installed(before);
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).not.toThrow();
    expect(Object.values(after.constraints).filter(value => value.kind === 'f')).toHaveLength(14);
  });
  it('accepts PostgreSQL JSONB key ordering, typed NULL defaults and the exact SETOF read helper', () => {
    const before = baseline(), after = installed(before);
    for (const spec of plan.functions) {
      const value = get(after.functions, spec.signature);
      value.acl = value.acl?.map(permission => ({ grantee: permission.grantee, grantor: permission.grantor,
        grantable: permission.grantable, privilege: permission.privilege })) ?? null;
    }
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).not.toThrow();
  });
  it('permits an explicit owner-only column ACL but denies inherited runtime column access', () => {
    const before = baseline(), after = installed(before), value = get(after.tables, String(plan.tables[0]));
    value.columns = [{ attribute: { attname: 'id', attacl: ['postgres=r/postgres'] }, default: null,
      permissions: [{ ...ownerAcl, privilege: 'SELECT' }] }];
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).not.toThrow();
    value.runtimeColumnPrivileges.authenticated = true;
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).toThrow();
  });
  it.each(['anon', 'authenticated', 'service_role', 'PUBLIC', 'unexpected_role', 'grant-option', 'null-permissions', 'missing-columns'])
    ('rejects new table column-only %s grant/drift even without table privileges', (kind) => {
      const before = baseline(), after = installed(before), value = get(after.tables, String(plan.tables[0]));
      value.columns = [{ attribute: { attname: 'id', attacl: [`${kind}=r/postgres`] }, default: null,
        permissions: [{ ...ownerAcl, privilege: 'SELECT', grantee: kind }] }];
      if (kind === 'grant-option') value.columns[0] = { attribute: { attname: 'id', attacl: ['postgres=r*/postgres'] }, default: null,
        permissions: [{ ...ownerAcl, privilege: 'SELECT', grantable: true }] };
      if (kind === 'null-permissions') value.columns[0] = { attribute: { attname: 'id', attacl: ['service_role=r/postgres'] }, default: null, permissions: [] };
      if (kind === 'missing-columns') value.columns = [];
      expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).toThrow();
    });
  it.each(['tables', 'policies', 'indexes', 'constraints', 'triggers', 'functions'] as const)('rejects removed/changed old %s contract', (group) => {
    for (const mode of ['remove', 'change']) {
      const before = baseline(), after = installed(before), key = Object.keys(before[group])[0]; if (!key) throw new Error('SYNTHETIC_GROUP_MISSING');
      if (mode === 'remove') delete after[group][key];
      else { const value = after[group][key]; if (!value) throw new Error('SYNTHETIC_GROUP_MISSING');
        (value as unknown as Record<string, unknown>).drift = true; }
      expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).toThrow();
    }
  });
  it.each(['oid', 'owner', 'acl', 'volatility', 'config', 'source', 'missing-anchor', 'duplicate-anchor'])('rejects existing patched function %s drift', (field) => {
    const before = baseline(), key = POST_APPROVAL_UPGRADE_PATCHES[0]?.signature; if (!key) throw new Error('SYNTHETIC_PATCH_MISSING');
    const previous = get(before.functions, key);
    if (field === 'missing-anchor') previous.source = 'no anchor';
    if (field === 'duplicate-anchor') previous.source += String(POST_APPROVAL_UPGRADE_PATCHES[0]?.needle);
    const after = installed(before), value = get(after.functions, key) as unknown as Record<string, unknown>;
    if (!field.endsWith('anchor')) value[field] = field === 'oid' ? -1 : field === 'acl' || field === 'config' ? null : 'drift';
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).toThrow();
  });
  it.each(['unknown', 'overload', 'wrong-helper', 'zero-calls', 'two-calls', 'core-bypass', 'public-acl', 'private-service', 'null-acl', 'owner', 'language', 'config', 'default', 'setof'])('rejects new function %s drift', (kind) => {
    const before = baseline(), after = installed(before), key = 'public.get_post_approval_room_issue_source(uuid,uuid,uuid)';
    const value = get(after.functions, key);
    if (kind === 'unknown') after.functions['public.unknown(uuid)'] = fn('public.unknown', 'unknown');
    if (kind === 'overload') after.functions['public.get_post_approval_room_issue_source(text)'] = fn(value.name, 'unknown');
    if (kind === 'wrong-helper') value.source = String(needles[1]);
    if (kind === 'zero-calls') value.source = 'no helper';
    if (kind === 'two-calls') value.source += String(needles[0]);
    if (kind === 'core-bypass') value.source += String(needles[2]);
    if (kind === 'public-acl') value.acl?.push({ ...ownerAcl, grantee: 'PUBLIC' });
    if (kind === 'private-service') get(after.functions, 'private.assert_post_approval_room_issue_actor_fresh(uuid,uuid)').acl?.push(clone(serviceAcl));
    if (kind === 'null-acl') value.acl = null;
    if (kind === 'owner') value.owner = 'service_role';
    if (kind === 'language') value.language = 'sql';
    if (kind === 'config') value.config = null;
    if (kind === 'default') value.defaults = '999';
    if (kind === 'setof') value.returnsSet = true;
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).toThrow();
  });
  it.each(['rls', 'forceRls', 'runtimePrivileges', 'permissions', 'owner', 'extra', 'missing'])('rejects new private table %s drift', (field) => {
    const before = baseline(), after = installed(before), key = String(plan.tables[0]);
    const value = get(after.tables, key);
    if (field === 'rls') value.rls = false;
    if (field === 'forceRls') value.forceRls = false;
    if (field === 'runtimePrivileges') value.runtimePrivileges.service_role = true;
    if (field === 'permissions') value.permissions.push({ ...ownerAcl, grantee: 'unexpected_role' });
    if (field === 'owner') value.owner = 'service_role';
    if (field === 'extra') after.tables['private.unknown'] = table();
    if (field === 'missing') delete after.tables[key];
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).toThrow();
  });
  it.each(['unknown', 'missing', 'condition', 'disabled', 'function', 'fk-extra', 'fk-missing', 'fk-rule', 'fk-target'])('rejects old-table trigger/FK addition %s drift', (kind) => {
    const before = baseline(), after = installed(before), key = 'public.audit_events.post_approval_issue_report_notification';
    if (kind === 'unknown') after.triggers['public.audit_events.unknown'] = { ...get(after.triggers, key), name: 'unknown' };
    if (kind === 'missing') delete after.triggers[key];
    if (kind === 'condition') get(after.triggers, key).when = null;
    if (kind === 'disabled') get(after.triggers, key).enabled = 'D';
    if (kind === 'function') get(after.triggers, key).function = 'private.unknown';
    const foreign = Object.entries(after.triggers).find(([, trigger]) => trigger.internal);
    const constraint = Object.values(after.constraints).find(value => value.kind === 'f');
    if (!foreign || !constraint) throw new Error('SYNTHETIC_FK_MISSING');
    if (kind === 'fk-extra') after.triggers['public.profiles.unknown'] = clone(foreign[1]);
    if (kind === 'fk-missing') delete after.triggers[foreign[0]];
    if (kind === 'fk-rule') constraint.onDelete = 'c';
    if (kind === 'fk-target') constraint.references = 'public.rooms';
    expect(() => assertPostApprovalUpgradeCatalog(before, after, plan)).toThrow();
  });
  it('rejects unknown/overloaded global callers even if an approved caller is missing and counts still match', () => {
    const before = baseline(), after = installed(before);
    const replaced = after.functions['public.get_room_board_projection(uuid)']; if (!replaced) throw new Error('SYNTHETIC_CALLER_MISSING');
    delete after.functions['public.get_room_board_projection(uuid)'];
    after.functions['public.unknown(uuid)'] = { ...replaced, name: 'public.unknown' };
    expect(() => assertPostApprovalUpgradeCallers(after.functions, 111)).toThrow();
    const duplicate = installed(before); duplicate.functions['public.get_room_board_projection(text)'] = clone(replaced);
    expect(() => assertPostApprovalUpgradeCallers(duplicate.functions, 111)).toThrow();
    expect(execFileSync).not.toHaveBeenCalled();
  });
});
