-- Daily Inventory Waiter: Supabase PostgreSQL setup
-- Jalankan seluruh SQL ini di Supabase Dashboard > SQL Editor.
-- Semua timestamp diset oleh PostgreSQL (server), bukan browser/perangkat waiter.

create table if not exists public.inventory_sessions (
  id uuid primary key default gen_random_uuid(),
  area text not null default 'waiter',
  operational_date date not null,
  shift text not null check (shift in ('Opening','Closing','Daily')),
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_by_name text not null,
  submitted_by_names text[] not null default '{}'::text[],
  submitted_by_users uuid[] not null default '{}'::uuid[],
  submitted_by_role text,
  items jsonb not null,
  is_submitted boolean not null default true,
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.work_schedules (
  week_start date primary key,
  week_end date not null,
  schedule jsonb not null,
  source_file_name text not null,
  uploaded_by uuid references auth.users(id) on delete set null,
  uploaded_by_name text not null,
  constraint work_schedules_date_range_check check (week_end >= week_start)
);

create table if not exists public.inventory_daily_movements (
  operational_date date not null,
  area text not null check (area in ('waiter', 'kitchen', 'barista')),
  items jsonb not null,
  updated_by uuid not null references auth.users(id) on delete cascade,
  updated_by_name text not null,
  updated_at timestamptz not null default now(),
  primary key (operational_date, area)
);

create table if not exists public.inventory_catalog_items (
  id uuid primary key default gen_random_uuid(),
  area text not null check (area in ('waiter', 'kitchen', 'barista')),
  name text not null check (length(trim(name)) > 0),
  unit text not null default '',
  sort_order integer not null default 0,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint inventory_catalog_items_area_name_key unique (area, name)
);

create table if not exists public.inventory_catalog_source_state (
  id text primary key check (id = 'inventory_catalog'),
  source_signature text not null,
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists public.inventory_area_columns (
  area text primary key check (area in ('waiter', 'kitchen', 'barista')),
  columns jsonb not null default '[]'::jsonb check (jsonb_typeof(columns) = 'array'),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.barista_recipes_shared (
  id text primary key check (length(trim(id)) > 0),
  name text not null check (length(trim(name)) > 0),
  category text not null check (length(trim(category)) > 0),
  ingredients jsonb not null check (jsonb_typeof(ingredients) = 'array'),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Migrasi tabel dari versi waiter satu-area.
alter table public.inventory_sessions
  add column if not exists area text not null default 'waiter';
alter table public.inventory_sessions
  add column if not exists is_submitted boolean not null default true;
alter table public.inventory_sessions
  add column if not exists submitted_by_role text;
alter table public.inventory_sessions
  add column if not exists submitted_by_names text[] not null default '{}'::text[];
alter table public.inventory_sessions
  add column if not exists submitted_by_users uuid[] not null default '{}'::uuid[];

-- Keep Daily accepted by the table constraint for historical rows; the trigger
-- below prevents any new Daily submissions.
alter table public.inventory_sessions
  drop constraint if exists inventory_sessions_shift_check;
alter table public.inventory_sessions
  add constraint inventory_sessions_shift_check
  check (shift in ('Opening','Closing','Daily'));

alter table public.inventory_sessions
  drop constraint if exists inventory_sessions_operational_date_shift_key;
create unique index if not exists inventory_sessions_date_area_shift_key
  on public.inventory_sessions (operational_date, area, shift);

-- Setiap sesi baru otomatis diberi waktu server. Kolom submitted_at tidak dapat
-- ditentukan oleh client melalui insert karena default PostgreSQL yang digunakan.
create or replace function public.set_inventory_server_timestamp()
returns trigger language plpgsql as $$
declare
  actor_role text;
  contributor_names text[];
  contributor_users uuid[];
begin
  if current_user = 'postgres'
    and current_setting('kopinisihub.remove_inventory_column', true) = 'on' then
    return new;
  end if;
  -- Upserts replace the latest snapshot while retaining unique shift submitters.
  if tg_op = 'INSERT' then
    contributor_names := case
      when nullif(trim(new.submitted_by_name), '') is null then '{}'::text[]
      else array[new.submitted_by_name]
    end;
    contributor_users := case
      when new.submitted_by is null then '{}'::uuid[]
      else array[new.submitted_by]
    end;
  else
    contributor_names := coalesce(old.submitted_by_names, '{}'::text[]);
    contributor_users := coalesce(old.submitted_by_users, '{}'::uuid[]);
    if cardinality(contributor_names) = 0
      and nullif(trim(old.submitted_by_name), '') is not null then
      contributor_names := array[old.submitted_by_name];
    end if;
    if cardinality(contributor_users) = 0 and old.submitted_by is not null then
      contributor_users := array[old.submitted_by];
    end if;
    if new.submitted_by is not null
      and not (new.submitted_by = any(contributor_users)) then
      contributor_users := array_append(contributor_users, new.submitted_by);
      if nullif(trim(new.submitted_by_name), '') is not null
        and not (new.submitted_by_name = any(contributor_names)) then
        contributor_names := array_append(contributor_names, new.submitted_by_name);
      end if;
    end if;
  end if;
  new.submitted_by_names := contributor_names;
  new.submitted_by_users := contributor_users;
  if cardinality(contributor_names) > 0 then
    new.submitted_by_name := array_to_string(contributor_names, ' & ');
  end if;
  actor_role := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter');
  if actor_role not in ('admin', 'waiter', 'kitchen', 'barista', 'tester') then
    actor_role := 'waiter';
  end if;
  new.submitted_by_role := actor_role;
  new.submitted_at := now();
  new.is_submitted := true;
  return new;
end;
$$;
  
drop trigger if exists trg_inventory_server_timestamp on public.inventory_sessions;
create trigger trg_inventory_server_timestamp
before insert or update on public.inventory_sessions
for each row execute function public.set_inventory_server_timestamp();

-- Tolak sesi untuk tanggal selain tanggal operasional saat ini di Jakarta,
-- termasuk jika client mencoba mengubah tanggal melalui request langsung.
create or replace function public.normalize_schedule_identity(input_name text)
returns text language sql immutable as $$
  select case lower(regexp_replace(trim(coalesce(input_name, '')), '[[:space:]]+', ' ', 'g'))
    when 'risky' then 'riki'
    when 'candra' then 'chandra'
    when 'rizky b' then 'rizki'
    when 'hazriel' then 'ariel'
    else lower(regexp_replace(trim(coalesce(input_name, '')), '[[:space:]]+', ' ', 'g'))
  end;
$$;

create or replace function public.inventory_schedule_code(
  account_role text,
  schedule_date date
)
returns text language plpgsql stable as $$
declare
  account_name text;
  expected_division text;
  shift_code text;
begin
  account_name := coalesce(
    nullif(trim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
    nullif(trim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
    ''
  );
  expected_division := case account_role
    when 'waiter' then 'server'
    when 'barista' then 'barista'
    else ''
  end;

  select employee.value -> 'shifts' ->> schedule_date::text
  into shift_code
  from public.work_schedules as schedule
  cross join lateral jsonb_array_elements(
    coalesce(schedule.schedule -> 'employees', '[]'::jsonb)
  ) as employee(value)
  where schedule.week_start <= schedule_date
    and schedule.week_end >= schedule_date
    and public.normalize_schedule_identity(employee.value ->> 'name') =
      public.normalize_schedule_identity(account_name)
    and lower(trim(coalesce(employee.value ->> 'division', ''))) = expected_division
  order by schedule.week_start desc
  limit 1;

  return shift_code;
end;
$$;

create or replace function public.enforce_inventory_shift_window(
  p_inventory_area text,
  p_operational_date date,
  p_inventory_shift text
)
returns void language plpgsql as $$
declare
  actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter');
  shift_code text;
  jakarta_now timestamp without time zone := now() at time zone 'Asia/Jakarta';
  jakarta_date date;
  minute_of_day integer;
  is_closing_grace boolean := false;
begin
  if p_inventory_area not in ('waiter', 'kitchen', 'barista') then
    raise exception 'Area inventory tidak valid.';
  end if;
  jakarta_date := jakarta_now::date;
  minute_of_day := extract(hour from jakarta_now)::integer * 60
    + extract(minute from jakarta_now)::integer;
  is_closing_grace := actor_role in ('waiter', 'barista')
    and p_inventory_shift = 'Closing'
    and p_operational_date = jakarta_date - 1
    and minute_of_day <= 60
    and extract(dow from jakarta_date) <> 0
    and extract(dow from p_operational_date) <> 0;
  if p_operational_date <> jakarta_date and not is_closing_grace then
    raise exception 'Tanggal operasional hanya boleh tanggal hari ini, kecuali Closing Evening Shift sampai pukul 01.00 hari berikutnya (Asia/Jakarta).';
  end if;
  if p_inventory_shift not in ('Opening', 'Closing', 'Middle') then
    raise exception 'Shift inventory tidak valid.';
  end if;
  if actor_role not in ('admin', 'tester', 'waiter', 'kitchen', 'barista') then
    raise exception 'Role akun tidak memiliki akses inventory.';
  end if;
  if actor_role not in ('admin', 'tester') and p_inventory_area <> actor_role then
    raise exception 'Area inventory tidak sesuai dengan role akun.';
  end if;
  if p_inventory_shift = 'Middle' and exists (
    select 1
    from public.inventory_sessions
    where operational_date = p_operational_date
      and area = p_inventory_area
      and shift = 'Closing'
  ) then
    raise exception 'Middle tidak dapat diubah setelah Closing disubmit.';
  end if;
  if actor_role in ('admin', 'tester') then
    return;
  end if;
  if extract(dow from p_operational_date) = 0
    or extract(dow from jakarta_date) = 0 then
    raise exception 'Hari Minggu OFF. Role ini hanya dapat melihat data.';
  end if;

  if actor_role = 'kitchen' then
    if p_inventory_shift = 'Middle' then
      raise exception 'Kitchen hanya dapat mengisi Opening atau Closing.';
    end if;
    if minute_of_day < 750 or minute_of_day > 1350 then
      raise exception 'Kitchen dapat mengisi Opening atau Closing pukul 12.30–22.30 WIB.';
    end if;
    return;
  end if;

  if extract(dow from p_operational_date) <> 0 then
    shift_code := public.inventory_schedule_code(actor_role, p_operational_date);
    if shift_code is null then
      raise exception 'Jadwal shift hari ini belum tersedia untuk akun ini.';
    end if;

    if shift_code = 'MS' then
      raise exception 'Aturan inventory untuk Morning Split (MS) belum ditentukan.';
    end if;

    if is_closing_grace and shift_code <> 'E' then
      raise exception 'Waktu tambahan sampai pukul 01.00 hanya untuk Evening Shift.';
    end if;

    if shift_code <> 'OFF' then
      if shift_code = 'M' and p_inventory_shift <> 'Opening' then
        raise exception 'Morning Shift hanya dapat mengisi Opening.';
      elsif shift_code = 'E' and p_inventory_shift <> 'Closing' then
        raise exception 'Evening Shift hanya dapat mengisi Closing.';
      elsif shift_code = 'MD' and p_inventory_shift <> 'Middle' then
        raise exception 'Middle Shift hanya dapat mengisi pergerakan harian.';
      elsif shift_code not in ('M', 'E', 'MD') then
        raise exception 'Kode shift belum memiliki aturan inventory.';
      end if;
    end if;
  end if;

  if p_inventory_shift = 'Opening' and (minute_of_day < 540 or minute_of_day > 1050) then
    raise exception 'Waiter/Barista dapat mengisi Opening pukul 09.00–17.30 WIB.';
  elsif p_inventory_shift = 'Closing'
    and not ((minute_of_day >= 1051 and minute_of_day <= 1439) or is_closing_grace) then
    raise exception 'Waiter/Barista dapat mengisi Closing pukul 17.31–23.59 WIB, atau sampai 01.00 hari berikutnya untuk Evening Shift.';
  elsif p_inventory_shift = 'Middle' and (minute_of_day < 750 or minute_of_day > 1350) then
    raise exception 'Waiter/Barista dapat mengisi Middle pukul 12.30–22.30 WIB.';
  end if;
end;
$$;

create or replace function public.enforce_inventory_operational_date()
returns trigger language plpgsql as $$
begin
  if current_user = 'postgres'
    and current_setting('kopinisihub.remove_inventory_column', true) = 'on' then
    return new;
  end if;
  perform public.enforce_inventory_shift_window(new.area, new.operational_date, new.shift);
  return new;
end;
$$;

drop trigger if exists trg_inventory_operational_date on public.inventory_sessions;
create trigger trg_inventory_operational_date
before insert or update on public.inventory_sessions
for each row execute function public.enforce_inventory_operational_date();

create or replace function public.enforce_inventory_daily_movement()
returns trigger language plpgsql as $$
begin
  if current_user = 'postgres'
    and current_setting('kopinisihub.remove_inventory_column', true) = 'on' then
    return new;
  end if;
  if new.updated_by is distinct from auth.uid() then
    raise exception 'Pengisi pergerakan harian tidak sesuai dengan akun login.';
  end if;
  perform public.enforce_inventory_shift_window(
    new.area,
    new.operational_date,
    'Middle'
  );
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_inventory_daily_movement on public.inventory_daily_movements;
create trigger trg_inventory_daily_movement
before insert or update on public.inventory_daily_movements
for each row execute function public.enforce_inventory_daily_movement();

-- Backfill only attribution metadata for existing rows. Temporarily disable the
-- write triggers so legacy Daily rows and their original timestamps are preserved.
do $$
begin
  alter table public.inventory_sessions
    disable trigger trg_inventory_server_timestamp;
  alter table public.inventory_sessions
    disable trigger trg_inventory_operational_date;

  update public.inventory_sessions as session
  set submitted_by_role = case
    when auth_user.raw_app_meta_data ->> 'role' in ('admin', 'waiter', 'kitchen', 'barista')
      then auth_user.raw_app_meta_data ->> 'role'
    else 'waiter'
  end
  from auth.users as auth_user
  where session.submitted_by = auth_user.id
    and session.submitted_by_role is null;

  alter table public.inventory_sessions
    enable trigger trg_inventory_server_timestamp;
  alter table public.inventory_sessions
    enable trigger trg_inventory_operational_date;
end;
$$;

alter table public.inventory_sessions enable row level security;
alter table public.work_schedules enable row level security;
alter table public.inventory_daily_movements enable row level security;
grant select, insert, update, delete on public.inventory_daily_movements to authenticated;
alter table public.inventory_area_columns enable row level security;
grant select, insert, update on public.inventory_area_columns to authenticated;
alter table public.inventory_catalog_items enable row level security;
grant select, insert, update, delete on public.inventory_catalog_items to authenticated;
alter table public.inventory_catalog_source_state enable row level security;
grant select, insert, update on public.inventory_catalog_source_state to authenticated;
alter table public.barista_recipes_shared enable row level security;
grant select, insert, update on public.barista_recipes_shared to authenticated;

-- Role admin harus diset pada app_metadata melalui jalur tepercaya
-- (Supabase Admin API/server), bukan user_metadata yang dapat diubah user.
drop policy if exists "authenticated users can read inventory" on public.inventory_sessions;
drop policy if exists "admin users can read inventory" on public.inventory_sessions;
drop policy if exists "users can read their inventory area" on public.inventory_sessions;
create policy "users can read their inventory area"
on public.inventory_sessions for select
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
);

drop policy if exists "authenticated users can submit inventory" on public.inventory_sessions;
drop policy if exists "users can submit their inventory area" on public.inventory_sessions;
create policy "users can submit their inventory area"
on public.inventory_sessions for insert
to authenticated with check (
  submitted_by = auth.uid()
  and (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
);

drop policy if exists "users can update their inventory area" on public.inventory_sessions;
create policy "users can update their inventory area"
on public.inventory_sessions for update
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
)
with check (
  submitted_by = auth.uid()
  and (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
);

drop policy if exists "admin users can delete inventory history" on public.inventory_sessions;
create policy "admin users can delete inventory history"
on public.inventory_sessions for delete
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
);

drop policy if exists "authenticated users can read inventory area columns" on public.inventory_area_columns;
create policy "authenticated users can read inventory area columns"
on public.inventory_area_columns for select
to authenticated using (true);

drop policy if exists "users can insert inventory area columns" on public.inventory_area_columns;
create policy "users can insert inventory area columns"
on public.inventory_area_columns for insert
to authenticated with check (
  updated_by = auth.uid()
  and (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
);

drop policy if exists "users can update inventory area columns" on public.inventory_area_columns;
create policy "users can update inventory area columns"
on public.inventory_area_columns for update
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
)
with check (
  updated_by = auth.uid()
  and (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
);

drop policy if exists "users can read daily inventory movements" on public.inventory_daily_movements;
create policy "users can read daily inventory movements"
on public.inventory_daily_movements for select
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
);

drop policy if exists "users can insert daily inventory movements" on public.inventory_daily_movements;
create policy "users can insert daily inventory movements"
on public.inventory_daily_movements for insert
to authenticated with check (
  updated_by = auth.uid()
  and (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
);

drop policy if exists "users can update daily inventory movements" on public.inventory_daily_movements;
create policy "users can update daily inventory movements"
on public.inventory_daily_movements for update
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
)
with check (
  updated_by = auth.uid()
  and (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
);

drop policy if exists "admin users can delete daily inventory movements" on public.inventory_daily_movements;
create policy "admin users can delete daily inventory movements"
on public.inventory_daily_movements for delete
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
);

drop policy if exists "authenticated users can read work schedules" on public.work_schedules;
create policy "authenticated users can read work schedules"
on public.work_schedules for select
to authenticated using (true);

drop policy if exists "admin users can upload work schedules" on public.work_schedules;
create policy "admin users can upload work schedules"
on public.work_schedules for insert
to authenticated with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  and uploaded_by = auth.uid()
);

drop policy if exists "admin users can update work schedules" on public.work_schedules;
create policy "admin users can update work schedules"
on public.work_schedules for update
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
)
with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  and uploaded_by = auth.uid()
);

drop policy if exists "authenticated users can read inventory catalog" on public.inventory_catalog_items;
create policy "authenticated users can read inventory catalog"
on public.inventory_catalog_items for select
to authenticated using (true);

drop policy if exists "barista users can read shared recipes" on public.barista_recipes_shared;
create policy "barista users can read shared recipes"
on public.barista_recipes_shared for select
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('admin', 'barista')
);

drop policy if exists "barista users can insert shared recipes" on public.barista_recipes_shared;
create policy "barista users can insert shared recipes"
on public.barista_recipes_shared for insert
to authenticated with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('admin', 'barista')
  and updated_by = auth.uid()
);

