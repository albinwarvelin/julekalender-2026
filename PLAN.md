# O-Dag Simulator – prosjektbeskrivelse

## Konsept

Jeg vil utvikle et nettleserbasert tekstspill til julekalenderen i NTNUI Orientering. Spillet skal simulere en dag på O-dag, et internt dagsfylla- og festarrangement i O-gruppa.

Spilleren skal navigere gjennom dagen ved å ta ulike valg, havne i morsomme situasjoner og oppleve konsekvenser av tidligere handlinger. Valgene påvirker spillerens egenskaper, poengsum, tilgjengelige hendelser og hvordan dagen avsluttes.

Spillet skal inneholde mye intern humor, referanser, uventede hendelser og skjulte muligheter. Målet er å oppnå høyest mulig poengsum, som kan registreres på en felles toppliste.

## Overordnede krav

- Skal kunne spilles direkte i nettleseren.
- Skal fungere på både mobil og PC.
- Skal være på norsk.
- Skal være gratis å hoste.
- Skal ikke kreve installasjon for spilleren.
- Skal være enkelt å utvide med nye historier og hendelser.
- Historien skal være separert fra spillmotoren.
- Skal ha en felles, persistent toppliste.
- Skal i utgangspunktet være et internt spill.
- Unngå unødvendig kompliserte rammeverk og avhengigheter.

## Teknologistack

Vi har foreløpig kommet frem til følgende:

- Frontend: HTML, CSS og Vanilla JavaScript.
- Spillmotor: JavaScript, helst modulbasert.
- Historie: JSON.
- Backend: PHP 8.
- Database: MySQL.
- Lokal lagring: localStorage.
- Hosting: NTNUs personlige nettsidetjeneste, folk.ntnu.no.
- Versjonskontroll: Privat GitHub-repository.

Hostinggrunnlaget med PHP og MySQL er verifisert mot NTNUs dokumentasjon og med en manuell hostingtest på egen konto. Testserveren kjører PHP 8.5. Se detaljer under «Hosting og publisering».

Prosjektet skal ikke være avhengig av Node.js i produksjon. Lokale utviklingsverktøy og testverktøy kan likevel bruke Node.js dersom det er hensiktsmessig.

Relevant dokumentasjon:
- https://folk.ntnu.no
- https://i.ntnu.no/wiki/-/wiki/Norsk/Lag+nettside+p%C3%A5+folk-ntnu-no
- https://i.ntnu.no/wiki/-/wiki/Norsk/Bruke+MySQL+ved+NTNU

## Brukergrensesnitt

Spillet skal ha en retro terminalstil, inspirert av klassiske tekstbaserte eventyrspill.

Tenk mørk bakgrunn, grønn monospace-tekst, kommandolinje, blinkende markør og eventuelt skrivemaskinanimasjon.

Eksempel:

```
O-DAG SIMULATOR

07:42 – Moholt studentby

Du våkner av at noen banker på døra.
O-dagen har begynt, og du har forsovet deg til frokosten.
Du har 13 ubesvarte meldinger.

Hva gjør du?

[1] Løper rett til frokosten
[2] Tar en dusj og kommer fashionably late
[3] Legger deg igjen
[4] Svarer på meldingene

> _
```

Spilleren skal kunne:

- Skrive inn nummeret på et alternativ.
- Svare ja eller nei der dette er relevant.
- Skrive inn tekstkommandoer.
- Klikke på svaralternativer, spesielt på mobil.
- Bla i tidligere hendelser og beslutninger som i en konsoll; bare siste hendelse har aktive kontroller.
- Se nåværende tidspunkt, stats og poengsum.

Skrivemaskinanimasjoner skal kunne hoppes over slik at det ikke blir frustrerende å spille flere ganger.

Avklart for konsolliterasjonen: Én kommandolinje med `>` og blinkende blokkmarkør brukes til valgnummer på PC og tekstsvar på begge plattformer. Mobil bruker ellers klikkbare tekstvalg. Flere spørsmål stilles ett om gangen. Teksten skrives med omtrent 100 tegn i sekundet og kan hoppes over. Valg og spørsmål vises først når utskriften er ferdig. Redusert bevegelse gir umiddelbar tekstvisning og en stillestående markør.

