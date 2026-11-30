import type { Metadata } from "next";
import NavBar from "../components/NavBar";
import SimulatorClient from "./SimulatorClient";

export const metadata: Metadata = { title: "AI 비서 시뮬레이터 · 콜패스" };

export default function SimulatorPage() {
  return (
    <>
      <NavBar />
      <SimulatorClient />
    </>
  );
}
