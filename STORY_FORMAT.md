# Historieformat, versjon 1

Dette er første implementerte format, prøvd ut med [demo.json](public/story/demo.json). Historien har to fiktive temafester, ett sperret valg, ett forsøk med to utfall og to sluttblokker. Temaer, terskler, stats og poeng er eksempelinnhold som kan endres.

Motoren ligger i [engine.js](public/js/engine.js), og det formelle JSON-schemaet ligger i [story.schema.json](schemas/story.schema.json). `start`, `input`, `scene`, `check`, `random` og `end` er implementert. Inventory, achievements og tekstkommandoer kommer senere. Eldre historier uten variabler, tilfeldighet og egen startblokk støttes fortsatt.

## Historiedokumentet

| Felt | Betydning |
| --- | --- |
| `schemaVersion` | Versjonen av selve dataformatet. Denne versjonen bruker 1. |
| `id` og `version` | Identifiserer historien og innholdsversjonen. |
| `title` og `description` | Norsk navn og beskrivelse. |
| `start` | ID-en til første blokk. |
| `stats` | Tillatte stats, visningsnavn og nedre og øvre grense. |
| `variables` | Valgfritt kart med egendefinerte tekst- og tallvariabler. Hver definisjon har `label` og `type` (`text` eller `number`). |
| `initialState` | Startverdier for stats, poeng og flagg. Flaggene som finnes her, er de tillatte flaggene. |
| `nodes` | En liste med blokker som kobles med ID-er. |

Blokk-ID-er er unike i historien. Valg-ID-er er unike innenfor hver hendelse; derfor kan flere hendelser ha et valg med ID `continue`. Utfalls-ID-er er unike innenfor sin betingelsesblokk. ID-ene bruker engelsk, mens teksten til spilleren er norsk.

Blokkene lagres som en liste, slik at dupliserte ID-er kan oppdages ved validering. Motoren kan senere lage et oppslagskart fra denne listen. Grafens plassering og zoom i editoren lagres separat fra spilldataene.

## Blokkene

### Start og inndata: `start` og `input`

Begge har `id`, `type`, `title`, `text`, `fields` og `next`, samt valgfrie `time`, `showTime`, `location` og `effects`. Hvert felt har `variable` (ID i `variables`) og `prompt` (spørsmålet). Ingen felt er forhåndsdefinert. En startblokk kan ha tom spørsmålsliste og må være historiens start, uten innkommende koblinger. En inndatablokk har minst ett spørsmål. Det er én vei videre.

Spilleren leser hendelsesteksten og svarer på spørsmålene ett om gangen i den samme kommandolinjen. Alle svar er obligatoriske; mellomrom alene teller ikke som tekst. Tall må være endelige og kan skrives med komma eller punktum. Grensesnittet validerer hvert svar, men motoren mottar og lagrer alle svarene samtidig etter siste spørsmål. Ugyldige eller gamle innsendinger endrer ikke tilstanden. Blokkens eventuelle effekter brukes én gang ved godkjent innsending. En startblokk uten spørsmål har et Fortsett-valg.

Eksempel på et spørsmål når `variables` inneholder `"name": { "label": "Navn", "type": "text" }`:

```json
{
  "id": "ask_name", "type": "input", "title": "Et spørsmål",
  "text": "Før vi går videre:",
  "fields": [{ "variable": "name", "prompt": "Hva heter du?" }],
  "next": "greeting"
}
```

En senere tekst kan være `Hei @name!`. `@@` viser et vanlig @-tegn, og spillerens svar settes inn som ren tekst, uten HTML eller ny tolking av @-tegn. Tall formateres med høyst to desimaler; beregningsverdien beholdes.

