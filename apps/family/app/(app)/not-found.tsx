import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";

export default function FamilyNotFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Siden blev ikke fundet</EmptyTitle>
        <EmptyDescription>Siden findes ikke eller er blevet fjernet.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link href="/" className={buttonVariants()}>
          Gå til Hjem
        </Link>
      </EmptyContent>
    </Empty>
  );
}
