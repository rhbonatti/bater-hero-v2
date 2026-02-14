/* Drum Hero - Web Audio + Beatmap timing
   Keys: A S K L -> lanes 0..3
*/

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const els = {
  audioFile: $("#audioFile"),

  btnAutoMap: $("#btnAutoMap"),
  btnYouTubeMap: $("#btnYouTubeMap"),
  diffSelect: $("#diffSelect"),
  diffButtons: $$("#diffSelect .btn"),
  btnStart: $("#btnStart"),
  btnPause: $("#btnPause"),
  btnRestart: $("#btnRestart"),
  ytUrl: $("#ytUrl"),




  status: $("#status"),
  songName: $("#songName"),

  score: $("#score"),
  combo: $("#combo"),
  mult: $("#mult"),
  acc: $("#acc"),

  jPerfect: $("#jPerfect"),
  jGood: $("#jGood"),
  jBad: $("#jBad"),
  jMiss: $("#jMiss"),
  lastJudge: $("#lastJudge"),

  game: $("#game"),
  hitLine: $("#hitLine"),
  countdown: $("#countdown"),

  timeFill: $("#timeFill"),
  timeText: $("#timeText"),
  comboPopup: $("#comboPopup"),
  maxCombo: $("#maxCombo"),

  btnRanking: $("#btnRanking"),
  rankingModal: $("#rankingModal"),
  btnCloseRanking: $("#btnCloseRanking"),
};

const lanesEls = $$(".lane");
const padsEls = $$(".pad");

const KEY_TO_LANE = { a: 0, s: 1, k: 2, l: 3 };
const LANE_CLASS = ["red", "yellow", "blue", "green"];
const API_BASE_URL = (window.localStorage.getItem("drumHeroApiBase") || "").trim();

let audioCtx = null;
let audioBuffer = null;
let audioNode = null;

let fullBeatmap = null; // Original beatmap with all notes
let beatmap = null; // { notes:[{t,lane}], offsetMs, ... }
let notes = []; // runtime notes (sorted)
let activeNotes = new Map(); // id -> runtime note
let nextSpawnIndex = 0;

let rafId = null;
let playing = false;
let paused = false;

let startAtCtxTime = 0;      // AudioContext time when audio starts (with preRoll)
let pausedAtMs = 0;          // game time in ms when paused
let lastFrameCtxTime = 0;

let stats = {
  score: 0,
  combo: 0,
  mult: 1,
  hits: 0,
  totalJudged: 0,
  perfect: 0,
  good: 0,
  bad: 0,
  miss: 0,
  maxCombo: 0,
};

let comboFxTier = 0;

const COMBO_FX_CLASSES = ["comboFx25", "comboFx50", "comboFx75", "comboFx100"];
const COMBO_BODY_CLASSES = ["comboTier1", "comboTier2", "comboTier3", "comboTier4"];
let overdriveLayer = null;

function ensureLaneLightningDecor() {
  for (const laneEl of lanesEls) {
    if (!laneEl || laneEl.querySelector(".laneLightning")) continue;
    const wrap = document.createElement("div");
    wrap.className = "laneLightning";
    for (let i = 0; i < 6; i++) {
      const bolt = document.createElement("div");
      bolt.className = "bolt";
      wrap.appendChild(bolt);
    }
    laneEl.appendChild(wrap);
  }
}

function ensureOverdriveLayer() {
  if (!els.game) return null;
  if (overdriveLayer && overdriveLayer.isConnected) return overdriveLayer;

  const layer = document.createElement("div");
  layer.className = "overdriveLayer";
  els.game.appendChild(layer);
  overdriveLayer = layer;
  return overdriveLayer;
}

function clearOverdriveLayer() {
  if (!overdriveLayer) return;
  overdriveLayer.replaceChildren();
}

function getLaneCenterX(lane) {
  const laneEl = lanesEls[lane];
  if (!laneEl || !els.game) return null;
  const laneRect = laneEl.getBoundingClientRect();
  const gameRect = els.game.getBoundingClientRect();
  return (laneRect.left - gameRect.left) + (laneRect.width * 0.5);
}

function triggerComboTierEntryFx(tier) {
  if (tier < 1) return;
  const layer = ensureOverdriveLayer();
  if (!layer || !els.game) return;

  const gameW = els.game.clientWidth;
  const hitY = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hitY")) || 520;
  const ringCount = tier === 1 ? 1 : tier === 2 ? 2 : tier === 3 ? 3 : 4;
  const particleCount = tier === 1 ? 12 : tier === 2 ? 18 : tier === 3 ? 26 : 34;
  const spread = tier === 1 ? 0.24 : tier === 2 ? 0.34 : tier === 3 ? 0.44 : 0.56;

  for (let i = 0; i < ringCount; i++) {
    const ring = document.createElement("div");
    ring.className = `odRing odRing--entry t${tier}`;
    ring.style.left = `${(gameW * 0.5) + (i - Math.floor(ringCount / 2)) * 34}px`;
    ring.style.top = `${hitY}px`;
    ring.style.setProperty("--odScale", `${0.95 + i * 0.24 + tier * 0.07}`);
    ring.style.setProperty("--odDur", `${520 + i * 90 + tier * 65}ms`);
    layer.appendChild(ring);
    setTimeout(() => ring.remove(), 900 + i * 120);
  }

  for (let i = 0; i < particleCount; i++) {
    const p = document.createElement("div");
    p.className = `odParticle odParticle--entry t${tier}`;
    p.style.left = `${gameW * 0.5}px`;
    p.style.top = `${Math.max(80, hitY - 120)}px`;
    p.style.setProperty("--dx", `${(Math.random() * gameW * spread) - (gameW * spread * 0.5)}px`);
    p.style.setProperty("--dy", `${(-120 - Math.random() * (140 + tier * 50))}px`);
    p.style.setProperty("--odDur", `${420 + Math.round(Math.random() * (300 + tier * 80))}ms`);
    p.style.setProperty("--rot", `${Math.round(Math.random() * 360)}deg`);
    layer.appendChild(p);
    setTimeout(() => p.remove(), 1250);
  }
}

