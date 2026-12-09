"use client";

import { heatRampColors } from "@/components/Charts/theme";
import { useMemo } from "react";
import { Award, Gauge, UserMinus, Users } from "lucide-react";
import NucleusChart from "@/components/Charts/NucleusChart";
import { NUCLEUS_COLORS, chartTokenColors } from "@/components/Charts/theme";
import { useHRMS } from "@/context/HRMSContext";
import { useTranslation } from "@/context/I18nContext";
import { useCockpit } from "@/lib/cockpits/use-cockpit";
import type { PeopleCommandCentrePayload } from "@/lib/cockpits/people-command-centre-types";
import { ChartCard, CockpitError, CockpitLoading, KpiTile, PartialNotice, formatNumber, useT } from "../cockpit/CockpitParts";
import QuarterlyAttritionChart from "../cockpit/QuarterlyAttritionChart";
import shared from "../DashboardShared.module.css";
import own from './PeopleCommandCentre.module.css';

/**
 * Command Centre (CHRO console). Every figure comes from GET /api/v1/cockpits/people-command-centre;
 * a feed that did not resolve shows its reason instead of a number. Chart styles are the console's existing ones.
 */

type Palette = Record<"teal" | "sky" | "amber" | "coral" | "violet" | "slate", string>;
type TokenColors = { textPrimary: string; textMuted: string; lineMuted: string };
type Payload = PeopleCommandCentrePayload & { cockpit?: { label: string } };

const NS = "components.Dashboard.Views.PeopleCommandCentre";
/** The org health index is a score out of 100. */
const ORG_HEALTH_SCALE = 100;
/** Existing heat ramp of this console (cool → hot), kept as the default chart style. */

// The palette names its greens/blues emerald and cyan; this console's series were specified as teal and sky.
const BASE = NUCLEUS_COLORS as Record<string, string>;
const P: Palette = { teal: BASE.emerald, sky: BASE.cyan, amber: BASE.amber, coral: BASE.coral, violet: BASE.violet, slate: BASE.slate };

function trendOption(data: Payload["headcountTrend"]["value"], C: TokenColors, P: Palette, labels: { left: string; right: string }) {
  return {
    tooltip: { trigger: "axis" },
    legend: { bottom: 0, data: [labels.left, labels.right], textStyle: { color: C.textMuted, fontSize: 12.5 } },
    grid: { left: 48, right: 48, top: 20, bottom: 40 },
    xAxis: { type: "category", data: data.points.map((p) => p.label) },
    yAxis: [
      { type: "value", scale: true, splitLine: { lineStyle: { color: C.lineMuted, type: "dashed" } } },
      { type: "value", splitLine: { show: false } },
    ],
    series: [
      { name: labels.left, type: "line", data: data.points.map((p) => p.left), itemStyle: { color: P.teal }, lineStyle: { width: 3 } },
      { name: labels.right, type: "line", yAxisIndex: 1, data: data.points.map((p) => p.right), itemStyle: { color: P.sky }, lineStyle: { type: "dotted", width: 2 } },
    ],
  };
}

function radarOption(data: Payload["orgHealth"]["value"], C: TokenColors, P: Palette, labels: { current: string; comparison: string }) {
  return {
    legend: { bottom: 0, data: [labels.current, labels.comparison], textStyle: { color: C.textMuted, fontSize: 12.5 } },
    radar: { indicator: data.axes.map((a) => ({ name: a.axis, max: 100 })), axisName: { color: C.textMuted }, splitLine: { lineStyle: { color: C.lineMuted } } },
    series: [{
      type: "radar",
      data: [
        { value: data.axes.map((a) => a.current), name: labels.current, itemStyle: { color: P.teal }, areaStyle: { color: P.teal, opacity: 0.22 } },
        { value: data.axes.map((a) => a.comparison), name: labels.comparison, itemStyle: { color: P.sky }, lineStyle: { type: "dashed" }, areaStyle: { color: P.sky, opacity: 0.12 } },
      ],
    }],
  };
}

function flowOption(data: Payload["talentFlow"]["value"], C: TokenColors, P: Palette) {
  const nodeColor = (index: number) => (index < data.centreIndex ? [P.teal, P.sky, P.amber][index % 3] : index === data.centreIndex ? P.teal : [P.coral, P.amber, P.slate][(index - data.centreIndex - 1) % 3]);
  return {
    tooltip: { trigger: "item" },
    series: [{
      type: "sankey", layout: "none", top: 20, bottom: 20, left: 10, right: "16%", nodeWidth: 16, nodeGap: 14, emphasis: { focus: "adjacency" },
      data: data.nodes.map((node, index) => ({ name: node.name, itemStyle: { color: nodeColor(index) } })),
      links: data.links.map((link) => ({ source: data.nodes[link.source]?.name, target: data.nodes[link.target]?.name, value: link.value })),
      lineStyle: { color: "gradient", curveness: 0.5, opacity: 0.35 },
      label: { color: C.textPrimary, fontSize: 12.5 },
    }],
  };
}

