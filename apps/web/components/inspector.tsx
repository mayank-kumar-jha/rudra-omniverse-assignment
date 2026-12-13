import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight, CalendarClock, Check, Clipboard, Clock3, FilePenLine, LoaderCircle, RefreshCw, Send, X,
} from "lucide-react";
import type { Copy, PostDetail } from "@social/contracts";
import { api, explain } from "./api";
import { PlatformMark, Status, Verification, dateLabel } from "./ui";

type Mode = "view" | "edit" | "reject" | "schedule" | "regenerate";
type InspectorProps = { postId: string; close: () => void; refresh: () => void; onChange: (message: string) => void };

const auditNames: Record<string, string> = {
  CREATED: "Created", AI_GENERATED: "Content generated", EDITED: "Edited by user", REGENERATED: "Content regenerated",
  SUBMITTED: "Submitted for review", APPROVED: "Approved", REJECTED: "Rejected", QUEUED: "Queued", SCHEDULED: "Scheduled",
  PROCESSING: "Processing", ATTEMPT_FAILED: "Attempt failed", FAILED: "Publishing failed",
  RETRY_REQUESTED: "Retry requested", PUBLISHED: "Published",
};

export function Inspector(props: InspectorProps) {
  return <AnimatePresence>{props.postId && <Drawer key={props.postId} {...props} />}</AnimatePresence>;
}

