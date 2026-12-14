import type { CallRequest, CallResponse, WriteCallName } from '@ai-sdlc/control-contract';
import type { ViewApi } from '../service.js';

/** What a write call came to: the service's answer, or the reason it was refused or failed. */
export type WriteOutcome<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * Makes one write call. A refusal of the service (`ok: false` with its reason) and a failure of
 * the call itself (a closed connection, a timeout) both come back as a reason to show; nothing
 * is thrown, so a form never sticks on a rejected promise.
 */
export async function callWrite<N extends WriteCallName>(
  api: ViewApi,
  name: N,
  params: CallRequest<N>,
  project: string,
): Promise<WriteOutcome<Extract<CallResponse<N>, { ok: true }>>> {
  try {
    const r = (await api.call(name, params, project)) as { ok: boolean; reason?: string };
    if (r.ok) return { ok: true, value: r as Extract<CallResponse<N>, { ok: true }> };
    return { ok: false, reason: r.reason ?? 'The service refused the call.' };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
