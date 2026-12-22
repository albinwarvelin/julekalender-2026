# O-Dag Simulator

Et nettleserbasert tekstspill til julekalenderen i NTNUI Orientering. Spillmotoren kjører på spillerens enhet og bruker historiedata fra JSON. PHP/MySQL lagrer fullførte runder og topplisten, og deler editorprosjektet mellom forfatterne.

Foreløpig finnes en spillbar konsollprototype, spillmotor, historievalidering og en fiktiv testhistorie. Spillet bruker en sammenhengende logg med lik monospace-typografi og klikkbare tekstvalg som `[1] Bli med`. Hendelsestitler vises bare i editoren. Tidligere hendelser og beslutninger blir stående som tekst, mens bare siste hendelse har aktive valg og skrivefelt. På PC kan du også skrive nummeret og trykke Enter. Omstart tømmer loggen og starter en ny runde.

Meldingen skrives med omtrent 100 tegn i sekundet som grunnhastighet: tid og sted, totalverdier for stats og poeng, endringer, hendelsestekst og eventuelt spørsmål. Deretter skrives hvert valg med tilhørende hint før neste valg begynner. Prosa sakker litt inn før setningsslutt, med 75 ms pause ved komma/kolon, 220 ms ved setningsslutt og 300 ms mellom avsnitt. Før valgene er pausen 400 ms; mellom valg minst 150 ms. Sammenfallende pauser bruker den lengste verdien. Tall og vanlige forkortelser gir ikke setningspauser; stats og klokkeslett skrives jevnt. Rytmen beregnes lokalt fra den viste teksten og bruker ikke spillets seed.

Valgene aktiveres og svarfeltet åpnes når hele utskriften er ferdig. Nye spørsmål i samme blokk bruker også skriveeffekten. Enter under utskrift eller et kort tapp i spillområdet på telefon viser straks hele meldingen, inkludert alle valg og hint, uten å ta et valg. Det er ingen egen knapp eller hjelpetekst for dette. Sveip og lange trykk fullfører ikke utskriften, og et tapp som startet under utskrift kan ikke klikke gjennom til et valg. Nettleserens innstilling for redusert bevegelse viser meldingen umiddelbart og bruker en stillestående markør.

Valgnummeret står i en egen kolonne. Lange valgtekster brytes med hengende innrykk slik at fortsettelseslinjene starter etter nummeret, også for `[Enter]` og tosifrede valgnummer. Valgene har litt avstand mellom seg. Hint står på en egen innrykket linje med `Hint:`, mens sperreforklaringer merkes `Utilgjengelig:`. Begge følger skriveeffekten og beholder eventuell oransje tekstmarkering.

Skriv `##` rett foran et ord for å vise det i oransje, for eksempel `##Marie ##Kvarme`. `##@name` markerer hele verdien av variabelen, også navn med mellomrom. Dette fungerer i hendelsestekst, steder, spørsmål, valg og valghint. Markeringen beholdes i historikken. Spillerens svar tolkes fortsatt som vanlig tekst. Negative statsendringer og poengendringer vises i rødt; positive endringer, tid, sted og øvrig konsolltekst bruker samme skarpe grønnfarge. Hendelser skilles med en rad bindestreker som tilpasser seg visningsbredden. Valg endrer ikke utseende ved hover; tastaturfokus har en synlig markering.

Spillet har én aktiv `>`-linje med et rammefritt, ekte tekstfelt og blinkende blokkmarkør ved innsettingspunktet. På PC brukes samme felt til valgnummer og tekstsvar; på berøringsenheter brukes trykkbare tekstvalg og svarfelt ved spørsmål. Flere spørsmål stilles ett om gangen. Svarene valideres underveis, men motoren mottar dem samlet etter siste spørsmål. På mobil har tekstsvar også en ren `[ Enter ]`-kommando, siden enkelte skjermtastaturer mangler Enter. Farger og typografi er felles for spillet og testspillingen.

Når bare ett valg vises, merkes det med «Enter» i stedet for et nummer. På PC kan du trykke Enter med tom kommandolinje for å gå videre; valget kan også klikkes eller trykkes på mobil. Ved flere valg vises de vanlige numrene. Dette gjelder også testspillingen i editoren.

Hver hendelse viser stats og poeng i to rader: totalverdiene på første rad og endringene rett under de tilhørende tallene. Uendrede verdier har tomt felt på andre rad. Endringen beregnes fra faktisk tilstand før og etter overgangen, inkludert mellomliggende betingelser og trekninger og eventuelle maks-/minimumsgrenser. Loggen beholder verdiene ved hver hendelse. Stats og poeng vises med norsk desimalkomma, høyst to desimaler og uten overflødige nuller, for eksempel `1,2` og `1,23`. Avrundingen gjelder bare visningen; motoren beholder den fulle presisjonen i beregninger og betingelser.

Ny utskrift følger bunnen bare når spilleren allerede er nederst; når spilleren blar opp, flyttes ikke visningen tilbake. Historiske tekster og svar er øyeblikksbilder og endres ikke av senere variabelverdier. Loggen lagres ikke mellom sideoppdateringer. Tid og sted vises bare på hendelser som selv oppgir dem; tomme felt arver ingen synlig verdi. Motoren husker fortsatt siste tidspunkt for å kontrollere tidslinjen.

Konsollendringen krever `public/css/game.css`, `public/js/text.js`, `public/js/typing.js`, `public/js/player.js`, `public/js/input-form.js`, `public/js/engine.js` og `public/editor/app.js` i de tilsvarende mappene under `/web/folk/albinw/o-dag/`. Husk de nye filene `js/text.js` og `js/typing.js`. Last inn på nytt med Ctrl+Shift+R etter at alle filene er kopiert. Historier og databaseformat er uendret.

## Lokal utvikling

For intern statistikk: dobbeltklikk **Start analyse.cmd**. Det [lokale analyseverktøyet](tools/analytics/README.md) bruker spillets eksisterende databasepålogging til å hente runder med faste lesespørringer og viser en sorterbar rundetabell, verdifiltre og fordelinger av poeng, stats og svar. Påloggingen oppgis én gang og huskes lokalt. Ingen ny databasebruker er nødvendig; NTNU-nett/VPN kreves.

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

