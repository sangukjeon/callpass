// POST /api/dashboard/callbacks/:callId — 콜백 처리 표시. body: { done: boolean }
import { NextResponse } from "next/server";
import { setCallbackDone } from "@/lib/owner";
import { badRequest, errorResponse, readJson, requireOwner } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (!body || typeof body.done !== "boolean") return badRequest("done(true/false)이 필요합니다");
  try {
    const call = await setCallbackDone(id, body.done);
    await notifyChange(call.store_id, "callback");
    return NextResponse.json({ call });
  } catch (err) {
    return errorResponse(err);
  }
}
