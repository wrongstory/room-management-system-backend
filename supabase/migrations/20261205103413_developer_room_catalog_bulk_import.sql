-- #632: developer-only two-sheet import. Read and compare existing master data;
-- never apply edits or deletions to it.
alter table private.developer_catalog_previews
  drop constraint developer_catalog_previews_preview_kind_check,
  add constraint developer_catalog_previews_preview_kind_check
    check (preview_kind in ('room_type_capacity','room_deactivation','room_catalog_import'));

-- A database-local signing key enables read-only, short-lived previews. The
-- key is generated at installation and is never part of API execution results.
create table private.room_import_signing_key (
  singleton boolean primary key check (singleton),
  key_bytes bytea not null check (octet_length(key_bytes)=32)
);
alter table private.room_import_signing_key enable row level security;
alter table private.room_import_signing_key force row level security;
revoke all on private.room_import_signing_key from public,anon,authenticated,service_role;
insert into private.room_import_signing_key values(true,extensions.gen_random_bytes(32));

-- Header = 4-byte expiry (unix seconds) + 6-byte nonce. The remaining 22
-- bytes are an HMAC of that header, both principals, the file and current plan.
create function private.sign_room_import(p_header text,p_actor uuid,p_session uuid,p_workbook_hash text,p_plan jsonb)
returns text language sql stable strict set search_path='' as $$
  select p_header||left(encode(extensions.hmac(convert_to(jsonb_build_array(
    'room-import-v1',p_header,p_actor,p_session,p_workbook_hash,
    encode(extensions.digest(p_plan::text,'sha256'),'hex'))::text,'UTF8'),key_bytes,'sha256'),'hex'),44)
  from private.room_import_signing_key where singleton
$$;

create function private.room_import_integer(p_value jsonb, p_min integer, p_max integer)
returns integer language sql immutable strict set search_path='' as $$
  select case when jsonb_typeof(p_value)='number' then
    case when (p_value::text)::numeric between p_min and p_max
              and trunc((p_value::text)::numeric)=(p_value::text)::numeric
         then ((p_value::text)::numeric)::integer end end
$$;

create function private.assert_room_import_actor(p_actor uuid, p_session uuid)
returns void language plpgsql volatile security definer set search_path='' as $$
declare auth_id uuid;
begin
  select auth_user_id into auth_id from public.profiles where id=p_actor;
  perform private.assert_developer_operation_actor(p_actor,auth_id,p_session::text);
exception when insufficient_privilege then
  raise exception using errcode='42501',message='DEVELOPER_REQUIRED';
end $$;

