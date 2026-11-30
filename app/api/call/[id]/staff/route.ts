// POST /api/call/:id/staff — 직원 동작
// body: { action: "answer" } | { action: "message", text: string } | { action: "end" }
import { NextResponse } from "next/server";
import { staffAnswer, staffEnd, staffMessage } from "@/lib/call-engine";
import { badRequest, errorResponse, readJson } from "@/lib/http";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (!body) return badRequest("JSON 본문이 필요합니다");
  try {
    switch (body.action) {
      case "answer":
        return NextResponse.json({ call: await staffAnswer(id) });
      case "message":
        if (typeof body.text !== "string") return badRequest("text(문자열)가 필요합니다");
        return NextResponse.json({ call: await staffMessage(id, body.text) });
      case "end":
        return NextResponse.json({ call: await staffEnd(id) });
      default:
        return badRequest("action 은 answer | message | end 중 하나여야 합니다");
    }
  } catch (err) {
    return errorResponse(err);
  }
}
