import express from "express";
import fs from "fs";
import path from "path";
import axios from "axios";
import multer from "multer";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";
import sharp from "sharp";

dotenv.config();

const app = express();
const PORT = 3000;
const upload = multer({ storage: multer.memoryStorage() });

const CARDMARKET_PARAMS = "?language=1&minCondition=2";
const LOCAL_CARD_DATABASE_PATH = path.join(process.cwd(), "data", "local_cards.json");
const IMAGE_HASHES_PATH = path.join(process.cwd(), "data", "image_hashes.json");
const TEST_SEED_REQUEST_PATH = path.join(process.cwd(), "data", "test_seed_pending.json");

function getSetId(cardId = "") {
  if (/^p-a-/i.test(cardId)) return "P-A";
  const parts = cardId.split("-");
  return parts.length > 1 ? parts.slice(0, -1).join("-") : cardId;
}

function isPokemonPocketCard(card: any, set?: any) {
  const id = String(card?.id || "").toLowerCase();
  const setId = String(set?.id || getSetId(card?.id) || "").toLowerCase();
  const setName = String(set?.name || card?.setName || "").toLowerCase();
  const image = String(card?.image || "").toLowerCase();

  return (
    image.includes("/tcgp/") ||
    /^a\d[a-z]?-/i.test(id) ||
    /^p-a-/i.test(id) ||
    /^a\d[a-z]?$/i.test(setId) ||
    setId === "p-a" ||
    setName.includes("genetic apex") ||
    setName.includes("mythical island") ||
    setName.includes("space-time sm") ||
    setName.includes("triumphant light") ||
    setName.includes("shining revelry") ||
    setName.includes("celestial guardians")
  );
}

const geminiApiKey = process.env.GEMINI_API_KEY;
const ai = geminiApiKey ? new GoogleGenAI({
  apiKey: geminiApiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
}) : null;

app.use(express.json());
app.use("/manual-images", express.static(path.join(process.cwd(), "data", "manual-images")));

function extractGoogleCardmarketUrl(html: string) {
  const candidates = new Set<string>();
  const patterns = [
    /\/url\?q=(https?:\/\/(?:www\.)?cardmarket\.com\/[^"&]+)[^"]*/gi,
    /(https?:\/\/(?:www\.)?cardmarket\.com\/[^"'<>\\\s]+)/gi,
  ];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html))) {
      try {
        const decoded = decodeURIComponent(match[1]).replace(/&amp;/g, "&");
        if (decoded.includes("/Pokemon/")) candidates.add(decoded);
      } catch {
        candidates.add(match[1]);
      }
    }
  }

  return [...candidates].find(url => /\/Pokemon\/Products\//i.test(url)) || [...candidates][0] || null;
}

function withRequestedCardmarketParams(url: string) {
  return `${url.split("?")[0]}${CARDMARKET_PARAMS}`;
}

