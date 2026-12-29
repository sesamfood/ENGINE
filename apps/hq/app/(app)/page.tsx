import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";

export default function Page() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Velkommen til SESAM HQ</EmptyTitle>
        <EmptyDescription>Der er ikke noget indhold her endnu.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
