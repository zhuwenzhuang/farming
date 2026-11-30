const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/** Filtering and card edit interactions for a board with host-provided workflow fields. */
export function createBoardControls(Base, kbApi, filters, forms) {
  return class KanbanBoardControls extends Base {
    renderDoingColumnBody(items) {
      if (!items.length) return `<div class="kb-empty">暂无条目</div>`;
      const groups = filters.stageGroups || [];
      if (!groups.length) return items.map(it => this.renderCard(it)).join('');
      const buckets = new Map(groups.map(([k]) => [k, []]));
      for (const it of items) {
        const st = buckets.has(it.stage) ? it.stage : (buckets.has(filters.firstStage) ? filters.firstStage : groups[0][0]);
        buckets.get(st).push(it);
      }
      const html = [];
      for (const [key, label] of groups) {
        const list = buckets.get(key) || [];
        if (!list.length) continue;
        const isOpen = !this.collapsedDoingStages.has(key);
        const grpTurns = list.reduce((acc, it) => acc + Number(it.stage_budget?.current_turns || 0), 0);
        const turnsHint = grpTurns > 0 ? `<span class="kb-done-group-count">· ${grpTurns}轮</span>` : '';
        html.push(`<details class="kb-done-group kb-stage-group" data-doing-stage="${esc(key)}"${isOpen ? ' open' : ''}>
          <summary><span class="kb-done-group-label"><span class="kb-badge kb-stage-pill st-${esc(key)}">${esc(label)}</span><span class="kb-done-group-count">${list.length}</span>${turnsHint}</span></summary>
          <div class="kb-cards">${list.map(it => this.renderCard(it)).join('')}</div>
        </details>`);
      }
      return html.join('');
    }

    filteredColumns() {
      if (!this.board) return [];
      const q = this.search.trim().toLowerCase();
      const f = this.filters;
      return (this.board.columns || []).map(col => {
        const items = (col.items || []).filter(it => {
          if (!f.includeArchived && it.archived) return false;
          if (f.mutedOnly) {
            if (!it.muted) return false;
          } else if (it.muted) {
            return false;
          }
          if (f.mismatchOnly && !(it.link_mismatch_count > 0 || (it.link_warnings || []).length > 0)) return false;
          if (f.mineOnly && !this._itemMatchesViewerOrUnassigned(it)) return false;
          if (f.assignee) {
            const itemAsg = String(it.assignee || it.assignee_id || '').trim();
            if (f.assignee === 'unassigned') {
              if (itemAsg) return false;
            } else if (itemAsg !== f.assignee) {
              return false;
            }
          }
          if (f.stage && (it.column !== 'doing' || (it.stage || filters.firstStage) !== f.stage)) return false;
          if (f.domain && it.domain !== f.domain) return false;
          if (f.priority && it.priority !== f.priority) return false;
          if (filters.matches && !filters.matches(it, f)) return false;
          if (f.outcome && it.outcome !== f.outcome) return false;
          if (f.tag && !(it.tags || []).some(t => t.toLowerCase() === f.tag.toLowerCase())) return false;
          if (q) {
            const seText = filters.searchText?.(it) || '';
            const hay = `${it.id} ${it.title} ${it.assignee || ''} ${it.impact_metric || ''} ${it.value_reason || ''} ${it.summary || ''} ${it.flag || ''} ${it.agent || ''} ${seText} ${(it.participant_ids || []).join(' ')} ${(it.tags || []).join(' ')}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        const sorted = items.length > 1 && items.some(it => it.pinned)
          ? [...items].sort((a, b) => {
              const pa = a.pinned ? 1 : 0;
              const pb = b.pinned ? 1 : 0;
              if (pa !== pb) return pb - pa;
              if (pa && pb) {
                const ta = Date.parse(a.pinned_at || '') || 0;
                const tb = Date.parse(b.pinned_at || '') || 0;
                if (ta !== tb) return tb - ta;
              }
              return 0;
            })
          : items;
        return {...col, items: sorted, count: sorted.length};
      });
    }

    activeFilterChips() {
      const chips = [];
      if (this.filters.mutedOnly) chips.push(['mutedOnly', '仅看已忽略']);
      if (this.filters.includeArchived) chips.push(['includeArchived', '包含已归档']);
      if (this.filters.mismatchOnly) chips.push(['mismatchOnly', '仅看状态冲突']);
      if (this.filters.mineOnly) chips.push(['mineOnly', '范围: 我的与未指派']);
      if (this.filters.assignee) {
        chips.push(['assignee', `负责人: ${this.filters.assignee === 'unassigned' ? '未指派' : this.filters.assignee}`]);
      }
      if (this.filters.stage) {
        const stMap = Object.fromEntries((filters.stageGroups || []).map(([k, , short]) => [k, short]));
        chips.push(['stage', `阶段: ${stMap[this.filters.stage] || this.filters.stage}`]);
      }
      if (this.filters.domain) chips.push(['domain', `模块: ${this.filters.domain}`]);
      if (this.filters.priority) {
        const map = {high: '高', medium: '中', low: '低'};
        chips.push(['priority', `优先级: ${map[this.filters.priority] || this.filters.priority}`]);
      }
      if (this.filters.tag) chips.push(['tag', `标签: ${this.filters.tag}`]);
      chips.push(...(filters.extraChips?.(this.filters) || []));
      if (this.filters.outcome) {
        const map = {resolved: '已解决', invalid: '不成立', parked: '搁置', duplicate: '重复'};
        chips.push(['outcome', `结论: ${map[this.filters.outcome] || this.filters.outcome}`]);
      }
      return chips;
    }

    valueBadgeHtml(it, {inDetail = false} = {}) {
      if (it.column === 'done' && it.outcome && it.outcome !== 'resolved') {
        return '';
      }
      if (it.priority === 'high') {
        return `<span class="kb-badge kb-val-high">高优</span>`;
      }
      if (inDetail && it.priority === 'medium') {
        return `<span class="kb-badge kb-val-med">中优</span>`;
      }
      return '';
    }

    renderStatusPopover(it) {
      const pop = this.statusPop;
      if (!pop) return '';
      const extOther = this._externalColleagueOwner(it);
      const needHandoff = Boolean(
        this.canWrite()
        && extOther
        && (String(it.assignee || '').trim().toLowerCase() !== extOther.name.toLowerCase() || !it.muted)
      );
      const targetCol = pop.targetCol || '';
      const selOutcome = pop.outcome || 'resolved';
      const targetMeta = forms.columns.find(s => s.key === targetCol) || null;
      const outMeta = forms.outcomes.find(o => o.key === selOutcome) || forms.outcomes[0];
      const quickChips = targetCol === 'done'
        ? outMeta.chips
        : (forms.reasons[targetCol] || []);

      return `<div class="kb-inline-pop" role="dialog" aria-label="变更状态">
        <div class="kb-st-list">
          ${forms.columns.map(opt => {
            const isCur = it.column === opt.key;
            const isSel = targetCol === opt.key;
            return `<button type="button" class="kb-st-opt ${isCur ? 'is-current' : ''} ${isSel ? 'is-selected' : ''}" data-pick-status="${esc(opt.key)}">
              <span class="kb-st-opt-left">
                <span class="kb-st-dot st-${esc(opt.key)}">${opt.icon}</span>
                <span>${esc(opt.label)}</span>
                <span class="kb-st-opt-desc">${esc(opt.desc)}</span>
              </span>
              ${isCur ? `<span style="font-size:11px;color:var(--kb-accent)">当前</span>` : ''}
            </button>`;
          }).join('')}
        </div>
        ${targetCol ? `
          <form class="kb-st-confirm" data-status-confirm-form>
            ${targetCol === 'done' ? `
              <div class="kb-st-label"><span>选择结束结论</span></div>
              <div class="kb-outcome-grid">
                ${forms.outcomes.map(o => `<button type="button" class="kb-outcome-pill out-${esc(o.key)} ${selOutcome === o.key ? 'active' : ''}" data-pick-outcome="${esc(o.key)}">${esc(o.label)}</button>`).join('')}
              </div>
            ` : `
              <div class="kb-st-label"><span>流转至「${esc(targetMeta?.label || targetCol)}」原因</span></div>
            `}
            ${quickChips.length ? `<div class="kb-quick-chips">${quickChips.map(c => `<button type="button" class="kb-quick-chip ${pop.reason === c ? 'active' : ''}" data-quick-reason="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
            <input class="kb-input" name="reason" data-st-reason-input required value="${esc(pop.reason || '')}" placeholder="${targetCol === 'done' ? '简明结论说明（必填）…' : '填写状态流转原因（必填）…'}">
            ${pop.error ? `<div class="kb-st-err">
              <div>${esc(pop.error)}</div>
              ${Array.isArray(pop.missing) && pop.missing.length ? `<ul>${pop.missing.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
            </div>` : ''}
            <div class="kb-st-actions">
              <button type="button" class="kb-btn sm" data-cancel-status-pop>取消</button>
              <button type="submit" class="kb-btn primary sm" ${this.busy ? 'disabled' : ''}>${targetCol === 'done' ? `确认 · ${esc(outMeta.label)}` : '确认流转'}</button>
            </div>
          </form>
        ` : ''}
        <div class="kb-st-foot">
          ${needHandoff ? `<button type="button" class="kb-handoff-btn" data-handoff-colleague="${esc(extOther.name)}" data-handoff-id="${esc(extOther.id)}" data-handoff-kind="${esc(extOther.kind)}" ${this.busy ? 'disabled' : ''}>
            <span>设为 ${esc(extOther.name)} 负责并我不再关注</span>
            <span style="font-size:11px;opacity:.85">${esc(extOther.kind.toUpperCase())}</span>
          </button>` : ''}
          <button type="button" class="kb-mute-foot-btn" data-toggle-mute="${it.muted ? '0' : '1'}" ${this.busy ? 'disabled' : ''}>
            <span>${it.muted ? '恢复关注（显示回默认看板）' : '仅我不再关注（不改全局状态）'}</span>
            <span style="display:inline-flex;align-items:center">${it.muted ? forms.visibleIcon : forms.mutedIcon}</span>
          </button>
        </div>
      </div>`;
    }

    bindBoardFilters(q, qa) {
      if (q('[data-toggle-mine-filter]')) {
        q('[data-toggle-mine-filter]').onclick = () => {
          this.filters.mineOnly = !this.filters.mineOnly;
          if (this.filters.mineOnly) this.filters.assignee = '';
          this.render();
        };
      }

      const searchEl = q('[data-search-input]');
      if (searchEl) {
        searchEl.oninput = e => {
          const pos = e.target.selectionStart;
          this.search = e.target.value;
          this.render();
          const next = q('[data-search-input]');
          if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
        };
      }

      if (q('[data-toggle-filter]')) {
        q('[data-toggle-filter]').onclick = e => {
          e.stopPropagation();
          this.filterMenuOpen = !this.filterMenuOpen;
          this.render();
        };
      }

      qa('[data-facet-key]').forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          const k = btn.getAttribute('data-facet-key');
          const v = btn.getAttribute('data-facet-val');
          this.filters[k] = this.filters[k] === v ? '' : v;
          if (k === 'assignee' && this.filters.assignee) this.filters.mineOnly = false;
          this.render();
        };
      });

      qa('[data-clear-filter]').forEach(btn => {
        btn.onclick = () => {
          const k = btn.getAttribute('data-clear-filter');
          const wasArch = k === 'includeArchived' && this.filters.includeArchived;
          this.filters[k] = (k === 'mismatchOnly' || k === 'mineOnly' || k === 'mutedOnly' || k === 'includeArchived') ? false : '';
          if (wasArch) this.refreshAll(false);
          this.render();
        };
      });

      if (q('[data-clear-all-filters]')) {
        q('[data-clear-all-filters]').onclick = () => {
          const wasArch = this.filters.includeArchived;
          this.filters = {assignee: '', stage: '', domain: '', priority: '', tag: '', outcome: '', ...filters.defaults, mismatchOnly: false, mineOnly: false, mutedOnly: false, includeArchived: false};
          this.search = '';
          if (wasArch) this.refreshAll(false);
          this.render();
        };
      }
    }

    bindCardForms(q, qa) {
      qa('[data-close-modals]').forEach(btn => {
        btn.onclick = () => {
          this.createModalOpen = false;
          this.editingGuide = false;
          this.revModal = null;
          this.render();
        };
      });

      qa('[data-modal-bg]').forEach(bg => {
        bg.onclick = e => {
          if (e.target === bg) {
            this.createModalOpen = false;
            this.editingGuide = false;
            this.revModal = null;
            this.render();
          }
        };
      });

      if (q('[data-create-form]')) {
        q('[data-create-form]').onsubmit = async e => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const body = {
            ...forms.createFields?.(fd),
            column: fd.get('column'),
            title: fd.get('title'),
            assignee: String(fd.get('assignee') || '').trim(),
            tags: String(fd.get('tags') || '').split(',').map(s => s.trim()).filter(Boolean),
            summary: fd.get('summary') || '',
            review_md: fd.get('review_md') || '',
            context_md: fd.get('context_md') || '',
            human_constraint: fd.get('human_constraint') || '',
          };
          const fromId = String(fd.get('discovered_from') || '').trim();
          if (fromId) body.discovered_from = [fromId];
          try {
            this.busy = true;
            const created = await kbApi('/items', {method: 'POST', body});
            this.createModalOpen = false;
            await this.refreshAll(true);
            this.navigateItem(created.id);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }

      if (q('[data-start-edit]')) {
        q('[data-start-edit]').onclick = () => { this.editingContext = true; this.render(); };
      }
      if (q('[data-cancel-edit]')) {
        q('[data-cancel-edit]').onclick = () => { this.editingContext = false; this.render(); };
      }
      if (q('[data-context-form]')) {
        q('[data-context-form]').onsubmit = async e => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            this.busy = true;
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {
              method: 'PATCH',
              headers: {'If-Match': String(this.detail.version)},
              body: {
                title: fd.get('title'),
                ...forms.editFields?.(fd),
                assignee: String(fd.get('assignee') || '').trim(),
                summary: fd.get('summary'),
                change_note: fd.get('change_note') || '页面编辑更新',
                allow_shrink: true,
              },
            });
            this.editingContext = false;
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }

      qa('[data-toggle-constraint]').forEach(btn => {
        btn.onclick = () => { this.addingConstraint = true; this.render(); };
      });

      qa('[data-verify-links]').forEach(btn => {
        btn.onclick = async () => {
          const targetId = btn.getAttribute('data-verify-links') || '';
          try {
            this.busy = true;
            this.render();
            await kbApi('/verify-links', {method: 'POST', body: targetId ? {item_id: targetId} : {}});
            await this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      });
    }

    bindStatusAndAssignee(q, qa) {
      if (q('[data-toggle-status-pop]')) {
        q('[data-toggle-status-pop]').onclick = e => {
          e.stopPropagation();
          this.assigneePopOpen = false;
          this.moreMenuOpen = false;
          if (this.statusPop) {
            this.statusPop = null;
          } else {
            const it = this.detail;
            const defaultOutcome = it?.outcome || forms.defaultOutcome?.(it, this) || 'resolved';
            this.statusPop = {targetCol: '', outcome: defaultOutcome, reason: '', error: '', missing: []};
          }
          this.render();
        };
      }

      qa('[data-pick-status]').forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          const targetCol = btn.getAttribute('data-pick-status');
          const it = this.detail;
          if (!targetCol || !it) return;
          if (targetCol === it.column && targetCol !== 'done') {
            this.statusPop = null;
            this.render();
            return;
          }
          const defaultOutcome = it.outcome || forms.defaultOutcome?.(it, this) || 'resolved';
          const initReason = targetCol === 'done'
            ? (it.close_reason || '')
            : (it.transition_reason || '');
          this.statusPop = {
            targetCol,
            outcome: targetCol === 'done' ? defaultOutcome : '',
            reason: initReason,
            error: '',
            missing: [],
          };
          this.render();
          q('[data-st-reason-input]')?.focus();
        };
      });

      qa('[data-pick-outcome]').forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          if (!this.statusPop) return;
          this.statusPop.outcome = btn.getAttribute('data-pick-outcome') || 'resolved';
          this.statusPop.error = '';
          this.statusPop.missing = [];
          this.render();
          q('[data-st-reason-input]')?.focus();
        };
      });

      qa('[data-quick-reason]').forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          if (!this.statusPop) return;
          this.statusPop.reason = btn.getAttribute('data-quick-reason') || '';
          this.statusPop.error = '';
          this.statusPop.missing = [];
          this.render();
          const inp = q('[data-st-reason-input]');
          if (inp) {
            inp.focus();
            try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch {}
          }
        };
      });

      if (q('[data-st-reason-input]')) {
        q('[data-st-reason-input]').oninput = e => {
          if (this.statusPop) this.statusPop.reason = e.target.value;
        };
      }

      if (q('[data-cancel-status-pop]')) {
        q('[data-cancel-status-pop]').onclick = e => {
          e.stopPropagation();
          this.statusPop = null;
          this.render();
        };
      }

      if (q('[data-status-confirm-form]')) {
        q('[data-status-confirm-form]').onsubmit = async e => {
          e.preventDefault();
          e.stopPropagation();
          if (!this.statusPop || !this.activeItemId) return;
          const fd = new FormData(e.target);
          const reason = String(fd.get('reason') ?? this.statusPop.reason ?? '').trim();
          if (!reason) {
            this.statusPop.error = '请填写简明原因说明';
            this.render();
            q('[data-st-reason-input]')?.focus();
            return;
          }
          const {targetCol, outcome} = this.statusPop;
          try {
            this.busy = true;
            this.statusPop.error = '';
            this.statusPop.missing = [];
            this.render();
            if (targetCol === 'done') {
              const effOut = outcome || 'resolved';
              this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/close`, {
                method: 'POST',
                body: {outcome: effOut, reason, ...forms.closeFields?.(effOut)},
              });
            } else {
              this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {
                method: 'PATCH',
                body: {column: targetCol, transition_reason: reason},
              });
            }
            this.statusPop = null;
            this.error = '';
            this.refreshAll(true);
          } catch (err) {
            if (this.statusPop) {
              this.statusPop.reason = reason;
              this.statusPop.error = err.message;
              this.statusPop.missing = Array.isArray(err.details?.missing) ? err.details.missing : [];
            } else {
              this.error = err.message;
            }
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }

      if (q('[data-toggle-assignee-pop]')) {
        q('[data-toggle-assignee-pop]').onclick = e => {
          e.stopPropagation();
          this.statusPop = null;
          this.moreMenuOpen = false;
          this.assigneePopOpen = !this.assigneePopOpen;
          this.render();
          if (this.assigneePopOpen) q('[data-assignee-form] input')?.focus();
        };
      }

      qa('[data-pick-assignee]').forEach(btn => {
        btn.onclick = async e => {
          e.stopPropagation();
          const val = btn.getAttribute('data-pick-assignee') ?? '';
          try {
            this.busy = true;
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {
              method: 'PATCH',
              body: {assignee: val},
            });
            this.assigneePopOpen = false;
            this.error = '';
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      });

      if (q('[data-assignee-form]')) {
        q('[data-assignee-form]').onsubmit = async e => {
          e.preventDefault();
          e.stopPropagation();
          const fd = new FormData(e.target);
          const val = String(fd.get('assignee') || '').trim();
          try {
            this.busy = true;
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {
              method: 'PATCH',
              body: {assignee: val},
            });
            this.assigneePopOpen = false;
            this.error = '';
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }

      q('.kb-review-detail .kb-more-menu')?.addEventListener('click', event => {
        if (!event.target.closest('.kb-more-item')) return;
        this.moreMenuOpen = false;
      }, { capture: true });
      if (q('[data-toggle-more-menu]')) {
        q('[data-toggle-more-menu]').onclick = e => {
          e.stopPropagation();
          this.statusPop = null;
          this.assigneePopOpen = false;
          this.moreMenuOpen = !this.moreMenuOpen;
          this.render();
        };
      }
    }
  };
}
