"use client";

import { uploadToStorage } from "@/lib/upload-to-storage";

import { getUserErrorMessage } from "@/lib/user-errors";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { Id } from "@/convex/_generated/dataModel";
import { ImageIcon, Trash2Icon, UploadIcon } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import { FormCardSkeleton } from "@/components/page-skeletons";
import { Spinner } from "@/components/ui/spinner";
import { useAccess, usePermission } from "@/components/app-shell";
import { compressImage } from "@/lib/compress-image";
import { cn } from "@/lib/utils";
import { OrganizationSignatureCard } from "@/components/organization/organization-signature-card";
import { OrganizationThemeCard } from "./organization-theme-card";
import { useActiveOrganization, useSupportSession } from "@/lib/active-organization";
import { SupportUnavailable } from "@/components/platform/support-unavailable";

const MAX_LOGO_SIZE = 2 * 1024 * 1024;
const MAX_LOGO_SOURCE_SIZE = 10 * 1024 * 1024;
const LOGO_TYPES = ["image/jpeg", "image/png", "image/webp"];

function LogoUploadCard({
  name,
  title,
  guidance,
  currentUrl,
  organizationName,
  wide = false,
  onUpload,
  onRemove,
}: {
  name: string;
  title: string;
  guidance: string;
  currentUrl?: string;
  organizationName: string;
  wide?: boolean;
  onUpload: (storageId: Id<"_storage">) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const generateUploadUrl = useMutation(api.organization.generateLogoUploadUrl);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | undefined>(undefined);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [imageDimensions, setImageDimensions] = useState<{
    url: string;
    aspectRatio: number;
  }>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  function clearFile() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = undefined;
    setPreviewUrl(undefined);
    setFile(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  function selectFile(nextFile: File | null) {
    clearFile();
    setError(undefined);
    if (!nextFile) return;

    previewUrlRef.current = URL.createObjectURL(nextFile);
    setPreviewUrl(previewUrlRef.current);
    setFile(nextFile);

    if (!LOGO_TYPES.includes(nextFile.type)) {
      setError("Brug et logo i JPEG-, PNG- eller WebP-format");
      return;
    }
    if (nextFile.size > MAX_LOGO_SOURCE_SIZE) {
      setError("Logoet må højst være 10 MB før komprimering");
    }
  }

  async function uploadLogo() {
    if (!file || error) return;
    setSaving(true);
    setError(undefined);

    try {
      const image = await compressImage(file, {
        maxWidth: wide ? 600 : 256,
        maxHeight: wide ? 200 : 256,
      });
      if (image.size > MAX_LOGO_SIZE) {
        throw new Error("Logoet kunne ikke komprimeres til under 2 MB");
      }
      const storageId = await uploadToStorage({
        uploadUrl: await generateUploadUrl({}),
        file: image,
      });
      await onUpload(storageId);
      clearFile();
      toast.success(`${title} er opdateret`);
    } catch (uploadError) {
      setError(getUserErrorMessage(uploadError, "Logoet kunne ikke opdateres. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  async function deleteLogo() {
    setSaving(true);
    setError(undefined);

    try {
      await onRemove();
      clearFile();
      toast.success(`${title} er fjernet`);
    } catch (removeError) {
      setError(getUserErrorMessage(removeError, "Logoet kunne ikke opdateres. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  const shownLogo = previewUrl ?? currentUrl;
  const inputId = `organization-${name}-logo`;
  const imageAspectRatio =
    imageDimensions && imageDimensions.url === shownLogo
      ? imageDimensions.aspectRatio
      : undefined;

  return (
    <Card className="max-w-4xl">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent
        appearance="spacious"
        className={cn(
          "grid",
          wide
            ? "lg:grid-cols-(--grid-cols-appearance)"
            : "sm:grid-cols-(--grid-cols-label-value)",
        )}
      >
        <Button
          type="button"
          variant="outline"
          aria-label={`Vælg fil til ${title.toLocaleLowerCase("da")}`}
          disabled={saving}
          onClick={() => inputRef.current?.click()}
          style={
            wide
              ? ({
                  "--preview-aspect": imageAspectRatio ?? 4,
                } as React.CSSProperties)
              : undefined
          }
          appearance="image"
          className={cn(
            "relative overflow-hidden aspect-(--preview-aspect)",
            wide ? "h-auto w-full max-w-96 self-center" : "size-32",
          )}
        >
          {shownLogo ? (
            <Image
              src={shownLogo}
              alt={`${organizationName} ${title.toLocaleLowerCase("da")}`}
              fill
              sizes={wide ? "384px" : "128px"}
              className={wide ? "object-contain" : "object-cover"}
              onLoad={(event) => {
                if (wide) {
                  setImageDimensions({
                    url: shownLogo,
                    aspectRatio:
                      event.currentTarget.naturalWidth /
                      event.currentTarget.naturalHeight,
                  });
                }
              }}
            />
          ) : (
            <div className="grid size-full place-items-center text-muted-foreground">
              <ImageIcon className="size-9" aria-hidden="true" />
            </div>
          )}
        </Button>

        <Field data-invalid={Boolean(error)}>
          <div className="flex items-center gap-1">
            <FieldLabel htmlFor={inputId}>Vælg billedfil</FieldLabel>
            <HelpTooltip label="Vælg billedfil" content={guidance} />
          </div>
          <Input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={LOGO_TYPES.join(",")}
            className="sr-only"
            disabled={saving}
            aria-invalid={Boolean(error)}
            onChange={(event) => selectFile(event.target.files?.[0] ?? null)}
          />
          <div className="flex min-h-11 flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={saving}
              onClick={() => inputRef.current?.click()}
            >
              <UploadIcon data-icon="inline-start" />
              Vælg fil
            </Button>
            <span className="min-w-0 truncate text-sm text-muted-foreground">
              {file?.name ?? "Ingen fil valgt"}
            </span>
          </div>
          <FieldError>{error}</FieldError>
        </Field>
      </CardContent>
      <CardFooter appearance="spaced" className="flex-col-reverse items-stretch sm:flex-row sm:justify-between">
        {currentUrl ? (
          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button type="button" variant="outline" disabled={saving} />
              }
            >
              <Trash2Icon data-icon="inline-start" />
              Fjern logo
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Fjern {title.toLocaleLowerCase("da")}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Navigationen bruger standardvisningen, indtil et nyt logo
                  bliver tilføjet.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Behold logo</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={deleteLogo}>
                  Fjern logo
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <span />
        )}

        <Button
          type="button"
          size="lg"
          disabled={!file || Boolean(error) || saving}
          onClick={uploadLogo}
        >
          {saving ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <UploadIcon data-icon="inline-start" />
          )}
          Gem logo
        </Button>
      </CardFooter>
    </Card>
  );
}

export function OrganizationAppearance() {
  const support = useSupportSession();
  if (support === undefined) return <FormCardSkeleton className="max-w-4xl" />;
  if (support) return <SupportUnavailable>Udseendet kan kun ændres af organisationens egne Brugere.</SupportUnavailable>;
  return <OrganizationAppearanceContent />;
}

function OrganizationAppearanceContent() {
  const organization = useActiveOrganization();
  const access = useAccess();
  const canManage = usePermission("organization.settings");
  const branding = useQuery(api.organization.getBranding, canManage ? {} : "skip");
  const setLogo = useMutation(api.organization.setLogo);
  const removeLogo = useMutation(api.organization.removeLogo);
  const setWideLogo = useMutation(api.organization.setWideLogo);
  const removeWideLogo = useMutation(api.organization.removeWideLogo);

  if (organization.isPending || !access) {
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        <FormCardSkeleton />
        <FormCardSkeleton />
      </div>
    );
  }

  if (!organization.data || !canManage) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til at ændre organisationens oplysninger.
        </AlertDescription>
      </Alert>
    );
  }

  if (branding === undefined) {
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        <FormCardSkeleton />
        <FormCardSkeleton />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <h2 className="text-2xl font-semibold tracking-tight">Visuel identitet</h2>

      <div className="flex flex-col gap-6">
        <OrganizationThemeCard currentTheme={branding.theme} />

        <LogoUploadCard
          name="app-icon"
          title="Appikon"
          guidance="Brug JPEG, PNG eller WebP på højst 2 MB. Vælg et kvadratisk billede. Det beskæres, så hele rammen fyldes."
          currentUrl={organization.data.logo ?? undefined}
          organizationName={organization.data.name}
          onUpload={async (storageId) => {
            await setLogo({ storageId });
          }}
          onRemove={async () => {
            await removeLogo({});
          }}
        />

        <LogoUploadCard
          name="navigation"
          title="Navigationslogo"
          guidance="Brug JPEG, PNG eller WebP på højst 2 MB. Et bredt billede omkring 4:1 fungerer bedst, gerne med gennemsigtig baggrund."
          currentUrl={branding.wideLogoUrl ?? undefined}
          organizationName={organization.data.name}
          wide
          onUpload={async (storageId) => {
            await setWideLogo({ storageId });
          }}
          onRemove={async () => {
            await removeWideLogo({});
          }}
        />

        <OrganizationSignatureCard
          key={JSON.stringify(branding.signature)}
          current={branding.signature}
          organizationName={organization.data.name}
        />
      </div>
    </div>
  );
}
