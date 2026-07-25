// ProWinTech Migration Suite — gateway service — WebSocket relay for Yjs topology updates
import {
  WebSocketGateway, WebSocketServer, SubscribeMessage,
  MessageBody, ConnectedSocket, OnGatewayConnection, OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger, Inject } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { authenticateSocket, scheduleExpiryCheck, clearExpiryCheck } from './ws-auth.util';
import { WS_JWT_VALIDATOR, type WsJwtValidator } from './ws-jwt-validator.interface';

@WebSocketGateway({ namespace: '/topology', cors: { origin: '*' } })
export class TopologyGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(TopologyGateway.name);
  private readonly rooms = new Map<string, Set<string>>();

  constructor(@Inject(WS_JWT_VALIDATOR) private readonly jwtValidator: WsJwtValidator) {}

  async handleConnection(client: Socket): Promise<void> {
    const ok = await authenticateSocket(client, (t) => this.jwtValidator.validateJwt(t), this.logger);
    if (!ok) {
      client.disconnect(true);
      return;
    }
    scheduleExpiryCheck(client, this.logger);
    this.logger.log('Client connected: ' + client.id);
  }

  handleDisconnect(client: Socket) {
    clearExpiryCheck(client);
    this.logger.log('Client disconnected: ' + client.id);
    this.rooms.forEach((members) => members.delete(client.id));
  }

  @SubscribeMessage('join')
  handleJoin(@MessageBody() projectId: string, @ConnectedSocket() client: Socket) {
    client.join('project:' + projectId);
    if (!this.rooms.has(projectId)) this.rooms.set(projectId, new Set());
    this.rooms.get(projectId)!.add(client.id);
    this.logger.log('Client ' + client.id + ' joined project ' + projectId);
  }

  @SubscribeMessage('yjs-update')
  handleYjsUpdate(
    @MessageBody() data: { projectId: string; update: Uint8Array },
    @ConnectedSocket() client: Socket,
  ) {
    client.to('project:' + data.projectId).emit('yjs-update', data.update);
  }
}
