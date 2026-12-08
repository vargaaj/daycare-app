-- Run on an empty, disposable PostgreSQL database. Fixtures roll back at the end.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role;
create table public.classrooms (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  name text not null check (name <> 'FAIL'),
  age_range text not null,
  capacity integer not null,
  created_at timestamptz not null default now()
);
create table public.children (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  first_name text not null,
  last_name text not null,
  dob date not null
);
create table public.classroom_assignments (
  user_id text not null,
  child_id uuid not null references public.children (id),
  classroom_id uuid references public.classrooms (id),
  month date not null,
  schedule text not null check (schedule <> 'FAIL'),
  unique (child_id, month)
);
\ir ../migrations/20261208000000_atomic_roster_writes.sql
\ir ../migrations/20261208000001_child_notes.sql

\ir ../migrations/20261208000002_classroom_order.sql
\ir ../migrations/20261208000003_atomic_classroom_setup.sql
insert into public.classrooms (id, user_id, name, age_range, capacity, created_at, sort_order) values
  ('00000000-0000-0000-0000-000000000001', 'owner', 'Toddlers', '12-24', 10, '2026-01-01', 0),
  ('00000000-0000-0000-0000-000000000002', 'other-owner', 'Toddlers', '12-24', 10, '2026-01-01', 0),
  ('00000000-0000-0000-0000-000000000003', 'owner', 'Infants', '0-12', 8, '2026-02-01', 1);
insert into public.children (id, user_id, first_name, last_name, dob) values
  ('10000000-0000-0000-0000-000000000001', 'owner', 'Original', 'One', '2022-01-01'),
  ('10000000-0000-0000-0000-000000000002', 'owner', 'Original', 'Two', '2022-01-01');
