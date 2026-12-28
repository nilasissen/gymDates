// A profile that has just switched Social on may not have finished its normal state push. The
// server correctly answers social-off until it does, so an explicit open may push once and retry.
// This never turns Social on by itself; when the setting is off the retry gets the same answer.
import { useStore } from '../store/useStore.js'

export async function socialCall(fn) {
  const session = useStore.getState()
  const account = session.user?.id ?? null
  try {
    return await fn()
  } catch (e) {
    if (e?.data?.code !== 'social-off') throw e
    // An in-flight request belongs to the account that started it. If another account took over
    // while it was waiting, do not push their state or retry the call as them.
    if ((useStore.getState().user?.id ?? null) !== account) throw e
    await useStore.getState().pushState()
    if ((useStore.getState().user?.id ?? null) !== account) throw e
    return fn()
  }
}