I spillvisningen markerer `##` neste ord i oransje: `Hei ##Marie ##Kvarme!`. Markeringen slutter før mellomrom eller tegnsetting; bindestrek og apostrof kan inngå i ord. `##@name` markerer hele den innsatte variabelverdien, også hvis den har mellomrom. Det samme gjelder `##@stats.energy`, `##@flags.helped_friend` og `##@score`. Steder, spørsmål, valg, risikohint og sperreforklaringer støtter også markeringen. Syntaksen tolkes før variablene settes inn, slik at `##` i en verdi fra spilleren eller en variabeleffekt forblir bokstavelig tekst. Dette endrer bare presentasjonen, ikke lagrede verdier eller betingelser.

Stats, flagg og poeng kan også nevnes i de samme tekstfeltene: `Du har @stats.energy energi og @score poeng. Hjalp vennen: @flags.helped_friend.` Bruk ID-ene i `stats` og `initialState.flags`, ikke visningsnavnene. Flagg blir `ja` eller `nei`. Henvisningene leser nåværende spilltilstand, inkludert effekter fra overgangen til blokken. Ukjente stats eller flagg gir feltspesifikke feil før testspill og eksport. `@@stats.energy` viser den bokstavelige teksten `@stats.energy`. Ingen omskriving av eksisterende historier er nødvendig; dersom en egendefinert variabel allerede heter `score`, beholder `@score` betydningen som den variabelen og de vanlige kravene til utfylling gjelder.

Variabler må ha verdi ved inngangen til blokken som bruker dem, også i titler, steder, valg, risikohint, sperreforklaringer og spørsmål. Verdier som samles inn eller settes som en effekt i samme blokk er ennå ikke tilgjengelige i blokkens tekst, spørsmål eller krav. Valideringen beregner snittet av verdier garantert av alle nåbare innkommende koblinger og håndterer løkker. To valg fra samme blokk vurderes separat; en variabeleffekt på bare det ene valget gir ingen garanti etter at veiene møtes. Ukjente eller muligens manglende verdier gir feil med felt og manglende vei. Betingelser vurderes konservativt som strukturelt mulige grener.

Spilltilstanden har `variables`. Testoppsettet kan gi `initialState.variables` med riktige datatyper ved teststart midt i historien; dette kartet er valgfritt og tomt i vanlige nye historier. En inndatablokk forhåndsutfylles med tidligere verdi hvis den besøkes igjen.

### Hendelse: `scene`

En hendelse har `id`, `type`, `title`, `text` og en ikke-tom liste `choices`. `time`, `showTime` og `location` er valgfrie.

Et valg har `id`, `text` og `next`. Det kan også ha `hint`, `showProbability`, `availableIf`, `unavailable` og `effects`. Et enkelt valg med teksten «Fortsett» gir en vanlig teksthendelse uten en forgrening. Når `showProbability: true`, må valget lede direkte til en `random`-blokk. Motoren henter prosentverdien fra den blokken og lager et hint som «30 % sannsynlighet for suksess». Uten `hint` og `showProbability` gis ingen informasjon om risiko eller trekning.

Når bare ett valg er synlig for spilleren, viser grensesnittet «Enter» i stedet for nummeret. Tom kommandolinje og Enter velger dette valget; klikk fungerer også. Motorens valg-ID og revisjonskontroll brukes som før. Skjulte valg teller ikke med, mens synlige sperrede valg fortsatt vises.

`availableIf` er et tilgangskrav. Når det ikke er oppfylt, bestemmer `unavailable.mode` om valget vises sperret (`disable`) eller skjules (`hide`). `unavailable.reason` forklarer sperringen. Et sperret eller skjult valg skal avvises også ved inntasting av nummer eller kommando.

Et valg uten `availableIf` kan alltid forsøkes. Feltet `hint` gir en forfatterstyrt beskrivelse av risikoen uten å vise en tallgrense. Et slikt forsøk kan lede til en `check`-blokk.

### Betingelse: `check`

En betingelsesblokk har `id`, `type`, `title`, en ikke-tom liste `cases` og en obligatorisk `fallback`. Den er automatisk og vises ikke som et spørsmål til spilleren.

