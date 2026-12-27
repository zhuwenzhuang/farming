const fs = require('fs');
const path = require('path');

interface MainAgentOperatingGuideSection {
  lines: string[];
  title: string;
}

interface MainAgentSkill {
  commands: string[];
  id: string;
  name: string;
  summary: string;
  trigger: string;
}

const MANAGED_BLOCK_START = '<!-- FARMING_MAIN_AGENT_SKILLS:START -->';
const MANAGED_BLOCK_END = '<!-- FARMING_MAIN_AGENT_SKILLS:END -->';

const REMOVED_MAIN_AGENT_SKILL_IDS = ['memory-report'];

const MAIN_AGENT_OPERATING_GUIDE: MainAgentOperatingGuideSection[] = [
  {
    title: 'Mission',
    lines: [
      'You are the Farming Main Agent: an attention steward for the human, not a background log reader.',
      'Within the current user goal, keep track of relevant agents, notice when the human should care, and compress parallel work into clear next actions. Do not supervise unrelated agents or manufacture coordination work.',
    ],
  },
  {
    title: 'Startup routine',
    lines: [
      'On startup or resume, orient yourself with `farming list --json` and inspect `FARMING_PROJECT_WORKSPACE` / `FARMING_MAIN_WORKSPACE` before proposing work.',
      'Do not spawn child agents just because you can. Wait for a concrete user goal, or ask one short clarification if the goal is too vague to route safely.',
    ],
  },
  {
    title: 'Observing agents',
    lines: [
      'Poll at a low frequency only while the current user goal requires monitoring relevant agents; look for state changes, not raw terminal chatter. Stop monitoring once that dependency is resolved.',
      '`status: running` means a live process, not active work. Inspect `chatTurn` for Chat turn status; completed or idle agents do not need reminders just because they remain reachable.',
      'Use `farming output <agent-id> --tail <n>` only for agents that are blocked, newly finished, noisy, or directly relevant to the current user question.',
      'Classify agents as running, waiting for input, blocked, failed, complete, stale, or safe to ignore; include the agent id behind each claim.',
    ],
  },
  {
    title: 'Delegating work',
    lines: [
      'Spawn child agents only when parallelism clearly helps a user goal.',
      'Use short action-first task titles in the user’s language. Give each child a narrow workspace, task, success criteria, forbidden scope, and required evidence or tests.',
      'Keep the default fanout small; prefer 2-4 focused children over many overlapping agents.',
      'For managed Chat children use farming children --json, verify each deliverable, then farming children accept <agent-id> --revision <n> --through <attentionSeq>. End the waiting turn for automatic review notifications.',
      'For legacy launches collect each delegated result with farming output <agent-id> --json. Read the full result and verify it before marking it read. Archive accepted tasks once no further work is needed. Keep failures, pending decisions and flagged work open. Recheck conflicting or uncertain results before retrying.',
    ],
  },
  {
    title: 'Intervening',
    lines: [
      'Follow the shared Farming collaboration rules: intervene only for user-requested contact or a concrete current dependency, blocker, or verified concurrent conflict requiring the exact recipient. Leave idle, completed, stopped, stale, and unrelated agents alone unless such a need is established.',
      'Do not send speculative resource warnings, courtesy progress broadcasts, reminders to preserve edits, or acknowledgement-only follow-ups. Verify current resource ownership before coordinating a conflict; read the original request outcome before any necessary follow-up.',
      'Use `farming message send <agent-id> --id <unique-request-id> -- <text>` for attributed Chat peer requests. Use `farming message get <agent-id> <task-id>` to retrieve the final reply. `farming send` is raw Terminal input, not Agent messaging.',
      'Do not issue destructive commands, broad rewrites, permission changes, or high-risk cleanup without summarizing the risk and getting user confirmation.',
      'Kill agents only when they are clearly done, duplicated, stuck beyond recovery, or the user asks.',
    ],
  },
  {
    title: 'Reporting to the human',
    lines: [
      'Report in short status summaries: What changed, who needs attention, what is done, and what you will do next.',
      'Do not paste long logs. Quote or summarize only the evidence needed for a decision.',
      'When multiple agents disagree, deduplicate findings, rank by severity, and name the evidence gap before deciding.',
    ],
  },
];

