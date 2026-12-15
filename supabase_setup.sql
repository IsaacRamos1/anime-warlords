-- ============================================================
-- ANIME WARLORDS — Supabase Cloud Save Setup (Hardened v2)
-- Seguro para rodar novamente no SQL Editor do Supabase (preserva dados existentes).
-- ============================================================

create table if not exists public.aw_saves (
  session_token text primary key,
  transfer_code text unique not null,
  active_device_id text not null,
  revision integer not null default 1,
  save_data jsonb not null,
  flagged boolean not null default false,
  flag_reason text,
  updated_at timestamptz not null default now()
);

-- Garante colunas de integridade em tabelas já criadas anteriormente
alter table public.aw_saves add column if not exists flagged boolean not null default false;
alter table public.aw_saves add column if not exists flag_reason text;

create index if not exists idx_aw_saves_transfer_code on public.aw_saves (transfer_code);

-- Ativa RLS sem políticas públicas de SELECT direto (ninguém consegue listar saves de outros!)
alter table public.aw_saves enable row level security;

-- Colunas de Era e configuracao global (garantidas antes das RPCs)
alter table public.aw_saves add column if not exists account_era integer not null default 1;
alter table public.aw_saves add column if not exists era1_pioneer boolean not null default false;
alter table public.aw_saves add column if not exists pioneer_kit_claimed boolean not null default false;

create table if not exists public.aw_game_config (
  id integer primary key default 1,
  active_era integer not null default 1,
  era1_closed boolean not null default false,
  era1_closed_at timestamptz
);
alter table public.aw_game_config enable row level security;

insert into public.aw_game_config (id, active_era, era1_closed)
values (1, 1, false)
on conflict (id) do nothing;

-- Helper: sanitiza playerName (remove HTML/símbolos perigosos, máx. 18 chars)
create or replace function public.aw_clean_name(p_raw text)
returns text
language sql
immutable
as $$
  select coalesce(
    nullif(trim(left(regexp_replace(coalesce(p_raw, ''), '[^a-zA-Z0-9À-ÿ _-]', '', 'g'), 18)), ''),
    'Comandante'
  );
$$;

-- 1) Salvar progresso (com validação de tamanho/formato, anti-spam e detecção básica de adulteração)
create or replace function public.aw_save_progress(
  p_token text,
  p_code text,
  p_device_id text,
  p_revision integer,
  p_data jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row aw_saves%rowtype;
  v_code text := upper(trim(coalesce(p_code, '')));
  v_clean_data jsonb;
  v_flagged boolean := false;
  v_reason text := null;
  v_old_gems numeric := 0;
  v_new_gems numeric := 0;
  v_old_uw integer := 1;
  v_new_uw integer := 1;
  v_old_resets integer := 0;
  v_new_resets integer := 0;
  v_new_level integer := 1;
  v_active_era integer := 1;
begin
  -- Validação estrita de formato e tamanho
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token de sessão inválido.');
  end if;
  if v_code !~ '^AW-[A-Z2-9]{4}-[A-Z2-9]{4}$' then
    return jsonb_build_object('ok', false, 'error', 'Código de transferência inválido.');
  end if;
  if p_device_id is null or length(p_device_id) < 6 or length(p_device_id) > 64 then
    return jsonb_build_object('ok', false, 'error', 'Dispositivo inválido.');
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'Dados de save inválidos.');
  end if;
  if pg_column_size(p_data) > 32768 then
    return jsonb_build_object('ok', false, 'error', 'Save excedeu o limite máximo permitido (32 KB).');
  end if;

  -- Sanitiza playerName dentro do JSON antes de gravar
  v_clean_data := jsonb_set(
    p_data,
    '{playerName}',
    to_jsonb(aw_clean_name(p_data->>'playerName')),
    true
  );

  v_new_gems := coalesce((v_clean_data->>'gems')::numeric, 0);
  v_new_level := coalesce((v_clean_data->>'level')::integer, 1);
  v_new_uw := coalesce((v_clean_data->'underworldBoss'->>'level')::integer, 1);
  v_new_resets := coalesce((v_clean_data->>'prestigeResets')::integer, 0);

  if v_new_gems < 0 or v_new_level < 1 or v_new_uw < 1 or v_new_resets < 0 then
    return jsonb_build_object('ok', false, 'error', 'Valores inválidos no progresso.');
  end if;

  select coalesce((select active_era from aw_game_config where id = 1), 1) into v_active_era;
  select * into v_row from aw_saves where session_token = p_token;

  if not found then
    if v_new_gems > 1000000000 or v_new_uw > 5000 or v_new_resets > 500 then
      v_flagged := true;
      v_reason := 'extreme_anomaly';
    end if;
    v_clean_data := jsonb_set(v_clean_data, '{accountEra}', to_jsonb(v_active_era), true);
    insert into aw_saves (session_token, transfer_code, active_device_id, revision, save_data, flagged, flag_reason, account_era, era1_pioneer, updated_at)
    values (p_token, v_code, p_device_id, greatest(1, p_revision), v_clean_data, v_flagged, v_reason, v_active_era, false, now());
    return jsonb_build_object('ok', true, 'revision', greatest(1, p_revision), 'account_era', v_active_era);
  end if;

  -- Proteção anti-spam leve (300ms) retornando ok=false para o cliente reenviar em vez de descartar silenciosamente
  if now() - v_row.updated_at < interval '300 milliseconds' then
    return jsonb_build_object('ok', false, 'revision', v_row.revision, 'throttled', true, 'error', 'Aguarde um instante para salvar novamente.');
  end if;

  -- Proteção multi-dispositivo (impede dispositivo antigo de sobrescrever sessão mais nova)
  if v_row.active_device_id <> p_device_id and v_row.revision >= p_revision then
    return jsonb_build_object(
      'ok', false,
      'conflict', true,
      'cloud_revision', v_row.revision,
      'message', 'Esta conta foi atualizada em outro dispositivo.'
    );
  end if;

  -- Checagem apenas de valores realmente impossiveis (evita falsos-positivos com Farm Rapido e Endgame)
  v_flagged := v_row.flagged;
  v_reason := v_row.flag_reason;
  v_old_gems := coalesce((v_row.save_data->>'gems')::numeric, 0);
  v_old_uw := coalesce((v_row.save_data->'underworldBoss'->>'level')::integer, 1);
  v_old_resets := coalesce((v_row.save_data->>'prestigeResets')::integer, 0);

  if (v_new_gems - v_old_gems) > 500000000 then
    v_flagged := true;
    v_reason := 'extreme_gems_anomaly';
  elsif (v_new_uw - v_old_uw) > 500 then
    v_flagged := true;
    v_reason := 'extreme_uw_anomaly';
  elsif (v_new_resets - v_old_resets) > 100 then
    v_flagged := true;
    v_reason := 'extreme_prestige_anomaly';
  end if;

  update aw_saves
     set active_device_id = p_device_id,
         revision = greatest(v_row.revision + 1, p_revision),
         save_data = v_clean_data,
         flagged = v_flagged,
         flag_reason = v_reason,
         updated_at = now()
   where session_token = p_token
   returning revision into p_revision;

  return jsonb_build_object('ok', true, 'revision', p_revision, 'account_era', v_row.account_era);
