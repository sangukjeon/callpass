import type { Metadata } from "next";
import NavBar from "../components/NavBar";
import SetupClient from "./SetupClient";

export const metadata: Metadata = { title: "매장 세팅 · 콜패스", robots: { index: false } };

export default function SetupPage() {
  return (
    <>
      <NavBar />
      <SetupClient />
    </>
  );
}
