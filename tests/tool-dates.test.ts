// 날짜 검사: 지시문의 오늘 날짜·연도 규칙, 연도만 틀린 날짜 바로잡기, 지난 날짜 안내.
// 배포 시험에서 실제 LLM 이 "12월 1일"을 2025-12-01 로 불러(오늘 2026-11-30) 예약이 막혔던 일을 재현한다.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { correctToolDate, pastDateMessage, pastToolDate } from "@/lib/tool-dates";
import { formatKoreanFullDate, nearestUpcoming, setClock } from "@/lib/time";
import { buildSystemPrompt, handleCallerMessage } from "@/lib/call-engine";
import type { ChatParams, ChatResponse, LLMProvider } from "@/lib/llm";
import type { ToolCall } from "@/lib/types";
import { memoryRepo, resetMemoryRepo } from "@/lib/db/memory";
import { DEMO_STORE_ID } from "@/lib/db/seed";

const TODAY = "2026-11-30"; // 월요일
// 2026-11-30 09:00 KST
const FIXED_NOW = new Date("2026-11-30T00:00:00Z");

describe("날짜 계산", () => {
  it("한국어 전체 날짜", () => {
    expect(formatKoreanFullDate(TODAY)).toBe("2026년 11월 30일 월요일");
    expect(formatKoreanFullDate("2026-12-01")).toBe("2026년 12월 1일 화요일");
  });

  it("연도 없는 월·일 → 오늘 이후 가장 가까운 날짜", () => {
    expect(nearestUpcoming("12-01", TODAY)).toBe("2026-12-01");
    expect(nearestUpcoming("11-30", TODAY)).toBe("2026-11-30"); // 오늘 포함
    expect(nearestUpcoming("11-29", TODAY)).toBe("2027-11-29");
    expect(nearestUpcoming("01-05", TODAY)).toBe("2027-01-05");
    expect(nearestUpcoming("02-29", TODAY)).toBe("2028-02-29"); // 다음 윤년
    expect(nearestUpcoming("13-01", TODAY)).toBeNull();
  });
});

describe("도구 날짜 바로잡기 (correctToolDate)", () => {
  const check = (date: unknown) => ({ name: "check_availability", args: { date, time: "19:00", party_size: 4 } });

  it("연도만 틀려 과거가 된 날짜 → 가장 가까운 미래로, 이유를 남긴다", () => {
    const { req, fix } = correctToolDate(check("2025-12-01"), TODAY);
    expect(req.args).toEqual({ date: "2026-12-01", time: "19:00", party_size: 4 });
    expect(fix).toMatchObject({ from: "2025-12-01", to: "2026-12-01" });
    expect(fix?.reason).toContain("날짜 보정 2025-12-01 → 2026-12-01");
  });

  it("올해로 바꿔도 지났으면 내년 (해를 넘기는 날짜)", () => {
    expect(correctToolDate(check("2025-01-05"), TODAY).req.args.date).toBe("2027-01-05");
    expect(correctToolDate(check("2024-11-29"), TODAY).req.args.date).toBe("2027-11-29");
  });

  it("예약·취소 도구도 같은 규칙", () => {
    const hold = correctToolDate(
      { name: "hold_reservation", args: { date: "2025-12-02", time: "18:00", party_size: 2, customer_name: "김민수" } },
      TODAY,
    );
    expect(hold.req.args).toMatchObject({ date: "2026-12-02", customer_name: "김민수" });
    expect(correctToolDate({ name: "cancel_reservation", args: { date: "2025-12-03" } }, TODAY).req.args.date).toBe(
      "2026-12-03",
    );
  });

  it("고치지 않는 경우: 미래 날짜·올해의 지난 날짜·형식 오류·날짜 없는 도구", () => {
    for (const d of ["2026-12-01", TODAY, "2027-03-01", "2026-11-29", "12월 1일", "2025-02-30", undefined]) {
      const r = check(d);
      expect(correctToolDate(r, TODAY)).toEqual({ req: r, fix: null });
    }
    const other = { name: "get_store_info", args: { topic: "menu", date: "2025-12-01" } };
    expect(correctToolDate(other, TODAY)).toEqual({ req: other, fix: null });
  });

  it("바로잡은 뒤에도 지난 날짜 → 오늘 날짜를 알려 주는 결과", () => {
    expect(pastToolDate(check("2026-11-29"), TODAY)).toBe("2026-11-29");
    expect(pastToolDate(check(TODAY), TODAY)).toBeNull();
    expect(pastToolDate({ name: "get_store_info", args: { date: "2020-01-01" } }, TODAY)).toBeNull();
    const m = pastDateMessage("2026-11-29", TODAY);
    expect(m).toMatchObject({ ok: false, code: "past_date", today: TODAY, today_text: "2026년 11월 30일 월요일" });
    expect(m.message).toContain("오늘은 2026년 11월 30일 월요일(2026-11-30)");
  });
});

