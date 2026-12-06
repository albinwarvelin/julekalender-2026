function showStatus(id, message, state = "ok") {
  const element = document.getElementById(id);
  element.textContent = message;
  element.dataset.state = state;
}

async function readJson(response) {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const detail = typeof data?.error === "string" ? ` ${data.error}` : "";
    throw new Error(`Serveren svarte med HTTP ${response.status}.${detail}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error("Serveren svarte ikke med gyldig JSON.");
  }
}

showStatus("module-status", "JavaScript-modul: OK.");

async function testJson() {
  try {
    const response = await fetch(new URL("./sample.json", import.meta.url), {
      cache: "no-store",
    });
    const data = await readJson(response);
    if (data.message !== "æ ø å Æ Ø Å") {
      throw new Error("Innholdet eller tegnkodingen stemmer ikke.");
    }
    showStatus("json-status", `JSON-fil: OK. Norske tegn: ${data.message}.`);
  } catch (error) {
    showStatus("json-status", `JSON-fil: FEIL. ${error.message}`, "error");
  }
}

async function testPhp() {
  try {
    const message = "Hilsen fra nettleseren: æ ø å Æ Ø Å.";
    const response = await fetch(new URL("./check.php", import.meta.url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
      cache: "no-store",
    });
    const data = await readJson(response);
    if (data.ok !== true || data.received !== message) {
      throw new Error("Svaret fra PHP stemmer ikke med det som ble sendt.");
    }
    showStatus("php-status", `PHP ${data.phpVersion}: OK. JSON sendt og mottatt med POST.`);
    const drivers = [];
    if (data.mysqlDrivers?.mysqli === true) drivers.push("mysqli");
    if (data.mysqlDrivers?.pdoMysql === true) drivers.push("PDO MySQL");
    showStatus(
      "mysql-status",
      drivers.length
        ? `MySQL-utvidelse: OK. Tilgjengelig: ${drivers.join(", ")}.`
        : "MySQL-utvidelse: ingen funnet. Må undersøkes før databasetesten.",
      drivers.length ? "ok" : "error",
    );
  } catch (error) {
    showStatus("php-status", `PHP: FEIL. ${error.message}`, "error");
    showStatus("mysql-status", "MySQL-utvidelse: ikke sjekket fordi PHP-kallet feilet.", "error");
  }
}

const databaseButton = document.getElementById("test-database");
databaseButton.addEventListener("click", async () => {
  databaseButton.disabled = true;
  showStatus("database-status", "Databaselagring: tester …", "pending");
  try {
    const response = await fetch(new URL("./database.php", import.meta.url), {
      method: "POST",
      cache: "no-store",
    });
    const data = await readJson(response);
    if (data.ok !== true || data.message !== "æ ø å Æ Ø Å") {
      throw new Error("Testmeldingen kunne ikke leses korrekt fra databasen.");
    }
    showStatus("database-status", `Databaselagring: OK. Lagret og lest: ${data.message}.`);
  } catch (error) {
    showStatus("database-status", `Databaselagring: FEIL. ${error.message}`, "error");
  } finally {
    databaseButton.disabled = false;
  }
});

await Promise.all([testJson(), testPhp()]);
