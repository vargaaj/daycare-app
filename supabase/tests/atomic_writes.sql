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
insert into public.classrooms (id, user_id, name, age_range, capacity, created_at) values
  ('00000000-0000-0000-0000-000000000001', 'owner', 'Toddlers', '12-24', 10, '2026-01-01'),
  ('00000000-0000-0000-0000-000000000002', 'other-owner', 'Toddlers', '12-24', 10, '2026-01-01');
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
end;
$$;
rollback;
