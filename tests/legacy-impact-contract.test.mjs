import { expect, it } from 'vitest';
import { assertLegacyImpactRows, impactMetadataKeys } from '../scripts/lib/legacy-impact-contract.mjs';

const fixture = () => ({ committableDrafts: [{ assignmentId: 'a', version: 1 }],
  blockedDrafts: [{ assignmentId: 'b', reason: 'blocked' }],
  remainingUnassignedTargets: [{ assignmentId: null, targetId: 'c' }] });
const upgraded = before => Object.fromEntries(Object.entries(before).map(([key, rows]) =>
  [key, rows.map(row => ({ ...row, ...Object.fromEntries(impactMetadataKeys.map(k => [k, null])),
    recleanAssignmentBlockReason: null,
    ...(row.assignmentId ? { instructionMemo: null } : {}) }))]));
it('accepts exact additive metadata, null memo and null rework reason without mutating observations', () => {
  const before = fixture(), after = upgraded(before), saved = structuredClone(after);
  assertLegacyImpactRows(before, after);
  expect(after).toEqual(saved);
});
for (const collection of Object.keys(fixture())) {
  for (const mutation of ['old-value', 'unknown-key', 'removed-field', 'count', 'memo', 'rework-value', 'rework-missing']) {
    it(`rejects ${collection} ${mutation} without exposing row values`, () => {
      const before = fixture(), after = upgraded(before), row = after[collection][0];
      if (mutation === 'old-value') row.assignmentId = 'PRIVATE_VALUE';
      if (mutation === 'unknown-key') row.unexpected = 'PRIVATE_VALUE';
      if (mutation === 'removed-field') delete row.assignmentId;
      if (mutation === 'count') after[collection].pop();
      if (mutation === 'memo') row.instructionMemo = 'PRIVATE_VALUE';
      if (mutation === 'rework-value') row.recleanAssignmentBlockReason = 'PRIVATE_VALUE';
      if (mutation === 'rework-missing') delete row.recleanAssignmentBlockReason;
      expect(() => assertLegacyImpactRows(before, after)).toThrow(/^LEGACY_IMPACT_/);
      try { assertLegacyImpactRows(before, after); } catch (error) {
        expect(error.message).not.toContain('PRIVATE_VALUE');
      }
    });
  }
}
it('rejects missing assigned memo and even null memo on unassigned rows', () => {
  const before = fixture(), after = upgraded(before);
  delete after.committableDrafts[0].instructionMemo;
  expect(() => assertLegacyImpactRows(before, after)).toThrow(/MEMO_NULL/);
  after.committableDrafts[0].instructionMemo = null;
  after.remainingUnassignedTargets[0].instructionMemo = null;
  expect(() => assertLegacyImpactRows(before, after)).toThrow(/UNASSIGNED_MEMO/);
});

const metadataBaseline = () => {
  const before = upgraded(fixture());
  for (const rows of Object.values(before)) for (const row of rows) {
    delete row.instructionMemo;
    delete row.recleanAssignmentBlockReason;
    row.feeSnapshot = 12000;
    row.roomTypeSnapshot = { name: 'historical', nested: { value: 1 } };
  }
  return { ...before, impactFingerprint: 'historical-fingerprint', otherContract: { version: 3 } };
};
const upgradedMetadataBaseline = before => ({ ...structuredClone(before), ...Object.fromEntries(
  ['committableDrafts', 'blockedDrafts', 'remainingUnassignedTargets'].map(key => [key,
    before[key].map(row => ({ ...structuredClone(row), recleanAssignmentBlockReason: null,
      ...(row.assignmentId ? { instructionMemo: null } : {}) }))])) });
it('baseline94 preserves metadata and headers with an assigned NULL memo and a NULL rework reason', () => {
  const before = metadataBaseline();
  assertLegacyImpactRows(before, upgradedMetadataBaseline(before), { baselineHasMetadata: true });
});
it('baseline94 rejects a non-null rework reason even if all older metadata matches', () => {
  const before = metadataBaseline(), after = upgradedMetadataBaseline(before);
  after.committableDrafts[0].recleanAssignmentBlockReason = 'RECLEAN_WINDOW_NOT_AVAILABLE';
  expect(() => assertLegacyImpactRows(before, after, { baselineHasMetadata: true })).toThrow(/RECLEAN_REASON_NULL/);
});
for (const collection of Object.keys(fixture())) {
  for (const mutation of ['metadata-value', 'metadata-missing', 'metadata-nested']) {
    it(`baseline94 rejects ${collection} ${mutation}`, () => {
      const before = metadataBaseline(), after = upgradedMetadataBaseline(before), row = after[collection][0];
      if (mutation === 'metadata-value') row.feeSnapshot++;
      if (mutation === 'metadata-missing') delete row.cleaningKind;
      if (mutation === 'metadata-nested') row.roomTypeSnapshot.nested.value++;
      expect(() => assertLegacyImpactRows(before, after, { baselineHasMetadata: true })).toThrow(/ORIGINAL_FIELDS/);
    });
  }
}
for (const mutation of ['fingerprint', 'top-value', 'top-missing', 'top-added']) {
  it(`baseline94 rejects ${mutation}`, () => {
    const before = metadataBaseline(), after = upgradedMetadataBaseline(before);
    if (mutation === 'fingerprint') after.impactFingerprint = 'changed';
    if (mutation === 'top-value') after.otherContract.version++;
    if (mutation === 'top-missing') delete after.otherContract;
    if (mutation === 'top-added') after.unexpected = null;
    expect(() => assertLegacyImpactRows(before, after, { baselineHasMetadata: true })).toThrow(/TOP_LEVEL_FIELDS/);
  });
}
