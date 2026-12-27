/* dsh-prompt-manager browser half — sidebar panel + full main UI + composer preset bar. */
window.__ModuleLoader__.load({
  id: 'dsh-prompt-manager',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;
    const API = '/api/dsh-prompt-manager';
    const TITLE = '提示词与 SDK';
    const PANEL_ID = 'prompt-manager';
    const ASPECTS = [
      { key: 'description', label: '说明' },
      { key: 'parameters', label: '参数类型' },
      { key: 'output', label: '返回类型' },
    ];

    const clone = value => {
      try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
    };
    const num = value => Number(value || 0).toLocaleString('zh-CN');
    const timeText = time => {
      if (!time) return '—';
      try { return new Date(time).toLocaleString('zh-CN', { hour12: false }); } catch { return String(time); }
    };
    const modeText = mode => ({
      native: 'Native（非 PTC / 无 SDK）',
      ptc: 'PTC（run_code SDK）',
      complete: '完整提示词（complete）',
      unsupported: 'SDK 格式未识别',
    }[mode] ?? String(mode ?? '未知'));
    const sdkStatusText = status => ({
      ready: '可管理', unsupported: '格式未识别，已保持原样', native: 'Native 非 PTC 模式',
      empty: 'SDK 段为空', complete: '完整提示词模式', error: '变换异常，已回退原样',
    }[status] ?? String(status ?? '未知'));
    const presetSourceText = source => ({
      session: '会话覆盖', global: '全局默认', draft: '实时预览（草稿）',
    }[source] ?? '全局默认');
    const notifyState = () => {
      try { window.dispatchEvent(new CustomEvent('dpm-state-updated')); } catch {}
    };

    async function api(query, body, signal) {
      const qs = new URLSearchParams(query || {}).toString();
      const url = API + (qs ? `?${qs}` : '');
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
      let data;
      try { data = await response.json(); } catch { throw new Error(`HTTP ${response.status}`); }
      if (!response.ok) {
        const error = new Error(data.error || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return data;
    }

    function effective(preset, mode, name, aspect) {
      const defKey = mode === 'native' ? 'nativeDefault' : 'sdkDefault';
      const toolsKey = mode === 'native' ? 'nativeTools' : 'tools';
      const override = preset?.[toolsKey]?.[name]?.[aspect];
      const def = preset?.[defKey]?.[aspect];
      return override === undefined ? Boolean(def) : override;
    }

    const CSS = `
.dpm-app{box-sizing:border-box;height:100%;min-height:0;display:grid;grid-template-columns:250px minmax(0,1fr);background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-page,#fff));color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.5}
.dpm-app *{box-sizing:border-box}
.dpm-side{min-height:0;overflow:auto;border-right:.5px solid var(--dsw-alias-border-l2,#0002);padding:14px 12px 18px;display:flex;flex-direction:column;gap:10px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-page,#fafbfc))}
.dpm-side-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.dpm-side-head h2{margin:0;font-size:16px;font-weight:650}
.dpm-preset-list{display:flex;flex-direction:column;gap:6px}
.dpm-preset-item{border:.5px solid var(--dsw-alias-border-l2,#0003);border-radius:10px;padding:8px 10px;cursor:pointer;background:var(--dsw-alias-bg-module-platform,transparent);text-align:left;font:inherit;color:inherit}
.dpm-preset-item:hover{background:var(--dsw-alias-interactive-bg-hover,#0000000a)}
.dpm-preset-item.on{border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb) inset;background:color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb) 7%,transparent)}
.dpm-preset-name{display:flex;align-items:center;gap:6px;font-weight:600;min-width:0}
.dpm-preset-name span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dpm-side-sep{height:.5px;background:var(--dsw-alias-border-l2,#0002);margin:4px 0}
.dpm-main{min-height:0;display:flex;flex-direction:column;overflow:hidden}
.dpm-topbar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;border-bottom:.5px solid var(--dsw-alias-border-l2,#0002);flex-wrap:wrap}
.dpm-tabs{display:flex;gap:4px;padding:8px 16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,#0002);flex-wrap:wrap}
.dpm-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);padding:7px 12px;border-radius:8px 8px 0 0;cursor:pointer;font:inherit;border-bottom:2px solid transparent}
.dpm-tab:hover{background:var(--dsw-alias-interactive-bg-hover,#0000000a);color:var(--dsw-alias-label-primary,#1f2328)}
.dpm-tab.on{color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb);border-bottom-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb);font-weight:600}
.dpm-body{min-height:0;overflow:auto;padding:14px 16px 30px}
.dpm-card{border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,#0003));border-radius:12px;background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-module-platform,#fff));padding:12px 14px;margin:0 0 12px}
.dpm-card h3{margin:0 0 8px;font-size:14px;font-weight:650}
.dpm-card h4{margin:10px 0 4px;font-size:13px;font-weight:600}
.dpm-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0}
.dpm-spread{justify-content:space-between}
.dpm-muted{color:var(--dsw-alias-label-secondary,#57606a)}
.dpm-small{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dpm-tiny{font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dpm-btn{appearance:none;border:.5px solid var(--dsw-alias-border-l2,#0003);background:var(--dsw-alias-bg-module-platform,transparent);color:var(--dsw-alias-label-primary,inherit);border-radius:8px;padding:5px 10px;font:inherit;cursor:pointer;line-height:1.35}
.dpm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#0000000a)}
.dpm-btn:disabled{opacity:.45;cursor:default}
.dpm-btn.primary{background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb);border-color:transparent;color:#fff}
.dpm-btn.primary:hover:not(:disabled){filter:brightness(.96);background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb)}
.dpm-btn.danger{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dpm-input,.dpm-select,.dpm-textarea{font:inherit;color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-module-platform,transparent);border:.5px solid var(--dsw-alias-border-l2,#0003);border-radius:8px;padding:5px 8px;min-width:0}
.dpm-input:focus,.dpm-select:focus,.dpm-textarea:focus{outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb) 30%,transparent);outline-offset:0}
.dpm-textarea{width:100%;resize:vertical;font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px}
.dpm-badge{display:inline-block;border-radius:999px;padding:1px 7px;font-size:11px;line-height:1.6;border:.5px solid var(--dsw-alias-border-l2,#0003);color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap}
.dpm-badge.warn{color:var(--dsw-alias-state-warning-primary,#9a6700);border-color:currentColor}
.dpm-badge.danger{color:var(--dsw-alias-state-error-primary,#cf222e);border-color:currentColor}
.dpm-badge.ok{color:var(--dsw-alias-state-success-primary,#1a7f37);border-color:currentColor}
.dpm-badge.info{color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb);border-color:currentColor}
.dpm-banner{border-radius:8px;padding:8px 10px;margin:8px 0;border:.5px solid var(--dsw-alias-border-l2,#0003);background:var(--dsw-alias-bg-module-platform,#f6f8fa)}
.dpm-banner.warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#9a6700) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#9a6700) 8%,transparent)}
.dpm-banner.danger{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#cf222e) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#cf222e) 7%,transparent)}
.dpm-list{border:.5px solid var(--dsw-alias-border-l2,#0003);border-radius:8px;overflow:auto;max-height:58vh}
.dpm-item{border-bottom:.5px solid var(--dsw-alias-border-l2,#0002);padding:7px 9px}
.dpm-item:last-child{border-bottom:0}
.dpm-item.changed{box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb)}
.dpm-item.off{opacity:.66}
.dpm-pre{margin:6px 0;padding:8px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,#f6f8fa);color:var(--dsw-alias-label-primary,inherit);border:.5px solid var(--dsw-alias-border-l2,#0002);font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;max-height:340px;overflow:auto}
.dpm-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px}
.dpm-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:10px 0}
.dpm-stat{border:.5px solid var(--dsw-alias-border-l2,#0003);border-radius:10px;padding:10px 12px;background:var(--dsw-alias-bg-module-platform,#f6f8fa)}
.dpm-stat strong{display:block;font-size:20px;font-weight:600;margin-top:2px;line-height:1.25}
.dpm-group{border:.5px solid var(--dsw-alias-border-l2,#0003);border-radius:10px;padding:8px 10px;margin:8px 0;background:var(--dsw-alias-bg-module-platform,#fff)}
.dpm-tool{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-start;padding:6px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,#0002)}
.dpm-tool:last-child{border-bottom:0}
.dpm-tool-name{font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px;font-weight:600}
.dpm-check{display:inline-flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer}
.dpm-check input{accent-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#2563eb)}
.dpm-check input:disabled{cursor:not-allowed}
.dpm-status{min-height:18px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dpm-status.err{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dpm-status.ok{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.dpm-inline{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.dpm-truncate{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}
.dpm-newbox{border:.5px solid var(--dsw-alias-border-l2,#0003);border-radius:10px;padding:8px;background:var(--dsw-alias-bg-module-platform,#f6f8fa);display:flex;flex-direction:column;gap:6px}
.dpm-shellbar{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:6px 14px;border-top:.5px solid var(--dsw-alias-border-l2,#0002);background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-page,#fafbfc));font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dpm-footbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dpm-footbar select{font:inherit;color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-module-platform,transparent);border:.5px solid var(--dsw-alias-border-l2,#0003);border-radius:7px;padding:2px 6px;max-width:240px;min-width:0}
.dpm-footbar .dpm-foot-err{color:var(--dsw-alias-state-error-primary,#cf222e)}
`;

    function ensureStyle() {
      let style = document.getElementById('dsh-prompt-manager-style');
      if (!style) {
        style = document.createElement('style');
        style.id = 'dsh-prompt-manager-style';
        style.textContent = CSS;
        document.head.appendChild(style);
      }
      return style;
    }

    function SectionRow({ snapshot, section, kind, preset, onToggle, onEditText, busy }) {
      const [open, setOpen] = useState(false);
      const [detail, setDetail] = useState(null);
      const [loading, setLoading] = useState(false);
      const [error, setError] = useState('');
      const [editor, setEditor] = useState('');
      const off = useMemo(() => new Set(preset?.sectionsOff || []), [preset?.sectionsOff]);
      const isContext = kind === 'context';
      const locked = isContext || section.locked;
      const disabled = !locked && !isContext && off.has(section.id);
      const source = section.source || {};
      const edits = preset?.sectionEdits || {};
      const override = Object.prototype.hasOwnProperty.call(edits, section.id) ? edits[section.id] : undefined;
      const edited = override !== undefined;
      const canEdit = !isContext && !section.sdk && !section.isCustom && !section.locked && !section.retired && !section.complete;
      const toggle = useCallback(async () => {
        if (open && detail) { setOpen(false); return; }
        setOpen(true);
        if (detail) return;
        setLoading(true);
        setError('');
        try {
          const data = await api({
            view: snapshot.key,
            time: String(snapshot.time),
            part: 'section',
            id: section.id,
            kind: isContext ? 'context' : 'section',
          });
          setDetail(data);
        } catch (e) {
          setError(e.message);
        } finally {
          setLoading(false);
        }
      }, [open, detail, snapshot.key, snapshot.time, section.id, isContext]);
      useEffect(() => {
        if (!detail) return;
        setEditor(override !== undefined ? override : (detail.rawBefore || ''));
      }, [detail, override]);
      const sourceLabel = source.label
        || (isContext ? '来源未知' : '来源未知');
      const applyEdit = () => {
        if (!onEditText) return;
        const original = detail?.rawBefore || '';
        onEditText(section.id, editor === original ? undefined : editor);
      };
      return h('div', { className: `dpm-item${section.changed ? ' changed' : ''}${disabled ? ' off' : ''}` },
        h('div', { className: 'dpm-row dpm-spread' },
          h('div', { className: 'dpm-row', style: { margin: 0 } },
            !isContext && h('label', { className: 'dpm-check', title: locked ? section.lockReason : '启用/关闭此段' },
              h('input', {
                type: 'checkbox',
                checked: !disabled && !section.locked,
                disabled: locked || section.retired || section.complete,
                onChange: e => onToggle(section.id, e.target.checked),
                'aria-label': `段 ${section.id}`,
              })),
            h('strong', { style: { fontWeight: 600 } }, section.id),
            section.sdk && h('span', { className: 'dpm-badge info' }, 'SDK'),
            section.isCustom && h('span', { className: 'dpm-badge' }, '追加'),
            section.retired && h('span', { className: 'dpm-badge danger' }, '撤销通知'),
            section.complete && h('span', { className: 'dpm-badge warn' }, '完整提示词'),
            section.locked && h('span', { className: 'dpm-badge warn', title: section.lockReason }, '受保护'),
            disabled && h('span', { className: 'dpm-badge' }, '已关闭'),
            edited && h('span', { className: 'dpm-badge info' }, '已改写'),
            section.hasVariables && h('span', { className: 'dpm-badge' }, '含变量'),
          ),
          h('div', { className: 'dpm-row', style: { margin: 0 } },
            h('span', { className: 'dpm-small' }, `${num(section.afterChars)} 字符`),
            h('button', { type: 'button', className: 'dpm-btn', onClick: toggle, 'aria-expanded': open }, open ? '收起' : '查看/编辑'),
          ),
        ),
        h('div', { className: 'dpm-small' }, `来源：${sourceLabel}`),
        open && h('div', null,
          loading && h('div', { className: 'dpm-small' }, '读取中…'),
          error && h('div', { className: 'dpm-small', style: { color: 'var(--dsw-alias-state-error-primary, #cf222e)' } }, error),
          detail && h('div', null,
            h('div', { className: 'dpm-grid2' },
              h('div', null,
                h('div', { className: 'dpm-small' }, `调整前 · ${num(detail.beforeChars)} 字符`),
                h('pre', { className: 'dpm-pre' }, detail.renderedBefore || '（空）'),
              ),
              h('div', null,
                h('div', { className: 'dpm-small' }, `调整后 · ${num(detail.afterChars)} 字符`),
                h('pre', { className: 'dpm-pre' }, detail.renderedAfter || '（空）'),
              ),
            ),
            canEdit && h('div', { className: 'dpm-card', style: { marginTop: 8 } },
              h('div', { className: 'dpm-small' }, '编辑本段注入文本（写入当前预设）'),
              h('textarea', {
                className: 'dpm-textarea', rows: 6, value: editor,
                onChange: e => setEditor(e.target.value),
                'aria-label': `编辑段 ${section.id}`,
              }),
              h('div', { className: 'dpm-row' },
                h('button', { type: 'button', className: 'dpm-btn primary', onClick: applyEdit, disabled: busy || (editor === (detail.rawBefore || '') && !edited) }, '应用改写'),
                edited && h('button', { type: 'button', className: 'dpm-btn', disabled: busy, onClick: () => { onEditText(section.id, undefined); setEditor(detail.rawBefore || ''); } }, '移除改写'),
                h('span', { className: 'dpm-tiny' }, `${num(editor.length)} 字符`),
              ),
            ),
            !canEdit && h('div', { className: 'dpm-tiny', style: { marginTop: 6 } },
              section.sdk ? 'SDK 段在“SDK 声明”页管理。'
                : section.isCustom ? '追加内容在“追加提示词”页管理。'
                  : section.locked ? '受保护段不可编辑。' : ''),
          ),
        ),
      );
    }

    function PromptTab({ snapshot, preset, setPresetPatch, onEditText, busy, inspectAssembly }) {
      const [query, setQuery] = useState('');
      const [groupFilter, setGroupFilter] = useState('');
      const [onlyChanged, setOnlyChanged] = useState(false);
      const [showPrompt, setShowPrompt] = useState(false);
      const [promptData, setPromptData] = useState(null);
      const [promptError, setPromptError] = useState('');
      const [promptLoading, setPromptLoading] = useState(false);
      const snapshotKey = snapshot ? `${snapshot.key}:${snapshot.time}` : '';
      useEffect(() => {
        setPromptData(null);
        setPromptError('');
      }, [snapshotKey]);
      const loadPrompt = useCallback(async () => {
        if (!snapshot) return;
        if (showPrompt) { setShowPrompt(false); return; }
        setShowPrompt(true);
        if (promptData) return;
        setPromptLoading(true);
        setPromptError('');
        try {
          const [before, after] = await Promise.all([
            api({ view: snapshot.key, time: String(snapshot.time), part: 'prompt', which: 'before' }),
            api({ view: snapshot.key, time: String(snapshot.time), part: 'prompt', which: 'after' }),
          ]);
          setPromptData({ before, after });
        } catch (e) {
          setPromptError(e.message);
        } finally {
          setPromptLoading(false);
        }
      }, [snapshot, showPrompt, promptData]);
      if (!snapshot) {
        return h('div', { className: 'dpm-card' },
          h('p', { className: 'dpm-muted' }, '正在读取实时组装…'),
          h('button', { type: 'button', className: 'dpm-btn primary', onClick: () => inspectAssembly(preset), disabled: busy || !preset }, '实时组装'));
      }
      const allSections = snapshot.sections || [];
      const q = query.trim().toLowerCase();
      const groupTotals = new Map();
      for (const section of allSections) {
        const key = section.source?.group || '未归属段';
        if (!groupTotals.has(key)) groupTotals.set(key, { count: 0, editable: 0 });
        const item = groupTotals.get(key);
        item.count++;
        if (!section.locked && !section.sdk && !section.complete && !section.retired) item.editable++;
      }
      const sections = allSections.filter(section => {
        if (onlyChanged && !section.changed && !section.disabledByPreset) return false;
        if (groupFilter && (section.source?.group || '未归属段') !== groupFilter) return false;
        if (!q) return true;
        return `${section.id} ${section.source?.label || ''} ${section.source?.group || ''}`.toLowerCase().includes(q);
      });
      const sectionGroups = new Map();
      for (const section of sections) {
        const key = section.source?.group || '未归属段';
        if (!sectionGroups.has(key)) sectionGroups.set(key, []);
        sectionGroups.get(key).push(section);
      }
      const setSectionsGroup = (groupName, enabled) => {
        if (!preset) return;
        const off = new Set(preset.sectionsOff || []);
        for (const section of allSections) {
          if ((section.source?.group || '未归属段') !== groupName) continue;
          if (section.locked || section.sdk || section.complete || section.retired) continue;
          if (enabled) off.delete(section.id);
          else off.add(section.id);
        }
        setPresetPatch({ sectionsOff: [...off].sort() });
      };
      const toggleSection = (name, checked) => {
        if (!preset) return;
        const off = new Set(preset.sectionsOff || []);
        if (checked) off.delete(name);
        else off.add(name);
        setPresetPatch({ sectionsOff: [...off].sort() });
      };
      const contexts = snapshot.contexts || [];
      return h('div', null,
        h('div', { className: 'dpm-card' },
          h('div', { className: 'dpm-row dpm-spread' },
            h('div', { className: 'dpm-small' }, `实时组装 · ${timeText(snapshot.time)}`),
            h('div', { className: 'dpm-row', style: { margin: 0 } },
              h('span', { className: 'dpm-badge' }, modeText(snapshot.mode)),
              h('span', { className: 'dpm-badge' }, presetSourceText(snapshot.presetSource)),
              h('button', { type: 'button', className: 'dpm-btn', onClick: () => inspectAssembly(preset), disabled: busy || !preset }, '刷新实时预览'),
              h('button', { type: 'button', className: 'dpm-btn', onClick: loadPrompt, disabled: promptLoading }, showPrompt ? '收起完整提示词' : '查看完整提示词'),
            ),
          ),
          h('div', { className: 'dpm-stats' },
            h('div', { className: 'dpm-stat' },
              h('div', { className: 'dpm-tiny' }, '系统提示词总字符'),
              h('strong', null, num(snapshot.totals?.afterChars))),
            h('div', { className: 'dpm-stat' },
              h('div', { className: 'dpm-tiny' }, 'SDK 总字符'),
              h('strong', null, num(snapshot.sdk?.afterChars))),
          ),
          showPrompt && h('div', null,
            promptLoading && h('div', { className: 'dpm-small' }, '读取中…'),
            promptError && h('div', { className: 'dpm-banner danger' }, promptError),
            promptData && h('div', { className: 'dpm-grid2' },
              h('div', null,
                h('div', { className: 'dpm-small' }, `当前 · ${num(promptData.after.chars)} 字符`),
                h('pre', { className: 'dpm-pre' }, promptData.after.text || '（空）')),
              h('div', null,
                h('div', { className: 'dpm-small' }, `原生 · ${num(promptData.before.chars)} 字符`),
                h('pre', { className: 'dpm-pre' }, promptData.before.text || '（空）')),
            ),
          ),
        ),
        h('div', { className: 'dpm-card' },
          h('h3', null, '系统提示词段落'),
          h('div', { className: 'dpm-row' },
            h('input', { className: 'dpm-input', placeholder: '搜索段名或来源', value: query, onChange: e => setQuery(e.target.value), style: { flex: '1 1 180px' } }),
            h('select', { className: 'dpm-select', value: groupFilter, onChange: e => setGroupFilter(e.target.value), 'aria-label': '按来源分组筛选' },
              h('option', { value: '' }, `全部分组（${allSections.length}）`),
              ...[...groupTotals.entries()].map(([group, info]) => h('option', { key: group, value: group }, `${group}（${info.count}）`))),
            h('label', { className: 'dpm-check' }, h('input', { type: 'checkbox', checked: onlyChanged, onChange: e => setOnlyChanged(e.target.checked) }), '仅显示变化/关闭'),
            h('span', { className: 'dpm-small' }, `${sections.length} 段`),
          ),
          [...sectionGroups.entries()].map(([groupName, items]) => {
            const info = groupTotals.get(groupName) || { count: items.length, editable: 0 };
            return h('div', { key: `group:${groupName}`, className: 'dpm-group' },
              h('div', { className: 'dpm-row dpm-spread' },
                h('div', { className: 'dpm-row', style: { margin: 0 } },
                  h('strong', null, groupName),
                  h('span', { className: 'dpm-small' }, `${items.length}/${info.count} 段`),
                ),
                h('div', { className: 'dpm-row', style: { margin: 0 } },
                  h('button', { type: 'button', className: 'dpm-btn', onClick: () => setSectionsGroup(groupName, true), disabled: busy || info.editable === 0 }, '启用本组'),
                  h('button', { type: 'button', className: 'dpm-btn', onClick: () => setSectionsGroup(groupName, false), disabled: busy || info.editable === 0 }, '禁用本组'),
                ),
              ),
              items.map(section => h(SectionRow, {
                key: `section:${section.id}`, snapshot, section, kind: 'section', preset,
                onToggle: toggleSection, onEditText, busy,
              })),
            );
          }),
        ),
        contexts.length > 0 && h('div', { className: 'dpm-card' },
          h('h3', null, '运行时上下文（只读）'),
          contexts.map(context => h(SectionRow, {
            key: `context:${context.id}`, snapshot,
            section: { ...context, changed: false },
            kind: 'context', preset, onToggle: () => {}, busy,
          }))),
      );
    }

    function SdkTab({ snapshot, preset, setPresetPatch, busy, inspectAssembly, mode }) {
      const [query, setQuery] = useState('');
      const [groupFilter, setGroupFilter] = useState('');
      if (!snapshot) {
        return h('div', { className: 'dpm-card' },
          h('p', { className: 'dpm-muted' }, '正在读取实时组装…'),
          h('button', { type: 'button', className: 'dpm-btn primary', onClick: () => inspectAssembly(preset), disabled: busy || !preset }, '实时组装'));
      }
      const status = snapshot.sdkStatus;
      const isNative = mode === 'native';
      const defKey = isNative ? 'nativeDefault' : 'sdkDefault';
      const toolsKey = isNative ? 'nativeTools' : 'tools';
      const aspects = isNative ? ASPECTS.filter(a => a.key !== 'output') : ASPECTS;
      const eff = (name, aspect) => {
        const override = preset?.[toolsKey]?.[name]?.[aspect];
        const def = preset?.[defKey]?.[aspect];
        return override === undefined ? Boolean(def) : override;
      };
      const tools = snapshot.tools || [];
      const toolChars = isNative
        ? tools.reduce((sum, tool) => sum + (tool.totalChars || 0), 0)
        : (snapshot.sdk?.afterChars || 0);
      const allGroups = new Map();
      for (const tool of tools) allGroups.set(tool.group, (allGroups.get(tool.group) || 0) + 1);
      const groups = new Map();
      const q = query.trim().toLowerCase();
      for (const tool of [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        if (groupFilter && tool.group !== groupFilter) continue;
        if (q && !`${tool.name} ${tool.group} ${tool.sourceLabel || ''} ${tool.description || ''}`.toLowerCase().includes(q)) continue;
        if (!groups.has(tool.group)) groups.set(tool.group, []);
        groups.get(tool.group).push(tool);
      }
      const updatePreset = patch => setPresetPatch(patch);
      const def = preset?.[defKey] || {};
      const setAspect = (name, aspect, value) => {
        const nextTools = { ...(preset?.[toolsKey] || {}) };
        const entry = { ...(nextTools[name] || {}) };
        if (value === Boolean(def[aspect])) delete entry[aspect];
        else entry[aspect] = value;
        if (Object.keys(entry).length > 0) nextTools[name] = entry;
        else delete nextTools[name];
        updatePreset({ [toolsKey]: nextTools });
      };
      const setGroup = (groupTools, value) => {
        const nextTools = { ...(preset?.[toolsKey] || {}) };
        for (const tool of groupTools) {
          const entry = { ...(nextTools[tool.name] || {}) };
          for (const aspect of aspects) {
            if (value === Boolean(def[aspect.key])) delete entry[aspect.key];
            else entry[aspect.key] = value;
          }
          if (Object.keys(entry).length > 0) nextTools[tool.name] = entry;
          else delete nextTools[tool.name];
        }
        updatePreset({ [toolsKey]: nextTools });
      };
      const invertKnown = () => {
        const nextTools = { ...(preset?.[toolsKey] || {}) };
        for (const tool of tools) {
          const entry = { ...(nextTools[tool.name] || {}) };
          for (const aspect of aspects) {
            const next = !eff(tool.name, aspect.key);
            if (next === Boolean(def[aspect.key])) delete entry[aspect.key];
            else entry[aspect.key] = next;
          }
          if (Object.keys(entry).length > 0) nextTools[tool.name] = entry;
          else delete nextTools[tool.name];
        }
        updatePreset({ [toolsKey]: nextTools });
      };
      const all = value => updatePreset({
        [defKey]: { description: value, parameters: value, output: isNative ? true : value },
        [toolsKey]: {},
      });
      return h('div', null,
        h('div', { className: 'dpm-card' },
          h('div', { className: 'dpm-row dpm-spread' },
            h('div', { className: 'dpm-row', style: { margin: 0 } },
              h('span', { className: `dpm-badge ${status === 'ready' ? 'ok' : status === 'unsupported' || status === 'error' ? 'warn' : ''}` }, sdkStatusText(status)),
              h('span', { className: 'dpm-badge' }, modeText(snapshot.mode)),
            ),
            h('button', { type: 'button', className: 'dpm-btn', onClick: () => inspectAssembly(preset), disabled: busy || !preset }, '刷新实时预览'),
          ),
          snapshot.sdkReason && status !== 'ready' && status !== 'native' && h('div', { className: 'dpm-small', style: { marginTop: 4, marginBottom: 6 } }, snapshot.sdkReason),
          (status === 'ready' || isNative) && h('div', { className: 'dpm-stats' },
            h('div', { className: 'dpm-stat' },
              h('div', { className: 'dpm-tiny' }, isNative ? '工具声明总字符' : 'SDK 总字符'),
              h('strong', null, num(toolChars))),
            h('div', { className: 'dpm-stat' },
              h('div', { className: 'dpm-tiny' }, '绑定工具数'),
              h('strong', null, String(snapshot.sdk.toolCount || tools.length))),
          ),
          h('div', { className: 'dpm-banner warn' },
            h('strong', null, '隐藏说明 ≠ 禁用工具。'),
            ' 只控制写入系统提示词的 SDK 声明，不卸载工具、不改权限/安全规则。'),
        ),
        (status === 'ready' || isNative) && h('div', { className: 'dpm-card' },
          h('div', { className: 'dpm-row dpm-spread' },
            h('div', { className: 'dpm-row', style: { margin: 0 } },
              h('label', { className: 'dpm-check' }, '新工具默认：'),
              ...aspects.map(aspect => h('label', { key: aspect.key, className: 'dpm-check' },
                h('input', {
                  type: 'checkbox', checked: Boolean(def[aspect.key]),
                  onChange: e => updatePreset({ [defKey]: { ...(preset?.[defKey] || {}), [aspect.key]: e.target.checked } }),
                }), aspect.label)),
            ),
            h('div', { className: 'dpm-row', style: { margin: 0 } },
              h('button', { type: 'button', className: 'dpm-btn', onClick: () => all(true), disabled: busy }, '全选'),
              h('button', { type: 'button', className: 'dpm-btn', onClick: () => all(false), disabled: busy }, '全不选'),
              h('button', { type: 'button', className: 'dpm-btn', onClick: invertKnown, disabled: busy || tools.length === 0 }, '反选已知'),
            ),
          ),
          h('div', { className: 'dpm-row' },
            h('input', { className: 'dpm-input', placeholder: '搜索工具名、来源分组或说明', value: query, onChange: e => setQuery(e.target.value), style: { flex: '1 1 220px' } }),
            h('select', { className: 'dpm-select', value: groupFilter, onChange: e => setGroupFilter(e.target.value), 'aria-label': '按来源分组筛选' },
              h('option', { value: '' }, `全部分组（${tools.length}）`),
              ...[...allGroups.entries()].map(([group, count]) => h('option', { key: group, value: group }, `${group}（${count}）`))),
          ),
          groups.size === 0
            ? h('div', { className: 'dpm-banner' }, '没有匹配当前搜索的工具。')
            : [...groups.entries()].map(([groupName, items]) => {
              const visibleCount = items.filter(tool => aspects.some(aspect => eff(tool.name, aspect.key))).length;
              return h('div', { key: groupName, className: 'dpm-group' },
                h('div', { className: 'dpm-row dpm-spread' },
                  h('div', { className: 'dpm-row', style: { margin: 0 } },
                    h('strong', null, groupName),
                    h('span', { className: 'dpm-small' }, `${visibleCount}/${items.length} 个工具可见`),
                  ),
                  h('div', { className: 'dpm-row', style: { margin: 0 } },
                    h('button', { type: 'button', className: 'dpm-btn', onClick: () => setGroup(items, true), disabled: busy }, '启用本组'),
                    h('button', { type: 'button', className: 'dpm-btn', onClick: () => setGroup(items, false), disabled: busy }, '禁用本组'),
                  ),
                ),
                items.map(tool => {
                  const selected = {
                    description: eff(tool.name, 'description'),
                    parameters: eff(tool.name, 'parameters'),
                    output: isNative ? true : eff(tool.name, 'output'),
                  };
                  const hidden = isNative
                    ? !selected.description && !selected.parameters
                    : !selected.description && !selected.parameters && !selected.output;
                  return h('div', { key: tool.name, className: 'dpm-tool' },
                    h('div', { style: { flex: '1 1 260px', minWidth: 0 } },
                      h('div', { className: 'dpm-row', style: { margin: 0 } },
                        h('span', { className: 'dpm-tool-name' }, tool.name),
                        hidden && h('span', { className: 'dpm-badge warn' }, '声明已隐藏'),
                      ),
                      h('div', { className: 'dpm-small' }, `本工具声明 ${num(tool.totalChars)} 字符`),
                      tool.description && h('details', null,
                        h('summary', { className: 'dpm-tiny' }, '查看工具说明'),
                        h('pre', { className: 'dpm-pre', style: { maxHeight: 160 } }, tool.description + (tool.descriptionTruncated ? '…' : ''))),
                    ),
                    h('div', { className: 'dpm-row', style: { margin: 0, flex: '0 0 auto' } },
                      aspects.map(aspect => h('label', { key: aspect.key, className: 'dpm-check', title: `${aspect.label}：${selected[aspect.key] ? '注入' : '隐藏'}` },
                        h('input', {
                          type: 'checkbox',
                          checked: selected[aspect.key],
                          onChange: e => setAspect(tool.name, aspect.key, e.target.checked),
                          'aria-label': `${tool.name} ${aspect.label}`,
                        }), aspect.label)),
                    ),
                  );
                }),
              );
            }),
        ),
      );
    }

    function ExtrasTab({ preset, setPresetPatch }) {
      return h('div', { className: 'dpm-card' },
        h('h3', null, '追加系统提示词'),
        h('textarea', {
          className: 'dpm-textarea', rows: 10, maxLength: 24000, value: preset.prompt || '',
          placeholder: '可留空；原样追加到系统提示词末尾',
          onChange: e => setPresetPatch({ prompt: e.target.value }),
          'aria-label': '追加系统提示词',
        }),
        h('div', { className: 'dpm-tiny' }, `${num((preset.prompt || '').length)} / 24,000 字符`),
      );
    }

    function useActiveSessionId() {
      const read = () => {
        const nodes = [...document.querySelectorAll('[data-conversation-session]')];
        const visible = nodes.find(node => {
          const rect = node.getBoundingClientRect?.();
          return rect && rect.width > 0 && rect.height > 0;
        });
        return (visible || nodes[0])?.getAttribute('data-conversation-session') || '';
      };
      const [id, setId] = useState(read);
      useEffect(() => {
        const update = () => setId(prev => {
          const next = read();
          return next === prev ? prev : next;
        });
        const observer = new MutationObserver(update);
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-conversation-session'] });
        const timer = setInterval(update, 1200);
        update();
        return () => { observer.disconnect(); clearInterval(timer); };
      }, []);
      return id;
    }

    function ComposerPresetBar({ sessionId }) {
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const load = useCallback(async () => {
        try {
          const result = await api({});
          setData(result);
          setError('');
        } catch (e) {
          setError(e.message);
        }
      }, []);
      useEffect(() => {
        load();
        const onUpdate = () => load();
        window.addEventListener('dpm-state-updated', onUpdate);
        window.addEventListener('focus', onUpdate);
        return () => {
          window.removeEventListener('dpm-state-updated', onUpdate);
          window.removeEventListener('focus', onUpdate);
        };
      }, [load]);
      if (!sessionId) return null;
      const state = data?.state;
      const presets = state?.presets || [];
      const key = `session:${sessionId}`;
      const override = state?.sessionOverrides?.[key] || '';
      const globalPreset = presets.find(p => p.id === state?.activePreset) || presets[0];
      const change = async event => {
        const value = event.target.value;
        setBusy(true); setError('');
        try {
          const fresh = await api({});
          const next = clone(fresh.state);
          if (!next.sessionOverrides) next.sessionOverrides = {};
          if (value) next.sessionOverrides[key] = value;
          else delete next.sessionOverrides[key];
          const saved = await api({}, { expectedRevision: fresh.state.revision, state: next });
          setData({ ...fresh, state: saved.state, warning: saved.warning });
          notifyState();
        } catch (e) {
          setError(e.message);
          await load();
        } finally { setBusy(false); }
      };
      return h('div', { className: 'dpm-shellbar', title: override ? '当前会话使用指定预设' : '当前会话跟随全局默认预设' },
        h('span', null, '提示词预设'),
        h('select', { value: override, onChange: change, disabled: busy || !state, 'aria-label': '当前会话提示词预设' },
          h('option', { value: '' }, `跟随全局（${globalPreset?.name || '原版'}）`),
          presets.map(p => h('option', { key: p.id, value: p.id }, p.name))),
        error && h('span', { className: 'dpm-foot-err' }, error),
      );
    }

    function ShellPresetBar() {
      const sessionId = useActiveSessionId();
      if (!sessionId) return null;
      return h('div', { className: 'dpm-footbar' }, h(ComposerPresetBar, { sessionId }));
    }

    function PanelIcon({ size = 18 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': 'true' },
        h('path', { d: 'M4 6h16M4 12h10M4 18h7', strokeLinecap: 'round' }),
        h('circle', { cx: 18, cy: 15, r: 3 }),
      );
    }

    function presetSummary(p) {
      const summarize = (defKey, toolsKey) => {
        const def = p[defKey] || {};
        const tools = Object.keys(p[toolsKey] || {}).length;
        const allOn = def.description && def.parameters && def.output && tools === 0;
        const allOff = !def.description && !def.parameters && !def.output;
        return allOn ? '全开' : allOff ? (tools > 0 ? `仅开 ${tools} 工具` : '全隐藏') : '自定义';
      };
      const parts = [`PTC ${summarize('sdkDefault', 'tools')}`, `Native ${summarize('nativeDefault', 'nativeTools')}`];
      const edits = Object.keys(p.sectionEdits || {}).length;
      const off = (p.sectionsOff || []).length;
      if (edits > 0) parts.push(`${edits} 改写`);
      if (off > 0) parts.push(`${off} 段落关闭`);
      if (p.prompt) parts.push('有追加');
      return parts.join(' · ');
    }

    function Page() {
      const [server, setServer] = useState(null);
      const [saved, setSaved] = useState(null);
      const [draft, setDraft] = useState(null);
      const [editId, setEditId] = useState('original');
      const [snapshot, setSnapshot] = useState(null);
      const [mode, setMode] = useState('ptc');
      const modeRef = useRef('ptc');
      const [tab, setTab] = useState('prompt');
      const [busy, setBusy] = useState(false);
      const [status, setStatus] = useState('');
      const [error, setError] = useState('');
      const [newOpen, setNewOpen] = useState(false);
      const [newName, setNewName] = useState('');
      const [newBase, setNewBase] = useState('original');
      const [importError, setImportError] = useState('');
      const alive = useRef(true);
      const abortRef = useRef(null);
      const inspectSeq = useRef(0);
      const fileRef = useRef(null);
      const preset = draft?.presets?.find(p => p.id === editId) || draft?.presets?.[0] || null;

      const loadInitial = useCallback(async () => {
        const controller = new AbortController();
        abortRef.current = controller;
        setBusy(true);
        setError('');
        try {
          const data = await api({}, undefined, controller.signal);
          if (!alive.current || controller.signal.aborted) return;
          setServer(data);
          setSaved(data.state);
          setDraft(clone(data.state));
          setEditId(prev => data.state.presets.some(p => p.id === prev) ? prev : data.state.activePreset);
          setSnapshot(null);
        } catch (e) {
          if (e.name !== 'AbortError') setError(e.message);
        } finally {
          if (alive.current) setBusy(false);
        }
      }, []);

      const inspectAssembly = useCallback(async (presetArg, options = {}) => {
        const target = presetArg || null;
        const seq = ++inspectSeq.current;
        if (!options.silent) { setBusy(true); setError(''); }
        try {
          const targetMode = options.mode || modeRef.current;
          const body = { action: 'inspect', mode: targetMode };
          if (target) body.preset = target;
          const data = await api({}, body);
          if (!alive.current || seq !== inspectSeq.current) return;
          if (!data.ok) {
            if (!options.silent) setError(data.reason || '实时组装失败。');
            return;
          }
          if (data.mode && data.mode !== modeRef.current) {
            modeRef.current = data.mode;
            setMode(data.mode);
          }
          setServer(prev => ({ ...(prev || {}), views: data.views || prev?.views || [] }));
          setSnapshot(data.snapshot || null);
          if (!options.silent) setStatus('已刷新实时组装');
        } catch (e) {
          if (!options.silent) setError(e.message);
        } finally {
          if (!options.silent && alive.current) setBusy(false);
        }
      }, []);

      useEffect(() => {
        alive.current = true;
        loadInitial().then(() => {});
        return () => { alive.current = false; abortRef.current?.abort(); };
      }, [loadInitial]);

      // Always auto-load live assembly once the initial data is known.
      useEffect(() => {
        if (!saved || snapshot) return;
        inspectAssembly(null);
      }, [saved, snapshot, inspectAssembly]);

      const setPresetPatch = useCallback(patch => {
        setDraft(current => {
          if (!current) return current;
          const id = current.presets.some(p => p.id === editId) ? editId : current.presets[0]?.id;
          return { ...current, presets: current.presets.map(p => p.id === id ? { ...p, ...patch } : p) };
        });
      }, [editId]);

      const setSectionEdit = useCallback((name, value) => {
        if (!preset) return;
        const next = { ...(preset.sectionEdits || {}) };
        if (value === undefined) delete next[name];
        else next[name] = value;
        setPresetPatch({ sectionEdits: next });
      }, [preset, setPresetPatch]);

      const switchMode = useCallback(nextMode => {
        if (nextMode === modeRef.current) return;
        modeRef.current = nextMode;
        setMode(nextMode);
        inspectAssembly(preset, { mode: nextMode });
      }, [preset, inspectAssembly]);

      const presetKey = JSON.stringify(preset);
      useEffect(() => {
        if (!preset) return;
        const timer = setTimeout(() => { inspectAssembly(preset, { silent: true, mode: modeRef.current }); }, 300);
        return () => clearTimeout(timer);
      }, [presetKey, inspectAssembly]);

      const save = useCallback(async () => {
        if (!draft || !saved) return;
        setBusy(true); setStatus(''); setError('');
        try {
          const data = await api({}, { expectedRevision: saved.revision, state: draft });
          if (!alive.current) return;
          setSaved(data.state);
          setDraft(clone(data.state));
          setServer(prev => ({ ...(prev || {}), state: data.state, warning: data.warning }));
          setStatus('已保存');
          notifyState();
        } catch (e) {
          setError(e.message);
          if (e.status === 409) setStatus('配置已在别处更新，请刷新后再编辑。');
        } finally { if (alive.current) setBusy(false); }
      }, [draft, saved]);

      const resetAll = useCallback(async () => {
        if (!saved) return;
        setBusy(true); setStatus(''); setError('');
        try {
          const data = await api({}, { action: 'reset', expectedRevision: saved.revision });
          if (!alive.current) return;
          setSaved(data.state);
          setDraft(clone(data.state));
          setEditId(data.state.activePreset);
          setServer(prev => ({ ...(prev || {}), state: data.state, warning: data.warning }));
          setStatus('已恢复原生');
          notifyState();
        } catch (e) { setError(e.message); } finally { if (alive.current) setBusy(false); }
      }, [saved]);

      const importFile = async event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file || !saved) return;
        setBusy(true); setError(''); setImportError('');
        try {
          const text = await file.text();
          const data = await api({}, { action: 'import', expectedRevision: saved.revision, json: text });
          if (!alive.current) return;
          setSaved(data.state);
          setDraft(clone(data.state));
          setEditId(data.state.activePreset);
          setServer(prev => ({ ...(prev || {}), state: data.state, warning: data.warning }));
          setStatus('已导入');
          notifyState();
        } catch (e) { setImportError(e.message); } finally { if (alive.current) setBusy(false); }
      };

      const exportJson = () => {
        try {
          const blob = new Blob([`${JSON.stringify(draft, null, 2)}\n`], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = 'dsh-prompt-manager-presets.json';
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setStatus('已导出当前草稿');
        } catch (e) { setError(e.message); }
      };

      const addInherited = () => {
        if (!draft) return;
        const base = draft.presets.find(p => p.id === newBase) || preset;
        if (!base) return;
        let name = newName.trim();
        if (!name) name = `${base.name} 副本`;
        let unique = name;
        let i = 2;
        while (draft.presets.some(p => p.name.toLowerCase() === unique.toLowerCase())) unique = `${name} ${i++}`;
        const id = `preset-${(globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, 36)}`;
        const next = {
          id, name: unique,
          sdkDefault: clone(base.sdkDefault),
          tools: clone(base.tools || {}),
          nativeDefault: clone(base.nativeDefault || base.sdkDefault),
          nativeTools: clone(base.nativeTools || base.tools || {}),
          sectionsOff: [...(base.sectionsOff || [])],
          sectionEdits: clone(base.sectionEdits || {}),
          prompt: base.prompt || '',
        };
        setDraft({ ...draft, presets: [...draft.presets, next] });
        setEditId(id);
        setNewOpen(false);
        setNewName('');
        setStatus(`已从“${base.name}”继承创建“${unique}”（未保存）`);
      };

      const removePreset = () => {
        if (!draft || !preset || preset.id === 'original') return;
        const nextPresets = draft.presets.filter(p => p.id !== preset.id);
        const nextOverrides = {};
        for (const [key, value] of Object.entries(draft.sessionOverrides || {})) {
          if (value !== preset.id) nextOverrides[key] = value;
        }
        setDraft({
          ...draft,
          presets: nextPresets,
          activePreset: draft.activePreset === preset.id ? 'original' : draft.activePreset,
          sessionOverrides: nextOverrides,
        });
        setEditId('original');
      };

      const resetPreset = () => {
        setPresetPatch({
          sdkDefault: { description: true, parameters: true, output: true },
          tools: {},
          nativeDefault: { description: true, parameters: true, output: true },
          nativeTools: {},
          sectionsOff: [],
          sectionEdits: {},
          prompt: '',
        });
      };

      if (!draft || !saved || !preset) {
        return h('section', { className: 'dpm-app' },
          h('div', { style: { padding: 20 } }, error ? `读取配置失败：${error}` : '正在读取配置…'));
      }
      const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
      const warning = server?.warning || '';
      const presets = draft.presets;

      return h('section', { className: 'dpm-app' },
        h('aside', { className: 'dpm-side' },
          h('div', { className: 'dpm-side-head' },
            h('h2', null, TITLE),
            h('span', { className: 'dpm-badge' }, `${presets.length} 个预设`),
          ),
          h('div', { className: 'dpm-preset-list' },
            presets.map(p => h('button', {
              key: p.id, type: 'button',
              className: `dpm-preset-item${p.id === preset.id ? ' on' : ''}`,
              onClick: () => setEditId(p.id),
            },
            h('div', { className: 'dpm-preset-name' },
              h('span', { title: p.name }, p.name),
              p.id === draft.activePreset && h('span', { className: 'dpm-badge info' }, '全局'),
            ),
            h('div', { className: 'dpm-tiny' }, presetSummary(p)))),
          ),
          h('div', { className: 'dpm-row' },
            h('button', { type: 'button', className: 'dpm-btn', onClick: () => { setNewBase(preset.id); setNewName(''); setNewOpen(v => !v); } }, '继承新建'),
            h('button', { type: 'button', className: 'dpm-btn danger', onClick: removePreset, disabled: preset.id === 'original' }, '删除'),
          ),
          newOpen && h('div', { className: 'dpm-newbox' },
            h('input', { className: 'dpm-input', placeholder: '新预设名称', value: newName, onChange: e => setNewName(e.target.value), 'aria-label': '新预设名称' }),
            h('select', { className: 'dpm-select', value: newBase, onChange: e => setNewBase(e.target.value), 'aria-label': '继承来源预设' },
              presets.map(p => h('option', { key: p.id, value: p.id }, `继承自：${p.name}`))),
            h('div', { className: 'dpm-row', style: { margin: 0 } },
              h('button', { type: 'button', className: 'dpm-btn primary', onClick: addInherited }, '创建'),
              h('button', { type: 'button', className: 'dpm-btn', onClick: () => setNewOpen(false) }, '取消'),
            ),
          ),
          h('div', { className: 'dpm-side-sep' }),
          h('label', { className: 'dpm-small' }, '预设名称'),
          h('input', { className: 'dpm-input', value: preset.name, maxLength: 80, onChange: e => setPresetPatch({ name: e.target.value }), 'aria-label': '预设名称' }),
          h('div', { className: 'dpm-row' },
            h('button', { type: 'button', className: 'dpm-btn', onClick: () => setDraft({ ...draft, activePreset: preset.id }), disabled: draft.activePreset === preset.id }, draft.activePreset === preset.id ? '已是全局默认' : '设为全局默认'),
            h('button', { type: 'button', className: 'dpm-btn', onClick: resetPreset }, '重置为原生'),
          ),
          h('div', { className: 'dpm-side-sep' }),
          h('div', { className: 'dpm-row' },
            h('button', { type: 'button', className: 'dpm-btn primary', onClick: save, disabled: busy || !dirty || !!warning }, '保存更改'),
            dirty && h('button', { type: 'button', className: 'dpm-btn', onClick: () => { setDraft(clone(saved)); setEditId(saved.activePreset); setStatus('已放弃修改'); } }, '放弃'),
          ),
          h('div', { className: `dpm-status${status.startsWith('错误') ? ' err' : dirty ? '' : ' ok'}` }, dirty ? '有未保存更改' : status || '已保存'),
          h('div', { className: 'dpm-side-sep' }),
          h('div', { className: 'dpm-row' },
            h('button', { type: 'button', className: 'dpm-btn', onClick: () => fileRef.current?.click(), disabled: busy || !!warning }, '导入'),
            h('input', { ref: fileRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: importFile }),
            h('button', { type: 'button', className: 'dpm-btn', onClick: exportJson, disabled: busy }, '导出'),
          ),
          h('button', { type: 'button', className: 'dpm-btn danger', onClick: resetAll, disabled: busy || !!warning }, '恢复原生行为'),
          importError && h('div', { className: 'dpm-banner danger' }, importError),
          error && h('div', { className: 'dpm-banner danger' }, error),
          warning && h('div', { className: 'dpm-banner danger' }, warning),
        ),
        h('main', { className: 'dpm-main' },
          h('div', { className: 'dpm-topbar' },
            h('div', { className: 'dpm-row', style: { margin: 0 } },
              h('strong', null, preset.name),
              h('span', { className: 'dpm-badge' }, preset.id === 'original' ? '原版' : '自定义'),
              snapshot && h('span', { className: 'dpm-badge' }, modeText(snapshot.mode)),
            ),
            h('div', { className: 'dpm-row', style: { margin: 0 } },
              h('button', { type: 'button', className: `dpm-btn${mode === 'native' ? ' primary' : ''}`, onClick: () => switchMode('native') }, '非 PTC'),
              h('button', { type: 'button', className: `dpm-btn${mode === 'ptc' ? ' primary' : ''}`, onClick: () => switchMode('ptc') }, 'PTC'),
              snapshot && h('span', { className: 'dpm-small' }, `系统提示词 ${num(snapshot.totals?.afterChars)} 字符 · SDK ${mode === 'native' ? num((snapshot.tools || []).reduce((sum, tool) => sum + (tool.totalChars || 0), 0)) : num(snapshot.sdk?.afterChars)} 字符`),
            ),
          ),
          h('div', { className: 'dpm-tabs', role: 'tablist' },
            [['prompt', '系统提示词'], ['sdk', 'SDK 声明'], ['extras', '追加提示词']].map(([id, label]) =>
              h('button', {
                key: id, type: 'button', role: 'tab', 'aria-selected': tab === id,
                className: `dpm-tab${tab === id ? ' on' : ''}`, onClick: () => setTab(id),
              }, label))),
          h('div', { className: 'dpm-body' },
            tab === 'prompt' && h(PromptTab, {
              snapshot, preset, setPresetPatch, onEditText: setSectionEdit,
              busy, inspectAssembly,
            }),
            tab === 'sdk' && h(SdkTab, {
              snapshot, preset, setPresetPatch, busy, inspectAssembly, mode,
            }),
            tab === 'extras' && h(ExtrasTab, { preset, setPresetPatch }),
          ),
        ),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const style = ensureStyle();
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => { try { style.remove(); } catch {} });
        }
        ctx.slots.inject('main', function* () {
          yield ctx.slots.register({ name: 'main', key: PANEL_ID }, Page);
          yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 25,
            label: () => TITLE,
          }, PanelIcon));
        });
        ctx.slots.inject('shell.bottom', () => ctx.slots.register({
          name: 'shell.bottom',
        }, ShellPresetBar));
      },
    };
  },
});
