"use client";

import { CheckIcon, ClipboardIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function resolveMcpUrl() {
  if (typeof window !== "undefined" && window.location.origin) {
    return `${window.location.origin}/api/mcp`;
  }
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (siteUrl) {
    return `${siteUrl.replace(/\/$/, "")}/api/mcp`;
  }
  return "/api/mcp";
}

function buildClaudeConfig(mcpUrl: string) {
  return JSON.stringify(
    {
      mcpServers: {
        settings: {
          url: mcpUrl,
          headers: {
            Authorization: "Bearer <din-api-nøgle>",
          },
        },
      },
    },
    null,
    2,
  );
}

export function McpSetupCard() {
  const [mcpUrl] = useState(resolveMcpUrl);
  const [copiedKey, setCopiedKey] = useState<"url" | "claude" | null>(null);

  const claudeConfig = buildClaudeConfig(mcpUrl);

  async function copyText(key: "url" | "claude", value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(`${label} er kopieret`);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      toast.error("Kunne ikke kopiere til udklipsholderen");
    }
  }

  return (
    <Card>
      <CardHeader appearance="relaxed">
        <div className="flex items-center gap-1.5">
          <CardTitle>Opsætning af MCP i Claude eller ChatGPT</CardTitle>
          <HelpTooltip
            label="Om MCP-serveren"
            content="MCP-serveren bruger din API-nøgle til at læse og ændre organisationens indstillinger, guide til de rigtige valg og springe utilgængelige indstillinger pænt over."
          />
        </div>
        <CardDescription>
          Forbind din foretrukne AI-assistent til organisationens MCP-server for
          at få hjælp til at opsætte og ændre indstillinger.
        </CardDescription>
      </CardHeader>
      <CardContent appearance="stacked" className="flex min-w-0 flex-col">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="mcp-endpoint-url">MCP-adresse</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="mcp-endpoint-url"
                readOnly
                value={mcpUrl}
                aria-label="MCP-adresse"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  variant="outline"
                  onClick={() => void copyText("url", mcpUrl, "MCP-adressen")}
                >
                  {copiedKey === "url" ? (
                    <CheckIcon data-icon="inline-start" />
                  ) : (
                    <ClipboardIcon data-icon="inline-start" />
                  )}
                  {copiedKey === "url" ? "Kopieret" : "Kopiér"}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>
              Godkendelse sker med din API-nøgle som Bearer-token i headeren{" "}
              <code className="font-mono text-xs">
                Authorization: Bearer &lt;din-api-nøgle&gt;
              </code>
              .
            </FieldDescription>
          </Field>
        </FieldGroup>

        <Tabs defaultValue="claude" appearance="spaced">
          <TabsList>
            <TabsTrigger value="claude">Claude</TabsTrigger>
            <TabsTrigger value="chatgpt">ChatGPT</TabsTrigger>
          </TabsList>

          <TabsContent value="claude">
            <div className="flex min-w-0 flex-col gap-4">
              <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm leading-relaxed">
              <li>
                Opret en ny API-nøgle øverst på denne side, og vælg de
                tilladelser, Claude må ændre (fx{" "}
                <span className="font-medium">
                  Administrere organisationsindstillinger
                </span>
                , <span className="font-medium">Administrere katalog</span>{" "}
                eller <span className="font-medium">Administrere integrationer</span>
                ). Vælg <span className="font-medium">Alle lokationer</span>,
                hvis nøglen også skal dække organisationsdækkende indstillinger.
              </li>
              <li>
                Åbn Claude-appen eller Claude på web, og gå til{" "}
                <span className="font-medium">Indstillinger → Connectors</span>{" "}
                (eller <span className="font-medium">Tilføj brugerdefineret connector</span>).
              </li>
              <li>
                Indsæt MCP-adressen ovenfor, og angiv godkendelse med din
                API-nøgle som Bearer-token.
              </li>
              <li>
                Bruger du Claude Desktop med konfigurationsfil, kan du i stedet
                indsætte blokken herunder i{" "}
                <code className="font-mono text-xs">
                  claude_desktop_config.json
                </code>{" "}
                og erstatte <code className="font-mono text-xs">&lt;din-api-nøgle&gt;</code>:
              </li>
            </ol>

            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  claude_desktop_config.json
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void copyText(
                      "claude",
                      claudeConfig,
                      "Claude-konfigurationen",
                    )
                  }
                >
                  {copiedKey === "claude" ? (
                    <CheckIcon data-icon="inline-start" />
                  ) : (
                    <ClipboardIcon data-icon="inline-start" />
                  )}
                  {copiedKey === "claude" ? "Kopieret" : "Kopiér JSON"}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-lg border bg-muted p-4 font-mono text-xs leading-relaxed">
                <code>{claudeConfig}</code>
              </pre>
            </div>
            </div>
          </TabsContent>

          <TabsContent value="chatgpt">
            <div className="flex min-w-0 flex-col gap-4">
              <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm leading-relaxed">
              <li>
                Opret en ny API-nøgle øverst på denne side med de tilladelser,
                ChatGPT må administrere, og kopiér nøglen.
              </li>
              <li>
                Åbn ChatGPT, og gå til{" "}
                <span className="font-medium">
                  Indstillinger → Apps og forbindelser
                </span>
                . Hvis muligheden for brugerdefinerede MCP-forbindelser ikke
                vises, skal du først slå{" "}
                <span className="font-medium">Udviklertilstand</span> til under{" "}
                <span className="font-medium">Avancerede indstillinger</span>.
              </li>
              <li>
                Klik på <span className="font-medium">Opret</span> for at
                tilføje en ny MCP-server, giv forbindelsen et navn, og indsæt
                MCP-adressen ovenfor.
              </li>
              <li>
                Vælg godkendelse med <span className="font-medium">API-nøgle / Bearer-token</span>,
                og indsæt din API-nøgle (eller tilføj headeren{" "}
                <code className="font-mono text-xs">
                  Authorization: Bearer &lt;din-api-nøgle&gt;
                </code>
                ).
              </li>
              <li>
                Gem forbindelsen, start en ny chat, og bed ChatGPT om at
                gennemgå eller opsætte organisationens indstillinger — den vil
                spørge ind til dine valg og forhåndsvise ændringer, før de gemmes.
              </li>
            </ol>
            </div>
          </TabsContent>
        </Tabs>

        <Alert>
          <AlertTitle>Tip til rettigheder og sikkerhed</AlertTitle>
          <AlertDescription>
            Assistenten kan kun se og ændre de indstillinger, som både jeres
            abonnement og API-nøglens tilladelser giver adgang til. Manglende
            rettigheder eller utilgængelige funktioner springes pænt over.
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}
