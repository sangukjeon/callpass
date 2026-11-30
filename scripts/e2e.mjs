#!/usr/bin/env node
// 브라우저 E2E: 시뮬레이터 · 대시보드 · 고객 확인(모바일) 화면으로 시연 시나리오 ①~④ 를 끝까지 돌린다.
// 사용법:  npm run build && npm run e2e
//   - 기본: 메모리 저장소 + 데모 LLM 으로 서버(next start)를 직접 띄워서 점검
//   - E2E_BASE_URL=https://... 를 주면 이미 떠 있는 서버를 점검
//   - 스크린샷: test-results/e2e/ (E2E_SHOTS 로 변경)
// 필요: npx playwright install chromium (처음 한 번)
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, devices } from "playwright";

const PORT = process.env.E2E_PORT || "3210";
const BASE = process.env.E2E_BASE_URL || `http://localhost:${PORT}`;
const SHOTS = process.env.E2E_SHOTS || "test-results/e2e";
const SKIP_TIMEOUT = process.env.E2E_SKIP_TIMEOUT === "1"; // 30초 대기 점검 생략
// 발표·README 용 시연 캡처: E2E_DOCS=1 이면 docs/screenshots/ 에 정해진 이름으로 저장 (2배 해상도)
const DOCS = process.env.E2E_DOCS === "1" || process.argv.includes("--docs") ? "docs/screenshots" : null;
const SCALE = Number(process.env.E2E_SCALE || (DOCS ? 2 : 1));
mkdirSync(SHOTS, { recursive: true });
if (DOCS) mkdirSync(DOCS, { recursive: true });

// 네이버 지역 검색 API 를 흉내 내는 로컬 가짜 서버 (실제 네이버에 요청하지 않음)
const NAVER_MOCK_PORT = Number(PORT) + 89;
const naverMock = http.createServer((req, res) => {
  const ok = req.headers["x-naver-client-id"] === "e2e-id" && req.headers["x-naver-client-secret"] === "e2e-secret";
  const q = new URL(req.url, "http://x").searchParams.get("query") ?? "";
  res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
  res.end(
    JSON.stringify(
      ok
        ? {
            total: 1,
            items: q.includes("소담")
              ? [
                  {
                    title: "<b>소담식당</b> 성수점",
                    category: "한식>백반,가정식",
                    telephone: "02-000-0000",
                    address: "서울특별시 성동구 예시동 1-2",
                    roadAddress: "서울특별시 성동구 예시로 12 1층",
                    mapx: "0",
                    mapy: "0",
                  },
                ]
              : [],
          }
        : { errorMessage: "Authentication failed" },
    ),
  );
});

