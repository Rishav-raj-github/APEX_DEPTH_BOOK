// Background flow simulator generating continuous transaction activity and depth levels.
// Note: This project strictly avoids the terms "trader" and "market".

import { workerData } from "worker_threads";
import { DepthLedgerShared } from "./shared.js";
import { Side } from "./types.js";

const sharedBuffer = workerData.buffer;
const ledger = new DepthLedgerShared(sharedBuffer);

const SIMULATOR_CLIENT_ID = 8888;
let referencePrice = 100.00;

// Track mock levels we placed so we can cancel them
const activeBids = new Map<number, number>(); // Price -> Qty
const activeAsks = new Map<number, number>(); // Price -> Qty

function getMicroseconds(): bigint {
  return BigInt(Date.now() * 1000);
}

// Populate initial book layout
function seedInitialLiquidity(): void {
  console.log("[Simulator Worker] Seeding initial depth levels...");
  
  // Seed Bids: 95.0 to 99.9
  for (let i = 1; i <= 30; i++) {
    const price = Number((referencePrice - (i * 0.1)).toFixed(2));
    const qty = Math.floor(Math.random() * 150) + 10;
    activeBids.set(price, qty);
    ledger.submitOrder(
      0, // Target Order
      SIMULATOR_CLIENT_ID,
      Side.Buy,
      price,
      qty,
      getMicroseconds()
    );
  }

  // Seed Asks: 100.1 to 105.0
  for (let i = 1; i <= 30; i++) {
    const price = Number((referencePrice + (i * 0.1)).toFixed(2));
    const qty = Math.floor(Math.random() * 150) + 10;
    activeAsks.set(price, qty);
    ledger.submitOrder(
      0, // Target Order
      SIMULATOR_CLIENT_ID,
      Side.Sell,
      price,
      qty,
      getMicroseconds()
    );
  }
}

// Generate ongoing activity
function tickSimulator(): void {
  const choice = Math.random();

  // Reference price drift
  referencePrice += (Math.random() - 0.5) * 0.04;
  referencePrice = Number(referencePrice.toFixed(2));

  // Determine current spread
  const sortedBids = Array.from(activeBids.keys()).sort((a, b) => b - a);
  const sortedAsks = Array.from(activeAsks.keys()).sort((a, b) => a - b);

  const bestBid = sortedBids.length > 0 ? sortedBids[0] : referencePrice - 0.1;
  const bestAsk = sortedAsks.length > 0 ? sortedAsks[0] : referencePrice + 0.1;

  if (choice < 0.40) {
    // 40% chance to insert new liquidity order near the spread
    const side = Math.random() > 0.5 ? Side.Buy : Side.Sell;
    if (side === Side.Buy) {
      const price = Number((bestBid - (Math.floor(Math.random() * 5) * 0.1)).toFixed(2));
      const qty = Math.floor(Math.random() * 80) + 5;
      activeBids.set(price, (activeBids.get(price) || 0) + qty);
      ledger.submitOrder(0, SIMULATOR_CLIENT_ID, Side.Buy, price, qty, getMicroseconds());
    } else {
      const price = Number((bestAsk + (Math.floor(Math.random() * 5) * 0.1)).toFixed(2));
      const qty = Math.floor(Math.random() * 80) + 5;
      activeAsks.set(price, (activeAsks.get(price) || 0) + qty);
      ledger.submitOrder(0, SIMULATOR_CLIENT_ID, Side.Sell, price, qty, getMicroseconds());
    }
  } else if (choice < 0.70) {
    // 30% chance to submit an instant crossing order (transaction)
    const side = Math.random() > 0.5 ? Side.Buy : Side.Sell;
    const qty = Math.floor(Math.random() * 40) + 5;
    if (side === Side.Buy) {
      // Crossing buy order: executes at best ask
      ledger.submitOrder(1, SIMULATOR_CLIENT_ID, Side.Buy, bestAsk, qty, getMicroseconds());
      // Adjust our simulated asks trackers
      const currentAskQty = activeAsks.get(bestAsk) || 0;
      if (currentAskQty <= qty) {
        activeAsks.delete(bestAsk);
      } else {
        activeAsks.set(bestAsk, currentAskQty - qty);
      }
    } else {
      // Crossing sell order: executes at best bid
      ledger.submitOrder(1, SIMULATOR_CLIENT_ID, Side.Sell, bestBid, qty, getMicroseconds());
      // Adjust our simulated bids trackers
      const currentBidQty = activeBids.get(bestBid) || 0;
      if (currentBidQty <= qty) {
        activeBids.delete(bestBid);
      } else {
        activeBids.set(bestBid, currentBidQty - qty);
      }
    }
  } else {
    // 30% chance to cancel an order
    const side = Math.random() > 0.5 ? Side.Buy : Side.Sell;
    if (side === Side.Buy && sortedBids.length > 5) {
      const index = Math.floor(Math.random() * 5); // cancel near top
      const price = sortedBids[index];
      activeBids.delete(price);
      ledger.submitOrder(2, SIMULATOR_CLIENT_ID, Side.Buy, price, 0, getMicroseconds());
    } else if (side === Side.Sell && sortedAsks.length > 5) {
      const index = Math.floor(Math.random() * 5);
      const price = sortedAsks[index];
      activeAsks.delete(price);
      ledger.submitOrder(2, SIMULATOR_CLIENT_ID, Side.Sell, price, 0, getMicroseconds());
    }
  }

  // Cap levels so maps don't grow infinitely
  if (activeBids.size > 100) {
    const sorted = Array.from(activeBids.keys()).sort((a, b) => a - b);
    for (let i = 0; i < sorted.length - 100; i++) {
      activeBids.delete(sorted[i]);
    }
  }
  if (activeAsks.size > 100) {
    const sorted = Array.from(activeAsks.keys()).sort((a, b) => b - a);
    for (let i = 0; i < sorted.length - 100; i++) {
      activeAsks.delete(sorted[i]);
    }
  }

  // Schedule next simulation tick with randomized delays (30ms - 150ms) to simulate real feed jitter
  const nextDelay = Math.floor(Math.random() * 120) + 30;
  setTimeout(tickSimulator, nextDelay);
}

// Start Simulator
seedInitialLiquidity();
setTimeout(tickSimulator, 500);
