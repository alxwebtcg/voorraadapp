/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { 
  Table,
  LayoutGrid,
  List,
  Search, 
  Camera, 
  Package, 
  ShoppingCart, 
  Repeat, 
  History, 
  Plus, 
  Trash2, 
  Save, 
  Pencil,
  Download, 
  Upload,
  CreditCard,
  Banknote,
  ChevronRight,
  TrendingUp,
  MapPin,
  Clock,
  Box,
  BarChart3,
  PieChart as PieChartIcon,
  Image as ImageIcon,
  Moon,
  Sun
} from 'lucide-react';
import { motion } from 'motion/react';
import { createPortal } from 'react-dom';
import { 
    BarChart, 
    Bar, 
    XAxis, 
    YAxis, 
    CartesianGrid, 
    Tooltip, 
    Legend, 
    ResponsiveContainer, 
    LineChart, 
    Line,
    PieChart,
    Pie,
    Cell
} from 'recharts';
import { cn, formatCurrency, formatDate, getTimeInStock, normalizeSetName, handleCardSearch, handleCardImageSearch, imageFileToDataUrl, isPokemonPocketCard } from './lib/utils';
import { Card, InventoryItem, Sale, Page, CONDITIONS } from './types';

const STORAGE_KEY = "pokemon-card-inventory-v1";
const SALES_KEY = "pokemon-card-sales-v1";
const THEME_KEY = "pokemon-card-theme-v1";
const INITIAL_VISIBLE_RESULTS = 120;
const NAV_ITEMS: { id: Page; label: string; mobileLabel: string; icon: typeof Plus }[] = [
  { id: 'add', label: 'Toevoegen', mobileLabel: 'Nieuw', icon: Plus },
  { id: 'inventory', label: 'Voorraad', mobileLabel: 'Voorraad', icon: Box },
  { id: 'trade', label: 'Inkoop & Ruil', mobileLabel: 'In/Ruil', icon: Repeat },
  { id: 'sold', label: 'Verkocht', mobileLabel: 'Log', icon: History },
  { id: 'analytics', label: 'Analyses', mobileLabel: 'Analyse', icon: BarChart3 }
];
const MAIN_PAGES = NAV_ITEMS.map(item => item.id);

function getInitialPage(): Page {
  const page = new URLSearchParams(window.location.search).get("page") as Page | null;
  return page && MAIN_PAGES.includes(page) ? page : "add";
}

