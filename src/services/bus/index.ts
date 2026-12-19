import { emit } from '@tauri-apps/api/event'

import { subscribeVpsDeployLog, TEST_ALL_EVENT } from './create-bus-handlers'

export { subscribeVpsDeployLog }
export { useEventBus } from './use-event-bus'

/** The only emitter of the frontend-internal test-all event. */
export const emitTestAll = () => {
  void emit(TEST_ALL_EVENT)
}
