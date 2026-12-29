// The first onboarding plan, taken from "The Onboarding Journey" (draft v1.1, 09.12.2026)
// and the printed onboarding sheets. Modules about food safety, machines, access and
// product builds start as drafts, because their rules must be checked against the current
// procedures before staff rely on them.
type TemplateBlock =
  | { type: "text"; heading: string; body: string }
  | { type: "why"; body: string }
  | {
      type: "checklist";
      heading: string;
      items: { term: string; explanation: string }[];
    }
  | { type: "questions"; items: string[] }
  | { type: "exercise"; title: string; instructions: string; criteria: string }
  | {
      type: "quiz";
      // correct is the index of the right choice.
      items: { text: string; choices: string[]; correct: number; explanation: string }[];
    };

type TemplateModule = {
  title: string;
  summary: string;
  minutes: number;
  status: "draft" | "published";
  blocks: TemplateBlock[];
};

type TemplateStage = {
  kind: "introduction" | "shift" | "checkin";
  title: string;
  goal: string;
  verify: string;
  day: number | null;
  modules: TemplateModule[];
};

const checklist = (heading: string, items: [string, string][]): TemplateBlock => ({
  type: "checklist",
  heading,
  items: items.map(([term, explanation]) => ({ term, explanation })),
});
const text = (heading: string, body: string): TemplateBlock => ({
  type: "text",
  heading,
  body,
});
const why = (body: string): TemplateBlock => ({ type: "why", body });
const questions = (...items: string[]): TemplateBlock => ({ type: "questions", items });
const exercise = (title: string, instructions: string, criteria: string): TemplateBlock => ({
  type: "exercise",
  title,
  instructions,
  criteria,
});
const quiz = (
  ...items: [text: string, choices: string[], correct: number, explanation: string][]
): TemplateBlock => ({
  type: "quiz",
  items: items.map(([text, choices, correct, explanation]) => ({
    text,
    choices,
    correct,
    explanation,
  })),
});

const training =
  (status: TemplateModule["status"]) =>
  (
    title: string,
    minutes: number,
    summary: string,
    ...blocks: TemplateBlock[]
  ): TemplateModule => ({ title, minutes, summary, status, blocks });
const ready = training("published");
const draft = training("draft");

const checkIn = (shift: number) =>
  ready(
    `Check-in, vagt ${shift}`,
    10,
    "Kom godt i gang med dagens vagt.",
    questions(
      "Hvad husker du bedst fra sidste vagt?",
      "Er der noget, du vil have gentaget, før vi går i gang?",
      "Hvad vil du gerne blive bedre til i dag?",
    ),
  );

const feedback = (shift: number) =>
  ready(
    `Feedback, vagt ${shift}`,
    15,
    "Afslut vagten sammen med din onboarder.",
    questions("Hvad gik godt?", "Hvad skal vi øve?", "Hvad er næste skridt?"),
  );

export const STANDARD_TEMPLATE_NAME = "Onboarding";

