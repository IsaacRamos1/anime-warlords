-- ============================================================
-- ANIME WARLORDS - PAUSA DO RESET + RESTAURACAO DA ERA 1
-- Rode este script inteiro no SQL Editor do Supabase.
-- Seguro para rodar mais de uma vez (nao duplica recompensas).
-- ============================================================

-- 1) PAUSA IMEDIATA DO RESET (impede qualquer outro jogador de ser resetado)
update public.aw_game_config
   set active_era = 1,
       era1_closed = false
 where id = 1;

-- Reune todas as contas na mesma Arena (evita jogadores separados/sumidos)
update public.aw_saves
   set account_era = 1
 where session_token is not null;

-- Restaura team_power e team_snapshot na Arena para quem AINDA NAO clicou no reset
update public.aw_saves s
   set team_power = greatest(s.team_power, h.team_power),
       team_snapshot = case
         when jsonb_typeof(s.team_snapshot) = 'array' and jsonb_array_length(s.team_snapshot) > 0 then s.team_snapshot
         else h.team_snapshot
       end,
       pvp_mmr = greatest(s.pvp_mmr, h.pvp_mmr)
  from public.aw_era_hall_of_fame h
 where h.era_number = 1
   and lower(s.player_name) = lower(h.player_name)
   and s.pioneer_kit_claimed = false;

