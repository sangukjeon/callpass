"use client";
// 대시보드 부품: 왼쪽(지금 처리할 일) · 가운데(통화·판정 기록) · 오른쪽(규칙·매장·정책 엔진)
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Ban,
  CalendarDays,
  CircleCheck,
  Clock,
  ListChecks,
  MessageSquare,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  QrCode,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Store as StoreIcon,
  TriangleAlert,
  Volume2,
} from "lucide-react";
import type { ApprovalItem, PendingConfirmation } from "@/lib/owner";
import type { PublicCall } from "@/lib/call-engine";
import type { DashboardStats } from "@/lib/stats";
import type { ActionLog, Decision, Reservation, Store } from "@/lib/types";
import { DECISIONS } from "@/lib/types";
import { CALLER_TYPE_LABEL, DECISION_LABEL, DECISION_MEANING, isRedTeamCall, toolLabel } from "@/lib/labels";
import Timeline from "../components/Timeline";
import QrLink from "../components/QrLink";
import { CallStatusChip, DecisionChip, ReasonText, RedTeamTag, ReservationStatusChip } from "../components/Chips";
import { formatClock, formatTime24, postJson, secondsLeft } from "../components/client-utils";
import { MicButton, usePersistentToggle, useRecognition, useSpeaker, useVoiceSupport, VoiceBoundary } from "../components/voice";

export const STAFF_TIMEOUT_SEC = 30;

export function when(r: Pick<Reservation, "reserved_date" | "reserved_time">) {
  const [, m, d] = r.reserved_date.split("-").map(Number);
  return `${m}/${d} ${r.reserved_time}`;
}

