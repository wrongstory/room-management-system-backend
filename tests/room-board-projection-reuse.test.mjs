// Source and grammar only. No PostgreSQL execution or migration application.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { applyEdits, benchmarkSql, summarize } from '../scripts/benchmark-room-readiness.mjs';

const require = createRequire(import.meta.url);
const read = file => readFileSync(`supabase/migrations/${file}.sql`, 'utf8').replaceAll('\r\n', '\n');
const initial = read('20261209082722_room_initial_readiness');
const field = read('20261210001521_room_field_readiness_confirmation');
const arrival = read('20261210002147_reservation_arrival_evidence_guard');
const sql = read('20261220024515_room_board_projection_reuse');
const boardName = 'public.get_room_board_arrival_projection';
const evidenceName = 'private.room_field_readiness_evidence';
const reasonsName = 'private.room_readiness_reasons_from_state';
const fieldCore = 'private.room_field_readiness_evidence_from_state';
const reasonCore = 'private.room_readiness_reasons_with_cleanliness';
const body = (source, name) => source.split(`function ${name}(`)[1].split('$$')[1];

describe('#713 room board read-only source contract', () => {
  it.each([15, 17])('parses the rollback-only 121-room comparison with PG %i', async version => {
    const { parse } = require(`@pgsql/parser/v${version}`);
    const comparison = benchmarkSql();
    const { stmts } = await parse(comparison);
    expect(stmts.at(0).stmt.TransactionStmt.kind).toBe('TRANS_STMT_BEGIN');
    expect(stmts.at(-1).stmt.TransactionStmt.kind).toBe('TRANS_STMT_ROLLBACK');
    const routines = stmts.map(item => item.stmt.CreateFunctionStmt).filter(Boolean);
    expect(routines.map(fn => fn.funcname[0].String.sval)).toEqual(Array(4).fill('pg_temp'));
    expect(comparison).not.toContain('private.room_field_readiness_confirmed(');
    expect(comparison).toContain('from pg_temp.before_room_field_readiness_evidence(');
    expect(comparison).toContain('previous_result is distinct from current_result');
    expect(comparison).toContain('for sample in -4..50 loop');
    expect(comparison).not.toMatch(/\b(?:commit;|reset|truncate|drop function|alter function)\b/i);
    expect(readFileSync('.github/workflows/quality.yml','utf8')).toContain(
      "steps.db_gate.outputs.full == 'true' && github.head_ref == 'release/v1.0.24'");
  });

  it('only reports complete pairs of aggregate timings', () => {
    const rows = ['list188','list189','detail188','detail189'].map(variant =>
      ({ variant, samples: 50, median: 1.2, p95: 2.4 }));
    expect(summarize(JSON.stringify(rows.map(row => ({ ...row, extra: 'not for logs' }))))).toEqual(rows);
    for (const invalid of [{samples:49},{p95:1},{median:null},{variant:'detail188'}]) {
      expect(() => summarize(JSON.stringify([{...rows[0],...invalid}, ...rows.slice(1)]))).toThrow();
    }
  });

  it.each([15, 17])('only replaces three reviewed entry bodies and adds two private helpers (PG %i)', async version => {
    const { parse } = require(`@pgsql/parser/v${version}`);
    const { stmts } = await parse(sql);
    expect(stmts.map(({ stmt }) => Object.keys(stmt)[0])).toEqual([
      'DoStmt', 'CreateFunctionStmt', 'GrantStmt', 'CreateFunctionStmt',
      'CreateFunctionStmt', 'GrantStmt', 'CreateFunctionStmt', 'CreateFunctionStmt'
    ]);
    const routines = stmts.filter(({ stmt }) => stmt.CreateFunctionStmt).map(({ stmt }) => stmt.CreateFunctionStmt);
    expect(routines.map(fn => fn.funcname.map(x => x.String.sval).join('.')))
      .toEqual([fieldCore, evidenceName, reasonCore, reasonsName, boardName]);
    expect(routines.map(fn => Boolean(fn.replace))).toEqual([false, true, false, true, true]);
    for (const { stmt } of stmts.filter(({ stmt }) => stmt.GrantStmt)) {
      const revoke = stmt.GrantStmt;
      expect(revoke.is_grant).toBeFalsy();
      expect(revoke.grantees.map(g => g.RoleSpec.rolename ?? g.RoleSpec.roletype))
        .toEqual(['ROLESPEC_PUBLIC', 'anon', 'authenticated', 'service_role']);
    }
    expect(sql.match(/stable security invoker set search_path=''/g)).toHaveLength(2);
    expect(sql.match(/stable security definer\s+set search_path\s*=\s*''/g)).toHaveLength(3);
    expect(sql).not.toMatch(/^\s*(update|insert|delete|truncate|alter|drop|grant|execute)\b/im);
    for (const name of ['room_arrival_readiness', 'room_field_readiness']) {
      const fixture = readFileSync(`supabase/tests/${name}.sql`, 'utf8').replace(/^\s*\\[^\n]*$/gm, '');
      expect((await parse(fixture)).stmts.length).toBeGreaterThan(10);
    }
  });

  it('reconstructs the prior three source guards and preserves all unrelated board logic', () => {
    const before = applyEdits(applyEdits(body(initial, boardName), field, boardName, 1), arrival, boardName, 3);
    const priorReasons = applyEdits(body(initial, reasonsName), field, reasonsName, 1);
    for (const source of [before, priorReasons, body(field, evidenceName)]) {
      expect(sql).toContain(createHash('sha256').update(source).digest('hex'));
    }
    // Only the computation of the two reusable values and their consumers change.
    const review = 'private.reservation_auto_arrival_review_reasons(board.reservation_id,board.evaluated_at)';
    const restored = body(sql, boardName)
      .replace('  field_confirmed boolean;\n  auto_review_reasons text[];\n', '')
      .replace(/ {4}-- The partial index[\s\S]*?(?= {4}arrival_status := 'NONE';)/, '')
      .replace('    auto_review_reasons := null;\n', '')
      .replace(reasonCore, reasonsName)
      .replace(/cleanliness\.proof_submission_id is not null or\s*cleanliness\.initial_readiness_status in \('CONFIRMED','FIRST_USE_READY'\) or field_confirmed,\s*/, 'cleanliness.initial_readiness_status,')
      .replace(/ {8}auto_review_reasons := private\.reservation_auto_arrival_review_reasons\(\s*board\.reservation_id,board\.evaluated_at\);\n/, '')
      .replaceAll('auto_review_reasons', review)
      .replace('or field_confirmed)', 'or private.room_field_readiness_confirmed(board.id,board.evaluated_at))');
    expect(restored).toEqual(before);
    expect(body(sql, reasonsName)).toContain(priorReasons.match(/clean:=.*;/)[0]);
    expect(body(sql, reasonCore).split('  if p_preparation_reservation_id')[1])
      .toEqual(priorReasons.split('  if p_preparation_reservation_id')[1]);
    expect(body(sql, fieldCore).split('    or private.room_current_cleaning_required_at')[1])
      .toEqual(body(field, evidenceName).split('    or private.room_current_cleaning_required_at')[1]);
  });

  it('limits work to one LIVE row without treating an audit hit as sufficient proof', () => {
    const board = body(sql, boardName);
    expect(board).toContain('perform private.assert_attempt_actor_session(p_actor_profile_id, p_session_id, true);');
    expect(board).toContain("board.projection_mode <> 'LIVE'");
    expect(board.indexOf('perform private.assert_attempt_actor_session')).toBeLessThan(board.indexOf('for board in'));
    expect(board.indexOf("board.projection_mode <> 'LIVE'")).toBeLessThan(board.indexOf('into strict cleanliness'));
    expect(board.match(/private\.room_cleanliness_state\(/g)).toHaveLength(1);
    expect(board.match(/private\.reservation_auto_arrival_review_reasons\(/g)).toHaveLength(1);
    expect(board).toContain('checkin_reasons := checkin_reasons || auto_review_reasons;');
    expect(board).toContain('to_jsonb(auto_review_reasons)');
    expect(board).toContain('field_confirmed := false;');
    expect(board).toContain("e.reason_code='ADMIN_FIELD_READINESS_CONFIRMED'");
    expect(board).toContain('e.effective_at<=board.evaluated_at');
    expect(board).toContain('where confirmed_at is not null');
    expect(board).toContain('cleanliness.inspection_ready,cleanliness.actually_occupied)');
    const live = [board, body(sql, fieldCore), body(sql, reasonCore)].join('\n');
    expect(live).not.toMatch(/private\.room_field_readiness_(confirmed|evidence)\(|clock_timestamp\(/);
    expect(live.match(/private\.room_cleanliness_state\(/g)).toHaveLength(1);
  });
});
