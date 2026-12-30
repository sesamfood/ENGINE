import { featureLabels, type FeatureId } from "../features";
import { integrationRegistry, type IntegrationId } from "../../integrations/registry";
import type { PermissionId } from "../auth-permissions";
import { DEFAULT_COUNT_SCHEDULE } from "../count-window";
import { DEFAULT_TIME_ZONE } from "../date";
import { defaultExpenseCategories, MAX_EXPENSE_CATEGORIES } from "../expenses";
import { kioskDestinations } from "../kiosk";
import {
  DEFAULT_BUFFER_PERCENT,
  DEFAULT_COVERAGE_DAYS,
} from "../ordering-forecast";
import { defaultSidebarOrder } from "../sidebar-navigation";
import { targetableMetrics } from "../dashboard/registry";
import { DEFAULT_UNIT_SYSTEM, PRODUCT_TYPES } from "../unit-system";

export type SettingsCategoryId =
  | "organisation"
  | "drift"
  | "app"
  | "data-og-integrationer";

export const SETTINGS_SECTION_IDS = [
  "features",
  "appearance",
  "sidebar",
  "schedule",
  "catalog",
  "ordering",
  "transfers",
  "expenses",
  "dateLabels",
  "count",
  "countSalesSource",
  "goodsReceipts",
  "waste",
  "foodSafety",
  "staffFood",
  "kiosk",
  "feedback",
  "manager",
  "integrations",
  "integration.onlinepos",
  "integration.economic",
  "cashForecast",
  "integration.abcatering",
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export type SettingsFieldDefinition = {
  name: string;
  type: string;
  description: string;
  defaultValue?: unknown;
  constraints?: string;
  allowedValues?: readonly string[];
  guidance: string;
};

export type SettingsSectionGuidance = {
  whenToUse: string;
  questionsToAsk: readonly string[];
  recommendedDefaults: string;
  caveats?: readonly string[];
};

export type SettingsSectionDefinition = {
  id: SettingsSectionId;
  title: string;
  category: SettingsCategoryId;
  scope: "organization" | "location";
  feature?: FeatureId;
  integration?: IntegrationId;
  requiresConnectedIntegration?: boolean;
  requiredPermissions: readonly PermissionId[];
  /** Optional alternative read permission if different from write permission. */
  readPermissions?: readonly PermissionId[];
  requiresAllLocations?: boolean;
  summary: string;
  guidance: SettingsSectionGuidance;
  fields: readonly SettingsFieldDefinition[];
};

const featureIdsList = Object.keys(featureLabels) as FeatureId[];
const kioskPageIdsList = kioskDestinations.map((item) => item.id);
const targetableMetricIdsList = targetableMetrics.map((item) => item.id);
const productTypeIdsList = PRODUCT_TYPES.map((item) => item.value);

export const FOOD_SAFETY_PAGES = [
  "foodSafety.today",
  "foodSafety.overview",
  "foodSafety.traceability",
  "foodSafety.documentation",
  "foodSafety.allergens",
  "foodSafety.guidance",
] as const;

export const SETTINGS_CATALOG: readonly SettingsSectionDefinition[] = [
  {
    id: "features",
    title: "Funktioner (moduler)",
    category: "organisation",
    scope: "organization",
    requiredPermissions: ["organization.settings"],
    summary:
      "Slår organisationens hovedmoduler til eller fra inden for det, abonnementet giver adgang til.",
    guidance: {
      whenToUse:
        "Brug som første trin ved opsætning af en ny organisation for at skjule moduler, kæden endnu ikke bruger.",
      questionsToAsk: [
        "Hvilke driftsmoduler skal medarbejderne bruge i hverdagen (fx Count, Waste, Bestilling, Transfer, Food safety, Staff food, Datomærkning, Varemodtagelse, Udgift, Salg, Medarbejdere, Dashboard, SESAM FAMILY, SESAM HQ)?",
        "Skal visse moduler først slås til senere, når lokationerne er klar?",
      ],
      recommendedDefaults:
        "Slå kun de moduler til, kæden faktisk vil bruge fra dag ét, så sidemenu og brugerflade forbliver enkle. Moduler kan altid slås til igen uden datatab.",
      caveats: [
        "Et modul, der ikke er en del af organisationens abonnement, kan ikke aktiveres.",
        "Deaktivering skjuler modulet i daglig brug, men sletter ikke historik eller indstillinger.",
      ],
    },
    fields: featureIdsList.map((featureId) => ({
      name: featureId,
      type: "boolean",
      description: `Slår modulet ${featureLabels[featureId]} til (true) eller fra (false).`,
      defaultValue: true,
      guidance: `Sæt til false hvis organisationen ikke bruger ${featureLabels[featureId]}.`,
    })),
  },
  {
    id: "appearance",
    title: "Udseende",
    category: "organisation",
    scope: "organization",
    requiredPermissions: ["organization.settings"],
    summary:
      "Tilpasser organisationens farvetema (automatisk ud fra brandfarver eller fuldt tilpasset farvepalette) og den fælles del af brugernes e-mailsignatur.",
    guidance: {
      whenToUse:
        "Når organisationen vil tilpasse appens farver til sin egen visuelle identitet (white-label).",
      questionsToAsk: [
        "Har I en primær brandfarve (hex-kode), eller skal appen bruge standardfarverne?",
        "Vil I bruge automatisk tilstand (3 farver, hvor resten beregnes med læsbar kontrast) eller fuld tilpasset palette (9 farver)?",
        "Hvilket firmanavn, hvilken hjemmeside og hvilket slogan skal stå i brugernes e-mailsignatur?",
      ],
      recommendedDefaults:
        "Brug mode='automatic' med en tydelig primary-farve, mørk foreground (#18181B) og lys background (#FFFFFF). Det sikrer god kontrast uden manuel farvejustering.",
      caveats: [
        "Alle farver skal være 6-cifrede hex-koder (#RRGGBB) og opfylde kontrastkravene.",
        "Logo og bredt logo kan uploades via operationerne organization.generateLogoUploadUrl + organization.setLogo / organization.setWideLogo.",
      ],
    },
    fields: [
      {
        name: "mode",
        type: '"automatic" | "custom"',
        description: "Vælger mellem automatisk beregnet tema og fuldt brugerdefineret tema.",
        defaultValue: "automatic",
        allowedValues: ["automatic", "custom"],
        guidance: "Vælg 'automatic' for de fleste organisationer.",
      },
      {
        name: "primary",
        type: "string (#RRGGBB)",
        description: "Primær brandfarve til knapper og fremhævelser.",
        defaultValue: "#4F46E5",
        constraints: "Gyldig 6-cifret hex-farve.",
        guidance: "Brug organisationens primære signaturfarve med god læsbarhed.",
      },
      {
        name: "foreground",
        type: "string (#RRGGBB)",
        description: "Primær tekstfarve.",
        defaultValue: "#18181B",
        constraints: "Skal have tilstrækkelig kontrast mod background.",
        guidance: "Brug en mørk neutral farve på lys baggrund.",
      },
      {
        name: "background",
        type: "string (#RRGGBB)",
        description: "Hovedbaggrundsfarve.",
        defaultValue: "#FFFFFF",
        constraints: "Skal have tilstrækkelig kontrast mod foreground.",
        guidance: "Hold baggrunden lys og rolig til tablet- og desktopbrug.",
      },
      {
        name: "primaryForeground",
        type: "string (#RRGGBB)",
        description: "Tekstfarve oven på primary (kun i mode='custom').",
        constraints: "Påkrævet ved mode='custom'.",
        guidance: "Vælg hvid eller meget mørk tekst afhængigt af primary-farvens lysstyrke.",
      },
      {
        name: "surface",
        type: "string (#RRGGBB)",
        description: "Baggrundsfarve til kort og paneler (kun i mode='custom').",
        constraints: "Påkrævet ved mode='custom'.",
        guidance: "Brug hvid eller en anelse lysere/mørkere tone end background.",
      },
      {
        name: "muted",
        type: "string (#RRGGBB)",
        description: "Nedtonet fladefarve (kun i mode='custom').",
        constraints: "Påkrævet ved mode='custom'.",
        guidance: "Brug en neutral gråtone til sekundære overflader.",
      },
      {
        name: "mutedForeground",
        type: "string (#RRGGBB)",
        description: "Sekundær tekstfarve (kun i mode='custom').",
        constraints: "Påkrævet ved mode='custom'.",
        guidance: "Skal stadig være let at læse på både background og surface.",
      },
      {
        name: "accent",
        type: "string (#RRGGBB)",
        description: "Hover- og markeringsfarve (kun i mode='custom').",
        constraints: "Påkrævet ved mode='custom'.",
        guidance: "Hold den diskret, så fokus og valgt tilstand er tydelige.",
      },
      {
        name: "border",
        type: "string (#RRGGBB)",
        description: "Kantfarve til kort og inputfelter (kun i mode='custom').",
        constraints: "Påkrævet ved mode='custom'.",
        guidance: "Brug en blød neutral kantfarve med tydelig adskillelse.",
      },
      {
        name: "signatureCompany",
        type: "string",
        description: "Firmanavn i brugernes e-mailsignatur. Tomt bruger organisationens navn.",
        defaultValue: "",
        constraints: "Højst 80 tegn.",
        guidance: "Udfyld kun, hvis firmanavnet skal skrives anderledes end organisationens navn.",
      },
      {
        name: "signatureWebsite",
        type: "string",
        description: "Hjemmeside i brugernes e-mailsignatur. Tomt udelader linjen.",
        defaultValue: "",
        constraints: "Højst 80 tegn. Et domæne som eksempel.dk, eventuelt med sti.",
        guidance: "Skriv adressen uden https://.",
      },
      {
        name: "signatureSlogan",
        type: "string",
        description: "Slogan nederst i brugernes e-mailsignatur. Tomt udelader linjen.",
        defaultValue: "",
        constraints: "Højst 80 tegn.",
        guidance: "Hold det kort. Det vises med store bogstaver.",
      },
    ],
  },
  {
    id: "sidebar",
    title: "Sidemenu",
    category: "app",
    scope: "organization",
    requiredPermissions: ["organization.settings"],
    summary: 
      "Bestemmer rækkefølgen af menupunkterne i organisationens sidemenu, og hvilke der er skjult.",
    guidance: {
      whenToUse:
        "Når organisationen ønsker at placere de vigtigste daglige arbejdsgange øverst i navigationen eller skjule menupunkter, den ikke bruger.",
      questionsToAsk: [
        "Hvilke 3–5 funktioner bruger medarbejderne oftest i hverdagen?",
        "Skal Dashboard og daglige opgaver ligge øverst, og Administration nederst?",
        "Er der menupunkter, som skal skjules for hele organisationen?",
      ],
      recommendedDefaults:
        "Placér de mest brugte driftsmoduler (fx Dashboard, Bestilling, Count, Waste, Food safety) øverst og Administration nederst.",
      caveats: [
        "itemOrder skal indeholde alle sidemenupunkter præcis én gang (brug list_reference_options med kind='sidebarItems' for den komplette liste).",
        "hiddenItems skjuler kun menupunkter. Det ændrer ikke adgang, og siderne kan stadig åbnes via links. Brug sektionen features til at slå en funktion helt fra.",
      ],
    },
    fields: [
      {
        name: "itemOrder",
        type: "string[]",
        description: "Komplet ordnet liste over alle sidemenupunkter.",
        defaultValue: defaultSidebarOrder,
        allowedValues: defaultSidebarOrder,
        constraints: `Skal indeholde alle ${defaultSidebarOrder.length} punkter præcis én gang.`,
        guidance: "Sæt de hyppigst brugte funktioner først.",
      },
      {
        name: "hiddenItems",
        type: "string[]",
        description:
          "Menupunkter, der er skjult i sidemenuen for hele organisationen, også i kiosktilstand.",
        defaultValue: [],
        allowedValues: defaultSidebarOrder,
        constraints: "Listen erstatter de nuværende skjulte punkter. En tom liste viser alle.",
        guidance: "Skjul kun punkter, som ingen i organisationen skal finde via menuen.",
      },
    ],
  },
  {
    id: "schedule",
    title: "Tidszone og vagtplan",
    category: "drift",
    scope: "organization",
    feature: "employees",
    requiredPermissions: ["organization.settings"],
    summary:
      "Indstiller organisationens standardtidszone, som bruges af vagtplan, Count-vinduer og dashboards for lokationer uden egen tidszone.",
    guidance: {
      whenToUse:
        "Altid ved opstart af en ny organisation eller når kæden opererer i en anden tidszone end Europe/Copenhagen.",
      questionsToAsk: [
        "Hvilken tidszone ligger størstedelen af organisationens lokationer i?",
      ],
      recommendedDefaults:
        "Europe/Copenhagen for danske kæder; ellers den primære IANA-tidszone (fx Europe/Stockholm, Europe/London).",
      caveats: [
        "Ændring af tidszone markerer dashboard-opsummeringer til genberegning og påvirker lokationer uden egen tidszone.",
      ],
    },
    fields: [
      {
        name: "timeZone",
        type: "string (IANA time zone)",
        description: "Organisationens standardtidszone.",
        defaultValue: DEFAULT_TIME_ZONE,
        constraints: "Gyldigt IANA-tidszonenavn, fx 'Europe/Copenhagen'.",
        guidance: "Vælg altid en rigtig IANA-tidszone, ikke UTC-offset, så sommertid håndteres korrekt.",
      },
    ],
  },
  {
    id: "catalog",
    title: "Produkter og katalog",
    category: "drift",
    scope: "organization",
    requiredPermissions: ["catalog.manage"],
    summary:
      "Styrer emballagefelter, enhedssystem (metrisk/imperial) og hvilke produkttyper der er aktiveret i kataloget.",
    guidance: {
      whenToUse:
        "Konfigurér tidligt før der oprettes produkter, fordi enhedssystem og produkttyper låses når produkter bruger dem.",
      questionsToAsk: [
        "Bruger I metriske enheder (g/kg, ml/L) eller imperiale enheder (oz/lb, fl oz/cup)?",
        "Skal alle produkttyper (Standard/dry, Væske/wet, Styk/piece) være aktive, eller vil I forenkle kataloget?",
        "Har I brug for at registrere emballage/forpakning på produkter?",
      ],
      recommendedDefaults:
        "Metrisk enhedssystem ({ mode: 'metric', drySystem: 'metric', wetSystem: 'metric' }), packagingEnabled: false, og ingen deaktiverede produkttyper.",
      caveats: [
        "Enhedssystemet for dry eller wet kan IKKE ændres, når der allerede findes produkter med typen.",
        "En produkttype kan IKKE slås fra, hvis der allerede findes produkter med typen. Mindst én produkttype skal altid være aktiv.",
      ],
    },
    fields: [
      {
        name: "packagingEnabled",
        type: "boolean",
        description: "Aktiverer emballagefelter på produkter i kataloget.",
        defaultValue: false,
        guidance: "Slå kun til hvis organisationen aktivt tracker emballage eller forpakning.",
      },
      {
        name: "unitSystem",
        type: "{ mode: 'metric' | 'imperial' | 'custom', drySystem: 'metric' | 'imperial', wetSystem: 'metric' | 'imperial' }",
        description: "Standard-enhedssystem for tørvarer (dry) og væsker (wet).",
        defaultValue: DEFAULT_UNIT_SYSTEM,
        guidance: "Brug mode='metric' i Europa. Brug mode='custom' kun hvis tørvarer og væsker bruger forskellige systemer.",
      },
      {
        name: "disabledProductTypes",
        type: "Array<'dry' | 'wet' | 'piece'>",
        description: "Produkttyper som skal være skjult ved oprettelse af nye produkter.",
        defaultValue: [],
        allowedValues: productTypeIdsList,
        constraints: "Mindst én produkttype skal forblive aktiv.",
        guidance: "Lad listen være tom medmindre kæden bevidst vil begrænse valgmulighederne.",
      },
    ],
  },
  {
    id: "ordering",
    title: "Bestilling",
    category: "drift",
    scope: "organization",
    feature: "ordering",
    requiredPermissions: ["organization.settings"],
    readPermissions: ["organization.settings", "ordering.plan"],
    summary:
      "Styrer bestillingsflowet (leverandørvalg, opskrifter) samt forbrugsprognosens dækningsdage og sikkerhedsbuffer.",
    guidance: {
      whenToUse:
        "Når organisationen bruger Bestilling til at planlægge og afgive leverandørordrer.",
      questionsToAsk: [
        "Skal brugeren vælge leverandør først, når en bestilling oprettes?",
        "Skal opskrifter (interne halvfabrikata) kunne medtages i bestillinger?",
        "Hvor mange dages forbrug skal en bestilling som udgangspunkt dække (1–28 dage), og hvor stor en sikkerhedsbuffer (0–100 %) ønsker I?",
      ],
      recommendedDefaults:
        `chooseSupplierFirst: true, includeRecipes: false, coverageDays: ${DEFAULT_COVERAGE_DAYS}, bufferPercent: ${DEFAULT_BUFFER_PERCENT}.`,
    },
    fields: [
      {
        name: "includeRecipes",
        type: "boolean",
        description: "Tillader at opskrifter/tilberedninger kan vælges i bestillinger.",
        defaultValue: false,
        guidance: "Slå til hvis lokationer bestiller færdigtilberedte opskrifter fra fx et centralkøkken.",
      },
      {
        name: "chooseSupplierFirst",
        type: "boolean",
        description: "Viser leverandørvalg som første trin i bestillingsflowet.",
        defaultValue: true,
        guidance: "Anbefales som true for hurtigere bestilling pr. leverandør.",
      },
      {
        name: "coverageDays",
        type: "integer (1–28)",
        description: "Antal dage prognosen beregner behov for.",
        defaultValue: DEFAULT_COVERAGE_DAYS,
        constraints: "Heltal mellem 1 og 28.",
        guidance: "Sæt til det typiske interval mellem leveringer (fx 3–7 dage).",
      },
      {
        name: "bufferPercent",
        type: "integer (0–100)",
        description: "Procentvis sikkerhedsbuffer oven i forventet forbrug.",
        defaultValue: DEFAULT_BUFFER_PERCENT,
        constraints: "Heltal mellem 0 og 100.",
        guidance: "Brug fx 10–20 % for at undgå udsolgte varer uden at skabe unødigt Waste.",
      },
    ],
  },
  {
    id: "transfers",
    title: "Transfer",
    category: "drift",
    scope: "organization",
    feature: "transfers",
    requiredPermissions: ["organization.settings"],
    summary: "Indstiller hvor mange dage frem i tiden en transferdato må planlægges.",
    guidance: {
      whenToUse:
        "Når lokationer flytter varer mellem hinanden med Transfer.",
      questionsToAsk: [
        "Skal medarbejdere kunne oprette transfers frem i tiden, eller kun for i dag?",
        "Hvis fremtidige transfers tillades, hvor mange dage frem giver mening (fx 7 eller 14 dage)?",
      ],
      recommendedDefaults:
        "maxFutureDays: 0 (kun i dag) for stram kontrol, eller 7–14 dage hvis transfers planlægges på forhånd.",
    },
    fields: [
      {
        name: "maxFutureDays",
        type: "integer (0–365)",
        description: "Maksimalt antal dage frem i tiden en transferdato må ligge.",
        defaultValue: 0,
        constraints: "Heltal mellem 0 og 365.",
        guidance: "Brug 0 for at undgå fejlregistreringer frem i tiden, eller 7–30 hvis kæden forudplanlægger transfers.",
      },
    ],
  },
  {
    id: "expenses",
    title: "Udgift",
    category: "drift",
    scope: "organization",
    feature: "expenses",
    requiredPermissions: ["expenses.settings"],
    requiresAllLocations: true,
    summary:
      "Indstiller e-mailmodtagere for udgiftsbilag samt hvilke udgiftskategorier medarbejderne kan vælge.",
    guidance: {
      whenToUse:
        "Når lokationer registrerer kontante eller mindre udgifter og sender bilag til bogholderiet.",
      questionsToAsk: [
        "Hvilken e-mailadresse (fx bogholderi eller bilagsindbakke) skal modtage udgifter i Til, og skal nogen på CC/BCC?",
        "Hvilke udgiftskategorier skal være tilgængelige for medarbejderne?",
      ],
      recommendedDefaults:
        "Angiv bogholderiets bilags-e-mail i `to` og brug standardkategorierne (eller tilpas labels til jeres kontoplan).",
      caveats: [
        "Hvis cc eller bcc angives, skal to indeholde mindst én e-mailadresse.",
        `Der skal være mellem 1 og ${MAX_EXPENSE_CATEGORIES} kategorier, og mindst én kategori skal have enabled: true.`,
        "Kræver adgang til alle lokationer.",
      ],
    },
    fields: [
      {
        name: "to",
        type: "string[] (emails)",
        description: "Primære e-mailmodtagere for registrerede udgifter.",
        defaultValue: [],
        guidance: "Indtast typisk bogholderiets indbakke eller e-conomic bilagsmail.",
      },
      {
        name: "cc",
        type: "string[] (emails)",
        description: "CC-modtagere.",
        defaultValue: [],
        guidance: "Brug kun hvis fx driftsleder skal have kopi.",
      },
      {
        name: "bcc",
        type: "string[] (emails)",
        description: "BCC-modtagere.",
        defaultValue: [],
        guidance: "Valgfri skjult kopi til arkiv.",
      },
      {
        name: "categories",
        type: "Array<{ id: string, label: string, enabled: boolean }>",
        description: "Udgiftskategorier som vises i udgiftsformularen.",
        defaultValue: defaultExpenseCategories,
        constraints: `1–${MAX_EXPENSE_CATEGORIES} kategorier, unikke id'er (^[a-zA-Z0-9_-]{1,100}$) og unikke labels (1–100 tegn). Mindst én aktiv.`,
        guidance: "Hold listen kort og genkendelig for personalet i restauranten.",
      },
    ],
  },
  {
    id: "dateLabels",
    title: "Datomærkning",
    category: "drift",
    scope: "location",
    feature: "dateLabels",
    requiredPermissions: ["catalog.manage"],
    readPermissions: ["dateLabels.print", "organization.settings"],
    summary:
      "Indstiller pr. lokation hvilke produkter der vises på Datomærkning, og om klokkeslæt printes på etiketterne.",
    guidance: {
      whenToUse:
        "Når en lokation printer datoetiketter og enten vil vise alle produkter eller afgrænse til bestemte kategorier/produkter.",
      questionsToAsk: [
        "Hvilken lokation vil I opsætte Datomærkning for?",
        "Skal alle lokationens aktive produkter vises ('all'), eller kun udvalgte kategorier/produkter ('selected')?",
        "Skal etiketten indeholde klokkeslæt ud over dato (includeTime)?",
      ],
      recommendedDefaults:
        "mode: 'all' for enkel opstart; includeTime: false medmindre fødevarekontrol eller kort holdbarhed kræver klokkeslæt.",
      caveats: [
        "Kræver locationId.",
        "I mode='all' ryddes categoryIds, productIds og excludedProductIds automatisk.",
        "Et produkt kan ikke både være i productIds og excludedProductIds.",
      ],
    },
    fields: [
      {
        name: "mode",
        type: '"all" | "selected"',
        description: "Vis alle aktive produkter eller kun udvalgte kategorier/produkter.",
        defaultValue: "all",
        allowedValues: ["all", "selected"],
        guidance: "Vælg 'selected' hvis lokationen har mange varer, der aldrig skal datomærkes.",
      },
      {
        name: "categoryIds",
        type: "string[] (category IDs)",
        description: "Kategorier som vises når mode='selected'.",
        defaultValue: [],
        constraints: "Højst 200 kategorier.",
        guidance: "Brug kategorier som hovedfilter for nem vedligeholdelse.",
      },
      {
        name: "productIds",
        type: "string[] (product IDs)",
        description: "Enkeltprodukter der inkluderes ekstra når mode='selected'.",
        defaultValue: [],
        constraints: "productIds + excludedProductIds må højst være 500 i alt.",
        guidance: "Brug til enkelttilføjelser uden for de valgte kategorier.",
      },
      {
        name: "excludedProductIds",
        type: "string[] (product IDs)",
        description: "Enkeltprodukter der skjules fra valgte kategorier når mode='selected'.",
        defaultValue: [],
        constraints: "Må ikke overlappe med productIds.",
        guidance: "Brug til at fjerne få undtagelser fra en ellers relevant kategori.",
      },
      {
        name: "includeTime",
        type: "boolean",
        description: "Om klokkeslæt skal med på datoetiketten.",
        defaultValue: false,
        guidance: "Slå til hvis I arbejder med varer med timebaseret holdbarhed.",
      },
    ],
  },
  {
    id: "count",
    title: "Count",
    category: "drift",
    scope: "organization",
    feature: "count",
    requiredPermissions: ["count.settings"],
    summary:
      "Indstiller Count-tidsplanen (månedlig eller fast interval) samt regler for optælling uden for Count-vinduet og låsning af andre funktioner.",
    guidance: {
      whenToUse:
        "Når organisationen laver lageroptælling (Count) på faste tidspunkter.",
      questionsToAsk: [
        "Hvor ofte tæller I lager — månedligt (fx sidste dag i måneden) eller med et fast antal dages interval (fx hver 7. eller 14. dag)?",
        "Må medarbejdere tælle uden for det planlagte Count-vindue (allowOutsideWindow)?",
        "Skal andre driftsfunktioner låses, mens et Count-vindue er åbent (lockOtherFeaturesDuringCount), eller skal Count være afsluttet før åbning (requireCountBeforeOpening)?",
      ],
      recommendedDefaults:
        "Månedlig optælling den sidste dag i måneden (countSchedule: { type: 'monthly', day: 0 }), allowOutsideWindow: false, lockOtherFeaturesDuringCount: false, requireCountBeforeOpening: false.",
      caveats: [
        "lockOtherFeaturesDuringCount blokerer bl.a. Waste, Transfer og andre registreringer i Count-vinduet — slå kun til hvis kæden ønsker striks lagerdisciplin.",
      ],
    },
    fields: [
      {
        name: "allowOutsideWindow",
        type: "boolean",
        description: "Tillader at lokationer kan gennemføre Count uden for det planlagte Count-vindue.",
        defaultValue: false,
        guidance: "Hold false for ensartede opgørelsestidspunkter; brug ekstra Counts til enkeltstående undtagelser. Når den er true, gælder en Count registreret før vinduet som periodens Count; count.openScheduled kan åbne perioden igen.",
      },
      {
        name: "lockOtherFeaturesDuringCount",
        type: "boolean",
        description: "Låser øvrige funktioner mens et planlagt Count-vindue er åbent.",
        defaultValue: false,
        guidance: "Slå kun til hvis lokationerne skal færdiggøre Count før anden drift må registreres.",
      },
      {
        name: "requireCountBeforeOpening",
        type: "boolean",
        description: "Kræver gennemført Count før lokationen åbner efter et Count-vindue.",
        defaultValue: false,
        guidance: "God til kæder med stram opfølgning på rettidig optælling.",
      },
      {
        name: "countSchedule",
        type: "{ type: 'monthly', day: number (0–31) } | { type: 'interval', intervalDays: number, anchorDate: 'YYYY-MM-DD' }",
        description: "Plan for hvornår Count-vinduet åbner.",
        defaultValue: DEFAULT_COUNT_SCHEDULE,
        constraints: "Ved monthly betyder day=0 sidste dag i måneden (1–31 er dag i måneden). Ved interval skal intervalDays være et positivt heltal og anchorDate en gyldig dato.",
        guidance: "Vælg monthly med day=0 til månedsluk, eller interval med intervalDays=7/14 til ugentlig/14-dages optælling.",
      },
    ],
  },
  {
    id: "countSalesSource",
    title: "Count-salgskilde",
    category: "drift",
    scope: "location",
    feature: "count",
    requiredPermissions: ["count.settings"],
    summary:
      "Vælger pr. lokation hvilken salgskilde (OnlinePOS, Wolt eller begge) Count-svindrapporten skal bruge.",
    guidance: {
      whenToUse:
        "Når en lokation har OnlinePOS og/eller Wolt forbundet og bruger Count til at beregne svind ud fra salg.",
      questionsToAsk: [
        "Hvilken lokation skal konfigureres?",
        "Går Wolt-salg allerede ind i OnlinePOS (vælg 'onlinePos' for at undgå dobbelttælling), eller skal Wolt tælles separat ('combined' eller 'wolt')?",
      ],
      recommendedDefaults:
        "Vælg 'onlinePos' hvis Wolt-ordrer bogføres i kassesystemet; vælg 'combined' kun hvis de to kilder er helt adskilte.",
      caveats: [
        "Kræver locationId.",
        "Den valgte integration (OnlinePOS og/eller Wolt) skal være aktiveret i organisationen.",
        "Hvis OnlinePOS-lagersynkronisering er aktiv på lokationen, er salgskilden låst til 'onlinePos'.",
      ],
    },
    fields: [
      {
        name: "salesSource",
        type: '"onlinePos" | "wolt" | "combined"',
        description: "Salgskilde til Count-svindberegning for lokationen.",
        allowedValues: ["onlinePos", "wolt", "combined"],
        guidance: "Undgå 'combined' hvis Wolt-ordrer også registreres i OnlinePOS.",
      },
    ],
  },
  {
    id: "goodsReceipts",
    title: "Varemodtagelse",
    category: "drift",
    scope: "organization",
    feature: "goodsReceipts",
    requiredPermissions: ["goodsReceipts.settings"],
    summary:
      "Indstiller om der skal tages billede af følgeseddel ved modtagelse af transfers.",
    guidance: {
      whenToUse:
        "Når lokationer modtager interne transfers via Varemodtagelse.",
      questionsToAsk: [
        "Ønsker I at kræve eller muliggøre billede af følgeseddel, når en lokation modtager en transfer?",
      ],
      recommendedDefaults:
        "transferDeliveryNotePhotoEnabled: false hvis transfers sker internt uden papirfølgeseddel; true hvis I vil dokumentere fysiske følgesedler.",
    },
    fields: [
      {
        name: "transferDeliveryNotePhotoEnabled",
        type: "boolean",
        description: "Aktiverer fotodokumentation af følgeseddel ved modtagelse af transfers.",
        defaultValue: false,
        guidance: "Slå til ved behov for billeddokumentation på interne leveringer.",
      },
    ],
  },
  {
    id: "waste",
    title: "Waste og Dårlig levering",
    category: "drift",
    scope: "organization",
    feature: "waste",
    requiredPermissions: ["waste.settings"],
    summary:
      "Indstiller popularitetsperiode og historikgrundlag for Waste-genveje samt lager- og e-mailregler for Dårlig levering.",
    guidance: {
      whenToUse:
        "Når organisationen registrerer Waste og/eller reklamerer over dårlige leveringer til leverandører.",
      questionsToAsk: [
        "Skal populære Waste-genveje beregnes ud fra de seneste 30 dage, 90 dage eller al tid?",
        "Skal genveje afspejle hver enkelt lokations historik ('location') eller hele organisationens ('organization')?",
        "Skal dårlige leveringer automatisk trækkes fra lageret, og må brugeren selv vælge ved registrering?",
        "Hvilke e-mailadresser (Til/CC/BCC) samt emne og brødtekst skal bruges til reklamationsmails ved Dårlig levering?",
      ],
      recommendedDefaults:
        "popularityPeriod: '30Days', historyScope: 'location', badDeliveryDeductFromStock: false, badDeliveryShowStockChoice: true.",
      caveats: [
        "Skift til historyScope='organization' igangsætter en baggrundsgenberegning af statistik for aktive produkter.",
        "E-mailadresser i badDeliveryTo/Cc/Bcc valideres strengt.",
      ],
    },
    fields: [
      {
        name: "popularityPeriod",
        type: '"30Days" | "90Days" | "allTime"',
        description: "Tidsperiode brugt til at rangere mest brugte Waste-produkter og -genveje.",
        defaultValue: "30Days",
        allowedValues: ["30Days", "90Days", "allTime"],
        guidance: "30Days tilpasser sig hurtigt til sæson- og menuskift.",
      },
      {
        name: "historyScope",
        type: '"location" | "organization"',
        description: "Om Waste-genveje beregnes pr. lokation eller på tværs af hele organisationen.",
        defaultValue: "location",
        allowedValues: ["location", "organization"],
        guidance: "Vælg 'location' hvis lokationer har forskelligt sortiment; 'organization' ved ens menukort.",
      },
      {
        name: "badDeliveryDeductFromStock",
        type: "boolean",
        description: "Standardvalg for om en Dårlig levering trækkes fra lageret.",
        defaultValue: false,
        guidance: "Sæt til true hvis dårlige varer først modtages på lager og derefter kasseres.",
      },
      {
        name: "badDeliveryShowStockChoice",
        type: "boolean",
        description: "Viser lagervalget for brugeren ved registrering af Dårlig levering.",
        defaultValue: true,
        guidance: "Hold true hvis situationen varierer fra levering til levering.",
      },
      {
        name: "badDeliveryTo",
        type: "string[] (emails)",
        description: "Modtagere (Til) af e-mails om Dårlig levering.",
        defaultValue: [],
        guidance: "Indtast indkøbsansvarlig eller leverandørkontakt.",
      },
      {
        name: "badDeliveryCc",
        type: "string[] (emails)",
        description: "CC-modtagere for Dårlig levering.",
        defaultValue: [],
        guidance: "Valgfri kopi til drift eller økonomi.",
      },
      {
        name: "badDeliveryBcc",
        type: "string[] (emails)",
        description: "BCC-modtagere for Dårlig levering.",
        defaultValue: [],
        guidance: "Valgfri skjult kopi.",
      },
      {
        name: "badDeliveryEmailSubject",
        type: "string",
        description: "Emnelinje-skabelon for e-mail ved Dårlig levering.",
        guidance: "Hold den kort og tydelig, så leverandøren hurtigt kan identificere reklamationen.",
      },
      {
        name: "badDeliveryEmailBody",
        type: "string",
        description: "Brødtekst-skabelon for e-mail ved Dårlig levering.",
        guidance: "Skriv en klar standardtekst som forklarer reklamationen.",
      },
    ],
  },
  {
    id: "foodSafety",
    title: "Food safety",
    category: "drift",
    scope: "organization",
    feature: "foodSafety",
    requiredPermissions: ["foodSafety.manage"],
    summary:
      "Indstiller frist for efterregistrering af kontroller, krav om godkendelse af anden person, blokering under Count og skjulte undersider.",
    guidance: {
      whenToUse:
        "Når organisationen bruger Food safety til daglige egenkontroller, temperaturmålinger og dokumentation.",
      questionsToAsk: [
        "Hvor mange dage bagud må manglende kontroller efterregistreres (0–30 dage)?",
        "Skal indsendte kontroller godkendes af en anden person (fire-øjne-princip)?",
        "Skal Food safety-kontroller blokeres under et åbent Count-vindue?",
        "Er der undersider i Food safety (fx Allergener eller Vejledning), som skal skjules?",
      ],
      recommendedDefaults:
        "lateSubmissionDays: 7, requireSecondPersonApproval: true, blockDuringCount: false, hiddenPages: [].",
      caveats: [
        "Mindst én Food safety-side skal altid være synlig (alle 5 sider kan ikke skjules samtidig).",
      ],
    },
    fields: [
      {
        name: "lateSubmissionDays",
        type: "integer (0–30)",
        description: "Antal dage efter forfaldsdato, hvor en kontrol stadig kan indsendes forsinket.",
        defaultValue: 7,
        constraints: "Heltal mellem 0 og 30.",
        guidance: "7 dage giver rimelig opfølgningsfrist; brug 0–2 dage for streng daglig overholdelse.",
      },
      {
        name: "requireSecondPersonApproval",
        type: "boolean",
        description: "Kræver at en anden bruger godkender indsendte kontroller.",
        defaultValue: true,
        guidance: "Anbefales som true for stærkere egenkontroldokumentation.",
      },
      {
        name: "blockDuringCount",
        type: "boolean",
        description: "Blokerer udførelse af kontroller under et åbent Count-vindue.",
        defaultValue: false,
        guidance: "Hold normalt false, så fødevaresikkerhed aldrig bremses af lageroptælling.",
      },
      {
        name: "hiddenPages",
        type: "string[]",
        description: "Undersider i Food safety, der skal skjules for brugerne.",
        defaultValue: [],
        allowedValues: FOOD_SAFETY_PAGES,
        constraints: "Må ikke skjule alle sider.",
        guidance: "Skjul kun undersider, organisationen ikke anvender.",
      },
    ],
  },
  {
    id: "staffFood",
    title: "Staff food",
    category: "drift",
    scope: "organization",
    feature: "staffFood",
    requiredPermissions: ["staffFood.manage"],
    summary:
      "Indstiller tidsrummet hvor medarbejdere må registrere Staff food omkring deres vagt eller hele dagen.",
    guidance: {
      whenToUse:
        "Når organisationen bruger Staff food til personalemad knyttet til vagter.",
      questionsToAsk: [
        "Må medarbejdere registrere Staff food hele dagen på vagtdage (wholeDay: true), eller kun i et tidsrum omkring vagten?",
        "Hvis tidsbegrænset: hvor mange minutter før/efter vagten skal registrering være åben (0–240 minutter)?",
      ],
      recommendedDefaults:
        "afterShiftMinutes: 60 og wholeDay: false for præcis vagttilknytning, eller wholeDay: true hvis fleksibilitet vægtes højest.",
    },
    fields: [
      {
        name: "afterShiftMinutes",
        type: "integer (0–240)",
        description: "Antal minutter før og efter vagten, hvor Staff food kan registreres.",
        defaultValue: 60,
        constraints: "Heltal mellem 0 og 240 (0–4 timer).",
        guidance: "30–60 minutter passer til de fleste restauranter.",
      },
      {
        name: "wholeDay",
        type: "boolean",
        description: "Tillader registrering hele dagen på dage, hvor medarbejderen har vagt.",
        defaultValue: false,
        guidance: "Sæt til true hvis medarbejdere ofte spiser langt før eller efter vagten.",
      },
    ],
  },
  {
    id: "kiosk",
    title: "Kiosk",
    category: "app",
    scope: "organization",
    requiredPermissions: ["organization.settings"],
    summary:
      "Indstiller hvilke sider der er åbne i kiosktilstand, startside, inaktivitetstimeout, PIN-beskyttede moduler og kiosk-dashboards.",
    guidance: {
      whenToUse:
        "Når restauranterne bruger fælles tablets (kiosk) i køkkenet eller baglokalet.",
      questionsToAsk: [
        "Hvilke sider skal være tilgængelige på lokationernes kiosk-tablets?",
        "Hvilken side skal være startside (homePage)?",
        "Skal kiosken automatisk vende tilbage/låse efter inaktivitet (5–3600 sekunder, eller null for deaktiveret)?",
        "Skal nogen moduler kræve PIN-kode på kiosken (pinFeatures)?",
        "Må brugerne forlade morgen-/åbningsopgaver før de er færdige (allowLeavingStartOfDay)?",
      ],
      recommendedDefaults:
        "Aktivér kun de sider medarbejderne bruger på tabletten (fx waste.register, foodSafety.today, dateLabels.print, staffFood.register), sæt inactivitySeconds til 120–300, og kræv PIN på følsomme moduler.",
      caveats: [
        "homePage skal være med i enabledPages.",
        "pinFeatures må kun indeholde moduler, der har mindst én aktiveret side i enabledPages.",
        "Hvis 'dashboard.view' er i enabledPages, skal dashboards indeholde mindst ét gyldigt dashboard.",
      ],
    },
    fields: [
      {
        name: "enabledPages",
        type: "string[]",
        description: "Liste over aktiverede kiosksider.",
        allowedValues: kioskPageIdsList,
        constraints: "Mindst én unik kioskside.",
        guidance: "Hold udvalget fokuseret på det daglige gulvarbejde på tabletten.",
      },
      {
        name: "homePage",
        type: "string",
        description: "Startsiden som kiosken åbner på.",
        allowedValues: kioskPageIdsList,
        constraints: "Skal findes i enabledPages.",
        guidance: "Vælg den side personalet bruger oftest (fx foodSafety.today eller waste.register).",
      },
      {
        name: "inactivitySeconds",
        type: "integer (5–3600) | null",
        description: "Sekunder uden aktivitet før kiosken nulstiller/låser (null slår timeout fra).",
        defaultValue: null,
        constraints: "Heltal mellem 5 og 3600, eller null.",
        guidance: "Brug 120–300 sekunder på delte tablets med PIN-kode.",
      },
      {
        name: "allowLeavingStartOfDay",
        type: "boolean",
        description: "Tillader at brugere forlader dagsopgaver (åbning) før alle opgaver er udført.",
        defaultValue: false,
        guidance: "Hold false hvis åbningsopgaver skal gennemføres først.",
      },
      {
        name: "pinFeatures",
        type: "string[] (FeatureId[])",
        description: "Moduler som kræver PIN-oplåsning på kiosken.",
        defaultValue: [],
        allowedValues: featureIdsList,
        constraints: "Hvert modul skal have mindst én aktiveret side i enabledPages.",
        guidance: "Brug til fx dashboard, expenses eller count hvis kun udvalgte må tilgå dem på tabletten.",
      },
      {
        name: "dashboards",
        type: "Array<{ dashboardId: string, range?: ... }>",
        description: "Dashboards der kan vises på kiosken, når 'dashboard.view' er aktiveret.",
        guidance: "Hent gyldige dashboard-id'er via get_settings for kiosk.",
      },
    ],
  },
  {
    id: "feedback",
    title: "Feedback",
    category: "app",
    scope: "organization",
    requiredPermissions: ["organization.settings"],
    summary:
      "Indstiller om brugere kan indsende feedback fra appen, og hvor feedbacken sendes hen (e-mail, Linear eller Notion).",
    guidance: {
      whenToUse:
        "Når organisationen vil give medarbejdere en direkte kanal til fejlmeldinger og forbedringsforslag.",
      questionsToAsk: [
        "Skal brugerne kunne sende feedback fra appen (enabled)?",
        "Hvor skal feedback lande — på en e-mailadresse ('email'), i Linear ('linear') eller i Notion ('notion')?",
      ],
      recommendedDefaults:
        "destination: 'email' er hurtigst at opsætte. Brug 'linear' eller 'notion' hvis driftsteamet allerede arbejder der.",
      caveats: [
        "Hemmelige nøgler (Linear API-nøgle og Notion-token) kan aldrig læses eller skrives via MCP. Indtast dem i Administration → Feedback (/administration/feedback) i browseren.",
        "Når enabled=true skal den valgte destination have udfyldt sine påkrævede felter (email, eller gemt Linear-nøgle + linearTeamId, eller gemt Notion-token + notionDatabaseId).",
      ],
    },
    fields: [
      {
        name: "enabled",
        type: "boolean",
        description: "Slår feedback-knappen i appen til eller fra.",
        defaultValue: false,
        guidance: "Slå først til når destinationen er konfigureret.",
      },
      {
        name: "destination",
        type: '"email" | "linear" | "notion"',
        description: "Hvor indsendt feedback leveres.",
        defaultValue: "email",
        allowedValues: ["email", "linear", "notion"],
        guidance: "Vælg det værktøj support- eller driftsteamet faktisk overvåger.",
      },
      {
        name: "email",
        type: "string",
        description: "Modtager-e-mail når destination='email'.",
        guidance: "Brug en fælles support- eller driftsmail.",
      },
      {
        name: "linearTeamId",
        type: "string",
        description: "Linear team-ID.",
        guidance: "Påkrævet når destination='linear' og enabled=true.",
      },
      {
        name: "linearTeamName",
        type: "string",
        description: "Visningsnavn for Linear-teamet.",
        guidance: "Hjælper administratorer med at se hvilket team der er forbundet.",
      },
      {
        name: "notionDatabaseId",
        type: "string",
        description: "Notion database-ID.",
        guidance: "Påkrævet når destination='notion' og enabled=true.",
      },
      {
        name: "notionDatabaseName",
        type: "string",
        description: "Visningsnavn for Notion-databasen.",
        guidance: "Hjælper administratorer med at genkende databasen.",
      },
    ],
  },
  {
    id: "manager",
    title: "Manager-mål",
    category: "data-og-integrationer",
    scope: "organization",
    feature: "dashboard",
    requiredPermissions: ["dashboard.manage"],
    readPermissions: ["dashboard.view", "dashboard.manage"],
    summary:
      "Vælger hvilke dashboardmålinger managere må sætte lokationsmål for.",
    guidance: {
      whenToUse:
        "Når lokationsmanagere skal arbejde med daglige, ugentlige eller månedlige mål i Manager-visningen.",
      questionsToAsk: [
        "Hvilke nøgletal skal lokationsmanagere kunne sætte mål for (fx omsætning, lønprocent, Waste, Food safety)?",
      ],
      recommendedDefaults:
        "Start med 2–4 kerne-KPI'er (brug list_reference_options med kind='targetableMetrics' for alle gyldige målinger).",
    },
    fields: [
      {
        name: "targetMetricIds",
        type: "string[]",
        description: "Liste over dashboardmålinger der kan sættes lokationsmål for.",
        defaultValue: targetableMetricIdsList,
        allowedValues: targetableMetricIdsList,
        guidance: "Vælg kun målinger som lokationsmanagere faktisk kan påvirke i driften.",
      },
    ],
  },
  {
    id: "integrations",
    title: "Integrationer (aktivering)",
    category: "data-og-integrationer",
    scope: "organization",
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    summary:
      "Slår eksterne integrationer til eller fra for organisationen (Workfeed, OnlinePOS, e-conomic, Wolt, GS Supply, AB Catering).",
    guidance: {
      whenToUse:
        "Når organisationen vil aktivere eller deaktivere en ekstern integration inden for sit abonnement.",
      questionsToAsk: [
        "Hvilke eksterne systemer bruger kæden (kasse: OnlinePOS, vagtplan: Workfeed, regnskab: e-conomic, levering: Wolt, leverandører: GS Supply / AB Catering)?",
      ],
      recommendedDefaults:
        "Aktivér kun de integrationer, organisationen faktisk bruger. Deaktivering stopper nye jobs uden at slette historik eller forbindelser.",
      caveats: [
        "Aktivering af en integration og opkobling af eksterne legitimationsoplysninger er to separate trin: adgangsnøgler/OAuth skal stadig forbindes i Administration → Integrationer.",
        "Integrationer uden for organisationens abonnement kan ikke aktiveres.",
        "Kræver adgang til alle lokationer.",
      ],
    },
    fields: integrationRegistry.map((item) => ({
      name: item.id,
      type: "boolean",
      description: `Slår ${item.name} til (true) eller fra (false). ${item.description}`,
      defaultValue: false,
      guidance: `Aktivér kun hvis organisationen bruger ${item.name}.`,
    })),
  },
  {
    id: "integration.onlinepos",
    title: "OnlinePOS-indstillinger",
    category: "data-og-integrationer",
    scope: "organization",
    integration: "onlinepos",
    requiresConnectedIntegration: true,
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    summary:
      "Indstiller OnlinePOS-lagersynkronisering, refundering til Waste, opbevaringstid for salgslinjer og online betalingstyper.",
    guidance: {
      whenToUse:
        "Når OnlinePOS er aktiveret og forbundet, og organisationen vil finjustere lagersynk, salgsopbevaring eller kanalsplit.",
      questionsToAsk: [
        "Skal OnlinePOS-salg automatisk trække lager (stockSyncEnabled), og hvis ja: fra nu eller siden seneste Count (syncSinceLastCount)?",
        "Skal refunderinger i OnlinePOS registreres som Waste i stedet for at føres tilbage på lager (refundsToWaste)?",
        "Hvor mange dage skal detaljerede salgslinjer gemmes (salesRetentionDays)?",
        "Hvilke betalingstyper i OnlinePOS skal tælles som online salg (onlinePaymentTypes)?",
      ],
      recommendedDefaults:
        "Start med stockSyncEnabled: false indtil opskrifter og varekoblinger er på plads; refundsToWaste: false; behold standard salesRetentionDays.",
      caveats: [
        "Kræver at OnlinePOS er aktiveret og forbundet med mindst én masterforbindelse.",
        "refundsToWaste kan kun ændres når stockSyncEnabled er aktiv.",
        "Når stockSyncEnabled aktiveres, låses Count-salgskilden til OnlinePOS på forbundne lokationer.",
      ],
    },
    fields: [
      {
        name: "stockSyncEnabled",
        type: "boolean",
        description: "Aktiverer automatisk lagertræk ud fra OnlinePOS-salg.",
        defaultValue: false,
        guidance: "Aktivér først når salgsprodukter og ingredienser er koblet korrekt.",
      },
      {
        name: "syncSinceLastCount",
        type: "boolean",
        description: "Bruges når stockSyncEnabled slås til: synkronisér salg siden seneste Count (true) eller kun fra nu (false).",
        defaultValue: false,
        guidance: "Vælg true hvis seneste Count skal udgøre startlageret.",
      },
      {
        name: "refundsToWaste",
        type: "boolean",
        description: "Registrerer nye OnlinePOS-refunderinger som Waste i stedet for at lægge varer tilbage på lager.",
        defaultValue: false,
        constraints: "Kræver at stockSyncEnabled er true.",
        guidance: "Sæt til true hvis refunderede madvarer typisk kasseres.",
      },
      {
        name: "salesRetentionDays",
        type: "integer",
        description: "Antal dage detaljerede OnlinePOS-salgslinjer opbevares (daglige summer bevares altid).",
        guidance: "Vælg et antal dage der dækker jeres behov for detaljerede svind- og produktrapporter.",
      },
      {
        name: "onlinePaymentTypes",
        type: "string[]",
        description: "Betalingstyper fra OnlinePOS, der klassificeres som online salg.",
        defaultValue: [],
        constraints: "Højst 50 betalingstyper.",
        guidance: "Brug get_settings for at se observerede betalingstyper fra de seneste 30 dage.",
      },
    ],
  },
  {
    id: "integration.economic",
    title: "e-conomic-indstillinger",
    category: "data-og-integrationer",
    scope: "organization",
    integration: "economic",
    requiresConnectedIntegration: true,
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    summary:
      "Indstiller kassekladde (journalNumber) og bankkontonummer (bankAccountNumber) for e-conomic-integrationen.",
    guidance: {
      whenToUse:
        "Når e-conomic er aktiveret og forbundet, og organisationen vil vælge kassekladde og bankkonto til Økonomi.",
      questionsToAsk: [
        "Hvilket kontonummer i e-conomic er jeres primære driftsbankkonto (standard er 5820)?",
        "Skal en bestemt kassekladde (journalNumber) tilknyttes, eller ingen (null)?",
      ],
      recommendedDefaults:
        "bankAccountNumber: 5820 (dansk standardkontoplan) eller organisationens faktiske bankkontonummer; journalNumber: null medmindre bogholderiet bruger en fast kassekladde.",
      caveats: [
        "Kræver at e-conomic er aktiveret og forbundet i Administration → Integrationer.",
        "Skift af bankAccountNumber nulstiller en eventuel manuel banksaldo.",
      ],
    },
    fields: [
      {
        name: "journalNumber",
        type: "integer | null",
        description: "Kassekladdenummer i e-conomic (eller null).",
        defaultValue: null,
        constraints: "Positivt heltal eller null.",
        guidance: "Afklar med bogholderiet hvilken kassekladde der bruges.",
      },
      {
        name: "bankAccountNumber",
        type: "integer",
        description: "Kontonummer for bankkonto i e-conomic.",
        defaultValue: 5820,
        constraints: "Positivt heltal.",
        guidance: "Match præcis kontoplanen i e-conomic.",
      },
    ],
  },
  {
    id: "cashForecast",
    title: "Likviditet",
    category: "data-og-integrationer",
    scope: "organization",
    integration: "economic",
    requiresConnectedIntegration: true,
    requiredPermissions: ["finance.settings"],
    requiresAllLocations: true,
    summary:
      "Indstiller likviditetsoverblikket under Økonomi: kreditgrænse, udbetalingsregler, varekøb, løn, moms, faste udgifter, engangsbeløb og kundefakturaer.",
    guidance: {
      whenToUse:
        "Når organisationen vil se en prognose for banksaldoen de næste 28 dage under Økonomi.",
      questionsToAsk: [
        "Hvor stor er kreditgrænsen i banken?",
        "Hvornår udbetales hver betalingstype til banken, og hvor stor en andel tilbageholdes i gebyr, provision eller husleje?",
        "Slås Wolt-salg også ind i kassen, og hvilken betalingstype bruges i så fald?",
        "Hvilke leverandører står for varekøbet, hvor stor en andel af salget udgør de, og hvad er betalingsfristen?",
        "Hvor meget koster løn ud over beløbet i Workfeed, og hvornår betales nettoløn, skat og feriepenge?",
        "Hvilke momsbetalinger, faste udgifter og engangsbeløb er aftalt, og hvornår betales de?",
      ],
      recommendedDefaults:
        "includeCustomerInvoices: false. Der er ingen standard for beløb, procenter og datoer. Spørg brugeren, og gæt ikke.",
      caveats: [
        "Kræver, at e-conomic er aktiveret og forbundet under Administration → Integrationer.",
        "Lister erstattes helt. Læs de nuværende værdier først, og send hele listen med ændringen.",
        "Banksaldoen kan ikke ændres via MCP. Den indtastes under Økonomi (/finance).",
        "Husleje, der allerede er trukket fra en udbetaling, må ikke også oprettes som fast udgift.",
        "Kobl en fast udgift til leverandøren (supplierId), hvis den også kommer som faktura. Ellers tælles den to gange.",
      ],
    },
    fields: [
      {
        name: "creditLimit",
        type: "integer | null",
        description: "Kreditgrænsen i øre. 0 betyder, at der ikke er en kassekredit.",
        defaultValue: null,
        constraints: "0 eller et positivt heltal, eller null hvis den ikke er oplyst.",
        guidance: "Brug beløbet fra bankaftalen.",
      },
      {
        name: "includeCustomerInvoices",
        type: "boolean",
        description: "Om ubetalte kundefakturaer regnes som indbetalinger på forfaldsdagen.",
        defaultValue: false,
        guidance: "Slå kun til, hvis kunderne normalt betaler til tiden.",
      },
      {
        name: "payoutRules",
        type: "array<{ id, name, paymentTypes: string[], locationId: string | null, schedule, withheldPercent }>",
        description:
          "Hvornår salg når banken. schedule er { type: 'none' }, { type: 'daily', bankingDays }, { type: 'weekly', periodEndWeekday, payoutWeekday } eller { type: 'semiMonthly', delayDays }. Ugedage er 0 (søndag) til 6 (lørdag).",
        defaultValue: [],
        constraints:
          "Højst 100 regler. Hver betalingstype kan kun have én regel pr. lokation. En regel med locationId går forud for en regel med null. bankingDays 1-30, delayDays 1-31, withheldPercent 0-100.",
        guidance:
          "Se betalingstyperne i options.paymentTypes. Brug 'integration:wolt' for Wolt-salg og { type: 'none' } for kontanter. Tilføj husleje, der trækkes af udbetalingen, i withheldPercent.",
      },
      {
        name: "woltPosPaymentTypes",
        type: "string[] | null",
        description: "Betalingstyper i kassen med det samme salg som Wolt-integrationen. [] betyder, at Wolt ikke slås ind i kassen. null betyder ikke besvaret.",
        defaultValue: null,
        guidance: "Kun relevant, når options.hasWoltSales er true. Kassens tal bruges, når Wolt også slås ind dér.",
      },
      {
        name: "purchaseRules",
        type: "array<{ id, supplierId, supplierName, salesPercent, paymentTermDays }>",
        description: "Skøn for varekøb, der ikke er faktureret endnu, som andel af salget pr. leverandør.",
        defaultValue: [],
        constraints: "Én regel pr. leverandør. salesPercent 0-100, paymentTermDays 0-120.",
        guidance: "Find supplierId med operationen economic.listSuppliers. Skønnet dækker kun dage efter leverandørens seneste faktura.",
      },
      {
        name: "payroll",
        type: "{ periodStartDay, addedPercent, salary: { day, nextMonth }, tax: { percent, day, nextMonth }, holidayPay: { percent, day, nextMonth } } | null",
        description:
          "Lønnen er Workfeeds løn plus addedPercent. tax.percent og holidayPay.percent er andele af den samlede løn, og resten er nettoløn. nextMonth regnes fra måneden, hvor lønperioden slutter.",
        defaultValue: null,
        constraints: "periodStartDay 1-28, addedPercent 0-200, day 1-31. Skat og feriepenge må højst udgøre 100 procent tilsammen.",
        guidance: "Brug options.workfeedPeriodStartDay som forslag til periodStartDay. Løn uden for Workfeed oprettes som fast udgift.",
      },
      {
        name: "cashItems",
        type: "array<{ id, type: 'fixed' | 'oneOff' | 'vat', label, amount, direction: 'in' | 'out', interval: 'once' | 'monthly' | 'quarterly' | 'yearly', date, supplierId, supplierName, locationId }>",
        description: "Faste udgifter, engangsbeløb og momsbetalinger. amount er et positivt beløb i øre inkl. moms, og date (YYYY-MM-DD) er første betalingsdag.",
        defaultValue: [],
        constraints: "Højst 300. Kun 'fixed' kan gentages. Kun 'oneOff' kan have direction 'in'. supplierId, supplierName og locationId kan være null.",
        guidance: "Opret hver momsbetaling for sig med beløb og dato.",
      },
    ],
  },
  {
    id: "integration.abcatering",
    title: "AB Catering-indstillinger",
    category: "data-og-integrationer",
    scope: "organization",
    integration: "abcatering",
    requiresConnectedIntegration: true,
    requiredPermissions: ["integrations.manage"],
    requiresAllLocations: true,
    summary:
      "Indstiller om afgivne bestillinger på koblede produkter skal sendes direkte til AB Catering.",
    guidance: {
      whenToUse:
        "Når AB Catering er aktiveret og forbundet, og organisationen vil styre om ordrer sendes automatisk ved bestilling.",
      questionsToAsk: [
        "Skal bestillinger sendes direkte til AB Catering (sendOrders: true), eller vil I kun synkronisere sortiment og priser først (false)?",
      ],
      recommendedDefaults:
        "Start med sendOrders: false under opstart/test, og skift til true når varekoblinger er verificeret.",
      caveats: [
        "Kræver at AB Catering er aktiveret og forbundet i Administration → Integrationer.",
      ],
    },
    fields: [
      {
        name: "sendOrders",
        type: "boolean",
        description: "Om bestillinger sendes elektronisk til AB Catering.",
        defaultValue: true,
        guidance: "Sæt til false hvis I vil teste bestillinger uden at sende rigtige ordrer.",
      },
    ],
  },
] as const;

export const SETTINGS_CATALOG_BY_ID: Record<
  SettingsSectionId,
  SettingsSectionDefinition
> = Object.fromEntries(
  SETTINGS_CATALOG.map((section) => [section.id, section]),
) as Record<SettingsSectionId, SettingsSectionDefinition>;

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return value in SETTINGS_CATALOG_BY_ID;
}

