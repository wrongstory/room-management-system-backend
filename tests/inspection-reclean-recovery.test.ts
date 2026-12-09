import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  recleanRecoveryArgs,
  recleanRecoveryFailure,
  recleanRecoveryHashInput,
  recleanRecoveryProjection,
} from '../src/modules/assignments/reclean-recovery.js';

const target = '92000000-0000-4000-8000-000000000001';
const replacement = '92000000-0000-4000-8000-000000000002';
const approvedInput = { action: 'replace_unavailable', expectedAssignmentVersion: 1, reasonCode: 'MAID_DEPARTED' };

describe('inspection reclean recovery API contract', () => {
  it('requires the replacement reason and validates the exact compare-and-swap input', () => {
    expect(recleanRecoveryArgs(approvedInput, target, target, target)).toMatchObject({
      p_expected_assignment_version: 1, p_reason_code: 'MAID_DEPARTED', p_action: 'replace_unavailable',
    });
    for (const input of [
      {},
      { ...approvedInput, reasonCode: null },
      { ...approvedInput, expectedAssignmentVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...approvedInput, maidProfileId: replacement },
      { ...approvedInput, action: 'resume_original' },
    ]) expect(recleanRecoveryArgs(input, target, target, target)).toBeNull();
  });

  it('keeps the same request identity when the authorized admin signs in again', () => {
    const original = recleanRecoveryArgs(approvedInput, target, target, target);
    const renewed = recleanRecoveryArgs(approvedInput, target, target, replacement);
    expect(original?.p_session_id).not.toBe(renewed?.p_session_id);
    if (!original || !renewed) throw new Error('Expected valid recovery arguments');
    expect(recleanRecoveryHashInput(original)).toEqual(recleanRecoveryHashInput(renewed));
  });

  it('accepts only the matching target, action and schedule in the replacement result', () => {
    const args = recleanRecoveryArgs(approvedInput, target, target, target);
    expect(args).not.toBeNull();
    if (!args) return;
    const recovery = {
      action: approvedInput.action,
      cleaningTargetId: target,
      replacementTargetId: replacement,
      targetAssignmentVersion: 1,
      availableFrom: '2026-12-09T10:00:00Z',
      dueAt: '2026-12-10T10:00:00Z',
    };
    expect(recleanRecoveryProjection({ ...recovery, internal: 'private' }, args)).toEqual(recovery);
    expect(recleanRecoveryProjection({ ...recovery, dueAt: recovery.availableFrom }, args)).toBeNull();
    expect(recleanRecoveryProjection({ ...recovery, replacementTargetId: null }, args)).toBeNull();
    expect(recleanRecoveryFailure('RECLEAN_WINDOW_NOT_AVAILABLE').slice(0, 2)).toEqual([409, 'RECLEAN_WINDOW_NOT_AVAILABLE']);
  });
});

describe('assigned reclean cancellation SQL', () => {
  it('patches a single resolver fallback and audit dispatch branch with valid SQL', async () => {
    const sql = (file: string) => readFileSync(new URL(`../supabase/${file}`, import.meta.url), 'utf8');
    const migration = sql('migrations/20261209142818_inspection_reclean_assigned_replacement.sql');
    for (const [anchor, definition] of [
      ['  return private.notification_resolution_before_inspection_reclean_recovery(',
        sql('migrations/20261209141100_inspection_reclean_recovery.sql')],
      ["  elsif new.event_type='reservation.changed' then",
        sql('migrations/20260911015919_notification_catalog_grouping_writers.sql')],
    ] as const) {
      expect(migration).toContain(anchor);
      expect(definition.split(anchor)).toHaveLength(2);
    }
    const { parse } = createRequire(import.meta.url)('@pgsql/parser/v17');
    expect((await parse(migration)).stmts).toHaveLength(2);
    const fixture = sql('tests/submission_inspection_reclean.sql')
      .replace(/^\\[^\n]*/gm, '')
      .replace(/ \\gset$/gm, ';');
    expect((await parse(fixture)).stmts.length).toBeGreaterThan(0);
  });
});
