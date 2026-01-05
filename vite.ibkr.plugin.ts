import { Plugin } from 'vite';
import { IBApi, Contract, SecType, Order, OrderAction, OrderType } from '@stoqey/ib';
import { WebSocketServer, WebSocket } from 'ws';
import { setGlobalDispatcher, ProxyAgent } from 'undici';

import fs from 'fs';
import { GoogleGenerativeAI } from '@google/generative-ai';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
// --- 配置 ---
const IBKR_HOST = '127.0.0.1'; // 强制使用 IPv4 127.0.0.1 以匹配受信任 IP 列表
const IBKR_PORT = 4002; // IB Gateway 默认端口, 如果用 TWS 请改成 7497
// 使用固定 ID 以支持重启后修改订单。
// 注意：如果遇到 "Client ID in use" 错误，请确保没有其他 ScalpMaster 实例在运行，或者手动更改此 ID。
const CLIENT_ID = Math.floor(Math.random() * 10000) + 1; 
const WEBSOCKET_PORT = 8765;
// 本地数据存储文件
const DATA_FILE_PATH = './tsla-2025-data-1min.json';
const TSLA_TICKER_ID = 999;
const TSLA_REF_REQ_ID = 998;

// --- Indicator Helpers ---
const calculateEMA = (data: number[], period: number): number[] => {
  if (data.length === 0) return [];
  const k = 2 / (period + 1);
  const emaArray = [data[0]];
  for (let i = 1; i < data.length; i++) {
    emaArray.push(data[i] * k + emaArray[i - 1] * (1 - k));
  }
  return emaArray;
};

const calculateRSI = (data: number[], period: number = 14): number[] => {
  if (data.length < period + 1) return new Array(data.length).fill(50);
  const rsiArray = new Array(data.length).fill(50);
  let gains = 0;
  let losses = 0;

  // First period
  for (let i = 1; i <= period; i++) {
    const change = data[i] - data[i - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }
  
  let avgGain = gains / period;
  let avgLoss = losses / period;
  
  if (avgLoss === 0) rsiArray[period] = 100;
  else rsiArray[period] = 100 - (100 / (1 + avgGain / avgLoss));

  for (let i = period + 1; i < data.length; i++) {
    const change = data[i] - data[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    
    if (avgLoss === 0) rsiArray[i] = 100;
    else rsiArray[i] = 100 - (100 / (1 + avgGain / avgLoss));
  }
  
  return rsiArray;
};

const calculateMACD = (data: number[], fastPeriod: number = 12, slowPeriod: number = 26, signalPeriod: number = 9) => {
  const fastEMA = calculateEMA(data, fastPeriod);
  const slowEMA = calculateEMA(data, slowPeriod);
  const dif = fastEMA.map((f, i) => f - slowEMA[i]);
  const dea = calculateEMA(dif, signalPeriod);
  const histogram = dif.map((d, i) => (d - dea[i]) * 2);
  
  return { dif, dea, histogram };
};

const calculateSMA = (data: number[], period: number): number[] => {
  const result = new Array(data.length).fill(0);
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i];
    if (i >= period) sum -= data[i - period];
    if (i >= period - 1) result[i] = sum / period;
  }
  return result;
};

const calculateATR = (high: number[], low: number[], close: number[], period: number = 14): number[] => {
  if (high.length === 0) return [];
  const tr = [high[0] - low[0]];
  for (let i = 1; i < high.length; i++) {
    const hl = high[i] - low[i];
    const hc = Math.abs(high[i] - close[i - 1]);
    const lc = Math.abs(low[i] - close[i - 1]);
    tr.push(Math.max(hl, hc, lc));
  }
  // Use SMA of TR for ATR
  return calculateSMA(tr, period);
};

const calculateCCI = (high: number[], low: number[], close: number[], period: number = 10): number[] => {
  if (high.length < period) return new Array(high.length).fill(0);
  
  const tp = high.map((h, i) => (h + low[i] + close[i]) / 3);
  const smaTp = calculateSMA(tp, period);
  
  const cci = new Array(tp.length).fill(0);
  
  for (let i = period - 1; i < tp.length; i++) {
    let meanDev = 0;
    for (let j = 0; j < period; j++) {
      meanDev += Math.abs(tp[i - j] - smaTp[i]);
    }
    meanDev /= period;
    
    if (meanDev === 0) cci[i] = 0;
    else cci[i] = (tp[i] - smaTp[i]) / (0.015 * meanDev);
  }
  
  return cci;
};

// --- 结束配置 ---

