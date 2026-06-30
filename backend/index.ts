// Main Entry Thread: Starts concurrent workers, runs WebSocket server, and hosts static assets.
// Note: This project strictly avoids the terms "trader" and "market".

import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Worker } from "worker_threads";
import { WebSocketServer, WebSocket } from "ws";
import { DepthLedgerShared, BUFFER_SIZE } from "./shared.js";
import { Side } from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Shared Array Buffer
const ledger = new DepthLedgerShared(BUFFER_SIZE);
ledger.initialize();
ledger.setMidPrice(100.00);

// Spawn Engine Worker Thread
const engineWorkerPath = path.join(__dirname, "engine.ts");
const engineWorker = new Worker(engineWorkerPath, {
  workerData: { buffer: ledger.buffer },
  execArgv: ["--import", "tsx"] // Allow tsx to compile TS workers on the fly
});

// Spawn Simulator Worker Thread
const simulatorWorkerPath = path.join(__dirname, "simulator.ts");
const simulatorWorker = new Worker(simulatorWorkerPath, {
  workerData: { buffer: ledger.buffer },
  execArgv: ["--import", "tsx"]
});

engineWorker.on("message", (msg) => console.log(`[Engine Thread]:`, msg));
engineWorker.on("error", (err) => console.error(`[Engine Thread Error]:`, err));
simulatorWorker.on("error", (err) => console.error(`[Simulator Thread Error]:`, err));

// Active WebSocket client connections mapping clientId -> WebSocket
const clientSockets = new Map<number, WebSocket>();
let nextClientId = 1000;

// Create static HTTP server
const PORT = process.env.PORT || 8080;
const server = http.createServer((req, res) => {
  // Simple router serving frontend dist folder
  let reqPath = req.url === "/" ? "/index.html" : req.url;
  if (!reqPath) reqPath = "/index.html";

  // Sanitize path (prevent directory traversal)
  const sanitizedPath = path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, "");
  let filePath = path.join(__dirname, "../dist", sanitizedPath);

  const extname = String(path.extname(filePath)).toLowerCase();
  const mimeTypes: Record<string, string> = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
  };

  const contentType = mimeTypes[extname] || "application/octet-stream";

  fs.readFile(filePath, (error, content) => {
    if (error) {
      if (error.code === "ENOENT") {
        // SPA Fallback: serve index.html if file doesn't exist
        fs.readFile(path.join(__dirname, "../dist/index.html"), (err, html) => {
          if (err) {
            res.writeHead(404);
            res.end("Not Found");
          } else {
            res.writeHead(200, { "Content-Type": "text/html" });
            res.end(html, "utf-8");
          }
        });
      } else {
        res.writeHead(500);
        res.end(`Internal Server Error: ${error.code}`);
      }
    } else {
      res.writeHead(200, { "Content-Type": contentType });
      res.end(content, "utf-8");
    }
  });
});

// Setup WebSocket server
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (request, socket, head) => {
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit("connection", ws, request);
  });
});

wss.on("connection", (ws) => {
  const clientId = nextClientId++;
  clientSockets.set(clientId, ws);
  console.log(`[Venue] Client participant connected: ID ${clientId}`);

  // Send client initialization packet (Type 0x00)
  const initBuffer = Buffer.alloc(5);
  initBuffer.writeUInt8(0x00, 0); // Init type
  initBuffer.writeInt32LE(clientId, 1); // Assigned client ID
  ws.send(initBuffer);

  ws.on("message", (message: Buffer) => {
    try {
      if (message.length < 1) return;
      const type = message.readUInt8(0);

      if (type === 0x02) {
        // Order submission packet
        const side = message.readUInt8(1) as Side;
        const orderType = message.readUInt8(2); // 0 = Target, 1 = Instant, 2 = Cancel
        const parsedClientId = message.readInt32LE(3);
        const price = message.readDoubleLE(7);
        const quantity = message.readDoubleLE(15);
        const timestampUs = message.readBigInt64LE(23);

        // Enqueue order request to Shared Memory
        const success = ledger.submitOrder(
          orderType,
          parsedClientId,
          side,
          price,
          quantity,
          timestampUs
        );

        if (!success) {
          console.warn(`[Venue] Submission queue full, rejecting order for client ${parsedClientId}`);
          // Send instant rejection report
          const rejectBuffer = Buffer.alloc(49);
          rejectBuffer.writeUInt8(0x03, 0); // Report type
          rejectBuffer.writeInt32LE(parsedClientId, 1);
          rejectBuffer.writeUInt8(4, 5); // Status: Rejected = 4
          rejectBuffer.writeUInt8(side, 6);
          rejectBuffer.writeDoubleLE(price, 7);
          rejectBuffer.writeDoubleLE(0, 15);
          rejectBuffer.writeDoubleLE(quantity, 23);
          rejectBuffer.writeBigInt64LE(0n, 31); // Latency
          rejectBuffer.writeBigInt64LE(BigInt(Date.now() * 1000), 39);
          ws.send(rejectBuffer);
        }
      }
    } catch (e) {
      console.error(`[Venue] Error processing socket packet:`, e);
    }
  });

  ws.on("close", () => {
    console.log(`[Venue] Client participant disconnected: ID ${clientId}`);
    clientSockets.delete(clientId);
  });
});

