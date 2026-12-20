// DB-free contracts. Functional comparison runs in room_live_read_equivalence.sql.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const sql = read('supabase/migrations/20261220084218_room_live_read_efficiency.sql');
const fixture = read('supabase/tests/room_live_read_equivalence.sql');
const body = (file, name) => read('supabase/migrations/' + file + '.sql')
  .split('function ' + name + '(')[1].split('$$')[1];
const state = body('20261209082722_room_initial_readiness', 'private.room_cleanliness_state');
const arrival = body('20261220024515_room_board_projection_reuse', 'public.get_room_board_arrival_projection');
const digest = value => createHash('sha256').update(value).digest('hex');
const needle = 'private.room_current_cleaning_required_at(p_room,p_at)';
const edits = [...sql.matchAll(/\('arrival',\s*\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$\)/g)];
const revised = edits.reduce((s, [, before, after]) => {
  if (s.split(before).length !== 2) throw new Error('ROOM_717_PATCH_NOT_UNIQUE');
  return s.replace(before, () => after);
}, arrival);
const pristine = sql.split('$pristine$')[1];

describe('#717 LIVE board projection (source only)', () => {
  it.each([15, 17])('parses helper bodies and the patched list SELECT on PG %i', async version => {
    const { parse } = require('@pgsql/parser/v' + version);
    const { stmts } = await parse(sql);
    expect(stmts.map(({ stmt }) => Object.keys(stmt)[0])).toEqual([
      'CreateFunctionStmt', 'GrantStmt', 'DoStmt', 'GrantStmt', 'CreateFunctionStmt', 'DoStmt'
    ]);
    for (const { stmt } of stmts.filter(({ stmt }) => stmt.GrantStmt)) {
      expect(stmt.GrantStmt.is_grant).toBeFalsy();
      expect(stmt.GrantStmt.grantees.map(g => g.RoleSpec.rolename ?? g.RoleSpec.roletype))
        .toEqual(['ROLESPEC_PUBLIC', 'anon', 'authenticated', 'service_role']);
    }
    const statement = revised.split('for board in')[1].split('\n  loop')[0];
    for (const query of [pristine, statement]) {
      const result = await parse(query);
      expect(result.stmts).toHaveLength(1);
      expect(result.stmts[0].stmt.SelectStmt).toBeDefined();
    }
    const core = state.replace(needle, 'coalesce(p_required,' + needle + ')');
    const ddl = sql.split('$definition$')[1].replace('%L', () => '$core$' + core + '$core$');
    expect((await parse(ddl)).stmts[0].stmt.CreateFunctionStmt).toBeDefined();
  });

  it('excludes even planned or retired activity and never substitutes for a blocked or unverified room', () => {
    expect(pristine).toContain("r.active and r.data_status='verified'");
    const histories = ['private.stay_room_segments', 'private.room_occupancy_corrections',
      'public.room_occupancy_events', 'public.cleaning_targets',
      'public.checkout_cleaning_obligations', 'private.stay_segment_checkout_obligations'];
    for (const table of histories) {
      expect(pristine).toContain('not exists(select 1 from ' + table + ' ');
      expect(fixture).toContain(table);
    }
    expect(pristine.match(/where \w+\.room_id=r\.id\)/g)).toHaveLength(6);
    expect(revised).toContain('where p_room_id is null and (p_service_date is null or');
    expect(revised).toContain("left join pristine fresh on b.projection_mode='LIVE' and fresh.room_id=b.id");
    expect(revised).toContain('if board.is_pristine and board.cleaning_required is false then');
    expect(revised.indexOf('perform private.assert_attempt_actor_session('))
      .toBeLessThan(revised.indexOf('with pristine as materialized'));
    expect(revised.slice(revised.indexOf('    result := result || jsonb_build_object')))
      .toEqual(arrival.slice(arrival.indexOf('    result := result || jsonb_build_object')));
    expect(revised).toContain('board.id, board.evaluated_at, board.cleaning_required);');
  });

  it('shares the pinned cleanliness algorithm without exposing a caller-controlled fact', () => {
    expect(sql).toContain(digest(state));
    expect(sql).toContain(digest(arrival));
    expect(edits).toHaveLength(3);
    expect(state.split(needle)).toHaveLength(2);
    expect(sql).toContain("replace(source,needle,'coalesce(p_required,'||needle||')')");
    expect(sql).toContain('private.room_cleanliness_from_required(p_room,p_at,null::boolean)');
    expect(sql.match(/stable security invoker set search_path=''/g)).toHaveLength(2);
    expect(sql).not.toMatch(/^\s*(insert|update|delete|grant|alter|drop|truncate|create table)\b/im);
    expect(fixture).toContain(digest(arrival));
    expect(fixture).toContain('candidate is not distinct from baseline');
    expect(fixture.trim()).toMatch(/rollback;$/);
  });
});
