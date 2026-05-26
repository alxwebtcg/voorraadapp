export interface Card {
  id: string;
  name: string;
  year?: string;
  type?: string;
  setCode?: string;
  setName?: string;
  releaseName?: string;
  manufacturerName?: string;
  confidence?: number;
  detectionIndex?: number;
  matchLevel?: string;
  number?: string;
  marketValue?: number;
  image?: string;
}

export interface InventoryItem {
  key: string;
  cardId: string;
  name: string;
  year: string;
  number: string;
  setName: string;
  releaseName: string;
  manufacturerName: string;
  condition: string;
  location: string;
  purchasePrice: number;
  marketValue?: number;
  quantity: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
  image?: string;
}

export interface Sale {
  id: string;
  cardId?: string;
  name: string;
  year?: string;
  setName?: string;
  releaseName?: string;
  manufacturerName?: string;
  condition?: string;
  inventoryLocation?: string;
  saleLocation: string;
  type: "sold" | "trade";
  paymentMethod?: "pin" | "contant";
  quantity: number;
  amount: number;
  number?: string;
  purchasePrice: number;
  tradeReceived?: string;
  receivedCards?: any[];
  notes: string;
  soldAt: string;
  image?: string;
}

export type Page = "add" | "inventory" | "cash" | "trade" | "sold" | "analytics";

export const CONDITIONS = [
  "Near Mint",
  "Lightly Played",
  "Moderately Played",
  "Heavily Played",
  "Damaged",
  "Graded",
];
