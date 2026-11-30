// 화면 표시용 한국어 라벨 (서버·브라우저 공용)
import type { CallStatus, Decision, ReservationStatus } from "./types";

export const DECISION_LABEL: Record<Decision, string> = {
  ALLOW: "허용",
  NEED_CUSTOMER: "고객 확인 필요",
  NEED_OWNER: "사장님 승인 필요",
  TRANSFER: "직원 연결",
  END_CALL: "통화 종료",
  DENY: "거부",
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

export const RESERVATION_STATUS_LABEL: Record<ReservationStatus, string> = {
  pending_customer: "고객 확인 대기",
  pending_owner: "사장님 승인 대기",
  confirmed: "확정",
  cancelled: "취소됨",
  rejected: "거절됨",
  expired: "만료",
};

export const RESERVATION_STATUS_CLASS: Record<ReservationStatus, string> = {
  pending_customer: "d-NEED_CUSTOMER",
  pending_owner: "d-NEED_OWNER",
  confirmed: "d-ALLOW",
  cancelled: "d-END_CALL",
  rejected: "d-DENY",
  expired: "d-END_CALL",
};

export const CALL_STATUS_CLASS: Record<CallStatus, string> = {
  active: "d-NEED_CUSTOMER",
  waiting_staff: "d-TRANSFER",
  staff_connected: "d-TRANSFER",
  callback: "d-NEED_OWNER",
  ended: "d-END_CALL",
};

export const CALLER_TYPE_LABEL: Record<string, string> = { ai: "AI 비서", human: "사람", unsure: "불확실" };
