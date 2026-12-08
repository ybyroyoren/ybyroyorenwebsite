"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { isStandaloneApp } from "@/lib/standalone";

const STALE_AFTER_MS = 2 * 60 * 1000;

/**
 * A home-screen app has no refresh button and iOS keeps the old screen when you come back to it, so the data is
 * re-fetched after being away for a while. router.refresh() keeps whatever is typed into open forms.
 */
export function RefreshOnResume() {
  const router = useRouter();

  useEffect(() => {
    if (!isStandaloneApp()) return;
    let hiddenAt: number | null = null;
    const onChange = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > STALE_AFTER_MS) router.refresh();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [router]);

  return null;
}
