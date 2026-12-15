import type { ControlEvent, TerminalFrame } from '@ai-sdlc/control-contract';
import type { ViewApi } from '../service.js';

type Handler = (params: Record<string, unknown>, project: string) => unknown;

/** A stand-in for the service as a view sees it: answers by call name and emits events. */
export function createStubApi(handlers: Record<string, Handler>) {
  const calls: { name: string; params: Record<string, unknown>; project: string }[] = [];
  const listeners = new Set<(e: ControlEvent) => void>();
  const terminalListeners = new Set<(f: TerminalFrame) => void>();
  let seq = 0;
  const api: ViewApi = {
    call: ((name: string, params: Record<string, unknown>, project: string) => {
      calls.push({ name, params, project });
      const h = handlers[name];
      if (!h) return Promise.reject(new Error(`no stub for ${name}`));
      try {
        return Promise.resolve(h(params, project));
      } catch (e) {
        return Promise.reject(e);
      }
    }) as ViewApi['call'],
    subscribeEvents(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    subscribeTerminal(l) {
      terminalListeners.add(l);
      return () => void terminalListeners.delete(l);
    },
  };
  return {
    api,
    calls,
    /** Sends an output frame of a terminal to every subscriber. */
    emitTerminal(frame: TerminalFrame) {
      for (const l of terminalListeners) l(frame);
    },
    emit(project: string, source: ControlEvent['source']) {
      for (const l of listeners) l({ type: 'changed', project, seq: ++seq, source });
    },
  };
}
