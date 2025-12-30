import React from 'react';
import { StrategyAnalysis, SignalType } from '../types';

interface StrategyPanelProps {
  analysis: StrategyAnalysis | null;
  isAnalyzing: boolean;
}

export const StrategyPanel: React.FC<StrategyPanelProps> = ({ analysis, isAnalyzing }) => {
  const getSignalColor = (signal: SignalType) => {
    switch (signal) {
      case SignalType.BUY: return 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10';
      case SignalType.SELL: return 'text-rose-400 border-rose-500/30 bg-rose-500/10';
      default: return 'text-amber-400 border-amber-500/30 bg-amber-500/10';
    }
  };

  const getSignalBadge = (signal: SignalType) => {
    switch (signal) {
      case SignalType.BUY: return 'bg-emerald-500';
      case SignalType.SELL: return 'bg-rose-500';
      default: return 'bg-amber-500';
    }
  };

  return (
    <div className="bg-slate-800 p-6 rounded-xl shadow-lg border border-slate-700 h-full flex flex-col relative overflow-hidden">
      <div className="flex justify-between items-start mb-6">
        <h3 className="text-slate-300 font-semibold text-sm uppercase tracking-wider flex items-center gap-2">
          <span className="w-2 h-2 bg-purple-500 rounded-full animate-pulse"></span>
          Gemini 策略核心
        </h3>
        {isAnalyzing && <span className="text-xs text-purple-400 animate-pulse">正在分析...</span>}
      </div>

      {!analysis ? (
        <div className="flex-1 flex items-center justify-center text-slate-500 italic">
          等待市场数据...
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <div className="text-slate-400 text-sm">操作信号</div>
            <div className={`px-4 py-1 rounded-full border font-bold tracking-widest ${getSignalColor(analysis.signal)}`}>
              {analysis.signal}
            </div>
          </div>

          <div>
            <div className="flex justify-between text-sm mb-2">
              <span className="text-slate-400">AI 置信度</span>
              <span className="text-white font-mono">{analysis.confidence}%</span>
            </div>
            <div className="h-2 w-full bg-slate-700 rounded-full overflow-hidden">
              <div 
                className={`h-full transition-all duration-500 ${getSignalBadge(analysis.signal)}`} 
                style={{ width: `${analysis.confidence}%` }}
              ></div>
            </div>
          </div>

          <div className="bg-slate-900/50 p-4 rounded-lg border border-slate-700/50">
            <p className="text-slate-400 text-xs uppercase mb-2 font-bold">分析理由</p>
            <p className="text-slate-200 text-sm leading-relaxed">
              {analysis.reasoning}
            </p>
          </div>
          
          <div className="text-right text-xs text-slate-600 mt-auto">
             更新于: {new Date(analysis.timestamp).toLocaleTimeString()}
          </div>
        </div>
      )}
    </div>
  );
};