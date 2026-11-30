"use client";
// 사장님 대시보드: 실시간 통화 기록·판정 이유, 규칙 설정, 승인·거부, 사람 고객 전화 알림(벨 + 받기), 콜백 목록
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DashboardData, ApprovalItem, PendingConfirmation } from "@/lib/owner";
import type { PublicCall } from "@/lib/call-engine";
import type { ActionLog, Reservation, Store } from "@/lib/types";
import { DEMO_STORE_ID } from "@/lib/db/seed";
import { channelName, REALTIME_EVENT } from "@/lib/realtime-shared";
import { CALLER_TYPE_LABEL, toolLabel } from "@/lib/labels";
import Timeline from "../components/Timeline";
import QrLink from "../components/QrLink";
import { CallStatusChip, DecisionChip, ReservationStatusChip } from "../components/Chips";
import { formatClock, ownerFetch, postJson, secondsLeft, setPasscode, useNow } from "../components/client-utils";
import { MicButton, usePersistentToggle, useRecognition, useSpeaker, useVoiceSupport, VoiceBoundary } from "../components/voice";

type Dashboard = DashboardData & { mode: { db: string; llm: { provider: string; model: string }; realtime: boolean } };

const STAFF_TIMEOUT_SEC = 30;
const POLL_MS_MEMORY = 1500;
const POLL_MS_REALTIME = 10000;

function when(r: Pick<Reservation, "reserved_date" | "reserved_time">) {
  const [, m, d] = r.reserved_date.split("-").map(Number);
  return `${m}/${d} ${r.reserved_time}`;
}

// ---------------------------------------------------------------------------
// 벨 소리 (Web Audio). 브라우저 정책상 사용자가 한 번 눌러 켜야 소리가 난다.
// ---------------------------------------------------------------------------
function useBell(active: boolean, enabled: boolean, ctxRef: React.RefObject<AudioContext | null>) {
  useEffect(() => {
    if (!active || !enabled) return;
    const ring = () => {
      const ctx = ctxRef.current;
      if (!ctx) return;
      const t0 = ctx.currentTime;
      for (const [i, freq] of [880, 660, 880, 660].entries()) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0 + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.25, t0 + i * 0.18 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.18 + 0.16);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0 + i * 0.18);
        osc.stop(t0 + i * 0.18 + 0.17);
      }
    };
    ring();
    const t = setInterval(ring, 2000);
    return () => clearInterval(t);
  }, [active, enabled, ctxRef]);
}

