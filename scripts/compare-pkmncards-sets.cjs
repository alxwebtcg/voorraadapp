const fs = require("fs");
const axios = require("axios");

const SETS_URL = "https://pkmncards.com/sets/";
const REPORT_PATH = "data/missing-pkmncards-sets.json";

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
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalize(value) {
  return decodeHtml(value)
    .toLowerCase()
    .replace(/pokemon/g, "pokémon")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function localNameAliases(name) {
  const normalized = normalize(name);
  const aliases = new Set([normalized]);

  if (normalized === "sword shield promos") aliases.add(normalize("SWSH Black Star Promos"));
  if (normalized === "sun moon promos") aliases.add(normalize("SM Black Star Promos"));
  if (normalized === "xy promos") aliases.add(normalize("XY Black Star Promos"));
  if (normalized === "black white promos") aliases.add(normalize("BW Black Star Promos"));
  if (normalized === "heartgold soulsilver promos") aliases.add(normalize("HGSS Black Star Promos"));
  if (normalized === "diamond pearl promos") aliases.add(normalize("DP Black Star Promos"));
  if (normalized === "ex ruby sapphire promos") aliases.add(normalize("EX Ruby & Sapphire Promos"));
  if (normalized === "nintendo black star promos") aliases.add(normalize("Nintendo Promos"));
  if (normalized === "wizards black star promos") aliases.add(normalize("Wizards Promos"));

  return [...aliases];
}

function parseSetText(text) {
  const decoded = decodeHtml(text);
  const codeMatch = decoded.match(/\(([^()]+)\)\s*$/);
  const code = codeMatch ? codeMatch[1].trim().toUpperCase() : "";
  const name = codeMatch ? decoded.slice(0, codeMatch.index).trim() : decoded;
  return { name, code };
}

function extractPkmnCardsSets(html) {
  const sets = [];
  const seen = new Set();
  const linkPattern = /<a\s+[^>]*href="(https:\/\/pkmncards\.com\/set\/([^"]+)\/)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = linkPattern.exec(String(html)))) {
    const href = match[1];
    const slug = match[2];
    const { name, code } = parseSetText(match[3]);
    const key = `${slug}|${code}|${name}`;

    if (!name || seen.has(key)) continue;
    seen.add(key);
    sets.push({ code, name, slug, url: href });
  }

  return sets;
}

function getLocalSets(cards) {
  const byCode = new Map();
  const byName = new Map();

  for (const card of cards) {
    const code = String(card.setCode || "").trim().toUpperCase();
    const name = String(card.setName || "").trim();
    if (!code && !name) continue;

    if (code) {
      const existing = byCode.get(code) || { code, names: new Set(), count: 0 };
      existing.names.add(name);
      existing.count++;
      byCode.set(code, existing);
    }

    if (name) {
      const normalized = normalize(name.replace(/\s*\([^()]+\)\s*$/, ""));
      const existing = byName.get(normalized) || { name, codes: new Set(), count: 0 };
      if (code) existing.codes.add(code);
      existing.count++;
      byName.set(normalized, existing);
    }
  }

  return { byCode, byName };
}

(async () => {
  const db = JSON.parse(fs.readFileSync("data/local_cards.json", "utf8"));
  const local = getLocalSets(db.cards || []);
  const response = await axios.get(SETS_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Accept-Language": "en-US,en;q=0.9,nl;q=0.8",
    },
    timeout: 30000,
  });
  const pkmnCardsSets = extractPkmnCardsSets(response.data);
  const missing = [];
  const present = [];

  for (const set of pkmnCardsSets) {
    const codeMatch = set.code && local.byCode.has(set.code);
    const nameMatch = localNameAliases(set.name).some(alias => local.byName.has(alias));

    if (codeMatch || nameMatch) {
      present.push({ ...set, matchedBy: codeMatch ? "code" : "name" });
    } else {
      missing.push(set);
    }
  }

  const report = {
    checkedAt: new Date().toISOString(),
    source: SETS_URL,
    pkmnCardsSetCount: pkmnCardsSets.length,
    localSetCount: local.byCode.size,
    presentCount: present.length,
    missingCount: missing.length,
    missing,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`PkmnCards sets: ${report.pkmnCardsSetCount}`);
  console.log(`Local set codes: ${report.localSetCount}`);
  console.log(`Present: ${report.presentCount}`);
  console.log(`Missing: ${report.missingCount}`);
  console.log(`Report: ${REPORT_PATH}`);
  console.log(missing.slice(0, 40).map(set => `${set.code || "-"} | ${set.name} | ${set.url}`).join("\n"));
})();
