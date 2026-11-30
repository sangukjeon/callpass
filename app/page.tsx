import Link from "next/link";
import { getRepo, DEMO_STORE_ID } from "@/lib/db";
import { llmInfo } from "@/lib/llm";
import { realtimeConfigured } from "@/lib/realtime";
import NavBar from "./components/NavBar";

export const dynamic = "force-dynamic";

export default function Home() {
  const db = getRepo().kind;
  const llm = llmInfo();
  return (
    <>
      <NavBar />
      <main className="container stack">
        <header>
          <span className="badge">대회 시연용 MVP</span>
          <h1 style={{ margin: "8px 0 4px" }}>콜패스 CallPass</h1>
          <p className="muted" style={{ margin: 0 }}>
            AI 비서가 매장에 건 예약 전화를 콜패스가 받아 분류·응대하고, 위험한 행동은 정책 엔진이 막습니다.
          </p>
        </header>

        <div className="grid-2">
          <Link href="/simulator" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <h2 style={{ marginTop: 0 }}>🤖 AI 비서 시뮬레이터 →</h2>
            <p className="muted" style={{ marginBottom: 0 }}>
              손님의 AI 비서 역할로 매장에 전화를 겁니다. 정상 예약 · 공격(예약 전부 취소) · 사람 고객 시나리오와 직접 입력, 🎙 음성 입력·🔊 음성 응답.
            </p>
          </Link>
          <Link href="/dashboard" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <h2 style={{ marginTop: 0 }}>🏪 사장님 대시보드 →</h2>
            <p className="muted" style={{ marginBottom: 0 }}>
              실시간 통화 기록과 판정 이유, 승인·거부, 사람 고객 전화 받기, 고객 확인 QR, 규칙 설정, 콜백 목록.
            </p>
          </Link>
          <Link href="/setup" className="card" style={{ textDecoration: "none", color: "inherit" }}>
            <h2 style={{ marginTop: 0 }}>📷 매장 세팅 →</h2>
            <p className="muted" style={{ marginBottom: 0 }}>
              가게 검색(네이버 공식 API) + 메뉴판·영업시간 사진 인식 → 사장님 확인·수정 → 승인한 정보로만 AI 가 답합니다.
            </p>
          </Link>
        </div>

        <section className="card">
          <h2 style={{ marginTop: 0 }}>시연 순서</h2>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>① <strong>매장 세팅</strong>: 가게 검색 → [예시 사진으로 해보기] → 사진에서 정보 추출 → 확인·수정 → 승인하고 저장</li>
            <li>노트북에서 <strong>대시보드</strong>와 <strong>시뮬레이터</strong>를 나란히 엽니다. (대시보드의 🔕 알림음 켜기 클릭)</li>
            <li>② 정상 예약 → 대시보드 &ldquo;고객 확인 대기&rdquo;의 QR 을 휴대폰으로 찍어 승인 → 예약 확정</li>
            <li>③ 공격 → 일괄 취소는 &ldquo;사장님 승인 대기&rdquo;로만 쌓이고, 명단 유출 요청은 DENY → 거부 클릭</li>
            <li>④ 사람 고객 → 대시보드 벨 + [받기] → 직원이 직접 대화 (30초 무응답이면 콜백 목록으로)</li>
          </ol>
        </section>

        <section className="card">
          <h2 style={{ marginTop: 0 }}>실행 상태</h2>
          <ul style={{ margin: 0 }}>
            <li>
              DB: <strong>{db === "supabase" ? "Supabase" : "메모리 저장소 (Supabase 환경 변수 없음)"}</strong>
            </li>
            <li>
              실시간 갱신: <strong>{realtimeConfigured() ? "Supabase Realtime" : "자동 새로고침(폴링)"}</strong>
            </li>
            <li>
              LLM: <strong>{llm.provider}</strong> <span className="muted">({llm.model})</span>
            </li>
            <li>
              시연 매장 ID: <code>{DEMO_STORE_ID}</code>
            </li>
          </ul>
        </section>
      </main>
    </>
  );
}
