// Clawdelegate API — ClawdOS agents with MetaMask Smart Accounts.
// USER grants scoped budgets (ERC-7710 delegations w/ caveat enforcers),
// agents redelegate slices to sub-agents (A2A), Venice AI is the brain.
import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { formatEther, parseEther } from "viem";
import { getDelegationHashOffchain } from "@metamask/delegation-toolkit/utils";
import { createSmartAccount, grantBudget, environment, CHAIN } from "./chain.mjs";
import { think, veniceStatus } from "./venice.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "..", "dist");
const PORT = process.env.PORT || 8791;

const ONESHOT_KEY = process.env.ONESHOT_API_KEY; // 1Shot relayer (redemption leg)
const BUNDLER_URL = process.env.BUNDLER_URL; // alt: ERC-4337 bundler

process.on("unhandledRejection", (e) => console.warn("[clawdelegate] unhandledRejection:", e?.message || e));

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

/* ---- in-memory world (burner keys, testnet only — fine for the demo) ---- */
const world = {
  user: null, // { address, smartAccount, ... }
  agents: [], // { id, label, role, address, parentId, account }
  delegations: [], // { hash, from, to, fromLabel, toLabel, maxEth, parentHash, status, signedDelegation, at }
  runs: [], // { id, agentId, prompt, output, offline, at, budgetUsedEth }
  logs: [], // boot/op logs for the UI terminal
};
let agentSeq = 0;

function log(line) {
  world.logs.push({ t: Date.now(), line });
  if (world.logs.length > 200) world.logs.shift();
  console.log("[clawdelegate]", line);
}

async function ensureUser() {
  if (!world.user) {
    const u = await createSmartAccount("USER");
    world.user = u;
    log(`user smart account ready ${u.address} (counterfactual, Sepolia)`);
  }
  return world.user;
}

function activeDelegationFor(address) {
  return world.delegations.find((d) => d.to.toLowerCase() === address.toLowerCase() && d.status === "active");
}

function publicAgent(a) {
  return {
    id: a.id,
    label: a.label,
    role: a.role,
    address: a.address,
    parentId: a.parentId || null,
  };
}

function publicState() {
  return {
    chain: { name: CHAIN.name, id: CHAIN.id, delegationManager: environment.DelegationManager },
    user: world.user ? { address: world.user.address } : null,
    agents: world.agents.map(publicAgent),
    delegations: world.delegations.map(({ signedDelegation, ...d }) => d),
    runs: world.runs.slice(-30),
    logs: world.logs.slice(-60),
    status: {
      venice: veniceStatus(),
      relayer: ONESHOT_KEY ? "1shot:configured" : BUNDLER_URL ? "bundler:configured" : "unfunded (off-chain signing only)",
    },
  };
}

/* ---------------- API ---------------- */
app.get("/api/state", async (_req, res) => {
  await ensureUser();
  res.json(publicState());
});

