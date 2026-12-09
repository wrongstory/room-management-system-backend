import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Each of these upgrades resets to its own historical baseline before reading
// fixture data. Their trailing resets perform cleanup only.
const handoffUpgrades = [
  'test-production-v56-upgrade.mjs',
  'test-production-v73-upgrade.mjs',
  'test-payroll-payment-upgrade.mjs',
  'test-room-pin-nonce-upgrade.mjs',
  'test-checkout-incident-upgrade.mjs',
  'test-cleaning-template-duration-upgrade.mjs',
  'test-reservation-during-stay-upgrade.mjs',
  'test-photo-retention-upgrade.mjs',
  'test-room-pin-entitlement-upgrade.mjs',
  'test-reservation-long-stay-upgrade.mjs',
  'test-reservation-bookability-upgrade.mjs',
  'test-flat-evidence-upgrade.mjs',
  'test-cleaning-overdue-upgrade.mjs',
  'test-cleaning-started-upgrade.mjs',
  'test-cleaning-overdue-preview-upgrade.mjs',
  'test-cleaning-overdue-commit-upgrade.mjs',
  'test-cleaning-report-notifications-upgrade.mjs',
  'test-complaint-response-attention-upgrade.mjs',
  'test-manual-cleaning-cancel-upgrade.mjs',
  'test-assignment-target-read-upgrade.mjs',
  'test-assignment-reservation-schedule-upgrade.mjs',
];
// Keep the exact-history and fresh-state checks performed by these finalizers.
// The last upgrade returns a verified clean current DB before pgTAP starts.
const upgrades = [
  ...handoffUpgrades,
  'test-checkout-incident-list-upgrade.mjs',
  'test-payroll-adjustment-book-upgrade.mjs',
  'test-payroll-work-details-upgrade.mjs',
  'test-payroll-remittance-marker-upgrade.mjs',
  'test-auth-session-hard-expiry-upgrade.mjs',
  'test-limited-existing-session-upgrade.mjs',
  'test-post-approval-room-issue-upgrade.mjs',
];
const successors = new Map(handoffUpgrades.map((script, index) => [script, upgrades[index + 1]]));
const root = fileURLToPath(new URL('..', import.meta.url));
const handoffArgument = (successor) => '--reset-handoff=' + successor;

function isFinalDbCi(env) {
  return env.GITHUB_ACTIONS === 'true' && env.GITHUB_WORKFLOW === 'quality'
    && env.RMS_FINAL_DB_GATE_MODE === 'full' && /^[0-9a-f]{64}$/.test(env.RMS_FINAL_DB_INPUT_SHA256 ?? '');
}

export function shouldRestoreLocalUpgrade(env = process.env, args = process.argv.slice(1)) {
  const [script, handoff] = args;
  const successor = successors.get(basename(script ?? ''));
  return args.length !== 2 || !successor || !isFinalDbCi(env) || handoff !== handoffArgument(successor);
}

export function runDbUpgradeSuite({ run = execFileSync, env = process.env } = {}) {
  const allowHandoff = isFinalDbCi(env);
  const options = { cwd: root, env, stdio: 'inherit' };
  const supabase = 'node_modules/supabase/dist/supabase.js';
  let restoreOnFailure = false;
  try {
    for (const script of upgrades) {
      const successor = allowHandoff ? successors.get(script) : undefined;
      const args = ['scripts/' + script];
      if (successor) args.push(handoffArgument(successor));
      restoreOnFailure ||= Boolean(successor);
      run(process.execPath, args, options);
      restoreOnFailure = Boolean(successor);
    }
    run(process.execPath, [supabase, 'test', 'db', 'supabase/tests', '--local'], options);
  } catch (error) {
    // A delegated cleanup remains the suite's responsibility if a child fails
    // before the successor has completed its independently owned reset.
    if (restoreOnFailure) {
      try {
        run(process.execPath, [supabase, 'db', 'reset', '--local', '--no-seed'], options);
      } catch (restoreError) {
        throw new AggregateError([error, restoreError], 'DB upgrade failed and local cleanup failed');
      }
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDbUpgradeSuite();
}
