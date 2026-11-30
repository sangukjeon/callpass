// 시연 데이터 초기화: 통화·판정 기록·고객 확인·콜백을 지우고, 예약·매장 정보·규칙을 시드로 되돌린다.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryRepo, resetMemoryRepo } from "@/lib/db/memory";
import { buildSeed, DEMO_STORE_ID } from "@/lib/db/seed";
import { getCallState, handleCallerMessage } from "@/lib/call-engine";
import { DemoProvider } from "@/lib/demo-agent";
import { RESET_CONFIRM, resetDemoData, updateRules } from "@/lib/owner";
import { setApproval } from "@/lib/setup";
import { buildScenarios } from "@/lib/scenarios";
import { advanceClock, kstDate, setClock } from "@/lib/time";
import { PASSCODE_HEADER } from "@/lib/http";
import { POST as resetRoute } from "@/app/api/dashboard/reset/route";

const repo = memoryRepo;
const deps = { repo, provider: new DemoProvider() };

beforeEach(() => {
  setClock(new Date("2026-11-30T00:00:00Z"));
  resetMemoryRepo();
});
afterEach(() => {
  setClock(null);
  delete process.env.DASHBOARD_PASSCODE;
});

/** 시연을 한 번 돌린 상태: 예약(고객 확인 대기)·공격(사장님 승인 대기)·사람 손님(콜백)·규칙 변경·매장 정보 승인 해제 */
async function playDemo() {
  const scenarios = buildScenarios(kstDate(), buildSeed(kstDate()).profiles[0].hours);
  const ids: string[] = [];
  for (const s of scenarios) {
    let callId: string | undefined;
    for (const text of s.messages) {
      const t = await handleCallerMessage({ text, callId, storeId: DEMO_STORE_ID, callerNumber: s.callerNumber }, deps);
      callId = t.call.id;
    }
    ids.push(callId as string);
  }
  advanceClock(31_000);
  for (const id of ids) await getCallState(id, { repo }); // 사람 손님 통화: 30초 무응답 → 콜백
  await updateRules(DEMO_STORE_ID, { allow_ai_calls: false, group_threshold: 3, max_turns: 5 }, { repo });
  await setApproval(DEMO_STORE_ID, false, { repo });
}

describe("시연 데이터 초기화", () => {
  it("기록을 지우고 예약·매장 정보·규칙을 시드로 되돌린다", async () => {
    await playDemo();
    expect((await repo.listCalls(DEMO_STORE_ID)).length).toBeGreaterThan(0);
    expect((await repo.listConfirmations(DEMO_STORE_ID)).length).toBeGreaterThan(0);
    expect((await repo.listCalls(DEMO_STORE_ID)).some((c) => c.callback)).toBe(true);
    const callsBefore = (await repo.listCalls(DEMO_STORE_ID)).length;

    const deleted = await resetDemoData(DEMO_STORE_ID, RESET_CONFIRM, { repo });
    expect(deleted.calls).toBe(callsBefore);
    expect(deleted.actions).toBeGreaterThan(0);
    expect(deleted.confirmations).toBeGreaterThan(0);
    expect(deleted.reservations).toBeGreaterThan(4); // 시드 4건 + 시연 중 생긴 예약

    // 통화(콜백 포함)·판정 기록·고객 확인 없음
    expect(await repo.listCalls(DEMO_STORE_ID)).toHaveLength(0);
    expect(await repo.listActions(DEMO_STORE_ID)).toHaveLength(0);
    expect(await repo.listConfirmations(DEMO_STORE_ID)).toHaveLength(0);

    // 예약·매장 정보·규칙은 시드 그대로 (오늘 기준 날짜)
    const seed = buildSeed(kstDate());
    const reservations = await repo.listReservations(DEMO_STORE_ID);
    expect(reservations.map((r) => [r.id, r.customer_name, r.reserved_date, r.status]).sort()).toEqual(
      seed.reservations.map((r) => [r.id, r.customer_name, r.reserved_date, r.status]).sort(),
    );
    expect(await repo.getStore(DEMO_STORE_ID)).toMatchObject({ allow_ai_calls: true, group_threshold: 6, max_turns: 12 });
    expect(await repo.getProfile(DEMO_STORE_ID)).toMatchObject({ approved: true, source: "seed", seats: 24 });
  });

  it("초기화 뒤 시연을 처음부터 다시 할 수 있고, 다시 눌러도 같은 결과", async () => {
    await playDemo();
    await resetDemoData(DEMO_STORE_ID, RESET_CONFIRM, { repo });
    const again = await resetDemoData(DEMO_STORE_ID, RESET_CONFIRM, { repo });
    expect(again).toEqual({ calls: 0, actions: 0, confirmations: 0, reservations: 4 });
    const s = buildScenarios(kstDate(), buildSeed(kstDate()).profiles[0].hours).find((x) => x.id === "normal")!;
    const t = await handleCallerMessage({ text: s.messages[0], storeId: DEMO_STORE_ID }, deps);
    expect(t.events.map((e) => e.decision)).toEqual(["ALLOW", "ALLOW", "NEED_CUSTOMER"]);
  });

  it("확인 값이 없거나 시연 매장이 아니면 거절하고 아무것도 지우지 않는다", async () => {
    await playDemo();
    const calls = (await repo.listCalls(DEMO_STORE_ID)).length;
    await expect(resetDemoData(DEMO_STORE_ID, undefined, { repo })).rejects.toMatchObject({ status: 400 });
    await expect(resetDemoData(DEMO_STORE_ID, "yes", { repo })).rejects.toMatchObject({ status: 400 });
    await expect(
      resetDemoData("33333333-3333-4333-8333-333333333333", RESET_CONFIRM, { repo }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await repo.listCalls(DEMO_STORE_ID)).toHaveLength(calls);
  });
});

describe("POST /api/dashboard/reset", () => {
  const post = (body: unknown, code?: string) =>
    resetRoute(
      new Request("http://localhost/api/dashboard/reset", {
        method: "POST",
        headers: { "content-type": "application/json", ...(code ? { [PASSCODE_HEADER]: code } : {}) },
        body: JSON.stringify(body),
      }),
    );

  it("DASHBOARD_PASSCODE 가 있으면 비밀번호 없이는 401, 맞으면 초기화", async () => {
    await playDemo();
    process.env.DASHBOARD_PASSCODE = "sodam-1234";
    const denied = await post({ confirm: RESET_CONFIRM });
    expect(denied.status).toBe(401);
    expect((await post({ confirm: RESET_CONFIRM }, "wrong")).status).toBe(401);
    expect((await repo.listCalls(DEMO_STORE_ID)).length).toBeGreaterThan(0);

    const ok = await post({ confirm: RESET_CONFIRM }, "sodam-1234");
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body).toMatchObject({ ok: true, deleted: { actions: expect.any(Number) } });
    expect(body.message).toContain("처음 상태");
    expect(await repo.listCalls(DEMO_STORE_ID)).toHaveLength(0);
  });

  it("확인 값이 없으면 400", async () => {
    const res = await post({});
    expect(res.status).toBe(400);
  });
});
