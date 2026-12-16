export type PetNotificationIntent =
  | {
    kind: 'notification'
    notification: 'farming-update'
    version: string
  }
  | {
    kind: 'notification'
    notification: 'rest-reminder-setup'
    option: 'invitation' | 'appearance'
  }
  | {
    kind: 'notification'
    notification: 'github-star'
  }

export type PetIntent =
  | PetNotificationIntent
  | {
    kind: 'capability'
    capability: 'rest-reminder'
    phase: 'due'
  }
  | {
    kind: 'capability'
    capability: 'rest-reminder'
    phase: 'resting'
    restUntil: number
  }

export function resolvePetNotificationIntent(
  restReminderIntervalSeconds: number | null,
  restReminderSetupOption: 'appearance' | null,
  starInvitationReady = false,
): PetNotificationIntent | null {
  if (restReminderSetupOption === 'appearance') {
    return {
      kind: 'notification',
      notification: 'rest-reminder-setup',
      option: 'appearance',
    }
  }
  if (restReminderIntervalSeconds === null) {
    return {
      kind: 'notification',
      notification: 'rest-reminder-setup',
      option: 'invitation',
    }
  }
  if (starInvitationReady) {
    return {
      kind: 'notification',
      notification: 'github-star',
    }
  }
  return null
}
