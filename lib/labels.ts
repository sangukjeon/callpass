// 화면 표시용 한국어 라벨·색 묶음(tone) (서버·브라우저 공용)
// tone: success | info | warn | violet | neutral | danger  → app/globals.css 의 .tone-* (대비 4.5:1 이상)
import type { CallStatus, Decision, ReservationStatus } from "./types";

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
