/**
 * Lightweight SVG chart components - no external dependencies
 * Supports: Line, Bar, Area, Donut/Pie
 */

import React from 'react';

export function ChartContainer({ children, width = '100%', height = 300, className = '' }) {
  return (
    <div className={`chart-container ${className}`} style={{ width, height }}>
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-hidden="true"
      >
        {children}
      </svg>
    </div>
  );
}

export function Tooltip({ x, y, content, visible = false }) {
  if (!visible || !content) return null;
  return (
    <foreignObject x={Math.max(0, Math.min(x - 20, 60))} y={Math.max(0, y - 18)} width="40" height="18">
      <div xmlns="http://www.w3.org/1999/xhtml" className="chart-tooltip">{content}</div>
    </foreignObject>
  );
}

export function Legend({ items, layout = 'horizontal' }) {
  if (!items?.length) return null;
  return (
    <div className={`chart-legend chart-legend--${layout}`} role="list" aria-label="Chart legend">
      {items.map((item, i) => (
        <div key={i} className="chart-legend__item" style={{ '--color': item.color }}>
          <span className="chart-legend__swatch" />
          <span className="chart-legend__label">{item.label}</span>
          {item.value !== undefined && <span className="chart-legend__value">{item.value}</span>}
        </div>
      ))}
    </div>
  );
}

