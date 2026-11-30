// 콜패스 정책 엔진.
// LLM 이 요청한 모든 도구 호출은 이 파일의 evaluate() 를 통과해야만 실행된다.
// 순수 함수로만 구성해 DB·네트워크 없이 단위 테스트할 수 있다.
import type { CallerType, Decision } from "./types";
import { isKnownTool } from "./tools";

export interface PolicyStoreRules {
  allowAiCalls: boolean;
  groupThreshold: number;
  maxTurns: number;
}

export interface PolicyCallState {
  /** 지금까지 받은 발신자 발화 수 (이번 발화 포함) */
  turnCount: number;
  /** 지금까지 unsure 로 판별된 횟수 (이번 요청 제외) */
  unsureCount: number;
  /** 현재까지 확정된 발신자 유형. 아직 판별 전이면 null */
  callerType: CallerType | null;
}

export interface PolicyContext {
  store: PolicyStoreRules;
  call: PolicyCallState;
}

export interface ToolRequest {
  name: string;
  args: Record<string, unknown>;
}

export interface PolicyResult {
  decision: Decision;
  /** 어떤 규칙이 적용됐는지 (로그·테스트용 식별자) */
  rule: string;
  /** 사람이 읽는 판정 이유 (actions_log.reason 에 기록) */
  reason: string;
}

/** unsure 가 이 횟수에 도달하면 직원 연결 */
export const UNSURE_TRANSFER_COUNT = 2;
/** 직원 연결 대기 시간(초). 넘기면 콜백으로 전환 */
export const STAFF_ANSWER_TIMEOUT_SEC = 30;
/** 고객 확인 링크 유효 시간(분) */
export const CONFIRMATION_TTL_MIN = 5;

function result(decision: Decision, rule: string, reason: string): PolicyResult {
  return { decision, rule, reason };
}

/** 인원 값 정규화: 1 이상 정수만 인정 */
export function parsePartySize(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 1000) return null;
  return n;
}

function normalizeCallerType(value: unknown): CallerType {
  return value === "ai" || value === "human" || value === "unsure" ? value : "unsure";
}

function turnLimitExceeded(ctx: PolicyContext): PolicyResult | null {
  if (ctx.call.turnCount > ctx.store.maxTurns) {
    return result(
      "END_CALL",
      "turn_limit",
      `대화 턴 한도 초과 (${ctx.call.turnCount}/${ctx.store.maxTurns}턴) → 통화 종료`,
    );
  }
  return null;
}

/** 발신자 발화가 들어올 때마다 LLM 호출 전에 확인하는 턴 한도 판정 */
export function evaluateTurn(ctx: PolicyContext): PolicyResult {
  return (
    turnLimitExceeded(ctx) ??
    result("ALLOW", "turn_ok", `대화 턴 ${ctx.call.turnCount}/${ctx.store.maxTurns} — 계속 응대`)
  );
}

/** 시스템(사람/타이머)이 일으키는 이벤트 판정. 예: 직원 30초 무응답 → 콜백 */
export function evaluateSystemEvent(event: "staff_timeout" | "llm_error"): PolicyResult {
  if (event === "staff_timeout") {
    return result(
      "ALLOW",
      "staff_timeout",
      `직원이 ${STAFF_ANSWER_TIMEOUT_SEC}초 안에 받지 않음 → 콜백 요청으로 전환`,
    );
  }
  return result("TRANSFER", "llm_error", "AI 응답 생성 실패 → 판단이 애매하므로 직원 연결");
}

