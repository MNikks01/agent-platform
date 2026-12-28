import type { Message } from '@platform/agent-runtime';

/** Older tool results are dropped from the conversation above this size. */
const MAX_CONVERSATION = 300_000;

/** Keeps the start of the conversation and its latest part; the middle loses only tool results. */
export function trimConversation(messages: Message[], max = MAX_CONVERSATION): Message[] {
  let size = JSON.stringify(messages).length;
  return messages.map((message) => {
    if (size <= max || message.role !== 'tool') return message;
    const shorter = { ...message, output: 'Removed to save space. Read it again if you need it.' };
    size -= JSON.stringify(message).length - JSON.stringify(shorter).length;
    return shorter;
  });
}