function normalizeSearchText(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/lv\.?\s*x/g, "lvx")
    .replace(/[·#()[\]{}'’"“”.,:;!?/\\_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractLowestEuroPrice(html: string) {
  const prices: number[] = [];
  const pricePattern = /(?:€\s*)?(\d{1,3}(?:[.,]\d{3})*[.,]\d{2})\s*€/g;
  let match: RegExpExecArray | null;

  while ((match = pricePattern.exec(html))) {
    const normalized = match[1].replace(/\./g, "").replace(",", ".");
    const value = Number.parseFloat(normalized);
    if (Number.isFinite(value) && value > 0) prices.push(value);
  }

  return prices.length ? Math.min(...prices) : null;
}

app.get("/api/market-value", async (req, res) => {
  const name = String(req.query.name || "").trim();
  const setName = String(req.query.setName || "").trim();
  const number = String(req.query.number || "").trim();

  if (!name) {
    return res.status(400).json({ error: "Kaartnaam ontbreekt." });
  }

  const searchQuery = [name, setName, number, "cardmarket"].filter(Boolean).join(" ");
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(searchQuery)}`;

  try {
    const googleResp = await axios.get(googleUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept-Language": "nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7",
      },
    });

    const foundUrl = extractGoogleCardmarketUrl(String(googleResp.data));
    if (!foundUrl) {
      return res.status(404).json({ error: "Geen Cardmarket-resultaat gevonden via Google.", googleUrl });
    }

    const cardmarketUrl = withRequestedCardmarketParams(foundUrl);
    const cardmarketResp = await axios.get(cardmarketUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept-Language": "nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7",
      },
    });

    const marketValue = extractLowestEuroPrice(String(cardmarketResp.data));
    if (marketValue === null) {
      return res.status(404).json({ error: "Geen prijs gevonden op Cardmarket.", googleUrl, cardmarketUrl });
    }

    res.json({ marketValue, googleUrl, cardmarketUrl });
  } catch (error: any) {
    res.status(500).json({
      error: "Marktwaarde ophalen mislukt.",
      detail: error?.response?.status ? `HTTP ${error.response.status}` : error?.message,
      googleUrl,
    });
  }
});

// Helper to fetch all cards (cached)
let cardCache: any[] | null = null;
let setCache: any[] | null = null;
let searchIndexCache: { card: any; searchText: string }[] | null = null;
let imageHashCache: { id: string; v: number[] }[] | null = null;
let lastCacheUpdate = 0;
const CACHE_TTL = 1000 * 60 * 60; // 1 hour

function buildSearchIndex(cards: any[]) {
  return cards.map(card => ({
    card,
    searchText: [
      card.name,
      card.title,
      card.setName,
      card.setCode,
      card.id,
      card.localId,
      card.number,
    ].filter(Boolean).map(value => normalizeSearchText(String(value))).join(" "),
  }));
}

async function getData() {
  if (cardCache && setCache && searchIndexCache && (Date.now() - lastCacheUpdate < CACHE_TTL)) {
    return { cards: cardCache, sets: setCache, searchIndex: searchIndexCache };
  }

  if (fs.existsSync(LOCAL_CARD_DATABASE_PATH)) {
    const database = JSON.parse(fs.readFileSync(LOCAL_CARD_DATABASE_PATH, "utf8"));
    const cards = (database.cards || []).filter((card: any) => !isPokemonPocketCard(card));
    const setsById = new Map<string, any>();

    for (const card of cards) {
      const id = card.setCode || getSetId(card.id);
      if (!setsById.has(id)) {
        setsById.set(id, { id, name: card.setName || id });
      }
    }

    cardCache = cards;
    setCache = [...setsById.values()];
    searchIndexCache = buildSearchIndex(cards);
    lastCacheUpdate = Date.now();
    return { cards: cardCache, sets: setCache, searchIndex: searchIndexCache };
  }

  try {
    const [cardsResp, setsResp] = await Promise.all([
      axios.get(`https://api.tcgdex.net/v2/en/cards`),
      axios.get(`https://api.tcgdex.net/v2/en/sets`)
    ]);
    
    const allSets = setsResp.data as any[];
    const pocketSetIds = allSets.filter(s => isPokemonPocketCard({ id: `${s.id}-0` }, s)).map(s => s.id);
    
    cardCache = (cardsResp.data as any[]).filter(c => {
      const set = allSets.find((s: any) => s.id === getSetId(c.id));
      return !pocketSetIds.includes(getSetId(c.id)) && !isPokemonPocketCard(c, set);
    });
    setCache = allSets.filter(s => !pocketSetIds.includes(s.id) && !isPokemonPocketCard({ id: `${s.id}-0` }, s));
    searchIndexCache = buildSearchIndex(cardCache);
    
    lastCacheUpdate = Date.now();
    return { cards: cardCache, sets: setCache, searchIndex: searchIndexCache };
  } catch (error) {
    console.error("Error fetching TCGDex data:", error);
    return { cards: cardCache || [], sets: setCache || [], searchIndex: searchIndexCache || [] };
  }
}

