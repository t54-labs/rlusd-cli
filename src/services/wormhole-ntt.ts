import {
  RLUSD_ETH_CONTRACT_MAINNET,
  RLUSD_EVM_L2_CONTRACT_MAINNET,
} from "../config/constants.js";
import type { EvmChainName } from "../types/index.js";

export const WORMHOLE_SCAN_URL = "https://wormholescan.io/";
export const WORMHOLE_DOCS_URL = "https://docs.wormhole.com/";
export const WORMHOLESCAN_API_BASE_URL = "https://api.wormholescan.io/api/v1";

const RLUSD_NTT_MANAGER = "0x2a71afb11F4633A2681EAa19A01C47990f67E938";
const RLUSD_NTT_TRANSCEIVER = "0x7B17Afd3A51ca042cB70A8A334BC4f171fd74089";

export type WormholeRlusdChainName = Extract<
  EvmChainName,
  "ethereum" | "base" | "optimism" | "ink" | "unichain"
>;

export interface WormholeNttLimit {
  type: "inbound" | "outbound" | string;
  blockchain: string;
  wormhole_chain_id: number;
  amount: string;
  base_amount?: string;
}

export interface WormholeRlusdNttChain {
  chain: WormholeRlusdChainName;
  display_name: string;
  wormhole_chain_id: number;
  token_address: string;
  token_symbol: "RLUSD";
  token_decimals: number;
  manager_address: string;
  transceiver_address: string;
  mode: string;
  version: string;
  total_supply?: string;
  limits: WormholeNttLimit[];
}

export interface WormholeRlusdNttDeployment {
  source: "static" | "wormholescan";
  fetched_at: string;
  home: WormholeRlusdNttChain;
  peers: WormholeRlusdNttChain[];
  warnings: string[];
}

export interface WormholeRlusdRoute {
  from: WormholeRlusdChainName;
  to: WormholeRlusdChainName;
  from_wormhole_chain_id: number;
  to_wormhole_chain_id: number;
  from_token: string;
  to_token: string;
  source_manager: string;
  source_transceiver: string;
  mode: string;
  source_outbound_limit?: string;
  destination_inbound_limit?: string;
}

export interface WormholeRlusdEstimate {
  route: WormholeRlusdRoute;
  amount: string;
  token: "RLUSD";
  decimals: number;
  transfer_modes: Array<"manual" | "executor">;
  expected_flow: string[];
  warnings: string[];
  links: {
    wormholescan: string;
    docs: string;
  };
}

interface WormholescanLimit {
  type: string;
  blockchain: string;
  wormholeChainId: number;
  amount: string;
  baseAmount?: string;
}

interface WormholescanNttEntry {
  blockchain: string;
  wormholeChainId: number;
  mode: string;
  manager: {
    address: string;
    version: string;
    limits?: WormholescanLimit[];
    transceivers?: Array<{ address: string; type: string; index?: number }>;
  };
  token: {
    address: string;
    decimals: number;
    symbol: string;
    totalSupply?: string;
  };
}

interface WormholescanNttDetail {
  home: WormholescanNttEntry;
  peers?: WormholescanNttEntry[];
}

export interface WormholescanOperation {
  id?: string;
  emitterChain?: number;
  sequence?: string;
  content?: {
    standarizedProperties?: {
      fromChain?: number;
      toChain?: number;
      fromAddress?: string;
      toAddress?: string;
      amount?: string;
      tokenAddress?: string;
    };
  };
  sourceChain?: {
    chainId?: number;
    timestamp?: string;
    status?: string;
    transaction?: { txHash?: string };
  };
  targetChain?: {
    chainId?: number;
    timestamp?: string;
    status?: string;
    transaction?: { txHash?: string };
  };
  vaa?: unknown;
}

export interface WormholeRlusdStatus {
  id: string;
  status: "completed" | "emitted" | "in_progress" | "unknown";
  operation?: WormholescanOperation;
  message?: string;
  wormholescan: string;
}

const CHAIN_BY_BLOCKCHAIN: Record<string, WormholeRlusdChainName> = {
  Ethereum: "ethereum",
  Base: "base",
  Optimism: "optimism",
  Ink: "ink",
  Unichain: "unichain",
};

