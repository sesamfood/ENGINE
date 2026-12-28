"use client";

import { useIntegrations } from "@/integrations/use-integrations";

import { SortableListRow } from "./sortable-list-row";

import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  type Announcements,
  type ScreenReaderInstructions,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";

import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { GripVerticalIcon, SaveIcon } from "lucide-react";
import { createPortal } from "react-dom";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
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
import { CardSkeleton, RowsSkeleton } from "@/components/page-skeletons";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useAccess, usePermission } from "@/components/app-shell";
import { sidebarItems, type SidebarItemId } from "@/lib/sidebar-navigation";
import { cn } from "@/lib/utils";
import { getUserErrorMessage } from "@/lib/user-errors";

const labels = Object.fromEntries(
  sidebarItems.map((item) => [item.id, item.label]),
) as Record<SidebarItemId, string>;

const screenReaderInstructions: ScreenReaderInstructions = {
  draggable:
    "Tryk på mellemrum for at vælge menupunktet. Flyt det med piletasterne. Tryk på mellemrum igen for at placere det, eller Escape for at annullere.",
};

const announcements: Announcements = {
  onDragStart({ active }) {
    return `${labels[active.id as SidebarItemId]} er valgt.`;
  },
  onDragOver({ active, over }) {
    if (!over) return;
    return `${labels[active.id as SidebarItemId]} flyttes til ${labels[over.id as SidebarItemId]}.`;
  },
  onDragEnd({ active }) {
    return `${labels[active.id as SidebarItemId]} er placeret.`;
  },
  onDragCancel({ active }) {
    return `Flytning af ${labels[active.id as SidebarItemId]} blev annulleret.`;
  },
};

function SidebarDragPreview({ id }: { id: SidebarItemId }) {
  return (
    <div className="flex min-h-16 w-full cursor-grabbing items-center gap-3 rounded-xl border border-primary bg-background p-3 text-left shadow-xl ring-2 ring-primary/20">
      <span className="flex size-11 shrink-0 items-center justify-center text-muted-foreground">
        <GripVerticalIcon aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 font-medium">{labels[id]}</span>
    </div>
  );
}

function SidebarSettingsForm({
  initialOrder,
  initialHidden,
}: {
  initialOrder: SidebarItemId[];
  initialHidden: SidebarItemId[];
}) {
  const integrations = useIntegrations();
  const saveOrder = useMutation(api.navigation.saveOrder);
  const [itemOrder, setItemOrder] = useState(initialOrder);
  const [hiddenItems, setHiddenItems] = useState(initialHidden);
  const [activeId, setActiveId] = useState<SidebarItemId | null>(null);
  const [saving, setSaving] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const visibleOrder = itemOrder.filter((id) => (id !== "woltOrders" || integrations?.wolt) && (id !== "finance" || integrations?.economic));

  async function save() {
    setSaving(true);
    try {
      await saveOrder({ itemOrder, hiddenItems });
      toast.success("Sidemenuen er gemt");
    } catch (error) {
      toast.error(
        getUserErrorMessage(
          error,
          "Sidemenuen kunne ikke gemmes. Prøv igen.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Sidemenu</CardTitle>
        <CardDescription>
          Træk menupunkterne for at ændre rækkefølgen, og slå dem fra, der skal skjules. Ændringen gælder for hele organisationen i både normal- og kiosktilstand. Skjulte sider kan stadig åbnes via links, og brugernes adgang ændres ikke.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DndContext
          accessibility={{ announcements, screenReaderInstructions }}
          collisionDetection={closestCorners}
          sensors={sensors}
          onDragStart={({ active }) => setActiveId(active.id as SidebarItemId)}
          onDragCancel={() => setActiveId(null)}
          onDragEnd={({ active, over }) => {
            setActiveId(null);
            if (!over || active.id === over.id) return;
            setItemOrder((current) => {
              const from = current.indexOf(active.id as SidebarItemId);
              const to = current.indexOf(over.id as SidebarItemId);
              return from < 0 || to < 0 ? current : arrayMove(current, from, to);
            });
          }}
        >
          <SortableContext
            items={visibleOrder}
            strategy={verticalListSortingStrategy}
          >
            <ol
              className={cn(
                "flex flex-col gap-2",
                activeId && "cursor-grabbing",
              )}
              aria-label="Menupunkter i sidemenuen"
            >
              {visibleOrder.map((id) => (
                <SortableListRow
                  key={id}
                  id={id}
                  label={labels[id]}
                  roleDescription="menupunkt, der kan flyttes"
                  className="min-h-16 rounded-xl p-2 shadow-sm"
                  description={hiddenItems.includes(id) ? "Skjult" : undefined}
                  actions={
                    <label className="flex size-12 shrink-0 cursor-pointer items-center justify-center">
                      <Switch
                        aria-label={`Vis ${labels[id]} i sidemenuen`}
                        checked={!hiddenItems.includes(id)}
                        onCheckedChange={(visible) =>
                          setHiddenItems((current) =>
                            visible
                              ? current.filter((item) => item !== id)
                              : [...current, id],
                          )
                        }
                      />
                    </label>
                  }
                />
              ))}
            </ol>
          </SortableContext>
          {activeId
            ? createPortal(
                <DragOverlay dropAnimation={null} zIndex={100}>
                  <SidebarDragPreview id={activeId} />
                </DragOverlay>,
                document.body,
              )
            : null}
        </DndContext>
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          type="button"
          size="lg"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <SaveIcon data-icon="inline-start" />
          )}
          Gem sidemenu
        </Button>
      </CardFooter>
    </Card>
  );
}

export function SidebarSettings() {
  const access = useAccess();
  const canManage = usePermission("organization.settings");
  const settings = useQuery(api.navigation.getSettings, canManage ? {} : "skip");

  if (!access) {
    return (
      <CardSkeleton className="max-w-3xl">
        <RowsSkeleton rows={10} rowClassName="h-16" />
      </CardSkeleton>
    );
  }

  if (!canManage) {
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>Ingen adgang</AlertTitle>
        <AlertDescription>
          Du har ikke adgang til at ændre sidemenuen.
        </AlertDescription>
      </Alert>
    );
  }

  if (settings === undefined) {
    return (
      <CardSkeleton className="max-w-3xl">
        <RowsSkeleton rows={10} rowClassName="h-16" />
      </CardSkeleton>
    );
  }

  return (
    <SidebarSettingsForm
      key={JSON.stringify(settings)}
      initialOrder={settings.itemOrder}
      initialHidden={settings.hiddenItems}
    />
  );
}