Den felles spillvisningen brukes også i testspill og har lik monospace-typografi, tekstknapper med hakeparenteser og ingen hendelsestitler. Hver hendelse viser totalverdier for stats og poeng på første rad, med faktiske endringer under de tilhørende tallene. Tidligere tekster, svar og verdier blir stående. Spilleren kan rulle fritt; ingen knapp for å hoppe til siste hendelse vises. Testoppsettet kan åpne vanlig spillvisning i en ny fane med en lokal kopi av utkastet og valgte startverdier og seed, uten å publisere historien.

## Spillmotor og historiestruktur

Historien skal representeres som en rettet graf, ikke et rent beslutningstre.

Forskjellige veier skal kunne møtes igjen i samme hendelse. Spilleren beholder likevel stats, gjenstander og konsekvenser av tidligere valg.

Dette er viktig for å unngå at antallet hendelser som må skrives vokser eksponentielt.

Hver hendelse skal ha en unik ID og kan inneholde:

- Beskrivende tekst.
- Valgfritt klokkeslett. Hendelser uten eget klokkeslett viser ingen tid; forrige tidspunkt beholdes bare internt for tidskontrollen.
- Lokasjon.
- Svaralternativer.
- Effekter på spillerens stats.
- Effekter på poengsum.
- Neste hendelse.
- Betingelser for tilgjengelighet.
- Tilfeldige utfall.
- Endringer i inventory.
- Flags som representerer tidligere hendelser.

Spillmotoren skal være generisk og ikke inneholde hardkodet O-dagshistorie.

Eksempel på en enkel hendelse:

```json
{
  "id": "wake_up",
  "time": "07:42",
  "location": "Moholt",
  "text": "Du har forsovet deg til frokosten.",
  "choices": [
    {
      "id": "run_to_breakfast",
      "text": "Løper rett til frokosten",
      "next": "breakfast",
      "effects": {
        "energy": -10,
        "social": 15,
        "score": 50
      }
    },
    {
      "id": "take_shower",
      "text": "Tar en dusj",
      "next": "shower",
      "effects": {
        "dignity": 10,
        "score": 10
      }
    },
    {
      "id": "sleep",
      "text": "Sover videre",
      "next": "oversleep",
      "effects": {
        "energy": 20,
        "social": -15,
        "score": -30
      }
    }
  ]
}
```

Dette er et illustrerende eksempel, ikke et endelig JSON-schema. Datastrukturen bør planlegges ordentlig før implementering.

Første implementerte format er beskrevet i [STORY_FORMAT.md](STORY_FORMAT.md), med en fiktiv testhistorie i [public/story/demo.json](public/story/demo.json). Formatet bruker blokktypene `scene`, `check` og `end`. En motor uavhengig av grensesnittet, et formelt JSON-schema, grafvalidering og et enkelt terminalgrensesnitt er implementert. Prototypen kan kjøres med `npm run dev`; se [README.md](README.md). Motoren, valideringen og grensesnittets hendelser er testet lokalt, men visuell nettleser- og mobilkontroll av selve spillprototypen gjenstår.

## Stats og spilltilstand

Mulige stats:

- Energi
- Promille (fiktiv spillverdi)
- Sosial status
- Verdighet
- O-form
- Flaks
- Penger

I tillegg har spilleren:

- Poengsum.
- Tidspunkt.
- Nåværende hendelse.
- Inventory.
- Flags.
- Achievements.
- Historikk over alle valg.
- Seed for tilfeldige hendelser.

Hvilke stats som faktisk skal brukes er ikke endelig bestemt.

Stats skal kunne påvirke hvilke hendelser og alternativer som er tilgjengelige. Poengsummen skal være separat fra stats, og det skal ikke nødvendigvis lønne seg å ha høyest mulig verdi på alle stats.

Poengsystemet skal belønne morsomme, smarte og interessante valg, ikke bare mest mulig alkohol.

## Spillmekanikker

Motoren bør på sikt støtte:

### Betingede valg

Vi skiller mellom to typer krav:

- Tilgangskrav avgjør om et alternativ kan velges. Et alternativ kan for eksempel kreve at spilleren har over 40 energi eller har gjennomført en bestemt tidligere hendelse.
- Utfallskrav avgjør hva som skjer etter at spilleren velger å forsøke. Handlingen kan fortsatt velges selv om kravet ikke er oppfylt, men fører da til et annet utfall med egen tekst, effekter og neste hendelse.

