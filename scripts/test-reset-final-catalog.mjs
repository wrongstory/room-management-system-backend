/** #396: actual disposable schema + explicitly synthetic opaque FK rows.
 * No business-row reads, mutations, new reset, production connector or permit.
 * Run only inside the approved final Full DB job. Importing performs no DB/process I/O. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { fingerprint } from './db-validation-gate.mjs';
import { validateBaselineCheckpointEnvironment, validateBaselineCheckpointGate } from './test-migration-baseline-checkpoint.mjs';
import { readLocalResetValidationCatalog } from './read-reset-catalog.mjs';
import { validateResetCatalog } from './reset-catalog-contract.mjs';
import { RESET_ROW_RULE_FINGERPRINT } from './reset-row-policy.mjs';
import { createResetReadPlan } from '../src/modules/developer-reset/snapshot-read-plan.ts';
import { inspectResetProtectionPlan } from '../src/modules/developer-reset/reset-protection-plan.ts';
import { resetRelationGroups } from '../src/modules/developer-reset/reset-preview-groups.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const root = fileURLToPath(new URL('..', import.meta.url));
export const DEFERRED_RESET_RELATION = 'private.room_fixed_memo_revisions';
export const DEFERRED_TEST_PUSH = 'private.web_push_test_requests';
export const DEFERRED_ROOM_IMPORT_KEY = 'private.room_import_signing_key';
export const DEFERRED_PERFORMER_LEDGER = 'private.cleaning_performer_corrections';
export const DEFERRED_SUBMISSION_RELATIONS = Object.freeze([
  'private.submission_completions', 'private.submission_bonus_decisions', 'private.cleaning_revisions',
  'private.cleaning_revision_photos', 'private.submission_pay_adjustments',
]);
const deferredRelations = [DEFERRED_RESET_RELATION, DEFERRED_TEST_PUSH, DEFERRED_ROOM_IMPORT_KEY,
  DEFERRED_PERFORMER_LEDGER, ...DEFERRED_SUBMISSION_RELATIONS];
const phases = new Set(['INPUT', 'CATALOG_STRUCTURE', 'DEFERRED_STRUCTURE', 'FULL_CATALOG_BLOCK',
  'REVIEWED_PLAN', 'PHOTO_HOLD', 'NEGATIVE_FIXTURES', 'ENVIRONMENT', 'CHECKPOINT', 'CATALOG_READ', 'SOURCE_RECHECK']);
class FinalCatalogError extends Error {
  constructor(phase) { super('RESET_FINAL_CATALOG_REJECTED'); this.phase = phase; }
}
const reject = phase => { throw new FinalCatalogError(phase); };
export const formatFinalResetCatalogFailure = error =>
  `RESET_FINAL_CATALOG_REJECTED [${error instanceof FinalCatalogError && phases.has(error.phase) ? error.phase : 'UNKNOWN'}]`;

// A known, explicitly deferred policy is not permission to classify or delete its
// rows. Validate only the structural metadata catalog-v2 actually supplies.
function assertDeferredStructure(catalog) {
  const table = catalog.relations.find(row => row.name === DEFERRED_RESET_RELATION);
  assert.deepEqual(table, { name: DEFERRED_RESET_RELATION, kind: 'r', rls: true, forceRls: false,
    columns: [['room_id', 'uuid', false], ['revision', 'int8', false], ['memo', 'text', true],
      ['actor_profile_id', 'uuid', false], ['recorded_at', 'timestamptz', false]]
      .map(([name, type, nullable], i) => ({ name, position: i + 1, type: `pg_catalog.${type}`, nullable })),
    keys: [{ name: 'room_fixed_memo_revisions_pkey', columns: ['room_id', 'revision'], primary: true,
      valid: true, immediate: true, partial: false, expressions: false }] });
  assert.equal(catalog.foreignKeys.filter(fk => fk.target === DEFERRED_RESET_RELATION).length, 0);
  const outgoing = catalog.foreignKeys.filter(fk => fk.source === DEFERRED_RESET_RELATION);
  assert.equal(outgoing.length, 2);
  for (const [column, target, targetKey] of [['room_id', 'public.rooms', 'rooms_pkey'],
    ['actor_profile_id', 'public.profiles', 'profiles_pkey']]) {
    const fk = outgoing.find(row => row.name === `room_fixed_memo_revisions_${column}_fkey`);
    assert(fk);
    const { definition: _definition, ...structure } = fk;
    assert.deepEqual(structure, { source: DEFERRED_RESET_RELATION, target,
      name: `room_fixed_memo_revisions_${column}_fkey`, sourceColumns: [column], targetColumns: ['id'], targetKey,
      match: 's', onDelete: 'r', onUpdate: 'a', validated: true, deferrable: false, initiallyDeferred: false });
  }
  const triggers = catalog.triggers.filter(trigger => trigger.relation === DEFERRED_RESET_RELATION);
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0].name, 'room_fixed_memo_immutable');
  assert.equal(triggers[0].enabled, 'O');
  // Digests are bound by catalogFingerprint. Their syntax is already validated;
  // unknown digest values do not prove function body or trigger semantics.
  for (const field of ['definitionHash', 'functionHash']) assert(/^[a-f0-9]{32}$/u.test(triggers[0][field]));
}

// Test jobs may retain unresolved external effects. Keep them outside every
// reviewed reset plan while checking the exact installed queue shape.
function assertTestPushStructure(catalog) {
  const table = catalog.relations.find(row => row.name === DEFERRED_TEST_PUSH);
  const columns = [
    ['id', 'uuid'], ['profile_id', 'uuid'], ['subscription_id', 'uuid'], ['revision_id', 'uuid'],
    ['endpoint_digest', 'text'], ['requested_at', 'timestamptz'], ['status', 'text'],
    ['claim_digest', 'text', true], ['claimed_at', 'timestamptz', true],
    ['permitted_at', 'timestamptz', true], ['admission_id', 'uuid', true],
  ];
  assert.deepEqual(table, { name: DEFERRED_TEST_PUSH, kind: 'r', rls: true, forceRls: true,
    columns: columns.map(([name, type, nullable = false], i) =>
      ({ name, position: i + 1, type: `pg_catalog.${type}`, nullable })),
    keys: [{ name: 'web_push_test_requests_pkey', columns: ['id'], primary: true, valid: true,
      immediate: true, partial: false, expressions: false }] });
  assert.equal(catalog.foreignKeys.filter(fk => fk.target === DEFERRED_TEST_PUSH).length, 0);
  const edges = catalog.foreignKeys.filter(fk => fk.source === DEFERRED_TEST_PUSH);
  assert.equal(edges.length, 1);
  const { definition: _definition, ...edge } = edges[0];
  assert.deepEqual(edge, { source: DEFERRED_TEST_PUSH, target: 'public.profiles',
    name: 'web_push_test_requests_profile_id_fkey', sourceColumns: ['profile_id'], targetColumns: ['id'],
    targetKey: 'profiles_pkey', match: 's', onDelete: 'r', onUpdate: 'a', validated: true,
    deferrable: false, initiallyDeferred: false });
  assert.equal(catalog.triggers.filter(trigger => trigger.relation === DEFERRED_TEST_PUSH).length, 0);
}

// Inspect relation metadata only. No signing value enters the row classification or read plan.
function assertPerformerLedgerStructure(catalog) {
  const name = DEFERRED_PERFORMER_LEDGER;
  const table = catalog.relations.find(row => row.name === name);
  const columns = [['id','uuid'],['cleaning_target_id','uuid'],['assignment_id','uuid'],['attempt_id','uuid',true],
    ['submission_id','uuid',true],['previous_maid_id','uuid'],['new_maid_id','uuid'],['actor_id','uuid'],['reason','text'],
    ['revision','int8'],['created_at','timestamptz'],['stage','text'],['source_week','date'],['settlement_week','date'],
    ['previous_delta','int8'],['new_delta','int8']];
  assert.deepEqual(table,{name,kind:'r',rls:true,forceRls:true,columns:columns.map(([name,type,nullable=false],i) =>
    ({name,type:'pg_catalog.'+type,position:i+1,nullable})),keys:[{name:'cleaning_performer_corrections_pkey',columns:['id'],
      primary:true,valid:true,immediate:true,partial:false,expressions:false}]});
  const edges = catalog.foreignKeys.filter(fk => fk.source === name || fk.target === name);
  const refs = [['cleaning_target_id','cleaning_targets'],['assignment_id','cleaning_assignments'],['attempt_id','cleaning_attempts'],
    ['submission_id','cleaning_submissions'],['previous_maid_id','profiles'],['new_maid_id','profiles'],['actor_id','profiles']]
    .map(([column,target]) => [name,column,'public.'+target]);
  refs.push(['public.payroll_adjustments','performer_correction_id',name]);
  assert.equal(edges.length, refs.length);
  for (const [source,column,target] of refs) {
    const fk = edges.find(row => row.source === source && row.target === target && row.sourceColumns[0] === column);
    assert(fk);
    const {definition: _definition,...structure} = fk;
    assert.deepEqual(structure,{source,target,name:source.split('.')[1]+'_'+column+'_fkey',sourceColumns:[column],
      targetColumns:['id'],targetKey:target.split('.')[1]+'_pkey',match:'s',onDelete:'a',onUpdate:'a',validated:true,
      deferrable:false,initiallyDeferred:false});
  }
  const triggers = catalog.triggers.filter(trigger => trigger.relation === name);
  assert.deepEqual(triggers.map(t => [t.name,t.enabled]),[['cleaning_performer_corrections_immutable','O']]);
}

// #716 adds a connected set of append-only records. A partial installation,
// unknown inbound reference or missing upload guard is not a reviewed reset policy.
function assertSubmissionLedgerStructure(catalog) {
  const [completion, bonus, revision, photo, pay] = DEFERRED_SUBMISSION_RELATIONS;
  const ledgers = [
    [completion, ['submission_id'], [['submission_id', 'uuid'], ['completed_at', 'timestamptz']]],
    [bonus, ['submission_id'], [['submission_id', 'uuid'], ['amount', 'int4'], ['revision', 'int8'],
      ['decided_by', 'uuid'], ['decided_at', 'timestamptz']]],
    [revision, ['submission_id', 'revision'], [['submission_id', 'uuid'], ['revision', 'int8'],
      ['edited_by', 'uuid'], ['edited_at', 'timestamptz'], ['changes', 'jsonb']]],
    [photo, ['submission_id', 'revision', 'photo_version_id'], [['submission_id', 'uuid'], ['revision', 'int8'],
      ['photo_version_id', 'uuid'], ['display_order', 'int4']]],
    [pay, ['id'], [['id', 'uuid'], ['submission_id', 'uuid'], ['revision', 'int8'], ['pay_revision', 'int8'],
      ['kind', 'text'], ['previous_amount', 'int4'], ['current_amount', 'int4'], ['adjustment_id', 'uuid', true],
      ['reason', 'text'], ['decided_by', 'uuid'], ['decided_at', 'timestamptz']]],
  ];
  for (const [name, primaryColumns, columns] of ledgers) {
    const table = catalog.relations.find(row => row.name === name);
    const stem = name.split('.')[1];
    assert.deepEqual(table, { name, kind: 'r', rls: true, forceRls: false,
      columns: columns.map(([column, type, nullable = false], i) =>
        ({ name: column, position: i + 1, type: `pg_catalog.${type}`, nullable })),
      keys: [{ name: `${stem}_pkey`, columns: primaryColumns, primary: true,
        valid: true, immediate: true, partial: false, expressions: false }] });
    const triggers = catalog.triggers.filter(trigger => trigger.relation === name);
    const guard = name === pay ? 'submission_pay_append_only' : `${stem}_immutable`;
    assert.deepEqual(triggers.map(t => [t.name, t.enabled]), [[guard, 'O']]);
  }
  const edges = catalog.foreignKeys.filter(fk =>
    DEFERRED_SUBMISSION_RELATIONS.includes(fk.source) || DEFERRED_SUBMISSION_RELATIONS.includes(fk.target) ||
    (fk.source === 'public.inspection_decisions' && fk.sourceColumns.includes('decided_by')));
  const refs = [
    [completion, ['submission_id'], 'public.cleaning_submissions'],
    [bonus, ['submission_id'], completion, ['submission_id']], [bonus, ['decided_by'], 'public.profiles'],
    [revision, ['submission_id'], completion, ['submission_id']], [revision, ['edited_by'], 'public.profiles'],
    [photo, ['submission_id', 'revision'], revision, ['submission_id', 'revision']],
    [photo, ['photo_version_id'], 'private.attempt_photo_versions'],
    [pay, ['submission_id'], 'public.cleaning_submissions'], [pay, ['decided_by'], 'public.profiles'],
    [pay, ['adjustment_id'], 'public.payroll_adjustments'],
    ['public.inspection_decisions', ['decided_by'], 'public.profiles'],
  ];
  assert.equal(edges.length, refs.length);
  for (const [source, sourceColumns, target, targetColumns = ['id']] of refs) {
    const name = [source.split('.')[1], ...sourceColumns, 'fkey'].join('_');
    const fk = edges.find(row => row.source === source && row.name === name);
    assert(fk);
    const { definition: _definition, ...structure } = fk;
    assert.deepEqual(structure, { source, target, name, sourceColumns, targetColumns,
      targetKey: `${target.split('.')[1]}_pkey`, match: 's', onDelete: 'a', onUpdate: 'a',
      validated: true, deferrable: false, initiallyDeferred: false });
  }
  const inspection = catalog.relations.find(row => row.name === 'public.inspection_decisions');
  const actor = inspection.columns.find(row => row.name === 'decided_by');
  assert(actor?.type === 'pg_catalog.uuid' && actor.nullable);
  const upload = catalog.triggers.find(row => row.relation === 'private.photo_upload_acceptances' &&
    row.name === 'zzz_cleaning_revision_upload');
  assert.equal(upload?.enabled, 'O');
}

function assertRoomImportKeyStructure(catalog) {
  const table = catalog.relations.find(row => row.name === DEFERRED_ROOM_IMPORT_KEY);
  assert.deepEqual(table, { name: DEFERRED_ROOM_IMPORT_KEY, kind: 'r', rls: true, forceRls: true,
    columns: [
      { name: 'singleton', position: 1, type: 'pg_catalog.bool', nullable: false },
      { name: 'key_bytes', position: 2, type: 'pg_catalog.bytea', nullable: false },
    ],
    keys: [{ name: 'room_import_signing_key_pkey', columns: ['singleton'], primary: true, valid: true,
      immediate: true, partial: false, expressions: false }] });
  assert(!catalog.foreignKeys.some(fk => fk.source === DEFERRED_ROOM_IMPORT_KEY || fk.target === DEFERRED_ROOM_IMPORT_KEY));
  assert(!catalog.triggers.some(trigger => trigger.relation === DEFERRED_ROOM_IMPORT_KEY));
}

function syntheticFixture(catalog, binding) {
  const relations = [...catalog.relations, ...catalog.boundaryRelations].map(table => table.name);
  const token = name => sha(`final-catalog-synthetic-row:${name}`);
  const rows = relations.map(relation => ({ relation, key: token(relation), disposition: 'remove',
    references: catalog.foreignKeys.filter(fk => fk.source === relation)
      .map(fk => ({ constraint: fk.name, targetKey: token(fk.target) })) }));
  const fullBinding = { ...binding, contentFingerprint: sha('synthetic-content'), snapshotId: sha('synthetic-snapshot') };
  return { binding: fullBinding,
    selection: { binding: { ...fullBinding }, templateSelection: 'CURRENT_PUBLISHED',
      requestFingerprint: sha('synthetic-request'), reviewPlanFingerprint: null },
    referenceCapture: { catalogFingerprint: binding.catalogFingerprint, snapshotCatalogFingerprint: binding.catalogFingerprint,
      complete: true, relations, relationRowCounts: relations.map(relation => ({ relation, count: 1 })),
      foreignKeys: catalog.foreignKeys.map(({ source, target, name }) => ({ source, target, name })), rows } };
}

/** Pure exercise. Supplying a catalog is NOT proof that it came from a DB.
 * Graph rows are invented opaque identities, not inserted/collected SQL rows.
 * Existing builder, codecs, logical references and live RPC tests remain separate. */
