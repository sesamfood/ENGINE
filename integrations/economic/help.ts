import type { HelpGuide } from "@/components/help/help-types";

export const economicGuide: HelpGuide = {
  integration: "economic",
  slug: "e-conomic",
  label: "e-conomic",
  summary:
    "Se likviditetsoverblik, kommende betalinger og betalinger sendt til banken under Økonomi.",
  appHref: "/administration/integrations/economic",
  appLinkLabel: "Åbn e-conomic-indstillinger",
  sections: [
    {
      id: "forbind",
      title: "Forbind e-conomic",
      steps: [
        "Åbn Administration → Integrationer → e-conomic, og aktivér integrationen. Det kræver adgang til alle lokationer.",
        "Indsæt organisationens AppSecretToken i Appnøgle og AgreementGrantToken i Aftalenøgle, og vælg Forbind e-conomic.",
        "Nøglerne gemmes krypteret og vises ikke igen.",
        "Med en Superuser-adgang vises aftalens navn, nummer og grundvaluta. Med en Bogholder-adgang vises beløbene i DKK.",
      ],
    },
    {
      id: "indstillinger",
      title: "Vælg kassekladde og bankkonto",
      steps: [
        "Under Økonomi vælger du den kassekladde, hvor betalinger ligger, når de er eksporteret til banken.",
        "Bankkonto er kontonummeret for banken i kontoplanen, normalt 5820. Vælg Gem indstillinger.",
      ],
    },
    {
      id: "oekonomi",
      title: "Brug Økonomi",
      bullets: [
        "Kommende betalinger viser bogførte leverandørfakturaer, som ikke er betalt endnu, sorteret efter forfaldsdato. e-conomic viser ikke, om en betaling allerede ligger klar i betalingsmodulet.",
        "Sendt til banken viser posteringerne i den valgte kassekladde med bankkontoen som modkonto.",
        "Data hentes fra e-conomic, når siden åbnes, og når du vælger Opdatér.",
        "Siden kræver adgangen Se Økonomi og adgang til alle lokationer. Indtastning af banksaldo kræver Redigere banksaldo.",
      ],
    },
    {
      id: "likviditetsoverblik",
      title: "Brug likviditetsoverblikket",
      paragraphs: [
        "Likviditetsoverblikket under Økonomi viser den forventede banksaldo i dag og de næste 28 dage.",
      ],
      bullets: [
        "Vælg Indtast saldo, og skriv den aktuelle saldo fra netbanken. Prognosen starter med den. Den bogførte saldo i e-conomic bruges ikke, fordi den mangler betalinger, der ikke er bogført endnu.",
        "Indtast saldoen igen, når den er mere end en dag gammel. Bevægelser siden da er ikke med.",
        "Laveste saldo viser beløbet og dagen. Luft til kreditgrænsen er den laveste saldo plus kreditgrænsen.",
        "Tryk på en dag i tabellen for at se hver post og dens kilde. Poster med mærket Skøn er beregnet og ikke fakturaer eller faktisk salg.",
        "Læs advarslerne over grafen. De viser, hvilke data der mangler eller er gamle.",
      ],
    },
    {
      id: "likviditet-indstillinger",
      title: "Sæt likviditet op",
      steps: [
        "Vælg Likviditet under Økonomi. Det kræver adgangen Administrere likviditetsindstillinger og adgang til alle lokationer.",
        "Angiv kreditgrænsen. Skriv 0, hvis der ikke er en kassekredit.",
        "Tilføj en udbetaling for hver betalingstype. Angiv, hvornår pengene når banken, og hvor mange procent der trækkes fra i gebyr, provision eller husleje. Vælg Aldrig til banken for kontanter.",
        "Tilføj varekøb for de store leverandører som en andel af salget med en betalingsfrist.",
        "Sæt løn op med tillæg, betalingsdage og andele til skat og feriepenge. Grundlaget er vagterne i Workfeed.",
        "Tilføj momsbetalinger, faste udgifter og engangsbeløb. Vælg leverandøren på en fast udgift, hvis den også kommer som faktura, så den ikke tælles to gange.",
      ],
    },
    {
      id: "vedligehold",
      title: "Opdatér eller fjern",
      bullets: [
        "Opdatér forbindelse udskifter nøglerne. Forbinder du en anden aftale, nulstilles kassekladde, bankkonto og den indtastede banksaldo. Det sker også, hvis nøglerne ikke giver adgang til aftalenummeret.",
        "Fjern forbindelse sletter nøglerne og indstillingerne.",
      ],
    },
  ],
};
