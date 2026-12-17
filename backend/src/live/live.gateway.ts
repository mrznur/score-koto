import {
  WebSocketGateway, WebSocketServer, OnGatewayConnection, OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { isValidApiKey } from '../common/api-key.guard';

@WebSocketGateway({ cors: { origin: '*' }, transports: ['websocket', 'polling'] })
export class LiveGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(LiveGateway.name);
  private readonly authed = new Set<string>();

  /** Authenticated sockets only; the scheduler skips upstream calls when this is 0. */
  get clientCount(): number { return this.authed.size; }

  handleConnection(client: Socket) {
    if (!isValidApiKey(client.handshake.auth?.apiKey, process.env.APP_API_KEY)) {
      this.logger.warn(`Rejected socket ${client.id}`);
      client.disconnect(true);
      return;
    }
    this.authed.add(client.id);
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.authed.delete(client.id);
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  pushFootballUpdate(matches: any[]) { this.server.emit('football:live', matches); }
  pushCricketUpdate(matches: any[]) { this.server.emit('cricket:live', matches); }
}
