import 'reflect-metadata'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { WorkspacePersistenceTransitionDto } from '../core-internal/core-internal.controller'

describe('WorkspacePersistenceTransitionDto', () => {
  it('normalizes numeric error codes before validation', async () => {
    const dto = plainToInstance(WorkspacePersistenceTransitionDto, {
      userId: 'user-1',
      workspaceKey: 'workspace-1',
      operationId: 'operation-1',
      status: 'DEGRADED',
      errorCode: 400,
    })

    expect(dto.errorCode).toBe('400')
    await expect(validate(dto)).resolves.toEqual([])
  })
})
