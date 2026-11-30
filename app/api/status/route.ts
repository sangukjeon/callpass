// GET /api/status — 실행 모드 확인 (DB 종류, LLM 제공사). 비밀값은 노출하지 않는다.
import { NextResponse } from "next/server";
import { getRepo, DEMO_STORE_ID } from "@/lib/db";
import { llmInfo } from "@/lib/llm";

export async function GET() {
  const repo = getRepo();
  return NextResponse.json({
    db: repo.kind,
    llm: llmInfo(),
    demo_store_id: DEMO_STORE_ID,
  });
}
