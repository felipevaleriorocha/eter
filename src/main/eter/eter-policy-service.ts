import { app } from 'electron'
import { join } from 'node:path'
import { EterPolicyDb } from '@eter/orchestrator-policy/db'

export const ETER_POLICY_DB_FILENAME = 'eter-policy.db'

export type EterPolicyService = {
  readonly db: EterPolicyDb
  readonly dbPath: string
  dispose: () => void
}

export type EterPolicyServiceOptions = {
  dbPath?: string
  resolveDbPath?: () => string
}

let singleton: EterPolicyService | null = null
let registeredQuitListener: (() => void) | null = null

export function resolveDefaultEterPolicyDbPath(): string {
  return join(app.getPath('userData'), ETER_POLICY_DB_FILENAME)
}

function resolveServiceDbPath(options?: EterPolicyServiceOptions): string {
  if (options?.dbPath !== undefined) {
    return options.dbPath
  }
  if (options?.resolveDbPath !== undefined) {
    return options.resolveDbPath()
  }
  return resolveDefaultEterPolicyDbPath()
}

export function createEterPolicyService(options?: EterPolicyServiceOptions): EterPolicyService {
  const dbPath = resolveServiceDbPath(options)
  const db = new EterPolicyDb(dbPath)
  let disposed = false

  const dispose = (): void => {
    if (disposed) {
      return
    }
    disposed = true
    db.close()
  }

  return { db, dbPath, dispose }
}

function registerWillQuitDisposeOnce(): void {
  if (registeredQuitListener !== null) {
    return
  }
  // Why: plain-Node callers with injected paths may run where electron's app export is absent.
  if (typeof app?.once !== 'function') {
    return
  }
  const onWillQuit = (): void => {
    registeredQuitListener = null
    singleton?.dispose()
  }
  registeredQuitListener = onWillQuit
  app.once('will-quit', onWillQuit)
}

/** Lazily opens the process-wide governance DB and disposes it once on Electron `will-quit`. */
export function getEterPolicyService(options?: EterPolicyServiceOptions): EterPolicyService {
  if (singleton !== null) {
    return singleton
  }
  const service = createEterPolicyService(options)
  singleton = service
  registerWillQuitDisposeOnce()
  return service
}

export function resetEterPolicyServiceForTests(): void {
  if (registeredQuitListener !== null) {
    // Why: test mocks often stub only app.once without removeListener.
    if (typeof app?.removeListener === 'function') {
      app.removeListener('will-quit', registeredQuitListener)
    }
    registeredQuitListener = null
  }
  if (singleton !== null) {
    singleton.dispose()
    singleton = null
  }
}
