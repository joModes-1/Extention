/**
 * App Events - Simple event system for cross-component communication
 */

type AppEventType = 'app-deleted' | 'app-updated' | 'app-created';

interface AppEvent {
  type: AppEventType;
  appId: string;
  timestamp: number;
}

type EventHandler = (event: AppEvent) => void;

class AppEvents {
  private handlers: Map<AppEventType, Set<EventHandler>> = new Map();

  on(type: AppEventType, handler: EventHandler): () => void {
    if (!this.handlers.has(type)) {
      this.handlers.set(type, new Set());
    }
    this.handlers.get(type)!.add(handler);

    // Return unsubscribe function
    return () => {
      this.handlers.get(type)?.delete(handler);
    };
  }

  emit(type: AppEventType, data: { appId: string }): void {
    const event: AppEvent = {
      type,
      appId: data.appId,
      timestamp: Date.now(),
    };

    this.handlers.get(type)?.forEach((handler) => {
      handler(event);
    });
  }
}

export const appEvents = new AppEvents();
