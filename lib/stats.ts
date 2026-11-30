// 대시보드 통계 (순수 함수). 숫자는 실제 actions_log · calls 에서 계산한다.
import type { ActionLog, Call, Decision } from "./types";
import { DECISIONS } from "./types";
import { kstDate } from "./time";

export interface DashboardStats {
  totals: {
    /** 받은 전화 */
    calls: number;
    /** AI 비서 전화 (발신자 판별 ai) */
    ai_calls: number;
    /** 막은 행동: DENY 판정 + 사장님·고객이 거부한 요청 */
    blocked: number;
    /** 직원 연결: TRANSFER 판정이 난 통화 수 */
    transfers: number;
  };
  by_decision: Record<Decision, number>;
  /** AI 비서 서비스별 통화 수 (많은 순) */
  by_service: { name: string; calls: number }[];
  /** 정책 엔진 오늘 상태 (KST) */
  today: { date: string; decisions: number; blocked: number; last_decision_at: string | null };
}

type CallLike = Pick<Call, "id" | "caller_type" | "service_name">;
type ActionLike = Pick<ActionLog, "call_id" | "decision" | "status" | "created_at">;

export function isBlocked(a: Pick<ActionLog, "decision" | "status">): boolean {
  return a.decision === "DENY" || a.status === "rejected";
}

export function computeStats(calls: CallLike[], actions: ActionLike[], now: Date): DashboardStats {
  const by_decision = Object.fromEntries(DECISIONS.map((d) => [d, 0])) as Record<Decision, number>;
  const transferCalls = new Set<string>();
  let blocked = 0;
  const today = kstDate(now);
  let todayDecisions = 0;
  let todayBlocked = 0;
  let last: string | null = null;
  for (const a of actions) {
    by_decision[a.decision] = (by_decision[a.decision] ?? 0) + 1;
    if (a.decision === "TRANSFER" && a.call_id) transferCalls.add(a.call_id);
    const b = isBlocked(a);
    if (b) blocked++;
    if (kstDate(new Date(a.created_at)) === today) {
      todayDecisions++;
      if (b) todayBlocked++;
    }
    if (!last || Date.parse(a.created_at) > Date.parse(last)) last = a.created_at;
  }
  const services = new Map<string, number>();
  let ai = 0;
  for (const c of calls) {
    if (c.caller_type !== "ai") continue;
    ai++;
    const name = c.service_name?.trim() || "이름 없음";
    services.set(name, (services.get(name) ?? 0) + 1);
  }
  return {
    totals: { calls: calls.length, ai_calls: ai, blocked, transfers: transferCalls.size },
    by_decision,
    by_service: [...services.entries()]
      .map(([name, n]) => ({ name, calls: n }))
      .sort((x, y) => y.calls - x.calls || x.name.localeCompare(y.name, "ko")),
    today: { date: today, decisions: todayDecisions, blocked: todayBlocked, last_decision_at: last },
  };
}
