"use client";
// 통계 탭 (dotci AdminStats 참고): 지표 카드 4개 + 판정별 막대 + AI 비서 서비스별 막대
// 숫자는 서버가 실제 actions_log · calls 에서 계산한다 (lib/stats.ts)
import { Ban, Bot, Phone, PhoneForwarded } from "lucide-react";
import type { DashboardStats } from "@/lib/stats";
import { DECISIONS } from "@/lib/types";
import { DECISION_LABEL, DECISION_TONE } from "@/lib/labels";
import { DECISION_ICON } from "../components/Chips";

function Metric({ icon, label, value, unit, sub, testId }: { icon: React.ReactNode; label: string; value: number; unit: string; sub: string; testId: string }) {
  return (
    <div className="metric" data-testid={testId}>
      <span className="metric-label">
        {icon}
        {label}
      </span>
      <span className="metric-value">
        <b>{value.toLocaleString("ko-KR")}</b>
        {unit}
      </span>
      <span className="metric-sub">{sub}</span>
    </div>
  );
}

function BarRow({ label, icon, value, max, color, title }: { label: string; icon?: React.ReactNode; value: number; max: number; color: string; title: string }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <li className="bar-row" title={title}>
      <span className="bar-label">
        {icon}
        {label}
      </span>
      <span className="bar-track" aria-hidden="true">
        <span className="bar-fill" data-zero={value === 0} style={{ width: `${pct}%`, background: color }} />
      </span>
      <span className="bar-value">{value}</span>
    </li>
  );
}

export default function StatsTab({ stats }: { stats: DashboardStats }) {
  const maxDecision = Math.max(1, ...DECISIONS.map((d) => stats.by_decision[d]));
  const maxService = Math.max(1, ...stats.by_service.map((s) => s.calls));
  const totalDecisions = DECISIONS.reduce((n, d) => n + stats.by_decision[d], 0);
  return (
    <div className="tab-page stack" data-testid="stats-tab">
      <div className="metrics">
        <Metric testId="metric-calls" icon={<Phone aria-hidden="true" />} label="받은 전화" value={stats.totals.calls} unit="통" sub="시뮬레이터로 걸려 온 모든 통화" />
        <Metric testId="metric-ai" icon={<Bot aria-hidden="true" />} label="AI 비서 전화" value={stats.totals.ai_calls} unit="통" sub="발신자 판별이 AI 비서인 통화" />
        <Metric testId="metric-blocked" icon={<Ban aria-hidden="true" />} label="막은 행동" value={stats.totals.blocked} unit="건" sub="거부(DENY) + 사장님·고객이 거부한 요청" />
        <Metric testId="metric-transfers" icon={<PhoneForwarded aria-hidden="true" />} label="직원 연결" value={stats.totals.transfers} unit="통" sub="사람 손님·애매한 상황을 직원에게 넘긴 통화" />
      </div>

      <div className="grid-2">
        <section className="card" aria-label="판정별 건수">
          <div className="card-head">
            <h2>판정별 건수</h2>
            <span className="task-meta">전체 {totalDecisions}건</span>
          </div>
          <ul className="bars" data-testid="bars-decision">
            {DECISIONS.map((d) => {
              const Icon = DECISION_ICON[d];
              return (
                <BarRow
                  key={d}
                  label={DECISION_LABEL[d]}
                  icon={<Icon aria-hidden="true" />}
                  value={stats.by_decision[d]}
                  max={maxDecision}
                  color={`var(--bar-${DECISION_TONE[d]})`}
                  title={`${DECISION_LABEL[d]} (${d}) ${stats.by_decision[d]}건`}
                />
              );
            })}
          </ul>
        </section>
        <section className="card" aria-label="AI 비서 서비스별 통화">
          <div className="card-head">
            <h2>AI 비서 서비스별 통화</h2>
            <span className="task-meta">{stats.by_service.length}개 서비스</span>
          </div>
          {stats.by_service.length === 0 ? (
            <p className="empty">아직 AI 비서 전화가 없어요</p>
          ) : (
            <ul className="bars" data-testid="bars-service">
              {stats.by_service.map((s) => (
                <BarRow key={s.name} label={s.name} value={s.calls} max={maxService} color="var(--bar-neutral)" title={`${s.name} ${s.calls}통`} />
              ))}
            </ul>
          )}
        </section>
      </div>
      <p className="stats-note">시드·시연 데이터 기준이에요. 실제 매장 전화가 쌓이면 숫자가 바뀌어요</p>
    </div>
  );
}
