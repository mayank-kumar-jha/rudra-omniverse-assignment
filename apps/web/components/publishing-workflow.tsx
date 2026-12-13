import Image from "next/image";
import { ArrowRight, Check, ChevronDown, FilePenLine, FlaskConical, FolderInput, LoaderCircle } from "lucide-react";
import type { Post } from "@social/contracts";
import { PlatformMark, Status } from "./ui";

export type Simulation = {
  enabled: boolean;
  busy: boolean;
  error: string;
  change: (enabled: boolean, announce?: boolean) => Promise<boolean>;
};

export function SimulationSwitch({ simulation, disabled = false }: { simulation: Simulation; disabled?: boolean }) {
  return <button type="button" className="switch-control" role="switch" aria-label="Simulate API failure"
    aria-checked={simulation.enabled} disabled={simulation.busy || disabled}
    onClick={() => void simulation.change(!simulation.enabled)}>
    <span>Simulate API failure</span><i className={"switch " + (simulation.enabled ? "switch-on" : "")}><b /></i>
  </button>;
}

export function TestOptions({ simulation, disabled }: { simulation: Simulation; disabled?: boolean }) {
  return <details className="test-options">
    <summary data-guide-target="workflow-simulation"><FlaskConical size={15} />Failure simulation<span>{simulation.enabled ? "On" : "Off"}</span><ChevronDown size={14} /></summary>
    <div className="test-options-body">
      <p>Make the mock publisher fail so you can try automatic retries and recovery.</p>
      <SimulationSwitch simulation={simulation} disabled={disabled} />
      {simulation.error && <p className="inline-error" role="alert">{simulation.error}</p>}
    </div>
  </details>;
}

const phases = [
  { label: "Draft", detail: "Start with a sample or your own brief.", target: "workflow-draft" },
  { label: "Review", detail: "Check claims and approve the copy.", target: "workflow-review" },
  { label: "Publish", detail: "Send now or schedule for later.", target: "workflow-publish" },
];

export function PublishingWorkflow({ post, simulation, live, demoBusy, creating, loadDemo, toggleComposer, open }: {
  post: Post | null;
  simulation: Simulation;
  live: boolean;
  demoBusy: boolean;
  creating: boolean;
  loadDemo: () => void;
  toggleComposer: () => void;
  open: (id: string) => void;
}) {
  const phase = !post ? 0 : ["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(post.status) ? 1 : 2;
  const action = post?.status === "FAILED" ? "Fix failed job" : phase === 1 ? "Review draft" : post?.status === "APPROVED" ? "Open publishing options" : "View delivery";

  return <section className="panel publishing-workflow" aria-labelledby="workflow-title">
    <div className="workflow-head">
      <div className="workflow-title">
        <span className={"workflow-mode " + (live ? "live-mode" : "")}>{live ? "Live delivery" : "Publishing preview"}</span>
        <h2 id="workflow-title">Publish a post</h2><p>Go from a draft to an approved post, then publish or schedule it here.</p>
        <div className="page-actions">
          {!live && <button type="button" className="button primary" data-guide-target="load-demo" onClick={loadDemo} disabled={demoBusy}>
            {demoBusy ? <LoaderCircle className="spin" size={16} /> : <FolderInput size={16} />}{demoBusy ? "Generating demo…" : "Load demo data"}
          </button>}
          <button type="button" className={"button " + (live ? "primary" : "")} aria-expanded={creating} onClick={toggleComposer}>
            <FilePenLine size={16} />{creating ? "Hide composer" : "Write a post"}
          </button>
        </div>
      </div>
      <div className="workflow-cover" aria-hidden="true"><Image src="/fieldwork-coffee.jpg" alt="" fill sizes="(max-width: 560px) 100vw, 400px" unoptimized /></div>
    </div>
    <ol className="workflow-steps" aria-label="Publishing steps">
      {phases.map(({ label, detail, target }, index) => {
        const complete = index < phase || post?.status === "PUBLISHED";
        return <li key={label} data-guide-target={target} aria-current={!complete && index === phase ? "step" : undefined}
          className={complete ? "step-complete" : index === phase ? "step-current" : undefined}>
          <span className="step-icon" aria-hidden="true">{complete ? <Check size={16} /> : index + 1}</span>
          <span><strong>{label}</strong><small>{detail}</small></span>
        </li>;
      })}
    </ol>
    {post && <div className="workflow-current">
      <div><strong>{post.topic}</strong><div className="workflow-meta"><PlatformMark platform={post.platform} /><Status value={post.status} /></div></div>
      <button type="button" className="button small" data-guide-target="open-workflow-post" onClick={() => open(post.id)}>{action}<ArrowRight size={15} /></button>
    </div>}
    {!live && <TestOptions simulation={simulation} />}
  </section>;
}
