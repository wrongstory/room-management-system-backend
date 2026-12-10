import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const source = read('supabase/migrations/20261210001521_room_field_readiness_confirmation.sql');
const fixture = read('supabase/tests/room_field_readiness.sql');
const require = createRequire(import.meta.url);
const between = (start: string, end: string) => source.split(start)[1]?.split(end)[0] ?? '';

describe('physical-readiness recovery SQL source review (DB NOT RUN)', () => {
  it.each([15, 17])('parses migration and synthetic fixture using PostgreSQL %i grammar only', async version => {
    const parser = require(`@pgsql/parser/v${version}`) as { parse(value: string): Promise<{ stmts: unknown[] }> };
    expect((await parser.parse(source)).stmts.length).toBeGreaterThan(10);
    expect((await parser.parse(fixture.replace(/^\s*\\[^\n]*$/gm, ''))).stmts.length).toBeGreaterThan(40);
    // Function bodies remain strings to this parser. This is not execution proof.
  });

  it('does not change old work, approval, payroll, planned stay or occupancy records', () => {
    const mutation = between('create function public.confirm_room_field_readiness', '\nend $$;');
    const writes = [...mutation.matchAll(/(?:insert\s+into|update|delete\s+from)\s+(public|private)\.(\w+)/gi)].map(match => match[2]);
    expect(writes).toEqual(['rooms', 'audit_events']);
    expect(source.replaceAll(/--[^\n]*/g, '')).not.toMatch(/delete\s+from|truncate\s|disable\s+trigger|check_function_bodies/i);
    expect(mutation).toContain("'room.field_readiness_confirmed'");
    expect(mutation).toContain("'basisAuditEventId',evidence.basis_audit_id");
    expect(mutation).not.toMatch(/(?:set|insert into)[^;]*(?:actual_check|started_at|field_completed_at|approved_submission_id)/i);
  });

  it('requires exact cancellation evidence, no later use/work, and fresh current checks before CAS completion', () => {
    const evidence = between('create function private.room_field_readiness_evidence', '\nend $$;');
    expect(evidence).toContain('private.room_ready_cancelled_attempt(a)');
    expect(evidence).toContain("e.reason_code='ADMIN_ROOM_READY_CORRECTION'");
    expect(evidence).toContain('t.cancelled_at=e.effective_at');
    for (const needle of ['e.effective_at>basis.effective_at', 'st.actual_check_in_at', 'a.started_at>basis.effective_at',
      'a.field_completed_at>basis.effective_at', 's.submitted_at>basis.effective_at', 'd.decided_at>basis.effective_at',
      "e.before_state->>'basisAuditEventId'=basis.id::text"]) expect(evidence).toContain(needle);
    const command = between('create function public.confirm_room_field_readiness', '\nend $$;');
    expect(command.indexOf('assert_attempt_actor_session_fresh')).toBeLessThan(command.indexOf('private.replay_command'));
    expect(command.indexOf('from public.rooms where id=p_room_id for update')).toBeLessThan(command.indexOf('at_time:=clock_timestamp()'));
    expect(command.indexOf('STALE_VERSION')).toBeLessThan(command.indexOf('private.room_readiness_resolution(room.id,at_time)'));
    expect(command.match(/assert_attempt_actor_session_fresh\(/g)).toHaveLength(2);
    expect(command).toContain('ROOM_FIELD_READINESS_BLOCKED');
    expect(command).toContain('ROOM_FIELD_READINESS_NOT_ELIGIBLE');
  });

  it('patches only the cleanliness proof gate once and keeps all other admission conditions', () => {
    const previous = read('supabase/migrations/20261209082722_room_initial_readiness.sql');
    for (const needle of [
      "clean:=p_proof is not null or p_initial_status in ('CONFIRMED','FIRST_USE_READY');",
      "cleanliness.initial_readiness_status in ('FIRST_USE_READY', 'CONFIRMED'))",
    ]) expect(previous.split(needle)).toHaveLength(2);
    expect(source).toContain('ROOM_FIELD_READINESS_SOURCE_DRIFT');
    expect(source).toContain('ROOM_FIELD_READINESS_BOARD_SOURCE_DRIFT');
    expect(source).not.toContain('create or replace function private.room_block_reason_codes');
    expect(source).not.toContain('create or replace function private.room_cleanliness_state');
  });

  it('retains full isolated DB acceptance cases for later approval', () => {
    for (const marker of ['old initial-readiness command remains ineligible', 'stale room version is rejected',
      'command rechecks current blockers', 'confirmation retry replays the original receipt',
      'the observation is never an inspection approval', 'histories are preserved',
      'additional cleaning has an actionable new target', 'next actual use invalidates the prior observation',
      'unentered reservation does not consume the observation']) expect(fixture).toContain(marker);
    expect(fixture.trimEnd()).toMatch(/rollback;$/);
    expect(fixture).not.toContain('142');
  });
});
