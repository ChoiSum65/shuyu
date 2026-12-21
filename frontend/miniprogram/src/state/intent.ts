import { getEpoch, onAccountEpochChange } from './session'

export interface TabIntent {
  tab: 'home' | 'library' | 'shelf' | 'me'
  shelfTab?: 'mine' | 'waiting' | 'past' | 'saved'
  city?: string
  bookNo?: string
  epoch: number
}

export interface SupplementIntent {
  action: 'join' | 'respond'
  targetBookNo: string
  cycleId?: string
  source: string
  epoch: number
}

export interface AuthReturnIntent {
  action: 'join' | 'save' | 'publish' | 'flow' | 'shelf' | 'me' | 'addresses' | 'messages' | 'browse'
  bookNo?: string
  bookTitle?: string
  bookAuthor?: string
  bookCoverKey?: string
  bookPhotoId?: string
  cycleId?: string
  shelfTab?: 'mine' | 'waiting' | 'past' | 'saved'
  fromLabel?: string
  returnUrl?: string
  epoch: number
}

export interface AddressPickResult {
  addressId: string
  epoch: number
}

let tabIntent: TabIntent | null = null
let supplementIntent: SupplementIntent | null = null
let authReturnIntent: AuthReturnIntent | null = null
let addressPick: AddressPickResult | null = null

export function setTabIntent(intent: Omit<TabIntent, 'epoch'>): void {
  tabIntent = { ...intent, epoch: getEpoch() }
}

export function consumeTabIntent(expectedTab: TabIntent['tab']): TabIntent | null {
  if (!tabIntent || tabIntent.tab !== expectedTab) return null
  if (tabIntent.epoch !== getEpoch()) {
    tabIntent = null
    return null
  }
  const found = tabIntent
  tabIntent = null
  return found
}

export function setSupplementIntent(intent: Omit<SupplementIntent, 'epoch'>): void {
  supplementIntent = { ...intent, epoch: getEpoch() }
}

export function peekSupplementIntent(): SupplementIntent | null {
  if (!supplementIntent) return null
  if (supplementIntent.epoch !== getEpoch()) {
    supplementIntent = null
    return null
  }
  return supplementIntent
}

export function consumeSupplementIntent(): SupplementIntent | null {
  const current = peekSupplementIntent()
  supplementIntent = null
  return current
}

export function clearSupplementIntent(): void {
  supplementIntent = null
}

export function setAuthReturnIntent(intent: Omit<AuthReturnIntent, 'epoch'>): void {
  authReturnIntent = { ...intent, epoch: getEpoch() }
}

export function consumeAuthReturnIntent(): AuthReturnIntent | null {
  const current = authReturnIntent
  authReturnIntent = null
  return current
}

export function clearAuthReturnIntent(): void {
  authReturnIntent = null
}

export function setAddressPickResult(addressId: string): void {
  addressPick = { addressId, epoch: getEpoch() }
}

export function consumeAddressPickResult(): string | null {
  if (!addressPick) return null
  if (addressPick.epoch !== getEpoch()) {
    addressPick = null
    return null
  }
  const id = addressPick.addressId
  addressPick = null
  return id
}

export function clearAllPrivateIntents(): void {
  tabIntent = null
  supplementIntent = null
  addressPick = null
}

onAccountEpochChange(() => {
  clearAllPrivateIntents()
})
