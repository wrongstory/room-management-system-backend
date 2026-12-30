import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { validatePostApprovalUpgradeSource } from '../scripts/test-post-approval-room-issue-upgrade.mjs';
import { APPROVED_ALL_PUSH_FAMILIES, APPROVED_AVAILABILITY_NOTIFICATION_ROWS, APPROVED_PERFORMER_NOTIFICATION_ROW as performer, APPROVED_INSPECTION_RECOVERY_NOTIFICATION_ROWS as recoveryRows, APPROVED_UPGRADE_NOTIFICATION_CATALOG_ROW as addition, assertUpgradeNotificationCatalog, assertCumulativeNotificationCatalog,
  upgradeHistorySnapshotSql } from '../scripts/lib/upgrade-notification-catalog-compatibility.mjs';

const old = [{ event_family: 'existing.family', category: 'existing-category', preserved: { value: 1 } }];
const installed = () => structuredClone([...old, addition]);
describe('historical upgrade notification catalog compatibility', () => {
  const cumulativeBefore = () => [...old, ...APPROVED_ALL_PUSH_FAMILIES.map(event_family => ({
    event_family, push_eligible: false, requires_action: false, recipient_capability: 'same-recipient',
    deep_link_kind: 'same-link', preserved: { value: 1 },
  }))];
  const cumulativeAfter = () => [...cumulativeBefore().map(row => APPROVED_ALL_PUSH_FAMILIES.includes(row.event_family)
    ? { ...row, push_eligible: true } : row), addition, ...APPROVED_AVAILABILITY_NOTIFICATION_ROWS];
  it('checks56/73 baseline rows directly while allowing their later additive families', () => {
    expect(() => assertCumulativeNotificationCatalog(cumulativeBefore(), cumulativeAfter().reverse(), 152)).not.toThrow();
    for (const count of [78, 94, 111, 151]) {
      expect(() => assertCumulativeNotificationCatalog(cumulativeBefore(), [...cumulativeBefore(), addition], count)).not.toThrow();
      expect(() => assertCumulativeNotificationCatalog(cumulativeBefore(), cumulativeAfter(), count)).toThrow();
    }
  });
  it.each(['push_eligible', 'requires_action', 'recipient_capability', 'deep_link_kind', 'preserved'])(
    'rejects every unexpected cumulative baseline %s change', key => {
      for (const family of APPROVED_ALL_PUSH_FAMILIES) {
        const after = cumulativeAfter().map(row => row.event_family === family ? { ...row, [key]: 'unreviewed' } : row);
        expect(() => assertCumulativeNotificationCatalog(cumulativeBefore(), after, 152)).toThrow();
      }
    });
  it('rejects lost/duplicated old rows, incomplete flag changes and invalid cumulative baselines', () => {
    const before = cumulativeBefore(), after = cumulativeAfter();
    for (const row of before) {
      expect(() => assertCumulativeNotificationCatalog(before, after.filter(item => item.event_family !== row.event_family), 152)).toThrow();
      expect(() => assertCumulativeNotificationCatalog(before, [...after, row], 152)).toThrow();
    }
    for (const invalidBefore of [[], before.slice(0, -1), [...before, before[0]],
      before.map(row => row.event_family === APPROVED_ALL_PUSH_FAMILIES[0] ? { ...row, push_eligible: true } : row)]) {
      expect(() => assertCumulativeNotificationCatalog(invalidBefore, after, 152)).toThrow();
    }
    expect(() => assertCumulativeNotificationCatalog(before.filter(row => row.event_family !== APPROVED_ALL_PUSH_FAMILIES[0]), after, 152)).toThrow();
    expect(() => assertCumulativeNotificationCatalog(before, before, 152)).toThrow();
    expect(() => assertCumulativeNotificationCatalog(before, after.map(row => row.event_family === old[0]?.event_family
      ? { ...row, push_eligible: true } : row), 152)).toThrow();
    for (const count of [77, 173, 152.5, Number.NaN]) {
      expect(() => assertCumulativeNotificationCatalog(before, after, count)).toThrow();
    }
  });
  it('checks the exact performer notification at 170 and rejects unreviewed heads', () => {
    const before = cumulativeBefore(), baseline = cumulativeAfter(), after = [...baseline, performer];
    for (const validate of [assertUpgradeNotificationCatalog, assertCumulativeNotificationCatalog]) {
      for (const count of [167, 168, 169]) {
        expect(() => validate(before, baseline, count)).not.toThrow();
        expect(() => validate(before, after, count)).toThrow();
      }
      expect(() => validate(before, after, 170)).not.toThrow();
      expect(() => validate(before, baseline, 170)).toThrow();
      expect(() => validate(before, [...after, performer], 170)).toThrow();
      for (const key of Object.keys(performer)) {
        expect(() => validate(before, [...baseline, { ...performer, [key]: 'unexpected' }], 170)).toThrow();
      }
      expect(() => validate(before, after, 171)).not.toThrow();
      expect(() => validate(before, after, 172)).not.toThrow();
      expect(() => validate(before, after, 173)).not.toThrow();
      expect(() => validate(before, after, 174)).not.toThrow();
      expect(() => validate(before, after, 175)).not.toThrow();
      expect(() => validate(before, after, 176)).not.toThrow();
      expect(() => validate(before, after, 177)).toThrow();
    }
    const shape = [{ table: 'private.notification_event_catalog', columns: Object.keys(performer) }];
    expect(upgradeHistorySnapshotSql(shape, 169, true)).not.toContain('payroll.performer_corrected');
    expect(upgradeHistorySnapshotSql(shape, 170, true)).toContain("t.event_family<>'payroll.performer_corrected'");
  });
  it('allows only the exact recovery families after migration177 without changing old catalog rows', () => {
    const migrationSource = readFileSync(new URL(
      '../supabase/migrations/20261209141100_inspection_reclean_recovery.sql', import.meta.url), 'utf8');
    const catalogInsert = migrationSource.match(
      /insert into private\.notification_event_catalog\([^)]*\)\s*values([^;]+);/u)?.[1];
    const pushPolicy = readFileSync(new URL(
      '../supabase/migrations/20261106010813_all_notification_device_push.sql', import.meta.url), 'utf8');
    expect(pushPolicy).toContain('constraint notification_all_families_push_eligible check (push_eligible)');
    for (const row of recoveryRows) {
      expect(row.push_eligible).toBe(true);
      const tuple = [
        `'${row.event_family}'`, `'${row.category}'`, `'${row.source_entity_kind}'`,
        `'${row.recipient_capability}'`, String(row.requires_action), 'true', `'${row.resolver_kind}'`,
        `'${row.deep_link_kind}'`, `'${row.group_family}'`, `'${row.group_scope_kind}'`,
      ];
      expect(catalogInsert?.replace(/\s/g, '')).toContain(`(${tuple.join(',')})`);
    }
    const before = cumulativeBefore(), prior = [...cumulativeAfter(), performer], after = [...prior, ...recoveryRows];
    for (const validate of [assertUpgradeNotificationCatalog, assertCumulativeNotificationCatalog]) {
      expect(() => validate(before, after, 176)).toThrow();
      for (const count of [177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194, 195, 196]) {
        expect(() => validate(before, after, count)).not.toThrow();
        expect(() => validate(before, prior, count)).toThrow();
        for (const row of recoveryRows) {
          expect(() => validate(before, after.filter(item => item.event_family !== row.event_family), count)).toThrow();
          for (const key of Object.keys(row)) {
            expect(() => validate(before, after.map(item => item.event_family === row.event_family
              ? { ...item, [key]: 'unexpected' } : item), count)).toThrow();
          }
        }
      }
      expect(() => validate(before, after, 197)).toThrow();
    }
    const shape = [{ table: 'private.notification_event_catalog', columns: Object.keys(performer) }];
    const beforeDigest = upgradeHistorySnapshotSql(shape, 176, true);
    const afterDigest = upgradeHistorySnapshotSql(shape, 177, true);
    for (const { event_family } of recoveryRows) {
      expect(beforeDigest).not.toContain(event_family);
      expect(afterDigest).toContain(`t.event_family<>'${event_family}'`);
    }
    expect(afterDigest).toContain('jsonb_agg(to_jsonb(c) order by c.event_family)');
  });
  it('permits only the complete approved111 addition with every original whole row intact', () => {
    expect(() => assertUpgradeNotificationCatalog(old, installed(), 111)).not.toThrow();
    expect(() => assertUpgradeNotificationCatalog(old, installed().reverse(), 111)).not.toThrow();
    for (let count = 95; count <= 110; count++) {
      expect(() => assertUpgradeNotificationCatalog(old, structuredClone(old), count)).not.toThrow();
      expect(() => assertUpgradeNotificationCatalog(old, installed(), count)).toThrow();
    }
  });
  it.each(Object.keys(addition))('rejects altered approved metadata %s', key => {
    const after = installed();
    (after[1] as Record<string, unknown>)[key] = 'unapproved';
    expect(() => assertUpgradeNotificationCatalog(old, after, 111)).toThrow();
  });
  it('rejects unknown additions, old-row changes, removals and duplicate families', () => {
    for (const after of [old, [...installed(), { event_family: 'unknown' }], [addition],
      [...installed(), addition], [{ ...old[0], preserved: { value: 2 } }, addition],
      [...old, { ...addition, extra: true }]]) {
      expect(() => assertUpgradeNotificationCatalog(old, after, 111)).toThrow();
    }
    expect(() => assertUpgradeNotificationCatalog(installed(), installed(), 111)).toThrow();
    for (const count of [94, 153, 111.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => assertUpgradeNotificationCatalog(old, installed(), count)).toThrow();
    }
  });
  it.each([113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150])('preserves the exact catalog and digest contract at reviewed migration %i', count => {
    expect(() => assertUpgradeNotificationCatalog(old, installed(), count)).not.toThrow();
    for (const key of Object.keys(addition)) {
      const after = installed();
      (after[1] as Record<string, unknown>)[key] = 'unapproved';
      expect(() => assertUpgradeNotificationCatalog(old, after, count)).toThrow();
    }
    for (const after of [old, [addition], [...installed(), { event_family: 'unknown' }],
      [...installed(), addition], [{ ...old[0], preserved: { value: 2 } }, addition],
      [...old, { ...addition, extra: true }]]) {
      expect(() => assertUpgradeNotificationCatalog(old, after, count)).toThrow();
    }
    const shape = [{ table: 'public.notifications', columns: ['id', 'payload'] },
      { table: 'private.notification_event_catalog', columns: Object.keys(addition) }];
    for (const exclude of [false, true]) {
      expect(upgradeHistorySnapshotSql(shape, count, exclude)).toBe(upgradeHistorySnapshotSql(shape, 111, exclude));
    }
  });
  it('permits only the exact three151 availability families and preserves all prior rows', () => {
    const after = [...installed(), ...APPROVED_AVAILABILITY_NOTIFICATION_ROWS];
    expect(() => assertUpgradeNotificationCatalog(old, after, 151)).not.toThrow();
    expect(() => assertUpgradeNotificationCatalog(old, after, 150)).toThrow();
    for (const row of APPROVED_AVAILABILITY_NOTIFICATION_ROWS) {
      expect(() => assertUpgradeNotificationCatalog(old, after.filter(item => item !== row), 151)).toThrow();
      for (const key of Object.keys(row)) {
        expect(() => assertUpgradeNotificationCatalog(old, after.map(item => item === row ? {...row, [key]: 'unreviewed'} : item), 151)).toThrow();
      }
    }
    const shape = [{table: 'private.notification_event_catalog', columns: Object.keys(addition)}];
    const sql = upgradeHistorySnapshotSql(shape, 151, true);
    for (const row of APPROVED_AVAILABILITY_NOTIFICATION_ROWS) expect(sql).toContain(`t.event_family<>'${row.event_family}'`);
    expect(sql).not.toContain('like');
  });
  it('permits only sixteen false-to-true push flags at152 while retaining all other metadata', () => {
    const before = [...old, ...APPROVED_ALL_PUSH_FAMILIES.map(event_family => ({event_family, push_eligible:false, requires_action:false, preserved:'unchanged'}))];
    const after = [...before.map(row => 'push_eligible' in row ? {...row,push_eligible:true} : row), addition, ...APPROVED_AVAILABILITY_NOTIFICATION_ROWS];
    expect(() => assertUpgradeNotificationCatalog(before, after, 152)).not.toThrow();
    for (const key of ['push_eligible','requires_action','preserved']) {
      expect(() => assertUpgradeNotificationCatalog(before, after.map((row,i) => i===1 ? {...row,[key]:'unreviewed'} : row), 152)).toThrow();
    }
    expect(() => assertUpgradeNotificationCatalog(before, [...after,{event_family:'extra'}], 152)).toThrow();
    expect(() => assertUpgradeNotificationCatalog(before, after, 151)).toThrow();
    const sql=upgradeHistorySnapshotSql([{table:'private.notification_event_catalog',columns:Object.keys(addition)}],152,true);
    expect(sql).toContain("jsonb_build_object('push_eligible',false)");
    for(const family of APPROVED_ALL_PUSH_FAMILIES)expect(sql).toContain("'"+family+"'");
  });
  it('accepts the actual source-reviewed manifest before constructing any DB snapshot', () => {
    const directory = new URL('../supabase/migrations/', import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL('../supabase/migration-manifest.dev.json', import.meta.url), 'utf8'));
    const entries = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.name.endsWith('.sql'))
      .map(entry => ({ file: entry.name, isFile: entry.isFile(), isSymbolicLink: entry.isSymbolicLink(),
        raw: readFileSync(new URL(entry.name, directory)) }));
    validatePostApprovalUpgradeSource(manifest, entries);
    expect(() => upgradeHistorySnapshotSql([{ table: 'public.notifications', columns: ['id'] }], manifest.totalCount)).not.toThrow();
    const runner = readFileSync(new URL('../scripts/test-assignment-reservation-schedule-upgrade.mjs', import.meta.url), 'utf8');
    expect(runner.indexOf('validatePostApprovalUpgradeSource(manifest,')).toBeGreaterThan(0);
    expect(runner.indexOf('validatePostApprovalUpgradeSource(manifest,')).toBeLessThan(runner.indexOf('resetStarted = true'));
  });
  it.each(Array.from({ length: 23 }, (_, index) => 112 + index))('keeps exactly the same111 catalog exception at audited head %i', count => {
    expect(() => assertUpgradeNotificationCatalog(old, installed(), count)).not.toThrow();
    for (const after of [old, [...installed(), { event_family: 'unknown' }],
      [addition], [...installed(), addition], [{ ...old[0], preserved: { value: 2 } }, addition],
      [...old, { ...addition, extra: true }]]) {
      expect(() => assertUpgradeNotificationCatalog(old, after, count)).toThrow();
    }
    for (const key of Object.keys(addition)) {
      const after = installed();
      (after[1] as Record<string, unknown>)[key] = 'unapproved';
      expect(() => assertUpgradeNotificationCatalog(old, after, count)).toThrow();
    }
    for (const [before, after] of [[null, installed()], [old, null], [null, null], [installed(), installed()]]) {
      expect(() => assertUpgradeNotificationCatalog(before, after, count)).toThrow();
    }
    const shape = [{ table: 'private.notification_event_catalog', columns: Object.keys(addition) }];
    expect(upgradeHistorySnapshotSql(shape,count,true)).toBe(upgradeHistorySnapshotSql(shape,111,true));
    expect(upgradeHistorySnapshotSql(shape,count)).toBe(upgradeHistorySnapshotSql(shape,111));
    expect(() => upgradeHistorySnapshotSql([{ table: 'public.notifications', columns: ['id'] }],count,true)).toThrow();
    expect(() => upgradeHistorySnapshotSql([{ table: 'private.notification_event_catalog', columns: ['event_family'] }],count,true)).toThrow();
  });
  it('does not invent a catalog for older schemas or accept a missing111 catalog', () => {
    expect(() => assertUpgradeNotificationCatalog(null, null, 95)).not.toThrow();
    for (const [before, after] of [[null, old], [old, null], [null, null]]) {
      expect(() => assertUpgradeNotificationCatalog(before, after, 111)).toThrow();
    }
    expect(() => assertUpgradeNotificationCatalog(null, old, 110)).toThrow();
  });
  it('keeps the full catalog and original-column digest in one statement with only one exact exclusion', () => {
    const shape = [{ table: 'public.notifications', columns: ['id', 'payload'] },
      { table: 'private.notification_event_catalog', columns: Object.keys(addition) }];
    const sql = upgradeHistorySnapshotSql(shape, 111, true);
    expect(sql).toContain("where t.event_family<>'post_approval_room_issue.reported_admin'");
    expect(sql.match(/where t\.event_family/g)).toHaveLength(1);
    expect(sql).toContain('jsonb_agg(to_jsonb(c) order by c.event_family)');
    expect(sql).toContain("array['id','payload']");
    expect(sql).toContain('from public.notifications t');
    expect(upgradeHistorySnapshotSql(shape, 110, true)).not.toContain('where t.event_family');
    expect(upgradeHistorySnapshotSql(shape, 111)).not.toContain('where t.event_family');
    const first = shape[0]; if (!first) throw new Error('Synthetic original table missing');
    expect(() => upgradeHistorySnapshotSql([first], 111, true)).toThrow();
    expect(() => upgradeHistorySnapshotSql([...shape, first], 111, true)).toThrow();
    expect(() => upgradeHistorySnapshotSql([{ table: 'public.x;delete', columns: ['id'] }], 95)).toThrow();
  });
});
