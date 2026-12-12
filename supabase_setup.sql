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

  select * into v_row from aw_saves where session_token = p_token;

  if not found then
    if v_new_gems > 100000 or v_new_uw > 100 or v_new_resets > 25 then
      v_flagged := true;
      v_reason := 'initial_state_anomaly';
    end if;
    insert into aw_saves (session_token, transfer_code, active_device_id, revision, save_data, flagged, flag_reason, updated_at)
    values (p_token, v_code, p_device_id, greatest(1, p_revision), v_clean_data, v_flagged, v_reason, now());
    return jsonb_build_object('ok', true, 'revision', greatest(1, p_revision));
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

  -- Checagem de saltos impossíveis entre revisões (marca conta fora de futuros rankings)
  v_flagged := v_row.flagged;
  v_reason := v_row.flag_reason;
  v_old_gems := coalesce((v_row.save_data->>'gems')::numeric, 0);
  v_old_uw := coalesce((v_row.save_data->'underworldBoss'->>'level')::integer, 1);
  v_old_resets := coalesce((v_row.save_data->>'prestigeResets')::integer, 0);

  if (v_new_gems - v_old_gems) > 25000 then
    v_flagged := true;
    v_reason := 'gems_jump_anomaly';
  elsif (v_new_uw - v_old_uw) > 15 then
    v_flagged := true;
    v_reason := 'underworld_jump_anomaly';
  elsif (v_new_resets - v_old_resets) > 5 then
    v_flagged := true;
    v_reason := 'prestige_jump_anomaly';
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

  return jsonb_build_object('ok', true, 'revision', p_revision);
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
     set active_device_id = p_device_id,
         updated_at = now()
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
  closed boolean not null default false
);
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
begin
  select * into v_cur from aw_seasons where closed = false order by season_number desc limit 1;

  if not found then
    insert into aw_seasons (season_number, started_at, ends_at, closed)
    values (1, now(), now() + interval '5 days', false)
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

    insert into aw_seasons (season_number, started_at, ends_at, closed)
    values (v_cur.season_number + 1, now(), now() + interval '5 days', false)
    returning * into v_cur;
  end if;

  return v_cur;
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
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{32}$' then
    return jsonb_build_object('ok', false, 'error', 'Token invalido.');
  end if;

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
    'season', jsonb_build_object(
      'number', v_season.season_number,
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
