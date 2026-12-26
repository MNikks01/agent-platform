import { EVENT_TYPES, type ExecutionEvent } from '@platform/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiUrl } from './api.ts';

type Connection = 'live' | 'reconnecting' | 'ended' | 'refused';

/** Follows a run. The browser reconnects and resumes from the last event by itself. */
export function useEvents(workspaceId: string, executionId: string) {
  const [events, setEvents] = useState<ExecutionEvent[]>([]);
  const [connection, setConnection] = useState<Connection>('live');
  const cache = useQueryClient();
  useEffect(() => {
    const url = apiUrl(`/workspaces/${workspaceId}/executions/${executionId}/stream`);
    const source = new EventSource(url, { withCredentials: true });
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const receive = (message: MessageEvent<string>) => {
      const event = JSON.parse(message.data) as ExecutionEvent;
      setEvents((before) =>
        before.some((known) => known.sequence === event.sequence) ? before : [...before, event],
      );
      // The run's details follow, once per burst of events.
      clearTimeout(refresh);
      refresh = setTimeout(() => {
        void cache.invalidateQueries({ queryKey: ['execution', workspaceId, executionId] });
        void cache.invalidateQueries({ queryKey: ['approvals', workspaceId] });
      }, 100);
    };
    for (const type of EVENT_TYPES) source.addEventListener(type, receive);
    source.addEventListener('open', () => setConnection('live'));
    source.addEventListener('error', () =>
      setConnection(source.readyState === EventSource.CLOSED ? 'refused' : 'reconnecting'),
    );
    source.addEventListener('end', () => {
      source.close();
      setConnection('ended');
    });
    return () => source.close();
  }, [workspaceId, executionId, cache]);
  return { events, connection };
}
