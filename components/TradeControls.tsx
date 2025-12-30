import React from 'react';
import { OrderSide } from '../types';

interface TradeControlsProps {
  onTrade: (side: OrderSide) => void;
  currentPrice: number;
  disabled: boolean;
}

export const TradeControls: React.FC<TradeControlsProps> = ({ onTrade, currentPrice, disabled }) => {
  return (
    <div className="grid grid-cols-2 gap-4">
      <button
        onClick={() => onTrade(OrderSide.BUY)}
        disabled={disabled}
        className="group relative flex flex-col items-center justify-center p-6 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-lg hover:shadow-emerald-900/20 active:scale-95"
      >
        <span className="text-2xl font-black text-white tracking-wider mb-1">买入</span>
        <span className="text-emerald-200 text-xs font-mono group-hover:text-white">
          @ {currentPrice.toFixed(2)}
        </span>
        <div className="absolute inset-0 border-2 border-transparent group-hover:border-emerald-300/30 rounded-xl transition-colors"></div>
      </button>

      <button
        onClick={() => onTrade(OrderSide.SELL)}
        disabled={disabled}
        className="group relative flex flex-col items-center justify-center p-6 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-lg hover:shadow-rose-900/20 active:scale-95"
      >
        <span className="text-2xl font-black text-white tracking-wider mb-1">卖出</span>
        <span className="text-rose-200 text-xs font-mono group-hover:text-white">
          @ {currentPrice.toFixed(2)}
        </span>
        <div className="absolute inset-0 border-2 border-transparent group-hover:border-rose-300/30 rounded-xl transition-colors"></div>
      </button>
    </div>
  );
};