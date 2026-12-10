// Source/grammar validation only. No PostgreSQL connection or SQL execution.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
const directory = 'supabase/migrations/';
const enumSql = read(`${directory}20261210001358_day_use_reservation_type.sql`);
const contract = read(`${directory}20261210001407_day_use_reservation_contract.sql`);
const fixture = read('supabase/tests/reservation_day_use.sql').replace(/^\s*\\[^\n]*$/gm, '');
const roundsFixture = read('supabase/tests/assignment_checkout_rounds.sql').replace(/^\s*\\[^\n]*$/gm, '');
const require = createRequire(import.meta.url);

describe('day-use migration applicability (Full DB NOT RUN)', () => {
  it.each([15, 17])('parses both migrations and rollback fixtures with PostgreSQL %i grammar', async version => {
    const parser = require(`@pgsql/parser/v${version}`) as { parse(sql: string): Promise<{ stmts: unknown[] }> };
    for (const sql of [enumSql, contract, fixture, roundsFixture]) {
      expect((await parser.parse(sql)).stmts.length).toBeGreaterThan(0);
    }
    // Function and DO bodies are SQL strings in this parser, so this is not a DB result.
  });

  it('applies every narrow replacement exactly once to the latest defining function source', () => {
    const origins: Record<string, string> = {
      'public.create_reservation_v2': '20260919102042_long_stay_open_ended_reservations.sql',
      'public.change_reservation_v2': '20260919102042_long_stay_open_ended_reservations.sql',
      'public.change_reservation': '20260916210000_reservation_during_stay_room_move.sql',
      'private.guard_reservation_type_and_end': '20260919102042_long_stay_open_ended_reservations.sql',
      'public.preview_reservation_bookability': '20260921144731_reservation_bookability_optional_guest_count.sql',
      'public.get_room_board_projection': '20261004231650_room_board_date_filters.sql',
      'private.capture_cleaning_reservation_schedule': '20261002101126_assignment_reservation_schedule_snapshot.sql'
    };
    const definitions = new Map(Object.entries(origins).map(([name, file]) => {
      const sql = read(directory + file);
      const marker = `function ${name}(`;
      const start = sql.indexOf(marker);
      expect(start, name).toBeGreaterThanOrEqual(0);
      return [name, sql.slice(start, sql.indexOf('$$;', start) + 3)] as const;
    }));
    const edits = [...contract.matchAll(/\('([^']+)',\s*\$before\$([\s\S]*?)\$before\$,\s*\$after\$([\s\S]*?)\$after\$\)/g)];
    expect(edits).toHaveLength(12);
    for (const edit of edits) {
      const [, signature, before, after] = edit;
      if (!signature || before === undefined || after === undefined) throw new Error('incomplete patch fixture');
      const name = signature.split('(')[0];
      const definition = name ? definitions.get(name) : undefined;
      if (!name || !definition) throw new Error(`unknown source function ${signature}`);
      expect(before.length).toBeGreaterThan(0);
      expect(definition.split(before).length - 1, signature).toBe(1);
      definitions.set(name, definition.replace(before, after));
    }
    // Later migrations alter unrelated predicates. The database-side anchor count
    // independently rejects installed function drift before any replacement commits.
  });
});
