// Thin fetch wrapper and the live WebSocket. The token lives in an HttpOnly cookie.
import type { SignIn } from '../../shared/leetcode';

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { signIn: data.signIn as SignIn | undefined });
  return data as T;
}

type Listener = (msg: any) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let queue: string[] = [];
let build: string | null = null; // the server build this page was loaded from

function connect() {
  socket = new WebSocket(`ws://${location.host}/ws`);
  socket.onopen = () => {
    for (const m of queue) socket!.send(m);
    queue = [];
    listeners.forEach((l) => l({ t: 'ws-open' }));
    // After an update the server restarts itself. A different build on the other end means this page
    // is the old client: load the new one.
    fetch('/api/boot')
      .then((r) => r.json())
      .then((b) => {
        if (build && b.build && b.build !== build) location.reload();
        build = b.build ?? build;
      })
      .catch(() => {});
  };
  socket.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    listeners.forEach((l) => l(msg));
  };
  socket.onclose = () => {
    listeners.forEach((l) => l({ t: 'ws-closed' }));
    setTimeout(connect, 1500); // the server owns the coach pty, so a reconnect re-attaches
  };
}

export function onMessage(l: Listener): () => void {
  if (!socket) connect();
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function send(msg: object) {
  const text = JSON.stringify(msg);
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(text);
  else queue.push(text);
}