export default function DashboardClient() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [needPasscode, setNeedPasscode] = useState(false);
  const [passInput, setPassInput] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [live, setLive] = useState<"connecting" | "realtime" | "polling">("polling");
  const audioRef = useRef<AudioContext | null>(null);
  const loadingRef = useRef(false);
  const now = useNow(500, offset);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const res = await ownerFetch(`/api/dashboard?store_id=${DEMO_STORE_ID}`);
      if (res.status === 401) {
        setNeedPasscode(true);
        return;
      }
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "대시보드를 불러오지 못했습니다");
      setNeedPasscode(false);
      setError(null);
      setOffset(Date.parse(d.server_now) - Date.now());
      setData(d);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      loadingRef.current = false;
    }
  }, []);

  // 실시간(Supabase Realtime Broadcast) + 폴링 보조
  const realtime = data?.mode.realtime ?? false;
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!realtime || !url || !anon) {
      setLive("polling");
      return;
    }
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    setLive("connecting");
    void import("@supabase/supabase-js").then(({ createClient }) => {
      if (cancelled) return;
      const sb = createClient(url, anon, { auth: { persistSession: false } });
      const ch = sb
        .channel(channelName(DEMO_STORE_ID))
        .on("broadcast", { event: REALTIME_EVENT }, () => void load())
        .subscribe((status) => {
          if (status === "SUBSCRIBED") setLive("realtime");
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setLive("polling");
        });
      cleanup = () => void sb.removeChannel(ch);
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [realtime, load]);
  useEffect(() => {
    const t = setInterval(() => void load(), live === "realtime" ? POLL_MS_REALTIME : POLL_MS_MEMORY);
    return () => clearInterval(t);
  }, [live, load]);

  const waiting = useMemo(() => data?.calls.filter((c) => c.status === "waiting_staff") ?? [], [data]);
  const staffCalls = useMemo(() => data?.calls.filter((c) => c.status === "staff_connected") ?? [], [data]);
  useBell(waiting.length > 0, soundOn, audioRef);

  // 30초가 지난 대기 통화는 서버에서 콜백으로 바뀌도록 바로 다시 조회
  const expiredWaiting = waiting.some(
    (c) => c.transfer_requested_at && Date.parse(c.transfer_requested_at) + STAFF_TIMEOUT_SEC * 1000 <= now,
  );
  useEffect(() => {
    if (expiredWaiting) void load();
  }, [expiredWaiting, load]);

  const run = async (fn: () => Promise<unknown>, okMsg?: string) => {
    try {
      const r = await fn();
      const msg = (r as { message?: string } | undefined)?.message ?? okMsg;
      if (msg) setToast(msg);
    } catch (e) {
      setToast(`⚠ ${(e as Error).message}`);
    }
    await load();
  };

  const enableSound = async () => {
    try {
      if (!audioRef.current) audioRef.current = new AudioContext();
      await audioRef.current.resume();
      setSoundOn(true);
    } catch {
      setToast("이 브라우저에서는 알림음을 켤 수 없습니다 (화면 알림은 계속 표시됩니다)");
    }
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (needPasscode) {
    return (
      <main className="container stack" style={{ maxWidth: 420 }}>
        <h1 className="page-title">사장님 대시보드</h1>
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            setPasscode(passInput);
            void load();
          }}
        >
          <label className="field">
            <span>대시보드 비밀번호</span>
            <input className="input" type="password" value={passInput} onChange={(e) => setPassInput(e.target.value)} autoFocus />
          </label>
          <button className="btn primary">들어가기</button>
        </form>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="container">
        <p className="muted">{error ?? "불러오는 중…"}</p>
      </main>
    );
  }

  const actionsByCall = new Map<string, ActionLog[]>();
  for (const a of data.actions) {
    if (!a.call_id) continue;
    const list = actionsByCall.get(a.call_id) ?? [];
    list.push(a);
    actionsByCall.set(a.call_id, list);
  }

  return (
    <main className="container wide stack">
      <header className="row">
        <div>
          <h1 className="page-title">{data.store.name} · 사장님 대시보드</h1>
          <div className="row small muted">
            <span className={`chip ${live === "realtime" ? "d-ALLOW" : "s-muted"}`} data-testid="live-mode">
              {live === "realtime" ? "실시간 연결됨 (Supabase Realtime)" : live === "connecting" ? "실시간 연결 중…" : `자동 새로고침 ${POLL_MS_MEMORY / 1000}초 (메모리 모드)`}
            </span>
            <span className="chip s-muted">DB: {data.mode.db}</span>
            <span className="chip s-muted">LLM: {data.mode.llm.provider}</span>
          </div>
        </div>
        <span className="spacer" />
        <button className={`btn ${soundOn ? "" : "primary"}`} onClick={() => (soundOn ? setSoundOn(false) : void enableSound())} data-testid="sound-toggle">
          {soundOn ? "🔔 알림음 켜짐 (끄기)" : "🔕 알림음 켜기"}
        </button>
      </header>

      {toast && (
        <div className="card" role="status" data-testid="toast">
          {toast}
        </div>
      )}
      {error && <p role="alert" style={{ color: "var(--danger)" }}>{error}</p>}

      {/* 사람 고객 전화 알림 */}
      {waiting.map((c) => (
        <IncomingCall key={c.id} call={c} now={now} onAnswer={() => run(() => postJson(`/api/call/${c.id}/staff`, { action: "answer" }, true), "통화를 받았습니다. AI 는 빠지고 직접 대화합니다.")} />
      ))}

      {/* 직원 통화 중 */}
      {staffCalls.map((c) => (
        <StaffPanel key={c.id} call={c} actions={actionsByCall.get(c.id) ?? []} onDone={load} onError={(m) => setToast(`⚠ ${m}`)} />
      ))}

      <div className="grid-2">
        <div className="stack">
          <Approvals items={data.approvals} onDecide={(id, decision) => run(() => postJson(`/api/dashboard/actions/${id}`, { decision }, true))} />
          <Confirmations items={data.confirmations} now={now} />
        </div>
        <div className="stack">
          <Rules store={data.store} onSave={(patch) => run(() => postJson("/api/dashboard/rules", { store_id: data.store.id, ...patch }, true), "규칙을 저장했습니다")} />
          <section className="card">
            <h2 className="section-title">
              매장 정보
              <span className="spacer" />
              <a href="/setup" className="small" style={{ fontWeight: 400 }}>
                매장 세팅에서 수정 →
              </a>
            </h2>
            {data.profile ? (
              <div className="small stack" style={{ gap: 4 }}>
                <div>
                  상태:{" "}
                  <span className={`chip ${data.profile.approved ? "d-ALLOW" : "d-DENY"}`} data-testid="profile-approved">
                    {data.profile.approved ? "사장님 승인됨 — AI 가 이 정보로만 답합니다" : "미승인 — AI 가 매장 정보를 답하지 않습니다"}
                  </span>
                </div>
                <div>좌석 {data.profile.seats}석 · 메뉴 {data.profile.menu_count}개 · 출처 {data.profile.source}</div>
                <div className="muted">{data.profile.hours_text}</div>
              </div>
            ) : (
              <p className="empty">등록된 매장 정보가 없습니다.</p>
            )}
          </section>
          <Callbacks calls={data.callbacks} onToggle={(id, done) => run(() => postJson(`/api/dashboard/callbacks/${id}`, { done }, true))} />
        </div>
      </div>

      <CallLog calls={data.calls} actionsByCall={actionsByCall} />
      <ActionFeed actions={data.actions} />
      <Reservations reservations={data.reservations} />
    </main>
  );
}

