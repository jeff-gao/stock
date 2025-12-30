export enum OrderSide {
  BUY = 'BUY',
  SELL = 'SELL'
}

export enum SignalType {
  BUY = 'BUY',
  SELL = 'SELL',
  WAIT = 'WAIT'
}

export interface StockData {
  symbol: string;
  conid?: number; // Added IBKR Contract ID
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  high: number;
  low: number;
  timestamp: number;
}

export interface TradeRecord {
  id: string;
  symbol: string;
  side: OrderSide;
  price: number;
  quantity: number;
  timestamp: number;
  status: 'FILLED' | 'PENDING' | 'CANCELLED';
}

export interface StrategyAnalysis {
  signal: SignalType;
  confidence: number; // 0-100
  reasoning: string;
  timestamp: number;
}

export interface IBKRContractSearchItem {
  conid: number;
  symbol: string;
  companyHeader: string;
  description: string;
  opt: string;
}

export interface IBKRMarketDataResponse {
  [key: string]: {
    31: string; // Last Price
    84: string; // Bid Price
    86: string; // Ask Price
    87: string; // Volume
    7289: string; // Market Cap
    // Add other fields as needed based on IBKR docs
  };
}