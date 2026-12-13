import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight, CalendarClock, Check, ChevronDown, Clipboard, FilePenLine, ImagePlus, LoaderCircle, RefreshCw, Send, X,
} from "lucide-react";
import type { Copy, PostDetail } from "@social/contracts";
import { api, explain } from "./api";
import { TestOptions, type Simulation } from "./publishing-workflow";
import { PlatformMark, Status, Verification, dateLabel } from "./ui";

type Mode = "view" | "edit" | "reject" | "schedule" | "regenerate";
type InspectorProps = { postId: string; close: () => void; refresh: () => void; onChange: (message: string) => void; simulation: Simulation; live: boolean; refreshSession: () => void };

const auditNames: Record<string, string> = {
  CREATED: "Created", AI_GENERATED: "Content generated", EDITED: "Edited by user", REGENERATED: "Content regenerated",
  SUBMITTED: "Submitted for review", APPROVED: "Approved", REJECTED: "Rejected", QUEUED: "Queued", SCHEDULED: "Scheduled",
  PROCESSING: "Processing", ATTEMPT_FAILED: "Attempt failed", FAILED: "Publishing failed",
  RETRY_REQUESTED: "Retry requested", PUBLISHED: "Published",
};

export function Inspector(props: InspectorProps) {
  return <AnimatePresence>{props.postId && <Drawer key={props.postId} {...props} />}</AnimatePresence>;
}

