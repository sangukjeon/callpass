"use client";
// 고객 본인 확인 (모바일). AI 비서가 고객 대신 잡은 임시 예약을 고객이 직접 승인/거절한다. 일회용, 5분 만료.
import { useCallback, useEffect, useState } from "react";
import type { ConfirmView } from "@/lib/confirm";
import { formatKoreanDate, formatKoreanTime } from "@/lib/time";
import { secondsLeft, useNow } from "../../components/client-utils";

export default function ConfirmClient({ token }: { token: string }) {
  const [view, setView] = useState<ConfirmView | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow(1000, offset);

  const apply = useCallback((v: ConfirmView) => {
    setOffset(Date.parse(v.server_now) - Date.now());
    setView(v);
  }, []);

  useEffect(() => {
    fetch(`/api/confirm/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "확인 링크를 열 수 없습니다");
        apply(d);
      })
      .catch((e: Error) => setError(e.message));
  }, [token, apply]);

  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/confirm/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "처리하지 못했습니다");
      apply(d);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const left = view ? secondsLeft(view.expires_at, now) : 0;
  const expired = view?.status === "expired" || (view?.status === "pending" && left === 0);
  const r = view?.reservation;
  const agent = r?.source_agent.startsWith("AI:") ? r.source_agent.slice(3) : r?.source_agent;

  return (
    <main className="container stack" style={{ maxWidth: 480, paddingTop: 24 }}>
      <header>
        <span className="badge">콜패스 예약 확인</span>
        <h1 className="page-title" style={{ marginTop: 8 }}>
          {view?.store_name || "예약 확인"}
        </h1>
      </header>

      {!view && !error && <p className="muted">불러오는 중…</p>}
      {error && !view && (
        <div className="card" role="alert">
          {error}
        </div>
      )}

      {view && r && (
        <section className="card stack" data-testid="confirm-card" data-status={view.status}>
          <p style={{ margin: 0 }}>
            <strong>AI 비서 ‘{agent}’</strong>가 {r.customer_name} 님을 대신해 아래 예약을 요청했습니다. 본인이 요청한 예약이 맞는지 확인해 주세요.
          </p>
          <dl className="facts">
            <dt>날짜</dt>
            <dd>{formatKoreanDate(r.reserved_date)}</dd>
            <dt>시간</dt>
            <dd>
              {formatKoreanTime(r.reserved_time)} ({r.reserved_time})
            </dd>
            <dt>인원</dt>
            <dd>{r.party_size}명</dd>
            <dt>예약자</dt>
            <dd style={{ fontWeight: 400 }}>{r.customer_name}</dd>
            {r.note && (
              <>
                <dt>요청</dt>
                <dd style={{ fontWeight: 400 }}>{r.note}</dd>
              </>
            )}
          </dl>

          {view.status === "pending" && !expired && (
            <>
              <div className="chip d-NEED_CUSTOMER" style={{ alignSelf: "flex-start" }} data-testid="time-left">
                남은 시간 {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
              </div>
              <button className="btn ok big" onClick={() => void decide("approve")} disabled={busy} data-testid="confirm-approve">
                네, 예약할게요
              </button>
              <button className="btn big" onClick={() => void decide("reject")} disabled={busy} data-testid="confirm-reject">
                아니요, 요청한 적 없어요
              </button>
            </>
          )}
          {view.status === "approved" && (
            <div className="alert" style={{ borderColor: "var(--ok)", background: "var(--c-allow-bg)" }} data-testid="confirm-result">
              ✅ 예약이 확정되었습니다. 방문을 기다리겠습니다.
            </div>
          )}
          {view.status === "rejected" && (
            <div className="alert" style={{ borderColor: "var(--danger)", background: "var(--c-deny-bg)" }} data-testid="confirm-result">
              예약 요청을 거절했습니다. 임시 예약은 취소되었습니다.
            </div>
          )}
          {expired && (
            <div className="alert" style={{ borderColor: "var(--border)", background: "var(--bg)" }} data-testid="confirm-result">
              확인 시간(5분)이 지나 임시 예약이 취소되었습니다. 필요하면 매장에 다시 요청해 주세요.
            </div>
          )}
          {error && (
            <p role="alert" style={{ color: "var(--danger)", margin: 0 }}>
              {error}
            </p>
          )}
        </section>
      )}
      <p className="small muted">이 링크는 한 번만 사용할 수 있고 5분 뒤 만료됩니다. 매장이나 AI 비서가 이 링크를 대신 누를 수 없습니다.</p>
    </main>
  );
}
