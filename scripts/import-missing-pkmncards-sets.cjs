const fs = require("fs");
const path = require("path");
const axios = require("axios");

const dbPath = path.resolve("data/local_cards.json");

const SETS = [
  {
    url: "https://pkmncards.com/set/heartgold-soulsilver-promos/",
    name: "HGSS Black Star Promos",
    code: "HGSS",
  },
  {
    url: "https://pkmncards.com/set/nintendo-black-star-promos/",
    name: "Nintendo Black Star Promos",
    code: "NP",
  },
  {
    url: "https://pkmncards.com/set/wizards-black-star-promos/",
    name: "Wizards Black Star Promos",
    code: "WOTC",
  },
  {
    url: "https://pkmncards.com/set/world-collection/",
    name: "World Collection",
    code: "WORLD",
  },
  {
    url: "https://pkmncards.com/set/box-topper/",
    name: "Box Topper",
    code: "BOX",
  },
  {
    url: "https://pkmncards.com/set/best-of-game/",
    name: "Best of Game",
    code: "BOG",
  },
  {
    url: "https://pkmncards.com/set/miscellaneous/",
    name: "Miscellaneous",
    code: "MISC",
  },
  {
    url: "https://pkmncards.com/set/victory-medals/",
    name: "Victory Medals",
    code: "VM",
  },
];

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

function stripTags(value) {
  return decodeHtml(String(value || "").replace(/<[^>]+>/g, ""));
}

function filenameSafe(value) {
  return decodeHtml(value)
    .replace(/\{[^}]+\}/g, "")
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "");
}

function idSafe(value) {
  return filenameSafe(value).toLowerCase().replace(/_/g, "-");
}

function extractCardLinks(html, setUrl) {
  const slug = setUrl.replace(/\/+$/, "").split("/").pop();
  const cardPattern = new RegExp(`https?:\\/\\/pkmncards\\.com\\/card\\/[^"'<>\\\\\\s]+-${slug}-[^"'<>\\\\\\s]+\\/`, "gi");
  const links = [...String(html).matchAll(cardPattern)]
    .map(match => match[0])
    .map(link => link.split("#")[0].split("?")[0].replace(/\/+$/, "/"))
    .filter(link => link.includes("/card/"));

  return [...new Set(links)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function extractTitle(html) {
  const page = String(html || "").replace(/\\\//g, "/");
  const h1 = (page.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  if (h1) return stripTags(h1);

  const ogTitle = (page.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i) || [])[1];
  return stripTags(ogTitle || "");
}

function extractDescription(html) {
  const page = String(html || "").replace(/\\\//g, "/");
  const ogDescription = (page.match(/<meta[^>]+property="og:description"[^>]+content="([^"]+)"/i) || [])[1];
  return stripTags(ogDescription || "");
}

function extractImageUrl(html) {
  const page = String(html || "").replace(/\\\//g, "/");
  return (page.match(/<a[^>]+href="([^"]+\.(?:jpg|jpeg|png|webp))"[^>]*>\s*(?:jpg|jpeg|png|webp)/i) || [])[1]
    || (page.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || [])[1]
    || (page.match(/<link[^>]+as="image"[^>]+href="([^"]+)"/i) || [])[1]
    || ([...page.matchAll(/https?:\/\/pkmncards\.com\/wp-content\/uploads\/[^"'<>\\\s]+\.(?:jpg|jpeg|png|webp)/gi)][0] || [])[0]
    || "";
}

function splitCardName(cardText) {
  const separators = [" - ", " | ", " / ", " · ", " › "];
  for (const separator of separators) {
    if (cardText.includes(separator)) {
      return cardText.split(separator)[0];
    }
  }

  return cardText
    .replace(/\s*#?[A-Z]*\d+[a-z]?\s*$/i, "")
    .replace(/\s+Pokemon Card\s*$/i, "");
}

function parseCardPage(html, sourceUrl, set) {
  const title = extractTitle(html);
  const description = extractDescription(html);
  const cardText = title.startsWith("set:") && description ? description : title;
  const name = decodeHtml(splitCardName(cardText).trim());
  const numberFromTitle = (cardText.match(/#([A-Z]*\d+[a-z]?)/i) || [])[1];
  const numberFromUrl = (sourceUrl.match(/(?:-|\/)([a-z]{0,5}\d{1,4}[a-z]?)(?:\/)?$/i) || [])[1];
  const number = decodeHtml(numberFromTitle || numberFromUrl || "").toUpperCase();
  const imageUrl = decodeHtml(extractImageUrl(html));

  if (!name || !imageUrl) {
    throw new Error(`Could not read card data: ${sourceUrl}`);
  }

  return {
    name,
    number: number || `${set.code}-${idSafe(name)}`,
    imageUrl,
    title: `${name} - ${set.name}${number ? ` #${number}` : ""}`,
  };
}

(async () => {
  const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
  const cards = db.cards || [];
  const existingKeys = new Set(cards.map(card => [
    String(card.setCode || "").toUpperCase(),
    String(card.number || "").toUpperCase(),
    String(card.name || "").toLowerCase(),
  ].join("|")));

  let totalAdded = 0;
  let totalSkipped = 0;

  for (const set of SETS) {
    const setPage = await http.get(set.url);
    const links = extractCardLinks(setPage.data, set.url);
    const sources = links.length ? links : [set.url];
    console.log(`${set.code} ${set.name}: ${sources.length} source${sources.length === 1 ? "" : "s"}`);

    let added = 0;
    let skipped = 0;

    for (const link of sources) {
      const page = link === set.url ? setPage : await http.get(link);
      const parsed = parseCardPage(page.data, link, set);
      const key = [set.code.toUpperCase(), parsed.number.toUpperCase(), parsed.name.toLowerCase()].join("|");

      if (existingKeys.has(key)) {
        skipped++;
        continue;
      }

      const filename = `${filenameSafe(parsed.name)}_${set.code}_${filenameSafe(parsed.number)}.jpg`;
      cards.push({
        id: `manual-${idSafe(set.code)}-${idSafe(parsed.number)}-${idSafe(parsed.name)}`,
        name: parsed.name,
        number: parsed.number,
        setName: set.name,
        setCode: set.code,
        image: parsed.imageUrl,
        sourceUrl: link,
        title: parsed.title,
        filename,
      });

      existingKeys.add(key);
      added++;
      console.log(`add ${set.code} ${parsed.number} ${parsed.name}`);
    }

    totalAdded += added;
    totalSkipped += skipped;
    console.log(`${set.code} done: ${added} added, ${skipped} skipped`);
  }

  db.cards = cards;
  db.totalCards = cards.length;
  db.generatedAt = new Date().toISOString();
  db.source = "PkmnCards.com local card metadata plus manual PkmnCards promo/imported sets";
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
  console.log(`done: ${totalAdded} added, ${totalSkipped} skipped`);
})();
