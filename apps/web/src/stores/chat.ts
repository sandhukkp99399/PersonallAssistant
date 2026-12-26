import { create } from 'zustand';
import type { ActionRequest, AssistantMode, ChatEvent, FileMeta, Message } from '@pa/shared-types';
import { api, messageOf, queryClient } from '../services/api';

interface Live {
  conversationId: string | null;
  question: string | null;
  attachments: FileMeta[];
  text: string;
  tool: string | null;
  actions: ActionRequest[];
}
interface ChatState {
  live: Live | null;
  /** A conversation just created by a message, until the chat page has opened it. */
  created: string | null;
  error: { conversationId: string | null; message: string; draft: string; attachments: FileMeta[] } | null;
}
/** Lives outside the page so a reply keeps streaming while the user looks at another screen. */
export const useChat = create<ChatState>(() => ({ live: null, created: null, error: null }));

interface Thread {
  conversation: unknown;
  messages: Message[];
}
let controller: AbortController | null = null;
export const stopChat = () => controller?.abort();

export async function sendChat(input: {
  conversationId?: string;
  content?: string;
  attachments?: FileMeta[];
  mode?: AssistantMode;
  inputMethod?: 'text' | 'voice';
  regenerate?: boolean;
}): Promise<Message | null> {
  if (useChat.getState().live) return null;
  const { conversationId, content = '', attachments = [], regenerate } = input;
  const patch = (f: (l: Live) => Partial<Live>) => useChat.setState((s) => (s.live ? { live: { ...s.live, ...f(s.live) } } : s));
  let cid = conversationId ?? null;
  let final: Message | null = null;
  useChat.setState({
    error: null,
    created: null,
    live: { conversationId: cid, question: regenerate ? null : content, attachments, text: '', tool: null, actions: [] },
  });
  if (regenerate)
    queryClient.setQueryData<Thread>(['conversation', cid], (t) => {
      if (!t) return t;
      const last = t.messages.map((m) => m.role).lastIndexOf('user');
      return { ...t, messages: t.messages.slice(0, last + 1) };
    });
  controller = new AbortController();
  const onEvent = (e: ChatEvent) => {
    if (e.type === 'start') {
      cid = e.conversation._id;
      patch(() => ({ conversationId: cid }));
      if (!conversationId) useChat.setState({ created: cid });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } else if (e.type === 'text') patch((l) => ({ text: l.text + e.text, tool: null }));
    else if (e.type === 'tool') patch(() => ({ tool: e.state === 'running' ? e.name : null }));
    else if (e.type === 'action') patch((l) => ({ actions: [...l.actions, e.action] }));
    else if (e.type === 'done') final = e.message;
  };
  try {
    await api.chat(
      { conversationId, content, attachments: attachments.map((a) => a._id), mode: input.mode, inputMethod: input.inputMethod, regenerate },
      onEvent,
      controller.signal,
    );
  } catch (e) {
    if (!controller.signal.aborted)
      useChat.setState({
        error: {
          conversationId: cid,
          message: messageOf(e),
          draft: cid === (conversationId ?? null) && !regenerate ? content : '',
          attachments,
        },
      });
    // After Stop, the server needs a moment to save the partial reply.
    else await new Promise((r) => setTimeout(r, 400));
  }
  if (cid)
    await queryClient
      .fetchQuery({ queryKey: ['conversation', cid], queryFn: () => api.conversations.messages(cid!), staleTime: 0 })
      .catch(() => {});
  useChat.setState({ live: null });
  void queryClient.invalidateQueries({ queryKey: ['conversations'] });
  void queryClient.invalidateQueries({ queryKey: ['actions'] });
  void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  return final;
}