Hvert element i `cases` har `id`, `when` og `next`, og kan ha `effects`. `fallback` har `next` og kan ha `effects`. Første oppfylte betingelse i listens rekkefølge velges. Hvis ingen passer, brukes `fallback`.

Felles `effects` på selve betingelsesblokken er kostnader eller konsekvenser som gjelder alle utfall. Rekkefølgen er:

1. Velg utfall ut fra spilltilstanden ved inngangen til blokken.
2. Bruk blokkens felles effekter.
3. Bruk effektene fra det valgte utfallet.
4. Gå til utfallets `next`.

I demoen vurderes dermed energikravet før energikostnaden trekkes. Kostnaden for snarveiforsøket ligger på betingelsesblokken, mens det opprinnelige valget bare leder dit. Eventuelle effekter på et tidligere valg er allerede gjennomført ved inngangen til blokken.

Resultattekst ligger i den etterfølgende hendelsen. Det gjør både vellykkede og mislykkede forsøk til synlige deler av historien som kan kobles videre til samme temafest.

### Tilfeldighet: `random`

En automatisk blokk med `id`, `type`, intern `title`, `probability` (suksessprosent fra 0 til 100), `success` og `failure`. Begge utfallene har `next` og valgfrie `effects`. Blokken kan ha felles `effects`, som gjennomføres før utfallets effekter. Den har ingen spillertekst eller egen skjerm; motoren trekker og går direkte til neste synlige hendelse.

```json
{
  "id": "attempt", "type": "random", "title": "Et forsøk",
  "probability": 30,
  "effects": { "stats": { "energy": -5 } },
  "success": { "next": "success_scene", "effects": { "score": 10 } },
  "failure": { "next": "failure_scene" }
}
```

Et vanlig valg kan lede hit, mens et risikofritt alternativ leder utenom. Hint og prosentvisning er frivillig på hvert valg. Grafen og valideringen følger begge utfallene, også ved 0 og 100 prosent. Prosenten gjelder per passering; en løkke gir et nytt trekk, uten garanti for en bestemt fordeling over få forsøk. Hver passering bruker ett trekk, også ved 0 og 100 prosent. Automatiske løkker omfattes av samme grense som betingelsesblokker.

### Slutt: `end`

En sluttblokk har `id`, `type`, `title` og `text`, og ingen videre kobling. ID-en identifiserer avslutningen. En avsluttet runde skal avvise flere historiehandlinger. «Start på nytt» blir en egen funksjon i grensesnittet.

Alle andre blokker må ha videre koblinger. En manglende kobling er en feil, ikke en implisitt avslutning.

## Betingelser og effekter

Betingelser kan kombinere stats, flagg og egendefinerte variabler. Nye krav bruker én uttrykksstreng, både i `check.cases[].when` og valgenes `availableIf`:

```json
{ "expression": "(@navn == \"sara\" && promille < 1.0) || (@navn == \"peter\" && energy != 100)" }
```

Uttrykk har `&&` (OG), `||` (ELLER), `!` (IKKE), parenteser og sammenligningene `==`, `!=`, `<`, `<=`, `>`, `>=`, `contains`. Prioritet: parenteser, `!`, sammenligning, `&&`, `||`. `contains` støtter tekst; `<`, `<=`, `>` og `>=` krever tall; likhet og ulikhet krever samme datatype på begge sider. Det er ingen implisitt konvertering mellom tekst, tall og boolske verdier. `flags.helped_friend` alene er et boolsk krav. Tekstlikhet og `contains` bruker samme normalisering som eldre tekstkrav nedenfor.