function triggerComboTierHitFx(lane, judge) {
  if (comboFxTier < 1) return;
  const layer = ensureOverdriveLayer();
  if (!layer || !els.game) return;

  const tier = comboFxTier;
  const cx = getLaneCenterX(lane);
  if (!Number.isFinite(cx)) return;
  const hitY = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hitY")) || 520;
  const baseCount = tier === 1 ? 3 : tier === 2 ? 6 : tier === 3 ? 10 : 14;
  const particleCount = baseCount + (judge === "perfect" ? 4 : judge === "good" ? 2 : 0);

  const ring = document.createElement("div");
  ring.className = `odRing t${tier}`;
  ring.style.left = `${cx}px`;
  ring.style.top = `${hitY}px`;
  ring.style.setProperty("--odScale", judge === "perfect" ? `${1 + tier * 0.16}` : judge === "good" ? `${0.94 + tier * 0.12}` : `${0.88 + tier * 0.08}`);
  ring.style.setProperty("--odDur", `${Math.max(240, 440 - tier * 40)}ms`);
  layer.appendChild(ring);
  setTimeout(() => ring.remove(), 760);

  if (tier >= 2) {
    const beam = document.createElement("div");
    beam.className = `odBeam t${tier}`;
    beam.style.left = `${cx}px`;
    beam.style.top = `${Math.max(12, hitY - (220 + tier * 20))}px`;
    beam.style.height = `${Math.min(500, hitY - 24)}px`;
    beam.style.setProperty("--odDur", `${220 + tier * 40}ms`);
    layer.appendChild(beam);
    setTimeout(() => beam.remove(), 620);
  }

  for (let i = 0; i < particleCount; i++) {
    const p = document.createElement("div");
    p.className = `odParticle t${tier}`;
    p.style.left = `${cx}px`;
    p.style.top = `${hitY - 2}px`;
    p.style.setProperty("--dx", `${(Math.random() * (100 + tier * 26)) - ((100 + tier * 26) / 2)}px`);
    p.style.setProperty("--dy", `${(-32 - Math.random() * (110 + tier * 28))}px`);
    p.style.setProperty("--odDur", `${220 + Math.round(Math.random() * (250 + tier * 80))}ms`);
    p.style.setProperty("--rot", `${Math.round(Math.random() * 360)}deg`);
    layer.appendChild(p);
    setTimeout(() => p.remove(), 820);
  }
}

function getComboFxTier(combo) {
  if (combo >= 100) return 4;
  if (combo >= 75) return 3;
  if (combo >= 50) return 2;
  if (combo >= 25) return 1;
  return 0;
}

function syncComboFxByCombo(combo) {
  const nextTier = getComboFxTier(combo);
  const prevTier = comboFxTier;
  document.body.classList.remove(...COMBO_BODY_CLASSES);
  if (nextTier > 0) {
    document.body.classList.add(COMBO_BODY_CLASSES[nextTier - 1]);
  }
  document.body.classList.toggle("overdrive100", nextTier === 4);

  if (!els.game) {
    comboFxTier = nextTier;
    return;
  }
  if (nextTier === comboFxTier) return;
  els.game.classList.remove(...COMBO_FX_CLASSES);
  if (nextTier > 0) {
    els.game.classList.add(COMBO_FX_CLASSES[nextTier - 1]);
  }
  clearOverdriveLayer();
  if (nextTier > prevTier && nextTier > 0) {
    triggerComboTierEntryFx(nextTier);
  }
  comboFxTier = nextTier;
}

function ensureYoutubeControls() {
  if (els.ytUrl && els.btnYouTubeMap) return;

  const statusEl = $("#status");
  if (!statusEl) return;

  const statusRow = statusEl.closest(".row");
  if (!statusRow || !statusRow.parentElement) return;

  const row = document.createElement("div");
  row.className = "row";
  row.innerHTML = `
    <div class="label">YouTube URL</div>
    <div class="inlineInput">
      <input id="ytUrl" type="text" placeholder="https://www.youtube.com/watch?v=..." />
      <button id="btnYouTubeMap" class="btn secondary">Gerar Beatmap YouTube</button>
    </div>

  `;

  statusRow.parentElement.insertBefore(row, statusRow);
  els.ytUrl = $("#ytUrl");
  els.btnYouTubeMap = $("#btnYouTubeMap");
}

function setStatus(text) {
  els.status.textContent = text;
}

function buildApiUrl(pathname) {
  if (API_BASE_URL) {
    return `${API_BASE_URL.replace(/\/+$/, "")}${pathname}`;
  }
  if (window.location.protocol === "file:") {
    return `http://127.0.0.1:3000${pathname}`;
  }
  return pathname;
}

