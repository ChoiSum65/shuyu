import { getEpoch, onAccountEpochChange } from './session'

export class SequenceGate {
  private seq = 0
  private readonly trackEpoch: boolean

  constructor(trackEpoch = true) {
    this.trackEpoch = trackEpoch
  }

  begin(): () => boolean {
    const id = ++this.seq
    const epoch = getEpoch()
    return () => id === this.seq && (!this.trackEpoch || epoch === getEpoch())
  }

  invalidate(): void {
    this.seq += 1
  }
}

interface CacheEntry<T> {
  value: T
  epoch: number
  at: number
}

const privateCache = new Map<string, CacheEntry<unknown>>()

export function getPrivateCache<T>(key: string, maxAgeMs = 30000): T | null {
  const entry = privateCache.get(key)
  if (!entry) return null
  if (entry.epoch !== getEpoch() || Date.now() - entry.at > maxAgeMs) {
    privateCache.delete(key)
    return null
  }
  return entry.value as T
}

export function setPrivateCache<T>(key: string, value: T): void {
  privateCache.set(key, { value, epoch: getEpoch(), at: Date.now() })
}

export function clearPrivateCache(): void {
  privateCache.clear()
}

onAccountEpochChange(() => {
  clearPrivateCache()
})
