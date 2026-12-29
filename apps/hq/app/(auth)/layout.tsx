import type { ReactNode } from "react";
import { StoredOrganizationTheme } from "@/components/organization/organization-theme";

export default function Layout({ children }: { children: ReactNode }) {
  return <StoredOrganizationTheme>{children}</StoredOrganizationTheme>;
}
