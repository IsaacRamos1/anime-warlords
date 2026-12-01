// ==========================================
// ANIME WARLORDS — State, Gacha & Mechanics
// ==========================================

import { CHARACTERS, CHAR_MAP, ELEMENTS, RARITIES, STAGES, QUICK_QUESTS, GACHA_COSTS } from './data.js?v=35';

const SAVE_KEY = 'anime_warlords_save_v1';
const ENERGY_REGEN_SECONDS = 25; // Fast & fun regen (1 energy every 25s)

export function createInitialState() {
  return {
    playerName: 'Comandante',
    level: 1,
    xp: 0,
    gold: 1500,
    gems: 1200, // Enough for a thrilling first 10x pull + extras!
    energy: 30,
    maxEnergy: 30,
    lastEnergyTick: Date.now(),
    pity: 0,
    totalPulls: 0,
    // Owned map: { [charId]: { count: number, level: number, awake: number } }
    owned: {
      hana: { count: 1, level: 1, awake: 0 },
      mio:  { count: 1, level: 1, awake: 0 },
    },
    team: ['hana', 'mio'], // Up to 4 characters
    featuredId: 'hana',
    homeSlideshow: false,
    clearedStages: [], // array of stage ids
    maxUnlockedStage: 1,
    dailyBonusClaimedDate: null,
    energyRefillsToday: 0,
    energyRefillDate: null,
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw);
    const base = createInitialState();
    const merged = { ...base, ...parsed };
    // Sanitize owned & team in case roster changed
    const cleanOwned = {};
    for (const [id, data] of Object.entries(merged.owned || {})) {
      if (CHAR_MAP[id]) cleanOwned[id] = data;
    }
    if (Object.keys(cleanOwned).length === 0) {
      cleanOwned.hana = { count: 1, level: 1, awake: 0 };
    }
    merged.owned = cleanOwned;
    merged.team = (merged.team || []).filter(id => cleanOwned[id]).slice(0, 4);
    if (merged.team.length === 0) merged.team = [Object.keys(cleanOwned)[0]];
    if (!cleanOwned[merged.featuredId]) merged.featuredId = merged.team[0];
    return merged;
  } catch {
    return createInitialState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('Could not save state:', e);
  }
}

export function resetSave() {
  localStorage.removeItem(SAVE_KEY);
  return createInitialState();
}

// XP curve
export function xpForNextLevel(level) {
  return Math.floor(80 * Math.pow(level, 1.35));
}

export function grantXp(state, amount) {
  state.xp += amount;
  let leveledUp = false;
  while (state.xp >= xpForNextLevel(state.level)) {
    state.xp -= xpForNextLevel(state.level);
    state.level += 1;
    state.maxEnergy = 30 + (state.level - 1) * 4;
    state.energy = state.maxEnergy; // Full energy refill on level up!
    state.gems += 50; // Level up bonus!
    leveledUp = true;
  }
  return leveledUp;
}

export function tickEnergy(state) {
  const now = Date.now();
  if (state.energy >= state.maxEnergy) {
    state.lastEnergyTick = now;
    return { changed: false, secondsToNext: 0 };
  }
  const elapsedSec = Math.floor((now - state.lastEnergyTick) / 1000);
  if (elapsedSec >= ENERGY_REGEN_SECONDS) {
    const gained = Math.floor(elapsedSec / ENERGY_REGEN_SECONDS);
    state.energy = Math.min(state.maxEnergy, state.energy + gained);
    state.lastEnergyTick = state.energy >= state.maxEnergy
      ? now
      : state.lastEnergyTick + gained * ENERGY_REGEN_SECONDS * 1000;
    return { changed: true, secondsToNext: ENERGY_REGEN_SECONDS - Math.floor((now - state.lastEnergyTick) / 1000) };
  }
  return { changed: false, secondsToNext: Math.max(0, ENERGY_REGEN_SECONDS - elapsedSec) };
}

// Rarity-scaled growth per level:
// Higher-star heroines start closer at Lv.1, but scale dramatically stronger per level up!
export const LEVEL_GROWTH_BY_RARITY = {
  1: 0.10, // +10% per level
  2: 0.13, // +13% per level
  3: 0.17, // +17% per level
  4: 0.23, // +23% per level
  5: 0.32, // +32% per level
  6: 0.44, // +44% per level
};

