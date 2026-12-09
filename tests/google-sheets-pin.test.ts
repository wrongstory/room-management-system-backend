import { afterEach, describe, expect, it, vi } from 'vitest';
import { approvedRoomPinSheetTarget, assertApprovedRoomPinSheetTarget, GoogleSheetsPinProvider, LOCAL_ROOM_PIN_SHEET_TARGET, ROOM_PIN_SHEET_HEADERS, RoomPinSheetProviderError, roomPinSheetTargetDigest, type RoomPinSheetRow } from '../src/modules/rooms/google-sheets-pin.js';

const encode = (value: Uint8Array): string => { let raw = ''; for (const part of value) raw += String.fromCharCode(part); return btoa(raw); };
async function privatePem(): Promise<string> {
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey));
  const chunks = encode(der).match(/.{1,64}/g); if (!chunks) throw new Error('test key export failed');
  const wrapped = chunks.join('\n');
  const header = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  const footer = ['-----END', 'PRIVATE KEY-----'].join(' ');
  return `${header}\n${wrapped}\n${footer}`;
}
const target = { ...LOCAL_ROOM_PIN_SHEET_TARGET };
const row: RoomPinSheetRow = { sheetRow: 2, roomNumber: '101', canonicalPin: '101-1234', pinVersion: 3, effectiveAt: '2026-09-13T00:00:00.000Z', syncStatus: 'verified', reasonCode: 'PIN_CHANGE_CONFIRMED', environment: 'local' };
interface GridOptions {
  rowCount?: number;
  columnCount?: number;
  title?: string;
  spreadsheetId?: string;
  header?: readonly string[];
  invalidReceipt?: boolean;
  getStatus?: number;
  oauthStatus?: number;
}
const gridSheetId = 7;
const setupFootprint = { previousRoomCount: 0, previousTail: [] };
const liveDeadline = () => Date.now() + 5000;
const testKey = privatePem();

function readSheet(url: URL, board: unknown[][] = [], options: GridOptions = {}) {
  const spreadsheetId = options.spreadsheetId ?? target.spreadsheetId;
  if (url.searchParams.has('fields')) {
    expect(url.pathname).toBe('/v4/spreadsheets/' + target.spreadsheetId);
    return Response.json({ spreadsheetId, sheets: [{ properties: {
      sheetId: gridSheetId, title: options.title ?? target.tab, sheetType: 'GRID',
      gridProperties: { rowCount: options.rowCount ?? Math.max(1000, board.length + 1), columnCount: options.columnCount ?? 26 }
    } }] });
  }
  expect(url.pathname.endsWith('/values:batchGet')).toBe(true);
  expect(url.searchParams.get('valueRenderOption')).toBe('FORMULA');
  const range = url.searchParams.get('ranges');
  const match = range?.match(/!A(\d+):([AH])(\d+)$/);
  if (!match || !range?.startsWith("'" + target.tab + "'!")) throw new Error('unexpected test range');
  const first = Number(match[1]), last = Number(match[3]);
  const values = first === 1 ? [options.header ?? ROOM_PIN_SHEET_HEADERS]
    : board.slice(first - 2, last - 1).map(cells => cells.slice(0, match[2] === 'A' ? 1 : 8));
  return Response.json({ spreadsheetId, valueRanges: [{ range, majorDimension: 'ROWS', values }] });
}
function boardRow(roomNumber: string): string[] {
  return [roomNumber, roomNumber + '-test', '1', 'verified', row.effectiveAt, row.effectiveAt, 'FULL_RESYNC_REPAIR', row.environment];
}
function snapshot(count: number): RoomPinSheetRow[] {
  return Array.from({ length: count }, (_, index) => {
    const roomNumber = String(1001 + index);
    return { ...row, sheetRow: index + 2, roomNumber, canonicalPin: roomNumber + '-test', pinVersion: 1, reasonCode: 'FULL_RESYNC_REPAIR' };
  });
}
const sheetWrites = (calls: Array<{url: URL; init: RequestInit}>) =>
  calls.filter(call => call.init.method === 'POST' && call.url.hostname === 'sheets.googleapis.com');