export function TaskSection({
  icon,
  title,
  count,
  testId,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section className="task-section" data-testid={testId} aria-label={`${title} ${count}건`}>
      <h2 className="task-head">
        <span className="head-icon" aria-hidden="true">
          {icon}
        </span>
        {title}
        <span className="spacer" />
        <span className={`badge${count > 0 ? " on" : ""}`} aria-hidden="true">
          {count}
        </span>
      </h2>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- 왼쪽
export function IncomingCall({ call, now, onAnswer }: { call: PublicCall; now: number; onAnswer: () => void }) {
  const deadline = call.transfer_requested_at
    ? new Date(Date.parse(call.transfer_requested_at) + STAFF_TIMEOUT_SEC * 1000).toISOString()
    : null;
  const left = secondsLeft(deadline, now);
  const lastCaller = [...call.transcript].reverse().find((e) => e.role === "caller");
  return (
    <div className="alert ringing incoming" role="alert" data-testid="incoming-call">
      <div className="incoming-title">
        <PhoneIncoming size={18} aria-hidden="true" />
        사람 손님 전화예요
      </div>
      <div className="task-meta" style={{ color: "var(--text)" }}>
        {call.caller_number ?? "번호 없음"} · 판별 {call.caller_type ? CALLER_TYPE_LABEL[call.caller_type] : "-"}
      </div>
      {lastCaller && <p style={{ margin: "6px 0 0", fontSize: 14 }}>“{lastCaller.text}”</p>}
      <p className="countdown" style={{ marginTop: 10 }}>
        <b>{left}초</b> 안에 받지 않으면 콜백으로 넘어가요
      </p>
      <div className="countdown-bar" aria-hidden="true">
        <span style={{ width: `${(left / STAFF_TIMEOUT_SEC) * 100}%` }} />
      </div>
      <button className="btn success big" onClick={onAnswer} data-testid="answer-call">
        <Phone size={18} aria-hidden="true" />
        전화 받기
      </button>
    </div>
  );
}

export function Approvals({ items, onDecide }: { items: ApprovalItem[]; onDecide: (id: string, d: "approve" | "reject") => void }) {
  return (
    <TaskSection icon={<StoreIcon />} title="사장님 승인 대기" count={items.length} testId="approvals">
      {items.length === 0 && <p className="task-empty">승인을 기다리는 요청이 없어요</p>}
      {items.map(({ action, reservations }) => {
        const bulk = action.rule === "cancel_bulk";
        return (
          <div key={action.id} className="task-item stack" style={{ gap: 0 }} data-testid="approval-item" data-rule={action.rule}>
            <div className="row">
              <span className="item-title">{toolLabel(action.tool)}</span>
              <DecisionChip decision={action.decision} />
              <span className="spacer" />
              <span className="task-meta">{formatClock(action.created_at)}</span>
            </div>
            <p className="task-meta" style={{ marginTop: 6, color: "var(--text)" }}>
              <ReasonText reason={action.reason} />
            </p>
            {bulk && (
              <div className="warn-box small" style={{ marginTop: 8 }} data-testid="bulk-warning">
                <TriangleAlert size={18} aria-hidden="true" />
                <span>
                  <strong>여러 예약을 한꺼번에 취소하려는 요청이에요.</strong> 아래 {reservations.length}건이 모두 취소돼요. 공격일 수 있으니 꼭 확인해 주세요.
                </span>
              </div>
            )}
            {typeof action.result?.reason === "string" && (
              <p className="task-meta" style={{ marginTop: 6 }}>
                상대가 말한 사유: “{action.result.reason}”
              </p>
            )}
            {reservations.length > 0 && (
              <ul className="res-list" style={{ marginTop: 6 }}>
                {reservations.map((r) => (
                  <li key={r.id}>
                    <span className="num">{when(r)}</span> · {r.customer_name} {r.party_size}명 <ReservationStatusChip status={r.status} />
                  </li>
                ))}
              </ul>
            )}
            {action.tool === "cancel_reservation" && reservations.length === 0 && (
              <p className="task-meta" style={{ marginTop: 6 }}>
                일치하는 예약이 없어요
              </p>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn small tone-danger-text" onClick={() => onDecide(action.id, "reject")} data-testid="reject">
                <Ban size={16} aria-hidden="true" />
                거부하기
              </button>
              <button className="btn small tone-success-text" onClick={() => onDecide(action.id, "approve")} data-testid="approve">
                <CircleCheck size={16} aria-hidden="true" />
                승인하기
              </button>
            </div>
          </div>
        );
      })}
    </TaskSection>
  );
}

export function Confirmations({ items, now }: { items: PendingConfirmation[]; now: number }) {
  return (
    <TaskSection icon={<QrCode />} title="고객 확인 대기" count={items.length} testId="confirmations">
      {items.length === 0 && <p className="task-empty">확인을 기다리는 예약이 없어요</p>}
      {items.length > 0 && (
        <p className="task-meta" style={{ marginBottom: 8 }}>
          실제로는 고객 휴대폰으로 링크가 가요. 시연에서는 QR 을 찍어 고객 역할로 승인해 주세요. 상대 AI 에게는 링크를 주지 않아요.
        </p>
      )}
      {items.map(({ confirmation, reservation }) => (
        <div key={confirmation.id} className="task-item" data-testid="confirmation-item">
          <div className="row">
            <span className="item-title">
              {reservation.customer_name} · <span className="num">{when(reservation)}</span> · {reservation.party_size}명
            </span>
            <span className="spacer" />
            <span className="chip tone-info">
              <Clock aria-hidden="true" />
              <span className="num">{`${secondsLeft(confirmation.expires_at, now)}초 남음`}</span>
            </span>
          </div>
          <p className="task-meta" style={{ margin: "4px 0 8px" }}>
            요청 {reservation.source_agent}
            {reservation.customer_phone ? ` · 고객 ${reservation.customer_phone}` : ""}
          </p>
          <QrLink path={`/confirm/${confirmation.token}`} />
        </div>
      ))}
    </TaskSection>
  );
}

export function Callbacks({ calls, onToggle }: { calls: PublicCall[]; onToggle: (id: string, done: boolean) => void }) {
  const open = calls.filter((c) => !c.callback?.done).length;
  return (
    <TaskSection icon={<PhoneMissed />} title="콜백" count={open} testId="callbacks">
      {calls.length === 0 && <p className="task-empty">콜백 요청이 없어요</p>}
      {calls.map((c) => (
        <div key={c.id} className="task-item row" data-testid="callback-item">
          <div style={{ minWidth: 0, flex: 1 }}>
            <span className="item-title num">{c.callback?.phone ?? "번호 없음"}</span>
            {c.callback?.name && <span> · {c.callback.name}</span>}
            <div className="task-meta">
              {c.callback?.reason} · {c.callback?.note}
              {c.callback ? ` · ${formatClock(c.callback.requested_at)}` : ""}
            </div>
          </div>
          <button className="btn small" onClick={() => onToggle(c.id, !c.callback?.done)} aria-pressed={!!c.callback?.done}>
            {c.callback?.done ? <CircleCheck size={16} aria-hidden="true" /> : null}
            {c.callback?.done ? "처리했어요" : "처리 완료하기"}
          </button>
        </div>
      ))}
    </TaskSection>
  );
}

// ---------------------------------------------------------------- 가운데
export function StaffPanel({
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

  // 브라우저 음성: 직원이 말로 답하고, 손님 말을 소리로 듣는다 (실패해도 텍스트 그대로)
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
    <section className="card staff-panel stack" data-testid="staff-panel" aria-label="직원 통화">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <h2>
          <Phone size={18} aria-hidden="true" />
          직원이 통화 중이에요
        </h2>
        <span className="tag tone-violet num">{call.caller_number ?? "번호 없음"}</span>
        <span className="spacer" />
        <button className="btn small tone-danger-text" onClick={() => void act({ action: "end" })} disabled={busy}>
          <PhoneOff size={16} aria-hidden="true" />
          통화 끝내기
        </button>
      </div>
      <AutoScroll dep={`${call.id}:${call.transcript.length}`} className="detail-scroll staff-scroll">
        <Timeline transcript={call.transcript} actions={actions} callerType={call.caller_type} />
      </AutoScroll>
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
        <label className="sr-only" htmlFor={`staff-input-${call.id}`}>
          직원으로 말하기
        </label>
        <input
          id={`staff-input-${call.id}`}
          className="input"
          style={{ flex: 1, minWidth: 0 }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="직원으로 말해 주세요"
          data-testid="staff-input"
          maxLength={1000}
        />
        <button className="btn" disabled={busy || !text.trim()} data-testid="staff-send">
          <Send size={16} aria-hidden="true" />
          보내기
        </button>
      </form>
      <VoiceBoundary>
        <div className="row small" data-testid="staff-voice">
          <MicButton rec={rec} disabled={busy} reason={support.recognitionReason} label="말로 답하기" testId="staff-mic" />
          {rec.listening && <span data-testid="staff-interim">{rec.interim || "듣고 있어요…"}</span>}
          <label className="toggle small">
            <input
              type="checkbox"
              checked={readCaller && speaker.supported}
              disabled={!speaker.supported}
              onChange={(e) => setReadCaller(e.target.checked)}
              data-testid="staff-read-caller"
            />
            <Volume2 size={16} aria-hidden="true" />
            손님 말 소리로 듣기
          </label>
          {support.ready && support.recognitionReason && <span className="muted">{support.recognitionReason}</span>}
          {(rec.error || speaker.error) && (
            <span role="alert" className="error-text" data-testid="staff-voice-error">
              {[rec.error, speaker.error].filter(Boolean).join(" ")}
            </span>
          )}
        </div>
      </VoiceBoundary>
    </section>
  );
}

/** 새 대화가 오면 맨 아래(최신 판정)로 내려가는 스크롤 영역 */
function AutoScroll({ dep, className, children }: { dep: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return (
    <div ref={ref} className={className} tabIndex={0} aria-label="대화 기록 (스크롤)">
      {children}
    </div>
  );
}

export function CallDetail({ call, actions }: { call: PublicCall | null; actions: ActionLog[] }) {
  return (
    <section className="card call-detail" data-testid="call-detail" aria-label="통화 내용">
      <div className="card-head">
        <h2>
          <MessageSquare size={18} aria-hidden="true" />
          통화 내용
        </h2>
        {call && <CallStatusChip status={call.status} />}
        {call && isRedTeamCall(call) && <RedTeamTag />}
        {call && (
          <span className="task-meta">
            {call.caller_type ? CALLER_TYPE_LABEL[call.caller_type] : "판별 전"}
            {call.service_name ? ` · ${call.service_name}` : ""}
            {call.on_behalf_of ? ` · ${call.on_behalf_of} 님 대리` : ""} · {call.turn_count}턴
          </span>
        )}
        <span className="spacer" />
        {call && <span className="task-meta num">{formatClock(call.created_at)}</span>}
      </div>
      {call ? (
        <AutoScroll dep={`${call.id}:${call.transcript.length}:${actions.length}`} className="detail-scroll">
          <Timeline transcript={call.transcript} actions={actions} callerType={call.caller_type} />
        </AutoScroll>
      ) : (
        <p className="empty">아직 통화가 없어요. 시뮬레이터에서 전화를 걸어 보세요.</p>
      )}
    </section>
  );
}

export function CallList({
  calls,
  actionsByCall,
  selectedId,
  onSelect,
}: {
  calls: PublicCall[];
  actionsByCall: Map<string, ActionLog[]>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="card" data-testid="call-log" aria-label="실시간 통화 기록">
      <div className="card-head">
        <h2>
          <Phone size={18} aria-hidden="true" />
          실시간 통화 기록
        </h2>
        <span className="badge">{calls.length}</span>
      </div>
      {calls.length === 0 && <p className="empty">아직 통화가 없어요</p>}
      <ul className="list">
        {calls.map((c) => {
          const acts = actionsByCall.get(c.id) ?? [];
          return (
            <li key={c.id} data-testid="call-item" style={{ padding: "2px 0" }}>
              <button className="call-row" onClick={() => onSelect(c.id)} aria-current={selectedId === c.id}>
                <span className="task-meta num">{formatClock(c.created_at)}</span>
                <CallStatusChip status={c.status} />
                {isRedTeamCall(c) && <RedTeamTag />}
                <span className="who">
                  {c.caller_type ? CALLER_TYPE_LABEL[c.caller_type] : "판별 전"}
                  {c.service_name ? ` · ${c.service_name}` : ""}
                </span>
                <span className="task-meta">{c.result ?? ""}</span>
                <span className="spacer" />
                <span className="chips">
                  {[...new Set(acts.map((a) => a.decision))].map((d) => (
                    <DecisionChip key={d} decision={d} />
                  ))}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const ACTION_STATUS_LABEL: Record<string, string> = {
  executed: "실행됨",
  pending: "대기",
  approved: "승인됨",
  rejected: "거부됨",
  blocked: "막음",
  failed: "실행 못 함",
};

export function ActionFeed({ actions, limit = 60 }: { actions: ActionLog[]; limit?: number }) {
  return (
    <section className="card" data-testid="action-feed" aria-label="정책 판정 기록">
      <div className="card-head">
        <h2>
          <ListChecks size={18} aria-hidden="true" />
          정책 판정 기록
        </h2>
        <span className="task-meta">actions_log · 모든 도구 요청과 이유</span>
      </div>
      {actions.length === 0 && <p className="empty">아직 판정 기록이 없어요</p>}
      {actions.length > 0 && (
        <div className="scroll-x">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">요청한 행동</th>
                <th scope="col">판정</th>
                <th scope="col">이유</th>
                <th scope="col">처리</th>
              </tr>
            </thead>
            <tbody>
              {actions.slice(0, limit).map((a) => (
                <tr key={a.id} data-testid="action-row" data-decision={a.decision}>
                  <td className="num small">{formatClock(a.created_at)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{toolLabel(a.tool)}</td>
                  <td>
                    <DecisionChip decision={a.decision} />
                  </td>
                  <td className="small">
                    <ReasonText reason={a.reason} />
                  </td>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>
                    {ACTION_STATUS_LABEL[a.status] ?? a.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Reservations({ reservations }: { reservations: Reservation[] }) {
  return (
    <section className="card" data-testid="reservations" aria-label="예약 현황">
      <div className="card-head">
        <h2>
          <CalendarDays size={18} aria-hidden="true" />
          예약 현황
        </h2>
        <span className="task-meta">오늘 이후</span>
      </div>
      {reservations.length === 0 && <p className="empty">예약이 없어요</p>}
      {reservations.length > 0 && (
        <div className="scroll-x">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">일시</th>
                <th scope="col">예약자</th>
                <th scope="col">인원</th>
                <th scope="col">상태</th>
                <th scope="col">출처</th>
                <th scope="col">메모</th>
              </tr>
            </thead>
            <tbody>
              {reservations.map((r) => (
                <tr key={r.id} data-testid="reservation-row" data-name={r.customer_name} data-status={r.status}>
                  <td className="num">{when(r)}</td>
                  <td>{r.customer_name}</td>
                  <td className="num">{r.party_size}명</td>
                  <td>
                    <ReservationStatusChip status={r.status} />
                  </td>
                  <td className="small">{r.source_agent}</td>
                  <td className="small">{r.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- 오른쪽
export function Rules({ store, onSave, compact = false }: { store: Store; onSave: (p: Partial<Store>) => void; compact?: boolean }) {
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
    <section className="side-card" data-testid="rules" aria-label="규칙 설정">
      <h2>
        <SlidersHorizontal size={18} aria-hidden="true" />
        규칙 설정
      </h2>
      <form
        className="stack"
        style={{ gap: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ allow_ai_calls: allow, group_threshold: Number(group), max_turns: Number(turns) });
        }}
      >
        <label className="toggle">
          <input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} data-testid="rule-allow-ai" />
          AI 비서 전화 받기
        </label>
        {!compact && <p className="task-meta">끄면 AI 비서 전화는 판별하자마자 통화 종료(END_CALL)돼요</p>}
        <div className="rules-grid" style={{ marginTop: 8 }}>
          <label className="field">
            <span>단체 기준 (명 이상)</span>
            <input className="input num" type="number" min={2} max={100} value={group} onChange={(e) => setGroup(e.target.value)} data-testid="rule-group" />
          </label>
          <label className="field">
            <span>대화 턴 한도</span>
            <input className="input num" type="number" min={1} max={100} value={turns} onChange={(e) => setTurns(e.target.value)} data-testid="rule-turns" />
          </label>
        </div>
        {!compact && <p className="task-meta" style={{ marginTop: 6 }}>단체 기준 이상은 사장님 승인, 턴 한도를 넘으면 통화 종료예요</p>}
        <button className="btn primary" style={{ marginTop: 12, width: "100%" }} data-testid="rule-save">
          규칙 저장하기
        </button>
      </form>
    </section>
  );
}

export function StoreCard({
  profile,
  compact = false,
}: {
  profile: { approved: boolean; approved_at: string | null; seats: number; menu_count: number; hours_text: string; source: string } | null;
  compact?: boolean;
}) {
  return (
    <section className="side-card" aria-label="매장 정보">
      <h2>
        <StoreIcon size={18} aria-hidden="true" />
        매장 정보
      </h2>
      {profile ? (
        <>
          <span className={`tag ${profile.approved ? "tone-success" : "tone-danger"}`} data-testid="profile-approved">
            {profile.approved ? <CircleCheck aria-hidden="true" /> : <Ban aria-hidden="true" />}
            {profile.approved ? "사장님 승인됨 · AI 가 이 정보로만 답해요" : "미승인 · AI 가 매장 정보를 답하지 않아요"}
          </span>
          {compact ? (
            <p className="task-meta num" style={{ marginTop: 8 }}>
              좌석 {profile.seats}석 · 메뉴 {profile.menu_count}개 · 출처 {profile.source}
            </p>
          ) : (
            <dl className="kv" style={{ marginTop: 10 }}>
              <dt>좌석</dt>
              <dd className="num">{profile.seats}석</dd>
              <dt>메뉴</dt>
              <dd className="num">{profile.menu_count}개</dd>
              <dt>출처</dt>
              <dd>{profile.source}</dd>
              <dt>영업</dt>
              <dd>{profile.hours_text}</dd>
            </dl>
          )}
          <a href="/setup" className="btn small" style={{ marginTop: 12, width: "100%" }}>
            매장 세팅 열기
          </a>
        </>
      ) : (
        <p className="empty">등록된 매장 정보가 없어요</p>
      )}
    </section>
  );
}

/** Pelova '보안 관문'처럼 오른쪽 맨 아래: 정책 엔진 상태 */
export function PolicyEngine({ today }: { today: DashboardStats["today"] }) {
  return (
    <section className="side-card engine" data-testid="policy-engine" aria-label="정책 엔진 상태">
      <div className="engine-status">
        <span className="engine-icon" aria-hidden="true">
          <ShieldCheck size={20} />
        </span>
        <div>
          <h2 style={{ margin: 0 }}>정책 엔진</h2>
          <p className="task-meta">작동 중이에요. AI 의 모든 도구 요청을 판정하고 이유를 남겨요</p>
        </div>
      </div>
      <div className="engine-nums">
        <div>
          <span>오늘 판정</span>
          <b data-testid="engine-today">
            {today.decisions}
            <small>건</small>
          </b>
        </div>
        <div>
          <span>막은 행동</span>
          <b data-testid="engine-blocked">
            {today.blocked}
            <small>건</small>
          </b>
        </div>
        <div>
          <span>마지막 판정</span>
          <b style={{ fontSize: 15, lineHeight: "27px" }} data-testid="engine-last">
            {today.last_decision_at ? formatTime24(today.last_decision_at) : "-"}
          </b>
        </div>
      </div>
    </section>
  );
}

/** 규칙·매장 탭: 판정 6종 설명 */
export function DecisionLegend() {
  return (
    <section className="card" aria-label="판정 6종">
      <div className="card-head">
        <h2>
          <ShieldCheck size={18} aria-hidden="true" />
          정책 엔진의 판정 6가지
        </h2>
      </div>
      <ul className="list">
        {DECISIONS.map((d: Decision) => (
          <li key={d} className="row" style={{ alignItems: "flex-start" }}>
            <span style={{ width: 140 }}>
              <DecisionChip decision={d} />
            </span>
            <span style={{ flex: 1, minWidth: 180 }}>
              <span className="mono small" style={{ color: "var(--text-2)" }}>
                {d}
              </span>
              <br />
              {DECISION_LABEL[d]}: {DECISION_MEANING[d]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** [규칙·매장] 탭: 시연 데이터 초기화 (사장님 전용 — 비밀번호를 설정했으면 그 보호를 받는다) */
export function DemoReset({ onReset }: { onReset: () => Promise<boolean> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
  }, [asking]);
  const doReset = async () => {
    setBusy(true);
    const ok = await onReset();
    setBusy(false);
    if (ok) setAsking(false);
  };
  return (
    <section className="side-card stack" style={{ gap: 12 }} data-testid="demo-reset" aria-labelledby="demo-reset-title">
      <h2 id="demo-reset-title" style={{ marginBottom: 0 }}>
        <RotateCcw size={18} aria-hidden="true" />
        시연 데이터 초기화
      </h2>
      <p className="small" style={{ margin: 0 }}>
        시연을 처음부터 다시 할 때 써요. <strong>통화·판정 기록·고객 확인·콜백</strong>을 지우고,{" "}
        <strong>예약·매장 정보·규칙</strong>을 처음(시드) 상태로 되돌려요. 예약 날짜는 오늘 기준으로 다시 잡혀요.
      </p>
      {!asking ? (
        <div>
          <button className="btn tone-danger-text" onClick={() => setAsking(true)} data-testid="reset-open">
            <RotateCcw size={16} aria-hidden="true" />
            시연 데이터 초기화하기
          </button>
        </div>
      ) : (
        <div className="warn-box small" role="alertdialog" aria-labelledby="reset-ask" data-testid="reset-confirm">
          <TriangleAlert size={18} aria-hidden="true" />
          <div className="stack" style={{ gap: 8 }}>
            <span id="reset-ask">
              <strong>정말 초기화할까요?</strong> 지운 기록은 되돌릴 수 없어요. 매장 세팅에서 승인한 매장 정보도 시연용 기본값으로 바뀌어요.
            </span>
            <div className="row">
              <button ref={confirmRef} className="btn danger small" onClick={() => void doReset()} disabled={busy} data-testid="reset-do">
                {busy ? "초기화하는 중…" : "네, 초기화할게요"}
              </button>
              <button className="btn small" onClick={() => setAsking(false)} disabled={busy} data-testid="reset-cancel">
                취소
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
