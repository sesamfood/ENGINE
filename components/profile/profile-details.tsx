"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState } from "react";
import { FamilyPanel } from "@/components/family/brand";
import { useSave } from "@/components/family/use-save";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { phonePattern } from "@/lib/family/info";

/** The user's own title and phone number. Not `available` for kiosks and support. */
export function useProfileDetails(enabled = true) {
  const saved = useQuery(api.signature.get, enabled ? {} : "skip");
  const save = useMutation(api.signature.save);
  // Undefined until the user types, so the saved value shows.
  const [draft, setDraft] = useState<{ title?: string; phone?: string }>({});
  const title = draft.title ?? saved?.title ?? "";
  const phone = draft.phone ?? saved?.phone ?? "";
  return {
    available: Boolean(saved),
    title,
    phone,
    setDraft: (change: { title?: string; phone?: string }) =>
      setDraft((current) => ({ ...current, ...change })),
    changed:
      Boolean(saved) && (title.trim() !== saved?.title || phone.trim() !== saved?.phone),
    invalidPhone: Boolean(phone.trim()) && !phonePattern.test(phone.trim()),
    save: async () => {
      await save({ title, phone });
      setDraft({});
    },
  };
}

type Details = ReturnType<typeof useProfileDetails>;

export function ProfileDetailFields({
  details,
  disabled,
}: {
  details: Details;
  disabled: boolean;
}) {
  const { title, phone, invalidPhone, setDraft } = details;
  return (
    <div className="grid w-full gap-4 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor="profile-title">Titel</FieldLabel>
        <Input
          id="profile-title"
          autoComplete="organization-title"
          maxLength={80}
          value={title}
          disabled={disabled}
          onChange={(event) => setDraft({ title: event.target.value })}
        />
      </Field>
      <Field data-invalid={invalidPhone}>
        <FieldLabel htmlFor="profile-phone">Telefon</FieldLabel>
        <Input
          id="profile-phone"
          type="tel"
          autoComplete="tel"
          maxLength={21}
          placeholder="+45 12 34 56 78"
          value={phone}
          disabled={disabled}
          aria-invalid={invalidPhone}
          aria-describedby={invalidPhone ? "profile-phone-error" : undefined}
          onChange={(event) => setDraft({ phone: event.target.value })}
        />
        {invalidPhone ? (
          <FieldError id="profile-phone-error">Angiv et gyldigt telefonnummer</FieldError>
        ) : null}
      </Field>
    </div>
  );
}

/** Title and phone in SESAM FAMILY. ENGINE has them in the same form as the name. */
export function ProfileDetailsPanel({ onSaved }: { onSaved: () => void }) {
  const details = useProfileDetails();
  const { pending, run } = useSave();
  if (!details.available) return null;
  return (
    <FamilyPanel title="Profiloplysninger">
      <form
        className="flex flex-col items-start gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const saved = await run(details.save, {
            success: "Oplysningerne er gemt",
            failure: "Oplysningerne kunne ikke gemmes. Prøv igen.",
          });
          if (saved) onSaved();
        }}
      >
        <ProfileDetailFields details={details} disabled={pending} />
        <Button
          type="submit"
          size="lg"
          disabled={pending || !details.changed || details.invalidPhone}
        >
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Gem oplysninger
        </Button>
      </form>
    </FamilyPanel>
  );
}
