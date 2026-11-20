-- KoPinisi Hub: Supabase PostgreSQL setup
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
    and current_setting('kopinisihub.kasir_checkout', true) = 'on' then
    new.updated_at := now();
    return new;
  end if;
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

-- POS Kasir (PostgreSQL/Supabase).
create table if not exists public.categories (
  id bigint generated by default as identity primary key,
  name text not null unique check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id bigint generated by default as identity primary key,
  name text not null check (length(trim(name)) > 0),
  description text,
  price numeric(12, 2) not null check (price >= 0),
  category_id bigint references public.categories(id) on delete set null,
  stock_ready integer not null default 0 check (stock_ready >= 0),
  stock_sold integer not null default 0 check (stock_sold >= 0),
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id bigint generated by default as identity primary key,
  checkout_id uuid,
  order_type text not null check (order_type in ('Dine In', 'Take Away')),
  subtotal numeric(14, 2) not null default 0 check (subtotal >= 0),
  tax numeric(14, 2) not null default 0 check (tax >= 0),
  total numeric(14, 2) not null default 0 check (total >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.orders add column if not exists checkout_id uuid;
create unique index if not exists orders_checkout_id_uidx
  on public.orders(checkout_id);

create table if not exists public.order_items (
  id bigint generated by default as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  product_id bigint references public.products(id) on delete set null,
  product_name text not null,
  quantity integer not null check (quantity > 0),
  price numeric(12, 2) not null check (price >= 0),
  subtotal numeric(14, 2) not null check (subtotal >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.ingredients (
  id bigint generated by default as identity primary key,
  name text not null check (length(trim(name)) > 0),
  stock numeric(14, 3) not null default 0 check (stock >= 0),
  unit text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_recipes (
  product_id bigint not null references public.products(id) on delete cascade,
  ingredient_id bigint not null references public.ingredients(id) on delete cascade,
  quantity numeric(14, 3) not null check (quantity > 0),
  primary key (product_id, ingredient_id)
);

create table if not exists public.stock_movements (
  id bigint generated by default as identity primary key,
  ingredient_id bigint not null references public.ingredients(id) on delete cascade,
  type text not null check (type in ('IN', 'OUT')),
  quantity numeric(14, 3) not null check (quantity > 0),
  description text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists products_category_id_idx on public.products(category_id);
create index if not exists orders_created_at_idx on public.orders(created_at desc);
create index if not exists order_items_order_id_idx on public.order_items(order_id);
create index if not exists stock_movements_ingredient_id_idx on public.stock_movements(ingredient_id);

do $$
declare
  table_name text;
  sequence_name regclass;
  maximum_id bigint;
  sequence_value bigint;
begin
  foreach table_name in array array[
    'categories', 'products', 'orders', 'order_items', 'ingredients', 'stock_movements'
  ]
  loop
    sequence_name := pg_get_serial_sequence(
      format('public.%I', table_name),
      'id'
    )::regclass;
    execute format('select max(id) from public.%I', table_name)
      into maximum_id;
    if maximum_id is not null then
      execute format('select last_value from %s', sequence_name)
        into sequence_value;
      perform setval(sequence_name, greatest(maximum_id, sequence_value), true);
    end if;
  end loop;
end;
$$;

alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.ingredients enable row level security;
alter table public.product_recipes enable row level security;
alter table public.stock_movements enable row level security;

grant select on public.categories, public.products, public.orders, public.order_items,
  public.ingredients, public.product_recipes, public.stock_movements to authenticated;

drop policy if exists "Kasir and admin can read POS categories" on public.categories;
create policy "Kasir and admin can read POS categories"
on public.categories for select to authenticated
using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin'));

drop policy if exists "Kasir and admin can read POS products" on public.products;
create policy "Kasir and admin can read POS products"
on public.products for select to authenticated
using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin'));

drop policy if exists "Kasir and admin can read POS orders" on public.orders;
create policy "Kasir and admin can read POS orders"
on public.orders for select to authenticated
using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin'));

drop policy if exists "Kasir and admin can read POS order items" on public.order_items;
create policy "Kasir and admin can read POS order items"
on public.order_items for select to authenticated
using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin'));

drop policy if exists "Kasir and admin can read POS ingredients" on public.ingredients;
create policy "Kasir and admin can read POS ingredients"
on public.ingredients for select to authenticated
using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin'));

drop policy if exists "Kasir and admin can read POS recipes" on public.product_recipes;
create policy "Kasir and admin can read POS recipes"
on public.product_recipes for select to authenticated
using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin'));

drop policy if exists "Kasir and admin can read POS stock movements" on public.stock_movements;
create policy "Kasir and admin can read POS stock movements"
on public.stock_movements for select to authenticated
using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin'));

create or replace function public.update_kasir_product_stock(
  p_product_id bigint,
  p_stock_ready integer
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
begin
  if actor_role not in ('Kasir', 'admin') then
    raise exception 'Hanya role Kasir atau admin yang dapat mengubah stok menu.';
  end if;
  if p_product_id is null or p_product_id <= 0
    or p_stock_ready is null or p_stock_ready < 0 then
    raise exception 'ID produk atau jumlah stok tidak valid.';
  end if;

  update public.products
  set stock_ready = p_stock_ready,
      updated_at = now()
  where id = p_product_id;

  if not found then
    raise exception 'Produk tidak ditemukan.';
  end if;
end;
$$;

alter function public.update_kasir_product_stock(bigint, integer) owner to postgres;
revoke all on function public.update_kasir_product_stock(bigint, integer) from public, anon;
grant execute on function public.update_kasir_product_stock(bigint, integer) to authenticated;

create or replace function public.normalize_kasir_recipe_name(p_value text)
returns text
language sql
immutable
parallel safe
as $$
  select lower(regexp_replace(trim(coalesce(p_value, '')), '[[:space:]]+', ' ', 'g'));
$$;

create or replace function public.sync_kasir_products_from_barista_recipes()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
  inserted_products integer;
begin
  if actor_role not in ('barista', 'admin') then
    raise exception 'Hanya role Barista atau admin yang dapat menyinkronkan menu dari resep.';
  end if;

  perform pg_advisory_xact_lock(hashtext('kopinisihub.kasir_recipe_product_sync'), 0);

  if exists (
    select public.normalize_kasir_recipe_name(name)
    from public.barista_recipes_shared
    group by public.normalize_kasir_recipe_name(name)
    having count(*) > 1
  ) then
    raise exception 'Ada judul resep duplikat. Rapikan judul resep Barista sebelum sinkronisasi menu.';
  end if;

  insert into public.categories (name)
  select distinct trim(category)
  from public.barista_recipes_shared
  where length(trim(category)) > 0
  on conflict (name) do nothing;

  insert into public.products (
    name, description, price, category_id, stock_ready, stock_sold
  )
  select recipe.name, null, 0, category.id, 0, 0
  from public.barista_recipes_shared as recipe
  join public.categories as category on category.name = trim(recipe.category)
  where not exists (
    select 1
    from public.products as product
    where public.normalize_kasir_recipe_name(product.name)
      = public.normalize_kasir_recipe_name(recipe.name)
  );
  get diagnostics inserted_products = row_count;
  return inserted_products;
end;
$$;

alter function public.sync_kasir_products_from_barista_recipes() owner to postgres;
revoke all on function public.sync_kasir_products_from_barista_recipes() from public, anon;
grant execute on function public.sync_kasir_products_from_barista_recipes() to authenticated;

create or replace function public.kasir_recipe_inventory_name(p_name text)
returns text
language sql
immutable
parallel safe
as $$
  select case public.normalize_kasir_recipe_name(p_name)
    when 'air mineral' then 'AIR MINERAL'
    when 'avocado' then 'ALPUKAT'
    when 'butterscotch syrup' then 'BUTERSCOTT SYRUP'
    when 'es krim coklat' then 'CHOCOLATE ICE CREAM'
    when 'es krim vanilla' then 'VANILLA ICE CREAM'
    when 'evaporasi' then 'EVAPORATED'
    when 'ice cream chocolate' then 'CHOCOLATE ICE CREAM'
    when 'manggo' then 'MANGGA'
    when 'mineral water' then 'AIR MINERAL'
    when 'monalisa' then 'MONALISA WHIP CREAM'
    when 'paper filter' then 'V60 PAPER FILTER 01'
    when 'red velvet' then 'REDVELVET POWDER'
    when 'sunkist slice' then 'SUNKIST'
    when 'sunkist slice (garnish)' then 'SUNKIST'
    when 'sunkist slce' then 'SUNKIST'
    when 'uht' then 'UHT FULL CREAM'
    when 'uht (shake)' then 'UHT FULL CREAM'
    when 'vanilla ice cream (topping)' then 'VANILLA ICE CREAM'
    when 'watermelon' then 'BUAH SEMANGKA'
    when 'melon' then 'BUAH MELON'
    when 'skm' then 'CONDENSEND ( SKM )'
    when 'strawberry' then 'FRESH STRAWBERRY'
    when 'buah strawberry (memarkan)' then 'FRESH STRAWBERRY'
    else trim(coalesce(p_name, ''))
  end;
$$;

create or replace function public.normalize_kasir_recipe_unit(p_unit text)
returns text
language sql
immutable
parallel safe
as $$
  select case replace(
      lower(regexp_replace(trim(coalesce(p_unit, '')), '[[:space:]]+', ' ', 'g')),
      '.', ''
    )
    when 'g' then 'g'
    when 'gr' then 'g'
    when 'gram' then 'g'
    when 'grams' then 'g'
    when 'kg' then 'kg'
    when 'kilogram' then 'kg'
    when 'kilograms' then 'kg'
    when 'l' then 'l'
    when 'liter' then 'l'
    when 'litre' then 'l'
    when 'liters' then 'l'
    when 'litres' then 'l'
    when 'ml' then 'ml'
    when 'milliliter' then 'ml'
    when 'milliliters' then 'ml'
    when 'millilitre' then 'ml'
    when 'millilitres' then 'ml'
    when 'pc' then 'pcs'
    when 'pcs' then 'pcs'
    when 'piece' then 'pcs'
    when 'pieces' then 'pcs'
    else replace(
      lower(regexp_replace(trim(coalesce(p_unit, '')), '[[:space:]]+', ' ', 'g')),
      '.', ''
    )
  end;
$$;

create or replace function public.convert_kasir_recipe_quantity(
  p_amount numeric,
  p_source_unit text,
  p_target_unit text
)
returns numeric
language plpgsql
immutable
parallel safe
as $$
declare
  source_unit text := public.normalize_kasir_recipe_unit(p_source_unit);
  target_unit text := public.normalize_kasir_recipe_unit(p_target_unit);
begin
  if p_amount is null or source_unit = '' or target_unit = '' then
    return null;
  end if;
  if source_unit = target_unit then
    return p_amount;
  end if;
  if source_unit in ('g', 'kg') and target_unit in ('g', 'kg') then
    return p_amount * case when source_unit = 'kg' then 1000 else 1 end
      / case when target_unit = 'kg' then 1000 else 1 end;
  end if;
  if source_unit in ('ml', 'l') and target_unit in ('ml', 'l') then
    return p_amount * case when source_unit = 'l' then 1000 else 1 end
      / case when target_unit = 'l' then 1000 else 1 end;
  end if;
  return null;
end;
$$;

create or replace function public.apply_kasir_recipe_out(
  p_operational_date date,
  p_area text,
  p_inventory_item_id uuid,
  p_quantity numeric,
  p_unit text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  inventory_name text;
  v_updated_by_name text;
  movement_items jsonb;
  latest_session_items jsonb;
  latest_session_submitted_at timestamptz;
  latest_session_shift text;
  movement_updated_at timestamptz;
  movement_item jsonb;
  current_out numeric := 0;
  current_recipe_out numeric := 0;
  item_index integer;
  item_found boolean := false;
begin
  if p_operational_date is null or p_area not in ('waiter', 'barista', 'kitchen')
    or p_inventory_item_id is null or p_quantity is null or p_quantity <= 0
    or nullif(trim(p_unit), '') is null then
    raise exception 'Data pemakaian resep Kasir tidak valid.';
  end if;

  select name into inventory_name
  from public.inventory_catalog_items
  where id = p_inventory_item_id and area = p_area;
  if not found then
    raise exception 'Bahan resep tidak ditemukan di katalog area %.', p_area;
  end if;

  v_updated_by_name := coalesce(
    nullif(trim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
    nullif(trim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
    nullif(trim(auth.jwt() ->> 'email'), ''),
    'Kasir'
  );
  perform set_config('kopinisihub.kasir_checkout', 'on', true);

  select items, submitted_at, shift
  into latest_session_items, latest_session_submitted_at, latest_session_shift
  from public.inventory_sessions
  where operational_date = p_operational_date
    and area = p_area
    and is_submitted
  order by submitted_at desc
  limit 1;
  if jsonb_typeof(latest_session_items) is distinct from 'array' then
    latest_session_items := '[]'::jsonb;
  end if;

  insert into public.inventory_daily_movements (
    operational_date, area, items, updated_by, updated_by_name
  ) values (
    p_operational_date, p_area, latest_session_items, auth.uid(), v_updated_by_name
  )
  on conflict (operational_date, area) do nothing;

  select items, updated_at
  into movement_items, movement_updated_at
  from public.inventory_daily_movements
  where operational_date = p_operational_date and area = p_area
  for update;
  if jsonb_typeof(movement_items) is distinct from 'array' then
    movement_items := '[]'::jsonb;
  end if;
  if latest_session_shift = 'Closing'
    and movement_updated_at <= latest_session_submitted_at then
    movement_items := latest_session_items;
  end if;

  if jsonb_array_length(movement_items) > 0 then
    for item_index in 0..jsonb_array_length(movement_items) - 1 loop
      movement_item := movement_items -> item_index;
      if public.normalize_kasir_recipe_name(movement_item ->> 'name')
        = public.normalize_kasir_recipe_name(inventory_name) then
        if jsonb_typeof(movement_item -> 'out') = 'number' then
          current_out := (movement_item ->> 'out')::numeric;
        elsif coalesce(movement_item ->> 'out', '') ~
          '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$' then
          current_out := (movement_item ->> 'out')::numeric;
        else
          current_out := 0;
        end if;
        if coalesce(movement_item ->> 'kasir_recipe_out', '') ~
          '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$' then
          current_recipe_out := (movement_item ->> 'kasir_recipe_out')::numeric;
        else
          current_recipe_out := 0;
        end if;
        movement_item := jsonb_set(
          movement_item,
          '{out}',
          to_jsonb(current_out + p_quantity),
          true
        );
        movement_item := jsonb_set(
          movement_item,
          '{recipe_out_unit}',
          to_jsonb(public.normalize_kasir_recipe_unit(p_unit)),
          true
        );
        movement_item := jsonb_set(
          movement_item,
          '{kasir_recipe_out}',
          to_jsonb(current_recipe_out + p_quantity),
          true
        );
        movement_items := jsonb_set(
          movement_items,
          array[item_index::text],
          movement_item,
          false
        );
        item_found := true;
        exit;
      end if;
    end loop;
  end if;

  if not item_found then
    movement_items := movement_items || jsonb_build_array(jsonb_build_object(
      'name', inventory_name,
      'in', '',
      'out', p_quantity,
      'recipe_out_unit', public.normalize_kasir_recipe_unit(p_unit),
      'kasir_recipe_out', p_quantity
    ));
  end if;

  update public.inventory_daily_movements
  set items = movement_items,
      updated_by = auth.uid(),
      updated_by_name = v_updated_by_name,
      updated_at = now()
  where operational_date = p_operational_date and area = p_area;
end;
$$;

alter function public.apply_kasir_recipe_out(date, text, uuid, numeric, text) owner to postgres;
revoke all on function public.apply_kasir_recipe_out(date, text, uuid, numeric, text)
  from public, anon, authenticated;

drop function if exists public.checkout_kasir_order(text, jsonb);

create or replace function public.checkout_kasir_order(
  p_checkout_id uuid,
  p_order_type text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
  order_row_id bigint;
  existing_order public.orders%rowtype;
  product_row public.products%rowtype;
  recipe_row public.barista_recipes_shared%rowtype;
  requested_item record;
  recipe_match_count integer;
  ingredient_entry jsonb;
  ingredient_name text;
  inventory_name text;
  ingredient_area text;
  source_unit text;
  target_unit text;
  ingredient_amount numeric;
  consumption_amount numeric;
  inventory_item_id uuid;
  operational_date date := (now() at time zone 'Asia/Jakarta')::date;
  item_subtotal numeric(14, 2);
  order_subtotal numeric(14, 2) := 0;
  order_tax numeric(14, 2) := 0;
begin
  if actor_role not in ('Kasir', 'admin') then
    raise exception 'Hanya role Kasir atau admin yang dapat membuat pesanan.';
  end if;
  if p_order_type is null or p_order_type not in ('Dine In', 'Take Away') then
    raise exception 'Jenis pesanan tidak valid.';
  end if;
  if p_checkout_id is null then
    raise exception 'ID checkout tidak valid. Muat ulang halaman Kasir dan coba lagi.';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Format keranjang tidak valid.';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Keranjang masih kosong.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as entry(value)
    where jsonb_typeof(entry.value) is distinct from 'object'
      or jsonb_typeof(entry.value -> 'product_id') not in ('number', 'string')
      or jsonb_typeof(entry.value -> 'quantity') is distinct from 'number'
      or case
        when coalesce(entry.value ->> 'product_id', '') ~ '^[1-9][0-9]*$'
          then (entry.value ->> 'product_id')::numeric > 9223372036854775807
        else true
      end
      or case
        when coalesce(entry.value ->> 'quantity', '') ~ '^[1-9][0-9]*$'
          then (entry.value ->> 'quantity')::numeric > 2147483647
        else true
      end
  ) then
    raise exception 'Detail produk atau jumlah pesanan tidak valid.';
  end if;

  if exists (
    select 1
    from (
      select (entry.value ->> 'product_id')::bigint as product_id,
             sum((entry.value ->> 'quantity')::numeric) as quantity
      from jsonb_array_elements(p_items) as entry(value)
      group by (entry.value ->> 'product_id')::bigint
    ) as requested
    where requested.quantity > 2147483647
  ) then
    raise exception 'Jumlah pesanan terlalu besar.';
  end if;

  select * into existing_order
  from public.orders
  where checkout_id = p_checkout_id;
  if found then
    return jsonb_build_object(
      'order_id', existing_order.id,
      'order_type', existing_order.order_type,
      'subtotal', existing_order.subtotal,
      'tax', existing_order.tax,
      'total', existing_order.total
    );
  end if;

  insert into public.orders (checkout_id, order_type, created_by)
  values (p_checkout_id, p_order_type, auth.uid())
  on conflict (checkout_id) do nothing
  returning id into order_row_id;

  if order_row_id is null then
    select * into existing_order
    from public.orders
    where checkout_id = p_checkout_id;
    return jsonb_build_object(
      'order_id', existing_order.id,
      'order_type', existing_order.order_type,
      'subtotal', existing_order.subtotal,
      'tax', existing_order.tax,
      'total', existing_order.total
    );
  end if;

  for requested_item in
    select (entry.value ->> 'product_id')::bigint as product_id,
           sum((entry.value ->> 'quantity')::numeric)::integer as quantity
    from jsonb_array_elements(p_items) as entry(value)
    group by (entry.value ->> 'product_id')::bigint
    order by (entry.value ->> 'product_id')::bigint
  loop
    select * into product_row
    from public.products
    where id = requested_item.product_id
    for update;

    if not found then
      raise exception 'Produk ID % tidak ditemukan.', requested_item.product_id;
    end if;
    if product_row.stock_ready < requested_item.quantity then
      raise exception 'Stok % tidak cukup. Tersedia %, dipesan %.',
        product_row.name, product_row.stock_ready, requested_item.quantity;
    end if;
    if product_row.price <= 0 then
      raise exception 'Harga menu "%" belum diatur. Atur harga di tabel products sebelum checkout.',
        product_row.name;
    end if;

    select count(*) into recipe_match_count
    from public.barista_recipes_shared
    where public.normalize_kasir_recipe_name(name)
      = public.normalize_kasir_recipe_name(product_row.name);
    if recipe_match_count = 0 then
      raise exception 'Resep untuk menu "%" tidak ditemukan. Minta Barista membuka halaman Resep agar resep tersinkronisasi.',
        product_row.name;
    end if;
    if recipe_match_count > 1 then
      raise exception 'Ada lebih dari satu resep dengan judul "%". Barista perlu memperbaiki judul resep sebelum checkout.',
        product_row.name;
    end if;

    select * into recipe_row
    from public.barista_recipes_shared
    where public.normalize_kasir_recipe_name(name)
      = public.normalize_kasir_recipe_name(product_row.name)
    limit 1;
    if jsonb_typeof(recipe_row.ingredients) is distinct from 'array'
      or jsonb_array_length(recipe_row.ingredients) = 0 then
      raise exception 'Resep "%" belum memiliki bahan.', recipe_row.name;
    end if;

    item_subtotal := product_row.price * requested_item.quantity;
    order_subtotal := order_subtotal + item_subtotal;

    insert into public.order_items (
      order_id, product_id, product_name, quantity, price, subtotal
    ) values (
      order_row_id, product_row.id, product_row.name, requested_item.quantity,
      product_row.price, item_subtotal
    );

    for ingredient_entry in
      select ingredient.value
      from jsonb_array_elements(recipe_row.ingredients) as ingredient(value)
    loop
      if jsonb_typeof(ingredient_entry) = 'array' then
        if jsonb_array_length(ingredient_entry) < 3 then
          raise exception 'Format bahan pada resep "%" tidak lengkap.', recipe_row.name;
        end if;
        ingredient_name := trim(coalesce(ingredient_entry ->> 0, ''));
        ingredient_amount := nullif(trim(ingredient_entry ->> 1), '')::numeric;
        source_unit := public.normalize_kasir_recipe_unit(ingredient_entry ->> 2);
        ingredient_area := coalesce(nullif(trim(ingredient_entry ->> 3), ''), 'barista');
      elsif jsonb_typeof(ingredient_entry) = 'object' then
        ingredient_name := trim(coalesce(ingredient_entry ->> 'name', ''));
        ingredient_amount := nullif(trim(ingredient_entry ->> 'amount'), '')::numeric;
        source_unit := public.normalize_kasir_recipe_unit(ingredient_entry ->> 'unit');
        ingredient_area := coalesce(nullif(trim(ingredient_entry ->> 'area'), ''), 'barista');
      else
        raise exception 'Format bahan pada resep "%" tidak valid.', recipe_row.name;
      end if;

      if ingredient_name = '' or ingredient_amount is null or ingredient_amount <= 0
        or source_unit = '' then
        raise exception 'Takaran bahan pada resep "%" tidak valid.', recipe_row.name;
      end if;
      if ingredient_area not in ('waiter', 'barista', 'kitchen') then
        raise exception 'Area bahan "%" pada resep "%" tidak valid.',
          ingredient_name, recipe_row.name;
      end if;

      inventory_name := public.kasir_recipe_inventory_name(ingredient_name);
      select id, name, unit
      into inventory_item_id, inventory_name, target_unit
      from public.inventory_catalog_items
      where area = ingredient_area
        and public.normalize_kasir_recipe_name(name)
          = public.normalize_kasir_recipe_name(
            public.kasir_recipe_inventory_name(ingredient_name)
          )
      limit 1;
      if not found then
        raise exception 'Bahan "%" dari resep "%" tidak ditemukan di katalog area %.',
          ingredient_name, recipe_row.name, ingredient_area;
      end if;

      target_unit := public.normalize_kasir_recipe_unit(target_unit);
      if target_unit = '' then
        target_unit := case source_unit
          when 'kg' then 'g'
          when 'l' then 'ml'
          else source_unit
        end;
      end if;
      consumption_amount := public.convert_kasir_recipe_quantity(
        ingredient_amount * requested_item.quantity,
        source_unit,
        target_unit
      );
      if consumption_amount is null then
        raise exception 'Satuan bahan "%" pada resep "%" tidak cocok dengan satuan katalog "%".',
          ingredient_name, recipe_row.name, target_unit;
      end if;

      perform public.apply_kasir_recipe_out(
        operational_date,
        ingredient_area,
        inventory_item_id,
        consumption_amount,
        target_unit
      );
    end loop;

    update public.products
    set stock_ready = stock_ready - requested_item.quantity,
        stock_sold = stock_sold + requested_item.quantity,
        updated_at = now()
    where id = product_row.id;
  end loop;

  update public.orders
  set subtotal = order_subtotal,
      tax = order_tax,
      total = order_subtotal + order_tax
  where id = order_row_id;

  return jsonb_build_object(
    'order_id', order_row_id,
    'order_type', p_order_type,
    'subtotal', order_subtotal,
    'tax', order_tax,
    'total', order_subtotal + order_tax
  );
end;
$$;

alter function public.checkout_kasir_order(uuid, text, jsonb) owner to postgres;
revoke all on function public.checkout_kasir_order(uuid, text, jsonb) from public, anon;
grant execute on function public.checkout_kasir_order(uuid, text, jsonb) to authenticated;