For handlinger som kan mislykkes, skal spilleren som standard få et hint om risikoen uten eksakte tall. Dette kan tilpasses for det enkelte valget.

### Dagens tidslinje

Temafestene følger en fast hovedrekkefølge, med sideveier som kan møtes igjen. Utvalgte hendelser har et klokkeslett som angir hvor i dagen spilleren befinner seg. Tid og sted vises bare på hendelser som selv oppgir dem. Motoren beholder forrige tidspunkt internt for tidskontrollen. Grafens koblinger bestemmer progresjonen mellom festene.

### Tilfeldige utfall

Implementert som en automatisk `random`-blokk med suksessprosent og to utfall, «Lykkes» og «Mislykkes». Et vanlig valg leder til trekningen; et risikofritt alternativ leder utenom. Trekningen har ingen egen spillerskjerm. Forfatteren velger om valget viser et eget hint, automatisk prosent eller ingen informasjon. Hver runde får en seed som bare vises ved avslutning. Samme historieversjon, startverdier, seed og handlinger gir samme resultat; testoppsettet har et valgfritt seedfelt. Se [STORY_FORMAT.md](STORY_FORMAT.md).

### Inventory

Spilleren kan finne, kjøpe, miste eller bruke gjenstander.

Eksempler:
- Kompass.
- O-sko.
- Kebab.
- Busskort.
- Mystisk nøkkel.

### Flags

Tidligere hendelser kan påvirke senere situasjoner.

Eksempel: Dersom spilleren forlot en venn tidligere på dagen, kan dette få konsekvenser når de møtes igjen på kvelden.

### Skjulte valg

Alternativer kan være skjult frem til bestemte krav er oppfylt.

### Tekstkommandoer

Det skal være mulig å legge inn alternative tekstsvar, synonymer og hemmelige kommandoer. Det er ikke behov for en AI-modell eller avansert naturlig språkbehandling.

### Achievements

Eksempler:
- Bomkongen.
- Dagens bom.
- Siste mann på Moholt.
- Festkomiteens favoritt.
- O-dagens konge.

### Alternative avslutninger

Spilleren skal kunne avslutte dagen på forskjellige måter. Det skal også være mulig å avslutte spillet før dagen er ferdig dersom visse hendelser inntreffer.

En tilsiktet avslutning skal være en eksplisitt sluttblokk med en melding som forklarer avslutningen. Andre blokker må ha en videre kobling; manglende kobling er en valideringsfeil.

## Historie-editor

En viktig del av prosjektet er å lage en egen visuell editor for historien, slik at man slipper å redigere store JSON-filer manuelt.

Denne skal være separat fra selve spillet og kunne kjøres lokalt under utvikling.

Ønsket funksjonalitet:

- Opprette, redigere, kopiere og slette hendelser.
- Vise hendelser som noder i en interaktiv graf.
- Koble svaralternativer til andre hendelser.
- Dra og flytte noder.
- Zoome og panorere.
- Redigere hendelsestekster.
- Redigere statseffekter.
- Legge inn betingelser.
- Definere tilfeldige utfall.
- Administrere inventory, flags og achievements.
- Søke etter hendelser.
- Organisere hendelser etter tidspunkt eller kapittel.
- Testspille fra en vilkårlig hendelse med egendefinerte stats.
- Importere og eksportere JSON.
- Validere historien.

Valideringen bør blant annet oppdage:

- Referanser til hendelser som ikke finnes.
- Dupliserte ID-er.
- Hendelser som ikke kan nås.
- Utilsiktede blindveier.
- Hendelser uten svaralternativer som ikke er definert som avslutninger.
- Potensielle uendelige løkker.
- Ugyldige stats og effekter.

Vurder om et lettvektsbibliotek for grafvisualisering kan være hensiktsmessig her, fremfor å implementere hele grafeditoren fra bunnen av. Resten av prosjektet bør fortsatt holdes enkelt.

Editoren trenger ikke være offentlig tilgjengelig.

