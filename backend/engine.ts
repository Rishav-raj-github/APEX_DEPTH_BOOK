// High-performance matching and execution engine running on a dedicated Worker Thread.
// Note: This project strictly avoids the terms "trader" and "market".

import { parentPort, workerData } from "worker_threads";
import { DepthLedgerShared } from "./shared.js";
import { Side, ExecutionOrderType, ExecutionStatus, WorkingOrder } from "./types.js";

if (!parentPort) {
  throw new Error("Engine must be run as a worker thread");
}

const sharedBuffer = workerData.buffer;
const ledger = new DepthLedgerShared(sharedBuffer);

// local L3 order book state for order matching
const restingBids = new Map<number, WorkingOrder[]>();
const restingAsks = new Map<number, WorkingOrder[]>();

// Keep track of order ID generation
let nextOrderId = 1;

function getSortedPrices(side: Side): number[] {
  if (side === Side.Buy) {
    return Array.from(restingBids.keys()).sort((a, b) => b - a);
  } else {
    return Array.from(restingAsks.keys()).sort((a, b) => a - b);
  }
}

function syncL2BookToSharedMemory(): void {
  // Extract top 50 levels of bids and asks
  const sortedBidPrices = getSortedPrices(Side.Buy);
  const sortedAskPrices = getSortedPrices(Side.Sell);

  // Write top Bids
  for (let i = 0; i < 50; i++) {
    if (i < sortedBidPrices.length) {
      const price = sortedBidPrices[i];
      const orders = restingBids.get(price) || [];
      const totalQty = orders.reduce((sum, o) => sum + (o.quantity - o.filled), 0);
      if (totalQty > 0) {
        ledger.setLevel(Side.Buy, i, price, totalQty);
      } else {
        ledger.setLevel(Side.Buy, i, 0, 0);
      }
    } else {
      ledger.setLevel(Side.Buy, i, 0, 0);
    }
  }

  // Write top Asks
  for (let i = 0; i < 50; i++) {
    if (i < sortedAskPrices.length) {
      const price = sortedAskPrices[i];
      const orders = restingAsks.get(price) || [];
      const totalQty = orders.reduce((sum, o) => sum + (o.quantity - o.filled), 0);
      if (totalQty > 0) {
        ledger.setLevel(Side.Sell, i, price, totalQty);
      } else {
        ledger.setLevel(Side.Sell, i, 0, 0);
      }
    } else {
      ledger.setLevel(Side.Sell, i, 0, 0);
    }
  }

  // Update mid price
  const bestBid = sortedBidPrices.length > 0 ? sortedBidPrices[0] : 0;
  const bestAsk = sortedAskPrices.length > 0 ? sortedAskPrices[0] : 0;
  if (bestBid > 0 && bestAsk > 0) {
    ledger.setMidPrice((bestBid + bestAsk) / 2);
  } else if (bestBid > 0) {
    ledger.setMidPrice(bestBid);
  } else if (bestAsk > 0) {
    ledger.setMidPrice(bestAsk);
  } else {
    ledger.setMidPrice(100.0); // Default reference price
  }
}

