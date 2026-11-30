#!/usr/bin/env node
// 콜패스 시연 영상 테마곡 「CallPass Theme」 — 직접 작곡하고 모든 소리를 코드로 합성한다.
//   샘플·루프·기존 음원·외부 음악 서비스를 쓰지 않는다 (악기는 발진기·잡음·필터로 만듦) → 저작권 걱정 없는 새 곡.
//   장면 전환 시각(<영상>.cues.json)에 맞춰 구간을 나누고, 구간마다 마디 수가 딱 맞게 빠르기를 아주 조금 조정한다.
//
// 사용법
//   node scripts/compose-theme.mjs
//     --cues  docs/demo/callpass-demo.cues.json   장면 경계 (scripts/record-demo.mjs 가 만듦)
//     --video docs/demo/callpass-demo.mp4         음악을 붙일 영상 (영상은 다시 인코딩하지 않음)
//     --out   docs/demo/callpass-demo-music.mp4   결과 영상
//     --audio docs/demo/callpass-theme.m4a        음원만 따로
//     --work  test-results/theme                  중간 파일 (raw.wav, master.wav)
//     --stems                                     악기 묶음별 wav 도 저장 (drums·bass·music·lead)
// 필요: ffmpeg (loudnorm, aac). 새 패키지 없음.
//
// 곡 구성 (C장조 · 약 112 BPM · 테크 팝)
//   시작      Fmaj7–G6–Am7–Gsus4   패드가 차오르고, 로고가 뜰 때 "콜-패-스" 세 음(G–C–E) 동기
//   ① 세팅    C–G/B–Am–F           가벼운 플럭 아르페지오(호기심), 5마디부터 리듬
//   ② 예약    F–G–Em–Am–F–G–C–C    결과가 뜨는 순간 드롭: 드럼·베이스·메인 멜로디 (밝음)
//   ③ 공격    Cm–Ab–Fm–G           단조·맥박 베이스·같은 동기를 단조로 (긴장) → 대시보드에서 거부하는 순간 Ab–Bb–C 로 풀림
//   ④ 사람    F–C/E–Dm7–Bbmaj7     전자 피아노·따뜻한 화음, 직원이 전화를 받는 순간 멜로디, 직원 말이 도착할 때 종소리
//   마무리    C–F/G–Cadd9          메인 동기를 크게 다시, 마지막 화음으로 끝
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const CUES = opt("cues", "docs/demo/callpass-demo.cues.json");
const VIDEO = opt("video", "docs/demo/callpass-demo.mp4");
const OUT = opt("out", "docs/demo/callpass-demo-music.mp4");
const AUDIO = opt("audio", "docs/demo/callpass-theme.m4a");
const WORK = path.resolve(opt("work", "test-results/theme"));
mkdirSync(WORK, { recursive: true });

const SR = 48000;
const cues = JSON.parse(readFileSync(CUES, "utf8"));
const DUR = cues.duration;
const N = Math.ceil(SR * (DUR + 0.05));
const log = (...a) => console.log("[theme]", ...a);

// ------------------------------------------------------------------ 난수 (같은 결과가 나오게 고정)
let seed = 20261130;
function rand() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const noise = () => rand() * 2 - 1;

// ------------------------------------------------------------------ 버스 (스테레오) + 보내기(리버브·딜레이)
const bus = () => ({ L: new Float32Array(N), R: new Float32Array(N) });
const B = { drums: bus(), bass: bus(), music: bus(), lead: bus(), rev: bus(), dly: bus() };
const sidechain = new Float32Array(N).fill(1); // 킥에 맞춰 music·bass 를 살짝 눌러 숨 쉬는 느낌

/** 모노 신호를 버스에 넣는다. pan -1(왼쪽)~1(오른쪽), rev/dly 는 보내기 양 */
function mix(sig, t0, { to, gain = 1, pan = 0, rev = 0, dly = 0 }) {
  const i0 = Math.round(t0 * SR);
  const a = ((pan + 1) * Math.PI) / 4;
  const gl = Math.cos(a) * gain * Math.SQRT2;
  const gr = Math.sin(a) * gain * Math.SQRT2;
  const target = B[to];
  for (let k = 0; k < sig.length; k++) {
    const i = i0 + k;
    if (i < 0 || i >= N) continue;
    const v = sig[k];
    target.L[i] += v * gl;
    target.R[i] += v * gr;
    if (rev) {
      B.rev.L[i] += v * gl * rev;
      B.rev.R[i] += v * gr * rev;
    }
    if (dly) {
      B.dly.L[i] += v * gl * dly;
      B.dly.R[i] += v * gr * dly;
    }
  }
}
/** 스테레오 신호 넣기 */
function mix2(sl, sr, t0, { to, gain = 1, rev = 0, dly = 0 }) {
  const i0 = Math.round(t0 * SR);
  const target = B[to];
  for (let k = 0; k < sl.length; k++) {
    const i = i0 + k;
    if (i < 0 || i >= N) continue;
    const l = sl[k] * gain;
    const r = sr[k] * gain;
    target.L[i] += l;
    target.R[i] += r;
    if (rev) {
      B.rev.L[i] += l * rev;
      B.rev.R[i] += r * rev;
    }
    if (dly) {
      B.dly.L[i] += l * dly;
      B.dly.R[i] += r * dly;
    }
  }
}

