// The crew's ear in a worker: listening to a whole track takes a few seconds
// and must not freeze the interface.

import { listen, type ListenHint } from './listen';
import type { AudioData } from '../../core/types';

interface Job {
  audio: AudioData;
  hint?: ListenHint;
}

const scope = self as unknown as { onmessage: ((e: MessageEvent<Job>) => void) | null; postMessage(m: unknown): void };

scope.onmessage = (e) => {
  try {
    scope.postMessage({ profile: listen(e.data.audio, e.data.hint ?? {}) });
  } catch (err) {
    scope.postMessage({ error: (err as Error).message });
  }
};
