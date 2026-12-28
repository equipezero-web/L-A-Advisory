-- Durable, atomic checkout rate limiting for authenticated users.
-- Limits: 5 attempts per rolling 10 minutes and 20 attempts per rolling 24 hours.

create table if not exists public.checkout_request_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists checkout_request_events_user_created_idx
  on public.checkout_request_events (user_id, created_at desc);

create index if not exists checkout_request_events_created_at_idx
  on public.checkout_request_events (created_at);

alter table public.checkout_request_events enable row level security;

revoke all on table public.checkout_request_events from public, anon, authenticated;
grant select, insert, delete on table public.checkout_request_events to service_role;

create or replace function public.consume_checkout_rate_limit(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_recent_count integer;
  v_daily_count integer;
begin
  if p_user_id is null then
    return false;
  end if;

  -- Serialize concurrent checkout attempts for the same account.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select count(*)::integer
    into v_recent_count
    from public.checkout_request_events
   where user_id = p_user_id
     and created_at > now() - interval '10 minutes';

  select count(*)::integer
    into v_daily_count
    from public.checkout_request_events
   where user_id = p_user_id
     and created_at > now() - interval '24 hours';

  if v_recent_count >= 5 or v_daily_count >= 20 then
    return false;
  end if;

  insert into public.checkout_request_events (user_id)
  values (p_user_id);

  -- Opportunistic retention cleanup; old rows do not affect either limit.
  delete from public.checkout_request_events
   where created_at < now() - interval '48 hours';

  return true;
end;
$function$;

revoke all on function public.consume_checkout_rate_limit(uuid) from public, anon, authenticated;
grant execute on function public.consume_checkout_rate_limit(uuid) to service_role;
