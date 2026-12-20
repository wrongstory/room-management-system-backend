import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { DEFERRED_RESET_RELATION, DEFERRED_TEST_PUSH, DEFERRED_ROOM_IMPORT_KEY, DEFERRED_PERFORMER_LEDGER,
  DEFERRED_SUBMISSION_RELATIONS, formatFinalResetCatalogFailure, inspectFinalResetCatalog, runFinalResetCatalog } from '../scripts/test-reset-final-catalog.mjs';
import { fingerprint } from '../scripts/db-validation-gate.mjs';
import { RESET_RELATION_NAMES } from '../scripts/reset-relation-classification.mjs';
import { RESET_ROW_RULE_FINGERPRINT, resetRowDispositionExpression } from '../scripts/reset-row-policy.mjs';
import { validateResetCatalog } from '../scripts/reset-catalog-contract.mjs';
import { createResetReadPlan } from '../src/modules/developer-reset/snapshot-read-plan.ts';

// Explicitly synthetic metadata; never presented as an installed schema.
function catalog() {
  const table = name => {
    const fields = new Set(['id', ...[...resetRowDispositionExpression(name, 'r').matchAll(/\br\.([a-z_][a-z0-9_]*)/g)].map(match => match[1])]);
    if (name === 'public.profiles') { fields.add('auth_user_id'); fields.add('role'); }
    return { name, kind: 'r', rls: true, forceRls: false,
      columns: [...fields].map((field, i) => ({ name: field, position: i + 1, type: 'pg_catalog.uuid', nullable: false })),
      keys: [{ name: `${name.split('.')[1]}_pkey`, columns: ['id'], primary: true, valid: true,
        immediate: true, partial: false, expressions: false }] };
  };
  const relations = RESET_RELATION_NAMES.map(table), boundaryRelations = [table('auth.users')];
  const foreignKeys = [
    ['private.attempt_photo_versions', 'public.cleaning_attempts'],
    ['public.cleaning_attempts', 'public.profiles'], ['public.profiles', 'auth.users'],
  ].map(([source, target], i) => ({ source, target, name: `synthetic_fk_${i}`, definition: 'synthetic fixture only',
    sourceColumns: ['id'], targetColumns: ['id'], targetKey: `${target.split('.')[1]}_pkey`,
    match: 's', onDelete: 'a', onUpdate: 'a', validated: true, deferrable: false, initiallyDeferred: false }));
  return { format: 'reset-catalog-v2', readOnly: true, relations, boundaryRelations, foreignKeys, triggers: [] };
}
function currentCatalog() {
  const c = catalog();
  c.relations.push({ name: 'private.room_fixed_memo_revisions', kind: 'r', rls: true, forceRls: false,
    columns: [
      { name: 'room_id', position: 1, type: 'pg_catalog.uuid', nullable: false },
      { name: 'revision', position: 2, type: 'pg_catalog.int8', nullable: false },
      { name: 'memo', position: 3, type: 'pg_catalog.text', nullable: true },
      { name: 'actor_profile_id', position: 4, type: 'pg_catalog.uuid', nullable: false },
      { name: 'recorded_at', position: 5, type: 'pg_catalog.timestamptz', nullable: false },
    ],
    keys: [{ name: 'room_fixed_memo_revisions_pkey', columns: ['room_id', 'revision'], primary: true,
      valid: true, immediate: true, partial: false, expressions: false }] });
  c.foreignKeys.push(...[['room_id', 'public.rooms'], ['actor_profile_id', 'public.profiles']].map(([column, target]) => ({
    source: 'private.room_fixed_memo_revisions', target, name: `room_fixed_memo_revisions_${column}_fkey`,
    definition: `FOREIGN KEY (${column}) REFERENCES ${target}(id) ON DELETE RESTRICT`, sourceColumns: [column],
    targetColumns: ['id'], targetKey: `${target.split('.')[1]}_pkey`, match: 's', onDelete: 'r', onUpdate: 'a',
    validated: true, deferrable: false, initiallyDeferred: false,
  })));
  c.triggers.push({ relation: 'private.room_fixed_memo_revisions', name: 'room_fixed_memo_immutable', enabled: 'O',
    definitionHash: 'a'.repeat(32), functionHash: 'b'.repeat(32) });
  return c;
}
function catalogWithTestPush() {
  const c = currentCatalog();
  c.relations.push({ name: DEFERRED_TEST_PUSH, kind: 'r', rls: true, forceRls: true,
    columns: ['id','profile_id','subscription_id','revision_id','endpoint_digest','requested_at','status',
      'claim_digest','claimed_at','permitted_at','admission_id'].map((name,i) => ({
        name, position: i + 1, nullable: i >= 7,
        type: 'pg_catalog.' + (name.endsWith('_at') ? 'timestamptz' : name === 'id' || name.endsWith('_id') ? 'uuid' : 'text'),
      })),
    keys: [{ name: 'web_push_test_requests_pkey', columns: ['id'], primary: true, valid: true,
      immediate: true, partial: false, expressions: false }] });
  c.foreignKeys.push({ source: DEFERRED_TEST_PUSH, target: 'public.profiles', name: 'web_push_test_requests_profile_id_fkey',
    definition: 'FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE RESTRICT',
    sourceColumns: ['profile_id'], targetColumns: ['id'], targetKey: 'profiles_pkey', match: 's',
    onDelete: 'r', onUpdate: 'a', validated: true, deferrable: false, initiallyDeferred: false });
  return c;
}
function catalogWithRoomImportKey() {
  const c = catalogWithTestPush();
  c.relations.push({ name: DEFERRED_ROOM_IMPORT_KEY, kind: 'r', rls: true, forceRls: true,
    columns: [
      { name: 'singleton', position: 1, type: 'pg_catalog.bool', nullable: false },
      { name: 'key_bytes', position: 2, type: 'pg_catalog.bytea', nullable: false },
    ],
    keys: [{ name: 'room_import_signing_key_pkey', columns: ['singleton'], primary: true, valid: true,
      immediate: true, partial: false, expressions: false }] });
  return c;
}
function catalogWithPerformerLedger() {
  const c = catalogWithRoomImportKey(), name = DEFERRED_PERFORMER_LEDGER;
  const columns = ['id','cleaning_target_id','assignment_id','attempt_id','submission_id','previous_maid_id','new_maid_id','actor_id',
    'reason','revision','created_at','stage','source_week','settlement_week','previous_delta','new_delta'];
  const types = {reason:'text',revision:'int8',created_at:'timestamptz',stage:'text',source_week:'date',settlement_week:'date',
    previous_delta:'int8',new_delta:'int8'};
  c.relations.push({name,kind:'r',rls:true,forceRls:true,columns:columns.map((col,i)=>({name:col,position:i+1,
    type:'pg_catalog.'+(types[col] ?? 'uuid'),nullable:['attempt_id','submission_id'].includes(col)})),
    keys:[{name:'cleaning_performer_corrections_pkey',columns:['id'],primary:true,valid:true,immediate:true,partial:false,expressions:false}]});
  const pay = c.relations.find(r=>r.name==='public.payroll_adjustments');
  pay.columns.push({name:'performer_correction_id',position:pay.columns.length+1,type:'pg_catalog.uuid',nullable:true});
  for (const [i,target] of ['cleaning_targets','cleaning_assignments','cleaning_attempts','cleaning_submissions','profiles','profiles','profiles',name].entries()) {
    const incoming=target===name, source=incoming?pay.name:name, to=incoming?name:'public.'+target;
    const column=incoming?'performer_correction_id':columns[i+1];
    c.foreignKeys.push({source,target:to,name:source.split('.')[1]+'_'+column+'_fkey',definition:'synthetic correction edge',
      sourceColumns:[column],targetColumns:['id'],targetKey:to.split('.')[1]+'_pkey',match:'s',onDelete:'a',onUpdate:'a',
      validated:true,deferrable:false,initiallyDeferred:false});
  }
  c.triggers.push({...c.triggers[0],relation:name,name:'cleaning_performer_corrections_immutable'});
  return c;
}
function catalogWithSubmissionLedgers() {
  const c = catalogWithPerformerLedger();
  const types = { completed_at: 'timestamptz', decided_at: 'timestamptz', edited_at: 'timestamptz',
    revision: 'int8', pay_revision: 'int8', changes: 'jsonb', amount: 'int4', display_order: 'int4',
    previous_amount: 'int4', current_amount: 'int4', kind: 'text', reason: 'text' };
  const add = (table, fields, keyCount, guard = `${table}_immutable`) => {
    const name = `private.${table}`;
    c.relations.push({ name, kind: 'r', rls: true, forceRls: false,
      columns: fields.map((column, i) => ({ name: column, position: i + 1,
        type: `pg_catalog.${types[column] ?? 'uuid'}`, nullable: column === 'adjustment_id' })),
      keys: [{ name: `${table}_pkey`, columns: fields.slice(0, keyCount), primary: true, valid: true,
        immediate: true, partial: false, expressions: false }] });
    c.triggers.push({ ...c.triggers[0], relation: name, name: guard });
    return name;
  };
  const completion = add('submission_completions', ['submission_id', 'completed_at'], 1);
  const bonus = add('submission_bonus_decisions', ['submission_id', 'amount', 'revision', 'decided_by', 'decided_at'], 1);
  const revision = add('cleaning_revisions', ['submission_id', 'revision', 'edited_by', 'edited_at', 'changes'], 2);
  const photo = add('cleaning_revision_photos', ['submission_id', 'revision', 'photo_version_id', 'display_order'], 3);
  const pay = add('submission_pay_adjustments', ['id', 'submission_id', 'revision', 'pay_revision', 'kind',
    'previous_amount', 'current_amount', 'adjustment_id', 'reason', 'decided_by', 'decided_at'], 1, 'submission_pay_append_only');
  const link = (source, target, ...sourceColumns) => {
    const key = c.relations.find(r => r.name === target).keys.find(k => k.primary);
    c.foreignKeys.push({ ...c.foreignKeys[0], source, target, sourceColumns, targetColumns: [...key.columns],
      targetKey: key.name, name: `${source.split('.')[1]}_${sourceColumns.join('_')}_fkey` });
  };
  for (const source of [completion, pay]) link(source, 'public.cleaning_submissions', 'submission_id');
  for (const source of [bonus, revision]) link(source, completion, 'submission_id');
  for (const source of [bonus, pay]) link(source, 'public.profiles', 'decided_by');
  link(revision, 'public.profiles', 'edited_by');
  link(photo, 'private.attempt_photo_versions', 'photo_version_id');
  link(photo, revision, 'submission_id', 'revision');
  link(pay, 'public.payroll_adjustments', 'adjustment_id');
  const inspection = c.relations.find(r => r.name === 'public.inspection_decisions');
  inspection.columns.push({ name: 'decided_by', position: inspection.columns.length + 1, type: 'pg_catalog.uuid', nullable: true });
  link(inspection.name, 'public.profiles', 'decided_by');
  c.triggers.push({ ...c.triggers[0], relation: 'private.photo_upload_acceptances', name: 'zzz_cleaning_revision_upload' });
  return c;
}
const head = 'a'.repeat(40);
function runner() {
  const tree = `100644 blob ${'b'.repeat(40)}\tpackage.json\0`, repository = 'wrongstory/room-management-system-backend';
  const env = { GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW: 'quality', RMS_FINAL_DB_GATE_MODE: 'full',
    GITHUB_REPOSITORY: repository, GITHUB_SHA: head, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: 'synthetic-event.json', RMS_FINAL_DB_INPUT_SHA256: fingerprint(tree) };
  const event = { pull_request: { base: { ref: 'main', repo: { full_name: repository } },
    head: { ref: 'release/v1.0.0', repo: { full_name: repository } } } };
  const baseline = { format: 'baseline122-local-oracle-v1', head, inputFingerprint: fingerprint(tree),
    runId: '123', runAttempt: '1', exactFinalHistoryIdentitiesObserved: true };
  const readCatalog = vi.fn(() => catalogWithSubmissionLedgers()), execute = vi.fn((_program, args) => args[0] === 'rev-parse' ? head : args[0] === 'ls-tree' ? tree : '');
  const read = vi.fn(path => JSON.stringify(path === env.GITHUB_EVENT_PATH ? event : baseline));
  return { env, event, baseline, deps: { env, args: [], platform: 'linux', read, list: () => [], execute, readCatalog } };
}
describe('#396 final installed-catalog harness, DB-free unit tests', () => {
  it('compiles the complete relation inventory and exercises HOLD without granting execution or backup proof', () => {
    const result = inspectFinalResetCatalog(catalog(), head);
    expect(result).toMatchObject({ relationCount: RESET_RELATION_NAMES.length + 1, foreignKeyCount: 3,
      compiledStatements: RESET_RELATION_NAMES.length + 1, cases: 6, rows: 'SYNTHETIC_ONLY', liveCatalogObserved: false,
      sqlReadPlanExecuted: false, liveDatabaseVerified: false, completeResetCoverage: false, executionEnabled: false,
      backupVerified: false, restoreVerified: false });
    expect(JSON.stringify(result)).not.toContain('synthetic_fk');
  });
  it.each(['missing-relation', 'unknown-relation', 'missing-photo-path', 'unsafe-key', 'unvalidated-fk'])
    ('rejects unsupported or incomplete %s instead of a partial PASS', kind => {
      const c = catalog();
      if (kind === 'missing-relation') c.relations = c.relations.filter(row => row.name !== 'public.rooms');
      if (kind === 'unknown-relation') { const row = structuredClone(c.relations[0]); row.name = 'private.unreviewed'; c.relations.push(row); }
      if (kind === 'missing-photo-path') c.foreignKeys.shift();
      if (kind === 'unsafe-key') c.relations[0].keys[0].partial = true;
      if (kind === 'unvalidated-fk') c.foreignKeys[0].validated = false;
      expect(() => inspectFinalResetCatalog(c, head)).toThrow(/^RESET_FINAL_CATALOG_REJECTED$/);
    });
  it('projects only Auth id from richer metadata without executing the generated reads', () => {
    const c = catalog();
    c.boundaryRelations[0].columns.push({ name: 'synthetic_secret', position: 2, type: 'pg_catalog.text', nullable: true });
    expect(inspectFinalResetCatalog(c, head).sqlReadPlanExecuted).toBe(false);
  });
  it('captures the standalone payroll adjustment lineage without changing the reset disposition', () => {
    const c = catalog();
    const name = 'public.payroll_adjustments';
    const ledger = c.relations.find(table => table.name === name);
    for (const [column, type] of [['root_earning_id', 'uuid'], ['manual_addition_id', 'uuid'],
      ['manual_week_start', 'date'], ['manual_reason', 'text']]) {
      ledger.columns.push({ name: column, position: ledger.columns.length + 1, type: 'pg_catalog.' + type, nullable: true });
    }
    const fk = 'payroll_adjustments_manual_addition_id_fkey';
    c.foreignKeys.push({ ...c.foreignKeys[0], source: name, target: name, name: fk, onDelete: 'r',
      sourceColumns: ['manual_addition_id'], targetColumns: ['id'], targetKey: ledger.keys[0].name });
    const plan = createResetReadPlan(c, { projectRef: 'a'.repeat(20), sourceCommit: head,
      catalogFingerprint: validateResetCatalog(c).catalogFingerprint, classificationFingerprint: RESET_ROW_RULE_FINGERPRINT });
    const statement = plan.statements.find(row => row.relation === name);
    expect(statement.rowsSql).toContain(fk);
    expect(statement.rowsSql).toContain('r."manual_addition_id" IS NULL');
    expect(inspectFinalResetCatalog(c, head)).toMatchObject({ sqlReadPlanExecuted: false, executionEnabled: false });
  });
  it('preserves full-catalog rejection for #551 and binds the reviewed HOLD exercise separately', () => {
    const c = currentCatalog(), validated = validateResetCatalog(c);
    expect(resetRowDispositionExpression(DEFERRED_RESET_RELATION, 'r')).toBeNull();
    expect(() => createResetReadPlan(c, { projectRef: 'a'.repeat(20), sourceCommit: head,
      catalogFingerprint: validated.catalogFingerprint, classificationFingerprint: RESET_ROW_RULE_FINGERPRINT }))
      .toThrow(/^RESET_READ_PLAN_REJECTED$/);
    const result = inspectFinalResetCatalog(c, head), prior = inspectFinalResetCatalog(catalog(), head);
    expect(result).toMatchObject({ catalogFingerprint: validated.catalogFingerprint,
      relationCount: RESET_RELATION_NAMES.length + 2, foreignKeyCount: 5,
      reviewedRelationCount: RESET_RELATION_NAMES.length + 1, reviewedForeignKeyCount: 3,
      deferredRelationCount: 1, compiledStatements: RESET_RELATION_NAMES.length + 1,
      compiledScope: 'REVIEWED_RESET_RELATIONS_ONLY', fullCatalogReadPlan: 'BLOCKED_UNCLASSIFIED_551',
      fullCatalogProtectionPlan: 'BLOCKED_RELATION_COVERAGE', triggerSemantics: 'NOT_PROVEN_BY_CATALOG',
      cases: 6, sqlReadPlanExecuted: false, executionEnabled: false, completeResetCoverage: false,
      liveDatabaseVerified: false, backupVerified: false, restoreVerified: false });
    expect(result.reviewedCatalogFingerprint).toBe(prior.catalogFingerprint);
    expect(result.catalogFingerprint).not.toBe(result.reviewedCatalogFingerprint);
    expect(result.compiledPlanSha256).toBe(prior.compiledPlanSha256);
    expect(JSON.stringify(result)).not.toContain('room_fixed_memo');
  });
  it('keeps the #622 queue outside the reviewed reset graph and rejects shape changes', () => {
    const c = catalogWithTestPush();
    expect(resetRowDispositionExpression(DEFERRED_TEST_PUSH, 'r')).toBeNull();
    expect(inspectFinalResetCatalog(c, head)).toMatchObject({ deferredRelationCount: 2, executionEnabled: false,
      fullCatalogReadPlan: 'BLOCKED_UNCLASSIFIED_TEST_PUSH', fullCatalogProtectionPlan: 'BLOCKED_RELATION_COVERAGE' });
    c.relations.find(row => row.name === DEFERRED_TEST_PUSH).forceRls = false;
    expect(() => inspectFinalResetCatalog(c, head)).toThrow(/^RESET_FINAL_CATALOG_REJECTED$/);
  });
  it('retains the performer ledger and its inbound payroll reference outside executable reset coverage', () => {
    const c=catalogWithPerformerLedger();
    expect(inspectFinalResetCatalog(c,head)).toMatchObject({deferredRelationCount:4,executionEnabled:false,
      fullCatalogReadPlan:'BLOCKED_UNCLASSIFIED_PERFORMER_LEDGER'});
    c.foreignKeys.find(fk=>fk.target===DEFERRED_PERFORMER_LEDGER).onDelete='c';
    expect(()=>inspectFinalResetCatalog(c,head)).toThrow('RESET_FINAL_CATALOG_REJECTED');
  });
  it('binds all #716 records but keeps them unclassified and outside the reviewed read plan', () => {
    const c = catalogWithSubmissionLedgers();
    for (const name of DEFERRED_SUBMISSION_RELATIONS) expect(resetRowDispositionExpression(name, 'r')).toBeNull();
    const result = inspectFinalResetCatalog(c, head);
    expect(result).toMatchObject({ deferredRelationCount: 9, fullCatalogReadPlan: 'BLOCKED_UNCLASSIFIED_SUBMISSION_LEDGERS',
      fullCatalogProtectionPlan: 'BLOCKED_RELATION_COVERAGE', compiledScope: 'REVIEWED_RESET_RELATIONS_ONLY',
      reviewedRelationCount: RESET_RELATION_NAMES.length + 1, reviewedForeignKeyCount: 4,
      compiledStatements: RESET_RELATION_NAMES.length + 1, sqlReadPlanExecuted: false,
      completeResetCoverage: false, executionEnabled: false });
    c.triggers.find(t => t.relation === 'private.cleaning_revision_photos').functionHash = 'c'.repeat(32);
    const changed = inspectFinalResetCatalog(c, head);
    expect(changed.catalogFingerprint).not.toBe(result.catalogFingerprint);
    expect(changed.reviewedCatalogFingerprint).toBe(result.reviewedCatalogFingerprint);
    expect(changed.compiledPlanSha256).toBe(result.compiledPlanSha256);
  });
  it.each(['missing-table', 'rls', 'nullable', 'pk-order', 'missing-edge', 'composite-fk', 'pay-cascade',
    'inbound', 'disabled-trigger', 'unreviewed-trigger', 'actor', 'actor-fk', 'upload'])('rejects #716 drift: %s', kind => {
    const c = catalogWithSubmissionLedgers();
    const table = name => c.relations.find(r => r.name === name);
    const photo = 'private.cleaning_revision_photos', pay = 'private.submission_pay_adjustments';
    if (kind === 'missing-table') {
      c.relations = c.relations.filter(r => r.name !== pay);
      c.foreignKeys = c.foreignKeys.filter(fk => fk.source !== pay);
      c.triggers = c.triggers.filter(t => t.relation !== pay);
    }
    if (kind === 'rls') table('private.submission_completions').rls = false;
    if (kind === 'nullable') table(pay).columns.find(col => col.name === 'adjustment_id').nullable = false;
    if (kind === 'pk-order') table(photo).keys[0].columns.reverse();
    if (kind === 'missing-edge') c.foreignKeys = c.foreignKeys.filter(fk => fk.source !== 'private.submission_bonus_decisions');
    if (kind === 'composite-fk') c.foreignKeys.find(fk => fk.source === photo && fk.sourceColumns.length === 2).sourceColumns.reverse();
    if (kind === 'pay-cascade') c.foreignKeys.find(fk => fk.target === 'public.payroll_adjustments').onDelete = 'c';
    if (kind === 'inbound') c.foreignKeys.push({ ...c.foreignKeys[0], source: 'public.rooms', target: pay,
      name: 'unreviewed_adjustment_fk', targetKey: 'submission_pay_adjustments_pkey' });
    if (kind === 'disabled-trigger') c.triggers.find(t => t.relation === 'private.cleaning_revisions').enabled = 'D';
    if (kind === 'unreviewed-trigger') c.triggers.push({ ...c.triggers[0], relation: pay, name: 'unreviewed' });
    if (kind === 'actor') table('public.inspection_decisions').columns.find(col => col.name === 'decided_by').nullable = false;
    if (kind === 'actor-fk') c.foreignKeys = c.foreignKeys.filter(fk => fk.source !== 'public.inspection_decisions');
    if (kind === 'upload') c.triggers = c.triggers.filter(t => t.name !== 'zzz_cleaning_revision_upload');
    expect(() => validateResetCatalog(c)).not.toThrow();
    expect(() => inspectFinalResetCatalog(c, head)).toThrow('RESET_FINAL_CATALOG_REJECTED');
  });
  it('keeps the #632 signing key out of every compiled read or removal plan', () => {
    const result = inspectFinalResetCatalog(catalogWithRoomImportKey(), head);
    const previous = inspectFinalResetCatalog(catalogWithTestPush(), head);
    expect(resetRowDispositionExpression(DEFERRED_ROOM_IMPORT_KEY, 'r')).toBeNull();
    expect(result).toMatchObject({ deferredRelationCount: 3, executionEnabled: false, sqlReadPlanExecuted: false,
      fullCatalogReadPlan: 'BLOCKED_UNCLASSIFIED_ROOM_IMPORT_KEY', fullCatalogProtectionPlan: 'BLOCKED_RELATION_COVERAGE',
      reviewedCatalogFingerprint: previous.reviewedCatalogFingerprint, compiledPlanSha256: previous.compiledPlanSha256 });
    expect(result.catalogFingerprint).not.toBe(previous.catalogFingerprint);
    expect(JSON.stringify(result)).not.toContain('key_bytes');
  });
  it.each(['type','nullable','pk','rls','force','trigger','foreign-key'])('rejects #632 relation metadata drift: %s', kind => {
    const c = catalogWithRoomImportKey(), key = c.relations.find(row => row.name === DEFERRED_ROOM_IMPORT_KEY);
    if (kind === 'type') key.columns[1].type = 'pg_catalog.text';
    if (kind === 'nullable') key.columns[1].nullable = true;
    if (kind === 'pk') key.keys[0].columns = ['key_bytes'];
    if (kind === 'rls') key.rls = false;
    if (kind === 'force') key.forceRls = false;
    if (kind === 'trigger') c.triggers.push({ ...c.triggers[0], relation: DEFERRED_ROOM_IMPORT_KEY, name: 'unexpected' });
    if (kind === 'foreign-key') c.foreignKeys.push({ ...c.foreignKeys[0], source: DEFERRED_ROOM_IMPORT_KEY,
      sourceColumns: ['singleton'], target: DEFERRED_ROOM_IMPORT_KEY, targetColumns: ['singleton'],
      targetKey: key.keys[0].name, name: 'unexpected_self_fk' });
    expect(() => inspectFinalResetCatalog(c, head)).toThrow(/^RESET_FINAL_CATALOG_REJECTED$/);
  });
  it('binds observed trigger digests without pretending that opaque digests prove immutability', () => {
    const c = currentCatalog(), before = inspectFinalResetCatalog(c, head);
    c.triggers[0].functionHash = 'c'.repeat(32);
    const after = inspectFinalResetCatalog(c, head);
    expect(after.catalogFingerprint).not.toBe(before.catalogFingerprint);
    expect(after.reviewedCatalogFingerprint).toBe(before.reviewedCatalogFingerprint);
    expect(after.triggerSemantics).toBe('NOT_PROVEN_BY_CATALOG');
  });
  it.each(['columns', 'type', 'nullability', 'pk-order', 'pk-name', 'rls', 'force-rls', 'extra-key',
    'missing-fk', 'fk-action', 'fk-target', 'fk-column', 'fk-deferrable', 'missing-trigger', 'extra-trigger',
    'disabled-trigger', 'renamed-trigger', 'invalid-digest', 'inbound-fk', 'unknown-relation', 'missing-reviewed-relation',
    'photo-path', 'reviewed-key', 'reviewed-fk'])('still rejects #551 or reviewed-scope drift: %s', kind => {
    const c = currentCatalog(), memo = c.relations.find(row => row.name === DEFERRED_RESET_RELATION);
    const fk = c.foreignKeys.find(row => row.source === DEFERRED_RESET_RELATION);
    if (kind === 'columns') memo.columns.push({ name: 'extra', position: 6, type: 'pg_catalog.text', nullable: true });
    if (kind === 'type') memo.columns[1].type = 'pg_catalog.int4';
    if (kind === 'nullability') memo.columns[2].nullable = false;
    if (kind === 'pk-order') memo.keys[0].columns.reverse();
    if (kind === 'pk-name') memo.keys[0].name = 'unreviewed_pkey';
    if (kind === 'rls') memo.rls = false;
    if (kind === 'force-rls') memo.forceRls = true;
    if (kind === 'extra-key') memo.keys.push({ ...memo.keys[0], name: 'extra_key', primary: false });
    if (kind === 'missing-fk') c.foreignKeys.pop();
    if (kind === 'fk-action') fk.onDelete = 'c';
    if (kind === 'fk-target') { fk.target = 'public.profiles'; fk.targetKey = 'profiles_pkey'; }
    if (kind === 'fk-column') fk.sourceColumns = ['actor_profile_id'];
    if (kind === 'fk-deferrable') fk.deferrable = true;
    if (kind === 'missing-trigger') c.triggers = [];
    if (kind === 'extra-trigger') c.triggers.push({ ...c.triggers[0], name: 'unreviewed_trigger' });
    if (kind === 'disabled-trigger') c.triggers[0].enabled = 'D';
    if (kind === 'renamed-trigger') c.triggers[0].name = 'different_guard';
    if (kind === 'invalid-digest') c.triggers[0].functionHash = 'not-a-digest';
    if (kind === 'inbound-fk') {
      c.relations.find(row => row.name === 'public.rooms').columns.push({ name: 'memo_revision', position: 2,
        type: 'pg_catalog.int8', nullable: true });
      c.foreignKeys.push({ ...fk, source: 'public.rooms', target: DEFERRED_RESET_RELATION,
        name: 'unexpected_memo_fk', sourceColumns: ['id', 'memo_revision'], targetColumns: ['room_id', 'revision'],
        targetKey: 'room_fixed_memo_revisions_pkey' });
      expect(() => validateResetCatalog(c)).not.toThrow();
    }
    if (kind === 'unknown-relation') { const row = structuredClone(c.relations[0]); row.name = 'private.unreviewed'; c.relations.push(row); }
    if (kind === 'missing-reviewed-relation') c.relations = c.relations.filter(row => row.name !== 'private.developer_operation_events');
    if (kind === 'photo-path') c.foreignKeys.shift();
    if (kind === 'reviewed-key') c.relations[0].keys[0].partial = true;
    if (kind === 'reviewed-fk') c.foreignKeys[0].validated = false;
    expect(() => inspectFinalResetCatalog(c, head)).toThrow(/^RESET_FINAL_CATALOG_REJECTED$/);
  });
  it('compares PostgreSQL-parsed migration table declarations with explicit reviewed and deferred inventories', async () => {
    const { parse } = createRequire(import.meta.url)('@pgsql/parser/v17');
    const directory = new URL('../supabase/migrations/', import.meta.url), names = [];
    for (const file of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
      const parsed = await parse(readFileSync(new URL(file, directory), 'utf8'));
      for (const { stmt } of parsed.stmts) {
        // Existing migrations have no table removal/rename/CTAS. Requiring an
        // explicit review for any such source change avoids a stale net inventory.
        expect(stmt.DropStmt?.removeType).not.toBe('OBJECT_TABLE');
        expect(stmt.RenameStmt?.renameType).not.toBe('OBJECT_TABLE');
        expect(stmt.CreateTableAsStmt).toBeUndefined();
        expect(stmt.CreateForeignTableStmt).toBeUndefined();
        const relation = stmt.CreateStmt?.relation;
        if (relation && ['public', 'private'].includes(relation.schemaname)) {
          expect(relation.relpersistence).toBe('p');
          names.push(`${relation.schemaname}.${relation.relname}`);
        }
      }
    }
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual([...RESET_RELATION_NAMES, DEFERRED_RESET_RELATION, DEFERRED_TEST_PUSH, DEFERRED_ROOM_IMPORT_KEY,
      DEFERRED_PERFORMER_LEDGER, ...DEFERRED_SUBMISSION_RELATIONS].sort());
  }, 30_000);
  it('only labels catalog observation after the exact final CI gate and current-run checkpoint', () => {
    const f = runner(), result = runFinalResetCatalog(f.deps);
    expect(f.deps.readCatalog).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ liveCatalogObserved: true, rows: 'SYNTHETIC_ONLY', executionApprovalVerified: false });
    expect(f.deps.execute.mock.calls.every(([program]) => program === 'git')).toBe(true);
  });
  it.each(['feature', 'foreign-run', 'fingerprint', 'dirty', 'target-env', 'no-checkpoint', 'args', 'windows'])
    ('rejects %s before any catalog connection', kind => {
      const f = runner();
      if (kind === 'feature') { f.event.pull_request.base.ref = 'dev'; f.event.pull_request.head.ref = 'codex/test'; }
      if (kind === 'foreign-run') f.baseline.runId = '456';
      if (kind === 'fingerprint') f.env.RMS_FINAL_DB_INPUT_SHA256 = '0'.repeat(64);
      if (kind === 'dirty') f.deps.execute = (_p, args) => args[0] === 'diff' ? 'changed.sql' : args[0] === 'rev-parse' ? head : `100644 blob ${'b'.repeat(40)}\tpackage.json\0`;
      if (kind === 'target-env') f.env.PGHOST = 'synthetic-remote-host';
      if (kind === 'no-checkpoint') f.baseline.exactFinalHistoryIdentitiesObserved = false;
      if (kind === 'args') f.deps.args = ['--target=synthetic'];
      if (kind === 'windows') f.deps.platform = 'win32';
      expect(() => runFinalResetCatalog(f.deps)).toThrow(/^RESET_FINAL_CATALOG_REJECTED$/);
      expect(f.deps.readCatalog).not.toHaveBeenCalled();
    });
  it('sanitizes native/catalog failures and leaves success unavailable', () => {
    const f = runner(); f.deps.readCatalog = () => { throw new Error('synthetic-private-detail'); };
    expect(() => runFinalResetCatalog(f.deps)).toThrow(/^RESET_FINAL_CATALOG_REJECTED$/);
  });
  it.each([catalogWithTestPush, catalogWithPerformerLedger])('requires all current deferred tables after %s', prior => {
    const f = runner(); f.deps.readCatalog = prior;
    expect(() => runFinalResetCatalog(f.deps)).toThrow(/^RESET_FINAL_CATALOG_REJECTED$/);
  });
  it.each([
    ['ENVIRONMENT', f => { f.deps.args = ['untrusted-secret']; }],
    ['CHECKPOINT', f => { f.baseline.runId = '456'; }],
    ['CATALOG_READ', f => { f.deps.readCatalog = () => { throw new Error('raw-db-secret'); }; }],
    ['DEFERRED_STRUCTURE', f => { f.deps.readCatalog = () => { const c = currentCatalog(); c.triggers[0].enabled = 'D'; return c; }; }],
    ['PHOTO_HOLD', f => { f.deps.readCatalog = () => { const c = currentCatalog(); c.foreignKeys.shift(); return c; }; }],
  ])('exposes only fixed failure phase %s, without native or caller detail', (phase, mutate) => {
    const f = runner(); mutate(f);
    try { runFinalResetCatalog(f.deps); throw new Error('unexpected success'); }
    catch (error) { expect(formatFinalResetCatalogFailure(error)).toBe(`RESET_FINAL_CATALOG_REJECTED [${phase}]`); }
  });
  it('does not reflect forged error properties through diagnostic formatting', () => {
    expect(formatFinalResetCatalogFailure(Object.assign(new Error('private detail'), { phase: 'raw-env' })))
      .toBe('RESET_FINAL_CATALOG_REJECTED [UNKNOWN]');
  });
  it('runs only in the full gate after the exact source checkpoint, before later resets', () => {
    const workflow = readFileSync(new URL('../.github/workflows/quality.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    expect(workflow).toMatch(/Exercise installed reset catalog[\s\S]*?if: steps\.db_gate\.outputs\.full == 'true'[\s\S]*?run: npm run db:test:reset-final-catalog/u);
    expect(workflow.indexOf('run: node scripts/test-migration-baseline-checkpoint.mjs')).toBeLessThan(workflow.indexOf('run: npm run db:test:reset-final-catalog'));
    expect(workflow.indexOf('run: npm run db:test:reset-final-catalog')).toBeLessThan(workflow.indexOf('run: npm run db:test\n'));
  });
});
