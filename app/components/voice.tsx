"use client";
// 브라우저 음성: Web Speech API 음성 인식(마이크 → 글자) + speechSynthesis(글자 → 음성).
// 음성은 덧붙이는 기능이다. 지원하지 않거나 권한 거부·네트워크 오류가 나도 텍스트 입력·화면 표시는 그대로 동작한다.
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Mic, Square } from "lucide-react";
import {
  detectVoiceSupport,
  getRecognitionCtor,
  isBenignSynthesisError,
  pickVoices,
  recognitionErrorMessage,
  ROLE_PROSODY,
  splitForSpeech,
  VOICE_LANG,
  type SpeakerRole,
  type VoiceSupport,
} from "@/lib/voice";

const NO_SUPPORT: VoiceSupport = {
  recognition: false,
  synthesis: false,
  secureContext: true,
  recognitionReason: null,
  synthesisReason: null,
};

/** 마운트 후에만 감지 (서버 렌더링과 어긋나지 않게) */
export function useVoiceSupport(): VoiceSupport & { ready: boolean } {
  const [s, setS] = useState<VoiceSupport & { ready: boolean }>({ ...NO_SUPPORT, ready: false });
  useEffect(() => {
    try {
      setS({ ...detectVoiceSupport(window as unknown as Record<string, unknown>), ready: true });
    } catch {
      setS({ ...NO_SUPPORT, ready: true });
    }
  }, []);
  return s;
}

// ---------------------------------------------------------------------------
// 음성 인식
// ---------------------------------------------------------------------------
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface Recognition {
  supported: boolean;
  listening: boolean;
  interim: string;
  error: string | null;
  start: () => void;
  stop: () => void;
  clearError: () => void;
}

export function useRecognition(onFinal: (text: string) => void, enabled = true): Recognition {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const recRef = useRef<RecognitionLike | null>(null);
  const finalRef = useRef("");
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  useEffect(() => {
    try {
      setSupported(detectVoiceSupport(window as unknown as Record<string, unknown>).recognition);
    } catch {
      setSupported(false);
    }
    return () => {
      try {
        recRef.current?.abort();
      } catch {
        /* 무시 */
      }
    };
  }, []);

  const start = useCallback(() => {
    if (!enabled) return;
    setError(null);
    const Ctor = getRecognitionCtor(window as unknown as Record<string, unknown>);
    if (!Ctor) {
      setError(recognitionErrorMessage("unsupported"));
      return;
    }
    try {
      // 우리 스피커 소리를 다시 인식하지 않도록 읽던 음성은 멈춘다
      try {
        window.speechSynthesis?.cancel();
      } catch {
        /* 무시 */
      }
      const rec = new Ctor() as RecognitionLike;
      rec.lang = VOICE_LANG;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      finalRef.current = "";
      rec.onresult = (e) => {
        let partial = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          const t = r[0]?.transcript ?? "";
          if (r.isFinal) finalRef.current += t;
          else partial += t;
        }
        setInterim(partial);
      };
      rec.onerror = (e) => {
        if (e.error !== "aborted") setError(recognitionErrorMessage(e.error));
      };
      rec.onend = () => {
        setListening(false);
        setInterim("");
        recRef.current = null;
        const text = finalRef.current.trim();
        finalRef.current = "";
        if (text) onFinalRef.current(text);
      };
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      setError("음성 인식을 시작하지 못했어요. 텍스트로 입력해 주세요.");
    }
  }, [enabled]);

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      setListening(false);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);
  return { supported, listening, interim, error, start, stop, clearError };
}

// ---------------------------------------------------------------------------
// 음성 읽기
// ---------------------------------------------------------------------------
export interface Speaker {
  supported: boolean;
  speaking: boolean;
  error: string | null;
  speak: (text: string, role: SpeakerRole) => void;
  cancel: () => void;
  clearError: () => void;
}

