/**
 * opencli web — dynamic tool discovery and execution.
 *
 * Discovers tools declared by websites via window.__opencli_tools
 * and executes them through the Browser Bridge.
 *
 * Smart reuse: if a page is already open in the automation window,
 * tools are discovered instantly. If --url is given, auto-navigates first.
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { render as renderOutput } from '../output.js';
import { EXIT_CODES, getErrorMessage } from '../errors.js';
import { discoverWebTools, executeWebTool } from '../browser/daemon-client.js';
import type { WebToolDefinition } from '../browser/daemon-client.js';

const WEB_WORKSPACE = 'operate:default';

async function getOperatePage(): Promise<import('../types.js').IPage> {
  const { BrowserBridge } = await import('../browser/index.js');
  const bridge = new BrowserBridge();
  return bridge.connect({ timeout: 30, workspace: WEB_WORKSPACE });
}

/**
 * Ensure a page is ready for tool discovery.
 * If url is given and different from current page, navigate first.
 */
async function ensurePageReady(url?: string): Promise<void> {
  const page = await getOperatePage();
  if (url) {
    const current = await page.getCurrentUrl?.();
    const needsNav = !current || !isSameDomain(current, url);
    if (needsNav) {
      await page.goto(url, { settleMs: 2000 });
    }
  }
}

function isSameDomain(a: string, b: string): boolean {
  try {
    return new URL(a).hostname === new URL(b).hostname;
  } catch {
    return false;
  }
}

/**
 * Parse --key value and --key=value pairs from raw CLI args.
 * Skips known flags (--url, --format, -f) that belong to the subcommand itself.
 */
function parseToolArgs(raw: string[]): Record<string, unknown> {
  const skipKeys = new Set(['url', 'format', 'f']);
  const args: Record<string, unknown> = {};
  for (let i = 0; i < raw.length; i++) {
    const arg = raw[i];
    if (!arg.startsWith('--') && !arg.startsWith('-')) continue;
    const isShort = !arg.startsWith('--') && arg.startsWith('-');
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      const key = arg.slice(arg.startsWith('--') ? 2 : 1, eqIdx);
      if (skipKeys.has(key)) continue;
      args[key] = arg.slice(eqIdx + 1);
    } else {
      const key = arg.slice(isShort ? 1 : 2);
      if (skipKeys.has(key)) {
        // Skip its value too
        if (raw[i + 1] !== undefined && !raw[i + 1].startsWith('-')) i++;
        continue;
      }
      const next = raw[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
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
    source: 'opencli web list',
  });
}

export function registerWebCommands(program: Command): void {
  const web = program
    .command('web')
    .description('Discover and run dynamic tools declared by websites (window.__opencli_tools)');

  web
    .command('list')
    .description('List tools available on the current page')
    .option('--url <url>', 'Navigate to URL before discovering tools')
    .option('-f, --format <fmt>', 'Output format: table, json, yaml, md, csv', 'table')
    .action(async (opts) => {
      try {
        await ensurePageReady(opts.url);
        const tools = await discoverWebTools({ workspace: WEB_WORKSPACE });
        renderToolList(tools, opts.format);
      } catch (err) {
        console.error(chalk.red(`Error: ${getErrorMessage(err)}`));
        const msg = getErrorMessage(err);
        if (msg.includes('Extension not connected')) {
          console.error(chalk.dim("Run 'opencli doctor' to diagnose."));
        } else if (!msg.includes('timeout')) {
          console.error(chalk.dim('Open a page first: opencli operate open <url>'));
          console.error(chalk.dim('Or specify: opencli web list --url <url>'));
        }
        process.exitCode = EXIT_CODES.GENERIC_ERROR;
      }
    });

  web
    .command('run')
    .description('Execute a tool declared on the current page')
    .argument('<tool>', 'Tool name')
    .option('--url <url>', 'Navigate to URL before executing')
    .option('-f, --format <fmt>', 'Output format: table, json, yaml, md, csv', 'table')
    .allowUnknownOption()
    .passThroughOptions()
    .action(async (toolName: string, opts, cmd: Command) => {
      try {
        await ensurePageReady(opts.url);

        const tools = await discoverWebTools({ workspace: WEB_WORKSPACE });
        const tool = tools.find((t) => t.name === toolName);
        if (!tool) {
          const available = tools.map((t) => t.name).join(', ') || '(none)';
          console.error(chalk.red(`Tool "${toolName}" not found on this page.`));
          console.error(chalk.dim(`Available tools: ${available}`));
          process.exitCode = EXIT_CODES.USAGE_ERROR;
          return;
        }

        // Parse remaining args (everything after the tool name) as tool arguments
        const rawArgs = cmd.args.slice(1);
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

        const result = await executeWebTool(toolName, toolArgs, {
          workspace: WEB_WORKSPACE,
        });

        renderOutput(result, {
          fmt: opts.format,
          title: `web/${toolName}`,
          source: `opencli web run ${toolName}`,
        });
      } catch (err) {
        console.error(chalk.red(`Error: ${getErrorMessage(err)}`));
        process.exitCode = EXIT_CODES.GENERIC_ERROR;
      }
    });
}
