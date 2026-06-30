// Main App Component coordinating WebSockets, state, order actions, and routing.
// Note: This project strictly avoids the terms "trader" and "market".

import React, { useEffect, useState, useRef } from "react";
import { CanvasDOM } from "./components/CanvasDOM";
import { OrderForm } from "./components/OrderForm";
import { Telemetry } from "./components/Telemetry";
import {
  Side,
  DepthLevel,
  deserializeMessage,
  serializeOrderRequest,
} from "./utils/protocol";
import { Activity, Cpu } from "lucide-react";

interface LogEntry {
  time: string;
  text: string;
  type: "ack" | "fill" | "cancel" | "reject";
}

export default function App() {
  const [clientId, setClientId] = useState<number>(0);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [sequence, setSequence] = useState<bigint>(0n);
  const [midPrice, setMidPrice] = useState<number>(100.0);
  const [lastExecPrice, setLastExecPrice] = useState<number>(0.0);
  const [totalExecutions, setTotalExecutions] = useState<bigint>(0n);
  const [engineLatencyNs, setEngineLatencyNs] = useState<bigint>(0n);
  const [clientRttUs, setClientRttUs] = useState<bigint>(0n);
  const [bids, setBids] = useState<DepthLevel[]>([]);
  const [asks, setAsks] = useState<DepthLevel[]>([]);

  // Default order quantity
  const [orderQty, setOrderQty] = useState<number>(50);

  // Map to store client resting orders: key "side_price" -> { side, qty }
  const [workingOrders, setWorkingOrders] = useState<Map<string, { side: Side; qty: number }>>(
    new Map()
  );

  // Telemetry arrays
  const [latencyHistory, setLatencyHistory] = useState<number[]>([]);
  const [logEntries, setLogEntries] = useState<LogEntry[]>([]);

  const wsRef = useRef<WebSocket | null>(null);

  const formatTime = (): string => {
    const d = new Date();
    return d.toTimeString().split(" ")[0] + "." + String(d.getMilliseconds()).padStart(3, "0");
  };

  const addLog = (text: string, type: "ack" | "fill" | "cancel" | "reject") => {
    setLogEntries((prev) => [
      { time: formatTime(), text, type },
      ...prev.slice(0, 49), // Keep top 50 log items
    ]);
  };

  const connectWS = () => {
    // Dynamic ws address matching http server URL (works on both Dev proxy and standalone bundle)
    const host = window.location.host;
    const wsUrl = window.location.protocol === "https:" ? `wss://${host}/ws` : `ws://${host}/ws`;
    
    // In local development, Vite serves on 5173, so fallback to backend ws port 8080
    const devWsUrl = host.includes("5173") ? "ws://localhost:8080/ws" : wsUrl;

    console.log(`Connecting to WebSocket Venue at: ${devWsUrl}`);
    const ws = new WebSocket(devWsUrl);
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      setIsConnected(true);
      addLog("Connected to high-speed execution venue", "ack");
    };

    ws.onmessage = (event) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      const parsed = deserializeMessage(event.data);
      if (!parsed) return;

      switch (parsed.type) {
        case "init":
          setClientId(parsed.clientId);
          addLog(`Participant registration complete. Client ID: ${parsed.clientId}`, "ack");
          break;

        case "depth":
          setSequence(parsed.data.sequence);
          setMidPrice(parsed.data.midPrice);
          setLastExecPrice(parsed.data.lastExecutionPrice);
          setTotalExecutions(parsed.data.totalExecutions);
          setEngineLatencyNs(parsed.data.engineLatencyNs);
          setBids(parsed.data.bids);
          setAsks(parsed.data.asks);
          break;

        case "report": {
          const report = parsed.data;
          const currentTimestampUs = BigInt(Date.now() * 1000);
          const rttUs = currentTimestampUs - report.timestampUs;
          setClientRttUs(rttUs);

          // Update RTT Graph data
          setLatencyHistory((prev) => {
            const next = [...prev, Number(rttUs)];
            if (next.length > 50) next.shift();
            return next;
          });

          const sideStr = report.side === Side.Buy ? "BUY" : "SELL";
          const orderKey = `${report.side}_${report.price}`;

          if (report.status === 0) {
            // Acknowledged
            setWorkingOrders((prev) => {
              const next = new Map(prev);
              next.set(orderKey, { side: report.side, qty: report.remainingQty });
              return next;
            });
            addLog(
              `ACK: resting order placed for ${sideStr} @ $${report.price.toFixed(2)} [Qty: ${report.remainingQty}]`,
              "ack"
            );
          } else if (report.status === 1 || report.status === 2) {
            // Fill (Partial or Full)
            setWorkingOrders((prev) => {
              const next = new Map(prev);
              if (report.remainingQty <= 0) {
                next.delete(orderKey);
              } else {
                next.set(orderKey, { side: report.side, qty: report.remainingQty });
              }
              return next;
            });
            
            const fillType = report.status === 2 ? "FULL FILL" : "PARTIAL FILL";
            addLog(
              `${fillType}: executed ${sideStr} @ $${report.price.toFixed(2)} [Filled: ${report.filledQty} | Remain: ${report.remainingQty}] (Engine: ${report.latencyUs}µs | RTT: ${(Number(rttUs) / 1000).toFixed(2)}ms)`,
              "fill"
            );
          } else if (report.status === 3) {
            // Cancelled
            setWorkingOrders((prev) => {
              const next = new Map(prev);
              next.delete(orderKey);
              return next;
            });
            addLog(`CANCEL: working order cleared for ${sideStr} @ $${report.price.toFixed(2)}`, "cancel");
          } else if (report.status === 4) {
            // Rejected
            setWorkingOrders((prev) => {
              const next = new Map(prev);
              next.delete(orderKey);
              return next;
            });
            addLog(`REJECTED: order denied for ${sideStr} @ $${report.price.toFixed(2)}`, "reject");
          }
          break;
        }
      }
    };

    ws.onclose = () => {
      setIsConnected(false);
      setClientId(0);
      setWorkingOrders(new Map());
      addLog("WebSocket disconnected from venue. Retrying in 2 seconds...", "reject");
      setTimeout(connectWS, 2000);
    };

    ws.onerror = (err) => {
      console.error("WS error:", err);
      ws.close();
    };

    wsRef.current = ws;
  };

  useEffect(() => {
    connectWS();
    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  // Submit Order Action
  const onSubmitOrder = (side: Side, price: number, qty: number, type: number) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      addLog("Failed to place order: Connection offline", "reject");
      return;
    }

    const priceRounded = Number(price.toFixed(2));
    const sideStr = side === Side.Buy ? "BUY" : "SELL";
    const typeStr = type === 0 ? "TARGET" : "INSTANT";

    addLog(`SUBMITTING: ${sideStr} ${typeStr} order at $${priceRounded.toFixed(2)} [${qty} Units]`, "ack");

    const payload = serializeOrderRequest(clientId, side, type, priceRounded, qty);
    wsRef.current.send(payload);
  };

  // Cancel Order Action
  const onCancelOrder = (side: Side, price: number) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      addLog("Failed to cancel order: Connection offline", "reject");
      return;
    }

    const priceRounded = Number(price.toFixed(2));
    const sideStr = side === Side.Buy ? "BUY" : "SELL";

    addLog(`CANCELLING: working order for ${sideStr} at $${priceRounded.toFixed(2)}`, "cancel");

    // Order type = 2 represents a cancel action in our binary protocol
    const payload = serializeOrderRequest(clientId, side, 2, priceRounded, 0);
    wsRef.current.send(payload);
  };

  return (
    <div className="app-container">
      {/* 1. Global Header Bar */}
      <header className="header">
        <div className="brand">
          <div className="logo-icon">⚡</div>
          <div>
            <h1>ApexDepthBook</h1>
            <div style={{ fontSize: "10px", color: "var(--text-secondary)", marginTop: "2px" }}>
              CONCURRENT SHARED-MEMORY DEPTH EXECUTION ENGINE
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <div className="status-badge" style={{ color: "var(--bid-green)", borderColor: "rgba(0, 230, 118, 0.15)" }}>
            <Activity size={14} style={{ marginRight: "2px" }} />
            <span>60 FPS CANVAS</span>
          </div>
          <div className="status-badge" style={{ color: "#00bcd4", borderColor: "rgba(0, 188, 212, 0.15)" }}>
            <Cpu size={14} style={{ marginRight: "2px" }} />
            <span>SAB THREADS</span>
          </div>
          <div className="status-badge">
            <span className={`status-indicator ${isConnected ? "connected" : ""}`} />
            <span>{isConnected ? `CONNECTED` : "DISCONNECTED"}</span>
          </div>
        </div>
      </header>

      {/* 2. Three-column Grid Layout */}
      <main className="main-grid">
        <OrderForm
          midPrice={midPrice}
          onSubmitOrder={onSubmitOrder}
          workingOrders={workingOrders}
          onCancelOrder={onCancelOrder}
          orderQty={orderQty}
          setOrderQty={setOrderQty}
        />
        
        <CanvasDOM
          bids={bids}
          asks={asks}
          midPrice={midPrice}
          lastPrice={lastExecPrice}
          clientId={clientId}
          workingOrders={workingOrders}
          onSubmitOrder={onSubmitOrder}
          onCancelOrder={onCancelOrder}
          orderQty={orderQty}
        />

        <Telemetry
          clientId={clientId}
          isConnected={isConnected}
          sequence={sequence}
          midPrice={midPrice}
          lastExecPrice={lastExecPrice}
          totalExecutions={totalExecutions}
          engineLatencyNs={engineLatencyNs}
          clientRttUs={clientRttUs}
          latencyHistory={latencyHistory}
          logEntries={logEntries}
        />
      </main>
    </div>
  );
}