drop policy if exists "barista users can update shared recipes" on public.barista_recipes_shared;
create policy "barista users can update shared recipes"
on public.barista_recipes_shared for update
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('admin', 'barista')
)
with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('admin', 'barista')
  and updated_by = auth.uid()
);

drop policy if exists "admin users can insert inventory catalog" on public.inventory_catalog_items;
create policy "admin users can insert inventory catalog"
on public.inventory_catalog_items for insert
to authenticated with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  and updated_by = auth.uid()
);

drop policy if exists "admin users can update inventory catalog" on public.inventory_catalog_items;
create policy "admin users can update inventory catalog"
on public.inventory_catalog_items for update
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
)
with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  and updated_by = auth.uid()
);

drop policy if exists "admin users can delete inventory catalog" on public.inventory_catalog_items;
create policy "admin users can delete inventory catalog"
on public.inventory_catalog_items for delete
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
);

drop policy if exists "admin users can read inventory catalog source state" on public.inventory_catalog_source_state;
create policy "admin users can read inventory catalog source state"
on public.inventory_catalog_source_state for select
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
);

drop policy if exists "admin users can insert inventory catalog source state" on public.inventory_catalog_source_state;
create policy "admin users can insert inventory catalog source state"
on public.inventory_catalog_source_state for insert
to authenticated with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  and updated_by = auth.uid()
);

