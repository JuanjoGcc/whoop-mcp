import 'dotenv/config';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import * as getAuthStatus from './tools/getAuthStatus.js';
import * as getDailySummary from './tools/getDailySummary.js';
import * as getKeyMetrics from './tools/getKeyMetrics.js';
import * as logMorningSession from './tools/logMorningSession.js';

const tools = [getAuthStatus, getDailySummary, getKeyMetrics, logMorningSession];
const toolMap = Object.fromEntries(tools.map((t) => [t.definition.name, t]));

// MODE: 'stdio' (default, local) | 'http' (VPS/remote)
const MODE = process.env.MCP_MODE || 'stdio';
const HTTP_PORT = parseInt(process.env.MCP_HTTP_PORT || '3002', 10);
const MCP_SECRET = process.env.MCP_SECRET || '';

function createMcpServer() {
  const server = new Server(
    { name: 'mcp-whoop-openclaw', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => t.definition),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const tool = toolMap[name];

    if (!tool) {
      return {
        content: [{ type: 'text', text: `Tool desconocida: ${name}` }],
        isError: true,
      };
    }

    return tool.handler(args || {});
  });

  return server;
}

// ── STDIO MODE (local / Claude Desktop / Claude Code) ──────────────────────
async function runStdio() {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[mcp-whoop] Running in stdio mode');
}

// ── HTTP MODE (VPS / remote / OpenClaw via URL) ─────────────────────────────
async function runHttp() {
  // Stateless: cada request crea su propia sesion (mas simple para un solo usuario)
  const transports = new Map();

  const httpServer = http.createServer(async (req, res) => {
    // CORS — permite conexiones desde OpenClaw
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, mcp-session-id');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Autenticacion simple por Bearer token si MCP_SECRET esta configurado
    if (MCP_SECRET) {
      const auth = req.headers['authorization'] || '';
      if (auth !== `Bearer ${MCP_SECRET}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
    }

    // Health check
    if (req.url === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', mode: 'http', version: '1.0.0' }));
      return;
    }

    if (req.url === '/mcp') {
      // Reutilizar transporte por sesion
      const sessionId = req.headers['mcp-session-id'];

      if (req.method === 'POST') {
        let transport;

        if (sessionId && transports.has(sessionId)) {
          transport = transports.get(sessionId);
        } else {
          // Nueva sesion
          const newSessionId = randomUUID();
          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => newSessionId,
          });

          const server = createMcpServer();
          await server.connect(transport);

          transports.set(newSessionId, transport);
          transport.onclose = () => transports.delete(newSessionId);
        }

        // Leer body
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());

        await transport.handleRequest(req, res, body);
        return;
      }

      if (req.method === 'GET') {
        const transport = sessionId && transports.get(sessionId);
        if (!transport) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Session not found' }));
          return;
        }
        await transport.handleRequest(req, res);
        return;
      }

      if (req.method === 'DELETE') {
        if (sessionId) transports.delete(sessionId);
        res.writeHead(200);
        res.end();
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  });

  httpServer.listen(HTTP_PORT, () => {
    console.error(`[mcp-whoop] Running in HTTP mode on port ${HTTP_PORT}`);
    console.error(`[mcp-whoop] MCP endpoint: http://0.0.0.0:${HTTP_PORT}/mcp`);
    console.error(`[mcp-whoop] Health check: http://0.0.0.0:${HTTP_PORT}/health`);
    if (!MCP_SECRET) {
      console.error('[mcp-whoop] WARNING: MCP_SECRET not set — endpoint is public!');
    }
  });
}

// ── ENTRY POINT ─────────────────────────────────────────────────────────────
if (MODE === 'http') {
  runHttp().catch((err) => {
    console.error('[mcp-whoop] Fatal error:', err);
    process.exit(1);
  });
} else {
  runStdio().catch((err) => {
    console.error('[mcp-whoop] Fatal error:', err);
    process.exit(1);
  });
}