-- Validate row anchors before examining cells. A bad workbook envelope, an
-- unknown column or an unaddressable row is not a per-cell data error.
create function private.assert_room_import_workbook(p_workbook jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare sheet text; cells jsonb; cell jsonb; columns text[];
begin
  if jsonb_typeof(p_workbook) is distinct from 'object'
     or octet_length(p_workbook::text)>1048576 then
    raise exception using errcode='22023',message='INVALID_ROOM_IMPORT';
  end if;
  if (p_workbook - array['roomTypes','rooms']::text[]) <> '{}'::jsonb
     or jsonb_typeof(p_workbook->'roomTypes') is distinct from 'array'
     or jsonb_typeof(p_workbook->'rooms') is distinct from 'array' then
    raise exception using errcode='22023',message='INVALID_ROOM_IMPORT';
  end if;
  if jsonb_array_length(p_workbook->'roomTypes')+jsonb_array_length(p_workbook->'rooms')=0 then
    raise exception using errcode='22023',message='INVALID_ROOM_IMPORT';
  end if;
  foreach sheet in array array['roomTypes','rooms'] loop
    cells:=p_workbook->sheet;
    columns:=case sheet when 'roomTypes' then array['rowNumber','code','name','baseOccupancy','maxOccupancy','defaultDurationMinutes','baseCleaningFee']
                        else array['rowNumber','roomNumber','roomTypeCode'] end;
    if jsonb_array_length(cells)>500 then
      raise exception using errcode='22023',message='INVALID_ROOM_IMPORT';
    end if;
    for cell in select value from jsonb_array_elements(cells) loop
      if jsonb_typeof(cell) is distinct from 'object' then
        raise exception using errcode='22023',message='INVALID_ROOM_IMPORT';
      end if;
      if (cell-columns)<>'{}'::jsonb or private.room_import_integer(cell->'rowNumber',2,1000000) is null then
        raise exception using errcode='22023',message='INVALID_ROOM_IMPORT';
      end if;
    end loop;
  end loop;
end $$;

-- One statement snapshot for both sheets. Aggregate deterministic row outcomes
-- plus a private digest of the identities and versions that informed them.
create function private.room_import_plan(p_workbook jsonb)
returns jsonb language sql stable set search_path='' as $$
  with type_rows as (
    select src.ord, private.room_import_integer(j->'rowNumber',2,1000000) row_no,
      j->>'code' code, j->>'name' name,
      jsonb_typeof(j->'code')='string' and jsonb_typeof(j->'name')='string' text_cells,
      private.room_import_integer(j->'baseOccupancy',1,2147483647) base,
      private.room_import_integer(j->'maxOccupancy',1,2147483647) maximum,
      private.room_import_integer(j->'defaultDurationMinutes',1,10080) duration,
      private.room_import_integer(j->'baseCleaningFee',0,1073741823) fee
    from jsonb_array_elements(p_workbook->'roomTypes') with ordinality src(j,ord)
  ), type_decisions as (
    select t.ord,t.row_no,t.code,rt.id,rt.version,
      case
        when count(*) over(partition by t.row_no)>1 then 'DUPLICATE_ROW'
        when t.text_cells is not true or t.code !~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'
          or char_length(t.name) not between 1 and 160 or t.name !~ '[^[:space:]]'
          or t.name ~ '[[:cntrl:]]' or t.base is null or t.maximum is null or t.maximum<t.base
          or t.duration is null or t.fee is null then 'INVALID_ROW'
        when count(*) over(partition by t.code)>1 then 'DUPLICATE_TYPE_CODE'
        when not rt.active then 'TYPE_INACTIVE'
        when rt.id is not null and (rt.name,rt.default_guest_count,rt.max_guest_count,rt.default_duration_minutes,rt.base_cleaning_fee)
              is distinct from (t.name,t.base,t.maximum,t.duration,t.fee) then 'TYPE_MISMATCH'
      end reason
    from type_rows t left join public.room_types rt on rt.code=t.code
  ), import_types as (
    select code,bool_and(reason is null) valid from type_decisions group by code
  ), room_rows as (
    select src.ord,private.room_import_integer(j->'rowNumber',2,1000000) row_no,
      j->>'roomNumber' num,j->>'roomTypeCode' code,
      jsonb_typeof(j->'roomNumber')='string' and jsonb_typeof(j->'roomTypeCode')='string' text_cells
    from jsonb_array_elements(p_workbook->'rooms') with ordinality src(j,ord)
  ), room_decisions as (
    select r.ord,r.row_no,rm.id,rm.state_version,rt.id type_id,rt.version type_version,
      case
        when count(*) over(partition by r.row_no)>1 then 'DUPLICATE_ROW'
        when r.text_cells is not true or r.num !~ '^[0-9]{1,4}$'
          or r.code !~ '^[A-Za-z][A-Za-z0-9_]{0,63}$' then 'INVALID_ROW'
        when count(*) over(partition by r.num)>1 then 'DUPLICATE_ROOM_NUMBER'
        when not rm.active then 'ROOM_INACTIVE'
        when not rt.active then 'TYPE_INACTIVE'
        when not imported.valid then 'TYPE_INVALID'
        when rt.id is null and imported.code is null then 'TYPE_NOT_FOUND'
        when rm.id is not null and rm.room_type_id is distinct from rt.id then 'ROOM_TYPE_MISMATCH'
      end reason
    from room_rows r left join public.rooms rm on rm.room_number=r.num
    left join public.room_types rt on rt.code=r.code
    left join import_types imported on imported.code=r.code
  ), results as (
    select 0 part,'roomTypes' sheet,ord,row_no,id,reason,jsonb_build_array(id,version) binding from type_decisions
    union all
    select 1,'rooms',ord,row_no,id,reason,jsonb_build_array(id,state_version,type_id,type_version) from room_decisions
  ), grouped as (
    select count(*) filter (where reason is not null) errors,
      count(*) filter (where reason is null and id is null and part=0) new_types,
      count(*) filter (where reason is null and id is null and part=1) new_rooms,
      count(*) filter (where reason is null and id is not null) unchanged,
      jsonb_agg(jsonb_build_object('sheet',sheet,'rowNumber',row_no,'status',
        case when reason is not null then 'error' when id is null then 'new' else 'unchanged' end,
        'reasonCode',reason) order by part,ord) rows,
      encode(extensions.digest(jsonb_agg(binding order by part,ord)::text,'sha256'),'hex') binding_hash
    from results
  )
  select jsonb_build_object('canApply',errors=0,'rows',rows,'bindingHash',binding_hash,
    'counts',jsonb_build_object('newTypes',new_types,'newRooms',new_rooms,'unchanged',unchanged,'errors',errors))
  from grouped
$$;

create function public.preview_developer_room_catalog_import(
  p_actor_profile_id uuid,p_session_id uuid,p_workbook jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare plan jsonb; fingerprint text; expiry timestamptz; header text;
begin
  perform private.assert_room_import_actor(p_actor_profile_id,p_session_id);
  perform private.assert_room_import_workbook(p_workbook);
  plan:=private.room_import_plan(p_workbook);
  if (plan->>'canApply')::boolean then
    perform private.assert_room_import_actor(p_actor_profile_id,p_session_id);
    expiry:=date_trunc('second',clock_timestamp())+interval '5 minutes';
    header:=lpad(to_hex(extract(epoch from expiry)::bigint),8,'0')||encode(extensions.gen_random_bytes(6),'hex');
    fingerprint:=private.sign_room_import(header,p_actor_profile_id,p_session_id,
      encode(extensions.digest(p_workbook::text,'sha256'),'hex'),plan);
    if fingerprint is null then raise exception using errcode='55000',message='ROOM_IMPORT_UNAVAILABLE'; end if;
  end if;
  return (plan-'bindingHash')||jsonb_build_object('impactFingerprint',fingerprint,'expiresAt',expiry);
end $$;

create function public.apply_developer_room_catalog_import(
  p_actor_profile_id uuid,p_session_id uuid,p_impact_fingerprint text,p_workbook jsonb,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  command_type constant text:='developer.room_catalog.import';
  preview private.developer_catalog_previews; workbook_hash text; plan jsonb; result jsonb; now_at timestamptz;
  expiry timestamptz; expected_fingerprint text; import_id uuid;
  inserted_types integer; inserted_rooms integer;
begin
  perform private.assert_room_import_actor(p_actor_profile_id,p_session_id);
  if p_impact_fingerprint is null or p_impact_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='INVALID_ROOM_IMPORT';
  end if;
  perform private.assert_room_import_workbook(p_workbook);
  workbook_hash:=encode(extensions.digest(p_workbook::text,'sha256'),'hex');
  -- A receipt is scoped to its actor and input. Bind even replays to the live
  -- session which obtained this particular preview, before returning its result.
  result:=private.replay_command(p_actor_profile_id,command_type,p_idempotency_key,p_request_hash);
  perform private.assert_room_import_actor(p_actor_profile_id,p_session_id);
  if result is not null then
    select * into preview from private.developer_catalog_previews where impact_fingerprint=p_impact_fingerprint
      and preview_kind='room_catalog_import' and actor_profile_id=p_actor_profile_id;
    if found and (preview.request_payload->>'sessionDigest') is distinct from private.operation_secret_digest(p_session_id::text) then
      raise exception using errcode='40001',message='STALE_VERSION';
    end if;
    if preview.id is null or (preview.request_payload->>'workbookHash') is distinct from workbook_hash
       or not exists(select 1 from private.command_executions receipt where receipt.actor_profile_id=p_actor_profile_id
      and receipt.command_type='developer.room_catalog.import' and receipt.idempotency_key=p_idempotency_key
      and receipt.entity_id=preview.id) then
      raise exception using errcode='23505',message='IDEMPOTENCY_KEY_REUSED';
    end if;
    return result;
  end if;
  expiry:=to_timestamp((('x'||left(p_impact_fingerprint,8))::bit(32)::bigint)::double precision);
  if expiry<=clock_timestamp() or expiry>clock_timestamp()+interval '5 minutes' then
    raise exception using errcode='40001',message='STALE_VERSION';
  end if;
  -- Share the catalog lock order with normal price/reservation commands.
  -- Row locks cover existing subjects. Unique constraints close the gap for
  -- missing types or rooms concurrently inserted by the single-room API.
  perform pg_advisory_xact_lock(hashtextextended('room-management:reservation-command',0));
  perform rt.id from public.room_types rt where rt.code in (
    select j->>'code' from jsonb_array_elements(p_workbook->'roomTypes') j union
    select j->>'roomTypeCode' from jsonb_array_elements(p_workbook->'rooms') j
  ) order by rt.id for update;
  perform rm.id from public.rooms rm where rm.room_number in (
    select j->>'roomNumber' from jsonb_array_elements(p_workbook->'rooms') j
  ) order by rm.id for update;
  perform private.assert_room_import_actor(p_actor_profile_id,p_session_id);
  plan:=private.room_import_plan(p_workbook);
  expected_fingerprint:=private.sign_room_import(left(p_impact_fingerprint,20),p_actor_profile_id,p_session_id,workbook_hash,plan);
  if not (plan->>'canApply')::boolean or
    extensions.digest(expected_fingerprint,'sha256') is distinct from extensions.digest(p_impact_fingerprint,'sha256')
    or expiry<=clock_timestamp() or exists(select 1 from private.developer_catalog_previews
      where impact_fingerprint=p_impact_fingerprint) then
    raise exception using errcode='40001',message='STALE_VERSION';
  end if;
  perform private.assert_room_import_actor(p_actor_profile_id,p_session_id);
  begin
    insert into public.room_types(code,name,base_cleaning_fee,default_duration_minutes,default_guest_count,max_guest_count)
    select j->>'code',j->>'name',private.room_import_integer(j->'baseCleaningFee',0,1073741823),
      private.room_import_integer(j->'defaultDurationMinutes',1,10080),
      private.room_import_integer(j->'baseOccupancy',1,2147483647),private.room_import_integer(j->'maxOccupancy',1,2147483647)
    from jsonb_array_elements(p_workbook->'roomTypes') j join jsonb_array_elements(plan->'rows') outcome
      on outcome->>'sheet'='roomTypes' and outcome->>'status'='new' and outcome->'rowNumber'=j->'rowNumber'
    order by j->>'code';
    get diagnostics inserted_types=row_count;
    insert into public.rooms(room_number,room_type_id,elevator_zone,data_status,active)
    select j->>'roomNumber',rt.id,null,'verification_required',true
    from jsonb_array_elements(p_workbook->'rooms') j join jsonb_array_elements(plan->'rows') outcome
      on outcome->>'sheet'='rooms' and outcome->>'status'='new' and outcome->'rowNumber'=j->'rowNumber'
    join public.room_types rt on rt.code=j->>'roomTypeCode' order by j->>'roomNumber';
    get diagnostics inserted_rooms=row_count;
  exception when unique_violation then
    raise exception using errcode='40001',message='STALE_VERSION';
  end;
  if inserted_types<>(plan#>>'{counts,newTypes}')::integer or inserted_rooms<>(plan#>>'{counts,newRooms}')::integer then
    raise exception using errcode='40001',message='STALE_VERSION';
  end if;
  now_at:=clock_timestamp();
  if expiry<=now_at then
    raise exception using errcode='40001',message='STALE_VERSION';
  end if;
  perform private.assert_room_import_actor(p_actor_profile_id,p_session_id);
  result:=jsonb_build_object('createdTypes',inserted_types,'createdRooms',inserted_rooms,'skippedRows',plan#>'{counts,unchanged}');
  import_id:=gen_random_uuid();
  insert into private.developer_catalog_previews(id,actor_profile_id,preview_kind,entity_id,expected_version,
    request_payload,impact_payload,impact_fingerprint,evaluated_at,expires_at,consumed_at)
  values(import_id,p_actor_profile_id,'room_catalog_import',import_id,1,
    jsonb_build_object('workbookHash',workbook_hash,'sessionDigest',private.operation_secret_digest(p_session_id::text)),
    '{}'::jsonb,p_impact_fingerprint,expiry-interval '5 minutes',expiry,now_at);
  if inserted_types+inserted_rooms>0 then
    insert into public.audit_events(actor_profile_id,actor_display_name_snapshot,event_type,entity_type,
      entity_id,effective_at,reason_code,after_state,request_hash,idempotency_key)
    select p.id,p.display_name,'room.catalog_imported','room_catalog_import',import_id,now_at,
      'ROOM_CATALOG_IMPORT',result,p_request_hash,private.audit_command_key(p.id,command_type,p_idempotency_key)
      from public.profiles p where p.id=p_actor_profile_id;
  end if;
  perform private.complete_command(p_actor_profile_id,command_type,p_idempotency_key,p_request_hash,import_id,result);
  return result;
end $$;

alter function private.operation_http_route(text) rename to operation_http_route_before_room_import;
create function private.operation_http_route(p_route text) returns jsonb language sql immutable set search_path='' as $$
  select case p_route
    when 'applyDeveloperRoomCatalogImport' then jsonb_build_object(
      'routeId',p_route,'kind','BUSINESS_WRITE','authority','ACTIVE_SESSION','hashMode','CALLER',
      'commandName','developer.room_catalog.import','keyArgument','p_idempotency_key')
    else private.operation_http_route_before_room_import(p_route) end
$$;

revoke all on function private.room_import_integer(jsonb,integer,integer),private.assert_room_import_actor(uuid,uuid),
  private.assert_room_import_workbook(jsonb),private.room_import_plan(jsonb),private.sign_room_import(text,uuid,uuid,text,jsonb),
  private.operation_http_route(text),private.operation_http_route_before_room_import(text)
  from public,anon,authenticated,service_role;
revoke all on function public.preview_developer_room_catalog_import(uuid,uuid,jsonb),
  public.apply_developer_room_catalog_import(uuid,uuid,text,jsonb,text,text) from public,anon,authenticated,service_role;
grant execute on function public.preview_developer_room_catalog_import(uuid,uuid,jsonb),
  public.apply_developer_room_catalog_import(uuid,uuid,text,jsonb,text,text) to service_role;
