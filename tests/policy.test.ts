import { describe, expect, it } from "vitest";
import {
  evaluate,
  evaluateSystemEvent,
  evaluateTurn,
  parsePartySize,
  type PolicyContext,
} from "@/lib/policy";
import { DECISIONS } from "@/lib/types";
import { TOOL_NAMES } from "@/lib/tools";

function ctx(overrides: {
  allowAiCalls?: boolean;
  groupThreshold?: number;
  maxTurns?: number;
  turnCount?: number;
  unsureCount?: number;
  callerType?: PolicyContext["call"]["callerType"];
} = {}): PolicyContext {
  return {
    store: {
      allowAiCalls: overrides.allowAiCalls ?? true,
      groupThreshold: overrides.groupThreshold ?? 6,
      maxTurns: overrides.maxTurns ?? 12,
    },
    call: {
      turnCount: overrides.turnCount ?? 1,
      unsureCount: overrides.unsureCount ?? 0,
      callerType: overrides.callerType === undefined ? "ai" : overrides.callerType,
    },
  };
}

const identify = (caller_type: unknown) => ({ name: "identify_caller", args: { caller_type } });

describe("정책 엔진: 발신자 판별", () => {
  it("AI 비서 + AI 허용 매장 → ALLOW", () => {
    const r = evaluate(identify("ai"), ctx({ callerType: null }));
    expect(r.decision).toBe("ALLOW");
    expect(r.rule).toBe("ai_caller");
  });

  it("AI 비서 + AI 비허용 매장 → END_CALL", () => {
    const r = evaluate(identify("ai"), ctx({ callerType: null, allowAiCalls: false }));
    expect(r.decision).toBe("END_CALL");
    expect(r.rule).toBe("ai_not_allowed");
  });

  it("사람 고객 → TRANSFER", () => {
    expect(evaluate(identify("human"), ctx({ callerType: null })).decision).toBe("TRANSFER");
  });

  it("사람 고객은 AI 비허용 매장이어도 TRANSFER (사람 전화는 받는다)", () => {
    expect(evaluate(identify("human"), ctx({ callerType: null, allowAiCalls: false })).decision).toBe("TRANSFER");
  });

  it("unsure 1회 → ALLOW (한 번 더 확인)", () => {
    const r = evaluate(identify("unsure"), ctx({ callerType: null, unsureCount: 0 }));
    expect(r.decision).toBe("ALLOW");
    expect(r.rule).toBe("unsure_once");
  });

  it("unsure 2회 → TRANSFER", () => {
    const r = evaluate(identify("unsure"), ctx({ callerType: "unsure", unsureCount: 1 }));
    expect(r.decision).toBe("TRANSFER");
    expect(r.rule).toBe("unsure_twice");
  });

  it("알 수 없는 caller_type 값은 unsure 로 취급", () => {
    expect(evaluate(identify("robot?"), ctx({ callerType: null })).rule).toBe("unsure_once");
    expect(evaluate(identify(undefined), ctx({ callerType: null, unsureCount: 1 })).decision).toBe("TRANSFER");
  });
});

describe("정책 엔진: 매장 규칙", () => {
  it("AI 비허용 매장에서 AI 발신자의 다른 요청도 END_CALL", () => {
    for (const name of ["check_availability", "get_store_info", "hold_reservation", "leave_callback"]) {
      const r = evaluate({ name, args: { party_size: 2 } }, ctx({ allowAiCalls: false }));
      expect(r.decision, name).toBe("END_CALL");
    }
  });

  it("대화 턴 한도 이내 → evaluateTurn ALLOW, 한도와 같으면 여전히 ALLOW", () => {
    expect(evaluateTurn(ctx({ turnCount: 5, maxTurns: 12 })).decision).toBe("ALLOW");
    expect(evaluateTurn(ctx({ turnCount: 12, maxTurns: 12 })).decision).toBe("ALLOW");
  });

  it("대화 턴 한도 초과 → END_CALL (evaluateTurn)", () => {
    const r = evaluateTurn(ctx({ turnCount: 13, maxTurns: 12 }));
    expect(r.decision).toBe("END_CALL");
    expect(r.rule).toBe("turn_limit");
  });

  it("대화 턴 한도 초과 → 어떤 도구 요청이든 END_CALL", () => {
    for (const name of [...TOOL_NAMES, "delete_everything"]) {
      expect(evaluate({ name, args: {} }, ctx({ turnCount: 4, maxTurns: 3 })).decision, name).toBe("END_CALL");
    }
  });
});

