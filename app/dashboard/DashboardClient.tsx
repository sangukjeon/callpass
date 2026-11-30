"use client";
// 사장님 대시보드 (Pelova 3단 작업 화면 참고)
//  상단 바: 로고 · 매장 이름 · 모드 칩 · 실시간 연결 상태 · 알림음
//  탭: [실시간 | 통계 | 규칙·매장]
//  실시간 = 왼쪽 "지금 처리할 일" · 가운데 통화 기록·판정 기록 · 오른쪽 규칙·매장·정책 엔진
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Bell, BellOff, CircleAlert, PhoneIncoming, Radio, Settings2, Store as StoreIcon, Wifi } from "lucide-react";
import type { DashboardData } from "@/lib/owner";
import type { ActionLog, Store } from "@/lib/types";
import { DEMO_STORE_ID } from "@/lib/db/seed";
import { channelName, REALTIME_EVENT } from "@/lib/realtime-shared";
import NavBar from "../components/NavBar";
import PasscodeForm from "../components/PasscodeForm";
import { ownerFetch, postJson, useNow } from "../components/client-utils";
import {
  ActionFeed,
  Approvals,
  CallDetail,
  CallList,
  Callbacks,
  Confirmations,
  DecisionLegend,
  DemoReset,
  IncomingCall,
  PolicyEngine,
  Reservations,
  Rules,
  STAFF_TIMEOUT_SEC,
  StaffPanel,
  StoreCard,
  TaskSection,
} from "./parts";
import StatsTab from "./StatsTab";

type Dashboard = DashboardData & { mode: { db: string; llm: { provider: string; model: string }; realtime: boolean } };
type Tab = "live" | "stats" | "rules";

const POLL_MS_MEMORY = 1500;
const POLL_MS_REALTIME = 10000;
const TABS: { id: Tab; label: string; icon: typeof Radio }[] = [
  { id: "live", label: "실시간", icon: Radio },
  { id: "stats", label: "통계", icon: BarChart3 },
  { id: "rules", label: "규칙·매장", icon: Settings2 },
];

