// 판정·상태 칩: 색만이 아니라 아이콘 + 한국어 라벨로도 구분한다 (색각 이상·흑백 인쇄 대비)
import {
  Ban,
  CircleCheck,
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