// Character stats with Level & Awakening (duplicate fusion)
export function getCharStats(charId, ownedEntry) {
  const base = CHAR_MAP[charId];
  const level = ownedEntry?.level ?? 1;
  const awake = ownedEntry?.awake ?? 0;
  const growth = LEVEL_GROWTH_BY_RARITY[base.rarity] ?? 0.14;
  const levelMult = 1 + (level - 1) * growth;
  const awakeMult = 1 + awake * 0.28;
  const mult = levelMult * awakeMult;
  const atk = Math.round(base.atk * mult);
  const def = Math.round(base.def * mult);
  const hp  = Math.round(base.hp * mult);
  const power = Math.round(atk * 1.45 + def * 1.15 + hp * 0.22);
  return { atk, def, hp, power, level, awake, growthPct: Math.round(growth * 100) };
}

export function getLevelUpCost(level, rarity) {
  return Math.floor((120 + rarity * 65) * Math.pow(level, 1.32));
}

export function getTeamPower(state) {
  return state.team.reduce((sum, id) => {
    const entry = state.owned[id];
    if (!entry) return sum;
    return sum + getCharStats(id, entry).power;
  }, 0);
}

export function getElementMultiplier(attackerEl, defenderEl) {
  const atk = ELEMENTS[attackerEl];
  if (!atk) return { mult: 1.0, label: null };
  if (atk.strongAgainst === defenderEl) {
    return { mult: 1.35, label: 'SUPER EFETIVO!' };
  }
  if (atk.weakAgainst === defenderEl && attackerEl !== defenderEl) {
    return { mult: 0.80, label: 'RESISTIDO' };
  }
  return { mult: 1.0, label: null };
}

// Gacha Rolling
function pickRarity(mode, guaranteedMinRarity = 1) {
  const roll = Math.random() * 100;
  let acc = 0;
  // Build pool filtered by guaranteedMinRarity
  const tiers = [6, 5, 4, 3, 2, 1].filter(r => r >= guaranteedMinRarity);
  const key = mode === 'gem' ? 'rateGem' : 'rateGold';
  const totalWeight = tiers.reduce((s, r) => s + RARITIES[r][key], 0);
  if (totalWeight <= 0) return guaranteedMinRarity;

  const target = (roll / 100) * totalWeight;
  for (const r of tiers) {
    acc += RARITIES[r][key];
    if (target <= acc) return r;
  }
  return tiers[tiers.length - 1];
}

function pickCharacterByRarity(rarity) {
  const pool = CHARACTERS.filter(c => c.rarity === rarity);
  if (pool.length === 0) return CHARACTERS[0];
  return pool[Math.floor(Math.random() * pool.length)];
}

export function performGacha(state, mode, count) {
  const costKey = `${mode}${count}`;
  const cost = GACHA_COSTS[costKey];
  if (state.gems < cost) return { ok: false, reason: 'Diamantes insuficientes!' };
  state.gems -= cost;

  const results = [];
  for (let i = 0; i < count; i++) {
    let rarity;
    if (mode === 'gem') {
      state.pity += 1;
      state.totalPulls += 1;
      if (state.pity >= GACHA_COSTS.pityLimit) {
        rarity = Math.random() < 0.25 ? 6 : 5;
        state.pity = 0;
      } else {
        const minR = (count === 10 && i === 9 && !results.some(r => r.char.rarity >= 4)) ? 4 : 1;
        rarity = pickRarity('gem', minR);
        if (rarity >= 5) state.pity = 0;
      }
    } else {
      state.totalPulls += 1;
      const minR = (count === 10 && i === 9 && !results.some(r => r.char.rarity >= 3)) ? 3 : 1;
      rarity = pickRarity('gold', minR);
    }

    const char = pickCharacterByRarity(rarity);
    const isNew = !state.owned[char.id];
    if (isNew) {
      state.owned[char.id] = { count: 1, level: 1, awake: 0 };
      // Auto-add to team if team has free slots!
      if (state.team.length < 4) {
        state.team.push(char.id);
      }
    } else {
      state.owned[char.id].count += 1;
    }
    results.push({ char, isNew });
  }

  // Sort 10-pull display or keep dramatic order (put highest rarity last? Keep natural order so surprise hits!)
  saveState(state);
  return { ok: true, results };
}

export function levelUpChar(state, charId) {
  const entry = state.owned[charId];
  const base = CHAR_MAP[charId];
  if (!entry || !base) return { ok: false, reason: 'Personagem não encontrada.' };
  const cost = getLevelUpCost(entry.level, base.rarity);
  if (state.gold < cost) return { ok: false, reason: `Precisa de ${cost.toLocaleString('pt-BR')} Ouro!` };
  state.gold -= cost;
  entry.level += 1;
  saveState(state);
  return { ok: true, newLevel: entry.level };
}

