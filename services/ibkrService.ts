import { StockData, OrderSide, TradeRecord, IBKRContractSearchItem } from '../types';
import { IBKR_API_BASE, ACCOUNT_ID } from '../constants';

// Helper to simulate network delay for fallback
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Mock Data State for Simulation Fallback
let currentPrice = 124.50;
let lastUpdate = Date.now();

/**
 * Step 1: Search for the Contract ID (ConID) by Symbol
 * IBKR uses ConIDs for market data, not symbols.
 */
export const searchContract = async (symbol: string): Promise<number | null> => {
  try {
    const response = await fetch(`${IBKR_API_BASE}/iserver/secdef/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: symbol, name: false, secType: "STK" })
    });

    if (!response.ok) throw new Error("Search failed");

    const data: IBKRContractSearchItem[] = await response.json();
    
    // Find the best match (Usually NASDAQ for US Tech stocks)
    // Simplified logic: take the first one that matches the symbol exactly
    const match = data.find(d => d.symbol === symbol.toUpperCase() && (d.description.includes("NASDAQ") || d.description.includes("NYSE")));
    
    return match ? match.conid : (data[0]?.conid || null);
  } catch (error) {
    console.warn("IBKR Search failed, utilizing simulation mode for ID lookup.", error);
    return null; // Triggers simulation in the main app
  }
};

/**
 * Step 2: Fetch Market Data using ConID
 */
export const fetchMarketData = async (symbol: string, conid: number | null): Promise<StockData> => {
  // If no conid provided (or search failed), fallback to simulation
  if (!conid) {
    return simulateMarketData(symbol);
  }

  try {
    // 31=Last, 83=Change%, 82=Change, 87=Volume, 70=High, 71=Low
    // Note: You must ensure your gateway session is authenticated.
    const response = await fetch(`${IBKR_API_BASE}/iserver/marketdata/snapshot?conids=${conid}&fields=31,83,82,87,70,71`, {
      method: 'GET',
      headers: { 'Accept': 'application/json' }
    });

    if (!response.ok) {
      throw new Error("Gateway not reachable or session expired");
    }

    const data = await response.json();
    
    // IBKR returns an array or object keyed by conid
    const tick = data[0] || data;

    // Validate we got actual data fields (sometimes IBKR returns just conid if market closed)
    if (!tick['31']) throw new Error("Market data unavailable");

    const price = parseFloat(tick['31']);
    const change = parseFloat(tick['82'] || '0');
    // IBKR sends change percent as raw or string (e.g. '0.5%'), handle parsing
    let changePercent = parseFloat(tick['83'] || '0');
    // Normalize string percentage if needed
    if (typeof tick['83'] === 'string' && tick['83'].includes('%')) {
        changePercent = parseFloat(tick['83'].replace('%', ''));
    }

    return {
      symbol: symbol.toUpperCase(),
      conid: conid,
      price: price,
      change: change,
      changePercent: changePercent * 100, // IBKR is usually decimal e.g. 0.01 for 1%
      volume: parseInt(tick['87'] || '0'),
      high: parseFloat(tick['70'] || price.toString()),
      low: parseFloat(tick['71'] || price.toString()),
      timestamp: Date.now()
    };
  } catch (error) {
    console.warn(`IBKR Data fetch failed for ${symbol} (${conid}). Falling back to simulation.`);
    return simulateMarketData(symbol);
  }
};

/**
 * Step 3: Place Order
 */
export const placeOrder = async (symbol: string, side: OrderSide, quantity: number, price: number, conid?: number): Promise<TradeRecord> => {
  if (!conid) {
     // Simulation
     await delay(800);
     return {
      id: `SIM-${Date.now().toString().slice(-6)}`,
      symbol: symbol,
      side: side,
      price: price,
      quantity: quantity,
      timestamp: Date.now(),
      status: 'FILLED'
    };
  }

  try {
    // 1. Get Account ID if not hardcoded (Optional, simplified here to use constant)
    const accId = ACCOUNT_ID; 

    // 2. Construct Order Object
    // Warning: IBKR API orders are complex. This is a simplified Limit Order.
    const orderBody = {
      conid: conid,
      secType: "STK",
      cOID: `ScalpMaster-${Date.now()}`, // Client Order ID
      orderType: "LMT",
      price: price,
      listingExchange: "SMART",
      outsideRTH: true, // Allow outside regular trading hours
      side: side, // BUY or SELL
      quantity: quantity,
      tif: "DAY"
    };

    const response = await fetch(`${IBKR_API_BASE}/iserver/account/${accId}/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderBody)
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Order Rejected: ${errText}`);
    }

    const result = await response.json();
    
    // Often IBKR returns a question (replyId) if price is far from market, 
    // for this demo we assume auto-accept or simple success.
    
    return {
      id: result[0]?.order_id || `IB-${Date.now().toString().slice(-6)}`,
      symbol: symbol,
      side: side,
      price: price,
      quantity: quantity,
      timestamp: Date.now(),
      status: 'FILLED' // In reality, you'd poll /iserver/account/orders to check status
    };

  } catch (error) {
    console.error("IBKR Order Failed", error);
    throw error;
  }
};


// --- Simulation Logic (Kept for Robustness) ---
const simulateMarketData = (symbol: string): StockData => {
  const now = Date.now();
  // Simulate a random walk for the price
  const volatility = 0.2;
  const change = (Math.random() - 0.5) * volatility;
  currentPrice = Number((currentPrice + change).toFixed(2));

  return {
    symbol: symbol.toUpperCase(),
    conid: 0,
    price: currentPrice,
    change: Number(change.toFixed(2)),
    changePercent: Number(((change / currentPrice) * 100).toFixed(2)),
    volume: Math.floor(Math.random() * 100000) + 5000000,
    high: currentPrice + Math.random(),
    low: currentPrice - Math.random(),
    timestamp: now
  };
};