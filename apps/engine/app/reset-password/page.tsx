import { ResetPasswordPage } from "@/components/auth/auth-pages";

export default function Page({ searchParams }: PageProps<"/reset-password">) {
  return <ResetPasswordPage searchParams={searchParams} />;
}
