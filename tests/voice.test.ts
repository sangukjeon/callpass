import { describe, expect, it } from "vitest";
import {
  detectVoiceSupport,
  getRecognitionCtor,
  isBenignSynthesisError,
  pickVoices,
  recognitionErrorMessage,
  speakerFor,
  splitForSpeech,
} from "@/lib/voice";

class FakeRec {}
class FakeUtter {}

describe("브라우저 음성 지원 감지", () => {
  it("Chrome 계열: webkitSpeechRecognition + speechSynthesis → 둘 다 사용", () => {
    const s = detectVoiceSupport({
      webkitSpeechRecognition: FakeRec,
      speechSynthesis: { speak() {} },
      SpeechSynthesisUtterance: FakeUtter,
      isSecureContext: true,
    });
    expect(s).toMatchObject({ recognition: true, synthesis: true, recognitionReason: null, synthesisReason: null });
  });

  it("Firefox 계열: 인식 없음 → 이유 안내, 합성만 사용", () => {
    const s = detectVoiceSupport({ speechSynthesis: { speak() {} }, SpeechSynthesisUtterance: FakeUtter, isSecureContext: true });
    expect(s.recognition).toBe(false);
    expect(s.recognitionReason).toContain("텍스트로 입력");
    expect(s.synthesis).toBe(true);
  });

  it("HTTP(LAN IP) 주소: 인식 API 가 있어도 마이크 사용 불가로 안내", () => {
    const s = detectVoiceSupport({ SpeechRecognition: FakeRec, isSecureContext: false });
    expect(s.recognition).toBe(false);
    expect(s.recognitionReason).toContain("HTTPS");
  });

  it("아무것도 없음 / 브라우저 아님", () => {
    expect(detectVoiceSupport({})).toMatchObject({ recognition: false, synthesis: false });
    expect(detectVoiceSupport(undefined)).toMatchObject({ recognition: false, synthesis: false });
    expect(detectVoiceSupport({ speechSynthesis: undefined, SpeechSynthesisUtterance: FakeUtter }).synthesis).toBe(false);
    expect(getRecognitionCtor({ SpeechRecognition: "not a function" })).toBeNull();
  });
});

describe("오류 안내", () => {
  it("인식 오류 코드별 한국어 안내 (모두 텍스트 모드로 계속 가능)", () => {
    for (const code of ["not-allowed", "no-speech", "audio-capture", "network", "language-not-supported", "weird", undefined]) {
      const msg = recognitionErrorMessage(code);
      expect(msg.length).toBeGreaterThan(5);
      if (code !== "aborted") expect(msg).toMatch(/텍스트|다시/);
    }
    expect(recognitionErrorMessage("not-allowed")).toContain("권한");
  });
  it("합성 중단(cancel)은 오류로 보지 않음", () => {
    expect(isBenignSynthesisError("interrupted")).toBe(true);
    expect(isBenignSynthesisError("canceled")).toBe(true);
    expect(isBenignSynthesisError("synthesis-failed")).toBe(false);
  });
});

describe("읽기 문장 나누기", () => {
  it("문장 단위로 나누고 공백 정리", () => {
    expect(splitForSpeech("네, 자리 있습니다.  확인 요청을 보냈습니다! 5분 안에 승인해 주세요?")).toEqual([
      "네, 자리 있습니다.",
      "확인 요청을 보냈습니다!",
      "5분 안에 승인해 주세요?",
    ]);
  });
  it("긴 문장은 max 글자 이하로", () => {
    const long = "가나다 ".repeat(100);
    const parts = splitForSpeech(long, 50);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 50)).toBe(true);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(long.trim());
  });
  it("빈 문자열", () => {
    expect(splitForSpeech("   ")).toEqual([]);
  });
});

describe("목소리 고르기", () => {
  const v = (name: string, lang: string, localService = false) => ({ name, lang, localService });
  it("한국어 목소리 2개 이상이면 콜패스·발신자 목소리를 다르게, 내장 목소리 우선", () => {
    const p = pickVoices([v("English", "en-US", true), v("Google 한국의", "ko-KR"), v("Yuna", "ko-KR", true), v("Sora", "ko_KR", true)]);
    expect(p.callpass?.name).toBe("Yuna");
    expect(p.caller?.name).toBe("Sora");
    expect(p.callpass?.name).not.toBe(p.caller?.name);
  });
  it("한국어 목소리 1개면 같은 목소리(높낮이로 구분), 없으면 null(브라우저 기본)", () => {
    const one = pickVoices([v("Yuna", "ko-KR")]);
    expect(one.callpass?.name).toBe("Yuna");
    expect(one.caller?.name).toBe("Yuna");
    expect(pickVoices([v("Alex", "en-US")]).callpass).toBeNull();
  });
  it("역할별 읽기 설정", () => {
    const opts = { readCaller: false, readCallpass: true, readStaff: true };
    expect(speakerFor("callpass", opts)).toBe("callpass");
    expect(speakerFor("caller", opts)).toBeNull();
    expect(speakerFor("system", opts)).toBeNull();
    expect(speakerFor("caller", { ...opts, readCaller: true })).toBe("caller");
  });
});