drop policy if exists "admin users can update inventory catalog source state" on public.inventory_catalog_source_state;
create policy "admin users can update inventory catalog source state"
on public.inventory_catalog_source_state for update
to authenticated using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
)
with check (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  and updated_by = auth.uid()
);

create or replace function public.delete_inventory_day(
  p_operational_date date,
  p_area text
)
returns integer language plpgsql as $$
declare
  deleted_sessions integer;
  deleted_movements integer;
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'Hanya admin yang dapat menghapus history inventory.';
  end if;
  if p_area not in ('waiter', 'kitchen', 'barista') then
    raise exception 'Area inventory tidak valid.';
  end if;

  delete from public.inventory_sessions
  where operational_date = p_operational_date and area = p_area;
  get diagnostics deleted_sessions = row_count;

  delete from public.inventory_daily_movements
  where operational_date = p_operational_date and area = p_area;
  get diagnostics deleted_movements = row_count;

  return deleted_sessions + deleted_movements;
end;
$$;
revoke all on function public.delete_inventory_day(date, text) from public;
grant execute on function public.delete_inventory_day(date, text) to authenticated;

create or replace function public.remove_inventory_custom_column(
  p_area text,
  p_column_key text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
  changed_rows integer := 0;
  affected_rows integer := 0;
begin
  if p_area not in ('waiter', 'kitchen', 'barista') then
    raise exception 'Area inventory tidak valid.';
  end if;
  if p_column_key !~ '^custom_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Kolom yang diminta bukan kolom custom yang valid.';
  end if;
  if actor_role <> 'admin' and actor_role <> p_area then
    raise exception 'Role akun tidak dapat mengubah kolom area ini.';
  end if;

  perform set_config('kopinisihub.remove_inventory_column', 'on', true);

  update public.inventory_sessions as session
  set items = (
    select coalesce(jsonb_agg(item.value - p_column_key order by item.ordinality), '[]'::jsonb)
    from jsonb_array_elements(
      case when jsonb_typeof(session.items) = 'array' then session.items else '[]'::jsonb end
    ) with ordinality as item(value, ordinality)
  )
  where session.area = p_area
    and exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(session.items) = 'array' then session.items else '[]'::jsonb end
      ) as item(value)
      where item.value ? p_column_key
    );
  get diagnostics changed_rows = row_count;
  affected_rows := affected_rows + changed_rows;

  update public.inventory_daily_movements as movement
  set items = (
    select coalesce(jsonb_agg(item.value - p_column_key order by item.ordinality), '[]'::jsonb)
    from jsonb_array_elements(
      case when jsonb_typeof(movement.items) = 'array' then movement.items else '[]'::jsonb end
    ) with ordinality as item(value, ordinality)
  )
  where movement.area = p_area
    and exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(movement.items) = 'array' then movement.items else '[]'::jsonb end
      ) as item(value)
      where item.value ? p_column_key
    );
  get diagnostics changed_rows = row_count;
  affected_rows := affected_rows + changed_rows;

  update public.inventory_area_columns as config
  set columns = (
      select coalesce(jsonb_agg(column_definition.value order by column_definition.ordinality), '[]'::jsonb)
      from jsonb_array_elements(config.columns) with ordinality as column_definition(value, ordinality)
      where column_definition.value ->> 'key' <> p_column_key
    ),
    updated_by = auth.uid(),
    updated_at = now()
  where config.area = p_area;

  perform set_config('kopinisihub.remove_inventory_column', 'off', true);
  return affected_rows;
end;
$$;
alter function public.remove_inventory_custom_column(text, text) owner to postgres;
revoke all on function public.remove_inventory_custom_column(text, text) from public;
grant execute on function public.remove_inventory_custom_column(text, text) to authenticated;

do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'inventory_catalog_items'
    ) then
      alter publication supabase_realtime add table public.inventory_catalog_items;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'work_schedules'
    ) then
      alter publication supabase_realtime add table public.work_schedules;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'inventory_sessions'
    ) then
      alter publication supabase_realtime add table public.inventory_sessions;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'inventory_daily_movements'
    ) then
      alter publication supabase_realtime add table public.inventory_daily_movements;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'inventory_area_columns'
    ) then
      alter publication supabase_realtime add table public.inventory_area_columns;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'barista_recipes_shared'
    ) then
      alter publication supabase_realtime add table public.barista_recipes_shared;
    end if;
  else
    raise notice 'Publication supabase_realtime tidak ditemukan; aktifkan Realtime untuk katalog, jadwal, dan tabel inventory.';
  end if;
end;
$$;

-- Zona waktu tampilan: set ke Asia/Jakarta pada project settings.
-- Penyimpanan timestamptz tetap UTC; browser menampilkan sesuai locale pengguna.
