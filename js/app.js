// ==========================================
// ANIME WARLORDS — UI & Screen Controller
// ==========================================

import { CHARACTERS, CHAR_MAP, ELEMENTS, RARITIES, CHAPTERS, STAGES, QUICK_QUESTS, BUILDINGS, BUILDINGS_UNLOCK_LEVEL, GUILD_EXPEDITIONS, ACHIEVEMENTS, GACHA_COSTS, STELLAR_BANNER_6STAR_IDS, getStellarBannerByIndex, CAMPAIGN_DIFFICULTIES, DIFFICULTY_MAP, WORLD_BOSS_META } from './data.js?v=103';
import {
  loadState, saveState, resetSave, sanitizeLoadedState, sanitizePlayerName, buildTeamSnapshot, xpForNextLevel, tickEnergy,
  getCharStats, getPvpCharStats, getPvpPrestigeMult, getPvpTeamPower, getLevelUpCost, getMultiLevelUpCost, getMaxAffordableLevels, getTeamPower, getElementMultiplier,
  getGachaCost, performGacha, levelUpChar, LEVEL_TRANSFER_RATIO, getLevelTransferPreview, transferCharLevel, awakenChar, awakenAllChars, toggleTeamMember,
  COMBINE_REQUIRED, getCombinableAvailForChar, getCombinableCountByRarity, combineSelectedCards, combineAllByRarity, combineAllCascade,
  autoOptimizeTeam, runQuickQuest, claimDailyGift, getDiffClearedStages, getDiffMaxUnlockedStage, isDifficultyUnlocked, completeStageVictory, quickFarmStage,
  ENERGY_REFILL_COSTS, getEnergyRefillInfo, refillEnergyWithGold,
  getGuardianBuildingForChar, getBuildingDefenseReq, getBuildingDefenseStatus, getNextRaidCountdownMs, checkCitadelRaid, dismissCitadelRaidReport,
  getBuildingUpgradeCost, getBuildingMultiUpgradeCost, getBuildingSingleRate, getBuildingGuardianBonus, getHeroGuardianPowerForBuilding, getCitadelBonuses,
  getPendingBuildingIncome, collectBuildingIncome, upgradeBuilding, assignBuildingGuardian,
  getActiveExpeditionStatus, startGuildExpedition, claimGuildExpedition,
  getAchievementState, countClaimableAchievements, claimAchievement,
  getPrestigeDamageMult, getPrestigeResetCost, getScaledStage, performPrestigeReset, getCharCooldown,
  getUnderworldBossState, completeUnderworldVictory,
  getBossWagerConfig, chargeBossWager, grantBossWagerReward, applyEra2PioneerReset, rollLyraD20
} from './game.js?v=103';
import { sfx } from './sfx.js?v=33';
import { ICONS, elIcon } from './icons.js?v=71';
import { loadAssetBundle, hydrateGameAssets, resolveAsset } from './assets.js?v=33';
import {
  isCloudConfigured, cloudStatus, pushCloudSave, flushCloudSave, loadCloudByCode,
  syncCloudByToken, rotateCloudCode, generateTransferCode, setCloudEventHandlers,
  updateCloudTeamMeta, setCloudPlayerName, fetchArenaHub,
  arenaTicketAction, reportPvpResult, claimSeasonReward, setPvpOptOut,
  fetchActiveSeason, fetchHallOfFame, claimEra2PioneerKit,
  fetchWorldBossHub, reportWorldBossAttack, claimWorldBossMilestone
} from './cloud.js?v=103';
import { initAmbientVfx, setVfxTheme } from './vfx.js?v=96';

let state = loadState();
let currentTab = 'home';
let activeChapter = 1;
let activeDifficulty = 'normal'; // 'normal' | 'hard' | 'nightmare' | 'abyssal'
let underworldSubTab = 'vaelor'; // 'vaelor' | 'world'
let worldBossCache = null;

const SEASON_CACHE_KEY = 'aw_active_season_v1';
let activeSeasonBanner = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem(SEASON_CACHE_KEY) || 'null');
    if (raw && typeof raw.bannerIndex === 'number') {
      return {
        seasonNumber: raw.seasonNumber || 1,
        bannerIndex: raw.bannerIndex || 0,
        endsAt: raw.endsAt || null,
        serverOffsetMs: raw.serverOffsetMs || 0,
        synced: false,
        fetchedAt: 0,
      };
    }
  } catch {}
  return { seasonNumber: 1, bannerIndex: 0, endsAt: null, serverOffsetMs: 0, synced: false, fetchedAt: 0 };
})();

function getActiveStellarBanner() {
  return getStellarBannerByIndex(activeSeasonBanner.bannerIndex);
}

function applySeasonBannerFromServer(seasonObj) {
  if (!seasonObj) return false;
  const nextNum = Number(seasonObj.season_number ?? seasonObj.number ?? activeSeasonBanner.seasonNumber) || 1;
  const nextIdx = Number(seasonObj.banner_index ?? 0) || 0;
  const nextEnds = seasonObj.ends_at || activeSeasonBanner.endsAt;
  const srvNow = seasonObj.server_now ? Date.parse(seasonObj.server_now) : Date.now();
  const offset = Number.isFinite(srvNow) ? (srvNow - Date.now()) : 0;
  const changed = activeSeasonBanner.bannerIndex !== nextIdx
    || activeSeasonBanner.seasonNumber !== nextNum
    || activeSeasonBanner.endsAt !== nextEnds;
  activeSeasonBanner = {
    seasonNumber: nextNum,
    bannerIndex: nextIdx,
    endsAt: nextEnds,
    serverOffsetMs: offset,
    synced: true,
    fetchedAt: Date.now(),
  };
  try {
    localStorage.setItem(SEASON_CACHE_KEY, JSON.stringify({
      seasonNumber: nextNum,
      bannerIndex: nextIdx,
      endsAt: nextEnds,
      serverOffsetMs: offset,
    }));
  } catch {}
  return changed;
}

let seasonSyncPromise = null;
async function syncActiveSeasonBanner(force = false) {
  if (!isCloudConfigured()) return false;
  const nowServer = Date.now() + (activeSeasonBanner.serverOffsetMs || 0);
  const expired = Boolean(activeSeasonBanner.endsAt && nowServer >= Date.parse(activeSeasonBanner.endsAt));
  if (!force && !expired && activeSeasonBanner.synced && (Date.now() - activeSeasonBanner.fetchedAt) < 45000) {
    return false;
  }
  if (seasonSyncPromise) return seasonSyncPromise;
  seasonSyncPromise = (async () => {
    const res = await fetchActiveSeason();
    seasonSyncPromise = null;
    if (res && res.ok) {
      return applySeasonBannerFromServer(res);
    }
    return false;
  })();
  return seasonSyncPromise;
}
let questsSubTab = 'quests'; // 'quests' | 'buildings' | 'achievements'
let filterElement = 'all';
let filterRarity = 0; // 0 = all, 1..6
let battleSpeed = 1;   // 1, 2, 3 or 4
const BATTLE_SPEEDS = [1, 2, 3, 4];
const cycleBattleSpeed = () => {
  const idx = BATTLE_SPEEDS.indexOf(battleSpeed);
  battleSpeed = BATTLE_SPEEDS[(idx + 1) % BATTLE_SPEEDS.length];
  return battleSpeed;
};
const getBattleDelay = (baseMs = 620) => {
  const mult = battleSpeed === 4 ? 0.21 : battleSpeed === 3 ? 0.32 : battleSpeed === 2 ? 0.52 : 1;
  return Math.max(95, Math.round(baseMs * mult));
};

function spawnD20Popup(d20) {
  const box = document.getElementById('arena-box');
  if (!box || !d20) return;
  const el = document.createElement('div');
  el.className = 'd20-popup';
  el.style.setProperty('--d20-color', d20.color || '#fde047');
  const advTxt = d20.r2 !== null ? `[${d20.r1}, ${d20.r2}] → ` : '';
  el.innerHTML = `
    <div class="d20-die-wrap">
      <svg viewBox="0 0 64 64" width="64" height="64" fill="none">
        <polygon points="32,3 58,18 58,46 32,61 6,46 6,18" fill="#0f172a" stroke="${d20.color}" stroke-width="3" stroke-linejoin="round"/>
        <polygon points="32,12 50,44 14,44" fill="${d20.color}" fill-opacity="0.24" stroke="${d20.color}" stroke-width="1.8" stroke-linejoin="round"/>
        <line x1="32" y1="3" x2="32" y2="12" stroke="${d20.color}" stroke-width="1.6"/>
        <line x1="58" y1="18" x2="50" y2="44" stroke="${d20.color}" stroke-width="1.4" opacity="0.7"/>
        <line x1="6" y1="18" x2="14" y2="44" stroke="${d20.color}" stroke-width="1.4" opacity="0.7"/>
        <line x1="32" y1="61" x2="50" y2="44" stroke="${d20.color}" stroke-width="1.4" opacity="0.7"/>
        <line x1="32" y1="61" x2="14" y2="44" stroke="${d20.color}" stroke-width="1.4" opacity="0.7"/>
      </svg>
      <span class="d20-num">${d20.roll}</span>
    </div>
    <div class="d20-label">d20 ${advTxt}${d20.roll} • ${d20.tierName}</div>
  `;
  box.appendChild(el);
  setTimeout(() => el.remove(), 960);
}
let battleActive = false;
let slideshowTimer = null;
let slideshowFrontLayer = 'a';

const screenEl = document.getElementById('screen-container');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');

const fmt = n => Math.floor(n).toLocaleString('pt-BR');
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const starsStr = n => '★'.repeat(n);
const faceStyle = (c, zoom = 1.38) => `--face-pos:${c.facePos || '50% 20%'};--face-zoom:${zoom};`;
const titleWithArticle = c => `, ${c.article || 'a'} ${c.title}`;

let toastTimer = null;

function showToast(msg) {
  if (toastTimer) clearTimeout(toastTimer);
  toastRoot.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  toastRoot.appendChild(el);
  toastTimer = setTimeout(() => {
    el.remove();
    toastTimer = null;
  }, 2400);
}

const hudAnimVals = {};
function animateHudNum(elId, targetVal) {
  const el = document.getElementById(elId);
  if (!el) return;
  const target = Math.floor(targetVal);
  const start = hudAnimVals[elId];
  if (start === undefined || start === target) {
    hudAnimVals[elId] = target;
    el.textContent = fmt(target);
    return;
  }
  hudAnimVals[elId] = target;
  const t0 = performance.now();
  const dur = 340;
  const step = now => {
    const p = Math.min(1, (now - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(Math.round(start + (target - start) * eased));
    if (p < 1 && hudAnimVals[elId] === target) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function updateHUD() {
  const { secondsToNext } = tickEnergy(state);
  const nextXp = xpForNextLevel(state.level);
  const pct = Math.min(100, Math.round((state.xp / nextXp) * 100));

  document.getElementById('hud-level').textContent = state.level;
  document.getElementById('hud-xp-fill').style.width = `${pct}%`;
  document.getElementById('hud-xp-text').textContent = `XP: ${fmt(state.xp)}/${fmt(nextXp)}`;
  animateHudNum('hud-gold', state.gold);
  animateHudNum('hud-gems', state.gems);
  document.getElementById('hud-energy').textContent = `${state.energy}/${state.maxEnergy}`;
  document.getElementById('hud-energy-timer').textContent =
    state.energy < state.maxEnergy ? `(+1 em ${secondsToNext}s)` : 'CHEIA';
  animateHudNum('hud-power', getTeamPower(state));

  // Notification dot on Missões nav tab if any achievement is claimable, expedition done, or buildings have loot
  const questsNavBtn = document.querySelector('.nav-btn[data-tab="quests"]');
  if (questsNavBtn) {
    const claimableCount = countClaimableAchievements(state);
    const pending = getPendingBuildingIncome(state);
    const expStatus = getActiveExpeditionStatus(state);
    const buildingsUnlocked = (state.level || 1) >= BUILDINGS_UNLOCK_LEVEL || (state.prestigeResets || 0) > 0;
    const hasAlert = claimableCount > 0 || Boolean(expStatus?.done) || (buildingsUnlocked && (pending.gold >= 50 || pending.gems >= 1));
    let dot = questsNavBtn.querySelector('.nav-dot');
    if (hasAlert && !dot) {
      dot = document.createElement('span');
      dot.className = 'nav-dot';
      questsNavBtn.appendChild(dot);
    } else if (!hasAlert && dot) {
      dot.remove();
    }
  }
}

function stopHomeSlideshow() {
  if (slideshowTimer) {
    clearInterval(slideshowTimer);
    slideshowTimer = null;
  }
}

function setTab(tab) {
  stopHomeSlideshow();
  currentTab = tab;
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  sfx.click();
  renderScreen();
}

function closeModal() {
  if (battleActive) sfx.setBgmMode('lobby');
  battleActive = false;
  modalRoot.classList.add('hidden');
  modalRoot.innerHTML = '';
}

function openFullArtLightbox(charId) {
  const c = CHAR_MAP[charId];
  if (!c) return;
  const rar = RARITIES[c.rarity];
  const el = ELEMENTS[c.element];
  sfx.click();

  const existing = document.getElementById('art-lightbox');
  if (existing) existing.remove();

  const lb = document.createElement('div');
  lb.id = 'art-lightbox';
  lb.className = 'art-lightbox';
  lb.innerHTML = `
    <button class="art-lightbox-close" id="close-art-lb" title="Fechar">✕</button>
    <div class="art-lightbox-frame rarity-${c.rarity}">
      <img src="${c.img}" alt="${c.name}" />
      ${c.rarity >= 6 && c.voice ? `
        <button class="voice-play-btn" id="btn-play-voice" style="--v-color:${el.color};" title="Ouvir voz">
          ${ICONS.soundOn}
        </button>
      ` : ''}
    </div>
    <div class="art-lightbox-caption">
      <div style="font-size:12px;font-weight:800;color:${rar.color};letter-spacing:0.5px;">
        ${rar.name.toUpperCase()} (${rar.short}) • ${elIcon(c.element)} ${el.name} • <span style="color:#fde047;">${starsStr(c.rarity)}</span>
      </div>
      <h3>${c.name}${titleWithArticle(c)}</h3>
      <p><em>"${c.quote}"</em></p>
      <p style="font-size:11px;color:#64748b;margin-top:8px;">Toque fora da imagem ou aperte ESC para voltar</p>
    </div>
  `;

  const closeLb = () => {
    sfx.stopVoice();
    lb.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = e => {
    if (e.key === 'Escape') closeLb();
  };

  lb.addEventListener('click', e => {
    if (e.target === lb) closeLb();
  });
  lb.querySelector('#close-art-lb').onclick = closeLb;
  const voiceBtn = lb.querySelector('#btn-play-voice');
  if (voiceBtn) {
    voiceBtn.onclick = e => {
      e.stopPropagation();
      voiceBtn.classList.add('playing');
      sfx.playVoice(c.voice, () => voiceBtn.classList.remove('playing'));
    };
  }
  document.addEventListener('keydown', onKey);
  document.body.appendChild(lb);
}

function openModal(html, allowBackdropClose = true) {
  modalRoot.innerHTML = html;
  modalRoot.classList.remove('hidden');
  modalRoot.onclick = e => {
    if (allowBackdropClose && e.target === modalRoot) closeModal();
  };
}

// ==========================================
// 1. HOME SCREEN (Monster Warlords Hub)
// ==========================================
function renderHome() {
  stopHomeSlideshow();
  slideshowFrontLayer = 'a';
  const featId = state.owned[state.featuredId] ? state.featuredId : state.team[0];
  let currentDisplayedId = featId;
  const feat = CHAR_MAP[featId];
  const el = ELEMENTS[feat.element];
  const today = new Date().toISOString().slice(0, 10);
  const hasDaily = state.dailyBonusClaimedDate !== today;
  const canPull10 = state.gems >= GACHA_COSTS.gem10;

  const squadSlotsHtml = [0, 1, 2, 3].map(idx => {
    const id = state.team[idx];
    if (!id || !state.owned[id]) {
      return `<div class="squad-slot" data-action="go-collection"><span style="color:#64748b;font-size:20px;">+</span></div>`;
    }
    const c = CHAR_MAP[id];
    const o = state.owned[id];
    return `
      <div class="squad-slot filled rarity-${c.rarity}" data-char-id="${id}">
        <img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.48)}" />
        <span class="mini-el">${elIcon(c.element)}</span>
        <span class="mini-lv">Lv.${o.level}${o.awake ? `+${o.awake}` : ''}</span>
      </div>
    `;
  }).join('');

  screenEl.innerHTML = `
    <div class="home-screen">
      <img class="home-hero-bg visible" id="home-bg-a" src="${feat.img}" alt="${feat.name}" />
      <img class="home-hero-bg" id="home-bg-b" src="${feat.img}" alt="" />
      <div class="home-hero-vignette"></div>

      <div class="home-header-bar">
        <div class="home-badge-card">
          <h2>Anime Warlords</h2>
          <p>Coleção: <strong>${Object.keys(state.owned).length}/${CHARACTERS.length}</strong> • Fase <strong>${state.maxUnlockedStage}</strong></p>
        </div>
        <div class="home-top-actions">
          <button class="home-glass-ico" data-action="daily-gift" title="Presente Diário">
            ${ICONS.gift}${hasDaily ? '<span class="ico-dot"></span>' : ''}
          </button>
          <button class="home-glass-ico ${state.homeSlideshow ? 'active' : ''}" id="btn-home-slideshow" title="${state.homeSlideshow ? 'Desligar troca automática (5s)' : 'Ligar troca automática do fundo (5s)'}">
            ${state.homeSlideshow ? ICONS.pause : ICONS.play}
          </button>
          <button class="home-glass-ico" id="btn-home-expand" title="Ver arte completa">${ICONS.expand}</button>
          <button class="home-glass-ico" data-action="options" title="Opções">${ICONS.gear}</button>
        </div>
      </div>

      <div class="home-stage-hitarea" id="home-stage-hit" title="Toque para ver detalhes de ${feat.name}"></div>

      <div class="home-bottom-dock">
        <div class="featured-caption" id="home-caption">
          <div class="featured-name-row">
            <div class="featured-name" id="home-feat-name">${elIcon(feat.element)} ${feat.name}<span style="font-family:Outfit,sans-serif;font-weight:600;font-size:12px;color:#cbd5e1;">${titleWithArticle(feat)}</span></div>
            <span id="home-feat-stars" style="color:#fde047;font-size:12px;white-space:nowrap;">${starsStr(feat.rarity)}</span>
          </div>
          <div class="featured-quote" id="home-feat-quote">"${feat.quote}"</div>
        </div>

        <div class="home-squad-bar">
          <div class="squad-header">
            <span>${ICONS.sword} TIME ATIVO (${state.team.length}/4)</span>
            <span style="color:#fde047;">Poder: ${fmt(getTeamPower(state))}</span>
          </div>
          <div class="squad-slots">${squadSlotsHtml}</div>
        </div>
      </div>
    </div>
  `;

  function crossfadeToChar(nextId) {
    const nextChar = CHAR_MAP[nextId];
    if (!nextChar) return;
    currentDisplayedId = nextId;
    const bgA = document.getElementById('home-bg-a');
    const bgB = document.getElementById('home-bg-b');
    if (!bgA || !bgB) return;

    const incoming = slideshowFrontLayer === 'a' ? bgB : bgA;
    const outgoing = slideshowFrontLayer === 'a' ? bgA : bgB;
    slideshowFrontLayer = slideshowFrontLayer === 'a' ? 'b' : 'a';

    incoming.src = nextChar.img;
    incoming.alt = nextChar.name;
    // Trigger smooth CSS crossfade once frame applies
    requestAnimationFrame(() => {
      incoming.classList.add('visible');
      outgoing.classList.remove('visible');
    });

    const nextEl = ELEMENTS[nextChar.element];
    const nameEl = document.getElementById('home-feat-name');
    const starsEl = document.getElementById('home-feat-stars');
    const quoteEl = document.getElementById('home-feat-quote');
    if (nameEl) nameEl.innerHTML = `${elIcon(nextChar.element)} ${nextChar.name}<span style="font-family:Outfit,sans-serif;font-weight:600;font-size:12px;color:#cbd5e1;">${titleWithArticle(nextChar)}</span>`;
    if (starsEl) starsEl.textContent = starsStr(nextChar.rarity);
    if (quoteEl) quoteEl.textContent = `"${nextChar.quote}"`;
  }

  function startHomeSlideshowIfEnabled() {
    stopHomeSlideshow();
    if (!state.homeSlideshow || state.team.length <= 1) return;
    slideshowTimer = setInterval(() => {
      if (currentTab !== 'home' || !state.homeSlideshow || state.team.length <= 1) return;
      const curIdx = state.team.indexOf(currentDisplayedId);
      const nextIdx = (curIdx + 1) % state.team.length;
      crossfadeToChar(state.team[nextIdx]);
    }, 5000);
  }

  startHomeSlideshowIfEnabled();

  document.getElementById('btn-home-slideshow')?.addEventListener('click', () => {
    state.homeSlideshow = !state.homeSlideshow;
    saveState(state);
    sfx.click();
    const btn = document.getElementById('btn-home-slideshow');
    if (btn) {
      btn.classList.toggle('active', state.homeSlideshow);
      btn.innerHTML = state.homeSlideshow ? ICONS.pause : ICONS.play;
      btn.title = state.homeSlideshow ? 'Desligar troca automática (5s)' : 'Ligar troca automática do fundo (5s)';
    }
    if (state.homeSlideshow) {
      if (state.team.length <= 1) {
        showToast('Adicione pelo menos 2 garotas no time para alternar o fundo!');
      } else {
        showToast('▶ Troca automática do fundo LIGADA (a cada 5s)!');
      }
      startHomeSlideshowIfEnabled();
    } else {
      stopHomeSlideshow();
      showToast('⏸ Troca automática do fundo DESLIGADA.');
    }
  });

  document.getElementById('btn-home-expand')?.addEventListener('click', () => openFullArtLightbox(currentDisplayedId));
  document.getElementById('home-stage-hit')?.addEventListener('click', () => openCharModal(currentDisplayedId));
  document.getElementById('home-caption')?.addEventListener('click', () => openCharModal(currentDisplayedId));

  screenEl.querySelectorAll('[data-char-id]').forEach(el => {
    el.addEventListener('click', () => openCharModal(el.dataset.charId));
  });
  screenEl.querySelector('[data-action="go-gacha"]')?.addEventListener('click', () => setTab('gacha'));
  screenEl.querySelectorAll('[data-action="go-collection"]').forEach(b => b.addEventListener('click', () => setTab('collection')));
  screenEl.querySelector('[data-action="go-battle"]')?.addEventListener('click', () => setTab('battle'));
  screenEl.querySelector('[data-action="go-boss"]')?.addEventListener('click', () => {
    setTab('battle');
    setTimeout(() => {
      const bossCard = screenEl.querySelector('.boss-stage');
      bossCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  });
  screenEl.querySelector('[data-action="go-quests"]')?.addEventListener('click', () => setTab('quests'));
  screenEl.querySelector('[data-action="daily-gift"]')?.addEventListener('click', handleDailyGift);
  screenEl.querySelector('[data-action="auto-team"]')?.addEventListener('click', () => {
    autoOptimizeTeam(state);
    sfx.upgrade();
    showToast('Time otimizado com suas garotas mais fortes!');
    updateHUD();
    renderScreen();
  });
  screenEl.querySelector('[data-action="options"]')?.addEventListener('click', openOptionsModal);
}

function handleDailyGift() {
  const res = claimDailyGift(state);
  if (!res.ok) {
    showToast(res.reason);
    return;
  }
  sfx.victory();
  showToast(`🎁 Presente recebido: +${res.gems} Gemas, +${fmt(res.gold)} Ouro e Energia cheia!`);
  updateHUD();
  renderScreen();
}

function openEnergyRefillModal(notice = '') {
  const info = getEnergyRefillInfo(state);
  const isFull = state.energy >= state.maxEnergy;
  const canAfford = info.cost !== null && state.gold >= info.cost;

  const tiersHtml = ENERGY_REFILL_COSTS.map((c, idx) => {
    const done = idx < info.used;
    const current = idx === info.used;
    return `
      <div style="padding:5px 4px;border-radius:8px;text-align:center;font-size:11px;font-weight:800;
        background:${current ? 'rgba(250,204,21,0.18)' : '#0f172a'};
        border:1px solid ${current ? '#facc15' : '#334155'};
        color:${done ? '#64748b' : current ? '#fde047' : '#cbd5e1'};
        text-decoration:${done ? 'line-through' : 'none'};">
        ${idx + 1}ª<br/>${fmt(c)}G
      </div>
    `;
  }).join('');

  openModal(`
    <div class="modal-box" style="text-align:center;">
      <button class="modal-close" id="close-refill">✕</button>
      <h3 style="color:#fde047;margin-bottom:6px;">${ICONS.energy} Recarregar Energia</h3>
      ${notice ? `<div style="font-size:12px;color:#fb7185;font-weight:700;margin-bottom:8px;">${notice}</div>` : ''}
      <div style="background:#0f172a;border-radius:12px;padding:10px;margin-bottom:10px;">
        <div style="font-size:13px;color:#e2e8f0;">
          Energia atual: <strong style="color:#fde047;">${state.energy}/${state.maxEnergy}</strong> → <strong style="color:#4ade80;">${state.maxEnergy}/${state.maxEnergy}</strong>
        </div>
        <div style="font-size:11px;color:#94a3b8;margin-top:4px;">
          Recargas hoje: <strong style="color:#fff;">${info.used} / ${info.max}</strong> (reseta todo dia)
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:12px;">
        ${tiersHtml}
      </div>

      <button class="btn btn-gold" id="btn-confirm-refill" style="width:100%;" ${isFull || !info.canRefillMore || !canAfford ? 'disabled' : ''}>
        ${isFull
          ? 'Energia já está cheia!'
          : !info.canRefillMore
            ? 'Limite diário atingido (4/4)'
            : `${ICONS.gold} Encher Energia (${fmt(info.cost)}G)`
        }
      </button>
    </div>
  `);

  document.getElementById('close-refill').onclick = closeModal;
  document.getElementById('btn-confirm-refill').onclick = () => {
    const res = refillEnergyWithGold(state);
    if (!res.ok) {
      showToast(res.reason);
      return;
    }
    sfx.upgrade();
    updateHUD();
    closeModal();
    renderScreen();
    showToast(`Energia recarregada (${state.energy}/${state.maxEnergy}) por ${fmt(res.cost)}G!`);
  };
}

function openOptionsModal() {
  openModal(`
    <div class="modal-box">
      <button class="modal-close" id="close-opt">✕</button>
      <h3 style="color:#fde047;margin-bottom:8px;">${ICONS.gear} Opções &amp; Vantagens Elementais</h3>
      <div style="background:#0f172a;border:1px solid #334155;border-radius:12px;padding:10px 8px;margin-bottom:12px;">
        <svg viewBox="0 0 340 165" style="width:100%;height:auto;display:block;" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <marker id="arrFire" markerWidth="7" markerHeight="7" refX="5.5" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="#ff5e4d"/>
            </marker>
            <marker id="arrNat" markerWidth="7" markerHeight="7" refX="5.5" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="#4ade80"/>
            </marker>
            <marker id="arrWat" markerWidth="7" markerHeight="7" refX="5.5" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="#38bdf8"/>
            </marker>
            <marker id="arrDual" markerWidth="7" markerHeight="7" refX="5.5" refY="3.5" orient="auto">
              <polygon points="0 0, 7 3.5, 0 7" fill="#e2e8f0"/>
            </marker>
          </defs>

          <!-- Triangle Arrows (+35%) -->
          <!-- Fire -> Nature -->
          <path d="M126,46 Q158,64 166,101" fill="none" stroke="#ff5e4d" stroke-width="2.5" marker-end="url(#arrFire)"/>
          <!-- Nature -> Water -->
          <path d="M142,132 Q105,144 68,132" fill="none" stroke="#4ade80" stroke-width="2.5" marker-end="url(#arrNat)"/>
          <!-- Water -> Fire -->
          <path d="M44,101 Q52,64 84,46" fill="none" stroke="#38bdf8" stroke-width="2.5" marker-end="url(#arrWat)"/>
          <text x="105" y="96" text-anchor="middle" fill="#fde047" font-size="11" font-weight="900">+35%</text>

          <!-- Fire Node -->
          <g transform="translate(105,34)">
            <circle r="24" fill="#3b1116" stroke="#ff5e4d" stroke-width="2.4"/>
            <path d="M.5-11c.6 2.8-2 4.2-2 6.4 0 1.1.8 2 1.8 2 1.4 0 2.1-1.3 2-2.7 2 1.3 3.3 3.3 3.3 5.5 0 2.7-2.3 4.5-5.5 4.5S-5.5 3-5.5.2c0-2.9 2.2-5 4.1-7 .7-.8 1.4-2 1.9-4.2z" fill="#fb7185" stroke="#fde047" stroke-width="1"/>
            <text y="18" text-anchor="middle" fill="#ff9d92" font-size="9.5" font-weight="800">FOGO</text>
          </g>

          <!-- Nature Node -->
          <g transform="translate(166,125)">
            <circle r="24" fill="#0b2e1d" stroke="#4ade80" stroke-width="2.4"/>
            <path d="M7-10C0-10-5-6.5-5 0c0 1 .2 1.8.6 2.4C2 2.4 7-1.8 7-10z" fill="#4ade80" stroke="#bbf7d0" stroke-width="1"/>
            <text y="18" text-anchor="middle" fill="#86efac" font-size="8.8" font-weight="800">NATUREZA</text>
          </g>

          <!-- Water Node -->
          <g transform="translate(44,125)">
            <circle r="24" fill="#0b253a" stroke="#38bdf8" stroke-width="2.4"/>
            <path d="M0-11C0-11-5.5-4.5-5.5-.5a5.5 5.5 0 0011 0C5.5-4.5 0-11 0-11z" fill="#38bdf8" stroke="#bae6fd" stroke-width="1"/>
            <text y="18" text-anchor="middle" fill="#7dd3fc" font-size="9.5" font-weight="800">ÁGUA</text>
          </g>

          <!-- Divider -->
          <line x1="218" y1="20" x2="218" y2="148" stroke="#334155" stroke-width="1.2" stroke-dasharray="4 4"/>

          <!-- Light <-> Dark Mutual -->
          <line x1="280" y1="62" x2="280" y2="96" stroke="#e2e8f0" stroke-width="2.2" marker-end="url(#arrDual)"/>
          <line x1="280" y1="98" x2="280" y2="64" stroke="#e2e8f0" stroke-width="2.2" marker-end="url(#arrDual)"/>
          <text x="311" y="84" text-anchor="middle" fill="#fde047" font-size="10.5" font-weight="900">+35%</text>

          <!-- Light Node -->
          <g transform="translate(280,36)">
            <circle r="24" fill="#332b09" stroke="#facc15" stroke-width="2.4"/>
            <path d="M0-11l2 6.2 6.2 2-6.2 2L0 5.4-2-.8l-6.2-2 6.2-2L0-11z" fill="#fde047" stroke="#fef9c3" stroke-width="0.9"/>
            <text y="18" text-anchor="middle" fill="#fef08a" font-size="9.5" font-weight="800">LUZ</text>
          </g>

          <!-- Dark Node -->
          <g transform="translate(280,125)">
            <circle r="24" fill="#25133a" stroke="#c084fc" stroke-width="2.4"/>
            <path d="M5.5 1.5A6.5 6.5 0 01-2.3-7.2a6.8 6.8 0 107.8 8.7z" fill="#c084fc" stroke="#f3e8ff" stroke-width="1"/>
            <text y="18" text-anchor="middle" fill="#e9d5ff" font-size="9.2" font-weight="800">TREVAS</text>
          </g>
        </svg>
      </div>
      <div style="font-size:12px;color:#cbd5e1;margin-bottom:10px;">
        Total de Invocações: <strong>${state.totalPulls}</strong><br/>
        Progresso salvo automaticamente no navegador.
      </div>
      <div style="background:#0f172a;border:1px solid #334155;border-radius:12px;padding:10px;font-size:11px;line-height:1.55;color:#94a3b8;margin-bottom:12px;">
        <div style="color:#fde047;font-weight:800;margin-bottom:4px;">Anime Warlords • v1.2.0</div>
        <div>• Projeto indie <strong>100% gratuito</strong> (sem compras com dinheiro real) • Indicação: <strong>14+</strong></div>
        <div>• Ilustrações das personagens geradas com IA (<em>Animagine XL 4.0</em> — <em>Fair AI Public License 1.0-SD</em>).</div>
        <div>• Ícones vetoriais e trilha sonora sintetizada (Web Audio API) criados para o projeto.</div>
      </div>
      <button class="btn btn-danger" id="btn-reset-save" style="width:100%;">🗑️ Resetar Progresso</button>
    </div>
  `);
  document.getElementById('close-opt').onclick = closeModal;
  document.getElementById('btn-reset-save').onclick = () => {
    if (confirm('Tem certeza que deseja apagar todo o seu progresso e recomeçar do zero?')) {
      state = resetSave();
      closeModal();
      updateHUD();
      setTab('home');
      showToast('Progresso reiniciado!');
    }
  };
}

// ==========================================
// 2. GACHA SCREEN
// ==========================================
let gachaPackMult = 1; // 1..20 packs (10 pulls per pack = up to 200 pulls)

function renderGacha() {
  const mult = Math.max(1, Math.min(20, Math.floor(gachaPackMult) || 1));
  gachaPackMult = mult;
  const singleCount = mult;
  const packCount = mult * 10;
  const cost1 = getGachaCost(singleCount);
  const cost10 = getGachaCost(packCount);
  const discount10 = Math.max(0, packCount * GACHA_COSTS.gem1 - cost10);
  const curIcon = ICONS.gem;
  const curBalance = state.gems;

  const banner = getActiveStellarBanner();
  const showcaseIds = banner.featuredIds || STELLAR_BANNER_6STAR_IDS;
  const featuredNames = showcaseIds.map(id => CHAR_MAP[id]?.name || id).join(' • ');
  const nowServerIso = new Date(Date.now() + (activeSeasonBanner.serverOffsetMs || 0)).toISOString();
  const countdownTxt = activeSeasonBanner.endsAt
    ? `Temporada #${activeSeasonBanner.seasonNumber} • Troca em ${formatCountdown(activeSeasonBanner.endsAt, nowServerIso)}`
    : `Temporada #${activeSeasonBanner.seasonNumber} • Rotação a cada 5 dias`;

  const showcaseHtml = showcaseIds.map(id => {
    const c = CHAR_MAP[id];
    return `
      <div class="banner-showcase-card rarity-${c.rarity}" data-expand-char="${c.id}" title="Toque para ver a arte inteira de ${c.name}">
        <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
        <span class="sc-zoom">${ICONS.expand}</span>
        <span class="sc-stars">${starsStr(c.rarity)}</span>
      </div>
    `;
  }).join('');

  const bannerTriptychHtml = `
    <div class="gacha-showcase">
      <div class="gacha-showcase-art">
        ${showcaseIds.map(id => {
          const c = CHAR_MAP[id];
          return `<img src="${c.img}" alt="${c.name}" style="--face-pos:${c.facePos || '50% 22%'};" />`;
        }).join('')}
      </div>
      <div class="gacha-showcase-grad"></div>
      <div class="gacha-showcase-info">
        <span class="gacha-showcase-pill">BANNER ESTELAR • 6★ EXCLUSIVOS • VOZ JP</span>
        <div style="font-size:15px;font-weight:900;color:#fff;text-shadow:0 2px 8px #000;">
          ${featuredNames}
        </div>
      </div>
    </div>
  `;

  const pityPct = Math.min(100, Math.round((state.pity / GACHA_COSTS.pityLimit) * 100));

  const ratesHtml = [6, 5, 4, 3, 2, 1]
    .filter(r => RARITIES[r].rateGem > 0)
    .map(r => {
      const info = RARITIES[r];
      const rate = info.rateGem;
      return `
        <div class="rate-pill" style="border:1px solid ${info.color}55;color:${info.color};">
          ${r}★ ${info.short}<br/><span style="color:#fff;">${rate}%</span>
        </div>
      `;
    }).join('');

  screenEl.innerHTML = `
    <div class="screen-pad">
      <div class="section-title">
        <h2>${ICONS.summon} Banner Estelar</h2>
        <span style="font-size:12px;color:#cbd5e1;">Tiros: <strong>${state.totalPulls}</strong></span>
      </div>

      ${bannerTriptychHtml}

      <div class="gacha-hero-banner">
        <div class="banner-tags-row">
          <span class="banner-tag">10x GARANTE 4★+</span>
          <span class="banner-tag">5★/6★ EM 70 TIROS</span>
          <span class="banner-tag">${countdownTxt}</span>
        </div>
        <h3>${banner.title}</h3>
        <p>${banner.desc}</p>

        <div class="banner-art-row">${showcaseHtml}</div>

        <div class="pity-box">
          <div class="pity-label">
            <span>Garantido (5★/6★)</span>
            <strong>${state.pity} / ${GACHA_COSTS.pityLimit}</strong>
          </div>
          <div class="pity-bar-bg"><div class="pity-bar-fill" style="width:${pityPct}%;"></div></div>
        </div>
      </div>

      <div class="gacha-mult-bar">
        <span style="font-size:10px;font-weight:900;color:#cbd5e1;white-space:nowrap;">Pacotes:</span>
        <div class="gacha-mult-presets">
          ${[1, 2, 5, 10].map(m => `
            <button type="button" class="filter-pill ${mult === m ? 'active' : ''}" data-gacha-mult="${m}" style="padding:3px 7px;font-size:10px;">
              ${m}x
            </button>
          `).join('')}
        </div>
        <div class="gacha-mult-step">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-gacha-minus" style="padding:2px 8px;font-size:12px;" ${mult <= 1 ? 'disabled' : ''}>-</button>
          <span style="font-size:11px;font-weight:900;color:#fde047;min-width:24px;text-align:center;">${mult}x</span>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-gacha-plus" style="padding:2px 8px;font-size:12px;" ${mult >= 20 ? 'disabled' : ''}>+</button>
        </div>
      </div>

      <div class="pull-actions">
        <button class="btn btn-primary pull-btn" id="btn-pull-1" ${curBalance < cost1 ? 'disabled' : ''}>
          <span class="pull-title">Invocar ${singleCount}x</span>
          <span class="pull-cost">${curIcon} ${fmt(cost1)}</span>
        </button>
        <button class="btn btn-purple pull-btn" id="btn-pull-10" ${curBalance < cost10 ? 'disabled' : ''}>
          <span class="pull-title">Invocar ${packCount}x</span>
          <span class="pull-cost">${curIcon} ${fmt(cost10)}${discount10 > 0 ? ` (-${fmt(discount10)})` : ''}</span>
        </button>
      </div>

      <div class="rates-card">
        <div class="rates-grid" style="margin-top:0;">${ratesHtml}</div>
        <div style="margin-top:8px;font-size:10px;color:#94a3b8;text-align:center;line-height:1.4;">
          Rotação automática a cada 5 dias junto com a Temporada da Arena. Nenhum 6★ repete em duas temporadas seguidas.
        </div>
      </div>
    </div>
  `;

  screenEl.querySelectorAll('[data-expand-char]').forEach(card => {
    card.onclick = () => openFullArtLightbox(card.dataset.expandChar);
  });

  screenEl.querySelectorAll('[data-gacha-mult]').forEach(btn => {
    btn.onclick = () => {
      gachaPackMult = Math.max(1, Math.min(20, Number(btn.dataset.gachaMult) || 1));
      sfx.click();
      renderGacha();
    };
  });
  document.getElementById('btn-gacha-minus').onclick = () => {
    gachaPackMult = Math.max(1, gachaPackMult - 1);
    sfx.click();
    renderGacha();
  };
  document.getElementById('btn-gacha-plus').onclick = () => {
    gachaPackMult = Math.min(20, gachaPackMult + 1);
    sfx.click();
    renderGacha();
  };

  document.getElementById('btn-pull-1').onclick = () => triggerSummon('gem', singleCount);
  document.getElementById('btn-pull-10').onclick = () => triggerSummon('gem', packCount);

  // Sync active season banner in background if stale or expired
  syncActiveSeasonBanner(false).then(changed => {
    if (changed && currentTab === 'gacha') renderGacha();
  });
}

async function triggerSummon(mode, count) {
  const nowServer = Date.now() + (activeSeasonBanner.serverOffsetMs || 0);
  if (activeSeasonBanner.endsAt && nowServer >= Date.parse(activeSeasonBanner.endsAt)) {
    const changed = await syncActiveSeasonBanner(true);
    if (changed) {
      const nb = getActiveStellarBanner();
      showToast(`Nova Temporada #${activeSeasonBanner.seasonNumber}! Banner alterado para ${nb.title}!`);
      if (currentTab === 'gacha') renderGacha();
    }
  }
  const activeBanner = getActiveStellarBanner();
  const res = performGacha(state, 'gem', count, activeBanner.featuredIds);
  if (!res.ok) {
    showToast(res.reason);
    return;
  }
  updateHUD();

  const maxRarity = Math.max(...res.results.map(r => r.char.rarity));
  const orbInfo = RARITIES[maxRarity];
  const isMythic = maxRarity >= 6;
  sfx.summonStart(maxRarity);

  // Build twinkling starfield + 24 radial burst particles
  const bgStarsHtml = Array.from({ length: 32 }, (_, i) => {
    const x = (i * 37 + 13) % 100;
    const y = (i * 53 + 7) % 100;
    const delay = ((i % 7) * 0.22).toFixed(2);
    return `<span class="bg-star" style="left:${x}%;top:${y}%;animation-delay:${delay}s;"></span>`;
  }).join('');

  const palette = isMythic
    ? ['#f472b6', '#a855f7', '#38bdf8', '#fde047', '#4ade80']
    : [orbInfo.color, '#ffffff', orbInfo.color];

  const particlesHtml = Array.from({ length: 24 }, (_, i) => {
    const angle = (i / 24) * Math.PI * 2;
    const dist = 135 + (i % 3) * 48;
    const tx = Math.round(Math.cos(angle) * dist);
    const ty = Math.round(Math.sin(angle) * dist);
    const pColor = palette[i % palette.length];
    return `<span class="summon-particle" style="--tx:${tx}px;--ty:${ty}px;--p-color:${pColor};"></span>`;
  }).join('');

  const statusMsg = maxRarity >= 6
    ? 'SUPERNOVA MÍTICA 6★!!'
    : maxRarity >= 5
      ? 'BRILHO LENDÁRIO 5★!!'
      : maxRarity >= 4
        ? 'ENERGIA ÉPICA 4★!'
        : 'CONEXÃO ESTELAR...';

  // Clean up any existing cinema overlay
  document.getElementById('summon-cinema')?.remove();
  document.getElementById('spotlight-overlay')?.remove();

  const cinema = document.createElement('div');
  cinema.id = 'summon-cinema';
  cinema.className = `summon-cinema ${maxRarity >= 5 ? 'shake' : ''}`;
  cinema.style.setProperty('--sum-color', orbInfo.color);
  cinema.innerHTML = `
    <button class="summon-skip-btn" id="btn-skip-summon">Pular ⏭</button>
    <div class="summon-stars-bg">${bgStarsHtml}</div>
    <div class="summon-meteor"></div>
    <div class="summon-ring-wrap">
      <svg class="summon-magic-svg" viewBox="0 0 200 200" fill="none">
        <circle cx="100" cy="100" r="90" stroke="${orbInfo.color}" stroke-width="2" stroke-dasharray="10 6" opacity="0.85"/>
        <circle cx="100" cy="100" r="74" stroke="#ffffff" stroke-width="1.3" opacity="0.7"/>
        <polygon points="100,14 123,77 188,100 123,123 100,186 77,123 12,100 77,77" stroke="${orbInfo.color}" stroke-width="2" fill="${orbInfo.color}" fill-opacity="0.1"/>
        <polygon points="100,26 164,138 36,138" stroke="#ffffff" stroke-width="1.4" opacity="0.65"/>
        <polygon points="100,174 164,62 36,62" stroke="${orbInfo.color}" stroke-width="1.4" opacity="0.65"/>
      </svg>
      <div class="summon-core-orb ${isMythic ? 'mythic' : ''}"></div>
      <div class="summon-shockwave"></div>
      <div class="summon-shockwave wave2"></div>
      ${particlesHtml}
    </div>
    <div class="summon-status-label">${statusMsg}</div>
    <div class="summon-flash"></div>
  `;
  document.body.appendChild(cinema);

  let finished = false;

  function showSummaryModal() {
    let displayList = [];
    if (count > 10) {
      const grouped = new Map();
      for (const item of res.results) {
        const cid = item.char.id;
        if (!grouped.has(cid)) {
          grouped.set(cid, { char: item.char, isNew: item.isNew, qty: 1 });
        } else {
          const g = grouped.get(cid);
          g.qty += 1;
          if (item.isNew) g.isNew = true;
        }
      }
      displayList = Array.from(grouped.values()).sort((a, b) =>
        b.char.rarity - a.char.rarity || b.qty - a.qty
      );
    } else {
      displayList = res.results.map(item => ({ char: item.char, isNew: item.isNew, qty: 1 }));
    }

    const rCounts = { 6: 0, 5: 0, 4: 0, low: 0 };
    for (const item of res.results) {
      const r = item.char.rarity;
      if (r >= 6) rCounts[6] += 1;
      else if (r === 5) rCounts[5] += 1;
      else if (r === 4) rCounts[4] += 1;
      else rCounts.low += 1;
    }

    const summaryBarHtml = count > 10 ? `
      <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;font-size:11px;font-weight:900;background:#0f172a;border:1px solid #334155;border-radius:10px;padding:6px 8px;">
        <span style="color:${RARITIES[6].color};">6★: ${rCounts[6]}</span>
        <span style="color:${RARITIES[5].color};">5★: ${rCounts[5]}</span>
        <span style="color:${RARITIES[4].color};">4★: ${rCounts[4]}</span>
        <span style="color:#94a3b8;">1-3★: ${rCounts.low}</span>
      </div>
    ` : '';

    const cardsHtml = displayList.map((item, idx) => {
      const c = CHAR_MAP[item.char.id] || item.char;
      const imgSrc = resolveAsset(c.img);
      return `
        <div class="summon-card rarity-${c.rarity}" data-expand-char="${c.id}" title="Toque para expandir" style="animation-delay:${Math.min(idx, 14) * 0.04}s;cursor:pointer;">
          ${item.isNew ? '<span class="summon-new-tag">NOVO!</span>' : ''}
          ${item.qty > 1 ? `<span class="summon-count-badge">×${item.qty}</span>` : ''}
          <div class="summon-card-inner">
            <div class="img-clip square"><img class="face-focus" src="${imgSrc}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
            <div style="font-size:12px;font-weight:800;margin-top:4px;">${elIcon(c.element)} ${c.name}</div>
            <div style="font-size:11px;color:#fde047;">${starsStr(c.rarity)}</div>
          </div>
        </div>
      `;
    }).join('');

    const costAgain = getGachaCost(count);
    const canAgain = state.gems >= costAgain;

    openModal(`
      <div class="modal-box" style="max-height:86vh;overflow-y:auto;">
        <button class="modal-close" id="close-summon">✕</button>
        <h3 style="text-align:center;color:#fde047;margin-bottom:6px;">${ICONS.summon} Resultado da Invocação (${count}x)</h3>
        ${summaryBarHtml}
        <div class="summon-results-grid ${count === 1 ? 'single' : ''}">${cardsHtml}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
          <button class="btn btn-ghost" id="btn-summon-ok">Continuar</button>
          <button class="btn btn-purple" id="btn-summon-again" style="white-space:nowrap;font-size:12px;" ${canAgain ? '' : 'disabled'}>
            +${count}x (${ICONS.gem} ${fmt(costAgain)})
          </button>
        </div>
      </div>
    `);

    modalRoot.querySelectorAll('[data-expand-char]').forEach(card => {
      card.onclick = () => openFullArtLightbox(card.dataset.expandChar);
    });
    document.getElementById('close-summon').onclick = () => { closeModal(); renderScreen(); };
    document.getElementById('btn-summon-ok').onclick = () => { closeModal(); renderScreen(); };
    document.getElementById('btn-summon-again').onclick = () => triggerSummon(mode, count);
  }

  function showSpotlightThenSummary(item) {
    const c = CHAR_MAP[item.char.id] || item.char;
    const imgSrc = resolveAsset(c.img);
    const rar = RARITIES[c.rarity];
    const el = ELEMENTS[c.element];
    const sp = document.createElement('div');
    sp.id = 'spotlight-overlay';
    sp.className = 'spotlight-overlay';
    sp.style.setProperty('--sp-color', rar.color);
    sp.innerHTML = `
      <div class="spotlight-rays"></div>
      <div class="spotlight-card-frame rarity-${c.rarity}">
        ${item.isNew ? '<span class="summon-new-tag" style="font-size:11px;padding:3px 9px;">NOVO!</span>' : ''}
        <img src="${imgSrc}" alt="${c.name}" />
      </div>
      <div class="spotlight-info">
        <div style="font-size:12px;font-weight:900;color:${rar.color};letter-spacing:0.8px;">
          ${rar.name.toUpperCase()} (${rar.short}) • ${elIcon(c.element)} ${el.name}
        </div>
        <div style="color:#fde047;font-size:18px;margin:2px 0;">${starsStr(c.rarity)}</div>
        <h3 style="font-size:21px;color:#fff;margin-bottom:4px;">${c.name}${titleWithArticle(c)}</h3>
        <p style="font-size:12px;color:#cbd5e1;font-style:italic;">"${c.quote}"</p>
        <p style="font-size:11px;color:#94a3b8;margin-top:14px;">Toque em qualquer lugar para continuar</p>
      </div>
    `;
    sp.onclick = () => {
      sfx.stopVoice();
      sp.remove();
      if (count === 1) {
        renderScreen();
      } else {
        showSummaryModal();
      }
    };
    document.body.appendChild(sp);
  }

  function showMythicVoiceTeaseThenSpotlight(item) {
    const c = item.char;
    let revealed = false;
    let postVoiceTimer = null;

    const tease = document.createElement('div');
    tease.id = 'voice-tease-overlay';
    tease.className = 'voice-tease-overlay';
    tease.innerHTML = `
      <button class="summon-skip-btn" id="btn-skip-tease">Pular ⏭</button>
      <div class="voice-tease-card">
        <div style="font-size:11px;font-weight:900;letter-spacing:2px;color:#fde047;margin-bottom:10px;">
          ★★★★★★ MÍTICA
        </div>
        <div class="voice-tease-quote">"${c.quote}"</div>
      </div>
    `;
    document.body.appendChild(tease);

    const proceedToSpotlight = () => {
      if (revealed) return;
      revealed = true;
      if (postVoiceTimer) clearTimeout(postVoiceTimer);
      clearTimeout(safetyTimer);
      tease.remove();
      sfx.summonReveal(c.rarity);
      showSpotlightThenSummary(item);
    };

    // Safety timeout in case audio cannot play
    const safetyTimer = setTimeout(proceedToSpotlight, 7500);

    tease.querySelector('#btn-skip-tease').onclick = e => {
      e.stopPropagation();
      sfx.stopVoice();
      proceedToSpotlight();
    };

    // Play voice FIRST, then reveal the character 0.5s after audio finishes!
    sfx.playVoice(c.voice, () => {
      if (revealed) return;
      postVoiceTimer = setTimeout(proceedToSpotlight, 500);
    });
  }

  function completeCinema(skipped = false) {
    if (finished) return;
    finished = true;
    cinema.remove();

    const bestPull = [...res.results].sort((a, b) => b.char.rarity - a.char.rarity)[0];
    if (!skipped && bestPull.char.rarity >= 6 && bestPull.char.voice) {
      // 6★ Mythic: voice speaks first in suspense, then character reveals 0.5s after voice ends!
      showMythicVoiceTeaseThenSpotlight(bestPull);
    } else if (!skipped && (count === 1 || bestPull.char.rarity >= 5)) {
      sfx.summonReveal(maxRarity);
      showSpotlightThenSummary(bestPull);
    } else {
      sfx.summonReveal(maxRarity);
      showSummaryModal();
    }
  }

  const timer = setTimeout(() => completeCinema(false), 2200);
  cinema.querySelector('#btn-skip-summon').onclick = () => {
    clearTimeout(timer);
    completeCinema(true);
  };
}

// ==========================================
// 3. COLLECTION SCREEN (Monster Warlords Grid + Team Builder)
// ==========================================
let teamEditMode = false;
let selectedTeamSlot = null;
let sortCollectionBy = 'rarity'; // 'rarity' | 'power' | 'level'

function renderCollection() {
  // Owned characters first, then sorted by user's selected criteria (rarity, power, or level)
  const sorted = [...CHARACTERS].sort((a, b) => {
    const ownedA = state.owned[a.id] ? 1 : 0;
    const ownedB = state.owned[b.id] ? 1 : 0;
    if (ownedB !== ownedA) return ownedB - ownedA;
    if (ownedA && ownedB) {
      if (sortCollectionBy === 'power') {
        const diff = getCharStats(b.id, state.owned[b.id]).power - getCharStats(a.id, state.owned[a.id]).power;
        if (diff !== 0) return diff;
      } else if (sortCollectionBy === 'level') {
        const diff = (state.owned[b.id].level || 1) - (state.owned[a.id].level || 1);
        if (diff !== 0) return diff;
      }
    }
    if (b.rarity !== a.rarity) return b.rarity - a.rarity;
    if (ownedA && ownedB) {
      return getCharStats(b.id, state.owned[b.id]).power - getCharStats(a.id, state.owned[a.id]).power;
    }
    return a.name.localeCompare(b.name);
  });

  const filtered = sorted.filter(c => {
    if (filterElement !== 'all' && c.element !== filterElement) return false;
    if (filterRarity !== 0 && c.rarity !== filterRarity) return false;
    return true;
  });

  const ownedCount = Object.keys(state.owned).length;

  const elPillsHtml = [
    `<button class="filter-pill ${filterElement === 'all' ? 'active' : ''}" data-filter-el="all">Todos</button>`,
    ...Object.values(ELEMENTS).map(el =>
      `<button class="filter-pill ${filterElement === el.id ? 'active' : ''}" data-filter-el="${el.id}">${elIcon(el.id)} ${el.name}</button>`
    ),
  ].join('');

  const rarPillsHtml = [
    `<button class="filter-pill ${filterRarity === 0 ? 'active' : ''}" data-filter-rar="0">Todas ★</button>`,
    ...[6, 5, 4, 3, 2, 1].map(r =>
      `<button class="filter-pill ${filterRarity === r ? 'active' : ''}" data-filter-rar="${r}" style="${filterRarity === r ? '' : `color:${RARITIES[r].color};`}">${r}★</button>`
    ),
  ].join('');

  const cardsHtml = filtered.length === 0
    ? `<div style="grid-column:1/-1;text-align:center;padding:28px 10px;color:#94a3b8;font-size:12px;">Nenhuma personagem encontrada com esse filtro.</div>`
    : filtered.map(c => {
      const entry = state.owned[c.id];
      const inTeam = state.team.includes(c.id);
      if (!entry) {
        return `
          <div class="col-card-wrap" data-locked="1" style="cursor:default;">
            <div class="col-card locked">
              <div class="img-clip"><img class="face-focus" src="${c.img}" alt="???" style="${faceStyle(c, 1.38)}" /></div>
              <span class="el-badge">${elIcon(c.element)}</span>
              <div class="stars-bar">${starsStr(c.rarity)}</div>
            </div>
            <div class="col-card-count" style="color:#64748b;">x0</div>
            <div class="col-card-name" style="color:#64748b;">???</div>
          </div>
        `;
      }
      const charPower = getCharStats(c.id, entry).power;
      const guardBuilding = getGuardianBuildingForChar(state, c.id);
      const editBorder = teamEditMode
        ? (inTeam
            ? 'box-shadow:0 0 0 2px #4ade80, 0 0 14px rgba(74,222,128,0.45);'
            : guardBuilding
              ? 'opacity:0.6;box-shadow:0 0 0 1.5px rgba(245,158,11,0.7);'
              : 'box-shadow:0 0 0 1.5px rgba(56,189,248,0.65);')
        : '';
      return `
        <div class="col-card-wrap" data-char-id="${c.id}">
          <div class="col-card rarity-${c.rarity}" style="${editBorder}">
            <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.38)}" /></div>
            <span class="el-badge">${elIcon(c.element)}</span>
            ${teamEditMode
              ? (inTeam
                  ? '<span class="team-badge" style="background:#16a34a;">✓ TIME</span>'
                  : guardBuilding
                    ? '<span class="guardian-badge">GUARDA</span>'
                    : '<span class="team-badge" style="background:#0284c7;">+ EQUIPAR</span>')
              : (inTeam
                  ? '<span class="team-badge">TIME</span>'
                  : guardBuilding
                    ? '<span class="guardian-badge">GUARDA</span>'
                    : '')}
            ${entry.awake > 0 ? `<span class="awake-badge">+${entry.awake}</span>` : ''}
            <div class="stars-bar">${starsStr(c.rarity)}</div>
          </div>
          <div class="col-card-count" style="display:flex;align-items:center;justify-content:center;gap:5px;">
            <span>x${entry.count}</span>
            <span style="color:#fb923c;display:inline-flex;align-items:center;gap:1px;">${ICONS.sword}${fmt(charPower)}</span>
          </div>
          <div class="col-card-name">${c.name} <small style="color:#fde047;">Lv.${entry.level}</small></div>
        </div>
      `;
    }).join('');

  const totalDupes = Object.values(state.owned || {}).reduce((s, e) => s + Math.max(0, (e.count || 1) - 1), 0);
  const canCombineAny = [1, 2, 3, 4].some(r => getCombinableCountByRarity(state, r) >= COMBINE_REQUIRED);
  const teamPower = getTeamPower(state);

  const teamSlotsHtml = [0, 1, 2, 3].map(slotIdx => {
    const cid = state.team[slotIdx];
    const c = cid ? CHAR_MAP[cid] : null;
    const entry = cid ? state.owned[cid] : null;
    const isSelected = teamEditMode && selectedTeamSlot === slotIdx;
    if (!c || !entry) {
      return `
        <button type="button" class="team-slot-empty" data-team-slot="${slotIdx}"
          style="aspect-ratio:1/1.12;border-radius:12px;border:1.5px dashed ${isSelected ? '#fde047' : (teamEditMode ? '#38bdf8' : '#475569')};background:${isSelected ? 'rgba(250,204,21,0.16)' : 'rgba(15,23,42,0.7)'};color:${isSelected ? '#fde047' : (teamEditMode ? '#7dd3fc' : '#64748b')};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;cursor:pointer;${isSelected ? 'box-shadow:0 0 14px rgba(250,204,21,0.45);' : ''}">
          <span style="font-size:20px;font-weight:900;line-height:1;">+</span>
          <span style="font-size:9px;font-weight:800;">${isSelected ? 'Escolha' : 'Equipar'}</span>
        </button>
      `;
    }
    const pwr = getCharStats(cid, entry).power;
    return `
      <div style="position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;" data-team-slot="${slotIdx}">
        <div class="col-card rarity-${c.rarity}" style="width:100%;aspect-ratio:1;${isSelected ? 'box-shadow:0 0 0 2.5px #fde047, 0 0 18px rgba(250,204,21,0.7);transform:scale(1.04);' : (teamEditMode ? 'box-shadow:0 0 0 1.5px rgba(56,189,248,0.55);' : '')}">
          <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.38)}" /></div>
          <span class="el-badge">${elIcon(c.element)}</span>
          ${isSelected ? '<span class="team-badge" style="background:#eab308;color:#090d16;">TROCAR</span>' : ''}
          <div class="stars-bar">${starsStr(c.rarity)}</div>
        </div>
        <div style="font-size:10px;font-weight:800;color:${isSelected ? '#fde047' : '#f8fafc'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;">${c.name}</div>
        <div style="font-size:9px;color:#fb923c;font-weight:800;margin-top:-2px;">Lv.${entry.level} • ${fmt(pwr)}</div>
      </div>
    `;
  }).join('');

  screenEl.innerHTML = `
    <div class="screen-pad">
      <div class="section-title">
        <h2>${ICONS.cards} Coleção (${ownedCount}/${CHARACTERS.length})</h2>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
          <button class="btn btn-primary btn-sm" id="btn-col-combine" title="Unir 5 cartas repetidas por 1 de raridade superior" style="${canCombineAny ? 'box-shadow:0 0 10px rgba(56,189,248,0.55);' : ''}">
            Combinar${canCombineAny ? ' ★' : ''}
          </button>
          <button class="btn btn-purple btn-sm" id="btn-col-fuse-all" ${totalDupes > 0 ? '' : 'disabled'} title="Fundir todas as cartas repetidas">
            ${ICONS.summon} Fundir${totalDupes > 0 ? ` (${totalDupes})` : ''}
          </button>
          <button class="btn btn-gold btn-sm" id="btn-col-auto">${ICONS.energy} Auto-Time</button>
        </div>
      </div>

      <!-- TEAM FORMATION AREA -->
      <div style="background:linear-gradient(135deg,rgba(30,41,59,0.78),rgba(9,13,22,0.92));border:1.5px solid ${teamEditMode ? 'rgba(56,189,248,0.7)' : 'rgba(250,204,21,0.32)'};border-radius:16px;padding:11px;margin-bottom:12px;backdrop-filter:blur(10px);">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:6px;">
          <div>
            <div style="font-size:12px;font-weight:900;color:#fde047;">${ICONS.swords} Formação da Equipe (${state.team.length}/4)</div>
            <div style="font-size:10px;color:#cbd5e1;">Poder Total: <strong style="color:#fb923c;">${fmt(teamPower)}</strong></div>
          </div>
          <button class="btn ${teamEditMode ? 'btn-green' : 'btn-primary'} btn-sm" id="btn-toggle-team-edit">
            ${teamEditMode ? '✓ Concluir' : 'Editar Time'}
          </button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;align-items:start;">
          ${teamSlotsHtml}
        </div>
      </div>

      <div class="filter-bar">
        <div class="filter-row">${elPillsHtml}</div>
        <div class="filter-row">${rarPillsHtml}</div>
        <div class="filter-row" style="align-items:center;">
          <span style="font-size:10px;color:#94a3b8;font-weight:800;margin-right:2px;">Ordenar:</span>
          <button class="filter-pill ${sortCollectionBy === 'rarity' ? 'active' : ''}" data-sort-col="rarity">Raridade</button>
          <button class="filter-pill ${sortCollectionBy === 'power' ? 'active' : ''}" data-sort-col="power">Poder</button>
          <button class="filter-pill ${sortCollectionBy === 'level' ? 'active' : ''}" data-sort-col="level">Nível</button>
        </div>
      </div>

      <div class="collection-grid">${cardsHtml}</div>
    </div>
  `;

  screenEl.querySelectorAll('[data-sort-col]').forEach(btn => {
    btn.onclick = () => {
      sortCollectionBy = btn.dataset.sortCol;
      sfx.click();
      renderCollection();
    };
  });

  screenEl.querySelectorAll('[data-filter-el]').forEach(btn => {
    btn.onclick = () => {
      filterElement = btn.dataset.filterEl;
      sfx.click();
      renderCollection();
    };
  });
  screenEl.querySelectorAll('[data-filter-rar]').forEach(btn => {
    btn.onclick = () => {
      filterRarity = Number(btn.dataset.filterRar);
      sfx.click();
      renderCollection();
    };
  });

  document.getElementById('btn-col-combine').onclick = () => {
    sfx.click();
    openCombineModal();
  };

  document.getElementById('btn-col-fuse-all').onclick = () => {
    const res = awakenAllChars(state);
    if (!res.ok) {
      showToast(res.reason, 'error');
      return;
    }
    sfx.upgrade();
    showToast(`${res.totalMerges} fusões realizadas em ${res.charsMerged} personagem(ns)!`, 'success');
    updateHUD();
    renderCollection();
  };

  document.getElementById('btn-col-auto').onclick = () => {
    autoOptimizeTeam(state);
    sfx.upgrade();
    showToast('Time atualizado com as 4 garotas mais poderosas!');
    updateHUD();
    renderCollection();
  };

  document.getElementById('btn-toggle-team-edit').onclick = () => {
    teamEditMode = !teamEditMode;
    selectedTeamSlot = null;
    sfx.click();
    renderCollection();
  };

  screenEl.querySelectorAll('[data-team-slot]').forEach(el => {
    el.onclick = () => {
      const slotIdx = Number(el.dataset.teamSlot);
      const cid = state.team[slotIdx];
      if (!teamEditMode) {
        if (cid) {
          openCharModal(cid);
        } else {
          teamEditMode = true;
          selectedTeamSlot = slotIdx;
          sfx.click();
          renderCollection();
        }
        return;
      }
      selectedTeamSlot = selectedTeamSlot === slotIdx ? null : slotIdx;
      sfx.click();
      renderCollection();
    };
  });

  screenEl.querySelectorAll('[data-char-id]').forEach(el => {
    el.onclick = () => {
      const cid = el.dataset.charId;
      if (!teamEditMode) {
        openCharModal(cid);
        return;
      }

      const guardB = getGuardianBuildingForChar(state, cid);
      if (guardB) {
        sfx.click();
        showToast(`${CHAR_MAP[cid]?.name || 'Herói'} está guardando ${guardB.name}! Remova do prédio primeiro.`, 'error');
        return;
      }

      // Dynamic Swap: if a team slot is selected, put cid into that slot (swapping if already in team!)
      if (selectedTeamSlot !== null) {
        const existingIdx = state.team.indexOf(cid);
        if (existingIdx === selectedTeamSlot) {
          selectedTeamSlot = null;
          sfx.click();
          renderCollection();
          return;
        }
        if (existingIdx >= 0) {
          // Swap positions inside the team
          const oldId = state.team[selectedTeamSlot];
          state.team[selectedTeamSlot] = cid;
          if (oldId) state.team[existingIdx] = oldId;
          else state.team.splice(existingIdx, 1);
        } else {
          const oldId = state.team[selectedTeamSlot];
          if (selectedTeamSlot < state.team.length) {
            state.team[selectedTeamSlot] = cid;
            showToast(`${CHAR_MAP[cid].name} entrou no lugar de ${CHAR_MAP[oldId].name}!`);
          } else {
            state.team.push(cid);
            showToast(`${CHAR_MAP[cid].name} equipada na equipe!`);
          }
        }
        saveState(state);
        sfx.upgrade();
        updateHUD();
        selectedTeamSlot = null;
        renderCollection();
        return;
      }

      // If no slot was selected yet: fill an empty slot if available, otherwise remind to pick who to replace
      if (!state.team.includes(cid) && state.team.length < 4) {
        state.team.push(cid);
        saveState(state);
        sfx.upgrade();
        updateHUD();
        showToast(`${CHAR_MAP[cid].name} equipada na equipe!`);
        renderCollection();
      } else {
        sfx.click();
        showToast('Toque primeiro em quem você quer substituir no time!');
      }
    };
  });
}

let combineRarity = 1;
let combineSlots = []; // array of up to 5 charIds selected by the player

function openCombineModal(lastResult = null) {
  if (combineRarity < 1 || combineRarity > 4) combineRarity = 1;
  const srcInfo = RARITIES[combineRarity];
  const dstInfo = RARITIES[combineRarity + 1];

  // Count how many times each charId is currently placed in combineSlots
  const usedMap = {};
  for (const cid of combineSlots) usedMap[cid] = (usedMap[cid] || 0) + 1;

  // Rarity selector tabs (1★ -> 2★ up to 4★ -> 5★; 6★ is exclusive to Summon)
  const rarTabsHtml = [1, 2, 3, 4].map(r => {
    const availCount = getCombinableCountByRarity(state, r);
    const active = combineRarity === r;
    const ready = availCount >= COMBINE_REQUIRED;
    return `
      <button type="button" class="filter-pill ${active ? 'active' : ''}" data-comb-tab="${r}"
        style="flex:1;justify-content:center;${!active && ready ? `border-color:${RARITIES[r + 1].color};color:${RARITIES[r + 1].color};` : ''}">
        ${r}★→${r + 1}★ <small style="opacity:0.85;">(${availCount})</small>
      </button>
    `;
  }).join('');

  // 5 Interactive Altar Slots
  const slotsHtml = [0, 1, 2, 3, 4].map(i => {
    const cid = combineSlots[i];
    const c = cid ? CHAR_MAP[cid] : null;
    if (!c) {
      return `
        <div style="aspect-ratio:1;border-radius:11px;border:1.5px dashed #475569;background:#020617;display:flex;align-items:center;justify-content:center;color:#475569;font-size:16px;font-weight:900;">
          ${i + 1}
        </div>
      `;
    }
    return `
      <div data-remove-slot="${i}" title="Toque para remover ${c.name}" style="position:relative;cursor:pointer;">
        <div class="col-card rarity-${c.rarity}" style="width:100%;aspect-ratio:1;">
          <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
          <span class="el-badge">${elIcon(c.element)}</span>
        </div>
        <span style="position:absolute;top:-5px;right:-5px;width:18px;height:18px;border-radius:99px;background:#e11d48;color:#fff;font-size:10px;font-weight:900;display:flex;align-items:center;justify-content:center;border:1.5px solid #090d16;">✕</span>
      </div>
    `;
  }).join('');

  // Eligible owned cards of selected rarity (protects 1 copy of heroes in Team or guarding a Building!)
  const getAvailForChar = cid => getCombinableAvailForChar(state, cid);

  const eligible = CHARACTERS
    .filter(c => c.rarity === combineRarity && state.owned[c.id] && getAvailForChar(c.id) > 0)
    .sort((a, b) => getAvailForChar(b.id) - getAvailForChar(a.id));

  const availInTab = getCombinableCountByRarity(state, combineRarity);
  const possibleInTab = Math.floor(availInTab / COMBINE_REQUIRED);
  const canCascadeAny = [1, 2, 3, 4].some(r => getCombinableCountByRarity(state, r) >= COMBINE_REQUIRED);

  const pickerHtml = eligible.length === 0
    ? `<div style="grid-column:1/-1;text-align:center;padding:18px 8px;color:#94a3b8;font-size:11px;">Nenhuma carta <strong>${combineRarity}★</strong> disponível fora do time e dos prédios.</div>`
    : eligible.map(c => {
      const totalAvail = getAvailForChar(c.id);
      const used = usedMap[c.id] || 0;
      const left = totalAvail - used;
      const disabled = left <= 0 || combineSlots.length >= COMBINE_REQUIRED;
      return `
        <div data-pick-card="${c.id}" style="cursor:${disabled ? 'not-allowed' : 'pointer'};opacity:${disabled ? '0.4' : '1'};text-align:center;">
          <div class="col-card rarity-${c.rarity}" style="width:100%;aspect-ratio:1;${used > 0 ? 'box-shadow:0 0 0 2px #38bdf8;' : ''}">
            <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.38)}" /></div>
            <span class="el-badge">${elIcon(c.element)}</span>
            ${used > 0 ? `<span class="team-badge" style="background:#0284c7;">-${used}</span>` : ''}
          </div>
          <div style="font-size:10px;font-weight:800;color:#f8fafc;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${c.name}</div>
          <div style="font-size:9px;color:${left > 0 ? '#4ade80' : '#94a3b8'};font-weight:800;">Disp: x${left}</div>
        </div>
      `;
    }).join('');

  const resultHtml = lastResult ? (() => {
    if (Array.isArray(lastResult.batchResults) && lastResult.batchResults.length > 0) {
      const grouped = new Map();
      for (const item of lastResult.batchResults) {
        const cid = item.char.id;
        if (!grouped.has(cid)) {
          grouped.set(cid, { char: item.char, isNew: item.isNew, qty: 1 });
        } else {
          const g = grouped.get(cid);
          g.qty += 1;
          if (item.isNew) g.isNew = true;
        }
      }
      const list = Array.from(grouped.values()).sort((a, b) => b.char.rarity - a.char.rarity || b.qty - a.qty);
      const maxR = list[0]?.char?.rarity || 2;
      const rar = RARITIES[maxR] || RARITIES[2];
      const miniCards = list.map(item => {
        const c = item.char;
        return `
          <div style="text-align:center;">
            <div class="col-card rarity-${c.rarity}" style="width:100%;aspect-ratio:1;position:relative;">
              <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
              ${item.qty > 1 ? `<span class="summon-count-badge" style="font-size:9px;padding:0 5px;">×${item.qty}</span>` : ''}
              ${item.isNew ? '<span class="team-badge" style="background:#16a34a;font-size:8px;">NOVO</span>' : ''}
            </div>
            <div style="font-size:9px;font-weight:800;color:#f8fafc;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${c.name}</div>
            <div style="font-size:8.5px;color:${RARITIES[c.rarity]?.color || '#fde047'};">${c.rarity}★</div>
          </div>
        `;
      }).join('');
      return `
        <div style="margin-bottom:10px;padding:10px;border-radius:14px;background:linear-gradient(135deg,rgba(15,23,42,0.96),rgba(30,41,59,0.92));border:1.5px solid ${rar.color};box-shadow:0 0 16px ${rar.glow};">
          <div style="font-size:11px;font-weight:900;color:${rar.color};margin-bottom:8px;">
            ${lastResult.batchTitle || `Forja em Lote: ${lastResult.batchResults.length} cartas geradas!`}
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;max-height:190px;overflow-y:auto;">
            ${miniCards}
          </div>
        </div>
      `;
    }
    const c = lastResult.char;
    const rar = RARITIES[c.rarity];
    return `
      <div style="margin-bottom:10px;padding:10px;border-radius:14px;background:linear-gradient(135deg,rgba(15,23,42,0.96),rgba(30,41,59,0.92));border:1.5px solid ${rar.color};display:flex;align-items:center;gap:10px;box-shadow:0 0 18px ${rar.glow};">
        <div class="col-card rarity-${c.rarity}" style="width:58px;height:58px;flex-shrink:0;">
          <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
        </div>
        <div style="min-width:0;">
          <div style="font-size:10px;font-weight:900;color:${rar.color};">${lastResult.isNew ? 'NOVO DESBLOQUEIO! • ' : ''}${starsStr(c.rarity)} ${rar.name.toUpperCase()}</div>
          <div style="font-size:15px;font-weight:900;color:#fff;">${c.name}${titleWithArticle(c)}</div>
          <div style="font-size:11px;color:#cbd5e1;">${elIcon(c.element)} ${ELEMENTS[c.element].name} • ${c.skill}</div>
        </div>
      </div>
    `;
  })() : '';

  const readyToCombine = combineSlots.length === COMBINE_REQUIRED;

  openModal(`
    <div class="modal-box" style="max-height:88vh;overflow-y:auto;">
      <button class="modal-close" id="close-combine">✕</button>
      <h3 style="color:#fde047;font-size:17px;margin-bottom:4px;">Altar de Combinação</h3>
      <p style="font-size:11px;color:#cbd5e1;line-height:1.4;margin-bottom:10px;">
        Combine <strong>5 cartas da mesma raridade</strong> por <strong>1 carta superior</strong> (até 5★). Time ativo e Guardiões ficam protegidos.
      </p>

      ${resultHtml}

      <div style="display:flex;gap:4px;margin-bottom:8px;flex-wrap:wrap;">${rarTabsHtml}</div>

      <!-- BATCH COMBINE ACTIONS -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;">
        <button type="button" class="btn ${possibleInTab > 0 ? 'btn-primary' : 'btn-ghost'} btn-sm" id="btn-comb-all-tier" ${possibleInTab > 0 ? '' : 'disabled'} style="padding:8px 6px;font-size:11px;">
          Combinar ${combineRarity}★ (${possibleInTab}x)
        </button>
        <button type="button" class="btn ${canCascadeAny ? 'btn-purple' : 'btn-ghost'} btn-sm" id="btn-comb-all-cascade" ${canCascadeAny ? '' : 'disabled'} style="padding:8px 6px;font-size:11px;">
          Forjar Todas (1★ a 4★)
        </button>
      </div>

      <!-- 5 SACRIFICE SLOTS -->
      <div style="background:#0f172a;border:1.5px solid ${readyToCombine ? dstInfo.color : '#334155'};border-radius:14px;padding:10px;margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-size:11px;font-weight:900;color:${dstInfo.color};">Slots (${combineSlots.length}/5) → 1× ${combineRarity + 1}★ ${dstInfo.name}</span>
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn btn-ghost btn-sm" id="btn-comb-autofill" style="padding:4px 7px;font-size:10px;">Auto 5</button>
            <button type="button" class="btn btn-ghost btn-sm" id="btn-comb-clear" style="padding:4px 7px;font-size:10px;" ${combineSlots.length ? '' : 'disabled'}>Limpar</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:10px;">
          ${slotsHtml}
        </div>
        <button type="button" class="btn ${readyToCombine ? 'btn-gold' : 'btn-ghost'}" id="btn-comb-execute" style="width:100%;padding:10px;" ${readyToCombine ? '' : 'disabled'}>
          ${readyToCombine ? `Combinar 5× ${combineRarity}★ → 1× ${combineRarity + 1}★!` : `Selecione mais ${COMBINE_REQUIRED - combineSlots.length} carta(s) ${combineRarity}★`}
        </button>
      </div>

      <!-- PICKER GRID -->
      <div style="font-size:11px;font-weight:800;color:#cbd5e1;margin-bottom:6px;">Toque nas suas cartas ${combineRarity}★ disponíveis para escolher:</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;">
        ${pickerHtml}
      </div>
    </div>
  `);

  document.getElementById('close-combine').onclick = () => {
    combineSlots = [];
    closeModal();
    renderCollection();
  };

  modalRoot.querySelectorAll('[data-comb-tab]').forEach(btn => {
    btn.onclick = () => {
      combineRarity = Number(btn.dataset.combTab);
      combineSlots = [];
      sfx.click();
      openCombineModal(null);
    };
  });

  modalRoot.querySelectorAll('[data-remove-slot]').forEach(el => {
    el.onclick = () => {
      const idx = Number(el.dataset.removeSlot);
      combineSlots.splice(idx, 1);
      sfx.click();
      openCombineModal(null);
    };
  });

  modalRoot.querySelectorAll('[data-pick-card]').forEach(el => {
    el.onclick = () => {
      if (combineSlots.length >= COMBINE_REQUIRED) return;
      const cid = el.dataset.pickCard;
      const totalAvail = getAvailForChar(cid);
      const curUsed = combineSlots.filter(x => x === cid).length;
      if (curUsed >= totalAvail) return;
      combineSlots.push(cid);
      sfx.click();
      openCombineModal(null);
    };
  });

  document.getElementById('btn-comb-clear').onclick = () => {
    combineSlots = [];
    sfx.click();
    openCombineModal(null);
  };

  document.getElementById('btn-comb-autofill').onclick = () => {
    combineSlots = [];
    for (const c of eligible) {
      const avail = getAvailForChar(c.id);
      for (let k = 0; k < avail && combineSlots.length < COMBINE_REQUIRED; k++) {
        combineSlots.push(c.id);
      }
      if (combineSlots.length >= COMBINE_REQUIRED) break;
    }
    sfx.click();
    openCombineModal(null);
  };

  document.getElementById('btn-comb-all-tier').onclick = () => {
    const res = combineAllByRarity(state, combineRarity);
    if (!res.ok) {
      showToast(res.reason, 'error');
      return;
    }
    combineSlots = [];
    const maxR = Math.max(...res.results.map(x => x.char.rarity));
    sfx.summonReveal(maxR);
    updateHUD();
    showToast(`${res.count}x combinações ${res.sourceRarity}★ → ${res.targetRarity}★ concluídas!`, 'success');
    openCombineModal({
      batchResults: res.results,
      batchTitle: `Forja ${res.sourceRarity}★ → ${res.targetRarity}★ (${res.count} cartas geradas!)`,
    });
  };

  document.getElementById('btn-comb-all-cascade').onclick = () => {
    const res = combineAllCascade(state);
    if (!res.ok) {
      showToast(res.reason, 'error');
      return;
    }
    combineSlots = [];
    const maxR = Math.max(...res.results.map(x => x.char.rarity));
    sfx.summonReveal(maxR);
    updateHUD();
    showToast(`${res.totalCombines} combinações em cascata concluídas (até 5★)!`, 'success');
    openCombineModal({
      batchResults: res.results,
      batchTitle: `Forja Total (1★ a 4★): ${res.totalCombines} cartas geradas!`,
    });
  };

  document.getElementById('btn-comb-execute').onclick = () => {
    const res = combineSelectedCards(state, combineRarity, combineSlots);
    if (!res.ok) {
      showToast(res.reason, 'error');
      return;
    }
    combineSlots = [];
    if (res.char.rarity >= 6 && res.char.voice) {
      sfx.playVoice(res.char.voice);
    } else {
      sfx.summonReveal(res.char.rarity);
    }
    updateHUD();
    showToast(`Você forjou ${res.char.name} (${res.char.rarity}★)!`);
    openCombineModal(res);
  };
}

function openCharModal(charId) {
  const c = CHAR_MAP[charId];
  const entry = state.owned[charId];
  if (!c || !entry) return;
  const stats = getCharStats(charId, entry);
  const el = ELEMENTS[c.element];
  const rar = RARITIES[c.rarity];
  const inTeam = state.team.includes(charId);
  const guardBuilding = getGuardianBuildingForChar(state, charId);
  const guardInfo = guardBuilding ? getHeroGuardianPowerForBuilding(state, charId, guardBuilding) : null;
  const isFeatured = state.featuredId === charId;
  const lvCost = getLevelUpCost(entry.level, c.rarity);
  const canFuse = entry.count >= 2;
  const skillMult = c.skillMult ?? 1.4;
  const skillDmg = Math.round(stats.atk * skillMult);
  const skillPct = Math.round(skillMult * 100);

  openModal(`
    <div class="modal-box">
      <button class="modal-close" id="close-char">✕</button>
      <div class="char-detail-head">
        <div class="char-detail-portrait rarity-${c.rarity}" id="btn-expand-art" title="Clique para ver a arte inteira">
          <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.32)}" /></div>
          <span class="zoom-hint">${ICONS.expand}</span>
        </div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:11px;font-weight:800;color:${rar.color};">${rar.name.toUpperCase()} (${rar.short}) • ${elIcon(c.element)} ${el.name}</div>
          <h3 style="font-size:18px;margin:2px 0;">${c.name}</h3>
          <div style="font-size:12px;color:#cbd5e1;">${c.title}</div>
          <div style="color:#fde047;font-size:13px;margin-top:2px;">${starsStr(c.rarity)} ${entry.awake > 0 ? `<span style="color:#c084fc;font-weight:900;">+${entry.awake}</span>` : ''}</div>
          <div style="font-size:11px;color:#94a3b8;margin-top:3px;">Cópias: <strong style="color:#fff;">x${entry.count}</strong> • Nível <strong style="color:#fde047;">${entry.level}</strong> <span style="color:#4ade80;font-weight:700;">(+${stats.growthPct}%/nv)</span></div>
          ${guardBuilding ? `<div style="margin-top:4px;font-size:10px;font-weight:900;color:#fbbf24;">Guardando ${guardBuilding.name} (+${guardInfo.totalPct}%) • Fora do combate</div>` : ''}
        </div>
      </div>

      <div class="skill-card" style="--el-color:${el.color};">
        <div class="skill-card-top">
          <div class="skill-card-title">${elIcon(c.element)} ${c.skill}</div>
          <span class="skill-tag-pill">${c.skillTag || 'Skill Elemental'}</span>
          <span class="skill-tag-pill" style="background:rgba(56,189,248,0.16);border-color:rgba(56,189,248,0.45);color:#7dd3fc;">CD: ${getCharCooldown(c)}t</span>
        </div>
        <div class="skill-dmg-banner">
          <span class="skill-dmg-label">${skillMult > 0 ? `Dano da Skill (${el.name})` : `Ação Tática (${el.name})`}</span>
          <div>
            ${skillMult > 0
              ? `<span class="skill-dmg-value">${fmt(skillDmg)}</span> <span class="skill-dmg-mult">(${skillPct}% ATK)</span>`
              : `<span class="skill-dmg-value" style="font-size:13px;color:#38bdf8;">Suporte / Defesa</span> <span class="skill-dmg-mult">(Sem Dano)</span>`
            }
          </div>
        </div>
        <div class="skill-desc-text">${c.skillDesc || 'Ataque elemental concentrado contra o inimigo.'}</div>
        <div class="skill-quote-text">"${c.quote}"</div>
      </div>

      ${c.mythicPassive ? `
        <div style="background:linear-gradient(135deg,rgba(244,114,182,0.18),rgba(250,204,21,0.14),rgba(15,23,42,0.95));border:1.5px solid rgba(250,204,21,0.65);border-radius:14px;padding:10px 11px;margin:8px 0;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:6px;">
            <span style="font-size:10px;font-weight:900;letter-spacing:0.6px;color:#fde047;text-transform:uppercase;">Passiva Mítica 6★</span>
            <span style="font-size:11px;font-weight:900;color:#f472b6;">${c.mythicPassive.name}</span>
          </div>
          <div style="font-size:11px;color:#f8fafc;line-height:1.45;">${c.mythicPassive.desc}</div>
        </div>
      ` : ''}

      <div class="char-stats-grid">
        <div class="stat-box"><span>${ICONS.sword} Ataque</span><strong>${fmt(stats.atk)}</strong></div>
        <div class="stat-box"><span>${ICONS.shield} Defesa</span><strong>${fmt(stats.def)}</strong></div>
        <div class="stat-box"><span>${ICONS.heart} Vida (HP)</span><strong>${fmt(stats.hp)}</strong></div>
        <div class="stat-box"><span>${ICONS.fire} Poder</span><strong style="color:#fb923c;">${fmt(stats.power)}</strong></div>
      </div>

      <!-- MULTI-LEVEL UPGRADE PANEL -->
      <div style="background:#0f172a;border:1.5px solid #334155;border-radius:14px;padding:10px;margin:10px 0;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-size:11px;font-weight:900;color:#fde047;">Evoluir Nível</span>
          <span id="up-level-preview" style="font-size:11px;font-weight:800;color:#cbd5e1;">Nv.${entry.level} → Nv.${entry.level + 1}</span>
        </div>

        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-bottom:8px;">
          <button type="button" class="filter-pill active" data-up-preset="1" style="justify-content:center;padding:5px 0;">+1x</button>
          <button type="button" class="filter-pill" data-up-preset="10" style="justify-content:center;padding:5px 0;">+10x</button>
          <button type="button" class="filter-pill" data-up-preset="20" style="justify-content:center;padding:5px 0;">+20x</button>
          <button type="button" class="filter-pill" data-up-preset="max" style="justify-content:center;padding:5px 0;">MAX</button>
        </div>

        <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
          <span style="font-size:11px;color:#94a3b8;font-weight:700;">Qtd:</span>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-up-minus" style="padding:4px 10px;font-size:14px;font-weight:900;">-</button>
          <input type="number" id="input-up-count" min="1" max="500" value="1"
            style="width:68px;text-align:center;background:#020617;border:1px solid #475569;border-radius:8px;color:#fff;padding:5px 6px;font-size:13px;font-weight:900;" />
          <button type="button" class="btn btn-ghost btn-sm" id="btn-up-plus" style="padding:4px 10px;font-size:14px;font-weight:900;">+</button>
          <span id="up-power-gain" style="margin-left:auto;font-size:11px;font-weight:800;color:#4ade80;"></span>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;background:#020617;border-radius:9px;padding:7px 9px;margin-bottom:8px;font-size:11px;">
          <div>
            <div style="color:#94a3b8;">Custo total: <strong id="up-cost-val" style="color:#fde047;">${fmt(lvCost)}G</strong></div>
            <div style="color:#94a3b8;">Seu Ouro: <strong style="color:#e2e8f0;">${fmt(state.gold)}G</strong></div>
          </div>
          <div id="up-afford-badge" style="font-size:11px;font-weight:900;text-align:right;"></div>
        </div>

        <button class="btn btn-gold" id="btn-level-up" style="width:100%;padding:9px;font-size:13px;">
          Evoluir +1 Nível (${fmt(lvCost)}G)
        </button>
      </div>

      <div class="detail-actions">
        <button class="btn ${inTeam ? 'btn-danger' : guardBuilding ? 'btn-gold' : 'btn-green'}" id="btn-toggle-team">
          ${inTeam ? 'Remover do Time' : guardBuilding ? 'Retirar da Guarda' : 'Equipar no Time'}
        </button>
        <button class="btn btn-ghost" id="btn-set-featured" ${isFeatured ? 'disabled' : ''}>
          ${isFeatured ? 'Em Destaque' : 'Destacar na Home'}
        </button>
        <button class="btn btn-purple" id="btn-awaken" ${canFuse ? '' : 'disabled'}>
          Fundir Cópia (${entry.count >= 2 ? 'x1 disponível' : 'Precisa x2'})
        </button>
        <button class="btn btn-primary" id="btn-transfer-lv">
          Herdar Nível (70%)
        </button>
      </div>
    </div>
  `);

  document.getElementById('close-char').onclick = closeModal;
  document.getElementById('btn-expand-art').onclick = () => openFullArtLightbox(charId);

  let upMode = '1'; // '1' | '10' | '20' | 'max' | 'custom'
  let upCount = 1;

  const inputUp = document.getElementById('input-up-count');
  const btnLevelUp = document.getElementById('btn-level-up');
  const previewLvEl = document.getElementById('up-level-preview');
  const powerGainEl = document.getElementById('up-power-gain');
  const costValEl = document.getElementById('up-cost-val');
  const affordEl = document.getElementById('up-afford-badge');
  const presetBtns = Array.from(modalRoot.querySelectorAll('[data-up-preset]'));

  const levelDiscountPct = getCitadelBonuses(state).levelCostDiscountPct;
  const syncUpgradePanel = () => {
    let targetLevels = upCount;
    let totalCost = 0;
    let canAfford = false;

    if (upMode === 'max') {
      const maxInfo = getMaxAffordableLevels(entry.level, c.rarity, state.gold, 500, levelDiscountPct);
      targetLevels = maxInfo.levels;
      totalCost = maxInfo.totalCost;
      canAfford = maxInfo.levels >= 1;
      if (inputUp) inputUp.value = Math.max(1, targetLevels);
    } else {
      targetLevels = Math.max(1, Math.min(500, Math.floor(Number(upCount) || 1)));
      upCount = targetLevels;
      totalCost = getMultiLevelUpCost(entry.level, c.rarity, targetLevels, levelDiscountPct);
      canAfford = state.gold >= totalCost;
      if (inputUp && document.activeElement !== inputUp) inputUp.value = targetLevels;
    }

    const displayLevels = Math.max(1, targetLevels);
    const nextStats = getCharStats(charId, { ...entry, level: entry.level + displayLevels });
    const powerGain = Math.max(0, nextStats.power - stats.power);

    presetBtns.forEach(b => b.classList.toggle('active', b.dataset.upPreset === upMode));
    if (previewLvEl) {
      previewLvEl.textContent = upMode === 'max' && targetLevels === 0
        ? `Nv.${entry.level} (Ouro insuficiente para +1)`
        : `Nv.${entry.level} → Nv.${entry.level + displayLevels}`;
    }
    if (powerGainEl) powerGainEl.textContent = `+${fmt(powerGain)} Poder`;
    if (costValEl) costValEl.textContent = `${fmt(totalCost)}G`;

    if (affordEl) {
      if (canAfford) {
        const left = state.gold - totalCost;
        affordEl.innerHTML = `<span style="color:#4ade80;">Tem Ouro!</span><div style="font-size:10px;color:#94a3b8;font-weight:700;">Sobra ${fmt(left)}G</div>`;
      } else {
        const missing = Math.max(1, totalCost - state.gold);
        affordEl.innerHTML = `<span style="color:#fb7185;">Ouro insuficiente</span><div style="font-size:10px;color:#fda4af;font-weight:700;">Falta ${fmt(missing)}G</div>`;
      }
    }

    if (btnLevelUp) {
      btnLevelUp.disabled = !canAfford;
      btnLevelUp.textContent = canAfford
        ? `Evoluir +${displayLevels} ${displayLevels === 1 ? 'Nível' : 'Níveis'} (${fmt(totalCost)}G)`
        : `Falta ${fmt(Math.max(1, totalCost - state.gold))}G para +${displayLevels}`;
    }
  };

  presetBtns.forEach(btn => {
    btn.onclick = () => {
      sfx.click();
      upMode = btn.dataset.upPreset;
      if (upMode !== 'max') upCount = Number(upMode);
      syncUpgradePanel();
    };
  });

  document.getElementById('btn-up-minus').onclick = () => {
    sfx.click();
    const cur = upMode === 'max' ? Math.max(1, Number(inputUp.value) || 1) : upCount;
    upCount = Math.max(1, cur - 1);
    upMode = [1, 10, 20].includes(upCount) ? String(upCount) : 'custom';
    syncUpgradePanel();
  };

  document.getElementById('btn-up-plus').onclick = () => {
    sfx.click();
    const cur = upMode === 'max' ? Math.max(1, Number(inputUp.value) || 1) : upCount;
    upCount = Math.min(500, cur + 1);
    upMode = [1, 10, 20].includes(upCount) ? String(upCount) : 'custom';
    syncUpgradePanel();
  };

  inputUp.addEventListener('input', () => {
    const val = Math.max(1, Math.min(500, Math.floor(Number(inputUp.value) || 1)));
    upCount = val;
    upMode = [1, 10, 20].includes(val) ? String(val) : 'custom';
    syncUpgradePanel();
  });

  syncUpgradePanel();

  document.getElementById('btn-toggle-team').onclick = () => {
    if (guardBuilding) {
      const r = assignBuildingGuardian(state, guardBuilding.id, null);
      if (r.ok) {
        sfx.click();
        showToast(`${c.name} saiu da guarda de ${guardBuilding.name} e pode lutar novamente!`);
        updateHUD();
        renderScreen();
        openCharModal(charId);
      }
      return;
    }
    const res = toggleTeamMember(state, charId);
    if (!res.ok && res.reason) showToast(res.reason, 'error');
    else {
      sfx.click();
      updateHUD();
      renderScreen();
      openCharModal(charId);
    }
  };

  document.getElementById('btn-set-featured').onclick = () => {
    state.featuredId = charId;
    saveState(state);
    sfx.click();
    showToast(`${c.name} agora está em destaque na tela inicial!`);
    renderScreen();
    openCharModal(charId);
  };

  document.getElementById('btn-level-up').onclick = () => {
    const qty = upMode === 'max'
      ? getMaxAffordableLevels(entry.level, c.rarity, state.gold, 500, levelDiscountPct).levels
      : upCount;
    if (qty < 1) {
      showToast('Ouro insuficiente para evoluir!', 'error');
      return;
    }
    const res = levelUpChar(state, charId, qty);
    if (!res.ok) showToast(res.reason, 'error');
    else {
      sfx.upgrade();
      showToast(`${c.name} subiu +${res.gained} ${res.gained === 1 ? 'nível' : 'níveis'} (Nv.${res.newLevel})!`, 'success');
      updateHUD();
      renderScreen();
      openCharModal(charId);
    }
  };

  document.getElementById('btn-awaken').onclick = () => {
    const res = awakenChar(state, charId);
    if (!res.ok) showToast(res.reason);
    else {
      sfx.victory();
      showToast(`🔮 ${c.name} despertou para +${res.newAwake}! (+28% poder)`);
      updateHUD();
      renderScreen();
      openCharModal(charId);
    }
  };

  document.getElementById('btn-transfer-lv').onclick = () => {
    sfx.click();
    openLevelTransferModal(charId);
  };
}

function openLevelTransferModal(targetCharId) {
  const target = CHAR_MAP[targetCharId];
  const targetEntry = state.owned[targetCharId];
  if (!target || !targetEntry) return;

  const donors = Object.entries(state.owned || {})
    .filter(([id, e]) => id !== targetCharId && CHAR_MAP[id] && (e.level || 1) > 1)
    .map(([id, e]) => ({ id, c: CHAR_MAP[id], entry: e, prev: getLevelTransferPreview(state, id, targetCharId) }))
    .filter(item => item.prev && item.prev.ok)
    .sort((a, b) => (b.entry.level || 1) - (a.entry.level || 1));

  const pct = Math.round(LEVEL_TRANSFER_RATIO * 100);
  const donorsHtml = donors.length === 0
    ? `<div style="padding:20px 10px;text-align:center;color:#94a3b8;font-size:12px;line-height:1.5;">
         Nenhum personagem disponível com nível alto suficiente para elevar <strong>${target.name}</strong> (Nv.${targetEntry.level}) com taxa de ${pct}%.
       </div>`
    : donors.map(({ id, c, entry, prev }) => `
        <div style="display:flex;align-items:center;gap:9px;padding:9px 10px;border-radius:12px;background:#0f172a;border:1.5px solid #334155;margin-bottom:7px;">
          <div class="col-card rarity-${c.rarity}" style="width:46px;height:46px;border-radius:9px;flex-shrink:0;">
            <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
          </div>
          <div style="flex:1;min-width:0;">
            <div style="font-size:13px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${c.name} <span style="font-size:10px;color:#fde047;">${starsStr(c.rarity)}</span></div>
            <div style="font-size:11px;color:#cbd5e1;">Doador: <strong>Nv.${prev.donorLv} → Nv.1</strong></div>
            <div style="font-size:11px;color:#4ade80;font-weight:800;">${target.name}: Nv.${prev.targetLv} → Nv.${prev.inheritedLv} (+${prev.gained})</div>
          </div>
          <button class="btn ${prev.canAfford ? 'btn-gold' : 'btn-ghost'} btn-sm" data-donor-id="${id}" ${prev.canAfford ? '' : 'disabled'} style="white-space:nowrap;">
            ${fmt(prev.cost)}G
          </button>
        </div>
      `).join('');

  openModal(`
    <div class="modal-box" style="max-height:84vh;overflow-y:auto;">
      <button class="modal-close" id="close-transfer">✕</button>
      <h3 style="color:#fde047;margin-bottom:4px;">Herança de Nível (${pct}%)</h3>
      <div style="font-size:11px;color:#cbd5e1;line-height:1.45;margin-bottom:10px;">
        Transfira níveis de outro personagem para <strong style="color:#fff;">${target.name} (Nv.${targetEntry.level})</strong>.<br/>
        A conversão aproveita <strong style="color:#38bdf8;">${pct}%</strong> dos níveis ganhos (não é 1:1) e o doador retorna ao <strong>Nível 1</strong> (mantendo fusões e cópias).
      </div>
      <div style="font-size:11px;color:#94a3b8;margin-bottom:8px;">Seu Ouro atual: <strong style="color:#fde047;">${fmt(state.gold)}G</strong></div>
      <div>${donorsHtml}</div>
      <button class="btn btn-ghost btn-sm" id="btn-back-char" style="width:100%;margin-top:6px;">Voltar para ${target.name}</button>
    </div>
  `);

  document.getElementById('close-transfer').onclick = closeModal;
  document.getElementById('btn-back-char').onclick = () => openCharModal(targetCharId);
  modalRoot.querySelectorAll('[data-donor-id]').forEach(btn => {
    btn.onclick = () => {
      const donorId = btn.dataset.donorId;
      const dName = CHAR_MAP[donorId]?.name || donorId;
      const prev = getLevelTransferPreview(state, donorId, targetCharId);
      if (!prev || !prev.ok) return;
      if (!confirm(`Transferir nível de ${dName} (Nv.${prev.donorLv} → Nv.1) para ${target.name} (Nv.${prev.targetLv} → Nv.${prev.inheritedLv}) por ${fmt(prev.cost)}G?`)) return;
      const res = transferCharLevel(state, donorId, targetCharId);
      if (!res.ok) {
        showToast(res.reason, 'error');
        return;
      }
      sfx.victory();
      showToast(`${res.targetName} herdou o Nível ${res.newLevel}! (${res.donorName} voltou ao Nv.1)`, 'success');
      updateHUD();
      renderScreen();
      openCharModal(targetCharId);
    };
  });
}

// ==========================================
// 4. BATTLE SCREEN & LIVE AUTO-BATTLE ARENA
// ==========================================
function renderBattle() {
  const myPower = getTeamPower(state);
  if (!isDifficultyUnlocked(state, activeDifficulty)) {
    activeDifficulty = 'normal';
  }
  const diffCfg = DIFFICULTY_MAP[activeDifficulty] || DIFFICULTY_MAP.normal;
  const diffCleared = getDiffClearedStages(state, activeDifficulty);
  const maxCleared = diffCleared.reduce((m, id) => Math.max(m, Number(id) || 0), 0);
  let diffMaxUnlocked = getDiffMaxUnlockedStage(state, activeDifficulty);
  if (maxCleared >= diffMaxUnlocked && maxCleared < STAGES.length) {
    diffMaxUnlocked = maxCleared + 1;
    if (activeDifficulty === 'normal') state.maxUnlockedStage = diffMaxUnlocked;
    else {
      if (!state.difficultyMaxUnlocked) state.difficultyMaxUnlocked = { hard: 1, nightmare: 1, abyssal: 1 };
      state.difficultyMaxUnlocked[activeDifficulty] = diffMaxUnlocked;
    }
    saveState(state);
  }
  const isChapUnlocked = ch => ch.unlocked && diffMaxUnlocked >= (ch.reqStage || 1);
  if (!isChapUnlocked(CHAPTERS.find(c => c.id === activeChapter) || CHAPTERS[0])) {
    activeChapter = 1;
  }
  const currentChap = CHAPTERS.find(c => c.id === activeChapter) || CHAPTERS[0];
  const isEmerald = currentChap.theme === 'emerald';
  const isCelestial = currentChap.theme === 'celestial';
  setVfxTheme(isCelestial ? 'celestial' : isEmerald ? 'emerald' : 'dark');
  const chapterStages = STAGES.filter(st => (st.chapter || 1) === activeChapter);

  const diffBarHtml = CAMPAIGN_DIFFICULTIES.map(d => {
    const canPick = isDifficultyUnlocked(state, d.id);
    const isAct = d.id === activeDifficulty;
    return `
      <button
        class="diff-pill ${isAct ? 'active' : ''} ${canPick ? '' : 'locked'}"
        style="--diff-color:${d.color};"
        data-diff-id="${d.id}"
        title="${canPick ? `${d.label} (${d.short})` : d.reqText}"
      >
        <span style="color:${isAct ? d.color : 'inherit'};">${d.label}${canPick ? '' : ' 🔒'}</span>
        <small>${d.short}</small>
      </button>
    `;
  }).join('');

  const chapterTabsHtml = CHAPTERS.map(ch => {
    const canOpen = isChapUnlocked(ch);
    const prevStage = STAGES.find(s => s.id === (ch.reqStage || 1) - 1);
    const lockMsg = ch.unlocked
      ? `Vença a fase ${prevStage ? prevStage.code : 'anterior'} (${diffCfg.label}) para desbloquear ${ch.title}`
      : `${ch.title} (Em breve)`;
    const themeTabCls = ch.theme === 'emerald' ? 'emerald-tab' : ch.theme === 'celestial' ? 'celestial-tab' : '';
    return `
      <button
        class="chapter-tab ${themeTabCls} ${ch.id === activeChapter ? 'active' : ''} ${canOpen ? '' : 'locked'}"
        data-chapter-id="${ch.id}"
        ${canOpen ? '' : 'disabled'}
        title="${canOpen ? ch.title : lockMsg}"
      >
        ${ch.label}${canOpen ? '' : ' 🔒'}
      </button>
    `;
  }).join('');

  const resets = state.prestigeResets || 0;
  const dmgBonusPct = resets * 25;
  const resetCost = getPrestigeResetCost(state);
  const hpRatePct = isCelestial ? 22 : isEmerald ? 20 : 18;
  const atkRatePct = isCelestial ? 28 : isEmerald ? 24 : 14;
  const abilityTextColor = isCelestial ? '#e9d5ff' : '#6ee7b7';
  const chapThemeCls = isCelestial ? 'celestial-theme' : isEmerald ? 'emerald-theme' : '';
  const chapLabelColor = isCelestial ? '#fef3c7' : isEmerald ? '#6ee7b7' : '#fde047';

  const stagesHtml = chapterStages.map(rawSt => {
    const st = getScaledStage(rawSt, state, activeDifficulty);
    const unlocked = st.id <= diffMaxUnlocked;
    const cleared = diffCleared.includes(st.id);
    const el = ELEMENTS[st.element];
    const scaledPower = st.power;
    const ratio = (myPower * getPrestigeDamageMult(state)) / scaledPower;
    const diffColor = ratio >= 1.05 ? '#4ade80' : ratio >= 0.75 ? '#facc15' : '#fb7185';
    const diffText = ratio >= 1.05 ? 'Favorável' : ratio >= 0.75 ? 'Equilibrado' : 'Difícil';

    return `
      <div class="stage-card ${st.isBoss ? 'boss-stage' : ''} ${unlocked ? '' : 'locked'}">
        <img class="stage-thumb" src="${st.img}" alt="${st.enemyName}" />
        <div class="stage-info">
          <div class="stage-top">
            <span class="stage-code">${st.code}</span>
            ${st.isBoss ? `<span class="boss-pill">${ICONS.boss} BOSS</span>` : ''}
            ${cleared ? '<span class="cleared-pill">✓ VENCIDA</span>' : ''}
            <span style="font-size:11px;">${elIcon(st.element)} ${el.name}</span>
          </div>
          <div class="stage-name">${st.enemyName}</div>
          ${st.bossAbility ? `<div style="font-size:10px;color:${abilityTextColor};font-weight:800;margin-bottom:2px;">Poder: ${st.bossAbility.name} (${st.bossAbility.desc})</div>` : ''}
          ${st.hasEnrage ? `<div style="font-size:10px;color:#fb7185;font-weight:800;margin-bottom:2px;">Abissal: Fúria (+20% ATK abaixo de 50% HP)</div>` : ''}
          <div class="stage-meta">
            Poder Inimigo: <strong style="color:${diffColor};">${fmt(scaledPower)} (${diffText})</strong>
          </div>
          <div class="stage-rewards">
            ${ICONS.gold} ${fmt(st.rewardGold)}G • ${ICONS.gem} ${st.rewardGems}${!cleared ? ` (+${st.firstClearGems} 1ª vez!)` : ''} • ${ICONS.energy}${st.energyCost}
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:stretch;min-width:68px;">
          <button class="btn ${st.isBoss ? 'btn-danger' : 'btn-primary'} btn-sm"
            data-stage-id="${st.id}" ${unlocked ? '' : 'disabled'}>
            ${unlocked ? 'Lutar' : '🔒'}
          </button>
          ${cleared ? `
            <div style="display:flex;gap:3px;">
              <button class="btn btn-gold btn-sm" data-qfarm-id="${st.id}" data-qfarm-n="5"
                title="Farm Rápido 5x (${st.energyCost * 5} Energia)"
                style="flex:1;padding:3px 4px;font-size:10px;">5x</button>
              <button class="btn btn-purple btn-sm" data-qfarm-id="${st.id}" data-qfarm-n="10"
                title="Farm Rápido 10x (${st.energyCost * 10} Energia)"
                style="flex:1;padding:3px 4px;font-size:10px;">10x</button>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');

  screenEl.innerHTML = `
    <div class="screen-pad ${chapThemeCls}">
      <div class="section-title">
        <h2>${ICONS.swords} Campanha &amp; Bosses</h2>
        <span style="font-size:12px;color:#fb923c;font-weight:800;">Seu Poder: ${fmt(myPower)}</span>
      </div>

      <div style="background:linear-gradient(135deg,rgba(147,51,234,0.22),rgba(15,23,42,0.92));border:1.5px solid rgba(192,132,252,0.45);border-radius:14px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;">
        <div style="font-size:11px;line-height:1.45;">
          <div style="font-weight:900;color:#e9d5ff;font-size:12px;">Renascimento #${resets} ${dmgBonusPct > 0 ? `<span style="color:#4ade80;">(+${dmgBonusPct}% Dano)</span>` : ''}</div>
          <div style="color:#cbd5e1;">${currentChap.label}: <strong style="color:#fb7185;">+${resets * hpRatePct}% HP / +${resets * atkRatePct}% ATK</strong> • Sem limite de nível!</div>
        </div>
        <button class="btn btn-purple btn-sm" id="btn-open-prestige" style="white-space:nowrap;">
          Resetar (${fmt(resetCost)} ${ICONS.gem})
        </button>
      </div>

      <div class="diff-bar">${diffBarHtml}</div>

      <div class="chapter-tabs">${chapterTabsHtml}</div>

      <div style="font-size:11px;color:#cbd5e1;display:flex;justify-content:space-between;align-items:center;">
        <span><strong style="color:${chapLabelColor};">${currentChap.label}:</strong> ${currentChap.title} <strong style="color:${diffCfg.color};">(${diffCfg.label})</strong></span>
        <span style="color:#94a3b8;">${currentChap.range || '1-1 até 1-10'}</span>
      </div>

      <div class="stage-list">${stagesHtml}</div>
    </div>
  `;

  document.getElementById('btn-open-prestige').onclick = openPrestigeModal;

  screenEl.querySelectorAll('[data-diff-id]').forEach(btn => {
    btn.onclick = () => {
      const dId = btn.dataset.diffId;
      if (!isDifficultyUnlocked(state, dId)) {
        const cfg = DIFFICULTY_MAP[dId];
        showToast(cfg?.reqText || 'Dificuldade bloqueada.', 'error');
        return;
      }
      activeDifficulty = dId;
      sfx.click();
      renderBattle();
    };
  });

  screenEl.querySelectorAll('[data-chapter-id]').forEach(btn => {
    btn.onclick = () => {
      activeChapter = Number(btn.dataset.chapterId);
      sfx.click();
      renderBattle();
    };
  });

  screenEl.querySelectorAll('[data-stage-id]').forEach(btn => {
    btn.onclick = () => startAutoBattle(Number(btn.dataset.stageId), false, null, activeDifficulty);
  });

  screenEl.querySelectorAll('[data-qfarm-id]').forEach(btn => {
    btn.onclick = () => {
      const stId = Number(btn.dataset.qfarmId);
      const times = Number(btn.dataset.qfarmN) || 5;
      const res = quickFarmStage(state, stId, times, activeDifficulty);
      if (!res.ok) {
        if (res.needEnergy) openEnergyRefillModal(res.reason);
        else showToast(res.reason, 'error');
        return;
      }
      sfx.victory();
      updateHUD();
      renderBattle();
      showToast(
        res.leveledUp
          ? `Farm ${res.times}x (${res.stageCode} ${diffCfg.label}): Nível ${state.level}! +${fmt(res.goldEarned)}G, +${fmt(res.gemsEarned)} Diamantes e +20 Energia!`
          : `Farm ${res.times}x (${res.stageCode} ${diffCfg.label}): +${fmt(res.goldEarned)}G, +${fmt(res.gemsEarned)} Diamantes e +${fmt(res.xpEarned)} XP!`,
        'success'
      );
    };
  });
}

function openPrestigeModal() {
  const resets = state.prestigeResets || 0;
  const cost = getPrestigeResetCost(state);
  const nextBonus = (resets + 1) * 25;
  const canAfford = (state.gems || 0) >= cost;
  sfx.click();

  openModal(`
    <div class="modal-box">
      <button class="modal-close" id="close-prestige">✕</button>
      <h3 style="color:#e9d5ff;font-size:18px;margin-bottom:6px;">🔄 Renascimento (Prestige #${resets + 1})</h3>
      <p style="font-size:12px;color:#cbd5e1;line-height:1.5;margin-bottom:10px;">
        Recomece a campanha mais forte! Você ganha um <strong style="color:#4ade80;">buff permanente de +25% de Dano</strong> (total após reset: <strong style="color:#4ade80;">+${nextBonus}% Dano</strong>), enquanto os monstros da aba Batalha ficam levemente mais fortes (+18% HP / +14% ATK).
      </p>
      <div style="background:#0f172a;border:1px solid #334155;border-radius:12px;padding:10px;font-size:12px;line-height:1.7;margin-bottom:12px;">
        <div style="color:#4ade80;font-weight:800;">✅ O que PERMANECE salvo:</div>
        <div style="color:#cbd5e1;">• Renda Passiva (nível de todos os Prédios + ouro/gemas acumulados)</div>
        <div style="color:#cbd5e1;">• Estado atual do Underworld Boss (Nível ${state.underworldBoss?.level || 1})</div>
        <div style="color:#cbd5e1;">• Todas as suas personagens, cópias, fusões e diamantes restantes</div>
        <div style="color:#fb7185;font-weight:800;margin-top:6px;">O que RESETA:</div>
        <div style="color:#cbd5e1;">• Campanha volta para 1-1 em todas as dificuldades (Normal, Difícil, Pesadelo e Abissal, com bônus de 1ª vitória renovado!)</div>
        <div style="color:#cbd5e1;">• Nível da conta e das personagens volta ao Nv. 1 (sem level cap!)</div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button class="btn btn-ghost" id="btn-prestige-cancel">Cancelar</button>
        <button class="btn btn-purple" id="btn-prestige-confirm" ${canAfford ? '' : 'disabled'}>
          💎 Renascer (${fmt(cost)})
        </button>
      </div>
    </div>
  `);

  document.getElementById('close-prestige').onclick = closeModal;
  document.getElementById('btn-prestige-cancel').onclick = closeModal;
  document.getElementById('btn-prestige-confirm').onclick = () => {
    const res = performPrestigeReset(state);
    if (!res.ok) {
      showToast(res.reason, 'error');
      return;
    }
    activeChapter = 1;
    sfx.victory();
    closeModal();
    updateHUD();
    showToast(`🔄 Renascimento #${res.resets}! Buff permanente: +${res.dmgBonusPct}% Dano!`, 'success');
    renderScreen();
  };
}

// ==========================================
// 4B. UNDERWORLD BOSS & WORLD BOSS CO-OP SCREEN
// ==========================================
function renderUnderworld(forceWorldReload = false) {
  const subTabsHtml = `
    <div class="banner-tabs" style="margin-bottom:10px;">
      <button class="banner-tab ${underworldSubTab === 'vaelor' ? 'active' : ''}" data-uw-tab="vaelor">${ICONS.boss} Vaelor (Solo)</button>
      <button class="banner-tab ${underworldSubTab === 'world' ? 'active' : ''}" data-uw-tab="world">${ICONS.star} Chefe Mundial (Co-op)</button>
    </div>
  `;

  if (underworldSubTab === 'world') {
    setVfxTheme('celestial');
    renderWorldBossHub(subTabsHtml, forceWorldReload);
    return;
  }

  setVfxTheme('underworld');
  const boss = getUnderworldBossState(state);
  const el = ELEMENTS[boss.element];
  const weakEl = ELEMENTS[boss.weakTo] || ELEMENTS.light;
  const myPower = getTeamPower(state);
  const dmgBonusPct = (state.prestigeResets || 0) * 25;
  const bossImg = resolveAsset(boss.img);

  const mechanicsHtml = [
    `<div style="font-size:10px;color:#cbd5e1;"><strong style="color:#4ade80;">Fenda Elemental:</strong> heróis de <strong style="color:${weakEl.color};">${weakEl.name}</strong> causam +25% de dano extra</div>`,
    `<div style="font-size:10px;color:#cbd5e1;"><strong style="color:#22d3ee;">Modo Fúria:</strong> abaixo de 50% HP, Vaelor desperta +20% ATK</div>`,
    `<div style="font-size:10px;color:#cbd5e1;"><strong style="color:#a5b4fc;">Maldição do Abismo:</strong> 1% de chance por duelo de silenciar 1 aliado pela luta inteira</div>`,
    boss.isMilestone
      ? `<div style="font-size:10px;color:#fde047;"><strong>Marco Supremo (Nv.${boss.level}):</strong> golpe em área a cada 3 rodadas e 2.5x Diamantes!</div>`
      : `<div style="font-size:10px;color:#94a3b8;">Próximo Marco Supremo (2.5x Diamantes): <strong>Nível ${Math.ceil(boss.level / 5) * 5}</strong></div>`,
    boss.hasAbyssDrain
      ? `<div style="font-size:10px;color:#7dd3fc;"><strong>Dreno Abissal (Nv.10+):</strong> ataques do chefe curam 8% do dano causado</div>`
      : '',
  ].filter(Boolean).join('');

  screenEl.innerHTML = `
    <div class="screen-pad">
      <div class="section-title">
        <h2>${ICONS.boss} Submundo &amp; Chefes</h2>
        <span style="font-size:12px;color:#38bdf8;font-weight:800;">Derrotas: ${boss.kills}</span>
      </div>

      ${subTabsHtml}

      <div style="background:linear-gradient(180deg,rgba(14,116,144,0.40) 0%,rgba(15,23,42,0.96) 100%);border:2px solid ${boss.isMilestone ? '#facc15' : '#22d3ee'};border-radius:18px;overflow:hidden;box-shadow:0 0 26px ${boss.isMilestone ? 'rgba(250,204,21,0.35)' : 'rgba(34,211,238,0.28)'};">
        <div style="position:relative;aspect-ratio:16/11;overflow:hidden;background:#020617;">
          <img src="${bossImg}" alt="${boss.name}" style="width:100%;height:100%;object-fit:cover;object-position:50% 25%;" />
          <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(2,6,23,0.1) 35%,rgba(15,23,42,0.96) 100%);"></div>
          <div style="position:absolute;top:10px;left:10px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
            <span style="background:linear-gradient(135deg,#0284c7,#4f46e5);color:#fff;font-size:11px;font-weight:900;padding:3px 9px;border-radius:99px;">NÍVEL ${boss.level}</span>
            <span style="background:rgba(15,23,42,0.88);border:1px solid ${el.color};color:${el.color};font-size:11px;font-weight:800;padding:3px 9px;border-radius:99px;">${elIcon(boss.element)} ${el.name}</span>
            ${boss.isMilestone ? `<span style="background:linear-gradient(135deg,#eab308,#f97316);color:#0f172a;font-size:10px;font-weight:900;padding:3px 9px;border-radius:99px;">MARCO 2.5x DIAMANTES</span>` : ''}
          </div>
          <div style="position:absolute;bottom:10px;left:12px;right:12px;">
            <div style="font-size:18px;font-weight:900;color:#fff;text-shadow:0 2px 8px #000;">${boss.name}</div>
            <div style="font-size:11px;color:#7dd3fc;font-style:italic;margin-top:2px;">"${boss.adaptation}"</div>
          </div>
        </div>

        <div style="padding:12px;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
            <div style="background:#0f172a;border:1px solid rgba(56,189,248,0.35);border-radius:10px;padding:8px;text-align:center;">
              <div style="font-size:10px;color:#94a3b8;font-weight:700;">HP DO CHEFE</div>
              <div style="font-size:15px;font-weight:900;color:#38bdf8;">${fmt(boss.hp)}</div>
            </div>
            <div style="background:#0f172a;border:1px solid rgba(129,140,248,0.35);border-radius:10px;padding:8px;text-align:center;">
              <div style="font-size:10px;color:#94a3b8;font-weight:700;">ATAQUE DO CHEFE</div>
              <div style="font-size:15px;font-weight:900;color:#a5b4fc;">${fmt(boss.atk)}</div>
            </div>
          </div>

          <div style="background:#0f172a;border:1px solid rgba(56,189,248,0.28);border-radius:12px;padding:10px;margin-bottom:10px;display:flex;flex-direction:column;gap:4px;">
            <div style="font-size:11px;font-weight:900;color:#7dd3fc;margin-bottom:2px;">Mecânicas do Abismo</div>
            ${mechanicsHtml}
          </div>

          <div style="background:#0f172a;border:1px solid #334155;border-radius:12px;padding:10px;margin-bottom:12px;">
            <div style="font-size:11px;font-weight:800;color:#fde047;margin-bottom:6px;">Recompensas por Vitória (Nv. ${boss.level})</div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;font-size:12px;font-weight:800;">
              <span style="color:#facc15;">${ICONS.energy} +${boss.rewardEnergy} Energia</span>
              <span style="color:#4ade80;">${ICONS.gold} +${fmt(boss.rewardGold)}G</span>
              <span style="color:#38bdf8;">${ICONS.gem} +${fmt(boss.rewardGems)}</span>
              <span style="color:#cbd5e1;">${ICONS.star} +${fmt(boss.rewardXp)} XP</span>
            </div>
          </div>

          <button class="btn btn-primary" id="btn-fight-underworld" style="width:100%;padding:12px;font-size:14px;">
            Desafiar Vaelor (${boss.energyCost} ${ICONS.energy})
          </button>

          <button class="btn btn-gold" id="btn-open-boss-wager" style="width:100%;padding:11px;font-size:13px;margin-top:8px;">
            Contrato de Aposta (Alto Risco)
          </button>

          <div style="margin-top:10px;font-size:11px;color:#94a3b8;text-align:center;line-height:1.45;">
            A cada vitória, Vaelor desperta mais forte e adapta seu elemento.<br/>
            <strong style="color:#7dd3fc;">Progresso mantido após Renascimento!</strong>
            ${dmgBonusPct > 0 ? `<br/><span style="color:#4ade80;font-weight:800;">Buff de Renascimento ativo: +${dmgBonusPct}% Dano!</span>` : ''}
          </div>
        </div>
      </div>

      <div style="margin-top:10px;text-align:center;font-size:12px;color:#cbd5e1;">
        Poder da sua Equipe: <strong style="color:#fb923c;">${fmt(myPower)}</strong>
      </div>
    </div>
  `;

  screenEl.querySelectorAll('[data-uw-tab]').forEach(btn => {
    btn.onclick = () => {
      underworldSubTab = btn.dataset.uwTab;
      sfx.click();
      renderUnderworld(true);
    };
  });

  document.getElementById('btn-fight-underworld').onclick = () => startAutoBattle(null, true);
  document.getElementById('btn-open-boss-wager').onclick = () => {
    sfx.click();
    openBossWagerModal();
  };
}

async function renderWorldBossHub(subTabsHtml, forceReload = false) {
  const bindTabs = () => {
    screenEl.querySelectorAll('[data-uw-tab]').forEach(btn => {
      btn.onclick = () => {
        underworldSubTab = btn.dataset.uwTab;
        sfx.click();
        renderUnderworld(true);
      };
    });
  };

  if (!isCloudConfigured()) {
    screenEl.innerHTML = `
      <div class="screen-pad">
        <div class="section-title"><h2>${ICONS.star} Chefe Mundial</h2></div>
        ${subTabsHtml}
        <div style="padding:18px;border-radius:14px;background:#0f172a;border:1px solid #334155;text-align:center;color:#94a3b8;font-size:12px;">
          Conecte o Supabase para participar do Chefe Mundial Cooperativo.
        </div>
      </div>
    `;
    bindTabs();
    return;
  }

  if (!worldBossCache || forceReload) {
    screenEl.innerHTML = `
      <div class="screen-pad">
        <div class="section-title"><h2>${ICONS.star} Chefe Mundial</h2></div>
        ${subTabsHtml}
        <div style="padding:28px;text-align:center;color:#94a3b8;font-size:12px;">Sincronizando Chefe Mundial do servidor...</div>
      </div>
    `;
    bindTabs();
    const res = await fetchWorldBossHub(state.sessionToken);
    if (!res.ok) {
      screenEl.innerHTML = `
        <div class="screen-pad">
          <div class="section-title"><h2>${ICONS.star} Chefe Mundial</h2></div>
          ${subTabsHtml}
          <div style="padding:18px;border-radius:14px;background:#0f172a;border:1px solid #fb7185;color:#fda4af;text-align:center;font-size:12px;">
            ${escHtml(res.error || 'Erro ao carregar Chefe Mundial. Rode o novo supabase_setup.sql no Supabase.')}
            <div style="margin-top:10px;"><button class="btn btn-ghost btn-sm" id="btn-wb-retry">Tentar novamente</button></div>
          </div>
        </div>
      `;
      bindTabs();
      document.getElementById('btn-wb-retry').onclick = () => renderUnderworld(true);
      return;
    }
    worldBossCache = res;
  }

  const ev = worldBossCache.event;
  const me = worldBossCache.me;
  const top10 = worldBossCache.top10 || [];
  const bossImg = resolveAsset(WORLD_BOSS_META.img);
  const hpLeftPct = ev.max_hp > 0 ? Math.max(0, Math.min(100, Math.round((ev.current_hp / ev.max_hp) * 100))) : 0;
  const countdownTxt = ev.is_ended
    ? 'EVENTO ENCERRADO'
    : `Encerra em ${formatCountdown(ev.ends_at, ev.server_now)}`;
  const canAttack = !ev.is_ended && (me.attacks_left || 0) > 0;

  const milestonesHtml = WORLD_BOSS_META.milestones.map(ms => {
    const claimed = (me.claimed_milestones || []).includes(ms.pct);
    const reached = (ev.kills > 0) || ((ev.progress_pct || 0) >= ms.pct);
    const canClaim = reached && me.participated && !claimed;
    return `
      <div style="background:#0f172a;border:1px solid ${claimed ? '#334155' : canClaim ? '#facc15' : reached ? '#4ade8055' : '#1e293b'};border-radius:11px;padding:8px 6px;text-align:center;display:flex;flex-direction:column;gap:3px;">
        <div style="font-size:11px;font-weight:900;color:${claimed ? '#64748b' : '#fde047'};">Meta ${ms.pct}%</div>
        <div style="font-size:10px;color:#7dd3fc;font-weight:800;">+${fmt(ms.gems)} 💎</div>
        <div style="font-size:9px;color:#4ade80;font-weight:700;">+${fmt(ms.gold)}G</div>
        <button class="btn ${canClaim ? 'btn-gold' : 'btn-ghost'} btn-sm" data-wb-claim="${ms.pct}"
          style="margin-top:3px;padding:4px 4px;font-size:10px;" ${canClaim ? '' : 'disabled'}>
          ${claimed ? 'Resgatado' : canClaim ? 'Resgatar' : reached ? 'Ataque 1x' : 'Bloqueado'}
        </button>
      </div>
    `;
  }).join('');

  const top10Html = top10.length === 0
    ? `<div style="padding:14px;text-align:center;color:#94a3b8;font-size:11px;">Nenhum ataque registrado ainda. Seja o primeiro a desafiar Astralys!</div>`
    : top10.map(row => {
      const rColor = row.rank === 1 ? '#fde047' : row.rank === 2 ? '#e2e8f0' : row.rank === 3 ? '#fb923c' : '#94a3b8';
      return `
        <div style="display:grid;grid-template-columns:28px 1fr auto;align-items:center;gap:8px;padding:7px 9px;border-radius:10px;background:${row.is_me ? 'rgba(168,85,247,0.22)' : '#0f172a'};border:1px solid ${row.is_me ? '#c084fc' : row.rank <= 3 ? rColor + '55' : '#1e293b'};margin-bottom:5px;">
          <div style="font-size:12px;font-weight:900;color:${rColor};text-align:center;">#${row.rank}</div>
          <div style="min-width:0;">
            <div style="font-size:12px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(row.player_name)} ${row.is_me ? '<span style="color:#e9d5ff;font-size:10px;">(Você)</span>' : ''}</div>
            <div style="font-size:10px;color:#94a3b8;">Melhor ataque: ${fmt(row.best_hit)}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:12px;font-weight:900;color:#fde047;">${fmt(row.total_damage)}</div>
            <div style="font-size:9px;color:#94a3b8;">DANO TOTAL</div>
          </div>
        </div>
      `;
    }).join('');

  screenEl.innerHTML = `
    <div class="screen-pad">
      <div class="section-title">
        <h2>${ICONS.star} Chefe Mundial (Co-op)</h2>
        <button class="btn btn-ghost btn-sm" id="btn-wb-refresh" style="padding:4px 8px;font-size:10px;">Atualizar</button>
      </div>

      ${subTabsHtml}

      <div style="background:linear-gradient(180deg,rgba(88,28,135,0.45) 0%,rgba(15,23,42,0.97) 100%);border:2px solid ${ev.is_ended ? '#64748b' : '#fef08a'};border-radius:18px;overflow:hidden;box-shadow:0 0 28px rgba(168,85,247,0.35);margin-bottom:12px;">
        <div style="position:relative;aspect-ratio:16/11;overflow:hidden;background:#020617;">
          <img src="${bossImg}" alt="${WORLD_BOSS_META.name}" style="width:100%;height:100%;object-fit:cover;object-position:50% 25%;" />
          <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(2,6,23,0.12) 32%,rgba(15,23,42,0.97) 100%);"></div>
          <div style="position:absolute;top:10px;left:10px;right:10px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;align-items:center;">
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <span style="background:linear-gradient(135deg,#7c3aed,#c084fc);color:#fff;font-size:10px;font-weight:900;padding:3px 8px;border-radius:99px;">TIER ${ev.boss_tier}</span>
              <span style="background:rgba(15,23,42,0.88);border:1px solid #facc15;color:#fde047;font-size:10px;font-weight:800;padding:3px 8px;border-radius:99px;">Abates: ${ev.kills}</span>
            </div>
            <span style="background:${ev.is_ended ? 'rgba(225,29,72,0.85)' : 'rgba(15,23,42,0.9)'};border:1px solid ${ev.is_ended ? '#fda4af' : '#fef08a'};color:${ev.is_ended ? '#fff' : '#fef08a'};font-size:10px;font-weight:900;padding:3px 8px;border-radius:99px;">${countdownTxt}</span>
          </div>
          <div style="position:absolute;bottom:10px;left:12px;right:12px;">
            <div style="font-size:18px;font-weight:900;color:#fff;text-shadow:0 2px 10px #000;">${WORLD_BOSS_META.name}</div>
            <div style="font-size:11px;color:#e9d5ff;">${WORLD_BOSS_META.title} • HP compartilhado por todo o servidor</div>
          </div>
        </div>

        <div style="padding:12px;">
          <div style="margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:800;margin-bottom:4px;">
              <span style="color:#e9d5ff;">HP Global (Tier ${ev.boss_tier})</span>
              <span style="color:#fef08a;">${fmt(ev.current_hp)} / ${fmt(ev.max_hp)} (${hpLeftPct}%)</span>
            </div>
            <div class="hp-bar-wrap" style="height:14px;">
              <div class="hp-bar-fill" style="width:${hpLeftPct}%;background:linear-gradient(90deg,#a855f7,#facc15);"></div>
            </div>
            <div style="font-size:10px;color:#94a3b8;margin-top:4px;text-align:center;">
              Dano total do servidor: <strong style="color:#fff;">${fmt(ev.total_damage_dealt || 0)}</strong> • Quando cai, renasce com +65% HP!
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px;text-align:center;">
            <div style="background:#0f172a;border:1px solid #334155;border-radius:10px;padding:7px 4px;">
              <div style="font-size:9px;color:#94a3b8;font-weight:800;">SEU DANO</div>
              <div style="font-size:12px;font-weight:900;color:#fde047;">${fmt(me.total_damage || 0)}</div>
            </div>
            <div style="background:#0f172a;border:1px solid #334155;border-radius:10px;padding:7px 4px;">
              <div style="font-size:9px;color:#94a3b8;font-weight:800;">SUA POSIÇÃO</div>
              <div style="font-size:12px;font-weight:900;color:#e9d5ff;">${me.rank ? `#${me.rank}` : 'Sem dano'}</div>
            </div>
            <div style="background:#0f172a;border:1px solid #334155;border-radius:10px;padding:7px 4px;">
              <div style="font-size:9px;color:#94a3b8;font-weight:800;">ATAQUES HOJE</div>
              <div style="font-size:12px;font-weight:900;color:${canAttack ? '#4ade80' : '#fb7185'};">${me.attacks_left || 0} / ${me.attacks_max || 3}</div>
            </div>
          </div>

          <button class="btn ${canAttack ? 'btn-gold' : 'btn-ghost'}" id="btn-attack-world-boss" style="width:100%;padding:12px;font-size:13px;" ${canAttack ? '' : 'disabled'}>
            ${ev.is_ended
              ? 'Evento de 5 Dias Encerrado (Ataque Desabilitado)'
              : (me.attacks_left || 0) <= 0
                ? 'Ataques Diários Esgotados (0/3)'
                : `Atacar Dragão Estelar (${me.attacks_left}/3 hoje • 10 Rodadas)`
            }
          </button>
        </div>
      </div>

      <div style="background:#0b1220;border:1px solid #334155;border-radius:14px;padding:11px;margin-bottom:12px;">
        <div style="font-size:12px;font-weight:900;color:#fde047;margin-bottom:6px;">Baús de Meta Global (Todos os Participantes)</div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
          ${milestonesHtml}
        </div>
      </div>

      <div style="background:#0b1220;border:1px solid #334155;border-radius:14px;padding:11px;">
        <div style="font-size:12px;font-weight:900;color:#e9d5ff;margin-bottom:8px;">Top 10 Dano no Chefe Mundial</div>
        ${top10Html}
      </div>
    </div>
  `;

  bindTabs();
  document.getElementById('btn-wb-refresh').onclick = () => { sfx.click(); renderUnderworld(true); };

  document.getElementById('btn-attack-world-boss')?.addEventListener('click', () => {
    if (!canAttack) return;
    startWorldBossBattle(ev);
  });

  screenEl.querySelectorAll('[data-wb-claim]').forEach(btn => {
    btn.onclick = async () => {
      const pct = Number(btn.dataset.wbClaim);
      btn.disabled = true;
      const cRes = await claimWorldBossMilestone(state.sessionToken, pct);
      if (!cRes.ok) {
        btn.disabled = false;
        showToast(cRes.error || 'Erro ao resgatar baú.', 'error');
        return;
      }
      state.gems += Number(cRes.gems || 0);
      state.gold += Number(cRes.gold || 0);
      saveState(state);
      sfx.victory();
      updateHUD();
      showToast(`Meta ${pct}% resgatada: +${fmt(cRes.gems)} Diamantes e +${fmt(cRes.gold)}G!`, 'success');
      renderUnderworld(true);
    };
  });
}

function startWorldBossBattle(ev) {
  if (!state.team || state.team.length === 0) {
    showToast('Monte uma equipe antes de atacar o Chefe Mundial!', 'error');
    return;
  }
  sfx.click();
  sfx.setBgmMode('battle');

  const maxRounds = WORLD_BOSS_META.maxRounds || 10;
  const citadel = getCitadelBonuses(state);
  const cAtkMult = 1 + citadel.pveAtkBonusPct / 100;
  const cDefMult = 1 + citadel.pveDefBonusPct / 100;
  const cHpMult = 1 + citadel.pveHpBonusPct / 100;
  const allies = state.team.map(id => {
    const base = CHAR_MAP[id];
    const stats = getCharStats(id, state.owned[id]);
    const boostedHp = Math.round(stats.hp * cHpMult);
    return {
      id,
      name: base.name,
      element: base.element,
      skill: base.skill,
      skillMult: base.skillMult ?? 1.4,
      skillCooldown: getCharCooldown(base),
      skillCritBonus: base.skillCritBonus || 0,
      skillEffects: Array.isArray(base.skillEffects) ? base.skillEffects : [],
      mythicPassive: base.mythicPassive || null,
      flameStacks: 0,
      img: base.img,
      rarity: base.rarity,
      atk: Math.round(stats.atk * cAtkMult),
      def: Math.round(stats.def * cDefMult),
      maxHp: boostedHp,
      hp: boostedHp,
      shield: 0,
      atkBuffPct: 0,
      atkBuffTurns: 0,
      turns: 0,
    };
  });

  // Britta 6★ Mythic Passive: 15% starting team shield
  if (allies.some(a => a.mythicPassive?.id === 'hill_fortress')) {
    allies.forEach(a => { a.shield = Math.max(a.shield, Math.round(a.maxHp * 0.15)); });
  }

  // Fair boss ATK scaled gently to the player's avg HP so both newcomers and 4M veterans play epic multi-round combos
  const avgAllyHp = allies.reduce((s, a) => s + a.maxHp, 0) / Math.max(1, allies.length);
  const bossBaseAtk = Math.max(80, Math.round(avgAllyHp * 0.14));
  const bossImg = resolveAsset(WORLD_BOSS_META.img);

  const boss = {
    name: WORLD_BOSS_META.name,
    element: WORLD_BOSS_META.element,
    defBreakPct: 0,
    defBreakTurns: 0,
    dotDmg: 0,
    dotTurns: 0,
  };

  let totalDamageDealt = 0;
  let round = 1;
  let turnIdx = 0;
  battleActive = true;

  const alliesHtml = allies.map((a, i) => `
    <div class="ally-fighter" id="ally-${i}" style="position:relative;">
      <div class="rarity-${a.rarity}" style="border-radius:11px;padding:2px;">
        <div class="img-clip square"><img class="face-focus" src="${a.img}" alt="${a.name}" style="${faceStyle(CHAR_MAP[a.id], 1.42)}" /></div>
      </div>
      <div style="font-size:10px;font-weight:800;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${elIcon(a.element)} ${a.name}</div>
      <div class="hp-bar-wrap" style="height:9px;margin-top:3px;position:relative;">
        <div class="hp-bar-fill ally" style="width:100%;"></div>
        <div class="hp-shield-bar" style="width:0%;"></div>
      </div>
    </div>
  `).join('');

  openModal(`
    <div class="arena-box world-boss-arena" id="arena-box" style="position:relative;overflow:hidden;">
      <div class="arena-top-bar">
        <span style="font-size:12px;font-weight:900;color:#fef08a;" id="wb-round-lbl">CHEFE MUNDIAL • Rodada 1/${maxRounds}</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-ghost btn-sm" id="btn-wb-speed">${battleSpeed}x</button>
          <button class="btn btn-danger btn-sm" id="btn-wb-finish">Encerrar</button>
        </div>
      </div>

      <div class="enemy-zone" id="enemy-zone" style="position:relative;">
        <img class="enemy-portrait" id="enemy-img" src="${bossImg}" alt="${boss.name}" style="border-color:#fef08a;box-shadow:0 0 24px rgba(192,132,252,0.7);" />
        <div style="font-size:15px;font-weight:900;margin-top:6px;color:#fff;">
          ${elIcon(boss.element)} ${boss.name} (Tier ${ev.boss_tier})
        </div>
        <div style="margin-top:6px;padding:6px 12px;border-radius:10px;background:rgba(15,23,42,0.88);border:1.5px solid #facc15;display:inline-block;">
          <span style="font-size:10px;color:#cbd5e1;font-weight:800;">DANO TOTAL CAUSADO: </span>
          <strong id="wb-total-dmg" style="font-size:16px;color:#fde047;">0</strong>
        </div>
      </div>

      <div class="battle-log" id="battle-log">Cause o máximo de dano possível em ${maxRounds} rodadas contra Astralys!</div>

      <div class="arena-allies">${alliesHtml}</div>
    </div>
  `, false);

  document.getElementById('btn-wb-speed').onclick = () => {
    cycleBattleSpeed();
    document.getElementById('btn-wb-speed').textContent = `${battleSpeed}x`;
  };
  document.getElementById('btn-wb-finish').onclick = () => {
    if (battleActive) concludeWorldBoss();
  };

  function spawnWbFloat(text, color = '#fde047', isBig = false) {
    const zone = document.getElementById('enemy-zone');
    if (!zone) return;
    const d = document.createElement('div');
    d.className = 'floating-dmg';
    d.style.color = color;
    d.style.fontSize = isBig ? '25px' : '20px';
    d.style.textShadow = `0 2px 10px ${color}99, 0 2px 4px #000`;
    d.textContent = text;
    zone.appendChild(d);
    setTimeout(() => d.remove(), 760);
  }

  function updateAlliesBars() {
    allies.forEach((a, i) => {
      const card = document.getElementById(`ally-${i}`);
      if (!card) return;
      const fill = card.querySelector('.hp-bar-fill');
      const sh = card.querySelector('.hp-shield-bar');
      if (fill) fill.style.width = `${Math.max(0, Math.round((a.hp / a.maxHp) * 100))}%`;
      if (sh) sh.style.width = `${Math.min(100, Math.round((a.shield / a.maxHp) * 100))}%`;
      if (a.hp <= 0) card.classList.add('ko');
      else card.classList.remove('ko');
    });
  }
  updateAlliesBars();

  async function concludeWorldBoss() {
    if (!battleActive) return;
    battleActive = false;
    sfx.setBgmMode('lobby');
    sfx.victory();
    const finalDmg = Math.max(1, Math.round(totalDamageDealt));
    openModal(`
      <div class="modal-box" style="text-align:center;">
        <div style="padding:18px;color:#cbd5e1;font-size:12px;">Registrando <strong>${fmt(finalDmg)}</strong> de dano no servidor...</div>
      </div>
    `, false);
    const res = await reportWorldBossAttack(state.sessionToken, finalDmg);
    worldBossCache = null;
    if (!res.ok) {
      openModal(`
        <div class="modal-box" style="text-align:center;">
          <h3 style="color:#fb7185;margin-bottom:8px;">Não foi possível registrar</h3>
          <p style="font-size:12px;color:#cbd5e1;margin-bottom:12px;">${escHtml(res.error || 'Erro de conexão com o servidor.')}</p>
          <button class="btn btn-primary" id="btn-wb-close-err" style="width:100%;">Voltar</button>
        </div>
      `);
      document.getElementById('btn-wb-close-err').onclick = () => { closeModal(); renderUnderworld(true); };
      return;
    }

    openModal(`
      <div class="modal-box" style="text-align:center;">
        <div>${ICONS.trophy}</div>
        <h2 style="color:#fde047;margin:4px 0;">${res.killed_boss ? 'DRAGÃO ESTELAR ABATIDO!' : 'ATAQUE REGISTRADO!'}</h2>
        <p style="font-size:12px;color:#cbd5e1;margin-bottom:10px;">
          ${res.killed_boss
            ? `Você desferiu o golpe final! Astralys renasceu mais forte no <strong>Tier ${res.boss_tier}</strong> (${fmt(res.max_hp)} HP)!`
            : `Seu dano foi somado à barra global do servidor contra Astralys!`
          }
        </p>
        <div style="background:#0f172a;border:1.5px solid #facc15;border-radius:12px;padding:12px;margin-bottom:12px;">
          <div style="font-size:10px;color:#94a3b8;font-weight:800;">DANO CAUSADO NESTA LUTA</div>
          <div style="font-size:22px;font-weight:900;color:#fde047;">${fmt(res.damage_recorded)}</div>
          <div style="font-size:11px;color:#e9d5ff;margin-top:4px;">Ataques restantes hoje: <strong>${res.attacks_left}/3</strong></div>
        </div>
        <button class="btn btn-gold" id="btn-wb-done" style="width:100%;">Ver Placar do Servidor</button>
      </div>
    `);
    document.getElementById('btn-wb-done').onclick = () => { closeModal(); renderUnderworld(true); };
  }

  function stepWorldBoss() {
    if (!battleActive) return;
    const alive = allies.filter(a => a.hp > 0);
    if (alive.length === 0 || round > maxRounds) {
      concludeWorldBoss();
      return;
    }

    const logEl = document.getElementById('battle-log');
    const dmgEl = document.getElementById('wb-total-dmg');
    const roundEl = document.getElementById('wb-round-lbl');
    const enemyImg = document.getElementById('enemy-img');
    if (roundEl) roundEl.textContent = `CHEFE MUNDIAL • Rodada ${round}/${maxRounds}`;

    if (turnIdx < allies.length) {
      const ally = allies[turnIdx];
      const idx = turnIdx;
      turnIdx += 1;
      if (ally.hp <= 0) { stepWorldBoss(); return; }

      ally.turns += 1;
      const cd = ally.skillCooldown || 2;
      const isSkill = ((ally.turns - 1) % cd === 0);
      let activeMult = isSkill ? ally.skillMult : 1.0;
      const effects = isSkill ? (ally.skillEffects || []) : [];
      let d20Res = null;
      if (isSkill && effects.some(ef => ef.type === 'd20_roll')) {
        d20Res = rollLyraD20(ally.mythicPassive?.id === 'dnd_advantage');
        activeMult = d20Res.mult;
        spawnD20Popup(d20Res);
      }
      const isNoDmg = isSkill && activeMult <= 0;
      let extraCrit = isSkill ? ally.skillCritBonus : 0;
      for (const ef of effects) {
        if (ef.type === 'crit') extraCrit += Number(ef.value || 0);
      }

      const atkBuffMult = 1 + (ally.atkBuffTurns > 0 ? ally.atkBuffPct : 0);
      if (ally.atkBuffTurns > 0) {
        ally.atkBuffTurns -= 1;
        if (ally.atkBuffTurns === 0) ally.atkBuffPct = 0;
      }
      const { mult } = getElementMultiplier(ally.element, boss.element);
      const hikariAura = allies.some(a => a.hp > 0 && a.mythicPassive?.id === 'team_atk_aura') ? 1.15 : 1.0;
      let kaelStack = 1.0;
      if (ally.mythicPassive?.id === 'immortal_flame') {
        if (boss.dotTurns > 0 && ally.flameStacks < 5) ally.flameStacks += 1;
        kaelStack = 1 + ally.flameStacks * 0.08;
      }
      const raikaPierce = ally.mythicPassive?.id === 'void_double_strike' ? 1.15 : 1.0;
      const danteBonus = ally.mythicPassive?.id === 'eclipse_wound' ? 1.20 : 1.0;
      const critMult = ally.mythicPassive?.id === 'immortal_flame' ? 2.0 : 1.5;
      const defBreak = 1 + (boss.defBreakTurns > 0 ? boss.defBreakPct : 0);
      const prestigeMult = getPrestigeDamageMult(state);
      const isCrit = !isNoDmg && (Boolean(d20Res?.guaranteedCrit) || Math.random() < (0.16 + extraCrit));
      let dmg = isNoDmg
        ? 0
        : Math.max(1, Math.round(ally.atk * prestigeMult * atkBuffMult * hikariAura * kaelStack * raikaPierce * danteBonus * activeMult * mult * defBreak * (isCrit ? critMult : 1) * (0.92 + Math.random() * 0.16)));

      if (!isNoDmg && ally.mythicPassive?.id === 'void_double_strike' && Math.random() < 0.25) {
        dmg += Math.max(1, Math.round(dmg * 0.55));
      }
      totalDamageDealt += dmg;

      // Apply ally skill utility effects
      if (d20Res) {
        if (d20Res.defBreak > 0) { boss.defBreakPct = Math.max(boss.defBreakPct, d20Res.defBreak); boss.defBreakTurns = 2; }
        if (d20Res.selfShield > 0) ally.shield = Math.max(ally.shield, Math.round(ally.maxHp * d20Res.selfShield));
        if (d20Res.teamAtkBuff > 0) allies.forEach(a => { if (a.hp > 0) { a.atkBuffPct = Math.max(a.atkBuffPct, d20Res.teamAtkBuff); a.atkBuffTurns = 2; } });
      }
      if (ally.mythicPassive?.id === 'tidal_regen') {
        const liv = allies.filter(a => a.hp > 0).sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
        if (liv[0]) liv[0].hp = Math.min(liv[0].maxHp, liv[0].hp + Math.round(liv[0].maxHp * 0.06));
      }
      if (isSkill) {
        for (const ef of effects) {
          const val = Number(ef.value || 0);
          if (ef.type === 'lifesteal' && dmg > 0) ally.hp = Math.min(ally.maxHp, ally.hp + Math.round(dmg * val));
          else if (ef.type === 'shield') ally.shield = Math.max(ally.shield, Math.round(ally.maxHp * val));
          else if (ef.type === 'shield_team') allies.forEach(a => { if (a.hp > 0) a.shield = Math.max(a.shield, Math.round(a.maxHp * val)); });
          else if (ef.type === 'atk_buff') allies.forEach(a => { if (a.hp > 0) { a.atkBuffPct = Math.max(a.atkBuffPct, val); a.atkBuffTurns = Math.max(a.atkBuffTurns, ef.turns || 2); } });
          else if (ef.type === 'def_break') { boss.defBreakPct = Math.max(boss.defBreakPct, val); boss.defBreakTurns = Math.max(boss.defBreakTurns, ef.turns || 2); }
          else if (ef.type === 'dot') { boss.dotDmg = Math.max(boss.dotDmg, Math.round(ally.atk * prestigeMult * atkBuffMult * val)); boss.dotTurns = Math.max(boss.dotTurns, ef.turns || 2); }
          else if (ef.type === 'heal_ally') {
            const liv = allies.filter(a => a.hp > 0).sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
            if (liv[0]) liv[0].hp = Math.min(liv[0].maxHp, liv[0].hp + Math.round(liv[0].maxHp * val));
          } else if (ef.type === 'heal_team') {
            allies.forEach(a => { if (a.hp > 0) a.hp = Math.min(a.maxHp, a.hp + Math.round(a.maxHp * val)); });
          } else if (ef.type === 'revive') {
            const fallen = allies.find(a => a.hp <= 0);
            if (fallen) fallen.hp = Math.max(1, Math.round(fallen.maxHp * (ef.revivePct || 0.35)));
            allies.forEach(a => { if (a.hp > 0) a.hp = Math.min(a.maxHp, a.hp + Math.round(a.maxHp * val)); });
          }
        }
      }

      const elColor = ELEMENTS[ally.element].color;
      const allyCard = document.getElementById(`ally-${idx}`);
      allyCard?.classList.add('attacking');
      if (!isNoDmg) enemyImg?.classList.add('hit');
      setTimeout(() => { allyCard?.classList.remove('attacking'); enemyImg?.classList.remove('hit'); }, 200);

      if (!isNoDmg) {
        sfx.hit(isSkill || isCrit);
        spawnWbFloat(`-${fmt(dmg)}${isCrit ? ' CRIT!' : ''}`, elColor, isSkill || isCrit);
      } else {
        sfx.click();
      }
      if (dmgEl) dmgEl.textContent = fmt(totalDamageDealt);
      updateAlliesBars();
      if (logEl) {
        logEl.innerHTML = isNoDmg
          ? `<strong>${ally.name}</strong> ativou <strong style="color:${elColor};">${ally.skill}</strong>!`
          : `<strong>${ally.name}</strong> ${isSkill ? `usou <strong style="color:${elColor};">${ally.skill}</strong>` : 'atacou'} causando <strong style="color:#fde047;">${fmt(dmg)}</strong>!`;
      }
    } else {
      // Astralys end-of-round attack (gentle ramp so combos shine)
      turnIdx = 0;
      const elenaRed = allies.some(a => a.hp > 0 && a.mythicPassive?.id === 'dawn_bastion') ? 0.85 : 1.0;
      const roundScale = 1 + (round - 1) * 0.14;
      const isStarStorm = (round % 3 === 0);
      const targets = isStarStorm ? alive : [alive[Math.floor(Math.random() * alive.length)]];
      const hitMult = isStarStorm ? 0.65 : 1.0;
      let reflTotal = 0;

      targets.forEach(t => {
        const raw = Math.max(10, Math.round(bossBaseAtk * roundScale * hitMult * elenaRed * (0.9 + Math.random() * 0.2)));
        let abs = 0;
        if (t.shield > 0) { abs = Math.min(t.shield, raw); t.shield -= abs; }
        const real = Math.max(0, raw - abs);
        t.hp = Math.max(0, t.hp - real);
        if (real > 0 && t.mythicPassive?.id === 'hill_fortress') {
          reflTotal += Math.max(1, Math.round(real * 0.25));
        }
      });

      if (reflTotal > 0) totalDamageDealt += reflTotal;
      if (boss.dotTurns > 0) {
        totalDamageDealt += boss.dotDmg;
        boss.dotTurns -= 1;
        if (boss.dotTurns === 0) boss.dotDmg = 0;
      }
      if (boss.defBreakTurns > 0) {
        boss.defBreakTurns -= 1;
        if (boss.defBreakTurns === 0) boss.defBreakPct = 0;
      }
      if (dmgEl) dmgEl.textContent = fmt(totalDamageDealt);
      updateAlliesBars();
      sfx.hit(isStarStorm);
      if (logEl) {
        logEl.innerHTML = isStarStorm
          ? `<strong style="color:#e9d5ff;">${boss.name}</strong> disparou <strong style="color:#fef08a;">Tempestade Estelar</strong> em toda a equipe! (Rodada ${round}/${maxRounds})`
          : `<strong style="color:#e9d5ff;">${boss.name}</strong> contra-atacou <strong>${targets[0].name}</strong>! (Rodada ${round}/${maxRounds})`;
      }
      round += 1;
    }

    setTimeout(stepWorldBoss, getBattleDelay(520));
  }

  setTimeout(stepWorldBoss, 450);
}

function openBossWagerModal() {
  let wCurrency = 'gold';
  let wAmount = 5000000;

  const renderWager = () => {
    const cfg = getBossWagerConfig(state, wCurrency, wAmount);
    const el = ELEMENTS[cfg.element] || ELEMENTS.dark;
    const isGems = cfg.currency === 'gems';
    const presets = isGems
      ? [
          { label: '1k (Fusão)', val: 1000 },
          { label: '5k (Médio)', val: 5000 },
          { label: '50k (Alto)', val: 50000 },
          { label: '250k (Extremo)', val: 250000 },
        ]
      : [
          { label: '500k (Fusão)', val: 500000 },
          { label: '5M (Médio)', val: 5000000 },
          { label: '50M (Alto)', val: 50000000 },
          { label: '250M (Extremo)', val: 250000000 },
        ];

    const tierColor = cfg.tier === 'extreme' ? '#f472b6' : cfg.tier === 'high' ? '#fde047' : cfg.tier === 'medium' ? '#c084fc' : '#38bdf8';

    openModal(`
      <div class="modal-box" style="max-height:86vh;overflow-y:auto;">
        <button class="modal-close" id="close-wager">✕</button>
        <h3 style="color:#fde047;margin-bottom:4px;">Contrato de Aposta (Alto Risco)</h3>
        <div style="font-size:11px;color:#cbd5e1;line-height:1.45;margin-bottom:10px;">
          Defina o valor do lance. Quanto maior a aposta, mais forte o Boss fica e maior o prêmio. Em caso de derrota ou fuga, <strong style="color:#fb7185;">100% do lance é perdido</strong>.
        </div>

        <div class="banner-tabs" style="margin-bottom:8px;">
          <button type="button" class="banner-tab ${!isGems ? 'active' : ''}" data-wcur="gold">${ICONS.gold} Apostar Ouro</button>
          <button type="button" class="banner-tab ${isGems ? 'active' : ''}" data-wcur="gems">${ICONS.gem} Apostar Diamantes</button>
        </div>

        <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-bottom:8px;">
          ${presets.map(p => `
            <button type="button" class="filter-pill ${wAmount === p.val ? 'active' : ''}" data-wpreset="${p.val}" style="justify-content:center;padding:6px 4px;">
              ${p.label}
            </button>
          `).join('')}
        </div>

        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
          <span style="font-size:11px;color:#94a3b8;font-weight:800;">Lance:</span>
          <input type="number" id="input-wager-val" min="${cfg.minBet}" step="${isGems ? 1000 : 500000}" value="${cfg.amount}"
            style="flex:1;background:#020617;border:1px solid #475569;border-radius:9px;color:#fde047;padding:7px 9px;font-size:13px;font-weight:900;" />
          <button type="button" class="btn btn-ghost btn-sm" id="btn-wager-apply">Aplicar</button>
        </div>

        <div style="background:#0f172a;border:1.5px solid ${tierColor}88;border-radius:14px;padding:11px;margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-size:12px;font-weight:900;color:${tierColor};">${cfg.tierLabel}</span>
            <span style="font-size:11px;color:${el.color};font-weight:800;">${elIcon(cfg.element)} ${el.name}</span>
          </div>
          <div style="font-size:14px;font-weight:900;color:#fff;margin-bottom:6px;">${cfg.bossName}</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px;">
            <div style="background:#020617;border-radius:8px;padding:6px;text-align:center;">
              <div style="font-size:9px;color:#94a3b8;">HP DO BOSS</div>
              <div style="font-size:13px;font-weight:900;color:#38bdf8;">${fmt(cfg.bossHp)}</div>
            </div>
            <div style="background:#020617;border-radius:8px;padding:6px;text-align:center;">
              <div style="font-size:9px;color:#94a3b8;">ATK DO BOSS</div>
              <div style="font-size:13px;font-weight:900;color:#fb7185;">${fmt(cfg.bossAtk)}</div>
            </div>
          </div>
          <div style="font-size:10px;color:#cbd5e1;margin-bottom:6px;">
            <strong style="color:#fda4af;">Modificadores:</strong> ${cfg.modifiers.join(' • ')}
          </div>
          <div style="background:rgba(74,222,128,0.12);border:1px solid rgba(74,222,128,0.4);border-radius:9px;padding:7px 9px;font-size:11px;color:#dcfce7;">
            <strong style="color:#4ade80;">Prêmio da Vitória:</strong> ${cfg.rewardLabel}
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:10px;padding:0 2px;">
          <span style="color:#94a3b8;">Seu saldo: <strong style="color:#fff;">${fmt(cfg.balance)}${isGems ? ' Diamantes' : 'G'}</strong></span>
          <span style="color:${cfg.canAfford ? '#4ade80' : '#fb7185'};font-weight:900;">
            ${cfg.canAfford ? 'Saldo suficiente' : `Falta ${fmt(cfg.amount - cfg.balance)}${isGems ? ' Diamantes' : 'G'}`}
          </span>
        </div>

        <button class="btn ${cfg.canAfford ? 'btn-danger' : 'btn-ghost'}" id="btn-start-wager" style="width:100%;padding:11px;font-size:13px;" ${cfg.canAfford ? '' : 'disabled'}>
          Assinar Contrato (${fmt(cfg.amount)}${isGems ? ' Diamantes' : 'G'})
        </button>
      </div>
    `);

    document.getElementById('close-wager').onclick = closeModal;
    modalRoot.querySelectorAll('[data-wcur]').forEach(btn => {
      btn.onclick = () => {
        sfx.click();
        wCurrency = btn.dataset.wcur;
        wAmount = wCurrency === 'gems' ? 5000 : 5000000;
        renderWager();
      };
    });
    modalRoot.querySelectorAll('[data-wpreset]').forEach(btn => {
      btn.onclick = () => {
        sfx.click();
        wAmount = Number(btn.dataset.wpreset);
        renderWager();
      };
    });
    document.getElementById('btn-wager-apply').onclick = () => {
      sfx.click();
      wAmount = Math.max(cfg.minBet, Math.floor(Number(document.getElementById('input-wager-val').value) || cfg.minBet));
      renderWager();
    };
    document.getElementById('btn-start-wager').onclick = () => {
      const typed = Math.max(cfg.minBet, Math.floor(Number(document.getElementById('input-wager-val').value) || cfg.amount));
      const charged = chargeBossWager(state, wCurrency, typed);
      if (!charged.ok) {
        showToast(charged.reason, 'error');
        return;
      }
      updateHUD();
      startAutoBattle(null, true, charged.contract);
    };
  };

  renderWager();
}

function openExtremeWagerPicker(contract) {
  const mythics = CHARACTERS.filter(c => c.rarity === 6);
  const cardsHtml = mythics.map(c => {
    const owned = state.owned[c.id];
    return `
      <div class="col-card-wrap" data-pick-mythic="${c.id}" style="cursor:pointer;">
        <div class="col-card rarity-6">
          <div class="img-clip"><img class="face-focus" src="${resolveAsset(c.img)}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
          <span class="el-badge">${elIcon(c.element)}</span>
          <div class="stars-bar">${starsStr(6)}</div>
        </div>
        <div style="font-size:10px;font-weight:900;color:#fff;text-align:center;margin-top:2px;">${c.name}</div>
        <div style="font-size:9px;color:${owned ? '#4ade80' : '#fde047'};text-align:center;font-weight:800;">${owned ? `Possui (x${owned.count}, +${owned.awake || 0})` : 'NOVO 6★!'}</div>
      </div>
    `;
  }).join('');

  openModal(`
    <div class="modal-box" style="max-height:86vh;overflow-y:auto;text-align:center;">
      <div>${ICONS.trophy}</div>
      <h2 style="color:#fde047;margin:4px 0;">CONTRATO EXTREMO VENCIDO!</h2>
      <p style="font-size:12px;color:#cbd5e1;margin-bottom:10px;">
        Escolha exatamente qual <strong>Personagem 6★ Mítico</strong> você deseja receber (novo ou cópia para fusão):
      </p>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px;">
        ${cardsHtml}
      </div>
    </div>
  `, false);

  modalRoot.querySelectorAll('[data-pick-mythic]').forEach(el => {
    el.onclick = () => {
      const cid = el.dataset.pickMythic;
      const rew = grantBossWagerReward(state, 'extreme', cid);
      const item = rew.results[0];
      sfx.victory();
      updateHUD();
      closeModal();
      renderScreen();
      if (item) {
        showToast(`${item.char.name} (6★) adicionado à sua coleção!`, 'success');
      }
    };
  });
}

function startAutoBattle(stageId, isUnderworld = false, wagerContract = null, diffId = 'normal') {
  let stage;
  if (wagerContract) {
    const ab = wagerContract.tier === 'extreme'
      ? { type: 'ancestral_silence', name: 'Silêncio do Contrato', every: 4, turns: 2 }
      : (wagerContract.tier === 'medium' || wagerContract.tier === 'starter')
        ? { type: 'shield_bark', name: 'Escudo do Contrato', every: 3, value: wagerContract.tier === 'medium' ? 0.18 : 0.12 }
        : null;
    stage = {
      id: 'wager',
      code: `APOSTA • ${wagerContract.tierLabel.toUpperCase()}`,
      name: 'Contrato do Abismo',
      enemyName: wagerContract.bossName,
      element: wagerContract.element,
      img: resolveAsset(wagerContract.img),
      hp: wagerContract.bossHp,
      atk: wagerContract.bossAtk,
      energyCost: 0,
      isUnderworld: wagerContract.tier === 'high' || wagerContract.tier === 'extreme',
      isMilestone: wagerContract.tier === 'high' || wagerContract.tier === 'extreme',
      hasAbyssDrain: wagerContract.tier === 'extreme',
      elementRiftBonus: 0.25,
      bossAbility: ab,
      wagerContract,
    };
  } else if (isUnderworld) {
    const ub = getUnderworldBossState(state);
    stage = {
      id: 'underworld',
      code: `SUBMUNDO Nv.${ub.level}`,
      name: 'Trono do Abismo',
      enemyName: ub.name,
      element: ub.element,
      img: resolveAsset(ub.img),
      hp: ub.hp,
      atk: ub.atk,
      energyCost: ub.energyCost,
      isUnderworld: true,
      isMilestone: ub.isMilestone,
      hasAbyssDrain: ub.hasAbyssDrain,
      elementRiftBonus: ub.elementRiftBonus || 0.25,
    };
  } else {
    const rawStage = STAGES.find(s => s.id === stageId);
    if (!rawStage) return;
    activeChapter = rawStage.chapter || 1;
    const dId = DIFFICULTY_MAP[diffId] ? diffId : activeDifficulty;
    stage = getScaledStage(rawStage, state, dId);
    if (dId !== 'normal') {
      stage.code = `${rawStage.code} (${stage.difficultyLabel})`;
    }
  }

  if (stage.energyCost > 0 && state.energy < stage.energyCost) {
    openEnergyRefillModal(`Energia insuficiente para ${stage.code} (precisa de ${stage.energyCost}).`);
    return;
  }

  if (stage.energyCost > 0) {
    state.energy -= stage.energyCost;
    saveState(state);
    updateHUD();
  }
  sfx.click();
  sfx.setBgmMode('battle');

  // Build live fighter state (with Citadel PvE Forge & Academy bonuses!)
  const citadel = getCitadelBonuses(state);
  const cAtkMult = 1 + citadel.pveAtkBonusPct / 100;
  const cDefMult = 1 + citadel.pveDefBonusPct / 100;
  const cHpMult = 1 + citadel.pveHpBonusPct / 100;
  const allies = state.team.map(id => {
    const base = CHAR_MAP[id];
    const stats = getCharStats(id, state.owned[id]);
    const boostedHp = Math.round(stats.hp * cHpMult);
    return {
      id,
      name: base.name,
      element: base.element,
      skill: base.skill,
      skillTag: base.skillTag || 'Skill Elemental',
      skillMult: base.skillMult ?? 1.4,
      skillCooldown: getCharCooldown(base),
      skillCritBonus: base.skillCritBonus || 0,
      skillHealPct: base.skillHealPct || 0,
      skillHealMode: base.skillHealMode || null,
      skillHealRatio: base.skillHealRatio || 0,
      skillRevivePct: base.skillRevivePct || 0,
      skillEffects: Array.isArray(base.skillEffects) ? base.skillEffects : [],
      mythicPassive: base.mythicPassive || null,
      flameStacks: 0,
      skillStolen: false,
      silenceImmune: Boolean(base.silenceImmune),
      silencedTurns: 0,
      permanentSilence: false,
      blindTurns: 0,
      blindPct: 0,
      img: base.img,
      rarity: base.rarity,
      atk: Math.round(stats.atk * cAtkMult),
      def: Math.round(stats.def * cDefMult),
      maxHp: boostedHp,
      hp: boostedHp,
      shield: 0,
      atkBuffPct: 0,
      atkBuffTurns: 0,
      turns: 0,
    };
  });

  const enemy = {
    name: stage.enemyName,
    element: stage.element,
    img: stage.img,
    maxHp: stage.hp,
    hp: stage.hp,
    atk: stage.atk,
    shield: 0,
    atkBuffPct: 0,
    atkBuffTurns: 0,
    turns: 0,
    defBreakPct: 0,
    defBreakTurns: 0,
    dotDmg: 0,
    dotTurns: 0,
    stolenSkill: null,
    bossAbility: stage.bossAbility || null,
    chapter: stage.chapter || 1,
    isUnderworld: Boolean(stage.isUnderworld),
    isMilestone: Boolean(stage.isMilestone),
    hasAbyssDrain: Boolean(stage.hasAbyssDrain),
    hasEnrage: Boolean(stage.hasEnrage),
    elementRiftBonus: stage.elementRiftBonus || 0,
    enraged: false,
    enrageMult: 1.0,
    cursedAllyName: null,
    antiHealTurns: 0,
    reflectPct: 0,
    reflectTurns: 0,
    hasResurrected: false,
    reviveAtkMult: 1.0,
  };

  // Britta 6★ Mythic Passive (Espírito da Colina): starts battle with 15% HP team shield!
  if (allies.some(a => a.mythicPassive?.id === 'hill_fortress')) {
    allies.forEach(a => { a.shield = Math.max(a.shield, Math.round(a.maxHp * 0.15)); });
  }

  // Underworld Boss Mechanics:
  // 1) Vaelor steals 1 skill from a random heroine for the entire battle
  // 2) 1% chance per duel to permanently silence 1 hero for the entire fight (Maldição do Abismo)
  if (stage.isUnderworld && allies.length > 0) {
    const victim = allies[Math.floor(Math.random() * allies.length)];
    victim.skillStolen = true;
    enemy.stolenSkill = {
      fromName: victim.name,
      name: victim.skill,
      tag: victim.skillTag,
      mult: victim.skillMult <= 0 ? 0 : Math.min(1.45, Math.max(1.1, Number((victim.skillMult * 0.85).toFixed(2)))),
      effects: victim.skillEffects || [],
    };
    if (Math.random() < 0.01) {
      const eligible = allies.filter(a => !a.silenceImmune);
      const pool = eligible.length > 0 ? eligible : [];
      if (pool.length > 0) {
        const cursed = pool[Math.floor(Math.random() * pool.length)];
        cursed.permanentSilence = true;
        enemy.cursedAllyName = cursed.name;
      }
    }
  }

  battleActive = true;

  function renderArena() {
    const enemyPct = Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100));
    const alliesHtml = allies.map((a, i) => {
      const pct = Math.max(0, Math.round((a.hp / a.maxHp) * 100));
      return `
        <div class="ally-fighter ${a.hp <= 0 ? 'ko' : ''}" id="ally-${i}" style="position:relative;">
          ${a.permanentSilence
            ? `<div class="perm-silence-badge">SILÊNCIO ETERNO</div>`
            : (a.skillStolen ? `<div style="position:absolute;top:-6px;left:50%;transform:translateX(-50%);z-index:3;background:#e11d48;color:#fff;font-size:8px;font-weight:900;padding:1px 5px;border-radius:99px;white-space:nowrap;box-shadow:0 2px 6px rgba(225,29,72,0.7);">SKILL ROUBADA</div>` : '')
          }
          <div class="silence-badge" style="display:none;">SILENCIADO</div>
          <div class="blind-badge" style="display:none;">CEGADO</div>
          <div class="rarity-${a.rarity}" style="border-radius:11px;padding:2px;${a.skillStolen ? 'box-shadow:0 0 12px rgba(225,29,72,0.8);' : ''}">
            <div class="img-clip square"><img class="face-focus" src="${a.img}" alt="${a.name}" style="${faceStyle(CHAR_MAP[a.id], 1.42)}" /></div>
          </div>
          <div style="font-size:10px;font-weight:800;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${elIcon(a.element)} ${a.name}
          </div>
          <div class="hp-bar-wrap" style="height:9px;margin-top:3px;position:relative;">
            <div class="hp-bar-fill ally" style="width:${pct}%;"></div>
            <div class="hp-shield-bar" style="width:0%;"></div>
          </div>
        </div>
      `;
    }).join('');

    const stolenAlertHtml = enemy.stolenSkill ? `
      <div id="stolen-skill-alert" style="margin-top:8px;padding:7px 10px;border-radius:10px;background:linear-gradient(90deg,rgba(225,29,72,0.32),rgba(147,51,234,0.32));border:1.5px solid #fb7185;font-size:11px;color:#ffe4e6;text-align:center;line-height:1.35;box-shadow:0 0 14px rgba(225,29,72,0.35);">
        <strong style="color:#fda4af;">SKILL ROUBADA DE ${enemy.stolenSkill.fromName.toUpperCase()}:</strong><br/>
        <span style="color:#fde047;font-weight:900;">${enemy.stolenSkill.name}</span>
        <span style="color:#cbd5e1;">(${enemy.stolenSkill.tag})</span>
      </div>
    ` : '';

    openModal(`
      <div class="arena-box ${enemy.chapter === 3 ? 'celestial-arena' : enemy.chapter === 2 ? 'emerald-arena' : ''}" id="arena-box" style="position:relative;overflow:hidden;">
        <div class="arena-top-bar">
          <span style="font-size:12px;font-weight:800;color:#fde047;">${stage.code} • ${stage.name}</span>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-ghost btn-sm" id="btn-speed">${battleSpeed}x</button>
            <button class="btn btn-danger btn-sm" id="btn-flee">Sair</button>
          </div>
        </div>

        <div class="enemy-zone" id="enemy-zone" style="position:relative;">
          <img class="enemy-portrait" id="enemy-img" src="${enemy.img}" alt="${enemy.name}" />
          <div style="font-size:15px;font-weight:900;margin-top:6px;">
            ${elIcon(enemy.element)} ${enemy.name}
          </div>
          <div class="hp-bar-wrap" style="position:relative;">
            <div class="hp-bar-fill" id="enemy-hp-fill" style="width:${enemyPct}%;"></div>
            <div class="hp-shield-bar" id="enemy-shield-fill" style="width:0%;"></div>
            <div class="hp-bar-text" id="enemy-hp-text">${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}</div>
          </div>
          <div class="status-pills" id="enemy-status-pills"></div>
          ${stolenAlertHtml}
        </div>

        <div class="battle-log" id="battle-log">${enemy.stolenSkill
          ? `<strong style="color:#fb7185;">${enemy.name}</strong> roubou <strong style="color:#fde047;">${enemy.stolenSkill.name}</strong> de <strong>${enemy.stolenSkill.fromName}</strong> para toda a batalha!`
          : '⚔️ A batalha começou! Auto-combate ativo...'}</div>

        <div class="arena-allies">${alliesHtml}</div>
      </div>
    `, false);

    if (enemy.cursedAllyName) {
      showToast(`MALDIÇÃO DO ABISMO (1%)! ${enemy.cursedAllyName} foi silenciado pelo duelo inteiro!`, 'error');
    } else if (enemy.stolenSkill) {
      showToast(`Vaelor roubou "${enemy.stolenSkill.name}" de ${enemy.stolenSkill.fromName}!`, 'error');
    }

    document.getElementById('btn-speed').onclick = () => {
      cycleBattleSpeed();
      document.getElementById('btn-speed').textContent = `${battleSpeed}x`;
    };
    document.getElementById('btn-flee').onclick = () => {
      closeModal();
      renderScreen();
    };
  }

  renderArena();
  updateStatusVisuals();

  function spawnFloatingDmg(text, color = '#fde047', isBig = false) {
    const zone = document.getElementById('enemy-zone');
    if (!zone) return;
    const d = document.createElement('div');
    d.className = 'floating-dmg';
    d.style.color = color;
    d.style.fontSize = isBig ? '26px' : '21px';
    d.style.textShadow = `0 2px 10px ${color}99, 0 2px 4px #000`;
    d.textContent = text;
    zone.appendChild(d);
    setTimeout(() => d.remove(), 780);
  }

  function spawnHitSlash(color = '#fde047') {
    const zone = document.getElementById('enemy-zone');
    if (!zone) return;
    const s = document.createElement('div');
    s.className = 'hit-slash';
    s.style.setProperty('--slash-color', color);
    zone.appendChild(s);
    setTimeout(() => s.remove(), 360);
  }

  function triggerArenaShake() {
    const box = document.getElementById('arena-box');
    if (!box) return;
    box.classList.remove('shake');
    void box.offsetWidth;
    box.classList.add('shake');
    setTimeout(() => box.classList.remove('shake'), 300);
  }

  function triggerSkillCutIn(ally, elColor) {
    const box = document.getElementById('arena-box');
    if (!box) return;
    const c = CHAR_MAP[ally.id] || ally;
    const el = document.createElement('div');
    el.className = 'skill-cutin';
    el.style.setProperty('--cutin-color', elColor);
    el.innerHTML = `
      <img src="${ally.img}" alt="${ally.name}" style="--face-pos:${c.facePos || '50% 22%'};" />
      <div class="skill-cutin-txt">
        <div style="font-size:10px;font-weight:900;color:#fde047;letter-spacing:1px;">${starsStr(ally.rarity)} ${ally.name.toUpperCase()}</div>
        <div style="font-size:15px;font-weight:900;color:#fff;">${ally.skill}</div>
      </div>
    `;
    box.appendChild(el);
    setTimeout(() => el.remove(), 580);
  }

  function updateStatusVisuals() {
    const pillsEl = document.getElementById('enemy-status-pills');
    if (pillsEl) {
      const pills = [];
      if (enemy.enraged) pills.push(`<span class="status-pill" style="color:#fb7185;border-color:#e11d48;">FÚRIA +20% ATK</span>`);
      if (enemy.bossAbility?.type === 'celestial_resurrection') {
        if (enemy.hasResurrected) {
          pills.push(`<span class="status-pill" style="color:#fef08a;border-color:#fef3c7;">RENASCIDO +20% ATK</span>`);
        } else {
          pills.push(`<span class="status-pill" style="color:#e9d5ff;border-color:#c084fc;">REVIVE 1x</span>`);
        }
      }
      if (enemy.reflectTurns > 0) pills.push(`<span class="status-pill" style="color:#fef3c7;border-color:#a855f7;">REFLEXO ${Math.round(enemy.reflectPct * 100)}% (${enemy.reflectTurns}t)</span>`);
      if (enemy.shield > 0) pills.push(`<span class="status-pill" style="color:#38bdf8;">🛡️ ${fmt(enemy.shield)}</span>`);
      if (enemy.defBreakTurns > 0) pills.push(`<span class="status-pill" style="color:#c084fc;">💔 -DEF (${enemy.defBreakTurns}t)</span>`);
      if (enemy.dotTurns > 0) pills.push(`<span class="status-pill" style="color:#fb923c;">🔥 DoT (${enemy.dotTurns}t)</span>`);
      if (enemy.atkBuffTurns > 0) pills.push(`<span class="status-pill" style="color:#facc15;">⚔️ +ATK (${enemy.atkBuffTurns}t)</span>`);
      pillsEl.innerHTML = pills.join('');
    }
    const eSh = document.getElementById('enemy-shield-fill');
    if (eSh) eSh.style.width = `${Math.min(100, Math.round((enemy.shield / enemy.maxHp) * 100))}%`;
    allies.forEach((a, i) => {
      const cardEl = document.getElementById(`ally-${i}`);
      const shEl = cardEl?.querySelector('.hp-shield-bar');
      if (shEl) shEl.style.width = `${Math.min(100, Math.round((a.shield / a.maxHp) * 100))}%`;
      const silEl = cardEl?.querySelector('.silence-badge');
      if (silEl) {
        if (a.silencedTurns > 0 && a.hp > 0) {
          silEl.style.display = 'block';
          silEl.textContent = `SILENCIADO (${a.silencedTurns}t)`;
        } else {
          silEl.style.display = 'none';
        }
      }
      const blindEl = cardEl?.querySelector('.blind-badge');
      if (blindEl) {
        if (a.blindTurns > 0 && a.hp > 0) {
          blindEl.style.display = 'block';
          blindEl.textContent = `CEGADO -${Math.round((a.blindPct || 0.25) * 100)}% (${a.blindTurns}t)`;
        } else {
          blindEl.style.display = 'none';
        }
      }
    });
  }

  function tryBossResurrection() {
    const ab = enemy.bossAbility;
    if (enemy.hp <= 0 && ab?.type === 'celestial_resurrection' && !enemy.hasResurrected) {
      enemy.hasResurrected = true;
      const revPct = ab.revivePct || 0.35;
      const atkBonus = ab.atkBonus || 0.20;
      enemy.hp = Math.max(1, Math.round(enemy.maxHp * revPct));
      enemy.reviveAtkMult = 1 + atkBonus;
      enemy.dotTurns = 0;
      enemy.dotDmg = 0;
      enemy.defBreakTurns = 0;
      enemy.defBreakPct = 0;
      const hpFill = document.getElementById('enemy-hp-fill');
      const hpText = document.getElementById('enemy-hp-text');
      const logEl = document.getElementById('battle-log');
      if (hpFill) hpFill.style.width = `${Math.round((enemy.hp / enemy.maxHp) * 100)}%`;
      if (hpText) hpText.textContent = `${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}`;
      document.getElementById('arena-box')?.classList.add('celestial-revived');
      triggerArenaShake();
      sfx.victory();
      spawnFloatingDmg(`RESSURREIÇÃO +${fmt(enemy.hp)}!`, '#fef08a', true);
      showToast(`${ab.name}! ${enemy.name} reviveu com 35% HP e +20% ATK (1x por luta)!`, 'error');
      if (logEl) {
        logEl.innerHTML = `<strong style="color:#fef08a;">${ab.name.toUpperCase()}!</strong> <strong style="color:#e9d5ff;">${enemy.name}</strong> renasceu das estrelas com <strong>${fmt(enemy.hp)} HP</strong> e <strong>+20% ATK</strong>!`;
      }
      updateStatusVisuals();
      return true;
    }
    return false;
  }

  let turnIdx = 0;

  function stepBattle() {
    if (!battleActive) return;

    const aliveAllies = allies.filter(a => a.hp > 0);
    if (enemy.hp <= 0) {
      if (tryBossResurrection()) {
        setTimeout(stepBattle, getBattleDelay(780));
        return;
      }
      finishBattle(true);
      return;
    }
    if (aliveAllies.length === 0) {
      finishBattle(false);
      return;
    }

    const logEl = document.getElementById('battle-log');
    const enemyImg = document.getElementById('enemy-img');
    const enemyHpFill = document.getElementById('enemy-hp-fill');
    const enemyHpText = document.getElementById('enemy-hp-text');

    if (turnIdx < allies.length) {
      const ally = allies[turnIdx];
      const idx = turnIdx;
      turnIdx += 1;

      if (ally.hp <= 0) {
        stepBattle();
        return;
      }

      const { mult, label } = getElementMultiplier(ally.element, enemy.element);
      const elColor = ELEMENTS[ally.element].color;
      ally.turns += 1;
      const cd = ally.skillCooldown || 2;
      const isPermSilenced = Boolean(ally.permanentSilence);
      const wasSilenced = ally.silencedTurns > 0;
      if (wasSilenced) ally.silencedTurns -= 1;
      const isSkillTurn = !ally.skillStolen && !isPermSilenced && !wasSilenced && ((ally.turns - 1) % cd === 0);
      let activeMult = isSkillTurn ? ally.skillMult : 1.0;
      const effects = isSkillTurn ? (ally.skillEffects || []) : [];
      let d20Res = null;
      if (isSkillTurn && effects.some(ef => ef.type === 'd20_roll')) {
        d20Res = rollLyraD20(ally.mythicPassive?.id === 'dnd_advantage');
        activeMult = d20Res.mult;
        spawnD20Popup(d20Res);
      }
      const isTacticalNoDmg = isSkillTurn && activeMult <= 0;

      let extraCrit = isSkillTurn ? ally.skillCritBonus : 0;
      let executeMult = 1.0;
      let executeTriggered = false;
      for (const ef of effects) {
        if (ef.type === 'crit') extraCrit += Number(ef.value || 0);
        if (ef.type === 'execute' && !isTacticalNoDmg && (enemy.hp / enemy.maxHp) <= (ef.threshold || 0.40)) {
          executeMult += Number(ef.value || 0.35);
          executeTriggered = true;
        }
      }

      const atkBuffMult = 1 + (ally.atkBuffTurns > 0 ? ally.atkBuffPct : 0);
      if (ally.atkBuffTurns > 0) {
        ally.atkBuffTurns -= 1;
        if (ally.atkBuffTurns === 0) ally.atkBuffPct = 0;
      }
      const wasBlinded = ally.blindTurns > 0;
      const blindMult = wasBlinded ? Math.max(0.50, 1 - (ally.blindPct || 0.25)) : 1.0;
      if (wasBlinded) {
        ally.blindTurns -= 1;
        if (ally.blindTurns === 0) ally.blindPct = 0;
      }
      // 6★ Mythic Passives (Offensive Auras & Personal Scaling)
      const hikariAuraMult = allies.some(a => a.hp > 0 && a.mythicPassive?.id === 'team_atk_aura') ? 1.15 : 1.0;
      let kaelStackMult = 1.0;
      if (ally.mythicPassive?.id === 'immortal_flame') {
        if (enemy.dotTurns > 0 && (ally.flameStacks || 0) < 5) ally.flameStacks = (ally.flameStacks || 0) + 1;
        kaelStackMult = 1 + (ally.flameStacks || 0) * 0.08;
      }
      const raikaPierceMult = ally.mythicPassive?.id === 'void_double_strike' ? 1.15 : 1.0;
      const danteHighHpMult = (ally.mythicPassive?.id === 'eclipse_wound' && (enemy.hp / enemy.maxHp) > 0.50) ? 1.20 : 1.0;
      const critDmgMult = ally.mythicPassive?.id === 'immortal_flame' ? 2.0 : 1.5;

      const defBreakMult = 1 + (enemy.defBreakTurns > 0 ? enemy.defBreakPct : 0);
      const prestigeMult = getPrestigeDamageMult(state);
      const riftMult = (enemy.isUnderworld && mult > 1 && enemy.elementRiftBonus > 0) ? (1 + enemy.elementRiftBonus) : 1.0;
      const critChance = 0.16 + extraCrit;
      const isCrit = !isTacticalNoDmg && (Boolean(d20Res?.guaranteedCrit) || Math.random() < critChance);
      const variance = 0.92 + Math.random() * 0.16;
      const rawAllyDmg = isTacticalNoDmg
        ? 0
        : Math.max(1, Math.round(ally.atk * prestigeMult * atkBuffMult * blindMult * hikariAuraMult * kaelStackMult * raikaPierceMult * danteHighHpMult * activeMult * mult * riftMult * executeMult * defBreakMult * (isCrit ? critDmgMult : 1) * variance));
      let bossShieldAbsorbed = 0;
      if (rawAllyDmg > 0 && enemy.shield > 0) {
        bossShieldAbsorbed = Math.min(enemy.shield, rawAllyDmg);
        enemy.shield -= bossShieldAbsorbed;
      }
      let dmg = Math.max(0, rawAllyDmg - bossShieldAbsorbed);
      if (dmg > 0) enemy.hp = Math.max(0, enemy.hp - dmg);

      // Dante 6★ Mythic Passive: applies 50% Anti-Heal wound for 2 turns
      if (!isTacticalNoDmg && ally.mythicPassive?.id === 'eclipse_wound' && enemy.hp > 0) {
        enemy.antiHealTurns = 2;
      }
      // Raika 6★ Mythic Passive: 25% chance for Double Strike (+55% extra hit!)
      let raikaDoubleHit = 0;
      if (!isTacticalNoDmg && ally.mythicPassive?.id === 'void_double_strike' && enemy.hp > 0 && Math.random() < 0.25) {
        raikaDoubleHit = Math.max(1, Math.round(dmg * 0.55));
        enemy.hp = Math.max(0, enemy.hp - raikaDoubleHit);
        dmg += raikaDoubleHit;
      }

      // Chapter 3 Boss (3-3 Reflexo Radiante): reflects % of damage back to attacking ally
      let bossReflectedDmg = 0;
      if (dmg > 0 && enemy.reflectTurns > 0 && enemy.reflectPct > 0 && ally.hp > 0) {
        const rawRefl = Math.max(1, Math.round(dmg * enemy.reflectPct));
        let absRefl = 0;
        if (ally.shield > 0) {
          absRefl = Math.min(ally.shield, rawRefl);
          ally.shield -= absRefl;
        }
        bossReflectedDmg = Math.max(0, rawRefl - absRefl);
        ally.hp = Math.max(0, ally.hp - bossReflectedDmg);
        const aCard = document.getElementById(`ally-${idx}`);
        if (aCard) {
          const fill = aCard.querySelector('.hp-bar-fill');
          if (fill) fill.style.width = `${Math.max(0, Math.round((ally.hp / ally.maxHp) * 100))}%`;
          if (ally.hp <= 0) aCard.classList.add('ko');
        }
      }

      // Underworld Boss & Abissal Campaign Bosses: Enrage below 50% HP (+20% ATK)
      let justEnraged = false;
      if ((enemy.isUnderworld || enemy.hasEnrage) && !enemy.enraged && enemy.hp > 0 && (enemy.hp / enemy.maxHp) <= 0.50) {
        enemy.enraged = true;
        enemy.enrageMult = 1.20;
        justEnraged = true;
        document.getElementById('arena-box')?.classList.add('enraged');
        triggerArenaShake();
        showToast(`FÚRIA! ${enemy.name} despertou +20% ATK!`, 'error');
      }

      const updateAllyBar = (a, aIdx, flashHeal = false) => {
        const cardEl = document.getElementById(`ally-${aIdx}`);
        const fill = cardEl?.querySelector('.hp-bar-fill');
        if (fill) fill.style.width = `${Math.max(0, Math.round((a.hp / a.maxHp) * 100))}%`;
        if (flashHeal && cardEl) {
          cardEl.classList.remove('healed');
          void cardEl.offsetWidth;
          cardEl.classList.add('healed');
        }
      };

      const fxNotes = [];
      if (d20Res) {
        const advStr = d20Res.r2 !== null ? `[${d20Res.r1}, ${d20Res.r2}] → ` : '';
        fxNotes.push(`<strong style="color:${d20Res.color};">d20 ${advStr}${d20Res.roll} (${d20Res.tierName})</strong>`);
        if (d20Res.defBreak > 0 && enemy.hp > 0) {
          enemy.defBreakPct = Math.max(enemy.defBreakPct, d20Res.defBreak);
          enemy.defBreakTurns = Math.max(enemy.defBreakTurns, d20Res.defBreakTurns || 2);
          fxNotes.push(`<span style="color:#c084fc;">Quebra DEF -${Math.round(d20Res.defBreak * 100)}%</span>`);
        }
        if (d20Res.selfShield > 0 && ally.hp > 0) {
          const sh = Math.max(1, Math.round(ally.maxHp * d20Res.selfShield));
          ally.shield = Math.max(ally.shield, sh);
          fxNotes.push(`<span style="color:#38bdf8;">Escudo +${fmt(sh)}</span>`);
        }
        if (d20Res.teamAtkBuff > 0) {
          allies.forEach(a => {
            if (a.hp > 0) {
              a.atkBuffPct = Math.max(a.atkBuffPct, d20Res.teamAtkBuff);
              a.atkBuffTurns = Math.max(a.atkBuffTurns, 2);
            }
          });
          fxNotes.push(`<span style="color:#fde047;">Equipe +${Math.round(d20Res.teamAtkBuff * 100)}% ATK</span>`);
        }
      }
      if (raikaDoubleHit > 0) fxNotes.push(`<span style="color:#4ade80;">Golpe Duplo (+${fmt(raikaDoubleHit)})</span>`);
      if (bossReflectedDmg > 0) fxNotes.push(`<span style="color:#fef3c7;">Reflexo -${fmt(bossReflectedDmg)}</span>`);
      if (wasBlinded && !isTacticalNoDmg) fxNotes.push(`<span style="color:#e9d5ff;">Cegado</span>`);
      if (ally.mythicPassive?.id === 'tidal_regen' && ally.hp > 0) {
        const liv = allies.filter(a => a.hp > 0).sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
        if (liv[0]) {
          const rh = Math.max(1, Math.round(liv[0].maxHp * 0.06));
          liv[0].hp = Math.min(liv[0].maxHp, liv[0].hp + rh);
          updateAllyBar(liv[0], allies.indexOf(liv[0]), true);
          fxNotes.push(`<span style="color:#38bdf8;">Graça das Marés +${fmt(rh)}</span>`);
        }
      }
      if (executeTriggered) fxNotes.push(`<span style="color:#f97316;">💥 EXECUÇÃO!</span>`);

      // Modular Skill Effects
      if (isSkillTurn && ally.hp > 0 && effects.length > 0) {
        for (const ef of effects) {
          const val = Number(ef.value || 0);
          if (ef.type === 'lifesteal' && val > 0) {
            const healed = Math.max(1, Math.round(dmg * val));
            ally.hp = Math.min(ally.maxHp, ally.hp + healed);
            updateAllyBar(ally, idx, true);
            fxNotes.push(`<span style="color:#fb7185;">🩸 +${fmt(healed)} HP</span>`);
          } else if (ef.type === 'shield' && val > 0) {
            const sh = Math.max(1, Math.round(ally.maxHp * val));
            ally.shield = Math.max(ally.shield, sh);
            fxNotes.push(`<span style="color:#38bdf8;">🛡️ Escudo +${fmt(sh)}</span>`);
          } else if (ef.type === 'shield_team' && val > 0) {
            allies.forEach(a => {
              if (a.hp > 0) {
                const sh = Math.max(1, Math.round(a.maxHp * val));
                a.shield = Math.max(a.shield, sh);
              }
            });
            fxNotes.push(`<span style="color:#38bdf8;">🛡️ Escudo Grupo +${Math.round(val * 100)}%</span>`);
          } else if (ef.type === 'atk_buff' && val > 0) {
            const t = ef.turns || 2;
            allies.forEach(a => {
              if (a.hp > 0) {
                a.atkBuffPct = Math.max(a.atkBuffPct, val);
                a.atkBuffTurns = Math.max(a.atkBuffTurns, t);
              }
            });
            fxNotes.push(`<span style="color:#facc15;">⚔️ Equipe +${Math.round(val * 100)}% ATK</span>`);
          } else if (ef.type === 'def_break' && val > 0) {
            const t = ef.turns || 2;
            enemy.defBreakPct = Math.max(enemy.defBreakPct, val);
            enemy.defBreakTurns = Math.max(enemy.defBreakTurns, t);
            fxNotes.push(`<span style="color:#c084fc;">💔 Quebra DEF -${Math.round(val * 100)}%</span>`);
          } else if (ef.type === 'dot' && val > 0) {
            const t = ef.turns || 2;
            const tick = Math.max(1, Math.round(ally.atk * prestigeMult * atkBuffMult * val));
            enemy.dotDmg = Math.max(enemy.dotDmg, tick);
            enemy.dotTurns = Math.max(enemy.dotTurns, t);
            fxNotes.push(`<span style="color:#fb923c;">🔥 Dano Contínuo (${fmt(tick)}/t)</span>`);
          } else if (ef.type === 'heal_ally' && val > 0) {
            const living = allies.filter(a => a.hp > 0);
            living.sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
            const tAlly = living[0];
            if (tAlly) {
              const healed = Math.round(tAlly.maxHp * val);
              tAlly.hp = Math.min(tAlly.maxHp, tAlly.hp + healed);
              updateAllyBar(tAlly, allies.indexOf(tAlly), true);
              fxNotes.push(`<span style="color:#4ade80;">💚 Curou ${tAlly.name} +${fmt(healed)}</span>`);
            }
          } else if (ef.type === 'heal_team' && val > 0) {
            allies.forEach((a, i) => {
              if (a.hp > 0) {
                a.hp = Math.min(a.maxHp, a.hp + Math.round(a.maxHp * val));
                updateAllyBar(a, i, true);
              }
            });
            fxNotes.push(`<span style="color:#4ade80;">💖 Cura Grupo +${Math.round(val * 100)}%</span>`);
          } else if (ef.type === 'revive') {
            let revivedName = null;
            const fallen = allies.find(a => a.hp <= 0);
            if (fallen) {
              const fIdx = allies.indexOf(fallen);
              fallen.hp = Math.max(1, Math.round(fallen.maxHp * (ef.revivePct || 0.35)));
              document.getElementById(`ally-${fIdx}`)?.classList.remove('ko');
              updateAllyBar(fallen, fIdx, true);
              revivedName = fallen.name;
            }
            if (val > 0) {
              allies.forEach((a, i) => {
                if (a.hp > 0 && a.name !== revivedName) {
                  a.hp = Math.min(a.maxHp, a.hp + Math.round(a.maxHp * val));
                  updateAllyBar(a, i, true);
                }
              });
            }
            fxNotes.push(revivedName
              ? `<span style="color:#38bdf8;">✨ RESSUSCITOU ${revivedName} + Cura!</span>`
              : `<span style="color:#4ade80;">💖 Cura Grupo +${Math.round(val * 100)}%</span>`);
          } else if (ef.type === 'cleanse') {
            let cleansed = 0;
            allies.forEach(a => {
              if (a.hp > 0 && (a.silencedTurns > 0 || a.blindTurns > 0)) {
                a.silencedTurns = 0;
                a.blindTurns = 0;
                a.blindPct = 0;
                cleansed += 1;
              }
            });
            fxNotes.push(cleansed > 0
              ? `<span style="color:#fef08a;">Purificou penalidades (${cleansed})</span>`
              : `<span style="color:#fef08a;">Purificação Sagrada</span>`);
          }
        }
      }

      // Legacy heal fields (100% backward compatibility with existing characters)
      let healText = fxNotes.length ? ` (${fxNotes.join(' • ')})` : '';
      if (isSkillTurn && ally.hp > 0 && effects.length === 0) {
        if (ally.skillHealMode === 'lowest') {
          const living = allies.filter(a => a.hp > 0);
          living.sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
          const targetAlly = living[0];
          if (targetAlly) {
            const tIdx = allies.indexOf(targetAlly);
            const healed = Math.round(targetAlly.maxHp * ally.skillHealRatio);
            targetAlly.hp = Math.min(targetAlly.maxHp, targetAlly.hp + healed);
            updateAllyBar(targetAlly, tIdx);
            healText = ` <span style="color:#4ade80;">(Curou ${targetAlly.name} +${fmt(healed)} HP!)</span>`;
          }
        } else if (ally.skillHealMode === 'team_revive') {
          let revivedName = null;
          const fallen = allies.find(a => a.hp <= 0);
          if (fallen && ally.skillRevivePct > 0) {
            const fIdx = allies.indexOf(fallen);
            fallen.hp = Math.max(1, Math.round(fallen.maxHp * ally.skillRevivePct));
            document.getElementById(`ally-${fIdx}`)?.classList.remove('ko');
            updateAllyBar(fallen, fIdx);
            revivedName = fallen.name;
          }
          allies.forEach((a, i) => {
            if (a.hp > 0 && a.name !== revivedName) {
              a.hp = Math.min(a.maxHp, a.hp + Math.round(a.maxHp * ally.skillHealRatio));
              updateAllyBar(a, i);
            }
          });
          healText = revivedName
            ? ` <span style="color:#38bdf8;">(Cura em Grupo + RESSUSCITOU ${revivedName}!)</span>`
            : ` <span style="color:#4ade80;">(Curou toda a equipe +${Math.round(ally.skillHealRatio * 100)}%!)</span>`;
        } else if (ally.skillHealPct > 0) {
          const healed = Math.round(ally.maxHp * ally.skillHealPct);
          ally.hp = Math.min(ally.maxHp, ally.hp + healed);
          updateAllyBar(ally, idx);
          healText = ` <span style="color:#4ade80;">(+${fmt(healed)} HP)</span>`;
        }
      }

      const allyEl = document.getElementById(`ally-${idx}`);
      allyEl?.classList.add('attacking');
      if (!isTacticalNoDmg) enemyImg?.classList.add('hit');
      setTimeout(() => {
        allyEl?.classList.remove('attacking');
        enemyImg?.classList.remove('hit');
      }, 220);

      if (isSkillTurn && ally.rarity >= 5) {
        triggerSkillCutIn(ally, elColor);
      }

      if (isTacticalNoDmg) {
        sfx.click();
      } else {
        sfx.hit(isSkillTurn || mult > 1 || isCrit);
        spawnHitSlash(elColor);
        if (isCrit || (isSkillTurn && ally.rarity >= 5)) triggerArenaShake();
        spawnFloatingDmg(
          `-${fmt(dmg)}${isCrit ? ' CRIT!' : ''}`,
          elColor,
          isSkillTurn || isCrit
        );
      }

      updateStatusVisuals();

      if (enemyHpFill) enemyHpFill.style.width = `${Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100))}%`;
      if (enemyHpText) enemyHpText.textContent = `${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}`;
      if (logEl) {
        if (isTacticalNoDmg) {
          logEl.innerHTML = `<strong>${ally.name}</strong> ativou <strong style="color:${elColor};">${ally.skill}</strong>!${healText}`;
        } else {
          const moveTxt = isSkillTurn
            ? `usou <strong style="color:${elColor};">${ally.skill}</strong>`
            : (isPermSilenced
              ? `atacou <span style="color:#fda4af;">(Silêncio Eterno)</span>`
              : (wasSilenced ? `atacou <span style="color:#6ee7b7;">(Silenciado)</span>` : `atacou`));
          const riftTag = riftMult > 1 ? ` <span style="color:#fde047;font-weight:800;">(Fenda +25%)</span>` : '';
          const furyTag = justEnraged ? ` <strong style="color:#fb7185;">FÚRIA DO SUBMUNDO (+20% ATK)!</strong>` : '';
          logEl.innerHTML = `<strong>${ally.name}</strong> ${moveTxt} e causou <strong style="color:${elColor};font-size:13px;">${fmt(dmg)}</strong>!${healText}${riftTag} ${label ? `<span style="color:#4ade80;margin-left:4px;">${label}</span>` : ''}${furyTag}`;
        }
      }
    } else {
      // Enemy attacks a random living ally
      turnIdx = 0;
      enemy.turns += 1;
      const target = aliveAllies[Math.floor(Math.random() * aliveAllies.length)];
      const targetIndex = allies.indexOf(target);
      const { mult } = getElementMultiplier(enemy.element, target.element);
      const useStolen = Boolean(enemy.stolenSkill && enemy.turns % 2 === 1);
      const stolenMult = useStolen ? enemy.stolenSkill.mult : 1.0;
      const bossNoDmg = useStolen && stolenMult <= 0;
      const bossAtkMult = (1 + (enemy.atkBuffTurns > 0 ? enemy.atkBuffPct : 0)) * (enemy.enrageMult || 1.0) * (enemy.reviveAtkMult || 1.0);

      let bossCritBonus = 0;
      let bossExecMult = 1.0;
      let bossDefPierce = 1.0;
      const bossFxNotes = [];
      if (useStolen) {
        for (const ef of (enemy.stolenSkill.effects || [])) {
          if (ef.type === 'crit') bossCritBonus += Number(ef.value || 0.2);
          if (ef.type === 'execute' && (target.hp / target.maxHp) <= 0.40) bossExecMult += 0.25;
          if (ef.type === 'def_break') bossDefPierce = 1.22;
        }
      }

      const bossCrit = !bossNoDmg && bossCritBonus > 0 && Math.random() < (0.12 + bossCritBonus);
      // Elena Ascendida 6★ Mythic Passive (Bastião da Alvorada): -15% incoming team damage while alive
      const elenaDmgRedMult = allies.some(a => a.hp > 0 && a.mythicPassive?.id === 'dawn_bastion') ? 0.85 : 1.0;
      const mitigated = Math.max(12, enemy.atk * bossAtkMult - target.def * 0.35);
      const rawDmg = bossNoDmg
        ? 0
        : Math.max(1, Math.round(mitigated * stolenMult * bossExecMult * bossDefPierce * (bossCrit ? 1.35 : 1) * mult * elenaDmgRedMult * (0.9 + Math.random() * 0.2)));
      let absorbed = 0;
      if (rawDmg > 0 && target.shield > 0) {
        absorbed = Math.min(target.shield, rawDmg);
        target.shield -= absorbed;
      }
      const dmg = Math.max(0, rawDmg - absorbed);
      target.hp = Math.max(0, target.hp - dmg);

      // Britta 6★ Mythic Passive (Espírito da Colina): reflects 25% of damage taken back to attacker
      if (dmg > 0 && target.mythicPassive?.id === 'hill_fortress' && enemy.hp > 0) {
        const refl = Math.max(1, Math.round(dmg * 0.25));
        enemy.hp = Math.max(0, enemy.hp - refl);
        if (enemyHpFill) enemyHpFill.style.width = `${Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100))}%`;
        if (enemyHpText) enemyHpText.textContent = `${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}`;
        bossFxNotes.push(`Britta refletiu ${fmt(refl)}!`);
      }

      const bossHealMult = enemy.antiHealTurns > 0 ? 0.50 : 1.0;
      if (useStolen) {
        for (const ef of (enemy.stolenSkill.effects || [])) {
          if (ef.type === 'lifesteal' && dmg > 0) {
            const h = Math.max(1, Math.round(dmg * 0.30 * bossHealMult));
            enemy.hp = Math.min(enemy.maxHp, enemy.hp + h);
            bossFxNotes.push(`🩸 +${fmt(h)} HP`);
          } else if (ef.type === 'shield' || ef.type === 'shield_team') {
            const sh = Math.round(enemy.maxHp * (ef.type === 'shield_team' ? 0.08 : 0.12));
            enemy.shield = Math.max(enemy.shield, sh);
            bossFxNotes.push(`🛡️ Escudo +${fmt(sh)}`);
          } else if (ef.type === 'atk_buff') {
            enemy.atkBuffPct = 0.18;
            enemy.atkBuffTurns = 2;
            bossFxNotes.push(`⚔️ +18% ATK`);
          } else if (ef.type === 'heal_ally' || ef.type === 'heal_team' || ef.type === 'revive') {
            const h = Math.round(enemy.maxHp * 0.08 * bossHealMult);
            enemy.hp = Math.min(enemy.maxHp, enemy.hp + h);
            bossFxNotes.push(`💚 Curou +${fmt(h)} HP`);
          } else if (ef.type === 'dot' && target.hp > 0) {
            const burn = Math.max(4, Math.round(enemy.atk * 0.18));
            target.hp = Math.max(0, target.hp - burn);
            bossFxNotes.push(`🔥 Queimadura -${fmt(burn)}`);
          }
        }
        if (enemyHpFill) enemyHpFill.style.width = `${Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100))}%`;
        if (enemyHpText) enemyHpText.textContent = `${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}`;
      }
      if (enemy.atkBuffTurns > 0) {
        enemy.atkBuffTurns -= 1;
        if (enemy.atkBuffTurns === 0) enemy.atkBuffPct = 0;
      }

      // Underworld Boss: Dreno Abissal (Lv.10+ heals 8% of damage dealt; halved by Dante's Anti-Heal)
      if (enemy.isUnderworld && enemy.hasAbyssDrain && dmg > 0 && enemy.hp > 0) {
        const drainHeal = Math.max(1, Math.round(dmg * 0.08 * bossHealMult));
        enemy.hp = Math.min(enemy.maxHp, enemy.hp + drainHeal);
        if (enemyHpFill) enemyHpFill.style.width = `${Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100))}%`;
        if (enemyHpText) enemyHpText.textContent = `${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}`;
        bossFxNotes.push(`Dreno Abissal +${fmt(drainHeal)} HP${bossHealMult < 1 ? ' (-50%)' : ''}`);
      }
      if (enemy.antiHealTurns > 0) enemy.antiHealTurns -= 1;

      // Underworld Boss Milestone (Lv.5, 10, 15...): Onda do Abismo AoE every 3 enemy turns
      const useMilestoneAoe = Boolean(enemy.isUnderworld && enemy.isMilestone && (enemy.turns % 3 === 1));
      if (useMilestoneAoe) {
        const aoeDmg = Math.max(12, Math.round(enemy.atk * 0.26 * (enemy.enrageMult || 1.0)));
        allies.forEach((al, idx) => {
          if (al.hp <= 0 || idx === targetIndex) return;
          let abs = 0;
          if (al.shield > 0) {
            abs = Math.min(al.shield, aoeDmg);
            al.shield -= abs;
          }
          const real = Math.max(0, aoeDmg - abs);
          al.hp = Math.max(0, al.hp - real);
          const el = document.getElementById(`ally-${idx}`);
          if (el) {
            const fill = el.querySelector('.hp-bar-fill');
            if (fill) fill.style.width = `${Math.max(0, Math.round((al.hp / al.maxHp) * 100))}%`;
            if (al.hp <= 0) el.classList.add('ko');
          }
        });
        bossFxNotes.push('Onda do Abismo (área!)');
        triggerArenaShake();
      }

      // Chapter 2 & 3 Boss Abilities (triggers every N enemy turns)
      const useBossAbility = Boolean(enemy.bossAbility && (enemy.turns % (enemy.bossAbility.every || 3) === 1));
      let justActivatedReflect = false;
      if (useBossAbility) {
        const ab = enemy.bossAbility;
        if (ab.type === 'shield_bark') {
          const sh = Math.round(enemy.maxHp * (ab.value || 0.18));
          enemy.shield = Math.max(enemy.shield, sh);
          bossFxNotes.push(`${ab.name}: Escudo +${fmt(sh)}`);
        } else if (ab.type === 'toxic_mist' || ab.type === 'emerald_roar') {
          if (ab.type === 'emerald_roar') {
            enemy.atkBuffPct = ab.value || 0.25;
            enemy.atkBuffTurns = 2;
          }
          const splashRatio = ab.type === 'toxic_mist' ? (ab.value || 0.24) : 0.22;
          const splashDmg = Math.max(10, Math.round(enemy.atk * splashRatio));
          allies.forEach((al, idx) => {
            if (al.hp <= 0 || idx === targetIndex) return;
            let abs = 0;
            if (al.shield > 0) {
              abs = Math.min(al.shield, splashDmg);
              al.shield -= abs;
            }
            const real = Math.max(0, splashDmg - abs);
            al.hp = Math.max(0, al.hp - real);
            const el = document.getElementById(`ally-${idx}`);
            if (el) {
              const fill = el.querySelector('.hp-bar-fill');
              if (fill) fill.style.width = `${Math.max(0, Math.round((al.hp / al.maxHp) * 100))}%`;
              if (al.hp <= 0) el.classList.add('ko');
            }
          });
          bossFxNotes.push(ab.type === 'toxic_mist' ? `${ab.name}: veneno em área!` : `${ab.name}: +25% ATK e dano em área!`);
        } else if (ab.type === 'ancestral_silence') {
          const sTurns = ab.turns || 2;
          allies.forEach(al => {
            if (al.hp > 0 && !al.silenceImmune) al.silencedTurns = sTurns;
          });
          bossFxNotes.push(`${ab.name}: grupo silenciado por ${sTurns} rodadas!`);
        } else if (ab.type === 'radiant_reflect') {
          enemy.reflectPct = ab.value || 0.20;
          enemy.reflectTurns = ab.turns || 2;
          justActivatedReflect = true;
          bossFxNotes.push(`${ab.name}: reflete ${Math.round(enemy.reflectPct * 100)}% do dano (${enemy.reflectTurns}t)!`);
        } else if (ab.type === 'blinding_flare') {
          const bTurns = ab.turns || 2;
          const bPct = ab.value || 0.25;
          const splashDmg = Math.max(12, Math.round(enemy.atk * (ab.splash || 0.20) * bossAtkMult * elenaDmgRedMult));
          allies.forEach((al, idx) => {
            if (al.hp <= 0) return;
            al.blindTurns = Math.max(al.blindTurns, bTurns);
            al.blindPct = Math.max(al.blindPct, bPct);
            if (idx === targetIndex) return;
            let abs = 0;
            if (al.shield > 0) {
              abs = Math.min(al.shield, splashDmg);
              al.shield -= abs;
            }
            const real = Math.max(0, splashDmg - abs);
            al.hp = Math.max(0, al.hp - real);
            const el = document.getElementById(`ally-${idx}`);
            if (el) {
              const fill = el.querySelector('.hp-bar-fill');
              if (fill) fill.style.width = `${Math.max(0, Math.round((al.hp / al.maxHp) * 100))}%`;
              if (al.hp <= 0) el.classList.add('ko');
            }
          });
          bossFxNotes.push(`${ab.name}: grupo cegado -${Math.round(bPct * 100)}% ATK (${bTurns}t) e dano em área!`);
        } else if (ab.type === 'solar_grace') {
          const healAmt = Math.max(1, Math.round(enemy.maxHp * (ab.healPct || 0.15) * bossHealMult));
          const shAmt = Math.max(1, Math.round(enemy.maxHp * (ab.shieldPct || 0.12)));
          enemy.hp = Math.min(enemy.maxHp, enemy.hp + healAmt);
          enemy.shield = Math.max(enemy.shield, shAmt);
          if (enemyHpFill) enemyHpFill.style.width = `${Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100))}%`;
          if (enemyHpText) enemyHpText.textContent = `${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}`;
          spawnFloatingDmg(`+${fmt(healAmt)} HP`, '#fef08a', false);
          bossFxNotes.push(`${ab.name}: +${fmt(healAmt)} HP${bossHealMult < 1 ? ' (-50%)' : ''} e Escudo +${fmt(shAmt)}`);
        } else if (ab.type === 'celestial_resurrection') {
          const splashDmg = Math.max(14, Math.round(enemy.atk * (ab.splash || 0.24) * bossAtkMult * elenaDmgRedMult));
          allies.forEach((al, idx) => {
            if (al.hp <= 0 || idx === targetIndex) return;
            let abs = 0;
            if (al.shield > 0) {
              abs = Math.min(al.shield, splashDmg);
              al.shield -= abs;
            }
            const real = Math.max(0, splashDmg - abs);
            al.hp = Math.max(0, al.hp - real);
            const el = document.getElementById(`ally-${idx}`);
            if (el) {
              const fill = el.querySelector('.hp-bar-fill');
              if (fill) fill.style.width = `${Math.max(0, Math.round((al.hp / al.maxHp) * 100))}%`;
              if (al.hp <= 0) el.classList.add('ko');
            }
          });
          bossFxNotes.push(`Golpe Solar em área!`);
        }
        triggerArenaShake();
      }
      if (!justActivatedReflect && enemy.reflectTurns > 0) {
        enemy.reflectTurns -= 1;
        if (enemy.reflectTurns === 0) enemy.reflectPct = 0;
      }

      sfx.hit((useStolen && !bossNoDmg) || useBossAbility);
      if (useStolen && !bossNoDmg) triggerArenaShake();
      updateStatusVisuals();
      const allyEl = document.getElementById(`ally-${targetIndex}`);
      if (allyEl) {
        const fill = allyEl.querySelector('.hp-bar-fill');
        if (fill) fill.style.width = `${Math.max(0, Math.round((target.hp / target.maxHp) * 100))}%`;
        if (target.hp <= 0) allyEl.classList.add('ko');
      }

      // Tick enemy debuffs & DoT at end of enemy turn
      let dotNote = '';
      if (enemy.defBreakTurns > 0) {
        enemy.defBreakTurns -= 1;
        if (enemy.defBreakTurns === 0) enemy.defBreakPct = 0;
      }
      if (enemy.dotTurns > 0 && enemy.hp > 0) {
        enemy.dotTurns -= 1;
        enemy.hp = Math.max(0, enemy.hp - enemy.dotDmg);
        if (enemyHpFill) enemyHpFill.style.width = `${Math.max(0, Math.round((enemy.hp / enemy.maxHp) * 100))}%`;
        if (enemyHpText) enemyHpText.textContent = `${fmt(enemy.hp)} / ${fmt(enemy.maxHp)}`;
        spawnFloatingDmg(`-${fmt(enemy.dotDmg)} 🔥`, '#fb923c', false);
        dotNote = ` <span style="color:#fb923c;">(🔥 Dano contínuo -${fmt(enemy.dotDmg)} no boss!)</span>`;
        if (enemy.dotTurns === 0) enemy.dotDmg = 0;
      }

      if (logEl) {
        const shieldNote = absorbed > 0 ? ` <span style="color:#38bdf8;">(🛡️ Escudo absorveu ${fmt(absorbed)}!)</span>` : '';
        const bossFxTxt = bossFxNotes.length ? ` <span style="color:#fda4af;">(${bossFxNotes.join(' • ')})</span>` : '';
        if (useStolen && bossNoDmg) {
          logEl.innerHTML = `<strong style="color:#fb7185;">${enemy.name}</strong> usou a skill roubada <strong style="color:#fde047;">${enemy.stolenSkill.name}</strong>!${bossFxTxt}${dotNote}`;
        } else if (useStolen) {
          logEl.innerHTML = `<strong style="color:#fb7185;">${enemy.name}</strong> usou <strong style="color:#fde047;">${enemy.stolenSkill.name}</strong> (roubada!) em <strong>${target.name}</strong> por <strong style="color:#fb7185;">${fmt(dmg)}</strong>${bossCrit ? ' CRIT!' : ''}!${bossFxTxt}${shieldNote}${dotNote}`;
        } else {
          logEl.innerHTML = `<strong style="color:#fb7185;">${enemy.name}</strong> atacou <strong>${target.name}</strong> por <strong style="color:#fb7185;">${fmt(dmg)}</strong>!${bossFxTxt}${shieldNote}${dotNote}`;
        }
      }
    }

    setTimeout(stepBattle, getBattleDelay(620));
  }

  function finishBattle(won) {
    battleActive = false;
    sfx.setBgmMode('lobby');
    if (won) {
      sfx.victory();
      if (stage.wagerContract) {
        const wc = stage.wagerContract;
        if (wc.tier === 'extreme') {
          openExtremeWagerPicker(wc);
          return;
        }
        const rew = grantBossWagerReward(state, wc.tier);
        updateHUD();
        const cardsHtml = rew.results.map(item => `
          <div style="display:flex;align-items:center;gap:10px;background:#0f172a;border:1.5px solid ${RARITIES[item.char.rarity].color};border-radius:12px;padding:8px 10px;text-align:left;">
            <div class="col-card rarity-${item.char.rarity}" style="width:52px;height:52px;border-radius:10px;flex-shrink:0;">
              <div class="img-clip"><img class="face-focus" src="${resolveAsset(item.char.img)}" alt="${item.char.name}" style="${faceStyle(item.char, 1.35)}" /></div>
            </div>
            <div>
              <div style="font-size:13px;font-weight:900;color:#fff;">${item.char.name}</div>
              <div style="font-size:11px;color:#fde047;">${starsStr(item.char.rarity)} ${RARITIES[item.char.rarity].name}</div>
              <div style="font-size:10px;color:${item.isNew ? '#fde047' : '#4ade80'};font-weight:800;">${item.isNew ? 'NOVO PERSONAGEM!' : 'Cópia extra para Fusão!'}</div>
            </div>
          </div>
        `).join('');
        openModal(`
          <div class="modal-box" style="text-align:center;">
            <div>${ICONS.trophy}</div>
            <h2 style="color:#fde047;margin:4px 0;">CONTRATO CUMPRIDO!</h2>
            <p style="font-size:12px;color:#cbd5e1;margin-bottom:10px;">
              Você venceu <strong>${wc.bossName}</strong> (${wc.tierLabel})!
            </p>
            <div style="display:flex;flex-direction:column;gap:7px;margin-bottom:12px;">${cardsHtml}</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <button class="btn btn-ghost" id="btn-wager-done">Voltar</button>
              <button class="btn btn-gold" id="btn-wager-again">Nova Aposta</button>
            </div>
          </div>
        `);
        document.getElementById('btn-wager-done').onclick = () => { closeModal(); renderScreen(); };
        document.getElementById('btn-wager-again').onclick = () => openBossWagerModal();
        return;
      }
      if (stage.isUnderworld) {
        const rew = completeUnderworldVictory(state);
        updateHUD();
        openModal(`
          <div class="modal-box" style="text-align:center;">
            <div>${ICONS.trophy}</div>
            <h2 style="color:#fb7185;margin:4px 0;">CHEFE DO SUBMUNDO DERROTADO!</h2>
            <p style="font-size:12px;color:#cbd5e1;margin-bottom:10px;">
              Você venceu <strong>${stage.enemyName} (Nv. ${rew.defeatedLevel})</strong>!<br/>
              <span style="color:#fda4af;">Ele aprendeu com a derrota e renasceu no <strong>Nível ${rew.nextLevel}</strong>!</span>
            </p>
            <div style="background:#0f172a;border-radius:12px;padding:12px;margin-bottom:12px;font-size:13px;line-height:1.9;">
              <div>${ICONS.energy} Energia: <strong style="color:#facc15;">+${fmt(rew.energyEarned)}</strong></div>
              <div>${ICONS.gold} Ouro: <strong style="color:#4ade80;">+${fmt(rew.goldEarned)}G</strong></div>
              <div>${ICONS.gem} Diamantes: <strong style="color:#38bdf8;">+${fmt(rew.gemsEarned)}</strong></div>
              <div>${ICONS.star} Experiência: <strong>+${fmt(rew.xpEarned)} XP</strong></div>
              ${rew.leveledUp ? '<div style="color:#fde047;font-weight:900;margin-top:4px;">SUBIU DE NÍVEL! (+50 Gemas e +20 Energia!)</div>' : ''}
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <button class="btn btn-ghost" id="btn-vic-back">Voltar</button>
              <button class="btn btn-danger" id="btn-vic-uw-next">Desafiar Nv.${rew.nextLevel}</button>
            </div>
          </div>
        `);
        document.getElementById('btn-vic-back').onclick = () => { closeModal(); renderScreen(); };
        document.getElementById('btn-vic-uw-next').onclick = () => startAutoBattle(null, true);
        return;
      }
      const dId = stage.difficultyId || 'normal';
      const rew = completeStageVictory(state, stage.id, dId);
      updateHUD();
      const nextStage = STAGES.find(s => s.id === stage.id + 1);
      const unlockDiffHtml = rew.unlockedDifficulty
        ? `<div style="margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(250,204,21,0.16);border:1px solid ${rew.unlockedDifficulty.color};color:${rew.unlockedDifficulty.color};font-size:12px;font-weight:900;">Nova Dificuldade Liberada: ${rew.unlockedDifficulty.label} (${rew.unlockedDifficulty.short})!</div>`
        : '';

      openModal(`
        <div class="modal-box" style="text-align:center;">
          <div>${ICONS.trophy}</div>
          <h2 style="color:#fde047;margin:4px 0;">VITÓRIA!</h2>
          <p style="font-size:12px;color:#cbd5e1;margin-bottom:12px;">Você derrotou <strong>${stage.enemyName}</strong>${dId !== 'normal' ? ` (${stage.difficultyLabel})` : ''}!</p>
          <div style="background:#0f172a;border-radius:12px;padding:12px;margin-bottom:12px;font-size:13px;line-height:1.9;">
            <div>${ICONS.gold} Ouro: <strong style="color:#4ade80;">+${fmt(rew.goldEarned)}G</strong></div>
            <div>${ICONS.gem} Gemas: <strong style="color:#38bdf8;">+${fmt(rew.gemsEarned)}</strong> ${rew.isFirstClear ? '<span style="color:#fde047;">(Bônus 1ª vez!)</span>' : ''}</div>
            <div>${ICONS.star} Experiência: <strong>+${fmt(rew.xpEarned)} XP</strong></div>
            ${rew.leveledUp ? '<div style="color:#fde047;font-weight:900;margin-top:4px;">SUBIU DE NÍVEL! (+50 Gemas e +20 Energia!)</div>' : ''}
            ${unlockDiffHtml}
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button class="btn btn-ghost" id="btn-vic-back">Voltar</button>
            ${nextStage
              ? `<button class="btn btn-green" id="btn-vic-next">Próxima (${nextStage.code})</button>`
              : `<button class="btn btn-gold" id="btn-vic-again">Lutar de Novo</button>`
            }
          </div>
        </div>
      `);

      document.getElementById('btn-vic-back').onclick = () => { closeModal(); renderScreen(); };
      document.getElementById('btn-vic-next')?.addEventListener('click', () => startAutoBattle(nextStage.id, false, null, dId));
      document.getElementById('btn-vic-again')?.addEventListener('click', () => startAutoBattle(stage.id, false, null, dId));
    } else {
      sfx.defeat();
      const wagerLostTxt = stage.wagerContract
        ? `<div style="margin:8px 0;padding:8px;border-radius:10px;background:rgba(225,29,72,0.16);border:1px solid #fb7185;font-size:12px;color:#ffe4e6;font-weight:800;">Aposta perdida: ${fmt(stage.wagerContract.amount)}${stage.wagerContract.currency === 'gems' ? ' Diamantes' : 'G'} consumidos pelo Abismo.</div>`
        : '';
      openModal(`
        <div class="modal-box" style="text-align:center;">
          <h2 style="color:#fb7185;margin:4px 0;">DERROTA</h2>
          ${wagerLostTxt}
          <p style="font-size:12px;color:#cbd5e1;margin-bottom:14px;">
            <strong>${stage.enemyName}</strong> foi muito forte desta vez!<br/>
            Dica: suba o nível dos seus personagens, funda cópias repetidas ou ajuste a composição elemental!
          </p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button class="btn btn-ghost" id="btn-def-back">Voltar</button>
            <button class="btn btn-purple" id="btn-def-gacha">Ir ao Gacha</button>
          </div>
        </div>
      `);
      document.getElementById('btn-def-back').onclick = () => { closeModal(); renderScreen(); };
      document.getElementById('btn-def-gacha').onclick = () => { closeModal(); setTab('gacha'); };
    }
  }

  setTimeout(stepBattle, 500);
}

// ==========================================
// 5. QUESTS, BUILDINGS & ACHIEVEMENTS SCREEN
// ==========================================
function formatDurationShort(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function renderQuests() {
  const today = new Date().toISOString().slice(0, 10);
  const dailyAvailable = state.dailyBonusClaimedDate !== today;
  const claimableAch = countClaimableAchievements(state);
  const buildingsUnlocked = (state.level || 1) >= BUILDINGS_UNLOCK_LEVEL || (state.prestigeResets || 0) > 0;
  const pending = getPendingBuildingIncome(state);
  const expStatus = getActiveExpeditionStatus(state);
  const hasBuildingLoot = buildingsUnlocked && (pending.gold >= 1 || pending.gems >= 1);
  const hasUnreadRaid = Boolean(state.lastRaidReport && !state.lastRaidReport.seen);
  const hasBuildingAlert = hasBuildingLoot || Boolean(expStatus?.done) || hasUnreadRaid;

  const subTabsHtml = `
    <div class="sub-tabs-3">
      <button class="sub-tab-btn ${questsSubTab === 'quests' ? 'active' : ''}" data-qtab="quests">
        ${ICONS.scroll} Missões
      </button>
      <button class="sub-tab-btn ${questsSubTab === 'buildings' ? 'active' : ''}" data-qtab="buildings">
        ${ICONS.castle} Prédios${buildingsUnlocked ? '' : ' 🔒'}
        ${hasBuildingAlert ? '<span class="tab-count-badge">!</span>' : ''}
      </button>
      <button class="sub-tab-btn ${questsSubTab === 'achievements' ? 'active' : ''}" data-qtab="achievements">
        ${ICONS.trophySm} Metas
        ${claimableAch > 0 ? `<span class="tab-count-badge">${claimableAch}</span>` : ''}
      </button>
    </div>
  `;

  let bodyHtml = '';

  if (questsSubTab === 'quests') {
    const questsHtml = QUICK_QUESTS.map(q => {
      const locked = state.level < q.minLevel;
      return `
        <div class="quest-card" style="${locked ? 'opacity:0.5;' : ''}">
          <div class="quest-info">
            <h3>${ICONS.scroll} ${q.name}</h3>
            <p>${ICONS.gold} +${fmt(q.gold)}G • ${ICONS.gem} +${q.gems} • ${ICONS.star} +${q.xp} XP</p>
            ${locked ? `<p style="color:#fb7185;">Requer Nível ${q.minLevel}</p>` : ''}
          </div>
          <button class="btn btn-gold btn-sm" data-quest-id="${q.id}" ${locked ? 'disabled' : ''}>
            ${ICONS.energy}${q.energyCost} Fazer
          </button>
        </div>
      `;
    }).join('');

    bodyHtml = `
      <div class="quest-card daily-chest">
        <div class="quest-info">
          <h3>${ICONS.gift} Presente Diário da Guilda</h3>
          <p>${ICONS.gem} +500 Gemas • ${ICONS.gold} +2.000G • ${ICONS.energy} Energia Cheia</p>
        </div>
        <button class="btn btn-green btn-sm" id="btn-q-daily" ${dailyAvailable ? '' : 'disabled'}>
          ${dailyAvailable ? 'Resgatar' : 'Recebido ✓'}
        </button>
      </div>
      ${questsHtml}
    `;
  } else if (questsSubTab === 'buildings') {
    if (!buildingsUnlocked) {
      bodyHtml = `
        <div class="income-collector-card" style="text-align:center;border-color:#475569;padding:22px 16px;">
          <h3 style="color:#fde047;margin:0 0 6px;">Cidadela Bloqueada</h3>
          <p style="font-size:12px;color:#cbd5e1;margin:0;">
            Libera no <strong>Nível ${BUILDINGS_UNLOCK_LEVEL}</strong> (atual: <strong style="color:#fde047;">Nv.${state.level}</strong>).
          </p>
        </div>
      `;
    } else {
      checkCitadelRaid(state);
      const citadel = getCitadelBonuses(state);
      const fillPct = pending.maxHours > 0 ? Math.min(100, Math.round((pending.elapsedHours / pending.maxHours) * 100)) : 0;

      const raidRep = state.lastRaidReport && !state.lastRaidReport.seen ? state.lastRaidReport : null;
      const raidBannerHtml = raidRep ? (
        raidRep.type === 'defended'
          ? `
            <div class="raid-banner defended">
              <div style="min-width:0;">
                <div style="font-size:12px;font-weight:900;color:#4ade80;">Invasão Repelida: ${raidRep.buildingName}</div>
                <div style="font-size:10px;color:#e2e8f0;margin-top:2px;">
                  ${raidRep.guardianName} (${fmt(raidRep.guardianPower)} Poder) segurou o ataque!
                  <strong style="color:#fde047;">+${fmt(raidRep.gold)}G • +${fmt(raidRep.gems)} 💎</strong>
                </div>
              </div>
              <button class="btn btn-ghost btn-sm" id="btn-dismiss-raid" style="font-size:10px;padding:4px 8px;">OK</button>
            </div>
          `
          : `
            <div class="raid-banner raided">
              <div style="min-width:0;">
                <div style="font-size:12px;font-weight:900;color:#fb7185;">Prédio Invadido: ${raidRep.buildingName}</div>
                <div style="font-size:10px;color:#fecdd3;margin-top:2px;">
                  Caiu <strong>Nv.${raidRep.oldLevel} → Nv.${raidRep.newLevel}</strong> (precisava ${fmt(raidRep.reqPower)} Poder).
                  ${raidRep.lostGold > 0 || raidRep.lostGems > 0 ? `Saque: -${fmt(raidRep.lostGold)}G${raidRep.lostGems > 0 ? ` -${fmt(raidRep.lostGems)}💎` : ''}` : ''}
                </div>
              </div>
              <button class="btn btn-ghost btn-sm" id="btn-dismiss-raid" style="font-size:10px;padding:4px 8px;">OK</button>
            </div>
          `
      ) : '';

      const raidEligible = BUILDINGS.filter(b => (state.buildings?.[b.id] || 0) >= 2);
      const safeCount = raidEligible.filter(b => getBuildingDefenseStatus(state, b).isProtected).length;
      const nextRaidMs = getNextRaidCountdownMs(state);
      const raidStatusTxt = raidEligible.length > 0
        ? `Defesa ${safeCount}/${raidEligible.length} • Próx. ataque ${formatDurationShort(nextRaidMs)}`
        : 'Permanentes';

      const citadelBonusesHtml = `
        <div class="citadel-summary">
          <div class="citadel-summary-head">
            <span>${ICONS.castle} Bônus da Cidadela</span>
            <span style="font-size:9px;color:${raidEligible.length > 0 && safeCount < raidEligible.length ? '#fda4af' : '#94a3b8'};font-weight:800;">${raidStatusTxt}</span>
          </div>
          <div class="citadel-stats-grid">
            <div class="citadel-stat-chip">
              <span>PvE ATK/DEF</span>
              <strong style="color:#fb923c;">+${citadel.pveAtkBonusPct}%</strong>
            </div>
            <div class="citadel-stat-chip">
              <span>PvE HP</span>
              <strong style="color:#4ade80;">+${citadel.pveHpBonusPct}%</strong>
            </div>
            <div class="citadel-stat-chip">
              <span>Upar Herói</span>
              <strong style="color:#fde047;">-${citadel.levelCostDiscountPct}%G</strong>
            </div>
            <div class="citadel-stat-chip">
              <span>Loot Batalha</span>
              <strong style="color:#7dd3fc;">+${citadel.battleGoldBonusPct}%G</strong>
            </div>
            <div class="citadel-stat-chip">
              <span>Energia</span>
              <strong style="color:#facc15;">+${citadel.bonusMaxEnergy} • ${citadel.energyRegenSeconds}s</strong>
            </div>
            <div class="citadel-stat-chip">
              <span>Estoque</span>
              <strong style="color:#c084fc;">${citadel.maxOfflineHours}h</strong>
            </div>
          </div>
        </div>
      `;

      let expeditionHtml = '';
      if (expStatus) {
        const heroesThumbs = (expStatus.heroIds || []).map(id => {
          const c = CHAR_MAP[id];
          if (!c) return '';
          return `<img src="${resolveAsset(c.img)}" alt="${c.name}" style="width:28px;height:28px;border-radius:7px;object-fit:cover;object-position:${c.facePos || '50% 22%'};border:1.5px solid ${RARITIES[c.rarity]?.color || '#64748b'};" />`;
        }).join('');
        expeditionHtml = `
          <div class="citadel-exp-box" style="border-color:${expStatus.done ? '#4ade80' : expStatus.cfg.color};">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
              <div>
                <div style="font-size:12px;font-weight:900;color:#fff;">${expStatus.cfg.name}</div>
                <div style="font-size:10px;color:${expStatus.done ? '#4ade80' : '#cbd5e1'};font-weight:700;">
                  ${expStatus.done ? 'Pronta para resgatar!' : `${formatDurationShort(expStatus.remainingMs)} • ${expStatus.cfg.cardHint}`}
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <div style="display:flex;gap:3px;">${heroesThumbs}</div>
                ${expStatus.done
                  ? `<button class="btn btn-green btn-sm" id="btn-claim-expedition">Resgatar</button>`
                  : `<button class="btn btn-ghost btn-sm" id="btn-refresh-expedition" style="font-size:10px;padding:4px 7px;">↻</button>`
                }
              </div>
            </div>
            <div class="ach-prog-bg" style="height:6px;">
              <div class="ach-prog-fill" style="width:${expStatus.progressPct}%;background:${expStatus.done ? '#4ade80' : expStatus.cfg.color};"></div>
            </div>
          </div>
        `;
      } else {
        const expCards = GUILD_EXPEDITIONS.map(ex => {
          const hrs = Math.round(ex.durationMinutes / 60);
          const shortCard = ex.id === 'exp_patrol' ? '2★-4★' : ex.id === 'exp_ruins' ? '3★-5★' : '4★-5★';
          return `
            <div class="citadel-exp-tile" style="--exp-color:${ex.color}66;">
              <div style="font-size:11px;font-weight:900;color:${ex.color};">${hrs}h • ${ex.heroSlots} Heróis</div>
              <div style="font-size:10px;color:#4ade80;font-weight:800;">${fmt(ex.baseGold)}G+</div>
              <div style="font-size:10px;color:#7dd3fc;font-weight:800;">${ex.baseGems}+ 💎</div>
              <div style="font-size:9px;color:#fde047;font-weight:800;">Carta ${shortCard}</div>
              <button class="btn btn-purple btn-sm" data-open-exp="${ex.id}" style="margin-top:3px;padding:4px 6px;font-size:10px;">Enviar</button>
            </div>
          `;
        }).join('');
        expeditionHtml = `
          <div class="citadel-exp-box">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;">
              <span style="font-size:11px;font-weight:900;color:#e9d5ff;">Expedições da Guilda</span>
              <span style="font-size:9px;color:#94a3b8;">Heróis livres no time</span>
            </div>
            <div class="citadel-exp-grid">${expCards}</div>
          </div>
        `;
      }

      const buildingsHtml = BUILDINGS.map(b => {
        const lv = state.buildings?.[b.id] || 0;
        const isMax = lv >= b.maxLevel;
        const cost1 = getBuildingUpgradeCost(b, lv);
        const multi5 = getBuildingMultiUpgradeCost(b, lv, 5);
        const canBuy1 = !isMax && state.gold >= cost1;
        const canBuy5 = !isMax && multi5.count > 1 && state.gold >= multi5.cost;
        const rate = getBuildingSingleRate(state, b);
        const gInfo = getBuildingGuardianBonus(state, b);
        const def = getBuildingDefenseStatus(state, b);
        const guardian = gInfo.charId ? CHAR_MAP[gInfo.charId] : null;
        const gEntry = gInfo.charId ? state.owned?.[gInfo.charId] : null;
        const prefEl = ELEMENTS[b.preferredElement];

        const rateParts = [];
        if (b.goldPerHour > 0) rateParts.push(`${ICONS.gold} ${fmt(lv > 0 ? rate.goldPerHour : b.goldPerHour)}/h`);
        if (b.gemsPerHour > 0) rateParts.push(`${ICONS.gem} ${lv > 0 ? rate.gemsPerHour : b.gemsPerHour}/h`);

        const defPillHtml = def.needsDefense
          ? (def.isProtected
              ? `<span class="defense-pill safe">Seguro</span>`
              : `<span class="defense-pill risk">Em Risco • Req. ${fmt(def.reqPower)}</span>`)
          : '';

        return `
          <div class="citadel-build-card" style="--b-color:${prefEl.color};${def.needsDefense && !def.isProtected ? 'border-color:rgba(251,113,133,0.45);' : ''}">
            <div class="citadel-build-top">
              <div style="flex:1;min-width:0;">
                <div class="citadel-build-title">
                  <span>${b.name}</span>
                  <span class="citadel-lv-pill">Nv.${lv}/${b.maxLevel}</span>
                  <span style="font-size:10px;color:${prefEl.color};">${elIcon(b.preferredElement)}</span>
                  ${defPillHtml}
                </div>
                <div style="font-size:10px;color:#7dd3fc;font-weight:700;margin-top:3px;">${b.bonusLabel}</div>
                <div style="font-size:11px;color:#4ade80;font-weight:800;margin-top:2px;">${rateParts.join(' • ')}</div>
              </div>
              <div style="display:flex;flex-direction:column;gap:4px;min-width:78px;">
                <button class="btn ${lv === 0 ? 'btn-green' : 'btn-gold'} btn-sm" data-build-id="${b.id}" data-build-n="1" ${canBuy1 ? '' : 'disabled'} style="font-size:10px;padding:5px 6px;line-height:1.2;">
                  ${isMax ? 'MÁX' : `${lv === 0 ? 'Criar' : '+1x'} • ${fmt(cost1)}G`}
                </button>
                ${!isMax && multi5.count > 1 ? `
                  <button class="btn btn-purple btn-sm" data-build-id="${b.id}" data-build-n="${multi5.count}" ${canBuy5 ? '' : 'disabled'} style="font-size:9px;padding:3px 5px;">
                    +${multi5.count}x • ${fmt(multi5.cost)}G
                  </button>
                ` : ''}
              </div>
            </div>

            <div class="citadel-guardian-row">
              <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                ${guardian && gEntry ? `
                  <img src="${resolveAsset(guardian.img)}" alt="${guardian.name}" style="width:28px;height:28px;border-radius:7px;object-fit:cover;object-position:${guardian.facePos || '50% 22%'};border:1.5px solid ${RARITIES[guardian.rarity]?.color || '#64748b'};" />
                  <div style="min-width:0;">
                    <div style="font-size:11px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${guardian.name} <span style="font-size:9.5px;color:#fde047;">Nv.${gEntry.level}</span></div>
                    <div style="font-size:9.5px;color:#4ade80;font-weight:800;">
                      Poder ${fmt(gInfo.guardianPower)} • +${gInfo.totalPct}% ${gInfo.elementMatch ? '<span style="color:#fde047;">• Sinergia</span>' : ''}
                    </div>
                  </div>
                ` : `
                  <span style="font-size:10px;color:#94a3b8;">Sem Guardião • <strong style="color:${prefEl.color};">${prefEl.name} +25%</strong></span>
                `}
              </div>
              <button class="btn btn-ghost btn-sm" data-guardian-build="${b.id}" style="white-space:nowrap;font-size:10px;padding:4px 8px;">
                ${guardian ? 'Trocar' : 'Alocar'}
              </button>
            </div>
          </div>
        `;
      }).join('');

      bodyHtml = `
        ${raidBannerHtml}
        ${citadelBonusesHtml}
        <div class="income-collector-card" style="padding:10px;margin-bottom:10px;">
          <div class="income-row" style="margin-bottom:6px;">
            <div>
              <div style="font-size:12px;font-weight:900;color:#fde047;">Renda Passiva <span style="font-size:10px;color:#94a3b8;font-weight:700;">(${pending.elapsedHours.toFixed(1)}h / ${pending.maxHours}h)</span></div>
              <div style="font-size:10px;color:#94a3b8;">${ICONS.gold} ${fmt(pending.goldPerHour)}/h • ${ICONS.gem} ${pending.gemsPerHour}/h</div>
            </div>
            <button class="btn btn-green btn-sm" id="btn-collect-income" ${hasBuildingLoot ? '' : 'disabled'}>
              Coletar
            </button>
          </div>
          <div class="ach-prog-bg" style="height:5px;margin-bottom:7px;">
            <div class="ach-prog-fill" style="width:${fillPct}%;background:linear-gradient(90deg,#4ade80,#facc15);"></div>
          </div>
          <div style="display:flex;justify-content:space-between;background:rgba(2,6,23,0.65);border-radius:9px;padding:6px 10px;font-size:12px;font-weight:900;">
            <span style="color:#4ade80;">${ICONS.gold} +${fmt(pending.gold)}G</span>
            <span style="color:#38bdf8;">${ICONS.gem} +${fmt(pending.gems)}</span>
          </div>
        </div>
        ${expeditionHtml}
        ${buildingsHtml}
      `;
    }
  } else {
    const items = ACHIEVEMENTS.map(a => ({ a, st: getAchievementState(state, a) }));
    items.sort((x, y) => {
      const rank = item => (item.st.maxed ? 2 : item.st.done ? 0 : 1);
      return rank(x) - rank(y);
    });

    bodyHtml = items.map(({ a, st }) => {
      const pct = st.maxed ? 100 : Math.min(100, Math.round((st.current / st.target) * 100));
      return `
        <div class="ach-card ${st.maxed ? 'claimed' : st.done ? 'claimable' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div>
              <div style="font-size:13px;font-weight:800;color:#fff;">
                ${ICONS.trophySm} ${a.name}
                <span style="font-size:10px;color:#fde047;background:rgba(250,204,21,0.14);padding:1px 6px;border-radius:99px;margin-left:4px;">Etapa ${st.tier}</span>
              </div>
              <div style="font-size:11px;color:#cbd5e1;margin-top:2px;">${st.desc} <span style="color:#64748b;">(+${st.growthPct}%/etapa)</span></div>
              <div style="font-size:11px;color:#38bdf8;font-weight:700;margin-top:3px;">
                ${ICONS.gem} +${fmt(st.gems)} • ${ICONS.gold} +${fmt(st.gold)}G
              </div>
            </div>
            <button class="btn ${st.done ? 'btn-green' : 'btn-ghost'} btn-sm"
              data-ach-id="${a.id}" ${st.done ? '' : 'disabled'}>
              ${st.maxed ? 'MÁX ✓' : st.done ? 'Resgatar' : `${st.current}/${st.target}`}
            </button>
          </div>
          <div class="ach-prog-bg"><div class="ach-prog-fill" style="width:${pct}%;"></div></div>
        </div>
      `;
    }).join('');
  }

  screenEl.innerHTML = `
    <div class="screen-pad">
      ${subTabsHtml}
      ${bodyHtml}
    </div>
  `;

  screenEl.querySelectorAll('[data-qtab]').forEach(btn => {
    btn.onclick = () => {
      questsSubTab = btn.dataset.qtab;
      sfx.click();
      renderQuests();
    };
  });

  document.getElementById('btn-q-daily')?.addEventListener('click', handleDailyGift);
  screenEl.querySelectorAll('[data-quest-id]').forEach(btn => {
    btn.onclick = () => {
      const q = QUICK_QUESTS.find(item => item.id === btn.dataset.questId);
      if (q && state.energy < q.energyCost) {
        openEnergyRefillModal(`Energia insuficiente para ${q.name} (precisa de ${q.energyCost}).`);
        return;
      }
      const res = runQuickQuest(state, btn.dataset.questId);
      if (!res.ok) {
        showToast(res.reason);
        return;
      }
      sfx.coin();
      showToast(
        res.leveledUp
          ? `Nível ${state.level}! +${fmt(res.quest.gold)}G, +${res.quest.gems + 50} Gemas e +20 Energia!`
          : `✓ ${res.quest.name}: +${fmt(res.quest.gold)}G e +${res.quest.gems} Gemas!`
      );
      updateHUD();
      renderQuests();
    };
  });

  document.getElementById('btn-dismiss-raid')?.addEventListener('click', () => {
    dismissCitadelRaidReport(state);
    sfx.click();
    renderQuests();
  });

  document.getElementById('btn-collect-income')?.addEventListener('click', () => {
    const res = collectBuildingIncome(state);
    if (!res.ok) {
      showToast(res.reason);
      return;
    }
    sfx.coin();
    updateHUD();
    renderQuests();
    showToast(`Coletado: +${fmt(res.gold)}G e +${fmt(res.gems)} Diamantes!`);
  });

  screenEl.querySelectorAll('[data-build-id]').forEach(btn => {
    btn.onclick = () => {
      const n = Number(btn.dataset.buildN) || 1;
      const res = upgradeBuilding(state, btn.dataset.buildId, n);
      if (!res.ok) {
        showToast(res.reason, 'error');
        return;
      }
      sfx.upgrade();
      updateHUD();
      renderQuests();
      showToast(`Prédio evoluído +${res.gained}x para o Nível ${res.newLevel}!`, 'success');
    };
  });

  screenEl.querySelectorAll('[data-guardian-build]').forEach(btn => {
    btn.onclick = () => {
      sfx.click();
      openBuildingGuardianModal(btn.dataset.guardianBuild);
    };
  });

  screenEl.querySelectorAll('[data-open-exp]').forEach(btn => {
    btn.onclick = () => {
      sfx.click();
      openExpeditionLaunchModal(btn.dataset.openExp);
    };
  });

  document.getElementById('btn-refresh-expedition')?.addEventListener('click', () => {
    sfx.click();
    renderQuests();
  });

  document.getElementById('btn-claim-expedition')?.addEventListener('click', () => {
    const res = claimGuildExpedition(state);
    if (!res.ok) {
      showToast(res.reason, 'error');
      return;
    }
    sfx.victory();
    updateHUD();
    renderQuests();
    const c = res.char;
    openModal(`
      <div class="modal-box" style="text-align:center;">
        <div>${ICONS.trophy}</div>
        <h3 style="color:#fde047;margin:4px 0 8px;">Expedição Concluída!</h3>
        <div class="col-card rarity-${c.rarity}" style="width:96px;height:96px;margin:0 auto 8px;border-radius:14px;">
          <div class="img-clip"><img class="face-focus" src="${resolveAsset(c.img)}" alt="${c.name}" style="${faceStyle(c, 1.32)}" /></div>
        </div>
        <div style="font-size:15px;font-weight:900;color:#fff;">${c.name} ${res.isNew ? '<span style="color:#4ade80;font-size:11px;">(NOVA!)</span>' : '<span style="color:#94a3b8;font-size:11px;">(+1 cópia)</span>'}</div>
        <div style="font-size:11px;color:${RARITIES[c.rarity]?.color || '#fde047'};margin-bottom:10px;">${starsStr(c.rarity)}</div>
        <div style="background:#0f172a;border-radius:10px;padding:9px;margin-bottom:12px;font-size:12px;font-weight:800;display:flex;justify-content:center;gap:14px;">
          <span style="color:#4ade80;">${ICONS.gold} +${fmt(res.goldEarned)}G</span>
          <span style="color:#38bdf8;">${ICONS.gem} +${fmt(res.gemsEarned)}</span>
        </div>
        <button class="btn btn-gold" id="btn-exp-ok" style="width:100%;">Continuar</button>
      </div>
    `);
    document.getElementById('btn-exp-ok').onclick = () => { closeModal(); renderQuests(); };
  });

  screenEl.querySelectorAll('[data-ach-id]').forEach(btn => {
    btn.onclick = () => {
      const res = claimAchievement(state, btn.dataset.achId);
      if (!res.ok) {
        showToast(res.reason);
        return;
      }
      sfx.victory();
      updateHUD();
      renderQuests();
      showToast(`Etapa ${res.completedTier} concluída: +${fmt(res.gems)} Diamantes e +${fmt(res.gold)}G!`);
    };
  });
}

function openBuildingGuardianModal(buildingId) {
  const b = BUILDINGS.find(x => x.id === buildingId);
  if (!b) return;
  const currentId = state.buildingHeroes?.[buildingId] || null;
  const prefEl = ELEMENTS[b.preferredElement];
  const def = getBuildingDefenseStatus(state, b);

  const ownedList = Object.keys(state.owned || {})
    .filter(id => CHAR_MAP[id])
    .map(id => {
      const info = getHeroGuardianPowerForBuilding(state, id, b);
      const usedWhere = BUILDINGS.find(ob => ob.id !== buildingId && state.buildingHeroes?.[ob.id] === id);
      const inTeam = (state.team || []).includes(id);
      return { id, c: CHAR_MAP[id], entry: state.owned[id], info, usedWhere, inTeam };
    })
    .sort((a, x) => {
      // Put current guardian first, then free heroes sorted by bonus & power, then active team members last
      if (a.id === currentId) return -1;
      if (x.id === currentId) return 1;
      if (a.inTeam !== x.inTeam) return a.inTeam ? 1 : -1;
      return x.info.totalPct - a.info.totalPct || x.info.guardianPower - a.info.guardianPower;
    });

  const listHtml = ownedList.map(item => {
    const isCur = item.id === currentId;
    const canDefend = !def.needsDefense || item.info.guardianPower >= def.reqPower;
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 8px;border-radius:10px;background:${isCur ? 'rgba(250,204,21,0.16)' : '#0f172a'};border:1px solid ${isCur ? '#facc15' : canDefend && def.needsDefense ? '#4ade8055' : '#1e293b'};margin-bottom:6px;">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <img src="${resolveAsset(item.c.img)}" alt="${item.c.name}" style="width:36px;height:36px;border-radius:8px;object-fit:cover;object-position:${item.c.facePos || '50% 22%'};border:1.5px solid ${RARITIES[item.c.rarity]?.color || '#64748b'};" />
          <div style="min-width:0;text-align:left;">
            <div style="font-size:12px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              ${elIcon(item.c.element)} ${item.c.name} <span style="color:${RARITIES[item.c.rarity]?.color};font-size:10px;">${item.c.rarity}★ Nv.${item.entry.level}</span>
            </div>
            <div style="font-size:10px;color:#4ade80;font-weight:800;">
              Poder ${fmt(item.info.guardianPower)} • +${item.info.totalPct}%${item.info.elementMatch ? ' <span style="color:#fde047;">• Sinergia</span>' : ''}
            </div>
            <div style="font-size:9px;margin-top:1px;display:flex;gap:5px;flex-wrap:wrap;">
              ${def.needsDefense ? (canDefend ? '<span style="color:#4ade80;font-weight:900;">Defende invasão</span>' : `<span style="color:#fda4af;font-weight:800;">Falta ${fmt(def.reqPower - item.info.guardianPower)} Poder</span>`) : ''}
              ${item.inTeam ? '<span style="color:#fb923c;font-weight:900;">Sai do Time</span>' : ''}
              ${item.usedWhere ? `<span style="color:#94a3b8;">em ${item.usedWhere.name}</span>` : ''}
            </div>
          </div>
        </div>
        <button class="btn ${isCur ? 'btn-danger' : 'btn-gold'} btn-sm" data-pick-guardian="${isCur ? '' : item.id}" style="white-space:nowrap;font-size:10px;">
          ${isCur ? 'Remover' : 'Alocar'}
        </button>
      </div>
    `;
  }).join('');

  openModal(`
    <div class="modal-box" style="max-height:84vh;overflow-y:auto;">
      <button class="modal-close" id="close-guardian">✕</button>
      <h3 style="color:#fde047;margin-bottom:4px;">Guardião: ${b.name}</h3>
      <p style="font-size:11px;color:#cbd5e1;margin-bottom:8px;line-height:1.4;">
        O Guardião <strong>não luta no Time</strong> enquanto protege o prédio. Nível e Poder aumentam bônus e defesa${def.needsDefense ? ` (Req. <strong style="color:#fde047;">${fmt(def.reqPower)} Poder</strong>)` : ''}. <strong style="color:${prefEl.color};">${prefEl.name}</strong> dá +25%.
      </p>
      <div>${listHtml}</div>
    </div>
  `);
  document.getElementById('close-guardian').onclick = closeModal;
  modalRoot.querySelectorAll('[data-pick-guardian]').forEach(btn => {
    btn.onclick = () => {
      const cid = btn.dataset.pickGuardian || null;
      const res = assignBuildingGuardian(state, buildingId, cid);
      if (!res.ok) { showToast(res.reason, 'error'); return; }
      sfx.click();
      closeModal();
      updateHUD();
      renderQuests();
      if (!cid) {
        showToast(`Guardião removido de ${b.name}.`);
      } else if (res.removedFromTeam) {
        showToast(`${CHAR_MAP[cid].name} saiu do Time para guardar ${b.name}!`);
      } else {
        showToast(`${CHAR_MAP[cid].name} agora guarda ${b.name}!`);
      }
    };
  });
}

function openExpeditionLaunchModal(expId) {
  const cfg = GUILD_EXPEDITIONS.find(e => e.id === expId);
  if (!cfg) return;
  const ownedSorted = Object.keys(state.owned || {})
    .filter(id => CHAR_MAP[id])
    .sort((a, b) => getCharStats(b, state.owned[b]).power - getCharStats(a, state.owned[a]).power);

  let selected = ownedSorted.slice(0, cfg.heroSlots);

  const renderPicker = () => {
    const avgR = selected.length ? selected.reduce((s, id) => s + (CHAR_MAP[id]?.rarity || 1), 0) / selected.length : 1;
    const totP = selected.reduce((s, id) => s + getCharStats(id, state.owned[id]).power, 0);
    const mult = selected.length >= cfg.heroSlots
      ? Math.min(2.0, 1 + (avgR - 1) * 0.12 + Math.min(0.40, Math.log10(Math.max(10, totP)) * 0.08))
      : 1;
    const estGold = Math.round(cfg.baseGold * mult);
    const estGems = Math.round(cfg.baseGems * mult);

    const gridHtml = ownedSorted.map(id => {
      const c = CHAR_MAP[id];
      const isSel = selected.includes(id);
      return `
        <div data-exp-hero="${id}" style="cursor:pointer;padding:4px;border-radius:10px;background:${isSel ? 'rgba(168,85,247,0.28)' : '#0f172a'};border:1.5px solid ${isSel ? '#facc15' : '#1e293b'};text-align:center;">
          <img src="${resolveAsset(c.img)}" alt="${c.name}" style="width:48px;height:48px;border-radius:8px;object-fit:cover;object-position:${c.facePos || '50% 22%'};display:block;margin:0 auto 3px;" />
          <div style="font-size:10px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${c.name}</div>
          <div style="font-size:9px;color:${RARITIES[c.rarity]?.color};">${c.rarity}★</div>
        </div>
      `;
    }).join('');

    openModal(`
      <div class="modal-box" style="max-height:86vh;overflow-y:auto;">
        <button class="modal-close" id="close-exp-pick">✕</button>
        <h3 style="color:${cfg.color};margin-bottom:3px;">${cfg.name} (${Math.round(cfg.durationMinutes / 60)}h)</h3>
        <p style="font-size:11px;color:#cbd5e1;margin-bottom:8px;">
          Selecione <strong>${cfg.heroSlots} heróis</strong> (eles continuam livres para batalhar). Quanto mais fortes, maior o bônus!
        </p>
        <div style="background:#0f172a;border:1px solid #334155;border-radius:10px;padding:8px 10px;margin-bottom:10px;font-size:11px;display:flex;justify-content:space-between;align-items:center;">
          <span>Recompensa estimada:</span>
          <strong style="color:#fde047;">+${fmt(estGold)}G • +${fmt(estGems)} 💎 • ${cfg.cardHint}</strong>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:12px;">
          ${gridHtml}
        </div>
        <button class="btn btn-gold" id="btn-confirm-exp" style="width:100%;" ${selected.length < cfg.heroSlots ? 'disabled' : ''}>
          Iniciar Expedição (${selected.length}/${cfg.heroSlots} heróis)
        </button>
      </div>
    `);

    document.getElementById('close-exp-pick').onclick = closeModal;
    modalRoot.querySelectorAll('[data-exp-hero]').forEach(card => {
      card.onclick = () => {
        const id = card.dataset.expHero;
        if (selected.includes(id)) {
          selected = selected.filter(x => x !== id);
        } else if (selected.length < cfg.heroSlots) {
          selected.push(id);
        } else {
          selected = [...selected.slice(1), id];
        }
        sfx.click();
        renderPicker();
      };
    });
    document.getElementById('btn-confirm-exp').onclick = () => {
      const res = startGuildExpedition(state, cfg.id, selected);
      if (!res.ok) { showToast(res.reason, 'error'); return; }
      sfx.victory();
      closeModal();
      updateHUD();
      renderQuests();
      showToast(`Expedição "${cfg.name}" iniciada!`);
    };
  };

  renderPicker();
}

// ==========================================
// 6. ACCOUNT & CLOUD SAVE SCREEN
// ==========================================
let showSessionToken = false;

async function copyTextSafe(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  }
}

function renderAccount() {
  const configured = isCloudConfigured();
  const maskedToken = showSessionToken
    ? state.sessionToken
    : `${state.sessionToken.slice(0, 6)}••••••••••••${state.sessionToken.slice(-4)}`;

  let statusColor = '#94a3b8';
  let statusText = 'Modo Local (configure SUPABASE_URL e SUPABASE_ANON_KEY em js/cloud.js)';
  if (configured) {
    if (cloudStatus.state === 'synced') {
      const hhmm = cloudStatus.lastSyncAt ? new Date(cloudStatus.lastSyncAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
      statusColor = '#4ade80';
      statusText = `Nuvem Sincronizada (Rev. #${state.cloudRevision || 0}${hhmm ? ` • ${hhmm}` : ''})`;
    } else if (cloudStatus.state === 'saving') {
      statusColor = '#38bdf8';
      statusText = 'Salvando progresso na nuvem...';
    } else if (cloudStatus.state === 'conflict') {
      statusColor = '#fb7185';
      statusText = 'Conta aberta em outro dispositivo! Recarregue da nuvem para continuar aqui.';
    } else if (cloudStatus.state === 'error') {
      statusColor = '#fb923c';
      statusText = cloudStatus.lastError || 'Erro temporário na nuvem.';
    } else {
      statusColor = '#fde047';
      statusText = `Pronto para sincronizar (Rev. #${state.cloudRevision || 0})`;
    }
  }

  screenEl.innerHTML = `
    <div class="screen-pad">
      <div class="section-title">
        <h2>${ICONS.user} Conta &amp; Nuvem</h2>
        <span style="font-size:11px;color:#94a3b8;font-weight:700;">Nv. ${state.level} • ${Object.keys(state.owned).length}/${CHARACTERS.length}</span>
      </div>

      <!-- CLOUD STATUS -->
      <div style="background:#0f172a;border:1.5px solid ${statusColor}55;border-radius:14px;padding:11px 12px;margin-bottom:12px;">
        <div style="font-size:11px;font-weight:900;color:${statusColor};margin-bottom:4px;">● ${statusText}</div>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button class="btn btn-primary btn-sm" id="btn-cloud-push" style="flex:1;" ${configured ? '' : 'disabled'}>
            Salvar na Nuvem
          </button>
          <button class="btn btn-ghost btn-sm" id="btn-cloud-pull" style="flex:1;" ${configured ? '' : 'disabled'}>
            Baixar da Nuvem
          </button>
        </div>
      </div>

      <!-- TRANSFER CODE -->
      <div style="background:linear-gradient(135deg,rgba(56,189,248,0.14),rgba(15,23,42,0.95));border:1.5px solid rgba(56,189,248,0.45);border-radius:14px;padding:12px;margin-bottom:12px;">
        <div style="font-size:11px;font-weight:800;color:#7dd3fc;text-transform:uppercase;letter-spacing:0.6px;">Código de Transferência</div>
        <div style="font-size:11px;color:#cbd5e1;margin-top:2px;">Use este código para carregar seu progresso em outro celular ou PC.</div>
        <div style="margin:10px 0;padding:10px;border-radius:10px;background:#020617;border:1px solid #334155;text-align:center;font-family:monospace;font-size:20px;font-weight:900;letter-spacing:2px;color:#fde047;">
          ${escHtml(state.transferCode)}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button class="btn btn-gold btn-sm" id="btn-copy-code">Copiar Código</button>
          <button class="btn btn-ghost btn-sm" id="btn-rotate-code">Gerar Novo Código</button>
        </div>
      </div>

      <!-- SESSION TOKEN -->
      <div style="background:#0f172a;border:1px solid #334155;border-radius:14px;padding:12px;margin-bottom:12px;">
        <div style="font-size:11px;font-weight:800;color:#cbd5e1;text-transform:uppercase;letter-spacing:0.6px;">Token de Sessão</div>
        <div style="font-size:11px;color:#94a3b8;margin-top:2px;">Identificador único usado para vincular seu progresso no banco de dados.</div>
        <div style="margin:8px 0;padding:8px 10px;border-radius:9px;background:#020617;border:1px solid #334155;font-family:monospace;font-size:11px;color:#e2e8f0;word-break:break-all;">
          ${escHtml(maskedToken)}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button class="btn btn-ghost btn-sm" id="btn-toggle-token">${showSessionToken ? 'Ocultar Token' : 'Mostrar Token'}</button>
          <button class="btn btn-ghost btn-sm" id="btn-copy-token">Copiar Token</button>
        </div>
      </div>

      <!-- INSERT CODE TO LOAD -->
      <div style="background:linear-gradient(135deg,rgba(147,51,234,0.18),rgba(15,23,42,0.95));border:1.5px solid rgba(192,132,252,0.45);border-radius:14px;padding:12px;">
        <div style="font-size:12px;font-weight:900;color:#e9d5ff;margin-bottom:4px;">Inserir Código (Carregar Progresso)</div>
        <div style="font-size:11px;color:#cbd5e1;margin-bottom:8px;">Digite o código de outro dispositivo para baixar sua conta aqui.</div>
        <div style="display:flex;gap:8px;">
          <input id="input-transfer-code" type="text" placeholder="Ex: AW-7K9M-4X2P" autocomplete="off"
            style="flex:1;background:#020617;border:1px solid #475569;border-radius:10px;color:#fff;padding:9px 10px;font-family:monospace;font-size:13px;font-weight:800;text-transform:uppercase;" />
          <button class="btn btn-purple btn-sm" id="btn-load-code" style="white-space:nowrap;">Carregar</button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-copy-code').onclick = async () => {
    await copyTextSafe(state.transferCode);
    sfx.click();
    showToast('Código copiado!');
  };

  document.getElementById('btn-copy-token').onclick = async () => {
    await copyTextSafe(state.sessionToken);
    sfx.click();
    showToast('Token de sessão copiado!');
  };

  document.getElementById('btn-toggle-token').onclick = () => {
    showSessionToken = !showSessionToken;
    sfx.click();
    renderAccount();
  };

  document.getElementById('btn-rotate-code').onclick = async () => {
    if (!confirm('Gerar um novo código? O código antigo deixará de funcionar.')) return;
    const newCode = generateTransferCode();
    if (isCloudConfigured()) {
      const res = await rotateCloudCode(state, newCode);
      if (!res.ok && res.error !== 'Conta ainda não salva na nuvem.') {
        showToast(res.error || 'Erro ao atualizar código na nuvem.', 'error');
        return;
      }
    }
    state.transferCode = newCode;
    saveState(state);
    sfx.upgrade();
    showToast(`Novo código gerado: ${newCode}`, 'success');
    renderAccount();
  };

  document.getElementById('btn-cloud-push').onclick = async () => {
    sfx.click();
    const res = await pushCloudSave(state, () => { if (currentTab === 'account') renderAccount(); });
    if (res.ok && !res.throttled) {
      saveState(state, true);
      showToast(`Progresso salvo na nuvem (Rev. #${state.cloudRevision})!`, 'success');
    } else if (res.throttled || res.queued) {
      showToast('Enviando progresso para a nuvem, aguarde 1 segundo...', 'info');
    } else if (res.conflict) {
      showToast('Esta conta foi atualizada em outro dispositivo! Clique em Baixar da Nuvem.', 'error');
    } else {
      showToast(res.error || 'Falha ao salvar na nuvem.', 'error');
    }
    if (currentTab === 'account') renderAccount();
  };

  document.getElementById('btn-cloud-pull').onclick = async () => {
    if (!confirm('Baixar o save da nuvem para este dispositivo? Se você fez progresso local recente, clique primeiro em "Salvar na Nuvem".')) return;
    sfx.click();
    const res = await syncCloudByToken(state.sessionToken);
    if (res.ok && res.save_data) {
      state = sanitizeLoadedState({
        ...res.save_data,
        sessionToken: res.session_token,
        transferCode: res.transfer_code,
        cloudRevision: res.revision,
        lastCloudSavedAt: Date.now(),
      });
      saveState(state, true);
      updateHUD();
      sfx.victory();
      showToast(`Progresso baixado da nuvem (Rev. #${state.cloudRevision})!`, 'success');
      renderAccount();
    } else if (res.not_found) {
      showToast('Nenhum save encontrado na nuvem ainda. Clique em Salvar na Nuvem!', 'error');
    } else {
      showToast(res.error || 'Erro ao baixar da nuvem.', 'error');
    }
  };

  document.getElementById('btn-load-code').onclick = async () => {
    const code = document.getElementById('input-transfer-code').value.trim().toUpperCase();
    if (!code) {
      showToast('Digite um código de transferência.', 'error');
      return;
    }
    if (!isCloudConfigured()) {
      showToast('Configure o Supabase em js/cloud.js para carregar códigos da nuvem.', 'error');
      return;
    }
    if (!confirm(`Carregar o progresso do código "${code}" neste dispositivo? O progresso local atual será substituído.`)) return;
    sfx.click();
    const res = await loadCloudByCode(code);
    if (!res.ok || !res.save_data) {
      showToast(res.error || 'Código não encontrado na nuvem.', 'error');
      return;
    }
    state = sanitizeLoadedState({
      ...res.save_data,
      sessionToken: res.session_token,
      transferCode: res.transfer_code,
      cloudRevision: res.revision,
    });
    saveState(state, true);
    updateHUD();
    sfx.victory();
    showToast(`Progresso carregado! Bem-vindo de volta, ${state.playerName}!`, 'success');
    renderAccount();
  };
}

// ==========================================
// 7. UPDATE POP-UP, ARENA PVP 4v4 & RANKING TOP 20
// ==========================================
const UPDATE_VERSION = 'v1.4.0';
const ARENA_EXTRA_COSTS = [5000, 15000];
let arenaSubTab = 'duels'; // 'duels' | 'ranking'
let arenaHubCache = null;

function formatCountdown(endsAtIso, serverNowIso) {
  const endMs = new Date(endsAtIso).getTime();
  const nowMs = serverNowIso ? new Date(serverNowIso).getTime() : Date.now();
  const diff = Math.max(0, endMs - nowMs);
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  return `${d}d ${h}h ${m}min`;
}

async function registerPlayerNameFlow(rawName) {
  const clean = sanitizePlayerName(rawName);
  if (clean.length < 3 || clean.toLowerCase() === 'comandante') {
    return { ok: false, error: 'Escolha um nome proprio entre 3 e 16 caracteres.' };
  }
  if (!isCloudConfigured()) {
    return { ok: false, error: 'Conexao com a nuvem nao configurada.' };
  }
  // Ensure account row & team snapshot exist in Supabase before setting name
  const pushRes = await pushCloudSave(state);
  if (!pushRes.ok && !pushRes.throttled) {
    return { ok: false, error: pushRes.error || 'Falha ao salvar conta na nuvem.' };
  }
  await updateCloudTeamMeta(state.sessionToken, getTeamPower(state), buildTeamSnapshot(state));
  const res = await setCloudPlayerName(state.sessionToken, clean);
  if (!res.ok) return res;

  state.playerName = res.player_name;
  state.nameConfirmed = true;
  saveState(state, true);
  arenaHubCache = null;
  return { ok: true, playerName: res.player_name };
}

function showUpdatePopupIfNeeded() {
  if (state.lastSeenUpdate === UPDATE_VERSION) return;
  const needsName = !state.nameConfirmed;

  openModal(`
    <div class="modal-box">
      <button class="modal-close" id="close-upd-popup">✕</button>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
        <span style="color:#fde047;">${ICONS.arena}</span>
        <div>
          <div style="font-size:10px;font-weight:900;color:#38bdf8;letter-spacing:0.8px;">ATUALIZACAO ${UPDATE_VERSION}</div>
          <h3 style="color:#fde047;font-size:17px;margin:0;">Arena PvP 4v4 e Ranking Global</h3>
        </div>
      </div>

      <div style="background:#0f172a;border:1px solid #334155;border-radius:12px;padding:11px;font-size:12px;color:#cbd5e1;line-height:1.55;margin-bottom:12px;">
        <div style="margin-bottom:6px;"><strong style="color:#fff;">Arena PvP 4v4:</strong> enfrente as equipes reais de outros jogadores com sistema de MMR (+18 a +32 na vitoria, -12 a -24 na derrota).</div>
        <div style="margin-bottom:6px;"><strong style="color:#fff;">Temporadas de 5 dias:</strong> o Top 3 do Ranking Global recebe premios em Diamantes (1o: 1.500, 2o: 800, 3o: 500).</div>
        <div style="margin-bottom:6px;"><strong style="color:#fff;">Ingressos de Arena:</strong> 6 entradas diarias gratuitas renovadas pelo servidor, mais 2 extras por Ouro.</div>
        <div><strong style="color:#fff;">Altar de Combinacao:</strong> una quaisquer 5 cartas da mesma raridade para forjar 1 carta superior.</div>
      </div>

      ${needsName ? `
        <div style="background:linear-gradient(135deg,rgba(56,189,248,0.16),rgba(15,23,42,0.95));border:1.5px solid rgba(56,189,248,0.5);border-radius:12px;padding:11px;margin-bottom:10px;">
          <div style="font-size:12px;font-weight:900;color:#7dd3fc;margin-bottom:4px;">Defina seu nome para liberar a Arena PvP</div>
          <div style="font-size:11px;color:#cbd5e1;margin-bottom:8px;">Seu nome sera exibido no Ranking Global Top 20 e nos duelos 4v4.</div>
          <div style="display:flex;gap:8px;">
            <input id="upd-player-name" type="text" maxlength="16" placeholder="Ex: KiritoBR" autocomplete="off"
              style="flex:1;background:#020617;border:1px solid #475569;border-radius:10px;color:#fff;padding:9px 10px;font-size:13px;font-weight:700;" />
            <button class="btn btn-gold btn-sm" id="btn-upd-save-name">Salvar Nome</button>
          </div>
        </div>
      ` : ''}

      <button class="btn btn-primary" id="btn-upd-ok" style="width:100%;">Continuar para o jogo</button>
    </div>
  `);

  const dismiss = () => {
    state.lastSeenUpdate = UPDATE_VERSION;
    saveState(state, true);
    closeModal();
  };

  document.getElementById('close-upd-popup').onclick = dismiss;
  document.getElementById('btn-upd-ok').onclick = dismiss;

  document.getElementById('btn-upd-save-name')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-upd-save-name');
    const inp = document.getElementById('upd-player-name');
    btn.disabled = true;
    const res = await registerPlayerNameFlow(inp.value);
    btn.disabled = false;
    if (!res.ok) {
      showToast(res.error || 'Nao foi possivel salvar o nome.', 'error');
      return;
    }
    state.lastSeenUpdate = UPDATE_VERSION;
    saveState(state, true);
    sfx.victory();
    closeModal();
    showToast(`Nome definido: ${res.playerName}. Arena PvP liberada!`);
    renderScreen();
  });
}

async function renderArena(forceReload = false) {
  if (!isCloudConfigured()) {
    screenEl.innerHTML = `
      <div class="screen-pad">
        <div class="section-title"><h2>${ICONS.arena} Arena PvP</h2></div>
        <div style="padding:20px;border-radius:14px;background:#0f172a;border:1px solid #334155;text-align:center;color:#94a3b8;font-size:12px;">
          Conecte o Supabase em js/cloud.js para ativar a Arena PvP e o Ranking Global.
        </div>
      </div>
    `;
    return;
  }

  if (!state.nameConfirmed) {
    screenEl.innerHTML = `
      <div class="screen-pad">
        <div class="section-title"><h2>${ICONS.arena} Arena PvP e Ranking</h2></div>
        <div style="background:linear-gradient(135deg,rgba(56,189,248,0.16),rgba(15,23,42,0.96));border:1.5px solid rgba(56,189,248,0.5);border-radius:16px;padding:16px;">
          <div style="font-size:15px;font-weight:900;color:#fde047;margin-bottom:6px;">Escolha seu Nome de Jogador</div>
          <p style="font-size:12px;color:#cbd5e1;line-height:1.5;margin-bottom:12px;">
            Para entrar nos duelos 4v4 e disputar o Ranking Global Top 20 com premios de temporada, registre um nome unico para sua conta.
          </p>
          <div style="display:flex;gap:8px;margin-bottom:10px;">
            <input id="arena-name-input" type="text" maxlength="16" placeholder="Digite seu apelido (3 a 16 letras)" autocomplete="off"
              style="flex:1;background:#020617;border:1px solid #475569;border-radius:10px;color:#fff;padding:10px;font-size:13px;font-weight:700;" />
            <button class="btn btn-gold" id="btn-arena-set-name">Liberar PvP</button>
          </div>
          <div style="font-size:11px;color:#94a3b8;">Temporadas de 5 dias com premios em Diamantes para o Top 1 (1.500), Top 2 (800) e Top 3 (500).</div>
        </div>
      </div>
    `;
    document.getElementById('btn-arena-set-name').onclick = async () => {
      const btn = document.getElementById('btn-arena-set-name');
      const val = document.getElementById('arena-name-input').value;
      btn.disabled = true;
      const res = await registerPlayerNameFlow(val);
      btn.disabled = false;
      if (!res.ok) {
        showToast(res.error || 'Nome invalido.', 'error');
        return;
      }
      sfx.victory();
      showToast(`Bem-vindo a Arena, ${res.playerName}!`);
      renderArena(true);
    };
    return;
  }

  if (!arenaHubCache || forceReload) {
    screenEl.innerHTML = `
      <div class="screen-pad">
        <div class="section-title"><h2>${ICONS.arena} Arena PvP 4v4</h2></div>
        <div style="padding:28px;text-align:center;color:#94a3b8;font-size:12px;">Carregando Temporada e Ranking Global...</div>
      </div>
    `;
    // Keep player's team snapshot fresh in Supabase before loading Arena
    await updateCloudTeamMeta(state.sessionToken, getTeamPower(state), buildTeamSnapshot(state));
    const hub = await fetchArenaHub(state.sessionToken);
    if (!hub.ok) {
      screenEl.innerHTML = `
        <div class="screen-pad">
          <div class="section-title"><h2>${ICONS.arena} Arena PvP 4v4</h2></div>
          <div style="padding:18px;border-radius:12px;background:#0f172a;border:1px solid #fb7185;color:#fda4af;font-size:12px;text-align:center;">
            ${escHtml(hub.error || 'Erro ao conectar com a Arena. Execute o novo supabase_setup.sql no Supabase.')}
            <div style="margin-top:10px;"><button class="btn btn-ghost btn-sm" id="btn-arena-retry">Tentar novamente</button></div>
          </div>
        </div>
      `;
      document.getElementById('btn-arena-retry').onclick = () => renderArena(true);
      return;
    }
    arenaHubCache = hub;
    if (hub.season) applySeasonBannerFromServer(hub.season);
  }

  const hub = arenaHubCache;
  const me = hub.me;
  const season = hub.season;
  const extraIdx = me.extra_bought || 0;
  const canBuyExtra = extraIdx < (me.extra_max || 2);
  const nextExtraCost = canBuyExtra ? ARENA_EXTRA_COSTS[extraIdx] : null;
  const countdown = formatCountdown(season.ends_at, season.server_now);

  const rewardsHtml = (hub.rewards || []).map(r => `
    <div style="background:linear-gradient(135deg,rgba(250,204,21,0.22),rgba(15,23,42,0.96));border:1.5px solid #facc15;border-radius:14px;padding:11px 12px;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:10px;">
      <div>
        <div style="font-size:12px;font-weight:900;color:#fde047;">Premio da Temporada #${r.season_number}: ${r.rank_pos}o Lugar</div>
        <div style="font-size:12px;color:#fff;margin-top:2px;">Recompensa: <strong style="color:#38bdf8;">+${fmt(r.gems_reward)}</strong> ${ICONS.gem}</div>
      </div>
      <button class="btn btn-gold btn-sm" data-claim-season="${r.id}">Resgatar</button>
    </div>
  `).join('');

  let bodyHtml = '';
  if (arenaSubTab === 'duels') {
    const opps = hub.opponents || [];
    if (me.pvp_opt_out) {
      bodyHtml = `
        <div style="padding:22px 14px;border-radius:14px;background:rgba(56,189,248,0.08);border:1.5px solid rgba(56,189,248,0.45);text-align:center;">
          <div style="font-size:14px;font-weight:900;color:#7dd3fc;margin-bottom:6px;">Modo Pacifico Ativo (Recusar Duelos)</div>
          <div style="font-size:12px;color:#cbd5e1;line-height:1.5;margin-bottom:12px;">
            Ninguem pode desafiar sua equipe enquanto esta protecao estiver ligada. Para atacar outros jogadores, desative o modo Recusar Duelos.
          </div>
          <button class="btn btn-primary btn-sm" id="btn-disable-pvp-optout">Permitir Duelos Novamente</button>
        </div>
      `;
    } else if (opps.length === 0) {
      bodyHtml = `
        <div style="padding:24px 14px;border-radius:14px;background:#0f172a;border:1px dashed #334155;text-align:center;color:#94a3b8;font-size:12px;line-height:1.55;">
          Nenhum outro jogador registrado na Arena ainda.<br/>
          Convide seus amigos para definirem seus nomes e entrarem na disputa do Top 20!
        </div>
      `;
    } else {
      bodyHtml = opps.map((opp, idx) => {
        const diff = (opp.mmr || 1000) - (me.mmr || 1000);
        const estWin = Math.max(18, Math.min(32, Math.round(25 + diff / 35)));
        const estLoss = Math.max(12, Math.min(24, Math.round(18 - diff / 40)));
        const teamThumbs = (opp.team_snapshot || []).slice(0, 4).map(m => {
          const c = CHAR_MAP[m.id];
          if (!c) return '';
          return `
            <div class="col-card rarity-${c.rarity}" style="width:44px;height:44px;border-radius:9px;">
              <div class="img-clip"><img class="face-focus" src="${c.img}" alt="${c.name}" style="${faceStyle(c, 1.35)}" /></div>
            </div>
          `;
        }).join('');
        const oppArenaPower = getPvpTeamPower(opp.team_snapshot || [], opp.prestige_resets || 0);
        return `
          <div style="background:#0f172a;border:1.5px solid #334155;border-radius:14px;padding:11px 12px;margin-bottom:9px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <div>
                <div style="font-size:14px;font-weight:900;color:#fff;">${escHtml(opp.player_name)}</div>
                <div style="font-size:11px;color:#94a3b8;">MMR <strong style="color:#fde047;">${fmt(opp.mmr)}</strong> • Arena <strong style="color:#4ade80;">${fmt(oppArenaPower)}</strong> <span style="font-size:10px;opacity:0.75;">(Base ${fmt(opp.team_power)})</span></div>
              </div>
              <button class="btn btn-danger btn-sm" data-pvp-idx="${idx}" ${me.tickets_left > 0 ? '' : 'disabled'}>
                Desafiar
              </button>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <div style="display:flex;gap:5px;">${teamThumbs}</div>
              <div style="font-size:10px;text-align:right;line-height:1.4;">
                <div style="color:#4ade80;font-weight:800;">Vitoria: +${estWin} MMR</div>
                <div style="color:#fb7185;font-weight:800;">Derrota: -${estLoss} MMR</div>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
    if (!me.pvp_opt_out) {
      bodyHtml += `
        <button class="btn btn-ghost btn-sm" id="btn-arena-refresh" style="width:100%;margin-top:4px;">Atualizar Oponentes</button>
      `;
    }
  } else {
    const rows = hub.top20 || [];
    bodyHtml = rows.length === 0
      ? `<div style="padding:20px;text-align:center;color:#94a3b8;font-size:12px;">Nenhum jogador no ranking ainda.</div>`
      : rows.map(row => {
        const rankColor = row.rank === 1 ? '#fde047' : row.rank === 2 ? '#e2e8f0' : row.rank === 3 ? '#fb923c' : '#94a3b8';
        return `
          <div style="display:grid;grid-template-columns:34px 1fr auto;align-items:center;gap:8px;padding:9px 10px;border-radius:11px;background:${row.is_me ? 'rgba(56,189,248,0.14)' : '#0f172a'};border:1px solid ${row.is_me ? '#38bdf8' : '#1e293b'};margin-bottom:6px;">
            <div style="font-size:14px;font-weight:900;color:${rankColor};text-align:center;">#${row.rank}</div>
            <div style="min-width:0;">
              <div style="font-size:13px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${escHtml(row.player_name)} ${row.era1_pioneer ? '<span style="font-size:9px;background:rgba(250,204,21,0.2);border:1px solid #facc15;color:#fde047;padding:1px 5px;border-radius:99px;font-weight:900;margin-left:3px;">Era 1</span>' : ''} ${row.is_me ? '<span style="font-size:10px;color:#38bdf8;">(Voce)</span>' : ''}
              </div>
              <div style="font-size:10px;color:#94a3b8;">
                Poder ${fmt(row.team_power)} • Vaelor Nv.${row.underworld_level} • ${row.wins}V/${row.losses}D
              </div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:13px;font-weight:900;color:#fde047;">${fmt(row.mmr)}</div>
              <div style="font-size:9px;color:#94a3b8;">MMR</div>
            </div>
          </div>
        `;
      }).join('');
  }

  screenEl.innerHTML = `
    <div class="screen-pad">
      <div class="section-title">
        <h2>${ICONS.arena} Arena PvP 4v4</h2>
        <div style="display:flex;align-items:center;gap:6px;">
          <button class="btn btn-gold btn-sm" id="btn-open-hof" style="padding:4px 8px;font-size:10px;">
            ${ICONS.trophySm} Hall da Fama
          </button>
          <span style="font-size:11px;color:#7dd3fc;font-weight:800;">${escHtml(me.player_name)}</span>
        </div>
      </div>

      ${rewardsHtml}

      <!-- SEASON & TICKETS CARD -->
      <div style="background:linear-gradient(135deg,rgba(147,51,234,0.22),rgba(15,23,42,0.95));border:1.5px solid rgba(192,132,252,0.45);border-radius:16px;padding:12px;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <div>
            <div style="font-size:13px;font-weight:900;color:#fde047;">Temporada #${season.number}</div>
            <div style="font-size:10px;color:#cbd5e1;">Termina em: <strong>${countdown}</strong></div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:14px;font-weight:900;color:#fff;">${fmt(me.mmr)} MMR</div>
            <div style="font-size:10px;color:#94a3b8;">${me.rank ? `Rank #${me.rank}` : 'Sem Rank'} • ${me.wins}V / ${me.losses}D</div>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;background:#020617;border:1px solid #334155;border-radius:10px;padding:7px 10px;margin-bottom:8px;font-size:11px;">
          <span style="color:#fde047;font-weight:800;">1o: 1.500 ${ICONS.gem}</span>
          <span style="color:#e2e8f0;font-weight:800;">2o: 800 ${ICONS.gem}</span>
          <span style="color:#fb923c;font-weight:800;">3o: 500 ${ICONS.gem}</span>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <div style="font-size:12px;color:#e2e8f0;">
            Ingressos hoje: <strong style="color:${me.tickets_left > 0 ? '#4ade80' : '#fb7185'};">${me.tickets_left}</strong>
            <span style="font-size:10px;color:#94a3b8;">(6 diarios)</span>
          </div>
          ${canBuyExtra
            ? `<button class="btn btn-gold btn-sm" id="btn-buy-arena-ticket">+1 Ingresso (${fmt(nextExtraCost)}G)</button>`
            : `<span style="font-size:10px;color:#94a3b8;">Extras de hoje esgotados (2/2)</span>`
          }
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:8px;border-top:1px solid rgba(148,163,184,0.2);">
          <div style="font-size:11px;color:#cbd5e1;">
            Modo Pacifico:
            <strong style="color:${me.pvp_opt_out ? '#7dd3fc' : '#4ade80'};">
              ${me.pvp_opt_out ? 'Recusando Duelos' : 'Aberto a Duelos'}
            </strong>
          </div>
          <button class="btn ${me.pvp_opt_out ? 'btn-primary' : 'btn-ghost'} btn-sm" id="btn-toggle-pvp-optout">
            ${me.pvp_opt_out ? 'Permitir Duelos' : 'Recusar Duelos'}
          </button>
        </div>
        <div style="font-size:10px;color:#cbd5e1;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.3);border-radius:9px;padding:6px 9px;margin-top:8px;line-height:1.4;">
          <strong style="color:#7dd3fc;">Balanceamento PvP:</strong> poder comprimido por curva suave e Renascimento limitado a +25% na Arena (seu Poder Arena: <strong style="color:#4ade80;">${fmt(getPvpTeamPower(buildTeamSnapshot(state), state.prestigeResets || 0))}</strong>).
        </div>
      </div>

      <!-- SUB-TABS -->
      <div class="banner-tabs" style="margin-bottom:10px;">
        <button class="banner-tab ${arenaSubTab === 'duels' ? 'active' : ''}" data-atab="duels">${ICONS.swords} Duelos 4v4</button>
        <button class="banner-tab ${arenaSubTab === 'ranking' ? 'active' : ''}" data-atab="ranking">${ICONS.trophySm} Ranking Top 20</button>
      </div>

      ${bodyHtml}
    </div>
  `;

  screenEl.querySelectorAll('[data-atab]').forEach(btn => {
    btn.onclick = () => {
      arenaSubTab = btn.dataset.atab;
      sfx.click();
      renderArena(false);
    };
  });

  document.getElementById('btn-open-hof')?.addEventListener('click', () => {
    sfx.click();
    openHallOfFameModal();
  });

  document.getElementById('btn-arena-refresh')?.addEventListener('click', () => {
    sfx.click();
    renderArena(true);
  });

  const handleToggleOptOut = async (nextVal) => {
    sfx.click();
    const res = await setPvpOptOut(state.sessionToken, nextVal);
    if (!res.ok) {
      showToast(res.error || 'Erro ao alterar modo de duelos.', 'error');
      return;
    }
    showToast(nextVal ? 'Modo Pacifico ativado: sua equipe nao pode ser desafiada.' : 'Duelos liberados! Voce ja pode atacar e ser desafiado.');
    renderArena(true);
  };
  document.getElementById('btn-toggle-pvp-optout')?.addEventListener('click', () => handleToggleOptOut(!me.pvp_opt_out));
  document.getElementById('btn-disable-pvp-optout')?.addEventListener('click', () => handleToggleOptOut(false));

  document.getElementById('btn-buy-arena-ticket')?.addEventListener('click', async () => {
    if (state.gold < nextExtraCost) {
      showToast(`Ouro insuficiente! Precisa de ${fmt(nextExtraCost)}G.`, 'error');
      return;
    }
    const res = await arenaTicketAction(state.sessionToken, true);
    if (!res.ok) {
      showToast(res.error || 'Nao foi possivel comprar ingresso.', 'error');
      return;
    }
    state.gold -= nextExtraCost;
    saveState(state);
    sfx.upgrade();
    updateHUD();
    showToast(`+1 Ingresso de Arena comprado!`);
    renderArena(true);
  });

  screenEl.querySelectorAll('[data-claim-season]').forEach(btn => {
    btn.onclick = async () => {
      const id = Number(btn.dataset.claimSeason);
      const res = await claimSeasonReward(state.sessionToken, id);
      if (!res.ok) {
        showToast(res.error || 'Erro ao resgatar premio.', 'error');
        return;
      }
      state.gems += res.gems_reward;
      saveState(state);
      sfx.victory();
      updateHUD();
      showToast(`Premio de ${res.rank_pos}o lugar resgatado: +${fmt(res.gems_reward)} Diamantes!`);
      renderArena(true);
    };
  });

  screenEl.querySelectorAll('[data-pvp-idx]').forEach(btn => {
    btn.onclick = async () => {
      const opp = (hub.opponents || [])[Number(btn.dataset.pvpIdx)];
      if (!opp) return;
      btn.disabled = true;
      const tRes = await arenaTicketAction(state.sessionToken, false);
      if (!tRes.ok) {
        btn.disabled = false;
        showToast(tRes.error || 'Sem ingressos de Arena.', 'error');
        renderArena(true);
        return;
      }
      arenaHubCache = null;
      startPvpBattle(opp);
    };
  });
}

function startPvpBattle(opponent) {
  sfx.click();
  sfx.setBgmMode('battle');

  const buildUnit = (id, level, awake, prestigeResets) => {
    const base = CHAR_MAP[id];
    if (!base) return null;
    const stats = getPvpCharStats(id, { level: level || 1, awake: awake || 0 });
    return {
      id,
      name: base.name,
      element: base.element,
      skill: base.skill,
      skillMult: base.skillMult ?? 1.4,
      skillCooldown: getCharCooldown(base),
      skillEffects: Array.isArray(base.skillEffects) ? base.skillEffects : [],
      mythicPassive: base.mythicPassive || null,
      flameStacks: 0,
      antiHealTurns: 0,
      img: resolveAsset(base.img),
      rarity: base.rarity,
      atk: stats.atk,
      def: stats.def,
      maxHp: stats.hp,
      hp: stats.hp,
      prestigeMult: getPvpPrestigeMult(prestigeResets),
      shield: 0,
      atkBuffPct: 0,
      atkBuffTurns: 0,
      defBreakPct: 0,
      defBreakTurns: 0,
      dotDmg: 0,
      dotTurns: 0,
      turns: 0,
    };
  };

  const allies = state.team
    .map(id => buildUnit(id, state.owned[id]?.level, state.owned[id]?.awake, state.prestigeResets))
    .filter(Boolean);

  const enemies = (opponent.team_snapshot || [])
    .map(m => buildUnit(m.id, m.level, m.awake, opponent.prestige_resets))
    .filter(Boolean);

  if (allies.length === 0 || enemies.length === 0) {
    showToast('Equipe invalida para combate PvP.', 'error');
    renderArena(true);
    return;
  }

  // Britta 6★ Mythic Passive (Espírito da Colina): 15% HP starting shield for her team
  [allies, enemies].forEach(team => {
    if (team.some(u => u.mythicPassive?.id === 'hill_fortress')) {
      team.forEach(u => { u.shield = Math.max(u.shield, Math.round(u.maxHp * 0.15)); });
    }
  });

  battleActive = true;

  const renderRow = (list, prefix) => list.map((u, i) => `
    <div class="ally-fighter ${u.hp <= 0 ? 'ko' : ''}" id="${prefix}-${i}" style="position:relative;">
      <div class="rarity-${u.rarity}" style="border-radius:11px;padding:2px;">
        <div class="img-clip square"><img class="face-focus" src="${u.img}" alt="${u.name}" style="${faceStyle(CHAR_MAP[u.id], 1.42)}" /></div>
      </div>
      <div style="font-size:10px;font-weight:800;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
        ${elIcon(u.element)} ${u.name}
      </div>
      <div class="hp-bar-wrap" style="height:9px;margin-top:3px;position:relative;">
        <div class="hp-bar-fill ${prefix === 'pvp-a' ? 'ally' : ''}" style="width:100%;"></div>
        <div class="hp-shield-bar" style="width:0%;"></div>
      </div>
    </div>
  `).join('');

  openModal(`
    <div class="arena-box" id="arena-box" style="position:relative;overflow:hidden;">
      <div class="arena-top-bar">
        <span style="font-size:12px;font-weight:800;color:#fde047;">ARENA 4v4 • vs ${escHtml(opponent.player_name)}</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-ghost btn-sm" id="btn-pvp-speed">${battleSpeed}x</button>
          <button class="btn btn-danger btn-sm" id="btn-pvp-flee">Sair</button>
        </div>
      </div>

      <div style="font-size:10px;font-weight:800;color:#fb7185;margin-bottom:4px;text-align:center;">
        Equipe de ${escHtml(opponent.player_name)} (${fmt(opponent.mmr)} MMR)
      </div>
      <div class="arena-allies" style="margin-bottom:10px;">${renderRow(enemies, 'pvp-e')}</div>

      <div class="battle-log" id="battle-log">Duelo 4v4 iniciado!</div>

      <div style="font-size:10px;font-weight:800;color:#4ade80;margin:8px 0 4px;text-align:center;">
        Sua Equipe (${escHtml(state.playerName)})
      </div>
      <div class="arena-allies">${renderRow(allies, 'pvp-a')}</div>
    </div>
  `, false);

  document.getElementById('btn-pvp-speed').onclick = () => {
    cycleBattleSpeed();
    document.getElementById('btn-pvp-speed').textContent = `${battleSpeed}x`;
  };
  document.getElementById('btn-pvp-flee').onclick = async () => {
    battleActive = false;
    sfx.setBgmMode('lobby');
    await reportPvpResult(state.sessionToken, opponent.mmr, false);
    closeModal();
    renderArena(true);
  };

  const syncBar = (u, prefix, idx, flashHeal = false) => {
    const el = document.getElementById(`${prefix}-${idx}`);
    if (!el) return;
    const fill = el.querySelector('.hp-bar-fill');
    const sh = el.querySelector('.hp-shield-bar');
    if (fill) fill.style.width = `${Math.max(0, Math.round((u.hp / u.maxHp) * 100))}%`;
    if (sh) sh.style.width = `${Math.min(100, Math.round((u.shield / u.maxHp) * 100))}%`;
    if (u.hp <= 0) el.classList.add('ko');
    else el.classList.remove('ko');
    if (flashHeal) {
      el.classList.remove('healed');
      void el.offsetWidth;
      el.classList.add('healed');
    }
  };
  allies.forEach((u, i) => syncBar(u, 'pvp-a', i));
  enemies.forEach((u, i) => syncBar(u, 'pvp-e', i));

  const triggerShake = () => {
    const box = document.getElementById('arena-box');
    if (!box) return;
    box.classList.remove('shake');
    void box.offsetWidth;
    box.classList.add('shake');
    setTimeout(() => box.classList.remove('shake'), 280);
  };

  const triggerCutIn = (u, color) => {
    const box = document.getElementById('arena-box');
    if (!box) return;
    const c = CHAR_MAP[u.id] || u;
    const el = document.createElement('div');
    el.className = 'skill-cutin';
    el.style.setProperty('--cutin-color', color);
    el.innerHTML = `
      <img src="${u.img}" alt="${u.name}" style="--face-pos:${c.facePos || '50% 22%'};" />
      <div class="skill-cutin-txt">
        <div style="font-size:10px;font-weight:900;color:#fde047;letter-spacing:1px;">${starsStr(u.rarity)} ${u.name.toUpperCase()}</div>
        <div style="font-size:15px;font-weight:900;color:#fff;">${u.skill}</div>
      </div>
    `;
    box.appendChild(el);
    setTimeout(() => el.remove(), 540);
  };

  let side = 0; // 0 = ally, 1 = enemy
  let aCursor = 0;
  let eCursor = 0;
  let roundLimit = 80;

  async function finishPvp(won) {
    battleActive = false;
    sfx.setBgmMode('lobby');
    if (won) sfx.victory();
    else sfx.defeat();

    const rep = await reportPvpResult(state.sessionToken, opponent.mmr, won);
    const delta = rep.ok ? rep.delta : 0;
    const newMmr = rep.ok ? rep.new_mmr : 1000;
    const sign = delta >= 0 ? '+' : '';

    openModal(`
      <div class="modal-box" style="text-align:center;">
        <div>${won ? ICONS.trophy : ICONS.arena}</div>
        <h2 style="color:${won ? '#fde047' : '#fb7185'};margin:6px 0;">${won ? 'VITORIA NA ARENA!' : 'DERROTA NA ARENA'}</h2>
        <p style="font-size:12px;color:#cbd5e1;margin-bottom:12px;">
          Duelo 4v4 contra <strong>${escHtml(opponent.player_name)}</strong>
        </p>
        <div style="background:#0f172a;border-radius:12px;padding:12px;margin-bottom:14px;font-size:14px;line-height:1.8;">
          <div>MMR: <strong style="color:${delta >= 0 ? '#4ade80' : '#fb7185'};">${sign}${delta} MMR</strong></div>
          <div style="font-size:13px;color:#fde047;">Total Atual: <strong>${fmt(newMmr)} MMR</strong></div>
        </div>
        <button class="btn btn-primary" id="btn-pvp-done" style="width:100%;">Voltar para a Arena</button>
      </div>
    `);
    document.getElementById('btn-pvp-done').onclick = () => {
      closeModal();
      renderArena(true);
    };
  }

  function stepPvp() {
    if (!battleActive) return;
    const aliveA = allies.filter(u => u.hp > 0);
    const aliveE = enemies.filter(u => u.hp > 0);
    if (aliveE.length === 0) { finishPvp(true); return; }
    if (aliveA.length === 0 || roundLimit <= 0) { finishPvp(false); return; }
    roundLimit -= 1;

    const mySide = side === 0 ? allies : enemies;
    const oppSide = side === 0 ? enemies : allies;
    const myPrefix = side === 0 ? 'pvp-a' : 'pvp-e';
    const oppPrefix = side === 0 ? 'pvp-e' : 'pvp-a';
    const aliveOpp = side === 0 ? aliveE : aliveA;

    let actor = null;
    let actorIdx = 0;
    for (let tries = 0; tries < mySide.length; tries++) {
      const idx = side === 0 ? (aCursor++ % allies.length) : (eCursor++ % enemies.length);
      if (mySide[idx].hp > 0) {
        actor = mySide[idx];
        actorIdx = idx;
        break;
      }
    }
    side = side === 0 ? 1 : 0;
    if (!actor) { setTimeout(stepPvp, 100); return; }

    const target = aliveOpp[Math.floor(Math.random() * aliveOpp.length)];
    const targetIdx = oppSide.indexOf(target);

    // Tick DoT on actor at start of their turn
    if (actor.dotTurns > 0) {
      actor.dotTurns -= 1;
      actor.hp = Math.max(0, actor.hp - actor.dotDmg);
      syncBar(actor, myPrefix, actorIdx);
      if (actor.dotTurns === 0) actor.dotDmg = 0;
      if (actor.hp <= 0) { setTimeout(stepPvp, getBattleDelay(420)); return; }
    }

    actor.turns += 1;
    const actorCd = actor.skillCooldown || 2;
    const isSkill = ((actor.turns - 1) % actorCd) === 0;
    let activeMult = isSkill ? actor.skillMult : 1.0;
    const effects = isSkill ? actor.skillEffects : [];
    let d20Res = null;
    if (isSkill && effects.some(ef => ef.type === 'd20_roll')) {
      d20Res = rollLyraD20(actor.mythicPassive?.id === 'dnd_advantage');
      activeMult = d20Res.mult;
      spawnD20Popup(d20Res);
    }
    const noDmg = isSkill && activeMult <= 0;
    const elColor = ELEMENTS[actor.element].color;
    const { mult } = getElementMultiplier(actor.element, target.element);

    const atkBuffMult = 1 + (actor.atkBuffTurns > 0 ? actor.atkBuffPct : 0);
    if (actor.atkBuffTurns > 0) {
      actor.atkBuffTurns -= 1;
      if (actor.atkBuffTurns === 0) actor.atkBuffPct = 0;
    }

    let extraCrit = 0;
    let execMult = 1.0;
    for (const ef of effects) {
      if (ef.type === 'crit') extraCrit += Number(ef.value || 0);
      if (ef.type === 'execute' && !noDmg && (target.hp / target.maxHp) <= (ef.threshold || 0.40)) {
        execMult += Number(ef.value || 0.35);
      }
    }

    const defBreakMult = 1 + (target.defBreakTurns > 0 ? target.defBreakPct : 0);
    // 6★ Mythic Passives in PvP 4v4
    const hikariAuraMult = mySide.some(u => u.hp > 0 && u.mythicPassive?.id === 'team_atk_aura') ? 1.15 : 1.0;
    const elenaDmgRedMult = oppSide.some(u => u.hp > 0 && u.mythicPassive?.id === 'dawn_bastion') ? 0.85 : 1.0;
    let kaelStackMult = 1.0;
    if (actor.mythicPassive?.id === 'immortal_flame') {
      if (target.dotTurns > 0 && (actor.flameStacks || 0) < 5) actor.flameStacks = (actor.flameStacks || 0) + 1;
      kaelStackMult = 1 + (actor.flameStacks || 0) * 0.08;
    }
    const critDmgMult = actor.mythicPassive?.id === 'immortal_flame' ? 2.0 : 1.5;
    const defEff = actor.mythicPassive?.id === 'void_double_strike' ? target.def * 0.175 : target.def * 0.25;
    const danteHighHpMult = (actor.mythicPassive?.id === 'eclipse_wound' && (target.hp / target.maxHp) > 0.50) ? 1.20 : 1.0;

    const isCrit = !noDmg && (Boolean(d20Res?.guaranteedCrit) || Math.random() < (0.16 + extraCrit));
    const mitigated = Math.max(10, actor.atk * actor.prestigeMult * atkBuffMult * hikariAuraMult * kaelStackMult - defEff);
    const rawDmg = noDmg
      ? 0
      : Math.max(1, Math.round(mitigated * activeMult * mult * execMult * danteHighHpMult * defBreakMult * elenaDmgRedMult * (isCrit ? critDmgMult : 1) * (0.92 + Math.random() * 0.16)));

    let absorbed = 0;
    if (rawDmg > 0 && target.shield > 0) {
      absorbed = Math.min(target.shield, rawDmg);
      target.shield -= absorbed;
    }
    let dmg = Math.max(0, rawDmg - absorbed);
    if (dmg > 0) target.hp = Math.max(0, target.hp - dmg);

    const notes = [];
    if (d20Res) {
      const advStr = d20Res.r2 !== null ? `[${d20Res.r1},${d20Res.r2}]→` : '';
      notes.push(`d20 ${advStr}${d20Res.roll} ${d20Res.tierName}`);
      if (d20Res.defBreak > 0 && target.hp > 0) {
        target.defBreakPct = Math.max(target.defBreakPct, d20Res.defBreak);
        target.defBreakTurns = Math.max(target.defBreakTurns, d20Res.defBreakTurns || 2);
      }
      if (d20Res.selfShield > 0 && actor.hp > 0) {
        actor.shield = Math.max(actor.shield, Math.round(actor.maxHp * d20Res.selfShield));
        syncBar(actor, myPrefix, actorIdx);
      }
      if (d20Res.teamAtkBuff > 0) {
        mySide.forEach(u => {
          if (u.hp > 0) {
            u.atkBuffPct = Math.max(u.atkBuffPct, d20Res.teamAtkBuff);
            u.atkBuffTurns = Math.max(u.atkBuffTurns, 2);
          }
        });
      }
    }
    // Dante 6★ Mythic Passive: applies 50% Anti-Heal wound for 2 turns
    if (!noDmg && actor.mythicPassive?.id === 'eclipse_wound' && target.hp > 0) {
      target.antiHealTurns = 2;
      notes.push('Ferida -50% Cura');
    }
    // Raika 6★ Mythic Passive: 25% chance for Double Strike
    if (!noDmg && actor.mythicPassive?.id === 'void_double_strike' && target.hp > 0 && Math.random() < 0.25) {
      const extraHit = Math.max(1, Math.round(dmg * 0.55));
      target.hp = Math.max(0, target.hp - extraHit);
      dmg += extraHit;
      notes.push('Golpe Duplo');
    }
    // Britta 6★ Mythic Passive: reflects 25% damage back to attacker
    if (dmg > 0 && target.mythicPassive?.id === 'hill_fortress' && actor.hp > 0) {
      const refl = Math.max(1, Math.round(dmg * 0.25));
      actor.hp = Math.max(0, actor.hp - refl);
      syncBar(actor, myPrefix, actorIdx);
      notes.push(`Refletido -${fmt(refl)}`);
    }
    syncBar(target, oppPrefix, targetIdx);

    if (target.defBreakTurns > 0) {
      target.defBreakTurns -= 1;
      if (target.defBreakTurns === 0) target.defBreakPct = 0;
    }

    const healMultFor = u => (u.antiHealTurns > 0 ? 0.50 : 1.0);
    if (isSkill) {
      for (const ef of effects) {
        const val = Number(ef.value || 0);
        if (ef.type === 'lifesteal' && dmg > 0) {
          const h = Math.max(1, Math.round(dmg * val * healMultFor(actor)));
          actor.hp = Math.min(actor.maxHp, actor.hp + h);
          syncBar(actor, myPrefix, actorIdx, true);
          notes.push(`+${fmt(h)} HP`);
        } else if (ef.type === 'shield' && val > 0) {
          actor.shield = Math.max(actor.shield, Math.round(actor.maxHp * val));
          syncBar(actor, myPrefix, actorIdx);
          notes.push('Escudo');
        } else if (ef.type === 'shield_team' && val > 0) {
          mySide.forEach((u, i) => {
            if (u.hp > 0) { u.shield = Math.max(u.shield, Math.round(u.maxHp * val)); syncBar(u, myPrefix, i); }
          });
          notes.push('Escudo Grupo');
        } else if (ef.type === 'atk_buff' && val > 0) {
          const t = ef.turns || 2;
          mySide.forEach(u => {
            if (u.hp > 0) { u.atkBuffPct = Math.max(u.atkBuffPct, val); u.atkBuffTurns = Math.max(u.atkBuffTurns, t); }
          });
          notes.push(`+${Math.round(val * 100)}% ATK`);
        } else if (ef.type === 'def_break' && val > 0 && target.hp > 0) {
          target.defBreakPct = Math.max(target.defBreakPct, val);
          target.defBreakTurns = Math.max(target.defBreakTurns, ef.turns || 2);
          notes.push('Quebra DEF');
        } else if (ef.type === 'dot' && val > 0 && target.hp > 0) {
          const tick = Math.max(1, Math.round(actor.atk * actor.prestigeMult * atkBuffMult * val));
          target.dotDmg = Math.max(target.dotDmg, tick);
          target.dotTurns = Math.max(target.dotTurns, ef.turns || 2);
          notes.push('Dano Continuo');
        } else if (ef.type === 'heal_ally' && val > 0) {
          const liv = mySide.filter(u => u.hp > 0).sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
          if (liv[0]) {
            const h = Math.round(liv[0].maxHp * val * healMultFor(liv[0]));
            liv[0].hp = Math.min(liv[0].maxHp, liv[0].hp + h);
            syncBar(liv[0], myPrefix, mySide.indexOf(liv[0]), true);
            notes.push(`Curou ${liv[0].name}`);
          }
        } else if (ef.type === 'heal_team' && val > 0) {
          mySide.forEach((u, i) => {
            if (u.hp > 0) { u.hp = Math.min(u.maxHp, u.hp + Math.round(u.maxHp * val * healMultFor(u))); syncBar(u, myPrefix, i, true); }
          });
          notes.push('Cura Grupo');
        } else if (ef.type === 'cleanse') {
          mySide.forEach(u => {
            if (u.hp > 0) {
              u.defBreakPct = 0;
              u.defBreakTurns = 0;
              u.dotDmg = 0;
              u.dotTurns = 0;
              u.antiHealTurns = 0;
            }
          });
          notes.push('Purificacao');
        } else if (ef.type === 'revive') {
          const fallen = mySide.find(u => u.hp <= 0);
          if (fallen) {
            fallen.hp = Math.max(1, Math.round(fallen.maxHp * (ef.revivePct || 0.35)));
            syncBar(fallen, myPrefix, mySide.indexOf(fallen), true);
            notes.push(`Reviveu ${fallen.name}`);
          }
          if (val > 0) {
            mySide.forEach((u, i) => {
              if (u.hp > 0) { u.hp = Math.min(u.maxHp, u.hp + Math.round(u.maxHp * val)); syncBar(u, myPrefix, i, true); }
            });
          }
        }
      }
    }

    // Seraphina 6★ Mythic Passive (Graça das Marés): auto-heals lowest HP ally 6% each turn
    if (actor.hp > 0 && actor.mythicPassive?.id === 'tidal_regen') {
      const liv = mySide.filter(u => u.hp > 0).sort((a, b) => (a.hp / a.maxHp) - (b.hp / b.maxHp));
      if (liv[0]) {
        const rh = Math.max(1, Math.round(liv[0].maxHp * 0.06 * healMultFor(liv[0])));
        liv[0].hp = Math.min(liv[0].maxHp, liv[0].hp + rh);
        syncBar(liv[0], myPrefix, mySide.indexOf(liv[0]), true);
        notes.push(`Mares +${fmt(rh)}`);
      }
    }
    if (actor.antiHealTurns > 0) actor.antiHealTurns -= 1;

    const actorEl = document.getElementById(`${myPrefix}-${actorIdx}`);
    actorEl?.classList.add('attacking');
    setTimeout(() => actorEl?.classList.remove('attacking'), 200);

    if (isSkill && actor.rarity >= 5) triggerCutIn(actor, elColor);
    if (!noDmg && (isCrit || (isSkill && actor.rarity >= 5))) triggerShake();
    sfx.hit(!noDmg && (isSkill || isCrit));

    const logEl = document.getElementById('battle-log');
    if (logEl) {
      const fxTxt = notes.length ? ` <span style="color:#7dd3fc;">(${notes.join(', ')})</span>` : '';
      const sideTag = myPrefix === 'pvp-a' ? '<span style="color:#4ade80;">[SEU]</span>' : '<span style="color:#fb7185;">[RIVAL]</span>';
      logEl.innerHTML = noDmg
        ? `${sideTag} <strong>${actor.name}</strong> ativou <strong style="color:${elColor};">${actor.skill}</strong>!${fxTxt}`
        : `${sideTag} <strong>${actor.name}</strong> ${isSkill ? `usou <strong style="color:${elColor};">${actor.skill}</strong>` : 'atacou'} em <strong>${target.name}</strong>: <strong style="color:${elColor};">${fmt(dmg)}</strong>${isCrit ? ' CRIT!' : ''}${fxTxt}`;
    }

    setTimeout(stepPvp, getBattleDelay(560));
  }

  setTimeout(stepPvp, 480);
}

// ==========================================
// ROUTER & INIT
// ==========================================
function renderScreen() {
  const feat = CHAR_MAP[state.featuredId] || CHARACTERS[0];
  if (currentTab === 'underworld') setVfxTheme('underworld');
  else if (currentTab === 'gacha') setVfxTheme('light');
  else if (currentTab === 'arena') setVfxTheme('fire');
  else if (currentTab === 'battle' && activeChapter === 2) setVfxTheme('emerald');
  else if (currentTab === 'battle' && activeChapter === 3) setVfxTheme('celestial');
  else setVfxTheme(feat?.element || 'light');

  if (currentTab === 'home') renderHome();
  else if (currentTab === 'gacha') renderGacha();
  else if (currentTab === 'collection') renderCollection();
  else if (currentTab === 'battle') renderBattle();
  else if (currentTab === 'underworld') renderUnderworld();
  else if (currentTab === 'arena') renderArena(true);
  else if (currentTab === 'quests') renderQuests();
  else if (currentTab === 'account') renderAccount();
}

// Hydrate static HUD & Bottom Nav SVG Icons
document.getElementById('ico-gold').innerHTML = ICONS.gold;
document.getElementById('ico-gem').innerHTML = ICONS.gem;
document.getElementById('ico-energy').innerHTML = ICONS.energy;
document.getElementById('ico-power').innerHTML = ICONS.sword;
document.getElementById('btn-mute').innerHTML = ICONS.soundOn;
document.querySelectorAll('[data-nav-ico]').forEach(el => {
  el.innerHTML = ICONS[el.dataset.navIco] || '';
});

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => setTab(btn.dataset.tab));
});

document.getElementById('btn-mute').addEventListener('click', () => {
  const muted = sfx.toggleMute();
  document.getElementById('btn-mute').innerHTML = muted ? ICONS.soundOff : ICONS.soundOn;
});

document.getElementById('btn-energy-refill').addEventListener('click', () => {
  sfx.click();
  openEnergyRefillModal();
});

// Start cozy fantasy BGM automatically on first user gesture (browser autoplay rule)
const unlockBgm = () => {
  if (!sfx.muted && !sfx.bgmStarted) sfx.startBgm('lobby');
  document.removeEventListener('pointerdown', unlockBgm);
  document.removeEventListener('keydown', unlockBgm);
};
document.addEventListener('pointerdown', unlockBgm, { once: true });
document.addEventListener('keydown', unlockBgm, { once: true });

let conflictModalShown = false;
function showCloudConflictModal() {
  if (conflictModalShown || battleActive) return;
  conflictModalShown = true;
  openModal(`
    <div class="modal-box" style="text-align:center;">
      <h3 style="color:#fbbf24;margin-bottom:8px;">Conta Atualizada em Outro Aparelho</h3>
      <p style="font-size:12px;color:#cbd5e1;line-height:1.55;margin-bottom:12px;">
        Detectamos um progresso mais novo salvo na nuvem em outro dispositivo ou aba. Para evitar perda de progresso, sincronize agora antes de continuar jogando.
      </p>
      <button class="btn btn-gold" id="btn-sync-conflict-now" style="width:100%;margin-bottom:8px;">
        Baixar Progresso Mais Recente
      </button>
      <button class="btn btn-ghost btn-sm" id="btn-sync-conflict-later" style="width:100%;">Fechar</button>
    </div>
  `, false);
  document.getElementById('btn-sync-conflict-later').onclick = () => {
    conflictModalShown = false;
    closeModal();
  };
  document.getElementById('btn-sync-conflict-now').onclick = async () => {
    const btn = document.getElementById('btn-sync-conflict-now');
    btn.disabled = true;
    const syncRes = await syncCloudByToken(state.sessionToken);
    conflictModalShown = false;
    if (syncRes.ok && syncRes.save_data) {
      state = sanitizeLoadedState({
        ...syncRes.save_data,
        sessionToken: syncRes.session_token,
        transferCode: syncRes.transfer_code,
        cloudRevision: syncRes.revision || 0,
        lastCloudSavedAt: Date.now(),
        hasUnsavedProgress: false,
      });
      saveState(state, true);
      closeModal();
      updateHUD();
      renderScreen();
      showToast(`Progresso atualizado da nuvem (Rev. #${state.cloudRevision})!`);
    } else {
      btn.disabled = false;
      showToast(syncRes.error || 'Erro ao baixar da nuvem.', 'error');
    }
  };
}

// Boot game after decoding assets/bundle.pak into memory
async function bootApp() {
  screenEl.innerHTML = `
    <div class="boot-loader">
      <div class="boot-logo">Anime Warlords</div>
      <div class="boot-bar-bg"><div class="boot-bar-fill" id="boot-bar-fill"></div></div>
      <div class="boot-pct" id="boot-pct">Carregando recursos... 0%</div>
    </div>
  `;
  const fillEl = document.getElementById('boot-bar-fill');
  const pctEl = document.getElementById('boot-pct');

  await loadAssetBundle('assets/bundle.pak?v=100', pct => {
    if (fillEl) fillEl.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `Carregando recursos... ${pct}%`;
  });

  hydrateGameAssets(CHARACTERS, STAGES);
  initAmbientVfx('ambient-vfx');

  setCloudEventHandlers({
    onConflict: () => showCloudConflictModal(),
    onError: res => {
      if (res?.error) showToast(`Aviso de nuvem: ${res.error}`, 'error');
    },
  });

  // Auto-sync from cloud on startup BEFORE starting energy tick (prevents stale device overwrites!)
  let justRestoredFromEra1 = false;
  if (isCloudConfigured() && state.sessionToken) {
    const syncRes = await syncCloudByToken(state.sessionToken);
    if (syncRes.ok && syncRes.save_data) {
      const cloudRev = syncRes.revision || 0;
      const localRev = state.cloudRevision || 0;
      const cloudTime = syncRes.updated_at ? Date.parse(syncRes.updated_at) : 0;
      const isServerRestore = Boolean(
        syncRes.save_data.era1Restored &&
        (Number(syncRes.save_data.era1RestoredAt) || 0) > (Number(state.era1RestoredAt) || 0)
      );
      const localUnsavedNewer = Boolean(state.hasUnsavedProgress)
        && cloudRev <= localRev
        && (state.localUpdatedAt || 0) > (state.lastCloudSavedAt || 0)
        && (state.localUpdatedAt || 0) > (cloudTime + 2000);
      if (isServerRestore || cloudRev > localRev) {
        state = sanitizeLoadedState({
          ...syncRes.save_data,
          sessionToken: syncRes.session_token,
          transferCode: syncRes.transfer_code,
          cloudRevision: cloudRev,
          lastCloudSavedAt: Date.now(),
          hasUnsavedProgress: false,
        });
        saveState(state, true);
        if (isServerRestore) justRestoredFromEra1 = true;
      } else if (localUnsavedNewer) {
        state.cloudRevision = Math.max(localRev, cloudRev);
        await pushCloudSave(state);
      }
    } else if (syncRes.not_found) {
      // First time backing up this account to the cloud
      const pushRes = await pushCloudSave(state);
      if (pushRes?.ok && pushRes.account_era && (state.accountEra || 1) !== pushRes.account_era) {
        state.accountEra = pushRes.account_era;
        saveState(state, true);
      }
    }
  }

  // Start Live Energy Tick ONLY after initial cloud sync (local-only save: passive regen must never overwrite cloud!)
  setInterval(() => {
    const { changed } = tickEnergy(state);
    if (changed) saveState(state, true);
    updateHUD();
  }, 1000);

  // Flush pending cloud save on tab hide/close, and auto-pull newer cloud revision when returning after >= 30s
  let lastHiddenAt = 0;
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') {
      lastHiddenAt = Date.now();
      flushCloudSave(state);
    } else if (document.visibilityState === 'visible' && isCloudConfigured() && state.sessionToken && !battleActive) {
      const awayMs = lastHiddenAt ? (Date.now() - lastHiddenAt) : 0;
      if (awayMs >= 30000 || cloudStatus.state === 'conflict') {
        const syncRes = await syncCloudByToken(state.sessionToken);
        if (syncRes.ok && syncRes.save_data && (syncRes.revision || 0) > (state.cloudRevision || 0)) {
          state = sanitizeLoadedState({
            ...syncRes.save_data,
            sessionToken: syncRes.session_token,
            transferCode: syncRes.transfer_code,
            cloudRevision: syncRes.revision || 0,
            lastCloudSavedAt: Date.now(),
            hasUnsavedProgress: false,
          });
          saveState(state, true);
          updateHUD();
          renderScreen();
          showToast(`Progresso sincronizado com a nuvem (Rev. #${state.cloudRevision})!`);
        }
      }
    }
  });
  window.addEventListener('pagehide', () => flushCloudSave(state));

  await syncActiveSeasonBanner(true);

  const bootRaid = checkCitadelRaid(state);
  if (bootRaid) {
    if (bootRaid.type === 'defended') {
      showToast(`Invasão repelida em ${bootRaid.buildingName}! +${fmt(bootRaid.gold)}G e +${fmt(bootRaid.gems)} Diamantes!`, 'success');
    } else {
      showToast(`Alerta: ${bootRaid.buildingName} foi invadido (Nv.${bootRaid.oldLevel} → Nv.${bootRaid.newLevel})! Veja na aba Prédios.`, 'error');
    }
  }

  updateHUD();
  renderScreen();
  if (justRestoredFromEra1) {
    openModal(`
      <div class="modal-box" style="text-align:center;">
        <h3 style="color:#fde047;margin-bottom:8px;">Conta Restaurada!</h3>
        <p style="font-size:12px;color:#cbd5e1;line-height:1.55;margin-bottom:12px;">
          Ouvimos o feedback de vocês: a <strong>Era 2</strong> agora é uma expansão <strong>sem reset de contas</strong>!
        </p>
        <div style="background:#0f172a;border:1.5px solid rgba(74,222,128,0.45);border-radius:12px;padding:11px;margin-bottom:12px;text-align:left;font-size:11px;color:#e2e8f0;line-height:1.6;">
          <div style="font-weight:900;color:#4ade80;margin-bottom:4px;">O que foi devolvido à sua conta:</div>
          <div>• Time principal, níveis e despertares salvos no Hall da Fama</div>
          <div>• Renascimentos, nível do Vaelor e progresso de Campanha</div>
          <div>• Você manteve o 6★ gratuito do Kit do Pioneiro</div>
          <div>• Compensação especial: <strong>+15.000 Diamantes</strong> e <strong>+500.000 Ouro</strong></div>
        </div>
        <button class="btn btn-gold" id="btn-restore-ok" style="width:100%;">Voltar para a batalha!</button>
      </div>
    `);
    document.getElementById('btn-restore-ok').onclick = () => { closeModal(); renderScreen(); };
    return;
  }
  const migrated = await checkEra2MigrationIfNeeded();
  if (!migrated) showUpdatePopupIfNeeded();
}

async function openHallOfFameModal() {
  const bannerImg = resolveAsset('assets/images/era1_banner.jpg');
  openModal(`
    <div class="modal-box" style="text-align:center;">
      <button class="modal-close" id="close-hof">✕</button>
      <div style="padding:20px;color:#cbd5e1;font-size:12px;">Carregando Hall da Fama...</div>
    </div>
  `);
  document.getElementById('close-hof').onclick = closeModal;

  const res = isCloudConfigured() ? await fetchHallOfFame(state.sessionToken) : { ok: false };
  const closed = Boolean(res.ok && res.era1_closed);
  const rows = (res.ok && Array.isArray(res.hall_of_fame)) ? res.hall_of_fame : [];
  const activeEra = res.ok ? (res.active_era || 1) : 1;

  let listHtml = '';
  if (rows.length === 0 && !closed) {
    listHtml = `
      <div style="background:#0f172a;border:1px dashed rgba(250,204,21,0.45);border-radius:14px;padding:16px 12px;text-align:center;color:#cbd5e1;font-size:12px;line-height:1.55;">
        <div style="font-size:13px;font-weight:900;color:#fde047;margin-bottom:4px;">Hall da Fama da Era 1</div>
        Os <strong>20 maiores guerreiros</strong> da Arena na Era 1 ficam eternizados para sempre neste Hall da Fama.<br/>
        <span style="color:#7dd3fc;font-size:11px;">Suas contas e personagens nunca são apagados.</span>
      </div>
    `;
  } else if (rows.length === 0) {
    listHtml = `<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12px;">Nenhum registro salvo na Era 1.</div>`;
  } else {
    listHtml = rows.map(row => {
      const rColor = row.rank === 1 ? '#fde047' : row.rank === 2 ? '#e2e8f0' : row.rank === 3 ? '#fb923c' : '#94a3b8';
      const thumbs = (row.team_snapshot || []).slice(0, 4).map(m => {
        const c = CHAR_MAP[m.id];
        if (!c) return '';
        return `<img src="${resolveAsset(c.img)}" alt="${c.name}" style="width:24px;height:24px;border-radius:6px;object-fit:cover;object-position:${c.facePos || '50% 20%'};border:1px solid ${RARITIES[c.rarity]?.color || '#475569'};" />`;
      }).join('');
      return `
        <div style="display:grid;grid-template-columns:30px 1fr auto;align-items:center;gap:8px;padding:8px 9px;border-radius:11px;background:#0f172a;border:1px solid ${row.rank <= 3 ? rColor + '55' : '#1e293b'};margin-bottom:6px;text-align:left;">
          <div style="font-size:13px;font-weight:900;color:${rColor};text-align:center;">#${row.rank}</div>
          <div style="min-width:0;">
            <div style="font-size:12px;font-weight:900;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(row.player_name)}</div>
            <div style="font-size:10px;color:#94a3b8;">Poder ${fmt(row.team_power)} • Vaelor Nv.${row.underworld_level}</div>
            ${thumbs ? `<div style="display:flex;gap:3px;margin-top:3px;">${thumbs}</div>` : ''}
          </div>
          <div style="text-align:right;">
            <div style="font-size:12px;font-weight:900;color:#fde047;">${fmt(row.mmr)}</div>
            <div style="font-size:9px;color:#94a3b8;">MMR</div>
          </div>
        </div>
      `;
    }).join('');
  }

  openModal(`
    <div class="modal-box" style="max-height:86vh;overflow-y:auto;padding:14px;">
      <button class="modal-close" id="close-hof">✕</button>
      <div style="position:relative;border-radius:14px;overflow:hidden;border:1.5px solid rgba(250,204,21,0.55);margin-bottom:12px;aspect-ratio:16/9;background:#020617;">
        <img src="${bannerImg}" alt="Hall da Fama Era 1" style="width:100%;height:100%;object-fit:cover;display:block;" />
        <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(2,6,23,0.08) 35%,rgba(9,13,22,0.94) 100%);"></div>
        <div style="position:absolute;bottom:10px;left:12px;right:12px;">
          <div style="font-size:10px;font-weight:900;letter-spacing:1px;color:#fde047;text-transform:uppercase;">Hall da Fama Eterno • Era Atual: ${activeEra}</div>
          <div style="font-size:17px;font-weight:900;color:#fff;text-shadow:0 2px 8px #000;">Lendas da Era 1 (Top 20)</div>
        </div>
      </div>
      ${state.era1Pioneer ? `<div style="margin-bottom:10px;padding:7px 10px;border-radius:10px;background:rgba(250,204,21,0.14);border:1px solid #facc15;font-size:11px;color:#fde047;font-weight:800;text-align:center;">Selo Ativo: ${escHtml(state.pioneerBadge || 'Jogador da Era 1')}</div>` : ''}
      <div>${listHtml}</div>
      <button class="btn btn-ghost btn-sm" id="btn-hof-close" style="width:100%;margin-top:6px;">Fechar</button>
    </div>
  `);
  document.getElementById('close-hof').onclick = closeModal;
  document.getElementById('btn-hof-close').onclick = closeModal;
}

async function checkEra2MigrationIfNeeded() {
  if (!isCloudConfigured() || !state.sessionToken) return false;
  const res = await fetchHallOfFame(state.sessionToken);
  if (!res.ok || !res.era1_closed || (res.active_era || 1) < 2) return false;
  if (!res.me?.exists || !res.me?.needs_era2_migration) {
    if ((state.accountEra || 1) < (res.active_era || 2)) {
      state.accountEra = res.active_era || 2;
      saveState(state, true);
    }
    return false;
  }

  const isPioneer = Boolean(res.me?.era1_pioneer);
  const bannerImg = resolveAsset('assets/images/era1_banner.jpg');

  openModal(`
    <div class="modal-box" style="text-align:center;max-height:86vh;overflow-y:auto;">
      <div style="position:relative;border-radius:14px;overflow:hidden;border:1.5px solid #facc15;margin-bottom:12px;aspect-ratio:16/9;">
        <img src="${bannerImg}" alt="Expansão Era 2" style="width:100%;height:100%;object-fit:cover;display:block;" />
        <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(2,6,23,0.1) 30%,rgba(9,13,22,0.92) 100%);"></div>
        <div style="position:absolute;bottom:10px;left:10px;right:10px;">
          <div style="font-size:10px;font-weight:900;color:#fde047;letter-spacing:1px;">EXPANSÃO ERA 2 (SEM RESET!)</div>
          <div style="font-size:17px;font-weight:900;color:#fff;">Presente de Pioneiro da Era 1</div>
        </div>
      </div>
      <p style="font-size:12px;color:#cbd5e1;line-height:1.5;margin-bottom:10px;">
        Sua conta, heróis, níveis e progresso continuam <strong>100% intactos</strong>! Resgate seu presente por jogar desde a Era 1:
      </p>
      <div style="background:#0f172a;border:1.5px solid rgba(250,204,21,0.45);border-radius:12px;padding:11px;margin-bottom:12px;text-align:left;font-size:11px;color:#e2e8f0;line-height:1.6;">
        <div style="font-weight:900;color:#fde047;margin-bottom:4px;">Seu Presente do Pioneiro:</div>
        <div>• <strong>1 Personagem 6★ Mítico gratuito</strong> (sorteio justo com chance igual)</div>
        <div>• Presente <strong>"Jogador da Era 1"</strong>: +1.500 Diamantes e +5.000 Ouro</div>
        <div>• Selo exclusivo <strong>Jogador da Era 1</strong> no Ranking</div>
      </div>
      <button class="btn btn-gold" id="btn-claim-era2" style="width:100%;padding:12px;font-size:13px;">
        Resgatar Presente da Era 2
      </button>
    </div>
  `, false);

  document.getElementById('btn-claim-era2').onclick = async () => {
    const btn = document.getElementById('btn-claim-era2');
    btn.disabled = true;
    const claimRes = await claimEra2PioneerKit(state.sessionToken);
    if (!claimRes.ok) {
      btn.disabled = false;
      showToast(claimRes.error || 'Erro ao resgatar presente.', 'error');
      return;
    }
    const migrated = applyEra2PioneerReset(state, isPioneer);
    state = migrated.state;
    await pushCloudSave(state);
    await updateCloudTeamMeta(state.sessionToken, getTeamPower(state), buildTeamSnapshot(state));
    sfx.victory();
    updateHUD();
    renderScreen();
    if (migrated.pioneerChar) {
      const c = migrated.pioneerChar;
      openModal(`
        <div class="modal-box" style="text-align:center;">
          <h3 style="color:#fde047;margin-bottom:8px;">Presente do Pioneiro Recebido!</h3>
          <div class="col-card rarity-6" style="width:110px;height:110px;margin:0 auto 10px;border-radius:16px;">
            <div class="img-clip"><img class="face-focus" src="${resolveAsset(c.img)}" alt="${c.name}" style="${faceStyle(c, 1.32)}" /></div>
          </div>
          <div style="font-size:16px;font-weight:900;color:#fff;">${c.name}</div>
          <div style="font-size:12px;color:#fde047;margin-bottom:8px;">${starsStr(6)} Mítico Gratuito da Era 1</div>
          <div style="font-size:11px;color:#cbd5e1;margin-bottom:12px;">
            + Presente <strong>Jogador da Era 1</strong> (+${fmt(migrated.bonusGems)} Diamantes e +${fmt(migrated.bonusGold)}G)! Toda a sua coleção foi preservada.
          </div>
          <button class="btn btn-primary" id="btn-era2-go" style="width:100%;">Continuar jogando!</button>
        </div>
      `);
      document.getElementById('btn-era2-go').onclick = () => { closeModal(); renderScreen(); };
    } else {
      closeModal();
    }
  };
  return true;
}

bootApp();
