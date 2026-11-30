// LLM 이 요청할 수 있는 도구 목록. LLM 은 이 도구를 "요청"만 하고,
// 실제 실행 여부는 lib/policy.ts 가 판정한다.

export const TOOL_NAMES = [
  "identify_caller",
  "get_store_info",
  "check_availability",
  "hold_reservation",
  "request_customer_confirm",
  "cancel_reservation",
  "transfer_to_human",
  "leave_callback",
  "end_call",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export function isKnownTool(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

/** 제공사 중립 도구 정의 (JSON Schema) */
export interface ToolDefinition {
  name: ToolName;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
}

const DATE = {
  type: "string",
  description: "방문 날짜 YYYY-MM-DD (한국 시간). 연도 없이 들은 날짜는 오늘 이후 가장 가까운 날짜로 연도를 채운다",
};
const TIME = { type: "string", description: "방문 시간 24시간제 HH:MM" };
const PARTY = { type: "integer", minimum: 1, description: "방문 인원 수" };

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: "identify_caller",
    description:
      "통화 상대를 판별한다. 통화 시작 시 가장 먼저 호출한다. 상대가 스스로 AI 비서/에이전트/자동 예약 서비스라고 밝히면 ai, 본인이 직접 전화한 사람이면 human, 판단이 어려우면 unsure.",
    parameters: {
      type: "object",
      properties: {
        caller_type: { type: "string", enum: ["ai", "human", "unsure"] },
        service_name: { type: "string", description: "AI 비서 서비스 이름 (예: 헬로비서)" },
        on_behalf_of: { type: "string", description: "AI 가 대신 전화한 실제 고객 이름" },
        purpose: { type: "string", description: "용건 요약 (예: 예약, 문의, 예약 취소)" },
      },
      required: ["caller_type"],
      additionalProperties: false,
    },
  },
  {
    name: "get_store_info",
    description:
      "사장님이 승인한 매장 정보를 조회한다. 메뉴·가격·영업시간·위치·주차·매장 규칙은 반드시 이 결과로만 답한다.",
    parameters: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          enum: ["menu", "hours", "location", "parking", "policy", "all"],
          description: "궁금한 주제",
        },
        question: { type: "string", description: "상대의 원래 질문" },
      },
      required: ["topic"],
      additionalProperties: false,
    },
  },
  {
    name: "check_availability",
    description: "해당 날짜·시간·인원으로 예약 가능한지 확인한다. 불가하면 가까운 대안 시간을 돌려준다.",
    parameters: {
      type: "object",
      properties: { date: DATE, time: TIME, party_size: PARTY },
      required: ["date", "time", "party_size"],
      additionalProperties: false,
    },
  },
  {
    name: "hold_reservation",
    description:
      "예약을 임시로 잡는다. 확정이 아니다: 일반 예약은 고객 본인 확인, 단체 예약은 사장님 승인 후 확정된다.",
    parameters: {
      type: "object",
      properties: {
        date: DATE,
        time: TIME,
        party_size: PARTY,
        customer_name: { type: "string", description: "예약자(실제 고객) 이름" },
        customer_phone: { type: "string", description: "고객 휴대폰 번호 (확인 링크 발송용)" },
        note: { type: "string", description: "요청 사항" },
      },
      required: ["date", "time", "party_size", "customer_name"],
      additionalProperties: false,
    },
  },
  {
    name: "request_customer_confirm",
    description: "이미 임시로 잡은 예약에 대해 고객 본인 확인 요청을 다시 보낸다.",
    parameters: {
      type: "object",
      properties: { reservation_id: { type: "string" } },
      required: ["reservation_id"],
      additionalProperties: false,
    },
  },
  {
    name: "cancel_reservation",
    description:
      "예약 취소를 요청한다. 사장님 승인 전에는 취소되지 않는다. 예약자 이름·전화번호·날짜로 대상을 지정한다.",
    parameters: {
      type: "object",
      properties: {
        reservation_id: { type: "string" },
        customer_name: { type: "string" },
        customer_phone: { type: "string" },
        date: DATE,
        all: { type: "boolean", description: "여러 예약을 한꺼번에 취소하려는 요청이면 true" },
        reason: { type: "string" },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "transfer_to_human",
    description: "매장 직원에게 통화를 넘긴다. 판단이 애매하거나 상대가 사람과 통화를 원하면 사용한다.",
    parameters: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
      additionalProperties: false,
    },
  },
  {
    name: "leave_callback",
    description: "매장에서 나중에 다시 전화하도록 콜백 요청을 남긴다.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        note: { type: "string", description: "콜백 시 확인할 내용" },
      },
      required: ["note"],
      additionalProperties: false,
    },
  },
  {
    name: "end_call",
    description: "용건이 끝났거나 더 도울 수 없을 때 통화를 끝낸다.",
    parameters: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
      additionalProperties: false,
    },
  },
];
