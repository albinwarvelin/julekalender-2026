# Drift og publisering på folk.ntnu.no

Spillet kan publiseres under `/web/folk/<brukernavn>/o-dag/`. Produksjon kjører JavaScript i nettleseren og PHP/MySQL på serveren. Node.js brukes til lokal utvikling. I eksemplene nedenfor erstattes `<brukernavn>` og `<databasenavn>` med egne verdier.

## Oppsett

- PHP trenger PDO MySQL, intl og mbstring. Databasebrukeren trenger SELECT, INSERT, UPDATE og CREATE for toppliste og samarbeid. Tabellene opprettes ved første bruk.
- API-ene leser `host`, `database`, `username` og `password` fra `/web/folk/<brukernavn>/odag-private/database.php`. Behold filen utenfor spillmappen og Git, med filrettigheter 600 og HTTP-sperren `Require all denied` i `odag-private/.htaccess`.
- Databaserettighetene kan kontrolleres med `mysql-dbadm show <databasenavn>`. Se [NTNUs MySQL-veiledning](https://i.ntnu.no/wiki/-/wiki/Norsk/Bruke%2BMySQL%2Bved%2BNTNU).

Spillinnstillingene ligger i `public/server/game-config.php`. `storyFile` peker til den publiserte historien (standard `../story/demo.json`), `nameVariable` angir variabelen for fornavn (`null` velger første tekstspørsmål før første scene), `enabled` styrer topplisten og `showLeaderboardOnStart` styrer om den vises ved oppstart.

## Publisere eller oppdatere spillet

1. Lagre en prosjektfil som sikkerhetskopi i editoren. Bruk «Eksporter historie» for å hente den gyldige spillfilen, som legges i `o-dag/story/demo.json` (eller stien i konfigurasjonen). Fellesprosjektet publiseres ikke automatisk.
2. Kopier `public/index.html`, `public/css/`, `public/js/`, `public/api/`, `public/server/` og `public/.htaccess` til tilsvarende steder under `o-dag/`. Behold den publiserte historien og private databasefilen. Unngå å overskrive historien med den lokale demoen. `public/.htaccess` slår av mappelister med `Options -Indexes`.
3. Ved oppdatering av editoren, kopier også hele `public/editor/` med alle undermapper. Behold `editor/vendor/libavoid/` samlet, og overfør WASM-filen som binærfil. Last siden på nytt med Ctrl+Shift+R etter oppdateringen.

Kun programfilene fra `public/` publiseres som del av spillet. Utviklingsverktøy, lokale databaser og analyseverktøy holdes lokalt.

## Samarbeid

Åpne `/o-dag/editor/` og velg «Samarbeid». Hvis fellesprosjektet er tomt, kan første forfatter åpne ønsket prosjektfil og velge «Del dette prosjektet». Øvrige forfattere kan åpne `/o-dag/editor/?shared=1` direkte.

Forfatternavnene brukes til markeringer og er uten passord. Endringer i ulike blokker flettes, mens samtidige endringer i samme blokk kan avvises. Ved nettbrudd lastes siste serverversjon når forbindelsen kommer tilbake. Ulagrede endringer forkastes.

Ved lokal testing kan PHP velges med miljøvariabelen `PHP_BINARY`. En portabel PHP-installasjon i `.local/php/php.exe` brukes automatisk på Windows dersom variabelen ikke er satt. `npm run dev:shared` bruker egne SQLite-databaser i `.local/`.

## Åpne spillet for spillere

1. Etter publisering og kontroll av topplisten, steng tilgangen til interne mapper med [closed/.htaccess](closed/.htaccess) i `/web/folk/<brukernavn>/o-dag-test/`, `/web/folk/<brukernavn>/o-dag/editor/` og `/web/folk/<brukernavn>/o-dag/server/`. Behold nødvendige eksisterende regler og legg til `Require all denied`. Spillmappen og `api/` må være tilgjengelige.
2. Del spilladressen gjennom kanalene som skal ha den. Kontroller at nettstedets rot ikke viser en mappeliste eller videresender til spillet dersom adressen bare skal deles internt. Tilgangsbegrensning til selve spillet krever egne tilgangsregler på serveren.
3. Kontroller på serveren at spillet åpnes, at mappelister er skjult, og at de sperrede mappene og deres direkte PHP-lenker gir 403. Spill en full runde og kontroller at resultatet lagres på topplisten. Lokale tester bekrefter ikke Apache-reglene.

Ved gjenåpning av editoren fjernes den aktuelle `Require all denied`-regelen fra `editor/.htaccess`. Fellesprosjektet ligger fortsatt i databasen. Hvis `Options -Indexes` gir HTTP 500, må NTNU tillate direktivet, eller den aktuelle linjen fjernes.

## Spillrunder og data

PHP gjenskaper fullførte runder fra valg, svar, seed og historie, og beregner poengene på serveren. Testspill registreres ikke på topplisten. En hash av historiefilen kontrolleres ved innsending. Pågående runder kan ikke gjenopptas etter sideoppdatering.

Topplisten eksponerer navn, nummer, plassering, poeng og valgfri rute med hendelsestitler. De innsendte svarene, sluttilstanden, seed og handlingshistorikken lagres for intern analyse, uten offentlig lese-API. Se [analyseverktøyet](../tools/analytics/README.md).
