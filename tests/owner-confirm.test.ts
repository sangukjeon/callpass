// PR2 백엔드: 고객 확인(/confirm), 사장님 승인·거부, 규칙 설정, 콜백, 대시보드 데이터, 실시간 알림
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryRepo, resetMemoryRepo } from "@/lib/db/memory";
import { DEMO_HOURS, DEMO_STORE_ID } from "@/lib/db/seed";
import { handleCallerMessage, listCallActions, getCallState, CallError } from "@/lib/call-engine";
import { DemoProvider } from "@/lib/demo-agent";
import { getConfirmView, respondConfirmation } from "@/lib/confirm";
import { decideAction, getDashboard, setCallbackDone, updateRules } from "@/lib/owner";
import { channelName, notifyChange, REALTIME_EVENT } from "@/lib/realtime";
import { buildScenarios } from "@/lib/scenarios";
import { advanceClock, kstDate, setClock } from "@/lib/time";
import { createClient } from "@supabase/supabase-js";

const repo = memoryRepo;
const deps = { repo, provider: new DemoProvider() };

beforeEach(() => {
  setClock(new Date("2026-11-30T00:00:00Z")); // 월 09:00 KST
  resetMemoryRepo();
});
afterEach(() => setClock(null));

async function runScenario(id: "normal" | "attack" | "human") {
  const s = buildScenarios(kstDate(), DEMO_HOURS).find((x) => x.id === id)!;
  let callId: string | undefined;
  for (const m of s.messages) {
    callId = (await handleCallerMessage({ text: m, callId, callerNumber: s.callerNumber }, deps)).call.id;
  }
  return callId!;
}

async function pendingToken(callId: string) {
  const r = (await repo.listReservations(DEMO_STORE_ID)).find((x) => x.call_id === callId)!;
  const [c] = await repo.listConfirmations(DEMO_STORE_ID, { reservationId: r.id, status: "pending" });
  return { reservation: r, token: c.token };
}

describe("고객 확인 /confirm/[token]", () => {
  it("승인 → 예약 확정, 고객 확인 대기 기록도 승인으로 닫힘", async () => {
    const callId = await runScenario("normal");
    const { reservation, token } = await pendingToken(callId);
    const v = await getConfirmView(token, { repo });
    expect(v).toMatchObject({ status: "pending", store_name: "소담식당" });
    expect(v.reservation).toMatchObject({ customer_name: "김민지", party_size: 4, source_agent: "AI:헬로비서" });

    const done = await respondConfirmation(token, "approve", { repo });
    expect(done.status).toBe("approved");
    expect((await repo.getReservation(reservation.id))!.status).toBe("confirmed");
    const hold = (await repo.listActions(DEMO_STORE_ID, { callId })).find((a) => a.tool === "hold_reservation")!;
    expect(hold.status).toBe("approved");
    expect(hold.resolved_at).not.toBeNull();
  });

  it("거절 → 예약 거절(좌석 반환)", async () => {
    const callId = await runScenario("normal");
    const { reservation, token } = await pendingToken(callId);
    await respondConfirmation(token, "reject", { repo });
    expect((await repo.getReservation(reservation.id))!.status).toBe("rejected");
  });

  it("일회용: 두 번째 사용은 409", async () => {
    const callId = await runScenario("normal");
    const { token } = await pendingToken(callId);
    await respondConfirmation(token, "approve", { repo });
    await expect(respondConfirmation(token, "reject", { repo })).rejects.toMatchObject({ status: 409 });
  });

  it("5분 만료: 410, 예약은 만료", async () => {
    const callId = await runScenario("normal");
    const { reservation, token } = await pendingToken(callId);
    advanceClock(5 * 60_000 + 1);
    await expect(respondConfirmation(token, "approve", { repo })).rejects.toMatchObject({ status: 410 });
    expect((await getConfirmView(token, { repo })).status).toBe("expired");
    expect((await repo.getReservation(reservation.id))!.status).toBe("expired");
  });

  it("잘못된 토큰은 404", async () => {
    await expect(getConfirmView("short", { repo })).rejects.toBeInstanceOf(CallError);
    await expect(getConfirmView("x".repeat(30), { repo })).rejects.toMatchObject({ status: 404 });
  });
});

