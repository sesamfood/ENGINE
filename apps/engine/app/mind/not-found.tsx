import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";

export default function MindNotFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Siden blev ikke fundet</EmptyTitle>
        <EmptyDescription>Siden findes ikke eller er blevet fjernet.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link href="/mind" className={buttonVariants()}>
          Gå til Hjem
        </Link>
      </EmptyContent>
    </Empty>
  );
}
