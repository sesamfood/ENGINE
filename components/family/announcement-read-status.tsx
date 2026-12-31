"use client";

import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckIcon, ClockIcon, UsersRoundIcon } from "lucide-react";
import { useState } from "react";
import { FamilyPanel } from "@/components/family/brand";
import { useFamily } from "@/components/family/family-shell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { timestampDayText } from "@/lib/family/format";

function ReadStatusBody({ announcementId }: { announcementId: Id<"familyAnnouncements"> }) {
  const { timeZone } = useFamily();
  const people = useQuery(api.family.announcements.readStatus, { announcementId });
  const [selectedTab, setSelectedTab] = useState<"unread" | "read" | null>(null);

  if (!people) {
    return (
      <div className="flex items-center justify-center py-8">
        <Spinner aria-label="Indlæser" />
      </div>
    );
  }

  const read = people.filter((person) => person.readAt !== null);
  const unread = people.filter((person) => person.readAt === null);
  const percent = people.length ? Math.round((read.length / people.length) * 100) : 0;
  const activeTab = selectedTab ?? (unread.length > 0 ? "unread" : "read");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm font-semibold">
            {read.length} af {people.length} har læst nyheden
          </p>
          <span className="text-sm text-muted-foreground tabular-nums">{percent} %</span>
        </div>
        <Progress
          aria-label="Læsestatus"
          value={percent}
          size="lg"
          tone={people.length > 0 && unread.length === 0 ? "success" : "default"}
        />
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setSelectedTab(value as "unread" | "read")}
      >
        <TabsList className="w-full">
          <TabsTrigger value="unread" appearance="standard">
            Ikke læst ({unread.length})
          </TabsTrigger>
          <TabsTrigger value="read" appearance="standard">
            Læst ({read.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="unread" appearance="compact">
          {unread.length ? (
            <ul className="flex flex-col divide-y">
              {unread.map((person, index) => (
                <li
                  key={`${person.name}-${index}`}
                  className="flex min-h-11 items-center justify-between gap-3 py-1"
                >
                  <span className="font-medium wrap-break-word">{person.name}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground">
                    <ClockIcon className="size-4" aria-hidden="true" />
                    Mangler
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Alle har læst denne nyhed.
            </p>
          )}
        </TabsContent>

        <TabsContent value="read" appearance="compact">
          {read.length ? (
            <ul className="flex flex-col divide-y">
              {read.map((person, index) => (
                <li
                  key={`${person.name}-${index}`}
                  className="flex min-h-11 items-center justify-between gap-3 py-1"
                >
                  <span className="font-medium wrap-break-word">{person.name}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-sm text-success">
                    <CheckIcon className="size-4" aria-hidden="true" />
                    {person.readAt ? timestampDayText(person.readAt, timeZone) : "Læst"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-4 text-sm text-muted-foreground">
              Ingen har markeret nyheden som læst endnu.
            </p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export function ReadStatusDialog({
  announcementId,
  title,
}: {
  announcementId: Id<"familyAnnouncements">;
  title: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button type="button" variant="ghost" size="sm" />
        }
      >
        <UsersRoundIcon data-icon="inline-start" />
        Læsestatus
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Læsestatus</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        {open ? <ReadStatusBody announcementId={announcementId} /> : null}
      </DialogContent>
    </Dialog>
  );
}

export function ReadStatusPanel({
  announcementId,
}: {
  announcementId: Id<"familyAnnouncements">;
}) {
  return (
    <FamilyPanel title="Læsestatus" className="max-w-3xl">
      <ReadStatusBody announcementId={announcementId} />
    </FamilyPanel>
  );
}
