import React from 'react';
import { StockData } from '../types';

interface StockTickerProps {
  data: StockData | null;
  isLoading: boolean;
}

export const StockTicker: React.FC<StockTickerProps> = ({ data, isLoading }) => {
  if (isLoading || !data) {
    return <div className="animate-pulse h-24 bg-slate-800 rounded-xl w-full"></div>;
  }

  const isPositive = data.change >= 0;

  return (
    <div className="bg-slate-800 p-6 rounded-xl shadow-lg border border-slate-700 flex justify-between items-center">
      <div>
        <h1 className="text-4xl font-bold text-white tracking-tight">{data.symbol}</h1>
        <p className="text-slate-400 text-sm mt-1">NASDAQ • 实时快照</p>
      </div>
      
      <div className="text-right">
        <div className="text-5xl font-mono font-medium text-white">
          {data.price.toFixed(2)}
        </div>
        <div className={`flex items-center justify-end gap-2 mt-2 ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
          <span className="text-lg font-bold">
            {isPositive ? '+' : ''}{data.change.toFixed(2)}
          </span>
          <span className="bg-slate-900/50 px-2 py-0.5 rounded text-sm font-mono">
            {isPositive ? '+' : ''}{data.changePercent.toFixed(2)}%
          </span>
        </div>
      </div>
    </div>
  );
};