async function refreshYoutubeDepsStatus() {
  if (!els.btnYouTubeMap) return;
  try {
    const res = await fetch(buildApiUrl("/api/youtube/deps"));
    if (!res.ok) return;
    const data = await res.json();
    const missing = Array.isArray(data?.missing) ? data.missing : [];
    if (missing.length > 0) {
      els.btnYouTubeMap.disabled = true;
      els.btnYouTubeMap.title = `Instale: ${missing.join(", ")}`;
      setStatus(`YouTube indisponível: instale ${missing.join(" e ")} no PATH (ou via Python: pip install yt-dlp imageio-ffmpeg) e reinicie o servidor.`);
    } else {
      els.btnYouTubeMap.disabled = false;
      els.btnYouTubeMap.title = "Gera beatmap a partir de URL do YouTube";
    }
  } catch {
    // backend pode estar indisponivel; nao interrompe o restante do jogo
  }
}

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function ensureAudioCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  return audioCtx;
}

async function decodeAudioFile(file) {
  const ctx = ensureAudioCtx();
  const arr = await file.arrayBuffer();
  return await ctx.decodeAudioData(arr);
}

async function decodeAudioFromUrl(url) {
  const ctx = ensureAudioCtx();
  const resolvedUrl = /^https?:\/\//i.test(url) ? url : buildApiUrl(url);
  const res = await fetch(resolvedUrl);
  if (!res.ok) throw new Error("Falha ao baixar áudio do backend.");
  const arr = await res.arrayBuffer();
  return await ctx.decodeAudioData(arr);
}

function stopAudioNode() {
  if (audioNode) {
    try { audioNode.stop(); } catch {}
    try { audioNode.disconnect(); } catch {}
  }
  audioNode = null;
}

function resetRunState() {
  // clear notes DOM
  for (const n of activeNotes.values()) {
    if (n.el) n.el.remove();
  }
  activeNotes.clear();
  nextSpawnIndex = 0;

  stats = {
    score: 0,
    combo: 0,
    mult: 1,
    hits: 0,
    totalJudged: 0,
    perfect: 0,
    good: 0,
    bad: 0,
    miss: 0,
    maxCombo: 0,
  };
  updateHUD();

  paused = false;
  playing = false;
  pausedAtMs = 0;
  startAtCtxTime = 0;
  lastFrameCtxTime = 0;

  stopAudioNode();
  cancelAnimationFrame(rafId);
  rafId = null;
  comboFxTier = -1;
  syncComboFxByCombo(0);
  clearOverdriveLayer();

  els.timeFill.style.width = "0%";
  els.timeText.textContent = `0:00 / ${audioBuffer ? fmtTime(audioBuffer.duration) : "0:00"}`;
}

function updateHUD() {
  els.score.textContent = stats.score.toString();
  els.combo.textContent = stats.combo.toString();
  els.maxCombo.textContent = stats.maxCombo.toString();
  els.mult.textContent = `x${stats.mult}`;
  els.jPerfect.textContent = stats.perfect.toString();
  els.jGood.textContent = stats.good.toString();
  els.jBad.textContent = stats.bad.toString();
  els.jMiss.textContent = stats.miss.toString();

  const judged = stats.totalJudged;
  const acc = judged ? Math.round((stats.hits / judged) * 100) : 0;
  els.acc.textContent = `${acc}%`;
}

function setJudgeText(label, cls) {
  els.lastJudge.className = "lastJudge";
  if (cls) els.lastJudge.classList.add(cls);
  els.lastJudge.textContent = label;
}

function canStart() {
  return !!audioBuffer && !!beatmap && Array.isArray(beatmap.notes) && beatmap.notes.length > 0;
}

function updateDifficulty() {
  if (!fullBeatmap) return;
  
  const activeBtn = els.diffButtons.find(b => b.classList.contains("active"));
  const diff = activeBtn ? activeBtn.dataset.diff : "hard";
  
  let keepRatio = 1.0;
  if (diff === "easy") keepRatio = 0.35;
  else if (diff === "medium") keepRatio = 0.70;
  
  // Clone notes and filter randomly but consistently
  // Create a simple seeded random or just use Math.random per note if we rebuild every time? 
  // Better: filter based on index or hash to be stable if we re-click.
  // Actually, random is fine if we do it once per selection.
  
  const filteredNotes = fullBeatmap.notes.filter((n, idx) => {
    // We want to keep notes distributed.
    // Simple approach: pseudo-random hash of index
    // Or just Math.random() < keepRatio. 
    // Since we resetRunState whenever beatmap changes, regenerating is fine.
    
    // To ensure "easy" is a subset of "medium", which is a subset of "hard":
    // Assign a random "roll" to each note when loading fullBeatmap?
    // Let's do that in load/generation time.
    if (typeof n._roll === "undefined") n._roll = Math.random();
    return n._roll < keepRatio;
  });
  
  beatmap = {
    ...fullBeatmap,
    notes: filteredNotes
  };
  
  els.diffSelect.classList.remove("hidden");
  setStatus(`Dificuldade: ${activeBtn.textContent} • Notas: ${beatmap.notes.length} / ${fullBeatmap.notes.length}`);
}

function enableButtons() {
  els.btnStart.disabled = !canStart();
  els.btnPause.disabled = !playing;
  els.btnRestart.disabled = !audioBuffer && !beatmap ? true : false;
}

function cloneBeatmapToRuntime() {
  // notes sorted by time
  notes = beatmap.notes
    .map((n, idx) => ({
      id: idx + 1,
      t: Number(n.t),     // ms
      lane: Number(n.lane),
      judged: false,
      hit: false,
      el: null,
      y: -9999
    }))
    .filter(n => Number.isFinite(n.t) && n.t >= 0 && [0,1,2,3].includes(n.lane))
    .sort((a,b) => a.t - b.t);
}

