// Release v1.0.24 only. Use the existing GitHub runner's fresh, local 189 DB.
// No database URL, migrations, resets, historical data, or persistent changes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { LOCAL_DB_CONTAINER, validateLocalContainer, validateLocalDockerEndpoint, validateLocalProjectConfig } from './db-lint-baseline.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const digest = body => createHash('sha256').update(body).digest('hex');

// Reproduce only the checked literal edits to the pre-189 functions. Do not
// execute historical migrations. Validate the original bodies before renaming.
export function applyEdits(previous, migration, name, count) {
  const fragment = migration.split(`pg_get_functiondef('${name}(`)[1]
    .split('execute replace(definition,needle,replacement);')[0];
  const edits = [...fragment.matchAll(/needle:=(E?'(?:''|[^'])*');\s*replacement:=((?:needle\|\|)?E?'(?:''|[^'])*'(?:\|\|needle)?);/g)];
  assert.equal(edits.length, count);
  const literal = value => value.slice(value.startsWith('E') ? 2 : 1, -1).replaceAll("''", "'").replaceAll('\\n', '\n');
  let result = previous;
  for (const [, search, replacement] of edits) {
    const needle = literal(search);
    const parts = replacement.replace(/^\bneedle\|\||\|\|needle$/g, '');
    const next = (replacement.startsWith('needle||') ? needle : '') +
      literal(parts) + (replacement.endsWith('||needle') ? needle : '');
    assert.equal(result.split(needle).length, 2);
    result = result.replace(needle, () => next);
  }
  return result;
}

export function benchmarkSql() {
  const initial = read('../supabase/migrations/20261209082722_room_initial_readiness.sql');
  const field = read('../supabase/migrations/20261210001521_room_field_readiness_confirmation.sql');
  const arrival = read('../supabase/migrations/20261210002147_reservation_arrival_evidence_guard.sql');
  const guard = read('../supabase/migrations/20261220024515_room_board_projection_reuse.sql');
  const routines = [
    [field, 'private.room_field_readiness_evidence', []],
    [field, 'private.room_field_readiness_confirmed', []],
    [initial, 'private.room_readiness_reasons_from_state', [[field, 1]]],
    [initial, 'public.get_room_board_arrival_projection', [[field, 1], [arrival, 3]]],
  ];
  const temporary = name => `pg_temp.before_${name.split('.')[1]}`;
  const copies = routines.map(([source, name, patches]) => {
    const [header, base] = source.split(`function ${name}(`)[1].split('$$');
    let body = base;
    for (const [edit, count] of patches) body = applyEdits(body, edit, name, count);
    if (name !== 'private.room_field_readiness_confirmed') assert(guard.includes(digest(body)));
    for (const [, called] of routines) body = body.replaceAll(`${called}(`, `${temporary(called)}(`);
    return `create function ${temporary(name)}(${header}$$${body}$$;`;
  });
  return read('./fixtures/room-readiness-121.sql').replace('-- INSERT BASELINE HERE', () => copies.join('\n'));
}

export function summarize(raw) {
  const results = JSON.parse(raw);
  assert.equal(results.length, 4);
  return ['list188', 'list189', 'detail188', 'detail189'].map(key => {
    const rows = results.filter(row => row.variant === key);
    assert.equal(rows.length, 1);
    const [{ samples, median, p95 }] = rows;
    assert.equal(samples, 50);
    assert(Number.isFinite(median) && median > 0 && Number.isFinite(p95) && p95 >= median);
    return { variant: key, samples, median, p95 };
  });
}

function run() {
  const env = process.env;
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.GITHUB_REPOSITORY, 'wrongstory/room-management-system-backend');
  assert.equal(env.GITHUB_WORKFLOW, 'quality');
  assert.equal(env.GITHUB_EVENT_NAME, 'pull_request');
  assert.equal(env.GITHUB_HEAD_REF, 'release/v1.0.24');
  assert.equal(env.GITHUB_BASE_REF, 'main');
  const proof = JSON.parse(read('../.tmp/baseline122-oracle.json'));
  assert.equal(proof.finalCount, 189);
  assert.equal(proof.finalHead.name, 'room_board_projection_reuse');
  assert.equal(proof.finalHead.sha256, 'ad4c24c1c154ca19ac6ca837fa06a26b48f216f1f21bfa3dce76d72ad3f9512f');
  for (const name of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','SUPABASE_WORKDIR','SUPABASE_DB_PORT','SUPABASE_PROJECT_ID']) {
    assert(!env[name]);
  }
  const docker = (args, input) => {
    const result = spawnSync('docker', ['--context','default', ...args], {
      encoding: 'utf8', timeout: 310000, input, shell: false, windowsHide: true,
    });
    if (result.status !== 0) {
      // Never forward psql error context, values or the raw subprocess output.
      const code = result.stderr?.match(/ERROR:\s+([A-Z0-9]{5}):/)?.[1];
      if (code) console.error(`Benchmark SQLSTATE ${code}`);
      throw new Error('Local benchmark command failed');
    }
    return result.stdout;
  };
  const { dbPort } = validateLocalProjectConfig(read('../supabase/config.toml'));
  validateLocalDockerEndpoint(docker(['context','inspect','default','--format','{{json .Endpoints.docker.Host}}']));
  validateLocalContainer(docker(['inspect','--format',
    '{"name":{{json .Name}},"running":{{json .State.Running}},"project":{{json (index .Config.Labels "com.supabase.cli.project")}},"ports":{{json .NetworkSettings.Ports}}}', LOCAL_DB_CONTAINER]), dbPort);
  const raw = docker(['exec','-i',LOCAL_DB_CONTAINER,'psql','-XqAt','-h','/var/run/postgresql','-p','5432',
    '-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate'], benchmarkSql());
  console.log('ROOM713 SQL ms, 121 rooms, equal responses:', JSON.stringify(summarize(raw)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { run(); } catch {
    console.error('ROOM713 runner, fixture, comparison or result check failed. Raw diagnostics withheld.');
    process.exitCode = 1;
  }
}
