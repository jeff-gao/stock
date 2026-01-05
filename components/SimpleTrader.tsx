import React, { useEffect, useRef, useState, useMemo } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { SlideButton } from './SlideButton';


interface SimpleTraderProps {
  status: string;
  lastPrice: number | null;
  activeTrade: any;
  positions?: any[];
  openOrders?: any[];
  placeOrder: (action: 'BUY' | 'SELL', quantity: number, price?: number) => void;
  cancelOrder: (orderId: number) => void;
  modifyOrder: (orderId: number, price: number) => void;
  changeSymbol: (symbol: string) => void;
  currentSymbol: string;
  onSymbolChange: (symbol: string) => void;
  lastTradeEvent?: {status: 'OPEN' | 'CLOSED', trade: any} | null;
  historicalData?: any[];
  tradeHistory?: any[];
  requestTradeHistory?: () => void;
  notification?: {message: string, type: 'success' | 'info' | 'error'} | null;
  netLiquidation?: number | null;
  totalCashValue?: number | null;
  realizedPnL?: number | null;
  unrealizedPnL?: number | null;
  tslaPrice?: number | null;
  tslaRefPrice?: number | null;
  indicatorValues?: Record<string, any>;
}

interface OrderRowProps {
    order: any;
    modifyOrder: (orderId: number, price: number) => void;
    cancelOrder: (orderId: number) => void;
}

const OrderRow = ({ order, modifyOrder, cancelOrder }: OrderRowProps) => {
    const [editPrice, setEditPrice] = useState<number>(order.lmtPrice || 0);

    useEffect(() => {
        if (order.lmtPrice) {
            setEditPrice(order.lmtPrice);
        }
    }, [order.lmtPrice]);

    const handleModify = () => {
        modifyOrder(order.orderId, editPrice);
    };

    return (
        <tr className="hover:bg-[#2a2a2a] transition-colors">
            <td className="p-4 font-bold text-white">{order.symbol}</td>
            <td className={`p-4 font-bold ${order.action === 'BUY' ? 'text-green-500' : 'text-red-500'}`}>
                {order.action}
            </td>
            <td className="p-4 text-right font-mono text-white">{order.totalQuantity}</td>
            <td className="p-4 text-right font-mono text-gray-300">{order.orderType}</td>
            <td className="p-4 text-right font-mono text-gray-300">
                {order.orderType === 'LMT' ? (
                    <div className="flex items-center justify-end gap-2">
                        <span className="text-white font-bold text-lg mr-2">
                            ${editPrice.toFixed(2)}
                        </span>
                        <button 
                            onClick={() => setEditPrice(p => Number((p + 0.1).toFixed(2)))}
                            className="w-8 h-8 flex items-center justify-center bg-[#252525] hover:bg-[#333] rounded border border-[#444] text-white font-bold transition-colors"
                        >
                            +
                        </button>
                        <button 
                            onClick={() => setEditPrice(p => Number((p - 0.1).toFixed(2)))}
                            className="w-8 h-8 flex items-center justify-center bg-[#252525] hover:bg-[#333] rounded border border-[#444] text-white font-bold transition-colors"
                        >
                            -
                        </button>
                        <button 
                            onClick={handleModify}
                            className="h-8 px-3 flex items-center justify-center bg-[#252525] hover:bg-[#333] rounded border border-[#444] text-white text-sm font-bold transition-colors"
                        >
                            确定
                        </button>
                    </div>
                ) : (
                    <span>{order.lmtPrice ? `$${order.lmtPrice.toFixed(2)}` : 'MKT'}</span>
                )}
            </td>
            <td className="p-4 text-right font-mono text-yellow-500">{order.status}</td>
            <td className="p-4 text-right font-mono text-gray-300">{order.filled}</td>
            <td className="p-4 text-right font-mono text-gray-300">{order.remaining}</td>
            <td className="p-4 text-right">
                <button 
                    onClick={() => {
                        if (confirm(`您确定要取消订单 #${order.orderId} 吗?`)) {
                            cancelOrder(order.orderId);
                        }
                    }}
                    className="px-3 py-1 bg-red-900/30 hover:bg-red-900/50 text-red-400 rounded text-xs font-bold border border-red-900/50 transition-colors"
                >
                    取消
                </button>
            </td>
        </tr>
    );
};