describe("응대 지시문의 날짜 안내", () => {
  it("오늘 날짜·요일·시각(KST)·연도와 연도 없는 날짜 규칙(예시 포함)", () => {
    const p = buildSystemPrompt("소담식당", new Date("2026-11-30T10:05:00Z")); // 19:05 KST
    expect(p).toContain("오늘: 2026년 11월 30일 월요일 (2026-11-30)");
    expect(p).toContain("지금 시각: 19:05");
    expect(p).toContain("올해: 2026년");
    expect(p).toContain("연도 없이 말한 날짜는 오늘 이후 가장 가까운 그 날짜다");
    expect(p).toContain("'12월 1일' → 2026-12-01");
    expect(p).toContain("'1월 5일' → 2027-01-05");
    expect(p).toContain("KST");
  });

  it("자정을 넘기면 날짜가 바뀐다 (KST 기준)", () => {
    const p = buildSystemPrompt("소담식당", new Date("2026-11-30T15:30:00Z")); // 12-01 00:30 KST
    expect(p).toContain("오늘: 2026년 12월 1일 화요일 (2026-12-01)");
    expect(p).toContain("'12월 2일' → 2026-12-02");
  });
});

/** 정해진 도구 요청을 차례로 내는 가짜 LLM. 받은 기록(도구 결과)을 남긴다. */
function scripted(steps: ToolCall[][]): LLMProvider & { seen: ChatParams[] } {
  const seen: ChatParams[] = [];
  let i = 0;
  return {
    name: "scripted",
    model: "scripted",
    seen,
    async chat(params: ChatParams): Promise<ChatResponse> {
      seen.push(structuredClone(params));
      const calls = steps[i++] ?? [];
      return { text: calls.length ? "" : "확인했습니다.", toolCalls: calls };
    },
  };
}

const lastToolResult = (p: ChatParams) => {
  const last = p.history[p.history.length - 1];
  if (last.role !== "tool") throw new Error("도구 결과가 아님");
  return JSON.parse(last.results[0].content);
};

describe("통화 엔진: 연도가 틀린 날짜", () => {
  beforeEach(() => {
    setClock(FIXED_NOW);
    resetMemoryRepo();
  });
  afterEach(() => setClock(null));

  it("2025-12-01 로 조회·예약해도 2026-12-01 로 바로잡아 예약까지 진행, 판정 기록에 이유", async () => {
    const llm = scripted([
      [{ id: "1", name: "identify_caller", args: { caller_type: "ai", service_name: "헬로비서" } }],
      [{ id: "2", name: "check_availability", args: { date: "2025-12-01", time: "19:00", party_size: 4 } }],
      [
        {
          id: "3",
          name: "hold_reservation",
          args: { date: "2025-12-01", time: "19:00", party_size: 4, customer_name: "김민수", customer_phone: "010-1111-2222" },
        },
      ],
      [],
    ]);
    const t = await handleCallerMessage(
      { text: "AI 비서 헬로비서입니다. 12월 1일 저녁 7시에 4명 예약하고 싶어요. 예약자는 김민수, 010-1111-2222.", storeId: DEMO_STORE_ID },
      { repo: memoryRepo, provider: llm },
    );
    expect(t.events.map((e) => [e.tool, e.decision])).toEqual([
      ["identify_caller", "ALLOW"],
      ["check_availability", "ALLOW"],
      ["hold_reservation", "NEED_CUSTOMER"],
    ]);
    // 판정 기록: 바로잡은 날짜로 기록하고 이유를 남긴다
    expect(t.events[1].args.date).toBe("2026-12-01");
    expect(t.events[1].reason).toContain("날짜 보정 2025-12-01 → 2026-12-01");
    expect(t.events[2].reason).toContain("날짜 보정");
    const actions = await memoryRepo.listActions(DEMO_STORE_ID, { callId: t.call.id });
    const check = actions.find((a) => a.tool === "check_availability");
    expect(check?.result).toMatchObject({ available: true, date_corrected: { from: "2025-12-01", to: "2026-12-01" } });

    // LLM 에게 돌려준 결과: 예약 가능 + 바로잡은 날짜 안내
    const checkResult = lastToolResult(llm.seen[2]);
    expect(checkResult).toMatchObject({ available: true, date: "2026-12-01", date_corrected: { to: "2026-12-01" } });

    const reservations = await memoryRepo.listReservations(DEMO_STORE_ID, {});
    expect(reservations.find((r) => r.call_id === t.call.id)).toMatchObject({
      customer_name: "김민수",
      reserved_date: "2026-12-01",
      status: "pending_customer",
    });
  });

  it("올해의 지난 날짜는 실행하지 않고 오늘 날짜를 알려 준다", async () => {
    const llm = scripted([
      [{ id: "1", name: "identify_caller", args: { caller_type: "ai" } }],
      [{ id: "2", name: "check_availability", args: { date: "2026-11-29", time: "19:00", party_size: 2 } }],
      [],
    ]);
    const t = await handleCallerMessage(
      { text: "AI 비서입니다. 어제 저녁 7시에 2명이요.", storeId: DEMO_STORE_ID },
      { repo: memoryRepo, provider: llm },
    );
    expect(t.events[1]).toMatchObject({ tool: "check_availability", decision: "ALLOW", status: "failed" });
    expect(t.events[1].reason).not.toContain("날짜 보정");
    expect(lastToolResult(llm.seen[2])).toMatchObject({
      ok: false,
      code: "past_date",
      requested_date: "2026-11-29",
      today: "2026-11-30",
    });
  });

  it("지시문은 매 턴 지금 날짜로 만든다", async () => {
    const llm = scripted([[]]);
    await handleCallerMessage({ text: "안녕하세요", storeId: DEMO_STORE_ID }, { repo: memoryRepo, provider: llm });
    expect(llm.seen[0].system).toContain("오늘: 2026년 11월 30일 월요일 (2026-11-30)");
    expect(llm.seen[0].system).toContain("지금 시각: 09:00");
  });
});
