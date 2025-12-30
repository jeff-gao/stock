import React, { useState, useRef, useEffect } from 'react';

interface SlideButtonProps {
  onConfirm: () => void;
  label: string;
  subLabel?: string;
  type: 'BUY' | 'SELL';
  disabled?: boolean;
  className?: string;
}

export const SlideButton = ({ onConfirm, label, subLabel, type, disabled, className }: SlideButtonProps) => {
  const [isDragging, setIsDragging] = useState(false);
  const [position, setPosition] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const [confirmed, setConfirmed] = useState(false);

  const handleStart = (clientX: number) => {
    if (disabled || confirmed) return;
    setIsDragging(true);
  };

  const handleMove = (clientX: number) => {
    if (!isDragging || !containerRef.current || !thumbRef.current) return;
    
    const containerRect = containerRef.current.getBoundingClientRect();
    const thumbWidth = thumbRef.current.offsetWidth;
    const maxPos = containerRect.width - thumbWidth;
    
    let newPos = clientX - containerRect.left - thumbWidth / 2;
    newPos = Math.max(0, Math.min(newPos, maxPos));
    
    setPosition(newPos);
  };

  const handleEnd = () => {
    if (!isDragging || !containerRef.current || !thumbRef.current) return;
    
    const containerRect = containerRef.current.getBoundingClientRect();
    const thumbWidth = thumbRef.current.offsetWidth;
    const maxPos = containerRect.width - thumbWidth;
    
    if (position >= maxPos * 0.9) { // 90% threshold
      setConfirmed(true);
      onConfirm();
      setTimeout(() => {
          setConfirmed(false);
          setPosition(0);
      }, 500);
    } else {
      setPosition(0);
    }
    setIsDragging(false);
  };

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => handleMove(e.clientX);
    const onMouseUp = () => handleEnd();
    const onTouchMove = (e: TouchEvent) => handleMove(e.touches[0].clientX);
    const onTouchEnd = () => handleEnd();

    if (isDragging) {
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      window.addEventListener('touchmove', onTouchMove);
      window.addEventListener('touchend', onTouchEnd);
    }

    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [isDragging, position]);

  const theme = type === 'BUY' 
    ? { bg: 'bg-[#0a2e18]', border: 'border-green-900/50', thumb: 'bg-green-600', text: 'text-green-500', hoverBorder: 'hover:border-green-500' }
    : { bg: 'bg-[#380d0d]', border: 'border-red-900/50', thumb: 'bg-red-600', text: 'text-red-500', hoverBorder: 'hover:border-red-500' };

  return (
    <div 
        ref={containerRef}
        className={`relative rounded-2xl border ${theme.border} ${theme.hoverBorder} ${theme.bg} overflow-hidden select-none transition-colors ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className || 'h-32'}`}
    >
        {/* Background Text */}
        <div className="absolute inset-0 flex flex-col items-center justify-center z-0 pointer-events-none">
            <span className={`${theme.text} text-3xl font-black tracking-tighter opacity-50`}>{label}</span>
            <span className="text-gray-500/30 text-[10px] uppercase tracking-widest mt-1">滑动确认</span>
        </div>

        {/* Progress Bar */}
        <div 
            className={`absolute left-0 top-0 bottom-0 ${type === 'BUY' ? 'bg-green-900/30' : 'bg-red-900/30'} transition-all duration-75`}
            style={{ width: thumbRef.current ? position + thumbRef.current.offsetWidth / 2 : 0 }}
        />

        {/* Thumb */}
        <div
            ref={thumbRef}
            onMouseDown={(e) => handleStart(e.clientX)}
            onTouchStart={(e) => handleStart(e.touches[0].clientX)}
            className={`absolute top-0 bottom-0 w-24 rounded-xl ${theme.thumb} shadow-xl cursor-grab active:cursor-grabbing flex items-center justify-center z-10 transition-transform duration-75`}
            style={{ transform: `translateX(${position}px)` }}
        >
            <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 5l7 7-7 7M5 5l7 7-7 7" />
            </svg>
        </div>
    </div>
  );
};