function getSettings() {
  return {
    offsetMs: 0,
    speed: 550,
    winPerfect: 50,
    winGood: 100,
    winBad: 160,
    preRoll: 1500,
  };
}

// Convert time(ms) to y position (px) based on travel time
function computeNoteY(currentGameMs, noteTimeMs, speedPxPerSec) {
  // Note reaches hit line exactly at noteTimeMs (adjusted)
  const hitY = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hitY")) || 520;
  const dtMs = noteTimeMs - currentGameMs; // positive if note is in future
  const dtSec = dtMs / 1000;
  // If dt is positive, note is above hit line. If negative, below.
  const y = hitY - (dtSec * speedPxPerSec);
  return y;
}

function spawnNote(runtimeNote) {
  const laneEl = lanesEls[runtimeNote.lane];
  const noteEl = document.createElement("div");
  noteEl.className = `note ${LANE_CLASS[runtimeNote.lane]}`;
  const cap = document.createElement("div");
  cap.className = "cap";
  noteEl.appendChild(cap);

  laneEl.appendChild(noteEl);
  runtimeNote.el = noteEl;
  activeNotes.set(runtimeNote.id, runtimeNote);
}

function flashPad(lane) {
  const pad = padsEls[lane];
  pad.classList.add("flash");
  setTimeout(() => pad.classList.remove("flash"), 80);
}

function triggerHitVisual(lane, judge) {
  const laneEl = lanesEls[lane];
  if (!laneEl) return;

  laneEl.classList.remove("hit", "impact-perfect", "impact-good", "impact-bad");
  // Force reflow so repeated hits retrigger animation.
  void laneEl.offsetWidth;
  laneEl.classList.add("hit");
  if (judge === "perfect") laneEl.classList.add("impact-perfect");
  else if (judge === "good") laneEl.classList.add("impact-good");
  else laneEl.classList.add("impact-bad");
  setTimeout(() => laneEl.classList.remove("hit"), 160);
  setTimeout(() => laneEl.classList.remove("impact-perfect", "impact-good", "impact-bad"), 220);

  const hitY = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hitY")) || 520;
  const burst = document.createElement("div");
  burst.className = `hitEffect ${LANE_CLASS[lane]} ${judge}`;
  burst.style.top = `${hitY - 18}px`;
  laneEl.appendChild(burst);

  const ring = document.createElement("div");
  ring.className = `hitRing ${LANE_CLASS[lane]} ${judge}`;
  ring.style.top = `${hitY - 15}px`;
  laneEl.appendChild(ring);

  const sparkCount = judge === "perfect" ? 8 : judge === "good" ? 5 : 3;
  for (let i = 0; i < sparkCount; i++) {
    const spark = document.createElement("div");
    spark.className = `hitSpark ${LANE_CLASS[lane]} ${judge}`;
    spark.style.top = `${hitY - 6}px`;
    spark.style.setProperty("--dx", `${(Math.random() * 60 - 30).toFixed(1)}px`);
    spark.style.setProperty("--dy", `${(-28 - Math.random() * 55).toFixed(1)}px`);
    spark.style.setProperty("--rot", `${(Math.random() * 110 - 55).toFixed(1)}deg`);
    spark.style.setProperty("--dur", `${Math.round(230 + Math.random() * 160)}ms`);
    laneEl.appendChild(spark);
    setTimeout(() => spark.remove(), 420);
  }

  setTimeout(() => burst.remove(), 260);
  setTimeout(() => ring.remove(), 320);
  triggerComboTierHitFx(lane, judge);
}

function animateHitNote(note, judge) {
  if (!note || !note.el) return;
  const el = note.el;
  el.classList.add("hitNote", `hit-${judge}`);
  setTimeout(() => {
    if (el.isConnected) el.remove();
  }, 190);
}

function addScore(judge) {
  // Guitar Hero-ish: base + combo/mult
  const base = judge === "perfect" ? 100 : judge === "good" ? 70 : judge === "bad" ? 30 : 0;

  if (judge === "miss" || judge === "ghost") {
    stats.combo = 0;
    stats.mult = 1;
    syncComboFxByCombo(stats.combo);
    return;
  }

  stats.combo += 1;
  if (stats.combo > stats.maxCombo) {
    stats.maxCombo = stats.combo;
  }
  // multiplicador por combo
  if (stats.combo >= 40) stats.mult = 4;
  else if (stats.combo >= 20) stats.mult = 3;
  else if (stats.combo >= 10) stats.mult = 2;
  else stats.mult = 1;

  stats.score += base * stats.mult;
  
  // Show combo milestones
  if (stats.combo === 25) showComboPopup(25);
  else if (stats.combo === 50) showComboPopup(50);
  else if (stats.combo === 75) showComboPopup(75);
  else if (stats.combo === 100) showComboPopup(100);
  syncComboFxByCombo(stats.combo);
}

function showComboPopup(num) {
  const el = els.comboPopup;
  el.textContent = num >= 100 ? `OVERDRIVE ${num}x!` : `Combo ${num}x!`;
  el.className = `comboPopup show c${num}`;
  
  // Reflow to restart animation if needed, though usually milestones are spaced out
  void el.offsetWidth;
  el.classList.add("show");
  
  // Hide after animation (1.2s), but CSS handles opacity 0 properly at end
  // We can just leave it or remove class after timeout if we want to be clean
  setTimeout(() => {
    // Only remove if it hasn't been replaced by a newer combo
    if (el.textContent.includes(String(num))) {
       el.classList.remove("show");
    }
  }, 1200);
}

