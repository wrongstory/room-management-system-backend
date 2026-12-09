-- #682. Keep cancellation and scheduled admission serialized by the existing
-- reservation command lock. A scheduled arrival is not an actual admission.
do $migration$
declare
  definition text := pg_get_functiondef(
    'public.cancel_reservation(uuid,uuid,bigint,text,text,text)'::regprocedure);
  previous_guard constant text := $guard$if v_reservation.status <> 'active'
    or v_reservation.actual_check_in_at is not null
    or now() >= v_reservation.check_in_at then$guard$;
  scheduled_check constant text := 'or now() >= v_reservation.check_in_at then';
begin
  -- Historical installations may store the same function body with CRLF.
  if cardinality(string_to_array(replace(definition, E'\r\n', E'\n'),
                                replace(previous_guard, E'\r\n', E'\n'))) <> 2
     or cardinality(string_to_array(definition, scheduled_check)) <> 2 then
    raise exception 'UNEXPECTED_RESERVATION_CANCEL_GUARD';
  end if;
  execute replace(definition, scheduled_check, 'or v_reservation.actual_checkout_at is not null then');
end
$migration$;
