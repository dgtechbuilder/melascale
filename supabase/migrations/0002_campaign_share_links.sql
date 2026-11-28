-- Read-only share links for campaign results.
--
-- Someone who can see a campaign (Kunta Content staff, or a user of the campaign's client)
-- creates a link; anyone holding the link can view that campaign's results page without
-- signing in, and can't change anything. Links can expire and can be revoked at any time.
--
-- The link carries a random token (144 bits). Only its SHA-256 hash is stored, the same way
-- API keys are, so the full link is shown once when it is created and can't be read back.
-- A link stops working when it is revoked, when it expires, when its campaign is turned
-- back into a draft, or when the campaign is deleted.
--
-- Additive only: one new table and new functions. Nothing in 0001 is changed.

create table public.campaign_share_links (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  label text not null default 'Shared link',
  prefix text not null,                    -- first characters of the token, to tell links apart
  token_hash text not null unique,         -- sha256 hex of the token; the token itself is never stored
  created_by text,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_viewed_at timestamptz,
  view_count int not null default 0
);
create index campaign_share_links_campaign_idx on public.campaign_share_links (campaign_id);

-- ── who may share a campaign ─────────────────────────────────────────────
-- Staff can share any campaign; client users can share their own client's active campaigns.
-- Partner accounts, when they exist, should be added here: every share function and the
-- table's read policy go through this one check.
create or replace function public.can_share_campaign(p_campaign uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_staff() or exists (
    select 1 from public.campaigns c
    where c.id = p_campaign and c.status = 'active' and c.client_id = any (public.my_client_ids())
  )
$$;

alter table public.campaign_share_links enable row level security;

-- Read only. Links are created and revoked through the functions below.
create policy campaign_share_links_read on public.campaign_share_links for select to authenticated
  using (public.can_share_campaign(campaign_id));

-- ── creating and revoking links ──────────────────────────────────────────

create or replace function public.create_share_link(p_campaign uuid, p_label text default null, p_expires_at timestamptz default null)
returns table (id uuid, token text, prefix text, created_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_token text;
  v_row public.campaign_share_links;
begin
  if not public.can_share_campaign(p_campaign) then
    raise exception 'Not allowed to share this campaign' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campaigns c where c.id = p_campaign and c.status = 'active') then
    raise exception 'Draft campaigns can''t be shared' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'The expiry date is in the past' using errcode = '22023';
  end if;
  -- 18 random bytes as URL-safe base64: 24 characters, no padding.
  v_token := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
  insert into public.campaign_share_links (campaign_id, label, prefix, token_hash, created_by, expires_at)
  values (p_campaign, coalesce(nullif(trim(p_label), ''), 'Shared link'), left(v_token, 6),
          encode(extensions.digest(v_token, 'sha256'), 'hex'), nullif(public.current_email(), ''), p_expires_at)
  returning * into v_row;
  return query select v_row.id, v_token, v_row.prefix, v_row.created_at;
end
$$;

create or replace function public.revoke_share_link(p_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_campaign uuid;
begin
  select l.campaign_id into v_campaign from public.campaign_share_links l where l.id = p_id;
  if v_campaign is null or not public.can_share_campaign(v_campaign) then
    raise exception 'Not allowed to revoke this link' using errcode = '42501';
  end if;
  update public.campaign_share_links set revoked_at = now() where id = p_id and revoked_at is null;
end
$$;

-- ── reading a campaign through a link (no sign-in) ───────────────────────

-- The campaign a working token opens, or null. Internal: not callable from the API.
create or replace function public.share_link_campaign(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select l.campaign_id
  from public.campaign_share_links l
  join public.campaigns c on c.id = l.campaign_id
  where l.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now())
    and c.status = 'active'
$$;

-- The campaign, its client's name, its game and its placements. Counts the view.
-- Returns null for an unknown, revoked or expired link (the page shows one message for all).
create or replace function public.shared_campaign(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_campaign uuid := public.share_link_campaign(p_token);
  v_out jsonb;
begin
  if v_campaign is null then return null; end if;
  update public.campaign_share_links
     set view_count = view_count + 1, last_viewed_at = now()
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  select jsonb_build_object(
    'link', (select jsonb_build_object('label', l.label, 'expires_at', l.expires_at)
             from public.campaign_share_links l where l.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')),
    'campaign', jsonb_build_object('id', c.id, 'client_id', c.client_id, 'game_id', c.game_id, 'name', c.name,
                                   'start_date', c.start_date, 'end_date', c.end_date, 'budget', c.budget,
                                   'conversion_value', c.conversion_value, 'status', c.status, 'placement_ids', to_jsonb(c.placement_ids)),
    'client', jsonb_build_object('id', cl.id, 'name', cl.name, 'hue', cl.hue),
    'game', to_jsonb(g) || jsonb_build_object('mela_games', to_jsonb(mg)),
    'placements', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'game_id', p.game_id, 'key', p.key, 'name', p.name,
                                                                'kind', p.kind, 'location', p.location, 'platform', p.platform) order by p.name)
                            from public.placements p where p.id = any (c.placement_ids)), '[]'::jsonb)
  ) into v_out
  from public.campaigns c
  join public.clients cl on cl.id = c.client_id
  join public.games g on g.id = c.game_id
  left join public.mela_games mg on mg.game_id = c.game_id
  where c.id = v_campaign;
  return v_out;
end
$$;

-- Daily rollups for the shared campaign: game-level session rows plus the campaign's own
-- placements, the same rows its client sees. At most 400 days per call.
create or replace function public.shared_rollups(p_token text, p_from date, p_to date)
returns table (
  day date, game_id uuid, placement_id uuid, platform text, region text,
  impressions bigint, viewable bigint, interactions bigint, clicks bigint, conversions bigint,
  sessions bigint, players bigint, playtime_sec bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_campaign uuid := public.share_link_campaign(p_token);
  v_game uuid;
  v_placements uuid[];
begin
  if v_campaign is null then
    raise exception 'This link is not active' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 400 then
    raise exception 'Date range must be 0 to 400 days' using errcode = '22023';
  end if;
  select c.game_id, c.placement_ids into v_game, v_placements from public.campaigns c where c.id = v_campaign;
  return query
  select (e.ts at time zone 'utc')::date, v_game, e.placement_id, e.platform, e.region,
         count(*) filter (where e.type = 'impression'),
         count(*) filter (where e.type = 'viewable'),
         count(*) filter (where e.type = 'interaction'),
         count(*) filter (where e.type = 'click'),
         count(*) filter (where e.type = 'conversion'),
         count(*) filter (where e.type = 'session_start'),
         count(distinct coalesce(e.player_id, e.session_id)) filter (where e.type = 'session_start'),
         coalesce(sum(case when e.type = 'session_end' and jsonb_typeof(e.props -> 'duration_sec') = 'number'
                           then least((e.props ->> 'duration_sec')::numeric, 86400) else 0 end), 0)::bigint
  from public.events e
  where e.game_id = v_game
    and e.ts >= p_from::timestamptz and e.ts < (p_to + 1)::timestamptz
    and (e.placement_id is null or e.placement_id = any (v_placements))
  group by 1, 3, 4, 5;
end
$$;

-- Unique players exposed to the shared campaign's placements.
create or replace function public.shared_reach(p_token text, p_from date, p_to date) returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  v_campaign uuid := public.share_link_campaign(p_token);
begin
  if v_campaign is null then
    raise exception 'This link is not active' using errcode = '42501';
  end if;
  return (
    select count(distinct coalesce(e.player_id, e.session_id))
    from public.events e, public.campaigns c
    where c.id = v_campaign and e.game_id = c.game_id and e.placement_id = any (c.placement_ids)
      and e.type in ('impression', 'viewable')
      and e.ts >= p_from::timestamptz and e.ts < (p_to + 1)::timestamptz
  );
end
$$;

-- Recent events on the shared campaign's placements, for the activity feed.
-- No player or session ids.
create or replace function public.shared_events(p_token text, p_limit int default 60)
returns table (type text, placement_id uuid, platform text, region text, ts timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_campaign uuid := public.share_link_campaign(p_token);
begin
  if v_campaign is null then
    raise exception 'This link is not active' using errcode = '42501';
  end if;
  return query
  select e.type, e.placement_id, e.platform, e.region, e.ts
  from public.events e, public.campaigns c
  where c.id = v_campaign and e.game_id = c.game_id and e.placement_id = any (c.placement_ids)
  order by e.ts desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
end
$$;

-- ── grants ───────────────────────────────────────────────────────────────

revoke all on function public.can_share_campaign(uuid) from public, anon;
revoke all on function public.create_share_link(uuid, text, timestamptz) from public, anon;
revoke all on function public.revoke_share_link(uuid) from public, anon;
revoke all on function public.share_link_campaign(text) from public, anon, authenticated;
revoke all on function public.shared_campaign(text) from public;
revoke all on function public.shared_rollups(text, date, date) from public;
revoke all on function public.shared_reach(text, date, date) from public;
revoke all on function public.shared_events(text, int) from public;

grant execute on function public.can_share_campaign(uuid) to authenticated;
grant execute on function public.create_share_link(uuid, text, timestamptz) to authenticated;
grant execute on function public.revoke_share_link(uuid) to authenticated;
-- The share page runs signed out, so these are open to anon; the token is the credential.
grant execute on function public.shared_campaign(text) to anon, authenticated;
grant execute on function public.shared_rollups(text, date, date) to anon, authenticated;
grant execute on function public.shared_reach(text, date, date) to anon, authenticated;
grant execute on function public.shared_events(text, int) to anon, authenticated;