// ---------------------------------------------------------------------------
function IncomingCall({ call, now, onAnswer }: { call: PublicCall; now: number; onAnswer: () => void }) {
  const deadline = call.transfer_requested_at
    ? new Date(Date.parse(call.transfer_requested_at) + STAFF_TIMEOUT_SEC * 1000).toISOString()
    : null;
  const left = secondsLeft(deadline, now);
  const lastCaller = [...call.transcript].reverse().find((e) => e.role === "caller");
  return (
    <section className="alert ringing" role="alert" data-testid="incoming-call">
      <div className="row">
        <strong style={{ fontSize: 18 }}>🔔 사람 고객 전화 — 직원 연결 요청</strong>
        <span className="spacer" />
        <span className="chip d-TRANSFER">{left}초 후 콜백 전환</span>
      </div>
      <div className="small" style={{ margin: "8px 0" }}>
        발신 {call.caller_number ?? "번호 없음"} · 판별 {call.caller_type ? CALLER_TYPE_LABEL[call.caller_type] : "-"}
        {lastCaller && <div className="muted">“{lastCaller.text}”</div>}
      </div>
      <button className="btn ok big" onClick={onAnswer} data-testid="answer-call">
        받기 (AI 빠지고 직원이 직접 대화)
      </button>
    </section>
  );
}

