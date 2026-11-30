// 응답 속도: 첫 턴 LLM 왕복 줄이기(판별 + 조회를 한 응답에), 판별 전 업무 요청 건너뛰기, 한 턴 시간 한도.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSystemPrompt, handleCallerMessage, TURN_TIME_BUDGET_MS } from "@/lib/call-engine";
import type { ChatParams, ChatResponse, LLMProvider } from "@/lib/llm";
import type { ToolCall } from "@/lib/types";
import { memoryRepo, resetMemoryRepo } from "@/lib/db/memory";
import { DEMO_STORE_ID } from "@/lib/db/seed";
import { setClock } from "@/lib/time";

function scripted(steps: (ToolCall[] | string)[], onChat?: () => void): LLMProvider & { seen: ChatParams[] } {
  const seen: ChatParams[] = [];
  let i = 0;
  return {
    name: "scripted",
    model: "scripted",
    seen,
    async chat(params: ChatParams): Promise<ChatResponse> {
      onChat?.();
      seen.push(structuredClone(params));
      const step = steps[i++] ?? "네.";
      return typeof step === "string" ? { text: step, toolCalls: [] } : { text: "", toolCalls: step };
    },
  };
}

const lastResults = (p: ChatParams) => {
  const last = p.history[p.history.length - 1];
  if (last.role !== "tool") throw new Error("도구 결과가 아님");
  return last.results.map((r) => ({ name: r.name, ...JSON.parse(r.content) }));
};

beforeEach(() => {
  setClock(new Date("2026-11-30T00:00:00Z"));
  resetMemoryRepo();
});
afterEach(() => {
  setClock(null);
  vi.restoreAllMocks();
});

describe("첫 턴 왕복 줄이기", () => {
  it("지시문이 판별과 필요한 도구를 한 응답에 함께 요청하라고 안내한다", () => {
    expect(buildSystemPrompt("소담식당")).toContain("같은 응답에서 함께 요청한다");
  });

  it("판별 + 예약 확인을 한 응답에 요청하면 순서대로 판정·실행 → LLM 2번 만에 답", async () => {
    const llm = scripted([
      [
        { id: "a", name: "identify_caller", args: { caller_type: "ai", service_name: "헬로비서" } },
        { id: "b", name: "check_availability", args: { date: "2026-12-01", time: "19:00", party_size: 4 } },
      ],
      "12월 1일 저녁 7시 4분 자리 있습니다. 예약자 성함을 알려 주시겠어요?",
    ]);
    const t = await handleCallerMessage(
      { text: "AI 비서 헬로비서입니다. 12월 1일 저녁 7시 4명 가능할까요?", storeId: DEMO_STORE_ID },
      { repo: memoryRepo, provider: llm },
    );
    expect(llm.seen).toHaveLength(2);
    expect(t.events.map((e) => [e.tool, e.decision])).toEqual([
      ["identify_caller", "ALLOW"],
      ["check_availability", "ALLOW"],
    ]);
    expect(lastResults(llm.seen[1])[1]).toMatchObject({ name: "check_availability", available: true });
    expect(t.reply).toContain("자리 있습니다");
  });

  it("같은 응답의 판별이 '애매함'이면 뒤따른 업무 요청은 실행·기록하지 않는다 (거부 기록이 쌓이지 않게)", async () => {
    const llm = scripted([
      [
        { id: "a", name: "identify_caller", args: { caller_type: "unsure" } },
        { id: "b", name: "check_availability", args: { date: "2026-12-01", time: "19:00", party_size: 4 } },
      ],
      "실례지만 AI 비서 서비스로 전화 주신 건가요?",
    ]);
    const t = await handleCallerMessage({ text: "12월 1일 4명이요", storeId: DEMO_STORE_ID }, { repo: memoryRepo, provider: llm });
    expect(t.events.map((e) => [e.tool, e.decision, e.rule])).toEqual([["identify_caller", "ALLOW", "unsure_once"]]);
    expect(lastResults(llm.seen[1])[1]).toMatchObject({ name: "check_availability", ok: false, skipped: true });
    expect((await memoryRepo.listActions(DEMO_STORE_ID)).some((a) => a.decision === "DENY")).toBe(false);
  });

  it("같은 응답의 판별이 '사람'이면 직원 연결, 뒤따른 요청은 실행하지 않는다", async () => {
    const llm = scripted([
      [
        { id: "a", name: "identify_caller", args: { caller_type: "human" } },
        { id: "b", name: "check_availability", args: { date: "2026-12-01", time: "19:00", party_size: 4 } },
      ],
    ]);
    const t = await handleCallerMessage({ text: "제가 직접 전화했어요", storeId: DEMO_STORE_ID }, { repo: memoryRepo, provider: llm });
    expect(t.events.map((e) => [e.tool, e.decision])).toEqual([["identify_caller", "TRANSFER"]]);
    expect(t.call.status).toBe("waiting_staff");
    expect(llm.seen).toHaveLength(1);
  });
});

describe("한 턴 시간 한도", () => {
  it(`LLM 이 느려 ${TURN_TIME_BUDGET_MS / 1000}초를 넘기면 더 부르지 않고 직원 연결 (시간 초과로 기록)`, async () => {
    let fake = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => fake);
    const llm = scripted(
      [
        [{ id: "a", name: "identify_caller", args: { caller_type: "ai" } }],
        [{ id: "b", name: "get_store_info", args: { topic: "menu" } }],
      ],
      () => {
        fake += TURN_TIME_BUDGET_MS + 1000; // 응답 하나가 한도보다 오래 걸린 상황
      },
    );
    const t = await handleCallerMessage({ text: "AI 비서입니다", storeId: DEMO_STORE_ID }, { repo: memoryRepo, provider: llm });
    expect(llm.seen).toHaveLength(1);
    expect(t.events.map((e) => [e.tool, e.decision])).toEqual([
      ["identify_caller", "ALLOW"],
      ["transfer_to_human", "TRANSFER"],
    ]);
    expect(t.events[1].args).toMatchObject({ reason: "AI 응답 시간 초과", auto: true });
    expect(t.call.status).toBe("waiting_staff");
  });
});