function judgeHit(note, deltaMs, wins) {
  // deltaMs = current - noteTime ; abs smaller is better
  const ad = Math.abs(deltaMs);

  stats.totalJudged += 1;

  if (ad <= wins.winPerfect) {
    stats.perfect += 1;
    stats.hits += 1;
    addScore("perfect");
    setJudgeText("PERFEITO ✔️", "perfect");
    return "perfect";
  }
  if (ad <= wins.winGood) {
    stats.good += 1;
    stats.hits += 1;
    addScore("good");
    setJudgeText("BOM", "good");
    return "good";
  }
  if (ad <= wins.winBad) {
    stats.bad += 1;
    stats.hits += 1;
    addScore("bad");
    setJudgeText("RUIM", "bad");
    return "bad";
  }

  // too far
  return null;
}

function markMiss(note) {
  if (note.judged) return;
  note.judged = true;
  note.hit = false;

  stats.totalJudged += 1;
  stats.miss += 1;
  addScore("miss");
  setJudgeText("ERROU ❗", "miss");

  // remove
  if (note.el) note.el.remove();
  activeNotes.delete(note.id);
}

function getGameTimeMs(ctxTimeNow) {
  // game time is aligned to audio start (preRoll included)
  // when paused, we keep pausedAtMs
  if (!playing) return 0;
  if (paused) return pausedAtMs;

  const elapsedSec = ctxTimeNow - startAtCtxTime; // since audio started (preRoll done)
  // before startAtCtxTime, elapsed is negative (during countdown/preRoll), but we clamp:
  return Math.max(0, elapsedSec * 1000);
}

function updateProgress(gameMs) {
  if (!audioBuffer) return;
  const totalMs = audioBuffer.duration * 1000;
  const pct = Math.min(1, Math.max(0, gameMs / totalMs));
  els.timeFill.style.width = `${pct * 100}%`;
  els.timeText.textContent = `${fmtTime(gameMs / 1000)} / ${fmtTime(audioBuffer.duration)}`;
}

function renderLoop() {
  if (!audioCtx) return;

  const ctxNow = audioCtx.currentTime;
  const settings = getSettings();

  const bmOffset = Number(beatmap?.offsetMs || 0);
  const userOffset = settings.offsetMs;

  const gameMs = getGameTimeMs(ctxNow);
  updateProgress(gameMs);

  // spawn window: we spawn notes when they are within "spawnAheadMs"
  // spawnAhead = time it takes to travel from top to hit line + some buffer.
  const hitY = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hitY")) || 520;
  const spawnFromY = -40; // start off screen
  const travelPx = hitY - spawnFromY;
  const travelSec = travelPx / settings.speed;
  const spawnAheadMs = travelSec * 1000 + 200;

  // spawn notes that are coming soon
  while (nextSpawnIndex < notes.length) {
    const n = notes[nextSpawnIndex];
    const adjustedNoteTime = n.t + bmOffset + userOffset;
    if (adjustedNoteTime <= gameMs + spawnAheadMs) {
      spawnNote(n);
      nextSpawnIndex++;
    } else {
      break;
    }
  }

  // update positions + miss
  for (const n of activeNotes.values()) {
    const adjustedNoteTime = n.t + bmOffset + userOffset;
    const y = computeNoteY(gameMs, adjustedNoteTime, settings.speed);
    n.y = y;
    if (n.el) n.el.style.top = `${y}px`;

    // If note passed beyond miss threshold (below hit line + bad window)
    const missAfterY = hitY + (settings.speed * (settings.winBad / 1000)) + 40;
    if (!n.judged && y > missAfterY) {
      markMiss(n);
    }
  }

  // end condition
  if (audioBuffer && !paused && playing) {
    const totalMs = audioBuffer.duration * 1000;
    if (gameMs >= totalMs + 50) {
      finishSong();
      return;
    }
  }

  lastFrameCtxTime = ctxNow;
  rafId = requestAnimationFrame(renderLoop);
}

function finishSong() {
  playing = false;
  paused = false;
  stopAudioNode();
  cancelAnimationFrame(rafId);
  rafId = null;
  comboFxTier = -1;
  syncComboFxByCombo(0);
  clearOverdriveLayer();

  // any remaining active notes count as miss
  for (const n of activeNotes.values()) {
    if (!n.judged) markMiss(n);
  }

  setStatus("Fim da música. Você pode Restart ou trocar música/beatmap.");
  enableButtons();
}

function startCountdown(ms) {
  return new Promise((resolve) => {
    const total = Math.max(0, ms);
    if (total === 0) {
      els.countdown.classList.add("hidden");
      resolve();
      return;
    }
    els.countdown.classList.remove("hidden");

    const steps = Math.ceil(total / 1000);
    let remaining = steps;

    const tick = () => {
      if (remaining <= 0) {
        els.countdown.textContent = "GO!";
        setTimeout(() => {
          els.countdown.classList.add("hidden");
          resolve();
        }, 250);
        return;
      }
      els.countdown.textContent = String(remaining);
      remaining--;
      setTimeout(tick, 1000);
    };
    tick();
  });
}

