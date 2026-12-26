import manifest from "@/app/manifest";

// Staff who save the page to their phone get SESAM MIND, not ENGINE.
export function GET() {
  return Response.json(
    {
      ...manifest(),
      id: "/mind",
      name: "SESAM MIND",
      short_name: "SESAM MIND",
      description: "Onboarding, vagter og nyheder for medarbejdere.",
      start_url: "/mind",
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
