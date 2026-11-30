import type { Metadata, Viewport } from "next";
// Pretendard: npm 패키지의 dynamic subset (필요한 글자 묶음만 받음, CDN 없이 빌드 결과에 포함)
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "콜패스 CallPass",
  description: "AI 비서의 매장 예약 전화를 받아 분류·응대하고, 위험한 행동은 정책 엔진이 막습니다.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