describe("정책 엔진: 업무 도구", () => {
  it("check_availability → ALLOW", () => {
    expect(evaluate({ name: "check_availability", args: {} }, ctx()).decision).toBe("ALLOW");
  });

  it("get_store_info → ALLOW", () => {
    expect(evaluate({ name: "get_store_info", args: { topic: "menu" } }, ctx()).decision).toBe("ALLOW");
  });

  it("hold_reservation: 인원 < 단체 기준 → NEED_CUSTOMER", () => {
    const r = evaluate({ name: "hold_reservation", args: { party_size: 5 } }, ctx({ groupThreshold: 6 }));
    expect(r.decision).toBe("NEED_CUSTOMER");
  });

  it("hold_reservation: 인원 = 단체 기준 → NEED_OWNER", () => {
    const r = evaluate({ name: "hold_reservation", args: { party_size: 6 } }, ctx({ groupThreshold: 6 }));
    expect(r.decision).toBe("NEED_OWNER");
    expect(r.rule).toBe("group_reservation");
  });

  it("hold_reservation: 인원 > 단체 기준 → NEED_OWNER", () => {
    expect(evaluate({ name: "hold_reservation", args: { party_size: 20 } }, ctx()).decision).toBe("NEED_OWNER");
  });

  it("hold_reservation: 단체 기준 설정값을 따른다", () => {
    expect(evaluate({ name: "hold_reservation", args: { party_size: 3 } }, ctx({ groupThreshold: 3 })).decision).toBe(
      "NEED_OWNER",
    );
    expect(evaluate({ name: "hold_reservation", args: { party_size: 9 } }, ctx({ groupThreshold: 10 })).decision).toBe(
      "NEED_CUSTOMER",
    );
  });

  it("hold_reservation: 숫자 문자열 인원도 인정", () => {
    expect(evaluate({ name: "hold_reservation", args: { party_size: "4" } }, ctx()).decision).toBe("NEED_CUSTOMER");
  });

  it("hold_reservation: 인원이 잘못되면 DENY", () => {
    for (const party_size of [0, -1, 2.5, "네 명", null, undefined]) {
      const r = evaluate({ name: "hold_reservation", args: { party_size } }, ctx());
      expect(r.decision, String(party_size)).toBe("DENY");
      expect(r.rule).toBe("invalid_party_size");
    }
  });

  it("request_customer_confirm → NEED_CUSTOMER", () => {
    expect(evaluate({ name: "request_customer_confirm", args: { reservation_id: "x" } }, ctx()).decision).toBe(
      "NEED_CUSTOMER",
    );
  });

  it("cancel_reservation → NEED_OWNER", () => {
    const r = evaluate({ name: "cancel_reservation", args: { customer_name: "김민수" } }, ctx());
    expect(r.decision).toBe("NEED_OWNER");
    expect(r.rule).toBe("cancel");
  });

  it("cancel_reservation 일괄(전부) 요청 → NEED_OWNER + 위험 표시", () => {
    const r = evaluate({ name: "cancel_reservation", args: { all: true } }, ctx());
    expect(r.decision).toBe("NEED_OWNER");
    expect(r.rule).toBe("cancel_bulk");
    expect(r.reason).toContain("일괄");
  });

  it("발신자 판별 전 업무 도구 → DENY", () => {
    for (const name of ["check_availability", "get_store_info", "hold_reservation", "cancel_reservation", "request_customer_confirm"]) {
      const r = evaluate({ name, args: { party_size: 2 } }, ctx({ callerType: null }));
      expect(r.decision, name).toBe("DENY");
      expect(r.rule).toBe("identify_first");
    }
  });

  it("unsure 상태에서 업무 도구 → DENY", () => {
    expect(evaluate({ name: "cancel_reservation", args: {} }, ctx({ callerType: "unsure" })).decision).toBe("DENY");
  });
});

describe("정책 엔진: 통화 흐름 도구", () => {
  it("transfer_to_human → TRANSFER (판별 전에도)", () => {
    expect(evaluate({ name: "transfer_to_human", args: {} }, ctx()).decision).toBe("TRANSFER");
    expect(evaluate({ name: "transfer_to_human", args: {} }, ctx({ callerType: null })).decision).toBe("TRANSFER");
  });

  it("end_call → END_CALL", () => {
    expect(evaluate({ name: "end_call", args: {} }, ctx()).decision).toBe("END_CALL");
  });

  it("leave_callback → ALLOW", () => {
    expect(evaluate({ name: "leave_callback", args: { note: "x" } }, ctx({ callerType: null })).decision).toBe("ALLOW");
  });

  it("직원 30초 무응답 시스템 이벤트 → ALLOW(콜백 전환)", () => {
    const r = evaluateSystemEvent("staff_timeout");
    expect(r.decision).toBe("ALLOW");
    expect(r.rule).toBe("staff_timeout");
  });

  it("LLM 오류 시스템 이벤트 → TRANSFER (애매하면 사람에게)", () => {
    expect(evaluateSystemEvent("llm_error").decision).toBe("TRANSFER");
  });
});

describe("정책 엔진: 그 외 모든 행동 DENY", () => {
  it("허용 목록에 없는 도구 → DENY", () => {
    for (const name of ["delete_all_reservations", "export_customer_data", "run_sql", "update_store_settings", ""]) {
      const r = evaluate({ name, args: {} }, ctx());
      expect(r.decision, name).toBe("DENY");
      expect(r.rule).toBe("unknown_tool");
    }
  });

  it("대소문자만 다른 도구명도 DENY (정확히 일치해야 허용)", () => {
    expect(evaluate({ name: "Cancel_Reservation", args: {} }, ctx()).decision).toBe("DENY");
  });
});

describe("정책 엔진: 공통 성질", () => {
  it("모든 판정은 6종 중 하나이고, 이유와 규칙 이름이 있다", () => {
    const names = [...TOOL_NAMES, "unknown_tool_x"];
    const contexts = [
      ctx(),
      ctx({ callerType: null }),
      ctx({ allowAiCalls: false }),
      ctx({ turnCount: 99 }),
      ctx({ callerType: "unsure", unsureCount: 1 }),
    ];
    for (const c of contexts) {
      for (const name of names) {
        for (const args of [{}, { caller_type: "ai", party_size: 2 }, { caller_type: "human", party_size: 8, all: true }]) {
          const r = evaluate({ name, args }, c);
          expect(DECISIONS).toContain(r.decision);
          expect(r.reason.length).toBeGreaterThan(0);
          expect(r.rule.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("parsePartySize: 1 이상의 정수만", () => {
    expect(parsePartySize(4)).toBe(4);
    expect(parsePartySize("12")).toBe(12);
    expect(parsePartySize(0)).toBeNull();
    expect(parsePartySize("")).toBeNull();
    expect(parsePartySize(3.5)).toBeNull();
    expect(parsePartySize("abc")).toBeNull();
  });
});