function compaOption(data: Payload["compaPerformance"]["value"], C: TokenColors, P: Palette, labels: { x: string; y: string; tip: (point: Payload["compaPerformance"]["value"][number]) => string }) {
  const maxEmployees = Math.max(1, ...data.map((point) => point.employees));
  return {
    tooltip: { trigger: "item", formatter: (p: { dataIndex: number }) => { const point = data[p.dataIndex]; return point ? labels.tip(point) : ""; } },
    grid: { left: 8, right: 24, top: 24, bottom: 8, containLabel: true },
    xAxis: { type: "value", name: labels.x, nameLocation: "middle", nameGap: 28, min: 1, max: 5, interval: 1, axisLabel: { color: C.textMuted, fontSize: 12.5 }, nameTextStyle: { color: C.textMuted, fontSize: 12.5 }, splitLine: { lineStyle: { color: C.lineMuted, type: "dashed" } } },
    yAxis: { type: "value", name: labels.y, scale: true, axisLabel: { color: C.textMuted, fontSize: 12.5, formatter: "{value}%" }, nameTextStyle: { color: C.textMuted, fontSize: 12.5 }, splitLine: { lineStyle: { color: C.lineMuted, type: "dashed" } } },
    series: [{
      type: "scatter",
      data: data.map((point) => ({ value: [point.rating, point.compaPercent], name: point.department, symbolSize: 10 + (point.employees / maxEmployees) * 22,
        itemStyle: { color: point.compaPercent < 90 ? P.coral : point.compaPercent > 110 ? P.amber : P.teal, opacity: 0.85 } })),
      label: { show: true, position: "top", formatter: "{b}", color: C.textPrimary, fontSize: 12.5 },
      labelLayout: { hideOverlap: true },
      markLine: { silent: true, symbol: "none", lineStyle: { color: C.textMuted, type: "dashed" }, data: [{ yAxis: 100 }], label: { formatter: "100%", color: C.textMuted } },
    }],
  };
}

function heatmapOption(data: Payload["attritionMatrix"]["value"], C: TokenColors, cellLabel: (row: string, column: string, value: number) => string) {
  const cells = data.values.flatMap((row, r) => row.map((value, c) => (value === null ? null : [c, r, value]))).filter((cell): cell is number[] => cell !== null);
  const values = cells.map((cell) => cell[2]);
  return {
    tooltip: { position: "top", formatter: (p: { value: number[] }) => cellLabel(data.rows[p.value[1]] ?? "", data.columns[p.value[0]] ?? "", p.value[2]) },
    grid: { top: 10, bottom: 10, left: 8, right: 72, containLabel: true },
    xAxis: { type: "category", data: data.columns, splitArea: { show: true }, axisLabel: { color: C.textMuted, fontSize: 12.5, interval: 0, rotate: 30, width: 110, overflow: "truncate" } },
    yAxis: { type: "category", data: data.rows, splitArea: { show: true }, axisLabel: { color: C.textPrimary, fontSize: 12.5 } },
    visualMap: { min: values.length ? Math.min(...values) : 0, max: values.length ? Math.max(...values) : 1, calculable: false, orient: "vertical", right: 0, top: "middle", itemWidth: 10, itemHeight: 90, formatter: (value: number) => `${Math.round(value)}%`, inRange: { color: heatRampColors(5).ramp }, textStyle: { color: C.textMuted, fontSize: 12.5 } },
    series: [{ type: "heatmap", data: cells, label: { show: true, formatter: (p: { value: number[] }) => `${p.value[2]}%`, color: C.textPrimary, fontSize: 12.5, fontWeight: 600 } }],
  };
}

