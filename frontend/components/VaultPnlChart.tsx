'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp
} from 'lightweight-charts';
import { TrendingDown, TrendingUp } from 'lucide-react';
import type { PaperTradeRecord } from '../hooks/usePaperPortfolio';

interface VaultPnlChartProps {
  trades: PaperTradeRecord[];
  startingBalanceUsd: number;
  currentTotalPnlUsd: number;
  currentTotalEquityUsd: number;
}

interface PnlPoint {
  time: UTCTimestamp;
  value: number;
  label: string;
}

export const VaultPnlChart: React.FC<VaultPnlChartProps> = ({
  trades,
  startingBalanceUsd,
  currentTotalPnlUsd,
  currentTotalEquityUsd
}) => {
  const [chartMode, setChartMode] = useState<'pnl' | 'equity'>('pnl');
  const [hovered, setHovered] = useState<{ value: number; time: number } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Baseline'> | null>(null);

  const seriesPoints = useMemo<PnlPoint[]>(() => {
    const chrono = [...trades].sort((a, b) => a.timestamp - b.timestamp);
    const points: PnlPoint[] = [];
    const nowSec = Math.floor(Date.now() / 1000);

    const pushUniqueTime = (rawSec: number, val: number, label: string) => {
      const prevTime = points.length > 0 ? (points[points.length - 1].time as number) : 0;
      const t = (rawSec > prevTime ? rawSec : prevTime + 1) as UTCTimestamp;
      points.push({ time: t, value: Number(val.toFixed(2)), label });
    };

    const startVal = chartMode === 'equity' ? startingBalanceUsd : 0;
    if (chrono.length === 0) {
      pushUniqueTime(nowSec - 3600, startVal, 'Start');
      pushUniqueTime(
        nowSec,
        chartMode === 'equity' ? currentTotalEquityUsd : currentTotalPnlUsd,
        'Live'
      );
      return points;
    }

    const firstSec = Math.floor(chrono[0].timestamp / 1000) - 60;
    pushUniqueTime(firstSec, startVal, 'Account Start');

    let cumulativeRealized = 0;
    for (const tr of chrono) {
      cumulativeRealized += Number(tr.realizedPnlUsd) || 0;
      const pointVal =
        chartMode === 'equity' ? startingBalanceUsd + cumulativeRealized : cumulativeRealized;
      pushUniqueTime(Math.floor(tr.timestamp / 1000), pointVal, `${tr.side} ${tr.symbol}`);
    }

    const liveVal = chartMode === 'equity' ? currentTotalEquityUsd : currentTotalPnlUsd;
    pushUniqueTime(Math.max(nowSec, (points[points.length - 1].time as number) + 1), liveVal, 'Live Mark');
    return points;
  }, [trades, startingBalanceUsd, currentTotalPnlUsd, currentTotalEquityUsd, chartMode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#707A8A',
        fontSize: 11,
        fontFamily: 'Inter, JetBrains Mono, ui-sans-serif, sans-serif'
      },
      grid: {
        vertLines: { color: '#F5F6F8' },
        horzLines: { color: '#F5F6F8' }
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#B7BDC6', style: 3, labelBackgroundColor: '#1E2329' },
        horzLine: { color: '#B7BDC6', style: 3, labelBackgroundColor: '#1E2329' }
      },
      width: Math.max(260, container.clientWidth),
      height: 270,
      rightPriceScale: {
        borderColor: '#EAECEF',
        scaleMargins: { top: 0.16, bottom: 0.16 }
      },
      timeScale: {
        borderColor: '#EAECEF',
        timeVisible: true,
        secondsVisible: true
      }
    });

    const baselineSeries = chart.addBaselineSeries({
      baseValue: {
        type: 'price',
        price: chartMode === 'equity' ? startingBalanceUsd : 0
      },
      topLineColor: '#0ECB81',
      topFillColor1: 'rgba(14, 203, 129, 0.28)',
      topFillColor2: 'rgba(14, 203, 129, 0.03)',
      bottomLineColor: '#F6465D',
      bottomFillColor1: 'rgba(246, 70, 93, 0.03)',
      bottomFillColor2: 'rgba(246, 70, 93, 0.28)',
      lineWidth: 2
    });

    chartRef.current = chart;
    seriesRef.current = baselineSeries;

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        setHovered(null);
        return;
      }
      const d = param.seriesData.get(baselineSeries) as { value?: number } | undefined;
      if (d && typeof d.value === 'number') {
        setHovered({ value: d.value, time: param.time as number });
      }
    });

    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 0 && chartRef.current) {
        chartRef.current.applyOptions({ width: Math.floor(w) });
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    const s = seriesRef.current;
    const chart = chartRef.current;
    if (!s || !chart) return;

    s.applyOptions({
      baseValue: {
        type: 'price',
        price: chartMode === 'equity' ? startingBalanceUsd : 0
      }
    });
    s.setData(seriesPoints.map((p) => ({ time: p.time, value: p.value })));
    chart.timeScale().fitContent();
  }, [seriesPoints, chartMode, startingBalanceUsd]);

  const activeVal =
    hovered?.value ?? (chartMode === 'equity' ? currentTotalEquityUsd : currentTotalPnlUsd);
  const deltaVsStart = chartMode === 'equity' ? activeVal - startingBalanceUsd : activeVal;
  const isPositive = deltaVsStart >= 0;

  return (
    <div className="bg-white rounded-[12px] border border-[#EAECEF] overflow-hidden shadow-sm">
      <div className="px-4 py-2.5 border-b border-[#F0F1F2] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E2329]">
            {isPositive ? (
              <TrendingUp className="w-4 h-4 text-[#0ECB81]" />
            ) : (
              <TrendingDown className="w-4 h-4 text-[#F6465D]" />
            )}
            <span>TradingView PnL Curve</span>
          </div>
          <span
            className={`font-mono text-sm font-bold tabular-nums ${
              isPositive ? 'text-[#0ECB81]' : 'text-[#F6465D]'
            }`}
          >
            {chartMode === 'equity'
              ? `$${activeVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : `${activeVal >= 0 ? '+' : '-'}$${Math.abs(activeVal).toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2
                })}`}
          </span>
          {hovered && (
            <span className="text-[10.5px] font-mono text-[#707A8A]">
              @ {new Date(hovered.time * 1000).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="flex items-center bg-[#F5F5F5] p-0.5 rounded-[6px] text-[11px] font-medium">
          <button
            type="button"
            onClick={() => setChartMode('pnl')}
            className={`px-2.5 py-1 rounded-[5px] transition ${
              chartMode === 'pnl'
                ? 'bg-white text-[#1E2329] font-semibold shadow-sm'
                : 'text-[#707A8A] hover:text-[#1E2329]'
            }`}
          >
            Net PnL ($)
          </button>
          <button
            type="button"
            onClick={() => setChartMode('equity')}
            className={`px-2.5 py-1 rounded-[5px] transition ${
              chartMode === 'equity'
                ? 'bg-white text-[#1E2329] font-semibold shadow-sm'
                : 'text-[#707A8A] hover:text-[#1E2329]'
            }`}
          >
            Account Equity ($)
          </button>
        </div>
      </div>

      <div ref={containerRef} className="w-full h-[270px] bg-white" />
    </div>
  );
};
