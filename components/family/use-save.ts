"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { getUserErrorMessage } from "@/lib/user-errors";

/** Runs one save at a time and shows the outcome. Resolves to whether it worked. */
export function useSave() {
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  async function run(
    save: () => Promise<unknown>,
    { success, failure }: { success?: string; failure: string },
  ) {
    if (running.current) return false;
    running.current = true;
    setPending(true);
    try {
      await save();
      if (success) toast.success(success);
      return true;
    } catch (error) {
      toast.error(getUserErrorMessage(error, failure));
      return false;
    } finally {
      running.current = false;
      setPending(false);
    }
  }
  return { pending, run };
}