// Proxy Search
app.get("/api/search", async (req, res) => {
  const { q } = req.query;
  if (!q) return res.json({ results: [] });

  try {
    const { searchIndex, sets } = await getData();
    const query = normalizeSearchText(String(q));
    const queryTerms = query.split(/\s+/).filter(Boolean);
    
    // Filter by name or ID
    const matches = searchIndex!
      .filter(entry => queryTerms.every(term => entry.searchText.includes(term)))
      .map(entry => entry.card);

    const results = matches.map((card: any) => {
      const setId = card.setCode || getSetId(card.id);
      const set = sets!.find((s: any) => s.id === setId);
      return {
        id: card.id,
        name: card.name,
        number: card.number || card.localId || "",
        image: card.image || null,
        setName: card.setName || (set ? set.name : setId.toUpperCase()),
        releaseName: card.title || "",
        sourceUrl: card.sourceUrl || "",
      };
    });

    res.json({ results });
  } catch (error: any) {
    res.status(500).json({ error: "Search failed" });
  }
});

app.get("/api/sets", async (req, res) => {
  const query = normalizeSearchText(String(req.query.q || ""));

  try {
    const { cards } = await getData();
    const setsById = new Map<string, { id: string; name: string; count: number }>();

    for (const card of cards || []) {
      const id = card.setCode || getSetId(card.id);
      const name = card.setName || id;
      const existing = setsById.get(id) || { id, name, count: 0 };
      existing.count += 1;
      if (name.length > existing.name.length) existing.name = name;
      setsById.set(id, existing);
    }

    const results = [...setsById.values()]
      .filter(set => !query || normalizeSearchText(`${set.name} ${set.id}`).includes(query))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 100);

    res.json({ results });
  } catch {
    res.status(500).json({ error: "Sets ophalen mislukt." });
  }
});

app.get("/api/sets/:setId/cards", async (req, res) => {
  const setId = decodeURIComponent(String(req.params.setId || ""));

  try {
    const { cards, sets } = await getData();
    const matches = (cards || [])
      .filter((card: any) => (card.setCode || getSetId(card.id)) === setId)
      .sort((a: any, b: any) => {
        const aNumber = String(a.number || a.localId || "");
        const bNumber = String(b.number || b.localId || "");
        const aNumeric = Number(aNumber.replace(/\D/g, ""));
        const bNumeric = Number(bNumber.replace(/\D/g, ""));
        if (Number.isFinite(aNumeric) && Number.isFinite(bNumeric) && aNumeric !== bNumeric) {
          return aNumeric - bNumeric;
        }
        return aNumber.localeCompare(bNumber, undefined, { numeric: true });
      })
      .map((card: any) => mapCardResult(card, sets || []));

    res.json({ results: matches });
  } catch {
    res.status(500).json({ error: "Setkaarten ophalen mislukt." });
  }
});

function buildTestSeed(cards: any[]) {
  const conditions = ["Near Mint", "Lightly Played", "Moderately Played", "Heavily Played", "Damaged", "Graded"];
  const locations = ["Test Binder A", "Test Binder B", "Test Box 1", "Test Showcase", "Test Trade Case"];
  const now = Date.now();
  const usableCards = cards.filter(card => card.name && card.id).slice(0, 1600);

  const inventory = usableCards.slice(0, 1000).map((card, index) => ({
    key: `test-${card.id}-${index}`.toLowerCase(),
    cardId: card.id,
    name: card.name,
    year: card.year || "",
    number: card.number || card.localId || "",
    setName: card.setName || "",
    releaseName: card.title || card.releaseName || "",
    manufacturerName: card.manufacturerName || "Pokemon",
    condition: conditions[index % conditions.length],
    location: locations[index % locations.length],
    purchasePrice: Number(((index % 75) + 1.49).toFixed(2)),
    quantity: (index % 4) + 1,
    notes: "Automatische testvoorraad",
    createdAt: new Date(now - index * 86400000).toISOString(),
    updatedAt: new Date(now - index * 3600000).toISOString(),
    image: card.image || null,
  }));

  const saleCards = usableCards.slice(1000, 1420);
  const sales = saleCards.map((card, index) => {
    const isTrade = index >= 260;
    const quantity = isTrade ? 1 : (index % 3) + 1;
    const received = isTrade
      ? saleCards.slice((index + 11) % saleCards.length, ((index + 11) % saleCards.length) + 2).map(receivedCard => receivedCard.name).join(", ")
      : "";

    return {
      id: `test-sale-${index + 1}`,
      cardId: card.id,
      name: isTrade ? `Ruil: ${card.name}` : card.name,
      year: card.year || "",
      setName: card.setName || "",
      releaseName: card.title || card.releaseName || "",
      manufacturerName: card.manufacturerName || "Pokemon",
      condition: conditions[index % conditions.length],
      inventoryLocation: locations[index % locations.length],
      saleLocation: isTrade ? "Test Trade Event" : "Test Sale Channel",
      type: isTrade ? "trade" : "sold",
      quantity,
      amount: Number((((index % 90) + 3.75) * quantity).toFixed(2)),
      number: card.number || card.localId || "",
      purchasePrice: Number(((index % 50) + 1.25).toFixed(2)),
      tradeReceived: received,
      receivedCards: [],
      notes: isTrade ? "Automatische testruil" : "Automatische testverkoop",
      soldAt: new Date(now - index * 43200000).toISOString(),
      image: card.image || null,
    };
  });

  return { inventory, sales };
}

