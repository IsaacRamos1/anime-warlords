-- ============================================================
-- ANIME WARLORDS — Supabase Cloud Save Setup (PostgreSQL + RPC)
-- Cole este arquivo inteiro no SQL Editor do Supabase e clique em RUN.
-- ============================================================

create table if not exists public.aw_saves (
  session_token text primary key,
  transfer_code text unique not null,
  active_device_id text not null,
  revision integer not null default 1,
  save_data jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_aw_saves_transfer_code on public.aw_saves (transfer_code);

-- Ativa RLS sem políticas públicas de SELECT direto (ninguém consegue listar saves de outros!)
alter table public.aw_saves enable row level security;

-- 1) Salvar progresso (com proteção contra sobrescrita por dispositivo antigo)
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
begin
  select * into v_row from aw_saves where session_token = p_token;

  if not found then
    insert into aw_saves (session_token, transfer_code, active_device_id, revision, save_data, updated_at)
    values (p_token, upper(trim(p_code)), p_device_id, greatest(1, p_revision), p_data, now());
    return jsonb_build_object('ok', true, 'revision', greatest(1, p_revision));
  end if;

  -- Se outro dispositivo assumiu esta conta ou a nuvem tem uma revisão mais nova, bloqueia sobrescrita!
  if v_row.active_device_id <> p_device_id and v_row.revision >= p_revision then
    return jsonb_build_object(
      'ok', false,
      'conflict', true,
      'cloud_revision', v_row.revision,
      'message', 'Esta conta foi atualizada em outro dispositivo.'
    );
  end if;

  update aw_saves
     set active_device_id = p_device_id,
         revision = greatest(v_row.revision + 1, p_revision),
         save_data = p_data,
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
begin
  select * into v_row from aw_saves where transfer_code = upper(trim(p_code));

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Código não encontrado.');
  end if;

  -- Transfere a sessão ativa para este dispositivo e avança a revisão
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
begin
  update aw_saves
     set transfer_code = upper(trim(p_new_code)),
         updated_at = now()
   where session_token = p_token;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Conta ainda não salva na nuvem.');
  end if;

  return jsonb_build_object('ok', true, 'transfer_code', upper(trim(p_new_code)));
end;
$$;

grant execute on function public.aw_save_progress(text, text, text, integer, jsonb) to anon, authenticated;
grant execute on function public.aw_load_by_code(text, text) to anon, authenticated;
grant execute on function public.aw_sync_by_token(text, text) to anon, authenticated;
grant execute on function public.aw_rotate_code(text, text) to anon, authenticated;