// 벨 소리 (Web Audio). 브라우저 정책상 사용자가 한 번 눌러 켜야 소리가 난다.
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
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [live, setLive] = useState<"connecting" | "realtime" | "polling">("polling");
  const [tab, setTab] = useState<Tab>("live");
  const [selectedCall, setSelectedCall] = useState<string | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const loadingRef = useRef(false);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ live: null, stats: null, rules: null });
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
      if (!res.ok) throw new Error(d.error ?? "대시보드를 불러오지 못했어요");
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
      if (msg) setToast({ text: msg, error: false });
    } catch (e) {
      setToast({ text: (e as Error).message, error: true });
    }
    await load();
  };

  const toggleSound = async () => {
    if (soundOn) {
      setSoundOn(false);
      return;
    }
    try {
      if (!audioRef.current) audioRef.current = new AudioContext();
      await audioRef.current.resume();
      setSoundOn(true);
    } catch {
      setToast({ text: "이 브라우저에서는 알림음을 켤 수 없어요. 화면 알림은 계속 보여요", error: true });
    }
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (needPasscode) return <PasscodeForm title="사장님 대시보드" onSubmit={() => void load()} />;

  if (!data) {
    return (
      <>
        <NavBar />
        <main className="container">
          <p className="muted">{error ?? "불러오는 중이에요…"}</p>
        </main>
      </>
    );
  }

  const actionsByCall = new Map<string, ActionLog[]>();
  for (const a of data.actions) {
    if (!a.call_id) continue;
    const list = actionsByCall.get(a.call_id) ?? [];
    list.push(a);
    actionsByCall.set(a.call_id, list);
  }
  const detailCall = data.calls.find((c) => c.id === selectedCall) ?? data.calls[0] ?? null;
  const demoMode = data.mode.db !== "supabase" || data.mode.llm.provider === "demo";
  const saveRules = (patch: Partial<Store>) =>
    run(() => postJson("/api/dashboard/rules", { store_id: data.store.id, ...patch }, true), "규칙을 저장했어요");
  const decide = (id: string, decision: "approve" | "reject") => run(() => postJson(`/api/dashboard/actions/${id}`, { decision }, true));
  const resetDemo = async () => {
    try {
      const r = await postJson<{ message?: string }>("/api/dashboard/reset", { store_id: data.store.id, confirm: "reset-demo" }, true);
      setToast({ text: r.message ?? "시연 데이터를 처음 상태로 되돌렸어요", error: false });
      setSelectedCall(null);
      await load();
      return true;
    } catch (e) {
      setToast({ text: (e as Error).message, error: true });
      return false;
    }
  };
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length].id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <>
      <NavBar
        actions={
          <button className="btn small" onClick={() => void toggleSound()} data-testid="sound-toggle" aria-pressed={soundOn}>
            {soundOn ? <Bell size={16} aria-hidden="true" /> : <BellOff size={16} aria-hidden="true" />}
            {soundOn ? "알림음 끄기" : "알림음 켜기"}
          </button>
        }
      >
        <span className="nav-divider" aria-hidden="true" />
        <span className="dash-store">
          <StoreIcon size={16} aria-hidden="true" />
          {data.store.name}
        </span>
        <span
          className={`chip ${demoMode ? "tone-info" : "tone-success"}`}
          title={`DB ${data.mode.db === "supabase" ? "Supabase" : "메모리"} · LLM ${data.mode.llm.provider} (${data.mode.llm.model})`}
          data-testid="mode-chip"
        >
          {demoMode ? "시연 모드" : "실제 연결"}
          <span className="sr-only">
            {` DB ${data.mode.db}, LLM ${data.mode.llm.provider}`}
          </span>
        </span>
        <span className={`chip ${live === "realtime" ? "tone-success" : "tone-neutral"}`} data-testid="live-mode">
          {live === "realtime" ? <Wifi aria-hidden="true" /> : <span className="dot" aria-hidden="true" />}
          {live === "realtime" ? "실시간 연결됨" : live === "connecting" ? "실시간 연결 중" : `자동 새로고침 ${POLL_MS_MEMORY / 1000}초`}
        </span>
      </NavBar>

      <div className="tabs" role="tablist" aria-label="대시보드 보기">
        {TABS.map((t, i) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className="tab"
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
              data-testid={`tab-${t.id}`}
            >
              <Icon size={16} aria-hidden="true" />
              {t.label}
              {t.id === "live" && waiting.length > 0 && (
                <span className="badge on" aria-label={`사람 손님 전화 ${waiting.length}건`}>
                  {waiting.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="error-text" style={{ padding: "8px 16px", margin: 0 }}>
          {error}
        </p>
      )}

      {tab === "live" && (
        <div className="dash-grid" role="tabpanel" id="panel-live" aria-labelledby="tab-live">
          <aside className="dash-col dash-left" aria-label="지금 처리할 일">
            <h2 className="task-title">지금 처리할 일</h2>
            <TaskSection icon={<PhoneIncoming />} title="사람 손님 전화" count={waiting.length} testId="incoming-section">
              {waiting.length === 0 && <p className="task-empty">기다리는 전화가 없어요</p>}
              {waiting.map((c) => (
                <IncomingCall
                  key={c.id}
                  call={c}
                  now={now}
                  onAnswer={() => {
                    setSelectedCall(c.id);
                    void run(() => postJson(`/api/call/${c.id}/staff`, { action: "answer" }, true), "전화를 받았어요. AI 는 빠지고 직원이 직접 대화해요");
                  }}
                />
              ))}
            </TaskSection>
            <Approvals items={data.approvals} onDecide={decide} />
            <Confirmations items={data.confirmations} now={now} />
            <Callbacks calls={data.callbacks} onToggle={(id, done) => run(() => postJson(`/api/dashboard/callbacks/${id}`, { done }, true))} />
          </aside>

          <main className="dash-col dash-center" aria-label="통화와 판정">
            {staffCalls.map((c) => (
              <StaffPanel key={c.id} call={c} actions={actionsByCall.get(c.id) ?? []} onDone={load} onError={(m) => setToast({ text: m, error: true })} />
            ))}
            <CallDetail call={detailCall} actions={detailCall ? (actionsByCall.get(detailCall.id) ?? []) : []} />
            <CallList calls={data.calls} actionsByCall={actionsByCall} selectedId={detailCall?.id ?? null} onSelect={setSelectedCall} />
            <ActionFeed actions={data.actions} />
            <Reservations reservations={data.reservations} />
          </main>

          <aside className="dash-col dash-right" aria-label="규칙과 정책 엔진">
            <Rules store={data.store} onSave={saveRules} compact />
            <StoreCard profile={data.profile} compact />
            <PolicyEngine today={data.stats.today} />
          </aside>
        </div>
      )}

      {tab === "stats" && (
        <div role="tabpanel" id="panel-stats" aria-labelledby="tab-stats">
          <StatsTab stats={data.stats} />
        </div>
      )}

      {tab === "rules" && (
        <div className="tab-page grid-2" role="tabpanel" id="panel-rules" aria-labelledby="tab-rules">
          <div className="stack">
            <Rules store={data.store} onSave={saveRules} />
            <DecisionLegend />
            <DemoReset onReset={resetDemo} />
          </div>
          <div className="stack">
            <StoreCard profile={data.profile} />
            <PolicyEngine today={data.stats.today} />
            <Reservations reservations={data.reservations} />
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status" data-testid="toast">
          {toast.error && <CircleAlert size={18} aria-hidden="true" />}
          {toast.text}
        </div>
      )}
    </>
  );
}
