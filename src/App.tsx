import { useCallback, useEffect, useRef, useState } from "react";

type Agent = { id: string; label: string; role: string; address: string; parentId: string | null };
type Delegation = {
  hash: string;
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  maxEth: string;
  parentHash: string | null;
  status: "active" | "revoked";
  at: number;
};
type Run = { id: string; agentId: string; agentLabel: string; prompt: string; output: string; offline: boolean; at: number };
type State = {
  chain: { name: string; id: number; delegationManager: string };
  user: { address: string } | null;
  agents: Agent[];
  delegations: Delegation[];
  runs: Run[];
  logs: { t: number; line: string }[];
  status: { venice: { hasKey: boolean; model: string }; relayer: string };
};

const short = (a: string) => (a ? a.slice(0, 8) + "…" + a.slice(-6) : "");

async function api(path: string, body?: unknown) {
  const res = await fetch(`/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json();
}

export default function App() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [spawnLabel, setSpawnLabel] = useState("");
  const [spawnRole, setSpawnRole] = useState("");
  const [grants, setGrants] = useState<Record<string, string>>({});
  const [subForms, setSubForms] = useState<Record<string, { label: string; maxEth: string }>>({});
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const logRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await api("state"));
    } catch {
      /* server starting */
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 4000);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [state?.logs?.length]);

  async function act(key: string, path: string, body: unknown) {
    setBusy(key);
    setError(null);
    try {
      const r = await api(path, body);
      if (!r.ok) setError(r.error || "request failed");
      await refresh();
      return r;
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  if (!state)
    return (
      <div className="boot">
        <span className="pulse">⌁</span> connecting to the permission bus…
      </div>
    );

  const budgetFor = (addr: string) => state.delegations.find((d) => d.to === addr && d.status === "active");
  const roots = state.agents.filter((a) => !a.parentId);
  const childrenOf = (id: string) => state.agents.filter((a) => a.parentId === id);

  return (
    <div className="os">
      <header className="bar">
        <div className="brand">
          <span className="mark">⌁</span> CLAWDELEGATE
          <span className="sub">ClawdOS Agent Permission Bus</span>
        </div>
        <div className="badges">
          <span className="badge">{state.chain.name}</span>
          <span className="badge">DelegationManager {short(state.chain.delegationManager)}</span>
          <span className={"badge " + (state.status.venice.hasKey ? "ok" : "warn")}>
            Venice {state.status.venice.hasKey ? `● ${state.status.venice.model}` : "○ no key"}
          </span>
          <span className="badge warn">relayer: {state.status.relayer}</span>
        </div>
      </header>

      {error && (
        <div className="error" onClick={() => setError(null)}>
          ⚠ {error} <span className="x">×</span>
        </div>
      )}

      <main className="cols">
        {/* ---------- left: identities & actions ---------- */}
        <section className="col">
          <div className="panel">
            <div className="ptitle">USER · MetaMask Smart Account</div>
            <div className="addr big">{state.user?.address}</div>
            <div className="hintline">Hybrid DeleGator (counterfactual on Sepolia) — grants scoped budgets, never hands over keys.</div>
          </div>

          <div className="panel">
            <div className="ptitle">SPAWN AGENT</div>
            <div className="row">
              <input placeholder="label (e.g. scout)" value={spawnLabel} onChange={(e) => setSpawnLabel(e.target.value)} />
              <input placeholder="role (e.g. researcher)" value={spawnRole} onChange={(e) => setSpawnRole(e.target.value)} />
              <button
                disabled={busy !== null}
                onClick={async () => {
                  await act("spawn", "agents", { label: spawnLabel, role: spawnRole });
                  setSpawnLabel("");
                  setSpawnRole("");
                }}
              >
                {busy === "spawn" ? "…" : "⌁ spawn"}
              </button>
            </div>
            <div className="hintline">Each agent gets its own MetaMask Smart Account — its identity on the bus.</div>
          </div>

          {roots.map((a) => {
            const b = budgetFor(a.address);
            const sub = subForms[a.id] || { label: "", maxEth: "0.002" };
            return (
              <div className="panel agent" key={a.id}>
                <div className="ptitle">
                  {a.label} <span className="role">· {a.role}</span>
                  {b ? <span className="chip ok">budget ≤ {b.maxEth} ETH</span> : <span className="chip">no budget</span>}
                </div>
                <div className="addr">{a.address}</div>

                {!b && (
                  <div className="row">
                    <input
                      placeholder="max ETH (e.g. 0.01)"
                      value={grants[a.id] ?? "0.01"}
                      onChange={(e) => setGrants({ ...grants, [a.id]: e.target.value })}
                    />
                    <button
                      disabled={busy !== null}
                      onClick={() => act("grant" + a.id, "grant", { agentId: a.id, maxEth: grants[a.id] ?? "0.01" })}
                    >
                      {busy === "grant" + a.id ? "…" : "grant budget (7710)"}
                    </button>
                  </div>
                )}

                {b && (
                  <>
                    <div className="row">
                      <input
                        placeholder="sub-agent label"
                        value={sub.label}
                        onChange={(e) => setSubForms({ ...subForms, [a.id]: { ...sub, label: e.target.value } })}
                      />
                      <input
                        placeholder="slice ETH"
                        value={sub.maxEth}
                        onChange={(e) => setSubForms({ ...subForms, [a.id]: { ...sub, maxEth: e.target.value } })}
                      />
                      <button
                        disabled={busy !== null}
                        onClick={() => act("re" + a.id, "redelegate", { fromAgentId: a.id, label: sub.label, maxEth: sub.maxEth })}
                      >
                        {busy === "re" + a.id ? "…" : "redelegate (A2A)"}
                      </button>
                    </div>
                    <div className="row">
                      <input
                        placeholder={`task for ${a.label}…`}
                        value={prompts[a.id] ?? ""}
                        onChange={(e) => setPrompts({ ...prompts, [a.id]: e.target.value })}
                        onKeyDown={(e) =>
                          e.key === "Enter" && act("run" + a.id, "run", { agentId: a.id, prompt: prompts[a.id] })
                        }
                      />
                      <button
                        disabled={busy !== null}
                        onClick={async () => {
                          await act("run" + a.id, "run", { agentId: a.id, prompt: prompts[a.id] });
                          setPrompts({ ...prompts, [a.id]: "" });
                        }}
                      >
                        {busy === "run" + a.id ? "thinking…" : "run via Venice"}
                      </button>
                    </div>
                  </>
                )}

                {childrenOf(a.id).map((c) => {
                  const cb = budgetFor(c.address);
                  return (
                    <div className="subagent" key={c.id}>
                      <span className="treechar">└─</span> <b>{c.label}</b> <span className="role">· {c.role}</span>{" "}
                      {cb ? <span className="chip ok">slice ≤ {cb.maxEth} ETH</span> : <span className="chip">revoked</span>}
                      <div className="addr">{c.address}</div>
                      {cb && (
                        <div className="row">
                          <input
                            placeholder={`task for ${c.label}…`}
                            value={prompts[c.id] ?? ""}
                            onChange={(e) => setPrompts({ ...prompts, [c.id]: e.target.value })}
                          />
                          <button
                            disabled={busy !== null}
                            onClick={async () => {
                              await act("run" + c.id, "run", { agentId: c.id, prompt: prompts[c.id] });
                              setPrompts({ ...prompts, [c.id]: "" });
                            }}
                          >
                            {busy === "run" + c.id ? "thinking…" : "run"}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </section>

        {/* ---------- right: ledger, runs, logs ---------- */}
        <section className="col">
          <div className="panel">
            <div className="ptitle">PERMISSION LEDGER · ERC-7710 delegations</div>
            {state.delegations.length === 0 && <div className="hintline">no delegations yet — grant an agent a budget.</div>}
            {state.delegations.map((d) => (
              <div className={"deleg " + d.status} key={d.hash}>
                <div className="dline">
                  <b>{d.fromLabel}</b> → <b>{d.toLabel}</b>
                  <span className="chip">≤ {d.maxEth} ETH</span>
                  {d.parentHash && <span className="chip a2a">redelegation</span>}
                  <span className={"chip " + (d.status === "active" ? "ok" : "dead")}>{d.status}</span>
                  {d.status === "active" && (
                    <button className="mini" disabled={busy !== null} onClick={() => act("rv" + d.hash, "revoke", { hash: d.hash })}>
                      revoke
                    </button>
                  )}
                </div>
                <div className="addr">hash {short(d.hash)}{d.parentHash ? ` · authority ${short(d.parentHash)}` : " · authority ROOT"}</div>
              </div>
            ))}
          </div>

          <div className="panel">
            <div className="ptitle">AGENT RUNS · Venice AI</div>
            {state.runs.length === 0 && <div className="hintline">no runs yet — give a budgeted agent a task.</div>}
            {[...state.runs].reverse().map((r) => (
              <div className="run" key={r.id}>
                <div className="dline">
                  <b>{r.agentLabel}</b> <span className="role">· {new Date(r.at).toLocaleTimeString()}</span>
                  {r.offline && <span className="chip dead">offline brain</span>}
                </div>
                <div className="q">▸ {r.prompt}</div>
                <div className="a">{r.output}</div>
              </div>
            ))}
          </div>

          <div className="panel grow">
            <div className="ptitle">BUS LOG</div>
            <div className="logs" ref={logRef}>
              {state.logs.map((l, i) => (
                <div key={i}>
                  <span className="t">{new Date(l.t).toLocaleTimeString()}</span> {l.line}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="foot">
        MetaMask Smart Accounts Kit (DeleGator) · ERC-7710 delegation + redelegation · Venice AI cognition · 1Shot relayer (redemption leg) — built on ClawdOS
      </footer>
    </div>
  );
}
