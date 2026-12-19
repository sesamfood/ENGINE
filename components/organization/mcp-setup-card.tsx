"use client";

import { CheckIcon, ClipboardIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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

export function McpSetupCard() {
  const [mcpUrl] = useState(resolveMcpUrl);
  const [copied, setCopied] = useState(false);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      toast.success("MCP-adressen er kopieret");
      window.setTimeout(() => setCopied(false), 2000);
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
            content="MCP-serveren lader assistenten læse og ændre organisationens indstillinger, guide til de rigtige valg og springe utilgængelige indstillinger pænt over."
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
                  onClick={() => void copyUrl()}
                >
                  {copied ? (
                    <CheckIcon data-icon="inline-start" />
                  ) : (
                    <ClipboardIcon data-icon="inline-start" />
                  )}
                  {copied ? "Kopieret" : "Kopiér"}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>
              Du logger ind med din egen bruger, når du forbinder. Der skal ikke
              bruges en API-nøgle.
            </FieldDescription>
          </Field>
        </FieldGroup>

        <Tabs defaultValue="claude" appearance="spaced">
          <TabsList>
            <TabsTrigger value="claude">Claude</TabsTrigger>
            <TabsTrigger value="chatgpt">ChatGPT</TabsTrigger>
          </TabsList>

          <TabsContent value="claude">
            <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm leading-relaxed">
              <li>
                Åbn Claude, og gå til{" "}
                <span className="font-medium">Indstillinger → Connectors</span>.
              </li>
              <li>
                Vælg <span className="font-medium">Tilføj brugerdefineret connector</span>,
                og indsæt MCP-adressen ovenfor.
              </li>
              <li>
                Klik på <span className="font-medium">Forbind</span>, log ind, og
                godkend adgangen.
              </li>
            </ol>
          </TabsContent>

          <TabsContent value="chatgpt">
            <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm leading-relaxed">
              <li>
                Åbn ChatGPT, og gå til{" "}
                <span className="font-medium">
                  Indstillinger → Apps og forbindelser
                </span>
                . Vises brugerdefinerede forbindelser ikke, skal du først slå{" "}
                <span className="font-medium">Udviklertilstand</span> til under{" "}
                <span className="font-medium">Avancerede indstillinger</span>.
              </li>
              <li>
                Klik på <span className="font-medium">Opret</span>, giv
                forbindelsen et navn, indsæt MCP-adressen ovenfor, og vælg
                godkendelse med <span className="font-medium">OAuth</span>.
              </li>
              <li>Log ind, og godkend adgangen.</li>
            </ol>
          </TabsContent>
        </Tabs>

        <Alert>
          <AlertTitle>Tip til rettigheder og sikkerhed</AlertTitle>
          <AlertDescription>
            Assistenten kan det samme som den bruger, der forbinder: samme
            rolle, tilladelser og lokationer. Skal en integration eller et
            script have adgang uden en bruger, så brug en API-nøgle med
            Bearer-token i stedet.
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}
