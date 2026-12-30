export const defaultRetention = {
  payrollRetentionMonths: 6,
  recordRetentionMonths: 60,
};

// Change this when the text below changes, so it is clear which version a person has read.
export const PRIVACY_NOTICE_VERSION = "2026-12-30-2";

export function addMonths(timestamp: number, months: number) {
  const date = new Date(timestamp);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

function monthsText(months: number) {
  if (months % 12 === 0) return `${months / 12} år`;
  return `${months} ${months === 1 ? "måned" : "måneder"}`;
}

/** What GDPR article 13 asks us to tell staff before they hand over their data. */
export function privacyNotice(settings: {
  controllerName: string;
  privacyContact: string;
  payrollRetentionMonths: number;
  recordRetentionMonths: number;
}) {
  return [
    {
      title: "Hvem har ansvaret?",
      body: `Dataansvarlig er ${settings.controllerName}. Har du spørgsmål, så kontakt ${settings.privacyContact}.`,
    },
    {
      title: "Hvad gemmer vi, og hvorfor?",
      body: "Vi bruger fødselsdato, CPR-nummer, adresse, statsborgerskab, skattekort og bankkonto til at udbetale løn, indberette til Skattestyrelsen og kontrollere retten til at arbejde i Danmark. Telefon og nærmeste pårørende bruger vi, hvis der sker noget på arbejdet. Er du under 18 år, gemmer vi også din værges kontaktoplysninger. Vi gemmer din onboarding og dine kurser, så du og din onboarder kan følge med i, hvad du har lært. Det er også, hvornår du har gennemgået en lektion, og hvilke quizspørgsmål du svarede forkert på. Vi gemmer også dit navn, din e-mail, din titel, dine timer om ugen, din avatar og de nyheder, du har læst. Skriver du en titel eller et telefonnummer til din e-mailsignatur, gemmer vi også det. Slår du notifikationer til, gemmer vi en adresse på din telefon eller browser, så vi kan sende dem. En log viser, hvem der har set eller ændret dine oplysninger.",
    },
    {
      title: "Hvad er grundlaget?",
      body: "Vi behandler oplysningerne for at opfylde din ansættelseskontrakt og vores lovkrav som arbejdsgiver. Kontakt til pårørende og opfølgning på oplæring sker ud fra vores berettigede interesse i en sikker arbejdsplads. CPR-nummeret behandles efter databeskyttelseslovens § 11.",
    },
    {
      title: "Hvem kan se det?",
      body: "Fødselsdato, CPR-nummer, adresse, statsborgerskab, skattekort og bankkonto kan kun ses af brugere, der har fået adgang til løn. Rollen Administrator har den adgang fra start. Din leder kan se telefon, pårørende og værge. Din onboarder kan kun se din oplæring. Din avatar vises både i SESAM FAMILY og i ENGINE. CPR, løn og kontaktoplysninger er krypteret, og hver visning bliver logget. Du kan selv se loggen under Profil. Vores leverandører af hosting, database og e-mail behandler data på vores vegne. Notifikationer sendes krypteret gennem den tjeneste, din telefon eller browser bruger, for eksempel Apple eller Google.",
    },
    {
      title: "Hvor længe gemmer vi det?",
      body: `Når du ikke længere har adgang til systemet, sletter vi titel og telefonnummer fra din e-mailsignatur og adressen til notifikationer. Når du stopper, sletter vi dit telefonnummer og oplysningerne om din pårørende og din værge. Vi sletter løn- og CPR-oplysninger ${monthsText(settings.payrollRetentionMonths)} senere og resten ${monthsText(settings.recordRetentionMonths)} efter, at du er stoppet. Loggen gemmer vi i 13 måneder.`,
    },
    {
      title: "Hvad er dine rettigheder?",
      body: "Du kan altid se, rette og hente dine oplysninger under Profil. Du kan også bede om at få dem slettet eller gøre indsigelse. Vi sletter det, vi ikke har pligt til at gemme. Du kan klage til Datatilsynet på datatilsynet.dk.",
    },
  ];
}
