// 디자인 토큰 대비 검사: app/globals.css 의 라이트·다크 값으로 글자 대비 4.5:1 이상을 확인한다 (KRDS)
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("app/globals.css", "utf8");

function block(startMarker: string): Record<string, string> {
  const start = css.indexOf(startMarker);
  if (start < 0) throw new Error(`${startMarker} 블록 없음`);
  const open = css.indexOf("{", css.indexOf(":root", start));
  let depth = 0;
  let end = open;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}") depth--;
    if (depth === 0) {
      end = i;
      break;
    }
  }
  const body = css.slice(open + 1, end);
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1], m[2]]));
}

const light = block(":root {");
const dark = { ...light, ...block("@media (prefers-color-scheme: dark)") };

function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// [글자, 바탕, 설명]
const PAIRS: [string, string, string][] = [
  ["success-strong", "success-weak", "판정 칩 허용(ALLOW)"],
  ["primary-strong", "primary-weak", "판정 칩 고객 확인(NEED_CUSTOMER)·발신자 말풍선"],
  ["warn-strong", "warn-weak", "판정 칩 사장님 승인(NEED_OWNER)"],
  ["violet-strong", "violet-weak", "판정 칩 직원 연결(TRANSFER) — 추가 색"],
  ["text", "chip", "판정 칩 통화 종료(END_CALL)"],
  ["danger-strong", "danger-weak", "판정 칩 거부(DENY)·경고 상자"],
  ["text-strong", "surface", "제목"],
  ["text", "surface", "본문"],
  ["text-2", "surface", "보조 글자(카드 위)"],
  ["text", "bg", "회색 바탕 위 글자"],
  ["text-strong", "surface-sub", "말풍선·입력칸"],
  ["text-2", "surface-sub", "입력칸 위 보조 글자"],
];

describe("디자인 토큰 대비 (4.5:1 이상)", () => {
  for (const [theme, t] of [["라이트", light], ["다크", dark]] as const) {
    for (const [fg, bg, what] of PAIRS) {
      it(`${theme}: ${what} (--${fg} / --${bg})`, () => {
        expect(t[fg], fg).toBeDefined();
        expect(t[bg], bg).toBeDefined();
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
      });
    }
    it(`${theme}: 채운 버튼 흰 글자 (주·성공·위험)`, () => {
      for (const solid of ["primary-solid", "success-solid", "danger-solid"]) {
        expect(contrast("#ffffff", t[solid]), solid).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it("주 색은 #2B6BF3, 판정 색 추가는 보라(violet) 하나", () => {
    expect(light["primary-solid"].toLowerCase()).toBe("#2b6bf3");
    const statusFamilies = new Set(
      Object.keys(light)
        .map((k) => k.replace(/-(strong|weak|solid)$/, ""))
        .filter((k) => ["success", "danger", "warn", "violet", "info", "teal", "pink", "orange"].includes(k)),
    );
    expect([...statusFamilies].sort()).toEqual(["danger", "success", "violet", "warn"]);
  });
});