Nye blokker får `TODO: skrive tekst` i tittel, hendelsestekst og valgtekst der feltene finnes. Nye spørsmål, egne risikohint og sperreforklaringer får samme markør når de legges til. Markørene lagres med utkastet og vises som varsler under grafen; trykk på et varsel for å åpne riktig felt. Erstatt TODO-teksten for å fjerne varselet. ID-er genereres som før, og valgfrie klokkeslett og steder fylles ikke ut automatisk. Eksisterende tekst beholdes. TODO-varsler stopper ikke testspill eller eksport.

Tidskontrollen varsler dersom en mulig vei fra starten går til et tidligere klokkeslett, også gjennom blokker uten egen tid eller med skjult tidsvisning. Varselet viser kildeblokk, valg/utfall og begge klokkeslettene. Trykk på det for å redigere klokkeslettet i målblokken. Kontrollen vurderer grenene konservativt, uten å bevise hvilke betingelser som kan oppfylles. Dette er bare et varsel: spillmotoren og serverens kontroll av fullførte runder tillater tidligere klokkeslett, også overganger etter midnatt som 23:50 til 00:10. Klokkeslettet angir ikke en dato.

1. Velg en blokk i listen eller kartet. Rediger teksten, klokkeslettet og valgene i sidepanelet. Hendelsestekst og valgtekst har tekstfelt som vokser med innholdet og tilpasser seg panelbredden. «Vis klokkeslett» lar deg skjule tiden på akkurat denne hendelsen, uten å endre tidslinjen videre i historien.
2. Dra fra et nummerert punkt under en blokk til neste blokk. Hele blokken er mål; pilen treffer overkanten direkte uten inngangsprikk. Punktene følger rekkefølgen på valgene og utfallene; «E» er «Ellers» på betingelser. Escape eller slipp på bakgrunnen avbryter koblingen. Med tastatur kan du aktivere utgangspunktet med Enter og deretter aktivere målblokken. Du kan også bruke «Neste blokk» i sidepanelet. «Opprett neste hendelse» oppretter og kobler inn en ny hendelse direkte. Den gamle fortsettelsen og de andre blokkenes plassering beholdes, og tittelen markeres slik at du kan skrive med en gang. Hele handlingen kan angres. Tilgangskrav sperrer eller skjuler valget. Et forsøk som kan mislykkes, kobles til en betingelsesblokk eller en tilfeldighetsblokk.
3. Utvid «Effekter» for å endre stats, poeng og flagg. «Historieinnstillinger» styrer stats, grenser, startverdier og flagg.
4. Grafen flyter ovenfra og ned, med sideveier ved siden av hverandre. Dra blokker for å feste øvre venstre hjørne til nærmeste prikk i rutenettet. Prikkene følger kartet ved zoom og panorering. Nye og automatisk ordnede blokker følger også rutenettet; eksisterende plasseringer beholdes til du flytter blokken eller bruker «Ordne graf». Eldre utkast og prosjektfiler legges automatisk om til loddrett retning første gang de åpnes; omleggingen kan angres. Nyere prosjektfiler beholder plasseringene dine. Angre/gjør om gjelder både innhold og plassering.
5. Feilene under grafen viser blokk, valg eller utfall og feltet som må rettes. Trykk på en feil for å åpne og markere feltet; forklaringen vises også ved feltet. «Testspill» går til første feil hvis historien ikke er klar. Varsler stopper ikke testspill. Når feilene er rettet, bruker testen samme motor og konsollvisning som spillet og en kopi av utkastet. Du kan starte ved begynnelsen eller ved valgt blokk med egne startverdier og seed. «Visning» lar deg velge rask test uten skriveanimasjon i editoren eller «Som spiller (ny fane)» med vanlig spillvisning og animasjon.
6. Bruk «Lagre prosjekt» for å laste ned en `.odag.json`-fil med hele utkastet og grafplasseringene, også når historien har feil eller uferdige felt. «Åpne fil» åpner prosjektfiler og vanlige historiefiler. «Eksporter historie» gir en gyldig historiefil til spillet. For å bruke den i selve spillet erstatter du manuelt `public/story/demo.json` med eksporten. Editoren skriver ikke til prosjektfilene.

Utkastet lagres automatisk lokalt, også mens felt eller koblinger er uferdige. Det finnes ett utkast per nettleserprofil og nettadresse, inkludert port. Bruk «Lagre prosjekt» for en separat filkopi med grafplasseringene; eksportert spillhistorie inneholder bare spilldataene. Ved lagringsfeil blir du bedt om å lagre en prosjektfil før du lukker siden. Et uleselig lagret utkast bevares og kan lastes ned før du erstatter det.

«Som spiller» overfører et separat øyeblikksbilde via nettleserens lokale lagring, uten publisering eller endring av fellesprosjektet, nettleserutkastet eller den offentlige historiefilen. Hver test får en egen lenke som virker i samme nettleserprofil og på samme nettsted i ett døgn. Gamle testkopier ryddes når en ny test opprettes. En manglende eller utløpt kopi gir feilmelding; spillet faller ikke tilbake til demohistorien. Hvis nettleseren blokkerer den nye fanen, kan «Åpne spillvisningen» brukes fra testoppsettet.

På PC kan du dra skillelinjene ved blokkliste og redigeringspanel for å endre bredden. Piltastene justerer en fokusert skillelinje; dobbeltklikk eller Home gjenoppretter standardbredden. Breddene huskes i nettleseren og påvirker ikke historien eller angrehistorikken. På smale skjermer legges panelene under hverandre.

Kartet kan panoreres fritt i begge akser ved å dra bakgrunnen, rulle med musen eller bruke styreflaten. Shift + rull flytter vannrett. Ctrl + rull (Command på Mac) zoomer rundt pekeren; pluss- og minusknappene zoomer rundt midten. Zoomområdet er 15–300 %. «Vis valgt» finner tilbake til valgt blokk. Blokker kan også plasseres ovenfor og til venstre for kartets opprinnelige nullpunkt; snapping følger fortsatt prikkene.

