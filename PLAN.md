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

NTNU tilbyr etter det vi har funnet gratis personlig webhosting med PHP og tilgang til MySQL. Dette må verifiseres mot dokumentasjonen før backend implementeres.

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
- Se tidligere hendelser i konsollen.
- Se nåværende tidspunkt, stats og poengsum.

Skrivemaskinanimasjoner skal kunne hoppes over slik at det ikke blir frustrerende å spille flere ganger.

## Spillmotor og historiestruktur

Historien skal representeres som en rettet graf, ikke et rent beslutningstre.

Forskjellige veier skal kunne møtes igjen i samme hendelse. Spilleren beholder likevel stats, gjenstander og konsekvenser av tidligere valg.

Dette er viktig for å unngå at antallet hendelser som må skrives vokser eksponentielt.

Hver hendelse skal ha en unik ID og kan inneholde:

- Beskrivende tekst.
- Tidspunkt eller tidsbruk.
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

Et alternativ kan for eksempel kreve at spilleren har over 40 energi eller har gjennomført en bestemt tidligere hendelse.

### Tilfeldige utfall

Et valg kan føre til forskjellige hendelser med ulik sannsynlighet. Tilfeldigheten bør være seed-basert slik at et gjennomført spill kan reproduseres.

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

Filene kan etter planen lastes opp via NTNUs nettverksområde eller SFTP.

Det skal undersøkes om spillet kan passordbeskyttes med .htaccess eller annen tilgangsstyring. Et privat GitHub-repository gjør ikke den publiserte nettsiden privat.

Spillet skal kunne fungere under en undermappe og ikke være avhengig av å ligge på roten av domenet.

Cloudflare Workers og D1 er et alternativ dersom NTNUs hosting viser seg å ha begrensninger.

## Utviklingsplan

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