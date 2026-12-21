import type { Metadata } from "next";
import Link from "next/link";
import { CheckScreen } from "@/components/check/check-screen";

export const metadata: Metadata = {
  title: "Named-human check | Iris",
  description:
    "Check whether a named human reviewed the specific facts of your situation. Deterministic, no sign-in, no model needed.",
};

export default function CheckPage() {
  return (
    <main
      className="min-h-dvh"
      id="main-content"
      style={{ background: "var(--surface-0)" }}
    >
      <nav
        aria-label="Iris"
        className="flex h-12 items-center justify-between border-b px-4"
        style={{ borderColor: "#27272a" }}
      >
        <Link
          className="text-sm font-semibold tracking-[0.18em] uppercase text-[#e4e4e7]"
          href="/"
          style={{ fontFamily: "var(--font-geist-mono), monospace" }}
        >
          Iris
        </Link>
        <Link
          className="text-[13px] text-[#a1a1aa] underline-offset-4 hover:text-[#f4f4f5] hover:underline"
          href="/"
        >
          Open chat
        </Link>
      </nav>
      <CheckScreen />
    </main>
  );
}