Mens du drar, følger blokken, utgangspunktene og linjenes endepunkter pekeren, høyst én gang per skjermbilde. Libavoid forbedrer rutene rundt andre blokker i en bakgrunnstråd underveis. Linjene kan ligge litt etter pekeren; valgtekstene beholder plasseringen til slipp. Ved slipp festes blokken til rutenettet, tekst og kryss oppdateres og flyttingen lagres som én angrehandling. Bare den ferdige flyttingen sendes til samarbeidsserveren. Escape eller avbrutt pekerfangst gjenoppretter plasseringen. Nye og kopierte blokker plasseres nær midten av det synlige kartutsnittet uten å flytte kameraet, helst på en ledig plass i utsnittet. Innsetting etter et valg prøver først en ledig synlig plass under kildeblokken. Hvis utsnittet er fullt eller mindre enn blokken, brukes midten; da kan blokker overlappe. En stiplet forbindelse betyr at ruteren ikke fant fri vei, for eksempel fordi en annen blokk dekker et koblingspunkt.

ID-er bruker fortsatt små engelske bokstaver (`a–z`), tall og understrek (`_`), og må starte med en bokstav. Norske tegn brukes fritt i titler og historietekst. For eksempel må en valg-ID som `ovetileksamenpåloftet` endres til `ovetileksamenpaloftet` før testspill. Feilen peker direkte til «Valg-ID» for det aktuelle valget.

Sletting skjer uten bekreftelsesvindu. Blokken fjernes, og innkommende koblinger tømmes; teksten, kravene og effektene på de berørte valgene og utfallene beholdes. Valideringen ber deg velge nye mål. Én angrehandling gjenoppretter både blokk, plassering og koblinger. Startblokken må byttes med «Bruk som start» før den kan slettes; dette forklares ved sletteknappen. Kopiering beholder tekst, krav og effekter, men gir blokken en ny ID. Endring av blokk-ID oppdaterer startblokk og innkommende koblinger automatisk.

Tastatursnarveier i editoren:

| Snarvei | Handling |
| --- | --- |
| Ctrl+Z | Angre |
| Ctrl+Y / Ctrl+Shift+Z | Gjør om |
| Delete / Backspace | Slett valgt blokk |
| Ctrl+D | Kopier valgt blokk |
| Ctrl+S | Last ned prosjektfil |
| Escape | Avbryt en påbegynt kobling eller flytting |

På Mac kan Command brukes i stedet for Ctrl. Under tekstredigering beholder feltene vanlig oppførsel for sletting og angre; Ctrl+S lagrer fortsatt prosjektet. Snarveier for blokker brukes ikke inne i dialogene for innstillinger og testspilling.

Editoren støtter `start`, `input`, `scene`, `check`, `random` og `end`. Inventory og achievements følger senere utvidelser av historieformatet. Editoren er en egen side i `public/editor/`; du kan utelate denne mappen når du publiserer spillet.

For tilfeldige utfall: velg «Tilfeldighet» som ny blokktype, eller «Legg inn tilfeldighet» under et valg. Sett suksessprosenten og koble «Lykkes» og «Mislykkes» til ønskede hendelser. Restprosenten beregnes automatisk. Blokken har ingen spillertekst og trekningen skjer uten mellomskjerm. På valget styrer «Informasjon om risiko» om spilleren får ingen informasjon, et eget hint eller automatisk prosentvisning. Skriv resultatteksten i hendelsene etter trekningen. Felles effekter gjelder begge utfall; hvert utfall kan også ha egne effekter.

I betingelsesblokker og tilgangskrav skriver du hele kravet i «Betingelse». Kombiner tekstvariabler, tallvariabler, stats og flagg med `&&` (OG), `||` (ELLER), `!` (IKKE) og parenteser. Eksempel for historien O-dag:

```text
(@navn == "sara" && promille < 1.0) || (@navn == "peter" && energy != 100)
```

Bruk `==`, `!=`, `<`, `<=`, `>` og `>=` for sammenligning. `@navn contains "sara"` søker etter en delstreng; `!(@navn contains "sara" || @navn contains "peter")` utelukker begge navnene. Tekst normaliseres til Unicode NFC, små bokstaver og enkle mellomrom som før; tall sammenlignes med full presisjon. Punktum brukes i desimaltall. Enkle tekstord kan stå uten anførselstegn, mens tekst med mellomrom eller skilletegn må stå i doble anførselstegn. Komma og `&` inne i slike tekststrenger er bokstavelige tegn.

Spørsmålstegnet ved betingelsesfeltet viser syntaks og tilgjengelige ID-er når du holder pekeren over det eller fokuserer det med tastaturet. Escape skjuler hjelpen. Tilsvarende forklaringer i editoren finnes også bak spørsmålstegn. Variabler skrives `@id`, stats `stats.id` og flagg `flags.id`. Stat- og flagg-ID-er kan også stå uten prefiks hvis ID-en er entydig. Bruk ID-en, ikke visningsnavnet: stat «Energi» heter `energy` i den vedlagte historien. Et flagg kan stå alene, som `flags.helped_friend`, eller negeres med `!flags.helped_friend`. Prioriteten er parenteser, `!`, sammenligning, `&&`, deretter `||`.

Feil viser linje og kolonne i uttrykket, og kan klikkes for å åpne riktig felt. Variabler må fortsatt være garantert utfylt på alle veier inn til hendelsen, også hvis et deluttrykk kan kortsluttes. Uferdige uttrykk kan lagres lokalt og i samarbeid, mens feil stopper testspill og historieeksport. Uttrykk tolkes av en avgrenset parser; de kjøres ikke som JavaScript. Hvert uttrykk kan være høyst 4096 tegn og tolkes én gang ved spillstart.

Eldre krav beholdes uendret når en historie åpnes. De vises som tilsvarende uttrykk i redigeringsfeltet, og først ved redigering lagres `{ "expression": "..." }`. De eldre tekstlistene med komma og `&` beholder sin betydning i gamle krav; det nye uttrykksfeltet bruker `||` og `&&`. Før nye uttrykk deles må alle oppdatere `public/editor/` (også `server/store.php`) til `/web/folk/albinw/o-dag/editor/` og `public/js/` (også nye `conditions.js` og `generated/story-schema.js`) til `/web/folk/albinw/o-dag/js/`. Last editoren på nytt med Ctrl+Shift+R. Ingen databasemigrasjon eller automatisk omskriving av fellesprosjektet er nødvendig.

