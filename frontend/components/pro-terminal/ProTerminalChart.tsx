'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesMarker,
  type UTCTimestamp
} from 'lightweight-charts';
import { Activity } from 'lucide-react';
import type { AgentConfig, OrderBookEntry } from '../../../shared/types/agentConfig';
import type { PaperPortfolioState, PaperTradeRecord } from '../../hooks/usePaperPortfolio';
import { formatAssetPrice, getPriceDecimals, type CryptoAsset } from '../../lib/cryptoAssets';
import type { ChartTf, LiveCandleBar } from '../../hooks/useProTerminalFeeds';

interface ProTerminalChartProps {
  currentAsset: CryptoAsset;
  candles: LiveCandleBar[];
  timeframe: ChartTf;
  onTimeframeChange: (tf: ChartTf) => void;
  isLoadingCandles: boolean;
  bids: OrderBookEntry[];
  asks: OrderBookEntry[];
  lastPrice: number;
  feedSource: 'backpack' | 'binance';
  agentConfig?: AgentConfig | null;
  paperPortfolio?: PaperPortfolioState;
  onClosePosition?: (symbol: string, price: number) => Promise<{ success: boolean; error?: string }>;
  onOpenRulesModal?: () => void;
  showAgentControls?: boolean;
  headerRightSlot?: React.ReactNode;
  className?: string;
}

const TF_BUTTONS: { label: string; value: ChartTf }[] = [
  { label: '1m', value: '1m' },
  { label: '5m', value: '5m' },
  { label: '15m', value: '15m' },
  { label: '1h', value: '1h' },
  { label: '4h', value: '4h' },
  { label: '1D', value: '1d' },
  { label: '1W', value: '1w' }
];

function computeMaSeries(bars: LiveCandleBar[], period: number): { time: UTCTimestamp; value: number }[] {
  if (bars.length < period) return [];
  const res: { time: UTCTimestamp; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) {
      res.push({ time: bars[i].time as UTCTimestamp, value: sum / period });
    }
  }
  return res;
}

function dedupeAndSortCandles(bars: LiveCandleBar[]): LiveCandleBar[] {
  const byTime = new Map<number, LiveCandleBar>();
  for (const bar of bars) {
    if (
      Number.isFinite(bar.time) &&
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.close)
    ) {
      byTime.set(bar.time, bar);
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol)) return '0';
  if (vol >= 1e9) return `${(vol / 1e9).toFixed(3)}B`;
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(3)}M`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(3)}K`;
  return vol.toFixed(2);
}

function formatBarDate(timestampSec: number, tf: ChartTf): string {
  const d = new Date(timestampSec * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  if (tf === '1d' || tf === '1w') {
    return `${yyyy}/${mm}/${dd}`;
  }
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
}

function alignTradesToChartMarkers(
  trades: PaperTradeRecord[],
  candles: LiveCandleBar[]
): SeriesMarker<UTCTimestamp>[] {
  if (!candles.length || !trades.length) return [];
  const firstCandleTime = candles[0].time;
  const chronologicalTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp);
  const markers: Array<{ barTime: number; seq: number; marker: SeriesMarker<UTCTimestamp> }> = [];

  chronologicalTrades.forEach((tr, seq) => {
    const tradeSec = Math.floor(tr.timestamp / 1000);
    if (tradeSec < firstCandleTime) return;

    // Binary search latest candle bar with bar.time <= tradeSec
    let lo = 0;
    let hi = candles.length - 1;
    let bestIdx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time <= tradeSec) {
        bestIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const barTime = candles[bestIdx].time;
    const isBuy = tr.side === 'BUY';
    const srcPrefix = tr.source === 'AI_AGENT' ? 'AI ' : tr.source === 'RULE_TRIGGER' ? 'RULE ' : '';
    const qtyLabel = tr.quantity >= 1 ? tr.quantity.toFixed(2).replace(/\.00$/, '') : tr.quantity.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    const priceLabel = formatAssetPrice(tr.price, true);

    markers.push({
      barTime,
      seq,
      marker: {
        time: barTime as UTCTimestamp,
        position: isBuy ? 'belowBar' : 'aboveBar',
        color: isBuy ? '#0ECB81' : '#F6465D',
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        size: 1.5,
        id: tr.id,
        text: `${srcPrefix}${isBuy ? 'B' : 'S'} ${qtyLabel} @ $${priceLabel}`
      }
    });
  });

  markers.sort((a, b) => (a.barTime !== b.barTime ? a.barTime - b.barTime : a.seq - b.seq));
  return markers.map((m) => m.marker);
}

