import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Question pool review",
  robots: { index: false, follow: false },
};

export default function PoolLayout({ children }: { children: ReactNode }) {
  return children;
}
