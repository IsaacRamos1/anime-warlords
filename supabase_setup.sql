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

  -- Proteção anti-spam básica (mínimo 1s entre gravações na mesma conta)
  if now() - v_row.updated_at < interval '1 second' then
    return jsonb_build_object('ok', true, 'revision', v_row.revision, 'throttled', true);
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
