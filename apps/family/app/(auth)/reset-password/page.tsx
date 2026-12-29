import { ResetPasswordPage } from "@/components/auth/auth-pages";
import { FamilyLogo } from "@/components/family/brand";

export default function Page({ searchParams }: PageProps<"/reset-password">) {
  return <ResetPasswordPage searchParams={searchParams} logo={<FamilyLogo />} />;
}