// High-speed broadcast loop: conflates depth ticks to 15ms (approx 66 FPS)
let lastSequence = -1n;
setInterval(() => {
  const currentSeq = ledger.getSequence();
  if (currentSeq === lastSequence) return; // No updates since last tick
  lastSequence = currentSeq;

  // Compile L2 binary payload
  const bidCount = 50;
  const askCount = 50;

  // Size: Type(1) + Seq(8) + Time(8) + Mid(8) + LastExec(8) + Count(8) + LatencyNs(8) + BidCnt(2) + AskCnt(2) + Bids(50*16) + Asks(50*16)
  // Total size = 51 + 2 + 2 + 800 + 800 = 1655 bytes
  const payloadSize = 55 + (bidCount * 16) + (askCount * 16);
  const buffer = Buffer.alloc(payloadSize);

  let offset = 0;
  buffer.writeUInt8(0x01, offset); offset += 1; // Depth update packet code
  buffer.writeBigInt64LE(currentSeq, offset); offset += 8;
  buffer.writeBigInt64LE(BigInt(Date.now() * 1000), offset); offset += 8;
  buffer.writeDoubleLE(ledger.getMidPrice(), offset); offset += 8;
  buffer.writeDoubleLE(ledger.getLastExecutionPrice(), offset); offset += 8;
  buffer.writeBigInt64LE(ledger.getTotalExecutions(), offset); offset += 8;
  buffer.writeBigInt64LE(ledger.getLastMatchLatencyNs(), offset); offset += 8;
  buffer.writeUInt16LE(bidCount, offset); offset += 2;
  buffer.writeUInt16LE(askCount, offset); offset += 2;

  // Copy Bids
  for (let i = 0; i < bidCount; i++) {
    const level = ledger.getLevel(Side.Buy, i);
    buffer.writeDoubleLE(level.price, offset); offset += 8;
    buffer.writeDoubleLE(level.quantity, offset); offset += 8;
  }

  // Copy Asks
  for (let i = 0; i < askCount; i++) {
    const level = ledger.getLevel(Side.Sell, i);
    buffer.writeDoubleLE(level.price, offset); offset += 8;
    buffer.writeDoubleLE(level.quantity, offset); offset += 8;
  }

  // Broadcast to all active clients
  const clients = Array.from(clientSockets.values());
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(buffer);
    }
  }
}, 15);

// Polling thread for execution reports: transfers reports from shared memory to WebSockets
function pollReports(): void {
  while (true) {
    const report = ledger.pollReport();
    if (!report) {
      // Yield to event loop
      setImmediate(pollReports);
      break;
    }

    const ws = clientSockets.get(report.clientId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Compile binary execution report payload (Type 0x03)
      // Size = Type(1) + ClientId(4) + Status(1) + Side(1) + Pad(2) + Price(8) + Filled(8) + Remain(8) + Latency(8) + Time(8) = 49 bytes
      const buffer = Buffer.alloc(49);
      let offset = 0;
      buffer.writeUInt8(0x03, offset); offset += 1;
      buffer.writeInt32LE(report.clientId, offset); offset += 4;
      buffer.writeUInt8(report.status, offset); offset += 1;
      buffer.writeUInt8(report.side, offset); offset += 1;
      // padding (2 bytes)
      offset += 2;
      buffer.writeDoubleLE(report.price, offset); offset += 8;
      buffer.writeDoubleLE(report.filledQty, offset); offset += 8;
      buffer.writeDoubleLE(report.remainingQty, offset); offset += 8;
      buffer.writeBigInt64LE(report.latencyUs, offset); offset += 8;
      buffer.writeBigInt64LE(report.timestampUs, offset); offset += 8;

      ws.send(buffer);
    }
  }
}

// Start report polling loop
pollReports();

// Start serving
server.listen(PORT, () => {
  console.log(`[Venue Server] Running on http://localhost:${PORT}`);
  console.log(`[Venue Server] WebSocket endpoint active on ws://localhost:${PORT}`);
});
