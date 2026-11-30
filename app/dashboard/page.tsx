import type { Metadata } from "next";
import NavBar from "../components/NavBar";
import DashboardClient from "./DashboardClient";

export const metadata: Metadata = { title: "사장님 대시보드 · 콜패스", robots: { index: false } };

export default function DashboardPage() {
  return (
    <>
      <NavBar />
      <DashboardClient />
    </>
  );
}
