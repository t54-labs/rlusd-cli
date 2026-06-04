import { Command } from "commander";
import { inferAgentErrorCode } from "../agent/errors.js";
import { createErrorEnvelope, createSuccessEnvelope } from "../agent/envelope.js";
import { RLUSD_ERC20_ABI } from "../abi/rlusd-erc20.js";
import { getEvmPublicClient, getViemChain } from "../clients/evm-client.js";
import { loadConfig, resolveConfigForNetwork } from "../config/config.js";
import { createPreparedPlan, loadPreparedPlan } from "../plans/index.js";
import { decryptEvmPrivateKey } from "../wallet/evm-wallet.js";
import { isXrplWallet, resolveWalletForChain } from "../wallet/manager.js";
import { getWalletPasswordEnvVarName, resolveWalletPassword } from "../utils/secrets.js";
import { toErc20Units } from "../utils/amounts.js";
import { logger } from "../utils/logger.js";
import { formatOutput } from "../utils/format.js";
import type { OutputFormat, StoredEvmWallet } from "../types/index.js";
import { createWalletClient, encodeFunctionData, formatEther, getAddress, http, isAddress, padHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  WORMHOLE_DOCS_URL,
  WORMHOLE_SCAN_URL,
  estimateRlusdNttTransfer,
  fetchRlusdNttDeployment,
  fetchRlusdNttOperations,
  getAllDeploymentChains,
  getRlusdNttStatus,
  listRlusdNttRoutes,
  normalizeWormholeRlusdChain,
} from "../services/wormhole-ntt.js";

const NTT_MANAGER_TRANSFER_ABI = [
  {
    type: "function",
    name: "quoteDeliveryPrice",
    inputs: [
      { name: "recipientChain", type: "uint16" },
      { name: "transceiverInstructions", type: "bytes" },
    ],
    outputs: [
      { name: "deliveryQuotes", type: "uint256[]" },
      { name: "totalPrice", type: "uint256" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "transfer",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "recipientChain", type: "uint16" },
      { name: "recipient", type: "bytes32" },
      { name: "refundAddress", type: "bytes32" },
      { name: "shouldQueue", type: "bool" },
      { name: "transceiverInstructions", type: "bytes" },
    ],
    outputs: [{ name: "sequence", type: "uint64" }],
    stateMutability: "payable",
  },
] as const;

const DEFAULT_TRANSCEIVER_INSTRUCTIONS = "0x00" as const;

function resolveOutputFormat(program: Command): OutputFormat {
  const config = loadConfig();
  return (program.opts().output as OutputFormat) || config.output_format;
}

function isXrplChain(name: string | undefined): boolean {
  if (name === undefined || name === "") {
    return false;
  }
  return name.trim().toLowerCase() === "xrpl";
}

function assertNoXrplBridge(from: string | undefined, to: string | undefined): void {
  if (isXrplChain(from) || isXrplChain(to)) {
    throw new Error(
      "XRPL L1 bridging is not supported by Wormhole NTT. This CLI supports RLUSD NTT routes across ethereum, base, optimism, ink, and unichain.",
    );
  }
}

function toWormholeAddress(address: string): `0x${string}` {
  if (!isAddress(address)) {
    throw new Error(`Invalid EVM address: ${address}`);
  }
  return padHex(getAddress(address), { size: 32 });
}

function emitPayload(
  program: Command,
  command: string,
  payload: Record<string, unknown> | Array<Record<string, unknown>>,
  tableHeaders?: string[],
  warnings: string[] = [],
): void {
  const format = resolveOutputFormat(program);
  if (format === "json" || format === "json-compact") {
    logger.raw(
      formatOutput(
        createSuccessEnvelope({
          command,
          chain: "wormhole-mainnet",
          timestamp: new Date().toISOString(),
          data: payload,
          warnings,
        }) as unknown as Record<string, unknown>,
        format,
      ),
    );
    return;
  }
  logger.raw(formatOutput(payload, format, tableHeaders));
}

