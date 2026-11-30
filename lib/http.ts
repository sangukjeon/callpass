// API 라우트 공통 도우미
import { NextResponse } from "next/server";
import { CallError } from "./call-engine";

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const optionalString = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export function errorResponse(err: unknown) {
  if (err instanceof CallError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error("[callpass] API 오류", err);
  return NextResponse.json({ error: "서버 오류가 발생했습니다" }, { status: 500 });
}
