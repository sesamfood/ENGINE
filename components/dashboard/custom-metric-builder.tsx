"use client";

import { useIntegrations } from "@/integrations/use-integrations";
import { metricSourceAvailable } from "@/integrations/dashboard";

import { useEffect, useMemo, useState } from "react";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAccess } from "@/components/app-shell";
import type { FeatureId } from "@/lib/features";
import { ProductCategoryCombobox } from "@/components/catalog/product-category-combobox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSet,
  FieldLegend,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  customMetricVisualizations,
  dashboardDatasets,
  ratioMetricVisualizations,
  type DashboardDataset,
} from "@/lib/dashboard/datasets";
import { visualizationLabels } from "@/lib/dashboard/registry";
import { visualizationRegistry } from "@/lib/dashboard/visualizations";
import { getUserErrorMessage } from "@/lib/user-errors";
import type {
  CustomMetricDatasetId,
  CustomMetricFilter,
  CustomMetricQuerySpec,
  CustomMetricSpec,
  DashboardRange,
  DashboardScope,
  MetricResult,
  VisualizationId,
} from "@/lib/dashboard/types";
import type { DataGranularity } from "@/lib/auth-permissions";

const NO_VALUE = "__none__";
const filterOperators = [
  { value: "in", label: "Er lig med" },
  { value: "notIn", label: "Er ikke lig med" },
] as const;

type FilterDraft = {
  field: string;
  op: CustomMetricFilter["op"];
  values: string;
};

type QueryDraft = {
  dataset: CustomMetricDatasetId;
  measure: string;
  filters: FilterDraft[];
};

type ProductFilterMode = "all" | CustomMetricFilter["op"];
type ProductOption = {
  value: string;
  label: string;
  categoryIds: string[];
};
type ProductCategory = {
  id: string;
  name: string;
  parentCategoryId: string | null;
  path: string;
  depth: number;
};
type BuilderDraft = {
  name: string;
  description: string;
  kind: "single" | "ratio";
  numerator: QueryDraft;
  denominator: QueryDraft;
  dimension: string;
  productFilterMode: ProductFilterMode;
  productFilterValues: string[];
  productNameTerms: string[];
  bucket: "day" | "week" | "month";
  limit: string;
};

import type { CustomMetricDefinition } from "./custom-metric-definition";

type CustomMetricBuilderProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: DashboardScope;
  range: DashboardRange;
  now: number;
  granularity?: DataGranularity;
  metric?: CustomMetricDefinition | null;
  initialVisualization?: VisualizationId;
  mode?: "dashboard" | "library" | "widget";
  onSaved?: (metricId: Id<"customMetrics">) => void | Promise<void>;
};

function queryFromSpec(query: CustomMetricQuerySpec): QueryDraft {
  return {
    dataset: query.dataset,
    measure: query.measure,
    filters: query.filters.map((filter) => ({
      field: filter.field,
      op: filter.op,
      values: filter.values.join(", "),
    })),
  };
}

function defaultQuery(dataset: CustomMetricDatasetId): QueryDraft {
  const definition = dashboardDatasets[dataset];
  return {
    dataset,
    measure: definition.measures[0]?.id ?? "",
    filters: [],
  };
}

function initialDraft(metric?: CustomMetricDefinition | null): BuilderDraft {
  if (!metric) {
    return {
      name: "",
      description: "",
      kind: "single" as const,
      numerator: defaultQuery("waste"),
      denominator: defaultQuery("waste"),
      dimension: "",
      productFilterMode: "all",
      productFilterValues: [],
      productNameTerms: [],
      bucket: "day" as const,
      limit: "10",
    };
  }
  const spec = metric.spec;
  return {
    name: metric.name,
    description: metric.description ?? "",
    kind: spec.kind,
    numerator: queryFromSpec(
      spec.kind === "single" ? spec.query : spec.numerator,
    ),
    denominator: queryFromSpec(
      spec.kind === "single" ? spec.query : spec.denominator,
    ),
    dimension: spec.dimension ?? "",
    productFilterMode: spec.dimensionFilter?.op ?? "all",
    productFilterValues: spec.dimensionFilter?.values ?? [],
    productNameTerms: spec.dimensionFilter?.namePatterns ?? [],
    bucket: spec.bucket,
    limit: String(spec.limit ?? 10),
  };
}