async function harness(sheetCells: unknown[] | unknown[][] = [], writeStatus = 200, options: GridOptions = {}) {
  const calls: Array<{ url: URL; init: RequestInit }> = [], key = await testKey;
  const board: unknown[][] = Array.isArray(sheetCells[0]) ? sheetCells as unknown[][] : sheetCells.length ? [sheetCells] : [];
  const fetcher: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input)); calls.push({ url, init }); expect(init.redirect).toBe('error');
    if (url.hostname === 'oauth2.googleapis.com' && options.oauthStatus) return new Response(null, {status: options.oauthStatus});
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'synthetic_access_token_long_enough', expires_in: 3600, token_type: 'Bearer' });
    expect(url.hostname).toBe('sheets.googleapis.com');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer synthetic_access_token_long_enough');
    if (init.method === 'POST') {
      expect(url.pathname).toBe('/v4/spreadsheets/' + target.spreadsheetId + ':batchUpdate');
      const payload = JSON.parse(String(init.body)) as { requests: unknown[] };
      return writeStatus === 200 ? Response.json({ spreadsheetId: target.spreadsheetId, replies: options.invalidReceipt ? [] : payload.requests.map(() => ({})) }) : new Response(null, { status: writeStatus });
    }
    if (options.getStatus) return new Response(null, {status: options.getStatus});
    return readSheet(url, board, options);
  };
  return { provider: new GoogleSheetsPinProvider(target, { email: 'synthetic@project.iam.gserviceaccount.com', privateKeyPem: key }, fetcher), calls };
}

