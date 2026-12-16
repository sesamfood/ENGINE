"use client";

import { AppBottomBar } from "@/components/app-bottom-bar";
import { useAccess, usePermission } from "@/components/app-shell";
import {
  CreatableCombobox,
  type ComboboxOption,
} from "@/components/catalog/creatable-combobox";
import { DatePicker } from "@/components/date-picker";
import { PhotoField, photoTypes } from "@/components/photo-field";
import { QuantityInput } from "@/components/quantity-input";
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
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { compressImage, evidencePhotoOptions } from "@/lib/compress-image";
import { dateKey, DEFAULT_TIME_ZONE, parseDateKey } from "@/lib/date";
import { formatExpenseAmount, parseExpenseAmount } from "@/lib/expenses";
import { parseQuantity } from "@/lib/quantity-input";
import { uploadToStorage } from "@/lib/upload-to-storage";
import { getUserErrorMessage } from "@/lib/user-errors";
import { useMutation } from "convex/react";
import {
  PackageOpenIcon,
  ShoppingBasketIcon,
  Trash2Icon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

const MAX_LINES = 200;
const MAX_COMMENT_LENGTH = 500;
const MAX_STORE_NAME_LENGTH = 120;
const MAX_PRICE_MINOR = 1_000_000_000;
const MAX_PHOTO_SIZE = 10 * 1024 * 1024;

export type SupermarketCatalogProduct = {
  id: Id<"products">;
  name: string;
  imageUrl: string | null;
  category: string;
  unitId: Id<"units">;
  unitName: string;
  units: Array<{ id: Id<"units">; name: string; factor: number }>;
};

type SupermarketLine = {
  key: string;
  productId: Id<"products">;
  productName: string;
  imageUrl: string | null;
  unitId: Id<"units">;
  units: Array<{ id: Id<"units">; name: string; factor: number }>;
  quantity: string;
  priceInput: string;
};

function newLineKey() {
  return `supermarket-line-${crypto.randomUUID()}`;
}

function parsePriceMinor(value: string): number | null {
  const trimmed = value.trim().replace(/\s/g, "");
  if (!trimmed) return null;
  const fromDanish = parseExpenseAmount(trimmed);
  if (fromDanish !== null) return fromDanish;
  // Also allow dot decimal input such as "49.95".
  if (/^\d+\.\d{1,2}$/.test(trimmed)) {
    return parseExpenseAmount(trimmed.replace(".", ","));
  }
  return null;
}

function formatMinorInput(minor: number) {
  return (minor / 100).toFixed(2).replace(".", ",");
}

const dateFormatter = new Intl.DateTimeFormat("da-DK", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function SupermarketOrderForm({
  locationId,
  today,
  currency,
  products,
  navigation,
  onBusyChange,
}: {
  locationId: Id<"locations">;
  today: string | undefined;
  currency: string;
  products: readonly SupermarketCatalogProduct[] | undefined;
  navigation?: ReactNode;
  onBusyChange?: (busy: boolean) => void;
}) {
  const router = useRouter();
  const access = useAccess();
  const canPlace = usePermission("ordering.place", "ordering.new");
  const countEnabled = !access?.disabledFeatures.includes("count");

  const generateReceiptUploadUrl = useMutation(
    api.ordering.generateReceiptUploadUrl,
  );
  const placeSupermarketOrder = useMutation(api.ordering.placeSupermarketOrder);

  const [storeName, setStoreName] = useState("");
  const [purchasedAt, setPurchasedAt] = useState(
    () => today ?? dateKey(Date.now(), DEFAULT_TIME_ZONE),
  );
  const [totalPriceInput, setTotalPriceInput] = useState("");
  const [totalManuallyEdited, setTotalManuallyEdited] = useState(false);
  const [comment, setComment] = useState("");
  const [addToStock, setAddToStock] = useState(true);
  const [photo, setPhoto] = useState<File | null>(null);
  const [lines, setLines] = useState<SupermarketLine[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const submittingRef = useRef(false);
  const mounted = useRef(true);
  const uploadedPhoto = useRef<{ file: File; storageId: Id<"_storage"> } | null>(
    null,
  );

  const busy = submitting || submitted;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const linePricesSummary = useMemo(() => {
    let anyEntered = false;
    let allValid = true;
    let sumMinor = 0;
    for (const line of lines) {
      if (!line.priceInput.trim()) continue;
      anyEntered = true;
      const parsed = parsePriceMinor(line.priceInput);
      if (parsed === null || parsed < 0 || parsed > MAX_PRICE_MINOR) {
        allValid = false;
      } else {
        sumMinor += parsed;
      }
    }
    return { anyEntered, allValid, sumMinor };
  }, [lines]);

  // If the user enters per-line prices and hasn't manually overridden the total, show the sum.
  const effectiveTotalInput =
    !totalManuallyEdited && linePricesSummary.anyEntered && linePricesSummary.allValid
      ? formatMinorInput(linePricesSummary.sumMinor)
      : totalPriceInput;

  const parsedTotalMinor = parsePriceMinor(effectiveTotalInput);

  const productOptions: ComboboxOption[] = useMemo(() => {
    if (!products) return [];
    return products
      .filter((product) => {
        if (lines.length >= MAX_LINES) return false;
        const usedUnitIds = new Set(
          lines
            .filter((line) => line.productId === product.id)
            .map((line) => line.unitId),
        );
        return product.units.some((unit) => !usedUnitIds.has(unit.id));
      })
      .map((product) => ({
        value: product.id,
        label: product.name,
        searchText: product.category,
      }));
  }, [lines, products]);

  function clearError(key: string) {
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function addProduct(productId: string | null) {
    if (!productId || !products) return;
    if (lines.length >= MAX_LINES) {
      toast.error(`Der kan højst tilføjes ${MAX_LINES} produktlinjer`);
      return;
    }
    const product = products.find((item) => item.id === productId);
    if (!product) {
      toast.error("Produktet blev ikke fundet");
      return;
    }
    const usedUnitIds = new Set(
      lines
        .filter((line) => line.productId === product.id)
        .map((line) => line.unitId),
    );
    const unit =
      product.units.find(
        (item) => item.id === product.unitId && !usedUnitIds.has(item.id),
      ) ?? product.units.find((item) => !usedUnitIds.has(item.id));
    if (!unit) {
      toast.error("Produktet har ingen flere enheder");
      return;
    }
    setLines((current) => [
      ...current,
      {
        key: newLineKey(),
        productId: product.id,
        productName: product.name,
        imageUrl: product.imageUrl,
        unitId: unit.id,
        units: product.units,
        quantity: "1",
        priceInput: "",
      },
    ]);
    clearError("items");
  }

  function updateLine(lineKey: string, patch: Partial<SupermarketLine>) {
    setLines((current) =>
      current.map((line) =>
        line.key === lineKey ? { ...line, ...patch } : line,
      ),
    );
  }

  function removeLine(lineKey: string) {
    setLines((current) => current.filter((line) => line.key !== lineKey));
    clearError(lineKey);
    clearError(`${lineKey}-price`);
  }

  function selectPhoto(nextPhoto: File | null) {
    setPhoto(nextPhoto);
    uploadedPhoto.current = null;
    clearError("photo");
  }

  function validate() {
    const nextErrors: Record<string, string> = {};
    const trimmedStore = storeName.trim();
    if (
      trimmedStore.length > MAX_STORE_NAME_LENGTH ||
      /[\r\n]/.test(trimmedStore)
    ) {
      nextErrors.storeName = `Butiksnavnet må højst være ${MAX_STORE_NAME_LENGTH} tegn`;
    }

    let dateValid = false;
    try {
      parseDateKey(purchasedAt);
      dateValid = purchasedAt >= "1900-01-01" && purchasedAt <= "2199-12-31";
    } catch {
      dateValid = false;
    }
    if (!dateValid) {
      nextErrors.purchasedAt = "Vælg en gyldig indkøbsdato";
    }

    if (
      parsedTotalMinor === null ||
      parsedTotalMinor <= 0 ||
      parsedTotalMinor > MAX_PRICE_MINOR
    ) {
      nextErrors.totalPrice = "Angiv en gyldig pris større end 0, fx 249,50";
    }

    if (comment.trim().length > MAX_COMMENT_LENGTH) {
      nextErrors.comment = `Kommentaren må højst være ${MAX_COMMENT_LENGTH} tegn`;
    }

    if (photo && !photoTypes.includes(photo.type)) {
      nextErrors.photo = "Vælg et JPEG-, PNG-, WebP- eller AVIF-billede";
    }

    if (lines.length === 0) {
      nextErrors.items = "Tilføj mindst ét produkt, du har købt";
    } else if (lines.length > MAX_LINES) {
      nextErrors.items = `Der kan højst tilføjes ${MAX_LINES} produktlinjer`;
    }

    const validatedLines: Array<{
      productId: Id<"products">;
      unitId: Id<"units">;
      quantity: number;
      linePriceMinor?: number;
    }> = [];

    for (const line of lines) {
      const quantity = parseQuantity(line.quantity);
      if (quantity === null || quantity <= 0) {
        nextErrors[line.key] = "Angiv en mængde større end 0";
      }
      let linePriceMinor: number | undefined;
      if (line.priceInput.trim()) {
        const parsedLinePrice = parsePriceMinor(line.priceInput);
        if (
          parsedLinePrice === null ||
          parsedLinePrice < 0 ||
          parsedLinePrice > MAX_PRICE_MINOR
        ) {
          nextErrors[`${line.key}-price`] = "Ugyldig pris";
        } else {
          linePriceMinor = parsedLinePrice;
        }
      }
      if (quantity !== null && quantity > 0 && !nextErrors[`${line.key}-price`]) {
        validatedLines.push({
          productId: line.productId,
          unitId: line.unitId,
          quantity,
          ...(linePriceMinor !== undefined ? { linePriceMinor } : {}),
        });
      }
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || parsedTotalMinor === null) {
      return null;
    }

    return {
      storeName: trimmedStore || undefined,
      purchasedAt,
      totalPriceMinor: parsedTotalMinor,
      comment: comment.trim() || undefined,
      lines: validatedLines,
    };
  }

  function review() {
    if (!canPlace || busy) return;
    if (validate()) setConfirming(true);
  }

  async function submit() {
    if (!canPlace || submittingRef.current) return;
    const validated = validate();
    if (!validated) {
      setConfirming(false);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      let receiptStorageId: Id<"_storage"> | undefined;
      if (photo) {
        if (uploadedPhoto.current?.file === photo) {
          receiptStorageId = uploadedPhoto.current.storageId;
        } else {
          const compressed = await compressImage(photo, evidencePhotoOptions);
          if (compressed.size > MAX_PHOTO_SIZE) {
            throw new Error(
              "Det komprimerede kvitteringsbillede er stadig større end 10 MB",
            );
          }
          const uploadUrl = await generateReceiptUploadUrl({});
          receiptStorageId = await uploadToStorage({
            uploadUrl,
            file: compressed,
          });
          uploadedPhoto.current = { file: photo, storageId: receiptStorageId };
        }
      }
      if (!mounted.current) return;
      await placeSupermarketOrder({
        locationId,
        storeName: validated.storeName,
        purchasedAt: validated.purchasedAt,
        totalPriceMinor: validated.totalPriceMinor,
        ...(receiptStorageId ? { receiptStorageId } : {}),
        ...(validated.comment ? { comment: validated.comment } : {}),
        addToStock: countEnabled && addToStock,
        lines: validated.lines,
      });
      if (!mounted.current) return;
      setSubmitted(true);
      setConfirming(false);
      toast.success("Supermarkedsindkøb er registreret");
      router.push("/ordering/history");
    } catch (error) {
      if (mounted.current) {
        toast.error(
          getUserErrorMessage(
            error,
            "Supermarkedsindkøbet kunne ikke registreres. Prøv igen.",
          ),
        );
      }
    } finally {
      submittingRef.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }

  const loadingProducts = products === undefined;

  return (
    <div className="flex flex-col gap-5 pb-72 sm:pb-56 lg:pb-40">
      <div className="grid items-start gap-5 lg:grid-cols-(--grid-cols-registration)">
        <aside className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Kvittering</CardTitle>
              <CardDescription>
                Tag et billede af kvitteringen eller upload det fra enheden.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PhotoField
                label="Billede af kvittering"
                file={photo}
                error={errors.photo}
                maxFileSize={MAX_PHOTO_SIZE}
                onChange={selectPhoto}
                disabled={busy}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Indkøbsoplysninger</CardTitle>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field data-invalid={Boolean(errors.storeName)}>
                  <FieldLabel htmlFor="supermarket-store-name">
                    Butik (valgfri)
                  </FieldLabel>
                  <Input
                    id="supermarket-store-name"
                    value={storeName}
                    maxLength={MAX_STORE_NAME_LENGTH}
                    placeholder="Fx Netto, Rema 1000 eller Føtex"
                    disabled={busy}
                    aria-invalid={Boolean(errors.storeName)}
                    onChange={(event) => {
                      setStoreName(event.target.value);
                      clearError("storeName");
                    }}
                  />
                  <FieldError>{errors.storeName}</FieldError>
                </Field>

                <Field data-invalid={Boolean(errors.purchasedAt)}>
                  <FieldLabel htmlFor="supermarket-purchased-at">
                    Indkøbsdato
                  </FieldLabel>
                  <DatePicker
                    id="supermarket-purchased-at"
                    value={purchasedAt}
                    disabled={busy}
                    aria-invalid={Boolean(errors.purchasedAt)}
                    onValueChange={(value) => {
                      setPurchasedAt(value);
                      clearError("purchasedAt");
                    }}
                  />
                  <FieldError>{errors.purchasedAt}</FieldError>
                </Field>

                <Field data-invalid={Boolean(errors.totalPrice)}>
                  <FieldLabel htmlFor="supermarket-total-price">
                    Samlet pris ({currency})
                  </FieldLabel>
                  <Input
                    id="supermarket-total-price"
                    value={effectiveTotalInput}
                    inputMode="decimal"
                    placeholder="Fx 249,50"
                    disabled={busy}
                    aria-invalid={Boolean(errors.totalPrice)}
                    onChange={(event) => {
                      setTotalManuallyEdited(true);
                      setTotalPriceInput(event.target.value);
                      clearError("totalPrice");
                    }}
                  />
                  {totalManuallyEdited &&
                  linePricesSummary.anyEntered &&
                  linePricesSummary.allValid &&
                  linePricesSummary.sumMinor > 0 ? (
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        Sum af linjepriser:{" "}
                        {formatExpenseAmount(linePricesSummary.sumMinor, currency)}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setTotalManuallyEdited(false);
                          setTotalPriceInput("");
                          clearError("totalPrice");
                        }}
                      >
                        Brug sum
                      </Button>
                    </div>
                  ) : (
                    <FieldDescription>
                      Indtast det samlede beløb fra kvitteringen.
                    </FieldDescription>
                  )}
                  <FieldError>{errors.totalPrice}</FieldError>
                </Field>

                {countEnabled ? (
                  <Field orientation="horizontal">
                    <Checkbox
                      id="supermarket-add-to-stock"
                      checked={addToStock}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setAddToStock(checked === true)
                      }
                    />
                    <div className="flex items-center gap-1">
                      <FieldLabel htmlFor="supermarket-add-to-stock">
                        Tilføj købte varer til lagerbeholdning
                      </FieldLabel>
                      <HelpTooltip
                        label="tilføj til lagerbeholdning"
                        content="Lægger de indkøbte mængder direkte til lokationens lagerbeholdning, når indkøbet registreres."
                      />
                    </div>
                  </Field>
                ) : null}

                <Field data-invalid={Boolean(errors.comment)}>
                  <FieldLabel htmlFor="supermarket-comment">
                    Kommentar (valgfri)
                  </FieldLabel>
                  <Textarea
                    id="supermarket-comment"
                    value={comment}
                    maxLength={MAX_COMMENT_LENGTH}
                    placeholder="Fx årsag til indkøb, udlæg eller særlige bemærkninger"
                    disabled={busy}
                    aria-invalid={Boolean(errors.comment)}
                    onChange={(event) => {
                      setComment(event.target.value);
                      clearError("comment");
                    }}
                  />
                  <FieldError>{errors.comment}</FieldError>
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>
        </aside>

        <main className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Købte produkter</CardTitle>
              <CardDescription>
                Vælg de produkter og mængder, du har købt i supermarkedet.
              </CardDescription>
              <CardAction>
                <Badge variant="secondary">
                  {lines.length} {lines.length === 1 ? "produkt" : "produkter"}
                </Badge>
              </CardAction>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-5">
              {loadingProducts ? (
                <div role="status" className="flex flex-col gap-3">
                  <Skeleton className="h-11 w-full" />
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : (
                <>
                  <Field data-invalid={Boolean(errors.items)}>
                    <FieldLabel htmlFor="supermarket-add-product">
                      Tilføj produkt
                    </FieldLabel>
                    <CreatableCombobox
                      options={productOptions}
                      value={null}
                      onValueChange={addProduct}
                      placeholder={
                        products.length === 0
                          ? "Ingen produkter på denne lokation"
                          : "Søg og vælg et produkt…"
                      }
                      ariaLabel="Tilføj produkt"
                      ariaInvalid={Boolean(errors.items)}
                      disabled={busy || products.length === 0}
                      productSearch
                    />
                    <FieldError>{errors.items}</FieldError>
                  </Field>

                  {lines.length === 0 ? (
                    <Empty appearance="outlined" className="min-h-48">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <ShoppingBasketIcon />
                        </EmptyMedia>
                        <EmptyTitle>Ingen produkter valgt endnu</EmptyTitle>
                        <EmptyDescription>
                          Søg efter et produkt ovenfor for at tilføje det til
                          indkøbet.
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {lines.map((line, index) => {
                        const usedUnits = new Set(
                          lines
                            .filter(
                              (other) =>
                                other.key !== line.key &&
                                other.productId === line.productId,
                            )
                            .map((other) => other.unitId),
                        );
                        const unitItems = line.units.map((unit) => ({
                          value: unit.id,
                          label: unit.name,
                        }));
                        return (
                          <Fragment key={line.key}>
                            {index > 0 ? <Separator /> : null}
                            <div className="flex flex-col gap-3">
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-3">
                                  <Avatar className="size-10 shrink-0">
                                    <AvatarImage
                                      src={line.imageUrl ?? undefined}
                                      alt=""
                                    />
                                    <AvatarFallback>
                                      <PackageOpenIcon className="size-5" />
                                    </AvatarFallback>
                                  </Avatar>
                                  <div className="min-w-0 font-medium break-words">
                                    {line.productName}
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-lg"
                                  className="size-11 shrink-0"
                                  disabled={busy}
                                  aria-label={`Fjern ${line.productName}`}
                                  onClick={() => removeLine(line.key)}
                                >
                                  <Trash2Icon />
                                </Button>
                              </div>

                              <div className="grid gap-3 sm:grid-cols-3">
                                <Field>
                                  <FieldLabel htmlFor={`${line.key}-unit`}>
                                    Enhed
                                  </FieldLabel>
                                  <Select
                                    items={unitItems}
                                    value={line.unitId}
                                    disabled={busy || line.units.length < 2}
                                    onValueChange={(value) => {
                                      if (!value) return;
                                      const unitId = value as Id<"units">;
                                      if (usedUnits.has(unitId)) return;
                                      updateLine(line.key, { unitId });
                                    }}
                                  >
                                    <SelectTrigger
                                      id={`${line.key}-unit`}
                                      className="h-11! w-full"
                                    >
                                      <SelectValue placeholder="Vælg enhed" />
                                    </SelectTrigger>
                                    <SelectContent alignItemWithTrigger={false}>
                                      <SelectGroup>
                                        {line.units.map((unit) => (
                                          <SelectItem
                                            key={unit.id}
                                            value={unit.id}
                                            disabled={usedUnits.has(unit.id)}
                                          >
                                            {unit.name}
                                          </SelectItem>
                                        ))}
                                      </SelectGroup>
                                    </SelectContent>
                                  </Select>
                                </Field>

                                <Field data-invalid={Boolean(errors[line.key])}>
                                  <FieldLabel htmlFor={`${line.key}-quantity`}>
                                    Mængde
                                  </FieldLabel>
                                  <QuantityInput
                                    id={`${line.key}-quantity`}
                                    label={`Mængde for ${line.productName}`}
                                    value={line.quantity}
                                    min={0}
                                    disabled={busy}
                                    invalid={Boolean(errors[line.key])}
                                    onValueChange={(quantity) => {
                                      updateLine(line.key, { quantity });
                                      clearError(line.key);
                                    }}
                                  />
                                  <FieldError>{errors[line.key]}</FieldError>
                                </Field>

                                <Field
                                  data-invalid={Boolean(
                                    errors[`${line.key}-price`],
                                  )}
                                >
                                  <FieldLabel htmlFor={`${line.key}-price`}>
                                    Pris (valgfri)
                                  </FieldLabel>
                                  <Input
                                    id={`${line.key}-price`}
                                    value={line.priceInput}
                                    inputMode="decimal"
                                    placeholder={`0,00 ${currency}`}
                                    className="h-11"
                                    disabled={busy}
                                    aria-invalid={Boolean(
                                      errors[`${line.key}-price`],
                                    )}
                                    onChange={(event) => {
                                      updateLine(line.key, {
                                        priceInput: event.target.value,
                                      });
                                      clearError(`${line.key}-price`);
                                      if (!totalManuallyEdited) {
                                        clearError("totalPrice");
                                      }
                                    }}
                                  />
                                  <FieldError>
                                    {errors[`${line.key}-price`]}
                                  </FieldError>
                                </Field>
                              </div>
                            </div>
                          </Fragment>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              </div>
            </CardContent>
          </Card>

          {!canPlace ? (
            <Alert>
              <AlertTitle>Skrivebeskyttet adgang</AlertTitle>
              <AlertDescription>
                Du mangler adgang til at registrere bestillinger og
                supermarkedsindkøb.
              </AlertDescription>
            </Alert>
          ) : null}
        </main>
      </div>

      <AppBottomBar>
        <div className="mx-auto flex w-full max-w-(--container-page) flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {navigation ? (
            <div className="min-w-0" inert={busy}>
              {navigation}
            </div>
          ) : null}
          <div className="flex flex-col gap-2 sm:ml-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
            <p className="font-medium">
              {lines.length} {lines.length === 1 ? "produkt" : "produkter"}
              {parsedTotalMinor !== null && parsedTotalMinor > 0
                ? ` · ${formatExpenseAmount(parsedTotalMinor, currency)}`
                : ""}
            </p>
            <Button
              size="lg"
              className="h-12 flex-1 sm:flex-none"
              disabled={!canPlace || loadingProducts || busy}
              onClick={review}
            >
              {submitting ? <Spinner data-icon="inline-start" /> : null}
              Registrér indkøb
            </Button>
          </div>
        </div>
      </AppBottomBar>

      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!submittingRef.current) setConfirming(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Registrér supermarkedsindkøb?</AlertDialogTitle>
            <AlertDialogDescription>
              {lines.length} {lines.length === 1 ? "produkt" : "produkter"}
              {storeName.trim() ? ` fra ${storeName.trim()}` : " fra supermarked"}
              {parsedTotalMinor !== null
                ? ` til ${formatExpenseAmount(parsedTotalMinor, currency)}`
                : ""}
              {" ("}
              {dateFormatter.format(parseDateKey(purchasedAt))}
              {")."}
              {photo ? " Kvittering vedhæftet." : " Ingen kvittering vedhæftet."}
              {countEnabled && addToStock
                ? " Varerne lægges til lagerbeholdningen."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>Annullér</AlertDialogCancel>
            <AlertDialogAction
              disabled={submitting}
              onClick={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {submitting ? <Spinner data-icon="inline-start" /> : null}
              Registrér indkøb
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
