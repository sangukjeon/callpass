"use client";
// 상단 바: 콜패스 로고 + 화면 이동. 대시보드는 매장 이름·모드·실시간 상태·알림음을 덧붙인다.
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Camera, LayoutDashboard, PhoneCall } from "lucide-react";

const LINKS = [
  { href: "/simulator", label: "AI 비서 시뮬레이터", icon: Bot },
  { href: "/dashboard", label: "사장님 대시보드", icon: LayoutDashboard },
  { href: "/setup", label: "매장 세팅", icon: Camera },
];

export function Logo() {
  return (
    <Link href="/" className="brand" aria-label="콜패스 처음 화면">
      <span className="brand-mark" aria-hidden="true">
        <PhoneCall size={16} strokeWidth={2.5} />
      </span>
      콜패스
    </Link>
  );
}

export default function NavBar({ children, actions }: { children?: ReactNode; actions?: ReactNode }) {
  const path = usePathname();
  return (
    <header className="nav">
      <Logo />
      <nav aria-label="주 메뉴" className="row" style={{ gap: 2 }}>
        {LINKS.map(({ href, label, icon: Icon }) => {
          const active = path?.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              className={`navlink${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
              aria-label={label}
              title={label}
            >
              <Icon size={16} aria-hidden="true" />
              <span className="navlink-label">{label}</span>
            </Link>
          );
        })}
      </nav>
      {children}
      <span className="spacer" />
      {actions}
    </header>
  );
}
