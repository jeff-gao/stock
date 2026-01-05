import { useState, useEffect, useRef, useCallback } from 'react';

// WebSocket 现在与 Vite 开发服务器共享主机和端口
const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const WEBSOCKET_URL = `${wsProtocol}//${window.location.host}/ws`;

type Analysis = {
  provider: string;
  analysis: string;
};

type HistoricalData = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
};

export function useIbkWebSocket() {
  const [status, setStatus] = useState('Disconnected');
  const [historicalData, setHistoricalData] = useState<HistoricalData[]>([]);
  const [lastPrice, setLastPrice] = useState<number | null>(null);
  const [analyses, setAnalyses] = useState<Analysis[]>([]);
  const [backtestResult, setBacktestResult] = useState<any | null>(null);
  const [isAnalysisLoading, setAnalysisLoading] = useState(false);
  const [isAutoTrading, setIsAutoTrading] = useState(false);
  const [activeTrade, setActiveTrade] = useState<any | null>(null);
  const [positions, setPositions] = useState<any[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeStrategy, setActiveStrategyState] = useState<string | null>(null);
  const [lastTradeEvent, setLastTradeEvent] = useState<{status: 'OPEN' | 'CLOSED', trade: any} | null>(null);
  const [openOrders, setOpenOrders] = useState<any[]>([]);
  const [tradeHistory, setTradeHistory] = useState<any[]>([]);
  const [notification, setNotification] = useState<{message: string, type: 'success' | 'info' | 'error'} | null>(null);
  const [netLiquidation, setNetLiquidation] = useState<number | null>(null);
  const [totalCashValue, setTotalCashValue] = useState<number | null>(null);
  const [realizedPnL, setRealizedPnL] = useState<number | null>(null);
  const [unrealizedPnL, setUnrealizedPnL] = useState<number | null>(null);
  const [tslaPrice, setTslaPrice] = useState<number | null>(null);
  const [tslaRefPrice, setTslaRefPrice] = useState<number | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{progress: number, current: string, total: number, remaining: number} | null>(null);
  const [indicatorValues, setIndicatorValues] = useState<Record<string, any>>({});
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    function connect() {
      ws.current = new WebSocket(WEBSOCKET_URL);

      ws.current.onopen = () => {
        console.log('WebSocket Connected');
        setStatus('Connected');
        setErrorMessage(null);
        // 连接成功后，清空旧的分析数据，确保不会显示过时的报告
        setAnalyses([]);
        setBacktestResult(null);
      };

      ws.current.onclose = () => {
        console.log('WebSocket Disconnected');
        setStatus('Disconnected');
        // 尝试在 3 秒后重连
        setTimeout(connect, 3000);
      };

      ws.current.onmessage = (event) => {
        const message = JSON.parse(event.data);
        switch (message.type) {
          case 'historical_data':
            setHistoricalData(message.payload);
            break;
          case 'last_price':
            setLastPrice(message.payload);
            break;
          case 'tsla_price':
            setTslaPrice(message.payload);
            break;
          case 'tsla_ref_price':
            setTslaRefPrice(message.payload);
            break;
          case 'indicator_update':
            setIndicatorValues(prev => ({ ...prev, [message.payload.name]: message.payload }));
            break;
          case 'download_progress':
            setDownloadProgress(message.payload);
            break;
          case 'analysis_result':
            setAnalyses(message.payload);
            // 当收到分析结果时，结束加载状态
            setAnalysisLoading(false);
            break;
          case 'backtest_result':
            setBacktestResult(message.payload);
            break;
          case 'status_update':
            if (message.payload.isAutoTrading !== undefined) {
              setIsAutoTrading(message.payload.isAutoTrading);
            }
            break;
          case 'trade_update':
            setLastTradeEvent(message.payload);
            if (message.payload.status === 'OPEN') {
              setActiveTrade(message.payload.trade);
            } else if (message.payload.status === 'CLOSED') {
              setActiveTrade(null);
              // Optionally show a notification for closed trade
              console.log('Trade Closed:', message.payload);
            }
            break;
          case 'all_positions':
            setPositions(message.payload);
            break;
          case 'open_orders':
            setOpenOrders(message.payload);
            break;
          case 'trade_history':
            setTradeHistory(message.payload);
            break;
          case 'account_update':
            if (message.payload.netLiquidation) {
              setNetLiquidation(message.payload.netLiquidation);
            }
            if (message.payload.totalCashValue) {
              setTotalCashValue(message.payload.totalCashValue);
            }
            break;
          case 'account_cash':
            setTotalCashValue(message.payload);
            break;
          case 'account_net_liquidation':
            setNetLiquidation(message.payload);
            break;
          case 'account_realized_pnl':
            setRealizedPnL(message.payload);
            break;
          case 'account_unrealized_pnl':
            setUnrealizedPnL(message.payload);
            break;
          case 'active_strategy_update':
            setActiveStrategyState(message.payload);
            break;
          case 'notification':
            setNotification(message.payload);
            break;
          case 'reset':
            // 后端请求重置数据，清空所有前端状态
            setHistoricalData([]);
            setLastPrice(null);
            setAnalyses([]);
            setBacktestResult(null);
            setActiveTrade(null);
            break;
          case 'error':
            setErrorMessage(message.payload);
            // 10秒后自动清除错误信息
            setTimeout(() => setErrorMessage(null), 10000);
            break;
        }
      };

      ws.current.onerror = (error) => {
        console.error('WebSocket Error:', error);
        ws.current?.close();
      };
    }

    connect();

    return () => {
      ws.current?.close();
    };
  }, []);

  const requestAIAnalysis = useCallback((models?: string[]) => {
    if (ws.current?.readyState === WebSocket.OPEN) {
      // 在发送请求时，开始加载状态
      setAnalysisLoading(true);
      ws.current.send(JSON.stringify({ type: 'request_analysis', payload: { models } }));
    }
  }, []);

  const requestBacktest = useCallback(() => {
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: 'request_backtest' }));
    }
  }, []);

  const toggleAutoTrading = useCallback((enable: boolean) => {
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: 'toggle_auto_trading', payload: enable }));
    }
  }, []);

  const changeSymbol = useCallback((symbol: string) => {
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: 'change_symbol', payload: symbol }));
    }
  }, []);

  const setActiveStrategy = useCallback((provider: string) => {
      if (ws.current && ws.current.readyState === WebSocket.OPEN) {
          ws.current.send(JSON.stringify({ type: 'set_active_strategy', payload: provider }));
      }
  }, []);

  const placeOrder = useCallback((action: 'BUY' | 'SELL', quantity: number, price?: number) => {
      if (ws.current && ws.current.readyState === WebSocket.OPEN) {
          ws.current.send(JSON.stringify({ type: 'place_order', payload: { action, quantity, price } }));
      }
  }, []);

  const cancelOrder = useCallback((orderId: number) => {
      if (ws.current && ws.current.readyState === WebSocket.OPEN) {
          ws.current.send(JSON.stringify({ type: 'cancel_order', payload: orderId }));
      }
  }, []);

  const modifyOrder = useCallback((orderId: number, price: number) => {
      if (ws.current && ws.current.readyState === WebSocket.OPEN) {
          ws.current.send(JSON.stringify({ type: 'modify_order', payload: { orderId, price } }));
      }
  }, []);

  const requestOpenOrders = useCallback(() => {
      if (ws.current && ws.current.readyState === WebSocket.OPEN) {
          ws.current.send(JSON.stringify({ type: 'request_open_orders' }));
      }
  }, []);

  const requestTradeHistory = useCallback(() => {
      if (ws.current && ws.current.readyState === WebSocket.OPEN) {
          ws.current.send(JSON.stringify({ type: 'request_trade_history' }));
      }
  }, []);

  return { 
    status, 
    historicalData, 
    lastPrice, 
    analyses, 
    backtestResult, 
    isAnalysisLoading, 
    isAutoTrading,
    activeTrade,
    positions,
    openOrders,
    errorMessage,
    activeStrategy,
    lastTradeEvent,
    requestAIAnalysis,  
    requestBacktest, 
    changeSymbol,
    toggleAutoTrading,
    setActiveStrategy,
    placeOrder,
    cancelOrder,
    modifyOrder,
    requestOpenOrders,
    requestTradeHistory,
    tradeHistory,
    notification,
    netLiquidation,
    totalCashValue,
    realizedPnL,
    unrealizedPnL,
    tslaPrice,
    tslaRefPrice,
    downloadProgress,
    indicatorValues
  };
}