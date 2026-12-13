"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  ArrowDownRight, ArrowLeft, ArrowRight, CalendarClock, ChevronDown, ChevronRight, CircleAlert, CircleCheck,
  Files, KeyRound, ListFilter, LoaderCircle, LogOut, Search, CircleHelp, ShieldCheck, Terminal, X,
} from "lucide-react";
import type { Brief, JobItem, OverviewData, Page, Post, PostStatus, Session } from "@social/contracts";
import { ApiSettings } from "./api-settings";
import { api, ApiError, explain } from "./api";
import { Composer, emptyBrief } from "./composer";
import { LaunchScreen, Volume, type Week } from "./dashboard";
import { GuideTour, guideSteps } from "./guide";
import { Inspector } from "./inspector";
import { Login } from "./login";
import { PublishingWorkflow, SimulationSwitch, type Simulation } from "./publishing-workflow";
import { Brand, Credit, PlatformMark, Status, Verification, dateLabel, statuses } from "./ui";

const navigation = [
  { id: "overview", label: "Overview" },
  { id: "create", label: "Content Studio" },
  { id: "approval", label: "Approval Queue" },
  { id: "jobs", label: "Job Logs" },
] as const;

type Screen = typeof navigation[number]["id"];
type GuideOrigin = { screen: Screen; filter: string; flagged: boolean; query: string; search: string; page: number; scroll: number };
const metricTiles = [
  { key: "approved", label: "Approved & ready", Icon: ShieldCheck, filter: "APPROVED" },
  { key: "total", label: "Total posts", Icon: Files, filter: "" },
  { key: "published", label: "Published", Icon: CircleCheck, filter: "PUBLISHED" },
  { key: "failed", label: "Failed jobs", Icon: CircleAlert, filter: "FAILED" },
] as const;
const titles = {
  overview: { title: "Overview", subtitle: "Create, approve, and publish a test post in one place." },
  approval: { title: "Approval queue", subtitle: "Review copy and claims before approving a post for publishing." },
  jobs: { title: "Job logs", subtitle: "Monitor scheduled posts, publishing attempts, and failures." },
};