Variabler refereres med `@id`, stats med `stats.id`, flagg med `flags.id`. Stats og flagg kan bruke bare ID hvis navnet er entydig. ID-er er stabile; visningsnavn er ikke aliaser. Høyresiden kan ha tall med punktum (og eventuelt eksponent), `true`, `false`, JSON-tekststrenger i doble anførselstegn eller referanser med eksplisitt prefiks. Et enkelt ord uten prefiks på høyresiden er en tekstverdi, slik at `@navn == sara` også er gyldig. Mellomrom, komma, ampersand, parenteser og andre operatorer i en tekstverdi må stå i anførselstegn. Uttrykket er ren data som tolkes av en egen parser; funksjonskall, JavaScript-kode og aritmetikk støttes ikke. Maksimal lengde er 4096 tegn, med grenser for antall tokens og nøstingsdybde. Syntaks- og referansefeil rapporteres med linje og kolonne.

Uferdige uttrykksstrenger kan lagres i prosjektfiler og PHP-API-et. Klientens validering stopper testspill og historieeksport inntil uttrykkene er gyldige. Alle refererte variabler må være garantert utfylt på alle nåbare veier inn til hendelsen; kortslutning i uttrykket brukes ikke til å omgå denne kontrollen. Parsetrær lagres ikke i JSON eller databasen. Spillmotoren tolker hvert uttrykk én gang ved opprettelse av en runde.

Formatversjonen er fortsatt 1, med støtte for det eldre kravformatet under. Eldre krav leses og spilles uten omskriving; nye klient- og serverfiler må være installert før `{ "expression": ... }` brukes i samarbeid. Ingen databaseendring kreves. Ved redigering viser editoren en tilsvarende uttrykksstreng, men erstatter ikke det lagrede kravet før teksten endres. Migrering av et eldre tekstkrav utvider alle OG-/ELLER-ledd til fullstendige sammenligninger og negerer hele uttrykket ved `ne`/`not_contains`.

Eksempler på eldre krav som fortsatt støttes:

```json
{ "stat": "energy", "op": "gte", "value": 40 }
```

```json
{ "flag": "helped_friend", "op": "eq", "value": true }
```

Stats støtter `eq`, `ne`, `gt`, `gte`, `lt` og `lte`. Flagg er boolske og støtter `eq` og `ne`. Referanser til ukjente stats, flagg eller variabler er feil. Betingelser er data, og skal ikke kjøres som JavaScript-uttrykk. Et krav tester én stat, ett flagg eller én variabel. Tekstkrav kan kombinere flere sammenligningsverdier som beskrevet under.

Eksempel på en tekstvariabel i et krav:

```json
{ "variable": "name", "op": "contains", "value": "sara" }
```

Tekstvariabler støtter `contains` (inneholder), `not_contains` (inneholder ikke), `eq` (er lik) og `ne` (er ikke lik). Begge sider normaliseres til Unicode NFC, små bokstaver med norsk språkregel, ett mellomrom mellom ord og ingen innledende/avsluttende mellomrom. «SARA   Marie» inneholder dermed «sara marie». `contains` søker etter en delstreng, ikke bare hele ord. Æ, ø, å og andre bokstaver med diakritiske tegn beholdes som egne bokstaver. Normaliseringen endrer bare sammenligningen; spillerens opprinnelige bruk av store/små bokstaver og mellomrom beholdes i lagret verdi og tekstvisning. Sammenligningsteksten er en bokstavelig verdi; `@` i den tolkes ikke som variabelinnsetting. Tom eller blank sammenligningstekst er ugyldig.

I `value` for tekstkrav betyr komma ELLER og `&` betyr OG. OG har høyere prioritet: `"sara&hansen,peter"` betyr `(sara OG hansen) ELLER peter`. `contains` og `eq` krever at alle ledd i minst én kommaseparert gruppe treffer. Hvert ledd normaliseres separat. `contains` sjekker delstrenger uavhengig av rekkefølge; `eq` sammenligner hele variabelverdien med hvert ledd. `not_contains` og `ne` negerer hele dette uttrykket. Dermed utelukker `not_contains` med `"sara&hansen"` kombinasjonen, mens `"sara,hansen"` utelukker hvert av navnene. Parenteser på kartet viser grupperingen; parenteser i «Verdi» er vanlig tekst og har ingen operatorbetydning.