function emitBridgeError(program: Command, command: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  const format = resolveOutputFormat(program);
  if (format === "json" || format === "json-compact") {
    logger.raw(
      formatOutput(
        createErrorEnvelope({
          command,
          chain: "wormhole-mainnet",
          timestamp: new Date().toISOString(),
          code: inferAgentErrorCode(message),
          message,
        }) as unknown as Record<string, unknown>,
        format,
      ),
    );
    process.exitCode = 1;
    return;
  }

  logger.error(message);
  process.exitCode = 1;
}

async function loadDeployment(live?: boolean) {
  return fetchRlusdNttDeployment({ live: Boolean(live) });
}

async function quoteNttDeliveryPrice(input: {
  from: string;
  manager: `0x${string}`;
  recipientChainId: number;
}): Promise<{ deliveryQuotes: string[]; totalPriceWei: string; totalPriceEth: string }> {
  const sourceChain = normalizeWormholeRlusdChain(input.from);
  const client = getEvmPublicClient(sourceChain, "mainnet");
  const [deliveryQuotes, totalPrice] = await client.readContract({
    address: input.manager,
    abi: NTT_MANAGER_TRANSFER_ABI,
    functionName: "quoteDeliveryPrice",
    args: [input.recipientChainId, DEFAULT_TRANSCEIVER_INSTRUCTIONS],
  });

  return {
    deliveryQuotes: deliveryQuotes.map((quote) => quote.toString()),
    totalPriceWei: totalPrice.toString(),
    totalPriceEth: formatEther(totalPrice),
  };
}

function requireIntentString(
  intent: Record<string, unknown>,
  key: string,
  command: string,
): string {
  const value = intent[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Prepared plan is missing required intent field '${key}' for ${command}.`);
  }
  return value;
}

function requireBridgeStep(
  intent: Record<string, unknown>,
  action: "approve" | "ntt_transfer",
): Record<string, unknown> {
  const steps = intent.steps;
  if (!Array.isArray(steps)) {
    throw new Error("Prepared bridge plan is missing intent.steps.");
  }
  const step = steps.find(
    (candidate): candidate is Record<string, unknown> =>
      Boolean(candidate) &&
      typeof candidate === "object" &&
      !Array.isArray(candidate) &&
      (candidate as Record<string, unknown>).action === action,
  );
  if (!step) {
    throw new Error(`Prepared bridge plan is missing '${action}' step.`);
  }
  return step;
}

function requireTxField(step: Record<string, unknown>, key: "to" | "data" | "value"): string {
  const value = step[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Prepared bridge step is missing '${key}'.`);
  }
  return value;
}

