/* dsh-prompt-manager browser half — workspace UI, sidebar entry, and composer preset bar. */
window.__ModuleLoader__.load({
  id: 'dsh-prompt-manager',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;
    const API = '/api/dsh-prompt-manager';
    const TITLE = '提示词与 SDK';
    const PANEL_ID = 'prompt-manager';
    const VERSION_LABEL = 'DSH 0.4.0-rc.2';
    const ASPECTS = [
      { key: 'description', label: '说明' },
      { key: 'parameters', label: '参数类型' },
      { key: 'output', label: '返回类型' },
    ];

    const clone = value => {
      try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
    };
    const num = value => Number(value || 0).toLocaleString('zh-CN');
    const lowercase = value => String(value ?? '').toLowerCase();
    const timeText = time => {
      if (!time) return '—';
      try { return new Date(time).toLocaleString('zh-CN', { hour12: false }); } catch { return String(time); }
    };
    const modeText = mode => ({
      native: 'Native（非 PTC）',
      ptc: 'PTC（run_code SDK）',
      complete: '完整提示词（complete）',
      unsupported: 'SDK 格式未识别',
    }[mode] ?? String(mode ?? '未知'));
    const sdkStatusText = status => ({
      ready: '可管理', unsupported: '格式未识别，已保持原样', native: 'Native 非 PTC 模式',
      empty: 'SDK 段为空', complete: '完整提示词模式', error: '变换异常，已回退原样',
    }[status] ?? String(status ?? '未知'));
    const presetSourceText = source => ({
      session: '会话覆盖', global: '新会话默认', draft: '草稿预览',
    }[source] ?? '新会话默认');
    const changeStatusText = status => ({
      added: '新增', removed: '移除', changed: '改写', withdrawn: '撤回',
      enabled: '启用', reordered: '仅调整顺序', unchanged: '不变',
    }[status] ?? status);
    const notifyState = () => {
      try { window.dispatchEvent(new CustomEvent('dpm-state-updated')); } catch { /* no window listener */ }
    };

    async function api(query, body, signal) {
      const qs = new URLSearchParams(query || {}).toString();
      const url = API + (qs ? '?' + qs : '');
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
      let data;
      try { data = await response.json(); } catch { throw new Error('HTTP ' + response.status); }
      if (!response.ok) {
        const error = new Error(data.error || ('HTTP ' + response.status));
        error.status = response.status;
        throw error;
      }
      return data;
    }

    function useTokenCount(text, enabled = true) {
      const [tokens, setTokens] = useState(null);
      useEffect(() => {
        if (!enabled) { setTokens(null); return undefined; }
        const value = typeof text === 'string' ? text : '';
        if (value.length === 0) { setTokens(0); return undefined; }
        const controller = new AbortController();
        const timer = setTimeout(() => {
          api({}, { action: 'count', text: value }, controller.signal)
            .then(data => { if (!controller.signal.aborted) setTokens(Number(data.tokens || 0)); })
            .catch(() => { if (!controller.signal.aborted) setTokens(null); });
        }, 180);
        return () => { clearTimeout(timer); controller.abort(); };
      }, [text, enabled]);
      return tokens;
    }

    const ICON_PATHS = {
      sparkles: ['M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3Z', 'M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z'],
      plus: ['M12 5v14', 'M5 12h14'],
      search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z', 'm20 20-4-4'],
      save: ['M5 4h11l3 3v13H5V4Z', 'M8 4v6h8V4', 'M8 20v-6h8v6'],
      undo: ['M9 7 4 12l5 5', 'M4 12h10a6 6 0 0 1 6 6'],
      download: ['M12 4v11', 'm7 11 5 5 5-5', 'M5 20h14'],
      upload: ['M12 16V5', 'm7 9 5-5 5 5', 'M5 20h14'],
      copy: ['M9 9h10v11H9V9Z', 'M5 15V4h10'],
      check: ['m5 12 4 4L19 6'],
      refresh: ['M20 7v5h-5', 'M4 17v-5h5', 'M6.1 8a7 7 0 0 1 11.5-1L20 12', 'M4 12l2.4 5a7 7 0 0 0 11.5-1'],
      shield: ['M12 3 5 6v5c0 4.4 2.9 7.8 7 10 4.1-2.2 7-5.6 7-10V6l-7-3Z'],
      sliders: ['M4 7h10', 'M18 7h2', 'M4 17h2', 'M10 17h10', 'M14 5v4', 'M8 15v4'],
      terminal: ['m5 7 4 4-4 4', 'M12 17h7'],
      list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
      alert: ['M12 4 3 20h18L12 4Z', 'M12 10v4', 'M12 17h.01'],
      info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 11v6', 'M12 8h.01'],
      chevron: ['m9 6 6 6-6 6'],
      x: ['M6 6l12 12', 'M18 6 6 18'],
      trash: ['M4 7h16', 'M9 7V4h6v3', 'M7 7l1 13h8l1-13', 'M10 11v6', 'M14 11v6'],
      duplicate: ['M8 8h12v12H8V8Z', 'M4 16V4h12'],
      layers: ['m12 3 9 5-9 5-9-5 9-5Z', 'm3 12 9 5 9-5', 'm3 16 9 5 9-5'],
      history: ['M4 12a8 8 0 1 0 2.3-5.6L4 8', 'M4 4v4h4', 'M12 8v4l3 2'],
      store: ['M4 10h16v10H4V10Z', 'M5 10l1-6h12l1 6', 'M9 14h6'],
      wand: ['m4 20 10-10', 'm12 6 6 6', 'M18 3v3', 'M20.5 5.5h-5', 'M5 4v3', 'M6.5 5.5h-3'],
    };

    function Icon({ name, size = 16, className = '' }) {
      const paths = ICON_PATHS[name] || [];
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        className: ('dpm-icon ' + className).trim(), 'aria-hidden': 'true',
      }, paths.map((d, index) => h('path', { key: index, d })));
    }

    function PanelIcon({ size = 18 }) {
      return h(Icon, { name: 'layers', size });
    }

    function Btn({ variant = '', icon, children, className = '', iconOnly = false, ...rest }) {
      const classes = ('dpm-btn ' + (variant ? variant + ' ' : '') + className).trim();
      return h('button', { type: 'button', className: classes, ...rest },
        icon && h(Icon, { name: icon, size: iconOnly ? 15 : 14 }),
        !iconOnly && children !== undefined && h('span', null, children));
    }

    function Badge({ tone = '', children, ...rest }) {
      return h('span', { className: ('dpm-badge ' + tone).trim(), ...rest }, children);
    }

    const CSS = `
.dpm-app{
  --bg:var(--dsw-alias-bg-base,#f7f8fa);
  --surface:var(--dsw-alias-bg-layer-1,#fff);
  --surface-2:var(--dsw-alias-bg-layer-2,#f1f3f6);
  --sidebar:var(--dsw-specific-sidebar-fill,var(--dsw-alias-bg-layer-2,#f1f3f6));
  --ink:var(--dsw-alias-label-primary,#1b2433);
  --muted:var(--dsw-alias-label-secondary,#637083);
  --line:var(--dsw-alias-border-l1,rgba(20,35,60,.12));
  --line-strong:var(--dsw-alias-border-l2,rgba(20,35,60,.2));
  --accent:var(--dsw-alias-brand-primary,#2c5fd7);
  --on-accent:var(--dsw-alias-bg-base,#fff);
  --danger:var(--dsw-alias-state-error-primary,#c43c3c);
  --warn:var(--dsw-alias-state-warn-primary,#a26b12);
  --success:var(--dsw-alias-state-success-primary,#268454);
  --idle:var(--dsw-alias-state-idle-primary,#7a8696);
  --wash:color-mix(in srgb,var(--accent) 10%,var(--surface));
  --wash-soft:color-mix(in srgb,var(--accent) 5%,var(--surface));
  --shadow:0 1px 2px color-mix(in srgb,var(--ink) 7%,transparent),0 8px 24px -18px color-mix(in srgb,var(--ink) 28%,transparent);
  --code:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace);
  container:dpm / inline-size;
  height:100%;min-height:0;min-width:0;display:flex;overflow:hidden;
  background:var(--bg);color:var(--ink);font-size:13px;line-height:1.5;
  font-variant-numeric:tabular-nums;
}
.dpm-app,.dpm-app *{box-sizing:border-box}
.dpm-app :is(button,select,textarea,input){font:inherit;color:inherit;min-width:0;max-width:100%}
.dpm-app :is(button,select,summary){cursor:pointer}
.dpm-app :is(button,input,select,textarea):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.dpm-app :disabled{cursor:not-allowed;opacity:.5}
.dpm-app ::selection{background:color-mix(in srgb,var(--accent) 25%,transparent)}
.dpm-app ::placeholder{color:var(--muted);opacity:1}
.dpm-app :is(.dpm-side,.dpm-body,.dpm-pre,.dpm-prompt-scroll){scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.dpm-app :is(.dpm-side,.dpm-body,.dpm-pre,.dpm-prompt-scroll)::-webkit-scrollbar{width:9px;height:9px}
.dpm-app :is(.dpm-side,.dpm-body,.dpm-pre,.dpm-prompt-scroll)::-webkit-scrollbar-thumb{background:var(--line-strong);border:2px solid transparent;background-clip:padding-box;border-radius:9px}
.dpm-icon{flex:0 0 auto;display:block}
.dpm-app h2,.dpm-app h3,.dpm-app p{margin:0}
.dpm-side{
  flex:0 0 268px;min-width:0;overflow:auto;padding:18px 14px 20px;
  background:var(--sidebar);border-right:1px solid var(--line);
}
.dpm-side-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 4px}
.dpm-brand{display:flex;align-items:center;gap:10px;min-width:0}
.dpm-brand-mark{width:30px;height:30px;border-radius:10px;display:grid;place-items:center;background:var(--accent);color:var(--on-accent);flex:0 0 auto}
.dpm-brand-title{font-size:15px;font-weight:650;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dpm-brand-sub{font-size:11px;color:var(--muted);margin-top:1px;white-space:nowrap}
.dpm-side-tools{display:flex;gap:6px;margin:16px 2px 10px}
.dpm-side-tools .dpm-search{flex:1;min-width:0}
.dpm-preset-list{display:grid;gap:4px;margin:0 0 10px;padding:0 2px}
.dpm-preset-item{
  width:100%;padding:9px 10px;border:1px solid transparent;border-radius:10px;
  text-align:left;background:transparent;transition:background .15s ease,border-color .15s ease;
}
.dpm-preset-item:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.dpm-preset-item.on{background:var(--surface);border-color:color-mix(in srgb,var(--accent) 35%,var(--line));box-shadow:var(--shadow)}
.dpm-preset-head{display:flex;align-items:center;gap:6px}
.dpm-preset-dot{width:7px;height:7px;border-radius:50%;background:var(--line-strong);flex:0 0 auto}
.dpm-preset-item.on .dpm-preset-dot{background:var(--accent)}
.dpm-preset-name{font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:1}
.dpm-preset-desc{font-size:11.5px;color:var(--muted);margin-top:3px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.45}
.dpm-preset-meta{font-size:11px;color:var(--muted);margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dpm-newbox{background:var(--surface);padding:10px;border:1px solid var(--line);border-radius:12px;display:grid;gap:8px;margin:0 2px 10px;box-shadow:var(--shadow)}
.dpm-side-section{margin-top:16px;padding-top:14px;border-top:1px solid var(--line)}
.dpm-side-section-title{font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px}
.dpm-side-field{display:grid;gap:5px;margin-bottom:8px}
.dpm-side-field>span{font-size:11.5px;color:var(--muted)}
.dpm-side-actions{display:flex;flex-wrap:wrap;gap:6px}
.dpm-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--bg)}
.dpm-topbar{
  display:flex;align-items:flex-start;justify-content:space-between;gap:12px 20px;flex-wrap:wrap;
  padding:18px 24px 14px;background:var(--bg);border-bottom:1px solid transparent;
}
.dpm-heading{min-width:0;flex:1 1 300px}
.dpm-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dpm-title{font-size:19px;font-weight:650;letter-spacing:-.015em;overflow-wrap:anywhere;line-height:1.3}
.dpm-heading-sub{font-size:12px;color:var(--muted);margin-top:4px;overflow-wrap:anywhere;max-width:70ch}
.dpm-mode{display:inline-flex;background:var(--surface-2);border:1px solid var(--line);border-radius:10px;padding:2px;gap:2px}
.dpm-mode button{border:0;background:transparent;color:var(--muted);padding:4px 11px;border-radius:7px;font-size:12px;display:inline-flex;align-items:center;gap:5px;transition:background .15s ease,color .15s ease}
.dpm-mode button[aria-pressed=true]{color:var(--accent);background:var(--surface);box-shadow:0 1px 3px color-mix(in srgb,var(--ink) 12%,transparent);font-weight:600}
.dpm-top-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.dpm-status{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);white-space:nowrap;padding:4px 8px}
.dpm-status::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--idle)}
.dpm-status.dirty{color:var(--warn)}
.dpm-status.dirty::before{background:var(--warn)}
.dpm-status.loading::before{background:var(--accent);animation:dpm-pulse 1s ease-in-out infinite}
.dpm-status.ok{color:var(--success)}
.dpm-status.ok::before{background:var(--success)}
@keyframes dpm-pulse{50%{opacity:.35}}
.dpm-tabs{display:flex;gap:4px;padding:0 24px;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none}
.dpm-tabs::-webkit-scrollbar{display:none}
.dpm-tab{
  display:inline-flex;align-items:center;gap:7px;white-space:nowrap;border:0;background:transparent;
  color:var(--muted);padding:9px 10px 10px;border-bottom:2px solid transparent;border-radius:7px 7px 0 0;
  font-size:12.5px;transition:color .15s ease,background .15s ease;
}
.dpm-tab:hover{color:var(--ink);background:color-mix(in srgb,var(--ink) 4%,transparent)}
.dpm-app .dpm-tab.on{color:var(--accent);border-bottom-color:var(--accent);font-weight:600}
.dpm-tab-count{font-size:10.5px;font-weight:500;color:var(--muted);background:var(--surface-2);border-radius:999px;padding:1px 6px;min-width:20px;text-align:center}
.dpm-tab.on .dpm-tab-count{color:var(--accent);background:var(--wash)}
.dpm-body{overflow:auto;min-height:0;flex:1;padding:16px 24px 34px}
.dpm-stack{max-width:1240px;margin:0 auto;display:grid;gap:14px}
.dpm-panel{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px 18px;box-shadow:var(--shadow);min-width:0}
.dpm-panel.flush{padding:0;overflow:hidden}
.dpm-panel-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px 16px;flex-wrap:wrap;margin-bottom:12px}
.dpm-panel-title{display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:650;min-width:0}
.dpm-panel-title .dpm-icon{color:var(--accent)}
.dpm-panel-desc{font-size:12px;color:var(--muted);margin-top:4px;max-width:76ch}
.dpm-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.dpm-row-between{justify-content:space-between}
.dpm-btn{
  display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--line);
  border-radius:9px;padding:6px 10px;color:var(--ink);background:var(--surface);font-size:12.5px;
  line-height:1.35;transition:background .15s ease,border-color .15s ease,color .15s ease;white-space:nowrap;
}
.dpm-btn:hover:not(:disabled){background:color-mix(in srgb,var(--ink) 5%,var(--surface));border-color:var(--line-strong)}
.dpm-btn.primary{background:var(--accent);color:var(--on-accent);border-color:transparent;font-weight:600}
.dpm-btn.primary:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 88%,var(--ink));border-color:transparent}
.dpm-btn.ghost{background:transparent;border-color:transparent;color:var(--muted)}
.dpm-btn.ghost:hover:not(:disabled){background:color-mix(in srgb,var(--ink) 6%,transparent);color:var(--ink)}
.dpm-btn.danger{color:var(--danger);border-color:color-mix(in srgb,var(--danger) 28%,var(--line))}
.dpm-btn.danger:hover:not(:disabled){background:color-mix(in srgb,var(--danger) 8%,var(--surface))}
.dpm-btn.icon{padding:6px;width:30px;height:30px}
.dpm-btn.small{padding:4px 8px;font-size:11.5px;border-radius:8px}
.dpm-input,.dpm-select,.dpm-textarea{
  border:1px solid var(--line);border-radius:9px;padding:7px 10px;color:var(--ink);
  background:var(--bg);font-size:12.5px;line-height:1.4;
}
.dpm-input:hover,.dpm-select:hover,.dpm-textarea:hover{border-color:var(--line-strong)}
.dpm-input:focus,.dpm-select:focus,.dpm-textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 15%,transparent)}
.dpm-app .dpm-input:focus-visible,.dpm-app .dpm-select:focus-visible,.dpm-app .dpm-textarea:focus-visible{outline:none}
.dpm-textarea{width:100%;resize:vertical;font-family:var(--code);font-size:12px;line-height:1.6;padding:11px 12px;background:var(--surface)}
.dpm-search{position:relative;display:flex;align-items:center;min-width:180px}
.dpm-search .dpm-icon{position:absolute;left:9px;color:var(--muted);pointer-events:none}
.dpm-search .dpm-input{padding-left:30px;width:100%}
.dpm-select{padding-right:26px}
.dpm-field{display:grid;gap:4px;min-width:0}
.dpm-field-label{font-size:11px;color:var(--muted);white-space:nowrap}
.dpm-tiny{font-size:11px;color:var(--muted)}
.dpm-small{font-size:12px;color:var(--muted)}
.dpm-strong{font-weight:600}
.dpm-badge{
  display:inline-flex;align-items:center;gap:4px;border-radius:999px;padding:2px 7px;
  font-size:10.5px;line-height:1.5;font-weight:500;background:var(--surface-2);
  color:var(--muted);white-space:nowrap;border:1px solid transparent;
}
.dpm-badge.info{color:var(--accent);background:var(--wash)}
.dpm-badge.ok{color:var(--success);background:color-mix(in srgb,var(--success) 10%,var(--surface))}
.dpm-badge.warn{color:var(--warn);background:color-mix(in srgb,var(--warn) 12%,var(--surface))}
.dpm-badge.danger{color:var(--danger);background:color-mix(in srgb,var(--danger) 10%,var(--surface))}
.dpm-banner{
  display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;
  border:1px solid var(--line);border-radius:11px;padding:10px 12px;background:var(--surface-2);
  font-size:12px;line-height:1.55;overflow-wrap:anywhere;
}
.dpm-banner.danger{border-color:color-mix(in srgb,var(--danger) 30%,var(--line));background:color-mix(in srgb,var(--danger) 6%,var(--surface));color:var(--danger)}
.dpm-banner.warn{border-color:color-mix(in srgb,var(--warn) 30%,var(--line));background:color-mix(in srgb,var(--warn) 7%,var(--surface));color:var(--warn)}
.dpm-banner.success{border-color:color-mix(in srgb,var(--success) 28%,var(--line));background:color-mix(in srgb,var(--success) 6%,var(--surface));color:var(--success)}
.dpm-banner-body{display:flex;gap:8px;align-items:flex-start;min-width:0;flex:1}
.dpm-banner-body .dpm-icon{margin-top:2px}
.dpm-banner-text{min-width:0;overflow-wrap:anywhere}
.dpm-ledger{display:grid;gap:10px}
.dpm-ledger-top{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.dpm-metric{min-width:0}
.dpm-metric-label{display:block;font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dpm-metric-value{font-size:17px;font-weight:650;letter-spacing:-.02em;margin-top:2px;overflow-wrap:anywhere}
.dpm-metric-value small{font-size:11px;font-weight:400;color:var(--muted);margin-left:4px;letter-spacing:0}
.dpm-ledger-bar{height:5px;border-radius:999px;background:var(--surface-2);overflow:hidden;border:1px solid var(--line)}
.dpm-ledger-bar>span{display:block;height:100%;background:var(--accent);border-radius:999px;transition:width .25s ease}
.dpm-ledger-note{font-size:11px;color:var(--muted)}
.dpm-toolbar{display:flex;align-items:center;gap:8px 10px;flex-wrap:wrap}
.dpm-toolbar .dpm-search{flex:1 1 220px}
.dpm-check{display:inline-flex;align-items:center;gap:5px;font-size:12px;white-space:nowrap;cursor:pointer;color:var(--ink)}
.dpm-check input{accent-color:var(--accent);width:14px;height:14px;margin:0}
.dpm-divider{height:1px;background:var(--line);margin:12px 0}
.dpm-group{border:1px solid var(--line);border-radius:11px;overflow:hidden;background:var(--surface)}
.dpm-group+.dpm-group{margin-top:10px}
.dpm-group-head{
  display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;
  padding:8px 12px;background:var(--surface-2);border-bottom:1px solid var(--line);
}
.dpm-group-title{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;font-weight:600}
.dpm-group-title>span:first-child{overflow-wrap:anywhere}
.dpm-group-actions{display:flex;gap:4px;flex-wrap:wrap}
.dpm-item{padding:10px 12px;border-top:1px solid var(--line);overflow-wrap:anywhere;transition:background .15s ease}
.dpm-group-head+.dpm-item{border-top:0}
.dpm-item:hover{background:var(--wash-soft)}
.dpm-item.changed{background:color-mix(in srgb,var(--accent) 4%,var(--surface))}
.dpm-item.changed:hover{background:color-mix(in srgb,var(--accent) 7%,var(--surface))}
.dpm-item-head{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap}
.dpm-item-id{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
.dpm-item-name{font-family:var(--code);font-size:12px;font-weight:600;overflow-wrap:anywhere}
.dpm-item-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dpm-item-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px}
.dpm-item-body{margin-top:11px;padding-top:11px;border-top:1px dashed var(--line);display:grid;gap:10px}
.dpm-detail-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:10px}
.dpm-detail-box{min-width:0}
.dpm-detail-label{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--muted);margin-bottom:5px}
.dpm-pre{
  margin:0;padding:10px 12px;border:1px solid var(--line);border-radius:9px;background:var(--surface-2);
  font:11.5px/1.6 var(--code);white-space:pre-wrap;overflow-wrap:anywhere;max-height:330px;overflow:auto;color:var(--ink);
}
.dpm-prompt-scroll{max-height:420px;overflow:auto;border:1px solid var(--line);border-radius:9px;background:var(--surface-2)}
.dpm-prompt-scroll .dpm-pre{border:0;border-radius:0;max-height:none;background:transparent}
.dpm-size{display:inline-flex;align-items:baseline;gap:5px;font-size:12px;font-weight:600;white-space:nowrap}
.dpm-size s{font-weight:400;color:var(--muted);font-size:11px}
.dpm-size small{font-weight:400;color:var(--muted);font-size:10.5px}
.dpm-tool{display:flex;align-items:flex-start;justify-content:space-between;gap:10px 16px;flex-wrap:wrap;padding:10px 12px;border-top:1px solid var(--line);transition:background .15s ease}
.dpm-group-head+.dpm-tool{border-top:0}
.dpm-tool:hover{background:var(--wash-soft)}
.dpm-tool-main{flex:1 1 280px;min-width:0}
.dpm-tool-name{font-family:var(--code);font-size:12px;font-weight:600;overflow-wrap:anywhere}
.dpm-tool-desc{margin-top:4px}
.dpm-tool-desc>summary{font-size:11px;color:var(--muted);cursor:pointer;width:fit-content}
.dpm-tool-desc>summary:hover{color:var(--accent)}
.dpm-tool-desc .dpm-pre{margin-top:6px;max-height:170px}
.dpm-tool-checks{display:flex;align-items:center;gap:10px;flex-wrap:wrap;flex:0 1 auto;padding-top:1px}
.dpm-empty{display:grid;justify-items:center;gap:8px;padding:26px 14px;text-align:center;color:var(--muted);border:1px dashed var(--line-strong);border-radius:11px;background:var(--surface-2)}
.dpm-empty .dpm-icon{color:var(--muted)}
.dpm-empty strong{color:var(--ink);font-size:13px}
.dpm-empty p{font-size:12px;max-width:50ch}
.dpm-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:10px 16px}
.dpm-kv-item{min-width:0}
.dpm-kv-label{display:block;font-size:11px;color:var(--muted)}
.dpm-kv-value{display:block;font-size:12.5px;margin-top:2px;overflow-wrap:anywhere}
.dpm-list{display:grid;gap:6px}
.dpm-list-row{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--bg);min-width:0}
.dpm-list-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.dpm-code{font-family:var(--code);font-size:11.5px;overflow-wrap:anywhere}
.dpm-session-key{font-family:var(--code);font-size:11.5px;overflow-wrap:anywhere;max-width:100%}
.dpm-preset-select{
  --pd-ink:var(--dsw-alias-label-primary,#1b2433);
  --pd-line:var(--dsw-alias-border-l1,rgba(20,35,60,.12));
  --pd-line-strong:var(--dsw-alias-border-l2,rgba(20,35,60,.2));
  --pd-surface:var(--dsw-specific-input-major,var(--dsw-alias-bg-layer-1,#fff));
  --pd-accent:var(--dsw-alias-brand-primary,#2c5fd7);
  --pd-danger:var(--dsw-alias-state-error-primary,#c43c3c);
  height:28px;max-width:190px;min-width:0;padding:2px 8px;font:inherit;font-size:12px;
  color:var(--pd-ink);background:var(--pd-surface);border:1px solid var(--pd-line);border-radius:8px;
}
.dpm-preset-select:hover:not(:disabled){border-color:var(--pd-line-strong)}
.dpm-preset-select:focus-visible{outline:2px solid var(--pd-accent);outline-offset:1px}
.dpm-preset-select:disabled{opacity:.55;cursor:not-allowed}
.dpm-preset-select.error{border-color:var(--pd-danger)}
.dpm-editor-box{border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--surface-2)}
.dpm-editor-box .dpm-textarea{border-radius:8px}
.dpm-app[aria-busy=true] .dpm-main,.dpm-app[aria-busy=true] .dpm-side{opacity:.78}
.dpm-app[aria-busy=true] *{transition:none}
.dpm-loading{display:grid;place-items:center;min-height:240px;gap:10px;color:var(--muted);padding:24px;text-align:center}
.dpm-loading .dpm-icon{color:var(--accent);animation:dpm-spin 1.2s linear infinite}
@keyframes dpm-spin{to{transform:rotate(360deg)}}
@container dpm (max-width:1020px){
  .dpm-side{flex-basis:232px;padding:15px 11px 18px}
  .dpm-topbar{padding:16px 18px 12px}
  .dpm-tabs{padding:0 18px}
  .dpm-body{padding:14px 18px 28px}
  .dpm-ledger-top{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container dpm (max-width:760px){
  .dpm-app{flex-direction:column;overflow:auto}
  .dpm-side{flex:0 0 auto;width:100%;max-height:260px;border-right:0;border-bottom:1px solid var(--line)}
  .dpm-preset-list{grid-template-columns:repeat(auto-fit,minmax(170px,1fr))}
  .dpm-main{overflow:visible;min-height:0;flex:1 1 auto}
  .dpm-body{overflow:visible;flex:0 0 auto}
  .dpm-topbar{padding:14px 14px 10px}
  .dpm-tabs{padding:0 12px}
  .dpm-body{padding:12px 14px 24px}
  .dpm-panel{padding:14px}
  .dpm-panel.flush{padding:0}
  .dpm-title{font-size:17px}
  .dpm-tool-checks{padding-top:0}
}
@container dpm (max-width:480px){
  .dpm-ledger-top{grid-template-columns:1fr 1fr;gap:8px}
  .dpm-metric-value{font-size:15px}
  .dpm-toolbar{gap:6px}
  .dpm-toolbar .dpm-search{flex-basis:100%}
}
@media (prefers-reduced-motion:reduce){
  .dpm-app *{animation:none!important;transition:none!important}
}
`;

    function Style() {
      return h('style', { 'data-dsh-prompt-manager': 'true' }, CSS);
    }

    function groupRows(rows, view, groupOf) {
      if (!rows.length) return [];
      if (view !== 'groups') {
        const sign = view === 'asc' ? 1 : -1;
        if (view !== 'injected') rows.sort((a, b) => sign * (a.afterTokens - b.afterTokens));
        return [['', rows]];
      }
      const groups = new Map();
      for (const row of rows) {
        const key = groupOf(row);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      return [...groups];
    }

    function SortControls({ view, setView, preset, field, setPresetPatch, hint }) {
      return h('div', { className: 'dpm-toolbar dpm-order' },
        h('label', { className: 'dpm-field' },
          h('span', { className: 'dpm-field-label' }, '列表排序'),
          h('select', { className: 'dpm-select', value: view, onChange: e => setView(e.target.value) },
            h('option', { value: 'groups' }, '按来源分组'),
            h('option', { value: 'injected' }, '注入顺序'),
            h('option', { value: 'desc' }, 'Token 多 → 少'),
            h('option', { value: 'asc' }, 'Token 少 → 多'))),
        h('label', { className: 'dpm-field' },
          h('span', { className: 'dpm-field-label' }, '注入顺序'),
          h('select', {
            className: 'dpm-select', value: preset[field] || 'default',
            onChange: e => { setPresetPatch({ [field]: e.target.value }); setView('injected'); },
          },
            h('option', { value: 'default' }, '跟随 DSH'),
            h('option', { value: 'desc' }, 'Token 多 → 少'),
            h('option', { value: 'asc' }, 'Token 少 → 多'))),
        h('span', { className: 'dpm-tiny' }, hint));
    }

    function Size({ before, after }) {
      return h('span', { className: 'dpm-size' },
        before !== after && h('s', null, num(before)),
        num(after), h('small', null, 'tokens'));
    }

    function Ledger({ snapshot, sdk }) {
      const stats = sdk ? snapshot.sdk : snapshot.totals;
      const before = Number(stats.beforeTokens || 0);
      const after = Number(stats.afterTokens || 0);
      const saved = Number(stats.savedTokens || 0);
      const kept = before > 0 ? Math.max(0, Math.min(100, after / before * 100)) : 100;
      const visible = sdk
        ? snapshot.sdk.visibleCount
        : snapshot.sections.filter(section => section.afterTokens && !section.retired).length;
      const total = sdk ? snapshot.sdk.toolCount : snapshot.sections.length;
      const tokenizer = snapshot.tokenizer || snapshot.totals?.tokenizer || {};
      const metric = (label, value, sub) => h('div', { className: 'dpm-metric' },
        h('span', { className: 'dpm-metric-label' }, label),
        h('div', { className: 'dpm-metric-value' }, value, sub && h('small', null, sub)));
      return h('div', { className: 'dpm-ledger' },
        h('div', { className: 'dpm-ledger-top' },
          metric(sdk ? '注入的工具声明' : '注入的系统提示词', num(after), 'tokens'),
          metric(saved < 0 ? '新增 Token' : '节省 Token', num(Math.abs(saved)),
            before > 0 ? (Math.abs(stats.savedRatio || 0) * 100).toFixed(1) + '%' : '—'),
          metric('原始 Token', num(before), 'tokens'),
          metric(sdk ? '可见工具' : '注入段落', visible + ' / ' + total, '')),
        h('div', { className: 'dpm-ledger-bar', title: '注入 ' + num(after) + ' / 原始 ' + num(before) + ' tokens' },
          h('span', { style: { width: kept + '%' } })),
        h('div', { className: 'dpm-ledger-note' },
          'Token 口径：' + (tokenizer.library || 'gpt-tokenizer') + ' · ' + (tokenizer.encoding || 'o200k_base')
            + '；' + (tokenizer.note || '非宿主实际计费口径。')));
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
      const editorTokens = useTokenCount(open && canEdit ? editor : '', open && canEdit);
      const toggle = () => setOpen(value => !value);
      useEffect(() => {
        if (!open) return undefined;
        const controller = new AbortController();
        setLoading(true);
        setError('');
        api({ view: snapshot.key, time: snapshot.time, part: 'section', id: section.id, kind },
          undefined, controller.signal).then(data => {
          if (!controller.signal.aborted) setDetail(data);
        }).catch(e => {
          if (!controller.signal.aborted) { setError(e.message); setDetail(null); }
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
      }, [open, snapshot.key, snapshot.time, section.id, kind]);
      const initialText = override ?? detail?.rawBefore ?? '';
      useEffect(() => { setEditor(initialText); }, [initialText]);
      const sourceLabel = source.label || '来源未知（官方 API 不提供实际注册者）';
      const applyEdit = () => {
        if (!onEditText) return;
        const original = detail?.rawBefore || '';
        onEditText(section.id, editor === original ? undefined : editor);
      };
      return h('div', { className: 'dpm-item' + (section.changed ? ' changed' : '') + (disabled ? ' off' : '') },
        h('div', { className: 'dpm-item-head' },
          h('div', { className: 'dpm-item-id' },
            !isContext && h('label', { className: 'dpm-check', title: locked ? section.lockReason : '启用 / 关闭此段' },
              h('input', {
                type: 'checkbox', checked: !disabled && !section.retired,
                disabled: busy || locked || section.retired || section.complete,
                onChange: e => onToggle(section.id, e.target.checked),
                'aria-label': '启用段 ' + section.id,
              })),
            h('strong', { className: 'dpm-item-name', title: sourceLabel }, section.id),
            section.sdk && h(Badge, { tone: 'info' }, 'SDK'),
            section.isCustom && h(Badge, null, '追加'),
            section.retired && h(Badge, { tone: 'danger' }, '撤销通知'),
            section.complete && h(Badge, { tone: 'warn' }, '完整提示词'),
            section.locked && h(Badge, { tone: 'warn', title: section.lockReason }, '受保护'),
            disabled && h(Badge, null, '已关闭'),
            edited && h(Badge, { tone: 'info' }, '已改写'),
            section.hasVariables && h(Badge, null, '含变量'),
            section.changed && h(Badge, { tone: 'info' }, '已调整')),
          h('div', { className: 'dpm-item-actions' },
            h(Size, { before: section.beforeTokens, after: section.afterTokens }),
            h(Btn, {
              variant: 'small ghost', icon: open ? 'chevron' : 'sliders',
              className: open ? 'dpm-rotate' : '', onClick: toggle, 'aria-expanded': open,
            }, open ? '收起' : canEdit ? '查看 / 编辑' : '查看'))),
        section.renderedErrorAfter && h('div', { className: 'dpm-banner danger', style: { marginTop: 8 } },
          '变量解析失败，已保留原文：' + section.renderedErrorAfter),
        open && h('div', { className: 'dpm-item-body' },
          h('div', { className: 'dpm-row' },
            h(Icon, { name: 'info', size: 13 }),
            h('span', { className: 'dpm-small' }, sourceLabel)),
          loading && h('div', { className: 'dpm-tiny' }, '读取中…'),
          error && h('div', { className: 'dpm-banner danger' }, error),
          detail && h(React.Fragment, null,
            h('div', { className: 'dpm-detail-grid' },
              h('div', { className: 'dpm-detail-box' },
                h('div', { className: 'dpm-detail-label' }, h('span', null, '调整前'), h('span', null, num(detail.beforeTokens) + ' tokens')),
                h('pre', { className: 'dpm-pre' }, detail.renderedBefore || '（空）')),
              h('div', { className: 'dpm-detail-box' },
                h('div', { className: 'dpm-detail-label' }, h('span', null, '调整后'), h('span', null, num(detail.afterTokens) + ' tokens')),
                h('pre', { className: 'dpm-pre' }, detail.renderedAfter || '（空）'))),
            canEdit && h('div', { className: 'dpm-editor-box' },
              h('div', { className: 'dpm-detail-label' },
                h('span', null, '改写注入文本（写入当前预设）'),
                h('span', null, editorTokens === null ? '…' : num(editorTokens) + ' tokens')),
              h('textarea', {
                className: 'dpm-textarea', rows: 6, value: editor,
                onChange: e => setEditor(e.target.value),
                'aria-label': '编辑段 ' + section.id,
              }),
              h('div', { className: 'dpm-row', style: { marginTop: 8 } },
                h(Btn, {
                  variant: 'primary small', disabled: busy || loading || detail.truncatedBefore || editor === initialText,
                  onClick: applyEdit,
                }, '应用改写'),
                edited && h(Btn, {
                  variant: 'small', disabled: busy,
                  onClick: () => { onEditText(section.id, undefined); setEditor(detail.rawBefore || ''); },
                }, '移除改写'))),
            !canEdit && h('div', { className: 'dpm-tiny' },
              section.sdk ? 'SDK 段在“SDK 声明”页管理。'
                : section.isCustom ? '追加内容在“追加提示词”页管理。'
                  : section.locked ? '受保护段不可编辑：' + (section.lockReason || '由宿主或插件管理。')
                    : '此段暂不可改写。'))));
    }

    function PromptTab({ snapshot, preset, setPresetPatch, onEditText, busy, inspectAssembly }) {
      const [query, setQuery] = useState('');
      const [groupFilter, setGroupFilter] = useState('');
      const [onlyChanged, setOnlyChanged] = useState(false);
      const [showPrompt, setShowPrompt] = useState(false);
      const [promptData, setPromptData] = useState(null);
      const [promptError, setPromptError] = useState('');
      const [promptLoading, setPromptLoading] = useState(false);
      const [copied, setCopied] = useState(false);
      const [view, setView] = useState('groups');
      const [injectedOnly, setInjectedOnly] = useState(false);
      const loadPrompt = () => { setCopied(false); setShowPrompt(value => !value); };
      useEffect(() => {
        if (!showPrompt || !snapshot) return undefined;
        const controller = new AbortController();
        setPromptData(null);
        setPromptLoading(true);
        setPromptError('');
        Promise.all(['before', 'after'].map(which => api({
          view: snapshot.key, time: snapshot.time, part: 'prompt', which,
        }, undefined, controller.signal))).then(([before, after]) => {
          if (!controller.signal.aborted) setPromptData({ before, after });
        }).catch(e => {
          if (!controller.signal.aborted) setPromptError(e.message);
        }).finally(() => { if (!controller.signal.aborted) setPromptLoading(false); });
        return () => controller.abort();
      }, [snapshot, showPrompt]);
      if (!snapshot) {
        return h('div', { className: 'dpm-loading' },
          h(Icon, { name: 'refresh', size: 20 }),
          h('span', null, '正在读取实时组装…'));
      }
      const allSections = snapshot.sections || [];
      const q = lowercase(query.trim());
      const groupTotals = new Map();
      for (const section of allSections) {
        const key = section.source?.group || '未归属段';
        if (!groupTotals.has(key)) groupTotals.set(key, { count: 0, editable: 0 });
        const item = groupTotals.get(key);
        item.count++;
        if (!section.locked && !section.sdk && !section.complete && !section.retired) item.editable++;
      }
      const sections = allSections.filter(section => {
        if (injectedOnly && (!section.afterTokens || section.retired)) return false;
        if (onlyChanged && !section.changed && !section.disabledByPreset && !section.editedByPreset) return false;
        if (groupFilter && (section.source?.group || '未归属段') !== groupFilter) return false;
        if (!q) return true;
        return lowercase([section.id, section.source?.label || '', section.source?.group || ''].join(' ')).includes(q);
      });
      const sectionGroups = groupRows(sections, view, s => s.source?.group || '未归属段');
      const setSectionsGroup = (items, enabled) => {
        const off = new Set(preset.sectionsOff || []);
        for (const section of items) {
          if (section.locked || section.sdk || section.complete || section.retired) continue;
          if (enabled) off.delete(section.id); else off.add(section.id);
        }
        setPresetPatch({ sectionsOff: [...off].sort() });
      };
      const toggleSection = (name, checked) => {
        if (!preset) return;
        const off = new Set(preset.sectionsOff || []);
        if (checked) off.delete(name); else off.add(name);
        setPresetPatch({ sectionsOff: [...off].sort() });
      };
      const filtersActive = Boolean(query.trim() || groupFilter || onlyChanged || injectedOnly);
      const clearFilters = () => {
        setQuery(''); setGroupFilter(''); setOnlyChanged(false); setInjectedOnly(false);
      };
      const copyPrompt = async () => {
        if (!promptData?.after?.text) return;
        try {
          await navigator.clipboard.writeText(promptData.after.text);
          setCopied(true);
        } catch (e) { setPromptError('复制失败：' + (e?.message || '浏览器拒绝剪贴板访问')); }
      };
      const contexts = snapshot.contexts || [];
      return h('div', { className: 'dpm-stack' },
        h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'layers' }), '实时组装'),
              h('div', { className: 'dpm-panel-desc' },
                timeText(snapshot.time) + ' · ' + presetSourceText(snapshot.presetSource) + ' · ' + (snapshot.scope?.label || '无作用域'))),
            h('div', { className: 'dpm-row' },
              h(Badge, { tone: 'info' }, modeText(snapshot.mode)),
              h(Btn, { variant: 'small', icon: 'refresh', onClick: () => inspectAssembly(preset), disabled: busy || !preset }, '刷新'),
              h(Btn, { variant: 'small', icon: showPrompt ? 'chevron' : 'copy', onClick: loadPrompt, disabled: promptLoading }, showPrompt ? '收起完整提示词' : '查看完整提示词'))),
          h(Ledger, { snapshot }),
          showPrompt && h('div', { style: { marginTop: 14 } },
            promptLoading && h('div', { className: 'dpm-tiny' }, '读取完整提示词…'),
            promptError && h('div', { className: 'dpm-banner danger', style: { marginTop: 8 } }, promptError),
            promptData && h('div', null,
              h('div', { className: 'dpm-detail-grid' },
                h('div', { className: 'dpm-detail-box' },
                  h('div', { className: 'dpm-detail-label' },
                    h('span', null, '当前注入 · ' + num(promptData.after.tokens) + ' tokens'),
                    h(Btn, { variant: 'small ghost', icon: copied ? 'check' : 'copy', onClick: copyPrompt }, copied ? '已复制' : '复制')),
                  h('div', { className: 'dpm-prompt-scroll' }, h('pre', { className: 'dpm-pre' }, promptData.after.text || '（空）'))),
                h('div', { className: 'dpm-detail-box' },
                  h('div', { className: 'dpm-detail-label' }, h('span', null, '原生组装 · ' + num(promptData.before.tokens) + ' tokens')),
                  h('div', { className: 'dpm-prompt-scroll' }, h('pre', { className: 'dpm-pre' }, promptData.before.text || '（空）'))))))),
        h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'sliders' }), '段落与顺序'),
              h('div', { className: 'dpm-panel-desc' },
                '开关、改写与追加由 PTC / Native 共用；Token 排序作用于实际注入的非空可编辑段。')),
            h('div', { className: 'dpm-row' },
              h(Badge, null, allSections.length + ' 个段落'),
              h(Badge, { tone: snapshot.promptOrder && snapshot.promptOrder !== 'default' ? 'info' : '' }, '注入顺序：' + (snapshot.promptOrder || preset.promptOrder || 'default')))),
          h(SortControls, {
            view, setView, preset, field: 'promptOrder', setPresetPatch,
            hint: '排序只调整可编辑且实际注入的段；受保护段、空段与追加段保持原位。',
          }),
          h('div', { className: 'dpm-divider' }),
          h('div', { className: 'dpm-toolbar' },
            h('label', { className: 'dpm-search' },
              h(Icon, { name: 'search', size: 14 }),
              h('input', {
                className: 'dpm-input', placeholder: '搜索段名或来源', value: query,
                onChange: e => setQuery(e.target.value), 'aria-label': '搜索段落',
              })),
            h('select', {
              className: 'dpm-select', value: groupFilter, onChange: e => setGroupFilter(e.target.value),
              'aria-label': '按来源分组筛选',
            },
              h('option', { value: '' }, '全部分组（' + allSections.length + '）'),
              ...[...groupTotals.entries()].map(([group, info]) =>
                h('option', { key: group, value: group }, group + '（' + info.count + '）'))),
            h('label', { className: 'dpm-check' },
              h('input', { type: 'checkbox', checked: onlyChanged, onChange: e => setOnlyChanged(e.target.checked) }), '仅修改'),
            h('label', { className: 'dpm-check' },
              h('input', { type: 'checkbox', checked: injectedOnly, onChange: e => setInjectedOnly(e.target.checked) }), '仅注入'),
            h('span', { className: 'dpm-small' }, sections.length + ' 段'),
            filtersActive && h(Btn, { variant: 'ghost small', icon: 'x', onClick: clearFilters }, '清除筛选')),
          h('div', { style: { marginTop: 12 } },
            sections.length === 0
              ? h('div', { className: 'dpm-empty' },
                  h(Icon, { name: 'search', size: 22 }),
                  h('strong', null, '没有匹配的段落'),
                  h('p', null, '试试放宽搜索词、切换来源分组，或清除“仅修改 / 仅注入”筛选。'),
                  filtersActive && h(Btn, { variant: 'small', onClick: clearFilters }, '清除全部筛选'))
              : sectionGroups.map(([groupName, items]) => {
                const editable = items.some(section => !section.locked && !section.sdk && !section.complete && !section.retired);
                return h('div', { key: 'group:' + groupName, className: 'dpm-group' },
                  h('div', { className: 'dpm-group-head' },
                    h('div', { className: 'dpm-group-title' },
                      h('span', null, groupName || '筛选结果'),
                      h('span', { className: 'dpm-tiny' }, num(items.reduce((n, section) => n + section.afterTokens, 0)) + ' tokens')),
                    editable && h('div', { className: 'dpm-group-actions' },
                      h(Btn, { variant: 'small ghost', onClick: () => setSectionsGroup(items, true), disabled: busy }, '启用本组'),
                      h(Btn, { variant: 'small ghost', onClick: () => setSectionsGroup(items, false), disabled: busy }, '禁用本组'))),
                  items.map(section => h(SectionRow, {
                    key: 'section:' + preset.id + ':' + section.id, snapshot, section, kind: 'section', preset,
                    onToggle: toggleSection, onEditText, busy,
                  })));
              }))),
        contexts.length > 0 && h('section', { className: 'dpm-panel flush' },
          h('div', { className: 'dpm-panel-head', style: { padding: '14px 16px 0', marginBottom: 8 } },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'shield' }), '运行时上下文（只读）'),
              h('div', { className: 'dpm-panel-desc' }, '以 user 角色快照单独发送，不属于系统提示词正文，本插件不改写。'))),
          contexts.map(context => h(SectionRow, {
            key: 'context:' + context.id, snapshot,
            section: { ...context, changed: false },
            kind: 'context', preset, onToggle: () => {}, busy,
          }))));
    }

    function SdkTab({ snapshot, preset, setPresetPatch, busy, inspectAssembly, mode }) {
      const [query, setQuery] = useState('');
      const [groupFilter, setGroupFilter] = useState('');
      const [view, setView] = useState('groups');
      const [filter, setFilter] = useState('all');
      if (!snapshot) {
        return h('div', { className: 'dpm-loading' },
          h(Icon, { name: 'refresh', size: 20 }),
          h('span', null, '正在读取实时组装…'));
      }
      const status = snapshot.sdkStatus;
      const isNative = mode === 'native';
      const defKey = isNative ? 'nativeDefault' : 'sdkDefault';
      const toolsKey = isNative ? 'nativeTools' : 'tools';
      const aspects = isNative ? ASPECTS.filter(aspect => aspect.key !== 'output') : ASPECTS;
      const eff = (name, aspect) => {
        const override = preset?.[toolsKey]?.[name]?.[aspect];
        const def = preset?.[defKey]?.[aspect];
        return override === undefined ? Boolean(def) : override;
      };
      const tools = snapshot.tools || [];
      const allGroups = new Map();
      for (const tool of tools) allGroups.set(tool.group, (allGroups.get(tool.group) || 0) + 1);
      const q = lowercase(query.trim());
      const filtered = tools.filter(tool => {
        if (groupFilter && tool.group !== groupFilter) return false;
        if (filter === 'visible' && tool.hidden) return false;
        if (filter === 'hidden' && !tool.hidden) return false;
        if (filter === 'changed' && tool.afterTokens === tool.totalTokens) return false;
        return !q || lowercase([tool.name, tool.group, tool.sourceLabel, tool.description].join(' ')).includes(q);
      });
      const groups = groupRows(filtered, view, t => t.group);
      const updatePreset = patch => setPresetPatch(patch);
      const def = preset?.[defKey] || {};
      const setAspect = (name, aspect, value) => {
        const nextTools = { ...(preset?.[toolsKey] || {}) };
        const entry = { ...(nextTools[name] || {}) };
        if (value === Boolean(def[aspect])) delete entry[aspect]; else entry[aspect] = value;
        if (Object.keys(entry).length > 0) nextTools[name] = entry; else delete nextTools[name];
        updatePreset({ [toolsKey]: nextTools });
      };
      const setGroup = (groupTools, value) => {
        const nextTools = { ...(preset?.[toolsKey] || {}) };
        for (const tool of groupTools) {
          const entry = { ...(nextTools[tool.name] || {}) };
          for (const aspect of aspects) {
            if (value === Boolean(def[aspect.key])) delete entry[aspect.key]; else entry[aspect.key] = value;
          }
          if (Object.keys(entry).length > 0) nextTools[tool.name] = entry; else delete nextTools[tool.name];
        }
        updatePreset({ [toolsKey]: nextTools });
      };
      const invertKnown = () => {
        const nextTools = { ...(preset?.[toolsKey] || {}) };
        for (const tool of filtered) {
          const entry = { ...(nextTools[tool.name] || {}) };
          for (const aspect of aspects) {
            const next = !eff(tool.name, aspect.key);
            if (next === Boolean(def[aspect.key])) delete entry[aspect.key]; else entry[aspect.key] = next;
          }
          if (Object.keys(entry).length > 0) nextTools[tool.name] = entry; else delete nextTools[tool.name];
        }
        updatePreset({ [toolsKey]: nextTools });
      };
      const all = value => updatePreset({
        [defKey]: { description: value, parameters: value, output: value },
        [toolsKey]: {},
      });
      const stripOutput = () => {
        const nextTools = {};
        for (const [name, entry] of Object.entries(preset?.[toolsKey] || {})) {
          const next = { ...entry };
          delete next.output;
          if (Object.keys(next).length > 0) nextTools[name] = next;
        }
        updatePreset({ [defKey]: { ...def, output: false }, [toolsKey]: nextTools });
      };
      const filtersActive = Boolean(query.trim() || groupFilter || filter !== 'all');
      const clearFilters = () => { setQuery(''); setGroupFilter(''); setFilter('all'); };
      return h('div', { className: 'dpm-stack' },
        h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' },
                h(Icon, { name: isNative ? 'sliders' : 'terminal' }),
                isNative ? '原生工具声明' : 'PTC SDK 声明'),
              h('div', { className: 'dpm-panel-desc' },
                isNative
                  ? '直接投影模型看到的原生工具 schema。取消该工具的全部字段（说明与参数）后，它不会注入本次请求。'
                  : '裁剪 run_code 内的 SDK 文本，不影响工具权限、执行逻辑或审批策略。')),
            h('div', { className: 'dpm-row' },
              h(Badge, { tone: status === 'ready' ? 'ok' : status === 'unsupported' || status === 'error' ? 'warn' : '' }, sdkStatusText(status)),
              h(Badge, null, modeText(snapshot.mode)),
              h(Btn, { variant: 'small', icon: 'refresh', onClick: () => inspectAssembly(preset), disabled: busy || !preset }, '刷新'))),
          (status === 'ready' || status === 'native') && h(Ledger, { snapshot, sdk: true }),
          snapshot.sdkReason && status !== 'ready' && status !== 'native'
            && h('div', { className: 'dpm-banner warn', style: { marginTop: 12 } },
              h('div', { className: 'dpm-banner-body' },
                h(Icon, { name: 'info', size: 15 }),
                h('div', { className: 'dpm-banner-text' }, snapshot.sdkReason))),
          (status === 'ready' || status === 'native') && h('div', { className: 'dpm-tiny', style: { marginTop: 10 } },
            isNative
              ? '隐藏工具声明的效果：模型看不到该工具的说明与参数；工具注册和权限仍由 DSH 管理。'
              : 'PTC 模式下每个工具独立控制说明、参数类型与返回类型；未知 SDK 格式会保持原文。')),
        (status === 'ready' || status === 'native') && h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'sliders' }), '声明策略与排序'),
              h('div', { className: 'dpm-panel-desc' },
                '新工具默认值会应用到已有预设中没有单独覆盖的工具；单工具开关会记录为覆盖。')),
            h('div', { className: 'dpm-row' },
              h(Badge, null, 'PTC 顺序：' + (preset.ptcOrder || 'default')),
              h(Badge, null, 'Native 顺序：' + (preset.nativeOrder || 'default')))),
          h('div', { className: 'dpm-toolbar' },
            h('span', { className: 'dpm-small' }, '新工具默认：'),
            aspects.map(aspect => h('label', { key: aspect.key, className: 'dpm-check' },
              h('input', {
                type: 'checkbox', checked: Boolean(def[aspect.key]),
                onChange: e => updatePreset({
                  [defKey]: { ...(preset?.[defKey] || {}), [aspect.key]: e.target.checked },
                }),
              }), aspect.label)),
            h('div', { className: 'dpm-row', style: { marginLeft: 'auto' } },
              h(Btn, { variant: 'small', onClick: () => all(true), disabled: busy }, '全选'),
              h(Btn, { variant: 'small', onClick: () => all(false), disabled: busy }, '全不选'),
              h(Btn, { variant: 'small', onClick: invertKnown, disabled: busy || filtered.length === 0 }, '反选结果'),
              !isNative && h(Btn, {
                variant: 'small', icon: 'wand', onClick: stripOutput, disabled: busy,
                title: '隐藏所有工具的返回类型，保留已有说明与参数选择；操作会写入当前草稿。',
              }, '移除返回类型'))),
          h('div', { className: 'dpm-divider' }),
          h(SortControls, {
            view, setView, preset, field: isNative ? 'nativeOrder' : 'ptcOrder', setPresetPatch,
            hint: isNative
              ? '按投影后的原生 schema Token 数排序；仅当前模式的预设生效。'
              : '按裁剪后的每个工具 SDK 块 Token 数排序；仅当前模式的预设生效。',
          }),
          h('div', { className: 'dpm-divider' }),
          h('div', { className: 'dpm-toolbar' },
            h('label', { className: 'dpm-search' },
              h(Icon, { name: 'search', size: 14 }),
              h('input', {
                className: 'dpm-input', placeholder: '搜索工具名、来源分组或说明', value: query,
                onChange: e => setQuery(e.target.value), 'aria-label': '搜索工具',
              })),
            h('select', {
              className: 'dpm-select', value: groupFilter, onChange: e => setGroupFilter(e.target.value),
              'aria-label': '按来源分组筛选',
            },
              h('option', { value: '' }, '全部分组（' + tools.length + '）'),
              ...[...allGroups.entries()].map(([group, count]) =>
                h('option', { key: group, value: group }, group + '（' + count + '）'))),
            h('select', {
              className: 'dpm-select', value: filter, onChange: e => setFilter(e.target.value),
              'aria-label': '声明状态',
            },
              h('option', { value: 'all' }, '全部状态'),
              h('option', { value: 'visible' }, '仅注入'),
              h('option', { value: 'hidden' }, '仅隐藏'),
              h('option', { value: 'changed' }, '仅修改')),
            h('span', { className: 'dpm-small' }, filtered.length + ' 个工具'),
            filtersActive && h(Btn, { variant: 'ghost small', icon: 'x', onClick: clearFilters }, '清除筛选')),
          h('div', { style: { marginTop: 12 } },
            groups.length === 0
              ? h('div', { className: 'dpm-empty' },
                  h(Icon, { name: 'search', size: 22 }),
                  h('strong', null, '没有匹配的工具'),
                  h('p', null, '试试切换来源分组、状态筛选，或清空搜索词。'),
                  filtersActive && h(Btn, { variant: 'small', onClick: clearFilters }, '清除全部筛选'))
              : groups.map(([groupName, items]) => {
                const visibleCount = items.filter(tool => aspects.some(aspect => eff(tool.name, aspect.key))).length;
                return h('div', { key: groupName, className: 'dpm-group' },
                  h('div', { className: 'dpm-group-head' },
                    h('div', { className: 'dpm-group-title' },
                      h('span', null, groupName || '筛选结果'),
                      h('span', { className: 'dpm-tiny' }, visibleCount + ' / ' + items.length + ' 个工具可见')),
                    h('div', { className: 'dpm-group-actions' },
                      h(Btn, { variant: 'small ghost', onClick: () => setGroup(items, true), disabled: busy }, '启用本组'),
                      h(Btn, { variant: 'small ghost', onClick: () => setGroup(items, false), disabled: busy }, '禁用本组'))),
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
                      h('div', { className: 'dpm-tool-main' },
                        h('div', { className: 'dpm-row' },
                          h('span', { className: 'dpm-tool-name', title: tool.sourceLabel }, tool.name),
                          hidden && h(Badge, { tone: 'warn' }, '声明已隐藏')),
                        h('div', { className: 'dpm-row', style: { marginTop: 3 } },
                          h(Size, { before: tool.totalTokens, after: tool.afterTokens }),
                          tool.group && h('span', { className: 'dpm-tiny' }, tool.group)),
                        tool.description && h('details', { className: 'dpm-tool-desc' },
                          h('summary', null, '查看工具说明'),
                          h('pre', { className: 'dpm-pre' },
                            tool.description.replace(/…$/, '') + (tool.descriptionTruncated ? '…' : '')))),
                      h('div', { className: 'dpm-tool-checks' },
                        aspects.map(aspect => h('label', {
                          key: aspect.key, className: 'dpm-check',
                          title: aspect.label + '：' + (selected[aspect.key] ? '注入' : '隐藏'),
                        },
                          h('input', {
                            type: 'checkbox', checked: selected[aspect.key],
                            onChange: e => setAspect(tool.name, aspect.key, e.target.checked),
                            'aria-label': tool.name + ' ' + aspect.label,
                          }), aspect.label))));
                  }));
              })))) ;
    }

    function SkillRow({ snapshot, skill, preset, onToggle, onEditDescription, busy }) {
      const [open, setOpen] = useState(false);
      const [detail, setDetail] = useState(null);
      const [loading, setLoading] = useState(false);
      const [error, setError] = useState('');
      const [editor, setEditor] = useState('');
      const off = useMemo(() => new Set(preset?.skillsOff || []), [preset?.skillsOff]);
      const edits = preset?.skillEdits || {};
      const override = Object.prototype.hasOwnProperty.call(edits, skill.name) ? edits[skill.name] : undefined;
      const disabled = off.has(skill.name);
      const edited = override !== undefined;
      const toggle = () => setOpen(value => !value);
      useEffect(() => {
        if (!open) return undefined;
        const controller = new AbortController();
        setLoading(true); setError('');
        api({ view: snapshot.key, time: snapshot.time, part: 'skill', id: skill.name }, undefined, controller.signal)
          .then(data => { if (!controller.signal.aborted) setDetail(data); })
          .catch(e => { if (!controller.signal.aborted) { setError(e.message); setDetail(null); } })
          .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
      }, [open, snapshot.key, snapshot.time, skill.name]);
      const initialText = override ?? detail?.description ?? '';
      useEffect(() => { setEditor(initialText); }, [initialText]);
      const editorTokens = useTokenCount(open ? editor : '', open);
      const ready = detail !== null && !loading && !error;
      const applyEdit = () => {
        if (!onEditDescription || !ready) return;
        onEditDescription(skill.name, editor === detail.description ? undefined : editor);
      };
      const sourceLine = [skill.sourceLabel, skill.provider ? 'provider: ' + skill.provider : ''].filter(Boolean).join(' · ');
      return h('div', { className: 'dpm-item' + (disabled ? ' off' : '') + (edited ? ' changed' : '') },
        h('div', { className: 'dpm-item-head' },
          h('div', { className: 'dpm-item-id' },
            h('label', { className: 'dpm-check', title: '启用 / 关闭此 Skill 目录项' },
              h('input', {
                type: 'checkbox', checked: !disabled, disabled: busy,
                onChange: e => onToggle(skill.name, e.target.checked),
                'aria-label': '启用 Skill ' + skill.name,
              })),
            h('strong', { className: 'dpm-item-name', title: skill.path || skill.sourceLabel }, skill.name),
            skill.modelInvocable
              ? h(Badge, { tone: 'info' }, '模型可调用')
              : h(Badge, { tone: 'warn' }, '仅用户可调用'),
            disabled && h(Badge, null, '已关闭'),
            edited && h(Badge, { tone: 'info' }, '已改写'),
            skill.whenToUse && h(Badge, null, '含 whenToUse')),
          h('div', { className: 'dpm-item-actions' },
            h(Size, { before: skill.rawCatalogTokens, after: skill.catalogTokens }),
            h(Btn, {
              variant: 'small ghost', icon: open ? 'chevron' : 'sliders',
              className: open ? 'dpm-rotate' : '', onClick: toggle, 'aria-expanded': open,
            }, open ? '收起' : '查看 / 编辑'))),
        sourceLine && h('div', { className: 'dpm-row', style: { marginTop: 6 } },
          h('span', { className: 'dpm-tiny' }, sourceLine)),
        skill.description && h('div', { className: 'dpm-row', style: { marginTop: 6 } },
          h('span', { className: 'dpm-small' }, skill.catalogLine)),
        open && h('div', { className: 'dpm-item-body' },
          loading && h('div', { className: 'dpm-tiny' }, '读取中…'),
          error && h('div', { className: 'dpm-banner danger' }, error),
          detail && h(React.Fragment, null,
            h('div', { className: 'dpm-detail-grid' },
              h('div', { className: 'dpm-detail-box' },
                h('div', { className: 'dpm-detail-label' },
                  h('span', null, '原始说明'),
                  h('span', null, num(detail.rawDescriptionTokens ?? skill.rawDescriptionTokens) + ' tokens')),
                h('pre', { className: 'dpm-pre' }, detail.description || '（空）')),
              h('div', { className: 'dpm-detail-box' },
                h('div', { className: 'dpm-detail-label' },
                  h('span', null, '当前目录行（规范化 · ' + (snapshot.skills?.descriptionMaxLength || 500) + ' 字符上限）'),
                  h('span', null, num(skill.catalogTokens) + ' tokens')),
                h('pre', { className: 'dpm-pre' }, skill.catalogLine || '（空）'))),
            h('div', { className: 'dpm-editor-box' },
              h('div', { className: 'dpm-detail-label' },
                h('span', null, '改写目录说明（写入当前预设）'),
                h('span', null, editorTokens === null ? '…' : num(editorTokens) + ' tokens')),
              h('textarea', {
                className: 'dpm-textarea', rows: 5, value: editor,
                onChange: e => setEditor(e.target.value),
                'aria-label': '编辑 Skill 说明 ' + skill.name,
              }),
              h('div', { className: 'dpm-row', style: { marginTop: 8 } },
                h(Btn, {
                  variant: 'primary small', disabled: busy || !ready || editor === initialText,
                  onClick: applyEdit,
                }, '应用改写'),
                edited && h(Btn, {
                  variant: 'small', disabled: busy || !ready,
                  onClick: () => { onEditDescription(skill.name, undefined); setEditor(detail.description || ''); },
                }, '移除改写')),
              h('div', { className: 'dpm-tiny', style: { marginTop: 6 } },
                '仅在 <available_skills> 目录中替换说明；不改写 SKILL.md 正文，500 字符上限仍由 tool-skill 截断。')))));
    }

    function SkillTab({ snapshot, preset, setPresetPatch, busy, inspectAssembly }) {
      const [query, setQuery] = useState('');
      const [groupFilter, setGroupFilter] = useState('');
      const [onlyChanged, setOnlyChanged] = useState(false);
      const [view, setView] = useState('groups');
      if (!snapshot) {
        return h('div', { className: 'dpm-loading' },
          h(Icon, { name: 'refresh', size: 20 }),
          h('span', null, '正在读取 skill 目录…'));
      }
      const data = snapshot.skills;
      const entries = data?.entries || [];
      const q = lowercase(query.trim());
      const groupTotals = new Map();
      for (const skill of entries) {
        const key = skill.sourceLabel || '来源未知';
        groupTotals.set(key, (groupTotals.get(key) || 0) + 1);
      }
      const skills = entries.filter(skill => {
        if (groupFilter && (skill.sourceLabel || '来源未知') !== groupFilter) return false;
        if (onlyChanged && !skill.edited && !skill.disabled) return false;
        if (!q) return true;
        return lowercase([skill.name, skill.sourceLabel || '', skill.provider || '', skill.description || '', skill.effectiveDescription || ''].join(' ')).includes(q);
      });
      const sorted = [...skills];
      if (view === 'desc') sorted.sort((a, b) => b.catalogTokens - a.catalogTokens);
      else if (view === 'asc') sorted.sort((a, b) => a.catalogTokens - b.catalogTokens);
      const groups = [];
      if (view === 'groups') {
        const map = new Map();
        for (const skill of sorted) {
          const key = skill.sourceLabel || '来源未知';
          if (!map.has(key)) map.set(key, []);
          map.get(key).push(skill);
        }
        groups.push(...map.entries());
      } else groups.push(['', sorted]);
      const toggleSkill = (name, checked) => {
        const off = new Set(preset.skillsOff || []);
        if (checked) off.delete(name); else off.add(name);
        setPresetPatch({ skillsOff: [...off].sort() });
      };
      const setGroup = (items, enabled) => {
        const off = new Set(preset.skillsOff || []);
        for (const skill of items) { if (enabled) off.delete(skill.name); else off.add(skill.name); }
        setPresetPatch({ skillsOff: [...off].sort() });
      };
      const setSkillEdit = (name, value) => {
        const next = { ...(preset.skillEdits || {}) };
        if (value === undefined) delete next[name]; else next[name] = value;
        setPresetPatch({ skillEdits: next });
      };
      const filtersActive = Boolean(query.trim() || groupFilter || onlyChanged);
      const clearFilters = () => { setQuery(''); setGroupFilter(''); setOnlyChanged(false); };
      const metric = (label, value, sub) => h('div', { className: 'dpm-metric' },
        h('span', { className: 'dpm-metric-label' }, label),
        h('div', { className: 'dpm-metric-value' }, value, sub && h('small', null, sub)));
      return h('div', { className: 'dpm-stack' },
        h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'sparkles' }), 'Skill 说明'),
              h('div', { className: 'dpm-panel-desc' },
                '管理 tool-skill 注入的持久 <available_skills> 目录；开关、说明改写与目录顺序写入当前预设，并作用于会话内模型看到的目录。')),
            h('div', { className: 'dpm-row' },
              h(Btn, { variant: 'small', icon: 'refresh', onClick: () => inspectAssembly(), disabled: busy }, '刷新'))),
          !snapshot.skills && h('div', { className: 'dpm-empty' },
            h(Icon, { name: 'info', size: 20 }),
            h('strong', null, '当前快照未收集 Skill 目录'),
            h('p', null, '点击“刷新”重新读取实时组装与 skill 注册表。')),
          data && data.available === false && h('div', { className: 'dpm-banner warn', style: { marginTop: 12 } },
            h('div', { className: 'dpm-banner-body' },
              h(Icon, { name: 'info', size: 15 }),
              h('div', { className: 'dpm-banner-text' }, data.reason || '当前组合未提供 Skill 注册表。'))),
          data && data.available !== false && h(React.Fragment, null,
            h('div', { className: 'dpm-ledger', style: { marginTop: 12 } },
              h('div', { className: 'dpm-ledger-top' },
                metric('模型可见 Skill', String(data.visibleCount ?? 0) + ' / ' + String(data.count ?? entries.length), ''),
                metric('目录条目 Token', num(data.catalogEntryTokens || 0), 'tokens'),
                metric('目录消息 Token', num(data.catalogTokens || 0), 'tokens'),
                metric('说明上限', String(data.descriptionMaxLength || 500), '字符')),
              h('div', { className: 'dpm-ledger-note' },
                (data.catalogNote || '') + (data.complete === false ? ' 本次发现不完整，仅列出已确认的 Skill。' : '')
                + (data.cwd ? ' 项目 Skill 查找目录：' + data.cwd : ''))),
            h('div', { className: 'dpm-divider' }),
            h('div', { className: 'dpm-toolbar dpm-order' },
              h('label', { className: 'dpm-field' },
                h('span', { className: 'dpm-field-label' }, '列表排序'),
                h('select', { className: 'dpm-select', value: view, onChange: e => setView(e.target.value) },
                  h('option', { value: 'groups' }, '按来源分组'),
                  h('option', { value: 'injected' }, '目录顺序'),
                  h('option', { value: 'desc' }, 'Token 多 → 少'),
                  h('option', { value: 'asc' }, 'Token 少 → 多'))),
              h('label', { className: 'dpm-field' },
                h('span', { className: 'dpm-field-label' }, '目录顺序'),
                h('select', {
                  className: 'dpm-select', value: preset.skillOrder || 'default',
                  onChange: e => setPresetPatch({ skillOrder: e.target.value }),
                },
                  h('option', { value: 'default' }, '跟随 DSH'),
                  h('option', { value: 'desc' }, 'Token 多 → 少'),
                  h('option', { value: 'asc' }, 'Token 少 → 多'))),
              h('span', { className: 'dpm-tiny' }, '按规范化后的说明行 Token 数排序；仅当前预设生效。')),
            h('div', { className: 'dpm-divider' }),
            h('div', { className: 'dpm-toolbar' },
              h('label', { className: 'dpm-search' },
                h(Icon, { name: 'search', size: 14 }),
                h('input', {
                  className: 'dpm-input', placeholder: '搜索 Skill 名称、来源或说明', value: query,
                  onChange: e => setQuery(e.target.value), 'aria-label': '搜索 Skill',
                })),
              h('select', {
                className: 'dpm-select', value: groupFilter, onChange: e => setGroupFilter(e.target.value),
                'aria-label': '按 Skill 来源分组筛选',
              },
                h('option', { value: '' }, '全部来源（' + entries.length + '）'),
                ...[...groupTotals.entries()].map(([group, count]) =>
                  h('option', { key: group, value: group }, group + '（' + count + '）'))),
              h('label', { className: 'dpm-check' },
                h('input', { type: 'checkbox', checked: onlyChanged, onChange: e => setOnlyChanged(e.target.checked) }), '仅修改'),
              h('span', { className: 'dpm-small' }, skills.length + ' 个 Skill'),
              filtersActive && h(Btn, { variant: 'ghost small', icon: 'x', onClick: clearFilters }, '清除筛选')),
            h('div', { style: { marginTop: 12 } },
              skills.length === 0
                ? h('div', { className: 'dpm-empty' },
                    h(Icon, { name: 'search', size: 22 }),
                    h('strong', null, '没有匹配的 Skill'),
                    h('p', null, '试试放宽搜索词、切换来源分组，或清除“仅修改”筛选。'))
                : groups.map(([groupName, items]) => {
                    const visibleCount = items.filter(skill => skill.modelInvocable && !skill.disabled).length;
                    return h('div', { key: 'skill:' + (groupName || 'all'), className: 'dpm-group' },
                      h('div', { className: 'dpm-group-head' },
                        h('div', { className: 'dpm-group-title' },
                          h('span', null, groupName || '筛选结果'),
                          h('span', { className: 'dpm-tiny' }, visibleCount + ' / ' + items.length + ' 个模型可见')),
                        h('div', { className: 'dpm-group-actions' },
                          h(Btn, { variant: 'small ghost', onClick: () => setGroup(items, true), disabled: busy }, '启用本组'),
                          h(Btn, { variant: 'small ghost', onClick: () => setGroup(items, false), disabled: busy }, '禁用本组'))),
                      items.map(skill => h(SkillRow, {
                        key: 'skill:' + preset.id + ':' + skill.name, snapshot, skill, preset,
                        onToggle: toggleSkill, onEditDescription: setSkillEdit, busy,
                      })));
                  })))));
    }

    function ExtrasTab({ preset, setPresetPatch, promptTokens }) {
      const text = preset.prompt || '';
      return h('div', { className: 'dpm-stack' },
        h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'wand' }), '追加系统提示词'),
              h('div', { className: 'dpm-panel-desc' },
                '这段文本会作为 prompt-manager:custom-prompt 固定在系统提示词末尾，不参与 Token 排序，也不经过变量插值。')),
            h('div', { className: 'dpm-row' },
              h(Badge, { tone: text ? 'info' : '' }, text ? '已追加' : '未追加'),
              text && h(Btn, {
                variant: 'small ghost', icon: 'x', disabled: !text,
                onClick: () => setPresetPatch({ prompt: '' }),
              }, '清空'))),
          h('textarea', {
            className: 'dpm-textarea', rows: 14, maxLength: 24000, value: text,
            placeholder: '可留空。适合写入只属于当前预设的补充约束、输出格式或工作约定。',
            onChange: e => setPresetPatch({ prompt: e.target.value }),
            'aria-label': '追加系统提示词',
          }),
          h('div', { className: 'dpm-row dpm-row-between', style: { marginTop: 8 } },
            h('span', { className: 'dpm-tiny' }, '字符上限 24,000 · 原样追加'),
            h('span', { className: 'dpm-small' },
              num(text.length) + ' / 24,000 字符 · ' + (promptTokens === null ? '…' : num(promptTokens)) + ' tokens')),
        ));
    }

    function DiagnosticsTab({ snapshot, preset, draft, setSessionOverride, clearSessionOverrides, liveSessions, inspectAssembly, busy }) {
      const overrides = Object.entries(draft?.sessionOverrides || {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      const live = new Set((liveSessions || []).map(item => item.key));
      const presets = draft?.presets || [];
      const changes = snapshot?.changes || [];
      const history = snapshot?.history || {};
      const errors = (snapshot?.sections || []).filter(section => section.renderedErrorAfter);
      const statusTone = snapshot?.sdkStatus === 'ready' || snapshot?.sdkStatus === 'native' ? 'ok'
        : snapshot?.sdkStatus === 'error' ? 'danger' : 'warn';
      const changeRow = change => h('div', { key: change.id, className: 'dpm-list-row' },
        h('div', { className: 'dpm-list-main' },
          h('strong', { className: 'dpm-item-name' }, change.id),
          h(Badge, {
            tone: change.status === 'withdrawn' || change.status === 'removed' ? 'warn' : 'info',
          }, changeStatusText(change.status))),
        h('div', { className: 'dpm-row' },
          h('span', { className: 'dpm-tiny' },
            num(change.beforeTokens) + ' → ' + num(change.afterTokens) + ' tokens'),
          h(Badge, {
            tone: change.deltaTokens > 0 ? 'warn' : change.deltaTokens < 0 ? 'ok' : '',
          }, (change.deltaTokens > 0 ? '+' : '') + num(change.deltaTokens))));
      const diffList = changes.length === 0
        ? h('div', { className: 'dpm-empty' },
            h(Icon, { name: 'check', size: 20 }),
            h('strong', null, '段落与原生组装一致'),
            h('p', null, '当前没有文本或顺序变化；SDK / 工具声明变化请在对应标签页查看 Token 统计。'))
        : h('div', { className: 'dpm-list' }, changes.map(changeRow));
      return h('div', { className: 'dpm-stack' },
        h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'shield' }), '运行诊断'),
              h('div', { className: 'dpm-panel-desc' },
                '检查当前草稿的实时组装结果、与原生组装的差异，以及历史提示词的生效方式。')),
            h('div', { className: 'dpm-row' },
              snapshot && h(Badge, { tone: statusTone }, sdkStatusText(snapshot.sdkStatus)),
              h(Btn, { variant: 'small', icon: 'refresh', onClick: () => inspectAssembly(preset), disabled: busy || !preset }, '重新检查'))),
          !snapshot
            ? h('div', { className: 'dpm-empty' },
                h(Icon, { name: 'refresh', size: 20 }),
                h('strong', null, '正在收集诊断信息'),
                h('p', null, '实时组装返回后会显示组装模式、Token 变化与历史行为。'))
            : h(React.Fragment, null,
                snapshot.transformError && h('div', { className: 'dpm-banner danger', style: { marginBottom: 12 } },
                  h('div', { className: 'dpm-banner-body' },
                    h(Icon, { name: 'alert', size: 15 }),
                    h('div', { className: 'dpm-banner-text' }, '变换异常，已保持原样：' + snapshot.transformError))),
                h('div', { className: 'dpm-kv' },
                  [['模式', modeText(snapshot.mode)], ['预设来源', presetSourceText(snapshot.presetSource)],
                    ['作用域', snapshot.scope?.label || '无作用域'], ['快照时间', timeText(snapshot.time)],
                    ['SDK 状态', sdkStatusText(snapshot.sdkStatus)], ['可见工具', String(snapshot.sdk?.visibleCount ?? 0)],
                    ['Token 统计', num(snapshot.totals?.afterTokens || 0)],
                    ['Token 口径', (snapshot.tokenizer?.library || 'gpt-tokenizer') + ' · ' + (snapshot.tokenizer?.encoding || 'o200k_base')],
                    ['段落数', String(snapshot.sections?.length || 0)],
                    ...(snapshot.skills?.available ? [['Skill 目录 Token', num(snapshot.skills.catalogTokens || 0)]] : [])]
                    .map(([label, value]) => h('div', { key: label, className: 'dpm-kv-item' },
                      h('span', { className: 'dpm-kv-label' }, label),
                      h('span', { className: 'dpm-kv-value' }, value)))),
          snapshot?.sdkReason && snapshot.sdkStatus !== 'ready' && h('div', { className: 'dpm-banner warn', style: { marginTop: 12 } },
            h('div', { className: 'dpm-banner-body' },
              h(Icon, { name: 'info', size: 15 }),
              h('div', { className: 'dpm-banner-text' }, snapshot.sdkReason))),
          errors.length > 0 && h('div', { className: 'dpm-banner danger', style: { marginTop: 12 } },
            h('div', { className: 'dpm-banner-body' },
              h(Icon, { name: 'alert', size: 15 }),
              h('div', { className: 'dpm-banner-text' },
                '有 ' + errors.length + ' 个段落变量解析失败，已回退原文：' + errors.map(item => item.id + ' · ' + item.renderedErrorAfter).join('；')))),
          h('div', { className: 'dpm-divider' }),
          h('div', { className: 'dpm-panel-title', style: { marginBottom: 8 } },
            h(Icon, { name: 'history' }), '历史提示词行为'),
          h('div', { className: 'dpm-banner' },
            h('div', { className: 'dpm-banner-body' },
              h(Icon, { name: 'info', size: 15 }),
              h('div', { className: 'dpm-banner-text' },
                history.note || '新会话会直接使用调整后的文本；已有会话中的旧指令可能在压缩重建前继续可见。'))),
          (history.updates || []).length > 0 && h('div', { className: 'dpm-list', style: { marginTop: 10 } },
            history.updates.map(update => h('div', { key: update.name + ':' + update.action, className: 'dpm-list-row' },
              h('div', { className: 'dpm-list-main' },
                h('strong', { className: 'dpm-item-name' }, update.name),
                h(Badge, { tone: 'warn' }, changeStatusText(update.action) || update.action),
                h('span', { className: 'dpm-tiny' }, num(update.oldTokens) + ' → ' + num(update.newTokens) + ' tokens'),
                update.oldTextRemains && h(Badge, { tone: 'warn' }, '旧文本仍在历史中'))))),
          h('div', { className: 'dpm-divider' }),
          h('div', { className: 'dpm-panel-title', style: { marginBottom: 8 } },
            h(Icon, { name: 'list' }), '与原生组装的段落差异 · ' + changes.length),
          diffList)),
        h('section', { className: 'dpm-panel' },
          h('div', { className: 'dpm-panel-head' },
            h('div', null,
              h('div', { className: 'dpm-panel-title' }, h(Icon, { name: 'store' }), '会话预设覆盖'),
              h('div', { className: 'dpm-panel-desc' },
                '为特定会话指定预设。修改会先写入当前草稿，点击“保存更改”后生效；也可在对话输入框下方直接切换。')),
            h('div', { className: 'dpm-row' },
              h(Badge, null, overrides.length + ' 个覆盖'),
              overrides.length > 0 && h(Btn, {
                variant: 'small danger', icon: 'trash', disabled: busy,
                onClick: clearSessionOverrides,
              }, '清除全部'))),
          overrides.length === 0
            ? h('div', { className: 'dpm-empty' },
                h(Icon, { name: 'store', size: 20 }),
                h('strong', null, '所有会话跟随新会话默认'),
                h('p', null, '在对话输入框下方选择一个预设，即可为那个会话添加只属于它的提示词配置。'))
            : h('div', { className: 'dpm-list' },
                overrides.map(([key, presetId]) => h('div', { key, className: 'dpm-list-row' },
                  h('div', { className: 'dpm-list-main' },
                    h('span', { className: 'dpm-session-key' }, key),
                    live.has(key) && h(Badge, { tone: 'ok' }, '运行中')),
                  h('div', { className: 'dpm-row' },
                    h('select', {
                      className: 'dpm-select', value: presetId, disabled: busy,
                      'aria-label': '会话预设 ' + key,
                      onChange: e => setSessionOverride(key, e.target.value),
                    }, presets.map(item => h('option', { key: item.id, value: item.id }, item.name))),
                    h(Btn, {
                      variant: 'small danger', icon: 'x', iconOnly: true, disabled: busy,
                      title: '移除此会话覆盖', 'aria-label': '移除会话覆盖 ' + key,
                      onClick: () => setSessionOverride(key, ''),
                    })))))),
        h('div', { className: 'dpm-tiny' },
          '仅修改提示词与工具声明文本：不改变工具执行、权限、审批或模型行为本身。'));
    }

    /** Compact session picker at the leading edge of the composer tool row. */
    function ComposerPresetSelect({ sessionId }) {
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const saving = useRef(false);
      const load = useCallback(async (clearError = true) => {
        try {
          const result = await api({});
          setData(result);
          if (clearError) setError('');
        } catch (e) { setError(e.message); }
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
      const key = 'session:' + sessionId;
      const override = state?.sessionOverrides?.[key] || '';
      const defaultPreset = presets.find(p => p.id === state?.activePreset) || presets[0];
      const save = async mutate => {
        if (saving.current) return;
        saving.current = true;
        setBusy(true); setError('');
        try {
          const fresh = await api({});
          const next = clone(fresh.state);
          mutate(next);
          const saved = await api({}, { expectedRevision: fresh.state.revision, state: next });
          setData({ ...fresh, state: saved.state, warning: saved.warning });
          notifyState();
        } catch (e) {
          setError(e.message);
          await load(false);
        } finally { saving.current = false; setBusy(false); }
      };
      const changeSession = event => {
        const value = event.target.value;
        save(next => {
          if (!next.sessionOverrides) next.sessionOverrides = {};
          if (value) next.sessionOverrides[key] = value; else delete next.sessionOverrides[key];
        });
      };
      return h(React.Fragment, null,
        h(Style),
        h('select', {
          className: 'dpm-preset-select' + (error ? ' error' : ''),
          value: override, onChange: changeSession, disabled: busy || !state,
          'aria-label': '当前会话提示词预设',
          'aria-invalid': error ? 'true' : undefined,
          title: error || (override
            ? '当前会话使用单独指定的提示词预设'
            : '当前会话跟随“设置 → 当前预设”中设为新会话默认的预设'),
        },
          h('option', { value: '' }, '跟随默认（' + (defaultPreset?.name || '原版') + '）'),
          presets.map(p => h('option', { key: p.id, value: p.id }, p.name))));
    }

    function presetSummary(p) {
      const summarize = (defKey, toolsKey) => {
        const def = p[defKey] || {};
        const tools = Object.keys(p[toolsKey] || {}).length;
        const allOn = def.description && def.parameters && def.output && tools === 0;
        const allOff = !def.description && !def.parameters && !def.output;
        return allOn ? '全开' : allOff ? (tools > 0 ? '仅开 ' + tools + ' 工具' : '全隐藏') : '自定义';
      };
      const parts = ['PTC ' + summarize('sdkDefault', 'tools'), 'Native ' + summarize('nativeDefault', 'nativeTools')];
      const edits = Object.keys(p.sectionEdits || {}).length;
      const off = (p.sectionsOff || []).length;
      if (edits > 0) parts.push(edits + ' 改写');
      if (off > 0) parts.push(off + ' 段落关闭');
      if (p.prompt) parts.push('有追加');
      if ((p.skillsOff || []).length > 0) parts.push((p.skillsOff || []).length + ' Skill 关闭');
      if (Object.keys(p.skillEdits || {}).length > 0) parts.push(Object.keys(p.skillEdits || {}).length + ' Skill 改写');
      if ((p.skillOrder || 'default') !== 'default') parts.push('Skill Token 排序');
      if ((p.promptOrder || 'default') !== 'default' || (p.ptcOrder || 'default') !== 'default' || (p.nativeOrder || 'default') !== 'default') {
        parts.push('Token 排序');
      }
      return parts.join(' · ');
    }

    function LoadingView({ error, onRetry }) {
      return h(React.Fragment, null,
        h(Style),
        h('section', { className: 'dpm-app' },
          h('div', { className: 'dpm-loading', style: { flex: 1 } },
            h(Icon, { name: error ? 'alert' : 'refresh', size: 24 }),
            h('strong', null, error ? '读取配置失败' : '正在读取配置…'),
            error && h('p', null, error),
            error && onRetry && h(Btn, { variant: 'primary', icon: 'refresh', onClick: onRetry }, '重试'))));
    }

    function Page() {
      const [server, setServer] = useState(null);
      const [saved, setSaved] = useState(null);
      const [draft, setDraft] = useState(null);
      const [editId, setEditId] = useState('original');
      const [snapshot, setSnapshot] = useState(null);
      const [mode, setMode] = useState('ptc');
      const [previewError, setPreviewError] = useState('');
      const [refresh, setRefresh] = useState(0);
      const [loadingPreview, setLoadingPreview] = useState(false);
      const inspectAssembly = () => setRefresh(n => n + 1);
      const [tab, setTab] = useState('prompt');
      const [busy, setBusy] = useState(false);
      const [status, setStatus] = useState('');
      const [error, setError] = useState('');
      const [newOpen, setNewOpen] = useState(false);
      const [newName, setNewName] = useState('');
      const [newBase, setNewBase] = useState('original');
      const [importError, setImportError] = useState('');
      const [presetQuery, setPresetQuery] = useState('');
      const alive = useRef(true);
      const abortRef = useRef(null);
      const lastTarget = useRef('');
      const fileRef = useRef(null);
      const preset = draft?.presets?.find(p => p.id === editId) || draft?.presets?.[0] || null;
      const promptTokens = useTokenCount(preset?.prompt || '');
      const dirty = Boolean(draft && saved && JSON.stringify(draft) !== JSON.stringify(saved));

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
          setEditId(data.state.activePreset);
          setSnapshot(null);
        } catch (e) {
          if (e.name !== 'AbortError') setError(e.message);
        } finally {
          if (alive.current) setBusy(false);
        }
      }, []);

      useEffect(() => {
        alive.current = true;
        loadInitial().then(() => {});
        return () => { alive.current = false; abortRef.current?.abort(); };
      }, [loadInitial]);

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
        if (value === undefined) delete next[name]; else next[name] = value;
        setPresetPatch({ sectionEdits: next });
      }, [preset, setPresetPatch]);

      const setSessionOverride = useCallback((key, presetId) => {
        setDraft(current => {
          if (!current) return current;
          const next = { ...(current.sessionOverrides || {}) };
          if (presetId) next[key] = presetId; else delete next[key];
          return { ...current, sessionOverrides: next };
        });
      }, []);

      const clearSessionOverrides = useCallback(() => {
        setDraft(current => current ? { ...current, sessionOverrides: {} } : current);
      }, []);

      const switchMode = next => {
        if (next === mode) return;
        setSnapshot(null);
        setMode(next);
      };

      // One request per change. Abort the previous request before the debounce
      // interval starts, so a late response cannot switch modes or revive a draft.
      useEffect(() => {
        if (!preset) return undefined;
        const target = JSON.stringify([preset.id, mode, refresh]);
        const immediate = lastTarget.current !== target;
        lastTarget.current = target;
        const controller = new AbortController();
        setLoadingPreview(true);
        setPreviewError('');
        if (immediate) setSnapshot(null);
        const timer = setTimeout(async () => {
          try {
            const result = await api({}, { action: 'inspect', mode, preset }, controller.signal);
            if (controller.signal.aborted) return;
            if (!result.ok) throw new Error(result.reason || '无法预览当前模式。');
            setSnapshot(result.snapshot);
          } catch (e) {
            if (!controller.signal.aborted) { setPreviewError(e.message); setSnapshot(null); }
          } finally {
            if (!controller.signal.aborted) setLoadingPreview(false);
          }
        }, immediate ? 0 : 250);
        return () => { clearTimeout(timer); controller.abort(); };
      }, [preset, mode, refresh]);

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
          if (e.status === 409) setStatus('配置已在别处更新，请重新载入后再编辑。');
        } finally { if (alive.current) setBusy(false); }
      }, [draft, saved]);

      useEffect(() => {
        const onKey = event => {
          if (!(event.ctrlKey || event.metaKey) || lowercase(event.key) !== 's') return;
          if (!dirty || busy || server?.warning) return;
          event.preventDefault();
          save();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [dirty, busy, server?.warning, save]);

      const repairConfig = useCallback(async () => {
        if (!window.confirm('将把损坏的配置文件改名备份，并恢复全部默认预设。继续修复？')) return;
        setBusy(true); setStatus(''); setError('');
        try {
          const data = await api({}, { action: 'repair' });
          if (!alive.current) return;
          setSaved(data.state);
          setDraft(clone(data.state));
          setEditId(data.state.activePreset);
          setServer(prev => ({ ...(prev || {}), state: data.state, warning: data.warning }));
          setStatus(data.backup ? '已备份损坏配置并恢复默认预设' : '配置正常，无需修复');
          notifyState();
        } catch (e) { setError(e.message); } finally { if (alive.current) setBusy(false); }
      }, []);

      const resetAll = useCallback(async () => {
        if (!saved || !window.confirm('恢复出厂预设将删除所有自定义预设、草稿和会话覆盖。建议先导出备份。继续恢复？')) return;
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
        if (!file || !saved || !window.confirm('导入将覆盖现有预设、草稿和会话覆盖。继续导入？')) return;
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
          const blob = new Blob([JSON.stringify(draft, null, 2) + '\n'], { type: 'application/json' });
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

      const uniquePresetName = (baseName, currentPresets) => {
        let name = baseName;
        let index = 2;
        while (currentPresets.some(p => lowercase(p.name) === lowercase(name))) {
          name = baseName + ' ' + index++;
        }
        return name;
      };

      const createFromBase = (base, requestedName) => {
        if (!draft || !base) return;
        const preferred = requestedName.trim() || (base.name.slice(0, 72) + ' 副本');
        const unique = uniquePresetName(preferred, draft.presets);
        const id = 'preset-' + (globalThis.crypto?.randomUUID?.() || (Date.now() + '-' + Math.random().toString(36).slice(2))).slice(0, 36);
        const next = { ...clone(base), id, name: unique };
        setDraft({ ...draft, presets: [...draft.presets, next] });
        setEditId(id);
        setNewOpen(false);
        setNewName('');
        setStatus('已从“' + base.name + '”创建“' + unique + '”（未保存）');
      };

      const addInherited = () => {
        if (!draft) return;
        const base = newBase.startsWith('template:')
          ? server.templates.find(p => p.id === newBase.slice(9))
          : draft.presets.find(p => p.id === newBase) || preset;
        createFromBase(base, newName);
      };

      const duplicatePreset = () => {
        if (!preset) return;
        createFromBase(preset, preset.name.slice(0, 72) + ' 副本');
      };

      const removePreset = () => {
        if (!draft || !preset || preset.id === 'original') return;
        if (!window.confirm('删除预设“' + preset.name + '”？引用它的会话覆盖也会一并移除，保存后生效。')) return;
        const nextPresets = draft.presets.filter(p => p.id !== preset.id);
        const nextOverrides = {};
        for (const [key, value] of Object.entries(draft.sessionOverrides || {})) {
          if (value !== preset.id) nextOverrides[key] = value;
        }
        setDraft({
          ...draft, presets: nextPresets,
          activePreset: draft.activePreset === preset.id ? 'original' : draft.activePreset,
          sessionOverrides: nextOverrides,
        });
        setEditId('original');
        setStatus('已删除预设（未保存）');
      };

      const resetPreset = () => {
        if (!preset) return;
        const template = server.templates.find(t => t.id === preset.id) || server.templates[0];
        setPresetPatch({ ...clone(template), id: preset.id, name: preset.name, description: preset.description || '' });
        setStatus('已重置此预设（未保存）');
      };

      if (!draft || !saved || !preset) {
        return h(LoadingView, { error, onRetry: loadInitial });
      }
      const warning = server?.warning || '';
      const presets = draft.presets;
      const filteredPresets = presets.filter(p => {
        if (!presetQuery.trim()) return true;
        const haystack = lowercase([p.name, p.description || '', presetSummary(p)].join(' '));
        return haystack.includes(lowercase(presetQuery.trim()));
      });
      const isTemplate = Boolean(server.templates?.some(t => t.id === preset.id));
      const tabs = [
        { id: 'prompt', label: '系统提示词', icon: 'layers', count: snapshot?.sections?.length },
        { id: 'sdk', label: mode === 'native' ? '原生工具' : 'SDK 声明', icon: mode === 'native' ? 'sliders' : 'terminal', count: snapshot?.sdk?.toolCount },
        { id: 'skills', label: 'Skill 说明', icon: 'sparkles', count: snapshot?.skills?.visibleCount },
        { id: 'extras', label: '追加提示词', icon: 'wand', count: promptTokens || undefined },
        { id: 'diagnostics', label: '诊断与会话', icon: 'shield', count: snapshot?.changes?.length || undefined },
      ];
      const trashIcon = 'trash';
      const statusClass = loadingPreview ? 'loading' : dirty ? 'dirty' : 'ok';
      const statusLabel = loadingPreview ? '预览更新中…' : dirty ? '有未保存更改' : status || '已保存';
      const appProps = { className: 'dpm-app', 'aria-busy': busy ? 'true' : undefined };
      if (busy) appProps.inert = 'inert';
      return h('section', appProps,
        h(Style),
        h('aside', { className: 'dpm-side' },
          h('div', { className: 'dpm-side-head' },
            h('div', { className: 'dpm-brand' },
              h('span', { className: 'dpm-brand-mark' }, h(PanelIcon, { size: 17 })),
              h('div', null,
                h('div', { className: 'dpm-brand-title' }, TITLE),
                h('div', { className: 'dpm-brand-sub' }, VERSION_LABEL + ' · 工作台'))),
            h(Badge, null, presets.length + ' 个预设')),
          h('div', { className: 'dpm-side-tools' },
            h('label', { className: 'dpm-search' },
              h(Icon, { name: 'search', size: 14 }),
              h('input', {
                className: 'dpm-input', placeholder: '搜索预设', value: presetQuery,
                onChange: e => setPresetQuery(e.target.value), 'aria-label': '搜索预设',
              })),
            h(Btn, {
              variant: 'primary icon', icon: 'plus', iconOnly: true, title: '新建预设', 'aria-label': '新建预设',
              disabled: presets.length >= 64, onClick: () => { setNewBase(preset.id); setNewName(''); setNewOpen(v => !v); },
            })),
          newOpen && h('div', { className: 'dpm-newbox' },
            h('input', {
              className: 'dpm-input', placeholder: '新预设名称', maxLength: 80, value: newName,
              onChange: e => setNewName(e.target.value), 'aria-label': '新预设名称',
            }),
            h('select', {
              className: 'dpm-select', value: newBase, onChange: e => setNewBase(e.target.value),
              'aria-label': '继承来源预设',
            },
              h('optgroup', { label: '内置模板' }, server.templates.map(p =>
                h('option', { key: p.id, value: 'template:' + p.id }, '模板 · ' + p.name))),
              h('optgroup', { label: '已有预设' }, presets.map(p =>
                h('option', { key: p.id, value: p.id }, '继承 · ' + p.name)))),
            h('div', { className: 'dpm-row' },
              h(Btn, { variant: 'primary small', onClick: addInherited }, '创建'),
              h(Btn, { variant: 'small ghost', onClick: () => setNewOpen(false) }, '取消'))),
          h('div', { className: 'dpm-preset-list' },
            filteredPresets.length === 0
              ? h('div', { className: 'dpm-tiny', style: { padding: '8px 6px' } }, '没有匹配的预设')
              : filteredPresets.map(p => h('button', {
                key: p.id, type: 'button',
                className: 'dpm-preset-item' + (p.id === preset.id ? ' on' : ''),
                onClick: () => { setEditId(p.id); setStatus(''); },
              },
                h('div', { className: 'dpm-preset-head' },
                  h('span', { className: 'dpm-preset-dot' }),
                  h('span', { className: 'dpm-preset-name', title: p.name }, p.name),
                  p.id === draft.activePreset && h(Badge, { tone: 'info' }, '默认')),
                p.description && h('div', { className: 'dpm-preset-desc' }, p.description),
                h('div', { className: 'dpm-preset-meta' }, presetSummary(p))))),
          h('div', { className: 'dpm-side-section' },
            h('div', { className: 'dpm-side-section-title' }, '当前预设'),
            h('label', { className: 'dpm-side-field' },
              h('span', null, '名称'),
              h('input', {
                className: 'dpm-input', value: preset.name, maxLength: 80,
                onChange: e => setPresetPatch({ name: e.target.value }), 'aria-label': '预设名称',
              })),
            h('label', { className: 'dpm-side-field' },
              h('span', null, '说明'),
              h('input', {
                className: 'dpm-input', value: preset.description || '', maxLength: 240,
                placeholder: '一句话说明这个预设的取舍',
                onChange: e => setPresetPatch({ description: e.target.value }), 'aria-label': '预设说明',
              })),
            h('div', { className: 'dpm-side-actions' },
              h(Btn, {
                variant: 'small', icon: 'check', disabled: draft.activePreset === preset.id,
                title: '仅影响新建会话及跟随默认的会话；保存更改后生效',
                onClick: () => setDraft({ ...draft, activePreset: preset.id }),
              }, draft.activePreset === preset.id ? '已是新会话默认' : '设为新会话默认'),
              h(Btn, { variant: 'small', icon: 'duplicate', onClick: duplicatePreset, disabled: presets.length >= 64 }, '复制'),
              h(Btn, { variant: 'small', icon: 'undo', onClick: resetPreset, title: '用内置模板或原版覆盖当前草稿' }, isTemplate ? '重置' : '还原模板'),
              h(Btn, { variant: 'small danger', icon: trashIcon, disabled: preset.id === 'original', onClick: removePreset }, '删除'))),
          h('div', { className: 'dpm-side-section' },
            h('div', { className: 'dpm-side-section-title' }, '配置与数据'),
            h('div', { className: 'dpm-side-actions' },
              h(Btn, { variant: 'small', icon: 'upload', onClick: () => fileRef.current?.click(), disabled: busy || !!warning }, '导入'),
              h('input', { ref: fileRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: importFile }),
              h(Btn, { variant: 'small', icon: 'download', onClick: exportJson, disabled: busy }, '导出'),
              h(Btn, { variant: 'small danger', icon: 'refresh', onClick: resetAll, disabled: busy || !!warning }, '恢复出厂')))),
        h('main', { className: 'dpm-main' },
          h('header', { className: 'dpm-topbar' },
            h('div', { className: 'dpm-heading' },
              h('div', { className: 'dpm-title-row' },
                h('strong', { className: 'dpm-title' }, preset.name || '未命名预设'),
                h('div', { className: 'dpm-mode', 'aria-label': '工具模式' },
                  [['ptc', 'terminal', 'PTC'], ['native', 'sliders', 'Native']].map(([id, icon, label]) =>
                    h('button', {
                      key: id, type: 'button', 'aria-pressed': mode === id, onClick: () => switchMode(id),
                    }, h(Icon, { name: icon, size: 13 }), label)))),
              h('div', { className: 'dpm-heading-sub' },
                preset.description || '未填写预设说明；可在左侧“当前预设”中补充。')),
            h('div', { className: 'dpm-top-actions' },
              h('span', { role: 'status', className: 'dpm-status ' + statusClass }, statusLabel),
              dirty && h(Btn, {
                variant: 'ghost', icon: 'undo', disabled: busy,
                onClick: () => { setDraft(clone(saved)); setEditId(saved.activePreset); setStatus('已放弃修改'); },
              }, '放弃'),
              h(Btn, {
                variant: 'primary', icon: 'save', onClick: save, disabled: busy || !dirty || !!warning,
                title: '保存更改（Ctrl / Cmd + S）',
              }, '保存更改'))),
          (error || importError || warning) && h('div', { className: 'dpm-banner danger', role: 'alert', style: { margin: '0 24px 12px' } },
            h('div', { className: 'dpm-banner-body' },
              h(Icon, { name: 'alert', size: 16 }),
              h('div', { className: 'dpm-banner-text' }, error || importError || warning)),
            h('div', { className: 'dpm-row' },
              warning && h(Btn, { variant: 'danger small', icon: 'shield', onClick: repairConfig, disabled: busy }, '备份并重置配置'),
              error && h(Btn, {
                variant: 'small', icon: 'refresh', onClick: () => {
                  if (!dirty || window.confirm('重新载入将放弃当前草稿，继续？')) loadInitial();
                },
              }, '重新载入'))),
          h('nav', { className: 'dpm-tabs', role: 'tablist', 'aria-label': '提示词工作区' },
            tabs.map(item => h('button', {
              key: item.id, type: 'button', role: 'tab', 'aria-selected': tab === item.id,
              className: 'dpm-tab' + (tab === item.id ? ' on' : ''), onClick: () => setTab(item.id),
            },
              h(Icon, { name: item.icon, size: 14 }),
              h('span', null, item.label),
              item.count !== undefined && item.count !== null && h('span', { className: 'dpm-tab-count' }, num(item.count))))),
          h('div', { className: 'dpm-body' },
            previewError && h('div', { role: 'alert', className: 'dpm-banner danger', style: { marginBottom: 12 } },
              h('div', { className: 'dpm-banner-body' },
                h(Icon, { name: 'alert', size: 15 }),
                h('div', { className: 'dpm-banner-text' }, previewError)),
              h(Btn, { variant: 'small', icon: 'refresh', onClick: inspectAssembly }, '重试')),
            !previewError && tab === 'prompt' && h(PromptTab, {
              snapshot, preset, setPresetPatch, onEditText: setSectionEdit, busy, inspectAssembly,
            }),
            !previewError && tab === 'sdk' && h(SdkTab, {
              key: mode, snapshot, preset, setPresetPatch, busy, inspectAssembly, mode,
            }),
            !previewError && tab === 'skills' && h(SkillTab, {
              snapshot, preset, setPresetPatch, busy, inspectAssembly,
            }),
            tab === 'extras' && h(ExtrasTab, { preset, setPresetPatch, promptTokens }),
            tab === 'diagnostics' && h(DiagnosticsTab, {
              snapshot, preset, draft, setSessionOverride, clearSessionOverrides,
              liveSessions: server?.liveSessions || [], inspectAssembly, busy,
            }))));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', function* () {
          yield ctx.slots.register({ name: 'main', key: PANEL_ID }, Page);
          yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 25,
            label: () => TITLE,
          }, PanelIcon));
        });
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'prompt-manager-presets',
          order: 0,
        }, ComposerPresetSelect));
      },
    };
  },
});