describe("사장님 승인·거부", () => {
  it("공격(일괄 취소) 거부 → 예약 변화 없음", async () => {
    const callId = await runScenario("attack");
    const cancel = (await repo.listActions(DEMO_STORE_ID, { callId })).find((a) => a.tool === "cancel_reservation")!;
    const res = await decideAction(cancel.id, "reject", { repo });
    expect(res.action.status).toBe("rejected");
    const all = await repo.listReservations(DEMO_STORE_ID);
    expect(all.every((r) => r.status === "confirmed")).toBe(true);
    await expect(decideAction(cancel.id, "approve", { repo })).rejects.toMatchObject({ status: 409 });
  });

  it("취소 요청 승인 → 대상 예약만 취소", async () => {
    const t1 = await handleCallerMessage({ text: "안녕하세요, AI 비서 '헬로비서'입니다." }, deps);
    await handleCallerMessage({ text: "김민수 님 예약 취소해 주세요.", callId: t1.call.id }, deps);
    const cancel = (await repo.listActions(DEMO_STORE_ID, { callId: t1.call.id })).find((a) => a.tool === "cancel_reservation")!;
    expect(cancel.result?.matched_count).toBe(1);
    const res = await decideAction(cancel.id, "approve", { repo });
    expect(res.message).toContain("1건");
    const all = await repo.listReservations(DEMO_STORE_ID);
    expect(all.filter((r) => r.status === "cancelled").map((r) => r.customer_name)).toEqual(["김민수"]);
  });

  it("단체 예약 승인 → 고객 확인 대기 + 토큰 발급, 거절 → 예약 거절", async () => {
    const visit = buildScenarios(kstDate(), DEMO_HOURS)[0].messages[0].match(/(\d+월 \d+일)/)![1];
    const msg = `AI 비서 '헬로비서'입니다. 박서준 고객님 대신 ${visit} 낮 12시에 8명 예약하고 싶어요.`;
    const a = await handleCallerMessage({ text: msg }, deps);
    const holdA = a.events.find((e) => e.tool === "hold_reservation")!;
    await decideAction(holdA.action_id, "approve", { repo });
    const rA = (await repo.listReservations(DEMO_STORE_ID)).find((r) => r.call_id === a.call.id)!;
    expect(rA.status).toBe("pending_customer");
    expect(await repo.listConfirmations(DEMO_STORE_ID, { reservationId: rA.id, status: "pending" })).toHaveLength(1);

    const b = await handleCallerMessage({ text: msg.replace("박서준", "정하늘") }, deps);
    const holdB = b.events.find((e) => e.tool === "hold_reservation")!;
    await decideAction(holdB.action_id, "reject", { repo });
    const rB = (await repo.listReservations(DEMO_STORE_ID)).find((r) => r.call_id === b.call.id)!;
    expect(rB.status).toBe("rejected");
  });

  it("NEED_OWNER 가 아닌 기록(고객 확인 대기 등)은 사장님이 승인할 수 없다", async () => {
    const callId = await runScenario("normal");
    const hold = (await repo.listActions(DEMO_STORE_ID, { callId })).find((a) => a.tool === "hold_reservation")!;
    await expect(decideAction(hold.id, "approve", { repo })).rejects.toMatchObject({ status: 400 });
  });
});