// --- Singleton IBKR Manager ---
// This manager is created only ONCE and persists across Vite HMR restarts.
// This completely solves the "Client ID in use" race condition.
const createIbkManager = ({ env }: { env: Record<string, string> }) => {
  console.log('IBKR Manager: Initializing...');

  // 配置全局代理 (针对 Google Gemini 等被墙服务)
  // 优先使用环境变量，如果未设置则尝试使用默认的本地代理端口 (针对中国大陆用户)
  const proxyUrl = env.HTTPS_PROXY || 'http://127.0.0.1:7890';
  let globalDispatcher: any = null;
  
  if (proxyUrl) {
    console.log(`IBKR Manager: Using Proxy -> ${proxyUrl}`);
    globalDispatcher = new ProxyAgent(proxyUrl);
    setGlobalDispatcher(globalDispatcher);

    // 简单的连接测试，验证代理是否工作
    // Simple connectivity test to verify proxy works
    (async () => {
      try {
        console.log('IBKR Manager: Testing proxy connectivity to Google...');
        // 使用 fetch (现在已经通过 setGlobalDispatcher 配置了代理)
        const response = await fetch('https://www.google.com', { method: 'HEAD' });
        if (response.ok || response.status === 200 || response.status === 301 || response.status === 302) {
          console.log('IBKR Manager: Proxy connectivity test PASSED (Google is reachable).');
        } else {
          console.warn(`IBKR Manager: Proxy connectivity test returned status ${response.status}.`);
        }
      } catch (error: any) {
        console.error(`IBKR Manager: Proxy connectivity test FAILED. Please check your proxy settings at ${proxyUrl}. Error: ${error.message}`);
      }
    })();

  } else {
    console.log('IBKR Manager: No HTTPS_PROXY configured. Direct connection will be used.');
  }

  let ib: IBApi | null = null;
  let wss: WebSocketServer | null = null;

  let currentContract: Contract = {
    symbol: 'TSLA',
    secType: SecType.STK,
    exchange: 'SMART',
    currency: 'USD',
  };

  let reconnectionTimer: NodeJS.Timeout | null = null;
  let isConnected = false;
  let isHistoricalDataRequestCompleted = false;
  let cachedHistoricalData: any[] | null = null;
  
  // Load cached data from file on startup
  if (fs.existsSync(DATA_FILE_PATH)) {
      try {
          const fileData = JSON.parse(fs.readFileSync(DATA_FILE_PATH, 'utf-8'));
          if (Array.isArray(fileData) && fileData.length > 0) {
              cachedHistoricalData = fileData;
              console.log(`IBKR Manager: Loaded ${fileData.length} bars from local file.`);
          }
      } catch (e) {
          console.error('Error reading local data file:', e);
      }
  }

  let cachedStrategies: Record<string, any> = {
      'Three Forces PO': {
          name: 'ThreeForcesPO',
          emaFast: 20,
          emaSlow: 50,
          rsiPeriod: 14,
          rsiOverbought: 75,
          rsiOversold: 25,
          stopLoss: 0.5,
          takeProfit: 1.0
      },
      'CCI_Reversal': {
          name: 'CCI_Reversal',
          period: 10,
          overbought: 100,
          oversold: -100,
          stopLoss: 0.5,
          takeProfit: 1.0
      }
  }; // Store strategies by provider name
  let activeStrategyProvider: string | null = null; // Currently selected strategy for auto-trading
  let lastKnownPrice: number | null = null;
  let cachedAnalysis: any[] | null = [];
  let cachedPositions: any[] = []; // Cache for account positions
  let cachedOpenOrders: any[] = []; // Cache for open orders
  let cachedTotalCash: number | null = null; // 新增：缓存总现金价值
  let cachedNetLiquidation: number | null = null; // 新增：缓存净清算价值 (Total Equity)
  let cachedRealizedPnL: number | null = null; // 新增：缓存今日已实现盈亏
  let cachedUnrealizedPnL: number | null = null; // 新增：缓存今日未实现盈亏
  let cachedTradeHistory: any[] = []; // 新增：缓存今日交易记录
  let tslaRefPrice: number | null = null; // TSLA Previous Day Average Price
  let tslaRefBuffer: any[] = [];
  let totalDownloadChunks = 0; // Total chunks for progress tracking

  // --- Trading State ---
  let isAutoTrading = false;
  let activeTrade: { symbol: string; entryPrice: number; quantity: number; time: number } | null = null;
  let nextOrderId: number | null = null;

  // --- Historical Data Download State ---
  let downloadQueue: { endDateTime: string, duration: string }[] = [];
  let isDownloadingHistory = false;
  let tempHistoryBuffer: any[] = [];
  let isFullDownloadMode = false;

  const broadcast = (data: any) => {
    if (!wss) return;
    const message = JSON.stringify(data);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  };

  const connect = () => {
    if (reconnectionTimer) {
      clearTimeout(reconnectionTimer);
      reconnectionTimer = null;
    }
    if (isConnected || !ib) {
      return;
    }
    console.log('IBKR Manager: Attempting to connect to IBKR Gateway...');
    ib.connect();
  };

  const requestPositions = () => {
      if (!ib) return;
      console.log('IBKR Manager: Requesting positions...');
      ib.reqPositions();
  };

  const requestExecutions = () => {
      if (!ib) return;
      console.log('IBKR Manager: Requesting executions...');
      
      // Try to get executions from the last week for ALL clients (clientId: 0)
      // Format: yyyymmdd-hh:mm:ss
      const now = new Date();
      const pastDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000); // 7 days ago
      
      const yyyy = pastDate.getFullYear();
      const mm = String(pastDate.getMonth() + 1).padStart(2, '0');
      const dd = String(pastDate.getDate()).padStart(2, '0');
      const timeStr = `${yyyy}${mm}${dd}-00:00:00`;

      console.log(`IBKR Manager: reqExecutions filter -> time: ${timeStr}`);

      const reqId = Math.floor(Math.random() * 100000);
      // Note: In some IB API versions, clientId must be a number.
      // We use an empty filter object but with properties if needed.
      // Actually, for @stoqey/ib, we might need to pass the filter object correctly.
      // Let's try passing just the time string if the library supports it, or the object.
      // Based on docs, it takes (reqId, filter).
      
      // Try 1: Request with just time filter (Current Client)
      console.log(`IBKR Manager: reqExecutions (1/4) -> time: ${timeStr}`);
      ib.reqExecutions(reqId, { 
          time: timeStr 
      } as any);
      
      // Try 2: Request with ClientId 0 (TWS/Gateway Session)
      setTimeout(() => {
         console.log(`IBKR Manager: reqExecutions (2/4) -> clientId: 0, time: ${timeStr}`);
         if (ib) ib.reqExecutions(reqId + 1, { clientId: 0, time: timeStr } as any);
      }, 1000);

      // Try 3: Request with Empty Filter (All accessible)
      setTimeout(() => {
         console.log('IBKR Manager: reqExecutions (3/4) -> Empty Filter');
         if (ib) ib.reqExecutions(reqId + 2, {} as any);
      }, 2000);

      // Try 4: Request with just ClientId 0 (All time for main client)
      setTimeout(() => {
         console.log('IBKR Manager: reqExecutions (4/4) -> clientId: 0 (No Time)');
         if (ib) ib.reqExecutions(reqId + 3, { clientId: 0 } as any);
      }, 3000);
  };

  const requestOpenOrders = (silent = false) => {
      if (!ib) return;
      if (!silent) console.log('IBKR Manager: Requesting open orders (All Clients)...');
      cachedOpenOrders = []; 
      // reqAllOpenOrders is required to see orders from TWS (clientId 0) or other clients.
      // Note: This might require the "Master Client ID" setting in TWS to be configured or just works for viewing.
      ib.reqAllOpenOrders();
      
      // Also request client specific orders just in case
      // ib.reqOpenOrders(); // Redundant if reqAllOpenOrders works, and causes double events
  };

  const cancelOrder = (orderId: number) => {
      if (!ib) return;
      console.log(`IBKR Manager: Cancelling order ${orderId}...`);
      // Check if we own it
      const orderData = cachedOpenOrders.find(o => o.orderId === orderId);
      if (orderData && orderData.clientId !== CLIENT_ID) {
           console.log(`IBKR Manager: Cancelling order ${orderId} from Client ${orderData.clientId} (Current: ${CLIENT_ID}). This usually works.`);
           // Warn user if they might need to check settings
           broadcast({ type: 'error', payload: `正在尝试取消其他客户端(ID: ${orderData.clientId})的订单。如果失败，请检查 TWS API 设置 "Allow orders from other clients"。` });
      }
      ib.cancelOrder(orderId);
      
      // Refresh orders after a short delay to update UI
      setTimeout(() => requestOpenOrders(), 1000);
  };

  const modifyOrder = (orderId: number, newPrice: number) => {
      if (!ib) return;
      const orderData = cachedOpenOrders.find(o => o.orderId === orderId);
      if (!orderData || !orderData.contract) {
          console.error(`Cannot modify order ${orderId}: Order or Contract not found in cache.`);
          broadcast({ type: 'error', payload: `无法修改订单 ${orderId}: 找不到订单信息` });
          return;
      }

      console.log(`IBKR Manager: Modifying order ${orderId} (Client ${orderData.clientId}) to new price ${newPrice}... Current ClientID: ${CLIENT_ID}`);
      
      if (orderData.clientId !== CLIENT_ID) {
          console.warn(`WARNING: Attempting to modify order belonging to Client ${orderData.clientId} while connected as Client ${CLIENT_ID}. Switching to Cancel & Replace strategy.`);
          
          // Cancel the old order
          ib.cancelOrder(orderId);
          
          // Place a NEW order with the new price
          if (nextOrderId) {
              const newOrder: Order = {
                  action: orderData.action === 'BUY' ? OrderAction.BUY : OrderAction.SELL,
                  orderType: OrderType.LMT,
                  lmtPrice: newPrice,
                  totalQuantity: orderData.totalQuantity,
                  transmit: true
              };
              
              // Delay slightly to allow cancel to propagate (best effort)
              setTimeout(() => {
                  if (nextOrderId) {
                      console.log(`IBKR Manager: Placing REPLACEMENT order with ID ${nextOrderId}...`);
                      ib!.placeOrder(nextOrderId, orderData.contract, newOrder);
                      nextOrderId!++;
                      // Refresh orders
                      setTimeout(() => requestOpenOrders(), 1000);
                  }
              }, 500);
          } else {
              console.error('Cannot place replacement order: nextOrderId not available.');
              broadcast({ type: 'error', payload: `无法替换订单: 未获取到有效的 Order ID。请稍后再试。` });
              // Try to get a new ID for next time
              ib.reqIds(1);
          }
          return;
      }
      
      const newOrder: Order = {
          action: orderData.action === 'BUY' ? OrderAction.BUY : OrderAction.SELL,
          orderType: OrderType.LMT,
          lmtPrice: newPrice,
          totalQuantity: orderData.totalQuantity,
          transmit: true
      };

      ib.placeOrder(orderId, orderData.contract, newOrder);
      // Refresh orders
      setTimeout(() => requestOpenOrders(), 1000);
  };

  const executeTrade = (action: 'BUY' | 'SELL', quantity: number, price: number) => {
    // 模拟交易模式：如果无法获取 Order ID (权限受限)，则仅在本地模拟成交
    const isInternalSim = !nextOrderId;
    
    if (!ib) {
      console.error('Cannot execute trade: IB not connected.');
      return;
    }

    // 注意：这里的 "API_ORDER" 指的是通过 API 发送指令给 IBKR。
    // 如果你的 IBKR 软件 (TWS/Gateway) 登录的是模拟账户 (Paper Trading)，那么这就是一笔虚拟交易。
    // 如果登录的是实盘账户，这就是一笔真实交易。
    console.log(`EXECUTING TRADE (${isInternalSim ? 'INTERNAL_SIM' : 'API_ORDER'}): ${action} ${quantity} ${currentContract.symbol} @ ${price}`);

    if (!isInternalSim && nextOrderId) {
      const order: Order = {
        action: action === 'BUY' ? OrderAction.BUY : OrderAction.SELL,
        orderType: price ? OrderType.LMT : OrderType.MKT,
        lmtPrice: price,
        totalQuantity: quantity,
        transmit: true,
      };
      ib.placeOrder(nextOrderId, currentContract, order);
      nextOrderId++; // Increment for next order
    } else {
      console.log('⚠️ Trading permission denied or Order ID missing. Executing in SIMULATION mode.');
      
      // In Simulation Mode, we manually add the trade to history so it shows up in the log
      const simTrade = {
          id: `sim-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          orderId: 0,
          permId: 0,
          time: new Date().toISOString().replace(/[-T:]/g, '').slice(0, 14), // YYYYMMDDHHMMSS
          symbol: currentContract.symbol,
          side: action === 'BUY' ? 'BOT' : 'SLD', // IBKR uses BOT/SLD
          quantity: quantity,
          price: price,
          pnl: 0 // PnL is usually calculated on exit or by account, but for single execution it's 0 unless it's a closing trade with known basis. 
                 // For simplicity in sim, we leave it 0 here, or calculate if closing.
      };

      // If closing, try to calculate PnL for display
      if (action !== 'BUY' && activeTrade) {
          simTrade.pnl = (price - activeTrade.entryPrice) * quantity;
      }

      cachedTradeHistory.push(simTrade);
      cachedTradeHistory.sort((a, b) => b.time.localeCompare(a.time));
      broadcast({ type: 'trade_history', payload: cachedTradeHistory });
    }

    // Update local state (Both Real and Simulated trades update the UI)
    if (action === 'BUY') {
      activeTrade = {
        symbol: currentContract.symbol,
        entryPrice: price,
        quantity: quantity,
        time: Date.now(),
      };
      broadcast({ type: 'trade_update', payload: { status: 'OPEN', trade: activeTrade, isSimulation: isInternalSim } });
    } else {
      let profit = 0;
      let entryPrice = 0;

      if (activeTrade) {
        profit = (price - activeTrade.entryPrice) * quantity;
        entryPrice = activeTrade.entryPrice;
        console.log(`Trade Closed. Profit: ${profit}`);
      }

      broadcast({ 
        type: 'trade_update', 
        payload: { 
          status: 'CLOSED', 
          trade: {
            symbol: currentContract.symbol,
            quantity: quantity,
            exitPrice: price,
            entryPrice: entryPrice,
            pnl: profit
          },
          isSimulation: isInternalSim 
        } 
      });
      activeTrade = null;
    }
  };

  let lastProcessedBarTime = 0;

  const monitorStrategy = (currentPrice: number) => {
    if (!isAutoTrading || !activeStrategyProvider) return;

    // Special handling for Three Forces PO Strategy
    if (activeStrategyProvider === 'ThreeForcesPO') {
        if (!cachedHistoricalData || cachedHistoricalData.length < 50) return;

        // 1. Exit Logic (Real-time check on every tick)
        if (activeTrade) {
            // Check SL/TP if they exist
            if (activeTrade.sl && activeTrade.tp) {
                if (activeTrade.side === 'BUY') { // Long
                     if (currentPrice <= activeTrade.sl) {
                         console.log(`Stop Loss Triggered: ${currentPrice} <= ${activeTrade.sl}`);
                         executeTrade('SELL', activeTrade.quantity, currentPrice);
                     } else if (currentPrice >= activeTrade.tp) {
                         console.log(`Take Profit Triggered: ${currentPrice} >= ${activeTrade.tp}`);
                         executeTrade('SELL', activeTrade.quantity, currentPrice);
                     }
                } else if (activeTrade.side === 'SELL') { // Short
                    if (currentPrice >= activeTrade.sl) {
                        console.log(`Stop Loss Triggered: ${currentPrice} >= ${activeTrade.sl}`);
                        executeTrade('BUY', activeTrade.quantity, currentPrice);
                    } else if (currentPrice <= activeTrade.tp) {
                        console.log(`Take Profit Triggered: ${currentPrice} <= ${activeTrade.tp}`);
                        executeTrade('BUY', activeTrade.quantity, currentPrice);
                    }
                }
            } else {
                // Fallback to fixed percentage if no SL/TP stored
                const profitPct = (currentPrice - activeTrade.entryPrice) / activeTrade.entryPrice;
                if (profitPct <= -0.005) executeTrade('SELL', activeTrade.quantity, currentPrice); 
            }
        } 
        // 2. Entry Logic (Check only when new bar completes)
        else {
            const lastBar = cachedHistoricalData[cachedHistoricalData.length - 1];
            const prevBar = cachedHistoricalData[cachedHistoricalData.length - 2];
            
            // Only process once per bar
            if (lastBar.time <= lastProcessedBarTime) return;
            
            // Calculate Indicators
            const closes = cachedHistoricalData.map(d => d.close);
            const highs = cachedHistoricalData.map(d => d.high);
            const lows = cachedHistoricalData.map(d => d.low);
            const volumes = cachedHistoricalData.map(d => d.volume || 0);

            const ema20 = calculateEMA(closes, 20);
            const ema50 = calculateEMA(closes, 50);
            const rsi = calculateRSI(closes, 14);
            const macd = calculateMACD(closes);
            const atr = calculateATR(highs, lows, closes, 14);
            const volSma = calculateSMA(volumes, 20);

            const i = cachedHistoricalData.length - 1; // Index of last completed bar
            const riskATR = atr[i-1] || 1.0;

            // Long Entry
            const trendLong = lastBar.close > ema20[i] && ema20[i] > ema50[i];
            const momLong = macd.histogram[i] > 0;
            const strLong = rsi[i] > 50 && rsi[i] < 75;
            const poLong = lastBar.close > prevBar.high;
            const volLong = lastBar.volume > volSma[i];

            if (trendLong && momLong && strLong && poLong && volLong) {
                console.log(`Entry Signal (ThreeForcesPO): LONG @ ${lastBar.close}`);
                const sl = lastBar.close - (1.5 * riskATR);
                const tp = lastBar.close + (3.0 * riskATR);
                
                executeTrade('BUY', 100, currentPrice); 
                
                if (activeTrade) {
                    activeTrade.sl = sl;
                    activeTrade.tp = tp;
                    activeTrade.side = 'BUY';
                }
                lastProcessedBarTime = lastBar.time;
                return;
            }

            // Short Entry
            const trendShort = lastBar.close < ema20[i] && ema20[i] < ema50[i];
            const momShort = macd.histogram[i] < 0;
            const strShort = rsi[i] > 25 && rsi[i] < 50;
            const poShort = lastBar.close < prevBar.low;
            const volShort = lastBar.volume > volSma[i];

            if (trendShort && momShort && strShort && poShort && volShort) {
                console.log(`Entry Signal (ThreeForcesPO): SHORT @ ${lastBar.close}`);
                const sl = lastBar.close + (1.5 * riskATR);
                const tp = lastBar.close - (3.0 * riskATR);

                executeTrade('SELL', 100, currentPrice);
                
                if (activeTrade) {
                    activeTrade.sl = sl;
                    activeTrade.tp = tp;
                    activeTrade.side = 'SELL';
                }
                lastProcessedBarTime = lastBar.time;
                return;
            }
            
            lastProcessedBarTime = lastBar.time;
        }
        return;
    }

    if (!cachedStrategies[activeStrategyProvider]) return;
    
    const strategy = cachedStrategies[activeStrategyProvider];

    // Simple Momentum Logic for Real-time (AI Strategies)
    if (!activeTrade) {
      // Entry Logic
      if (!cachedHistoricalData || cachedHistoricalData.length === 0) return;
      
      // Determine reference bar for momentum calculation
      // Default to 1 bar ago if not specified
      const lookback = strategy.entryMomentumBars || 1;
      if (cachedHistoricalData.length <= lookback) return;
      
      const refBar = cachedHistoricalData[cachedHistoricalData.length - lookback];
      
      if (refBar && refBar.close > 0) {
          const momentum = (currentPrice - refBar.close) / refBar.close;
          
          // Debug log (throttle to avoid spam)
          // if (Math.random() < 0.01) console.log(`DEBUG: AI Strategy Momentum: ${momentum.toFixed(5)} (Threshold: ${strategy.entryMomentumPercentage})`);

          if (momentum > strategy.entryMomentumPercentage) {
            console.log(`Entry Signal (${activeStrategyProvider}): Momentum ${momentum.toFixed(5)} > ${strategy.entryMomentumPercentage}`);
            executeTrade('BUY', 100, currentPrice); // Use standard quantity 100
            
            activeTrade = { 
                symbol: currentContract.symbol, 
                entryPrice: currentPrice, 
                quantity: 100, 
                time: Date.now(), 
                side: 'BUY' 
            };
            broadcast({ type: 'trade_update', payload: { status: 'OPEN', trade: activeTrade } });
          }
      }
    } else {
      // Exit Logic
      const profitPct = (currentPrice - activeTrade.entryPrice) / activeTrade.entryPrice;
      
      if (profitPct >= strategy.takeProfitPercentage) {
        console.log(`Take Profit Signal: ${profitPct.toFixed(4)} >= ${strategy.takeProfitPercentage}`);
        executeTrade('SELL', activeTrade.quantity, currentPrice);
      } else if (profitPct <= -strategy.stopLossPercentage) {
        console.log(`Stop Loss Signal: ${profitPct.toFixed(4)} <= -${strategy.stopLossPercentage}`);
        executeTrade('SELL', activeTrade.quantity, currentPrice);
      }
    }
  };

  const requestData = () => {
    if (!ib) return;
    
    // Check if we need a full download or just an update
    let needsFullDownload = false;
    
    if (!cachedHistoricalData || cachedHistoricalData.length === 0) {
        needsFullDownload = true;
    } else {
        // Check if data starts from Jan 2025
        const firstBarTime = cachedHistoricalData[0].time; 
        if (firstBarTime > '20250110') {
            console.log(`IBKR Manager: Local data starts late (${firstBarTime}). Forcing Full Download...`);
            needsFullDownload = true;
        }
        // Check if volume is missing (from old data format)
        if (cachedHistoricalData[0].volume === undefined) {
             console.log(`IBKR Manager: Local data missing volume. Forcing Full Download...`);
             needsFullDownload = true;
        }

        // Check if data starts from Jan 2025 (Allowing a few days buffer for holidays)
        // If the first record is later than Jan 10th, we assume missing head data.
        if (!needsFullDownload && cachedHistoricalData.length > 0) {
            const firstBarTime = cachedHistoricalData[0].time; // YYYYMMDD...
            if (firstBarTime > '20250110') {
                console.log(`IBKR Manager: Local data starts late (${firstBarTime}). Missing Jan data. Triggering Gap Fill...`);
                needsFullDownload = true;
                // DO NOT DELETE FILE. We will fill the gaps.
            }
        }

        // Check if data ends significantly in the past (> 3 days), implying incomplete download
        if (!needsFullDownload) {
            const lastBar = cachedHistoricalData[cachedHistoricalData.length - 1];
            const lastDateStr = lastBar.time; // YYYYMMDD  HH:mm:ss
            const lastYear = parseInt(lastDateStr.substring(0, 4));
            const lastMonth = parseInt(lastDateStr.substring(4, 6)) - 1;
            const lastDay = parseInt(lastDateStr.substring(6, 8));
            const lastDate = new Date(lastYear, lastMonth, lastDay);
            
            const now = new Date();
            const diffTime = Math.abs(now.getTime() - lastDate.getTime());
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)); 
            
            if (diffDays > 3) {
                 console.log(`IBKR Manager: Local data ends at ${lastDateStr} (${diffDays} days ago). Triggering Gap Fill...`);
                 needsFullDownload = true;
            }
        }
    }

    if (needsFullDownload) {
        console.log('IBKR Manager: Starting Smart Gap Fill Download for 2025...');
        isFullDownloadMode = true;
        
        // Initialize buffer with existing data to preserve what we have
        tempHistoryBuffer = [...cachedHistoricalData];
        
        // Determine existing range coverage
        let existingStart = 0;
        let existingEnd = 0;
        
        if (cachedHistoricalData.length > 0) {
             const parseTime = (t: string) => {
                 const y = parseInt(t.substring(0, 4));
                 const m = parseInt(t.substring(4, 6)) - 1;
                 const d = parseInt(t.substring(6, 8));
                 return new Date(y, m, d).getTime();
             };
             existingStart = parseTime(cachedHistoricalData[0].time);
             existingEnd = parseTime(cachedHistoricalData[cachedHistoricalData.length - 1].time);
             console.log(`IBKR Manager: Existing Data Range: ${new Date(existingStart).toISOString()} -> ${new Date(existingEnd).toISOString()}`);
        }

        // Generate WEEKLY chunks for 2025
        downloadQueue = [];
        const startDate = new Date('2025-01-01T00:00:00');
        const endDate = new Date('2026-01-01T00:00:00');
        
        let current = new Date(startDate);
        const now = new Date();

        while (current < endDate) {
            // Calculate End Date: +1 Week
            let nextWeek = new Date(current);
            nextWeek.setDate(nextWeek.getDate() + 7);
            
            const chunkStart = current.getTime();
            const chunkEnd = nextWeek.getTime();
            
            // Check if this chunk is already fully covered by existing data
            // We add a small buffer (1 day) to avoid edge case overlaps causing redownloads
            const buffer = 24 * 60 * 60 * 1000; 
            const isCovered = existingStart > 0 && (existingStart <= (chunkStart + buffer) && existingEnd >= (chunkEnd - buffer));
            
            if (!isCovered) {
                // Format as YYYYMMDD HH:mm:ss
                const yyyy = nextWeek.getFullYear();
                const mm = String(nextWeek.getMonth() + 1).padStart(2, '0');
                const dd = String(nextWeek.getDate()).padStart(2, '0');
                const endDateTime = `${yyyy}${mm}${dd} 00:00:00`;
                
                if (nextWeek > now) {
                    // If chunk ends in future, download up to NOW
                    downloadQueue.push({ endDateTime: '', duration: '1 W' });
                    break; 
                } else {
                    downloadQueue.push({ endDateTime, duration: '1 W' });
                }
            } else {
                // console.log(`Skipping chunk ${current.toISOString()} (Already covered)`);
            }
            
            current = nextWeek;
            if (current > now) break;
        }
        
        console.log(`IBKR Manager: Generated ${downloadQueue.length} missing chunks to download.`);
        
        // Estimate total chunks (52 weeks)
        totalDownloadChunks = 52; 
        
        if (downloadQueue.length > 0) {
             processNextDownload();
        } else {
             console.log('IBKR Manager: Data appears up to date (All gaps filled). Switching to update mode.');
             isFullDownloadMode = false;
             isDownloadingHistory = false;
             requestData(); 
        }

    } else {
        // Update Mode
        console.log(`IBKR Manager: Local data found (${cachedHistoricalData.length} bars). Checking for updates...`);
        const lastBar = cachedHistoricalData[cachedHistoricalData.length - 1];
        console.log(`IBKR Manager: Requesting update since ${lastBar.time}...`);
        
        isFullDownloadMode = false;
        // Request 1 Month ending now to be safe and cover gaps
        ib.reqHistoricalData(
            2,
            currentContract,
            '',
            '1 M', 
            '1 min',
            'TRADES',
            1,
            1,
            false 
        );
    }
    
    // Request real-time data immediately
    console.log(`IBKR Manager: Subscribing to real-time market data for ${currentContract.symbol}...`);
    ib.cancelMktData(1); // Cancel existing subscription to avoid 322 error
    ib.reqMktData(1, currentContract, '', false, false);
  };

  let currentDownloadChunk: { endDateTime: string, duration: string } | null = null;
  let currentDownloadRetries = 0;
  let integrityCheckPasses = 0;

  const verifyIntegrity = () => {
      console.log(`IBKR Manager: Verifying data integrity (Pass ${integrityCheckPasses + 1})...`);
      if (integrityCheckPasses >= 2) {
          console.log('IBKR Manager: Max integrity checks reached. Assuming data is as complete as possible.');
          return false;
      }
      
      if (!cachedHistoricalData || cachedHistoricalData.length === 0) return false;

      const sorted = [...cachedHistoricalData].sort((a, b) => a.time.localeCompare(b.time));
      const gaps: { endDateTime: string, duration: string }[] = [];
      
      const parseTime = (t: string) => {
          const y = parseInt(t.substring(0, 4));
          const m = parseInt(t.substring(4, 6)) - 1;
          const d = parseInt(t.substring(6, 8));
          return new Date(y, m, d).getTime();
      };

      for (let i = 1; i < sorted.length; i++) {
          const prevTime = parseTime(sorted[i-1].time);
          const currTime = parseTime(sorted[i].time);
          const diffMs = currTime - prevTime;
          const diffDays = diffMs / (1000 * 60 * 60 * 24);

          // If gap is larger than 5 days (catching missing weeks)
          if (diffDays > 5) {
              console.log(`IBKR Manager: Found data gap > 5 days: ${sorted[i-1].time} -> ${sorted[i].time}`);
              
              // Request data ending at the START of the next available chunk
              // This fills the gap backwards from the future point
              // Format: YYYYMMDD HH:mm:ss
              const nextChunkStart = sorted[i].time.substring(0, 8) + ' 00:00:00';
              
              gaps.push({
                  endDateTime: nextChunkStart,
                  duration: '1 W' 
              });
          }
      }

      if (gaps.length > 0) {
          console.log(`IBKR Manager: Integrity check failed. Found ${gaps.length} gaps. Scheduling redownload...`);
          downloadQueue = gaps;
          totalDownloadChunks += gaps.length;
          tempHistoryBuffer = sorted; // Keep existing data
          integrityCheckPasses++;
          processNextDownload(); // Restart
          return true; 
      }
      
      console.log('IBKR Manager: Data integrity verified. No major gaps found.');
      return false; 
  };

  const processNextDownload = (retry = false) => {
      if (!retry) {
          if (downloadQueue.length === 0) {
              console.log('IBKR Manager: All download chunks completed.');
              
              // Final Save & Merge
              if (tempHistoryBuffer.length > 0) {
                  cachedHistoricalData = tempHistoryBuffer;
                  cachedHistoricalData.sort((a, b) => a.time.localeCompare(b.time));
                  
                  try {
                    fs.writeFileSync(DATA_FILE_PATH, JSON.stringify(cachedHistoricalData, null, 2));
                    console.log(`Data successfully saved to ${DATA_FILE_PATH} (${cachedHistoricalData.length} bars)`);
                  } catch (e) {
                    console.error(`Error saving data to file:`, e);
                  }
              }

              // Perform Integrity Check
              if (verifyIntegrity()) {
                  return; // Download restarted to fill gaps
              }

              isDownloadingHistory = false;
              isFullDownloadMode = false;
              
              broadcast({ type: 'historical_data', payload: cachedHistoricalData });
              broadcast({ type: 'download_progress', payload: null });
              tempHistoryBuffer = [];
              return;
          }

          currentDownloadChunk = downloadQueue.shift() || null;
          currentDownloadRetries = 0;
      }

      if (currentDownloadChunk) {
          const progress = totalDownloadChunks > 0 ? Math.round(((totalDownloadChunks - downloadQueue.length - 1) / totalDownloadChunks) * 100) : 0;
          console.log(`IBKR Manager: Downloading chunk (Attempt ${currentDownloadRetries + 1}) -> End: ${currentDownloadChunk.endDateTime || 'NOW'}, Duration: ${currentDownloadChunk.duration} (${progress}%)`);
          
          broadcast({ 
              type: 'download_progress', 
              payload: { 
                  progress, 
                  current: currentDownloadChunk.endDateTime || 'Current Week', 
                  total: totalDownloadChunks,
                  remaining: downloadQueue.length + 1
              } 
          });

          isDownloadingHistory = true;
          
          ib?.reqHistoricalData(
            2,
            currentContract,
            currentDownloadChunk.endDateTime,
            currentDownloadChunk.duration,
            '1 min',
            'TRADES',
            1,
            1,
            false
          );
      }
  };

  // --- AI Analysis Logic ---
  const getAIAnalyses = async (data: any[], models: string[] = ['deepseek', 'gemini']) => {
    // Reset strategies but keep built-in ones
    cachedStrategies = {
      'Three Forces PO': {
          name: 'ThreeForcesPO',
          emaFast: 20,
          emaSlow: 50,
          rsiPeriod: 14,
          rsiOverbought: 75,
          rsiOversold: 25,
          stopLoss: 0.5,
          takeProfit: 1.0
      },
      'CCI_Reversal': {
          name: 'CCI_Reversal',
          period: 10,
          overbought: 100,
          oversold: -100,
          stopLoss: 0.5,
          takeProfit: 1.0
      }
    };

    // --- 数据预处理与降维优化 ---
    
    // 1. 计算技术指标 (简化版，避免引入重型库)
    const calculateSMA = (period: number, values: number[]) => {
      if (values.length < period) return null;
      const slice = values.slice(-period);
      const sum = slice.reduce((a, b) => a + b, 0);
      return sum / period;
    };

    const closes = data.map(d => d.close);
    // const volumes = data.map(d => d.volume || 0); // 假设有 volume，如果没有则为 0
    
    // 计算关键指标
    const lastClose = closes[closes.length - 1];
    const sma20 = calculateSMA(20, closes);
    const sma50 = calculateSMA(50, closes);
    const sma200 = calculateSMA(200, closes); // 长期趋势线
    
    // 计算波动率 (ATR 简化版: 最近20根K线的平均高低差)
    const ranges = data.slice(-20).map(d => d.high - d.low);
    const avgRange = ranges.reduce((a, b) => a + b, 0) / ranges.length;
    const volatilityPct = (avgRange / lastClose * 100).toFixed(3) + '%';

    // 2. 构建多周期上下文数据
    // 宏观趋势：每隔 60 分钟抽样一次 (模拟小时线)
    const hourlyTrend = data.filter((_, index) => index % 60 === 0).slice(-24).map(d => ({
        t: d.time.split(' ')[1] || d.time, // 只保留时间部分简化 Token
        c: d.close
    }));

    // 微观波动：最近 60 分钟的完整数据 (用于精确入场)
    const recentPriceAction = data.slice(-60).map(d => ({
        t: d.time.split(' ')[1] || d.time,
        o: d.open,
        h: d.high,
        l: d.low,
        c: d.close,
        // v: d.volume
    }));

    // 构建精简但信息量巨大的 Prompt 数据包
    const marketContext = {
        symbol: currentContract.symbol,
        current_price: lastClose,
        volatility_atr_20: volatilityPct,
        trend_indicators: {
            sma20: sma20 ? sma20.toFixed(2) : 'N/A',
            sma50: sma50 ? sma50.toFixed(2) : 'N/A',
            sma200: sma200 ? sma200.toFixed(2) : 'N/A',
            trend_status: sma20 && sma50 ? (sma20 > sma50 ? 'Bullish (Short-term)' : 'Bearish (Short-term)') : 'Unknown'
        },
        macro_trend_24h: hourlyTrend, // 过去24小时的大致走势
        micro_action_60m: recentPriceAction // 最近1小时的精细走势
    };

    const sharedPrompt = `你是一位顶级的华尔街高频交易员，擅长利用股票的短期波动进行剥头皮（Scalping）交易。
    
当前任务：基于以下提供的 ${currentContract.symbol} 市场综合数据（包含趋势指标、波动率、宏观趋势和微观K线），制定一个高胜率的**分钟级波动突破策略**。

数据概览：
${JSON.stringify(marketContext, null, 2)}

目标：
1. **捕捉波动**：在价格快速波动时迅速进场。
2. **快进快出**：持仓时间极短（通常几分钟），避免长期持仓风险。
3. **确保盈利**：通过高胜率和严格的盈亏比来实现整体盈利。

你的回复**必须**是一个纯粹的JSON对象，不包含任何额外的解释或Markdown标记。JSON对象应包含两个键： "strategy_description" 和 "strategy_parameters"。

1.  **"strategy_description"**: (字符串) 一段用中文描述的策略说明。请结合 SMA 均线状态和 ATR 波动率，解释为何选择这组参数。
2.  **"strategy_parameters"**: (对象) 策略参数，必须包含：
    *   \`entryMomentumPercentage\` (数字): 入场动量阈值。建议范围 0.0005 (0.05%) 到 0.003 (0.3%)。如果波动率高，应适当调大阈值以过滤噪音。
    *   \`entryMomentumBars\` (整数): 计算动量的K线周期。建议 1 到 3 根K线。
    *   \`takeProfitPercentage\` (数字): 止盈百分比。建议参考 ATR 的 1-2 倍。
    *   \`stopLossPercentage\` (数字): 止损百分比。应小于或等于止盈的一半。

请根据数据分析并生成最优参数。
`;

    const analysisPromises = [];

    // 辅助函数：清理 JSON 字符串
    const cleanJson = (text: string) => {
      return text.replace(/```json\n?|```/g, '').trim();
    };

    // 1. DeepSeek (OpenAI Compatible)
    if (env.DEEPSEEK_API_KEY && models.includes('deepseek')) {
      analysisPromises.push((async () => {
        try {
          console.log('IBKR Manager: Requesting analysis from DeepSeek...');
          const deepseek = new OpenAI({
            apiKey: env.DEEPSEEK_API_KEY,
            baseURL: "https://api.deepseek.com",
          });
          const completion = await deepseek.chat.completions.create({
            messages: [{ role: 'user', content: sharedPrompt }],
            model: "deepseek-chat",
            stream: false
          });
          const responseText = completion.choices[0].message.content ?? '{}';
          
          try {
            const result = JSON.parse(cleanJson(responseText));
            const providerName = 'DeepSeek';
            cachedStrategies[providerName] = result.strategy_parameters;
            console.log(`IBKR Manager: Cached strategy from ${providerName}.`);
            return { provider: providerName, analysis: result.strategy_description };
          } catch (e) {
            console.error('Failed to parse DeepSeek response:', e);
            return { provider: 'DeepSeek', analysis: `AI返回了无效的JSON格式: ${responseText}` };
          }
        } catch (e: any) {
          console.error('DeepSeek analysis failed:', e);
          return { provider: 'DeepSeek', analysis: '分析失败，请检查API密钥。' };
        }
      })());
    }

    // 2. Google Gemini
    if (env.GEMINI_API_KEY && models.includes('gemini')) {
      analysisPromises.push((async () => {
        const modelName = env.GEMINI_MODEL || 'gemini-2.0-flash';
        console.log(`IBKR Manager: Requesting analysis from Google Gemini (${modelName})...`);

        // 定义一个直接调用 REST API 的函数作为备选方案
        const callGeminiDirectly = async (prompt: string) => {
          console.log('IBKR Manager: Attempting direct REST API call to Gemini...');
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${env.GEMINI_API_KEY}`;
          
          const fetchOptions: any = {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              contents: [{
                parts: [{ text: prompt }]
              }],
              generationConfig: {
                response_mime_type: "application/json"
              }
            })
          };

          // 显式传递 dispatcher，确保代理生效
          if (globalDispatcher) {
             fetchOptions.dispatcher = globalDispatcher;
          }

          const response = await fetch(url, fetchOptions);

          if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Direct API call failed: ${response.status} ${response.statusText} - ${errorText}`);
          }

          const data = await response.json();
          // Gemini API response structure
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text) throw new Error('Empty response from Gemini Direct API');
          return text;
        };

        try {
          // 尝试使用 SDK
          const genAI = new GoogleGenerativeAI(env.GEMINI_API_KEY);
          const model = genAI.getGenerativeModel({ 
            model: modelName,
            generationConfig: { responseMimeType: "application/json" }
          });
          
          let responseText;
          
          try {
             const result = await model.generateContent(sharedPrompt);
             const response = await result.response;
             responseText = response.text();
          } catch (sdkError: any) {
             console.warn(`IBKR Manager: Gemini SDK failed (${sdkError.message}). Switching to direct REST API...`);
             // 如果 SDK 失败 (例如 fetch failed)，尝试直接调用
             responseText = await callGeminiDirectly(sharedPrompt);
          }
          
          try {
            const resultJson = JSON.parse(cleanJson(responseText));
            const providerName = `Gemini (${modelName})`;
            cachedStrategies[providerName] = resultJson.strategy_parameters;
            console.log(`IBKR Manager: Cached strategy from ${providerName}.`);
            return { provider: providerName, analysis: resultJson.strategy_description };
          } catch (e) {
             console.error('Failed to parse Gemini response:', e);
             return { provider: `Gemini (${modelName})`, analysis: `Gemini 返回了无效的JSON: ${responseText}` };
          }
        } catch (e: any) {
          console.error('Google Gemini analysis failed:', e);
          if (e.cause) console.error('Failure cause:', e.cause);
          
          let errorMsg = e.message || e.toString();
          if (errorMsg.includes('429') || errorMsg.includes('Quota exceeded')) {
            errorMsg = 'API 配额已耗尽 (429)。请检查 Google AI Studio 的配额限制或稍后重试。';
          } else if (errorMsg.includes('404')) {
            errorMsg = '模型未找到 (404)。可能是模型名称错误或该 API Key 无权访问此模型。';
          } else if (errorMsg.includes('503') || errorMsg.includes('overloaded')) {
             errorMsg = '服务暂时过载 (503)。Google 服务器繁忙，请稍后重试。';
          } else if (errorMsg.includes('fetch failed')) {
             errorMsg = '网络连接失败 (Fetch Failed)。请检查代理设置 (HTTPS_PROXY) 是否正确，或代理软件是否运行。';
          } else if (errorMsg.includes('User location is not supported')) {
             errorMsg = '所在地区不支持此 API (400)。您的代理可能连接到了 Gemini 不支持的地区 (如香港)。请切换代理节点至美国、新加坡或日本。';
          }
          return { provider: 'Gemini', analysis: `Gemini 分析失败: ${errorMsg}` };
        }
      })());
    }

    // 3. Anthropic Claude
    if (env.ANTHROPIC_API_KEY) {
      analysisPromises.push((async () => {
        try {
          const modelName = env.ANTHROPIC_MODEL || 'claude-4-5-sonnet-20251022';
          console.log(`IBKR Manager: Requesting analysis from Anthropic Claude (${modelName})...`);
          
          const anthropic = new Anthropic({
            apiKey: env.ANTHROPIC_API_KEY,
            // 如果需要通过代理访问，undici 的 setGlobalDispatcher 通常已经处理了全局 fetch
            // 但 Anthropic SDK 可能需要显式配置 agent，如果全局 fetch 没生效的话。
            // 目前 undici 全局代理应该足够。
          });

          const msg = await anthropic.messages.create({
            model: modelName,
            max_tokens: 4096,
            messages: [{ role: "user", content: sharedPrompt }],
          });

          const responseText = msg.content[0].type === 'text' ? msg.content[0].text : '';

          try {
            const resultJson = JSON.parse(cleanJson(responseText));
            const providerName = `Claude (${modelName})`;
            cachedStrategies[providerName] = resultJson.strategy_parameters;
            console.log(`IBKR Manager: Cached strategy from ${providerName}.`);
            return { provider: providerName, analysis: resultJson.strategy_description };
          } catch (e) {
             console.error('Failed to parse Claude response:', e);
             return { provider: `Claude (${modelName})`, analysis: `Claude 返回了无效的JSON: ${responseText}` };
          }
        } catch (e: any) {
          console.error('Anthropic Claude analysis failed:', e);
          return { provider: 'Claude', analysis: `Claude 分析失败: ${e.message || e.toString()}` };
        }
      })());
    }

    if (analysisPromises.length === 0) {
      return [{ provider: 'System', analysis: '未配置任何AI模型的API密钥，请检查 .env 文件。' }];
    }
    
    try {
      const results = await Promise.all(analysisPromises);
      console.log('IBKR Manager: All AI analyses are complete.');
      return results.filter(r => r !== null);
    } catch (e) {
      console.error('Error during parallel AI analysis fetching:', e);
      return [{ provider: 'System', analysis: '获取AI分析时发生未知错误。' }];
    }
  };

  const runBacktest = (data: any[], strategyParams?: any, strategyDescription?: string): any => {
    console.log('Backtest running with parameters:', strategyParams || 'default');
    
    let trades: any[] = [];
    let inPosition = false;
    let entryPrice = 0;
    let positionType: 'LONG' | 'SHORT' | null = null;
    let balance = 100000;
    const initialBalance = balance;
    let balanceHistory = [{ time: data[0]?.time, balance: initialBalance }];

    // Check if using Three Forces PO Strategy
    if (strategyParams && strategyParams.name === 'ThreeForcesPO') {
        const closes = data.map(d => d.close);
        const highs = data.map(d => d.high);
        const lows = data.map(d => d.low);
        const volumes = data.map(d => d.volume || 0);

        const ema20 = calculateEMA(closes, strategyParams.emaFast || 20);
        const ema50 = calculateEMA(closes, strategyParams.emaSlow || 50);
        const rsi = calculateRSI(closes, strategyParams.rsiPeriod || 14);
        const macd = calculateMACD(closes);
        const atr = calculateATR(highs, lows, closes, 14);
        const volSma = calculateSMA(volumes, 20);
        
        const startIdx = Math.max(50, strategyParams.emaSlow || 50); // Need enough data for indicators

        // Dynamic State for Trailing Stop (Optional, but let's stick to fixed ATR targets first)
        let stopLossPrice = 0;
        let takeProfitPrice = 0;

        for (let i = startIdx; i < data.length; i++) {
            const currentBar = data[i];
            const prevBar = data[i-1];
            
            // Exit Logic
            if (inPosition) {
                let exitPrice: number | null = null;
                let exitType: string | null = null;
                let pnl = 0;

                if (positionType === 'LONG') {
                    // Stop Loss
                    if (currentBar.low <= stopLossPrice) {
                        exitPrice = stopLossPrice; // Assume filled at SL
                        // Check if gap down
                        if (currentBar.open < stopLossPrice) exitPrice = currentBar.open;
                        exitType = 'exit-loss';
                    } 
                    // Take Profit
                    else if (currentBar.high >= takeProfitPrice) {
                        exitPrice = takeProfitPrice;
                        // Check if gap up
                        if (currentBar.open > takeProfitPrice) exitPrice = currentBar.open;
                        exitType = 'exit-profit';
                    }
                } else if (positionType === 'SHORT') {
                    // Stop Loss
                    if (currentBar.high >= stopLossPrice) {
                        exitPrice = stopLossPrice;
                        if (currentBar.open > stopLossPrice) exitPrice = currentBar.open;
                        exitType = 'exit-loss';
                    }
                    // Take Profit
                    else if (currentBar.low <= takeProfitPrice) {
                        exitPrice = takeProfitPrice;
                        if (currentBar.open < takeProfitPrice) exitPrice = currentBar.open;
                        exitType = 'exit-profit';
                    }
                }

                if (exitPrice !== null && exitType !== null) {
                    if (positionType === 'LONG') {
                        pnl = (exitPrice - entryPrice) * 100; // Assuming 100 shares
                        balance += pnl;
                    } else {
                        pnl = (entryPrice - exitPrice) * 100;
                        balance += pnl;
                    }
                    inPosition = false;
                    positionType = null;
                    trades.push({ type: exitType, time: currentBar.time, price: exitPrice, profit: pnl });
                    balanceHistory.push({ time: currentBar.time, balance: balance });
                }
            }

            // Entry Logic (Only if not in position)
            if (!inPosition) {
                const currentATR = atr[i-1] || 1.0; // Use previous bar ATR to define risk
                
                // Long Entry
                // 1. Trend: Price > EMA20 > EMA50
                const trendLong = currentBar.close > ema20[i] && ema20[i] > ema50[i];
                // 2. Momentum: MACD Hist > 0
                const momLong = macd.histogram[i] > 0;
                // 3. Strength: 50 < RSI < 75
                const strLong = rsi[i] > 50 && rsi[i] < 75;
                // 4. PO: Breakout (Close > Prev High)
                const poLong = currentBar.close > prevBar.high;
                // 5. Volume: Current Volume > SMA20 Volume (Significant activity)
                const volLong = currentBar.volume > volSma[i];

                if (trendLong && momLong && strLong && poLong && volLong) {
                    inPosition = true;
                    positionType = 'LONG';
                    entryPrice = currentBar.close;
                    
                    // Set Dynamic SL/TP based on ATR
                    stopLossPrice = entryPrice - (1.5 * currentATR);
                    takeProfitPrice = entryPrice + (3.0 * currentATR);

                    trades.push({ type: 'entry', side: 'BUY', time: currentBar.time, price: entryPrice, sl: stopLossPrice, tp: takeProfitPrice });
                } 
                // Short Entry
                else {
                    // 1. Trend: Price < EMA20 < EMA50
                    const trendShort = currentBar.close < ema20[i] && ema20[i] < ema50[i];
                    // 2. Momentum: MACD Hist < 0
                    const momShort = macd.histogram[i] < 0;
                    // 3. Strength: 25 < RSI < 50
                    const strShort = rsi[i] > 25 && rsi[i] < 50;
                    // 4. PO: Breakout (Close < Prev Low)
                    const poShort = currentBar.close < prevBar.low;
                    // 5. Volume
                    const volShort = currentBar.volume > volSma[i];

                    if (trendShort && momShort && strShort && poShort && volShort) {
                        inPosition = true;
                        positionType = 'SHORT';
                        entryPrice = currentBar.close;

                        // Set Dynamic SL/TP based on ATR
                        stopLossPrice = entryPrice + (1.5 * currentATR);
                        takeProfitPrice = entryPrice - (3.0 * currentATR);

                        trades.push({ type: 'entry', side: 'SELL', time: currentBar.time, price: entryPrice, sl: stopLossPrice, tp: takeProfitPrice });
                    }
                }
            }
        }

    } else if (strategyParams && strategyParams.name === 'CCI_Reversal') {
        // CCI Reversal Strategy
        // Buy: CCI(10) crosses below 100 (from >100 to <100)
        // Sell: CCI(10) crosses above -100 (from <-100 to >-100)
        
        const highs = data.map(d => d.high);
        const lows = data.map(d => d.low);
        const closes = data.map(d => d.close);
        const cci = calculateCCI(highs, lows, closes, 10);

        for (let i = 1; i < data.length; i++) {
            const currentBar = data[i];
            const currentCCI = cci[i];
            const prevCCI = cci[i-1];

            // Check for exit first
            if (inPosition) {
                let exitPrice: number | null = null;
                let exitType: string | null = null;

                // Simple fixed TP/SL for testing
                const tpPct = 0.01; // 1%
                const slPct = 0.005; // 0.5%

                if (positionType === 'LONG') {
                    if (currentBar.high >= entryPrice * (1 + tpPct)) {
                        exitPrice = entryPrice * (1 + tpPct);
                        exitType = 'exit-profit';
                    } else if (currentBar.low <= entryPrice * (1 - slPct)) {
                        exitPrice = entryPrice * (1 - slPct);
                        exitType = 'exit-loss';
                    }
                } else if (positionType === 'SHORT') {
                    if (currentBar.low <= entryPrice * (1 - tpPct)) {
                        exitPrice = entryPrice * (1 - tpPct);
                        exitType = 'exit-profit';
                    } else if (currentBar.high >= entryPrice * (1 + slPct)) {
                        exitPrice = entryPrice * (1 + slPct);
                        exitType = 'exit-loss';
                    }
                }

                if (exitPrice !== null && exitType !== null) {
                    if (positionType === 'LONG') {
                        balance *= (exitPrice / entryPrice);
                    } else {
                        balance *= (1 + (entryPrice - exitPrice) / entryPrice);
                    }
                    inPosition = false;
                    positionType = null;
                    trades.push({ type: exitType, time: currentBar.time, price: exitPrice, profit: 0 }); // Profit calc simplified
                    balanceHistory.push({ time: currentBar.time, balance: balance });
                }
            }

            // Entry Logic
            if (!inPosition) {
                // Buy Signal: CCI crosses below 100 (prev > 100, curr <= 100)
                if (prevCCI > 100 && currentCCI <= 100) {
                    inPosition = true;
                    positionType = 'LONG';
                    entryPrice = currentBar.close;
                    trades.push({ type: 'entry', side: 'BUY', time: currentBar.time, price: entryPrice });
                }
                // Sell Signal: CCI crosses above -100 (prev < -100, curr >= -100)
                else if (prevCCI < -100 && currentCCI >= -100) {
                    inPosition = true;
                    positionType = 'SHORT';
                    entryPrice = currentBar.close;
                    trades.push({ type: 'entry', side: 'SELL', time: currentBar.time, price: entryPrice });
                }
            }
        }

    } else {
        // Default Momentum Strategy
        const strategy = strategyParams || {
          entryMomentumPercentage: 0.001, // 0.1% 波动即入场
          entryMomentumBars: 1,           // 看最近 1 分钟
          takeProfitPercentage: 0.002,    // 0.2% 止盈 (快进快出)
          stopLossPercentage: 0.001,      // 0.1% 止损 (严格风控)
        };

        for (let i = strategy.entryMomentumBars; i < data.length; i++) {
          const currentBar = data[i];
          const prevBar = data[i - strategy.entryMomentumBars];
          if (!inPosition) {
            const momentum = (currentBar.close - prevBar.close) / prevBar.close;
            if (momentum > strategy.entryMomentumPercentage) {
              inPosition = true;
              positionType = 'LONG';
              entryPrice = currentBar.close;
              trades.push({ type: 'entry', side: 'BUY', time: currentBar.time, price: entryPrice });
            }
          } else {
            let exitPrice: number | null = null;
            let exitType: string | null = null;

            if (currentBar.high >= entryPrice * (1 + strategy.takeProfitPercentage)) {
              exitPrice = entryPrice * (1 + strategy.takeProfitPercentage);
              exitType = 'exit-profit';
            } else if (currentBar.low <= entryPrice * (1 - strategy.stopLossPercentage)) {
              exitPrice = entryPrice * (1 - strategy.stopLossPercentage);
              exitType = 'exit-loss';
            }

            if (exitPrice !== null && exitType !== null) {
              balance *= (exitPrice / entryPrice);
              inPosition = false;
              positionType = null;
              trades.push({ type: exitType, time: currentBar.time, price: exitPrice, profit: (exitPrice / entryPrice) - 1 });
              balanceHistory.push({ time: currentBar.time, balance: balance });
            }
          }
        }
    }

    // If still in position at the end, close it at the last price
    if (inPosition) {
        const lastPrice = data[data.length - 1].close;
        let pnl = 0;
        if (positionType === 'LONG') {
             balance *= (lastPrice / entryPrice);
             pnl = (lastPrice / entryPrice) - 1;
        } else if (positionType === 'SHORT') {
             const factor = 1 + (entryPrice - lastPrice)/entryPrice;
             balance *= factor;
             pnl = factor - 1;
        }
        
        trades.push({ type: 'exit-market', time: data[data.length - 1].time, price: lastPrice, profit: pnl });
        balanceHistory.push({ time: data[data.length - 1].time, balance: balance });
    }


    const totalTrades = trades.filter(t => t.type !== 'entry').length;
    const winningTrades = trades.filter(t => t.type === 'exit-profit').length;
    const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;
    const totalReturn = ((balance - initialBalance) / initialBalance) * 100;

    const result = {
      initialBalance,
      finalBalance: balance,
      totalReturn: totalReturn.toFixed(2),
      totalTrades,
      winningTrades,
      losingTrades: totalTrades - winningTrades,
      winRate: winRate.toFixed(2),
      trades: trades,
      strategy: strategyParams || 'Default',
      strategyDescription: strategyDescription || 'Custom Strategy',
      balanceHistory,
    };
    console.log('Backtest complete');
    return result;
  };

  const setupIBApi = () => {
    if (ib) return;

    ib = new IBApi({
      host: IBKR_HOST,
      port: IBKR_PORT,
      clientId: CLIENT_ID,
    });

    ib.on('error', (err: Error, code: number, reqId: number) => {
      console.error(`IBKR Error:`, err.message, `(Code: ${code})`);
      
      // Handle Download Retries
      if (isDownloadingHistory && reqId === 2) {
          if (code === 162 || code === 504 || code === 502 || code === 322 || code === 200) {
              // 162: Pacing Violation
              // 322: Processing Error
              // 200: No security definition found (should skip?)
              // 504: Not connected
              
              if (currentDownloadRetries < 5) {
                  currentDownloadRetries++;
                  const delay = code === 162 ? 15000 : 5000; // Wait 15s for pacing violation
                  console.log(`IBKR Manager: Download error (Code ${code}). Retrying chunk in ${delay/1000}s (Attempt ${currentDownloadRetries}/5)...`);
                  
                  broadcast({ 
                      type: 'notification', 
                      payload: { message: `下载中断 (Code ${code})，${delay/1000}秒后重试...`, type: 'info' } 
                  });

                  setTimeout(() => {
                      processNextDownload(true); // Retry current chunk
                  }, delay);
                  return;
              } else {
                  console.error('IBKR Manager: Max retries reached for download chunk. Skipping...');
                  broadcast({ 
                      type: 'notification', 
                      payload: { message: `下载失败 (Code ${code})，跳过当前块...`, type: 'error' } 
                  });
                  // Skip to next chunk
                  setTimeout(() => {
                      processNextDownload(false);
                  }, 2000);
                  return;
              }
          }
      }

      let userMessage = `IBKR Error (${code}): ${err.message}`;
      
      // 针对常见连接错误的友好提示
      if (code === 162) {
        userMessage = `连接被拒绝 (Code 162)。请在 IB Gateway "配置" -> "API" -> "设置" 中：\n1. ⚠️ 取消勾选 "只读API" (Read-Only API)。\n2. 尝试将 127.0.0.1 添加到 "受信任的 IP" 列表(如有)。`;
      } else if (code === 502) {
        userMessage = `连接失败 (Code 502)。请确认 IB Gateway 是否已登录，且端口设置为 ${IBKR_PORT}。`;
      } else if (code === 326) {
        userMessage = `Client ID ${CLIENT_ID} 已被使用 (Code 326)。请等待旧连接超时或手动修改代码中的 CLIENT_ID。`;
      } else if (code === 135) {
        userMessage = `无法找到订单 (Code 135)。可能订单已成交或已取消。`;
      } else if (code === 161) {
        userMessage = `取消失败 (Code 161)。订单不可取消。`;
      } else if (code === 201) {
        userMessage = `订单被拒绝 (Code 201)。原因: ${err.message}`;
      } else if (code === 202) {
        // 202 is "Order Canceled", which is not an error but a status message often sent as error/notification
        console.log(`IBKR Notification: Order Canceled (Code 202)`);
        return; // Don't broadcast as error
      }

      broadcast({ type: 'error', payload: userMessage });
    });

    ib.on('disconnected', () => {
      console.log('IBKR Manager: Disconnected from IBKR Gateway/TWS.');
      isConnected = false;
      if (isHistoricalDataRequestCompleted) {
        return;
      }
      console.log('IBKR Manager: Will attempt to reconnect in 5 seconds...');
      reconnectionTimer = setTimeout(connect, 5000);
    });

    ib.on('connected', () => {
      if (isConnected) return;
      isConnected = true;
      isHistoricalDataRequestCompleted = false;
      if (reconnectionTimer) {
        clearTimeout(reconnectionTimer);
        reconnectionTimer = null;
      }
      console.log('IBKR Manager: Successfully connected to IBKR Gateway/TWS.');
      console.log('IBKR Manager: Setting market data type to delayed...');
      ib!.reqMarketDataType(3);
      
      // Request next valid order ID to ensure connection is fully ready
      ib!.reqIds(1);

      requestData();
      requestPositions(); 
      requestExecutions(); // Request trade history on connection
      
      // Subscribe to account updates (might help with triggering order downloads)
      ib!.reqAccountUpdates(true, '');
      
      // Request Account Summary for P&L
      // Note: reqId must be unique. We use a random one or a fixed one.
      ib!.reqAccountSummary(1, 'All', 'NetLiquidation,TotalCashValue,RealizedPnL,UnrealizedPnL');

      // Bind auto open orders
      ib!.reqAutoOpenOrders(true);

      // Request open orders with a slight delay to ensure binding is done
      setTimeout(() => {
          requestOpenOrders();
      }, 1000);
      
      // Periodic refresh of open orders (every 10 seconds)
      setInterval(() => {
          if (isConnected && ib) {
              requestOpenOrders(true); // Silent refresh
          }
      }, 10000);

      // Persistent subscription to TSLA for Global Target P&L
      console.log('IBKR Manager: Subscribing to persistent TSLA market data...');
      ib!.reqMktData(TSLA_TICKER_ID, { symbol: 'TSLA', secType: SecType.STK, exchange: 'SMART', currency: 'USD' }, '', false, false);

      // --- TEST ORDER (AUTO-TRIGGER) - REMOVED AFTER VERIFICATION ---
      // setTimeout(() => {
      //    console.log('TEST: Attempting to place a test order (BUY 1 TSLA MKT) to verify trading capability...');
      //    // Use 0 as price to trigger Market Order logic in executeTrade
      //    executeTrade('BUY', 1, 0); 
      // }, 15000); 
    });

    let historicalDataBuffer: any[] = [];
    ib.on('historicalData', (reqId, date, open, high, low, close, volume, count, WAP) => {
      if (date.includes('finished')) {
        (async () => {
          console.log(`IBKR Manager: Historical data chunk received (${historicalDataBuffer.length} bars).`);
          
          if (isDownloadingHistory) {
              // Accumulate data
              tempHistoryBuffer = [...tempHistoryBuffer, ...historicalDataBuffer];
              
              // INCREMENTAL SAVE: Save progress after each chunk to support resumption
              // Deduplicate before saving
              const existingMap = new Map(tempHistoryBuffer.map(d => [d.time, d]));
              cachedHistoricalData = Array.from(existingMap.values());
              cachedHistoricalData.sort((a, b) => a.time.localeCompare(b.time));
              
              try {
                fs.writeFileSync(DATA_FILE_PATH, JSON.stringify(cachedHistoricalData, null, 2));
                console.log(`IBKR Manager: Incremental save -> ${cachedHistoricalData.length} bars.`);
              } catch (e) {
                console.error(`Error saving incremental data:`, e);
              }

              historicalDataBuffer = [];
              
              // Process next chunk
              // Add a small delay to avoid pacing violation
              setTimeout(() => processNextDownload(), 2000);
              return;
          }
          
          // Normal single request or Update Mode
          if (cachedHistoricalData && cachedHistoricalData.length > 0) {
              // Merge new data with existing cache
              // Deduplicate by time
              const existingMap = new Map(cachedHistoricalData.map(d => [d.time, d]));
              historicalDataBuffer.forEach(d => existingMap.set(d.time, d));
              cachedHistoricalData = Array.from(existingMap.values());
          } else {
              cachedHistoricalData = historicalDataBuffer;
          }
          
          isHistoricalDataRequestCompleted = true;
          cachedHistoricalData.sort((a, b) => a.time.localeCompare(b.time));

          try {
            fs.writeFileSync(DATA_FILE_PATH, JSON.stringify(cachedHistoricalData, null, 2));
            console.log(`Data successfully saved to ${DATA_FILE_PATH} (Total: ${cachedHistoricalData.length} bars)`);
          } catch (e) {
            console.error(`Error saving data to file:`, e);
          }

          broadcast({ type: 'historical_data', payload: cachedHistoricalData });

          if (cachedHistoricalData.length > 0) {
            const latestBar = cachedHistoricalData[cachedHistoricalData.length - 1];
            // Only update lastKnownPrice if we don't have a real-time price yet
            if (!lastKnownPrice) {
                lastKnownPrice = latestBar.close;
                console.log(`IBKR Manager: Sending initial close price -> ${lastKnownPrice}`);
                broadcast({ type: 'last_price', payload: lastKnownPrice });
            }

            // FIX: If this is TSLA, use this initial price as the reference price if not set
            if (currentContract.symbol === 'TSLA' && !tslaRefPrice) {
                console.log(`IBKR Manager: Locking TSLA Reference Price from Historical Data -> ${latestBar.close}`);
                tslaRefPrice = latestBar.close;
                broadcast({ type: 'tsla_ref_price', payload: tslaRefPrice });
            }
          }

          historicalDataBuffer = [];
        })();
      } else {
        // Capture Volume as well
        historicalDataBuffer.push({ time: date, open, high, low, close, volume });
      }
    });

    ib.on('tickPrice', (tickerId, tickType, price) => {
      if (price <= 0) return;

      // Logic to capture TSLA Reference Price (Constant)
      // We want to capture the FIRST valid price we see for TSLA and lock it as the reference.
      // This can come from the persistent TSLA subscription (999) OR the active view subscription (1) if it happens to be TSLA.
      const isTslaData = (tickerId === TSLA_TICKER_ID) || (tickerId === 1 && currentContract.symbol === 'TSLA');

      if (isTslaData && !tslaRefPrice) {
          // Accept almost any price type to ensure we get a value quickly (Last, Delayed, Close, Prior Close, Mark)
          if ([4, 68, 9, 75, 37].includes(tickType)) {
              console.log(`IBKR Manager: Locking TSLA Reference Price from Tick (Id: ${tickerId}, Type: ${tickType}) -> ${price}`);
              tslaRefPrice = price;
              broadcast({ type: 'tsla_ref_price', payload: tslaRefPrice });
          }
      }

      if (tickType === 4 || tickType === 68) { // 4 = Last, 68 = Delayed Last
        if (tickerId === TSLA_TICKER_ID) {
            // Only broadcast real-time TSLA price if we don't have a reference price yet, 
            // OR if the frontend wants real-time TSLA price for other things.
            // But for the Target P&L, we prefer the reference price.
            broadcast({ type: 'tsla_price', payload: price });

            // FIX: If current symbol is TSLA, ALSO update last_price from this persistent subscription
            if (currentContract.symbol === 'TSLA') {
                 lastKnownPrice = price;
                 broadcast({ type: 'last_price', payload: price });
                 updateLiveBar(price);
                 monitorStrategy(price);
            }
        } else {
            lastKnownPrice = price;
            broadcast({ type: 'last_price', payload: price });
            updateLiveBar(price);
            monitorStrategy(price);
        }
      }
    });

    // Handle Positions
    let positionsBuffer: any[] = [];
    ib.on('position', (account, contract, pos, avgCost) => {
        if (pos !== 0) {
            positionsBuffer.push({
                account,
                symbol: contract.symbol,
                secType: contract.secType,
                currency: contract.currency,
                position: pos,
                avgCost
            });
        }
    });

    ib.on('positionEnd', () => {
        console.log(`IBKR Manager: Positions received (${positionsBuffer.length}). Broadcasting...`);
        cachedPositions = [...positionsBuffer];
        broadcast({ type: 'all_positions', payload: cachedPositions });
        positionsBuffer = [];
    });

    // 新增：监听账户资金更新事件
    ib.on('accountSummary', (reqId, account, tag, value, currency) => {
        if (currency && currency !== 'USD') return; // Only care about USD or base currency

        if (tag === 'TotalCashValue') {
            const val = parseFloat(value);
            if (!isNaN(val) && cachedTotalCash !== val) {
                cachedTotalCash = val;
                broadcast({ type: 'account_cash', payload: cachedTotalCash });
            }
        } else if (tag === 'NetLiquidation') {
            const val = parseFloat(value);
            if (!isNaN(val) && cachedNetLiquidation !== val) {
                cachedNetLiquidation = val;
                broadcast({ type: 'account_net_liquidation', payload: cachedNetLiquidation });
            }
        } else if (tag === 'RealizedPnL') {
            const val = parseFloat(value);
            if (!isNaN(val) && cachedRealizedPnL !== val) {
                cachedRealizedPnL = val;
                broadcast({ type: 'account_realized_pnl', payload: cachedRealizedPnL });
            }
        } else if (tag === 'UnrealizedPnL') {
            const val = parseFloat(value);
            if (!isNaN(val) && cachedUnrealizedPnL !== val) {
                cachedUnrealizedPnL = val;
                broadcast({ type: 'account_unrealized_pnl', payload: cachedUnrealizedPnL });
            }
        }
    });

    ib.on('execDetails', (reqId, contract, execution) => {
        console.log(`DEBUG: execDetails received: ${execution.time} ${contract.symbol} ${execution.side} ${execution.shares} @ ${execution.price} (ExecId: ${execution.execId}, ClientId: ${execution.clientId}, PnL: ${execution.realizedPNL})`);
        
        // Fix time format: Handle "20251231  23:03:00" or "20260105 09:36:47 US/Eastern"
        let formattedTime = execution.time;
        if (execution.time && execution.time.length >= 15) { 
             // Remove timezone suffix if present and normalize spaces
             // "20260105 09:36:47 US/Eastern" -> "20260105 09:36:47"
             let cleanTime = execution.time.split(' US/')[0].replace(/\s+/g, ' ').trim(); 
             
             if (cleanTime.length === 17) {
                 const yyyy = cleanTime.substring(0, 4);
                 const mm = cleanTime.substring(4, 6);
                 const dd = cleanTime.substring(6, 8);
                 const timePart = cleanTime.substring(9); // HH:mm:ss
                 formattedTime = `${yyyy}-${mm}-${dd} ${timePart}`;
             }
        }

        let realizedPnL = execution.realizedPNL;
        // Fallback PnL calculation if missing from IBKR (common in Paper Trading or immediate executions)
        if ((!realizedPnL || realizedPnL === 0 || realizedPnL > 1e300) && (execution.side === 'SLD' || execution.side === 'SELL')) {
             // Try to use activeTrade entry price if available
             if (activeTrade && activeTrade.symbol === contract.symbol) {
                 realizedPnL = (execution.price - activeTrade.entryPrice) * execution.shares;
                 console.log(`DEBUG: Calculated estimated PnL from activeTrade: ${realizedPnL}`);
             } else {
                 // Try to find the last BUY in history (Naive FIFO)
                 const lastBuy = cachedTradeHistory.find(t => t.symbol === contract.symbol && (t.side === 'BOT' || t.side === 'BUY'));
                 if (lastBuy) {
                     realizedPnL = (execution.price - lastBuy.price) * execution.shares;
                     console.log(`DEBUG: Calculated estimated PnL from last history BUY: ${realizedPnL}`);
                 }
             }
        }
        // Ensure PnL is 0 for BUYs (usually)
        if (execution.side === 'BOT' || execution.side === 'BUY') {
            realizedPnL = 0;
        }

        const trade = {
            id: execution.execId,
            orderId: execution.orderId,
            permId: execution.permId,
            time: formattedTime, 
            symbol: contract.symbol,
            side: execution.side,
            action: execution.side === 'BOT' ? 'BUY' : 'SELL', // Normalize for frontend
            quantity: execution.shares,
            price: execution.price,
            pnl: realizedPnL || 0,
            realizedPnL: realizedPnL || 0 // Ensure frontend compatibility
        };
        
        // Check if already exists to avoid duplicates
        const exists = cachedTradeHistory.find(t => t.id === trade.id);
        if (!exists) {
            cachedTradeHistory.push(trade);
            // Sort by time descending
            cachedTradeHistory.sort((a, b) => b.time.localeCompare(a.time));
            broadcast({ type: 'trade_history', payload: cachedTradeHistory });
        }
    });

    ib.on('execDetailsEnd', (reqId) => {
        console.log(`IBKR Manager: Execution details received. Total today: ${cachedTradeHistory.length}`);
        broadcast({ type: 'trade_history', payload: cachedTradeHistory });
    });

    ib.on('updateAccountValue', (key, value, currency, accountName) => {
      // 我们只关心美元账户的 TotalCashValue 和 NetLiquidation
      if (currency === 'USD' || !currency) { // Allow empty currency just in case
        if (key === 'TotalCashValue') {
            const cashValue = parseFloat(value);
            if (!isNaN(cashValue) && cachedTotalCash !== cashValue) {
                console.log(`IBKR Manager: TotalCashValue updated -> ${cashValue}`);
                cachedTotalCash = cashValue;
                broadcast({ type: 'account_cash', payload: cachedTotalCash });
            }
        } else if (key === 'NetLiquidation' || key === 'NetLiquidationByCurrency') {
            const netLiq = parseFloat(value);
            if (!isNaN(netLiq) && cachedNetLiquidation !== netLiq) {
                console.log(`IBKR Manager: NetLiquidation updated -> ${netLiq}`);
                cachedNetLiquidation = netLiq;
                broadcast({ type: 'account_net_liquidation', payload: cachedNetLiquidation });
            }
        } else if (key === 'RealizedPnL') {
            const val = parseFloat(value);
            if (!isNaN(val) && cachedRealizedPnL !== val) {
                console.log(`IBKR Manager: RealizedPnL updated (updateAccountValue) -> ${val}`);
                cachedRealizedPnL = val;
                broadcast({ type: 'account_realized_pnl', payload: cachedRealizedPnL });
            }
        } else if (key === 'UnrealizedPnL') {
            const val = parseFloat(value);
            if (!isNaN(val) && cachedUnrealizedPnL !== val) {
                console.log(`IBKR Manager: UnrealizedPnL updated (updateAccountValue) -> ${val}`);
                cachedUnrealizedPnL = val;
                broadcast({ type: 'account_unrealized_pnl', payload: cachedUnrealizedPnL });
            }
        }
      }
    });

    // Broadcast cached reference price on new connection
    if (tslaRefPrice) {
        broadcast({ type: 'tsla_ref_price', payload: tslaRefPrice });
    }

    // Handle Open Orders
    ib.on('openOrder', (orderId, contract, order, orderState) => {
        console.log(`DEBUG: openOrder received: ${orderId} ${contract.symbol} ${order.action} ${order.totalQuantity} ${orderState.status} ClientId: ${order.clientId}`);
        
        // Check if order already exists
        const existingIndex = cachedOpenOrders.findIndex(o => o.orderId === orderId);
        
        const orderData = {
            orderId,
            clientId: order.clientId, // Store clientId to know who placed it
            symbol: contract.symbol,
            contract, // Store full contract for modification
            action: order.action,
            totalQuantity: order.totalQuantity,
            orderType: order.orderType,
            lmtPrice: order.lmtPrice,
            status: orderState.status,
            filled: order.filledQuantity || 0,
            remaining: order.totalQuantity,
            avgFillPrice: 0 // Will be updated by orderStatus if available
        };

        if (existingIndex !== -1) {
            // Update existing
            cachedOpenOrders[existingIndex] = { ...cachedOpenOrders[existingIndex], ...orderData };
        } else {
            // Add new
            cachedOpenOrders.push(orderData);
        }
        
        // Broadcast immediately
        broadcast({ type: 'open_orders', payload: cachedOpenOrders });
    });

    ib.on('openOrderEnd', () => {
        if (cachedOpenOrders.length > 0) {
             console.log(`IBKR Manager: Open orders received (${cachedOpenOrders.length}). Broadcasting...`);
        }
        broadcast({ type: 'open_orders', payload: cachedOpenOrders });
    });

    ib.on('orderStatus', (orderId, status, filled, remaining, avgFillPrice, permId, parentId, lastFillPrice, clientId, whyHeld) => {
        console.log(`DEBUG: orderStatus received: ${orderId} ${status} Filled: ${filled}`);
        const orderIndex = cachedOpenOrders.findIndex(o => o.orderId === orderId);
        let symbol = 'Unknown';
        let action = '';

        if (orderIndex !== -1) {
            cachedOpenOrders[orderIndex].status = status;
            cachedOpenOrders[orderIndex].filled = filled;
            cachedOpenOrders[orderIndex].remaining = remaining;
            cachedOpenOrders[orderIndex].avgFillPrice = avgFillPrice;
            symbol = cachedOpenOrders[orderIndex].symbol;
            action = cachedOpenOrders[orderIndex].action;
            broadcast({ type: 'open_orders', payload: cachedOpenOrders });
        } else {
             console.log(`DEBUG: orderStatus for unknown orderId: ${orderId}. Waiting for openOrder event.`);
        }
        
        // If order is filled, send notification
        if (status === 'Filled') {
             broadcast({
                type: 'notification',
                payload: {
                    message: `订单成交: ${action} ${filled} 股 ${symbol} @ ${avgFillPrice}`,
                    type: 'success'
                }
             });
             
             // IMMEDIATE UPDATE: Add provisional trade to history for instant feedback
             // This covers the gap before execDetails arrives or if it's delayed
             const now = new Date();
             const provisionalTrade = {
                 id: `prov-${orderId}-${filled}-${Date.now()}`, // Temporary ID
                 orderId: orderId,
                 permId: permId,
                 time: now.toISOString(), // Use ISO time for correct sorting/display
                 symbol: symbol,
                 side: action === 'BUY' ? 'BOT' : 'SLD', // Map action to IBKR side
                 action: action, // 'BUY' or 'SELL'
                 quantity: filled,
                 price: avgFillPrice,
                 pnl: 0, // Unknown yet
                 realizedPnL: 0 // Unknown yet
             };
             
             // Only add if we don't have this orderId in history yet (simple dedup)
             // Note: This might duplicate if partial fills occur, but better than missing data.
             // Real execDetails will eventually populate the list correctly on refresh.
             cachedTradeHistory.push(provisionalTrade);
             cachedTradeHistory.sort((a, b) => b.time.localeCompare(a.time));
             broadcast({ type: 'trade_history', payload: cachedTradeHistory });

             setTimeout(requestPositions, 1000);
             setTimeout(requestExecutions, 2000); // Refresh trade history from source
        } else if (status === 'Cancelled') {
             setTimeout(requestPositions, 1000);
        }
    });

    ib.on('nextValidId', (orderId) => {
      console.log(`IBKR Manager: Received next valid order ID: ${orderId}`);
      nextOrderId = orderId;
    });

  const updateLiveBar = (price: number) => {
      if (!cachedHistoricalData || cachedHistoricalData.length === 0) return;
      
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const hh = String(now.getHours()).padStart(2, '0');
      const min = String(now.getMinutes()).padStart(2, '0');
      // Format: YYYYMMDD HH:mm:00 (Single space to match JSON data)
      const timeStr = `${yyyy}${mm}${dd} ${hh}:${min}:00`;
      
      const lastBar = cachedHistoricalData[cachedHistoricalData.length - 1];
      
      // Normalize to compare YYYYMMDD HH:mm
      // "20251230 10:28" -> 14 chars
      const normLast = lastBar.time.replace(/\s+/g, ' ').trim().substring(0, 14); 
      const normNew = timeStr.replace(/\s+/g, ' ').trim().substring(0, 14);
      
      // console.log(`DEBUG: LiveBar Update -> Price: ${price}, LastTime: ${normLast}, NewTime: ${normNew}`);

      if (normLast === normNew) {
          // Update existing
          lastBar.close = price;
          if (price > lastBar.high) lastBar.high = price;
          if (price < lastBar.low) lastBar.low = price;
          // console.log(`DEBUG: Updated existing bar: H=${lastBar.high}, L=${lastBar.low}, C=${lastBar.close}`);
      } else {
          // New bar
          // Use normalized comparison to avoid space/format issues
          if (normNew > normLast) {
              console.log(`IBKR Manager: New live bar started -> ${timeStr}`);
              cachedHistoricalData.push({
                  time: timeStr,
                  open: price,
                  high: price,
                  low: price,
                  close: price,
                  volume: 0
              });
          } else {
              // console.log(`DEBUG: New time ${normNew} is not greater than last time ${normLast}, skipping new bar.`);
          }
      }
  };

  const monitorStrategy = (currentPrice: number) => {
    if (!activeStrategyProvider || !cachedStrategies[activeStrategyProvider]) return;
    
    const strategy = cachedStrategies[activeStrategyProvider];

    // --- Indicator Broadcast (Always run regardless of auto-trading) ---
    if (cachedHistoricalData && cachedHistoricalData.length > 50 && strategy.name === 'CCI_Reversal') {
        const highs = cachedHistoricalData.map(d => d.high);
        const lows = cachedHistoricalData.map(d => d.low);
        const closes = cachedHistoricalData.map(d => d.close);
        const cci = calculateCCI(highs, lows, closes, 10);
        
        const i = closes.length - 1;
        const currentCCI = cci[i];
        const prevCCI = cci[i-1];

        // Broadcast CCI value for UI display
        broadcast({ type: 'indicator_update', payload: { name: 'CCI', value: currentCCI, prevValue: prevCCI } });
    }

    if (!isAutoTrading) return;

    // --- Exit Logic ---
    if (activeTrade) {
        // Unified Exit Logic for strategies with fixed TP/SL amounts (ThreeForcesPO & CCI_Reversal)
        if (strategy.stopLoss && strategy.takeProfit) {
             const qty = activeTrade.quantity || 100;
             const side = activeTrade.side || 'BUY'; // Default to BUY if not set
             
             // Calculate PnL per share based on direction
             let pnlPerShare = 0;
             if (side === 'BUY') {
                 pnlPerShare = currentPrice - activeTrade.entryPrice;
             } else {
                 pnlPerShare = activeTrade.entryPrice - currentPrice;
             }
             
             // Stop Loss
             if (pnlPerShare <= -(strategy.stopLoss || 0.5)) {
                 console.log(`Strategy (${activeStrategyProvider}) Trigger: Stop Loss`);
                 // Close Position: SELL if Long, BUY if Short
                 const closeAction = side === 'BUY' ? 'SELL' : 'BUY';
                 executeTrade(closeAction, qty, currentPrice);
                 
                 activeTrade = null;
                 broadcast({ type: 'trade_update', payload: { status: 'CLOSED', reason: 'STOP_LOSS', price: currentPrice } });
             }
             // Take Profit
             else if (pnlPerShare >= (strategy.takeProfit || 1.0)) {
                 console.log(`Strategy (${activeStrategyProvider}) Trigger: Take Profit`);
                 const closeAction = side === 'BUY' ? 'SELL' : 'BUY';
                 executeTrade(closeAction, qty, currentPrice);
                 
                 activeTrade = null;
                 broadcast({ type: 'trade_update', payload: { status: 'CLOSED', reason: 'TAKE_PROFIT', price: currentPrice } });
             }
        } else {
            // Default Percentage TP/SL (Fallback)
            const pnlPercentage = (currentPrice - activeTrade.entryPrice) / activeTrade.entryPrice;
            if (pnlPercentage >= (strategy.takeProfitPercentage || 0.01)) {
                console.log(`Strategy (${activeStrategyProvider}) Trigger: Take Profit`);
                activeTrade = null;
                broadcast({ type: 'trade_update', payload: { status: 'CLOSED', reason: 'TAKE_PROFIT', price: currentPrice } });
            } else if (pnlPercentage <= -(strategy.stopLossPercentage || 0.005)) {
                console.log(`Strategy (${activeStrategyProvider}) Trigger: Stop Loss`);
                activeTrade = null;
                broadcast({ type: 'trade_update', payload: { status: 'CLOSED', reason: 'STOP_LOSS', price: currentPrice } });
            }
        }
    } 
    // --- Entry Logic ---
    else if (cachedHistoricalData && cachedHistoricalData.length > 50) {
        if (strategy.name === 'ThreeForcesPO') {
            // Calculate Indicators on latest data
            const closes = cachedHistoricalData.map(d => d.close);
            const ema20 = calculateEMA(closes, strategy.emaFast || 20);
            const ema50 = calculateEMA(closes, strategy.emaSlow || 50);
            const rsi = calculateRSI(closes, strategy.rsiPeriod || 14);
            const macd = calculateMACD(closes);
            
            const i = closes.length - 1; // Last completed bar index
            const prevBar = cachedHistoricalData[i];
            
            // Long Entry
            // 1. Trend: Price > EMA20 > EMA50
            const trendLong = currentPrice > ema20[i] && ema20[i] > ema50[i];
            // 2. Momentum: MACD Hist > 0
            const momLong = macd.histogram[i] > 0;
            // 3. Strength: 50 < RSI < 75
            const strLong = rsi[i] > 50 && rsi[i] < 75;
            // 4. PO: Breakout (Current Price > Prev High)
            const poLong = currentPrice > prevBar.high;

            if (trendLong && momLong && strLong && poLong) {
                console.log(`Strategy (${activeStrategyProvider}) Trigger: Long Entry`);
                const quantity = 100; // Default quantity
                executeTrade('BUY', quantity, currentPrice);
                activeTrade = { symbol: currentContract.symbol, entryPrice: currentPrice, quantity, time: Date.now(), side: 'BUY' };
                broadcast({ type: 'trade_update', payload: { status: 'OPEN', trade: activeTrade } });
            }
        } else if (strategy.name === 'CCI_Reversal') {
            // CCI Reversal Strategy (Live)
            const highs = cachedHistoricalData.map(d => d.high);
            const lows = cachedHistoricalData.map(d => d.low);
            const closes = cachedHistoricalData.map(d => d.close);
            const cci = calculateCCI(highs, lows, closes, 10);
            
            const i = closes.length - 1;
            const currentCCI = cci[i];
            const prevCCI = cci[i-1];

            // Debug Log for CCI
            // if (Math.random() < 0.05) { // Log occasionally to avoid spam
            //      console.log(`DEBUG: CCI(10) -> Prev: ${prevCCI?.toFixed(2)}, Curr: ${currentCCI?.toFixed(2)}`);
            // }

            // Buy Signal: CCI crosses ABOVE -100 (Recovering from Oversold)
            // prev < -100 && curr >= -100
            if (prevCCI < -100 && currentCCI >= -100) {
                console.log(`Strategy (${activeStrategyProvider}) Trigger: Long Entry (CCI Cross Above -100)`);
                const quantity = 100;
                executeTrade('BUY', quantity, currentPrice);
                activeTrade = { symbol: currentContract.symbol, entryPrice: currentPrice, quantity, time: Date.now(), side: 'BUY' };
                broadcast({ type: 'trade_update', payload: { status: 'OPEN', trade: activeTrade } });
            }
            // Sell Signal: CCI crosses BELOW 100 (Falling from Overbought)
            // prev > 100 && curr <= 100
            else if (prevCCI > 100 && currentCCI <= 100) {
                console.log(`Strategy (${activeStrategyProvider}) Trigger: Short Entry (CCI Cross Below 100)`);
                const quantity = 100;
                executeTrade('SELL', quantity, currentPrice);
                activeTrade = { symbol: currentContract.symbol, entryPrice: currentPrice, quantity, time: Date.now(), side: 'SELL' };
                broadcast({ type: 'trade_update', payload: { status: 'OPEN', trade: activeTrade } });
            }
        }
    }
  };

    ib.on('nextValidId', (orderId: number) => {
      console.log('IBKR Manager: Received next valid order ID:', orderId);
      nextOrderId = orderId;
      // Request data on initial connection
      requestData();
    });

    connect();
  };

  const changeSymbol = (newSymbol: string) => {
    if (currentContract.symbol === newSymbol) return;
    console.log(`IBKR Manager: Changing symbol from ${currentContract.symbol} to ${newSymbol}`);
    
    // Unsubscribe from old symbol
    if (ib && isConnected) {
        ib.cancelMktData(1);
    }

    currentContract.symbol = newSymbol;
    cachedHistoricalData = null;
    lastKnownPrice = null;
    activeTrade = null; // Reset active trade on symbol change for safety in this simple demo
    
    // Clear UI
    broadcast({ type: 'historical_data', payload: [] });
    broadcast({ type: 'last_price', payload: null });
    
    // Request new data
    if (ib && isConnected) {
        requestData();
    }
  };

  const attachToServer = (server: any) => {
    if (wss) {
      console.log('IBKR Manager: WebSocket server already attached.');
      return;
    }

    wss = new WebSocketServer({ noServer: true });

    server.httpServer?.on('upgrade', (request, socket, head) => {
      // Only handle upgrade requests on our dedicated path
      if (request.url === '/ws') {
        wss?.handleUpgrade(request, socket, head, (ws) => {
          wss?.emit('connection', ws, request);
        });
      } else {
        // For all other paths, do nothing and let other handlers (like Vite's HMR) take over.
      }
    });

    wss.on('connection', (client) => {
      console.log('IBKR Manager: A new client has connected to the WebSocket.');
      if (cachedHistoricalData) {
        client.send(JSON.stringify({ type: 'historical_data', payload: cachedHistoricalData }));
      }
      if (lastKnownPrice) {
        client.send(JSON.stringify({ type: 'last_price', payload: lastKnownPrice }));
      }
      if (cachedAnalysis) {
        client.send(JSON.stringify({ type: 'analysis_result', payload: cachedAnalysis }));
      }
      if (cachedPositions.length > 0) {
          client.send(JSON.stringify({ type: 'all_positions', payload: cachedPositions }));
      }
      if (cachedOpenOrders.length > 0) {
          client.send(JSON.stringify({ type: 'open_orders', payload: cachedOpenOrders }));
      }
      if (cachedTradeHistory.length > 0) {
          client.send(JSON.stringify({ type: 'trade_history', payload: cachedTradeHistory }));
      }
      // 新增：连接时立即发送缓存的现金数据
      if (cachedTotalCash !== null) {
          client.send(JSON.stringify({ type: 'account_cash', payload: cachedTotalCash }));
      }
      // 新增：连接时立即发送缓存的 P&L 数据
      if (cachedRealizedPnL !== null) {
          client.send(JSON.stringify({ type: 'account_realized_pnl', payload: cachedRealizedPnL }));
      }
      if (cachedUnrealizedPnL !== null) {
          client.send(JSON.stringify({ type: 'account_unrealized_pnl', payload: cachedUnrealizedPnL }));
      }
      // 新增：连接时立即发送缓存的 
      if (cachedNetLiquidation !== null) {
          client.send(JSON.stringify({ type: 'account_net_liquidation', payload: cachedNetLiquidation }));
      }
      // 新增：连接时立即发送缓存的 TSLA 参考价格
      if (tslaRefPrice !== null) {
          client.send(JSON.stringify({ type: 'tsla_ref_price', payload: tslaRefPrice }));
      }

      // CRITICAL: Handle errors on individual client sockets.
      // This prevents the entire server from crashing if a client disconnects ungracefully.
      client.on('error', (err) => {
        console.error('WebSocket client error:', err.message);
      });

      client.on('message', async (message) => {
        try {
          const parsedMessage = JSON.parse(message.toString());
          if (parsedMessage.type === 'request_analysis' && cachedHistoricalData) {
            console.log('IBKR Manager: Received AI analysis request from client.');
            const requestedModels = parsedMessage.payload?.models || ['deepseek', 'gemini'];
            // Use only the last 200 bars for AI analysis to save tokens and improve relevance
            const recentData = cachedHistoricalData.slice(-200);
            const analysis = await getAIAnalyses(recentData, requestedModels);
            cachedAnalysis = analysis;
            broadcast({ type: 'analysis_result', payload: analysis });
          }
          if (parsedMessage.type === 'toggle_auto_trading') {
            isAutoTrading = parsedMessage.payload;
            console.log(`IBKR Manager: Auto-trading toggled to ${isAutoTrading}`);
            broadcast({ type: 'status_update', payload: { isAutoTrading } });
          }
          if (parsedMessage.type === 'request_open_orders') {
              requestOpenOrders();
          }
          if (parsedMessage.type === 'request_trade_history') {
              requestExecutions();
          }
          if (parsedMessage.type === 'cancel_order') {
              console.log('IBKR Manager: Received cancel_order request for:', parsedMessage.payload);
              cancelOrder(parsedMessage.payload);
          }
          if (parsedMessage.type === 'modify_order') {
              const { orderId, price } = parsedMessage.payload;
              modifyOrder(orderId, price);
          }
          if (parsedMessage.type === 'request_backtest' && cachedHistoricalData) {
            console.log('IBKR Manager: Received backtest request from client.');
            
            const results = [];
            
            // 1. Run Three Forces PO Strategy
            const threeForcesParams = { name: 'ThreeForcesPO' };
            const threeForcesResult = runBacktest(cachedHistoricalData, threeForcesParams, 'Three Forces PO (Trend+Mom+Vol)');
            results.push({ ...threeForcesResult, provider: 'Three Forces PO (Trend+Mom+Vol)' });

            // 2. Run CCI Reversal Strategy
            const cciParams = { name: 'CCI_Reversal' };
            const cciResult = runBacktest(cachedHistoricalData, cciParams, 'CCI Reversal (10, 100/-100)');
            results.push({ ...cciResult, provider: 'CCI Reversal (10, 100/-100)' });

            // 3. Run AI Strategies
            const providers = Object.keys(cachedStrategies);
            if (providers.length > 0) {
                for (const provider of providers) {
                    // Skip if it's the manually added strategies to avoid duplicates
                    if (provider === 'ThreeForcesPO' || provider === 'Three Forces PO' || provider === 'CCI_Reversal' || provider === 'CCI Reversal (10, 100/-100)') continue;

                    const params = cachedStrategies[provider];
                    // Find description for this provider
                    const analysisItem = cachedAnalysis?.find((a: any) => a.provider === provider);
                    const description = analysisItem ? analysisItem.analysis : '策略回测';
                    
                    const result = runBacktest(cachedHistoricalData, params, description);
                    results.push({ ...result, provider });
                }
            } else {
                // Fallback for default/no-AI case
                // const result = runBacktest(cachedHistoricalData, null, '默认策略');
                // results.push({ ...result, provider: 'Default' });
            }

            broadcast({ type: 'backtest_result', payload: results });
          }
          if (parsedMessage.type === 'change_symbol' && typeof parsedMessage.payload === 'string') {
            console.log(`IBKR Manager: Switching symbol to ${parsedMessage.payload}`);
            changeSymbol(parsedMessage.payload);
          }

          if (parsedMessage.type === 'set_active_strategy' && typeof parsedMessage.payload === 'string') {
            console.log(`IBKR Manager: Setting active strategy to ${parsedMessage.payload}`);
            activeStrategyProvider = parsedMessage.payload;
            // Broadcast back to confirm selection
            broadcast({ type: 'active_strategy_update', payload: activeStrategyProvider });
          }

          if (parsedMessage.type === 'place_order') {
             const { action, quantity, price } = parsedMessage.payload;
             const executionPrice = price || lastKnownPrice;
             
             if (!executionPrice) {
                 console.error('Cannot place order: No price available');
                 return;
             }
             
             executeTrade(action, quantity, executionPrice);
             
             // Refresh positions after a trade (delayed slightly to allow fill)
             setTimeout(() => requestPositions(), 2000);
          }
        } catch (e) {
          console.error('Error processing client message:', e);
        }
      });
    });

    console.log('IBKR Manager: WebSocket server is ready for client connections.');
    setupIBApi();

    // Refresh data every 5 minutes to keep indicators fresh
    setInterval(() => {
        if (isConnected && currentContract) {
            console.log('IBKR Manager: Auto-refreshing historical data...');
            requestData();
        }
    }, 300000);
  };

  return {
    attachToServer,
    shutdown: () => {
      console.log('IBKR Manager: Shutting down...');
      if (reconnectionTimer) clearTimeout(reconnectionTimer);
      isHistoricalDataRequestCompleted = true; // Prevent reconnects on shutdown
      ib?.disconnect();
      wss?.close();
    },
  };
};

export default function ibkrPlugin({ env }: { env: Record<string, string> }): Plugin {
  return {
    name: 'vite-plugin-ibkr-websocket',
    // 我们不再需要复杂的单例和生命周期管理，因为随机ID解决了核心冲突。
    // configureServer 将在每次重启时创建一个新的、干净的 manager 实例。
    configureServer: createIbkManager({ env }).attachToServer,
    configurePreviewServer: createIbkManager({ env }).attachToServer,
  };
}

// Ensure graceful shutdown when the Vite process is terminated
const gracefulShutdown = async () => {
  // 由于不再有共享的单例，我们不再需要复杂的全局关闭逻辑。
  // Vite 自身的进程关闭就足够了。
  console.log('Vite process is exiting.');
};

// Use a flag to prevent multiple shutdown calls
let isShuttingDown = false;
['SIGINT', 'SIGTERM'].forEach((signal) => {
  process.on(signal, async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`Caught ${signal}. Starting graceful shutdown.`);
    await gracefulShutdown();
    console.log('Shutdown complete. Exiting.');
    process.exit(0);
  });
});