import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectDirectory = resolve(scriptDirectory, "../..");
const publicDirectory = resolve(scriptDirectory, "../public");
mkdirSync(publicDirectory, { recursive: true });

for (const fileName of ["inventory_catalog.js", "barista_recipes.js"]) {
  copyFileSync(
    resolve(projectDirectory, fileName),
    resolve(publicDirectory, fileName)
  );
}

console.info("Data katalog dan resep terbaru disiapkan untuk aplikasi Vue.");
