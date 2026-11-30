// POST /api/setup/extract — 메뉴판·영업시간 사진(multipart "images") → LLM 이미지 인식 결과
// 결과는 저장하지 않는다. 사장님이 화면에서 확인·수정 후 승인해야 저장된다.
import { NextResponse } from "next/server";
import { extractFromImages, ALLOWED_IMAGE_TYPES } from "@/lib/setup";
import type { VisionImage } from "@/lib/llm";
import { badRequest, errorResponse, requireOwner } from "@/lib/http";

export const maxDuration = 90;

export async function POST(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return badRequest("multipart/form-data 로 사진을 보내 주세요");
  }
  const files = form.getAll("images").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
  try {
    const images: VisionImage[] = await Promise.all(
      files.map(async (f) => ({
        mediaType: ((ALLOWED_IMAGE_TYPES as readonly string[]).includes(f.type) ? f.type : "invalid") as VisionImage["mediaType"],
        data: new Uint8Array(await f.arrayBuffer()),
      })),
    );
    return NextResponse.json(await extractFromImages(images));
  } catch (err) {
    return errorResponse(err);
  }
}
