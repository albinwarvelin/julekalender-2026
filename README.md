# O-Dag Simulator

Et nettleserbasert tekstspill til julekalenderen i NTNUI Orientering. Spillmotoren kjører på spillerens enhet og bruker historiedata fra JSON. Serveren skal senere håndtere toppliste og eventuell synkronisering.

Foreløpig finnes en spillbar konsollprototype, spillmotor, historievalidering og en fiktiv testhistorie. Skjermen viser én hendelse om gangen med rask skrivemaskineffekt og klikkbare tekstvalg. På PC kan du også skrive nummeret og trykke Enter. Stats og poeng vises øverst, sammen med muligheten til å starte på nytt.

«Vis hele teksten» hopper over animasjonen. Nettleserens innstilling for redusert bevegelse viser teksten umiddelbart. Kommandolinjen vises for enheter med presis peker og støtte for hover, normalt PC med mus eller styreflate; på berøringsenheter brukes tekstvalgene.

## Lokal utvikling

Du trenger Node.js 22 eller nyere til utviklingsverktøyene. Kjør fra prosjektmappen:

```powershell
npm install
npm run dev
```

Åpne [http://127.0.0.1:4173/](http://127.0.0.1:4173/). Terminalen med lokalserveren må stå åpen mens du spiller. Stopp serveren med Ctrl + C. Hvis porten er opptatt, kan du velge en annen med `npm run dev -- 4174`.

Tester og historievalidering kjøres i en egen terminal:

```powershell
npm test
npm run validate
```

`npm test` bygger validatoren og kjører Node.js sine innebygde tester. `npm run validate` kontrollerer demoen med JSON-schemaet og grafkontrollen. En annen historiefil kan kontrolleres slik:

```powershell
npm run validate -- public/story/demo.json
```

Kommandoene kjører lokalt og trenger ingen NTNU-tilkobling. Første installasjon av utviklingspakken bruker npm. Motoren gjør ingen nettverkskall.

## Historie-editor

Kjør `npm run dev` og åpne [http://127.0.0.1:4173/editor/](http://127.0.0.1:4173/editor/). Editorens første oppstart åpner demoen; senere åpnes det siste nettleserutkastet. «Ny historie» gir en tom historie med en starthendelse og en avslutning.

1. Velg en blokk i listen eller kartet. Rediger teksten, klokkeslettet og valgene i sidepanelet.
2. Koble hvert valg til en blokk med «Neste blokk». Tilgangskrav sperrer eller skjuler valget. Et forsøk som kan mislykkes, kobles i stedet til en betingelsesblokk med utfall og «Ellers».
3. Utvid «Effekter» for å endre stats, poeng og flagg. «Historieinnstillinger» styrer stats, grenser, startverdier og flagg.
4. Dra blokker, panorer på bakgrunnen og bruk zoomknappene for å lese kartet. «Ordne graf» lager en ny plassering. Angre/gjør om gjelder både innhold og plassering.
5. Rett feilene under grafen. «Testspill» bruker samme motor som spillet og en kopi av utkastet. Du kan starte ved begynnelsen eller ved valgt blokk med egne stats og flagg.
6. Bruk «Eksporter JSON» for å laste ned en gyldig historiefil. For å bruke den i selve spillet erstatter du manuelt `public/story/demo.json` med eksporten. Editoren skriver ikke til prosjektfilene.

Utkastet lagres automatisk lokalt, også mens felt eller koblinger er uferdige. Det finnes ett utkast per nettleserprofil og nettadresse, inkludert port. JSON-eksport er en separat filkopi; grafplassering følger bare nettleserutkastet. Ved lagringsfeil vises «Last ned utkast», som gir en sikkerhetskopi du kan åpne igjen med «Importer JSON». Et uleselig lagret utkast bevares og kan lastes ned før du erstatter det.

Startblokker og blokker andre viser til kan ikke slettes før de er koblet om. Kopiering beholder tekst, krav og effekter, men gir blokken en ny ID. Endring av blokk-ID oppdaterer startblokk og innkommende koblinger automatisk.

Første versjon støtter `scene`, `check` og `end`. Tilfeldighet, inventory og achievements følger senere utvidelser av historieformatet. Editoren er en egen side i `public/editor/`; du kan utelate denne mappen når du publiserer spillet.

## Filer

- [PLAN.md](PLAN.md): prosjektplan, avklarte krav og verifisert NTNU-hosting.
- [STORY_FORMAT.md](STORY_FORMAT.md): historieformat, spilltilstand og motorens API.
- [public/story/demo.json](public/story/demo.json): historien med to temafester.
- [public/index.html](public/index.html), [game.css](public/css/game.css) og [main.js](public/js/main.js): terminalgrensesnitt med klikk, nummererte valg og omstart.
- [public/js/engine.js](public/js/engine.js): motor uten grensesnitt, nettverk eller lagring.
- [public/js/validation.js](public/js/validation.js): grafkontroll og feil som kan knyttes til felt i editoren.
- [public/editor/](public/editor/): lokal historie-editor med graf, skjemaer, utkast og testspilling.
- [schemas/story.schema.json](schemas/story.schema.json): formelt JSON-schema for formatversjon 1.
- [tests](tests): funksjonstester av motoren og historievalideringen.

UI-testene kjører den faktiske spill- og editorkoden mot minimale DOM-dobler. De kontrollerer spillvalg, redigeringsfelt, koblinger, utkast, import/eksport og testspilling, men bekrefter ikke visuell layout, native fokus eller faktisk mus- og mobiloppførsel. Spillet og editoren er foreløpig ikke visuelt kontrollert i en nettleser.

## Validatoren og nettleseren

[Ajv](https://ajv.js.org/standalone.html) er en lokal utviklingsavhengighet som lager en selvstendig JavaScript-validator fra JSON-schemaet. Den genererte filen ligger i `public/js/generated/story-schema.js` og versjoneres sammen med motoren. Både motoren og editoren bruker den samme valideringen.

Ved schemaendringer kjøres:

```powershell
npm run build:validator
```

Test- og valideringskommandoene gjør dette automatisk. Filen skal ikke redigeres manuelt. Nettleseren trenger verken Ajv, Node.js, en byggetjeneste eller et eksternt CDN for å kjøre de genererte modulene.

## Hosting

NTNU-hosting med PHP og MySQL er prøvd ut på PC og mobilnett; se [PLAN.md](PLAN.md#hosting-og-publisering). Filene i `o-dag-test/` er denne hostingtesten, og er separate fra spillmotoren.

Produksjonsløsningen skal bruke statiske spillfiler og et PHP/MySQL-API for topplisten. Den lokale webserveren server bare innholdet i `public/` og binder seg til `127.0.0.1`. Den laster moduler og JSON via HTTP; dobbelklikking på en HTML-fil er ikke utviklingsoppsettet. Ved senere publisering legges innholdet i `public/` i spillets mappe på webområdet.

Det er foreløpig ikke implementert toppliste, synkronisering, lagring av spill eller støtte for å åpne spillet uten nett. Databasepassord oppbevares bare på NTNU-serveren i den HTTP-sperrede mappen `odag-private/`; private filer der er utelatt fra Git.