export function Workspace() {
  const [session, setSession] = useState<Session | null>();
  const [startupError, setStartupError] = useState("");
  const [introFinished, setIntroFinished] = useState(false);
  const [screen, setScreen] = useState<Screen>("overview");
  const [inlineComposer, setInlineComposer] = useState(false);
  const [apiSettingsOpen, setApiSettingsOpen] = useState(false);
  const [brief, setBrief] = useState<Brief>(emptyBrief);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState("");
  const [selected, setSelected] = useState("");
  const [activePostId, setActivePostId] = useState("");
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
  const [guideIndex, setGuideIndex] = useState<number | null>(null);
  const guideOrigin = useRef<GuideOrigin | null>(null);
  const guideButton = useRef<HTMLButtonElement>(null);
  const toolsMenu = useRef<HTMLDetailsElement>(null);
  const reducedMotion = useReducedMotion();
  const guiding = guideIndex !== null;

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);
  const enter = useCallback((value: Session | null) => {
    setSession(value);
    if (!value) {
      setSelected("");
      setActivePostId("");
      setInlineComposer(false);
      setGuideIndex(null);
      guideOrigin.current = null;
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
      setGuideIndex(null);
      guideOrigin.current = null;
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

  function refreshSession() {
    void api<Session>("/session").then(enter).catch((error) => setToast(explain(error)));
  }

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

  function navigate(target: Screen, status = "", recordHistory = true) {
    if (toolsMenu.current) toolsMenu.current.open = false;
    if (target !== screen) {
      if (recordHistory) {
        window.history.pushState(null, "", "#" + target);
        window.scrollTo({ top: 0, behavior: "instant" });
      }
      setScreen(target);
      setPosts(undefined);
      setJobs(undefined);
    }
    setPage(1);
    setFilter(status);
    setFlagged(false);
    setQuery("");
    setSearch("");
  }

  function goToGuideStep(index: number) {
    if (guideSteps[index].screen !== screen) navigate(guideSteps[index].screen, "", false);
    setGuideIndex(index);
  }

  function openGuide() {
    guideOrigin.current = { screen, filter, flagged, query, search, page, scroll: window.scrollY };
    goToGuideStep(0);
  }

  function closeGuide() {
    const origin = guideOrigin.current;
    guideOrigin.current = null;
    setGuideIndex(null);
    if (origin) {
      navigate(origin.screen, origin.filter, false);
      setFlagged(origin.flagged);
      setQuery(origin.query);
      setSearch(origin.search);
      setPage(origin.page);
    }
    window.requestAnimationFrame(() => {
      if (origin) window.scrollTo({ top: origin.scroll, behavior: "instant" });
      guideButton.current?.focus({ preventScroll: true });
    });
  }

  async function loadDemo() {
    setDemoBusy(true);
    setDemoError("");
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
      const items = await api<Post[]>("/posts/generate", { method: "POST", data: demo });
      onCreated(items);
    } catch (error) {
      setToast(explain(error));
    } finally {
      setDemoBusy(false);
    }
  }

  function openPost(postId: string) {
    setActivePostId(postId);
    setSelected(postId);
  }

  function onCreated(items: Post[]) {
    setInlineComposer(false);
    if (screen !== "overview") navigate("overview");
    if (items[0]) openPost(items[0].id);
    refresh();
    setToast(items.length === 1 ? "Draft ready to review" : "Two drafts ready to review");
  }

  function toggleComposer() {
    setInlineComposer(!inlineComposer);
    if (!inlineComposer) window.requestAnimationFrame(() => {
      document.getElementById("quick-composer")?.scrollIntoView({ block: "start", behavior: reducedMotion ? "instant" : "smooth" });
    });
  }

  async function setFailure(enabled: boolean, announce = true) {
    setSettingsBusy(true);
    setSettingsError("");
    try {
      setSession(await api<Session>("/settings", { method: "PATCH", data: { simulateFailure: enabled } }));
      if (announce) setToast(enabled ? "Mock API failures enabled" : "Mock API failures disabled");
      return true;
    } catch (error) {
      setSettingsError(explain(error));
      return false;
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
  const activePost = posts?.items.find((post) => post.id === activePostId) ?? posts?.items[0] ?? metrics?.featured ?? null;
  const simulation: Simulation = { enabled: session.simulateFailure, busy: settingsBusy, error: settingsError, change: setFailure };
  const isFiltering = Boolean(filter || query || flagged);
  const allowed: PostStatus[] = screen === "jobs"
    ? ["QUEUED", "SCHEDULED", "PROCESSING", "PUBLISHED", "FAILED"]
    : screen === "approval" ? ["DRAFT", "PENDING_APPROVAL", "REJECTED"] : Object.keys(statuses) as PostStatus[];

  return <MotionConfig reducedMotion="user">
  <div className="workspace" inert={guiding || undefined}>
    <header className="topbar">
      <div className="top-brand"><Brand /><div className="organization"><strong>Rudra Omniverse</strong><span>Technical assignment</span></div></div>
      <nav className="top-nav" aria-label="Primary navigation">
        <a className="overview-link" href="#overview" aria-current={screen === "overview" ? "page" : undefined}
          onClick={(event) => { event.preventDefault(); navigate("overview"); }}>
          {screen === "overview" && <motion.span className="nav-active-fill" aria-hidden="true" layoutId="active-workspace-nav" />}
          Overview
        </a>
        <details className="tools-menu" ref={toolsMenu}>
          <summary>{screen === "overview" ? "Tools" : navigation.find(({ id }) => id === screen)?.label}<ChevronDown size={13} /></summary>
          <div className="panel tools-menu-links">{navigation.map(({ id, label }) => <a href={"#" + id} key={id} aria-current={screen === id ? "page" : undefined}
            onClick={(event) => { event.preventDefault(); navigate(id); }}>{label}</a>)}</div>
        </details>
      </nav>
      <div className="top-actions">
        <button className="button small api-button" type="button" data-guide-target="api-settings" aria-label="API settings" aria-haspopup="dialog" onClick={() => setApiSettingsOpen(true)}><KeyRound size={15} /><span>API settings</span></button>
        <button className="button small guide-button" type="button" aria-label="Guide" aria-haspopup="dialog" ref={guideButton} onClick={openGuide}>
          <CircleHelp size={16} /><span>Guide</span>
        </button>

        <div className="account"><span className="avatar">{session.email.slice(0, 1).toUpperCase()}</span><span className="account-label"><strong>Evaluator</strong><span>{session.email}</span></span>
          <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}><LogOut size={16} /></button></div>
      </div>
    </header>
    <div className="workspace-body">
      <main className="main-canvas">
        <motion.div className="page-view" key={screen} initial={guiding ? false : { opacity: 0, y: 7 }}
          animate={{ opacity: 1, y: 0 }} transition={{ duration: reducedMotion ? 0 : 0.24, ease: "easeOut" }}>
        {screen === "create" ? <Composer brief={brief} setBrief={setBrief} provider={session.provider}
          loadDemo={() => void loadDemo()} demoBusy={demoBusy} demoError={demoError} onCreated={onCreated} /> : <>
          <div className="page-head">
            <div><h1>{titles[screen].title}</h1><p>{titles[screen].subtitle}</p></div>
          </div>
          {screen === "overview" && <>
            <PublishingWorkflow post={activePost} simulation={simulation} live={session.deliveryMode === "LIVE"} demoBusy={demoBusy} creating={inlineComposer}
              loadDemo={() => void createDemoDrafts()} toggleComposer={toggleComposer} open={openPost} />
            {inlineComposer && <div id="quick-composer" className="quick-composer"><Composer embedded brief={brief} setBrief={setBrief} provider={session.provider}
              loadDemo={() => void loadDemo()} demoBusy={demoBusy} demoError={demoError} onCreated={onCreated} /></div>}
          </>}

          {screen === "jobs" && <section className="panel worker-panel">
            <span className="tile-icon"><Terminal size={18} /></span>
            <div><h2>Mock publisher</h2><p>Simulate an HTTP 503 to observe automatic retries.</p>{settingsError && <span className="inline-error" role="alert">{settingsError}</span>}</div>
            <SimulationSwitch simulation={simulation} />
          </section>}

          <section className="panel table-panel" aria-label={screen === "jobs" ? "Publishing jobs" : "Posts"}>
            <div className="table-bar">
              <div className="table-heading"><h2>{screen === "jobs" ? "Publishing jobs" : screen === "approval" ? "Awaiting review" : "Your posts"}</h2>{table && <span className="counter-pill">{table.total}</span>}</div>
              <div className="table-tools">
                <label className="search"><Search size={15} /><input aria-label={screen === "jobs" ? "Search jobs" : "Search posts"} type="search" placeholder={screen === "jobs" ? "Search jobs…" : "Search posts…"} value={query} maxLength={120}
                  onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
                {screen === "approval" && <button className={"button small " + (flagged ? "chip-active" : "")} aria-pressed={flagged} onClick={() => { setFlagged(!flagged); setPage(1); }}><CircleAlert size={14} />Flagged</button>}
                <label className="select-filter"><ListFilter size={15} /><select aria-label="Filter by status" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }}>
                  <option value="">All statuses</option>{allowed.map((status) => <option key={status} value={status}>{statuses[status]}</option>)}
                </select><ChevronDown size={13} /></label>
              </div>
            </div>

            {tableError && <p className="message error table-message" role="alert">{tableError}</p>}
            {table?.items.length ? screen === "jobs" && jobs
              ? <JobTable items={jobs.items} select={openPost} />
              : posts && <PostTable items={posts.items} select={openPost} />
              : <div className="empty">
                <span className="empty-icon">{!table ? <LoaderCircle className="spin" size={22} /> : isFiltering ? <Search size={22} /> : screen === "jobs" ? <Terminal size={22} /> : <Files size={22} />}</span>
                <h3>{!table ? "Loading workspace…" : isFiltering ? "No matching results" : screen === "jobs" ? "No publishing jobs yet" : screen === "approval" ? "Nothing to review" : "No posts yet"}</h3>
                {table && <p>{isFiltering ? "Try a different search or status." : screen === "jobs" ? "Jobs appear here after you queue an approved post." : "Generate a draft to start your publishing workflow."}</p>}
                {table && isFiltering && <button className="button small" onClick={() => navigate(screen)}>Clear filters</button>}
              </div>}

            {!!table && <footer className="table-footer"><span><i />Live updates</span><div className="pager"><button aria-label="Previous page" className="icon-button" disabled={page <= 1} onClick={() => setPage(page - 1)}><ArrowLeft size={15} /></button>
              <span className="mono">Page {page} of {table.pages}</span><button aria-label="Next page" className="icon-button" disabled={page >= table.pages} onClick={() => setPage(page + 1)}><ArrowRight size={15} /></button></div></footer>}
          </section>

          {screen === "overview" && <details className="panel reports">
            <summary>Publishing analytics<ChevronDown size={15} /></summary>
            <div className="reports-content"><section className="metrics" aria-label="Publishing metrics">
            {metricTiles.map(({ key, label, Icon, filter: status }) => <button className={"metric " + (key === "approved" ? "metric-hero" : "")} key={key}
              onClick={() => navigate(key === "failed" ? "jobs" : "overview", status)}>
              <span className="metric-head"><Icon size={16} /><span>{label}</span><ArrowDownRight size={14} className="metric-arrow" /></span>
              <motion.strong key={metrics?.[key] ?? "loading"} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.2 }} className={key === "failed" && metrics?.failed ? "failed-count" : ""}>
                {metrics?.[key].toLocaleString() ?? "—"}
              </motion.strong>
              {key === "approved" && <span className="scheduled-caption"><CalendarClock size={13} />{metrics?.scheduled ?? 0} scheduled</span>}
              {key === "total" && <span className="metric-caption">Across both platforms</span>}
              {key === "published" && <span className="metric-caption">Completed deliveries</span>}
              {key === "failed" && <span className="metric-caption">Jobs that exhausted retries</span>}
            </button>)}
            </section>
            <Volume data={metrics} week={week} selectWeek={setWeek} />
            </div>
          </details>}
        </>}
        <footer className="workspace-credit"><Credit /></footer>
        </motion.div>
      </main>
    </div>
    <Inspector postId={selected} close={() => setSelected("")} refresh={refresh} onChange={setToast} simulation={simulation} live={session.deliveryMode === "LIVE"} refreshSession={refreshSession} />
    <AnimatePresence>{toast && <motion.div key={toast} className="toast" role="status" initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: reducedMotion ? 0 : 0.18 }}>
      <span>{toast}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setToast("")}><X size={16} /></button>
    </motion.div>}</AnimatePresence>
  </div>
  {apiSettingsOpen && <ApiSettings onClose={() => setApiSettingsOpen(false)} onChanged={refreshSession} />}
  {guideIndex !== null && <GuideTour index={guideIndex} goTo={goToGuideStep} onClose={closeGuide} />}
  </MotionConfig>;
}

function PostTable({ items, select }: { items: Post[]; select: (id: string) => void }) {
  return <div className="table-overflow"><table>
    <thead><tr><th>Post</th><th>Platform</th><th>Status</th><th>Claim check</th><th>Updated</th><th><span className="sr-only">Open</span></th></tr></thead>
    <tbody>{items.map((post, index) => <tr key={post.id} onClick={() => select(post.id)}>
      <td><button className="row-title" data-guide-target={index === 0 ? "review-post" : undefined} onClick={(event) => { event.stopPropagation(); select(post.id); }}>{post.topic}</button><span className="row-meta">{post.business.name}</span></td>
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
