"use client";

import { useMutation } from "convex/react";
import { useState } from "react";
import { useSave } from "@/components/family/use-save";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import {
  normalizeOrganizationSignature,
  type OrganizationSignature,
} from "@/convex/lib/organizationSignature";

export function OrganizationSignatureCard({
  current,
  organizationName,
}: {
  current: OrganizationSignature;
  organizationName: string;
}) {
  const setSignature = useMutation(api.organization.setSignature);
  const { pending, run } = useSave();
  const [draft, setDraft] = useState(current);
  const fields = [
    { key: "company", label: "Firmanavn", placeholder: organizationName },
    { key: "website", label: "Hjemmeside", placeholder: "eksempel.dk" },
    { key: "slogan", label: "Slogan", placeholder: undefined },
  ] as const;
  const changed = fields.some(({ key }) => draft[key].trim() !== current[key]);

  return (
    <Card className="max-w-4xl">
      <form
        className="contents"
        onSubmit={async (event) => {
          event.preventDefault();
          const saved = await run(() => setSignature(draft), {
            success: "E-mailsignaturen er gemt",
            failure: "E-mailsignaturen kunne ikke gemmes. Prøv igen.",
          });
          if (saved) setDraft(normalizeOrganizationSignature(draft));
        }}
      >
      <CardHeader>
        <CardTitle>E-mailsignatur</CardTitle>
        <CardDescription>
          Vises i alle Brugeres e-mailsignatur, som de kopierer under Profil. Hjemmeside og slogan udelades, hvis de er tomme.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {fields.map(({ key, label, placeholder }) => (
            <Field key={key}>
              <FieldLabel htmlFor={`organization-signature-${key}`}>{label}</FieldLabel>
              <Input
                id={`organization-signature-${key}`}
                value={draft[key]}
                placeholder={placeholder}
                maxLength={80}
                disabled={pending}
                onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
              />
            </Field>
          ))}
        </FieldGroup>
      </CardContent>
      <CardFooter appearance="spaced" className="justify-end">
        <Button type="submit" size="lg" disabled={pending || !changed}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Gem e-mailsignatur
        </Button>
      </CardFooter>
      </form>
    </Card>
  );
}