const DISPLAY_NAMES: Record<WormholeRlusdChainName, string> = {
  ethereum: "Ethereum",
  base: "Base",
  optimism: "Optimism",
  ink: "Ink",
  unichain: "Unichain",
};

const WORMHOLE_CHAIN_IDS: Record<WormholeRlusdChainName, number> = {
  ethereum: 2,
  base: 30,
  optimism: 24,
  ink: 46,
  unichain: 44,
};

const STATIC_OUTBOUND_LIMITS: Record<WormholeRlusdChainName, string> = {
  ethereum: "15000000",
  base: "1000000",
  optimism: "1000000",
  ink: "1000000",
  unichain: "1000000",
};

const STATIC_INBOUND_LIMITS: Record<
  WormholeRlusdChainName,
  Partial<Record<WormholeRlusdChainName, string>>
> = {
  ethereum: {
    base: "5000000",
    optimism: "1000000",
    ink: "1000000",
    unichain: "1000000",
  },
  base: {
    ethereum: "5000000",
    optimism: "1000000",
    ink: "1000000",
    unichain: "1000000",
  },
  optimism: {
    ethereum: "5000000",
    base: "5000000",
    ink: "1000000",
    unichain: "1000000",
  },
  ink: {
    ethereum: "5000000",
    base: "5000000",
    optimism: "1000000",
    unichain: "1000000",
  },
  unichain: {
    ethereum: "5000000",
    base: "5000000",
    optimism: "1000000",
    ink: "1000000",
  },
};

function buildStaticChain(chain: WormholeRlusdChainName, totalSupply?: string): WormholeRlusdNttChain {
  const inboundLimits = Object.entries(STATIC_INBOUND_LIMITS[chain]).map(
    ([sourceChain, amount]) => ({
      type: "inbound",
      blockchain: DISPLAY_NAMES[sourceChain as WormholeRlusdChainName],
      wormhole_chain_id: WORMHOLE_CHAIN_IDS[sourceChain as WormholeRlusdChainName],
      amount: amount as string,
    }),
  );

  return {
    chain,
    display_name: DISPLAY_NAMES[chain],
    wormhole_chain_id: WORMHOLE_CHAIN_IDS[chain],
    token_address: chain === "ethereum" ? RLUSD_ETH_CONTRACT_MAINNET : RLUSD_EVM_L2_CONTRACT_MAINNET,
    token_symbol: "RLUSD",
    token_decimals: 18,
    manager_address: RLUSD_NTT_MANAGER,
    transceiver_address: RLUSD_NTT_TRANSCEIVER,
    mode: "burning",
    version: "1.1.0",
    total_supply: totalSupply,
    limits: [
      {
        type: "outbound",
        blockchain: DISPLAY_NAMES[chain],
        wormhole_chain_id: WORMHOLE_CHAIN_IDS[chain],
        amount: STATIC_OUTBOUND_LIMITS[chain],
      },
      ...inboundLimits,
    ],
  };
}

export function getStaticRlusdNttDeployment(): WormholeRlusdNttDeployment {
  return {
    source: "static",
    fetched_at: new Date().toISOString(),
    home: buildStaticChain("ethereum"),
    peers: [
      buildStaticChain("base"),
      buildStaticChain("optimism"),
      buildStaticChain("ink"),
      buildStaticChain("unichain"),
    ],
    warnings: [
      "Using bundled RLUSD NTT metadata. Run with live metadata where possible before executing production operations.",
    ],
  };
}

function normalizeLimit(limit: WormholescanLimit): WormholeNttLimit {
  return {
    type: limit.type,
    blockchain: limit.blockchain,
    wormhole_chain_id: limit.wormholeChainId,
    amount: limit.amount,
    base_amount: limit.baseAmount,
  };
}

