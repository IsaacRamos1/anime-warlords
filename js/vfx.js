// ==========================================
// ANIME WARLORDS — Lightweight Ambient Particle Engine (HoYo-grade Atmosphere)
// ==========================================

const THEMES = {
  fire:       { colors: ['#ff5e4d', '#fb923c', '#fde047'], dirY: -1, speed: 0.75, size: [1.6, 3.8], count: 28, shape: 'ember' },
  water:      { colors: ['#38bdf8', '#7dd3fc', '#e0f2fe'], dirY: -1, speed: 0.45, size: [2.0, 4.5], count: 24, shape: 'bubble' },
  nature:     { colors: ['#4ade80', '#86efac', '#fde047'], dirY:  1, speed: 0.40, size: [2.2, 4.8], count: 24, shape: 'petal' },
  light:      { colors: ['#fde047', '#fef08a', '#ffffff'], dirY: -1, speed: 0.35, size: [1.5, 3.6], count: 28, shape: 'star' },
  dark:       { colors: ['#c084fc', '#f472b6', '#818cf8'], dirY: -1, speed: 0.42, size: [1.8, 4.0], count: 26, shape: 'ember' },
  emerald:    { colors: ['#10b981', '#34d399', '#fde047', '#6ee7b7'], dirY: -1, speed: 0.50, size: [2.0, 4.6], count: 30, shape: 'petal' },
  celestial:  { colors: ['#ffffff', '#fef9c3', '#e9d5ff', '#c084fc', '#a855f7'], dirY: -1, speed: 0.44, size: [1.8, 4.2], count: 34, shape: 'star' },
  underworld: { colors: ['#22d3ee', '#38bdf8', '#818cf8', '#e0f2fe'], dirY: -1, speed: 0.85, size: [1.8, 4.2], count: 34, shape: 'star' },
};

let canvas = null;
let ctx = null;
let width = 0;
let height = 0;
let particles = [];
let currentTheme = 'light';
let rafId = null;

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function makeParticle(randomY = false) {
  const cfg = THEMES[currentTheme] || THEMES.light;
  const color = cfg.colors[Math.floor(Math.random() * cfg.colors.length)];
  return {
    x: rand(0, width || 430),
    y: randomY ? rand(0, height || 800) : (cfg.dirY < 0 ? (height || 800) + 12 : -12),
    r: rand(cfg.size[0], cfg.size[1]),
    vx: rand(-0.28, 0.28),
    vy: cfg.dirY * rand(cfg.speed * 0.45, cfg.speed * 1.25),
    alpha: rand(0.22, 0.78),
    phase: rand(0, Math.PI * 2),
    rot: rand(0, Math.PI * 2),
    vrot: rand(-0.025, 0.025),
    color,
    shape: cfg.shape,
  };
}

function resize() {
  if (!canvas) return;
  const parent = canvas.parentElement;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = parent ? parent.clientWidth : window.innerWidth;
  height = parent ? parent.clientHeight : window.innerHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawLoop() {
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    p.phase += 0.025;
    p.x += p.vx + Math.sin(p.phase) * 0.22;
    p.y += p.vy;
    p.rot += p.vrot;

    const fadeEdge = Math.min(1, p.y / 80, (height - p.y) / 80);
    const a = Math.max(0, p.alpha * fadeEdge);

    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);

    if (p.shape === 'bubble') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, 0, p.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = a * 0.45;
      ctx.beginPath();
      ctx.arc(-p.r * 0.3, -p.r * 0.3, p.r * 0.28, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.shape === 'petal') {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.r * 1.4, p.r * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.shape === 'star') {
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      const s = p.r * 1.3;
      ctx.moveTo(0, -s);
      ctx.quadraticCurveTo(0, 0, s, 0);
      ctx.quadraticCurveTo(0, 0, 0, s);
      ctx.quadraticCurveTo(0, 0, -s, 0);
      ctx.quadraticCurveTo(0, 0, 0, -s);
      ctx.fill();
    } else {
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(0, 0, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    if (p.y < -20 || p.y > height + 20 || p.x < -20 || p.x > width + 20) {
      particles[i] = makeParticle(false);
    }
  }

  rafId = requestAnimationFrame(drawLoop);
}

export function initAmbientVfx(canvasId = 'ambient-vfx') {
  canvas = document.getElementById(canvasId);
  if (!canvas) return;
  ctx = canvas.getContext('2d');
  resize();
  window.addEventListener('resize', resize);
  setVfxTheme(currentTheme);
  if (!rafId) rafId = requestAnimationFrame(drawLoop);
}

export function setVfxTheme(theme) {
  const next = THEMES[theme] ? theme : 'light';
  const changed = next !== currentTheme || particles.length === 0;
  currentTheme = next;
  if (!changed) return;
  const count = THEMES[next].count;
  particles = Array.from({ length: count }, () => makeParticle(true));
}
