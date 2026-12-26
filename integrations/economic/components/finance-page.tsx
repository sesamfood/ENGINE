"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAction } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { RefreshCwIcon } from "lucide-react";
import { AppPageHeader, PageTitle } from "@/components/app-page-header";
import { useAccess, usePermission } from "@/components/app-shell";
import { OrganizationAuthGate } from "@/components/catalog/organization-auth-gate";
import { formatDate, useMoney } from "@/components/finance/amounts";
import { CashForecastOverview } from "@/components/finance/cash-forecast";
import { RowsSkeleton } from "@/components/page-skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/convex/_generated/api";
import { useActiveOrganization } from "@/lib/active-organization";
import { getUserErrorMessage } from "@/lib/user-errors";
import { BankBalanceButton, balanceEntered, type Connection, type Overview } from "./bank-balance";

type FinanceData = FunctionReturnType<typeof api.economicFinance.fetchData>;

function PaymentsSection({ payments, today, currency }: { payments: FinanceData["payments"]; today: string; currency: string }) {
  const money = useMoney(currency);
  const total = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const overdue = (payment: FinanceData["payments"][number]) => payment.dueDate !== null && payment.dueDate < today;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle appearance="compact" className="flex items-center">
          Kommende betalinger
          <HelpTooltip label="kommende betalinger" content="Bogførte leverandørfakturaer i e-conomic, som ikke er betalt endnu. e-conomic viser ikke, om en betaling allerede ligger klar i betalingsmodulet." />
        </CardTitle>
        <CardDescription>{payments.length} {payments.length === 1 ? "faktura" : "fakturaer"} · {money(total)}</CardDescription>
      </CardHeader>
      <CardContent>
        {payments.length === 0 ? <p className="text-sm text-muted-foreground">Ingen ubetalte leverandørfakturaer.</p> : (
          <>
            <div className="hidden rounded-xl border md:block">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Forfald</TableHead><TableHead>Leverandør</TableHead><TableHead>Tekst</TableHead>
                  <TableHead>Bilag</TableHead><TableHead className="text-right">Beløb</TableHead>
                </TableRow></TableHeader>
                <TableBody>{payments.map((payment) => (
                  <TableRow key={payment.entryNumber}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        {payment.dueDate ? formatDate(payment.dueDate) : "Ingen forfaldsdato"}
                        {overdue(payment) ? <Badge variant="destructive">Forfalden</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell appearance="label" className="max-w-60 whitespace-normal break-words">{payment.supplierName}</TableCell>
                    <TableCell className="max-w-72 whitespace-normal break-words">{payment.text}</TableCell>
                    <TableCell appearance="numeric">{payment.voucherNumber ?? ""}</TableCell>
                    <TableCell appearance="numeric" className="text-right">{money(payment.amount)}</TableCell>
                  </TableRow>
                ))}</TableBody>
                <TableFooter><TableRow>
                  <TableCell colSpan={4}>I alt</TableCell>
                  <TableCell appearance="total" className="text-right">{money(total)}</TableCell>
                </TableRow></TableFooter>
              </Table>
            </div>
            <ul className="flex flex-col divide-y rounded-xl border md:hidden">
              {payments.map((payment) => (
                <li key={payment.entryNumber} className="flex items-start justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="font-medium break-words">{payment.supplierName}</p>
                    <p className="text-sm text-muted-foreground break-words">
                      {payment.dueDate ? `Forfald ${formatDate(payment.dueDate)}` : "Ingen forfaldsdato"}{payment.text ? ` · ${payment.text}` : ""}
                    </p>
                    {overdue(payment) ? <Badge variant="destructive" className="mt-1">Forfalden</Badge> : null}
                  </div>
                  <p className="shrink-0 font-semibold tabular-nums">{money(payment.amount)}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function JournalSection({ entries, error, connection, canManage }: { entries: FinanceData["journalEntries"]; error: string | null; connection: Connection; canManage: boolean }) {
  const money = useMoney(connection.currency);
  if (error) {
    return (
      <Card size="sm">
        <CardHeader><CardTitle>Sendt til banken</CardTitle></CardHeader>
        <CardContent><p className="text-sm text-destructive">{error}</p></CardContent>
      </Card>
    );
  }
  if (entries === null) {
    return (
      <Card size="sm">
        <CardHeader><CardTitle>Sendt til banken</CardTitle></CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Vælg kassekladden med betalinger, der er sendt til banken, under Administration → Integrationer → e-conomic.
          </p>
          {canManage ? <Button variant="outline" className="mt-3 min-h-11" nativeButton={false} render={<Link href="/administration/integrations/economic" />}>Vælg kassekladde</Button> : null}
        </CardContent>
      </Card>
    );
  }
  const total = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const label = (entry: (typeof entries)[number]) => entry.supplierName ?? entry.text;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle appearance="compact" className="flex items-center">
          Sendt til banken
          <HelpTooltip label="sendt til banken" content={`Posteringer i kassekladde ${connection.journalNumber} med konto ${connection.bankAccountNumber} som modkonto.`} />
        </CardTitle>
        <CardDescription>Kassekladde {connection.journalNumber} · {entries.length} {entries.length === 1 ? "postering" : "posteringer"} · {money(total)}</CardDescription>
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? <p className="text-sm text-muted-foreground">Kassekladden har ingen betalinger til banken.</p> : (
          <>
            <div className="hidden rounded-xl border md:block">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Dato</TableHead><TableHead>Modtager / tekst</TableHead><TableHead>Bilag</TableHead>
                  <TableHead>Konto</TableHead><TableHead className="text-right">Beløb</TableHead>
                </TableRow></TableHeader>
                <TableBody>{entries.map((entry) => (
                  <TableRow key={entry.key}>
                    <TableCell>{formatDate(entry.date)}</TableCell>
                    <TableCell className="max-w-80 whitespace-normal break-words">
                      <span className="font-medium">{label(entry)}</span>
                      {entry.supplierName && entry.text ? <span className="block text-sm text-muted-foreground">{entry.text}</span> : null}
                    </TableCell>
                    <TableCell appearance="numeric">{entry.voucherNumber ?? ""}</TableCell>
                    <TableCell appearance="numeric">{entry.accountNumber ?? ""}</TableCell>
                    <TableCell appearance="numeric" className="text-right">{money(entry.amount)}</TableCell>
                  </TableRow>
                ))}</TableBody>
                <TableFooter><TableRow>
                  <TableCell colSpan={4}>I alt</TableCell>
                  <TableCell appearance="total" className="text-right">{money(total)}</TableCell>
                </TableRow></TableFooter>
              </Table>
            </div>
            <ul className="flex flex-col divide-y rounded-xl border md:hidden">
              {entries.map((entry) => (
                <li key={entry.key} className="flex items-start justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="font-medium break-words">{label(entry)}</p>
                    <p className="text-sm text-muted-foreground break-words">{formatDate(entry.date)}{entry.supplierName && entry.text ? ` · ${entry.text}` : ""}</p>
                  </div>
                  <p className="shrink-0 font-semibold tabular-nums">{money(entry.amount)}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// The last answer, shown while a new one is fetched when the page is opened again.
let lastResult: { identity: string; result: FinanceData } | undefined;

function FinanceContent({ identity, overview }: { identity: string; overview: Overview & { connection: Connection } }) {
  const fetchData = useAction(api.economicFinance.fetchData);
  const canManage = usePermission("integrations.manage");
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ version: number; result: FinanceData | Error } | undefined>(() =>
    lastResult?.identity === identity ? { version: -1, result: lastResult.result } : undefined);
  const { connection } = overview;
  const money = useMoney(connection.currency, 0);
  const manual = connection.manualBankBalance;
  const current = loaded?.version === version ? loaded.result : undefined;
  const loading = current === undefined;
  // Keep showing the last result while a refresh runs.
  const data = loaded && !(loaded.result instanceof Error) ? loaded.result : undefined;

  useEffect(() => {
    let active = true;
    fetchData({}).then(
      (result) => {
        lastResult = { identity, result };
        if (active) setLoaded({ version, result });
      },
      (error: unknown) => { if (active) setLoaded({ version, result: new Error(getUserErrorMessage(error, "Data fra e-conomic kunne ikke hentes. Prøv igen.")) }); },
    );
    return () => { active = false; };
  }, [fetchData, identity, version]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          {loading ? <><Spinner />Henter data fra e-conomic</> : data ? `Hentet fra ${connection.companyName} ${new Date(data.fetchedAt).toLocaleString("da-DK", { dateStyle: "short", timeStyle: "short" })}` : null}
        </p>
        <Button variant="outline" className="min-h-11" disabled={loading} onClick={() => setVersion((value) => value + 1)}>
          <RefreshCwIcon data-icon="inline-start" />Opdatér
        </Button>
      </div>
      {current instanceof Error ? (
        <Alert variant="destructive">
          <AlertTitle>Data fra e-conomic kunne ikke hentes</AlertTitle>
          <AlertDescription>{current.message}</AlertDescription>
        </Alert>
      ) : null}
      <CashForecastOverview
        organizationId={overview.organizationId}
        version={version}
        currency={connection.currency}
        today={data?.today}
        balance={manual && { amount: manual.amount, enteredAt: manual.enteredAt, enteredOn: manual.enteredOn, entered: balanceEntered(manual) }}
        balanceAction={overview.canEditBankBalance ? <BankBalanceButton organizationId={overview.organizationId} connection={connection} /> : null}
        balanceNote={
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            {data?.bankAccountError ?? `Bogført i e-conomic: ${data ? data.bankBalance === null ? "ikke tilgængelig" : money(data.bankBalance) : "…"}`}
            <HelpTooltip label="bogført saldo" content={`Den bogførte saldo på konto ${connection.bankAccountNumber}. Den mangler betalinger, der ikke er bogført endnu, og bruges derfor ikke i prognosen.`} />
          </div>
        }
      />
      {data ? (
        <>
          <PaymentsSection payments={data.payments} today={data.today} currency={connection.currency} />
          <JournalSection entries={data.journalEntries} error={data.journalError} connection={connection} canManage={canManage} />
        </>
      ) : loading ? <RowsSkeleton rows={6} rowClassName="h-14" /> : null}
    </>
  );
}

function FinanceAccess() {
  const organization = useActiveOrganization();
  const access = useAccess();
  const canView = usePermission("finance.view");
  const allowed = canView && access?.locationScope.all === true && access.granularity === "detail" && !access.kiosk?.kioskModeEnabled;
  const overview = useQuery(api.economicFinance.getOverview, allowed && organization.data ? {} : "skip");
  if (!access) return <RowsSkeleton rows={6} rowClassName="h-14" />;
  if (!allowed) {
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>Økonomi kræver adgang til Økonomi, til detaljerede data og til alle lokationer.</AlertDescription>
      </Alert>
    );
  }
  if (!overview || overview.organizationId !== organization.data?.id) return <RowsSkeleton rows={6} rowClassName="h-14" />;
  const { connection } = overview;
  if (!connection) {
    return (
      <Empty appearance="outlined" className="min-h-64">
        <EmptyHeader>
          <EmptyTitle>e-conomic er ikke forbundet</EmptyTitle>
          <EmptyDescription>En Administrator kan forbinde e-conomic under Administration → Integrationer.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  // Remount on any change to what the results describe, so old data never shows under new labels.
  // connectedAt changes whenever the keys may belong to another agreement.
  const identity = JSON.stringify([overview.organizationId, connection.connectedAt, connection.journalNumber, connection.bankAccountNumber]);
  return <FinanceContent key={identity} identity={identity} overview={{ ...overview, connection }} />;
}

export function FinancePage() {
  return (
    <section className="mx-auto flex w-full max-w-(--container-page) flex-col gap-6">
      <AppPageHeader><PageTitle>Økonomi</PageTitle></AppPageHeader>
      <OrganizationAuthGate><FinanceAccess /></OrganizationAuthGate>
    </section>
  );
}
