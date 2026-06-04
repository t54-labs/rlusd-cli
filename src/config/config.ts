import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { parse as yamlParse, stringify as yamlStringify } from "yaml";
import type {
  AppConfig,
  NetworkEnvironment,
  ChainName,
  OutputFormat,
  ChainContracts,
  FaucetConfig,
} from "../types/index.js";
import {
  RLUSD_XRPL_ISSUER,
  RLUSD_XRPL_ISSUER_TESTNET,
  RLUSD_XRPL_CURRENCY_HEX,
  RLUSD_ETH_CONTRACT_MAINNET,
  RLUSD_ETH_CONTRACT_TESTNET,
  RLUSD_EVM_CONTRACTS_MAINNET,
  RLUSD_EVM_CONTRACTS_TESTNET,
  RLUSD_ETH_DECIMALS,
  CHAINLINK_RLUSD_USD_ORACLE,
  CONFIG_DIR,
  CONFIG_FILE,
  PLANS_DIR,
  WALLETS_DIR,
  DEFAULT_PRICE_API,
  DEFAULT_CONTRACTS,
  DEFAULT_FAUCET,
} from "./constants.js";
import { getNetworkPreset, isValidNetwork } from "./networks.js";

const RUNTIME_NETWORK_ENV = "RLUSD_RUNTIME_NETWORK";
const RUNTIME_OUTPUT_ENV = "RLUSD_RUNTIME_OUTPUT";
const RUNTIME_CHAIN_ENV = "RLUSD_RUNTIME_CHAIN";

export function getConfigDir(): string {
  return join(homedir(), CONFIG_DIR);
}

export function getConfigPath(): string {
  return join(getConfigDir(), CONFIG_FILE);
}

export function getWalletsDir(): string {
  return join(getConfigDir(), WALLETS_DIR);
}

export function getPlansDir(): string {
  return join(getConfigDir(), PLANS_DIR);
}

function mergeChains(
  defaults: Record<string, { websocket?: string; json_rpc?: string; rpc?: string; default_wallet?: string }>,
  overrides?: Record<string, { websocket?: string; json_rpc?: string; rpc?: string; default_wallet?: string }>,
): Record<string, { websocket?: string; json_rpc?: string; rpc?: string; default_wallet?: string }> {
  if (!overrides) return defaults;

  const merged = { ...defaults };
  for (const [chain, chainOverrides] of Object.entries(overrides)) {
    merged[chain] = { ...(defaults[chain] ?? {}), ...chainOverrides };
  }
  return merged;
}

function sanitizeFaucetConfig(
  faucet: Partial<AppConfig["faucet"]> | undefined,
): FaucetConfig {
  return {
    xrpl_testnet: faucet?.xrpl_testnet || DEFAULT_FAUCET.xrpl_testnet,
    xrpl_devnet: faucet?.xrpl_devnet || DEFAULT_FAUCET.xrpl_devnet,
  };
}

function createDefaultConfig(env: NetworkEnvironment = "testnet"): AppConfig {
  const preset = getNetworkPreset(env);
  const xrplIssuer = env === "testnet" ? RLUSD_XRPL_ISSUER_TESTNET : RLUSD_XRPL_ISSUER;
  const ethContract =
    env === "testnet" ? RLUSD_ETH_CONTRACT_TESTNET : RLUSD_ETH_CONTRACT_MAINNET;
  const evmContracts =
    env === "mainnet" ? RLUSD_EVM_CONTRACTS_MAINNET : RLUSD_EVM_CONTRACTS_TESTNET;
  return {
    environment: env,
    default_chain: "xrpl",
    output_format: "table",
    chains: preset.chains,
    rlusd: {
      xrpl_issuer: xrplIssuer,
      xrpl_currency: RLUSD_XRPL_CURRENCY_HEX,
      eth_contract: ethContract,
      evm_contracts: { ...evmContracts },
      eth_decimals: RLUSD_ETH_DECIMALS,
      chainlink_oracle: CHAINLINK_RLUSD_USD_ORACLE,
    },
    price_api: { ...DEFAULT_PRICE_API },
    contracts: structuredClone(DEFAULT_CONTRACTS),
    faucet: sanitizeFaucetConfig(DEFAULT_FAUCET),
  };
}