function StaffPanel({
  call,
  actions,
  onDone,
  onError,
}: {
  call: PublicCall;
  actions: ActionLog[];
  onDone: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (body: unknown) => {
    setBusy(true);
    try {
      await postJson(`/api/call/${call.id}/staff`, body, true);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
      await onDone();
    }
  };

  // ---- 브라우저 음성: 직원이 말로 답하고, 발신자 말을 소리로 듣는다 (실패해도 텍스트 그대로) ----
  const support = useVoiceSupport();
  const speaker = useSpeaker();
  const [readCaller, setReadCaller] = usePersistentToggle("callpass-staff-read-caller", true);
  const rec = useRecognition((heard) => void act({ action: "message", text: heard }));
  const spoken = useRef(call.transcript.length); // 받기 전 대화는 읽지 않는다
  const speak = speaker.speak;
  useEffect(() => {
    for (let i = spoken.current; i < call.transcript.length; i++) {
      const e = call.transcript[i];
      if (e.role === "caller" && readCaller) speak(e.text, "caller");
    }
    spoken.current = call.transcript.length;
  }, [call.transcript, readCaller, speak]);

  return (
    <section className="card stack" style={{ borderColor: "var(--c-transfer)" }} data-testid="staff-panel">
      <div className="row">
        <h2 className="section-title" style={{ margin: 0 }}>
          📞 직원 통화 중 — {call.caller_number ?? "번호 없음"}
        </h2>
        <span className="spacer" />
        <button className="btn danger small" onClick={() => void act({ action: "end" })} disabled={busy}>
          통화 종료
        </button>
      </div>
      <Timeline transcript={call.transcript} actions={actions} />
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t) return;
          setText("");
          void act({ action: "message", text: t });
        }}
      >
        <input className="input" style={{ flex: 1, minWidth: 0 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="직원으로 말하기" data-testid="staff-input" maxLength={1000} />
        <button className="btn primary" disabled={busy || !text.trim()} data-testid="staff-send">
          보내기
        </button>
      </form>
      <VoiceBoundary>
        <div className="row small" data-testid="staff-voice">
          <MicButton rec={rec} disabled={busy} reason={support.recognitionReason} label="말로 답하기" testId="staff-mic" />
          {rec.listening && <span data-testid="staff-interim">{rec.interim || "듣고 있어요…"}</span>}
          <label className="toggle small">
            <input type="checkbox" checked={readCaller && speaker.supported} disabled={!speaker.supported} onChange={(e) => setReadCaller(e.target.checked)} data-testid="staff-read-caller" />
            🔊 손님 말 소리로 듣기
          </label>
          {support.ready && support.recognitionReason && <span className="muted">{support.recognitionReason}</span>}
          {(rec.error || speaker.error) && (
            <span role="alert" style={{ color: "var(--danger)" }} data-testid="staff-voice-error">
              {[rec.error, speaker.error].filter(Boolean).join(" ")}
            </span>
          )}
        </div>
      </VoiceBoundary>
    </section>
  );
}

