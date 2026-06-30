// High-performance binary parser and serializer for ApexDepthBook wire communications.
// Note: This project strictly avoids the terms "trader" and "market".

export enum Side {
  Buy = 0,
  Sell = 1,
}

export interface DepthLevel {
  price: number;
  quantity: number;
}

export interface DepthUpdateMessage {
  sequence: bigint;
  timestampUs: bigint;
  midPrice: number;
  lastExecutionPrice: number;
  totalExecutions: bigint;
  engineLatencyNs: bigint;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface ExecutionReportMessage {
  clientId: number;
  status: number; // 0=Ack, 1=Partial, 2=Full, 3=Cancel, 4=Reject
  side: number; // 0=Buy, 1=Sell
  price: number;
  filledQty: number;
  remainingQty: number;
  latencyUs: bigint;
  timestampUs: bigint;
}

// Serialize Order request to binary format (Type 0x02)
// Size = 31 bytes
export function serializeOrderRequest(
  clientId: number,
  side: number,
  orderType: number, // 0=Target, 1=Instant, 2=Cancel
  price: number,
  quantity: number
): ArrayBuffer {
  const buffer = new ArrayBuffer(31);
  const view = new DataView(buffer);
  const timestampUs = BigInt(Date.now() * 1000);

  view.setUint8(0, 0x02); // Message Type
  view.setUint8(1, side);
  view.setUint8(2, orderType);
  view.setInt32(3, clientId, true);
  view.setFloat64(7, price, true);
  view.setFloat64(15, quantity, true);
  view.setBigInt64(23, timestampUs, true);

  return buffer;
}

// Deserialize WebSocket messages
export function deserializeMessage(data: ArrayBuffer): 
  | { type: "init"; clientId: number }
  | { type: "depth"; data: DepthUpdateMessage }
  | { type: "report"; data: ExecutionReportMessage }
  | null {
  const view = new DataView(data);
  if (data.byteLength < 1) return null;

  const type = view.getUint8(0);

  if (type === 0x00) {
    // Client ID Initialization packet
    const clientId = view.getInt32(1, true);
    return { type: "init", clientId };
  }

  if (type === 0x01) {
    // Depth update packet
    let offset = 1;
    const sequence = view.getBigInt64(offset, true); offset += 8;
    const timestampUs = view.getBigInt64(offset, true); offset += 8;
    const midPrice = view.getFloat64(offset, true); offset += 8;
    const lastExecutionPrice = view.getFloat64(offset, true); offset += 8;
    const totalExecutions = view.getBigInt64(offset, true); offset += 8;
    const engineLatencyNs = view.getBigInt64(offset, true); offset += 8;
    
    const bidCount = view.getUint16(offset, true); offset += 2;
    const askCount = view.getUint16(offset, true); offset += 2;

    const bids: DepthLevel[] = [];
    for (let i = 0; i < bidCount; i++) {
      const price = view.getFloat64(offset, true); offset += 8;
      const quantity = view.getFloat64(offset, true); offset += 8;
      if (price > 0 && quantity > 0) {
        bids.push({ price, quantity });
      }
    }

    const asks: DepthLevel[] = [];
    for (let i = 0; i < askCount; i++) {
      const price = view.getFloat64(offset, true); offset += 8;
      const quantity = view.getFloat64(offset, true); offset += 8;
      if (price > 0 && quantity > 0) {
        asks.push({ price, quantity });
      }
    }

    return {
      type: "depth",
      data: {
        sequence,
        timestampUs,
        midPrice,
        lastExecutionPrice,
        totalExecutions,
        engineLatencyNs,
        bids,
        asks
      }
    };
  }

  if (type === 0x03) {
    // Execution report packet
    const clientId = view.getInt32(1, true);
    const status = view.getUint8(5);
    const side = view.getUint8(6);
    // bytes 7 and 8 are padding
    const price = view.getFloat64(9, true);
    const filledQty = view.getFloat64(17, true);
    const remainingQty = view.getFloat64(25, true);
    const latencyUs = view.getBigInt64(33, true);
    const timestampUs = view.getBigInt64(41, true);

    return {
      type: "report",
      data: {
        clientId,
        status,
        side,
        price,
        filledQty,
        remainingQty,
        latencyUs,
        timestampUs
      }
    };
  }

  return null;
}