function getRlusdDefaultsForNetwork(env: NetworkEnvironment): AppConfig["rlusd"] {
  const evmContracts =
    env === "mainnet" ? RLUSD_EVM_CONTRACTS_MAINNET : RLUSD_EVM_CONTRACTS_TESTNET;
  return {
    xrpl_issuer: env === "testnet" ? RLUSD_XRPL_ISSUER_TESTNET : RLUSD_XRPL_ISSUER,
    xrpl_currency: RLUSD_XRPL_CURRENCY_HEX,
    eth_contract: env === "testnet" ? RLUSD_ETH_CONTRACT_TESTNET : RLUSD_ETH_CONTRACT_MAINNET,
    evm_contracts: { ...evmContracts },
    eth_decimals: RLUSD_ETH_DECIMALS,
    chainlink_oracle: CHAINLINK_RLUSD_USD_ORACLE,
  };
}

export function ensureConfigDir(): void {
  const configDir = getConfigDir();
  if (!existsSync(configDir)) {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
  }
  const walletsDir = getWalletsDir();
  if (!existsSync(walletsDir)) {
    mkdirSync(walletsDir, { recursive: true, mode: 0o700 });
  }
  const plansDir = getPlansDir();
  if (!existsSync(plansDir)) {
    mkdirSync(plansDir, { recursive: true, mode: 0o700 });
  }
}

function applyRuntimeOverrides(config: AppConfig): AppConfig {
  const runtimeNetwork = process.env[RUNTIME_NETWORK_ENV];
  const runtimeOutput = process.env[RUNTIME_OUTPUT_ENV];
  const runtimeChain = process.env[RUNTIME_CHAIN_ENV];

  if (runtimeNetwork && isValidNetwork(runtimeNetwork)) {
    const preset = getNetworkPreset(runtimeNetwork);
    config = {
      ...config,
      environment: runtimeNetwork,
      chains: mergeChains(config.chains, preset.chains),
      rlusd: {
        ...config.rlusd,
        ...getRlusdDefaultsForNetwork(runtimeNetwork),
      },
    };
  }

  if (
    runtimeOutput &&
    (runtimeOutput === "table" ||
      runtimeOutput === "json" ||
      runtimeOutput === "json-compact")
  ) {
    config = { ...config, output_format: runtimeOutput };
  }

  if (
    runtimeChain &&
    (runtimeChain === "xrpl" ||
      runtimeChain === "ethereum" ||
      runtimeChain === "base" ||
      runtimeChain === "optimism" ||
      runtimeChain === "ink" ||
      runtimeChain === "unichain")
  ) {
    config = { ...config, default_chain: runtimeChain };
  }

  return config;
}

export function loadConfig(): AppConfig {
  const configPath = getConfigPath();

  if (!existsSync(configPath)) {
    const defaultConfig = createDefaultConfig();
    saveConfig(defaultConfig);
    return applyRuntimeOverrides(defaultConfig);
  }

  const raw = readFileSync(configPath, "utf-8");
  const parsed = yamlParse(raw) as Partial<AppConfig>;

  const environment = isValidNetwork(String(parsed.environment))
    ? (parsed.environment as NetworkEnvironment)
    : "testnet";
  const defaultConfig = createDefaultConfig(environment);

  const mergedContracts = { ...defaultConfig.contracts };
  if (parsed.contracts) {
    for (const [chain, overrides] of Object.entries(parsed.contracts)) {
      mergedContracts[chain] = { ...mergedContracts[chain], ...overrides };
    }
  }

  const mergedRlusd = {
    ...defaultConfig.rlusd,
    ...parsed.rlusd,
    evm_contracts: {
      ...(defaultConfig.rlusd.evm_contracts ?? {}),
      ...(parsed.rlusd?.evm_contracts ?? {}),
    },
  };

  return applyRuntimeOverrides({
    ...defaultConfig,
    ...parsed,
    environment,
    chains: mergeChains(defaultConfig.chains, parsed.chains),
    rlusd: mergedRlusd,
    price_api: defaultConfig.price_api
      ? { ...defaultConfig.price_api, ...(parsed.price_api ?? {}) }
      : parsed.price_api,
    contracts: mergedContracts,
    faucet: sanitizeFaucetConfig({
      ...defaultConfig.faucet,
      ...(parsed.faucet ?? {}),
    }),
  });
}

