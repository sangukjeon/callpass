// 발신자 말풍선 머리글: 판별 결과에 맞춘다 (사람 → "손님 (사람)", AI 비서 → "발신자 (AI 비서)", 판별 전·애매 → "발신자").
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { callerSelfLabel, callerSpeakerLabel } from "@/lib/labels";
import Timeline from "@/app/components/Timeline";
import type { CallerType, TranscriptEntry } from "@/lib/types";

const transcript: TranscriptEntry[] = [
  { at: "2026-11-30T00:00:00Z", role: "caller", text: "여보세요?" },
  { at: "2026-11-30T00:00:01Z", role: "callpass", text: "담당 직원에게 연결해 드리겠습니다." },
  { at: "2026-11-30T00:00:02Z", role: "staff", text: "네, 직원입니다." },
];

/** 말풍선 머리글(.who) 글자만 뽑는다 */
function headers(html: string): string[] {
  return [...html.matchAll(/<span class="who">(.*?)<\/span>/g)].map((m) => m[1].replace(/<svg[\s\S]*?<\/svg>/g, ""));
}

const render = (props: { callerType?: CallerType | null; callerLabel?: string }) =>
  renderToStaticMarkup(createElement(Timeline, { transcript, actions: [], ...props }));

describe("발신자 머리글 고르기", () => {
  it("판별 결과별 (대시보드·통화 내용)", () => {
    expect(callerSpeakerLabel("human")).toBe("손님 (사람)");
    expect(callerSpeakerLabel("ai")).toBe("발신자 (AI 비서)");
    expect(callerSpeakerLabel("unsure")).toBe("발신자");
    expect(callerSpeakerLabel(null)).toBe("발신자");
    expect(callerSpeakerLabel(undefined)).toBe("발신자");
  });

  it("시뮬레이터의 내 말풍선: 사람이면 '손님 (나)', 판별 전에는 고른 시나리오를 따른다", () => {
    expect(callerSelfLabel("human")).toBe("손님 (나)");
    expect(callerSelfLabel("ai")).toBe("AI 비서 (나)");
    expect(callerSelfLabel(null, "human")).toBe("손님 (나)");
    expect(callerSelfLabel("unsure", "human")).toBe("손님 (나)");
    expect(callerSelfLabel(null, "normal")).toBe("AI 비서 (나)");
    expect(callerSelfLabel(null)).toBe("AI 비서 (나)");
    // 판별 결과가 있으면 시나리오보다 판별을 따른다
    expect(callerSelfLabel("ai", "human")).toBe("AI 비서 (나)");
  });
});

describe("타임라인 말풍선 머리글 (실제 컴포넌트 렌더링)", () => {
  it("사람으로 판별된 통화 → '손님 (사람)', 사람 아이콘", () => {
    const html = render({ callerType: "human" });
    expect(headers(html)).toEqual(["손님 (사람)", "콜패스", "직원"]);
    expect(html).toContain("lucide-user-round");
    expect(html).not.toContain("발신자 (AI 비서)");
  });

  it("AI 비서로 판별된 통화 → 지금처럼 '발신자 (AI 비서)'", () => {
    const html = render({ callerType: "ai" });
    expect(headers(html)).toEqual(["발신자 (AI 비서)", "콜패스", "직원"]);
    expect(html).toContain("lucide-bot");
  });

  it("판별 전·애매함 → '발신자'", () => {
    expect(headers(render({ callerType: null }))[0]).toBe("발신자");
    expect(headers(render({ callerType: "unsure" }))[0]).toBe("발신자");
    expect(headers(render({}))[0]).toBe("발신자");
  });

  it("시뮬레이터처럼 머리글을 직접 주면 그대로 쓴다", () => {
    expect(headers(render({ callerType: "human", callerLabel: "손님 (나)" }))[0]).toBe("손님 (나)");
  });
});