Ved redigering gjenbrukes kartblokker, pilruter og blokklisterader, også når hendelsestekst eller tittel endres. En endret valgtekst eller betingelse får ny tekstplassering mens de andre etikettene beholder plassen sin. Flytting, endret blokkstørrelse og nye koblinger beregner nye pilruter. «Ordne graf» vurderer fortsatt hele oppsettet med gjeldende tekstlengder. Forhåndsvisning av en ny kobling oppdaterer bare sin egen linje, høyst én gang per skjermbilde.

Tekstendringer legges straks i den lokale modellen. Tekstfelt, felthøyde, angreknapper og korte valgoppsummeringer følger skrivingen. Kart og valideringsmeldinger oppdateres etter 300 ms skrivepause. Validering og plassering av piltekst kjøres i små porsjoner med et tidsbudsjett på 4 ms mellom avbruddspunktene; nye tastetrykk avbryter gamle jobber og utdaterte resultater forkastes. Nettleserens bakgrunnsprioritet brukes når den er tilgjengelig, med vanlig oppgavekø som reserve.

Pilruting bruker libavoid-js 0.5.0 (WebAssembly) i en vedvarende Web Worker. Beregningen gjenbruker rutetilstanden ved flytting, og SVG-elementer for uendrede piler beholdes. Det finnes høyst én aktiv jobb og én ventende jobb; nye pekerposisjoner erstatter den ventende jobben. Sene resultater fra et eldre kart forkastes, og en foreløpig tegning endrer aldri prosjektmodellen. Bare blokkgeometri, koblinger og nødvendige etiketter sendes til beregningen. Nettleseren trenger støtte for modul-workers og WebAssembly. Node-verktøy og ikke-visuelle tester bruker samme adapter med Node-utgaven av WASM-biblioteket.

«Ordne graf» er fortsatt en separat beregning av blokkplasseringer, med libavoid ved vurdering av kandidatene. Et godkjent oppsett registreres samlet i prosjektmodellen før tegningen oppdateres. Ruteren startes på nytt med dette oppsettet slik at tidligere omveier ikke beholdes fra før ordningen. Endringer under grafberegningen avbryter resultatet. Åpning uten lagrede posisjoner bruker en rask førsteplassering, uten å prøve alle rutede oppsettskandidater. Ingen Node.js-server er nødvendig i produksjon, og historieformatet og databasen er uendret.