-- 2) FUNCAO DE RESTAURACAO AUTOMATICA PARA QUEM JA CLICOU NO RESET
create or replace function public.aw_restore_era1_pioneers(
  p_bonus_gems integer default 15000,
  p_bonus_gold integer default 500000
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_save record;
  v_hof public.aw_era_hall_of_fame%rowtype;
  v_has_hof boolean;
  v_data jsonb;
  v_owned jsonb;
  v_team jsonb;
  v_mem jsonb;
  v_cid text;
  v_cur_entry jsonb;
  v_new_lvl integer;
  v_new_awake integer;
  v_new_count integer;
  v_cleared jsonb;
  v_max_stage integer;
  v_target_level integer;
  v_target_energy integer;
  v_new_prestige integer;
  v_new_uw integer;
  v_restored_hof integer := 0;
  v_restored_other integer := 0;
  v_names jsonb := '[]'::jsonb;
  v_now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  for v_save in
    select *
      from public.aw_saves
     where pioneer_kit_claimed = true
       and coalesce((save_data->>'era1Restored')::boolean, false) = false
  loop
    v_data := coalesce(v_save.save_data, '{}'::jsonb);
    v_owned := coalesce(v_data->'owned', '{}'::jsonb);
    v_has_hof := false;

    if coalesce(v_save.player_name, '') <> '' then
      select * into v_hof
        from public.aw_era_hall_of_fame
       where era_number = 1
         and lower(player_name) = lower(v_save.player_name)
       order by rank_pos asc
       limit 1;
      v_has_hof := found;
    end if;

    if v_has_hof then
      v_team := '[]'::jsonb;
      -- Restaura cada heroi do time principal salvo no Hall da Fama no nivel e despertar exatos
      if jsonb_typeof(v_hof.team_snapshot) = 'array' then
        for v_mem in select * from jsonb_array_elements(v_hof.team_snapshot)
        loop
          v_cid := v_mem->>'id';
          if v_cid is not null and v_cid <> '' then
            v_cur_entry := coalesce(v_owned->v_cid, '{}'::jsonb);
            v_new_lvl := greatest(
              coalesce((v_cur_entry->>'level')::integer, 1),
              coalesce((v_mem->>'level')::integer, 1)
            );
            v_new_awake := greatest(
              coalesce((v_cur_entry->>'awake')::integer, 0),
              coalesce((v_mem->>'awake')::integer, 0)
            );
            v_new_count := greatest(
              coalesce((v_cur_entry->>'count')::integer, 1),
              1
            );
            v_owned := jsonb_set(
              v_owned,
              array[v_cid],
              jsonb_build_object('count', v_new_count, 'level', v_new_lvl, 'awake', v_new_awake),
              true
            );
            v_team := v_team || to_jsonb(v_cid);
          end if;
        end loop;
      end if;

      v_new_prestige := greatest(
        coalesce((v_data->>'prestigeResets')::integer, 0),
        coalesce(v_hof.prestige_resets, 0)
      );
      v_new_uw := greatest(
        coalesce((v_data->'underworldBoss'->>'level')::integer, 1),
        coalesce(v_hof.underworld_level, 1)
      );

      if v_hof.team_power >= 30000 or v_new_prestige >= 1 or v_new_uw >= 5 then
        v_cleared := '[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20]'::jsonb;
        v_max_stage := 21;
        v_target_level := greatest(coalesce((v_data->>'level')::integer, 1), 28);
      else
        v_cleared := '[1,2,3,4,5,6,7,8,9,10]'::jsonb;
        v_max_stage := 11;
        v_target_level := greatest(coalesce((v_data->>'level')::integer, 1), 16);
      end if;
      v_target_energy := least(220, 30 + (v_target_level - 1) * 5);

      v_data := jsonb_set(v_data, '{owned}', v_owned, true);
      if jsonb_array_length(v_team) > 0 then
        v_data := jsonb_set(v_data, '{team}', v_team, true);
        v_data := jsonb_set(v_data, '{featuredId}', v_team->0, true);
      end if;
      v_data := jsonb_set(v_data, '{prestigeResets}', to_jsonb(v_new_prestige), true);
      v_data := jsonb_set(
        v_data,
        '{underworldBoss}',
        jsonb_build_object('level', v_new_uw, 'kills', greatest(0, v_new_uw - 1)),
        true
      );
      v_data := jsonb_set(v_data, '{clearedStages}', v_cleared, true);
      v_data := jsonb_set(v_data, '{maxUnlockedStage}', to_jsonb(v_max_stage), true);
      v_data := jsonb_set(v_data, '{level}', to_jsonb(v_target_level), true);
      v_data := jsonb_set(v_data, '{maxEnergy}', to_jsonb(v_target_energy), true);
      v_data := jsonb_set(v_data, '{energy}', to_jsonb(v_target_energy), true);
      v_data := jsonb_set(v_data, '{gems}', to_jsonb(coalesce((v_data->>'gems')::bigint, 0) + p_bonus_gems), true);
      v_data := jsonb_set(v_data, '{gold}', to_jsonb(coalesce((v_data->>'gold')::bigint, 0) + p_bonus_gold), true);
      v_data := jsonb_set(v_data, '{accountEra}', '1'::jsonb, true);
      v_data := jsonb_set(v_data, '{era1Pioneer}', 'true'::jsonb, true);
      v_data := jsonb_set(v_data, '{pioneerBadge}', '"Jogador da Era 1"'::jsonb, true);
      v_data := jsonb_set(v_data, '{era1Restored}', 'true'::jsonb, true);
      v_data := jsonb_set(v_data, '{era1RestoredAt}', to_jsonb(v_now_ms), true);

      update public.aw_saves
         set save_data = v_data,
             revision = revision + 100,
             active_device_id = 'era1_restore',
             team_power = greatest(team_power, v_hof.team_power),
             team_snapshot = v_hof.team_snapshot,
             pvp_mmr = greatest(pvp_mmr, v_hof.pvp_mmr),
             era1_pioneer = true,
             account_era = 1,
             updated_at = now()
       where session_token = v_save.session_token;

      v_restored_hof := v_restored_hof + 1;
      v_names := v_names || to_jsonb(v_save.player_name || ' (Hall da Fama #' || v_hof.rank_pos || ')');
    else
      -- Jogador que clicou no reset mas estava fora do Top 20: recebe pacote forte de compensacao
      v_target_level := greatest(coalesce((v_data->>'level')::integer, 1), 15);
      v_target_energy := least(220, 30 + (v_target_level - 1) * 5);
      v_data := jsonb_set(v_data, '{clearedStages}', '[1,2,3,4,5,6,7,8,9,10]'::jsonb, true);
      v_data := jsonb_set(v_data, '{maxUnlockedStage}', '11'::jsonb, true);
      v_data := jsonb_set(v_data, '{level}', to_jsonb(v_target_level), true);
      v_data := jsonb_set(v_data, '{maxEnergy}', to_jsonb(v_target_energy), true);
      v_data := jsonb_set(v_data, '{energy}', to_jsonb(v_target_energy), true);
      v_data := jsonb_set(v_data, '{gems}', to_jsonb(coalesce((v_data->>'gems')::bigint, 0) + p_bonus_gems), true);
      v_data := jsonb_set(v_data, '{gold}', to_jsonb(coalesce((v_data->>'gold')::bigint, 0) + p_bonus_gold), true);
      v_data := jsonb_set(v_data, '{accountEra}', '1'::jsonb, true);
      v_data := jsonb_set(v_data, '{era1Pioneer}', 'true'::jsonb, true);
      v_data := jsonb_set(v_data, '{pioneerBadge}', '"Jogador da Era 1"'::jsonb, true);
      v_data := jsonb_set(v_data, '{era1Restored}', 'true'::jsonb, true);
      v_data := jsonb_set(v_data, '{era1RestoredAt}', to_jsonb(v_now_ms), true);

      update public.aw_saves
         set save_data = v_data,
             revision = revision + 100,
             active_device_id = 'era1_restore',
             era1_pioneer = true,
             account_era = 1,
             updated_at = now()
       where session_token = v_save.session_token;

      v_restored_other := v_restored_other + 1;
      v_names := v_names || to_jsonb(coalesce(v_save.player_name, 'SemNome') || ' (Compensacao)');
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'restored_from_hall_of_fame', v_restored_hof,
    'restored_with_compensation', v_restored_other,
    'players', v_names
  );
