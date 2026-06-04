import type { AppConfig, EvmChainName } from "../types/index.js";

export const RLUSD_ACTIVE_EVM_CHAINS: readonly EvmChainName[] = [
  "ethereum",
  "base",
  "optimism",
  "ink",
  "unichain",
];

export function isActiveRlusdEvmChain(chain: EvmChainName): boolean {
  return RLUSD_ACTIVE_EVM_CHAINS.includes(chain);
}

export function assertActiveRlusdEvmChain(chain: EvmChainName): void {
  if (!isActiveRlusdEvmChain(chain)) {
    throw new Error(
      `RLUSD on ${chain} is not enabled in this CLI. Supported EVM chains: ${RLUSD_ACTIVE_EVM_CHAINS.join(", ")}.`,
    );
  }
}

export function getActiveRlusdEvmChains(): EvmChainName[] {
  return [...RLUSD_ACTIVE_EVM_CHAINS];
}

export function getRlusdContractAddress(
  chain: EvmChainName,
  config: AppConfig,
): `0x${string}` {
  assertActiveRlusdEvmChain(chain);
  const address =
    config.rlusd.evm_contracts?.[chain] ??
    (chain === "ethereum" ? config.rlusd.eth_contract : undefined);

  if (!address) {
    throw new Error(
      `RLUSD contract for ${chain} is not configured for ${config.environment}. Mainnet deployments are available for ethereum, base, optimism, ink, and unichain; testnet currently supports ethereum only.`,
    );
  }

  return address as `0x${string}`;
}

export function getChainlinkOracleAddress(
  chain: EvmChainName,
  config: AppConfig,
): `0x${string}` {
  if (chain !== "ethereum") {
    throw new Error("Chainlink RLUSD/USD oracle is only configured on ethereum.");
  }
  return config.rlusd.chainlink_oracle as `0x${string}`;
}