export function useSpeaker(): Speaker {
  const [supported, setSupported] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const voicesRef = useRef<ReturnType<typeof pickVoices<SpeechSynthesisVoice>>>({ callpass: null, caller: null, staff: null });

  useEffect(() => {
    let ok = false;
    try {
      ok = detectVoiceSupport(window as unknown as Record<string, unknown>).synthesis;
    } catch {
      ok = false;
    }
    setSupported(ok);
    if (!ok) return;
    const synth = window.speechSynthesis;
    const load = () => {
      try {
        voicesRef.current = pickVoices(synth.getVoices());
      } catch {
        /* 목소리 목록을 못 읽어도 기본 목소리로 읽는다 */
      }
    };
    load();
    try {
      synth.addEventListener?.("voiceschanged", load);
    } catch {
      /* 무시 */
    }
    // 일부 브라우저는 onend 를 빠뜨리므로 실제 재생 상태를 주기적으로 확인
    const t = setInterval(() => {
      try {
        setSpeaking(!!(synth.speaking || synth.pending));
      } catch {
        setSpeaking(false);
      }
    }, 400);
    return () => {
      clearInterval(t);
      try {
        synth.removeEventListener?.("voiceschanged", load);
        synth.cancel();
      } catch {
        /* 무시 */
      }
    };
  }, []);

  const speak = useCallback(
    (text: string, role: SpeakerRole) => {
      if (!supported) return;
      try {
        const synth = window.speechSynthesis;
        for (const chunk of splitForSpeech(text)) {
          const u = new SpeechSynthesisUtterance(chunk);
          u.lang = VOICE_LANG;
          const v = voicesRef.current[role];
          if (v) u.voice = v;
          u.pitch = ROLE_PROSODY[role].pitch;
          u.rate = ROLE_PROSODY[role].rate;
          u.onstart = () => setSpeaking(true);
          u.onerror = (e) => {
            if (!isBenignSynthesisError((e as { error?: string }).error)) setError("음성으로 읽지 못했어요. 화면의 글자로 확인해 주세요.");
          };
          synth.speak(u);
        }
      } catch {
        setError("음성으로 읽지 못했어요. 화면의 글자로 확인해 주세요.");
      }
    },
    [supported],
  );

  const cancel = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* 무시 */
    }
    setSpeaking(false);
  }, []);

  const clearError = useCallback(() => setError(null), []);
  return { supported, speaking, error, speak, cancel, clearError };
}

// ---------------------------------------------------------------------------
// 설정 저장 (브라우저별 편의 기능, 실패해도 기본값으로 동작)
// ---------------------------------------------------------------------------
export function usePersistentToggle(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved === "1" || saved === "0") setValue(saved === "1");
    } catch {
      /* 저장소를 못 쓰면 기본값 */
    }
  }, [key]);
  const set = useCallback(
    (v: boolean) => {
      setValue(v);
      try {
        localStorage.setItem(key, v ? "1" : "0");
      } catch {
        /* 무시 */
      }
    },
    [key],
  );
  return [value, set];
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------
export function MicButton({
  rec,
  disabled,
  reason,
  label = "말하기",
  testId = "mic",
}: {
  rec: Recognition;
  disabled?: boolean;
  reason?: string | null;
  label?: string;
  testId?: string;
}) {
  const unavailable = !rec.supported;
  return (
    <button
      type="button"
      className={`btn ${rec.listening ? "danger" : ""}`}
      aria-label={rec.listening ? "말하기 끝내기 (듣는 중)" : label}
      onClick={() => (rec.listening ? rec.stop() : rec.start())}
      disabled={disabled || unavailable}
      title={unavailable ? (reason ?? "음성 인식을 쓸 수 없어요") : undefined}
      aria-pressed={rec.listening}
      data-testid={testId}
      data-listening={rec.listening}
    >
      {rec.listening ? <Square size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
      {rec.listening ? "말하기 끝내기" : label}
    </button>
  );
}

/** 음성 기능에서 예기치 못한 오류가 나도 나머지 화면(텍스트 모드)은 살린다 */
export class VoiceBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.warn("[callpass] 음성 기능 오류 — 텍스트 모드로 계속합니다", err);
  }
  render() {
    if (this.state.failed) {
      return (
        <p className="small muted" data-testid="voice-crashed">
          음성 기능을 불러오지 못했어요. 텍스트로 계속 쓸 수 있어요.
        </p>
      );
    }
    return this.props.children;
  }
}
