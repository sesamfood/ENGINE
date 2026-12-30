"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowLeftIcon,
  BookOpenTextIcon,
  FlaskConicalIcon,
  GraduationCapIcon,
  HouseIcon,
  ImagesIcon,
  LogOutIcon,
  MapIcon,
  MegaphoneIcon,
  NotebookPenIcon,
  ShieldCheckIcon,
  UserRoundIcon,
  UsersRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  type CSSProperties,
  type ReactNode,
} from "react";
import { PixelAvatar } from "@/components/family/avatar";
import { FamilyLogo } from "@/components/family/brand";
import { unsubscribeDevice, usePushDevice } from "@/components/family/use-push";
import { useBrandingTheme } from "@/components/organization/organization-theme";
import { FullPage, NoAccess, PageSpinner, SiteShell } from "@/components/site-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { api } from "@/convex/_generated/api";
import { sidebarStartsOpen } from "@/lib/boot-script";
import { setDeviceSetUp } from "@/lib/family/device";
import { siteUrls } from "@/lib/sites";

export { PageSpinner };

type Context = FunctionReturnType<typeof api.family.journey.getContext>;
type Family = Extract<Context, { status: "ready" }> & { signOut: () => void };

const FamilyContext = createContext<Family | null>(null);

export function useFamily() {
  const family = useContext(FamilyContext);
  if (!family) throw new Error("useFamily kræver FamilyShell");
  return family;
}

/** For pages whose subject is gone, for example right after it was deleted. */
export function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => router.replace(to), [router, to]);
  return <PageSpinner />;
}

export function FamilyShell({ children }: { children: ReactNode }) {
  return (
    <SiteShell
      site="SESAM FAMILY"
      onSignedOut={async () => {
        // The next person to sign in here gets the guide too.
        setDeviceSetUp(false);
        await unsubscribeDevice();
      }}
    >
      {(signOut) => <FamilyFrame signOut={signOut}>{children}</FamilyFrame>}
    </SiteShell>
  );
}

function FamilyFrame({ children, signOut }: { children: ReactNode; signOut: () => void }) {
  const { isAuthenticated } = useConvexAuth();
  const context = useQuery(api.family.journey.getContext, isAuthenticated ? {} : "skip");
  const pathname = usePathname();
  useBrandingTheme(context?.status === "ready" ? context.branding : undefined);

  if (!context) {
    return (
      <FullPage>
        <PageSpinner />
      </FullPage>
    );
  }
  if (context.status === "noAccess") {
    return <NoAccess site="SESAM FAMILY" message={context.message} signOut={signOut} />;
  }
  return (
    <FamilyReady context={context} signOut={signOut}>
      {pathname === "/welcome" || /^\/(modules\/[^/]+\/start|recipes\/[^/]+)\/?$/.test(pathname) ? (
        <main className="min-h-svh bg-background">{children}</main>
      ) : (
        <Navigation>{children}</Navigation>
      )}
    </FamilyReady>
  );
}

function FamilyReady({
  context,
  signOut,
  children,
}: {
  context: Extract<Context, { status: "ready" }>;
  signOut: () => void;
  children: ReactNode;
}) {
  const forgetDevice = usePushDevice(context.userId);
  function leave() {
    void forgetDevice()
      .catch(() => undefined)
      .then(signOut);
  }
  return (
    <FamilyContext.Provider value={{ ...context, signOut: leave }}>
      {children}
    </FamilyContext.Provider>
  );
}

function useNavigation() {
  const family = useFamily();
  const pathname = usePathname();
  const item = (href: string, label: string, icon: typeof HouseIcon) => ({
    href,
    label,
    icon,
    active: href === "/" ? pathname === href : pathname.startsWith(href),
  });
  const recipes = item("/recipes", "Opskrifter", BookOpenTextIcon);
  const journey = item("/onboarding", "Onboarding", MapIcon);
  const content = family.permissions.content
    ? [
        item("/program", "Onboardingplaner", NotebookPenIcon),
        item("/media", "Medier", ImagesIcon),
      ]
    : [];
  return {
    main: [
      item("/", "Hjem", HouseIcon),
      journey,
      item("/courses", "Kurser", GraduationCapIcon),
      recipes,
      item("/profile", "Profil", UserRoundIcon),
    ],
    manage: [
      ...(family.showTeam ? [item("/team", "Medarbejdere", UsersRoundIcon)] : []),
      ...(family.permissions.announce ? [item("/announcements", "Nyheder", MegaphoneIcon)] : []),
      ...content,
      ...(family.permissions.settings
        ? [item("/settings", "Databeskyttelse", ShieldCheckIcon)]
        : []),
    ],
  };
}

type NavigationItem = ReturnType<typeof useNavigation>["main"][number];

