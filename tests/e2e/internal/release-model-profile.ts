const modelIdentity = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/
const reasoningEfforts = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])

export function releaseModelProfile(environment: Record<string, string | undefined>) {
  const primaryModel = environment.FARMING_RELEASE_CODEX_MODEL
  const primaryEffort = environment.FARMING_RELEASE_CODEX_EFFORT
  const launchModel = environment.FARMING_RELEASE_CODEX_LAUNCH_MODEL
  const supplied = [primaryModel, primaryEffort, launchModel].filter(value => value !== undefined)
  if (supplied.length === 0) {
    return { primaryModel: 'gpt-6-luna', primaryEffort: 'low', launchModel: 'gpt-6-sol' }
  }
  if (supplied.length !== 3 || !primaryModel || !primaryEffort || !launchModel
    || !modelIdentity.test(primaryModel) || !modelIdentity.test(launchModel)
    || !reasoningEfforts.has(primaryEffort) || primaryModel === launchModel) {
    throw new Error('An explicit release profile requires distinct exact primary/launch models and a supported effort')
  }
  return { primaryModel, primaryEffort, launchModel }
}