// ------------------------------------------------------------------ 기본 부품: 음 높이, 필터, 포락선, 발진기
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** "E5", "Bb3", "F#4" → MIDI 번호 */
function midi(name) {
  const m = /^([A-G])([b#]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`음 이름 오류: ${name}`);
  return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
}

class Biquad {
  constructor() {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.b0 = 1;
    this.b1 = this.b2 = this.a1 = this.a2 = 0;
  }
  set(type, f, q = 0.707) {
    const w = (2 * Math.PI * Math.min(Math.max(f, 10), SR * 0.45)) / SR;
    const cs = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    let b0, b1, b2;
    const a0 = 1 + al;
    if (type === "lp") [b0, b1, b2] = [(1 - cs) / 2, 1 - cs, (1 - cs) / 2];
    else if (type === "hp") [b0, b1, b2] = [(1 + cs) / 2, -(1 + cs), (1 + cs) / 2];
    else [b0, b1, b2] = [al, 0, -al]; // bp
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cs) / a0;
    this.a2 = (1 - al) / a0;
    return this;
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** ADSR: 길이 dur(초) 동안 누르고 r 초에 걸쳐 놓음. 전체 길이 dur+r */
function adsr(dur, a, d, s, r) {
  const n = Math.ceil((dur + r) * SR);
  const env = new Float32Array(n);
  const na = Math.max(1, a * SR);
  const nd = Math.max(1, d * SR);
  const ng = Math.ceil(dur * SR);
  let last = 0;
  for (let i = 0; i < n; i++) {
    let v;
    if (i < ng) {
      v = i < na ? i / na : i < na + nd ? 1 - (1 - s) * ((i - na) / nd) : s;
      last = v;
    } else {
      v = last * Math.max(0, 1 - (i - ng) / Math.max(1, r * SR));
    }
    env[i] = v;
  }
  return env;
}

function polyblep(t, dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}
/** 띠 제한 발진기 하나의 다음 값 */
function oscStep(st, type, f) {
  const dt = f / SR;
  let v;
  if (type === "saw") v = 2 * st.p - 1 - polyblep(st.p, dt);
  else if (type === "square") {
    v = st.p < 0.5 ? 1 : -1;
    v += polyblep(st.p, dt) - polyblep((st.p + 0.5) % 1, dt);
  } else if (type === "tri") v = 1 - 4 * Math.abs(st.p - 0.5);
  else v = Math.sin(2 * Math.PI * st.p);
  st.p += dt;
  if (st.p >= 1) st.p -= 1;
  return v;
}

/**
 * 아날로그 신스 음 하나 (스테레오). 여러 발진기를 조금씩 어긋나게 겹치고(디튠) 좌우로 벌린다.
 * filter: 저역 통과 필터 시작 주파수 cutoff 에서 env 만큼 열렸다가 fdecay 초에 걸쳐 닫힘
 */
function synth(m, dur, o = {}) {
  const {
    wave = "saw",
    voices = 1,
    detune = 0,
    spread = 0,
    a = 0.005,
    d = 0.2,
    s = 0.7,
    r = 0.15,
    cutoff = 2000,
    fenv = 0,
    fdecay = 0.2,
    q = 0.8,
    sub = 0,
    vib = 0,
    glide = 0,
    from = null,
  } = o;
  const env = adsr(dur, a, d, s, r);
  const n = env.length;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const f0 = mtof(m);
  const oscs = [];
  for (let v = 0; v < voices; v++) {
    const det = voices === 1 ? 0 : (v / (voices - 1) - 0.5) * 2 * detune; // 센트
    const pan = voices === 1 ? 0 : (v / (voices - 1) - 0.5) * 2 * spread;
    oscs.push({ st: { p: rand() }, ratio: Math.pow(2, det / 1200), gl: Math.cos(((pan + 1) * Math.PI) / 4), gr: Math.sin(((pan + 1) * Math.PI) / 4) });
  }
  const subSt = { p: rand() };
  const fl = new Biquad();
  const fr = new Biquad();
  const norm = 1 / Math.sqrt(voices);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if (i % 32 === 0) {
      const c = cutoff + fenv * Math.exp(-t / fdecay);
      fl.set("lp", c, q);
      fr.set("lp", c, q);
    }
    let f = f0;
    if (glide && from !== null && t < glide) f = mtof(from + (m - from) * (t / glide));
    if (vib && t > 0.18) f *= 1 + vib * Math.sin(2 * Math.PI * 5.4 * t) * Math.min(1, (t - 0.18) * 3);
    let l = 0;
    let rr = 0;
    for (const os of oscs) {
      const v = oscStep(os.st, wave, f * os.ratio);
      l += v * os.gl;
      rr += v * os.gr;
    }
    l *= norm;
    rr *= norm;
    if (sub) {
      const sv = oscStep(subSt, "sine", f / 2) * sub;
      l += sv;
      rr += sv;
    }
    L[i] = fl.run(l) * env[i];
    R[i] = fr.run(rr) * env[i];
  }
  return [L, R];
}

/** 카플러스-스트롱 뜯는 소리 (플럭) */
function pluck(m, dur, { bright = 0.6, decay = 0.996 } = {}) {
  const f = mtof(m);
  const len = Math.max(2, Math.round(SR / f));
  const buf = new Float32Array(len);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const x = noise();
    prev = prev + bright * (x - prev);
    buf[i] = prev;
  }
  const n = Math.ceil((dur + 0.3) * SR);
  const out = new Float32Array(n);
  let idx = 0;
  const gate = dur * SR;
  for (let i = 0; i < n; i++) {
    const nxt = (idx + 1) % len;
    const v = buf[idx];
    const damp = i < gate ? decay : 0.97;
    buf[idx] = damp * 0.5 * (v + buf[nxt]);
    out[i] = v * (i < 64 ? i / 64 : 1);
    idx = nxt;
  }
  return out;
}

/** FM 전자 피아노 (따뜻한 건반) */
function epiano(m, dur, { vel = 1 } = {}) {
  const f = mtof(m);
  const n = Math.ceil((dur + 0.6) * SR);
  const out = new Float32Array(n);
  let pc = 0;
  let pm = 0;
  let pt = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const rel = t > dur ? Math.exp(-(t - dur) / 0.12) : 1;
    const amp = Math.exp(-t / 1.6) * rel * Math.min(1, t * 400);
    const idx = (1.1 + 1.2 * vel) * Math.exp(-t / 0.5) + 0.25;
    const tine = 0.35 * vel * Math.exp(-t / 0.03);
    const mod = Math.sin(2 * Math.PI * pm) * idx + Math.sin(2 * Math.PI * pt) * tine;
    out[i] = Math.sin(2 * Math.PI * pc + mod) * amp;
    pc += f / SR;
    pm += f / SR;
    pt += (f * 14) / SR;
  }
  return out;
}

/** FM 종소리 (반짝이는 동기·알림) */
function bell(m, dur = 1.6) {
  const f = mtof(m);
  const n = Math.ceil(dur * SR);
  const out = new Float32Array(n);
  let pc = 0;
  let pm = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const amp = Math.exp(-t / (dur * 0.35)) * Math.min(1, t * 1500);
    const idx = 3.2 * Math.exp(-t / 0.35);
    out[i] = Math.sin(2 * Math.PI * pc + idx * Math.sin(2 * Math.PI * pm)) * amp;
    pc += f / SR;
    pm += (f * 3.5) / SR;
  }
  return out;
}

