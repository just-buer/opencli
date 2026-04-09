/**
 * opencli webmcp — dynamic tool discovery and execution.
 *
 * Discovers tools declared by websites via window.__opencli_tools
 * and executes them through the Browser Bridge.
 *
 * Smart reuse: if a page is already open in the automation window,
 * tools are discovered instantly. If --url is given, auto-navigates first.
 */

import { readFileSync } from 'fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { render as renderOutput } from '../output.js';
import { EXIT_CODES, getErrorMessage } from '../errors.js';
import { discoverWebTools, executeWebTool, injectScript, bindCurrentTab, findOrOpenTab } from '../browser/daemon-client.js';
import type { WebToolDefinition } from '../browser/daemon-client.js';

/** Separate automation window (default) */
const WEB_WORKSPACE = 'operate:default';
/** Bound to a tab in the user's own browser — no hidden window */
const CURRENT_WORKSPACE = 'webmcp:current';

async function getOperatePage(): Promise<import('../types.js').IPage> {
  const { BrowserBridge } = await import('../browser/index.js');
  const bridge = new BrowserBridge();
  return bridge.connect({ timeout: 30, workspace: WEB_WORKSPACE });
}

/**
 * Ensure a page is ready for tool discovery (automation-window mode).
 * If url is given and different from current page, navigate first.
 */
async function ensurePageReady(url?: string): Promise<void> {
  const page = await getOperatePage();
  if (url) {
    const current = await page.getCurrentUrl?.();
    const needsNav = !current || !isSameUrl(current, url);
    if (needsNav) {
      await page.goto(url, { settleMs: 2000 });
    }
  }
}

/**
 * Prepare CURRENT_WORKSPACE to point at the user's own browser tab.
 *
 * With url  → find an existing user tab that matches, or open a new tab
 *             in the user's frontmost window (no hidden automation window).
 * Without url → bind whichever tab the user is currently looking at.
 */
async function bindUserTab(url?: string): Promise<void> {
  if (url) {
    await findOrOpenTab(url, CURRENT_WORKSPACE);
  } else {
    await bindCurrentTab(CURRENT_WORKSPACE);
  }
}

function normalizeUrl(u: string): string {
  try {
    const parsed = new URL(u);
    if ((parsed.protocol === 'https:' && parsed.port === '443') || (parsed.protocol === 'http:' && parsed.port === '80')) {
      parsed.port = '';
    }
    if (parsed.pathname === '/') parsed.pathname = '';
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
  } catch {
    return u;
  }
}

function isSameUrl(a: string, b: string): boolean {
  return normalizeUrl(a) === normalizeUrl(b);
}

/**
 * Load a JS inject file. Accepts either a plain .js file or an HTML file —
 * in the HTML case, the content of the first <script> block is extracted.
 */
function loadInjectScript(filePath: string): string {
  const raw = readFileSync(filePath, 'utf-8');
  if (filePath.endsWith('.html') || filePath.endsWith('.htm') || raw.trimStart().startsWith('<')) {
    const match = raw.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
    if (!match) throw new Error(`No <script> block found in ${filePath}`);
    return match[1];
  }
  return raw;
}

/**
 * Parse --key value and --key=value pairs from raw CLI args.
 * Skips known flags (--url, --inject, --format, -f) that belong to the subcommand itself.
 *
 * Multi-word values (e.g. date strings with spaces whose shell quotes were stripped by
 * npm-run) are reassembled: consecutive non-flag tokens after a value are appended.
 *   --startTime 2026-04-08 00:00:00  →  startTime: "2026-04-08 00:00:00"
 *
 * JSON values are automatically parsed:
 *   --data '{"key":"value"}'  →  data: { key: "value" }
 */
