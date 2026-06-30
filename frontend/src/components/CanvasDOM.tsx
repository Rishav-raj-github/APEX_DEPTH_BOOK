// High-frequency canvas-based DOM (Depth of Book) execution ladder.
// Note: This project strictly avoids the terms "trader" and "market".

import React, { useRef, useEffect, useState } from "react";
import { Side, DepthLevel } from "../utils/protocol";

interface CanvasDOMProps {
  bids: DepthLevel[];
  asks: DepthLevel[];
  midPrice: number;
  lastPrice: number;
  clientId: number;
  workingOrders: Map<string, { side: Side; qty: number }>; // key: "side_price" -> quantity
  onSubmitOrder: (side: Side, price: number, qty: number, type: number) => void;
  onCancelOrder: (side: Side, price: number) => void;
  orderQty: number; // default qty from form
}

export const CanvasDOM: React.FC<CanvasDOMProps> = ({
  bids,
  asks,
  midPrice,
  lastPrice,
  clientId,
  workingOrders,
  onSubmitOrder,
  onCancelOrder,
  orderQty,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const [hoveredCol, setHoveredCol] = useState<"bid" | "price" | "ask" | null>(null);
  const [centerPrice, setCenterPrice] = useState<number>(100.0);

  const rowHeight = 24;
  const tickSize = 0.05; // Tick increment size
  const maxRows = 28;

  // Center on MidPrice initially and when it drifts far away
  useEffect(() => {
    if (midPrice > 0 && Math.abs(centerPrice - midPrice) > 1.5) {
      setCenterPrice(Math.round(midPrice / tickSize) * tickSize);
    }
  }, [midPrice]);

  const handleRecenter = () => {
    if (midPrice > 0) {
      setCenterPrice(Math.round(midPrice / tickSize) * tickSize);
    }
  };

  // Convert bid/ask arrays to maps for O(1) coordinate rendering
  const bidsMap = new Map<number, number>();
  bids.forEach((b) => bidsMap.set(Number(b.price.toFixed(2)), b.quantity));

  const asksMap = new Map<number, number>();
  asks.forEach((a) => asksMap.set(Number(a.price.toFixed(2)), a.quantity));

  // Generate price rows relative to center price
  const priceRows: number[] = [];
  const startOffset = Math.floor(maxRows / 2);
  for (let i = startOffset; i > -startOffset; i--) {
    const price = centerPrice + i * tickSize;
    priceRows.push(Number(price.toFixed(2)));
  }

  // Handle Canvas Drawing Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Set pixel ratio for high DPI screens
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const width = rect.width;
    const height = rect.height;

    // Clear background
    ctx.fillStyle = "#070a13";
    ctx.fillRect(0, 0, width, height);

    // Grid layout parameters
    const colWidth = width / 3;
    const bidsColStart = 0;
    const priceColStart = colWidth;
    const asksColStart = colWidth * 2;

    // Draw Column Headers
    ctx.fillStyle = "#0c1122";
    ctx.fillRect(0, 0, width, 30);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 30);
    ctx.lineTo(width, 30);
    ctx.stroke();

    ctx.font = "bold 11px var(--font-sans)";
    ctx.fillStyle = "#8a99ad";
    ctx.textAlign = "center";
    ctx.fillText("BIDS (VOLUME)", colWidth / 2, 19);
    ctx.fillText("PRICE LEDGER", colWidth + colWidth / 2, 19);
    ctx.fillText("ASKS (VOLUME)", colWidth * 2 + colWidth / 2, 19);

    // Max volume for scaling bars
    const maxVolume = 300; 

    // Render Price Rows
    priceRows.forEach((price, index) => {
      const y = 30 + index * rowHeight;
      if (y + rowHeight > height) return;

      const isHovered = hoveredRow === index;
      const bidVolume = bidsMap.get(price) || 0;
      const askVolume = asksMap.get(price) || 0;

      // Draw alternate background
      ctx.fillStyle = index % 2 === 0 ? "rgba(255, 255, 255, 0.01)" : "rgba(0, 0, 0, 0.15)";
      ctx.fillRect(0, y, width, rowHeight);

      // Draw Row Borders
      ctx.strokeStyle = "rgba(255, 255, 255, 0.02)";
      ctx.beginPath();
      ctx.moveTo(0, y + rowHeight);
      ctx.lineTo(width, y + rowHeight);
      ctx.stroke();

      // Highlight hover row section
      if (isHovered) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
        ctx.fillRect(0, y, width, rowHeight);
        
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(0, 188, 212, 0.4)";
        ctx.strokeRect(1, y + 1, width - 2, rowHeight - 2);

        // Hover side context guide
        if (hoveredCol === "bid") {
          ctx.fillStyle = "rgba(0, 230, 118, 0.1)";
          ctx.fillRect(bidsColStart, y, colWidth, rowHeight);
        } else if (hoveredCol === "ask") {
          ctx.fillStyle = "rgba(255, 42, 95, 0.1)";
          ctx.fillRect(asksColStart, y, colWidth, rowHeight);
        }
      }

      // 1. Draw Bid Volume bar & Text
      if (bidVolume > 0) {
        const barWidth = Math.min((bidVolume / maxVolume) * colWidth, colWidth - 10);
        ctx.fillStyle = "rgba(0, 230, 118, 0.15)";
        // Extend bar from right to left (align to price column)
        ctx.fillRect(priceColStart - barWidth, y + 2, barWidth, rowHeight - 4);

        ctx.font = "12px var(--font-mono)";
        ctx.fillStyle = "#00e676";
        ctx.textAlign = "right";
        ctx.fillText(bidVolume.toString(), priceColStart - 8, y + 16);
      }

      // 2. Draw Ask Volume bar & Text
      if (askVolume > 0) {
        const barWidth = Math.min((askVolume / maxVolume) * colWidth, colWidth - 10);
        ctx.fillStyle = "rgba(255, 42, 95, 0.15)";
        // Extend bar from left to right (align to price column)
        ctx.fillRect(asksColStart, y + 2, barWidth, rowHeight - 4);

        ctx.font = "12px var(--font-mono)";
        ctx.fillStyle = "#ff2a5f";
        ctx.textAlign = "left";
        ctx.fillText(askVolume.toString(), asksColStart + 8, y + 16);
      }

      // 3. Draw Price Column
      ctx.textAlign = "center";
      ctx.font = "500 12px var(--font-mono)";
      
      const isSpread = price > (bids[0]?.price || 0) && price < (asks[0]?.price || 99999);
      const isLast = price === lastPrice;

      if (isLast) {
        ctx.fillStyle = "#00bcd4";
        ctx.fillRect(priceColStart + 2, y + 2, colWidth - 4, rowHeight - 4);
        ctx.fillStyle = "#050811";
        ctx.fillText(price.toFixed(2), priceColStart + colWidth / 2, y + 16);
      } else if (isSpread) {
        ctx.fillStyle = "#4e5d78";
        ctx.fillText(price.toFixed(2), priceColStart + colWidth / 2, y + 16);
      } else {
        ctx.fillStyle = price <= (bids[0]?.price || 0) ? "#a0ffd0" : "#ffb0c0";
        ctx.fillText(price.toFixed(2), priceColStart + colWidth / 2, y + 16);
      }

      // 4. Draw Working Orders markers
      const buyKey = `0_${price}`;
      const sellKey = `1_${price}`;
      const buyOrder = workingOrders.get(buyKey);
      const sellOrder = workingOrders.get(sellKey);

      if (buyOrder) {
        // Draw resting buy tag indicator (neon green badge on left edge)
        ctx.fillStyle = "#00e676";
        ctx.fillRect(6, y + 4, 30, rowHeight - 8);
        ctx.font = "bold 9px var(--font-sans)";
        ctx.fillStyle = "#02200f";
        ctx.textAlign = "center";
        ctx.fillText(`${buyOrder.qty}`, 21, y + 15);
      }

      if (sellOrder) {
        // Draw resting sell tag indicator (neon red badge on right edge)
        ctx.fillStyle = "#ff2a5f";
        ctx.fillRect(width - 36, y + 4, 30, rowHeight - 8);
        ctx.font = "bold 9px var(--font-sans)";
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.fillText(`${sellOrder.qty}`, width - 21, y + 15);
      }
    });

    // Draw grid columns dividers
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(colWidth, 0);
    ctx.lineTo(colWidth, height);
    ctx.moveTo(colWidth * 2, 0);
    ctx.lineTo(colWidth * 2, height);
    ctx.stroke();

  }, [bids, asks, priceRows, hoveredRow, hoveredCol, lastPrice, workingOrders, centerPrice]);

  // Handle canvas mouse move interactions
  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (y < 30) {
      setHoveredRow(null);
      setHoveredCol(null);
      return;
    }

    const rowIndex = Math.floor((y - 30) / rowHeight);
    if (rowIndex >= 0 && rowIndex < priceRows.length) {
      setHoveredRow(rowIndex);
      
      const colWidth = rect.width / 3;
      if (x < colWidth) setHoveredCol("bid");
      else if (x < colWidth * 2) setHoveredCol("price");
      else setHoveredCol("ask");
    } else {
      setHoveredRow(null);
      setHoveredCol(null);
    }
  };

  const handleMouseLeave = () => {
    setHoveredRow(null);
    setHoveredCol(null);
  };

  // Click row to submit/cancel orders
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (hoveredRow === null || hoveredCol === null) return;
    const targetPrice = priceRows[hoveredRow];

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;

    // Check if clicking existing working order indicator to cancel it
    const buyKey = `0_${targetPrice}`;
    const sellKey = `1_${targetPrice}`;

    if (x < 45 && workingOrders.has(buyKey)) {
      // Left edge click on Buy working order -> cancel it
      onCancelOrder(Side.Buy, targetPrice);
      return;
    }
    if (x > rect.width - 45 && workingOrders.has(sellKey)) {
      // Right edge click on Sell working order -> cancel it
      onCancelOrder(Side.Sell, targetPrice);
      return;
    }

    // Otherwise submit new target order at level
    // Click on Bid column = Buy, Ask column = Sell
    const side = hoveredCol === "bid" || (hoveredCol === "price" && x < rect.width / 2)
      ? Side.Buy
      : Side.Sell;

    // Shift key enables instantaneous execution order, standard is a RESTING target order
    const orderType = e.shiftKey ? 1 : 0; 
    onSubmitOrder(side, targetPrice, orderQty, orderType);
  };

  return (
    <div ref={containerRef} className="glass-panel center-col" style={{ flexGrow: 1, padding: "10px" }}>
      <div className="flex-between" style={{ marginBottom: "10px" }}>
        <h2 style={{ margin: 0 }} className="section-title">Execution Depth Ladder</h2>
        <div style={{ display: "flex", gap: "8px" }}>
          <button onClick={handleRecenter} className="btn btn-secondary" style={{ padding: "4px 10px", fontSize: "11px" }}>
            Re-Center Spread
          </button>
        </div>
      </div>
      <div style={{ flexGrow: 1, position: "relative", minHeight: "450px" }}>
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onClick={handleCanvasClick}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            cursor: hoveredCol === "price" ? "default" : "crosshair",
            borderRadius: "6px",
          }}
        />
      </div>
      <div style={{ fontSize: "10px", color: "var(--text-secondary)", marginTop: "8px", textAlign: "center" }}>
        ⚡ Click to place resting <strong>Target Order</strong> at price. Hold <strong>Shift + Click</strong> for <strong>Instant execution</strong>. Click green/red badges to Cancel.
      </div>
    </div>
  );
};