export function registerBridgeCommand(program: Command): void {
  const bridgeCmd = program
    .command("bridge")
    .description("RLUSD cross-chain metadata and routing via Wormhole NTT");

  bridgeCmd
    .command("routes")
    .description("List supported RLUSD Wormhole NTT routes")
    .option("--live", "query live Wormholescan metadata instead of bundled metadata")
    .action(async (opts: { live?: boolean }) => {
      try {
        const deployment = await loadDeployment(opts.live);
        const routes = listRlusdNttRoutes(deployment).map((route) => ({
          from: route.from,
          to: route.to,
          from_wormhole_chain_id: route.from_wormhole_chain_id,
          to_wormhole_chain_id: route.to_wormhole_chain_id,
          from_token: route.from_token,
          to_token: route.to_token,
          mode: route.mode,
          source_outbound_limit: route.source_outbound_limit ?? "",
          destination_inbound_limit: route.destination_inbound_limit ?? "",
          source: deployment.source,
        }));
        emitPayload(program, "bridge routes", routes, [
          "from",
          "to",
          "from_wormhole_chain_id",
          "to_wormhole_chain_id",
          "mode",
          "source_outbound_limit",
          "destination_inbound_limit",
          "source",
        ]);
      } catch (err) {
        emitBridgeError(program, "bridge routes", err);
      }
    });

  bridgeCmd
    .command("metadata")
    .description("Show RLUSD Wormhole NTT deployment metadata")
    .option("--live", "query live Wormholescan metadata instead of bundled metadata")
    .action(async (opts: { live?: boolean }) => {
      try {
        const deployment = await loadDeployment(opts.live);
        emitPayload(program, "bridge metadata", {
          source: deployment.source,
          fetched_at: deployment.fetched_at,
          chains: getAllDeploymentChains(deployment),
          warnings: deployment.warnings,
          links: {
            wormholescan: WORMHOLE_SCAN_URL,
            docs: WORMHOLE_DOCS_URL,
          },
        } as Record<string, unknown>, undefined, deployment.warnings);
      } catch (err) {
        emitBridgeError(program, "bridge metadata", err);
      }
    });

  bridgeCmd
    .command("prepare")
    .description("Prepare calldata for an RLUSD Wormhole NTT transfer")
    .requiredOption("--from <chain>", "source chain")
    .requiredOption("--to <chain>", "destination chain")
    .requiredOption("--amount <n>", "amount of RLUSD")
    .requiredOption("--recipient <address>", "destination EVM recipient address")
    .option("--refund-address <address>", "source-chain refund address; defaults to recipient")
    .option("--queue", "queue the transfer if source rate limited")
    .option("--live", "query live Wormholescan metadata instead of bundled metadata")
    .action(
      async (opts: {
        from: string;
        to: string;
        amount: string;
        recipient: string;
        refundAddress?: string;
        queue?: boolean;
        live?: boolean;
      }) => {
        try {
          assertNoXrplBridge(opts.from, opts.to);
          const deployment = await loadDeployment(opts.live);
          const estimate = estimateRlusdNttTransfer({
            deployment,
            from: opts.from,
            to: opts.to,
            amount: opts.amount,
          });

          const recipient = toWormholeAddress(opts.recipient);
          const refundAddress = toWormholeAddress(opts.refundAddress ?? opts.recipient);
          const amountRaw = toErc20Units(opts.amount, estimate.decimals);
          const delivery = await quoteNttDeliveryPrice({
            from: estimate.route.from,
            manager: estimate.route.source_manager as `0x${string}`,
            recipientChainId: estimate.route.to_wormhole_chain_id,
          });
          const transferData = encodeFunctionData({
            abi: NTT_MANAGER_TRANSFER_ABI,
            functionName: "transfer",
            args: [
              amountRaw,
              estimate.route.to_wormhole_chain_id,
              recipient,
              refundAddress,
              Boolean(opts.queue),
              DEFAULT_TRANSCEIVER_INSTRUCTIONS,
            ],
          });
          const approvalData = encodeFunctionData({
            abi: RLUSD_ERC20_ABI,
            functionName: "approve",
            args: [estimate.route.source_manager as `0x${string}`, amountRaw],
          });

          const plan = await createPreparedPlan({
            command: "bridge prepare",
            chain: "wormhole-mainnet",
            timestamp: new Date().toISOString(),
            action: "bridge.ntt",
            requires_confirmation: true,
            human_summary: `Bridge ${opts.amount} RLUSD from ${estimate.route.from} to ${estimate.route.to} via Wormhole NTT`,
            asset: {
              symbol: "RLUSD",
              name: "Ripple USD",
              chain: `${estimate.route.from}-mainnet`,
              family: "evm",
              address: estimate.route.from_token,
              decimals: estimate.decimals,
            },
            params: {
              from: estimate.route.from,
              to: estimate.route.to,
              amount: opts.amount,
              recipient: opts.recipient,
              refund_address: opts.refundAddress ?? opts.recipient,
            },
            intent: {
              source_chain: estimate.route.from,
              destination_chain: estimate.route.to,
              recipient_chain_id: String(estimate.route.to_wormhole_chain_id),
              amount_raw: amountRaw.toString(),
              required_native_value_wei: delivery.totalPriceWei,
              required_native_value_eth: delivery.totalPriceEth,
              steps: [
                {
                  action: "approve",
                  to: estimate.route.from_token,
                  value: "0",
                  data: approvalData,
                  spender: estimate.route.source_manager,
                  amount_raw: amountRaw.toString(),
                },
                {
                  action: "ntt_transfer",
                  to: estimate.route.source_manager,
                  value: delivery.totalPriceWei,
                  data: transferData,
                  args: {
                    amount_raw: amountRaw.toString(),
                    recipient_chain: estimate.route.to_wormhole_chain_id,
                    recipient,
                    refund_address: refundAddress,
                    should_queue: Boolean(opts.queue),
                    transceiver_instructions: DEFAULT_TRANSCEIVER_INSTRUCTIONS,
                  },
                },
              ],
            },
            warnings: [
              "mainnet",
              "real_funds",
              "NTT transfer execution requires prior approval and native gas on the source chain.",
              ...estimate.warnings,
            ],
          });

          emitPayload(
            program,
            "bridge prepare",
            {
              plan_id: plan.data.plan_id,
              plan_path: plan.data.plan_path,
              action: plan.data.action,
              route: estimate.route,
              amount: opts.amount,
              amount_raw: amountRaw.toString(),
              required_native_value_wei: delivery.totalPriceWei,
              required_native_value_eth: delivery.totalPriceEth,
              approval_to: estimate.route.from_token,
              transfer_to: estimate.route.source_manager,
              approval_data: approvalData,
              transfer_data: transferData,
              warnings: plan.warnings,
            },
            undefined,
            plan.warnings,
          );
        } catch (err) {
          emitBridgeError(program, "bridge prepare", err);
        }
      },
    );

  bridgeCmd
    .command("execute")
    .description("Execute a prepared RLUSD Wormhole NTT transfer plan")
    .requiredOption("--plan <path>", "path to a bridge.ntt prepared plan file")
    .requiredOption("--from-wallet <name>", "source-chain EVM wallet name")
    .requiredOption("--confirm-plan-id <planId>", "explicit confirmation matching the prepared plan id")
    .option(
      "--password <password>",
      `wallet password (or set ${getWalletPasswordEnvVarName()})`,
    )
    .action(
      async (opts: {
        plan: string;
        fromWallet: string;
        confirmPlanId: string;
        password?: string;
      }) => {
        try {
          const plan = await loadPreparedPlan(opts.plan);
          if (plan.data.action !== "bridge.ntt") {
            throw new Error(`Prepared plan action '${plan.data.action}' cannot be executed by bridge.execute.`);
          }
          if (plan.data.requires_confirmation && opts.confirmPlanId !== plan.data.plan_id) {
            throw new Error("Execution requires an explicit confirmation matching the prepared plan id.");
          }

          const intent = plan.data.intent as Record<string, unknown>;
          const sourceChain = normalizeWormholeRlusdChain(
            requireIntentString(intent, "source_chain", "bridge.execute"),
          );
          const approveStep = requireBridgeStep(intent, "approve");
          const transferStep = requireBridgeStep(intent, "ntt_transfer");
          const walletData = resolveWalletForChain(sourceChain, {
            walletName: opts.fromWallet,
            optionName: "--from-wallet",
          });
          if (isXrplWallet(walletData)) {
            throw new Error(`Selected wallet is not an EVM wallet for ${sourceChain}.`);
          }

          const password = resolveWalletPassword(opts.password, {
            machineReadable: true,
            walletName: opts.fromWallet,
          });
          const privateKey = decryptEvmPrivateKey(walletData as StoredEvmWallet, password);
          const resolvedConfig = resolveConfigForNetwork("mainnet");
          const rpcUrl = resolvedConfig.chains[sourceChain]?.rpc;
          if (!rpcUrl) {
            throw new Error(`RPC not configured for ${sourceChain}.`);
          }

          const account = privateKeyToAccount(privateKey as `0x${string}`);
          const walletClient = createWalletClient({
            account,
            chain: getViemChain(sourceChain, "mainnet"),
            transport: http(rpcUrl),
          });
          const publicClient = getEvmPublicClient(sourceChain, "mainnet");

          const approvalTxHash = await walletClient.sendTransaction({
            account,
            to: requireTxField(approveStep, "to") as `0x${string}`,
            data: requireTxField(approveStep, "data") as `0x${string}`,
            value: BigInt(requireTxField(approveStep, "value")),
          });
          const approvalReceipt = await publicClient.waitForTransactionReceipt({
            hash: approvalTxHash,
          });
          if (approvalReceipt.status !== "success") {
            throw new Error(`Approval transaction failed: ${approvalTxHash}`);
          }

          const transferTxHash = await walletClient.sendTransaction({
            account,
            to: requireTxField(transferStep, "to") as `0x${string}`,
            data: requireTxField(transferStep, "data") as `0x${string}`,
            value: BigInt(requireTxField(transferStep, "value")),
          });
          const transferReceipt = await publicClient.waitForTransactionReceipt({
            hash: transferTxHash,
          });
          if (transferReceipt.status !== "success") {
            throw new Error(`NTT transfer transaction failed: ${transferTxHash}`);
          }

          emitPayload(
            program,
            "bridge execute",
            {
              plan_id: plan.data.plan_id,
              plan_path: opts.plan,
              source_chain: sourceChain,
              approval_tx_hash: approvalTxHash,
              transfer_tx_hash: transferTxHash,
              wormholescan: WORMHOLE_SCAN_URL,
            },
            undefined,
            plan.warnings,
          );
        } catch (err) {
          emitBridgeError(program, "bridge execute", err);
        }
      },
    );

  bridgeCmd
    .command("estimate")
    .description("Estimate route readiness for an RLUSD Wormhole NTT transfer")
    .requiredOption("--from <chain>", "source chain")
    .requiredOption("--to <chain>", "destination chain")
    .requiredOption("--amount <n>", "amount of RLUSD")
    .option("--live", "query live Wormholescan metadata instead of bundled metadata")
    .action(async (opts: { from: string; to: string; amount: string; live?: boolean }) => {
      try {
        assertNoXrplBridge(opts.from, opts.to);
        const deployment = await loadDeployment(opts.live);
        const estimate = estimateRlusdNttTransfer({
          deployment,
          from: opts.from,
          to: opts.to,
          amount: opts.amount,
        });
        emitPayload(
          program,
          "bridge estimate",
          estimate as unknown as Record<string, unknown>,
          undefined,
          estimate.warnings,
        );
      } catch (err) {
        emitBridgeError(program, "bridge estimate", err);
      }
    });

  bridgeCmd
    .command("status")
    .description("Look up a recent RLUSD NTT transfer by operation id, sequence, or tx hash")
    .argument("<id>", "operation id, Wormhole sequence, source tx hash, or target tx hash")
    .action(async (id: string) => {
      try {
        const status = await getRlusdNttStatus(id);
        emitPayload(program, "bridge status", status as unknown as Record<string, unknown>);
      } catch (err) {
        emitBridgeError(program, "bridge status", err);
      }
    });

  bridgeCmd
    .command("history")
    .description("List recent RLUSD NTT activity from Wormholescan")
    .option("--address <address>", "emitter or transceiver address to query")
    .option("--limit <n>", "maximum operations to return", "20")
    .action(async (opts: { address?: string; limit?: string }) => {
      try {
        const pageSize = Number.parseInt(opts.limit ?? "20", 10);
        if (!Number.isInteger(pageSize) || pageSize <= 0 || pageSize > 100) {
          throw new Error("--limit must be an integer between 1 and 100");
        }
        const operations = await fetchRlusdNttOperations({
          address: opts.address,
          pageSize,
        });
        emitPayload(program, "bridge history", {
          feature: "bridge",
          source: "wormholescan",
          count: operations.length,
          operations,
          wormholescan: WORMHOLE_SCAN_URL,
        } as Record<string, unknown>);
      } catch (err) {
        emitBridgeError(program, "bridge history", err);
      }
    });
}
