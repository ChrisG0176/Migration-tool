import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '@pwt-ms/auth-guard';
import { QueueOperationsController } from '../src/queue-operations/queue-operations.controller';

describe('QueueOperationsController RBAC', () => {
  const reflector = new Reflector();
  const proto = QueueOperationsController.prototype as unknown as Record<string, () => unknown>;

  it('restricts failed-job listing and retry to operator roles', () => {
    expect(reflector.get<string[]>(ROLES_KEY, proto.failed)).toEqual(['admin', 'engineer']);
    expect(reflector.get<string[]>(ROLES_KEY, proto.retry)).toEqual(['admin']);
    expect(Reflect.getMetadata(METHOD_METADATA, proto.retry)).toBe(RequestMethod.POST);
  });
});