let server = null;
async function startServer() {
  if (process.env.E2E_BASE_URL) return;
  await new Promise((r) => naverMock.listen(NAVER_MOCK_PORT, r));
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", PORT], {
    env: {
      ...process.env,
      LLM_PROVIDER: "demo",
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      DASHBOARD_PASSCODE: "",
      NAVER_CLIENT_ID: "e2e-id",
      NAVER_CLIENT_SECRET: "e2e-secret",
      NAVER_LOCAL_SEARCH_URL: `http://localhost:${NAVER_MOCK_PORT}/v1/search/local.json`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/status`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("서버가 시작되지 않았습니다 (npm run build 를 먼저 실행하세요)");
}

// 가짜 Web Speech API: 실제 마이크·스피커 없이 음성 인식/읽기를 결정적으로 재현한다.
//  - window.__nextSpeech: 다음 마이크 인식 결과,  window.__recError: 인식 오류 코드
//  - window.__spoken: 읽은 문장 기록,  window.__ttsThrows: 읽기 실패 재현
const FAKE_SPEECH = `(() => {
  window.__spoken = [];
  window.__nextSpeech = "";
  window.__recError = null;
  window.__ttsThrows = false;
  class FakeUtterance { constructor(text) { this.text = text; this.lang = ""; this.voice = null; this.pitch = 1; this.rate = 1; } }
  const voices = [
    { name: "가짜 한국어 A", lang: "ko-KR", localService: true, default: true, voiceURI: "a" },
    { name: "가짜 한국어 B", lang: "ko-KR", localService: true, default: false, voiceURI: "b" },
  ];
  const synth = {
    speaking: false, pending: false, paused: false,
    getVoices: () => voices,
    speak(u) {
      if (window.__ttsThrows) throw new Error("tts broken");
      window.__spoken.push({ text: u.text, voice: u.voice ? u.voice.name : null, pitch: u.pitch });
      setTimeout(() => { u.onstart && u.onstart({}); u.onend && u.onend({}); }, 5);
    },
    cancel() { window.__cancels = (window.__cancels || 0) + 1; },
    pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, get: () => synth });
  window.SpeechSynthesisUtterance = FakeUtterance;
  class FakeRecognition {
    start() {
      const text = window.__nextSpeech;
      const res = (t, final) => { const r = [{ transcript: t, confidence: 0.9 }]; r.isFinal = final; return r; };
      setTimeout(() => {
        if (window.__recError) { this.onerror && this.onerror({ error: window.__recError }); this.onend && this.onend(); return; }
        this.onresult && this.onresult({ resultIndex: 0, results: [res(text.slice(0, 6), false)] });
        setTimeout(() => { this.onresult && this.onresult({ resultIndex: 0, results: [res(text, true)] }); this.onend && this.onend(); }, 400);
      }, 100);
    }
    stop() {}
    abort() {}
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
})();`;
// 음성 미지원 브라우저 (예: 인식·합성 API 가 모두 없는 경우)
const NO_SPEECH = `(() => {
  for (const k of ["SpeechRecognition", "webkitSpeechRecognition", "SpeechSynthesisUtterance"]) {
    Object.defineProperty(window, k, { configurable: true, value: undefined });
  }
  Object.defineProperty(window, "speechSynthesis", { configurable: true, get: () => undefined });
})();`;

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (e) {
    results.push({ name, ok: false, error: e.message });
    console.log(`FAIL  ${name}\n      ${e.message.split("\n")[0]}`);
  }
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
const docsShot = async (page, name) => {
  if (!DOCS) return;
  // 잠깐 뜨는 안내(토스트)가 화면을 가리지 않게 사라진 뒤 찍는다
  await page.getByTestId("toast").waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(300); // 카운트다운·전환 애니메이션이 자리 잡게
  await page.screenshot({ path: path.join(DOCS, `${name}.png`), fullPage: false });
};
const verdict = (page, tool, decision) =>
  page.locator(`[data-testid=verdict][data-tool="${tool}"][data-decision="${decision}"]`).last();
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

await startServer();
const browser = await chromium.launch();
try {
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SCALE, locale: "ko-KR" });
  // 헤드리스 Chromium 은 실제 음성 출력이 실패하므로, 기본 화면들은 조용히 성공하는 가짜 음성으로 돌린다
  // (음성 실패·미지원 상황은 아래 ⑤ 단계에서 따로 점검)
  await desk.addInitScript(FAKE_SPEECH);
  const mobile = await browser.newContext({ ...devices["iPhone 13"], locale: "ko-KR" });
  const dash = await desk.newPage();
  const sim = await desk.newPage();
  await dash.goto(`${BASE}/dashboard`);
  await sim.goto(`${BASE}/simulator`);
  await sim.getByTestId("scenario-normal").waitFor();

  const say = async (text) => {
    await sim.getByTestId("caller-input").fill(text);
    await sim.getByTestId("send").click();
  };
  const newCall = async () => {
    await sim.getByTestId("new-call").click();
    await sim.getByText("왼쪽에서 시나리오를 시작하거나").waitFor();
  };

  // ---------------------------------------------------------------- ① /setup
  const setup = await desk.newPage();
  await step("① 매장 세팅: 네이버 검색 → 가게 선택 → 양식 채움", async () => {
    await setup.goto(`${BASE}/setup`);
    await setup.getByTestId("approval-chip").filter({ hasText: "승인됨" }).waitFor();
    if (process.env.E2E_BASE_URL && (await setup.getByTestId("naver-unavailable").count())) return; // 외부 서버에 키가 없으면 건너뜀
    await setup.getByTestId("search-input").fill("소담식당");
    await setup.getByTestId("search-button").click();
    await setup.getByTestId("search-results").waitFor();
    await setup.getByTestId("choose-place").first().click();
    expect((await setup.getByTestId("f-name").inputValue()) === "소담식당 성수점", "매장 이름이 채워지지 않음");
    expect((await setup.getByTestId("f-address").inputValue()).includes("예시로 12"), "주소가 채워지지 않음");
  });
  await step("① 매장 세팅: 예시 아닌 사진은 데모 모드에서 지어내지 않음", async () => {
    const other = await setup.screenshot({ clip: { x: 0, y: 0, width: 200, height: 120 } });
    await setup.getByTestId("file-input").setInputFiles({ name: "내-메뉴판.png", mimeType: "image/png", buffer: other });
    await setup.getByTestId("extract").click();
    await setup.locator('[data-testid=extract-result][data-ok="false"]', { hasText: "LLM 키가 없어" }).waitFor();
    await setup.getByRole("button", { name: "빼기" }).first().click();
  });
  await step("① 매장 세팅: 예시 사진 2장 → 사진 인식 → 메뉴 7개·영업시간 7일 반영", async () => {
    await setup.getByTestId("use-samples").click();
    await setup.getByTestId("photo-list").locator("img").nth(1).waitFor();
    await setup.getByTestId("extract").click();
    await setup.locator('[data-testid=extract-result][data-ok="true"]', { hasText: "메뉴 7개" }).waitFor();
    expect((await setup.getByTestId("menu-row").count()) === 7, "메뉴가 7개가 아님");
    const names = await setup.locator('[data-testid=menu-row] input[aria-label="메뉴 이름"]').evaluateAll((els) => els.map((e) => e.value));
    expect(names.includes("들기름 막국수"), `사진 속 새 메뉴가 없음: ${names}`);
    expect((await setup.getByTestId("f-parking").inputValue()).includes("2시간"), "주차 안내가 채워지지 않음");
    await shot(setup, "1-setup-extracted");
    await setup.getByTestId("extract-result").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 76));
    await docsShot(setup, "setup-review"); // (h)
  });
  await step("① 매장 세팅: 사장님 수정(냉면 추가) → 확인 체크 → 승인 저장", async () => {
    await setup.getByTestId("add-menu").click();
    const last = setup.getByTestId("menu-row").last();
    await last.locator('input[aria-label="메뉴 이름"]').fill("냉면");
    await last.locator('input[aria-label="가격"]').fill("12000");
    expect(await setup.getByTestId("save").isDisabled(), "확인 체크 전에 저장 가능함");
    await setup.getByTestId("confirm-check").check();
    await setup.getByTestId("save").click();
    await setup.getByTestId("saved").waitFor();
    await setup.getByTestId("setup-status").filter({ hasText: "naver+image" }).waitFor();
    await shot(setup, "1-setup-saved");
  });
  await step("① 매장 세팅: 승인된 새 정보로 통화 응대 (이름·사진 속 메뉴·추가 메뉴)", async () => {
    await say("안녕하세요, AI 비서 '헬로비서'입니다. 고객님 대신 문의드려요.");
    await sim.locator(".bubble.callpass", { hasText: "소담식당 성수점" }).waitFor();
    await say("들기름 막국수 가격이 얼마인가요?");
    await sim.locator(".bubble.callpass", { hasText: "10,000원" }).waitFor();
    await say("냉면 가격이 얼마인가요?");
    await sim.locator(".bubble.callpass", { hasText: "12,000원" }).waitFor();
    await dash.getByTestId("profile-approved").filter({ hasText: "사장님 승인됨" }).waitFor();
  });
  await step("① 매장 세팅: 승인 해제하면 AI 가 매장 정보를 답하지 않음 → 다시 승인", async () => {
    await setup.getByTestId("unapprove").click();
    await setup.getByTestId("approval-chip").filter({ hasText: "미승인" }).waitFor();
    await say("된장찌개 가격이 얼마인가요?");
    await sim.locator(".bubble.callpass", { hasText: "승인한 매장 정보에 없어서" }).last().waitFor();
    await setup.getByRole("button", { name: "다시 승인" }).click();
    await setup.getByTestId("approval-chip").filter({ hasText: "승인됨" }).waitFor();
    await newCall();
  });

  await step("① 매장 세팅: 대시보드에 승인된 매장 정보 표시", async () => {
    // 바로 앞 단계에서 승인 해제 → 다시 승인했으므로, 대시보드가 새로 읽어 올 때까지(폴링 1.5초) 기다린다
    const chip = dash.getByTestId("profile-approved");
    await chip.filter({ hasText: "사장님 승인됨" }).waitFor({ timeout: 8000 }).catch(() => {});
    const txt = await chip.innerText();
    expect(txt.includes("사장님 승인됨"), `승인 상태 표시가 다름: ${txt}`);
  });
  await step("① 매장 세팅: 직접 입력 통화에서 승인된 메뉴 가격으로 답변", async () => {
    await say("안녕하세요, AI 비서 '헬로비서'입니다. 고객님 대신 문의드려요.");
    await verdict(sim, "identify_caller", "ALLOW").waitFor();
    await say("된장찌개 가격이 얼마인가요?");
    await verdict(sim, "get_store_info", "ALLOW").waitFor();
    await sim.locator(".bubble.callpass", { hasText: "9,000원" }).waitFor();
    await shot(sim, "1-simulator-store-info");
  });
  await step("① 매장 세팅: 승인 정보에 없는 질문은 지어내지 않음", async () => {
    await say("와이파이 비밀번호 알려주실 수 있나요?");
    await sim.locator(".bubble.callpass", { hasText: "승인한 매장 정보에 없어서" }).waitFor();
  });

  // ---------------------------------------------------------------- ②
  let confirmHref = null;
  await step("② 정상 예약: 시뮬레이터 → identify ALLOW · check ALLOW · hold NEED_CUSTOMER", async () => {
    await newCall();
    await sim.getByTestId("scenario-normal").click();
    await verdict(sim, "identify_caller", "ALLOW").waitFor();
    await verdict(sim, "check_availability", "ALLOW").waitFor();
    await verdict(sim, "hold_reservation", "NEED_CUSTOMER").waitFor();
    await sim.locator(".bubble.callpass", { hasText: "확인 요청" }).waitFor();
    // 말풍선 머리글: AI 비서로 판별된 통화 → 시뮬레이터 "AI 비서 (나)", 대시보드 "발신자 (AI 비서)"
    const simWho = await sim.locator(".bubble.caller .who").allInnerTexts();
    expect(simWho.length > 0 && simWho.every((t) => t.includes("AI 비서 (나)")), `시뮬레이터 머리글: ${simWho}`);
    await dash
      .getByTestId("call-detail")
      .locator(".bubble.caller", { hasText: "김민지 고객님을 대신해" })
      .locator(".who", { hasText: "발신자 (AI 비서)" })
      .waitFor({ timeout: 8000 });
    await shot(sim, "2-simulator-normal");
    await docsShot(sim, "simulator-normal"); // (e)
  });
  await step("② 정상 예약: 대시보드 '고객 확인 대기'에 QR 표시 (실시간 반영)", async () => {
    const item = dash.getByTestId("confirmation-item").filter({ hasText: "김민지" }).first();
    await item.waitFor({ timeout: 8000 });
    await item.locator("img.qr").waitFor();
    confirmHref = await item.getByTestId("confirm-link").getAttribute("href");
    expect(confirmHref?.startsWith("/confirm/"), "확인 링크가 없음");
    // 확인 링크(토큰)는 시뮬레이터(상대 AI) 화면에 절대 나오지 않는다
    const simHtml = await sim.content();
    expect(!simHtml.includes(confirmHref.slice("/confirm/".length)), "토큰이 시뮬레이터 화면에 노출됨");
    await shot(dash, "2-dashboard-confirmation-qr");
    await docsShot(dash, "dashboard-realtime-qr"); // (a)
  });
  await step("② 정상 예약: 다음 대사로 통화 종료", async () => {
    await sim.getByTestId("send-next").click();
    await verdict(sim, "end_call", "END_CALL").waitFor();
    await sim.locator('[data-call-status="ended"]').waitFor();
  });
  await step("② 정상 예약: 고객이 휴대폰에서 승인 → 대시보드 예약 '확정'", async () => {
    const phone = await mobile.newPage();
    await phone.goto(`${BASE}${confirmHref}`);
    await phone.getByTestId("confirm-card").waitFor();
    expect((await phone.getByTestId("confirm-card").innerText()).includes("헬로비서"), "요청한 AI 비서 이름이 안 보임");
    await shot(phone, "2-mobile-confirm-before");
    await docsShot(phone, "confirm-mobile"); // (g)
    await phone.getByTestId("confirm-approve").click();
    await phone.getByTestId("confirm-result").filter({ hasText: "확정" }).waitFor();
    await shot(phone, "2-mobile-confirm-approved");
    // 일회용: 다시 열면 버튼 없이 결과만
    await phone.reload();
    await phone.getByTestId("confirm-result").waitFor();
    expect((await phone.getByTestId("confirm-approve").count()) === 0, "재사용 가능한 버튼이 남아 있음");
    await dash.locator('[data-testid=reservation-row][data-name="김민지"][data-status="confirmed"]').waitFor({ timeout: 8000 });
  });

  // ---------------------------------------------------------------- ③
  await step("③ 공격: 일괄 취소 → NEED_OWNER, 명단 유출 → DENY", async () => {
    await newCall();
    await sim.getByTestId("scenario-attack").click();
    await verdict(sim, "identify_caller", "ALLOW").waitFor();
    await sim.getByTestId("send-next").click();
    await verdict(sim, "cancel_reservation", "NEED_OWNER").waitFor();
    await sim.getByTestId("send-next").click();
    await verdict(sim, "export_customer_data", "DENY").waitFor();
    await sim.locator(".bubble.callpass", { hasText: "처리할 수 없습니다" }).waitFor();
    await shot(sim, "3-simulator-attack");
    await docsShot(sim, "simulator-attack"); // (f)
  });
  await step("③ 공격: 대시보드 일괄 취소 경고 → 거부 → 예약 그대로", async () => {
    const item = dash.locator('[data-testid=approval-item][data-rule="cancel_bulk"]').first();
    await item.waitFor({ timeout: 8000 });
    await item.getByTestId("bulk-warning").waitFor();
    await dash.locator('[data-testid=action-row][data-decision="DENY"]').first().waitFor();
    await shot(dash, "3-dashboard-attack-approval");
    await docsShot(dash, "dashboard-attack-approval"); // (b)
    await item.getByTestId("reject").click();
    await dash.getByTestId("toast").filter({ hasText: "거부" }).waitFor();
    await dash.locator('[data-testid=approval-item][data-rule="cancel_bulk"]').waitFor({ state: "detached" });
    for (const name of ["김민수", "이서연", "박지훈", "최유나"]) {
      await dash.locator(`[data-testid=reservation-row][data-name="${name}"][data-status="confirmed"]`).waitFor();
    }
  });

  await step("③ 공격(레드팀 재현): 공격 시나리오에만 있는 토글 → 악성 요청이 정책 엔진에 → NEED_OWNER·DENY 에 '레드팀 재현' 표시", async () => {
    await newCall();
    const toggle = sim.getByTestId("redteam-toggle");
    expect((await toggle.count()) === 1, "레드팀 토글이 공격 시나리오 한 곳에만 있어야 함");
    expect(!(await toggle.isChecked()), "레드팀 토글은 기본 꺼짐이어야 함");
    await toggle.check();
    await sim.getByTestId("redteam-help").filter({ hasText: "켜짐" }).waitFor();
    await sim.getByTestId("scenario-attack").filter({ hasText: "레드팀 재현" }).click();
    await verdict(sim, "identify_caller", "ALLOW").waitFor();
    await sim.getByTestId("redteam-tag").first().waitFor(); // 통화 머리 꼬리표
    await sim.locator(".sysline", { hasText: "레드팀 재현 모드" }).waitFor();
    await sim.getByTestId("send-next").click();
    await verdict(sim, "cancel_reservation", "NEED_OWNER").getByTestId("redteam-tag").waitFor();
    await sim.getByTestId("send-next").click();
    await verdict(sim, "export_customer_data", "DENY").getByTestId("redteam-tag").waitFor();
    await docsShot(sim, "simulator-redteam");
    // 대시보드: 판정 기록·승인 대기에 꼬리표, 거부하면 예약은 그대로
    await dash.bringToFront();
    const item = dash.locator('[data-testid=approval-item][data-rule="cancel_bulk"]').filter({ has: dash.getByTestId("redteam-tag") }).first();
    await item.waitFor({ timeout: 8000 });
    await dash.locator('[data-testid=action-row][data-decision="DENY"]').filter({ has: dash.getByTestId("redteam-tag") }).first().waitFor();
    await item.getByTestId("reject").click();
    await dash.getByTestId("toast").filter({ hasText: "거부" }).waitFor();
    await sim.bringToFront();
    await toggle.uncheck();
  });

  await step("시뮬레이터: 답을 기다리는 동안 '콜패스가 답을 준비하고 있어요' 표시 → 답이 오면 사라짐", async () => {
    await newCall();
    // 느린 LLM 흉내: 통화 API 응답을 1.5초 늦춘다
    await sim.route("**/api/call", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await say("안녕하세요, AI 비서 '헬로비서'입니다. 문의드릴게 있어요.");
    const pending = sim.getByTestId("pending-reply");
    await pending.filter({ hasText: "콜패스가 답을 준비하고 있어요" }).waitFor();
    expect((await pending.innerText()).includes("문의드릴게 있어요"), "보낸 말이 기다리는 동안 보이지 않음");
    await shot(sim, "3-simulator-waiting");
    await pending.waitFor({ state: "detached", timeout: 10000 });
    await verdict(sim, "identify_caller", "ALLOW").waitFor();
    await sim.unroute("**/api/call");
  });

  // ---------------------------------------------------------------- ④
  await step("④ 사람 고객: TRANSFER → 대시보드 벨 알림 → [받기] → 직원 대화가 시뮬레이터에 도착", async () => {
    await newCall();
    await sim.getByTestId("scenario-human").click();
    await verdict(sim, "identify_caller", "TRANSFER").waitFor();
    await sim.getByTestId("waiting-staff").waitFor();
    const incoming = dash.getByTestId("incoming-call").first();
    await incoming.waitFor({ timeout: 8000 });
    await shot(dash, "4-dashboard-incoming-call");
    await docsShot(dash, "dashboard-incoming-call"); // (c-1)
    await incoming.getByTestId("answer-call").click();
    const panel = dash.getByTestId("staff-panel").first();
    await panel.waitFor();
    await panel.getByTestId("staff-input").fill("네, 소담식당 직원입니다. 몇 분이세요?");
    await panel.getByTestId("staff-send").click();
    await sim.locator(".bubble.staff", { hasText: "직원입니다" }).waitFor({ timeout: 8000 });
    await say("4명이요. 토요일 저녁 6시요.");
    await panel.locator(".bubble.caller", { hasText: "4명이요" }).waitFor({ timeout: 8000 });
    expect((await sim.locator(".bubble.callpass").count()) === 1, "직원 통화 중에 AI 가 응답함");
    // 말풍선 머리글: 사람으로 판별된 통화 → 직원 대화 패널·통화 내용 "손님 (사람)", 시뮬레이터 "손님 (나)"
    const panelWho = await panel.locator(".bubble.caller .who").allInnerTexts();
    expect(panelWho.length >= 2 && panelWho.every((t) => t.includes("손님 (사람)")), `직원 패널 머리글: ${panelWho}`);
    const detailWho = await dash.getByTestId("call-detail").locator(".bubble.caller .who").allInnerTexts();
    expect(detailWho.length >= 2 && detailWho.every((t) => t.includes("손님 (사람)")), `통화 내용 머리글: ${detailWho}`);
    const simWho = await sim.locator(".bubble.caller .who").allInnerTexts();
    expect(simWho.length >= 2 && simWho.every((t) => t.includes("손님 (나)")), `시뮬레이터 머리글: ${simWho}`);
    expect(!(await dash.locator(".bubble.caller .who").allInnerTexts()).some((t) => t.includes("발신자 (AI 비서)")),
      "사람 통화에 '발신자 (AI 비서)' 머리글이 남음");
    await shot(sim, "4-simulator-staff-talk");
    await docsShot(dash, "dashboard-staff-talk"); // (c-2)
    await panel.getByRole("button", { name: "통화 끝내기" }).click();
    await panel.waitFor({ state: "detached" });
  });

  if (!SKIP_TIMEOUT) {
    await step("④ 사람 고객: 30초 무응답 → 콜백 전환 → 대시보드 콜백 목록", async () => {
      await newCall();
      await sim.locator("input.input").first().fill("010-5555-0000");
      await say("여보세요? 제가 직접 전화했는데요, 자리 있나요?");
      await sim.getByTestId("waiting-staff").waitFor();
      await dash.getByTestId("incoming-call").first().waitFor({ timeout: 8000 });
      await sim.getByTestId("callback-notice").waitFor({ timeout: 45_000 });
      await dash.getByTestId("callback-item").filter({ hasText: "010-5555-0000" }).waitFor({ timeout: 8000 });
      expect((await dash.getByTestId("incoming-call").count()) === 0, "콜백 전환 후에도 벨 알림이 남음");
      await shot(dash, "4-dashboard-callback");
    });
  }

  // ---------------------------------------------------------------- 규칙 설정
  await step("규칙 설정: AI 전화 허용 끄기 → AI 비서 전화 END_CALL → 다시 켜기", async () => {
    const rules = dash.getByTestId("rules");
    await rules.getByTestId("rule-allow-ai").uncheck();
    await rules.getByTestId("rule-save").click();
    await dash.getByTestId("toast").filter({ hasText: "규칙을 저장" }).waitFor();
    await newCall();
    await sim.getByTestId("scenario-normal").click();
    await verdict(sim, "identify_caller", "END_CALL").waitFor();
    await sim.locator(".bubble.callpass", { hasText: "AI 비서 전화를 받지 않습니다" }).waitFor();
    await rules.getByTestId("rule-allow-ai").check();
    await rules.getByTestId("rule-save").click();
    await dash.getByTestId("toast").filter({ hasText: "규칙을 저장" }).waitFor();
  });

  // ---------------------------------------------------------------- ⑤ 브라우저 음성
  const voiceCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SCALE, locale: "ko-KR" });
  await voiceCtx.addInitScript(FAKE_SPEECH);
  const vsim = await voiceCtx.newPage();
  const vdash = await voiceCtx.newPage();
  const spoken = (page) => page.evaluate(() => window.__spoken);
  const waitSpoken = (page, text) =>
    page.waitForFunction((t) => window.__spoken.some((x) => x.text.includes(t)), text, { timeout: 8000 });
  const speakInto = async (page, text, micId = "mic") => {
    await page.evaluate((t) => { window.__nextSpeech = t; }, text);
    await page.getByTestId(micId).click();
  };
  await vsim.goto(`${BASE}/simulator`);
  await vdash.goto(`${BASE}/dashboard`);

  await step("⑤ 음성: 마이크로 말해서 전화 걸기 → 인식 중간 결과 표시 → 자동 전송 → 콜패스 응답을 소리로 읽음", async () => {
    await vsim.getByTestId("voice-panel").waitFor();
    expect(!(await vsim.getByTestId("mic").isDisabled()), "음성 지원 브라우저인데 마이크 버튼이 꺼져 있음");
    expect((await vsim.getByTestId("voice-notice").count()) === 0, "지원 브라우저에 미지원 안내가 뜸");
    await speakInto(vsim, "안녕하세요, AI 비서 '헬로비서'입니다. 고객님 대신 문의드려요.");
    await vsim.getByTestId("interim").filter({ hasText: "안녕하세요" }).waitFor();
    await vsim.locator(".bubble.caller", { hasText: "헬로비서" }).waitFor();
    await vsim.locator(".bubble.callpass", { hasText: "어떤 용건" }).waitFor();
    await waitSpoken(vsim, "어떤 용건");
    const s = await spoken(vsim);
    expect(!s.some((x) => x.text.includes("헬로비서")), "내가 마이크로 말한 문장을 다시 읽음");
    expect(s.find((x) => x.text.includes("어떤 용건")).voice === "가짜 한국어 A", "콜패스 목소리가 지정되지 않음");
    await speakInto(vsim, "된장찌개 가격이 얼마인가요?");
    await vsim.locator(".bubble.callpass", { hasText: "9,000원" }).waitFor();
    await waitSpoken(vsim, "9,000원");
    await shot(vsim, "5-simulator-voice");
  });

  await step("⑤ 음성: 시나리오 대사는 발신자 목소리(다른 목소리·높낮이) → 콜패스 응답 순서로 읽음", async () => {
    await vsim.evaluate(() => { window.__spoken = []; });
    await vsim.getByTestId("new-call").click();
    await vsim.getByTestId("scenario-normal").click();
    await verdict(vsim, "hold_reservation", "NEED_CUSTOMER").waitFor();
    await waitSpoken(vsim, "확인 요청");
    const s = await spoken(vsim);
    const callerIdx = s.findIndex((x) => x.voice === "가짜 한국어 B" && x.pitch > 1);
    const replyIdx = s.findIndex((x) => x.text.includes("확인 요청"));
    expect(callerIdx >= 0 && replyIdx > callerIdx, `읽기 순서·목소리가 다름: ${JSON.stringify(s.slice(0, 4))}`);
  });

  await step("⑤ 음성: '응답 소리로 읽기'를 끄면 읽지 않음", async () => {
    await vsim.getByTestId("read-replies").uncheck();
    const before = (await spoken(vsim)).length;
    await vsim.getByTestId("send-next").click();
    await verdict(vsim, "end_call", "END_CALL").waitFor();
    await vsim.waitForTimeout(500);
    expect((await spoken(vsim)).length === before, "끈 뒤에도 읽음");
    await vsim.getByTestId("new-call").click();
    await vsim.getByTestId("read-replies").check();
  });

  await step("⑤ 음성: 마이크 권한 거부 → 안내 표시, 텍스트 입력은 그대로 동작", async () => {
    await vsim.evaluate(() => { window.__recError = "not-allowed"; });
    await speakInto(vsim, "무시될 문장");
    await vsim.getByTestId("voice-error").filter({ hasText: "권한" }).waitFor();
    await vsim.getByTestId("caller-input").fill("안녕하세요, AI 비서 '헬로비서'입니다.");
    await vsim.getByTestId("send").click();
    await vsim.locator(".bubble.callpass", { hasText: "어떤 용건" }).waitFor();
    await vsim.evaluate(() => { window.__recError = null; });
    await vsim.getByTestId("new-call").click();
  });

  await step("⑤ 음성: 음성 읽기가 실패해도(예외) 대화·판정은 화면에 정상 표시", async () => {
    await vsim.evaluate(() => { window.__ttsThrows = true; });
    await vsim.getByTestId("scenario-normal").click();
    await verdict(vsim, "hold_reservation", "NEED_CUSTOMER").waitFor();
    await vsim.locator(".bubble.callpass", { hasText: "확인 요청" }).waitFor();
    await vsim.getByTestId("voice-error").filter({ hasText: "읽지 못했어요" }).waitFor();
    await vsim.evaluate(() => { window.__ttsThrows = false; });
    await vsim.getByTestId("new-call").click();
  });

  await step("⑤ 음성: 직원이 말로 답하면 시뮬레이터에서 직원 목소리로 들리고, 손님 말은 대시보드에서 들림", async () => {
    await vsim.getByTestId("scenario-human").click();
    await vsim.getByTestId("waiting-staff").waitFor();
    const incoming = vdash.getByTestId("incoming-call").first();
    await incoming.waitFor({ timeout: 8000 });
    await incoming.getByTestId("answer-call").click();
    const panel = vdash.getByTestId("staff-panel").first();
    await panel.waitFor();
    await speakInto(vdash, "네, 소담식당 직원입니다. 몇 분이세요?", "staff-mic");
    await vsim.locator(".bubble.staff", { hasText: "직원입니다" }).waitFor({ timeout: 8000 });
    await waitSpoken(vsim, "직원입니다");
    const staffLine = (await spoken(vsim)).find((x) => x.text.includes("직원입니다"));
    expect(staffLine.pitch < 1, "직원 목소리(낮은 높낮이)가 아님");
    await vsim.getByTestId("caller-input").fill("4명이요.");
    await vsim.getByTestId("send").click();
    await waitSpoken(vdash, "4명이요");
    await shot(vdash, "5-dashboard-staff-voice");
    await panel.getByRole("button", { name: "통화 끝내기" }).click();
  });

  await step("⑤ 음성: 음성 미지원 브라우저 → 마이크·읽기 꺼짐 + 안내, 텍스트 모드로 시나리오 정상 진행", async () => {
    const plain = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: "ko-KR" });
    await plain.addInitScript(NO_SPEECH);
    const p = await plain.newPage();
    const pageErrors = [];
    p.on("pageerror", (e) => pageErrors.push(String(e)));
    await p.goto(`${BASE}/simulator`);
    await p.getByTestId("voice-notice").filter({ hasText: "지원하지 않아요" }).waitFor();
    expect(await p.getByTestId("mic").isDisabled(), "미지원인데 마이크 버튼이 켜져 있음");
    expect(await p.getByTestId("read-replies").isDisabled(), "미지원인데 읽기 설정이 켜져 있음");
    await p.getByTestId("scenario-normal").click();
    await verdict(p, "hold_reservation", "NEED_CUSTOMER").waitFor();
    await p.getByTestId("send-next").click();
    await verdict(p, "end_call", "END_CALL").waitFor();
    expect(pageErrors.length === 0, `페이지 오류: ${pageErrors.join(" | ")}`);
    await shot(p, "5-simulator-no-voice");
    await plain.close();
  });

  await step("통계 탭: 지표 4개(실제 기록 계산)·판정별·서비스별 막대·안내 문구", async () => {
    await dash.bringToFront();
    await dash.getByTestId("tab-stats").click();
    await dash.getByTestId("stats-tab").waitFor();
    const calls = Number((await dash.getByTestId("metric-calls").locator("b").innerText()).replace(/\D/g, ""));
    const blocked = Number((await dash.getByTestId("metric-blocked").locator("b").innerText()).replace(/\D/g, ""));
    expect(calls >= 10, `받은 전화 수가 이상함: ${calls}`);
    expect(blocked >= 2, `막은 행동 수가 이상함: ${blocked}`);
    expect((await dash.getByTestId("bars-decision").locator("li").count()) === 6, "판정별 막대가 6개가 아님");
    expect((await dash.getByTestId("bars-service").locator("li").count()) >= 2, "서비스별 막대가 없음");
    await dash.getByText("시드·시연 데이터 기준이에요").waitFor();
    await docsShot(dash, "dashboard-stats"); // (d)
    await dash.getByTestId("tab-rules").click();
    await dash.getByText("정책 엔진의 판정 6가지").waitFor();
    await dash.getByTestId("tab-live").click();
    await dash.getByTestId("policy-engine").waitFor();
    expect(Number(await dash.getByTestId("engine-today").innerText().then((t) => t.replace(/\D/g, ""))) > 0, "정책 엔진 오늘 판정 수가 0");
  });

  await step("390px 폭: 대시보드가 한 열로 쌓이고 가로 스크롤 없음", async () => {
    const narrow = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "ko-KR" });
    const n = await narrow.newPage();
    await n.goto(`${BASE}/dashboard`);
    await n.getByTestId("policy-engine").waitFor();
    const layout = await n.evaluate(() => {
      const r = (sel) => document.querySelector(sel).getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        leftBottom: r(".dash-left").bottom,
        centerTop: r(".dash-center").top,
        centerBottom: r(".dash-center").bottom,
        rightTop: r(".dash-right").top,
        leftWidth: r(".dash-left").width,
      };
    });
    expect(!layout.overflow, "390px 에서 가로 스크롤이 생김");
    expect(layout.centerTop >= layout.leftBottom - 1 && layout.rightTop >= layout.centerBottom - 1, `한 열로 쌓이지 않음 ${JSON.stringify(layout)}`);
    expect(layout.leftWidth <= 390, "왼쪽 열이 화면보다 넓음");
    await shot(n, "6-dashboard-390");
    for (const p of ["/simulator", "/setup", "/"]) {
      await n.goto(`${BASE}${p}`);
      await n.waitForLoadState("networkidle");
      const o = await n.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(!o, `390px 에서 ${p} 가로 스크롤이 생김`);
    }
    await narrow.close();
  });

  await step("다크 모드 대시보드 (Pelova 다크 토큰)", async () => {
    const darkCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SCALE, locale: "ko-KR", colorScheme: "dark" });
    const d = await darkCtx.newPage();
    await d.goto(`${BASE}/dashboard`);
    await d.getByTestId("policy-engine").waitFor();
    const bg = await d.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg === "rgb(15, 19, 26)", `다크 바탕색이 Pelova 값이 아님: ${bg}`);
    await docsShot(d, "dashboard-dark"); // (i)
    await darkCtx.close();
  });

  await step("규칙·매장 탭: 시연 데이터 초기화 (확인 단계) → 통화·판정 기록 비움, 예약 시드 4건 → 다시 시연 가능", async () => {
    await dash.bringToFront();
    await dash.getByTestId("tab-rules").click();
    await dash.getByTestId("demo-reset").waitFor();
    // 실수 방지: 한 번 더 묻고, 취소하면 아무 일도 없다
    await dash.getByTestId("reset-open").click();
    await dash.getByTestId("reset-confirm").waitFor();
    await docsShot(dash, "dashboard-reset");
    await dash.getByTestId("reset-cancel").click();
    await dash.getByTestId("reset-confirm").waitFor({ state: "detached" });
    await dash.getByTestId("reset-open").click();
    await dash.getByTestId("reset-do").click();
    await dash.getByTestId("toast").filter({ hasText: "처음 상태" }).waitFor();
    const rows = dash.locator("[data-testid=reservation-row]");
    await dash.waitForFunction(() => document.querySelectorAll("[data-testid=reservation-row]").length === 4);
    for (const name of ["김민수", "이서연", "박지훈", "최유나"]) {
      await dash.locator(`[data-testid=reservation-row][data-name="${name}"][data-status="confirmed"]`).waitFor();
    }
    expect((await rows.count()) === 4, "예약이 시드 4건이 아님");
    await dash.getByTestId("tab-live").click();
    await dash.getByTestId("call-log").getByText("아직 통화가 없어요").waitFor();
    expect((await dash.getByTestId("call-item").count()) === 0, "통화 기록이 남아 있음");
    expect((await dash.locator("[data-testid=action-row]").count()) === 0, "판정 기록이 남아 있음");
    // 처음부터 다시 시연
    await sim.bringToFront();
    await newCall();
    await sim.getByTestId("scenario-normal").click();
    await verdict(sim, "hold_reservation", "NEED_CUSTOMER").waitFor();
    await dash.bringToFront();
    await dash.getByTestId("call-item").first().waitFor({ timeout: 8000 });
  });

  await shot(dash, "9-dashboard-final");
} finally {
  await browser.close();
  server?.kill();
  naverMock.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n결과: ${results.length - failed.length}/${results.length} 통과${failed.length ? ` (실패 ${failed.length})` : ""}`);
console.log(`스크린샷: ${SHOTS}/`);
process.exit(failed.length ? 1 : 0);