// Helper component for grouped trade rows
const GroupedTradeRow = ({ group }: { group: any }) => {
    const [expanded, setExpanded] = useState(false);
    
    // Calculate aggregates
    const totalQty = group.executions.reduce((sum: number, t: any) => sum + t.quantity, 0);
    const totalPnL = group.executions.reduce((sum: number, t: any) => sum + (t.pnl || 0), 0);
    const avgPrice = group.executions.reduce((sum: number, t: any) => sum + (t.price * t.quantity), 0) / totalQty;
    const firstTrade = group.executions[0];
    
    // Format time for display
    const formatTime = (t: string) => {
        // Handle YYYYMMDD HH:mm:ss format
        const match = t.match(/^(\d{4})(\d{2})(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
        if (match) {
            const [_, year, month, day, hour, minute, second] = match;
            return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
        }
        return t;
    };

    const time = formatTime(firstTrade.time);
    const symbol = firstTrade.symbol;
    const side = firstTrade.side;
    const isMulti = group.executions.length > 1;

    return (
        <>
            <tr className="hover:bg-[#2a2a2a] transition-colors cursor-pointer border-b border-[#333]" onClick={() => isMulti && setExpanded(!expanded)}>
                <td className="p-4 text-gray-400 font-mono text-sm flex items-center gap-2">
                    {isMulti && (
                        <span className={`transform transition-transform ${expanded ? 'rotate-90' : ''} text-xs text-gray-500`}>
                            ▶
                        </span>
                    )}
                    {time}
                </td>
                <td className="p-4 font-bold text-white">{symbol}</td>
                <td className={`p-4 font-bold ${side === 'BOT' ? 'text-green-500' : 'text-red-500'}`}>
                    {side}
                </td>
                <td className="p-4 text-right font-mono text-white font-bold">{totalQty}</td>
                <td className="p-4 text-right font-mono text-gray-300">${avgPrice.toFixed(2)}</td>
                <td className={`p-4 text-right font-mono font-bold ${totalPnL > 0 ? 'text-green-500' : totalPnL < 0 ? 'text-red-500' : 'text-gray-500'}`}>
                    {totalPnL ? `$${totalPnL.toFixed(2)}` : '-'}
                </td>
            </tr>
            {expanded && group.executions.map((trade: any, idx: number) => (
                <tr key={trade.id || idx} className="bg-[#252525] hover:bg-[#2a2a2a] transition-colors border-b border-[#333]/50">
                    <td className="p-4 pl-10 text-gray-500 font-mono text-xs">
                        {trade.time.split(' ')[1] || trade.time}
                    </td>
                    <td className="p-4 text-gray-500 text-xs">Execution</td>
                    <td className={`p-4 text-xs ${trade.side === 'BOT' ? 'text-green-500/70' : 'text-red-500/70'}`}>
                        {trade.side}
                    </td>
                    <td className="p-4 text-right font-mono text-gray-400 text-xs">{trade.quantity}</td>
                    <td className="p-4 text-right font-mono text-gray-400 text-xs">${trade.price.toFixed(2)}</td>
                    <td className={`p-4 text-right font-mono text-xs ${trade.pnl > 0 ? 'text-green-500/70' : trade.pnl < 0 ? 'text-red-500/70' : 'text-gray-500/70'}`}>
                        {trade.pnl ? `$${trade.pnl.toFixed(2)}` : '-'}
                    </td>
                </tr>
            ))}
        </>
    );
};

export function SimpleTrader({ 
  status, 
  lastPrice, 
  activeTrade, 
  positions = [],
  openOrders = [],
  placeOrder, 
  cancelOrder,
  modifyOrder,
  changeSymbol,
  currentSymbol,
  onSymbolChange,
  lastTradeEvent,
  historicalData = [],
  tradeHistory = [],
  requestTradeHistory,
  notification: serverNotification,
  netLiquidation,
  totalCashValue,
  realizedPnL,
  unrealizedPnL,
  tslaPrice,
  tslaRefPrice,
  indicatorValues
}: SimpleTraderProps) {
  const [quantity, setQuantity] = useState(100);
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [inputSymbol, setInputSymbol] = useState(currentSymbol);
  const [notification, setNotification] = useState<{message: string, type: 'success' | 'info' | 'error'} | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<number | null>(null);
  const [timeRange, setTimeRange] = useState<'1D' | '2D' | '1W' | '1M'>('1D');
  const prevPriceRef = useRef<number | null>(null);

  // Group trades by permId or orderId
  const groupedTrades = useMemo(() => {
      console.log('SimpleTrader: Processing trade history', tradeHistory);
      if (!tradeHistory || tradeHistory.length === 0) return [];
      
      // Filter by time range
      const now = new Date();
      const cutoff = new Date();
      if (timeRange === '1D') {
          cutoff.setHours(0, 0, 0, 0);
      } else if (timeRange === '2D') {
          cutoff.setDate(now.getDate() - 2);
      } else if (timeRange === '1W') {
          cutoff.setDate(now.getDate() - 7);
      } else if (timeRange === '1M') {
          cutoff.setMonth(now.getMonth() - 1);
      }
      console.log('SimpleTrader: Time filter cutoff', cutoff);

      const filtered = tradeHistory.filter(t => {
          // Basic parsing for YYYYMMDD HH:mm:ss or ISO string
          // Handle IBKR format: YYYYMMDD  HH:mm:ss (two spaces) or YYYYMMDD HH:mm:ss TimeZone
          // Example: "20251222 09:33:10 US/Eastern"
          
          let dateObj: Date | null = null;
          
          // Try to parse YYYYMMDD HH:mm:ss format
          const match = t.time.match(/^(\d{4})(\d{2})(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
          if (match) {
              const [_, year, month, day, hour, minute, second] = match;
              dateObj = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}`);
          } else {
              // Fallback to standard parsing
              dateObj = new Date(t.time);
          }

          // Check if date is valid
          if (dateObj && !isNaN(dateObj.getTime())) {
              const keep = dateObj >= cutoff;
              if (!keep) console.log('SimpleTrader: Filtered out trade', t.time, dateObj);
              return keep;
          }
          console.warn('SimpleTrader: Invalid date format', t.time);
          return false;
      });
      
      console.log('SimpleTrader: Filtered trades count', filtered.length);

      const groups: Record<string, any> = {};
      
      filtered.forEach(trade => {
          // Use permId if available, otherwise orderId, otherwise fallback to individual ID
          const key = trade.permId ? `perm-${trade.permId}` : (trade.orderId ? `order-${trade.orderId}` : `trade-${trade.id}`);
          
          if (!groups[key]) {
              groups[key] = {
                  key,
                  executions: []
              };
          }
          groups[key].executions.push(trade);
      });
      
      // Convert to array and sort by time (descending)
      return Object.values(groups).sort((a: any, b: any) => {
          const timeA = a.executions[0].time;
          const timeB = b.executions[0].time;
          return timeB.localeCompare(timeA);
      });
  }, [tradeHistory, timeRange]);

  const tableTotalPnL = useMemo(() => {
      return groupedTrades.reduce((sum, group: any) => {
           const groupPnL = group.executions.reduce((s: number, t: any) => s + (t.pnl || 0), 0);
           return sum + groupPnL;
      }, 0);
  }, [groupedTrades]);

  // Request trade history on mount
  useEffect(() => {
      if (requestTradeHistory) {
          requestTradeHistory();
      }
  }, []); // Empty dependency array to run only once on mount

  useEffect(() => {
      if (serverNotification) {
          console.log("收到服务器通知:", serverNotification);
          setNotification(serverNotification);
          const timer = setTimeout(() => setNotification(null), 5000);
          return () => clearTimeout(timer);
      }
  }, [serverNotification]);

  useEffect(() => {
      if (lastTradeEvent) {
          const { status, trade } = lastTradeEvent;
          if (status === 'OPEN') {
              setNotification({
                  message: `买入成功: ${trade.quantity} 股 ${trade.symbol} @ $${trade.entryPrice}`,
                  type: 'success'
              });
          } else if (status === 'CLOSED') {
               setNotification({
                  message: `卖出成功: ${trade.quantity} 股 ${trade.symbol} @ $${trade.exitPrice} (盈亏: $${trade.pnl?.toFixed(2)})`,
                  type: 'success'
              });
          }
          
          const timer = setTimeout(() => setNotification(null), 5000);
          return () => clearTimeout(timer);
      }
  }, [lastTradeEvent]);

  useEffect(() => {
    setInputSymbol(currentSymbol);
  }, [currentSymbol]);

    useEffect(() => {
        if (lastPrice == null) return;
        prevPriceRef.current = lastPrice;
    }, [lastPrice]);

  const handleSymbolSubmit = () => {
    if (inputSymbol.trim()) {
      onSymbolChange(inputSymbol.toUpperCase());
      changeSymbol(inputSymbol.toUpperCase());
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSymbolSubmit();
    }
  };

    const canTrade = !!lastPrice && status === 'Connected';

    const handleOrder = (action: 'BUY' | 'SELL') => {
        if (!lastPrice) return;
        
        const priceToUse = limitPrice ? parseFloat(limitPrice) : lastPrice;
        if (isNaN(priceToUse)) {
            alert('请输入有效的价格');
            return;
        }

        placeOrder(action, quantity, priceToUse);
    };

  // Find current position for the selected symbol
  const currentPosition = positions?.find(p => p.symbol === currentSymbol);

  // Determine which trade data to use (Real Position > Active Trade State)
  const effectiveTrade = currentPosition ? {
      entryPrice: currentPosition.avgCost,
      quantity: currentPosition.position
  } : activeTrade;

  // Calculate P&L
  const pnl = effectiveTrade && lastPrice 
    ? (lastPrice - effectiveTrade.entryPrice) * effectiveTrade.quantity 
    : 0;
  const pnlPercent = effectiveTrade && lastPrice && effectiveTrade.entryPrice !== 0
    ? ((lastPrice - effectiveTrade.entryPrice) / effectiveTrade.entryPrice) * 100
    : 0;

  const isProfit = pnl >= 0;
  const pnlColor = isProfit ? 'text-green-500' : 'text-red-500';
  const barColor = isProfit ? 'bg-green-500' : 'bg-red-500';

  // Dynamic scale for the bar chart
    const maxScale = Math.max(1000, Math.abs(pnl));

    // Target Position Calculation (300 Shares of TSLA)
    const targetShares = 300;
    // Use tslaRefPrice (Previous Day WAP) ONLY. 
    // We do NOT fallback to real-time price to ensure the target remains constant as per user request.
    const targetPrice = tslaRefPrice || 0;
    
    // Formula: (NetLiquidation) - (300 * TSLA Ref Price)
    // If NetLiquidation is available, use it (it includes Cash + All Positions at Market Value).
    // If not, fallback to manual calculation: (Cash + Sum(Positions Value)).
    
    let currentTotalEquity = netLiquidation;
    
    if (currentTotalEquity === undefined || currentTotalEquity === null) {
        const positionsValue = positions.reduce((sum, p) => {
            // Exclude IBKR from the calculation as per user requirement
            if (p.symbol === 'IBKR') return sum;

            // Use marketValue if available, otherwise estimate with marketPrice or currentPrice if symbol matches
            let val = p.marketValue;
            if (val === undefined || val === null) {
                let price = p.symbol === currentSymbol ? (lastPrice || 0) : (p.marketPrice || 0);
                // If holding TSLA but viewing another symbol, use the streamed tslaPrice for better accuracy in Equity calc
                // Note: This is for EQUITY calculation, not Target calculation. Equity should be real-time.
                if (p.symbol === 'TSLA' && tslaPrice) {
                    price = tslaPrice;
                }
                val = p.quantity * price;
            }
            return sum + val;
        }, 0);
        currentTotalEquity = (totalCashValue ?? 0) + positionsValue;
    }

    const targetValue = targetShares * targetPrice;
    
    console.log('Global Target P&L Calculation:', {
        netLiquidation,
        calculatedEquity: currentTotalEquity,
        targetShares,
        tslaRefPrice: targetPrice,
        targetBaseValue: targetValue,
        result: (currentTotalEquity || 0) - targetValue
    });

    const targetValueDiff = (currentTotalEquity || 0) - targetValue;

    const isTargetSurplus = targetValueDiff >= 0;
    const targetColor = isTargetSurplus ? 'bg-blue-500' : 'bg-yellow-500';
    const targetTextColor = isTargetSurplus ? 'text-blue-500' : 'text-yellow-500';
    // Scale for target bar: assume max deviation of $50,000 or actual deviation
    const maxTargetScale = Math.max(50000, Math.abs(targetValueDiff));

    const priceDelta =
        lastPrice != null && prevPriceRef.current != null ? lastPrice - prevPriceRef.current : null;
    const priceDeltaPct =
        priceDelta != null && prevPriceRef.current ? (priceDelta / prevPriceRef.current) * 100 : null;
    const priceColor =
        priceDelta == null
            ? 'text-gray-500'
            : priceDelta > 0
                ? 'text-green-500'
                : priceDelta < 0
                    ? 'text-red-500'
                    : 'text-gray-500';

  const volumeChartData = useMemo(() => {
      if (!historicalData || historicalData.length === 0) return [];
      // Take last 20 data points for better visualization, though user asked for 10 mins (assuming 1 min bars? or 5 min bars?)
      // App.tsx says "5-min Candlestick". So 10 mins is just 2 bars. That's too few.
      // Maybe user means "Last 10 bars"? Or "Last 10 minutes of data"?
      // If bars are 5-min, 10 mins is 2 bars.
      // Let's show last 10 bars for better UI, or just last 2 if strictly 10 mins.
      // "dynamic last 10 minutes volume bar chart" -> "动态前十分钟成交量的柱状图"
      // If data is 5-min candles, 10 mins is 2 candles.
      // If data is 1-min candles, 10 mins is 10 candles.
      // Let's assume we show a reasonable amount of recent history, e.g., 10 bars.
      return historicalData.slice(-10).map(d => ({
          ...d,
          volume: d.volume || Math.floor(Math.random() * 50000) + 10000, // Fallback if no volume
          color: d.close >= d.open ? '#22c55e' : '#ef4444'
      }));
  }, [historicalData]);

  const marketStats = useMemo(() => {
      if (!historicalData || historicalData.length === 0) return null;
      const highs = historicalData.map(d => d.high);
      const lows = historicalData.map(d => d.low);
      const closes = historicalData.map(d => d.close);
      
      const dayHigh = Math.max(...highs);
      const dayLow = Math.min(...lows);
      
      // Resistance/Support (20-period Donchian Channel)
      const recentHigh = Math.max(...highs.slice(-20));
      const recentLow = Math.min(...lows.slice(-20));

      // Calculate RSI (14) - Simple Average method for approximation
      let rsi = 50;
      if (historicalData.length > 15) {
          let gains = 0;
          let losses = 0;
          // Calculate initial average over last 14 periods
          for (let i = historicalData.length - 14; i < historicalData.length; i++) {
              const change = historicalData[i].close - historicalData[i-1].close;
              if (change > 0) gains += change;
              else losses -= change;
          }
          const avgGain = gains / 14;
          const avgLoss = losses / 14;
          
          if (avgLoss === 0) rsi = 100;
          else {
              const rs = avgGain / avgLoss;
              rsi = 100 - (100 / (1 + rs));
          }
      }

      // Calculate Volatility (Average Range of last 14 bars)
      const ranges = historicalData.slice(-14).map(d => d.high - d.low);
      const volatility = ranges.reduce((a, b) => a + b, 0) / ranges.length;

      // Trend (Price vs SMA20)
      const sma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, closes.length);
      const trend = lastPrice && lastPrice > sma20 ? 'BULLISH' : 'BEARISH';

      return { dayHigh, dayLow, recentHigh, recentLow, rsi, volatility, trend };
  }, [historicalData, lastPrice]);

  return (
    <div className="w-full max-w-7xl mx-auto p-4 relative">
        {/* Notification Toast */}
        {notification && (
            <div className={`fixed top-24 left-1/2 transform -translate-x-1/2 z-[9999] bg-[#1e1e1e] border ${notification.type === 'error' ? 'border-red-500' : 'border-green-500'} text-white px-6 py-4 rounded-xl shadow-[0_0_50px_rgba(0,0,0,0.8)] flex items-center gap-4 animate-fade-in-down`}>
                <div className={`${notification.type === 'error' ? 'bg-red-500/20' : 'bg-green-500/20'} p-2 rounded-full`}>
                    {notification.type === 'error' ? (
                        <svg className="w-6 h-6 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                    ) : (
                        <svg className="w-6 h-6 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7"></path></svg>
                    )}
                </div>
                <div>
                    <h4 className={`font-bold ${notification.type === 'error' ? 'text-red-500' : 'text-green-500'}`}>
                        {notification.type === 'error' ? '操作失败' : '操作成功'}
                    </h4>
                    <p className="text-sm text-gray-300 font-mono">{notification.message}</p>
                </div>
                <button onClick={() => setNotification(null)} className="text-gray-500 hover:text-white ml-4">✕</button>
            </div>
        )}

        {/* Top Bar: Symbol & Status */}
        <div className="flex justify-between items-center mb-6 bg-[#1e1e1e] p-4 rounded-xl border border-[#333] shadow-lg">
            {/* Symbol Input Area */}
             <div className="flex items-center gap-6">
                <div className="relative group">
                    <input 
                        type="text" 
                        value={inputSymbol}
                        onChange={(e) => setInputSymbol(e.target.value)}
                        onKeyDown={handleKeyDown}
                        className="bg-transparent text-5xl font-black text-white w-48 focus:outline-none uppercase border-b-2 border-transparent focus:border-blue-500 transition-all placeholder-gray-700"
                        placeholder="SYM"
                    />
                    <span className="text-[10px] font-bold text-gray-500 absolute -bottom-3 left-0 tracking-widest group-hover:text-blue-400 transition-colors">股票代码</span>
                </div>
                <button 
                    onClick={handleSymbolSubmit} 
                    className="bg-[#333] hover:bg-blue-600 text-gray-300 hover:text-white px-4 py-2 rounded-lg text-sm font-bold transition-all"
                >
                    加载
                </button>
             </div>

             {/* Connection Status */}
             <div className="flex items-center gap-3 bg-[#151515] px-4 py-2 rounded-full border border-[#333]">
                <div className={`w-2 h-2 rounded-full ${status === 'Connected' ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`}></div>
                <span className={`text-xs font-mono font-bold ${status === 'Connected' ? 'text-green-500' : 'text-red-500'}`}>
                    {status.toUpperCase()}
                </span>
             </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Panel: Market Data & P&L (7 cols) */}
            <div className="lg:col-span-7 flex flex-col gap-6">
                
                                {/* Big Price Display */}
                <div className="bg-[#1e1e1e] rounded-2xl p-8 border border-[#333] flex flex-col items-center justify-center h-72 relative overflow-hidden shadow-2xl">
                    <span className="text-gray-500 text-sm font-bold mb-2 tracking-[0.2em] uppercase">市场价格</span>
                    {lastPrice ? (
                        <div className="relative z-10 flex items-baseline">
                            <span className="text-4xl text-gray-500 font-light mr-2">$</span>
                            <span className={`text-9xl font-mono font-black tracking-tighter text-white drop-shadow-2xl`}>
                                {lastPrice.toFixed(2)}
                            </span>
                        </div>
                    ) : (
                        <span className="text-4xl text-gray-600 animate-pulse font-light">等待中...</span>
                    )}
                                        <div className={`relative z-10 mt-3 text-lg font-mono font-bold ${priceColor}`}>
                                            {priceDelta == null ? (
                                                <span className="text-gray-600">--</span>
                                            ) : (
                                                <span>
                                                    {priceDelta > 0 ? '▲' : priceDelta < 0 ? '▼' : '•'}
                                                    {' '}
                                                    {priceDelta > 0 ? '+' : ''}{priceDelta.toFixed(2)}
                                                    {priceDeltaPct != null ? (
                                                        <span className="opacity-80"> ({priceDeltaPct > 0 ? '+' : ''}{priceDeltaPct.toFixed(2)}%)</span>
                                                    ) : null}
                                                </span>
                                            )}
                                        </div>

                    {/* CCI Indicator Display */}
                    {indicatorValues?.CCI && (
                        <div className="relative z-10 mt-4 flex items-center gap-4 bg-[#252525] px-4 py-2 rounded-lg border border-[#333]">
                            <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">CCI(10)</span>
                            <div className="flex items-baseline gap-2">
                                <span className={`text-xl font-mono font-bold ${
                                    (indicatorValues.CCI.value || 0) > 100 ? 'text-red-400' : 
                                    (indicatorValues.CCI.value || 0) < -100 ? 'text-green-400' : 'text-blue-400'
                                }`}>
                                    {typeof indicatorValues.CCI.value === 'number' ? indicatorValues.CCI.value.toFixed(2) : '--'}
                                </span>
                                <span className="text-xs text-gray-600">
                                    (Prev: {typeof indicatorValues.CCI.prevValue === 'number' ? indicatorValues.CCI.prevValue.toFixed(2) : '--'})
                                </span>
                            </div>
                        </div>
                    )}

                    {/* Background decoration */}
                    <div className="absolute inset-0 bg-gradient-to-b from-transparent to-[#151515] pointer-events-none"></div>
                    <div className="absolute top-0 right-0 p-4 opacity-10">
                        <span className="text-9xl font-black text-white">{currentSymbol}</span>
                    </div>
                </div>

                {/* P&L Section */}
                <div className="bg-[#1e1e1e] rounded-2xl p-8 border border-[#333] flex-grow flex flex-col justify-center relative shadow-xl">
                    <div className="flex justify-between items-start mb-8">
                        <div className="flex flex-col">
                            <h3 className="text-gray-400 text-xs font-bold tracking-wider uppercase">未实现盈亏</h3>
                            {totalCashValue !== undefined && totalCashValue !== null && (
                                <span className="text-gray-600 text-[10px] font-mono mt-1">
                                    现金: ${totalCashValue.toLocaleString()}
                                </span>
                            )}
                        </div>
                        {effectiveTrade && (
                            <span className={`px-2 py-1 rounded text-[10px] font-bold border ${isProfit ? 'border-green-500/30 text-green-500 bg-green-500/10' : 'border-red-500/30 text-red-500 bg-red-500/10'}`}>
                                实时
                            </span>
                        )}
                    </div>
                    
                    <div className="flex flex-col items-center w-full">
                        {/* Current Trade P&L Section */}
                        <div className={`text-7xl font-bold mb-2 ${effectiveTrade ? pnlColor : 'text-gray-500'} transition-colors duration-300 tracking-tight`}>
                            {effectiveTrade ? (pnl > 0 ? '+' : '') + pnl.toFixed(2) : '0.00'}
                        </div>
                        <div className={`text-2xl font-mono mb-10 ${effectiveTrade ? pnlColor : 'text-gray-500'} opacity-80`}>
                            {effectiveTrade ? (pnlPercent > 0 ? '+' : '') + pnlPercent.toFixed(2) + '%' : '0.00%'}
                        </div>

                        {/* Current Trade P&L Bar Chart */}
                        <div className="w-full relative h-12">
                            {/* Background Track */}
                            <div className="absolute top-1/2 left-0 right-0 h-2 bg-[#252525] rounded-full -translate-y-1/2"></div>
                            {/* Center Marker */}
                            <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-gray-600 z-10"></div>
                            
                            {/* The Bar */}
                            <div
                                    className="absolute top-1/2 -translate-y-1/2 h-4 rounded-full transition-all duration-300 ease-out flex items-center"
                                    style={{
                                        left: (effectiveTrade && isProfit) ? '50%' : 'auto',
                                        right: (effectiveTrade && isProfit) ? 'auto' : '50%',
                                        width: effectiveTrade ? `${(Math.abs(pnl) / maxScale) * 50}%` : '0%',
                                    }}
                            >
                                <div className={`w-full h-full ${effectiveTrade ? barColor : 'bg-gray-500'} shadow-[0_0_15px_rgba(0,0,0,0.5)] rounded-full opacity-80`}></div>
                            </div>
                        </div>
                        
                        <div className="flex justify-between w-full text-[10px] text-gray-600 mt-2 font-mono uppercase tracking-widest">
                            <span>-${maxScale.toFixed(0)}</span>
                            <span>保本</span>
                            <span>+${maxScale.toFixed(0)}</span>
                        </div>

                        {/* Daily P&L Section */}
                        <div className="w-full mt-6 pt-6 border-t border-[#333]">
                            <div className="flex justify-between items-center mb-2">
                                <span className="text-[10px] text-gray-500 uppercase tracking-wider">
                                    今日已实现盈亏
                                </span>
                                <span className={`text-xs font-mono font-bold ${realizedPnL && realizedPnL >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                    {realizedPnL !== undefined && realizedPnL !== null ? (
                                        <>
                                            {realizedPnL > 0 ? '+' : ''}{realizedPnL.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                                        </>
                                    ) : (
                                        <span className="text-gray-600">--</span>
                                    )}
                                </span>
                            </div>
                             <div className="flex justify-between items-center mb-2">
                                <span className="text-[10px] text-gray-500 uppercase tracking-wider">
                                    未实现盈亏
                                </span>
                                <span className={`text-xs font-mono font-bold ${unrealizedPnL && unrealizedPnL >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                    {unrealizedPnL !== undefined && unrealizedPnL !== null ? (
                                        <>
                                            {unrealizedPnL > 0 ? '+' : ''}{unrealizedPnL.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                                        </>
                                    ) : (
                                        <span className="text-gray-600">--</span>
                                    )}
                                </span>
                            </div>
                        </div>

                        {/* Global Target P&L Section (Always Visible) */}
                        <div className="w-full mt-6 pt-6 border-t border-[#333]">
                            <div className="flex justify-between items-center mb-2">
                                <span className="text-[10px] text-gray-500 uppercase tracking-wider">
                                    全局目标盈亏 (vs 300股)
                                    {currentTotalEquity === undefined && <span className="text-red-500 ml-2">(无权益数据)</span>}
                                    {targetPrice === 0 && currentTotalEquity !== undefined && <span className="text-yellow-500 ml-2">(正在加载 TSLA 价格...)</span>}
                                </span>
                                <span className={`text-xs font-mono font-bold ${targetTextColor}`}>
                                    {targetPrice > 0 ? (
                                        <>
                                            {targetValueDiff > 0 ? '+' : ''}{targetValueDiff.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                                        </>
                                    ) : (
                                        <span className="text-gray-600">--</span>
                                    )}
                                </span>
                            </div>
                            
                            {/* Global Target P&L Bar Chart */}
                            <div className="w-full relative h-8">
                                {/* Background Track */}
                                <div className="absolute top-1/2 left-0 right-0 h-1.5 bg-[#252525] rounded-full -translate-y-1/2"></div>
                                {/* Center Marker */}
                                <div className="absolute left-1/2 top-0 bottom-0 w-px bg-gray-600 z-10"></div>
                                
                                {/* The Bar */}
                                <div
                                        className="absolute top-1/2 -translate-y-1/2 h-3 rounded-full transition-all duration-300 ease-out flex items-center"
                                        style={{
                                            left: isTargetSurplus ? '50%' : 'auto',
                                            right: isTargetSurplus ? 'auto' : '50%',
                                            width: targetPrice > 0 ? `${Math.min(50, (Math.abs(targetValueDiff) / maxTargetScale) * 50)}%` : '0%',
                                        }}
                                >
                                    <div className={`w-full h-full ${targetColor} shadow-[0_0_10px_rgba(0,0,0,0.3)] rounded-full opacity-80`}></div>
                                </div>
                            </div>
                            <div className="flex justify-between w-full text-[9px] text-gray-600 mt-1 font-mono uppercase tracking-widest">
                                <span>低于</span>
                                <span>目标</span>
                                <span>超出</span>
                            </div>
                        </div>

                        {/* Trade Info Grid (Always Visible, 0 if no trade) */}
                        <div className="grid grid-cols-3 gap-px bg-[#333] w-full mt-10 rounded-lg overflow-hidden border border-[#333]">
                            <div className="bg-[#1a1a1a] p-4 text-center">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">持仓</div>
                                <div className="text-white font-bold text-xl">{effectiveTrade ? effectiveTrade.quantity : 0}</div>
                            </div>
                            <div className="bg-[#1a1a1a] p-4 text-center">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">入场价</div>
                                <div className="text-white font-bold text-xl">{effectiveTrade ? effectiveTrade.entryPrice.toFixed(2) : '0.00'}</div>
                            </div>
                            <div className="bg-[#1a1a1a] p-4 text-center">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">市值</div>
                                <div className="text-white font-bold text-xl">{effectiveTrade ? (effectiveTrade.quantity * (lastPrice || 0)).toFixed(0) : '0'}</div>
                            </div>
                        </div>

                    </div>
                </div>
            </div>

            {/* Right Panel: Controls (5 cols) */}
            <div className="lg:col-span-5 flex flex-col gap-6 h-full">
                
                {/* Market Stats (Replaces Volume Chart) */}
                <div className="bg-[#1e1e1e] rounded-xl p-6 border border-[#333] shadow-lg">
                    <h4 className="text-gray-500 text-[10px] font-bold uppercase tracking-wider mb-4">市场统计 (时段)</h4>
                    {marketStats ? (
                        <div className="grid grid-cols-2 gap-4">
                            <div className="bg-[#151515] p-3 rounded-lg border border-[#333]">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">当日幅度</div>
                                <div className="flex justify-between items-baseline">
                                    <span className="text-red-400 font-mono text-sm">${marketStats.dayLow.toFixed(2)}</span>
                                    <span className="text-gray-600 text-xs">-</span>
                                    <span className="text-green-400 font-mono text-sm">${marketStats.dayHigh.toFixed(2)}</span>
                                </div>
                            </div>
                            <div className="bg-[#151515] p-3 rounded-lg border border-[#333]">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">RSI (14)</div>
                                <div className={`font-mono font-bold text-lg ${marketStats.rsi > 70 ? 'text-red-500' : marketStats.rsi < 30 ? 'text-green-500' : 'text-white'} flex items-center gap-1`}>
                                    {marketStats.rsi.toFixed(1)}
                                    {marketStats.rsi > 70 ? '▼' : marketStats.rsi < 30 ? '▲' : ''}
                                </div>
                            </div>
                            <div className="bg-[#151515] p-3 rounded-lg border border-[#333]">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">阻力位 (20周期)</div>
                                <div className="text-orange-400 font-mono font-bold text-lg">${marketStats.recentHigh.toFixed(2)}</div>
                            </div>
                            <div className="bg-[#151515] p-3 rounded-lg border border-[#333]">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">支撑位 (20周期)</div>
                                <div className="text-blue-400 font-mono font-bold text-lg">${marketStats.recentLow.toFixed(2)}</div>
                            </div>
                            <div className="bg-[#151515] p-3 rounded-lg border border-[#333]">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">波动率 (ATR 14)</div>
                                <div className="text-gray-300 font-mono font-bold text-lg">${marketStats.volatility.toFixed(2)}</div>
                            </div>
                            <div className="bg-[#151515] p-3 rounded-lg border border-[#333]">
                                <div className="text-gray-500 text-[10px] uppercase mb-1">趋势 (SMA20)</div>
                                <div className={`font-mono font-bold text-lg ${marketStats.trend === 'BULLISH' ? 'text-green-500' : 'text-red-500'} flex items-center gap-1`}>
                                    {marketStats.trend}
                                    <span>{marketStats.trend === 'BULLISH' ? '▲' : '▼'}</span>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="text-center text-gray-600 py-4 text-sm">等待数据...</div>
                    )}
                </div>

                {/* Limit Price Input */}
                <div className="bg-[#1e1e1e] rounded-xl p-6 border border-[#333] shadow-lg">
                    <div className="flex justify-between items-center mb-4">
                        <label className="text-gray-400 text-xs font-bold uppercase tracking-wider block">限价 (可选)</label>
                        <button
                            onClick={() => setLimitPrice('')}
                            className="text-[10px] font-bold bg-[#252525] hover:bg-[#333] text-gray-400 hover:text-white px-2 py-1 rounded border border-[#333] transition-colors uppercase tracking-wider"
                        >
                            重置为市价
                        </button>
                    </div>
                    <div className="flex items-center justify-between bg-[#151515] rounded-xl p-2 border border-[#333]">
                        <div className="flex items-center flex-grow">
                            <span className="text-gray-500 text-2xl font-bold px-4">$</span>
                            <input
                                type="number"
                                value={limitPrice}
                                onChange={(e) => setLimitPrice(e.target.value)}
                                placeholder={lastPrice ? lastPrice.toFixed(2) : "Market"}
                                className="bg-transparent text-left text-4xl font-black text-white w-full focus:outline-none font-mono placeholder-gray-700 appearance-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <button 
                                onClick={() => {
                                    const current = limitPrice ? parseFloat(limitPrice) : (lastPrice || 0);
                                    setLimitPrice((current + 0.1).toFixed(2));
                                }}
                                className="w-12 h-12 flex items-center justify-center bg-[#252525] hover:bg-[#333] rounded-lg text-white text-2xl font-bold border border-[#333] transition-colors"
                            >
                                +
                            </button>
                            <button 
                                onClick={() => {
                                    const current = limitPrice ? parseFloat(limitPrice) : (lastPrice || 0);
                                    setLimitPrice((current - 0.1).toFixed(2));
                                }}
                                className="w-12 h-12 flex items-center justify-center bg-[#252525] hover:bg-[#333] rounded-lg text-white text-2xl font-bold border border-[#333] transition-colors"
                            >
                                -
                            </button>
                        </div>
                    </div>
                </div>

                {/* Quantity Selector & Sliders Container */}
                <div className="flex flex-col gap-4">
                    {/* Quantity Selector (Moved to Bottom) */}
                    <div className="bg-[#1e1e1e] rounded-xl p-6 border border-[#333] shadow-lg">
                        <label className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-4 block">订单数量</label>
                        <div className="flex items-center justify-between bg-[#151515] rounded-xl p-2 border border-[#333]">
                            <button 
                                onClick={() => setQuantity(Math.max(1, quantity - 100))}
                                className="w-14 h-14 flex items-center justify-center bg-[#252525] hover:bg-[#333] rounded-lg text-white text-2xl font-bold transition-colors border border-[#333]"
                            >
                                -
                            </button>
                            <input
                                type="number"
                                value={quantity}
                                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                                className="bg-transparent text-center text-4xl font-black text-white w-full focus:outline-none font-mono appearance-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                            <button 
                                onClick={() => setQuantity(quantity + 100)}
                                className="w-14 h-14 flex items-center justify-center bg-[#252525] hover:bg-[#333] rounded-lg text-white text-2xl font-bold transition-colors border border-[#333]"
                            >
                                +
                            </button>
                        </div>
                        <div className="grid grid-cols-4 gap-2 mt-4">
                            {[10, 20, 50, 200].map(q => (
                                <button 
                                    key={q}
                                    onClick={() => setQuantity(q)}
                                    className={`py-2 rounded-lg text-xs font-bold transition-all ${quantity === q ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/20' : 'bg-[#252525] text-gray-400 hover:bg-[#333] hover:text-white'}`}
                                >
                                    {q}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Buy / Sell Sliders */}
                    <div className="grid grid-rows-2 gap-4 h-[180px] flex-shrink-0">
                        <SlideButton
                            onConfirm={() => handleOrder('BUY')}
                            label="买入"
                            type="BUY"
                            disabled={!canTrade}
                            className="h-full"
                        />
                        <SlideButton
                            onConfirm={() => handleOrder('SELL')}
                            label="卖出"
                            type="SELL"
                            disabled={!canTrade}
                            className="h-full"
                        />
                    </div>
                </div>
            </div>
        </div>

        {/* Open Orders Table */}
        <div className="mt-8 bg-[#1e1e1e] rounded-xl border border-[#333] overflow-hidden shadow-lg">
            <div className="p-4 border-b border-[#333] bg-[#252525] flex justify-between items-center">
                <h3 className="text-white font-bold text-lg">未结订单</h3>
                <span className="text-xs text-gray-500">
                    {openOrders?.length || 0} 活跃
                </span>
            </div>
            
            {openOrders && openOrders.length > 0 ? (
                <div className="overflow-x-auto">
                    <table className="w-full text-left">
                        <thead>
                            <tr className="text-gray-400 text-xs uppercase tracking-wider border-b border-[#333]">
                                <th className="p-4 font-medium">代码</th>
                                <th className="p-4 font-medium">方向</th>
                                <th className="p-4 font-medium text-right">数量</th>
                                <th className="p-4 font-medium text-right">类型</th>
                                <th className="p-4 font-medium text-right">价格</th>
                                <th className="p-4 font-medium text-right">状态</th>
                                <th className="p-4 font-medium text-right">已成交</th>
                                <th className="p-4 font-medium text-right">剩余</th>
                                <th className="p-4 font-medium text-right">操作</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[#333]">
                            {openOrders.map((order, idx) => (
                                <OrderRow 
                                    key={idx} 
                                    order={order} 
                                    modifyOrder={modifyOrder} 
                                    cancelOrder={cancelOrder} 
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="p-8 text-center text-gray-500">
                    <p>没有未结订单。</p>
                </div>
            )}
        </div>

        {/* Trade History Table */}
        <div className="mt-8 bg-[#1e1e1e] rounded-xl border border-[#333] overflow-hidden shadow-lg">
            <div className="p-4 border-b border-[#333] bg-[#252525] flex justify-between items-center">
                <div className="flex items-center gap-4">
                    <h3 className="text-white font-bold text-lg">交易历史 (今日)</h3>
                    <button 
                        onClick={() => requestTradeHistory && requestTradeHistory()}
                        className="px-3 py-1 bg-[#333] hover:bg-[#444] text-gray-300 rounded text-xs font-bold transition-colors flex items-center gap-1"
                    >
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                        刷新
                    </button>
                </div>
                <div className="flex bg-[#1e1e1e] rounded-lg p-1 border border-[#333]">
                    {(['1D', '2D', '1W', '1M'] as const).map((range) => (
                        <button
                            key={range}
                            onClick={() => setTimeRange(range)}
                            className={`px-3 py-1 rounded text-xs font-bold transition-all ${
                                timeRange === range 
                                    ? 'bg-[#333] text-white shadow' 
                                    : 'text-gray-500 hover:text-gray-300'
                            }`}
                        >
                            {range}
                        </button>
                    ))}
                </div>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-left">
                    <thead>
                        <tr className="text-gray-400 text-xs uppercase tracking-wider border-b border-[#333]">
                            <th className="p-4 font-medium">时间</th>
                            <th className="p-4 font-medium">代码</th>
                            <th className="p-4 font-medium">方向</th>
                            <th className="p-4 font-medium text-right">数量</th>
                            <th className="p-4 font-medium text-right">价格</th>
                            <th className="p-4 font-medium text-right">已实现盈亏</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-[#333]">
                        {groupedTrades && groupedTrades.length > 0 ? (
                            groupedTrades.map((group: any) => (
                                <GroupedTradeRow key={group.key} group={group} />
                            ))
                        ) : (
                            <tr>
                                <td colSpan={6} className="p-8 text-center text-gray-500">
                                    没有找到交易记录。 (服务器返回 {tradeHistory?.length || 0} 条记录)
                                </td>
                            </tr>
                        )}
                    </tbody>
                    {groupedTrades && groupedTrades.length > 0 && (
                        <tfoot>
                            <tr className="bg-[#252525] border-t border-[#333]">
                                <td colSpan={5} className="p-4 text-right font-bold text-gray-400 text-xs uppercase tracking-wider">
                                    列表总计 ({timeRange})
                                </td>
                                <td className={`p-4 text-right font-mono font-bold ${tableTotalPnL > 0 ? 'text-green-500' : tableTotalPnL < 0 ? 'text-red-500' : 'text-gray-500'}`}>
                                    {tableTotalPnL ? `$${tableTotalPnL.toFixed(2)}` : '$0.00'}
                                </td>
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
        </div>
    </div>
  );
}
