begin;

drop policy if exists outlet_rpc_scope on public.push_notification_devices;
drop policy if exists push_notification_devices_select_own on public.push_notification_devices;
drop policy if exists push_notification_devices_insert_own on public.push_notification_devices;
drop policy if exists push_notification_devices_update_registered on public.push_notification_devices;
drop policy if exists push_notification_devices_delete_own on public.push_notification_devices;

create policy push_notification_devices_select_own on public.push_notification_devices
as permissive for select to cti_rpc_owner
using (user_id = auth.uid());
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

commit;
