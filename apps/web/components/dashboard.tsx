import { ArrowRight, CalendarClock, ChartNoAxesColumn, FilePenLine, ScanText } from "lucide-react";
import type { OverviewData, Post, VolumePoint } from "@social/contracts";
import { Brand, PlatformMark, Verification } from "./ui";

export type Week = "previous" | "current" | "next";
const dayFormat = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" });
const rangeFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

const toDate = (point: VolumePoint) => new Date(point.day + "T00:00:00Z");

export function Volume({ data, week, selectWeek }: { data?: OverviewData; week: Week; selectWeek: (week: Week) => void }) {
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
      <div className="chart-series">{volume.map((point) => {
        const day = dayFormat.format(toDate(point));
        return <div key={point.day} className="chart-day" tabIndex={0}
          aria-label={day + ", " + point.published + " published, " + point.scheduled + " scheduled"}>
          <div className="chart-tooltip" aria-hidden="true">{day} · {point.published} published · {point.scheduled} scheduled</div>
          <div className="chart-bars" aria-hidden="true">
            <i className="published-bar" style={{ height: (point.published / maximum * 100) + "%" }}>{point.published > 0 && <b>{point.published}</b>}</i>
            <i className="scheduled-bar" style={{ height: (point.scheduled / maximum * 100) + "%" }}>{point.scheduled > 0 && <b>{point.scheduled}</b>}</i>
          </div>
          <span aria-hidden="true">{day}</span>
        </div>;
      })}</div>
      {volume.length > 0 && volume.every((point) => !point.published && !point.scheduled) &&
        <div className="chart-empty">No publishing activity for this week</div>}
    </div>
  </section>;
}

export function ReviewSpotlight({ post, open, create, loading }: {
  post: Post | null | undefined; open: (id: string) => void; create: () => void; loading: boolean;
}) {
  return <section className="panel review-card" aria-labelledby="review-spotlight">
    <div className="section-head"><h2 id="review-spotlight"><ScanText size={17} />Content & claim review</h2>{post && <Verification report={post.validation} />}</div>
    {post ? <>
      <dl className="quick-brief"><div><dt>Business</dt><dd>{post.business.name}</dd></div><div><dt>Topic</dt><dd>{post.topic}</dd></div>
        <div><dt>Audience</dt><dd>{post.audience}</dd></div><div><dt>Tone</dt><dd>{post.tone}</dd></div></dl>
      <div className="review-preview"><div><PlatformMark platform={post.platform} /></div><p>{post.caption}</p></div>
      <button className="button small" onClick={() => open(post.id)}><FilePenLine size={15} />Open review<ArrowRight size={14} /></button>
    </> : <div className="spotlight-empty">
      <span className="tile-icon"><FilePenLine size={20} /></span>
      <strong>{loading ? "Loading drafts…" : "No active drafts"}</strong>
      <p>Draft a post to preview its copy and review flagged claims here.</p>
      {!loading && <button className="button small" onClick={create}>Open Content Studio<ArrowRight size={14} /></button>}
    </div>}
  </section>;
}

export function LaunchScreen() {
  return <main className="launch-screen" aria-label="Loading Relay" role="status">
    <div className="launch-panel">
      <div className="launch-brand"><Brand /></div>
      <div className="launch-progress"><i /></div>
      <div className="launch-message"><CalendarClock size={13} />Opening your publishing workspace</div>
    </div>
  </main>;
}