// ------------------------------------------------------------------ 드럼 (모두 합성)
function kick({ punch = 1 } = {}) {
  const n = Math.ceil(0.5 * SR);
  const out = new Float32Array(n);
  let p = 0;
  const hp = new Biquad().set("hp", 2500);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = 46 + 110 * Math.exp(-t / 0.032);
    p += f / SR;
    const body = Math.sin(2 * Math.PI * p) * Math.exp(-t / 0.3);
    const click = hp.run(noise()) * Math.exp(-t / 0.004) * 0.5;
    out[i] = Math.tanh((body + click) * 1.4 * punch);
  }
  return out;
}
function snare() {
  const n = Math.ceil(0.35 * SR);
  const out = new Float32Array(n);
  const bp = new Biquad().set("bp", 2200, 0.7);
  const hp = new Biquad().set("hp", 900);
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    p1 += 185 / SR;
    p2 += 330 / SR;
    const tone = (Math.sin(2 * Math.PI * p1) + 0.5 * Math.sin(2 * Math.PI * p2)) * Math.exp(-t / 0.07);
    const nz = hp.run(bp.run(noise())) * Math.exp(-t / 0.15);
    out[i] = tone * 0.5 + nz * 1.6;
  }
  return out;
}
function clap() {
  const n = Math.ceil(0.4 * SR);
  const out = new Float32Array(n);
  const bp = new Biquad().set("bp", 1300, 0.9);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let e = Math.exp(-t / 0.14);
    for (const o of [0, 0.011, 0.022]) if (t >= o && t < o + 0.01) e += Math.exp(-(t - o) / 0.003) * 1.5;
    out[i] = bp.run(noise()) * e * 1.6;
  }
  return out;
}
function hat(open = false) {
  const len = open ? 0.45 : 0.08;
  const n = Math.ceil(len * SR);
  const out = new Float32Array(n);
  const hp = new Biquad().set("hp", 7500, 0.7);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    out[i] = hp.run(noise()) * Math.exp(-t / (open ? 0.16 : 0.022));
  }
  return out;
}
function shaker() {
  const n = Math.ceil(0.09 * SR);
  const out = new Float32Array(n);
  const bp = new Biquad().set("bp", 6000, 1.2);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    out[i] = bp.run(noise()) * Math.min(1, t / 0.012) * Math.exp(-t / 0.035);
  }
  return out;
}
function rim() {
  const n = Math.ceil(0.08 * SR);
  const out = new Float32Array(n);
  let p = 0;
  const bp = new Biquad().set("bp", 1800, 2);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    p += 820 / SR;
    out[i] = (Math.sin(2 * Math.PI * p) * 0.6 + bp.run(noise()) * 0.8) * Math.exp(-t / 0.018);
  }
  return out;
}
function tom(f0 = 110) {
  const n = Math.ceil(0.6 * SR);
  const out = new Float32Array(n);
  let p = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    p += (f0 * (0.75 + 0.25 * Math.exp(-t / 0.08))) / SR;
    out[i] = Math.sin(2 * Math.PI * p) * Math.exp(-t / 0.28);
  }
  return out;
}
/** 크래시 심벌 (스테레오) */
function crash(len = 2.4) {
  const n = Math.ceil(len * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const hl = new Biquad().set("hp", 3800, 0.6);
  const hr = new Biquad().set("hp", 4100, 0.6);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const e = Math.exp(-t / (len * 0.32)) * Math.min(1, t * 2000);
    L[i] = hl.run(noise()) * e;
    R[i] = hr.run(noise()) * e;
  }
  return [L, R];
}
/** 거꾸로 차오르는 심벌 (다음 박을 예고) */
function reverseCrash(len) {
  const [L, R] = crash(len * 1.4);
  const n = Math.ceil(len * SR);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = L[n - 1 - i];
    r[i] = R[n - 1 - i];
  }
  return [l, r];
}
/** 잡음이 필터와 함께 올라가는 라이저 */
function riser(len, { from = 300, to = 9000 } = {}) {
  const n = Math.ceil(len * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const bl = new Biquad();
  const br = new Biquad();
  for (let i = 0; i < n; i++) {
    const x = i / n;
    if (i % 32 === 0) {
      const f = from * Math.pow(to / from, x * x);
      bl.set("bp", f, 1.4);
      br.set("bp", f * 1.03, 1.4);
    }
    const e = x * x * (i > n - 0.01 * SR ? (n - i) / (0.01 * SR) : 1);
    L[i] = bl.run(noise()) * e;
    R[i] = br.run(noise()) * e;
  }
  return [L, R];
}
/** 낮은 울림 (장면이 크게 바뀔 때) */
function impact() {
  const n = Math.ceil(2.2 * SR);
  const out = new Float32Array(n);
  let p = 0;
  const lp = new Biquad().set("lp", 600);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    p += (34 + 30 * Math.exp(-t / 0.12)) / SR;
    out[i] = Math.sin(2 * Math.PI * p) * Math.exp(-t / 0.7) + lp.run(noise()) * Math.exp(-t / 0.08) * 0.6;
  }
  return out;
}