export const programTemplate: TemplateStage[] = [
  {
    kind: "introduction",
    title: "Introduction Day",
    goal: "Du lærer holdet, kulturen og SESAM FAMILY at kende.",
    verify:
      "Medarbejderen ved, hvor næste vagt er, hvem der kan hjælpe, og hvordan vi håndterer spørgsmål og fejl. Ingen håndterer fødevarer alene, før de er godkendt.",
    day: null,
    modules: [
      ready(
        "Welcome",
        10,
        "Kom godt fra start. Få styr på uniform, login og hvem du spørger.",
        checklist("Det praktiske", [
          ["Kontrakt og kodeks", "Du har fået og underskrevet begge dele."],
          ["Uniform", "Du har fået din uniform og ved, at du skal møde i den."],
          ["SESAM FAMILY", "Du kan logge ind og har gemt siden på telefonens hjemmeskærm."],
          ["Næste vagt", "Du ved, hvor og hvornår du skal møde."],
        ]),
        checklist("Hvem spørger du?", [
          [
            "Din onboarder",
            "Spørg om alt, der har med din oplæring og dine onboardingvagter at gøre.",
          ],
          ["Din Store Lead", "Spørg om alt andet, for eksempel løn, ferie og kontrakt."],
          ["Ingen dumme spørgsmål", "Spørg om alt, og vær nysgerrig. Det er nu, du lærer mest."],
        ]),
        quiz([
          "Du har et spørgsmål om din løn. Hvem går du til?",
          ["Min onboarder", "Min Store Lead", "Den, der har vagten"],
          1,
          "Din onboarder hjælper med oplæringen. Løn, ferie og kontrakt er din Store Leads bord.",
        ]),
      ),
      ready(
        "DNA & Culture",
        15,
        "Det, vi står for, og hvordan du mærker det i hverdagen.",
        why(
          "Vi vil skabe balance i et hurtigt liv med ærlig mad, bevægelse og nærvær. Vi investerer i mennesket, før vi forventer resultater.",
        ),
        checklist("DNA", [
          ["Wellbeing", "Vi passer på hinanden og skaber ro omkring os."],
          ["Precision", "Vi følger standarden, også når ingen kigger."],
          ["Tempo", "Vi arbejder effektivt uden at gøre stress til en dyd."],
          ["Systems", "Vi bruger systemer, så hverdagen bliver lettere og mere ensartet."],
        ]),
        checklist("Culture", [
          ["Integrity", "Vi er ærlige, nærværende og står ved vores handlinger."],
          ["Responsibility", "Vi tager ansvar og spørger, når vi er i tvivl."],
          ["Discipline", "Vi gør de små ting rigtigt hver gang."],
          ["Growth", "Vi lærer, giver feedback og udvikler os sammen."],
        ]),
        quiz(
          [
            "Hvad betyder Precision hos os?",
            [
              "Vi arbejder så hurtigt som muligt",
              "Vi følger standarden, når chefen ser det",
              "Vi følger standarden, også når ingen kigger",
            ],
            2,
            "Gæsten skal have den samme oplevelse hver gang, uanset hvem der er på arbejde.",
          ],
          [
            "Du er i tvivl om, hvordan en opgave skal løses. Hvad gør du?",
            ["Jeg spørger", "Jeg gætter", "Jeg venter, til nogen opdager det"],
            0,
            "Responsibility betyder, at vi tager ansvar og spørger, når vi er i tvivl.",
          ],
        ),
        questions("Hvilken værdi betyder mest for dig, og hvordan vil du vise den på en vagt?"),
      ),
      ready(
        "Human Foundations",
        10,
        "Hvad pres gør ved kroppen, og hvad du kan gøre ved det.",
        text(
          "Forstå dit system",
          "Når der er travlt, kan pulsen stige, og du kan spænde i kroppen. Det er normalt og nogle gange nyttigt. Du har også brug for hvile og pauser. Her lærer du at genkende signalerne og vælge en sikker næste handling.",
        ),
        text(
          "Arrive, 60 til 90 sekunder",
          "Prøv det før vagten, hvis du har lyst. Stå eller sid behageligt, og mærk fødderne mod gulvet. Træk vejret roligt ind i 3 sekunder og ud i 4. Vælg én ting, du vil have fokus på i dag. Øvelsen er frivillig. Stop, hvis du bliver svimmel eller får ubehag.",
        ),
        text(
          "Det registrerer vi ikke",
          "Vi noterer aldrig, hvordan du har det, eller om du er med på øvelserne. Du behøver ikke dele private erfaringer.",
        ),
      ),
      ready(
        "Mind & Codex",
        10,
        "Vagtplan, mødepligt og Staff food.",
        checklist("Vagter", [
          ["Workfeed", "Du har adgang til Workfeed og kan se dine vagter."],
          ["Mødetid", "Du er klar til at arbejde, når vagten starter."],
          [
            "Sygdom, fri og vagtbytte",
            "Du ved, hvordan du melder dig syg, ønsker fri og bytter vagt.",
          ],
        ]),
        checklist("Staff food", [
          ["Reglerne", "Du kender egenbetalingen og reglerne i kodekset."],
          ["Registrér først", "Du registrerer altid maden, før du laver den."],
        ]),
        quiz([
          "Hvornår registrerer du din Staff food?",
          ["Efter jeg har spist", "Før jeg laver maden", "Når vagten slutter"],
          1,
          "Registrér altid først. Så passer lageret, og du glemmer det ikke.",
        ]),
      ),
      ready(
        "Store Tour",
        10,
        "Find rundt i restauranten.",
        checklist("Rundtur", [
          ["Tøj og tasker", "Du ved, hvor de skal ligge. Der må aldrig ligge tøj i køkkenet."],
          ["Stationer", "Du har set alle stationer og ved, hvad de hedder."],
          ["Personaleområde og toilet", "Du ved, hvor de er."],
          ["Lager og affald", "Du ved, hvor varer og affald skal hen."],
          ["Nødsituationer", "Du har set nødudgange, brandslukker og førstehjælp."],
        ]),
      ),
      ready(
        "Check-in",
        5,
        "Vi runder den første dag af.",
        questions(
          "Hvad er du i tvivl om lige nu?",
          "Hvornår og hvor er din næste vagt?",
          "Hvem kontakter du, hvis du bliver forsinket?",
        ),
      ),
    ],
  },
  {
    kind: "shift",
    title: "Safe Start",
    goal: "Du arbejder sikkert med vejledning. Du håndterer ikke fødevarer alene endnu.",
    verify:
      "Medarbejderen viser korrekt håndvask, finder allergenoversigten, forklarer krydskontaminering, håndterer en simuleret afvigelse og bruger udstyr sikkert.",
    day: null,
    modules: [
      ready(
        "Check-in og Understand Pressure",
        10,
        "Lær at opdage pres og vælge en sikker næste handling.",
        text(
          "Reset, 20 til 60 sekunder",
          "Læg redskaber og varer sikkert fra dig. Sig til en kollega, hvis du har brug for kort afløsning. Se dig omkring, og vælg din næste opgave. Sig højt, hvad du gør nu.",
        ),
        questions("Hvad gør du, hvis du ikke kan fortsætte sikkert?"),
      ),
      draft(
        "Personlig hygiejne og arbejdsmiljø",
        35,
        "Tøj, håndvask og handsker.",
        checklist("Personlig hygiejne", [
          [
            "Beklædning",
            "Staff tee, rent tøj, lukkede sko og bare arme fra albuen og ned. Ingen store, løse trøjer.",
          ],
          ["Hår og smykker", "Håret er sat op, og du har ingen smykker på hænder og arme."],
          [
            "Håndvask",
            "Vask hænder, hver gang du går ind i køkkenet. Gør det også efter pause og toiletbesøg, og når du har rørt gulv, hår, tøj eller ansigt.",
          ],
          [
            "Hygiejnehåndvasken",
            "Den har varmt vand, håndsæbe og håndklædepapir. Den bruges kun til håndvask.",
          ],
          [
            "Handsker",
            "Brug handsker til bowls, juice, sandwich og breakfast. Brug dem ikke ved kassen eller kaffen.",
          ],
        ]),
        why(
          "Dårlig hygiejne kan gøre gæster syge, give en anmærkning fra Fødevarestyrelsen og se sjusket ud.",
        ),
        quiz(
          [
            "Hvornår skal du bruge handsker?",
            ["Ved kassen", "Når jeg laver bowls", "Når jeg laver kaffe"],
            1,
            "Brug handsker til bowls, juice, sandwich og breakfast. Brug dem ikke ved kassen eller kaffen.",
          ],
          [
            "Du retter på håret midt i en ordre. Hvad gør du?",
            ["Jeg vasker hænder", "Jeg tørrer hænderne i en klud", "Jeg fortsætter"],
            0,
            "Vask hænder, når du har rørt gulv, hår, tøj eller ansigt.",
          ],
        ),
        questions("Vil du vise mig en korrekt håndvask?", "Hvilke regler er der for arbejdstøj?"),
      ),
      draft(
        "Produkthygiejne, allergener og krydskontaminering",
        40,
        "Hold råvarer sikre, og svar rigtigt om allergener.",
        checklist("Produkthygiejne", [
          [
            "Allergenoversigt",
            "Du ved, hvor den er, både i systemet og i køkkenet. Er du i tvivl, spørger du den ansvarlige. Du gætter aldrig.",
          ],
          ["Krydskontaminering", "Du kan forklare, hvad det er, med laks som eksempel."],
          ["FIFO", "Først ind, først ud. De ældste varer bruges først."],
          ["Dato- og kvalitetstjek", "Holdbarheder bliver tjekket hver morgen."],
          ["Datoskema", "Sæt en datolabel på, når du åbner en pakke eller fylder en råvare op."],
          ["Holdbarhedsskema", "Du ved, hvor du finder holdbarheden på alle råvarer."],
          [
            "Temperaturer",
            "Køl er højst 5 grader, og frost er minus 18 grader eller koldere. Vi måler med en temperaturpistol.",
          ],
          ["Optøning", "Vi tør kun op på køl i en lukket beholder med én slags råvare."],
          ["3-timers-reglen", "Skriv den gældende regel her, før lektionen udgives."],
        ]),
        why("Fejl kan gøre gæster syge og give en anmærkning fra Fødevarestyrelsen."),
        quiz(
          [
            "En gæst spørger, om der er nødder i retten, og du er ikke sikker. Hvad gør du?",
            [
              "Jeg svarer ud fra, hvad jeg tror",
              "Jeg siger, at gæsten selv må vurdere det",
              "Jeg spørger den ansvarlige",
            ],
            2,
            "Vi gætter aldrig om allergener. Find allergenoversigten, og spørg den ansvarlige.",
          ],
          [
            "Hvad betyder FIFO?",
            [
              "De ældste varer bruges først",
              "De nyeste varer bruges først",
              "De varer, der står forrest, bruges først",
            ],
            0,
            "Først ind, først ud. Så når vi at bruge varerne, før de bliver for gamle.",
          ],
          [
            "Hvor varmt må der højst være på køl?",
            ["8 grader", "5 grader", "10 grader"],
            1,
            "Køl er højst 5 grader, og frost er minus 18 grader eller koldere.",
          ],
        ),
        questions(
          "Forklar 3-timers-reglen.",
          "En gæst spørger til et allergen, og du er usikker. Hvad gør du?",
        ),
      ),
      draft(
        "E-Smiley, egenkontrol og afvigelser",
        25,
        "Sådan registrerer vi kontrol og rengøring.",
        checklist("Egenkontrol og rengøring", [
          ["E-Smiley", "Her ligger rengøringsopgaver, temperaturmålinger og risikoanalyse."],
          [
            "Kludesystem",
            "Brug klude uden handsker, når der gøres rent efter travlhed. Kluden ved kaffemaskinen bliver ved kaffemaskinen.",
          ],
          [
            "Flow Clean",
            "Tør af undervejs med håndklædepapir. Sæt ting på plads og på køl med det samme.",
          ],
        ]),
        why("Registreringerne viser, at maden er sikker. Mangler de, kan det give en anmærkning."),
        exercise(
          "Simuleret afvigelse",
          "Din onboarder siger, at et køleskab er for varmt. Vis, hvad du gør, og registrér det.",
          "Varen bliver vurderet, den ansvarlige får besked, og afvigelsen er registreret korrekt.",
        ),
      ),
      draft(
        "Bowl Station: introduktion",
        25,
        "Redskaber og arbejdsgang ved bowlstationen.",
        checklist("Station Overview", [
          ["Redskaber", "Du kender måleskeer, laksetools, mixerbowl og sesamshaker."],
          ["Krydskontaminering", "Du ved, hvilke råvarer der skal holdes adskilt på stationen."],
          [
            "IMS",
            "IMS er vores opskrifter. Du kan forklare, hvorfor de gør maden ens og arbejdet hurtigere.",
          ],
        ]),
      ),
      draft(
        "Praktisk bowl-træning",
        90,
        "Byg bowls sammen med din onboarder.",
        exercise(
          "Byg med støtte",
          "Byg bowls efter IMS. Din onboarder viser først, og derefter bygger du.",
          "Rækkefølge, mængder og hygiejne følger IMS.",
        ),
      ),
      ready(
        "Feedback og praktisk kontrol",
        15,
        "Afslut vagten sammen med din onboarder.",
        questions("Hvad gik godt?", "Hvad skal vi øve?", "Hvad er næste skridt?"),
      ),
    ],
  },
  {
    kind: "shift",
    title: "Bowl Master",
    goal: "Du bygger bowls korrekt og styrer portioner og ordrer.",
    verify:
      "Medarbejderen laver tre bowls efter gældende IMS, fem portioner inden for den godkendte tolerance og et korrekt ordreflow.",
    day: null,
    modules: [
      checkIn(2),
      draft(
        "Station Overview og tools",
        20,
        "Gør stationen klar.",
        checklist("Stationen", [
          ["Placering", "Hver råvare og hvert redskab har sin faste plads."],
          ["Opfyldning", "Du ved, hvornår og hvordan du fylder op."],
        ]),
      ),
      draft(
        "IMS, råvarer og produktsammensætning",
        30,
        "Kend opskrifterne.",
        checklist("Product Build", [
          ["Find opskriften", "Du kan finde den gældende IMS for hver bowl."],
          ["Rækkefølge", "Du kan forklare, hvordan en bowl bygges."],
        ]),
        why("Gæsten skal få den samme bowl hver gang, uanset hvem der laver den."),
      ),
      draft(
        "The Scale Test",
        25,
        "Ram den rigtige portion på følelsen.",
        exercise(
          "Scale Test",
          "Scoop kylling igen og igen, til du rammer 95 g. Brug den tallerken, gæsterne får, når de spiser her, og følg den godkendte metode, så du undgår Waste. Byg derefter bowls på vægten.",
          "Fem portioner i træk inden for den godkendte tolerance.",
        ),
        why("Små afvigelser bliver dyre over et år. Regn et eksempel ud sammen."),
      ),
      draft(
        "Praktisk produkttræning",
        90,
        "Øv alle bowls på menuen.",
        exercise(
          "Tre bowls",
          "Lav tre forskellige bowls efter gældende IMS, uden hjælp.",
          "Alle tre følger IMS i mængde, rækkefølge og udseende.",
        ),
      ),
      draft(
        "KDS, produktkontrol og Send Out",
        30,
        "Fra ordre på skærmen til gæst.",
        checklist("Ordreflow", [
          ["KDS", "Du kan læse ordrer og tilpasninger på skærmen."],
          ["Kontrol", "Du sammenligner maden med ordren, før den bliver sendt ud."],
          ["Send Out", "Du ved, hvordan ordren bliver markeret som færdig og udleveret."],
        ]),
      ),
      draft(
        "Flow Clean og opfyldning",
        20,
        "Hold stationen klar hele vagten.",
        checklist("Undervejs", [
          ["Tør af", "Brug håndklædepapir undervejs."],
          ["På plads", "Sæt varer på køl og redskaber på plads med det samme."],
          ["Fyld op", "Fyld op mellem ordrer, før du løber tør."],
        ]),
      ),
      feedback(2),
    ],
  },
  {
    kind: "shift",
    title: "Guests & Coffee",
    goal: "Du tager godt imod gæster og kender The Piano og Coffee Station.",
    verify:
      "Medarbejderen gennemfører tre gæstebetjeninger, laver kaffe efter standarden, bruger POS korrekt og svarer på allergenspørgsmål uden at gætte.",
    day: null,
    modules: [
      checkIn(3),
      ready(
        "Guest Care og Calm Communication",
        30,
        "Sådan skaber du ro og gode oplevelser.",
        checklist("Guest Care", [
          ["Se gæsten", "Hils, også når du er midt i noget andet."],
          ["Sig til ved ventetid", "Fortæl om forsinkelsen, før gæsten spørger."],
          ["Hjælp med at vælge", "Stil spørgsmål, og foreslå noget, der passer."],
          ["Hold området klart", "Borde og disk er rene og indbydende."],
        ]),
        text(
          "Calm Communication",
          'Bed tydeligt om hjælp, når du har brug for det. For eksempel: "Vi mangler to ordrer. Jeg tager KDS. Kan du tage bowl? Vi følger op bagefter."',
        ),
        quiz([
          "En ordre bliver forsinket. Hvornår siger du det til gæsten?",
          ["Når gæsten spørger", "Når ordren er klar", "Før gæsten spørger"],
          2,
          "Ventetid er lettere at tage, når gæsten ved, hvad der sker.",
        ]),
        exercise(
          "Bed om hjælp",
          "Spil en situation, hvor der er kø, og du mangler hjælp. Sig højt, hvad du har brug for.",
          "Kollegaen ved, hvad der skal gøres, og af hvem.",
        ),
      ),
      draft(
        "The Piano, POS og ordrekanaler",
        40,
        "Kassen, Staff food, Wolt og de andre kanaler.",
        checklist("The Piano", [
          ["POS", "Du kan tage en ordre og en betaling."],
          ["Staff food", "Du kan registrere Staff food."],
          ["Wolt", "Du ved, hvor ordrerne kommer ind, og hvordan de bliver udleveret."],
        ]),
      ),
      draft(
        "Produktkendskab og allergener",
        20,
        "Svar sikkert på gæsternes spørgsmål.",
        checklist("Allergener", [
          ["Oversigten", "Du kan finde den gældende allergenoversigt."],
          ["Aldrig gætte", "Er du i tvivl, spørger du den ansvarlige."],
        ]),
      ),
      draft(
        "Coffee Station",
        60,
        "Lav kaffe efter standarden.",
        exercise(
          "Kaffe fra menuen",
          "Lav de kaffeprodukter, din onboarder vælger.",
          "Smag, temperatur og udseende følger standarden.",
        ),
      ),
      draft(
        "Praktisk gæstebetjening",
        45,
        "Betjen gæster med støtte.",
        exercise(
          "Tre betjeninger",
          "Betjen tre gæster fra hilsen til udlevering.",
          "Gæsten bliver set, ordren er rigtig, og udleveringen er venlig.",
        ),
      ),
      draft(
        "Packaging, udlevering og reklamationer",
        20,
        "Den rigtige emballage, og hvad du gør ved fejl.",
        checklist("Udlevering", [
          ["Emballage", "Du ved, hvilken emballage der hører til hvert produkt."],
          ["Reklamation", "Du lytter, beklager og ved, hvem der må godkende en løsning."],
        ]),
      ),
      feedback(3),
    ],
  },
  {
    kind: "shift",
    title: "Sandwich & Juice",
    goal: "Du bygger sandwich og juice i god kvalitet og holder stationerne i gang.",
    verify:
      "Medarbejderen viser godkendt produktbygning, sikker brug af maskiner, korrekte portioner, ordreflow og rengøring på begge stationer.",
    day: null,
    modules: [
      checkIn(4),
      draft(
        "Sandwich Station og redskaber",
        20,
        "Kend stationen, før du går i gang.",
        checklist("Stationen", [
          ["Redskaber", "Du kender redskaberne og ved, hvordan de bruges sikkert."],
          ["Råvarer", "Du ved, hvor råvarerne står, og hvad der skal holdes adskilt."],
        ]),
      ),
      draft(
        "Sandwich Product Build / IMS",
        70,
        "Byg sandwich efter opskriften.",
        exercise(
          "Byg efter IMS",
          "Byg de sandwich, din onboarder vælger.",
          "Mængder, rækkefølge og udseende følger IMS.",
        ),
      ),
      draft(
        "Juice Station og sikkerhed",
        20,
        "Brug juicemaskinen sikkert.",
        checklist("Maskinen", [
          ["Før start", "Maskinen er samlet rigtigt og står stabilt."],
          ["Rensning", "Maskinen er slukket og stoppet helt, før du åbner den."],
        ]),
      ),
      draft(
        "Juice Flow og Spill Cup",
        30,
        "To kander, ét flow og mindre Waste.",
        checklist("Juice Flow", [
          ["Waste Can", "Kande 1 fanger det, der drypper mellem ordrerne."],
          ["Produce Can", "Kande 2 er til den juice, du er ved at lave."],
          ["Skift", "Byt om på kanderne, når du starter og stopper."],
        ]),
        text(
          "Mangler",
          "Tilføj billedet af Juice Flow, og beskriv Spill Cup, før lektionen udgives.",
        ),
      ),
      draft(
        "Praktisk juiceproduktion",
        60,
        "Lav juice i drift.",
        exercise(
          "Juice fra menuen",
          "Lav de juicer, din onboarder vælger, og rens maskinen bagefter.",
          "Produktet følger IMS, og maskinen er renset sikkert.",
        ),
      ),
      draft(
        "Flow Clean og Send Out",
        15,
        "Afslut ordren, og gør stationen klar igen.",
        checklist("Afslut", [
          ["Kontrol", "Produktet passer med ordren."],
          ["Klar igen", "Stationen er ren og fyldt op."],
        ]),
      ),
      feedback(4),
    ],
  },
  {
    kind: "shift",
    title: "Open & Pre-Shift",
    goal: "Du kan gøre restauranten klar og prioritere før åbning.",
    verify: "Medarbejderen gennemfører åbningens punkter, mens onboarderen kontrollerer.",
    day: null,
    modules: [
      draft(
        "Adgang og sikkerhed",
        10,
        "Lås ind og ud.",
        checklist("Adgang", [
          ["Nøgle og alarm", "Du kan låse op og af, og du kender alarmen."],
          ["Koder", "Du skriver aldrig koder ned, hvor andre kan se dem."],
        ]),
      ),
      draft(
        "Åbning / SOD",
        45,
        "Gå åbningslisten igennem.",
        exercise(
          "Åbn restauranten",
          "Udfør åbningslisten, mens din onboarder kontrollerer.",
          "Alle punkter er udført og registreret.",
        ),
      ),
      draft(
        "Dato- og kvalitetskontrol",
        30,
        "Tjek råvarerne, før gæsterne kommer.",
        checklist("Kontrol", [
          ["Datoer", "Alle datolabels er tjekket."],
          ["Kvalitet", "Du ved, hvornår en råvare skal kasseres."],
          ["Waste", "Kasserede varer er registreret som Waste."],
        ]),
      ),
      draft(
        "Station Setup og Prep",
        60,
        "Gør stationer og råvarer klar.",
        exercise(
          "Klargør en station",
          "Klargør den station, din onboarder vælger, og mærk det, du har lavet.",
          "Mængder, mærkning og placering følger standarden.",
        ),
      ),
      draft(
        "Lager, opfyldning og vareflow",
        25,
        "Fra levering til station.",
        checklist("Lager", [
          ["Fast plads", "Du ved, hvor varerne står."],
          ["Transfer", "Du ved, hvornår og hvordan en transfer bliver registreret."],
        ]),
      ),
      ready(
        "Pre-shift og prioritering",
        25,
        "Saml holdet, før det går løs.",
        questions(
          "Hvad er vigtigst før åbning i dag?",
          "Hvem står hvor?",
          "Hvad gør vi først, hvis der bliver kø?",
        ),
      ),
      draft(
        "Praktisk drift",
        30,
        "Arbejd på en station, du er godkendt til.",
        exercise(
          "Drift med støtte",
          "Tag ansvar for en station, mens din onboarder er i nærheden.",
          "Kvalitet og hygiejne holder, også når der er travlt.",
        ),
      ),
      feedback(5),
    ],
  },
  {
    kind: "shift",
    title: "Clean & Close",
    goal: "Du gør rent under drift og afslutter dagen korrekt.",
    verify:
      "Medarbejderen gennemfører lukningen, registrerer opgaver, håndterer afvigelser og overleverer til næste vagt.",
    day: null,
    modules: [
      checkIn(6),
      draft(
        "Rengøringssystem, kemi og sikkerhed",
        25,
        "De rigtige midler på den rigtige måde.",
        checklist("Kemi", [
          ["Vejledninger", "Du ved, hvor sikkerhedsvejledningerne ligger."],
          ["Bland aldrig", "Du blander ikke rengøringsmidler."],
          ["Beskyttelse", "Du bruger de værnemidler, vejledningen kræver."],
        ]),
      ),
      draft(
        "Praktisk rengøring og Flow Clean",
        40,
        "Gør rent, mens der er drift.",
        exercise(
          "Gør en station ren",
          "Rengør den station, din onboarder vælger, efter planen.",
          "Stationen er ren, og opgaven er registreret.",
        ),
      ),
      draft(
        "Waste og registrering",
        20,
        "Registrér det, vi smider ud.",
        checklist("Waste", [
          ["Hvad", "Du kender eksempler fra bowl, sandwich, prep og emballage."],
          ["Hvordan", "Du kan registrere Waste i systemet."],
        ]),
        why("Når vi ved, hvad vi smider ud, kan vi bestille og klargøre bedre."),
      ),
      draft(
        "Pre-close",
        45,
        "Gør så meget klar som muligt, før vi lukker.",
        exercise(
          "Pre-close-liste",
          "Udfør listen, uden at gæsterne mærker det.",
          "Punkterne er udført, og stationerne kan stadig tage imod ordrer.",
        ),
      ),
      draft(
        "Closing Restaurant / EOD",
        75,
        "Luk dagen ned.",
        exercise(
          "Luk restauranten",
          "Udfør lukkelisten, mens din onboarder kontrollerer.",
          "Alle punkter er udført og registreret, og restauranten er låst.",
        ),
      ),
      draft(
        "Slutkontrol",
        10,
        "En sidste runde.",
        checklist("Sidste tjek", [
          ["Køl og frost", "Dørene er lukkede, og temperaturen er i orden."],
          ["Overlevering", "Næste vagt har fået besked om det, der mangler."],
        ]),
      ),
      feedback(6),
    ],
  },
  {
    kind: "shift",
    title: "Flow Shift",
    goal: "Du bruger det hele i almindelig drift uden at gå på kompromis med sikkerheden.",
    verify:
      "Kvalitet, sikkerhed, samarbejde og prioritering kommer først. Tempo bliver først vurderet, når standarden er på plads. Mangler der noget, planlægger I en gentagelse.",
    day: null,
    modules: [
      ready(
        "Pre-shift og forventninger",
        15,
        "Aftal, hvad vagten skal vise.",
        questions("Hvilke stationer er du tryg ved?", "Hvor vil du gerne have støtte i dag?"),
      ),
      draft(
        "Stationstræning i drift",
        90,
        "Arbejd på stationer, du er godkendt til.",
        exercise(
          "Stationer i drift",
          "Arbejd på mindst to stationer i almindelig drift.",
          "Produkter og hygiejne følger standarden uden påmindelser.",
        ),
      ),
      ready(
        "Rush & Flow",
        60,
        "Hold overblikket, når der er travlt.",
        text(
          "Flow under pres",
          "Der kommer kø, en ordre er forkert, og noget løber tør. Tag det i denne rækkefølge: sikkerhed, gæst, kvalitet, tempo.",
        ),
        quiz([
          "Der er kø, og en vare er tabt på gulvet, så man kan glide i den. Hvad kommer først?",
          [
            "Gæsten, der har ventet længst",
            "Gulvet, så ingen kommer til skade",
            "At holde tempoet oppe",
          ],
          1,
          "Rækkefølgen er sikkerhed, gæst, kvalitet og tempo.",
        ]),
        exercise(
          "Kø, fejl eller forsinkelse",
          "Din onboarder vælger en situation. Vis, hvordan du prioriterer, og sig det højt.",
          "Du vælger en sikker rækkefølge og beder om hjælp i tide.",
        ),
      ),
      ready(
        "Gæster, samarbejde og overblik",
        30,
        "Se hele restauranten, ikke kun din station.",
        checklist("Overblik", [
          ["Gæsterne", "Du opdager, når en gæst har brug for hjælp."],
          ["Holdet", "Du hjælper der, hvor behovet er størst."],
        ]),
      ),
      draft(
        "Praktisk kompetencetest",
        30,
        "Vis, hvad du har lært.",
        exercise(
          "Kompetencetest",
          "Vis de færdigheder, din onboarder vælger, på de stationer, du er oplært i.",
          "Alle sikkerhedskrav er opfyldt, og produkterne følger standarden.",
        ),
      ),
      ready(
        "Samlet evaluering",
        15,
        "Se tilbage på de syv vagter.",
        questions(
          "Hvilke stationer kan du klare selv?",
          "Hvad skal vi øve mere?",
          "Hvordan har oplæringen været?",
        ),
      ),
    ],
  },
  {
    kind: "checkin",
    title: "30 Days Check-in",
    goal: "I taler om, hvordan starten er gået, og vælger højst tre fokusområder.",
    verify: "Hvert fokusområde har en ansvarlig og en dato.",
    day: 30,
    modules: [
      ready(
        "30-dages samtale",
        30,
        "En snak med din Store Lead.",
        questions(
          "Føler du dig som en del af teamet?",
          "Er det trygt at spørge?",
          "Hvilke opgaver er du sikker i?",
          "Hvad har du brug for hjælp til?",
          "Er tempo, forventninger og støtte realistiske?",
          "Hvad kan vi gøre bedre?",
        ),
      ),
    ],
  },
  {
    kind: "checkin",
    title: "60 Days Check-point",
    goal: "I følger op på fokusområderne og justerer planen.",
    verify: "Planen er justeret. Skriv ikke noget om helbred.",
    day: 60,
    modules: [
      ready(
        "60-dages opfølgning",
        15,
        "En kort status med din Store Lead.",
        questions(
          "Hvad er blevet lettere siden dag 30?",
          "Passer mængden af arbejde og støtte?",
          "Hvad mangler du at lære?",
        ),
      ),
    ],
  },
  {
    kind: "checkin",
    title: "90 Days Check-in",
    goal: "I runder onboardingen af og aftaler, hvordan du udvikler dig videre.",
    verify:
      "Alle krævede lektioner er godkendt. Frister for prøvetid følger kontrakten, ikke denne plan.",
    day: 90,
    modules: [
      ready(
        "90-dages samtale",
        30,
        "Afslutning på onboardingen.",
        questions(
          "Hvordan oplever du kulturen og samarbejdet?",
          "Hvilke stationer og systemer er du tryg ved?",
          "Hvad vil du gerne lære som det næste?",
          "Hvad skal vi gøre bedre for den næste nye kollega?",
        ),
      ),
    ],
  },
];
