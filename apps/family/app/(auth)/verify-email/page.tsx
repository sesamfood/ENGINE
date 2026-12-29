import { VerifyEmailPage } from "@/components/auth/auth-pages";
import { FamilyLogo } from "@/components/family/brand";

export default function Page({ searchParams }: PageProps<"/verify-email">) {
  return <VerifyEmailPage searchParams={searchParams} home="/" logo={<FamilyLogo />} />;
}
