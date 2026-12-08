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

    insert into public.children (user_id, first_name, last_name, dob)
    values (p_user_id, child_row.first_name, child_row.last_name, child_row.dob)
    returning id into new_child_id;

    insert into public.classroom_assignments (user_id, child_id, classroom_id, month, schedule)
    values (p_user_id, new_child_id, assignment_row.classroom_id, p_month, assignment_row.schedule);
  end loop;

  return jsonb_array_length(p_rows);
end;
$$;

create or replace function public.save_daycare_assignments(p_user_id text, p_assignments jsonb, p_new_children jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  child_row public.children%rowtype;
  assignment_row public.classroom_assignments%rowtype;
  new_child_id public.children.id%type;
  child_id_map jsonb := '{}'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id, 0));

  for item in select value from jsonb_array_elements(p_new_children) loop
    child_row := jsonb_populate_record(null::public.children, item);
    insert into public.children (user_id, first_name, last_name, dob)
    values (p_user_id, child_row.first_name, child_row.last_name, child_row.dob)
    returning id into new_child_id;
    child_id_map := child_id_map || jsonb_build_object(item->>'temp_id', new_child_id);
  end loop;

  for item in select value from jsonb_array_elements(p_assignments) loop
    assignment_row := jsonb_populate_record(null::public.classroom_assignments,
      item || jsonb_build_object('child_id', coalesce(child_id_map->>(item->>'child_id'), item->>'child_id')));

    if not exists (
      select 1 from public.children where id = assignment_row.child_id and user_id = p_user_id
    ) or (assignment_row.classroom_id is not null and not exists (
      select 1 from public.classrooms where id = assignment_row.classroom_id and user_id = p_user_id
    )) then
      raise exception using errcode = '22023', message = 'A child or classroom is no longer available for this account.';
    end if;

    insert into public.classroom_assignments as existing (user_id, child_id, classroom_id, month, schedule)
    values (p_user_id, assignment_row.child_id, assignment_row.classroom_id, assignment_row.month, assignment_row.schedule)
    on conflict (child_id, month) do update set classroom_id = excluded.classroom_id, schedule = excluded.schedule
    where existing.user_id = p_user_id;

    if not found then
      raise exception using errcode = '22023', message = 'An assignment is not editable by this account.';
    end if;
  end loop;

  return child_id_map;
end;
$$;

revoke execute on function public.replace_daycare_roster(text, date, jsonb) from public, anon, authenticated;
revoke execute on function public.save_daycare_assignments(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.replace_daycare_roster(text, date, jsonb) to service_role;
grant execute on function public.save_daycare_assignments(text, jsonb, jsonb) to service_role;
