import { useState, type FormEvent } from "react";
import { ArrowRight, Facebook, FolderInput, Instagram, Layers, LoaderCircle, ScanText } from "lucide-react";
import type { Brief, PlatformTarget, Post, Session, Tone } from "@social/contracts";
import { api, explain } from "./api";

export const emptyBrief: Brief = { name: "", description: "", topic: "", audience: "", tone: "Minimalist", target: "BOTH" };
const tones: Tone[] = ["Authoritative", "Witty", "Minimalist", "Empathetic"];
const channels = [
  { value: "FACEBOOK", label: "Facebook", Icon: Facebook },
  { value: "INSTAGRAM", label: "Instagram", Icon: Instagram },
  { value: "BOTH", label: "Both platforms", Icon: Layers },
] as const;

export function Composer({ embedded = false, brief, setBrief, provider, loadDemo, demoBusy, demoError, onCreated }: {
  embedded?: boolean;
  brief: Brief;
  setBrief: (value: Brief) => void;
  provider: Session["provider"];
  loadDemo: () => void;
  demoBusy: boolean;
  demoError: string;
  onCreated: (posts: Post[]) => void;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const Heading = embedded ? "h2" : "h1";
  function update<K extends keyof Brief>(key: K, value: Brief[K]) {
    setBrief({ ...brief, [key]: value });
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      onCreated(await api<Post[]>("/posts/generate", { method: "POST", data: brief }));
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setWorking(false);
    }
  }

  return <>
    <div className="page-head">
      <div><Heading>Write a post</Heading><p>Turn a business brief into platform-specific drafts.</p></div>
      <button className="button" onClick={loadDemo} disabled={demoBusy || working}><FolderInput size={16} />Load demo business</button>
    </div>
    <form className="compose-layout" onSubmit={generate}>
      <div className="panel compose-form">
        <section className="form-section">
          <h2>Business profile</h2>
          <label>Business name<input required maxLength={100} placeholder="e.g. Fieldwork Coffee" value={brief.name} onChange={(event) => update("name", event.target.value)} /></label>
          <label><span className="field-head">Business description <span className="mono counter">{brief.description.length} / 4000</span></span>
            <textarea required rows={5} maxLength={4000} placeholder="Describe the business and include the facts Relay can use to check claims." value={brief.description} onChange={(event) => update("description", event.target.value)} /></label>
        </section>
        <section className="form-section">
          <h2>Content brief</h2>
          <div className="field-grid">
            <label>Content topic<input required maxLength={160} placeholder="e.g. A slower morning ritual" value={brief.topic} onChange={(event) => update("topic", event.target.value)} /></label>
            <label>Target audience<input required maxLength={160} placeholder="e.g. Home coffee brewers" value={brief.audience} onChange={(event) => update("audience", event.target.value)} /></label>
          </div>
          <label>Preferred tone<select value={brief.tone} onChange={(event) => update("tone", event.target.value as Tone)}>{tones.map((tone) => <option key={tone}>{tone}</option>)}</select></label>
          <fieldset><legend>Target platform</legend><div className="channel-options">
            {channels.map(({ value, label, Icon }) => <label className={"channel-option " + (brief.target === value ? "selected" : "")} key={value}>
              <input type="radio" name="platform" value={value} checked={brief.target === value} onChange={(event) => update("target", event.target.value as PlatformTarget)} />
              <Icon size={15} />{label}
            </label>)}
          </div></fieldset>
        </section>
        <div className="form-actions">
          {(error || demoError) && <p className="message error" role="alert">{error || demoError}</p>}
          <button className="button primary" data-guide-target="generate-drafts" disabled={working || demoBusy}>{working ? <LoaderCircle className="spin" size={16} /> : null}{working ? "Generating and checking…" : "Generate drafts"}{working ? null : <ArrowRight size={16} />}</button>
        </div>
      </div>
      <aside className="panel context-card">
        <span className="tile-icon"><ScanText size={18} /></span>
        <h2>Claim checking</h2>
        <p>Relay checks captions, hashtags, and calls to action against your business description. Every draft goes to human review.</p>
        <div className="rule" />
        <div className="context-line"><span>Content engine</span><strong>{provider === "gemini" ? "Gemini" : "Local demo"}</strong></div>
        <div className="context-line"><span>Drafts per run</span><strong>{brief.target === "BOTH" ? "2" : "1"}</strong></div>
      </aside>
    </form>
  </>;
}
