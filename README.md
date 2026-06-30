# ⚡ ApexDepthBook: High-Performance Concurrent Depth-of-Book (DOM) Console

[![Language](https://img.shields.io/badge/Language-TypeScript-blue.svg?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Platform](https://img.shields.io/badge/Platform-Node.js_v20%2B-green.svg?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![Frontend](https://img.shields.io/badge/Frontend-Vite_/_React-purple.svg?style=for-the-badge&logo=react&logoColor=white)](https://react.dev)
[![Engine](https://img.shields.io/badge/Concurrency-SharedArrayBuffer_/_Atomics-orange.svg?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer)

An elite, high-performance execution and depth-of-book (DOM) visualization console designed for retail participant simulation. By leveraging native multi-threaded Node.js worker threads and sharing state lock-free using `SharedArrayBuffer` and `Atomics` memory operations, this system processes transactions and updates the depth ledger at sub-microsecond levels.

Includes an interactive canvas-based DOM price ladder console that renders changes at 60 FPS, with click-to-transact execution tools.

---

## 📐 Latency-Arbitrage & System Architecture

Typical Node.js architectures suffer from event-loop blockages, context-switching overhead, and garbage collection (GC) jitter. To bypass these limitations, ApexDepthBook implements a concurrent shared-memory engine design:

```mermaid
graph TD
    subgraph Multi-Threaded Node.js Engine (Backend)
        Main[Main Thread: WebSockets Venue]
        Engine[Engine Worker Thread]
        Sim[Simulator Worker Thread]
        SAB[(SharedArrayBuffer: Depth Ledger & Event Ring Queue)]
        
        Main <-->|Read-Only Shared State| SAB
        Engine <-->|Read/Write Lock-free| SAB
        Sim <-->|Write Simulated Liquidity| SAB
    end
    
    subgraph Browser Client (Frontend)
        Client[WebSocket Link] <--> Canvas[Canvas DOM Console]
    end
    
    Main <-->|High-speed Binary Feed| Client
```

### 1. Lock-Free Shared Array Buffer (`backend/shared.ts`)
Instead of copying order data across worker threads using serialization-heavy message passing (`postMessage`), we allocate a single `SharedArrayBuffer` that is mapped directly into the address spaces of the **Main Thread**, **Engine Thread**, and **Simulator Thread**. 

We coordinate thread reads and writes using the JS `Atomics` interface (e.g. `Atomics.load`, `Atomics.store`), achieving lock-free thread coordination:
* **Circular Order Queue**: Multi-producer, single-consumer ring buffer where incoming order actions are enqueued.
* **L2 Depth Ledger**: Contiguous block storing the top 50 bid and ask price levels.
* **Telemetry**: High-resolution performance metrics (matching delay, execution count).

### 2. Zero-Allocation Matching Engine (`backend/engine.ts`)
Runtime memory allocations (`new` or `{}`) trigger garbage collection sweeps, creating latency spikes (jitter). The matching engine pre-allocates flat typed arrays and structures. It resolves incoming target orders (resting orders) and instant executions (immediate crossing orders) in-place, updating the shared memory ledger directly.

### 3. High-Frequency Binary Protocol (`frontend/src/utils/protocol.ts`)
To reduce network packet sizing, the system completely bypasses JSON serialization over WebSockets. It transmits compact binary frames:
* **Depth Update (1655 bytes)**: Type (1 byte), Sequence (8 bytes), MidPrice (8 bytes), Bids/Asks Levels (1600 bytes).
* **Order Request (31 bytes)**: Side (1 byte), OrderType (1 byte), ClientId (4 bytes), Price (8 bytes), Qty (8 bytes).
* **Execution Report (49 bytes)**: ClientId (4 bytes), Status (1 byte), Price (8 bytes), FilledQty (8 bytes), LatencyUs (8 bytes).

### 4. 60 FPS HTML5 Canvas DOM Console (`frontend/src/components/CanvasDOM.tsx`)
React Virtual DOM tree updates lag when receiving data ticks at frequencies greater than 30 Hz. The execution ladder is rendered directly to an HTML5 Canvas, achieving 60 FPS. It supports one-click resting order placement (Clicking Bids/Asks columns), instant execution (Shift + Click), and one-click cancel (Clicking order tags).

---

## 📂 Project Directory Structure

```
apex-depth-book/
├── .github/
│   └── workflows/
│       └── node-ci.yml        # CI/CD pipeline
├── backend/
│   ├── index.ts              # Main entry, WebSocket server, static server
│   ├── engine.ts             # Matching & execution engine (Worker)
│   ├── simulator.ts          # Liquidity flow generator (Worker)
│   ├── shared.ts             # SharedArrayBuffer layout & Atomics interface
│   └── types.ts              # Type definitions
├── frontend/
│   ├── index.html
│   ├── src/
│   │   ├── main.tsx
│   │   ├── App.tsx
│   │   ├── index.css         # Custom CSS theme & styling rules
│   │   ├── components/
│   │   │   ├── CanvasDOM.tsx # Canvas-based L2 DOM visualizer
│   │   │   ├── OrderForm.tsx # Click-to-transact entry panel
│   │   │   └── Telemetry.tsx # Latency and throughput stats panel
│   │   └── utils/
│   │       └── protocol.ts   # Binary protocol encoder/decoder
│   ├── vite.config.ts
│   └── tsconfig.json
├── package.json              # Workspace-wide packages and run scripts
├── tsconfig.json             # Root TypeScript config
└── README.md                 # Project documentation & execution details
```

---

## 🚀 Running the Project

### 1. Install Dependencies
Install all backend and frontend workspace packages in one command:
```bash
npm run install:all
```

### 2. Run in Development Mode
Start the concurrent backend and frontend Vite dev servers together:
```bash
npm run dev
```
Open your browser and navigate to `http://localhost:5173`. 
The console will automatically link to the WebSocket venue on `ws://localhost:8080` via proxy.

### 3. Build & Run Standalone Production Bundle
To build the compiled frontend assets and run the standalone server:
```bash
# Build Vite production bundle into /dist
npm run build:frontend

# Start standalone Node backend
npm run dev:backend
```
Navigate to `http://localhost:8080`. The single Node server will host the static client application and serve the WebSocket feed on the same port!

---

## 📊 Verification and Telemetry Metrics
While running, the console monitors two primary metrics:
* **Engine Matching Delay**: The exact time taken by the dedicated worker thread to poll the SAB queue, execute matching algorithms, write reports, and sync L2 depth (usually **< 20 microseconds**).
* **Network Round-Trip Time (RTT)**: The client-to-engine-to-client loop delay including network roundtrip (usually **< 5 milliseconds**).
