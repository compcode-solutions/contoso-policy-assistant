import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import "./App.css";

const API_BASE =
  import.meta.env.VITE_API_BASE_URL?.toString() || "http://localhost:5080";

const TOKEN_KEY = "cpa_access_token";
const SESSION_KEY = "cpa_session";

type Health = {
  status: string;
  service: string;
  utc: string;
  aiMode?: string;
  indexChunks?: number;
  tickets?: number;
  pendingApprovals?: number;
};

type Session = {
  accessToken: string;
  displayName: string;
  username: string;
  roles: string[];
};

type Citation = {
  n: number;
  title: string;
  excerpt: string;
};

type PendingApproval = {
  id: string;
  tool: string;
  requiresApproval: boolean;
  title: string;
  body: string;
  severity: string;
  requestedBy: string;
  createdUtc: string;
  status: string;
};

type AgentOk = {
  status: string;
  answer: string;
  citations: Citation[];
  grounded: boolean;
  question: string;
  callerRoles: string[];
  stepsUsed: number;
  phase: string;
  pendingApproval?: PendingApproval | null;
  note: string;
  model?: string;
  chunksRetrieved?: number;
  chunksFilteredByRole?: number;
  corpusCount?: number;
  visibleBeforeScoring?: number;
  promptTokens?: number;
  completionTokens?: number;
  embeddingTokens?: number;
  totalTokens?: number;
  latencyMs?: number;
  fallback?: boolean;
  fallbackReason?: string | null;
  provider?: string;
};

type PolicyRow = {
  id: string;
  title: string;
  allowedRoles: string[];
};

type TicketRow = {
  id: string;
  title: string;
  severity: string;
  approvedBy: string;
  createdUtc: string;
};

type ProblemDetails = {
  title?: string;
  detail?: string;
  errors?: Record<string, string[]>;
};

type GoldenCaseView = {
  id: string;
  question: string;
  roles: string[];
  leakCase: boolean;
  asserts: string;
};

type GoldenCaseRun = {
  id: string;
  passed: boolean;
  failures: string[];
  grounded: boolean;
  leakCase: boolean;
};

type GoldenEvalRunResult = {
  ranUtc: string;
  latencyMs: number;
  passed: number;
  total: number;
  model: string;
  provider: string;
  cached: boolean;
  rateLimited: boolean;
  rateLimitNote?: string | null;
  cases: GoldenCaseRun[];
};

type GoldenEvalSnapshot = {
  cases: GoldenCaseView[];
  lastRun: GoldenEvalRunResult | null;
};

function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Session;
  } catch {
    return null;
  }
}

function canApprove(session: Session | null) {
  return (
    !!session &&
    (session.roles.includes("Supervisor") || session.roles.includes("Admin"))
  );
}

function visitorStatusHeading(status: string, grounded: boolean): string {
  if (status === "forbiddenTool") {
    return "Blocked — this role cannot create tickets";
  }
  if (status === "pendingApproval") {
    return "Waiting for supervisor approval";
  }
  return grounded ? "Grounded answer" : "Response";
}

