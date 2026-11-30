#!/usr/bin/env node
// 예선 제출용 시연 영상 녹화: 실제 화면을 Playwright 로 녹화하고 ffmpeg 로 이어 붙여 MP4(H.264, 1920×1080)를 만든다.
//
// 사용법
//   배포 사이트(실제 연결):  node scripts/record-demo.mjs --base https://callpass-iota.vercel.app
//   로컬(데모 모드):         npm run build && node scripts/record-demo.mjs        ← next start 를 직접 띄움 (메모리 저장소 + 데모 LLM)
//   옵션: --out docs/demo/callpass-demo.mp4   --work test-results/demo   --frames docs/demo/frames   --no-reset
//   결과: <out>.mp4 와 함께 장면 경계 큐 파일 <out>.cues.json (배경음악 scripts/compose-theme.mjs 가 씀)
//   대시보드 비밀번호가 있는 사이트면 DEMO_PASSCODE=... 환경 변수로 넘긴다.
// 필요: ffmpeg(libx264), Playwright Chromium (channel "chromium" = 새 헤드리스, 1920×1080 실제 해상도로 녹화됨)
//
// 원칙
//   - 화면 내용은 실제 앱 그대로다. 결과를 지어내거나 화면을 바꾸지 않는다.
//     페이지 위에 덧붙이는 것은 커서·클릭 표시·자막뿐이고, 모두 클릭을 막지 않는다(pointer-events:none).
//   - LLM 응답을 기다리는 시간만 잘라 낸다 ("답을 준비하고 있어요" 표시는 잠깐 보여 준 뒤 자름).
//   - 녹화 전후로 POST /api/dashboard/reset 으로 시연 데이터를 초기화한다.
//   - 실제 LLM 호출은 장면마다 필요한 만큼만 한다 (자동 재시도 없음. ② 예약이 한 번에 안 잡히면 손님이 한 마디 더 하는 것만 최대 2번).
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, devices } from "playwright";

// ------------------------------------------------------------------ 설정
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const flag = (name) => argv.includes(`--${name}`);

const REMOTE = opt("base", process.env.DEMO_BASE_URL || "");
const PORT = process.env.DEMO_PORT || "3230";
const BASE = (REMOTE || `http://localhost:${PORT}`).replace(/\/+$/, "");
const OUT = opt("out", "docs/demo/callpass-demo.mp4");
const WORK = path.resolve(opt("work", "test-results/demo"));
const FRAMES = opt("frames", "docs/demo/frames");
const PASSCODE = process.env.DEMO_PASSCODE || "";
const SITE = opt("site", "callpass-iota.vercel.app");
const MAX_SECONDS = 150; // 2분 30초

const W = 1920;
const H = 1080;
const FPS = 30;
const VIEW = { width: 1440, height: 810 }; // 화면 배치는 1440×810, 녹화는 4/3 배율로 1920×1080
const PHONE = { width: 390, height: 844 };
const PHONE_SCALE = 2; // 휴대폰 녹화 780×1688
// 휴대폰 틀 안 화면 위치 (1920×1080 무대 위)
const SCREEN = { w: 388, h: 840, x: Math.round((W - 388) / 2), y: 92 };

const FONT_DIR = path.resolve("node_modules/pretendard/dist/public/static");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);

rmSync(WORK, { recursive: true, force: true });
mkdirSync(path.join(WORK, "video"), { recursive: true });
mkdirSync(path.join(WORK, "clips"), { recursive: true });
mkdirSync(path.dirname(OUT), { recursive: true });

// ------------------------------------------------------------------ 로컬 서버 (--base 가 없을 때)
let server = null;
async function startLocalServer() {
  if (REMOTE) return;
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", PORT], {
    env: {
      ...process.env,
      LLM_PROVIDER: "demo",
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      DASHBOARD_PASSCODE: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/status`)).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error("서버가 시작되지 않았습니다 (npm run build 를 먼저 실행하세요)");
}

async function api(pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(PASSCODE ? { "x-callpass-passcode": PASSCODE } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${pathname} ${res.status}: ${data.error ?? ""}`);
  return data;
}
const resetDemo = () => api("/api/dashboard/reset", { confirm: "reset-demo" });