async function startGame() {
  if (!canStart()) return;

  const ctx = ensureAudioCtx();
  await ctx.resume();

  resetRunState();
  cloneBeatmapToRuntime();

  const settings = getSettings();
  setStatus("Preparando...");

  // pre-roll: countdown + schedule audio start after preRoll
  await startCountdown(Math.min(3000, settings.preRoll)); // show up to 3s countdown (visual)
  const preRoll = settings.preRoll;

  // Create node and schedule
  stopAudioNode();
  audioNode = ctx.createBufferSource();
  audioNode.buffer = audioBuffer;

  // volume (simple)
  const gain = ctx.createGain();
  gain.gain.value = 1.0;
  audioNode.connect(gain).connect(ctx.destination);

  // We start now + small lead to ensure scheduling
  const scheduleLead = 0.06; // seconds
  startAtCtxTime = ctx.currentTime + scheduleLead; // moment audio begins
  const startDelay = scheduleLead + preRoll / 1000;

  // Start playback after preRoll
  audioNode.start(startAtCtxTime + preRoll / 1000);

  // BUT our game time should consider that notes should align when audio is playing:
  // We'll define "audio start moment" as startAtCtxTime + preRollSec.
  // We'll store startAtCtxTime as that moment (when audio actually begins),
  // so getGameTimeMs matches audio playback time.
  startAtCtxTime = startAtCtxTime + preRoll / 1000;

  playing = true;
  paused = false;

  setStatus("Jogando! (A S K L) • Pause com botão.");
  enableButtons();

  lastFrameCtxTime = ctx.currentTime;
  rafId = requestAnimationFrame(renderLoop);

  audioNode.onended = () => {
    // Some browsers call onended slightly after our finish check
    if (playing) finishSong();
  };
}

function pauseGame() {
  if (!playing || paused) return;
  if (!audioCtx) return;

  const ctxNow = audioCtx.currentTime;
  pausedAtMs = getGameTimeMs(ctxNow);
  paused = true;

  // stop audio and remember position
  stopAudioNode();

  setStatus("Pausado. Clique Pause novamente para retomar.");
  els.btnPause.textContent = "▶️ Resume";
  enableButtons();
}

function resumeGame() {
  if (!playing || !paused) return;
  if (!audioCtx || !audioBuffer) return;

  const ctx = audioCtx;

  stopAudioNode();
  audioNode = ctx.createBufferSource();
  audioNode.buffer = audioBuffer;

  const gain = ctx.createGain();
  gain.gain.value = 1.0;
  audioNode.connect(gain).connect(ctx.destination);

  const scheduleLead = 0.06;
  const now = ctx.currentTime;

  // We want audio playback to resume at pausedAtMs
  const offsetSec = pausedAtMs / 1000;
  startAtCtxTime = now + scheduleLead - offsetSec;

  audioNode.start(now + scheduleLead, offsetSec);

  paused = false;
  setStatus("Jogando!");
  els.btnPause.textContent = "⏸️ Pause";
  enableButtons();

  audioNode.onended = () => {
    if (playing) finishSong();
  };
}

function restartGame() {
  if (!audioBuffer || !beatmap) {
    resetRunState();
    setStatus("Carregue música + beatmap.");
    enableButtons();
    return;
  }
  startGame();
}

function handleKeyDown(e) {
  const key = e.key.toLowerCase();
  if (!(key in KEY_TO_LANE)) return;

  const lane = KEY_TO_LANE[key];
  flashPad(lane);

  if (!playing || paused) return;

  // find closest unjudged note in this lane within bad window
  const ctxNow = audioCtx.currentTime;
  const gameMs = getGameTimeMs(ctxNow);

  const settings = getSettings();
  const wins = {
    winPerfect: settings.winPerfect,
    winGood: settings.winGood,
    winBad: settings.winBad,
  };
  const bmOffset = Number(beatmap?.offsetMs || 0);
  const userOffset = settings.offsetMs;

  let best = null;
  let bestAbs = Infinity;

  for (const n of activeNotes.values()) {
    if (n.judged) continue;
    if (n.lane !== lane) continue;

    const tAdj = n.t + bmOffset + userOffset;
    const delta = gameMs - tAdj;
    const ad = Math.abs(delta);

    if (ad <= wins.winBad && ad < bestAbs) {
      best = { n, delta, ad };
      bestAbs = ad;
    }
  }

  if (best) {
    const judge = judgeHit(best.n, best.delta, wins);
    if (!judge) return;

    triggerHitVisual(lane, judge);

    best.n.judged = true;
    best.n.hit = true;

    animateHitNote(best.n, judge);
    activeNotes.delete(best.n.id);
  } else {
    // "ghost tap" or "bad hit" - break combo
    // We only break combo if playing and not paused (already checked above)
    // Optional: trigger a "miss" visual or sound?
    // For now just break combo.
    addScore("ghost");
    // Maybe show "Miss" text briefly?
    setJudgeText("MISS (Ghost)", "miss"); 
  }

  updateHUD();
}

async function loadBeatmapFromFile(file) {
  const text = await file.text();
  const obj = JSON.parse(text);
  validateBeatmap(obj);
  fullBeatmap = obj;
  // assign rolls
  fullBeatmap.notes.forEach(n => n._roll = Math.random());
  
  updateDifficulty();
  resetRunState();
  enableButtons();
}

function validateBeatmap(obj) {
  if (!obj || typeof obj !== "object") throw new Error("Beatmap inválido.");
  if (!Array.isArray(obj.notes)) throw new Error("Beatmap precisa ter 'notes' (array).");
  for (const n of obj.notes) {
    if (typeof n.t !== "number" || typeof n.lane !== "number") {
      throw new Error("Cada nota precisa ter {t:number, lane:number}.");
    }
  }
}

