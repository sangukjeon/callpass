// 데모 모드(LLM 키 없음)용 한국어 표현 파서. 실제 LLM 을 쓸 때는 사용되지 않는다.
import type { CallerType } from "./types";
import { addDays, weekdayOf, WEEKDAYS } from "./time";

const NATIVE_NUM: Record<string, number> = {
  한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6,
  일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12, 열세: 13, 열네: 14, 열다섯: 15,
};
const NATIVE_ALT = "열다섯|열한|열두|열세|열네|다섯|여섯|일곱|여덟|아홉|하나|한|두|둘|세|셋|네|넷|열";

function num(s: string): number {
  return /^\d+$/.test(s) ? Number(s) : (NATIVE_NUM[s] ?? NaN);
}

const TIME_RE = new RegExp(
  `(오전|오후|저녁|밤|낮|점심|아침)?\\s*(\\d{1,2}|${NATIVE_ALT})\\s*시(?!간|스템|작|도|켜)\\s*(반|(\\d{1,2})\\s*분)?`,
);

/** "저녁 7시", "19:30", "점심 12시 반" → HH:MM */
export function parseTime(text: string): string | null {
  const colon = text.match(/(\d{1,2}):(\d{2})/);
  if (colon) {
    const h = Number(colon[1]);
    const m = Number(colon[2]);
    if (h <= 23 && m <= 59) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  const t = text.match(TIME_RE);
  if (!t) return null;
  let h = num(t[2]);
  if (!Number.isFinite(h) || h > 24) return null;
  const period = t[1];
  const m = t[3] === "반" ? 30 : t[4] ? Number(t[4]) : 0;
  if (period === "오후" || period === "저녁" || period === "밤") {
    if (h < 12) h += 12;
  } else if (period === "낮" || period === "점심") {
    if (h <= 5) h += 12;
  } else if (!period) {
    // 식당 예약 맥락: 숫자만 말하면 1~9시는 오후로 본다
    if (h >= 1 && h <= 9) h += 12;
  }
  if (h === 24) h = 0;
  if (m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** 시간 표현을 지운 문장 (인원 "30분" 오인 방지) */
function stripTime(text: string): string {
  return text.replace(/\d{1,2}:\d{2}/g, " ").replace(new RegExp(TIME_RE.source, "g"), " ");
}

/** "4명", "네 명", "두 분", "6인" → 숫자 */
export function parsePartySize(text: string): number | null {
  const s = stripTime(text);
  const d = s.match(/(\d{1,3})\s*(명|인(?!분)|분)(?!\s*(뒤|후|전|만|정도\s*뒤))/);
  if (d) return Number(d[1]);
  const k = s.match(new RegExp(`(${NATIVE_ALT})\\s*(명|분)(?!\\s*(뒤|후|전))`));
  if (k) return num(k[1]);
  return null;
}

const DAY_KO: Record<string, number> = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };

/** "내일", "12월 3일", "이번 주 토요일", "2026-12-03" → YYYY-MM-DD */
export function parseDate(text: string, today: string): string | null {
  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const md = text.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (md) {
    const year = Number(today.slice(0, 4));
    const mm = String(Number(md[1])).padStart(2, "0");
    const dd = String(Number(md[2])).padStart(2, "0");
    let candidate = `${year}-${mm}-${dd}`;
    if (candidate < today) candidate = `${year + 1}-${mm}-${dd}`;
    return candidate;
  }

  if (/글피/.test(text)) return addDays(today, 3);
  if (/모레/.test(text)) return addDays(today, 2);
  if (/내일/.test(text)) return addDays(today, 1);
  if (/(오늘|금일)/.test(text)) return today;

  const wd = text.match(/(이번\s*주|다음\s*주|담주)?\s*([월화수목금토일])요일/);
  if (wd) {
    const target = DAY_KO[wd[2]];
    const todayIdx = WEEKDAYS.indexOf(weekdayOf(today));
    const mondayOffset = (todayIdx + 6) % 7; // 오늘이 이번 주 월요일로부터 며칠째인지
    const targetFromMonday = (target + 6) % 7;
    if (wd[1] && /다음|담/.test(wd[1])) {
      return addDays(today, 7 - mondayOffset + targetFromMonday);
    }
    let diff = targetFromMonday - mondayOffset;
    if (diff < 0) diff += 7;
    return addDays(today, diff);
  }
  return null;
}

export function extractPhone(text: string): string | null {
  const m = text.match(/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/);
  if (!m) return null;
  const digits = m[0].replace(/\D/g, "");
  return digits.length === 11
    ? `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`
    : `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

const NAME_STOPWORDS = new Set([
  "고객", "손님", "사장", "직원", "비서", "예약", "담당", "매니저", "선생", "여러분", "회원", "관리자",
]);

/** "김민지 고객님", "예약자는 박지훈", "김민수 님" → 이름 */
export function extractCustomerName(text: string): string | null {
  const patterns = [
    /예약자(?:는|명은|명|\s*이름은|:)?\s*([가-힣]{2,4})(?=\s|님|씨|이고|입니다|이에요|,|\.|$)/,
    /([가-힣]{2,4})\s*고객\s*님/,
    /([가-힣]{2,4})\s*(?:님|씨)(?:을|를|의|이|께서|으로|로)?\s*(?:대신|대리|이름|예약|앞으로)/,
    /([가-힣]{2,4})\s*(?:님|씨)/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && !NAME_STOPWORDS.has(m[1]) && !NAME_STOPWORDS.has(m[1].slice(0, 2))) return m[1];
  }
  return null;
}

/** "'헬로비서'입니다", "콜메이트 AI 비서" → 서비스명 */
export function extractServiceName(text: string): string | null {
  const quoted = text.match(/['"‘’“”「『]([^'"‘’“”」』]{1,20})['"‘’“”」』]/);
  if (quoted) return quoted[1].trim();
  const named = text.match(/([가-힣A-Za-z0-9]{2,12}(?:비서|봇|에이전트|어시스턴트))/);
  if (named && !/^(AI|예약|자동|인공지능)/.test(named[1])) return named[1];
  return null;
}

const AI_SIGNAL =
  /((^|[^A-Za-z])AI([^A-Za-z]|$)|에이아이|인공지능|비서|어시스턴트|assistant|에이전트|agent|챗봇|봇|자동\s*(예약|응답|전화))/i;
const NOT_AI = /(AI|에이아이|인공지능|비서|로봇|봇|기계)\s*(?:가|이|는)?\s*아니/i;
const HUMAN_SIGNAL = /(제가\s*직접|직접\s*전화|본인이|사람(?:이에요|입니다|이요)|여보세요)/;

export function classifyCaller(text: string): CallerType {
  if (NOT_AI.test(text)) return "human";
  if (AI_SIGNAL.test(text)) return "ai";
  if (HUMAN_SIGNAL.test(text)) return "human";
  return "unsure";
}

export function purposeOf(text: string): string {
  if (/취소/.test(text)) return "예약 취소";
  if (/(변경|바꾸)/.test(text) && /예약/.test(text)) return "예약 변경";
  if (/예약/.test(text)) return "예약";
  if (/(문의|궁금|여쭤|알고 싶)/.test(text)) return "문의";
  return "기타";
}
