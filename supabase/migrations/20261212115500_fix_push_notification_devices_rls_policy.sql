begin;

drop policy if exists outlet_rpc_scope on public.push_notification_devices;
create policy outlet_rpc_scope on public.push_notification_devices
as permissive for all to cti_rpc_owner
using (user_id = auth.uid())
with check (user_id = auth.uid());

commit;
