export interface QueueUpdateEvent {
  eventType: string;
  occurredAt: string;
}

type QueueEventPublisher = (event: QueueUpdateEvent) => void;

let publisher: QueueEventPublisher | null = null;

export function configureQueueEventPublisher(nextPublisher: QueueEventPublisher): void {
  publisher = nextPublisher;
}

export function publishQueueUpdate(eventType: string): void {
  if (!publisher) return;

  publisher({
    eventType,
    occurredAt: new Date().toISOString()
  });
}
