begin;

drop policy if exists push_notification_devices_select_own
  on public.push_notification_devices;
create policy push_notification_devices_select_own
  on public.push_notification_devices
as permissive for select to cti_rpc_owner
using (true);

commit;
