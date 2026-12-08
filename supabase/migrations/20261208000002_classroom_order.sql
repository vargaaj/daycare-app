alter table public.classrooms add column if not exists sort_order integer;

with ordered as (
  select id, row_number() over (partition by user_id order by created_at, id) - 1 as sort_order
  from public.classrooms
)
update public.classrooms as classroom
set sort_order = ordered.sort_order
from ordered
where classroom.id = ordered.id and classroom.sort_order is null;

alter table public.classrooms alter column sort_order set default 0;
alter table public.classrooms alter column sort_order set not null;

create or replace function public.reorder_daycare_classrooms(p_user_id text, p_classroom_ids jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item record;
  classroom_count integer;
  distinct_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id, 0));

  if jsonb_typeof(p_classroom_ids) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid classroom order.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_classroom_ids) as elements(value)
    where jsonb_typeof(elements.value) is distinct from 'string'
  ) then
    raise exception using errcode = '22023', message = 'Invalid classroom order.';
  end if;

  select count(*) into classroom_count
  from public.classrooms where user_id = p_user_id;
  select count(distinct elements.value) into distinct_count
  from jsonb_array_elements_text(p_classroom_ids) as elements(value);

  if jsonb_array_length(p_classroom_ids) <> classroom_count or distinct_count <> classroom_count then
    raise exception using errcode = '22023', message = 'The classroom order is incomplete.';
  end if;

  for item in
    select elements.value, elements.ordinality
    from jsonb_array_elements_text(p_classroom_ids) with ordinality as elements(value, ordinality)
  loop
    update public.classrooms
    set sort_order = (item.ordinality - 1)::integer
    where id::text = item.value and user_id = p_user_id;

    if not found then
      raise exception using errcode = '22023', message = 'A classroom is not available for this account.';
    end if;
  end loop;
end;
$$;

revoke execute on function public.reorder_daycare_classrooms(text, jsonb) from public, anon, authenticated;
grant execute on function public.reorder_daycare_classrooms(text, jsonb) to service_role;