function NavigationMenu({ items, label }: { items: NavigationItem[]; label: string }) {
  const { setOpenMobile } = useSidebar();
  return (
    <nav aria-label={label}>
      <SidebarMenu appearance="compact">
        {items.map((item) => (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton
              className="group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center"
              size="lg"
              tooltip={item.label}
              isActive={item.active}
              render={
                <Link
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  onClick={() => setOpenMobile(false)}
                />
              }
            >
              <item.icon aria-hidden="true" />
              <span className="group-data-[collapsible=icon]:hidden">{item.label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </nav>
  );
}

/** The server refuses these pages anyway. This avoids showing an error. */
function isAllowed(pathname: string, family: Family) {
  if (pathname.startsWith("/team/new")) return family.permissions.people;
  if (pathname.startsWith("/team")) return family.showTeam;
  if (pathname.startsWith("/announcements")) return family.permissions.announce;
  if (pathname.startsWith("/recipes/")) return family.permissions.content;
  if (/^\/courses\/[^/]+\/./.test(pathname)) return family.permissions.content;
  if (pathname.startsWith("/program")) return family.permissions.content;
  if (pathname.startsWith("/media")) return family.permissions.content;
  if (pathname.startsWith("/settings")) return family.permissions.settings;
  return true;
}

function Navigation({ children }: { children: ReactNode }) {
  const family = useFamily();
  const pathname = usePathname();
  const { main, manage } = useNavigation();
  return (
    <SidebarProvider
      // Only rendered in the browser, once the context is loaded.
      defaultOpen={sidebarStartsOpen()}
      style={{ "--sidebar-width": "15.5rem", "--sidebar-width-icon": "4rem" } as CSSProperties}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Spring til indhold
      </a>
      <Sidebar collapsible="icon">
        <SidebarHeader className="h-16 justify-center">
          <Link
            href="/"
            aria-label="SESAM FAMILY, hjem"
            className="flex min-h-11 items-center rounded-lg px-2 outline-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 focus-visible:ring-3 focus-visible:ring-ring"
          >
            <span className="group-data-[collapsible=icon]:hidden">
              <FamilyLogo />
            </span>
            <span className="hidden text-lg font-semibold group-data-[collapsible=icon]:block">
              F
            </span>
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <NavigationMenu items={main} label="SESAM FAMILY" />
            </SidebarGroupContent>
          </SidebarGroup>
          {manage.length ? (
            <SidebarGroup>
              <SidebarGroupLabel>For ledere</SidebarGroupLabel>
              <SidebarGroupContent>
                <NavigationMenu items={manage} label="For ledere" />
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu appearance="compact">
            {family.hasEngine ? (
              <SidebarMenuItem>
                <SidebarMenuButton
                  className="group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center"
                  size="lg"
                  tooltip="Gå til ENGINE"
                  render={<Link href={siteUrls.engine} />}
                >
                  <ArrowLeftIcon aria-hidden="true" />
                  <span className="group-data-[collapsible=icon]:hidden">Gå til ENGINE</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ) : null}
            <SidebarMenuItem>
              <SidebarMenuButton
                className="group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center"
                size="lg"
                tooltip="Log ud"
                onClick={family.signOut}
              >
                <LogOutIcon aria-hidden="true" />
                <span className="group-data-[collapsible=icon]:hidden">Log ud</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset id="main-content" tabIndex={-1} className="min-w-0">
        <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center gap-3 border-b bg-background px-4 md:h-auto md:min-h-18 md:border-b-0 md:py-2">
          <SidebarTrigger size="icon-lg">
            <span aria-hidden="true" className="text-sm font-medium md:hidden">
              Menu
            </span>
          </SidebarTrigger>
          <div className="flex flex-1 justify-center md:hidden">
            <Link
              href="/"
              aria-label="SESAM FAMILY, hjem"
              className="flex min-h-11 items-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <FamilyLogo />
            </Link>
          </div>
          <Link
            href="/profile"
            className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring md:ml-auto"
          >
            <span className="hidden truncate sm:block">{family.employee?.name ?? family.userName}</span>
            <span className="sr-only sm:hidden">Profil</span>
            <PixelAvatar config={family.avatar} className="size-12" />
          </Link>
        </header>
        {family.isTestOrganization ? (
          <div className="px-4 pt-4">
            <Alert>
              <FlaskConicalIcon />
              <AlertTitle>Testorganisation</AlertTitle>
              <AlertDescription>Du kan ikke invitere medarbejdere her.</AlertDescription>
            </Alert>
          </div>
        ) : null}
        <div className="mx-auto flex w-full max-w-page flex-1 flex-col gap-8 px-5 pt-8 pb-12 sm:px-8 lg:px-12 lg:pt-11">
          {isAllowed(pathname, family) ? children : <Redirect to="/" />}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
