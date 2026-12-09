alter table public.children add column if not exists notes text;

create or replace function public.replace_daycare_roster(p_user_id text, p_month date, p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  child_row public.children%rowtype;
  assignment_row public.classroom_assignments%rowtype;
  new_child_id public.children.id%type;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id, 0));
  if jsonb_array_length(p_rows) = 0 then
    raise exception using errcode = '22023', message = 'The roster is empty.';
  end if;

  delete from public.classroom_assignments where user_id = p_user_id;
  delete from public.children where user_id = p_user_id;

  for item in select value from jsonb_array_elements(p_rows) loop
    child_row := jsonb_populate_record(null::public.children, item);
    assignment_row := jsonb_populate_record(null::public.classroom_assignments, item);
    if not exists (
      select 1 from public.classrooms where id = assignment_row.classroom_id and user_id = p_user_id
    ) then
      raise exception using errcode = '22023', message = 'A classroom is no longer available for this account.';
    end if;

    insert into public.children (user_id, first_name, last_name, dob, notes)
    values (p_user_id, child_row.first_name, child_row.last_name, child_row.dob, child_row.notes)
    returning id into new_child_id;

    insert into public.classroom_assignments (user_id, child_id, classroom_id, month, schedule)
    values (p_user_id, new_child_id, assignment_row.classroom_id, p_month, assignment_row.schedule);
  end loop;

  return jsonb_array_length(p_rows);
end;
$$;

revoke execute on function public.replace_daycare_roster(text, date, jsonb) from public, anon, authenticated;
grant execute on function public.replace_daycare_roster(text, date, jsonb) to service_role;
