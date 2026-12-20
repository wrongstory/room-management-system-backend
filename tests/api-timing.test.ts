import { describe, expect, it } from 'vitest';
import { apiTimingEligible, apiTimingHeaders, ProjectionReadTiming } from '../src/lib/api-timing.js';

describe('bounded common API timing', () => {
  it.each(['/v1/rooms', '/v1/payroll/entries', '/v1/availability', '/v1/photos/synthetic/content'])('includes successful business handler %s', path => {
    expect(apiTimingEligible('GET', path, 200)).toBe(true);
  });
  it.each(['/health', '/openapi.json', '/v1/auth/login', '/v1/accounts', '/v1/rooms-extra'])('excludes public/auth/unlisted routes %s', path => {
    expect(apiTimingEligible('GET', path, 200)).toBe(false);
  });
  it.each([400, 401, 403, 404, 409, 429, 500, 503])('excludes errors %s', status => {
    expect(apiTimingEligible('GET', '/v1/rooms', status)).toBe(false);
  });
  it('excludes HEAD/preflight and preserves existing photo and disposition headers', () => {
    expect(apiTimingEligible('OPTIONS', '/v1/rooms', 204)).toBe(false);
    expect(apiTimingEligible('HEAD', '/v1/rooms', 200)).toBe(false);
    expect(apiTimingHeaders(12.25, 'photo_db;dur=8.0', 'Content-Disposition, server-timing')).toEqual({
      'server-timing': 'photo_db;dur=8.0, api_total;dur=12.3',
      'access-control-expose-headers': 'Content-Disposition, server-timing',
    });
  });
  it.each([[-1, '0.0'], [Number.NaN, '0.0'], [Infinity, '0.0'], [99999999, '3600000.0']])('clamps unsafe clocks %s', (elapsed, expected) => {
    expect(apiTimingHeaders(elapsed)['server-timing']).toBe(`api_total;dur=${expected}`);
  });
});

describe('projection read timing', () => {
  it('keeps auth, RPC wait and conversion independent for concurrent reads', () => {
    const rooms = new ProjectionReadTiming('rooms', 12.55);
    const impact = new ProjectionReadTiming('assignment_impact', 3);
    impact.record(5, 30, 31);
    rooms.record(25, 42, 44.5);
    expect(rooms.header()).toBe('rooms_auth;dur=12.6, rooms_rpc;dur=17.0, rooms_convert;dur=2.5');
    expect(impact.header()).toBe('assignment_impact_auth;dur=3.0, assignment_impact_rpc;dur=25.0, assignment_impact_convert;dur=1.0');
    expect(rooms.metrics(121)).toEqual({
      event: 'rooms_read_timing', rows: '101+', durationsMs: { auth: 13, rpc: 17, convert: 3 },
    });
  });
  it('bounds every duration and reports only row ranges', () => {
    const timing = new ProjectionReadTiming('assignment_impact', Number.NaN);
    timing.record(9, 8, 4_000_000);
    expect(timing.header()).toBe('assignment_impact_auth;dur=0.0, assignment_impact_rpc;dur=0.0, assignment_impact_convert;dur=3600000.0');
    expect([0, 1, 50, 51, 100, 101].map(n => timing.metrics(n).rows)).toEqual([
      '0', '1-50', '1-50', '51-100', '51-100', '101+',
    ]);
    expect(timing.metrics(0).durationsMs).toEqual({ auth: 0, rpc: 0, convert: 3_600_000 });
  });
});
