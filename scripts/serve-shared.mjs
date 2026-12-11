import { spawn } from "node:child_process";
import { mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const port = Number(process.argv[2] ?? 4174);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Ugyldig port.");
mkdirSync(".local", { recursive: true });
const portable = resolve(".local/php/php.exe");
const executable = process.env.PHP_BINARY || (existsSync(portable) ? portable : "php");
const args = existsSync(portable) && executable === portable ? ["-n", "-d", `extension_dir=${resolve(".local/php/ext")}`, "-d", "extension=pdo_sqlite", "-d", "extension=intl", "-d", "extension=mbstring"] : [];
const child = spawn(executable, [...args, "-S", `127.0.0.1:${port}`, "-t", "public"], {
  stdio: "inherit", env: { ...process.env, ODAG_EDITOR_SQLITE: resolve(".local/editor.sqlite"), ODAG_GAME_SQLITE: resolve(".local/game.sqlite") }, windowsHide: true,
});
child.on("error", () => { console.error("Fant ikke PHP. Installer PHP med PDO SQLite, eller sett PHP_BINARY til PHP-programmet."); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code ?? 0; });
process.on("SIGINT", () => child.kill());
console.log(`Lokal samarbeidseditor: http://127.0.0.1:${port}/editor/ (eget testprosjekt i .local/editor.sqlite)`);
