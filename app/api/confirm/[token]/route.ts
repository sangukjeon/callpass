// GET  /api/confirm/:token — 고객 확인 화면 데이터
// POST /api/confirm/:token — 고객 승인/거절. body: { decision: "approve" | "reject" } (일회용, 5분 만료)
import { NextResponse } from "next/server";
import { getConfirmView, respondConfirmation } from "@/lib/confirm";
import { badRequest, errorResponse, readJson } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  try {
    return NextResponse.json(await getConfirmView(token));
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const body = await readJson(req);
  if (!body || (body.decision !== "approve" && body.decision !== "reject")) {
    return badRequest("decision 은 approve | reject 중 하나여야 합니다");
  }
  try {
    const { store_id, ...view } = await respondConfirmation(token, body.decision);
    await notifyChange(store_id, "confirm");
    return NextResponse.json(view);
  } catch (err) {
    return errorResponse(err);
  }
}
