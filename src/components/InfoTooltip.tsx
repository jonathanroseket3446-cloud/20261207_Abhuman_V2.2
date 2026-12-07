import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Calculator, CheckCircle2, HelpCircle, Sparkles } from 'lucide-react';

export interface InfoTooltipProps {
  title: string;
  meaning?: string;
  method?: string;
  formula?: string;
  recommended?: string;
  example?: string;
  note?: string;
  /** Compact inline string shorthand when only a brief explanation is needed */
  content?: string;
  size?: number;
  className?: string;
}

export default function InfoTooltip({
  title,
  meaning,
  method,
  formula,
  recommended,
  example,
  note,
  content,
  size = 13,
  className = '',
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    placement: 'top' | 'bottom';
  }>({
    top: 0,
    left: 0,
    width: 396,
    maxHeight: 460,
    placement: 'top',
  });
  const triggerRef = useRef<HTMLSpanElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const bodyText = meaning || content;

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 12;
    const width = Math.min(400, Math.max(260, window.innerWidth - margin * 2));

    let left = rect.left + rect.width / 2 - width / 2;
    if (left < margin) left = margin;
    if (left + width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - width - margin);
    }

    const spaceAbove = rect.top - margin;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const placement: 'top' | 'bottom' =
      spaceAbove >= 260 || spaceAbove >= spaceBelow ? 'top' : 'bottom';
    const availableSpace = placement === 'top' ? spaceAbove - 10 : spaceBelow - 10;
    const maxHeight = Math.max(180, Math.min(520, availableSpace));
    const top = placement === 'top' ? rect.top - 10 : rect.bottom + 10;

    setCoords({ top, left, width, maxHeight, placement });
  };

  const handleOpen = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    updatePosition();
    setOpen(true);
  };

  const handleClose = () => {
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 120);
  };

  useEffect(() => {
    if (!open) return;
    const onScroll = () => updatePosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  return (
    <span
      ref={triggerRef}
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
      onFocus={handleOpen}
      onBlur={handleClose}
      tabIndex={0}
      role="button"
      aria-label={`帮助说明：${title}`}
      className={`inline-flex items-center justify-center text-slate-400 hover:text-blue-600 focus-visible:outline-none focus-visible:text-blue-600 transition-colors cursor-help align-middle ${className}`}
    >
      <HelpCircle style={{ width: size + 1, height: size + 1 }} />
      {open &&
        createPortal(
          <div
            role="tooltip"
            onMouseEnter={handleOpen}
            onMouseLeave={handleClose}
            style={{
              position: 'fixed',
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              width: `${coords.width}px`,
              maxHeight: `${coords.maxHeight}px`,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : 'translateY(0)',
              zIndex: 9999,
            }}
            className="tooltip-popover-enter bg-white/98 backdrop-blur-md text-slate-900 border border-slate-200/95 rounded-xl shadow-[0_20px_48px_-12px_rgba(15,23,42,0.22),0_0_0_1px_rgba(37,99,235,0.06)] p-4 space-y-3 text-left pointer-events-auto overflow-y-auto"
          >
            {/* Title */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/85">
              <span
                className="text-[13.5px] font-bold text-slate-950 tracking-tight leading-snug"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {title}
              </span>
            </div>

            {/* 1. Core Definition */}
            {bodyText && (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-blue-700 tracking-wide">
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>说明与含义</span>
                </div>
                <p className="text-[12.5px] text-slate-800 leading-[1.6] whitespace-pre-line">
                  {bodyText}
                </p>
              </div>
            )}

            {/* 2. Method / Mechanism */}
            {method && (
              <div className="space-y-1 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-teal-700 tracking-wide">
                  <Calculator className="w-3.5 h-3.5 shrink-0" />
                  <span>底层机制与影响</span>
                </div>
                <p className="text-[12.5px] text-slate-700 leading-[1.6] whitespace-pre-line">
                  {method}
                </p>
              </div>
            )}

            {/* 3. Recommended Values */}
            {recommended && (
              <div className="space-y-1 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-emerald-800 tracking-wide">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>建议值与经验范围</span>
                </div>
                <p className="text-[12.5px] text-emerald-950 font-medium leading-[1.6] whitespace-pre-line bg-emerald-50/85 px-3 py-2 rounded-lg border border-emerald-200/90">
                  {recommended}
                </p>
              </div>
            )}

            {/* 4. Formula / CLI Flag */}
            {formula && (
              <div className="px-3 py-2 bg-slate-50 border border-slate-200/90 rounded-lg text-[11.5px] font-mono text-blue-900 break-words whitespace-pre-wrap leading-relaxed">
                <span className="text-slate-500 select-none">参数/公式：</span>
                {formula}
              </div>
            )}

            {/* 5. Example */}
            {example && (
              <div className="space-y-1 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-amber-800 tracking-wide">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>参考示例</span>
                </div>
                <p className="text-[12.5px] text-slate-800 leading-[1.6] whitespace-pre-line bg-amber-50/75 px-3 py-2 rounded-lg border border-amber-200/80 font-mono">
                  {example}
                </p>
              </div>
            )}

            {/* Footer Note */}
            {note && (
              <div className="pt-2 text-[11.5px] text-slate-600 border-t border-slate-100 leading-relaxed">
                ※ {note}
              </div>
            )}
          </div>,
          document.body
        )}
    </span>
  );
}