// ------------------------------------------------------------------ 화음
const QUAL = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  7: [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  6: [0, 4, 7, 9],
  sus4: [0, 5, 7],
  "7sus4": [0, 5, 7, 10],
  add9: [0, 4, 7, 14],
  m9: [0, 3, 7, 10, 14],
};
/** "Am7", "G/B", "Bbmaj7" → { root(pc), tones(pc[]), bass(pc) } */
function chord(sym) {
  const [main, slash] = sym.split("/");
  const m = /^([A-G][b#]?)(.*)$/.exec(main);
  const pc = (s) => (NOTE[s[0]] + (s[1] === "#" ? 1 : s[1] === "b" ? -1 : 0) + 12) % 12;
  const root = pc(m[1]);
  const q = QUAL[m[2]];
  if (!q) throw new Error(`화음 오류: ${sym}`);
  return { root, tones: q.map((x) => (root + x) % 12), bass: slash ? pc(slash) : root, sym };
}
/** 화음 구성음을 lo~lo+12 안에 배치 (부드럽게 이어지는 가운데 음역) */
function voicing(c, lo = 55) {
  const notes = c.tones.map((t) => {
    let n = lo + ((t - lo) % 12 + 12) % 12;
    return n;
  });
  return [...new Set(notes)].sort((a, b) => a - b);
}
const bassNote = (c, base = 36) => base + ((c.bass - base) % 12 + 12) % 12;

// ------------------------------------------------------------------ 시간: 장면 → 구간(마디)
const sceneOf = (name) => {
  const s = cues.scenes.find((x) => x.scene.includes(name));
  if (!s) throw new Error(`큐 파일에 장면이 없음: ${name}`);
  return s;
};
const segsOf = (name) => cues.segments.filter((x) => x.scene.includes(name));
const NOMINAL_BAR = (4 * 60) / 112;
function section(start, end, bars) {
  bars = bars ?? Math.max(2, Math.round((end - start) / NOMINAL_BAR));
  const beat = (end - start) / (bars * 4);
  return { start, end, bars, beat, bpm: 60 / beat, t: (bar, b = 0) => start + (bar * 4 + b) * beat };
}

const sIntro = sceneOf("시작");
const s1 = sceneOf("①");
const s2 = sceneOf("②");
const s3 = sceneOf("③");
const s4 = sceneOf("④");
const sEnd = sceneOf("마무리");

const INTRO = section(sIntro.start, sIntro.end, Math.max(2, Math.round((sIntro.end - sIntro.start) / 2)));
const SEC1 = section(s1.start, s1.end);
const SEC2 = section(s2.start, s2.end);
// ③: 시뮬레이터(공격) 부분과 대시보드(사장님 거부) 부분을 나눠, 거부 화면으로 바뀌는 순간 긴장이 풀리게
const s3dash = segsOf("③").find((x) => x.page === "dash");
const split3 = s3dash && s3dash.start - s3.start > NOMINAL_BAR * 4 && s3.end - s3dash.start > NOMINAL_BAR * 2 ? s3dash.start : null;
const SEC3A = section(s3.start, split3 ?? s3.end - NOMINAL_BAR * 4);
const SEC3B = section(SEC3A.end, s3.end);
const SEC4 = section(s4.start, s4.end);
const OUTRO = { start: sEnd.start, end: sEnd.end, beat: SEC4.beat, t: (bar, b = 0) => sEnd.start + (bar * 4 + b) * SEC4.beat };

// 장면 안의 특별한 순간
const seg2 = segsOf("②");
const drop2Bar = (() => {
  const sim2 = seg2.filter((x) => x.page === "sim");
  const at = sim2.length > 1 ? sim2[1].start : SEC2.t(2);
  return Math.min(SEC2.bars - 6, Math.max(1, Math.round((at - SEC2.start) / (SEC2.beat * 4))));
})();
const phone2 = seg2.find((x) => x.page === "phone");
const seg4 = segsOf("④");
const answer4 = seg4.find((x) => x.page === "dash");
const melody4Bar = answer4 ? Math.max(2, Math.min(SEC4.bars - 6, Math.round((answer4.start - SEC4.start) / (SEC4.beat * 4)))) : 4;
const arrive4 = [...seg4].reverse().find((x) => x.page === "sim");

log(
  `구간: 시작 ${INTRO.bars}마디 ${INTRO.bpm.toFixed(1)}BPM · ① ${SEC1.bars}마디 ${SEC1.bpm.toFixed(1)} · ② ${SEC2.bars}마디 ${SEC2.bpm.toFixed(1)} (드롭 ${drop2Bar}마디) · ③ ${SEC3A.bars}+${SEC3B.bars}마디 ${SEC3A.bpm.toFixed(1)}/${SEC3B.bpm.toFixed(1)} · ④ ${SEC4.bars}마디 ${SEC4.bpm.toFixed(1)} (멜로디 ${melody4Bar}마디)`,
);

// ------------------------------------------------------------------ 악기별 연주 도우미
const HUMAN = () => (rand() - 0.5) * 0.006; // 사람이 친 것처럼 아주 조금 어긋나게

function padChord(sec, bar, beats, sym, o = {}) {
  const c = chord(sym);
  const t0 = sec.t(bar, o.beat ?? 0);
  const dur = beats * sec.beat;
  for (const m of voicing(c, o.lo ?? 55)) {
    const [L, R] = synth(m, dur, {
      wave: "saw",
      voices: 4,
      detune: 14,
      spread: 0.8,
      a: o.a ?? 0.25,
      d: 0.6,
      s: 0.8,
      r: o.r ?? 0.5,
      cutoff: o.cutoff ?? 1500,
      fenv: o.fenv ?? 800,
      fdecay: 0.8,
      q: 0.6,
    });
    mix2(L, R, t0, { to: "music", gain: (o.gain ?? 0.07) , rev: o.rev ?? 0.35 });
  }
}
function bassHit(sec, bar, beat, beats, sym, o = {}) {
  const c = chord(sym);
  const m = bassNote(c, o.base ?? 36) + (o.oct ? 12 : 0);
  const [L, R] = synth(m, beats * sec.beat * 0.92, {
    wave: o.wave ?? "saw",
    voices: 1,
    a: 0.004,
    d: 0.15,
    s: 0.75,
    r: 0.05,
    cutoff: o.cutoff ?? 380,
    fenv: o.fenv ?? 900,
    fdecay: 0.09,
    q: 0.9,
    sub: o.sub ?? 0.6,
  });
  mix2(L, R, sec.t(bar, beat), { to: "bass", gain: o.gain ?? 0.42 });
}
function leadNote(t, beats, beatSec, name, o = {}) {
  const m = typeof name === "number" ? name : midi(name);
  const [L, R] = synth(m, beats * beatSec * 0.9, {
    wave: o.wave ?? "saw",
    voices: 3,
    detune: 8,
    spread: 0.3,
    a: 0.01,
    d: 0.25,
    s: 0.7,
    r: 0.18,
    cutoff: o.cutoff ?? 2600,
    fenv: o.fenv ?? 2500,
    fdecay: 0.25,
    q: 1.1,
    vib: o.vib ?? 0.004,
  });
  mix2(L, R, t + HUMAN(), { to: "lead", gain: o.gain ?? 0.16, rev: o.rev ?? 0.22, dly: o.dly ?? 0.18 });
}
/** 멜로디: [[마디, 박, 길이(박), "E5"], ...] */
function melody(sec, notes, o) {
  for (const [bar, b, len, name] of notes) leadNote(sec.t(bar, b), len, sec.beat, name, o);
}
function bellNote(t, name, { gain = 0.13, pan = 0, dur = 1.8 } = {}) {
  mix(bell(midi(name), dur), t, { to: "lead", gain, pan, rev: 0.45, dly: 0.2 });
}
function drum(sig, t, gain, pan = 0, rev = 0.06) {
  mix(sig, t + HUMAN() * 0.5, { to: "drums", gain, pan, rev });
}
function crashAt(t, gain = 0.16) {
  const [L, R] = crash();
  mix2(L, R, t, { to: "drums", gain, rev: 0.15 });
}
/** 킥 + 사이드체인(다른 소리를 잠깐 낮춤) */
function kickAt(t, gain = 0.85, duck = 0) {
  drum(kick(), t, gain, 0, 0.02);
  if (duck) {
    const i0 = Math.round(t * SR);
    const n = Math.round(0.32 * SR);
    for (let k = 0; k < n; k++) {
      const i = i0 + k;
      if (i >= N) break;
      const g = 1 - duck * Math.exp(-k / SR / 0.085);
      if (g < sidechain[i]) sidechain[i] = g;
    }
  }
}
/** 아르페지오: 화음 구성음을 정해진 순서로 */
function arp(sec, bar, sym, { step = 0.5, pattern = [0, 1, 2, 3, 1, 2, 3, 2], lo = 64, gain = 0.15, pan = true, dly = 0.25, bright = 0.55 } = {}) {
  const c = chord(sym);
  const v = voicing(c, lo);
  const tones = [...v, v[0] + 12, v[1] + 12];
  const count = Math.round(4 / step);
  for (let k = 0; k < count; k++) {
    const m = tones[pattern[k % pattern.length] % tones.length];
    const sig = pluck(m, step * sec.beat * 1.6, { bright, decay: 0.995 });
    mix(sig, sec.t(bar, k * step) + HUMAN(), { to: "music", gain, pan: pan ? (k % 2 ? 0.35 : -0.35) : 0, rev: 0.25, dly });
  }
}
function epChord(sec, bar, b, beats, sym, { lo = 57, gain = 0.1, vel = 0.8 } = {}) {
  const c = chord(sym);
  voicing(c, lo).forEach((m, k) => {
    mix(epiano(m, beats * sec.beat, { vel }), sec.t(bar, b) + k * 0.006 + HUMAN(), { to: "music", gain, pan: (k - 1.5) * 0.18, rev: 0.3 });
  });
}

// ------------------------------------------------------------------ 시작 (로고 카드)
{
  const S = INTRO;
  const prog = ["Fmaj7", "G6", "Am7", "Gsus4"];
  for (let b = 0; b < S.bars; b++) {
    const sym = prog[b % prog.length];
    padChord(S, b, 4, sym, { a: b === 0 ? 1.4 : 0.3, cutoff: 700 + b * 350, fenv: 400, gain: 0.06 + b * 0.008, rev: 0.45 });
    if (b >= 1) mix(pluck(bassNote(chord(sym), 36), 4 * S.beat, { bright: 0.3, decay: 0.998 }), S.t(b), { to: "bass", gain: 0.25 });
  }
  // 로고가 다 보일 무렵 "콜-패-스" 세 음
  bellNote(S.t(0, 1), "G5", { gain: 0.14, pan: -0.2 });
  bellNote(S.t(0, 1.5), "C6", { gain: 0.14, pan: 0.1 });
  bellNote(S.t(0, 2), "E6", { gain: 0.17, pan: 0.25, dur: 2.6 });
  leadNote(S.t(0, 1), 0.5, S.beat, "G4", { gain: 0.07, wave: "tri", fenv: 800 });
  leadNote(S.t(0, 1.5), 0.5, S.beat, "C5", { gain: 0.07, wave: "tri", fenv: 800 });
  leadNote(S.t(0, 2), 2, S.beat, "E5", { gain: 0.08, wave: "tri", fenv: 800 });
  if (S.bars >= 3) arp(S, S.bars - 2, prog[(S.bars - 2) % 4], { gain: 0.08, lo: 67 });
  if (S.bars >= 3) arp(S, S.bars - 1, prog[(S.bars - 1) % 4], { gain: 0.1, lo: 67 });
  const [rl, rr] = riser(S.beat * 4, { from: 400, to: 7000 });
  mix2(rl, rr, S.t(S.bars - 1), { to: "drums", gain: 0.05, rev: 0.2 });
  const [cl, cr] = reverseCrash(S.beat * 2);
  mix2(cl, cr, S.t(S.bars - 1, 2), { to: "drums", gain: 0.07 });
}

// ------------------------------------------------------------------ ① 매장 세팅: 호기심 (가벼운 플럭)
{
  const S = SEC1;
  const prog = ["C", "G/B", "Am", "F"];
  const build = 2;
  for (let b = 0; b < S.bars; b++) {
    const last = b >= S.bars - build;
    const sym = last ? (b === S.bars - 1 ? "G7sus4" : "Dm7") : prog[b % 4];
    padChord(S, b, 4, sym, { gain: 0.045, cutoff: 1100, fenv: 500 });
    arp(S, b, sym, { gain: b < 4 ? 0.12 : 0.14, lo: 64, bright: 0.5 });
    if (b >= 4) {
      // 리듬: 킥 1·3박, 하이햇 엇박, 베이스
      for (const k of [0, 2]) kickAt(S.t(b, k), 0.55);
      if (b % 2 === 1) kickAt(S.t(b, 2.5), 0.35);
      for (const h of [0.5, 1.5, 2.5, 3.5]) drum(hat(), S.t(b, h), 0.12, 0.25);
      for (const [bt, len, oct] of [[0, 1.5, 0], [1.5, 0.5, 1], [2, 1.5, 0], [3.5, 0.5, 1]]) bassHit(S, b, bt, len, sym, { oct, gain: 0.32, cutoff: 320 });
    }
    if (b >= 8 && !last) {
      for (const c of [1, 3]) drum(clap(), S.t(b, c), 0.22, 0, 0.12);
      for (let k = 0; k < 16; k++) drum(shaker(), S.t(b, k / 4), k % 4 === 2 ? 0.07 : 0.045, 0.4);
    }
    if (last) {
      // 빌드: 스네어가 점점 촘촘·커짐 → 마지막 반 박은 쉼
      const step = b === S.bars - 1 ? 0.25 : 0.5;
      for (let k = 0; k < 4 / step; k++) {
        const pos = k * step;
        if (b === S.bars - 1 && pos >= 3.5) break;
        const x = (b - (S.bars - build) + pos / 4) / build;
        drum(snare(), S.t(b, pos), 0.12 + 0.28 * x, 0, 0.15);
      }
      kickAt(S.t(b, 0), 0.6);
    }
  }
  // 반짝이는 동기 (1·5·9마디)
  for (const [b, notes] of [
    [0, ["G5", "C6", "E6"]],
    [4, ["A5", "C6", "E6"]],
    [8, ["G5", "C6", "G6"]],
  ]) {
    if (b >= S.bars - build) continue;
    notes.forEach((n, k) => bellNote(S.t(b, 0.5 + k * 0.5), n, { gain: 0.09, pan: -0.3 + k * 0.3 }));
  }
  const [rl, rr] = riser(S.beat * 8, { from: 300, to: 9000 });
  mix2(rl, rr, S.t(S.bars - 2), { to: "drums", gain: 0.07, rev: 0.25 });
}

// ------------------------------------------------------------------ ② 정상 예약: 밝은 메인 테마 (결과가 뜨는 순간 드롭)
{
  const S = SEC2;
  const D = drop2Bar;
  const theme = ["F", "G", "Em", "Am", "F", "G", "C", "C"];
  const rest = S.bars - D - theme.length;
  const tail = ["Am", "F", "G", "C", "F", "G", "C", "C"].slice(-Math.max(0, rest));
  const prog = [...Array(D).fill(0).map((_, i) => (i % 2 ? "G" : "F")), ...theme, ...tail].slice(0, S.bars);
  crashAt(S.t(0), 0.1);
  for (let b = 0; b < S.bars; b++) {
    const sym = prog[b];
    const pre = b < D;
    padChord(S, b, 4, sym, { gain: pre ? 0.05 : 0.06, cutoff: pre ? 900 + 500 * (b / D) : 1900, fenv: 900, a: 0.05 });
    // 드롭 전: 필터를 닫은 네 박 킥이 점점 열림 (응답을 기다리는 느낌)
    for (let k = 0; k < 4; k++) kickAt(S.t(b, k), pre ? 0.45 + 0.2 * (b / D) : 0.85, pre ? 0.25 : 0.5);
    if (pre) {
      for (let k = 0; k < 8; k++) drum(hat(), S.t(b, k / 2), 0.06 + 0.06 * ((b * 8 + k) / (D * 8)), 0.2);
      bassHit(S, b, 0, 4, sym, { gain: 0.25, cutoff: 200, fenv: 200 });
      arp(S, b, sym, { step: 0.25, pattern: [0, 1, 2, 3, 4, 3, 2, 1], gain: 0.07, lo: 67, bright: 0.4 });
      continue;
    }
    // 드롭 뒤: 박수 2·4박, 오픈 하이햇 엇박, 16분 하이햇, 베이스 8분
    for (const c of [1, 3]) drum(clap(), S.t(b, c), 0.34, 0, 0.12);
    for (const h of [0.5, 1.5, 2.5, 3.5]) drum(hat(true), S.t(b, h), 0.07, 0.3);
    for (let k = 0; k < 16; k++) if (k % 2) drum(hat(), S.t(b, k / 4), 0.07, -0.3);
    for (let k = 0; k < 8; k++) bassHit(S, b, k / 2, 0.5, sym, { oct: k % 4 === 3 ? 1 : 0, gain: 0.34, cutoff: 420, fenv: 1300 });
    arp(S, b, sym, { step: 0.25, pattern: [0, 2, 1, 3, 2, 4, 3, 1], gain: 0.06, lo: 72, bright: 0.45, dly: 0.15 });
  }
  crashAt(S.t(D), 0.2);
  const [rl, rr] = riser(S.beat * 4 * D, { from: 500, to: 8000 });
  mix2(rl, rr, S.t(0), { to: "drums", gain: 0.06, rev: 0.2 });
  // 메인 멜로디 (8마디) — 첫 동기는 로고의 G–C–E
  const M = (bar, notes) => notes.map(([b, len, n]) => [D + bar, b, len, n]);
  melody(S, [
    ...M(0, [[0.5, 0.5, "G4"], [1, 0.5, "C5"], [1.5, 1, "E5"], [2.5, 0.5, "D5"], [3, 1, "C5"]]),
    ...M(1, [[0, 1, "D5"], [1, 0.5, "B4"], [1.5, 0.5, "G4"], [2, 1, "A4"], [3, 1, "B4"]]),
    ...M(2, [[0.5, 0.5, "B4"], [1, 0.5, "E5"], [1.5, 1, "G5"], [2.5, 0.5, "F5"], [3, 1, "E5"]]),
    ...M(3, [[0, 1.5, "E5"], [1.5, 0.5, "D5"], [2, 1, "C5"], [3, 1, "A4"]]),
    ...M(4, [[0.5, 0.5, "G4"], [1, 0.5, "C5"], [1.5, 1, "E5"], [2.5, 0.5, "F5"], [3, 1, "A5"]]),
    ...M(5, [[0, 1, "G5"], [1, 0.5, "F5"], [1.5, 0.5, "E5"], [2, 1, "D5"], [3, 0.5, "B4"], [3.5, 0.5, "D5"]]),
    ...M(6, [[0, 2, "E5"], [2, 1, "C5"], [3, 1, "G4"]]),
    ...M(7, [[0, 3, "C5"]]),
  ].filter(([bar]) => bar < S.bars), { gain: 0.15 });
  // 남은 마디: 테마 뒷부분을 한 옥타브 위 느낌으로 다시 (휴대폰에서 승인 → 확정)
  const R0 = D + 8;
  if (R0 + 4 <= S.bars) {
    const R = (bar, notes) => notes.map(([b, len, n]) => [R0 + (S.bars - R0 - 4) + bar, b, len, n]);
    melody(S, [
      ...R(0, [[0.5, 0.5, "G4"], [1, 0.5, "C5"], [1.5, 1, "E5"], [2.5, 0.5, "F5"], [3, 1, "A5"]]),
      ...R(1, [[0, 1, "G5"], [1, 0.5, "F5"], [1.5, 0.5, "E5"], [2, 1, "D5"], [3, 0.5, "B4"], [3.5, 0.5, "D5"]]),
      ...R(2, [[0, 1, "E5"], [1, 1, "G5"], [2, 2, "C6"]]),
      ...R(3, [[0, 2.5, "C6"]]),
    ], { gain: 0.15 });
  }
  // 휴대폰 화면이 뜨는 순간 반짝 (고객 확인)
  if (phone2) {
    const b = Math.round((phone2.start - S.start) / S.beat);
    ["C6", "E6", "G6", "C7"].forEach((n, k) => bellNote(S.start + (b + k * 0.5) * S.beat, n, { gain: 0.08, pan: -0.3 + k * 0.2, dur: 1.4 }));
  }
  // 마지막 마디: 필 + 거꾸로 심벌 → ③ 긴장으로 급전환
  const lb = S.bars - 1;
  for (const [pos, f] of [[2, 160], [2.5, 130], [3, 110], [3.25, 95]]) drum(tom(f), S.t(lb, pos), 0.35, (f - 120) / 100);
  const [cl, cr] = reverseCrash(S.beat * 2);
  mix2(cl, cr, S.t(lb, 2), { to: "drums", gain: 0.1 });
}

// ------------------------------------------------------------------ ③-a 공격: 단조 긴장 (같은 동기를 단조로)
{
  const S = SEC3A;
  const build = Math.min(3, S.bars - 4);
  const prog = ["Cm", "Ab", "Fm", "G"];
  const end = ["Ab", "Bb", "G7"].slice(-build);
  mix(impact(), S.t(0), { to: "drums", gain: 0.55, rev: 0.3 });
  crashAt(S.t(0), 0.14);
  for (let b = 0; b < S.bars; b++) {
    const inBuild = b >= S.bars - build;
    const sym = inBuild ? end[b - (S.bars - build)] : prog[b % 4];
    padChord(S, b, 4, sym, { gain: 0.06, cutoff: 650, fenv: 300, lo: 51, rev: 0.4 });
    // 맥박 같은 16분 베이스
    for (let k = 0; k < 16; k++) bassHit(S, b, k / 4, 0.22, sym, { gain: k % 4 === 0 ? 0.36 : 0.24, cutoff: 260 + (inBuild ? 300 * ((b - (S.bars - build)) / build) : 0), fenv: 700, sub: 0.7 });
    // 시계 초침 같은 림 + 촘촘한 하이햇, 반박자 킥
    for (let k = 0; k < 8; k++) drum(rim(), S.t(b, k / 2), k % 2 ? 0.08 : 0.12, k % 2 ? 0.4 : -0.4);
    for (let k = 0; k < 16; k++) drum(hat(), S.t(b, k / 4), 0.05, 0.3);
    kickAt(S.t(b, 0), 0.8);
    kickAt(S.t(b, 2.75), 0.5);
    if (b >= 4 && !inBuild) drum(snare(), S.t(b, 2), 0.3, 0, 0.25);
    if (b % 4 === 3 && !inBuild) for (const [pos, f] of [[3, 140], [3.5, 105]]) drum(tom(f), S.t(b, pos), 0.3, 0);
    if (inBuild) {
      const k0 = b - (S.bars - build);
      const step = k0 === build - 1 ? 0.25 : 0.5;
      for (let k = 0; k < 4 / step; k++) {
        const pos = k * step;
        if (k0 === build - 1 && pos >= 3.5) break;
        drum(snare(), S.t(b, pos), 0.15 + 0.25 * ((k0 + pos / 4) / build), 0, 0.15);
      }
    }
  }
  // 경고음 같은 단조 동기 (G–C–Eb), 4마디부터
  const A = (bar, notes) => notes.map(([b, len, n]) => [bar, b, len, n]).filter(([bar]) => bar < S.bars - build);
  const alarm = [
    ...A(4, [[0, 0.5, "G4"], [0.5, 0.5, "C5"], [1, 1.5, "Eb5"], [2.5, 0.5, "D5"], [3, 1, "C5"]]),
    ...A(5, [[0, 1.5, "Eb5"], [1.5, 0.5, "C5"], [2, 2, "Ab4"]]),
    ...A(6, [[0, 1, "F5"], [1, 1, "Eb5"], [2, 1, "C5"], [3, 1, "Ab4"]]),
    ...A(7, [[0, 1, "B4"], [1, 1, "D5"], [2, 2, "G5"]]),
  ];
  melody(S, alarm, { wave: "square", cutoff: 1500, fenv: 1800, gain: 0.11, vib: 0.006, dly: 0.25 });
  const [rl, rr] = riser(S.beat * 4 * build, { from: 200, to: 8000 });
  mix2(rl, rr, S.t(S.bars - build), { to: "drums", gain: 0.08, rev: 0.25 });
}

// ------------------------------------------------------------------ ③-b 사장님 거부 → 실제 취소 0건: 장조로 풀림
{
  const S = SEC3B;
  const prog = ["Ab", "Bb", "C", "Csus4", "C", "C", "C"].slice(0, S.bars);
  if (prog[prog.length - 1] !== "C") prog[prog.length - 1] = "C";
  mix(impact(), S.t(0), { to: "drums", gain: 0.45, rev: 0.35 });
  crashAt(S.t(0), 0.22);
  for (let b = 0; b < S.bars; b++) {
    const sym = prog[b];
    padChord(S, b, 4, sym, { gain: 0.075, cutoff: 1800, fenv: 1200, a: 0.08, rev: 0.45 });
    bassHit(S, b, 0, 3.5, sym, { gain: 0.4, cutoff: 300, fenv: 600 });
    kickAt(S.t(b, 0), 0.8, 0.3);
    if (b < S.bars - 1) kickAt(S.t(b, 2.5), 0.45, 0.2);
    if (b >= 1) drum(snare(), S.t(b, 2), 0.32, 0, 0.35);
    for (let k = 0; k < 8; k++) drum(hat(), S.t(b, k / 2), k % 2 ? 0.09 : 0.05, 0.25);
  }
  // "안전해요": 장조 동기 G–C–E (종 + 리드)
  const cb = prog.indexOf("C");
  if (cb >= 0) {
    ["G5", "C6", "E6"].forEach((n, k) => bellNote(S.t(cb, 0.5 + k * 0.5), n, { gain: 0.12, pan: -0.2 + k * 0.2 }));
    melody(S, [[cb, 0.5, 0.5, "G4"], [cb, 1, 0.5, "C5"], [cb, 1.5, 2.5, "E5"]], { gain: 0.12 });
  }
  if (S.bars >= 2) {
    const [cl, cr] = reverseCrash(S.beat * 2);
    mix2(cl, cr, S.t(S.bars - 1, 2), { to: "drums", gain: 0.06 });
  }
}

// ------------------------------------------------------------------ ④ 사람 손님: 따뜻한 전자 피아노 (직원이 받는 순간 멜로디)
{
  const S = SEC4;
  const M0 = melody4Bar;
  const base = ["F", "C/E", "Dm7", "Bbmaj7"];
  const mid = ["F", "C/E", "Dm7", "Bbmaj7", "F", "C/E", "Bbmaj7", "C"];
  const prog = [];
  for (let b = 0; b < S.bars; b++) {
    if (b >= S.bars - 2) prog.push(b === S.bars - 2 ? "Dm7" : "G7sus4");
    else if (b >= M0 && b - M0 < mid.length) prog.push(mid[b - M0]);
    else if (b === M0 - 1) prog.push("C"); // 멜로디가 시작하는 F 로 이끄는 화음
    else prog.push(base[b % 4]);
  }
  crashAt(S.t(0), 0.1);
  for (let b = 0; b < S.bars; b++) {
    const sym = prog[b];
    const warm = b >= M0;
    padChord(S, b, 4, sym, { gain: 0.04, cutoff: 900, fenv: 400, lo: 53, rev: 0.4 });
    epChord(S, b, 0, 1.5, sym, { gain: 0.045, vel: 0.9 });
    epChord(S, b, 1.5, 1, sym, { gain: 0.03, vel: 0.6 });
    epChord(S, b, 2.5, 1.5, sym, { gain: 0.035, vel: 0.7 });
    // 부드러운 베이스: 근음 + 다음 화음으로 가는 경과음
    bassHit(S, b, 0, 2.5, sym, { wave: "tri", gain: 0.36, cutoff: 600, fenv: 200, sub: 0.5 });
    bassHit(S, b, 2.5, 1.5, sym, { wave: "tri", gain: 0.25, cutoff: 600, fenv: 200, sub: 0.5, oct: 1 });
    kickAt(S.t(b, 0), 0.62, 0.2);
    kickAt(S.t(b, 2.5), 0.4, 0.15);
    for (const r of [1, 3]) drum(rim(), S.t(b, r), 0.14, 0.15, 0.2);
    for (let k = 0; k < 16; k++) drum(shaker(), S.t(b, k / 4), k % 4 === 2 ? 0.06 : 0.035, 0.45);
    if (warm) for (const h of [0.5, 1.5, 2.5, 3.5]) drum(hat(), S.t(b, h), 0.07, -0.25);
    if (b === S.bars - 1) for (let k = 0; k < 8; k++) drum(snare(), S.t(b, 2 + k / 4), 0.08 + 0.03 * k, 0, 0.2);
  }
  // 직원이 전화를 받는 순간부터 따뜻한 멜로디 (부드러운 삼각파 리드)
  const W = (bar, notes) => notes.map(([b, len, n]) => [M0 + bar, b, len, n]).filter(([bar]) => bar < S.bars - 2);
  melody(S, [
    ...W(0, [[0, 1, "A4"], [1, 0.5, "C5"], [1.5, 1.5, "F5"], [3, 1, "E5"]]),
    ...W(1, [[0, 1, "E5"], [1, 1, "D5"], [2, 2, "C5"]]),
    ...W(2, [[0, 1, "D5"], [1, 0.5, "F5"], [1.5, 1.5, "A5"], [3, 1, "G5"]]),
    ...W(3, [[0, 2, "F5"], [2, 1, "D5"], [3, 1, "C5"]]),
    ...W(4, [[0, 1, "A4"], [1, 0.5, "C5"], [1.5, 1.5, "F5"], [3, 1, "G5"]]),
    ...W(5, [[0, 1.5, "A5"], [1.5, 0.5, "G5"], [2, 2, "E5"]]),
    ...W(6, [[0, 1, "D5"], [1, 1, "F5"], [2, 1, "A5"], [3, 1, "C6"]]),
    ...W(7, [[0, 3, "C6"]]),
  ], { wave: "tri", voices: 2, cutoff: 3000, fenv: 1000, gain: 0.2, vib: 0.005, rev: 0.3, dly: 0.2 });
  // 직원의 말이 손님 화면에 도착하는 순간 종소리 두 번 (가까운 반 박에 맞춤)
  if (arrive4) {
    const hb = Math.round((arrive4.start - S.start) / (S.beat / 2)) / 2;
    bellNote(S.start + hb * S.beat, "E6", { gain: 0.12, pan: -0.15 });
    bellNote(S.start + (hb + 0.5) * S.beat, "A6", { gain: 0.11, pan: 0.15, dur: 2.2 });
  }
}

// ------------------------------------------------------------------ 마무리: 메인 동기를 크게, 마지막 화음
{
  const S = OUTRO;
  crashAt(S.t(0), 0.24);
  kickAt(S.t(0), 0.9, 0.3);
  padChord(S, 0, 4, "C", { gain: 0.07, cutoff: 2000, fenv: 800, a: 0.03 });
  padChord(S, 1, 2, "F", { gain: 0.07, cutoff: 2000, fenv: 800, a: 0.03 });
  padChord(S, 1, 2, "G", { gain: 0.07, cutoff: 2000, fenv: 800, a: 0.03, beat: 2 });
  for (const [b, beat, len, sym] of [[0, 0, 4, "C"], [1, 0, 2, "F"], [1, 2, 2, "G"]]) bassHit(S, b, beat, len, sym, { gain: 0.4, cutoff: 400 });
  for (const b of [0, 1]) {
    for (const c of [1, 3]) drum(clap(), S.t(b, c), 0.3, 0, 0.15);
    for (let k = 1; k < 4; k++) kickAt(S.t(b, k), 0.7, 0.35);
    for (const h of [0.5, 1.5, 2.5, 3.5]) drum(hat(true), S.t(b, h), 0.06, 0.3);
  }
  melody(S, [
    [0, 0.5, 0.5, "G4"], [0, 1, 0.5, "C5"], [0, 1.5, 1, "E5"], [0, 2.5, 0.5, "D5"], [0, 3, 1, "C5"],
    [1, 0, 1, "A4"], [1, 1, 1, "C5"], [1, 2, 1, "B4"], [1, 3, 1, "D5"],
  ], { gain: 0.17 });
  // 마지막: Cadd9 + 종 아르페지오 + 큰 울림, 영상 끝까지 자연스럽게 사라짐
  const tEnd = S.t(2);
  const ring = S.end - tEnd;
  const c = chord("Cadd9");
  for (const m of voicing(c, 55)) {
    const [L, R] = synth(m, ring, { wave: "saw", voices: 4, detune: 14, spread: 0.8, a: 0.02, d: 1.2, s: 0.6, r: 0.4, cutoff: 2200, fenv: 1500, fdecay: 1.2 });
    mix2(L, R, tEnd, { to: "music", gain: 0.075, rev: 0.5 });
  }
  leadNote(tEnd, ring / S.beat, S.beat, "C5", { gain: 0.14 });
  leadNote(tEnd, ring / S.beat, S.beat, "E5", { gain: 0.09 });
  ["C6", "D6", "E6", "G6", "C7"].forEach((n, k) => bellNote(tEnd + k * S.beat * 0.5, n, { gain: 0.09, pan: -0.4 + k * 0.2, dur: 2.4 }));
  mix(pluck(36, ring, { bright: 0.3, decay: 0.999 }), tEnd, { to: "bass", gain: 0.5 });
  mix(impact(), tEnd, { to: "drums", gain: 0.35, rev: 0.4 });
  crashAt(tEnd, 0.2);
  kickAt(tEnd, 0.95);
}

// ------------------------------------------------------------------ 효과: 딜레이(핑퐁) · 리버브(Freeverb) · 사이드체인
log("효과 처리 중…");
/** 핑퐁 딜레이 (메아리가 왼쪽·오른쪽을 번갈아): 젖은 소리만 돌려줌 */
function pingPong(src, time = 0.4, fb = 0.36) {
  const d = Math.round(time * SR);
  const dl = new Float32Array(N);
  const dr = new Float32Array(N);
  const outL = new Float32Array(N);
  const outR = new Float32Array(N);
  const lpL = new Biquad().set("lp", 3500);
  const lpR = new Biquad().set("lp", 3500);
  for (let i = 0; i < N; i++) {
    outL[i] = i >= d ? dl[i - d] : 0;
    outR[i] = i >= d ? dr[i - d] : 0;
    dl[i] = lpL.run((src.L[i] + src.R[i]) * 0.5 + outR[i] * fb);
    dr[i] = lpR.run(outL[i]);
  }
  return { L: outL, R: outR };
}
function freeverb(src, { room = 0.84, damp = 0.35 } = {}) {
  const scale = SR / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const alls = [556, 441, 341, 225];
  const run = (x, spreadSamples) => {
    const out = new Float32Array(N);
    const cb = combs.map((c) => ({ buf: new Float32Array(Math.round((c + spreadSamples) * scale)), i: 0, store: 0 }));
    const ab = alls.map((a) => ({ buf: new Float32Array(Math.round((a + spreadSamples) * scale)), i: 0 }));
    for (let n = 0; n < N; n++) {
      const input = x[n] * 0.015;
      let acc = 0;
      for (const c of cb) {
        const y = c.buf[c.i];
        c.store = y * (1 - damp) + c.store * damp;
        c.buf[c.i] = input + c.store * room;
        if (++c.i >= c.buf.length) c.i = 0;
        acc += y;
      }
      for (const a of ab) {
        const b = a.buf[a.i];
        const y = -acc + b;
        a.buf[a.i] = acc + b * 0.5;
        if (++a.i >= a.buf.length) a.i = 0;
        acc = y;
      }
      out[n] = acc;
    }
    return out;
  };
  return { L: run(src.L, 0), R: run(src.R, 23) };
}
const dly = pingPong(B.dly);
const rev = freeverb({ L: Float32Array.from(B.rev.L, (v, i) => v + dly.L[i] * 0.3), R: Float32Array.from(B.rev.R, (v, i) => v + dly.R[i] * 0.3) });

// ------------------------------------------------------------------ 섞기 · 마스터
log("섞는 중…");
// 버스 균형: 구간별 RMS 를 보며 맞춘 값 (② 기준 드럼 ≈ -14, 베이스 ≈ -16, 화음 ≈ -20, 멜로디 ≈ -19 dBFS)
const GAIN = { drums: 0.55, bass: 0.95, music: 2.8, lead: 2.5, rev: 5.0, dly: 1.4 };
const ML = new Float32Array(N);
const MR = new Float32Array(N);
const hpL = new Biquad().set("hp", 28);
const hpR = new Biquad().set("hp", 28);
for (let i = 0; i < N; i++) {
  const sc = sidechain[i];
  let l = B.drums.L[i] * GAIN.drums + B.bass.L[i] * GAIN.bass * sc + B.music.L[i] * GAIN.music * sc + B.lead.L[i] * GAIN.lead;
  let r = B.drums.R[i] * GAIN.drums + B.bass.R[i] * GAIN.bass * sc + B.music.R[i] * GAIN.music * sc + B.lead.R[i] * GAIN.lead;
  l += rev.L[i] * GAIN.rev + dly.L[i] * GAIN.dly;
  r += rev.R[i] * GAIN.rev + dly.R[i] * GAIN.dly;
  ML[i] = hpL.run(l);
  MR[i] = hpR.run(r);
}
// 시작 0.02초 페이드 인, 영상 끝 1.2초 페이드 아웃 (마무리 카드가 사라지는 것과 함께)
const fadeOut = 1.2;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  let g = Math.min(1, t / 0.02);
  if (t > DUR - fadeOut) g *= Math.max(0, Math.cos(((t - (DUR - fadeOut)) / fadeOut) * (Math.PI / 2)));
  ML[i] *= g;
  MR[i] *= g;
}
// 살짝 둥글게 누르기(소프트 클립) 전에 최고점을 맞춤
let peak = 0;
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(ML[i]), Math.abs(MR[i]));
const pre = 0.98 / peak;
for (let i = 0; i < N; i++) {
  ML[i] = Math.tanh(ML[i] * pre * 1.15) / Math.tanh(1.15);
  MR[i] = Math.tanh(MR[i] * pre * 1.15) / Math.tanh(1.15);
}

