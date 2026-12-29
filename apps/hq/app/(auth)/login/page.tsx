import { LoginPage } from "@/components/auth/auth-pages";
import { HqLogo } from "@/components/hq/brand";

export default function Page({ searchParams }: PageProps<"/login">) {
  return <LoginPage searchParams={searchParams} home="/" logo={<HqLogo />} canSignUp={false} />;
}
