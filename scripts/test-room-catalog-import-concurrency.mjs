import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

// Reuse the already-isolated developer, three connections and observed lock
// barrier from the final catalog suite. This module never starts or resets DBs.
export async function testRoomCatalogImportConcurrency({ query, contend, developer, session }) {
  const hash = value => createHash('sha256').update(value).digest('hex');
  const workbook = numbers => ({
    roomTypes: [],
    rooms: numbers.map((roomNumber, index) => ({ rowNumber: index + 2, roomNumber, roomTypeCode: 'standard' })),
  });
  const preview = async (numbers, activeSession = session) => {
    const sheets = workbook(numbers);
    const { rows } = await query(
      'select public.preview_developer_room_catalog_import($1,$2,$3::jsonb) as preview',
      [developer, activeSession, sheets],
    );
    assert.equal(rows[0].preview.canApply, true);
    assert.equal(rows[0].preview.counts.newRooms, numbers.length);
    return { fingerprint: rows[0].preview.impactFingerprint, sheets };
  };
  const apply = ({ fingerprint, sheets }, key, activeSession = session) => ({
    text: 'select public.apply_developer_room_catalog_import($1,$2,$3,$4::jsonb,$5,$6) as result',
    values: [developer, activeSession, fingerprint, sheets, key, hash(JSON.stringify([fingerprint, sheets]))],
  });

  const first = apply(await preview(['0601']), 'catalog-import-same-key');
  await contend(first, first, 'replay');
  const firstImport = apply(await preview(['0602']), 'catalog-import-first-file');
  const overlappingImport = apply(await preview(['0602', '0603']), 'catalog-import-overlap-file');
  await contend(firstImport, overlappingImport, ['40001', 'STALE_VERSION']);

  const { rows: [type] } = await query("select id,version from public.room_types where code='standard'");
  const competingImport = apply(await preview(['0604', '0605']), 'catalog-import-single-race');
  const singleCreate = {
    text: "select public.create_developer_room($1,$2,'0605',$3,$4,'ROOM_CATALOG_ADD',$5,$6) as result",
    values: [developer, randomUUID(), type.id, type.version, 'catalog-import-single-create', hash('single-create')],
  };
  await contend(singleCreate, competingImport, ['40001', 'STALE_VERSION']);

  const secondSession = randomUUID();
  await query(`insert into auth.sessions(id,user_id,created_at,updated_at,not_after)
    select $1,auth_user_id,now(),now(),now()+interval '1 hour' from public.profiles where id=$2`,
  [secondSession, developer]);
  const beforeRevocation = apply(await preview(['0606']), 'catalog-import-live-session');
  const revoked = apply(await preview(['0607'], secondSession), 'catalog-import-revoked', secondSession);
  await contend(beforeRevocation, revoked, ['42501', 'DEVELOPER_REQUIRED'],
    () => query('update auth.sessions set not_after=clock_timestamp() where id=$1', [secondSession]));

  const { rows: [effects] } = await query(`
    select (select array_agg(room_number order by room_number) from public.rooms
             where room_number between '0601' and '0607') numbers,
           (select count(*)::integer from public.audit_events where event_type='room.catalog_imported') audits,
           (select count(*)::integer from private.command_executions where command_type='developer.room_catalog.import') receipts`);
  assert.deepEqual(effects, { numbers: ['0601','0602','0605','0606'], audits: 3, receipts: 3 });
}