export function suggestSettingsSections(input: string): SettingsSectionId[] {
  const normalized = input.trim().toLowerCase();
  if (!normalized) return [...SETTINGS_SECTION_IDS];
  return SETTINGS_CATALOG.filter(
    (section) =>
      section.id.toLowerCase().includes(normalized) ||
      section.title.toLowerCase().includes(normalized) ||
      section.summary.toLowerCase().includes(normalized),
  ).map((section) => section.id);
}

export function buildSettingsGuideMarkdown(): string {
  const lines: string[] = [
    "# Opsætningsguide til indstillinger",
    "",
    "Brug denne guide til at hjælpe brugeren med at vælge de rigtige indstillinger trin for trin:",
    "",
    "1. Kald `list_settings` først for at se, hvilke indstillingssektioner der er tilgængelige for organisationens abonnement, integrationer og API-nøglens rettigheder.",
    "2. Hvis en sektion ikke er tilgængelig, forklar venligt årsagen (`availability.reason` og `availability.actionHint`) og fortsæt med de tilgængelige sektioner.",
    "3. Kald `guide_settings` og `get_settings` for de relevante sektioner, stil brugeren de vigtigste spørgsmål, og anbefal fornuftige standardværdier.",
    "4. Kør `update_settings` eller `batch_setup_settings` med `dryRun: true` for at validere og vise en tydelig oversigt over ændringerne.",
    "5. Anvend ændringerne (`dryRun: false`) når brugeren har bekræftet.",
    "",
    "## Indstillingssektioner",
    "",
  ];

  for (const section of SETTINGS_CATALOG) {
    lines.push(`### ${section.title} (\`${section.id}\`)`);
    lines.push(section.summary);
    lines.push(`- **Kategori:** ${section.category}`);
    lines.push(`- **Omfang:** ${section.scope === "location" ? "Pr. lokation (kræver locationId)" : "Organisation"}`);
    lines.push(`- **Hvornår:** ${section.guidance.whenToUse}`);
    lines.push(`- **Anbefalet standard:** ${section.guidance.recommendedDefaults}`);
    if (section.guidance.questionsToAsk.length > 0) {
      lines.push("- **Spørgsmål til brugeren:**");
      for (const question of section.guidance.questionsToAsk) {
        lines.push(`  - ${question}`);
      }
    }
    if (section.guidance.caveats?.length) {
      lines.push("- **Vigtigt at vide:**");
      for (const caveat of section.guidance.caveats) {
        lines.push(`  - ${caveat}`);
      }
    }
    lines.push("");
  }

  lines.push("## Administrationsoperationer (`list_operations`, `read_data`, `run_operation`)");
  lines.push(
    "Ud over indstillingssektionerne ovenfor kan du administrere produkter, kategorier, enheder, beholdere, tilpasninger, lokationer, Count-områder, leverandører, Food safety-kontroller, Staff food-regler, kiosk, brugere, roller og integrationer via `list_operations`, `read_data` og `run_operation`.",
  );
  lines.push(
    "- Kald `list_operations` (evt. filtreret på `group` eller `operation`) for at se tilgængelighed og fulde JSON-inputskemaer.",
  );
  lines.push(
    "- Brug `dryRun: true` på `run_operation` for at validere uden at skrive, og send `confirm: true` ved destruktive handlinger efter brugerens bekræftelse.",
  );
  lines.push(
    "- Hemmeligheder (tokens, adgangskoder, PIN-koder) og API-nøgler går aldrig gennem MCP; brug `includeExcluded: true` på `list_operations` for at få den præcise side i browseren.",
  );
  lines.push("");

  return lines.join("\n");
}

export const SETTINGS_REFERENCE_OPTIONS = {
  features: featureIdsList.map((id) => ({ id, label: featureLabels[id] })),
  integrations: integrationRegistry.map((item) => ({
    id: item.id,
    name: item.name,
    description: item.description,
    requiresAllLocations: item.requiresAllLocations,
  })),
  sidebarItems: defaultSidebarOrder,
  kioskPages: kioskDestinations.map((item) => ({
    id: item.id,
    label: item.label,
    route: item.route,
    feature: item.feature,
  })),
  targetableMetrics: targetableMetrics.map((metric) => ({
    id: metric.id,
    label: metric.label,
  })),
  foodSafetyPages: FOOD_SAFETY_PAGES,
  productTypes: PRODUCT_TYPES,
  defaultExpenseCategories,
} as const;
