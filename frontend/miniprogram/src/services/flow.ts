import type {
  Choice,
  Confirmation,
  DeliveryInput,
  Inbox,
  Invite,
  Position,
  Preview,
  Receipt,
  Transfer,
} from '@shuyu/client-core'
import { buildQuery, mpDelete, mpGet, mpPost, mpPut } from './api'

export function joinQueue(bookNo: string): Promise<Position> {
  return mpPost<Position>(`/books/${encodeURIComponent(bookNo)}/queue/me`)
}

export function leaveQueue(bookNo: string, entryId: string): Promise<void> {
  return mpDelete<void>(`/books/${encodeURIComponent(bookNo)}/queue/me${buildQuery({ entryId })}`)
}

export function fetchNextCandidate(bookNo: string, after?: string, previous = 0): Promise<Preview> {
  return mpGet<Preview>(
    `/books/${encodeURIComponent(bookNo)}/candidates${buildQuery({ after, previous: after ? previous : undefined })}`,
  )
}

export function inviteCandidate(bookNo: string, input: Invite): Promise<Transfer> {
  return mpPost<Transfer>(`/books/${encodeURIComponent(bookNo)}/cycles`, input)
}

export function fetchTransfer(cycleId: string): Promise<Transfer> {
  return mpGet<Transfer>(`/cycles/${encodeURIComponent(cycleId)}`)
}

export function acceptTransfer(cycleId: string, choice: Choice): Promise<Transfer> {
  return mpPost<Transfer>(`/cycles/${encodeURIComponent(cycleId)}/accept`, choice)
}

export function declineTransfer(cycleId: string): Promise<void> {
  return mpPost<void>(`/cycles/${encodeURIComponent(cycleId)}/decline`)
}

export function withdrawTransfer(cycleId: string): Promise<void> {
  return mpPost<void>(`/cycles/${encodeURIComponent(cycleId)}/withdraw`)
}

export function waitOverdue(cycleId: string): Promise<void> {
  return mpPost<void>(`/cycles/${encodeURIComponent(cycleId)}/wait`)
}

export function exitOverdue(cycleId: string): Promise<void> {
  return mpPost<void>(`/cycles/${encodeURIComponent(cycleId)}/exit`)
}

export function dispatchLeg(legId: string, input: DeliveryInput): Promise<Transfer> {
  return mpPost<Transfer>(`/legs/${encodeURIComponent(legId)}/dispatch`, input)
}

export function editLegDelivery(legId: string, input: DeliveryInput): Promise<Transfer> {
  return mpPost<Transfer>(`/legs/${encodeURIComponent(legId)}/delivery/edit`, input)
}

export function confirmLegReceipt(legId: string, input: Confirmation): Promise<Receipt> {
  return mpPost<Receipt>(`/legs/${encodeURIComponent(legId)}/confirm`, input)
}

export function finishReading(bookNo: string, station: number): Promise<void> {
  return mpPost<void>(`/books/${encodeURIComponent(bookNo)}/finish`, { station })
}

export function startReturn(cycleId: string): Promise<Transfer> {
  return mpPost<Transfer>(`/cycles/${encodeURIComponent(cycleId)}/return`)
}

export function updateReturnAddress(cycleId: string, choice: Choice): Promise<Transfer> {
  return mpPut<Transfer>(`/cycles/${encodeURIComponent(cycleId)}/return-address`, choice)
}

export function fetchMessages(): Promise<Inbox> {
  return mpGet<Inbox>('/me/messages')
}

export function readMessage(id: string): Promise<void> {
  return mpPost<void>(`/me/messages/${encodeURIComponent(id)}/read`)
}

export function acknowledgeMessage(id: string): Promise<void> {
  return mpPost<void>(`/me/messages/${encodeURIComponent(id)}/acknowledge`)
}

export function readAllOrdinaryMessages(): Promise<void> {
  return mpPost<void>('/me/messages/read-ordinary')
}