function createClientId(prefix = "id") {
  if (globalThis.crypto && "randomUUID" in globalThis.crypto) {
    return globalThis.crypto.randomUUID();
  }

  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

function getCardSetId(card: Card) {
  if (card.setCode) {
    return card.setCode;
  }

  if (card.id && card.id.includes("-")) {
    return card.id.split("-").slice(0, -1).join("-");
  }
  return card.setName || card.id || "UNKNOWN";
}

function normalizeSearchText(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/lv\.?\s*x/g, "lvx")
    .replace(/[·#()[\]{}'’"“”.,:;!?/\\_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function AnimatePresence({ children }: { children: ReactNode; mode?: string }) {
  return <>{children}</>;
}

type CardSet = {
  id: string;
  name: string;
  count: number;
};

type PurchaseDraftItem = Card & {
  purchaseId: string;
  quantity: number;
  condition: string;
  location: string;
  price: number;
  addedAt: string;
};

type TradeReceivedCard = Card & {
  condition: string;
  basePrice: number;
  purchasePercent: number;
  purchasePrice: number;
};

export default function App() {
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const photoCameraInputRef = useRef<HTMLInputElement | null>(null);
  const photoUploadInputRef = useRef<HTMLInputElement | null>(null);
  const searchRequestIdRef = useRef(0);
  const staticCardsRef = useRef<Card[] | null>(null);
  const staticSetsRef = useRef<CardSet[] | null>(null);
  // --- State ---
  const [activePage, setActivePage] = useState<Page>(() => getInitialPage());
  const [inventory, setInventory] = useState<InventoryItem[]>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  });
  const [sales, setSales] = useState<Sale[]>(() => {
    const saved = localStorage.getItem(SALES_KEY);
    return saved ? JSON.parse(saved) : [];
  });
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem(THEME_KEY) === "dark");

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Card[]>([]);
  const [visibleSearchCount, setVisibleSearchCount] = useState(INITIAL_VISIBLE_RESULTS);
  const [setQuery, setSetQuery] = useState('');
  const [setResults, setSetResults] = useState<CardSet[]>([]);
  const [selectedSet, setSelectedSet] = useState<CardSet | null>(null);
  const [setsLoading, setSetsLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('Klaar om voorraad te beheren.');
  const [addedToast, setAddedToast] = useState<{ name: string; quantity: number } | null>(null);
  
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [isPhotoRecognizerOpen, setIsPhotoRecognizerOpen] = useState(false);
  const [isSetSearchOpen, setIsSetSearchOpen] = useState(false);
  
  const [invFilter, setInvFilter] = useState('');
  const [invSort, setInvSort] = useState('updated');
  const [invSortDirection, setInvSortDirection] = useState<'asc' | 'desc'>('desc');
  const [saleFilter, setSaleFilter] = useState('');
  
  const [activeTradeItemKey, setActiveTradeItemKey] = useState<string | null>(null);
  const [activeCashItemKey, setActiveCashItemKey] = useState<string | null>(null);
  const [isManualEntry, setIsManualEntry] = useState(false);
  const [inventoryViewMode, setInventoryViewMode] = useState<'list' | 'grid' | 'table'>('list');
  const [editingSaleId, setEditingSaleId] = useState<string | null>(null);
  const [purchaseItems, setPurchaseItems] = useState<PurchaseDraftItem[]>([]);

  // --- Trade Logic ---
  const [tradeDetails, setTradeDetails] = useState({
    amount: 0,
    location: '',
    notes: '',
    paymentMethod: undefined as "pin" | "contant" | undefined,
    received: [] as TradeReceivedCard[]
  });

  const handleTradeSale = (key: string, details?: typeof tradeDetails) => {
    const item = inventory.find(i => i.key === key);
    if (!item) return;

    const currentDetails = details || tradeDetails;

    // Register sale for outgoing
    const sale: Sale = {
        id: createClientId("trade"),
        cardId: item.cardId,
        name: `Ruil: ${item.name}`,
        condition: item.condition,
        saleLocation: currentDetails.location,
        type: "trade",
        paymentMethod: currentDetails.paymentMethod,
        quantity: 1,
        amount: currentDetails.amount,
        number: item.number,
        purchasePrice: item.purchasePrice,
        tradeReceived: currentDetails.received.map(r => r.name).join(", "),
        receivedCards: currentDetails.received.map(card => ({
          id: card.id,
          name: card.name,
          setName: card.setName,
          number: card.number,
          condition: card.condition,
          basePrice: Number(card.basePrice) || 0,
          purchasePercent: Number(card.purchasePercent) || 0,
          purchasePrice: Number(card.purchasePrice) || 0,
        })),
        notes: currentDetails.notes,
        image: item.image,
        soldAt: new Date().toISOString()
    };

    setSales(prev => [sale, ...prev]);
    updateInventoryItem(key, { quantity: item.quantity - 1 });

    // Add received to inventory
    currentDetails.received.forEach(card => {
        addToInventory(card, {
            quantity: 1,
            condition: card.condition || 'Near Mint',
            location: currentDetails.location ? `Ruil via ${currentDetails.location}` : 'Ruil',
            price: Number(card.purchasePrice) || 0,
        });
    });

    setStatus("Ruil succesvol geregistreerd.");
    setActivePage('sold');
    setTradeDetails({ amount: 0, location: '', notes: '', paymentMethod: undefined, received: [] });
  };
  // --- Effects ---
  useEffect(() => {
    // One-time cleanup of Pokémon TCG Pocket data if it exists in inventory
    const hasPocketData = inventory.some(item => 
      item.location?.toLowerCase().includes("pocket") || 
      item.setName?.toLowerCase().includes("genetic apex") ||
      item.setName?.toLowerCase().includes("mythical island") ||
      item.cardId?.startsWith("a1-") ||
      item.cardId?.startsWith("a1a-")
    );

    if (hasPocketData) {
      setInventory(prev => prev.filter(item => 
        !item.location?.toLowerCase().includes("pocket") && 
        !item.setName?.toLowerCase().includes("genetic apex") &&
        !item.setName?.toLowerCase().includes("mythical island") &&
        !item.cardId?.startsWith("a1-") &&
        !item.cardId?.startsWith("a1a-")
      ));
      setStatus("Pokémon TCG Pocket data verwijderd.");
    }
  }, []);

  useEffect(() => {
    setInventory(prev => {
      const cleaned = prev.filter(item => !isPokemonPocketCard(item));
      const removedCount = prev.length - cleaned.length;
      if (removedCount > 0) {
        setStatus(`${removedCount} Pokemon TCG Pocket kaart${removedCount === 1 ? '' : 'en'} verwijderd.`);
      }
      return cleaned;
    });
  }, []);

  useEffect(() => {
    if (activePage === 'add') {
      setSearchQuery('');
    }
  }, [activePage]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(inventory));
  }, [inventory]);

  useEffect(() => {
    localStorage.setItem(SALES_KEY, JSON.stringify(sales));
  }, [sales]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem(THEME_KEY, darkMode ? "dark" : "light");
  }, [darkMode]);

  useEffect(() => {
    if (!addedToast) return;
    const timeoutId = window.setTimeout(() => setAddedToast(null), 2200);
    return () => window.clearTimeout(timeoutId);
  }, [addedToast]);

  useEffect(() => {
    let cancelled = false;

    const loadRequestedTestSeed = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.has("restoreTestBackup")) {
          const backupRaw = localStorage.getItem(`${STORAGE_KEY}-backup-before-test`);
          if (backupRaw) {
            const backup = JSON.parse(backupRaw);
            const restoredInventory = backup.inventory ? JSON.parse(backup.inventory) : [];
            const restoredSales = backup.sales ? JSON.parse(backup.sales) : [];
            setInventory(restoredInventory);
            setSales(restoredSales);
            setStatus(`Backup hersteld: ${restoredInventory.length} voorraadregels en ${restoredSales.length} transacties.`);
          } else {
            setStatus("Geen testbackup gevonden.");
          }
          window.history.replaceState({}, "", window.location.pathname);
          return;
        }

        const statusResp = await fetch("/api/test-seed-status");
        const seedStatus = await statusResp.json();
        const forceSeed = params.has("seedTestData");
        if ((!seedStatus.pending && !forceSeed) || cancelled) return;

        const dataResp = await fetch("/api/test-seed-data");
        const data = await dataResp.json();
        if (cancelled) return;

        const backup = {
          createdAt: new Date().toISOString(),
          inventory: localStorage.getItem(STORAGE_KEY),
          sales: localStorage.getItem(SALES_KEY),
        };
        localStorage.setItem(`${STORAGE_KEY}-backup-before-test`, JSON.stringify(backup));

        setInventory(data.inventory || []);
        setSales(data.sales || []);
        setActivePage("inventory");
        setStatus(`Testdata geladen: ${(data.inventory || []).length} voorraadregels en ${(data.sales || []).length} transacties.`);
        await fetch("/api/test-seed-consumed", { method: "POST" });
        window.history.replaceState({}, "", window.location.pathname);
      } catch {
        setStatus("Testdata laden mislukt.");
      }
    };

    loadRequestedTestSeed();
    return () => {
      cancelled = true;
    };
  }, []);

  // --- Handlers ---
  const loadStaticCardDatabase = async () => {
    if (staticCardsRef.current && staticSetsRef.current) {
      return { cards: staticCardsRef.current, sets: staticSetsRef.current };
    }

    const resp = await fetch("/data/local_cards.json");
    if (!resp.ok) throw new Error("Statische kaartdatabase niet gevonden.");

    const database = await resp.json();
    const cards = ((database.cards || []) as any[])
      .filter(card => !isPokemonPocketCard(card))
      .map(card => ({
        id: card.id,
        name: card.name,
        number: card.number || card.localId || "",
        setCode: card.setCode || "",
        image: card.image || null,
        setName: card.setName || "",
        releaseName: card.title || card.releaseName || "",
        sourceUrl: card.sourceUrl || "",
      } as Card));

    const setsById = new Map<string, CardSet>();
    for (const card of cards) {
      const id = getCardSetId(card);
      const name = card.setName || id;
      const existing = setsById.get(id) || { id, name, count: 0 };
      existing.count += 1;
      if (name.length > existing.name.length) existing.name = name;
      setsById.set(id, existing);
    }

    staticCardsRef.current = cards;
    staticSetsRef.current = [...setsById.values()].sort((a, b) => a.name.localeCompare(b.name));
    return { cards: staticCardsRef.current, sets: staticSetsRef.current };
  };

  const searchStaticCards = async (query: string) => {
    const { cards } = await loadStaticCardDatabase();
    const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean);

    return cards.filter(card => {
      const searchText = [
        card.name,
        card.releaseName,
        card.setName,
        card.setCode,
        card.id,
        card.number,
      ].filter(Boolean).map(value => normalizeSearchText(String(value))).join(" ");

      return terms.every(term => searchText.includes(term));
    });
  };

  const searchStaticSets = async (query: string) => {
    const { sets } = await loadStaticCardDatabase();
    const normalized = normalizeSearchText(query);
    return sets
      .filter(set => !normalized || normalizeSearchText(`${set.name} ${set.id}`).includes(normalized))
      .slice(0, 100);
  };

  const openStaticSet = async (set: CardSet) => {
    const { cards } = await loadStaticCardDatabase();
    return cards.filter(card => getCardSetId(card) === set.id);
  };

  const handleSearch = async (queryOverride?: string) => {
    const query = (queryOverride ?? searchQuery).trim();
    if (!query) return;

    const requestId = searchRequestIdRef.current + 1;
    searchRequestIdRef.current = requestId;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 9000);

    setLoading(true);
    setStatus(`Zoeken naar "${query}"...`);

    try {
      let results: Card[] = [];

      try {
        const resp = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (!resp.ok) throw new Error("API search failed");
        const data = await resp.json();
        results = (data.results || []).filter((card: Card) => !isPokemonPocketCard(card));
      } catch {
        results = await searchStaticCards(query);
      }

      if (searchRequestIdRef.current !== requestId) return;

      setSearchResults(results);
      setVisibleSearchCount(INITIAL_VISIBLE_RESULTS);
      setStatus(`${results.length} resultaten gevonden.`);
    } catch (err: any) {
      if (searchRequestIdRef.current !== requestId) return;
      setStatus(err?.name === "AbortError" ? "Zoeken duurde te lang. Probeer opnieuw of gebruik een specifiekere zoekterm." : "Netwerkfout bij zoeken.");
    } finally {
      window.clearTimeout(timeoutId);
      if (searchRequestIdRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  const handleSetSearch = async () => {
    setSetsLoading(true);
    setStatus(setQuery.trim() ? `Sets zoeken voor "${setQuery}"...` : "Sets laden...");

    try {
      let results: CardSet[] = [];

      try {
        const resp = await fetch(`/api/sets?q=${encodeURIComponent(setQuery)}`);
        if (!resp.ok) throw new Error("API sets failed");
        const data = await resp.json();
        results = data.results || [];
      } catch {
        results = await searchStaticSets(setQuery);
      }

      setSetResults(results);
      setStatus(`${results.length} sets gevonden.`);
    } catch {
      setStatus("Netwerkfout bij sets ophalen.");
    } finally {
      setSetsLoading(false);
    }
  };

  const handleOpenSet = async (set: CardSet) => {
    setSelectedSet(set);
    setLoading(true);
    setSearchResults([]);
    setVisibleSearchCount(INITIAL_VISIBLE_RESULTS);
    setStatus(`${set.name} openen...`);

    try {
      let results: Card[] = [];

      try {
        const resp = await fetch(`/api/sets/${encodeURIComponent(set.id)}/cards`);
        if (!resp.ok) throw new Error("API set failed");
        const data = await resp.json();
        results = (data.results || []).filter((card: Card) => !isPokemonPocketCard(card));
      } catch {
        results = await openStaticSet(set);
      }

      setSearchResults(results);
      setVisibleSearchCount(INITIAL_VISIBLE_RESULTS);
      setSearchQuery(set.name);
      setStatus(`${results.length} kaarten geladen uit ${set.name}.`);
    } catch {
      setStatus("Netwerkfout bij set openen.");
    } finally {
      setLoading(false);
    }
  };

  const handleIdentify = async (file: File) => {
    setLoading(true);
    setStatus("Foto wordt herkend met Gemini Vision...");
    setSearchResults([]);

    const formData = new FormData();
    formData.append("photo", file);

    try {
      const resp = await fetch("/api/identify", {
        method: "POST",
        body: formData,
      });
      const data = await resp.json();
      if (!resp.ok) {
        setStatus(data.error || "Gemini fotoherkenning mislukt.");
        return;
      }

      const searchText = [data.parsed?.name, data.parsed?.number].filter(Boolean).join(" ").trim();
      const results = (data.results || []).filter((card: Card) => !isPokemonPocketCard(card));
      setSearchQuery(searchText);
      setSearchResults(results);
      setVisibleSearchCount(INITIAL_VISIBLE_RESULTS);

      if (results.length > 0) {
        setStatus(`${results.length} kaarten gevonden via fotoherkenning.`);
      } else {
        setStatus(searchText ? `Geen kaarten gevonden voor "${searchText}".` : "Geen kaartnaam gevonden in de foto.");
      }
    } catch (err) {
      setStatus("Gemini fotoherkenning mislukt.");
    } finally {
      setLoading(false);
    }
  };

  const handlePhotoSelection = (file?: File) => {
    if (!file) return;
    setSelectedPhoto(file);
    setPhotoPreview(URL.createObjectURL(file));
    handleIdentify(file);
  };

  const addToInventory = (card: Card, details: { quantity: number; condition: string; location: string; price: number; marketValue?: number; notes?: string }) => {
    if (isPokemonPocketCard({ ...card, location: details.location })) {
      setStatus("Pokemon TCG Pocket kaarten worden overgeslagen.");
      return;
    }

    const key = `${card.id || card.name}|${details.condition}|${details.location}`.toLowerCase();
    
    setInventory(prev => {
      const existing = prev.find(item => item.key === key);
      if (existing) {
        return prev.map(item => item.key === key ? {
          ...item,
          quantity: item.quantity + details.quantity,
          purchasePrice: details.price || item.purchasePrice,
          marketValue: details.marketValue ?? item.marketValue,
          updatedAt: new Date().toISOString(),
          image: card.image || item.image
        } : item);
      }
      
      const newItem: InventoryItem = {
        key,
        cardId: card.id,
        name: card.name,
        year: card.year || '',
        number: card.number || '',
        setName: card.setName || '',
        releaseName: card.releaseName || '',
        manufacturerName: card.manufacturerName || '',
        condition: details.condition,
        location: details.location,
        purchasePrice: details.price,
        marketValue: details.marketValue,
        quantity: details.quantity,
        notes: details.notes || '',
        image: card.image,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      return [newItem, ...prev];
    });
    
    setStatus(`${details.quantity}x ${card.name} toegevoegd.`);
    setAddedToast({ name: card.name, quantity: details.quantity });
  };

  const addToPurchase = (card: Card) => {
    if (isPokemonPocketCard(card)) {
      setStatus("Pokemon TCG Pocket kaarten worden overgeslagen.");
      return;
    }

    const purchaseItem: PurchaseDraftItem = {
      ...card,
      purchaseId: createClientId("purchase"),
      quantity: 1,
      condition: "Near Mint",
      location: "",
      price: 0,
      addedAt: new Date().toISOString(),
    };

    setPurchaseItems(prev => [purchaseItem, ...prev]);
    setStatus(`${card.name} toegevoegd aan inkoop.`);
  };

  const updatePurchaseItem = (purchaseId: string, updates: Partial<PurchaseDraftItem>) => {
    setPurchaseItems(prev => prev.map(item => item.purchaseId === purchaseId ? { ...item, ...updates } : item));
  };

  const deletePurchaseItem = (purchaseId: string) => {
    setPurchaseItems(prev => prev.filter(item => item.purchaseId !== purchaseId));
  };

  const purchaseTotal = useMemo(() => {
    return purchaseItems.reduce((sum, item) => sum + (item.quantity * item.price), 0);
  }, [purchaseItems]);

  const commitPurchase = () => {
    if (purchaseItems.length === 0) return;

    const purchasedAt = new Date();
    const description = `Inkoop ${formatDate(purchasedAt)} ${purchasedAt.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}`;

    purchaseItems.forEach(item => {
      addToInventory(item, {
        quantity: Math.max(1, item.quantity || 1),
        condition: item.condition,
        location: item.location || "Inkoop",
        price: item.price || 0,
        notes: `${description}\nToegevoegd via inkooppagina.`,
      });
    });

    setPurchaseItems([]);
    setStatus(`${purchaseItems.length} kaarten toegevoegd aan voorraad vanuit ${description}.`);
    setActivePage("inventory");
  };

  const updateInventoryItem = (key: string, updates: Partial<InventoryItem>) => {
    setInventory(prev => {
      const updated = prev.map(item => item.key === key ? { ...item, ...updates, updatedAt: new Date().toISOString() } : item);
      return updated.filter(item => item.quantity > 0);
    });
  };

  const deleteInventoryItem = (key: string) => {
    if (confirm("Weet je zeker dat je dit wilt verwijderen?")) {
      setInventory(prev => prev.filter(item => item.key !== key));
      setStatus("Kaart verwijderd uit voorraad.");
    }
  };

  const handleMarketValue = async (item: InventoryItem) => {
    setLoading(true);
    setStatus(`Marktwaarde ophalen voor ${item.name}...`);

    try {
      const params = new URLSearchParams({
        name: item.name,
        setName: item.setName || "",
        number: item.number || "",
      });
      const resp = await fetch(`/api/market-value?${params.toString()}`);
      const data = await resp.json();

      if (!resp.ok) {
        setStatus(data.error || "Marktwaarde ophalen mislukt.");
        if (data.googleUrl) window.open(data.googleUrl, "_blank");
        return;
      }

      updateInventoryItem(item.key, { marketValue: data.marketValue });
      setStatus(`Marktwaarde: ${formatCurrency(data.marketValue)} via Cardmarket.`);
    } catch {
      setStatus("Netwerkfout bij marktwaarde ophalen.");
    } finally {
      setLoading(false);
    }
  };

  const handleCashSale = (key: string, details: { quantity: number; amount: number; location: string; notes: string; paymentMethod?: "pin" | "contant" }) => {
    const item = inventory.find(i => i.key === key);
    if (!item) return;

    if (details.quantity > item.quantity) {
        alert("Niet genoeg voorraad.");
        return;
    }

    const sale: Sale = {
      id: createClientId("sale"),
      cardId: item.cardId,
      name: item.name,
      year: item.year,
      setName: item.setName,
      releaseName: item.releaseName,
      manufacturerName: item.manufacturerName,
      condition: item.condition,
      inventoryLocation: item.location,
      saleLocation: details.location,
      type: "sold",
      paymentMethod: details.paymentMethod,
      quantity: details.quantity,
      amount: details.amount,
      number: item.number,
      purchasePrice: item.purchasePrice,
      notes: details.notes,
      image: item.image,
      soldAt: new Date().toISOString()
    };

    setSales(prev => [sale, ...prev]);
    updateInventoryItem(key, { quantity: item.quantity - details.quantity });
    setStatus(`${details.quantity}x ${item.name} verkocht.`);
    setActivePage('sold');
  };

  const updateSale = (id: string, updates: Partial<Sale>) => {
    setSales(prev => prev.map(sale => sale.id === id ? { ...sale, ...updates } : sale));
    setStatus("Transactie bijgewerkt.");
  };

  const deleteSale = (id: string) => {
    if (!confirm("Deze transactie wissen? Dit zet de kaart niet automatisch terug in voorraad.")) return;
    setSales(prev => prev.filter(sale => sale.id !== id));
    setEditingSaleId(current => current === id ? null : current);
    setStatus("Transactie gewist.");
  };

  const downloadTextFile = (filename: string, contents: string, type: string) => {
    const blob = new Blob([contents], { type });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const csvCell = (value: unknown) => {
    if (typeof value === "number") {
      return Number.isFinite(value) ? String(value).replace(".", ",") : "0";
    }

    const text = value === null || value === undefined ? "" : String(value);
    return `"${text.replace(/"/g, '""')}"`;
  };

  const csvNumber = (value: unknown) => {
    const number = Number(value || 0);
    return Number.isFinite(number) ? number : 0;
  };

  const formatTradeReceivedForExport = (sale: Sale) => {
    if (sale.type !== "trade") return "";
    if (Array.isArray(sale.receivedCards) && sale.receivedCards.length > 0) {
      return sale.receivedCards
        .map(card => `${card?.name || "Onbekende kaart"} (${formatCurrency(Number(card?.purchasePrice) || 0)})`)
        .join(", ");
    }
    return sale.tradeReceived || "";
  };

  const tradeReceivedPurchaseTotal = (sale: Sale) => {
    if (sale.type !== "trade" || !Array.isArray(sale.receivedCards)) return 0;
    return sale.receivedCards.reduce((sum, card) => sum + (Number(card?.purchasePrice) || 0), 0);
  };

  const totalSaleValue = (sale: Sale) => sale.amount + tradeReceivedPurchaseTotal(sale);

  const csvDate = (value: unknown) => {
    if (!value) return "";
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return String(value);
    const pad = (part: number) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  const excelXmlCell = (value: unknown) => {
    if (typeof value === "number") {
      return `<Cell><Data ss:Type="Number">${Number.isFinite(value) ? value : 0}</Data></Cell>`;
    }

    const text = value === null || value === undefined ? "" : String(value);
    const escaped = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
    return `<Cell><Data ss:Type="String">${escaped}</Data></Cell>`;
  };

  const excelSheetName = (name: string) => name.replace(/[\[\]:*?/\\]/g, " ").slice(0, 31);

  const makeExcelWorkbook = (sheets: { name: string; rows: unknown[][] }[]) => {
    const worksheets = sheets.map(sheet => `
      <Worksheet ss:Name="${excelSheetName(sheet.name)}">
        <Table>
          ${sheet.rows.map(row => `<Row>${row.map(excelXmlCell).join("")}</Row>`).join("")}
        </Table>
      </Worksheet>
    `).join("");

    return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook
  xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  ${worksheets}
</Workbook>`;
  };

  const makeExcelCsv = (rows: unknown[][]) => {
    const body = rows.map(row => row.map(csvCell).join(";")).join("\r\n");
    return `\uFEFFsep=;\r\n${body}\r\n`;
  };

  const inventoryCsvRows = (items = inventory) => [
    ["Naam", "Set", "Nummer", "Staat", "Aantal", "Inkoopprijs", "Totaal inkoop", "Marktwaarde", "Locatie", "Datum"],
    ...items.map(item => [
      item.name,
      item.setName,
      item.number,
      item.condition,
      item.quantity,
      csvNumber(item.purchasePrice),
      csvNumber(item.quantity * item.purchasePrice),
      item.marketValue === undefined ? "" : csvNumber(item.marketValue),
      item.location,
      csvDate(item.createdAt),
    ]),
  ];

  const salesCsvRows = (items = sales) => [
    ["Naam", "Set", "Nummer", "Staat", "Type", "Betaalmethode", "Aantal", "Verkoopbedrag", "Ruilwaarde", "Totaal verkoopwaarde", "Inkoopprijs", "Voorraadlocatie", "Verkooplocatie", "Ruil ontvangen", "Datum"],
    ...items.map(sale => [
      sale.name,
      sale.setName || "",
      sale.number || "",
      sale.condition || "",
      sale.type === "trade" ? "Ruil" : "Verkoop",
      sale.paymentMethod === "pin" ? "Pin" : sale.paymentMethod === "contant" ? "Contant" : "",
      sale.quantity,
      csvNumber(sale.amount),
      csvNumber(tradeReceivedPurchaseTotal(sale)),
      csvNumber(totalSaleValue(sale)),
      csvNumber(sale.purchasePrice),
      sale.inventoryLocation || "",
      sale.saleLocation || "",
      formatTradeReceivedForExport(sale),
      csvDate(sale.soldAt),
    ]),
  ];

  const backupCsvRows = () => [
    [
      "Regeltype",
      "Naam",
      "Set",
      "Nummer",
      "Staat",
      "Aantal",
      "Inkoopprijs",
      "Totaal inkoop",
      "Marktwaarde",
      "Voorraadlocatie",
      "Transactietype",
      "Betaalmethode",
      "Verkoopbedrag",
      "Ruilwaarde",
      "Totaal verkoopwaarde",
      "Verkooplocatie",
      "Ruil ontvangen",
      "Datum",
    ],
    ...inventory.map(item => [
      "Voorraad",
      item.name,
      item.setName,
      item.number,
      item.condition,
      item.quantity,
      csvNumber(item.purchasePrice),
      csvNumber(item.quantity * item.purchasePrice),
      item.marketValue === undefined ? "" : csvNumber(item.marketValue),
      item.location,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      csvDate(item.createdAt),
    ]),
    ...sales.map(sale => [
      "Transactie",
      sale.name,
      sale.setName || "",
      sale.number || "",
      sale.condition || "",
      sale.quantity,
      csvNumber(sale.purchasePrice),
      "",
      "",
      sale.inventoryLocation || "",
      sale.type === "trade" ? "Ruil" : "Verkoop",
      sale.paymentMethod === "pin" ? "Pin" : sale.paymentMethod === "contant" ? "Contant" : "",
      csvNumber(sale.amount),
      csvNumber(tradeReceivedPurchaseTotal(sale)),
      csvNumber(totalSaleValue(sale)),
      sale.saleLocation || "",
      formatTradeReceivedForExport(sale),
      csvDate(sale.soldAt),
    ]),
  ];

  const revenueCsvRows = () => {
    const totalRevenue = sales.reduce((sum, sale) => sum + totalSaleValue(sale), 0);
    const totalSoldQuantity = sales.reduce((sum, sale) => sum + sale.quantity, 0);
    const totalCost = sales.reduce((sum, sale) => sum + (sale.purchasePrice * sale.quantity), 0);
    const profit = totalRevenue - totalCost;
    const roi = totalCost > 0 ? (profit / totalCost) * 100 : 0;
    const byDate = sales.reduce<Record<string, { quantity: number; revenue: number; cost: number }>>((map, sale) => {
      const date = csvDate(sale.soldAt).slice(0, 10) || "Onbekend";
      if (!map[date]) map[date] = { quantity: 0, revenue: 0, cost: 0 };
      map[date].quantity += sale.quantity;
      map[date].revenue += totalSaleValue(sale);
      map[date].cost += sale.purchasePrice * sale.quantity;
      return map;
    }, {});

    return [
      ["Onderdeel", "Waarde"],
      ["Totale omzet", totalRevenue],
      ["Aantal verkocht/geruild", totalSoldQuantity],
      ["Inkoopwaarde verkocht", totalCost],
      ["Winst", profit],
      ["ROI %", Number(roi.toFixed(2))],
      [],
      ["Datum", "Aantal", "Omzet", "Inkoopwaarde", "Winst"],
      ...(Object.entries(byDate) as [string, { quantity: number; revenue: number; cost: number }][])
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([date, totals]) => [
          date,
          totals.quantity,
          totals.revenue,
          totals.cost,
          totals.revenue - totals.cost,
        ]),
    ];
  };

  const exportInventoryCsv = () => {
    downloadTextFile(
      `voorraad-excel-${new Date().toISOString().slice(0, 10)}.csv`,
      makeExcelCsv(inventoryCsvRows()),
      "text/csv;charset=utf-8"
    );
    setStatus(`Excel CSV gemaakt: ${inventory.length} voorraadregels.`);
  };

  const exportReadableBackupCsv = () => {
    downloadTextFile(
      `alx-tcg-excel-backup-${new Date().toISOString().slice(0, 10)}.csv`,
      makeExcelCsv(backupCsvRows()),
      "text/csv;charset=utf-8"
    );
  };

  const exportBackupWorkbook = () => {
    downloadTextFile(
      `alx-tcg-excel-backup-${new Date().toISOString().slice(0, 10)}.xls`,
      makeExcelWorkbook([
        { name: "Voorraad", rows: inventoryCsvRows() },
        { name: "Verkoop", rows: salesCsvRows() },
        { name: "Omzet Winst", rows: revenueCsvRows() },
      ]),
      "application/vnd.ms-excel;charset=utf-8"
    );
  };

  const exportBackup = () => {
    const backup = {
      app: "ALX TCG",
      version: 1,
      exportedAt: new Date().toISOString(),
      inventory,
      sales,
    };
    downloadTextFile(
      `alx-tcg-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(backup, null, 2),
      "application/json"
    );
    exportReadableBackupCsv();
    exportBackupWorkbook();
    setStatus(`Backup gemaakt: app-herstelbestand plus nette Excel bestanden.`);
  };

  const parseCsv = (text: string) => {
    const cleanText = text.replace(/^\uFEFF/, "");
    const rawLines = cleanText.split(/\r?\n/).filter(line => line.trim());
    const lines = rawLines[0]?.toLowerCase().startsWith("sep=") ? rawLines.slice(1) : rawLines;
    const delimiter = lines[0]?.includes(";") ? ";" : ",";

    return lines.map(line => {
      const cells: string[] = [];
      let current = "";
      let quoted = false;

      for (let index = 0; index < line.length; index++) {
        const char = line[index];
        const next = line[index + 1];

        if (char === '"' && quoted && next === '"') {
          current += '"';
          index++;
        } else if (char === '"') {
          quoted = !quoted;
        } else if (char === delimiter && !quoted) {
          cells.push(current);
          current = "";
        } else {
          current += char;
        }
      }

      cells.push(current);
      return cells.map(cell => cell.trim());
    });
  };

  const importInventoryCsv = async (file?: File) => {
    if (!file) return;

    try {
      const rows = parseCsv(await file.text());
      const headerIndex = rows.findIndex(row => row.some(cell => cell.toLowerCase() === "naam"));
      if (headerIndex < 0) throw new Error("Geen kopregel gevonden.");

      const headers = rows[headerIndex].map(header => header.toLowerCase());
      const indexOf = (...names: string[]) => names.map(name => headers.indexOf(name)).find(index => index >= 0) ?? -1;
      const nameIndex = indexOf("naam");
      const setIndex = indexOf("set");
      const numberIndex = indexOf("nummer");
      const conditionIndex = indexOf("staat", "condition");
      const quantityIndex = indexOf("aantal");
      const priceIndex = indexOf("inkoopprijs", "prijs");
      const locationIndex = indexOf("locatie");
      const notesIndex = indexOf("notities", "notes");
      const imageIndex = indexOf("afbeelding", "image");

      const imported = rows.slice(headerIndex + 1)
        .filter(row => row[nameIndex])
        .map(row => {
          const name = row[nameIndex] || "Onbekende kaart";
          const setName = setIndex >= 0 ? row[setIndex] || "" : "";
          const number = numberIndex >= 0 ? row[numberIndex] || "" : "";
          const condition = conditionIndex >= 0 ? row[conditionIndex] || "Near Mint" : "Near Mint";
          const location = locationIndex >= 0 ? row[locationIndex] || "" : "";
          const quantity = Math.max(1, Number.parseInt(quantityIndex >= 0 ? row[quantityIndex] : "1", 10) || 1);
          const purchasePrice = Number.parseFloat((priceIndex >= 0 ? row[priceIndex] : "0").replace(",", ".")) || 0;
          const image = imageIndex >= 0 ? row[imageIndex] || "" : "";
          const now = new Date().toISOString();

          return {
            key: `${name}|${condition}|${location}|${createClientId("csv")}`.toLowerCase(),
            cardId: `csv-${createClientId("card")}`,
            name,
            year: "",
            number,
            setName,
            releaseName: setName,
            manufacturerName: "",
            condition,
            location,
            purchasePrice,
            quantity,
            notes: notesIndex >= 0 ? row[notesIndex] || "" : "",
            createdAt: now,
            updatedAt: now,
            image,
          } satisfies InventoryItem;
        });

      if (!imported.length) throw new Error("Geen kaarten gevonden.");
      if (!confirm(`${imported.length} voorraadregels importeren uit CSV? Dit voegt ze toe aan je bestaande voorraad.`)) return;

      setInventory(prev => [...imported, ...prev]);
      setActivePage("inventory");
      setStatus(`CSV geimporteerd: ${imported.length} voorraadregels toegevoegd.`);
    } catch (error) {
      console.error("CSV import failed", error);
      alert("CSV importeren mislukt. Gebruik bij voorkeur een CSV die door deze app is geexporteerd.");
    } finally {
      if (csvInputRef.current) csvInputRef.current.value = "";
    }
  };

  const importBackup = async (file?: File) => {
    if (!file) return;

    try {
      const backup = JSON.parse(await file.text());
      const nextInventory = Array.isArray(backup.inventory) ? backup.inventory : null;
      const nextSales = Array.isArray(backup.sales) ? backup.sales : null;

      if (!nextInventory || !nextSales) {
        throw new Error("Ongeldig backupbestand.");
      }

      if (!confirm(`Backup importeren?\n\nDit vervangt je huidige voorraad (${inventory.length}) en transacties (${sales.length}).`)) {
        return;
      }

      setInventory(nextInventory);
      setSales(nextSales);
      setEditingSaleId(null);
      setActivePage("inventory");
      setStatus(`Backup geïmporteerd: ${nextInventory.length} voorraadregels en ${nextSales.length} transacties.`);
    } catch (error) {
      console.error("Backup import failed", error);
      alert("Backup importeren mislukt. Controleer of dit een ALX TCG backupbestand is.");
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = "";
    }
  };

  // --- Computed Stats ---
  const stats = useMemo(() => {
    const totalQuantity = inventory.reduce((sum, item) => sum + item.quantity, 0);
    const totalValue = inventory.reduce((sum, item) => sum + (item.quantity * item.purchasePrice), 0);
    const totalSold = sales.reduce((sum, sale) => sum + sale.amount, 0);
    const threeMonthsAgo = new Date();
    threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
    const slowStock = inventory.filter(item => new Date(item.createdAt) < threeMonthsAgo).length;
    const locations = new Set(inventory.map(item => item.location).filter(Boolean)).size;
    
    return { 
        totalQuantity, 
        uniqueCount: inventory.length, 
        totalValue, 
        totalSold, 
        slowStock, 
        locations 
    };
  }, [inventory, sales]);

  const filteredInventory = useMemo(() => {
    return inventory
      .filter(item => {
        const searchStr = `${item.name} ${item.setName} ${item.location} ${item.condition}`.toLowerCase();
        return searchStr.includes(invFilter.toLowerCase());
      })
      .sort((a, b) => {
        let result = 0;
        if (invSort === 'name') result = a.name.localeCompare(b.name);
        else if (invSort === 'quantity') result = a.quantity - b.quantity;
        else if (invSort === 'value') result = (a.quantity * a.purchasePrice) - (b.quantity * b.purchasePrice);
        else result = new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();

        return invSortDirection === 'asc' ? result : -result;
      });
  }, [inventory, invFilter, invSort, invSortDirection]);

  const filteredSales = useMemo(() => {
    const query = saleFilter.trim().toLowerCase();
    if (!query) return sales;

    return sales.filter(sale => {
      const searchText = [
        sale.name,
        sale.setName,
        sale.releaseName,
        sale.number,
        sale.condition,
        sale.saleLocation,
        sale.inventoryLocation,
        sale.type === "trade" ? "ruil trade" : "cash verkocht verkoop",
        sale.paymentMethod === "pin" ? "pin" : sale.paymentMethod === "contant" ? "contant" : "",
        sale.tradeReceived,
        sale.notes,
        formatDate(sale.soldAt),
      ].filter(Boolean).join(" ").toLowerCase();

      return searchText.includes(query);
    });
  }, [sales, saleFilter]);

  const visibleSearchResults = useMemo(() => {
    return searchResults.slice(0, visibleSearchCount);
  }, [searchResults, visibleSearchCount]);

  // --- Render Helpers ---
  return (
    <div className={cn("flex h-dvh min-h-screen bg-zinc-50 text-zinc-900 overflow-hidden font-sans supports-[height:100dvh]:h-dvh", darkMode && "app-dark")}>
      <input
        ref={backupInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={event => importBackup(event.target.files?.[0])}
      />
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={event => importInventoryCsv(event.target.files?.[0])}
      />
      {/* --- Sidebar --- */}
      <aside className="hidden lg:flex w-64 border-r border-zinc-200 bg-white flex-col shrink-0">
        <div className="p-8 flex items-center gap-3">
          <img src="/icons/icon.svg" alt="ALX TCG" className="w-10 h-10 object-contain" />
          <span className="font-semibold tracking-tight text-lg text-zinc-900">ALX TCG</span>
        </div>

        <nav className="flex-1 px-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map(item => (
            <button
              key={item.id}
              onClick={() => setActivePage(item.id)}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-3 rounded-xl font-medium transition-all group",
                activePage === item.id 
                  ? "bg-zinc-100 text-zinc-900" 
                  : "text-zinc-400 hover:text-zinc-600 hover:bg-zinc-50"
              )}
            >
              <span className="relative">
                <item.icon 
                  size={20} 
                  className={cn("transition-opacity", activePage === item.id ? "opacity-100" : "opacity-70 group-hover:opacity-100")} 
                  strokeWidth={2.5} 
                />
                {item.id === 'trade' && purchaseItems.length > 0 && (
                  <span className="absolute -right-2 -top-2 min-w-4 h-4 px-1 rounded-full bg-emerald-600 text-white text-[9px] font-black flex items-center justify-center">
                    {purchaseItems.length}
                  </span>
                )}
              </span>
              <span className="flex-1 text-left">{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="p-6 border-t border-zinc-100 space-y-3">
            <div className="bg-zinc-900 rounded-2xl p-4 text-white shadow-xl shadow-zinc-900/20">
                <p className="text-[10px] font-black uppercase tracking-widest text-white/50 mb-1">Inkoopwaarde</p>
                <p className="text-lg font-black">{formatCurrency(stats.totalValue)}</p>
            </div>
            <div className="bg-emerald-600 rounded-2xl p-4 text-white shadow-xl shadow-emerald-900/20">
                <p className="text-[10px] font-black uppercase tracking-widest text-white/50 mb-1">Verkoopwaarde</p>
                <p className="text-lg font-black">{formatCurrency(stats.totalSold)}</p>
            </div>
        </div>
      </aside>

      {/* --- Main Content --- */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        <header className="min-h-16 lg:h-20 flex items-center justify-between gap-3 px-4 pt-[env(safe-area-inset-top)] lg:px-10 border-b border-zinc-200 bg-white/80 backdrop-blur-md sticky top-0 z-10 shrink-0">
          <div className="min-w-0 py-3 lg:py-0">
            <div className="flex items-center gap-2 lg:hidden mb-1">
              <img src="/icons/icon.svg" alt="ALX TCG" className="w-7 h-7 object-contain" />
              <span className="text-xs font-black uppercase tracking-widest text-zinc-400">ALX TCG</span>
            </div>
            <h1 className="text-lg lg:text-xl font-medium truncate">
              {activePage === 'add' && ""}
              {activePage === 'inventory' && "Collectie Overzicht"}
              {activePage === 'trade' && "Inkoop & Ruil"}
              {activePage === 'sold' && "Verkoop Historie"}
              {activePage === 'cash' && "Cash Verkoop"}
              {activePage === 'analytics' && "Business Analytics"}
            </h1>
          </div>
          <div className="flex items-center gap-2 lg:gap-4 min-w-0">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-zinc-100 rounded-full min-w-0 max-w-[46vw] lg:max-w-none">
              <div className={cn("w-2 h-2 rounded-full", loading ? "bg-zinc-900 animate-pulse" : "bg-emerald-500")} />
              <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider truncate">{status}</span>
            </div>
            <div className="hidden lg:block h-6 w-px bg-zinc-200 mx-2"></div>
            <p className="hidden lg:block text-sm text-zinc-500 font-medium">{formatDate(new Date())}</p>
            <button
              type="button"
              onClick={() => setDarkMode(mode => !mode)}
              className="h-10 w-10 rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 flex items-center justify-center transition-all shrink-0"
              title={darkMode ? "Lightmode" : "Darkmode"}
              aria-label={darkMode ? "Lightmode inschakelen" : "Darkmode inschakelen"}
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:p-6 lg:p-10 lg:pb-10 space-y-6 lg:space-y-10 custom-scrollbar overscroll-contain">
          <div className="sm:hidden flex items-center gap-2 px-3 py-2 bg-white border border-zinc-200 rounded-2xl shadow-sm">
            <div className={cn("w-2 h-2 rounded-full shrink-0", loading ? "bg-zinc-900 animate-pulse" : "bg-emerald-500")} />
            <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider truncate">{status}</span>
          </div>

          {/* --- Stats Section --- */}
          {activePage === 'analytics' && (
            <section className="grid grid-cols-2 md:grid-cols-4 gap-3 lg:gap-6">
                {[
                  { label: 'Totaal Kaarten', value: stats.totalQuantity, icon: Package, color: 'text-zinc-900', bg: 'bg-white' },
                  { label: 'Omzet', value: formatCurrency(stats.totalSold), icon: TrendingUp, color: 'text-emerald-600', bg: 'bg-emerald-50/50 border-emerald-100' },
                  { label: 'Slow Stock', value: stats.slowStock, icon: Clock, color: 'text-amber-600', bg: 'bg-white' },
                  { label: 'Locaties', value: stats.locations, icon: MapPin, color: 'text-zinc-900', bg: 'bg-white' }
                ].map((stat, i) => (
                  <motion.div 
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.1 }}
                    key={stat.label} 
                    className={cn(
                        "p-4 lg:p-6 rounded-2xl lg:rounded-3xl border border-zinc-200 shadow-sm flex flex-col justify-between h-28 lg:h-32",
                        stat.bg
                    )}
                  >
                    <div className="flex items-center justify-between mb-2">
                        <stat.icon className={cn("w-4 h-4", stat.color)} strokeWidth={2.5} />
                        <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-widest">{stat.label}</span>
                    </div>
                    <p className="text-xl lg:text-2xl font-light text-zinc-900 truncate">{stat.value}</p>
                  </motion.div>
                ))}
            </section>
          )}

          <AnimatePresence mode="wait">
            {activePage === 'add' && (
              <motion.div 
                key="add"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="space-y-10"
              >
                {isManualEntry ? (
                  <ManualAddView 
                    onAdd={(card, details) => {
                      addToInventory(card, details);
                      setIsManualEntry(false);
                    }}
                    onCancel={() => setIsManualEntry(false)}
                  />
                ) : (
                  <>
                <section className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <h2 className="text-sm font-semibold uppercase tracking-widest text-zinc-400">Scanner & Zoekmachine</h2>
                        <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setIsPhotoRecognizerOpen(open => !open)}
                              className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1.5"
                            >
                                <Camera size={14} /> Gemini Fotoherkenning
                            </button>
                            <button 
                              onClick={() => setIsManualEntry(true)}
                              className="text-xs font-bold text-zinc-900 hover:underline flex items-center gap-1.5"
                            >
                                <Plus size={14} /> Handmatige Invoer
                            </button>
                        </div>
                    </div>
                    {isPhotoRecognizerOpen && (
                        <div 
                            className={cn(
                                "relative min-h-36 border-2 border-dashed rounded-3xl flex items-center justify-center transition-all bg-white p-4",
                                photoPreview ? "border-emerald-500 bg-emerald-50/10" : "border-zinc-200 hover:border-zinc-900 hover:bg-zinc-50"
                            )}
                        >
                            <input 
                              ref={photoCameraInputRef}
                              type="file" 
                              accept="image/*"
                              capture="environment"
                              onChange={e => handlePhotoSelection(e.target.files?.[0])}
                              className="hidden" 
                            />
                            <input 
                              ref={photoUploadInputRef}
                              type="file" 
                              accept="image/*"
                              onChange={e => handlePhotoSelection(e.target.files?.[0])}
                              className="hidden" 
                            />
                            <div className="flex flex-col items-center gap-3 px-4 text-center">
                                <Camera className={cn("w-6 h-6 transition-colors", photoPreview ? "text-emerald-500" : "text-zinc-400")} strokeWidth={2.5} />
                                <p className={cn("text-sm font-medium", photoPreview ? "text-emerald-600" : "text-zinc-500")}>
                                    {photoPreview ? "Gemini herkent kaart..." : "Kies hoe je een kaart wilt herkennen"}
                                </p>
                                <div className="flex flex-wrap justify-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => photoCameraInputRef.current?.click()}
                                      className="h-10 px-4 rounded-xl bg-zinc-900 text-white text-sm font-bold flex items-center gap-2"
                                    >
                                        <Camera size={16} /> Foto maken
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => photoUploadInputRef.current?.click()}
                                      className="h-10 px-4 rounded-xl bg-white border border-zinc-200 text-zinc-700 text-sm font-bold flex items-center gap-2 hover:bg-zinc-50"
                                    >
                                        <Upload size={16} /> Afbeelding uploaden
                                    </button>
                                </div>
                            </div>
                            {photoPreview && (
                                <div className="absolute right-4 w-20 h-24 rounded-xl overflow-hidden border border-emerald-500/20 shadow-md">
                                    <img src={photoPreview} className="w-full h-full object-cover" />
                                </div>
                            )}
                        </div>
                    )}
                    <div className="bg-white border border-zinc-200 rounded-3xl lg:rounded-[2rem] p-4 lg:p-8 shadow-sm">
                        <div className="grid md:grid-cols-2 gap-6 lg:gap-10">
                            <div className="space-y-4">
                                <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider block">Zoeken</label>
                                <div className="relative">
                                    <input 
                                      type="text" 
                                      name="card-search"
                                      autoComplete="off"
                                      autoCorrect="off"
                                      spellCheck={false}
                                      value={searchQuery}
                                      onChange={e => setSearchQuery(e.target.value)}
                                      onKeyDown={e => e.key === 'Enter' && handleSearch()}
                                      placeholder="Naam, set of nummer..."
                                      className="w-full h-14 pl-12 pr-12 bg-zinc-50 border border-zinc-200 rounded-2xl font-medium focus:ring-4 focus:ring-zinc-900/5 focus:border-zinc-900 transition-all outline-none"
                                    />
                                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
                                    {searchQuery && (
                                        <button 
                                            onClick={() => setSearchQuery('')}
                                            className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-900 transition-colors"
                                            title="Wis zoekopdracht"
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {['Charizard', 'Pikachu', 'Umbreon', 'Lugia'].map(q => (
                                        <button 
                                          key={q} 
                                          onClick={() => { setSearchQuery(q); handleSearch(q); }}
                                          className="px-4 py-1.5 bg-white text-zinc-500 rounded-full text-xs font-semibold hover:text-zinc-900 hover:border-zinc-900 border border-zinc-200 transition-all"
                                        >
                                            {q}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-3">
                                <button
                                  type="button"
                                  onClick={() => setIsSetSearchOpen(open => !open)}
                                  aria-expanded={isSetSearchOpen}
                                  className={cn(
                                    "w-full h-14 px-4 rounded-2xl border flex items-center justify-between gap-3 transition-all",
                                    isSetSearchOpen || selectedSet || setResults.length > 0
                                      ? "bg-zinc-900 text-white border-zinc-900 shadow-lg shadow-zinc-900/10"
                                      : "bg-zinc-50 text-zinc-700 border-zinc-200 hover:border-zinc-900"
                                  )}
                                >
                                    <span className="flex items-center gap-3 min-w-0">
                                        <Package size={18} strokeWidth={2.5} className={(selectedSet || setResults.length > 0) && !isSetSearchOpen ? "text-emerald-300" : ""} />
                                        <span className="min-w-0 text-left">
                                            <span className="block text-xs font-black uppercase tracking-widest">Zoeken op set</span>
                                            <span className={cn("block text-[11px] font-semibold truncate", isSetSearchOpen || selectedSet || setResults.length > 0 ? "text-white/65" : "text-zinc-400")}>
                                                {selectedSet ? `${selectedSet.name} · ${selectedSet.count} kaarten` : "Tik om hele sets te zoeken"}
                                            </span>
                                        </span>
                                    </span>
                                    <ChevronRight className={cn("shrink-0 transition-transform", isSetSearchOpen && "rotate-90")} size={18} />
                                </button>

                                {isSetSearchOpen && (
                                    <div className="bg-zinc-50 border border-zinc-200 rounded-3xl p-4 space-y-4">
                                        <div className="flex flex-col gap-3">
                                            <div className="relative flex-1">
                                                <input
                                                  type="text"
                                                  value={setQuery}
                                                  onChange={e => setSetQuery(e.target.value)}
                                                  onFocus={() => setResults.length === 0 && handleSetSearch()}
                                                  onKeyDown={e => e.key === 'Enter' && handleSetSearch()}
                                                  placeholder="Zoek set..."
                                                  className="w-full h-12 pl-11 pr-4 bg-white border border-zinc-200 rounded-2xl font-medium focus:ring-4 focus:ring-zinc-900/5 focus:border-zinc-900 transition-all outline-none"
                                                />
                                                <Package className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={17} />
                                            </div>
                                            <button
                                              onClick={handleSetSearch}
                                              disabled={setsLoading}
                                              className="h-12 px-6 bg-zinc-900 text-white rounded-2xl font-bold text-sm hover:bg-zinc-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2 shrink-0"
                                            >
                                                <Search size={16} /> Sets zoeken
                                            </button>
                                        </div>

                                        {setResults.length > 0 && (
                                            <div className="grid gap-2 max-h-64 overflow-y-auto pr-1">
                                                {setResults.map(set => (
                                                    <button
                                                      key={set.id}
                                                      onClick={() => handleOpenSet(set)}
                                                      className={cn(
                                                        "text-left border rounded-2xl p-3 transition-all hover:border-zinc-900 hover:bg-white",
                                                        selectedSet?.id === set.id ? "border-zinc-900 bg-white" : "border-zinc-200 bg-white"
                                                      )}
                                                    >
                                                        <div className="flex items-center justify-between gap-3">
                                                            <div className="min-w-0">
                                                                <p className="font-bold text-sm text-zinc-900 truncate">{set.name}</p>
                                                                <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">{set.id}</p>
                                                            </div>
                                                            <span className="shrink-0 text-xs font-bold text-zinc-500 bg-zinc-100 px-2.5 py-1 rounded-full">{set.count}</span>
                                                        </div>
                                                    </button>
                                                ))}
                                            </div>
                                        )}

                                        {setsLoading && (
                                            <div className="py-4 flex justify-center">
                                                <div className="w-7 h-7 border-4 border-zinc-200 border-t-zinc-900 rounded-full animate-spin"></div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </section>

                <section className="hidden">
                    <div>
                        <div className="w-full">
                            <button
                              type="button"
                              onClick={() => setIsSetSearchOpen(open => !open)}
                              aria-expanded={isSetSearchOpen}
                              className={cn(
                                "w-full min-h-14 px-4 rounded-2xl border flex items-center justify-between gap-3 transition-all shadow-sm",
                                isSetSearchOpen || selectedSet || setResults.length > 0
                                  ? "bg-zinc-900 text-white border-zinc-900 shadow-lg shadow-zinc-900/10"
                                  : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-900"
                              )}
                            >
                                <span className="flex items-center gap-3 min-w-0">
                                    <Package size={18} strokeWidth={2.5} className={(selectedSet || setResults.length > 0) && !isSetSearchOpen ? "text-emerald-300" : ""} />
                                    <span className="min-w-0 text-left">
                                        <span className="block text-xs font-black uppercase tracking-widest">Zoeken op set</span>
                                        <span className={cn("block text-[11px] font-semibold truncate", isSetSearchOpen || selectedSet || setResults.length > 0 ? "text-white/65" : "text-zinc-400")}>
                                            {selectedSet ? `${selectedSet.name} · ${selectedSet.count} kaarten` : "Tik om hele sets te zoeken"}
                                        </span>
                                    </span>
                                </span>
                                <ChevronRight className={cn("shrink-0 transition-transform", isSetSearchOpen && "rotate-90")} size={18} />
                            </button>
                            {selectedSet && (
                                <p className="text-xs text-zinc-500 font-medium mt-1">{selectedSet.name} · {selectedSet.count} kaarten</p>
                            )}
                        </div>
                    </div>
                    <div className={cn("bg-white border border-zinc-200 rounded-3xl lg:rounded-[2rem] p-4 lg:p-6 shadow-sm space-y-5", !isSetSearchOpen && "hidden")}>
                        <div className="flex flex-col md:flex-row gap-3">
                            <div className="relative flex-1">
                                <input
                                  type="text"
                                  value={setQuery}
                                  onChange={e => setSetQuery(e.target.value)}
                                  onFocus={() => setResults.length === 0 && handleSetSearch()}
                                  onKeyDown={e => e.key === 'Enter' && handleSetSearch()}
                                  placeholder="Zoek set, bijv. DP Black Star Promos..."
                                  className="w-full h-12 pl-11 pr-4 bg-zinc-50 border border-zinc-200 rounded-2xl font-medium focus:ring-4 focus:ring-zinc-900/5 focus:border-zinc-900 transition-all outline-none"
                                />
                                <Package className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={17} />
                            </div>
                            <button
                              onClick={handleSetSearch}
                              disabled={setsLoading}
                              className="h-12 px-6 bg-zinc-900 text-white rounded-2xl font-bold text-sm hover:bg-zinc-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2 shrink-0"
                            >
                                <Search size={16} /> Sets zoeken
                            </button>
                        </div>

                        {setResults.length > 0 && (
                            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-72 overflow-y-auto pr-1">
                                {setResults.map(set => (
                                    <button
                                      key={set.id}
                                      onClick={() => handleOpenSet(set)}
                                      className={cn(
                                        "text-left border rounded-2xl p-4 transition-all hover:border-zinc-900 hover:bg-zinc-50",
                                        selectedSet?.id === set.id ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 bg-white"
                                      )}
                                    >
                                        <div className="flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className="font-bold text-sm text-zinc-900 truncate">{set.name}</p>
                                                <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">{set.id}</p>
                                            </div>
                                            <span className="shrink-0 text-xs font-bold text-zinc-500 bg-zinc-100 px-2.5 py-1 rounded-full">{set.count}</span>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )}

                        {setsLoading && (
                            <div className="py-6 flex justify-center">
                                <div className="w-7 h-7 border-4 border-zinc-200 border-t-zinc-900 rounded-full animate-spin"></div>
                            </div>
                        )}
                    </div>
                </section>

                <section className="space-y-6">
                    <div className="flex items-end justify-between">
                        <h2 className="text-sm font-semibold uppercase tracking-widest text-zinc-400">
                            {selectedSet ? selectedSet.name : "Resultaten"}
                        </h2>
                        <span className="text-xs text-zinc-400 font-medium">
                            {searchResults.length > visibleSearchResults.length
                              ? `${visibleSearchResults.length} van ${searchResults.length} zichtbaar`
                              : selectedSet ? `${searchResults.length} kaarten in set` : "Lokale kaartdatabase"}
                        </span>
                    </div>
                    <div className="grid grid-cols-3 md:grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-8">
                        {visibleSearchResults.map((card, i) => (
                           <CardResult key={`${card.id}-${i}`} card={card} onAdd={addToInventory} onPurchase={addToPurchase} />
                        ))}
                        {searchResults.length === 0 && !loading && (
                            <div className="col-span-full py-24 flex flex-col items-center text-zinc-300">
                                <ImageIcon size={64} strokeWidth={1} className="mb-4 opacity-50" />
                                <p className="font-medium text-lg italic mb-6">Geen kaarten om te laden...</p>
                                <button 
                                  onClick={() => setIsManualEntry(true)}
                                  className="px-6 py-2 border border-zinc-200 text-zinc-900 rounded-xl font-bold text-sm hover:bg-zinc-50 transition-all"
                                >
                                    Handmatig kaart toevoegen
                                </button>
                            </div>
                        )}
                        {loading && (
                            <div className="col-span-full py-24 flex justify-center">
                                <div className="w-10 h-10 border-4 border-zinc-200 border-t-zinc-900 rounded-full animate-spin"></div>
                            </div>
                        )}
                    </div>
                    {searchResults.length > visibleSearchResults.length && (
                        <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() => setVisibleSearchCount(count => count + INITIAL_VISIBLE_RESULTS)}
                              className="h-12 px-6 rounded-xl bg-zinc-900 text-white font-bold text-sm hover:bg-zinc-800 transition-colors"
                            >
                                Meer tonen ({searchResults.length - visibleSearchResults.length} over)
                            </button>
                        </div>
                    )}
                </section>
                  </>
                )}
              </motion.div>
            )}

            {activePage === 'inventory' && (
              <motion.div 
                key="inventory"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="space-y-10"
              >
                <section className="space-y-6">
                    <div className="flex flex-col md:flex-row gap-4 lg:gap-6 items-stretch md:items-end justify-between bg-white px-4 py-4 lg:px-8 lg:py-6 rounded-3xl lg:rounded-[2rem] border border-zinc-200 shadow-sm">
                        <div className="w-full md:w-2/3 grid grid-cols-1 sm:grid-cols-3 gap-3 lg:gap-4">
                            <div className="flex-1 relative">
                                <input 
                                type="text" 
                                value={invFilter}
                                onChange={e => setInvFilter(e.target.value)}
                                placeholder="Zoek in collectie..."
                                className="w-full h-12 pl-10 pr-4 bg-zinc-50 border border-zinc-200 rounded-xl font-medium outline-none transition-all focus:border-zinc-900"
                                />
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
                            </div>
                            <select 
                              value={invSort}
                              onChange={e => setInvSort(e.target.value)}
                              className="w-full sm:w-48 h-12 px-4 bg-zinc-50 border border-zinc-200 rounded-xl font-semibold text-zinc-600 outline-none appearance-none"
                            >
                                <option value="updated">Sorteren: Datum</option>
                                <option value="name">Sorteren: Naam</option>
                                <option value="quantity">Sorteren: Aantal</option>
                                <option value="value">Sorteren: Waarde</option>
                            </select>
                            <select
                              value={invSortDirection}
                              onChange={e => setInvSortDirection(e.target.value as 'asc' | 'desc')}
                              className="w-full sm:w-40 h-12 px-4 bg-zinc-50 border border-zinc-200 rounded-xl font-semibold text-zinc-600 outline-none appearance-none"
                            >
                                <option value="desc">Aflopend</option>
                                <option value="asc">Oplopend</option>
                            </select>
                        </div>
                        <div className="flex gap-2 overflow-x-auto">
                            <div className="bg-zinc-100 p-1 rounded-xl flex gap-1 mr-2">
                                <button 
                                  onClick={() => setInventoryViewMode('list')}
                                  className={cn(
                                    "p-2 rounded-lg transition-all",
                                    inventoryViewMode === 'list' ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-400 hover:text-zinc-600"
                                  )}
                                  title="Lijstweergave"
                                >
                                    <List size={18} />
                                </button>
                                <button 
                                  onClick={() => setInventoryViewMode('grid')}
                                  className={cn(
                                    "p-2 rounded-lg transition-all",
                                    inventoryViewMode === 'grid' ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-400 hover:text-zinc-600"
                                  )}
                                  title="Gridweergave"
                                >
                                    <LayoutGrid size={18} />
                                </button>
                                <button 
                                  onClick={() => setInventoryViewMode('table')}
                                  className={cn(
                                    "p-2 rounded-lg transition-all",
                                    inventoryViewMode === 'table' ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-400 hover:text-zinc-600"
                                  )}
                                  title="Tabelweergave"
                                >
                                    <Table size={18} />
                                </button>
                            </div>
                            <button 
                                onClick={exportInventoryCsv}
                                className="h-12 px-5 lg:px-6 bg-zinc-900 text-white rounded-xl font-semibold flex items-center gap-2 hover:bg-zinc-800 transition-colors shadow-lg shadow-zinc-900/10 shrink-0"
                            >
                                <Download size={16} /> CSV
                            </button>
                            <button
                                type="button"
                                onClick={exportBackup}
                                className="h-12 px-5 lg:px-6 bg-emerald-600 text-white rounded-xl font-semibold flex items-center gap-2 hover:bg-emerald-700 transition-colors shadow-lg shadow-emerald-600/10 shrink-0"
                            >
                                <Download size={16} /> Backup
                            </button>
                            <button
                                type="button"
                                onClick={() => backupInputRef.current?.click()}
                                className="h-12 px-5 lg:px-6 bg-white border border-zinc-200 text-zinc-700 rounded-xl font-semibold flex items-center gap-2 hover:bg-zinc-50 transition-colors shrink-0"
                            >
                                <Upload size={16} /> Import backup
                            </button>
                            <button
                                type="button"
                                onClick={() => csvInputRef.current?.click()}
                                className="h-12 px-5 lg:px-6 bg-white border border-zinc-200 text-zinc-700 rounded-xl font-semibold flex items-center gap-2 hover:bg-zinc-50 transition-colors shrink-0"
                            >
                                <Upload size={16} /> Import CSV
                            </button>
                            <button 
                                onClick={() => { if(confirm("Hele voorraad wissen?")) setInventory([]); }}
                                className="h-12 px-4 flex items-center justify-center border border-zinc-100 text-zinc-400 rounded-xl hover:bg-red-50 hover:text-red-500 hover:border-red-100 transition-all font-semibold"
                                title="Alle kaarten wissen"
                            >
                                <Trash2 size={18} />
                            </button>
                        </div>
                    </div>
                </section>

                <section className="space-y-4">
                    {inventoryViewMode === 'list' && filteredInventory.map((item) => (
                        <InventoryRow 
                            key={item.key} 
                            item={item} 
                            onUpdate={updateInventoryItem} 
                            onSell={(key) => { setActiveCashItemKey(key); setActivePage('cash'); }}
                            onTrade={(key) => { 
                                setActiveTradeItemKey(key); 
                                setActivePage('trade'); 
                            }}
                            onMarketValue={handleMarketValue}
                        />
                    ))}

                    {inventoryViewMode === 'grid' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                            {filteredInventory.map((item) => (
                                <InventoryGridCard 
                                    key={item.key} 
                                    item={item}
                                    onUpdate={updateInventoryItem} 
                                    onSell={(key) => { setActiveCashItemKey(key); setActivePage('cash'); }}
                                    onTrade={(key) => { 
                                        setActiveTradeItemKey(key); 
                                        setActivePage('trade'); 
                                    }}
                                    onMarketValue={handleMarketValue}
                                />
                            ))}
                        </div>
                    )}

                    {inventoryViewMode === 'table' && (
                        <div className="bg-white border border-zinc-200 rounded-[2rem] overflow-x-auto shadow-sm">
                            <table className="min-w-[900px] w-full text-left border-collapse">
                                <thead className="bg-zinc-50 border-b border-zinc-100">
                                    <tr>
                                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-zinc-400">Kaart</th>
                                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-zinc-400">Set</th>
                                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-zinc-400 text-center">Aantal</th>
                                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-zinc-400">Conditie</th>
                                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-zinc-400">Prijs</th>
                                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-zinc-400">Locatie</th>
                                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-zinc-400 text-right">Acties</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredInventory.map((item) => (
                                        <tr key={item.key} className="border-b border-zinc-50 hover:bg-zinc-50/50 transition-colors group">
                                            <td className="px-6 py-4">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-8 h-10 bg-zinc-100 rounded-md overflow-hidden shrink-0">
                                                        <img 
                                                          src={item.image || (item.cardId ? `/api/card-image/${item.cardId}` : `/api/card-image/placeholder`)} 
                                                          className="w-full h-full object-contain cursor-pointer" 
                                                          onError={() => item.image && updateInventoryItem(item.key, { image: '' })}
                                                          onDoubleClick={() => handleCardSearch(item.name, item.setName, item.number)}
                                                          title="Dubbelklik voor Cardmarket"
                                                        />
                                                    </div>
                                                    <span className="font-semibold text-sm text-zinc-900">{item.name}</span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className="text-xs text-zinc-500 font-medium truncate max-w-[120px] block">{normalizeSetName(item.setName, item.name)}</span>
                                            </td>
                                            <td className="px-6 py-4 text-center">
                                                <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-zinc-100 text-zinc-900 font-bold text-xs">{item.quantity}</span>
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider bg-zinc-100 px-2 py-0.5 rounded-md">{item.condition}</span>
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className="text-sm font-bold text-emerald-600">{formatCurrency(item.purchasePrice)}</span>
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className="text-xs text-zinc-400 font-medium">{item.location || '-'}</span>
                                            </td>
                                            <td className="px-6 py-4 text-right">
                                                <div className="flex justify-end gap-1">
                                                    <button 
                                                      onClick={() => handleMarketValue(item)}
                                                      className="p-2 text-zinc-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                                                      title="Marktwaarde ophalen"
                                                    >
                                                        <TrendingUp size={16} />
                                                    </button>
                                                    <button 
                                                      onClick={() => { setActiveCashItemKey(item.key); setActivePage('cash'); }}
                                                      className="p-2 text-zinc-400 hover:text-zinc-900 hover:bg-white rounded-lg transition-all"
                                                      title="Verkoop"
                                                    >
                                                        <ShoppingCart size={16} />
                                                    </button>
                                                    <button 
                                                      onClick={() => { setActiveTradeItemKey(item.key); setActivePage('trade'); }}
                                                      className="p-2 text-zinc-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                                      title="Ruil"
                                                    >
                                                        <Repeat size={16} />
                                                    </button>
                                                    {!item.image && (
                                                        <MissingImageActions item={item} onUpdate={updateInventoryItem} compact />
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {filteredInventory.length === 0 && (
                        <div className="py-32 flex flex-col items-center text-zinc-300 border-2 border-dashed border-zinc-200 rounded-[2rem]">
                            <Package size={48} strokeWidth={1} className="mb-4 opacity-50" />
                            <p className="font-medium text-lg">Lege collectie</p>
                        </div>
                    )}
                </section>
              </motion.div>
            )}

            {activePage === 'trade' && (
               <motion.div 
                 key="trade"
                 initial={{ opacity: 0 }} 
                 animate={{ opacity: 1 }}
                 className="space-y-6"
               >
                  {activeTradeItemKey ? (
                      <TradeSaleView 
                        item={inventory.find(i => i.key === activeTradeItemKey)!}
                        onConfirm={(key, details) => {
                            setTradeDetails(details);
                            handleTradeSale(key, details);
                        }}
                        onCancel={() => {
                            setActiveTradeItemKey(null);
                            setActivePage('inventory');
                        }}
                      />
                  ) : (
                    <div className="space-y-8">
                       <PurchaseView
                         items={purchaseItems}
                         total={purchaseTotal}
                         onUpdate={updatePurchaseItem}
                         onDelete={deletePurchaseItem}
                         onCommit={commitPurchase}
                         onBack={() => setActivePage('add')}
                       />
                       <section className="bg-white border border-zinc-200 rounded-3xl p-5 lg:p-8 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-5">
                          <div className="flex items-center gap-4">
                              <div className="w-14 h-14 bg-zinc-100 rounded-2xl flex items-center justify-center shrink-0">
                                  <Repeat size={24} className="text-zinc-500" />
                              </div>
                              <div>
                                  <h2 className="text-xl font-light text-zinc-900">Ruil starten</h2>
                                  <p className="text-zinc-400 text-sm font-medium mt-1">
                                      Selecteer een kaart in voorraad en kies Ruil om hier een ruiltransactie te verwerken.
                                  </p>
                              </div>
                          </div>
                          <button
                              type="button"
                              onClick={() => setActivePage('inventory')}
                              className="h-12 px-6 bg-zinc-900 text-white rounded-xl font-semibold shadow-lg shadow-zinc-900/10"
                          >
                              Bekijk Voorraad
                          </button>
                       </section>
                    </div>
                  )}
               </motion.div>
            )}

            {activePage === 'sold' && (
              <motion.div 
                 key="sold"
                 initial={{ opacity: 0 }}
                 animate={{ opacity: 1 }}
                 className="space-y-6"
              >
                  <div className="flex flex-col md:flex-row gap-4 md:items-end md:justify-between">
                      <div>
                          <h2 className="text-sm font-semibold uppercase tracking-widest text-zinc-400">Transactie Log</h2>
                          <p className="mt-2 text-xs font-medium text-zinc-400">
                              {filteredSales.length} van {sales.length} transacties zichtbaar
                          </p>
                      </div>
                      <div className="relative w-full md:w-96">
                          <input
                            type="text"
                            value={saleFilter}
                            onChange={event => setSaleFilter(event.target.value)}
                            placeholder="Zoek verkochte kaarten..."
                            className="w-full h-12 pl-10 pr-10 bg-white border border-zinc-200 rounded-xl font-medium outline-none transition-all focus:border-zinc-900 shadow-sm"
                          />
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
                          {saleFilter && (
                            <button
                              type="button"
                              onClick={() => setSaleFilter('')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 h-8 px-3 rounded-lg bg-zinc-100 text-xs font-bold text-zinc-500"
                            >
                                Wis
                            </button>
                          )}
                      </div>
                  </div>
                  <div className="grid gap-4">
                    {filteredSales.map(sale => (
                       <SaleHistoryItem
                         key={sale.id}
                         sale={sale}
                         isEditing={editingSaleId === sale.id}
                         onEdit={() => setEditingSaleId(sale.id)}
                         onCancelEdit={() => setEditingSaleId(null)}
                         onSave={(updates) => {
                           updateSale(sale.id, updates);
                           setEditingSaleId(null);
                         }}
                         onDelete={() => deleteSale(sale.id)}
                       />
                    ))}
                    {false && sales.map(sale => (
                       <article key={`legacy-${sale.id}`} className="bg-white p-4 lg:p-6 rounded-2xl border border-zinc-200 shadow-sm flex flex-col sm:flex-row sm:items-center gap-4 lg:gap-6 group hover:border-zinc-300 transition-all">
                            <div className="w-16 h-20 bg-zinc-50 rounded-xl overflow-hidden flex-shrink-0 border border-zinc-100 p-1">
                               <img 
                                 src={sale.image || (sale.cardId ? `/api/card-image/${sale.cardId}` : `/api/card-image/placeholder`)} 
                                 className="w-full h-full object-contain cursor-pointer" 
                                 onDoubleClick={() => handleCardSearch(sale.name, sale.setName || "", sale.number)}
                                 title="Dubbelklik voor Cardmarket"
                               />
                           </div>
                           <div className="flex-1">
                               <div className="flex items-center gap-2 mb-1">
                                   <span className={cn(
                                       "text-[9px] font-black uppercase tracking-tighter px-1.5 py-0.5 rounded-md",
                                       sale.type === 'trade' ? "bg-zinc-900 text-white" : "bg-emerald-100 text-emerald-700"
                                   )}>
                                       {sale.type === 'trade' ? "Ruil" : "Cash"}
                                   </span>
                                   <h3 className="font-semibold text-zinc-900 leading-tight">{sale.name}</h3>
                               </div>
                               <div className="flex flex-col gap-0.5">
                                   <div className="flex items-center gap-2 mb-1">
                                       <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-widest leading-none">{normalizeSetName(sale.setName, sale.name)}</p>
                                       {sale.number && (
                                           <p className="text-[9px] text-zinc-500 font-medium leading-none">{sale.number}</p>
                                       )}
                                   </div>
                                   <p className="text-xs text-zinc-400 font-medium tracking-tight">
                                       {sale.condition}
                                       {sale.type === 'trade' && sale.tradeReceived && (
                                           <span className="ml-2 text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
                                               Ruil voor: {sale.tradeReceived}
                                           </span>
                                       )}
                                       <span className="mx-2">•</span>
                                       {formatDate(sale.soldAt)} via {sale.saleLocation || 'Zelf'}
                                   </p>
                               </div>
                           </div>
                           <div className="text-left sm:text-right shrink-0">
                               <p className={cn(
                                   "text-lg font-bold leading-tight text-zinc-900",
                                   sale.type === 'trade' && sale.amount !== 0 && (sale.amount > 0 ? "text-emerald-600" : "text-red-500")
                               )}>
                                   {sale.type === 'trade' 
                                      ? (sale.amount === 0 ? "€0.00" : (sale.amount > 0 ? `+ ${formatCurrency(sale.amount)}` : `- ${formatCurrency(Math.abs(sale.amount))}`))
                                      : formatCurrency(sale.amount)
                                   }
                               </p>
                               <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mt-1">
                                   {sale.type === 'trade' ? "Bijbetaling" : `${sale.quantity} stuks`}
                               </p>
                           </div>
                           <button 
                             onClick={() => setSales(prev => prev.filter(s => s.id !== sale.id))}
                             className="p-3 text-zinc-200 hover:text-red-500 transition-colors opacity-50 group-hover:opacity-100"
                            >
                               <Trash2 size={18} />
                           </button>
                       </article>
                    ))}
                  </div>
                  {sales.length === 0 && (
                      <div className="py-32 flex flex-col items-center text-zinc-300 border-2 border-dashed border-zinc-200 rounded-[2rem]">
                          <History size={48} strokeWidth={1} className="mb-4 opacity-50" />
                          <p className="font-medium text-lg">Nog geen transacties</p>
                      </div>
                  )}
                  {sales.length > 0 && filteredSales.length === 0 && (
                      <div className="py-32 flex flex-col items-center text-zinc-300 border-2 border-dashed border-zinc-200 rounded-[2rem]">
                          <Search size={48} strokeWidth={1} className="mb-4 opacity-50" />
                          <p className="font-medium text-lg">Geen transacties gevonden</p>
                          <button
                            type="button"
                            onClick={() => setSaleFilter('')}
                            className="mt-5 px-5 h-11 rounded-xl bg-zinc-900 text-white text-sm font-bold"
                          >
                              Filter wissen
                          </button>
                      </div>
                  )}
              </motion.div>
            )}

            {activePage === 'cash' && activeCashItemKey && (
               <CashSaleView 
                 item={inventory.find(i => i.key === activeCashItemKey)!} 
                 onConfirm={handleCashSale}
                 onCancel={() => setActivePage('inventory')}
               />
            )}

            {activePage === 'analytics' && (
               <AnalyticsView inventory={inventory} sales={sales} />
            )}
          </AnimatePresence>
        </div>

        <nav className="lg:hidden fixed left-0 right-0 bottom-0 z-20 border-t border-zinc-200 bg-white/90 backdrop-blur-xl px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <div className="grid grid-cols-5 gap-1">
            {NAV_ITEMS.map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={cn(
                  "min-h-14 rounded-2xl flex flex-col items-center justify-center gap-1 text-[10px] font-black transition-all",
                  activePage === item.id
                    ? "bg-zinc-900 text-white shadow-lg shadow-zinc-900/15"
                    : "text-zinc-400 active:bg-zinc-100"
                )}
                aria-current={activePage === item.id ? "page" : undefined}
              >
                <span className="relative">
                  <item.icon size={19} strokeWidth={2.5} />
                  {item.id === 'trade' && purchaseItems.length > 0 && (
                    <span className="absolute -right-2 -top-2 min-w-4 h-4 px-1 rounded-full bg-emerald-600 text-white text-[9px] font-black flex items-center justify-center">
                      {purchaseItems.length}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-full">{item.mobileLabel}</span>
              </button>
            ))}
          </div>
        </nav>

        <AnimatePresence>
          {addedToast && (
            <motion.div
              key={`${addedToast.name}-${addedToast.quantity}`}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              className="fixed left-4 right-4 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] lg:left-auto lg:right-8 lg:bottom-8 lg:w-96 z-30 bg-zinc-900 text-white rounded-2xl shadow-2xl shadow-zinc-900/25 border border-white/10 px-4 py-3 flex items-center gap-3"
              role="status"
              aria-live="polite"
            >
              <div className="w-9 h-9 rounded-xl bg-emerald-500 flex items-center justify-center shrink-0">
                <Plus size={18} strokeWidth={3} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold leading-tight">Toegevoegd aan voorraad</p>
                <p className="text-xs text-white/70 font-medium truncate">
                  {addedToast.quantity}x {addedToast.name}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}

// --- Sub-components ---

function SaleHistoryItem({
    sale,
    isEditing,
    onEdit,
    onCancelEdit,
    onSave,
    onDelete,
}: {
    key?: string;
    sale: Sale;
    isEditing: boolean;
    onEdit: () => void;
    onCancelEdit: () => void;
    onSave: (updates: Partial<Sale>) => void;
    onDelete: () => void;
}) {
    const [draft, setDraft] = useState({
        quantity: sale.quantity,
        amount: sale.amount,
        saleLocation: sale.saleLocation || '',
        notes: sale.notes || '',
        tradeReceived: sale.tradeReceived || '',
    });

    useEffect(() => {
        if (!isEditing) {
            setDraft({
                quantity: sale.quantity,
                amount: sale.amount,
                saleLocation: sale.saleLocation || '',
                notes: sale.notes || '',
                tradeReceived: sale.tradeReceived || '',
            });
        }
    }, [isEditing, sale]);

    const save = () => {
        onSave({
            quantity: Math.max(1, Number(draft.quantity) || 1),
            amount: Number(draft.amount) || 0,
            saleLocation: draft.saleLocation.trim(),
            notes: draft.notes.trim(),
            tradeReceived: sale.type === 'trade' ? draft.tradeReceived.trim() : sale.tradeReceived,
        });
    };

    const tradeReceivedLabel = sale.type === 'trade'
        ? (Array.isArray(sale.receivedCards) && sale.receivedCards.length > 0
            ? sale.receivedCards
                .map(card => `${card?.name || 'Onbekende kaart'} (${formatCurrency(Number(card?.purchasePrice) || 0)})`)
                .join(', ')
            : sale.tradeReceived || '')
        : '';

    return (
        <article className="bg-white p-4 lg:p-6 rounded-2xl border border-zinc-200 shadow-sm transition-all">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 lg:gap-6">
                <div className="w-16 h-20 bg-zinc-50 rounded-xl overflow-hidden flex-shrink-0 border border-zinc-100 p-1">
                    <img
                      src={sale.image || (sale.cardId ? `/api/card-image/${sale.cardId}` : `/api/card-image/placeholder`)}
                      className="w-full h-full object-contain cursor-pointer"
                      onDoubleClick={() => handleCardSearch(sale.name, sale.setName || "", sale.number)}
                      title="Dubbelklik voor Cardmarket"
                    />
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                        <span className={cn(
                            "text-[9px] font-black uppercase tracking-tighter px-1.5 py-0.5 rounded-md",
                            sale.type === 'trade' ? "bg-zinc-900 text-white" : "bg-emerald-100 text-emerald-700"
                        )}>
                            {sale.type === 'trade' ? "Ruil" : sale.paymentMethod === 'pin' ? "Pin" : sale.paymentMethod === 'contant' ? "Contant" : "Verkoop"}
                        </span>
                        <h3 className="font-semibold text-zinc-900 leading-tight truncate">{sale.name}</h3>
                    </div>
                    <div className="flex items-center gap-2 mb-1">
                        <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-widest leading-none truncate">{normalizeSetName(sale.setName, sale.name)}</p>
                        {sale.number && <p className="text-[9px] text-zinc-500 font-medium leading-none">{sale.number}</p>}
                    </div>
                    <p className="text-xs text-zinc-400 font-medium tracking-tight">
                        {sale.condition}
                        {tradeReceivedLabel && (
                            <span className="ml-2 text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
                                Ruil voor: {tradeReceivedLabel}
                            </span>
                        )}
                        <span className="mx-2">-</span>
                        {formatDate(sale.soldAt)} via {sale.saleLocation || 'Zelf'}
                    </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                    <p className={cn(
                        "text-lg font-bold leading-tight text-zinc-900",
                        sale.type === 'trade' && sale.amount !== 0 && (sale.amount > 0 ? "text-emerald-600" : "text-red-500")
                    )}>
                        {sale.type === 'trade'
                          ? (sale.amount === 0 ? "€0.00" : (sale.amount > 0 ? `+ ${formatCurrency(sale.amount)}` : `- ${formatCurrency(Math.abs(sale.amount))}`))
                          : formatCurrency(sale.amount)
                        }
                    </p>
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mt-1">
                        {sale.type === 'trade' ? "Bijbetaling" : `${sale.quantity} stuks`}
                    </p>
                </div>
                <div className="flex gap-2 sm:flex-col">
                    <button
                      type="button"
                      onClick={onEdit}
                      className="h-10 px-3 rounded-xl bg-zinc-100 text-zinc-700 font-bold text-xs flex items-center justify-center gap-1.5 hover:bg-zinc-200 transition-all"
                    >
                        <Pencil size={14} /> Aanpassen
                    </button>
                    <button
                      type="button"
                      onClick={onDelete}
                      className="h-10 px-3 rounded-xl bg-red-50 text-red-600 font-bold text-xs flex items-center justify-center gap-1.5 hover:bg-red-100 transition-all"
                    >
                        <Trash2 size={14} /> Wissen
                    </button>
                </div>
            </div>

            {isEditing && (
                <div className="mt-5 pt-5 border-t border-zinc-100 grid gap-3 md:grid-cols-2">
                    <label className="space-y-1">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Aantal</span>
                        <input
                          type="number"
                          min="1"
                          value={draft.quantity}
                          onChange={event => setDraft(prev => ({ ...prev, quantity: parseInt(event.target.value) || 1 }))}
                          className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900"
                        />
                    </label>
                    <label className="space-y-1">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">{sale.type === 'trade' ? 'Bijbetaling (€)' : 'Bedrag (€)'}</span>
                        <input
                          type="number"
                          value={draft.amount || ''}
                          onChange={event => setDraft(prev => ({ ...prev, amount: parseFloat(event.target.value) || 0 }))}
                          className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900"
                        />
                    </label>
                    <label className="space-y-1 md:col-span-2">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Locatie</span>
                        <input
                          type="text"
                          value={draft.saleLocation}
                          onChange={event => setDraft(prev => ({ ...prev, saleLocation: event.target.value }))}
                          className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900"
                        />
                    </label>
                    {sale.type === 'trade' && (
                        <label className="space-y-1 md:col-span-2">
                            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Ruil voor</span>
                            <input
                              type="text"
                              value={draft.tradeReceived}
                              onChange={event => setDraft(prev => ({ ...prev, tradeReceived: event.target.value }))}
                              className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900"
                            />
                        </label>
                    )}
                    <label className="space-y-1 md:col-span-2">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Notities</span>
                        <textarea
                          value={draft.notes}
                          onChange={event => setDraft(prev => ({ ...prev, notes: event.target.value }))}
                          className="w-full h-24 bg-zinc-50 border border-zinc-100 rounded-xl p-4 font-medium resize-none outline-none focus:border-zinc-900"
                        />
                    </label>
                    <div className="md:col-span-2 flex gap-2">
                        <button
                          type="button"
                          onClick={save}
                          className="flex-1 h-12 bg-zinc-900 text-white rounded-xl font-bold flex items-center justify-center gap-2"
                        >
                            <Save size={16} /> Opslaan
                        </button>
                        <button
                          type="button"
                          onClick={onCancelEdit}
                          className="h-12 px-5 bg-zinc-100 text-zinc-600 rounded-xl font-bold"
                        >
                            Annuleren
                        </button>
                    </div>
                </div>
            )}
        </article>
    );
}

function CardResult({ card, onAdd, onPurchase }: { card: Card; onAdd: (c: Card, d: any) => void; onPurchase?: (c: Card) => void; key?: string }) {
  const [details, setDetails] = useState({
    quantity: 1,
    condition: 'Near Mint',
    location: '',
    price: 0
  });

  return (
    <motion.div 
      layout
      className="bg-white border border-zinc-200 rounded-2xl md:rounded-[2rem] shadow-sm hover:shadow-xl hover:border-zinc-300 transition-all overflow-hidden flex flex-col group p-1.5 md:p-2"
    >
        <div className="relative aspect-[5/7] bg-zinc-50 group-hover:bg-zinc-100 transition-colors overflow-hidden rounded-xl md:rounded-[1.5rem]">
            {card.matchLevel && (
                <div className="absolute top-2 left-2 md:top-3 md:left-3 z-10 px-2 md:px-2.5 py-0.5 md:py-1 bg-zinc-900 shadow-sm text-[8px] md:text-[9px] text-white font-black uppercase tracking-widest rounded-full">
                    {card.matchLevel}
                </div>
            )}
            <img 
              src={card.image || (card.id ? `/api/card-image/${card.id}` : `/api/card-image/placeholder`)} 
              alt={card.name} 
              className="w-full h-full object-contain p-1.5 md:p-4 group-hover:scale-105 transition-transform duration-700 ease-out cursor-pointer"
              onDoubleClick={() => handleCardSearch(card.name, card.setName || card.releaseName, card.number)}
              title="Dubbelklik voor Cardmarket"
            />
        </div>
        <div className="p-2 md:p-5 flex-1 flex flex-col">
            <h3 className="font-semibold text-zinc-900 leading-tight mb-1 group-hover:text-zinc-600 transition-colors uppercase tracking-tight text-[11px] md:text-base line-clamp-2 md:line-clamp-none">{card.name}</h3>
            <div className="hidden md:flex flex-col gap-1 mb-4 text-[10px] font-bold uppercase tracking-widest text-zinc-400">
                <p>{normalizeSetName(card.setName || card.releaseName, card.name)}</p>
                {card.number && (
                    <p className="text-zinc-500 font-medium">{card.number}</p>
                )}
            </div>

            <div className="md:hidden mt-auto grid grid-cols-2 gap-1">
                <button
                  onClick={() => onAdd(card, details)}
                  className="h-8 bg-zinc-900 text-white rounded-lg font-semibold flex items-center justify-center hover:bg-zinc-800 transition-all shadow-lg shadow-zinc-900/10"
                  title="Toevoegen"
                  aria-label={`${card.name} toevoegen`}
                >
                    <Plus size={16} strokeWidth={2.5} />
                </button>
                {onPurchase && (
                    <button
                      onClick={() => onPurchase(card)}
                      className="h-8 bg-emerald-600 text-white rounded-lg font-semibold flex items-center justify-center hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-600/10"
                      title="Naar inkoop"
                      aria-label={`${card.name} naar inkoop`}
                    >
                        <ShoppingCart size={15} strokeWidth={2.5} />
                    </button>
                )}
            </div>

            <div className="hidden md:block mt-auto space-y-3 pt-4 border-t border-zinc-100">
                <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-zinc-400 uppercase tracking-widest block ml-1">Aantal</label>
                        <input 
                          type="number" 
                          min="1"
                          value={details.quantity}
                          onChange={e => setDetails(d => ({ ...d, quantity: parseInt(e.target.value) || 0 }))}
                          className="w-full h-10 bg-zinc-50 border border-zinc-100 rounded-xl px-3 text-xs font-semibold outline-none focus:border-zinc-900 transition-all" 
                        />
                    </div>
                    <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-zinc-400 uppercase tracking-widest block ml-1">Conditie</label>
                        <select 
                          value={details.condition}
                          onChange={e => setDetails(d => ({ ...d, condition: e.target.value }))}
                          className="w-full h-10 bg-zinc-50 border border-zinc-100 rounded-xl px-2 text-[10px] font-semibold outline-none focus:border-zinc-900 transition-all"
                        >
                            {CONDITIONS.map(c => <option key={c}>{c}</option>)}
                        </select>
                    </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-zinc-400 uppercase tracking-widest block ml-1">Inkoop (€)</label>
                        <input 
                          type="number" 
                          placeholder="0.00"
                          value={details.price || ''}
                          onChange={e => setDetails(d => ({ ...d, price: parseFloat(e.target.value) || 0 }))}
                          className="w-full h-10 bg-zinc-50 border border-zinc-100 rounded-xl px-3 text-xs font-semibold outline-none" 
                        />
                    </div>
                    <div className="space-y-1">
                        <label className="text-[9px] font-semibold text-zinc-400 uppercase tracking-widest block ml-1">Locatie</label>
                        <input 
                          type="text" 
                          placeholder="Map A"
                          value={details.location}
                          onChange={e => setDetails(d => ({ ...d, location: e.target.value }))}
                          className="w-full h-10 bg-zinc-50 border border-zinc-100 rounded-xl px-3 text-[10px] font-semibold outline-none" 
                        />
                    </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                    <button 
                      onClick={() => onAdd(card, details)}
                      className="h-11 bg-zinc-900 text-white rounded-xl font-semibold text-sm flex items-center justify-center gap-2 hover:bg-zinc-800 transition-all shadow-lg shadow-zinc-900/10"
                    >
                        <Plus size={16} strokeWidth={2.5} /> Voorraad
                    </button>
                    {onPurchase && (
                        <button
                          onClick={() => onPurchase(card)}
                          className="h-11 bg-emerald-600 text-white rounded-xl font-semibold text-sm flex items-center justify-center gap-2 hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-600/10"
                        >
                            <ShoppingCart size={16} strokeWidth={2.5} /> Inkoop
                        </button>
                    )}
                </div>
            </div>
        </div>
    </motion.div>
  );
}

function PurchaseView({
    items,
    total,
    onUpdate,
    onDelete,
    onCommit,
    onBack,
}: {
    items: PurchaseDraftItem[];
    total: number;
    onUpdate: (id: string, updates: Partial<PurchaseDraftItem>) => void;
    onDelete: (id: string) => void;
    onCommit: () => void;
    onBack: () => void;
}) {
    const [pricePercentage, setPricePercentage] = useState("100");
    const [previousPrices, setPreviousPrices] = useState<Record<string, number> | null>(null);
    const parsedPercentage = Number.parseFloat(pricePercentage.replace(",", "."));
    const canApplyPercentage = items.length > 0 && Number.isFinite(parsedPercentage) && parsedPercentage >= 0;
    const canUndoPercentage = Boolean(previousPrices);

    const applyPricePercentage = () => {
        if (!canApplyPercentage) return;

        const multiplier = parsedPercentage / 100;
        setPreviousPrices(Object.fromEntries(items.map(item => [item.purchaseId, item.price])));
        items.forEach(item => {
            onUpdate(item.purchaseId, {
                price: Number((item.price * multiplier).toFixed(2)),
            });
        });
    };

    const undoPricePercentage = () => {
        if (!previousPrices) return;

        items.forEach(item => {
            if (item.purchaseId in previousPrices) {
                onUpdate(item.purchaseId, {
                    price: previousPrices[item.purchaseId],
                });
            }
        });
        setPreviousPrices(null);
    };

    return (
        <motion.div
          key="purchase"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="space-y-6 pb-24"
        >
            <section className="bg-zinc-900 text-white rounded-3xl lg:rounded-[2rem] p-5 lg:p-8 shadow-2xl shadow-zinc-900/15">
                <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-5">
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-white/45 mb-2">Inkooplijst</p>
                        <h2 className="text-3xl lg:text-4xl font-light leading-none">{formatCurrency(total)}</h2>
                        <p className="mt-3 text-sm text-white/55 font-medium">
                            {items.length} kaart{items.length === 1 ? '' : 'en'} klaar om toe te voegen aan voorraad
                        </p>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                        <div className="w-full sm:w-auto">
                            <label className="text-[9px] font-black uppercase tracking-widest text-white/45 block mb-1 ml-1">
                                Prijs percentage
                            </label>
                            <div className="flex flex-row items-center gap-2">
                                <div className="flex h-12 w-32 sm:w-36 rounded-xl bg-white/10 border border-white/10 overflow-hidden">
                                    <input
                                      type="number"
                                      min="0"
                                      step="1"
                                      value={pricePercentage}
                                      onChange={event => setPricePercentage(event.target.value)}
                                      className="min-w-0 flex-1 bg-transparent px-3 text-sm font-black text-white outline-none placeholder:text-white/30"
                                      placeholder="100"
                                    />
                                    <span className="w-9 flex items-center justify-center text-sm font-black text-white/45">%</span>
                                </div>
                                <button
                                  type="button"
                                  disabled={!canApplyPercentage}
                                  onClick={applyPricePercentage}
                                  className="h-12 w-12 rounded-xl bg-white/10 text-white text-sm font-black border border-white/10 disabled:opacity-40"
                                  title="Percentage toepassen"
                                  aria-label="Percentage toepassen"
                                >
                                    %
                                </button>
                                <button
                                  type="button"
                                  disabled={!canUndoPercentage}
                                  onClick={undoPricePercentage}
                                  className="h-12 w-12 rounded-xl bg-white/10 text-white font-black border border-white/10 disabled:opacity-40"
                                  title="Laatste percentage-aanpassing ongedaan maken"
                                  aria-label="Laatste percentage-aanpassing ongedaan maken"
                                >
                                    ↶
                                </button>
                            </div>
                        </div>
                        <button
                          type="button"
                          onClick={onBack}
                          className="h-12 px-5 rounded-xl bg-white/10 text-white font-bold border border-white/10"
                        >
                            Terug
                        </button>
                        <button
                          type="button"
                          disabled={items.length === 0}
                          onClick={onCommit}
                          className="h-12 px-5 rounded-xl bg-emerald-500 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-2"
                        >
                            <Save size={17} /> Alles toevoegen
                        </button>
                    </div>
                </div>
            </section>

            <section className="grid gap-4">
                {items.map(item => (
                    <article key={item.purchaseId} className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm">
                        <div className="flex gap-4">
                            <div className="w-20 h-28 bg-zinc-50 rounded-xl border border-zinc-100 overflow-hidden shrink-0 p-1">
                                <img
                                  src={item.image || (item.id ? `/api/card-image/${item.id}` : `/api/card-image/placeholder`)}
                                  className="w-full h-full object-contain cursor-pointer"
                                  alt={item.name}
                                  onDoubleClick={() => handleCardSearch(item.name, item.setName || item.releaseName, item.number)}
                                  title="Dubbelklik voor Cardmarket"
                                />
                            </div>
                            <div className="min-w-0 flex-1 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <h3 className="font-bold text-zinc-900 leading-tight truncate">{item.name}</h3>
                                        <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400 truncate">
                                            {normalizeSetName(item.setName || item.releaseName, item.name)}
                                            {item.number ? ` · ${item.number}` : ''}
                                        </p>
                                        <p className="mt-1 text-[11px] font-semibold text-zinc-400">
                                            Inkoop toegevoegd op {formatDate(item.addedAt)} om {new Date(item.addedAt).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}
                                        </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => onDelete(item.purchaseId)}
                                      className="h-9 w-9 rounded-xl bg-red-50 text-red-500 flex items-center justify-center shrink-0"
                                      title="Uit inkoop verwijderen"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                </div>

                                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                                    <label className="space-y-1">
                                        <span className="text-[9px] font-black uppercase tracking-widest text-zinc-400 ml-1">Aantal</span>
                                        <input
                                          type="number"
                                          min="1"
                                          value={item.quantity}
                                          onChange={event => onUpdate(item.purchaseId, { quantity: Math.max(1, parseInt(event.target.value) || 1) })}
                                          className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-3 text-sm font-bold outline-none focus:border-zinc-900"
                                        />
                                    </label>
                                    <label className="space-y-1">
                                        <span className="text-[9px] font-black uppercase tracking-widest text-zinc-400 ml-1">Prijs per kaart</span>
                                        <input
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          value={item.price || ''}
                                          onChange={event => onUpdate(item.purchaseId, { price: parseFloat(event.target.value) || 0 })}
                                          className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-3 text-sm font-bold outline-none focus:border-zinc-900"
                                          placeholder="0.00"
                                        />
                                    </label>
                                    <label className="space-y-1">
                                        <span className="text-[9px] font-black uppercase tracking-widest text-zinc-400 ml-1">Conditie</span>
                                        <select
                                          value={item.condition}
                                          onChange={event => onUpdate(item.purchaseId, { condition: event.target.value })}
                                          className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-3 text-xs font-bold outline-none focus:border-zinc-900"
                                        >
                                            {CONDITIONS.map(condition => <option key={condition}>{condition}</option>)}
                                        </select>
                                    </label>
                                    <label className="space-y-1">
                                        <span className="text-[9px] font-black uppercase tracking-widest text-zinc-400 ml-1">Locatie</span>
                                        <input
                                          type="text"
                                          value={item.location}
                                          onChange={event => onUpdate(item.purchaseId, { location: event.target.value })}
                                          className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-3 text-sm font-bold outline-none focus:border-zinc-900"
                                          placeholder="Map, doos..."
                                        />
                                    </label>
                                </div>

                                <div className="flex items-center justify-between rounded-xl bg-zinc-50 px-3 py-2">
                                    <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Subtotaal</span>
                                    <span className="text-sm font-black text-emerald-600">{formatCurrency(item.quantity * item.price)}</span>
                                </div>
                            </div>
                        </div>
                    </article>
                ))}

                {items.length === 0 && (
                    <div className="py-28 flex flex-col items-center text-center text-zinc-300 border-2 border-dashed border-zinc-200 rounded-[2rem]">
                        <ShoppingCart size={48} strokeWidth={1} className="mb-4 opacity-50" />
                        <p className="font-medium text-lg">Nog geen kaarten in inkoop</p>
                        <button
                          type="button"
                          onClick={onBack}
                          className="mt-6 h-11 px-5 rounded-xl bg-zinc-900 text-white text-sm font-bold"
                        >
                            Kaarten zoeken
                        </button>
                    </div>
                )}
            </section>
        </motion.div>
    );
}

function MissingImageActions({ item, onUpdate, compact = false }: {
    item: InventoryItem;
    onUpdate: (k: string, u: any) => void;
    compact?: boolean;
}) {
    const inputId = `image-upload-${item.key.replace(/[^a-z0-9]/gi, '-')}`;

    const handleUpload = async (file?: File) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            alert("Kies een afbeeldingsbestand.");
            return;
        }

        try {
            const image = await imageFileToDataUrl(file);
            onUpdate(item.key, { image });
        } catch {
            alert("Afbeelding uploaden is mislukt.");
        }
    };

    const handleUrl = () => {
        const image = prompt("Plak de afbeeldings-URL voor deze kaart:");
        if (!image?.trim()) return;
        onUpdate(item.key, { image: image.trim() });
    };

    return (
        <div className={cn("flex gap-1.5", compact ? "items-center" : "w-full")}>
            <button
              type="button"
              onClick={() => handleCardImageSearch(item.name, item.setName, item.number)}
              className={cn(
                "rounded-lg font-bold transition-all flex items-center justify-center gap-1.5 border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900 hover:border-zinc-300",
                compact ? "h-8 w-8 text-[10px]" : "h-9 flex-1 px-3 text-xs"
              )}
              title="Zoek afbeelding op Google"
            >
                <Search size={compact ? 13 : 14} />
                {!compact && "Google"}
            </button>
            <button
              type="button"
              onClick={handleUrl}
              className={cn(
                "rounded-lg font-bold transition-all flex items-center justify-center gap-1.5 border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900 hover:border-zinc-300",
                compact ? "h-8 w-8 text-[10px]" : "h-9 flex-1 px-3 text-xs"
              )}
              title="Afbeeldings-URL plakken"
            >
                <ImageIcon size={compact ? 13 : 14} />
                {!compact && "URL"}
            </button>
            <label
              htmlFor={inputId}
              className={cn(
                "cursor-pointer rounded-lg font-bold transition-all flex items-center justify-center gap-1.5 border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900 hover:border-zinc-300",
                compact ? "h-8 w-8 text-[10px]" : "h-9 flex-1 px-3 text-xs"
              )}
              title="Eigen afbeelding uploaden"
            >
                <ImageIcon size={compact ? 13 : 14} />
                {!compact && "Foto"}
                <input
                  id={inputId}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={event => {
                    handleUpload(event.target.files?.[0]);
                    event.currentTarget.value = "";
                  }}
                />
            </label>
        </div>
    );
}

function InventoryGridCard({ item, onUpdate, onSell, onTrade, onMarketValue }: { 
    item: InventoryItem; 
    onUpdate: (k: string, u: any) => void;
    onSell: (k: string) => void;
    onTrade: (k: string) => void;
    onMarketValue: (item: InventoryItem) => void;
    key?: string;
}) {
    return (
        <motion.div 
            layout
            className="bg-white border border-zinc-200 rounded-[2rem] shadow-sm hover:shadow-xl transition-all overflow-hidden flex flex-col group p-2"
        >
            <div className="relative aspect-[5/7] bg-zinc-50 group-hover:bg-zinc-100 transition-colors overflow-hidden rounded-[1.5rem]">
                <img 
                    src={item.image || (item.cardId ? `/api/card-image/${item.cardId}` : `/api/card-image/placeholder`)} 
                    alt={item.name} 
                    className="w-full h-full object-contain p-4 group-hover:scale-105 transition-transform duration-700 ease-out cursor-pointer"
                    onError={() => item.image && onUpdate(item.key, { image: '' })}
                    onDoubleClick={() => handleCardSearch(item.name, item.setName, item.number)}
                    title="Dubbelklik voor Cardmarket"
                />
                <div className="absolute bottom-3 left-3 right-3 flex justify-between items-center bg-white/80 backdrop-blur-md px-3 py-2 rounded-xl border border-white/20">
                    <p className="text-sm font-bold text-zinc-900">{item.quantity}x</p>
                    <p className="text-xs font-black text-emerald-600 tracking-tight">{formatCurrency(item.marketValue ?? item.purchasePrice)}</p>
                </div>
                {!item.image && (
                    <div className="absolute top-3 right-3">
                        <MissingImageActions item={item} onUpdate={onUpdate} compact />
                    </div>
                )}
            </div>
            <div className="p-4 flex-1 flex flex-col">
                <h3 className="font-semibold text-zinc-900 leading-tight mb-1 truncate uppercase tracking-tight">{item.name}</h3>
                <div className="flex flex-col gap-0.5 mb-3 text-[10px] font-bold uppercase tracking-widest text-zinc-400">
                    <p className="truncate">{normalizeSetName(item.setName, item.name)}</p>
                    {item.number && (
                        <p className="text-zinc-500 font-medium truncate">{item.number}</p>
                    )}
                </div>
                
                <div className="flex flex-wrap gap-1.5 mb-4">
                    <span className="px-2 py-0.5 bg-zinc-100 text-zinc-500 font-bold text-[8px] rounded-md uppercase tracking-wider">
                        {item.condition}
                    </span>
                    <span className="px-2 py-0.5 bg-zinc-100 text-zinc-500 font-bold text-[8px] rounded-md uppercase tracking-wider">
                        {item.location || 'Geen locatie'}
                    </span>
                </div>

                <div className="mt-auto grid grid-cols-2 gap-2">
                    {!item.image && (
                        <div className="col-span-2">
                            <MissingImageActions item={item} onUpdate={onUpdate} />
                        </div>
                    )}
                    <button 
                        onClick={() => onMarketValue(item)}
                        className="col-span-2 h-9 bg-blue-50 text-blue-700 rounded-lg text-xs font-bold hover:bg-blue-100 transition-all flex items-center justify-center gap-1.5"
                    >
                        <TrendingUp size={12} /> Marktwaarde
                    </button>
                    <button 
                        onClick={() => onSell(item.key)}
                        className="h-9 bg-zinc-900 text-white rounded-lg text-xs font-bold hover:bg-zinc-800 transition-all flex items-center justify-center gap-1.5"
                    >
                        <ShoppingCart size={12} /> Verkoop
                    </button>
                    <button 
                        onClick={() => onTrade(item.key)}
                        className="h-9 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold hover:bg-emerald-100 transition-all flex items-center justify-center gap-1.5"
                    >
                        <Repeat size={12} /> Ruil
                    </button>
                </div>
            </div>
        </motion.div>
    );
}

function InventoryRow({ item, onUpdate, onSell, onTrade, onMarketValue }: { 
    item: InventoryItem; 
    onUpdate: (k: string, u: any) => void;
    onSell: (k: string) => void;
    onTrade: (k: string) => void;
    onMarketValue: (item: InventoryItem) => void;
    key?: string;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const displayValue = item.quantity * (item.marketValue ?? item.purchasePrice);

  if (isExpanded) {
    return (
      <div className="relative bg-white p-6 rounded-[2rem] border border-zinc-200 shadow-sm flex flex-col md:flex-row gap-8 items-center group hover:border-zinc-300 transition-all">
          <button
            type="button"
            onClick={() => setIsExpanded(false)}
            className="absolute top-4 right-4 h-10 w-10 rounded-xl bg-zinc-100 text-zinc-500 flex items-center justify-center hover:bg-zinc-200 transition-all z-10"
            title="Details inklappen"
            aria-label="Details inklappen"
          >
              <ChevronRight size={18} className="rotate-90" />
          </button>

          <div className="w-24 h-32 bg-zinc-50 rounded-2xl overflow-hidden flex-shrink-0 border border-zinc-100 p-2 shadow-inner group-hover:shadow-md transition-all">
              <img 
                src={item.image || (item.cardId ? `/api/card-image/${item.cardId}` : `/api/card-image/placeholder`)} 
                alt={item.name} 
                className="w-full h-full object-contain cursor-pointer"
                onError={() => item.image && onUpdate(item.key, { image: '' })}
                onDoubleClick={() => handleCardSearch(item.name, item.setName, item.number)}
                title="Dubbelklik voor Cardmarket"
              />
          </div>

          <div className="flex-1 space-y-6 w-full pr-0 md:pr-10">
              <div className="flex justify-between items-start gap-4">
                  <div>
                      <h3 className="font-semibold text-zinc-900 leading-tight text-xl uppercase tracking-tight mb-1">{item.name}</h3>
                      <div className="flex flex-col gap-1">
                          <p className="text-sm text-zinc-400 font-bold uppercase tracking-widest">
                              {normalizeSetName(item.setName, item.name)}
                          </p>
                          {item.number && (
                              <p className="text-xs text-zinc-500 font-medium">{item.number}</p>
                          )}
                          <div className="mt-2">
                               <span className="text-[10px] bg-zinc-100 text-zinc-500 px-2 py-0.5 rounded-md font-bold uppercase tracking-wider">
                                  {getTimeInStock(item.createdAt)}
                              </span>
                          </div>
                      </div>
                  </div>
                  <div className="text-right shrink-0">
                      <p className="text-2xl font-light text-emerald-600 leading-none mb-1">{formatCurrency(displayValue)}</p>
                      <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-widest">
                          {item.marketValue ? "Marktwaarde" : "Totale Waarde"}
                      </p>
                  </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                  <div className="space-y-1">
                      <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Aantal</span>
                      <input 
                        type="number" 
                        value={item.quantity}
                        onChange={e => onUpdate(item.key, { quantity: parseInt(e.target.value) || 0 })}
                        className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold text-sm outline-none focus:border-zinc-900 transition-all" 
                      />
                  </div>
                  <div className="space-y-1">
                      <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Conditie</span>
                      <select 
                        value={item.condition}
                        onChange={e => onUpdate(item.key, { condition: e.target.value })}
                        className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-3 font-semibold text-xs outline-none focus:border-zinc-900 transition-all"
                      >
                          {CONDITIONS.map(c => <option key={c}>{c}</option>)}
                      </select>
                  </div>
                  <div className="space-y-1">
                      <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Inkoop (€)</span>
                      <input 
                        type="number" 
                        value={item.purchasePrice || ''}
                        onChange={e => onUpdate(item.key, { purchasePrice: parseFloat(e.target.value) || 0 })}
                        className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold text-sm" 
                      />
                  </div>
                  <div className="space-y-1 md:col-span-2">
                      <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Locatie</span>
                      <input 
                        type="text" 
                        value={item.location}
                        onChange={e => onUpdate(item.key, { location: e.target.value })}
                        className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold text-sm outline-none focus:border-zinc-900 transition-all" 
                      />
                  </div>
              </div>
          </div>

          <div className="flex md:flex-col gap-2 w-full md:w-auto shrink-0">
              {!item.image && (
                  <MissingImageActions item={item} onUpdate={onUpdate} />
              )}
              <button 
                onClick={() => onMarketValue(item)}
                className="flex-1 md:w-40 h-12 bg-blue-50 text-blue-700 rounded-xl font-semibold flex items-center justify-center gap-2 hover:bg-blue-100 transition-all shadow-lg shadow-blue-900/5"
              >
                  <TrendingUp size={16} strokeWidth={2.5} /> Marktwaarde
              </button>
              <button 
                onClick={() => onSell(item.key)}
                className="flex-1 md:w-40 h-12 bg-zinc-900 text-white rounded-xl font-semibold flex items-center justify-center gap-2 hover:bg-zinc-800 transition-all shadow-lg shadow-zinc-900/10"
              >
                  <ShoppingCart size={16} strokeWidth={2.5} /> Verkoop
              </button>
              <button 
                onClick={() => onTrade(item.key)}
                className="flex-1 md:w-40 h-12 bg-emerald-50 text-emerald-700 rounded-xl font-semibold flex items-center justify-center gap-2 hover:bg-emerald-100 transition-all shadow-lg shadow-emerald-900/5"
              >
                  <Repeat size={16} strokeWidth={2.5} /> Ruil
              </button>
          </div>
      </div>
    );
  }

  return (
    <div className="bg-white p-4 rounded-[1.5rem] border border-zinc-200 shadow-sm flex flex-row gap-4 items-center group hover:border-zinc-300 transition-all">
        <div className="w-20 h-28 sm:w-24 sm:h-32 bg-zinc-50 rounded-2xl overflow-hidden shrink-0 border border-zinc-100 p-1.5 shadow-inner group-hover:shadow-md transition-all">
            <img 
              src={item.image || (item.cardId ? `/api/card-image/${item.cardId}` : `/api/card-image/placeholder`)} 
              alt={item.name} 
              className="w-full h-full object-contain cursor-pointer"
              onError={() => item.image && onUpdate(item.key, { image: '' })}
              onDoubleClick={() => handleCardSearch(item.name, item.setName, item.number)}
              title="Dubbelklik voor Cardmarket"
            />
        </div>

        <div className="flex-1 space-y-4 min-w-0">
            <div className="flex justify-between items-center gap-3 min-h-20 sm:min-h-24">
                <div className="min-w-0">
                    <h3 className="font-semibold text-zinc-900 leading-tight text-base sm:text-lg uppercase tracking-tight mb-1 truncate">{item.name}</h3>
                    <p className="text-[11px] text-zinc-400 font-semibold leading-tight truncate">
                        {normalizeSetName(item.setName, item.name)}
                    </p>
                    <p className="mt-0.5 text-[10px] text-zinc-300 font-bold uppercase tracking-widest leading-tight truncate">
                        {item.condition}
                    </p>
                    <div className={cn("flex flex-col gap-1", !isExpanded && "hidden")}>
                        <p className="text-sm text-zinc-400 font-bold uppercase tracking-widest">
                            {normalizeSetName(item.setName, item.name)}
                        </p>
                        {item.number && (
                            <p className="text-xs text-zinc-500 font-medium">{item.number}</p>
                        )}
                        <div className="mt-2">
                             <span className="text-[10px] bg-zinc-100 text-zinc-500 px-2 py-0.5 rounded-md font-bold uppercase tracking-wider">
                                {getTimeInStock(item.createdAt)}
                            </span>
                        </div>
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                        <p className="text-2xl font-light text-emerald-600 leading-none mb-1">{formatCurrency(displayValue)}</p>
                        <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-widest">
                            {formatCurrency(item.purchasePrice)} p/s
                        </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsExpanded(prev => !prev)}
                      className="h-10 w-10 rounded-xl bg-zinc-100 text-zinc-500 flex items-center justify-center shrink-0 hover:bg-zinc-200 transition-all"
                      title={isExpanded ? "Details inklappen" : "Details tonen"}
                      aria-label={isExpanded ? "Details inklappen" : "Details tonen"}
                    >
                        <ChevronRight size={18} className={cn("transition-transform", isExpanded && "rotate-90")} />
                    </button>
                </div>
            </div>

            <div className={cn("grid grid-cols-2 md:grid-cols-5 gap-4", !isExpanded && "hidden")}>
                <div className="space-y-1">
                    <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Aantal</span>
                    <input 
                      type="number" 
                      value={item.quantity}
                      onChange={e => onUpdate(item.key, { quantity: parseInt(e.target.value) || 0 })}
                      className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold text-sm outline-none focus:border-zinc-900 transition-all" 
                    />
                </div>
                <div className="space-y-1">
                    <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Conditie</span>
                    <select 
                      value={item.condition}
                      onChange={e => onUpdate(item.key, { condition: e.target.value })}
                      className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-3 font-semibold text-xs outline-none focus:border-zinc-900 transition-all"
                    >
                        {CONDITIONS.map(c => <option key={c}>{c}</option>)}
                    </select>
                </div>
                <div className="space-y-1">
                    <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Inkoop (€)</span>
                    <input 
                      type="number" 
                      value={item.purchasePrice || ''}
                      onChange={e => onUpdate(item.key, { purchasePrice: parseFloat(e.target.value) || 0 })}
                      className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold text-sm" 
                    />
                </div>
                <div className="space-y-1 md:col-span-2">
                    <span className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest block ml-1">Locatie</span>
                    <input 
                      type="text" 
                      value={item.location}
                      onChange={e => onUpdate(item.key, { location: e.target.value })}
                      className="w-full h-11 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold text-sm outline-none focus:border-zinc-900 transition-all" 
                    />
                </div>
            </div>
        </div>

        <div className={cn("flex md:flex-col gap-2 w-full md:w-auto shrink-0", !isExpanded && "hidden")}>
            {!item.image && (
                <MissingImageActions item={item} onUpdate={onUpdate} />
            )}
            <button 
              onClick={() => onMarketValue(item)}
              className="flex-1 md:w-40 h-12 bg-blue-50 text-blue-700 rounded-xl font-semibold flex items-center justify-center gap-2 hover:bg-blue-100 transition-all shadow-lg shadow-blue-900/5"
            >
                <TrendingUp size={16} strokeWidth={2.5} /> Marktwaarde
            </button>
            <button 
              onClick={() => onSell(item.key)}
              className="flex-1 md:w-40 h-12 bg-zinc-900 text-white rounded-xl font-semibold flex items-center justify-center gap-2 hover:bg-zinc-800 transition-all shadow-lg shadow-zinc-900/10"
            >
                <ShoppingCart size={16} strokeWidth={2.5} /> Verkoop
            </button>
            <button 
              onClick={() => onTrade(item.key)}
              className="flex-1 md:w-40 h-12 bg-emerald-50 text-emerald-700 rounded-xl font-semibold flex items-center justify-center gap-2 hover:bg-emerald-100 transition-all shadow-lg shadow-emerald-900/5"
            >
                <Repeat size={16} strokeWidth={2.5} /> Ruil
            </button>
        </div>
    </div>
  );
}

function CashSaleView({ item, onConfirm, onCancel }: { 
    item: InventoryItem; 
    onConfirm: (k: string, d: any) => void;
    onCancel: () => void;
}) {
    const [details, setDetails] = useState({
        quantity: 1,
        amount: 0,
        location: item.location || '',
        notes: ''
    });
    const confirmSale = (paymentMethod: "pin" | "contant") => {
        try {
            onConfirm(item.key, { ...details, paymentMethod });
        } catch (error) {
            console.error("Sale confirmation failed", error);
            alert("Verkoop registreren mislukt. Herlaad de app en probeer opnieuw.");
        }
    };

    return (
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-2xl mx-auto pb-28 md:pb-0"
        >
            <div className="bg-white p-10 rounded-[2.5rem] border border-zinc-200 shadow-2xl relative overflow-hidden">
                <div className="absolute top-0 right-0 p-8">
                    <span className="px-4 py-1.5 bg-zinc-100 text-zinc-500 font-bold text-[10px] rounded-full uppercase tracking-widest">
                        Registratie
                    </span>
                </div>
                
                <div className="flex gap-10 items-start mb-12">
                    <div className="w-32 h-44 bg-zinc-50 rounded-2xl overflow-hidden border border-zinc-100 flex-shrink-0 shadow-inner p-2">
                        <img 
                          src={item.image || (item.cardId ? `/api/card-image/${item.cardId}` : `/api/card-image/placeholder`)} 
                          alt={item.name} 
                          className="w-full h-full object-contain cursor-pointer"
                          onDoubleClick={() => handleCardSearch(item.name, item.setName, item.number)}
                          title="Dubbelklik voor Cardmarket"
                        />
                    </div>
                    <div className="pt-4">
                        <h2 className="text-3xl font-light text-zinc-900 mb-2 leading-tight">{item.name}</h2>
                        <p className="text-sm font-semibold text-zinc-400 uppercase tracking-widest">{normalizeSetName(item.setName, item.name)} • {item.condition}</p>
                        <div className="mt-6 inline-flex items-center gap-2 px-3 py-1 bg-emerald-50 text-emerald-600 rounded-lg text-xs font-bold">
                            <Box size={14} /> {item.quantity} beschikbaar
                        </div>
                    </div>
                </div>

                <div className="space-y-6">
                    <div className="grid grid-cols-2 gap-6">
                        <label className="space-y-1.5">
                            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Aantal verkopen</span>
                            <input 
                              type="number" 
                              min="1" 
                              max={item.quantity}
                              value={details.quantity}
                              onChange={e => setDetails(d => ({ ...d, quantity: parseInt(e.target.value) || 0 }))}
                              className="w-full h-14 bg-zinc-50 border border-zinc-100 rounded-2xl px-6 font-semibold text-lg outline-none focus:border-zinc-900 transition-all shadow-sm"
                            />
                        </label>
                        <label className="space-y-1.5">
                            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Verkoopbedrag (€)</span>
                            <div className="relative">
                                <span className="absolute left-6 top-1/2 -translate-y-1/2 text-emerald-600 font-bold">€</span>
                                <input 
                                  type="number" 
                                  placeholder="0.00"
                                  value={details.amount || ''}
                                  onChange={e => setDetails(d => ({ ...d, amount: parseFloat(e.target.value) || 0 }))}
                                  className="w-full h-14 bg-zinc-50 border border-zinc-100 rounded-2xl pl-10 pr-6 font-semibold text-lg text-emerald-600 outline-none focus:border-emerald-500 transition-all shadow-sm"
                                />
                            </div>
                        </label>
                    </div>
                    <label className="space-y-1.5 block">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Verkooplocatie</span>
                        <input 
                          type="text" 
                          placeholder="Cardmarket, Marktplaats, beurs..."
                          value={details.location}
                          onChange={e => setDetails(d => ({ ...d, location: e.target.value }))}
                          className="w-full h-14 bg-zinc-50 border border-zinc-100 rounded-2xl px-6 font-semibold outline-none focus:border-zinc-900 transition-all shadow-sm"
                        />
                    </label>
                    <label className="space-y-1.5 block">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Interne Notities</span>
                        <textarea 
                          placeholder="Bijv. koper details of verzendmethode..."
                          value={details.notes}
                          onChange={e => setDetails(d => ({ ...d, notes: e.target.value }))}
                          className="w-full h-32 bg-zinc-50 border border-zinc-100 rounded-2xl p-6 font-medium resize-none shadow-sm outline-none focus:border-zinc-900 transition-all"
                        />
                    </label>
                </div>

                <div className="hidden md:flex gap-4 mt-12 pt-8 border-t border-zinc-50">
                    <button 
                      type="button"
                      onClick={() => confirmSale("pin")}
                      className="flex-1 h-16 bg-zinc-900 text-white rounded-2xl font-semibold text-lg flex items-center justify-center gap-3 hover:bg-zinc-800 transition-all shadow-xl shadow-zinc-900/10"
                    >
                        <CreditCard size={20} strokeWidth={2.5} /> Pin
                    </button>
                    <button 
                      type="button"
                      onClick={() => confirmSale("contant")}
                      className="flex-1 h-16 bg-emerald-600 text-white rounded-2xl font-semibold text-lg flex items-center justify-center gap-3 hover:bg-emerald-500 transition-all shadow-xl shadow-emerald-900/10"
                    >
                        <Banknote size={20} strokeWidth={2.5} /> Contant
                    </button>
                    <button 
                      type="button"
                      onClick={onCancel}
                      className="px-10 h-16 bg-zinc-100 text-zinc-600 rounded-2xl font-semibold hover:bg-zinc-200 transition-all"
                    >
                        Terug
                    </button>
                </div>
            </div>

            {createPortal(<div className="md:hidden fixed left-0 right-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 px-4">
                <div className="bg-white/95 backdrop-blur-xl border border-zinc-200 shadow-2xl shadow-zinc-900/15 rounded-2xl p-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => confirmSale("pin")}
                      className="flex-1 h-14 bg-zinc-900 text-white rounded-xl font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                    >
                        <CreditCard size={18} strokeWidth={2.5} /> Pin
                    </button>
                    <button
                      type="button"
                      onClick={() => confirmSale("contant")}
                      className="flex-1 h-14 bg-emerald-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                    >
                        <Banknote size={18} strokeWidth={2.5} /> Contant
                    </button>
                    <button
                      type="button"
                      onClick={onCancel}
                      className="w-24 h-14 bg-zinc-100 text-zinc-600 rounded-xl font-bold active:scale-[0.98] transition-all"
                    >
                        Terug
                    </button>
                </div>
            </div>, document.body)}
        </motion.div>
    );
}

function TradeSaleView({ item, onConfirm, onCancel }: { 
    item: InventoryItem; 
    onConfirm: (k: string, d: any) => void;
    onCancel: () => void;
}) {
    const [details, setDetails] = useState({
        amount: 0,
        location: item.location || '',
        notes: '',
        paymentMethod: undefined as "pin" | "contant" | undefined,
        received: [] as TradeReceivedCard[]
    });
    
    const [tradeSearch, setTradeSearch] = useState('');
    const [tradeResults, setTradeResults] = useState<Card[]>([]);
    const [isSearching, setIsSearching] = useState(false);

    const handleTradeSearch = async () => {
        if (!tradeSearch.trim()) return;
        setIsSearching(true);
        try {
            const resp = await fetch(`/api/search?q=${encodeURIComponent(tradeSearch)}`);
            const data = await resp.json();
            if (resp.ok) {
                setTradeResults(data.results || []);
            }
        } catch (err) {
            console.error("Search error in trade", err);
        } finally {
            setIsSearching(false);
        }
    };

    const addReceived = (card: Card) => {
        const newCardWithCondition = {
            ...card,
            condition: 'Near Mint',
            basePrice: 0,
            purchasePercent: 100,
            purchasePrice: 0,
        };
        setDetails(d => ({ ...d, received: [...d.received, newCardWithCondition] }));
        setTradeResults([]);
        setTradeSearch('');
    };

    const updateReceived = (index: number, updates: Partial<TradeReceivedCard>) => {
        setDetails(d => ({
            ...d,
            received: d.received.map((card, cardIndex) => {
                if (cardIndex !== index) return card;
                const next = { ...card, ...updates };
                return {
                    ...next,
                    purchasePrice: ((Number(next.basePrice) || 0) * (Number(next.purchasePercent) || 0)) / 100,
                };
            }),
        }));
    };
    const confirmTrade = (paymentMethod: "pin" | "contant") => {
        try {
            onConfirm(item.key, { ...details, paymentMethod });
        } catch (error) {
            console.error("Trade confirmation failed", error);
            alert("Ruil registreren mislukt. Herlaad de app en probeer opnieuw.");
        }
    };

    return (
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-4xl mx-auto pb-28 md:pb-0"
        >
            <div className="bg-white p-10 rounded-[2.5rem] border border-zinc-200 shadow-2xl relative overflow-hidden">
                <div className="absolute top-0 right-0 p-8">
                    <span className="px-4 py-1.5 bg-emerald-100 text-emerald-700 font-bold text-[10px] rounded-full uppercase tracking-widest">
                        Ruil Transactie
                    </span>
                </div>
                
                <div className="flex gap-10 items-start mb-12">
                    <div className="w-32 h-44 bg-zinc-50 rounded-2xl overflow-hidden flex-shrink-0 border border-zinc-100 flex-shadow-inner p-2">
                        <img 
                          src={item.image || (item.cardId ? `/api/card-image/${item.cardId}` : `/api/card-image/placeholder`)} 
                          alt={item.name} 
                          className="w-full h-full object-contain"
                        />
                    </div>
                    <div className="pt-4">
                        <p className="text-xs font-bold text-zinc-400 uppercase tracking-widest mb-1 italic">Jij geeft:</p>
                        <h2 className="text-3xl font-light text-zinc-900 mb-2 leading-tight">{item.name}</h2>
                        <p className="text-sm font-semibold text-zinc-400 uppercase tracking-widest">{normalizeSetName(item.setName, item.name)} • {item.condition}</p>
                    </div>
                </div>

                <div className="space-y-8">
                    <div className="grid md:grid-cols-2 gap-12">
                        <div className="space-y-6">
                            <h3 className="text-sm font-black uppercase tracking-widest text-zinc-400 border-b border-zinc-100 pb-2">Deal Details</h3>
                            
                            <label className="space-y-1.5 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Bijbetaling (€)</span>
                                <div className="relative">
                                    <span className="absolute left-6 top-1/2 -translate-y-1/2 text-zinc-400 font-bold">€</span>
                                    <input 
                                      type="number" 
                                      placeholder="0.00"
                                      value={details.amount || ''}
                                      onChange={e => setDetails(d => ({ ...d, amount: parseFloat(e.target.value) || 0 }))}
                                      className="w-full h-14 bg-zinc-50 border border-zinc-100 rounded-2xl pl-10 pr-6 font-semibold text-lg outline-none focus:border-zinc-900 transition-all shadow-sm"
                                    />
                                </div>
                                <p className="text-[10px] text-zinc-400 italic ml-1">Gebruik een positief getal als de ander bijbetaalt (inkomsten).</p>
                            </label>

                            <label className="space-y-1.5 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Locatie / Evenement</span>
                                <input 
                                  type="text" 
                                  placeholder="Beurs, winkel, thuis..."
                                  value={details.location}
                                  onChange={e => setDetails(d => ({ ...d, location: e.target.value }))}
                                  className="w-full h-14 bg-zinc-50 border border-zinc-100 rounded-2xl px-6 font-semibold outline-none focus:border-zinc-900 transition-all shadow-sm"
                                />
                            </label>

                            <label className="space-y-1.5 block pt-2">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Notities</span>
                                <textarea 
                                  placeholder="Bijv. koper details, reden van ruil..."
                                  value={details.notes}
                                  onChange={e => setDetails(d => ({ ...d, notes: e.target.value }))}
                                  className="w-full h-24 bg-zinc-50 border border-zinc-100 rounded-2xl p-6 font-medium resize-none shadow-sm outline-none focus:border-zinc-900 transition-all"
                                />
                            </label>
                        </div>

                        <div className="space-y-6">
                            <h3 className="text-sm font-black uppercase tracking-widest text-emerald-600 border-b border-emerald-50 pb-2">Jij ontvangt</h3>
                            
                            <div className="relative space-y-4">
                                <div className="flex gap-2">
                                    <div className="relative flex-1">
                                        <input 
                                          type="text" 
                                          placeholder="Zoek kaart om te ontvangen..."
                                          value={tradeSearch}
                                          onChange={e => setTradeSearch(e.target.value)}
                                          onKeyDown={e => e.key === 'Enter' && handleTradeSearch()}
                                          className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-10 font-medium text-sm outline-none focus:border-emerald-500 transition-all shadow-sm"
                                        />
                                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" size={14} />
                                    </div>
                                    <button 
                                        onClick={handleTradeSearch}
                                        disabled={isSearching}
                                        className="px-4 bg-zinc-900 text-white rounded-xl hover:bg-zinc-800 transition-colors"
                                    >
                                        {isSearching ? <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <Search size={18} />}
                                    </button>
                                </div>

                                {/* Search Results Overlay/Drip */}
                                <AnimatePresence>
                                    {tradeResults.length > 0 && (
                                        <motion.div 
                                          initial={{ opacity: 0, scale: 0.95 }}
                                          animate={{ opacity: 1, scale: 1 }}
                                          exit={{ opacity: 0, scale: 0.95 }}
                                          className="absolute top-14 left-0 right-0 bg-white border border-zinc-200 rounded-2xl shadow-2xl z-20 max-h-64 overflow-y-auto p-2"
                                        >
                                            {tradeResults.map(card => (
                                                <button
                                                  key={card.id}
                                                  onClick={() => addReceived(card)}
                                                  className="w-full flex items-center gap-3 p-2 hover:bg-zinc-50 rounded-xl transition-colors text-left"
                                                >
                                                    <div className="w-10 h-14 bg-zinc-100 rounded-md overflow-hidden shrink-0">
                                                        <img 
                                                           src={card.image || `/api/card-image/${card.id}`} 
                                                           className="w-full h-full object-contain cursor-pointer" 
                                                           onDoubleClick={(e) => {
                                                               e.stopPropagation();
                                                               handleCardSearch(card.name, card.setName, card.number);
                                                           }}
                                                           title="Dubbelklik voor Cardmarket"
                                                        />
                                                    </div>
                                                    <div>
                                                        <p className="text-sm font-bold text-zinc-900 leading-tight">{card.name}</p>
                                                        <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-widest">{normalizeSetName(card.setName, card.name)}</p>
                                                    </div>
                                                </button>
                                            ))}
                                        </motion.div>
                                    )}
                                </AnimatePresence>

                                <div className="space-y-2 min-h-[120px] bg-emerald-50/20 p-6 rounded-[2rem] border border-emerald-50">
                                    {details.received.map((c, i) => (
                                        <div key={i} className="flex items-center gap-3 bg-white p-3 rounded-2xl border border-zinc-100 shadow-sm">
                                            <div className="w-10 h-14 bg-zinc-50 rounded-lg overflow-hidden shrink-0 border border-zinc-50">
                                                <img 
                                                  src={c.image || `/api/card-image/${c.id}`} 
                                                  className="w-full h-full object-contain p-1 cursor-pointer"
                                                  onDoubleClick={() => handleCardSearch(c.name, c.setName, c.number)}
                                                  title="Dubbelklik voor Cardmarket"
                                                />
                                            </div>
                                            <div className="flex-1">
                                                <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest leading-none mb-1">Ontvangst</p>
                                                <p className="text-sm font-bold text-zinc-900 leading-tight">{c.name}</p>
                                                <div className="flex items-center gap-3 mt-1">
                                                    <select 
                                                      value={c.condition}
                                                      onChange={e => updateReceived(i, { condition: e.target.value })}
                                                      className="text-[10px] font-bold text-zinc-400 uppercase bg-transparent outline-none cursor-pointer"
                                                    >
                                                        {CONDITIONS.map(cond => <option key={cond}>{cond}</option>)}
                                                    </select>
                                                </div>
                                                <div className="grid grid-cols-[1fr_88px] gap-2 mt-3">
                                                    <label className="space-y-1">
                                                        <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest">Prijs</span>
                                                        <div className="relative">
                                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-600 font-bold text-xs">€</span>
                                                            <input
                                                              type="number"
                                                              min="0"
                                                              step="0.01"
                                                              value={c.basePrice || ''}
                                                              onChange={e => updateReceived(i, { basePrice: parseFloat(e.target.value) || 0 })}
                                                              className="w-full h-10 bg-zinc-50 border border-zinc-100 rounded-xl pl-7 pr-3 text-sm font-bold text-emerald-700 outline-none focus:border-emerald-500"
                                                            />
                                                        </div>
                                                    </label>
                                                    <label className="space-y-1">
                                                        <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest">%</span>
                                                        <div className="relative">
                                                            <input
                                                              type="number"
                                                              min="0"
                                                              max="100"
                                                              step="1"
                                                              value={c.purchasePercent || ''}
                                                              onChange={e => updateReceived(i, { purchasePercent: parseFloat(e.target.value) || 0 })}
                                                              className="w-full h-10 bg-zinc-50 border border-zinc-100 rounded-xl px-3 pr-7 text-sm font-bold text-zinc-900 outline-none focus:border-zinc-900"
                                                            />
                                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 font-bold text-xs">%</span>
                                                        </div>
                                                    </label>
                                                </div>
                                                <p className="mt-2 text-[10px] font-bold text-zinc-400">
                                                    Inkoopprijs: {formatCurrency(Number(c.purchasePrice) || 0)}
                                                </p>
                                            </div>
                                            <button 
                                                onClick={() => setDetails(d => ({ ...d, received: d.received.filter((_, idx) => idx !== i) }))}
                                                className="w-8 h-8 flex items-center justify-center text-zinc-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    ))}
                                    {details.received.length === 0 && (
                                        <div className="py-8 flex flex-col items-center text-zinc-300">
                                            <Plus size={32} strokeWidth={1} className="mb-2 opacity-30" />
                                            <p className="text-xs font-semibold uppercase tracking-widest opacity-50">Geen kaarten toegevoegd</p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="hidden md:flex gap-4 mt-12 pt-8 border-t border-zinc-50">
                    <button 
                      type="button"
                      onClick={() => confirmTrade("pin")}
                      className="flex-1 h-16 bg-zinc-900 text-white rounded-2xl font-semibold text-lg flex items-center justify-center gap-3 hover:bg-zinc-800 transition-all shadow-xl shadow-zinc-900/10"
                    >
                        <CreditCard size={20} strokeWidth={2.5} /> Pin
                    </button>
                    <button 
                      type="button"
                      onClick={() => confirmTrade("contant")}
                      className="flex-1 h-16 bg-emerald-600 text-white rounded-2xl font-semibold text-lg flex items-center justify-center gap-3 hover:bg-emerald-700 transition-all shadow-xl shadow-emerald-900/10"
                    >
                        <Banknote size={20} strokeWidth={2.5} /> Contant
                    </button>
                    <button 
                      type="button"
                      onClick={onCancel}
                      className="px-10 h-16 bg-zinc-100 text-zinc-600 rounded-2xl font-semibold hover:bg-zinc-200 transition-all"
                    >
                        Terug
                    </button>
                </div>
            </div>

            {createPortal(<div className="md:hidden fixed left-0 right-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 px-4">
                <div className="bg-white/95 backdrop-blur-xl border border-zinc-200 shadow-2xl shadow-zinc-900/15 rounded-2xl p-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => confirmTrade("pin")}
                      className="flex-1 h-14 bg-zinc-900 text-white rounded-xl font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                    >
                        <CreditCard size={18} strokeWidth={2.5} /> Pin
                    </button>
                    <button
                      type="button"
                      onClick={() => confirmTrade("contant")}
                      className="flex-1 h-14 bg-emerald-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                    >
                        <Banknote size={18} strokeWidth={2.5} /> Contant
                    </button>
                    <button
                      type="button"
                      onClick={onCancel}
                      className="w-24 h-14 bg-zinc-100 text-zinc-600 rounded-xl font-bold active:scale-[0.98] transition-all"
                    >
                        Terug
                    </button>
                </div>
            </div>, document.body)}
        </motion.div>
    );
}

function ManualAddView({ onAdd, onCancel }: { 
    onAdd: (c: Card, d: any) => void; 
    onCancel: () => void;
}) {
    const [card, setCard] = useState<Partial<Card>>({
        name: '',
        setName: '',
        year: new Date().getFullYear().toString(),
        number: '',
        type: 'Pokémon'
    });

    const [details, setDetails] = useState({
        quantity: 1,
        condition: 'Near Mint',
        location: '',
        price: 0
    });

    const isValid = card.name && card.setName;

    return (
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-4xl mx-auto"
        >
            <div className="bg-white p-10 rounded-[2.5rem] border border-zinc-200 shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between mb-12">
                    <div>
                        <h2 className="text-3xl font-light text-zinc-900 mb-2">Handmatige Invoer</h2>
                        <p className="text-zinc-400 font-medium">Voeg een kaart toe die niet in de database staat.</p>
                    </div>
                    <div className="w-16 h-16 bg-zinc-900 rounded-2xl flex items-center justify-center text-white shadow-xl shadow-zinc-900/10">
                        <Plus size={32} strokeWidth={2.5} />
                    </div>
                </div>

                <div className="grid md:grid-cols-2 gap-12">
                    <div className="space-y-6">
                        <h3 className="text-xs font-black uppercase tracking-widest text-zinc-400 border-b border-zinc-50 pb-2">Kaart Profiel</h3>
                        
                        <div className="space-y-4">
                            <label className="space-y-1 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Naam van de kaart</span>
                                <input 
                                  type="text" 
                                  placeholder="Bijv. Pikachu VMAX"
                                  value={card.name}
                                  onChange={e => setCard(prev => ({ ...prev, name: e.target.value }))}
                                  className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                />
                            </label>

                            <div className="grid grid-cols-2 gap-4">
                                <label className="space-y-1 block">
                                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Jaar</span>
                                    <input 
                                      type="text" 
                                      placeholder="2023"
                                      value={card.year}
                                      onChange={e => setCard(prev => ({ ...prev, year: e.target.value }))}
                                      className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                    />
                                </label>
                                <label className="space-y-1 block">
                                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Type</span>
                                    <select 
                                      value={card.type}
                                      onChange={e => setCard(prev => ({ ...prev, type: e.target.value }))}
                                      className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all appearance-none"
                                    >
                                        <option>Pokémon</option>
                                        <option>Trainer</option>
                                        <option>Energy</option>
                                        <option>Other</option>
                                    </select>
                                </label>
                            </div>

                            <label className="space-y-1 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Set Naam</span>
                                <input 
                                  type="text" 
                                  placeholder="Crown Zenith"
                                  value={card.setName}
                                  onChange={e => setCard(prev => ({ ...prev, setName: e.target.value }))}
                                  className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                />
                            </label>

                            <label className="space-y-1 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Groep Naam (bijv. DP Black Star Promos)</span>
                                <input 
                                  type="text" 
                                  placeholder="Typ hier de groep of focus..."
                                  value={card.number}
                                  onChange={e => setCard(prev => ({ ...prev, number: e.target.value }))}
                                  className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                />
                            </label>
                        </div>
                    </div>

                    <div className="space-y-6">
                        <h3 className="text-xs font-black uppercase tracking-widest text-zinc-400 border-b border-zinc-50 pb-2">Voorraad Details</h3>
                        
                        <div className="space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                                <label className="space-y-1 block">
                                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Aantal</span>
                                    <input 
                                      type="number" 
                                      min="1"
                                      value={details.quantity}
                                      onChange={e => setDetails(prev => ({ ...prev, quantity: parseInt(e.target.value) || 1 }))}
                                      className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                    />
                                </label>
                                <label className="space-y-1 block">
                                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Conditie</span>
                                    <select 
                                      value={details.condition}
                                      onChange={e => setDetails(prev => ({ ...prev, condition: e.target.value }))}
                                      className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all appearance-none"
                                    >
                                        {CONDITIONS.map(c => <option key={c}>{c}</option>)}
                                    </select>
                                </label>
                            </div>

                            <label className="space-y-1 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Inkoopwaarde per stuk (€)</span>
                                <div className="relative">
                                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 font-bold">€</span>
                                    <input 
                                      type="number" 
                                      placeholder="0.00"
                                      value={details.price || ''}
                                      onChange={e => setDetails(prev => ({ ...prev, price: parseFloat(e.target.value) || 0 }))}
                                      className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl pl-8 pr-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                    />
                                </div>
                            </label>

                            <label className="space-y-1 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Afbeelding URL (Optioneel)</span>
                                <input 
                                  type="text" 
                                  placeholder="https://..."
                                  value={card.image || ''}
                                  onChange={e => setCard(prev => ({ ...prev, image: e.target.value }))}
                                  className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                />
                            </label>

                            <label className="space-y-1 block">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest ml-1">Opslaglocatie</span>
                                <input 
                                  type="text" 
                                  placeholder="Map, doos, vitrine..."
                                  value={details.location}
                                  onChange={e => setDetails(prev => ({ ...prev, location: e.target.value }))}
                                  className="w-full h-12 bg-zinc-50 border border-zinc-100 rounded-xl px-4 font-semibold outline-none focus:border-zinc-900 transition-all"
                                />
                            </label>
                        </div>
                    </div>
                </div>

                <div className="flex gap-4 mt-12 pt-8 border-t border-zinc-50">
                    <button 
                      disabled={!isValid}
                      onClick={() => onAdd(card as Card, details)}
                      className={cn(
                        "flex-1 h-16 rounded-2xl font-semibold text-lg flex items-center justify-center gap-3 transition-all",
                        isValid 
                          ? "bg-zinc-900 text-white shadow-xl shadow-zinc-900/10 hover:bg-zinc-800"
                          : "bg-zinc-100 text-zinc-400 cursor-not-allowed"
                      )}
                    >
                        <Save size={20} strokeWidth={2.5} /> Kaart Opslaan
                    </button>
                    <button 
                      onClick={onCancel}
                      className="px-10 h-16 bg-zinc-50 text-zinc-500 rounded-2xl font-semibold hover:bg-zinc-100 transition-all"
                    >
                        Annuleren
                    </button>
                </div>
            </div>
        </motion.div>
    );
}

function AnalyticsView({ inventory, sales }: { inventory: InventoryItem[], sales: Sale[] }) {
    const COLORS = ['#18181b', '#10b981', '#f59e0b', '#3b82f6', '#ef4444', '#8b5cf6'];

    // Group sales and inventory by date for a growth chart
    const timelineData = useMemo(() => {
        const dataMap: Record<string, { date: string, purchases: number, sales: number }> = {};
        
        // Process purchases
        inventory.forEach(item => {
            const date = item.createdAt.split('T')[0];
            if (!dataMap[date]) dataMap[date] = { date, purchases: 0, sales: 0 };
            dataMap[date].purchases += item.purchasePrice * item.quantity;
        });

        // Process sales
        sales.forEach(sale => {
            const date = sale.soldAt.split('T')[0];
            if (!dataMap[date]) dataMap[date] = { date, purchases: 0, sales: 0 };
            dataMap[date].sales += sale.amount;
        });

        return Object.values(dataMap).sort((a, b) => a.date.localeCompare(b.date)).slice(-30);
    }, [inventory, sales]);

    // Sales by type (Pie Chart)
    const salesByType = useMemo(() => {
        const types: Record<string, number> = { Sold: 0, Trade: 0 };
        sales.forEach(s => {
            const type = s.type === 'sold' ? 'Sold' : 'Trade';
            types[type] += s.amount;
        });
        return Object.entries(types).map(([name, value]) => ({ name, value }));
    }, [sales]);

    // Top sets by value (Bar Chart)
    const topSets = useMemo(() => {
        const sets: Record<string, number> = {};
        inventory.forEach(i => {
            const setName = i.setName || 'Onbekende Set';
            sets[setName] = (sets[setName] || 0) + (i.purchasePrice * i.quantity);
        });
        const totalValue = Object.values(sets).reduce((sum, value) => sum + value, 0);
        return Object.entries(sets)
            .map(([name, value]) => ({ 
                name, 
                value,
                percentage: totalValue > 0 ? (value / totalValue) * 100 : 0,
            }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 8);
    }, [inventory]);

    const topSoldSets = useMemo(() => {
        const sets: Record<string, { name: string; quantity: number; value: number }> = {};
        sales.forEach(sale => {
            const setName = sale.setName || 'Onbekende Set';
            if (!sets[setName]) {
                sets[setName] = { name: setName, quantity: 0, value: 0 };
            }
            sets[setName].quantity += sale.quantity;
            sets[setName].value += sale.amount;
        });

        return Object.values(sets)
            .sort((a, b) => b.quantity - a.quantity || b.value - a.value)
            .slice(0, 5);
    }, [sales]);

    // Profitability analysis
    const performance = useMemo(() => {
        const totalCostOfSold = sales.reduce((sum, s) => sum + (s.purchasePrice * s.quantity), 0);
        const totalRevenue = sales.reduce((sum, s) => sum + s.amount, 0);
        const profit = totalRevenue - totalCostOfSold;
        const roi = totalCostOfSold > 0 ? (profit / totalCostOfSold) * 100 : 0;
        
        return { totalCostOfSold, totalRevenue, profit, roi };
    }, [sales]);

    return (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="space-y-10 pb-20"
        >
            <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="bg-white p-8 rounded-[2.5rem] border border-zinc-200 shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-2">Totale Winst (Gerealiseerd)</p>
                    <p className={cn("text-3xl font-light", performance.profit >= 0 ? "text-emerald-600" : "text-red-500")}>
                        {formatCurrency(performance.profit)}
                    </p>
                    <div className="mt-4 flex items-center gap-2">
                        <span className={cn(
                            "px-2 py-0.5 rounded-full text-[10px] font-bold",
                            performance.roi >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                        )}>
                            {performance.roi.toFixed(1)}% ROI
                        </span>
                        <span className="text-zinc-400 text-[10px] font-medium tracking-tight">op alle verkopen</span>
                    </div>
                </div>

                <div className="bg-white p-8 rounded-[2.5rem] border border-zinc-200 shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-2">Voorraad Waarde (Inkoop)</p>
                    <p className="text-3xl font-light text-zinc-900">
                        {formatCurrency(inventory.reduce((s, i) => s + (i.purchasePrice * i.quantity), 0))}
                    </p>
                    <p className="mt-4 text-zinc-400 text-[10px] font-medium tracking-tight">Kosten van onverkochte kaarten</p>
                </div>

                <div className="bg-white p-8 rounded-[2.5rem] border border-zinc-200 shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-2">Gem. Verkoopprijs</p>
                    <p className="text-3xl font-light text-zinc-900">
                        {formatCurrency(sales.length > 0 ? performance.totalRevenue / sales.reduce((sum, s) => sum + s.quantity, 0) : 0)}
                    </p>
                    <p className="mt-4 text-zinc-400 text-[10px] font-medium tracking-tight">Per verkochte kaart</p>
                </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
                {/* Timeline Chart */}
                <div className="bg-white p-10 rounded-[3rem] border border-zinc-200 shadow-sm flex flex-col h-[450px]">
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h3 className="text-xl font-light text-zinc-900">Waarde Ontwikkeling</h3>
                            <p className="text-zinc-400 text-xs font-medium">Inkoop vs Verkoop over tijd</p>
                        </div>
                        <TrendingUp size={24} className="text-zinc-300" />
                    </div>
                    <div className="flex-1 min-h-0">
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={timelineData}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f4f4f5" />
                                <XAxis 
                                    dataKey="date" 
                                    axisLine={false} 
                                    tickLine={false} 
                                    tick={{ fontSize: 10, fontWeight: 600, fill: '#a1a1aa' }}
                                    dy={10}
                                />
                                <YAxis 
                                    axisLine={false} 
                                    tickLine={false} 
                                    tick={{ fontSize: 10, fontWeight: 600, fill: '#a1a1aa' }}
                                    tickFormatter={(val) => `€${val}`}
                                />
                                <Tooltip 
                                    contentStyle={{ borderRadius: '1rem', border: 'none', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)', padding: '1rem' }}
                                    formatter={(value: number) => [formatCurrency(value), 'Value']}
                                />
                                <Line type="monotone" dataKey="purchases" stroke="#18181b" strokeWidth={3} dot={false} name="Inkoop" />
                                <Line type="monotone" dataKey="sales" stroke="#10b981" strokeWidth={3} dot={false} name="Verkoop" />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                </div>

                {/* Top Sets Chart */}
                <div className="bg-white p-10 rounded-[3rem] border border-zinc-200 shadow-sm flex flex-col h-[450px]">
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h3 className="text-xl font-light text-zinc-900">Voorraad Verdeling</h3>
                            <p className="text-zinc-400 text-xs font-medium">Meest waardevolle sets in collectie</p>
                        </div>
                        <Box size={24} className="text-zinc-300" />
                    </div>
                    <div className="flex-1 min-h-0">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={topSets} layout="vertical">
                                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f4f4f5" />
                                <XAxis type="number" hide />
                                <YAxis 
                                    dataKey="name" 
                                    type="category" 
                                    axisLine={false} 
                                    tickLine={false} 
                                    tick={{ fontSize: 10, fontWeight: 600, fill: '#18181b' }}
                                    width={120}
                                />
                                <Tooltip 
                                    contentStyle={{ borderRadius: '1rem', border: 'none', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)', padding: '1rem' }}
                                    formatter={(value: number, _name: string, props: any) => [
                                        `${formatCurrency(value)} (${props.payload.percentage.toFixed(1)}%)`,
                                        'Waarde'
                                    ]}
                                />
                                <Legend
                                    verticalAlign="bottom"
                                    height={28}
                                    formatter={() => 'Percentage zichtbaar in tooltip'}
                                />
                                <Bar dataKey="value" fill="#18181b" radius={[0, 8, 8, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                    <div className="mt-5 space-y-2">
                        {topSets.slice(0, 5).map(set => (
                            <div key={set.name} className="flex items-center justify-between text-xs font-semibold">
                                <span className="text-zinc-500 truncate pr-4">{set.name}</span>
                                <span className="text-zinc-900">{set.percentage.toFixed(1)}%</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Pie Chart: Sales types */}
                <div className="bg-white p-10 rounded-[3rem] border border-zinc-200 shadow-sm flex flex-col h-[400px]">
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h3 className="text-xl font-light text-zinc-900">Transactie Mix</h3>
                            <p className="text-zinc-400 text-xs font-medium">Mix van Cash vs Ruil transacties</p>
                        </div>
                        <PieChartIcon size={24} className="text-zinc-300" />
                    </div>
                    <div className="flex-1 min-h-0 flex items-center justify-center">
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie
                                    data={salesByType}
                                    cx="50%"
                                    cy="50%"
                                    innerRadius={60}
                                    outerRadius={100}
                                    paddingAngle={8}
                                    dataKey="value"
                                >
                                    {salesByType.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                    ))}
                                </Pie>
                                <Tooltip formatter={(value: number) => formatCurrency(value)} />
                                <Legend verticalAlign="bottom" height={36}/>
                            </PieChart>
                        </ResponsiveContainer>
                    </div>
                </div>

                {/* Top Sold Sets Chart */}
                <div className="bg-white p-10 rounded-[3rem] border border-zinc-200 shadow-sm flex flex-col h-[400px]">
                    <div className="flex items-center justify-between mb-8">
                        <div>
                            <h3 className="text-xl font-light text-zinc-900">Meest Verkochte Sets</h3>
                            <p className="text-zinc-400 text-xs font-medium">Top 5 op aantal verkochte kaarten</p>
                        </div>
                        <BarChart3 size={24} className="text-zinc-300" />
                    </div>
                    <div className="flex-1 min-h-0">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={topSoldSets} layout="vertical" margin={{ right: 28 }}>
                                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f4f4f5" />
                                <XAxis type="number" hide />
                                <YAxis
                                    dataKey="name"
                                    type="category"
                                    axisLine={false}
                                    tickLine={false}
                                    tick={{ fontSize: 10, fontWeight: 600, fill: '#18181b' }}
                                    width={130}
                                />
                                <Tooltip
                                    contentStyle={{ borderRadius: '1rem', border: 'none', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)', padding: '1rem' }}
                                    formatter={(value: number) => [`${value} kaarten`, 'Aantal']}
                                />
                                <Bar dataKey="quantity" name="Aantal" fill="#18181b" radius={[0, 8, 8, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>

                {/* Profit Statistics */}
                <div className="bg-zinc-900 p-10 rounded-[3rem] text-white shadow-2xl flex flex-col justify-between">
                    <div>
                        <h3 className="text-2xl font-light mb-2">Verkoop Strategie</h3>
                        <p className="text-zinc-400 text-sm font-medium">Inzichten op basis van je transacties</p>
                    </div>
                    
                    <div className="space-y-6 my-10">
                        <div className="flex justify-between items-center bg-white/5 p-5 rounded-2xl border border-white/10">
                            <div className="flex items-center gap-4">
                                <div className="w-10 h-10 bg-white/10 rounded-xl flex items-center justify-center">
                                    <ShoppingCart className="text-emerald-500" size={20} />
                                </div>
                                <div>
                                    <p className="text-xs font-bold uppercase tracking-widest text-zinc-500">Omzet</p>
                                    <p className="text-xl font-bold">{formatCurrency(performance.totalRevenue)}</p>
                                </div>
                            </div>
                            <ChevronRight className="text-zinc-700" size={20} />
                        </div>

                        <div className="flex justify-between items-center bg-white/5 p-5 rounded-2xl border border-white/10">
                            <div className="flex items-center gap-4">
                                <div className="w-10 h-10 bg-white/10 rounded-xl flex items-center justify-center">
                                    <Package className="text-amber-500" size={20} />
                                </div>
                                <div>
                                    <p className="text-xs font-bold uppercase tracking-widest text-zinc-500">Inkoopkosten</p>
                                    <p className="text-xl font-bold">{formatCurrency(performance.totalCostOfSold)}</p>
                                </div>
                            </div>
                            <ChevronRight className="text-zinc-700" size={20} />
                        </div>
                    </div>

                    <div className="pt-6 border-t border-white/10">
                        <p className="text-zinc-500 text-xs font-medium italic">
                            * Gegevens gebaseerd op {sales.length} transacties en {inventory.length} unieke kaarten in voorraad.
                        </p>
                    </div>
                </div>
            </div>
        </motion.div>
    );
}

