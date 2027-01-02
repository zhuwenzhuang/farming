const assert = require('assert');
const { readCodeStyleSource } = require('./style-source-reader');
const appearanceThemes = require('../../shared/appearance-themes.json');

const { CollaborationAgentIcon } = require('../../src/components/code/CollaborationAgentIcon');
const tokens = require('postcss').parse(readCodeStyleSource('src/styles/tokens.css'));
const appearances = ['light', 'dark', 'paper'];
const collaborationToneTokens = Object.keys(appearanceThemes.light.css)
  .filter(token => token.startsWith('--code-collaboration-tone-'))
  .sort();

function assertGeneratedPalette(source, appearance, toneTokens) {
  const selector = appearance === 'light'
    ? 'body.code-mode'
    : `body.code-mode[data-appearance='${appearance}']`;
  const rule = source.nodes.find(node => node.type === 'rule' && node.selectors.includes(selector));
  assert(rule, `Missing generated ${appearance} appearance rule`);
  for (const token of toneTokens) {
    const expectedValue = appearanceThemes[appearance].css[token];
    assert(expectedValue, `${appearance} is missing collaboration token ${token}`);
    assert.strictEqual(
      rule.nodes.find(node => node.type === 'decl' && node.prop === token)?.value,
      expectedValue,
      `Generated ${appearance} palette is missing ${token}`,
    );
  }
}

assert.strictEqual(collaborationToneTokens.length, 4, 'collaboration Agents should expose four distinct tone roles');
for (const appearance of appearances) {
  assert.deepStrictEqual(
    Object.keys(appearanceThemes[appearance].css)
      .filter(token => token.startsWith('--code-collaboration-tone-'))
      .sort(),
    collaborationToneTokens,
    `${appearance} must define the same collaboration tone roles as Light`,
  );
  assert.strictEqual(
    new Set(collaborationToneTokens.map(token => appearanceThemes[appearance].css[token])).size,
    collaborationToneTokens.length,
    `${appearance} collaboration tones should stay visually distinct`,
  );
  assertGeneratedPalette(tokens, appearance, collaborationToneTokens);
}
// Both navigation and transcript use this shared rendered icon. Its identity
// must keep a stable, palette-backed tone across changing list positions.
const renderedTones = new Set();
for (let index = 0; index < 128; index++) {
  const props = CollaborationAgentIcon({ sessionId: `child-${index}` }).props;
  const repeated = CollaborationAgentIcon({ sessionId: `child-${index}` }).props;
  assert.strictEqual(props.style.color, repeated.style.color);
  assert(collaborationToneTokens.some(token => props.style.color === `var(${token})`));
  renderedTones.add(props.style.color);
}
assert.strictEqual(renderedTones.size, collaborationToneTokens.length);

// Explicit delegated icon modes: single native emoji and provider icon render without tone tint; invalid values fall back.
const emojiElement = CollaborationAgentIcon({ sessionId: 'child-emoji', slot: 0, icon: '👩🏽‍💻' });
assert.strictEqual(emojiElement.props.className, 'code-collaboration-agent-icon is-emoji');
assert.strictEqual(emojiElement.props['data-delegation-icon'], 'emoji');
assert.strictEqual(emojiElement.props.style, undefined);
assert.strictEqual(emojiElement.props.children, '👩🏽‍💻');

const fakeProviderNode = { type: 'svg', props: { className: 'agent-launch-icon' } };
const providerElement = CollaborationAgentIcon({
  sessionId: 'child-provider',
  slot: 1,
  icon: 'provider',
  providerIcon: fakeProviderNode,
});
assert.strictEqual(providerElement.props.className, 'code-collaboration-agent-icon is-provider');
assert.strictEqual(providerElement.props['data-delegation-icon'], 'provider');
assert.strictEqual(providerElement.props.style, undefined);
assert.strictEqual(providerElement.props.children, fakeProviderNode);

const fallbackProviderElement = CollaborationAgentIcon({ sessionId: 'child-provider-missing', slot: 1, icon: 'provider' });
assert.strictEqual(fallbackProviderElement.props.className, 'code-collaboration-agent-icon');
assert(collaborationToneTokens.some(token => fallbackProviderElement.props.style.color === `var(${token})`));

const invalidIconElement = CollaborationAgentIcon({ sessionId: 'child-invalid', slot: 2, icon: '<b>bad</b>' });
assert.strictEqual(invalidIconElement.props.className, 'code-collaboration-agent-icon');
assert(collaborationToneTokens.some(token => invalidIconElement.props.style.color === `var(${token})`));

console.log('test-code-collaboration-icon-colors passed');
