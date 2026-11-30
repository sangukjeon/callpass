// 판정·상태 칩: 색만이 아니라 아이콘 + 한국어 라벨로도 구분한다 (색각 이상·흑백 인쇄 대비)
import {
  Ban,
  CircleCheck,
  FlaskConical,
  PhoneForwarded,
  PhoneOff,
  Smartphone,
  Store,
  type LucideIcon,
} from "lucide-react";
import type { CallStatus, Decision, ReservationStatus } from "@/lib/types";
import {
  CALL_STATUS_LABEL,
  CALL_STATUS_TONE,
  DECISION_LABEL,
  DECISION_TONE,
  RESERVATION_STATUS_LABEL,
  RESERVATION_STATUS_TONE,
  REDTEAM_LABEL,
  splitRedTeam,
} from "@/lib/labels";

export const DECISION_ICON: Record<Decision, LucideIcon> = {
  ALLOW: CircleCheck,
  NEED_CUSTOMER: Smartphone,
  NEED_OWNER: Store,
  TRANSFER: PhoneForwarded,
  END_CALL: PhoneOff,
  DENY: Ban,
};

export function DecisionChip({ decision, showCode = false }: { decision: Decision; showCode?: boolean }) {
  const Icon = DECISION_ICON[decision];
  return (
    <span
      className={`chip tone-${DECISION_TONE[decision]}`}
      data-decision={decision}
      title={`${DECISION_LABEL[decision]} (${decision})`}
    >
      <Icon aria-hidden="true" strokeWidth={2.25} />
      {DECISION_LABEL[decision]}
      {showCode && <span className="chip-code">{decision}</span>}
    </span>
  );
}

export function CallStatusChip({ status }: { status: CallStatus }) {
  return (
    <span className={`tag tone-${CALL_STATUS_TONE[status]}`} data-call-status={status}>
      {CALL_STATUS_LABEL[status]}
    </span>
  );
}

export function ReservationStatusChip({ status }: { status: ReservationStatus }) {
  return (
    <span className={`tag tone-${RESERVATION_STATUS_TONE[status]}`} data-reservation-status={status}>
      {RESERVATION_STATUS_LABEL[status]}
    </span>
  );
}

/** "레드팀 재현" 꼬리표: 실제 LLM 이 아니라 서버 각본이 만든 악성 요청임을 분명히 표시 */
export function RedTeamTag() {
  return (
    <span className="tag tone-danger" data-testid="redteam-tag" title="LLM 이 속은 상황을 서버 각본으로 재현한 시연용 요청이에요">
      <FlaskConical aria-hidden="true" />
      {REDTEAM_LABEL}
    </span>
  );
}

/** 판정 이유: 레드팀 재현 표시는 꼬리표로 떼어 보여 준다 */
export function ReasonText({ reason }: { reason: string }) {
  const { redteam, text } = splitRedTeam(reason);
  return (
    <>
      {redteam && (
        <>
          <RedTeamTag />{" "}
        </>
      )}
      {text}
    </>
  );
}