// 버스별 음량 (구간마다) — 귀 대신 숫자로 균형 확인
const rmsDb = (arr, a, b, g = 1) => {
  let s = 0;
  const i0 = Math.round(a * SR);
  const i1 = Math.min(N, Math.round(b * SR));
  for (let i = i0; i < i1; i++) s += arr[i] * arr[i] * g * g;
  return (10 * Math.log10(s / Math.max(1, i1 - i0) + 1e-12)).toFixed(1);
};
const report = [];
for (const s of cues.scenes) {
  report.push({
    scene: s.scene,
    master: rmsDb(ML, s.start, s.end),
    drums: rmsDb(B.drums.L, s.start, s.end, GAIN.drums),
    bass: rmsDb(B.bass.L, s.start, s.end, GAIN.bass),
    music: rmsDb(B.music.L, s.start, s.end, GAIN.music),
    lead: rmsDb(B.lead.L, s.start, s.end, GAIN.lead),
    reverb: rmsDb(rev.L, s.start, s.end, GAIN.rev),
    delay: rmsDb(dly.L, s.start, s.end, GAIN.dly),
  });
}
console.table(report);

// ------------------------------------------------------------------ WAV 쓰기 (32비트 실수)
function writeWav(file, L, R) {
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 8);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 8, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(3, 20); // IEEE float
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 8, 28);
  buf.writeUInt16LE(8, 32);
  buf.writeUInt16LE(32, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 8, 40);
  for (let i = 0; i < n; i++) {
    buf.writeFloatLE(L[i], 44 + i * 8);
    buf.writeFloatLE(R[i], 48 + i * 8);
  }
  writeFileSync(file, buf);
}
const RAW = path.join(WORK, "raw.wav");
writeWav(RAW, ML, MR);
// --stems: 악기 묶음별 파일 (확인·다시 섞기용)
if (argv.includes("--stems")) {
  for (const k of ["drums", "bass", "music", "lead"]) {
    const g = GAIN[k];
    writeWav(path.join(WORK, `stem-${k}.wav`), B[k].L.map((v) => v * g * pre), B[k].R.map((v) => v * g * pre));
  }
  log(`악기별 파일: ${WORK}/stem-*.wav`);
}
log(`합성 끝: ${RAW} (${(N / SR).toFixed(2)}초)`);

