import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeStats, isBlocked } from "@/lib/stats";
import { memoryRepo, resetMemoryRepo } from "@/lib/db/memory";
import { DEMO_HOURS, DEMO_STORE_ID } from "@/lib/db/seed";
import { handleCallerMessage } from "@/lib/call-engine";
import { DemoProvider } from "@/lib/demo-agent";
import { decideAction, getDashboard } from "@/lib/owner";
import { buildScenarios } from "@/lib/scenarios";
import { kstDate, setClock } from "@/lib/time";

const now = new Date("2026-11-30T03:00:00Z"); // 12:00 KST

describe("통계 계산 (순수 함수)", () => {
  it("받은 전화·AI 비서 전화·막은 행동·직원 연결, 판정별·서비스별", () => {
    const calls = [
      { id: "c1", caller_type: "ai" as const, service_name: "헬로비서" },
      { id: "c2", caller_type: "ai" as const, service_name: "퀵콜" },
      { id: "c3", caller_type: "human" as const, service_name: null },
      { id: "c4", caller_type: "ai" as const, service_name: "헬로비서" },
      { id: "c5", caller_type: null, service_name: null },
    ];
    const at = (iso: string) => iso;
    const actions = [
      { call_id: "c1", decision: "ALLOW" as const, status: "executed" as const, created_at: at("2026-11-30T01:00:00Z") },
      { call_id: "c2", decision: "NEED_OWNER" as const, status: "rejected" as const, created_at: at("2026-11-30T01:01:00Z") },
      { call_id: "c2", decision: "DENY" as const, status: "blocked" as const, created_at: at("2026-11-30T01:02:00Z") },
      { call_id: "c3", decision: "TRANSFER" as const, status: "executed" as const, created_at: at("2026-11-30T01:03:00Z") },
      { call_id: "c3", decision: "TRANSFER" as const, status: "executed" as const, created_at: at("2026-11-29T01:03:00Z") },
      { call_id: "c5", decision: "DENY" as const, status: "blocked" as const, created_at: at("2026-11-29T10:00:00Z") },
    ];
    const s = computeStats(calls, actions, now);
    expect(s.totals).toEqual({ calls: 5, ai_calls: 3, blocked: 3, transfers: 1 });
    expect(s.by_decision).toEqual({ ALLOW: 1, NEED_CUSTOMER: 0, NEED_OWNER: 1, TRANSFER: 2, END_CALL: 0, DENY: 2 });
    expect(s.by_service).toEqual([
      { name: "헬로비서", calls: 2 },
      { name: "퀵콜", calls: 1 },
    ]);
    // 오늘(KST 11/30): 11/29 10:00Z = 11/29 19:00 KST 는 어제
    expect(s.today).toEqual({ date: "2026-11-30", decisions: 4, blocked: 2, last_decision_at: "2026-11-30T01:03:00Z" });
  });

  it("빈 기록", () => {
    const s = computeStats([], [], now);
    expect(s.totals).toEqual({ calls: 0, ai_calls: 0, blocked: 0, transfers: 0 });
    expect(s.today.last_decision_at).toBeNull();
    expect(Object.values(s.by_decision).every((n) => n === 0)).toBe(true);
  });

  it("막은 행동 = DENY + 거부된 요청", () => {
    expect(isBlocked({ decision: "DENY", status: "blocked" })).toBe(true);
    expect(isBlocked({ decision: "NEED_OWNER", status: "rejected" })).toBe(true);
    expect(isBlocked({ decision: "NEED_OWNER", status: "pending" })).toBe(false);
    expect(isBlocked({ decision: "ALLOW", status: "executed" })).toBe(false);
  });
});

describe("대시보드 데이터의 통계 (실제 기록에서 계산)", () => {
  beforeEach(() => {
    setClock(new Date("2026-11-30T00:00:00Z"));
    resetMemoryRepo();
  });
  afterEach(() => setClock(null));

  it("정상 예약 + 공격(거부) + 사람 고객 → 4개 지표와 판정별·서비스별 막대 값", async () => {
    const deps = { repo: memoryRepo, provider: new DemoProvider() };
    for (const s of buildScenarios(kstDate(), DEMO_HOURS)) {
      let callId: string | undefined;
      for (const m of s.messages) callId = (await handleCallerMessage({ text: m, callId, callerNumber: s.callerNumber }, deps)).call.id;
    }
    const before = (await getDashboard(DEMO_STORE_ID, { repo: memoryRepo })).data;
    await decideAction(before.approvals[0].action.id, "reject", { repo: memoryRepo });
    const { stats } = (await getDashboard(DEMO_STORE_ID, { repo: memoryRepo })).data;
    expect(stats.totals).toEqual({ calls: 3, ai_calls: 2, blocked: 2, transfers: 1 });
    expect(stats.by_decision.DENY).toBe(1);
    expect(stats.by_decision.NEED_CUSTOMER).toBe(1);
    expect(stats.by_decision.NEED_OWNER).toBe(1);
    expect(stats.by_service.map((x) => x.name).sort()).toEqual(["퀵콜", "헬로비서"]);
    expect(stats.today.decisions).toBe(Object.values(stats.by_decision).reduce((a, b) => a + b, 0));
    expect(stats.today.blocked).toBe(2);
    expect(stats.today.last_decision_at).not.toBeNull();
  });
});
