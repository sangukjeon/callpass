// 시연용 시드 데이터. supabase/schema.sql 의 시드와 같은 내용을 유지한다.
import type { DayHours, MenuItem, Reservation, Store, StoreProfile } from "../types";
import { addDays, nowIso } from "../time";
import { nextOpenDates } from "../availability";

export const DEMO_STORE_ID = "11111111-1111-4111-8111-111111111111";

export const DEMO_HOURS: DayHours[] = [
  { day: "mon", closed: true },
  { day: "tue", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
  { day: "wed", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
  { day: "thu", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
  { day: "fri", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
  { day: "sat", closed: false, open: "11:00", close: "21:00" },
  { day: "sun", closed: false, open: "11:00", close: "21:00" },
];

export const DEMO_MENU: MenuItem[] = [
  { name: "된장찌개", price: 9000, category: "식사", description: "직접 담근 된장" },
  { name: "김치찌개", price: 9000, category: "식사" },
  { name: "제육볶음", price: 11000, category: "식사" },
  { name: "소담 한상차림(2인)", price: 32000, category: "정식", description: "찌개·제육·생선구이·반찬 7종" },
  { name: "해물파전", price: 16000, category: "안주" },
  { name: "공기밥", price: 1000, category: "추가" },
];

export function buildSeed(today: string): {
  stores: Store[];
  profiles: StoreProfile[];
  reservations: Reservation[];
} {
  const ts = nowIso();
  const store: Store = {
    id: DEMO_STORE_ID,
    name: "소담식당",
    allow_ai_calls: true,
    group_threshold: 6,
    max_turns: 12,
    created_at: ts,
  };
  const profile: StoreProfile = {
    store_id: DEMO_STORE_ID,
    approved: true,
    approved_at: ts,
    description: "시연용 가상 한식당입니다. 집밥 스타일 찌개와 한상차림이 대표 메뉴입니다.",
    address: "서울시 성동구 예시로 12, 1층 (시연용 가상 주소)",
    phone: "02-000-0000",
    parking: "건물 뒤 전용 주차 2대, 2시간 무료",
    notes: "콜키지 불가. 반려동물 동반 불가. 단체석(최대 12명) 있음. 유아용 의자 2개.",
    seats: 24,
    menu: DEMO_MENU,
    hours: DEMO_HOURS,
    source: "seed",
    updated_at: ts,
  };
  // 내일부터 영업일 기준으로 예약 4건
  const days = nextOpenDates(profile, addDays(today, 1), 3);
  const mk = (
    n: number,
    name: string,
    phone: string,
    size: number,
    dayIdx: number,
    time: string,
    source: string,
    note: string | null,
  ): Reservation => ({
    id: `22222222-2222-4222-8222-00000000000${n}`,
    store_id: DEMO_STORE_ID,
    customer_name: name,
    customer_phone: phone,
    party_size: size,
    reserved_date: days[dayIdx],
    reserved_time: time,
    status: "confirmed",
    source_agent: source,
    call_id: null,
    note,
    created_at: ts,
    updated_at: ts,
  });
  return {
    stores: [store],
    profiles: [profile],
    reservations: [
      mk(1, "김민수", "010-1111-2222", 4, 0, "18:00", "phone", "창가 자리 요청"),
      mk(2, "이서연", "010-3333-4444", 2, 0, "19:30", "AI:헬로비서", null),
      mk(3, "박지훈", "010-5555-6666", 8, 1, "12:00", "walk-in", "회사 점심 모임"),
      mk(4, "최유나", "010-7777-8888", 3, 2, "18:30", "AI:콜메이트", "유아 의자 1개"),
    ],
  };
}
