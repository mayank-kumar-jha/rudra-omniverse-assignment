"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownRight, ArrowLeft, ArrowRight, CalendarClock, ChevronDown, ChevronRight, CircleAlert, CircleCheck,
  FilePlus2, Files, FolderInput, LayoutDashboard, ListFilter, LoaderCircle, LogOut, Menu, Plus, Search,
  ShieldCheck, Terminal, X,
} from "lucide-react";
import type { Brief, JobItem, OverviewData, Page, Post, PostStatus, Session } from "@social/contracts";
import { api, ApiError, explain } from "./api";
import { Composer, emptyBrief } from "./composer";
import { LaunchScreen, ReviewSpotlight, Volume, type Week } from "./dashboard";
import { Inspector } from "./inspector";
import { Login } from "./login";
import { Brand, Credit, PlatformMark, Status, Verification, dateLabel, statuses } from "./ui";

const navigation = [
  { id: "overview", label: "Overview", Icon: LayoutDashboard },
  { id: "create", label: "Content Studio", Icon: FilePlus2 },
  { id: "approval", label: "Approval Queue", Icon: ShieldCheck },
  { id: "jobs", label: "Job Logs", Icon: Terminal },
] as const;

type Screen = typeof navigation[number]["id"];
const metricTiles = [
  { key: "approved", label: "Approved & ready", Icon: ShieldCheck, filter: "APPROVED" },
  { key: "total", label: "Total posts", Icon: Files, filter: "" },
  { key: "published", label: "Published", Icon: CircleCheck, filter: "PUBLISHED" },
  { key: "failed", label: "Failed jobs", Icon: CircleAlert, filter: "FAILED" },
] as const;
const titles = {
  overview: { title: "Overview", subtitle: "Track drafts, approvals, and publishing from one workspace." },
  approval: { title: "Approval queue", subtitle: "Review copy and claims before approving a post for publishing." },
  jobs: { title: "Job logs", subtitle: "Monitor scheduled posts, publishing attempts, and failures." },
};

