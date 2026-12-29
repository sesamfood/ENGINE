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
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { PixelAvatar } from "@/components/mind/avatar";
import { MindLogo } from "@/components/mind/brand";
import { OrganizationBoundary } from "@/components/organization-boundary";
import { useBrandingTheme } from "@/components/organization/organization-theme";
import { LinkButton } from "@/components/mind/link-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/convex/_generated/api";
import { pauseSessionRecording, resetAnalytics } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { sidebarStartsOpen } from "@/lib/boot-script";
import { clearLocalDrafts } from "@/lib/local-draft";
import { mindLimited } from "@/lib/mind/release";
import { forgetPageQueries } from "@/lib/page-queries";

const mindHome = mindLimited ? "/mind/recipes" : "/mind";

type Context = FunctionReturnType<typeof api.mind.journey.getContext>;
type Mind = Extract<Context, { status: "ready" }> & { signOut: () => void };

const MindContext = createContext<Mind | null>(null);

export function useMind() {
  const mind = useContext(MindContext);
  if (!mind) throw new Error("useMind kræver MindShell");
  return mind;
}

export function PageSpinner({ label = "Indlæser" }: { label?: string }) {
  return (
    <div className="grid min-h-60 flex-1 place-items-center" role="status" aria-label={label}>
      <Spinner className="size-5" />
    </div>
  );
}

/** For pages whose subject is gone, for example right after it was deleted. */
export function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => router.replace(to), [router, to]);
  return <PageSpinner />;
}

function FullPage({ children }: { children: ReactNode }) {
  return <main className="grid min-h-svh place-items-center bg-background p-4">{children}</main>;
}

export function MindShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  // Staff data must not end up in a recording.
  useEffect(() => pauseSessionRecording(), []);

  async function signOut() {
    setSigningOut(true);
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error(result.error.message);
      resetAnalytics();
      clearLocalDrafts();
      forgetPageQueries();
      router.replace("/login?redirect=%2Fmind");
      router.refresh();
    } catch {
      setSigningOut(false);
      toast.error("Du kunne ikke logges ud. Kontrollér forbindelsen");
    }
  }

  if (signingOut) {
    return (
      <FullPage>
        <PageSpinner label="Logger ud" />
      </FullPage>
    );
  }
  return (
    <OrganizationBoundary
      required
      fallback={
        <FullPage>
          <PageSpinner />
        </FullPage>
      }
    >
      <MindFrame signOut={() => void signOut()}>{children}</MindFrame>
    </OrganizationBoundary>
  );
}

function MindFrame({ children, signOut }: { children: ReactNode; signOut: () => void }) {
  const { isAuthenticated } = useConvexAuth();
  const context = useQuery(api.mind.journey.getContext, isAuthenticated ? {} : "skip");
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
    return <NoAccess message={context.message} signOut={signOut} />;
  }
  const isMedia = pathname === "/mind/media";
  if (isMedia && !context.permissions.content) {
    return (
      <NoAccess
        message="Du har ikke adgang til Medier"
        canOpenEngine={context.hasEngine}
        signOut={signOut}
      />
    );
  }
  return (
    <MindContext.Provider value={{ ...context, signOut }}>
      {pathname === "/mind/welcome" || /^\/mind\/(modules\/[^/]+\/start|recipes\/[^/]+)\/?$/.test(pathname) ? (
        <main className="min-h-svh bg-background">{children}</main>
      ) : isMedia ? (
        <MediaFrame>{children}</MediaFrame>
      ) : (
        <Navigation>{children}</Navigation>
      )}
    </MindContext.Provider>
  );
}

function NoAccess({
  message,
  canOpenEngine = true,
  signOut,
}: {
  message: string;
  canOpenEngine?: boolean;
  signOut: () => void;
}) {
  return (
    <FullPage>
      <Empty className="max-w-md">
        <EmptyHeader>
          <EmptyTitle>Du kan ikke åbne SESAM MIND</EmptyTitle>
          <EmptyDescription>
            {message}. Spørg din leder, hvis du mener, det er en fejl.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex flex-wrap justify-center gap-2">
            {canOpenEngine ? <LinkButton href="/">Gå til forsiden</LinkButton> : null}
            <Button type="button" variant="outline" onClick={signOut}>
              Log ud
            </Button>
          </div>
        </EmptyContent>
      </Empty>
    </FullPage>
  );
}

