// ProWinTech Migration Suite — gateway — WebSocket relay for migration-center monitoring
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger, Inject } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { authenticateSocket, scheduleExpiryCheck, clearExpiryCheck } from './ws-auth.util';
import { WS_JWT_VALIDATOR, type WsJwtValidator } from './ws-jwt-validator.interface';

@WebSocketGateway({ namespace: '/migration-center', cors: { origin: '*' } })
export class MigrationCenterGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(MigrationCenterGateway.name);

  constructor(@Inject(WS_JWT_VALIDATOR) private readonly jwtValidator: WsJwtValidator) {}

  async handleConnection(client: Socket): Promise<void> {
    const ok = await authenticateSocket(client, (t) => this.jwtValidator.validateJwt(t), this.logger);
    if (!ok) {
      client.disconnect(true);
      return;
    }
    scheduleExpiryCheck(client, this.logger);
    this.logger.log(`Client connected: ${client.id} user=${client.data['userId']}`);
  }

  handleDisconnect(client: Socket): void {
    clearExpiryCheck(client);
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('join')
  handleJoin(@MessageBody() projectId: string, @ConnectedSocket() client: Socket): void {
    client.join(`project:${projectId}`);
    this.logger.log(`Client ${client.id} joined migration project ${projectId}`);
  }

  /** Relay execution updates to project room subscribers. */
  broadcastExecutionUpdate(projectId: string, payload: unknown): void {
    this.server.to(`project:${projectId}`).emit('execution:update', payload);
  }

  /** Relay phase change events to project room subscribers. */
  broadcastPhaseChange(projectId: string, payload: unknown): void {
    this.server.to(`project:${projectId}`).emit('phase:change', payload);
  }
}