export function awakenChar(state, charId) {
  const entry = state.owned[charId];
  if (!entry) return { ok: false, reason: 'Personagem não encontrada.' };
  if (entry.count < 2) return { ok: false, reason: 'Precisa de pelo menos 1 cópia extra (x2+) para fundir!' };
  entry.count -= 1;
  entry.awake += 1;
  saveState(state);
  return { ok: true, newAwake: entry.awake };
}

export function toggleTeamMember(state, charId) {
  if (!state.owned[charId]) return { ok: false };
  const idx = state.team.indexOf(charId);
  if (idx >= 0) {
    if (state.team.length <= 1) return { ok: false, reason: 'Seu time precisa ter pelo menos 1 garota!' };
    state.team.splice(idx, 1);
  } else {
    if (state.team.length >= 4) return { ok: false, reason: 'Time cheio (máximo 4)! Remova alguém primeiro.' };
    state.team.push(charId);
  }
  saveState(state);
  return { ok: true };
}

export function autoOptimizeTeam(state) {
  const allOwned = Object.keys(state.owned).sort((a, b) => {
    return getCharStats(b, state.owned[b]).power - getCharStats(a, state.owned[a]).power;
  });
  state.team = allOwned.slice(0, 4);
  if (state.team[0]) state.featuredId = state.team[0];
  saveState(state);
}

export function runQuickQuest(state, questId) {
  const q = QUICK_QUESTS.find(item => item.id === questId);
  if (!q) return { ok: false, reason: 'Missão inválida.' };
  if (state.level < q.minLevel) return { ok: false, reason: `Desbloqueia no Nível ${q.minLevel}!` };
  if (state.energy < q.energyCost) return { ok: false, reason: 'Energia insuficiente!' };
  state.energy -= q.energyCost;
  state.gold += q.gold;
  state.gems += q.gems;
  const leveledUp = grantXp(state, q.xp);
  saveState(state);
  return { ok: true, quest: q, leveledUp };
}

export const ENERGY_REFILL_COSTS = [800, 2000, 5000, 10000];

export function getEnergyRefillInfo(state) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.energyRefillDate !== today) {
    state.energyRefillDate = today;
    state.energyRefillsToday = 0;
  }
  const used = state.energyRefillsToday || 0;
  const max = ENERGY_REFILL_COSTS.length;
  const cost = used < max ? ENERGY_REFILL_COSTS[used] : null;
  return { used, max, cost, canRefillMore: used < max };
}

export function refillEnergyWithGold(state) {
  const info = getEnergyRefillInfo(state);
  if (state.energy >= state.maxEnergy) {
    return { ok: false, reason: 'Sua energia já está cheia!' };
  }
  if (!info.canRefillMore) {
    return { ok: false, reason: 'Limite de 4 recargas diárias atingido! Volte amanhã.' };
  }
  if (state.gold < info.cost) {
    return { ok: false, reason: `Ouro insuficiente! Precisa de ${info.cost.toLocaleString('pt-BR')}G.` };
  }
  state.gold -= info.cost;
  state.energy = state.maxEnergy;
  state.lastEnergyTick = Date.now();
  state.energyRefillsToday = info.used + 1;
  saveState(state);
  return { ok: true, cost: info.cost, used: state.energyRefillsToday, max: info.max };
}

export function claimDailyGift(state) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.dailyBonusClaimedDate === today) {
    return { ok: false, reason: 'Você já resgatou o presente de hoje!' };
  }
  state.dailyBonusClaimedDate = today;
  state.gems += 500;
  state.gold += 2000;
  state.energy = state.maxEnergy;
  saveState(state);
  return { ok: true, gems: 500, gold: 2000 };
}

export function completeStageVictory(state, stageId) {
  const stage = STAGES.find(s => s.id === stageId);
  if (!stage) return null;
  const isFirstClear = !state.clearedStages.includes(stageId);
  const goldEarned = stage.rewardGold;
  const gemsEarned = stage.rewardGems + (isFirstClear ? stage.firstClearGems : 0);
  state.gold += goldEarned;
  state.gems += gemsEarned;
  if (isFirstClear) {
    state.clearedStages.push(stageId);
    if (stageId >= state.maxUnlockedStage && stageId < STAGES.length) {
      state.maxUnlockedStage = stageId + 1;
    }
  }
  const leveledUp = grantXp(state, stage.rewardXp);
  saveState(state);
  return { goldEarned, gemsEarned, xpEarned: stage.rewardXp, isFirstClear, leveledUp };
}