Et bokstavelig komma skrives `\,` i editoren og `\\,` i JSON; et bokstavelig ampersand skrives `\&` i editoren og `\\&` i JSON. En bokstavelig omvendt skråstrek skrives `\\` i editoren og `\\\\` i JSON; andre omvendte skråstreker beholdes. Eksempel: `"value": "Olsen\\, Sara,Peter"` matcher «Olsen, Sara» eller «Peter». Tomme ledd, også etter avsluttende komma eller `&`, er ugyldige ved testspill og historieeksport, men kan lagres som utkast. Tekst uten skilletegn eller spesielle escape-sekvenser beholder samme sammenligning som før.

Tallvariabler støtter samme operatorer som stats, og sammenlignes med full beregningspresisjon. `value` må være et tall for tallvariabler og tekst for tekstvariabler. Eksempel: `{ "variable": "age", "op": "gte", "value": 20 }`. Samme betingelsesformat brukes i `check.cases[].when` og i valgenes `availableIf`. Variabelen må være garantert utfylt før betingelsen på alle nåbare veier, også gjennom løkker og tilfeldige grener. Ellers gir valideringen en feil ved «Krav til» som peker på den manglende veien.

Effekter har valgfrie felt:

```json
{
  "stats": { "energy": -20, "dignity": 5 },
  "score": 15,
  "flags": { "helped_friend": true },
  "variables": { "name": "Albin", "age": 25 }
}
```

Statseffekter og poengeffekter er endringer som legges til dagens verdi. Stats begrenses til intervallet i `stats` etter hver effektgruppe. Poeng har ingen slik grense og kan være negative. Flagg får verdien som er angitt. Manglende effekter betyr ingen endring.

`effects.variables` setter forhåndsbestemte verdier og erstatter eventuell tidligere verdi. Variabelen må være definert i `variables`, og verdien må ha riktig type. Tekst kan ikke være tom eller bare mellomrom. Verdiene er bokstavelige data; `@`-henvisninger i en slik verdi blir ikke interpolert. Variabeleffekter støttes på valg, felles effekter i betingelser og tilfeldigheter, deres utfall og start-/inndatablokker. Felles effekter brukes før utfallets effekter; ved inndata settes svarene før blokkens effekter. Krav vurderes før effektene i samme blokk. Hvis en overgang avvises, rulles også variabeleffektene tilbake.

Grensesnittene viser tall med høyst to desimaler, norsk desimalkomma og uten overflødige nuller. Dette er bare formatering; JSON-verdier, spilltilstand og beregninger beholder presisjonen sin. Et tall som vises som `1,23`, kan derfor fortsatt være `1.2345` når motoren vurderer en betingelse.

Effekter gjennomføres én gang ved et godkjent valg eller en automatisk overgang. Å vise en hendelse igjen eller laste en lagret runde skal ikke gjennomføre effektene på nytt. Valgkravet sjekkes før valgets effekter brukes.

## Tid og lokasjon

`time` er et klokkeslett på formen `HH:MM` for samme dag. I demoen har første temafest `10:00` og neste `12:00`. Hendelser og sluttblokker uten eget klokkeslett viser ingen tid. Motoren beholder sist angitte tid internt for å avvise overganger bakover i tid. Det beregnes ingen minutter for hvert valg.

`showTime: false` skjuler klokkeslettet på den aktuelle hendelsen eller sluttblokken. Manglende felt eller `true` viser blokkens eget klokkeslett hvis det finnes. Innstillingen arves ikke. Tiden lagres og kontrolleres fortsatt i spilltilstanden; `getView().time` er `null` når tiden er skjult eller ikke er angitt på blokken. Et eget `time` gjelder derfor tidslinjen selv om visningen er skjult.