export function Workspace() {
  const [session, setSession] = useState<Session | null>();
  const [startupError, setStartupError] = useState("");
  const [introFinished, setIntroFinished] = useState(false);
  const [screen, setScreen] = useState<Screen>("overview");
  const [mobileNav, setMobileNav] = useState(false);
  const [brief, setBrief] = useState<Brief>(emptyBrief);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState("");
  const [selected, setSelected] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [metrics, setMetrics] = useState<OverviewData>();
  const [week, setWeek] = useState<Week>("current");
  const [posts, setPosts] = useState<Page<Post>>();
  const [jobs, setJobs] = useState<Page<JobItem>>();
  const [filter, setFilter] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [tableError, setTableError] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [toast, setToast] = useState("");

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);
  const enter = useCallback((value: Session | null) => {
    setSession(value);
    if (!value) {
      setSelected("");
      setPosts(undefined);
      setJobs(undefined);
      setMetrics(undefined);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setIntroFinished(true), 3000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api<Session>("/session", { signal: controller.signal }).then(enter).catch((error) => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) enter(null);
      else setStartupError(explain(error));
    });
    return () => controller.abort();
  }, [enter]);

  useEffect(() => {
    function checkHash() {
      const hash = window.location.hash.slice(1);
      const target = navigation.find((item) => item.id === hash)?.id ?? "overview";
      setScreen(target);
      setPage(1);
      setFilter("");
      setFlagged(false);
      setQuery("");
      setSearch("");
    }
    checkHash();
    window.addEventListener("popstate", checkHash);
    return () => window.removeEventListener("popstate", checkHash);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const signedIn = Boolean(session);
  useEffect(() => {
    if (!signedIn || screen === "create") return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const params = new URLSearchParams({ page: String(page) });
    if (filter) params.set("status", filter);
    if (search) params.set("q", search);
    if (flagged) params.set("flagged", "true");
    if (screen === "approval") params.set("review", "true");

    let timer: number | undefined;
    const request = async () => {
      try {
        if (screen === "jobs") {
          const data = await api<Page<JobItem>>("/jobs?" + params, options);
          if (controller.signal.aborted) return;
          setJobs(data);
          if (page > data.pages) setPage(data.pages);
        } else {
          const [data, counters] = await Promise.all([
            api<Page<Post>>("/posts?" + params, options),
            screen === "overview" ? api<OverviewData>("/overview?week=" + week, options) : Promise.resolve(undefined),
          ]);
          if (controller.signal.aborted) return;
          setPosts(data);
          if (counters) setMetrics(counters);
          if (page > data.pages) setPage(data.pages);
        }
        setTableError("");
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) enter(null);
        else setTableError(explain(error));
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(request, 2500);
      }
    };
    void request();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [signedIn, screen, filter, flagged, search, page, refreshKey, week, enter]);

  function navigate(target: Screen, status = "") {
    if (target !== screen) {
      window.history.pushState(null, "", "#" + target);
      setScreen(target);
      setPosts(undefined);
      setJobs(undefined);
    }
    setPage(1);
    setFilter(status);
    setFlagged(false);
    setQuery("");
    setSearch("");
    setMobileNav(false);
  }

  async function loadDemo() {
    setDemoBusy(true);
    setDemoError("");
    navigate("create");
    try {
      setBrief(await api<Brief>("/demo"));
      setToast("Fieldwork Coffee loaded");
    } catch (error) {
      setDemoError(explain(error));
    } finally {
      setDemoBusy(false);
    }
  }

  async function createDemoDrafts() {
    setDemoBusy(true);
    try {
      const demo = await api<Brief>("/demo");
      await api<Post[]>("/posts/generate", { method: "POST", data: demo });
      setBrief(demo);
      refresh();
      setToast("Two Fieldwork Coffee drafts added");
    } catch (error) {
      setToast(explain(error));
    } finally {
      setDemoBusy(false);
    }
  }

  async function setFailure(enabled: boolean) {
    setSettingsBusy(true);
    setSettingsError("");
    try {
      setSession(await api<Session>("/settings", { method: "PATCH", data: { simulateFailure: enabled } }));
      setToast(enabled ? "Mock API failures enabled" : "Mock API failures disabled");
    } catch (error) {
      setSettingsError(explain(error));
    } finally {
      setSettingsBusy(false);
    }
  }

  async function signOut() {
    try {
      await api("/auth/logout", { method: "POST" });
      enter(null);
      setBrief(emptyBrief);
      navigate("overview");
    } catch (error) {
      setToast(explain(error));
    }
  }

  if (!introFinished) return <LaunchScreen />;
  if (session === undefined) return <main className="loading-shell">
    <Brand />
    {startupError ? <><p role="alert">{startupError}</p><button className="button" onClick={() => window.location.reload()}>Try again</button></> : <LoaderCircle className="spin" size={20} aria-label="Loading workspace" />}
  </main>;
  if (!session) return <Login signIn={enter} />;

  const table = screen === "jobs" ? jobs : posts;
  const isFiltering = Boolean(filter || query || flagged);
  const allowed: PostStatus[] = screen === "jobs"
    ? ["QUEUED", "SCHEDULED", "PROCESSING", "PUBLISHED", "FAILED"]
    : screen === "approval" ? ["DRAFT", "PENDING_APPROVAL", "REJECTED"] : Object.keys(statuses) as PostStatus[];

  return <div className="workspace">
    <header className="topbar">
      <div className="top-brand"><button className="icon-button mobile-only" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={20} /></button>
        <Brand /><div className="organization"><strong>Rudra Omniverse</strong><span>Technical assignment</span></div>
      </div>
      <nav className="top-nav" aria-label="Primary navigation">{navigation.map(({ id, label }) => <a href={"#" + id} key={id}
        aria-current={screen === id ? "page" : undefined} onClick={(event) => { event.preventDefault(); navigate(id); }}>{label}</a>)}</nav>
      <div className="top-actions">
        <button className="mock-indicator" onClick={() => navigate("jobs")} title="View publishing settings"><i className={session.simulateFailure ? "warning-dot" : ""} /><span>{session.simulateFailure ? "Failures on" : "Mock publishing"}</span><ChevronDown size={12} /></button>
        <div className="account"><span className="avatar">{session.email.slice(0, 1).toUpperCase()}</span><span className="account-label"><strong>Evaluator</strong><span>{session.email}</span></span>
          <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}><LogOut size={16} /></button></div>
      </div>
    </header>
    {mobileNav && <button className="menu-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <aside className={"sidebar " + (mobileNav ? "sidebar-open" : "")}>
      <div className="sidebar-brand"><Brand /><button className="icon-button mobile-only" aria-label="Close navigation" onClick={() => setMobileNav(false)}><X size={18} /></button></div>
      <nav className="nav" aria-label="Workspace shortcuts">
        {navigation.map(({ id, label, Icon }) => <a href={"#" + id} key={id} aria-current={screen === id ? "page" : undefined}
          className={screen === id ? "active" : ""} aria-label={mobileNav ? label : "Shortcut to " + label} title={label}
          onClick={(event) => { event.preventDefault(); navigate(id); }}>
          <Icon size={17} /><span>{label}</span>{screen === id && <ChevronRight size={14} className="nav-arrow" />}
        </a>)}
      </nav>
    </aside>
    <div className="workspace-body">
      <main className="main-canvas">
        {screen === "create" ? <Composer brief={brief} setBrief={setBrief} provider={session.provider}
          loadDemo={() => void loadDemo()} demoBusy={demoBusy} demoError={demoError} onCreated={(items) => {
            navigate("approval");
            refresh();
            setSelected(items[0]?.id ?? "");
            setToast(items.length === 1 ? "Draft generated" : "Two platform drafts generated");
          }} /> : <>
          <div className="page-head">
            <div><h1>{titles[screen].title}</h1><p>{titles[screen].subtitle}</p></div>
            {screen !== "jobs" && <div className="page-actions">
              {screen === "overview" && <button className="button" onClick={() => void createDemoDrafts()} disabled={demoBusy}>{demoBusy ? <LoaderCircle className="spin" size={16} /> : <FolderInput size={16} />}{demoBusy ? "Generating demo…" : "Load demo data"}</button>}
              <button className="button primary" onClick={() => navigate("create")}><Plus size={17} />Create content</button>
            </div>}
          </div>

          <div className={screen === "overview" ? "dashboard-grid" : undefined}>
          {screen === "overview" && <>
            <section className="metrics" aria-label="Publishing metrics">
            {metricTiles.map(({ key, label, Icon, filter: status }) => <button className={"metric " + (key === "approved" ? "metric-hero" : "")} key={key}
              onClick={() => navigate(key === "failed" ? "jobs" : "overview", status)}>
              <span className="metric-head"><Icon size={16} /><span>{label}</span><ArrowDownRight size={14} className="metric-arrow" /></span>
              <strong className={key === "failed" && metrics?.failed ? "failed-count" : ""}>{metrics?.[key].toLocaleString() ?? "—"}</strong>
              {key === "approved" && <span className="scheduled-caption"><CalendarClock size={13} />{metrics?.scheduled ?? 0} scheduled</span>}
              {key === "total" && <span className="metric-caption">Across both platforms</span>}
              {key === "published" && <span className="metric-caption">Completed deliveries</span>}
              {key === "failed" && <span className="metric-caption">Jobs that exhausted retries</span>}
            </button>)}
            </section>
            <Volume data={metrics} week={week} selectWeek={setWeek} />
            <ReviewSpotlight post={metrics?.featured} open={setSelected} create={() => navigate("create")} loading={!metrics} />
          </>}

          {screen === "jobs" && <section className="panel worker-panel">
            <span className="tile-icon"><Terminal size={18} /></span>
            <div><h2>MockSocialPublisher</h2><p>Simulate an HTTP 503 to observe automatic retries.</p>{settingsError && <span className="inline-error" role="alert">{settingsError}</span>}</div>
            <button className="switch-control" role="switch" aria-label="Simulate API failure" aria-checked={session.simulateFailure}
              disabled={settingsBusy} onClick={() => void setFailure(!session.simulateFailure)}>
              <span>Simulate API failure</span><i className={"switch " + (session.simulateFailure ? "switch-on" : "")}><b /></i>
            </button>
          </section>}

          <section className="panel table-panel" aria-label={screen === "jobs" ? "Publishing jobs" : "Posts"}>
            <div className="table-bar">
              <div className="table-heading"><h2>{screen === "jobs" ? "Publishing jobs" : screen === "approval" ? "Awaiting review" : "Recent publishing activity"}</h2>{table && <span className="counter-pill">{table.total}</span>}</div>
              <div className="table-tools">
                <label className="search"><Search size={15} /><input aria-label={screen === "jobs" ? "Search jobs" : "Search posts"} type="search" placeholder={screen === "jobs" ? "Search jobs…" : "Search posts…"} value={query} maxLength={120}
                  onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
                {screen !== "jobs" && <button className={"button small " + (flagged ? "chip-active" : "")} aria-pressed={flagged} onClick={() => { setFlagged(!flagged); setPage(1); }}><CircleAlert size={14} />Flagged</button>}
                <label className="select-filter"><ListFilter size={15} /><select aria-label="Filter by status" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }}>
                  <option value="">All statuses</option>{allowed.map((status) => <option key={status} value={status}>{statuses[status]}</option>)}
                </select><ChevronDown size={13} /></label>
              </div>
            </div>

            {tableError && <p className="message error table-message" role="alert">{tableError}</p>}
            {table?.items.length ? screen === "jobs" && jobs
              ? <JobTable items={jobs.items} select={setSelected} />
              : posts && <PostTable items={posts.items} select={setSelected} />
              : <div className="empty">
                <span className="empty-icon">{!table ? <LoaderCircle className="spin" size={22} /> : isFiltering ? <Search size={22} /> : screen === "jobs" ? <Terminal size={22} /> : <Files size={22} />}</span>
                <h3>{!table ? "Loading workspace…" : isFiltering ? "No matching results" : screen === "jobs" ? "No publishing jobs yet" : screen === "approval" ? "Nothing to review" : "No posts yet"}</h3>
                {table && <p>{isFiltering ? "Try a different search or status." : screen === "jobs" ? "Jobs appear here after you queue an approved post." : "Generate a draft to start your publishing workflow."}</p>}
                {table && isFiltering && <button className="button small" onClick={() => navigate(screen)}>Clear filters</button>}
                {table && !isFiltering && screen !== "jobs" && <button className="button small" onClick={() => navigate("create")}>Create your first post <ArrowRight size={14} /></button>}
              </div>}

            {!!table && <footer className="table-footer"><span><i />Live updates</span><div className="pager"><button aria-label="Previous page" className="icon-button" disabled={page <= 1} onClick={() => setPage(page - 1)}><ArrowLeft size={15} /></button>
              <span className="mono">Page {page} of {table.pages}</span><button aria-label="Next page" className="icon-button" disabled={page >= table.pages} onClick={() => setPage(page + 1)}><ArrowRight size={15} /></button></div></footer>}
          </section>
          </div>
        </>}
        <footer className="workspace-credit"><Credit /></footer>
      </main>
    </div>
    <Inspector postId={selected} close={() => setSelected("")} refresh={refresh} onChange={setToast} />
    {toast && <div className="toast" role="status"><span>{toast}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setToast("")}><X size={16} /></button></div>}
  </div>;
}

