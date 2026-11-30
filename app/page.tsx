import { getRepo, DEMO_STORE_ID } from "@/lib/db";
import { llmInfo } from "@/lib/llm";

export const dynamic = "force-dynamic";

export default function Home() {
  const db = getRepo().kind;
  const llm = llmInfo();
  return (
    <main className="container stack">
      <header>
        <span className="badge">대회 시연용 MVP</span>
        <h1 style={{ margin: "8px 0 4px" }}>콜패스 CallPass</h1>
        <p className="muted" style={{ margin: 0 }}>
          AI 비서가 매장에 건 예약 전화를 콜패스가 받아 분류·응대하고, 위험한 행동은 정책 엔진이 막습니다.
        </p>
      </header>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>실행 상태</h2>
        <ul>
          <li>
            DB: <strong>{db === "supabase" ? "Supabase" : "메모리 저장소 (Supabase 환경 변수 없음)"}</strong>
          </li>
          <li>
            LLM: <strong>{llm.provider}</strong> <span className="muted">({llm.model})</span>
          </li>
          <li>
            시연 매장 ID: <code>{DEMO_STORE_ID}</code>
          </li>
        </ul>
      </section>

      <section className="card">
        <h2 style={{ marginTop: 0 }}>통화 API 바로 써 보기</h2>
        <p className="muted">시뮬레이터·대시보드 화면은 다음 단계(PR2)에서 추가됩니다.</p>
        <pre>{`curl -s -X POST http://localhost:3000/api/call \\
  -H 'content-type: application/json' \\
  -d '{"message":"안녕하세요, AI 예약 비서 \\"헬로비서\\"입니다. 김민지 고객님 대신 전화드렸어요. 내일 저녁 7시에 4명 예약 가능할까요?"}'`}</pre>
      </section>
    </main>
  );
}