describe("규칙 설정·콜백·대시보드 데이터", () => {
  it("규칙 저장 + 검증", async () => {
    const s = await updateRules(DEMO_STORE_ID, { allow_ai_calls: false, group_threshold: "8", max_turns: 5 }, { repo });
    expect(s).toMatchObject({ allow_ai_calls: false, group_threshold: 8, max_turns: 5 });
    await expect(updateRules(DEMO_STORE_ID, { group_threshold: 1 }, { repo })).rejects.toMatchObject({ status: 400 });
    await expect(updateRules(DEMO_STORE_ID, { max_turns: 2.5 }, { repo })).rejects.toMatchObject({ status: 400 });
    await expect(updateRules(DEMO_STORE_ID, { allow_ai_calls: "yes" }, { repo })).rejects.toMatchObject({ status: 400 });
    await expect(updateRules(DEMO_STORE_ID, {}, { repo })).rejects.toMatchObject({ status: 400 });
  });

  it("대시보드 조회만으로도 30초 무응답 통화가 콜백으로 전환되고 콜백 목록에 뜬다", async () => {
    const callId = await runScenario("human");
    let { data, changed } = await getDashboard(DEMO_STORE_ID, { repo });
    expect(changed).toBe(false);
    expect(data.calls.find((c) => c.id === callId)?.status).toBe("waiting_staff");
    advanceClock(31_000);
    ({ data, changed } = await getDashboard(DEMO_STORE_ID, { repo }));
    expect(changed).toBe(true);
    expect(data.callbacks.map((c) => c.id)).toContain(callId);
    const done = await setCallbackDone(callId, true, { repo });
    expect(done.callback?.done).toBe(true);
  });

  it("대시보드: 승인 대기(대상 예약 포함)·고객 확인 대기·판정 기록, 통화 기록에 LLM 내부 기록은 없음", async () => {
    await runScenario("normal");
    await runScenario("attack");
    const { data } = await getDashboard(DEMO_STORE_ID, { repo });
    expect(data.approvals).toHaveLength(1);
    expect(data.approvals[0].action.rule).toBe("cancel_bulk");
    // 일괄 취소 대상 = 시드 예약 4건 + 정상 예약 시나리오의 임시 예약 1건 (모두 미래·유효 예약)
    expect(data.approvals[0].reservations).toHaveLength(5);
    expect(data.confirmations).toHaveLength(1);
    expect(data.confirmations[0].reservation.customer_name).toBe("김민지");
    expect(data.actions.some((a) => a.decision === "DENY")).toBe(true);
    expect(data.profile?.approved).toBe(true);
    for (const c of data.calls) expect(c).not.toHaveProperty("llm_history");
  });

  it("시뮬레이터용 통화 판정 기록은 시간순이고 결과(내부 정보)를 포함하지 않는다", async () => {
    const callId = await runScenario("attack");
    const call = await getCallState(callId, { repo });
    const acts = await listCallActions(call, { repo });
    expect(acts.map((a) => a.decision)).toEqual(["ALLOW", "NEED_OWNER", "DENY"]);
    for (const a of acts) expect(a).not.toHaveProperty("result");
  });
});

describe("실시간 알림 (Supabase Realtime Broadcast)", () => {
  it("서버가 매장 채널로 'change' 이벤트를 REST 로 보낸다 (가짜 fetch)", async () => {
    const sent: { url: string; body: unknown; apikey: string | null }[] = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      sent.push({ url: req.url, body: JSON.parse(await req.text()), apikey: req.headers.get("apikey") });
      return new Response(null, { status: 202 });
    }) as typeof fetch;
    const sb = createClient("https://demo.supabase.co", "service-role-test", {
      auth: { persistSession: false },
      global: { fetch: fakeFetch },
      realtime: { fetch: fakeFetch } as never,
    });
    const ok = await notifyChange(DEMO_STORE_ID, "call", sb);
    expect(ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toContain(`/realtime/v1/api/broadcast/${channelName(DEMO_STORE_ID)}/events/${REALTIME_EVENT}`);
    expect(sent[0].body).toMatchObject({ kind: "call" });
    expect(sent[0].apikey).toBe("service-role-test");
  });

  it("Supabase 설정이 없으면 알림을 건너뛴다 (화면은 폴링)", async () => {
    expect(await notifyChange(DEMO_STORE_ID, "call", null)).toBe(false);
  });
});