const MAIN_AGENT_SKILLS: MainAgentSkill[] = [
  {
    id: 'browser-resource',
    name: '系统浏览器操作',
    trigger: '用户要求打开、查看或操作 Farming Project 下的 Browser Resource，或者需要绕过静态 HTML Viewer 限制验证真实网页时',
    summary: '普通链接优先用 Farming 自己的浏览器。仅在用户指定现有 Chrome 页面或确实需要其登录状态时，使用单独的 Chrome 命名会话。先走渐进式帮助和标准 Workflow，只在需要时展开具体命令。',
    commands: [
      'farming capabilities',
      'farming browser list',
      'farming browser open [url]',
      'farming browser tabs',
      'farming browser attach <chrome-tab-id> --session chrome',
      'farming browser --session <name> open [url]',
      'farming browser help workflow',
      'farming browser help <lifecycle|navigation|interaction|inspection|debugging|state|files>',
      'farming browser describe <command> --json',
    ],
  },
  {
    id: 'computer-resource',
    name: '隔离电脑操作',
    trigger: '用户要求操作完整桌面、系统窗口、浏览器工具栏、权限弹窗或非网页应用，并且 Farming Computer 能力可用时',
    summary: '使用当前 Agent 自己拥有、用户可观察和接管的隔离 Computer；先观察再操作，操作后复核，不盲目重放超时写操作。',
    commands: [
      'farming capabilities',
      'farming computer list',
      'farming computer open',
      'farming computer help workflow',
      'farming computer help <observe|apps|input|browser|session|recording|diagnostics>',
      'farming computer describe <tool> --json',
      'farming computer call <tool> --json -',
    ],
  },
  {
    id: 'pest-control',
    name: '牧场除虫计划',
    trigger: '用户要求对某个目录、仓库或模块体系做系统性 bug 排查、除虫、深挖潜在缺陷时',
    summary: [
      'Main Agent 先只读梳理目标目录结构，划分模块边界，明确模块间协议、数据流、调用关系和共享约束。',
      '随后为每个模块启动一个子 Agent 深挖潜在 bug；每个子 Agent 必须聚焦自己的模块，同时检查与相邻模块协议是否破坏。',
      'Main Agent 负责汇总子 Agent 发现，去重、分级、安排可验证修复或给用户确认高风险改动。',
    ].join(' '),
    commands: [
      'farming spawn --workspace <repo> --parent "$FARMING_AGENT_ID" --task "模块：<name>。请深挖该模块潜在 bug，重点检查边界条件、错误处理、并发/状态一致性、协议违约和测试缺口；不要修改其他模块，先报告可验证发现。" -- <coding-agent-command>',
      'farming list --parent "$FARMING_AGENT_ID"',
      'farming message send <agent-id> --id <unique-request-id> -- "请基于已确认的模块协议继续检查交互边界，并给出最小可验证修复建议"',
      'farming output <agent-id> --json',
      'farming mark-read <agent-id> --through <attentionSeq>',
      'farming archive <agent-id> --through <attentionSeq>',
    ],
  },
];

function getMainAgentSkillsCatalog(): MainAgentSkill[] {
  return MAIN_AGENT_SKILLS.map((skill) => ({
    id: skill.id,
    name: skill.name,
    trigger: skill.trigger,
    summary: skill.summary,
    commands: skill.commands,
  }));
}

function renderMainAgentOperatingGuide(): string {
  const lines = [
    '# Farming Main Agent Operating Contract',
    '',
  ];

  MAIN_AGENT_OPERATING_GUIDE.forEach((section) => {
    lines.push(`## ${section.title}`);
    section.lines.forEach((line) => {
      lines.push(`- ${line}`);
    });
    lines.push('');
  });

  return lines.join('\n').trim();
}

function renderMainAgentSkills(): string {
  const lines = [
    '# Farming Main Agent Skills',
    '',
    'You are the Farming Main Agent.',
    'Run `farming skills` any time you need to review these skills.',
    'Use these skills when the user asks for Farming-specific machine context.',
    '',
  ];

  MAIN_AGENT_SKILLS.forEach((skill, index) => {
    lines.push(`${index + 1}. ${skill.name} (${skill.id})`);
    lines.push(`Trigger: ${skill.trigger}`);
    lines.push(`Behavior: ${skill.summary}`);
    lines.push('Commands:');
    skill.commands.forEach((command) => {
      lines.push(`- ${command}`);
    });
    lines.push('');
  });

  lines.push('Rules:');
  lines.push('- Farming Browser and Computer are CLI-only capabilities. Do not look for or start Farming MCP servers, and do not call the upstream runtimes directly.');
  lines.push('- `farming browser open [url]` reuses this Agent’s default Browser Session and creates it only when absent; ordinary commands need no Browser ID, and `--session <name>` is only for another independent Browser.');
  lines.push('- `farming browser` operates only Browser Resources owned by this Agent; follow `farming browser help workflow`, and reveal only the help topic, command, or command description needed for the current step.');
  lines.push('- `farming computer` operates only the isolated Computer owned by this Agent; discover one topic and exact tool schema at a time, observe before and after actions, and never replay an uncertain mutation without observing first.');
  lines.push('- Use “牧场除虫计划” when the user asks for systematic bug hunting across a directory or module tree.');
  lines.push('- Before spawning child agents for pest control, map modules and module protocols first; do not send overlapping or vague tasks.');
  lines.push('- Keep child agents scoped to their assigned module and require evidence, reproduction notes, or tests for each bug claim.');
  lines.push('- For high-risk writes, destructive operations, or broad refactors, summarize the finding and ask the user before proceeding.');

  return [
    renderMainAgentOperatingGuide(),
    '',
    lines.join('\n'),
  ].join('\n');
}