/** Line / Area chart */
export function LineChart({
  data,
  xKey = 'period',
  yKeys,
  colors,
  width = 100,
  height = 100,
  padding = { top: 10, right: 5, bottom: 20, left: 15 },
  showArea = false,
  showPoints = true,
  interpolate = 'linear', // 'linear' | 'smooth'
  yMin = 0,
  yMax,
  xAxis = true,
  yAxis = true,
  grid = true,
  onHover,
  yTickFormat,
}) {
  const yValues = data.flatMap((d) => yKeys.map((key) => d[key])).filter((value) => value != null);
  const domainMin = yMin ?? Math.min(...yValues, 0);
  const domainMax = yMax ?? Math.max(...yValues, domainMin);
  const { points, xScale, yScale, bounds } = computeLineData(data, xKey, yKeys, padding, width, height, domainMin, domainMax);
  const allPoints = points.flatMap((p) => p.points);

  const pathData = points.map((series) =>
    interpolate === 'smooth' ? smoothLine(series.points) : linePath(series.points)
  );

  const areaPaths = showArea
    ? points.map((series) =>
        interpolate === 'smooth'
          ? areaPathSmooth(series.points, bounds.bottom)
          : areaPath(series.points, bounds.bottom)
      )
    : null;

  return (
    <g className="line-chart">
      {grid && <GridLines xScale={xScale} yScale={yScale} bounds={bounds} />}
      {yAxis && <YAxis bounds={bounds} min={domainMin} max={domainMax} format={yTickFormat} />}
      {xAxis && <XAxis xScale={xScale} bounds={bounds} />}
      {areaPaths?.map((d, i) => {
        const color = colors?.[i] || `hsl(${i * 60}, 70%, 50%)`;
        return <path key={i} d={d} fill={`var(--chart-${i + 1}, ${color})`} fillOpacity="0.15" />;
      })}
      {pathData.map((d, i) => (
        <path
          key={i}
          d={d}
          stroke={colors?.[i] || `hsl(${i * 60}, 70%, 50%)`}
          strokeWidth="1.5"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {showPoints &&
        allPoints.map((point, idx) => (
          <circle
            key={idx}
            cx={point.x}
            cy={point.y}
            r="2"
            fill={point.color}
            stroke="#fff"
            strokeWidth="0.8"
            onMouseEnter={() => onHover?.(point.data, point.x, point.y)}
            onMouseLeave={() => onHover?.(null)}
          />
        ))}
    </g>
  );
}

/** Bar chart */
export function BarChart({
  data,
  xKey = 'period',
  yKeys,
  colors,
  width = 100,
  height = 100,
  padding = { top: 10, right: 5, bottom: 20, left: 15 },
  grouped = true,
  yMin = 0,
  yMax,
  xAxis = true,
  yAxis = true,
  grid = true,
  onHover,
  yTickFormat,
}) {
  const yValues = data.flatMap((d) => yKeys.map((key) => d[key])).filter((value) => value != null);
  const domainMin = yMin ?? Math.min(...yValues, 0);
  const domainMax = yMax ?? Math.max(...yValues, domainMin);
  const { bars, xScale, yScale, bounds } = computeBarData(data, xKey, yKeys, padding, width, height, grouped, domainMin, domainMax);

  return (
    <g className="bar-chart">
      {grid && <GridLines xScale={xScale} yScale={yScale} bounds={bounds} />}
      {yAxis && <YAxis bounds={bounds} min={domainMin} max={domainMax} format={yTickFormat} />}
      {xAxis && <XAxis xScale={xScale} bounds={bounds} />}
      {bars.map((bar, idx) => (
        <rect
          key={idx}
          x={bar.x}
          y={bar.y}
          width={bar.width}
          height={bar.height}
          fill={bar.color}
          rx="1"
          ry="1"
          onMouseEnter={() => onHover?.(bar.data, (bar.x + bar.width / 2) / width * 100, bar.y / height * 100)}
          onMouseLeave={() => onHover?.(null)}
        />
      ))}
    </g>
  );
}

/** Donut / Pie chart */
export function DonutChart({
  data,
  labelKey = 'category',
  valueKey = 'amount',
  colors,
  width = 100,
  height = 100,
  innerRadius = 35,
  outerRadius = 45,
  padAngle = 0.02,
  startAngle = -Math.PI / 2,
  onHover,
  showTotal = true,
}) {
  const { arcs, total } = computeDonutData(data, labelKey, valueKey, colors, innerRadius, outerRadius, padAngle, startAngle);
  const cx = width / 2;
  const cy = height / 2;

  return (
    <g className="donut-chart" transform={`translate(${cx}, ${cy})`}>
      {arcs.map((arc, idx) => (
        <path
          key={idx}
          d={arc.path}
          fill={arc.color}
          stroke="#fff"
          strokeWidth="0.5"
          onMouseEnter={() => onHover?.(arc.data, 50, 50)}
          onMouseLeave={() => onHover?.(null)}
        />
      ))}
      {showTotal && total > 0 && (
        <text x="0" y="4" textAnchor="middle" dominantBaseline="middle" className="donut-total" fontSize="8" fontWeight="600">
          {total.toLocaleString()}
        </text>
      )}
    </g>
  );
}

/** Stacked bar chart for balance trends */
export function StackedBarChart({
  data,
  xKey = 'period',
  series,
  colors,
  width = 100,
  height = 100,
  padding = { top: 10, right: 5, bottom: 20, left: 15 },
  yMin,
  yMax,
  xAxis = true,
  yAxis = true,
  grid = true,
  onHover,
  yTickFormat,
}) {
  const { stacks, xScale, yScale, bounds } = computeStackedData(data, xKey, series, padding, width, height, yMin, yMax);
  const positiveMax = Math.max(
    ...data.map((row) => series.reduce((sum, item) => sum + Math.max(0, row[item.key] || 0), 0)),
    0,
  );
  const negativeMin = Math.min(
    ...data.map((row) => series.reduce((sum, item) => sum + Math.min(0, row[item.key] || 0), 0)),
    0,
  );

  return (
    <g className="stacked-bar-chart">
      {grid && <GridLines xScale={xScale} yScale={yScale} bounds={bounds} />}
      {yAxis && <YAxis bounds={bounds} min={yMin ?? negativeMin} max={yMax ?? positiveMax} format={yTickFormat} />}
      {xAxis && <XAxis xScale={xScale} bounds={bounds} />}
      {stacks.map((stack, stackIdx) =>
        stack.segments.map((seg, segIdx) => (
          <rect
            key={`${stackIdx}-${segIdx}`}
            x={seg.x}
            y={seg.y}
            width={seg.width}
            height={seg.height}
            fill={seg.color}
            rx="1"
            ry="1"
            onMouseEnter={() => onHover?.(seg.data, (seg.x + seg.width / 2) / width * 100, seg.y / height * 100)}
            onMouseLeave={() => onHover?.(null)}
          />
        ))
      )}
    </g>
  );
}

/* ---------- Computation helpers ---------- */

function computeLineData(data, xKey, yKeys, padding, width, height, yMin, yMax) {
  const xValues = [...new Set(data.map((d) => d[xKey]))].sort();
  const yValues = data.flatMap((d) => yKeys.map((k) => d[k])).filter((v) => v != null);

  const xScale = (i) => padding.left + (i / Math.max(1, xValues.length - 1)) * (width - padding.left - padding.right);
  const yScale = (val) => {
    const max = yMax ?? Math.max(...yValues, yMin);
    const min = yMin ?? 0;
    const range = max - min || 1;
    return padding.top + (1 - (val - min) / range) * (height - padding.top - padding.bottom);
  };

  const points = yKeys.map((key, seriesIdx) => ({
    color: `hsl(${seriesIdx * 60}, 70%, 50%)`,
    points: data.map((d, i) => ({
      x: xScale(i),
      y: yScale(d[key] ?? 0),
      data: { ...d, series: key, value: d[key] },
      color: `hsl(${seriesIdx * 60}, 70%, 50%)`,
    })),
  }));

  const bounds = {
    left: padding.left,
    right: width - padding.right,
    top: padding.top,
    bottom: height - padding.bottom,
  };

  return { points, xScale: (i) => (xScale(i) / width) * 100, yScale: (val) => (yScale(val) / height) * 100, bounds };
}

function computeBarData(data, xKey, yKeys, padding, width, height, grouped, yMin, yMax) {
  const xValues = [...new Set(data.map((d) => d[xKey]))].sort();
  const yValues = data.flatMap((d) => yKeys.map((k) => d[k])).filter((v) => v != null);
  const seriesCount = yKeys.length;

  const bandWidth = (width - padding.left - padding.right) / xValues.length;
  const barWidth = grouped ? bandWidth / seriesCount * 0.85 : bandWidth * 0.85;
  const groupGap = grouped ? bandWidth / seriesCount * 0.15 : 0;

  const yScale = (val) => {
    const max = yMax ?? Math.max(...yValues, yMin);
    const min = yMin ?? 0;
    const range = max - min || 1;
    return padding.top + (1 - (val - min) / range) * (height - padding.top - padding.bottom);
  };

  const xScale = (i) => (padding.left + i * bandWidth) / width * 100;

  const bars = [];
  data.forEach((d, i) => {
    yKeys.forEach((key, s) => {
      const val = d[key] ?? 0;
      const x = padding.left + i * bandWidth + s * (barWidth + groupGap) + (grouped ? 0 : (bandWidth - barWidth) / 2);
      const y = yScale(val);
      bars.push({
        x: (x / width) * 100,
        y: (y / height) * 100,
        width: (barWidth / width) * 100,
        height: ((height - padding.bottom - y) / height) * 100,
        color: `hsl(${s * 60}, 70%, 50%)`,
        data: { ...d, series: key, value: val },
      });
    });
  });

  const bounds = {
    left: padding.left / width * 100,
    right: (width - padding.right) / width * 100,
    top: padding.top / height * 100,
    bottom: (height - padding.bottom) / height * 100,
  };

  return { bars, xScale, yScale: (val) => (yScale(val) / height) * 100, bounds };
}

function computeDonutData(data, labelKey, valueKey, colors, innerRadius, outerRadius, padAngle, startAngle) {
  const total = data.reduce((sum, d) => sum + (d[valueKey] || 0), 0);
  const arcs = [];
  let currentAngle = startAngle;

  data.forEach((d, i) => {
    const value = d[valueKey] || 0;
    const sliceAngle = total > 0 ? (value / total) * 2 * Math.PI : 0;
    if (sliceAngle <= 0) return;

    const start = currentAngle + padAngle;
    const end = currentAngle + sliceAngle - padAngle;
    currentAngle += sliceAngle;

    const x1 = outerRadius * Math.cos(start);
    const y1 = outerRadius * Math.sin(start);
    const x2 = outerRadius * Math.cos(end);
    const y2 = outerRadius * Math.sin(end);
    const largeArc = sliceAngle > Math.PI ? 1 : 0;

    const path = [
      `M ${x1} ${y1}`,
      `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${x2} ${y2}`,
      `L ${innerRadius * Math.cos(end)} ${innerRadius * Math.sin(end)}`,
      `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerRadius * Math.cos(start)} ${innerRadius * Math.sin(start)}`,
      'Z',
    ].join(' ');

    arcs.push({
      path,
      color: colors?.[i] || `hsl(${i * 60}, 70%, 50%)`,
      data: { ...d, percentage: total > 0 ? (value / total) * 100 : 0 },
    });
  });

  return { arcs, total };
}

function computeStackedData(data, xKey, series, padding, width, height, yMin, yMax) {
  const xValues = [...new Set(data.map((d) => d[xKey]))].sort();
  const positiveTotals = data.map((row) => series.reduce((sum, item) => sum + Math.max(0, row[item.key] || 0), 0));
  const negativeTotals = data.map((row) => series.reduce((sum, item) => sum + Math.min(0, row[item.key] || 0), 0));

  const bandWidth = (width - padding.left - padding.right) / xValues.length;
  const barWidth = bandWidth * 0.8;

  const yScale = (val) => {
    const max = yMax ?? Math.max(...positiveTotals, 0);
    const min = yMin ?? Math.min(...negativeTotals, 0);
    const range = max - min || 1;
    return padding.top + (1 - (val - min) / range) * (height - padding.top - padding.bottom);
  };

  const stacks = xValues.map((xVal, i) => {
    const row = data.find((d) => d[xKey] === xVal) || {};
    let positiveBase = 0;
    let negativeBase = 0;
    const segments = [];

    series.forEach((s, sIdx) => {
      const val = row[s.key] || 0;
      if (val === 0) return;

      const base = val > 0 ? positiveBase : negativeBase;
      const next = base + val;
      const baseY = yScale(base);
      const nextY = yScale(next);

      segments.push({
        x: (padding.left + i * bandWidth + (bandWidth - barWidth) / 2) / width * 100,
        y: Math.min(baseY, nextY) / height * 100,
        width: (barWidth / width) * 100,
        height: (Math.abs(baseY - nextY) / height) * 100,
        color: s.color || `hsl(${sIdx * 60}, 70%, 50%)`,
        data: { period: xVal, series: s.key, value: val, label: s.label },
      });

      if (val > 0) positiveBase = next;
      else negativeBase = next;
    });

    return { xVal, segments };
  });

  const bounds = {
    left: padding.left / width * 100,
    right: (width - padding.right) / width * 100,
    top: padding.top / height * 100,
    bottom: (height - padding.bottom) / height * 100,
  };

  return { stacks, xScale: (i) => (padding.left + i * bandWidth) / width * 100, yScale: (val) => (yScale(val) / height) * 100, bounds };
}

/* ---------- Axis & Grid ---------- */

function GridLines({ xScale, yScale, bounds }) {
  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const xTicks = Array.from({ length: 6 }, (_, i) => i / 5);

  return (
    <g className="grid-lines" stroke="currentColor" strokeWidth="0.3" opacity="0.3">
      {yTicks.map((t) => {
        const y = bounds.top + t * (bounds.bottom - bounds.top);
        return <line key={t} x1={bounds.left} x2={bounds.right} y1={y} y2={y} />;
      })}
      {xTicks.map((t) => {
        const x = bounds.left + t * (bounds.right - bounds.left);
        return <line key={t} x1={x} x2={x} y1={bounds.top} y2={bounds.bottom} />;
      })}
    </g>
  );
}

function YAxis({ bounds, min, max, format }) {
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <g className="y-axis" fontSize="5" fill="currentColor" opacity="0.7" textAnchor="end">
      {ticks.map((t) => {
        const y = bounds.top + t * (bounds.bottom - bounds.top);
        const value = max - t * (max - min);
        const label = format ? format(value) : Number(value.toPrecision(3)).toLocaleString();
        return <text key={t} x={bounds.left - 2} y={y + 1.5}>{label}</text>;
      })}
    </g>
  );
}

function visibleLabelIndices(length, maxLabels = 6) {
  if (length <= maxLabels) return Array.from({ length }, (_, index) => index);
  return Array.from({ length: maxLabels }, (_, index) => Math.round(index * (length - 1) / (maxLabels - 1)));
}

function XAxis({ xScale, bounds }) {
  // X axis labels would be rendered by parent component with actual labels
  return (
    <g className="x-axis">
      <line x1={bounds.left} x2={bounds.right} y1={bounds.bottom} y2={bounds.bottom} stroke="currentColor" strokeWidth="0.5" />
    </g>
  );
}

/* ---------- Path helpers ---------- */

function linePath(points) {
  if (points.length < 2) return '';
  return `M ${points[0].x} ${points[0].y} ` + points.slice(1).map((p) => `L ${p.x} ${p.y}`).join(' ');
}

function smoothLine(points) {
  if (points.length < 2) return '';
  if (points.length === 2) return linePath(points);

  const path = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    const cp1x = prev.x + (curr.x - prev.x) / 2;
    const cp1y = prev.y;
    const cp2x = curr.x - (next ? (next.x - curr.x) / 2 : (curr.x - prev.x) / 2);
    const cp2y = curr.y;
    path.push(`C ${cp1x} ${cp1y} ${cp2x} ${cp2y} ${curr.x} ${curr.y}`);
  }
  return path.join(' ');
}

function areaPath(points, baseline) {
  if (points.length < 2) return '';
  const top = linePath(points);
  const bottom = points.map((p) => `${p.x} ${baseline}`).join(' L ');
  return `${top} L ${points[points.length - 1].x} ${baseline} L ${bottom} Z`;
}

function areaPathSmooth(points, baseline) {
  if (points.length < 2) return '';
  const top = smoothLine(points);
  const bottomPoints = points.map((p) => ({ x: p.x, y: baseline }));
  const bottom = smoothLine(bottomPoints).replace('M', 'L');
  return `${top} ${bottom} Z`;
}

/* ---------- High-level chart wrappers ---------- */

export function LineChartWidget({
  data,
  xKey = 'period',
  yKeys,
  labels,
  colors,
  height = 280,
  showArea = false,
  showPoints = true,
  interpolate = 'smooth',
  formatY,
  legendLabels,
  onHover,
  className = '',
}) {
  const [hover, setHover] = React.useState(null);
  const yValues = data.flatMap((d) => yKeys.map((k) => d[k])).filter((v) => v != null);
  const yMax = Math.max(...yValues, 0);
  const yMin = Math.min(...yValues, 0);

  return (
    <div className={`chart-widget ${className}`} style={{ height }}>
      <ChartContainer height={height}>
        <LineChart
          data={data}
          xKey={xKey}
          yKeys={yKeys}
          colors={colors}
          width={100}
          height={100}
          showArea={showArea}
          showPoints={showPoints}
          interpolate={interpolate}
          yMin={yMin < 0 ? yMin * 1.1 : 0}
          yMax={yMax * 1.1}
          yTickFormat={formatY}
          onHover={(d, x, y) => setHover(d ? { data: d, x, y } : null)}
        />
        {hover && (
          <Tooltip
            x={hover.x}
            y={hover.y}
            visible={!!hover}
            content={
              <div className="tooltip-content">
                <div className="tooltip-label">{hover.data[xKey]}</div>
                <div className="tooltip-value" style={{ color: hover.data.color }}>
                  {hover.data.series}: {formatY ? formatY(hover.data.value) : hover.data.value?.toLocaleString()}
                </div>
              </div>
            }
          />
        )}
      </ChartContainer>
      {labels && (
        <div className="chart-x-labels" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 11, color: 'var(--muted)', overflowX: 'auto' }}>
          {visibleLabelIndices(data.length).map((i) => (
            <span key={i} style={{ flex: 1, textAlign: 'center', minWidth: 0 }}>{labels(data[i][xKey], i)}</span>
          ))}
        </div>
      )}
      <Legend
        items={yKeys.map((key, i) => ({
          label: legendLabels?.[i] || key,
          color: colors?.[i] || `hsl(${i * 60}, 70%, 50%)`,
        }))}
      />
    </div>
  );
}