export function resolveConfigForNetwork(network?: NetworkEnvironment): AppConfig {
  const config = loadConfig();
  if (!network || network === config.environment) {
    return config;
  }

  const preset = getNetworkPreset(network);
  return {
    ...config,
    environment: network,
    chains: structuredClone(preset.chains),
    rlusd: {
      ...config.rlusd,
      ...getRlusdDefaultsForNetwork(network),
    },
  };
}

export function saveConfig(config: AppConfig): void {
  ensureConfigDir();
  const configPath = getConfigPath();
  const yamlContent = yamlStringify(config);
  writeFileSync(configPath, yamlContent, { encoding: "utf-8", mode: 0o600 });
}

export function setNetwork(env: NetworkEnvironment): AppConfig {
  const config = loadConfig();
  const preset = getNetworkPreset(env);
  config.environment = env;
  config.chains = mergeChains(config.chains, preset.chains);
  config.rlusd = { ...config.rlusd, ...getRlusdDefaultsForNetwork(env) };
  saveConfig(config);
  return config;
}

export function setChainRpc(chain: ChainName, rpc: string): AppConfig {
  const config = loadConfig();
  if (!config.chains[chain]) {
    config.chains[chain] = {};
  }
  if (chain === "xrpl") {
    config.chains[chain].websocket = rpc;
  } else {
    config.chains[chain].rpc = rpc;
  }
  saveConfig(config);
  return config;
}

export function setDefaultChain(chain: ChainName): AppConfig {
  const config = loadConfig();
  config.default_chain = chain;
  saveConfig(config);
  return config;
}

export function setOutputFormat(format: OutputFormat): AppConfig {
  const config = loadConfig();
  config.output_format = format;
  saveConfig(config);
  return config;
}

export function setPriceApi(updates: { provider?: string; base_url?: string; api_key?: string }): AppConfig {
  const config = loadConfig();
  config.price_api = { ...config.price_api!, ...updates };
  saveConfig(config);
  return config;
}

const VALID_CONTRACT_FIELDS: ReadonlySet<keyof ChainContracts> = new Set([
  "uniswap_router",
  "uniswap_quoter",
  "aave_v3_pool",
  "curve_rlusd_usdc_pool",
]);

export function setContract(chain: ChainName, field: keyof ChainContracts, address: string): AppConfig {
  if (!VALID_CONTRACT_FIELDS.has(field)) {
    throw new Error(`Invalid contract field "${field}". Valid: ${[...VALID_CONTRACT_FIELDS].join(", ")}`);
  }
  const config = loadConfig();
  if (!config.contracts) config.contracts = {};
  if (!config.contracts[chain]) config.contracts[chain] = {};
  config.contracts[chain]![field] = address;
  saveConfig(config);
  return config;
}

export function setFaucetUrl(env: "testnet" | "devnet", url: string): AppConfig {
  const config = loadConfig();
  const faucet = sanitizeFaucetConfig(config.faucet);
  if (env === "testnet") faucet.xrpl_testnet = url;
  else faucet.xrpl_devnet = url;
  config.faucet = faucet;
  saveConfig(config);
  return config;
}