/** The media page stands alone, in ENGINE's style and without the MIND sidebar. */
function MediaFrame({ children }: { children: ReactNode }) {
  const mind = useMind();
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="sticky top-0 z-40 border-b bg-background">
        <div className="mx-auto flex h-16 w-full max-w-page items-center gap-2 px-4 sm:px-6">
          <LinkButton href={mindHome} variant="outline" size="lg">
            <ArrowLeftIcon data-icon="inline-start" />
            {mindLimited ? "Opskrifter" : "SESAM MIND"}
          </LinkButton>
          {mind.hasEngine ? (
            <LinkButton href="/" variant="outline" size="lg">
              <ArrowLeftIcon data-icon="inline-start" />
              Gå til ENGINE
            </LinkButton>
          ) : (
            <Button type="button" variant="outline" size="lg" onClick={mind.signOut}>
              <LogOutIcon data-icon="inline-start" />
              Log ud
            </Button>
          )}
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-page flex-1 flex-col px-4 pt-6 pb-12 sm:px-6">
        {children}
      </main>
    </div>
  );
}

function useNavigation() {
  const mind = useMind();
  const pathname = usePathname();
  const item = (href: string, label: string, icon: typeof HouseIcon) => ({
    href,
    label,
    icon,
    active: href === "/mind" ? pathname === href : pathname.startsWith(href),
  });
  const recipes = item("/mind/recipes", "Opskrifter", BookOpenTextIcon);
  const journey = item("/mind/journey", "Mind Camp", MapIcon);
  const content = mind.permissions.content
    ? [
        item("/mind/program", "Onboardingplaner", NotebookPenIcon),
        item("/mind/media", "Medier", ImagesIcon),
      ]
    : [];
  if (mindLimited) return { main: [journey, recipes], manage: content };
  return {
    main: [
      item("/mind", "Hjem", HouseIcon),
      journey,
      item("/mind/courses", "Kurser", GraduationCapIcon),
      recipes,
      item("/mind/profile", "Profil", UserRoundIcon),
    ],
    manage: [
      ...(mind.showTeam ? [item("/mind/team", "Medarbejdere", UsersRoundIcon)] : []),
      ...(mind.permissions.announce ? [item("/mind/announcements", "Nyheder", MegaphoneIcon)] : []),
      ...content,
      ...(mind.permissions.settings
        ? [item("/mind/settings", "Databeskyttelse", ShieldCheckIcon)]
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
function isAllowed(pathname: string, mind: Mind) {
  if (pathname.startsWith("/mind/team/new")) return mind.permissions.people;
  if (pathname.startsWith("/mind/team")) return mind.showTeam;
  if (pathname.startsWith("/mind/announcements")) return mind.permissions.announce;
  if (pathname.startsWith("/mind/recipes/")) return mind.permissions.content;
  if (/^\/mind\/courses\/[^/]+\/./.test(pathname)) return mind.permissions.content;
  if (pathname.startsWith("/mind/program")) return mind.permissions.content;
  if (pathname.startsWith("/mind/settings")) return mind.permissions.settings;
  return true;
}

function Navigation({ children }: { children: ReactNode }) {
  const mind = useMind();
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
            href={mindHome}
            aria-label="SESAM MIND, hjem"
            className="flex min-h-11 items-center rounded-lg px-2 outline-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 focus-visible:ring-3 focus-visible:ring-ring"
          >
            <span className="group-data-[collapsible=icon]:hidden">
              <MindLogo />
            </span>
            <span className="hidden text-lg font-semibold group-data-[collapsible=icon]:block">
              M
            </span>
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <NavigationMenu items={main} label="SESAM MIND" />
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
            {mind.hasEngine ? (
              <SidebarMenuItem>
                <SidebarMenuButton
                  className="group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:justify-center"
                  size="lg"
                  tooltip="Gå til ENGINE"
                  render={<Link href="/" />}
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
                onClick={mind.signOut}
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
              href={mindHome}
              aria-label="SESAM MIND, hjem"
              className="flex min-h-11 items-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <MindLogo />
            </Link>
          </div>
          {mindLimited ? null : (
            <Link
              href="/mind/profile"
              className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring md:ml-auto"
            >
              <span className="hidden truncate sm:block">{mind.employee?.name ?? mind.userName}</span>
              <span className="sr-only sm:hidden">Profil</span>
              <PixelAvatar config={mind.avatar} className="size-12" />
            </Link>
          )}
        </header>
        {mind.isTestOrganization ? (
          <div className="px-4 pt-4">
            <Alert>
              <FlaskConicalIcon />
              <AlertTitle>Testorganisation</AlertTitle>
              <AlertDescription>Du kan ikke invitere medarbejdere her.</AlertDescription>
            </Alert>
          </div>
        ) : null}
        <div className="mx-auto flex w-full max-w-page flex-1 flex-col gap-8 px-5 pt-8 pb-12 sm:px-8 lg:px-12 lg:pt-11">
          {isAllowed(pathname, mind) ? children : <Redirect to={mindHome} />}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
