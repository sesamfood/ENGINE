import { Suspense } from "react";
import { OnlinePosMenuManager } from "@/integrations/onlinepos/client";

export default function AdministrationMenusPage() {
  return (
    <Suspense fallback={null}>
      <OnlinePosMenuManager />
    </Suspense>
  );
}
