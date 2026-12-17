"use client";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  CheckIcon,
  ChevronsDownIcon,
  PackageOpenIcon,
  PlusIcon,
  RotateCcwIcon,
  RulerIcon,
  SearchIcon,
  StoreIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { usePermission } from "@/components/app-shell";
import { ProductCardMedia } from "@/components/catalog/product-card-media";
import {
  ForecastSettingsFields,
  forecastSettingsDraft,
  parseForecastSettings,
  type ForecastSettingsDraft,
} from "@/components/ordering/forecast-settings-fields";
import { SettingsSwitchField } from "@/components/organization/settings-switch-field";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { FormCardSkeleton } from "@/components/page-skeletons";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useCompleteCatalog } from "@/hooks/use-complete-catalog";
import { authClient } from "@/lib/auth-client";
import {
  DEFAULT_BUFFER_PERCENT,
  DEFAULT_COVERAGE_DAYS,
} from "@/lib/ordering-forecast";
import {
  MAX_PREP_DAY_CHOICES,
  PREP_DAY_CHOICES,
  DEFAULT_ORDER_DEADLINE_MINUTE,
  planWeekdays,
  validPrepDayChoices,
} from "@/lib/prep-days";
import { minuteValue, timeValue } from "@/lib/date";
import { getUserErrorMessage } from "@/lib/user-errors";

const weekdays = [
  { day: 1, label: "Man" },
  { day: 2, label: "Tir" },
  { day: 3, label: "Ons" },
  { day: 4, label: "Tor" },
  { day: 5, label: "Fre" },
  { day: 6, label: "Lør" },
  { day: 0, label: "Søn" },
];

function WeekdayField({
  label,
  help,
  value,
  onChange,
  disabled,
  error,
}: {
  label: string;
  help: string;
  value: number[];
  onChange: (days: number[]) => void;
  disabled: boolean;
  error?: string;
}) {
  return (
    <FieldSet data-disabled={disabled} data-invalid={Boolean(error)}>
      <div className="flex items-center gap-1">
        <FieldLegend variant="label">{label}</FieldLegend>
        <HelpTooltip label={label} content={help} />
      </div>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
        {weekdays.map(({ day, label }) => (
          <label
            key={day}
            className="flex min-h-11 items-center gap-2 rounded-md border px-2 text-sm"
          >
            <Checkbox
              checked={value.includes(day)}
              disabled={disabled}
              aria-invalid={Boolean(error)}
              onCheckedChange={(checked) =>
                onChange(
                  checked
                    ? [...value, day]
                    : value.filter((item) => item !== day),
                )
              }
            />
            {label}
          </label>
        ))}
      </div>
      {error ? <FieldError>{error}</FieldError> : null}
    </FieldSet>
  );
}

type Settings = FunctionReturnType<typeof api.internalOrders.getSettings>;
type Categories = FunctionReturnType<typeof api.catalog.listCategoryOptions>;
type Units = FunctionReturnType<typeof api.catalog.listUnits>;
type Products = NonNullable<
  ReturnType<
    typeof useCompleteCatalog<typeof api.catalog.listActiveProductsPage>
  >
>;

export function InternalOrderSettings() {
  const { data: session } = authClient.useSession();
  return (
    <SettingsContent
      key={`${session?.session.activeOrganizationId}:${session?.user.id}`}
    />
  );
}

