// Day-1 proof: User → Agent scoped delegation, Agent → SubAgent REdelegation.
// All off-chain signed (zero gas), grounded in Sepolia DeleGator environment.
import { createSmartAccount, grantBudget, environment, CHAIN } from "./chain.mjs";
import { getDelegationHashOffchain } from "@metamask/delegation-toolkit/utils";

const log = (...a) => console.log(...a);

log("⌁ Clawdelegate Day-1 proof — chain:", CHAIN.name, `(id ${CHAIN.id})`);
log("  DelegationManager:", environment.DelegationManager);
log("");

// 1. Three MetaMask Smart Accounts (counterfactual, no gas)
const user = await createSmartAccount("USER");
const agent = await createSmartAccount("AGENT (Clawdaemon)");
const sub = await createSmartAccount("SUB-AGENT (worker)");
for (const a of [user, agent, sub]) log(`  [SA] ${a.label.padEnd(22)} ${a.address}`);
log("");

// 2. User grants the agent a scoped budget: max 0.01 ETH native spend
const rootDelegation = await grantBudget({
  fromAccount: user.smartAccount,
  toAddress: agent.address,
  maxEth: "0.01",
});
log("  [7710] USER → AGENT delegation signed");
log("         scope: nativeTokenTransferAmount ≤ 0.01 ETH");
log("         hash :", getDelegationHashOffchain(rootDelegation));
log("         sig  :", rootDelegation.signature.slice(0, 24) + "…");
log("");

// 3. A2A: agent REdelegates a slice (0.002 ETH) to the sub-agent
const redelegation = await grantBudget({
  fromAccount: agent.smartAccount,
  toAddress: sub.address,
  maxEth: "0.002",
  parentDelegation: rootDelegation,
});
log("  [7710] AGENT → SUB-AGENT redelegation signed (authority = parent hash)");
log("         scope: nativeTokenTransferAmount ≤ 0.002 ETH");
log("         authority:", redelegation.authority);
log("         hash     :", getDelegationHashOffchain(redelegation));
log("         sig      :", redelegation.signature.slice(0, 24) + "…");
log("");

const authorityOk =
  redelegation.authority.toLowerCase() === getDelegationHashOffchain(rootDelegation).toLowerCase();
log(authorityOk ? "✅ A2A chain VALID — redelegation authority == parent delegation hash" : "❌ authority mismatch");
log("✅ zero gas used — enforcement happens on-chain at redemption via caveat enforcers");
