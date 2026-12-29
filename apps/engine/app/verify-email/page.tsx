import { VerifyEmailPage } from "@/components/auth/auth-pages";

export default function Page({ searchParams }: PageProps<"/verify-email">) {
  return <VerifyEmailPage searchParams={searchParams} home="/onboarding" />;
}
