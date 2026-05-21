const fs = require("fs");
const path = require("path");
const axios = require("axios");

const SET_URL = "https://pkmncards.com/set/diamond-pearl-promos/?ord=number";
const SET_NAME = "DP Black Star Promos (DPP)";
const SET_CODE = "DPP";
const outDir = path.resolve("data/manual-images");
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
    .replace(/&#038;/g, "&")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function filenameSafe(value) {
  return decodeHtml(value)
    .replace(/\{[^}]+\}/g, "")
    .replace(/LV\.X/gi, "LVX")
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "");
}

function cardId(number, name) {
  return `manual-dpp-${number.toLowerCase()}-${filenameSafe(name).toLowerCase().replace(/_/g, "-")}`;
}

function extractCardLinks(html) {
  const links = [...String(html).matchAll(/https?:\/\/pkmncards\.com\/card\/[^"'<>\\\s]+diamond-pearl-promos-dp\d{2}\//gi)]
    .map(match => match[0]);
  return [...new Set(links)].sort((a, b) => {
    const aNum = Number((a.match(/dp(\d{2})\//i) || [])[1] || 0);
    const bNum = Number((b.match(/dp(\d{2})\//i) || [])[1] || 0);
    return aNum - bNum || a.localeCompare(b);
  });
}

function extractCardPage(html, sourceUrl) {
  const titleHtml = (String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const title = decodeHtml(String(titleHtml || "").replace(/<[^>]+>/g, ""));
  const number = (title.match(/#(DP\d{2})/i) || sourceUrl.match(/dp(\d{2})\//i) || [])[1];
  const name = decodeHtml(title.split("·")[0] || title.replace(/\s*#DP\d{2}.*/i, ""));
  const jpg = (String(html).match(/<a[^>]+href="([^"]+\.jpg)"[^>]*>\s*jpg/i) || [])[1]
    || ([...String(html).matchAll(/https?:\/\/pkmncards\.com\/wp-content\/uploads\/[^"'<>\\\s]+\.jpg/gi)][0] || [])[0];

  if (!name || !number || !jpg) {
    throw new Error(`Kon kaartgegevens niet uitlezen: ${sourceUrl}`);
  }

  return {
    name,
    number: number.toUpperCase(),
    title: `${name} - ${SET_NAME} #${number.toUpperCase()}`,
    imageUrl: decodeHtml(jpg),
  };
}

async function downloadImage(url, filePath) {
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 10000) return;
  const response = await http.get(url, { responseType: "arraybuffer" });
  fs.writeFileSync(filePath, Buffer.from(response.data));
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });

  const setResponse = await http.get(SET_URL);
  const links = extractCardLinks(setResponse.data);
  if (links.length !== 56) {
    throw new Error(`Verwachtte 56 kaarten, vond ${links.length}.`);
  }

  const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
  const cards = db.cards || [];
  const existingDpNumbers = new Set(
    cards
      .filter(card => String(card.setCode || "") === SET_CODE || String(card.setName || "").includes("DP Black Star Promos"))
      .map(card => String(card.number || "").toUpperCase())
  );

  let added = 0;
  let skipped = 0;

  for (const link of links) {
    const page = await http.get(link);
    const parsed = extractCardPage(page.data, link);

    if (existingDpNumbers.has(parsed.number)) {
      skipped++;
      console.log(`skip ${parsed.number} ${parsed.name}`);
      continue;
    }

    const filename = `${filenameSafe(parsed.name)}_${SET_CODE}_${parsed.number}.jpg`;
    const imagePath = path.join(outDir, filename);
    await downloadImage(parsed.imageUrl, imagePath);

    cards.push({
      id: cardId(parsed.number, parsed.name),
      name: parsed.name,
      number: parsed.number,
      setName: SET_NAME,
      setCode: SET_CODE,
      image: `/manual-images/${filename}`,
      sourceUrl: link,
      title: parsed.title,
      filename,
    });

    existingDpNumbers.add(parsed.number);
    added++;
    console.log(`add ${parsed.number} ${parsed.name}`);
  }

  db.cards = cards;
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
  console.log(`klaar: ${added} toegevoegd, ${skipped} overgeslagen`);
})();