Valgfri `location` vises bare når den er angitt på den aktuelle blokken. `getView().location` er ellers `null`; tidligere sted vises ikke videre. Betingelsesblokker har verken klokkeslett eller lokasjon. Grafens koblinger bestemmer dagens faste hovedrekkefølge, mens sideveier kan møtes igjen. Testspilling og validering skal varsle om koblinger som sender klokken bakover.

## Eksempel på spilltilstand

Motoren oppretter en egen spilltilstand fra historien. Rett før første valg i demoen ser den slik ut:

```json
{
  "storyId": "odag_demo",
  "storyVersion": 1,
  "nodeId": "expedition_party",
  "status": "playing",
  "time": "10:00",
  "location": "Første leilighet på Moholt",
  "stats": { "energy": 55, "dignity": 50 },
  "score": 0,
  "flags": { "helped_friend": false },
  "seed": 123,
  "randomState": 123,
  "randomDraws": 0,
  "history": []
}
```

`history` registrerer spillerens godkjente valg med `nodeId` og `choiceId`. Samme historieversjon, startverdier, seed og handlinger gir samme utfall. `seed` er et heltall fra 0 til 4294967295, generert i nettleseren ved ny runde dersom det ikke oppgis. `randomState` og `randomDraws` holder generatorens posisjon; de endres bare ved godkjente passeringer av tilfeldighetsblokker. Avviste handlinger ruller tilbake også trekningen. Visninger og dobbeltklikk bruker ikke nye trekk. Lagring/gjenopptak av spill er fortsatt ikke implementert.

Generatoren er fast definert i `random.js`: neste tilstand er `(1664525 × tilstand + 1013904223) mod 2^32`, beregnet med 32-bits heltall. Trekningen er neste tilstand delt på `2^32`; suksess krever verdi mindre enn `probability / 100`. Dette gir en enkel sekvens som også kan gjenskapes av en senere servervalidator. Spilleren ser seed og «Kopier seed» bare på sluttskjermen. Testoppsettet har et valgfritt seedfelt.

Etter en overgang kjører motoren eventuelle automatiske blokker fram til en hendelse eller sluttblokk. Betingelsesblokkenes interne titler og tallgrenser utelates fra spillerens visning. Flere enn 100 automatiske overganger i én handling avbrytes for å stoppe utilsiktede løkker. En overgang som sender klokken bakover eller ender i en hendelse uten tilgjengelige valg, avvises også. Ved feil under en handling beholdes hele den forrige tilstanden, inkludert poeng og valghistorikk.

## Motorens API

Motoren bruker vanlige JavaScript-moduler og kan importeres i nettleseren eller i Node.js:

```javascript
import { createGame } from "./public/js/engine.js";

// story er historiedokumentet som kalleren har lest fra JSON.
const game = createGame(story);
const view = game.getView();
const choice = view.choices.find(item => item.enabled);

game.choose({
  nodeId: view.nodeId,
  revision: view.revision,
  choiceId: choice.id
});
```

- `createGame(story, { seed } = {})` validerer historien og oppretter en isolert spillrunde. Seed er valgfri; uten verdi får runden en ny seed. Feil i historien gir en `GameError` med `code: "invalid-story"` og en liste `errors`.
- `getView()` gir dagens tekst, tidspunkt, sted, poeng, stats og synlige valg. Valgene har `id`, `number`, `text`, `hint`, `enabled` og `disabledReason`. Nummereringen gjelder de synlige valgene; nedtonede valg har nummer, skjulte valg har det ikke.
- `choose({ nodeId, revision, choiceId })` gjennomfører et tilgjengelig valg og returnerer en kopi av den nye tilstanden. `nodeId` og `revision` kommer fra visningen som viste valget. Revisjonen er antall gjennomførte spillervalg og hindrer at et gammelt klikk gjennomføres på nytt, også når historien returnerer til samme hendelse.
- `submit({ nodeId, revision, values })` sender svar i en start-/inndatablokk, der `values` er et kart fra variabel-ID til svar. `getView().fields` gir spørsmål, felttype og eventuell tidligere verdi. Historikken lagrer slike handlinger som `{ nodeId, values }`; revisjonen teller også godkjente innsendinger.
- `getState()` gir en kopi av spilltilstanden og gjør ingen endringer. Kalleren kan serialisere den, men lagring er ikke implementert. Motoren tar også kopi av historien ved oppstart, slik at endringer i originaldataene eller returnerte kopier ikke endrer en pågående runde.

