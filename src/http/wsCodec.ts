export const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

export function decodeWsFrames(buf: Buffer): {
  frames: Array<{ opcode: number; payload: Buffer }>;
  rest: Buffer;
} {
  const frames: Array<{ opcode: number; payload: Buffer }> = [];
  let offset = 0;

  while (offset + 2 <= buf.length) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = offset + 2;

    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buf.length) break;

    let payload = buf.subarray(pos + maskLen, pos + maskLen + len);
    if (masked) {
      const mask = buf.subarray(pos, pos + 4);
      const unmasked = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) {
        unmasked[i] = payload[i] ^ mask[i & 3];
      }
      payload = unmasked;
    }

    frames.push({ opcode, payload });
    offset = pos + maskLen + len;
  }

  return { frames, rest: buf.subarray(offset) };
}

export class PresenceHub {
  private rooms = new Map<
    string,
    Map<string, { state: unknown; send: (msg: unknown) => void }>
  >();

  join(
    room: string,
    clientId: string,
    state: unknown,
    send: (msg: unknown) => void,
  ) {
    let members = this.rooms.get(room);
    if (!members) {
      members = new Map();
      this.rooms.set(room, members);
    }
    members.set(clientId, { state, send });
    this.emitState(room);
  }

  leave(room: string, clientId: string) {
    const members = this.rooms.get(room);
    if (!members) return;
    if (members.delete(clientId)) {
      if (members.size === 0) this.rooms.delete(room);
      else this.emitState(room);
    }
  }

  leaveAll(clientId: string) {
    for (const room of [...this.rooms.keys()]) {
      this.leave(room, clientId);
    }
  }

  broadcast(room: string, fromClientId: string, event: string, data: unknown) {
    const members = this.rooms.get(room);
    if (!members) return;
    for (const [id, m] of members) {
      if (id !== fromClientId) {
        m.send({ type: 'presence.event', room, from: fromClientId, event, data });
      }
    }
  }

  getStats() {
    let members = 0;
    for (const room of this.rooms.values()) members += room.size;
    return { rooms: this.rooms.size, members };
  }

  private emitState(room: string) {
    const members = this.rooms.get(room);
    if (!members) return;
    const snapshot = [...members.entries()].map(([id, m]) => ({
      clientId: id,
      state: m.state,
    }));
    for (const m of members.values()) {
      m.send({ type: 'presence.state', room, members: snapshot });
    }
  }
}
