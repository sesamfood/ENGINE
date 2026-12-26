"use client";

import { useConvexAuth } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowLeftIcon,
  HouseIcon,
  ImagesIcon,
  LogOutIcon,
  MapIcon,
  MegaphoneIcon,
  MenuIcon,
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
import { forgetPageQueries } from "@/lib/page-queries";
import { cn } from "@/lib/utils";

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
  return <main className="grid min-h-svh place-items-center bg-canvas p-4">{children}</main>;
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
      {pathname === "/mind/welcome" ? (
        <main className="min-h-svh bg-canvas">{children}</main>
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

/** The media page stands alone, in ENGINE's style and without the MIND navigation. */
function MediaFrame({ children }: { children: ReactNode }) {
  const mind = useMind();
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="sticky top-0 z-40 border-b bg-background">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center px-4 sm:px-6">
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
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 pt-6 pb-12 sm:px-6">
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
  return {
    main: [
      item("/mind", "Hjem", HouseIcon),
      item("/mind/journey", "Mind Camp", MapIcon),
      item("/mind/profile", "Profil", UserRoundIcon),
    ],
    manage: [
      ...(mind.showTeam ? [item("/mind/team", "Medarbejdere", UsersRoundIcon)] : []),
      ...(mind.permissions.announce ? [item("/mind/announcements", "Nyheder", MegaphoneIcon)] : []),
      ...(mind.permissions.content
        ? [
            item("/mind/program", "Onboardingplan", NotebookPenIcon),
            item("/mind/media", "Medier", ImagesIcon),
          ]
        : []),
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
            href="/mind"
            aria-label="SESAM MIND, hjem"
            className="flex min-h-11 items-center rounded-lg px-2 outline-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 focus-visible:ring-3 focus-visible:ring-ring"
          >
            <span className="group-data-[collapsible=icon]:hidden">
              <MindLogo />
            </span>
            <span className="hidden font-pixel text-primary group-data-[collapsible=icon]:block">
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
        <div className="flex flex-1 flex-col bg-canvas">
          <header className="flex h-14 shrink-0 items-center justify-between gap-3 bg-card px-4 md:h-16 md:bg-canvas">
            <SidebarTrigger size="icon-lg" className="hidden md:inline-flex" />
            <Link
              href="/mind"
              aria-label="SESAM MIND, hjem"
              className="flex min-h-11 items-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring md:hidden"
            >
              <MindLogo />
            </Link>
            <Link
              href="/mind/profile"
              className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <span className="hidden truncate sm:block">
                {mind.employee?.name ?? mind.userName}
              </span>
              <span className="sr-only sm:hidden">Profil</span>
              <PixelAvatar config={mind.employee?.avatar ?? null} className="size-10 bg-card" />
            </Link>
          </header>
          <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 pt-6 pb-mind-page sm:px-6 md:pt-2 md:pb-12">
            {mind.isTestOrganization ? (
              <p className="rounded-lg bg-paused px-4 py-2 text-sm font-medium text-paused-foreground">
                Testorganisation. Du kan ikke invitere medarbejdere her.
              </p>
            ) : null}
            {isAllowed(pathname, mind) ? children : <Redirect to="/mind" />}
          </div>
          <PhoneNavigation />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function PhoneNavigation() {
  const { main, manage } = useNavigation();
  const { setOpenMobile } = useSidebar();
  const items = manage.length ? [main[0], main[1], manage[0]] : main;
  const style =
    "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-xs font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring";
  return (
    <nav
      aria-label="Genveje"
      className="fixed inset-x-0 bottom-0 z-30 flex h-mind-nav items-start gap-1 border-t bg-card px-2 pt-1 md:hidden"
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={cn(style, item.active ? "text-primary" : "text-muted-foreground")}
        >
          <item.icon className="size-6" aria-hidden="true" />
          {item.label}
        </Link>
      ))}
      {manage.length ? (
        <button
          type="button"
          onClick={() => setOpenMobile(true)}
          className={cn(style, "text-muted-foreground")}
        >
          <MenuIcon className="size-6" aria-hidden="true" />
          Menu
        </button>
      ) : null}
    </nav>
  );
}
