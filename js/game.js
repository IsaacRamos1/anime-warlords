// ==========================================
// ANIME WARLORDS — State, Gacha & Mechanics
// ==========================================

import { CHARACTERS, CHAR_MAP, ELEMENTS, RARITIES, STAGES, QUICK_QUESTS, BUILDINGS, BUILDINGS_UNLOCK_LEVEL, GUILD_EXPEDITIONS, ACHIEVEMENTS, GACHA_COSTS, STELLAR_BANNER_6STAR_IDS, CAMPAIGN_DIFFICULTIES, DIFFICULTY_MAP } from './data.js?v=103';
import { generateSessionToken, generateTransferCode, scheduleCloudSave, updateCloudTeamMeta } from './cloud.js?v=103';

const SAVE_KEY = 'anime_warlords_save_v1';
const ENERGY_REGEN_SECONDS = 25; // Fast & fun regen (1 energy every 25s)

export function createInitialState() {
  return {
    playerName: 'Comandante',
    nameConfirmed: false,
    lastSeenUpdate: '',
    accountEra: 1,
    era1Pioneer: false,
    pioneerBadge: '',
    sessionToken: generateSessionToken(),
    transferCode: generateTransferCode(),
    cloudRevision: 0,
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
    clearedStages: [], // array of stage ids (Normal)
    maxUnlockedStage: 1,
    difficultyCleared: { hard: [], nightmare: [], abyssal: [] },
    difficultyMaxUnlocked: { hard: 1, nightmare: 1, abyssal: 1 },
    unlockedDifficulties: ['normal'],
    dailyBonusClaimedDate: null,
    energyRefillsToday: 0,
    energyRefillDate: null,
    buildings: { gold_mine: 0, tavern: 0, crystal_shrine: 0, legend_forge: 0, arcane_academy: 0 },
    buildingHeroes: { gold_mine: null, tavern: null, crystal_shrine: null, legend_forge: null, arcane_academy: null },
    expeditions: { active: null, completedCount: 0 },
    lastBuildingCollect: Date.now(),
    bankedBuildingGold: 0,
    bankedBuildingGems: 0,
    lastRaidCheckAt: Date.now(),
    lastRaidReport: null,
    achievementTiers: {},
    totalVictories: 0,
    underworldBoss: { level: 1, kills: 0 },
    prestigeResets: 0,
  };
}

export function sanitizePlayerName(raw) {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9À-ÿ _-]/g, '').trim().slice(0, 18);
  return cleaned || 'Comandante';
}

export function sanitizeLoadedState(parsed) {
  const base = createInitialState();
  const merged = { ...base, ...(parsed || {}) };
  merged.playerName = sanitizePlayerName(merged.playerName);
  merged.nameConfirmed = Boolean(merged.nameConfirmed && merged.playerName.toLowerCase() !== 'comandante');
  if (typeof merged.lastSeenUpdate !== 'string') merged.lastSeenUpdate = '';
  if (!merged.sessionToken || typeof merged.sessionToken !== 'string' || !/^[a-fA-F0-9]{32}$/.test(merged.sessionToken)) {
    merged.sessionToken = generateSessionToken();
  }
  if (!merged.transferCode || typeof merged.transferCode !== 'string' || !/^AW-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(merged.transferCode)) {
    merged.transferCode = generateTransferCode();
  }
  if (typeof merged.cloudRevision !== 'number' || merged.cloudRevision < 0) {
    merged.cloudRevision = 0;
  }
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
  merged.buildings = {
    gold_mine: 0,
    tavern: 0,
    crystal_shrine: 0,
    legend_forge: 0,
    arcane_academy: 0,
    ...(merged.buildings || {}),
  };
  const rawGuardians = merged.buildingHeroes || {};
  const cleanGuardians = {};
  const usedGuardianIds = new Set();
  const teamSet = new Set(merged.team);
  for (const b of BUILDINGS) {
    const cid = rawGuardians[b.id];
    // Guardians cannot simultaneously be in the active battle team (prefer keeping battle team intact for legacy saves)
    if (cid && cleanOwned[cid] && !usedGuardianIds.has(cid) && !teamSet.has(cid)) {
      cleanGuardians[b.id] = cid;
      usedGuardianIds.add(cid);
    } else {
      cleanGuardians[b.id] = null;
    }
  }
  merged.buildingHeroes = cleanGuardians;
  if (!merged.lastRaidCheckAt || typeof merged.lastRaidCheckAt !== 'number') {
    merged.lastRaidCheckAt = Date.now();
  }
  if (!merged.lastRaidReport || typeof merged.lastRaidReport !== 'object') {
    merged.lastRaidReport = null;
  }
  if (!merged.expeditions || typeof merged.expeditions !== 'object') {
    merged.expeditions = { active: null, completedCount: 0 };
  } else {
    merged.expeditions.completedCount = Math.max(0, Number(merged.expeditions.completedCount) || 0);
    if (merged.expeditions.active && !merged.expeditions.active.expId) {
      merged.expeditions.active = null;
    }
  }
  if (!merged.lastBuildingCollect) merged.lastBuildingCollect = Date.now();
  if (typeof merged.bankedBuildingGold !== 'number') merged.bankedBuildingGold = 0;
  if (typeof merged.bankedBuildingGems !== 'number') merged.bankedBuildingGems = 0;
  if (!merged.achievementTiers || typeof merged.achievementTiers !== 'object') merged.achievementTiers = {};
  if (typeof merged.totalVictories !== 'number') merged.totalVictories = (merged.clearedStages || []).length;
  if (!merged.underworldBoss || typeof merged.underworldBoss !== 'object') {
    merged.underworldBoss = { level: 1, kills: 0 };
  } else {
    merged.underworldBoss.level = Math.max(1, Number(merged.underworldBoss.level) || 1);
    merged.underworldBoss.kills = Math.max(0, Number(merged.underworldBoss.kills) || 0);
  }
  if (typeof merged.prestigeResets !== 'number' || merged.prestigeResets < 0) merged.prestigeResets = 0;
  const bonusMaxEn = getCitadelBonuses(merged).bonusMaxEnergy;
  merged.maxEnergy = Math.min(MAX_ENERGY_CAP + bonusMaxEn, Math.max(30, 30 + ((merged.level || 1) - 1) * 3) + bonusMaxEn);
  // Auto-unlock next stage/chapter if player already cleared previous cap (e.g. 1-10 -> 2-1)
  const maxCleared = (merged.clearedStages || []).reduce((m, id) => Math.max(m, Number(id) || 0), 0);
  if (maxCleared >= (merged.maxUnlockedStage || 1) && maxCleared < STAGES.length) {
    merged.maxUnlockedStage = maxCleared + 1;
  }
  merged.difficultyCleared = {
    hard: Array.isArray(merged.difficultyCleared?.hard) ? merged.difficultyCleared.hard : [],
    nightmare: Array.isArray(merged.difficultyCleared?.nightmare) ? merged.difficultyCleared.nightmare : [],
    abyssal: Array.isArray(merged.difficultyCleared?.abyssal) ? merged.difficultyCleared.abyssal : [],
  };
  merged.difficultyMaxUnlocked = {
    hard: Math.max(1, Number(merged.difficultyMaxUnlocked?.hard) || 1),
    nightmare: Math.max(1, Number(merged.difficultyMaxUnlocked?.nightmare) || 1),
    abyssal: Math.max(1, Number(merged.difficultyMaxUnlocked?.abyssal) || 1),
  };
  for (const dId of ['hard', 'nightmare', 'abyssal']) {
    const mc = merged.difficultyCleared[dId].reduce((m, id) => Math.max(m, Number(id) || 0), 0);
    if (mc >= merged.difficultyMaxUnlocked[dId] && mc < STAGES.length) {
      merged.difficultyMaxUnlocked[dId] = mc + 1;
    }
  }
  const uSet = new Set(Array.isArray(merged.unlockedDifficulties) ? merged.unlockedDifficulties : ['normal']);
  uSet.add('normal');
  if ((merged.clearedStages || []).includes(10) || merged.difficultyCleared.hard.length > 0) uSet.add('hard');
  if (merged.difficultyCleared.hard.includes(20) || merged.difficultyCleared.nightmare.length > 0) uSet.add('nightmare');
  if (merged.difficultyCleared.nightmare.includes(30) || merged.difficultyCleared.abyssal.length > 0) uSet.add('abyssal');
  merged.unlockedDifficulties = Array.from(uSet);
  return merged;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) {
      const fresh = createInitialState();
      localStorage.setItem(SAVE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const parsed = JSON.parse(raw);
    const hadSession = Boolean(parsed?.sessionToken && parsed?.transferCode);
    const clean = sanitizeLoadedState(parsed);
    if (!hadSession) {
      localStorage.setItem(SAVE_KEY, JSON.stringify(clean));
    }
    return clean;
  } catch {
    return createInitialState();
  }
}

export function buildTeamSnapshot(state) {
  return (state.team || [])
    .filter(id => CHAR_MAP[id] && state.owned?.[id])
    .slice(0, 4)
    .map(id => ({
      id,
      level: state.owned[id].level || 1,
      awake: state.owned[id].awake || 0,
    }));
}

