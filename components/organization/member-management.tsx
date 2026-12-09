"use client";

import { MailPlusIcon, Trash2Icon, UserRoundIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { toast } from "sonner";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { Input } from "@/components/ui/input";
import { getUserErrorMessage } from "@/lib/user-errors";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CardSkeleton, FieldSkeleton, RowsSkeleton } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { authClient } from "@/lib/auth-client";
import { api } from "@/convex/_generated/api";
import { usePermission } from "@/components/app-shell";
import { LocationField } from "@/components/location-field";
import type { Id } from "@/convex/_generated/dataModel";
import { useActiveOrganization, useSupportSession } from "@/lib/active-organization";
import { useShellBoot } from "@/lib/shell-boot";
import { SupportUnavailable } from "@/components/platform/support-unavailable";

type Member = {
  id: string;
  userId: string;
  role: string;
  user: { id: string; name: string; email: string; image?: string | null };
};

type Invitation = {
  id: string;
  email: string;
  role: string;
  status: string;
};

type LocationAccessRow = {
  userId: string;
  scope: "all" | "selected" | "operator";
  locationIds: Id<"locations">[];
  operatorId: Id<"operators"> | null;
};

type LocationAccessOption = {
  id: Id<"locations">;
  name: string;
};

type OperatorAccessOption = {
  id: Id<"operators">;
  name: string;
};

function MemberLocationPicker({
  userId,
  access,
  locations,
  operators,
  disabled,
  setAccess,
}: {
  userId: string;
  access?: LocationAccessRow;
  locations: LocationAccessOption[];
  operators: OperatorAccessOption[];
  disabled: boolean;
  setAccess: (args: {
    userId: string;
    scope: "all" | "selected" | "operator";
    locationIds: Id<"locations">[];
    operatorId?: Id<"operators">;
    reason: string;
  }) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState("");
  const scope = access?.scope ?? "all";
  const selectedIds = access?.locationIds ?? [];
  const operator = operators.find((item) => item.id === access?.operatorId);
  const label =
    scope === "all"
      ? "Alle lokationer"
      : scope === "operator"
        ? (operator?.name ?? "Vælg operatør")
        : selectedIds.length
          ? `${locations.find((location) => location.id === selectedIds[0])?.name ?? "Ukendt lokation"}${selectedIds.length > 1 ? ` + ${selectedIds.length - 1}` : ""}`
          : "Ingen lokationer";

  async function save(
    scopeValue: "all" | "selected" | "operator",
    locationIds: Id<"locations">[],
    operatorId?: Id<"operators">,
  ) {
    setSaving(true);
    try {
      await setAccess({
        userId,
        scope: scopeValue,
        locationIds,
        operatorId,
        reason,
      });
      toast.success("Lokationerne er opdateret");
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Lokationerne kunne ikke opdateres. Prøv igen.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  function toggleLocation(id: Id<"locations">, checked: boolean) {
    const next = checked
      ? [...new Set([...selectedIds, id])]
      : selectedIds.filter((value) => value !== id);
    if (!next.length) {
      toast.error("Vælg mindst én lokation");
      return;
    }
    void save("selected", next);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setReason("");
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            className="h-10 min-w-40 justify-start"
            disabled={disabled || saving}
            aria-label="Lokationer"
          />
        }
      >
        <span className="truncate">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`location-access-reason-${userId}`}>
              Begrundelse
            </FieldLabel>
            <Input
              id={`location-access-reason-${userId}`}
              value={reason}
              maxLength={1000}
              placeholder="Hvorfor ændres adgangen?"
              disabled={saving}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <FieldSet appearance="dense">
            <FieldLegend variant="label">Lokationer</FieldLegend>
            <label className="flex min-h-11 items-center gap-3 rounded-md px-2 py-2 hover:bg-muted">
              <Checkbox
                checked={scope === "all"}
                disabled={saving || !reason.trim()}
                onCheckedChange={(checked) => {
                  if (checked === true) void save("all", []);
                }}
              />
              <span>Alle lokationer</span>
            </label>
            {locations.map((location) => (
              <label
                key={location.id}
                className="flex min-h-11 items-center gap-3 rounded-md px-2 py-2 hover:bg-muted"
              >
                <Checkbox
                  checked={
                    scope === "selected" && selectedIds.includes(location.id)
                  }
                  disabled={saving || !reason.trim()}
                  onCheckedChange={(checked) =>
                    toggleLocation(location.id, checked === true)
                  }
                />
                <span className="truncate">{location.name}</span>
              </label>
            ))}
            {operators.length ? (
              <>
                <FieldLegend variant="label" className="mt-2">
                  Operatør
                </FieldLegend>
                {operators.map((item) => (
                  <label
                    key={item.id}
                    className="flex min-h-11 items-center gap-3 rounded-md px-2 py-2 hover:bg-muted"
                  >
                    <Checkbox
                      checked={
                        scope === "operator" && access?.operatorId === item.id
                      }
                      disabled={saving || !reason.trim()}
                      onCheckedChange={(checked) => {
                        if (checked === true)
                          void save("operator", [], item.id);
                      }}
                    />
                    <span className="truncate">{item.name}</span>
                  </label>
                ))}
              </>
            ) : null}
          </FieldSet>
        </FieldGroup>
      </PopoverContent>
    </Popover>
  );
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?"
  );
}

function MembersSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <CardSkeleton>
        <FieldSkeleton />
      </CardSkeleton>
      <CardSkeleton>
        <FieldSkeleton />
        <RowsSkeleton rows={3} />
      </CardSkeleton>
    </div>
  );
}

export function MemberManagement() {
  const support = useSupportSession();
  if (support === undefined) return <MembersSkeleton />;
  if (support) return <SupportUnavailable>Inviter Administratorer fra platformen. Øvrige Brugere administreres af organisationens egne Administratorer.</SupportUnavailable>;
  return <MemberManagementContent />;
}

function MemberManagementContent() {
  const allowed = usePermission("members.manage");
  const canManageRoles = usePermission("roles.manage");
  const userId = useShellBoot()?.data?.userId;
  const { data: organization, isPending: organizationPending } =
    useActiveOrganization();
  const [members, setMembers] = useState<Member[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [pendingId, setPendingId] = useState<string>();
  const [inviteRole, setInviteRole] = useState("member");
  const [inviting, setInviting] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const kioskAccounts = useQuery(api.kiosk.listAccounts, allowed ? {} : "skip");
  const deleteKioskAccount = useMutation(api.kiosk.deleteAccount);
  const memberLocationAccess = useQuery(
    api.access.listMemberLocationAccess,
    allowed ? {} : "skip",
  );
  const roleRows = useQuery(api.access.listRoles, allowed ? {} : "skip");
  const updateMemberLocationAccess = useMutation(
    api.access.setMemberLocationAccess,
  );
  const organizationId = organization?.id;
  const roles = roleRows?.map((role) => role.key) ?? [];
  const roleLabels = Object.fromEntries(
    (roleRows ?? []).map((role) => [role.key, role.name]),
  );
  const roleItems = (roleRows ?? []).map((role) => ({
    value: role.key,
    label: role.name,
  }));

  useEffect(() => {
    if (!organizationId || !allowed) return;
    let active = true;

    void (async () => {
      try {
        const [memberResult, invitationResult] = await Promise.all([
          authClient.organization.listMembers({
            query: { organizationId, limit: 100 },
          }),
          authClient.organization.listInvitations({
            query: { organizationId },
          }),
        ]);
        if (!active) return;

        if (memberResult.error || invitationResult.error) {
          setError(
            "Brugere og invitationer kunne ikke indlæses. Prøv igen.",
          );
          return;
        }

        const loadedMembers = [...(memberResult.data?.members ?? [])];
        const total = memberResult.data?.total ?? loadedMembers.length;
        while (loadedMembers.length < total) {
          const next = await authClient.organization.listMembers({
            query: { organizationId, limit: 100, offset: loadedMembers.length },
          });
          if (!active) return;
          if (next.error || !next.data?.members.length) {
            setError("Brugerne kunne ikke indlæses. Prøv igen.");
            return;
          }
          loadedMembers.push(...next.data.members);
        }
        setError(undefined);
        setMembers(loadedMembers);
        setInvitations(
          (invitationResult.data ?? []).filter(
            (invitation) => invitation.status === "pending",
          ),
        );
      } catch {
        if (active) {
          setError(
            "Brugere og invitationer kunne ikke indlæses. Prøv igen.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [allowed, organizationId, refreshKey]);

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organization) return;

    const formElement = event.currentTarget;
    setInviting(true);

    try {
      const form = new FormData(formElement);
      const result = await authClient.organization.inviteMember({
        email: String(form.get("email")),
        role: inviteRole,
        organizationId: organization.id,
        resend: true,
      });

      if (result.error) {
        toast.error("Invitationen kunne ikke sendes");
        return;
      }

      formElement.reset();
      setInviteRole("member");
      toast.success("Invitationen er sendt");
      setRefreshKey((value) => value + 1);
    } catch {
      toast.error(
        "Invitationen kunne ikke sendes. Kontrollér forbindelsen, og prøv igen.",
      );
    } finally {
      setInviting(false);
    }
  }

  async function changeRole(member: Member, role: string) {
    if (!organization) return;
    setPendingId(member.id);
    try {
      const result = await authClient.organization.updateMemberRole({
        memberId: member.id,
        role,
        organizationId: organization.id,
      });

      if (result.error) {
        toast.error("Rollen kunne ikke ændres");
        return;
      }

      toast.success("Rollen er opdateret");
      setRefreshKey((value) => value + 1);
    } catch {
      toast.error(
        "Rollen kunne ikke ændres. Kontrollér forbindelsen, og prøv igen.",
      );
    } finally {
      setPendingId(undefined);
    }
  }

  async function removeMember(member: Member) {
    if (!organization) return;
    setPendingId(member.id);
    try {
      const kioskAccount = kioskAccounts?.find(
        (account) => account.userId === member.userId,
      );
      if (kioskAccount) {
        await deleteKioskAccount({ memberId: kioskAccount.memberId });
      } else {
        const result = await authClient.organization.removeMember({
          memberIdOrEmail: member.id,
          organizationId: organization.id,
        });
        if (result.error) {
          toast.error("Brugeren kunne ikke fjernes");
          return;
        }
      }

      toast.success("Brugeren er fjernet");
      setRefreshKey((value) => value + 1);
    } catch {
      toast.error(
        "Brugeren kunne ikke fjernes. Kontrollér forbindelsen, og prøv igen.",
      );
    } finally {
      setPendingId(undefined);
    }
  }

  async function cancelInvitation(invitation: Invitation) {
    setPendingId(invitation.id);
    try {
      const result = await authClient.organization.cancelInvitation({
        invitationId: invitation.id,
      });

      if (result.error) {
        toast.error("Invitationen kunne ikke annulleres");
        return;
      }

      toast.success("Invitationen er annulleret");
      setRefreshKey((value) => value + 1);
    } catch {
      toast.error(
        "Invitationen kunne ikke annulleres. Kontrollér forbindelsen, og prøv igen.",
      );
    } finally {
      setPendingId(undefined);
    }
  }

  if (organizationPending) return <MembersSkeleton />;

  if (!organization || !allowed) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Kun brugere med rollen Administrator kan administrere organisationens brugere.
        </AlertDescription>
      </Alert>
    );
  }

  if (roleRows === undefined) return <MembersSkeleton />;

  const adminCount = members.filter((member) => member.role === "admin").length;
  const accessRows = memberLocationAccess?.access ?? [];
  const assignmentLocations = memberLocationAccess?.locations ?? [];
  const assignmentOperators = memberLocationAccess?.operators ?? [];
  const effectiveRoleFilter = roles.includes(roleFilter) ? roleFilter : "all";
  const effectiveLocationFilter = assignmentLocations.some((location) => location.id === locationFilter) ? locationFilter : "all";
  const search = memberSearch.trim().toLocaleLowerCase("da");
  const visibleMembers = members.filter((member) => {
    if (search && !`${member.user.name} ${member.user.email}`.toLocaleLowerCase("da").includes(search)) return false;
    if (effectiveRoleFilter !== "all" && !member.role.split(",").includes(effectiveRoleFilter)) return false;
    if (effectiveLocationFilter === "all") return true;
    const kiosk = kioskAccounts?.find((account) => account.userId === member.userId);
    if (kiosk) return kiosk.locationId === effectiveLocationFilter;
    const memberAccess = accessRows.find((row) => row.userId === member.userId);
    if (!memberAccess || memberAccess.scope === "all") return true;
    if (memberAccess.scope === "operator") {
      return assignmentLocations.some((location) => location.id === effectiveLocationFilter && location.operatorId === memberAccess.operatorId);
    }
    return memberAccess.locationIds.some((id) => id === effectiveLocationFilter);
  });
  const filterRoles = [{ value: "all", label: "Alle roller" }, ...roleItems];
  const filterLocations = [{ value: "all", label: "Alle lokationer" }, ...assignmentLocations.map((location) => ({value: location.id, label: location.name}))];

  return (
    <div className="flex flex-col gap-6">
      {canManageRoles ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-1">
              <CardTitle>Invitér bruger</CardTitle>
              <HelpTooltip
                label="Invitér bruger"
                content="Brugeren modtager et link på e-mail og får adgang efter accept."
              />
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={invite}>
              <FieldGroup className="md:flex-row md:items-end">
                <Field>
                  <FieldLabel htmlFor="invite-email">E-mail</FieldLabel>
                  <Input
                    id="invite-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                  />
                </Field>
                <Field className="md:max-w-52">
                  <FieldLabel htmlFor="invite-role">Rolle</FieldLabel>
                  <Select
                    items={roleItems}
                    value={inviteRole}
                    onValueChange={(role) => {
                      if (role) setInviteRole(role);
                    }}
                  >
                    <SelectTrigger id="invite-role" className="h-10 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {roles.map((role) => (
                          <SelectItem key={role} value={role}>
                            {roleLabels[role] ?? role}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Button type="submit" size="lg" disabled={inviting}>
                  {inviting ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <MailPlusIcon data-icon="inline-start" />
                  )}
                  Send invitation
                </Button>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
          <AlertAction>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                setError(undefined);
                setLoading(true);
                setRefreshKey((value) => value + 1);
              }}
            >
              Prøv igen
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Brugere</CardTitle>
          <CardDescription aria-live="polite">Viser {visibleMembers.length} af {members.length} brugere</CardDescription>
          <FieldGroup className="mt-3 md:flex-row">
            <Field>
              <FieldLabel htmlFor="member-search">Søg efter bruger</FieldLabel>
              <Input id="member-search" type="search" placeholder="Navn eller e-mail" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} />
            </Field>
            <Field className="md:max-w-48">
              <FieldLabel htmlFor="member-role-filter">Rolle</FieldLabel>
              <Select items={filterRoles} value={effectiveRoleFilter} onValueChange={(value) => value && setRoleFilter(value)}>
                <SelectTrigger id="member-role-filter" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>{filterRoles.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
            </Field>
            <Field className="md:max-w-60">
              <FieldLabel htmlFor="member-location-filter">Lokation</FieldLabel>
              <Select items={filterLocations} value={effectiveLocationFilter} onValueChange={(value) => value && setLocationFilter(value)}>
                <SelectTrigger id="member-location-filter" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>{filterLocations.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
            </Field>
          </FieldGroup>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {loading ||
          memberLocationAccess === undefined ||
          roleRows === undefined ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 3 }, (_, index) => (
                <Skeleton key={index} className="h-14 w-full" />
              ))}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bruger</TableHead>
                  <TableHead>Rolle</TableHead>
                  <TableHead>Lokationer</TableHead>
                  <TableHead className="w-16">
                    <span className="sr-only">Handlinger</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleMembers.length === 0 ? <TableRow><TableCell colSpan={4}>Ingen brugere matcher din søgning.</TableCell></TableRow> : null}
                {visibleMembers.map((member) => {
                  const kioskAccount = kioskAccounts?.find(
                    (account) => account.userId === member.userId,
                  );
                  const isCurrentUser = member.userId === userId;
                  const isLastAdmin =
                    member.role === "admin" && adminCount === 1;
                  const disabled =
                    isCurrentUser || isLastAdmin || pendingId === member.id;

                  return (
                    <TableRow key={member.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Avatar>
                            {member.user.image ? (
                              <AvatarImage
                                src={member.user.image}
                                alt={member.user.name}
                              />
                            ) : null}
                            <AvatarFallback>
                              {initials(member.user.name)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="grid min-w-0">
                            <span className="truncate font-medium">
                              {member.user.name}
                            </span>
                            <span className="truncate text-sm text-muted-foreground">
                              {kioskAccount
                                ? `${kioskAccount.username} · ${kioskAccount.locationName}`
                                : member.user.email}
                            </span>
                          </div>
                          {kioskAccount ? <Badge>Kiosk</Badge> : null}
                          {isCurrentUser ? (
                            <Badge variant="secondary">Dig</Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Select
                          items={roleItems}
                          value={member.role}
                          onValueChange={(role) =>
                            role && void changeRole(member, role)
                          }
                          disabled={disabled || !canManageRoles}
                        >
                          <SelectTrigger
                            aria-label={`Rolle for ${member.user.name}`}
                            className="h-10 w-40"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {roles.map((role) => (
                                <SelectItem key={role} value={role}>
                                  {roleLabels[role] ?? role}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        {kioskAccount ? (
                          <LocationField
                            locations={assignmentLocations}
                            value={kioskAccount.locationId}
                            locked
                            lockedName={kioskAccount.locationName}
                            className="h-10! min-w-40"
                          />
                        ) : (
                          <MemberLocationPicker
                            userId={member.userId}
                            access={accessRows.find(
                              (row) => row.userId === member.userId,
                            )}
                            locations={assignmentLocations}
                            operators={assignmentOperators}
                            disabled={memberLocationAccess === undefined}
                            setAccess={(args) =>
                              updateMemberLocationAccess(args)
                            }
                          />
                        )}
                      </TableCell>
                      <TableCell>
                        <AlertDialog>
                          <AlertDialogTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-lg"
                                aria-label={`Fjern ${member.user.name}`}
                                disabled={disabled}
                              />
                            }
                          >
                            <Trash2Icon />
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Fjern bruger?</AlertDialogTitle>
                              <AlertDialogDescription>
                                {member.user.name} mister straks adgangen til
                                organisationen.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>
                                Behold bruger
                              </AlertDialogCancel>
                              <AlertDialogAction
                                variant="destructive"
                                onClick={() => void removeMember(member)}
                              >
                                Fjern bruger
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-1">
            <CardTitle>Afventende invitationer</CardTitle>
            <HelpTooltip
              label="Afventende invitationer"
              content="Invitationer udløber automatisk efter syv dage."
            />
          </div>
        </CardHeader>
        <CardContent>
          {invitations.length ? (
            <div className="flex flex-col gap-2">
              {invitations.map((invitation) => (
                <div
                  key={invitation.id}
                  className="flex min-h-14 items-center gap-3 rounded-lg border px-4 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{invitation.email}</p>
                    <p className="text-sm text-muted-foreground">
                      {roleLabels[invitation.role] ?? invitation.role}
                    </p>
                  </div>
                  <AlertDialog>
                    <AlertDialogTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-lg"
                          aria-label={`Annullér invitation til ${invitation.email}`}
                          disabled={pendingId === invitation.id}
                        />
                      }
                    >
                      <Trash2Icon />
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          Annullér invitation?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          Linket sendt til {invitation.email} holder op med at
                          virke.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Behold invitation</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          onClick={() => void cancelInvitation(invitation)}
                        >
                          Annullér invitation
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              ))}
            </div>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UserRoundIcon />
                </EmptyMedia>
                <EmptyTitle>Ingen afventende invitationer</EmptyTitle>
                <EmptyDescription>
                  Nye invitationer vises her, indtil de bliver accepteret.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
