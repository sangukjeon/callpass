"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/simulator", label: "AI 비서 시뮬레이터" },
  { href: "/dashboard", label: "사장님 대시보드" },
  { href: "/setup", label: "매장 세팅" },
];

export default function NavBar() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="주 메뉴">
      <Link href="/" className="brand">
        콜패스
      </Link>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className={`link${path?.startsWith(l.href) ? " active" : ""}`}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
