"use client";
import { useState } from "react";
import { setPasscode } from "./client-utils";

/** DASHBOARD_PASSCODE 가 설정된 경우 사장님 화면 진입용 */
export default function PasscodeForm({ title, onSubmit }: { title: string; onSubmit: () => void }) {
  const [value, setValue] = useState("");
  return (
    <main className="container stack" style={{ maxWidth: 420 }}>
      <h1 className="page-title">{title}</h1>
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          setPasscode(value);
          onSubmit();
        }}
      >
        <label className="field">
          <span>대시보드 비밀번호</span>
          <input className="input" type="password" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
        </label>
        <button className="btn primary">들어가기</button>
      </form>
    </main>
  );
}
