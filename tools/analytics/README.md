# Lokalt analyseverktøy

Dobbeltklikk **Start analyse.cmd** i prosjektroten. Første gang klargjøres et eget Python-miljø, og terminalen spør etter databasepålogging og en valgfri adresse til den publiserte historiefilen. Deretter åpnes nettsiden med spillrundene ferdig innlastet. Python 3.11 eller nyere må være installert.

Senere trenger du bare å dobbeltklikke samme fil. Hvis verktøyet allerede kjører, åpnes den eksisterende utgaven. Ved kodeoppdateringer avsluttes den gamle utgaven automatisk før den nye starter. Lagret databasepålogging beholdes, og flere servere kan ikke bruke samme analyseport samtidig.

Verktøyet kobler direkte til MySQL. Du trenger NTNU-nett eller VPN, slik [NTNU beskriver](https://i.ntnu.no/wiki/-/wiki/Norsk/Bruke%2BMySQL%2Bved%2BNTNU). Trykk **Oppdater fra databasen** for å hente nye runder. Filtrering og beregninger bruker de automatisk innlastede dataene i minnet. Hvis oppdateringen feiler, beholdes forrige vellykkede innlasting med en feilmelding.

## Engangsoppsett

Bruk **den eksisterende databasepåloggingen til spillet**. Du trenger ingen ny bruker, passordendring eller endring av rettigheter.

Start **Start analyse.cmd**. Første gang fyller du inn de samme verdiene som står i spillets private odag-private/database.php:

| Spørsmål i terminalen | Felt i database.php |
| --- | --- |
| MySQL-server | host |
| Database | database |
| Databasebruker | username |
| Databasepassord | password |

Bruk verdiene fra din eksisterende databasekonfigurasjon. Standardforslaget for MySQL-server er `mysql.stud.ntnu.no`. Passordet skjules under inntasting. Oppsettet huskes i `.local/analytics-connection.json`, utenfor offentlige mapper og Git. Databasepåloggingen sendes aldri til nettleseren. Konfigurasjonen kan også angi `port` og `ssl_ca` (CA-fil for verifisert TLS).

For nodegrafen kan du oppgi URL-en til den publiserte JSON-historiefilen under oppsettet. Adressen lagres som `story_url` i den lokale konfigurasjonen. Dette er valgfritt.

Den private konfigurasjonsfilen ligger foreløpig bare på NTNU-serveren. Derfor må påloggingen oppgis én gang på PC-en. Senere starter du bare verktøyet.

For å endre pålogging eller historiefilens URL senere, kjør i PowerShell fra prosjektroten:

~~~powershell
& ".\Start analyse.cmd" --configure
~~~

## Bruk

**Runder:** Alle innlastede runder finnes i samme tabell, uten en skjult grense på antall runder. Startvisningen har navn, rundenummer og poeng. «Velg kolonner» lar deg vise stats, opprinnelige svar, endelige variabler, flagg, valg og øvrige felter. Alle felter kan sorteres med «Sorter etter», også før de er vist som kolonner. Klikk en kolonneoverskrift for å bytte retning. Manglende verdier legges sist. Plussknappen viser spillerens rute som en følge av nodetitler med piler, med valgt alternativ og innsendte svar ved hver node. Bare besøkte spillnoder vises, og gjentatte besøk beholdes i riktig rekkefølge. For runder fra den publiserte historieutgaven gjenskapes titler, valgtekst og spørsmål slik spilleren så dem på det tidspunktet. Ellers brukes lagrede titler, svar og valg-ID-er. Poeng, sluttverdier og øvrige opplysninger samt rådata kan åpnes separat under ruten.

**Filtre:** Verktøyet viser bare fullførte runder som standard, også etter «Nullstill filtre». Ufullførte runder skjules fra tabellen, fordelingene og nodeanalysen. De opprettes ved spillstart og mangler navn, poeng, svar og rute til fullføringen er lagret; de slettes ikke fra databasen. Velg «Alle runder» eller «Ikke fullført» under Status for å se dem. Lagrede analyseoppsett beholder sitt valgte statusfilter. Søk på navn, avgrens dato/status/historieutgave, eller legg til ett eller flere feltfiltre. Alle filtrene må være oppfylt. Datointervallet gjelder starten av runden i PC-ens lokale tid. Egen SQL følger fortsatt sin egen spørring; standardspørringen viser fullførte runder.

**Fordeling:** Velg hva du vil undersøke og eventuelt hva du vil gruppere etter. Tall vises som histogram; kategorier som stolper. Grupper viser antall og andel runder. Ved tallverdier vises også antall registrerte tall, gjennomsnitt og median. Klikk en gruppe for å se rundene og fordelingen innen gruppen. «Vis alle grupper» fjerner gruppeavgrensningen. Klikk en kategoristolpe for å legge til et tilsvarende feltfilter.

**Avansert:** Lagre navngitte analyseoppsett i nettleseren, importer/eksporter oppsett, last ned viste tabellkolonner som CSV eller diagrammet som SVG. Oppsett inneholder bare filtre og visningsvalg; ingen innlastede resultatrader. Tidligere oppsett beholdes i nettleserlagringen; eldre eksporterte SQL-oppsett kan importeres. Lagrede SQL-oppsett åpnes under egen SQL-spørring.

**Nodebesøk:** Grafen viser hele den publiserte historien med kun titler og besøkstall. Ubesøkte noder er røde; besøkte noder er grønne. Velg mellom alle besøk (inkludert gjentakelser) og antall ulike runder som har vært innom noden. Grafen følger gjeldende filtre og valgt gruppe. Dra for å panorere, bruk zoomknappene eller Ctrl+rull, og klikk en tittel under «Ubesøkte noder» for å finne den i grafen. Grafen kan lastes ned som SVG.

Historien hentes automatisk fra den publiserte spillfilen ved Oppdater. Filens SHA-256 sammenlignes med rundens story_hash, slik at eldre historieutgaver ikke blandes inn i dekningen. Automatiske betingelser og trekninger rekonstrueres lokalt med samme spillmotor, seed og innsendte handlinger. Bare runder som gjenskapes med samme lagrede rute, avslutning, poeng og sluttverdier telles. Grafen oppgir antall utelatte runder. Ufullførte runder mangler lagrede handlinger og kan ikke tas med. Den vanlige spillvisningen bruker ikke den valgfrie besøksobservatøren i motoren.

Dersom historiefilens URL ikke er angitt eller historien ikke kan hentes, fungerer fortsatt rundetabellen og øvrige analyser. Sett eller endre URL-en med `Start analyse.cmd --configure`.

Det finnes ingen forhåndsanalyser eller editorstatistikk i hovedgrensesnittet.

## Hva feltene betyr

| Felt | Betydning |
| --- | --- |
| Poeng | Serverens beregnede poeng for fullført runde |
| Stat: id | Sluttverdien for en stat |
| Svar: id (blokk) | Innsendt svar i den aktuelle blokken |
| Sluttverdi: id | Variabelens endelige verdi etter spillets effekter |
| Flagg: id | Flagg ved avslutning |
| Valg: blokk | Valg-ID-er som ble valgt i blokken |

Gjentatte like svar eller valg teller bare én gang per runde i en gruppe. Flere ulike verdier vises samlet i tabellen, og full rekkefølge beholdes i den utvidede raden. En runde kan da tilhøre flere grupper, så gruppenes prosentandeler kan summere til mer enn 100 %. For tallfordelinger bidrar hver ulik registrerte svarverdi i runden med én observasjon. Tomme/manglende verdier behandles separat fra null og false; manglende tall inngår ikke i snitt/median.

Navn er ikke sikre personidentiteter. Analysene teller derfor runder. Bare fullførte runder har valg, svar, ruter og sluttilstand. En ufullført runde kan fortsatt være i gang. Varighet inkluderer pauser. Historieutgaver kan ha ulike betydninger for samme variabel eller blokk-ID, så bruk historieutgavefilteret ved behov.

## Lesetilgang og egen SQL

Direktekoblingen bruker den eksisterende påloggingen og leser eksplisitte kolonner fra odag_game_run med én fast SELECT-spørring. Selv om spillbrukeren har skriverettigheter, sender analyseverktøyet bare denne lesespørringen. Egne SQL-spørringer sendes aldri til MySQL. Lagringsnøklenes token_hash hentes ikke. Verktøyet oppretter ingen tabeller eller brukere i MySQL og gjenbruker ikke spillets databaseoppsett som automatisk kan opprette tabeller.

Egne SQL-spørringer kjøres bare i den lokale minnedatabasen, med query_only og SQLite-autorisasjon som sperrer skriving. SQL-feltet bruker alle innlastede runder; filtrene i hovedvisningen legges ikke automatisk til SQL-spørringen. Databasen tømmes når programmet stoppes.

Tilgjengelige analysetabeller:

| Tabell | Innhold |
| --- | --- |
| runs | Én rad per spillrunde med rå JSON-felter og duration_seconds |
| choices | Innsendte valg med run_id, position, node_id og choice_id |
| answers | Innsendte svar med run_id, position, node_id, variable, value og value_type |
| run_values | Endelige stats/variabler/flagg med run_id, kind, name, value og value_type |
| route_visits | Lagrede spillerblokker i rekkefølge |
| transitions | Par av påfølgende lagrede spillerblokker |

Eksempel: sammenlign sluttpoeng for hver sluttverdi av en variabel:

~~~sql
SELECT v.value AS gruppe, COUNT(*) AS runder,
       AVG(r.score) AS snittpoeng
FROM run_values v
JOIN runs r ON r.id = v.run_id
WHERE v.kind = 'variable' AND v.name = 'din_variabel'
GROUP BY v.value
ORDER BY runder DESC;
~~~

Diagrammer viser høyst 300 kategorier eller 2 000 punkter. Beregninger og rundetabellen bruker likevel hele innlastingen. Bare egne SQL-resultater begrenses til 10 000 rader / omtrent tre sekunder; SQL-tabellen viser de første 500 og CSV inkluderer alle returnerte rader. Store enkeltverdier i SQLite er begrenset til 4 MiB.

## Alternativ oppstart

Fra prosjektroten:

~~~powershell
python tools/analytics/launch.py
~~~

Valgfritt: --port 4176 eller --no-browser. Serveren binder bare til 127.0.0.1. Lenken i terminalen inneholder en lokal tilgangsnøkkel, og nettleseren sender denne til det lokale API-et.

En eldre dataeksport kan fortsatt åpnes under Avansert for frakoblet bruk, eller gis som filargument til server.py. Den tidligere CLI-eksportøren beholdes som alternativ, men inngår ikke i vanlig oppstart. Direktekoblingen henter bare spilldata; den trenger ikke tilgang til editor-/hostingtabellene.