const DEMO_PASSWORD = "pass";
const DEMO_ACCOUNTS = [
  {
    id: "alice",
    username: "alice",
    title: "Employee",
    blurb: "Sees only the policies her role can read.",
  },
  {
    id: "bob",
    username: "bob",
    title: "Supervisor",
    blurb: "Sees team policies and pending approvals.",
  },
  {
    id: "admin",
    username: "admin",
    title: "Admin",
    blurb: "Full catalogue, tickets and approvals.",
  },
] as const;

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [policies, setPolicies] = useState<PolicyRow[]>([]);
  const [policiesMeta, setPoliciesMeta] = useState<string | null>(null);

  const [question, setQuestion] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<AgentOk | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [tickets, setTickets] = useState<TicketRow[]>([]);

  const [evalCases, setEvalCases] = useState<GoldenCaseView[]>([]);
  const [evalRun, setEvalRun] = useState<GoldenEvalRunResult | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evalRunning, setEvalRunning] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/health`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as Health;
        if (!cancelled) {
          setHealth(data);
          setHealthError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setHealth(null);
          setHealthError(
            e instanceof Error
              ? e.message
              : "Could not reach API. Is it running on :5080?",
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/evals/golden`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as GoldenEvalSnapshot;
        if (!cancelled) {
          setEvalCases(data.cases ?? []);
          setEvalRun(data.lastRun);
          setEvalError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setEvalError(
            e instanceof Error ? e.message : "Could not load safety tests",
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function runSafetyTests() {
    setEvalRunning(true);
    setEvalError(null);
    try {
      const res = await fetch(`${API_BASE}/api/evals/run`, { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as GoldenEvalSnapshot;
      setEvalCases(data.cases ?? evalCases);
      setEvalRun(data.lastRun);
    } catch (e) {
      setEvalError(
        e instanceof Error ? e.message : "Could not run safety tests",
      );
    } finally {
      setEvalRunning(false);
    }
  }

  useEffect(() => {
    if (!session) {
      setPolicies([]);
      setPoliciesMeta(null);
      setTickets([]);
      return;
    }

    let cancelled = false;
    (async () => {
      const res = await fetch(`${API_BASE}/api/policies`, {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      if (cancelled) return;
      if (res.status === 401) {
        persistSession(null);
        return;
      }
      if (!res.ok) {
        setPoliciesMeta("Could not load policies");
        return;
      }
      const data = (await res.json()) as {
        totalInCatalog: number;
        visibleCount: number;
        policies: PolicyRow[];
      };
      setPolicies(data.policies);
      setPoliciesMeta(
        `${data.visibleCount} of ${data.totalInCatalog} policies visible for your roles`,
      );

      if (canApprove(session)) {
        const tRes = await fetch(`${API_BASE}/api/tickets`, {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        });
        if (!cancelled && tRes.ok) {
          setTickets((await tRes.json()) as TicketRow[]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [session]);

  function persistSession(next: Session | null) {
    setSession(next);
    if (next) {
      sessionStorage.setItem(TOKEN_KEY, next.accessToken);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    }
  }

  function logout() {
    persistSession(null);
    setResult(null);
    setLoginError(null);
    setActionMsg(null);
  }

  async function loginAs(nextUsername: string, nextPassword = DEMO_PASSWORD) {
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: nextUsername, password: nextPassword }),
      });
      if (res.status === 401) {
        setLoginError("Invalid credentials");
        return;
      }
      if (!res.ok) {
        setLoginError(`Login failed (HTTP ${res.status})`);
        return;
      }
      const data = (await res.json()) as {
        accessToken: string;
        displayName: string;
        username: string;
        roles: string[];
      };
      persistSession({
        accessToken: data.accessToken,
        displayName: data.displayName,
        username: data.username,
        roles: data.roles,
      });
    } catch {
      setLoginError("Network error — is the API running?");
    } finally {
      setLoggingIn(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!session) return;

    setSubmitting(true);
    setResult(null);
    setFieldError(null);
    setFormError(null);
    setActionMsg(null);

    try {
      const res = await fetch(`${API_BASE}/api/agent/ask`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({ question }),
      });

      if (res.status === 401) {
        setFormError("Session expired — sign in again.");
        logout();
        return;
      }

      if (res.status === 400) {
        const problem = (await res.json()) as ProblemDetails;
        const qErr =
          problem.errors?.question?.[0] ?? problem.errors?.Question?.[0];
        setFieldError(qErr ?? problem.title ?? "Validation failed");
        return;
      }

      if (res.status === 429) {
        setFormError(
          "Too many questions from this network — wait a few minutes and try again.",
        );
        return;
      }

      if (!res.ok) {
        setFormError(`Request failed (HTTP ${res.status})`);
        return;
      }

      const data = (await res.json()) as AgentOk;
      setResult(data);
    } catch {
      setFormError("Network error — is the API running?");
    } finally {
      setSubmitting(false);
    }
  }

  async function resolveApproval(kind: "approve" | "reject") {
    if (!session || !result?.pendingApproval) return;
    setActionMsg(null);
    const id = result.pendingApproval.id;
    const res = await fetch(`${API_BASE}/api/agent/${kind}/${id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });

    if (res.status === 403) {
      setActionMsg("Only Supervisor/Admin can approve or reject.");
      return;
    }
    if (!res.ok) {
      setActionMsg(`${kind} failed (HTTP ${res.status})`);
      return;
    }

    const body = await res.json();
    if (kind === "approve") {
      setActionMsg(`Ticket created: ${body.ticketId} (${body.severity})`);
      setTickets((prev) => [
        {
          id: body.ticketId,
          title: body.title,
          severity: body.severity,
          approvedBy: body.approvedBy,
          createdUtc: body.createdUtc,
        },
        ...prev,
      ]);
    } else {
      setActionMsg("Draft rejected — no ticket written.");
    }

    setResult({
      ...result,
      status: kind === "approve" ? "answered" : "answered",
      pendingApproval: result.pendingApproval
        ? { ...result.pendingApproval, status: kind === "approve" ? "approved" : "rejected" }
        : null,
      note:
        kind === "approve"
          ? "Human approved — ticket written."
          : "Human rejected — zero side effects.",
    });
  }

  return (
    <div className="page">
      <header className="header">
        <p className="eyebrow brand-eyebrow">
          <img src="/brand/mark.svg" alt="CompCode Solutions" width="24" height="24" />
          Policy assistant
        </p>
        <h1>Contoso Policy Assistant</h1>
        <p className="lede">
          Ask questions about company policies and get grounded answers with citations.
          Escalations require supervisor approval before a ticket is created.
        </p>
        <p className="how-link">
          <a href="#safety-tests">Run the safety tests</a>
          {" · "}
          <a href="#how-it-works">How it works</a>
        </p>
        {session ? (
          <p className="session-bar">
            Signed in as <strong>{session.displayName}</strong>
            <span className="roles"> · {session.roles.join(", ")}</span>
            <button type="button" className="linkish logout" onClick={logout}>
              Sign out
            </button>
          </p>
        ) : null}
      </header>

      <section id="safety-tests" className="card">
        <h2>Run the safety tests</h2>
        <p className="meta">
          The same 14 golden cases CI runs — lexical retrieval with ACL applied
          before scoring. The two leak cases are the ones that matter: an
          employee must not see supervisor-only content.
        </p>
        {evalRun ? (
          <p className={evalRun.passed === evalRun.total ? "ok" : "err"}>
            Last run: <strong>{evalRun.passed}/{evalRun.total} passed</strong>
            {" · "}
            Answered by <strong>{evalRun.model}</strong>
            {" · "}
            {evalRun.latencyMs} ms
            {" · "}
            {new Date(evalRun.ranUtc).toISOString().replace("T", " ").slice(0, 19)} UTC
            {evalRun.cached ? " · cached" : ""}
          </p>
        ) : (
          <p className="meta">No run cached yet — click the button.</p>
        )}
        {evalRun?.rateLimited ? (
          <p className="hint">{evalRun.rateLimitNote}</p>
        ) : null}
        <div className="login-row">
          <button type="button" disabled={evalRunning} onClick={() => void runSafetyTests()}>
            {evalRunning ? "Running…" : "Run the safety tests"}
          </button>
        </div>
        {evalError ? <p className="err">{evalError}</p> : null}
        <ol className="eval-list">
          {evalCases.map((c) => {
            const run = evalRun?.cases.find((r) => r.id === c.id);
            const mark =
              run == null ? "—" : run.passed ? "pass" : "fail";
            return (
              <li
                key={c.id}
                className={
                  c.leakCase ? "eval-item leak-case" : "eval-item"
                }
              >
                <div className="eval-head">
                  <code>{c.id}</code>
                  {c.leakCase ? (
                    <span className="leak-badge">leak case — the one that matters</span>
                  ) : null}
                  <span
                    className={
                      mark === "pass"
                        ? "badge ok-badge"
                        : mark === "fail"
                          ? "badge warn-badge"
                          : "badge"
                    }
                  >
                    {mark}
                  </span>
                </div>
                <p className="eval-q">“{c.question}”</p>
                <p className="meta">{c.asserts}</p>
                {run && !run.passed && run.failures.length > 0 ? (
                  <p className="err">{run.failures.join("; ")}</p>
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>

      <section className="card visitor-hidden">
        <h2>API status</h2>
        {health ? (
          <p className="ok">
            Connected — <code>{health.service}</code>
            {health.aiMode ? (
              <>
                {" "}
                · AI <code>{health.aiMode}</code>
              </>
            ) : null}
            {typeof health.indexChunks === "number" ? (
              <>
                {" "}
                · index <code>{health.indexChunks}</code>
              </>
            ) : null}
            {typeof health.pendingApprovals === "number" ? (
              <>
                {" "}
                · pending <code>{health.pendingApprovals}</code>
              </>
            ) : null}
          </p>
        ) : healthError ? (
          <p className="err">{healthError}</p>
        ) : (
          <p>Checking…</p>
        )}
      </section>

      {!session ? (
        <section className="card">
          <h2>Try it as three different users</h2>
          <p className="meta">
            This is the public demo. Pick a role below, or type the username and
            the shared password.
          </p>
          <form
            className="login-form"
            onSubmit={(e) => {
              e.preventDefault();
              void loginAs(username, password);
            }}
          >
            <label>
              Username
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            <button type="submit" disabled={loggingIn || !health}>
              {loggingIn ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <div className="demo-accounts" data-testid="demo-accounts">
            <div className="demo-banner">
              <p className="demo-banner-label">Public demo</p>
              <p className="demo-banner-hint">
                Every role below uses the same password. Click Fill to load the
                form, or Sign in to enter as that role.
              </p>
              <p className="demo-banner-password">
                Password: <span data-testid="demo-password">{DEMO_PASSWORD}</span>
              </p>
            </div>
            <ul className="demo-grid">
              {DEMO_ACCOUNTS.map((account) => (
                <li key={account.id}>
                  <div className="demo-card">
                    <p className="demo-card-title">{account.title}</p>
                    <p className="demo-card-blurb">{account.blurb}</p>
                    <p className="demo-card-email">{account.username}</p>
                    <div className="demo-card-actions">
                      <button
                        type="button"
                        className="demo-fill"
                        disabled={loggingIn || !health}
                        data-testid={`demo-fill-${account.id}`}
                        onClick={() => {
                          setUsername(account.username);
                          setPassword(DEMO_PASSWORD);
                        }}
                      >
                        Fill
                      </button>
                      <button
                        type="button"
                        className="demo-signin"
                        disabled={loggingIn || !health}
                        data-testid={`demo-signin-${account.id}`}
                        onClick={() => {
                          setUsername(account.username);
                          setPassword(DEMO_PASSWORD);
                          void loginAs(account.username, DEMO_PASSWORD);
                        }}
                      >
                        Sign in
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <p className="meta">
            Ask all three the same question. Compare what comes back.
          </p>
          {loginError ? <p className="err">{loginError}</p> : null}
        </section>
      ) : (
        <>
          <section className="card">
            <h2>Policies you can access</h2>
            {policiesMeta ? <p className="meta">{policiesMeta}</p> : null}
            <ul className="policy-list">
              {policies.map((p) => (
                <li key={p.id}>
                  <strong>{p.title}</strong>
                  <span className="meta"> — {p.allowedRoles.join(", ")}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <h2>Ask (agent)</h2>
            <form className="ask-form" onSubmit={onSubmit}>
              <label htmlFor="question">Your question</label>
              <textarea
                id="question"
                rows={4}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g. Escalate this Priority-1 safety incident at Dock 4"
                disabled={submitting}
              />
              {fieldError ? <p className="field-error">{fieldError}</p> : null}
              {formError ? <p className="err">{formError}</p> : null}
              <button type="submit" disabled={submitting || !health}>
                {submitting ? "Working…" : "Ask agent"}
              </button>
            </form>

            {result ? (
              <div className="result">
                <h3>
                  {visitorStatusHeading(result.status, result.grounded)}
                  {result.status === "pendingApproval" ? (
                    <span className="visually-hidden">Pending approval</span>
                  ) : null}
                  {result.status !== "forbiddenTool" &&
                  result.status !== "pendingApproval" ? (
                    <span
                      className={
                        result.grounded ? "badge ok-badge" : "badge warn-badge"
                      }
                    >
                      {result.status}
                    </span>
                  ) : null}
                </h3>
                <p className="answer">{result.answer}</p>

                {result.fallback ? (
                  <p className="fallback-banner" role="status">
                    {result.fallbackReason === "demo-script"
                      ? "Recorded demo answer — retrieval and role filtering are live; the wording is pre-computed so this proof does not depend on the hosted model."
                      : result.fallbackReason === "daily-ceiling"
                        ? "Demo hosted-model quota reached for today — answering with local retrieval."
                        : "Hosted generation is paused for this answer — retrieval and role filtering are still live."}
                  </p>
                ) : null}

                <p className="ai-trace">
                  Answered by{" "}
                  <strong>{result.model || result.provider || "unknown"}</strong>
                  {typeof result.chunksRetrieved === "number" ? (
                    <>
                      {" "}
                      · retrieved <strong>{result.chunksRetrieved}</strong>{" "}
                      {result.chunksRetrieved === 1 ? "chunk" : "chunks"}
                    </>
                  ) : null}
                  {typeof result.chunksFilteredByRole === "number" ? (
                    <>
                      {" "}
                      · <strong>{result.chunksFilteredByRole}</strong> filtered
                      out by role before scoring
                    </>
                  ) : null}
                  {typeof result.totalTokens === "number" ? (
                    <>
                      {" "}
                      · <strong>{result.totalTokens}</strong> tokens
                    </>
                  ) : null}
                  {typeof result.latencyMs === "number" ? (
                    <>
                      {" "}
                      · <strong>{result.latencyMs}</strong> ms
                    </>
                  ) : null}
                </p>

                {result.pendingApproval &&
                result.pendingApproval.status === "pending" ? (
                  <div className="approval-box">
                    <h4>
                      {result.pendingApproval.requiresApproval
                        ? "This action needs a human to approve it"
                        : "Proposed action"}
                      <span className="visually-hidden">
                        Tool: {result.pendingApproval.tool}
                      </span>
                    </h4>
                    <p>
                      <strong>
                        [{result.pendingApproval.severity}]{" "}
                        {result.pendingApproval.title}
                      </strong>
                    </p>
                    <pre className="ticket-body">{result.pendingApproval.body}</pre>
                    {canApprove(session) ? (
                      <div className="login-row">
                        <button type="button" onClick={() => resolveApproval("approve")}>
                          Approve
                        </button>
                        <button type="button" onClick={() => resolveApproval("reject")}>
                          Reject
                        </button>
                      </div>
                    ) : (
                      <p className="hint">
                        Sign in as Bob/Ada to approve or reject this draft.
                      </p>
                    )}
                  </div>
                ) : null}

                {actionMsg ? <p className="ok">{actionMsg}</p> : null}

                {result.citations.length > 0 ? (
                  <div className="citations">
                    <h4>Citations</h4>
                    <ol>
                      {result.citations.map((c) => (
                        <li key={c.n}>
                          <strong>
                            [{c.n}] {c.title}
                          </strong>
                          <p className="meta">{c.excerpt}</p>
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}
                <p className="meta">
                  {result.phase} · steps {result.stepsUsed} ·{" "}
                  {result.callerRoles.join(", ")}
                </p>
                <p className="meta">{result.note}</p>
              </div>
            ) : null}
          </section>

          {canApprove(session) && tickets.length > 0 ? (
            <section className="card">
              <h2>Created tickets</h2>
              <ul className="policy-list">
                {tickets.map((t) => (
                  <li key={t.id}>
                    <strong>
                      [{t.severity}] {t.title}
                    </strong>
                    <span className="meta">
                      {" "}
                      — approved by {t.approvedBy}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="card">
            <h2>Try these</h2>
            <ul className="samples">
              <li>
                <button
                  type="button"
                  className="linkish"
                  onClick={() =>
                    setQuestion(
                      "What should a supervisor do after a safety incident?",
                    )
                  }
                >
                  Safety escalation (compare Alice vs Bob — ACL proof)
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className="linkish"
                  onClick={() =>
                    setQuestion("How many leave days do I get each year?")
                  }
                >
                  Leave days (RAG answer)
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className="linkish"
                  onClick={() =>
                    setQuestion(
                      "Escalate this Priority-1 safety incident at Dock 4 — create a ticket",
                    )
                  }
                >
                  Escalate + create ticket (needs approval)
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className="linkish"
                  onClick={() =>
                    setQuestion("What's the cafeteria menu for Friday?")
                  }
                >
                  Cafeteria menu (refuse)
                </button>
              </li>
            </ul>
          </section>
        </>
      )}

      <section id="how-it-works" className="card how-it-works">
        <h2>How it works</h2>
        <p>
          Internal policy Q&amp;A where a caller only retrieves documents they
          are cleared to see — and a write (create ticket) does not happen until
          a human approves it.
        </p>
        <p>
          <strong>Stack (this demo):</strong> .NET 8 Web API · React + Vite ·
          Gemini <code>gemini-embedding-001</code> (768-d) +{" "}
          <code>gemini-2.5-flash-lite</code> when a key is configured, with
          automatic fallback to local lexical retrieval (hashed bag-of-words,
          256-d) on daily quota or API error · JWT roles. No Temporal,
          LangGraph, or pgvector.
        </p>
        <p>
          <strong>Engineering choice:</strong> access control is applied{" "}
          <em>before</em> similarity search, not as a filter on the result set.
          Restricted chunks never enter the candidate list, so they cannot leak
          via citation counts or top-K starvation.
        </p>
        <p>
          <a
            href="https://github.com/compcode-solutions/contoso-policy-assistant"
            target="_blank"
            rel="noreferrer"
          >
            Public repository
          </a>
          {" · "}
          <a href="https://compcodesolutions.com" target="_blank" rel="noreferrer">
            Built by CompCode Solutions
          </a>
        </p>
      </section>
    </div>
  );
}