// ------------------------------------------------------------------ 마스터링 (ffmpeg loudnorm 두 번 · -16 LUFS · 최고점 -1.5 dBTP) → 영상에 붙이기
function ffmpeg(args) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-y", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg 실패: ${r.stderr?.slice(-800)}`);
  return r.stderr ?? "";
}
const TARGET = "I=-16:TP=-1.5:LRA=11";
const first = ffmpeg(["-i", RAW, "-af", `loudnorm=${TARGET}:print_format=json`, "-f", "null", "-"]);
const stats = JSON.parse(first.slice(first.lastIndexOf("{"), first.lastIndexOf("}") + 1));
const MASTER = path.join(WORK, "master.wav");
const ln = `loudnorm=${TARGET}:measured_I=${stats.input_i}:measured_TP=${stats.input_tp}:measured_LRA=${stats.input_lra}:measured_thresh=${stats.input_thresh}:offset=${stats.target_offset}:linear=true`;
ffmpeg(["-i", RAW, "-af", `${ln},aresample=48000`, "-c:a", "pcm_s24le", MASTER]);
ffmpeg(["-i", MASTER, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", AUDIO]);
ffmpeg(["-i", VIDEO, "-i", MASTER, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", String(DUR), "-movflags", "+faststart", OUT]);
log(`원음 ${stats.input_i} LUFS → -16 LUFS 로 맞춤`);
log(`완성: ${OUT} · 음원 ${AUDIO}`);