Første editor er implementert i `public/editor/` og åpnes lokalt på `/editor/` med `npm run dev`. Den bruker et vanlig mørkt arbeidsgrensesnitt, nodegraf med flytting, zoom og panorering, og redigeringsfelt for dagens blokktyper, koblinger, krav og effekter. Import/eksport, angre/gjør om og automatisk nettleserutkast er på plass. Validering og testspilling gjenbruker spillets moduler, også for teststart i valgt blokk med egne startverdier. Grafplassering lagres separat fra historiedataene. Visuell nettleserkontroll gjenstår; se [README.md](README.md#historie-editor) for bruk og avgrensninger.

## Toppliste og backend

Når spilleren avslutter spillet, skal vedkommende kunne skrive inn et navn eller kallenavn og registrere resultatet.

Topplisten kan vise:

- Rangering.
- Navn.
- Poengsum.
- Oppnådd avslutning.
- Achievements.
- Dato.
- Eventuelt antall gjennomførte spill.

Backend skal implementeres med PHP og MySQL for kompatibilitet med NTNUs webhosting.

Mulige API-endepunkter:

```
POST /api/start.php
POST /api/submit.php
GET  /api/leaderboard.php
```

Det bør ikke være mulig å bare endre poengsummen i nettleserkonsollen og sende inn et falskt resultat.

En mulig løsning er at serveren genererer en spillsesjon med et seed, og at klienten ved avslutning sender inn hele valghistorikken. Serveren kan da validere valgene og beregne poengsummen på nytt.

For å unngå unødvendig kompleksitet bør vi først vurdere hvor mye juksesikring som faktisk er nødvendig for et internt julekalenderspill.

Databasetilganger og andre hemmeligheter skal aldri eksponeres i frontend eller legges i Git.

Historien bør versjoneres slik at spillresultater kan valideres mot riktig versjon.

## Foreslått filstruktur

```
o-dag-simulator/
├── public/
│   ├── index.html
│   ├── css/
│   │   └── game.css
│   ├── js/
│   │   ├── main.js
│   │   ├── engine.js
│   │   ├── state.js
│   │   ├── conditions.js
│   │   ├── effects.js
│   │   ├── random.js
│   │   ├── terminal.js
│   │   └── leaderboard.js
│   ├── story/
│   │   ├── config.json
│   │   ├── morning.json
│   │   ├── midday.json
│   │   ├── afternoon.json
│   │   └── evening.json
│   └── api/
│       ├── start.php
│       ├── submit.php
│       └── leaderboard.php
├── editor/
│   ├── index.html
│   ├── editor.css
│   └── editor.js
├── server/
│   ├── config.example.php
│   └── validation/
├── database/
│   └── schema.sql
├── schemas/
│   └── story.schema.json
├── tests/
├── .gitignore
└── README.md
```

Dette er et forslag som kan forenkles eller justeres. Ikke opprett unødvendige filer bare for å følge strukturen.

## Hosting og publisering

Planen er å hoste spillet gratis via folk.ntnu.no.

Den ferdige nettsiden kan publiseres under:

```
https://brukernavn.folk.ntnu.no/o-dag/
```

Opplasting via NTNUs nettverksområde er testet. SFTP er et dokumentert alternativ.

Den manuelle hostingtesten på `https://albinw.folk.ntnu.no/o-dag-test/` er bekreftet av brukeren 3. desember 2026:

- HTML, CSS, JavaScript-moduler og innlasting av JSON fungerer i en undermappe.
- PHP 8.5 mottar JSON via POST og returnerer JSON. Både mysqli og PDO MySQL er tilgjengelige.
- PHP kan koble til MySQL, opprette en testtabell og lagre og lese norske tegn med utf8mb4.
- Testen fungerer på PC og på telefon via mobilnett uten NTNU-nett eller VPN.

Hjemmemappen `/home/shomed/a/albinw` er ikke synlig for webserverens PHP. Den fungerende konfigurasjonsfilen ligger derfor i `/web/folk/albinw/odag-private/database.php`, med filrettigheter 600. Mappen er sperret for HTTP-tilgang med `.htaccess` og `Require all denied`; sperringen er testet med en ufarlig tekstfil som ga Forbidden. PHP leser konfigurasjonen fra denne mappen via filsystemet. Private filer i `odag-private/` er utelatt fra Git, mens `.htaccess` kan versjoneres.

Eventuell passordbeskyttelse av selve spillet gjenstår. Et privat GitHub-repository gjør ikke den publiserte nettsiden privat.

Spillet skal kunne fungere under en undermappe og ikke være avhengig av å ligge på roten av domenet.

Spillmotoren og historien kjører i nettleseren etter at filene er lastet. Toppliste og eventuell synkronisering bruker serveren. Dette gir lokal spillavvikling, men ikke automatisk støtte for å åpne spillet uten nett. Utviklingsverktøyene bruker Node.js lokalt; produksjonsfilene trenger ingen Node.js-server.

Cloudflare Workers og D1 er et alternativ dersom NTNUs hosting viser seg å ha begrensninger.

## Utviklingsplan

### Midlertidig arbeidsliste – serveroptimalisering (utsatt)

Gjennomføres senere, når ikke alle jobber samtidig i editoren. Ingen av punktene skal endre serveroppsettet under den pågående historieskrivingen.

- [ ] La en vellykket lagring telle som oppdateringssjekk: neste ordinære sjekk kommer fire sekunder etter lagringen.
- [ ] Pause periodiske sjekker i skjulte faner etter at ventende endringer er lagret. Sjekk straks fanen blir synlig igjen.
- [ ] Fjern den ekstra tabellkontrollen per forespørsel. Bruk det vanlige oppslaget til å oppdage behov for førstegangsoppsett.
- [ ] Oppdater tilstedeværelse straks valgt blokk endres, men forny ellers tidsstempelet omtrent hvert tolvte sekund.

Prioriter de to første punktene. Aktive faner beholder oppdatering hvert fjerde sekund. Lagring per blokk i databasen vurderes senere dersom målinger viser et konkret behov.

### Fase 1 – Arkitektur

- Planlegg spillmotoren.
- Definer JSON-schema.
- Definer hvordan stats, betingelser, effekter og tilfeldighet håndteres.
- Planlegg hvordan spilltilstanden lagres.
- Planlegg grensesnittet mellom historie-editoren og spillmotoren.

### Fase 2 – Minimal spillbar prototype

- Terminalbasert brukergrensesnitt.
- Svar via tastatur og klikk.
- Traversering av hendelsesgrafen.
- Oppdatering av stats og poeng.
- En liten fiktiv testhistorie med 10–15 hendelser.
- Flere avslutninger.
- Mulighet for å starte på nytt.

### Fase 3 – Historie-editor

- Visuell graf.
- Redigering av hendelser og valg.
- JSON-import og eksport.
- Validering.
- Testspilling.

### Fase 4 – Utvidede spillmekanikker

- Inventory.
- Flags.
- Betingede valg.
- Tilfeldige hendelser.
- Achievements.
- Skjulte kommandoer.
- Lagring av pågående spill.

### Fase 5 – Backend og toppliste

- MySQL-database.
- PHP-API.
- Registrering av resultater.
- Grunnleggende juksesikring.
- Publisering på NTNUs webhosting.

### Fase 6 – Selve O-dagshistorien

- Skrive den faktiske historien.
- Legge inn interne referanser og humor.
- Balansere stats og poeng.
- Teste alternative veier.
- Forbedre brukeropplevelsen.

En mulig ferdig versjon kan ha 80–150 unike hendelser og en spilletid på 10–20 minutter. Dette er ikke et krav.

## Viktige utviklingsprinsipper

- Hold løsningen så enkel som mulig.
- Ikke hardkod historien i spillmotoren.
- Prioriter enkel historieskriving og utvidbarhet.
- Bruk generiske mekanismer fremfor spesialkode for hver hendelse.
- Ikke introduser store rammeverk uten en konkret begrunnelse.
- Sørg for at spillmotoren kan testes uavhengig av brukergrensesnittet.
- Bruk samme historieformat i editoren og spillet.
- Ikke gjør produksjonsløsningen avhengig av en Node.js-server.
- Ikke implementer funksjonalitet bare fordi den kan være nyttig i fremtiden.

## Første oppgave

Ikke start med å implementere hele prosjektet.

Begynn med å gjennomgå prosjektbeskrivelsen og foreslå en konkret, enkel arkitektur. Undersøk spesielt hvordan vi best kan strukturere hendelsesgrafen og JSON-schemaet slik at det både er fleksibelt og enkelt å redigere visuelt.

Vurder også hvilke funksjoner som bør implementeres i den generiske spillmotoren fra starten, og hvilke som enkelt kan legges til senere.

Presenter forslagene, eventuelle alternative løsninger og relevante avklaringsspørsmål før vi starter implementeringen.
