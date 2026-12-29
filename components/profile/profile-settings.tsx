"use client";

import { Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { AvatarPanel, ProfileAvatar } from "@/components/family/profile-avatar";
import { EmailSignature } from "@/components/profile/email-signature";
import { PasswordForm } from "@/components/profile/password-form";
import { ProfileDetailFields, useProfileDetails } from "@/components/profile/profile-details";
import { FormCardSkeleton } from "@/components/page-skeletons";
import { Spinner } from "@/components/ui/spinner";
import { useKiosk } from "@/components/app-shell";
import { authClient } from "@/lib/auth-client";
import { avatarFrom, type AvatarConfig } from "@/lib/family/avatar";
import { useShellBoot } from "@/lib/shell-boot";
import { getUserErrorMessage } from "@/lib/user-errors";

function deletionError(error?: { message?: string }) {
  const message = error?.message;
  if (message?.includes("Giv en anden bruger rollen Administrator")) {
    return "Giv en anden bruger rollen Administrator, før du sletter din konto.";
  }
  if (message?.toLowerCase().includes("password")) {
    return "Adgangskoden er forkert.";
  }
  return "Kontoen kunne ikke slettes. Prøv igen.";
}

export function ProfileSettings() {
  const router = useRouter();
  const session = authClient.useSession();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [nameDraft, setNameDraft] = useState("");
  const nameInitializedFor = useRef<string | null>(null);
  const [namePending, setNamePending] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [nameError, setNameError] = useState(false);
  const [savedName, setSavedName] = useState<string>();

  const [avatarDraft, setAvatarDraft] = useState<AvatarConfig>();
  const [signaturePrompt, setSignaturePrompt] = useState(false);

  const organization = useShellBoot()?.data?.organization;
  const details = useProfileDetails(Boolean(organization));
  const isKioskAccount = Boolean(useKiosk()?.isKioskAccount);
  const sessionUser = session.data?.user;
  const sessionUserId = sessionUser?.id;
  const sessionUserName = sessionUser?.name;
  useEffect(() => {
    if (!sessionUserId || !sessionUserName) return;
    if (nameInitializedFor.current === sessionUserId) return;
    nameInitializedFor.current = sessionUserId;
    window.setTimeout(() => setNameDraft(sessionUserName));
  }, [sessionUserId, sessionUserName]);

  const nameChanged = nameDraft.trim() !== sessionUserName;

  async function saveProfile() {
    const name = nameDraft.trim();
    if (!name) return;
    setNamePending(true);
    setSaveError(undefined);
    setNameError(false);
    // Two systems hold these fields, so one part can be saved when the other fails.
    let saved = false;
    try {
      if (details.changed) {
        await details.save();
        saved = true;
      }
      if (nameChanged) {
        const result = await authClient.updateUser({ name });
        if (result.error) {
          setNameError(true);
          setSaveError("Navnet kunne ikke gemmes. Prøv igen.");
          return;
        }
        setSavedName(name);
        saved = true;
        router.refresh();
      }
      toast.success("Oplysningerne er gemt");
    } catch (error) {
      setSaveError(
        getUserErrorMessage(
          error,
          "Oplysningerne kunne ikke gemmes. Kontrollér forbindelsen og prøv igen.",
        ),
      );
    } finally {
      if (saved) setSignaturePrompt(true);
      setNamePending(false);
    }
  }

  async function deleteAccount() {
    setPending(true);
    setError(undefined);

    try {
      const result = await authClient.deleteUser({ password });
      if (result.error) {
        setError(deletionError(result.error));
        return;
      }

      router.replace("/login?deleted=1");
      router.refresh();
    } catch {
      setError(
        "Kontoen kunne ikke slettes. Kontrollér forbindelsen og prøv igen.",
      );
    } finally {
      setPending(false);
    }
  }

  if (session.isPending) {
    return <FormCardSkeleton className="max-w-2xl" />;
  }

  if (session.error || !session.data) {
    return (
      <Alert variant="destructive" className="max-w-2xl">
        <AlertDescription>
          Profiloplysningerne kunne ikke indlæses. Genindlæs siden og prøv igen.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6">
      {avatarDraft ? (
        <AvatarPanel
          draft={avatarDraft}
          onDraft={setAvatarDraft}
          onSaved={() => setSignaturePrompt(true)}
        />
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>Profiloplysninger</CardTitle>
          <CardDescription>
            Dine personlige oplysninger.
          </CardDescription>
        </CardHeader>
        <CardContent appearance="stacked">
          {saveError ? (
            <Alert variant="destructive" id="profile-save-error">
              <AlertDescription>{saveError}</AlertDescription>
            </Alert>
          ) : null}
          {isKioskAccount ? (
            <>
              <div className="min-w-0">
                <p className="text-sm text-muted-foreground">Navn</p>
                <p className="truncate font-medium">{session.data.user.name}</p>
              </div>
              <div className="min-w-0">
                <p className="text-sm text-muted-foreground">E-mail</p>
                <p className="truncate font-medium">{session.data.user.email}</p>
              </div>
            </>
          ) : (
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:gap-6">
          {organization?.canEditAvatar && !avatarDraft ? (
            <ProfileAvatar
              avatar={organization.avatar}
              onEdit={() => setAvatarDraft(avatarFrom(organization.avatar))}
            />
          ) : null}
          <form
            className="flex w-full min-w-0 flex-1 flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveProfile();
            }}
          >
          <Field data-invalid={nameError}>
            <FieldLabel htmlFor="profile-name">Navn</FieldLabel>
            <Input
              id="profile-name"
              autoComplete="name"
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              aria-invalid={nameError}
              aria-describedby={nameError ? "profile-save-error" : undefined}
              disabled={namePending}
            />
          </Field>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">E-mail</p>
            <p className="truncate font-medium">{session.data.user.email}</p>
          </div>
          {details.available ? (
            <ProfileDetailFields details={details} disabled={namePending} />
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              size="lg"
              aria-describedby="profile-name-hint"
              disabled={
                namePending ||
                !nameDraft.trim() ||
                details.invalidPhone ||
                (!nameChanged && !details.changed)
              }
            >
              {namePending ? <Spinner data-icon="inline-start" /> : null}
              Gem oplysninger
            </Button>
            {!nameDraft.trim() ? (
              <p id="profile-name-hint" className="text-sm text-muted-foreground">
                Skriv et navn for at gemme.
              </p>
            ) : !nameChanged && !details.changed ? (
              <p id="profile-name-hint" className="text-sm text-muted-foreground">
                Ingen ændringer at gemme.
              </p>
            ) : null}
          </div>
          </form>
          </div>
          )}
        </CardContent>
      </Card>

      {organization ? (
        <EmailSignature savedName={savedName} prompting={signaturePrompt} onPrompting={setSignaturePrompt} />
      ) : null}

      {isKioskAccount ? null : (
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>Adgangskode</CardTitle>
          <CardDescription>
            Skift din adgangskode. Dine andre sessioner logges ud.
          </CardDescription>
        </CardHeader>
        <CardContent appearance="stacked">
          <PasswordForm />
        </CardContent>
      </Card>
      )}

      <Card appearance="danger">
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>Slet konto</CardTitle>
          <CardDescription>
            Slet din personlige konto, dine sessioner og din adgang permanent.
          </CardDescription>
        </CardHeader>
        <CardContent appearance="stacked" className="flex flex-col items-start">
          <p className="text-sm leading-6 text-muted-foreground">
            Er du den eneste bruger med rollen Administrator, skal du først give
            rollen til en anden bruger. Organisationens øvrige data slettes ikke.
          </p>
          <AlertDialog
            open={dialogOpen}
            onOpenChange={(open) => {
              setDialogOpen(open);
              if (!open) {
                setPassword("");
                setError(undefined);
              }
            }}
          >
            <AlertDialogTrigger
              render={<Button type="button" variant="destructive" size="lg" />}
            >
              <Trash2Icon data-icon="inline-start" />
              Slet min konto
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogMedia>
                  <TriangleAlertIcon aria-hidden="true" />
                </AlertDialogMedia>
                <AlertDialogTitle>Slet din konto permanent?</AlertDialogTitle>
                <AlertDialogDescription>
                  Handlingen kan ikke fortrydes. Indtast din adgangskode for at
                  bekræfte.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {error ? (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Field data-invalid={Boolean(error)}>
                <FieldLabel htmlFor="delete-account-password">
                  Adgangskode
                </FieldLabel>
                <Input
                  id="delete-account-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={12}
                  maxLength={256}
                  required
                  aria-invalid={Boolean(error)}
                  disabled={pending}
                />
                <FieldDescription>
                  Dette bekræfter, at det er dig, der sletter kontoen.
                </FieldDescription>
              </Field>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>
                  Annullér
                </AlertDialogCancel>
                <AlertDialogAction
                  type="button"
                  variant="destructive"
                  disabled={pending || password.length < 12}
                  onClick={() => void deleteAccount()}
                >
                  {pending ? <Spinner data-icon="inline-start" /> : null}
                  Slet konto permanent
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
    </div>
  );
}