function SettingsContent() {
  const canManage = usePermission("organization.settings");
  const settings = useQuery(
    api.internalOrders.getSettings,
    canManage ? {} : "skip",
  );
  const categories = useQuery(
    api.catalog.listCategoryOptions,
    canManage ? {} : "skip",
  );
  const units = useQuery(api.catalog.listUnits, canManage ? {} : "skip");
  const products = useCompleteCatalog(
    api.catalog.listActiveProductsPage,
    canManage ? {} : "skip",
  );
  // Locations added here but not saved yet.
  const [added, setAdded] = useState<Id<"locations">[]>([]);
  const [toAdd, setToAdd] = useState<string | null>(null);

  if (!canManage) return null;
  if (!settings || !categories || !units || !products) {
    return <FormCardSkeleton className="max-w-3xl" />;
  }

  const savedIds = new Set(settings.suppliers.map((item) => item.locationId));
  const supplierIds = [
    ...settings.suppliers.map((item) => item.locationId),
    ...added.filter((id) => !savedIds.has(id)),
  ];
  const locationName = (id: Id<"locations">) =>
    settings.locations.find((location) => location.id === id)?.name ??
    "Ukendt lokation";
  const addable = settings.locations.filter(
    (location) => !supplierIds.includes(location.id),
  );

  return (
    <section
      aria-labelledby="internal-suppliers-title"
      className="flex max-w-3xl flex-col gap-4"
    >
      <div className="flex items-center gap-1">
        <h2 id="internal-suppliers-title" className="text-xl font-semibold">
          Interne leverandører
        </h2>
        <HelpTooltip
          label="interne leverandører"
          content="Lokationer kan bestille hos en intern leverandør under Bestilling. Den leverende lokation opretter en transfer ud fra bestillingen under Transfer → Bestillinger, og modtageren registrerer den under Varemodtagelse."
        />
      </div>
      {supplierIds.length === 0 ? (
        <Empty appearance="outlined">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <StoreIcon />
            </EmptyMedia>
            <EmptyTitle>Ingen interne leverandører</EmptyTitle>
            <EmptyDescription>
              Tilføj en lokation, som andre lokationer kan bestille hos.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        supplierIds.map((locationId) => (
          <SupplierCard
            key={locationId}
            locationId={locationId}
            name={locationName(locationId)}
            settings={settings}
            categories={categories}
            units={units}
            products={products}
            onRemoved={() =>
              setAdded((current) => current.filter((id) => id !== locationId))
            }
          />
        ))
      )}
      {addable.length ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field className="sm:max-w-72">
            <FieldLabel htmlFor="internal-supplier-add">
              Tilføj intern leverandør
            </FieldLabel>
            <Select
              items={addable.map((location) => ({
                value: location.id,
                label: location.name,
              }))}
              value={toAdd}
              onValueChange={(value) => setToAdd(value)}
            >
              <SelectTrigger
                id="internal-supplier-add"
                className="h-11! w-full"
              >
                <SelectValue placeholder="Vælg lokation" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {addable.map((location) => (
                    <SelectItem key={location.id} value={location.id}>
                      {location.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Button
            size="lg"
            variant="outline"
            className="min-h-11"
            disabled={!toAdd}
            onClick={() => {
              const location = addable.find((item) => item.id === toAdd);
              if (!location) return;
              setAdded((current) => [...current, location.id]);
              setToAdd(null);
            }}
          >
            <PlusIcon data-icon="inline-start" />
            Tilføj
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function SupplierCard({
  locationId,
  name,
  settings,
  categories,
  units,
  products,
  onRemoved,
}: {
  locationId: Id<"locations">;
  name: string;
  settings: Settings;
  categories: Categories;
  units: Units;
  products: Products;
  onRemoved: () => void;
}) {
  const saved = settings.suppliers.find(
    (item) => item.locationId === locationId,
  );
  const saveSupplier = useMutation(api.internalOrders.saveSupplier);
  const removeSupplier = useMutation(api.internalOrders.removeSupplier);
  const [activeDraft, setActiveDraft] = useState<boolean | null>(null);
  const [allDraft, setAllDraft] = useState<boolean | null>(null);
  const [orderingDraft, setOrderingDraft] = useState<Set<string> | null>(null);
  const [productDraft, setProductDraft] = useState<Set<string> | null>(null);
  const [unitDraft, setUnitDraft] = useState<Set<string> | null>(null);
  const [collapsedDraft, setCollapsedDraft] = useState<Set<string> | null>(
    null,
  );
  const [overrideDraft, setOverrideDraft] = useState<Map<
    string,
    boolean
  > | null>(null);
  const [windowDraft, setWindowDraft] = useState<number[] | null>(null);
  const [deadlineDraft, setDeadlineDraft] = useState<string | null>(null);
  const [prepDraft, setPrepDraft] = useState<number[] | null>(null);
  const [deliveryDraft, setDeliveryDraft] = useState<number[] | null>(null);
  const [extraDraft, setExtraDraft] = useState<boolean | null>(null);
  const [choicesDraft, setChoicesDraft] = useState<string | null>(null);
  const [forecastDraft, setForecastDraft] =
    useState<ForecastSettingsDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const active = activeDraft ?? saved?.active ?? true;
  const allLocations = allDraft ?? saved?.allLocations ?? true;
  const orderingIds =
    orderingDraft ?? new Set<string>(saved?.orderingLocationIds);
  const productIds = productDraft ?? new Set<string>(saved?.productIds);
  const disabledUnitIds = unitDraft ?? new Set<string>(saved?.disabledUnitIds);
  const collapsedCategoryIds =
    collapsedDraft ?? new Set<string>(saved?.collapsedCategoryIds);
  // Keys are `${productId}:${unitId}`; values say whether the unit is enabled.
  const unitOverrides =
    overrideDraft ??
    new Map(
      saved?.unitOverrides.map((item) => [
        `${item.productId}:${item.unitId}`,
        item.enabled,
      ]),
    );
  const orderWindows = windowDraft ?? saved?.orderWindowWeekdays ?? [];
  const deadlineInput =
    deadlineDraft ??
    timeValue(saved?.orderDeadlineMinute ?? DEFAULT_ORDER_DEADLINE_MINUTE);
  const orderDeadlineMinute = minuteValue(deadlineInput);
  const defaults = planWeekdays();
  const prepWeekdays =
    prepDraft ?? saved?.prepWeekdays ?? defaults.prepWeekdays;
  const deliveryWeekdays =
    deliveryDraft ?? saved?.deliveryWeekdays ?? defaults.deliveryWeekdays;
  const validPlanDays = prepWeekdays.length > 0 && deliveryWeekdays.length > 0;
  const allowExtraOrders = extraDraft ?? saved?.allowExtraOrders ?? true;
  const choicesInput =
    choicesDraft ?? String(saved?.planDayChoices ?? PREP_DAY_CHOICES);
  const planDayChoices = Number(choicesInput);
  const validChoices =
    choicesInput.trim() !== "" && validPrepDayChoices(planDayChoices);
  const forecastInput =
    forecastDraft ??
    forecastSettingsDraft(
      saved ?? {
        coverageDays: DEFAULT_COVERAGE_DAYS,
        bufferPercent: DEFAULT_BUFFER_PERCENT,
      },
    );
  const forecast = parseForecastSettings(forecastInput);
  const changed =
    !saved ||
    activeDraft !== null ||
    allDraft !== null ||
    orderingDraft !== null ||
    productDraft !== null ||
    unitDraft !== null ||
    collapsedDraft !== null ||
    overrideDraft !== null ||
    windowDraft !== null ||
    deadlineDraft !== null ||
    prepDraft !== null ||
    deliveryDraft !== null ||
    extraDraft !== null ||
    choicesDraft !== null ||
    forecastDraft !== null;
  const others = settings.locations.filter(
    (location) => location.id !== locationId,
  );
  const availableProducts = new Set<string>(
    products.map((product) => product.id),
  );

  async function save() {
    if (
      !forecast ||
      !validChoices ||
      !validPlanDays ||
      orderDeadlineMinute === null
    ) return;
    setBusy(true);
    try {
      await saveSupplier({
        locationId,
        ...forecast,
        active,
        allLocations,
        orderingLocationIds: [...orderingIds] as Id<"locations">[],
        // Archived Products drop out on save.
        productIds: [...productIds].filter((id) =>
          availableProducts.has(id),
        ) as Id<"products">[],
        // Deleted categories drop out on save.
        collapsedCategoryIds: categories
          .filter((category) => collapsedCategoryIds.has(category.id))
          .map((category) => category.id),
        // Deleted units drop out on save.
        disabledUnitIds: units
          .filter((unit) => disabledUnitIds.has(unit.id))
          .map((unit) => unit.id),
        // Overrides equal to the supplier-wide choice are dropped; those of
        // unselected Produkter drop out on the server.
        unitOverrides: [...unitOverrides].flatMap(([key, enabled]) => {
          const [productId, unitId] = key.split(":");
          return enabled === disabledUnitIds.has(unitId)
            ? [
                {
                  productId: productId as Id<"products">,
                  unitId: unitId as Id<"units">,
                  enabled,
                },
              ]
            : [];
        }),
        orderWindowWeekdays: orderWindows,
        orderDeadlineMinute,
        prepWeekdays,
        deliveryWeekdays,
        allowExtraOrders,
        planDayChoices,
      });
      setActiveDraft(null);
      setWindowDraft(null);
      setDeadlineDraft(null);
      setPrepDraft(null);
      setDeliveryDraft(null);
      setExtraDraft(null);
      setChoicesDraft(null);
      setAllDraft(null);
      setOrderingDraft(null);
      setProductDraft(null);
      setUnitDraft(null);
      setCollapsedDraft(null);
      setOverrideDraft(null);
      setForecastDraft(null);
      toast.success(`${name} er gemt`);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Lokationen kunne ikke gemmes"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      if (saved) await removeSupplier({ locationId });
      onRemoved();
      if (saved) toast.success(`${name} er fjernet som leverende lokation`);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Lokationen kunne ikke fjernes"));
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{name}</CardTitle>
        <CardAction>
          <Field orientation="horizontal">
            <FieldLabel htmlFor={`internal-${locationId}-active`}>
              Aktiv
            </FieldLabel>
            <Switch
              id={`internal-${locationId}-active`}
              checked={active}
              onCheckedChange={setActiveDraft}
              disabled={busy}
            />
          </Field>
        </CardAction>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <SettingsSwitchField
            id={`internal-${locationId}-all`}
            label="Alle lokationer kan bestille"
            checked={allLocations}
            onCheckedChange={setAllDraft}
            disabled={busy}
          />
          {allLocations ? null : (
            <FieldSet data-disabled={busy}>
              <FieldLegend variant="label">Kan bestilles af</FieldLegend>
              {others.length ? (
                <div className="grid gap-x-4 sm:grid-cols-2">
                  {others.map((location) => {
                    const id = `internal-${locationId}-${location.id}`;
                    return (
                      <Field key={location.id} orientation="horizontal">
                        <Checkbox
                          id={id}
                          checked={orderingIds.has(location.id)}
                          disabled={busy}
                          onCheckedChange={(checked) => {
                            const next = new Set(orderingIds);
                            if (checked) next.add(location.id);
                            else next.delete(location.id);
                            setOrderingDraft(next);
                          }}
                        />
                        <FieldLabel htmlFor={id} className="min-h-11">
                          {location.name}
                        </FieldLabel>
                      </Field>
                    );
                  })}
                </div>
              ) : (
                <FieldDescription>
                  Opret flere lokationer for at bestille internt.
                </FieldDescription>
              )}
            </FieldSet>
          )}
          <Field data-disabled={busy}>
            <div className="flex items-center gap-1">
              <FieldLabel>Produkter</FieldLabel>
              <HelpTooltip
                label="Produkter"
                content="Vælg de produkter, lokationerne kan bestille. Under Enheder på et produkt kan du afvige fra bestillingsenhederne for netop det produkt."
              />
            </div>
            <ProductPicker
              name={name}
              categories={categories}
              units={units}
              products={products}
              selected={productIds}
              onSelectedChange={setProductDraft}
              disabledUnitIds={disabledUnitIds}
              unitOverrides={unitOverrides}
              onUnitOverridesChange={setOverrideDraft}
              disabled={busy}
            />
          </Field>
          <Field data-disabled={busy}>
            <div className="flex items-center gap-1">
              <FieldLabel>Bestillingsenheder</FieldLabel>
              <HelpTooltip
                label="Bestillingsenheder"
                content="Gælder alle produkter hos leverandøren. Under Enheder på et produkt kan du tilpasse enhederne for netop det produkt. Et produkt uden en valgt enhed kan ikke bestilles."
              />
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    className="min-h-11 w-fit"
                    disabled={busy}
                  />
                }
              >
                <RulerIcon data-icon="inline-start" />
                Vælg enheder
                <Badge variant="secondary">
                  {units.filter((unit) => !disabledUnitIds.has(unit.id)).length}
                  /{units.length}
                </Badge>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="min-w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Kan bestilles i</DropdownMenuLabel>
                  {units.map((unit) => (
                    <DropdownMenuCheckboxItem
                      key={unit.id}
                      className="min-h-11"
                      closeOnClick={false}
                      checked={!disabledUnitIds.has(unit.id)}
                      onCheckedChange={(checked) => {
                        const next = new Set(disabledUnitIds);
                        if (checked) next.delete(unit.id);
                        else next.add(unit.id);
                        setUnitDraft(next);
                      }}
                    >
                      {unit.name}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Field>
          <Field data-disabled={busy}>
            <div className="flex items-center gap-1">
              <FieldLabel>Vis nederst og foldet sammen</FieldLabel>
              <HelpTooltip
                label="Vis nederst og foldet sammen"
                content="Produkter i disse kategorier og deres underkategorier vises nederst på bestillingen i en lukket sektion pr. kategori. Brug det til produkter, der ikke bestilles hver gang, fx emballage."
              />
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    className="min-h-11 w-fit"
                    disabled={busy}
                  />
                }
              >
                <ChevronsDownIcon data-icon="inline-start" />
                Vælg kategorier
                <Badge variant="secondary">
                  {
                    categories.filter((category) =>
                      collapsedCategoryIds.has(category.id),
                    ).length
                  }
                </Badge>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="min-w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Foldet sammen</DropdownMenuLabel>
                  {categories.map((category) => (
                    <DropdownMenuCheckboxItem
                      key={category.id}
                      className="min-h-11"
                      closeOnClick={false}
                      checked={collapsedCategoryIds.has(category.id)}
                      onCheckedChange={(checked) => {
                        const next = new Set(collapsedCategoryIds);
                        if (checked) next.add(category.id);
                        else next.delete(category.id);
                        setCollapsedDraft(next);
                      }}
                    >
                      {category.path}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Field>
          <WeekdayField
            label="Bestillingsvinduer"
            help="Bestillinger fra et vindue leveres på den første leveringsdag fra og med dagen efter vinduet. Ekstra bestillinger kommer ikke med."
            value={orderWindows}
            onChange={setWindowDraft}
            disabled={busy}
          />
          {orderWindows.length || orderDeadlineMinute === null ? (
            <Field
              data-invalid={orderDeadlineMinute === null}
              data-disabled={busy}
            >
              <div className="flex items-center gap-1">
                <FieldLabel htmlFor={`internal-${locationId}-deadline`}>
                  Bestillingsfrist
                </FieldLabel>
                <HelpTooltip
                  label="Bestillingsfrist"
                  content="Klokkeslættet på vinduets dag, altså aftenen før prepdagen. Derefter kan lokationerne kun bestille til en senere levering. Afgivne bestillinger kan stadig redigeres."
                />
              </div>
              <Input
                id={`internal-${locationId}-deadline`}
                type="time"
                className="h-11 sm:max-w-40"
                value={deadlineInput}
                disabled={busy}
                aria-invalid={orderDeadlineMinute === null}
                onChange={(event) => setDeadlineDraft(event.target.value)}
              />
              {orderDeadlineMinute === null ? (
                <FieldError>Vælg et klokkeslæt.</FieldError>
              ) : null}
            </Field>
          ) : null}
          {orderWindows.length || !validPlanDays ? (
            <>
              <WeekdayField
                label="Prepdage"
                help="De dage, Prepplanen viser. Hver prepdag viser det, der skal laves til den næste levering."
                value={prepWeekdays}
                onChange={setPrepDraft}
                disabled={busy}
                error={
                  prepWeekdays.length ? undefined : "Vælg mindst én prepdag."
                }
              />
              <WeekdayField
                label="Leveringsdage"
                help="De dage, siden Levering viser."
                value={deliveryWeekdays}
                onChange={setDeliveryDraft}
                disabled={busy}
                error={
                  deliveryWeekdays.length
                    ? undefined
                    : "Vælg mindst én leveringsdag."
                }
              />
            </>
          ) : null}
          {orderWindows.length ? (
            <Field data-invalid={!validChoices} data-disabled={busy}>
              <div className="flex items-center gap-1">
                <FieldLabel htmlFor={`internal-${locationId}-choices`}>
                  Bestillingsdage frem
                </FieldLabel>
                <HelpTooltip
                  label="Bestillingsdage frem"
                  content={`Hvor mange kommende leveringer lokationerne kan vælge imellem, når de bestiller. Vælg 1 til ${MAX_PREP_DAY_CHOICES}.`}
                />
              </div>
              <Input
                id={`internal-${locationId}-choices`}
                type="number"
                min={1}
                max={MAX_PREP_DAY_CHOICES}
                step={1}
                className="h-11 sm:max-w-40"
                value={choicesInput}
                disabled={busy}
                aria-invalid={!validChoices}
                onChange={(event) => setChoicesDraft(event.target.value)}
              />
            </Field>
          ) : null}
          {orderWindows.length ? (
            <SettingsSwitchField
              id={`internal-${locationId}-extra`}
              label="Tillad ekstra bestillinger"
              description="Lokationer kan bestille uden for Prepplanen ved at vælge Ingen som intern levering."
              checked={allowExtraOrders}
              onCheckedChange={setExtraDraft}
              disabled={busy}
            />
          ) : null}
          <ForecastSettingsFields
            id={`internal-${locationId}-forecast`}
            value={forecastInput}
            onChange={setForecastDraft}
            disabled={busy}
            windowCoverage={orderWindows.length > 0}
          />
        </FieldGroup>
      </CardContent>
      <CardFooter appearance="compact" className="justify-end">
        <AlertDialog>
          <AlertDialogTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={busy}
              />
            }
          >
            Fjern
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Fjern {name}?</AlertDialogTitle>
              <AlertDialogDescription>
                Lokationen kan ikke længere vælges under Bestilling. Åbne
                bestillinger vises stadig under Transfer.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Annullér</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => void remove()}
              >
                Fjern
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Button
          size="lg"
          disabled={
            !changed ||
            !forecast ||
            !validChoices ||
            !validPlanDays ||
            orderDeadlineMinute === null ||
            busy
          }
          onClick={() => void save()}
        >
          {busy ? <Spinner data-icon="inline-start" /> : null}
          Gem
        </Button>
      </CardFooter>
    </Card>
  );
}

function ProductPicker({
  name,
  categories,
  units,
  products,
  selected,
  onSelectedChange,
  disabledUnitIds,
  unitOverrides,
  onUnitOverridesChange,
  disabled,
}: {
  name: string;
  categories: Categories;
  units: Units;
  products: Products;
  selected: Set<string>;
  onSelectedChange: (selected: Set<string>) => void;
  disabledUnitIds: Set<string>;
  // Keys are `${productId}:${unitId}`; values say whether the unit is enabled.
  unitOverrides: Map<string, boolean>;
  onUnitOverridesChange: (overrides: Map<string, boolean>) => void;
  disabled: boolean;
}) {
  const unitEnabled = (key: string, unitId: string) =>
    unitOverrides.get(key) ?? !disabledUnitIds.has(unitId);
  const unitNames = new Map(units.map((unit) => [unit.id, unit.name]));
  // The default unit is not in product.units.
  const unitOptions = (product: Products[number]) => [
    {
      id: product.defaultUnitId,
      name: unitNames.get(product.defaultUnitId) ?? "",
    },
    ...product.units.filter((unit) => unit.id !== product.defaultUnitId),
  ];
  const disabledCount = products.reduce(
    (count, product) =>
      selected.has(product.id)
        ? count +
          unitOptions(product).filter(
            (unit) => !unitEnabled(`${product.id}:${unit.id}`, unit.id),
          ).length
        : count,
    0,
  );
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const selectedCount = products.filter((product) =>
    selected.has(product.id),
  ).length;
  const categoryIds = useMemo(() => {
    if (!categoryId) return null;
    // The chosen category and all of its subcategories.
    const ids = new Set([categoryId]);
    for (const category of categories) {
      if (category.parentCategoryId && ids.has(category.parentCategoryId)) {
        ids.add(category.id);
      }
    }
    return ids;
  }, [categories, categoryId]);
  const query = search.trim().toLocaleLowerCase("da");
  const visible = products.filter(
    (product) =>
      (!query || product.name.toLocaleLowerCase("da").includes(query)) &&
      (!categoryIds ||
        product.categories.some((category) => categoryIds.has(category.id))),
  );
  const allVisibleSelected =
    visible.length > 0 && visible.every((product) => selected.has(product.id));

  function toggle(ids: string[], select: boolean) {
    const next = new Set(selected);
    for (const id of ids) {
      if (select) next.add(id);
      else next.delete(id);
    }
    onSelectedChange(next);
  }

  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="min-h-11 w-fit"
            disabled={disabled}
          />
        }
      >
        <PackageOpenIcon data-icon="inline-start" />
        Vælg produkter
        <Badge variant="secondary">{selectedCount} valgt</Badge>
        {disabledCount ? (
          <Badge variant="secondary">{disabledCount} enheder fravalgt</Badge>
        ) : null}
      </DialogTrigger>
      <DialogContent className="grid max-h-(--spacing-viewport-inset) min-h-0 grid-rows-(--grid-rows-panel) overflow-hidden sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Produkter hos {name}</DialogTitle>
          <DialogDescription>
            Tryk på et produkt for at vælge eller fravælge det. Under Enheder
            kan du afvige fra bestillingsenhederne for et valgt produkt.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <InputGroup className="h-11 sm:flex-1">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Søg efter produkt"
                aria-label="Søg efter produkt"
              />
            </InputGroup>
            <Select
              items={[
                { value: null, label: "Alle kategorier" },
                ...categories.map((category) => ({
                  value: category.id,
                  label: category.path,
                })),
              ]}
              value={categoryId}
              onValueChange={setCategoryId}
            >
              <SelectTrigger
                className="h-11! w-full sm:w-64"
                aria-label="Kategori"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={null}>Alle kategorier</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      {category.path}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="min-h-11"
              disabled={!visible.length}
              onClick={() =>
                toggle(
                  visible.map((product) => product.id),
                  !allVisibleSelected,
                )
              }
            >
              {allVisibleSelected ? "Fravælg viste" : "Vælg viste"}
            </Button>
          </div>
          <div className="min-h-0 overflow-y-auto p-1">
            {visible.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {visible.map((product) => {
                  const checked = selected.has(product.id);
                  const options = unitOptions(product);
                  return (
                    <Card
                      key={product.id}
                      appearance="product"
                      highlight={checked ? "selection" : undefined}
                      className="relative h-full"
                    >
                      <button
                        type="button"
                        aria-pressed={checked}
                        className="flex flex-col rounded-xl text-left outline-none focus-visible:ring-3 focus-visible:ring-ring"
                        onClick={() => toggle([product.id], !checked)}
                      >
                        <ProductCardMedia
                          imageUrl={product.imageUrl}
                          alt=""
                          sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 20vw"
                        />
                        {checked ? (
                          <span className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <CheckIcon className="size-4" aria-hidden="true" />
                          </span>
                        ) : null}
                        <CardHeader appearance="product">
                          <CardTitle appearance="truncate">
                            {product.name}
                          </CardTitle>
                          <CardDescription appearance="truncate">
                            {product.categories
                              .map((category) => category.name)
                              .join(" · ")}
                          </CardDescription>
                        </CardHeader>
                      </button>
                      {checked ? (
                        <CardContent appearance="product">
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="lg"
                                  className="min-h-11 w-full"
                                  aria-label={`Vælg enheder for ${product.name}`}
                                />
                              }
                            >
                              <RulerIcon data-icon="inline-start" />
                              Enheder
                              <Badge variant="secondary">
                                {
                                  options.filter((unit) =>
                                    unitEnabled(
                                      `${product.id}:${unit.id}`,
                                      unit.id,
                                    ),
                                  ).length
                                }
                                /{options.length}
                              </Badge>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent className="min-w-56">
                              <DropdownMenuGroup>
                                <DropdownMenuLabel>
                                  Kan bestilles i
                                </DropdownMenuLabel>
                                {options.map((unit) => {
                                  const key = `${product.id}:${unit.id}`;
                                  return (
                                    <DropdownMenuCheckboxItem
                                      key={unit.id}
                                      className="min-h-11"
                                      closeOnClick={false}
                                      checked={unitEnabled(key, unit.id)}
                                      onCheckedChange={(on) => {
                                        const next = new Map(unitOverrides);
                                        if (on === !disabledUnitIds.has(unit.id))
                                          next.delete(key);
                                        else next.set(key, on);
                                        onUnitOverridesChange(next);
                                      }}
                                    >
                                      {unit.name}
                                    </DropdownMenuCheckboxItem>
                                  );
                                })}
                              </DropdownMenuGroup>
                              {options.some((unit) =>
                                unitOverrides.has(`${product.id}:${unit.id}`),
                              ) ? (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    className="min-h-11"
                                    closeOnClick={false}
                                    onClick={() => {
                                      const next = new Map(unitOverrides);
                                      for (const unit of options) {
                                        next.delete(`${product.id}:${unit.id}`);
                                      }
                                      onUnitOverridesChange(next);
                                    }}
                                  >
                                    <RotateCcwIcon />
                                    Brug bestillingsenhederne
                                  </DropdownMenuItem>
                                </>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </CardContent>
                      ) : null}
                    </Card>
                  );
                })}
              </div>
            ) : (
              <Empty appearance="outlined">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <PackageOpenIcon />
                  </EmptyMedia>
                  <EmptyTitle>Ingen produkter fundet</EmptyTitle>
                  <EmptyDescription>
                    Prøv en anden søgning eller kategori.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-sm text-muted-foreground" role="status">
            {selectedCount} Produkter valgt
            {disabledCount ? ` · ${disabledCount} enheder fravalgt` : ""}
          </span>
          <DialogClose render={<Button type="button" size="lg" />}>
            Færdig
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