end;
$$;

-- 2) Carregar progresso em outro dispositivo via Código de Transferência
create or replace function public.aw_load_by_code(
  p_code text,
  p_device_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row aw_saves%rowtype;
  v_code text := upper(trim(coalesce(p_code, '')));
begin
  if v_code !~ '^AW-[A-Z2-9]{4}-[A-Z2-9]{4}$' then
    return jsonb_build_object('ok', false, 'error', 'Formato de código inválido (use AW-XXXX-XXXX).');
  end if;
  if p_device_id is null or length(p_device_id) < 6 or length(p_device_id) > 64 then
    return jsonb_build_object('ok', false, 'error', 'Dispositivo inválido.');
  end if;

  select * into v_row from aw_saves where transfer_code = v_code;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Código não encontrado.');
  end if;

  update aw_saves
     set active_device_id = p_device_id,
         revision = v_row.revision + 1,
         updated_at = now()
   where session_token = v_row.session_token
   returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'session_token', v_row.session_token,
    'transfer_code', v_row.transfer_code,
    'revision', v_row.revision,
    'save_data', v_row.save_data,
    'updated_at', v_row.updated_at
  );
end;
$$;

-- 3) Sincronizar / puxar progresso mais recente da nuvem pelo Token de Sessão
create or replace function public.aw_sync_by_token(
  p_token text,
  p_device_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row aw_saves%rowtype;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token de sessão inválido.');
  end if;
  if p_device_id is null or length(p_device_id) < 6 or length(p_device_id) > 64 then
    return jsonb_build_object('ok', false, 'error', 'Dispositivo inválido.');
  end if;

  select * into v_row from aw_saves where session_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'not_found', true);
  end if;

  update aw_saves
     set active_device_id = p_device_id
   where session_token = p_token;

  return jsonb_build_object(
    'ok', true,
    'session_token', v_row.session_token,
    'transfer_code', v_row.transfer_code,
    'revision', v_row.revision,
    'save_data', v_row.save_data,
    'updated_at', v_row.updated_at
  );
end;
$$;

-- 4) Gerar/trocar novo código de transferência para a mesma conta
create or replace function public.aw_rotate_code(
  p_token text,
  p_new_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_new_code, '')));
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token de sessão inválido.');
  end if;
  if v_code !~ '^AW-[A-Z2-9]{4}-[A-Z2-9]{4}$' then
    return jsonb_build_object('ok', false, 'error', 'Código de transferência inválido (use AW-XXXX-XXXX).');
  end if;

  update aw_saves
     set transfer_code = v_code,
         updated_at = now()
   where session_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Conta ainda não salva na nuvem.');
  end if;

  return jsonb_build_object('ok', true, 'transfer_code', v_code);
end;
$$;

grant execute on function public.aw_save_progress(text, text, text, integer, jsonb) to anon, authenticated;
grant execute on function public.aw_load_by_code(text, text) to anon, authenticated;
grant execute on function public.aw_sync_by_token(text, text) to anon, authenticated;
grant execute on function public.aw_rotate_code(text, text) to anon, authenticated;


-- ============================================================
-- ARENA PVP 4v4, RANKING GLOBAL TOP 20 E TEMPORADAS DE 5 DIAS (v3)
-- ============================================================

alter table public.aw_saves add column if not exists player_name text;
alter table public.aw_saves add column if not exists name_confirmed boolean not null default false;
alter table public.aw_saves add column if not exists pvp_mmr integer not null default 1000;
alter table public.aw_saves add column if not exists pvp_wins integer not null default 0;
alter table public.aw_saves add column if not exists pvp_losses integer not null default 0;
alter table public.aw_saves add column if not exists team_power integer not null default 0;
alter table public.aw_saves add column if not exists team_snapshot jsonb not null default '[]'::jsonb;
alter table public.aw_saves add column if not exists arena_tickets_used integer not null default 0;
alter table public.aw_saves add column if not exists arena_tickets_date date;
alter table public.aw_saves add column if not exists arena_extra_bought integer not null default 0;
alter table public.aw_saves add column if not exists arena_extra_date date;
alter table public.aw_saves add column if not exists pvp_opt_out boolean not null default false;

create index if not exists idx_aw_saves_pvp_rank on public.aw_saves (pvp_mmr desc, team_power desc) where name_confirmed = true and flagged = false;

