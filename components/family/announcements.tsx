"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, CheckIcon, MegaphoneIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DateTimePicker } from "@/components/date-picker";
import { AnnouncementCard, categoryLabels } from "@/components/family/announcement-card";
import { FamilyPanel, FamilyTitle } from "@/components/family/brand";
import { ConfirmButton } from "@/components/family/confirm-button";
import { ImageField } from "@/components/family/image-field";
import { PageSpinner, Redirect, useFamily } from "@/components/family/family-shell";
import { OptionSelect } from "@/components/family/option-select";
import { useSave } from "@/components/family/use-save";
import { LinkButton } from "@/components/family/link-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { toDateTimeLocal } from "@/lib/date";
import { timestampDayText, timestampText } from "@/lib/family/format";

type Managed = FunctionReturnType<typeof api.family.announcements.listManaged>;
type Announcement = Managed["announcements"][number];
type Category = Announcement["category"];

const audience = (item: Announcement) =>
  item.locationIds === null ? "Alle lokationer" : item.locationNames.join(", ");

export function FamilyAnnouncements() {
  const { timeZone } = useFamily();
  const data = useQuery(api.family.announcements.listManaged);
  const [now] = useState(() => Date.now());
  if (!data) return <PageSpinner />;
  return (
    <>
      <FamilyTitle
        actions={
          <LinkButton href="/announcements/new" size="lg">
            <PlusIcon data-icon="inline-start" />
            Skriv nyhed
          </LinkButton>
        }
      >
        Nyheder
      </FamilyTitle>
      {data.announcements.length ? (
        <ul className="flex flex-col gap-3">
          {data.announcements.map((item) => (
            <li key={item.id}>
              <Link
                href={`/announcements/${item.id}`}
                className="flex flex-col gap-2 rounded-xl bg-card ring-1 ring-foreground/10 p-5 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <Badge variant={item.category === "important" ? "default" : "secondary"}>
                    {categoryLabels[item.category]}
                  </Badge>
                  {item.publishAt > now ? <Badge variant="paused">Planlagt</Badge> : null}
                  {item.requireAck ? <Badge variant="outline">Skal bekræftes</Badge> : null}
                </span>
                <span className="text-lg leading-tight font-semibold wrap-break-word">
                  {item.title}
                </span>
                <span className="text-sm text-muted-foreground">
                  {timestampText(item.publishAt, timeZone)} · {item.createdByName} ·{" "}
                  {audience(item)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-card p-4 text-muted-foreground ring-1 ring-foreground/10">
          Der er ingen nyheder endnu. Det, du skriver her, vises på medarbejdernes forside.
        </p>
      )}
    </>
  );
}

export function FamilyAnnouncement({ announcementId }: { announcementId: string }) {
  const data = useQuery(api.family.announcements.listManaged);
  if (!data) return <PageSpinner />;
  const announcement = data.announcements.find((item) => item.id === announcementId);
  if (!announcement && announcementId !== "new") return <Redirect to="/announcements" />;
  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <LinkButton href="/announcements" variant="ghost">
          <ArrowLeftIcon data-icon="inline-start" />
          Nyheder
        </LinkButton>
        <FamilyTitle>{announcement ? "Nyhed" : "Skriv nyhed"}</FamilyTitle>
      </div>
      {!announcement || announcement.canEdit ? (
        <AnnouncementForm data={data} announcement={announcement} />
      ) : (
        <div className="max-w-2xl">
          <AnnouncementCard
            announcement={{
              ...announcement,
              slides: announcement.slides.map((slide, index) => ({
                ...slide,
                imageUrl: announcement.images[index],
              })),
              requireAck: false,
              authorName: announcement.createdByName,
              readAt: null,
            }}
          />
        </div>
      )}
      {announcement?.canEdit && announcement.requireAck ? (
        <ReadStatus announcementId={announcement.id} />
      ) : null}
    </>
  );
}

const categories = Object.entries(categoryLabels).map(([value, label]) => ({ value, label }));

function AnnouncementForm({
  data,
  announcement,
}: {
  data: Managed;
  announcement: Announcement | undefined;
}) {
  const router = useRouter();
  const { timeZone } = useFamily();
  const save = useMutation(api.family.announcements.save);
  const remove = useMutation(api.family.announcements.remove);
  const { pending, run } = useSave();
  const [title, setTitle] = useState(announcement?.title ?? "");
  const [category, setCategory] = useState<Category>(announcement?.category ?? "news");
  const [slides, setSlides] = useState(() =>
    (announcement?.slides ?? [{ text: "", storageId: null, alt: "" }]).map((slide, index) => ({
      ...slide,
      key: index,
      savedId: slide.storageId,
      savedUrl: announcement?.images[index] ?? null,
    })),
  );
  const [requireAck, setRequireAck] = useState(announcement?.requireAck ?? false);
  // Follows the type until the author decides.
  const [notifyChoice, setNotify] = useState<boolean | undefined>(announcement?.notify);
  const notify = notifyChoice ?? category === "important";
  const notifiedAt = announcement?.notifiedAt ?? null;
  // Empty means as soon as it is saved.
  const [publishAt, setPublishAt] = useState(
    announcement ? toDateTimeLocal(announcement.publishAt) : "",
  );
  const [everyone, setEveryone] = useState(
    announcement ? announcement.locationIds === null : data.canReachEveryone,
  );
  const [locationIds, setLocationIds] = useState<Id<"locations">[]>(
    announcement?.locationIds ?? (data.locations.length === 1 ? [data.locations[0].id] : []),
  );
  const [uploads, setUploads] = useState(0);

  const problem = !title.trim()
    ? "Skriv en titel."
    : slides.some((slide) => !slide.text.trim() && !slide.storageId)
      ? "Skriv en tekst, eller tilføj et billede på hver side."
      : slides.some((slide) => slide.storageId && !slide.text.trim() && !slide.alt.trim())
        ? "Beskriv billedet på de sider, der ikke har tekst."
        : !everyone && !locationIds.length
          ? "Vælg mindst én lokation."
          : null;

  const patchSlide = (key: number, patch: Partial<(typeof slides)[number]>) =>
    setSlides((current) =>
      current.map((slide) => (slide.key === key ? { ...slide, ...patch } : slide)),
    );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const done = await run(
      () =>
        save({
          announcementId: announcement?.id ?? null,
          title,
          category,
          slides: slides.map(({ text, storageId, alt }) => ({ text, storageId, alt })),
          requireAck,
          notify,
          publishAt: publishAt ? new Date(publishAt).getTime() : Date.now(),
          locationIds: everyone ? null : locationIds,
        }),
      {
        success: announcement
          ? "Nyheden er gemt"
          : publishAt && new Date(publishAt).getTime() > Date.now()
            ? "Nyheden er planlagt"
            : "Nyheden er sendt ud",
        failure: "Nyheden kunne ikke gemmes. Prøv igen.",
      },
    );
    if (done) router.push("/announcements");
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex max-w-3xl flex-col gap-8 rounded-xl bg-card ring-1 ring-foreground/10 p-4 sm:p-6"
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="news-title">Titel</FieldLabel>
          <Input
            id="news-title"
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="news-category">Type</FieldLabel>
          <OptionSelect
            id="news-category"
            options={categories}
            value={category}
            onChange={(value) => setCategory(value as Category)}
          />
        </Field>
      </FieldGroup>

      <div className="flex flex-col gap-6">
        {slides.map((slide, index) => (
          <FieldSet key={slide.key}>
            <div className="flex min-h-11 items-center justify-between gap-3">
              <FieldLegend>{slides.length > 1 ? `Side ${index + 1}` : "Indhold"}</FieldLegend>
              {slides.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setSlides(slides.filter((item) => item.key !== slide.key))}
                >
                  Fjern side
                </Button>
              ) : null}
            </div>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={`news-text-${slide.key}`}>Tekst</FieldLabel>
                <Textarea
                  id={`news-text-${slide.key}`}
                  value={slide.text}
                  maxLength={1500}
                  rows={5}
                  onChange={(event) => patchSlide(slide.key, { text: event.target.value })}
                />
              </Field>
              <ImageField
                label="Billede (valgfrit)"
                url={slide.storageId && slide.storageId === slide.savedId ? slide.savedUrl : null}
                onChange={(storageId) => patchSlide(slide.key, { storageId })}
                onBusy={(busy) => setUploads((count) => count + (busy ? 1 : -1))}
              />
              {slide.storageId ? (
                <Field>
                  <FieldLabel htmlFor={`news-alt-${slide.key}`}>Billedbeskrivelse</FieldLabel>
                  <Input
                    id={`news-alt-${slide.key}`}
                    value={slide.alt}
                    maxLength={200}
                    onChange={(event) => patchSlide(slide.key, { alt: event.target.value })}
                  />
                  <FieldDescription>Læses højt for dem, der ikke kan se billedet.</FieldDescription>
                </Field>
              ) : null}
            </FieldGroup>
          </FieldSet>
        ))}
        {slides.length < 8 ? (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() =>
              setSlides([
                ...slides,
                {
                  text: "",
                  storageId: null,
                  alt: "",
                  key: Math.max(...slides.map((slide) => slide.key)) + 1,
                  savedId: null,
                  savedUrl: null,
                },
              ])
            }
          >
            <PlusIcon data-icon="inline-start" />
            Tilføj side
          </Button>
        ) : null}
      </div>

      <FieldGroup>
        <FieldSet>
          <FieldLegend>Hvem skal se den?</FieldLegend>
          {data.canReachEveryone ? (
            <Field orientation="horizontal">
              <Switch id="news-everyone" checked={everyone} onCheckedChange={setEveryone} />
              <FieldLabel htmlFor="news-everyone">Alle lokationer</FieldLabel>
            </Field>
          ) : null}
          {everyone ? null : (
            <div className="grid gap-1 sm:grid-cols-2">
              {data.locations.map((location) => (
                <Field key={location.id} orientation="horizontal" className="min-h-11">
                  <Checkbox
                    id={`news-location-${location.id}`}
                    checked={locationIds.includes(location.id)}
                    onCheckedChange={(checked) =>
                      setLocationIds(
                        checked
                          ? [...locationIds, location.id]
                          : locationIds.filter((id) => id !== location.id),
                      )
                    }
                  />
                  <FieldLabel htmlFor={`news-location-${location.id}`} appearance="regular">
                    {location.name}
                  </FieldLabel>
                </Field>
              ))}
            </div>
          )}
        </FieldSet>
        <Field orientation="horizontal">
          <Switch id="news-ack" checked={requireAck} onCheckedChange={setRequireAck} />
          <FieldContent>
            <FieldLabel htmlFor="news-ack">Bed om bekræftelse</FieldLabel>
            <FieldDescription>
              Medarbejderen skal trykke &quot;Jeg har læst det&quot;. Du kan se, hvem der mangler.
            </FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal" data-disabled={notifiedAt !== null}>
          <Switch
            id="news-notify"
            checked={notify}
            disabled={notifiedAt !== null}
            onCheckedChange={setNotify}
          />
          <FieldContent>
            <FieldLabel htmlFor="news-notify">Send notifikation</FieldLabel>
            <FieldDescription>
              {notifiedAt
                ? `Sendt ${timestampText(notifiedAt, timeZone)}. Den bliver ikke sendt igen.`
                : "De medarbejdere, der har slået notifikationer til, får besked på telefonen, når nyheden vises. Brug det kun til vigtige beskeder."}
            </FieldDescription>
          </FieldContent>
        </Field>
        <Field>
          <FieldLabel htmlFor="news-publish">Vises fra</FieldLabel>
          <DateTimePicker
            id="news-publish"
            value={publishAt}
            onValueChange={setPublishAt}
            placeholder="Med det samme"
          />
        </Field>
      </FieldGroup>

      <div className="flex flex-col gap-3 border-t pt-6">
        <div className="flex flex-wrap justify-between gap-3">
          <Button
            type="submit"
            size="lg"
            disabled={pending || uploads > 0 || problem !== null}
            aria-describedby="news-problem"
          >
            {pending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <MegaphoneIcon data-icon="inline-start" />
            )}
            {announcement ? "Gem ændringer" : publishAt ? "Planlæg nyhed" : "Send ud"}
          </Button>
          {announcement ? (
            <ConfirmButton
              size="lg"
              title="Vil du slette nyheden?"
              description="Den forsvinder fra medarbejdernes forside, og bekræftelserne bliver slettet."
              confirm="Slet nyhed"
              onConfirm={() =>
                run(() => remove({ announcementId: announcement.id }), {
                  success: "Nyheden er slettet",
                  failure: "Nyheden kunne ikke slettes. Prøv igen.",
                })
              }
            >
              Slet
            </ConfirmButton>
          ) : null}
        </div>
        <p id="news-problem" className="text-sm text-muted-foreground">
          {problem}
        </p>
      </div>
    </form>
  );
}

function ReadStatus({ announcementId }: { announcementId: Id<"familyAnnouncements"> }) {
  const { timeZone } = useFamily();
  const people = useQuery(api.family.announcements.readStatus, { announcementId });
  if (!people) return <Spinner aria-label="Indlæser" />;
  const read = people.filter((person) => person.readAt !== null).length;
  return (
    <FamilyPanel title="Bekræftelser" className="max-w-3xl">
      <p className="font-semibold">
        {read} af {people.length} har læst nyheden
      </p>
      <ul className="flex flex-col divide-y">
        {people.map((person, index) => (
          <li key={index} className="flex min-h-11 items-center justify-between gap-3">
            <span>{person.name}</span>
            {person.readAt ? (
              <span className="flex items-center gap-1 text-sm text-success">
                <CheckIcon className="size-4" aria-hidden="true" />
                {timestampDayText(person.readAt, timeZone)}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">Mangler</span>
            )}
          </li>
        ))}
      </ul>
    </FamilyPanel>
  );
}
