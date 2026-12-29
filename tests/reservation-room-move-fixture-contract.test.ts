import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const fixture = readFileSync(
  new URL('../supabase/tests/reservation_room_move_during_stay.sql', import.meta.url),
  'utf8'
).replaceAll('\r\n', '\n');

const beforeCheckin = readFileSync(
  new URL('../supabase/tests/reservation_room_change_before_checkin.sql', import.meta.url),
  'utf8'
).replaceAll('\r\n', '\n');

describe('#667 before-check-in room-move previews', () => {
  it.each([
    ['alternative_preview_context', 'success', "context.check_in_at, 'ROOM_UNAVAILABLE'"],
    ['cancelled_preview_context', 'blocked', "null, 'GUEST_REQUEST'"]
  ])('uses only the matched reservation and room versions from %s', (name, label, finalArgs) => {
    const start = beforeCheckin.indexOf(`with ${name} as materialized (`);
    expect(start).toBeGreaterThan(-1);
    const statement = beforeCheckin.slice(start, beforeCheckin.indexOf(';', start));
    const [input, call] = statement.split('\n)\nselect ');
    expect(input).toContain('reservation.id = fixture.reservation_id');
    expect(input).toContain('source.id = fixture.source_room_id');
    expect(input).toContain('target.id = fixture.target_room_id');
    expect(input).toContain(`where fixture.label = '${label}'`);
    expect(input).not.toContain('public.preview_reservation_room_move(');
    expect(call).toContain(`from ${name} context\n   cross join lateral public.preview_reservation_room_move(`);
    expect(call).not.toMatch(/\bjoin (?:public|private)\./u);
    expect(call).toMatch(/context\.reservation_id,\s*context\.target_room_id, context\.reservation_version, context\.source_room_version,\s*context\.target_room_version,/u);
    expect(call).toContain(finalArgs);
  });
});

describe('#393 inactive room-move fixture evaluation fences', () => {
  it.each([
    ['zero_length_preview_context', '000000000007', '410', 'is null'],
    ['cancelled_preview_context', '000000000008', '444', 'is not null']
  ])('materializes the exact %s identity and CAS tuple before the RPC', (name, id, room, retired) => {
    const start = fixture.indexOf(`with ${name} as materialized (`);
    expect(start).toBeGreaterThan(-1);
    const statement = fixture.slice(start, fixture.indexOf(';', start) + 1);
    const parts = statement.split('\n)\nselect ok(');
    expect(parts).toHaveLength(2);
    const identity = parts[0] ?? '';
    const call = parts[1] ?? '';
    expect(identity).toContain(`where reservation.id='8a200000-0000-4000-8000-${id}'`);
    expect(identity).toContain('stay.reservation_id=reservation.id');
    expect(identity).toContain('segment.stay_id=stay.id');
    expect(identity).toContain(`segment.retired_at ${retired}`);
    expect(identity).toContain('source_room.id=segment.room_id');
    expect(identity).toContain(`target_room.room_number='${room}'`);
    expect(identity).not.toContain('public.preview_reservation_room_move(');
    expect(call).toContain(`from ${name} context`);
    expect(call).not.toMatch(/\bjoin (?:public|private)\./u);
    expect(call).toContain('context.reservation_id,context.target_room_id');
    expect(call).toContain('context.reservation_version,context.source_room_version,context.target_room_version');
    expect(call).toContain('context.source_segment_id');
    expect(call).toContain('context.source_room_id');
    expect(call).toContain("preview->'rejectionReasonCodes'?'RESERVATION_NOT_ACTIVE'");
  });

  it('keeps 109 existing checks, adds 4 extension checks and preserves clocks, permissions and no retry/skip', () => {
    expect(fixture).toContain('select plan(113);');
    expect(fixture).toContain('manual departures cannot be reopened by editing a reservation');
    expect(fixture).toContain('no availability fails closed before losing the assignee');
    expect(fixture).toContain('failed extension rolls back the stay, assignment, attempt, access and receipt');
    expect(fixture).toContain('extension carries the notified maid, order, memo and new schedule into one revision with new PIN binding');
    expect(fixture).toContain("v_effective_at:=clock_timestamp()+interval '15 seconds';");
    expect(fixture).toContain('begin;');
    expect(fixture).toContain('rollback;');
    expect(fixture).not.toMatch(/\b(?:skip|todo|exception when)\b/iu);
    expect(fixture).not.toMatch(/(?:disable trigger|grant all|session_replication_role)/iu);
    expect((fixture.match(/as materialized \(/gu) ?? []).length).toBe(3);
  });

  it.each(['chained_preview_context'])(
    'also fences the remaining multi-join %s RPC from intermediate rows', (name) => {
      const start = fixture.indexOf(`with ${name} as materialized (`);
      expect(start).toBeGreaterThan(-1);
      const statement = fixture.slice(start, fixture.indexOf(';', start) + 1);
      const parts = statement.split('\n)\nselect ok(');
      expect(parts).toHaveLength(2);
      const identity = parts[0] ?? '';
      const call = parts[1] ?? '';
      expect(identity).toContain('join public.reservations reservation on reservation.id=context.reservation_id');
      expect(identity).not.toContain('public.preview_reservation_room_move(');
      expect(call).toContain(`from ${name} context`);
      expect(call).not.toMatch(/\bjoin (?:public|private)\./u);
      expect(call).toContain('context.reservation_id,context.target_room_id');
      expect(call).toContain('context.reservation_version,context.source_room_version,context.target_room_version');
      expect(identity).toContain('source_segment.id=context.target_segment_id');
      expect(identity).toContain('source_room.id=source_segment.room_id');
      expect(call).toContain("context.effective_at,'OPERATIONAL_ADJUSTMENT'");
      expect(call).toContain("preview->'rejectionReasonCodes'?'TARGET_ROOM_NOT_READY'");
    }
  );
});