function parseValues(value: string) {
  return [
    ...new Set(
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

function toQuerySpec(query: QueryDraft): CustomMetricQuerySpec {
  return {
    dataset: query.dataset,
    measure: query.measure,
    filters: query.filters.map((filter) => ({
      field: filter.field,
      op: filter.op,
      values: parseValues(filter.values),
    })),
  };
}

function selectValue(value: string) {
  return value || NO_VALUE;
}

function withoutNone(value: string) {
  return value === NO_VALUE ? "" : value;
}

function RegistrySelect({
  id,
  label,
  value,
  options,
  placeholder,
  help,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  placeholder?: string;
  help?: string;
  onChange: (value: string) => void;
}) {
  const items = [
    ...(placeholder ? [{ value: NO_VALUE, label: placeholder }] : []),
    ...options,
  ];
  return (
    <Field>
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {help ? <HelpTooltip label={label} content={help} /> : null}
      </div>
      <Select
        items={items}
        value={selectValue(value)}
        onValueChange={(next) => onChange(withoutNone(next ?? NO_VALUE))}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

function datasetOptions(integrations: ReturnType<typeof useIntegrations>, disabledFeatures: readonly FeatureId[]) {
  return (Object.values(dashboardDatasets) as DashboardDataset[]).filter((dataset) => metricSourceAvailable(dataset.source, integrations) && (!dataset.feature || !disabledFeatures.includes(dataset.feature))).map(
    (dataset) => ({
      value: dataset.id,
      label: dataset.label,
    }),
  );
}

function dimensionOptions(
  numerator: QueryDraft,
  denominator: QueryDraft,
  kind: "single" | "ratio",
  granularity?: DataGranularity,
) {
  const first = dashboardDatasets[numerator.dataset].dimensions.filter(
    (dimension) => granularity !== "anonymous" || !dimension.anonymous,
  );
  if (kind === "single")
    return first.map(({ id, label }) => ({ value: id, label }));
  const secondIds = new Set(
    dashboardDatasets[denominator.dataset].dimensions
      .filter(
        (dimension) => granularity !== "anonymous" || !dimension.anonymous,
      )
      .map((dimension) => dimension.id),
  );
  return first
    .filter((dimension) => secondIds.has(dimension.id))
    .map(({ id, label }) => ({ value: id, label }));
}

function queryValidation(query: QueryDraft, label: string) {
  const definition = dashboardDatasets[query.dataset];
  if (
    !query.measure ||
    !definition.measures.some((measure) => measure.id === query.measure)
  ) {
    return `${label}: vælg et mål`;
  }
  for (const filter of query.filters) {
    if (!definition.filters.some((field) => field.id === filter.field)) {
      return `${label}: vælg et gyldigt filterfelt`;
    }
    if (!parseValues(filter.values).length) {
      return `${label}: angiv mindst én filterværdi`;
    }
  }
  return null;
}

const MAX_VISIBLE_SUGGESTIONS = 8;

function FilterValueSuggestions({
  query,
  field,
  value,
  scope,
  range,
  now,
  onChange,
}: {
  query: QueryDraft;
  field: string;
  value: string;
  scope: DashboardScope;
  range: DashboardRange;
  now: number;
  onChange: (value: string) => void;
}) {
  const convex = useConvex();
  const [options, setOptions] = useState<{ value: string; label: string }[]>(
    [],
  );
  const { dataset, measure } = query;

  useEffect(() => {
    if (!field) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void convex
        .query(api.customMetrics.listFilterValues, {
          spec: {
            kind: "single",
            query: { dataset, measure, filters: [] },
            bucket: "day",
          },
          field,
          scope,
          range,
          now,
        })
        .then((result) => {
          if (active) setOptions(result);
        })
        // Suggestions are optional; the field still accepts typed values.
        .catch(() => {
          if (active) setOptions([]);
        });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [convex, dataset, field, measure, now, range, scope]);

  const parts = value.split(",");
  const typed = parts.at(-1)?.trim().toLocaleLowerCase("da") ?? "";
  const chosen = new Set(
    parts.slice(0, -1).map((part) => part.trim().toLocaleLowerCase("da")),
  );
  const visible = options
    .filter(
      (option) =>
        !option.value.includes(",") &&
        !chosen.has(option.value.toLocaleLowerCase("da")) &&
        option.value.toLocaleLowerCase("da") !== typed &&
        (!typed || option.label.toLocaleLowerCase("da").includes(typed)),
    )
    .slice(0, MAX_VISIBLE_SUGGESTIONS);
  if (!visible.length) return null;

  function choose(option: string) {
    const kept = parts
      .slice(0, -1)
      .map((part) => part.trim())
      .filter(Boolean);
    onChange([...kept, option].join(", ") + ", ");
  }

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Forslag">
      {visible.map((option) => (
        <Button
          key={option.value}
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 max-w-full"
          onClick={() => choose(option.value)}
        >
          <span className="truncate">{option.label}</span>
        </Button>
      ))}
    </div>
  );
}

function ProductFilterField({
  mode,
  values,
  nameTerms,
  nameFilterError,
  products,
  categories,
  topProductValues,
  loading,
  truncated,
  onModeChange,
  onValuesChange,
  onNameTermsChange,
}: {
  mode: ProductFilterMode;
  values: string[];
  nameTerms: string[];
  nameFilterError: string | null;
  products: ProductOption[];
  categories: ProductCategory[];
  topProductValues: string[];
  loading: boolean;
  truncated: boolean;
  onModeChange: (mode: ProductFilterMode) => void;
  onValuesChange: (values: string[]) => void;
  onNameTermsChange: (nameTerms: string[]) => void;
}) {
  return (
    <FieldSet appearance="compact">
      <FieldLegend variant="label">Produktvalg</FieldLegend>
      <Field>
        <FieldLabel id="custom-metric-product-filter-mode">
          Produkter i målingen
        </FieldLabel>
        <ToggleGroup
          className="max-w-full flex-wrap"
          value={[mode]}
          onValueChange={(nextValues) => {
            const next = nextValues[0];
            if (next === "all" || next === "in" || next === "notIn") {
              onModeChange(next);
            }
          }}
          aria-labelledby="custom-metric-product-filter-mode"
          variant="outline"
          size="lg"
        >
          <ToggleGroupItem value="all">Alle</ToggleGroupItem>
          <ToggleGroupItem value="in">Kun valgte</ToggleGroupItem>
          <ToggleGroupItem value="notIn">Alle undtagen valgte</ToggleGroupItem>
        </ToggleGroup>
      </Field>
      {mode !== "all" ? (
        <Field
          data-invalid={
            Boolean(nameFilterError) ||
            (values.length === 0 && nameTerms.length === 0)
          }
        >
          <div className="flex items-center gap-1">
            <FieldLabel>Vælg produkter</FieldLabel>
            <HelpTooltip
              label="Produktvalg"
              content={'Skriv tekst i søgefeltet, og vælg f.eks. Navn indeholder "Chicken". Navnefiltre gælder også nye produkter. Store og små bogstaver behandles ens. * behandles som almindelig tekst. Du kan vælge højst 50 navnefiltre på 200 tegn hver.'}
            />
          </div>
          {loading ? (
            <Skeleton className="h-11 w-full" />
          ) : (
            <ProductCategoryCombobox
              categories={categories}
              products={products}
              values={values}
              onValuesChange={onValuesChange}
              nameFilter={{
                values: nameTerms,
                onValuesChange: onNameTermsChange,
              }}
              topProductValues={topProductValues}
              ariaLabel="Vælg produkter til målingen"
            />
          )}
          {truncated ? (
            <FieldDescription>
              Produktlisten er afkortet, fordi målingen indeholder mange poster.
            </FieldDescription>
          ) : null}
          {nameFilterError ? (
            <FieldDescription>{nameFilterError}</FieldDescription>
          ) : null}
        </Field>
      ) : null}
    </FieldSet>
  );
}

function Preview({
  result,
  loading,
  error,
  visualization,
}: {
  result: MetricResult | null;
  loading: boolean;
  error: string | null;
  visualization: VisualizationId;
}) {
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Forhåndsvisningen kunne ikke indlæses</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (!result) return <Skeleton className="h-56 w-full" />;
  const Visualization = visualizationRegistry[visualization];
  return (
    <div className="h-56 rounded-lg border bg-card p-4" aria-busy={loading}>
      <Visualization result={result} />
      {loading ? (
        <span className="sr-only" role="status">
          Opdaterer forhåndsvisning
        </span>
      ) : null}
    </div>
  );
}

export function CustomMetricBuilder({
  open,
  onOpenChange,
  scope,
  range,
  now,
  granularity,
  metric,
  initialVisualization = "kpi",
  mode = "dashboard",
  onSaved,
}: CustomMetricBuilderProps) {
  const access = useAccess();
  const effectiveGranularity = granularity ?? access?.granularity;
  const convex = useConvex();
  const createMetric = useMutation(api.customMetrics.create);
  const integrations = useIntegrations();
  const updateMetric = useMutation(api.customMetrics.update);
  const [draft, setDraft] = useState(() => initialDraft(metric));
  const [selectedVisualization, setSelectedVisualization] =
    useState(initialVisualization);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<MetricResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [productOptions, setProductOptions] = useState<
    FunctionReturnType<typeof api.customMetrics.listProductOptions> | undefined
  >();
  const [productOptionsLoading, setProductOptionsLoading] = useState(false);

  const numeratorDefinition = dashboardDatasets[draft.numerator.dataset];
  const denominatorDefinition = dashboardDatasets[draft.denominator.dataset];
  const datasetsAvailable = metricSourceAvailable(numeratorDefinition.source, integrations)
    && (draft.kind !== "ratio" || metricSourceAvailable(denominatorDefinition.source, integrations));
  const previewVisualizations = (
    draft.kind === "ratio"
      ? ratioMetricVisualizations
      : customMetricVisualizations
  ).filter(
    (value) =>
      Boolean(draft.dimension) ||
      (value !== "donut" && value !== "list" && value !== "table"),
  );
  const previewVisualization = previewVisualizations.includes(
    selectedVisualization,
  )
    ? selectedVisualization
    : "kpi";
  const productNameTerms = draft.productNameTerms;
  const productNameFilterError =
    productNameTerms.length > 50
      ? "Angiv højst 50 navnefiltre"
      : productNameTerms.some((term) => term.length > 200)
        ? "Hvert navnefilter må højst være 200 tegn"
        : null;
  const dimensions = useMemo(
    () =>
      dimensionOptions(
        draft.numerator,
        draft.denominator,
        draft.kind,
        effectiveGranularity,
      ),
    [draft.denominator, draft.kind, draft.numerator, effectiveGranularity],
  );
  const baseSpec = useMemo<CustomMetricSpec | null>(() => {
    const numeratorError = queryValidation(
      draft.numerator,
      draft.kind === "ratio" ? "Tæller" : "Måling",
    );
    const denominatorError =
      draft.kind === "ratio"
        ? queryValidation(draft.denominator, "Nævner")
        : null;
    const limit = Number(draft.limit);
    if (
      numeratorError ||
      denominatorError ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50 ||
      (draft.dimension &&
        !dimensions.some((option) => option.value === draft.dimension))
    ) {
      return null;
    }
    const base = {
      dimension: draft.dimension || undefined,
      bucket: draft.bucket,
      limit,
    } as const;
    if (draft.kind === "single") {
      return { kind: "single", query: toQuerySpec(draft.numerator), ...base };
    }
    return {
      kind: "ratio",
      numerator: toQuerySpec(draft.numerator),
      denominator: toQuerySpec(draft.denominator),
      ...base,
    };
  }, [
    dimensions,
    draft.bucket,
    draft.denominator,
    draft.dimension,
    draft.kind,
    draft.limit,
    draft.numerator,
  ]);
  const loadProductOptions =
    open &&
    baseSpec?.dimension === "product" &&
    draft.productFilterMode !== "all";
  const productCategories = useQuery(
    api.catalog.listCategoryOptions,
    loadProductOptions ? {} : "skip",
  );
  const spec = useMemo<CustomMetricSpec | null>(() => {
    if (!baseSpec) return null;
    if (draft.dimension !== "product" || draft.productFilterMode === "all") {
      return baseSpec;
    }
    if (
      productNameFilterError ||
      (draft.productFilterValues.length === 0 && productNameTerms.length === 0)
    ) {
      return null;
    }
    return {
      ...baseSpec,
      dimensionFilter: {
        op: draft.productFilterMode,
        values: draft.productFilterValues,
        ...(productNameTerms.length
          ? { namePatterns: productNameTerms }
          : {}),
      },
    };
  }, [
    baseSpec,
    draft.dimension,
    draft.productFilterMode,
    draft.productFilterValues,
    productNameFilterError,
    productNameTerms,
  ]);

  const localValidationError = !draft.name.trim()
    ? "Giv målingen et navn"
    : draft.name.trim().length > 100
      ? "Navnet må højst være 100 tegn"
      : (queryValidation(
          draft.numerator,
          draft.kind === "ratio" ? "Tæller" : "Måling",
        ) ??
        (draft.kind === "ratio"
          ? queryValidation(draft.denominator, "Nævner")
          : null) ??
        (draft.dimension === "product" && draft.productFilterMode !== "all"
          ? productNameFilterError ??
            (draft.productFilterValues.length === 0 &&
            productNameTerms.length === 0
              ? "Vælg mindst ét produkt eller navnefilter"
              : null)
          : null) ??
        (!spec ? "Kontrollér målingens felter og grænse" : null));

  useEffect(() => {
    if (!loadProductOptions || !baseSpec) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setProductOptions(undefined);
      setProductOptionsLoading(true);
      void convex
        .query(api.customMetrics.listProductOptions, {
          spec: baseSpec,
          scope,
          range,
          now,
        })
        .then((result) => {
          if (!active) return;
          setProductOptions(result);
          setProductOptionsLoading(false);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setProductOptions({
            products: [],
            topProductValues: [],
            truncated: false,
          });
          setProductOptionsLoading(false);
          toast.error(
            getUserErrorMessage(
              error,
              "Produktlisten kunne ikke indlæses. Prøv igen.",
            ),
          );
        });
    }, 450);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [baseSpec, convex, loadProductOptions, now, range, scope]);

  useEffect(() => {
    if (!open || !spec) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setPreviewLoading(true);
      setPreviewError(null);
      void convex
        .query(api.customMetrics.preview, {
          spec,
          // Metric results are shared by all compatible visualizations.
          visualization: "kpi",
          scope,
          range,
          now,
        })
        .then((result) => {
          if (!active) return;
          setPreview(result);
          setPreviewLoading(false);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setPreview(null);
          setPreviewError(
            getUserErrorMessage(
              error,
              "Forhåndsvisningen kunne ikke indlæses. Kontrollér målingen, og prøv igen.",
            ),
          );
          setPreviewLoading(false);
        });
    }, 450);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [convex, now, open, range, scope, spec]);

  function updateQuery(
    which: "numerator" | "denominator",
    next: Partial<QueryDraft>,
  ) {
    setDraft((current) => ({
      ...current,
      [which]: {
        ...current[which],
        ...next,
      },
    }));
  }

  function chooseDataset(which: "numerator" | "denominator", dataset: string) {
    if (!(dataset in dashboardDatasets)) return;
    const next = defaultQuery(dataset as CustomMetricDatasetId);
    updateQuery(which, next);
    setDraft((current) => {
      const nextDimensions = dimensionOptions(
        which === "numerator" ? next : current.numerator,
        which === "denominator" ? next : current.denominator,
        current.kind,
        effectiveGranularity,
      );
      return nextDimensions.some((option) => option.value === current.dimension)
        ? current
        : {
            ...current,
            dimension: "",
            productFilterMode: "all",
            productFilterValues: [],
            productNameTerms: [],
          };
    });
  }

  function addFilter(which: "numerator" | "denominator") {
    const query = draft[which];
    const firstField = dashboardDatasets[query.dataset].filters[0]?.id ?? "";
    updateQuery(which, {
      filters: [...query.filters, { field: firstField, op: "in", values: "" }],
    });
  }

  function updateFilter(
    which: "numerator" | "denominator",
    index: number,
    patch: Partial<FilterDraft>,
  ) {
    const query = draft[which];
    updateQuery(which, {
      filters: query.filters.map((filter, filterIndex) =>
        filterIndex === index ? { ...filter, ...patch } : filter,
      ),
    });
  }

  function removeFilter(which: "numerator" | "denominator", index: number) {
    const query = draft[which];
    updateQuery(which, {
      filters: query.filters.filter((_, filterIndex) => filterIndex !== index),
    });
  }

  async function save() {
    if (!datasetsAvailable) return;
    if (!spec || localValidationError) {
      toast.error(localValidationError ?? "Kontrollér målingens felter");
      return;
    }
    setSaving(true);
    try {
      const id = metric
        ? await updateMetric({
            metricId: metric.id,
            name: draft.name,
            description: draft.description || undefined,
            spec,
            expectedUpdatedAt: metric.updatedAt,
          }).then(() => metric.id)
        : await createMetric({
            name: draft.name,
            description: draft.description || undefined,
            spec,
          });
      toast.success(metric ? "Målingen er opdateret" : "Målingen er oprettet");
      onOpenChange(false);
      await onSaved?.(id);
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Målingen kunne ikke gemmes. Prøv igen."),
      );
    } finally {
      setSaving(false);
    }
  }

  function renderQuery(
    which: "numerator" | "denominator",
    title: string,
    definition: DashboardDataset,
  ) {
    const query = draft[which];
    const fields = definition.filters;
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>
            Vælg kun felter fra datasættets registrerede muligheder.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="grid gap-4 md:grid-cols-2">
              <RegistrySelect
                id={`${which}-dataset`}
                label="Datasæt"
                value={query.dataset}
                options={datasetOptions(integrations, access?.disabledFeatures ?? [])}
                onChange={(value) => chooseDataset(which, value)}
              />
              <RegistrySelect
                id={`${which}-measure`}
                label="Mål"
                value={query.measure}
                options={definition.measures.map(({ id, label }) => ({
                  value: id,
                  label,
                }))}
                onChange={(value) => updateQuery(which, { measure: value })}
              />
            </div>
            {fields.length ? (
              <FieldSet appearance="compact">
                <FieldLegend variant="label">Filtre</FieldLegend>
                {!query.filters.length ? (
                  <FieldDescription>Ingen filtre valgt.</FieldDescription>
                ) : null}
                {query.filters.map((filter, index) => (
                  <FieldGroup
                    key={`${which}-filter-${index}`}
                    appearance="panel"
                    className="grid items-start md:grid-cols-(--grid-cols-metric-condition)"
                  >
                    <RegistrySelect
                      id={`${which}-filter-${index}-field`}
                      label="Felt"
                      value={filter.field}
                      options={fields.map(({ id, label }) => ({
                        value: id,
                        label,
                      }))}
                      onChange={(value) =>
                        updateFilter(which, index, { field: value })
                      }
                    />
                    <RegistrySelect
                      id={`${which}-filter-${index}-operator`}
                      label="Operator"
                      value={filter.op}
                      options={filterOperators}
                      onChange={(value) =>
                        updateFilter(which, index, {
                          op: value as FilterDraft["op"],
                        })
                      }
                    />
                    <Field>
                      <FieldLabel htmlFor={`${which}-filter-${index}-values`}>
                        Værdier
                      </FieldLabel>
                      <Input
                        id={`${which}-filter-${index}-values`}
                        value={filter.values}
                        placeholder="fx aktiv, manuel"
                        onChange={(event) =>
                          updateFilter(which, index, {
                            values: event.target.value,
                          })
                        }
                      />
                      <FilterValueSuggestions
                        query={query}
                        field={filter.field}
                        value={filter.values}
                        scope={scope}
                        range={range}
                        now={now}
                        onChange={(values) =>
                          updateFilter(which, index, { values })
                        }
                      />
                      <FieldDescription>
                        Flere værdier adskilles med komma. Tryk på et forslag
                        for at tilføje det.
                      </FieldDescription>
                    </Field>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-lg"
                      className="min-h-11 md:mt-7"
                      aria-label="Fjern filter"
                      onClick={() => removeFilter(which, index)}
                    >
                      <Trash2Icon />
                    </Button>
                  </FieldGroup>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 self-start"
                  onClick={() => addFilter(which)}
                >
                  <PlusIcon data-icon="inline-start" />
                  Tilføj filter
                </Button>
              </FieldSet>
            ) : null}
          </FieldGroup>
        </CardContent>
      </Card>
    );
  }

  return (
    <Dialog open={open && datasetsAvailable} onOpenChange={onOpenChange}>
      <DialogContent className="grid max-h-(--spacing-viewport-inset) min-h-0 grid-rows-(--grid-rows-panel) overflow-hidden sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>
            {metric ? "Redigér tilpasset måling" : "Opret tilpasset måling"}
          </DialogTitle>
          <DialogDescription>
            {metric
              ? "Redigér de delte data. Ændringerne gælder alle widgets, der bruger målingen."
              : "Opret en måling ud fra organisationens tilgængelige datasæt. Vælg visualisering og størrelse bagefter."}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto p-1">
          <form
            id="custom-metric-builder-form"
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <Card>
              <CardHeader>
                <CardTitle>Grundoplysninger</CardTitle>
                <CardDescription>
                  Navnet vises i widgetlisten og i organisationens
                  målingsbibliotek.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <div className="grid gap-4 md:grid-cols-2">
                    <Field data-invalid={!draft.name.trim()}>
                      <FieldLabel htmlFor="custom-metric-name">Navn</FieldLabel>
                      <Input
                        id="custom-metric-name"
                        value={draft.name}
                        maxLength={100}
                        aria-invalid={!draft.name.trim()}
                        placeholder="fx Waste pr. lokation"
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            name: event.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="custom-metric-description">
                        Beskrivelse
                      </FieldLabel>
                      <Textarea
                        id="custom-metric-description"
                        value={draft.description}
                        maxLength={500}
                        placeholder="Forklar kort, hvad målingen viser"
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            description: event.target.value,
                          }))
                        }
                      />
                    </Field>
                  </div>
                  <Field>
                    <FieldLabel htmlFor="custom-metric-kind">Type</FieldLabel>
                    <ToggleGroup
                      id="custom-metric-kind"
                      value={[draft.kind]}
                      onValueChange={(value) => {
                        const nextKind = value[0] as
                          "single" | "ratio" | undefined;
                        if (!nextKind) return;
                        setDraft((current) => ({
                          ...current,
                          kind: nextKind,
                          dimension: "",
                          productFilterMode: "all",
                          productFilterValues: [],
                          productNameTerms: [],
                        }));
                      }}
                      aria-label="Målingstype"
                      variant="outline"
                    >
                      <ToggleGroupItem value="single">
                        Enkeltmåling
                      </ToggleGroupItem>
                      <ToggleGroupItem value="ratio">Forhold</ToggleGroupItem>
                    </ToggleGroup>
                  </Field>
                </FieldGroup>
              </CardContent>
            </Card>

            {renderQuery(
              "numerator",
              draft.kind === "ratio" ? "Tæller" : "Måling",
              numeratorDefinition,
            )}
            {draft.kind === "ratio"
              ? renderQuery("denominator", "Nævner", denominatorDefinition)
              : null}

            <Card>
              <CardHeader>
                <CardTitle>Datagruppering</CardTitle>
                <CardDescription>
                  Widgettens visualisering og størrelse vælges bagefter.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <FieldGroup appearance="standard" className="grid md:grid-cols-3">
                    <RegistrySelect
                      id="custom-metric-dimension"
                      label="Dimension"
                      value={draft.dimension}
                      options={dimensions}
                      placeholder="Ingen dimension"
                      help="Opdel målingen i grupper, for eksempel efter lokation, produkt eller rolle."
                      onChange={(value) =>
                        setDraft((current) => ({
                          ...current,
                          dimension: value,
                          ...(value === "product"
                            ? {}
                            : {
                                productFilterMode: "all",
                                productFilterValues: [],
                                productNameTerms: [],
                              }),
                        }))
                      }
                    />
                    <RegistrySelect
                      id="custom-metric-bucket"
                      label="Tidsopdeling"
                      value={draft.bucket}
                      options={[
                        { value: "day", label: "Dag" },
                        { value: "week", label: "Uge" },
                        { value: "month", label: "Måned" },
                      ]}
                      help="Bestem om datapunkterne samles pr. dag, uge eller måned."
                      onChange={(value) =>
                        setDraft((current) => ({
                          ...current,
                          bucket: value as "day" | "week" | "month",
                        }))
                      }
                    />
                    <Field>
                      <div className="flex items-center gap-1">
                        <FieldLabel htmlFor="custom-metric-limit">
                          Grænse
                        </FieldLabel>
                        <HelpTooltip
                          label="Grænse"
                          content="Vis kun de største grupper. Resten samles under Andre."
                        />
                      </div>
                      <Input
                        id="custom-metric-limit"
                        type="number"
                        min={1}
                        max={50}
                        step={1}
                        value={draft.limit}
                        aria-describedby="custom-metric-limit-description"
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            limit: event.target.value,
                          }))
                        }
                      />
                      <FieldDescription id="custom-metric-limit-description">
                        Top 1–50 grupper.
                      </FieldDescription>
                    </Field>
                  </FieldGroup>
                  {draft.dimension === "product" ? (
                    <ProductFilterField
                      mode={draft.productFilterMode}
                      values={draft.productFilterValues}
                      nameTerms={draft.productNameTerms}
                      nameFilterError={productNameFilterError}
                      products={productOptions?.products ?? []}
                      categories={productCategories ?? []}
                      topProductValues={productOptions?.topProductValues ?? []}
                      loading={
                        loadProductOptions &&
                        (productOptionsLoading ||
                          productOptions === undefined ||
                          productCategories === undefined)
                      }
                      truncated={productOptions?.truncated ?? false}
                      onModeChange={(productFilterMode) =>
                        setDraft((current) => ({
                          ...current,
                          productFilterMode,
                        }))
                      }
                      onValuesChange={(productFilterValues) =>
                        setDraft((current) => ({
                          ...current,
                          productFilterValues,
                        }))
                      }
                      onNameTermsChange={(productNameTerms) =>
                        setDraft((current) => ({
                          ...current,
                          productNameTerms,
                        }))
                      }
                    />
                  ) : null}
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Forhåndsvisning</CardTitle>
                <CardDescription>
                  Opdateres automatisk kort efter en ændring i målingen.
                </CardDescription>
              </CardHeader>
              <CardContent appearance="stacked" className="flex flex-col">
                <FieldGroup className="max-w-xs">
                  <RegistrySelect
                    id="custom-metric-preview-visualization"
                    label="Visualisering"
                    value={previewVisualization}
                    options={previewVisualizations.map((value) => ({
                      value,
                      label: visualizationLabels[value],
                    }))}
                    onChange={(value) => {
                      const next = previewVisualizations.find(
                        (option) => option === value,
                      );
                      if (next) setSelectedVisualization(next);
                    }}
                  />
                </FieldGroup>
                <Preview
                  result={preview}
                  loading={previewLoading}
                  error={previewError}
                  visualization={previewVisualization}
                />
              </CardContent>
              {effectiveGranularity === "anonymous" ? (
                <CardFooter>
                  <p className="text-sm text-muted-foreground">
                    Persondimensioner er skjult for din adgangsgrad.
                  </p>
                </CardFooter>
              ) : null}
            </Card>
          </form>
        </div>
        <DialogFooter className="flex-col items-stretch sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-destructive sm:max-w-md" role="status">
            {localValidationError ?? ""}
          </p>
          <div className="flex gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Annullér
            </Button>
            <Button
              type="submit"
              form="custom-metric-builder-form"
              disabled={saving || Boolean(localValidationError)}
            >
              {metric || mode === "widget"
                ? "Gem ændringer"
                : mode === "dashboard"
                  ? "Gem og fortsæt"
                  : "Gem måling"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
