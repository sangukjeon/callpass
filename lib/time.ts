// 한국 시간(KST) 기준 날짜/시간 유틸. 실제 시각은 clock 을 통해 읽어 테스트에서 고정할 수 있다.
import type { Weekday } from "./types";

export const TZ = "Asia/Seoul";

let clockOverride: Date | null = null;

/** 현재 시각. 테스트에서는 setClock 으로 고정한다 */
export function now(): Date {
  return clockOverride ? new Date(clockOverride.getTime()) : new Date();
}

export function setClock(d: Date | null): void {
  clockOverride = d ? new Date(d.getTime()) : null;
}

/** 테스트용: 고정된 시계를 ms 만큼 앞으로 */
export function advanceClock(ms: number): void {
  clockOverride = new Date(now().getTime() + ms);
}

export function nowIso(): string {
  return now().toISOString();
}

const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** YYYY-MM-DD (KST) */
export function kstDate(d: Date = now()): string {
  return dateFmt.format(d);
}

/** HH:MM (KST) */
export function kstTime(d: Date = now()): string {
  return timeFmt.format(d);
}

export const WEEKDAYS: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const WEEKDAY_KO: Record<Weekday, string> = {
  mon: "월",
  tue: "화",
  wed: "수",
  thu: "목",
  fri: "금",
  sat: "토",
  sun: "일",
};

export function isDateString(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isTimeString(s: unknown): s is string {
  return typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function weekdayOf(date: string): Weekday {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function fromMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** 2026-12-01 → "12월 1일(화)" */
export function formatKoreanDate(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}월 ${d}일(${WEEKDAY_KO[weekdayOf(date)]})`;
}

/** 19:00 → "저녁 7시", 12:30 → "낮 12시 30분" */
export function formatKoreanTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const period = h < 12 ? "오전" : h < 17 ? "낮" : "저녁";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${period} ${hour12}시${m ? ` ${m}분` : ""}`;
}

const WEEKDAY_FULL_KO: Record<Weekday, string> = {
  mon: "월요일",
  tue: "화요일",
  wed: "수요일",
  thu: "목요일",
  fri: "금요일",
  sat: "토요일",
  sun: "일요일",
};

/** 2026-11-30 → "2026년 11월 30일 월요일" */
export function formatKoreanFullDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일 ${WEEKDAY_FULL_KO[weekdayOf(date)]}`;
}

/** 연도 없이 들은 월·일("MM-DD") → 오늘 이후(오늘 포함) 가장 가까운 날짜 (2월 29일은 다음 윤년). 없는 날짜면 null */
export function nearestUpcoming(monthDay: string, today: string): string | null {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1, year + 2, year + 3, year + 4]) {
    const c = `${y}-${monthDay}`;
    if (isDateString(c) && c >= today) return c;
  }
  return null;
}