app.get("/api/test-seed-status", (_req, res) => {
  res.json({ pending: fs.existsSync(TEST_SEED_REQUEST_PATH) });
});

app.get("/api/test-seed-data", async (_req, res) => {
  const { cards } = await getData();
  res.json(buildTestSeed(cards || []));
});

app.post("/api/test-seed-consumed", (_req, res) => {
  if (fs.existsSync(TEST_SEED_REQUEST_PATH)) {
    fs.unlinkSync(TEST_SEED_REQUEST_PATH);
  }
  res.json({ ok: true });
});

function mapCardResult(card: any, sets: any[], confidence?: number) {
  const setId = card.setCode || getSetId(card.id);
  const set = sets.find((s: any) => s.id === setId);
  return {
    id: card.id,
    name: card.name,
    number: card.number || card.localId || "",
    image: card.image || null,
    setName: card.setName || (set ? set.name : setId.toUpperCase()),
    releaseName: card.title || "",
    sourceUrl: card.sourceUrl || "",
    confidence,
  };
}

function extractOcrSearchTerms(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const ignored = /\b(HP|TRAINER|ENERGY|BASIC|STAGE|EVOLVES|POKEMON|CARD|WEAKNESS|RESISTANCE|RETREAT|ILLUS|©)\b/i;
  const name = lines.find(line =>
    /^[A-Z][a-zA-Z0-9.'’\- ]{1,42}$/.test(line) &&
    !ignored.test(line) &&
    !/\d{2,}/.test(line)
  ) || "";
  const numberMatch = text.match(/(?:#\s*)?(\d{1,3})\s*\/\s*\d{1,3}|#\s*(\d{1,3})/i);
  const number = numberMatch ? (numberMatch[1] || numberMatch[2]) : "";

  return { name, number, lines };
}

function scoreOcrCard(card: any, name: string, number: string, lines: string[]) {
  let score = 0;
  const cardName = String(card.name || "").toLowerCase();
  const cardTitle = String(card.title || "").toLowerCase();
  const cardNumber = String(card.number || card.localId || "").replace(/^0+/, "");
  const normalizedNumber = number.replace(/^0+/, "");

  if (name) {
    const loweredName = name.toLowerCase();
    if (cardName === loweredName) score += 80;
    else if (cardName.includes(loweredName) || loweredName.includes(cardName)) score += 45;
  }

  if (normalizedNumber && cardNumber === normalizedNumber) score += 45;

  for (const line of lines.slice(0, 10)) {
    const normalizedLine = line.toLowerCase();
    if (normalizedLine.length > 2 && cardTitle.includes(normalizedLine)) score += 8;
  }

  return score;
}

type GeminiCardGuess = {
  name?: string;
  setName?: string;
  number?: string;
  cardType?: string;
  confidence?: number;
  printedText?: string[];
  reasoning?: string;
};

function parseGeminiJson(text = ""): any {
  const trimmed = text.trim();
  if (!trimmed) return {};

  try {
    return JSON.parse(trimmed);
  } catch {
    const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return {};
    try {
      return JSON.parse(jsonMatch[0]);
    } catch {
      return {};
    }
  }
}

async function prepareGeminiPhoto(photo: Buffer, mimeType = "image/jpeg") {
  if (mimeType.includes("png") || mimeType.includes("webp") || mimeType.includes("jpeg") || mimeType.includes("jpg")) {
    const resized = await sharp(photo)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();

    return {
      data: resized.toString("base64"),
      mimeType: "image/jpeg",
    };
  }

  return {
    data: photo.toString("base64"),
    mimeType: mimeType || "image/jpeg",
  };
}

async function identifyPokemonCardWithGemini(photo: Buffer, mimeType: string): Promise<GeminiCardGuess> {
  if (!ai) {
    throw new Error("GEMINI_API_KEY ontbreekt. Voeg deze toe aan .env om Gemini Vision herkenning te gebruiken.");
  }

  const image = await prepareGeminiPhoto(photo, mimeType);
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        inlineData: {
          data: image.data,
          mimeType: image.mimeType,
        },
      },
      {
        text: [
          "Identify the Pokemon Trading Card Game card in this photo.",
          "Return only JSON. Use visible printed evidence from the card.",
          "Prefer the exact English card name, collector/card number, set name or expansion if visible.",
          "If the image is blurry or partially visible, give the best likely identification and lower confidence.",
          "Do not identify Pokemon TCG Pocket digital cards.",
        ].join(" "),
      },
    ],
    config: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          setName: { type: Type.STRING },
          number: { type: Type.STRING },
          cardType: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
          printedText: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          reasoning: { type: Type.STRING },
        },
        required: ["name", "confidence"],
      },
    },
  });

  const parsed = parseGeminiJson(response.text || "");
  return {
    name: String(parsed.name || "").trim(),
    setName: String(parsed.setName || "").trim(),
    number: String(parsed.number || "").trim(),
    cardType: String(parsed.cardType || "").trim(),
    confidence: Number.isFinite(Number(parsed.confidence)) ? Number(parsed.confidence) : 0.5,
    printedText: Array.isArray(parsed.printedText) ? parsed.printedText.map((value: any) => String(value)).filter(Boolean) : [],
    reasoning: String(parsed.reasoning || "").trim(),
  };
}

