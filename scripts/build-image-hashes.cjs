const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const db = JSON.parse(fs.readFileSync("data/local_cards.json", "utf8"));
const sourceRoot = path.resolve(path.dirname(db.source), "..");
const imageRoot = path.join(sourceRoot, "images");
const manualImageRoot = path.resolve("data/manual-images");
const outPath = "data/image_hashes.json";
const cards = db.cards.filter(card => card.filename);
const hashes = [];

function imageFileFor(card) {
  if (String(card.image || "").startsWith("/manual-images/")) {
    return path.join(manualImageRoot, path.basename(card.image));
  }

  return path.join(imageRoot, card.filename);
}

async function vectorFor(file) {
  const buffer = await sharp(file)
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

(async () => {
  const started = Date.now();

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const file = imageFileFor(card);
    if (!fs.existsSync(file)) continue;

    try {
      hashes.push({ id: card.id, v: await vectorFor(file) });
    } catch {
      // Skip unreadable source images.
    }

    if ((i + 1) % 1000 === 0) {
      console.log(`${i + 1}/${cards.length}`);
    }
  }

  fs.writeFileSync(outPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    imageRoot,
    count: hashes.length,
    hashes,
  }));

  console.log(`wrote ${hashes.length} hashes in ${Math.round((Date.now() - started) / 1000)}s`);
})();
