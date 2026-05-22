import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number) {
  return new Intl.NumberFormat("nl-NL", {
    style: "currency",
    currency: "EUR",
  }).format(value);
}

export function formatDate(value: string | Date) {
  if (!value) return "";
  return new Intl.DateTimeFormat("nl-NL", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

export function getTimeInStock(createdAt: string) {
  if (!createdAt) return "";
  const start = new Date(createdAt).getTime();
  const now = new Date().getTime();
  const diffInMs = now - start;
  
  const diffInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));
  if (diffInDays === 0) {
    const diffInHours = Math.floor(diffInMs / (1000 * 60 * 60));
    if (diffInHours === 0) return "Zojuist toegevoegd";
    return `${diffInHours}u in voorraad`;
  }
  if (diffInDays === 1) return "1 dag in voorraad";
  return `${diffInDays} dagen in voorraad`;
}

export function normalizeSetName(setName: string, _cardName: string) {
  const normalizedSet = (setName || "").toLowerCase();

  if (!setName || 
      normalizedSet === "onbekende serie" || 
      normalizedSet === "onbekende set" || 
      normalizedSet === "checklist") {
    return "Onbekende Serie";
  }

  return setName;
}

export function handleCardSearch(name: string, set: string, number?: string) {
  const finalSet = normalizeSetName(set, name);
  const setCode = finalSet.match(/\(([A-Z0-9-]+)\)\s*$/)?.[1] || finalSet;
  const query = `${setCode} ${number || ""}`.trim();
  window.open(`https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${encodeURIComponent(query)}`, '_blank');
}

export function handleCardImageSearch(name: string, set: string, number?: string) {
  const finalSet = normalizeSetName(set, name);
  const query = `${name} ${finalSet} ${number || ""} pokemon tcg card image`.trim();
  window.open(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(query)}`, "_blank");
}

export function isPokemonPocketCard(card: { cardId?: string; id?: string; setName?: string; location?: string; image?: string }) {
  const id = (card.cardId || card.id || "").toLowerCase();
  const setName = (card.setName || "").toLowerCase();
  const location = (card.location || "").toLowerCase();
  const image = (card.image || "").toLowerCase();

  return (
    location.includes("pocket") ||
    image.includes("/tcgp/") ||
    /^a\d[a-z]?-/i.test(id) ||
    /^p-a-/i.test(id) ||
    setName.includes("genetic apex") ||
    setName.includes("mythical island") ||
    setName.includes("space-time sm") ||
    setName.includes("triumphant light") ||
    setName.includes("shining revelry") ||
    setName.includes("celestial guardians")
  );
}

export function imageFileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const maxSide = 900;
        const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          resolve(String(reader.result));
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.86));
      };
      image.onerror = () => resolve(String(reader.result));
      image.src = String(reader.result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
