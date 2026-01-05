import { useState, KeyboardEvent, useEffect, useMemo } from 'react';
import { ComposedChart, Line, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, Scatter, LineChart } from 'recharts';
import { useIbkWebSocket } from './useIbkWebSocket';
import { SimpleTrader } from './components/SimpleTrader';


function App() {
  const { 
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
    tradeHistory,
    requestTradeHistory,
    notification,
    netLiquidation,
    totalCashValue,
    realizedPnL,
    unrealizedPnL,
    tslaPrice,
    tslaRefPrice,
    downloadProgress,
    indicatorValues
  } = useIbkWebSocket();
  const [isBacktestLoading, setBacktestLoading] = useState(false);
  const [symbol, setSymbol] = useState('TSLA');
  const [viewMode, setViewMode] = useState<'dashboard' | 'simple'>('simple');

  const [aiModels, setAiModels] = useState({ deepseek: true, gemini: true });

  const handleAnalysisClick = () => {
    const selected = Object.keys(aiModels).filter(k => aiModels[k as keyof typeof aiModels]);
    if (selected.length === 0) {
      alert('请至少选择一个 AI 模型');
      return;
    }
    requestAIAnalysis(selected);
  };

  const handleSymbolChange = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      changeSymbol(e.currentTarget.value);
      setSymbol(e.currentTarget.value.toUpperCase());
    }
  };

  const handleBacktestClick = () => {
    setBacktestLoading(true);
    requestBacktest();
    // 假设回测在5秒内完成，用于UI状态更新
    setTimeout(() => {
      setBacktestLoading(false)
    }, 5000);
  };

  // 当历史数据或回测结果更新时，准备用于图表的数据
  const chartData = useMemo(() => {
    if (!historicalData.length) return [];

    // Handle array or single object for backward compatibility
    const results = Array.isArray(backtestResult) ? backtestResult : (backtestResult ? [backtestResult] : []);
    
    // Use the first result for trade signals on the candlestick chart for now
    // to avoid visual clutter.
    const primaryResult = results[0];

    const tradesMap = new Map();
    if (primaryResult?.trades) {
      for (const trade of primaryResult.trades) {
        tradesMap.set(trade.time, trade);
      }
    }

    // 优化：仅显示最近的 200 个数据点以提升渲染性能
    const recentData = historicalData.slice(-200);

    return recentData.map(bar => {
      const trade = tradesMap.get(bar.time);
      return {
        ...bar,
        candle: [bar.open, bar.close], // 用于K线实体
        // 如果有交易，则在K线下方/上方设置标记点
        buySignal: trade && trade.type === 'entry' ? bar.low - 2 : null, // 在K线低点下方标记
        sellSignal: trade && trade.type.startsWith('exit') ? bar.high + 2 : null, // 在K线高点上方标记
      };
    });
  }, [historicalData, backtestResult]);

  // Prepare data for the comparison equity curve chart
  const equityCurveData = useMemo(() => {
      if (!backtestResult) return [];
      const results = Array.isArray(backtestResult) ? backtestResult : [backtestResult];
      if (results.length === 0) return [];

      // Collect all unique timestamps from all histories
      const timeSet = new Set<string>();
      results.forEach((res: any) => {
          res.balanceHistory.forEach((item: any) => timeSet.add(item.time));
      });
      const sortedTimes = Array.from(timeSet).sort();

      // Create data points with forward fill logic
      let lastBalances: Record<string, number> = {};
      // Initialize lastBalances with initial balance
      results.forEach((res: any) => {
          lastBalances[res.provider || 'Default'] = res.initialBalance;
      });

      return sortedTimes.map(time => {
          const point: any = { time };
          results.forEach((res: any) => {
              const provider = res.provider || 'Default';
              const historyItem = res.balanceHistory.find((h: any) => h.time === time);
              
              if (historyItem) {
                  lastBalances[provider] = historyItem.balance;
              }
              point[`balance_${provider}`] = lastBalances[provider];
          });
          return point;
      });
  }, [backtestResult]);

  // Prepare data for the live trading equity curve
  const liveEquityCurveData = useMemo(() => {
    if (!tradeHistory || tradeHistory.length === 0) return [];
    
    let cumulativePnL = 0;
    // Sort by time
    const sortedTrades = [...tradeHistory].sort((a: any, b: any) => new Date(a.time).getTime() - new Date(b.time).getTime());
    
    return sortedTrades.map((trade: any) => {
      cumulativePnL += (trade.realizedPnL || 0);
      return {
        time: new Date(trade.time).toLocaleTimeString(),
        pnl: cumulativePnL,
        originalTime: trade.time,
        ...trade
      };
    });
  }, [tradeHistory]);

  const dataDateRange = useMemo(() => {
    if (!historicalData || historicalData.length === 0) return null;
    const start = historicalData[0].time; // Format: YYYYMMDD  HH:mm:ss
    const end = historicalData[historicalData.length - 1].time;
    
    const formatDate = (t: string) => {
        if (typeof t === 'string' && t.length >= 8) {
            return `${t.substring(0, 4)}-${t.substring(4, 6)}-${t.substring(6, 8)}`;
        }
        return t;
    };

    return `${formatDate(start)} ~ ${formatDate(end)}`;
  }, [historicalData]);



  return (
    <div className="bg-[#121212] text-[#e0e0e0] min-h-screen p-8 font-sans">
      <div className="flex justify-between items-center border-b border-[#333] pb-4 mb-8">
        <h1 className="text-white font-medium text-3xl">
            ScalpMaster AI
        </h1>
        <div className="flex gap-2 bg-[#1e1e1e] p-1 rounded-lg border border-[#333]">
            <button 
                onClick={() => setViewMode('dashboard')}
                className={`px-4 py-2 rounded-md text-sm font-medium transition-all ${viewMode === 'dashboard' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}
            >
                仪表盘
            </button>
            <button 
                onClick={() => setViewMode('simple')}
                className={`px-4 py-2 rounded-md text-sm font-medium transition-all ${viewMode === 'simple' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}
            >
                极简交易
            </button>
        </div>
      </div>
      
      {errorMessage && (
        <div className="bg-red-900/50 border border-red-500 text-red-200 px-4 py-3 rounded mb-6 flex items-center justify-between">
          <span>⚠️ {errorMessage}</span>
          <button onClick={() => window.location.reload()} className="text-sm underline hover:text-white">刷新重试</button>
        </div>
      )}

      {downloadProgress && (
        <div className="bg-blue-900/30 border border-blue-500/50 text-blue-200 px-6 py-4 rounded-xl mb-6 shadow-lg animate-pulse">
            <div className="flex justify-between items-center mb-2">
                <span className="font-bold flex items-center gap-2">
                    <span className="w-2 h-2 bg-blue-400 rounded-full animate-ping"></span>
                    正在下载历史数据...
                </span>
                <span className="font-mono text-blue-300">{downloadProgress.progress}%</span>
            </div>
            <div className="w-full bg-blue-900/50 rounded-full h-2.5 mb-2">
                <div className="bg-blue-500 h-2.5 rounded-full transition-all duration-500" style={{ width: `${downloadProgress.progress}%` }}></div>
            </div>
            <div className="flex justify-between text-xs text-blue-400/80">
                <span>当前进度: {downloadProgress.current || '处理中...'}</span>
                <span>剩余: {downloadProgress.remaining} 块</span>
            </div>
        </div>
      )}

      {viewMode === 'simple' ? (
        <SimpleTrader 
            status={status}
            lastPrice={lastPrice}
            activeTrade={activeTrade}
            positions={positions}
            openOrders={openOrders}
            placeOrder={placeOrder}
            cancelOrder={cancelOrder}
            modifyOrder={modifyOrder}
            changeSymbol={changeSymbol}
            currentSymbol={symbol}
            onSymbolChange={setSymbol}
            lastTradeEvent={lastTradeEvent}
            historicalData={historicalData}
            tradeHistory={tradeHistory}
            requestTradeHistory={requestTradeHistory}
            notification={notification}
            netLiquidation={netLiquidation}
            totalCashValue={totalCashValue}            realizedPnL={realizedPnL}
            unrealizedPnL={unrealizedPnL}            tslaPrice={tslaPrice}
            tslaRefPrice={tslaRefPrice}
            indicatorValues={indicatorValues}
        />
      ) : (
        <>
      {/* Dashboard Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8 bg-[#1e1e1e] p-4 rounded-xl border border-[#333] shadow-lg">
        
        {/* Left: Status & Symbol */}
        <div className="flex items-center gap-6">
            <div className="flex items-center gap-2">
                <div className={`w-3 h-3 rounded-full ${status === 'Connected' ? 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)]' : 'bg-red-500'}`}></div>
                <span className="text-sm font-medium text-gray-300">{status}</span>
            </div>

            {lastPrice !== null && (
                <div className="flex items-baseline gap-2">
                    <span className="text-xl font-black text-white tracking-wide">{symbol.toUpperCase()}</span>
                    <span className="text-2xl font-bold text-emerald-400">${lastPrice.toFixed(2)}</span>
                </div>
            )}
        </div>

        {/* Middle: Data Range Info */}
        {dataDateRange && (
            <div className="flex flex-col items-center px-6 border-x border-[#333]">
                <span className="text-xs text-gray-500 uppercase tracking-wider font-bold mb-1">回测数据范围</span>
                <div className="flex items-center gap-2">
                    <span className="text-blue-400 font-mono font-bold">{dataDateRange}</span>
                    <span className="text-xs text-gray-600 bg-[#121212] px-2 py-0.5 rounded-full">
                        {historicalData.length.toLocaleString()} K线
                    </span>
                </div>
            </div>
        )}
        
        {/* Right: Strategy Controls */}
        <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 bg-[#121212] border border-[#333] px-3 py-1.5 rounded-lg hover:border-[#555] transition-colors">
                <span className="text-xs text-gray-500 font-bold uppercase">策略</span>
                <select 
                    className="bg-transparent text-white text-sm focus:outline-none min-w-[180px] cursor-pointer"
                    value={activeStrategy || ''}
                    onChange={(e) => setActiveStrategy(e.target.value)}
                >
                    <option value="" disabled>选择策略...</option>
                    <option value="ThreeForcesPO">Three Forces PO (Trend+Mom+Vol)</option>
                    <option value="CCI_Reversal">CCI Reversal (10, 100/-100)</option>
                    {analyses.map(a => (
                        <option key={a.provider} value={a.provider}>{a.provider}</option>
                    ))}
                </select>
            </div>
          
            <button 
              onClick={() => toggleAutoTrading(!isAutoTrading)}
              disabled={!activeStrategy && !isAutoTrading}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-bold transition-all shadow-lg ${
                isAutoTrading 
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500 shadow-emerald-900/30' 
                  : (!activeStrategy ? 'bg-gray-800 text-gray-600 cursor-not-allowed' : 'bg-gray-700 text-gray-300 hover:bg-gray-600')
              }`}
              title={!activeStrategy ? "请先选择一个策略" : ""}
            >
              <div className={`w-2 h-2 rounded-full ${isAutoTrading ? 'bg-white animate-pulse' : 'bg-gray-500'}`}></div>
              {isAutoTrading ? '自动交易开启' : '自动交易关闭'}
            </button>
        </div>
      </div>

      {activeTrade && (
        <div className="mb-8 bg-blue-900/30 border border-blue-500/50 p-4 rounded-lg animate-pulse">
          <h3 className="text-blue-400 font-bold mb-2">当前持仓中 (LIVE)</h3>
          <div className="flex gap-6">
            <p>方向: <span className="text-green-400 font-bold">BUY</span></p>
            <p>数量: {activeTrade.quantity}</p>
            <p>入场价: ${activeTrade.entryPrice.toFixed(2)}</p>
            <p>当前盈亏: <span className={(lastPrice || 0) > activeTrade.entryPrice ? 'text-green-500' : 'text-red-500'}>
              ${(((lastPrice || 0) - activeTrade.entryPrice) * activeTrade.quantity).toFixed(2)}
            </span></p>
          </div>
        </div>
      )}

      <div className="mb-8 flex gap-5 items-center">
        <div>
          <label htmlFor="symbol-input" className="mr-3">股票代码:</label>
          <input
            id="symbol-input"
            type="text"
            defaultValue={symbol}
            onKeyDown={handleSymbolChange}
            className="p-2 text-base bg-[#2a2a2a] text-[#e0e0e0] border border-[#444] rounded focus:outline-none focus:border-blue-500"
          />
        </div>
        <div className="flex gap-3 items-center">
          {/* AI Model Selection */}
          <div className="flex items-center gap-3 bg-[#1e1e1e] px-3 py-2 rounded border border-[#333]">
             <span className="text-xs text-gray-500 font-bold uppercase">AI Models:</span>
             <label className="flex items-center gap-1.5 cursor-pointer hover:text-white transition-colors select-none">
               <input 
                 type="checkbox" 
                 checked={aiModels.deepseek}
                 onChange={e => setAiModels(prev => ({ ...prev, deepseek: e.target.checked }))}
                 className="rounded bg-[#333] border-gray-600 text-blue-500 focus:ring-0 focus:ring-offset-0 w-3.5 h-3.5"
               />
               <span className="text-xs text-gray-300 font-bold">DeepSeek</span>
             </label>
             <label className="flex items-center gap-1.5 cursor-pointer hover:text-white transition-colors select-none">
               <input 
                 type="checkbox" 
                 checked={aiModels.gemini}
                 onChange={e => setAiModels(prev => ({ ...prev, gemini: e.target.checked }))}
                 className="rounded bg-[#333] border-gray-600 text-purple-500 focus:ring-0 focus:ring-offset-0 w-3.5 h-3.5"
               />
               <span className="text-xs text-gray-300 font-bold">Gemini</span>
             </label>
          </div>

          <button 
            onClick={handleAnalysisClick} 
            disabled={status !== 'Connected' || historicalData.length === 0 || isAnalysisLoading}
            className={`px-5 py-2 text-base cursor-pointer text-white rounded transition-colors ${
              isAnalysisLoading || status !== 'Connected' 
                ? 'bg-[#333] opacity-50 cursor-not-allowed' 
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {isAnalysisLoading ? '正在分析中...' : '获取 AI 分析'}
          </button>
          <button
            onClick={handleBacktestClick}
            disabled={status !== 'Connected' || historicalData.length === 0 || isBacktestLoading}
            className={`px-5 py-2 text-base cursor-pointer text-white rounded transition-colors ${
              isBacktestLoading || status !== 'Connected' 
                ? 'bg-[#333] opacity-50 cursor-not-allowed' 
                : 'bg-green-600 hover:bg-green-700'
            }`}
          >
            {isBacktestLoading ? '回测运行中...' : '运行策略回测'}
          </button>
          {status !== 'Connected' && <p className="text-red-500 text-sm">请等待 WebSocket 连接成功。</p>}
        </div>
      </div>

      {analyses.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(350px,1fr))] gap-8 mb-8">
          {analyses.map((item) => ( // 使用 provider 作为 key
            <div key={item.provider} className="border border-[#333] rounded-xl p-6 bg-[#1e1e1e] flex flex-col shadow-lg">
              <h2 className="mt-0 border-b border-[#444] pb-2 text-[#00aaff] text-xl font-bold mb-4">{item.provider} AI 分析师报告</h2>
              <div className="whitespace-pre-wrap leading-relaxed flex-grow text-gray-300">
                {item.analysis}
              </div>
            </div>
          ))}
        </div>
      )}

      {(isAutoTrading || tradeHistory.length > 0) && (
        <div className="border border-[#333] rounded-xl p-6 bg-[#1e1e1e] shadow-lg mb-8">
          <h2 className="mt-0 border-b border-[#444] pb-2 text-[#28a745] text-xl font-bold mb-4 flex items-center">
            实时交易表现 
            {isAutoTrading && <span className="text-xs bg-green-600 text-white px-2 py-1 rounded ml-2 animate-pulse">RUNNING</span>}
          </h2>
          
          <div className="grid grid-cols-4 gap-4 mb-6">
             <div className="bg-[#2a2a2a] p-4 rounded-lg">
                <div className="text-gray-400 text-sm">总盈亏 (已实现)</div>
                <div className={`text-2xl font-bold ${realizedPnL && realizedPnL >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                  ${realizedPnL?.toLocaleString() || '0.00'}
                </div>
             </div>
             <div className="bg-[#2a2a2a] p-4 rounded-lg">
                <div className="text-gray-400 text-sm">交易次数</div>
                <div className="text-2xl font-bold text-white">{tradeHistory.length}</div>
             </div>
             <div className="bg-[#2a2a2a] p-4 rounded-lg">
                <div className="text-gray-400 text-sm">净流动性 (Net Liq)</div>
                <div className="text-2xl font-bold text-blue-400">${netLiquidation?.toLocaleString() || '0.00'}</div>
             </div>
             <div className="bg-[#2a2a2a] p-4 rounded-lg">
                <div className="text-gray-400 text-sm">当前持仓</div>
                <div className="text-2xl font-bold text-yellow-400">{positions.length}</div>
             </div>
          </div>

          <h3 className="mt-4 border-t border-[#444] pt-4 text-lg font-bold mb-4">资金收益曲线 (实时盈亏)</h3>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart
              data={liveEquityCurveData}
              margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#444" />
              <XAxis dataKey="time" stroke="#888" />
              <YAxis 
                stroke="#888"
                tickFormatter={(val) => `$${val}`} 
              />
              <Tooltip 
                contentStyle={{ backgroundColor: '#2a2a2a', border: '1px solid #444' }} 
                formatter={(value: any) => [`$${Number(value).toLocaleString()}`, '盈亏']}
                labelFormatter={(label) => `时间: ${label}`}
              />
              <Legend wrapperStyle={{ color: '#e0e0e0' }}/>
              <Line 
                type="stepAfter" 
                dataKey="pnl" 
                stroke="#00c853" 
                name="累计盈亏" 
                strokeWidth={2}
                dot={{ r: 4, fill: '#00c853' }}
              />
            </LineChart>
          </ResponsiveContainer>

          <h3 className="mt-4 border-t border-[#444] pt-4 text-lg font-bold mb-4">交易记录</h3>
          <div className="overflow-x-auto max-h-60 overflow-y-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="sticky top-0 bg-[#1e1e1e]">
                <tr className="border-b border-[#444] text-[#888]">
                  <th className="p-2">时间</th>
                  <th className="p-2">代码</th>
                  <th className="p-2">操作</th>
                  <th className="p-2">数量</th>
                  <th className="p-2">价格</th>
                  <th className="p-2">盈亏</th>
                </tr>
              </thead>
              <tbody>
                {[...tradeHistory].reverse().map((trade: any, idx: number) => (
                  <tr key={idx} className="border-b border-[#333] hover:bg-[#2a2a2a]">
                    <td className="p-2 text-gray-400">{new Date(trade.time).toLocaleTimeString()}</td>
                    <td className="p-2 font-bold text-blue-400">{trade.symbol}</td>
                    <td className={`p-2 font-bold ${trade.action === 'BUY' ? 'text-green-500' : 'text-red-500'}`}>
                      {trade.action}
                    </td>
                    <td className="p-2">{trade.quantity}</td>
                    <td className="p-2">${trade.price?.toFixed(2)}</td>
                    <td className={`p-2 font-bold ${trade.realizedPnL > 0 ? 'text-green-500' : trade.realizedPnL < 0 ? 'text-red-500' : 'text-gray-400'}`}>
                      {trade.realizedPnL ? `$${trade.realizedPnL.toFixed(2)}` : '-'}
                    </td>
                  </tr>
                ))}
                {tradeHistory.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-4 text-center text-gray-500">本次会话暂无交易记录。</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {backtestResult && (
        <div className="border border-[#333] rounded-xl p-6 bg-[#1e1e1e] shadow-lg mb-8">
          <h2 className="mt-0 border-b border-[#444] pb-2 text-[#28a745] text-xl font-bold mb-4">策略回测对比</h2>
          
          <div className="overflow-x-auto mb-8">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#444] text-[#888]">
                  <th className="p-2">模型/策略</th>
                  <th className="p-2">总收益率</th>
                  <th className="p-2">胜率</th>
                  <th className="p-2">交易次数</th>
                  <th className="p-2">最终资金</th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(backtestResult) ? backtestResult : [backtestResult]).map((res: any, idx: number) => (
                  <tr key={idx} className="border-b border-[#333] hover:bg-[#2a2a2a]">
                    <td className="p-2 font-bold text-blue-400">{res.provider || 'Default'}</td>
                    <td className={`p-2 font-bold ${Number(res.totalReturn) > 0 ? 'text-green-500' : 'text-red-500'}`}>
                      {res.totalReturn}%
                    </td>
                    <td className="p-2">{res.winRate}%</td>
                    <td className="p-2">{res.totalTrades}</td>
                    <td className="p-2">${Number(res.finalBalance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="mt-4 border-t border-[#444] pt-4 text-lg font-bold mb-4">资金收益曲线对比</h3>
          <ResponsiveContainer width="100%" height={400}>
            <LineChart
              data={equityCurveData}
              margin={{
                top: 5,
                right: 30,
                left: 20,
                bottom: 5,
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#444" />
              <XAxis dataKey="time" stroke="#888" />
              <YAxis 
                stroke="#888"
                domain={['auto', 'auto']}
                tickFormatter={(val) => `$${Number(val).toLocaleString()}`} />
              <Tooltip 
                contentStyle={{ backgroundColor: '#2a2a2a', border: '1px solid #444' }} 
                formatter={(value: any) => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                />
              <Legend wrapperStyle={{ color: '#e0e0e0' }}/>
              {(Array.isArray(backtestResult) ? backtestResult : [backtestResult]).map((res: any, idx: number) => {
                  const colors = ['#8884d8', '#82ca9d', '#ffc658', '#ff7300', '#0088fe'];
                  return (
                    <Line 
                        key={idx}
                        type="monotone" 
                        dataKey={`balance_${res.provider || 'Default'}`} 
                        stroke={colors[idx % colors.length]} 
                        name={`${res.provider || 'Default'} 资金`} 
                        dot={false} 
                        strokeWidth={2}
                    />
                  );
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {status === 'Connected' && historicalData.length > 0 ? (
        <>
          <h2 className="text-xl font-bold mb-4">{symbol.toUpperCase()} - 1个月 (5分钟K线)</h2>
          <ResponsiveContainer width="100%" height={400}>
            <ComposedChart // 使用我们准备好的 chartData
              data={chartData}
              margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#444" />
              <XAxis dataKey="time" stroke="#888" />
              <YAxis
                orientation="right"
                domain={['dataMin - 5', 'dataMax + 5']}
                stroke="#888"
                tickFormatter={(val) => `$${val}`}
              />
              <Tooltip contentStyle={{ backgroundColor: '#2a2a2a', border: '1px solid #444' }} />
              <Legend wrapperStyle={{ color: '#e0e0e0' }} />
              {/* K线实体 */}
              <Bar dataKey="candle" fill="#8884d8" barSize={4} name="开盘/收盘" />
              {/* K线影线 (用Line模拟) */}
              <Line
                dataKey="high"
                stroke="transparent"
                dot={false}
                activeDot={false}
              />
              <Line
                dataKey="low"
                stroke="transparent"
                dot={false}
                activeDot={false}
              />
              {/* 买入信号标记 */}
              <Scatter
                dataKey="buySignal"
                fill="#00c853" // 亮绿色
                shape="triangle"
                name="买入信号"
              />
              {/* 卖出信号标记 */}
              <Scatter
                dataKey="sellSignal"
                fill="#ff1744" // 亮红色
                shape="triangle"
                name="卖出信号"
              />
            </ComposedChart>
          </ResponsiveContainer>
        </>
      ) : (
        <p className="text-center p-16 text-gray-500">
          {status === 'Connected' ? '正在等待服务器数据...' : '正在尝试连接服务器... 请确保 IB Gateway 已运行。'}
        </p>
      )}
        </>
      )}
    </div>
  );
}
export default App;