let teamMetaTimer = null;
export function saveState(state, skipCloud = false) {
  try {
    if (!skipCloud) {
      state.localUpdatedAt = Date.now();
      state.hasUnsavedProgress = true;
    }
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    if (!skipCloud) {
      scheduleCloudSave(state);
      clearTimeout(teamMetaTimer);
      teamMetaTimer = setTimeout(() => {
        if (state.sessionToken) {
          updateCloudTeamMeta(state.sessionToken, getTeamPower(state), buildTeamSnapshot(state));
        }
      }, 2200);
    }
  } catch (e) {
    console.warn('Could not save state:', e);
  }
}

export function resetSave() {
  localStorage.removeItem(SAVE_KEY);
  return createInitialState();
}

// XP curve (smooth early game Lv.1-10, steeper mid/late game to prevent infinite energy loops)
export const MAX_ENERGY_CAP = 220;
export const LEVELUP_ENERGY_BONUS = 20;

export function xpForNextLevel(level) {
  return Math.floor(80 * Math.pow(level, 1.35) + Math.pow(Math.max(0, level - 10), 2.15) * 18);
}

export function grantXp(state, amount) {
  state.xp += amount;
  let leveledUp = false;
  const bonusMaxEn = getCitadelBonuses(state).bonusMaxEnergy;
  while (state.xp >= xpForNextLevel(state.level)) {
    state.xp -= xpForNextLevel(state.level);
    state.level += 1;
    state.maxEnergy = Math.min(MAX_ENERGY_CAP + bonusMaxEn, 30 + (state.level - 1) * 3 + bonusMaxEn);
    // Grant fixed +20 energy bonus instead of full infinite refill!
    state.energy = Math.min(state.maxEnergy, (state.energy || 0) + LEVELUP_ENERGY_BONUS);
    state.gems += 50; // Level up bonus!
    leveledUp = true;
  }
  return leveledUp;
}

export function tickEnergy(state) {
  const now = Date.now();
  const regenSec = getCitadelBonuses(state).energyRegenSeconds || ENERGY_REGEN_SECONDS;
  if (state.energy >= state.maxEnergy) {
    state.lastEnergyTick = now;
    return { changed: false, secondsToNext: 0 };
  }
  const elapsedSec = Math.floor((now - state.lastEnergyTick) / 1000);
  if (elapsedSec >= regenSec) {
    const gained = Math.floor(elapsedSec / regenSec);
    state.energy = Math.min(state.maxEnergy, state.energy + gained);
    state.lastEnergyTick = state.energy >= state.maxEnergy
      ? now
      : state.lastEnergyTick + gained * regenSec * 1000;
    return { changed: true, secondsToNext: regenSec - Math.floor((now - state.lastEnergyTick) / 1000) };
  }
  return { changed: false, secondsToNext: Math.max(0, regenSec - elapsedSec) };
}

// Rarity-scaled growth per level:
// Higher-star heroines start closer at Lv.1, but scale dramatically stronger per level up!
export const LEVEL_GROWTH_BY_RARITY = {
  1: 0.10, // +10% per level
  2: 0.13, // +13% per level
  3: 0.17, // +17% per level
  4: 0.23, // +23% per level
  5: 0.32, // +32% per level
  6: 0.68, // +68% per level (Mythic 6★ exclusive scaling!)
};

// Rarity-scaled duplicate fusion bonus (diminishing returns after +10 so 1★ spam never beats 5★/6★)
export const AWAKE_GROWTH_BY_RARITY = {
  1: 0.06, // +6% per fusion (+1.5% after +10)
  2: 0.09, // +9% per fusion (+2.25% after +10)
  3: 0.13, // +13% per fusion (+3.25% after +10)
  4: 0.18, // +18% per fusion (+4.5% after +10)
  5: 0.25, // +25% per fusion (+6.25% after +10)
  6: 0.35, // +35% per fusion (+8.75% after +10)
};

// Character stats with Level & Awakening (duplicate fusion)
export function getCharStats(charId, ownedEntry) {
  const base = CHAR_MAP[charId];
  const level = ownedEntry?.level ?? 1;
  const awake = ownedEntry?.awake ?? 0;
  const growth = LEVEL_GROWTH_BY_RARITY[base.rarity] ?? 0.14;
  const awakeRate = AWAKE_GROWTH_BY_RARITY[base.rarity] ?? 0.10;
  const levelMult = 1 + (level - 1) * growth;
  const fullAwake = Math.min(awake, 10);
  const extraAwake = Math.max(0, awake - 10);
  const awakeMult = 1 + fullAwake * awakeRate + extraAwake * (awakeRate * 0.25);
  const mult = levelMult * awakeMult;
  const atk = Math.round(base.atk * mult);
  const def = Math.round(base.def * mult);
  const hp  = Math.round(base.hp * mult);
  const power = Math.round(atk * 1.45 + def * 1.15 + hp * 0.22);
  return { atk, def, hp, power, level, awake, growthPct: Math.round(growth * 100), awakePct: Math.round(awakeRate * 100) };
}

// PvP Arena Balanced Stats (Soft Power Compression + Prestige Cap at +25%)
export function getPvpPrestigeMult(prestigeResets) {
  return 1 + Math.min(0.25, Math.max(0, Number(prestigeResets) || 0) * 0.125);
}

export function getPvpCharStats(charId, ownedEntry) {
  const base = CHAR_MAP[charId];
  if (!base) return { atk: 1, def: 1, hp: 1, power: 1 };
  const level = Math.max(1, ownedEntry?.level ?? 1);
  const awake = Math.max(0, ownedEntry?.awake ?? 0);
  const growth = LEVEL_GROWTH_BY_RARITY[base.rarity] ?? 0.14;
  const awakeRate = AWAKE_GROWTH_BY_RARITY[base.rarity] ?? 0.10;
  const levelMult = 1 + (level - 1) * growth;
  const fullAwake = Math.min(awake, 10);
  const extraAwake = Math.max(0, awake - 10);
  const awakeMult = 1 + fullAwake * awakeRate + extraAwake * (awakeRate * 0.25);
  const rawMult = levelMult * awakeMult;
  // Soft power-law compression: 10x campaign gap compresses to ~1.45x in PvP
  const pvpMult = rawMult <= 3.0 ? rawMult : 3.0 * Math.pow(rawMult / 3.0, 0.16);
  const atk = Math.round(base.atk * pvpMult);
  const def = Math.round(base.def * pvpMult);
  const hp  = Math.round(base.hp * pvpMult * 1.65);
  const power = Math.round(atk * 1.45 + def * 1.15 + hp * 0.18);
  return { atk, def, hp, power, level, awake };
}

export function getPvpTeamPower(members, prestigeResets = 0) {
  const pMult = getPvpPrestigeMult(prestigeResets);
  const sum = (members || []).reduce((acc, m) => {
    if (!m || !CHAR_MAP[m.id]) return acc;
    return acc + getPvpCharStats(m.id, m).power;
  }, 0);
  return Math.round(sum * pMult);
}

export function getLevelUpCost(level, rarity, discountPct = 0) {
  const raw = Math.floor((120 + rarity * 65) * Math.pow(level, 1.32));
  const mult = Math.max(0.60, 1 - (Number(discountPct) || 0) / 100);
  return Math.max(10, Math.floor(raw * mult));
}

export function getMultiLevelUpCost(currentLevel, rarity, count = 1, discountPct = 0) {
  const n = Math.max(1, Math.min(500, Math.floor(Number(count) || 1)));
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += getLevelUpCost(currentLevel + i, rarity, discountPct);
  }
  return total;
}

