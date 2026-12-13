import { useState, type FormEvent } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import type { Session } from "@social/contracts";
import { api, explain } from "./api";
import { Brand, Credit } from "./ui";

export function Login({ signIn }: { signIn: (session: Session) => void }) {
  const [email, setEmail] = useState("demo@rudra.ai");
  const [password, setPassword] = useState("Demo@1234");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function login(credentials: { email: string; password: string }) {
    setLoading(true);
    setError("");
    try {
      signIn(await api<Session>("/auth/login", { method: "POST", data: credentials }));
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setLoading(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void login({ email, password });
  }

  return <main className="login-shell">
    <div className="login-brand"><Brand /></div>
    <div className="login-panel">
      <div className="login-heading"><h1>Sign in to Relay</h1><p>Draft, review, and publish social content.</p></div>
      <form className="form-stack" onSubmit={submit}>
        <label>Email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
        {error && <p className="message error" role="alert">{error}</p>}
        <button className="button primary login-submit" disabled={loading}>{loading ? <LoaderCircle className="spin" size={16} /> : null}Sign in <ArrowRight size={16} /></button>
        <button className="button login-submit" type="button" disabled={loading} onClick={() => void login({ email: "demo@rudra.ai", password: "Demo@1234" })}>Login as evaluator</button>
      </form>
      <Credit />
    </div>
  </main>;
}
