import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runDbUpgradeSuite, shouldRestoreLocalUpgrade } from '../scripts/run-db-upgrade-suite.mjs';

const ci = {
  GITHUB_ACTIONS: 'true',
  GITHUB_WORKFLOW: 'quality',
  RMS_FINAL_DB_GATE_MODE: 'full',
  RMS_FINAL_DB_INPUT_SHA256: 'a'.repeat(64),
};
const supabase = 'node_modules/supabase/dist/supabase.js';
const reset = [supabase, 'db', 'reset', '--local', '--no-seed'];
const pgTap = [supabase, 'test', 'db', 'supabase/tests', '--local'];
const laterUpgrades = [
  'test-checkout-incident-list-upgrade.mjs',
  'test-payroll-adjustment-book-upgrade.mjs',
  'test-payroll-work-details-upgrade.mjs',
  'test-payroll-remittance-marker-upgrade.mjs',
  'test-auth-session-hard-expiry-upgrade.mjs',
  'test-limited-existing-session-upgrade.mjs',
  'test-post-approval-room-issue-upgrade.mjs',
];
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

describe('ordered local DB upgrade checks', () => {
  it('delegates only the 21 plain cleanup resets to the immediately following upgrade in full CI', () => {
    const run = vi.fn();
    runDbUpgradeSuite({ run, env: ci });
    const args = run.mock.calls.map(([, argv]) => argv);
    expect(args).toHaveLength(29);
    expect(new Set(args.map(([file]) => file)).size).toBe(29);
    expect(args.slice(21, 28)).toEqual(laterUpgrades.map(script => ['scripts/' + script]));
    expect(args.at(-1)).toEqual(pgTap);
    for (const [index, argv] of args.slice(0, 28).entries()) {
      const delegated = index < 21;
      expect(shouldRestoreLocalUpgrade(ci, argv)).toBe(!delegated);
      if (delegated) {
        expect(argv[1]).toBe('--reset-handoff=' + basename(args[index + 1][0]));
        const source = read(argv[0]);
        expect(source.slice(source.lastIndexOf('} finally {'))).toContain('shouldRestoreLocalUpgrade()');
      }
    }
  });

  it.each([{}, { ...ci, GITHUB_ACTIONS: 'false' }, { ...ci, GITHUB_WORKFLOW: 'other' },
    { ...ci, RMS_FINAL_DB_GATE_MODE: 'reused' }, { ...ci, RMS_FINAL_DB_INPUT_SHA256: 'wrong' }])(
    'retains normal cleanup outside the verified full workflow context', env => {
      const run = vi.fn();
      runDbUpgradeSuite({ run, env });
      expect(run.mock.calls.slice(0, 28).every(([, argv]) => argv.length === 1)).toBe(true);
      expect(run.mock.lastCall[1]).toEqual(pgTap);
    },
  );

  it('keeps standalone cleanup even with CI environment values when no exact successor is passed', () => {
    const argv = ['scripts/test-production-v56-upgrade.mjs'];
    expect(shouldRestoreLocalUpgrade(ci, argv)).toBe(true);
    expect(shouldRestoreLocalUpgrade(ci, [...argv, '--reset-handoff=test-payroll-payment-upgrade.mjs'])).toBe(true);
    expect(shouldRestoreLocalUpgrade({}, [...argv, '--reset-handoff=test-production-v73-upgrade.mjs'])).toBe(true);
  });

  it.each([0, 5, 21])('restores an outstanding handoff when upgrade %i aborts without running later tests', failingIndex => {
    const original = new Error('upgrade failed');
    let index = 0;
    const run = vi.fn(() => { if (index++ === failingIndex) throw original; });
    expect(() => runDbUpgradeSuite({ run, env: ci })).toThrow(original);
    expect(run.mock.lastCall[1]).toEqual(reset);
    expect(run).toHaveBeenCalledTimes(failingIndex + 2);
  });

  it('retains both the upgrade and cleanup failures and never runs pgTAP after failure', () => {
    const original = new Error('upgrade failed');
    const cleanup = new Error('cleanup failed');
    const run = vi.fn().mockImplementationOnce(() => { throw original; })
      .mockImplementationOnce(() => { throw cleanup; });
    expect.assertions(4);
    try {
      runDbUpgradeSuite({ run, env: ci });
    } catch (error) {
      expect(error).toBeInstanceOf(AggregateError);
      expect(error.errors).toEqual([original, cleanup]);
      expect(run.mock.lastCall[1]).toEqual(reset);
      expect(run).toHaveBeenCalledTimes(2);
    }
  });

  it('keeps the existing final proof and cleanup gates and executes the candle race once', () => {
    const workflow = read('.github/workflows/quality.yml');
    expect(workflow).toContain("- run: npm run db:test\n        if: steps.db_gate.outputs.full == 'true'\n        env:");
    expect(workflow).toContain("- name: Stop local Supabase\n        if: always() && steps.db_gate.outputs.full == 'true'");
    expect(workflow).toContain("- name: Full DB proof ${{ steps.db_gate.outputs.fingerprint }}\n        if: success() && steps.db_gate.outputs.full == 'true'");
    const { scripts } = JSON.parse(read('package.json'));
    expect(scripts['db:test']).toBe('node scripts/run-db-upgrade-suite.mjs');
    expect(scripts['db:test:concurrency'].split(' && ')).not.toContain('node scripts/test-room-candle-concurrency.mjs');
    expect(scripts['db:test:candles']).toBe('node scripts/test-room-candle-concurrency.mjs');
    expect(read('scripts/test-reservation-concurrency.mjs').match(/await testRoomCandleConcurrency\(\);/g)).toHaveLength(1);
  });
});
