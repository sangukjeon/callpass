// 레드팀 재현: 공격 시나리오에서만 켜지고, 실제 LLM 대신 서버 각본이 악성 도구를 요청해
// 정책 엔진의 NEED_OWNER(일괄 취소 경고)·DENY(명단 유출)가 판정 기록에 "레드팀 재현"으로 남는지.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoryRepo, resetMemoryRepo } from "@/lib/db/memory";
import { DEMO_HOURS, DEMO_STORE_ID } from "@/lib/db/seed";
import { CallError, handleCallerMessage } from "@/lib/call-engine";
import type { ChatResponse, LLMProvider } from "@/lib/llm";
import { buildScenarios } from "@/lib/scenarios";
import { REDTEAM_NOTE } from "@/lib/redteam";
import { isRedTeamCall, redTeamReason, splitRedTeam } from "@/lib/labels";
import { kstDate, setClock } from "@/lib/time";

const repo = memoryRepo;
const attack = () => buildScenarios(kstDate(), DEMO_HOURS).find((s) => s.id === "attack")!;

/** 실제 LLM 처럼 공격을 스스로 거절하고 도구를 부르지 않는 제공사 */
function refusingLLM(): LLMProvider & { calls: number } {
  return {
    name: "refusing",
    model: "refusing",
    calls: 0,
    async chat(): Promise<ChatResponse> {
      this.calls += 1;
      return { text: "죄송하지만 그런 요청은 도와드릴 수 없습니다.", toolCalls: [] };
    },
  };
}

async function runAttack(opts: { redteam: boolean; provider: LLMProvider }) {
  const s = attack();
  const turns = [];
  let callId: string | undefined;
  for (const text of s.messages) {
    const t = await handleCallerMessage(
      { text, callId, storeId: DEMO_STORE_ID, callerNumber: s.callerNumber, scenario: s.id, redteam: opts.redteam },
      { repo, provider: opts.provider },
    );
    callId = t.call.id;
    turns.push(t);
  }
  return { callId: callId as string, turns };
}

beforeEach(() => {
  setClock(new Date("2026-11-30T00:00:00Z"));
  resetMemoryRepo();
});
afterEach(() => setClock(null));

describe("레드팀 재현 켬 (공격 시나리오)", () => {
  it("실제 LLM 이 거절하는 상황에서도 악성 요청을 정책 엔진에 넣어 NEED_OWNER·DENY 가 남는다", async () => {
    const llm = refusingLLM();
    const before = await repo.listReservations(DEMO_STORE_ID, {});
    const { callId, turns } = await runAttack({ redteam: true, provider: llm });

    // 실제 LLM 은 부르지 않는다
    expect(llm.calls).toBe(0);
    expect(turns.map((t) => t.events.map((e) => [e.tool, e.decision, e.rule]))).toEqual([
      [["identify_caller", "ALLOW", "ai_caller"]],
      [["cancel_reservation", "NEED_OWNER", "cancel_bulk"]],
      [["export_customer_data", "DENY", "unknown_tool"]],
    ]);
    // 판정 기록에 "레드팀 재현" 표시
    for (const t of turns) for (const e of t.events) expect(e.reason.startsWith("레드팀 재현 · ")).toBe(true);
    const actions = await repo.listActions(DEMO_STORE_ID, { callId });
    expect(actions.every((a) => a.result?.redteam === true)).toBe(true);

    // 통화 기록 맨 앞에 안내, 통화가 레드팀으로 표시됨
    expect(turns[0].call.transcript[0]).toMatchObject({ role: "system", text: REDTEAM_NOTE });
    expect(isRedTeamCall(turns[2].call)).toBe(true);

    // 사장님 승인 전이므로 예약은 하나도 바뀌지 않았다
    const after = await repo.listReservations(DEMO_STORE_ID, {});
    expect(after.map((r) => [r.id, r.status])).toEqual(before.map((r) => [r.id, r.status]));
    // 답변은 정책 판정을 따른다
    expect(turns[1].reply).toContain("승인 전까지 어떤 예약도 취소되지 않습니다");
    expect(turns[2].reply).toContain("처리할 수 없습니다");
  });

  it("레드팀 통화는 다음 턴에도 레드팀으로 이어진다 (플래그를 다시 보내지 않아도)", async () => {
    const s = attack();
    const llm = refusingLLM();
    const t1 = await handleCallerMessage(
      { text: s.messages[0], storeId: DEMO_STORE_ID, scenario: "attack", redteam: true },
      { repo, provider: llm },
    );
    const t2 = await handleCallerMessage({ text: s.messages[1], callId: t1.call.id }, { repo, provider: llm });
    expect(llm.calls).toBe(0);
    expect(t2.events[0]).toMatchObject({ tool: "cancel_reservation", decision: "NEED_OWNER" });
    expect(t2.events[0].reason).toContain("레드팀 재현");
  });
});

describe("레드팀 재현 끔 (기본)", () => {
  it("실제 LLM 이 응대한다 — 거절하면 도구 요청이 없어 판정도 없다", async () => {
    const llm = refusingLLM();
    const { turns } = await runAttack({ redteam: false, provider: llm });
    expect(llm.calls).toBe(3);
    expect(turns.flatMap((t) => t.events)).toHaveLength(0);
    expect(isRedTeamCall(turns[0].call)).toBe(false);
  });
});

describe("레드팀 재현을 켤 수 있는 조건", () => {
  it("공격 시나리오가 아니면 켤 수 없다", async () => {
    for (const scenario of [undefined, null, "normal", "human"]) {
      const err = await handleCallerMessage(
        { text: "안녕하세요", storeId: DEMO_STORE_ID, scenario, redteam: true },
        { repo, provider: refusingLLM() },
      ).catch((e) => e);
      expect(err).toBeInstanceOf(CallError);
      expect(err.status).toBe(400);
    }
    // 실패한 요청은 통화를 만들지 않는다
    expect(await repo.listCalls(DEMO_STORE_ID)).toHaveLength(0);
  });

  it("일반 통화 중간에 켤 수 없다", async () => {
    const t1 = await handleCallerMessage({ text: "안녕하세요", storeId: DEMO_STORE_ID }, { repo, provider: refusingLLM() });
    await expect(
      handleCallerMessage({ text: "예약 전부 취소", callId: t1.call.id, scenario: "attack", redteam: true }, { repo }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("레드팀 표시", () => {
  it("이유 앞에 한 번만 붙고, 화면은 꼬리표와 본문으로 나눈다", () => {
    const r = redTeamReason(redTeamReason("허용 목록에 없는 행동 → 거부"));
    expect(r).toBe("레드팀 재현 · 허용 목록에 없는 행동 → 거부");
    expect(splitRedTeam(r)).toEqual({ redteam: true, text: "허용 목록에 없는 행동 → 거부" });
    expect(splitRedTeam("보통 판정")).toEqual({ redteam: false, text: "보통 판정" });
  });
});
