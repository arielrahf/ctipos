begin;

alter table public.outlets
  add column if not exists active_until_time time without time zone not null default '00:00:00';

create or replace function public.current_outlet_id()
returns uuid
language sql
stable
set search_path = public, pg_temp
as $$
  select case
    when lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'superadmin'
      then nullif(auth.jwt() -> 'app_metadata' ->> 'current_outlet_id', '')::uuid
    when exists (
      select 1
      from public.outlets as outlet
      where outlet.id = nullif(auth.jwt() -> 'app_metadata' ->> 'outlet_id', '')::uuid
        and (
          outlet.active_until is null
          or outlet.active_until + outlet.active_until_time > (now() at time zone 'Asia/Jakarta')
        )
    ) then nullif(auth.jwt() -> 'app_metadata' ->> 'outlet_id', '')::uuid
    else null
  end;
$$;

commit;
