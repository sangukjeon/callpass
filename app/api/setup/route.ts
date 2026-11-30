// GET /api/setup?store_id= — 매장 세팅 화면 초기 데이터 (현재 매장·매장 정보, 네이버 검색·사진 인식 가능 여부)
import { NextResponse } from "next/server";
import { DEMO_STORE_ID } from "@/lib/db";
import { getSetupState, naverConfigured } from "@/lib/setup";
import { getLLMProvider } from "@/lib/llm";
import { errorResponse, requireOwner } from "@/lib/http";

export async function GET(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const storeId = new URL(req.url).searchParams.get("store_id") || DEMO_STORE_ID;
  try {
    const state = await getSetupState(storeId);
    const llm = getLLMProvider();
    return NextResponse.json({
      ...state,
      naver_available: naverConfigured(),
      vision: { provider: llm.name, model: llm.model, available: typeof llm.extractJson === "function" },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