async function loadSampleBeatmap() {
  // fetch local sample
  const res = await fetch("./beatmaps/sample-beatmap.json");
  if (!res.ok) throw new Error("Não consegui carregar o sample-beatmap.json");
  const obj = await res.json();
  validateBeatmap(obj);
  fullBeatmap = obj;
  fullBeatmap.notes.forEach(n => n._roll = Math.random());
  updateDifficulty();
  resetRunState();
  enableButtons();
}

function movingAverage(values, radius) {
  if (!values.length) return [];
  const out = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let count = 0;
    const from = Math.max(0, i - radius);
    const to = Math.min(values.length - 1, i + radius);
    for (let j = from; j <= to; j++) {
      sum += values[j];
      count++;
    }
    out[i] = count ? (sum / count) : 0;
  }
  return out;
}

function percentile(values, q) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = Math.max(0, Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1))));
  return sorted[pos];
}

function normalize(values) {
  let maxV = 0;
  for (const v of values) {
    if (v > maxV) maxV = v;
  }
  if (!maxV) return values.map(() => 0);
  return values.map((v) => v / maxV);
}

function positiveFlux(values) {
  const out = new Array(values.length).fill(0);
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    out[i] = d > 0 ? d : 0;
  }
  return out;
}

function detectPercussiveNotes(samples, sampleRate) {
  const frameSize = Math.max(256, Math.floor(sampleRate * 0.02));
  const hop = Math.max(128, Math.floor(sampleRate * 0.01));
  const energy = [];
  const transient = [];
  const lowBand = [];

  const dt = 1 / sampleRate;
  const lowCutHz = 180;
  const rc = 1 / (2 * Math.PI * lowCutHz);
  const lowAlpha = dt / (rc + dt);

  let low = 0;
  let prev = 0;

  for (let i = 0; i + frameSize < samples.length; i += hop) {
    let sumE = 0;
    let sumT = 0;
    let sumL = 0;

    for (let j = 0; j < frameSize; j++) {
      const x = samples[i + j];
      const d = x - prev;
      prev = x;

      low += lowAlpha * (x - low);
      const high = x - low;

      sumE += x * x;
      sumT += (d * d) + (high * high * 0.5);
      sumL += low * low;
    }

    energy.push(sumE / frameSize);
    transient.push(sumT / frameSize);
    lowBand.push(sumL / frameSize);
  }

  const nEnergy = normalize(energy);
  const nTransient = normalize(transient);
  const nLowBand = normalize(lowBand);

  const fEnergy = positiveFlux(nEnergy);
  const fTransient = positiveFlux(nTransient);
  const fLowBand = positiveFlux(nLowBand);

  const novelty = new Array(fEnergy.length);
  for (let i = 0; i < novelty.length; i++) {
    novelty[i] = (fTransient[i] * 0.55) + (fEnergy[i] * 0.25) + (fLowBand[i] * 0.35);
  }

  const localAvg = movingAverage(novelty, 6);
  const globalFloor = percentile(novelty, 0.65);
  const minGapFrames = Math.max(6, Math.round((0.07 * sampleRate) / hop));

  const candidates = [];
  let lastPeak = -1_000_000;
  let lowToggle = 0;
  let highToggle = 0;

  for (let i = 1; i < novelty.length - 1; i++) {
    const score = novelty[i];
    const dynThreshold = Math.max(globalFloor * 0.72, localAvg[i] * 1.35);
    const isPeak = score > dynThreshold && score > novelty[i - 1] && score >= novelty[i + 1];
    if (!isPeak) continue;
    if ((i - lastPeak) < minGapFrames) continue;

    const tMs = Math.round(((i * hop) / sampleRate) * 1000);
    if (tMs < 600) continue;

    const lowImpact = fLowBand[i] * 1.2;
    const highImpact = fTransient[i] + (fEnergy[i] * 0.45);

    let lane;
    if (lowImpact >= highImpact) {
      lane = lowToggle % 2 === 0 ? 0 : 1;
      lowToggle++;
    } else {
      lane = highToggle % 2 === 0 ? 2 : 3;
      highToggle++;
    }

    candidates.push({ t: tMs, lane, strength: score });
    lastPeak = i;
  }

  const durationSec = samples.length / sampleRate;
  const maxNotes = Math.max(160, Math.floor(durationSec * 4.5));
  let selected = candidates;
  if (candidates.length > maxNotes) {
    selected = [...candidates]
      .sort((a, b) => b.strength - a.strength)
      .slice(0, maxNotes)
      .sort((a, b) => a.t - b.t);
  }

  return selected.map((n) => ({ t: n.t, lane: n.lane }));
}

