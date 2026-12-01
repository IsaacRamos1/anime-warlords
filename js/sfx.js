// ==========================================
// ANIME WARLORDS — Web Audio Synth SFX & BGM
// ==========================================

// Note frequency helper (MIDI note number -> Hz)
const midiHz = n => 440 * Math.pow(2, (n - 69) / 12);

// Dreamy Anime Fantasy Lobby Theme (16-step bar loop, warm harp + pad)
const LOBBY_MELODY = [
  74, 0, 77, 81, 79, 0, 77, 74,
  72, 0, 76, 79, 77, 0, 74, 0,
  74, 0, 81, 86, 84, 0, 81, 79,
  77, 0, 76, 74, 72, 0, 74, 0,
];
const LOBBY_ARP = [
  50, 57, 62, 65, 50, 57, 62, 65,
  48, 55, 60, 64, 48, 55, 60, 64,
  46, 53, 58, 62, 48, 55, 60, 64,
  50, 57, 62, 65, 45, 52, 57, 61,
];

// Energetic Anime Battle Theme (driving bass + heroic lead)
const BATTLE_LEAD = [
  62, 65, 69, 65, 70, 69, 67, 65,
  62, 62, 65, 69, 74, 0, 72, 69,
  70, 69, 67, 65, 64, 67, 69, 64,
  62, 65, 67, 69, 74, 0, 73, 0,
];
const BATTLE_BASS = [
  38, 38, 50, 38, 38, 38, 50, 38,
  34, 34, 46, 34, 36, 36, 48, 36,
  34, 34, 46, 34, 33, 33, 45, 33,
  38, 38, 50, 38, 45, 45, 57, 45,
];

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.bgmGain = null;
    this.muted = false;
    this.bgmMode = 'lobby'; // 'lobby' | 'battle'
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.bgmStarted = false;
    this.voiceAudio = null;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = this.muted ? 0 : 0.22;
        this.bgmGain.connect(this.ctx.destination);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setTargetAtTime(this.muted ? 0 : 0.22, this.ctx.currentTime, 0.06);
    }
    if (!this.muted && !this.bgmStarted) {
      this.startBgm(this.bgmMode);
    }
    return this.muted;
  }

  startBgm(mode = 'lobby') {
    this.init();
    if (!this.ctx) return;
    this.bgmMode = mode;
    this.bgmStarted = true;
    this._restartLoop();
  }

  setBgmMode(mode) {
    if (this.bgmMode === mode && this.bgmTimer) return;
    this.bgmMode = mode;
    if (this.bgmStarted) {
      this.bgmStep = 0;
      this._restartLoop();
    }
  }

  _restartLoop() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    const stepMs = this.bgmMode === 'battle' ? 185 : 310;
    this.bgmTimer = setInterval(() => this._tickBgm(), stepMs);
  }

  _playBgmVoice(freq, dur, type, vol, detune = 0) {
    if (!this.ctx || !this.bgmGain || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (detune) osc.detune.setValueAtTime(detune, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(gain);
    gain.connect(this.bgmGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  _tickBgm() {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    if (this.bgmMode === 'battle') {
      const idx = this.bgmStep % BATTLE_LEAD.length;
      const lead = BATTLE_LEAD[idx];
      const bass = BATTLE_BASS[idx];
      if (lead) this._playBgmVoice(midiHz(lead), 0.17, 'triangle', 0.24);
      if (bass) this._playBgmVoice(midiHz(bass), 0.16, 'sawtooth', 0.11);
    } else {
      const idx = this.bgmStep % LOBBY_MELODY.length;
      const mel = LOBBY_MELODY[idx];
      const arp = LOBBY_ARP[idx];
      if (mel) {
        // Celesta / Music-box sparkle
        this._playBgmVoice(midiHz(mel), 0.55, 'sine', 0.22);
        this._playBgmVoice(midiHz(mel + 12), 0.35, 'sine', 0.06);
      }
      if (arp) {
        // Warm harp arpeggio
        this._playBgmVoice(midiHz(arp), 0.62, 'triangle', 0.13);
      }
      // Soft atmospheric pad every 4 steps
      if (idx % 4 === 0 && arp) {
        this._playBgmVoice(midiHz(arp - 12), 1.3, 'sine', 0.10);
      }
    }
    this.bgmStep += 1;
  }

  tone(freq, duration = 0.12, type = 'triangle', volume = 0.12, delay = 0) {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  click() {
    this.tone(540, 0.06, 'sine', 0.08);
  }

  coin() {
    this.tone(987, 0.08, 'sine', 0.1, 0);
    this.tone(1318, 0.16, 'sine', 0.1, 0.07);
  }

  upgrade() {
    [440, 554, 659, 880].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.1, i * 0.06));
  }

  hit(superEffective = false) {
    this.tone(superEffective ? 220 : 150, 0.09, 'sawtooth', 0.11);
    if (superEffective) this.tone(660, 0.12, 'triangle', 0.09, 0.03);
  }

  summonStart(maxRarity = 3) {
    // Rising astral arpeggio + impact chime at 1.05s
    const notes = maxRarity >= 6
      ? [330, 392, 494, 587, 659, 784, 988, 1175]
      : maxRarity >= 5
        ? [330, 392, 494, 587, 659, 784, 988]
        : [294, 349, 440, 523, 587, 698];
    notes.forEach((f, i) => {
      this.tone(f, 0.22, 'sine', 0.08, i * 0.11);
    });
    // Meteor strike / shockwave boom at 1.05s
    this.tone(110, 0.35, 'triangle', 0.16, 1.05);
    this.tone(maxRarity >= 5 ? 880 : 660, 0.4, 'sine', 0.12, 1.08);
  }

  summonReveal(rarity) {
    if (rarity >= 6) {
      [523, 659, 784, 1046, 1318, 1568, 2093].forEach((f, i) => this.tone(f, 0.36, 'triangle', 0.13, i * 0.07));
    } else if (rarity >= 5) {
      [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.12, i * 0.08));
    } else if (rarity >= 4) {
      [440, 554, 659, 880].forEach((f, i) => this.tone(f, 0.2, 'triangle', 0.1, i * 0.07));
    } else {
      this.tone(523, 0.14, 'sine', 0.09);
    }
  }

  victory() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.12, i * 0.1));
  }

  defeat() {
    [330, 294, 261, 196].forEach((f, i) => this.tone(f, 0.22, 'sawtooth', 0.09, i * 0.12));
  }

  stopVoice() {
    if (this.voiceAudio) {
      this.voiceAudio.pause();
      this.voiceAudio.currentTime = 0;
      this.voiceAudio = null;
    }
    if (this.bgmGain && this.ctx && !this.muted) {
      this.bgmGain.gain.setTargetAtTime(0.22, this.ctx.currentTime, 0.12);
    }
  }

  playVoice(url, onEnd) {
    this.stopVoice();
    if (!url) return;
    const finalUrl = url.startsWith('blob:') ? url : `${url}${url.includes('?') ? '&' : '?'}v=33`;
    const audio = new Audio(finalUrl);
    audio.volume = 1.0;
    this.voiceAudio = audio;

    // Gently duck BGM while the character speaks
    if (this.bgmGain && this.ctx && !this.muted) {
      this.bgmGain.gain.setTargetAtTime(0.05, this.ctx.currentTime, 0.08);
    }

    const restore = () => {
      if (this.voiceAudio === audio) this.voiceAudio = null;
      if (this.bgmGain && this.ctx && !this.muted) {
        this.bgmGain.gain.setTargetAtTime(0.22, this.ctx.currentTime, 0.15);
      }
      if (onEnd) onEnd();
    };

    audio.addEventListener('ended', restore, { once: true });
    audio.addEventListener('error', restore, { once: true });
    audio.play().catch(restore);
  }
}

export const sfx = new SoundEngine();