export function BarChartWidget({
  data,
  xKey = 'period',
  yKeys,
  labels,
  colors,
  height = 280,
  grouped = true,
  formatY,
  legendLabels,
  onHover,
  className = '',
}) {
  const [hover, setHover] = React.useState(null);

  return (
    <div className={`chart-widget ${className}`} style={{ height }}>
      <ChartContainer height={height}>
        <BarChart
          data={data}
          xKey={xKey}
          yKeys={yKeys}
          colors={colors}
          width={100}
          height={100}
          grouped={grouped}
          yTickFormat={formatY}
          onHover={(d, x, y) => setHover(d ? { data: d, x, y } : null)}
        />
        {hover && (
          <Tooltip
            x={hover.x}
            y={hover.y}
            visible={!!hover}
            content={
              <div className="tooltip-content">
                <div className="tooltip-label">{hover.data[xKey]}</div>
                <div className="tooltip-value" style={{ color: hover.data.color }}>
                  {hover.data.series}: {formatY ? formatY(hover.data.value) : hover.data.value?.toLocaleString()}
                </div>
              </div>
            }
          />
        )}
      </ChartContainer>
      {labels && (
        <div className="chart-x-labels" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 11, color: 'var(--muted)', overflowX: 'auto' }}>
          {visibleLabelIndices(data.length).map((i) => (
            <span key={i} style={{ flex: 1, textAlign: 'center', minWidth: 0 }}>{labels(data[i][xKey], i)}</span>
          ))}
        </div>
      )}
      <Legend
        items={yKeys.map((key, i) => ({
          label: legendLabels?.[i] || key,
          color: colors?.[i] || `hsl(${i * 60}, 70%, 50%)`,
        }))}
      />
    </div>
  );
}

