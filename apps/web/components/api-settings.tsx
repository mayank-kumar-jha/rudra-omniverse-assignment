import { useEffect, useRef, useState, type FormEvent } from "react";
import { KeyRound, LoaderCircle, X } from "lucide-react";
import type { ConnectionSettings } from "@social/contracts";
import { api, explain } from "./api";

export function ApiSettings({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<ConnectionSettings>();
  const [mode, setMode] = useState<"MOCK" | "LIVE">("MOCK");
  const [gemini, setGemini] = useState("");
  const [page, setPage] = useState("");
  const [facebook, setFacebook] = useState("");
  const [account, setAccount] = useState("");
  const [instagram, setInstagram] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  function apply(next: ConnectionSettings) {
    setSettings(next);
    setMode(next.deliveryMode);
    setPage(next.facebookPageId ?? "");
    setAccount(next.instagramAccountId ?? "");
  }

  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    api<ConnectionSettings>("/integrations", { signal: controller.signal }).then(apply).catch((reason) => {
      if (!controller.signal.aborted) setError(explain(reason));
    });
    return () => controller.abort();
  }, []);

  async function save(data: unknown, message: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      apply(await api<ConnectionSettings>("/integrations", { method: "PATCH", data }));
      setGemini("");
      setFacebook("");
      setInstagram("");
      setConsent(false);
      setNotice(message);
      onChanged();
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setBusy(false);
    }
  }

  function saveDelivery(event: FormEvent) {
    event.preventDefault();
    if (mode === "LIVE" && (
      (facebook && !page.trim()) || (instagram && !account.trim()) ||
      (page.trim() && page.trim() !== settings?.facebookPageId && !facebook) ||
      (account.trim() && account.trim() !== settings?.instagramAccountId && !instagram)
    )) {
      setError("Enter the account ID and its access token together.");
      return;
    }
    void save({
      mode, consent: mode === "LIVE" ? consent : undefined,
      facebook: mode === "LIVE" && facebook ? { id: page, token: facebook } : undefined,
      instagram: mode === "LIVE" && instagram ? { id: account, token: instagram } : undefined,
    }, mode === "LIVE" ? "Live delivery enabled for this session." : "Publishing preview enabled.");
  }

  return <dialog ref={dialog} className="api-settings panel" aria-labelledby="api-settings-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="settings-head"><div><div className="settings-kicker"><KeyRound size={14} />Connections</div><h2 id="api-settings-title">API settings</h2></div>
      <button type="button" className="icon-button" aria-label="Close API settings" onClick={onClose}><X size={18} /></button>
    </header>
    <div className="settings-body">
      {notice && <p className="message" role="status">{notice}</p>}
      {error && <p className="message error" role="alert">{error}</p>}
      <form onSubmit={(event) => { event.preventDefault(); void save({ geminiKey: gemini }, "Gemini key verified and saved for this session."); }}>
        <div className="section-head"><h3>Gemini generation</h3>{settings?.geminiConfigured && <span className="ready-tag">Configured</span>}</div>
        <p>Use your key to generate and fact-check posts from your own business details.</p>
        <label>Gemini API key<input type="password" autoComplete="off" spellCheck={false} value={gemini} maxLength={200}
          placeholder={settings?.geminiConfigured ? "Enter a replacement key" : "Enter your Gemini API key"} onChange={(event) => setGemini(event.target.value)} /></label>
        <div className="quick-actions">
          <button type="submit" className="button small" disabled={!settings || busy || !gemini.trim()}>{busy && <LoaderCircle className="spin" size={14} />}Verify and save key</button>
          {settings?.geminiConfigured && <button type="button" className="button small" disabled={busy} onClick={() => void save({ geminiKey: null }, "Session key removed.")}>Clear session key</button>}
        </div>
      </form>
      <form onSubmit={saveDelivery}>
        <h3>Publishing mode</h3>
        <label>Delivery<select value={mode} onChange={(event) => setMode(event.target.value as "MOCK" | "LIVE")}>
          <option value="MOCK">Preview · no social posts</option>
          <option value="LIVE">Live · Facebook and Instagram</option>
        </select></label>
        {mode === "MOCK" ? <p>Preview uses a simulated publisher. Gemini can still generate and check your actual content.</p> : <>
          <div className="live-clause">Live delivery creates a real post on your connected account. Posts still require approval and a separate confirmation before delivery. If Meta gives an uncertain response, check the account before trying again.</div>
          <div className="field-grid">
            <label>Facebook Page ID<input inputMode="numeric" value={page} onChange={(event) => setPage(event.target.value)} /></label>
            <label>Facebook Page token<input type="password" autoComplete="off" value={facebook} maxLength={700}
              placeholder={settings?.facebookPageId ? "Token saved" : "Enter access token"} onChange={(event) => setFacebook(event.target.value)} /></label>
            <label>Instagram professional account ID<input inputMode="numeric" value={account} onChange={(event) => setAccount(event.target.value)} /></label>
            <label>Instagram access token<input type="password" autoComplete="off" value={instagram} maxLength={700}
              placeholder={settings?.instagramAccountId ? "Token saved" : "Enter access token"} onChange={(event) => setInstagram(event.target.value)} /></label>
          </div>
          {!settings?.instagramMediaReady && <p>Live Instagram photos require an HTTPS media URL on the deployed API.</p>}
          <label className="consent-check"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required />I understand that live delivery posts to a connected account.</label>
        </>}
        <div className="quick-actions">
          <button className="button primary small" disabled={!settings || busy || (mode === "LIVE" && !consent)}>Save publishing mode</button>
          {(settings?.facebookPageId || settings?.instagramAccountId) && <button type="button" className="button small" disabled={busy}
            onClick={() => void save({ mode: "MOCK", facebook: null, instagram: null }, "Session tokens cleared and preview enabled.")}>Clear live tokens</button>}
        </div>
      </form>
      <p className="supporting">Credentials are encrypted. Only live jobs you request retain the token they need until delivery finishes.</p>
    </div>
  </dialog>;
}
