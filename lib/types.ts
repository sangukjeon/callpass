// 콜패스 공용 타입. DB 컬럼 이름과 1:1 로 맞춘다 (supabase/schema.sql 참고).

export type CallerType = "ai" | "human" | "unsure";

/** 정책 엔진 판정 6종 */
export type Decision =
  | "ALLOW"
  | "NEED_CUSTOMER"
  | "NEED_OWNER"
  | "TRANSFER"
  | "END_CALL"
  | "DENY";

export const DECISIONS: readonly Decision[] = [
  "ALLOW",
  "NEED_CUSTOMER",
  "NEED_OWNER",
  "TRANSFER",
  "END_CALL",
  "DENY",
] as const;

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface Store {
  id: string;
  name: string;
  allow_ai_calls: boolean;
  /** 이 인원 이상이면 단체 예약 → 사장님 승인 필요 */
  group_threshold: number;
  /** 한 통화에서 허용하는 최대 대화 턴(발신자 발화 수) */
  max_turns: number;
  created_at: string;
}

export interface MenuItem {
  name: string;
  price: number | null;
  description?: string;
  category?: string;
}

export interface DayHours {
  day: Weekday;
  closed: boolean;
  open?: string; // HH:MM
  close?: string; // HH:MM
  break_start?: string;
  break_end?: string;
}

export interface StoreProfile {
  store_id: string;
  /** 사장님 승인 여부. false 면 콜패스는 매장 정보를 답하지 않는다 */
  approved: boolean;
  approved_at: string | null;
  description: string;
  address: string;
  phone: string;
  parking: string;
  notes: string;
  seats: number;
  menu: MenuItem[];
  hours: DayHours[];
  source: string;
  updated_at: string;
}

export type ReservationStatus =
  | "pending_customer"
  | "pending_owner"
  | "confirmed"
  | "cancelled"
  | "rejected"
  | "expired";

/** 좌석을 차지하는 예약 상태 */
export const ACTIVE_RESERVATION_STATUSES: readonly ReservationStatus[] = [
  "pending_customer",
  "pending_owner",
  "confirmed",
];

export interface Reservation {
  id: string;
  store_id: string;
  customer_name: string;
  customer_phone: string | null;
  party_size: number;
  reserved_date: string; // YYYY-MM-DD (KST)
  reserved_time: string; // HH:MM
  status: ReservationStatus;
  /** 예약을 만든 출처: phone, walk-in, AI:<서비스명> 등 */
  source_agent: string;
  call_id: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export type CallStatus =
  | "active" // AI(콜패스) 응대 중
  | "waiting_staff" // 직원 연결 대기 (30초)
  | "staff_connected" // 직원이 직접 통화 중, AI 빠짐
  | "callback" // 콜백 요청으로 종료
  | "ended";

export interface TranscriptEntry {
  at: string;
  role: "caller" | "callpass" | "staff" | "system";
  text: string;
  /** 이 발화 직전에 내려진 정책 판정(actions_log.id). 화면에서 턴별 판정을 정확히 보여주기 위함 */
  action_ids?: string[];
}

export interface CallbackInfo {
  name: string | null;
  phone: string | null;
  note: string;
  reason: string;
  requested_at: string;
  done: boolean;
}

// ---- LLM 대화 기록 (제공사 중립 형식) ----
export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
  isError?: boolean;
}

export type ChatItem =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text: string;
      toolCalls: ToolCall[];
      /** 제공사 원본 응답(예: Anthropic content 블록). 같은 제공사로 그대로 재전송한다 */
      raw?: { provider: string; content: unknown };
    }
  | { role: "tool"; results: ToolResult[] };

export interface Call {
  id: string;
  store_id: string;
  status: CallStatus;
  /** 시뮬레이터가 흉내 내는 발신 번호 (실제 전화망 미사용) */
  caller_number: string | null;
  caller_type: CallerType | null;
  service_name: string | null;
  on_behalf_of: string | null;
  purpose: string | null;
  unsure_count: number;
  turn_count: number;
  /** 통화 기준일(KST). 시스템 프롬프트를 통화 내내 고정하기 위해 저장 */
  call_date: string;
  transcript: TranscriptEntry[];
  llm_history: ChatItem[];
  result: string | null;
  callback: CallbackInfo | null;
  transfer_requested_at: string | null;
  staff_joined_at: string | null;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
}

export type ActionStatus =
  | "executed" // 바로 실행됨
  | "pending" // 고객 확인 또는 사장님 승인 대기
  | "approved"
  | "rejected"
  | "blocked" // DENY 로 실행 안 됨
  | "failed"; // 허용됐지만 실행 중 조건 불충족(예: 만석)

export interface ActionLog {
  id: string;
  store_id: string;
  call_id: string | null;
  tool: string;
  args: Record<string, unknown>;
  decision: Decision;
  rule: string;
  reason: string;
  status: ActionStatus;
  result: Record<string, unknown> | null;
  created_at: string;
  resolved_at: string | null;
}

export type ConfirmationStatus = "pending" | "approved" | "rejected" | "expired";

export interface Confirmation {
  id: string;
  token: string;
  store_id: string;
  reservation_id: string;
  call_id: string | null;
  status: ConfirmationStatus;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}