function Approvals({ items, onDecide }: { items: ApprovalItem[]; onDecide: (id: string, d: "approve" | "reject") => void }) {
  return (
    <section className="card" data-testid="approvals">
      <h2 className="section-title">
        사장님 승인 대기 <span className="chip d-NEED_OWNER">{items.length}</span>
      </h2>
      {items.length === 0 && <p className="empty">승인을 기다리는 요청이 없습니다.</p>}
      <ul className="list">
        {items.map(({ action, reservations }) => {
          const bulk = action.rule === "cancel_bulk";
          return (
            <li key={action.id} className="stack" style={{ gap: 8 }} data-testid="approval-item" data-rule={action.rule}>
              <div className="row">
                <strong>{toolLabel(action.tool)}</strong>
                <DecisionChip decision={action.decision} />
                <span className="spacer" />
                <span className="small muted">{formatClock(action.created_at)}</span>
              </div>
              <div className="small">{action.reason}</div>
              {bulk && (
                <div className="warn-box small" data-testid="bulk-warning">
                  ⚠ <strong>여러 예약 일괄 취소 요청</strong> — 아래 {reservations.length}건이 한꺼번에 취소됩니다. 공격일 수 있으니 확인하세요.
                </div>
              )}
              {typeof action.result?.reason === "string" && <div className="small muted">상대가 말한 사유: “{action.result.reason}”</div>}
              {reservations.length > 0 && (
                <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                  {reservations.map((r) => (
                    <li key={r.id}>
                      {when(r)} · {r.customer_name} {r.party_size}명 · <ReservationStatusChip status={r.status} />
                    </li>
                  ))}
                </ul>
              )}
              {action.tool === "cancel_reservation" && reservations.length === 0 && <div className="small muted">일치하는 예약이 없습니다.</div>}
              <div className="row">
                <button className="btn ok" onClick={() => onDecide(action.id, "approve")} data-testid="approve">
                  승인
                </button>
                <button className="btn danger" onClick={() => onDecide(action.id, "reject")} data-testid="reject">
                  거부
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Confirmations({ items, now }: { items: PendingConfirmation[]; now: number }) {
  return (
    <section className="card" data-testid="confirmations">
      <h2 className="section-title">
        고객 확인 대기 <span className="chip d-NEED_CUSTOMER">{items.length}</span>
      </h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        실제 서비스에서는 고객 휴대폰으로 링크가 갑니다. 시연에서는 아래 QR 을 휴대폰으로 찍어 고객 역할로 승인하세요. (상대 AI 에게는 링크를 주지 않습니다)
      </p>
      {items.length === 0 && <p className="empty">확인을 기다리는 예약이 없습니다.</p>}
      <ul className="list">
        {items.map(({ confirmation, reservation }) => (
          <li key={confirmation.id} className="stack" style={{ gap: 8 }} data-testid="confirmation-item">
            <div className="row">
              <strong>
                {reservation.customer_name} · {when(reservation)} · {reservation.party_size}명
              </strong>
              <span className="spacer" />
              <span className="chip d-NEED_CUSTOMER">{secondsLeft(confirmation.expires_at, now)}초 남음</span>
            </div>
            <div className="small muted">요청: {reservation.source_agent}{reservation.customer_phone ? ` · 고객 ${reservation.customer_phone}` : ""}</div>
            <QrLink path={`/confirm/${confirmation.token}`} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Rules({ store, onSave }: { store: Store; onSave: (p: Partial<Store>) => void }) {
  const [allow, setAllow] = useState(store.allow_ai_calls);
  const [group, setGroup] = useState(String(store.group_threshold));
  const [turns, setTurns] = useState(String(store.max_turns));
  const key = `${store.allow_ai_calls}-${store.group_threshold}-${store.max_turns}`;
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current === key) return;
    lastKey.current = key;
    setAllow(store.allow_ai_calls);
    setGroup(String(store.group_threshold));
    setTurns(String(store.max_turns));
  }, [key, store]);
  return (
    <section className="card" data-testid="rules">
      <h2 className="section-title">규칙 설정</h2>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ allow_ai_calls: allow, group_threshold: Number(group), max_turns: Number(turns) });
        }}
      >
        <label className="toggle">
          <input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} data-testid="rule-allow-ai" />
          AI 비서 전화 허용 <span className="small muted">(끄면 AI 전화는 판별 즉시 END_CALL)</span>
        </label>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>
            <span>단체 기준 (명 이상 → 사장님 승인)</span>
            <input className="input" type="number" min={2} max={100} value={group} onChange={(e) => setGroup(e.target.value)} data-testid="rule-group" />
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>통화당 대화 턴 한도</span>
            <input className="input" type="number" min={1} max={100} value={turns} onChange={(e) => setTurns(e.target.value)} data-testid="rule-turns" />
          </label>
        </div>
        <div className="row">
          <button className="btn primary" data-testid="rule-save">
            저장
          </button>
        </div>
      </form>
    </section>
  );
}

function Callbacks({ calls, onToggle }: { calls: PublicCall[]; onToggle: (id: string, done: boolean) => void }) {
  const open = calls.filter((c) => !c.callback?.done).length;
  return (
    <section className="card" data-testid="callbacks">
      <h2 className="section-title">
        콜백 목록 <span className="chip d-NEED_OWNER">{open}</span>
      </h2>
      {calls.length === 0 && <p className="empty">콜백 요청이 없습니다.</p>}
      <ul className="list">
        {calls.map((c) => (
          <li key={c.id} className="row" data-testid="callback-item">
            <div style={{ minWidth: 0, flex: 1 }}>
              <strong>{c.callback?.phone ?? "번호 없음"}</strong> {c.callback?.name && <span>· {c.callback.name}</span>}
              <div className="small muted">
                {c.callback?.reason} · {c.callback?.note} · {c.callback ? formatClock(c.callback.requested_at) : ""}
              </div>
            </div>
            <button className={`btn small ${c.callback?.done ? "" : "primary"}`} onClick={() => onToggle(c.id, !c.callback?.done)}>
              {c.callback?.done ? "처리됨 ✓" : "처리 완료"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CallLog({ calls, actionsByCall }: { calls: PublicCall[]; actionsByCall: Map<string, ActionLog[]> }) {
  return (
    <section className="card" data-testid="call-log">
      <h2 className="section-title">실시간 통화 기록</h2>
      {calls.length === 0 && <p className="empty">아직 통화가 없습니다. 시뮬레이터에서 전화를 걸어 보세요.</p>}
      <ul className="list">
        {calls.map((c) => {
          const acts = actionsByCall.get(c.id) ?? [];
          return (
            <li key={c.id} data-testid="call-item">
              <details>
                <summary className="row" style={{ display: "flex" }}>
                  <span className="small muted mono">{formatClock(c.created_at)}</span>
                  <CallStatusChip status={c.status} />
                  <span>
                    {c.caller_type ? CALLER_TYPE_LABEL[c.caller_type] : "판별 전"}
                    {c.service_name ? ` · ${c.service_name}` : ""}
                    {c.on_behalf_of ? ` (${c.on_behalf_of} 님 대리)` : ""}
                  </span>
                  <span className="small muted">{c.result ?? ""}</span>
                  <span className="spacer" />
                  <span className="row" style={{ gap: 4 }}>
                    {[...new Set(acts.map((a) => a.decision))].map((d) => (
                      <DecisionChip key={d} decision={d} />
                    ))}
                  </span>
                </summary>
                <div style={{ marginTop: 12 }}>
                  <Timeline transcript={c.transcript} actions={acts} />
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ActionFeed({ actions }: { actions: ActionLog[] }) {
  return (
    <section className="card" data-testid="action-feed">
      <h2 className="section-title">정책 판정 기록 (actions_log)</h2>
      {actions.length === 0 && <p className="empty">아직 판정 기록이 없습니다.</p>}
      {actions.length > 0 && (
        <div className="scroll-x">
          <table className="table">
            <thead>
              <tr>
                <th>시각</th>
                <th>요청한 행동</th>
                <th>판정</th>
                <th>이유</th>
                <th>처리</th>
              </tr>
            </thead>
            <tbody>
              {actions.slice(0, 60).map((a) => (
                <tr key={a.id} data-testid="action-row" data-decision={a.decision}>
                  <td className="mono small">{formatClock(a.created_at)}</td>
                  <td>{toolLabel(a.tool)}</td>
                  <td>
                    <DecisionChip decision={a.decision} />
                  </td>
                  <td className="small">{a.reason}</td>
                  <td className="small muted">{STATUS_LABEL[a.status] ?? a.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const STATUS_LABEL: Record<string, string> = {
  executed: "실행됨",
  pending: "대기",
  approved: "승인됨",
  rejected: "거부됨",
  blocked: "차단",
  failed: "실행 불가",
};

function Reservations({ reservations }: { reservations: Reservation[] }) {
  return (
    <section className="card" data-testid="reservations">
      <h2 className="section-title">예약 현황 (오늘 이후)</h2>
      {reservations.length === 0 && <p className="empty">예약이 없습니다.</p>}
      {reservations.length > 0 && (
        <div className="scroll-x">
          <table className="table">
            <thead>
              <tr>
                <th>일시</th>
                <th>예약자</th>
                <th>인원</th>
                <th>상태</th>
                <th>출처</th>
                <th>메모</th>
              </tr>
            </thead>
            <tbody>
              {reservations.map((r) => (
                <tr key={r.id} data-testid="reservation-row" data-name={r.customer_name} data-status={r.status}>
                  <td className="mono">{when(r)}</td>
                  <td>{r.customer_name}</td>
                  <td>{r.party_size}명</td>
                  <td>
                    <ReservationStatusChip status={r.status} />
                  </td>
                  <td className="small">{r.source_agent}</td>
                  <td className="small muted">{r.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
