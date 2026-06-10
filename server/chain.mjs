// Clawdelegate — chain core.
// MetaMask Smart Accounts (DeleGator) + ERC-7710 delegations on Sepolia.
// Agents are server-side daemons (ClawdOS style); each gets a burner EOA signer
// and a counterfactual MetaMask Smart Account. Delegations are signed off-chain
// (zero gas) and enforced on-chain by caveat enforcers at redemption time.
import {
  toMetaMaskSmartAccount,
  Implementation,
  createDelegation,
  getDeleGatorEnvironment,
} from "@metamask/delegation-toolkit";
import { createPublicClient, http, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

export const CHAIN = sepolia;

const RPC_URL = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";

export const publicClient = createPublicClient({
  chain: CHAIN,
  transport: http(RPC_URL),
});

export const environment = getDeleGatorEnvironment(CHAIN.id);

/** Create a burner-signed MetaMask Smart Account (counterfactual — no gas needed). */
export async function createSmartAccount(label) {
  const pk = generatePrivateKey();
  const eoa = privateKeyToAccount(pk);
  const smartAccount = await toMetaMaskSmartAccount({
    client: publicClient,
    implementation: Implementation.Hybrid,
    signer: { account: eoa },
    deployParams: [eoa.address, [], [], []],
    deploySalt: "0x1",
  });
  return { label, pk, eoa, smartAccount, address: smartAccount.address };
}

/**
 * Grant a scoped budget: `from` smart account delegates to `to` address,
 * capped at maxEth native spend (ERC-7710 delegation + caveat enforcer).
 * Off-chain signature — the on-chain NativeTokenTransferAmount enforcer
 * guarantees the cap at redemption.
 */
export async function grantBudget({ fromAccount, toAddress, maxEth, parentDelegation }) {
  const delegation = createDelegation({
    environment,
    from: fromAccount.address,
    to: toAddress,
    scope: { type: "nativeTokenTransferAmount", maxAmount: parseEther(maxEth) },
    ...(parentDelegation ? { parentDelegation } : {}),
  });
  const signature = await fromAccount.signDelegation({ delegation });
  return { ...delegation, signature };
}

export { parseEther };