function normalizeEntry(entry: WormholescanNttEntry): WormholeRlusdNttChain | null {
  const chain = CHAIN_BY_BLOCKCHAIN[entry.blockchain];
  if (!chain) return null;

  return {
    chain,
    display_name: entry.blockchain,
    wormhole_chain_id: entry.wormholeChainId,
    token_address: entry.token.address,
    token_symbol: "RLUSD",
    token_decimals: entry.token.decimals,
    manager_address: entry.manager.address,
    transceiver_address: entry.manager.transceivers?.[0]?.address ?? "",
    mode: entry.mode,
    version: entry.manager.version,
    total_supply: entry.token.totalSupply,
    limits: (entry.manager.limits ?? []).map(normalizeLimit),
  };
}

function normalizeDeployment(detail: WormholescanNttDetail): WormholeRlusdNttDeployment {
  const home = normalizeEntry(detail.home);
  if (!home) {
    throw new Error("Wormholescan RLUSD NTT response did not include an Ethereum home deployment.");
  }

  return {
    source: "wormholescan",
    fetched_at: new Date().toISOString(),
    home,
    peers: (detail.peers ?? [])
      .map(normalizeEntry)
      .filter((entry): entry is WormholeRlusdNttChain => entry !== null),
    warnings: [],
  };
}

