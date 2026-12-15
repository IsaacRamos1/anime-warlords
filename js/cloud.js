// ==========================================
// ANIME WARLORDS — Cloud Save & Session Module (Supabase RPC)
// ==========================================

// Preencha com os dados do seu projeto gratuito em https://supabase.com
// (Project Settings -> API -> Project URL & anon public key)
export const SUPABASE_URL = 'https://cjazytwxegcoasikypog.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNqYXp5dHd4ZWdjb2FzaWt5cG9nIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMDM3NzgsImV4cCI6MjExMTc3OTc3OH0.3C_3QS-uzRzTGhVaX81H4T2VAUXR4l84DnZhQs5vA4k';

const DEVICE_ID_KEY = 'anime_warlords_device_id_v1';

export function isCloudConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getDeviceId() {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = 'dev_' + generateRandomHex(16);
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export function generateSessionToken() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return generateRandomHex(32);
}

export function generateTransferCode() {
  // Friendly uppercase alphabet (no 0/O/1/I ambiguity)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = len => {
    let out = '';
    const arr = new Uint8Array(len);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
    return out;
  };
  return `AW-${part(4)}-${part(4)}`;
}

function generateRandomHex(len) {
  const arr = new Uint8Array(Math.ceil(len / 2));
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('').slice(0, len);
}

