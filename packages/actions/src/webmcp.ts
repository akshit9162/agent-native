import { createActionClient, type ActionClient } from "./client.js";
import type { ActionMetadataSummary } from "./types.js";

interface BrowserModelContext {
  registerTool?: (
    tool: {
      name: string;
      description: string;
      inputSchema?: Record<string, unknown>;
      execute: (input: Record<string, unknown>) => Promise<unknown>;
    },
    options?: { signal?: AbortSignal },
  ) => void | Promise<void>;
}

export interface RegisterWebMcpOptions {
  /** Explicit allowlist of action names to expose to the browser's `document.modelContext`. */
  include: readonly string[];
  /** Optional metadata overrides (otherwise fetched from `<baseUrl>`). */
  metadata?: readonly ActionMetadataSummary[];
  /** Optional base URL used when called without an explicit `ActionClient`. */
  baseUrl?: string;
  /** Unregisters the tools when aborted, so they can be registered again. */
  signal?: AbortSignal;
}

function getModelContext(): BrowserModelContext | undefined {
  if (typeof document !== "undefined") {
    const fromDocument = (
      document as Document & { modelContext?: BrowserModelContext }
    ).modelContext;
    if (fromDocument) return fromDocument;
  }
  if (typeof navigator !== "undefined") {
    return (navigator as Navigator & { modelContext?: BrowserModelContext })
      .modelContext;
  }
  return undefined;
}

function isActionClient(value: unknown): value is ActionClient<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { call?: unknown }).call === "function" &&
    typeof (value as { baseUrl?: unknown }).baseUrl === "string"
  );
}

/**
 * Register selected actions with browser-embedded agents via `document.modelContext`
 * (WebMCP, with `navigator.modelContext` as a fallback), executing under the
 * user's live browser session.
 */
export async function registerWebMcpTools(
  options: RegisterWebMcpOptions,
): Promise<{ registered: string[] }>;
export async function registerWebMcpTools<TRegistry>(
  client: ActionClient<TRegistry>,
  options: RegisterWebMcpOptions,
): Promise<{ registered: string[] }>;
export async function registerWebMcpTools<TRegistry>(
  clientOrOptions: ActionClient<TRegistry> | RegisterWebMcpOptions,
  maybeOptions?: RegisterWebMcpOptions,
): Promise<{ registered: string[] }> {
  const client: ActionClient<unknown> = isActionClient(clientOrOptions)
    ? (clientOrOptions as ActionClient<unknown>)
    : createActionClient<unknown>(
        clientOrOptions.baseUrl ? { baseUrl: clientOrOptions.baseUrl } : {},
      );
  const options = isActionClient(clientOrOptions)
    ? maybeOptions
    : clientOrOptions;

  if (!options) {
    throw new TypeError("registerWebMcpTools requires an options object.");
  }

  const modelContext = getModelContext();
  if (!modelContext?.registerTool) {
    return { registered: [] };
  }

  let catalog: readonly ActionMetadataSummary[] = options.metadata ?? [];
  if (catalog.length === 0) {
    const res = await fetch(client.baseUrl, { credentials: "same-origin" });
    if (res.ok) {
      const json = (await res.json()) as { actions?: ActionMetadataSummary[] };
      catalog = json.actions ?? [];
    }
  }

  const allow = new Set(options.include);
  const registered: string[] = [];
  const pending: Array<Promise<unknown>> = [];

  for (const item of catalog) {
    if (!allow.has(item.name) || !item.mcpExposed) continue;
    const result = modelContext.registerTool(
      {
        name: item.name,
        description: item.description,
        execute: async (input) =>
          client.call(item.name as never, input as never, {
            method: item.httpMethod ?? "POST",
          }),
      },
      { signal: options.signal },
    );
    // Chrome's registerTool returns a promise. It rejects when the signal aborts before
    // registration completes, which the caller asked for; any other rejection is reported.
    pending.push(
      Promise.resolve(result).catch((error: unknown) => {
        if (!options.signal?.aborted) throw error;
      }),
    );
    registered.push(item.name);
  }

  await Promise.all(pending);
  return { registered };
}
