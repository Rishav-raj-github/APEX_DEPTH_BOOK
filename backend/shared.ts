// Shared memory layout and synchronization using SharedArrayBuffer and Atomics.
// Note: This project strictly avoids the terms "trader" and "market".

import { Side, BOOK_DEPTH, QUEUE_CAPACITY } from "./types.js";

// Byte size constants
export const BUFFER_SIZE = 120_000;

// Byte Offsets
// Metadata Section (0 - 99)
const INIT_FLAG_OFFSET = 0;
const ENGINE_ACTIVE_OFFSET = 4;
const SEQUENCE_OFFSET = 8;
const MID_PRICE_OFFSET = 16;
const LAST_EXEC_PRICE_OFFSET = 24;
const TOTAL_EXECS_OFFSET = 32;
const MATCH_LATENCY_NS_OFFSET = 40;

// Book Depth Section (100 - 1999)
const BIDS_START_OFFSET = 100;
const ASKS_START_OFFSET = BIDS_START_OFFSET + (BOOK_DEPTH * 16); // 100 + 800 = 900

// Order Submission Queue Section (2000 - 34999)
const SUB_QUEUE_WRITE_OFFSET = 2000;
const SUB_QUEUE_READ_OFFSET = 2004;
const SUB_QUEUE_DATA_OFFSET = 2008;
const SUB_SLOT_SIZE = 32; // [type:1, side:1, pad:2, clientId:4, price:8, qty:8, timestampUs:8]

// Execution Report Queue Section (35000 - 89999)
const REP_QUEUE_WRITE_OFFSET = 35000;
const REP_QUEUE_READ_OFFSET = 35004;
const REP_QUEUE_DATA_OFFSET = 35008;
const REP_SLOT_SIZE = 48; // [clientId:4, status:1, side:1, pad:2, price:8, filledQty:8, remainQty:8, latencyUs:8, timestampUs:8]

export class DepthLedgerShared {
  public buffer: SharedArrayBuffer;
  private view: DataView;
  private i32: Int32Array;
  private u8: Uint8Array;

  constructor(bufferOrSize: SharedArrayBuffer | number) {
    if (typeof bufferOrSize === "number") {
      this.buffer = new SharedArrayBuffer(bufferOrSize);
    } else {
      this.buffer = bufferOrSize;
    }
    this.view = new DataView(this.buffer);
    this.i32 = new Int32Array(this.buffer);
    this.u8 = new Uint8Array(this.buffer);
  }

  // Initialisation Status
  public initialize(): void {
    this.view.setInt32(INIT_FLAG_OFFSET, 1, true);
  }

  public isInitialized(): boolean {
    return this.view.getInt32(INIT_FLAG_OFFSET, true) === 1;
  }

  // Engine Active Status
  public setEngineActive(active: boolean): void {
    this.view.setInt32(ENGINE_ACTIVE_OFFSET, active ? 1 : 0, true);
  }

  public isEngineActive(): boolean {
    return this.view.getInt32(ENGINE_ACTIVE_OFFSET, true) === 1;
  }

  // Telemetry Accessors
  public getSequence(): bigint {
    return this.view.getBigInt64(SEQUENCE_OFFSET, true);
  }

  public incrementSequence(): bigint {
    const nextSeq = this.getSequence() + 1n;
    this.view.setBigInt64(SEQUENCE_OFFSET, nextSeq, true);
    return nextSeq;
  }

  public getMidPrice(): number {
    return this.view.getFloat64(MID_PRICE_OFFSET, true);
  }

  public setMidPrice(price: number): void {
    this.view.setFloat64(MID_PRICE_OFFSET, price, true);
  }

  public getLastExecutionPrice(): number {
    return this.view.getFloat64(LAST_EXEC_PRICE_OFFSET, true);
  }

  public setLastExecutionPrice(price: number): void {
    this.view.setFloat64(LAST_EXEC_PRICE_OFFSET, price, true);
  }

  public getTotalExecutions(): bigint {
    return this.view.getBigInt64(TOTAL_EXECS_OFFSET, true);
  }

  public incrementTotalExecutions(): void {
    const next = this.getTotalExecutions() + 1n;
    this.view.setBigInt64(TOTAL_EXECS_OFFSET, next, true);
  }

  public getLastMatchLatencyNs(): bigint {
    return this.view.getBigInt64(MATCH_LATENCY_NS_OFFSET, true);
  }

  public setLastMatchLatencyNs(latency: bigint): void {
    this.view.setBigInt64(MATCH_LATENCY_NS_OFFSET, latency, true);
  }

  // Depth Accessors
  public getLevel(side: Side, index: number): { price: number; quantity: number } {
    const start = side === Side.Buy ? BIDS_START_OFFSET : ASKS_START_OFFSET;
    const offset = start + (index * 16);
    const price = this.view.getFloat64(offset, true);
    const quantity = this.view.getFloat64(offset + 8, true);
    return { price, quantity };
  }

  public setLevel(side: Side, index: number, price: number, quantity: number): void {
    const start = side === Side.Buy ? BIDS_START_OFFSET : ASKS_START_OFFSET;
    const offset = start + (index * 16);
    this.view.setFloat64(offset, price, true);
    this.view.setFloat64(offset + 8, quantity, true);
  }