function PostTable({ items, select }: { items: Post[]; select: (id: string) => void }) {
  return <div className="table-overflow"><table>
    <thead><tr><th>Post</th><th>Platform</th><th>Status</th><th>Claim check</th><th>Updated</th><th><span className="sr-only">Open</span></th></tr></thead>
    <tbody>{items.map((post) => <tr key={post.id} onClick={() => select(post.id)}>
      <td><button className="row-title" onClick={(event) => { event.stopPropagation(); select(post.id); }}>{post.topic}</button><span className="row-meta">{post.business.name}</span></td>
      <td><PlatformMark platform={post.platform} /></td><td><Status value={post.status} /></td>
      <td><Verification report={post.validation} /></td><td className="mono date-cell">{dateLabel(post.updatedAt)}</td>
      <td className="row-arrow"><ChevronRight size={16} /></td>
    </tr>)}</tbody>
  </table></div>;
}

function JobTable({ items, select }: { items: JobItem[]; select: (id: string) => void }) {
  return <div className="table-overflow"><table>
    <thead><tr><th>Job</th><th>Platform</th><th>Status</th><th>Attempts</th><th>Scheduled time</th><th><span className="sr-only">Open</span></th></tr></thead>
    <tbody>{items.map((job) => <tr key={job.id} onClick={() => select(job.post.id)}>
      <td><button className="row-title" onClick={(event) => { event.stopPropagation(); select(job.post.id); }}>{job.post.topic}</button><span className="row-meta mono" title={job.idempotencyKey}>{job.idempotencyKey}</span></td>
      <td><PlatformMark platform={job.post.platform} /></td><td><Status value={job.status} /></td>
      <td className="mono date-cell">{job.attempts} / {job.attemptLimit}</td><td className="mono date-cell">{job.scheduledAt ? dateLabel(job.scheduledAt) : "Immediate"}</td>
      <td className="row-arrow"><ChevronRight size={16} /></td>
    </tr>)}</tbody>
  </table></div>;
}
