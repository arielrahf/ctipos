  -- KoPinisi Hub: Supabase PostgreSQL setup
  -- Jalankan seluruh SQL ini di Supabase Dashboard > SQL Editor.
  -- Semua timestamp diset oleh PostgreSQL (server), bukan browser/perangkat waiter.

  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'cti_rpc_owner') then
      execute 'create role cti_rpc_owner nologin inherit nosuperuser nobypassrls';
    end if;
    execute 'grant cti_rpc_owner to postgres';
  end;
  $$;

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

  create table if not exists public.schedule_shift_swap_requests (
    id uuid primary key default gen_random_uuid(),
    week_start date not null references public.work_schedules(week_start) on delete cascade,
    shift_date date not null,
    requester_id uuid not null references auth.users(id) on delete cascade,
    recipient_id uuid not null references auth.users(id) on delete cascade,
    division text not null check (division in ('server', 'barista', 'kitchen')),
    requester_employee_name text not null,
    recipient_employee_name text not null,
    requester_shift_code text not null check (
      requester_shift_code ~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      and requester_shift_code not in ('OFF', 'IZIN')
    ),
    recipient_shift_code text not null check (
      recipient_shift_code ~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      and recipient_shift_code not in ('OFF', 'IZIN')
    ),
    status text not null default 'pending'
      check (status in ('pending', 'accepted', 'rejected')),
    created_at timestamptz not null default now(),
    responded_at timestamptz,
    constraint schedule_shift_swap_distinct_users check (requester_id <> recipient_id),
    constraint schedule_shift_swap_date_in_week check (
      shift_date >= week_start and shift_date <= week_start + 6
    )
  );
  create index if not exists schedule_shift_swap_recipient_status_idx
    on public.schedule_shift_swap_requests(recipient_id, status, created_at desc);
  create index if not exists schedule_shift_swap_requester_status_idx
    on public.schedule_shift_swap_requests(requester_id, status, created_at desc);

  create table if not exists public.schedule_leave_requests (
    id uuid primary key default gen_random_uuid(),
    week_start date not null references public.work_schedules(week_start) on delete cascade,
    leave_date date not null,
    requester_id uuid not null references auth.users(id) on delete cascade,
    division text not null check (division in ('server', 'barista', 'kitchen')),
    employee_name text not null,
    shift_code text not null check (
      shift_code ~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      and shift_code not in ('OFF', 'IZIN')
    ),
    reason text not null check (length(trim(reason)) between 1 and 2000),
    status text not null default 'pending'
      check (status in ('pending', 'approved', 'rejected')),
    reviewed_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    responded_at timestamptz,
    constraint schedule_leave_request_date_in_week check (
      leave_date >= week_start and leave_date <= week_start + 6
    )
  );
  create index if not exists schedule_leave_request_status_created_idx
    on public.schedule_leave_requests(status, created_at desc);
  create index if not exists schedule_leave_request_user_date_idx
    on public.schedule_leave_requests(requester_id, leave_date, status);

  alter table public.schedule_shift_swap_requests
    drop constraint if exists schedule_shift_swap_requests_requester_shift_code_check;
  alter table public.schedule_shift_swap_requests
    drop constraint if exists schedule_shift_swap_requests_recipient_shift_code_check;
  alter table public.schedule_shift_swap_requests
    add constraint schedule_shift_swap_requests_requester_shift_code_check check (
      requester_shift_code ~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      and requester_shift_code not in ('OFF', 'IZIN')
    ),
    add constraint schedule_shift_swap_requests_recipient_shift_code_check check (
      recipient_shift_code ~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      and recipient_shift_code not in ('OFF', 'IZIN')
    );
  alter table public.schedule_leave_requests
    drop constraint if exists schedule_leave_requests_shift_code_check;
  alter table public.schedule_leave_requests
    add constraint schedule_leave_requests_shift_code_check check (
      shift_code ~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      and shift_code not in ('OFF', 'IZIN')
    );

  create table if not exists public.attendance_records (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    employee_name text not null,
    attendance_date date not null,
    clock_in_at timestamptz not null default now(),
    clock_in_photo_path text not null,
    clock_out_at timestamptz,
    clock_out_photo_path text,
    session_number integer not null default 1 check (session_number between 1 and 2),
    shift_code text,
    created_at timestamptz not null default now(),
    constraint attendance_records_clock_out_pair_check
      check ((clock_out_at is null) = (clock_out_photo_path is null)),
    constraint attendance_records_clock_out_after_in_check
      check (clock_out_at is null or clock_out_at >= clock_in_at)
  );
  alter table public.attendance_records
    add column if not exists session_number integer not null default 1
    check (session_number between 1 and 2);
  alter table public.attendance_records
    add column if not exists shift_code text;
  alter table public.attendance_records
    drop constraint if exists attendance_records_user_date_key;
  create unique index if not exists attendance_records_user_date_session_uidx
    on public.attendance_records(user_id, attendance_date, session_number);

  do $$
  declare
    enforcement_trigger_state text;
  begin
    select trigger_row.tgenabled::text
    into enforcement_trigger_state
    from pg_trigger as trigger_row
    where trigger_row.tgrelid = 'public.attendance_records'::regclass
      and trigger_row.tgname = 'trg_enforce_current_outlet'
      and not trigger_row.tgisinternal;

    if enforcement_trigger_state is not null and enforcement_trigger_state <> 'D' then
      alter table public.attendance_records disable trigger trg_enforce_current_outlet;
    end if;

    update public.attendance_records as attendance
    set employee_name = coalesce(
      nullif(trim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(auth_user.raw_user_meta_data ->> 'name'), ''),
      nullif(trim(split_part(auth_user.email, '@', 1)), '')
    )
    from auth.users as auth_user
    where auth_user.id = attendance.user_id
      and attendance.employee_name = 'Pengguna'
      and coalesce(
        nullif(trim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
        nullif(trim(auth_user.raw_user_meta_data ->> 'name'), ''),
        nullif(trim(split_part(auth_user.email, '@', 1)), '')
      ) is not null;

    if enforcement_trigger_state = 'O' then
      alter table public.attendance_records enable trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'R' then
      alter table public.attendance_records enable replica trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'A' then
      alter table public.attendance_records enable always trigger trg_enforce_current_outlet;
    end if;
  end;
  $$;

  create index if not exists attendance_records_date_time_idx
    on public.attendance_records(attendance_date desc, clock_in_at desc);

  create table if not exists public.attendance_location_settings (
    id boolean primary key default true check (id),
    latitude double precision not null check (latitude between -90 and 90),
    longitude double precision not null check (longitude between -180 and 180),
    radius_m integer not null default 100 check (radius_m between 25 and 5000),
    updated_by uuid references auth.users(id) on delete set null,
    updated_at timestamptz not null default now()
  );

  create table if not exists public.inventory_daily_movements (
    operational_date date not null,
    area text not null check (area in ('waiter', 'kitchen', 'barista')),
    items jsonb not null,
    updated_by uuid not null,
    updated_by_name text not null,
    updated_at timestamptz not null default now(),
    primary key (operational_date, area)
  );
  -- Keep the author UUID and snapshot as audit history after a managed account is deleted.
  alter table public.inventory_daily_movements
    drop constraint if exists inventory_daily_movements_updated_by_fkey;

  create table if not exists public.inventory_monthly_closings (
    id uuid primary key default gen_random_uuid(),
    period_start date not null check (period_start = date_trunc('month', period_start)::date),
    area text not null check (area in ('waiter', 'kitchen', 'barista')),
    items jsonb not null check (jsonb_typeof(items) = 'array'),
    submitted_by uuid not null,
    submitted_by_name text not null,
    submitted_at timestamptz not null default now()
  );

  alter table public.inventory_monthly_closings
    add column if not exists period_start date;
  drop trigger if exists trg_inventory_monthly_closing_period
    on public.inventory_monthly_closings;
  drop trigger if exists trg_inventory_monthly_closing_timestamp
    on public.inventory_monthly_closings;
  do $$
  begin
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'inventory_monthly_closings'
        and column_name = 'month_start'
    ) then
      alter table public.inventory_monthly_closings disable trigger user;
      update public.inventory_monthly_closings
      set period_start = month_start
      where period_start is null;
      alter table public.inventory_monthly_closings
        alter column period_start set not null;
      alter table public.inventory_monthly_closings
        drop column month_start cascade;
      alter table public.inventory_monthly_closings enable trigger user;
    end if;
  end;
  $$;
  alter table public.inventory_monthly_closings
    alter column period_start set not null;
  do $$
  begin
    if not exists (
      select 1
      from pg_constraint
      where conrelid = 'public.inventory_monthly_closings'::regclass
        and conname = 'inventory_monthly_closings_period_start_check'
    ) then
      alter table public.inventory_monthly_closings
        add constraint inventory_monthly_closings_period_start_check
        check (period_start = date_trunc('month', period_start)::date);
    end if;
  end;
  $$;

  create or replace function public.set_inventory_monthly_closing_timestamp()
  returns trigger
  language plpgsql
  set search_path = public, pg_temp
  as $$
  begin
    new.submitted_at := now();
    return new;
  end;
  $$;
  drop trigger if exists trg_inventory_monthly_closing_timestamp
    on public.inventory_monthly_closings;
  create trigger trg_inventory_monthly_closing_timestamp
  before insert on public.inventory_monthly_closings
  for each row execute function public.set_inventory_monthly_closing_timestamp();

  create or replace function public.enforce_inventory_monthly_closing_period()
  returns trigger
  language plpgsql
  set search_path = public, pg_temp
  as $$
  declare
    jakarta_today date := (now() at time zone 'Asia/Jakarta')::date;
    current_month_start date;
    stocktake_item jsonb;
  begin
    if tg_op = 'INSERT' and public.current_inventory_mode() <> 'Monthly' then
      raise exception 'Stocktake bulanan hanya tersedia saat mode inventory Monthly aktif.';
    end if;
    if jsonb_typeof(new.items) <> 'array' then
      raise exception 'Snapshot stocktake harus berupa daftar item.';
    end if;
    for stocktake_item in select value from jsonb_array_elements(new.items)
    loop
      if jsonb_typeof(stocktake_item) <> 'object'
        or jsonb_typeof(stocktake_item -> 'ending') <> 'number'
        or (stocktake_item ->> 'ending')::numeric < 0 then
        raise exception 'Setiap item stocktake harus memiliki ending berupa jumlah fisik nonnegatif.';
      end if;
    end loop;
    current_month_start := date_trunc('month', jakarta_today)::date;
    if new.period_start > current_month_start then
      raise exception 'Bulan stocktake tidak boleh melewati bulan berjalan (Asia/Jakarta).';
    end if;
    return new;
  end;
  $$;
  drop trigger if exists trg_inventory_monthly_closing_period
    on public.inventory_monthly_closings;
  create trigger trg_inventory_monthly_closing_period
  before insert or update on public.inventory_monthly_closings
  for each row execute function public.enforce_inventory_monthly_closing_period();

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
    recipe_area text not null default 'barista'
      check (recipe_area in ('barista', 'kitchen')),
    menu_group text not null default 'Minuman'
      check (length(trim(menu_group)) between 1 and 40),
    name text not null check (length(trim(name)) > 0),
    category text not null check (length(trim(category)) <= 40),
    ingredients jsonb not null check (jsonb_typeof(ingredients) = 'array'),
    kasir_modifiers jsonb not null default '[]'::jsonb
      check (jsonb_typeof(kasir_modifiers) = 'array'),
    variant_group_name text,
    is_prep_recipe boolean not null default false,
    yield_quantity numeric not null default 1 check (yield_quantity > 0),
    yield_unit text not null default 'porsi' check (length(trim(yield_unit)) between 1 and 20),
    is_active boolean not null default true,
    updated_by uuid references auth.users(id) on delete set null,
    updated_at timestamptz not null default now()
  );
  alter table public.barista_recipes_shared
    add column if not exists is_active boolean not null default true;
  alter table public.barista_recipes_shared
    add column if not exists recipe_area text not null default 'barista';
  alter table public.barista_recipes_shared
    add column if not exists menu_group text not null default 'Minuman';
  alter table public.barista_recipes_shared
    drop constraint if exists barista_recipes_shared_menu_group_check;
  alter table public.barista_recipes_shared
    add constraint barista_recipes_shared_menu_group_check
    check (length(trim(menu_group)) between 1 and 40);
  alter table public.barista_recipes_shared
    add column if not exists is_prep_recipe boolean not null default false;
  alter table public.barista_recipes_shared
    add column if not exists yield_quantity numeric not null default 1;
  alter table public.barista_recipes_shared
    add column if not exists yield_unit text not null default 'porsi';
  alter table public.barista_recipes_shared
    add column if not exists kasir_modifiers jsonb not null default '[]'::jsonb
      check (jsonb_typeof(kasir_modifiers) = 'array');
  alter table public.barista_recipes_shared
    add column if not exists variant_group_name text;
  alter table public.barista_recipes_shared
    drop constraint if exists barista_recipes_shared_category_check;
  alter table public.barista_recipes_shared
    add constraint barista_recipes_shared_category_check
    check (length(trim(category)) <= 40);

  do $$
  begin
    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.barista_recipes_shared'::regclass
        and conname = 'barista_recipes_shared_recipe_area_check'
    ) then
      alter table public.barista_recipes_shared
        add constraint barista_recipes_shared_recipe_area_check
        check (recipe_area in ('barista', 'kitchen'));
    end if;
    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.barista_recipes_shared'::regclass
        and conname = 'barista_recipes_shared_yield_quantity_check'
    ) then
      alter table public.barista_recipes_shared
        add constraint barista_recipes_shared_yield_quantity_check
        check (yield_quantity > 0);
    end if;
    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.barista_recipes_shared'::regclass
        and conname = 'barista_recipes_shared_yield_unit_check'
    ) then
      alter table public.barista_recipes_shared
        add constraint barista_recipes_shared_yield_unit_check
        check (length(trim(yield_unit)) between 1 and 20);
    end if;
  end;
  $$;

  alter table public.barista_recipes_shared
    add column if not exists source_name text;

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
    if actor_role not in ('admin', 'superadmin', 'waiter', 'kitchen', 'barista', 'tester') then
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

  create or replace function public.normalize_schedule_division(input_division text)
  returns text language sql immutable as $$
    select case lower(trim(coalesce(input_division, '')))
      when 'waiter' then 'server'
      else lower(trim(coalesce(input_division, '')))
    end;
  $$;

  create or replace function public.schedule_account_division(p_user_id uuid)
  returns text
  language sql
  stable
  security definer
  set search_path = ''
  as $$
    select public.normalize_schedule_division(
      coalesce(nullif(trim(auth_user.raw_app_meta_data ->> 'role'), ''), 'waiter')
    )
    from auth.users as auth_user
    where auth_user.id = p_user_id;
  $$;
  alter function public.schedule_account_division(uuid) owner to postgres;
  revoke all on function public.schedule_account_division(uuid) from public, anon, authenticated;
  grant execute on function public.schedule_account_division(uuid) to cti_rpc_owner;

  create or replace function public.create_schedule_shift_swap_request(
    p_week_start date,
    p_shift_date date,
    p_recipient_id uuid
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(nullif(trim(auth.jwt() -> 'app_metadata' ->> 'role'), ''), 'waiter'));
    actor_name text := coalesce(
      nullif(trim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
      nullif(trim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
      nullif(trim(auth.jwt() ->> 'email'), ''),
      'Pegawai'
    );
    expected_division text;
    recipient_role text;
    schedule_json jsonb;
    requester_employee jsonb;
    recipient_employee jsonb;
    requester_index integer;
    recipient_index integer;
    requester_shift text;
    recipient_shift text;
    inserted_request public.schedule_shift_swap_requests;
  begin
    if actor_id is null or p_recipient_id is null then
      raise exception 'Sesi login tidak valid.';
    end if;

    expected_division := case actor_role
      when 'waiter' then 'server'
      when 'barista' then 'barista'
      when 'kitchen' then 'kitchen'
      else null
    end;
    if expected_division is null then
      raise exception 'Hanya Waiter, Barista, atau Kitchen yang dapat mengajukan tukar shift.';
    end if;
    if actor_id = p_recipient_id then
      raise exception 'Tidak dapat mengajukan tukar shift dengan akun sendiri.';
    end if;
    if p_shift_date < p_week_start or p_shift_date > p_week_start + 6
      or extract(isodow from p_week_start) <> 1 then
      raise exception 'Tanggal atau minggu jadwal tidak valid.';
    end if;

    recipient_role := public.schedule_account_division(p_recipient_id);
    if recipient_role is distinct from expected_division then
      raise exception 'Role akun penerima (%) tidak cocok dengan divisi jadwal (%).',
        coalesce(recipient_role, '(kosong)'),
        expected_division;
    end if;

    select schedule.schedule
    into schedule_json
    from public.work_schedules as schedule
    where schedule.week_start = p_week_start
      and schedule.week_end >= p_shift_date
    for update;
    if schedule_json is null then
      raise exception 'Jadwal untuk tanggal tersebut tidak ditemukan.';
    end if;
    if jsonb_typeof(schedule_json -> 'employees') <> 'array' then
      raise exception 'Data pegawai pada jadwal tidak valid.';
    end if;

    select (employee.ordinality - 1)::integer, employee.value
    into requester_index, requester_employee
    from jsonb_array_elements(schedule_json -> 'employees')
      with ordinality as employee(value, ordinality)
    where public.normalize_schedule_division(employee.value ->> 'division') = expected_division
      and (
        employee.value ->> 'account_id' = actor_id::text
        or (
          nullif(employee.value ->> 'account_id', '') is null
          and public.normalize_schedule_identity(employee.value ->> 'name') =
            public.normalize_schedule_identity(actor_name)
        )
      )
    order by employee.ordinality
    limit 1;
    if requester_employee is null then
      raise exception 'Akun Anda belum dipetakan pada jadwal di divisi ini.';
    end if;

    select (employee.ordinality - 1)::integer, employee.value
    into recipient_index, recipient_employee
    from jsonb_array_elements(schedule_json -> 'employees')
      with ordinality as employee(value, ordinality)
    where employee.value ->> 'account_id' = p_recipient_id::text
      and public.normalize_schedule_division(employee.value ->> 'division') = expected_division
    order by employee.ordinality
    limit 1;
    if recipient_employee is null then
      raise exception 'Pegawai yang dipilih belum dipetakan pada jadwal di divisi ini.';
    end if;
    if requester_index = recipient_index then
      raise exception 'Tidak dapat mengajukan tukar shift dengan akun sendiri.';
    end if;

    requester_shift := upper(coalesce(requester_employee -> 'shifts' ->> p_shift_date::text, ''));
    recipient_shift := upper(coalesce(recipient_employee -> 'shifts' ->> p_shift_date::text, ''));
    if requester_shift !~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      or requester_shift in ('OFF', 'IZIN')
      or recipient_shift !~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      or recipient_shift in ('OFF', 'IZIN') then
      raise exception 'Tukar shift hanya dapat dilakukan untuk dua shift kerja.';
    end if;

    if exists (
      select 1
      from public.schedule_shift_swap_requests as request
      where request.shift_date = p_shift_date
        and request.status = 'pending'
        and (
          request.requester_id in (actor_id, p_recipient_id)
          or request.recipient_id in (actor_id, p_recipient_id)
        )
    ) then
      raise exception 'Masih ada permintaan tukar shift yang menunggu keputusan untuk salah satu pegawai.';
    end if;
    if exists (
      select 1
      from public.schedule_leave_requests as request
      where request.leave_date = p_shift_date
        and request.status = 'pending'
        and request.requester_id in (actor_id, p_recipient_id)
    ) then
      raise exception 'Salah satu pegawai sudah memiliki pengajuan izin yang menunggu keputusan untuk tanggal tersebut.';
    end if;

    insert into public.schedule_shift_swap_requests (
      week_start,
      shift_date,
      requester_id,
      recipient_id,
      division,
      requester_employee_name,
      recipient_employee_name,
      requester_shift_code,
      recipient_shift_code
    )
    values (
      p_week_start,
      p_shift_date,
      actor_id,
      p_recipient_id,
      expected_division,
      coalesce(nullif(trim(requester_employee ->> 'name'), ''), actor_name),
      coalesce(nullif(trim(recipient_employee ->> 'name'), ''), 'Pegawai'),
      requester_shift,
      recipient_shift
    )
    returning * into inserted_request;

    return to_jsonb(inserted_request);
  end;
  $$;
  alter function public.create_schedule_shift_swap_request(date, date, uuid) owner to postgres;
  revoke all on function public.create_schedule_shift_swap_request(date, date, uuid) from public, anon;
  grant execute on function public.create_schedule_shift_swap_request(date, date, uuid) to authenticated;

  create or replace function public.respond_schedule_shift_swap_request(
    p_request_id uuid,
    p_accept boolean
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(nullif(trim(auth.jwt() -> 'app_metadata' ->> 'role'), ''), 'waiter'));
    actor_division text;
    request_row public.schedule_shift_swap_requests;
    schedule_json jsonb;
    requester_employee jsonb;
    recipient_employee jsonb;
    requester_index integer;
    recipient_index integer;
    requester_shift text;
    recipient_shift text;
  begin
    if actor_id is null or p_request_id is null or p_accept is null then
      raise exception 'Data keputusan tukar shift tidak valid.';
    end if;

    actor_division := case actor_role
      when 'waiter' then 'server'
      when 'barista' then 'barista'
      when 'kitchen' then 'kitchen'
      else null
    end;
    if actor_division is null then
      raise exception 'Hanya pegawai Waiter, Barista, atau Kitchen yang dapat merespons.';
    end if;

    select *
    into request_row
    from public.schedule_shift_swap_requests
    where id = p_request_id
      and recipient_id = actor_id;
    if not found then
      raise exception 'Permintaan tukar shift tidak ditemukan atau bukan ditujukan kepada Anda.';
    end if;
    if request_row.status <> 'pending' then
      raise exception 'Permintaan tukar shift ini sudah diproses.';
    end if;
    if request_row.division <> actor_division then
      raise exception 'Divisi akun tidak sesuai dengan permintaan tukar shift.';
    end if;

    select schedule.schedule
    into schedule_json
    from public.work_schedules as schedule
    where schedule.week_start = request_row.week_start
      and schedule.week_end >= request_row.shift_date
    for update;
    if schedule_json is null then
      raise exception 'Jadwal untuk permintaan ini tidak ditemukan.';
    end if;

    select *
    into request_row
    from public.schedule_shift_swap_requests
    where id = p_request_id
      and recipient_id = actor_id
    for update;
    if not found then
      raise exception 'Permintaan tukar shift tidak ditemukan.';
    end if;
    if request_row.status <> 'pending' then
      raise exception 'Permintaan tukar shift ini sudah diproses.';
    end if;

    if p_accept then
      select (employee.ordinality - 1)::integer, employee.value
      into requester_index, requester_employee
      from jsonb_array_elements(schedule_json -> 'employees')
        with ordinality as employee(value, ordinality)
      where public.normalize_schedule_division(employee.value ->> 'division') = request_row.division
        and (
          employee.value ->> 'account_id' = request_row.requester_id::text
          or (
            nullif(employee.value ->> 'account_id', '') is null
            and public.normalize_schedule_identity(employee.value ->> 'name') =
              public.normalize_schedule_identity(request_row.requester_employee_name)
          )
        )
      order by employee.ordinality
      limit 1;
      if requester_employee is null then
        raise exception 'Jadwal pemohon sudah berubah; tukar shift tidak dapat diterapkan.';
      end if;

      select (employee.ordinality - 1)::integer, employee.value
      into recipient_index, recipient_employee
      from jsonb_array_elements(schedule_json -> 'employees')
        with ordinality as employee(value, ordinality)
      where public.normalize_schedule_division(employee.value ->> 'division') = request_row.division
        and (
          employee.value ->> 'account_id' = actor_id::text
          or (
            nullif(employee.value ->> 'account_id', '') is null
            and public.normalize_schedule_identity(employee.value ->> 'name') =
              public.normalize_schedule_identity(request_row.recipient_employee_name)
          )
        )
      order by employee.ordinality
      limit 1;
      if recipient_employee is null or requester_index = recipient_index then
        raise exception 'Jadwal penerima sudah berubah; tukar shift tidak dapat diterapkan.';
      end if;

      requester_shift := upper(coalesce(requester_employee -> 'shifts' ->> request_row.shift_date::text, ''));
      recipient_shift := upper(coalesce(recipient_employee -> 'shifts' ->> request_row.shift_date::text, ''));
      if requester_shift <> request_row.requester_shift_code
        or recipient_shift <> request_row.recipient_shift_code then
        raise exception 'Kode shift sudah berubah; permintaan ini tidak dapat diterapkan.';
      end if;

      schedule_json := jsonb_set(
        schedule_json,
        array['employees', requester_index::text, 'shifts', request_row.shift_date::text],
        to_jsonb(request_row.recipient_shift_code),
        false
      );
      schedule_json := jsonb_set(
        schedule_json,
        array['employees', recipient_index::text, 'shifts', request_row.shift_date::text],
        to_jsonb(request_row.requester_shift_code),
        false
      );
      update public.work_schedules
      set schedule = schedule_json
      where week_start = request_row.week_start;
    end if;

    update public.schedule_shift_swap_requests
    set status = case when p_accept then 'accepted' else 'rejected' end,
        responded_at = now()
    where id = p_request_id
    returning * into request_row;

    return to_jsonb(request_row);
  end;
  $$;
  alter function public.respond_schedule_shift_swap_request(uuid, boolean) owner to postgres;
  revoke all on function public.respond_schedule_shift_swap_request(uuid, boolean) from public, anon;
  grant execute on function public.respond_schedule_shift_swap_request(uuid, boolean) to authenticated;

  create or replace function public.create_schedule_leave_request(
    p_week_start date,
    p_leave_date date,
    p_reason text
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(nullif(trim(auth.jwt() -> 'app_metadata' ->> 'role'), ''), 'waiter'));
    actor_name text := coalesce(
      nullif(trim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
      nullif(trim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
      nullif(trim(auth.jwt() ->> 'email'), ''),
      'Pegawai'
    );
    expected_division text;
    schedule_json jsonb;
    employee jsonb;
    shift_code text;
    inserted_request public.schedule_leave_requests;
  begin
    if actor_id is null then
      raise exception 'Sesi login tidak valid.';
    end if;
    expected_division := case actor_role
      when 'waiter' then 'server'
      when 'barista' then 'barista'
      when 'kitchen' then 'kitchen'
      else null
    end;
    if expected_division is null then
      raise exception 'Hanya pegawai Waiter, Barista, atau Kitchen yang dapat mengajukan izin.';
    end if;
    if length(trim(coalesce(p_reason, ''))) = 0 or length(trim(p_reason)) > 2000 then
      raise exception 'Alasan izin wajib diisi (maksimal 2000 karakter).';
    end if;
    if p_leave_date < p_week_start or p_leave_date > p_week_start + 6
      or extract(isodow from p_week_start) <> 1 then
      raise exception 'Tanggal atau minggu jadwal tidak valid.';
    end if;

    select schedule.schedule
    into schedule_json
    from public.work_schedules as schedule
    where schedule.week_start = p_week_start
      and schedule.week_end >= p_leave_date
    for update;
    if schedule_json is null or jsonb_typeof(schedule_json -> 'employees') <> 'array' then
      raise exception 'Jadwal untuk tanggal tersebut tidak ditemukan atau tidak valid.';
    end if;

    select schedule_employee.value
    into employee
    from jsonb_array_elements(schedule_json -> 'employees')
      with ordinality as schedule_employee(value, ordinality)
    where public.normalize_schedule_division(schedule_employee.value ->> 'division') = expected_division
      and (
        schedule_employee.value ->> 'account_id' = actor_id::text
        or (
          nullif(schedule_employee.value ->> 'account_id', '') is null
          and public.normalize_schedule_identity(schedule_employee.value ->> 'name') =
            public.normalize_schedule_identity(actor_name)
        )
      )
    order by schedule_employee.ordinality
    limit 1;
    if employee is null then
      raise exception 'Akun Anda belum dipetakan pada jadwal di divisi ini.';
    end if;

    shift_code := upper(coalesce(employee -> 'shifts' ->> p_leave_date::text, ''));
    if shift_code !~ '^[A-Z0-9][A-Z0-9_-]{0,9}$'
      or shift_code in ('OFF', 'IZIN') then
      raise exception 'Izin hanya dapat diajukan untuk hari dengan shift kerja.';
    end if;

    if exists (
      select 1
      from public.schedule_leave_requests as request
      where request.requester_id = actor_id
        and request.leave_date = p_leave_date
        and request.status = 'pending'
    ) then
      raise exception 'Masih ada pengajuan izin yang menunggu keputusan untuk tanggal tersebut.';
    end if;
    if exists (
      select 1
      from public.schedule_shift_swap_requests as request
      where request.shift_date = p_leave_date
        and request.status = 'pending'
        and (request.requester_id = actor_id or request.recipient_id = actor_id)
    ) then
      raise exception 'Kamu memiliki permintaan tukar shift yang menunggu keputusan untuk tanggal tersebut.';
    end if;

    insert into public.schedule_leave_requests (
      week_start,
      leave_date,
      requester_id,
      division,
      employee_name,
      shift_code,
      reason
    )
    values (
      p_week_start,
      p_leave_date,
      actor_id,
      expected_division,
      coalesce(nullif(trim(employee ->> 'name'), ''), actor_name),
      shift_code,
      trim(p_reason)
    )
    returning * into inserted_request;

    return to_jsonb(inserted_request);
  end;
  $$;
  alter function public.create_schedule_leave_request(date, date, text) owner to postgres;
  revoke all on function public.create_schedule_leave_request(date, date, text) from public, anon;
  grant execute on function public.create_schedule_leave_request(date, date, text) to authenticated;

  create or replace function public.respond_schedule_leave_request(
    p_request_id uuid,
    p_approve boolean
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    request_row public.schedule_leave_requests;
    schedule_json jsonb;
    employee jsonb;
    employee_index integer;
    current_shift text;
  begin
    if actor_id is null or p_request_id is null or p_approve is null then
      raise exception 'Data keputusan izin tidak valid.';
    end if;
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat memutuskan pengajuan izin.';
    end if;

    select *
    into request_row
    from public.schedule_leave_requests
    where id = p_request_id
    for update;
    if not found then
      raise exception 'Pengajuan izin tidak ditemukan.';
    end if;
    if request_row.status <> 'pending' then
      raise exception 'Pengajuan izin ini sudah diproses.';
    end if;

    select schedule.schedule
    into schedule_json
    from public.work_schedules as schedule
    where schedule.week_start = request_row.week_start
      and schedule.week_end >= request_row.leave_date
    for update;
    if schedule_json is null then
      raise exception 'Jadwal untuk pengajuan izin ini tidak ditemukan.';
    end if;

    if p_approve then
      select (schedule_employee.ordinality - 1)::integer, schedule_employee.value
      into employee_index, employee
      from jsonb_array_elements(schedule_json -> 'employees')
        with ordinality as schedule_employee(value, ordinality)
      where public.normalize_schedule_division(schedule_employee.value ->> 'division') = request_row.division
        and (
          schedule_employee.value ->> 'account_id' = request_row.requester_id::text
          or (
            nullif(schedule_employee.value ->> 'account_id', '') is null
            and public.normalize_schedule_identity(schedule_employee.value ->> 'name') =
              public.normalize_schedule_identity(request_row.employee_name)
          )
        )
      order by schedule_employee.ordinality
      limit 1;
      if employee is null then
        raise exception 'Pegawai tidak lagi ditemukan pada jadwal tersebut.';
      end if;

      current_shift := upper(coalesce(employee -> 'shifts' ->> request_row.leave_date::text, ''));
      if current_shift <> request_row.shift_code then
        raise exception 'Shift sudah berubah; pengajuan izin tidak dapat diterapkan.';
      end if;

      schedule_json := jsonb_set(
        schedule_json,
        array['employees', employee_index::text, 'shifts', request_row.leave_date::text],
        to_jsonb('IZIN'::text),
        false
      );
      update public.work_schedules
      set schedule = schedule_json
      where week_start = request_row.week_start;
    end if;

    update public.schedule_leave_requests
    set status = case when p_approve then 'approved' else 'rejected' end,
        reviewed_by = actor_id,
        responded_at = now()
    where id = p_request_id
    returning * into request_row;

    return to_jsonb(request_row);
  end;
  $$;
  alter function public.respond_schedule_leave_request(uuid, boolean) owner to postgres;
  revoke all on function public.respond_schedule_leave_request(uuid, boolean) from public, anon;
  grant execute on function public.respond_schedule_leave_request(uuid, boolean) to authenticated;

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
      when 'kitchen' then 'kitchen'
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
      and (
        (
          nullif(employee.value ->> 'account_id', '') is not null
          and employee.value ->> 'account_id' = auth.uid()::text
        )
        or (
          nullif(employee.value ->> 'account_id', '') is null
          and public.normalize_schedule_identity(employee.value ->> 'name') =
            public.normalize_schedule_identity(account_name)
        )
      )
      and public.normalize_schedule_division(employee.value ->> 'division') = expected_division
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
    is_closing_grace := actor_role in ('waiter', 'barista', 'kitchen')
      and p_inventory_shift = 'Closing'
      and p_operational_date = jakarta_date - 1
      and minute_of_day = 0
      and extract(dow from jakarta_date) <> 0
      and extract(dow from p_operational_date) <> 0;
    if p_operational_date <> jakarta_date and not is_closing_grace then
      raise exception 'Tanggal operasional hanya boleh hari ini, kecuali Closing Evening sampai pukul 00.00 hari berikutnya (Asia/Jakarta).';
    end if;
    if public.current_inventory_mode() = 'Monthly' then
      if p_inventory_shift <> 'Movement' then
        raise exception 'Mode Monthly menggunakan pergerakan inventory tanpa tahap Opening, Middle, atau Closing.';
      end if;
      if actor_role not in ('admin', 'superadmin', 'tester', 'waiter', 'kitchen', 'barista') then
        raise exception 'Role akun tidak memiliki akses inventory.';
      end if;
      if actor_role not in ('admin', 'superadmin', 'tester') and p_inventory_area <> actor_role then
        raise exception 'Area inventory tidak sesuai dengan role akun.';
      end if;
      return;
    end if;
    if p_inventory_shift not in ('Opening', 'Closing', 'Middle') then
      raise exception 'Shift inventory tidak valid.';
    end if;
    if actor_role not in ('admin', 'superadmin', 'tester', 'waiter', 'kitchen', 'barista') then
      raise exception 'Role akun tidak memiliki akses inventory.';
    end if;
    if actor_role not in ('admin', 'superadmin', 'tester') and p_inventory_area <> actor_role then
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
    if actor_role in ('admin', 'superadmin', 'tester') then
      return;
    end if;
    if extract(dow from p_operational_date) = 0
      or extract(dow from jakarta_date) = 0 then
      raise exception 'Hari Minggu OFF. Role ini hanya dapat melihat data.';
    end if;

    shift_code := public.inventory_schedule_code(actor_role, p_operational_date);
    if shift_code is null then
      raise exception 'Jadwal shift hari ini belum tersedia untuk akun ini.';
    end if;
    if shift_code = 'OFF' then
      raise exception 'Shift OFF. Inventory tidak dapat diisi.';
    end if;
    if shift_code = 'MS' then
      raise exception 'Aturan inventory untuk Morning Split (MS) belum ditentukan.';
    end if;
    if is_closing_grace and shift_code <> 'E' then
      raise exception 'Waktu tambahan pukul 00.00 hanya untuk Evening Shift.';
    end if;

    if actor_role = 'kitchen' then
      if shift_code not in ('M', 'MD', 'E') then
        raise exception 'Kode shift belum memiliki aturan inventory.';
      end if;
      if p_inventory_shift = 'Middle' then
        raise exception 'Kitchen hanya dapat mengisi Opening atau Closing.';
      end if;
    else
      if shift_code = 'M' then
        if p_inventory_shift <> 'Opening' then
          raise exception 'Morning Shift hanya dapat mengisi Opening.';
        end if;
      elsif shift_code = 'MD' then
        if p_inventory_shift <> 'Middle' then
          raise exception 'Middle Shift hanya dapat mengisi pergerakan harian.';
        end if;
      elsif shift_code = 'E' then
        if p_inventory_shift <> 'Closing' then
          raise exception 'Evening Shift hanya dapat mengisi Closing.';
        end if;
      else
        raise exception 'Kode shift belum memiliki aturan inventory.';
      end if;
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
    if current_user in ('postgres', 'cti_rpc_owner')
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
    if public.current_inventory_mode() = 'Monthly' then
      perform public.enforce_inventory_shift_window(
        new.area,
        new.operational_date,
        'Movement'
      );
    else
      perform public.enforce_inventory_shift_window(
        new.area,
        new.operational_date,
        'Middle'
      );
    end if;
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
      when auth_user.raw_app_meta_data ->> 'role' in ('admin', 'superadmin', 'waiter', 'kitchen', 'barista')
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
  alter table public.schedule_shift_swap_requests enable row level security;
  revoke all on table public.schedule_shift_swap_requests from anon, authenticated;
  grant select on table public.schedule_shift_swap_requests to authenticated;
  alter table public.schedule_leave_requests enable row level security;
  revoke all on table public.schedule_leave_requests from anon, authenticated;
  grant select on table public.schedule_leave_requests to authenticated;
  alter table public.attendance_records enable row level security;
  revoke insert, update, delete on public.attendance_records from anon, authenticated;
  grant select on public.attendance_records to authenticated;
  grant delete on public.attendance_records to authenticated;
  alter table public.attendance_location_settings enable row level security;
  revoke all on public.attendance_location_settings from anon, authenticated;
  grant select on public.attendance_location_settings to authenticated;
  alter table public.inventory_daily_movements enable row level security;
  grant select, insert, update, delete on public.inventory_daily_movements to authenticated;
  alter table public.inventory_monthly_closings enable row level security;
  revoke all on public.inventory_monthly_closings from anon, authenticated;
  grant select, insert on public.inventory_monthly_closings to authenticated;
  grant update (items) on public.inventory_monthly_closings to authenticated;
  alter table public.inventory_area_columns enable row level security;
  grant select, insert, update on public.inventory_area_columns to authenticated;
  alter table public.inventory_catalog_items enable row level security;
  grant select, insert, update, delete on public.inventory_catalog_items to authenticated;
  alter table public.inventory_catalog_source_state enable row level security;
  grant select, insert, update on public.inventory_catalog_source_state to authenticated;
  alter table public.barista_recipes_shared enable row level security;
  grant select, insert, update on public.barista_recipes_shared to authenticated;

  drop policy if exists "users and admin can read attendance records" on public.attendance_records;
  create policy "users and admin can read attendance records"
  on public.attendance_records for select
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'kasir'
    and (
      user_id = auth.uid()
      or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    )
  );

  drop policy if exists "admin users can delete attendance records" on public.attendance_records;
  create policy "admin users can delete attendance records"
  on public.attendance_records for delete
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  );

  drop policy if exists "attendance users can read location settings" on public.attendance_location_settings;
  create policy "attendance users can read location settings"
  on public.attendance_location_settings for select
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'kasir'
  );

  -- Role Admin/Superadmin harus diset pada app_metadata melalui jalur tepercaya
  -- (Supabase Admin API/server), bukan user_metadata yang dapat diubah user.
  drop policy if exists "authenticated users can read inventory" on public.inventory_sessions;
  drop policy if exists "admin users can read inventory" on public.inventory_sessions;
  drop policy if exists "users can read their inventory area" on public.inventory_sessions;
  create policy "users can read their inventory area"
  on public.inventory_sessions for select
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  );

  drop policy if exists "authenticated users can submit inventory" on public.inventory_sessions;
  drop policy if exists "users can submit their inventory area" on public.inventory_sessions;
  create policy "users can submit their inventory area"
  on public.inventory_sessions for insert
  to authenticated with check (
    submitted_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
    )
  );

  drop policy if exists "users can update their inventory area" on public.inventory_sessions;
  create policy "users can update their inventory area"
  on public.inventory_sessions for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
  with check (
    submitted_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
    )
  );

  drop policy if exists "admin users can delete inventory history" on public.inventory_sessions;
  create policy "admin users can delete inventory history"
  on public.inventory_sessions for delete
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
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
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
    )
  );

  drop policy if exists "users can update inventory area columns" on public.inventory_area_columns;
  create policy "users can update inventory area columns"
  on public.inventory_area_columns for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
  with check (
    updated_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
    )
  );

  drop policy if exists "users can read daily inventory movements" on public.inventory_daily_movements;
  create policy "users can read daily inventory movements"
  on public.inventory_daily_movements for select
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  );

  drop policy if exists "users can insert daily inventory movements" on public.inventory_daily_movements;
  create policy "users can insert daily inventory movements"
  on public.inventory_daily_movements for insert
  to authenticated with check (
    updated_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
    )
  );

  drop policy if exists "users can update daily inventory movements" on public.inventory_daily_movements;
  create policy "users can update daily inventory movements"
  on public.inventory_daily_movements for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
  with check (
    updated_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
    )
  );

  drop policy if exists "admin users can delete daily inventory movements" on public.inventory_daily_movements;
  create policy "admin users can delete daily inventory movements"
  on public.inventory_daily_movements for delete
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  );

  drop policy if exists "users can read monthly inventory closings" on public.inventory_monthly_closings;
  create policy "users can read monthly inventory closings"
  on public.inventory_monthly_closings for select
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  );

  drop policy if exists "users can submit monthly inventory closings" on public.inventory_monthly_closings;
  create policy "users can submit monthly inventory closings"
  on public.inventory_monthly_closings for insert
  to authenticated with check (
    submitted_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
    )
  );

  drop policy if exists "users can update monthly inventory closings" on public.inventory_monthly_closings;
  create policy "users can update monthly inventory closings"
  on public.inventory_monthly_closings for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  )
  with check (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or area = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter')
  );

  drop policy if exists "authenticated users can read work schedules" on public.work_schedules;
  create policy "authenticated users can read work schedules"
  on public.work_schedules for select
  to authenticated using (true);

  drop policy if exists "admin users can upload work schedules" on public.work_schedules;
  create policy "admin users can upload work schedules"
  on public.work_schedules for insert
  to authenticated with check (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    and uploaded_by = auth.uid()
  );

  drop policy if exists "admin users can update work schedules" on public.work_schedules;
  create policy "admin users can update work schedules"
  on public.work_schedules for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  )
  with check (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    and uploaded_by = auth.uid()
  );

  drop policy if exists "shift swap participants can read requests" on public.schedule_shift_swap_requests;
  create policy "shift swap participants can read requests"
  on public.schedule_shift_swap_requests for select
  to authenticated using (
    requester_id = auth.uid()
    or recipient_id = auth.uid()
    or status = 'accepted'
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  );

  drop policy if exists "leave requesters and admins can read leave requests" on public.schedule_leave_requests;
  create policy "leave requesters and admins can read leave requests"
  on public.schedule_leave_requests for select
  to authenticated using (
    requester_id = auth.uid()
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  );

  drop policy if exists "authenticated users can read inventory catalog" on public.inventory_catalog_items;
  create policy "authenticated users can read inventory catalog"
  on public.inventory_catalog_items for select
  to authenticated using (true);

  drop policy if exists "barista users can read shared recipes" on public.barista_recipes_shared;
  create policy "barista users can read shared recipes"
  on public.barista_recipes_shared for select
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or (
      coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'tester'
      and recipe_area = 'barista'
    )
    or (
      coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'barista'
      and recipe_area = 'barista'
    )
    or (
      coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'kitchen'
      and recipe_area = 'kitchen'
    )
  );

  drop function if exists public.get_kasir_recipe_choices(text, text[]);

  create function public.get_kasir_recipe_choices(
    p_recipe_area text,
    p_recipe_names text[]
  )
  returns table (
    recipe_id text,
    recipe_name text,
    recipe_area text,
    choices jsonb,
    modifiers jsonb
  )
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') then
      raise exception 'Hanya Kasir atau admin yang dapat memuat pilihan menu.';
    end if;
    if p_recipe_area is null or p_recipe_area not in ('barista', 'kitchen') then
      raise exception 'Area resep untuk pilihan Kasir tidak valid.';
    end if;
    if p_recipe_names is null or cardinality(p_recipe_names) > 500 then
      raise exception 'Daftar menu untuk memuat pilihan bahan tidak valid.';
    end if;

    return query
    select
      recipe.id,
      recipe.name,
      recipe.recipe_area,
      coalesce(
        jsonb_agg(ingredient.value order by ingredient.position)
          filter (
            where jsonb_typeof(ingredient.value) = 'object'
              and ingredient.value ->> 'type' = 'choice'
          ),
        '[]'::jsonb
      ),
      recipe.kasir_modifiers
    from public.barista_recipes_shared as recipe
    left join lateral jsonb_array_elements(recipe.ingredients)
      with ordinality as ingredient(value, position) on true
    where recipe.is_active
      and not recipe.is_prep_recipe
      and recipe.recipe_area = p_recipe_area
      and exists (
        select 1
        from unnest(p_recipe_names) as menu_name(value)
        where lower(regexp_replace(trim(menu_name.value), '[[:space:]]+', ' ', 'g'))
          = lower(regexp_replace(trim(recipe.name), '[[:space:]]+', ' ', 'g'))
      )
    group by recipe.id, recipe.name, recipe.recipe_area, recipe.kasir_modifiers;
  end;
  $$;
  alter function public.get_kasir_recipe_choices(text, text[]) owner to postgres;
  revoke all on function public.get_kasir_recipe_choices(text, text[]) from public, anon;
  grant execute on function public.get_kasir_recipe_choices(text, text[]) to authenticated;

  drop policy if exists "barista users can insert shared recipes" on public.barista_recipes_shared;
  drop policy if exists "admin users can insert shared recipes" on public.barista_recipes_shared;
  drop policy if exists "recipe roles can insert shared recipes" on public.barista_recipes_shared;
  create policy "recipe roles can insert shared recipes"
  on public.barista_recipes_shared for insert
  to authenticated with check (
    updated_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or (
        lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'barista'
        and recipe_area = 'barista'
        and is_prep_recipe
      )
      or (
        lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'kitchen'
        and recipe_area = 'kitchen'
        and is_prep_recipe
      )
    )
  );

  drop policy if exists "barista users can update shared recipes" on public.barista_recipes_shared;
  drop policy if exists "admin users can update shared recipes" on public.barista_recipes_shared;
  drop policy if exists "recipe roles can update shared recipes" on public.barista_recipes_shared;
  create policy "recipe roles can update shared recipes"
  on public.barista_recipes_shared for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'barista'
      and recipe_area = 'barista'
    )
    or (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'kitchen'
      and recipe_area = 'kitchen'
    )
  )
  with check (
    updated_by = auth.uid()
    and (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or (
        lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'barista'
        and recipe_area = 'barista'
      )
      or (
        lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'kitchen'
        and recipe_area = 'kitchen'
      )
    )
  );

  create or replace function public.guard_shared_recipe_area_updates()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
  begin
    if auth.uid() is null or actor_role in ('admin', 'superadmin') then
      return new;
    end if;

    if not (
      (actor_role = 'barista' and old.recipe_area = 'barista')
      or (actor_role = 'kitchen' and old.recipe_area = 'kitchen')
    ) then
      raise exception 'Role hanya dapat mengubah resep di area sendiri.';
    end if;

    if new.recipe_area is distinct from old.recipe_area
      or new.is_prep_recipe is distinct from old.is_prep_recipe
      or new.is_active is distinct from old.is_active
      or new.name is distinct from old.name
      or new.category is distinct from old.category
      or new.menu_group is distinct from old.menu_group then
      raise exception 'Barista/Kitchen hanya dapat mengubah bahan dan takaran resep area sendiri.';
    end if;

    return new;
  end;
  $$;
  alter function public.guard_shared_recipe_area_updates() owner to postgres;
  revoke all on function public.guard_shared_recipe_area_updates() from public, anon, authenticated;

  drop trigger if exists trg_guard_shared_recipe_area_updates on public.barista_recipes_shared;
  create trigger trg_guard_shared_recipe_area_updates
  before update on public.barista_recipes_shared
  for each row execute function public.guard_shared_recipe_area_updates();

  drop policy if exists "admin users can insert inventory catalog" on public.inventory_catalog_items;
  drop policy if exists "catalog roles can insert inventory catalog" on public.inventory_catalog_items;
  create policy "catalog roles can insert inventory catalog"
  on public.inventory_catalog_items for insert
  to authenticated with check (
    (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
      or (
        lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('waiter', 'kitchen', 'barista')
        and area = lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''))
      )
    )
    and updated_by = auth.uid()
  );

  drop policy if exists "admin users can update inventory catalog" on public.inventory_catalog_items;
  create policy "admin users can update inventory catalog"
  on public.inventory_catalog_items for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  )
  with check (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    and updated_by = auth.uid()
  );

  drop policy if exists "admin users can delete inventory catalog" on public.inventory_catalog_items;
  drop policy if exists "catalog roles can delete inventory catalog" on public.inventory_catalog_items;
  create policy "catalog roles can delete inventory catalog"
  on public.inventory_catalog_items for delete
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    or (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('waiter', 'kitchen', 'barista')
      and area = lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''))
    )
  );

  drop policy if exists "admin users can read inventory catalog source state" on public.inventory_catalog_source_state;
  create policy "admin users can read inventory catalog source state"
  on public.inventory_catalog_source_state for select
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  );

  drop policy if exists "admin users can insert inventory catalog source state" on public.inventory_catalog_source_state;
  create policy "admin users can insert inventory catalog source state"
  on public.inventory_catalog_source_state for insert
  to authenticated with check (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    and updated_by = auth.uid()
  );

  drop policy if exists "admin users can update inventory catalog source state" on public.inventory_catalog_source_state;
  create policy "admin users can update inventory catalog source state"
  on public.inventory_catalog_source_state for update
  to authenticated using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  )
  with check (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    and updated_by = auth.uid()
  );

  create or replace function public.delete_inventory_day(
    p_operational_date date,
    p_area text
  )
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    deleted_sessions integer;
    deleted_movements integer;
  begin
    if lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) not in ('admin', 'superadmin') then
      raise exception 'Hanya admin yang dapat menghapus history inventory.';
    end if;
    if p_area not in ('waiter', 'kitchen', 'barista') then
      raise exception 'Area inventory tidak valid.';
    end if;

    if exists (
      select 1
      from public.orders as order_row
      where (order_row.created_at at time zone 'Asia/Jakarta')::date = p_operational_date
        and (
          exists (
            select 1
            from public.order_items as order_item
            join public.kasir_order_recipe_consumptions as consumption
              on consumption.order_item_id = order_item.id
            left join lateral (
              select coalesce(sum(refund_row.quantity), 0)::numeric as refunded_quantity
              from public.order_item_refunds as refund_row
              where refund_row.order_item_id = order_item.id
            ) as refunds on true
            where order_item.order_id = order_row.id
              and consumption.area = p_area
              and order_item.quantity > refunds.refunded_quantity
          )
          or (
            order_row.checkout_id is null
            and exists (
              select 1
              from public.order_items as order_item
              join public.barista_recipes_shared as recipe
                on recipe.is_active
                and not recipe.is_prep_recipe
                and recipe.recipe_area = p_area
                and public.normalize_kasir_recipe_name(recipe.name)
                  = public.normalize_kasir_recipe_name(order_item.product_name)
              where order_item.order_id = order_row.id
                and not exists (
                  select 1
                  from public.kasir_order_recipe_consumptions as consumption
                  where consumption.order_item_id = order_item.id
                )
            )
          )
        )
    ) then
      raise exception 'History inventory tidak dapat dihapus: masih ada transaksi Kasir yang bergantung pada pergerakan tanggal/area ini. Refund semua sisa item atau hapus transaksi terkait terlebih dahulu.';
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
  alter function public.delete_inventory_day(date, text) owner to postgres;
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
    if actor_role not in ('admin', 'superadmin') and actor_role <> p_area then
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
          and tablename = 'attendance_location_settings'
      ) then
        alter publication supabase_realtime add table public.attendance_location_settings;
      end if;

      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'schedule_shift_swap_requests'
      ) then
        alter publication supabase_realtime add table public.schedule_shift_swap_requests;
      end if;

      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'schedule_leave_requests'
      ) then
        alter publication supabase_realtime add table public.schedule_leave_requests;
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
    menu_group text not null default 'Minuman'
      check (length(trim(menu_group)) between 1 and 40),
    created_at timestamptz not null default now()
  );
  alter table public.categories
    add column if not exists menu_group text not null default 'Minuman';
  alter table public.categories
    drop constraint if exists categories_menu_group_check;
  alter table public.categories
    add constraint categories_menu_group_check
    check (length(trim(menu_group)) between 1 and 40);

  create table if not exists public.kasir_menu_groups (
    name text primary key check (length(trim(name)) between 1 and 40),
    created_at timestamptz not null default now()
  );

  do $$
  begin
    if exists (
      select 1 from pg_publication where pubname = 'supabase_realtime'
    ) and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'categories'
    ) then
      alter publication supabase_realtime add table public.categories;
    end if;
  end;
  $$;

  create table if not exists public.products (
    id bigint generated by default as identity primary key,
    name text not null check (length(trim(name)) > 0),
    description text,
    price numeric(12, 2) not null check (price >= 0),
    category_id bigint references public.categories(id) on delete set null,
    stock_ready integer not null default 0 check (stock_ready >= 0),
    stock_sold integer not null default 0 check (stock_sold >= 0),
    menu_stock_limit integer not null default 0 check (menu_stock_limit >= 0),
    menu_stock_remaining integer not null default 0 check (menu_stock_remaining >= 0),
    variant_stock_limit integer not null default 0 check (variant_stock_limit >= 0),
    variant_stock_remaining integer not null default 0 check (variant_stock_remaining >= 0),
    variant_group_name text,
    variant_group_is_sold_out boolean not null default false,
    is_sold_out boolean not null default false,
    recipe_area text not null default 'barista'
      check (recipe_area in ('barista', 'kitchen')),
    menu_group text not null default 'Minuman'
      check (length(trim(menu_group)) between 1 and 40),
    shared_recipe_id text,
    is_active boolean not null default true,
    is_bundle boolean not null default false,
    bundle_components jsonb not null default '[]'::jsonb
      check (jsonb_typeof(bundle_components) = 'array'),
    image_url text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  alter table public.products
    add column if not exists is_active boolean not null default true;
  alter table public.products
    add column if not exists recipe_area text not null default 'barista';
  alter table public.products
    add column if not exists menu_group text not null default 'Minuman'
      check (length(trim(menu_group)) between 1 and 40);
  alter table public.products
    add column if not exists shared_recipe_id text;
  alter table public.products
    drop constraint if exists products_menu_group_check;
  alter table public.products
    add constraint products_menu_group_check
    check (length(trim(menu_group)) between 1 and 40);
  alter table public.products
    add column if not exists is_bundle boolean not null default false;
  alter table public.products
    add column if not exists bundle_components jsonb not null default '[]'::jsonb
      check (jsonb_typeof(bundle_components) = 'array');
  alter table public.products
    add column if not exists menu_stock_limit integer not null default 0
      check (menu_stock_limit >= 0);
  alter table public.products
    add column if not exists menu_stock_remaining integer not null default 0
      check (menu_stock_remaining >= 0);
  alter table public.products
    add column if not exists variant_stock_limit integer not null default 0
      check (variant_stock_limit >= 0);
  alter table public.products
    add column if not exists variant_stock_remaining integer not null default 0
      check (variant_stock_remaining >= 0);
  alter table public.products
    add column if not exists variant_group_name text;
  alter table public.products
    add column if not exists variant_group_is_sold_out boolean not null default false;
  alter table public.products
    add column if not exists is_sold_out boolean not null default false;
  do $$
  declare
    enforcement_trigger_state text;
  begin
    select trigger_row.tgenabled::text
    into enforcement_trigger_state
    from pg_trigger as trigger_row
    where trigger_row.tgrelid = 'public.products'::regclass
      and trigger_row.tgname = 'trg_enforce_current_outlet'
      and not trigger_row.tgisinternal;

    if enforcement_trigger_state is not null and enforcement_trigger_state <> 'D' then
      alter table public.products disable trigger trg_enforce_current_outlet;
    end if;

    update public.products as product
    set menu_group = category.menu_group
    from public.categories as category
    where category.id = product.category_id;

    if enforcement_trigger_state = 'O' then
      alter table public.products enable trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'R' then
      alter table public.products enable replica trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'A' then
      alter table public.products enable always trigger trg_enforce_current_outlet;
    end if;
  end;
  $$;

  do $$
  begin
    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.products'::regclass
        and conname = 'products_recipe_area_check'
    ) then
      alter table public.products
        add constraint products_recipe_area_check
        check (recipe_area in ('barista', 'kitchen'));
    end if;
  end;
  $$;

  create unique index if not exists products_shared_recipe_id_uidx
    on public.products (recipe_area, shared_recipe_id)
    where shared_recipe_id is not null;

  do $$
  begin
    if exists (
      select 1 from pg_publication where pubname = 'supabase_realtime'
    ) and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'products'
    ) then
      alter publication supabase_realtime add table public.products;
    end if;
  end;
  $$;

  create table if not exists public.payment_methods (
    id bigint generated by default as identity primary key,
    title text not null check (char_length(trim(title)) between 1 and 80),
    is_active boolean not null default true,
    sort_order integer not null default 0,
    created_at timestamptz not null default now()
  );
  create unique index if not exists payment_methods_title_ci_uidx
    on public.payment_methods(lower(trim(title)));
  alter table public.payment_methods
    add column if not exists payment_type text,
    add column if not exists include_in_cash_closing boolean,
    add column if not exists cash_quick_amounts jsonb,
    add column if not exists qr_image_path text,
    add column if not exists icon_key text;
  do $$
  declare
    enforcement_trigger_state text;
  begin
    select trigger_row.tgenabled::text
    into enforcement_trigger_state
    from pg_trigger as trigger_row
    where trigger_row.tgrelid = 'public.payment_methods'::regclass
      and trigger_row.tgname = 'trg_enforce_current_outlet'
      and not trigger_row.tgisinternal;

    if enforcement_trigger_state is not null and enforcement_trigger_state <> 'D' then
      alter table public.payment_methods disable trigger trg_enforce_current_outlet;
    end if;

    update public.payment_methods
    set icon_key = case
      when payment_type = 'cash' or lower(trim(title)) like '%tunai%' or lower(trim(title)) like '%cash%'
        then 'cash'
      when payment_type = 'qr_static' or lower(trim(title)) ~ '(^|[^a-z])(qris|qr)([^a-z]|$)'
        then 'qris'
      when lower(trim(title)) like '%transfer%' or lower(trim(title)) like '%bank%'
        then 'transfer'
      when lower(trim(title)) like '%wallet%' or lower(trim(title)) like '%ovo%'
        or lower(trim(title)) like '%gopay%' or lower(trim(title)) like '%dana%'
        or lower(trim(title)) like '%shopeepay%' or lower(trim(title)) like '%linkaja%'
        then 'ewallet'
      when lower(trim(title)) like '%edc%' or lower(trim(title)) like '%kartu%'
        or lower(trim(title)) like '%card%'
        then 'edc'
      else 'other'
    end
    where icon_key is null;

    update public.payment_methods
    set include_in_cash_closing =
      coalesce(payment_type = 'cash', false) or lower(trim(title)) in ('tunai', 'cash')
    where include_in_cash_closing is null;

    update public.payment_methods
    set cash_quick_amounts = '[50000, 100000, 200000, 500000]'::jsonb
    where cash_quick_amounts is null;

    if enforcement_trigger_state = 'O' then
      alter table public.payment_methods enable trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'R' then
      alter table public.payment_methods enable replica trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'A' then
      alter table public.payment_methods enable always trigger trg_enforce_current_outlet;
    end if;
  end;
  $$;
  alter table public.payment_methods
    alter column include_in_cash_closing set default false,
    alter column include_in_cash_closing set not null;
  alter table public.payment_methods
    alter column cash_quick_amounts set default '[50000, 100000, 200000, 500000]'::jsonb,
    alter column cash_quick_amounts set not null;
  alter table public.payment_methods
    alter column icon_key set default 'other',
    alter column icon_key set not null;
  do $$
  begin
    if not exists (
      select 1
      from pg_constraint
      where conname = 'payment_methods_payment_type_check'
        and conrelid = 'public.payment_methods'::regclass
    ) then
      alter table public.payment_methods
        add constraint payment_methods_payment_type_check
        check (payment_type is null or payment_type in ('cash', 'manual', 'qr_static'));
    end if;
    if not exists (
      select 1
      from pg_constraint
      where conname = 'payment_methods_icon_key_check'
        and conrelid = 'public.payment_methods'::regclass
    ) then
      alter table public.payment_methods
        add constraint payment_methods_icon_key_check
        check (icon_key in ('cash', 'qris', 'transfer', 'ewallet', 'edc', 'other'));
    end if;
    if not exists (
      select 1
      from pg_constraint
      where conname = 'payment_methods_cash_quick_amounts_array_check'
        and conrelid = 'public.payment_methods'::regclass
    ) then
      alter table public.payment_methods
        add constraint payment_methods_cash_quick_amounts_array_check
        check (jsonb_typeof(cash_quick_amounts) = 'array');
    end if;
  end;
  $$;

  create table if not exists public.kasir_shifts (
    id uuid primary key default gen_random_uuid(),
    cashier_id uuid not null references auth.users(id) on delete cascade,
    employee_name text not null,
    opening_cash numeric(14, 2) not null default 0 check (opening_cash >= 0),
    closing_cash numeric(14, 2) check (closing_cash >= 0),
    started_at timestamptz not null default now(),
    ended_at timestamptz,
    order_sequence integer not null default 0 check (order_sequence >= 0),
    created_at timestamptz not null default now()
  );
  create unique index if not exists kasir_shifts_one_open_per_cashier_uidx
    on public.kasir_shifts(cashier_id)
    where ended_at is null;
  create index if not exists kasir_shifts_started_at_idx
    on public.kasir_shifts(started_at desc);

  create table if not exists public.kasir_reservations (
    id uuid primary key default gen_random_uuid(),
    customer_name text not null check (char_length(trim(customer_name)) between 1 and 100),
    customer_phone text not null default '' check (char_length(customer_phone) <= 40),
    reserved_at timestamptz not null,
    party_size integer not null check (party_size between 1 and 1000),
    room_name text not null check (char_length(trim(room_name)) between 1 and 100),
    minimum_order numeric(14, 2) not null default 0 check (minimum_order >= 0),
    bill_mode text not null default 'close_bill'
      check (bill_mode in ('open_bill', 'close_bill')),
    deposit_received_total numeric(14, 2) not null default 0 check (deposit_received_total >= 0),
    deposit_balance numeric(14, 2) not null default 0 check (deposit_balance >= 0),
    status text not null default 'booked'
      check (status in ('booked', 'in_progress', 'completed', 'cancelled')),
    notes text not null default '' check (char_length(notes) <= 1000),
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  alter table public.kasir_reservations
    add column if not exists bill_mode text not null default 'close_bill'
      check (bill_mode in ('open_bill', 'close_bill'));
  create index if not exists kasir_reservations_reserved_at_idx
    on public.kasir_reservations(reserved_at);
  create index if not exists kasir_reservations_status_reserved_at_idx
    on public.kasir_reservations(status, reserved_at);

  create table if not exists public.reservation_deposits (
    id uuid primary key default gen_random_uuid(),
    reservation_id uuid not null references public.kasir_reservations(id) on delete restrict,
    kasir_shift_id uuid references public.kasir_shifts(id) on delete set null,
    amount numeric(14, 2) not null check (amount > 0),
    payment_method_id bigint references public.payment_methods(id) on delete set null,
    payment_method_title text not null,
    received_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now()
  );
  create index if not exists reservation_deposits_shift_idx
    on public.reservation_deposits(kasir_shift_id, created_at);
  create index if not exists reservation_deposits_reservation_idx
    on public.reservation_deposits(reservation_id, created_at);

  create table if not exists public.kasir_reservation_pending_orders (
    id uuid primary key,
    reservation_id uuid not null references public.kasir_reservations(id) on delete cascade,
    items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
    total numeric(14, 2) not null check (total >= 0),
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now()
  );
  create index if not exists kasir_reservation_pending_orders_reservation_idx
    on public.kasir_reservation_pending_orders(reservation_id, created_at, id);

  create table if not exists public.orders (
    id bigint generated by default as identity primary key,
    checkout_id uuid,
    kasir_shift_id uuid references public.kasir_shifts(id) on delete set null,
    reservation_id uuid references public.kasir_reservations(id) on delete set null,
    reservation_name text not null default '',
    display_order_number integer check (display_order_number > 0),
    customer_name text not null default '',
    order_type text not null check (order_type in ('Dine In', 'Take Away')),
    payment_method_id bigint references public.payment_methods(id) on delete set null,
    payment_method_title text not null default '',
    cash_received numeric(14, 2) not null default 0 check (cash_received >= 0),
    change_due numeric(14, 2) not null default 0 check (change_due >= 0),
    subtotal numeric(14, 2) not null default 0 check (subtotal >= 0),
    discount_amount numeric(14, 2) not null default 0 check (discount_amount >= 0),
    tax numeric(14, 2) not null default 0 check (tax >= 0),
    additional_fee numeric(14, 2) not null default 0 check (additional_fee >= 0),
    total numeric(14, 2) not null default 0 check (total >= 0),
    deposit_applied numeric(14, 2) not null default 0 check (deposit_applied >= 0),
    recipe_mismatch_count integer not null default 0 check (recipe_mismatch_count >= 0),
    preparation_queue_enabled boolean not null default false,
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now()
  );
  alter table public.orders add column if not exists checkout_id uuid;
  alter table public.orders
    add column if not exists kasir_shift_id uuid
      references public.kasir_shifts(id) on delete set null;
  alter table public.orders
    add column if not exists reservation_id uuid
      references public.kasir_reservations(id) on delete set null;
  alter table public.orders
    add column if not exists reservation_name text not null default '';
  do $$
  declare
    enforcement_trigger_state text;
  begin
    select trigger_row.tgenabled::text
    into enforcement_trigger_state
    from pg_trigger as trigger_row
    where trigger_row.tgrelid = 'public.orders'::regclass
      and trigger_row.tgname = 'trg_enforce_current_outlet'
      and not trigger_row.tgisinternal;

    if enforcement_trigger_state is not null and enforcement_trigger_state <> 'D' then
      alter table public.orders disable trigger trg_enforce_current_outlet;
    end if;

    update public.orders as order_row
    set reservation_name = reservation_row.customer_name
    from public.kasir_reservations as reservation_row
    where order_row.reservation_id = reservation_row.id
      and order_row.reservation_name = '';

    if enforcement_trigger_state = 'O' then
      alter table public.orders enable trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'R' then
      alter table public.orders enable replica trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'A' then
      alter table public.orders enable always trigger trg_enforce_current_outlet;
    end if;
  end;
  $$;
  alter table public.orders
    add column if not exists display_order_number integer
      check (display_order_number > 0);
  alter table public.orders add column if not exists customer_name text not null default '';
  alter table public.orders
    add column if not exists payment_method_id bigint
      references public.payment_methods(id) on delete set null;
  alter table public.orders
    add column if not exists payment_method_title text not null default '';
  alter table public.orders
    add column if not exists cash_received numeric(14, 2) not null default 0
      check (cash_received >= 0);
  alter table public.orders
    add column if not exists change_due numeric(14, 2) not null default 0
      check (change_due >= 0);
  alter table public.orders
    add column if not exists additional_fee numeric(14, 2) not null default 0
      check (additional_fee >= 0);
  alter table public.orders
    add column if not exists discount_amount numeric(14, 2) not null default 0
      check (discount_amount >= 0);
  alter table public.orders
    add column if not exists deposit_applied numeric(14, 2) not null default 0
      check (deposit_applied >= 0);
  alter table public.orders
    add column if not exists recipe_mismatch_count integer not null default 0
      check (recipe_mismatch_count >= 0);
  alter table public.orders
    add column if not exists preparation_queue_enabled boolean not null default false;
  create unique index if not exists orders_checkout_id_uidx
    on public.orders(checkout_id);
  create index if not exists orders_reservation_id_idx
    on public.orders(reservation_id, created_at);
  create unique index if not exists orders_kasir_shift_display_number_uidx
    on public.orders(kasir_shift_id, display_order_number)
    where kasir_shift_id is not null and display_order_number is not null;

  create table if not exists public.order_items (
    id bigint generated by default as identity primary key,
    order_id bigint not null references public.orders(id) on delete cascade,
    product_id bigint references public.products(id) on delete set null,
    product_name text not null,
    quantity integer not null check (quantity > 0),
    price numeric(12, 2) not null check (price >= 0),
    subtotal numeric(14, 2) not null check (subtotal >= 0),
    discount_amount numeric(14, 2) not null default 0 check (discount_amount >= 0),
    promo_free_quantity integer not null default 0 check (promo_free_quantity >= 0),
    notes text not null default '',
    recipe_choices jsonb not null default '[]'::jsonb
      check (jsonb_typeof(recipe_choices) = 'array'),
    bundle_components jsonb not null default '[]'::jsonb
      check (jsonb_typeof(bundle_components) = 'array'),
    stock_reserved boolean not null default false,
    variant_stock_reserved boolean not null default false,
    stock_group_name text,
    created_at timestamptz not null default now()
  );
  alter table public.order_items
    add column if not exists notes text not null default '';
  alter table public.order_items
    add column if not exists stock_reserved boolean not null default false;
  alter table public.order_items
    add column if not exists variant_stock_reserved boolean not null default false;
  alter table public.order_items
    add column if not exists stock_group_name text;
  alter table public.order_items
    add column if not exists discount_amount numeric(14, 2) not null default 0
      check (discount_amount >= 0);
  alter table public.order_items
    add column if not exists promo_free_quantity integer not null default 0
      check (promo_free_quantity >= 0);
  alter table public.order_items
    add column if not exists recipe_choices jsonb not null default '[]'::jsonb
      check (jsonb_typeof(recipe_choices) = 'array');
  alter table public.order_items
    add column if not exists bundle_components jsonb not null default '[]'::jsonb
      check (jsonb_typeof(bundle_components) = 'array');

  create table if not exists public.kasir_preparation_orders (
    id uuid primary key default gen_random_uuid(),
    order_id bigint not null references public.orders(id) on delete cascade,
    station text not null check (station in ('barista', 'kitchen')),
    display_order_number integer,
    customer_name text not null default '',
    order_type text not null check (order_type in ('Dine In', 'Take Away')),
    items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
    status text not null default 'pending' check (status in ('pending', 'completed')),
    created_at timestamptz not null default now(),
    completed_at timestamptz,
    completed_by uuid references auth.users(id) on delete set null,
    unique (order_id, station)
  );
  create index if not exists kasir_preparation_orders_station_status_idx
    on public.kasir_preparation_orders(station, status, created_at);

  create table if not exists public.order_item_refunds (
    id bigint generated by default as identity primary key,
    order_item_id bigint not null references public.order_items(id) on delete cascade,
    quantity integer not null check (quantity > 0),
    amount numeric(14, 2) not null check (amount >= 0),
    reservation_deposit_refund numeric(14, 2) not null default 0
      check (reservation_deposit_refund >= 0),
    reason text not null default '',
    refunded_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now()
  );
  alter table public.order_item_refunds
    add column if not exists reason text not null default '';
  alter table public.order_item_refunds
    add column if not exists reservation_deposit_refund numeric(14, 2) not null default 0
      check (reservation_deposit_refund >= 0);
  create index if not exists order_item_refunds_item_id_idx
    on public.order_item_refunds(order_item_id);

  create or replace function public.get_kasir_best_sellers(
    p_period_start timestamptz,
    p_period_end timestamptz
  )
  returns table (
    product_id bigint,
    product_name text,
    quantity_sold bigint
  )
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') then
      raise exception 'Hanya Kasir atau Admin yang dapat melihat peringkat menu.';
    end if;
    if (p_period_start is null) <> (p_period_end is null) then
      raise exception 'Rentang tanggal Best Seller tidak valid.';
    end if;
    if p_period_start is not null and p_period_end <= p_period_start then
      raise exception 'Rentang tanggal Best Seller tidak valid.';
    end if;

    return query
    with filtered_orders as (
      select order_row.id
      from public.orders as order_row
      where (p_period_start is null or order_row.created_at >= p_period_start)
        and (p_period_end is null or order_row.created_at < p_period_end)
    )
    select
      item.product_id,
      item.product_name,
      sum(greatest(item.quantity - coalesce(refunds.quantity, 0), 0))::bigint
    from filtered_orders as order_row
    join public.order_items as item on item.order_id = order_row.id
    left join lateral (
      select sum(refund_row.quantity)::bigint as quantity
      from public.order_item_refunds as refund_row
      where refund_row.order_item_id = item.id
    ) as refunds on true
    group by item.product_id, item.product_name
    having sum(greatest(item.quantity - coalesce(refunds.quantity, 0), 0)) > 0
    order by 3 desc, item.product_name;
  end;
  $$;
  alter function public.get_kasir_best_sellers(timestamptz, timestamptz) owner to postgres;
  revoke all on function public.get_kasir_best_sellers(timestamptz, timestamptz) from public, anon;
  grant execute on function public.get_kasir_best_sellers(timestamptz, timestamptz) to authenticated;

  create table if not exists public.kasir_charges (
    id bigint generated by default as identity primary key,
    charge_type text not null check (charge_type in ('tax', 'additional_fee')),
    title text not null check (char_length(trim(title)) between 1 and 80),
    percentage numeric(7, 4) not null check (percentage >= 0 and percentage <= 100),
    is_active boolean not null default true,
    sort_order integer not null default 0,
    created_at timestamptz not null default now()
  );

  create table if not exists public.kasir_promotions (
    id bigint generated by default as identity primary key,
    code text not null unique
      check (code = upper(trim(code)) and code ~ '^[A-Z0-9%_-]{3,32}$'),
    title text not null check (char_length(trim(title)) between 1 and 80),
    promotion_type text not null check (
      promotion_type in (
        'discount_percentage', 'discount_category', 'buy_x_get_y', 'minimum_spend_gifts'
      )
    ),
    discount_percentage numeric(7, 4),
    qualifying_menu_group text,
    qualifying_category_ids bigint[] not null default '{}'::bigint[],
    buy_quantity integer,
    reward_quantity integer,
    qualifying_product_ids bigint[] not null default '{}'::bigint[],
    reward_product_ids bigint[] not null default '{}'::bigint[],
    spend_tiers jsonb not null default '[]'::jsonb
      check (jsonb_typeof(spend_tiers) = 'array'),
    is_active boolean not null default true,
    show_in_cashier boolean not null default true,
    sort_order integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (array_position(qualifying_product_ids, null) is null),
    check (array_position(reward_product_ids, null) is null),
    check (
      (promotion_type = 'discount_percentage'
        and discount_percentage is not null
        and discount_percentage > 0 and discount_percentage <= 100
        and qualifying_menu_group is null
        and cardinality(qualifying_category_ids) = 0
        and buy_quantity is null and reward_quantity is null
        and cardinality(qualifying_product_ids) = 0
        and cardinality(reward_product_ids) = 0
        and jsonb_array_length(spend_tiers) = 0)
      or
      (promotion_type = 'discount_category'
        and discount_percentage is not null
        and discount_percentage > 0 and discount_percentage <= 100
        and qualifying_menu_group is not null
        and length(trim(qualifying_menu_group)) between 1 and 40
        and buy_quantity is null and reward_quantity is null
        and cardinality(qualifying_product_ids) = 0
        and cardinality(reward_product_ids) = 0
        and jsonb_array_length(spend_tiers) = 0)
      or
      (promotion_type = 'buy_x_get_y'
        and discount_percentage is null
        and qualifying_menu_group is null
        and cardinality(qualifying_category_ids) = 0
        and buy_quantity is not null and buy_quantity > 0
        and reward_quantity is not null and reward_quantity > 0
        and cardinality(qualifying_product_ids) > 0
        and cardinality(reward_product_ids) > 0
        and jsonb_array_length(spend_tiers) = 0)
      or
      (promotion_type = 'minimum_spend_gifts'
        and discount_percentage is null
        and qualifying_menu_group is null
        and cardinality(qualifying_category_ids) = 0
        and buy_quantity is null and reward_quantity is null
        and cardinality(reward_product_ids) > 0
        and jsonb_array_length(spend_tiers) > 0)
    )
  );

  create table if not exists public.order_promotions (
    id bigint generated by default as identity primary key,
    order_id bigint not null references public.orders(id) on delete cascade,
    promotion_id bigint references public.kasir_promotions(id) on delete set null,
    code text not null,
    title text not null,
    promotion_type text not null check (
      promotion_type in (
        'discount_percentage', 'discount_category', 'buy_x_get_y', 'minimum_spend_gifts'
      )
    ),
    discount_amount numeric(14, 2) not null check (discount_amount >= 0),
    details jsonb not null default '{}'::jsonb
      check (jsonb_typeof(details) = 'object'),
    created_at timestamptz not null default now()
  );

  do $$
  declare
    constraint_row record;
  begin
    for constraint_row in
      select constraint_definition.conname
      from pg_constraint as constraint_definition
      where constraint_definition.conrelid = 'public.order_promotions'::regclass
        and constraint_definition.contype = 'u'
        and (
          select array_agg(attribute.attname order by key_column.ordinality)
          from unnest(constraint_definition.conkey) with ordinality
            as key_column(attnum, ordinality)
          join pg_attribute as attribute
            on attribute.attrelid = constraint_definition.conrelid
            and attribute.attnum = key_column.attnum
        ) = array['order_id']::name[]
    loop
      execute format(
        'alter table public.order_promotions drop constraint %I',
        constraint_row.conname
      );
    end loop;
  end;
  $$;

  alter table public.kasir_promotions
    add column if not exists qualifying_menu_group text;
  alter table public.kasir_promotions
    add column if not exists qualifying_category_ids bigint[] not null default '{}'::bigint[];
  alter table public.kasir_promotions
    add column if not exists show_in_cashier boolean not null default true;

  do $$
  declare
    constraint_row record;
  begin
    for constraint_row in
      select constraint_definition.conname
      from pg_constraint as constraint_definition
      where constraint_definition.conrelid = 'public.kasir_promotions'::regclass
        and constraint_definition.contype = 'c'
        and pg_get_constraintdef(constraint_definition.oid) ilike '%promotion_type%'
    loop
      execute format(
        'alter table public.kasir_promotions drop constraint %I',
        constraint_row.conname
      );
    end loop;
  end;
  $$;

  alter table public.kasir_promotions
    add constraint kasir_promotions_promotion_type_check
    check (promotion_type in (
      'discount_percentage', 'discount_category', 'buy_x_get_y', 'minimum_spend_gifts'
    ));
  alter table public.kasir_promotions
    drop constraint if exists kasir_promotions_category_ids_check;
  alter table public.kasir_promotions
    add constraint kasir_promotions_category_ids_check
    check (array_position(qualifying_category_ids, null) is null);
  alter table public.kasir_promotions
    add constraint kasir_promotions_configuration_check
    check (
      (promotion_type = 'discount_percentage'
        and discount_percentage is not null
        and discount_percentage > 0 and discount_percentage <= 100
        and qualifying_menu_group is null
        and cardinality(qualifying_category_ids) = 0
        and buy_quantity is null and reward_quantity is null
        and cardinality(qualifying_product_ids) = 0
        and cardinality(reward_product_ids) = 0
        and jsonb_array_length(spend_tiers) = 0)
      or
      (promotion_type = 'discount_category'
        and discount_percentage is not null
        and discount_percentage > 0 and discount_percentage <= 100
        and qualifying_menu_group is not null
        and length(trim(qualifying_menu_group)) between 1 and 40
        and buy_quantity is null and reward_quantity is null
        and cardinality(qualifying_product_ids) = 0
        and cardinality(reward_product_ids) = 0
        and jsonb_array_length(spend_tiers) = 0)
      or
      (promotion_type = 'buy_x_get_y'
        and discount_percentage is null
        and qualifying_menu_group is null
        and cardinality(qualifying_category_ids) = 0
        and buy_quantity is not null and buy_quantity > 0
        and reward_quantity is not null and reward_quantity > 0
        and cardinality(qualifying_product_ids) > 0
        and cardinality(reward_product_ids) > 0
        and jsonb_array_length(spend_tiers) = 0)
      or
      (promotion_type = 'minimum_spend_gifts'
        and discount_percentage is null
        and qualifying_menu_group is null
        and cardinality(qualifying_category_ids) = 0
        and buy_quantity is null and reward_quantity is null
        and cardinality(reward_product_ids) > 0
        and jsonb_array_length(spend_tiers) > 0)
    );

  do $$
  declare
    constraint_row record;
  begin
    for constraint_row in
      select constraint_definition.conname
      from pg_constraint as constraint_definition
      where constraint_definition.conrelid = 'public.order_promotions'::regclass
        and constraint_definition.contype = 'c'
        and pg_get_constraintdef(constraint_definition.oid) ilike '%promotion_type%'
    loop
      execute format(
        'alter table public.order_promotions drop constraint %I',
        constraint_row.conname
      );
    end loop;
  end;
  $$;

  alter table public.order_promotions
    add constraint order_promotions_promotion_type_check
    check (promotion_type in (
      'discount_percentage', 'discount_category', 'buy_x_get_y', 'minimum_spend_gifts'
    ));

  create table if not exists public.order_charges (
    id bigint generated by default as identity primary key,
    order_id bigint not null references public.orders(id) on delete cascade,
    charge_id bigint references public.kasir_charges(id) on delete set null,
    charge_type text not null check (charge_type in ('tax', 'additional_fee')),
    charge_title text not null,
    percentage numeric(7, 4) not null check (percentage >= 0 and percentage <= 100),
    amount numeric(14, 2) not null check (amount >= 0),
    created_at timestamptz not null default now()
  );

  create table if not exists public.kasir_order_recipe_consumptions (
    id bigint generated by default as identity primary key,
    order_id bigint not null references public.orders(id) on delete cascade,
    order_item_id bigint not null references public.order_items(id) on delete cascade,
    area text not null check (area in ('waiter', 'barista', 'kitchen')),
    inventory_item_id uuid not null,
    inventory_name text not null,
    quantity numeric(14, 6) not null check (quantity > 0),
    unit text not null check (length(trim(unit)) > 0),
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
  create index if not exists payment_methods_active_order_idx
    on public.payment_methods(is_active, sort_order, id);
  create index if not exists order_items_order_id_idx on public.order_items(order_id);
  create index if not exists order_charges_order_id_idx on public.order_charges(order_id);
  create index if not exists kasir_promotions_active_order_idx
    on public.kasir_promotions(is_active, sort_order, id);
  create index if not exists kasir_charges_type_active_order_idx
    on public.kasir_charges(charge_type, is_active, sort_order);
  create index if not exists kasir_order_recipe_consumptions_order_id_idx
    on public.kasir_order_recipe_consumptions(order_id, area, inventory_item_id);
  create index if not exists stock_movements_ingredient_id_idx on public.stock_movements(ingredient_id);

  do $$
  begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'orders'
      ) then
        alter publication supabase_realtime add table public.orders;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'kasir_preparation_orders'
      ) then
        alter publication supabase_realtime add table public.kasir_preparation_orders;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'kasir_shifts'
      ) then
        alter publication supabase_realtime add table public.kasir_shifts;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'kasir_reservations'
      ) then
        alter publication supabase_realtime add table public.kasir_reservations;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'reservation_deposits'
      ) then
        alter publication supabase_realtime add table public.reservation_deposits;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'kasir_reservation_pending_orders'
      ) then
        alter publication supabase_realtime add table public.kasir_reservation_pending_orders;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'order_items'
      ) then
        alter publication supabase_realtime add table public.order_items;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'order_item_refunds'
      ) then
        alter publication supabase_realtime add table public.order_item_refunds;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'kasir_charges'
      ) then
        alter publication supabase_realtime add table public.kasir_charges;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'kasir_promotions'
      ) then
        alter publication supabase_realtime add table public.kasir_promotions;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'payment_methods'
      ) then
        alter publication supabase_realtime add table public.payment_methods;
      end if;
    end if;
  end;
  $$;

  create or replace function public.get_admin_sales_summary(
    p_start_date date,
    p_end_date date
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    result jsonb;
  begin
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat melihat ringkasan penjualan.';
    end if;
    if p_start_date is null or p_end_date is null
      or p_end_date < p_start_date
      or p_end_date - p_start_date > 365 then
      raise exception 'Rentang tanggal ringkasan penjualan tidak valid.';
    end if;

    with filtered_orders as (
      select order_row.id,
            order_row.total,
            order_row.order_type,
            (order_row.created_at at time zone 'Asia/Jakarta')::date as order_date
      from public.orders as order_row
      where order_row.created_at >= (p_start_date::timestamp at time zone 'Asia/Jakarta')
        and order_row.created_at < ((p_end_date + 1)::timestamp at time zone 'Asia/Jakarta')
    ),
    filtered_refunds as (
      select refund_row.created_at,
            order_row.order_type,
            item.product_name,
            refund_row.quantity,
            refund_row.amount,
            least(
              greatest(refund_row.amount, 0),
              greatest(item.subtotal, 0) * refund_row.quantity / item.quantity
            )::numeric as refunded_item_value
      from public.order_item_refunds as refund_row
      join public.order_items as item on item.id = refund_row.order_item_id
      join public.orders as order_row on order_row.id = item.order_id
      where refund_row.created_at >= (p_start_date::timestamp at time zone 'Asia/Jakarta')
        and refund_row.created_at < ((p_end_date + 1)::timestamp at time zone 'Asia/Jakarta')
    ),
    product_activity as (
      select item.product_name,
            item.quantity::bigint as quantity_delta,
            item.subtotal::numeric as sales_delta
      from filtered_orders as order_row
      join public.order_items as item on item.order_id = order_row.id
      union all
      select refund.product_name,
            -refund.quantity::bigint as quantity_delta,
            -refund.refunded_item_value as sales_delta
      from filtered_refunds as refund
    ),
    daily_order_sales as (
      select order_row.order_date as sale_date,
            sum(order_row.total)::numeric as total_sales,
            count(order_row.id)::integer as order_count
      from filtered_orders as order_row
      group by order_row.order_date
    ),
    daily_refund_sales as (
      select (refund.created_at at time zone 'Asia/Jakarta')::date as sale_date,
            sum(refund.amount)::numeric as refund_total
      from filtered_refunds as refund
      group by (refund.created_at at time zone 'Asia/Jakarta')::date
    ),
    daily_sales as (
      select calendar.day::date as sale_date,
            coalesce(order_sales.total_sales, 0) - coalesce(refund_sales.refund_total, 0) as total_sales,
            coalesce(order_sales.order_count, 0)::integer as order_count
      from generate_series(
        p_start_date::timestamp,
        p_end_date::timestamp,
        interval '1 day'
      ) as calendar(day)
      left join daily_order_sales as order_sales
        on order_sales.sale_date = calendar.day::date
      left join daily_refund_sales as refund_sales
        on refund_sales.sale_date = calendar.day::date
    ),
    top_products as (
      select activity.product_name,
            sum(activity.quantity_delta)::bigint as quantity_sold,
            greatest(sum(activity.sales_delta), 0)::numeric as sales_total
      from product_activity as activity
      group by activity.product_name
      having sum(activity.quantity_delta) > 0
      order by sum(activity.quantity_delta) desc, sum(activity.sales_delta) desc, activity.product_name
      limit 5
    )
    select jsonb_build_object(
      'total_sales',
        coalesce((select sum(order_row.total) from filtered_orders as order_row), 0)
          - coalesce((select sum(refund.amount) from filtered_refunds as refund), 0),
      'refund_count',
        (select count(*) from filtered_refunds),
      'order_count',
        (select count(*) from filtered_orders),
      'average_order',
        case
          when (select count(*) from filtered_orders) = 0 then 0
          else (
            coalesce((select sum(order_row.total) from filtered_orders as order_row), 0)
              - coalesce((select sum(refund.amount) from filtered_refunds as refund), 0)
          ) / (select count(*) from filtered_orders)
        end,
      'items_sold',
        coalesce((
          select sum(activity.quantity_delta)
          from product_activity as activity
        ), 0),
      'daily_sales',
        coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'date', daily.sale_date,
              'total_sales', daily.total_sales,
              'order_count', daily.order_count
            ) order by daily.sale_date
          )
          from daily_sales as daily
        ), '[]'::jsonb),
      'top_products',
        coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'name', product.product_name,
              'quantity_sold', product.quantity_sold,
              'sales_total', product.sales_total
            )
            order by product.quantity_sold desc, product.sales_total desc, product.product_name
          )
          from top_products as product
        ), '[]'::jsonb),
      'order_types',
        jsonb_build_object(
          'Dine In', jsonb_build_object(
            'order_count',
              (select count(*) from filtered_orders where order_type = 'Dine In'),
            'total_sales',
              coalesce((
                select sum(total) from filtered_orders where order_type = 'Dine In'
              ), 0) - coalesce((
                select sum(amount) from filtered_refunds where order_type = 'Dine In'
              ), 0)
          ),
          'Take Away', jsonb_build_object(
            'order_count',
              (select count(*) from filtered_orders where order_type = 'Take Away'),
            'total_sales',
              coalesce((
                select sum(total) from filtered_orders where order_type = 'Take Away'
              ), 0) - coalesce((
                select sum(amount) from filtered_refunds where order_type = 'Take Away'
              ), 0)
          )
        )
    )
    into result;

    return result;
  end;
  $$;

  alter function public.get_admin_sales_summary(date, date) owner to postgres;
  revoke all on function public.get_admin_sales_summary(date, date) from public, anon;
  grant execute on function public.get_admin_sales_summary(date, date) to authenticated;

  do $$
  declare
    enforcement_trigger_state text;
    outlet_column_exists boolean;
  begin
    select trigger_row.tgenabled::text
    into enforcement_trigger_state
    from pg_trigger as trigger_row
    where trigger_row.tgrelid = 'public.products'::regclass
      and trigger_row.tgname = 'trg_enforce_current_outlet'
      and not trigger_row.tgisinternal;

    if enforcement_trigger_state is not null and enforcement_trigger_state <> 'D' then
      alter table public.products disable trigger trg_enforce_current_outlet;
    end if;

    select exists (
      select 1
      from pg_attribute
      where attrelid = 'public.products'::regclass
        and attname = 'outlet_id'
        and not attisdropped
    )
    into outlet_column_exists;

    if outlet_column_exists then
      insert into public.products (
        outlet_id, name, description, price, category_id, recipe_area, menu_group, shared_recipe_id
      )
      select
        '8ad01250-848e-4e56-901a-14f0d7b6e001'::uuid,
        recipe.name, null, 0, null, recipe.recipe_area, recipe.menu_group, recipe.id
      from public.barista_recipes_shared as recipe
      where recipe.is_active
        and not recipe.is_prep_recipe
        and not exists (
          select 1
          from public.products as product
          where product.recipe_area = recipe.recipe_area
            and (
              product.shared_recipe_id = recipe.id
              or lower(regexp_replace(trim(product.name), '[[:space:]]+', ' ', 'g'))
                = lower(regexp_replace(trim(recipe.name), '[[:space:]]+', ' ', 'g'))
            )
        );
    else
      insert into public.products (
        name, description, price, category_id, recipe_area, menu_group, shared_recipe_id
      )
      select recipe.name, null, 0, null, recipe.recipe_area, recipe.menu_group, recipe.id
      from public.barista_recipes_shared as recipe
      where recipe.is_active
        and not recipe.is_prep_recipe
        and not exists (
          select 1
          from public.products as product
          where product.recipe_area = recipe.recipe_area
            and (
              product.shared_recipe_id = recipe.id
              or lower(regexp_replace(trim(product.name), '[[:space:]]+', ' ', 'g'))
                = lower(regexp_replace(trim(recipe.name), '[[:space:]]+', ' ', 'g'))
            )
        );
    end if;

    if enforcement_trigger_state = 'O' then
      alter table public.products enable trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'R' then
      alter table public.products enable replica trigger trg_enforce_current_outlet;
    elsif enforcement_trigger_state = 'A' then
      alter table public.products enable always trigger trg_enforce_current_outlet;
    end if;
  end;
  $$;

  do $$
  declare
    table_name text;
    sequence_name regclass;
    maximum_id bigint;
    sequence_value bigint;
  begin
    foreach table_name in array array[
      'categories', 'products', 'orders', 'order_items', 'ingredients', 'stock_movements',
      'payment_methods', 'kasir_promotions', 'order_promotions'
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
  alter table public.kasir_menu_groups enable row level security;
  alter table public.products enable row level security;
  alter table public.orders enable row level security;
  alter table public.kasir_preparation_orders enable row level security;
  alter table public.kasir_reservations enable row level security;
  alter table public.reservation_deposits enable row level security;
  alter table public.kasir_reservation_pending_orders enable row level security;
  alter table public.kasir_shifts enable row level security;
  alter table public.order_items enable row level security;
  alter table public.order_item_refunds enable row level security;
  alter table public.kasir_charges enable row level security;
  alter table public.kasir_promotions enable row level security;
  alter table public.order_promotions enable row level security;
  alter table public.order_charges enable row level security;
  alter table public.payment_methods enable row level security;
  alter table public.kasir_order_recipe_consumptions enable row level security;
  revoke all on public.kasir_order_recipe_consumptions from public, anon, authenticated;
  alter table public.ingredients enable row level security;
  alter table public.product_recipes enable row level security;
  alter table public.stock_movements enable row level security;

  grant select on public.categories, public.kasir_menu_groups, public.products, public.orders, public.order_items,
    public.ingredients, public.product_recipes, public.stock_movements to authenticated;
  grant select on public.kasir_shifts to authenticated;
  revoke all on public.kasir_preparation_orders from public, anon, authenticated;
  grant select on public.kasir_preparation_orders to authenticated;
  grant select on public.kasir_reservations, public.reservation_deposits to authenticated;
  revoke all on public.kasir_reservation_pending_orders from public, anon, authenticated;
  grant select on public.kasir_reservation_pending_orders to authenticated;
  grant delete on public.kasir_shifts to authenticated;
  grant select on public.order_item_refunds to authenticated;
  grant select, insert, update, delete on public.kasir_charges to authenticated;
  grant usage, select on sequence public.kasir_charges_id_seq to authenticated;
  grant select, insert, update, delete on public.kasir_promotions to authenticated;
  grant usage, select on sequence public.kasir_promotions_id_seq to authenticated;
  grant select on public.order_promotions, public.order_charges to authenticated;
  grant select, insert, update, delete on public.payment_methods to authenticated;
  grant usage, select on sequence public.payment_methods_id_seq to authenticated;

  drop policy if exists "Kasir can read own cashier shifts" on public.kasir_shifts;
  create policy "Kasir can read own cashier shifts"
  on public.kasir_shifts for select to authenticated
  using (
    cashier_id = auth.uid()
    and coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin')
  );

  drop policy if exists "Admin can read all cashier shifts" on public.kasir_shifts;
  create policy "Admin can read all cashier shifts"
  on public.kasir_shifts for select to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'));

  drop policy if exists "Barista can read barista preparation orders"
    on public.kasir_preparation_orders;
  create policy "Barista can read barista preparation orders"
  on public.kasir_preparation_orders for select to authenticated
  using (
    station = 'barista'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'barista'
  );

  drop policy if exists "Kitchen can read kitchen preparation orders"
    on public.kasir_preparation_orders;
  create policy "Kitchen can read kitchen preparation orders"
  on public.kasir_preparation_orders for select to authenticated
  using (
    station = 'kitchen'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'kitchen'
  );

  drop policy if exists "Admins can read preparation orders"
    on public.kasir_preparation_orders;
  create policy "Admins can read preparation orders"
  on public.kasir_preparation_orders for select to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'));

  drop policy if exists "Admin can delete cashier shift history" on public.kasir_shifts;
  create policy "Admin can delete cashier shift history"
  on public.kasir_shifts for delete to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS categories" on public.categories;
  create policy "Kasir and admin can read POS categories"
  on public.categories for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS menu groups" on public.kasir_menu_groups;
  create policy "Kasir and admin can read POS menu groups"
  on public.kasir_menu_groups for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS products" on public.products;
  create policy "Kasir and admin can read POS products"
  on public.products for select to authenticated
  using (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin')
    or (
      coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'barista'
      and recipe_area = 'barista'
    )
    or (
      coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'kitchen'
      and recipe_area = 'kitchen'
    )
  );

  insert into storage.buckets (
    id, name, public, file_size_limit, allowed_mime_types
  ) values (
    'kasir-menu-images',
    'kasir-menu-images',
    true,
    250000,
    array['image/jpeg', 'image/png', 'image/webp']
  )
  on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists "barista admin manage kasir menu images" on storage.objects;
  drop policy if exists "barista admin insert kasir menu images" on storage.objects;
  drop policy if exists "barista admin delete kasir menu images" on storage.objects;
  create policy "barista admin insert kasir menu images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'kasir-menu-images'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''))
      in ('admin', 'superadmin')
    and name ~ '^(barista|kitchen)/[0-9]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  );
  create policy "barista admin delete kasir menu images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'kasir-menu-images'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''))
      in ('admin', 'superadmin')
    and name ~ '^(barista|kitchen)/[0-9]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  );

  insert into storage.buckets (
    id, name, public, file_size_limit, allowed_mime_types
  ) values (
    'attendance-photos',
    'attendance-photos',
    false,
    250000,
    array['image/jpeg', 'image/png', 'image/webp']
  )
  on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists "attendance users can read own photos and admin all" on storage.objects;
  create policy "attendance users can read own photos and admin all"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'attendance-photos'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'kasir'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    )
  );

  drop policy if exists "attendance users can upload own photos" on storage.objects;
  create policy "attendance users can upload own photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'attendance-photos'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'kasir'
    and (storage.foldername(name))[1] = auth.uid()::text
    and name ~ (
      '^' || auth.uid()::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-clock-(in|out)[.](jpg|png|webp)$'
    )
  );

  drop policy if exists "attendance users can delete unlinked own photos" on storage.objects;
  create policy "attendance users can delete unlinked own photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'attendance-photos'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'kasir'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not exists (
      select 1
      from public.attendance_records
      where clock_in_photo_path = name
        or clock_out_photo_path = name
    )
  );

  drop policy if exists "attendance admins can delete photos" on storage.objects;
  create policy "attendance admins can delete photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'attendance-photos'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
  );

  drop policy if exists "Kasir and admin can read POS orders" on public.orders;
  create policy "Kasir and admin can read POS orders"
  on public.orders for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read reservations" on public.kasir_reservations;
  create policy "Kasir and admin can read reservations"
  on public.kasir_reservations for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read pending reservation orders"
    on public.kasir_reservation_pending_orders;
  create policy "Kasir and admin can read pending reservation orders"
  on public.kasir_reservation_pending_orders for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read reservation deposits" on public.reservation_deposits;
  create policy "Kasir and admin can read reservation deposits"
  on public.reservation_deposits for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS order items" on public.order_items;
  create policy "Kasir and admin can read POS order items"
  on public.order_items for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS order item refunds" on public.order_item_refunds;
  create policy "Kasir and admin can read POS order item refunds"
  on public.order_item_refunds for select to authenticated
  using (
    exists (
      select 1
      from public.order_items as order_item
      join public.orders as order_row on order_row.id = order_item.order_id
      where order_item.id = order_item_refunds.order_item_id
        and coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin')
    )
  );

  drop policy if exists "Kasir and admin can read POS charges" on public.kasir_charges;
  create policy "Kasir and admin can read POS charges"
  on public.kasir_charges for select to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('kasir', 'admin', 'superadmin'));

  drop policy if exists "Admin can manage POS charges" on public.kasir_charges;
  drop policy if exists "Superadmin can manage POS charges" on public.kasir_charges;
  create policy "Admin can manage POS charges"
  on public.kasir_charges for all to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'))
  with check (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS promotions" on public.kasir_promotions;
  create policy "Kasir and admin can read POS promotions"
  on public.kasir_promotions for select to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('kasir', 'admin', 'superadmin'));

  drop policy if exists "Superadmin can manage POS promotions" on public.kasir_promotions;
  drop policy if exists "Admin can manage POS promotions" on public.kasir_promotions;
  create policy "Admin can manage POS promotions"
  on public.kasir_promotions for all to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'))
  with check (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS order promotions" on public.order_promotions;
  create policy "Kasir and admin can read POS order promotions"
  on public.order_promotions for select to authenticated
  using (
    lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('kasir', 'admin', 'superadmin')
    and exists (
      select 1
      from public.orders as order_row
      where order_row.id = order_promotions.order_id
    )
  );

  drop policy if exists "Kasir and admin can read POS order charges" on public.order_charges;
  create policy "Kasir and admin can read POS order charges"
  on public.order_charges for select to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read payment methods" on public.payment_methods;
  create policy "Kasir and admin can read payment methods"
  on public.payment_methods for select to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('kasir', 'admin', 'superadmin'));

  drop policy if exists "Admin can manage payment methods" on public.payment_methods;
  create policy "Admin can manage payment methods"
  on public.payment_methods for all to authenticated
  using (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'))
  with check (lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS ingredients" on public.ingredients;
  create policy "Kasir and admin can read POS ingredients"
  on public.ingredients for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS recipes" on public.product_recipes;
  create policy "Kasir and admin can read POS recipes"
  on public.product_recipes for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop policy if exists "Kasir and admin can read POS stock movements" on public.stock_movements;
  create policy "Kasir and admin can read POS stock movements"
  on public.stock_movements for select to authenticated
  using (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('Kasir', 'admin', 'superadmin'));

  drop function if exists public.update_kasir_product_stock(bigint, integer);

  create or replace function public.update_kasir_product_price(
    p_product_id bigint,
    p_price numeric
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
  begin
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya admin yang dapat mengubah harga produk Kasir.';
    end if;
    if p_product_id is null or p_product_id <= 0
      or p_price is null or p_price < 0 or p_price > 9999999999.99 then
      raise exception 'ID produk atau harga tidak valid.';
    end if;

    update public.products
    set price = round(p_price, 2),
        updated_at = now()
    where id = p_product_id;

    if not found then
      raise exception 'Produk tidak ditemukan.';
    end if;
  end;
  $$;

  alter function public.update_kasir_product_price(bigint, numeric) owner to postgres;
  revoke all on function public.update_kasir_product_price(bigint, numeric) from public, anon;
  grant execute on function public.update_kasir_product_price(bigint, numeric) to authenticated;

  create or replace function public.manage_barista_menu_availability(
    p_product_id bigint,
    p_action text,
    p_stock integer default null
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    actor_outlet_id uuid := public.current_outlet_id();
    target_area text;
    target_group text;
  begin
    if actor_role not in ('barista', 'kitchen', 'admin', 'superadmin', 'kasir') then
      raise exception 'Role ini tidak memiliki akses untuk mengatur ketersediaan menu.';
    end if;
    if p_product_id is null or p_product_id <= 0 then
      raise exception 'ID produk tidak valid.';
    end if;
    if actor_outlet_id is null then
      raise exception 'Pilih outlet sebelum mengatur ketersediaan menu.';
    end if;
    if actor_role in ('admin', 'superadmin', 'kasir') then
      select recipe_area, nullif(trim(variant_group_name), '')
      into target_area, target_group
      from public.products
      where id = p_product_id
        and outlet_id = actor_outlet_id
        and (
          actor_role <> 'kasir'
          or recipe_area in ('barista', 'kitchen')
        );
    else
      target_area := actor_role;
      select nullif(trim(variant_group_name), '')
      into target_group
      from public.products
      where id = p_product_id
        and outlet_id = actor_outlet_id
        and recipe_area = target_area;
    end if;
    if not found then
      raise exception 'Menu tidak ditemukan atau berada di luar area yang dapat dikelola.';
    end if;

    perform product.id
    from public.products as product
    where product.outlet_id = actor_outlet_id
      and product.recipe_area = target_area
      and (
        (target_group is null and product.id = p_product_id)
        or (
          target_group is not null
          and lower(trim(product.variant_group_name)) = lower(target_group)
        )
      )
    order by product.id
    for update;

    if p_action = 'set_stock' then
      if p_stock is null or p_stock < 0 then
        raise exception 'Stok harus berupa bilangan bulat nol atau lebih.';
      end if;
      update public.products
      set menu_stock_limit = p_stock,
          menu_stock_remaining = p_stock,
          is_sold_out = false,
          variant_group_is_sold_out = false,
          updated_at = now()
      where recipe_area = target_area
        and outlet_id = actor_outlet_id
        and (
          (target_group is null and id = p_product_id)
          or (
            target_group is not null
            and lower(trim(variant_group_name)) = lower(target_group)
          )
        );
    elsif p_action = 'set_variant_stock' then
      if target_group is null then
        raise exception 'Batas stok varian hanya tersedia untuk menu dalam grup.';
      end if;
      if p_stock is null or p_stock < 0 then
        raise exception 'Stok varian harus berupa bilangan bulat nol atau lebih.';
      end if;
      update public.products
      set variant_stock_limit = p_stock,
          variant_stock_remaining = p_stock,
          is_sold_out = false,
          variant_group_is_sold_out = false,
          updated_at = now()
      where recipe_area = target_area
        and outlet_id = actor_outlet_id
        and id = p_product_id;
    elsif p_action = 'sold_out' then
      update public.products
      set is_sold_out = true,
          updated_at = now()
      where recipe_area = target_area
        and outlet_id = actor_outlet_id
        and id = p_product_id;
    elsif p_action = 'cancel_sold_out' then
      update public.products
      set is_sold_out = false,
          updated_at = now()
      where recipe_area = target_area
        and outlet_id = actor_outlet_id
        and id = p_product_id;
    elsif p_action in ('group_sold_out', 'group_cancel_sold_out') then
      if target_group is null then
        raise exception 'Sold Out grup hanya tersedia untuk menu dalam grup varian.';
      end if;
      update public.products
      set variant_group_is_sold_out = p_action = 'group_sold_out',
          updated_at = now()
      where recipe_area = target_area
        and outlet_id = actor_outlet_id
        and lower(trim(variant_group_name)) = lower(target_group);
    else
      raise exception 'Aksi ketersediaan menu tidak valid.';
    end if;

  end;
  $$;

  alter function public.manage_barista_menu_availability(bigint, text, integer) owner to postgres;
  revoke all on function public.manage_barista_menu_availability(bigint, text, integer)
    from public, anon;
  grant execute on function public.manage_barista_menu_availability(bigint, text, integer)
    to authenticated;

  create or replace function public.update_barista_menu_image(
    p_product_id bigint,
    p_image_path text
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    actor_outlet_id uuid := public.current_outlet_id();
    image_area text;
    image_filename text;
  begin
    if lower(actor_role) not in ('admin', 'superadmin') then
      raise exception 'Hanya admin yang dapat mengubah gambar menu.';
    end if;
    if p_product_id is null or p_product_id <= 0 then
      raise exception 'ID produk gambar tidak valid.';
    end if;
    if p_image_path is not null and not exists (
      select 1
      from public.outlets
      where id = actor_outlet_id
        and coalesce(settings -> 'recipeImageUploadsEnabled', 'true'::jsonb) = 'true'::jsonb
    ) then
      raise exception 'Unggah gambar resep saat ini tidak tersedia untuk outlet ini.';
    end if;

    if p_image_path is not null then
      image_area := split_part(p_image_path, '/', 1);
      image_filename := split_part(p_image_path, '/', 3);
      if length(p_image_path) > 160
        or array_length(string_to_array(p_image_path, '/'), 1) <> 3
        or image_area not in ('barista', 'kitchen')
        or split_part(p_image_path, '/', 2) <> p_product_id::text
        or image_filename !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$' then
        raise exception 'Path gambar menu tidak valid.';
      end if;
    else
      select recipe_area into image_area
      from public.products
      where id = p_product_id
        and outlet_id = actor_outlet_id;
      if not found then
        raise exception 'Menu produk tidak ditemukan.';
      end if;
    end if;

    update public.products
    set image_url = p_image_path,
        updated_at = now()
    where id = p_product_id
      and outlet_id = actor_outlet_id
      and recipe_area = image_area;

    if not found then
      raise exception 'Menu tidak ditemukan di area gambar yang sesuai.';
    end if;
  end;
  $$;

  alter function public.update_barista_menu_image(bigint, text) owner to postgres;
  revoke all on function public.update_barista_menu_image(bigint, text) from public, anon;
  grant execute on function public.update_barista_menu_image(bigint, text) to authenticated;

  create or replace function public.normalize_kasir_recipe_name(p_value text)
  returns text
  language sql
  immutable
  parallel safe
  as $$
    select lower(regexp_replace(trim(coalesce(p_value, '')), '[[:space:]]+', ' ', 'g'));
  $$;

  create or replace function public.normalize_kasir_menu_group(
    p_value text,
    p_category text
  )
  returns text
  language sql
  immutable
  parallel safe
  as $$
    select nullif(trim(coalesce(p_value, '')), '');
  $$;

  drop function if exists public.sync_kasir_products_from_barista_recipes();

  create or replace function public.sync_kasir_products_from_barista_recipes(
    p_menus jsonb,
    p_recipe_area text
  )
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    inserted_products integer;
  begin
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya admin yang dapat menyinkronkan menu dari resep.';
    end if;
    if coalesce(p_recipe_area, '') not in ('barista', 'kitchen') then
      raise exception 'Area resep untuk sinkronisasi menu tidak valid.';
    end if;
    if jsonb_typeof(p_menus) is distinct from 'array' then
      raise exception 'Format daftar menu resep tidak valid.';
    end if;
    if jsonb_array_length(p_menus) > 500 then
      raise exception 'Jumlah menu resep tidak valid.';
    end if;
    if exists (
      select 1
      from jsonb_array_elements(p_menus) as menu(value)
      where jsonb_typeof(menu.value) is distinct from 'object'
        or length(trim(coalesce(menu.value ->> 'name', ''))) not between 1 and 80
        or length(trim(coalesce(menu.value ->> 'category', ''))) > 40
        or (
          coalesce(menu.value ->> 'recipe_id', '') <> ''
          and length(trim(menu.value ->> 'recipe_id')) not between 1 and 200
        )
        or (
          coalesce(menu.value ->> 'legacy_name', '') <> ''
          and length(trim(menu.value ->> 'legacy_name')) not between 1 and 80
        )
        or coalesce(menu.value ->> 'recipe_area', p_recipe_area) <> p_recipe_area
        or length(trim(coalesce(menu.value ->> 'variant_group_name', ''))) > 80
        or public.normalize_kasir_menu_group(
          menu.value ->> 'menu_group',
          menu.value ->> 'category'
        ) is null
        or not exists (
          select 1
          from public.kasir_menu_groups as menu_group
          where lower(trim(menu_group.name)) = lower(trim(
            public.normalize_kasir_menu_group(
              menu.value ->> 'menu_group',
              menu.value ->> 'category'
            )
          ))
        )
    ) then
      raise exception 'Area, kelompok, judul, atau subkategori menu resep tidak valid.';
    end if;
    if exists (
      select lower(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'))
      from jsonb_array_elements(p_menus) as menu(value)
      where nullif(trim(menu.value ->> 'variant_group_name'), '') is not null
      group by lower(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'))
      having count(distinct public.normalize_kasir_menu_group(
        menu.value ->> 'menu_group',
        menu.value ->> 'category'
      )) > 1
    ) then
      raise exception 'Varian dalam satu grup harus berada pada kelompok menu yang sama.';
    end if;
    if exists (
      select public.normalize_kasir_recipe_name(menu.value ->> 'name')
      from jsonb_array_elements(p_menus) as menu(value)
      group by public.normalize_kasir_recipe_name(menu.value ->> 'name'),
        menu.value ->> 'recipe_area'
      having count(*) > 1
    ) then
      raise exception 'Judul menu resep duplikat.';
    end if;
    if exists (
      select trim(menu.value ->> 'recipe_id')
      from jsonb_array_elements(p_menus) as menu(value)
      where nullif(trim(menu.value ->> 'recipe_id'), '') is not null
      group by trim(menu.value ->> 'recipe_id')
      having count(*) > 1
    ) then
      raise exception 'ID resep untuk menu Kasir duplikat.';
    end if;
    if exists (
      select 1
      from jsonb_array_elements(p_menus) as menu(value)
      join public.categories as category
        on category.name = trim(menu.value ->> 'category')
        and trim(coalesce(menu.value ->> 'category', '')) <> ''
      where category.menu_group <> public.normalize_kasir_menu_group(
        menu.value ->> 'menu_group',
        menu.value ->> 'category'
      )
    ) then
      raise exception 'Subkategori yang dipilih sudah terdaftar pada kelompok menu lain.';
    end if;

    perform pg_advisory_xact_lock(hashtext('kopinisihub.kasir_recipe_product_sync'), 0);

    insert into public.categories (name, menu_group)
    select distinct trim(menu.value ->> 'category'),
      public.normalize_kasir_menu_group(
        menu.value ->> 'menu_group',
        menu.value ->> 'category'
      )
    from jsonb_array_elements(p_menus) as menu(value)
    where trim(coalesce(menu.value ->> 'category', '')) <> ''
    on conflict do nothing;

    with menu_rows as (
      select
        trim(menu.value ->> 'recipe_id') as recipe_id,
        trim(menu.value ->> 'name') as name,
        nullif(trim(menu.value ->> 'legacy_name'), '') as legacy_name
      from jsonb_array_elements(p_menus) as menu(value)
      where nullif(trim(menu.value ->> 'recipe_id'), '') is not null
    ),
    candidates as (
      select
        menu.recipe_id,
        product.id as product_id,
        row_number() over (
          partition by menu.recipe_id
          order by
            case
              when menu.legacy_name is not null
                and public.normalize_kasir_recipe_name(product.name)
                  = public.normalize_kasir_recipe_name(menu.legacy_name)
                and public.normalize_kasir_recipe_name(menu.legacy_name)
                  <> public.normalize_kasir_recipe_name(menu.name)
              then 0
              else 1
            end,
            case when product.price > 0 then 0 else 1 end,
            product.id
        ) as candidate_rank
      from menu_rows as menu
      join public.products as product
        on product.recipe_area = p_recipe_area
        and product.shared_recipe_id is null
        and (
          public.normalize_kasir_recipe_name(product.name)
            = public.normalize_kasir_recipe_name(menu.name)
          or (
            menu.legacy_name is not null
            and public.normalize_kasir_recipe_name(product.name)
              = public.normalize_kasir_recipe_name(menu.legacy_name)
          )
        )
      where not exists (
        select 1
        from public.products as assigned
        where assigned.recipe_area = p_recipe_area
          and assigned.shared_recipe_id = menu.recipe_id
      )
    )
    update public.products as product
    set shared_recipe_id = candidate.recipe_id,
        updated_at = now()
    from candidates as candidate
    where candidate.candidate_rank = 1
      and product.id = candidate.product_id;

    update public.products as product
    set name = trim(menu.value ->> 'name'),
        variant_group_name = nullif(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'), ''),
        variant_group_is_sold_out = case
          when nullif(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'), '') is null
            then false
          else product.variant_group_is_sold_out
        end,
        category_id = category.id,
        menu_group = public.normalize_kasir_menu_group(
          menu.value ->> 'menu_group',
          menu.value ->> 'category'
        ),
        is_active = true,
        updated_at = now()
    from jsonb_array_elements(p_menus) as menu(value)
    left join public.categories as category
      on trim(coalesce(menu.value ->> 'category', '')) <> ''
      and category.name = trim(menu.value ->> 'category')
    where product.recipe_area = p_recipe_area
      and product.shared_recipe_id = nullif(trim(menu.value ->> 'recipe_id'), '')
      and row(product.name, product.category_id, product.menu_group, product.is_active)
        is distinct from row(
          trim(menu.value ->> 'name'),
          category.id,
          public.normalize_kasir_menu_group(
            menu.value ->> 'menu_group',
            menu.value ->> 'category'
          ),
          true
        );

    insert into public.products (
      name, description, price, category_id, recipe_area, menu_group, shared_recipe_id,
      variant_group_name, is_active
    )
    select trim(menu.value ->> 'name'), null, 0, category.id,
      p_recipe_area,
      public.normalize_kasir_menu_group(
        menu.value ->> 'menu_group',
        menu.value ->> 'category'
      ),
      nullif(trim(menu.value ->> 'recipe_id'), ''),
      nullif(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'), ''),
      true
    from jsonb_array_elements(p_menus) as menu(value)
    left join public.categories as category
      on trim(coalesce(menu.value ->> 'category', '')) <> ''
      and category.name = trim(menu.value ->> 'category')
    where not exists (
      select 1
      from public.products as product
      where product.recipe_area = p_recipe_area
        and (
          (
            nullif(trim(menu.value ->> 'recipe_id'), '') is not null
            and product.shared_recipe_id = trim(menu.value ->> 'recipe_id')
          )
          or (
            nullif(trim(menu.value ->> 'recipe_id'), '') is null
            and public.normalize_kasir_recipe_name(product.name)
              = public.normalize_kasir_recipe_name(menu.value ->> 'name')
          )
        )
    );
    get diagnostics inserted_products = row_count;

    update public.products as product
    set is_active = exists (
      select 1
      from jsonb_array_elements(p_menus) as menu(value)
      where nullif(trim(menu.value ->> 'recipe_id'), '') = product.shared_recipe_id
    ),
    category_id = (
      select category.id
      from jsonb_array_elements(p_menus) as menu(value)
      left join public.categories as category
        on trim(coalesce(menu.value ->> 'category', '')) <> ''
        and category.name = trim(menu.value ->> 'category')
      where nullif(trim(menu.value ->> 'recipe_id'), '') = product.shared_recipe_id
      limit 1
    ),
    menu_group = coalesce((
      select public.normalize_kasir_menu_group(
        menu.value ->> 'menu_group',
        menu.value ->> 'category'
      )
      from jsonb_array_elements(p_menus) as menu(value)
      where nullif(trim(menu.value ->> 'recipe_id'), '') = product.shared_recipe_id
      limit 1
    ), product.menu_group),
    updated_at = now()
    where product.recipe_area = p_recipe_area
      and product.shared_recipe_id is not null
      and (
        product.is_active is distinct from (
          exists (
            select 1
            from jsonb_array_elements(p_menus) as menu(value)
            where nullif(trim(menu.value ->> 'recipe_id'), '') = product.shared_recipe_id
          )
        )
        or product.category_id is distinct from (
          select category.id
          from jsonb_array_elements(p_menus) as menu(value)
          left join public.categories as category
            on trim(coalesce(menu.value ->> 'category', '')) <> ''
            and category.name = trim(menu.value ->> 'category')
          where nullif(trim(menu.value ->> 'recipe_id'), '') = product.shared_recipe_id
          limit 1
        )
        or product.menu_group is distinct from coalesce((
          select public.normalize_kasir_menu_group(
            menu.value ->> 'menu_group',
            menu.value ->> 'category'
          )
          from jsonb_array_elements(p_menus) as menu(value)
          where nullif(trim(menu.value ->> 'recipe_id'), '') = product.shared_recipe_id
          limit 1
        ), product.menu_group)
      );

    update public.products as product
    set is_active = exists (
      select 1
      from jsonb_array_elements(p_menus) as menu(value)
      where public.normalize_kasir_recipe_name(menu.value ->> 'name')
        = public.normalize_kasir_recipe_name(product.name)
        and (
          nullif(trim(menu.value ->> 'recipe_id'), '') is null
          or not exists (
            select 1
            from public.products as assigned
            where assigned.recipe_area = p_recipe_area
              and assigned.shared_recipe_id = trim(menu.value ->> 'recipe_id')
          )
        )
    ),
    category_id = (
      select category.id
      from jsonb_array_elements(p_menus) as menu(value)
      left join public.categories as category
        on trim(coalesce(menu.value ->> 'category', '')) <> ''
        and category.name = trim(menu.value ->> 'category')
      where public.normalize_kasir_recipe_name(menu.value ->> 'name')
        = public.normalize_kasir_recipe_name(product.name)
        and (
          nullif(trim(menu.value ->> 'recipe_id'), '') is null
          or not exists (
            select 1
            from public.products as assigned
            where assigned.recipe_area = p_recipe_area
              and assigned.shared_recipe_id = trim(menu.value ->> 'recipe_id')
          )
        )
      limit 1
    ),
    menu_group = coalesce((
        select public.normalize_kasir_menu_group(
          menu.value ->> 'menu_group',
          menu.value ->> 'category'
        )
        from jsonb_array_elements(p_menus) as menu(value)
        where public.normalize_kasir_recipe_name(menu.value ->> 'name')
          = public.normalize_kasir_recipe_name(product.name)
          and (
            nullif(trim(menu.value ->> 'recipe_id'), '') is null
            or not exists (
              select 1
              from public.products as assigned
              where assigned.recipe_area = p_recipe_area
                and assigned.shared_recipe_id = trim(menu.value ->> 'recipe_id')
            )
          )
        limit 1
    ), product.menu_group),
    updated_at = now()
    where product.recipe_area = p_recipe_area
      and product.shared_recipe_id is null
      and (
        exists (
          select 1
          from jsonb_array_elements(p_menus) as menu(value)
          where public.normalize_kasir_recipe_name(menu.value ->> 'name')
            = public.normalize_kasir_recipe_name(product.name)
        ) or exists (
          select 1
          from public.barista_recipes_shared as recipe
          where not recipe.is_active
            and recipe.recipe_area = product.recipe_area
            and public.normalize_kasir_recipe_name(recipe.name)
              = public.normalize_kasir_recipe_name(product.name)
        )
      )
      and (
        product.is_active is distinct from (
          exists (
            select 1
            from jsonb_array_elements(p_menus) as menu(value)
            where public.normalize_kasir_recipe_name(menu.value ->> 'name')
              = public.normalize_kasir_recipe_name(product.name)
              and (
                nullif(trim(menu.value ->> 'recipe_id'), '') is null
                or not exists (
                  select 1
                  from public.products as assigned
                  where assigned.recipe_area = p_recipe_area
                    and assigned.shared_recipe_id = trim(menu.value ->> 'recipe_id')
                )
              )
          )
        )
        or product.category_id is distinct from (
          select category.id
          from jsonb_array_elements(p_menus) as menu(value)
          left join public.categories as category
            on trim(coalesce(menu.value ->> 'category', '')) <> ''
            and category.name = trim(menu.value ->> 'category')
          where public.normalize_kasir_recipe_name(menu.value ->> 'name')
            = public.normalize_kasir_recipe_name(product.name)
            and (
              nullif(trim(menu.value ->> 'recipe_id'), '') is null
              or not exists (
                select 1
                from public.products as assigned
                where assigned.recipe_area = p_recipe_area
                  and assigned.shared_recipe_id = trim(menu.value ->> 'recipe_id')
              )
            )
          limit 1
        )
        or product.menu_group is distinct from coalesce((
          select public.normalize_kasir_menu_group(
            menu.value ->> 'menu_group',
            menu.value ->> 'category'
          )
          from jsonb_array_elements(p_menus) as menu(value)
          where public.normalize_kasir_recipe_name(menu.value ->> 'name')
            = public.normalize_kasir_recipe_name(product.name)
            and (
              nullif(trim(menu.value ->> 'recipe_id'), '') is null
              or not exists (
                select 1
                from public.products as assigned
                where assigned.recipe_area = p_recipe_area
                  and assigned.shared_recipe_id = trim(menu.value ->> 'recipe_id')
              )
            )
          limit 1
        ), product.menu_group)
      );

    update public.products as product
    set is_active = false,
        updated_at = now()
    where product.recipe_area = p_recipe_area
      and exists (
        select 1
        from public.barista_recipes_shared as recipe
        where recipe.recipe_area = p_recipe_area
              and recipe.is_active
              and recipe.is_prep_recipe
              and (
                product.shared_recipe_id = recipe.id
                or (
                  product.shared_recipe_id is null
                  and public.normalize_kasir_recipe_name(recipe.name)
                    = public.normalize_kasir_recipe_name(product.name)
                )
              )
      )
      and product.is_active is distinct from false;

    update public.products as product
    set variant_group_name = nullif(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'), ''),
        variant_group_is_sold_out = case
          when nullif(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'), '') is null
            then false
          else product.variant_group_is_sold_out
        end,
        updated_at = now()
    from jsonb_array_elements(p_menus) as menu(value)
    where product.recipe_area = p_recipe_area
      and product.is_active
      and (
        (
          nullif(trim(menu.value ->> 'recipe_id'), '') is not null
          and product.shared_recipe_id = trim(menu.value ->> 'recipe_id')
        )
        or (
          product.shared_recipe_id is null
          and public.normalize_kasir_recipe_name(product.name)
            = public.normalize_kasir_recipe_name(menu.value ->> 'name')
          and (
            nullif(trim(menu.value ->> 'recipe_id'), '') is null
            or not exists (
              select 1
              from public.products as assigned
              where assigned.recipe_area = p_recipe_area
                and assigned.shared_recipe_id = trim(menu.value ->> 'recipe_id')
            )
          )
        )
      )
      and product.variant_group_name is distinct from
        nullif(regexp_replace(trim(menu.value ->> 'variant_group_name'), '\s+', ' ', 'g'), '');

    with grouped_stock as (
      select
        recipe_area,
        lower(trim(variant_group_name)) as group_key,
        coalesce(min(menu_stock_limit) filter (where menu_stock_limit > 0), 0) as stock_limit,
        coalesce(min(menu_stock_remaining) filter (where menu_stock_limit > 0), 0) as stock_remaining,
        bool_or(variant_group_is_sold_out) as group_is_sold_out
      from public.products
      where is_active
        and nullif(trim(variant_group_name), '') is not null
      group by recipe_area, lower(trim(variant_group_name))
      having count(*) > 1
    )
    update public.products as product
    set menu_stock_limit = grouped_stock.stock_limit,
        menu_stock_remaining = least(grouped_stock.stock_remaining, grouped_stock.stock_limit),
        variant_group_is_sold_out = grouped_stock.group_is_sold_out,
        updated_at = now()
    from grouped_stock
    where product.is_active
      and product.recipe_area = grouped_stock.recipe_area
      and lower(trim(product.variant_group_name)) = grouped_stock.group_key
      and (
        product.menu_stock_limit is distinct from grouped_stock.stock_limit
        or product.menu_stock_remaining is distinct from
          least(grouped_stock.stock_remaining, grouped_stock.stock_limit)
        or product.variant_group_is_sold_out is distinct from grouped_stock.group_is_sold_out
      );

    return inserted_products;
  end;
  $$;

  create or replace function public.sync_kasir_products_from_barista_recipes(p_menus jsonb)
  returns integer
  language sql
  security definer
  set search_path = public, pg_temp
  as $$
    select public.sync_kasir_products_from_barista_recipes(p_menus, 'barista');
  $$;

  alter function public.sync_kasir_products_from_barista_recipes(jsonb, text) owner to postgres;
  alter function public.sync_kasir_products_from_barista_recipes(jsonb) owner to postgres;

  create or replace function public.manage_kasir_menu_variant_group(
    p_recipe_area text,
    p_old_group_name text,
    p_new_group_name text,
    p_recipe_ids text[]
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    old_group_key text := case
      when nullif(trim(p_old_group_name), '') is null then null
      else lower(regexp_replace(trim(p_old_group_name), '\s+', ' ', 'g'))
    end;
    new_group_name text := case
      when nullif(trim(p_new_group_name), '') is null then null
      else regexp_replace(trim(p_new_group_name), '\s+', ' ', 'g')
    end;
    new_group_key text;
    distinct_recipe_count integer;
    menu_group_count integer;
    menus jsonb;
  begin
    if p_recipe_area not in ('barista', 'kitchen') then
      raise exception 'Area resep untuk grup varian tidak valid.';
    end if;
    if actor_role not in ('admin', 'superadmin')
      and actor_role <> p_recipe_area then
      raise exception 'Barista dan Kitchen hanya dapat mengelola grup varian di area masing-masing.';
    end if;
    if old_group_key is null and new_group_name is null then
      raise exception 'Nama grup varian wajib diisi.';
    end if;
    if old_group_key is not null and not exists (
      select 1
      from public.barista_recipes_shared as recipe
      where recipe.recipe_area = p_recipe_area
        and not recipe.is_prep_recipe
        and recipe.is_active
        and lower(regexp_replace(trim(recipe.variant_group_name), '\s+', ' ', 'g'))
          = old_group_key
    ) then
      raise exception 'Grup varian tidak ditemukan atau sudah berubah.';
    end if;

    if new_group_name is null then
      if cardinality(coalesce(p_recipe_ids, array[]::text[])) <> 0 then
        raise exception 'Daftar menu untuk menghapus grup tidak valid.';
      end if;
      update public.products
      set menu_stock_limit = variant_stock_limit,
          menu_stock_remaining = variant_stock_remaining,
          variant_stock_limit = 0,
          variant_stock_remaining = 0,
          updated_at = now()
      where recipe_area = p_recipe_area
        and lower(regexp_replace(trim(variant_group_name), '\s+', ' ', 'g'))
          = old_group_key;
      update public.barista_recipes_shared
      set variant_group_name = null,
          updated_by = auth.uid(),
          updated_at = now()
      where recipe_area = p_recipe_area
        and not is_prep_recipe
        and lower(regexp_replace(trim(variant_group_name), '\s+', ' ', 'g'))
          = old_group_key;
    else
      if length(new_group_name) > 80 then
        raise exception 'Nama grup varian maksimal 80 karakter.';
      end if;
      new_group_key := lower(new_group_name);
      if old_group_key is null and cardinality(coalesce(p_recipe_ids, array[]::text[])) < 2 then
        raise exception 'Pilih minimal dua menu untuk membuat grup varian.';
      end if;
      if cardinality(coalesce(p_recipe_ids, array[]::text[])) < 2
        or cardinality(p_recipe_ids) > 500 then
        raise exception 'Grup varian harus berisi minimal dua menu.';
      end if;

      select count(distinct selected.id), count(distinct selected.menu_group)
      into distinct_recipe_count, menu_group_count
      from public.barista_recipes_shared as selected
      where selected.recipe_area = p_recipe_area
        and selected.is_active
        and not selected.is_prep_recipe
        and selected.id = any(p_recipe_ids);
      if distinct_recipe_count <> cardinality(p_recipe_ids) then
        raise exception 'Ada menu terpilih yang tidak tersedia atau terduplikasi.';
      end if;
      if menu_group_count <> 1 then
        raise exception 'Semua menu dalam grup harus berada pada kelompok menu yang sama.';
      end if;
      if exists (
        select 1
        from public.barista_recipes_shared as selected
        where selected.recipe_area = p_recipe_area
          and selected.is_active
          and not selected.is_prep_recipe
          and selected.id = any(p_recipe_ids)
          and nullif(trim(selected.variant_group_name), '') is not null
          and lower(regexp_replace(trim(selected.variant_group_name), '\s+', ' ', 'g'))
            is distinct from old_group_key
      ) then
        raise exception 'Menu terpilih sudah menjadi anggota grup varian lain.';
      end if;
      if exists (
        select 1
        from public.barista_recipes_shared as existing
        where existing.recipe_area = p_recipe_area
          and existing.is_active
          and not existing.is_prep_recipe
          and lower(regexp_replace(trim(existing.variant_group_name), '\s+', ' ', 'g'))
            = new_group_key
          and (
            old_group_key is null
            or lower(regexp_replace(trim(existing.variant_group_name), '\s+', ' ', 'g'))
              <> old_group_key
          )
      ) then
        raise exception 'Nama grup varian sudah digunakan.';
      end if;

      if old_group_key is not null then
        update public.products as product
        set menu_stock_limit = product.variant_stock_limit,
            menu_stock_remaining = product.variant_stock_remaining,
            variant_stock_limit = 0,
            variant_stock_remaining = 0,
            updated_at = now()
        where product.recipe_area = p_recipe_area
          and lower(regexp_replace(trim(product.variant_group_name), '\s+', ' ', 'g'))
            = old_group_key
          and exists (
            select 1
            from public.barista_recipes_shared as detached
            where detached.recipe_area = p_recipe_area
              and not detached.is_prep_recipe
              and lower(regexp_replace(trim(detached.variant_group_name), '\s+', ' ', 'g'))
                = old_group_key
              and not (detached.id = any(p_recipe_ids))
              and (
                product.shared_recipe_id = detached.id
                or (
                  product.shared_recipe_id is null
                  and public.normalize_kasir_recipe_name(product.name)
                    = public.normalize_kasir_recipe_name(detached.name)
                )
              )
          );
        update public.barista_recipes_shared
        set variant_group_name = null,
            updated_by = auth.uid(),
            updated_at = now()
        where recipe_area = p_recipe_area
          and not is_prep_recipe
          and lower(regexp_replace(trim(variant_group_name), '\s+', ' ', 'g'))
            = old_group_key
          and not (id = any(p_recipe_ids));
      end if;
      update public.barista_recipes_shared
      set variant_group_name = new_group_name,
          updated_by = auth.uid(),
          updated_at = now()
      where recipe_area = p_recipe_area
        and is_active
        and not is_prep_recipe
        and id = any(p_recipe_ids);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
      'recipe_id', recipe.id,
      'name', recipe.name,
      'category', recipe.category,
      'recipe_area', recipe.recipe_area,
      'menu_group', recipe.menu_group,
      'variant_group_name', recipe.variant_group_name
    ) order by recipe.name), '[]'::jsonb)
    into menus
    from public.barista_recipes_shared as recipe
    where recipe.recipe_area = p_recipe_area
      and recipe.is_active
      and not recipe.is_prep_recipe;

    perform public.sync_kasir_products_from_barista_recipes(menus, p_recipe_area);
  end;
  $$;
  alter function public.manage_kasir_menu_variant_group(text, text, text, text[])
    owner to postgres;
  revoke all on function public.manage_kasir_menu_variant_group(text, text, text, text[])
    from public, anon;
  grant execute on function public.manage_kasir_menu_variant_group(text, text, text, text[])
    to authenticated;

  revoke all on function public.sync_kasir_products_from_barista_recipes(jsonb, text) from public, anon;
  revoke all on function public.sync_kasir_products_from_barista_recipes(jsonb) from public, anon;
  grant execute on function public.sync_kasir_products_from_barista_recipes(jsonb, text) to authenticated;
  grant execute on function public.sync_kasir_products_from_barista_recipes(jsonb) to authenticated;

  create or replace function public.manage_kasir_menu_group(
    p_action text,
    p_name text,
    p_new_name text default null
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    existing_name text;
    replacement_name text := trim(coalesce(p_new_name, ''));
    category_count integer;
    recipe_count integer;
    product_count integer;
  begin
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat mengelola kelompok menu.';
    end if;
    if coalesce(p_action, '') not in ('create', 'update', 'delete') then
      raise exception 'Aksi pengelolaan kelompok menu tidak valid.';
    end if;
    if length(trim(coalesce(p_name, ''))) not between 1 and 40 then
      raise exception 'Nama kelompok menu wajib diisi dan maksimal 40 karakter.';
    end if;

    perform pg_advisory_xact_lock(hashtext('kopinisihub.kasir_recipe_product_sync'), 0);

    if p_action = 'create' then
      if exists (
        select 1 from public.kasir_menu_groups as menu_group
        where lower(trim(menu_group.name)) = lower(trim(p_name))
      ) then
        raise exception 'Nama kelompok menu sudah digunakan.';
      end if;
      insert into public.kasir_menu_groups (name) values (trim(p_name));
      return;
    end if;

    select menu_group.name into existing_name
    from public.kasir_menu_groups as menu_group
    where lower(trim(menu_group.name)) = lower(trim(p_name))
    for update;
    if not found then
      raise exception 'Kelompok menu tidak ditemukan.';
    end if;

    if p_action = 'delete' then
      select count(*) into category_count
      from public.categories as category
      where category.menu_group = existing_name;
      select count(*) into recipe_count
      from public.barista_recipes_shared as recipe
      where recipe.menu_group = existing_name;
      select count(*) into product_count
      from public.products as product
      where product.menu_group = existing_name;
      if category_count + recipe_count + product_count > 0 then
        raise exception 'Kelompok masih dipakai % subkategori, % resep, dan % produk. Pindahkan isinya terlebih dahulu.',
          category_count, recipe_count, product_count;
      end if;
      delete from public.kasir_menu_groups where name = existing_name;
      return;
    end if;

    if length(replacement_name) not between 1 and 40 then
      raise exception 'Nama kelompok menu wajib diisi dan maksimal 40 karakter.';
    end if;
    if exists (
      select 1 from public.kasir_menu_groups as menu_group
      where lower(trim(menu_group.name)) = lower(replacement_name)
        and menu_group.name <> existing_name
    ) then
      raise exception 'Nama kelompok menu sudah digunakan.';
    end if;

    update public.kasir_menu_groups
    set name = replacement_name
    where name = existing_name;
    update public.categories
    set menu_group = replacement_name
    where menu_group = existing_name;
    update public.barista_recipes_shared
    set menu_group = replacement_name,
        updated_by = auth.uid(),
        updated_at = now()
    where menu_group = existing_name;
    update public.products
    set menu_group = replacement_name,
        updated_at = now()
    where menu_group = existing_name;
  end;
  $$;

  alter function public.manage_kasir_menu_group(text, text, text) owner to postgres;
  revoke all on function public.manage_kasir_menu_group(text, text, text) from public, anon;
  grant execute on function public.manage_kasir_menu_group(text, text, text) to authenticated;

  create or replace function public.manage_kasir_bundle(
    p_action text,
    p_product_id bigint default null,
    p_name text default null,
    p_menu_group text default null,
    p_price numeric default null,
    p_recipe_ids text[] default null
  )
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    actor_outlet_id uuid := public.current_outlet_id();
    normalized_name text := trim(coalesce(p_name, ''));
    normalized_group text;
    component_count integer;
    product_id bigint;
    components jsonb;
    description_text text;
  begin
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat mengelola bundling.';
    end if;
    if actor_outlet_id is null then
      raise exception 'Pilih outlet sebelum mengelola bundling.';
    end if;
    if coalesce(p_action, '') not in ('create', 'update', 'archive', 'delete') then
      raise exception 'Aksi pengelolaan bundling tidak valid.';
    end if;
    perform pg_advisory_xact_lock(hashtext('kopinisihub.kasir_recipe_product_sync'), 0);

    if p_action = 'delete' then
      if p_product_id is null then
        raise exception 'Bundling yang dipilih tidak valid.';
      end if;
      delete from public.products
      where id = p_product_id
        and outlet_id = actor_outlet_id
        and is_bundle;
      if not found then
        raise exception 'Bundling tidak ditemukan.';
      end if;
      return p_product_id;
    end if;

    if p_action = 'archive' then
      if p_product_id is null then
        raise exception 'Bundling yang dipilih tidak valid.';
      end if;
      update public.products
      set is_active = false,
          updated_at = now()
      where id = p_product_id
        and outlet_id = actor_outlet_id
        and is_bundle and is_active;
      if not found then
        raise exception 'Bundling tidak ditemukan atau sudah diarsipkan.';
      end if;
      return p_product_id;
    end if;

    if length(normalized_name) not between 1 and 80 then
      raise exception 'Nama bundling wajib diisi dan maksimal 80 karakter.';
    end if;
    if p_price is null or p_price <= 0 or p_price > 9999999999.99 then
      raise exception 'Harga bundling harus lebih dari Rp0 dan tidak melebihi batas Kasir.';
    end if;
    select group_row.name into normalized_group
    from public.kasir_menu_groups as group_row
    where group_row.outlet_id = actor_outlet_id
      and lower(trim(group_row.name)) = lower(trim(coalesce(p_menu_group, '')));
    if normalized_group is null then
      raise exception 'Kelompok menu bundling tidak tersedia.';
    end if;
    if coalesce(cardinality(p_recipe_ids), 0) not between 2 and 20 then
      raise exception 'Pilih minimal 2 dan maksimal 20 menu untuk bundling.';
    end if;
    select count(distinct selected.recipe_id) into component_count
    from unnest(p_recipe_ids) as selected(recipe_id);
    if component_count <> cardinality(p_recipe_ids) then
      raise exception 'Menu yang sama tidak boleh dipilih lebih dari sekali.';
    end if;
    if exists (
      select 1
      from unnest(p_recipe_ids) as selected(recipe_id)
      left join public.barista_recipes_shared as recipe
        on recipe.id = selected.recipe_id
        and recipe.outlet_id = actor_outlet_id
        and recipe.is_active
        and not recipe.is_prep_recipe
      where recipe.id is null
    ) then
      raise exception 'Bundling hanya dapat memakai menu aktif yang bukan racikan.';
    end if;

    select jsonb_agg(jsonb_build_object(
        'recipe_id', recipe.id,
        'quantity', 1
      ) order by recipe.name)
    into components
    from public.barista_recipes_shared as recipe
    where recipe.id = any(p_recipe_ids)
      and recipe.outlet_id = actor_outlet_id
      and recipe.is_active
      and not recipe.is_prep_recipe;
    select string_agg(recipe.name, ' + ' order by recipe.name)
    into description_text
    from public.barista_recipes_shared as recipe
    where recipe.id = any(p_recipe_ids)
      and recipe.outlet_id = actor_outlet_id
      and recipe.is_active
      and not recipe.is_prep_recipe;

    if exists (
      select 1
      from public.products as product
      where product.outlet_id = actor_outlet_id
        and lower(public.normalize_kasir_recipe_name(product.name))
          = lower(public.normalize_kasir_recipe_name(normalized_name))
        and (p_action = 'create' or product.id <> p_product_id)
        and product.is_active
    ) then
      raise exception 'Nama bundling sudah digunakan oleh menu Kasir lain.';
    end if;

    if p_action = 'create' then
      insert into public.products (
        outlet_id, name, description, price, category_id, recipe_area, menu_group,
        shared_recipe_id, is_active, is_bundle, bundle_components
      ) values (
        actor_outlet_id, normalized_name, description_text, p_price, null, 'barista', normalized_group,
        null, true, true, components
      )
      returning id into product_id;
    else
      if p_product_id is null then
        raise exception 'Bundling yang dipilih tidak valid.';
      end if;
      update public.products
      set name = normalized_name,
          description = description_text,
          price = p_price,
          category_id = null,
          menu_group = normalized_group,
          bundle_components = components,
          updated_at = now()
      where id = p_product_id
        and outlet_id = actor_outlet_id
        and is_bundle and is_active
      returning id into product_id;
      if not found then
        raise exception 'Bundling tidak ditemukan atau sudah diarsipkan.';
      end if;
    end if;
    return product_id;
  end;
  $$;

  alter function public.manage_kasir_bundle(text, bigint, text, text, numeric, text[]) owner to postgres;
  revoke all on function public.manage_kasir_bundle(text, bigint, text, text, numeric, text[])
    from public, anon;
  grant execute on function public.manage_kasir_bundle(text, bigint, text, text, numeric, text[])
    to authenticated;

  create or replace function public.manage_kasir_category(
    p_action text,
    p_category_id bigint default null,
    p_name text default null,
    p_menu_group text default null
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    existing_name text;
    normalized_menu_group text;
    recipe_count integer;
    product_count integer;
    normalized_name text := trim(coalesce(p_name, ''));
  begin
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat mengelola kategori Kasir.';
    end if;
    if coalesce(p_action, '') not in ('create', 'update', 'delete') then
      raise exception 'Aksi pengelolaan kategori tidak valid.';
    end if;

    perform pg_advisory_xact_lock(hashtext('kopinisihub.kasir_recipe_product_sync'), 0);

    if p_action = 'create' or p_action = 'update' then
      if length(normalized_name) not between 1 and 40 then
        raise exception 'Nama subkategori wajib diisi dan maksimal 40 karakter.';
      end if;
      select group_row.name into normalized_menu_group
      from public.kasir_menu_groups as group_row
      where lower(trim(group_row.name)) = lower(trim(coalesce(p_menu_group, '')));
      if normalized_menu_group is null then
        raise exception 'Kelompok menu yang dipilih tidak tersedia.';
      end if;
      if exists (
        select 1
        from public.categories as category
        where lower(trim(category.name)) = lower(normalized_name)
          and (p_action = 'create' or category.id <> p_category_id)
      ) then
        raise exception 'Nama subkategori sudah digunakan.';
      end if;
    end if;

    if p_action = 'create' then
      insert into public.categories (name, menu_group)
      values (normalized_name, normalized_menu_group);
      return;
    end if;

    if p_category_id is null then
      raise exception 'Kategori yang dipilih tidak valid.';
    end if;
    select category.name into existing_name
    from public.categories as category
    where category.id = p_category_id
    for update;
    if not found then
      raise exception 'Subkategori tidak ditemukan.';
    end if;

    if p_action = 'delete' then
      select count(*) into recipe_count
      from public.barista_recipes_shared as recipe
      where recipe.category = existing_name
        and recipe.is_active;
      select count(*) into product_count
      from public.products as product
      where product.category_id = p_category_id
        and product.is_active;
      if recipe_count > 0 or product_count > 0 then
        raise exception 'Subkategori masih dipakai % resep dan % produk. Pindahkan menu terlebih dahulu.',
          recipe_count, product_count;
      end if;
      delete from public.categories where id = p_category_id;
      return;
    end if;

    update public.categories
    set name = normalized_name,
        menu_group = normalized_menu_group
    where id = p_category_id;
    update public.barista_recipes_shared
    set category = normalized_name,
        menu_group = normalized_menu_group,
        updated_by = auth.uid(),
        updated_at = now()
    where category = existing_name
      and is_active;
  end;
  $$;

  alter function public.manage_kasir_category(text, bigint, text, text) owner to postgres;
  revoke all on function public.manage_kasir_category(text, bigint, text, text) from public, anon;
  grant execute on function public.manage_kasir_category(text, bigint, text, text) to authenticated;

  create or replace function public.remove_kasir_products_from_category(
    p_category_id bigint,
    p_product_ids bigint[]
  )
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    requested_count integer;
    updated_count integer;
  begin
    if actor_role not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat mengelola produk kategori Kasir.';
    end if;
    if p_category_id is null
      or p_product_ids is null
      or cardinality(p_product_ids) not between 1 and 500
      or exists (
        select 1
        from unnest(p_product_ids) as requested(product_id)
        where requested.product_id is null
      )
    then
      raise exception 'Daftar produk kategori tidak valid.';
    end if;

    select count(distinct requested.product_id) into requested_count
    from unnest(p_product_ids) as requested(product_id);
    if requested_count <> cardinality(p_product_ids) then
      raise exception 'Daftar produk kategori berisi ID duplikat.';
    end if;

    perform pg_advisory_xact_lock(hashtext('kopinisihub.kasir_recipe_product_sync'), 0);

    update public.products
    set category_id = null,
        updated_at = now()
    where category_id = p_category_id
      and id = any(p_product_ids);
    get diagnostics updated_count = row_count;
    if updated_count <> requested_count then
      raise exception 'Sebagian produk tidak ditemukan atau sudah berpindah kategori.';
    end if;
    return updated_count;
  end;
  $$;

  alter function public.remove_kasir_products_from_category(bigint, bigint[]) owner to postgres;
  revoke all on function public.remove_kasir_products_from_category(bigint, bigint[]) from public, anon;
  grant execute on function public.remove_kasir_products_from_category(bigint, bigint[]) to authenticated;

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

  create or replace function public.get_inventory_recipe_used_items(p_area text)
  returns table(item_name text)
  language sql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
    with actor_outlet as (
      select public.current_outlet_id() as outlet_id
    ),
    recipe_entries as (
      select
        recipe.recipe_area,
        entry.value as ingredient
      from actor_outlet
      join public.barista_recipes_shared as recipe
        on recipe.outlet_id = actor_outlet.outlet_id
      cross join lateral jsonb_array_elements(recipe.ingredients) as entry(value)
      where recipe.is_active is distinct from false
    ),
    ingredient_names as (
      select
        coalesce(
          nullif(lower(trim(ingredient ->> 3)), ''),
          lower(trim(recipe_area))
        ) as area,
        public.kasir_recipe_inventory_name(ingredient ->> 0) as ingredient_name
      from recipe_entries
      where jsonb_typeof(ingredient) = 'array'

      union all

      select
        coalesce(
          nullif(lower(trim(recipe_option.value ->> 'area')), ''),
          nullif(lower(trim(recipe_option.value ->> 3)), ''),
          lower(trim(recipe_area))
        ) as area,
        public.kasir_recipe_inventory_name(
          coalesce(recipe_option.value ->> 'name', recipe_option.value ->> 0)
        ) as ingredient_name
      from recipe_entries
      cross join lateral jsonb_array_elements(
        case
          when jsonb_typeof(ingredient -> 'options') = 'array'
            then ingredient -> 'options'
          else '[]'::jsonb
        end
      ) as recipe_option(value)
      where ingredient ->> 'type' = 'choice'
    )
    select distinct catalog_item.name as item_name
    from ingredient_names
    cross join lateral (
      select candidate.name, candidate.area
      from public.inventory_catalog_items as candidate
      join actor_outlet
        on candidate.outlet_id = actor_outlet.outlet_id
      where lower(trim(candidate.area)) = ingredient_names.area
        and (
          public.normalize_kasir_recipe_name(candidate.name) =
            public.normalize_kasir_recipe_name(ingredient_names.ingredient_name)
          or public.normalize_kasir_recipe_name(
            public.kasir_recipe_inventory_name(candidate.name)
          ) = public.normalize_kasir_recipe_name(ingredient_names.ingredient_name)
        )
      order by case
        when public.normalize_kasir_recipe_name(candidate.name) =
          public.normalize_kasir_recipe_name(ingredient_names.ingredient_name) then 0
        else 1
      end, candidate.name
      limit 1
    ) as catalog_item
    where auth.uid() is not null
      and lower(trim(p_area)) in ('waiter', 'barista', 'kitchen')
      and lower(trim(ingredient_names.area)) = lower(trim(p_area))
      and lower(trim(catalog_item.area)) = lower(trim(p_area));
  $$;

  alter function public.get_inventory_recipe_used_items(text) owner to postgres;
  revoke all on function public.get_inventory_recipe_used_items(text) from public, anon;
  grant execute on function public.get_inventory_recipe_used_items(text) to authenticated;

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

  create or replace function public.set_kasir_recipe_modifiers(
    p_recipe_id text,
    p_modifiers jsonb
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    recipe_row public.barista_recipes_shared%rowtype;
    component_row public.barista_recipes_shared%rowtype;
    modifier_entry jsonb;
    modifier_id text;
    modifier_name text;
    modifier_area text;
    modifier_scale_mode text;
    component_recipe_id text;
    ingredient_name text;
    modifier_amount numeric;
    modifier_unit text;
    matching_ingredients integer;
    matching_catalog_items integer;
    seen_ids text[] := array[]::text[];
    seen_targets text[] := array[]::text[];
    seen_labels text[] := array[]::text[];
    target_key text;
    label_key text;
  begin
    if actor_role not in ('admin', 'superadmin', 'barista', 'kitchen') then
      raise exception 'Hanya Admin atau role area resep terkait yang dapat mengatur opsi Kasir.';
    end if;
    if p_recipe_id is null or jsonb_typeof(p_modifiers) is distinct from 'array'
      or jsonb_array_length(p_modifiers) > 100 then
      raise exception 'Daftar opsi Kasir tidak valid.';
    end if;

    select * into recipe_row
    from public.barista_recipes_shared
    where id = p_recipe_id
      and not is_prep_recipe
    for update;
    if not found then
      raise exception 'Resep menu untuk opsi Kasir tidak ditemukan.';
    end if;
    if actor_role not in ('admin', 'superadmin') and actor_role <> recipe_row.recipe_area then
      raise exception 'Role Anda tidak dapat mengatur opsi Kasir untuk area resep ini.';
    end if;

    for modifier_entry in
      select entry.value
      from jsonb_array_elements(p_modifiers) as entry(value)
    loop
      if jsonb_typeof(modifier_entry) is distinct from 'object' then
        raise exception 'Format opsi Kasir tidak valid.';
      end if;
      modifier_id := trim(coalesce(modifier_entry ->> 'id', ''));
      modifier_name := trim(coalesce(modifier_entry ->> 'name', ''));
      modifier_area := trim(coalesce(modifier_entry ->> 'area', ''));
      modifier_scale_mode := coalesce(
        nullif(trim(modifier_entry ->> 'scale_mode'), ''),
        'proportional'
      );
      component_recipe_id := trim(coalesce(modifier_entry ->> 'component_recipe_id', ''));
      ingredient_name := trim(coalesce(modifier_entry ->> 'ingredient_name', ''));
      modifier_unit := public.normalize_kasir_recipe_unit(modifier_entry ->> 'unit');
      begin
        modifier_amount := nullif(trim(modifier_entry ->> 'amount'), '')::numeric;
      exception when invalid_text_representation then
        raise exception 'Takaran opsi Kasir "%" tidak valid.', modifier_name;
      end;

      if modifier_id = '' or length(modifier_id) > 200
        or modifier_name = '' or length(modifier_name) > 80
        or (
          modifier_area not in ('waiter', 'barista', 'kitchen')
          and modifier_area not in ('racikan', 'text')
        )
        or (
          modifier_area <> 'text'
          and (ingredient_name = '' or length(ingredient_name) > 200)
        )
        or (
          modifier_area = 'racikan'
          and (component_recipe_id = '' or length(component_recipe_id) > 200)
        )
        or (modifier_area <> 'racikan' and component_recipe_id <> '')
        or (
          modifier_area = 'text'
          and (
            component_recipe_id <> ''
            or modifier_amount is not null
            or modifier_unit <> ''
            or modifier_scale_mode <> 'text'
          )
        )
        or (
          modifier_area = 'racikan'
          and modifier_scale_mode not in ('proportional', 'yield_only')
        )
        or (
          modifier_area not in ('racikan', 'text')
          and modifier_scale_mode <> 'proportional'
        )
        or (
          modifier_area <> 'text'
          and (modifier_amount is null or modifier_amount <= 0 or modifier_unit = '')
        ) then
        raise exception 'Opsi Kasir "%" tidak lengkap atau tidak valid.', modifier_name;
      end if;

      target_key := case
        when modifier_area = 'racikan' then 'racikan|' || component_recipe_id
        when modifier_area = 'text' then 'text|' || modifier_id
        else modifier_area || '|' || public.normalize_kasir_recipe_name(ingredient_name)
      end;
      label_key := case
        when modifier_area = 'text' then 'text|' || public.normalize_kasir_recipe_name(modifier_name)
        else target_key || '|' || public.normalize_kasir_recipe_name(modifier_name)
      end;
      if modifier_id = any(seen_ids) or target_key = any(seen_targets)
        or label_key = any(seen_labels) then
        raise exception 'ID opsi atau bahan target pada opsi Kasir duplikat.';
      end if;
      seen_ids := array_append(seen_ids, modifier_id);
      seen_targets := array_append(seen_targets, target_key);
      seen_labels := array_append(seen_labels, label_key);

      if modifier_area = 'text' then
        null;
      elsif modifier_area = 'racikan' then
        select * into component_row
        from public.barista_recipes_shared
        where id = component_recipe_id
          and recipe_area = recipe_row.recipe_area
          and is_prep_recipe
          and is_active;
        if not found or public.normalize_kasir_recipe_name(component_row.name)
          <> public.normalize_kasir_recipe_name(ingredient_name) then
          raise exception 'Racikan "%" tidak ditemukan pada area resep ini.', ingredient_name;
        end if;

        select count(*) into matching_ingredients
        from jsonb_array_elements(recipe_row.ingredients) as ingredient(value)
        where jsonb_typeof(ingredient.value) = 'object'
          and ingredient.value ->> 'type' = 'component'
          and ingredient.value ->> 'recipe_id' = component_recipe_id
          and public.convert_kasir_recipe_quantity(
            modifier_amount,
            modifier_unit,
            component_row.yield_unit
          ) is not null;
        if matching_ingredients <> 1 then
          raise exception 'Opsi Kasir "%" harus terhubung ke tepat satu racikan langsung dengan satuan yang cocok.',
            modifier_name;
        end if;
      else
        select count(*) into matching_ingredients
        from jsonb_array_elements(recipe_row.ingredients) as ingredient(value)
        where jsonb_typeof(ingredient.value) = 'array'
          and public.normalize_kasir_recipe_name(ingredient.value ->> 0)
            = public.normalize_kasir_recipe_name(ingredient_name)
          and coalesce(nullif(trim(ingredient.value ->> 3), ''), recipe_row.recipe_area)
            = modifier_area
          and public.convert_kasir_recipe_quantity(
            1,
            modifier_unit,
            ingredient.value ->> 2
          ) is not null;
        if matching_ingredients <> 1 then
          raise exception 'Opsi Kasir "%" harus terhubung ke tepat satu bahan langsung dengan satuan yang cocok.',
            modifier_name;
        end if;

        select count(*) into matching_catalog_items
        from public.inventory_catalog_items as catalog
        where catalog.area = modifier_area
          and public.normalize_kasir_recipe_name(catalog.name)
            = public.normalize_kasir_recipe_name(ingredient_name);
        if matching_catalog_items <> 1 then
          raise exception 'Bahan "%" tidak ditemukan secara unik pada katalog area %.',
            ingredient_name, modifier_area;
        end if;
      end if;
    end loop;

    update public.barista_recipes_shared
    set kasir_modifiers = p_modifiers,
        updated_by = auth.uid(),
        updated_at = now()
    where id = p_recipe_id;
  end;
  $$;
  alter function public.set_kasir_recipe_modifiers(text, jsonb) owner to postgres;
  revoke all on function public.set_kasir_recipe_modifiers(text, jsonb) from public, anon;
  grant execute on function public.set_kasir_recipe_modifiers(text, jsonb) to authenticated;

  drop function if exists public.expand_kasir_recipe_ingredients(text, numeric, text[], integer);

  create or replace function public.expand_kasir_recipe_ingredients(
    p_recipe_id text,
    p_multiplier numeric default 1,
    p_choices jsonb default '[]'::jsonb,
    p_path text[] default array[]::text[],
    p_depth integer default 0
  )
  returns table (
    result_name text,
    result_amount numeric,
    result_unit text,
    result_area text
  )
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    recipe_row public.barista_recipes_shared%rowtype;
    component_row public.barista_recipes_shared%rowtype;
    ingredient_entry jsonb;
    component_id text;
    choice_id text;
    component_amount numeric;
    base_component_amount numeric;
    consumption_component_amount numeric;
    component_unit text;
    selected_option_id text;
    selected_choice_option jsonb;
    choice_selection_count integer;
    recipe_choice_count integer;
    modifier_selection_count integer := 0;
    selected_modifier_id text;
    selected_modifier_ids text[] := array[]::text[];
    applied_modifier_ids text[] := array[]::text[];
    modifier_entry jsonb;
    modifier_amount numeric;
    modifier_unit text;
    modifier_scale_mode text;
    ingredient_name text;
    ingredient_amount numeric;
    ingredient_unit text;
    ingredient_area text;
  begin
    if p_recipe_id is null or p_multiplier is null or p_multiplier <= 0
      or jsonb_typeof(p_choices) is distinct from 'array'
      or p_depth > 8 or p_recipe_id = any(p_path) then
      raise exception 'Struktur racikan resep tidak valid atau melingkar.';
    end if;

    select * into recipe_row
    from public.barista_recipes_shared
    where id = p_recipe_id and is_active;
    if not found or jsonb_typeof(recipe_row.ingredients) is distinct from 'array' then
      raise exception 'Resep atau racikan "%" tidak ditemukan atau tidak valid.', p_recipe_id;
    end if;

    if p_depth = 0 then
      select count(*) into recipe_choice_count
      from jsonb_array_elements(recipe_row.ingredients) as ingredient(value)
      where jsonb_typeof(ingredient.value) = 'object'
        and ingredient.value ->> 'type' = 'choice';
      select count(*) into choice_selection_count
      from jsonb_array_elements(p_choices) as selection(value)
      where jsonb_typeof(selection.value) = 'object'
        and selection.value ? 'choice_id';
      select count(*) into modifier_selection_count
      from jsonb_array_elements(p_choices) as selection(value)
      where jsonb_typeof(selection.value) = 'object'
        and selection.value ? 'modifier_id';
      if choice_selection_count <> recipe_choice_count then
        raise exception 'Pilih semua opsi bahan untuk menu "%".', recipe_row.name;
      end if;
      if exists (
        select 1
        from jsonb_array_elements(p_choices) as selection(value)
        where jsonb_typeof(selection.value) is distinct from 'object'
          or (selection.value ? 'choice_id') = (selection.value ? 'modifier_id')
          or (
            selection.value ? 'choice_id'
            and (
              coalesce(trim(selection.value ->> 'choice_id'), '') = ''
              or coalesce(trim(selection.value ->> 'option_id'), '') = ''
              or selection.value ? 'modifier_id'
            )
          )
          or (
            selection.value ? 'modifier_id'
            and (
              coalesce(trim(selection.value ->> 'modifier_id'), '') = ''
              or selection.value ? 'option_id'
            )
          )
      ) then
        raise exception 'Pilihan bahan atau modifier pada menu "%" tidak valid.', recipe_row.name;
      end if;
      if exists (
        select selection.value ->> 'choice_id'
        from jsonb_array_elements(p_choices) as selection(value)
        where selection.value ? 'choice_id'
        group by selection.value ->> 'choice_id'
        having count(*) > 1
      ) or exists (
        select selection.value ->> 'modifier_id'
        from jsonb_array_elements(p_choices) as selection(value)
        where selection.value ? 'modifier_id'
        group by selection.value ->> 'modifier_id'
        having count(*) > 1
      ) then
        raise exception 'Pilihan bahan atau modifier pada menu "%" terduplikasi.', recipe_row.name;
      end if;
      for selected_modifier_id in
        select selection.value ->> 'modifier_id'
        from jsonb_array_elements(p_choices) as selection(value)
        where selection.value ? 'modifier_id'
      loop
        if not exists (
          select 1
          from jsonb_array_elements(recipe_row.kasir_modifiers) as configured(value)
          where configured.value ->> 'id' = selected_modifier_id
        ) then
          raise exception 'Opsi takaran untuk menu "%" sudah tidak tersedia.', recipe_row.name;
        end if;
        selected_modifier_ids := array_append(selected_modifier_ids, selected_modifier_id);
      end loop;
      for selected_modifier_id in
        select configured.value ->> 'id'
        from jsonb_array_elements(recipe_row.kasir_modifiers) as configured(value)
        where configured.value ->> 'id' = any(selected_modifier_ids)
          and configured.value ->> 'area' in ('text', 'choice')
      loop
        applied_modifier_ids := array_append(applied_modifier_ids, selected_modifier_id);
      end loop;
    end if;

    for ingredient_entry in
      select ingredient.value
      from jsonb_array_elements(recipe_row.ingredients) as ingredient(value)
    loop
      if jsonb_typeof(ingredient_entry) = 'object'
        and ingredient_entry ->> 'type' = 'component' then
        component_id := trim(coalesce(ingredient_entry ->> 'recipe_id', ''));
        component_amount := nullif(trim(ingredient_entry ->> 'amount'), '')::numeric;
        base_component_amount := component_amount;
        consumption_component_amount := component_amount;
        component_unit := public.normalize_kasir_recipe_unit(ingredient_entry ->> 'unit');
        if component_id = '' or component_amount is null or component_amount <= 0
          or component_unit = '' then
          raise exception 'Takaran racikan pada resep "%" tidak valid.', recipe_row.name;
        end if;

        select * into component_row
        from public.barista_recipes_shared
        where id = component_id and is_active and is_prep_recipe;
        if not found or component_row.recipe_area <> recipe_row.recipe_area then
          raise exception 'Racikan "%" tidak tersedia pada area resep ini.', component_id;
        end if;
        if component_unit <> public.normalize_kasir_recipe_unit(component_row.yield_unit) then
          raise exception 'Satuan racikan "%" tidak cocok dengan hasil batch.', component_row.name;
        end if;

        if p_depth = 0 then
          modifier_scale_mode := 'proportional';
          for modifier_entry in
            select configured.value
            from jsonb_array_elements(recipe_row.kasir_modifiers) as configured(value)
            where configured.value ->> 'id' = any(selected_modifier_ids)
              and configured.value ->> 'area' = 'racikan'
              and configured.value ->> 'component_recipe_id' = component_id
          loop
            selected_modifier_id := modifier_entry ->> 'id';
            if selected_modifier_id = any(applied_modifier_ids) then
              raise exception 'Pilih satu opsi takaran saja untuk racikan "%" pada menu "%".',
                component_row.name, recipe_row.name;
            end if;
            modifier_amount := nullif(trim(modifier_entry ->> 'amount'), '')::numeric;
            modifier_unit := public.normalize_kasir_recipe_unit(modifier_entry ->> 'unit');
            modifier_scale_mode := coalesce(
              nullif(trim(modifier_entry ->> 'scale_mode'), ''),
              'proportional'
            );
            if modifier_scale_mode not in ('proportional', 'yield_only') then
              raise exception 'Cara hitung modifier pada racikan "%" tidak valid.',
                component_row.name;
            end if;
            component_amount := public.convert_kasir_recipe_quantity(
              modifier_amount,
              modifier_unit,
              component_row.yield_unit
            );
            if component_amount is null or component_amount <= 0 then
              raise exception 'Takaran opsi pada racikan "%" di menu "%" tidak valid.',
                component_row.name, recipe_row.name;
            end if;
            consumption_component_amount := case
              when modifier_scale_mode = 'yield_only' then base_component_amount
              else component_amount
            end;
            applied_modifier_ids := array_append(applied_modifier_ids, selected_modifier_id);
          end loop;
        end if;

        return query
        select expanded.result_name, expanded.result_amount, expanded.result_unit, expanded.result_area
        from public.expand_kasir_recipe_ingredients(
          component_row.id,
          p_multiplier * consumption_component_amount / component_row.yield_quantity,
          '[]'::jsonb,
          array_append(p_path, p_recipe_id),
          p_depth + 1
        ) as expanded;
        continue;
      end if;

      if jsonb_typeof(ingredient_entry) = 'object'
        and ingredient_entry ->> 'type' = 'choice' then
        if recipe_row.is_prep_recipe then
          raise exception 'Racikan batch tidak boleh memiliki pilihan bahan Kasir.';
        end if;
        choice_id := trim(coalesce(ingredient_entry ->> 'id', ''));
        if choice_id = '' or jsonb_typeof(ingredient_entry -> 'options') is distinct from 'array' then
          raise exception 'Pilihan bahan pada resep "%" tidak valid.', recipe_row.name;
        end if;
        if jsonb_array_length(ingredient_entry -> 'options') < 2 then
          raise exception 'Pilihan bahan pada resep "%" tidak valid.', recipe_row.name;
        end if;
        select count(*) into choice_selection_count
        from jsonb_array_elements(p_choices) as selection(value)
        where selection.value ->> 'choice_id' = choice_id;
        if choice_selection_count <> 1 then
          raise exception 'Pilih satu opsi untuk % pada menu "%".',
            coalesce(nullif(trim(ingredient_entry ->> 'name'), ''), 'bahan'),
            recipe_row.name;
        end if;
        select selection.value ->> 'option_id' into selected_option_id
        from jsonb_array_elements(p_choices) as selection(value)
        where selection.value ->> 'choice_id' = choice_id;
        select option.value into selected_choice_option
        from jsonb_array_elements(ingredient_entry -> 'options') as option(value)
        where option.value ->> 'id' = selected_option_id;
        if not found then
          raise exception 'Opsi yang dipilih untuk % pada menu "%" tidak tersedia.',
            coalesce(nullif(trim(ingredient_entry ->> 'name'), ''), 'bahan'),
            recipe_row.name;
        end if;
        ingredient_entry := selected_choice_option;
      end if;

      if jsonb_typeof(ingredient_entry) = 'array' then
        if jsonb_array_length(ingredient_entry) < 3 then
          raise exception 'Format bahan pada resep "%" tidak lengkap.', recipe_row.name;
        end if;
        ingredient_name := trim(coalesce(ingredient_entry ->> 0, ''));
        ingredient_amount := nullif(trim(ingredient_entry ->> 1), '')::numeric;
        ingredient_unit := public.normalize_kasir_recipe_unit(ingredient_entry ->> 2);
        ingredient_area := coalesce(nullif(trim(ingredient_entry ->> 3), ''), 'barista');
      elsif jsonb_typeof(ingredient_entry) = 'object' then
        ingredient_name := trim(coalesce(ingredient_entry ->> 'name', ''));
        ingredient_amount := nullif(trim(ingredient_entry ->> 'amount'), '')::numeric;
        ingredient_unit := public.normalize_kasir_recipe_unit(ingredient_entry ->> 'unit');
        ingredient_area := coalesce(nullif(trim(ingredient_entry ->> 'area'), ''), 'barista');
      else
        raise exception 'Format bahan pada resep "%" tidak valid.', recipe_row.name;
      end if;

      if p_depth = 0 and jsonb_typeof(ingredient_entry) = 'array' then
        for modifier_entry in
          select configured.value
          from jsonb_array_elements(recipe_row.kasir_modifiers) as configured(value)
          where configured.value ->> 'id' = any(selected_modifier_ids)
            and configured.value ->> 'area' = ingredient_area
            and public.normalize_kasir_recipe_name(configured.value ->> 'ingredient_name')
              = public.normalize_kasir_recipe_name(ingredient_name)
        loop
          selected_modifier_id := modifier_entry ->> 'id';
          if selected_modifier_id = any(applied_modifier_ids) then
            raise exception 'Pilih satu opsi takaran saja untuk bahan "%" pada menu "%".',
              ingredient_name, recipe_row.name;
          end if;
          ingredient_amount := nullif(trim(modifier_entry ->> 'amount'), '')::numeric;
          ingredient_unit := public.normalize_kasir_recipe_unit(modifier_entry ->> 'unit');
          if ingredient_amount is null or ingredient_amount <= 0 or ingredient_unit = ''
            or public.convert_kasir_recipe_quantity(
              ingredient_amount,
              ingredient_unit,
              case
                when jsonb_typeof(ingredient_entry) = 'array' then ingredient_entry ->> 2
                else ingredient_entry ->> 'unit'
              end
            ) is null then
            raise exception 'Takaran opsi pada bahan "%" di menu "%" tidak valid.',
              ingredient_name, recipe_row.name;
          end if;
          applied_modifier_ids := array_append(applied_modifier_ids, selected_modifier_id);
        end loop;
      end if;

      if ingredient_name = '' or ingredient_amount is null or ingredient_amount <= 0
        or ingredient_unit = ''
        or ingredient_area not in ('waiter', 'barista', 'kitchen') then
        raise exception 'Bahan pada resep "%" tidak valid.', recipe_row.name;
      end if;

      result_name := ingredient_name;
      result_amount := ingredient_amount * p_multiplier;
      result_unit := ingredient_unit;
      result_area := ingredient_area;
      return next;
    end loop;
    if p_depth = 0
      and cardinality(applied_modifier_ids) <> modifier_selection_count then
      raise exception 'Opsi takaran tidak lagi cocok dengan resep menu "%".', recipe_row.name;
    end if;
  end;
  $$;

  alter function public.expand_kasir_recipe_ingredients(text, numeric, jsonb, text[], integer) owner to postgres;
  revoke all on function public.expand_kasir_recipe_ingredients(text, numeric, jsonb, text[], integer)
    from public, anon, authenticated;

  drop function if exists public.expand_kasir_bundle_ingredients(jsonb, numeric);

  create or replace function public.expand_kasir_bundle_ingredients(
    p_components jsonb,
    p_multiplier numeric,
    p_choices jsonb
  )
  returns table (
    result_name text,
    result_amount numeric,
    result_unit text,
    result_area text
  )
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    component_entry jsonb;
    component_recipe_id text;
    component_quantity numeric;
    component_recipe public.barista_recipes_shared%rowtype;
    component_choices jsonb;
    expanded record;
    component_ids text[] := array[]::text[];
  begin
    if jsonb_typeof(p_components) is distinct from 'array'
      or jsonb_typeof(p_choices) is distinct from 'array'
      or p_multiplier is null or p_multiplier <= 0 then
      raise exception 'Komposisi bundling tidak valid.';
    end if;
    if jsonb_array_length(p_components) not between 2 and 20 then
      raise exception 'Komposisi bundling tidak valid.';
    end if;

    for component_entry in
      select component.value
      from jsonb_array_elements(p_components) as component(value)
    loop
      if jsonb_typeof(component_entry) is distinct from 'object'
        or coalesce(trim(component_entry ->> 'recipe_id'), '') = ''
        or coalesce(component_entry ->> 'quantity', '') !~ '^[1-9][0-9]*$'
        or (component_entry ->> 'quantity')::numeric > 20 then
        raise exception 'Komponen bundling tidak valid.';
      end if;
      component_recipe_id := trim(component_entry ->> 'recipe_id');
      component_quantity := (component_entry ->> 'quantity')::numeric;
      if component_recipe_id = any(component_ids) then
        raise exception 'Menu yang sama tidak boleh tercatat dua kali dalam bundling.';
      end if;
      component_ids := array_append(component_ids, component_recipe_id);

      select * into component_recipe
      from public.barista_recipes_shared as recipe
      where recipe.id = component_recipe_id
        and recipe.is_active
        and not recipe.is_prep_recipe;
      if not found or jsonb_typeof(component_recipe.ingredients) is distinct from 'array' then
        raise exception 'Menu dalam bundling sudah tidak tersedia.';
      end if;
      select coalesce(jsonb_agg(selection.value), '[]'::jsonb)
      into component_choices
      from jsonb_array_elements(p_choices) as selection(value)
      where selection.value ->> 'recipe_id' = component_recipe_id;

      for expanded in
        select *
        from public.expand_kasir_recipe_ingredients(
          component_recipe.id,
          p_multiplier * component_quantity,
          component_choices
        )
      loop
        result_name := expanded.result_name;
        result_amount := expanded.result_amount;
        result_unit := expanded.result_unit;
        result_area := expanded.result_area;
        return next;
      end loop;
    end loop;
  end;
  $$;

  alter function public.expand_kasir_bundle_ingredients(jsonb, numeric, jsonb) owner to postgres;
  revoke all on function public.expand_kasir_bundle_ingredients(jsonb, numeric, jsonb)
    from public, anon, authenticated;

  create or replace function public.expand_kasir_product_ingredients(
    p_is_bundle boolean,
    p_bundle_components jsonb,
    p_recipe_id text,
    p_multiplier numeric,
    p_choices jsonb
  )
  returns table (
    result_name text,
    result_amount numeric,
    result_unit text,
    result_area text
  )
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  begin
    if p_is_bundle then
      return query
      select *
      from public.expand_kasir_bundle_ingredients(
        p_bundle_components,
        p_multiplier,
        p_choices
      );
    else
      if p_recipe_id is null then
        raise exception 'Resep menu tidak tersedia.';
      end if;
      return query
      select *
      from public.expand_kasir_recipe_ingredients(
        p_recipe_id,
        p_multiplier,
        p_choices
      );
    end if;
  end;
  $$;

  alter function public.expand_kasir_product_ingredients(boolean, jsonb, text, numeric, jsonb)
    owner to postgres;
  revoke all on function public.expand_kasir_product_ingredients(boolean, jsonb, text, numeric, jsonb)
    from public, anon, authenticated;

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
    prior_movement_items jsonb;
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
      outlet_id, operational_date, area, items, updated_by, updated_by_name
    ) values (
      public.current_outlet_id(), p_operational_date, p_area, latest_session_items,
      auth.uid(), v_updated_by_name
    )
    on conflict (outlet_id, operational_date, area) do nothing;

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
    elsif latest_session_shift = 'Opening'
      and movement_updated_at <= latest_session_submitted_at then
      prior_movement_items := movement_items;
      select coalesce(jsonb_agg(
        case
          when prior.value is not null then
            jsonb_set(
              jsonb_set(
                session_item.value,
                '{kasir_recipe_out}',
                prior.value -> 'kasir_recipe_out',
                true
              ),
              '{recipe_out_unit}',
              coalesce(prior.value -> 'recipe_out_unit', '""'::jsonb),
              true
            )
          else session_item.value
        end
        order by session_item.ordinality
      ), '[]'::jsonb)
      into movement_items
      from jsonb_array_elements(latest_session_items)
        with ordinality as session_item(value, ordinality)
      left join lateral (
        select old_item.value
        from jsonb_array_elements(prior_movement_items) as old_item(value)
        where public.normalize_kasir_recipe_name(old_item.value ->> 'name')
          = public.normalize_kasir_recipe_name(session_item.value ->> 'name')
          and coalesce(old_item.value ->> 'kasir_recipe_out', '') ~
            '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
          and (old_item.value ->> 'kasir_recipe_out')::numeric > 0
        limit 1
      ) as prior on true;
      movement_items := movement_items || coalesce((
        select jsonb_agg(old_item.value)
        from jsonb_array_elements(prior_movement_items) as old_item(value)
        where coalesce(old_item.value ->> 'kasir_recipe_out', '') ~
          '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
          and (old_item.value ->> 'kasir_recipe_out')::numeric > 0
          and not exists (
            select 1
            from jsonb_array_elements(latest_session_items) as latest_item(value)
            where public.normalize_kasir_recipe_name(latest_item.value ->> 'name')
              = public.normalize_kasir_recipe_name(old_item.value ->> 'name')
          )
      ), '[]'::jsonb);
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
  drop function if exists public.checkout_kasir_order(uuid, text, jsonb);
  drop function if exists public.checkout_kasir_order(uuid, text, text, jsonb);
  drop function if exists public.checkout_kasir_order(uuid, text, text, jsonb, bigint);
  drop function if exists public.checkout_kasir_reservation_order(
    uuid, text, text, jsonb, bigint, numeric, uuid
  );
  drop function if exists public.checkout_kasir_reservation_order(
    uuid, text, text, jsonb, bigint, numeric, uuid, text
  );
  drop function if exists public.checkout_kasir_order(
    uuid, text, text, jsonb, bigint, numeric
  );
  drop function if exists public.checkout_kasir_order(
    uuid, text, text, jsonb, bigint, numeric, text
  );

  create or replace function public.get_kasir_current_shift()
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    shift_row public.kasir_shifts%rowtype;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') then
      raise exception 'Hanya role Kasir atau admin yang dapat melihat shift Kasir.';
    end if;

    select * into shift_row
    from public.kasir_shifts
    where cashier_id = auth.uid()
    order by (ended_at is null) desc, started_at desc
    limit 1;
    if not found then return null; end if;

    return to_jsonb(shift_row) || jsonb_build_object(
      'status', case when shift_row.ended_at is null then 'open' else 'closed' end
    );
  end;
  $$;
  alter function public.get_kasir_current_shift() owner to postgres;
  revoke all on function public.get_kasir_current_shift() from public, anon;
  grant execute on function public.get_kasir_current_shift() to authenticated;

  create or replace function public.start_kasir_shift(
    p_started_at timestamptz default null,
    p_opening_cash numeric default 0,
    p_employee_name text default 'Kasir'
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    shift_row public.kasir_shifts%rowtype;
    latest_shift public.kasir_shifts%rowtype;
    shift_started_at timestamptz := coalesce(p_started_at, now());
    existing_order_count integer;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or auth.uid() is null then
      raise exception 'Hanya role Kasir atau admin yang dapat memulai shift.';
    end if;
    if p_opening_cash is null or p_opening_cash < 0
      or p_opening_cash <> trunc(p_opening_cash) then
      raise exception 'Kas awal harus berupa angka bulat nol atau lebih.';
    end if;
    if shift_started_at > now() + interval '1 minute' then
      raise exception 'Waktu mulai shift tidak valid.';
    end if;

    perform pg_advisory_xact_lock(
      hashtext(auth.uid()::text),
      hashtext('kopinisihub.kasir_shift')
    );

    select * into shift_row
    from public.kasir_shifts
    where cashier_id = auth.uid() and ended_at is null
    for update;
    if found then
      return to_jsonb(shift_row) || jsonb_build_object('status', 'open');
    end if;

    if p_started_at is not null then
      select * into latest_shift
      from public.kasir_shifts
      where cashier_id = auth.uid()
      order by started_at desc
      limit 1;
      if found and latest_shift.ended_at >= p_started_at then
        return to_jsonb(latest_shift) || jsonb_build_object('status', 'closed');
      end if;
    end if;

    select count(*) into existing_order_count
    from public.orders
    where created_by = auth.uid()
      and created_at >= shift_started_at
      and kasir_shift_id is null;

    insert into public.kasir_shifts (
      cashier_id, employee_name, opening_cash, started_at, order_sequence
    ) values (
      auth.uid(),
      coalesce(nullif(trim(p_employee_name), ''), 'Kasir'),
      p_opening_cash,
      shift_started_at,
      existing_order_count
    )
    returning * into shift_row;

    if p_started_at is not null then
      with legacy_shift_orders as (
        select id,
          row_number() over (order by created_at, id)::integer as shift_order_number
        from public.orders
        where created_by = auth.uid()
          and created_at >= shift_started_at
          and kasir_shift_id is null
      )
      update public.orders as order_row
      set kasir_shift_id = shift_row.id,
          display_order_number = legacy_shift_orders.shift_order_number
      from legacy_shift_orders
      where order_row.id = legacy_shift_orders.id;
    end if;

    return to_jsonb(shift_row) || jsonb_build_object('status', 'open');
  end;
  $$;
  alter function public.start_kasir_shift(timestamptz, numeric, text) owner to postgres;
  revoke all on function public.start_kasir_shift(timestamptz, numeric, text) from public, anon;
  grant execute on function public.start_kasir_shift(timestamptz, numeric, text) to authenticated;

  create or replace function public.end_kasir_shift(
    p_shift_id uuid,
    p_closing_cash numeric
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    shift_row public.kasir_shifts%rowtype;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or auth.uid() is null then
      raise exception 'Hanya role Kasir atau admin yang dapat mengakhiri shift.';
    end if;
    if p_shift_id is null or p_closing_cash is null
      or p_closing_cash < 0 or p_closing_cash <> trunc(p_closing_cash) then
      raise exception 'Kas akhir harus berupa angka bulat nol atau lebih.';
    end if;

    perform pg_advisory_xact_lock(
      hashtext(auth.uid()::text),
      hashtext('kopinisihub.kasir_shift')
    );

    update public.kasir_shifts
    set closing_cash = p_closing_cash,
        ended_at = now()
    where id = p_shift_id
      and cashier_id = auth.uid()
      and ended_at is null
    returning * into shift_row;

    if not found then
      select * into shift_row
      from public.kasir_shifts
      where id = p_shift_id and cashier_id = auth.uid();
      if not found then raise exception 'Shift Kasir tidak ditemukan.'; end if;
    end if;

    return to_jsonb(shift_row) || jsonb_build_object(
      'status', case when shift_row.ended_at is null then 'open' else 'closed' end
    );
  end;
  $$;
  alter function public.end_kasir_shift(uuid, numeric) owner to postgres;
  revoke all on function public.end_kasir_shift(uuid, numeric) from public, anon;
  grant execute on function public.end_kasir_shift(uuid, numeric) to authenticated;

    create or replace function public.checkout_kasir_order(
      p_checkout_id uuid,
      p_customer_name text,
      p_order_type text,
      p_items jsonb,
      p_payment_method_id bigint,
      p_cash_received numeric,
      p_promo_code text default null,
      p_preparation_queue_enabled boolean default false
    )
    returns jsonb
    language plpgsql
    security definer
    set search_path = public, pg_temp
    as $$
    declare
      actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
      order_row_id bigint;
      payment_method_title text;
      payment_method_type text;
      existing_order public.orders%rowtype;
      shift_row public.kasir_shifts%rowtype;
      product_row public.products%rowtype;
      recipe_row public.barista_recipes_shared%rowtype;
      requested_item record;
      expanded_ingredient record;
      charge_row record;
      discount_item record;
      order_item_id bigint;
      promo_row public.kasir_promotions%rowtype;
      promo_tier jsonb;
      promo_code_entry text;
      promo_codes text[] := array[]::text[];
      promo_title_combined text;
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
      consumption_item_ids uuid[] := array[]::uuid[];
      consumption_names text[] := array[]::text[];
      consumption_areas text[] := array[]::text[];
      consumption_units text[] := array[]::text[];
      consumption_amounts numeric[] := array[]::numeric[];
      consumption_index integer;
      operational_date date := (now() at time zone 'Asia/Jakarta')::date;
      item_subtotal numeric(14, 2);
      order_subtotal numeric(14, 2) := 0;
      promo_discount_amount numeric(14, 2) := 0;
      promo_current_discount_amount numeric(14, 2) := 0;
      promo_net_subtotal numeric(14, 2) := 0;
      promo_item_discount numeric(14, 2) := 0;
      promo_remaining_discount numeric(14, 2) := 0;
      promo_remaining_subtotal numeric(14, 2) := 0;
      promo_line_gross numeric(14, 2) := 0;
      promo_qualifying_subtotal numeric(14, 2) := 0;
      promo_qualifying_quantity bigint := 0;
      promo_expected_gift_quantity integer := 0;
      promo_selected_gift_quantity integer := 0;
      promo_line_count integer := 0;
      promo_line_index integer := 0;
      promo_tier_minimum numeric(14, 2);
      promo_tier_gift_quantity integer;
      promo_previous_minimum numeric(14, 2) := 0;
      promo_previous_gift_quantity integer := 0;
      promo_code_normalized text := '';
      promo_details jsonb := '{}'::jsonb;
      order_tax numeric(14, 2) := 0;
      order_additional_fee numeric(14, 2) := 0;
      v_recipe_mismatch_count integer := 0;
      recipe_is_usable boolean;
      ingredient_amount_text text;
      charge_amount numeric(14, 2);
      cash_received_amount numeric(14, 2) := 0;
      change_due_amount numeric(14, 2) := 0;
      v_display_order_number integer;
      bundle_component record;
      bundle_component_product public.products%rowtype;
      bundle_components_snapshot jsonb := '[]'::jsonb;
      bundle_component_quantity integer;
    begin
      if actor_role not in ('Kasir', 'admin', 'superadmin') then
        raise exception 'Hanya role Kasir atau admin yang dapat membuat pesanan.';
      end if;
      if p_order_type is null or p_order_type not in ('Dine In', 'Take Away') then
        raise exception 'Jenis pesanan tidak valid.';
      end if;
      if p_customer_name is null
        or char_length(trim(p_customer_name)) = 0
        or char_length(trim(p_customer_name)) > 100 then
        raise exception 'Nama pelanggan wajib diisi dan maksimal 100 karakter.';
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
      if coalesce(trim(p_promo_code), '') <> '' then
        if length(p_promo_code) > 512
          or exists (
            select 1
            from unnest(string_to_array(p_promo_code, ',')) as supplied(code)
            where length(trim(supplied.code)) = 0
              or length(trim(supplied.code)) > 32
          ) then
          raise exception 'Kode Diskon/Promo tidak valid.';
        end if;
        select array_agg(upper(trim(supplied.code)) order by supplied.ordinality)
        into promo_codes
        from unnest(string_to_array(p_promo_code, ',')) with ordinality
          as supplied(code, ordinality);
        if cardinality(promo_codes) > 16
          or cardinality(promo_codes) <> (
            select count(distinct supplied.code)
            from unnest(promo_codes) as supplied(code)
          ) then
          raise exception 'Daftar kode Diskon/Promo tidak valid.';
        end if;
        promo_code_normalized := array_to_string(promo_codes, ', ');
      end if;

      if cardinality(promo_codes) > 0 then
        foreach promo_code_entry in array promo_codes
        loop
          select * into promo_row
          from public.kasir_promotions
          where code = promo_code_entry
            and outlet_id = public.current_outlet_id()
            and is_active
          for share;
          if not found then
            raise exception 'Kode Diskon/Promo "%" tidak ditemukan atau sedang nonaktif.',
              promo_code_entry;
          end if;
          if exists (
            select 1
            from unnest(
              promo_row.qualifying_product_ids || promo_row.reward_product_ids
            ) as configured_product(product_id)
            left join public.products as configured_menu
              on configured_menu.id = configured_product.product_id
            where configured_menu.id is null or not configured_menu.is_active
          ) then
            raise exception 'Pengaturan produk dalam kode Diskon/Promo "%" sudah tidak tersedia.',
              promo_code_entry;
          end if;
          if promo_row.promotion_type = 'discount_category' then
            if not exists (
              select 1
              from public.kasir_menu_groups as menu_group
              where menu_group.outlet_id = public.current_outlet_id()
                and menu_group.name = promo_row.qualifying_menu_group
            ) then
              raise exception 'Kelompok menu dalam Diskon Kategori sudah tidak tersedia.';
            end if;
            if cardinality(promo_row.qualifying_category_ids) <> (
              select count(distinct selected.category_id)
              from unnest(promo_row.qualifying_category_ids) as selected(category_id)
            ) or exists (
              select 1
              from unnest(promo_row.qualifying_category_ids) as selected(category_id)
              left join public.categories as category
                on category.id = selected.category_id
                and category.outlet_id = public.current_outlet_id()
                and category.menu_group = promo_row.qualifying_menu_group
              where category.id is null
            ) then
              raise exception 'Subkategori dalam Diskon Kategori sudah tidak tersedia.';
            end if;
          end if;
        end loop;
      elsif exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        where coalesce(entry.value ->> 'promo_free_quantity', '0') <> '0'
          or (
            jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
            and jsonb_array_length(entry.value -> 'promo_gift_allocations') > 0
          )
      ) then
        raise exception 'Produk hadiah hanya dapat diterapkan bersama kode Diskon/Promo.';
      end if;

      if exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        where jsonb_typeof(entry.value) is distinct from 'object'
          or jsonb_typeof(entry.value -> 'product_id') not in ('number', 'string')
          or jsonb_typeof(entry.value -> 'quantity') is distinct from 'number'
          or (
            entry.value ? 'notes'
            and (
              jsonb_typeof(entry.value -> 'notes') is distinct from 'string'
              or char_length(entry.value ->> 'notes') > 500
            )
          )
          or (
            entry.value ? 'recipe_choices'
            and jsonb_typeof(entry.value -> 'recipe_choices') is distinct from 'array'
          )
          or (
            entry.value ? 'promo_free_quantity'
            and (
              jsonb_typeof(entry.value -> 'promo_free_quantity') is distinct from 'number'
              or coalesce(entry.value ->> 'promo_free_quantity', '') !~ '^(0|[1-9][0-9]*)$'
              or case
                when coalesce(entry.value ->> 'promo_free_quantity', '') ~ '^(0|[1-9][0-9]*)$'
                  then (entry.value ->> 'promo_free_quantity')::numeric > 2147483647
                else true
              end
              or case
                when coalesce(entry.value ->> 'promo_free_quantity', '') ~ '^(0|[1-9][0-9]*)$'
                  and coalesce(entry.value ->> 'quantity', '') ~ '^[1-9][0-9]*$'
                  then (entry.value ->> 'promo_free_quantity')::numeric > (entry.value ->> 'quantity')::numeric
                else false
              end
            )
          )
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
        from jsonb_array_elements(p_items) as entry(value)
        where (
          entry.value ? 'promo_gift_allocations'
          and jsonb_typeof(entry.value -> 'promo_gift_allocations') is distinct from 'array'
        ) or exists (
          select 1
          from jsonb_array_elements(
            case
              when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
                then entry.value -> 'promo_gift_allocations'
              else '[]'::jsonb
            end
          ) as allocation(value)
          where jsonb_typeof(allocation.value) is distinct from 'object'
            or coalesce(allocation.value ->> 'code', '') = ''
            or coalesce(allocation.value ->> 'quantity', '') !~ '^[1-9][0-9]*$'
            or case
              when coalesce(allocation.value ->> 'quantity', '') ~ '^[1-9][0-9]*$'
                then (allocation.value ->> 'quantity')::numeric > 2147483647
              else true
            end
        )
      ) then
        raise exception 'Alokasi produk hadiah tidak valid.';
      end if;

      if exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        cross join lateral jsonb_array_elements(
          case
            when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
              then entry.value -> 'promo_gift_allocations'
            else '[]'::jsonb
          end
        ) as allocation(value)
        where upper(trim(allocation.value ->> 'code')) <> all(promo_codes)
      ) then
        raise exception 'Alokasi hadiah memakai kode Diskon/Promo yang tidak diterapkan.';
      end if;

      if exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        cross join lateral jsonb_array_elements(
          case
            when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
              then entry.value -> 'promo_gift_allocations'
            else '[]'::jsonb
          end
        ) as allocation(value)
        group by entry.value ->> 'cart_item_id', entry.value ->> 'product_id',
          allocation.value ->> 'code'
        having count(*) > 1
      ) then
        raise exception 'Setiap kode hanya boleh memiliki satu alokasi hadiah per item.';
      end if;

      if exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        where coalesce((entry.value ->> 'promo_free_quantity')::integer, 0) <> coalesce((
          select sum((allocation.value ->> 'quantity')::integer)
          from jsonb_array_elements(
            case
              when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
                then entry.value -> 'promo_gift_allocations'
              else '[]'::jsonb
            end
          ) as allocation(value)
        ), 0)
      ) and exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        where jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
      ) then
        raise exception 'Jumlah alokasi hadiah tidak sesuai dengan total produk gratis.';
      end if;
      if not exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        where jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
      ) and cardinality(promo_codes) > 1 and exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        where coalesce((entry.value ->> 'promo_free_quantity')::integer, 0) > 0
      ) then
        raise exception 'Alokasi hadiah per kode diperlukan untuk beberapa promo.';
      end if;

      if exists (
        select 1
        from jsonb_array_elements(p_items) as entry(value)
        cross join lateral jsonb_array_elements(
          case
            when jsonb_typeof(entry.value -> 'recipe_choices') = 'array'
              then entry.value -> 'recipe_choices'
            else '[]'::jsonb
          end
        ) as selection(value)
        where jsonb_typeof(selection.value) is distinct from 'object'
          or (selection.value ? 'choice_id') = (selection.value ? 'modifier_id')
          or (
            selection.value ? 'choice_id'
            and (
              coalesce(selection.value ->> 'choice_id', '') = ''
              or length(selection.value ->> 'choice_id') > 200
              or coalesce(selection.value ->> 'option_id', '') = ''
              or length(selection.value ->> 'option_id') > 200
              or selection.value ? 'modifier_id'
            )
          )
          or (
            selection.value ? 'modifier_id'
            and (
              coalesce(selection.value ->> 'modifier_id', '') = ''
              or length(selection.value ->> 'modifier_id') > 200
              or selection.value ? 'option_id'
            )
          )
      ) then
        raise exception 'Pilihan bahan atau modifier pada detail pesanan tidak valid.';
      end if;

      if exists (
        select 1
        from (
          select (entry.value ->> 'product_id')::bigint as product_id,
                sum((entry.value ->> 'quantity')::numeric) as quantity,
                sum(coalesce((entry.value ->> 'promo_free_quantity')::numeric, 0)) as promo_free_quantity
          from jsonb_array_elements(p_items) as entry(value)
          group by (entry.value ->> 'product_id')::bigint
        ) as requested
        where requested.quantity > 2147483647
          or requested.promo_free_quantity > requested.quantity
          or requested.promo_free_quantity > 2147483647
      ) then
        raise exception 'Jumlah pesanan terlalu besar.';
      end if;

      select * into existing_order
      from public.orders
      where checkout_id = p_checkout_id;
      if found then
        return jsonb_build_object(
          'order_id', existing_order.id,
          'customer_name', existing_order.customer_name,
          'order_type', existing_order.order_type,
          'payment_method_title', existing_order.payment_method_title,
          'cash_received', existing_order.cash_received,
          'change_due', existing_order.change_due,
          'subtotal', existing_order.subtotal,
          'discount_amount', existing_order.discount_amount,
          'tax', existing_order.tax,
          'additional_fee', existing_order.additional_fee,
          'total', existing_order.total,
          'display_order_number', existing_order.display_order_number,
          'recipe_mismatch_count', existing_order.recipe_mismatch_count
        );
      end if;

      if p_payment_method_id is null then
        if cardinality(promo_codes) > 0
          and not exists (
            select 1
            from jsonb_array_elements(p_items) as entry(value)
            join public.products as product_catalog
              on product_catalog.id = (entry.value ->> 'product_id')::bigint
            where greatest(
              0,
              (entry.value ->> 'quantity')::integer
                - coalesce((entry.value ->> 'promo_free_quantity')::integer, 0)
            ) > 0
              and (
                select least(100, coalesce(sum(selected_promo.discount_percentage), 0))
                from public.kasir_promotions as selected_promo
                where selected_promo.code = any(promo_codes)
                  and selected_promo.outlet_id = public.current_outlet_id()
                  and selected_promo.is_active
                  and selected_promo.promotion_type in (
                    'discount_percentage', 'discount_category'
                  )
                  and (
                    selected_promo.promotion_type = 'discount_percentage'
                    or (
                      product_catalog.menu_group = selected_promo.qualifying_menu_group
                      and (
                        cardinality(selected_promo.qualifying_category_ids) = 0
                        or product_catalog.category_id = any(selected_promo.qualifying_category_ids)
                      )
                    )
                  )
              ) < 100
          ) then
            payment_method_title := 'Diskon/Promo';
        else
          raise exception 'Pilih metode pembayaran yang valid.';
        end if;
      else
        if p_payment_method_id <= 0 then
          raise exception 'Pilih metode pembayaran yang valid.';
        end if;
        select
          title,
          coalesce(
            payment_type,
            case when lower(trim(title)) in ('tunai', 'cash') then 'cash' else 'manual' end
          )
        into payment_method_title, payment_method_type
        from public.payment_methods
        where id = p_payment_method_id
          and is_active
        for share;
        if not found then
          raise exception 'Metode pembayaran tidak tersedia. Muat ulang pilihan dan coba lagi.';
        end if;
      end if;

      select * into shift_row
      from public.kasir_shifts
      where cashier_id = auth.uid() and ended_at is null
      for update;
      if actor_role = 'Kasir' and not found then
        raise exception 'Shift Kasir sudah berakhir atau belum dimulai. Muat ulang halaman Kasir.';
      end if;

      select * into existing_order
      from public.orders
      where checkout_id = p_checkout_id;
      if found then
        return jsonb_build_object(
          'order_id', existing_order.id,
          'customer_name', existing_order.customer_name,
          'order_type', existing_order.order_type,
          'payment_method_title', existing_order.payment_method_title,
          'cash_received', existing_order.cash_received,
          'change_due', existing_order.change_due,
          'subtotal', existing_order.subtotal,
          'discount_amount', existing_order.discount_amount,
          'tax', existing_order.tax,
          'additional_fee', existing_order.additional_fee,
          'total', existing_order.total,
          'display_order_number', existing_order.display_order_number,
          'recipe_mismatch_count', existing_order.recipe_mismatch_count
        );
      end if;

      if shift_row.id is not null then
        if shift_row.order_sequence >= 2147483647 then
          raise exception 'Nomor pesanan shift sudah mencapai batas maksimum.';
        end if;
        v_display_order_number := shift_row.order_sequence + 1;
        update public.kasir_shifts
        set order_sequence = v_display_order_number
        where id = shift_row.id;
      end if;

      insert into public.orders (
        checkout_id, kasir_shift_id, display_order_number, customer_name, order_type,
        payment_method_id, payment_method_title, preparation_queue_enabled, created_by
      )
      values (
        p_checkout_id, shift_row.id, v_display_order_number, trim(p_customer_name), p_order_type,
        p_payment_method_id, payment_method_title,
        coalesce(p_preparation_queue_enabled, false), auth.uid()
      )
      on conflict (checkout_id) do nothing
      returning id into order_row_id;

      if order_row_id is null then
        select * into existing_order
        from public.orders
        where checkout_id = p_checkout_id;
        return jsonb_build_object(
          'order_id', existing_order.id,
          'customer_name', existing_order.customer_name,
          'order_type', existing_order.order_type,
          'payment_method_title', existing_order.payment_method_title,
          'cash_received', existing_order.cash_received,
          'change_due', existing_order.change_due,
          'subtotal', existing_order.subtotal,
          'discount_amount', existing_order.discount_amount,
          'tax', existing_order.tax,
          'additional_fee', existing_order.additional_fee,
          'total', existing_order.total,
          'display_order_number', existing_order.display_order_number,
          'recipe_mismatch_count', existing_order.recipe_mismatch_count
        );
      end if;

      perform product.id
      from public.products as product
      where product.id in (
        select (entry.value ->> 'product_id')::bigint
        from jsonb_array_elements(p_items) as entry(value)
      )
      or exists (
        select 1
        from public.products as requested
        where requested.id in (
          select (entry.value ->> 'product_id')::bigint
          from jsonb_array_elements(p_items) as entry(value)
        )
          and nullif(trim(requested.variant_group_name), '') is not null
          and product.recipe_area = requested.recipe_area
          and lower(trim(product.variant_group_name))
            = lower(trim(requested.variant_group_name))
      )
      or product.id in (
        select component_product.id
        from public.products as bundle_product
        cross join lateral jsonb_array_elements(bundle_product.bundle_components) as component(value)
        join public.barista_recipes_shared as component_recipe
          on component_recipe.id = component.value ->> 'recipe_id'
          and component_recipe.is_active
          and not component_recipe.is_prep_recipe
        join public.products as component_product
          on component_product.shared_recipe_id = component_recipe.id
          and component_product.recipe_area = component_recipe.recipe_area
        where bundle_product.id in (
          select (entry.value ->> 'product_id')::bigint
          from jsonb_array_elements(p_items) as entry(value)
        )
          and bundle_product.is_bundle
      )
      order by product.id
      for update;

      for requested_item in
        select (entry.value ->> 'product_id')::bigint as product_id,
              trim(coalesce(entry.value ->> 'notes', '')) as notes,
              coalesce(entry.value -> 'recipe_choices', '[]'::jsonb) as recipe_choices,
              sum((entry.value ->> 'quantity')::numeric)::integer as quantity,
              sum(coalesce((entry.value ->> 'promo_free_quantity')::numeric, 0))::integer as promo_free_quantity
        from jsonb_array_elements(p_items) as entry(value)
        group by (entry.value ->> 'product_id')::bigint,
                trim(coalesce(entry.value ->> 'notes', '')),
                coalesce(entry.value -> 'recipe_choices', '[]'::jsonb)
        order by (entry.value ->> 'product_id')::bigint,
                trim(coalesce(entry.value ->> 'notes', '')),
                coalesce(entry.value -> 'recipe_choices', '[]'::jsonb)
      loop
        select * into product_row
        from public.products
        where id = requested_item.product_id
        for update;

        if not found then
          raise exception 'Produk ID % tidak ditemukan.', requested_item.product_id;
        end if;
        if not product_row.is_active then
          raise exception 'Menu "%" sudah tidak aktif di Kasir.', product_row.name;
        end if;
        if not product_row.is_bundle then
          if product_row.variant_group_is_sold_out then
            raise exception 'Grup varian "%" sedang Sold Out.', product_row.variant_group_name;
          end if;
          if product_row.is_sold_out then
            raise exception 'Menu "%" sedang Sold Out.', product_row.name;
          end if;
          if product_row.menu_stock_limit > 0
            and product_row.menu_stock_remaining < requested_item.quantity then
            raise exception 'Stok menu "%" tidak cukup. Tersedia %, dipesan %.',
              product_row.name, product_row.menu_stock_remaining, requested_item.quantity;
          end if;
          if product_row.variant_stock_limit > 0
            and product_row.variant_stock_remaining < requested_item.quantity then
            raise exception 'Stok varian "%" tidak cukup. Tersedia %, dipesan %.',
              product_row.name, product_row.variant_stock_remaining, requested_item.quantity;
          end if;
        end if;
        if product_row.price <= 0 then
          raise exception 'Harga menu "%" belum diatur. Atur harga di tabel products sebelum checkout.',
            product_row.name;
        end if;

        bundle_components_snapshot := '[]'::jsonb;
        recipe_is_usable := true;
        if product_row.is_bundle then
          if jsonb_array_length(product_row.bundle_components) not between 2 and 20
            or exists (
              select 1
              from jsonb_array_elements(product_row.bundle_components) as component(value)
              where jsonb_typeof(component.value) is distinct from 'object'
                or coalesce(trim(component.value ->> 'recipe_id'), '') = ''
                or coalesce(component.value ->> 'quantity', '') !~ '^[1-9][0-9]*$'
                or (component.value ->> 'quantity')::numeric > 20
            ) then
            raise exception 'Komposisi bundling "%" tidak valid.', product_row.name;
          end if;
          select count(*) into recipe_match_count
          from jsonb_array_elements(product_row.bundle_components) as component(value)
          join public.barista_recipes_shared as recipe
            on recipe.id = component.value ->> 'recipe_id'
            and recipe.is_active
            and not recipe.is_prep_recipe
          join public.products as component_product
            on component_product.shared_recipe_id = recipe.id
            and component_product.recipe_area = recipe.recipe_area
            and component_product.is_active;
          if recipe_match_count <> jsonb_array_length(product_row.bundle_components) then
            raise exception 'Salah satu menu dalam bundling "%" sudah tidak tersedia.', product_row.name;
          end if;

          for bundle_component in
            select
              recipe.id as recipe_id,
              recipe.name as recipe_name,
              recipe.recipe_area,
              (component.value ->> 'quantity')::integer as quantity,
              component_product.id as component_product_id
            from jsonb_array_elements(product_row.bundle_components) as component(value)
            join public.barista_recipes_shared as recipe
              on recipe.id = component.value ->> 'recipe_id'
              and recipe.is_active
              and not recipe.is_prep_recipe
            join public.products as component_product
              on component_product.shared_recipe_id = recipe.id
              and component_product.recipe_area = recipe.recipe_area
              and component_product.is_active
            order by component_product.id
          loop
            select * into bundle_component_product
            from public.products
            where id = bundle_component.component_product_id
            for update;
            if bundle_component_product.is_sold_out
              or bundle_component_product.variant_group_is_sold_out then
              raise exception 'Menu "%" di bundling "%" sedang Sold Out.',
                bundle_component.recipe_name, product_row.name;
            end if;
            bundle_component_quantity :=
              requested_item.quantity * bundle_component.quantity;
            if bundle_component_product.menu_stock_limit > 0
              and bundle_component_product.menu_stock_remaining < bundle_component_quantity then
              raise exception 'Stok menu "%" tidak cukup untuk bundling "%".',
                bundle_component.recipe_name, product_row.name;
            end if;
            if bundle_component_product.variant_stock_limit > 0
              and bundle_component_product.variant_stock_remaining < bundle_component_quantity then
              raise exception 'Stok varian "%" tidak cukup untuk bundling "%".',
                bundle_component.recipe_name, product_row.name;
            end if;
            if bundle_component_product.menu_stock_limit > 0 then
              if nullif(trim(bundle_component_product.variant_group_name), '') is not null then
                update public.products
                set menu_stock_remaining = menu_stock_remaining - bundle_component_quantity,
                    updated_at = now()
                where recipe_area = bundle_component_product.recipe_area
                  and lower(trim(variant_group_name))
                    = lower(trim(bundle_component_product.variant_group_name));
              else
                update public.products
                set menu_stock_remaining = menu_stock_remaining - bundle_component_quantity,
                    updated_at = now()
                where id = bundle_component_product.id;
              end if;
            end if;
            if bundle_component_product.variant_stock_limit > 0 then
              update public.products
              set variant_stock_remaining = variant_stock_remaining - bundle_component_quantity,
                  updated_at = now()
              where id = bundle_component_product.id;
            end if;
            bundle_components_snapshot := bundle_components_snapshot || jsonb_build_array(
              jsonb_build_object(
                'recipe_id', bundle_component.recipe_id,
                'name', bundle_component.recipe_name,
                'recipe_area', bundle_component.recipe_area,
                'quantity', bundle_component.quantity,
                'recipe_choices', coalesce((
                  select jsonb_agg(selection.value)
                  from jsonb_array_elements(requested_item.recipe_choices) as selection(value)
                  where selection.value ->> 'recipe_id' = bundle_component.recipe_id
                ), '[]'::jsonb)
              )
            );
          end loop;
        else
          select count(*) into recipe_match_count
          from public.barista_recipes_shared
          where is_active
            and not is_prep_recipe
            and recipe_area = product_row.recipe_area
            and (
              (
                product_row.shared_recipe_id is not null
                and id = product_row.shared_recipe_id
              )
              or (
                product_row.shared_recipe_id is null
                and public.normalize_kasir_recipe_name(name)
                  = public.normalize_kasir_recipe_name(product_row.name)
              )
            );
          if recipe_match_count <> 1 then
            recipe_is_usable := false;
            v_recipe_mismatch_count := v_recipe_mismatch_count + 1;
          else
            select * into recipe_row
            from public.barista_recipes_shared
            where is_active
              and not is_prep_recipe
              and recipe_area = product_row.recipe_area
              and (
                (
                  product_row.shared_recipe_id is not null
                  and id = product_row.shared_recipe_id
                )
                or (
                  product_row.shared_recipe_id is null
                  and public.normalize_kasir_recipe_name(name)
                    = public.normalize_kasir_recipe_name(product_row.name)
                )
              )
            limit 1;
            if jsonb_typeof(recipe_row.ingredients) is distinct from 'array' then
              recipe_is_usable := false;
              v_recipe_mismatch_count := v_recipe_mismatch_count + 1;
            end if;
          end if;
        end if;

        item_subtotal := product_row.price * requested_item.quantity;
        order_subtotal := order_subtotal + item_subtotal;
        promo_item_discount := product_row.price * requested_item.promo_free_quantity;
        promo_discount_amount := promo_discount_amount + promo_item_discount;
        item_subtotal := item_subtotal - promo_item_discount;

        insert into public.order_items (
          order_id, product_id, product_name, quantity, price, subtotal, discount_amount,
          promo_free_quantity, notes, recipe_choices, bundle_components, stock_reserved,
          variant_stock_reserved, stock_group_name
        ) values (
          order_row_id, product_row.id, product_row.name, requested_item.quantity,
          product_row.price, item_subtotal, promo_item_discount,
          requested_item.promo_free_quantity, requested_item.notes,
          requested_item.recipe_choices,
          bundle_components_snapshot,
          product_row.menu_stock_limit > 0,
          product_row.variant_stock_limit > 0,
          coalesce(nullif(trim(product_row.variant_group_name), ''), '')
        )
        returning id into order_item_id;

        if product_row.menu_stock_limit > 0 then
          if nullif(trim(product_row.variant_group_name), '') is not null then
            update public.products
            set menu_stock_remaining = menu_stock_remaining - requested_item.quantity,
                updated_at = now()
            where recipe_area = product_row.recipe_area
              and lower(trim(variant_group_name))
                = lower(trim(product_row.variant_group_name));
          else
            update public.products
            set menu_stock_remaining = menu_stock_remaining - requested_item.quantity,
                updated_at = now()
            where id = product_row.id;
          end if;
        end if;
        if product_row.variant_stock_limit > 0 then
          update public.products
          set variant_stock_remaining = variant_stock_remaining - requested_item.quantity,
              updated_at = now()
          where id = product_row.id;
        end if;

        if not recipe_is_usable then
          if jsonb_array_length(requested_item.recipe_choices) > 0 then
            raise exception 'Opsi bahan tidak cocok dengan resep menu "%".', product_row.name;
          end if;
          continue;
        end if;

        consumption_item_ids := array[]::uuid[];
        consumption_names := array[]::text[];
        consumption_areas := array[]::text[];
        consumption_units := array[]::text[];
        consumption_amounts := array[]::numeric[];

        for expanded_ingredient in
          select *
          from public.expand_kasir_product_ingredients(
            product_row.is_bundle,
            product_row.bundle_components,
            recipe_row.id,
            requested_item.quantity,
            requested_item.recipe_choices
          )
        loop
          ingredient_name := expanded_ingredient.result_name;
          ingredient_amount := expanded_ingredient.result_amount;
          source_unit := expanded_ingredient.result_unit;
          ingredient_area := expanded_ingredient.result_area;

          inventory_name := public.kasir_recipe_inventory_name(ingredient_name);
          select id, name, unit
          into inventory_item_id, inventory_name, target_unit
          from public.inventory_catalog_items
          where area = ingredient_area
            and public.normalize_kasir_recipe_name(name)
              = public.normalize_kasir_recipe_name(inventory_name)
          limit 1;
          if not found then
            select id, name, unit
            into inventory_item_id, inventory_name, target_unit
            from public.inventory_catalog_items
            where area = ingredient_area
              and public.normalize_kasir_recipe_name(name)
                = public.normalize_kasir_recipe_name(ingredient_name)
            limit 1;
          end if;
          if not found then
            v_recipe_mismatch_count := v_recipe_mismatch_count + 1;
            continue;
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
            ingredient_amount,
            source_unit,
            target_unit
          );
          if consumption_amount is null then
            v_recipe_mismatch_count := v_recipe_mismatch_count + 1;
            continue;
          end if;
          consumption_index := array_position(consumption_item_ids, inventory_item_id);
          if consumption_index is null then
            consumption_item_ids := array_append(consumption_item_ids, inventory_item_id);
            consumption_names := array_append(consumption_names, inventory_name);
            consumption_areas := array_append(consumption_areas, ingredient_area);
            consumption_units := array_append(consumption_units, target_unit);
            consumption_amounts := array_append(consumption_amounts, consumption_amount);
          else
            consumption_amounts[consumption_index] :=
              consumption_amounts[consumption_index] + consumption_amount;
          end if;
        end loop;

        if array_length(consumption_item_ids, 1) is not null then
          for consumption_index in 1..array_length(consumption_item_ids, 1) loop
            target_unit := consumption_units[consumption_index];
            if target_unit in ('g', 'ml', 'pcs') then
              consumption_amount := round(
                consumption_amounts[consumption_index] / requested_item.quantity,
                0
              ) * requested_item.quantity;
              if consumption_amount <= 0 then
                continue;
              end if;
            else
              consumption_amount := round(consumption_amounts[consumption_index], 6);
              if consumption_amount <= 0 then
                raise exception 'Takaran bahan "%" lebih kecil dari presisi pencatatan inventory.',
                  consumption_names[consumption_index];
              end if;
            end if;

            perform public.apply_kasir_recipe_out(
              operational_date,
              consumption_areas[consumption_index],
              consumption_item_ids[consumption_index],
              consumption_amount,
              target_unit
            );
            insert into public.kasir_order_recipe_consumptions (
              order_id, order_item_id, area, inventory_item_id,
              inventory_name, quantity, unit
            ) values (
              order_row_id, order_item_id, consumption_areas[consumption_index],
              consumption_item_ids[consumption_index], consumption_names[consumption_index],
              consumption_amount, target_unit
            );
          end loop;
        end if;

      end loop;

      update public.orders
      set recipe_mismatch_count = v_recipe_mismatch_count
      where id = order_row_id;

      if cardinality(promo_codes) > 0 then
        foreach promo_code_entry in array promo_codes
        loop
          select * into promo_row
          from public.kasir_promotions
          where code = promo_code_entry
            and outlet_id = public.current_outlet_id()
            and is_active;

          promo_current_discount_amount := 0;
          promo_qualifying_subtotal := 0;
          promo_qualifying_quantity := 0;
          promo_expected_gift_quantity := 0;
          promo_selected_gift_quantity := 0;
          promo_previous_minimum := 0;
          promo_previous_gift_quantity := 0;

          if promo_row.promotion_type in ('discount_percentage', 'discount_category') then
            if exists (
              select 1
              from jsonb_array_elements(p_items) as entry(value)
              cross join lateral jsonb_array_elements(
                case
                  when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
                    then entry.value -> 'promo_gift_allocations'
                  else '[]'::jsonb
                end
              ) as allocation(value)
              where upper(trim(allocation.value ->> 'code')) = promo_code_entry
            ) or (
              cardinality(promo_codes) = 1
              and not exists (
                select 1
                from jsonb_array_elements(p_items) as entry(value)
                where jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
              )
              and exists (
                select 1
                from public.order_items
                where order_id = order_row_id
                  and promo_free_quantity > 0
              )
            ) then
              raise exception 'Kode diskon "%" tidak menerima pilihan produk gratis.',
                promo_code_entry;
            end if;

            for discount_item in
              select
                order_item.id,
                order_item.price * greatest(
                  order_item.quantity - order_item.promo_free_quantity, 0
                ) as paid_subtotal,
                order_item.price * order_item.promo_free_quantity as gift_discount,
                greatest(
                  order_item.discount_amount
                    - order_item.price * order_item.promo_free_quantity,
                  0
                ) as prior_percentage_discount
              from public.order_items as order_item
              left join public.products as product_catalog
                on product_catalog.id = order_item.product_id
              where order_item.order_id = order_row_id
                and order_item.quantity > order_item.promo_free_quantity
                and (
                  promo_row.promotion_type = 'discount_percentage'
                  or (
                    product_catalog.menu_group = promo_row.qualifying_menu_group
                    and (
                      cardinality(promo_row.qualifying_category_ids) = 0
                      or product_catalog.category_id = any(promo_row.qualifying_category_ids)
                    )
                  )
                )
              order by order_item.id
            loop
              promo_qualifying_subtotal :=
                promo_qualifying_subtotal + discount_item.paid_subtotal;
              promo_item_discount := least(
                round(discount_item.paid_subtotal * promo_row.discount_percentage / 100, 0),
                greatest(
                  discount_item.paid_subtotal - discount_item.prior_percentage_discount,
                  0
                )
              );
              if promo_item_discount > 0 then
                update public.order_items
                set discount_amount = discount_amount + promo_item_discount,
                    subtotal = subtotal - promo_item_discount
                where id = discount_item.id;
                promo_current_discount_amount :=
                  promo_current_discount_amount + promo_item_discount;
              end if;
            end loop;
            if promo_qualifying_subtotal <= 0 then
              raise exception 'Keranjang belum memenuhi syarat kode Diskon/Promo "%".',
                promo_code_entry;
            end if;
          else
            if exists (
              select 1
              from jsonb_array_elements(p_items) as entry(value)
              cross join lateral jsonb_array_elements(
                case
                  when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
                    then entry.value -> 'promo_gift_allocations'
                  else '[]'::jsonb
                end
              ) as allocation(value)
              where upper(trim(allocation.value ->> 'code')) = promo_code_entry
                and not (
                  ((entry.value ->> 'product_id')::bigint)
                    = any(promo_row.reward_product_ids)
                )
            ) or (
              cardinality(promo_codes) = 1
              and not exists (
                select 1
                from jsonb_array_elements(p_items) as entry(value)
                where jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
              )
              and exists (
                select 1
                from public.order_items
                where order_id = order_row_id
                  and promo_free_quantity > 0
                  and not (product_id = any(promo_row.reward_product_ids))
              )
            ) then
              raise exception 'Produk hadiah untuk kode "%" tidak termasuk dalam daftar promo.',
                promo_code_entry;
            end if;

            if not exists (
              select 1
              from jsonb_array_elements(p_items) as entry(value)
              where jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
            ) and cardinality(promo_codes) = 1 then
              select coalesce(sum(promo_free_quantity), 0)::integer
              into promo_selected_gift_quantity
              from public.order_items
              where order_id = order_row_id;
            else
              select coalesce(sum((allocation.value ->> 'quantity')::integer), 0)::integer
              into promo_selected_gift_quantity
              from jsonb_array_elements(p_items) as entry(value)
              cross join lateral jsonb_array_elements(
                case
                  when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
                    then entry.value -> 'promo_gift_allocations'
                  else '[]'::jsonb
                end
              ) as allocation(value)
              where upper(trim(allocation.value ->> 'code')) = promo_code_entry;
            end if;

            if promo_row.promotion_type = 'buy_x_get_y' then
              select coalesce(sum(quantity - promo_free_quantity), 0)
              into promo_qualifying_quantity
              from public.order_items
              where order_id = order_row_id
                and product_id = any(promo_row.qualifying_product_ids);
              promo_expected_gift_quantity :=
                floor(promo_qualifying_quantity::numeric / promo_row.buy_quantity)
                * promo_row.reward_quantity;
            elsif promo_row.promotion_type = 'minimum_spend_gifts' then
              select coalesce(sum(price * (quantity - promo_free_quantity)), 0)
              into promo_qualifying_subtotal
              from public.order_items
              where order_id = order_row_id
                and (
                  cardinality(promo_row.qualifying_product_ids) = 0
                  or product_id = any(promo_row.qualifying_product_ids)
                );

              if jsonb_array_length(promo_row.spend_tiers) = 0 then
                raise exception 'Aturan tingkat minimal belanja promo tidak valid.';
              end if;
              for promo_tier in
                select value
                from jsonb_array_elements(promo_row.spend_tiers)
              loop
                if jsonb_typeof(promo_tier) is distinct from 'object'
                  or coalesce(promo_tier ->> 'minimum_spend', '') !~ '^[1-9][0-9]*([.][0-9]{1,2})?$'
                  or coalesce(promo_tier ->> 'gift_quantity', '') !~ '^[1-9][0-9]*$'
                  or (promo_tier ->> 'gift_quantity')::numeric > 2147483647 then
                  raise exception 'Konfigurasi tingkat minimal belanja promo tidak valid.';
                end if;
                promo_tier_minimum := (promo_tier ->> 'minimum_spend')::numeric;
                promo_tier_gift_quantity := (promo_tier ->> 'gift_quantity')::integer;
                if promo_tier_minimum <= promo_previous_minimum
                  or promo_tier_gift_quantity < promo_previous_gift_quantity then
                  raise exception 'Tingkat minimal belanja promo harus berurutan dan jumlah hadiah tidak boleh berkurang.';
                end if;
                promo_previous_minimum := promo_tier_minimum;
                promo_previous_gift_quantity := promo_tier_gift_quantity;
                if promo_qualifying_subtotal >= promo_tier_minimum then
                  promo_expected_gift_quantity := promo_tier_gift_quantity;
                end if;
              end loop;
            else
              raise exception 'Jenis Diskon/Promo tidak valid.';
            end if;

            if promo_expected_gift_quantity <= 0 then
              raise exception 'Keranjang belum memenuhi syarat kode Diskon/Promo "%".',
                promo_code_entry;
            end if;
            if promo_selected_gift_quantity <> promo_expected_gift_quantity then
              raise exception 'Pilih tepat % produk hadiah untuk kode Diskon/Promo ini.',
                promo_expected_gift_quantity;
            end if;

            select coalesce(sum(order_item.price * gifts.quantity), 0)
            into promo_current_discount_amount
            from (
              select
                (entry.value ->> 'product_id')::bigint as product_id,
                sum((allocation.value ->> 'quantity')::integer) as quantity
              from jsonb_array_elements(p_items) as entry(value)
              cross join lateral jsonb_array_elements(
                case
                  when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
                    then entry.value -> 'promo_gift_allocations'
                  else '[]'::jsonb
                end
              ) as allocation(value)
              where upper(trim(allocation.value ->> 'code')) = promo_code_entry
              group by (entry.value ->> 'product_id')::bigint
            ) as gifts
            join (
              select product_id, max(price) as price
              from public.order_items
              where order_id = order_row_id
              group by product_id
            ) as order_item on order_item.product_id = gifts.product_id;

            if not exists (
              select 1
              from jsonb_array_elements(p_items) as entry(value)
              where jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
            ) and cardinality(promo_codes) = 1 then
              select coalesce(sum(price * promo_free_quantity), 0)
              into promo_current_discount_amount
              from public.order_items
              where order_id = order_row_id;
            end if;
            if promo_current_discount_amount <= 0 then
              raise exception 'Nilai produk hadiah harus lebih dari Rp0.';
            end if;
          end if;

          if promo_current_discount_amount < 0
            or promo_current_discount_amount > order_subtotal then
            raise exception 'Nominal Diskon/Promo tidak valid.';
          end if;
          promo_details := jsonb_build_object(
            'discount_percentage', case
              when promo_row.promotion_type in ('discount_percentage', 'discount_category')
                then promo_row.discount_percentage
              else null
            end,
            'qualifying_subtotal', promo_qualifying_subtotal,
            'qualifying_menu_group', case
              when promo_row.promotion_type = 'discount_category'
                then promo_row.qualifying_menu_group
              else null
            end,
            'qualifying_category_ids', case
              when promo_row.promotion_type = 'discount_category'
                then to_jsonb(promo_row.qualifying_category_ids)
              else '[]'::jsonb
            end,
            'gift_quantity', promo_selected_gift_quantity,
            'gift_items', case
              when not exists (
                select 1
                from jsonb_array_elements(p_items) as entry(value)
                where jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
              ) and cardinality(promo_codes) = 1 then coalesce((
                select jsonb_agg(jsonb_build_object(
                  'product_id', product_id,
                  'product_name', product_name,
                  'quantity', promo_free_quantity,
                  'discount_amount', discount_amount
                ))
                from public.order_items
                where order_id = order_row_id
                  and promo_free_quantity > 0
              ), '[]'::jsonb)
              else coalesce((
              select jsonb_agg(jsonb_build_object(
                'product_id', gifts.product_id,
                'product_name', product_catalog.name,
                'quantity', gifts.quantity,
                'discount_amount', order_item.price * gifts.quantity
              ) order by gifts.product_id)
              from (
                select
                  (entry.value ->> 'product_id')::bigint as product_id,
                  sum((allocation.value ->> 'quantity')::integer) as quantity
                from jsonb_array_elements(p_items) as entry(value)
                cross join lateral jsonb_array_elements(
                  case
                    when jsonb_typeof(entry.value -> 'promo_gift_allocations') = 'array'
                      then entry.value -> 'promo_gift_allocations'
                    else '[]'::jsonb
                  end
                ) as allocation(value)
                where upper(trim(allocation.value ->> 'code')) = promo_code_entry
                group by (entry.value ->> 'product_id')::bigint
              ) as gifts
              join public.products as product_catalog on product_catalog.id = gifts.product_id
              join (
                select product_id, max(price) as price
                from public.order_items
                where order_id = order_row_id
                group by product_id
              ) as order_item on order_item.product_id = gifts.product_id
              ), '[]'::jsonb)
            end
          );
          insert into public.order_promotions (
            order_id, promotion_id, code, title, promotion_type, discount_amount, details
          ) values (
            order_row_id, promo_row.id, promo_row.code, promo_row.title,
            promo_row.promotion_type, promo_current_discount_amount, promo_details
          );
        end loop;
        select coalesce(sum(discount_amount), 0)
        into promo_discount_amount
        from public.order_items
        where order_id = order_row_id;
        if promo_discount_amount > order_subtotal then
          raise exception 'Total Diskon/Promo melebihi subtotal pesanan.';
        end if;
      end if;

      promo_net_subtotal := order_subtotal - promo_discount_amount;
      if cardinality(promo_codes) > 0 then
        select string_agg(promotion.title, ', ' order by array_position(promo_codes, promotion.code))
        into promo_title_combined
        from public.kasir_promotions as promotion
        where promotion.code = any(promo_codes)
          and promotion.outlet_id = public.current_outlet_id();
      end if;

      for charge_row in
        select id, charge_type, title, percentage
        from public.kasir_charges
        where is_active
        order by charge_type, sort_order, id
      loop
        charge_amount := round(promo_net_subtotal * charge_row.percentage / 100, 0);
        if charge_row.charge_type = 'tax' then
          order_tax := order_tax + charge_amount;
        else
          order_additional_fee := order_additional_fee + charge_amount;
        end if;

        insert into public.order_charges (
          order_id, charge_id, charge_type, charge_title, percentage, amount
        ) values (
          order_row_id, charge_row.id, charge_row.charge_type, charge_row.title,
          charge_row.percentage, charge_amount
        );
      end loop;

      if payment_method_type = 'cash' then
        if p_cash_received is null
          or p_cash_received < promo_net_subtotal + order_tax + order_additional_fee
          or p_cash_received > 999999999999.99
          or p_cash_received <> trunc(p_cash_received) then
          raise exception 'Nominal tunai harus berupa angka bulat dan tidak boleh kurang dari total pesanan.';
        end if;
        cash_received_amount := p_cash_received;
        change_due_amount := p_cash_received
          - promo_net_subtotal - order_tax - order_additional_fee;
      elsif p_cash_received is not null and p_cash_received <> 0 then
        raise exception 'Nominal uang tunai hanya boleh diisi untuk metode Tunai.';
      end if;

      update public.orders
      set subtotal = order_subtotal,
          discount_amount = promo_discount_amount,
          tax = order_tax,
          additional_fee = order_additional_fee,
          cash_received = cash_received_amount,
          change_due = change_due_amount,
          total = promo_net_subtotal + order_tax + order_additional_fee
      where id = order_row_id;

      return jsonb_build_object(
        'order_id', order_row_id,
        'customer_name', trim(p_customer_name),
        'order_type', p_order_type,
        'payment_method_title', payment_method_title,
        'created_at', now(),
        'cash_received', cash_received_amount,
        'change_due', change_due_amount,
        'subtotal', order_subtotal,
        'discount_amount', promo_discount_amount,
        'promo_code', nullif(promo_code_normalized, ''),
        'promo_title', promo_title_combined,
        'tax', order_tax,
        'additional_fee', order_additional_fee,
        'total', promo_net_subtotal + order_tax + order_additional_fee,
        'display_order_number', v_display_order_number,
        'recipe_mismatch_count', v_recipe_mismatch_count
      );
    end;
    $$;

    alter function public.checkout_kasir_order(
      uuid, text, text, jsonb, bigint, numeric, text, boolean
    ) owner to postgres;
    revoke all on function public.checkout_kasir_order(
      uuid, text, text, jsonb, bigint, numeric, text, boolean
    ) from public, anon;
    grant execute on function public.checkout_kasir_order(
      uuid, text, text, jsonb, bigint, numeric, text, boolean
    ) to authenticated;

  create or replace function public.refund_kasir_order_items(
    p_order_id bigint,
    p_items jsonb
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    order_row public.orders%rowtype;
    order_item public.order_items%rowtype;
    item_request jsonb;
    item_id bigint;
    item_reason text;
    refund_quantity integer;
    already_refunded integer;
    already_refunded_amount numeric(14, 2);
    already_deposit_refunded_amount numeric(14, 2);
    refund_line_amount numeric(14, 2);
    refund_deposit_amount numeric(14, 2);
    total_amount numeric(14, 2) := 0;
    total_deposit_credit_restored numeric(14, 2) := 0;
    refunded_ids bigint[] := array[]::bigint[];
    result_items jsonb := '[]'::jsonb;
    consumption record;
    refund_consumption_amount numeric;
    movement_items jsonb;
    movement_item jsonb;
    current_out numeric;
    current_recipe_out numeric;
    item_index integer;
    movement_item_found boolean;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') then
      raise exception 'Hanya Kasir atau Admin yang dapat melakukan refund.';
    end if;
    if p_order_id is null or p_order_id <= 0 then
      raise exception 'ID transaksi tidak valid.';
    end if;
    if jsonb_typeof(p_items) is distinct from 'array' then
      raise exception 'Pesanan atau pilihan item refund tidak valid.';
    end if;
    if jsonb_array_length(p_items) = 0 then
      raise exception 'Pilihan item refund masih kosong.';
    end if;

    select * into order_row
    from public.orders
    where id = p_order_id
    for update;
    if not found then
      raise exception 'Transaksi tidak ditemukan.';
    end if;

    for item_request in
      select value
      from jsonb_array_elements(p_items) as request(value)
    loop
      if coalesce(item_request ->> 'item_id', '') !~ '^[1-9][0-9]*$'
        or coalesce(item_request ->> 'quantity', '') !~ '^[1-9][0-9]*$'
        or jsonb_typeof(item_request -> 'reason') is distinct from 'string' then
        raise exception 'Pilihan item refund tidak valid.';
      end if;
      item_id := (item_request ->> 'item_id')::bigint;
      item_reason := trim(coalesce(item_request ->> 'reason', ''));
      refund_quantity := (item_request ->> 'quantity')::integer;
      if item_reason = '' or length(item_reason) > 500 then
        raise exception 'Alasan refund wajib diisi dan maksimal 500 karakter.';
      end if;
      if item_id = any(refunded_ids) then
        raise exception 'Item yang sama tidak boleh dipilih lebih dari sekali.';
      end if;
      refunded_ids := array_append(refunded_ids, item_id);

      select * into order_item
      from public.order_items
      where id = item_id and order_id = p_order_id
      for update;
      if not found then
        raise exception 'Item pesanan tidak ditemukan.';
      end if;

      select coalesce(sum(refund_row.quantity), 0)::integer
      into already_refunded
      from public.order_item_refunds as refund_row
      where refund_row.order_item_id = item_id;
      if refund_quantity > order_item.quantity - already_refunded then
        raise exception 'Jumlah refund melebihi sisa item yang dapat direfund.';
      end if;

      for consumption in
        select area, inventory_item_id, inventory_name,
              sum(quantity) as quantity, min(unit) as unit, max(unit) as max_unit
        from public.kasir_order_recipe_consumptions
        where order_item_id = item_id
        group by area, inventory_item_id, inventory_name
        order by area, inventory_item_id
      loop
        if consumption.unit <> consumption.max_unit then
          raise exception 'Satuan pemakaian bahan % tidak konsisten; refund dibatalkan.',
            consumption.inventory_name;
        end if;

        refund_consumption_amount :=
          round(
            consumption.quantity * (already_refunded + refund_quantity)::numeric
              / order_item.quantity,
            6
          )
          - round(
            consumption.quantity * already_refunded::numeric
              / order_item.quantity,
            6
          );
        if refund_consumption_amount <= 0 then
          continue;
        end if;

        select items into movement_items
        from public.inventory_daily_movements
        where operational_date =
          (order_row.created_at at time zone 'Asia/Jakarta')::date
          and area = consumption.area
        for update;
        if not found or jsonb_typeof(movement_items) is distinct from 'array' then
          raise exception 'Pergerakan inventory bahan % pada tanggal transaksi tidak ditemukan; refund dibatalkan.',
            consumption.inventory_name;
        end if;

        movement_item_found := false;
        for item_index in 0..jsonb_array_length(movement_items) - 1 loop
          movement_item := movement_items -> item_index;
          if public.normalize_kasir_recipe_name(movement_item ->> 'name')
            = public.normalize_kasir_recipe_name(consumption.inventory_name) then
            if coalesce(movement_item ->> 'out', '') ~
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

            if round(current_out, 6) < refund_consumption_amount
              or round(current_recipe_out, 6) < refund_consumption_amount
              or public.normalize_kasir_recipe_unit(
                movement_item ->> 'recipe_out_unit'
              ) <> public.normalize_kasir_recipe_unit(consumption.unit) then
              raise exception 'Out bahan % sudah berubah setelah checkout; inventory tidak diubah dan refund dibatalkan.',
                consumption.inventory_name;
            end if;

            refund_consumption_amount := least(
              refund_consumption_amount,
              current_out,
              current_recipe_out
            );
            movement_item := jsonb_set(
              movement_item,
              '{out}',
              to_jsonb(greatest(current_out - refund_consumption_amount, 0)),
              true
            );
            current_recipe_out := greatest(
              current_recipe_out - refund_consumption_amount,
              0
            );
            if current_recipe_out = 0 then
              movement_item := movement_item - 'kasir_recipe_out' - 'recipe_out_unit';
            else
              movement_item := jsonb_set(
                movement_item,
                '{kasir_recipe_out}',
                to_jsonb(current_recipe_out),
                true
              );
            end if;
            movement_items := jsonb_set(
              movement_items,
              array[item_index::text],
              movement_item,
              false
            );
            movement_item_found := true;
            exit;
          end if;
        end loop;

        if not movement_item_found then
          raise exception 'Baris inventory untuk bahan % tidak ditemukan; refund dibatalkan.',
            consumption.inventory_name;
        end if;

        perform set_config('kopinisihub.kasir_checkout', 'on', true);
        update public.inventory_daily_movements
        set items = movement_items,
            updated_at = now()
        where operational_date =
          (order_row.created_at at time zone 'Asia/Jakarta')::date
          and area = consumption.area;
      end loop;

      select coalesce(sum(refund_row.amount), 0),
            coalesce(sum(refund_row.reservation_deposit_refund), 0)
      into already_refunded_amount, already_deposit_refunded_amount
      from public.order_item_refunds as refund_row
      join public.order_items as refunded_item on refunded_item.id = refund_row.order_item_id
      where refunded_item.order_id = p_order_id;

      refund_line_amount := round(
        order_item.subtotal * refund_quantity / order_item.quantity
        + case
            when order_row.subtotal > order_row.discount_amount then
              (order_row.tax + order_row.additional_fee)
                * order_item.subtotal * refund_quantity
                / order_item.quantity
                / (order_row.subtotal - order_row.discount_amount)
            else 0
          end,
        2
      );
      refund_line_amount := least(
        refund_line_amount,
        greatest(0, order_row.total - already_refunded_amount)
      );
      refund_deposit_amount := case
        when order_row.reservation_id is not null and order_row.total > 0 then greatest(
          0,
          least(
            order_row.deposit_applied - already_deposit_refunded_amount,
            round(
              (already_refunded_amount + refund_line_amount)
                * order_row.deposit_applied / order_row.total,
              2
            ) - already_deposit_refunded_amount
          )
        )
        else 0
      end;
      insert into public.order_item_refunds (
        order_item_id, quantity, amount, reservation_deposit_refund, reason, refunded_by
      ) values (
        item_id, refund_quantity, refund_line_amount, refund_deposit_amount, item_reason, auth.uid()
      );
      if refund_deposit_amount > 0 then
        update public.kasir_reservations
        set deposit_balance = deposit_balance + refund_deposit_amount,
            updated_at = now()
        where id = order_row.reservation_id;
        if not found then
          raise exception 'Reservasi untuk mengembalikan kredit DP tidak ditemukan.';
        end if;
      end if;
      total_amount := total_amount + refund_line_amount;
      total_deposit_credit_restored :=
        total_deposit_credit_restored + refund_deposit_amount;
      result_items := result_items || jsonb_build_array(jsonb_build_object(
        'item_id', item_id,
        'quantity', refund_quantity,
        'amount', refund_line_amount,
        'deposit_refund_amount', refund_deposit_amount,
        'reason', item_reason
      ));
    end loop;

    return jsonb_build_object(
      'order_id', p_order_id,
      'total_amount', total_amount,
      'deposit_credit_restored', total_deposit_credit_restored,
      'items', result_items
    );
  end;
  $$;

  alter function public.refund_kasir_order_items(bigint, jsonb) owner to postgres;
  revoke all on function public.refund_kasir_order_items(bigint, jsonb) from public, anon;
  grant execute on function public.refund_kasir_order_items(bigint, jsonb) to authenticated;

  create or replace function public.preview_kasir_order_recipe_consumptions(p_order_id bigint)
  returns table (
    result_order_item_id bigint,
    result_area text,
    result_inventory_item_id uuid,
    result_inventory_name text,
    result_quantity numeric,
    result_unit text
  )
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    order_item record;
    recipe_row public.barista_recipes_shared%rowtype;
    expanded_ingredient record;
    recipe_match_count integer;
    ingredient_name text;
    ingredient_area text;
    source_unit text;
    target_unit text;
    ingredient_amount numeric;
    consumption_amount numeric;
    inventory_item_id uuid;
    inventory_name text;
  begin
    for order_item in
      select item.id, item.product_name, item.quantity, item.recipe_choices,
        coalesce(product.recipe_area, 'barista') as recipe_area
      from public.order_items as item
      left join public.products as product on product.id = item.product_id
      where item.order_id = p_order_id
      order by item.id
    loop
      select count(*) into recipe_match_count
      from public.barista_recipes_shared
      where is_active
        and not is_prep_recipe
        and recipe_area = order_item.recipe_area
        and public.normalize_kasir_recipe_name(name)
        = public.normalize_kasir_recipe_name(order_item.product_name);
      if recipe_match_count = 0 then
        select count(*) into recipe_match_count
        from public.barista_recipes_shared
        where recipe_area = order_item.recipe_area
          and not is_prep_recipe
          and public.normalize_kasir_recipe_name(name)
          = public.normalize_kasir_recipe_name(order_item.product_name);
      end if;
      if recipe_match_count <> 1 then
        raise exception 'Resep historis untuk menu "%" tidak tunggal; pemakaian tidak dapat direkonstruksi.',
          order_item.product_name;
      end if;

      select * into recipe_row
      from public.barista_recipes_shared
      where recipe_area = order_item.recipe_area
        and not is_prep_recipe
        and public.normalize_kasir_recipe_name(name)
        = public.normalize_kasir_recipe_name(order_item.product_name)
      order by is_active desc, updated_at desc, id
      limit 1;
      if jsonb_typeof(recipe_row.ingredients) is distinct from 'array' then
        raise exception 'Format resep historis untuk menu "%" tidak valid.',
          order_item.product_name;
      end if;

      for expanded_ingredient in
        select *
        from public.expand_kasir_recipe_ingredients(
          recipe_row.id,
          order_item.quantity,
          order_item.recipe_choices
        )
      loop
        ingredient_name := expanded_ingredient.result_name;
        ingredient_amount := expanded_ingredient.result_amount;
        source_unit := expanded_ingredient.result_unit;
        ingredient_area := expanded_ingredient.result_area;

        inventory_name := public.kasir_recipe_inventory_name(ingredient_name);
        select id, name, unit
        into inventory_item_id, inventory_name, target_unit
        from public.inventory_catalog_items
        where area = ingredient_area
          and public.normalize_kasir_recipe_name(name)
            = public.normalize_kasir_recipe_name(inventory_name)
        limit 1;
        if not found then
          select id, name, unit
          into inventory_item_id, inventory_name, target_unit
          from public.inventory_catalog_items
          where area = ingredient_area
            and public.normalize_kasir_recipe_name(name)
              = public.normalize_kasir_recipe_name(ingredient_name)
          limit 1;
        end if;
        if not found then
          raise exception 'Bahan "%" tidak ditemukan di katalog area %.',
            ingredient_name, ingredient_area;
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
          ingredient_amount,
          source_unit,
          target_unit
        );
        if consumption_amount is null then
          raise exception 'Satuan bahan "%" tidak cocok dengan satuan katalog "%".',
            ingredient_name, target_unit;
        end if;

        result_order_item_id := order_item.id;
        result_area := ingredient_area;
        result_inventory_item_id := inventory_item_id;
        result_inventory_name := inventory_name;
        result_quantity := consumption_amount;
        result_unit := target_unit;
        return next;
      end loop;
    end loop;
  end;
  $$;

  alter function public.preview_kasir_order_recipe_consumptions(bigint) owner to postgres;
  revoke all on function public.preview_kasir_order_recipe_consumptions(bigint)
    from public, anon, authenticated;

  create or replace function public.delete_kasir_order(p_order_id bigint)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    order_row public.orders%rowtype;
    consumption record;
    product_stock_item record;
    variant_stock_item record;
    bundle_stock_item record;
    bundle_stock_product public.products%rowtype;
    preview_row record;
    validation_row record;
    legacy_order_id bigint;
    legacy_order_ids bigint[];
    movement_items jsonb;
    movement_item jsonb;
    current_out numeric;
    current_recipe_out numeric;
    reversal_amount numeric;
    refunded_deposit_credit numeric(14, 2);
    item_index integer;
    item_found boolean;
  begin
    if lower(actor_role) not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat menghapus transaksi Kasir.';
    end if;
    if p_order_id is null or p_order_id <= 0 then
      raise exception 'ID transaksi tidak valid.';
    end if;

    select * into order_row
    from public.orders
    where id = p_order_id
    for update;
    if not found then
      raise exception 'Transaksi tidak ditemukan atau sudah dihapus.';
    end if;
    if order_row.checkout_id is null and not exists (
      select 1
      from public.kasir_order_recipe_consumptions
      where order_id = p_order_id
    ) then
      select array_agg(order_row_candidate.id order by order_row_candidate.id)
      into legacy_order_ids
      from public.orders as order_row_candidate
      where (order_row_candidate.created_at at time zone 'Asia/Jakarta')::date
        = (order_row.created_at at time zone 'Asia/Jakarta')::date
        and order_row_candidate.checkout_id is null
        and not exists (
          select 1
          from public.kasir_order_recipe_consumptions as saved_consumption
          where saved_consumption.order_id = order_row_candidate.id
        );

      if legacy_order_ids is null or not (p_order_id = any(legacy_order_ids)) then
        raise exception 'Rincian pemakaian resep transaksi ini tidak tersedia untuk direkonstruksi.';
      end if;

      foreach legacy_order_id in array legacy_order_ids loop
        for preview_row in
          select *
          from public.preview_kasir_order_recipe_consumptions(legacy_order_id)
        loop
          insert into public.kasir_order_recipe_consumptions (
            order_id, order_item_id, area, inventory_item_id,
            inventory_name, quantity, unit
          ) values (
            legacy_order_id,
            preview_row.result_order_item_id,
            preview_row.result_area,
            preview_row.result_inventory_item_id,
            preview_row.result_inventory_name,
            preview_row.result_quantity,
            preview_row.result_unit
          );
        end loop;
      end loop;

      for validation_row in
        select remaining.area,
              remaining.inventory_name,
              sum(remaining.remaining_quantity) as quantity,
              min(remaining.unit) as unit,
              max(remaining.max_unit) as max_unit
        from (
          select
            recipe_usage.area,
            recipe_usage.inventory_item_id,
            recipe_usage.inventory_name,
            greatest(
              sum(recipe_usage.quantity)
                - round(
                    sum(recipe_usage.quantity)
                      * least(refunds.refunded_quantity, order_item.quantity::numeric)
                      / order_item.quantity,
                    6
                  ),
              0
            ) as remaining_quantity,
            min(recipe_usage.unit) as unit,
            max(recipe_usage.unit) as max_unit
          from public.kasir_order_recipe_consumptions as recipe_usage
          join public.order_items as order_item on order_item.id = recipe_usage.order_item_id
          left join lateral (
            select coalesce(sum(refund_row.quantity), 0)::numeric as refunded_quantity
            from public.order_item_refunds as refund_row
            where refund_row.order_item_id = order_item.id
          ) as refunds on true
          where recipe_usage.order_id = any(legacy_order_ids)
          group by
            recipe_usage.area,
            recipe_usage.inventory_item_id,
            recipe_usage.inventory_name,
            recipe_usage.order_item_id,
            order_item.quantity,
            refunds.refunded_quantity
        ) as remaining
        group by remaining.area, remaining.inventory_item_id, remaining.inventory_name
        having sum(remaining.remaining_quantity) > 0
        order by remaining.area, remaining.inventory_item_id
      loop
        if validation_row.unit <> validation_row.max_unit then
          raise exception 'Satuan pemakaian bahan % tidak konsisten; transaksi tetap tersimpan.',
            validation_row.inventory_name;
        end if;

        select items into movement_items
        from public.inventory_daily_movements
        where operational_date =
          (order_row.created_at at time zone 'Asia/Jakarta')::date
          and area = validation_row.area
        for update;
        if not found or jsonb_typeof(movement_items) is distinct from 'array' then
          raise exception 'Pergerakan inventory tanggal transaksi tidak ditemukan; transaksi tetap tersimpan.';
        end if;

        item_found := false;
        if jsonb_array_length(movement_items) > 0 then
          for item_index in 0..jsonb_array_length(movement_items) - 1 loop
            movement_item := movement_items -> item_index;
            if public.normalize_kasir_recipe_name(movement_item ->> 'name')
              = public.normalize_kasir_recipe_name(validation_row.inventory_name) then
              if coalesce(movement_item ->> 'out', '') ~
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

              if current_out < validation_row.quantity
                or current_recipe_out < validation_row.quantity
                or public.normalize_kasir_recipe_unit(
                  movement_item ->> 'recipe_out_unit'
                ) <> public.normalize_kasir_recipe_unit(validation_row.unit) then
                raise exception 'Out bahan % tidak cocok dengan resep saat ini; transaksi tetap tersimpan.',
                  validation_row.inventory_name;
              end if;
              item_found := true;
              exit;
            end if;
          end loop;
        end if;
        if not item_found then
          raise exception 'Baris inventory untuk bahan % tidak ditemukan; transaksi tetap tersimpan.',
            validation_row.inventory_name;
        end if;
      end loop;
    end if;
    if order_row.checkout_id is null and exists (
      select 1
      from public.order_items as order_item
      where order_item.order_id = p_order_id
        and not exists (
          select 1
          from public.kasir_order_recipe_consumptions as consumption_row
          where consumption_row.order_item_id = order_item.id
        )
        and exists (
          select 1
          from public.barista_recipes_shared as recipe
          left join public.products as product on product.id = order_item.product_id
          cross join lateral public.expand_kasir_recipe_ingredients(
            recipe.id,
            order_item.quantity,
            order_item.recipe_choices
          ) as expected
          where recipe.is_active
            and not recipe.is_prep_recipe
            and recipe.recipe_area = coalesce(product.recipe_area, 'barista')
            and public.normalize_kasir_recipe_name(recipe.name)
              = public.normalize_kasir_recipe_name(order_item.product_name)
        )
    ) then
      raise exception 'Sebagian rincian resep transaksi ini tidak tersedia, sehingga pembatalan penuh tidak dapat dipastikan.';
    end if;
    for consumption in
      select remaining.area,
            remaining.inventory_item_id,
            remaining.inventory_name,
            sum(remaining.remaining_quantity) as quantity,
            min(remaining.unit) as unit,
            max(remaining.max_unit) as max_unit
      from (
        select
          recipe_usage.area,
          recipe_usage.inventory_item_id,
          recipe_usage.inventory_name,
          greatest(
            sum(recipe_usage.quantity)
              - round(
                  sum(recipe_usage.quantity)
                    * least(refunds.refunded_quantity, order_item.quantity::numeric)
                    / order_item.quantity,
                  6
                ),
            0
          ) as remaining_quantity,
          min(recipe_usage.unit) as unit,
          max(recipe_usage.unit) as max_unit
        from public.kasir_order_recipe_consumptions as recipe_usage
        join public.order_items as order_item on order_item.id = recipe_usage.order_item_id
        left join lateral (
          select coalesce(sum(refund_row.quantity), 0)::numeric as refunded_quantity
          from public.order_item_refunds as refund_row
          where refund_row.order_item_id = order_item.id
        ) as refunds on true
        where recipe_usage.order_id = p_order_id
        group by
          recipe_usage.area,
          recipe_usage.inventory_item_id,
          recipe_usage.inventory_name,
          recipe_usage.order_item_id,
          order_item.quantity,
          refunds.refunded_quantity
      ) as remaining
      group by remaining.area, remaining.inventory_item_id, remaining.inventory_name
      having sum(remaining.remaining_quantity) > 0
      order by remaining.area, remaining.inventory_item_id
    loop
      if consumption.unit <> consumption.max_unit then
        raise exception 'Satuan pemakaian bahan % tidak konsisten; periksa pemetaan resep dan inventory.',
          consumption.inventory_name;
      end if;

      select items into movement_items
      from public.inventory_daily_movements
      where operational_date = (order_row.created_at at time zone 'Asia/Jakarta')::date
        and area = consumption.area
      for update;
      if not found or jsonb_typeof(movement_items) is distinct from 'array' then
        raise exception 'Pergerakan inventory % tanggal transaksi tidak ditemukan; pembatalan dibatalkan.',
          consumption.inventory_name;
      end if;

      item_found := false;
      for item_index in 0..jsonb_array_length(movement_items) - 1 loop
        movement_item := movement_items -> item_index;
        if public.normalize_kasir_recipe_name(movement_item ->> 'name')
          = public.normalize_kasir_recipe_name(consumption.inventory_name) then
          if coalesce(movement_item ->> 'out', '') ~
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

          if round(current_recipe_out, 6) < consumption.quantity
            or round(current_out, 6) < consumption.quantity
            or public.normalize_kasir_recipe_unit(
              movement_item ->> 'recipe_out_unit'
            ) <> public.normalize_kasir_recipe_unit(consumption.unit) then
            raise exception 'Out bahan % sudah berubah setelah checkout; inventory tidak diubah dan transaksi tetap tersimpan.',
              consumption.inventory_name;
          end if;

          reversal_amount := least(consumption.quantity, current_out, current_recipe_out);
          movement_item := jsonb_set(
            movement_item,
            '{out}',
            to_jsonb(greatest(current_out - reversal_amount, 0)),
            true
          );
          current_recipe_out := greatest(current_recipe_out - reversal_amount, 0);
          if current_recipe_out = 0 then
            movement_item := movement_item - 'kasir_recipe_out' - 'recipe_out_unit';
          else
            movement_item := jsonb_set(
              movement_item,
              '{kasir_recipe_out}',
              to_jsonb(current_recipe_out),
              true
            );
          end if;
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

      if not item_found then
        raise exception 'Baris inventory untuk bahan % tidak ditemukan; transaksi tetap tersimpan.',
          consumption.inventory_name;
      end if;

      perform set_config('kopinisihub.kasir_checkout', 'on', true);
      update public.inventory_daily_movements
      set items = movement_items,
          updated_at = now()
      where operational_date = (order_row.created_at at time zone 'Asia/Jakarta')::date
        and area = consumption.area;
    end loop;

    for product_stock_item in
      select
        min(item.product_id) as product_id,
        sum(item.quantity)::integer as quantity,
        max(case
          when item.stock_group_name is null
            then nullif(trim(product.variant_group_name), '')
          else nullif(trim(item.stock_group_name), '')
        end) as variant_group_name,
        max(product.recipe_area) as recipe_area
      from public.order_items as item
      join public.products as product on product.id = item.product_id
      where item.order_id = p_order_id
        and item.stock_reserved
        and item.product_id is not null
      group by case
        when coalesce(
          case
            when item.stock_group_name is null
              then nullif(trim(product.variant_group_name), '')
            else nullif(trim(item.stock_group_name), '')
          end,
          ''
        ) = ''
          then 'product|' || product.id::text
        else 'group|' || product.recipe_area || '|' ||
          lower(trim(case
            when item.stock_group_name is null
              then product.variant_group_name
            else item.stock_group_name
          end))
      end
      order by min(item.product_id)
    loop
      if product_stock_item.variant_group_name is not null then
        update public.products
        set menu_stock_remaining = least(
              menu_stock_limit,
              menu_stock_remaining + product_stock_item.quantity
            ),
            updated_at = now()
        where recipe_area = product_stock_item.recipe_area
          and lower(trim(variant_group_name))
            = lower(product_stock_item.variant_group_name)
          and menu_stock_limit > 0;
      else
        update public.products
        set menu_stock_remaining = least(
              menu_stock_limit,
              menu_stock_remaining + product_stock_item.quantity
            ),
            updated_at = now()
        where id = product_stock_item.product_id
          and menu_stock_limit > 0;
      end if;
    end loop;

    for variant_stock_item in
      select item.product_id, sum(item.quantity)::integer as quantity
      from public.order_items as item
      join public.products as product on product.id = item.product_id
      where item.order_id = p_order_id
        and item.variant_stock_reserved
        and item.product_id is not null
        and product.variant_stock_limit > 0
      group by item.product_id
      order by item.product_id
    loop
      update public.products
      set variant_stock_remaining = least(
            variant_stock_limit,
            variant_stock_remaining + variant_stock_item.quantity
          ),
          updated_at = now()
      where id = variant_stock_item.product_id
        and variant_stock_limit > 0;
      if not found then
        update public.products
        set menu_stock_remaining = least(
              menu_stock_limit,
              menu_stock_remaining + variant_stock_item.quantity
            ),
            updated_at = now()
        where id = variant_stock_item.product_id
          and variant_stock_limit = 0
          and nullif(trim(variant_group_name), '') is null
          and menu_stock_limit > 0;
      end if;
    end loop;

    for bundle_stock_item in
      select
        recipe.id as recipe_id,
        recipe.recipe_area,
        sum(item.quantity * (component.value ->> 'quantity')::integer)::integer as quantity
      from public.order_items as item
      cross join lateral jsonb_array_elements(item.bundle_components) as component(value)
      join public.barista_recipes_shared as recipe
        on recipe.id = component.value ->> 'recipe_id'
      where item.order_id = p_order_id
        and jsonb_typeof(item.bundle_components) = 'array'
      group by recipe.id, recipe.recipe_area
      order by recipe.recipe_area, recipe.id
    loop
      select * into bundle_stock_product
      from public.products as product
      where product.shared_recipe_id = bundle_stock_item.recipe_id
        and product.recipe_area = bundle_stock_item.recipe_area
      for update;
      if not found then
        continue;
      end if;
      if bundle_stock_product.menu_stock_limit > 0 then
        if nullif(trim(bundle_stock_product.variant_group_name), '') is not null then
          update public.products
          set menu_stock_remaining = least(
                menu_stock_limit,
                menu_stock_remaining + bundle_stock_item.quantity
              ),
              updated_at = now()
          where recipe_area = bundle_stock_product.recipe_area
            and lower(trim(variant_group_name))
              = lower(trim(bundle_stock_product.variant_group_name))
            and menu_stock_limit > 0;
        else
          update public.products
          set menu_stock_remaining = least(
                menu_stock_limit,
                menu_stock_remaining + bundle_stock_item.quantity
              ),
              updated_at = now()
          where id = bundle_stock_product.id
            and menu_stock_limit > 0;
        end if;
      end if;
      if bundle_stock_product.variant_stock_limit > 0 then
        update public.products
        set variant_stock_remaining = least(
              variant_stock_limit,
              variant_stock_remaining + bundle_stock_item.quantity
            ),
            updated_at = now()
        where id = bundle_stock_product.id
          and variant_stock_limit > 0;
      end if;
    end loop;

    if order_row.reservation_id is not null and order_row.deposit_applied > 0 then
      select coalesce(sum(refund_row.reservation_deposit_refund), 0)
      into refunded_deposit_credit
      from public.order_item_refunds as refund_row
      join public.order_items as refunded_item on refunded_item.id = refund_row.order_item_id
      where refunded_item.order_id = p_order_id;
      update public.kasir_reservations
      set deposit_balance = deposit_balance
          + greatest(0, order_row.deposit_applied - refunded_deposit_credit),
          updated_at = now()
      where id = order_row.reservation_id;
    end if;

    delete from public.orders where id = p_order_id;
  end;
  $$;

  alter function public.delete_kasir_order(bigint) owner to postgres;
  revoke all on function public.delete_kasir_order(bigint) from public, anon;
  grant execute on function public.delete_kasir_order(bigint) to authenticated;

  create or replace function public.delete_kasir_reservation_history(p_reservation_id uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    reservation_row public.kasir_reservations%rowtype;
    order_id bigint;
    deleted_order_count integer := 0;
    deleted_deposit_count integer := 0;
  begin
    if lower(actor_role) not in ('admin', 'superadmin') then
      raise exception 'Hanya Admin yang dapat menghapus riwayat reservasi.';
    end if;
    if p_reservation_id is null then
      raise exception 'ID reservasi tidak valid.';
    end if;

    select * into reservation_row
    from public.kasir_reservations
    where id = p_reservation_id
    for update;
    if not found then
      raise exception 'Reservasi tidak ditemukan atau sudah dihapus.';
    end if;

    for order_id in
      select id
      from public.orders
      where reservation_id = p_reservation_id
      order by id
    loop
      perform public.delete_kasir_order(order_id);
      deleted_order_count := deleted_order_count + 1;
    end loop;

    delete from public.reservation_deposits
    where reservation_id = p_reservation_id;
    get diagnostics deleted_deposit_count = row_count;

    delete from public.kasir_reservations
    where id = p_reservation_id;
    if not found then
      raise exception 'Reservasi gagal dihapus.';
    end if;

    return jsonb_build_object(
      'reservation_id', p_reservation_id,
      'orders_deleted', deleted_order_count,
      'deposits_deleted', deleted_deposit_count
    );
  end;
  $$;
  alter function public.delete_kasir_reservation_history(uuid) owner to postgres;
  revoke all on function public.delete_kasir_reservation_history(uuid) from public, anon;
  grant execute on function public.delete_kasir_reservation_history(uuid) to authenticated;

  create or replace function public.attendance_location_is_within(
    p_latitude double precision,
    p_longitude double precision
  )
  returns boolean
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    work_latitude double precision;
    work_longitude double precision;
    radius_m integer;
    latitude_radians double precision;
    longitude_radians double precision;
    haversine double precision;
  begin
    select location.latitude, location.longitude, location.radius_m
    into work_latitude, work_longitude, radius_m
    from public.attendance_location_settings as location
    where location.id = true;
    if not found then
      if p_latitude is null and p_longitude is null then
        return true;
      end if;
      return p_latitude is not null
        and p_longitude is not null
        and p_latitude between -90 and 90
        and p_longitude between -180 and 180;
    end if;

    if p_latitude is null or p_longitude is null
      or p_latitude not between -90 and 90
      or p_longitude not between -180 and 180 then
      return false;
    end if;

    latitude_radians := radians(p_latitude - work_latitude);
    longitude_radians := radians(p_longitude - work_longitude);
    haversine :=
      sin(latitude_radians / 2) * sin(latitude_radians / 2)
      + cos(radians(work_latitude)) * cos(radians(p_latitude))
      * sin(longitude_radians / 2) * sin(longitude_radians / 2);

    return 2 * 6371000 * asin(sqrt(least(1::double precision, greatest(0::double precision, haversine))))
      <= radius_m;
  end;
  $$;

  alter function public.attendance_location_is_within(double precision, double precision) owner to postgres;
  revoke all on function public.attendance_location_is_within(double precision, double precision) from public, anon, authenticated;

  drop function if exists public.set_attendance_location(double precision, double precision);
  create or replace function public.set_attendance_location(
    p_latitude double precision,
    p_longitude double precision,
    p_radius_m integer
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
  begin
    if actor_id is null or actor_role <> 'superadmin' then
      raise exception 'Hanya Superadmin yang dapat mengatur lokasi absensi.';
    end if;
    if p_latitude is null or p_longitude is null
      or p_latitude not between -90 and 90
      or p_longitude not between -180 and 180 then
      raise exception 'Koordinat lokasi kerja tidak valid.';
    end if;
    if p_radius_m is null or p_radius_m not in (50, 100, 150, 200, 300) then
      raise exception 'Radius absensi harus 50, 100, 150, 200, atau 300 meter.';
    end if;

    insert into public.attendance_location_settings (
      outlet_id, id, latitude, longitude, radius_m, updated_by, updated_at
    ) values (
      public.current_outlet_id(), true, p_latitude, p_longitude,
      p_radius_m, actor_id, now()
    )
    on conflict (outlet_id, id) do update
    set latitude = excluded.latitude,
        longitude = excluded.longitude,
        radius_m = excluded.radius_m,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
  end;
  $$;

  alter function public.set_attendance_location(double precision, double precision, integer) owner to postgres;
  revoke all on function public.set_attendance_location(double precision, double precision, integer) from public, anon;
  grant execute on function public.set_attendance_location(double precision, double precision, integer) to authenticated;

  create or replace function public.clear_attendance_location()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
  begin
    if actor_id is null or actor_role <> 'superadmin' then
      raise exception 'Hanya Superadmin yang dapat menghapus titik lokasi absensi.';
    end if;

    delete from public.attendance_location_settings where id = true;
  end;
  $$;

  alter function public.clear_attendance_location() owner to postgres;
  revoke all on function public.clear_attendance_location() from public, anon;
  grant execute on function public.clear_attendance_location() to authenticated;

  create or replace function public.attendance_session_schedule(p_schedule_date date)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_outlet_id uuid := public.current_outlet_id();
    actor_role text;
    actor_name text;
    expected_division text;
    schedule_employee jsonb;
    shift_code text;
    work_schedule jsonb;
    shift_template jsonb;
    selected_variant jsonb;
    variant_value jsonb;
    variant_group text;
    session_specs jsonb;
    session_value jsonb;
    sessions jsonb := '[]'::jsonb;
    session_count integer := 0;
    session_start_text text;
    session_end_text text;
    wall_start_minute integer;
    wall_end_minute integer;
    session_start_minute integer;
    session_end_minute integer;
    previous_start_minute integer := -1;
    previous_end_minute integer := -1;
    schedule_date_start timestamptz;
  begin
    if actor_id is null or p_schedule_date is null then
      raise exception 'Sesi login dan tanggal jadwal diperlukan.';
    end if;

    select
      lower(coalesce(auth_user.raw_app_meta_data ->> 'role', '')),
      coalesce(
        nullif(trim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
        nullif(trim(auth_user.raw_user_meta_data ->> 'name'), ''),
        nullif(split_part(auth_user.email, '@', 1), ''),
        ''
      )
    into actor_role, actor_name
    from auth.users as auth_user
    where auth_user.id = actor_id;

    expected_division := public.normalize_schedule_division(
      case when actor_role = 'superadmin' then 'admin' else actor_role end
    );

    select employee.value
    into schedule_employee
    from public.work_schedules as schedule_row
    cross join lateral jsonb_array_elements(
      case
        when jsonb_typeof(schedule_row.schedule -> 'employees') = 'array'
          then schedule_row.schedule -> 'employees'
        else '[]'::jsonb
      end
    ) with ordinality as employee(value, ordinality)
    where schedule_row.outlet_id = actor_outlet_id
      and schedule_row.week_start <= p_schedule_date
      and schedule_row.week_end >= p_schedule_date
      and public.normalize_schedule_division(employee.value ->> 'division') = expected_division
      and (
        employee.value ->> 'account_id' = actor_id::text
        or (
          nullif(employee.value ->> 'account_id', '') is null
          and public.normalize_schedule_identity(employee.value ->> 'name') =
            public.normalize_schedule_identity(actor_name)
        )
      )
    order by schedule_row.week_start desc, employee.ordinality
    limit 1;

    shift_code := upper(trim(coalesce(
      schedule_employee -> 'shifts' ->> p_schedule_date::text,
      ''
    )));
    if shift_code = '' or shift_code in ('OFF', 'IZIN') then
      return jsonb_build_object(
        'shift_code', nullif(shift_code, ''),
        'sessions', jsonb_build_array(jsonb_build_object(
          'number', 1,
          'start_at', null,
          'end_at', null
        ))
      );
    end if;

    select outlet.settings #> '{workSchedule}'
    into work_schedule
    from public.outlets as outlet
    where outlet.id = actor_outlet_id;
    shift_template := work_schedule #> array['shiftTemplates', shift_code];
    if jsonb_typeof(shift_template) is distinct from 'object' then
      return jsonb_build_object(
        'shift_code', shift_code,
        'sessions', jsonb_build_array(jsonb_build_object(
          'number', 1,
          'start_at', null,
          'end_at', null
        ))
      );
    end if;

    if jsonb_typeof(shift_template -> 'variants') = 'array' then
      for variant_value in
        select value
        from jsonb_array_elements(shift_template -> 'variants')
      loop
        variant_group := public.normalize_schedule_division(
          variant_value ->> 'group'
        );
        if variant_group = expected_division or exists (
          select 1
          from regexp_split_to_table(variant_group, '[/,|]') as division_part(value)
          where public.normalize_schedule_division(trim(division_part.value)) =
            expected_division
        ) then
          selected_variant := variant_value;
          exit;
        end if;
      end loop;
    end if;

    if jsonb_typeof(selected_variant -> 'sessions') = 'array' then
      session_specs := selected_variant -> 'sessions';
    elsif jsonb_typeof(shift_template -> 'sessions') = 'array' then
      session_specs := shift_template -> 'sessions';
    else
      session_specs := jsonb_build_array(jsonb_build_object(
        'start', coalesce(selected_variant ->> 'start', shift_template ->> 'start'),
        'end', coalesce(selected_variant ->> 'end', shift_template ->> 'end')
      ));
    end if;

    if jsonb_array_length(session_specs) not between 1 and 2 then
      session_specs := '[]'::jsonb;
    end if;
    schedule_date_start := p_schedule_date::timestamp at time zone 'Asia/Jakarta';

    for session_value in
      select value
      from jsonb_array_elements(session_specs) with ordinality as entries(value, ordinality)
      order by ordinality
    loop
      session_start_text := session_value ->> 'start';
      session_end_text := session_value ->> 'end';
      if session_start_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or session_end_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        sessions := '[]'::jsonb;
        exit;
      end if;

      wall_start_minute :=
        split_part(session_start_text, ':', 1)::integer * 60 +
        split_part(session_start_text, ':', 2)::integer;
      wall_end_minute :=
        split_part(session_end_text, ':', 1)::integer * 60 +
        split_part(session_end_text, ':', 2)::integer;
      if wall_start_minute = wall_end_minute then
        sessions := '[]'::jsonb;
        exit;
      end if;

      if session_count = 0 then
        session_start_minute := wall_start_minute;
      else
        session_start_minute :=
          wall_start_minute +
          (previous_start_minute / 1440) * 1440;
        if session_start_minute <= previous_start_minute then
          session_start_minute := session_start_minute + 1440;
        end if;
      end if;
      session_end_minute :=
        wall_end_minute + session_start_minute - wall_start_minute;
      if session_end_minute <= session_start_minute then
        session_end_minute := session_end_minute + 1440;
      end if;
      if session_count > 0 and session_start_minute < previous_end_minute then
        sessions := '[]'::jsonb;
        exit;
      end if;

      session_count := session_count + 1;
      sessions := sessions || jsonb_build_array(jsonb_build_object(
        'number', session_count,
        'start_at', schedule_date_start + session_start_minute * interval '1 minute',
        'end_at', schedule_date_start + session_end_minute * interval '1 minute'
      ));
      previous_start_minute := session_start_minute;
      previous_end_minute := session_end_minute;
    end loop;

    if session_count = 0 or jsonb_array_length(sessions) <> session_count then
      sessions := jsonb_build_array(jsonb_build_object(
        'number', 1,
        'start_at', null,
        'end_at', null
      ));
    end if;
    return jsonb_build_object('shift_code', shift_code, 'sessions', sessions);
  end;
  $$;
  alter function public.attendance_session_schedule(date) owner to postgres;
  revoke all on function public.attendance_session_schedule(date) from public, anon;
  grant execute on function public.attendance_session_schedule(date) to authenticated;

  drop function if exists public.attendance_clock_in(text);
  create or replace function public.attendance_clock_in(
    p_photo_path text,
    p_latitude double precision,
    p_longitude double precision
  )
  returns uuid
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    attendance_day date := (now() at time zone 'Asia/Jakarta')::date;
    actor_name text;
    attendance_id uuid;
    attendance_schedule jsonb;
    attendance_session_number integer;
    attendance_shift_code text;
  begin
    if actor_id is null then
      raise exception 'Login diperlukan untuk Clock In.';
    end if;
    if actor_role = 'kasir' then
      raise exception 'Role Kasir tidak menggunakan fitur absensi ini.';
    end if;
    if not public.attendance_location_is_within(p_latitude, p_longitude) then
      raise exception 'Lokasi di luar radius absensi atau koordinat tidak valid.';
    end if;
    if p_photo_path is null or p_photo_path !~
      ('^' || actor_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-clock-in[.](jpg|png|webp)$') then
      raise exception 'Path foto Clock In tidak valid.';
    end if;
    if not exists (
      select 1
      from storage.objects
      where bucket_id = 'attendance-photos'
        and name = p_photo_path
    ) then
      raise exception 'Foto Clock In belum berhasil diunggah.';
    end if;
    if exists (
      select 1 from public.attendance_records
      where user_id = actor_id and clock_out_at is null
    ) then
      raise exception 'Selesaikan Clock Out sebelumnya terlebih dahulu.';
    end if;

    attendance_schedule := public.attendance_session_schedule(attendance_day);
    attendance_shift_code := nullif(attendance_schedule ->> 'shift_code', '');

    select (session.value ->> 'number')::integer
    into attendance_session_number
    from jsonb_array_elements(attendance_schedule -> 'sessions') as session(value)
    where not exists (
      select 1
      from public.attendance_records as record
      where record.user_id = actor_id
        and record.attendance_date = attendance_day
        and record.session_number = (session.value ->> 'number')::integer
    )
      and not exists (
        select 1
        from public.attendance_records as later_record
        where later_record.user_id = actor_id
          and later_record.attendance_date = attendance_day
          and later_record.session_number > (session.value ->> 'number')::integer
      )
      and (
        session.value ->> 'end_at' is null
        or (session.value ->> 'end_at')::timestamptz > now()
      )
    order by (session.value ->> 'number')::integer
    limit 1;

    if attendance_session_number is null and now() >= (
      select max((session.value ->> 'end_at')::timestamptz)
      from jsonb_array_elements(attendance_schedule -> 'sessions') as session(value)
      where session.value ->> 'end_at' is not null
    ) then
      select (session.value ->> 'number')::integer
      into attendance_session_number
      from jsonb_array_elements(attendance_schedule -> 'sessions') as session(value)
      where not exists (
        select 1
        from public.attendance_records as record
        where record.user_id = actor_id
          and record.attendance_date = attendance_day
          and record.session_number = (session.value ->> 'number')::integer
      )
        and not exists (
          select 1
          from public.attendance_records as later_record
          where later_record.user_id = actor_id
            and later_record.attendance_date = attendance_day
            and later_record.session_number > (session.value ->> 'number')::integer
        )
      order by (session.value ->> 'number')::integer
      limit 1;
    end if;

    if attendance_session_number is null then
      raise exception 'Tidak ada sesi Clock In yang tersedia untuk waktu ini.';
    end if;

    select coalesce(
      nullif(trim(raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(email, '@', 1), ''),
      'Pengguna'
    )
    into actor_name
    from auth.users
    where id = actor_id;

    insert into public.attendance_records (
      user_id, employee_name, attendance_date, session_number, shift_code,
      clock_in_at, clock_in_photo_path
    ) values (
      actor_id, coalesce(actor_name, 'Pengguna'), attendance_day,
      attendance_session_number, attendance_shift_code, now(), p_photo_path
    )
    returning id into attendance_id;

    return attendance_id;
  exception
    when unique_violation then
      raise exception 'Sesi Clock In ini sudah tercatat.';
  end;
  $$;

  alter function public.attendance_clock_in(text, double precision, double precision) owner to postgres;
  revoke all on function public.attendance_clock_in(text, double precision, double precision) from public, anon;
  grant execute on function public.attendance_clock_in(text, double precision, double precision) to authenticated;

  drop function if exists public.attendance_clock_out(text);
  create or replace function public.attendance_clock_out(
    p_photo_path text,
    p_latitude double precision,
    p_longitude double precision
  )
  returns uuid
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    attendance_id uuid;
  begin
    if actor_id is null then
      raise exception 'Login diperlukan untuk Clock Out.';
    end if;
    if actor_role = 'kasir' then
      raise exception 'Role Kasir tidak menggunakan fitur absensi ini.';
    end if;
    if not public.attendance_location_is_within(p_latitude, p_longitude) then
      raise exception 'Lokasi di luar radius absensi atau koordinat tidak valid.';
    end if;
    if p_photo_path is null or p_photo_path !~
      ('^' || actor_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-clock-out[.](jpg|png|webp)$') then
      raise exception 'Path foto Clock Out tidak valid.';
    end if;
    if not exists (
      select 1
      from storage.objects
      where bucket_id = 'attendance-photos'
        and name = p_photo_path
    ) then
      raise exception 'Foto Clock Out belum berhasil diunggah.';
    end if;

    select id into attendance_id
    from public.attendance_records
    where user_id = actor_id and clock_out_at is null
    order by clock_in_at desc
    limit 1
    for update;
    if attendance_id is null then
      raise exception 'Tidak ada Clock In yang menunggu Clock Out.';
    end if;

    update public.attendance_records
    set clock_out_at = now(),
        clock_out_photo_path = p_photo_path
    where id = attendance_id and clock_out_at is null;
    if not found then
      raise exception 'Clock Out sudah dicatat.';
    end if;

    return attendance_id;
  end;
  $$;

  alter function public.attendance_clock_out(text, double precision, double precision) owner to postgres;
  revoke all on function public.attendance_clock_out(text, double precision, double precision) from public, anon;
  grant execute on function public.attendance_clock_out(text, double precision, double precision) to authenticated;

  create table if not exists public.push_notification_devices (
    token text primary key check (char_length(token) between 32 and 4096),
    user_id uuid not null references auth.users(id) on delete cascade,
    platform text not null default 'android' check (platform in ('android', 'web')),
    updated_at timestamptz not null default now()
  );
  alter table public.push_notification_devices
    drop constraint if exists push_notification_devices_platform_check;
  alter table public.push_notification_devices
    add constraint push_notification_devices_platform_check
    check (platform in ('android', 'web'));
  create index if not exists push_notification_devices_user_idx
    on public.push_notification_devices(user_id);
  alter table public.push_notification_devices enable row level security;
  revoke all on public.push_notification_devices from public, anon, authenticated;
  grant all on public.push_notification_devices to service_role;

  create table if not exists public.push_notification_outbox (
    id uuid primary key default gen_random_uuid(),
    event_key text not null unique,
    recipient_user_id uuid not null references auth.users(id) on delete cascade,
    title text not null,
    body text not null,
    data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
    status text not null default 'pending'
      check (status in ('pending', 'processing', 'sent', 'failed')),
    attempts integer not null default 0 check (attempts >= 0),
    next_attempt_at timestamptz not null default now(),
    locked_at timestamptz,
    last_error text,
    created_at timestamptz not null default now(),
    sent_at timestamptz
  );
  alter table public.push_notification_outbox
    add column if not exists locked_at timestamptz;
  alter table public.push_notification_outbox
    drop constraint if exists push_notification_outbox_status_check;
  alter table public.push_notification_outbox
    add constraint push_notification_outbox_status_check
    check (status in ('pending', 'processing', 'sent', 'failed'));
  create index if not exists push_notification_outbox_pending_idx
    on public.push_notification_outbox(next_attempt_at, created_at, locked_at)
    where status in ('pending', 'processing');
  alter table public.push_notification_outbox enable row level security;
  revoke all on public.push_notification_outbox from public, anon, authenticated;
  grant all on public.push_notification_outbox to service_role;

  create or replace function public.claim_push_notification_outbox(p_batch_size integer default 100)
  returns setof public.push_notification_outbox
  language sql
  security definer
  set search_path = public, pg_temp
  as $$
    with claimable as (
      select id
      from public.push_notification_outbox
      where (status = 'pending' and next_attempt_at <= now())
        or (status = 'processing' and locked_at < now() - interval '10 minutes')
      order by created_at
      limit greatest(1, least(coalesce(p_batch_size, 100), 100))
      for update skip locked
    )
    update public.push_notification_outbox as outbox
    set status = 'processing',
        locked_at = now()
    from claimable
    where outbox.id = claimable.id
    returning outbox.*;
  $$;
  alter function public.claim_push_notification_outbox(integer) owner to postgres;
  revoke all on function public.claim_push_notification_outbox(integer) from public, anon, authenticated;
  grant execute on function public.claim_push_notification_outbox(integer) to service_role;

  create or replace function public.register_push_notification_device(p_token text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
  begin
    if actor_id is null then
      raise exception 'Login diperlukan untuk mendaftarkan perangkat notifikasi.';
    end if;
    if actor_role not in ('admin', 'superadmin', 'waiter', 'kitchen', 'barista') then
      raise exception 'Role akun tidak menerima notifikasi push.';
    end if;
    if p_token is null or char_length(trim(p_token)) not between 32 and 4096 then
      raise exception 'Token perangkat push tidak valid.';
    end if;

    insert into public.push_notification_devices(token, user_id, platform, updated_at)
    values (trim(p_token), actor_id, 'android', now())
    on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        updated_at = excluded.updated_at;
  end;
  $$;
  alter function public.register_push_notification_device(text) owner to postgres;
  revoke all on function public.register_push_notification_device(text) from public, anon;
  grant execute on function public.register_push_notification_device(text) to authenticated;

  create or replace function public.register_web_push_notification_device(p_token text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
  begin
    if actor_id is null then
      raise exception 'Login diperlukan untuk mendaftarkan perangkat notifikasi.';
    end if;
    if actor_role not in ('admin', 'superadmin', 'waiter', 'kitchen', 'barista') then
      raise exception 'Role akun tidak menerima notifikasi push.';
    end if;
    if p_token is null or char_length(trim(p_token)) not between 32 and 4096 then
      raise exception 'Token perangkat push tidak valid.';
    end if;

    insert into public.push_notification_devices(token, user_id, platform, updated_at)
    values (trim(p_token), actor_id, 'web', now())
    on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        updated_at = excluded.updated_at;
  end;
  $$;
  alter function public.register_web_push_notification_device(text) owner to postgres;
  revoke all on function public.register_web_push_notification_device(text) from public, anon;
  grant execute on function public.register_web_push_notification_device(text) to authenticated;

  create or replace function public.unregister_push_notification_device(p_token text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  begin
    if auth.uid() is null then
      raise exception 'Login diperlukan untuk menghapus perangkat notifikasi.';
    end if;
    if p_token is null or char_length(trim(p_token)) not between 32 and 4096 then
      raise exception 'Token perangkat push tidak valid.';
    end if;

    delete from public.push_notification_devices
    where token = trim(p_token)
      and user_id = auth.uid();
  end;
  $$;
  alter function public.unregister_push_notification_device(text) owner to postgres;
  revoke all on function public.unregister_push_notification_device(text) from public, anon;
  grant execute on function public.unregister_push_notification_device(text) to authenticated;

  create or replace function public.enqueue_push_notification(
    p_event_key text,
    p_recipient_user_id uuid,
    p_title text,
    p_body text,
    p_data jsonb
  )
  returns void
  language sql
  security definer
  set search_path = public, pg_temp
  as $$
    insert into public.push_notification_outbox(
      event_key, recipient_user_id, title, body, data
    )
    values (
      p_event_key, p_recipient_user_id, p_title, p_body, coalesce(p_data, '{}'::jsonb)
    )
    on conflict (event_key) do nothing;
  $$;
  alter function public.enqueue_push_notification(text, uuid, text, text, jsonb) owner to postgres;
  revoke all on function public.enqueue_push_notification(text, uuid, text, text, jsonb)
    from public, anon, authenticated;

  create or replace function public.enqueue_kasir_preparation_order()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    order_row public.orders%rowtype;
    station_name text;
    ticket_id uuid;
    recipient record;
    item_data jsonb;
    recipe_row public.barista_recipes_shared%rowtype;
    recipe_match_count integer;
    recipe_options jsonb;
    recipe_modifiers jsonb;
    recipe_snapshot jsonb;
    order_label text;
    product_row public.products%rowtype;
    bundle_component record;
    bundle_item_quantity integer;
  begin
    select * into order_row
    from public.orders
    where id = new.order_id;
    if not found or not order_row.preparation_queue_enabled then
      return new;
    end if;

    select * into product_row
    from public.products
    where id = new.product_id;
    if found and product_row.is_bundle then
      order_label := coalesce(order_row.display_order_number::text, order_row.id::text);
      for bundle_component in
        select
          recipe.id as recipe_id,
          recipe.name as recipe_name,
          recipe.recipe_area,
          (component.value ->> 'quantity')::integer as quantity
        from jsonb_array_elements(new.bundle_components) as component(value)
        join public.barista_recipes_shared as recipe
          on recipe.id = component.value ->> 'recipe_id'
          and recipe.is_active
          and not recipe.is_prep_recipe
        order by recipe.recipe_area, recipe.name
      loop
        bundle_item_quantity := new.quantity * bundle_component.quantity;
        recipe_snapshot := jsonb_build_object(
          'name', bundle_component.recipe_name,
          'area', bundle_component.recipe_area,
          'ingredients', (
            select recipe.ingredients
            from public.barista_recipes_shared as recipe
            where recipe.id = bundle_component.recipe_id
          ),
          'options', '[]'::jsonb,
          'modifiers', '[]'::jsonb
        );
        item_data := jsonb_build_object(
          'name', bundle_component.recipe_name,
          'quantity', bundle_item_quantity,
          'notes', new.notes,
          'recipe_choices', coalesce(component.value -> 'recipe_choices', '[]'::jsonb),
          'recipe', recipe_snapshot,
          'bundle_name', new.product_name
        );
        insert into public.kasir_preparation_orders (
          order_id, station, display_order_number, customer_name, order_type, items
        ) values (
          order_row.id,
          bundle_component.recipe_area,
          order_row.display_order_number,
          order_row.customer_name,
          order_row.order_type,
          jsonb_build_array(item_data)
        )
        on conflict (order_id, station) do nothing
        returning id into ticket_id;

        if ticket_id is null then
          update public.kasir_preparation_orders
          set items = items || jsonb_build_array(item_data)
          where order_id = order_row.id
            and station = bundle_component.recipe_area
          returning id into ticket_id;
        else
          for recipient in
            select auth_user.id
            from auth.users as auth_user
            where lower(coalesce(auth_user.raw_app_meta_data ->> 'role', ''))
                = bundle_component.recipe_area
              and exists (
                select 1
                from public.attendance_records as attendance
                where attendance.user_id = auth_user.id
                  and attendance.clock_in_at is not null
                  and attendance.clock_out_at is null
              )
          loop
            perform public.enqueue_push_notification(
              'kasir-preparation:' || ticket_id::text || ':' || recipient.id::text,
              recipient.id,
              'Ada pesanan baru!',
              'Pesanan #' || order_label || ' masuk.',
              jsonb_build_object(
                'page', 'orders',
                'preparation_order_id', ticket_id::text
              )
            );
          end loop;
        end if;
      end loop;
      return new;
    end if;

    select lower(coalesce(recipe_area::text, ''))
    into station_name
    from public.products
    where id = new.product_id;
    if station_name is null or station_name not in ('barista', 'kitchen') then
      return new;
    end if;

    select count(*) into recipe_match_count
    from public.barista_recipes_shared as recipe
    join public.products as product on product.id = new.product_id
    where recipe.is_active
      and not recipe.is_prep_recipe
      and recipe.recipe_area = station_name
      and (
        (
          product.shared_recipe_id is not null
          and recipe.id = product.shared_recipe_id
        )
        or (
          product.shared_recipe_id is null
          and public.normalize_kasir_recipe_name(recipe.name)
            = public.normalize_kasir_recipe_name(product.name)
        )
      );

    recipe_snapshot := null;
    if recipe_match_count = 1 then
      select recipe.* into recipe_row
      from public.barista_recipes_shared as recipe
      join public.products as product on product.id = new.product_id
      where recipe.is_active
        and not recipe.is_prep_recipe
        and recipe.recipe_area = station_name
        and (
          (
            product.shared_recipe_id is not null
            and recipe.id = product.shared_recipe_id
          )
          or (
            product.shared_recipe_id is null
            and public.normalize_kasir_recipe_name(recipe.name)
              = public.normalize_kasir_recipe_name(product.name)
          )
        )
      limit 1;

      select
        coalesce(jsonb_agg(modifier.value ->> 'name'), '[]'::jsonb),
        coalesce(jsonb_agg(modifier.value), '[]'::jsonb)
      into recipe_options, recipe_modifiers
      from jsonb_array_elements(new.recipe_choices) as selection(value)
      join jsonb_array_elements(recipe_row.kasir_modifiers) as modifier(value)
        on modifier.value ->> 'id' = selection.value ->> 'modifier_id';

      recipe_snapshot := jsonb_build_object(
        'name', recipe_row.name,
        'area', station_name,
        'ingredients', recipe_row.ingredients,
        'options', recipe_options,
        'modifiers', recipe_modifiers
      );
    end if;

    item_data := jsonb_build_object(
      'name', new.product_name,
      'quantity', new.quantity,
      'notes', new.notes,
      'recipe_choices', new.recipe_choices,
      'recipe', recipe_snapshot
    );
    insert into public.kasir_preparation_orders (
      order_id, station, display_order_number, customer_name, order_type, items
    )
    values (
      order_row.id,
      station_name,
      order_row.display_order_number,
      order_row.customer_name,
      order_row.order_type,
      jsonb_build_array(item_data)
    )
    on conflict (order_id, station) do nothing
    returning id into ticket_id;

    if ticket_id is null then
      update public.kasir_preparation_orders
      set items = items || jsonb_build_array(item_data)
      where order_id = order_row.id and station = station_name;
      return new;
    end if;

    order_label := coalesce(order_row.display_order_number::text, order_row.id::text);
    for recipient in
      select auth_user.id
      from auth.users as auth_user
      where lower(coalesce(auth_user.raw_app_meta_data ->> 'role', '')) = station_name
        and exists (
          select 1
          from public.attendance_records as attendance
          where attendance.user_id = auth_user.id
            and attendance.clock_in_at is not null
            and attendance.clock_out_at is null
        )
    loop
      perform public.enqueue_push_notification(
        'kasir-preparation:' || ticket_id::text || ':' || recipient.id::text,
        recipient.id,
        'Ada pesanan baru!',
        'Pesanan #' || order_label || ' masuk.',
        jsonb_build_object(
          'page', 'orders',
          'preparation_order_id', ticket_id::text
        )
      );
    end loop;

    return new;
  end;
  $$;
  alter function public.enqueue_kasir_preparation_order() owner to postgres;
  revoke all on function public.enqueue_kasir_preparation_order() from public, anon, authenticated;

  drop trigger if exists trg_enqueue_kasir_preparation_order on public.order_items;
  create trigger trg_enqueue_kasir_preparation_order
  after insert on public.order_items
  for each row
  execute function public.enqueue_kasir_preparation_order();

  create or replace function public.complete_kasir_preparation_order(p_ticket_id uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    ticket_row public.kasir_preparation_orders%rowtype;
    recipient record;
  begin
    if actor_id is null or actor_role not in ('barista', 'kitchen') then
      raise exception 'Hanya role Barista atau Kitchen yang dapat menyelesaikan pesanan.';
    end if;

    select * into ticket_row
    from public.kasir_preparation_orders
    where id = p_ticket_id
    for update;
    if not found then
      raise exception 'Pesanan tidak ditemukan.';
    end if;
    if ticket_row.station <> actor_role then
      raise exception 'Pesanan ini bukan untuk bagian kamu.';
    end if;

    if ticket_row.status = 'pending' then
      update public.kasir_preparation_orders
      set status = 'completed',
          completed_at = now(),
          completed_by = actor_id
      where id = ticket_row.id
      returning * into ticket_row;

      for recipient in
        select distinct recipient_user_id, id as previous_notification_tag
        from public.push_notification_outbox
        where data ->> 'page' = 'orders'
          and data ->> 'preparation_order_id' = ticket_row.id::text
      loop
        perform public.enqueue_push_notification(
          'kasir-preparation-cancel:' || ticket_row.id::text || ':' || recipient.recipient_user_id::text,
          recipient.recipient_user_id,
          'Pesanan selesai',
          'Pesanan #' || coalesce(ticket_row.display_order_number::text, ticket_row.order_id::text) || ' sudah selesai dibuat.',
          jsonb_build_object(
            'page', 'orders',
            'action', 'cancel_preparation_order',
            'preparation_order_id', ticket_row.id::text,
            'previous_notification_tag', recipient.previous_notification_tag::text
          )
        );
      end loop;
    end if;

    return to_jsonb(ticket_row);
  end;
  $$;
  alter function public.complete_kasir_preparation_order(uuid) owner to postgres;
  revoke all on function public.complete_kasir_preparation_order(uuid) from public, anon;
  grant execute on function public.complete_kasir_preparation_order(uuid) to authenticated;

  create or replace function public.purge_completed_kasir_preparation_orders()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    purge_before timestamptz :=
      date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta';
  begin
    delete from public.push_notification_outbox
    where data ->> 'page' = 'orders'
      and data ->> 'preparation_order_id' in (
        select id::text
        from public.kasir_preparation_orders
        where status = 'completed'
          and completed_at < purge_before
      );

    delete from public.kasir_preparation_orders
    where status = 'completed'
      and completed_at < purge_before;
  end;
  $$;
  alter function public.purge_completed_kasir_preparation_orders() owner to postgres;
  revoke all on function public.purge_completed_kasir_preparation_orders()
    from public, anon, authenticated;

  create extension if not exists pg_cron;

  do $$
  declare
    old_job_id bigint;
  begin
    for old_job_id in
      select jobid
      from cron.job
      where jobname = 'purge-completed-kasir-preparation-orders'
    loop
      perform cron.unschedule(old_job_id);
    end loop;

    -- pg_cron uses UTC; 17:00 UTC is midnight in Asia/Jakarta.
    perform cron.schedule(
      'purge-completed-kasir-preparation-orders',
      '0 17 * * *',
      'select public.purge_completed_kasir_preparation_orders();'
    );
  end;
  $$;

  create or replace function public.wake_push_notification_worker()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    push_function_url text;
    push_cron_secret text;
  begin
    select decrypted_secret
    into push_function_url
    from vault.decrypted_secrets
    where name = 'push_function_url';

    select decrypted_secret
    into push_cron_secret
    from vault.decrypted_secrets
    where name = 'push_cron_secret';

    if nullif(trim(push_function_url), '') is null
      or nullif(trim(push_cron_secret), '') is null then
      raise exception 'URL atau secret push worker belum dikonfigurasi di Vault.';
    end if;

    perform net.http_post(
      url := push_function_url,
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-push-cron-secret', push_cron_secret
      ),
      body := '{}'::jsonb
    );
    return new;
  end;
  $$;
  alter function public.wake_push_notification_worker() owner to postgres;
  revoke all on function public.wake_push_notification_worker() from public, anon, authenticated;

  drop trigger if exists trg_push_notification_outbox_wake_worker
    on public.push_notification_outbox;
  -- The worker inserts reminder events itself; Cron dispatches those without waking another worker.
  create trigger trg_push_notification_outbox_wake_worker
  after insert on public.push_notification_outbox
  for each row
  when (
    new.event_key not like 'attendance:%'
    and new.event_key not like 'inventory:%'
  )
  execute function public.wake_push_notification_worker();

  create or replace function public.enqueue_shift_swap_push_notifications()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    admin_row record;
    decision_label text;
  begin
    if tg_op = 'INSERT' and new.status = 'pending' then
      perform public.enqueue_push_notification(
        'shift-swap:new:recipient:' || new.id::text,
        new.recipient_id,
        'Permintaan tukar shift baru',
        new.requester_employee_name || ' ingin bertukar shift pada ' || new.shift_date::text || '.',
        jsonb_build_object(
          'page', 'schedule',
          'request_type', 'swap',
          'request_id', new.id::text
        )
      );

      for admin_row in
        select id
        from auth.users
        where raw_app_meta_data ->> 'role' in ('admin', 'superadmin')
      loop
        perform public.enqueue_push_notification(
          'shift-swap:new:admin:' || new.id::text || ':' || admin_row.id::text,
          admin_row.id,
          'Permintaan tukar shift baru',
          new.requester_employee_name || ' mengajukan tukar shift pada ' || new.shift_date::text || '.',
          jsonb_build_object(
            'page', 'schedule',
            'request_type', 'swap',
            'request_id', new.id::text
          )
        );
      end loop;
    elsif tg_op = 'UPDATE' and new.status is distinct from old.status
      and new.status in ('accepted', 'rejected') then
      decision_label := case when new.status = 'accepted' then 'diterima' else 'ditolak' end;
      perform public.enqueue_push_notification(
        'shift-swap:decision:requester:' || new.id::text || ':' || new.status,
        new.requester_id,
        'Hasil permintaan tukar shift',
        'Permintaan tukar shift kamu ' || decision_label || '.',
        jsonb_build_object(
          'page', 'schedule',
          'request_type', 'swap',
          'request_id', new.id::text
        )
      );
      perform public.enqueue_push_notification(
        'shift-swap:decision:recipient:' || new.id::text || ':' || new.status,
        new.recipient_id,
        'Status permintaan tukar shift',
        'Permintaan tukar shift ' || decision_label || '.',
        jsonb_build_object(
          'page', 'schedule',
          'request_type', 'swap',
          'request_id', new.id::text
        )
      );
    end if;

    return new;
  end;
  $$;
  alter function public.enqueue_shift_swap_push_notifications() owner to postgres;
  revoke all on function public.enqueue_shift_swap_push_notifications() from public, anon, authenticated;

  drop trigger if exists trg_shift_swap_push_notifications
    on public.schedule_shift_swap_requests;
  create trigger trg_shift_swap_push_notifications
  after insert or update on public.schedule_shift_swap_requests
  for each row execute function public.enqueue_shift_swap_push_notifications();

  create or replace function public.enqueue_leave_push_notifications()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    admin_row record;
    decision_label text;
  begin
    if tg_op = 'INSERT' and new.status = 'pending' then
      for admin_row in
        select id
        from auth.users
        where raw_app_meta_data ->> 'role' in ('admin', 'superadmin')
      loop
        perform public.enqueue_push_notification(
          'schedule-leave:new:' || new.id::text || ':' || admin_row.id::text,
          admin_row.id,
          'Pengajuan izin baru',
          new.employee_name || ' mengajukan izin pada ' || new.leave_date::text || '.',
          jsonb_build_object(
            'page', 'schedule',
            'request_type', 'leave',
            'request_id', new.id::text
          )
        );
      end loop;
    elsif tg_op = 'UPDATE' and new.status is distinct from old.status
      and new.status in ('approved', 'rejected') then
      decision_label := case when new.status = 'approved' then 'disetujui' else 'ditolak' end;
      perform public.enqueue_push_notification(
        'schedule-leave:decision:' || new.id::text || ':' || new.status,
        new.requester_id,
        'Hasil pengajuan izin',
        'Pengajuan izin kamu ' || decision_label || '.',
        jsonb_build_object(
          'page', 'schedule',
          'request_type', 'leave',
          'request_id', new.id::text
        )
      );
    end if;

    return new;
  end;
  $$;
  alter function public.enqueue_leave_push_notifications() owner to postgres;
  revoke all on function public.enqueue_leave_push_notifications() from public, anon, authenticated;

  drop trigger if exists trg_schedule_leave_push_notifications
    on public.schedule_leave_requests;
  create trigger trg_schedule_leave_push_notifications
  after insert or update on public.schedule_leave_requests
  for each row execute function public.enqueue_leave_push_notifications();

  drop function if exists public.create_kasir_reservation(
    text, text, timestamptz, integer, text, numeric, text, numeric, bigint
  );
  create or replace function public.create_kasir_reservation(
    p_customer_name text,
    p_customer_phone text,
    p_reserved_at timestamptz,
    p_party_size integer,
    p_room_name text,
    p_minimum_order numeric,
    p_notes text,
    p_deposit_amount numeric,
    p_deposit_payment_method_id bigint,
    p_bill_mode text
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    actor_id uuid := auth.uid();
    shift_row public.kasir_shifts%rowtype;
    reservation_id uuid;
    payment_method_title text;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or actor_id is null then
      raise exception 'Hanya role Kasir atau admin yang dapat membuat reservasi.';
    end if;
    if p_customer_name is null or char_length(trim(p_customer_name)) not between 1 and 100
      or p_customer_phone is null or char_length(p_customer_phone) > 40
      or p_reserved_at is null
      or p_party_size is null or p_party_size not between 1 and 1000
      or p_room_name is null or char_length(trim(p_room_name)) not between 1 and 100
      or p_minimum_order is null or p_minimum_order < 0
      or p_minimum_order <> trunc(p_minimum_order)
      or p_notes is null or char_length(p_notes) > 1000
      or p_bill_mode is null or p_bill_mode not in ('open_bill', 'close_bill')
      or p_deposit_amount is null or p_deposit_amount < 0
      or p_deposit_amount <> trunc(p_deposit_amount) then
      raise exception 'Data reservasi tidak valid.';
    end if;

    if p_deposit_amount > 0 then
      select * into shift_row
      from public.kasir_shifts
      where cashier_id = actor_id and ended_at is null
      for update;
      if not found then
        raise exception 'Shift Kasir harus aktif untuk mencatat DP.';
      end if;
      if p_deposit_payment_method_id is null or p_deposit_payment_method_id <= 0 then
        raise exception 'Pilih metode pembayaran DP.';
      end if;
      select title into payment_method_title
      from public.payment_methods
      where id = p_deposit_payment_method_id and is_active
      for share;
      if not found then
        raise exception 'Metode pembayaran DP tidak tersedia.';
      end if;
    elsif p_deposit_payment_method_id is not null then
      raise exception 'Metode pembayaran DP tidak boleh dipilih bila nominal DP nol.';
    end if;

    insert into public.kasir_reservations (
      customer_name, customer_phone, reserved_at, party_size, room_name,
      minimum_order, bill_mode, deposit_received_total, deposit_balance, notes, created_by
    ) values (
      trim(p_customer_name), trim(p_customer_phone), p_reserved_at, p_party_size,
      trim(p_room_name), p_minimum_order, p_bill_mode, p_deposit_amount, p_deposit_amount,
      trim(p_notes), actor_id
    )
    returning id into reservation_id;

    if p_deposit_amount > 0 then
      insert into public.reservation_deposits (
        reservation_id, kasir_shift_id, amount, payment_method_id,
        payment_method_title, received_by
      ) values (
        reservation_id, shift_row.id, p_deposit_amount, p_deposit_payment_method_id,
        payment_method_title, actor_id
      );
    end if;

    return jsonb_build_object(
      'id', reservation_id,
      'customer_name', trim(p_customer_name),
      'deposit_balance', p_deposit_amount,
      'status', 'booked'
    );
  end;
  $$;
  alter function public.create_kasir_reservation(
    text, text, timestamptz, integer, text, numeric, text, numeric, bigint, text
  ) owner to postgres;
  revoke all on function public.create_kasir_reservation(
    text, text, timestamptz, integer, text, numeric, text, numeric, bigint, text
  ) from public, anon;
  grant execute on function public.create_kasir_reservation(
    text, text, timestamptz, integer, text, numeric, text, numeric, bigint, text
  ) to authenticated;

  drop function if exists public.update_kasir_reservation(
    uuid, text, text, timestamptz, integer, text, numeric, text
  );
  create or replace function public.update_kasir_reservation(
    p_reservation_id uuid,
    p_customer_name text,
    p_customer_phone text,
    p_reserved_at timestamptz,
    p_party_size integer,
    p_room_name text,
    p_minimum_order numeric,
    p_notes text,
    p_bill_mode text
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    reservation_row public.kasir_reservations%rowtype;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or auth.uid() is null then
      raise exception 'Hanya role Kasir atau admin yang dapat mengubah reservasi.';
    end if;
    if p_reservation_id is null
      or p_customer_name is null or char_length(trim(p_customer_name)) not between 1 and 100
      or p_customer_phone is null or char_length(p_customer_phone) > 40
      or p_reserved_at is null
      or p_party_size is null or p_party_size not between 1 and 1000
      or p_room_name is null or char_length(trim(p_room_name)) not between 1 and 100
      or p_minimum_order is null or p_minimum_order < 0
      or p_minimum_order <> trunc(p_minimum_order)
      or p_notes is null or char_length(p_notes) > 1000
      or p_bill_mode is null or p_bill_mode not in ('open_bill', 'close_bill') then
      raise exception 'Data reservasi tidak valid.';
    end if;

    select * into reservation_row
    from public.kasir_reservations
    where id = p_reservation_id
    for update;
    if not found then
      raise exception 'Reservasi tidak ditemukan.';
    end if;
    if reservation_row.status <> 'booked'
      or exists (
        select 1 from public.orders where reservation_id = p_reservation_id
      )
      or exists (
        select 1 from public.kasir_reservation_pending_orders
        where reservation_id = p_reservation_id
      ) then
      raise exception 'Detail reservasi hanya dapat diedit sebelum pesanan dimulai.';
    end if;

    update public.kasir_reservations
    set customer_name = trim(p_customer_name),
        customer_phone = trim(p_customer_phone),
        reserved_at = p_reserved_at,
        party_size = p_party_size,
        room_name = trim(p_room_name),
        minimum_order = p_minimum_order,
        bill_mode = p_bill_mode,
        notes = trim(p_notes),
        updated_at = now()
    where id = p_reservation_id;

    return jsonb_build_object('id', p_reservation_id, 'status', 'booked');
  end;
  $$;
  alter function public.update_kasir_reservation(
    uuid, text, text, timestamptz, integer, text, numeric, text, text
  ) owner to postgres;
  revoke all on function public.update_kasir_reservation(
    uuid, text, text, timestamptz, integer, text, numeric, text, text
  ) from public, anon;
  grant execute on function public.update_kasir_reservation(
    uuid, text, text, timestamptz, integer, text, numeric, text, text
  ) to authenticated;

  create or replace function public.save_kasir_reservation_order(
    p_reservation_id uuid,
    p_save_id uuid,
    p_items jsonb
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    reservation_row public.kasir_reservations%rowtype;
    existing_pending_order public.kasir_reservation_pending_orders%rowtype;
    order_subtotal numeric(14, 2) := 0;
    pending_total numeric(14, 2) := 0;
    charge_row record;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or auth.uid() is null then
      raise exception 'Hanya role Kasir atau admin yang dapat menyimpan pesanan reservasi.';
    end if;
    if p_reservation_id is null or p_save_id is null
      or jsonb_typeof(p_items) is distinct from 'array' then
      raise exception 'Keranjang Open Bill tidak valid atau kosong.';
    end if;
    if jsonb_array_length(p_items) = 0 then
      raise exception 'Keranjang Open Bill tidak valid atau kosong.';
    end if;

    select * into reservation_row
    from public.kasir_reservations
    where id = p_reservation_id
    for update;
    if not found or reservation_row.status not in ('booked', 'in_progress') then
      raise exception 'Reservasi tidak ditemukan atau sudah ditutup.';
    end if;
    if reservation_row.bill_mode <> 'open_bill' then
      raise exception 'Simpan Reservasi hanya tersedia untuk mode Open Bill.';
    end if;

    select * into existing_pending_order
    from public.kasir_reservation_pending_orders
    where id = p_save_id
    for update;
    if found then
      if existing_pending_order.reservation_id <> p_reservation_id then
        raise exception 'ID simpan ini sudah digunakan untuk reservasi lain.';
      end if;
      return jsonb_build_object(
        'id', existing_pending_order.id,
        'reservation_id', existing_pending_order.reservation_id,
        'items', existing_pending_order.items,
        'total', existing_pending_order.total
      );
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_items) as entry(value)
      where jsonb_typeof(entry.value) is distinct from 'object'
        or jsonb_typeof(entry.value -> 'product_id') not in ('number', 'string')
        or coalesce(entry.value ->> 'product_id', '') !~ '^[1-9][0-9]{0,17}$'
        or jsonb_typeof(entry.value -> 'quantity') is distinct from 'number'
        or coalesce(entry.value ->> 'quantity', '') !~ '^[1-9][0-9]{0,9}$'
        or case
          when coalesce(entry.value ->> 'quantity', '') ~ '^[1-9][0-9]{0,9}$'
            then (entry.value ->> 'quantity')::numeric > 2147483647
          else true
        end
        or (
          entry.value ? 'promo_free_quantity'
          and coalesce(entry.value ->> 'promo_free_quantity', '') <> '0'
        )
        or (
          entry.value ? 'notes'
          and (
            jsonb_typeof(entry.value -> 'notes') is distinct from 'string'
            or char_length(entry.value ->> 'notes') > 500
          )
        )
        or (
          entry.value ? 'recipe_choices'
          and jsonb_typeof(entry.value -> 'recipe_choices') is distinct from 'array'
        )
        or not exists (
          select 1
          from public.products as product_row
          where product_row.id = case
            when coalesce(entry.value ->> 'product_id', '') ~ '^[1-9][0-9]{0,17}$'
              then (entry.value ->> 'product_id')::bigint
            else null
          end
            and product_row.is_active
            and not product_row.is_sold_out
            and product_row.price > 0
        )
    ) then
      raise exception 'Detail menu pada keranjang Open Bill tidak valid atau sudah tidak tersedia.';
    end if;

    select coalesce(sum(product_row.price * (entry.value ->> 'quantity')::numeric), 0)
    into order_subtotal
    from jsonb_array_elements(p_items) as entry(value)
    join public.products as product_row
      on product_row.id = (entry.value ->> 'product_id')::bigint;
    pending_total := order_subtotal;
    for charge_row in
      select percentage
      from public.kasir_charges
      where is_active
    loop
      pending_total := pending_total +
        round(order_subtotal * charge_row.percentage / 100, 0);
    end loop;
    if pending_total > 999999999999.99 then
      raise exception 'Total keranjang Open Bill terlalu besar.';
    end if;

    insert into public.kasir_reservation_pending_orders (
      id, reservation_id, items, total, created_by
    ) values (
      p_save_id, p_reservation_id, p_items, pending_total, auth.uid()
    );
    update public.kasir_reservations
    set status = 'in_progress', updated_at = now()
    where id = p_reservation_id;

    return jsonb_build_object(
      'id', p_save_id,
      'reservation_id', p_reservation_id,
      'items', p_items,
      'total', pending_total
    );
  end;
  $$;
  alter function public.save_kasir_reservation_order(uuid, uuid, jsonb) owner to postgres;
  revoke all on function public.save_kasir_reservation_order(uuid, uuid, jsonb) from public, anon;
  grant execute on function public.save_kasir_reservation_order(uuid, uuid, jsonb) to authenticated;

  create or replace function public.record_kasir_reservation_deposit(
    p_reservation_id uuid,
    p_amount numeric,
    p_payment_method_id bigint
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    actor_id uuid := auth.uid();
    reservation_row public.kasir_reservations%rowtype;
    shift_row public.kasir_shifts%rowtype;
    payment_method_title text;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or actor_id is null then
      raise exception 'Hanya role Kasir atau admin yang dapat mencatat DP.';
    end if;
    if p_reservation_id is null or p_amount is null or p_amount <= 0
      or p_amount <> trunc(p_amount)
      or p_payment_method_id is null or p_payment_method_id <= 0 then
      raise exception 'Nominal atau metode pembayaran DP tidak valid.';
    end if;

    select * into reservation_row
    from public.kasir_reservations
    where id = p_reservation_id
    for update;
    if not found or reservation_row.status not in ('booked', 'in_progress') then
      raise exception 'Reservasi tidak aktif untuk menerima DP.';
    end if;
    select * into shift_row
    from public.kasir_shifts
    where cashier_id = actor_id and ended_at is null
    for update;
    if not found then
      raise exception 'Shift Kasir harus aktif untuk mencatat DP.';
    end if;
    select title into payment_method_title
    from public.payment_methods
    where id = p_payment_method_id and is_active
    for share;
    if not found then
      raise exception 'Metode pembayaran DP tidak tersedia.';
    end if;

    update public.kasir_reservations
    set deposit_received_total = deposit_received_total + p_amount,
        deposit_balance = deposit_balance + p_amount,
        updated_at = now()
    where id = p_reservation_id;
    insert into public.reservation_deposits (
      reservation_id, kasir_shift_id, amount, payment_method_id,
      payment_method_title, received_by
    ) values (
      p_reservation_id, shift_row.id, p_amount, p_payment_method_id,
      payment_method_title, actor_id
    );

    return jsonb_build_object(
      'reservation_id', p_reservation_id,
      'deposit_balance', reservation_row.deposit_balance + p_amount,
      'deposit_received_total', reservation_row.deposit_received_total + p_amount
    );
  end;
  $$;
  alter function public.record_kasir_reservation_deposit(uuid, numeric, bigint) owner to postgres;
  revoke all on function public.record_kasir_reservation_deposit(uuid, numeric, bigint) from public, anon;
  grant execute on function public.record_kasir_reservation_deposit(uuid, numeric, bigint) to authenticated;

  create or replace function public.set_kasir_reservation_status(
    p_reservation_id uuid,
    p_status text
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    reservation_row public.kasir_reservations%rowtype;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or auth.uid() is null then
      raise exception 'Hanya role Kasir atau admin yang dapat mengubah status reservasi.';
    end if;
    if p_reservation_id is null or p_status not in ('completed', 'cancelled') then
      raise exception 'Status reservasi tidak valid.';
    end if;
    select * into reservation_row
    from public.kasir_reservations
    where id = p_reservation_id
    for update;
    if not found then
      raise exception 'Reservasi tidak ditemukan.';
    end if;
    if reservation_row.status not in ('booked', 'in_progress') then
      raise exception 'Reservasi sudah ditutup.';
    end if;
    if p_status = 'completed' and exists (
      select 1
      from public.kasir_reservation_pending_orders
      where reservation_id = p_reservation_id
    ) then
      raise exception 'Selesaikan pembayaran Open Bill sebelum menutup reservasi.';
    end if;

    update public.kasir_reservations
    set status = p_status, updated_at = now()
    where id = p_reservation_id;
    if p_status = 'cancelled' then
      delete from public.kasir_reservation_pending_orders
      where reservation_id = p_reservation_id;
    end if;

    return jsonb_build_object(
      'id', p_reservation_id,
      'status', p_status,
      'deposit_balance', reservation_row.deposit_balance
    );
  end;
  $$;
  alter function public.set_kasir_reservation_status(uuid, text) owner to postgres;
  revoke all on function public.set_kasir_reservation_status(uuid, text) from public, anon;
  grant execute on function public.set_kasir_reservation_status(uuid, text) to authenticated;

  create or replace function public.checkout_kasir_reservation_order(
    p_checkout_id uuid,
    p_customer_name text,
    p_order_type text,
    p_items jsonb,
    p_payment_method_id bigint,
    p_cash_received numeric,
    p_reservation_id uuid,
    p_promo_code text default null,
    p_preparation_queue_enabled boolean default false
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '');
    reservation_row public.kasir_reservations%rowtype;
    existing_order public.orders%rowtype;
    base_method_id bigint;
    base_method_title text;
    base_method_type text;
    base_cash_received numeric;
    actual_cash_received numeric := 0;
    actual_change_due numeric := 0;
    deposit_applied_amount numeric(14, 2);
    amount_due numeric(14, 2);
    checkout_result jsonb;
    checkout_items jsonb;
    pending_item_count bigint := 0;
    client_pending_item_count bigint := 0;
    order_row_id bigint;
    reservation_status text;
  begin
    if actor_role not in ('Kasir', 'admin', 'superadmin') or auth.uid() is null then
      raise exception 'Hanya role Kasir atau admin yang dapat checkout reservasi.';
    end if;
    if p_reservation_id is null then
      raise exception 'Pilih reservasi sebelum checkout.';
    end if;

    select * into reservation_row
    from public.kasir_reservations
    where id = p_reservation_id
    for update;
    if not found or reservation_row.status not in ('booked', 'in_progress') then
      raise exception 'Reservasi tidak ditemukan atau sudah ditutup.';
    end if;
    if p_customer_name is null or char_length(trim(p_customer_name)) not between 1 and 100
      or p_order_type is distinct from 'Dine In' then
      raise exception 'Nama pelanggan atau jenis pesanan tidak valid untuk reservasi.';
    end if;

    if p_checkout_id is null then
      raise exception 'ID checkout tidak valid.';
    end if;
    select * into existing_order
    from public.orders
    where checkout_id = p_checkout_id
    for update;
    if found then
      if existing_order.reservation_id is distinct from p_reservation_id then
        raise exception 'ID checkout ini sudah digunakan untuk transaksi lain.';
      end if;
      return jsonb_build_object(
        'order_id', existing_order.id,
        'reservation_id', p_reservation_id,
        'reservation_name', existing_order.reservation_name,
        'reservation_status', reservation_row.status,
        'deposit_remaining', reservation_row.deposit_balance,
        'deposit_applied', existing_order.deposit_applied,
        'amount_due', greatest(existing_order.total - existing_order.deposit_applied, 0),
        'customer_name', existing_order.customer_name,
        'order_type', existing_order.order_type,
        'payment_method_title', existing_order.payment_method_title,
        'cash_received', existing_order.cash_received,
        'change_due', existing_order.change_due,
        'subtotal', existing_order.subtotal,
        'discount_amount', existing_order.discount_amount,
        'tax', existing_order.tax,
        'additional_fee', existing_order.additional_fee,
        'total', existing_order.total,
        'display_order_number', existing_order.display_order_number,
        'created_at', existing_order.created_at,
        'recipe_mismatch_count', existing_order.recipe_mismatch_count
      );
    end if;

    if jsonb_typeof(p_items) is distinct from 'array' then
      raise exception 'Format keranjang tidak valid.';
    end if;
    checkout_items := coalesce(p_items, '[]'::jsonb);
    if reservation_row.bill_mode = 'open_bill' then
      perform 1
      from public.kasir_reservation_pending_orders
      where reservation_id = p_reservation_id
      for update;
      select coalesce(sum(jsonb_array_length(items)), 0)
      into pending_item_count
      from public.kasir_reservation_pending_orders as pending
      where pending.reservation_id = p_reservation_id;
      select count(*)
      into client_pending_item_count
      from jsonb_array_elements(p_items) as client_item(value)
      where client_item.value ? 'pending_order_id';
      if pending_item_count <> client_pending_item_count
        or exists (
          select 1
          from public.kasir_reservation_pending_orders as pending
          cross join lateral jsonb_array_elements(pending.items) as saved_item(value)
          where pending.reservation_id = p_reservation_id
            and not exists (
              select 1
              from jsonb_array_elements(p_items) as client_item(value)
              where client_item.value ->> 'pending_order_id' = pending.id::text
                and client_item.value ->> 'cart_item_id' = saved_item.value ->> 'cart_item_id'
                and client_item.value ->> 'product_id' = saved_item.value ->> 'product_id'
                and client_item.value ->> 'quantity' = saved_item.value ->> 'quantity'
                and coalesce(client_item.value -> 'recipe_choices', '[]'::jsonb)
                  = coalesce(saved_item.value -> 'recipe_choices', '[]'::jsonb)
            )
        ) then
        raise exception 'Bill Open Bill berubah. Muat ulang keranjang tersimpan sebelum checkout.';
      end if;
    elsif exists (
      select 1
      from public.kasir_reservation_pending_orders
      where reservation_id = p_reservation_id
    ) then
      raise exception 'Reservasi Close Bill tidak dapat memiliki pesanan Open Bill tersimpan.';
    end if;

    base_method_id := p_payment_method_id;
    if base_method_id is null then
      select
        id,
        title,
        coalesce(
          payment_type,
          case when lower(trim(title)) in ('tunai', 'cash') then 'cash' else 'manual' end
        )
      into base_method_id, base_method_title, base_method_type
      from public.payment_methods
      where is_active
      order by (
        coalesce(
          payment_type,
          case when lower(trim(title)) in ('tunai', 'cash') then 'cash' else 'manual' end
        ) = 'cash'
      ) desc, sort_order, id
      limit 1;
      if base_method_id is null then
        raise exception 'Tambahkan metode pembayaran aktif sebelum checkout.';
      end if;
    else
      select
        title,
        coalesce(
          payment_type,
          case when lower(trim(title)) in ('tunai', 'cash') then 'cash' else 'manual' end
        )
      into base_method_title, base_method_type
      from public.payment_methods
      where id = base_method_id and is_active;
      if not found then
        raise exception 'Metode pembayaran tidak tersedia.';
      end if;
    end if;

    if base_method_type = 'cash' then
      if p_payment_method_id is null then
        base_cash_received := 999999999999;
      else
        base_cash_received := coalesce(p_cash_received, 0)
          + reservation_row.deposit_balance;
      end if;
    else
      base_cash_received := null;
    end if;

    checkout_result := public.checkout_kasir_order(
      p_checkout_id,
      p_customer_name,
      p_order_type,
      checkout_items,
      base_method_id,
      base_cash_received,
      p_promo_code,
      p_preparation_queue_enabled
    );
    if checkout_result is null or checkout_result ->> 'order_id' is null then
      raise exception 'Respons checkout Kasir tidak valid.';
    end if;
    order_row_id := (checkout_result ->> 'order_id')::bigint;
    deposit_applied_amount := least(
      reservation_row.deposit_balance,
      greatest(0, (checkout_result ->> 'total')::numeric)
    );
    amount_due := greatest(
      0,
      (checkout_result ->> 'total')::numeric - deposit_applied_amount
    );

    if p_payment_method_id is null and amount_due > 0 then
      raise exception 'Saldo DP berubah. Pilih metode pembayaran untuk sisa tagihan.';
    end if;

    if base_method_type = 'cash' and p_payment_method_id is not null then
      actual_cash_received := coalesce(p_cash_received, 0);
      if actual_cash_received < amount_due
        or actual_cash_received <> trunc(actual_cash_received) then
        raise exception 'Nominal tunai harus berupa angka bulat dan tidak boleh kurang dari sisa tagihan.';
      end if;
      actual_change_due := actual_cash_received - amount_due;
    elsif p_payment_method_id is null then
      base_method_title := 'DP Reservasi';
    end if;

    update public.orders
    set reservation_id = p_reservation_id,
        reservation_name = reservation_row.customer_name,
        deposit_applied = deposit_applied_amount,
        payment_method_id = case when p_payment_method_id is null then null else base_method_id end,
        payment_method_title = case
          when p_payment_method_id is null and deposit_applied_amount > 0 then 'DP Reservasi'
          when p_payment_method_id is null then 'Diskon/Promo'
          else base_method_title
        end,
        cash_received = actual_cash_received,
        change_due = actual_change_due
    where id = order_row_id;

    update public.kasir_reservations
    set deposit_balance = deposit_balance - deposit_applied_amount,
        status = 'in_progress',
        updated_at = now()
    where id = p_reservation_id
    returning status into reservation_status;
    delete from public.kasir_reservation_pending_orders
    where reservation_id = p_reservation_id;

    return checkout_result || jsonb_build_object(
      'reservation_id', p_reservation_id,
      'reservation_name', reservation_row.customer_name,
      'reservation_status', reservation_status,
      'deposit_applied', deposit_applied_amount,
      'amount_due', amount_due,
      'deposit_remaining', reservation_row.deposit_balance - deposit_applied_amount,
      'cash_received', actual_cash_received,
      'change_due', actual_change_due,
      'payment_method_title', case
        when p_payment_method_id is null then 'DP Reservasi'
        else base_method_title
      end
    );
  end;
  $$;
  alter function public.checkout_kasir_reservation_order(
    uuid, text, text, jsonb, bigint, numeric, uuid, text, boolean
  ) owner to postgres;
  revoke all on function public.checkout_kasir_reservation_order(
    uuid, text, text, jsonb, bigint, numeric, uuid, text, boolean
  ) from public, anon;
  grant execute on function public.checkout_kasir_reservation_order(
    uuid, text, text, jsonb, bigint, numeric, uuid, text, boolean
  ) to authenticated;

  -- The first outlet keeps existing rows. New outlets are created without operational data.

  begin;

  create table if not exists public.outlets (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(trim(name)) between 1 and 100),
    active_until date,
    active_until_time time without time zone not null default '00:00:00',
    settings jsonb not null default
      '{"timezone":"Asia/Jakarta","currency":"IDR","receipt":{"copies":1},"inventoryMode":"Daily","inventoryModeEffectiveDate":null}'::jsonb
      check (jsonb_typeof(settings) = 'object'),
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now()
  );
  alter table public.outlets
    alter column settings set default
    '{"timezone":"Asia/Jakarta","currency":"IDR","receipt":{"copies":1},"inventoryMode":"Daily","inventoryModeEffectiveDate":null}'::jsonb;
  alter table public.outlets
    add column if not exists active_until date;
  alter table public.outlets
    add column if not exists active_until_time time without time zone not null default '00:00:00';
  update public.outlets
  set settings = jsonb_set(
    jsonb_set(settings, '{inventoryMode}', coalesce(settings -> 'inventoryMode', '"Daily"'::jsonb), true),
    '{inventoryModeEffectiveDate}', coalesce(settings -> 'inventoryModeEffectiveDate', 'null'::jsonb), true
  )
  where not (settings ? 'inventoryMode')
    or not (settings ? 'inventoryModeEffectiveDate');

  create unique index if not exists outlets_name_ci_uidx
    on public.outlets (lower(trim(name)));

  insert into public.outlets (id, name)
  values (
    '8ad01250-848e-4e56-901a-14f0d7b6e001',
    'KoPinisi Coffee & Eatery'
  )
  on conflict (id) do nothing;

  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'cti_rpc_owner') then
      execute 'create role cti_rpc_owner nologin inherit nosuperuser nobypassrls';
    end if;
  end;
  $$;
  grant authenticated to cti_rpc_owner;
  grant usage, create on schema public to cti_rpc_owner;
  grant usage on schema auth to cti_rpc_owner;
  grant select (id, email, raw_app_meta_data, raw_user_meta_data)
    on auth.users to cti_rpc_owner;
  grant usage, select, update on all sequences in schema public to cti_rpc_owner;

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

  create or replace function public.current_inventory_mode()
  returns text
  language plpgsql
  stable
  set search_path = public, pg_temp
  as $$
  declare
    actor_outlet_id uuid := public.current_outlet_id();
    outlet_settings jsonb;
    target_mode text;
    previous_mode text;
    effective_date_text text;
    effective_date date;
    jakarta_today date := (now() at time zone 'Asia/Jakarta')::date;
  begin
    if actor_outlet_id is null then
      raise exception 'Pilih outlet sebelum mengakses inventory.';
    end if;

    select outlet.settings
    into outlet_settings
    from public.outlets as outlet
    where outlet.id = actor_outlet_id;
    if not found then
      raise exception 'Outlet aktif tidak ditemukan.';
    end if;

    target_mode := outlet_settings ->> 'inventoryMode';
    if target_mode is null or target_mode not in ('Daily', 'Monthly') then
      target_mode := 'Daily';
    end if;
    effective_date_text := outlet_settings ->> 'inventoryModeEffectiveDate';
    if effective_date_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      begin
        effective_date := effective_date_text::date;
      exception when others then
        effective_date := null;
      end;
    end if;

    if effective_date is not null and effective_date > jakarta_today then
      previous_mode := outlet_settings ->> 'inventoryModePrevious';
      if previous_mode in ('Daily', 'Monthly') then
        return previous_mode;
      end if;
      return 'Daily';
    end if;
    return target_mode;
  end;
  $$;

  create or replace function public.enforce_current_outlet()
  returns trigger
  language plpgsql
  set search_path = public, pg_temp
  as $$
  declare
    actor_outlet_id uuid := public.current_outlet_id();
  begin
    if actor_outlet_id is null then
      raise exception 'Pilih outlet sebelum mengakses data outlet.';
    end if;

    if tg_op = 'INSERT' then
      if new.outlet_id is null then
        new.outlet_id := actor_outlet_id;
      elsif new.outlet_id <> actor_outlet_id then
        raise exception 'Data tidak dapat dibuat di luar outlet aktif.';
      end if;
    elsif new.outlet_id is distinct from old.outlet_id
      or old.outlet_id <> actor_outlet_id then
      raise exception 'Data outlet tidak dapat dipindahkan atau diubah lintas outlet.';
    end if;

    return new;
  end;
  $$;

  do $$
  declare
    tenant_table text;
    tenant_tables text[] := array[
      'inventory_sessions',
      'work_schedules',
      'schedule_shift_swap_requests',
      'schedule_leave_requests',
      'attendance_records',
      'attendance_location_settings',
      'inventory_daily_movements',
      'inventory_monthly_closings',
      'inventory_catalog_items',
      'inventory_catalog_source_state',
      'inventory_area_columns',
      'barista_recipes_shared',
      'categories',
      'kasir_menu_groups',
      'products',
      'payment_methods',
      'kasir_shifts',
      'kasir_reservations',
      'reservation_deposits',
      'kasir_reservation_pending_orders',
      'orders',
      'order_items',
      'kasir_preparation_orders',
      'order_item_refunds',
      'kasir_charges',
      'kasir_promotions',
      'order_promotions',
      'order_charges',
      'kasir_order_recipe_consumptions',
      'ingredients',
      'product_recipes',
      'stock_movements'
    ];
  begin
    foreach tenant_table in array tenant_tables loop
      execute format(
        'alter table public.%I add column if not exists outlet_id uuid references public.outlets(id)',
        tenant_table
      );
      -- This is a metadata-only backfill; don't revalidate historical rows or emit notifications.
      execute format('alter table public.%I disable trigger user', tenant_table);
      execute format(
        'update public.%I set outlet_id = %L::uuid where outlet_id is null',
        tenant_table,
        '8ad01250-848e-4e56-901a-14f0d7b6e001'
      );
      execute format('alter table public.%I enable trigger user', tenant_table);
      execute format(
        'alter table public.%I alter column outlet_id set not null',
        tenant_table
      );
      execute format('drop trigger if exists trg_enforce_current_outlet on public.%I', tenant_table);
      execute format(
        'create trigger trg_enforce_current_outlet before insert or update on public.%I '
        'for each row execute function public.enforce_current_outlet()',
        tenant_table
      );
      execute format(
        'alter table public.%I enable row level security',
        tenant_table
      );
      execute format(
        'alter table public.%I force row level security',
        tenant_table
      );
      execute format(
        'create index if not exists %I on public.%I (outlet_id)',
        tenant_table || '_outlet_id_idx',
        tenant_table
      );
      execute format(
        'drop policy if exists outlet_boundary on public.%I',
        tenant_table
      );
      execute format(
        'create policy outlet_boundary on public.%I as restrictive for all to authenticated '
        'using (outlet_id = public.current_outlet_id()) '
        'with check (outlet_id = public.current_outlet_id())',
        tenant_table
      );
    end loop;
  end;
  $$;

  alter table public.schedule_shift_swap_requests
    drop constraint if exists schedule_shift_swap_requests_week_start_fkey;
  alter table public.schedule_leave_requests
    drop constraint if exists schedule_leave_requests_week_start_fkey;
  alter table public.work_schedules
    drop constraint if exists work_schedules_pkey;
  alter table public.work_schedules
    add constraint work_schedules_pkey primary key (outlet_id, week_start);
  alter table public.schedule_shift_swap_requests
    add constraint schedule_shift_swap_requests_week_start_fkey
    foreign key (outlet_id, week_start)
    references public.work_schedules(outlet_id, week_start) on delete cascade;
  alter table public.schedule_leave_requests
    add constraint schedule_leave_requests_week_start_fkey
    foreign key (outlet_id, week_start)
    references public.work_schedules(outlet_id, week_start) on delete cascade;

  alter table public.attendance_location_settings
    drop constraint if exists attendance_location_settings_pkey;
  alter table public.attendance_location_settings
    add constraint attendance_location_settings_pkey primary key (outlet_id, id);
  alter table public.inventory_daily_movements
    drop constraint if exists inventory_daily_movements_pkey;
  alter table public.inventory_daily_movements
    add constraint inventory_daily_movements_pkey
    primary key (outlet_id, operational_date, area);
  create unique index if not exists inventory_monthly_closings_outlet_period_area_uidx
    on public.inventory_monthly_closings (outlet_id, period_start, area);

  create or replace function public.submit_monthly_inventory_movement(
    p_operational_date date,
    p_area text,
    p_items jsonb
  )
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_outlet_id uuid;
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    actor_name text := coalesce(
      nullif(trim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
      nullif(trim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
      nullif(trim(auth.jwt() ->> 'email'), ''),
      'Pengguna'
    );
    jakarta_today date := (now() at time zone 'Asia/Jakarta')::date;
    manual_fields text[] := array['in', 'unpredicted_out', 'waste', 'test_product', 'note'];
    submitted_item jsonb;
    existing_item jsonb;
    merged_item jsonb;
    field_name text;
    field_value jsonb;
    field_text text;
    item_name text;
    normalized_name text;
    seen_names text[] := '{}'::text[];
    item_index integer;
    item_found boolean;
    movement_items jsonb;
    movement_row public.inventory_daily_movements%rowtype;
  begin
    if actor_id is null then
      raise exception 'Sesi login diperlukan untuk menyimpan pergerakan inventory.';
    end if;
    if p_operational_date is null
      or p_operational_date <> jakarta_today
      or p_area is null
      or p_area not in ('waiter', 'kitchen', 'barista')
      or jsonb_typeof(p_items) is distinct from 'array'
      or jsonb_array_length(p_items) = 0 then
      raise exception 'Tanggal, area, atau daftar pergerakan inventory tidak valid.';
    end if;
    if actor_role not in ('admin', 'superadmin', 'waiter', 'kitchen', 'barista') then
      raise exception 'Role akun tidak memiliki akses inventory.';
    end if;
    if actor_role not in ('admin', 'superadmin') and actor_role <> p_area then
      raise exception 'Area inventory tidak sesuai dengan role akun.';
    end if;

    actor_outlet_id := public.current_outlet_id();
    if actor_outlet_id is null then
      raise exception 'Pilih outlet aktif sebelum menyimpan pergerakan inventory.';
    end if;
    if public.current_inventory_mode() <> 'Monthly' then
      raise exception 'Pergerakan tanpa tahap hanya tersedia saat mode inventory Monthly aktif.';
    end if;

    for submitted_item in
      select value from jsonb_array_elements(p_items) as payload_item(value)
    loop
      if jsonb_typeof(submitted_item) is distinct from 'object' then
        raise exception 'Setiap item pergerakan harus berupa objek.';
      end if;
      item_name := nullif(trim(submitted_item ->> 'name'), '');
      if item_name is null then
        raise exception 'Setiap item pergerakan harus memiliki nama.';
      end if;
      normalized_name := public.normalize_kasir_recipe_name(item_name);
      if normalized_name = any(seen_names) then
        raise exception 'Nama item pergerakan tidak boleh duplikat.';
      end if;
      if not exists (
        select 1
        from public.inventory_catalog_items as catalog_item
        where catalog_item.outlet_id = actor_outlet_id
          and catalog_item.area = p_area
          and public.normalize_kasir_recipe_name(catalog_item.name) = normalized_name
      ) then
        raise exception 'Item "%" tidak ditemukan di katalog area aktif.', item_name;
      end if;
      seen_names := array_append(seen_names, normalized_name);

      foreach field_name in array manual_fields
      loop
        if not (submitted_item ? field_name) then
          continue;
        end if;
        field_value := submitted_item -> field_name;
        if field_name = 'note' then
          if jsonb_typeof(field_value) is distinct from 'string'
            or length(submitted_item ->> field_name) > 1000 then
            raise exception 'Catatan pergerakan inventory tidak valid.';
          end if;
        else
          if jsonb_typeof(field_value) not in ('number', 'string') then
            raise exception 'Jumlah pergerakan inventory tidak valid.';
          end if;
          field_text := submitted_item ->> field_name;
          if field_text <> ''
            and field_text !~ '^([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$' then
            raise exception 'Jumlah pergerakan inventory harus nol atau lebih.';
          end if;
        end if;
      end loop;
    end loop;

    insert into public.inventory_daily_movements (
      outlet_id, operational_date, area, items, updated_by, updated_by_name
    ) values (
      actor_outlet_id, p_operational_date, p_area, '[]'::jsonb, actor_id, actor_name
    )
    on conflict (outlet_id, operational_date, area) do nothing;

    select movement.items
    into movement_items
    from public.inventory_daily_movements as movement
    where movement.outlet_id = actor_outlet_id
      and movement.operational_date = p_operational_date
      and movement.area = p_area
    for update;
    if not found then
      raise exception 'Pergerakan inventory tidak dapat dikunci untuk diperbarui.';
    end if;
    if jsonb_typeof(movement_items) is distinct from 'array' then
      raise exception 'Snapshot pergerakan inventory tersimpan tidak valid.';
    end if;

    for submitted_item in
      select value from jsonb_array_elements(p_items) as payload_item(value)
    loop
      item_name := trim(submitted_item ->> 'name');
      normalized_name := public.normalize_kasir_recipe_name(item_name);
      item_found := false;
      if jsonb_array_length(movement_items) > 0 then
        for item_index in 0..jsonb_array_length(movement_items) - 1
        loop
          existing_item := movement_items -> item_index;
          if jsonb_typeof(existing_item) = 'object'
            and public.normalize_kasir_recipe_name(existing_item ->> 'name') = normalized_name then
            merged_item := existing_item;
            foreach field_name in array manual_fields
            loop
              if submitted_item ? field_name then
                merged_item := jsonb_set(
                  merged_item,
                  array[field_name],
                  submitted_item -> field_name,
                  true
                );
              end if;
            end loop;
            movement_items := jsonb_set(
              movement_items,
              array[item_index::text],
              merged_item,
              false
            );
            item_found := true;
            exit;
          end if;
        end loop;
      end if;

      if not item_found then
        merged_item := jsonb_build_object('name', item_name);
        foreach field_name in array manual_fields
        loop
          if submitted_item ? field_name then
            merged_item := jsonb_set(
              merged_item,
              array[field_name],
              submitted_item -> field_name,
              true
            );
          end if;
        end loop;
        movement_items := movement_items || jsonb_build_array(merged_item);
      end if;
    end loop;

    update public.inventory_daily_movements as movement
    set items = movement_items,
        updated_by = actor_id,
        updated_by_name = actor_name
    where movement.outlet_id = actor_outlet_id
      and movement.operational_date = p_operational_date
      and movement.area = p_area
    returning movement.* into movement_row;

    return to_jsonb(movement_row);
  end;
  $$;
  alter function public.submit_monthly_inventory_movement(date, text, jsonb) owner to postgres;
  revoke all on function public.submit_monthly_inventory_movement(date, text, jsonb)
    from public, anon, authenticated;
  grant execute on function public.submit_monthly_inventory_movement(date, text, jsonb)
    to authenticated;

  drop index if exists public.inventory_sessions_date_area_shift_key;
  create unique index inventory_sessions_date_area_shift_key
    on public.inventory_sessions (outlet_id, operational_date, area, shift);
  alter table public.inventory_catalog_items
    drop constraint if exists inventory_catalog_items_area_name_key;
  alter table public.inventory_catalog_items
    add constraint inventory_catalog_items_area_name_key
    unique (outlet_id, area, name);
  alter table public.inventory_catalog_source_state
    drop constraint if exists inventory_catalog_source_state_pkey;
  alter table public.inventory_catalog_source_state
    add constraint inventory_catalog_source_state_pkey primary key (outlet_id, id);
  alter table public.inventory_area_columns
    drop constraint if exists inventory_area_columns_pkey;
  alter table public.inventory_area_columns
    add constraint inventory_area_columns_pkey primary key (outlet_id, area);
  create index if not exists inventory_catalog_items_outlet_area_name_uidx
    on public.inventory_catalog_items (outlet_id, area, name);
  create index if not exists barista_recipes_shared_outlet_active_area_uidx
    on public.barista_recipes_shared (outlet_id, is_active, recipe_area);
  alter table public.barista_recipes_shared
    drop constraint if exists barista_recipes_shared_pkey;
  alter table public.barista_recipes_shared
    add constraint barista_recipes_shared_pkey primary key (outlet_id, id);

  alter table public.categories drop constraint if exists categories_name_key;
  create unique index if not exists categories_outlet_name_uidx
    on public.categories (outlet_id, name);
  alter table public.kasir_menu_groups
    drop constraint if exists kasir_menu_groups_pkey;
  alter table public.kasir_menu_groups
    add constraint kasir_menu_groups_pkey primary key (outlet_id, name);
  alter table public.kasir_menu_groups disable trigger trg_enforce_current_outlet;
  insert into public.kasir_menu_groups (outlet_id, name)
  select outlet.id, group_name.name
  from public.outlets as outlet
  cross join (values ('Makanan'), ('Minuman')) as group_name(name)
  where not exists (
    select 1
    from public.kasir_menu_groups as existing_group
    where existing_group.outlet_id = outlet.id
  )
  on conflict (outlet_id, name) do nothing;
  alter table public.kasir_menu_groups enable trigger trg_enforce_current_outlet;
  alter table public.kasir_promotions drop constraint if exists kasir_promotions_code_key;
  create unique index if not exists kasir_promotions_outlet_code_uidx
    on public.kasir_promotions (outlet_id, code);
  drop index if exists public.payment_methods_title_ci_uidx;
  create unique index payment_methods_title_ci_uidx
    on public.payment_methods (outlet_id, lower(trim(title)));
  drop index if exists public.products_shared_recipe_id_uidx;
  create unique index products_shared_recipe_id_uidx
    on public.products (outlet_id, recipe_area, shared_recipe_id)
    where shared_recipe_id is not null;

  create or replace function public.enqueue_push_notification(
    p_event_key text,
    p_recipient_user_id uuid,
    p_title text,
    p_body text,
    p_data jsonb
  )
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_outlet_id uuid := public.current_outlet_id();
    recipient_metadata jsonb;
    recipient_outlet_id uuid;
  begin
    if auth.role() not in ('service_role', 'supabase_admin') then
      if actor_outlet_id is null then
        return;
      end if;

      select raw_app_meta_data
      into recipient_metadata
      from auth.users
      where id = p_recipient_user_id;

      if not found then
        return;
      end if;

      recipient_outlet_id := case
        when lower(coalesce(recipient_metadata ->> 'role', '')) = 'superadmin'
          then nullif(recipient_metadata ->> 'current_outlet_id', '')::uuid
        else nullif(recipient_metadata ->> 'outlet_id', '')::uuid
      end;
      if recipient_outlet_id is distinct from actor_outlet_id then
        return;
      end if;
    end if;

    insert into public.push_notification_outbox(
      event_key, recipient_user_id, title, body, data
    )
    values (
      p_event_key, p_recipient_user_id, p_title, p_body, coalesce(p_data, '{}'::jsonb)
    )
    on conflict (event_key) do nothing;
  end;
  $$;

  create or replace function public.complete_kasir_preparation_order(p_ticket_id uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    actor_id uuid := auth.uid();
    actor_outlet_id uuid := public.current_outlet_id();
    actor_role text := lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', ''));
    ticket_row public.kasir_preparation_orders%rowtype;
    recipient record;
  begin
    if actor_id is null or actor_outlet_id is null
      or actor_role not in ('barista', 'kitchen') then
      raise exception 'Hanya role Barista atau Kitchen yang dapat menyelesaikan pesanan.';
    end if;

    select * into ticket_row
    from public.kasir_preparation_orders
    where id = p_ticket_id
      and outlet_id = actor_outlet_id
    for update;
    if not found then
      raise exception 'Pesanan tidak ditemukan.';
    end if;
    if ticket_row.station <> actor_role then
      raise exception 'Pesanan ini bukan untuk bagian kamu.';
    end if;

    if ticket_row.status = 'pending' then
      update public.kasir_preparation_orders
      set status = 'completed',
          completed_at = now(),
          completed_by = actor_id
      where id = ticket_row.id
        and outlet_id = actor_outlet_id
      returning * into ticket_row;

      for recipient in
        select distinct recipient_user_id, id as previous_notification_tag
        from public.push_notification_outbox
        where data ->> 'page' = 'orders'
          and data ->> 'preparation_order_id' = ticket_row.id::text
      loop
        perform public.enqueue_push_notification(
          'kasir-preparation-cancel:' || ticket_row.id::text || ':' || recipient.recipient_user_id::text,
          recipient.recipient_user_id,
          'Pesanan selesai',
          'Pesanan #' || coalesce(ticket_row.display_order_number::text, ticket_row.order_id::text) || ' sudah selesai dibuat.',
          jsonb_build_object(
            'page', 'orders',
            'action', 'cancel_preparation_order',
            'preparation_order_id', ticket_row.id::text,
            'previous_notification_tag', recipient.previous_notification_tag::text
          )
        );
      end loop;
    end if;

    return to_jsonb(ticket_row);
  end;
  $$;

  do $$
  declare
    tenant_table text;
    tenant_tables text[] := array[
      'inventory_sessions',
      'work_schedules',
      'schedule_shift_swap_requests',
      'schedule_leave_requests',
      'attendance_records',
      'attendance_location_settings',
      'inventory_daily_movements',
      'inventory_monthly_closings',
      'inventory_catalog_items',
      'inventory_catalog_source_state',
      'inventory_area_columns',
      'barista_recipes_shared',
      'categories',
      'kasir_menu_groups',
      'products',
      'payment_methods',
      'kasir_shifts',
      'kasir_reservations',
      'reservation_deposits',
      'kasir_reservation_pending_orders',
      'orders',
      'order_items',
      'kasir_preparation_orders',
      'order_item_refunds',
      'kasir_charges',
      'kasir_promotions',
      'order_promotions',
      'order_charges',
      'kasir_order_recipe_consumptions',
      'ingredients',
      'product_recipes',
      'stock_movements'
    ];
  begin
    foreach tenant_table in array tenant_tables loop
      execute format(
        'drop policy if exists outlet_rpc_scope on public.%I',
        tenant_table
      );
      execute format(
        'create policy outlet_rpc_scope on public.%I as permissive for all to cti_rpc_owner '
        'using (outlet_id = public.current_outlet_id()) '
        'with check (outlet_id = public.current_outlet_id())',
        tenant_table
      );
      execute format(
        'grant all privileges on public.%I to cti_rpc_owner',
        tenant_table
      );
    end loop;
  end;
  $$;

  grant select, insert, update on public.inventory_sessions to authenticated;
  grant select, insert, update on public.work_schedules to authenticated;

  grant select on public.push_notification_outbox to cti_rpc_owner;
  drop policy if exists outlet_rpc_scope on public.push_notification_outbox;
  create policy outlet_rpc_scope on public.push_notification_outbox
  as permissive for select to cti_rpc_owner
  using (true);

  grant select, insert, update, delete
    on public.push_notification_devices to cti_rpc_owner;
  drop policy if exists outlet_rpc_scope on public.push_notification_devices;
  drop policy if exists push_notification_devices_select_own on public.push_notification_devices;
  drop policy if exists push_notification_devices_insert_own on public.push_notification_devices;
  drop policy if exists push_notification_devices_update_registered on public.push_notification_devices;
  drop policy if exists push_notification_devices_delete_own on public.push_notification_devices;
  create policy push_notification_devices_select_own on public.push_notification_devices
  as permissive for select to cti_rpc_owner
  using (true);
  create policy push_notification_devices_insert_own on public.push_notification_devices
  as permissive for insert to cti_rpc_owner
  with check (user_id = auth.uid());
  create policy push_notification_devices_update_registered on public.push_notification_devices
  as permissive for update to cti_rpc_owner
  using (true)
  with check (user_id = auth.uid());
  create policy push_notification_devices_delete_own on public.push_notification_devices
  as permissive for delete to cti_rpc_owner
  using (user_id = auth.uid());

  alter table public.outlets enable row level security;
  alter table public.outlets force row level security;
  grant select on public.outlets to authenticated;
  grant all on public.outlets to service_role;
  drop policy if exists outlet_directory_read on public.outlets;
  create policy outlet_directory_read on public.outlets
  for select to authenticated
  using (
    (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'superadmin'
      and id = nullif(auth.jwt() -> 'app_metadata' ->> 'current_outlet_id', '')::uuid
    )
    or (
      lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'superadmin'
      and id = nullif(auth.jwt() -> 'app_metadata' ->> 'outlet_id', '')::uuid
    )
  );

  drop policy if exists "barista admin insert kasir menu images" on storage.objects;
  create policy "barista admin insert kasir menu images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'kasir-menu-images'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    and exists (
      select 1
      from public.outlets
      where id = public.current_outlet_id()
        and coalesce(settings -> 'recipeImageUploadsEnabled', 'true'::jsonb) = 'true'::jsonb
    )
    and name ~ '^(barista|kitchen)/[0-9]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  );

  drop policy if exists "attendance users can read own photos and admin all" on storage.objects;
  create policy "attendance users can read own photos and admin all"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'attendance-photos'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) <> 'kasir'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (
        lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
        and exists (
          select 1
          from public.attendance_records
          where clock_in_photo_path = name or clock_out_photo_path = name
        )
      )
    )
  );

  drop policy if exists "attendance admins can delete photos" on storage.objects;
  create policy "attendance admins can delete photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'attendance-photos'
    and lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) in ('admin', 'superadmin')
    and exists (
      select 1
      from public.attendance_records
      where clock_in_photo_path = name or clock_out_photo_path = name
    )
  );

  update auth.users
  set raw_app_meta_data = (
    coalesce(raw_app_meta_data, '{}'::jsonb) - 'outlet_id' - 'current_outlet_id'
  ) || jsonb_build_object('outlet_id', '8ad01250-848e-4e56-901a-14f0d7b6e001')
  where coalesce(raw_app_meta_data ->> 'outlet_id', '') = ''
    and lower(coalesce(raw_app_meta_data ->> 'role', '')) <> 'superadmin';

  create or replace function public.delete_outlet_cascade(p_outlet_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    remaining_tables text[];
    table_to_delete text;
  begin
    if coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'Hanya service role yang dapat menghapus outlet.';
    end if;
    if p_outlet_id is null then
      raise exception 'ID outlet tidak valid.';
    end if;
    if not exists (select 1 from public.outlets where id = p_outlet_id) then
      raise exception 'Outlet tidak ditemukan.';
    end if;

    select array_agg(table_row.relname order by table_row.relname)
    into remaining_tables
    from pg_class as table_row
    join pg_namespace as schema_row on schema_row.oid = table_row.relnamespace
    where schema_row.nspname = 'public'
      and table_row.relkind in ('r', 'p')
      and table_row.relname <> 'outlets'
      and exists (
        select 1
        from pg_attribute as column_row
        where column_row.attrelid = table_row.oid
          and column_row.attname = 'outlet_id'
          and not column_row.attisdropped
      );

    while coalesce(cardinality(remaining_tables), 0) > 0 loop
      select candidate.table_name
      into table_to_delete
      from unnest(remaining_tables) as candidate(table_name)
      where not exists (
        select 1
        from pg_constraint as foreign_key
        join pg_class as child_table on child_table.oid = foreign_key.conrelid
        join pg_namespace as child_schema on child_schema.oid = child_table.relnamespace
        join pg_class as parent_table on parent_table.oid = foreign_key.confrelid
        join pg_namespace as parent_schema on parent_schema.oid = parent_table.relnamespace
        where foreign_key.contype = 'f'
          and child_schema.nspname = 'public'
          and parent_schema.nspname = 'public'
          and child_table.relname = any(remaining_tables)
          and parent_table.relname = candidate.table_name
          and child_table.relname <> candidate.table_name
      )
      order by candidate.table_name
      limit 1;

      if table_to_delete is null then
        raise exception 'Relasi data outlet membentuk siklus; penghapusan dibatalkan.';
      end if;

      execute format('delete from public.%I where outlet_id = $1', table_to_delete)
        using p_outlet_id;
      remaining_tables := array_remove(remaining_tables, table_to_delete);
      table_to_delete := null;
    end loop;

    delete from public.outlets where id = p_outlet_id;
    if not found then
      raise exception 'Outlet gagal dihapus.';
    end if;
  end;
  $$;
  alter function public.delete_outlet_cascade(uuid) owner to postgres;
  revoke all on function public.delete_outlet_cascade(uuid) from public, anon, authenticated;
  grant execute on function public.delete_outlet_cascade(uuid) to service_role;

  create or replace function public.is_outlet_closed_day(p_date date)
  returns boolean
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    closed_days jsonb;
    weekday integer := extract(dow from p_date)::integer;
  begin
    select outlet.settings #> '{workSchedule,closedDays}'
    into closed_days
    from public.outlets as outlet
    where outlet.id = public.current_outlet_id();

    if jsonb_typeof(closed_days) is distinct from 'array' then
      return false;
    end if;

    return exists (
      select 1
      from jsonb_array_elements_text(closed_days) as closed_day(value)
      where closed_day.value ~ '^[0-6]$'
        and closed_day.value::integer = weekday
    );
  end;
  $$;
  alter function public.is_outlet_closed_day(date) owner to postgres;
  revoke all on function public.is_outlet_closed_day(date) from public, anon;
  grant execute on function public.is_outlet_closed_day(date) to authenticated, cti_rpc_owner;

  create or replace function public.inventory_stages_for_schedule_shift(
    p_inventory_area text,
    p_shift_code text
  )
  returns text[]
  language plpgsql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  declare
    work_schedule jsonb;
    shift_templates jsonb;
    template jsonb;
    stages jsonb;
    result text[];
    shift_code text := upper(trim(coalesce(p_shift_code, '')));
  begin
    select outlet.settings #> '{workSchedule}'
    into work_schedule
    from public.outlets as outlet
    where outlet.id = public.current_outlet_id();

    if work_schedule ->> 'version' = '2' then
      shift_templates := work_schedule -> 'shiftTemplates';
      template := shift_templates -> shift_code;
      if jsonb_typeof(template) is distinct from 'object' then
        return '{}'::text[];
      end if;
      stages := template #> array['inventoryStagesByRole', p_inventory_area];
      if jsonb_typeof(stages) is distinct from 'array' then
        return '{}'::text[];
      end if;
      select coalesce(array_agg(stage.value), '{}'::text[])
      into result
      from jsonb_array_elements_text(stages) as stage(value)
      where stage.value in ('Opening', 'Middle', 'Closing');
      return result;
    end if;

    return '{}'::text[];
  end;
  $$;
  alter function public.inventory_stages_for_schedule_shift(text, text) owner to postgres;
  revoke all on function public.inventory_stages_for_schedule_shift(text, text) from public, anon;
  grant execute on function public.inventory_stages_for_schedule_shift(text, text) to authenticated, cti_rpc_owner;

  create or replace function public.enforce_inventory_shift_window(
    p_inventory_area text,
    p_operational_date date,
    p_inventory_shift text
  )
  returns void language plpgsql as $$
  declare
    actor_role text := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'waiter');
    shift_code text;
    allowed_stages text[];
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
    is_closing_grace := actor_role in ('waiter', 'barista', 'kitchen')
      and p_inventory_shift = 'Closing'
      and p_operational_date = jakarta_date - 1
      and minute_of_day = 0
      and not public.is_outlet_closed_day(jakarta_date)
      and not public.is_outlet_closed_day(p_operational_date);
    if p_operational_date <> jakarta_date and not is_closing_grace then
      raise exception 'Tanggal operasional hanya boleh hari ini, kecuali Closing Evening sampai pukul 00.00 hari berikutnya (Asia/Jakarta).';
    end if;
    if p_inventory_shift not in ('Opening', 'Closing', 'Middle') then
      raise exception 'Shift inventory tidak valid.';
    end if;
    if actor_role not in ('admin', 'superadmin', 'tester', 'waiter', 'kitchen', 'barista') then
      raise exception 'Role akun tidak memiliki akses inventory.';
    end if;
    if actor_role not in ('admin', 'superadmin', 'tester') and p_inventory_area <> actor_role then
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
    if actor_role in ('admin', 'superadmin', 'tester') then
      return;
    end if;
    if public.is_outlet_closed_day(p_operational_date)
      or public.is_outlet_closed_day(jakarta_date) then
      raise exception 'Outlet libur. Role ini hanya dapat melihat data.';
    end if;

    shift_code := public.inventory_schedule_code(actor_role, p_operational_date);
    if shift_code is null then
      raise exception 'Jadwal shift hari ini belum tersedia untuk akun ini.';
    end if;
    if shift_code = 'OFF' then
      raise exception 'Shift OFF. Inventory tidak dapat diisi.';
    end if;
    allowed_stages := public.inventory_stages_for_schedule_shift(actor_role, shift_code);
    if not (p_inventory_shift = any(allowed_stages)) then
      raise exception 'Shift ini tidak dipetakan untuk tahap inventory tersebut.';
    end if;
    if is_closing_grace and not ('Closing' = any(allowed_stages)) then
      raise exception 'Waktu tambahan pukul 00.00 hanya berlaku untuk shift yang dipetakan ke Closing.';
    end if;
  end;
  $$;

  grant cti_rpc_owner to postgres;

  do $$
  declare
    function_signature text;
  begin
    for function_signature in
      select procedure.oid::regprocedure::text
      from pg_proc as procedure
      join pg_namespace as namespace on namespace.oid = procedure.pronamespace
      where namespace.nspname = 'public'
        and procedure.prosecdef
        and procedure.proowner <> (
          select role.oid from pg_roles as role where role.rolname = 'cti_rpc_owner'
        )
        and procedure.proname not in (
          'is_outlet_closed_day',
          'inventory_stages_for_schedule_shift',
          'schedule_account_division',
          'delete_outlet_cascade',
          'claim_push_notification_outbox',
          'enqueue_push_notification',
          'enqueue_kasir_preparation_order',
          'enqueue_shift_swap_push_notifications',
          'enqueue_leave_push_notifications',
          'wake_push_notification_worker',
          'purge_completed_kasir_preparation_orders'
        )
    loop
      execute format('alter function %s owner to cti_rpc_owner', function_signature);
    end loop;
  end;
  $$;

  revoke cti_rpc_owner from postgres;

  commit;
