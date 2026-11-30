// 도구 인자의 날짜 검사 (순수 함수).
// LLM 이 연도를 잘못 넣어(예: 오늘이 2026-11-30 인데 "12월 1일"을 2025-12-01 로) 과거 날짜가 되면
// 정책 판정 전에 오늘 이후 가장 가까운 같은 월·일로 바로잡고, 그 이유를 판정 기록에 남긴다.
// 올해 날짜인데 이미 지난 날짜는 고치지 않는다 → 실행 단계에서 "오늘은 며칠"을 알려 주는 결과를 돌려준다.
import type { ToolRequest } from "./policy";
import { formatKoreanFullDate, isDateString, nearestUpcoming } from "./time";

/** date 인자를 받는 도구 */
export const DATE_TOOLS: ReadonlySet<string> = new Set(["check_availability", "hold_reservation", "cancel_reservation"]);

export interface DateFix {
  from: string;
  to: string;
  /** 판정 기록(actions_log.reason)에 덧붙이는 설명 */
  reason: string;
}

/** 연도만 틀려 과거가 된 날짜를 바로잡는다. 고칠 것이 없으면 fix 는 null, req 는 그대로. */
export function correctToolDate(req: ToolRequest, today: string): { req: ToolRequest; fix: DateFix | null } {
  const date = req.args?.date;
  if (!DATE_TOOLS.has(req.name) || !isDateString(date) || date >= today) return { req, fix: null };
  // 올해(또는 그 뒤) 연도인데 지난 날짜는 연도 문제가 아니다 → 고치지 않는다
  if (Number(date.slice(0, 4)) >= Number(today.slice(0, 4))) return { req, fix: null };
  const to = nearestUpcoming(date.slice(5), today);
  if (!to) return { req, fix: null };
  return {
    req: { ...req, args: { ...req.args, date: to } },
    fix: {
      from: date,
      to,
      reason: `날짜 보정 ${date} → ${to} (지난 연도로 들어온 날짜를 오늘(${today}) 이후 가장 가까운 날짜로 바로잡음)`,
    },
  };
}

/** 바로잡은 뒤에도 지난 날짜면 그 날짜를 돌려준다 */
export function pastToolDate(req: ToolRequest, today: string): string | null {
  const date = req.args?.date;
  return DATE_TOOLS.has(req.name) && isDateString(date) && date < today ? date : null;
}

/** 지난 날짜 요청에 LLM 에게 돌려줄 결과: 오늘 날짜를 알려 다시 계산하게 한다 */
export function pastDateMessage(date: string, today: string) {
  return {
    ok: false,
    code: "past_date",
    requested_date: date,
    today,
    today_text: formatKoreanFullDate(today),
    message: `요청한 날짜 ${date} 는 이미 지났습니다. 오늘은 ${formatKoreanFullDate(today)}(${today})입니다. 연도 없이 들은 날짜는 오늘 이후 가장 가까운 날짜로 다시 계산해 도구를 다시 부르고, 그래도 애매하면 상대에게 날짜를 다시 확인하세요.`,
  };
}
