# Farming Code UI Design Protocol

> Chinese version: [ui-design-protocol.zh_cn.md](ui-design-protocol.zh_cn.md)

Farming Code uses one design contract across navigation, Chat, Composer, Files,
Review, Settings, dialogs, menus, and Farming-owned extension controls, including
standalone Code views. Light, Dark, and Paper are appearances of that same UI.
Farming CRT and Farming Net retain their separately documented product skins;
embedded third-party content retains its renderer, not ownership of Code chrome.

This protocol owns element equivalence, shared control specifications, and
acceptance. The [appearance contract](../products/code/appearance-themes.md)
owns palette and surface roles. The [interaction protocol](ui-interaction-protocol.md)
owns event arbitration and focus transfer. Product documents own business
semantics and domain behavior. These boundaries compose; none permits a local
visual exception to another without a documented product reason.

## Element Equivalence

Before designing or changing a control, identify its **semantic family, hierarchy,
size/density variant, and state**. Within the same appearance, elements with the
same classification must use the same specification and shared implementation,
regardless of which page, Project, Agent provider, or extension renders them.

The specification includes typography, iconography, slots and alignment,
spacing, control and hit-area geometry, surfaces, borders, corners, elevation,
motion, and interaction feedback. Matching a color token alone is insufficient.
Compare resolved styles and visible results, not just matching CSS declarations.

Variants describe a user-visible role or constraint. A primary action may differ
from an auxiliary action; a two-line Resource row may differ from a single-line
file row. A context menu does not become a different family because it opens
from Project instead of Agent. Do not invent a page-specific variant to preserve
an accidental difference. When roles differ, their shared parts still reuse the
same label, icon, action, and status specifications.

## Semantic Families

This is a classification contract, not a requirement for one universal component.
Use a shared component for repeated structure and behavior, or a shared CSS
recipe when semantic markup must differ. A recipe is the complete styling of a
family and its supported variants, owned in one place.

| Family | Typical consumers | Shared specification | Legitimate differences |
| --- | --- | --- | --- |
| Navigation item | Projects, Agents, Settings navigation | Leading identity, label, trailing actions, selection and focus | Hierarchy, named density, status content |
| Content row | Open Editors, file trees, Changes, search/history results, Resources | Label roles, slots, action reveal, active and focused surfaces | Tree depth, one/two-line content, domain metadata |
| Section heading | Files, Open Editors, Resource groups, panel sections | Chevron, heading, count and action alignment | Hierarchy, collapsibility, available actions |
| Button / icon button | Toolbars, Composer, panel headers, row actions | Named sizes, icon geometry, hit area, priority and state feedback | Primary/secondary/auxiliary, destructive semantics |
| Menu / menu item | Project, Agent, file, Review and extension action menus | Row density, typography, icon/check/shortcut slots, radius, elevation | Available commands, checked/disabled/destructive state |
| Form field / selector | Settings, dialogs, filters, workspace selectors | Label, value, placeholder, helper/error text, field geometry | Text entry versus choice, single/multiline, validation |
| Tab | Documents and equivalent view collections | Active/inactive treatment, close action, overflow and focus | Document-connected versus standalone navigation, documented by role |
| Overlay shell | Menus, popovers, dialogs, drawers | Surface/elevation roles, header and action conventions | Modality, anchoring and width policy; these are distinct overlay roles |
| Feedback | Loading, empty/error states, badges, notifications | Status meaning, label/icon treatment, progress and recovery hierarchy | Blocking versus inline feedback, severity and domain wording |
| Content surface | Transcript, Markdown, code, diff, editor and terminal | Text and surface roles, surrounding controls, scrollbars | Prose/code typography, syntax/diff and renderer-specific behavior |

For example, the same file basename in Open Editors and the directory tree uses
the same label typography at the same density and state; tree indentation does
not justify a separate font. A menu command and a combobox option may share visual
parts but retain menu and listbox semantics respectively.

## Overlay Presentation

Classify overlays by purpose before choosing a shell. Tooltips explain a control;
information cards summarize an entity; menus issue commands; listboxes select a
value; popovers contain local operations; dialogs require a bounded decision;
drawers and full-screen viewers provide extended content; toasts report outcomes.
They share surface roles and control recipes, while retaining their own anchoring,
modality, keyboard semantics and width policy. CRT and Net retain their skins.