function Drawer({ postId, close, refresh, onChange }: InspectorProps) {
  const [post, setPost] = useState<PostDetail>();
  const [mode, setMode] = useState<Mode>("view");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copy, setCopy] = useState<Copy>({ caption: "", hashtags: [], cta: "" });
  const [tags, setTags] = useState("");
  const [instruction, setInstruction] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState("");
  const [editVersion, setEditVersion] = useState(0);
  const [reload, setReload] = useState(0);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const reduceMotion = useReducedMotion();
  const closeLatest = useRef(close);
  closeLatest.current = close;

  const acceptPost = useCallback((data: PostDetail) => {
    setPost((previous) => !previous || data.updatedAt >= previous.updatedAt ? data : previous);
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    let timer: number | undefined;
    const read = async () => {
      try {
        const data = await api<PostDetail>("/posts/" + postId, { signal: abort.signal });
        if (!abort.signal.aborted) acceptPost(data);
      } catch (reason) {
        if (!abort.signal.aborted) setError(explain(reason));
      } finally {
        if (!abort.signal.aborted) timer = window.setTimeout(read, 1800);
      }
    };
    void read();
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [postId, reload, acceptPost]);

  useEffect(() => {
    const oldActive = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeLatest.current();
      } else if (event.key === "Tab") {
        const elements = [...(panelRef.current?.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, a[href]",
        ) ?? [])];
        const first = elements[0];
        const last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", keydown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", keydown);
      if (oldActive instanceof HTMLElement) oldActive.focus();
    };
  }, []);

  function start(action: Mode) {
    if (!post) return;
    if (action === "edit") {
      setCopy({ caption: post.caption, hashtags: post.hashtags, cta: post.cta });
      setTags(post.hashtags.join(" "));
    }
    if (action === "reject") setNote("");
    if (action === "regenerate") setInstruction("");
    if (action === "schedule") setWhen("");
    setEditVersion(post.version);
    setError("");
    setMode(action);
  }

  async function run(suffix: string, message: string, data: unknown, method: "POST" | "PATCH" = "POST") {
    setBusy(true);
    setError("");
    try {
      await api("/posts/" + postId + suffix, { method, data });
      setMode("view");
      setReload((value) => value + 1);
      refresh();
      onChange(message);
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === "edit") {
      const hashtags = tags.split(/[\s,]+/).filter(Boolean).map((tag) => tag.startsWith("#") ? tag : "#" + tag);
      void run("", "Post saved and checked", { ...copy, hashtags, version: editVersion }, "PATCH");
    }
    if (mode === "reject") void run("/approval", "Post rejected", { action: "reject", version: editVersion, note: note.trim() || undefined });
    if (mode === "regenerate") void run("/regenerate", "Draft regenerated", { instruction, version: editVersion });
    if (mode === "schedule") {
      const time = new Date(when);
      if (!Number.isFinite(time.getTime()) || time.getTime() <= Date.now()) {
        setError("Choose a scheduled time in the future.");
        return;
      }
      void run("/publish", "Post scheduled", { scheduledAt: time.toISOString(), version: editVersion });
    }
  }

  async function copyPost() {
    if (!post) return;
    setError("");
    try {
      await navigator.clipboard.writeText([post.caption, post.cta, post.hashtags.join(" ")].filter(Boolean).join("\n\n"));
      onChange("Post copied to clipboard");
    } catch {
      setError("Clipboard access is unavailable in this browser.");
    }
  }

  const status = post?.status;
  const editable = status === "DRAFT" || status === "PENDING_APPROVAL" || status === "APPROVED" || status === "REJECTED";
  const forms = { edit: "Save and recheck", reject: "Reject post", schedule: "Schedule post", regenerate: "Regenerate draft" } as const;

  return <div className="inspector-layer">
    <motion.div className="inspector-backdrop" aria-hidden="true" onClick={close}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0 : 0.16 }} />
    <motion.aside className="inspector" role="dialog" aria-modal="true" aria-labelledby="inspector-title" ref={panelRef}
      initial={{ x: reduceMotion ? 0 : "100%" }} animate={{ x: 0 }} exit={{ x: reduceMotion ? 0 : "100%" }}
      transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.65, 0.35, 1] }}>
      <header className="inspector-header"><div><p>Post inspector</p><h2 id="inspector-title">{post?.topic ?? "Loading post…"}</h2></div>
        <button type="button" className="icon-button" aria-label="Close inspector" onClick={close} ref={closeRef}><X size={20} /></button></header>
      <div className="inspector-main">
        {error && <p className="message error" role="alert">{error}</p>}
        {!post && !error && <LoaderCircle size={21} className="spin" aria-label="Loading post" />}
        {post && <>
          <div className="inspector-meta"><PlatformMark platform={post.platform} /><Status value={post.status} /></div>
          {mode !== "view" && <form onSubmit={submit} className="panel inline-form">
            {mode === "edit" && <>
              <h3>Edit post</h3>
              <label><span className="field-head">Caption <span className="mono counter">{copy.caption.length} / 1800</span></span>
                <textarea value={copy.caption} onChange={(event) => setCopy({ ...copy, caption: event.target.value })} rows={5} required maxLength={1800} autoFocus /></label>
              <label>Hashtags<input value={tags} onChange={(event) => setTags(event.target.value)} maxLength={552} placeholder="Separate up to 12 tags with spaces" /></label>
              <label><span className="field-head">Call to action <span className="mono counter">{copy.cta.length} / 120</span></span>
                <input value={copy.cta} onChange={(event) => setCopy({ ...copy, cta: event.target.value })} required maxLength={120} /></label>
              {post.status === "APPROVED" && <p>Saving changes returns this post to draft for a new approval.</p>}
            </>}
            {mode === "reject" && <><h3>Reject post</h3><label>Rejection note (optional)<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} autoFocus /></label></>}
            {mode === "schedule" && <><h3>Schedule publishing</h3><label>Local date and time<input required type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} autoFocus /></label><p>Time zone · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p></>}
            {mode === "regenerate" && <>
              <h3>Regenerate draft</h3>
              <div className="quick-actions">{["Make it punchier", "Fix flagged claims"].map((suggestion) => <button type="button" className="button small" key={suggestion} onClick={() => setInstruction(suggestion)}>{suggestion}</button>)}</div>
              <label>Direction<textarea value={instruction} onChange={(event) => setInstruction(event.target.value)} required maxLength={400} rows={3} autoFocus /></label>
            </>}
            <div className="quick-actions"><button className="button primary" disabled={busy}>{busy && <LoaderCircle className="spin" size={15} />}{forms[mode]}</button>
              <button type="button" className="button" disabled={busy} onClick={() => { setMode("view"); setError(""); }}>Cancel</button></div>
          </form>}

          <section className="drawer-section">
            <div className="section-head"><h3>Post preview</h3><button className="button small" onClick={() => void copyPost()}><Clipboard size={14} /> Copy post</button></div>
            <div className="panel preview-card"><div className="preview-brand"><span className="avatar">{post.business.name[0]}</span><div><strong>{post.business.name}</strong><span>{post.tone} tone</span></div></div>
              <p className="caption">{post.caption}</p>{post.hashtags.length > 0 && <p className="hashtags">{post.hashtags.join(" ")}</p>}
              <div className="preview-cta"><ArrowRight size={15} />{post.cta}</div></div>
          </section>
          <section className="drawer-section">
            <div className="section-head"><h3>AI claim validation</h3><Verification report={post.validation} /></div>
            {post.validation.findings.length ? <ul className="findings">{post.validation.findings.map(({ claim, reason }) => <li key={claim}><strong>{claim}</strong><p>{reason}</p></li>)}</ul>
              : <p className="supporting">All factual claims passed the check against the business description.</p>}
            <details className="details"><summary>View business description</summary><p>{post.business.description}</p></details>
          </section>
          {post.job && <section className="drawer-section">
            <div className="section-head"><h3>BullMQ job</h3><Status value={post.job.status} /></div>
            <dl className="job-details">
              <dt>Job ID</dt><dd className="mono">{post.job.idempotencyKey}</dd>
              <dt>Idempotency key</dt><dd className="mono">{post.job.idempotencyKey}</dd>
              <dt>Attempt count</dt><dd className="mono">{post.job.attempts} / {post.job.attemptLimit}</dd>
              <dt>Scheduled time</dt><dd>{post.job.scheduledAt ? dateLabel(post.job.scheduledAt) : "Immediate"}</dd>
              {post.job.externalId && <><dt>External post ID</dt><dd className="mono">{post.job.externalId}</dd></>}
            </dl>
            {post.job.errorStack && <details className="details error-details" open={post.job.status === "FAILED"}><summary>Last error stack trace</summary><pre>{post.job.errorStack}</pre></details>}
            {post.job.status === "FAILED" && <button className="button" disabled={busy || post.job.retryRequested}
              onClick={() => void run("/retry", "Retry requested", {})}><RefreshCw size={15} />{post.job.retryRequested ? "Retry requested" : "Retry now"}</button>}
          </section>}
          <section className="drawer-section">
            <div className="section-head"><h3>Approval & audit history</h3><Clock3 size={16} /></div>
            <ol className="timeline">{post.audits.map((audit) => <li key={audit.id}><i /><div><strong>{auditNames[audit.action] ?? audit.action}</strong>
              <span>{audit.actor} · {dateLabel(audit.createdAt)}</span>{audit.note && <p>{audit.note}</p>}</div></li>)}</ol>
          </section>
        </>}
      </div>
      {post && editable && mode === "view" && <footer className="inspector-footer">
        <button type="button" className="button small" disabled={busy} onClick={() => start("edit")}><FilePenLine size={15} />Edit</button>
        <button type="button" className="button small" disabled={busy} onClick={() => start("regenerate")}><RefreshCw size={15} />Regenerate</button>
        {post.status !== "REJECTED" && <button type="button" className="button small" disabled={busy} onClick={() => start("reject")}>Reject</button>}
        {post.status === "APPROVED" ? <>
          <button type="button" className="button small" disabled={busy} onClick={() => start("schedule")}><CalendarClock size={15} />Schedule</button>
          <button type="button" className="button primary small" disabled={busy} onClick={() => void run("/publish", "Post queued", { version: post.version })}><Send size={15} />Publish now</button>
        </> : <>
          {post.status !== "PENDING_APPROVAL" && <button type="button" className="button small" disabled={busy} onClick={() => void run("/approval", "Submitted for review", { action: "submit", version: post.version })}>Submit</button>}
          <button type="button" className="button primary small" disabled={busy}
            onClick={() => void run("/approval", "Post approved", { action: "approve", version: post.version })}><Check size={15} />Approve</button>
        </>}
      </footer>}
    </motion.aside>
  </div>;
}