// --- Auto Map (percussion-aware onset detector) ---
async function autoMapFromAudio() {
  if (!audioBuffer) {
    setStatus("Carregue uma música antes de usar Auto Map.");
    return;
  }

  setStatus("Auto Map: analisando áudio...");

  // Use mono mix
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  const mix = new Float32Array(ch0.length);
  for (let i = 0; i < mix.length; i++) {
    mix[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
  }
  const notesOut = detectPercussiveNotes(mix, audioBuffer.sampleRate);

  beatmap = {
    version: 1,
    title: "Auto Map",
    artist: "Generated",
    bpm: 0,
    offsetMs: 0,
    notes: notesOut
  };
  
  fullBeatmap = beatmap;
  fullBeatmap.notes.forEach(n => n._roll = Math.random());
  
  updateDifficulty();
  enableButtons();
}

async function generateBeatmapFromYoutube() {
  await refreshYoutubeDepsStatus();
  if (els.btnYouTubeMap?.disabled) {
    setStatus("YouTube indisponível: instale as dependências e reinicie o servidor.");
    return;
  }

  const ytUrl = (els.ytUrl?.value || "").trim();
  if (!ytUrl) {
    setStatus("Cole um link do YouTube para gerar beatmap.");
    return;
  }

  try {
    if (els.btnYouTubeMap) els.btnYouTubeMap.disabled = true;
    setStatus("YouTube: baixando áudio e gerando beatmap...");

    const res = await fetch(buildApiUrl("/api/youtube/beatmap"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: ytUrl })
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const msg = res.status === 404
        ? "Endpoint /api/youtube/beatmap não encontrado. Rode `npm start` no projeto ou configure localStorage.drumHeroApiBase."
        : (data?.error || "Falha ao gerar beatmap do YouTube.");
      throw new Error(msg);
    }

    validateBeatmap(data.beatmap);
    fullBeatmap = data.beatmap;
    fullBeatmap.notes.forEach(n => n._roll = Math.random());
    
    audioBuffer = await decodeAudioFromUrl(data.audioUrl);
    els.songName.textContent = data.title || "YouTube";

    updateDifficulty();
    resetRunState();
    enableButtons();
  } catch (err) {
    console.error(err);
    if (err.message && err.message.includes("Sign in to confirm")) {
      setStatus("YouTube bloqueou o servidor. Configure YOUTUBE_COOKIES no Render em Environment Variables.");
      alert("YouTube bloqueou o servidor (anti-bot).\n\nSolução:\n1. Baixe a extensão 'Get cookies.txt LOCALLY'.\n2. Exporte cookies do YouTube.\n3. Cole o conteúdo na variável de ambiente YOUTUBE_COOKIES no Render.");
    } else {
      setStatus(`YouTube falhou: ${err.message || "erro desconhecido"}`);
    }
  } finally {
    if (els.btnYouTubeMap) els.btnYouTubeMap.disabled = false;
  }
}


function showRanking() {
  const modal = els.rankingModal;
  if (!modal) return;
  
  const body = modal.querySelector(".modal-body");
  
  // Mock data (simulando carregamento)
  const rankingData = [
    { name: "DrumMaster", score: 15450, acc: "98%" },
    { name: "RhythmKing", score: 12800, acc: "95%" },
    { name: "BeatKeeper", score: 10200, acc: "92%" },
    { name: "Novice", score: 5300, acc: "85%" },
    { name: "Newbie", score: 2100, acc: "70%" },
  ];

  let html = `
    <table style="width:100%; text-align:left; border-collapse: collapse; color: var(--text);">
      <thead style="color: var(--muted); font-size: 13px;">
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.1);">
          <th style="padding: 8px;">#</th>
          <th style="padding: 8px;">Nome</th>
          <th style="padding: 8px;">Pontos</th>
          <th style="padding: 8px;">Precisão</th>
        </tr>
      </thead>
      <tbody style="font-size: 14px;">
  `;
  
  rankingData.forEach((r, i) => {
    html += `
      <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
        <td style="padding: 8px; color: var(--muted);">${i+1}</td>
        <td style="padding: 8px; font-weight: bold;">${r.name}</td>
        <td style="padding: 8px;">${r.score.toLocaleString()}</td>
        <td style="padding: 8px;">${r.acc}</td>
      </tr>
    `;
  });
  
  html += `</tbody></table>`;
  
  if (body) body.innerHTML = html;
  
  modal.classList.remove("hidden");
}

function hideRanking() {
  if (els.rankingModal) els.rankingModal.classList.add("hidden");
}

// --- Events ---
els.audioFile.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  try {
    setStatus("Decodificando áudio...");
    audioBuffer = await decodeAudioFile(file);
    els.songName.textContent = file.name;
    setStatus(`Música carregada: ${file.name} • Duração: ${fmtTime(audioBuffer.duration)}`);
    resetRunState();
    enableButtons();
  } catch (err) {
    console.error(err);
    setStatus("Falha ao carregar áudio. Tente MP3/WAV.");
  } finally {
    e.target.value = "";
  }
});



els.btnAutoMap.addEventListener("click", async () => {
  try {
    await autoMapFromAudio();
    resetRunState();
    enableButtons();
  } catch (err) {
    console.error(err);
    setStatus("Auto Map falhou.");
  }
});

els.btnStart.addEventListener("click", () => startGame());

els.btnPause.addEventListener("click", async () => {
  if (!audioCtx) return;
  await audioCtx.resume();

  if (!playing) return;
  if (!paused) pauseGame();
  else resumeGame();
});

els.btnRestart.addEventListener("click", () => restartGame());

els.diffButtons.forEach(btn => {
  btn.addEventListener("click", () => {
    els.diffButtons.forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    updateDifficulty();
  });
});

document.addEventListener("keydown", handleKeyDown);

// init
ensureYoutubeControls();
ensureLaneLightningDecor();


setStatus("Carregue uma música ou use YouTube.");
if (els.btnYouTubeMap) {
  els.btnYouTubeMap.addEventListener("click", async () => {
    await generateBeatmapFromYoutube();
  });
  refreshYoutubeDepsStatus();
}

if (els.btnRanking) {
  els.btnRanking.addEventListener("click", showRanking);
}
if (els.btnCloseRanking) {
  els.btnCloseRanking.addEventListener("click", hideRanking);
}
if (els.rankingModal) {
  els.rankingModal.addEventListener("click", (e) => {
    if (e.target === els.rankingModal) hideRanking();
  });
}

enableButtons();
updateHUD();
