(function createDemoTerminal(global) {
  const { main, workers, providers, text } = global.CrtDemoScenarios;
  const colors = {
    dim: 0x60b284, bright: 0x55f59b, green: 0x8aecb2, cyan: 0x42d9ee,
    amber: 0xefaa3f, orange: 0xe6885c, add: 0x73faaf, del: 0xff8484,
  };
  const backgrounds = { add: 0x082e18, del: 0x340e0e };
  const spinner = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
  const mascot = [' ▐▛███▜▌ ', '▝▜█████▛▘', '  ▘▘ ▝▝  '];
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

  function glyphs(value) {
    if (/^[\x20-\x7e]*$/.test(value)) return value;
    return Array.from(segmenter.segment(value), part => part.segment);
  }

  function glyphWidth(char) {
    if (/^[\p{Mark}\p{Cf}]+$/u.test(char)) return 0;
    return /^[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}\p{Emoji_Presentation}]|\ufe0f/u.test(char) ? 2 : 1;
  }

  function width(value) {
    let columns = 0;
    for (const char of glyphs(value)) columns += glyphWidth(char);
    return columns;
  }

  function wrap(value, limit) {
    if (value.length * 2 <= limit) return [value];
    const lines = [];
    let line = '';
    let columns = 0;
    for (const char of glyphs(value)) {
      const size = glyphWidth(char);
      if (columns + size > limit) {
        lines.push(line);
        line = '';
        columns = 0;
      }
      line += char;
      columns += size;
    }
    lines.push(line);
    return lines;
  }

  function pad(value, cols) {
    return value + ' '.repeat(Math.max(0, cols - width(value)));
  }

  function pair(left, right, cols) {
    return pad(left, Math.max(width(left) + 1, cols - width(right))) + right;
  }

  function rgb(color) {
    return `${color >> 16};${(color >> 8) & 255};${color & 255}`;
  }

  function paint(value, tone) {
    const background = backgrounds[tone] ? `;48;2;${rgb(backgrounds[tone])}` : '';
    return `\x1b[38;2;${rgb(colors[tone])}${background}m${value}\x1b[0m`;
  }

  function preview(record, tick) {
    const { spec, stage, plan, turns } = record;
    const cols = spec === main ? 26 : 41;
    const lines = [];
    function add(value, tone = 'green') {
      for (const line of wrap(value, cols)) lines.push({ line, tone });
    }
    if (spec === main) {
      add(plan.headline, 'bright');
      add(plan.detail, 'cyan');
    } else if (spec.stages) {
      const provider = providers[spec.provider];
      const mark = { codex: '•', claude: '⏺', opencode: '▸' }[spec.provider];
      const phase = spec.stages[stage];
      const headerRight = provider.model && provider.model !== provider.name ? provider.model : provider.context;
      add(pair(`${mark} ${provider.name}`, headerRight, cols), spec.provider === 'claude' ? 'orange' : 'bright');
      add(spec.workspace, 'dim');
      add('─'.repeat(cols), 'dim');
      add(spec.subject, 'cyan');
      add(`${mark} Read src/${spec.mod}/`);
      add(`  ${spec.files}`, 'dim');
      if (stage >= 1) {
        add(`${mark} Profile ${spec.metric}`);
        add(`  ${text('Baseline', '基线')}  ${spec.before} ${spec.unit}`, 'amber');
        add('─'.repeat(cols), 'dim');
        spec.edits.forEach((edit, index) => {
          add(pair(`${index ? 'OPT' : 'BUG'}  ${edit.file}`, edit.change, cols), index ? 'cyan' : 'del');
        });
      }
      if (stage >= 2) {
        for (const edit of spec.edits) {
          add(`${mark} Edit ${edit.file}:${edit.line}`, 'bright');
          add(`- ${edit.before.trim().replace(/^return /, '')}`, 'del');
          add(`+ ${edit.after.trim().replace(/^return /, '')}`, 'add');
        }
      }
      if (stage >= 3) add(`${mark} ${spec.test}`, 'cyan');
      if (stage >= 4) {
        add(`  ✓ ${spec.tests}/${spec.tests} ${text('passed', '通过')} · ${spec.duration}`, 'bright');
        add(`  ${spec.proof}`, 'dim');
        add(`${mark} ${spec.bench}`, 'cyan');
      }
      if (phase.phase === 'done') {
        add(pair(`  ${spec.result}`, spec.gain, cols), 'bright');
        add('─'.repeat(cols), 'dim');
        add(`✓ ${phase.label} · 1 BUG + 1 OPT`, 'bright');
      } else if (record.stopped) {
        add(`× ${text('Stopped', '已停止')} · ${spec.mod}`, 'amber');
      } else {
        add(`${spinner[tick % spinner.length]} ${phase.label} · ${spec.mod}`, 'amber');
      }
    } else {
      add(providers[spec.provider].name, 'bright');
      add(spec.title, 'cyan');
      add(spec.summary);
    }
    if (spec !== main && turns.length) {
      add(`❯ ${turns.at(-1).userMessage}`, 'cyan');
      add(turns.at(-1).finalMessage);
    }
    const visible = lines.slice(spec === main ? -2 : -16);
    const cells = visible.map(({ line, tone }) => {
      const row = [];
      for (const char of glyphs(line)) {
        const size = glyphWidth(char);
        row.push({ char, width: size, fg: colors[tone], bg: backgrounds[tone] });
        if (size === 2) row.push({ char: '', width: 0 });
      }
      return row;
    });
    const previewText = visible.map(item => item.line).join('\n');
    const rows = visible.length;
    return { previewCols: cols, previewRows: rows, previewText, output: previewText,
      previewSnapshot: { cols, rows, cells, cursorX: 0, cursorY: rows - 1, cursorVisible: false } };
  }

  function render(record) {
    const { spec, stage, rows, cols, plan, turns } = record;
    const size = Math.max(40, cols - 2);
    const provider = providers[spec.provider];
    const lines = [];
    const rule = '─'.repeat(size);
    const wide = size >= 96;
    const roomy = rows >= 34;
    const claude = spec.provider === 'claude';
    const prompt = claude ? '❯' : spec.provider === 'codex' ? '›' : '▸';
    function put(value, tone = 'green') {
      for (const line of wrap(value, size)) lines.push(paint(backgrounds[tone] ? pad(line, size) : line, tone));
    }
    function both(left, right, tone, limit = size) {
      if (width(left) + width(right) + 1 <= limit) put(pair(left, right, limit), tone);
      else put(`${left}  ${right}`, tone);
    }
    function tool(action, detail, result) {
      const command = claude ? `⏺ ${action}(${detail})` : spec.provider === 'codex' ? `• ${action}  ${detail}` : `▸ ${action.toLowerCase()}  ${detail}`;
      both(command, result, 'cyan');
    }
    function table(headers, data, widths) {
      const remaining = size - 1 - headers.length * 3 - widths.reduce((sum, count) => sum + count, 0);
      if (remaining < 15) {
        for (const row of data) put(row.join(' · '));
        return;
      }
      const sizes = [...widths, remaining];
      const border = (start, join, end) => put(start + sizes.map(count => '─'.repeat(count + 2)).join(join) + end, 'dim');
      function row(values, tone) {
        const columns = values.map((value, index) => wrap(value, sizes[index]));
        const height = Math.max(...columns.map(column => column.length));
        for (let index = 0; index < height; index += 1) {
          put(`│ ${columns.map((column, col) => pad(column[index] || '', sizes[col])).join(' │ ')} │`, tone);
        }
      }
      if (rows >= 32 || spec === main) border('┌', '┬', '┐');
      row(headers, 'cyan');
      border('├', '┼', '┤');
      for (const values of data) row(values, values[0] === 'BUG' ? 'amber' : 'green');
      if (rows >= 32 || spec === main) border('└', '┴', '┘');
    }

    const project = spec.mod ? `northstar / ${spec.mod}` : 'northstar';
    if (claude && size >= 78) {
      const metadata = [['Claude Code', project], [spec.workspace, `context: ${provider.context}`],
        [spec.subject || spec.title, 'main']];
      metadata.forEach(([left, right], index) => {
        const label = width(left) + width(right) + 13 > size ? project : left;
        lines.push(`${paint(mascot[index], 'orange')}  ${paint(pair(label, right, size - 11), index ? 'dim' : 'bright')}`);
      });
    } else if (spec.provider === 'opencode') {
      both('▀▀  OpenCode   /   build', project, 'bright');
      both(`    ${spec.workspace}`, `context: ${provider.context}`, 'dim');
    } else {
      both(`>_ ${claude ? 'Claude Code' : 'OpenAI Codex'}`, project, 'bright');
      both(`   ${spec.workspace}`, `context: ${provider.context}`, 'dim');
    }
    put(rule, 'dim');
    if (spec === main) {
      put(`› ${plan.input}${plan.ready ? '' : '█'}`, 'bright');
      if (plan.ready) {
        both(text('• Dispatch plan', '• 模块派单计划'), plan.headline, 'bright');
        table(['#', text('Module', '模块'), 'Provider', text('Scope', '检查范围'), text('Stage', '阶段')],
          workers.map((job, index) => [`[${job.number}]`, job.mod, providers[job.provider].name, job.subject, plan.states[index]]), [3, 12, 14, 36]);
        if (plan.completed) {
          both(text('• Verification results', '• 验证汇总'), plan.detail, 'bright');
          table([text('Module', '模块'), 'BUG / OPT', text('Tests', '测试'), text('Benchmark', '基准'), text('Before → After', '前后对比')],
            workers.filter(job => plan.finished.includes(job.id)).map(job => [job.mod, '1 / 1', `${job.tests}/${job.tests}`, job.metric, `${job.result}  ${job.gain}`]), [12, 10, 8, 24]);
        } else {
          plan.dispatched.forEach(job => tool('Spawn', `[${job.number}] ${job.title}`, job.workspace));
        }
      }
    } else if (spec.stages) {
      const phase = spec.stages[stage];
      if (rows >= 30 || stage < 3) put(`${prompt} ${spec.prompt}`, 'bright');
      if (stage < 2 || roomy || rows >= 31) tool('Read', `src/${spec.mod}/`, spec.files);
      if (stage >= 1) {
        if (roomy || stage < 2) tool('Profile', spec.metric, `${spec.before} ${spec.unit}`);
        table([text('Type', '类型'), text('Location', '位置'), text('Finding', '问题'), text('Fix', '修复方案')],
          spec.edits.map((edit, index) => [index ? 'OPT' : 'BUG', `${edit.file}:${edit.line}`, edit.finding, edit.change]), [4, 15, wide ? size - 55 : 26]);
      }
      if (stage >= 2) {
        for (const edit of spec.edits) {
          if (roomy) put('');
          tool(claude ? 'Update' : 'Edit', `src/${spec.mod}/${edit.file}`, `@@ ${edit.line} @@  +1 -1`);
          if (rows >= 26) put(`  ${edit.line - 1}      ${edit.context}`, 'dim');
          put(`  ${edit.line}  -   ${edit.before}`, 'del');
          put(`  ${edit.line}  +   ${edit.after}`, 'add');
        }
      }
      const run = claude ? 'Bash' : 'Run';
      if (stage >= 3) tool(run, spec.test, stage === 3 ? phase.label : spec.duration);
      if (stage >= 4) {
        const suites = spec.suites.map(name => `✓ ${name}${spec.test.includes('vitest') ? '.spec.ts' : ''}`);
        if (rows >= 27) both(`  ${claude ? '⎿ ' : ''}${suites.slice(0, -1).join('     ')}`, suites.at(-1));
        const count = suites.length;
        both(`  ${spec.test.includes('vitest') ? 'Test Files' : 'Suites'}  ${count} passed (${count})    Tests  ${spec.tests} passed (${spec.tests})`, `0 failed · ${spec.duration}`, 'bright');
        tool(run, spec.bench, stage === 4 ? phase.label : spec.gain);
      }
      if (phase.phase === 'done') {
        const benchmark = (name, before, after, gain) => pair(pad(`  ${name}`, Math.floor(size * 0.36)) + pad(before, Math.floor(size * 0.22)) + after, gain, size);
        if (size >= 76) {
          put(benchmark(text('Workload', '负载'), text('Before', '优化前'), text('After', '优化后'), text('Speedup', '提升倍数')), 'dim');
          put(benchmark(spec.metric, `${spec.before} ${spec.unit}`, `${spec.after} ${spec.unit}`, spec.gain), 'bright');
        } else put(`${spec.metric} · ${spec.result} · ${spec.gain}`, 'bright');
        both(`✓ ${spec.proof}`, text('2 files changed · all tests passed', '修改 2 个文件 · 测试全部通过'), 'green');
      } else if (record.stopped) put(`× ${text('Stopped', '已停止')} · ${spec.mod}`, 'amber');
      else put(`⠹ ${phase.label} · ${spec.mod}`, 'amber');
    } else {
      put(`${prompt} ${spec.prompt}`, 'cyan');
      put(spec.summary);
    }
    for (const turn of turns) {
      put(`${prompt} ${turn.userMessage}`, 'bright');
      put(turn.finalMessage);
    }
    if (spec !== main || plan.ready) {
      if (lines.length < rows - 4) lines.push(...Array(rows - 4 - lines.length).fill(''));
      put(rule, 'dim');
      put(`${prompt} ${record.input}█`, 'bright');
      put(rule, 'dim');
      both(`  ${project} · main`, `${provider.name} · ${provider.context} context`, 'dim');
    }
    return `\x1b[?25l\x1b[3J\x1b[2J\x1b[H${lines.join('\r\n')}`;
  }

  global.CrtDemoTerminal = { preview, render, width };
})(window);
