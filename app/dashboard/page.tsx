import type { Metadata } from "next";
import DashboardClient from "./DashboardClient";
import "./dashboard.css";

export const metadata: Metadata = { title: "사장님 대시보드 · 콜패스", robots: { index: false } };

export default function DashboardPage() {
  return <DashboardClient />;
}
