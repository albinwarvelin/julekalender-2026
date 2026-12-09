# Utviklingsinstruksjoner

## Arbeidsflyt

- Les relevant kode og prosjektets instruksjoner før du gjør endringer.
- Hold deg til oppgaven og velg den enkleste løsningen som oppfyller kravene. Ikke utvid omfanget eller legg til funksjonalitet uten et konkret behov.
- Avklar større endringer i arkitektur, design eller spillmekanikk med brukeren. Still bare spørsmål når svaret har vesentlig betydning for arbeidet. Ta vanlige implementeringsvalg selv.
- Bygg og test små, fungerende deler før du utvider løsningen. Gjenbruk eksisterende kode når det er naturlig.
- Ikke slett eller overskriv eksisterende historie, brukerdata eller andres endringer uten avklaring.

## Prosjektspesifikke prinsipper

- Hold spillmotoren generisk og historien separat i JSON. Unngå spesialkode for enkelthendelser.
- Bruk samme historieformat i spillet og historie-editoren. Prioriter at det er enkelt å skrive, endre og testspille historien.
- Hold koden oversiktlig og modulær uten unødvendige abstraksjoner, rammeverk eller avhengigheter.
- Ta utgangspunkt i HTML, CSS, JavaScript, PHP og MySQL. Produksjonsløsningen skal fungere på folk.ntnu.no uten en Node.js-server, også når spillet ligger i en undermappe.
- Spillet skal fungere på både mobil og PC, med støtte for både tastatur og klikkbare valg.
- Hold hemmeligheter og databasetilganger utenfor offentlig tilgjengelige filer og Git. Ikke stol på klientens innsendte poengsum dersom resultatet skal valideres.
- Bruk norsk i brukergrensesnittet, dialogen med brukeren og prosjektdokumentasjonen. Bruk engelsk i kode og identifikatorer. Ikke endre eksisterende historie eller humor unødvendig.

## Testing og tilbakemelding

- Ikke gjør visuell nettleserkontroll.
- Kjør relevante tester og enkle funksjonssjekker selv etter endringer. Test spesielt at berørte valg, overganger og effekter fungerer som forventet.
- Bruk målrettede tester for spillmotoren og validering av historien. Unngå omfattende testoppsett uten et konkret behov.
- Oppsummer kort hva som er endret, hva som er testet, og eventuelle kjente problemer eller uavklarte valg. Ikke påstå at noe er testet hvis det ikke er det.
- Hold kommunikasjonen konkret. Ikke opprett rutinemessige rapporter, debugfiler eller overleveringsdokumenter.
- Ikke opprett separate forklaringsvisualiseringer i `output/` eller andre prosjektmapper.
- Avslutt når oppgaven er løst. Nevn eventuelle videre forbedringer separat dersom de er relevante.

## Git

- Respekter eksisterende arbeidsgren og lokale endringer. Bruk gjerne egne grener for større, avgrensede oppgaver.
- Ikke commit eller push uten at brukeren ber om det.
- Foreslå en kort commit-melding med norsk beskrivelse i Conventional Commits-format ved ferdige kodeendringer. Behold det engelske prefikset, for eksempel `feat:` eller `fix:`. Ved flere endringer før commit skal meldingen dekke de samlede endringene siden HEAD.
