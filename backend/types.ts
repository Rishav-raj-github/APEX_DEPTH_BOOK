// Core constants and types for the high-performance execution venue.
// Note: This project strictly avoids the terms "trader" and "market".

export const BOOK_DEPTH = 50; // Number of L2 depth levels on each side (bids/asks)
export const QUEUE_CAPACITY = 1024; // Circular queue capacity for incoming order actions

// Execution Side
export enum Side {
  Buy = 0,
  Sell = 1,
}

// Execution Order Type
export enum ExecutionOrderType {
  Target = 0,  // Target price order (queues in ledger; traditionally limit order)
  Instant = 1, // Instant execution order (crosses spread; traditionally market order)
}

// Execution Status
export enum ExecutionStatus {
  Acknowledged = 0,
  PartialFill = 1,
  FullFill = 2,
  Cancelled = 3,
  Rejected = 4,
}

// Order structure used in the shared memory circular queue
export interface QueuedOrder {
  type: number;       // 0 = Target, 1 = Instant, 2 = Cancel Action
  clientId: number;   // ID of the client participant submitting this order
  side: Side;         // Buy or Sell
  price: number;      // Price level
  quantity: number;   // Quantity to execute
  timestampUs: bigint;// Microsecond timestamp when submitted
}

// Structure representing an active working order in the engine
export interface WorkingOrder {
  id: number;         // Order ID (assigned by engine or client)
  clientId: number;
  side: Side;
  price: number;
  quantity: number;
  filled: number;
  timestampUs: bigint;
}
