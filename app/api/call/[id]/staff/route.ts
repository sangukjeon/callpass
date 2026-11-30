// POST /api/call/:id/staff — 직원 동작 (대시보드 전용)
// body: { action: "answer" } | { action: "message", text: string } | { action: "end" }
import { NextResponse } from "next/server";
import { staffAnswer, staffEnd, staffMessage, type PublicCall } from "@/lib/call-engine";
import { badRequest, errorResponse, readJson, requireOwner } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (!body) return badRequest("JSON 본문이 필요합니다");
  try {
    let call: PublicCall;
    switch (body.action) {
      case "answer":
        call = await staffAnswer(id);
        break;
      case "message":
        if (typeof body.text !== "string") return badRequest("text(문자열)가 필요합니다");
        call = await staffMessage(id, body.text);
        break;
      case "end":
        call = await staffEnd(id);
        break;
      default:
        return badRequest("action 은 answer | message | end 중 하나여야 합니다");
    }
    await notifyChange(call.store_id, "staff");
    return NextResponse.json({ call });
  } catch (err) {
    return errorResponse(err);
  }
}
