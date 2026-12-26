"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { PencilIcon } from "lucide-react";
import { toast } from "sonner";
import { usePermission } from "@/components/app-shell";
import { amountInput, parseAmount, useMoney } from "@/components/finance/amounts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { getUserErrorMessage } from "@/lib/user-errors";

export type Overview = FunctionReturnType<typeof api.economicFinance.getOverview>;
export type Connection = NonNullable<Overview["connection"]>;

export function BankBalanceButton({ organizationId, connection }: { organizationId: string; connection: Connection }) {
  const setManualBankBalance = useMutation(api.economicFinance.setManualBankBalance);
  const manual = connection.manualBankBalance;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const parsed = parseAmount(draft);
  const invalid = draft.trim() !== "" && parsed === null;

  async function save(amount: number | null) {
    setSaving(true);
    try {
      await setManualBankBalance({ expectedOrganizationId: organizationId, expectedBankAccountNumber: connection.bankAccountNumber, expectedConnectedAt: connection.connectedAt, amount });
      toast.success(amount === null ? "Den indtastede banksaldo er fjernet" : "Banksaldoen er gemt");
      setOpen(false);
    } catch (error) {
      toast.error(getUserErrorMessage(error, "Banksaldoen kunne ikke gemmes. Prøv igen."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => { setDraft(manual ? amountInput(manual.amount) : ""); setOpen(true); }}>
        <PencilIcon data-icon="inline-start" />Indtast saldo
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
        <DialogContent>
          <form className="contents" onSubmit={(event) => { event.preventDefault(); if (parsed !== null) void save(parsed); }}>
            <DialogHeader>
              <DialogTitle>Indtast banksaldo</DialogTitle>
              <DialogDescription>Brug den aktuelle saldo fra netbanken. Skriv et minus foran, hvis kassekreditten er i brug.</DialogDescription>
            </DialogHeader>
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor="finance-bank-balance">Nuværende banksaldo ({connection.currency})</FieldLabel>
              <Input id="finance-bank-balance" className="h-11" inputMode="text" autoComplete="off" disabled={saving}
                value={draft} onChange={(event) => setDraft(event.target.value)} aria-invalid={invalid} />
              {invalid ? <FieldError>Angiv et beløb, for eksempel 125.000,50.</FieldError> : null}
            </Field>
            <DialogFooter>
              {manual ? <Button type="button" variant="outline" disabled={saving} onClick={() => void save(null)}>Fjern saldo</Button> : null}
              <Button type="submit" disabled={saving || parsed === null}>
                {saving ? <Spinner data-icon="inline-start" /> : null}Gem saldo
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function balanceEntered(manual: NonNullable<Connection["manualBankBalance"]>) {
  return `${new Date(manual.enteredAt).toLocaleString("da-DK", { dateStyle: "short", timeStyle: "short" })} af ${manual.enteredByName}`;
}

/** The typed bank balance on the settings page. Needs access to view Økonomi. */
export function BankBalanceSetting() {
  const canView = usePermission("finance.view");
  const overview = useQuery(api.economicFinance.getOverview, canView ? {} : "skip");
  const money = useMoney(overview?.connection?.currency ?? "DKK");
  if (!canView || !overview?.connection) return null;
  const { connection } = overview;
  const manual = connection.manualBankBalance;
  return (
    <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="font-medium">Banksaldo</p>
        <p className="text-lg font-semibold tabular-nums">{manual ? money(manual.amount) : "Ikke indtastet"}</p>
        {manual ? <p className="text-sm text-muted-foreground">Indtastet {balanceEntered(manual)}</p> : null}
      </div>
      {overview.canEditBankBalance ? <BankBalanceButton organizationId={overview.organizationId} connection={connection} /> : null}
    </div>
    <Separator />
    </>
  );
}
