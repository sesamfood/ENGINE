import { LoginPage } from "@/components/auth/auth-pages";
import { FamilyLogo } from "@/components/family/brand";

export default function Page({ searchParams }: PageProps<"/login">) {
  return <LoginPage searchParams={searchParams} home="/" logo={<FamilyLogo />} canSignUp={false} />;
}