function Drawer({ postId, close, refresh, onChange, simulation, live, refreshSession }: InspectorProps) {
  const [post, setPost] = useState<PostDetail>();
  const [mode, setMode] = useState<Mode>("view");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copy, setCopy] = useState<Copy>({ caption: "", hashtags: [], cta: "" });
  const [tags, setTags] = useState("");
  const [instruction, setInstruction] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState("");
  const [confirmLive, setConfirmLive] = useState(false);
  const [editVersion, setEditVersion] = useState(0);
  const [reload, setReload] = useState(0);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLDetailsElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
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
    if (moreRef.current) moreRef.current.open = false;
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

  async function run(suffix: string, message: string, data: unknown, method: "POST" | "PATCH" | "PUT" | "DELETE" = "POST") {
    if (moreRef.current) moreRef.current.open = false;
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

  async function retry() {
    await run("/retry", "Retry requested", {
      disableSimulation: !jobIsLive && simulation.enabled, confirmLive: jobIsLive ? confirmLive : undefined,
    });
    refreshSession();
  }

  async function attachPhoto(file: Blob) {
    if (!post) return;
    if (file.size > 3 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPEG, PNG, or WebP image no larger than 3 MB.");
      return;
    }
    await run("/photo?version=" + post.version, "Photo saved", file, "PUT");
  }

  async function useSamplePhoto() {
    try {
      setBusy(true);
      const response = await fetch("/fieldwork-coffee.jpg");
      if (!response.ok) throw new Error("Could not load the sample photo.");
      await attachPhoto(await response.blob());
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
      void run("/publish", "Post scheduled", { scheduledAt: time.toISOString(), version: editVersion, confirmLive: live ? confirmLive : undefined });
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
  const job = post?.job;
  const jobIsLive = job?.deliveryMode === "LIVE";
  const uncertainDelivery = jobIsLive && Boolean(job?.submissionStartedAt) && job?.status === "FAILED";
  const consentRequired = job ? jobIsLive && job.status === "FAILED" && !uncertainDelivery : live && post?.status === "APPROVED";
  const simulated = job?.errorStack?.includes("MockSocialPublisher: simulated ");
  const delivery = job?.retryRequested ? "Retry requested. This panel updates as the job runs."
    : job?.status === "FAILED" && simulated
      ? `Failure simulation returned HTTP 503. All ${job.attempts} attempts failed.`
    : uncertainDelivery ? "Meta did not confirm delivery. Check the connected account before posting again."
    : job?.status === "FAILED" ? "Publishing failed. You can retry this job or review its technical details."
    : job?.status === "PUBLISHED" ? (jobIsLive ? "Meta confirmed delivery to the connected account." : "The mock publisher completed delivery.")
    : job?.status === "SCHEDULED" ? "Scheduled for " + dateLabel(job.scheduledAt) + "."
    : job?.status === "PROCESSING" ? "Delivery is in progress."
    : "Queued for delivery. This panel updates as the job runs.";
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
          {consentRequired && <label className="live-clause consent-check"><input type="checkbox" checked={confirmLive} onChange={(event) => setConfirmLive(event.target.checked)} />I confirm this will publish to the connected Meta account.</label>}
          {job && <section className={"panel delivery-card " + (job.status === "FAILED" ? "delivery-failed" : "")} aria-label="Publishing status">
            <h3>Publishing status</h3><p aria-live="polite">{delivery}</p>
            {job.status === "FAILED" && !uncertainDelivery && <button type="button" className="button primary small" disabled={busy || simulation.busy || job.retryRequested || (jobIsLive && (!live || !confirmLive))}
              onClick={() => void retry()}>{busy ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}
              {job.retryRequested ? "Retry requested" : jobIsLive ? "Retry live delivery" : simulation.enabled ? "Turn off simulation & retry" : "Retry now"}
            </button>}
          </section>}
          {mode === "view" && !job && <p className="supporting inspector-next">{post.status === "APPROVED" ? "Choose Publish now or Schedule below." : "Review the copy and claim check, then approve it to unlock publishing."}</p>}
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
              {post.image && <Image className="post-photo" src={"/api/posts/" + post.id + "/photo?v=" + post.image.sha256}
                alt={"Photo for " + post.topic} width={post.image.width} height={post.image.height} sizes="(max-width: 550px) 100vw, 500px" unoptimized />}
              <p className="caption">{post.caption}</p>{post.hashtags.length > 0 && <p className="hashtags">{post.hashtags.join(" ")}</p>}
              <div className="preview-cta"><ArrowRight size={15} />{post.cta}</div></div>
          </section>
          {editable && mode === "view" && <div className="photo-controls">
            <input ref={photoRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void attachPhoto(file);
              event.target.value = "";
            }} />
            <button type="button" className="button small" disabled={busy} onClick={() => photoRef.current?.click()}><ImagePlus size={15} />{post.image ? "Replace photo" : "Add photo"}</button>
            {!post.image && !live && <button type="button" className="button small" disabled={busy} onClick={() => void useSamplePhoto()}>Use sample photo</button>}
            {post.image && <button type="button" className="button small" disabled={busy} onClick={() => void run("/photo?version=" + post.version, "Photo removed", undefined, "DELETE")}>Remove photo</button>}
          </div>}
          <section className="drawer-section">
            <div className="section-head"><h3>AI claim validation</h3><Verification report={post.validation} /></div>
            {post.validation.findings.length ? <ul className="findings">{post.validation.findings.map(({ claim, reason }) => <li key={claim}><strong>{claim}</strong><p>{reason}</p></li>)}</ul>
              : <p className="supporting">All factual claims in the post copy passed the check against the business description.</p>}
            <details className="details"><summary>View business description</summary><p>{post.business.description}</p></details>
          </section>
          {!live && !jobIsLive && (editable || job?.status === "SCHEDULED") && mode === "view" && <TestOptions simulation={simulation} disabled={busy} />}
          {job && <details className="details drawer-disclosure">
            <summary>BullMQ job details</summary>
            <dl className="job-details">
              <dt>Job ID</dt><dd className="mono">{job.idempotencyKey}</dd>
              <dt>Idempotency key</dt><dd className="mono">{job.idempotencyKey}</dd>
              <dt>Attempt count</dt><dd className="mono">{job.attempts} / {job.attemptLimit}</dd>
              <dt>Scheduled time</dt><dd>{job.scheduledAt ? dateLabel(job.scheduledAt) : "Immediate"}</dd>
              {job.externalId && <><dt>External post ID</dt><dd className="mono">{job.externalId}</dd></>}
            </dl>
            {job.errorStack && <details className="details error-details"><summary>Last error stack trace</summary><pre>{job.errorStack}</pre></details>}
          </details>}
          <details className="details drawer-disclosure">
            <summary>Approval & audit history</summary>
            <ol className="timeline">{post.audits.map((audit) => <li key={audit.id}><i /><div><strong>{auditNames[audit.action] ?? audit.action}</strong>
              <span>{audit.actor} · {dateLabel(audit.createdAt)}</span>{audit.note && <p>{audit.note}</p>}</div></li>)}</ol>
          </details>
        </>}
      </div>
      {post && editable && mode === "view" && <footer className="inspector-footer">
        <details className="inspector-more" ref={moreRef}>
          <summary className="button small">More actions<ChevronDown size={13} /></summary>
          <div className="panel inspector-menu">
            <button type="button" className="button small" disabled={busy} onClick={() => start("regenerate")}><RefreshCw size={15} />Regenerate</button>
            {(post.status === "DRAFT" || post.status === "REJECTED") && <button type="button" className="button small" disabled={busy}
              onClick={() => void run("/approval", "Submitted for review", { action: "submit", version: post.version })}>Submit for review</button>}
            {post.status !== "REJECTED" && <button type="button" className="button small" disabled={busy} onClick={() => start("reject")}>Reject</button>}
          </div>
        </details>
        <button type="button" className="button small" disabled={busy} onClick={() => start("edit")}><FilePenLine size={15} />Edit</button>
        {post.status === "APPROVED" ? <>
          <button type="button" className="button small" disabled={busy || (live && !confirmLive)} onClick={() => start("schedule")}><CalendarClock size={15} />Schedule</button>
          <button type="button" className="button primary small" disabled={busy || (live && !confirmLive)} onClick={() => void run("/publish", "Post queued", { version: post.version, confirmLive: live ? confirmLive : undefined })}><Send size={15} />{live ? "Publish live" : "Publish now"}</button>
        </> : <>
          <button type="button" className="button primary small" disabled={busy}
            onClick={() => void run("/approval", "Post approved", { action: "approve", version: post.version })}><Check size={15} />Approve</button>
        </>}
      </footer>}
    </motion.aside>
  </div>;
}