export const ProTerminalChart: React.FC<ProTerminalChartProps> = ({
  currentAsset,
  candles,
  timeframe,
  onTimeframeChange,
  isLoadingCandles,
  bids,
  asks,
  lastPrice,
  feedSource,
  agentConfig = null,
  paperPortfolio,
  onClosePosition,
  onOpenRulesModal,
  showAgentControls = true,
  headerRightSlot,
  className
}) => {
  const [activeTab, setActiveTab] = useState<'chart' | 'depth' | 'info'>('chart');
  const [showIndicators, setShowIndicators] = useState(true);
  const [showTriggerLine, setShowTriggerLine] = useState(true);
  const [showOrderMarkers, setShowOrderMarkers] = useState(true);
  const [magnetCrosshair, setMagnetCrosshair] = useState(false);
  const [hoveredBar, setHoveredBar] = useState<LiveCandleBar | null>(null);

  const chartBoxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const ma7SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma25SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma99SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const triggerLineRef = useRef<IPriceLine | null>(null);
  const positionLineRef = useRef<IPriceLine | null>(null);
  const markersRef = useRef<SeriesMarker<UTCTimestamp>[]>([]);
  const lastPlottedTimeRef = useRef<number>(0);
  const datasetKeyRef = useRef<string>('');

  const orderedCandles = useMemo(() => dedupeAndSortCandles(candles), [candles]);
  const candlesRef = useRef<LiveCandleBar[]>(orderedCandles);
  candlesRef.current = orderedCandles;

  const activePair = `${currentAsset.unit}/USDC`;
  const activePosition = useMemo(() => {
    const pos = paperPortfolio?.positions?.[activePair];
    return pos && Math.abs(pos.quantity) >= 1e-8 ? pos : null;
  }, [paperPortfolio?.positions, activePair]);

  const activePositionPnl = useMemo(() => {
    if (!activePosition) return null;
    const absQty = Math.abs(activePosition.quantity);
    const isLong = activePosition.quantity > 0;
    const mark = lastPrice > 0 ? lastPrice : activePosition.avgEntryPrice;
    const pnlUsd = isLong
      ? (mark - activePosition.avgEntryPrice) * absQty
      : (activePosition.avgEntryPrice - mark) * absQty;
    const costBasis = absQty * activePosition.avgEntryPrice;
    const pnlPct = costBasis > 0 ? (pnlUsd / costBasis) * 100 : 0;
    return { isLong, absQty, pnlUsd, pnlPct };
  }, [activePosition, lastPrice]);

  const activeSymbolTrades = useMemo(() => {
    const allTrades = paperPortfolio?.trades || [];
    return allTrades.filter(
      (t) => t.symbol.replace('_', '/').toUpperCase() === activePair
    );
  }, [paperPortfolio?.trades, activePair]);

  const orderMarkers = useMemo(
    () => (showOrderMarkers ? alignTradesToChartMarkers(activeSymbolTrades, orderedCandles) : []),
    [showOrderMarkers, activeSymbolTrades, orderedCandles]
  );
  markersRef.current = orderMarkers;

  const ma7 = useMemo(() => computeMaSeries(orderedCandles, 7), [orderedCandles]);
  const ma25 = useMemo(() => computeMaSeries(orderedCandles, 25), [orderedCandles]);
  const ma99 = useMemo(() => computeMaSeries(orderedCandles, 99), [orderedCandles]);

  const ma7Map = useMemo(() => new Map(ma7.map((p) => [p.time as number, p.value])), [ma7]);
  const ma25Map = useMemo(() => new Map(ma25.map((p) => [p.time as number, p.value])), [ma25]);
  const ma99Map = useMemo(() => new Map(ma99.map((p) => [p.time as number, p.value])), [ma99]);

  const pricePrecision = useMemo(() => getPriceDecimals(lastPrice || 100), [lastPrice]);

  useEffect(() => {
    if (activeTab !== 'chart' || !chartBoxRef.current) return;

    const container = chartBoxRef.current;
    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#FFFFFF' },
        textColor: '#707A8A',
        fontSize: 10,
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
      width: Math.max(200, container.clientWidth),
      height: Math.max(140, container.clientHeight),
      rightPriceScale: {
        borderColor: '#EAECEF',
        scaleMargins: { top: 0.14, bottom: 0.25 }
      },
      timeScale: {
        borderColor: '#EAECEF',
        timeVisible: timeframe !== '1d' && timeframe !== '1w',
        secondsVisible: false
      }
    });

    const cSeries = chart.addCandlestickSeries({
      upColor: '#0ECB81',
      downColor: '#F6465D',
      borderVisible: false,
      wickUpColor: '#0ECB81',
      wickDownColor: '#F6465D'
    });

    const m7Series = chart.addLineSeries({
      color: '#F0B90B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false
    });

    const m25Series = chart.addLineSeries({
      color: '#C026D3',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false
    });

    const m99Series = chart.addLineSeries({
      color: '#6366F1',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false
    });

    const vSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume'
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 }
    });

    chartRef.current = chart;
    candleSeriesRef.current = cSeries;
    ma7SeriesRef.current = m7Series;
    ma25SeriesRef.current = m25Series;
    ma99SeriesRef.current = m99Series;
    volSeriesRef.current = vSeries;
    datasetKeyRef.current = '';
    lastPlottedTimeRef.current = 0;

    chart.subscribeCrosshairMove((param) => {
      const list = candlesRef.current;
      if (!list.length) return;
      if (!param || !param.time) {
        setHoveredBar(list[list.length - 1]);
        return;
      }
      const match = list.find((b) => b.time === param.time);
      if (match) setHoveredBar(match);
    });

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0 && chartRef.current) {
        chartRef.current.applyOptions({
          width: Math.max(180, Math.floor(rect.width)),
          height: Math.max(120, Math.floor(rect.height))
        });
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      ma7SeriesRef.current = null;
      ma25SeriesRef.current = null;
      ma99SeriesRef.current = null;
      volSeriesRef.current = null;
      triggerLineRef.current = null;
      positionLineRef.current = null;
      datasetKeyRef.current = '';
      lastPlottedTimeRef.current = 0;
    };
  }, [activeTab]);

  useEffect(() => {
    chartRef.current?.applyOptions({
      crosshair: {
        mode: magnetCrosshair ? CrosshairMode.Magnet : CrosshairMode.Normal
      }
    });
  }, [magnetCrosshair, activeTab]);

  useEffect(() => {
    const cSeries = candleSeriesRef.current;
    if (!cSeries) return;
    cSeries.applyOptions({
      priceFormat: {
        type: 'price',
        precision: pricePrecision,
        minMove: Number((1 / Math.pow(10, pricePrecision)).toFixed(pricePrecision))
      }
    });
  }, [pricePrecision, activeTab]);

  useEffect(() => {
    const cSeries = candleSeriesRef.current;
    if (!cSeries) return;
    if (triggerLineRef.current) {
      try { cSeries.removePriceLine(triggerLineRef.current); } catch {}
      triggerLineRef.current = null;
    }

    const targetPrice = agentConfig?.trigger?.targetPrice;
    const configPair = (agentConfig?.assetPair || 'ETH/USDC').replace('_', '/').toUpperCase();
    const activePair = `${currentAsset.unit}/USDC`;
    const isSamePair = configPair === activePair;
    const isTargetNearMarket =
      isSamePair &&
      typeof targetPrice === 'number' &&
      targetPrice > 0 &&
      lastPrice > 0 &&
      Math.abs(targetPrice - lastPrice) / lastPrice < 0.8;

    if (showTriggerLine && isTargetNearMarket) {
      triggerLineRef.current = cSeries.createPriceLine({
        price: targetPrice,
        color: '#EA580C',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: `${agentConfig?.action || 'BUY'} ${agentConfig?.trigger?.type === 'PRICE_BELOW' ? '<=' : '>='}`
      });
    }
  }, [agentConfig, showTriggerLine, lastPrice, activeTab, currentAsset.unit]);

  // TradingView-style horizontal entry price line for active paper position on current pair
  useEffect(() => {
    const cSeries = candleSeriesRef.current;
    if (!cSeries) return;
    if (positionLineRef.current) {
      try { cSeries.removePriceLine(positionLineRef.current); } catch {}
      positionLineRef.current = null;
    }
    if (activeTab !== 'chart' || !showOrderMarkers || !activePosition || !activePositionPnl) {
      return;
    }

    const sign = activePositionPnl.pnlUsd >= 0 ? '+' : '-';
    const absUsd = Math.abs(activePositionPnl.pnlUsd).toFixed(2);
    const qtyText =
      activePositionPnl.absQty >= 1
        ? activePositionPnl.absQty.toFixed(2).replace(/\.00$/, '')
        : activePositionPnl.absQty.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');

    positionLineRef.current = cSeries.createPriceLine({
      price: activePosition.avgEntryPrice,
      color: activePositionPnl.isLong ? '#0ECB81' : '#F6465D',
      lineWidth: 2,
      lineStyle: 0,
      axisLabelVisible: true,
      title: `${activePositionPnl.isLong ? 'LONG' : 'SHORT'} ${qtyText} ${currentAsset.unit} • ${sign}$${absUsd}`
    });
  }, [activeTab, showOrderMarkers, activePosition, activePositionPnl, currentAsset.unit]);

  // Apply TradingView-style Buy/Sell candle execution markers cleanly whenever trades or candles update
  useEffect(() => {
    const cSeries = candleSeriesRef.current;
    if (!cSeries || activeTab !== 'chart') return;
    try {
      cSeries.setMarkers(orderMarkers);
    } catch {
      // Series not initialized with bars yet
    }
  }, [orderMarkers, activeTab]);

  useEffect(() => {
    if (activeTab !== 'chart') return;
    const chart = chartRef.current;
    const cSeries = candleSeriesRef.current;
    const m7 = ma7SeriesRef.current;
    const m25 = ma25SeriesRef.current;
    const m99 = ma99SeriesRef.current;
    const vSeries = volSeriesRef.current;
    if (!chart || !cSeries || !m7 || !m25 || !m99 || !vSeries) return;

    chart.timeScale().applyOptions({
      timeVisible: timeframe !== '1d' && timeframe !== '1w'
    });

    const key = `${currentAsset.bpSymbol}_${timeframe}_${showIndicators}`;
    if (orderedCandles.length === 0) {
      cSeries.setData([]);
      m7.setData([]);
      m25.setData([]);
      m99.setData([]);
      vSeries.setData([]);
      setHoveredBar(null);
      datasetKeyRef.current = '';
      lastPlottedTimeRef.current = 0;
      return;
    }

    const lastBar = orderedCandles[orderedCandles.length - 1];
    const shouldFullReset =
      datasetKeyRef.current !== key ||
      lastPlottedTimeRef.current === 0 ||
      lastBar.time < lastPlottedTimeRef.current;

    if (shouldFullReset) {
      cSeries.setData(
        orderedCandles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close
        }))
      );
      vSeries.setData(
        orderedCandles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(14, 203, 129, 0.52)' : 'rgba(246, 70, 93, 0.52)'
        }))
      );
      m7.setData(showIndicators ? ma7 : []);
      m25.setData(showIndicators ? ma25 : []);
      m99.setData(showIndicators ? ma99 : []);
      chart.timeScale().fitContent();
      datasetKeyRef.current = key;
      lastPlottedTimeRef.current = lastBar.time;
      try { cSeries.setMarkers(markersRef.current); } catch {}
    } else {
      cSeries.update({
        time: lastBar.time as UTCTimestamp,
        open: lastBar.open,
        high: lastBar.high,
        low: lastBar.low,
        close: lastBar.close
      });
      vSeries.update({
        time: lastBar.time as UTCTimestamp,
        value: lastBar.volume,
        color: lastBar.close >= lastBar.open ? 'rgba(14, 203, 129, 0.52)' : 'rgba(246, 70, 93, 0.52)'
      });
      if (showIndicators && ma7.length) {
        const lastM7 = ma7[ma7.length - 1];
        if ((lastM7.time as number) >= lastPlottedTimeRef.current) m7.update(lastM7);
      }
      if (showIndicators && ma25.length) {
        const lastM25 = ma25[ma25.length - 1];
        if ((lastM25.time as number) >= lastPlottedTimeRef.current) m25.update(lastM25);
      }
      if (showIndicators && ma99.length) {
        const lastM99 = ma99[ma99.length - 1];
        if ((lastM99.time as number) >= lastPlottedTimeRef.current) m99.update(lastM99);
      }
      lastPlottedTimeRef.current = lastBar.time;
    }

    setHoveredBar(lastBar);
  }, [orderedCandles, ma7, ma25, ma99, currentAsset.bpSymbol, timeframe, showIndicators, activeTab]);

  const activeBar = hoveredBar || orderedCandles[orderedCandles.length - 1] || null;
  const barDelta = activeBar ? activeBar.close - activeBar.open : 0;
  const barPct = activeBar && activeBar.open > 0 ? (barDelta / activeBar.open) * 100 : 0;
  const barRangePct = activeBar && activeBar.low > 0 ? ((activeBar.high - activeBar.low) / activeBar.low) * 100 : 0;

  const activeMa7Val = activeBar ? ma7Map.get(activeBar.time) : undefined;
  const activeMa25Val = activeBar ? ma25Map.get(activeBar.time) : undefined;
  const activeMa99Val = activeBar ? ma99Map.get(activeBar.time) : undefined;

  const triggerAssetUnit = agentConfig?.assetPair?.split('/')[0] || currentAsset.unit;

  const depthCurveData = useMemo(() => {
    const topBids = bids.slice(0, 15);
    const topAsks = asks.slice(0, 15);
    let cumBid = 0;
    const bidPoints = topBids.map((b) => {
      cumBid += b.amount;
      return cumBid;
    }).reverse();

    let cumAsk = 0;
    const askPoints = topAsks.map((a) => {
      cumAsk += a.amount;
      return cumAsk;
    });

    const maxCum = Math.max(1, cumBid, cumAsk);
    return { bidPoints, askPoints, maxCum };
  }, [bids, asks]);

  return (
    <div
      className={
        className ||
        'flex-[58] min-h-[260px] lg:min-h-0 bg-white rounded-[8px] border border-[#EAECEF] flex flex-col overflow-hidden'
      }
    >
      {/* Top Tab Header + Active Agent Pill */}
      <div className="h-[40px] px-3 border-b border-[#F0F1F2] bg-white flex items-center justify-between gap-2 text-[12px] shrink-0">
        <div className="flex items-center h-full gap-5">
          {(
            [
              { id: 'chart', label: 'Chart' },
              { id: 'info', label: 'Info' },
              { id: 'depth', label: 'Depth' }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`relative h-full flex items-center font-medium transition ${
                activeTab === t.id
                  ? 'text-[#1E2329] font-semibold'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              {t.label}
              {activeTab === t.id && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#F0B90B] rounded-full" />
              )}
            </button>
          ))}
        </div>

        {/* Right Header Slot (Agent Pill in Terminal, Feed Pill in Markets) */}
        {headerRightSlot ? (
          headerRightSlot
        ) : showAgentControls ? (
          <div className="flex items-center gap-2 bg-[#FAFAFA] px-2.5 py-1 rounded-[6px] border border-[#EAECEF] text-[10px]">
            <span className="flex h-2 w-2 relative shrink-0">
              {agentConfig?.active && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#0ECB81] opacity-75" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2 w-2 ${
                  agentConfig?.active ? 'bg-[#0ECB81]' : 'bg-[#929AA5]'
                }`}
              />
            </span>
            <span className="font-mono font-semibold text-[#1E2329] whitespace-nowrap">
              AGENT: {agentConfig?.active ? 'ACTIVE' : 'PAUSED'}
            </span>
            <span className="text-[#EAECEF] hidden md:inline">|</span>
            <span className="text-[#707A8A] hidden md:inline truncate max-w-[140px]">
              <span className="font-medium text-[#1E2329]">
                {agentConfig?.name || 'Momentum Guard'}
              </span>
            </span>
            <span className="text-[#EAECEF] hidden xl:inline">|</span>
            <span className="text-[#F6465D] font-mono font-semibold hidden xl:inline whitespace-nowrap">
              {agentConfig?.action || 'BUY'} {triggerAssetUnit}{' '}
              {agentConfig?.trigger?.type === 'PRICE_BELOW' ? '<=' : '>='} $
              {agentConfig?.trigger?.targetPrice ?? 3030}
            </span>
            {onOpenRulesModal && (
              <button
                type="button"
                onClick={onOpenRulesModal}
                className="text-[#1E2329] hover:text-[#0ECB81] font-semibold underline whitespace-nowrap"
              >
                Configure ↗
              </button>
            )}
          </div>
        ) : null}
      </div>

      {/* Timeframe & Tools Toolbar */}
      <div className="px-3 py-1.5 border-b border-[#F0F1F2] flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white shrink-0">
        <div className="flex items-center gap-1 font-sans">
          <span className="text-[#707A8A] mr-1">Time</span>
          {TF_BUTTONS.map((tf) => (
            <button
              key={tf.value}
              type="button"
              onClick={() => onTimeframeChange(tf.value)}
              className={`px-1.5 py-0.5 rounded transition text-[11px] ${
                timeframe === tf.value
                  ? 'bg-[#F5F5F5] text-[#1E2329] font-semibold'
                  : 'text-[#707A8A] hover:text-[#1E2329]'
              }`}
            >
              {tf.label}
            </button>
          ))}
          <div className="h-3 w-px bg-[#EAECEF] mx-1" />
          <button
            type="button"
            onClick={() => setShowIndicators((prev) => !prev)}
            title="Toggle MA(7/25/99) Lines"
            className={`px-1.5 py-0.5 rounded text-[11px] transition ${
              showIndicators
                ? 'bg-[#F5F5F5] text-[#1E2329] font-medium'
                : 'text-[#707A8A] hover:text-[#1E2329]'
            }`}
          >
            MA 7/25/99
          </button>
          <button
            type="button"
            title={magnetCrosshair ? 'Magnet Crosshair On' : 'Normal Crosshair'}
            onClick={() => setMagnetCrosshair((prev) => !prev)}
            className={`p-1 rounded transition ${
              magnetCrosshair ? 'bg-[#1E2329] text-white' : 'text-[#707A8A] hover:bg-[#F5F5F5] hover:text-[#1E2329]'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <path d="M12 2v20M2 12h20" />
            </svg>
          </button>
          {showAgentControls && (
            <>
              <button
                type="button"
                title={showTriggerLine ? 'Hide Agent Trigger Line' : 'Show Agent Trigger Line'}
                onClick={() => setShowTriggerLine((prev) => !prev)}
                className={`p-1 rounded transition ${
                  showTriggerLine ? 'bg-[#FFF7ED] text-[#EA580C]' : 'text-[#707A8A] hover:bg-[#F5F5F5]'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                  <path d="M4 6h16M4 12h16M4 18h7" />
                </svg>
              </button>
              <button
                type="button"
                title={showOrderMarkers ? 'Hide Position & Order Markers' : 'Show Position & Order Markers'}
                onClick={() => setShowOrderMarkers((prev) => !prev)}
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium transition flex items-center gap-1 ${
                  showOrderMarkers
                    ? 'bg-[#E6F9F1] text-[#03A66D]'
                    : 'text-[#707A8A] hover:bg-[#F5F5F5] hover:text-[#1E2329]'
                }`}
              >
                <span>Orders</span>
                {activeSymbolTrades.length > 0 && (
                  <span className="font-mono text-[9.5px] font-bold">({activeSymbolTrades.length})</span>
                )}
              </button>
            </>
          )}
          <button
            type="button"
            title="Fit Chart Scale"
            onClick={() => chartRef.current?.timeScale().fitContent()}
            className="p-1 rounded text-[#707A8A] hover:bg-[#F5F5F5] hover:text-[#1E2329]"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <rect height="16" rx="2" width="16" x="4" y="4" />
            </svg>
          </button>
        </div>

        <div className="flex items-center gap-3 text-[11px]">
          <button
            type="button"
            onClick={() => setActiveTab('chart')}
            className={`transition ${
              activeTab === 'chart' ? 'text-[#1E2329] font-semibold' : 'text-[#707A8A] hover:text-[#1E2329]'
            }`}
          >
            Original
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('depth')}
            className={`transition ${
              activeTab === 'depth' ? 'text-[#1E2329] font-semibold' : 'text-[#707A8A] hover:text-[#1E2329]'
            }`}
          >
            Depth
          </button>
          <span className="hidden sm:inline text-[#929AA5] font-mono text-[10px]">
            {feedSource === 'backpack' ? 'Backpack Live' : 'Binance Spot'}
          </span>
        </div>
      </div>

      {/* Main Chart / Depth / Info Body */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden bg-white">
        {activeTab === 'chart' ? (
          <div className="flex-1 min-w-0 min-h-0 relative">
            {/* Floating OHLC & MA Overlay Legend matching reference */}
            {activeBar && (
              <div className="pointer-events-none absolute top-1.5 left-3 right-16 z-10 flex flex-col gap-0.5 text-[10.5px] font-mono tabular-nums leading-tight">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[#707A8A]">
                  <span>{formatBarDate(activeBar.time, timeframe)}</span>
                  <span>
                    Open{' '}
                    <span className={barDelta >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {formatAssetPrice(activeBar.open, true)}
                    </span>
                  </span>
                  <span>
                    High{' '}
                    <span className={barDelta >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {formatAssetPrice(activeBar.high, true)}
                    </span>
                  </span>
                  <span>
                    Low{' '}
                    <span className={barDelta >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {formatAssetPrice(activeBar.low, true)}
                    </span>
                  </span>
                  <span>
                    Close{' '}
                    <span className={barDelta >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {formatAssetPrice(activeBar.close, true)}
                    </span>
                  </span>
                  <span>
                    CHANGE{' '}
                    <span className={barPct >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {barPct >= 0 ? '+' : ''}
                      {barPct.toFixed(2)}%
                    </span>
                  </span>
                  <span className="hidden sm:inline">
                    Range{' '}
                    <span className={barDelta >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {barRangePct.toFixed(2)}%
                    </span>
                  </span>
                </div>

                {showIndicators && (
                  <div className="flex flex-wrap items-center gap-x-3 text-[10px]">
                    {activeMa7Val !== undefined && (
                      <span className="text-[#E0A800]">
                        MA(7) {formatAssetPrice(activeMa7Val, true)}
                      </span>
                    )}
                    {activeMa25Val !== undefined && (
                      <span className="text-[#C026D3]">
                        MA(25) {formatAssetPrice(activeMa25Val, true)}
                      </span>
                    )}
                    {activeMa99Val !== undefined && (
                      <span className="text-[#6366F1]">
                        MA(99) {formatAssetPrice(activeMa99Val, true)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TradingView-style Open Paper Position Tag directly on Chart */}
            {showOrderMarkers && activePosition && activePositionPnl && (
              <div className="absolute top-1.5 right-16 z-20 flex items-center rounded-[5px] border border-[#EAECEF] bg-white/95 backdrop-blur-sm shadow-sm font-mono text-[10.5px] tabular-nums overflow-hidden">
                <span
                  className={`px-2 py-0.5 font-bold text-white ${
                    activePositionPnl.isLong ? 'bg-[#0ECB81]' : 'bg-[#F6465D]'
                  }`}
                >
                  {activePositionPnl.isLong ? 'LONG' : 'SHORT'} {activePositionPnl.absQty} {currentAsset.unit}
                </span>
                <span className="px-2 py-0.5 text-[#707A8A] border-r border-[#EAECEF]">
                  Entry <strong className="text-[#1E2329]">${formatAssetPrice(activePosition.avgEntryPrice, true)}</strong>
                </span>
                <span
                  className={`px-2 py-0.5 font-bold ${
                    activePositionPnl.pnlUsd >= 0 ? 'text-[#0ECB81]' : 'text-[#F6465D]'
                  }`}
                >
                  {activePositionPnl.pnlUsd >= 0 ? '+' : '-'}${Math.abs(activePositionPnl.pnlUsd).toFixed(2)} (
                  {activePositionPnl.pnlPct >= 0 ? '+' : ''}
                  {activePositionPnl.pnlPct.toFixed(2)}%)
                </span>
                {onClosePosition && (
                  <button
                    type="button"
                    title="Close Open Position on Chart"
                    onClick={() => void onClosePosition(activePair, lastPrice || activePosition.avgEntryPrice)}
                    className="px-2 py-0.5 bg-[#FAFAFA] hover:bg-[#FDECEF] text-[#707A8A] hover:text-[#F6465D] border-l border-[#EAECEF] font-bold transition"
                  >
                    ✕
                  </button>
                )}
              </div>
            )}

            {/* Floating Volume Legend */}
            {activeBar && (
              <div className="pointer-events-none absolute left-3 bottom-[22%] z-10 flex items-center gap-3 text-[10px] font-mono tabular-nums text-[#707A8A]">
                <span>
                  Vol({currentAsset.unit}){' '}
                  <strong className="text-[#1E2329] font-medium">
                    {formatCompactVolume(activeBar.volume)}
                  </strong>
                </span>
                <span>
                  Vol(USDC){' '}
                  <strong className="text-[#1E2329] font-medium">
                    {formatCompactVolume(activeBar.volume * activeBar.close)}
                  </strong>
                </span>
              </div>
            )}

            {/* Subtle Atlas Watermark in volume zone */}
            <div className="pointer-events-none absolute left-4 bottom-6 z-0 text-[22px] font-bold tracking-[0.22em] text-[#EAECEF]/70 select-none">
              ATLAS
            </div>

            {isLoadingCandles && orderedCandles.length === 0 && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/85 text-xs font-mono text-[#707A8A] gap-2">
                <Activity className="w-4 h-4 text-[#0ECB81] animate-spin" />
                <span>Loading {currentAsset.bpSymbol} live candles...</span>
              </div>
            )}
            <div ref={chartBoxRef} className="w-full h-full relative z-[1]" />
          </div>
        ) : activeTab === 'depth' ? (
          <div className="flex-1 p-4 flex flex-col justify-between bg-white min-h-0">
            <div className="flex justify-between text-xs font-mono">
              <span className="text-[#0ECB81] font-semibold">Cumulative Bids</span>
              <span className="text-[#1E2329] font-semibold">Mark ${formatAssetPrice(lastPrice, true)}</span>
              <span className="text-[#F6465D] font-semibold">Cumulative Asks</span>
            </div>
            <div className="flex-1 min-h-0 my-2 rounded-[8px] border border-[#EAECEF] bg-[#FAFAFA] p-3">
              <svg className="w-full h-full overflow-visible" viewBox="0 0 600 200" preserveAspectRatio="none">
                {depthCurveData.bidPoints.length > 0 && (
                  <polygon
                    points={`0,200 ${depthCurveData.bidPoints
                      .map((v, i) => {
                        const x = (i / Math.max(1, depthCurveData.bidPoints.length - 1)) * 285;
                        const y = 200 - Math.min(180, (v / depthCurveData.maxCum) * 180);
                        return `${x},${y}`;
                      })
                      .join(' ')} 285,200`}
                    fill="rgba(14, 203, 129, 0.2)"
                    stroke="#0ECB81"
                    strokeWidth="2"
                  />
                )}
                {depthCurveData.askPoints.length > 0 && (
                  <polygon
                    points={`315,200 ${depthCurveData.askPoints
                      .map((v, i) => {
                        const x = 315 + (i / Math.max(1, depthCurveData.askPoints.length - 1)) * 285;
                        const y = 200 - Math.min(180, (v / depthCurveData.maxCum) * 180);
                        return `${x},${y}`;
                      })
                      .join(' ')} 600,200`}
                    fill="rgba(246, 70, 93, 0.2)"
                    stroke="#F6465D"
                    strokeWidth="2"
                  />
                )}
                <line x1="300" y1="0" x2="300" y2="200" stroke="#B7BDC6" strokeDasharray="3 3" />
              </svg>
            </div>
          </div>
        ) : (
          <div className="flex-1 p-4 overflow-y-auto space-y-3 font-mono text-xs bg-white min-h-0">
            <div className="flex items-center justify-between border-b border-[#EAECEF] pb-2.5">
              <div>
                <div className="font-sans text-base font-bold text-[#1E2329]">
                  {currentAsset.name} ({currentAsset.unit})
                </div>
                <div className="text-[11px] text-[#707A8A]">
                  {currentAsset.category} • {currentAsset.badge}
                </div>
              </div>
              {onOpenRulesModal && (
                <button
                  type="button"
                  onClick={onOpenRulesModal}
                  className="px-3 py-1.5 rounded-[6px] bg-[#1E2329] text-white text-[11px] font-sans font-semibold"
                >
                  Edit No-Code Rules
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="p-2.5 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF]">
                <div className="text-[10px] text-[#707A8A]">ACTIVE PAIR</div>
                <div className="font-bold text-sm mt-1 text-[#1E2329]">{currentAsset.bpSymbol}</div>
              </div>
              <div className="p-2.5 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF]">
                <div className="text-[10px] text-[#707A8A]">STRATEGY</div>
                <div className="font-bold text-sm mt-1 truncate text-[#1E2329]">
                  {agentConfig?.name || 'ETH Momentum Guard'}
                </div>
              </div>
              <div className="p-2.5 rounded-[6px] bg-[#FAFAFA] border border-[#EAECEF]">
                <div className="text-[10px] text-[#707A8A]">APPROVAL GATE</div>
                <div className="font-bold text-sm mt-1 text-[#1E2329]">
                  &gt; {agentConfig?.approvalThreshold?.thresholdAmount ?? 0.5} {triggerAssetUnit}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