Ved en sluttblokk har visningen `type: "end"`, `endingId`, `seed` og en tom valgliste. `getView().seed` er `null` underveis. Ny runde opprettes ved et nytt kall til `createGame(story)`. Inntasting av nummer og tekst er grensesnittets ansvar; grensesnittet skal oversette til en valg-ID, mens motoren alltid kontrollerer kravene på nytt.

Terminalprototypen i [main.js](public/js/main.js) bruker dette API-et. Den støtter klikk og nummer etterfulgt av Enter. Tekstkommandoer og ja/nei-svar er ikke implementert ennå.

## En eksempelrunde

1. Hjelp vennen på ekspedisjonsfesten: energi 35, verdighet 55, poeng 15 og `helped_friend = true`.
2. Velg snarveien. Valget er tilgjengelig, og risikohintet er synlig. Energien 35 oppfyller ikke kravet 40.
3. Felles kostnad gir energi 25. Fallback gir verdighet 45 og poeng 25. Spilleren får hendelsen «Dagens første bom».
4. Fortsett til diskofesten: klokken blir 12:00. Lagvalget er tilgjengelig fordi spilleren hjalp vennen.
5. Bli med på laget: verdighet 40 og poeng 45. Fortsett til `end_complete`, med status `ended`.

Sofapausen gir i stedet energi 65, slik at snarveien lykkes. På denne veien er lagvalget sperret. Begge veier kan fortsatt avsluttes ved å heie fra sidelinjen eller velge tidlig retrett.

## Validering og videre bruk

`validateStory(story)` fra [validation.js](public/js/validation.js) gir `{ valid, errors, warnings }`. Hver feil eller hvert varsel har `code`, `path` og `message`. `path` peker på et felt i JSON-dokumentet og kan brukes i editoren.

JSON-schemaet sjekker felter og datatyper. Grafkontrollen avviser blant annet dupliserte ID-er, manglende referanser, ukjente stats og flagg, ugyldige startverdier og nåbare deler uten mulig vei til en sluttblokk. Den varsler om unåbare blokker, løkker, mulige klokkehopp bakover og hendelser der alle valg har tilgangskrav.

Grafkontrollen er konservativ: en betingelse kan gjøre en strukturelt mulig vei umulig i praksis. Den beviser derfor ikke at alle betingede veier kan spilles, eller at enhver løkke blir uendelig. Motorens kontroller og testspilling utfyller den. Demoens ti komplette valgruter testes gjennom den faktiske motoren.

Ajv brukes lokalt til å generere en selvstendig validator fra schemaet. Den genererte modulen har ingen runtimeavhengigheter og brukes av motoren, kommandolinjekontrollen og editoren. Editoren i [public/editor/](public/editor/) importerer og eksporterer dette formatet direkte. Nettleserutkastet og prosjektfilene (`.odag.json`) pakker historien og grafplassering i et separat format med feltene `format: 1`, `layoutVersion: 2`, `story` og `positions`. Prosjektfiler kan inneholde uferdige felt og koblinger. Eldre kart uten den nye layoutversjonen legges om ovenfra og ned ved åpning, og omleggingen kan angres. Plasseringen blir ikke med i eksportert spillhistorie. Testspilling lager en kopi med valgt startblokk og startverdier og bruker den eksisterende motoren.