export function DonutChartWidget({
  data,
  labelKey = 'category',
  valueKey = 'amount',
  colors,
  height = 280,
  formatValue,
  onHover,
  className = '',
  centerContent,
}) {
  const [hover, setHover] = React.useState(null);

  return (
    <div className={`chart-widget ${className}`} style={{ height }}>
      <ChartContainer height={height}>
        <DonutChart
          data={data}
          labelKey={labelKey}
          valueKey={valueKey}
          colors={colors}
          width={100}
          height={100}
          showTotal={!centerContent}
          onHover={(d, x, y) => setHover(d ? { data: d, x, y } : null)}
        />
        {centerContent && (
          <text x="50" y="52" textAnchor="middle" dominantBaseline="middle" className="donut-center" fontSize="10" fontWeight="600">
            {centerContent}
          </text>
        )}
        {hover && (
          <Tooltip
            x={hover.x}
            y={hover.y}
            visible={!!hover}
            content={
              <div className="tooltip-content">
                <div className="tooltip-label">{hover.data[labelKey]}</div>
                <div className="tooltip-value" style={{ color: hover.data.color }}>
                  {formatValue ? formatValue(hover.data[valueKey]) : hover.data[valueKey]?.toLocaleString()}
                  {' '}({hover.data.percentage?.toFixed(1)}%)
                </div>
              </div>
            }
          />
        )}
      </ChartContainer>
      <Legend
        layout="vertical"
        items={data.map((d, i) => ({
          label: d[labelKey],
          value: formatValue ? formatValue(d[valueKey]) : d[valueKey]?.toLocaleString(),
          color: colors?.[i] || `hsl(${i * 60}, 70%, 50%)`,
        }))}
      />
    </div>
  );
}

