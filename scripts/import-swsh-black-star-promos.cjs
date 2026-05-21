const fs = require("fs");
const path = require("path");
const axios = require("axios");

const SET_URL = "https://pkmncards.com/set/sword-shield-promos/";
const SET_NAME = "SWSH Black Star Promos";
const SET_CODE = "SWSH";
const EXPECTED_COUNT = 307;
const dbPath = path.resolve("data/local_cards.json");

const http = axios.create({
  headers: {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept-Language": "en-US,en;q=0.9,nl;q=0.8",
  },
  timeout: 30000,
});

function decodeHtml(value) {
  return String(value || "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/&#038;/g, "&")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&rsquo;/g, "'")
    .replace(/&ldquo;/g, '"')
    .replace(/&rdquo;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function filenameSafe(value) {
  return decodeHtml(value)
    .replace(/\{[^}]+\}/g, "")
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "");
}

function cardId(number, name) {
  return `manual-swsh-${number.toLowerCase()}-${filenameSafe(name).toLowerCase().replace(/_/g, "-")}`;
}

function extractCardLinks(html) {
  const links = [...String(html).matchAll(/https?:\/\/pkmncards\.com\/card\/[^"'<>\\\s]+sword-shield-promos-swsh\d{3}\//gi)]
    .map(match => match[0].replace(/\/+$/, "/"));

  return [...new Set(links)].sort((a, b) => {
    const aNum = Number((a.match(/swsh(\d{3})\//i) || [])[1] || 0);
    const bNum = Number((b.match(/swsh(\d{3})\//i) || [])[1] || 0);
    return aNum - bNum || a.localeCompare(b);
  });
}

function extractCardPage(html, sourceUrl) {
  const page = String(html || "");
  const titleHtml = (page.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const title = decodeHtml(String(titleHtml || "").replace(/<[^>]+>/g, ""));
  const number = ((title.match(/#(SWSH\d{3})/i) || sourceUrl.match(/swsh(\d{3})\//i) || [])[1] || "").toUpperCase();
  const name = decodeHtml(
    title.split("·")[0] ||
    title.split("Â·")[0] ||
    title.replace(/\s*#SWSH\d{3}.*/i, "")
  );
  const imageUrl = (page.match(/<a[^>]+href="([^"]+\.jpg)"[^>]*>\s*jpg/i) || [])[1]
    || ([...page.matchAll(/https?:\/\/pkmncards\.com\/wp-content\/uploads\/[^"'<>\\\s]+\.jpg/gi)][0] || [])[0];

  if (!name || !number || !imageUrl) {
    throw new Error(`Kon kaartgegevens niet uitlezen: ${sourceUrl}`);
  }

  return {
    name,
    number,
    title: `${name} - ${SET_NAME} #${number}`,
    imageUrl: decodeHtml(imageUrl),
  };
}

(async () => {
  const setResponse = await http.get(SET_URL);
  const links = extractCardLinks(setResponse.data);

  if (links.length !== EXPECTED_COUNT) {
    throw new Error(`Verwachtte ${EXPECTED_COUNT} kaarten, vond ${links.length}.`);
  }

  const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
  const cards = db.cards || [];
  const existingNumbers = new Set(
    cards
      .filter(card => String(card.setCode || "").toUpperCase() === SET_CODE || String(card.setName || "").includes(SET_NAME))
      .map(card => String(card.number || "").toUpperCase())
  );

  let added = 0;
  let skipped = 0;

  for (const link of links) {
    const page = await http.get(link);
    const parsed = extractCardPage(page.data, link);

    if (existingNumbers.has(parsed.number)) {
      skipped++;
      console.log(`skip ${parsed.number} ${parsed.name}`);
      continue;
    }

    const filename = `${filenameSafe(parsed.name)}_${SET_CODE}_${parsed.number}.jpg`;
    cards.push({
      id: cardId(parsed.number, parsed.name),
      name: parsed.name,
      number: parsed.number,
      setName: SET_NAME,
      setCode: SET_CODE,
      image: parsed.imageUrl,
      sourceUrl: link,
      title: parsed.title,
      filename,
    });

    existingNumbers.add(parsed.number);
    added++;
    console.log(`add ${parsed.number} ${parsed.name}`);
  }

  db.cards = cards;
  db.totalCards = cards.length;
  db.generatedAt = new Date().toISOString();
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
  console.log(`klaar: ${added} toegevoegd, ${skipped} overgeslagen`);
})();