// Perform execution matching
function matchOrder(
  clientId: number,
  side: Side,
  price: number,
  quantity: number,
  orderType: ExecutionOrderType,
  timestampUs: bigint,
  engineStartNs: bigint
): void {
  let remainingQty = quantity;
  const targetMap = side === Side.Buy ? restingAsks : restingBids;
  const sortedOppositePrices = side === Side.Buy 
    ? Array.from(restingAsks.keys()).sort((a, b) => a - b) // Ascending price (cheapest asks first)
    : Array.from(restingBids.keys()).sort((a, b) => b - a); // Descending price (most expensive bids first)

  let matchedQty = 0;

  for (const oppPrice of sortedOppositePrices) {
    // Check if price crosses
    if (orderType === ExecutionOrderType.Target) {
      if (side === Side.Buy && price < oppPrice) break;
      if (side === Side.Sell && price > oppPrice) break;
    }

    const oppositeOrders = targetMap.get(oppPrice) || [];
    let activeOrdersLeft = false;

    for (const oppOrder of oppositeOrders) {
      const oppOrderRemaining = oppOrder.quantity - oppOrder.filled;
      if (oppOrderRemaining <= 0) continue;

      const fillQty = Math.min(remainingQty, oppOrderRemaining);
      oppOrder.filled += fillQty;
      remainingQty -= fillQty;
      matchedQty += fillQty;

      // Log execution metrics
      ledger.incrementTotalExecutions();
      ledger.setLastExecutionPrice(oppPrice);

      const engineLatencyNs = process.hrtime.bigint() - engineStartNs;
      const latencyUs = engineLatencyNs / 1000n;
      ledger.setLastMatchLatencyNs(engineLatencyNs);

      // Report fill for resting order
      ledger.submitReport(
        oppOrder.clientId,
        oppOrder.filled === oppOrder.quantity ? ExecutionStatus.FullFill : ExecutionStatus.PartialFill,
        oppOrder.side,
        oppPrice,
        fillQty,
        oppOrder.quantity - oppOrder.filled,
        latencyUs,
        timestampUs
      );

      // Report fill for incoming order
      ledger.submitReport(
        clientId,
        remainingQty === 0 ? ExecutionStatus.FullFill : ExecutionStatus.PartialFill,
        side,
        oppPrice,
        fillQty,
        remainingQty,
        latencyUs,
        timestampUs
      );

      if (remainingQty <= 0) break;
      if (oppOrder.filled < oppOrder.quantity) {
        activeOrdersLeft = true;
      }
    }

    // Clean up empty levels
    const cleanedOrders = oppositeOrders.filter(o => o.filled < o.quantity);
    if (cleanedOrders.length > 0) {
      targetMap.set(oppPrice, cleanedOrders);
    } else {
      targetMap.delete(oppPrice);
    }

    if (remainingQty <= 0) break;
  }

  // If Target order and remaining volume left, rest it in the ledger queue
  if (remainingQty > 0 && orderType === ExecutionOrderType.Target) {
    const orderId = nextOrderId++;
    const restingOrder: WorkingOrder = {
      id: orderId,
      clientId,
      side,
      price,
      quantity,
      filled: matchedQty,
      timestampUs,
    };

    const selfMap = side === Side.Buy ? restingBids : restingAsks;
    const existing = selfMap.get(price) || [];
    existing.push(restingOrder);
    selfMap.set(price, existing);

    // Send Ack Report
    const engineLatencyNs = process.hrtime.bigint() - engineStartNs;
    const latencyUs = engineLatencyNs / 1000n;
    ledger.submitReport(
      clientId,
      matchedQty > 0 ? ExecutionStatus.PartialFill : ExecutionStatus.Acknowledged,
      side,
      price,
      matchedQty,
      remainingQty,
      latencyUs,
      timestampUs
    );
  } else if (remainingQty > 0 && orderType === ExecutionOrderType.Instant) {
    // Instant orders cancel remaining quantity automatically (Immediate-or-Cancel style)
    const engineLatencyNs = process.hrtime.bigint() - engineStartNs;
    const latencyUs = engineLatencyNs / 1000n;
    ledger.submitReport(
      clientId,
      matchedQty > 0 ? ExecutionStatus.PartialFill : ExecutionStatus.Rejected,
      side,
      price,
      matchedQty,
      0, // Zero remaining (cancelled/rejected rest)
      latencyUs,
      timestampUs
    );
  }
}

// Cancel action processing
function cancelClientOrders(clientId: number, side: Side, price: number, engineStartNs: bigint): void {
  const map = side === Side.Buy ? restingBids : restingAsks;
  const levelOrders = map.get(price);
  if (!levelOrders) {
    // Report rejected cancel (nothing to cancel)
    ledger.submitReport(
      clientId,
      ExecutionStatus.Rejected,
      side,
      price,
      0,
      0,
      (process.hrtime.bigint() - engineStartNs) / 1000n,
      BigInt(Date.now() * 1000)
    );
    return;
  }

  // Find and cancel orders for this client at this level
  const beforeCount = levelOrders.length;
  const keepOrders: WorkingOrder[] = [];
  let cancelledQty = 0;

  for (const o of levelOrders) {
    if (o.clientId === clientId) {
      cancelledQty += (o.quantity - o.filled);
      // Report cancel success
      ledger.submitReport(
        clientId,
        ExecutionStatus.Cancelled,
        side,
        price,
        0,
        0,
        (process.hrtime.bigint() - engineStartNs) / 1000n,
        BigInt(Date.now() * 1000)
      );
    } else {
      keepOrders.push(o);
    }
  }

  if (keepOrders.length > 0) {
    map.set(price, keepOrders);
  } else {
    map.delete(price);
  }

  if (cancelledQty === 0) {
    // If no order was cancelled
    ledger.submitReport(
      clientId,
      ExecutionStatus.Rejected,
      side,
      price,
      0,
      0,
      (process.hrtime.bigint() - engineStartNs) / 1000n,
      BigInt(Date.now() * 1000)
    );
  }
}

// Loop to process incoming events
function pollQueue(): void {
  while (true) {
    const order = ledger.pollOrder();
    if (!order) {
      // Yield to next Node event loop tick, preventing 100% CPU lock
      setImmediate(pollQueue);
      break;
    }

    const engineStartNs = process.hrtime.bigint();
    ledger.incrementSequence();

    if (order.type === 2) {
      // Cancel Action
      cancelClientOrders(order.clientId, order.side, order.price, engineStartNs);
    } else {
      // Place Order (Target or Instant)
      matchOrder(
        order.clientId,
        order.side,
        order.price,
        order.quantity,
        order.type,
        order.timestampUs,
        engineStartNs
      );
    }

    // Synchronize to Shared L2 Depth
    syncL2BookToSharedMemory();
  }
}

// Start processing loop
ledger.setEngineActive(true);
console.log("[Engine Worker] Concurrency started, polling queues...");
pollQueue();
