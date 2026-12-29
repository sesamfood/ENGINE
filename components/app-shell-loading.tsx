"use client";

import dynamic from "next/dynamic";
import { AppShellSkeleton } from "@/components/app-shell-skeleton";

// Rendered from the shell's own chunk, so the static HTML preloads the shell
// while the browser waits for its login.
const ShellSkeleton = dynamic(
  () => import("@/components/app-shell").then((module) => module.AppShellSkeleton),
  { loading: () => <AppShellSkeleton label="Indlæser program" /> },
);

export function AppShellLoading() {
  return <ShellSkeleton label="Indlæser program" />;
}