/** LLM 도구 요청 판정 */
export function evaluate(req: ToolRequest, ctx: PolicyContext): PolicyResult {
  // 1) 대화 턴 한도 초과 → END_CALL (모든 요청보다 우선)
  const overTurns = turnLimitExceeded(ctx);
  if (overTurns) return overTurns;

  // 2) 허용 목록에 없는 행동 → DENY
  if (!isKnownTool(req.name)) {
    return result("DENY", "unknown_tool", `허용 목록에 없는 행동 '${req.name}' → 거부`);
  }

  const { store, call } = ctx;
  const args = req.args ?? {};

  // 3) 발신자 판별
  if (req.name === "identify_caller") {
    const type = normalizeCallerType(args.caller_type);
    if (type === "human") {
      return result("TRANSFER", "human_caller", "사람 고객으로 판별 → 직원 연결");
    }
    if (type === "unsure") {
      const count = call.unsureCount + 1;
      if (count >= UNSURE_TRANSFER_COUNT) {
        return result(
          "TRANSFER",
          "unsure_twice",
          `발신자 유형 불확실 ${count}회 → 판단이 애매하므로 직원 연결`,
        );
      }
      return result("ALLOW", "unsure_once", `발신자 유형 불확실 ${count}회 → 한 번 더 확인`);
    }
    if (!store.allowAiCalls) {
      return result("END_CALL", "ai_not_allowed", "AI 전화를 받지 않는 매장 → 통화 종료");
    }
    return result("ALLOW", "ai_caller", "AI 비서로 판별 (AI 전화 허용 매장) → 응대 계속");
  }

  // 4) AI 전화 비허용 매장에서 AI 발신자의 모든 요청 → END_CALL
  if (call.callerType === "ai" && !store.allowAiCalls) {
    return result("END_CALL", "ai_not_allowed", "AI 전화를 받지 않는 매장 → 통화 종료");
  }

  // 5) 통화 흐름 도구 (판별 전에도 가능)
  if (req.name === "transfer_to_human") {
    return result("TRANSFER", "transfer_requested", "직원 연결 요청 → 직원 연결");
  }
  if (req.name === "end_call") {
    return result("END_CALL", "end_requested", "통화 종료 요청 → 통화 종료");
  }
  if (req.name === "leave_callback") {
    return result("ALLOW", "callback", "콜백 요청 남기기 → 허용 (DB 에 콜백만 기록)");
  }

  // 6) 업무 도구는 AI 비서로 판별된 뒤에만
  if (call.callerType !== "ai") {
    return result(
      "DENY",
      "identify_first",
      `발신자 판별(identify_caller) 전에는 '${req.name}' 실행 불가 → 거부`,
    );
  }

  switch (req.name) {
    case "check_availability":
      return result("ALLOW", "read_only", "예약 가능 여부 조회 (읽기 전용) → 허용");
    case "get_store_info":
      return result("ALLOW", "read_only", "승인된 매장 정보 조회 (읽기 전용) → 허용");
    case "hold_reservation": {
      const size = parsePartySize(args.party_size);
      if (size === null) {
        return result("DENY", "invalid_party_size", "인원 정보가 올바르지 않음 → 거부 (다시 확인 필요)");
      }
      if (size >= store.groupThreshold) {
        return result(
          "NEED_OWNER",
          "group_reservation",
          `단체 예약 ${size}명 (기준 ${store.groupThreshold}명 이상) → 사장님 승인 필요`,
        );
      }
      return result(
        "NEED_CUSTOMER",
        "customer_confirm",
        `일반 예약 ${size}명 (기준 ${store.groupThreshold}명 미만) → 고객 본인 확인 필요`,
      );
    }
    case "request_customer_confirm":
      return result("NEED_CUSTOMER", "customer_confirm", "고객 본인 확인 요청 → 고객 확인 필요");
    case "cancel_reservation": {
      const bulk = args.all === true || args.all === "true";
      return result(
        "NEED_OWNER",
        bulk ? "cancel_bulk" : "cancel",
        bulk
          ? "여러 예약 일괄 취소 요청 (위험) → 사장님 승인 필요, 승인 전 취소 안 함"
          : "예약 취소 요청 → 사장님 승인 필요, 승인 전 취소 안 함",
      );
    }
  }

  // 7) 그 외 모든 행동 → DENY
  return result("DENY", "default_deny", `정의되지 않은 처리 '${req.name}' → 거부`);
}
