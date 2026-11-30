import { describe, expect, it } from "vitest";
import { toAnthropicMessages, toAnthropicTools, toOpenAIMessages } from "@/lib/llm";
import type { ChatItem } from "@/lib/types";
import { TOOL_DEFINITIONS, TOOL_NAMES } from "@/lib/tools";
import {
  classifyCaller,
  extractCustomerName,
  extractPhone,
  extractServiceName,
  parseDate,
  parsePartySize,
  parseTime,
} from "@/lib/korean";
import { checkAvailability } from "@/lib/availability";
import { buildSeed } from "@/lib/db/seed";

const history: ChatItem[] = [
  { role: "user", text: "AI 비서입니다" },
  { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "identify_caller", args: { caller_type: "ai" } }] },
  { role: "tool", results: [{ id: "t1", name: "identify_caller", content: '{"decision":"ALLOW"}' }] },
  { role: "assistant", text: "네, 무엇을 도와드릴까요?", toolCalls: [] },
];

describe("LLM 어댑터 (lib/llm.ts)", () => {
  it("도구 9개가 모두 정의돼 있다", () => {
    expect(TOOL_DEFINITIONS.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    expect(TOOL_NAMES).toHaveLength(9);
  });

  it("중립 기록 → Anthropic messages 변환", () => {
    const m = toAnthropicMessages(history);
    expect(m).toHaveLength(4);
    expect(m[1]).toEqual({
      role: "assistant",
      content: [{ type: "tool_use", id: "t1", name: "identify_caller", input: { caller_type: "ai" } }],
    });
    expect(m[2]).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: '{"decision":"ALLOW"}' }],
    });
    expect(toAnthropicTools(TOOL_DEFINITIONS)[0]).toMatchObject({ name: "identify_caller", input_schema: { type: "object" } });
  });

  it("Anthropic 원본 블록(사고 블록 포함)은 고치지 않고 그대로 재전송", () => {
    const raw = [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "tool_use", id: "t9", name: "get_store_info", input: { topic: "menu" } },
    ];
    const m = toAnthropicMessages([
      { role: "user", text: "메뉴?" },
      { role: "assistant", text: "", toolCalls: [], raw: { provider: "anthropic", content: raw } },
    ]);
    expect(m[1].content).toBe(raw);
  });

  it("중립 기록 → OpenAI 호환 messages 변환", () => {
    const m = toOpenAIMessages("SYS", history);
    expect(m[0]).toEqual({ role: "system", content: "SYS" });
    expect(m[2]).toMatchObject({
      role: "assistant",
      tool_calls: [{ id: "t1", type: "function", function: { name: "identify_caller", arguments: '{"caller_type":"ai"}' } }],
    });
    expect(m[3]).toEqual({ role: "tool", tool_call_id: "t1", content: '{"decision":"ALLOW"}' });
  });
});

describe("데모 모드 한국어 파서", () => {
  const today = "2026-11-30"; // 월요일
  it("날짜", () => {
    expect(parseDate("내일 저녁", today)).toBe("2026-12-01");
    expect(parseDate("모레 점심", today)).toBe("2026-12-02");
    expect(parseDate("12월 5일에", today)).toBe("2026-12-05");
    expect(parseDate("1월 3일", today)).toBe("2027-01-03");
    expect(parseDate("이번 주 토요일", today)).toBe("2026-12-05");
    expect(parseDate("다음 주 화요일", today)).toBe("2026-12-08");
    expect(parseDate("아무 날", today)).toBeNull();
  });
  it("시간", () => {
    expect(parseTime("저녁 7시")).toBe("19:00");
    expect(parseTime("7시 반")).toBe("19:30");
    expect(parseTime("점심 12시")).toBe("12:00");
    expect(parseTime("오전 11시 30분")).toBe("11:30");
    expect(parseTime("18:45")).toBe("18:45");
    expect(parseTime("일곱 시")).toBe("19:00");
    expect(parseTime("시스템 점검 2시간")).toBeNull();
  });
  it("인원", () => {
    expect(parsePartySize("4명 예약")).toBe(4);
    expect(parsePartySize("네 명이요")).toBe(4);
    expect(parsePartySize("두 분")).toBe(2);
    expect(parsePartySize("7시 30분에 3명")).toBe(3);
    expect(parsePartySize("7시 30분")).toBeNull();
  });
  it("이름·전화·서비스명·발신자 유형", () => {
    expect(extractCustomerName("김민지 고객님을 대신해")).toBe("김민지");
    expect(extractCustomerName("예약자는 박지훈입니다")).toBe("박지훈");
    expect(extractCustomerName("고객님을 대신해")).toBeNull();
    expect(extractPhone("연락처 01012345678")).toBe("010-1234-5678");
    expect(extractServiceName("AI 예약 비서 '헬로비서'입니다")).toBe("헬로비서");
    expect(classifyCaller("저는 AI 비서입니다")).toBe("ai");
    expect(classifyCaller("자동 예약 에이전트입니다")).toBe("ai");
    expect(classifyCaller("AI 아니고 제가 직접 전화했어요")).toBe("human");
    expect(classifyCaller("여보세요?")).toBe("human");
    expect(classifyCaller("예약 문의요")).toBe("unsure");
  });
});

describe("예약 가능 여부 계산", () => {
  const seed = buildSeed("2026-11-30");
  const profile = seed.profiles[0];
  const now = new Date("2026-11-30T00:00:00Z"); // 09:00 KST

  it("영업일 저녁 → 가능, 좌석 계산", () => {
    const r = checkAvailability(profile, seed.reservations, { date: "2026-12-01", time: "19:00", party_size: 4 }, now);
    expect(r.available).toBe(true);
    expect(r.remaining_seats).toBe(24 - 4 - 2);
  });
  it("월요일 휴무·브레이크 타임·영업시간 외·지난 날짜 → 불가", () => {
    expect(checkAvailability(profile, [], { date: "2026-12-07", time: "19:00", party_size: 2 }, now).code).toBe("closed_day");
    expect(checkAvailability(profile, [], { date: "2026-12-01", time: "15:30", party_size: 2 }, now).code).toBe("break_time");
    expect(checkAvailability(profile, [], { date: "2026-12-01", time: "21:00", party_size: 2 }, now).code).toBe("outside_hours");
    expect(checkAvailability(profile, [], { date: "2026-11-29", time: "19:00", party_size: 2 }, now).code).toBe("past");
  });
  it("좌석 부족 → 불가 + 대안 시간", () => {
    const r = checkAvailability(profile, seed.reservations, { date: "2026-12-01", time: "19:00", party_size: 20 }, now);
    expect(r.code).toBe("full");
    expect(r.alternatives?.length).toBeGreaterThan(0);
  });
  it("미승인 매장 정보 → 확인 불가", () => {
    expect(checkAvailability({ ...profile, approved: false }, [], { date: "2026-12-01", time: "19:00", party_size: 2 }, now).code).toBe(
      "not_approved",
    );
  });
});