Project and Agent previews share the information-card shell and row recipe.
The header contains a leading identity icon, wrapping title and optional trailing
metadata. Project uses its folder identity; Agent uses its provider identity.
Attributes follow in aligned icon/text rows. Paths use the shared secondary text
role and wrap rather than shrinking independently. Optional resource totals form
one separated statistics group; ordinary attributes do not each add a divider.
Long titles stay within the same card, never a second floating title surface.
Geometry and typography have one appearance-independent owner. Light, Dark and
Paper change palette mappings, not density, slots or wrapping.

The sidebar owns the current preview and its pending timer. Entering another
trigger replaces pending work; initial desktop inspection waits 1500 ms and the
compact Agent rail waits 450 ms, while browsing an already open set is immediate.
Leaving starts a 120 ms exit grace period so the pointer can enter the card for
reading and text selection. Entering the card cancels that exit. Leaving both,
Escape, an outside pointer, opening another menu, or unmounting cancels the preview
and pending work. Keyboard focus on a supported entity trigger can expose the same
card without transferring focus. Compact layouts dismiss these cards and keep explicit Project/Agent actions
instead of hover previews.

The shell measures its actual content and anchor. It prefers the anchor's right
side, flips left when needed, and constrains the result to the visual viewport.
Content and viewport resizing recompute placement; oversized content scrolls in
one card. A removed or hidden anchor dismisses its card. Reading a preview must
not start/resume an Agent or issue speculative provider requests. Existing keyboard
navigation preparation remains owned by the navigation controller.

Acceptance compares real Project and Agent cards against shared metrics and each
other, including long titles/paths, optional metadata, pointer transfer, keyboard
focus, cancellation, viewport edges and every appearance. Existing menu recipes
remain the menu owner. Other tooltip/popover/dialog shells are incremental
consumers of the classification contract, not claimed as fully migrated by the
information-card adoption.

## One Owner Per Design Decision

| Layer | Owns | Must not own |
| --- | --- | --- |
| Semantic tokens | Palette roles and shared typography, spacing, geometry, elevation and motion scales | Page-specific selectors or copies of the same value per consumer |
| Family component / recipe | Slots, concrete token choices, variants and composed interaction states | Business state inferred from visual styling |
| Product composition | Which controls appear, content, hierarchy, layout and domain actions | Overrides of a shared family's font, icon, radius or state treatment |
| Runtime / interaction owner | Authoritative operation state, selection and event ownership | Per-page reinterpretations of shared visual states |

Keep appearance-independent metrics in one shared metrics owner rather than
duplicating them across theme palettes. Keep the existing appearance registry as
the palette authority. An appearance may map surface roles differently, but must
not change a family's typography, geometry, action inventory or interaction
semantics. A shared metric must be consumed by rendering and any
dependent geometry, including virtual rows, sticky regions and hit testing.
Do not maintain a second JavaScript constant for a CSS dimension.

