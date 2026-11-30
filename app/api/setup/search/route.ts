// GET /api/setup/search?q= — 네이버 공식 지역 검색 API 로 가게 찾기 (키 없으면 501 → 수동 입력)
import { NextResponse } from "next/server";
import { searchPlaces } from "@/lib/setup";
import { errorResponse, requireOwner } from "@/lib/http";

export async function GET(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  try {
    const items = await searchPlaces(new URL(req.url).searchParams.get("q") ?? "");
    return NextResponse.json({ items });
  } catch (err) {
    return errorResponse(err);
  }
}
