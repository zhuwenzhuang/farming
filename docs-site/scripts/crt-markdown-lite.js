// Lightweight DOM-safe Markdown renderer implementing window.FarmingCrtMarkdownRenderer
// for the docs-site real Farming CRT showcase (styled by frontend/skins/crt/styles/markdown.css).
(function attachCrtMarkdownLite(global) {
  function appendInline(parent, text) {
    const src = String(text || '');
    const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let lastIndex = 0;
    let match;
    while ((match = tokenRe.exec(src)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(src.slice(lastIndex, match.index)));
      }
      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        const strong = document.createElement('strong');
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      } else if (token.startsWith('`') && token.endsWith('`')) {
        const code = document.createElement('code');
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      }
      lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < src.length) {
      parent.appendChild(document.createTextNode(src.slice(lastIndex)));
    }
  }

  function splitTableRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
  }

  function renderMarkdownBlocks(container, markdown) {
    const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }
      if (/^---+$/.test(line.trim())) {
        container.appendChild(document.createElement('hr'));
        i += 1;
        continue;
      }
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        const el = document.createElement(`h${heading[1].length}`);
        appendInline(el, heading[2]);
        container.appendChild(el);
        i += 1;
        continue;
      }
      if (line.trim().startsWith('```')) {
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        const buf = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          buf.push(lines[i]);
          i += 1;
        }
        i += 1;
        code.textContent = buf.join('\n');
        pre.appendChild(code);
        container.appendChild(pre);
        continue;
      }
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const table = document.createElement('table');
        table.style.display = 'table';
        table.style.width = '100%';
        table.style.overflowWrap = 'anywhere';
        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        for (const col of splitTableRow(line)) {
          const th = document.createElement('th');
          th.scope = 'col';
          appendInline(th, col);
          headRow.appendChild(th);
        }
        thead.appendChild(headRow);
        table.appendChild(thead);
        const tbody = document.createElement('tbody');
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const tr = document.createElement('tr');
          for (const col of splitTableRow(lines[i])) {
            const td = document.createElement('td');
            appendInline(td, col);
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
          i += 1;
        }
        table.appendChild(tbody);
        const wrapper = document.createElement('div');
        wrapper.style.overflowX = 'auto';
        wrapper.appendChild(table);
        container.appendChild(wrapper);
        continue;
      }
      if (/^\s*[-*]\s+/.test(line)) {
        const ul = document.createElement('ul');
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          const li = document.createElement('li');
          appendInline(li, lines[i].replace(/^\s*[-*]\s+/, ''));
          ul.appendChild(li);
          i += 1;
        }
        container.appendChild(ul);
        continue;
      }
      const p = document.createElement('p');
      appendInline(p, line);
      container.appendChild(p);
      i += 1;
    }
  }

  function renderSteps(section, steps) {
    if (!Array.isArray(steps) || !steps.length) return;
    const list = document.createElement('ol');
    list.className = 'crt-structured-message crt-demo-steps';
    list.style.cssText = 'list-style:none;padding:0;margin:4px 0;line-height:1.45;';
    for (const step of steps) {
      const row = document.createElement('li');
      row.style.cssText = 'display:grid;grid-template-columns:2ch minmax(8ch,12%) 1fr;gap:1ch;overflow-wrap:anywhere;';
      const status = document.createElement('span');
      status.textContent = step.status === 'completed' ? '✓' : step.status === 'cancelled' ? '×' : '…';
      status.setAttribute('aria-label', step.status || 'in progress');
      const title = document.createElement('strong');
      title.style.color = 'var(--crt-phosphor-bright)';
      title.textContent = step.title;
      const detail = document.createElement('span');
      detail.textContent = step.detail;
      row.append(status, title, detail);
      list.appendChild(row);
    }
    section.appendChild(list);
  }

  global.FarmingCrtMarkdownRenderer = {
    render(container, turns) {
      const list = Array.isArray(turns) ? turns : [];
      const root = document.createElement('div');
      root.className = 'crt-structured-transcript';
      if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'crt-structured-empty';
        empty.textContent = 'No conversation yet.';
        root.appendChild(empty);
      } else {
        for (const turn of list) {
          const section = document.createElement('section');
          section.className = 'crt-structured-turn';
          section.style.minWidth = '0';
          if (turn.userMessage) {
            const userDiv = document.createElement('div');
            userDiv.className = 'crt-structured-message user';
            const p = document.createElement('p');
            p.textContent = String(turn.userMessage);
            userDiv.appendChild(p);
            section.appendChild(userDiv);
          }
          renderSteps(section, turn.steps || turn.processItems);
          if (turn.finalMessage) {
            const assistantDiv = document.createElement('div');
            assistantDiv.className = 'crt-structured-message assistant crt-markdown';
            renderMarkdownBlocks(assistantDiv, turn.finalMessage);
            section.appendChild(assistantDiv);
          }
          root.appendChild(section);
        }
      }
      container.replaceChildren(root);
    },
    unmount(container) {
      if (container) container.replaceChildren();
    },
  };
})(window);
