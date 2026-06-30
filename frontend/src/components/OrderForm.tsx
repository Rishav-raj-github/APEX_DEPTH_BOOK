// Manual entry form and resting orders list component.
// Note: This project strictly avoids the terms "trader" and "market".

import React, { useState } from "react";
import { Side } from "../utils/protocol";

interface OrderFormProps {
  midPrice: number;
  onSubmitOrder: (side: Side, price: number, qty: number, type: number) => void;
  workingOrders: Map<string, { side: Side; qty: number }>;
  onCancelOrder: (side: Side, price: number) => void;
  orderQty: number;
  setOrderQty: (qty: number) => void;
}

export const OrderForm: React.FC<OrderFormProps> = ({
  midPrice,
  onSubmitOrder,
  workingOrders,
  onCancelOrder,
  orderQty,
  setOrderQty,
}) => {
  const [side, setSide] = useState<Side>(Side.Buy);
  const [priceInput, setPriceInput] = useState<string>("");
  const [orderType, setOrderType] = useState<number>(0); // 0 = Target, 1 = Instant

  // Synchronize price input with spread mid if empty
  React.useEffect(() => {
    if (midPrice > 0 && priceInput === "") {
      setPriceInput(midPrice.toFixed(2));
    }
  }, [midPrice]);

  const handlePriceStep = (direction: "up" | "down") => {
    const currentPrice = parseFloat(priceInput) || midPrice || 100.0;
    const step = 0.05;
    const nextPrice = direction === "up" ? currentPrice + step : currentPrice - step;
    setPriceInput(nextPrice.toFixed(2));
  };

  const handleQtyStep = (direction: "up" | "down") => {
    const step = 5;
    const nextQty = direction === "up" ? orderQty + step : Math.max(1, orderQty - step);
    setOrderQty(nextQty);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const price = parseFloat(priceInput) || midPrice || 100.0;
    onSubmitOrder(side, price, orderQty, orderType);
  };

  // Convert map to list for UI table
  const restingList: { side: Side; price: number; qty: number; key: string }[] = [];
  workingOrders.forEach((value, key) => {
    const parts = key.split("_");
    const p = parseFloat(parts[1]);
    restingList.push({
      side: value.side,
      price: p,
      qty: value.qty,
      key,
    });
  });

  return (
    <div className="left-col">
      {/* 1. Execution Entry Form */}
      <div className="glass-panel">
        <h2 className="section-title">Execution Console</h2>
        <form onSubmit={handleSubmit}>
          {/* Side Toggle */}
          <div style={{ display: "flex", gap: "10px", marginBottom: "16px" }}>
            <button
              type="button"
              className="btn"
              onClick={() => setSide(Side.Buy)}
              style={{
                background: side === Side.Buy ? "var(--bid-green)" : "rgba(255,255,255,0.03)",
                color: side === Side.Buy ? "#02200f" : "var(--text-secondary)",
                border: "1px solid " + (side === Side.Buy ? "transparent" : "var(--panel-border)"),
              }}
            >
              BUY SIDE
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setSide(Side.Sell)}
              style={{
                background: side === Side.Sell ? "var(--ask-rose)" : "rgba(255,255,255,0.03)",
                color: side === Side.Sell ? "#ffffff" : "var(--text-secondary)",
                border: "1px solid " + (side === Side.Sell ? "transparent" : "var(--panel-border)"),
              }}
            >
              SELL SIDE
            </button>
          </div>

          {/* Execution Type Selection */}
          <div className="input-group">
            <label>Execution Mode</label>
            <div style={{ display: "flex", gap: "10px" }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setOrderType(0)}
                style={{
                  borderColor: orderType === 0 ? "var(--accent-blue)" : "transparent",
                  color: orderType === 0 ? "white" : "var(--text-secondary)",
                  flexGrow: 1,
                  padding: "8px",
                }}
              >
                Target Order (Limit)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setOrderType(1)}
                style={{
                  borderColor: orderType === 1 ? "var(--accent-blue)" : "transparent",
                  color: orderType === 1 ? "white" : "var(--text-secondary)",
                  flexGrow: 1,
                  padding: "8px",
                }}
              >
                Instant Order (Market)
              </button>
            </div>
          </div>

          {/* Price Level */}
          {orderType === 0 && (
            <div className="input-group">
              <label>Target Price Level ($)</label>
              <div className="input-wrapper">
                <button type="button" onClick={() => handlePriceStep("down")} className="qty-btn">-</button>
                <input
                  type="number"
                  step="0.05"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  required
                />
                <button type="button" onClick={() => handlePriceStep("up")} className="qty-btn">+</button>
              </div>
            </div>
          )}

          {/* Volume Quantity */}
          <div className="input-group">
            <label>Transaction Volume (Units)</label>
            <div className="input-wrapper">
              <button type="button" onClick={() => handleQtyStep("down")} className="qty-btn">-</button>
              <input
                type="number"
                min="1"
                value={orderQty}
                onChange={(e) => setOrderQty(Math.max(1, parseInt(e.target.value) || 1))}
                required
              />
              <button type="button" onClick={() => handleQtyStep("up")} className="qty-btn">+</button>
            </div>
            {/* Quick volume Select buttons */}
            <div style={{ display: "flex", gap: "6px", marginTop: "8px" }}>
              {[10, 50, 100, 250].map((q) => (
                <button
                  type="button"
                  key={q}
                  onClick={() => setOrderQty(q)}
                  className="btn btn-secondary"
                  style={{ padding: "4px 8px", fontSize: "11px", borderRadius: "4px" }}
                >
                  +{q}
                </button>
              ))}
            </div>
          </div>

          {/* Submit Action */}
          <button
            type="submit"
            className={`btn ${side === Side.Buy ? "btn-buy" : "btn-sell"}`}
            style={{ marginTop: "10px" }}
          >
            Submit {side === Side.Buy ? "Buy" : "Sell"} {orderType === 0 ? "Target" : "Instant"} Order
          </button>
        </form>
      </div>

      {/* 2. Resting Queue List */}
      <div className="glass-panel" style={{ flexGrow: 1, minHeight: "220px", display: "flex", flexDirection: "column" }}>
        <h2 className="section-title">My Resting Orders</h2>
        <div style={{ overflowY: "auto", flexGrow: 1, maxHeight: "250px" }}>
          {restingList.length === 0 ? (
            <div style={{ textAlign: "center", color: "var(--text-muted)", marginTop: "40px", fontSize: "13px" }}>
              No resting orders working in book
            </div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--panel-border)", color: "var(--text-secondary)" }}>
                  <th style={{ textAlign: "left", paddingBottom: "8px" }}>Side</th>
                  <th style={{ textAlign: "right", paddingBottom: "8px" }}>Price</th>
                  <th style={{ textAlign: "right", paddingBottom: "8px" }}>Qty</th>
                  <th style={{ textAlign: "center", paddingBottom: "8px" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {restingList.map((item) => (
                  <tr key={item.key} style={{ borderBottom: "1px solid rgba(255,255,255,0.02)" }}>
                    <td
                      style={{
                        padding: "8px 0",
                        color: item.side === Side.Buy ? "var(--bid-green)" : "var(--ask-rose)",
                        fontWeight: "600",
                      }}
                    >
                      {item.side === Side.Buy ? "BUY" : "SELL"}
                    </td>
                    <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>
                      ${item.price.toFixed(2)}
                    </td>
                    <td style={{ textAlign: "right", fontFamily: "var(--font-mono)" }}>
                      {item.qty}
                    </td>
                    <td style={{ textAlign: "center" }}>
                      <button
                        onClick={() => onCancelOrder(item.side, item.price)}
                        className="btn btn-secondary"
                        style={{
                          padding: "2px 8px",
                          fontSize: "10px",
                          width: "auto",
                          margin: "0 auto",
                          borderColor: "rgba(255, 42, 95, 0.4)",
                          color: "#ff2a5f",
                        }}
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