  // Order Submission Queue Methods (Lock-free using Atomics)
  public submitOrder(
    type: number,
    clientId: number,
    side: Side,
    price: number,
    quantity: number,
    timestampUs: bigint
  ): boolean {
    const writeIdxIndex = SUB_QUEUE_WRITE_OFFSET / 4;
    const readIdxIndex = SUB_QUEUE_READ_OFFSET / 4;

    const currentWrite = Atomics.load(this.i32, writeIdxIndex);
    const currentRead = Atomics.load(this.i32, readIdxIndex);

    const nextWrite = (currentWrite + 1) % QUEUE_CAPACITY;
    if (nextWrite === currentRead) {
      return false; // Queue is full
    }

    const slotOffset = SUB_QUEUE_DATA_OFFSET + (currentWrite * SUB_SLOT_SIZE);

    this.view.setUint8(slotOffset, type);
    this.view.setUint8(slotOffset + 1, side);
    // bytes 2 and 3 are padding
    this.view.setInt32(slotOffset + 4, clientId, true);
    this.view.setFloat64(slotOffset + 8, price, true);
    this.view.setFloat64(slotOffset + 16, quantity, true);
    this.view.setBigInt64(slotOffset + 24, timestampUs, true);

    Atomics.store(this.i32, writeIdxIndex, nextWrite);
    return true;
  }

  public pollOrder(): {
    type: number;
    side: Side;
    clientId: number;
    price: number;
    quantity: number;
    timestampUs: bigint;
  } | null {
    const writeIdxIndex = SUB_QUEUE_WRITE_OFFSET / 4;
    const readIdxIndex = SUB_QUEUE_READ_OFFSET / 4;

    const currentWrite = Atomics.load(this.i32, writeIdxIndex);
    const currentRead = Atomics.load(this.i32, readIdxIndex);

    if (currentRead === currentWrite) {
      return null; // Queue is empty
    }

    const slotOffset = SUB_QUEUE_DATA_OFFSET + (currentRead * SUB_SLOT_SIZE);

    const type = this.view.getUint8(slotOffset);
    const side = this.view.getUint8(slotOffset + 1) as Side;
    const clientId = this.view.getInt32(slotOffset + 4, true);
    const price = this.view.getFloat64(slotOffset + 8, true);
    const quantity = this.view.getFloat64(slotOffset + 16, true);
    const timestampUs = this.view.getBigInt64(slotOffset + 24, true);

    const nextRead = (currentRead + 1) % QUEUE_CAPACITY;
    Atomics.store(this.i32, readIdxIndex, nextRead);

    return { type, side, clientId, price, quantity, timestampUs };
  }

  // Execution Report Queue Methods (Lock-free using Atomics)
  public submitReport(
    clientId: number,
    status: number,
    side: Side,
    price: number,
    filledQty: number,
    remainingQty: number,
    latencyUs: bigint,
    timestampUs: bigint
  ): boolean {
    const writeIdxIndex = REP_QUEUE_WRITE_OFFSET / 4;
    const readIdxIndex = REP_QUEUE_READ_OFFSET / 4;

    const currentWrite = Atomics.load(this.i32, writeIdxIndex);
    const currentRead = Atomics.load(this.i32, readIdxIndex);

    const nextWrite = (currentWrite + 1) % QUEUE_CAPACITY;
    if (nextWrite === currentRead) {
      return false; // Queue is full
    }

    const slotOffset = REP_QUEUE_DATA_OFFSET + (currentWrite * REP_SLOT_SIZE);

    this.view.setInt32(slotOffset, clientId, true);
    this.view.setUint8(slotOffset + 4, status);
    this.view.setUint8(slotOffset + 5, side);
    // bytes 6 and 7 are padding
    this.view.setFloat64(slotOffset + 8, price, true);
    this.view.setFloat64(slotOffset + 16, filledQty, true);
    this.view.setFloat64(slotOffset + 24, remainingQty, true);
    this.view.setBigInt64(slotOffset + 32, latencyUs, true);
    this.view.setBigInt64(slotOffset + 40, timestampUs, true);

    Atomics.store(this.i32, writeIdxIndex, nextWrite);
    return true;
  }

  public pollReport(): {
    clientId: number;
    status: number;
    side: Side;
    price: number;
    filledQty: number;
    remainingQty: number;
    latencyUs: bigint;
    timestampUs: bigint;
  } | null {
    const writeIdxIndex = REP_QUEUE_WRITE_OFFSET / 4;
    const readIdxIndex = REP_QUEUE_READ_OFFSET / 4;

    const currentWrite = Atomics.load(this.i32, writeIdxIndex);
    const currentRead = Atomics.load(this.i32, readIdxIndex);

    if (currentRead === currentWrite) {
      return null; // Queue is empty
    }

    const slotOffset = REP_QUEUE_DATA_OFFSET + (currentRead * REP_SLOT_SIZE);

    const clientId = this.view.getInt32(slotOffset, true);
    const status = this.view.getUint8(slotOffset + 4);
    const side = this.view.getUint8(slotOffset + 5) as Side;
    const price = this.view.getFloat64(slotOffset + 8, true);
    const filledQty = this.view.getFloat64(slotOffset + 16, true);
    const remainingQty = this.view.getFloat64(slotOffset + 24, true);
    const latencyUs = this.view.getBigInt64(slotOffset + 32, true);
    const timestampUs = this.view.getBigInt64(slotOffset + 40, true);

    const nextRead = (currentRead + 1) % QUEUE_CAPACITY;
    Atomics.store(this.i32, readIdxIndex, nextRead);

    return { clientId, status, side, price, filledQty, remainingQty, latencyUs, timestampUs };
  }
}
