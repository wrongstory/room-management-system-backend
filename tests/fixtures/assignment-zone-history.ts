import { createClient } from '@supabase/supabase-js';

export function zoneHistoryRow(id: string, maid: string, time: string, zone: string | null) {
  return { id, maid_profile_id: maid, field_completed_at: time, elevator_zone: zone };
}

/** Exercise the real query builder without accessing a remote database. */
export function historyTestClient(reply: (url: URL, headers: Headers) => Response) {
  return createClient('https://history.example.test', 'synthetic', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => Promise.resolve(reply(
      new URL(input instanceof Request ? input.url : input.toString()),
      new Headers(init && 'headers' in init ? init.headers : undefined)
    )) }
  });
}

export function historyTestPage(rows: unknown[], total: number, offset = 0) {
  return Response.json(rows, { headers: { 'content-range': rows.length
    ? `${offset}-${offset + rows.length - 1}/${total}`
    : `*/${total}` } });
}
