-- Links two bookings as a replacement pair within a single transaction,
-- satisfying the deferred enforce_booking_replacement_link constraint.

create or replace function public.link_booking_replacement(
  p_old_booking_id uuid,
  p_new_booking_id uuid
) returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.bookings
  set replaced_by_booking_id = p_new_booking_id
  where id = p_old_booking_id;

  update public.bookings
  set replaces_booking_id = p_old_booking_id
  where id = p_new_booking_id;
end;
$$;
