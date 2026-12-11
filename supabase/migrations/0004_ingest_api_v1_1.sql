-- Mela Scale ingest API v1.1: safe retries, level progression and custom game events.
-- Additive: two nullable columns, a wider type check, a unique index and one read function.
-- Existing rows, policies and functions (rollup_daily, unique_reach, ingest_health) are unchanged;
-- rollup_daily already ignores event types it doesn't count, so brand dashboards read the same numbers.
--
-- Apply this BEFORE deploying the matching ingest function (it writes event_id and name).

-- event_id: a client-made id per event. A batch that is retried after a timeout is stored once.
-- name: the level for progression events, the event name for custom events.
alter table public.events add column if not exists event_id text;
alter table public.events add column if not exists name text;

alter table public.events drop constraint if exists events_type_check;
alter table public.events add constraint events_type_check check (type in (
  'session_start', 'session_end', 'impression', 'viewable', 'interaction', 'click', 'conversion',
  'progression', 'custom'
));
alter table public.events drop constraint if exists events_event_id_check;
alter table public.events add constraint events_event_id_check check (event_id is null or event_id ~ '^[A-Za-z0-9_-]{8,64}$');

-- Deduplication. NULL event_ids never collide, so events from older SDK builds still insert.
create unique index if not exists events_game_event_id_key on public.events (game_id, event_id);

-- Progression and custom events, read per game and date range.
create index if not exists events_game_named_ts_idx on public.events (game_id, type, ts)
  where type in ('progression', 'custom');

-- Counts of progression and custom events for one game (Kunta Content staff only).
-- One row per (type, name, status); status is start / complete / fail for progression, null for custom.
create or replace function public.event_breakdown(p_game uuid, p_from date, p_to date)
returns table (type text, name text, status text, events bigint, players bigint, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then
    raise exception 'Only Kunta Content staff can read game event breakdowns' using errcode = '42501';
  end if;
  return query
  select e.type, e.name,
         case when e.type = 'progression' then e.props ->> 'status' end,
         count(*),
         count(distinct coalesce(e.player_id, e.session_id)),
         max(e.ts)
  from public.events e
  where e.game_id = p_game
    and e.type in ('progression', 'custom')
    and e.ts >= p_from::timestamptz and e.ts < (p_to + 1)::timestamptz
  group by 1, 2, 3
  order by 4 desc
  limit 500;
end
$$;

revoke all on function public.event_breakdown(uuid, date, date) from public, anon;
grant execute on function public.event_breakdown(uuid, date, date) to authenticated;