export function inspectFinalResetCatalog(input, sourceCommit) {
  let phase = 'INPUT';
  try {
    assert(/^[a-f0-9]{40}$/u.test(sourceCommit));
    phase = 'CATALOG_STRUCTURE';
    const { catalog: fullCatalog, catalogFingerprint } = validateResetCatalog(input);
    const fullRelations = [...fullCatalog.relations, ...fullCatalog.boundaryRelations].map(table => table.name);
    const reviewedNames = [...Object.values(resetRelationGroups).flat(), 'auth.users'].sort();
    const deferredNames = new Set(deferredRelations.filter(name => fullRelations.includes(name)));
    const hasSubmissionLedger = DEFERRED_SUBMISSION_RELATIONS.some(name => deferredNames.has(name));
    const deferred = deferredNames.size > 0;
    assert.deepEqual([...fullRelations].sort(), [...reviewedNames, ...deferredNames].sort());
    const fullBinding = { projectRef: 'a'.repeat(20), sourceCommit, catalogFingerprint,
      classificationFingerprint: RESET_ROW_RULE_FINGERPRINT };
    if (deferred) {
      phase = 'DEFERRED_STRUCTURE';
      if (deferredNames.has(DEFERRED_RESET_RELATION)) assertDeferredStructure(fullCatalog);
      if (deferredNames.has(DEFERRED_TEST_PUSH)) assertTestPushStructure(fullCatalog);
      if (deferredNames.has(DEFERRED_ROOM_IMPORT_KEY)) assertRoomImportKeyStructure(fullCatalog);
      if (deferredNames.has(DEFERRED_PERFORMER_LEDGER)) assertPerformerLedgerStructure(fullCatalog);
      if (hasSubmissionLedger) assertSubmissionLedgerStructure(fullCatalog);
      phase = 'FULL_CATALOG_BLOCK';
      assert.throws(() => createResetReadPlan(fullCatalog, fullBinding), /^Error: RESET_READ_PLAN_REJECTED$/u);
      const blocked = inspectResetProtectionPlan(syntheticFixture(fullCatalog, fullBinding));
      assert.equal(blocked.manifestPrepared, false);
      assert.deepEqual(blocked.blockers, ['RESET_PROTECTION_RELATION_COVERAGE_INCOMPLETE']);
      assert.equal(blocked.executionEnabled, false);
      assert.equal(blocked.completeResetCoverage, false);
    }

    // The full source catalog remains bound above and MUST remain blocked for
    // #551, #622, #632, #657 and #716. This separately bound projection exercises only previously reviewed
    // relations, never pretends that the deferred ledger was compiled or cleared.
    phase = 'REVIEWED_PLAN';
    const { catalog, catalogFingerprint: reviewedCatalogFingerprint } = validateResetCatalog({ ...fullCatalog,
      relations: fullCatalog.relations.filter(table => !deferredNames.has(table.name)),
      foreignKeys: fullCatalog.foreignKeys.filter(fk => !deferredNames.has(fk.source) && fk.target !== DEFERRED_PERFORMER_LEDGER),
      triggers: fullCatalog.triggers.filter(trigger => !deferredNames.has(trigger.relation)) });
    assert.equal(catalogFingerprint === reviewedCatalogFingerprint, !deferred);
    const binding = { projectRef: 'a'.repeat(20), sourceCommit, catalogFingerprint: reviewedCatalogFingerprint,
      classificationFingerprint: RESET_ROW_RULE_FINGERPRINT };
    const plan = createResetReadPlan(catalog, binding);
    const relations = [...catalog.relations, ...catalog.boundaryRelations].map(table => table.name);
    assert.deepEqual([...relations].sort(), [...Object.values(resetRelationGroups).flat(), 'auth.users'].sort());
    assert.equal(plan.statements.length, relations.length);
    assert.deepEqual(plan.expected.relations.find(table => table.relation === 'auth.users').columns,
      [{ name: 'id', pgType: 'pg_catalog.uuid' }]);

    // One invented row per inventoried relation; all inventoried FK edges point
    // to that relation's invented row. This stresses cycles/shared/composite FK
    // identity coverage without claiming valid SQL values or an actual row census.
    const fixture = syntheticFixture(catalog, binding);

    // Require the *installed* FK graph to connect photo evidence through the
    // attempt/actor to Auth. Inventing a 4-table stand-in must no longer suffice.
    phase = 'PHOTO_HOLD';
    const reachable = new Set(['private.attempt_photo_versions']);
    for (const relation of reachable) for (const fk of catalog.foreignKeys.filter(fk => fk.source === relation)) reachable.add(fk.target);
    for (const relation of ['public.cleaning_attempts', 'public.profiles', 'auth.users']) assert(reachable.has(relation));
    const protectedResult = inspectResetProtectionPlan(fixture);
    assert.equal(protectedResult.manifestPrepared, true);
    assert(protectedResult.blockers.includes('RESET_PROTECTION_PRESERVATION_CONFLICT'));
    assert.equal(protectedResult.selectionBinding, 'CAPTURE_INTENT_ONLY');
    for (const relation of ['private.attempt_photo_versions', 'public.cleaning_attempts', 'public.profiles', 'auth.users']) {
      const counts = protectedResult.relations.find(row => row.relation === relation);
      assert.equal(counts.requiredByPreservation, 1);
      assert.equal(counts.preservationConflicts, 1);
    }
    for (const flag of ['executionEnabled', 'executionGranted', 'liveDatabaseVerified', 'completeResetCoverage',
      'backupVerified', 'restoreVerified', 'reservationBackupAcceptedAsResetProof']) assert.equal(protectedResult[flag], false);
    assert(protectedResult.domains.every(domain => domain.backup === 'NOT_OBSERVED' && domain.restore === 'NOT_OBSERVED'));

    phase = 'NEGATIVE_FIXTURES';
    const empty = structuredClone(fixture);
    empty.referenceCapture.rows = [];
    empty.referenceCapture.relationRowCounts.forEach(row => { row.count = 0; });
    const emptyResult = inspectResetProtectionPlan(empty);
    assert.equal(emptyResult.manifestPrepared, true);
    assert.equal(emptyResult.backupVerified, false);
    assert.equal(emptyResult.restoreVerified, false);

    const missing = structuredClone(fixture); missing.referenceCapture.relations.pop();
    assert.equal(inspectResetProtectionPlan(missing).manifestPrepared, false);
    const mixed = structuredClone(fixture); mixed.selection.binding.snapshotId = sha('different-snapshot');
    assert.equal(inspectResetProtectionPlan(mixed).manifestPrepared, false);
    const edge = structuredClone(fixture);
    edge.referenceCapture.rows.find(row => row.references.length).references.pop();
    assert.equal(inspectResetProtectionPlan(edge).manifestPrepared, false);
    const parent = structuredClone(fixture);
    parent.referenceCapture.rows = parent.referenceCapture.rows.filter(row => row.relation !== 'auth.users');
    parent.referenceCapture.relationRowCounts.find(row => row.relation === 'auth.users').count = 0;
    assert.equal(inspectResetProtectionPlan(parent).manifestPrepared, false);
    return { format: 'reset-final-catalog-exercise-v1', sourceCommit, catalogFingerprint,
      relationCount: fullRelations.length, foreignKeyCount: fullCatalog.foreignKeys.length,
      reviewedCatalogFingerprint, reviewedRelationCount: relations.length, reviewedForeignKeyCount: catalog.foreignKeys.length,
      deferredRelationCount: deferredNames.size, compiledScope: 'REVIEWED_RESET_RELATIONS_ONLY',
      fullCatalogReadPlan: hasSubmissionLedger ? 'BLOCKED_UNCLASSIFIED_SUBMISSION_LEDGERS'
        : deferredNames.has(DEFERRED_PERFORMER_LEDGER) ? 'BLOCKED_UNCLASSIFIED_PERFORMER_LEDGER'
        : deferredNames.has(DEFERRED_ROOM_IMPORT_KEY) ? 'BLOCKED_UNCLASSIFIED_ROOM_IMPORT_KEY'
        : deferredNames.has(DEFERRED_TEST_PUSH) ? 'BLOCKED_UNCLASSIFIED_TEST_PUSH'
        : deferred ? 'BLOCKED_UNCLASSIFIED_551' : 'COMPILED_NOT_EXECUTED',
      fullCatalogProtectionPlan: deferred ? 'BLOCKED_RELATION_COVERAGE' : 'SYNTHETIC_ONLY',
      triggerSemantics: 'NOT_PROVEN_BY_CATALOG',
      compiledStatements: plan.statements.length, compiledPlanSha256: sha(JSON.stringify(plan)), cases: 6,
      rows: 'SYNTHETIC_ONLY', liveCatalogObserved: false, sqlReadPlanExecuted: false,
      liveDatabaseVerified: false, completeResetCoverage: false, executionEnabled: false,
      backupVerified: false, restoreVerified: false };
  } catch { return reject(phase); }
}