describe('Google Sheets PIN projection adapter', () => {
  afterEach(() => vi.useRealTimers());
  it('has no hosted approved target and fails before any provider use', () => {
    expect(() => assertApprovedRoomPinSheetTarget({ ...target, environment: 'production', projectRef: 'prod', spreadsheetId: 'same-looking-hosted-id-00000001' })).toThrowError(new RoomPinSheetProviderError('PROVIDER_CONFIGURATION_ERROR'));
    expect(() => assertApprovedRoomPinSheetTarget({ ...target, projectRef: '127.0.0.1' })).toThrowError(new RoomPinSheetProviderError('PROVIDER_CONFIGURATION_ERROR'));
    expect(() => assertApprovedRoomPinSheetTarget(target)).not.toThrow();
  });
  it('derives one stable source-approved target marker and rejects aliases', async () => {
    expect(approvedRoomPinSheetTarget('local', 'local')).toEqual(target);
    await expect(roomPinSheetTargetDigest(target)).resolves.toMatch(/^[0-9a-f]{64}$/);
    await expect(roomPinSheetTargetDigest({ ...target, tab: 'alias' })).rejects.toMatchObject({ reason: 'PROVIDER_CONFIGURATION_ERROR' });
  });
  it('uses a signed service-account assertion with only the Sheets scope', async () => {
    const value = await harness([]); await value.provider.inspect(row, Date.now() + 5000);
    const oauth = value.calls.find(call => call.url.hostname === 'oauth2.googleapis.com'); expect(oauth).toBeDefined();
    const body = oauth?.init.body as URLSearchParams;
    expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const segments = body.get('assertion')?.split('.') ?? []; expect(segments).toHaveLength(3); expect(segments[2]?.length).toBeGreaterThan(100);
    const decode = (segment: string) => JSON.parse(atob(segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - segment.length % 4) % 4)));
    expect(decode(segments[0] ?? '')).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claim = decode(segments[1] ?? '');
    expect(claim).toMatchObject({ iss: 'synthetic@project.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/spreadsheets', aud: 'https://oauth2.googleapis.com/token' });
    expect(claim.exp - claim.iat).toBe(3600);
    expect(JSON.stringify(value.provider)).toBe('{}');
  });
  it('redacts service-account material, assertions, and tokens from provider errors', async () => {
    const key = await privatePem(); let assertion = '';
    const transport: typeof fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth2.googleapis.com') {
        assertion = (init.body as URLSearchParams).get('assertion') ?? '';
        return Response.json({ access_token: 'synthetic_access_token_long_enough', expires_in: 3600, token_type: 'Bearer' });
      }
      return new Response(JSON.stringify({ error: `raw-${assertion}-synthetic_access_token_long_enough-${key}` }), { status: 403 });
    };
    const provider = new GoogleSheetsPinProvider(target, { email: 'synthetic@project.iam.gserviceaccount.com', privateKeyPem: key }, transport);
    let caught: unknown;
    try { await provider.inspect(row, Date.now() + 5000); } catch (error) { caught = error; }
    expect(caught).toMatchObject({ reason: 'AUTHORIZATION_FAILED', message: 'ROOM_PIN_SHEET_PROVIDER_FAILED' });
    const serialized = JSON.stringify(caught);
    expect(serialized).not.toContain(assertion); expect(serialized).not.toContain('synthetic_access_token'); expect(serialized).not.toContain('PRIVATE KEY');
  });
  it('treats exact equal version as current but repairs equal-version PIN or marker tampering', async () => {
    const exact = await harness([row.roomNumber, row.canonicalPin, '3', row.syncStatus, row.effectiveAt, 'ignored-clock', row.reasonCode, row.environment]);
    expect(await exact.provider.inspect(row, Date.now() + 5000)).toEqual({ outcome: 'current', sheetRow: 2 });
    for (const changed of [
      [row.roomNumber, '101-9999', '3', row.syncStatus, row.effectiveAt, '', row.reasonCode, row.environment],
      [row.roomNumber, row.canonicalPin, '3', 'stale', row.effectiveAt, '', row.reasonCode, row.environment]
    ]) expect(await (await harness(changed)).provider.inspect(row, Date.now() + 5000)).toEqual({ outcome: 'write', sheetRow: 2 });
  });
  it('finds room identity after a row move, blocks duplicates, and never overwrites another room', async () => {
    const moved = await harness([[], [], [row.roomNumber, row.canonicalPin, '2', row.syncStatus, row.effectiveAt, '', row.reasonCode, row.environment]]);
    expect(await moved.provider.inspect(row, Date.now() + 5000)).toEqual({ outcome: 'write', sheetRow: 4 });
    await moved.provider.write({ ...row, sheetRow: 4 }, Date.now() + 5000);
    const movedWrite = moved.calls.find(call => call.init.method === 'POST' && call.url.hostname === 'sheets.googleapis.com');
    expect(movedWrite).toBeDefined(); expect(JSON.parse(String(movedWrite?.init.body)).requests[1].updateCells.range).toMatchObject({sheetId: gridSheetId, startRowIndex: 3, endRowIndex: 4});
    const duplicate = await harness([[row.roomNumber], [row.roomNumber]]);
    await expect(duplicate.provider.inspect(row, Date.now() + 5000)).rejects.toMatchObject({ reason: 'PROVIDER_CONFIGURATION_ERROR' });
    const occupied = await harness([['102']]);
    await expect(occupied.provider.inspect(row, Date.now() + 5000)).rejects.toMatchObject({ reason: 'PROVIDER_CONFIGURATION_ERROR' });
  });
  it('looks up exact textual identities beyond the former limit without reading other PINs', async () => {
    const board = Array.from({length: 2051}, () => [] as string[]);
    board[0] = boardRow('1');
    board[1] = boardRow('001');
    board[2050] = boardRow('0001');
    const value = await harness(board);
    const candidate = { ...row, roomNumber: '0001' };
    await expect(value.provider.inspect(candidate, liveDeadline())).resolves.toEqual({ outcome: 'write', sheetRow: 2052 });
    const ranges = value.calls.filter(call => call.url.pathname.endsWith('values:batchGet')).map(call => call.url.searchParams.get('ranges'));
    expect(ranges).toEqual(['A1:H1', 'A2:A2049', 'A2050:A2052', 'A2052:H2052'].map(range => "'" + target.tab + "'!" + range));
    board[0] = boardRow('0001');
    const duplicate = await harness(board);
    await expect(duplicate.provider.inspect(candidate, liveDeadline())).rejects.toMatchObject({reason: 'PROVIDER_CONFIGURATION_ERROR'});
  });
  it('updates only the two changed room rows and preserves the intervening room', async () => {
    const board = [boardRow('101'), [...boardRow('102'), 'keep this note'], boardRow('103')];
    const untouched = [...board[1]!];
    const { provider, calls } = await harness(board);
    const updates = [
      { ...row, sheetRow: 2 },
      { ...row, sheetRow: 4, roomNumber: '103', canonicalPin: '103-test-new' }
    ];
    for (const update of updates) {
      const inspected = await provider.inspect(update, liveDeadline());
      expect(inspected).toEqual({ outcome: 'write', sheetRow: update.sheetRow });
      await provider.write(update, liveDeadline(), inspected);
    }
    const writes = sheetWrites(calls);
    expect(writes).toHaveLength(2);
    const result = [Array.from(ROOM_PIN_SHEET_HEADERS), ...board.map(cells => [...cells])];
    expect(writes.map(call => {
      const requests = JSON.parse(String(call.init.body)).requests as Array<{ updateCells: {
        range: { startRowIndex: number; endRowIndex: number };
        rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }>;
      } }>;
      expect(requests).toHaveLength(2);
      const [header, update] = requests.map(request => request.updateCells);
      if (!header || !update) throw new Error('expected header and one room update');
      expect(header.range).toMatchObject({ startRowIndex: 0, endRowIndex: 1 });
      for (const { range, rows } of [header, update]) {
        result[range.startRowIndex] = rows[0]!.values.map(cell => cell.userEnteredValue.stringValue);
      }
      return update.range;
    })).toEqual([
      { sheetId: gridSheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 8 },
      { sheetId: gridSheetId, startRowIndex: 3, endRowIndex: 4, startColumnIndex: 0, endColumnIndex: 8 }
    ]);
    expect(result[2]).toEqual(untouched);
    expect(result[0]).toEqual(ROOM_PIN_SHEET_HEADERS);
    expect([result[1]?.[1], result[3]?.[1]]).toEqual(updates.map(update => update.canonicalPin));
  });
  it('uses text cell values, the approved sheet ID and an exact single-room mutation range', async () => {
    const {provider, calls} = await harness([], 200, {rowCount: 1});
    const inspection = await provider.inspect(row, liveDeadline());
    expect(inspection).toEqual({outcome: 'write', sheetRow: 2});
    const beforeAuthorization = calls.length;
    await provider.write(row, liveDeadline(), inspection);
    expect(calls.slice(beforeAuthorization).map(call => call.init.method)).toEqual(['POST']);
    await expect(provider.write(row, liveDeadline(), inspection)).rejects.toMatchObject({reason: 'PROVIDER_CONFIGURATION_ERROR'});
    const [write] = sheetWrites(calls);
    const body = JSON.parse(String(write?.init.body));
    expect(body.includeSpreadsheetInResponse).toBe(false);
    expect(body.requests[0]).toEqual({appendDimension: {sheetId: gridSheetId, dimension: 'ROWS', length: 1}});
    expect(body.requests[1].updateCells.rows[0].values.map((cell: {userEnteredValue: {stringValue: string}}) => cell.userEnteredValue.stringValue)).toEqual(ROOM_PIN_SHEET_HEADERS);
    expect(body.requests[2].updateCells).toMatchObject({range: {sheetId: gridSheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 8}, fields: 'userEnteredValue'});
    expect(body.requests[2].updateCells.rows[0].values[1]).toEqual({userEnteredValue: {stringValue: row.canonicalPin}});
    expect(calls.every(call => !call.url.href.includes(row.canonicalPin))).toBe(true);
  });
  it.each([1, 121, 122, 303])('writes the %i-room snapshot in one atomic mutation, growing the grid if necessary', async count => {
    const rows = snapshot(count);
    const last = rows.at(-1); if (!last) throw new Error('missing test row');
    last.canonicalPin = ''; last.pinVersion = 0; last.syncStatus = 'unconfigured';
    const {provider, calls} = await harness([], 200, {rowCount: 100});
    const commit = await provider.prepareFullBoard(rows, liveDeadline(), setupFootprint);
    expect(sheetWrites(calls)).toHaveLength(0);
    await commit();
    expect(sheetWrites(calls)).toHaveLength(1);
    const body = JSON.parse(String(sheetWrites(calls)[0]?.init.body));
    expect(body.requests).toHaveLength(count + 1 > 100 ? 2 : 1);
    if (count + 1 > 100) expect(body.requests[0]).toEqual({appendDimension: {sheetId: gridSheetId, dimension: 'ROWS', length: count + 1 - 100}});
    const update = body.requests.at(-1).updateCells;
    expect(update).toMatchObject({fields: 'userEnteredValue', range: {sheetId: gridSheetId, startRowIndex: 0, endRowIndex: count + 1, startColumnIndex: 0, endColumnIndex: 8}});
    expect(update.rows).toHaveLength(count + 1);
    expect(update.rows[count].values.slice(0, 4)).toEqual([last.roomNumber, '', '0', 'unconfigured'].map(stringValue => ({userEnteredValue: {stringValue}})));
  });
  it('repairs damage in the settled range and clears only previously owned trailing values', async () => {
    const rows = snapshot(2);
    const board = [['corrupt'], [], boardRow('001'), boardRow('0001'), ['unrelated']];
    const {provider, calls} = await harness(board);
    const commit = await provider.prepareFullBoard(rows, liveDeadline(), {previousRoomCount: 3, previousTail: [
      {sheetRow: 4, roomNumbers: ['001']}, {sheetRow: 5, roomNumbers: ['230', '0001']}
    ]});
    await commit();
    const ranges = calls.filter(call => call.url.pathname.endsWith('values:batchGet')).map(call => call.url.searchParams.get('ranges')?.split('!').at(-1));
    expect(ranges).toEqual(['A1:H1', 'A4:H5']);
    const update = JSON.parse(String(sheetWrites(calls)[0]?.init.body)).requests[0].updateCells;
    expect(update.range).toEqual({sheetId: gridSheetId, startRowIndex: 0, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 8});
    expect(update.fields).toBe('userEnteredValue');
    expect(update.rows).toHaveLength(3);
  });
  it('protects a manual entry after a ten-room board may have shrunk to two and now needs five rooms', async () => {
    const previousTail = snapshot(10).slice(2).map(item => ({sheetRow: item.sheetRow, roomNumbers: [item.roomNumber]}));
    const {provider, calls} = await harness([[], [], [], ['manual entry']]);
    await expect(provider.prepareFullBoard(snapshot(5), liveDeadline(), {previousRoomCount: 2, previousTail})).rejects.toMatchObject({reason: 'PROVIDER_CONFIGURATION_ERROR'});
    expect(sheetWrites(calls)).toHaveLength(0);
  });
  it('recovers overlapping rows and clears an obsolete tail after an uncertain growth', async () => {
    const rows = snapshot(2).map((item, index) => {
      const roomNumber = index === 0 ? '1' : '4';
      return {...item, roomNumber, canonicalPin: roomNumber + '-test'};
    });
    const previousTail = [{sheetRow: 3, roomNumbers: ['2']}, {sheetRow: 4, roomNumbers: ['3']}];
    const {provider, calls} = await harness([boardRow('1'), boardRow('2'), boardRow('3'), ['note beyond historical extent']]);
    const commit = await provider.prepareFullBoard(rows, liveDeadline(), {previousRoomCount: 1, previousTail});
    await commit();
    const ranges = calls.filter(call => call.url.pathname.endsWith('values:batchGet')).map(call => call.url.searchParams.get('ranges')?.split('!').at(-1));
    expect(ranges).toEqual(['A1:H1', 'A3:H4']);
    const update = JSON.parse(String(sheetWrites(calls)[0]?.init.body)).requests[0].updateCells;
    expect(update.range.endRowIndex).toBe(4);
    expect(update.rows).toHaveLength(3);
    expect(update.rows[2].values[0]).toEqual({userEnteredValue: {stringValue: '4'}});
    // A current room is not authority to remove its data at an unrelated historical tail position.
    const foreignTail = await harness([boardRow('1'), boardRow('2'), boardRow('4')]);
    await expect(foreignTail.provider.prepareFullBoard(rows, liveDeadline(), {previousRoomCount: 1, previousTail})).rejects.toMatchObject({reason: 'PROVIDER_CONFIGURATION_ERROR'});
    expect(sheetWrites(foreignTail.calls)).toHaveLength(0);
  });
  it('accepts a matching existing projection on growth and refuses notes, formulas, aliases or wrong environment before a write', async () => {
    const rows = snapshot(2);
    const second = rows[1]; if (!second) throw new Error('missing second test row');
    rows[1] = {...second, roomNumber: '0001', canonicalPin: '0001-example'};
    const existing = boardRow('0001');
    const good = await harness([[], existing]);
    await (await good.provider.prepareFullBoard(rows, liveDeadline(), { previousRoomCount: 1, previousTail: [] }))();
    expect(sheetWrites(good.calls)).toHaveLength(1);
    const formula = [...existing]; formula[1] = '=OTHER()';
    const foreign = [...existing]; foreign[7] = 'elsewhere';
    for (const cells of [['operator note'], ['=CUSTOM()'], formula, boardRow('1'), foreign]) {
      const value = await harness([[], cells]);
      await expect(value.provider.prepareFullBoard(rows, liveDeadline(), {previousRoomCount: 1, previousTail: []})).rejects.toMatchObject({reason: 'PROVIDER_CONFIGURATION_ERROR'});
      expect(sheetWrites(value.calls)).toHaveLength(0);
    }
  });
  it('refuses unowned or missing shrink evidence and unsafe provider metadata', async () => {
    const rows = snapshot(1);
    const previousTail = [{sheetRow: 3, roomNumbers: ['999']}];
    for (const cells of [boardRow('0999'), ['operator note']]) {
      const value = await harness([[], cells]);
      await expect(value.provider.prepareFullBoard(rows, liveDeadline(), {previousRoomCount: 2, previousTail})).rejects.toMatchObject({reason:'PROVIDER_CONFIGURATION_ERROR'});
      expect(sheetWrites(value.calls)).toHaveLength(0);
    }
    for (const options of [{columnCount: 7}, {title: 'alias'}, {spreadsheetId: 'different'}, {header: ['notes']}]) {
      const value = await harness([], 200, options);
      await expect(value.provider.prepareFullBoard(rows, liveDeadline(), setupFootprint)).rejects.toMatchObject({reason:'PROVIDER_CONFIGURATION_ERROR'});
      expect(sheetWrites(value.calls)).toHaveLength(0);
    }
    const value = await harness([]);
    const first = rows[0]; if (!first) throw new Error('missing first test row');
    for (const input of [[], [first, {...first, sheetRow: 3}], [{...first, sheetRow: 3}]]) {
      await expect(value.provider.prepareFullBoard(input, liveDeadline(), setupFootprint)).rejects.toMatchObject({reason:'PROVIDER_CONFIGURATION_ERROR'});
    }
    await expect(value.provider.prepareFullBoard(rows, liveDeadline(), {previousRoomCount: 3, previousTail})).rejects.toMatchObject({reason: 'PROVIDER_CONFIGURATION_ERROR'});
    expect(value.calls).toHaveLength(0);
  });
  it('marks a missing write receipt as uncertain without echoing provider or room data', async () => {
    const value = await harness([], 200, {invalidReceipt: true});
    const commit = await value.provider.prepareFullBoard(snapshot(1), liveDeadline(), setupFootprint);
    await expect(commit()).rejects.toMatchObject({reason:'WRITE_OUTCOME_UNCERTAIN', message:'ROOM_PIN_SHEET_PROVIDER_FAILED'});
    expect(sheetWrites(value.calls)).toHaveLength(1);
  });
  it('blocks a sheet-ahead version and wrong room/environment identity', async () => {
    for (const cells of [
      [row.roomNumber, row.canonicalPin, '4', row.syncStatus, row.effectiveAt, '', row.reasonCode, row.environment],
      ['102', row.canonicalPin, '3', row.syncStatus, row.effectiveAt, '', row.reasonCode, row.environment],
      [row.roomNumber, row.canonicalPin, '3', row.syncStatus, row.effectiveAt, '', row.reasonCode, 'production']
    ]) await expect((await harness(cells)).provider.inspect(row, Date.now() + 5000)).rejects.toMatchObject({ reason: 'PROVIDER_CONFIGURATION_ERROR', message: 'ROOM_PIN_SHEET_PROVIDER_FAILED' });
  });
  it.each([[401, 'AUTHENTICATION_FAILED'], [403, 'AUTHORIZATION_FAILED'], [429, 'RATE_LIMITED'], [503, 'WRITE_OUTCOME_UNCERTAIN']] as const)('classifies provider HTTP %i without exposing provider data', async (status, reason) => {
    const value = await harness([], status);
    await expect(value.provider.write(row, Date.now() + 5000)).rejects.toMatchObject({ reason, message: 'ROOM_PIN_SHEET_PROVIDER_FAILED' });
    await expect(value.provider.write(row, Date.now() + 5000)).rejects.not.toHaveProperty('cause');
  });
  it.each([408, 500, 504])('preserves an uncertain full-write outcome on HTTP %i after POST', async status => {
    const value = await harness([], status, {rowCount: 1});
    const commit = await value.provider.prepareFullBoard(snapshot(2), liveDeadline(), setupFootprint);
    expect(sheetWrites(value.calls)).toHaveLength(0);
    await expect(commit()).rejects.toMatchObject({reason: 'WRITE_OUTCOME_UNCERTAIN'});
    expect(sheetWrites(value.calls)).toHaveLength(1);
  });
  it.each([{getStatus: 503}, {oauthStatus: 503}])('retries read-only outages before issuing any write', async options => {
    const value = await harness([], 200, options);
    await expect(value.provider.prepareFullBoard(snapshot(2), liveDeadline(), setupFootprint)).rejects.toMatchObject({reason: 'PROVIDER_UNAVAILABLE'});
    expect(sheetWrites(value.calls)).toHaveLength(0);
  });
  it('shares one absolute deadline across OAuth/read and treats only an aborted write as uncertain', async () => {
    const key = await privatePem(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-13T00:00:00Z'));
    const transport: typeof fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'synthetic_access_token_long_enough', expires_in: 3600, token_type: 'Bearer' });
      return await new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('raw sheet value', 'AbortError')), { once: true }));
    };
    const provider = new GoogleSheetsPinProvider(target, { email: 'synthetic@project.iam.gserviceaccount.com', privateKeyPem: key }, transport, Date.now);
    const read = provider.inspect(row, Date.now() + 1000); const readAssertion = expect(read).rejects.toMatchObject({ reason: 'PROVIDER_UNAVAILABLE', message: 'ROOM_PIN_SHEET_PROVIDER_FAILED' });
    await vi.advanceTimersByTimeAsync(1000); await readAssertion;
    const writeTransport: typeof fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'second_synthetic_access_token', expires_in: 3600, token_type: 'Bearer' });
      if (init.method === 'GET') return readSheet(url);
      return await new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('raw sheet value', 'AbortError')), { once: true }));
    };
    const writeProvider = new GoogleSheetsPinProvider(target, { email: 'synthetic@project.iam.gserviceaccount.com', privateKeyPem: key }, writeTransport, Date.now);
    const inspection = await writeProvider.inspect(row, Date.now() + 5000);
    const write = writeProvider.write(row, Date.now() + 1000, inspection); const writeAssertion = expect(write).rejects.toMatchObject({ reason: 'WRITE_OUTCOME_UNCERTAIN', message: 'ROOM_PIN_SHEET_PROVIDER_FAILED' });
    await vi.advanceTimersByTimeAsync(0); await vi.advanceTimersByTimeAsync(1000); await writeAssertion;
  });
  it('applies the same absolute deadline while streaming provider response bodies', async () => {
    const key = await privatePem(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-13T00:00:00Z'));
    const hangingBody = () => new ReadableStream<Uint8Array>({ start() { /* intentionally never closes */ } });
    const inspectTransport: typeof fetch = async input => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'synthetic_access_token_long_enough', expires_in: 3600, token_type: 'Bearer' });
      return new Response(hangingBody(), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const inspectProvider = new GoogleSheetsPinProvider(target, { email: 'synthetic@project.iam.gserviceaccount.com', privateKeyPem: key }, inspectTransport, Date.now);
    const inspect = inspectProvider.inspect(row, Date.now() + 1000); const inspectAssertion = expect(inspect).rejects.toMatchObject({ reason: 'PROVIDER_UNAVAILABLE' });
    await vi.advanceTimersByTimeAsync(1000); await inspectAssertion;

    let writes = 0;
    const writeTransport: typeof fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'second_synthetic_access_token', expires_in: 3600, token_type: 'Bearer' });
      if (init.method === 'GET') return readSheet(url);
      writes++; return new Response(hangingBody(), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const writeProvider = new GoogleSheetsPinProvider(target, { email: 'synthetic@project.iam.gserviceaccount.com', privateKeyPem: key }, writeTransport, Date.now);
    const inspection = await writeProvider.inspect(row, Date.now() + 5000);
    const write = writeProvider.write(row, Date.now() + 1000, inspection); const writeAssertion = expect(write).rejects.toMatchObject({ reason: 'WRITE_OUTCOME_UNCERTAIN' });
    await vi.advanceTimersByTimeAsync(1000); await writeAssertion; expect(writes).toBe(1);
  });
});