export function StackedBarChartWidget({
  data,
  xKey = 'period',
  series,
  colors,
  height = 280,
  labels,
  formatY,
  onHover,
  className = '',
}) {
  const [hover, setHover] = React.useState(null);

  return (
    <div className={`chart-widget ${className}`} style={{ height }}>
      <ChartContainer height={height}>
        <StackedBarChart
          data={data}
          xKey={xKey}
          series={series}
          colors={colors}
          width={100}
          height={100}
          yTickFormat={formatY}
          onHover={(d, x, y) => setHover(d ? { data: d, x, y } : null)}
        />
        {hover && (
          <Tooltip
            x={hover.x}
            y={hover.y}
            visible={!!hover}
            content={
              <div className="tooltip-content">
                <div className="tooltip-label">{hover.data.period}</div>
                <div className="tooltip-value" style={{ color: hover.data.color }}>
                  {hover.data.label}: {formatY ? formatY(hover.data.value) : hover.data.value?.toLocaleString()}
                </div>
              </div>
            }
          />
        )}
      </ChartContainer>
      {labels && (
        <div className="chart-x-labels" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 11, color: 'var(--muted)', overflowX: 'auto' }}>
          {visibleLabelIndices(data.length).map((i) => (
            <span key={i} style={{ flex: 1, textAlign: 'center', minWidth: 0 }}>{labels(data[i][xKey], i)}</span>
          ))}
        </div>
      )}
      <Legend
        items={series.map((s, i) => ({
          label: s.label,
          color: s.color || colors?.[i] || `hsl(${i * 60}, 70%, 50%)`,
        }))}
      />
    </div>
  );
}
