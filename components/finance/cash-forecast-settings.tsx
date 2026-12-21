"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { useAction, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ArrowLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useAccess, usePermission } from "@/components/app-shell";
import { CreatableCombobox } from "@/components/catalog/creatable-combobox";
import { OrganizationAuthGate } from "@/components/catalog/organization-auth-gate";
import { DatePicker } from "@/components/date-picker";
import { SettingsSwitchField } from "@/components/organization/settings-switch-field";
import { FormCardSkeleton } from "@/components/page-skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import type { CashItem, PayoutRule, PayoutSchedule, PayrollRule, PurchaseRule } from "@/convex/lib/cashForecastValidators";
import { useActiveOrganization } from "@/lib/active-organization";
import { WOLT_SALES } from "@/lib/cash-forecast";
import { getUserErrorMessage } from "@/lib/user-errors";
import { amountInput, formatDate, parseAmount, useMoney } from "./amounts";

type Data = FunctionReturnType<typeof api.cashForecast.getSettings>;
type Changes = FunctionArgs<typeof api.cashForecast.saveSettings>["changes"];
type Save = (changes: Changes, message: string) => Promise<boolean>;
type Supplier = FunctionReturnType<typeof api.cashForecast.listSuppliers>[number];
type Suppliers = { list: Supplier[]; loading: boolean; error: string | null };
type Option = { value: string; label: string };
type LocationId = Data["options"]["locations"][number]["id"];

const ALL_LOCATIONS = "all";
const weekdays: Option[] = ["Søndag", "Mandag", "Tirsdag", "Onsdag", "Torsdag", "Fredag", "Lørdag"].map((label, day) => ({ value: String(day), label }));
const weekdaysFromMonday = [...weekdays.slice(1), weekdays[0]];
const months: Option[] = [
  { value: "same", label: "Samme måned" },
  { value: "next", label: "Måneden efter" },
];

const paymentTypeName = (type: string) => type === WOLT_SALES ? "Wolt (integration)" : type || "Uden betalingstype";
const decimal = (value: number) => value.toLocaleString("da-DK", { maximumFractionDigits: 4, useGrouping: false });

function parseDecimal(value: string) {
  return /^\d+([.,]\d+)?$/.test(value.trim()) ? Number(value.trim().replace(",", ".")) : null;
}

function parseWhole(value: string) {
  return /^\d+$/.test(value.trim()) ? Number(value.trim()) : null;
}

function describeSchedule(schedule: PayoutSchedule) {
  switch (schedule.type) {
    case "none": return "Udbetales ikke til banken";
    case "daily": return `${schedule.bankingDays} ${schedule.bankingDays === 1 ? "bankdag" : "bankdage"} efter salget`;
    case "weekly": return `Ugen slutter ${weekdays[schedule.periodEndWeekday].label.toLowerCase()}, udbetales ${weekdays[schedule.payoutWeekday].label.toLowerCase()}`;
    case "semiMonthly": return `To gange om måneden, ${schedule.delayDays} ${schedule.delayDays === 1 ? "dag" : "dage"} efter perioden`;
  }
}

function withItem<T extends { id: string }>(rows: T[], row: T) {
  return rows.some((entry) => entry.id === row.id) ? rows.map((entry) => entry.id === row.id ? row : entry) : [...rows, row];
}

function TextField({ label, help, value, onValueChange, inputMode = "decimal", placeholder }: {
  label: string; help?: string; value: string; onValueChange: (value: string) => void; inputMode?: "decimal" | "numeric" | "text"; placeholder?: string;
}) {
  const id = useId();
  return (
    <Field>
      <div className="flex min-h-11 items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {help ? <HelpTooltip label={label.toLowerCase()} content={help} /> : null}
      </div>
      <Input id={id} className="h-11" autoComplete="off" inputMode={inputMode} placeholder={placeholder} value={value} onChange={(event) => onValueChange(event.target.value)} />
    </Field>
  );
}