insert into public.classroom_assignments values
  ('owner', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', '2026-07-01', 'M'),
  ('owner', '10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', '2026-07-01', 'W');

do $$
declare
  room text := '00000000-0000-0000-0000-000000000001';
  child text := '10000000-0000-0000-0000-000000000001';
  new_child jsonb := '[{"temp_id":"draft","first_name":"New","last_name":"Child","dob":"2022-01-01"}]';
  patch jsonb := jsonb_build_object('child_id', child, 'classroom_id', room, 'month', '2026-07-01', 'schedule', 'T');
  roster jsonb := jsonb_build_object('first_name', 'Imported', 'last_name', 'Child', 'dob', '2022-01-01', 'notes', 'Needs a nap', 'classroom_id', room, 'schedule', 'FAIL');
  id_map jsonb;
begin
  perform public.reorder_daycare_classrooms('owner', '["00000000-0000-0000-0000-000000000003","00000000-0000-0000-0000-000000000001"]');
  assert (select sort_order from public.classrooms where id = '00000000-0000-0000-0000-000000000003') = 0, 'Reorder did not move the selected classroom first';
  assert (select sort_order from public.classrooms where id = '00000000-0000-0000-0000-000000000001') = 1, 'Reorder did not move the other classroom second';
  begin
    perform public.save_daycare_classrooms('owner', jsonb_build_array(
      jsonb_build_object('id', room, 'name', 'Changed', 'age_range', '12-24', 'capacity', 99, 'sort_order', 0),
      jsonb_build_object('name', 'FAIL', 'age_range', '24-36', 'capacity', 12, 'sort_order', 2)
    ));
    raise exception 'Expected mixed classroom setup to fail';
  exception when check_violation then null;
  end;
  assert (select name = 'Toddlers' and age_range = '12-24' and capacity = 10 and sort_order = 1
    from public.classrooms where id = room::uuid), 'Failed mixed setup persisted the existing-room update';
  assert (select count(*) from public.classrooms) = 3, 'Failed mixed setup inserted a classroom';

  begin
    perform public.save_daycare_classrooms('owner', jsonb_build_array(
      jsonb_build_object('id', room, 'name', 'Changed', 'age_range', '12-24', 'capacity', 99, 'sort_order', 0),
      jsonb_build_object('id', room, 'name', 'Duplicate', 'age_range', '12-24', 'capacity', 99, 'sort_order', 1)
    ));
    raise exception 'Expected duplicate classroom identifiers to fail';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.save_daycare_classrooms('owner', jsonb_build_array(
      jsonb_build_object('id', '00000000-0000-0000-0000-000000000002', 'name', 'Other', 'age_range', '12-24', 'capacity', 10, 'sort_order', 0)
    ));
    raise exception 'Expected a classroom owned by another account to fail';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.save_daycare_classrooms('owner', jsonb_build_array(
      jsonb_build_object('id', '00000000-0000-0000-0000-000000000099', 'name', 'Missing', 'age_range', '12-24', 'capacity', 10, 'sort_order', 0)
    ));
    raise exception 'Expected a missing classroom identifier to fail';
  exception when invalid_parameter_value then null;
  end;
  assert (select name = 'Toddlers' and capacity = 10 and sort_order = 1
    from public.classrooms where id = room::uuid), 'Rejected classroom identifiers changed the owner row';
  assert (select count(*) from public.classrooms) = 3, 'Rejected classroom identifiers inserted a classroom';

  perform public.save_daycare_classrooms('owner', jsonb_build_array(
    jsonb_build_object('id', room, 'name', 'Older Toddlers', 'age_range', '18-30', 'capacity', 12, 'sort_order', 1),
    jsonb_build_object('id', null, 'name', 'Preschool', 'age_range', '30-48', 'capacity', 14, 'sort_order', 2)
  ));
  assert (select (name, age_range, capacity, sort_order) = ('Older Toddlers', '18-30', 12, 1)
    from public.classrooms where id = room::uuid), 'Successful setup did not update the existing classroom';
  assert (select count(*) from public.classrooms
    where (user_id, name, age_range, capacity, sort_order) = ('owner', 'Preschool', '30-48', 14, 2)) = 1,
    'Successful setup did not insert the new classroom with its position';

  begin
    perform public.replace_daycare_roster('owner', '2026-07-01', jsonb_build_array(roster));
    raise exception 'Expected roster replacement to fail';
  exception when check_violation then null;
  end;
  assert (select count(*) from public.children where first_name = 'Original') = 2, 'Failed import lost the old children';
  assert (select count(*) from public.classroom_assignments) = 2, 'Failed import lost the old assignments';

  begin
    perform public.save_daycare_assignments('owner', jsonb_build_array(patch,
      jsonb_build_object('child_id', 'draft', 'classroom_id', room, 'month', '2026-08-01', 'schedule', 'FAIL')), new_child);
    raise exception 'Expected the projected assignment to fail';
  exception when check_violation then null;
  end;
  assert (select schedule from public.classroom_assignments where child_id = child::uuid) = 'M', 'Failed projection committed the month edit';
  assert (select count(*) from public.children) = 2, 'Failed projection committed the new child';

  begin
    perform public.save_daycare_assignments('owner', jsonb_build_array(patch || '{"classroom_id":"00000000-0000-0000-0000-000000000002"}'), '[]');
    raise exception 'Expected the other account room to be rejected';
  exception when invalid_parameter_value then null;
  end;
  assert (select schedule from public.classroom_assignments where child_id = child::uuid) = 'M', 'Invalid room changed the original row';

  id_map := public.save_daycare_assignments('owner', jsonb_build_array(patch,
    jsonb_build_object('child_id', 'draft', 'classroom_id', room, 'month', '2026-08-01', 'schedule', 'F')), new_child);
  assert (select count(*) from public.classroom_assignments where month = '2026-07-01') = 2, 'Patch removed an untouched row';
  assert (select schedule from public.classroom_assignments where child_id = child::uuid) = 'T', 'Patch did not update the edited row';
  assert (select schedule from public.classroom_assignments where child_id = (id_map->>'draft')::uuid) = 'F', 'New child and projection were not linked';

  perform public.replace_daycare_roster('owner', '2026-07-01', jsonb_build_array(roster || '{"schedule":"M"}'));
  assert (select count(*) from public.children where user_id = 'owner') = 1, 'Successful replacement did not remove the old roster';
  assert (select schedule from public.classroom_assignments where user_id = 'owner') = 'M', 'Successful replacement did not save the new assignment';
  assert (select notes from public.children where user_id = 'owner') = 'Needs a nap', 'Successful replacement did not save child notes';
  assert not has_function_privilege('authenticated', 'public.replace_daycare_roster(text,date,jsonb)', 'EXECUTE'), 'Browser role can replace rosters';
  assert not has_function_privilege('anon', 'public.save_daycare_assignments(text,jsonb,jsonb)', 'EXECUTE'), 'Anonymous role can save assignments';
  assert not has_function_privilege('authenticated', 'public.reorder_daycare_classrooms(text,jsonb)', 'EXECUTE'), 'Browser role can reorder classrooms';
  assert not has_function_privilege('anon', 'public.save_daycare_classrooms(text,jsonb)', 'EXECUTE'), 'Anonymous role can save classroom setup';
  assert not has_function_privilege('authenticated', 'public.save_daycare_classrooms(text,jsonb)', 'EXECUTE'), 'Browser role can save classroom setup';
  assert has_function_privilege('service_role', 'public.save_daycare_classrooms(text,jsonb)', 'EXECUTE'), 'Service role cannot save classroom setup';
end;
$$;
rollback;