Concrete values belong in that shared owner and its acceptance expectations.
This protocol does not promote every current local pixel value into a standard.
Existing documented density decisions, such as the
[Project Files contract](../products/code/project-files-section-design.md#visual-and-interaction-rules),
remain constraints until their owner is explicitly changed.

Domain styles may arrange a component and supply documented variants. They must
not silently redefine a family metric through inherited custom properties,
inline styles, stronger selectors, or `!important`. If a domain needs a missing
variant, change the shared specification and verify its peers. Keep resets below
component typography in the cascade; a global `font: inherit` must not erase a
button's specified label size, weight or line height. Lazy loading and import
order must not decide which design wins.

## Typography, Icons And Composition

- Define complete text roles: family, size, weight, line height and spacing.
  Heading, primary label, secondary label, metadata, placeholder, action and code
  roles must have stable hierarchy. Auxiliary actions must not accidentally
  outrank their labels through font inheritance or unrelated emphasis.
- The same action uses the same glyph, optical size and stroke/fill treatment.
  Chat and Markdown preview use the horizontal arrows to toggle reading width.
  Do not substitute text dots, emoji, Unicode crosses or a private SVG for an
  existing shared action icon. Icon drawing size and hit-area size are separate
  decisions. Provider/file identity and semantic-status artwork retain the
  exceptions defined by the appearance contract.
- Sidebar navigation retains its desktop and compact minimum action target sizes
  (24px and 44px). When the complete toolbar cannot fit in one row, use balanced
  rows rather than clipping actions, overlapping targets, or reducing their
  hit areas. New Agent labels yield to persistent actions when their own
  container lacks room; the accessible action remains available.
- Use explicit leading, label/metadata and trailing slots. Persistent actions
  participate in width allocation; text truncates before them. Hover overlays
  must not obscure a required status, mix label text into icons, or create
  overlapping click targets. Long names, localization and optional actions must
  preserve alignment and access to the full identity.
- A continuous surface has one outer geometry across its base, state fill and
  action layers. A larger dialog and a small button need not share a radius;
  two equivalent menus do. Width may follow content without changing the menu's
  row density, typography or corner specification.
- Use surface and elevation roles to express structural hierarchy. Border,
  shadow, focus and selection must not independently stack decorations around
  the same control. Motion must use a shared purpose and timing, honor reduced
  motion, and never be required to discover or complete an action.

## State Composition

Domain state remains authoritative. Styling consumes it and never infers that an
operation succeeded, that a capability exists, or that a row is selected.
Selection belongs to the owning collection; pointer position and keyboard focus
are separate inputs, not alternative owners of selection.

| Input / transition | Design invariant |
| --- | --- |
| Hover enters or leaves | Only transient feedback changes; selection and layout do not |
| Selection/active view changes | Paint the shared selected treatment for the new owner; do not select its container |
| Selected item is also hovered/focused | Compose one surface; retain the appropriate keyboard cue without stacking fills |
| Press / operation starts | Show the actual pressed/pending state without changing control geometry or losing its label |
| Operation succeeds, fails or has uncertain outcome | Use the corresponding semantic feedback; uncertainty is never success and retry remains domain-owned |
| Control is disabled | Suppress activation and pressed feedback; preserve legibility and any still-valid selection/status |
| Appearance or density changes | Recompute presentation only; preserve identity, selection, expansion, viewing intent and action reachability |

Availability gates activation. Selection supplies persistent navigation feedback;
hover, focus and pressed feedback compose with it, while status remains legible.
The family's shared recipe defines this composition once, including applicable
selected-plus-hovered, selected-plus-disabled and pending-plus-focused cases.
Unspecified combinations must be resolved at that owner, not by whichever
selector happens to win.

Use the appearance contract's focus treatment for the control role: text-entry
focus, navigation focus and non-text control focus are not interchangeable.
Its no-left-rail, equal hover/selection surface, and container-focus rules apply
throughout Code. Use the interaction protocol for dismissal, focus return and
modal boundaries; visual reuse does not merge different keyboard semantics.

### Highlight Ownership And Composition

Highlight is a projection, not another navigation state machine. Each selectable
collection owns its selected identity; the workspace owns the visible navigation
target. The sidebar projects an Agent only while its primary Chat/Terminal pane is visible,
and a Resource only while its Viewer is visible. Return targets, retained Search
positions, provider activity and expanded ancestors never select a navigation row.
Search candidates belong only to the visible Search collection. Explorer selection
remains separate from editor identity and must not paint a second active file.

The shared row recipe owns the final opaque surface and its foreground. A row's
label and action-reveal overlay consume that surface rather than adding another
fill. Project title and trailing actions form one header surface; branch metadata
and expanded content are outside it. Equivalent rows retain complete outer corners
inside their scroll viewport. Document tabs retain their documented canvas-connected
surface; semantic status colors remain on status content, not a second row selection.

| Input | Admission and visual result | Exit |
| --- | --- | --- |
| Selected identity | One persistent fill per collection; never inferred from DOM focus | Selection changes or its navigation view is left |
| Pointer hover | Only `(hover: hover) and (pointer: fine)`; same fill as selection, at every viewport width | Pointer leaves or input capability changes |
| Ordinary pointer focus | No additional fill; do not blur the control or interfere with native focus | Native focus transfer |
| Keyboard focus | `:focus-visible` on the row or its primary target supplies the shared fill; virtual-tree focus is scoped to the focused tree | Keyboard focus leaves |
| Press | Enabled target gets transient feedback without changing selected identity | Release or cancellation |
| Trailing action | Hover, keyboard focus and press belong to that action, not its row; an already selected row remains selected | Action state ends |
| Open menu | Its explicit menu trigger stays engaged while `aria-expanded` is true; expansion of a section is not selection | Menu closes, including Escape, outside dismissal and unmount |
| Disabled/pending action | No hover/press feedback or activation; retain a still-valid selected identity and status | Domain owner changes availability |

Selected-plus-hovered/focused/pressed resolves to one fill, never stacked alpha
layers. A selected row and a different genuinely hovered or keyboard-focused row
may both have feedback; this does not grant the latter selection. Pointer/touch
focus, a remembered search cursor, or an ancestor's expansion may not simulate
that feedback. Nested actions must remain keyboard/touch accessible without
promoting `:focus-within` to row selection. Coarse/no-hover inputs expose trailing
actions without hover, including at widths that retain desktop geometry.

This projection has no timers, requests, retries or persisted visual flags.
Activation, loading, failure, cancellation and recovery remain with their domain
owners; a failed or superseded open cannot restore an old selection. Appearance,
input-capability and viewport changes only recompute presentation.

Acceptance covers the same current item with another hovered/focused item; touch
activation followed by drawer reopening; pointer exit without blur; menu open,
Escape and outside dismissal; Search-to-non-candidate activation and Back; Agent
to file/Resource/view transitions; disabled and selected-plus-disabled controls;
virtual-tree keyboard navigation; and action-layer/corner geometry. Exercise
Light/Dark/Paper with wide and narrow mouse layouts and coarse-pointer layouts.
Assert both selected identities and resolved composed surfaces, not just a CSS
declaration or an isolated element's background.

## Responsive And Input Contract

The shared New Agent / Handoff dialog sizes to its current content on desktop,
bounded by the viewport maximum height. A short step (for example, a single Home
and inherited workspace) must not reserve a minimum-height blank area below its
actions. Long content scrolls inside the body; compact layouts retain their
full-screen dialog and accessible actions.

The sidebar New Agent action keeps its label on one line. When the button's
available width cannot accommodate the complete label and shortcut, it shows
only its existing icon, retaining its accessible name, tooltip and keyboard
action. This responds to the button's allocated width, including sidebar resizing,
without increasing the toolbar height or shrinking its typography.

Code's shared compact policy applies at widths up to 767 CSS pixels for all
inputs, and up to 980 CSS pixels when the primary pointer is coarse. Wider
mouse-driven windows keep desktop navigation and actions; below 900 pixels the
desktop sidebar may automatically collapse without becoming a modal drawer.
CSS, viewport subscriptions, virtual row metrics and editor behavior must consume
this same policy. Additional touch capability alone does not select compact mode.
On resize, preserve the active Agent and work; entering compact mode collapses
navigation, and returning to a wide desktop restores an automatically collapsed
sidebar. Drawer dismissal and focus isolation apply only while compact.

The pin beside the sidebar expand/collapse control shares the navigation toolbar's
icon-button geometry and does not reserve a separate footer row. It is a
browser-local navigation preference for mouse-driven windows. Pinning preserves the collapsed Agent rail when the window
becomes compact; it does not disable the main surface’s compact layout. Expanding
the rail opens the existing modal navigation drawer, and dismissal returns to the
rail. Unpinning restores automatic hiding immediately. Reload restores the
preference; a coarse primary pointer always retains the ordinary touch drawer
without clearing the saved desktop preference.

Layout width does not select input semantics. Chat and Terminal composers use
the primary coarse pointer for Enter-to-newline; desktop Enter submits and
Shift+Enter inserts a newline at every width, including the expanded composer. The keyboard
hint follows the same policy; additional touch capability on a mouse-driven
desktop does not change it. Resizing preserves drafts, selection and IME
guards, and never submits input. Capability changes update input behavior without
replacing the editor. Mouse-driven file editors honor the user's word-wrap
preference at every width. Compact touch source views always wrap for reading
and native selection, and omit the inapplicable wrap toggle without changing
the saved desktop preference.

Touch Chat and Terminal composers share text insets and line spacing: the first
line sits within the input row beside Expand, with breathing room from the top
and leading edges. Placeholder and draft text use the same geometry. Keep the
touch font floor, separate Expand and Send hit areas, bounded long-text scrolling
and expanded-editor layout across appearances and keyboard viewport changes.

Density is an explicit family variant selected by shared layout policy. The same
viewport and role must not acquire unrelated geometry from independent pointer
queries. Input capabilities may change how actions are revealed, not whether an
available action or resource can be reached.

Every essential hover-only action needs an explicit keyboard and touch path:
a visible control or a clearly named command in an accessible menu. Hiding the
desktop action cluster is incomplete unless its capabilities remain available.
Validate this at initial narrow load as well as after resizing a wide view; a
wide-screen action performed beforehand must not be required to use mobile UI.

The compact top-bar overflow menu exposes the current Agent’s shared actions
when viewing its Chat or Terminal, followed by page sharing and Settings. Other
views and read-only access expose page actions only. It snapshots the target
Agent when opened, uses the shared menu recipe, and scrolls within the visual
viewport when space is limited.

Disabled runtime switching and handoff commands in the Agent menu keep their
usual size. A tap explains the current reason for two seconds without selecting
the command or closing the menu. Another tap replaces the hint and restarts its
timer. Mouse hover shows the reason after 350 ms and keyboard focus exposes it
immediately, including to screen readers. Keep one hint outside the menu where
space permits. Clear it when the reason changes or the menu closes. A gesture
that starts while disabled must never execute a newly available command.

Distinguish visual bounds from hit bounds without overlapping adjacent targets.
Primary touch navigation can keep larger targets than dense detail rows under
their documented contracts. Neither difference permits a second menu design or
an inconsistent label style within the same family and density. Enlarging a
target must not stretch a neighboring row or mask its text. Responsive changes
must preserve virtual geometry, scroll position and the active interaction's
ownership, not only the apparent row height.

Dialog Close actions share the Close glyph, accessible action name, and icon-button
recipe. Compact hit targets grow independently of glyph size. Home configuration
actions use the same compact target metric, and text fields share the selector's
field recipe. Pointer hover changes the surface; only keyboard focus adds the
non-text control focus ring.

## Markdown Code Actions

Chat and file-preview code blocks share a compact language/action row inside one
rounded code surface. Copy uses the auxiliary content-toolbar button and shared
glyph. Desktop pointer hover or keyboard focus reveals it; compact and hoverless
inputs keep it visible. Reserved space prevents reveal and success feedback from
moving the code. The toolbar stays outside the code's horizontal scroll area.

Each block owns its copy operation: activation snapshots only its code text,
including indentation and newlines, without fences, language labels or controls.
An unfinished streaming block copies the current snapshot and labels that result.
One write may be pending per block. Success is shown only after clipboard
confirmation, then resets after 1.5 seconds. Failure permits explicit retry;
a five-second timeout reports an unconfirmed outcome and never retries itself.
Late results cannot replace a newer operation's feedback. Unmount releases timers
and revokes result publication. Pending and result feedback remain visible after
pointer exit. Inline code and Mermaid's existing source action retain their roles.
Acceptance covers exact clipboard content, failure, keyboard/touch reachability,
stream updates and Light, Dark and Paper on both consuming surfaces.

## Adoption And Exceptions

For a new control or a change to an existing one:

1. Identify the family, role, variant, state and existing peers before editing.
2. Reuse the shared owner. Where one does not exist, extract the smallest proven
   common specification from representative consumers with the implementation.
3. Migrate by family across affected product surfaces, not by giving each page a
   separate redesign. Remove superseded local overrides as consumers migrate.
4. Run the family and composed-interface gates below, including every consumer
   affected by a shared metric or variant change.

A deliberate difference must document its product reason, semantic scope,
owning component/recipe and acceptance case in the relevant canonical document.
A temporary migration exception also needs a tracked removal condition and
bounded consumer scope. A selector name, old screenshot, or “this page used to
look different” is not a product reason. Exception lists must not grow merely to
make a failing check pass.

This contract is a migration target, not a claim that all legacy controls already
conform. New work must not add another implementation of a known family. Existing
violations stay visible until migrated; recording the protocol or taking new
screenshots does not close them. Do not build an unused universal component
framework or bulk-normalize different roles to one pixel value.

## Acceptance Gates

Each adopted family must have executable ownership and rendering checks in the
normal repository checks, not only an optional manual gallery.

| Gate | Required evidence |
| --- | --- |
| Source ownership | Palette and metric definitions have one owner; consumers do not fork shared geometry, glyphs or state recipes. Check parsed declarations/structure where appropriate, not arbitrary pixel literals in all layout code. |
| Resolved equivalence | Real DOM consumers of the same family/variant/state match the expected shared specification and each other in font, line height, spacing, slots, radius, surface and hit bounds. Test against expected metrics as well as peer equality so two equally wrong controls cannot pass. |
| Behavioral equivalence | Same action feedback and keyboard/touch reachability; include disabled/pending/error states, disclosure, long labels, optional actions, nested/portalled surfaces, initial narrow load and width transitions. |
| Composed visual acceptance | Compare peers in production-shaped Code scenarios across Light/Dark/Paper, regular/compact layouts and supported mouse/touch/keyboard paths. Inspect simultaneous states, truncation, overlap and alignment; keep deterministic captures and exact fixture cleanup. |

Shared CSS variables do not prove resolved equivalence: inheritance and cascade
can override them. A screenshot of one component does not prove cross-page
consistency. Updating each page's baseline independently must not bless a
divergence. Browser/font environments may need separate pixel baselines, but the
semantic roles and CSS geometry remain comparable in the same environment.

Reports must distinguish protocol adoption, implemented family coverage, and
visual/interaction acceptance. List outstanding consumers and supported themes
or input paths not exercised; do not describe partial migration as unified Code.
