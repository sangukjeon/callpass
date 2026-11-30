// 예약 가능 여부 계산 (순수 함수). 승인된 매장 정보의 영업시간·좌석 수만 사용한다.
import type { DayHours, Reservation, StoreProfile } from "./types";
import { ACTIVE_RESERVATION_STATUSES } from "./types";
import {
  formatKoreanDate,
  fromMinutes,
  isDateString,
  isTimeString,
  kstDate,
  kstTime,
  toMinutes,
  weekdayOf,
  WEEKDAY_KO,
} from "./time";

/** 한 예약이 좌석을 점유하는 시간(분) */
export const SEATING_MINUTES = 120;
/** 마감 몇 분 전까지 예약을 받는지 */
export const LAST_BOOKING_BEFORE_CLOSE_MIN = 60;
/** 오늘 예약은 지금부터 최소 몇 분 뒤여야 하는지 */
export const MIN_LEAD_MINUTES = 30;
const SLOT_STEP_MIN = 30;

export type AvailabilityCode =
  | "available"
  | "invalid_input"
  | "not_approved"
  | "past"
  | "closed_day"
  | "outside_hours"
  | "break_time"
  | "full";

export interface AvailabilityResult {
  available: boolean;
  code: AvailabilityCode;
  reason: string;
  date?: string;
  time?: string;
  party_size?: number;
  remaining_seats?: number;
  alternatives?: string[];
}

export function hoursFor(profile: StoreProfile, date: string): DayHours | undefined {
  const day = weekdayOf(date);
  return profile.hours.find((h) => h.day === day);
}

function slotProblem(
  hours: DayHours | undefined,
  date: string,
  time: string,
  now: Date,
): { code: AvailabilityCode; reason: string } | null {
  const today = kstDate(now);
  if (date < today || (date === today && toMinutes(time) < toMinutes(kstTime(now)) + MIN_LEAD_MINUTES)) {
    return { code: "past", reason: "이미 지났거나 너무 임박한 시간입니다" };
  }
  if (!hours || hours.closed || !hours.open || !hours.close) {
    return { code: "closed_day", reason: `${WEEKDAY_KO[weekdayOf(date)]}요일은 휴무입니다` };
  }
  const t = toMinutes(time);
  const open = toMinutes(hours.open);
  const lastBooking = toMinutes(hours.close) - LAST_BOOKING_BEFORE_CLOSE_MIN;
  if (t < open || t > lastBooking) {
    return {
      code: "outside_hours",
      reason: `예약 가능 시간은 ${hours.open}~${fromMinutes(lastBooking)} 입니다`,
    };
  }
  if (hours.break_start && hours.break_end) {
    const bs = toMinutes(hours.break_start);
    const be = toMinutes(hours.break_end);
    if (t >= bs && t < be) {
      return { code: "break_time", reason: `${hours.break_start}~${hours.break_end} 는 브레이크 타임입니다` };
    }
  }
  return null;
}

function occupiedSeats(reservations: Reservation[], date: string, time: string): number {
  const t = toMinutes(time);
  return reservations
    .filter(
      (r) =>
        r.reserved_date === date &&
        ACTIVE_RESERVATION_STATUSES.includes(r.status) &&
        Math.abs(toMinutes(r.reserved_time) - t) < SEATING_MINUTES,
    )
    .reduce((sum, r) => sum + r.party_size, 0);
}

function fits(
  profile: StoreProfile,
  reservations: Reservation[],
  date: string,
  time: string,
  partySize: number,
  now: Date,
): boolean {
  if (slotProblem(hoursFor(profile, date), date, time, now)) return false;
  return profile.seats - occupiedSeats(reservations, date, time) >= partySize;
}

/** 같은 날 가장 가까운 가능 시간 최대 3개 */
export function findAlternatives(
  profile: StoreProfile,
  reservations: Reservation[],
  date: string,
  time: string,
  partySize: number,
  now: Date,
): string[] {
  const hours = hoursFor(profile, date);
  if (!hours || hours.closed || !hours.open || !hours.close) return [];
  const target = isTimeString(time) ? toMinutes(time) : toMinutes(hours.open);
  const candidates: string[] = [];
  for (
    let m = toMinutes(hours.open);
    m <= toMinutes(hours.close) - LAST_BOOKING_BEFORE_CLOSE_MIN;
    m += SLOT_STEP_MIN
  ) {
    const slot = fromMinutes(m);
    if (slot !== time && fits(profile, reservations, date, slot, partySize, now)) candidates.push(slot);
  }
  return candidates
    .sort((a, b) => Math.abs(toMinutes(a) - target) - Math.abs(toMinutes(b) - target))
    .slice(0, 3)
    .sort();
}

export function checkAvailability(
  profile: StoreProfile | null,
  reservations: Reservation[],
  input: { date: unknown; time: unknown; party_size: number | null },
  now: Date,
): AvailabilityResult {
  if (!profile || !profile.approved) {
    return {
      available: false,
      code: "not_approved",
      reason: "사장님이 승인한 매장 정보(영업시간·좌석)가 없어 예약 가능 여부를 확인할 수 없습니다",
    };
  }
  const { date, time, party_size } = input;
  if (!isDateString(date) || !isTimeString(time) || party_size === null) {
    return {
      available: false,
      code: "invalid_input",
      reason: "날짜(YYYY-MM-DD), 시간(HH:MM), 인원을 정확히 알려주세요",
    };
  }
  const base = { date, time, party_size };
  const problem = slotProblem(hoursFor(profile, date), date, time, now);
  if (problem) {
    return {
      ...base,
      available: false,
      ...problem,
      reason: `${formatKoreanDate(date)} ${time}: ${problem.reason}`,
      alternatives: findAlternatives(profile, reservations, date, time, party_size, now),
    };
  }
  const remaining = profile.seats - occupiedSeats(reservations, date, time);
  if (remaining < party_size) {
    return {
      ...base,
      available: false,
      code: "full",
      reason: `${formatKoreanDate(date)} ${time} 은 남은 좌석(${Math.max(remaining, 0)}석)이 부족합니다`,
      remaining_seats: Math.max(remaining, 0),
      alternatives: findAlternatives(profile, reservations, date, time, party_size, now),
    };
  }
  return {
    ...base,
    available: true,
    code: "available",
    reason: `${formatKoreanDate(date)} ${time} ${party_size}명 예약 가능`,
    remaining_seats: remaining,
  };
}

/** 영업시간 표를 사람이 읽는 문장으로 */
export function describeHours(profile: StoreProfile): string {
  return profile.hours
    .map((h) => {
      const day = WEEKDAY_KO[h.day];
      if (h.closed || !h.open || !h.close) return `${day} 휴무`;
      const brk = h.break_start && h.break_end ? ` (브레이크 ${h.break_start}~${h.break_end})` : "";
      return `${day} ${h.open}~${h.close}${brk}`;
    })
    .join(", ");
}

/** 오늘(포함) 이후 영업하는 날짜 n 개 */
export function nextOpenDates(profile: Pick<StoreProfile, "hours">, fromDate: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < 60 && out.length < n; i++) {
    const d = new Date(`${fromDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const date = d.toISOString().slice(0, 10);
    const h = profile.hours.find((x) => x.day === weekdayOf(date));
    if (h && !h.closed && h.open && h.close) out.push(date);
  }
  return out;
}
