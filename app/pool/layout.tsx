import type { Metadata } from "next";
import type { ReactNode } from "react";

// Writing a batch of new questions can take a minute or two; Next applies this
// to the Server Actions called from these pages.
export const maxDuration = 300;

export const metadata: Metadata = {
  title: "Question pool review",
  robots: { index: false, follow: false },
};

export default function PoolLayout({ children }: { children: ReactNode }) {
  return children;
}