export function getMaxAffordableLevels(currentLevel, rarity, gold, maxCap = 500, discountPct = 0) {
  let levels = 0;
  let totalCost = 0;
  let budget = Math.max(0, Math.floor(Number(gold) || 0));
  while (levels < maxCap) {
    const nextCost = getLevelUpCost(currentLevel + levels, rarity, discountPct);
    if (totalCost + nextCost > budget) break;
    totalCost += nextCost;
    levels += 1;
  }
  return {
    levels,
    totalCost: levels > 0 ? totalCost : getLevelUpCost(currentLevel, rarity, discountPct),
  };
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

function pickCharacterByRarity(rarity, featured6StarIds = null) {
  let pool = CHARACTERS.filter(c => c.rarity === rarity);
  const allowed6 = Array.isArray(featured6StarIds) && featured6StarIds.length > 0
    ? featured6StarIds
    : STELLAR_BANNER_6STAR_IDS;
  if (rarity === 6 && Array.isArray(allowed6) && allowed6.length > 0) {
    const featuredPool = pool.filter(c => allowed6.includes(c.id));
    if (featuredPool.length > 0) pool = featuredPool;
  }
  if (pool.length === 0) return CHARACTERS[0];
  return pool[Math.floor(Math.random() * pool.length)];
}

export function getGachaCost(count) {
  const n = Math.max(1, Math.min(200, Math.floor(Number(count) || 1)));
  const packs10 = Math.floor(n / 10);
  const rem = n % 10;
  return packs10 * GACHA_COSTS.gem10 + rem * GACHA_COSTS.gem1;
}

export function performGacha(state, mode, count, featured6StarIds = null) {
  const n = Math.max(1, Math.min(200, Math.floor(Number(count) || 1)));
  const cost = getGachaCost(n);
  if (state.gems < cost) return { ok: false, reason: 'Diamantes insuficientes!' };
  state.gems -= cost;

  const results = [];
  let blockHas4Plus = false;
  for (let i = 0; i < n; i++) {
    if (i % 10 === 0) blockHas4Plus = false;
    let rarity;
    state.pity += 1;
    state.totalPulls += 1;
    if (state.pity >= GACHA_COSTS.pityLimit) {
      rarity = Math.random() < 0.25 ? 6 : 5;
      state.pity = 0;
    } else {
      const isBlockEnd = n >= 10 && (i % 10 === 9);
      const minR = (isBlockEnd && !blockHas4Plus) ? 4 : 1;
      rarity = pickRarity('gem', minR);
      if (rarity >= 5) state.pity = 0;
    }
    if (rarity >= 4) blockHas4Plus = true;

    const char = pickCharacterByRarity(rarity, featured6StarIds);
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

  saveState(state);
  return { ok: true, results, cost, count: n };
}

export function levelUpChar(state, charId, count = 1) {
  const entry = state.owned[charId];
  const base = CHAR_MAP[charId];
  if (!entry || !base) return { ok: false, reason: 'Personagem não encontrada.' };
  const n = Math.max(1, Math.min(500, Math.floor(Number(count) || 1)));
  const discountPct = getCitadelBonuses(state).levelCostDiscountPct;
  const cost = getMultiLevelUpCost(entry.level, base.rarity, n, discountPct);
  if (state.gold < cost) return { ok: false, reason: `Precisa de ${cost.toLocaleString('pt-BR')} Ouro!` };
  state.gold -= cost;
  entry.level += n;
  saveState(state);
  return { ok: true, newLevel: entry.level, gained: n, spent: cost };
}

// Level Inheritance / Transfer (70% conversion, NOT 1:1 — donor resets to Lv.1)
export const LEVEL_TRANSFER_RATIO = 0.70;

export function getLevelTransferPreview(state, donorId, targetId) {
  const donor = state.owned?.[donorId];
  const target = state.owned?.[targetId];
  if (!donor || !target || donorId === targetId) return null;
  const donorLv = donor.level || 1;
  const targetLv = target.level || 1;
  if (donorLv <= 1) return { ok: false, reason: 'O doador precisa estar acima do Nível 1.' };
  const inheritedLv = 1 + Math.max(1, Math.floor((donorLv - 1) * LEVEL_TRANSFER_RATIO));
  if (inheritedLv <= targetLv) {
    return {
      ok: false,
      donorLv,
      targetLv,
      inheritedLv,
      cost: 0,
      reason: `O receptor já está no Nv.${targetLv} (herança de 70% seria Nv.${inheritedLv}).`,
    };
  }
  const gained = inheritedLv - targetLv;
  const cost = Math.max(500, gained * 250);
  return {
    ok: true,
    donorLv,
    targetLv,
    inheritedLv,
    gained,
    cost,
    canAfford: state.gold >= cost,
  };
}

export function transferCharLevel(state, donorId, targetId) {
  const prev = getLevelTransferPreview(state, donorId, targetId);
  if (!prev) return { ok: false, reason: 'Personagens inválidos.' };
  if (!prev.ok) return { ok: false, reason: prev.reason };
  if (state.gold < prev.cost) {
    return { ok: false, reason: `Precisa de ${prev.cost.toLocaleString('pt-BR')} Ouro para a transferência!` };
  }
  state.gold -= prev.cost;
  state.owned[targetId].level = prev.inheritedLv;
  state.owned[donorId].level = 1;
  saveState(state);
  return {
    ok: true,
    donorName: CHAR_MAP[donorId]?.name || donorId,
    targetName: CHAR_MAP[targetId]?.name || targetId,
    newLevel: prev.inheritedLv,
    gained: prev.gained,
    cost: prev.cost,
  };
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

export function awakenAllChars(state) {
  let totalMerges = 0;
  let charsMerged = 0;
  for (const entry of Object.values(state.owned || {})) {
    if (entry.count >= 2) {
      const merges = entry.count - 1;
      entry.awake = (entry.awake || 0) + merges;
      entry.count = 1;
      totalMerges += merges;
      charsMerged += 1;
    }
  }
  if (totalMerges <= 0) {
    return { ok: false, reason: 'Nenhuma carta repetida disponível para fundir!' };
  }
  saveState(state);
  return { ok: true, totalMerges, charsMerged };
}

// ==========================================
// CARD COMBINER / ALCHEMY (5 spare cards of rarity R -> 1 random card of R+1)
// ==========================================
export const COMBINE_REQUIRED = 5;

export function getCombinableAvailForChar(state, cid) {
  const entry = state.owned?.[cid];
  if (!entry) return 0;
  const protectedCopy = (state.team || []).includes(cid) || Boolean(getGuardianBuildingForChar(state, cid));
  return protectedCopy ? Math.max(0, (entry.count || 1) - 1) : (entry.count || 0);
}

export function getCombinableCountByRarity(state, rarity) {
  let total = 0;
  for (const id of Object.keys(state.owned || {})) {
    const base = CHAR_MAP[id];
    if (!base || base.rarity !== rarity) continue;
    total += getCombinableAvailForChar(state, id);
  }
  return total;
}

export function combineSelectedCards(state, sourceRarity, selectedIds) {
  const r = Number(sourceRarity);
  if (r < 1 || r >= 5) return { ok: false, reason: 'Raridade inválida para combinar (máximo: 4★ para 5★).' };
  if (!Array.isArray(selectedIds) || selectedIds.length !== COMBINE_REQUIRED) {
    return { ok: false, reason: `Selecione exatamente ${COMBINE_REQUIRED} cartas ${r}★.` };
  }
  const targetRarity = r + 1;
  const targetPool = CHARACTERS.filter(c => c.rarity === targetRarity);
  if (targetPool.length === 0) return { ok: false, reason: `Nenhuma personagem ${targetRarity}★ disponível.` };

  // Count how many copies of each selected character will be consumed
  const usage = {};
  for (const cid of selectedIds) {
    const base = CHAR_MAP[cid];
    const entry = state.owned?.[cid];
    if (!base || !entry || base.rarity !== r) {
      return { ok: false, reason: `Todas as cartas escolhidas devem ser ${r}★.` };
    }
    const maxAvail = getCombinableAvailForChar(state, cid);
    usage[cid] = (usage[cid] || 0) + 1;
    if (usage[cid] > maxAvail) {
      const inTeam = (state.team || []).includes(cid);
      const guardB = getGuardianBuildingForChar(state, cid);
      return {
        ok: false,
        reason: inTeam
          ? `${base.name} está equipada no Time! Remova do time primeiro ou use outra carta.`
          : guardB
            ? `${base.name} está guardando ${guardB.name}! Remova do prédio primeiro ou use outra carta.`
            : `Cópias insuficientes de ${base.name}.`,
      };
    }
  }

  for (const [cid, qty] of Object.entries(usage)) {
    state.owned[cid].count -= qty;
    if (state.owned[cid].count <= 0) {
      delete state.owned[cid];
      if (state.featuredId === cid) {
        state.featuredId = state.team[0] || Object.keys(state.owned)[0];
      }
    }
  }

  const char = targetPool[Math.floor(Math.random() * targetPool.length)];
  const isNew = !state.owned[char.id];
  if (isNew) {
    state.owned[char.id] = { count: 1, level: 1, awake: 0 };
    if (state.team.length < 4) state.team.push(char.id);
  } else {
    state.owned[char.id].count += 1;
  }

  saveState(state);
  return { ok: true, char, isNew, sourceRarity: r, targetRarity };
}

function combineAllTierInternal(state, sourceRarity) {
  const r = Number(sourceRarity);
  if (r < 1 || r >= 5) return { ok: false, count: 0, results: [], sourceRarity: r, targetRarity: r + 1 };
  const targetRarity = r + 1;
  const targetPool = CHARACTERS.filter(c => c.rarity === targetRarity);
  if (targetPool.length === 0) return { ok: false, count: 0, results: [], sourceRarity: r, targetRarity };

  const candidates = Object.keys(state.owned || {})
    .filter(id => CHAR_MAP[id]?.rarity === r && getCombinableAvailForChar(state, id) > 0)
    .sort((a, b) => getCombinableAvailForChar(state, b) - getCombinableAvailForChar(state, a));

  const flatPool = [];
  for (const cid of candidates) {
    const avail = getCombinableAvailForChar(state, cid);
    for (let k = 0; k < avail; k++) flatPool.push(cid);
  }

  const possible = Math.floor(flatPool.length / COMBINE_REQUIRED);
  if (possible <= 0) return { ok: false, count: 0, results: [], sourceRarity: r, targetRarity };

  const consumeCount = possible * COMBINE_REQUIRED;
  for (let i = 0; i < consumeCount; i++) {
    const cid = flatPool[i];
    if (!state.owned[cid]) continue;
    state.owned[cid].count -= 1;
    if (state.owned[cid].count <= 0) {
      delete state.owned[cid];
      if (state.featuredId === cid) {
        state.featuredId = state.team[0] || Object.keys(state.owned)[0];
      }
    }
  }

  const results = [];
  for (let i = 0; i < possible; i++) {
    const char = targetPool[Math.floor(Math.random() * targetPool.length)];
    const isNew = !state.owned[char.id];
    if (isNew) {
      state.owned[char.id] = { count: 1, level: 1, awake: 0 };
      if (state.team.length < 4) state.team.push(char.id);
    } else {
      state.owned[char.id].count += 1;
    }
    results.push({ char, isNew, sourceRarity: r, targetRarity });
  }

  return { ok: true, count: possible, results, sourceRarity: r, targetRarity };
}

export function combineAllByRarity(state, sourceRarity) {
  const r = Number(sourceRarity);
  if (r < 1 || r >= 5) return { ok: false, reason: 'Raridade inválida (máximo: 4★ para 5★).' };
  const res = combineAllTierInternal(state, r);
  if (!res.ok) return { ok: false, reason: `Precisa de pelo menos ${COMBINE_REQUIRED} cartas ${r}★ disponíveis.` };
  saveState(state);
  return res;
}

export function combineAllCascade(state) {
  const allResults = [];
  const byTier = {};
  let totalCombines = 0;
  // Strictly stops at 4★ -> 5★ (never 5★ -> 6★)
  for (const r of [1, 2, 3, 4]) {
    const res = combineAllTierInternal(state, r);
    if (res.ok && res.count > 0) {
      totalCombines += res.count;
      byTier[r] = res.count;
      allResults.push(...res.results);
    }
  }
  if (totalCombines <= 0) {
    return { ok: false, reason: 'Nenhuma combinação disponível (1★ a 4★).' };
  }
  saveState(state);
  return { ok: true, totalCombines, results: allResults, byTier };
}

export function toggleTeamMember(state, charId) {
  if (!state.owned[charId]) return { ok: false };
  const idx = state.team.indexOf(charId);
  if (idx >= 0) {
    if (state.team.length <= 1) return { ok: false, reason: 'Seu time precisa ter pelo menos 1 garota!' };
    state.team.splice(idx, 1);
  } else {
    const guardB = getGuardianBuildingForChar(state, charId);
    if (guardB) {
      return { ok: false, reason: `${CHAR_MAP[charId]?.name || 'Herói'} está guardando ${guardB.name}! Remova do prédio primeiro.` };
    }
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
  const freeOwned = allOwned.filter(id => !getGuardianBuildingForChar(state, id));
  state.team = (freeOwned.length > 0 ? freeOwned : allOwned).slice(0, 4);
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

export function getDiffClearedStages(state, diffId = 'normal') {
  if (!diffId || diffId === 'normal') return state.clearedStages || [];
  if (!state.difficultyCleared) state.difficultyCleared = { hard: [], nightmare: [], abyssal: [] };
  if (!Array.isArray(state.difficultyCleared[diffId])) state.difficultyCleared[diffId] = [];
  return state.difficultyCleared[diffId];
}

export function getDiffMaxUnlockedStage(state, diffId = 'normal') {
  if (!diffId || diffId === 'normal') return state.maxUnlockedStage || 1;
  if (!state.difficultyMaxUnlocked) state.difficultyMaxUnlocked = { hard: 1, nightmare: 1, abyssal: 1 };
  return Math.max(1, Number(state.difficultyMaxUnlocked[diffId]) || 1);
}

export function isDifficultyUnlocked(state, diffId = 'normal') {
  if (!diffId || diffId === 'normal') return true;
  if (Array.isArray(state.unlockedDifficulties) && state.unlockedDifficulties.includes(diffId)) return true;
  const cfg = DIFFICULTY_MAP[diffId];
  if (!cfg || !cfg.reqDiff) return true;
  return getDiffClearedStages(state, cfg.reqDiff).includes(cfg.reqStage);
}

export function completeStageVictory(state, stageId, diffId = 'normal') {
  const baseStage = STAGES.find(s => s.id === stageId);
  if (!baseStage) return null;
  const activeDiff = DIFFICULTY_MAP[diffId] ? diffId : 'normal';
  const stage = getScaledStage(baseStage, state, activeDiff);
  const citadel = getCitadelBonuses(state);
  const clearedArr = getDiffClearedStages(state, activeDiff);
  const isFirstClear = !clearedArr.includes(stageId);
  const goldEarned = Math.round(stage.rewardGold * (1 + citadel.battleGoldBonusPct / 100));
  const gemsEarned = stage.rewardGems + (isFirstClear ? stage.firstClearGems : 0);
  const xpEarned = Math.round(stage.rewardXp * (1 + citadel.battleXpBonusPct / 100));
  state.gold += goldEarned;
  state.gems += gemsEarned;
  state.totalVictories = (state.totalVictories || 0) + 1;
  if (isFirstClear) {
    clearedArr.push(stageId);
  }
  if (activeDiff === 'normal') {
    if (stageId >= state.maxUnlockedStage && stageId < STAGES.length) {
      state.maxUnlockedStage = stageId + 1;
    }
  } else {
    if (!state.difficultyMaxUnlocked) state.difficultyMaxUnlocked = { hard: 1, nightmare: 1, abyssal: 1 };
    const curMax = state.difficultyMaxUnlocked[activeDiff] || 1;
    if (stageId >= curMax && stageId < STAGES.length) {
      state.difficultyMaxUnlocked[activeDiff] = stageId + 1;
    }
  }
  // Check if clearing this stage unlocks a new Campaign Difficulty
  let unlockedDifficulty = null;
  if (!Array.isArray(state.unlockedDifficulties)) state.unlockedDifficulties = ['normal'];
  for (const d of CAMPAIGN_DIFFICULTIES) {
    if (d.reqDiff === activeDiff && d.reqStage === stageId && !state.unlockedDifficulties.includes(d.id)) {
      state.unlockedDifficulties.push(d.id);
      unlockedDifficulty = d;
    }
  }
  const leveledUp = grantXp(state, xpEarned);
  saveState(state);
  return { goldEarned, gemsEarned, xpEarned, isFirstClear, leveledUp, unlockedDifficulty };
}

export function quickFarmStage(state, stageId, times = 5, diffId = 'normal') {
  const n = Math.max(1, Math.min(20, Math.floor(Number(times) || 5)));
  const baseStage = STAGES.find(s => s.id === stageId);
  if (!baseStage) return { ok: false, reason: 'Fase não encontrada.' };
  const activeDiff = DIFFICULTY_MAP[diffId] ? diffId : 'normal';
  if (!getDiffClearedStages(state, activeDiff).includes(stageId)) {
    return { ok: false, reason: 'Vença esta fase pelo menos 1 vez nesta dificuldade antes de usar Farm Rápido.' };
  }
  const stage = getScaledStage(baseStage, state, activeDiff);
  const citadel = getCitadelBonuses(state);
  const totalEnergy = stage.energyCost * n;
  if (state.energy < totalEnergy) {
    return { ok: false, needEnergy: totalEnergy, reason: `Energia insuficiente! Precisa de ${totalEnergy} de Energia.` };
  }
  state.energy -= totalEnergy;
  const goldEarned = Math.round(stage.rewardGold * n * (1 + citadel.battleGoldBonusPct / 100));
  const gemsEarned = stage.rewardGems * n;
  const xpEarned = Math.round(stage.rewardXp * n * (1 + citadel.battleXpBonusPct / 100));
  state.gold += goldEarned;
  state.gems += gemsEarned;
  state.totalVictories = (state.totalVictories || 0) + n;
  const leveledUp = grantXp(state, xpEarned);
  saveState(state);
  return { ok: true, times: n, stageCode: stage.code, energySpent: totalEnergy, goldEarned, gemsEarned, xpEarned, leveledUp };
}

// ==========================================
// BUILDINGS, GUARDIANS, RAIDS & GUILD EXPEDITIONS (Citadel)
// ==========================================
const BASE_OFFLINE_HOURS = 12;
export const RAID_INTERVAL_MS = 8 * 3600 * 1000; // 1 raid check every 8 hours

export function getGuardianBuildingForChar(state, charId) {
  if (!charId || !state?.buildingHeroes) return null;
  for (const b of BUILDINGS) {
    if (state.buildingHeroes[b.id] === charId) return b;
  }
  return null;
}

export function getBuildingDefenseReq(level) {
  const lv = Math.max(0, Number(level) || 0);
  if (lv < 2) return 0;
  return Math.round(220 * Math.pow(lv, 1.52));
}

export function getHeroGuardianPowerForBuilding(state, charId, buildingOrId) {
  const b = typeof buildingOrId === 'string' ? BUILDINGS.find(x => x.id === buildingOrId) : buildingOrId;
  const c = CHAR_MAP[charId];
  const entry = state.owned?.[charId];
  if (!b || !c || !entry) {
    return { prodBonus: 0, effectBonus: 0, elementMatch: false, totalPct: 0, guardianPower: 0 };
  }
  const stats = getCharStats(charId, entry);
  const power = stats.power || 0;
  const level = entry.level || 1;
  const rarityBonus = (c.rarity || 1) * 0.06; // 6% to 36%
  const levelBonus = Math.min(0.80, Math.round(Math.log2(level + 1) * 11) / 100); // scales strongly with level!
  const powerBonus = Math.min(0.60, Math.round(Math.max(0, Math.log10(Math.max(10, power)) - 1) * 14) / 100); // scales with total power!
  const awakeBonus = Math.min(0.30, (entry.awake || 0) * 0.02); // up to +30%
  const elementMatch = Boolean(b.preferredElement && c.element === b.preferredElement);
  const elBonus = elementMatch ? 0.25 : 0; // +25% Elemental Synergy!
  const prodBonus = rarityBonus + levelBonus + powerBonus + awakeBonus + elBonus;
  const effectBonus = prodBonus * 0.45; // amplifies passive global buffs strongly
  return { prodBonus, effectBonus, elementMatch, totalPct: Math.round(prodBonus * 100), guardianPower: power };
}

export function getBuildingGuardianBonus(state, buildingOrId) {
  const b = typeof buildingOrId === 'string' ? BUILDINGS.find(x => x.id === buildingOrId) : buildingOrId;
  if (!b) return { charId: null, prodBonus: 0, effectBonus: 0, elementMatch: false, totalPct: 0, guardianPower: 0 };
  const charId = state.buildingHeroes?.[b.id] || null;
  if (!charId || !state.owned?.[charId]) {
    return { charId: null, prodBonus: 0, effectBonus: 0, elementMatch: false, totalPct: 0, guardianPower: 0 };
  }
  return { charId, ...getHeroGuardianPowerForBuilding(state, charId, b) };
}

export function getBuildingDefenseStatus(state, buildingOrId) {
  const b = typeof buildingOrId === 'string' ? BUILDINGS.find(x => x.id === buildingOrId) : buildingOrId;
  if (!b) return { level: 0, reqPower: 0, guardianPower: 0, guardianId: null, isProtected: true, needsDefense: false, deficit: 0 };
  const level = Math.max(0, Number(state.buildings?.[b.id]) || 0);
  const reqPower = getBuildingDefenseReq(level);
  const g = getBuildingGuardianBonus(state, b);
  const guardianPower = g.guardianPower || 0;
  const needsDefense = level >= 2;
  const isProtected = !needsDefense || guardianPower >= reqPower;
  return {
    level,
    reqPower,
    guardianPower,
    guardianId: g.charId,
    isProtected,
    needsDefense,
    deficit: Math.max(0, reqPower - guardianPower),
  };
}

export function getNextRaidCountdownMs(state) {
  const last = Number(state?.lastRaidCheckAt) || Date.now();
  return Math.max(0, (last + RAID_INTERVAL_MS) - Date.now());
}

export function checkCitadelRaid(state) {
  const unlocked = (state.level || 1) >= BUILDINGS_UNLOCK_LEVEL || (state.prestigeResets || 0) > 0;
  if (!unlocked) return null;
  const now = Date.now();
  if (!state.lastRaidCheckAt || typeof state.lastRaidCheckAt !== 'number') {
    state.lastRaidCheckAt = now;
    saveState(state, true);
    return null;
  }
  if (now - state.lastRaidCheckAt < RAID_INTERVAL_MS) return null;

  const eligible = BUILDINGS.filter(b => (state.buildings?.[b.id] || 0) >= 2);
  state.lastRaidCheckAt = now;
  if (eligible.length === 0) {
    saveState(state, true);
    return null;
  }

  const vulnerable = eligible.filter(b => !getBuildingDefenseStatus(state, b).isProtected);
  // 70% bias toward vulnerable buildings when any are unprotected
  const pool = (vulnerable.length > 0 && Math.random() < 0.70) ? vulnerable : eligible;
  const target = pool[Math.floor(Math.random() * pool.length)];
  const status = getBuildingDefenseStatus(state, target);
  const lv = status.level;
  const guardianName = status.guardianId ? (CHAR_MAP[status.guardianId]?.name || 'Guardião') : null;

  if (status.isProtected) {
    const gems = 40 + lv * 10;
    const gold = 2500 * lv;
    state.gems = (state.gems || 0) + gems;
    state.gold = (state.gold || 0) + gold;
    state.lastRaidReport = {
      type: 'defended',
      buildingId: target.id,
      buildingName: target.name,
      level: lv,
      guardianName: guardianName || 'Guardião',
      guardianPower: status.guardianPower,
      reqPower: status.reqPower,
      gems,
      gold,
      at: now,
      seen: false,
    };
  } else {
    // Bank pending passive income first, then raiders loot 35% of uncollected stash & downgrade building by 1 level
    const pending = getPendingBuildingIncome(state);
    const lostGold = Math.floor(pending.rawGold * 0.35);
    const lostGems = Math.floor(pending.rawGems * 0.35);
    state.bankedBuildingGold = Math.max(0, pending.rawGold - lostGold);
    state.bankedBuildingGems = Math.max(0, pending.rawGems - lostGems);
    state.lastBuildingCollect = now;
    const newLevel = Math.max(1, lv - 1);
    state.buildings[target.id] = newLevel;
    const bonusMaxEn = getCitadelBonuses(state).bonusMaxEnergy;
    state.maxEnergy = Math.min(MAX_ENERGY_CAP + bonusMaxEn, Math.max(30, 30 + ((state.level || 1) - 1) * 3) + bonusMaxEn);
    state.lastRaidReport = {
      type: 'raided',
      buildingId: target.id,
      buildingName: target.name,
      oldLevel: lv,
      newLevel,
      guardianName,
      guardianPower: status.guardianPower,
      reqPower: status.reqPower,
      lostGold,
      lostGems,
      at: now,
      seen: false,
    };
  }

  saveState(state);
  return state.lastRaidReport;
}

export function dismissCitadelRaidReport(state) {
  if (state?.lastRaidReport) {
    state.lastRaidReport.seen = true;
    saveState(state);
  }
}

export function getCitadelBonuses(state) {
  const bMap = state?.buildings || {};
  const gmLv = Math.max(0, Number(bMap.gold_mine) || 0);
  const tvLv = Math.max(0, Number(bMap.tavern) || 0);
  const csLv = Math.max(0, Number(bMap.crystal_shrine) || 0);
  const lfLv = Math.max(0, Number(bMap.legend_forge) || 0);
  const aaLv = Math.max(0, Number(bMap.arcane_academy) || 0);

  const gmEff = 1 + getBuildingGuardianBonus(state, 'gold_mine').effectBonus;
  const tvEff = 1 + getBuildingGuardianBonus(state, 'tavern').effectBonus;
  const csEff = 1 + getBuildingGuardianBonus(state, 'crystal_shrine').effectBonus;
  const lfEff = 1 + getBuildingGuardianBonus(state, 'legend_forge').effectBonus;
  const aaEff = 1 + getBuildingGuardianBonus(state, 'arcane_academy').effectBonus;

  const levelCostDiscountPct = Math.min(25, Math.round(gmLv * 0.5 * gmEff * 10) / 10);
  const bonusMaxEnergy = Math.round(tvLv * 2 * tvEff);
  const energyRegenSeconds = Math.max(15, Math.round(ENERGY_REGEN_SECONDS - Math.min(10, tvLv * 0.3 * tvEff)));
  const battleGoldBonusPct = Math.round(csLv * 1.5 * csEff * 10) / 10;
  const battleXpBonusPct = Math.round(csLv * 1.0 * csEff * 10) / 10;
  const pveAtkBonusPct = Math.round(lfLv * 1.5 * lfEff * 10) / 10;
  const pveDefBonusPct = Math.round(lfLv * 1.5 * lfEff * 10) / 10;
  const pveHpBonusPct = Math.round(aaLv * 2.0 * aaEff * 10) / 10;
  const maxOfflineHours = Math.min(24, Math.round((BASE_OFFLINE_HOURS + aaLv * 0.4) * 10) / 10);

  return {
    levelCostDiscountPct,
    bonusMaxEnergy,
    energyRegenSeconds,
    battleGoldBonusPct,
    battleXpBonusPct,
    pveAtkBonusPct,
    pveDefBonusPct,
    pveHpBonusPct,
    maxOfflineHours,
  };
}

export function getBuildingUpgradeCost(building, currentLevel) {
  return Math.floor(building.baseCost * Math.pow(building.costScale, currentLevel));
}

export function getBuildingMultiUpgradeCost(building, currentLevel, count = 1) {
  const maxAdd = Math.max(0, building.maxLevel - currentLevel);
  const n = Math.min(maxAdd, Math.max(1, Math.floor(Number(count) || 1)));
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += getBuildingUpgradeCost(building, currentLevel + i);
  }
  return { count: n, cost: total };
}

export function getBuildingSingleRate(state, building) {
  const lv = state.buildings?.[building.id] || 0;
  if (lv <= 0) return { goldPerHour: 0, gemsPerHour: 0 };
  const gBonus = 1 + getBuildingGuardianBonus(state, building).prodBonus;
  // Gold scales quadratically-smooth so buildings stay meaningful at Lv.15-30
  const goldScale = lv * (1 + lv * 0.14);
  const gemScale = lv * (1 + lv * 0.03);
  return {
    goldPerHour: Math.round(building.goldPerHour * goldScale * gBonus),
    gemsPerHour: Math.round(building.gemsPerHour * gemScale * gBonus * 10) / 10,
  };
}

export function getBuildingRates(state) {
  let goldPerHour = 0;
  let gemsPerHour = 0;
  for (const b of BUILDINGS) {
    const r = getBuildingSingleRate(state, b);
    goldPerHour += r.goldPerHour;
    gemsPerHour += r.gemsPerHour;
  }
  return { goldPerHour: Math.round(goldPerHour), gemsPerHour: Math.round(gemsPerHour * 10) / 10 };
}

export function getPendingBuildingIncome(state) {
  const { goldPerHour, gemsPerHour } = getBuildingRates(state);
  const maxHours = getCitadelBonuses(state).maxOfflineHours || BASE_OFFLINE_HOURS;
  const elapsedHours = Math.min(
    maxHours,
    Math.max(0, (Date.now() - (state.lastBuildingCollect || Date.now())) / 3600000)
  );
  const maxGold = goldPerHour * maxHours;
  const maxGems = gemsPerHour * maxHours;
  const rawGold = (state.bankedBuildingGold || 0) + goldPerHour * elapsedHours;
  const rawGems = (state.bankedBuildingGems || 0) + gemsPerHour * elapsedHours;
  const gold = Math.floor(maxGold > 0 ? Math.min(rawGold, maxGold) : rawGold);
  const gems = Math.floor(maxGems > 0 ? Math.min(rawGems, maxGems) : rawGems);
  return { gold, gems, rawGold, rawGems, elapsedHours, goldPerHour, gemsPerHour, maxHours };
}

export function collectBuildingIncome(state) {
  const pending = getPendingBuildingIncome(state);
  if (pending.gold <= 0 && pending.gems <= 0) {
    return { ok: false, reason: 'Ainda não há recursos acumulados para coletar!' };
  }
  state.gold += pending.gold;
  state.gems += pending.gems;
  // Keep fractional remainder toward next unit so nothing is wasted
  state.bankedBuildingGold = Math.max(0, pending.rawGold - pending.gold);
  state.bankedBuildingGems = Math.max(0, pending.rawGems - pending.gems);
  state.lastBuildingCollect = Date.now();
  saveState(state);
  return { ok: true, gold: pending.gold, gems: pending.gems };
}

export function upgradeBuilding(state, buildingId, count = 1) {
  if ((state.level || 1) < BUILDINGS_UNLOCK_LEVEL && (state.prestigeResets || 0) === 0) {
    return { ok: false, reason: `Prédios desbloqueiam no Nível ${BUILDINGS_UNLOCK_LEVEL}!` };
  }
  const b = BUILDINGS.find(item => item.id === buildingId);
  if (!b) return { ok: false, reason: 'Prédio inválido.' };
  const lv = state.buildings?.[b.id] || 0;
  if (lv >= b.maxLevel) return { ok: false, reason: 'Prédio já está no nível máximo!' };
  const { count: actualCount, cost } = getBuildingMultiUpgradeCost(b, lv, count);
  if (actualCount <= 0) return { ok: false, reason: 'Prédio já está no nível máximo!' };
  if (state.gold < cost) {
    return { ok: false, reason: `Ouro insuficiente! Precisa de ${cost.toLocaleString('pt-BR')}G.` };
  }
  // Bank exact accumulated passive income BEFORE changing rates
  const pending = getPendingBuildingIncome(state);
  state.bankedBuildingGold = pending.rawGold;
  state.bankedBuildingGems = pending.rawGems;
  state.lastBuildingCollect = Date.now();
  state.gold -= cost;
  state.buildings[b.id] = lv + actualCount;
  // Refresh maxEnergy immediately if Tavern upgraded
  const bonusMaxEn = getCitadelBonuses(state).bonusMaxEnergy;
  state.maxEnergy = Math.min(MAX_ENERGY_CAP + bonusMaxEn, Math.max(30, 30 + ((state.level || 1) - 1) * 3) + bonusMaxEn);
  saveState(state);
  return { ok: true, newLevel: lv + actualCount, gained: actualCount, spent: cost };
}

export function assignBuildingGuardian(state, buildingId, charId) {
  const b = BUILDINGS.find(item => item.id === buildingId);
  if (!b) return { ok: false, reason: 'Prédio inválido.' };
  if (charId && !state.owned?.[charId]) return { ok: false, reason: 'Personagem não encontrado.' };

  let removedFromTeam = false;
  if (charId && (state.team || []).includes(charId)) {
    if (state.team.length <= 1) {
      return { ok: false, reason: 'Seu time precisa ter pelo menos 1 herói livre para batalhar!' };
    }
    state.team = state.team.filter(id => id !== charId);
    if (state.featuredId === charId && state.team[0]) {
      state.featuredId = state.team[0];
    }
    removedFromTeam = true;
  }

  // Bank passive income before changing guardian multiplier
  const pending = getPendingBuildingIncome(state);
  state.bankedBuildingGold = pending.rawGold;
  state.bankedBuildingGems = pending.rawGems;
  state.lastBuildingCollect = Date.now();

  if (!state.buildingHeroes) state.buildingHeroes = {};
  if (charId) {
    // Move hero if already guarding another building
    for (const key of Object.keys(state.buildingHeroes)) {
      if (state.buildingHeroes[key] === charId) state.buildingHeroes[key] = null;
    }
    state.buildingHeroes[buildingId] = charId;
  } else {
    state.buildingHeroes[buildingId] = null;
  }
  const bonusMaxEn = getCitadelBonuses(state).bonusMaxEnergy;
  state.maxEnergy = Math.min(MAX_ENERGY_CAP + bonusMaxEn, Math.max(30, 30 + ((state.level || 1) - 1) * 3) + bonusMaxEn);
  saveState(state);
  return { ok: true, buildingId, charId: charId || null, removedFromTeam };
}

// Guild Expeditions (1h, 4h, 8h timed missions with guaranteed card drops)
export function getActiveExpeditionStatus(state) {
  const active = state.expeditions?.active || null;
  if (!active) return null;
  const cfg = GUILD_EXPEDITIONS.find(e => e.id === active.expId);
  if (!cfg) return null;
  const now = Date.now();
  const totalMs = Math.max(1000, (active.endsAt || now) - (active.startedAt || now));
  const remainingMs = Math.max(0, (active.endsAt || now) - now);
  const progressPct = Math.min(100, Math.round(((totalMs - remainingMs) / totalMs) * 100));
  return {
    ...active,
    cfg,
    remainingMs,
    progressPct,
    done: remainingMs <= 0,
  };
}

export function startGuildExpedition(state, expId, heroIds) {
  if ((state.level || 1) < BUILDINGS_UNLOCK_LEVEL && (state.prestigeResets || 0) === 0) {
    return { ok: false, reason: `Expedições desbloqueiam no Nível ${BUILDINGS_UNLOCK_LEVEL}!` };
  }
  if (state.expeditions?.active) {
    return { ok: false, reason: 'Já existe uma expedição em andamento!' };
  }
  const cfg = GUILD_EXPEDITIONS.find(e => e.id === expId);
  if (!cfg) return { ok: false, reason: 'Expedição inválida.' };
  const uniqueIds = [...new Set((heroIds || []).filter(id => CHAR_MAP[id] && state.owned?.[id]))];
  if (uniqueIds.length < cfg.heroSlots) {
    return { ok: false, reason: `Selecione ${cfg.heroSlots} heróis para esta expedição.` };
  }
  const picked = uniqueIds.slice(0, cfg.heroSlots);
  const avgRarity = picked.reduce((s, id) => s + (CHAR_MAP[id]?.rarity || 1), 0) / picked.length;
  const totalPower = picked.reduce((s, id) => s + getCharStats(id, state.owned[id]).power, 0);
  // Up to +100% reward bonus based on sent heroes rarity & power
  const powerMult = Number(Math.min(2.0, 1 + (avgRarity - 1) * 0.12 + Math.min(0.40, Math.log10(Math.max(10, totalPower)) * 0.08)).toFixed(2));
  const now = Date.now();
  const endsAt = now + cfg.durationMinutes * 60 * 1000;

  if (!state.expeditions) state.expeditions = { active: null, completedCount: 0 };
  state.expeditions.active = {
    expId: cfg.id,
    heroIds: picked,
    startedAt: now,
    endsAt,
    powerMult,
  };
  saveState(state);
  return { ok: true, active: state.expeditions.active };
}

export function claimGuildExpedition(state) {
  const status = getActiveExpeditionStatus(state);
  if (!status) return { ok: false, reason: 'Nenhuma expedição ativa.' };
  if (!status.done) return { ok: false, reason: 'A expedição ainda não terminou!' };

  const cfg = status.cfg;
  const mult = status.powerMult || 1;
  const goldEarned = Math.round(cfg.baseGold * mult);
  const gemsEarned = Math.round(cfg.baseGems * mult);

  // Pick card rarity from weighted table
  const totalW = cfg.cardWeights.reduce((s, x) => s + x.w, 0);
  let roll = Math.random() * totalW;
  let pickedRarity = cfg.cardWeights[0].rarity;
  for (const item of cfg.cardWeights) {
    roll -= item.w;
    if (roll <= 0) { pickedRarity = item.rarity; break; }
  }
  const pool = CHARACTERS.filter(c => c.rarity === pickedRarity);
  const char = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : CHARACTERS[0];
  const isNew = !state.owned[char.id];
  if (isNew) {
    state.owned[char.id] = { count: 1, level: 1, awake: 0 };
    if (state.team.length < 4) state.team.push(char.id);
  } else {
    state.owned[char.id].count = (state.owned[char.id].count || 1) + 1;
  }

  state.gold += goldEarned;
  state.gems += gemsEarned;
  state.expeditions.active = null;
  state.expeditions.completedCount = (state.expeditions.completedCount || 0) + 1;
  saveState(state);
  return { ok: true, goldEarned, gemsEarned, char, isNew, expName: cfg.name };
}

// ==========================================
// DYNAMIC MILESTONE ACHIEVEMENTS (Escalating Tiers)
// ==========================================
function computeTargetForTier(ach, tier) {
  let target = ach.baseTarget;
  for (let i = 0; i < tier; i++) {
    const next = Math.round(target * (1 + ach.targetGrowth));
    target = Math.max(target + 1, next);
  }
  const hardCap = ach.type === 'owned' ? CHARACTERS.length : ach.maxTarget;
  if (hardCap && target > hardCap) return hardCap;
  return target;
}

export function getAchievementState(state, ach) {
  const tier = state.achievementTiers?.[ach.id] || 0;
  const hardCap = ach.type === 'owned' ? CHARACTERS.length : ach.maxTarget;
  const prevTarget = tier > 0 ? computeTargetForTier(ach, tier - 1) : 0;
  const maxed = Boolean(hardCap && tier > 0 && prevTarget >= hardCap);

  const target = computeTargetForTier(ach, tier);
  const gems = Math.round(ach.baseGems * Math.pow(1 + ach.rewardGrowth, tier));
  const gold = Math.round(ach.baseGold * Math.pow(1 + ach.rewardGrowth, tier));

  let raw = 0;
  if (ach.type === 'pulls') raw = state.totalPulls || 0;
  else if (ach.type === 'battles') raw = state.totalVictories || 0;
  else if (ach.type === 'level') raw = state.level || 1;
  else if (ach.type === 'awaken') raw = Object.values(state.owned || {}).reduce((s, e) => s + (e.awake || 0), 0);
  else if (ach.type === 'buildings') raw = Object.values(state.buildings || {}).reduce((s, lv) => s + lv, 0);
  else if (ach.type === 'owned') raw = Object.keys(state.owned || {}).length;

  return {
    tier: tier + 1,
    current: Math.min(raw, target),
    target,
    gems,
    gold,
    done: !maxed && raw >= target,
    maxed,
    growthPct: Math.round(ach.targetGrowth * 100),
    desc: ach.descFmt(target),
  };
}

export function countClaimableAchievements(state) {
  return ACHIEVEMENTS.filter(a => getAchievementState(state, a).done).length;
}

export function claimAchievement(state, achId) {
  const ach = ACHIEVEMENTS.find(a => a.id === achId);
  if (!ach) return { ok: false, reason: 'Meta inválida.' };
  const info = getAchievementState(state, ach);
  if (info.maxed) return { ok: false, reason: 'Meta já completada ao máximo!' };
  if (!info.done) return { ok: false, reason: 'Objetivo ainda não concluído!' };

  if (!state.achievementTiers) state.achievementTiers = {};
  state.achievementTiers[ach.id] = (state.achievementTiers[ach.id] || 0) + 1;
  state.gems += info.gems;
  state.gold += info.gold;
  saveState(state);
  return { ok: true, gems: info.gems, gold: info.gold, completedTier: info.tier };
}

// ==========================================
// PRESTIGE / RESET (Renascimento com Diamante)
// ==========================================
export function getPrestigeDamageMult(state) {
  return 1 + (state.prestigeResets || 0) * 0.25;
}

export function getPrestigeResetCost(state) {
  return 500 + (state.prestigeResets || 0) * 300;
}

export function getCharCooldown(charOrId) {
  const c = typeof charOrId === 'string' ? CHAR_MAP[charOrId] : charOrId;
  return c?.skillCooldown || 2;
}

export function getScaledStage(stage, state, diffId = 'normal') {
  const resets = state.prestigeResets || 0;
  const diff = DIFFICULTY_MAP[diffId] || DIFFICULTY_MAP.normal;
  const chap = stage.chapter || 1;
  const hpRate = chap >= 3 ? 0.22 : chap === 2 ? 0.20 : 0.18;
  const atkRate = chap >= 3 ? 0.28 : chap === 2 ? 0.24 : 0.14;
  const powerRate = chap >= 3 ? 0.30 : chap === 2 ? 0.26 : 0.16;
  const goldRate = chap >= 3 ? 0.34 : chap === 2 ? 0.28 : 0.20;
  const xpRate = chap >= 3 ? 0.26 : chap === 2 ? 0.22 : 0.15;
  return {
    ...stage,
    difficultyId: diff.id,
    difficultyLabel: diff.label,
    hasEnrage: Boolean(diff.hasEnrage && stage.isBoss),
    power: Math.round(stage.power * diff.multPower * (1 + resets * powerRate)),
    hp: Math.round(stage.hp * diff.multHp * (1 + resets * hpRate)),
    atk: Math.round(stage.atk * diff.multAtk * (1 + resets * atkRate)),
    rewardGold: Math.round(stage.rewardGold * diff.multGold * (1 + resets * goldRate)),
    rewardGems: Math.round(stage.rewardGems * diff.multGems),
    firstClearGems: Math.round(stage.firstClearGems * diff.multFirstGems),
    rewardXp: Math.round(stage.rewardXp * diff.multXp * (1 + resets * xpRate)),
  };
}

export function performPrestigeReset(state) {
  const cost = getPrestigeResetCost(state);
  if ((state.gems || 0) < cost) {
    return { ok: false, reason: `Diamantes insuficientes! Precisa de ${cost.toLocaleString('pt-BR')} 💎.` };
  }
  // Bank any pending passive building income first so nothing is lost on reset
  const pending = getPendingBuildingIncome(state);
  state.bankedBuildingGold = pending.rawGold;
  state.bankedBuildingGems = pending.rawGems;
  state.lastBuildingCollect = Date.now();

  state.gems -= cost;
  state.prestigeResets = (state.prestigeResets || 0) + 1;

  // Reset campaign, account level & character levels (keeps buildings, Underworld Boss, collection & awakenings!)
  const bonusMaxEn = getCitadelBonuses(state).bonusMaxEnergy;
  state.level = 1;
  state.xp = 0;
  state.maxEnergy = 30 + bonusMaxEn;
  state.energy = state.maxEnergy;
  state.lastEnergyTick = Date.now();
  state.gold = 1500;
  state.clearedStages = [];
  state.maxUnlockedStage = 1;
  state.difficultyCleared = { hard: [], nightmare: [], abyssal: [] };
  state.difficultyMaxUnlocked = { hard: 1, nightmare: 1, abyssal: 1 };
  for (const entry of Object.values(state.owned || {})) {
    entry.level = 1;
  }

  saveState(state);
  return {
    ok: true,
    cost,
    resets: state.prestigeResets,
    dmgBonusPct: state.prestigeResets * 25,
  };
}

// ==========================================
// UNDERWORLD BOSS (Adaptive Infinite Boss)
// ==========================================
const UNDERWORLD_ELEMENTS = ['dark', 'fire', 'water', 'nature', 'light'];
const UNDERWORLD_ADAPTATIONS = [
  'Despertar do Abismo — observando seu estilo de luta.',
  'Aprendeu sua abertura — pele endurecida e golpes mais firmes.',
  'Memorizou suas skills — aura elemental adaptada!',
  'Renasceu das cinzas com fúria ampliada.',
  'Estudou suas curas e escudos — pressão constante no combate.',
];

export function getUnderworldBossState(state) {
  const level = Math.max(1, state.underworldBoss?.level || 1);
  const kills = Math.max(0, state.underworldBoss?.kills || 0);
  const element = UNDERWORLD_ELEMENTS[(level - 1) % UNDERWORLD_ELEMENTS.length];
  const isMilestone = (level % 5 === 0);
  const hasAbyssDrain = level >= 10;
  // Controlled polynomial scaling (avoids exponential HP sponge at Lv.35+ while keeping ATK & mechanics challenging)
  const lv = level - 1;
  const baseHp = Math.round(900 + 260 * lv + 46 * lv * lv);
  const baseAtk = Math.round(38 + 26 * lv + 1.65 * lv * lv);
  const hp = isMilestone ? Math.round(baseHp * 1.15) : baseHp;
  const atk = isMilestone ? Math.round(baseAtk * 1.10) : baseAtk;
  const energyCost = 10;
  const rewardEnergy = 4;
  const baseGold = 450 + (level - 1) * 210;
  const baseGems = 50 + (level - 1) * 18;
  const rewardGold = isMilestone ? Math.round(baseGold * 1.5) : baseGold;
  const rewardGems = isMilestone ? Math.round(baseGems * 2.5) : baseGems;
  const rewardXp = Math.round((65 + (level - 1) * 24) * (isMilestone ? 1.5 : 1));
  const adaptation = UNDERWORLD_ADAPTATIONS[(level - 1) % UNDERWORLD_ADAPTATIONS.length];
  const weakTo = Object.values(ELEMENTS).find(e => e.strongAgainst === element)?.id || 'light';

  return {
    name: isMilestone ? `Vaelor, Soberano do Vazio` : `Vaelor, Monarca do Abismo`,
    level,
    kills,
    element,
    weakTo,
    isMilestone,
    hasAbyssDrain,
    elementRiftBonus: 0.25,
    hp,
    atk,
    energyCost,
    rewardEnergy,
    rewardGold,
    rewardGems,
    rewardXp,
    adaptation,
    img: 'assets/images/boss_underworld.jpg',
  };
}

export function completeUnderworldVictory(state) {
  const boss = getUnderworldBossState(state);
  state.energy = (state.energy || 0) + boss.rewardEnergy;
  state.gold = (state.gold || 0) + boss.rewardGold;
  state.gems = (state.gems || 0) + boss.rewardGems;
  state.totalVictories = (state.totalVictories || 0) + 1;
  if (!state.underworldBoss) state.underworldBoss = { level: 1, kills: 0 };
  state.underworldBoss.kills += 1;
  state.underworldBoss.level += 1;
  const leveledUp = grantXp(state, boss.rewardXp);
  saveState(state);
  return {
    defeatedLevel: boss.level,
    nextLevel: state.underworldBoss.level,
    energyEarned: boss.rewardEnergy,
    goldEarned: boss.rewardGold,
    gemsEarned: boss.rewardGems,
    xpEarned: boss.rewardXp,
    leveledUp,
  };
}


// ==========================================
// CONTRATO DE APOSTA COM O BOSS (ALTO RISCO)
// ==========================================
export function getBossWagerConfig(state, currency = 'gold', rawAmount = 5000000) {
  const isGems = currency === 'gems';
  const minBet = isGems ? 1000 : 500000;
  const amount = Math.max(minBet, Math.floor(Number(rawAmount) || minBet));
  const balance = isGems ? (state.gems || 0) : (state.gold || 0);

  let tier = 'starter';
  let tierLabel = 'Lance de Fusão';
  let rewardLabel = '2x Cópias de Fusão (heróis que você já possui)';
  let tierScale = 1.0;
  let modifiers = ['Escudo 12% (3t)'];

  if ((isGems && amount >= 250000) || (!isGems && amount >= 250000000)) {
    tier = 'extreme';
    tierLabel = 'Lance Extremo';
    rewardLabel = '1x Carta 6★ Mítica À ESCOLHA';
    tierScale = 1.85;
    modifiers = ['Fúria +20% ATK (<50% HP)', 'Onda em Área (3t)', 'Dreno 10%', 'Silêncio (4t)'];
  } else if ((isGems && amount >= 50000) || (!isGems && amount >= 50000000)) {
    tier = 'high';
    tierLabel = 'Lance Alto';
    rewardLabel = '1x Carta 6★ Mítica Aleatória Garantida';
    tierScale = 1.48;
    modifiers = ['Fúria +20% ATK (<50% HP)', 'Onda em Área (3t)'];
  } else if ((isGems && amount >= 5000) || (!isGems && amount >= 5000000)) {
    tier = 'medium';
    tierLabel = 'Lance Médio';
    rewardLabel = '1x Carta 5★ Lendária Garantida (para fundir/colecionar)';
    tierScale = 1.22;
    modifiers = ['Escudo 18% (3t)'];
  }

  // Smooth extra intensity boost inside the tier based on exact bet amount
  const unit = isGems ? 1000 : 1000000;
  const logBoost = 1 + Math.min(0.45, Math.log10(Math.max(1, amount / unit)) * 0.14);

  // Boss stats scale dynamically with BOTH the player's real team stats AND the wager!
  const teamStats = (state.team || []).map(id => {
    const e = state.owned?.[id];
    return e ? getCharStats(id, e) : null;
  }).filter(Boolean);
  const totalAtk = teamStats.reduce((s, x) => s + x.atk, 0) || 120;
  const totalHp = teamStats.reduce((s, x) => s + x.hp, 0) || 600;
  const avgDef = (teamStats.reduce((s, x) => s + x.def, 0) / Math.max(1, teamStats.length)) || 40;
  const pMult = getPrestigeDamageMult(state);

  const bossHp = Math.max(2500, Math.round(totalAtk * pMult * 5.8 * tierScale * logBoost));
  const bossAtk = Math.max(85, Math.round((totalHp * 0.115 + avgDef * 0.35) * (0.82 + (tierScale - 1) * 0.65) * Math.min(1.25, logBoost)));
  const elements = ['dark', 'fire', 'water', 'nature', 'light'];
  const element = elements[(Math.floor(amount / unit) + (state.totalVictories || 0)) % elements.length];

  return {
    currency: isGems ? 'gems' : 'gold',
    amount,
    minBet,
    balance,
    canAfford: balance >= amount,
    tier,
    tierLabel,
    rewardLabel,
    modifiers,
    bossName: tier === 'extreme' ? 'Vaelor, Juiz do Abismo' : tier === 'high' ? 'Vaelor, Senhor do Contrato' : 'Vaelor, Guardião da Aposta',
    bossHp,
    bossAtk,
    element,
    img: 'assets/images/boss_underworld.jpg',
  };
}

export function chargeBossWager(state, currency, amount) {
  const cfg = getBossWagerConfig(state, currency, amount);
  if (!cfg.canAfford) {
    return {
      ok: false,
      reason: cfg.currency === 'gems'
        ? `Diamantes insuficientes! Precisa de ${cfg.amount.toLocaleString('pt-BR')} Diamantes.`
        : `Ouro insuficiente! Precisa de ${cfg.amount.toLocaleString('pt-BR')}G.`,
    };
  }
  if (cfg.currency === 'gems') state.gems -= cfg.amount;
  else state.gold -= cfg.amount;
  saveState(state);
  return { ok: true, contract: cfg };
}

export function grantBossWagerReward(state, tier, chosenCharId = null) {
  const results = [];
  const addCard = char => {
    if (!char) return;
    const isNew = !state.owned[char.id];
    if (isNew) {
      state.owned[char.id] = { count: 1, level: 1, awake: 0 };
      if (state.team.length < 4) state.team.push(char.id);
    } else {
      state.owned[char.id].count += 1;
    }
    results.push({ char, isNew });
  };

  if (tier === 'extreme') {
    const picked = CHAR_MAP[chosenCharId];
    const pool6 = CHARACTERS.filter(c => c.rarity === 6);
    addCard(picked && picked.rarity === 6 ? picked : pool6[Math.floor(Math.random() * pool6.length)]);
  } else if (tier === 'high') {
    const pool6 = CHARACTERS.filter(c => c.rarity === 6);
    addCard(pool6[Math.floor(Math.random() * pool6.length)]);
  } else if (tier === 'medium') {
    const owned5 = CHARACTERS.filter(c => c.rarity === 5 && state.owned[c.id]);
    const all5 = CHARACTERS.filter(c => c.rarity === 5);
    const pool = (owned5.length > 0 && Math.random() < 0.7) ? owned5 : all5;
    addCard(pool[Math.floor(Math.random() * pool.length)]);
  } else {
    // Starter fusion bet: 2 extra copies of characters (1★-4★) the player currently owns!
    const ownedLow = CHARACTERS.filter(c => c.rarity <= 4 && state.owned[c.id]);
    const pool = ownedLow.length > 0 ? ownedLow : CHARACTERS.filter(c => c.rarity <= 4);
    for (let i = 0; i < 2; i++) {
      addCard(pool[Math.floor(Math.random() * pool.length)]);
    }
  }

  state.totalVictories = (state.totalVictories || 0) + 1;
  saveState(state);
  return { ok: true, results };
}

// ==========================================
// PRESENTE DO PIONEIRO DA ERA 2 (SEM RESETAR A CONTA!)
// ==========================================
export function applyEra2PioneerReset(state, isPioneer = true) {
  state.accountEra = 2;

  let pioneerChar = null;
  let bonusGems = 0;
  let bonusGold = 0;

  if (isPioneer) {
    state.era1Pioneer = true;
    state.pioneerBadge = 'Jogador da Era 1';
    // Fair random 6★ Mythic (exact equal probability across all 6★ heroes) - KEEPS ALL EXISTING PROGRESS!
    const mythics = CHARACTERS.filter(c => c.rarity === 6);
    pioneerChar = mythics[Math.floor(Math.random() * mythics.length)];
    if (pioneerChar) {
      if (state.owned[pioneerChar.id]) {
        state.owned[pioneerChar.id].count = (state.owned[pioneerChar.id].count || 1) + 1;
      } else {
        state.owned[pioneerChar.id] = { count: 1, level: 1, awake: 0 };
        if (state.team.length < 4) state.team.push(pioneerChar.id);
      }
    }
    bonusGems = 1500;
    bonusGold = 5000;
    state.gems = (state.gems || 0) + bonusGems;
    state.gold = (state.gold || 0) + bonusGold;
  }

  saveState(state);
  return { state, pioneerChar, bonusGems, bonusGold };
}


// ==========================================
// LYRA 6★ D&D D20 ROLLER (VANTAGEM ARCANA: 2d20 -> MAIOR)
// ==========================================
export function rollLyraD20(hasAdvantage = true) {
  const r1 = 1 + Math.floor(Math.random() * 20);
  const r2 = hasAdvantage ? (1 + Math.floor(Math.random() * 20)) : null;
  const roll = r2 !== null ? Math.max(r1, r2) : r1;

  if (roll === 1) {
    return { r1, r2, roll, mult: 0.40, guaranteedCrit: false, defBreak: 0, defBreakTurns: 0, selfShield: 0, teamAtkBuff: 0, tierName: 'FALHA CRÍTICA!', color: '#fb7185' };
  }
  if (roll <= 9) {
    return { r1, r2, roll, mult: 1.45, guaranteedCrit: false, defBreak: 0, defBreakTurns: 0, selfShield: 0, teamAtkBuff: 0, tierName: 'Rolagem Comum', color: '#e2e8f0' };
  }
  if (roll <= 16) {
    return { r1, r2, roll, mult: 1.90, guaranteedCrit: false, defBreak: 0.20, defBreakTurns: 2, selfShield: 0, teamAtkBuff: 0, tierName: 'Rolagem Forte', color: '#38bdf8' };
  }
  if (roll <= 19) {
    return { r1, r2, roll, mult: 2.40, guaranteedCrit: false, defBreak: 0.28, defBreakTurns: 2, selfShield: 0.20, teamAtkBuff: 0, tierName: 'Sucesso Heroico!', color: '#c084fc' };
  }
  return { r1, r2, roll, mult: 3.20, guaranteedCrit: true, defBreak: 0, defBreakTurns: 0, selfShield: 0, teamAtkBuff: 0.25, tierName: 'CRÍTICO NATURAL 20!', color: '#fde047' };
}
