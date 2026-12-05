-- #632 Preserve room numbers as registered. The day folder retains its empty scope.
alter table private.photo_drive_identities
  drop constraint photo_drive_identities_room_number_check,
  add constraint photo_drive_identities_room_number_check check (room_number ~ '^[0-9]{1,4}$');
alter table private.photo_drive_folder_identities
  drop constraint photo_drive_folder_identities_scope_room_number_check,
  add constraint photo_drive_folder_identities_scope_room_number_check
    check (scope_room_number = '' or scope_room_number ~ '^[0-9]{1,4}$');
alter table private.photo_storage_names
  drop constraint photo_storage_names_room_number_check,
  add constraint photo_storage_names_room_number_check check (room_number ~ '^[0-9]{1,4}$');
alter table private.post_approval_issue_provider_objects
  drop constraint post_approval_issue_provider_objects_room_number_check,
  add constraint post_approval_issue_provider_objects_room_number_check check (room_number ~ '^[0-9]{1,4}$');

-- Replace only the room validation in the installed function bodies, retaining
-- subsequent changes to session, lease, idempotency and photo retention checks.
do $migration$
declare
  signature regprocedure;
  source text;
  old_check constant text := '''^[0-9]{3}$''';
  new_check constant text := '''^[0-9]{1,4}$''';
begin
  foreach signature in array array[
    'private.photo_storage_file_name(date,text,text,bigint,text)'::regprocedure,
    'private.post_approval_issue_upload_command(uuid,uuid,text,jsonb)'::regprocedure
  ] loop
    source := pg_get_functiondef(signature);
    if (length(source) - length(replace(source, old_check, ''))) <> length(old_check) then
      raise exception 'Unexpected room validation in %', signature;
    end if;
    execute replace(source, old_check, new_check);
  end loop;
  signature := 'public.create_developer_room(uuid,uuid,text,uuid,bigint,text,text,text)'::regprocedure;
  source := pg_get_functiondef(signature);
  if (length(source) - length(replace(source, 'v_room_number !~ ''^[0-9]{1,20}$''', '')))
      <> length('v_room_number !~ ''^[0-9]{1,20}$''') then
    raise exception 'Unexpected single-room creation validation in %', signature;
  end if;
  execute replace(source, 'v_room_number !~ ''^[0-9]{1,20}$''', 'v_room_number !~ ''^[0-9]{1,4}$''');
end
$migration$;
