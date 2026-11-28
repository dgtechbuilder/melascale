-- Partner logins: link each partner (a row in public.clients) to the catalogue games it backs.
--
-- The MelaPress catalogue already names each game's partners as plain text
-- (public.games.partners, e.g. {"Africa Union","Paritty"}). This adds the real link, so a
-- partner's people (public.client_users) can sign in and see every game their organisation backs,
-- with or without a brand campaign in it.
--
-- What a backer can see for a game it backs: the game's own Mela Scale settings and its
-- session-level analytics (sessions, players, play time, by day, platform and region) through
-- rollup_daily and ingest_health. Placement-level numbers stay limited to the partner's own
-- campaigns, so a backer never sees another brand's placements, reach or raw events.
--
-- Additive only: one new table, and client_can_see_game() also answers yes for backed games.
-- Nothing in public.games or the TemoLima tables changes.

create table public.partner_games (
  client_id uuid not null references public.clients (id) on delete cascade,
  game_id uuid not null references public.games (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (client_id, game_id)
);
create index partner_games_game_idx on public.partner_games (game_id);

alter table public.partner_games enable row level security;

create policy partner_games_read on public.partner_games for select to authenticated
  using (public.is_staff() or client_id = any (public.my_client_ids()));
create policy partner_games_write on public.partner_games for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

revoke all on public.partner_games from public, anon, authenticated;
grant select, insert, delete on public.partner_games to authenticated;

-- A client user can see a game when their organisation has an active campaign in it
-- (as before) or backs it.
create or replace function public.client_can_see_game(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.campaigns c
    where c.game_id = p_game and c.status = 'active' and c.client_id = any (public.my_client_ids())
  ) or exists (
    select 1 from public.partner_games pg
    where pg.game_id = p_game and pg.client_id = any (public.my_client_ids())
  )
$$;

-- Link existing partner accounts to the games whose catalogue partner list names them
-- (case-insensitive exact match on the name). New ones are linked from the admin portal.
insert into public.partner_games (client_id, game_id)
select c.id, g.id
from public.clients c
join public.games g on exists (
  select 1 from unnest(coalesce(g.partners, '{}')) p where lower(trim(p)) = lower(trim(c.name))
)
on conflict do nothing;
