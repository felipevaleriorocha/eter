import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createEterPolicyService,
  getEterPolicyService,
  resetEterPolicyServiceForTests,
  type EterPolicyService
} from './eter-policy-service'

const electronMock = vi.hoisted(() => {
  const willQuitListeners: (() => void)[] = []
  let userDataDir = ''
  const getPath = vi.fn((name: string): string => {
    if (name !== 'userData') {
      throw new Error(`Unexpected app.getPath request: ${name}`)
    }
    return userDataDir
  })
  const once = vi.fn((event: string, listener: () => void): void => {
    if (event === 'will-quit') {
      willQuitListeners.push(listener)
    }
  })
  const removeListener = vi.fn((event: string, listener: () => void): void => {
    if (event !== 'will-quit') {
      return
    }
    const index = willQuitListeners.indexOf(listener)
    if (index !== -1) {
      willQuitListeners.splice(index, 1)
    }
  })
  return {
    getPath,
    once,
    removeListener,
    setUserDataDir(dir: string): void {
      userDataDir = dir
    },
    emitWillQuit(): void {
      for (const listener of willQuitListeners.splice(0)) {
        listener()
      }
    },
    willQuitListenerCount(): number {
      return willQuitListeners.length
    },
    reset(): void {
      willQuitListeners.length = 0
      userDataDir = ''
      getPath.mockClear()
      once.mockClear()
      removeListener.mockClear()
    }
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: electronMock.getPath,
    once: electronMock.once,
    removeListener: electronMock.removeListener
  }
}))

const tempDirs: string[] = []
const createdServices: EterPolicyService[] = []

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'eter-policy-service-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  resetEterPolicyServiceForTests()
  for (const service of createdServices.splice(0)) {
    service.dispose()
  }
  electronMock.reset()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('eter-policy-service', () => {
  it('creates the database lazily on first getEterPolicyService call', () => {
    expect(electronMock.getPath).not.toHaveBeenCalled()
    expect(electronMock.once).not.toHaveBeenCalled()

    const userDataDir = createTempDir()
    electronMock.setUserDataDir(userDataDir)
    const expectedDbPath = join(userDataDir, 'eter-policy.db')
    expect(existsSync(expectedDbPath)).toBe(false)

    const service = getEterPolicyService()
    expect(electronMock.getPath).toHaveBeenCalledTimes(1)
    expect(electronMock.getPath).toHaveBeenCalledWith('userData')
    expect(electronMock.once).toHaveBeenCalledTimes(1)
    expect(electronMock.once).toHaveBeenCalledWith('will-quit', expect.any(Function))
    expect(service.dbPath).toBe(expectedDbPath)
    expect(existsSync(expectedDbPath)).toBe(true)
    expect(service.db.getSchemaVersion()).toBe(1)
    expect(service.db.getJournalMode().toLowerCase()).toBe('wal')
  })

  it('returns the same singleton instance on repeated calls and registers will-quit once', () => {
    electronMock.setUserDataDir(createTempDir())

    const first = getEterPolicyService()
    const second = getEterPolicyService()

    expect(second).toBe(first)
    expect(electronMock.getPath).toHaveBeenCalledTimes(1)
    expect(electronMock.once).toHaveBeenCalledTimes(1)
  })

  it('closes the database once on dispose and makes repeated dispose calls idempotent', () => {
    electronMock.setUserDataDir(createTempDir())
    const service = getEterPolicyService()
    const closeSpy = vi.spyOn(service.db, 'close')

    service.dispose()
    expect(() => service.dispose()).not.toThrow()
    expect(closeSpy).toHaveBeenCalledTimes(1)

    electronMock.emitWillQuit()
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('disposes the singleton when Electron emits will-quit', () => {
    electronMock.setUserDataDir(createTempDir())
    const service = getEterPolicyService()
    const closeSpy = vi.spyOn(service.db, 'close')

    electronMock.emitWillQuit()
    expect(closeSpy).toHaveBeenCalledTimes(1)

    expect(() => service.dispose()).not.toThrow()
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('disposes and clears the singleton in resetEterPolicyServiceForTests', () => {
    const firstDir = createTempDir()
    electronMock.setUserDataDir(firstDir)
    const first = getEterPolicyService()
    const closeSpy = vi.spyOn(first.db, 'close')

    resetEterPolicyServiceForTests()
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(electronMock.willQuitListenerCount()).toBe(0)

    const secondDir = createTempDir()
    electronMock.setUserDataDir(secondDir)
    const second = getEterPolicyService()

    expect(second).not.toBe(first)
    expect(second.dbPath).toBe(join(secondDir, 'eter-policy.db'))
    expect(existsSync(join(secondDir, 'eter-policy.db'))).toBe(true)
    expect(electronMock.once).toHaveBeenCalledTimes(2)
  })

  it('creates isolated services from injected dbPath or resolveDbPath without Electron', () => {
    const directDbPath = join(createTempDir(), 'custom', 'direct.db')
    const directService = createEterPolicyService({ dbPath: directDbPath })
    createdServices.push(directService)

    const resolvedDbPath = join(createTempDir(), 'resolved', 'policy.db')
    const resolvedService = createEterPolicyService({ resolveDbPath: () => resolvedDbPath })
    createdServices.push(resolvedService)

    expect(electronMock.getPath).not.toHaveBeenCalled()
    expect(electronMock.once).not.toHaveBeenCalled()
    expect(directService.dbPath).toBe(directDbPath)
    expect(resolvedService.dbPath).toBe(resolvedDbPath)
    expect(existsSync(directDbPath)).toBe(true)
    expect(existsSync(resolvedDbPath)).toBe(true)

    const directCloseSpy = vi.spyOn(directService.db, 'close')
    directService.dispose()
    directService.dispose()
    expect(directCloseSpy).toHaveBeenCalledTimes(1)
  })
})
