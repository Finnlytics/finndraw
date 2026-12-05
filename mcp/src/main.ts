#!/usr/bin/env node
/**
 * FinnDraw's MCP server over stdio. Add it to Claude Code with:
 *   claude mcp add finndraw -- node /path/to/finndraw/mcp/dist/finndraw-mcp.mjs
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server';

const server = createServer();
await server.connect(new StdioServerTransport());
