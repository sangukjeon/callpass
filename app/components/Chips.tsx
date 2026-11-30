import type { CallStatus, Decision, ReservationStatus } from "@/lib/types";
import {
  CALL_STATUS_CLASS,
  CALL_STATUS_LABEL,
  DECISION_LABEL,
  RESERVATION_STATUS_CLASS,
  RESERVATION_STATUS_LABEL,
} from "@/lib/labels";

export function DecisionChip({ decision }: { decision: Decision }) {
  return (
    <span className={`chip d-${decision}`} data-decision={decision}>
      {decision} · {DECISION_LABEL[decision]}
    </span>
  );
}

export function CallStatusChip({ status }: { status: CallStatus }) {
  return (
    <span className={`chip ${CALL_STATUS_CLASS[status]}`} data-call-status={status}>
      {CALL_STATUS_LABEL[status]}
    </span>
  );
}

export function ReservationStatusChip({ status }: { status: ReservationStatus }) {
  return (
    <span className={`chip ${RESERVATION_STATUS_CLASS[status]}`} data-reservation-status={status}>
      {RESERVATION_STATUS_LABEL[status]}
    </span>
  );
}
