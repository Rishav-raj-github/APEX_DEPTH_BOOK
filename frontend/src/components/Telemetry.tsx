// Telemetry metrics monitor, latency graph, and transaction execution logs.
// Note: This project strictly avoids the terms "trader" and "market".

import React, { useRef, useEffect } from "react";

interface TelemetryProps {
  clientId: number;
  isConnected: boolean;
  sequence: bigint;
  midPrice: number;
  lastExecPrice: number;
  totalExecutions: bigint;
  engineLatencyNs: bigint;
  clientRttUs: bigint;
  latencyHistory: number[]; // RTT values in microseconds
  logEntries: {
    time: string;
    text: string;
    type: "ack" | "fill" | "cancel" | "reject";
  }[];
}

export const Telemetry: React.FC<TelemetryProps> = ({
  clientId,
  isConnected,
  sequence,
  midPrice,
  lastExecPrice,
  totalExecutions,
  engineLatencyNs,
  clientRttUs,
  latencyHistory,
  logEntries,
}) => {
  const chartCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Draw local canvas line chart for RTT history
  useEffect(() => {
    const canvas = chartCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width;
    canvas.height = rect.height;

    const w = rect.width;
    const h = rect.height;

    // Clear background
    ctx.fillStyle = "#0c1122";
    ctx.fillRect(0, 0, w, h);

    // Draw grid lines
    ctx.strokeStyle = "rgba(255, 255, 255, 0.03)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const yLine = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, yLine);
      ctx.lineTo(w, yLine);
      ctx.stroke();
    }

    if (latencyHistory.length < 2) {
      ctx.fillStyle = "rgba(255,255,255,0.1)";
      ctx.font = "11px var(--font-sans)";
      ctx.textAlign = "center";
      ctx.fillText("Waiting for execution events...", w / 2, h / 2 + 4);
      return;
    }

    // Scale values
    const maxVal = Math.max(...latencyHistory, 5000); // minimum scale is 5ms (5000us)
    const minVal = Math.min(...latencyHistory, 0);

    const getX = (index: number) => {
      return (index / (latencyHistory.length - 1)) * w;
    };

    const getY = (val: number) => {
      const scale = maxVal - minVal;
      return h - 10 - ((val - minVal) / scale) * (h - 20);
    };

    // Draw area gradient under line
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(0, 188, 212, 0.25)");
    grad.addColorStop(1, "rgba(0, 188, 212, 0.0)");

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    latencyHistory.forEach((val, idx) => {
      ctx.lineTo(getX(idx), getY(val));
    });
    ctx.lineTo(getX(latencyHistory.length - 1), h);
    ctx.closePath();
    ctx.fill();

    // Draw line
    ctx.strokeStyle = "#00bcd4";
    ctx.lineWidth = 2;
    ctx.beginPath();
    latencyHistory.forEach((val, idx) => {
      if (idx === 0) ctx.moveTo(getX(idx), getY(val));
      else ctx.lineTo(getX(idx), getY(val));
    });
    ctx.stroke();

    // Draw last point dot
    const lastIdx = latencyHistory.length - 1;
    const lastVal = latencyHistory[lastIdx];
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(getX(lastIdx), getY(lastVal), 4, 0, Math.PI * 2);
    ctx.fill();

    // Draw label for last point
    ctx.font = "bold 9px var(--font-mono)";
    ctx.fillStyle = "#00bcd4";
    ctx.textAlign = "right";
    ctx.fillText(`${(lastVal / 1000).toFixed(2)}ms RTT`, w - 10, getY(lastVal) - 8);

    // Draw max value label top-left
    ctx.font = "9px var(--font-mono)";
    ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
    ctx.textAlign = "left";
    ctx.fillText(`Max: ${(maxVal / 1000).toFixed(1)}ms`, 8, 12);
  }, [latencyHistory]);

  const engineLatencyUs = Number(engineLatencyNs) / 1000;
  const engineLatencyMs = engineLatencyUs / 1000;

  return (
    <div className="right-col">
      {/* 1. System Metrics Dashboard */}
      <div className="glass-panel">
        <h2 className="section-title">Telemetry Hub</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          
          <div className="flex-between" style={{ borderBottom: "1px solid rgba(255,255,255,0.03)", paddingBottom: "6px" }}>
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Participant ID</span>
            <span style={{ fontFamily: "var(--font-mono)", fontWeight: "bold" }}>{clientId || "..."}</span>
          </div>

          <div className="flex-between" style={{ borderBottom: "1px solid rgba(255,255,255,0.03)", paddingBottom: "6px" }}>
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Engine State</span>
            <span style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: "600" }}>
              <span className={`status-indicator ${isConnected ? "connected" : ""}`} />
              {isConnected ? "ACTIVE" : "STANDBY"}
            </span>
          </div>

          <div className="flex-between" style={{ borderBottom: "1px solid rgba(255,255,255,0.03)", paddingBottom: "6px" }}>
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Update Sequence</span>
            <span style={{ fontFamily: "var(--font-mono)" }}>#{sequence.toString()}</span>
          </div>

          <div className="flex-between" style={{ borderBottom: "1px solid rgba(255,255,255,0.03)", paddingBottom: "6px" }}>
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Ledger Mid Price</span>
            <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent-blue)", fontWeight: "600" }}>
              ${midPrice > 0 ? midPrice.toFixed(2) : "0.00"}
            </span>
          </div>

          <div className="flex-between" style={{ borderBottom: "1px solid rgba(255,255,255,0.03)", paddingBottom: "6px" }}>
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Last Exec Price</span>
            <span style={{ fontFamily: "var(--font-mono)", color: "var(--ask-rose)", fontWeight: "600" }}>
              ${lastExecPrice > 0 ? lastExecPrice.toFixed(2) : "0.00"}
            </span>
          </div>

          <div className="flex-between" style={{ borderBottom: "1px solid rgba(255,255,255,0.03)", paddingBottom: "6px" }}>
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Venue Executions</span>
            <span style={{ fontFamily: "var(--font-mono)" }}>{totalExecutions.toString()} Fills</span>
          </div>

          {/* Engine Processing Latency */}
          <div style={{ marginTop: "8px", background: "rgba(0,0,0,0.2)", padding: "10px", borderRadius: "8px", border: "1px solid var(--panel-border)" }}>
            <div className="flex-between" style={{ marginBottom: "4px" }}>
              <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Engine Matching Delay</span>
              <span style={{ fontFamily: "var(--font-mono)", color: "#00ff88", fontWeight: "bold" }}>
                {engineLatencyUs > 0 ? `${engineLatencyUs.toFixed(2)} µs` : "0.00 µs"}
              </span>
            </div>
            <div className="flex-between">
              <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Network RTT</span>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent-blue)", fontWeight: "bold" }}>
                {clientRttUs > 0 ? `${(Number(clientRttUs) / 1000).toFixed(2)} ms` : "0.00 ms"}
              </span>
            </div>
          </div>

        </div>
      </div>

      {/* 2. Real-Time Latency Graph */}
      <div className="glass-panel">
        <h2 className="section-title">Latency Tracker (RTT)</h2>
        <div style={{ height: "130px", position: "relative", borderRadius: "8px", overflow: "hidden" }}>
          <canvas ref={chartCanvasRef} style={{ width: "100%", height: "100%" }} />
        </div>
      </div>

      {/* 3. Terminal Execution Logs */}
      <div className="glass-panel" style={{ flexGrow: 1, minHeight: "200px", display: "flex", flexDirection: "column" }}>
        <h2 className="section-title">Execution Reports Logger</h2>
        <div className="log-container" style={{ flexGrow: 1 }}>
          {logEntries.length === 0 ? (
            <div style={{ textAlign: "center", color: "var(--text-muted)", marginTop: "40px" }}>
              No execution reports received
            </div>
          ) : (
            logEntries.map((log, idx) => (
              <div key={idx} className={`log-entry ${log.type}`}>
                <span>[{log.time}]</span>
                <span style={{ marginLeft: "6px", flexGrow: 1 }}>{log.text}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