async function fetchJson<T>(path: string, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${WORMHOLESCAN_API_BASE_URL}${path}`, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Wormholescan API returned ${response.status} for ${path}.`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchRlusdNttDeployment(options?: {
  live?: boolean;
}): Promise<WormholeRlusdNttDeployment> {
  if (options?.live === false) {
    return getStaticRlusdNttDeployment();
  }

  try {
    const detail = await fetchJson<WormholescanNttDetail>(
      `/ntt/token/${WORMHOLE_CHAIN_IDS.ethereum}/${RLUSD_ETH_CONTRACT_MAINNET.toLowerCase()}`,
    );
    return normalizeDeployment(detail);
  } catch (error) {
    const fallback = getStaticRlusdNttDeployment();
    fallback.warnings.unshift(
      `Live Wormholescan metadata unavailable: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return fallback;
  }
}

export function getAllDeploymentChains(
  deployment: WormholeRlusdNttDeployment,
): WormholeRlusdNttChain[] {
  return [deployment.home, ...deployment.peers];
}

export function normalizeWormholeRlusdChain(input: string): WormholeRlusdChainName {
  const normalized = input.trim().toLowerCase();
  if (normalized === "eth") return "ethereum";
  if (["ethereum", "base", "optimism", "ink", "unichain"].includes(normalized)) {
    return normalized as WormholeRlusdChainName;
  }
  throw new Error(
    `Unsupported RLUSD NTT chain '${input}'. Supported chains: ethereum, base, optimism, ink, unichain.`,
  );
}

function findChain(
  deployment: WormholeRlusdNttDeployment,
  chain: WormholeRlusdChainName,
): WormholeRlusdNttChain {
  const found = getAllDeploymentChains(deployment).find((entry) => entry.chain === chain);
  if (!found) {
    throw new Error(`RLUSD NTT metadata for ${chain} is not available.`);
  }
  return found;
}

function getLimitAmount(
  chain: WormholeRlusdNttChain,
  type: "inbound" | "outbound",
  counterparty: WormholeRlusdNttChain,
): string | undefined {
  return chain.limits.find(
    (limit) =>
      limit.type === type &&
      (limit.wormhole_chain_id === counterparty.wormhole_chain_id ||
        limit.blockchain.toLowerCase() === counterparty.display_name.toLowerCase()),
  )?.amount;
}

export function listRlusdNttRoutes(
  deployment: WormholeRlusdNttDeployment,
): WormholeRlusdRoute[] {
  const chains = getAllDeploymentChains(deployment);
  const routes: WormholeRlusdRoute[] = [];

  for (const from of chains) {
    for (const to of chains) {
      if (from.chain === to.chain) continue;
      routes.push({
        from: from.chain,
        to: to.chain,
        from_wormhole_chain_id: from.wormhole_chain_id,
        to_wormhole_chain_id: to.wormhole_chain_id,
        from_token: from.token_address,
        to_token: to.token_address,
        source_manager: from.manager_address,
        source_transceiver: from.transceiver_address,
        mode: from.mode,
        source_outbound_limit: getLimitAmount(from, "outbound", from),
        destination_inbound_limit: getLimitAmount(to, "inbound", from),
      });
    }
  }

  return routes;
}

export function estimateRlusdNttTransfer(input: {
  deployment: WormholeRlusdNttDeployment;
  from: string;
  to: string;
  amount: string;
}): WormholeRlusdEstimate {
  const from = normalizeWormholeRlusdChain(input.from);
  const to = normalizeWormholeRlusdChain(input.to);
  if (from === to) {
    throw new Error("Bridge source and destination must be different chains.");
  }

  const source = findChain(input.deployment, from);
  const destination = findChain(input.deployment, to);
  const route = listRlusdNttRoutes(input.deployment).find(
    (candidate) => candidate.from === source.chain && candidate.to === destination.chain,
  );
  if (!route) {
    throw new Error(`RLUSD NTT route ${from} -> ${to} is not available.`);
  }

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Bridge amount must be a positive number.");
  }

  const warnings = [...input.deployment.warnings];
  const sourceLimit = route.source_outbound_limit ? Number(route.source_outbound_limit) : undefined;
  const destinationLimit = route.destination_inbound_limit ? Number(route.destination_inbound_limit) : undefined;
  if (sourceLimit !== undefined && amount > sourceLimit) {
    warnings.push(`Amount exceeds source outbound limit (${route.source_outbound_limit} RLUSD).`);
  }
  if (destinationLimit !== undefined && amount > destinationLimit) {
    warnings.push(`Amount exceeds destination inbound limit (${route.destination_inbound_limit} RLUSD).`);
  }

  return {
    route,
    amount: input.amount,
    token: "RLUSD",
    decimals: source.token_decimals,
    transfer_modes: ["manual", "executor"],
    expected_flow: [
      "Source chain NTT manager burns RLUSD.",
      "Wormhole guardians observe the source chain message.",
      "Destination chain NTT manager mints RLUSD to the recipient after VAA delivery.",
    ],
    warnings,
    links: {
      wormholescan: WORMHOLE_SCAN_URL,
      docs: WORMHOLE_DOCS_URL,
    },
  };
}

function operationMatchesId(operation: WormholescanOperation, id: string): boolean {
  const normalized = id.toLowerCase();
  return [
    operation.id,
    operation.sequence,
    operation.sourceChain?.transaction?.txHash,
    operation.targetChain?.transaction?.txHash,
  ]
    .filter((value): value is string => typeof value === "string")
    .some((value) => value.toLowerCase() === normalized);
}

function getOperationStatus(operation: WormholescanOperation): WormholeRlusdStatus["status"] {
  if (operation.targetChain) return "completed";
  if (operation.vaa) return "emitted";
  if (operation.sourceChain) return "in_progress";
  return "unknown";
}

export async function fetchRlusdNttOperations(options?: {
  address?: string;
  pageSize?: number;
}): Promise<WormholescanOperation[]> {
  const params = new URLSearchParams({
    address: options?.address ?? RLUSD_NTT_TRANSCEIVER,
    pageSize: String(options?.pageSize ?? 20),
  });
  const response = await fetchJson<{ operations?: WormholescanOperation[] }>(
    `/operations?${params.toString()}`,
  );
  return response.operations ?? [];
}

export async function getRlusdNttStatus(id: string): Promise<WormholeRlusdStatus> {
  try {
    const operations = await fetchRlusdNttOperations({ pageSize: 50 });
    const operation = operations.find((candidate) => operationMatchesId(candidate, id));
    if (!operation) {
      return {
        id,
        status: "unknown",
        message: "No matching RLUSD NTT operation found in recent Wormholescan operations.",
        wormholescan: WORMHOLE_SCAN_URL,
      };
    }
    return {
      id,
      status: getOperationStatus(operation),
      operation,
      wormholescan: WORMHOLE_SCAN_URL,
    };
  } catch (error) {
    return {
      id,
      status: "unknown",
      message: error instanceof Error ? error.message : "Unable to query Wormholescan operations.",
      wormholescan: WORMHOLE_SCAN_URL,
    };
  }
}
