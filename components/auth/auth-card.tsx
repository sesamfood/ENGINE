import { StoreIcon } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function AuthCard({
  title,
  description,
  children,
  footer,
  logo,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  logo?: React.ReactNode;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-muted/40 p-4 sm:p-8">
      <div className="flex w-full max-w-md flex-col items-center gap-6">
        {logo ?? (
          <div className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <StoreIcon aria-hidden="true" />
          </div>
        )}
        <Card spacing="relaxed" className="w-full">
          <CardHeader>
            <CardTitle appearance="auth" role="heading" aria-level={1}>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent>{children}</CardContent>
          {footer ? <CardFooter className="justify-center">{footer}</CardFooter> : null}
        </Card>
      </div>
    </main>
  );
}
