import React from 'react';
import { TradeRecord, OrderSide } from '../types';

interface TradeLogProps {
  trades: TradeRecord[];
}

export const TradeLog: React.FC<TradeLogProps> = ({ trades }) => {
  return (
    <div className="bg-slate-800 rounded-xl shadow-lg border border-slate-700 overflow-hidden flex flex-col h-full">
      <div className="p-4 border-b border-slate-700">
        <h3 className="text-slate-300 font-semibold text-sm uppercase tracking-wider">交易日志</h3>
      </div>
      <div className="overflow-y-auto flex-1 p-0">
        <table className="w-full text-sm text-left">
          <thead className="text-xs text-slate-400 bg-slate-900/50 sticky top-0">
            <tr>
              <th className="px-4 py-3 font-medium">时间</th>
              <th className="px-4 py-3 font-medium">方向</th>
              <th className="px-4 py-3 font-medium text-right">价格</th>
              <th className="px-4 py-3 font-medium text-right">数量</th>
              <th className="px-4 py-3 font-medium text-center">状态</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700">
            {trades.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500 italic">
                  暂无交易记录。
                </td>
              </tr>
            ) : (
              trades.slice().reverse().map((trade) => (
                <tr key={trade.id} className="hover:bg-slate-700/30 transition-colors">
                  <td className="px-4 py-3 text-slate-300 font-mono">
                    {new Date(trade.timestamp).toLocaleTimeString()}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded text-xs font-bold ${trade.side === OrderSide.BUY ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`}>
                      {trade.side}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right text-white font-mono">{trade.price.toFixed(2)}</td>
                  <td className="px-4 py-3 text-right text-slate-300">{trade.quantity}</td>
                  <td className="px-4 py-3 text-center">
                    <span className="text-xs text-slate-400">{trade.status}</span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};