// 브라우저 음성(Web Speech API) 순수 로직. React·DOM 에 의존하지 않아 단위 테스트할 수 있다.
// 원칙: 음성은 "덧붙이는" 기능이다. 지원하지 않거나 실패해도 텍스트 모드는 그대로 동작한다.

export const VOICE_LANG = "ko-KR";

/** 누가 말하는지에 따라 목소리를 구분한다 */
export type SpeakerRole = "callpass" | "caller" | "staff";

export interface VoiceSupport {
  /** 음성 인식(SpeechRecognition / webkitSpeechRecognition) 사용 가능 */
  recognition: boolean;
  /** 음성 합성(speechSynthesis) 사용 가능 */
  synthesis: boolean;
  /** HTTPS 또는 localhost (마이크는 보안 컨텍스트에서만 허용) */
  secureContext: boolean;
  /** 인식을 쓸 수 없을 때 사용자에게 보여 줄 이유 */
  recognitionReason: string | null;
  synthesisReason: string | null;
}

type WindowLike = Record<string, unknown> & { isSecureContext?: boolean };

export function getRecognitionCtor(w: WindowLike | undefined): (new () => unknown) | null {
  if (!w) return null;
  const ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as unknown;
  return typeof ctor === "function" ? (ctor as new () => unknown) : null;
}

export function detectVoiceSupport(w: WindowLike | undefined): VoiceSupport {
  if (!w) {
    return { recognition: false, synthesis: false, secureContext: false, recognitionReason: "브라우저 환경이 아니에요", synthesisReason: "브라우저 환경이 아니에요" };
  }
  const secureContext = w.isSecureContext !== false;
  const hasRecognition = getRecognitionCtor(w) !== null;
  const synth = w.speechSynthesis as { speak?: unknown } | undefined;
  const synthesis = typeof synth?.speak === "function" && typeof w.SpeechSynthesisUtterance === "function";
  let recognitionReason: string | null = null;
  if (!hasRecognition) recognitionReason = "이 브라우저는 음성 인식을 지원하지 않아요 (Chrome·Edge·Safari 권장). 텍스트로 입력해 주세요.";
  else if (!secureContext) recognitionReason = "마이크는 HTTPS 또는 localhost 주소에서만 쓸 수 있어요. 텍스트로 입력해 주세요.";
  return {
    recognition: hasRecognition && secureContext,
    synthesis,
    secureContext,
    recognitionReason,
    synthesisReason: synthesis ? null : "이 브라우저는 음성 읽기를 지원하지 않아요. 화면의 글자로 확인해 주세요.",
  };
}

/** SpeechRecognition 오류 코드 → 사용자 안내 (항상 텍스트 모드로 계속할 수 있음을 알린다) */
export function recognitionErrorMessage(code: string | undefined): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "마이크 권한이 거부됐어요. 주소창에서 마이크 권한을 허용하거나 텍스트로 입력해 주세요.";
    case "no-speech":
      return "말소리가 들리지 않았어요. 다시 눌러 말하거나 텍스트로 입력해 주세요.";
    case "audio-capture":
      return "마이크를 찾을 수 없어요. 마이크 연결을 확인하거나 텍스트로 입력해 주세요.";
    case "network":
      return "음성 인식 서버에 연결하지 못했어요(인터넷 필요). 텍스트로 입력해 주세요.";
    case "language-not-supported":
      return "이 브라우저는 한국어 음성 인식을 지원하지 않아요. 텍스트로 입력해 주세요.";
    case "aborted":
      return "음성 인식이 멈췄어요.";
    default:
      return "음성 인식 중 문제가 생겼어요. 텍스트로 입력해 주세요.";
  }
}

/** 실제 오류가 아닌 합성 중단(cancel 등) */
export function isBenignSynthesisError(code: string | undefined): boolean {
  return code === "interrupted" || code === "canceled";
}

/**
 * 읽을 문장을 짧게 나눈다. Chrome 은 긴 발화가 중간에 끊기는 문제가 있어 문장 단위로 큐에 넣는다.
 * 문장 끝(. ? ! 。 …)에서 자르고, 그래도 긴 문장은 공백 기준으로 max 글자 이하로 자른다.
 */
export function splitForSpeech(text: string, max = 120): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.?!。…]+[.?!。…]*/g) ?? [clean];
  const out: string[] = [];
  for (const raw of sentences) {
    let s = raw.trim();
    while (s.length > max) {
      const cut = s.lastIndexOf(" ", max);
      const at = cut > max / 3 ? cut : max;
      out.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    if (s) out.push(s);
  }
  return out;
}

export interface VoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

/** 한국어 목소리를 역할별로 고른다. 2개 이상이면 콜패스와 발신자를 서로 다른 목소리로. */
export function pickVoices<T extends VoiceLike>(voices: readonly T[]): Record<SpeakerRole, T | null> {
  const korean = voices.filter((v) => v.lang?.toLowerCase().replace("_", "-").startsWith("ko"));
  // 기기 내장(localService) 목소리를 우선: 네트워크 없이도 바로 읽는다
  const sorted = [...korean].sort((a, b) => Number(!!b.localService) - Number(!!a.localService) || Number(!!b.default) - Number(!!a.default));
  const first = sorted[0] ?? null;
  const second = sorted[1] ?? first;
  return { callpass: first, caller: second, staff: sorted[2] ?? first };
}

/** 같은 목소리여도 역할을 구분할 수 있게 높낮이·속도를 다르게 */
export const ROLE_PROSODY: Record<SpeakerRole, { pitch: number; rate: number }> = {
  callpass: { pitch: 1.0, rate: 1.05 },
  caller: { pitch: 1.3, rate: 1.1 },
  staff: { pitch: 0.8, rate: 1.0 },
};

/** 전사 기록 역할 → 읽을 목소리 (읽지 않을 역할은 null) */
export function speakerFor(
  role: "caller" | "callpass" | "staff" | "system",
  opts: { readCaller: boolean; readCallpass: boolean; readStaff: boolean },
): SpeakerRole | null {
  if (role === "callpass" && opts.readCallpass) return "callpass";
  if (role === "staff" && opts.readStaff) return "staff";
  if (role === "caller" && opts.readCaller) return "caller";
  return null;
}
