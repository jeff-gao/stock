import React from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { StockData } from '../types';

interface ChartPanelProps {
  history: StockData[];
}

export const ChartPanel: React.FC<ChartPanelProps> = ({ history }) => {
  const data = history.slice(-50); // Show last 50 points

  return (
    <div className="bg-slate-800 p-4 rounded-xl shadow-lg border border-slate-700 h-96 flex flex-col">
      <h3 className="text-slate-300 font-semibold mb-4 text-sm uppercase tracking-wider">价格走势 (1分钟)</h3>
      <div className="flex-1 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
            <XAxis 
              dataKey="timestamp" 
              hide={true} 
            />
            <YAxis 
              domain={['auto', 'auto']} 
              orientation="right" 
              tick={{fill: '#94a3b8', fontSize: 12}}
              axisLine={false}
              tickLine={false}
              tickFormatter={(val) => val.toFixed(2)}
            />
            <Tooltip 
              contentStyle={{backgroundColor: '#1e293b', borderColor: '#475569', color: '#f1f5f9'}}
              itemStyle={{color: '#38bdf8'}}
              labelFormatter={(label) => new Date(label).toLocaleTimeString()}
              formatter={(value: number) => [value.toFixed(2), '价格']}
            />
            <Line 
              type="monotone" 
              dataKey="price" 
              stroke="#38bdf8" 
              strokeWidth={2} 
              dot={false}
              activeDot={{ r: 6, fill: '#fff' }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};