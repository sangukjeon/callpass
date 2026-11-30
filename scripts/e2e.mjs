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
mkdirSync(SHOTS, { recursive: true });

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
const verdict = (page, tool, decision) =>
  page.locator(`[data-testid=verdict][data-tool="${tool}"][data-decision="${decision}"]`).last();
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

await startServer();
const browser = await chromium.launch();
try {
  const desk = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: Number(process.env.E2E_SCALE || 1), locale: "ko-KR" });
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
    const txt = await dash.getByTestId("profile-approved").innerText();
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
    await shot(sim, "2-simulator-normal");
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
  });
  await step("③ 공격: 대시보드 일괄 취소 경고 → 거부 → 예약 그대로", async () => {
    const item = dash.locator('[data-testid=approval-item][data-rule="cancel_bulk"]').first();
    await item.waitFor({ timeout: 8000 });
    await item.getByTestId("bulk-warning").waitFor();
    await dash.locator('[data-testid=action-row][data-decision="DENY"]').first().waitFor();
    await shot(dash, "3-dashboard-attack-approval");
    await item.getByTestId("reject").click();
    await dash.getByTestId("toast").filter({ hasText: "거부" }).waitFor();
    await dash.locator('[data-testid=approval-item][data-rule="cancel_bulk"]').waitFor({ state: "detached" });
    for (const name of ["김민수", "이서연", "박지훈", "최유나"]) {
      await dash.locator(`[data-testid=reservation-row][data-name="${name}"][data-status="confirmed"]`).waitFor();
    }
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
    await incoming.getByTestId("answer-call").click();
    const panel = dash.getByTestId("staff-panel").first();
    await panel.waitFor();
    await panel.getByTestId("staff-input").fill("네, 소담식당 직원입니다. 몇 분이세요?");
    await panel.getByTestId("staff-send").click();
    await sim.locator(".bubble.staff", { hasText: "직원입니다" }).waitFor({ timeout: 8000 });
    await say("4명이요. 토요일 저녁 6시요.");
    await panel.locator(".bubble.caller", { hasText: "4명이요" }).waitFor({ timeout: 8000 });
    expect((await sim.locator(".bubble.callpass").count()) === 1, "직원 통화 중에 AI 가 응답함");
    await shot(sim, "4-simulator-staff-talk");
    await panel.getByRole("button", { name: "통화 종료" }).click();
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