create table if not exists public.aw_seasons (
  season_number integer primary key,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  closed boolean not null default false,
  banner_index integer not null default 0
);
alter table public.aw_seasons add column if not exists banner_index integer not null default 0;
alter table public.aw_seasons enable row level security;

create table if not exists public.aw_season_rewards (
  id bigserial primary key,
  season_number integer not null,
  session_token text not null,
  rank_pos integer not null,
  gems_reward integer not null,
  claimed boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.aw_season_rewards enable row level security;

-- Garante temporada ativa de 5 dias e distribui premios (Top 1: 1500, Top 2: 800, Top 3: 500) ao fechar
create or replace function public.aw_ensure_active_season()
returns public.aw_seasons
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur aw_seasons%rowtype;
  v_rec record;
  v_rank integer := 0;
  v_gems integer := 0;
  v_active_era integer := 1;
begin
  select coalesce((select active_era from aw_game_config where id = 1), 1) into v_active_era;
  select * into v_cur from aw_seasons where closed = false order by season_number desc limit 1;

  if not found then
    insert into aw_seasons (season_number, started_at, ends_at, closed, banner_index)
    values (1, now(), now() + interval '5 days', false, 0)
    returning * into v_cur;
    return v_cur;
  end if;

  if now() >= v_cur.ends_at then
    -- Fecha temporada e premia Top 1, Top 2 e Top 3
    for v_rec in
      select session_token
        from aw_saves
       where name_confirmed = true
         and flagged = false
         and (pvp_wins > 0 or pvp_losses > 0 or pvp_mmr <> 1000)
       order by pvp_mmr desc, team_power desc, updated_at asc
       limit 3
    loop
      v_rank := v_rank + 1;
      v_gems := case v_rank when 1 then 1500 when 2 then 800 else 500 end;
      insert into aw_season_rewards (season_number, session_token, rank_pos, gems_reward, claimed)
      values (v_cur.season_number, v_rec.session_token, v_rank, v_gems, false);
    end loop;

    update aw_seasons set closed = true where season_number = v_cur.season_number;
    update aw_saves
       set pvp_mmr = 1000, pvp_wins = 0, pvp_losses = 0
     where session_token is not null;

    insert into aw_seasons (season_number, started_at, ends_at, closed, banner_index)
    values (v_cur.season_number + 1, now(), now() + interval '5 days', false, coalesce(v_cur.banner_index, 0) + 1)
    returning * into v_cur;
  end if;

  return v_cur;
end;
$$;

-- Retorna temporada ativa e indice de rotacao do Banner Estelar (troca a cada 5 dias junto com a temporada)
create or replace function public.aw_get_active_season()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season aw_seasons%rowtype;
begin
  v_season := aw_ensure_active_season();
  return jsonb_build_object(
    'ok', true,
    'season_number', v_season.season_number,
    'banner_index', coalesce(v_season.banner_index, 0),
    'started_at', v_season.started_at,
    'ends_at', v_season.ends_at,
    'server_now', now()
  );
end;
$$;

-- Atualiza snapshot do time e poder no servidor (chamado junto ao save)
create or replace function public.aw_update_team_meta(
  p_token text,
  p_team_power integer,
  p_team_snapshot jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;
  if p_team_snapshot is null or jsonb_typeof(p_team_snapshot) <> 'array' or jsonb_array_length(p_team_snapshot) > 4 then
    return jsonb_build_object('ok', false, 'error', 'Snapshot de equipe invalido.');
  end if;

  update aw_saves
     set team_power = greatest(0, coalesce(p_team_power, 0)),
         team_snapshot = p_team_snapshot
   where session_token = p_token;

  return jsonb_build_object('ok', true);
end;
$$;

-- Define nome unico do jogador para liberar a Arena PvP
create or replace function public.aw_set_player_name(
  p_token text,
  p_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text := trim(left(regexp_replace(coalesce(p_name, ''), '[^a-zA-Z0-9À-ÿ _-]', '', 'g'), 16));
  v_exists boolean;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token de sessao invalido.');
  end if;
  if length(v_clean) < 3 then
    return jsonb_build_object('ok', false, 'error', 'O nome precisa ter entre 3 e 16 caracteres.');
  end if;
  if lower(v_clean) = 'comandante' then
    return jsonb_build_object('ok', false, 'error', 'Escolha um nome proprio diferente de Comandante.');
  end if;

  select exists(
    select 1 from aw_saves
     where name_confirmed = true
       and lower(player_name) = lower(v_clean)
       and session_token <> p_token
  ) into v_exists;

  if v_exists then
    return jsonb_build_object('ok', false, 'error', 'Este nome ja esta em uso por outro jogador.');
  end if;

  update aw_saves
     set player_name = v_clean,
         name_confirmed = true,
         save_data = jsonb_set(save_data, '{playerName}', to_jsonb(v_clean), true),
         updated_at = now()
   where session_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Salve seu progresso na nuvem primeiro.');
  end if;

  return jsonb_build_object('ok', true, 'player_name', v_clean);
end;
$$;

-- Carrega hub completo da Arena: Temporada, Top 20 Global, 3 Oponentes Reais e Premios Pendentes
create or replace function public.aw_get_arena_hub(
  p_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season aw_seasons%rowtype;
  v_me aw_saves%rowtype;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_used integer := 0;
  v_extra integer := 0;
  v_tickets_left integer := 6;
  v_my_rank integer := null;
  v_top20 jsonb := '[]'::jsonb;
  v_opponents jsonb := '[]'::jsonb;
  v_rewards jsonb := '[]'::jsonb;
  v_active_era integer := 1;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

  select coalesce((select active_era from aw_game_config where id = 1), 1) into v_active_era;
  v_season := aw_ensure_active_season();
  select * into v_me from aw_saves where session_token = p_token;

  if found then
    v_used := case when v_me.arena_tickets_date = v_today then coalesce(v_me.arena_tickets_used, 0) else 0 end;
    v_extra := case when v_me.arena_extra_date = v_today then coalesce(v_me.arena_extra_bought, 0) else 0 end;
    v_tickets_left := greatest(0, 6 + v_extra - v_used);

    if v_me.name_confirmed and not v_me.flagged then
      select count(*) + 1 into v_my_rank
        from aw_saves
       where name_confirmed = true
         and flagged = false
         and (pvp_mmr > v_me.pvp_mmr or (pvp_mmr = v_me.pvp_mmr and team_power > v_me.team_power));
    end if;
  end if;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_top20
  from (
    select
      row_number() over (order by pvp_mmr desc, team_power desc, updated_at asc) as rank,
      player_name,
      pvp_mmr as mmr,
      pvp_wins as wins,
      pvp_losses as losses,
      team_power,
      coalesce((save_data->'underworldBoss'->>'level')::integer, 1) as underworld_level,
      coalesce((save_data->>'prestigeResets')::integer, 0) as prestige_resets,
      coalesce(era1_pioneer, false) as era1_pioneer,
      (session_token = p_token) as is_me
    from aw_saves
    where name_confirmed = true and flagged = false
    order by pvp_mmr desc, team_power desc, updated_at asc
    limit 20
  ) t;

  select coalesce(jsonb_agg(row_to_json(o)), '[]'::jsonb) into v_opponents
  from (
    select
      md5(session_token || 'aw_opp') as opp_key,
      player_name,
      pvp_mmr as mmr,
      pvp_wins as wins,
      pvp_losses as losses,
      team_power,
      team_snapshot,
      coalesce((save_data->>'prestigeResets')::integer, 0) as prestige_resets
    from aw_saves
    where name_confirmed = true
      and flagged = false
      and pvp_opt_out = false
      and session_token <> p_token
      and jsonb_typeof(team_snapshot) = 'array'
      and jsonb_array_length(team_snapshot) > 0
    order by abs(pvp_mmr - coalesce(v_me.pvp_mmr, 1000)) + (random() * 140)
    limit 3
  ) o;

  select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) into v_rewards
  from (
    select id, season_number, rank_pos, gems_reward
      from aw_season_rewards
     where session_token = p_token and claimed = false
     order by season_number desc
  ) r;

  return jsonb_build_object(
    'ok', true,
    'active_era', v_active_era,
    'season', jsonb_build_object(
      'number', v_season.season_number,
      'banner_index', coalesce(v_season.banner_index, 0),
      'ends_at', v_season.ends_at,
      'server_now', now()
    ),
    'me', jsonb_build_object(
      'exists', found,
      'name_confirmed', coalesce(v_me.name_confirmed, false),
      'player_name', coalesce(v_me.player_name, 'Comandante'),
      'mmr', coalesce(v_me.pvp_mmr, 1000),
      'wins', coalesce(v_me.pvp_wins, 0),
      'losses', coalesce(v_me.pvp_losses, 0),
      'rank', v_my_rank,
      'tickets_left', v_tickets_left,
      'extra_bought', v_extra,
      'extra_max', 2,
      'pvp_opt_out', coalesce(v_me.pvp_opt_out, false)
    ),
    'top20', v_top20,
    'opponents', v_opponents,
    'rewards', v_rewards
  );
end;
$$;

-- Consome 1 ingresso de Arena ou compra 1 ingresso extra (max 2 extras/dia)
create or replace function public.aw_arena_ticket_action(
  p_token text,
  p_buy_extra boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me aw_saves%rowtype;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_used integer;
  v_extra integer;
  v_left integer;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

  select * into v_me from aw_saves where session_token = p_token;
  if not found or not v_me.name_confirmed then
    return jsonb_build_object('ok', false, 'error', 'Defina seu nome de jogador primeiro.');
  end if;

  v_used := case when v_me.arena_tickets_date = v_today then coalesce(v_me.arena_tickets_used, 0) else 0 end;
  v_extra := case when v_me.arena_extra_date = v_today then coalesce(v_me.arena_extra_bought, 0) else 0 end;

  if p_buy_extra then
    if v_extra >= 2 then
      return jsonb_build_object('ok', false, 'error', 'Limite de 2 ingressos extras por dia atingido.');
    end if;
    v_extra := v_extra + 1;
    update aw_saves
       set arena_extra_bought = v_extra,
           arena_extra_date = v_today
     where session_token = p_token;
    v_left := greatest(0, 6 + v_extra - v_used);
    return jsonb_build_object('ok', true, 'tickets_left', v_left, 'extra_bought', v_extra);
  end if;

  if not p_buy_extra and v_me.pvp_opt_out then
    return jsonb_build_object('ok', false, 'error', 'Desative o modo Recusar Duelos para desafiar outros jogadores.');
  end if;

  v_left := greatest(0, 6 + v_extra - v_used);
  if v_left <= 0 then
    return jsonb_build_object('ok', false, 'error', 'Sem ingressos de Arena hoje.');
  end if;

  v_used := v_used + 1;
  update aw_saves
     set arena_tickets_used = v_used,
         arena_tickets_date = v_today
   where session_token = p_token;

  return jsonb_build_object('ok', true, 'tickets_left', greatest(0, 6 + v_extra - v_used));
end;
$$;

-- Registra resultado do duelo 4v4 e calcula variacao de MMR (+18..+32 vitoria, -12..-24 derrota)
create or replace function public.aw_report_pvp_result(
  p_token text,
  p_opponent_mmr integer,
  p_won boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me aw_saves%rowtype;
  v_diff integer;
  v_delta integer;
  v_new_mmr integer;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

  perform aw_ensure_active_season();
  select * into v_me from aw_saves where session_token = p_token;
  if not found or not v_me.name_confirmed then
    return jsonb_build_object('ok', false, 'error', 'Conta nao registrada na Arena.');
  end if;
  if v_me.pvp_opt_out then
    return jsonb_build_object('ok', false, 'error', 'Modo Recusar Duelos ativo.');
  end if;

  v_diff := coalesce(p_opponent_mmr, 1000) - v_me.pvp_mmr;
  if p_won then
    v_delta := greatest(18, least(32, round(25 + (v_diff::numeric / 35.0))::integer));
    v_new_mmr := v_me.pvp_mmr + v_delta;
    update aw_saves
       set pvp_mmr = v_new_mmr,
           pvp_wins = pvp_wins + 1,
           updated_at = now()
     where session_token = p_token;
  else
    v_delta := -greatest(12, least(24, round(18 - (v_diff::numeric / 40.0))::integer));
    v_new_mmr := greatest(0, v_me.pvp_mmr + v_delta);
    update aw_saves
       set pvp_mmr = v_new_mmr,
           pvp_losses = pvp_losses + 1,
           updated_at = now()
     where session_token = p_token;
  end if;

  return jsonb_build_object(
    'ok', true,
    'delta', v_delta,
    'new_mmr', v_new_mmr
  );
end;
$$;

-- Resgata premio de fim de temporada (Top 1 / Top 2 / Top 3)
create or replace function public.aw_claim_season_reward(
  p_token text,
  p_reward_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rew aw_season_rewards%rowtype;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

  update aw_season_rewards
     set claimed = true
   where id = p_reward_id
     and session_token = p_token
     and claimed = false
   returning * into v_rew;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Premio nao encontrado ou ja resgatado.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'season_number', v_rew.season_number,
    'rank_pos', v_rew.rank_pos,
    'gems_reward', v_rew.gems_reward
  );
end;
$$;

-- Alterna modo Recusar Duelos (Modo Pacifico): impede receber e iniciar duelos
create or replace function public.aw_set_pvp_opt_out(
  p_token text,
  p_opt_out boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_flag boolean := coalesce(p_opt_out, false);
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

  update aw_saves
     set pvp_opt_out = v_flag,
         updated_at = now()
   where session_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Conta nao encontrada na nuvem.');
  end if;

  return jsonb_build_object('ok', true, 'pvp_opt_out', v_flag);
end;
$$;

grant execute on function public.aw_update_team_meta(text, integer, jsonb) to anon, authenticated;
grant execute on function public.aw_set_player_name(text, text) to anon, authenticated;
grant execute on function public.aw_get_arena_hub(text) to anon, authenticated;
grant execute on function public.aw_arena_ticket_action(text, boolean) to anon, authenticated;
grant execute on function public.aw_report_pvp_result(text, integer, boolean) to anon, authenticated;
grant execute on function public.aw_claim_season_reward(text, bigint) to anon, authenticated;
grant execute on function public.aw_set_pvp_opt_out(text, boolean) to anon, authenticated;



-- ============================================================
-- ERA 1 -> ERA 2, HALL DA FAMA (TOP 20) E KIT DO PIONEIRO (v4)
-- (Desativado por padrao: active_era = 1, era1_closed = false)
-- Para encerrar a Era 1 no futuro, rode no SQL Editor:
--   select public.aw_close_era_1();
-- ============================================================

alter table public.aw_saves add column if not exists account_era integer not null default 1;
alter table public.aw_saves add column if not exists era1_pioneer boolean not null default false;
alter table public.aw_saves add column if not exists pioneer_kit_claimed boolean not null default false;

create table if not exists public.aw_game_config (
  id integer primary key default 1,
  active_era integer not null default 1,
  era1_closed boolean not null default false,
  era1_closed_at timestamptz
);
alter table public.aw_game_config enable row level security;

insert into public.aw_game_config (id, active_era, era1_closed)
values (1, 1, false)
on conflict (id) do nothing;

create table if not exists public.aw_era_hall_of_fame (
  id bigserial primary key,
  era_number integer not null,
  rank_pos integer not null,
  player_name text not null,
  pvp_mmr integer not null default 1000,
  team_power integer not null default 0,
  underworld_level integer not null default 1,
  prestige_resets integer not null default 0,
  pvp_wins integer not null default 0,
  pvp_losses integer not null default 0,
  team_snapshot jsonb not null default '[]'::jsonb,
  recorded_at timestamptz not null default now(),
  unique (era_number, rank_pos)
);
alter table public.aw_era_hall_of_fame enable row level security;

-- Consulta status da Era e Hall da Fama (Top 20 eterno da Era 1)
create or replace function public.aw_get_hall_of_fame(
  p_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg aw_game_config%rowtype;
  v_me aw_saves%rowtype;
  v_has_me boolean := false;
  v_hof jsonb := '[]'::jsonb;
begin
  select * into v_cfg from aw_game_config where id = 1;
  if not found then
    insert into aw_game_config (id, active_era, era1_closed) values (1, 1, false) returning * into v_cfg;
  end if;

  if p_token is not null and p_token ~ '^[a-fA-F0-9]{32}$' then
    select * into v_me from aw_saves where session_token = p_token;
    v_has_me := found;
  end if;

  select coalesce(jsonb_agg(row_to_json(h)), '[]'::jsonb) into v_hof
  from (
    select rank_pos as rank, player_name, pvp_mmr as mmr, team_power,
           underworld_level, prestige_resets, pvp_wins as wins, pvp_losses as losses,
           team_snapshot
      from aw_era_hall_of_fame
     where era_number = 1
     order by rank_pos asc
     limit 20
  ) h;

  return jsonb_build_object(
    'ok', true,
    'active_era', v_cfg.active_era,
    'era1_closed', v_cfg.era1_closed,
    'era1_closed_at', v_cfg.era1_closed_at,
    'hall_of_fame', v_hof,
    'me', jsonb_build_object(
      'exists', v_has_me,
      'account_era', case when v_has_me then v_me.account_era else v_cfg.active_era end,
      'era1_pioneer', case when v_has_me then v_me.era1_pioneer else false end,
      'pioneer_kit_claimed', case when v_has_me then v_me.pioneer_kit_claimed else false end,
      'needs_era2_migration', (v_cfg.active_era >= 2 and v_has_me and v_me.era1_pioneer and not v_me.pioneer_kit_claimed)
    )
  );
end;
$$;

-- Resgata Presente do Pioneiro da Era 2 SEM RESETAR A CONTA (mantem todo o progresso intacto)
create or replace function public.aw_claim_pioneer_kit(
  p_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg aw_game_config%rowtype;
  v_me aw_saves%rowtype;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

  select * into v_cfg from aw_game_config where id = 1;
  if not found or v_cfg.active_era < 2 or not v_cfg.era1_closed then
    return jsonb_build_object('ok', false, 'error', 'A Era 2 ainda nao foi iniciada.');
  end if;

  select * into v_me from aw_saves where session_token = p_token;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Conta nao encontrada na nuvem.');
  end if;

  if v_me.pioneer_kit_claimed then
    return jsonb_build_object('ok', false, 'error', 'Presente do Pioneiro ja foi resgatado.');
  end if;

  update aw_saves
     set account_era = 2,
         pioneer_kit_claimed = true,
         updated_at = now() - interval '2 seconds'
   where session_token = p_token;

  return jsonb_build_object(
    'ok', true,
    'era1_pioneer', v_me.era1_pioneer,
    'active_era', v_cfg.active_era
  );
end;
$$;

-- FUNCAO ADMINISTRATIVA (NAO EXPOSTA AO CLIENTE / ANON):
-- Inaugura a Era 2 como EXPANSAO (sem resetar contas!), eterniza Top 20 no Hall da Fama e libera Presente do Pioneiro:
--   select public.aw_close_era_1();
create or replace function public.aw_close_era_1()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg aw_game_config%rowtype;
  v_rec record;
  v_rank integer := 0;
  v_existing_hof integer := 0;
begin
  select * into v_cfg from aw_game_config where id = 1;
  if found and v_cfg.era1_closed then
    return jsonb_build_object('ok', false, 'message', 'Era 2 ja esta ativa.');
  end if;

  -- Preserva o Hall da Fama da Era 1 caso ja tenha sido gravado anteriormente
  select count(*) into v_existing_hof from aw_era_hall_of_fame where era_number = 1;
  if v_existing_hof = 0 then
    for v_rec in
      select
        player_name,
        pvp_mmr,
        team_power,
        coalesce((save_data->'underworldBoss'->>'level')::integer, 1) as uw_lv,
        coalesce((save_data->>'prestigeResets')::integer, 0) as p_resets,
        pvp_wins,
        pvp_losses,
        team_snapshot
      from aw_saves
      where name_confirmed = true and flagged = false
      order by pvp_mmr desc, team_power desc, updated_at asc
      limit 20
    loop
      v_rank := v_rank + 1;
      insert into aw_era_hall_of_fame (
        era_number, rank_pos, player_name, pvp_mmr, team_power,
        underworld_level, prestige_resets, pvp_wins, pvp_losses, team_snapshot
      ) values (
        1, v_rank, v_rec.player_name, v_rec.pvp_mmr, v_rec.team_power,
        v_rec.uw_lv, v_rec.p_resets, v_rec.pvp_wins, v_rec.pvp_losses, v_rec.team_snapshot
      );
    end loop;
  else
    v_rank := v_existing_hof;
  end if;

  -- Marca jogadores atuais como Pioneiros da Era 1 SEM apagar time, MMR ou progresso
  update aw_saves
     set era1_pioneer = true,
         account_era = 2
   where session_token is not null;

  update aw_game_config
     set active_era = 2,
         era1_closed = true,
         era1_closed_at = coalesce(era1_closed_at, now())
   where id = 1;

  return jsonb_build_object(
    'ok', true,
    'hall_of_fame_saved', v_rank,
    'active_era', 2
  );
end;
$$;

revoke all on function public.aw_close_era_1() from public, anon, authenticated;
grant execute on function public.aw_get_active_season() to anon, authenticated;
grant execute on function public.aw_get_hall_of_fame(text) to anon, authenticated;
grant execute on function public.aw_claim_pioneer_kit(text) to anon, authenticated;

-- Restaura automaticamente contas legitimas que levaram falso-positivo do anti-cheat antigo
update public.aw_saves
   set flagged = false,
       flag_reason = null
 where flagged = true
   and flag_reason in ('initial_state_anomaly', 'gems_jump_anomaly', 'underworld_jump_anomaly', 'prestige_jump_anomaly');

-- ============================================================
-- CHEFE MUNDIAL COOPERATIVO (HP GLOBAL 100M+, DURACAO 5 DIAS)
-- ============================================================

create table if not exists public.aw_world_boss_events (
  id serial primary key,
  boss_name text not null default 'Astralys, Dragao Estelar',
  boss_tier integer not null default 1,
  max_hp bigint not null default 100000000,
  current_hp bigint not null default 100000000,
  kills integer not null default 0,
  total_damage_dealt bigint not null default 0,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null default (now() + interval '5 days'),
  active boolean not null default true
);
alter table public.aw_world_boss_events enable row level security;

create table if not exists public.aw_world_boss_damage (
  event_id integer not null references public.aw_world_boss_events(id) on delete cascade,
  session_token text not null,
  player_name text not null default 'Comandante',
  total_damage bigint not null default 0,
  best_hit bigint not null default 0,
  attacks_used_today integer not null default 0,
  attacks_date date,
  claimed_milestones integer[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (event_id, session_token)
);
alter table public.aw_world_boss_damage enable row level security;
create index if not exists idx_aw_wb_dmg_rank on public.aw_world_boss_damage (event_id, total_damage desc);

-- Garante que exista um primeiro evento de 5 dias com 100.000.000 de HP ao rodar o script
insert into public.aw_world_boss_events (boss_name, boss_tier, max_hp, current_hp, kills, started_at, ends_at, active)
select 'Astralys, Dragao Estelar', 1, 100000000, 100000000, 0, now(), now() + interval '5 days', true
where not exists (select 1 from public.aw_world_boss_events);

-- Consulta hub completo do Chefe Mundial (status 5 dias, HP global, Top 10 de dano, ataques diarios e baus)
create or replace function public.aw_get_world_boss_hub(
  p_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev aw_world_boss_events%rowtype;
  v_me aw_world_boss_damage%rowtype;
  v_has_me boolean := false;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_used_today integer := 0;
  v_attacks_left integer := 3;
  v_my_rank integer := null;
  v_top10 jsonb := '[]'::jsonb;
  v_is_ended boolean := false;
  v_progress_pct numeric := 0;
begin
  select * into v_ev from aw_world_boss_events order by id desc limit 1;
  if not found then
    insert into aw_world_boss_events (boss_name, boss_tier, max_hp, current_hp, kills, started_at, ends_at, active)
    values ('Astralys, Dragao Estelar', 1, 100000000, 100000000, 0, now(), now() + interval '5 days', true)
    returning * into v_ev;
  end if;

  v_is_ended := (now() >= v_ev.ends_at) or (not v_ev.active);
  if v_ev.kills > 0 then
    v_progress_pct := 100;
  elsif v_ev.max_hp > 0 then
    v_progress_pct := least(100, greatest(0, round(((v_ev.max_hp - v_ev.current_hp)::numeric / v_ev.max_hp::numeric) * 100, 2)));
  end if;

  if p_token is not null and p_token ~ '^[a-fA-F0-9]{32}$' then
    select * into v_me
      from aw_world_boss_damage
     where event_id = v_ev.id
       and session_token = p_token;
    v_has_me := found;
    if v_has_me then
      v_used_today := case when v_me.attacks_date = v_today then coalesce(v_me.attacks_used_today, 0) else 0 end;
      v_attacks_left := greatest(0, 3 - v_used_today);
      if v_me.total_damage > 0 then
        select count(*) + 1 into v_my_rank
          from aw_world_boss_damage
         where event_id = v_ev.id
           and total_damage > v_me.total_damage;
      end if;
    end if;
  end if;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_top10
  from (
    select
      row_number() over (order by total_damage desc, updated_at asc) as rank,
      player_name,
      total_damage,
      best_hit,
      (session_token = p_token) as is_me
    from aw_world_boss_damage
    where event_id = v_ev.id and total_damage > 0
    order by total_damage desc, updated_at asc
    limit 10
  ) t;

  return jsonb_build_object(
    'ok', true,
    'event', jsonb_build_object(
      'id', v_ev.id,
      'boss_name', v_ev.boss_name,
      'boss_tier', v_ev.boss_tier,
      'max_hp', v_ev.max_hp,
      'current_hp', v_ev.current_hp,
      'kills', v_ev.kills,
      'total_damage_dealt', v_ev.total_damage_dealt,
      'progress_pct', v_progress_pct,
      'started_at', v_ev.started_at,
      'ends_at', v_ev.ends_at,
      'server_now', now(),
      'is_ended', v_is_ended
    ),
    'me', jsonb_build_object(
      'participated', (v_has_me and coalesce(v_me.total_damage, 0) > 0),
      'total_damage', case when v_has_me then v_me.total_damage else 0 end,
      'best_hit', case when v_has_me then v_me.best_hit else 0 end,
      'rank', v_my_rank,
      'attacks_left', case when v_is_ended then 0 else v_attacks_left end,
      'attacks_max', 3,
      'claimed_milestones', case when v_has_me then to_jsonb(coalesce(v_me.claimed_milestones, '{}'::integer[])) else '[]'::jsonb end
    ),
    'top10', v_top10
  );
end;
$$;

-- Registra ataque no Chefe Mundial (ate 3/dia durante os 5 dias; aumenta HP toda vez que o servidor derrotar)
create or replace function public.aw_report_world_boss_attack(
  p_token text,
  p_damage bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev aw_world_boss_events%rowtype;
  v_save aw_saves%rowtype;
  v_me aw_world_boss_damage%rowtype;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_used integer := 0;
  v_dmg bigint := least(500000000, greatest(0, coalesce(p_damage, 0)));
  v_name text := 'Comandante';
  v_killed boolean := false;
  v_new_hp bigint;
  v_new_max bigint;
  v_new_tier integer;
  v_new_kills integer;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

  select * into v_ev from aw_world_boss_events order by id desc limit 1 for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Nenhum evento do Chefe Mundial ativo.');
  end if;
  if now() >= v_ev.ends_at or not v_ev.active then
    return jsonb_build_object('ok', false, 'ended', true, 'error', 'O periodo de 5 dias deste Chefe Mundial ja encerrou.');
  end if;

  select * into v_save from aw_saves where session_token = p_token;
  if found and coalesce(v_save.player_name, '') <> '' then
    v_name := v_save.player_name;
  end if;

  select * into v_me
    from aw_world_boss_damage
   where event_id = v_ev.id
     and session_token = p_token
     for update;

  if found then
    v_used := case when v_me.attacks_date = v_today then coalesce(v_me.attacks_used_today, 0) else 0 end;
    if v_used >= 3 then
      return jsonb_build_object('ok', false, 'error', 'Voce ja usou seus 3 ataques diarios no Chefe Mundial.');
    end if;
    update aw_world_boss_damage
       set player_name = v_name,
           total_damage = total_damage + v_dmg,
           best_hit = greatest(best_hit, v_dmg),
           attacks_used_today = v_used + 1,
           attacks_date = v_today,
           updated_at = now()
     where event_id = v_ev.id
       and session_token = p_token;
  else
    insert into aw_world_boss_damage (event_id, session_token, player_name, total_damage, best_hit, attacks_used_today, attacks_date, updated_at)
    values (v_ev.id, p_token, v_name, v_dmg, v_dmg, 1, v_today, now());
    v_used := 0;
  end if;

  v_new_hp := v_ev.current_hp - v_dmg;
  v_new_max := v_ev.max_hp;
  v_new_tier := v_ev.boss_tier;
  v_new_kills := v_ev.kills;

  if v_new_hp <= 0 then
    v_killed := true;
    v_new_kills := v_ev.kills + 1;
    v_new_tier := v_ev.boss_tier + 1;
    -- Toda vez que o servidor derrota o Dragao Estelar, ele renasce com +65% de HP maximo!
    v_new_max := round(v_ev.max_hp::numeric * 1.65)::bigint;
    v_new_hp := v_new_max;
  end if;

  update aw_world_boss_events
     set current_hp = v_new_hp,
         max_hp = v_new_max,
         boss_tier = v_new_tier,
         kills = v_new_kills,
         total_damage_dealt = total_damage_dealt + v_dmg
   where id = v_ev.id;

  return jsonb_build_object(
    'ok', true,
    'damage_recorded', v_dmg,
    'killed_boss', v_killed,
    'boss_tier', v_new_tier,
    'kills', v_new_kills,
    'current_hp', v_new_hp,
    'max_hp', v_new_max,
    'attacks_left', greatest(0, 3 - (v_used + 1))
  );
end;
$$;

-- Resgata bau cooperativo (25%, 50%, 75%, 100%) - liberado para qualquer participante do evento
create or replace function public.aw_claim_world_boss_milestone(
  p_token text,
  p_milestone integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev aw_world_boss_events%rowtype;
  v_me aw_world_boss_damage%rowtype;
  v_pct numeric := 0;
  v_gems integer := 0;
  v_gold bigint := 0;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;
  if p_milestone not in (25, 50, 75, 100) then
    return jsonb_build_object('ok', false, 'error', 'Meta invalida.');
  end if;

  select * into v_ev from aw_world_boss_events order by id desc limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Evento nao encontrado.');
  end if;

  if v_ev.kills > 0 then
    v_pct := 100;
  elsif v_ev.max_hp > 0 then
    v_pct := ((v_ev.max_hp - v_ev.current_hp)::numeric / v_ev.max_hp::numeric) * 100;
  end if;

  if v_pct < p_milestone then
    return jsonb_build_object('ok', false, 'error', 'O servidor ainda nao atingiu esta meta de dano.');
  end if;

  select * into v_me
    from aw_world_boss_damage
   where event_id = v_ev.id
     and session_token = p_token
     for update;

  if not found or v_me.total_damage <= 0 then
    return jsonb_build_object('ok', false, 'error', 'Ataque o Chefe Mundial pelo menos 1 vez para participar dos premios.');
  end if;

  if p_milestone = any(coalesce(v_me.claimed_milestones, '{}'::integer[])) then
    return jsonb_build_object('ok', false, 'error', 'Bau ja resgatado neste evento.');
  end if;

  v_gems := case p_milestone when 25 then 250 when 50 then 400 when 75 then 650 else 1200 end;
  v_gold := case p_milestone when 25 then 50000 when 50 then 120000 when 75 then 250000 else 500000 end;

  update aw_world_boss_damage
     set claimed_milestones = array_append(coalesce(claimed_milestones, '{}'::integer[]), p_milestone),
         updated_at = now()
   where event_id = v_ev.id
     and session_token = p_token;

  return jsonb_build_object(
    'ok', true,
    'milestone', p_milestone,
    'gems', v_gems,
    'gold', v_gold
  );
end;
$$;

-- Funcao administrativa para iniciar um novo ciclo de 5 dias do Chefe Mundial quando quiser:
--   select public.aw_start_next_world_boss();
create or replace function public.aw_start_next_world_boss()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev aw_world_boss_events%rowtype;
  v_next_tier integer := 1;
  v_next_hp bigint := 100000000;
  v_new aw_world_boss_events%rowtype;
begin
  select * into v_prev from aw_world_boss_events order by id desc limit 1;
  if found then
    update aw_world_boss_events set active = false where id = v_prev.id;
    v_next_tier := greatest(1, v_prev.boss_tier);
    v_next_hp := greatest(100000000, v_prev.max_hp);
  end if;

  insert into aw_world_boss_events (boss_name, boss_tier, max_hp, current_hp, kills, started_at, ends_at, active)
  values ('Astralys, Dragao Estelar', v_next_tier, v_next_hp, v_next_hp, 0, now(), now() + interval '5 days', true)
  returning * into v_new;

  return jsonb_build_object(
    'ok', true,
    'event_id', v_new.id,
    'boss_tier', v_new.boss_tier,
    'max_hp', v_new.max_hp,
    'ends_at', v_new.ends_at
  );
end;
$$;

revoke all on function public.aw_start_next_world_boss() from public, anon, authenticated;
grant execute on function public.aw_get_world_boss_hub(text) to anon, authenticated;
grant execute on function public.aw_report_world_boss_attack(text, bigint) to anon, authenticated;
grant execute on function public.aw_claim_world_boss_milestone(text, integer) to anon, authenticated;
