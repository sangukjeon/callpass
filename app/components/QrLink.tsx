"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** 고객 확인 링크 QR (휴대폰 카메라로 열기) */
export default function QrLink({ path }: { path: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [url, setUrl] = useState(path);
  useEffect(() => {
    // 시연 노트북을 localhost 로 열었을 때 휴대폰이 열 수 있도록 공개 주소를 우선 사용
    const base = (process.env.NEXT_PUBLIC_APP_URL || window.location.origin).replace(/\/$/, "");
    const full = `${base}${path}`;
    setUrl(full);
    QRCode.toDataURL(full, { margin: 1, width: 264, errorCorrectionLevel: "M" })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [path]);
  return (
    <div className="row" style={{ alignItems: "flex-start" }}>
      {src ? <img className="qr" src={src} alt="고객 확인 링크 QR 코드" /> : <div className="qr" />}
      <div className="small" style={{ minWidth: 0, flex: 1 }}>
        <div className="muted">휴대폰으로 QR 을 찍거나 링크를 열어 주세요</div>
        <a href={path} target="_blank" rel="noreferrer" className="mono" data-testid="confirm-link" style={{ wordBreak: "break-all", fontSize: 12 }}>
          {url}
        </a>
      </div>
    </div>
  );
}
