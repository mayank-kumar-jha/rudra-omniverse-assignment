import { ArrowRight, BadgeCheck, ChartNoAxesColumn, FilePenLine, ScanText, Send } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import type { OverviewData, VolumePoint } from "@social/contracts";
import { Brand } from "./ui";

export type Week = "previous" | "current" | "next";
const dayFormat = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });
const rangeFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

const toDate = (point: VolumePoint) => new Date(point.day + "T00:00:00Z");

export function Volume({ data, week, selectWeek }: { data?: OverviewData; week: Week; selectWeek: (week: Week) => void }) {
  const reducedMotion = useReducedMotion();
  const volume = data?.volume ?? [];
  const largest = Math.max(1, ...volume.flatMap(({ published, scheduled }) => [published, scheduled]));
  const step = Math.max(1, Math.ceil(largest / 4));
  const maximum = step * 4;
  const ticks = [maximum, step * 3, step * 2, step, 0];
  const range = volume.length ? rangeFormat.formatRange(toDate(volume[0]), toDate(volume[volume.length - 1])) : "";

  return <section className="panel volume-panel" aria-labelledby="volume-heading">
    <div className="volume-head">
      <div><h2 id="volume-heading"><ChartNoAxesColumn size={17} />Publishing volume</h2><p>{range ? range + " · UTC" : "Weekly publishing activity"}</p></div>
      <select aria-label="Publishing volume week" value={week} onChange={(event) => selectWeek(event.target.value as Week)}>
        <option value="previous">Last week</option><option value="current">This week</option><option value="next">Next week</option>
      </select>
    </div>
    <div className="chart-legend"><span><i className="published-key" />Published</span><span><i className="scheduled-key" />Scheduled</span></div>
    <div className="chart" aria-label="Daily published and scheduled post counts" role="group">
      <div className="chart-scale" aria-hidden="true">{ticks.map((count) => <span key={count}>{count.toLocaleString()}</span>)}</div>
      <div className="chart-grid" aria-hidden="true">{ticks.map((count) => <i key={count} />)}</div>
      <div className="chart-series">{volume.map((point, index) => {
        const day = dayFormat.format(toDate(point));
        return <div key={point.day} className="chart-day" tabIndex={0}
          aria-label={day + ", " + point.published + " published, " + point.scheduled + " scheduled"}>
          <div className="chart-tooltip" aria-hidden="true">{day} · {point.published} published · {point.scheduled} scheduled</div>
          <div className="chart-bars" aria-hidden="true">
            <motion.i className="published-bar" initial={reducedMotion ? false : { height: "0%" }} animate={{ height: (point.published / maximum * 100) + "%" }}
              transition={{ duration: reducedMotion ? 0 : 0.38, delay: reducedMotion ? 0 : index * 0.025, ease: "easeOut" }}>{point.published > 0 && <b>{point.published}</b>}</motion.i>
            <motion.i className="scheduled-bar" initial={reducedMotion ? false : { height: "0%" }} animate={{ height: (point.scheduled / maximum * 100) + "%" }}
              transition={{ duration: reducedMotion ? 0 : 0.38, delay: reducedMotion ? 0 : index * 0.025, ease: "easeOut" }}>{point.scheduled > 0 && <b>{point.scheduled}</b>}</motion.i>
          </div>
          <span aria-hidden="true">{day}</span>
        </div>;
      })}</div>
      {volume.length > 0 && volume.every((point) => !point.published && !point.scheduled) &&
        <div className="chart-empty">No publishing activity for this week</div>}
    </div>
  </section>;
}


export function LaunchScreen() {
  const stages = [
    { label: "Draft", Icon: FilePenLine },
    { label: "Review", Icon: BadgeCheck },
    { label: "Publish", Icon: Send },
  ];

  return <main className="launch-screen" aria-label="Loading Relay" role="status">
    <div className="launch-header"><Brand /><div className="organization"><strong>Rudra Omniverse</strong><span>Technical assignment</span></div></div>
    <div className="launch-center">
      <div className="panel launch-panel">
        <div className="launch-workflow" aria-hidden="true">
          <div className="launch-track"><i /></div>
          {stages.map(({ label, Icon }) => <div key={label} className="launch-stage">
            <div className="launch-node"><Icon size={21} /></div><span>{label}</span>
          </div>)}
        </div>
        <h1>Opening your workspace</h1>
        <div className="launch-progress" aria-hidden="true"><i /></div>
      </div>
    </div>
  </main>;
}
