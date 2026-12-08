create or replace function public.save_daycare_classrooms(p_user_id text, p_classrooms jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  existing_count bigint;
  distinct_count bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id, 0));

  if jsonb_typeof(p_classrooms) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid classroom payload.';
  end if;

  if jsonb_array_length(p_classrooms) = 0 then
    raise exception using errcode = '22023', message = 'Invalid classroom payload.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_classrooms) as items(value)
    where jsonb_typeof(items.value) is distinct from 'object'
  ) then
    raise exception using errcode = '22023', message = 'Invalid classroom payload.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_classrooms) as items(value)
    where items.value ? 'id'
      and items.value->'id' <> 'null'::jsonb
      and jsonb_typeof(items.value->'id') is distinct from 'string'
  ) then
    raise exception using errcode = '22023', message = 'Invalid classroom identifier.';
  end if;

  select count(*) into existing_count
  from jsonb_array_elements(p_classrooms) as items(value)
  where items.value ? 'id' and items.value->'id' <> 'null'::jsonb;
  select count(distinct items.value->>'id') into distinct_count
  from jsonb_array_elements(p_classrooms) as items(value)
  where items.value ? 'id' and items.value->'id' <> 'null'::jsonb;

  if existing_count <> distinct_count then
    raise exception using errcode = '22023', message = 'Duplicate classroom identifier.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_classrooms) as items(value)
    where items.value ? 'id'
      and items.value->'id' <> 'null'::jsonb
      and not exists (
        select 1 from public.classrooms as existing
        where existing.id::text = items.value->>'id' and existing.user_id = p_user_id
      )
  ) then
    raise exception using errcode = '22023', message = 'A classroom is not available for this account.';
  end if;

  for item in select value from jsonb_array_elements(p_classrooms) as items(value) loop
    if item->'id' is null or item->'id' = 'null'::jsonb then
      insert into public.classrooms (user_id, name, age_range, capacity, sort_order)
      values (
        p_user_id,
        item->>'name',
        item->>'age_range',
        (item->>'capacity')::integer,
        (item->>'sort_order')::integer
      );
    else
      update public.classrooms as existing
      set name = item->>'name',
          age_range = item->>'age_range',
          capacity = (item->>'capacity')::integer,
          sort_order = (item->>'sort_order')::integer
      where existing.id::text = item->>'id' and existing.user_id = p_user_id;

      if not found then
        raise exception using errcode = '22023', message = 'A classroom is not available for this account.';
      end if;
    end if;
  end loop;
end;
$$;

revoke execute on function public.save_daycare_classrooms(text, jsonb) from public, anon, authenticated;
grant execute on function public.save_daycare_classrooms(text, jsonb) to service_role;
