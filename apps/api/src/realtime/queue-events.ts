export interface QueueUpdateEvent {
  eventType: string;
  occurredAt: string;
  ticketId?: number;
}

type QueueEventPublisher = (event: QueueUpdateEvent) => void;

let publisher: QueueEventPublisher | null = null;

export function configureQueueEventPublisher(nextPublisher: QueueEventPublisher): void {
  publisher = nextPublisher;
}

export function publishQueueUpdate(eventType: string, ticketId?: number): void {
  if (!publisher) return;

  publisher({
    eventType,
    occurredAt: new Date().toISOString(),
    ...(ticketId === undefined ? {} : { ticketId })
  });
}
