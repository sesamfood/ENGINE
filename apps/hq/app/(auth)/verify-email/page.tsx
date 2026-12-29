import { VerifyEmailPage } from "@/components/auth/auth-pages";
import { HqLogo } from "@/components/hq/brand";

export default function Page({ searchParams }: PageProps<"/verify-email">) {
  return <VerifyEmailPage searchParams={searchParams} home="/" logo={<HqLogo />} />;
}