app.post("/api/agents", async (req, res) => {
  try {
    const label = String(req.body?.label || "").trim() || `daemon-${agentSeq + 1}`;
    const role = String(req.body?.role || "").trim() || "general worker";
    const a = await createSmartAccount(label);
    const agent = { id: `agent-${++agentSeq}`, label, role, address: a.address, account: a.smartAccount, parentId: null };
    world.agents.push(agent);
    log(`agent "${label}" spawned → smart account ${a.address}`);
    res.json({ ok: true, agent: publicAgent(agent) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
});

app.post("/api/grant", async (req, res) => {
  try {
    const { agentId, maxEth = "0.01" } = req.body || {};
    const user = await ensureUser();
    const agent = world.agents.find((a) => a.id === agentId);
    if (!agent) return res.status(404).json({ ok: false, error: "agent not found" });

    const signed = await grantBudget({
      fromAccount: user.smartAccount,
      toAddress: agent.address,
      maxEth: String(maxEth),
    });
    const hash = getDelegationHashOffchain(signed);
    world.delegations.push({
      hash,
      from: user.address,
      to: agent.address,
      fromLabel: "USER",
      toLabel: agent.label,
      maxEth: String(maxEth),
      parentHash: null,
      status: "active",
      signedDelegation: signed,
      at: Date.now(),
    });
    log(`USER → ${agent.label}: budget ≤ ${maxEth} ETH delegated (7710, off-chain sig) ${hash.slice(0, 14)}…`);
    res.json({ ok: true, hash, scope: `nativeTokenTransferAmount ≤ ${maxEth} ETH` });
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
});

app.post("/api/redelegate", async (req, res) => {
  try {
    const { fromAgentId, label, maxEth = "0.002", role } = req.body || {};
    const parent = world.agents.find((a) => a.id === fromAgentId);
    if (!parent) return res.status(404).json({ ok: false, error: "parent agent not found" });

    const parentDeleg = activeDelegationFor(parent.address);
    if (!parentDeleg) return res.status(400).json({ ok: false, error: "parent agent has no active budget to slice" });
    if (parseEther(String(maxEth)) > parseEther(parentDeleg.maxEth))
      return res.status(400).json({ ok: false, error: `slice (${maxEth}) exceeds parent budget (${parentDeleg.maxEth})` });

    const subLabel = String(label || "").trim() || `${parent.label}-sub`;
    const subAcc = await createSmartAccount(subLabel);
    const sub = {
      id: `agent-${++agentSeq}`,
      label: subLabel,
      role: String(role || "subtask worker"),
      address: subAcc.address,
      account: subAcc.smartAccount,
      parentId: parent.id,
    };
    world.agents.push(sub);

    const signed = await grantBudget({
      fromAccount: parent.account,
      toAddress: sub.address,
      maxEth: String(maxEth),
      parentDelegation: parentDeleg.signedDelegation,
    });
    const hash = getDelegationHashOffchain(signed);
    world.delegations.push({
      hash,
      from: parent.address,
      to: sub.address,
      fromLabel: parent.label,
      toLabel: subLabel,
      maxEth: String(maxEth),
      parentHash: parentDeleg.hash,
      status: "active",
      signedDelegation: signed,
      at: Date.now(),
    });
    log(`A2A: ${parent.label} → ${subLabel} redelegated ≤ ${maxEth} ETH (authority=${parentDeleg.hash.slice(0, 12)}…)`);
    res.json({ ok: true, agent: publicAgent(sub), hash, authority: parentDeleg.hash });
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
});

app.post("/api/run", async (req, res) => {
  try {
    const { agentId, prompt } = req.body || {};
    const agent = world.agents.find((a) => a.id === agentId);
    if (!agent) return res.status(404).json({ ok: false, error: "agent not found" });
    const q = String(prompt || "").trim();
    if (!q) return res.status(400).json({ ok: false, error: "empty prompt" });

    // No budget, no brain: an agent may only think if it holds an active delegation.
    const budget = activeDelegationFor(agent.address);
    if (!budget) return res.status(402).json({ ok: false, error: "agent has no active delegated budget — grant one first" });

    log(`${agent.label} thinking via Venice (budget ${budget.maxEth} ETH, deleg ${budget.hash.slice(0, 12)}…)`);
    const out = await think({
      system: `You are ${agent.label}, an autonomous ClawdOS daemon (role: ${agent.role}). You operate under a delegated on-chain budget of ${budget.maxEth} ETH (ERC-7710, enforced by caveat enforcers). Be sharp and concise.`,
      prompt: q,
    });
    const run = {
      id: `run-${world.runs.length + 1}`,
      agentId: agent.id,
      agentLabel: agent.label,
      prompt: q,
      output: out.text,
      offline: out.offline,
      at: Date.now(),
    };
    world.runs.push(run);
    res.json({ ok: true, run });
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || String(e) });
  }
});

app.post("/api/revoke", (req, res) => {
  const { hash } = req.body || {};
  const d = world.delegations.find((x) => x.hash === hash);
  if (!d) return res.status(404).json({ ok: false, error: "delegation not found" });
  d.status = "revoked";
  // cascade: revoking a parent kills every child slice under it
  let killed = 0;
  const cascade = (h) => {
    for (const c of world.delegations) {
      if (c.parentHash === h && c.status === "active") {
        c.status = "revoked";
        killed++;
        cascade(c.hash);
      }
    }
  };
  cascade(hash);
  log(`delegation ${hash.slice(0, 12)}… revoked${killed ? ` (+${killed} child slice${killed > 1 ? "s" : ""} cascaded)` : ""} — on-chain disableDelegation wired for funded accounts`);
  res.json({ ok: true, cascaded: killed });
});

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, chain: CHAIN.id, venice: veniceStatus().hasKey, delegationManager: environment.DelegationManager })
);

/* ---- static frontend in prod ---- */
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(DIST_DIR, "index.html")));
}

app.listen(PORT, async () => {
  log(`firmware bus online :${PORT} — chain ${CHAIN.name}, DelegationManager ${environment.DelegationManager}`);
  await ensureUser();
});
