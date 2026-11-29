const fs = require("node:fs");
const path = require("node:path");

const targets = process.argv.slice(2);
const swPaths = targets.length > 0 ? targets : ["./dist/sw.js"];

for (const swRel of swPaths) {
  const swAbs = path.resolve(process.cwd(), swRel);
  if (!fs.existsSync(swAbs)) {
    console.warn(`[prepend-sw] Fichier introuvable: ${swAbs}`);
    continue;
  }

  let content = fs.readFileSync(swAbs, "utf-8");
  const statement = 'importScripts("/firebase-messaging-sw.js");\n';
  if (!content.startsWith(statement)) {
    fs.writeFileSync(swAbs, statement + content, "utf-8");
    console.log(`[prepend-sw] OK: importScripts("/firebase-messaging-sw.js") ajouté en ligne 1 de ${swRel}`);
  } else {
    console.log(`[prepend-sw] Déjà présent en ligne 1 de ${swRel}`);
  }
}