function parseToolArgs(raw: string[]): Record<string, unknown> {
  const skipKeys = new Set(['url', 'inject', 'current', 'format', 'f']);
  const args: Record<string, unknown> = {};

  /**
   * Try to parse a value as JSON if it looks like JSON (starts with { or [).
   * Falls back to the original string if parsing fails.
   */
  const tryParseJson = (value: string): unknown => {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch {
        // Not valid JSON, return as-is
      }
    }
    return value;
  };

  for (let i = 0; i < raw.length; i++) {
    const arg = raw[i];
    if (!arg.startsWith('--') && !arg.startsWith('-')) continue;
    const isShort = !arg.startsWith('--') && arg.startsWith('-');
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      const key = arg.slice(arg.startsWith('--') ? 2 : 1, eqIdx);
      if (skipKeys.has(key)) continue;
      args[key] = tryParseJson(arg.slice(eqIdx + 1));
    } else {
      const key = arg.slice(isShort ? 1 : 2);
      if (skipKeys.has(key)) {
        // Skip its value token too
        if (raw[i + 1] !== undefined && !raw[i + 1].startsWith('-')) i++;
        continue;
      }
      const next = raw[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        // Reassemble multi-token values (e.g. "2026-04-08 00:00:00" split by shell)
        let value = next;
        i++;
        while (raw[i + 1] !== undefined && !raw[i + 1].startsWith('-')) {
          value += ' ' + raw[i + 1];
          i++;
        }
        args[key] = tryParseJson(value);
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

/**
 * Extract a single string value for --key from a raw args array.
 * Used to recover --url / --inject when they appear after the tool name
 * (passThroughOptions moves them into cmd.args instead of opts).
 */
function extractStringArg(raw: string[], key: string): string | undefined {
  for (let i = 0; i < raw.length; i++) {
    const arg = raw[i];
    const prefix = `--${key}`;
    if (arg === prefix && raw[i + 1] !== undefined) return raw[i + 1];
    if (arg.startsWith(`${prefix}=`)) return arg.slice(prefix.length + 1);
  }
  return undefined;
}

function validateRequiredArgs(
  tool: WebToolDefinition,
  args: Record<string, unknown>,
): string | null {
  const required = tool.inputSchema?.required;
  if (!required) return null;
  for (const name of required) {
    if (args[name] === undefined) {
      return `Missing required argument: --${name}`;
    }
  }
  return null;
}

function renderToolList(tools: WebToolDefinition[], format: string): void {
  if (tools.length === 0) {
    console.log(chalk.dim('No tools found on this page.'));
    console.log(chalk.dim('The page must declare window.__opencli_tools = [...]'));
    return;
  }

  const rows = tools.map((t) => {
    const params = t.inputSchema?.properties
      ? Object.entries(t.inputSchema.properties)
          .map(([k, v]) => {
            const req = t.inputSchema?.required?.includes(k) ? '*' : '';
            return `--${k}${req} (${v.type})`;
          })
          .join(', ')
      : '';
    return {
      name: t.name,
      description: t.description,
      params,
    };
  });

  renderOutput(rows, {
    fmt: format,
    columns: ['name', 'description', 'params'],
    title: 'web/tools',
    source: 'opencli webmcp list',
  });
}

export function registerWebMcpCommands(program: Command): void {
  const web = program
    .command('webmcp')
    .description('Discover and run dynamic tools declared by websites (window.__opencli_tools)');

  web
    .command('list')
    .description('List tools available on the current page')
    .option('--url <url>', 'Navigate to URL before discovering tools (automation window)')
    .option('--current', 'Use your visible tab: find existing tab with --url or bind current tab')
    .option('--inject <file>', 'JS (or HTML) file whose script block sets window.__opencli_tools')
    .option('-f, --format <fmt>', 'Output format: table, json, yaml, md, csv', 'table')
    .action(async (opts) => {
      try {
        const workspace = opts.current ? CURRENT_WORKSPACE : WEB_WORKSPACE;
        if (opts.current) {
          await bindUserTab(opts.url);
        } else {
          await ensurePageReady(opts.url);
        }
        if (opts.inject) {
          const code = loadInjectScript(opts.inject);
          await injectScript(code, { workspace });
        }
        const tools = await discoverWebTools({ workspace });
        renderToolList(tools, opts.format);
      } catch (err) {
        console.error(chalk.red(`Error: ${getErrorMessage(err)}`));
        const msg = getErrorMessage(err);
        if (msg.includes('Extension not connected')) {
          console.error(chalk.dim("Run 'opencli doctor' to diagnose."));
        } else if (!msg.includes('timeout')) {
          console.error(chalk.dim('Open a page first: opencli operate open <url>'));
          console.error(chalk.dim('Or use --current to run in your visible tab'));
        }
        process.exitCode = EXIT_CODES.GENERIC_ERROR;
      }
    });

  web
    .command('run')
    .description('Execute a tool declared on the current page')
    .argument('<tool>', 'Tool name')
    .option('--url <url>', 'Navigate to URL before executing (automation window); with --current: find/open that tab')
    .option('--current', 'Use your visible tab: find existing tab with --url or bind current tab')
    .option('--inject <file>', 'JS (or HTML) file whose script block sets window.__opencli_tools')
    .option('-f, --format <fmt>', 'Output format: table, json, yaml, md, csv', 'table')
    .allowUnknownOption()
    .allowExcessArguments(true)
    .passThroughOptions()
    .action(async (toolName: string, opts, cmd: Command) => {
      try {
        // With passThroughOptions(), options placed AFTER the tool name land in
        // cmd.args rather than opts. Fall back to extracting them manually.
        const rawArgs = cmd.args.slice(1);
        const effectiveUrl = opts.url ?? extractStringArg(rawArgs, 'url');
        const effectiveInject = opts.inject ?? extractStringArg(rawArgs, 'inject');
        const useCurrent = opts.current || rawArgs.includes('--current');

        const workspace = useCurrent ? CURRENT_WORKSPACE : WEB_WORKSPACE;
        if (useCurrent) {
          await bindUserTab(effectiveUrl);
        } else {
          await ensurePageReady(effectiveUrl);
        }
        if (effectiveInject) {
          const code = loadInjectScript(effectiveInject);
          await injectScript(code, { workspace });
        }

        const tools = await discoverWebTools({ workspace });
        const tool = tools.find((t) => t.name === toolName);
        if (!tool) {
          const available = tools.map((t) => t.name).join(', ') || '(none)';
          console.error(chalk.red(`Tool "${toolName}" not found on this page.`));
          console.error(chalk.dim(`Available tools: ${available}`));
          process.exitCode = EXIT_CODES.USAGE_ERROR;
          return;
        }

        // rawArgs already computed above; parseToolArgs skips url/inject/current/format
        const toolArgs = parseToolArgs(rawArgs);

        const validationError = validateRequiredArgs(tool, toolArgs);
        if (validationError) {
          console.error(chalk.red(validationError));
          const props = tool.inputSchema?.properties;
          if (props) {
            console.error(chalk.dim('Expected arguments:'));
            for (const [k, v] of Object.entries(props)) {
              const req = tool.inputSchema?.required?.includes(k) ? ' (required)' : '';
              console.error(chalk.dim(`  --${k}  ${v.description || v.type}${req}`));
            }
          }
          process.exitCode = EXIT_CODES.USAGE_ERROR;
          return;
        }

        const result = await executeWebTool(toolName, toolArgs, { workspace });

        renderOutput(result, {
          fmt: opts.format,
          title: `web/${toolName}`,
          source: `opencli webmcp run ${toolName}`,
        });
      } catch (err) {
        console.error(chalk.red(`Error: ${getErrorMessage(err)}`));
        process.exitCode = EXIT_CODES.GENERIC_ERROR;
      }
    });
}
