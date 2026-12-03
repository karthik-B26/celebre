import { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';

export interface RealtimeHub {
  io?: SocketIOServer;
  emitRequestStatus(payload: {
    requestId: string;
    photographerId: string;
    status: string;
    utr?: string;
    unlocked?: string[];
    reason?: string;
    expiresAt?: number;
  }): void;
  emitInboundLogged(payload: Record<string, unknown>): void;
  close(): Promise<void>;
}

export function createRealtimeHub(httpServer?: HttpServer): RealtimeHub {
  if (!httpServer) {
    return {
      emitRequestStatus() {},
      emitInboundLogged() {},
      async close() {},
    };
  }

  const io = new SocketIOServer(httpServer, {
    cors: { origin: true, credentials: true },
  });

  io.on('connection', (socket) => {
    socket.on('subscribe:request', (requestId: string) => {
      if (typeof requestId === 'string' && requestId) {
        socket.join(`request:${requestId}`);
      }
    });
    socket.on('unsubscribe:request', (requestId: string) => {
      if (typeof requestId === 'string' && requestId) {
        socket.leave(`request:${requestId}`);
      }
    });
    socket.on('subscribe:photographer', (photographerId: string) => {
      if (typeof photographerId === 'string' && photographerId) {
        socket.join(`photographer:${photographerId}`);
      }
    });
    socket.on('subscribe:admin', () => {
      socket.join('admin');
    });
  });

  return {
    io,
    emitRequestStatus(payload) {
      io.to(`request:${payload.requestId}`).emit('request:status', payload);
      io.to(`photographer:${payload.photographerId}`).emit('request:status', payload);
      io.to('admin').emit('request:status', payload);
    },
    emitInboundLogged(payload) {
      io.to('admin').emit('inbound:logged', payload);
      if (typeof payload.photographerId === 'string' && payload.photographerId) {
        io.to(`photographer:${payload.photographerId}`).emit('inbound:logged', payload);
      }
    },
    async close() {
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}