function SelectField({ label, help, value, options, onValueChange }: {
  label: string; help?: string; value: string; options: Option[]; onValueChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <div className="flex min-h-11 items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {help ? <HelpTooltip label={label.toLowerCase()} content={help} /> : null}
      </div>
      <Select items={options} value={value} onValueChange={(next) => { if (next !== null) onValueChange(next); }}>
        <SelectTrigger id={id} className="h-11! w-full"><SelectValue /></SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {options.map((option) => <SelectItem key={option.value} value={option.value} className="min-h-11">{option.label}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

function LocationField({ help, value, locations, onValueChange }: {
  help?: string; value: LocationId | null; locations: Data["options"]["locations"]; onValueChange: (value: LocationId | null) => void;
}) {
  const options = [{ value: ALL_LOCATIONS, label: "Alle lokationer" }, ...locations.map((location) => ({ value: location.id, label: location.name }))];
  if (value !== null && !locations.some((location) => location.id === value)) options.push({ value, label: "Slettet lokation" });
  return (
    <SelectField label="Lokation" help={help} value={value ?? ALL_LOCATIONS} options={options}
      onValueChange={(next) => onValueChange(next === ALL_LOCATIONS ? null : locations.find((location) => location.id === next)?.id ?? value)} />
  );
}

function SupplierField({ label, help, suppliers, value, onValueChange }: {
  label: string; help?: string; suppliers: Suppliers; value: Supplier | null; onValueChange: (value: Supplier | null) => void;
}) {
  const known = value && !suppliers.list.some((supplier) => supplier.id === value.id) ? [value, ...suppliers.list] : suppliers.list;
  return (
    <Field>
      <div className="flex min-h-11 items-center gap-1">
        <FieldLabel>{label}</FieldLabel>
        {help ? <HelpTooltip label={label.toLowerCase()} content={help} /> : null}
      </div>
      <CreatableCombobox ariaLabel={label} placeholder={suppliers.loading ? "Henter leverandører" : "Vælg leverandør"}
        options={known.map((supplier) => ({ value: supplier.id, label: supplier.name, searchText: supplier.id }))}
        value={value?.id ?? null}
        onValueChange={(id) => onValueChange(known.find((supplier) => supplier.id === id) ?? null)} />
      {suppliers.error ? <FieldError>{suppliers.error}</FieldError> : null}
    </Field>
  );
}

/** Dialog for one entry. `build` returns the changes to save, or a message about what is missing. */
function EditorDialog({ title, build, remove, save, message, onClose, children }: {
  title: string;
  build: () => Changes | string;
  remove?: { changes: Changes; description: string };
  save: Save;
  message: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function commit(changes: Changes, text: string) {
    setSaving(true);
    if (await save(changes, text)) onClose();
    else setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <form className="contents" onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const changes = build();
          if (typeof changes === "string") return setError(changes);
          setError(null);
          void commit(changes, message);
        }}>
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          <FieldGroup appearance="compact">{children}</FieldGroup>
          {error ? <FieldError>{error}</FieldError> : null}
          <DialogFooter>
            {remove ? <Button type="button" variant="destructive" className="sm:mr-auto" disabled={saving} onClick={() => setConfirming(true)}>Slet</Button> : null}
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Annullér</Button>
            <Button type="submit" disabled={saving}>{saving ? <Spinner data-icon="inline-start" /> : null}Gem</Button>
          </DialogFooter>
        </form>
        {remove ? (
          <AlertDialog open={confirming} onOpenChange={setConfirming}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Slet?</AlertDialogTitle>
                <AlertDialogDescription>{remove.description}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Annullér</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => { setConfirming(false); void commit(remove.changes, "Slettet"); }}>Slet</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ListCard({ title, description, help, addLabel, emptyText, rows, onAdd, onEdit, children }: {
  title: string;
  description: string;
  help?: string;
  addLabel: string;
  emptyText: string;
  rows: Array<{ id: string; title: string; detail: string; value?: string }>;
  onAdd: () => void;
  onEdit: (id: string) => void;
  children?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle appearance="compact" className="flex items-center">{title}{help ? <HelpTooltip label={title.toLowerCase()} content={help} /> : null}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction><Button variant="outline" aria-label={addLabel} onClick={onAdd}><PlusIcon data-icon="inline-start" />Tilføj</Button></CardAction>
      </CardHeader>
      <CardContent appearance="stacked">
        {rows.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {rows.map((row) => (
              <li key={row.id}>
                <Button variant="ghost" className="h-auto min-h-14 w-full justify-between whitespace-normal" onClick={() => onEdit(row.id)}>
                  <span className="flex min-w-0 flex-col items-start py-2 text-left">
                    <span className="wrap-anywhere">{row.title}</span>
                    <span className="text-sm font-normal text-muted-foreground wrap-anywhere">{row.detail}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 tabular-nums">{row.value}<ChevronRightIcon data-icon="inline-end" /></span>
                </Button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{emptyText}</p>}
        {children}
      </CardContent>
    </Card>
  );
}

function CreditCard({ data, save, bankBalance }: { data: Data; save: Save; bankBalance: ReactNode }) {
  const { settings } = data;
  const [draft, setDraft] = useState(settings.creditLimit === null ? "" : amountInput(settings.creditLimit));
  const [saving, setSaving] = useState(false);
  const id = useId();
  const parsed = draft.trim() === "" ? null : parseAmount(draft);
  const invalid = draft.trim() !== "" && (parsed === null || parsed < 0);

  async function submit(changes: Changes, message: string) {
    setSaving(true);
    await save(changes, message);
    setSaving(false);
  }

  return (
    <Card>
      <CardHeader><CardTitle>Saldo og kreditgrænse</CardTitle></CardHeader>
      <CardContent appearance="stacked">
        {bankBalance}
        <form onSubmit={(event) => { event.preventDefault(); if (!invalid) void submit({ creditLimit: parsed }, "Kreditgrænsen er gemt"); }}>
          <Field data-invalid={invalid}>
            <div className="flex items-center gap-1">
              <FieldLabel htmlFor={id}>Kreditgrænse ({data.currency})</FieldLabel>
              <HelpTooltip label="kreditgrænse" content="Hvor langt i minus banken tillader, at kontoen går. Skriv 0, hvis der ikke er en kassekredit." />
            </div>
            <div className="flex gap-2">
              <Input id={id} className="h-11 min-w-0 flex-1" inputMode="decimal" autoComplete="off" value={draft} disabled={saving} aria-invalid={invalid} onChange={(event) => setDraft(event.target.value)} />
              <Button type="submit" disabled={saving || invalid || parsed === settings.creditLimit}>Gem</Button>
            </div>
            {invalid ? <FieldError>Angiv et positivt beløb, for eksempel 500.000.</FieldError> : null}
          </Field>
        </form>
        <Separator />
        <SettingsSwitchField label="Medtag ubetalte kundefakturaer" checked={settings.includeCustomerInvoices} disabled={saving}
          help={{ label: "kundefakturaer", content: "Fakturaerne regnes betalt på forfaldsdagen. Forfaldne fakturaer er ikke med." }}
          onCheckedChange={(checked) => void submit({ includeCustomerInvoices: checked }, "Indstillingen er gemt")} />
      </CardContent>
    </Card>
  );
}

function WoltQuestion({ data, save }: { data: Data; save: Save }) {
  const saved = data.settings.woltPosPaymentTypes;
  const [answer, setAnswer] = useState<"no" | "yes" | null>(saved === null ? null : saved.length ? "yes" : "no");
  const [types, setTypes] = useState(saved ?? []);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const names = [...new Set([...data.options.paymentTypes.map((entry) => entry.paymentType), ...types])];
  return (
    <form className="flex flex-col gap-3" onSubmit={async (event) => {
      event.preventDefault();
      setSaving(true);
      await save({ woltPosPaymentTypes: answer === "yes" ? types : [] }, "Svaret om Wolt er gemt");
      setSaving(false);
    }}>
      <FieldSet appearance="padded">
        <FieldLegend variant="label">Slås Wolt-salg også ind i kassen?</FieldLegend>
        <FieldDescription>Svaret sikrer, at Wolt-salget kun tælles én gang pr. lokation.</FieldDescription>
        <RadioGroup value={answer} onValueChange={(value) => setAnswer(value as "no" | "yes")}>
          <Field orientation="horizontal" className="min-h-11"><RadioGroupItem id={`${id}-no`} value="no" /><FieldLabel htmlFor={`${id}-no`}>Nej, kun i Wolt-integrationen</FieldLabel></Field>
          <Field orientation="horizontal" className="min-h-11"><RadioGroupItem id={`${id}-yes`} value="yes" /><FieldLabel htmlFor={`${id}-yes`}>Ja, med en eller flere betalingstyper</FieldLabel></Field>
        </RadioGroup>
        {answer === "yes" ? <PaymentTypeChecks names={names} value={types} onValueChange={setTypes} /> : null}
        <Button type="submit" className="self-start" disabled={saving || answer === null || (answer === "yes" && !types.length)}>Gem svar</Button>
      </FieldSet>
    </form>
  );
}

function PaymentTypeChecks({ names, value, onValueChange }: { names: string[]; value: string[]; onValueChange: (value: string[]) => void }) {
  const id = useId();
  if (!names.length) return <p className="text-sm text-muted-foreground">Der er ingen betalingstyper med salg de seneste 28 dage.</p>;
  return (
    <div className="grid gap-x-4 sm:grid-cols-2">
      {names.map((name, index) => (
        <Field key={name} orientation="horizontal" className="min-h-11">
          <Checkbox id={`${id}-${index}`} checked={value.includes(name)}
            onCheckedChange={(checked) => onValueChange(checked ? [...value, name] : value.filter((entry) => entry !== name))} />
          <FieldLabel htmlFor={`${id}-${index}`} className="wrap-anywhere">{paymentTypeName(name)}</FieldLabel>
        </Field>
      ))}
    </div>
  );
}

function PayoutEditor({ data, rule, initialTypes, save, onClose }: { data: Data; rule: PayoutRule | null; initialTypes: string[]; save: Save; onClose: () => void }) {
  const { settings, options } = data;
  const schedule = rule?.schedule;
  const [name, setName] = useState(rule?.name ?? (initialTypes.length === 1 ? paymentTypeName(initialTypes[0]) : ""));
  const [types, setTypes] = useState(rule?.paymentTypes ?? initialTypes);
  const [locationId, setLocationId] = useState(rule?.locationId ?? null);
  const [kind, setKind] = useState<PayoutSchedule["type"]>(schedule?.type ?? "daily");
  const [bankingDays, setBankingDays] = useState(schedule?.type === "daily" ? String(schedule.bankingDays) : "");
  const [periodEnd, setPeriodEnd] = useState(schedule?.type === "weekly" ? String(schedule.periodEndWeekday) : "0");
  const [payoutDay, setPayoutDay] = useState(schedule?.type === "weekly" ? String(schedule.payoutWeekday) : "3");
  const [delayDays, setDelayDays] = useState(schedule?.type === "semiMonthly" ? String(schedule.delayDays) : "");
  const [withheld, setWithheld] = useState(rule ? decimal(rule.withheldPercent) : "");
  const names = [...new Set([...selectablePaymentTypes(data), ...types])];

  function build(): Changes | string {
    if (!name.trim()) return "Skriv et navn.";
    if (!types.length) return "Vælg mindst én betalingstype.";
    let next: PayoutSchedule;
    if (kind === "none") next = { type: "none" };
    else if (kind === "daily") {
      const days = parseWhole(bankingDays);
      if (days === null) return "Angiv antal bankdage som et helt tal.";
      next = { type: "daily", bankingDays: days };
    } else if (kind === "weekly") next = { type: "weekly", periodEndWeekday: Number(periodEnd), payoutWeekday: Number(payoutDay) };
    else {
      const days = parseWhole(delayDays);
      if (days === null) return "Angiv antal dage som et helt tal.";
      next = { type: "semiMonthly", delayDays: days };
    }
    const withheldPercent = kind === "none" ? 0 : parseDecimal(withheld);
    if (withheldPercent === null) return "Angiv, hvor stor en andel der tilbageholdes. Skriv 0, hvis hele beløbet udbetales.";
    return { payoutRules: withItem(settings.payoutRules, { id: rule?.id ?? crypto.randomUUID(), name: name.trim(), paymentTypes: types, locationId, schedule: next, withheldPercent }) };
  }

  return (
    <EditorDialog title={rule ? "Redigér udbetaling" : "Tilføj udbetaling"} build={build} save={save} message="Udbetalingen er gemt" onClose={onClose}
      remove={rule ? { changes: { payoutRules: settings.payoutRules.filter((entry) => entry.id !== rule.id) }, description: `${rule.name} slettes. Salget med betalingstyperne er derefter ikke med i prognosen.` } : undefined}>
      <TextField label="Navn" inputMode="text" value={name} onValueChange={setName} />
      <FieldSet appearance="dense">
        <FieldLegend variant="label">Betalingstyper</FieldLegend>
        <PaymentTypeChecks names={names} value={types} onValueChange={setTypes} />
      </FieldSet>
      <LocationField value={locationId} locations={options.locations} onValueChange={setLocationId} help="En regel for én lokation går forud for reglen for alle lokationer." />
      <SelectField label="Udbetales" value={kind} onValueChange={(value) => setKind(value as PayoutSchedule["type"])} options={[
        { value: "daily", label: "Et antal bankdage efter salget" },
        { value: "weekly", label: "Én gang om ugen" },
        { value: "semiMonthly", label: "To gange om måneden" },
        { value: "none", label: "Aldrig til banken (kontanter)" },
      ]} />
      {kind === "daily" ? <TextField label="Bankdage efter salget" inputMode="numeric" value={bankingDays} onValueChange={setBankingDays} /> : null}
      {kind === "weekly" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Ugens sidste salgsdag" value={periodEnd} options={weekdaysFromMonday} onValueChange={setPeriodEnd} />
          <SelectField label="Udbetalingsdag" value={payoutDay} options={weekdaysFromMonday} onValueChange={setPayoutDay} />
        </div>
      ) : null}
      {kind === "semiMonthly" ? <TextField label="Dage efter perioden" help="Perioderne slutter den 15. og den sidste dag i måneden." inputMode="numeric" value={delayDays} onValueChange={setDelayDays} /> : null}
      {kind !== "none" ? <TextField label="Tilbageholdt i procent" help="Gebyr, provision eller husleje, der trækkes fra, før pengene udbetales." value={withheld} onValueChange={setWithheld} /> : null}
    </EditorDialog>
  );
}

// Types flagged as Wolt follow the Wolt rule instead of their own.
function selectablePaymentTypes({ settings, options }: Data) {
  const flagged = settings.woltPosPaymentTypes ?? [];
  return [
    ...options.paymentTypes.map((entry) => entry.paymentType).filter((type) => !flagged.includes(type)),
    ...(options.hasWoltSales || flagged.length ? [WOLT_SALES] : []),
  ];
}

function typesWithoutRule(data: Data) {
  const { payoutRules } = data.settings;
  return selectablePaymentTypes(data).filter((type) => {
    const rules = payoutRules.filter((rule) => rule.paymentTypes.includes(type));
    if (rules.some((rule) => rule.locationId === null)) return false;
    const locationIds = data.options.paymentTypes.find((entry) => entry.paymentType === type)?.locationIds;
    return locationIds ? locationIds.some((id) => !rules.some((rule) => rule.locationId === id)) : !rules.length;
  });
}

function PayoutCard({ data, save }: { data: Data; save: Save }) {
  const [editing, setEditing] = useState<{ rule: PayoutRule | null; types: string[] } | null>(null);
  const { settings, options } = data;
  const locationName = (id: LocationId | null) => id === null ? "Alle lokationer" : options.locations.find((location) => location.id === id)?.name ?? "Slettet lokation";
  const missing = typesWithoutRule(data);
  return (
    <>
      <ListCard title="Udbetalinger fra salg" description="Hvornår salget når banken, og hvad der trækkes fra."
        addLabel="Tilføj udbetaling" emptyText="Ingen udbetalinger endnu. Salget er ikke med som indbetalinger."
        rows={settings.payoutRules.map((rule) => ({
          id: rule.id, title: rule.name, value: rule.withheldPercent ? `−${decimal(rule.withheldPercent)} %` : undefined,
          detail: `${locationName(rule.locationId)} · ${describeSchedule(rule.schedule)} · ${rule.paymentTypes.map(paymentTypeName).join(", ")}`,
        }))}
        onAdd={() => setEditing({ rule: null, types: [] })}
        onEdit={(id) => setEditing({ rule: settings.payoutRules.find((rule) => rule.id === id) ?? null, types: [] })}>
        {missing.length ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm">Betalingstyper med salg, men uden regel:</p>
            <div className="flex flex-wrap gap-2">
              {missing.map((type) => (
                <Button key={type} variant="outline" onClick={() => setEditing({ rule: null, types: [type] })}><PlusIcon data-icon="inline-start" />{paymentTypeName(type)}</Button>
              ))}
            </div>
          </div>
        ) : null}
        {options.hasWoltSales || settings.woltPosPaymentTypes?.length ? <WoltQuestion key={JSON.stringify(settings.woltPosPaymentTypes)} data={data} save={save} /> : null}
      </ListCard>
      {editing ? <PayoutEditor data={data} rule={editing.rule} initialTypes={editing.types} save={save} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function PurchaseEditor({ data, rule, suppliers, save, onClose }: { data: Data; rule: PurchaseRule | null; suppliers: Suppliers; save: Save; onClose: () => void }) {
  const { purchaseRules } = data.settings;
  const [supplier, setSupplier] = useState<Supplier | null>(rule ? { id: rule.supplierId, name: rule.supplierName } : null);
  const [percent, setPercent] = useState(rule ? decimal(rule.salesPercent) : "");
  const [term, setTerm] = useState(rule ? String(rule.paymentTermDays) : "");

  function build(): Changes | string {
    if (!supplier) return "Vælg en leverandør.";
    const salesPercent = parseDecimal(percent);
    const paymentTermDays = parseWhole(term);
    if (salesPercent === null) return "Angiv varekøbet som en andel af salget i procent.";
    if (paymentTermDays === null) return "Angiv betalingsfristen i hele dage.";
    return { purchaseRules: withItem(purchaseRules, { id: rule?.id ?? crypto.randomUUID(), supplierId: supplier.id, supplierName: supplier.name, salesPercent, paymentTermDays }) };
  }

  return (
    <EditorDialog title={rule ? "Redigér varekøb" : "Tilføj varekøb"} build={build} save={save} message="Varekøbet er gemt" onClose={onClose}
      remove={rule ? { changes: { purchaseRules: purchaseRules.filter((entry) => entry.id !== rule.id) }, description: `Skønnet for ${rule.supplierName} slettes.` } : undefined}>
      <SupplierField label="Leverandør" suppliers={suppliers} value={supplier} onValueChange={setSupplier} />
      <TextField label="Andel af salget i procent" help="Købet inkl. moms i forhold til det registrerede salg for alle lokationer." value={percent} onValueChange={setPercent} />
      <TextField label="Betalingsfrist i dage" help="Dage fra købet til betalingen." inputMode="numeric" value={term} onValueChange={setTerm} />
    </EditorDialog>
  );
}

function PurchaseCard({ data, suppliers, save }: { data: Data; suppliers: Suppliers; save: Save }) {
  const [editing, setEditing] = useState<{ rule: PurchaseRule | null } | null>(null);
  const { purchaseRules } = data.settings;
  return (
    <>
      <ListCard title="Varekøb" description="Skøn for køb, der ikke er faktureret endnu." addLabel="Tilføj varekøb" emptyText="Intet varekøb endnu. Kun modtagne fakturaer er med."
        help="Skønnet dækker kun dage efter leverandørens seneste bogførte faktura, så købet ikke tælles to gange."
        rows={purchaseRules.map((rule) => ({ id: rule.id, title: rule.supplierName, detail: `Betales ${rule.paymentTermDays} ${rule.paymentTermDays === 1 ? "dag" : "dage"} efter købet`, value: `${decimal(rule.salesPercent)} %` }))}
        onAdd={() => setEditing({ rule: null })} onEdit={(id) => setEditing({ rule: purchaseRules.find((rule) => rule.id === id) ?? null })} />
      {editing ? <PurchaseEditor data={data} rule={editing.rule} suppliers={suppliers} save={save} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function PayrollEditor({ data, save, onClose }: { data: Data; save: Save; onClose: () => void }) {
  const { payroll } = data.settings;
  const [start, setStart] = useState(String(payroll?.periodStartDay ?? data.options.workfeedPeriodStartDay ?? ""));
  const [added, setAdded] = useState(payroll ? decimal(payroll.addedPercent) : "");
  const [taxPercent, setTaxPercent] = useState(payroll ? decimal(payroll.tax.percent) : "");
  const [holidayPercent, setHolidayPercent] = useState(payroll ? decimal(payroll.holidayPay.percent) : "");
  const initial = (part: { day: number; nextMonth: boolean } | undefined) => ({ day: part ? String(part.day) : "", month: part?.nextMonth ? "next" : "same" });
  const [dates, setDates] = useState({ salary: initial(payroll?.salary), tax: initial(payroll?.tax), holidayPay: initial(payroll?.holidayPay) });

  function build(): Changes | string {
    const periodStartDay = parseWhole(start);
    const [addedPercent, tax, holidayPay] = [added, taxPercent, holidayPercent].map(parseDecimal);
    const [salaryDay, taxDay, holidayDay] = [dates.salary.day, dates.tax.day, dates.holidayPay.day].map(parseWhole);
    if (periodStartDay === null) return "Angiv lønperiodens første dag.";
    if (addedPercent === null || tax === null || holidayPay === null) return "Udfyld alle procenter. Skriv 0, hvis der ikke er noget at betale.";
    if (salaryDay === null || taxDay === null || holidayDay === null) return "Udfyld alle betalingsdage med dagen i måneden.";
    const next: PayrollRule = {
      periodStartDay, addedPercent,
      salary: { day: salaryDay, nextMonth: dates.salary.month === "next" },
      tax: { percent: tax, day: taxDay, nextMonth: dates.tax.month === "next" },
      holidayPay: { percent: holidayPay, day: holidayDay, nextMonth: dates.holidayPay.month === "next" },
    };
    return { payroll: next };
  }

  const dateFields = (part: keyof typeof dates) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField label="Dag i måneden" inputMode="numeric" value={dates[part].day} onValueChange={(day) => setDates({ ...dates, [part]: { ...dates[part], day } })} />
      <SelectField label="Måned" help="Regnes fra den måned, hvor lønperioden slutter." value={dates[part].month} options={months} onValueChange={(month) => setDates({ ...dates, [part]: { ...dates[part], month } })} />
    </div>
  );

  return (
    <EditorDialog title="Løn" build={build} save={save} message="Løn er gemt" onClose={onClose}
      remove={payroll ? { changes: { payroll: null }, description: "Løn er derefter ikke med i prognosen." } : undefined}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Perioden starter den" inputMode="numeric" value={start} onValueChange={setStart}
          help={data.options.workfeedPeriodStartDay ? `Lønperioden i Workfeed starter den ${data.options.workfeedPeriodStartDay}.` : "Dagen i måneden, hvor lønperioden starter."} />
        <TextField label="Tillæg i procent" help="Feriepenge, pension og andre omkostninger, som Workfeed ikke har med i vagternes løn." value={added} onValueChange={setAdded} />
      </div>
      <FieldSet appearance="padded">
        <FieldLegend variant="label">Nettoløn</FieldLegend>
        <FieldDescription>Resten af lønnen efter skat og feriepenge.</FieldDescription>
        {dateFields("salary")}
      </FieldSet>
      <FieldSet appearance="padded">
        <FieldLegend variant="label">A-skat og AM-bidrag</FieldLegend>
        <TextField label="Andel af den samlede løn i procent" value={taxPercent} onValueChange={setTaxPercent} />
        {dateFields("tax")}
      </FieldSet>
      <FieldSet appearance="padded">
        <FieldLegend variant="label">Feriepenge</FieldLegend>
        <TextField label="Andel af den samlede løn i procent" value={holidayPercent} onValueChange={setHolidayPercent} />
        {dateFields("holidayPay")}
      </FieldSet>
    </EditorDialog>
  );
}

function PayrollCard({ data, save }: { data: Data; save: Save }) {
  const [editing, setEditing] = useState(false);
  const { payroll } = data.settings;
  const when = (part: { day: number; nextMonth: boolean }) => `den ${part.day}. ${part.nextMonth ? "i måneden efter" : "i samme måned"}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle appearance="compact" className="flex items-center">
          Løn
          <HelpTooltip label="løn" content="Beregnes ud fra vagterne i Workfeed. Løn til medarbejdere uden for Workfeed oprettes som en fast udgift." />
        </CardTitle>
        <CardDescription>Skøn ud fra vagterne i Workfeed.</CardDescription>
        <CardAction><Button variant="outline" onClick={() => setEditing(true)}>{payroll ? "Redigér" : "Sæt op"}</Button></CardAction>
      </CardHeader>
      <CardContent>
        {payroll ? (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Periode og tillæg</dt><dd>Fra den {payroll.periodStartDay}., tillæg {decimal(payroll.addedPercent)} %</dd></div>
            <div><dt className="text-muted-foreground">Nettoløn</dt><dd>{decimal(100 - payroll.tax.percent - payroll.holidayPay.percent)} % {when(payroll.salary)}</dd></div>
            <div><dt className="text-muted-foreground">A-skat og AM-bidrag</dt><dd>{decimal(payroll.tax.percent)} % {when(payroll.tax)}</dd></div>
            <div><dt className="text-muted-foreground">Feriepenge</dt><dd>{decimal(payroll.holidayPay.percent)} % {when(payroll.holidayPay)}</dd></div>
          </dl>
        ) : <p className="text-sm text-muted-foreground">Løn er ikke sat op og er ikke med i prognosen.</p>}
      </CardContent>
      {editing ? <PayrollEditor data={data} save={save} onClose={() => setEditing(false)} /> : null}
    </Card>
  );
}

const intervals = { once: "Én gang", monthly: "Hver måned", quarterly: "Hvert kvartal", yearly: "Hvert år" } as const;
const itemTexts = {
  vat: { title: "Moms", description: "Momsbetalinger med beløb og dato.", add: "Tilføj momsbetaling", edit: "Redigér momsbetaling", empty: "Ingen momsbetalinger endnu.", saved: "Momsbetalingen er gemt" },
  fixed: { title: "Faste udgifter", description: "Husleje, administrationsløn, abonnementer og lignende.", add: "Tilføj fast udgift", edit: "Redigér fast udgift", empty: "Ingen faste udgifter endnu.", saved: "Den faste udgift er gemt" },
  oneOff: { title: "Engangsbeløb", description: "Enkeltstående ind- og udbetalinger.", add: "Tilføj engangsbeløb", edit: "Redigér engangsbeløb", empty: "Ingen engangsbeløb endnu.", saved: "Engangsbeløbet er gemt" },
} as const;

function CashItemEditor({ data, type, item, suppliers, save, onClose }: { data: Data; type: CashItem["type"]; item: CashItem | null; suppliers: Suppliers; save: Save; onClose: () => void }) {
  const { cashItems } = data.settings;
  const [label, setLabel] = useState(item?.label ?? (type === "vat" ? "Moms" : ""));
  const [amount, setAmount] = useState(item ? amountInput(item.amount) : "");
  const [direction, setDirection] = useState<CashItem["direction"]>(item?.direction ?? "out");
  const [interval, setInterval] = useState<CashItem["interval"]>(item?.interval ?? (type === "fixed" ? "monthly" : "once"));
  const [date, setDate] = useState(item?.date ?? "");
  const [locationId, setLocationId] = useState(item?.locationId ?? null);
  const [supplier, setSupplier] = useState<Supplier | null>(item?.supplierId ? { id: item.supplierId, name: item.supplierName ?? item.supplierId } : null);
  const dateId = useId();

  function build(): Changes | string {
    const minor = parseAmount(amount);
    if (!label.trim()) return "Skriv en tekst.";
    if (minor === null || minor <= 0) return "Angiv et beløb over 0, for eksempel 12.500.";
    if (!date) return "Vælg en dato.";
    return { cashItems: withItem(cashItems, {
      id: item?.id ?? crypto.randomUUID(), type, label: label.trim(), amount: minor, direction, interval, date,
      supplierId: supplier?.id ?? null, supplierName: supplier?.name ?? null, locationId,
    }) };
  }

  return (
    <EditorDialog title={item ? itemTexts[type].edit : itemTexts[type].add} build={build} save={save} message={itemTexts[type].saved} onClose={onClose}
      remove={item ? { changes: { cashItems: cashItems.filter((entry) => entry.id !== item.id) }, description: `${item.label} slettes fra prognosen.` } : undefined}>
      <TextField label="Tekst" inputMode="text" value={label} onValueChange={setLabel} />
      {type === "oneOff" ? (
        <SelectField label="Retning" value={direction} onValueChange={(value) => setDirection(value as CashItem["direction"])} options={[{ value: "out", label: "Udbetaling" }, { value: "in", label: "Indbetaling" }]} />
      ) : null}
      <TextField label={`Beløb inkl. moms (${data.currency})`} value={amount} onValueChange={setAmount} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <div className="flex min-h-11 items-center"><FieldLabel htmlFor={dateId}>{type === "fixed" ? "Første betalingsdag" : "Betalingsdag"}</FieldLabel></div>
          <DatePicker id={dateId} value={date} onValueChange={setDate} required />
        </Field>
        {type === "fixed" ? (
          <SelectField label="Betales" value={interval} onValueChange={(value) => setInterval(value as CashItem["interval"])}
            options={(["monthly", "quarterly", "yearly"] as const).map((value) => ({ value, label: intervals[value] }))} />
        ) : null}
      </div>
      {type === "fixed" ? (
        <SupplierField label="Leverandør (valgfrit)" suppliers={suppliers} value={supplier} onValueChange={setSupplier}
          help="Vælg leverandøren, hvis udgiften også kommer som en faktura. Så erstatter fakturaen beløbet her." />
      ) : null}
      {type !== "vat" ? <LocationField value={locationId} locations={data.options.locations} onValueChange={setLocationId} /> : null}
    </EditorDialog>
  );
}

function CashItemCard({ data, type, suppliers, save }: { data: Data; type: CashItem["type"]; suppliers: Suppliers; save: Save }) {
  const money = useMoney(data.currency ?? "DKK");
  const [editing, setEditing] = useState<{ item: CashItem | null } | null>(null);
  const items = data.settings.cashItems.filter((item) => item.type === type).sort((a, b) => a.date.localeCompare(b.date));
  const texts = itemTexts[type];
  return (
    <>
      <ListCard title={texts.title} description={texts.description} addLabel={texts.add} emptyText={texts.empty}
        rows={items.map((item) => ({
          id: item.id, title: item.label, value: `${item.direction === "out" ? "−" : "+"}${money(item.amount)}`,
          detail: [
            item.interval === "once" ? formatDate(item.date) : `${intervals[item.interval]} fra ${formatDate(item.date)}`,
            item.locationId && data.options.locations.find((location) => location.id === item.locationId)?.name,
            item.supplierName,
          ].filter(Boolean).join(" · "),
        }))}
        onAdd={() => setEditing({ item: null })} onEdit={(id) => setEditing({ item: items.find((item) => item.id === id) ?? null })} />
      {editing ? <CashItemEditor data={data} type={type} item={editing.item} suppliers={suppliers} save={save} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function SettingsContent({ data, bankBalance }: { data: Data; bankBalance: ReactNode }) {
  const saveSettings = useMutation(api.cashForecast.saveSettings);
  const listSuppliers = useAction(api.cashForecast.listSuppliers);
  const [suppliers, setSuppliers] = useState<Suppliers>({ list: [], loading: true, error: null });

  useEffect(() => {
    let active = true;
    listSuppliers({}).then(
      (list) => { if (active) setSuppliers({ list, loading: false, error: null }); },
      (error: unknown) => { if (active) setSuppliers({ list: [], loading: false, error: getUserErrorMessage(error, "Leverandørerne kunne ikke hentes. Indlæs siden igen.") }); },
    );
    return () => { active = false; };
  }, [listSuppliers]);

  const save: Save = async (changes, message) => {
    try {
      await saveSettings({ expectedOrganizationId: data.organizationId, changes });
      toast.success(message);
      return true;
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Indstillingerne kunne ikke gemmes. Prøv igen."));
      return false;
    }
  };

  return (
    <>
      <CreditCard key={`credit:${data.settings.creditLimit}`} data={data} save={save} bankBalance={bankBalance} />
      <PayoutCard data={data} save={save} />
      <PurchaseCard data={data} suppliers={suppliers} save={save} />
      <PayrollCard data={data} save={save} />
      <CashItemCard data={data} type="vat" suppliers={suppliers} save={save} />
      <CashItemCard data={data} type="fixed" suppliers={suppliers} save={save} />
      <CashItemCard data={data} type="oneOff" suppliers={suppliers} save={save} />
    </>
  );
}

function SettingsAccess({ bankBalance }: { bankBalance: ReactNode }) {
  const organization = useActiveOrganization();
  const access = useAccess();
  const canManage = usePermission("finance.settings");
  const allowed = canManage && access?.locationScope.all === true && access.granularity === "detail" && !access.kiosk?.kioskModeEnabled;
  const data = useQuery(api.cashForecast.getSettings, allowed && organization.data ? {} : "skip");
  if (!access) return <FormCardSkeleton />;
  if (!allowed) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>Likviditet kræver adgang til likviditetsindstillingerne, til detaljerede data og til alle lokationer.</AlertDescription>
      </Alert>
    );
  }
  if (!data || data.organizationId !== organization.data?.id) return <FormCardSkeleton />;
  if (!data.connected) {
    return (
      <Empty appearance="outlined">
        <EmptyHeader>
          <EmptyTitle>Regnskabet er ikke forbundet</EmptyTitle>
          <EmptyDescription>Forbind regnskabssystemet under Administration → Integrationer først.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return <SettingsContent key={data.organizationId} data={data} bankBalance={bankBalance} />;
}

export function CashForecastSettingsPage({ bankBalance }: { bankBalance: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <AppPageHeader><PageTitle>Likviditet</PageTitle></AppPageHeader>
      <Button variant="ghost" className="self-start" nativeButton={false} render={<Link href="/finance" />}><ArrowLeftIcon data-icon="inline-start" />Økonomi</Button>
      <OrganizationAuthGate><SettingsAccess bankBalance={bankBalance} /></OrganizationAuthGate>
    </section>
  );
}
