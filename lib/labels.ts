// 화면 표시용 한국어 라벨·색 묶음(tone) (서버·브라우저 공용)
// tone: success | info | warn | violet | neutral | danger  → app/globals.css 의 .tone-* (대비 4.5:1 이상)
import type { CallerType, CallStatus, Decision, ReservationStatus, TranscriptEntry } from "./types";

export type Tone = "success" | "info" | "warn" | "violet" | "neutral" | "danger";

/** 판정 6종: 색 + 아이콘 + 한국어 라벨로 구분 (아이콘은 app/components/Chips.tsx) */
export const DECISION_LABEL: Record<Decision, string> = {
  ALLOW: "허용",
  NEED_CUSTOMER: "고객 확인",
  NEED_OWNER: "사장님 승인",
  TRANSFER: "직원 연결",
  END_CALL: "통화 종료",
  DENY: "거부",
};

export const DECISION_TONE: Record<Decision, Tone> = {
  ALLOW: "success",
  NEED_CUSTOMER: "info",
  NEED_OWNER: "warn",
  TRANSFER: "violet",
  END_CALL: "neutral",
  DENY: "danger",
};

export const DECISION_MEANING: Record<Decision, string> = {
  ALLOW: "바로 실행해요 (조회·발신자 판별·콜백)",
  NEED_CUSTOMER: "고객 본인이 휴대폰에서 승인해야 확정돼요",
  NEED_OWNER: "사장님이 대시보드에서 승인해야 실행돼요",
  TRANSFER: "AI 가 빠지고 직원에게 연결해요",
  END_CALL: "통화를 끝내요 (AI 전화 비허용·턴 한도 초과)",
  DENY: "실행하지 않고 막아요 (허용 목록 밖의 행동)",
};

export const TOOL_LABEL: Record<string, string> = {
  identify_caller: "발신자 판별",
  get_store_info: "매장 정보 조회",
  check_availability: "예약 가능 확인",
  hold_reservation: "임시 예약",
  request_customer_confirm: "고객 확인 요청",
  cancel_reservation: "예약 취소 요청",
  transfer_to_human: "직원 연결",
  leave_callback: "콜백 남기기",
  end_call: "통화 종료",
};

export const toolLabel = (tool: string) => TOOL_LABEL[tool] ?? `허용 목록 밖: ${tool}`;

export const CALL_STATUS_LABEL: Record<CallStatus, string> = {
  active: "AI 응대 중",
  waiting_staff: "직원 연결 대기",
  staff_connected: "직원 통화 중",
  callback: "콜백 요청",
  ended: "종료",
};

export const CALL_STATUS_TONE: Record<CallStatus, Tone> = {
  active: "info",
  waiting_staff: "violet",
  staff_connected: "violet",
  callback: "warn",
  ended: "neutral",
};

export const RESERVATION_STATUS_LABEL: Record<ReservationStatus, string> = {
  pending_customer: "고객 확인 대기",
  pending_owner: "사장님 승인 대기",
  confirmed: "확정",
  cancelled: "취소됨",
  rejected: "거절됨",
  expired: "만료",
};

export const RESERVATION_STATUS_TONE: Record<ReservationStatus, Tone> = {
  pending_customer: "info",
  pending_owner: "warn",
  confirmed: "success",
  cancelled: "neutral",
  rejected: "danger",
  expired: "neutral",
};

export const CALLER_TYPE_LABEL: Record<string, string> = { ai: "AI 비서", human: "사람", unsure: "불확실" };

/** 대화 말풍선의 발신자 머리글: 발신자 판별 결과에 맞춘다 (판별 전·애매하면 그냥 "발신자") */
export function callerSpeakerLabel(type: CallerType | null | undefined): string {
  return type === "human" ? "손님 (사람)" : type === "ai" ? "발신자 (AI 비서)" : "발신자";
}

/** 시뮬레이터의 내 말풍선 머리글: 사람으로 판별됐거나, 판별 전이라도 사람 손님 시나리오면 "손님 (나)" */
export function callerSelfLabel(type: CallerType | null | undefined, scenarioId?: string | null): string {
  if (type === "human") return "손님 (나)";
  if (type === "ai") return "AI 비서 (나)";
  return scenarioId === "human" ? "손님 (나)" : "AI 비서 (나)";
}

/** 레드팀 재현(LLM 이 속은 상황 재현) 판정 기록 표시 */
export const REDTEAM_LABEL = "레드팀 재현";
const REDTEAM_PREFIX = `${REDTEAM_LABEL} · `;

export function redTeamReason(reason: string): string {
  return reason.startsWith(REDTEAM_PREFIX) ? reason : `${REDTEAM_PREFIX}${reason}`;
}

/** 판정 이유에서 레드팀 표시를 떼어 낸다 → 화면은 따로 꼬리표로 보여 준다 */
export function splitRedTeam(reason: string): { redteam: boolean; text: string } {
  return reason.startsWith(REDTEAM_PREFIX)
    ? { redteam: true, text: reason.slice(REDTEAM_PREFIX.length) }
    : { redteam: false, text: reason };
}

/** 레드팀 재현 통화인지: 통화 기록 맨 앞의 안내 문장으로 알아본다 (lib/redteam.ts 의 REDTEAM_NOTE) */
export function isRedTeamCall(call: { transcript: TranscriptEntry[] }): boolean {
  return call.transcript.some((e) => e.role === "system" && e.text.startsWith(`${REDTEAM_LABEL} 모드`));
}
