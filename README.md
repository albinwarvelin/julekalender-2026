# O-Dag Simulator

Et tekstbasert nettleserspill laget til julekalenderen i NTNUI Orientering. Spilleren tar valg gjennom O-dagen, med ulike utfall, stats og poeng. Prosjektet har også en grafisk historie-editor, toppliste og verktøy for analyse av spillrunder.

## Kom i gang

Installer Node.js 22 eller nyere og kjør fra prosjektmappen:

```powershell
npm install
npm run dev
```

- [Spill lokalt](http://127.0.0.1:4173/)
- [Åpne historie-editoren](http://127.0.0.1:4173/editor/)

Stopp serveren med Ctrl+C. Dette oppsettet støtter lokal redigering og spill uten topplistelagring.

## Rediger historien

- Opprett blokker, koble dem sammen og rediger tekst, valg og effekter.
- Bruk «Testspill» for å prøve historien. Editorens feil må rettes før eksport.
- Utkast lagres i nettleseren. «Lagre prosjekt» gir en `.odag.json`-fil med grafplasseringene, mens «Eksporter historie» gir JSON-filen som spillet bruker.

## Samarbeid og toppliste lokalt

Installer PHP 8 med PDO SQLite, intl og mbstring, og kjør `npm run dev:shared`.

- [Spill med toppliste](http://127.0.0.1:4174/)
- [Samarbeidseditor](http://127.0.0.1:4174/editor/?shared=1)

Testdatabasen ligger i `.local/`. Historien må ha et fornavnsspørsmål for at spillrunder skal registreres. Fellesprosjektet og det lokale nettleserutkastet lagres separat.

## Utvikling

```powershell
npm test
npm run validate
```

Spillmotoren er skrevet i JavaScript og bruker [JSON-historier](STORY_FORMAT.md). Produksjon kjører på folk.ntnu.no med PHP og MySQL. For publisering, se [driftsveiledningen](deployment/README.md).

## Analyse og dokumentasjon

- **Analyser spillrunder:** Dobbeltklikk `Start analyse.cmd`. Se [oppsett og bruk](tools/analytics/README.md). Krever Python 3.11 eller nyere og NTNU-nett/VPN.
- [Historieformat og motorens API](STORY_FORMAT.md)

## Lisens

Prosjektkoden er tilgjengelig under [MIT-lisensen](LICENSE). Tredjepartsbiblioteker har egne lisenser, blant annet [libavoid-js](public/editor/vendor/libavoid/LICENSE) (LGPL-2.1-or-later).