async function callRpc(fnName, payload) {
  if (!isCloudConfigured()) {
    return { ok: false, offline: true, error: 'Nuvem não configurada (adicione SUPABASE_URL e SUPABASE_ANON_KEY em js/cloud.js).' };
  }
  try {
    const baseUrl = SUPABASE_URL.replace(/\/rest\/v1\/?$/i, '').replace(/\/$/, '');
    const bodyStr = JSON.stringify(payload);
    const resp = await fetch(`${baseUrl}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      body: bodyStr,
      keepalive: bodyStr.length < 60000,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { ok: false, error: data.message || `Erro HTTP ${resp.status}` };
    }
    return data;
  } catch (err) {
    return { ok: false, networkError: true, error: 'Falha de conexão com o servidor da nuvem.' };
  }
}

export const cloudStatus = {
  state: isCloudConfigured() ? 'idle' : 'unconfigured', // 'unconfigured' | 'idle' | 'saving' | 'synced' | 'conflict' | 'error'
  lastSyncAt: null,
  lastError: null,
};

const SAVE_STORAGE_KEY = 'anime_warlords_save_v1';
let syncTimer = null;
let retryTimer = null;
let pendingStateRef = null;
let inFlightSave = false;
let networkRetryCount = 0;
let cloudHandlers = { onConflict: null, onError: null };

export function setCloudEventHandlers(handlers = {}) {
  cloudHandlers = { ...cloudHandlers, ...handlers };
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (pendingStateRef && cloudStatus.state !== 'conflict') {
      networkRetryCount = 0;
      pushCloudSave(pendingStateRef);
    }
  });
}

export function hasPendingCloudSave() {
  return Boolean(pendingStateRef);
}

export function scheduleCloudSave(state, onStatusChange = null) {
  if (!isCloudConfigured()) return;
  if (cloudStatus.state === 'conflict') return; // Never overwrite a newer session on another device!
  pendingStateRef = state;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    pushCloudSave(state, onStatusChange);
  }, 1000);
}

export function flushCloudSave(state, onStatusChange = null) {
  if (!isCloudConfigured()) return;
  if (cloudStatus.state === 'conflict') return;
  const target = state || pendingStateRef;
  if (!target || !pendingStateRef) return;
  clearTimeout(syncTimer);
  clearTimeout(retryTimer);
  pushCloudSave(target, onStatusChange);
}

export async function pushCloudSave(state, onStatusChange = null) {
  if (!isCloudConfigured()) {
    cloudStatus.state = 'unconfigured';
    return { ok: false, offline: true };
  }
  clearTimeout(syncTimer);
  clearTimeout(retryTimer);
  pendingStateRef = state;
  if (inFlightSave) {
    // Another save is already in-flight; re-schedule right after it completes
    retryTimer = setTimeout(() => pushCloudSave(state, onStatusChange), 800);
    return { ok: false, queued: true };
  }

  inFlightSave = true;
  cloudStatus.state = 'saving';
  cloudStatus.lastError = null;
  if (onStatusChange) onStatusChange(cloudStatus);

  const nextRev = (state.cloudRevision || 0) + 1;
  const res = await callRpc('aw_save_progress', {
    p_token: state.sessionToken,
    p_code: state.transferCode,
    p_device_id: getDeviceId(),
    p_revision: nextRev,
    p_data: state,
  });
  inFlightSave = false;

  if (res.ok && !res.throttled) {
    state.cloudRevision = res.revision || nextRev;
    state.lastCloudSavedAt = Date.now();
    state.hasUnsavedProgress = false;
    pendingStateRef = null;
    networkRetryCount = 0;
    try {
      localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(state));
    } catch {}
    cloudStatus.state = 'synced';
    cloudStatus.lastSyncAt = Date.now();
    cloudStatus.lastError = null;
  } else if (res.throttled) {
    // Server asked to wait briefly; automatically retry so progress is never dropped!
    cloudStatus.state = 'saving';
    retryTimer = setTimeout(() => pushCloudSave(state, onStatusChange), 1200);
  } else if (res.conflict) {
    pendingStateRef = null;
    networkRetryCount = 0;
    cloudStatus.state = 'conflict';
    cloudStatus.lastError = res.message || 'Conta atualizada em outro dispositivo.';
    if (cloudHandlers.onConflict) cloudHandlers.onConflict(res);
  } else {
    cloudStatus.state = 'error';
    cloudStatus.lastError = res.error || 'Erro ao salvar na nuvem.';
    if (res.networkError && networkRetryCount < 3) {
      networkRetryCount += 1;
      retryTimer = setTimeout(() => pushCloudSave(state, onStatusChange), networkRetryCount * 4000);
    } else if (cloudHandlers.onError) {
      cloudHandlers.onError(res);
    }
  }

  if (onStatusChange) onStatusChange(cloudStatus);
  return res;
}

export async function loadCloudByCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return { ok: false, error: 'Digite um código válido (ex: AW-XXXX-XXXX).' };
  const res = await callRpc('aw_load_by_code', {
    p_code: clean,
    p_device_id: getDeviceId(),
  });
  if (res.ok) {
    cloudStatus.state = 'synced';
    cloudStatus.lastSyncAt = Date.now();
    cloudStatus.lastError = null;
  }
  return res;
}

export async function syncCloudByToken(token) {
  if (!token) return { ok: false, error: 'Token inválido.' };
  const res = await callRpc('aw_sync_by_token', {
    p_token: token,
    p_device_id: getDeviceId(),
  });
  if (res.ok) {
    cloudStatus.state = 'synced';
    cloudStatus.lastSyncAt = Date.now();
    cloudStatus.lastError = null;
  }
  return res;
}

export async function rotateCloudCode(state, newCode) {
  const res = await callRpc('aw_rotate_code', {
    p_token: state.sessionToken,
    p_new_code: newCode,
  });
  return res;
}


// ==========================================
// ARENA PVP 4v4 & RANKING GLOBAL RPCs
// ==========================================
export async function updateCloudTeamMeta(token, teamPower, teamSnapshot) {
  return callRpc('aw_update_team_meta', {
    p_token: token,
    p_team_power: Math.floor(teamPower || 0),
    p_team_snapshot: Array.isArray(teamSnapshot) ? teamSnapshot : [],
  });
}

export async function setCloudPlayerName(token, name) {
  return callRpc('aw_set_player_name', {
    p_token: token,
    p_name: name,
  });
}

export async function fetchArenaHub(token) {
  return callRpc('aw_get_arena_hub', {
    p_token: token,
  });
}

export async function arenaTicketAction(token, buyExtra = false) {
  return callRpc('aw_arena_ticket_action', {
    p_token: token,
    p_buy_extra: Boolean(buyExtra),
  });
}

export async function reportPvpResult(token, opponentMmr, won) {
  return callRpc('aw_report_pvp_result', {
    p_token: token,
    p_opponent_mmr: Math.floor(opponentMmr || 1000),
    p_won: Boolean(won),
  });
}

export async function claimSeasonReward(token, rewardId) {
  return callRpc('aw_claim_season_reward', {
    p_token: token,
    p_reward_id: Number(rewardId),
  });
}

export async function setPvpOptOut(token, optOut) {
  return callRpc('aw_set_pvp_opt_out', {
    p_token: token,
    p_opt_out: Boolean(optOut),
  });
}

export async function fetchActiveSeason() {
  return callRpc('aw_get_active_season', {});
}

export async function fetchHallOfFame(token) {
  return callRpc('aw_get_hall_of_fame', {
    p_token: token || null,
  });
}

export async function claimEra2PioneerKit(token) {
  return callRpc('aw_claim_pioneer_kit', {
    p_token: token,
  });
}

// ==========================================
// CHEFE MUNDIAL COOPERATIVO (100M+ HP, 5 DIAS)
// ==========================================
export async function fetchWorldBossHub(token) {
  return callRpc('aw_get_world_boss_hub', {
    p_token: token || null,
  });
}

export async function reportWorldBossAttack(token, damage) {
  return callRpc('aw_report_world_boss_attack', {
    p_token: token,
    p_damage: Math.max(0, Math.floor(Number(damage) || 0)),
  });
}

export async function claimWorldBossMilestone(token, milestonePct) {
  return callRpc('aw_claim_world_boss_milestone', {
    p_token: token,
    p_milestone: Math.floor(Number(milestonePct) || 0),
  });
}