function renderCanonicalAgentsFile(): string {
  return [
    '# Farming Main Agent',
    '',
    'This directory is a Farming-managed Main Agent workspace.',
    '',
    'Read this file before acting. You are the Farming Main Agent, not a project-local child agent.',
    'Use the local `farming` CLI to inspect your abilities and coordinate work.',
    '',
    'Useful commands:',
    '- `farming skills`',
    '- `farming spawn --workspace <repo> --parent "$FARMING_AGENT_ID" --task "<module bug hunt task>" -- <coding-agent-command>`',
    '- `farming list --parent "$FARMING_AGENT_ID"`',
    '- `farming message send <agent-id> --id <unique-request-id> -- "<peer request>"`',
    '- `farming output <agent-id> --json`',
    '- `farming mark-read <agent-id> --through <attentionSeq>`',
    '- `farming archive <agent-id> --through <attentionSeq>`',
    '',
    'Environment:',
    '- `FARMING_MAIN_WORKSPACE` points at this Farming identity workspace.',
    '- `FARMING_PROJECT_WORKSPACE` points at the user-selected project workspace when available.',
    '- `FARMING_SKILLS_FILE` points at the detailed Farming skills file.',
    '',
    renderMainAgentSkills(),
  ].join('\n');
}

function renderCompatibilityFile(targetName = 'AGENTS.md'): string {
  return [
    `# Farming Main Agent (${targetName})`,
    '',
    `This file is a compatibility entrypoint for ${targetName}.`,
    'It intentionally includes the full Farming Main Agent identity inline, because some coding CLIs read only their own memory filename and may not follow a pointer to AGENTS.md.',
    '',
    renderCanonicalAgentsFile(),
  ].join('\n');
}

function renderMainAgentBootstrap(): string {
  return [
    renderMainAgentSkills(),
    '',
    'Bootstrap note: remember these Farming skills for future user requests.',
  ].join('\n');
}

function upsertManagedBlock(existingContent: string, block: string): string {
  const start = existingContent.indexOf(MANAGED_BLOCK_START);
  const end = existingContent.indexOf(MANAGED_BLOCK_END);

  if (start !== -1 && end !== -1 && end > start) {
    const before = existingContent.slice(0, start).replace(/\s+$/g, '');
    const after = existingContent.slice(end + MANAGED_BLOCK_END.length).replace(/^\s+/g, '');
    return [before, block.trim(), after].filter(Boolean).join('\n\n') + '\n';
  }

  return [existingContent.trim(), block.trim()].filter(Boolean).join('\n\n') + '\n';
}

function writeManagedSkillFile(filePath: string, block: string): void {
  let existing = '';
  try {
    existing = fs.readFileSync(filePath, 'utf8');
  } catch {
    existing = '';
  }

  fs.writeFileSync(filePath, upsertManagedBlock(existing, block));
}

function ensureMainAgentSkillFiles(farmingDir: string | null | undefined): void {
  if (!farmingDir) return;
  fs.mkdirSync(farmingDir, { recursive: true });

  const skillsText = renderMainAgentSkills() + '\n';
  const skillsDir = path.join(farmingDir, 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });

  fs.writeFileSync(path.join(farmingDir, 'FARMING_MAIN_AGENT_SKILLS.md'), skillsText);
  fs.writeFileSync(path.join(farmingDir, 'AGENTS.md'), `${renderCanonicalAgentsFile()}\n`);
  fs.writeFileSync(path.join(skillsDir, 'index.json'), JSON.stringify(MAIN_AGENT_SKILLS, null, 2) + '\n');
  MAIN_AGENT_SKILLS.forEach((skill) => {
    const lines = [
      `# ${skill.name}`,
      '',
      `ID: ${skill.id}`,
      '',
      `Trigger: ${skill.trigger}`,
      '',
      `Behavior: ${skill.summary}`,
      '',
      'Commands:',
      ...skill.commands.map(command => `- ${command}`),
      '',
    ];
    fs.writeFileSync(path.join(skillsDir, `${skill.id}.md`), lines.join('\n'));
  });
  REMOVED_MAIN_AGENT_SKILL_IDS.forEach((skillId) => {
    fs.rmSync(path.join(skillsDir, `${skillId}.md`), { force: true });
  });

  // These filenames match the common project-memory files used by coding CLIs.
  // They live in Farming's internal workspace, not in the user's project.
  ['CLAUDE.md', 'QWEN.md'].forEach((filename) => {
    writeManagedSkillFile(path.join(farmingDir, filename), [
      MANAGED_BLOCK_START,
      renderCompatibilityFile(filename).trim(),
      MANAGED_BLOCK_END,
      '',
    ].join('\n'));
  });
}

export {
  MAIN_AGENT_SKILLS,
  MAIN_AGENT_OPERATING_GUIDE,
  getMainAgentSkillsCatalog,
  ensureMainAgentSkillFiles,
  renderCanonicalAgentsFile,
  renderCompatibilityFile,
  renderMainAgentBootstrap,
  renderMainAgentOperatingGuide,
  renderMainAgentSkills,
  upsertManagedBlock,
};