end;
$$;

revoke all on function public.aw_restore_era1_pioneers(integer, integer) from public, anon, authenticated;

-- 3) FUNCAO OPCIONAL PARA AJUSTE MANUAL DE UM JOGADOR PELO NICK
-- Exemplo de uso futuro (se algum amigo quiser ajustar algo extra):
--   select public.aw_grant_compensation_by_name('Vaiquitor', 20000, 1000000, 0, 0);
create or replace function public.aw_grant_compensation_by_name(
  p_player_name text,
  p_add_gems integer default 0,
  p_add_gold bigint default 0,
  p_min_prestige integer default 0,
  p_min_uw_level integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_save public.aw_saves%rowtype;
  v_data jsonb;
  v_new_uw integer;
  v_now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  select * into v_save
    from public.aw_saves
   where lower(player_name) = lower(trim(p_player_name))
   limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Jogador nao encontrado: ' || coalesce(p_player_name, ''));
  end if;

  v_data := coalesce(v_save.save_data, '{}'::jsonb);
  v_new_uw := greatest(coalesce((v_data->'underworldBoss'->>'level')::integer, 1), coalesce(p_min_uw_level, 1));

  v_data := jsonb_set(v_data, '{gems}', to_jsonb(coalesce((v_data->>'gems')::bigint, 0) + greatest(0, coalesce(p_add_gems, 0))), true);
  v_data := jsonb_set(v_data, '{gold}', to_jsonb(coalesce((v_data->>'gold')::bigint, 0) + greatest(0, coalesce(p_add_gold, 0))), true);
  v_data := jsonb_set(v_data, '{prestigeResets}', to_jsonb(greatest(coalesce((v_data->>'prestigeResets')::integer, 0), greatest(0, coalesce(p_min_prestige, 0)))), true);
  v_data := jsonb_set(v_data, '{underworldBoss}', jsonb_build_object('level', v_new_uw, 'kills', greatest(0, v_new_uw - 1)), true);
  v_data := jsonb_set(v_data, '{era1Restored}', 'true'::jsonb, true);
  v_data := jsonb_set(v_data, '{era1RestoredAt}', to_jsonb(v_now_ms), true);

  update public.aw_saves
     set save_data = v_data,
         revision = revision + 100,
         active_device_id = 'era1_restore',
         updated_at = now()
   where session_token = v_save.session_token;

  return jsonb_build_object(
    'ok', true,
    'player_name', v_save.player_name,
    'new_gems', (v_data->>'gems')::bigint,
    'new_gold', (v_data->>'gold')::bigint,
    'prestige', (v_data->>'prestigeResets')::integer,
    'underworld_level', v_new_uw
  );
end;
$$;

revoke all on function public.aw_grant_compensation_by_name(text, integer, bigint, integer, integer) from public, anon, authenticated;

-- 4) EXECUTA A RESTAURACAO AGORA E MOSTRA O RESULTADO
select public.aw_restore_era1_pioneers(15000, 500000);