export default function PeopleCommandCentre() {
  const t = useT();
  const { locale } = useTranslation();
  const { theme } = useHRMS() as { theme: string };
  const C = useMemo(() => chartTokenColors(theme) as TokenColors, [theme]);
  const { state, reload } = useCockpit<Payload>("people-command-centre");

  const options = useMemo(() => {
    if (state.status !== "ready") return null;
    const d = state.data;
    return {
      trend: trendOption(d.headcountTrend.value, C, P, { left: t(`${NS}.text_closing_headcount`, "Closing headcount"), right: t(`${NS}.text_net_movement`, "Net movement") }),
      radar: radarOption(d.orgHealth.value, C, P, { current: t(`${NS}.text_last_12`, "Last 12 months"), comparison: t(`${NS}.text_prior_12`, "Prior 12 months") }),
      flow: flowOption(d.talentFlow.value, C, P),
      compa: compaOption(d.compaPerformance.value ?? [], C, P, {
        x: t(`${NS}.text_compa_axis_rating`, "Average rating"),
        y: t(`${NS}.text_compa_axis_ratio`, "Compa-ratio"),
        tip: (point) => t(`${NS}.text_compa_tip`, "{department}: compa-ratio {compa}%, rating {rating}, {employees} employees", { department: point.department, compa: formatNumber(point.compaPercent, locale, 1), rating: formatNumber(point.rating, locale, 1), employees: point.employees }),
      }),
      heat: heatmapOption(d.attritionMatrix.value, C, (row, column, value) => t(`${NS}.text_heat_cell`, "{row} at {column}: {value}% attrition", { row, column, value: formatNumber(value, locale, 1) })),
    };
  }, [state, C, t, locale]);

  if (state.status === "loading") return <CockpitLoading label={t(`${NS}.text_loading`, "Loading the Command Centre…")} />;
  if (state.status === "error") return <CockpitError message={state.message} forbidden={state.forbidden} onRetry={reload} />;
  const d = state.data;

  return (
    <div className={shared.dashboardCanvas}>
      <div className={shared.kpiRow}>
        <KpiTile icon={<Users size={18} />} label={t(`${NS}.text_kpi_headcount`, "Active headcount")} metricKey="activeHeadcount" source={d.kpis.activeHeadcount} glyph="person" />
        <KpiTile icon={<UserMinus size={18} />} tone="sky" label={t(`${NS}.text_kpi_attrition`, "Annualised attrition")} metricKey="attritionAnnualisedPercent" source={d.kpis.attritionAnnualisedPercent} unit="%" digits={1} />
        <KpiTile icon={<Award size={18} />} label={t(`${NS}.text_kpi_compa`, "Average compa-ratio")} metricKey="averageCompaRatio" source={d.kpis.averageCompaRatio} unit="%" digits={1} />
        <KpiTile icon={<Gauge size={18} />} tone="sky" label={t(`${NS}.text_kpi_org_health`, "Org health index")} metricKey="orgHealthIndex" source={d.kpis.orgHealthIndex} digits={0} of={ORG_HEALTH_SCALE} />
      </div>
      <PartialNotice sources={d.unavailableSources} />

      <div className={shared.grid12}>
        <ChartCard span={7} title={t(`${NS}.text_card_momentum`, "Workforce momentum")} subtitle={t(`${NS}.text_card_momentum_sub`, "Closing headcount and net movement by month")} source={d.headcountTrend}>
          {options && <NucleusChart option={options.trend} className={own.dynHeightWidth}  />}
        </ChartCard>
        <ChartCard span={5} title={t(`${NS}.text_card_org_health`, "Org health")} subtitle={t(`${NS}.text_card_org_health_sub`, "Last 12 months against the prior 12")} source={d.orgHealth}>
          {options && <NucleusChart option={options.radar} className={own.dynHeightWidth}  />}
        </ChartCard>
        <ChartCard span={6} title={t(`${NS}.text_card_flow`, "Talent flow")} subtitle={t(`${NS}.text_card_flow_sub`, "Inflow, active core and exits in the period")} source={d.talentFlow} minHeight={280}>
          {options && <NucleusChart option={options.flow} className={own.dynHeightWidth2}  />}
        </ChartCard>
        <ChartCard span={6} title={t(`${NS}.text_card_pay`, "Pay position vs performance")} subtitle={t(`${NS}.text_card_pay_sub`, "Compa-ratio against rating")} source={d.compaPerformance} minHeight={270}>
          {options && <NucleusChart option={options.compa} className={own.dynHeightWidth3}  />}
        </ChartCard>
        <ChartCard span={12} title={t(`${NS}.text_card_attrition`, "Attrition by department")} subtitle={t(`${NS}.text_card_attrition_quarter_sub`, "Exits per quarter by department, last {count} quarters", { count: d.attritionByQuarter.value.quarters.length })} source={d.attritionByQuarter} minHeight={280}>
          <QuarterlyAttritionChart data={d.attritionByQuarter.value} rates={d.attritionByDepartment.value} colors={C} theme={theme} />
        </ChartCard>
        <ChartCard span={12} title={t(`${NS}.text_card_heat`, "Attrition heat · department × location")} subtitle={t(`${NS}.text_card_heat_sub`, "Annualised % per cell")} source={d.attritionMatrix} minHeight={270}>
          {options && <NucleusChart option={options.heat} className={own.dynHeightWidth3}  />}
        </ChartCard>
      </div>
    </div>
  );
}
