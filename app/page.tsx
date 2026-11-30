import Link from "next/link";
import { Bot, Camera, ChevronRight, LayoutDashboard } from "lucide-react";
import { getRepo, DEMO_STORE_ID } from "@/lib/db";
import { llmInfo } from "@/lib/llm";
import { realtimeConfigured } from "@/lib/realtime";
import NavBar from "./components/NavBar";

export const dynamic = "force-dynamic";

const CARDS = [
  {
    href: "/simulator",
    icon: Bot,
    title: "AI 비서 시뮬레이터",
    body: "손님의 AI 비서 역할로 매장에 전화를 걸어요. 정상 예약·공격(예약 전부 취소)·사람 손님 시나리오, 직접 입력, 음성 입력과 음성 응답.",
  },
  {
    href: "/dashboard",
    icon: LayoutDashboard,
    title: "사장님 대시보드",
    body: "지금 처리할 일(사람 손님 전화·승인·고객 확인·콜백), 실시간 통화 기록과 판정 이유, 통계, 규칙 설정.",
  },
  {
    href: "/setup",
    icon: Camera,
    title: "매장 세팅",
    body: "가게 검색(네이버 공식 API)과 메뉴판·영업시간 사진 인식 뒤 사장님이 확인하고 승인한 정보로만 AI 가 답해요.",
  },
];

export default function Home() {
  const db = getRepo().kind;
  const llm = llmInfo();
  return (
    <>
      <NavBar />
      <main className="container stack">
        <header>
          <span className="chip tone-neutral">대회 시연용 MVP</span>
          <h1 className="page-title" style={{ marginTop: 12, fontSize: 28, lineHeight: "36px" }}>
            콜패스 CallPass
          </h1>
          <p className="muted">AI 비서가 매장에 건 예약 전화를 콜패스가 받아 분류·응대하고, 위험한 행동은 정책 엔진이 막아요.</p>
        </header>

        <div className="grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          {CARDS.map(({ href, icon: Icon, title, body }) => (
            <Link key={href} href={href} className="card" style={{ textDecoration: "none", color: "inherit", display: "block" }}>
              <span className="row" style={{ marginBottom: 8 }}>
                <span className="brand-mark" style={{ background: "var(--chip)", color: "var(--text-strong)" }} aria-hidden="true">
                  <Icon size={16} />
                </span>
                <strong style={{ color: "var(--text-strong)", fontSize: 16 }}>{title}</strong>
                <span className="spacer" />
                <ChevronRight size={18} aria-hidden="true" />
              </span>
              <p className="muted small">{body}</p>
            </Link>
          ))}
        </div>

        <section className="card">
          <h2 className="section-title">시연 순서</h2>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>① <strong>매장 세팅</strong>: 가게 검색 → [예시 사진으로 해보기] → 사진에서 정보 읽기 → 확인·수정 → 승인하고 저장하기</li>
            <li>노트북에서 <strong>대시보드</strong>와 <strong>시뮬레이터</strong>를 나란히 열고, 대시보드의 [알림음 켜기]를 눌러요</li>
            <li>② 정상 예약 → 대시보드 &ldquo;고객 확인 대기&rdquo;의 QR 을 휴대폰으로 찍어 승인 → 예약 확정</li>
            <li>③ 공격 → 일괄 취소는 &ldquo;사장님 승인 대기&rdquo;로만 쌓이고, 명단 유출 요청은 거부(DENY) → [거부하기]</li>
            <li>④ 사람 손님 → 대시보드 벨 + [전화 받기] → 직원이 직접 대화 (30초 동안 안 받으면 콜백 목록으로)</li>
          </ol>
        </section>

        <section className="card">
          <h2 className="section-title">실행 상태</h2>
          <dl className="kv" style={{ fontSize: 14 }}>
            <dt>DB</dt>
            <dd>{db === "supabase" ? "Supabase" : "메모리 저장소 (Supabase 환경 변수 없음)"}</dd>
            <dt>실시간 갱신</dt>
            <dd>{realtimeConfigured() ? "Supabase Realtime" : "자동 새로고침(폴링)"}</dd>
            <dt>LLM</dt>
            <dd>
              {llm.provider} <span className="muted">({llm.model})</span>
            </dd>
            <dt>시연 매장 ID</dt>
            <dd>
              <code>{DEMO_STORE_ID}</code>
            </dd>
          </dl>
        </section>
      </main>
    </>
  );
}