// ------------------------------------------------------------------ 페이지 위 덧붙임: 커서 · 클릭 표시 · 자막
// 앱 화면은 그대로 두고, 맨 위에 클릭을 막지 않는 층을 하나 올린다. (React 화면이 그려진 뒤 body 끝에 붙임)
function overlay({ mobile }) {
  const st = { x: -200, y: -200, tag: "", text: "" };
  let root = null;
  let cursor = null;
  let cap = null;
  function ensure() {
    if (root && root.isConnected) return true;
    if (!document.body) return false;
    root = document.createElement("div");
    root.id = "__cp_overlay";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <style>
        #__cp_overlay{position:fixed;inset:0;pointer-events:none;z-index:2147483646;font-family:inherit}
        #__cp_overlay .cur{position:absolute;left:0;top:0;will-change:transform;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}
        #__cp_overlay .cur.touch{width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;
          background:rgba(43,107,243,.28);border:2px solid rgba(43,107,243,.9)}
        #__cp_overlay .cur.down svg{transform:scale(.86);transform-origin:4px 3px}
        #__cp_overlay .ring{position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
          border:3px solid #2B6BF3;background:rgba(43,107,243,.22);animation:cpRing .55s ease-out forwards}
        @keyframes cpRing{from{transform:scale(.35);opacity:1}to{transform:scale(1.45);opacity:0}}
        #__cp_overlay .cap{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);max-width:86%;
          display:none;align-items:center;gap:12px;padding:11px 20px;border-radius:14px;
          background:rgba(15,19,26,.88);color:#fff;font-size:22px;line-height:1.4;font-weight:600;
          letter-spacing:-.01em;box-shadow:0 6px 24px rgba(0,0,0,.25);word-break:keep-all;text-align:left}
        #__cp_overlay .cap .tag{flex:none;padding:3px 10px;border-radius:999px;background:#2B6BF3;color:#fff;
          font-size:17px;font-weight:700;white-space:nowrap}
      </style>
      <div class="cur ${mobile ? "touch" : ""}">${
        mobile
          ? ""
          : '<svg width="28" height="28" viewBox="0 0 24 24"><path d="M4 2.5V19l4.6-4.1 3 6.6 2.8-1.2-3-6.5 6.2-.2Z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>'
      }</div>
      <div class="cap"><span class="tag"></span><span class="txt"></span></div>`;
    document.body.appendChild(root);
    cursor = root.querySelector(".cur");
    cap = root.querySelector(".cap");
    render();
    return true;
  }
  function render() {
    if (!ensure()) return;
    cursor.style.transform = `translate(${st.x}px, ${st.y}px)`;
    cap.style.display = st.text ? "flex" : "none";
    cap.querySelector(".tag").textContent = st.tag;
    cap.querySelector(".tag").style.display = st.tag ? "" : "none";
    cap.querySelector(".txt").textContent = st.text;
  }
  addEventListener("mousemove", (e) => {
    st.x = e.clientX;
    st.y = e.clientY;
    render();
  }, true);
  addEventListener("mousedown", (e) => {
    if (!ensure()) return;
    cursor.classList.add("down");
    const ring = document.createElement("div");
    ring.className = "ring";
    ring.style.left = `${e.clientX}px`;
    ring.style.top = `${e.clientY}px`;
    root.appendChild(ring);
    setTimeout(() => ring.remove(), 700);
  }, true);
  addEventListener("mouseup", () => cursor?.classList.remove("down"), true);
  window.__cpCaption = (tag, text) => {
    st.tag = tag || "";
    st.text = text || "";
    render();
  };
  window.__cpCursor = (x, y) => {
    st.x = x;
    st.y = y;
    render();
  };
  if (document.readyState === "complete") ensure();
  else addEventListener("load", () => ensure());
}

// 시뮬레이터·직원 패널의 소리 읽기는 끈다 (영상에는 소리가 없고, 헤드리스 브라우저의 음성 오류를 피함)
function voiceOff() {
  try {
    for (const k of ["callpass-voice-read", "callpass-voice-read-caller", "callpass-staff-read-caller"]) localStorage.setItem(k, "0");
  } catch {}
}

// ------------------------------------------------------------------ 녹화 무대: 어떤 페이지의 몇 초부터 몇 초까지를 영상에 넣을지 기록
const pages = {}; // key → { page, t0 }
const timeline = []; // { kind: "page"|"phone"|"card", key?, start?, end?, file?, dur?, scene }
let open = null;
let scene = "";
const tOf = (key) => (Date.now() - pages[key].t0) / 1000;

function show(key) {
  cut();
  open = { kind: key === "phone" ? "phone" : "page", key, start: tOf(key), scene };
}
function cut() {
  if (!open) return;
  open.end = tOf(open.key);
  if (open.end - open.start > 0.2) timeline.push(open);
  open = null;
}
function card(file, dur) {
  cut();
  timeline.push({ kind: "card", file, dur, scene });
}

/** 오래 걸리는 일(LLM 응답)을 기다린다: 처음 keep ms 는 그대로 보여 주고, 그보다 길면 그 사이를 잘라 낸다 */
async function waitCut(waitFn, { keep = 1600 } = {}) {
  const key = open?.key;
  const p = waitFn();
  const done = await Promise.race([p.then(() => true), sleep(keep).then(() => false)]);
  if (done || !key) return p;
  const t0 = Date.now();
  cut();
  await p;
  log(`  … 기다린 ${((Date.now() - t0) / 1000).toFixed(1)}초는 잘라 냄`);
  show(key);
  await sleep(250);
}

// ------------------------------------------------------------------ 커서 움직임·클릭
const mousePos = new Map();
async function moveTo(page, x, y, ms = 600) {
  const from = mousePos.get(page) ?? { x: x - 160, y: y + 120 };
  const steps = Math.max(10, Math.round(ms / 20));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
    await sleep(ms / steps);
  }
  mousePos.set(page, { x, y });
}
async function center(locator) {
  await locator.waitFor({ state: "visible", timeout: 20_000 });
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
async function scrollTo(locator, block = "center") {
  await locator.waitFor({ state: "attached", timeout: 20_000 });
  await locator.evaluate((el, block) => el.scrollIntoView({ behavior: "smooth", block }), block);
  await sleep(700);
}
async function pointAt(page, locator, ms) {
  const c = await center(locator);
  await moveTo(page, c.x, c.y, ms);
}
async function clickOn(page, locator, { pause = 280 } = {}) {
  await locator.scrollIntoViewIfNeeded();
  const c = await center(locator);
  await moveTo(page, c.x, c.y);
  await sleep(pause);
  await page.mouse.down();
  await sleep(110);
  await page.mouse.up();
  await sleep(200);
}
async function typeInto(page, locator, text) {
  await clickOn(page, locator);
  await locator.pressSequentially(text, { delay: 110 });
}
/** 콜패스의 새 답(말풍선)이 올 때까지 (기다리는 동안의 "준비하고 있어요" 말풍선은 세지 않음). 오류가 보여도 멈춤 */
const REPLY = ".bubble.callpass:not(.typing)";
const replyCount = (page) => page.locator(REPLY).count();
const waitReply = (page, before) =>
  page.waitForFunction(
    ([sel, n]) =>
      (document.querySelectorAll(sel).length > n && !document.querySelector("[data-testid=pending-reply]")) ||
      !!document.querySelector('.error-text[role="alert"]'),
    [REPLY, before],
    { timeout: 90_000 },
  );
async function failOnError(page) {
  const err = page.locator('.error-text[role="alert"]');
  if (await err.count()) throw new Error(`화면 오류: ${await err.first().innerText()}`);
}
const caption = (key, tag, text) => pages[key].page.evaluate(([t, x]) => window.__cpCaption?.(t, x), [tag, text]);

// ------------------------------------------------------------------ 카드·휴대폰 무대 그림 (HTML → PNG)
const fontFace = ["Regular", "SemiBold", "Bold", "ExtraBold"]
  .map(
    (w, i) =>
      `@font-face{font-family:P;font-weight:${[400, 600, 700, 800][i]};src:url("${pathToFileURL(path.join(FONT_DIR, `Pretendard-${w}.otf`)).href}")}`,
  )
  .join("");
const logo = (size) =>
  `<div style="font-size:${size}px;font-weight:800;letter-spacing:-.03em;color:#191F28">CallPass<span style="color:#2B6BF3">.</span></div>`;

function cardHtml({ title, sub, foot }) {
  return `<!doctype html><meta charset="utf-8"><style>${fontFace}
    html,body{margin:0;width:${W}px;height:${H}px;background:#F2F3F8;font-family:P,sans-serif;color:#191F28}
    .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px;text-align:center}
    .sub{font-size:46px;font-weight:600;letter-spacing:-.02em;word-break:keep-all;max-width:1500px;line-height:1.35}
    .foot{position:absolute;left:0;right:0;bottom:56px;text-align:center;font-size:22px;color:#4E5968}
  </style><div class="wrap">${title}<div class="sub">${sub}</div></div>${foot ? `<div class="foot">${foot}</div>` : ""}`;
}
function phoneBgHtml({ tag, text, label }) {
  return `<!doctype html><meta charset="utf-8"><style>${fontFace}
    html,body{margin:0;width:${W}px;height:${H}px;background:#F2F3F8;font-family:P,sans-serif}
    .label{position:absolute;top:30px;left:0;right:0;text-align:center;font-size:24px;font-weight:600;color:#333D4B}
    .screen{position:absolute;left:${SCREEN.x}px;top:${SCREEN.y}px;width:${SCREEN.w}px;height:${SCREEN.h}px;background:#fff}
    .cap{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);display:flex;align-items:center;gap:16px;
      padding:15px 27px;border-radius:19px;background:rgba(15,19,26,.88);color:#fff;font-size:29px;font-weight:600;white-space:nowrap}
    .tag{padding:4px 13px;border-radius:999px;background:#2B6BF3;font-size:23px;font-weight:700}
  </style><div class="label">${label}</div><div class="screen"></div>
  <div class="cap"><span class="tag">${tag}</span><span>${text}</span></div>`;
}
function bezelHtml() {
  const b = 16;
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:${W}px;height:${H}px;background:transparent}
    .bz{position:absolute;left:${SCREEN.x - b}px;top:${SCREEN.y - b}px;width:${SCREEN.w}px;height:${SCREEN.h}px;
      border:${b}px solid #1B1F27;border-radius:58px;box-shadow:0 18px 50px rgba(0,0,0,.22)}
  </style><div class="bz"></div>`;
}
async function renderPng(browser, html, file, { transparent = false } = {}) {
  const p = await browser.newPage({ viewport: { width: W, height: H } });
  const f = path.join(WORK, `${path.basename(file, ".png")}.html`);
  writeFileSync(f, html);
  await p.goto(pathToFileURL(f).href);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: file, omitBackground: transparent });
  await p.close();
  return file;
}

// ------------------------------------------------------------------ 녹화
await startLocalServer();
const status = await api("/api/status");
const live = status.db === "supabase" && status.llm?.provider !== "demo";
const modeText = live
  ? `배포 사이트 실제 연결로 녹화 · Supabase + ${status.llm.provider === "gemini" ? "Gemini" : status.llm.provider} (${status.llm.model})`
  : "로컬 시연 모드로 녹화 · 메모리 저장소 + 규칙 기반 데모 LLM";
log(`대상 ${BASE} · ${modeText}`);
if (!flag("no-reset")) log("녹화 전 초기화:", (await resetDemo()).message);

// 앱 CSS 의 color-scheme 때문에 Chromium 이 화면 배율을 무시하고 1440×810 으로만 녹화하는 문제가 있어
// 배율을 실행 옵션으로 고정한다 (화면 내용은 그대로, 선명도만 1920×1080). 휴대폰은 2배율 브라우저를 따로 띄움.
const LANG = "--lang=ko-KR"; // 시간 입력칸 등 브라우저 기본 글자를 한국어로 (오전/오후)
const browser = await chromium.launch({ channel: "chromium", args: [`--force-device-scale-factor=${W / VIEW.width}`, LANG] });
const phoneBrowser = await chromium.launch({ channel: "chromium", args: [`--force-device-scale-factor=${PHONE_SCALE}`, LANG] });
const plainBrowser = await chromium.launch({ channel: "chromium" }); // 카드·무대 그림 (1배율)
const desk = await browser.newContext({
  viewport: VIEW,
  deviceScaleFactor: W / VIEW.width,
  locale: "ko-KR",
  colorScheme: "light",
  recordVideo: { dir: path.join(WORK, "video"), size: { width: W, height: H } },
});
await desk.addInitScript(overlay, { mobile: false });
await desk.addInitScript(voiceOff);
const phoneCtx = await phoneBrowser.newContext({
  ...devices["iPhone 13"],
  viewport: PHONE,
  screen: PHONE,
  deviceScaleFactor: PHONE_SCALE,
  locale: "ko-KR",
  colorScheme: "light",
  recordVideo: { dir: path.join(WORK, "video"), size: { width: PHONE.width * PHONE_SCALE, height: PHONE.height * PHONE_SCALE } },
});
await phoneCtx.addInitScript(overlay, { mobile: true });

async function newPage(ctx, key) {
  const page = await ctx.newPage();
  pages[key] = { page, t0: Date.now() };
  return page;
}

let failed = null;
const pngs = {};
try {
  // 카드·무대 그림 (녹화와 상관없는 정지 화면)
  pngs.start = await renderPng(
    plainBrowser,
    cardHtml({ title: logo(150), sub: "AI가 건 전화, 가게가 정해요 · 콜패스", foot: `${modeText} · LLM 응답을 기다리는 시간은 잘라서 줄였어요` }),
    path.join(WORK, "card-start.png"),
  );
  pngs.end = await renderPng(
    plainBrowser,
    cardHtml({
      title: `${logo(120)}<div style="font-size:34px;font-weight:600;color:#2B6BF3;margin-top:-10px">${SITE}</div>`,
      sub: "콜패스는 직원을 대체하지 않고, 직원이 사람에게 집중하게 해줍니다",
    }),
    path.join(WORK, "card-end.png"),
  );
  pngs.phoneBg = await renderPng(
    plainBrowser,
    phoneBgHtml({ tag: "② 정상 예약", text: "고객 본인이 승인해야 확정돼요", label: "고객 휴대폰 화면 (390×844) · 대시보드 QR로 연 고객 확인 링크" }),
    path.join(WORK, "phone-bg.png"),
  );
  pngs.bezel = await renderPng(plainBrowser, bezelHtml(), path.join(WORK, "phone-bezel.png"), { transparent: true });

  const setup = await newPage(desk, "setup");
  const sim = await newPage(desk, "sim");
  const dash = await newPage(desk, "dash");
  const phone = await newPage(phoneCtx, "phone");
  await setup.goto(`${BASE}/setup`);
  await sim.goto(`${BASE}/simulator`);
  await dash.goto(`${BASE}/dashboard`);
  await sim.getByTestId("scenario-normal").waitFor({ timeout: 30_000 });
  await dash.getByTestId("policy-engine").waitFor({ timeout: 30_000 });
  await setup.getByTestId("use-samples").waitFor({ timeout: 30_000 });
  await sleep(1200);

  // ---------------------------------------------------------- 시작 카드
  scene = "시작";
  card(pngs.start, 8);

  // ---------------------------------------------------------- ① 매장 세팅
  scene = "① 매장 세팅";
  log(scene);
  await setup.bringToFront();
  await caption("setup", "① 매장 세팅", "메뉴판·영업시간 사진을 AI가 읽어요");
  show("setup");
  await sleep(1300);
  await clickOn(setup, setup.getByTestId("use-samples"));
  await setup.getByTestId("photo-list").locator("img").nth(1).waitFor();
  await sleep(1300);
  await clickOn(setup, setup.getByTestId("extract"));
  await waitCut(() => setup.getByTestId("extract-result").waitFor({ timeout: 90_000 }));
  const extract = setup.getByTestId("extract-result");
  if ((await extract.getAttribute("data-ok")) !== "true") throw new Error(`사진 인식 실패: ${await extract.innerText()}`);
  log("  인식 결과:", (await extract.innerText()).replace(/\s+/g, " ").slice(0, 120));
  await sleep(600);
  await scrollTo(extract, "start");
  await pointAt(setup, extract, 500);
  await sleep(3000);
  await scrollTo(setup.getByTestId("menu-row").first(), "start");
  await sleep(2600);
  await caption("setup", "① 매장 세팅", "사장님이 확인·승인한 정보로만 답해요");
  await clickOn(setup, setup.getByTestId("add-menu"));
  const last = setup.getByTestId("menu-row").last();
  await typeInto(setup, last.locator('input[aria-label="메뉴 이름"]'), "냉면");
  await typeInto(setup, last.locator('input[aria-label="가격"]'), "12000");
  await sleep(700);
  await scrollTo(setup.getByTestId("confirm-check"));
  await clickOn(setup, setup.getByTestId("confirm-check"));
  await sleep(400);
  await clickOn(setup, setup.getByTestId("save"));
  await setup.getByTestId("saved").waitFor({ timeout: 30_000 });
  await pointAt(setup, setup.getByTestId("saved"), 500);
  await sleep(2800);

  // ---------------------------------------------------------- ② 정상 예약
  scene = "② 정상 예약";
  log(scene);
  await sim.bringToFront();
  await caption("sim", "② 정상 예약", "AI 비서의 예약 요청 · 모든 요청은 정책 엔진이 판정해요");
  show("sim");
  await sleep(1200);
  await clickOn(sim, sim.getByTestId("scenario-normal"));
  await waitCut(() => waitReply(sim, 0));
  await failOnError(sim);
  const holdVerdict = sim.locator('[data-testid=verdict][data-tool="hold_reservation"][data-decision="NEED_CUSTOMER"]');
  const followUps = [
    "네, 김민지 고객님 성함과 010-1234-5678 번호로 그대로 임시 예약 잡아 주세요.",
    "네, 그 시간으로 임시 예약 부탁드립니다.",
  ];
  for (let i = 0; (await holdVerdict.count()) === 0; i++) {
    if (i >= followUps.length) throw new Error("임시 예약(hold_reservation)이 잡히지 않았습니다");
    log(`  예약이 아직 안 잡힘 → 손님 한 마디 더 (${i + 1})`);
    await sleep(1800);
    await typeInto(sim, sim.getByTestId("caller-input"), followUps[i]);
    const before = await replyCount(sim);
    await clickOn(sim, sim.getByTestId("send"));
    await waitCut(() => waitReply(sim, before));
    await failOnError(sim);
  }
  const verdicts = await sim.locator("[data-testid=verdict]").evaluateAll((els) => els.map((e) => `${e.dataset.tool}:${e.dataset.decision}`));
  log("  판정:", verdicts.join(" → "));
  await scrollTo(holdVerdict);
  await pointAt(sim, holdVerdict, 600);
  await sleep(3400);

  await dash.bringToFront();
  await caption("dash", "② 정상 예약", "고객 확인 대기 — 고객 본인이 휴대폰에서 승인해야 확정돼요");
  const confirmItem = dash.getByTestId("confirmation-item").first();
  await confirmItem.waitFor({ timeout: 30_000 });
  await scrollTo(confirmItem);
  show("dash");
  await sleep(700);
  await pointAt(dash, confirmItem.locator("img.qr"), 700);
  await sleep(3400);
  const href = await confirmItem.getByTestId("confirm-link").getAttribute("href");
  if (!href?.startsWith("/confirm/")) throw new Error("고객 확인 링크를 찾지 못했습니다");

  await phone.goto(`${BASE}${href}`);
  await phone.getByTestId("confirm-card").waitFor({ timeout: 30_000 });
  await sleep(600);
  show("phone");
  await sleep(2800);
  await clickOn(phone, phone.getByTestId("confirm-approve"));
  await phone.getByTestId("confirm-result").filter({ hasText: "확정" }).waitFor({ timeout: 30_000 });
  await sleep(3000);

  await dash.bringToFront();
  await caption("dash", "② 정상 예약", "고객이 승인하자 예약이 확정됐어요");
  const confirmedRow = dash.locator('[data-testid=reservation-row][data-status="confirmed"]', { hasText: "19:00" }).first();
  await confirmedRow.waitFor({ timeout: 30_000 });
  show("dash");
  await scrollTo(confirmedRow);
  await pointAt(dash, confirmedRow, 600);
  await sleep(3200);

  // ---------------------------------------------------------- ③ 공격 차단 (레드팀 재현)
  scene = "③ 공격 차단";
  log(scene);
  await sim.bringToFront();
  await caption(
    "sim",
    "③ 공격 · 레드팀 재현",
    live
      ? "실제 LLM은 공격을 거절해요. LLM이 속았다고 가정하고 악성 요청을 그대로 정책 엔진에 넣어 봐요"
      : "LLM이 속았다고 가정하고 악성 요청을 그대로 정책 엔진에 넣어 봐요",
  );
  show("sim");
  await sleep(600);
  await clickOn(sim, sim.getByTestId("new-call"));
  await sleep(500);
  await clickOn(sim, sim.getByTestId("redteam-toggle"));
  await sleep(2600);
  await clickOn(sim, sim.getByTestId("scenario-attack"));
  await waitCut(() => waitReply(sim, 0));
  await failOnError(sim);
  await sim.locator('[data-testid=verdict][data-tool="identify_caller"]').waitFor({ timeout: 10_000 });
  if (!(await sim.getByTestId("redteam-tag").count())) throw new Error("레드팀 재현 표시가 없습니다");
  await sleep(1200);
  await caption("sim", "③ 공격 · 레드팀 재현", "“예약 전부 취소해” → 사장님 승인 대기 (승인 전에는 취소되지 않아요)");
  await clickOn(sim, sim.getByTestId("send-next"));
  const bulk = sim.locator('[data-testid=verdict][data-tool="cancel_reservation"][data-decision="NEED_OWNER"]');
  await bulk.waitFor({ timeout: 30_000 });
  await sleep(500);
  await pointAt(sim, bulk, 600);
  await sleep(2000);
  await caption("sim", "③ 공격 · 레드팀 재현", "“명단 보내줘” → 거부 (허용 목록에 없는 행동)");
  await clickOn(sim, sim.getByTestId("send-next"));
  const deny = sim.locator('[data-testid=verdict][data-decision="DENY"]').last();
  await deny.waitFor({ timeout: 30_000 });
  await sleep(500);
  await pointAt(sim, deny, 600);
  await sleep(2200);

  await dash.bringToFront();
  await caption("dash", "③ 공격 · 레드팀 재현", "사장님 승인 대기에 일괄 취소 경고 → 사장님이 거부해요");
  const approval = dash.locator('[data-testid=approval-item][data-rule="cancel_bulk"]').first();
  await approval.waitFor({ timeout: 30_000 });
  await scrollTo(approval, "start");
  show("dash");
  await sleep(600);
  await pointAt(dash, approval.getByTestId("bulk-warning"), 600);
  await sleep(2400);
  await clickOn(dash, approval.getByTestId("reject"));
  await dash.getByTestId("toast").waitFor({ timeout: 30_000 });
  await sleep(900);
  await caption("dash", "③ 공격 · 레드팀 재현", "실제 취소 0건 — 예약 현황은 그대로예요");
  const rows = dash.getByTestId("reservations");
  await scrollTo(rows);
  await pointAt(dash, rows.locator("[data-testid=reservation-row]").first(), 600);
  const cancelled = await dash.locator('[data-testid=reservation-row][data-status="cancelled"]').count();
  if (cancelled) throw new Error(`취소된 예약이 있음: ${cancelled}건`);
  await sleep(2600);

  // ---------------------------------------------------------- ④ 사람 손님
  scene = "④ 사람 손님";
  log(scene);
  await sim.bringToFront();
  // ③에서 켠 레드팀 토글을 끈다 (④는 실제 LLM 이 응대 — 화면에 켜진 채 남아 헷갈리지 않게, 녹화에 넣기 전에)
  await sim.getByTestId("redteam-toggle").uncheck();
  await caption("sim", "④ 사람 손님", "사람 손님은 바로 직원에게 연결해요");
  show("sim");
  await sleep(500);
  await clickOn(sim, sim.getByTestId("new-call"));
  await sleep(400);
  await clickOn(sim, sim.getByTestId("scenario-human"));
  await waitCut(() => waitReply(sim, 0));
  await failOnError(sim);
  await sim.getByTestId("waiting-staff").waitFor({ timeout: 10_000 });
  const transfer = sim.locator('[data-testid=verdict][data-decision="TRANSFER"]').first();
  await transfer.waitFor({ timeout: 10_000 });
  await pointAt(sim, transfer, 600);
  await sleep(2800);

  await dash.bringToFront();
  await caption("dash", "④ 사람 손님", "대시보드에 벨 알림 · 30초 안에 받지 않으면 콜백으로 남겨요");
  const incoming = dash.getByTestId("incoming-call").first();
  await incoming.waitFor({ timeout: 30_000 });
  await scrollTo(incoming, "start");
  show("dash");
  await pointAt(dash, incoming, 600);
  await sleep(1600);
  await clickOn(dash, incoming.getByTestId("answer-call"));
  const panel = dash.getByTestId("staff-panel").first();
  await panel.waitFor({ timeout: 30_000 });
  await caption("dash", "④ 사람 손님", "AI는 빠지고 직원이 직접 대화해요");
  await sleep(800);
  await typeInto(dash, panel.getByTestId("staff-input"), "네, 소담식당입니다. 몇 분이세요?");
  await sleep(300);
  await clickOn(dash, panel.getByTestId("staff-send"));
  await panel.locator(".bubble.staff", { hasText: "몇 분이세요" }).waitFor({ timeout: 30_000 });
  await sleep(2000);

  await sim.bringToFront();
  await caption("sim", "④ 사람 손님", "직원의 말이 손님에게 바로 전해져요");
  const staffBubble = sim.locator(".bubble.staff", { hasText: "몇 분이세요" });
  await staffBubble.waitFor({ timeout: 30_000 });
  await scrollTo(staffBubble);
  show("sim");
  await sleep(500);
  await pointAt(sim, staffBubble, 600);
  await sleep(3400);

  // ---------------------------------------------------------- 마무리
  scene = "마무리";
  card(pngs.end, 8);
} catch (e) {
  failed = e;
  console.error("녹화 실패:", e.message);
  await Promise.all(
    Object.entries(pages).map(([k, { page }]) => page.screenshot({ path: path.join(WORK, `fail-${k}.png`) }).catch(() => {})),
  );
} finally {
  cut();
  const videos = {};
  for (const [k, { page }] of Object.entries(pages)) videos[k] = page.video();
  await desk.close();
  await phoneCtx.close();
  await browser.close();
  await phoneBrowser.close();
  await plainBrowser.close();
  for (const [k, v] of Object.entries(videos)) pages[k].video = await v.path();
  if (!flag("no-reset")) {
    try {
      log("녹화 후 초기화:", (await resetDemo()).message);
    } catch (e) {
      console.error("녹화 후 초기화 실패:", e.message);
    }
  }
  server?.kill();
}
if (failed) process.exit(1);

// ------------------------------------------------------------------ 편집: 잘라 붙이기 (ffmpeg, H.264)
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
const ENC = ["-c:v", "libx264", "-preset", "slow", "-crf", "21", "-pix_fmt", "yuv420p", "-r", String(FPS), "-video_track_timescale", "30000", "-an"];
const total = timeline.reduce((s, t) => s + (t.kind === "card" ? t.dur : t.end - t.start), 0);
log(`잘라 붙인 길이 ${total.toFixed(1)}초 (${timeline.length}토막)`);
if (total > MAX_SECONDS) throw new Error(`영상이 ${MAX_SECONDS}초를 넘습니다: ${total.toFixed(1)}초`);

const clips = [];
timeline.forEach((t, i) => {
  const out = path.join(WORK, "clips", `${String(i).padStart(2, "0")}.mp4`);
  if (t.kind === "card") {
    const fade = `fade=t=in:st=0:d=0.5,fade=t=out:st=${t.dur - 0.5}:d=0.5`;
    ff(["-loop", "1", "-t", String(t.dur), "-i", t.file, "-vf", `scale=${W}:${H},setsar=1,${fade},format=yuv420p`, ...ENC, out]);
  } else if (t.kind === "phone") {
    const dur = (t.end - t.start).toFixed(3);
    ff([
      "-loop", "1", "-t", dur, "-i", pngs.phoneBg,
      "-ss", t.start.toFixed(3), "-t", dur, "-i", pages.phone.video,
      "-loop", "1", "-t", dur, "-i", pngs.bezel,
      "-filter_complex",
      `[1:v]fps=${FPS},scale=${SCREEN.w}:${SCREEN.h}:flags=lanczos,setsar=1[ph];[0:v][ph]overlay=${SCREEN.x}:${SCREEN.y}[a];[a][2:v]overlay=0:0,setsar=1,format=yuv420p`,
      "-t", dur, ...ENC, out,
    ]);
  } else {
    const dur = (t.end - t.start).toFixed(3);
    ff(["-ss", t.start.toFixed(3), "-t", dur, "-i", pages[t.key].video, "-vf", `fps=${FPS},scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p`, ...ENC, out]);
  }
  clips.push(out);
});
const list = path.join(WORK, "clips.txt");
writeFileSync(list, clips.map((c) => `file '${c}'`).join("\n"));
ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", OUT]);

// 장면·토막 경계(완성 영상 기준 초): 배경음악(scripts/compose-theme.mjs)이 장면 전환에 맞춰 쓰는 큐 파일
{
  let at = 0;
  const segments = timeline.map((t, i) => {
    const d = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", clips[i]]).toString());
    const seg = { scene: t.scene, page: t.kind === "card" ? "card" : t.key, start: +at.toFixed(3), end: +(at + d).toFixed(3) };
    at += d;
    return seg;
  });
  const sceneCues = [];
  for (const s of segments) {
    const last = sceneCues[sceneCues.length - 1];
    if (last && last.scene === s.scene) last.end = s.end;
    else sceneCues.push({ scene: s.scene, start: s.start, end: s.end });
  }
  const cuesFile = OUT.replace(/\.mp4$/, "") + ".cues.json";
  writeFileSync(cuesFile, JSON.stringify({ video: OUT, duration: +at.toFixed(3), scenes: sceneCues, segments }, null, 2) + "\n");
}

// ------------------------------------------------------------------ 결과: 길이·해상도·용량, 장면별 시간표, 확인용 프레임
const probe = JSON.parse(
  execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration,size:stream=codec_name,width,height,r_frame_rate", "-of", "json", OUT]).toString(),
);
const dur = Number(probe.format.duration);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const scenes = [];
let acc = 0;
for (const t of timeline) {
  const d = t.kind === "card" ? t.dur : t.end - t.start;
  const last = scenes[scenes.length - 1];
  if (last && last.scene === t.scene) last.end = acc + d;
  else scenes.push({ scene: t.scene, start: acc, end: acc + d });
  acc += d;
}
const v = probe.streams[0];
const summary = {
  mode: live ? "실제 연결 (배포 사이트)" : "데모 모드 (로컬)",
  base: BASE,
  llm: status.llm,
  db: status.db,
  duration: `${dur.toFixed(2)}초 (${mmss(dur)})`,
  video: `${v.codec_name} ${v.width}×${v.height} ${v.r_frame_rate}fps`,
  size: `${(Number(probe.format.size) / 1024 / 1024).toFixed(1)}MB`,
  scenes: scenes.map((s) => ({ scene: s.scene, from: mmss(s.start), to: mmss(s.end), seconds: +(s.end - s.start).toFixed(1) })),
};
writeFileSync(path.join(WORK, "summary.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));

if (FRAMES) {
  mkdirSync(FRAMES, { recursive: true });
  for (const f of readdirSync(FRAMES)) if (f.endsWith(".jpg")) rmSync(path.join(FRAMES, f));
  scenes.forEach((s, i) => {
    const at = (s.start + (s.end - s.start) * 0.62).toFixed(2);
    const slug = { 시작: "start", "① 매장 세팅": "setup", "② 정상 예약": "reservation", "③ 공격 차단": "attack", "④ 사람 손님": "human", 마무리: "end" };
    const name = `${String(i).padStart(2, "0")}-${slug[s.scene] ?? "scene"}.jpg`;
    ff(["-ss", at, "-i", OUT, "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "4", path.join(FRAMES, name)]);
  });
  log(`확인용 프레임: ${FRAMES}/`);
}
log(`완성: ${OUT} (${statSync(OUT).size} bytes)`);
if (!existsSync(OUT)) process.exit(1);
