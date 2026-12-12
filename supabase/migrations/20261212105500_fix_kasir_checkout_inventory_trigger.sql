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
  perform public.enforce_inventory_shift_window(
    new.area,
    new.operational_date,
    'Middle'
  );
  new.updated_at := now();
  return new;
end;
$$;
