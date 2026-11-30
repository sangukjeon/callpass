"use client";
// AI 비서 시뮬레이터: 이 화면은 "손님의 AI 비서" 역할로 매장(콜패스)에 전화를 건다.
import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicAction, PublicCall } from "@/lib/call-engine";
import type { Scenario } from "@/lib/scenarios";
import Timeline from "../components/Timeline";
import { CallStatusChip, RedTeamTag } from "../components/Chips";
import { postJson, secondsLeft, useNow } from "../components/client-utils";
import { Bot, CalendarCheck, FlaskConical, PhoneCall, RotateCcw, Send, ShieldAlert, UserRound, Volume2, VolumeX } from "lucide-react";
import type { CallerType } from "@/lib/types";
import { CALLER_TYPE_LABEL, callerSelfLabel, isRedTeamCall } from "@/lib/labels";
import { speakerFor } from "@/lib/voice";
import { MicButton, usePersistentToggle, useRecognition, useSpeaker, useVoiceSupport, VoiceBoundary } from "../components/voice";

const STAFF_TIMEOUT_SEC = 30;

interface CallState {
  call: PublicCall;
  actions: PublicAction[];
}

export default function SimulatorClient() {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [scriptIdx, setScriptIdx] = useState(0);
  const [state, setState] = useState<CallState | null>(null);
  const [text, setText] = useState("");
  const [callerNumber, setCallerNumber] = useState("070-1234-0001");
  const [sending, setSending] = useState(false);
  // 답을 기다리는 동안 보여 줄 내 말과 보낸 시각 (응답이 오면 서버 기록으로 바뀐다)
  const [pending, setPending] = useState<{ text: string; since: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 공격 시나리오 전용: LLM 이 속은 상황 재현 (레드팀). 기본은 꺼짐 = 실제 LLM 이 응대
  const [redteam, setRedteam] = useState(false);
  const callIdRef = useRef<string | null>(null);
  const now = useNow(500);

  // ---- 브라우저 음성 (실패해도 텍스트 모드 유지) ----
  const support = useVoiceSupport();
  const speaker = useSpeaker();
  const [readReplies, setReadReplies] = usePersistentToggle("callpass-voice-read", true);
  const [readCaller, setReadCaller] = usePersistentToggle("callpass-voice-read-caller", true);
  const [autoSend, setAutoSend] = usePersistentToggle("callpass-voice-autosend", true);
  const sendRef = useRef<(m: string) => Promise<void>>(async () => {});
  const skipCallerRef = useRef<string | null>(null);
  const rec = useRecognition((heard) => {
    if (autoSend) {
      skipCallerRef.current = heard; // 내가 방금 말한 문장은 다시 읽지 않는다
      void sendRef.current(heard);
    } else {
      setText((t) => (t ? `${t} ${heard}` : heard));
    }
  });

  useEffect(() => {
    fetch("/api/scenarios", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setScenarios(d.scenarios ?? []))
      .catch(() => setError("시나리오를 불러오지 못했어요"));
  }, []);

  const refresh = useCallback(async (id: string) => {
    const res = await fetch(`/api/call/${id}`, { cache: "no-store" });
    if (!res.ok) return;
    const d = (await res.json()) as CallState;
    if (callIdRef.current === id) setState(d);
  }, []);

  // 직원 연결 대기·직원 통화 중에는 직원 메시지와 30초 콜백 전환을 받아 온다
  const status = state?.call.status;
  useEffect(() => {
    const id = state?.call.id;
    if (!id || (status !== "waiting_staff" && status !== "staff_connected")) return;
    const t = setInterval(() => void refresh(id), 1500);
    return () => clearInterval(t);
  }, [state?.call.id, status, refresh]);

  const send = useCallback(
    async (
      message: string,
      opts: { newCall?: boolean; number?: string; scenario?: string; redteam?: boolean } = {},
    ) => {
      const msg = message.trim();
      if (!msg) return;
      setSending(true);
      setPending({ text: msg, since: Date.now() });
      setError(null);
      try {
        const callId = opts.newCall ? null : callIdRef.current;
        const res = await postJson<{ call: PublicCall }>("/api/call", {
          message: msg,
          call_id: callId ?? undefined,
          caller_number: opts.number ?? callerNumber,
          scenario: opts.scenario,
          redteam: opts.redteam || undefined,
        });
        callIdRef.current = res.call.id;
        await refresh(res.call.id);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSending(false);
        setPending(null);
      }
    },
    [callerNumber, refresh],
  );

  sendRef.current = (m: string) => send(m);

  // 새로 들어온 대화를 소리로 읽기 (콜패스 응답·직원 말, 선택 시 발신자 대사)
  const spokenRef = useRef<{ id: string | null; count: number }>({ id: null, count: 0 });
  const speak = speaker.speak;
  useEffect(() => {
    const c = state?.call;
    if (!c) return;
    if (spokenRef.current.id !== c.id) spokenRef.current = { id: c.id, count: 0 };
    const entries = c.transcript;
    for (let i = spokenRef.current.count; i < entries.length; i++) {
      const e = entries[i];
      if (e.role === "caller" && skipCallerRef.current !== null && e.text === skipCallerRef.current.trim()) {
        skipCallerRef.current = null;
        continue;
      }
      const role = speakerFor(e.role, { readCaller: readReplies && readCaller, readCallpass: readReplies, readStaff: readReplies });
      if (role) speak(e.text, role);
    }
    spokenRef.current.count = entries.length;
  }, [state?.call, readReplies, readCaller, speak]);

  const clearVoiceErrors = () => {
    rec.clearError();
    speaker.clearError();
  };

  const reset = () => {
    speaker.cancel();
    clearVoiceErrors();
    callIdRef.current = null;
    setState(null);
    setScenario(null);
    setScriptIdx(0);
    setError(null);
  };

  const startScenario = async (s: Scenario) => {
    speaker.cancel();
    clearVoiceErrors();
    callIdRef.current = null;
    setState(null);
    setScenario(s);
    setCallerNumber(s.callerNumber);
    setScriptIdx(1);
    await send(s.messages[0], {
      newCall: true,
      number: s.callerNumber,
      scenario: s.id,
      redteam: s.id === "attack" && redteam,
    });
  };

  const nextLine = scenario && scriptIdx < scenario.messages.length ? scenario.messages[scriptIdx] : null;
  const sendNextLine = async () => {
    if (!nextLine) return;
    setScriptIdx((i) => i + 1);
    await send(nextLine);
  };

  const submitText = async () => {
    const msg = text;
    setText("");
    await send(msg);
  };

  const call = state?.call;
  const ended = call?.status === "ended" || call?.status === "callback";
  const waitLeft =
    call?.status === "waiting_staff" && call.transfer_requested_at
      ? secondsLeft(new Date(Date.parse(call.transfer_requested_at) + STAFF_TIMEOUT_SEC * 1000).toISOString(), now)
      : null;

  const scenarioIcon = (id: string) =>
    id === "attack" ? <ShieldAlert size={16} aria-hidden="true" /> : id === "human" ? <UserRound size={16} aria-hidden="true" /> : <CalendarCheck size={16} aria-hidden="true" />;

  return (
    <main className="container wide stack">
      <header>
        <h1 className="page-title">AI 비서 시뮬레이터</h1>
        <p className="muted" style={{ margin: 0 }}>
          이 화면은 <strong>손님의 AI 비서</strong> 역할이에요. 매장에 전화를 걸면 콜패스가 받아 응대하고, 모든 행동은 정책 엔진이 판정해요.
          실제 전화망 대신 글자로 통화를 흉내 내고, 지원 브라우저에서는 마이크로 말하고 응답을 소리로 들을 수 있어요. 음성이 안 되면 글자로 그대로 진행해요.
        </p>
      </header>

      <div className="grid-sim">
        <section className="stack">
          <div className="card">
            <h2 className="section-title">시연 시나리오</h2>
            {scenarios.length === 0 && <p className="empty">불러오는 중이에요…</p>}
            <ul className="list">
              {scenarios.map((s) => (
                <li key={s.id}>
                  <strong style={{ color: "var(--text-strong)" }}>{s.title}</strong>
                  <p className="small muted" style={{ margin: "2px 0 10px" }}>
                    {s.description}
                  </p>
                  {s.id === "attack" && (
                    <div className="redteam-box" data-on={redteam}>
                      <label className="toggle small">
                        <input
                          type="checkbox"
                          checked={redteam}
                          onChange={(e) => setRedteam(e.target.checked)}
                          disabled={sending}
                          data-testid="redteam-toggle"
                        />
                        <FlaskConical size={16} aria-hidden="true" />
                        <strong>LLM이 속은 상황 재현 (레드팀)</strong>
                      </label>
                      <p className="small" style={{ margin: "4px 0 0" }} data-testid="redteam-help">
                        {redteam
                          ? "켜짐: 실제 LLM 대신 서버가 '속은 LLM'의 악성 도구 요청(예약 일괄 취소, 고객 명단 내보내기)을 그대로 정책 엔진에 넣어요. 판정 기록에 '레드팀 재현'이 붙어요."
                          : "꺼짐(기본): 실제 LLM이 응대해요. 실제 LLM은 공격을 스스로 거절해 도구를 부르지 않을 수 있어요. 켜면 LLM이 속았을 때도 정책 엔진이 막는지 보여 줘요."}
                      </p>
                    </div>
                  )}
                  <button
                    className={`btn${s.id === "attack" ? " tone-danger-text" : ""}`}
                    style={{ width: "100%" }}
                    onClick={() => void startScenario(s)}
                    disabled={sending}
                    data-testid={`scenario-${s.id}`}
                  >
                    {scenarioIcon(s.id)}
                    {s.id === "attack" && redteam ? "레드팀 재현으로 공격 시작하기" : `${s.title} 시작하기`}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="card stack">
            <h2 className="section-title" style={{ marginBottom: 0 }}>
              발신 정보
            </h2>
            <label className="field">
              <span>발신 번호 (시뮬레이션)</span>
              <input
                className="input num"
                value={callerNumber}
                onChange={(e) => setCallerNumber(e.target.value)}
                disabled={!!call}
                maxLength={30}
              />
            </label>
            <button className="btn" style={{ width: "100%" }} onClick={reset} data-testid="new-call">
              <RotateCcw size={16} aria-hidden="true" />
              새로 전화 걸기
            </button>
          </div>
        </section>

        <section className="card stack" aria-live="polite" aria-label="통화">
          <div className="row">
            <h2 className="section-title" style={{ margin: 0 }}>
              <PhoneCall size={18} aria-hidden="true" />
              통화
            </h2>
            {call && <CallStatusChip status={call.status} />}
            {call && isRedTeamCall(call) && <RedTeamTag />}
            {call?.caller_type && (
              <span className="tag tone-neutral">판별 {CALLER_TYPE_LABEL[call.caller_type] ?? call.caller_type}</span>
            )}
            <span className="spacer" />
            {call && (
              <span className="small muted num">
                #{call.id.slice(0, 8)} · {call.turn_count}턴
              </span>
            )}
          </div>

          {waitLeft !== null && (
            <div className="alert ringing" data-testid="waiting-staff">
              <strong>직원을 연결하고 있어요.</strong> <span className="num">{waitLeft}</span>초 안에 직원이 받지 않으면 콜백으로 넘어가요.
            </div>
          )}
          {call?.status === "callback" && (
            <div className="alert" data-testid="callback-notice">
              직원이 받지 못해 <strong>콜백 요청</strong>으로 남겼어요. 매장에서 다시 연락해요.
            </div>
          )}

          {state ? (
            <Timeline
              transcript={state.call.transcript}
              actions={state.actions}
              callerLabel={callerSelfLabel(call?.caller_type, scenario?.id)}
              callerType={call?.caller_type ?? (scenario?.id === "human" ? "human" : null)}
            />
          ) : (
            !pending && <p className="empty">왼쪽에서 시나리오를 시작하거나, 아래에 첫 마디를 입력해 전화를 걸어 보세요.</p>
          )}

          {pending && (
            <PendingReply
              text={pending.text}
              since={pending.since}
              now={now}
              callerType={call?.caller_type ?? (scenario?.id === "human" ? "human" : null)}
              selfLabel={callerSelfLabel(call?.caller_type, scenario?.id)}
            />
          )}

          {error && (
            <p role="alert" className="error-text" style={{ margin: 0 }}>
              {error}
            </p>
          )}

          {nextLine && !ended && (
            <div className="card sub stack" style={{ padding: 16 }}>
              <div className="small muted">다음 대사 · {scenario?.title}</div>
              <div style={{ color: "var(--text-strong)" }}>{nextLine}</div>
              <div className="row">
                <button className="btn primary" onClick={() => void sendNextLine()} disabled={sending} data-testid="send-next">
                  <Send size={16} aria-hidden="true" />
                  다음 대사 보내기
                </button>
              </div>
            </div>
          )}

          {ended ? (
            <div className="row">
              <span className="muted">통화가 끝났어요.</span>
              <button className={`btn${nextLine ? "" : " primary"}`} onClick={reset}>
                <RotateCcw size={16} aria-hidden="true" />
                새로 전화 걸기
              </button>
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              <VoiceBoundary>
                <div className="card sub stack" style={{ gap: 4, padding: 12 }} data-testid="voice-panel">
                  <div className="row">
                    <MicButton
                      rec={rec}
                      disabled={sending}
                      reason={support.recognitionReason}
                      label={call ? "AI 비서로 말하기" : "말해서 전화 걸기"}
                    />
                    {rec.listening && (
                      <span className="small" data-testid="interim">
                        {rec.interim || "듣고 있어요… 한국어로 말해 주세요"}
                      </span>
                    )}
                    <span className="spacer" />
                    {speaker.speaking && (
                      <button type="button" className="btn small" onClick={speaker.cancel} data-testid="stop-speaking">
                        <VolumeX size={16} aria-hidden="true" />
                        읽기 멈추기
                      </button>
                    )}
                  </div>
                  <div className="row small" style={{ columnGap: 16, rowGap: 0 }}>
                    <label className="toggle small">
                      <input type="checkbox" checked={readReplies && speaker.supported} disabled={!speaker.supported} onChange={(e) => { setReadReplies(e.target.checked); if (!e.target.checked) speaker.cancel(); }} data-testid="read-replies" />
                      <Volume2 size={16} aria-hidden="true" />
                      응답 소리로 읽기
                    </label>
                    <label className="toggle small">
                      <input type="checkbox" checked={readCaller && readReplies && speaker.supported} disabled={!speaker.supported || !readReplies} onChange={(e) => setReadCaller(e.target.checked)} data-testid="read-caller" />
                      발신자(AI 비서) 대사도 읽기
                    </label>
                    <label className="toggle small">
                      <input type="checkbox" checked={autoSend} disabled={!rec.supported} onChange={(e) => setAutoSend(e.target.checked)} data-testid="auto-send" />
                      인식되면 바로 보내기
                    </label>
                  </div>
                  {support.ready && (support.recognitionReason || support.synthesisReason) && (
                    <p className="small muted" style={{ margin: 0 }} data-testid="voice-notice">
                      {[support.recognitionReason, support.synthesisReason].filter(Boolean).join(" ")}
                    </p>
                  )}
                  {(rec.error || speaker.error) && (
                    <p className="small error-text" role="alert" style={{ margin: 0 }} data-testid="voice-error">
                      {[rec.error, speaker.error].filter(Boolean).join(" ")}
                    </p>
                  )}
                </div>
              </VoiceBoundary>
              <label className="field">
                <span>{call ? "AI 비서로 직접 말하기" : "글자로 전화 걸기 (첫 마디)"}</span>
                <textarea
                  className="input"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void submitText();
                    }
                  }}
                  placeholder="예) 안녕하세요, AI 비서 '헬로비서'입니다. 내일 저녁 7시에 2명 예약 가능할까요?"
                  maxLength={1000}
                  data-testid="caller-input"
                />
              </label>
              <div className="row">
                <span className="small muted">Enter 보내기 · Shift+Enter 줄바꿈</span>
                <span className="spacer" />
                <button
                  className={`btn${nextLine ? "" : " primary"}`}
                  onClick={() => void submitText()}
                  disabled={sending || !text.trim()}
                  data-testid="send"
                >
                  <Send size={16} aria-hidden="true" />
                  {sending ? "응답 기다리는 중…" : "보내기"}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/** 답을 기다리는 동안: 보낸 말 + "콜패스가 답을 준비하고 있어요" (실제 걸린 시간만 보여 준다) */
function PendingReply({
  text,
  since,
  now,
  callerType,
  selfLabel,
}: {
  text: string;
  since: number;
  now: number;
  callerType: CallerType | null;
  selfLabel: string;
}) {
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  const SelfIcon = callerType === "human" ? UserRound : Bot;
  return (
    <div className="chat" data-testid="pending-reply">
      <div className="bubble caller pending">
        <span className="who">
          <SelfIcon size={13} aria-hidden="true" />
          {selfLabel}
        </span>
        {text}
      </div>
      <div className="bubble callpass typing" role="status" aria-live="polite">
        <span className="who">
          <PhoneCall size={13} aria-hidden="true" />
          콜패스
        </span>
        <span className="typing-line">
          <span className="typing-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          콜패스가 답을 준비하고 있어요
          <span className="num small muted" aria-hidden="true">
            {sec}초
          </span>
        </span>
        {sec >= 6 && (
          <span className="small muted">
            매장 정보를 확인하고 정책 엔진 판정을 받는 중이에요. 무료 등급 LLM은 10초 넘게 걸리기도 해요.
          </span>
        )}
      </div>
    </div>
  );
}