export function runFinalResetCatalog({ env = process.env, args = process.argv.slice(2), platform = process.platform,
  read = readFileSync, list = readdirSync, execute = execFileSync, readCatalog = readLocalResetValidationCatalog } = {}) {
  let phase = 'ENVIRONMENT';
  try {
    assert(args.length === 0 && platform === 'linux');
    validateBaselineCheckpointEnvironment(env, list(root), list(join(root, 'supabase')));
    const git = (...argv) => execute('git', argv, { cwd: root, env, encoding: 'utf8', timeout: 10_000,
      maxBuffer: 16 * 1024 * 1024, shell: false, windowsHide: true });
    const head = git('rev-parse', 'HEAD').trim(), tree = git('ls-tree', '-r', '-z', 'HEAD');
    const gate = validateBaselineCheckpointGate({ env, event: JSON.parse(read(env.GITHUB_EVENT_PATH, 'utf8')),
      head, inputFingerprint: fingerprint(tree) });
    assert(git('diff', '--name-only', 'HEAD').trim() === '');
    phase = 'CHECKPOINT';
    const baseline = JSON.parse(read(join(root, '.tmp/baseline122-oracle.json'), 'utf8'));
    assert(baseline.format === 'baseline122-local-oracle-v1' && baseline.head === head &&
      baseline.inputFingerprint === gate.inputFingerprint && baseline.runId === gate.runId &&
      baseline.runAttempt === gate.runAttempt && baseline.exactFinalHistoryIdentitiesObserved === true);
    phase = 'CATALOG_READ';
    const result = inspectFinalResetCatalog(readCatalog({ env, args: [] }), head);
    phase = 'CATALOG_STRUCTURE';
    // This final source includes every listed deferred relation. The historical reviewed-only fixture
    // remains testable, but cannot stand in for the installed current source.
    assert.equal(result.deferredRelationCount, deferredRelations.length);
    phase = 'SOURCE_RECHECK';
    assert(git('rev-parse', 'HEAD').trim() === head && git('diff', '--name-only', 'HEAD').trim() === '');
    return { ...result, liveCatalogObserved: true, inputFingerprint: gate.inputFingerprint,
      runId: gate.runId, runAttempt: gate.runAttempt, executionApprovalVerified: false };
  } catch (error) {
    if (error instanceof FinalCatalogError) throw error;
    return reject(phase);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(runFinalResetCatalog())); }
  catch (error) { console.error(formatFinalResetCatalogFailure(error)); process.exitCode = 1; }
}