Bibliotekets nettleserfiler, WASM og lisens ligger i `public/editor/vendor/libavoid/` og skal beholdes samlet ved opplasting. Etter en eksplisitt oppdatering av den versjonslåste npm-avhengigheten kopieres distribusjonsfilene med `npm run vendor:libavoid`; skriptet kontrollerer versjonen. Biblioteket og byggeinstruksjonene finnes på [libavoid-js](https://github.com/Aksem/libavoid-js). Koden distribueres under LGPL-2.1-or-later, med lisensfilen vedlagt.

Ferdige piler vises før piltekstene plasseres. Hvis nettleserens bakgrunnskø står stille, prøver en timer samme arbeid etter 100 ms uten dobbeltkjøring. Feil i tekstplasseringen vises over kartet og fjerner ikke de ferdige pilene. En worker som ikke svarer innen 30 sekunder, avsluttes med en synlig feilmelding; neste beregning kan starte en ny worker. Tidsgrensen sier ikke hva som blokkerte beregningen. Ved problemer i én nettleser: prøv Ctrl+Shift+R og et privat vindu, og noter eventuell feilmelding over kartet.

Lokalt nettleserutkast lagres 350 ms etter siste endring. Ventende utkast skrives også når siden skjules eller lukkes. Menyvalg og blokkbytte bruker siste innhold med en gang. Eksport og testspill bruker alltid siste modell og synkron validering, også før utkastet er skrevet. Samarbeidslagring beholder 750 ms skrivepause og sjekk hvert fjerde sekund. Vanlige blokkendringer kopierer og sammenligner bare den aktuelle blokken; uendret tilstand deles skrivebeskyttet med angrehistorikken. Nye tegn under en pågående lagring beholdes som ulagrede endringer, også hvis teksten skrives tilbake til den forrige serververdien. Samarbeidssvar og markeringer venter under skriving, tekstkomposisjon og interaksjon med kartet. Ventende svar brukes etter skrivepausen og før neste lagring.

Hver spillrunde får en ny seed. Seed vises bare ved avslutning og kan kopieres. Samme seed, historieversjon, startverdier og handlinger gir samme runde. I testoppsettet kan du skrive inn en seed for å gjenskape en runde; tomt felt gir en ny. Teststart midt i historien begynner en ny tilfeldig sekvens og gjenskaper derfor ikke automatisk et senere punkt i en full runde. Fullførte vanlige runder lagres med seed og historikk; pågående runder har ikke gjenopptak.

Kartblokkene viser tittel og ID på samme rad og høyst to linjer fra hendelsesteksten. Blokkene vokser i bredden slik at hele tittelen og ID-en får plass. Koblingspunkter, pilruter og sentrering bruker blokkens faktiske mål. «Ordne graf» tar hensyn til størrelsen; lagrede manuelle plasseringer beholdes ved tekstendringer. Hele valgteksten vises på alle piler og brytes over flere linjer, uten tallprefiks; tallene og symbolene beholdes i koblingspunktene. Valgt blokk får gullgul ramme og varm bakgrunn, og utgående koblingspunkter, linjer, pilspisser og tekster får samme gulfarge. Valgene i redigeringspanelet starter sammenfoldet med tekst og en effektoversikt; trykk for å åpne redigeringsfeltene.

Under «Effekter» viser editoren bare lagrede effekter. «+ Legg til effekt» åpner en liste med tilgjengelige stats, poeng, flagg og variabler. Velg et felt og skriv verdien; «Fjern» tar bort én effekt, og Angre gjenoppretter den. Stats og poeng bruker tallendringer. Flagg og variabler settes til den angitte verdien og kan erstatte tidligere verdi. Variabeleffekter bruker `effects.variables` i JSON; tekst må være utfylt, og tall beholder full presisjon. En variabel satt på én gren er bare garantert videre på den grenen. Også to valg fra samme blokk til samme mål kontrolleres hver for seg.

Før variabeleffekter brukes i samarbeid, last opp hele `public/editor/` (inkludert `server/store.php`) og `public/js/` (inkludert `generated/story-schema.js`) til `/web/folk/albinw/o-dag/editor/` og `/web/folk/albinw/o-dag/js/`. Alle deltakere må laste inn på nytt med Ctrl+Shift+R. Eksisterende historier endres ikke automatisk, og databasetabellene trenger ingen endring.

«Variabler» i topplinjen åpner en arbeidsvisning som fyller vinduet. Velg tekst-/tallvariabler, stats eller flagg i menyen til venstre og rediger til høyre. Variabler vises først; stats og flagg er skjult til du velger dem. «Tilbake til historien» returnerer til kartet. Alle tre typene kan slettes uten bekreftelsesvindu og gjenopprettes med Angre-knappen eller Ctrl+Z utenfor tekstfeltene. Ved sletting av en stat slettes også startverdien. Referanser i hendelsene beholdes og vises som valideringsfeil; gamle effekter kan redigeres eller fjernes i blokken. Andres endringer beskyttes av samme versjonskontroll som ellers i samarbeid.

Ingen variabler eller spørsmål legges inn på forhånd. Opprett variabelen, legg så til et spørsmål i en start- eller inndatablokk. Spørsmålene kommer etter hendelsesteksten, og alle må besvares før Fortsett. Tall godtar komma eller punktum. Bruk `@id` i senere tekster og `@@` for et vanlig @-tegn. Valideringen stopper testspill hvis en variabel kan mangle på en vei inn til hendelsen. Dette vurderer grafens veier konservativt, uten å bevise at betingelser utelukker en gren.

De samme tekstfeltene kan vise nåværende stats, flagg og poeng: `Du har @stats.energy energi og @score poeng. Hjulpet venn: @flags.helped_friend.` Bruk ID-en fra «Variabler», ikke visningsnavnet. Flagg vises som `ja`/`nei`; tall har høyst to desimaler uten avsluttende nuller. Ukjente henvisninger gir feltfeil. `@@stats.energy` viser teksten `@stats.energy` bokstavelig. Hvis en eldre historie har en egendefinert variabel med ID `score`, beholder `@score` den betydningen. Last opp oppdaterte `js/variables.js`, `js/engine.js` og `editor/app.js` til tilsvarende mapper på serveren; historieformatet og databasen er uendret.

Testspill bruker også hele vinduet. Startoppsettet ligger til venstre før testen starter og skjules etter «Start test», slik at historien får mest mulig plass. «Vis testoppsett» åpner det igjen for å endre startverdier eller starte en ny test. «Tilbake til historien» bevarer kartets plassering og utkastet.

Nye historier får en startblokk med tom spørsmålsliste. Eldre historier endres ikke automatisk; «Legg til startblokk» i Historieinnstillinger eller blokktype «Start» setter en tom start foran den gamle og kan angres. «Blokktype» bytter mellom hendelse med valg og inndata. Behold ett valg uten tilgangskrav eller hint før konvertering til inndata, slik at veien videre og effektene bevares. Ved teststart midt i historien kan du oppgi nødvendige variabelverdier i testoppsettet.

## Samarbeid i editoren

«Samarbeid» åpner ett felles prosjekt. Velg Albin, Peter, Sondre eller Isak; navnene brukes til markeringer og krever ikke passord. Hvis prosjektet ikke er opprettet, kan første person dele det åpne utkastet med «Del dette prosjektet». Et eksisterende fellesprosjekt åpnes direkte. Det lokale nettleserutkastet beholdes separat og åpnes igjen med «Til lokalt utkast».

Egne endringer lagres etter 750 ms skrivepause. Andre personers endringer og valgte blokker hentes hvert **fjerde sekund**, uten overlappende forespørsler. Hver person har en fast farge og vises med navn rundt valgt blokk. Markeringen reserverer ikke blokken. Etter omtrent 25 sekunder uten kontakt forsvinner markeringen. Blokkplasseringene deles; zoom, panorering og panelbredder er lokale.

Endringer i ulike blokker flettes. Nodeinnhold og plassering deler én versjon per blokk; historieinnstillingene har en egen versjon. En lagring som treffer en endret versjon, avvises i sin helhet, og den berørte blokken lastes fra serveren. Ulagrede endringer i andre blokker beholdes. Angre/gjør om gjelder bare egne handlinger og stoppes hvis en berørt blokk senere er endret av andre. «Ny historie» og «Åpne fil» erstatter hele fellesprosjektet etter bekreftelse og versjonssjekk. Prosjektbytte starter ny angrehistorikk.

Ved nettbrudd lastes nyeste serverversjon når forbindelsen kommer tilbake. Endringer som ikke rakk å bli lagret, forkastes. Det er ingen sammenslåing eller gjenoppretting etter nettbrudd.

### Prøve samarbeidet lokalt

Kjør `npm run dev:shared` og åpne [http://127.0.0.1:4174/editor/?shared=1](http://127.0.0.1:4174/editor/?shared=1). Du trenger PHP 8 med PDO SQLite, samt intl og mbstring for topplisten. `PHP_BINARY` kan peke til PHP-programmet; en portabel utgave i `.local/php/php.exe` brukes automatisk på Windows. Lokalserveren bruker `.local/editor.sqlite` og `.local/game.sqlite`, uten tilgang til NTNU-databasen. Hele `.local/` er utelatt fra Git.

Bruk to nettleserfaner og velg ulike navn for å prøve oppdateringer og markeringer. Nettleserutkastet på port 4173 er et annet enn det på 4174: lagre en prosjektfil fra 4173 og åpne den på 4174 før du deler din egen historie. Vanlig `npm run dev` fortsetter å fungere for lokal redigering; den statiske serveren kjører ikke PHP og deler aldri PHP-kildekode.

«Ordne graf» prioriterer utgangenes rekkefølge og prøver ulike rekkefølger innenfor hver rad for å redusere kryss. Kjeder og felles fortsettelser justeres mot hverandre. Tre varianter av plasseringen vurderes med ferdige pilruter og tekstfelt: overlapping, unødvendige returer, kryss, delte linjestrekninger, svinger, lengde og samlet størrelse teller med. Avstanden beregnes per forbindelse ut fra valgteksten og forgjengerne, slik at en lang tekst på én gren ikke sprer parallelle grener. Enkle kjeder får mindre avstand; felles fortsettelser legges under alle sine forgjengere. Små senterforskjeller fra rutenettet kan utlignes ved ankomsten, slik at kjedens pil blir rett. Dette er en begrenset søkeprosess, uten garanti for færrest mulige kryss. Lagrede plasseringer beholdes ved vanlig redigering. Ordningen kan angres og endrer aldri historien eller valgrekkefølgen.

Pilene i kartet går rundt andre blokker med avrundede hjørner og søker separate ruter fra andre piler. Fremoverkoblinger prøver først en vei som bare går nedover og sideveis. En omvei oppover brukes når blokker sperrer en slik vei, eller historien faktisk går tilbake. Ruten beregnes på nytt ved flytting. Blokker som overlapper eller dekker et koblingspunkt, må flyttes fra hverandre for at pilen skal få fri vei. Kryssende koblinger kan fortsatt forekomme.

Valgtekstene ligger på lange rette linjestrekninger når det er plass. På korte piler legges teksten tett ved siden av linjen, slik at hele forbindelsen beholdes. Begge pilender og svingene beskyttes mot tekstens bakgrunn. Teksten vises fullt, med linjebryting og uten ramme, festepunkt eller separat pekestrek; bredden måles i nettleseren. Piler til samme blokk fordeles langs toppkanten. Blokken er fortsatt ett mål ved tegning av nye koblinger. Kryss markeres med et lite brudd i underliggende linje. Samme libavoid-ruter brukes etter grafordning, innlasting og manuell flytting; tegningen avhenger ikke av midlertidige korridorer fra «Ordne graf». Blokkplasseringene lagres i prosjektfilen, mens rutene beregnes fra geometrien. Inkrementelt beholdte ruter kan avvike fra rutene etter en ny innlasting, uten at blokkplasseringene endres.

### Legge samarbeidet på folk.ntnu.no

1. For editoren: last opp hele `C:\Users\albin\projects\julekalender-2026\public\editor\` til `o-dag/editor/` på serveren og hele `public/js/` til `o-dag/js/`. Ta med alle undermapper, særlig `editor/vendor/libavoid/`, `editor/server/` og `js/generated/`. De nye filene `avoid-router.js`, `graph-worker.js`, `graph-jobs.js` og `worker-client.js` må følge med. `editor/vendor/libavoid/libavoid.wasm` må lastes opp som binærfil, uten tekstkonvertering. Worker-filene må kunne lastes som JavaScript fra samme nettsted; WASM bør serveres som `application/wasm`. Last siden på nytt etter at hele kopieringen er ferdig. En manglende eller blokkert worker gir feilmelding over kartet. Historiefilene og den private databasekonfigurasjonen beholdes. Selve spillet bruker også `public/index.html` og `public/css/`. Ingen Node.js-server eller databaseendring er nødvendig.
2. Behold den eksisterende private `odag-private/database.php` ved siden av spillets mappe, for eksempel `/web/folk/albinw/odag-private/database.php` ved spillet `/web/folk/albinw/o-dag/`. API-et bruker samme felter som hostingtesten: `host`, `database`, `username`, `password`. Passord skal ikke inn i editoren eller Git.
3. Databasebrukeren trenger **SELECT, INSERT, UPDATE og CREATE**. Kontroller med `mysql-dbadm show albinw_odag`. Bruk `mysql-dbadm editperm albinw_odag` for å sette UPDATE til Y dersom den mangler; behold de øvrige rettighetene. Se [NTNUs veiledning](https://i.ntnu.no/wiki/-/wiki/Norsk/Bruke%2BMySQL%2Bved%2BNTNU).
4. Åpne `/o-dag/editor/` og åpne ønsket prosjektfil med «Åpne fil» først. Trykk «Samarbeid», velg navn og del prosjektet dersom fellesprosjektet er tomt. De andre kan gå direkte til `/o-dag/editor/?shared=1`. Alle bruker samme nettadresse og database.

Last siden på nytt med Ctrl+Shift+R etter oppdatering. `node_modules/`, `scripts/`, `tests/` og `.local/` skal ikke lastes opp. Det lokale fellesprosjektet følger ikke med programfilene: bruk «Lagre prosjekt» lokalt og åpne filen i servereditoren før første deling.

Ta også med den skjulte filen `public/.htaccess` til `/web/folk/albinw/o-dag/.htaccess`. Den inneholder `Options -Indexes`, som slår av automatisk visning av mapper og filer i spillets mappe og undermapper. Spillet og editoren åpnes fortsatt via sine vanlige startsider. Dette skjuler mappelisten, men filer som nettleseren trenger, er fortsatt tilgjengelige via direkte nettadresser.

For å erstatte mappelisten på selve `https://albinw.folk.ntnu.no/`, bruk startsiden beskrevet nedenfor. Ikke erstatt `odag-private/.htaccess`, som skal beholde `Require all denied`. Mapper uten startside vil normalt vise 403 i stedet for en mappeliste når `Options -Indexes` er aktiv. Dersom denne regelen gir HTTP 500, fjern bare den nye `Options -Indexes`-linjen; NTNU må da tillate dette direktivet for at løsningen skal fungere. Se [Apaches dokumentasjon om Options og mappelister](https://httpd.apache.org/docs/2.4/en/mod/core.html#options). Den lokale PHP-/Node-serveren leser ikke `.htaccess`; virkningen må kontrolleres på NTNU-serveren.

### Publisere bare spillet

Rotadressens «Index of /» er en automatisk mappeliste. Å erstatte denne listen stenger ikke gamle direktelenker. Ved lansering brukes derfor en egen startside på roten og tilgangssperrer i mappene som ikke skal være offentlige. Dette sletter ingen filer eller databaseinnhold.

1. Før editoren stenges: lagre en prosjektfil som sikkerhetskopi og bruk «Eksporter historie» for å hente den ferdige spillhistorien. Spillfilen erstatter `/web/folk/albinw/o-dag/story/demo.json`. Ikke bruk prosjektfilen med kartplasseringer som spillfil, og ikke last opp prosjektets lokale demohistorie over den ferdige historien. Fellesprosjektet i editorens database publiseres ikke automatisk til spillet.
2. Oppdater spillets `index.html`, `css/`, `js/`, `api/` og `server/` fra `public/` under `/web/folk/albinw/o-dag/`. Behold den private databasekonfigurasjonen og den ferdige historien. Kontroller først at en fullført runde blir lagret og vises i topplisten på NTNU.
3. Kopier `deployment/closed/.htaccess` til hver av `/web/folk/albinw/o-dag-test/.htaccess`, `/web/folk/albinw/o-dag/editor/.htaccess` og `/web/folk/albinw/o-dag/server/.htaccess`. Hvis en målfil allerede finnes, behold eventuelle andre nødvendige regler og legg til `Require all denied`. Ikke legg denne sperrefilen i `/web/folk/albinw/` eller `/web/folk/albinw/o-dag/`: da stenges også spillet. Sperren i `editor/` gjelder både editoren og dens PHP-API, også ved gamle direktelenker. Sperren i `server/` stopper direkte HTTP-tilgang, mens spillets API fortsatt kan inkludere PHP-filene internt. Ikke sperr `o-dag/api/`, som spillet trenger til topplisten.
4. Kopier `deployment/site-root/index.html` til `/web/folk/albinw/index.html`. Kontroller først at det ikke ligger en annen startside der som skal beholdes. Den nye siden sender besøkende til `/o-dag/` uten å bruke `Options`-direktivet. Den erstatter bare rotens mappeliste; tilgangssperrene i forrige steg stenger de gamle lenkene. En tidligere feilaktig `Require all denied` i rotens eller spillmappens `.htaccess` må fjernes før startsiden kan åpnes; behold andre regler.
5. Kontroller at `/` åpner spillet, og at `/o-dag-test/`, `/o-dag/editor/`, `/o-dag/editor/api.php` og `/o-dag/server/game-config.php` gir 403. Kontroller også `/o-dag/js/` og `/o-dag/story/`: de skal ikke vise fillister når `public/.htaccess` er aktiv. Test deretter en ny spillrunde og lagring til topplisten. Serverkontrollen må utføres etter opplasting; lokale PHP-tester bekrefter ikke Apache-reglene.

Del `https://albinw.folk.ntnu.no/` eller `https://albinw.folk.ntnu.no/o-dag/`. Spillets JavaScript, CSS, historiefil og PHP-API må fortsatt være tilgjengelige for nettleseren. For å åpne editoren igjen senere fjernes bare sperren dere la til i `editor/.htaccess`; prosjektet ligger fortsatt i databasen. Se [Apache om tilgangssperrer](https://httpd.apache.org/docs/2.4/mod/mod_authz_core.html#require).

Start-/inndatablokker krever at både `editor/` (inkludert PHP-filen i `server/`) og `js/` (inkludert `generated/`) er oppdatert. Spillet trenger også oppdatert `css/game.css`. Alle som samarbeider må laste inn den nye editoren; gamle utgaver forstår ikke de nye blokktypene. Databasetabellene er uendret.

Det samme gjelder tilfeldighetsblokker: last opp hele `public/editor/`, `public/js/` og `public/css/` til tilsvarende mapper i `/web/folk/albinw/o-dag/`. Ta med de nye filene `js/random.js` og `js/seed-view.js`, den genererte validatoren og `editor/server/store.php`. Ingen databaseendring er nødvendig. Behold historiefilene og den private konfigurasjonen.

Variabelkrav krever oppdatert `public/editor/` og `public/js/`, inkludert `editor/server/store.php` og `js/generated/story-schema.js`. Databasetabellene og historieformatets versjonsnummer er uendret. Alle som samarbeider må laste inn den oppdaterte editoren.

Ytelsesendringene for skriving og koblingstegning krever oppdaterte filer fra `public/editor/` (inkludert den nye `background.js`) og `public/js/` (særlig `validation.js` og `variables.js`) i serverens tilsvarende mapper under `o-dag/`. De endrer verken historieformat, PHP-API eller database. Last editoren på nytt med Ctrl+Shift+R etter opplasting.

Konsollvisningen med historikk og «Som spiller» krever oppdatert `public/index.html` til `/web/folk/albinw/o-dag/index.html`, `public/css/game.css` til `/web/folk/albinw/o-dag/css/game.css`, `public/js/` til `/web/folk/albinw/o-dag/js/` og `public/editor/` til `/web/folk/albinw/o-dag/editor/`. Ta med de nye `js/player.js` og `js/preview.js`. Behold serverens historiefiler under `story/` og den private konfigurasjonen. Ingen endring av historieformat eller database er nødvendig. Last inn på nytt med Ctrl+Shift+R.

API-et oppretter tabellene `odag_editor_project`, `odag_editor_presence` og `odag_editor_activity` ved første bruk. Aktivitetstabellen legges også til automatisk i eldre installasjoner med den eksisterende CREATE-rettigheten; historiedata beholdes. Prosjektet ligger i én InnoDB-rad som låses kort under lagring; blokkversjonene kontrolleres før transaksjonen skrives. Markeringene og aktiviteten bruker fire faste rader hver. Ved uendret prosjektrevisjon leses bare revisjonsnummeret, uten å hente eller dekode historiedokumentet, og svaret inneholder revisjonen, deltakerne og deres siste lagrede endring. Ved endringer sendes bare berørte blokker/innstillinger med nye versjoner, inkludert slettinger. Lagringssvar bruker samme format og inkluderer eventuelle mellomliggende endringer fra andre. Første innlasting og gjenoppkobling henter hele prosjektet. Databasen leser og skriver fortsatt hele historiedokumentet ved lagring. MySQL-delen må kontrolleres på NTNU ved publisering; lokal integrasjonstest bruker samme PHP-API med SQLite.

I samarbeid viser prikken øverst til venstre hvem som sist lagret og hvor lenge siden det er, med vedkommendes farge. Hold pekeren over den eller bruk tastaturfokus for å vise alle fire med farger og tid siden siste lagring. Escape skjuler listen. Tidspunktene starter med denne oppdateringen; tidligere endringer har ingen registrert tid. Bare vellykket lagring oppdaterer tidspunktet, ikke nettlesersjekker eller avviste endringer. Status følger de eksisterende oppdateringene hvert fjerde sekund uten ekstra nettverkskall. En blokkmarkering krever både kontakt siste 25 sekunder og en lagret endring siste to minutter, slik at en inaktiv fane ikke markerer gårsdagens blokk. Ved nettbrudd fjernes markeringene, mens sist kjente endringstid beholdes. Last opp hele `public/editor/` til `/web/folk/albinw/o-dag/editor/`, inkludert `api.php` og `server/store.php`, og last inn på nytt med Ctrl+Shift+R.

`npm test` inkluderer PHP-integrasjonstesten når PHP med PDO SQLite er tilgjengelig. Ellers merkes den som hoppet over. Testene av sammenslåing, egne angrehandlinger, nettbrudd og editorens brukerflyt kjører med Node.js.

## Filer

- [PLAN.md](PLAN.md): prosjektplan, avklarte krav og verifisert NTNU-hosting.
- [STORY_FORMAT.md](STORY_FORMAT.md): historieformat, spilltilstand og motorens API.
- [public/story/demo.json](public/story/demo.json): historien med to temafester.
- [public/index.html](public/index.html), [game.css](public/css/game.css) og [main.js](public/js/main.js): terminalgrensesnitt med klikk, nummererte valg og omstart.
- [public/js/engine.js](public/js/engine.js): motor uten grensesnitt, nettverk eller lagring.
- [public/js/player.js](public/js/player.js): felles konsollvisning, historikk, statsendringer og spillkontroller.
- [public/js/preview.js](public/js/preview.js): klargjøring og lokal overføring av testkopier til vanlig spillvisning.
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

Fullførte spillrunder og toppliste er implementert. Gjenopptak av pågående spill og støtte for å åpne spillet uten nett er ikke implementert. Databasepassord oppbevares bare på NTNU-serveren i den HTTP-sperrede mappen `odag-private/`; private filer der er utelatt fra Git.

## Toppliste og fullførte runder

Spillstart registrerer en unik runde-ID og seed på serveren og henter den publiserte historien. Resten av runden kjøres lokalt. Når motoren når en sluttblokk, sendes valg og svar straks til `api/game.php`, også mens sluttteksten fortsatt skrives. PHP gjenskaper runden med samme seed og historie og beregner poengene selv. Klientens oppgitte poengsum brukes ikke. Samme runde-ID kan sendes på nytt uten å lage flere oppføringer. Testspill, også «Som spiller», sender ingen runder til topplisten.

Etter sluttteksten vises topp tre. «Toppliste» som knapp eller kommando viser hele listen, sortert på full poengpresisjon. Ved lik poengsum brukes lagringstid og deretter runde-ID som fast rekkefølge. Klikk på et plassnummer, eller skriv det på PC, for å få et spoilervarsel. Først etter bekreftelse hentes rutens hendelsestitler i besøksrekkefølge, inkludert gjentakelser. Automatiske betingelser og trekninger vises ikke. Åpning av ruter påvirker ikke spillet.

Fornavnet hentes fra det første innsendte svaret til den valgte navnvariabelen. Det lagres som for eksempel `Albin 1`, med stor førstebokstav og resten små. Hvert normaliserte navn har sin egen nummerserie. «Legg til etternavn» eller kommandoen `etternavn` endrer samme oppføring til for eksempel `Albin Hansen 1`. Fornavn og etternavn formateres hver for seg. Navneendring lager ingen ny spillrunde; numre gjenbrukes ikke, så navneendringer kan gi hull i en nummerserie. To personer med samme navn deler serie. Det brukes ingen spillerkonto eller nettleseridentitet.

De separate tabellene `odag_game_run` og `odag_game_name` opprettes automatisk ved første bruk med eksisterende SELECT-, INSERT-, UPDATE- og CREATE-rettigheter. Runden lagrer seed, tidspunkt, poeng, avslutning, handlingshistorikk med alle utfylte svar, endelige variabler, stats, flagg og besøkte blokktitler. Historikk og variabler er til intern statistikk og har ikke et offentlig lese-API. Offentlige topplistesvar inneholder bare runde-ID, navn, nummer, plassering og poeng; ruteoppslaget returnerer bare forfatterens titler, uten innsetting av private svar. Det lagres ingen samling av historieutgaver eller separate topplister. Et filhash kontrollerer at spillfilen ikke ble byttet midt i en runde.

Innstillingene ligger i `public/server/game-config.php`:

- `enabled`: Slår topplisten av/på.
- `storyFile`: Den publiserte historie-JSON-en, som standard `../story/demo.json` relativt til konfigurasjonsfilen. Editorprosjektet eksporteres til denne spillfilen; `.odag.json` brukes ikke her.
- `nameVariable`: Variabel-ID for fornavnet. `null` velger første tekstspørsmål i start-/inndatakjeden før første scene. Sett ID-en eksplisitt hvis andre tekstspørsmål kommer først.
- `showLeaderboardOnStart`: `false` som standard. `true` viser en Toppliste-knapp også før spillet er avsluttet.

På NTNU: kopier `public/api/` til `/web/folk/albinw/o-dag/api/`, `public/server/` til `/web/folk/albinw/o-dag/server/`, oppdatert `public/js/` til `/web/folk/albinw/o-dag/js/` og `public/css/game.css` til `/web/folk/albinw/o-dag/css/game.css`. Behold historiefilen og `/web/folk/albinw/odag-private/database.php`. Nytt API bruker denne samme private tilkoblingen. PHP trenger PDO MySQL, intl og mbstring; manglende utvidelser gir en tydelig feilmelding. Ingen databasefil skal lastes opp.

Prøv lokalt med `npm run dev:shared` og spilladressen `http://127.0.0.1:4174/`. Den publiserte historien må ha fornavnspørsmålet konfigurert; den medfølgende gamle demoen uten spørsmål registrerer ikke runder. Vanlig `npm run dev` kjører bare statiske filer, så selve spillet fungerer der uten topplistelagring. Dersom API-et er utilgjengelig ved start, brukes den statiske historien; ved avslutning står det at runden ikke kunne registreres. Ved en lagringsfeil etter en registrert spillstart kan «Prøv igjen» sende samme runde på nytt. Ufullførte runder gjenopptas ikke etter sideoppdatering.

`tests/game-api.test.js` kjører PHP-API-et mot en midlertidig SQLite-database og sammenligner PHP-beregningene med JS-motoren. Den kontrollerer også nummerering, navneendring, dobbel innsending, ugyldige runder og at svar/variabler ikke finnes i offentlig JSON. UI-testene kontrollerer klikk, kommandoer, spoilervarsel, etternavn, feil og sene svar fra en tidligere runde. Ingen visuell nettleserkontroll brukes.
