// The shop always serves lettre.html. Only this separate static export can submit.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const endpoint = process.env.NAYA_LETTER_URL;
const destination = process.argv[2];
if (!destination || process.argv.length !== 3) {
  throw new Error("Usage: node server/export-letter.mjs <new-directory>");
}
if (!endpoint || !/^https:\/\/api\.sheetmonkey\.io\/form\/[A-Za-z0-9_-]{1,128}$/.test(endpoint)) {
  throw new Error("Set NAYA_LETTER_URL to an HTTPS Sheet Monkey form URL.");
}

const privacy = `<p id="privacy-summary">
          Inscription via Sheet Monkey. <a href="#confidentialite">Vos données et vos droits</a>
        </p>
        <section id="confidentialite" tabindex="-1">
          <h2>Confidentialité et désinscription</h2>
          <p>Sheet Monkey transmet votre adresse et la date d’inscription à l’équipe Naya dans Google Sheets.
             L’équipe utilise ces données pour gérer la lettre d’information et vous l’envoyer.</p>
          <p>Pour vous désinscrire ou demander la suppression de vos données, répondez à une lettre avec la mention « Désinscription ».</p>
        </section>
        <noscript>Activez JavaScript pour vous inscrire.</noscript>`;

const root = new URL("../", import.meta.url);
const preview = await readFile(new URL("lettre.html", root), "utf8");
const html = preview
  .replace("connect-src 'none'", "connect-src " + endpoint)
  .replace('action="#signup-form"', 'data-subscribe action="' + endpoint + '"')
  .replace(/<p id="privacy-summary">[\s\S]*?<\/noscript>/, privacy);
if (!html.includes(privacy) || !html.includes("connect-src " + endpoint + ";") ||
    !html.includes('data-subscribe action="' + endpoint + '"') || !html.includes("form-action 'none'")) {
  throw new Error("Newsletter template changed. Review the export before enabling signup.");
}

// Create a fresh directory. Never replace the preview or an existing deployment.
await mkdir(destination);
const assets = new Set(html.match(/assets\/(?:img|css|js)\/[a-zA-Z0-9_-]+\.(?:avif|webp|jpeg|svg|css|js)\b/g));
for (const path of assets) {
  const target = join(destination, path);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(new URL(path, root), target);
}
await writeFile(join(destination, "index.html"), html, { flag: "wx" });