function scoreGeminiCard(card: any, guess: GeminiCardGuess) {
  let score = 0;
  const guessedName = normalizeSearchText(guess.name || "");
  const guessedSet = normalizeSearchText(guess.setName || "");
  const guessedNumber = String(guess.number || "").replace(/^#/, "").replace(/^0+/, "").trim().toLowerCase();
  const cardName = normalizeSearchText(String(card.name || ""));
  const cardTitle = normalizeSearchText(String(card.title || ""));
  const cardSetName = normalizeSearchText(String(card.setName || ""));
  const cardSetCode = normalizeSearchText(String(card.setCode || ""));
  const cardNumber = String(card.number || card.localId || "").replace(/^#/, "").replace(/^0+/, "").trim().toLowerCase();
  const printedTerms = (guess.printedText || []).map(term => normalizeSearchText(term)).filter(term => term.length > 2);

  if (guessedName) {
    if (cardName === guessedName) score += 120;
    else if (cardName.includes(guessedName) || guessedName.includes(cardName)) score += 80;
    else {
      const guessedWords = guessedName.split(/\s+/).filter(Boolean);
      const matchingWords = guessedWords.filter(word => cardName.includes(word));
      score += matchingWords.length * 18;
    }
  }

  if (guessedNumber && cardNumber === guessedNumber) score += 70;

  if (guessedSet) {
    if (cardSetName === guessedSet || cardSetCode === guessedSet) score += 70;
    else if (cardSetName.includes(guessedSet) || guessedSet.includes(cardSetName) || cardTitle.includes(guessedSet)) score += 45;
  }

  for (const term of printedTerms.slice(0, 8)) {
    if (cardTitle.includes(term) || cardName.includes(term) || cardSetName.includes(term)) score += 8;
  }

  return score;
}

async function findCardsFromGeminiGuess(guess: GeminiCardGuess) {
  const { cards, sets } = await getData();
  const guessedName = normalizeSearchText(guess.name || "");
  const guessedSet = normalizeSearchText(guess.setName || "");
  const guessedNumber = String(guess.number || "").replace(/^#/, "").replace(/^0+/, "").trim().toLowerCase();

  let candidates = cards!.filter((card: any) => {
    const cardName = normalizeSearchText(String(card.name || ""));
    const cardTitle = normalizeSearchText(String(card.title || ""));
    const cardSet = normalizeSearchText(String(card.setName || ""));
    const cardNumber = String(card.number || card.localId || "").replace(/^#/, "").replace(/^0+/, "").trim().toLowerCase();

    const nameMatches = guessedName
      ? cardName.includes(guessedName) || guessedName.includes(cardName) || guessedName.split(/\s+/).some(word => word.length > 2 && cardName.includes(word))
      : true;
    const numberMatches = guessedNumber ? cardNumber === guessedNumber : true;
    const setMatches = guessedSet ? cardSet.includes(guessedSet) || guessedSet.includes(cardSet) || cardTitle.includes(guessedSet) : true;

    return nameMatches && numberMatches && setMatches;
  });

  if (candidates.length === 0 && guessedName) {
    candidates = cards!.filter((card: any) => {
      const cardName = normalizeSearchText(String(card.name || ""));
      return guessedName.split(/\s+/).some(word => word.length > 2 && cardName.includes(word));
    });
  }

  if (candidates.length === 0 && guessedNumber) {
    candidates = cards!.filter((card: any) => {
      const cardNumber = String(card.number || card.localId || "").replace(/^#/, "").replace(/^0+/, "").trim().toLowerCase();
      return cardNumber === guessedNumber;
    });
  }

  const baseConfidence = Math.max(0.2, Math.min(0.99, Number(guess.confidence || 0.5)));

  return candidates
    .map((card: any) => ({ card, score: scoreGeminiCard(card, guess) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(({ card, score }) => mapCardResult(card, sets!, Math.max(0.2, Math.min(0.99, baseConfidence * 0.65 + Math.min(score / 260, 1) * 0.34))));
}

async function visualVectorFor(input: Buffer | string) {
  const buffer = await sharp(input)
    .rotate()
    .resize(16, 22, { fit: "cover", position: "centre" })
    .grayscale()
    .raw()
    .toBuffer();

  const values = [...buffer];
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
  const std = Math.sqrt(variance) || 1;

  return values.map(value => Math.max(-127, Math.min(127, Math.round(((value - mean) / std) * 32))));
}

async function visualVectorsForPhoto(photo: Buffer) {
  const metadata = await sharp(photo).rotate().metadata();
  const width = metadata.width || 0;
  const height = metadata.height || 0;
  const cropRatios = [
    null,
    { x: 0.12, y: 0.02, w: 0.76, h: 0.93 },
    { x: 0.18, y: 0.04, w: 0.64, h: 0.91 },
    { x: 0.16, y: 0.18, w: 0.68, h: 0.68 },
    { x: 0.21, y: 0.08, w: 0.56, h: 0.84 },
  ];

  const vectors = await Promise.all(cropRatios.map(async crop => {
    if (!crop || !width || !height) return visualVectorFor(photo);

    const left = Math.max(0, Math.round(width * crop.x));
    const top = Math.max(0, Math.round(height * crop.y));
    const cropWidth = Math.min(width - left, Math.round(width * crop.w));
    const cropHeight = Math.min(height - top, Math.round(height * crop.h));

    if (cropWidth < 20 || cropHeight < 20) return null;

    const cropped = await sharp(photo)
      .rotate()
      .extract({ left, top, width: cropWidth, height: cropHeight })
      .toBuffer();

    return visualVectorFor(cropped);
  }));

  return vectors.filter(Boolean) as number[][];
}

function cosineSimilarity(a: number[], b: number[]) {
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  return dot / ((Math.sqrt(normA) * Math.sqrt(normB)) || 1);
}

function getImageHashes() {
  if (imageHashCache) return imageHashCache;
  if (!fs.existsSync(IMAGE_HASHES_PATH)) return [];

  const data = JSON.parse(fs.readFileSync(IMAGE_HASHES_PATH, "utf8"));
  imageHashCache = data.hashes || [];
  return imageHashCache;
}

async function findCardsByImage(photo: Buffer) {
  const { cards, sets } = await getData();
  const cardById = new Map(cards!.map((card: any) => [card.id, card]));
  const photoVectors = await visualVectorsForPhoto(photo);

  return getImageHashes()
    .map(hash => ({
      hash,
      score: Math.max(...photoVectors.map(photoVector => cosineSimilarity(photoVector, hash.v))),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(({ hash, score }) => {
      const card = cardById.get(hash.id);
      return card ? mapCardResult(card, sets!, Math.max(0.2, Math.min(0.99, score))) : null;
    })
    .filter(Boolean);
}

async function findCardsFromOcrText(text: string) {
  const { cards, sets } = await getData();
  const { name, number, lines } = extractOcrSearchTerms(text);
  const terms = [name, number].filter(Boolean).map(term => normalizeSearchText(term));

  let candidates = cards!.filter((card: any) => {
    const searchText = [
      card.name,
      card.title,
      card.setName,
      card.setCode,
      card.id,
      card.localId,
      card.number,
    ].filter(Boolean).map(value => normalizeSearchText(String(value))).join(" ");

    return terms.length > 0 && terms.every(term => searchText.includes(term.replace(/^0+/, "")) || searchText.includes(term));
  });

  if (candidates.length === 0 && name) {
    const firstWord = normalizeSearchText(name).split(/\s+/)[0];
    candidates = cards!.filter((card: any) => normalizeSearchText(String(card.name || "")).includes(firstWord));
  }

  return {
    ocrText: text,
    parsed: { name, number },
    results: candidates
      .map((card: any) => ({ card, score: scoreOcrCard(card, name, number, lines) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map(({ card, score }) => mapCardResult(card, sets!, Math.min(0.99, Math.max(0.2, score / 130)))),
  };
}

// Identify a card with Gemini Vision and search the local database.
app.post("/api/identify", upload.single("photo"), async (req, res) => {
  const requestWithFile = req as any;
  if (!requestWithFile.file) {
    return res.status(400).json({ error: "No photo uploaded." });
  }

  try {
    const geminiGuess = await identifyPokemonCardWithGemini(
      requestWithFile.file.buffer,
      requestWithFile.file.mimetype || "image/jpeg",
    );
    const results = await findCardsFromGeminiGuess(geminiGuess);

    res.json({
      ocrText: (geminiGuess.printedText || []).join("\n"),
      parsed: {
        name: geminiGuess.name || "",
        number: geminiGuess.number || "",
        setName: geminiGuess.setName || "",
        cardType: geminiGuess.cardType || "",
        confidence: geminiGuess.confidence || 0,
        reasoning: geminiGuess.reasoning || "",
      },
      results: results.map(result => ({ ...result, matchLevel: "gemini" })),
    });
  } catch (error: any) {
    console.error("Gemini identification error:", error.message);
    const missingKey = String(error?.message || "").includes("GEMINI_API_KEY");
    res.status(missingKey ? 503 : 500).json({
      error: missingKey
        ? "Gemini Vision is niet ingesteld. Voeg GEMINI_API_KEY toe aan .env en herstart de server."
        : "Gemini fotoherkenning mislukt.",
      detail: error?.response?.status ? `HTTP ${error.response.status}` : error?.message,
    });
  }
});

// Proxy Image (to handle any CORS or just consistency)
app.get("/api/card-image/:id", async (req, res) => {
    const { id } = req.params;
    if (id === "placeholder") {
        return res.redirect("https://assets.tcgdex.net/en/card-back.webp");
    }

    // TCGDex images are public
    const parts = id.split('-');
    if (parts.length < 2) {
        return res.redirect("https://assets.tcgdex.net/en/card-back.webp");
    }
    
    const set = parts[0];
    const localId = parts.slice(1).join('-');
    const imageUrl = `https://assets.tcgdex.net/en/${set}/${localId}/high.webp`;

    res.redirect(imageUrl);
});

async function startServer() {
  if (process.env.VITE_DEV_SERVER === "true") {
    const vite = await createViteServer({
      configLoader: "runner",
      server: { middlewareMode: true },
      appType: "spa",
    } as any);
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
