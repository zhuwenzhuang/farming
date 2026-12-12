# Rest Reminder State Model

> Chinese version: [rest-reminder.zh_cn.md](./rest-reminder.zh_cn.md)

The Farming Pet rest reminder is a frontend-owned attention aid. It does not
own Agent lifecycle state and must not infer whether an Agent is running from
terminal or transcript text.

## Product Contract

- A due reminder is lightweight, non-modal, and safe to ignore while the user
  supervises work.
- A blocking rest scene starts only from a still-current, explicit **Start
  break** action. Deadlines, stale callbacks, expired controls, remounts, and
  other UI updates cannot enter rest.
- **In 10 min** atomically replaces the current reminder with one snoozed
  deadline. A stale or repeated action cannot create another deadline or revive
  the dismissed reminder.
- An active rest ends from **End break** or its absolute `restUntil` deadline.
  Ending rest starts a fresh foreground work cycle.
- Black-hole lensing shows only the refracted page where a ray reaches the
  background. Captured or backward-deflected rays remain opaque even through
  luminous disk gas; they must not expose undeformed page text.

## State Ownership And Transitions

The Pet reducer owns `armed`, `working`, `due`, `snoozed`, and `resting`.
Foreground activity arms the work deadline; that deadline and the snooze
deadline may only produce `due`. Only the guarded `start` event may produce
`resting`, and it is accepted only while the authoritative current state is
`due`.

Runtime state is stored in session storage so refresh and remount restore the
same cycle. Restoration reconciles elapsed work, snooze, and rest deadlines,
but an overdue `due` reminder remains `due`; restoration never supplies user
intent. Timer effects read the current reducer state before committing, and
effect cleanup removes the exact timer it created.

## Acceptance Boundary

Tests must cover reminder arrival, snooze, explicit rest start, stale and
duplicate deadlines, rapid actions, an authoritatively running Agent, refresh
or remount, and both manual and timed rest completion. The acceptance failure
condition is any blocking rest scene without a current explicit start action,
or more than one reminder deadline for the same cycle.

## GitHub Star Notification

Farming Pet also owns the optional GitHub Star invitation in the same non-modal
corner bubble slot, while the backend owns completed-turn counts, persistence
under the Config instance, and local `gh` execution:

- **Priority**: Active rest (`resting`), due rest (`due`), and rest-reminder
  setup notifications always outrank the GitHub Star bubble. Disabling rest
  reminders does not disable the independent Star invitation.
- **Eligibility**: The backend counts unique completed non-shell, non-Main
  Agent turns (`turn-complete`) and evaluates eligibility starting after the
  5th completed turn. Read-only shares never probe `gh` or show the prompt.
- **Silent suppression**: When eligible, the backend checks `gh` star status
  lazily with bounded caching and timeout. An already-starred repository
  persists `starred` and suppresses future invitations. Opening the About
  dialog performs a fresh authoritative check, so a repository unstarred on
  GitHub returns to `pending`; an unreachable `gh` never overwrites state, and
  an older probe never overwrites a newer one.
- **Invitation**: The bubble only offers **About Farming**. Choosing it opens
  the About dialog exactly like clicking the Farming Code mark, and ends
  automatic invitations: the user has seen what there is to see.
- **About daisy**: Follow the [Farming watercolor style capsule](../../../public/farming-2/style_capsules/watercolor-pastoral.json)
  and the little garden beside the farmer's shoulder in the app artwork.
  Two small yellow blooms share a wash of overlapping foliage with the
  daisy. Only the daisy is a GitHub action.
  The initial GitHub check runs silently and the flower stays disabled until
  the check finishes or times out. The star sits next to the GitHub link.
  Only an outstanding invitation shows support text. Hover or focus reveals
  the GitHub action, which is visible before the first tap on touchscreens.
  A verified star shows only a filled star. Replays have no visible caption.
  Clicking stars through `gh` only when authenticated `gh` is confirmed;
  otherwise it opens the repository in a new tab. A failed `gh` star continues
  the same click on GitHub without reporting local `gh` details; if the browser
  blocks the tab, the daisy quietly becomes a link. Opening GitHub cannot be
  verified, so the outcome stays `pending`, but it also ends invitations.
  Further clicks in the same dialog replay the animation locally.
- **State sources**: Only star results and fresh probes describe GitHub state
  in About. Responses to invitation actions (accept, close, decline) may arrive
  late and never override the star state or mode About has just probed.
- **Backoff**: The invitation appears at most four times. Closing it backs off
  2, 7 and 30 days; each later appearance also waits for a newly completed turn
  after the cooldown. The fourth close ends the invitations. **No thanks** is
  offered from the third appearance and ends them immediately. Declining and
  accepting are recorded separately from star state, so starring or unstarring
  later never revives the invitation.
- **Motion**: The bee rests above the daisy with a short dashed ink trail, as
  in the brand artwork. With a mouse or pen it follows the pointer inside the
  dialog and settles just above the blossom while the pointer is over the
  daisy. Hovering over either buttercup draws the bee to that bloom. The
  stem bends under the bee and springs back on departure. These visits
  leave the star state untouched. Clicking the daisy draws the bee into
  its center. The daisy springs back and sheds pollen as the bee lifts
  off. For the rest of this dialog
  visit the bee circles the flower. Pointer movement temporarily leads it
  away. It rejoins the loop when the pointer leaves the dialog or goes idle.
  Each new click restarts collection. Once starred, clicks only replay the flight.
  The ten painted petals open in sequence. A daisy that is already starred
  when About opens blooms quietly. All flights share a speed limit. The bee
  leans toward the flower as it hovers, then dips its head to collect pollen.
  On each lap it turns twice, keeping its head level and feet beneath it.
  The abdomen trails changes in speed, the feelers flex and the wings keep
  beating throughout the turn. Only visits to the flower use the diving poses.
  Brief pointer reversals cancel a pending turn. Sustained reversals and trips
  back to the flower make it brake and bank before flying the other way.
  Each turn finishes within a quarter second before the bee can turn again.
  Motion pauses while the page is hidden; reduced motion keeps the static pose
  without following, orbiting, or pollen.
- **Quiet entry**: The bubble waits for a brief typing-idle window and stays
  hidden while modal dialogs are open.
