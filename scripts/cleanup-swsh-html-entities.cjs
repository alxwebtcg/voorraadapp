const fs = require("fs");

const dbPath = "data/local_cards.json";
const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));

function decodeHtml(value) {
  return String(value || "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&rsquo;/g, "'")
    .replace(/&ldquo;/g, '"')
    .replace(/&rdquo;/g, '"')
    .replace(/&nbsp;/g, " ");
}

let changed = 0;

for (const card of db.cards || []) {
  if (String(card.setCode || "").toUpperCase() !== "SWSH") continue;

  for (const key of ["name", "title", "filename"]) {
    const next = decodeHtml(card[key]);
    if (next !== card[key]) {
      card[key] = next;
      changed++;
    }
  }
}

fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
console.log(`changed fields: ${changed}`);
