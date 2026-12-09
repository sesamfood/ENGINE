"use client";

import { getUserErrorMessage } from "@/lib/user-errors";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useMutation } from "convex/react";
import { PlusIcon, SettingsIcon } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DashboardRecord } from "@/lib/dashboard/dashboard-record";

const DashboardSettingsDialog = dynamic(() => import("./dashboard-settings-dialog").then((module) => module.DashboardSettingsDialog));

const MAX_DASHBOARDS = 8;
export const TARGETS_TAB = "targets";

function CreateDashboardDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (dashboardId: string) => void;
}) {
  const create = useMutation(api.dashboard.create);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    try {
      const dashboardId = await create({ name });
      setName("");
      onOpenChange(false);
      toast.success("Dashboardet er oprettet");
      onCreated(String(dashboardId));
    } catch (error) {
      toast.error(
        getUserErrorMessage(error, "Dashboardet kunne ikke oprettes. Prøv igen."),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Opret dashboard</DialogTitle>
          <DialogDescription>Giv det nye dashboard et navn. Widgets kan tilføjes bagefter.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="new-dashboard-name">Navn</FieldLabel>
            <Input id="new-dashboard-name" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && name.trim()) void submit(); }} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Annullér</Button>
          <Button type="button" disabled={pending || !name.trim()} onClick={() => void submit()}>
            {pending ? <Spinner data-icon="inline-start" /> : <PlusIcon data-icon="inline-start" />}
            Opret dashboard
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DashboardTabs({
  dashboards,
  activeId,
  canManage,
  onChange,
  onReordered,
  onSettingsSaved,
  onDuplicated,
  onDeleted,
  onCreated,
  showTargets = false,
}: {
  dashboards: DashboardRecord[];
  activeId: string;
  canManage: boolean;
  onChange: (dashboardId: string) => void;
  onReordered: (dashboardIds: string[]) => void;
  onSettingsSaved: (dashboard: DashboardRecord) => void;
  onDuplicated: (dashboardId: string) => void;
  onDeleted: (dashboardId: string) => void;
  onCreated: (dashboardId: string) => void;
  /** Adds the generated location target dashboard as its own tab. */
  showTargets?: boolean;
}) {
  const reorder = useMutation(api.dashboard.reorder);
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [settingsMountedId, setSettingsMountedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const order = useMemo(() => {
    if (!pendingOrder) return dashboards;
    const byId = new Map(dashboards.map((dashboard) => [String(dashboard.id), dashboard] as const));
    const reordered = pendingOrder.flatMap((id) => {
      const dashboard = byId.get(id);
      return dashboard ? [dashboard] : [];
    });
    return reordered.length === dashboards.length ? reordered : dashboards;
  }, [dashboards, pendingOrder]);

  const activeDashboard = order.find((dashboard) => String(dashboard.id) === activeId) ?? order[0];
  const canCreate = canManage && order.length < MAX_DASHBOARDS;

  async function saveOrder(next: DashboardRecord[]) {
    const nextIds = next.map((dashboard) => String(dashboard.id));
    setPendingOrder(nextIds);
    onReordered(nextIds);
    try {
      await reorder({ dashboardIds: next.map((dashboard) => dashboard.id) });
    } catch (error) {
      onReordered(dashboards.map((dashboard) => String(dashboard.id)));
      toast.error(getUserErrorMessage(error, "Dashboardrækkefølgen kunne ikke gemmes. Prøv igen."));
    } finally {
      setPendingOrder(null);
    }
  }

  return (
    <>
      <div className="flex min-w-0 items-center gap-2" aria-label="Dashboardnavigation">
        <Select
          items={[
            ...(showTargets ? [{ value: TARGETS_TAB, label: "Mål" }] : []),
            ...order.map((dashboard) => ({ value: String(dashboard.id), label: dashboard.name })),
          ]}
          value={activeId}
          onValueChange={(value) => { if (value) onChange(value); }}
        >
          <SelectTrigger className="h-12 min-w-0 flex-1 md:hidden" aria-label="Vælg dashboard">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {showTargets ? <SelectItem value={TARGETS_TAB}>Mål</SelectItem> : null}
              {order.map((dashboard) => (
                <SelectItem key={dashboard.id} value={String(dashboard.id)}>
                  {dashboard.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Tabs value={activeId} onValueChange={(value) => { if (value === "new") setCreateOpen(true); else onChange(value); }} className="min-w-0 flex-1 max-md:hidden">
          <TabsList className="h-12 w-full justify-start overflow-x-auto overflow-y-hidden" appearance="scrollFadeBelowLg" aria-label="Dashboards">
            {showTargets ? <TabsTrigger value={TARGETS_TAB} appearance="standard" className="min-w-28 shrink-0">Mål</TabsTrigger> : null}
            {order.map((dashboard) => <TabsTrigger key={dashboard.id} value={String(dashboard.id)} appearance="standard" className="min-w-28 shrink-0">{dashboard.name}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        {canCreate ? (
          <Tooltip>
            <TooltipTrigger render={<Button type="button" variant="ghost" size="icon-lg" className="size-11 shrink-0" aria-label="Opret dashboard" onClick={() => setCreateOpen(true)} />}>
              <PlusIcon />
            </TooltipTrigger>
            <TooltipContent>Opret dashboard</TooltipContent>
          </Tooltip>
        ) : null}
        {canManage && activeDashboard && String(activeDashboard.id) === activeId ? (
          <>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-lg"
                    className="size-11"
                    aria-label={`Indstillinger for ${activeDashboard.name}`}
                    onClick={() => {
                      setSettingsMountedId(String(activeDashboard.id));
                      setSettingsId(String(activeDashboard.id));
                    }}
                  />
                }
              >
                <SettingsIcon />
              </TooltipTrigger>
              <TooltipContent>Indstillinger</TooltipContent>
            </Tooltip>
            {settingsMountedId === String(activeDashboard.id) ? (
              <DashboardSettingsDialog
                key={`${activeDashboard.id}:${activeDashboard.updatedAt}`}
                dashboard={activeDashboard}
                dashboards={order}
                open={settingsId === String(activeDashboard.id)}
                showTrigger={false}
                onOpenChange={(open) => setSettingsId(open ? String(activeDashboard.id) : null)}
                onReorder={async (dashboardIds) => {
                  const byId = new Map(order.map((dashboard) => [String(dashboard.id), dashboard]));
                  const next = dashboardIds.flatMap((dashboardId) => {
                    const dashboard = byId.get(dashboardId);
                    return dashboard ? [dashboard] : [];
                  });
                  if (next.length !== order.length) return;
                  await saveOrder(next);
                }}
                onSaved={(changes, updatedAt) => onSettingsSaved({ ...activeDashboard, ...changes, updatedAt })}
                onDuplicated={onDuplicated}
                onDeleted={() => onDeleted(String(activeDashboard.id))}
              />
            ) : null}
          </>
        ) : null}
      </div>
      <CreateDashboardDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={onCreated} />
    </>
  );
}
