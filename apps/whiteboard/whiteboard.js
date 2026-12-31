const PRISTINE_LAUNCHER_HTML = '';
    let jumpSpotlight = null;
    const openCardJumpDrawers = new Set();
    const STATUS_MAP = {
      idea: { label: '想法', ico: 'lightbulb', cls: 'st-idea', color: '#64748B' },
      open: { label: '待确认', ico: 'alert-circle', cls: 'st-open', color: '#DC2626' },
      discussing: { label: '讨论中', ico: 'message-circle', cls: 'st-discussing', color: '#D97706' },
      confirmed: { label: '已确认', ico: 'check-circle', cls: 'st-confirmed', color: '#059669' },
      code: { label: '源码核实', ico: 'code', cls: 'st-code', color: '#2563EB' },
      img: { label: '贴图', ico: 'image', cls: 'st-img', color: '#7C3AED' }
    };
    function renderStatusBadge(st) {
      const s = st || STATUS_MAP.idea;
      return `${wbIcon(s.ico || 'lightbulb', 12)}<span>${s.label}</span>`;
    }
    const STATUS_CYCLE = ['idea', 'open', 'discussing', 'confirmed'];
    function getStatusDefaultColor(st) { return (STATUS_MAP[st] && STATUS_MAP[st].color) || '#64748B'; }
    const BRANCH_COLORS = { 'mm-biz': '#2563EB', 'mm-tech': '#059669', 'mm-risk': '#D97706' };

    /* ==================== UNIFIED CUSTOM COLOR PALETTE ENGINE ==================== */
    const CUSTOM_PALETTE_KEY = 'wb_pref_custom_palette_v1';
    const LEGACY_COLOR_HEX = {
      white: '#FFFFFF', slate: '#64748B', blue: '#2563EB', indigo: '#4F46E5',
      purple: '#7C3AED', pink: '#DB2777', rose: '#E11D48', red: '#DC2626',
      orange: '#EA580C', amber: '#D97706', yellow: '#EAB308', lime: '#65A30D',
      green: '#059669', teal: '#0D9488', cyan: '#0891B2', sky: '#0284C7',
      todo: '#64748B', doing: '#2563EB', done: '#059669', risk: '#DC2626'
    };
    const PRESET_COLORS = [
      '#2563EB', '#4F46E5', '#7C3AED', '#C026D3', '#DB2777', '#DC2626', '#EA580C', '#D97706',
      '#EAB308', '#65A30D', '#16A34A', '#059669', '#0D9488', '#0891B2', '#0284C7', '#475569'
    ];
    let savedCustomColors = [];
    try {
      const rawPal = wbStoreGet(CUSTOM_PALETTE_KEY);
      if (rawPal) { const arr = JSON.parse(rawPal); if (Array.isArray(arr)) savedCustomColors = arr; }
    } catch (e) {}

    function saveCustomPalette() {
      wbStoreSet(CUSTOM_PALETTE_KEY, JSON.stringify(savedCustomColors.slice(0, 16)));
    }
    function normalizeHex(val, fallback = '#2563EB') {
      if (!val) return fallback;
      const s = String(val).trim();
      if (LEGACY_COLOR_HEX[s.toLowerCase()]) return LEGACY_COLOR_HEX[s.toLowerCase()];
      const m3 = s.match(/^#?([0-9a-fA-F]{3})$/);
      if (m3) return '#' + m3[1].split('').map(ch => ch + ch).join('').toUpperCase();
      const m6 = s.match(/^#?([0-9a-fA-F]{6})$/);
      if (m6) return '#' + m6[1].toUpperCase();
      return fallback;
    }
    function hexToRgb(hex) {
      const h = normalizeHex(hex, '#2563EB').slice(1);
      return { r: parseInt(h.slice(0,2), 16), g: parseInt(h.slice(2,4), 16), b: parseInt(h.slice(4,6), 16) };
    }
    function hexRgba(hex, a) {
      const { r, g, b } = hexToRgb(hex);
      return `rgba(${r}, ${g}, ${b}, ${a})`;
    }
    function mixWhite(hex, ratio) {
      const { r, g, b } = hexToRgb(hex);
      const mr = Math.round(r * ratio + 255 * (1 - ratio));
      const mg = Math.round(g * ratio + 255 * (1 - ratio));
      const mb = Math.round(b * ratio + 255 * (1 - ratio));
      return `rgb(${mr}, ${mg}, ${mb})`;
    }
    function darkenHex(hex, factor = 0.72) {
      const { r, g, b } = hexToRgb(hex);
      const dr = Math.max(0, Math.round(r * factor));
      const dg = Math.max(0, Math.round(g * factor));
      const db = Math.max(0, Math.round(b * factor));
      return `rgb(${dr}, ${dg}, ${db})`;
    }
    function isLightHex(hex) {
      const { r, g, b } = hexToRgb(hex);
      return (r * 299 + g * 587 + b * 114) / 1000 > 175;
    }

    const pickerValues = { card: '#EAB308', frame: '#64748B', ganttTask: '#2563EB', ganttHead: '#0F172A', edge: '#7C3AED', text: '#2563EB', note: '#0F172A', table: '#1E293B', flow: '#2563EB', tlHead: '#2563EB', tlNode: '#2563EB', todoHead: '#059669' };
    let tlNodeUseCustomColor = false;
    let qhlEnabled = true, qJumpIdx = 0;
    let modalTextStyle = 'banner', modalTextSize = 'lg', modalTextAlign = 'left', modalNoteSize = 'md', modalNoteBg = 'transparent', modalFlowShape = 'step', modalEdgeStyle = 'dashed';

    function renderColorPicker(slot, containerId, includeWhite = false) {
      const el = document.getElementById(containerId);
      if (!el) return;
      const cur = normalizeHex(pickerValues[slot], '#2563EB');
      pickerValues[slot] = cur;
      const presets = includeWhite ? ['#FFFFFF', ...PRESET_COLORS] : PRESET_COLORS;
      el.innerHTML = `
        <div class="cp-wrap">
          <div class="swatches">
            ${presets.map(hx => `
              <div class="swatch ${cur === hx ? 'active' : ''}" style="background:${hx};" title="${hx}"
                   onclick="selectPickerColor('${slot}', '${containerId}', '${hx}', ${includeWhite})"></div>
            `).join('')}
          </div>
          <div class="cp-custom-row">
            <input type="color" class="cp-native" value="${cur}" title="打开系统取色器任意选色"
                   oninput="selectPickerColor('${slot}', '${containerId}', this.value, ${includeWhite}, true)" />
            <div class="cp-preview" style="background:${cur};"></div>
            <input type="text" class="cp-hex" value="${cur}" maxlength="7" placeholder="#RRGGBB"
                   onchange="selectPickerColor('${slot}', '${containerId}', this.value, ${includeWhite})" />
            <button type="button" class="tbtn" style="padding:4px 9px; font-size:11.5px;"
                    onclick="pinCustomColor('${slot}', '${containerId}', ${includeWhite})">+ 收藏到我的色板</button>
          </div>
          ${savedCustomColors.length ? `
            <div class="cp-saved-wrap">
              <div class="cp-saved-hd"><span>我的自定义收藏色（全局通用）</span><span>悬停点 × 可删</span></div>
              <div class="swatches">
                ${savedCustomColors.map(hx => `
                  <div class="swatch ${cur === hx ? 'active' : ''}" style="background:${hx};" title="${hx}"
                       onclick="selectPickerColor('${slot}', '${containerId}', '${hx}', ${includeWhite})">
                    <button type="button" class="swatch-del" onclick="event.stopPropagation(); removeCustomColor('${hx}', '${slot}', '${containerId}', ${includeWhite})">×</button>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }

    window.selectPickerColor = function(slot, containerId, rawVal, includeWhite, fromNative = false) {
      const hx = normalizeHex(rawVal, pickerValues[slot]);
      pickerValues[slot] = hx;
      if (fromNative) {
        const el = document.getElementById(containerId);
        if (el) {
          const prev = el.querySelector('.cp-preview'); if (prev) prev.style.background = hx;
          const hexInp = el.querySelector('.cp-hex'); if (hexInp) hexInp.value = hx;
          el.querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.title === hx));
        }
      } else {
        renderColorPicker(slot, containerId, includeWhite);
      }
    };
    window.pinCustomColor = function(slot, containerId, includeWhite) {
      const hx = normalizeHex(pickerValues[slot], '#2563EB');
      if (!savedCustomColors.includes(hx)) {
        savedCustomColors.unshift(hx);
        saveCustomPalette();
        renderColorPicker(slot, containerId, includeWhite);
        toast(`已收藏自定义色 ${hx}（分组框/卡片/甘特图/连线通用）`);
      } else {
        toast(`色板中已有 ${hx}`);
      }
    };
    window.removeCustomColor = function(hx, slot, containerId, includeWhite) {
      savedCustomColors = savedCustomColors.filter(x => x !== hx);
      saveCustomPalette();
      renderColorPicker(slot, containerId, includeWhite);
    };
    window.syncGanttStatusColor = function(statusVal) {
      pickerValues.ganttTask = normalizeHex(statusVal, '#2563EB');
      renderColorPicker('ganttTask', 'cp-gantt-task', false);
    };

    function _isoTodayOffset(days) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() + (days || 0));
      const p = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    const _DEMO_IMG_DATA = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MDAiIGhlaWdodD0iMjAwIiB2aWV3Qm94PSIwIDAgNjAwIDIwMCI+CiAgPGRlZnM+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImJnIiB4MT0iMCIgeTE9IjAiIHgyPSIxIiB5Mj0iMSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNGOEZBRkMiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjRUZGNkZGIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPG1hcmtlciBpZD0iYXJyIiB2aWV3Qm94PSIwIDAgMTAgMTAiIHJlZlg9IjgiIHJlZlk9IjUiIG1hcmtlcldpZHRoPSI2IiBtYXJrZXJIZWlnaHQ9IjYiIG9yaWVudD0iYXV0byI+CiAgICAgIDxwYXRoIGQ9Ik0gMCAxIEwgMTAgNSBMIDAgOSB6IiBmaWxsPSIjNjQ3NDhCIi8+CiAgICA8L21hcmtlcj4KICA8L2RlZnM+CiAgPHJlY3Qgd2lkdGg9IjYwMCIgaGVpZ2h0PSIyMDAiIHJ4PSIxNCIgZmlsbD0idXJsKCNiZykiIHN0cm9rZT0iI0NCRDVFMSIgc3Ryb2tlLXdpZHRoPSIxLjUiLz4KICA8dGV4dCB4PSIyNCIgeT0iMzQiIGZvbnQtZmFtaWx5PSItYXBwbGUtc3lzdGVtLEJsaW5rTWFjU3lzdGVtRm9udCxQaW5nRmFuZyBTQyxzYW5zLXNlcmlmIiBmb250LXNpemU9IjE0IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjMEYxNzJBIj7mgJ3nu7Tnmb3mnb/mjqjojZDnlKjms5Ugwrcg5Zub5q2l5LuO5oOz5rOV5Yiw6JC95ZywPC90ZXh0PgogIDx0ZXh0IHg9IjU3NiIgeT0iMzQiIHRleHQtYW5jaG9yPSJlbmQiIGZvbnQtZmFtaWx5PSItYXBwbGUtc3lzdGVtLEJsaW5rTWFjU3lzdGVtRm9udCxQaW5nRmFuZyBTQyxzYW5zLXNlcmlmIiBmb250LXNpemU9IjExIiBmaWxsPSIjNjQ3NDhCIj7ngrnlh7vlj7PkuIrop5LjgIzlpKflm77jgI3lj6/pq5jmuIXnvKnmlL48L3RleHQ+CgogIDxyZWN0IHg9IjI0IiB5PSI1NiIgd2lkdGg9IjExOCIgaGVpZ2h0PSIxMTQiIHJ4PSIxMiIgZmlsbD0iI0ZGRkZGRiIgc3Ryb2tlPSIjMjU2M0VCIiBzdHJva2Utd2lkdGg9IjEuOCIvPgogIDxyZWN0IHg9IjI0IiB5PSI1NiIgd2lkdGg9IjExOCIgaGVpZ2h0PSIyOCIgcng9IjEwIiBmaWxsPSIjMjU2M0VCIi8+CiAgPHRleHQgeD0iODMiIHk9Ijc1IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iLWFwcGxlLXN5c3RlbSxCbGlua01hY1N5c3RlbUZvbnQsUGluZ0ZhbmcgU0Msc2Fucy1zZXJpZiIgZm9udC1zaXplPSIxMiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+MDEgwrcg5Y+R5pWj5p6E5oCdPC90ZXh0PgogIDx0ZXh0IHg9IjgzIiB5PSIxMDYiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSItYXBwbGUtc3lzdGVtLEJsaW5rTWFjU3lzdGVtRm9udCxQaW5nRmFuZyBTQyxzYW5zLXNlcmlmIiBmb250LXNpemU9IjEyIiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjMUUyOTNCIj7mgJ3nu7Tlr7zlm74gLyDljaHniYc8L3RleHQ+CiAgPHRleHQgeD0iODMiIHk9IjEyOCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTAuNSIgZmlsbD0iIzY0NzQ4QiI+VGFiIOW7tuWxleWIhuaUrzwvdGV4dD4KICA8dGV4dCB4PSI4MyIgeT0iMTQ2IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iLWFwcGxlLXN5c3RlbSxCbGlua01hY1N5c3RlbUZvbnQsUGluZ0ZhbmcgU0Msc2Fucy1zZXJpZiIgZm9udC1zaXplPSIxMC41IiBmaWxsPSIjNjQ3NDhCIj7otLTlm77mlLbpm4bngbXmhJ88L3RleHQ+CgogIDxsaW5lIHgxPSIxNDUiIHkxPSIxMTMiIHgyPSIxNjUiIHkyPSIxMTMiIHN0cm9rZT0iIzY0NzQ4QiIgc3Ryb2tlLXdpZHRoPSIxLjgiIG1hcmtlci1lbmQ9InVybCgjYXJyKSIvPgoKICA8cmVjdCB4PSIxNjkiIHk9IjU2IiB3aWR0aD0iMTE4IiBoZWlnaHQ9IjExNCIgcng9IjEyIiBmaWxsPSIjRkZGRkZGIiBzdHJva2U9IiM3QzNBRUQiIHN0cm9rZS13aWR0aD0iMS44Ii8+CiAgPHJlY3QgeD0iMTY5IiB5PSI1NiIgd2lkdGg9IjExOCIgaGVpZ2h0PSIyOCIgcng9IjEwIiBmaWxsPSIjN0MzQUVEIi8+CiAgPHRleHQgeD0iMjI4IiB5PSI3NSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPjAyIMK3IOe7k+aehOais+eQhjwvdGV4dD4KICA8dGV4dCB4PSIyMjgiIHk9IjEwNiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiMxRTI5M0IiPua1geeoi+WbviAvIOihqOagvDwvdGV4dD4KICA8dGV4dCB4PSIyMjgiIHk9IjEyOCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTAuNSIgZmlsbD0iIzY0NzQ4QiI+5YiG5Yy65qGG5b2S57uE5pW055CGPC90ZXh0PgogIDx0ZXh0IHg9IjIyOCIgeT0iMTQ2IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iLWFwcGxlLXN5c3RlbSxCbGlua01hY1N5c3RlbUZvbnQsUGluZ0ZhbmcgU0Msc2Fucy1zZXJpZiIgZm9udC1zaXplPSIxMC41IiBmaWxsPSIjNjQ3NDhCIj7ov57nur/nkIbmuIXkvp3otZY8L3RleHQ+CgogIDxsaW5lIHgxPSIyOTAiIHkxPSIxMTMiIHgyPSIzMTAiIHkyPSIxMTMiIHN0cm9rZT0iIzY0NzQ4QiIgc3Ryb2tlLXdpZHRoPSIxLjgiIG1hcmtlci1lbmQ9InVybCgjYXJyKSIvPgoKICA8cmVjdCB4PSIzMTQiIHk9IjU2IiB3aWR0aD0iMTE4IiBoZWlnaHQ9IjExNCIgcng9IjEyIiBmaWxsPSIjRkZGRkZGIiBzdHJva2U9IiNEOTc3MDYiIHN0cm9rZS13aWR0aD0iMS44Ii8+CiAgPHJlY3QgeD0iMzE0IiB5PSI1NiIgd2lkdGg9IjExOCIgaGVpZ2h0PSIyOCIgcng9IjEwIiBmaWxsPSIjRDk3NzA2Ii8+CiAgPHRleHQgeD0iMzczIiB5PSI3NSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPjAzIMK3IOS8muiuruaLjeadvzwvdGV4dD4KICA8dGV4dCB4PSIzNzMiIHk9IjEwNiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiMxRTI5M0IiPumXruWPpeaguOWvuSAvIOaLjeadvzwvdGV4dD4KICA8dGV4dCB4PSIzNzMiIHk9IjEyOCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTAuNSIgZmlsbD0iIzY0NzQ4QiI+5ryU56S65qih5byP6aOe6ZWc5rGH5oqlPC90ZXh0PgogIDx0ZXh0IHg9IjM3MyIgeT0iMTQ2IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iLWFwcGxlLXN5c3RlbSxCbGlua01hY1N5c3RlbUZvbnQsUGluZ0ZhbmcgU0Msc2Fucy1zZXJpZiIgZm9udC1zaXplPSIxMC41IiBmaWxsPSIjNjQ3NDhCIj7loavnu5PorrrkuIDplK7nv7vnu788L3RleHQ+CgogIDxsaW5lIHgxPSI0MzUiIHkxPSIxMTMiIHgyPSI0NTUiIHkyPSIxMTMiIHN0cm9rZT0iIzY0NzQ4QiIgc3Ryb2tlLXdpZHRoPSIxLjgiIG1hcmtlci1lbmQ9InVybCgjYXJyKSIvPgoKICA8cmVjdCB4PSI0NTkiIHk9IjU2IiB3aWR0aD0iMTE4IiBoZWlnaHQ9IjExNCIgcng9IjEyIiBmaWxsPSIjRkZGRkZGIiBzdHJva2U9IiMwNTk2NjkiIHN0cm9rZS13aWR0aD0iMS44Ii8+CiAgPHJlY3QgeD0iNDU5IiB5PSI1NiIgd2lkdGg9IjExOCIgaGVpZ2h0PSIyOCIgcng9IjEwIiBmaWxsPSIjMDU5NjY5Ii8+CiAgPHRleHQgeD0iNTE4IiB5PSI3NSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPjA0IMK3IOaOkuacn+W9kuahozwvdGV4dD4KICA8dGV4dCB4PSI1MTgiIHk9IjEwNiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiMxRTI5M0IiPuW+heWKniAvIOeUmOeJueWbvjwvdGV4dD4KICA8dGV4dCB4PSI1MTgiIHk9IjEyOCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9Ii1hcHBsZS1zeXN0ZW0sQmxpbmtNYWNTeXN0ZW1Gb250LFBpbmdGYW5nIFNDLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTAuNSIgZmlsbD0iIzY0NzQ4QiI+5pe26Ze057q/6Lef6Liq6IqC54K5PC90ZXh0PgogIDx0ZXh0IHg9IjUxOCIgeT0iMTQ2IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iLWFwcGxlLXN5c3RlbSxCbGlua01hY1N5c3RlbUZvbnQsUGluZ0ZhbmcgU0Msc2Fucy1zZXJpZiIgZm9udC1zaXplPSIxMC41IiBmaWxsPSIjNjQ3NDhCIj7lpI3liLYgTUQgLyDlr7wgUERGPC90ZXh0Pgo8L3N2Zz4=';
    const _DEMO_DOC_DATA = 'data:text/markdown;base64,IyDmgJ3nu7Tnmb3mnb8gwrcg5L2/55So6YCf5p+l5omL5YaMCgo+IOi/meaYr+S4gOS7veWGhee9ruWcqOOAjOmZhOS7tuaWh+S7tuWNoeeJh+OAjemHjOeahOekuuS+iyBNYXJrZG93biDmlofmoaPjgILlubPml7bmi5blhaUgUERG44CBV29yZOOAgUV4Y2Vs44CBUFBU44CBTWFya2Rvd24g5oiWIFpJUCDliLDnlLvluIPml7bvvIzkuZ/kvJrnlJ/miJDlkIzmoLfnmoTmlofku7bljaHniYflubblrZjlhaUgTG9uZ2Ug5pys5Zyw5qGj5qGI44CCCgojIyDkuIDjgIHnlLvluIPkuI7lr7zoiKoKLSAqKuW5s+enu+eUu+W4gyoq77ya5oyJ5L2PIGBTcGFjZWAg5ouW5ou977yM5oiW5YiH5o2i5Yiw44CM5oqT5omL44CN5qih5byP5ouW5YqoCi0gKirnvKnmlL7nlLvluIMqKu+8mum8oOagh+a7mui9riAvIOinpuaOp+adv+WPjOaMh+e8qeaUvu+8m+aMiSBgMGAg5LiA6ZSu6YCC6YWN5YWo5Zu+Ci0gKirlpKfnurLot7PovawqKu+8mueCueWHu+W3puS4iuinkuOAjOebruW9leOAjeaMieWIhuWMuuWSjOaoquW5heS4gOmUruWumuS9jQotICoq5ryU56S65rGH5oqlKirvvJrngrnlh7vlj7PkuIrop5LjgIzmvJTnpLrjgI3vvIznlKjlt6blj7PmlrnlkJHplK7mjInliIbljLrkuJ3mu5Hpo57plZwKCiMjIOS6jOOAgemrmOaViOW7uuWbvgotICoq5oCd57u05a+85Zu+KirvvJrpgInkuK3ku7vmhI/ljaHniYfmjIkgYFRhYmAg5bu65a2Q6IqC54K577yMYEVudGVyYCDlu7rlkIznuqfoioLngrnvvJvngrnlupXmoI/jgIznkIbpvZDlr7zlm77jgI3oh6rliqjph43mjpIKLSAqKua1geeoi+Wbvioq77ya54K55Ye744CM5rWB56iL5Zu+44CN77yM5oKs5YGc6IqC54K554K55Ye75Zub5ZCR44CMK+OAjeiHquWKqOW7tuS8uOW4pueureWktOi/nue6vwotICoq57uT5p6E5YyW6Lef6L+bKirvvJrooajmoLzmlK/mjIHljZXlhYPmoLznm7TmjqXnvJbovpHlkoznirbmgIHliJfkuIvmi4nlj5joibLvvJvlvoXlip7muIXljZXmlK/mjIEgUDAvUDEvUDIg5YiG57qn5LiO5Y6f5Y2h54mH6Lez6L2s77yb55SY54m55Zu+5Y+v55u05o6l5ouW5Yqo6L+b5bqm5p2h6LCD5pel5pyfCgojIyDkuInjgIHlpJrnlLvmnb/kuI7mnKzlnLDlrZjlgqgKLSDngrnlh7vlt6bkuIrop5LjgIzpu5jorqTnmb3mnb/jgI3lj6/pmo/ml7bmlrDlu7rnqbrnmb3nlLvmnb/jgIHlpZfnlKjpobnnm67mqKHmnb/miJblhYvpmoblvZPliY3nlLvmnb8KLSDmiYDmnInlhoXlrrnjgIHotLTlm77kuI7kuIrkvKDmlofmoaPoh6rliqjkv53lrZjlnKggTG9uZ2Ug5pys5Zyw56eB5pyJ55uu5b2V77yM5LiN5L6d6LWW5aSW6YOo5LqR56uvCg==';
    const _DEMO_DOC_SIZE = 1297;

    const STARTER_GANTT = {
      id: 'gantt-main', kind: 'gantt', parentId: null, collapsed: false,
      x: 120, y: 120, w: 760,
      title: '项目推进甘特进度图（可直接拖动进度条调整）',
      body: '提示：拖进度条左右移日期、拖条两端改工期、点左侧任务行改进度与负责人',
      tasks: [
        { id: 't1', name: '1. 需求梳理与方案对齐', owner: '产品', start: _isoTodayOffset(-2), end: _isoTodayOffset(4), pct: 40, status: 'doing' },
        { id: 't2', name: '2. 核心功能开发实现', owner: '研发', start: _isoTodayOffset(5), end: _isoTodayOffset(15), pct: 0, status: 'todo' },
        { id: 't3', name: '3. 联调验收与上线发布', owner: '全员', start: _isoTodayOffset(16), end: _isoTodayOffset(22), pct: 0, status: 'done' }
      ]
    };

    let justAddedImagePacks = false;
    function buildImagePacks() { return { frames: [], cards: [] }; }

    const DEFAULT_STATE = {
      frames: [
        {
          id: 'fr-overview', x: 40, y: 195, w: 900, h: 700, badge: '01', color: '#2563EB',
          title: '整体介绍与核心用法',
          sub: '先把白板能做什么、顶部工具栏怎么用、快捷键与本地存储一次看明白'
        },
        {
          id: 'fr-mindmap', x: 980, y: 195, w: 940, h: 700, badge: '02', color: '#059669',
          title: '思维导图 + 普通卡片',
          sub: '示例作用：用多级分支拆解问题与方案；选中节点按 Tab 建子节点、Enter 建同级，点 −/+ 折叠子树'
        },
        {
          id: 'fr-flow', x: 1960, y: 195, w: 880, h: 700, badge: '03', color: '#7C3AED',
          title: '流程图 + 连线 + 纯文本笔记',
          sub: '示例作用：用起止/步骤/菱形判断/异常画业务流；悬停节点点四向「+」延伸箭头，点连线可改标签与虚实'
        },
        {
          id: 'fr-table-todo', x: 40, y: 975, w: 1200, h: 775, badge: '04', color: '#D97706',
          title: '结构化表格 + 待办清单',
          sub: '示例作用：表格沉淀对比矩阵（状态列支持点击变色）；待办清单按优先级与截止日跟进，点 ↗ 跳回原卡片'
        },
        {
          id: 'fr-schedule-media', x: 1280, y: 975, w: 1560, h: 775, badge: '05', color: '#0891B2',
          title: '时间线 + 甘特排期 + 贴图与文档附件',
          sub: '示例作用：时间线对齐里程碑、甘特图拖拽排期，同时把截图与项目文档直接贴在方案旁在线预览'
        }
      ],
      cards: [
        /* ==================== TOP HERO BANNER ==================== */
        {
          id: 'guide-hero', kind: 'text', textStyle: 'banner', fontSize: 'lg', textAlign: 'left',
          badge: 'GUIDE', parentId: null, frameId: null, collapsed: false,
          x: 40, y: 24, w: 2800, color: '#1D4ED8',
          title: 'Longe 思维白板 · 整体介绍与全组件互动示例',
          body: '无限画布一站式承载思维导图、流程图、Markdown 笔记、表格、待办、时间线、甘特排期、截图与文档预览。本页每个组件都可直接编辑或点击体验；新建空白画板请点左上角「默认白板」，随时可在右上角「⋯ → 恢复初始白板」找回本指南。'
        },

        /* ==================== 01 · 整体介绍与核心用法 ==================== */
        {
          id: 'guide-intro-note', kind: 'note', noteBg: 'soft', fontSize: 'sm',
          parentId: null, frameId: 'fr-overview', collapsed: false,
          x: 68, y: 264, w: 416, color: '#1E293B',
          title: '整体介绍',
          body: '## 1. 这块白板用来做什么？\n面向 **想法发散 → 结构梳理 → 会议拍板 → 排期落地** 的本地无限画布，把 11 种常用组件装进同一张图里。\n\n## 2. 顶部工具栏四大亮点\n- **目录 / 演示**：按分区快速跳转，或用方向键像 PPT 一样飞镜汇报\n- **默认白板（画板管理）**：随时新建空白板、套用模板、克隆或切换多个画板\n- **筛选 / 拍板**：按状态聚焦重点，自动汇集带「？」的问题并一键翻绿归档\n- **更多菜单（⋯）**：收纳问句核对、复制 MD、导 PDF、JSON 备份与快捷键说明\n\n## 3. Longe 本地私有存储\n- 画板、粘贴截图与附件全存本机私有目录，离线可用且可一键导出\n- 可与工作台并排使用，并支持按画板授权只读检索'
        },
        {
          id: 'guide-shortcuts-card', kind: 'card', parentId: null, frameId: 'fr-overview', collapsed: false,
          x: 508, y: 264, w: 404, color: '#059669', status: 'confirmed', owner: '通用操作',
          title: '常用操作与快捷键',
          body: '- **平移 / 缩放**：按住 `Space` 拖画布，滚轮缩放，按 `0` 适配全图\n- **新建 / 编辑**：双击空白新建卡片，双击卡片原地改字\n- **导图扩展**：选中节点按 `Tab` 加子节点，`Enter` 加同级\n- **贴图与附件**：`Cmd/Ctrl+V` 直接粘贴截图，或拖入任意文档\n- **框选排版**：按住 `Shift` 拖框多选，一键对齐、锁定或导 PDF\n- **保存撤销**：自动保存，`Cmd/Ctrl+S` 写今日备份，`Cmd/Ctrl+Z` 撤销'
        },
        {
          id: 'guide-callout-text', kind: 'text', textStyle: 'callout', fontSize: 'sm', textAlign: 'left',
          badge: 'TIP', parentId: null, frameId: 'fr-overview', collapsed: false,
          x: 508, y: 540, w: 404, color: '#D97706',
          title: '横幅标识组件（横幅 / 大标题 / 提示条）',
          body: '用于标注区域标题、章节引导或重点提示。悬停本块可切换「横幅 / 大标题 / 提示条」、调字号，或点左侧徽章更换编号。'
        },
        {
          id: 'guide-demo-open-card', kind: 'card', parentId: null, frameId: 'fr-overview', collapsed: false,
          x: 68, y: 696, w: 844, color: '#DC2626', status: 'open', owner: '互动体验',
          title: '普通卡片 + 问句核对 & 拍板演示：要不要点右上角「拍板」试一下？',
          body: '- 点卡片左上角状态徽章可循环切换「想法 / 待确认 / 讨论中 / 已确认」并自动联动卡片配色。\n- 卡片里凡带问号（？）的句子都会自动高亮，并汇入顶部「核对」和「拍板」抽屉，写完结论可一键翻绿归档！'
        },

        /* ==================== 02 · 思维导图 + 普通卡片 ==================== */
        {
          id: 'guide-mm-root', kind: 'card', role: 'root', parentId: null, frameId: 'fr-mindmap', collapsed: false,
          x: 1008, y: 492, w: 224, color: '#1E3A8A', status: 'confirmed', owner: '',
          title: '新功能上线方案',
          body: '思维导图中心节点\n选中按 Tab 延展分支，点底栏「理齐导图」自动整理'
        },
        {
          id: 'guide-mm-b1', kind: 'card', role: 'branch', parentId: 'guide-mm-root', frameId: 'fr-mindmap', collapsed: false,
          x: 1294, y: 274, w: 248, color: '#2563EB', status: 'confirmed', owner: '产品',
          title: '1. 目标与范围',
          body: '- 明确核心用户与主场景\n- 划清首版不做事项\n- [x] 输出一页纸方案'
        },
        {
          id: 'guide-mm-b2', kind: 'card', role: 'branch', parentId: 'guide-mm-root', frameId: 'fr-mindmap', collapsed: false,
          x: 1294, y: 484, w: 248, color: '#059669', status: 'discussing', owner: '研发',
          title: '2. 实现与依赖',
          body: '- 梳理接口与数据模型\n- 评估关键风险与工期\n- 点右侧 − 可折叠子树'
        },
        {
          id: 'guide-mm-b3', kind: 'card', role: 'branch', parentId: 'guide-mm-root', frameId: 'fr-mindmap', collapsed: false,
          x: 1294, y: 694, w: 248, color: '#D97706', status: 'open', owner: '运营',
          title: '3. 发布与验收',
          body: '- 灰度名单怎么定？\n- 准备使用指南与回滚预案\n- 跟踪上线首周指标'
        },
        {
          id: 'guide-mm-l1', kind: 'card', parentId: 'guide-mm-b1', frameId: 'fr-mindmap', collapsed: false,
          x: 1606, y: 274, w: 286, color: '#2563EB', status: 'confirmed', owner: '产品',
          title: '作用示例 · 内联勾选待办',
          body: '卡片正文原生支持 Markdown：\n- [x] 已完成项会自动划掉\n- [ ] 点这个复选框试试直接打勾'
        },
        {
          id: 'guide-mm-l2', kind: 'card', parentId: 'guide-mm-b2', frameId: 'fr-mindmap', collapsed: false,
          x: 1606, y: 484, w: 286, color: '#059669', status: 'code', owner: '研发',
          title: '作用示例 · 状态与分区归属',
          body: '分支曲线自动继承主干颜色；把任意卡片拖入/拖出分组框会自动更新右下角的分区标签。'
        },
        {
          id: 'guide-mm-l3', kind: 'card', parentId: 'guide-mm-b3', frameId: 'fr-mindmap', collapsed: false,
          x: 1606, y: 694, w: 286, color: '#DC2626', status: 'open', owner: '运营',
          title: '作用示例 · 待确认问题追踪',
          body: '首轮灰度是否先开放 10% 用户观察 48 小时？\n（按键盘 Q 或点顶部「核对」可直接跳到这里）'
        },

        /* ==================== 03 · 流程图 + 连线 + 纯文本笔记 ==================== */
        {
          id: 'guide-fl-start', kind: 'flow', flowShape: 'start', parentId: null, frameId: 'fr-flow', collapsed: false,
          x: 1994, y: 318, w: 166, color: '#059669', owner: '发起人',
          title: '提交方案',
          body: '起止节点'
        },
        {
          id: 'guide-fl-step1', kind: 'flow', flowShape: 'step', parentId: null, frameId: 'fr-flow', collapsed: false,
          x: 2224, y: 310, w: 186, color: '#2563EB', owner: '评审组',
          title: '方案评审',
          body: '对齐边界与排期'
        },
        {
          id: 'guide-fl-dec', kind: 'flow', flowShape: 'decision', parentId: null, frameId: 'fr-flow', collapsed: false,
          x: 2478, y: 276, w: 236, color: '#D97706', owner: '决策点',
          title: '范围明确？',
          body: '菱形判断节点'
        },
        {
          id: 'guide-fl-done', kind: 'flow', flowShape: 'start', parentId: null, frameId: 'fr-flow', collapsed: false,
          x: 2504, y: 496, w: 184, color: '#0D9488', owner: '研发',
          title: '立项开发',
          body: '进入执行阶段'
        },
        {
          id: 'guide-fl-exc', kind: 'flow', flowShape: 'exception', parentId: null, frameId: 'fr-flow', collapsed: false,
          x: 2224, y: 492, w: 186, color: '#DC2626', owner: '异常分支',
          title: '补充说明',
          body: '退回完善再送审'
        },
        {
          id: 'guide-note-demo', kind: 'note', noteBg: 'soft', fontSize: 'sm',
          parentId: null, frameId: 'fr-flow', collapsed: false,
          x: 1994, y: 632, w: 814, color: '#4C1D95',
          title: '纯文本笔记示例',
          body: '### 纯文本 Markdown 笔记（组件作用）\n比普通卡片更轻盈，适合在图旁写 **规则说明、会议纪要、架构备注或结论摘录**。悬停本块可切「变透明 / 加底板」与缩放字号。\n> 试试点击上方任意带标签的连线（如「通过」「需补充」），可以直接修改连线文字、颜色与实线/虚线样式；用底栏「连线」还能把不同分区里的任意组件跨区关联。\n- 原生支持 **加粗**、==荧光高亮==、`行内代码`、> 引用块 与 `- [ ]` 待办列表'
        },

        /* ==================== 04 · 结构化表格 + 待办清单 ==================== */
        {
          id: 'guide-table-demo', kind: 'table', parentId: null, frameId: 'fr-table-todo', collapsed: false,
          x: 68, y: 1044, w: 650, color: '#1E293B',
          title: '全组件速查表（单击单元格直接编辑，Tab 跳下一格）',
          body: '作用：整理参数对比、分工矩阵或验收清单；列名为「状态」时会自动变成可下拉切换的彩色标签',
          cols: ['组件名称', '核心作用', '试试这样玩', '状态'],
          rows: [
            ['分组框', '圈定主题分区，自动生成目录与演示页', '拖上方标签整组移动', '正常'],
            ['思维导图', '多级树状发散与方案结构拆解', 'Tab 子节点 / Enter 同级', '正常'],
            ['流程图', '起止 / 步骤 / 菱形判断 / 异常流转', '悬停点四向 + 延伸箭头', '正常'],
            ['横幅 / 笔记', '区域大标识与轻量 Markdown 注释', '悬停切换样式和字号', '正常'],
            ['待办清单', 'P0-P2 分级、截止超期预警与进度条', '勾选或回车秒加新事项', '推进中'],
            ['时间线 / 甘特', '里程碑节点对齐与可拖拽排期条', '点圆点改态 / 拖条调日期', '正常'],
            ['贴图 / 文件', '截图高清放大与文档离线预览', 'Cmd+V 贴图 / 拖入文件', '正常']
          ]
        },
        {
          id: 'guide-todo-demo', kind: 'todo', todoFilter: 'all', parentId: null, frameId: 'fr-table-todo', collapsed: false,
          x: 744, y: 1044, w: 468, color: '#059669',
          title: '待办清单（上手体验清单）',
          body: '作用：集中跟进待办、负责人与截止日；点击带 ↗ 的条目可直接定位原卡片',
          todoItems: [
            { id: 'gtd-1', text: '点击左上角「目录」或右上角「演示」体验按分区飞镜', done: false, priority: 'P0', owner: '自己', due: _isoTodayOffset(0), note: '演示模式支持左右方向键切换分区', sourceCardId: 'guide-intro-note', sourceCardTitle: '整体介绍' },
            { id: 'gtd-2', text: '点击右上角「拍板」给带问号的卡片填写结论并一键翻绿', done: false, priority: 'P0', owner: '自己', due: _isoTodayOffset(2), note: '', sourceCardId: 'guide-demo-open-card', sourceCardTitle: '拍板演示卡片' },
            { id: 'gtd-3', text: '试试点击左侧表格的「状态」列下拉，或拖动右侧甘特进度条', done: false, priority: 'P1', owner: '体验', due: _isoTodayOffset(5), note: '', sourceCardId: 'guide-gantt-demo', sourceCardTitle: '甘特排期图' },
            { id: 'gtd-4', text: '点击左上角「默认白板」新建一个属于自己的空白画板', done: true, priority: 'P2', owner: '自己', due: _isoTodayOffset(7), note: '支持空白画板、项目规划模板和复制当前画板' }
          ]
        },

        /* ==================== 05 · 时间线 + 甘特排期 + 贴图与文档附件 ==================== */
        {
          id: 'guide-timeline-demo', kind: 'timeline', tlLayout: 'horizontal', parentId: null, frameId: 'fr-schedule-media', collapsed: false,
          x: 1308, y: 1044, w: 884, color: '#2563EB',
          title: '里程碑时间线（点圆点切状态 · 右上角可切换横/纵视图）',
          body: '作用：把关键节点、交付物、责任人和风险卡点按时间轴一字排开，适合立项与周会同步',
          tlItems: [
            { id: 'gtl-1', date: '第 1 周', title: '需求立项对齐', owner: '产品', status: 'done', color: '', desc: '明确核心目标与边界范围' },
            { id: 'gtl-2', date: '第 2 周', title: '方案与原型评审', owner: '设计 / 研发', status: 'doing', color: '', desc: '定稿交互流程与接口契约' },
            { id: 'gtl-3', date: '第 3 周', title: '研发联调自测', owner: '研发', status: 'todo', color: '', desc: '跑通核心链路与异常兜底' },
            { id: 'gtl-4', date: '第 4 周', title: '灰度发布验收', owner: '全员', status: 'risk', color: '', desc: '重点确认回滚预案与监控' }
          ]
        },
        {
          id: 'guide-gantt-demo', kind: 'gantt', parentId: null, frameId: 'fr-schedule-media', collapsed: false,
          x: 1308, y: 1364, w: 884, color: '#0F172A',
          title: '可拖拽甘特排期图（左右拖进度条改日期 · 拖两端改工期）',
          body: '作用：直观管理并行任务排期与进度百分比，红线标出今日位置，点左侧行可编辑负责人与完成率',
          tasks: [
            { id: 'gg-1', name: '1. 调研与方案设计', owner: '产品', start: _isoTodayOffset(-6), end: _isoTodayOffset(-1), pct: 100, status: 'done' },
            { id: 'gg-2', name: '2. 核心模块开发', owner: '研发', start: _isoTodayOffset(-2), end: _isoTodayOffset(6), pct: 60, status: 'doing' },
            { id: 'gg-3', name: '3. 联调与质量验收', owner: '测试', start: _isoTodayOffset(4), end: _isoTodayOffset(10), pct: 15, status: 'todo' },
            { id: 'gg-4', name: '4. 灰度发布与复盘', owner: '全员', start: _isoTodayOffset(10), end: _isoTodayOffset(14), pct: 0, status: 'risk' }
          ]
        },
        {
          id: 'guide-image-demo', kind: 'image', parentId: null, frameId: 'fr-schedule-media', collapsed: false,
          x: 2218, y: 1044, w: 594, color: '#7C3AED', status: 'img', owner: '贴图组件',
          title: '图片卡片（支持 Cmd/Ctrl+V 直接粘贴截图）',
          body: '作用：把架构图、UI 原型、会议白板拍照直接贴在方案旁；点图右上角「大图」可缩放细看。',
          imgData: _DEMO_IMG_DATA,
          uploadedBy: '系统示例', uploadedAt: '内置示范'
        },
        {
          id: 'guide-file-demo', kind: 'file', parentId: null, frameId: 'fr-schedule-media', collapsed: false,
          x: 2218, y: 1432, w: 594, color: '#7C3AED', status: 'confirmed', owner: '附件组件',
          title: '思维白板使用速查手册',
          body: '作用：拖入 PDF / Word / Excel / PPT / Markdown / ZIP 自动归档到本地，点上方「预览查看」即可在线查阅。',
          fileName: '思维白板使用速查手册.md',
          fileType: 'text/markdown',
          fileSize: _DEMO_DOC_SIZE,
          fileExt: 'MD',
          fileDataUrl: _DEMO_DOC_DATA,
          uploadedBy: '系统示例', uploadedAt: '内置示范'
        }
      ],
      edges: [
        { id: 'ge-1', from: 'guide-fl-start', to: 'guide-fl-step1', label: '发起', color: '#2563EB', style: 'solid' },
        { id: 'ge-2', from: 'guide-fl-step1', to: 'guide-fl-dec', label: '送审', color: '#2563EB', style: 'solid' },
        { id: 'ge-3', from: 'guide-fl-dec', to: 'guide-fl-done', label: '通过', color: '#059669', style: 'solid' },
        { id: 'ge-4', from: 'guide-fl-dec', to: 'guide-fl-exc', label: '需补充', color: '#DC2626', style: 'dashed' },
        { id: 'ge-5', from: 'guide-fl-exc', to: 'guide-fl-step1', label: '修订重提', color: '#D97706', style: 'dashed' }
      ]
    };

    const STORE_KEY = 'longe_whiteboard_v1';
    const PREV_KEY = 'longe_whiteboard_prev';

    let state = { frames: [], cards: [], edges: [] };
    let historyStack = [], redoStack = [];
    let view = { x: 40, y: 20, scale: 0.58 };
    let tool = 'select', spacePanning = false, loadedFromStorage = false;
    let selectedCardId = null, selectedFrameId = null, dropTargetFrameId = null, editingCardId = null, connectSourceId = null, searchIdx = 0;
    let selectedCardIds = new Set(), selectedFrameIds = new Set();
    let wbClipboard = null, lastPasteHandledAt = 0;
    const lastPointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const marqueeBox = document.getElementById('marqueeBox');
    const selectionBounds = document.getElementById('selectionBounds');

    function renderSelectionBounds() {
      if (!selectionBounds) return;
      const total = selectedCardIds.size + selectedFrameIds.size;
      if (total < 2) { selectionBounds.classList.add('hidden'); return; }
      const boxes = [];
      selectedCardIds.forEach(id => { const c = state.cards.find(x => x.id === id); if (c) { const b = getBox(c); boxes.push({ x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h }); } });
      selectedFrameIds.forEach(id => { const f = state.frames.find(x => x.id === id); if (f) boxes.push({ x1: f.x, y1: f.y, x2: f.x + f.w, y2: f.y + f.h }); });
      if (!boxes.length) { selectionBounds.classList.add('hidden'); return; }
      const pad = 12;
      const x1 = Math.min(...boxes.map(b => b.x1)) - pad, y1 = Math.min(...boxes.map(b => b.y1)) - pad;
      const x2 = Math.max(...boxes.map(b => b.x2)) + pad, y2 = Math.max(...boxes.map(b => b.y2)) + pad;
      selectionBounds.style.left = x1 + 'px'; selectionBounds.style.top = y1 + 'px';
      selectionBounds.style.width = (x2 - x1) + 'px'; selectionBounds.style.height = (y2 - y1) + 'px';
      const lbl = document.getElementById('selBoundsLabel');
      if (lbl) lbl.innerHTML = `${wbIcon('move', 12)}<span>拖动整组 (${total} 项)</span>`;
      selectionBounds.classList.remove('hidden');
    }

    function updateMultiBar() {
      const bar = document.getElementById('multiBar');
      const total = selectedCardIds.size + selectedFrameIds.size;
      renderSelectionBounds();
      if (!bar) return;
      if (total >= 2) {
        document.getElementById('multiCount').textContent = `已选中 ${total} 项` + (selectedCardIds.size && selectedFrameIds.size ? `（${selectedCardIds.size} 卡 + ${selectedFrameIds.size} 框）` : '');
        const sel = document.getElementById('multiFrameSel');
        if (sel) {
          sel.style.display = selectedCardIds.size > 0 ? '' : 'none';
          sel.innerHTML = ['<option value="">归入分区...</option>', '<option value="__none__">移出当前分区</option>']
            .concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join('');
        }
        const lockBtn = document.getElementById('multiLockBtn');
        if (lockBtn) {
          const allLocked = Array.from(selectedCardIds).every(id => { const c = state.cards.find(x => x.id === id); return !c || c.locked; })
            && Array.from(selectedFrameIds).every(id => { const f = state.frames.find(x => x.id === id); return !f || f.locked; });
          lockBtn.innerHTML = allLocked ? `${wbIcon('unlock', 13)}<span>解锁</span>` : `${wbIcon('lock', 13)}<span>锁定</span>`;
        }
        bar.classList.remove('hidden');
      } else {
        const ap = document.getElementById('mbAlignPop'); if (ap) ap.classList.add('hidden');
        bar.classList.add('hidden');
      }
    }
    function setSingleCardSelection(cid) {
      selectedCardIds.clear(); selectedFrameIds.clear();
      if (cid) selectedCardIds.add(cid);
      selectedCardId = cid || null; selectedFrameId = null;
      updateMultiBar();
    }
    function setSingleFrameSelection(fid) {
      selectedCardIds.clear(); selectedFrameIds.clear();
      if (fid) selectedFrameIds.add(fid);
      selectedFrameId = fid || null; selectedCardId = null;
      updateMultiBar();
    }
    window.clearSelection = function(doRender = false) {
      selectedCardIds.clear(); selectedFrameIds.clear();
      selectedCardId = null; selectedFrameId = null;
      updateMultiBar();
      if (doRender) { renderFrames(); renderCards(); requestAnimationFrame(renderConnections); }
    };
    function isCardSelected(cid) { return selectedCardIds.has(cid) || selectedCardId === cid; }
    function isFrameSelected(fid) { return selectedFrameIds.has(fid) || selectedFrameId === fid; }

    window.deleteSelectedItems = function() {
      const rawCardIds = new Set(selectedCardIds); if (selectedCardId) rawCardIds.add(selectedCardId);
      const rawFrameIds = new Set(selectedFrameIds); if (selectedFrameId) rawFrameIds.add(selectedFrameId);
      const cardIds = new Set(), frameIds = new Set();
      let skippedLocked = 0;
      rawCardIds.forEach(id => { const c = state.cards.find(x => x.id === id); if (c && c.locked) skippedLocked++; else if (c) cardIds.add(id); });
      rawFrameIds.forEach(id => { const f = state.frames.find(x => x.id === id); if (f && f.locked) skippedLocked++; else if (f) frameIds.add(id); });
      const total = cardIds.size + frameIds.size;
      if (!total) {
        if (skippedLocked > 0) toast(`选中的 ${skippedLocked} 项已锁定，无法删除（请先点 🔒 解锁）`);
        return;
      }
      saveState();
      if (cardIds.size) {
        const byId = Object.fromEntries(state.cards.map(c => [c.id, c]));
        state.cards.forEach(c => {
          if (cardIds.has(c.id)) return;
          let pid = c.parentId; const seen = new Set();
          while (pid && cardIds.has(pid) && !seen.has(pid)) { seen.add(pid); pid = byId[pid] ? byId[pid].parentId : null; }
          c.parentId = pid || null;
        });
        state.cards = state.cards.filter(c => !cardIds.has(c.id));
        state.edges = state.edges.filter(e => !cardIds.has(e.from) && !cardIds.has(e.to));
      }
      if (frameIds.size) {
        state.frames = state.frames.filter(f => !frameIds.has(f.id));
        state.cards.forEach(c => { if (c.frameId && frameIds.has(c.frameId)) c.frameId = null; });
      }
      clearSelection(false); persistOnly(); renderAll();
      toast(`已删除 ${total} 项${skippedLocked ? `（已跳过 ${skippedLocked} 个锁定项）` : '（Cmd/Ctrl+Z 可一键撤销）'}`);
    };

    window.duplicateSelectedItems = function() {
      const ids = selectedCardIds.size ? Array.from(selectedCardIds) : (selectedCardId ? [selectedCardId] : []);
      if (!ids.length) return;
      if (ids.length === 1) { duplicateCard(ids[0]); return; }
      saveState();
      const newIds = [];
      ids.forEach(id => {
        const c = state.cards.find(x => x.id === id); if (!c) return;
        const copy = JSON.parse(JSON.stringify(c));
        copy.id = (c.kind === 'gantt' ? 'gantt-' : c.kind === 'image' ? 'img-' : 'c-') + Date.now() + '-' + Math.random().toString(36).slice(2,5);
        copy.x = Math.round((c.x || 0) + 36); copy.y = Math.round((c.y || 0) + 36);
        if (copy.role === 'root') copy.role = undefined;
        copy.parentId = null;
        state.cards.push(copy); newIds.push(copy.id);
      });
      selectedCardIds = new Set(newIds); selectedFrameIds.clear();
      selectedCardId = newIds[0] || null; selectedFrameId = null;
      persistOnly(); renderAll(); updateMultiBar();
      toast(`已批量复制 ${newIds.length} 张卡片`);
    };

    window.batchAssignFrame = function(val) {
      if (!val || !selectedCardIds.size) return;
      saveState();
      const targetFid = val === '__none__' ? null : val;
      const tf = targetFid ? state.frames.find(f => f.id === targetFid) : null;
      let idx = 0;
      selectedCardIds.forEach(cid => {
        const c = state.cards.find(x => x.id === cid); if (!c) return;
        c.frameId = targetFid;
        if (tf) {
          const b = getBox(c);
          if (b.cx < tf.x || b.cx > tf.x + tf.w || b.cy < tf.y || b.cy > tf.y + tf.h) {
            c.x = Math.round(tf.x + 28 + (idx % 2) * 320);
            c.y = Math.round(tf.y + 78 + Math.floor(idx / 2) * 165);
            idx++;
          }
        }
      });
      persistOnly(); renderAll(); updateMultiBar();
      toast(tf ? `已将 ${selectedCardIds.size} 张卡片归入「${tf.title}」` : `已将 ${selectedCardIds.size} 张卡片移出分区`);
    };

    const viewport = document.getElementById('viewport'), world = document.getElementById('world');
    const framesLayer = document.getElementById('framesLayer'), branchesGroup = document.getElementById('branchesGroup');
    const edgesGroup = document.getElementById('edgesGroup'), cardsLayer = document.getElementById('cardsLayer');

    /* ==================== DATE HELPERS FOR GANTT ==================== */
    const DAY_MS = 86400000;
    function parseDate(str) {
      const [y, m, d] = (str || '2026-12-10').split('-').map(Number);
      return Date.UTC(y || 2026, (m || 12) - 1, d || 10);
    }
    function fmtDate(ms) {
      const dt = new Date(ms);
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    function shortDate(str) { return (str || '').slice(5); }
    function addDays(str, delta) { return fmtDate(parseDate(str) + delta * DAY_MS); }
    function todayStr() {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    }
    function getGanttRange(tasks) {
      if (!tasks || !tasks.length) {
        const t = todayStr();
        return { minMs: parseDate(t) - 3 * DAY_MS, maxMs: parseDate(t) + 30 * DAY_MS, totalDays: 33 };
      }
      const starts = tasks.map(t => parseDate(t.start));
      const ends = tasks.map(t => parseDate(t.end));
      const minMs = Math.min(...starts) - 3 * DAY_MS;
      const maxMs = Math.max(...ends) + 5 * DAY_MS;
      const totalDays = Math.max(14, Math.round((maxMs - minMs) / DAY_MS));
      return { minMs, maxMs: minMs + totalDays * DAY_MS, totalDays };
    }

    function ensureImagePacksLoaded() {}

    function findFrameForCard(c) {
      if (!c || !state.frames.length) return null;
      const b = getBox(c);
      const matches = state.frames.filter(f => b.cx >= f.x && b.cx <= f.x + f.w && b.cy >= f.y && b.cy <= f.y + f.h);
      if (!matches.length) return null;
      // Prefer smallest enclosing frame if frames overlap
      matches.sort((a, b2) => (a.w * a.h) - (b2.w * b2.h));
      return matches[0];
    }

    function syncMissingFrameMemberships() {
      const validIds = new Set(state.frames.map(f => f.id));
      let changed = false;
      state.cards.forEach(c => {
        if (c.frameId && !validIds.has(c.frameId)) { c.frameId = null; changed = true; }
        if (c.frameId === undefined) {
          const f = findFrameForCard(c);
          c.frameId = f ? f.id : null;
          changed = true;
        }
      });
      if (changed) persistOnly();
    }

    function syncCardsForFrameGeometry(f) {
      let added = 0, removed = 0;
      getVisibleCards().forEach(c => {
        const b = getBox(c);
        const inside = b.cx >= f.x && b.cx <= f.x + f.w && b.cy >= f.y && b.cy <= f.y + f.h;
        if (inside && !c.frameId) {
          c.frameId = f.id; added++;
        } else if (!inside && c.frameId === f.id) {
          const other = findFrameForCard(c);
          c.frameId = other ? other.id : null;
          removed++;
        }
      });
      return { added, removed };
    }

    function setDropTargetFrame(fid) {
      if (dropTargetFrameId === fid) return;
      if (dropTargetFrameId) {
        const prevEl = framesLayer.querySelector(`[data-fid="${dropTargetFrameId}"]`);
        if (prevEl) prevEl.classList.remove('frame-drop-target');
      }
      dropTargetFrameId = fid;
      if (fid) {
        const nextEl = framesLayer.querySelector(`[data-fid="${fid}"]`);
        if (nextEl) nextEl.classList.add('frame-drop-target');
      }
    }

    const STATUS_COLOR_FIX_KEY = 'wepozt_wb_status_color_sync_v2';
    window.syncAllCardColorsToStatus = (withToast = true) => {
      if (withToast) saveState();
      let cnt = 0;
      state.cards.forEach(c => {
        if ((c.kind === 'card' || !c.kind) && c.role !== 'root') {
          const target = getStatusDefaultColor(c.status || 'idea');
          if (normalizeHex(c.color || '', '') !== target) { c.color = target; cnt++; }
        }
      });
      if (cnt > 0) persistOnly();
      if (withToast) { renderAll(); toast(cnt ? `已将 ${cnt} 张卡片同步为对应状态默认色` : '所有卡片颜色已与状态一致'); }
      return cnt;
    };
    function fixOpenGreenCardsOnce() {}

    function loadState() {
      state = JSON.parse(JSON.stringify(DEFAULT_STATE));
      syncMissingFrameMemberships();
    }

    const MAX_HISTORY = 100;
    const HIST_SESSION_KEY = STORE_KEY + '_hist_v1';
    let lastUndoKey = null, lastUndoAt = 0;

    function updateHistoryButtons() {
      const ub = document.getElementById('undoBtn'), rb = document.getElementById('redoBtn');
      const uc = document.getElementById('undoCnt'), rc = document.getElementById('redoCnt');
      if (ub) ub.disabled = historyStack.length === 0;
      if (rb) rb.disabled = redoStack.length === 0;
      if (uc) { uc.textContent = historyStack.length; uc.classList.toggle('hidden', historyStack.length === 0); }
      if (rc) { rc.textContent = redoStack.length; rc.classList.toggle('hidden', redoStack.length === 0); }
    }
    function saveSessionHistory() {}
    function loadSessionHistory() { updateHistoryButtons(); }
    function pruneSelectionAfterRestore() {
      const cSet = new Set(state.cards.map(c => c.id)), fSet = new Set(state.frames.map(f => f.id));
      selectedCardIds = new Set(Array.from(selectedCardIds).filter(id => cSet.has(id)));
      selectedFrameIds = new Set(Array.from(selectedFrameIds).filter(id => fSet.has(id)));
      if (selectedCardId && !cSet.has(selectedCardId)) selectedCardId = selectedCardIds.size ? Array.from(selectedCardIds)[0] : null;
      if (selectedFrameId && !fSet.has(selectedFrameId)) selectedFrameId = selectedFrameIds.size ? Array.from(selectedFrameIds)[0] : null;
      updateMultiBar();
    }
    function pushUndo(coalesceKey = null) {
      const now = Date.now();
      if (coalesceKey && lastUndoKey === coalesceKey && (now - lastUndoAt) < 650 && historyStack.length > 0) {
        lastUndoAt = now;
        return;
      }
      const snap = JSON.stringify(state);
      if (historyStack.length && historyStack[historyStack.length - 1] === snap) return;
      historyStack.push(snap);
      if (historyStack.length > MAX_HISTORY) historyStack.shift();
      redoStack = [];
      lastUndoKey = coalesceKey; lastUndoAt = now;
      updateHistoryButtons();
      saveSessionHistory();
    }
    function buildCacheableStateJson() {
      const lite = {
        frames: state.frames,
        edges: state.edges,
        cards: state.cards.map(c => {
          if (c.kind === 'image' && (c.imgFile || c.imgKey) && c.imgData) {
            const cp = { ...c }; delete cp.imgData; return cp;
          }
          if (c.kind === 'file' && (c.fileRelPath || c.fileKey) && c.fileDataUrl) {
            const cp = { ...c }; delete cp.fileDataUrl; return cp;
          }
          return c;
        })
      };
      return JSON.stringify(lite);
    }
    function persistOnly() {
      if (typeof isApplyingDiskLoad === 'undefined' || !isApplyingDiskLoad) {
        if (typeof markLocalDirty === 'function') markLocalDirty();
        if (typeof scheduleDiskSave === 'function') scheduleDiskSave();
      }
    }
    function saveState(coalesceKey = null) { pushUndo(coalesceKey); persistOnly(); }
    window.undo = function() {
      if (editingCardId) commitInlineEdit();
      if (!historyStack.length) { toast('已撤到最早一步'); updateHistoryButtons(); return; }
      const cur = JSON.stringify(state);
      let prev = historyStack.pop();
      while (prev === cur && historyStack.length) prev = historyStack.pop();
      if (prev === cur) { toast('已撤到最早一步'); updateHistoryButtons(); return; }
      redoStack.push(cur);
      if (redoStack.length > MAX_HISTORY) redoStack.shift();
      state = JSON.parse(prev);
      lastUndoKey = null;
      pruneSelectionAfterRestore();
      persistOnly(); renderAll(); updateHistoryButtons(); saveSessionHistory();
      toast(`已撤销（还可撤销 ${historyStack.length} 步）`);
    };
    window.redo = function() {
      if (editingCardId) commitInlineEdit();
      if (!redoStack.length) { toast('没有可重做的操作'); updateHistoryButtons(); return; }
      const cur = JSON.stringify(state);
      let next = redoStack.pop();
      while (next === cur && redoStack.length) next = redoStack.pop();
      if (next === cur) { toast('没有可重做的操作'); updateHistoryButtons(); return; }
      historyStack.push(cur);
      if (historyStack.length > MAX_HISTORY) historyStack.shift();
      state = JSON.parse(next);
      lastUndoKey = null;
      pruneSelectionAfterRestore();
      persistOnly(); renderAll(); updateHistoryButtons(); saveSessionHistory();
      toast(`已重做（还可重做 ${redoStack.length} 步）`);
    };
    function toggleRemoveFromMultiSelection(kind, id) {
      if (kind === 'frame') selectedFrameIds.delete(id);
      else selectedCardIds.delete(id);
      selectedCardId = selectedCardIds.size ? Array.from(selectedCardIds)[selectedCardIds.size - 1] : null;
      selectedFrameId = selectedFrameIds.size ? Array.from(selectedFrameIds)[selectedFrameIds.size - 1] : null;
      const rem = selectedCardIds.size + selectedFrameIds.size;
      renderFrames(); renderCards(); updateMultiBar();
      requestAnimationFrame(() => { renderConnections(); renderSelectionBounds(); });
      toast(rem > 0 ? `已取消选中该项（当前还选中 ${rem} 项）` : '已取消全部选中');
    }

    function applyTransform() {
      world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
      const g = Math.max(10, 24 * view.scale); viewport.style.backgroundSize = `${g}px ${g}px`;
      document.getElementById('zoomPct').textContent = Math.round(view.scale * 100) + '%';
      if (typeof scheduleMinimapDraw === 'function') scheduleMinimapDraw();
    }
    function screenToWorld(cx, cy) { return { x: (cx - view.x) / view.scale, y: (cy - view.y) / view.scale }; }
    function esc(s) { return String(s || '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m])); }
    const MD_LINE_PREFIX_RE = /^(\s*(?:[-*•◦▪]\s+\[[ xX]\]\s+|[-*•◦▪]\s+|\d+\.\s+|#{1,3}\s+|>\s?))/;
    function normalizeMdWrapText(txt, wrap) {
      const escW = wrap.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let res = String(txt || '').replace(new RegExp(escW + escW, 'g'), '');
      res = res.replace(new RegExp(escW + '([\\s\\S]+?)' + escW, 'g'), (full, inner) => {
        if (!inner.includes('\n')) {
          const pm = inner.match(MD_LINE_PREFIX_RE);
          if (pm && inner.slice(pm[1].length).trim()) return pm[1] + wrap + inner.slice(pm[1].length) + wrap;
          return full;
        }
        return inner.split('\n').map(ln => {
          if (!ln.trim()) return ln;
          const pm = ln.match(MD_LINE_PREFIX_RE);
          const pre = pm ? pm[1] : '';
          const body = ln.slice(pre.length).split(wrap).join('');
          return body.trim() ? (pre + wrap + body + wrap) : ln;
        }).join('\n');
      });
      return res;
    }
    function parseLineInlineWrap(content, wrap) {
      const wLen = wrap.length, positions = [];
      let idx = 0;
      while (idx <= content.length - wLen) {
        if (content.slice(idx, idx + wLen) === wrap) { positions.push(idx); idx += wLen; }
        else idx++;
      }
      const pairCount = Math.floor(positions.length / 2) * 2;
      const validSet = new Set(positions.slice(0, pairCount));
      const allPosSet = new Set(positions);
      let plain = '', inMark = false, i = 0;
      const flags = [], rawToPlain = new Array(content.length + 1);
      while (i < content.length) {
        if (allPosSet.has(i)) {
          for (let k = 0; k < wLen; k++) rawToPlain[i + k] = plain.length;
          if (validSet.has(i)) inMark = !inMark;
          i += wLen;
        } else {
          rawToPlain[i] = plain.length;
          plain += content[i];
          flags.push(inMark);
          i++;
        }
      }
      rawToPlain[content.length] = plain.length;
      return { plain, flags, rawToPlain };
    }
    function rebuildLineInlineWrap(plain, flags, wrap, selPStart, selPEnd) {
      let out = '', open = false, outSelStart = null, outSelEnd = null;
      for (let i = 0; i < plain.length; i++) {
        if (i === selPStart) outSelStart = out.length;
        const want = !!flags[i];
        if (want && !open) { out += wrap; open = true; if (i === selPStart) outSelStart = out.length; }
        else if (!want && open) { out += wrap; open = false; if (i === selPStart) outSelStart = out.length; }
        out += plain[i];
        if (i + 1 === selPEnd) outSelEnd = out.length;
      }
      if (open) out += wrap;
      if (outSelStart === null) outSelStart = out.length;
      if (outSelEnd === null) outSelEnd = out.length;
      return { text: out, selStart: outSelStart, selEnd: outSelEnd };
    }
    function applySmartInlineWrap(val, s, e, wrap) {
      if (s === e) {
        const ph = '重点内容';
        return { value: val.slice(0, s) + wrap + ph + wrap + val.slice(e), selStart: s + wrap.length, selEnd: s + wrap.length + ph.length };
      }
      const blockStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
      const endNl = val.indexOf('\n', e);
      const blockEnd = endNl === -1 ? val.length : endNl;
      const rawBlock = val.slice(blockStart, blockEnd);
      const normBlock = normalizeMdWrapText(rawBlock, wrap);
      let adjS = s - blockStart, adjE = e - blockStart;
      const wasBroken = normBlock !== rawBlock;
      if (wasBroken) { adjS = 0; adjE = normBlock.length; }
      const lines = normBlock.split('\n');
      const lineInfos = [];
      let cursor = 0;
      for (let li = 0; li < lines.length; li++) {
        const ln = lines[li], lStart = cursor, lEnd = cursor + ln.length;
        cursor = lEnd + 1;
        const selA = Math.max(0, adjS - lStart), selB = Math.min(ln.length, adjE - lStart);
        if (selB <= selA || !ln.trim()) { lineInfos.push({ ln, touched: false }); continue; }
        const pm = ln.match(MD_LINE_PREFIX_RE);
        const pre = pm ? pm[1] : '';
        const content = ln.slice(pre.length);
        const cSelA = Math.max(0, selA - pre.length), cSelB = Math.max(cSelA, selB - pre.length);
        if (cSelB <= cSelA || !content.slice(cSelA, cSelB).trim()) { lineInfos.push({ ln, touched: false }); continue; }
        const parsed = parseLineInlineWrap(content, wrap);
        lineInfos.push({ ln, touched: true, pre, parsed, pStart: parsed.rawToPlain[cSelA], pEnd: parsed.rawToPlain[cSelB] });
      }
      let hasAnyNonWs = false, allAlreadyMarked = true;
      lineInfos.forEach(info => {
        if (!info.touched) return;
        for (let i = info.pStart; i < info.pEnd; i++) {
          if (!/\s/.test(info.parsed.plain[i])) { hasAnyNonWs = true; if (!info.parsed.flags[i]) allAlreadyMarked = false; }
        }
      });
      const targetState = wasBroken ? true : (hasAnyNonWs ? !allAlreadyMarked : true);
      let newBlock = '', newSelStart = null, newSelEnd = null;
      lineInfos.forEach((info, li) => {
        if (li > 0) newBlock += '\n';
        const lineOffset = newBlock.length;
        if (!info.touched) { newBlock += info.ln; return; }
        const flags = info.parsed.flags.slice();
        for (let i = info.pStart; i < info.pEnd; i++) flags[i] = targetState;
        const rebuilt = rebuildLineInlineWrap(info.parsed.plain, flags, wrap, info.pStart, info.pEnd);
        newBlock += info.pre + rebuilt.text;
        if (newSelStart === null) newSelStart = blockStart + lineOffset + info.pre.length + rebuilt.selStart;
        newSelEnd = blockStart + lineOffset + info.pre.length + rebuilt.selEnd;
      });
      if (newSelStart === null) { newSelStart = s; newSelEnd = e; }
      return { value: val.slice(0, blockStart) + newBlock + val.slice(blockEnd), selStart: newSelStart, selEnd: newSelEnd };
    }
    function formatInlineMd(escapedLine) {
      const out = escapedLine
        .replace(/`([^`]+)`/g, '<code class="md-code">$1</code>')
        .replace(/====/g, '')
        .replace(/==((?:[^=]|=(?!=))+)==/g, '<mark class="md-mark">$1</mark>')
        .replace(/\*\*((?:[^*]|\*(?!\*))+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_]+)__/g, '<strong>$1</strong>')
        .replace(/~~([^~]+)~~/g, '<del>$1</del>')
        .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a class="md-link" href="$2" target="_blank" rel="noopener" onclick="event.stopPropagation()">$1</a>');
      return highlightQuestionsInHtml(out);
    }
    function highlightQuestionsInHtml(html) {
      if (!html || (!html.includes('?') && !html.includes('？'))) return html;
      const parts = String(html).split(/(<[^>]+>)/g);
      let skipDepth = 0;
      return parts.map(part => {
        if (!part) return '';
        if (part.startsWith('<')) {
          if (/^<(a|code)\b/i.test(part)) skipDepth++;
          else if (/^<\/(a|code)>/i.test(part)) skipDepth = Math.max(0, skipDepth - 1);
          return part;
        }
        if (skipDepth > 0 || (!part.includes('?') && !part.includes('？'))) return part;
        const segs = part.split(/([？?。！!；;])/g);
        let res = '';
        for (let i = 0; i < segs.length; i += 2) {
          const body = segs[i] || '';
          const punc = segs[i + 1] || '';
          if ((punc === '?' || punc === '？') && body.trim() && !/https?:\/\/\S*$/i.test(body)) {
            res += `<span class="q-hl" title="待确认问句（顶部可一键核对）">${body}${punc}</span>`;
          } else {
            res += body + punc;
          }
        }
        return res;
      }).join('');
    }
    function escQ(s) { return highlightQuestionsInHtml(esc(s)); }
    function countQuestionSentencesInText(txt) {
      const s = String(txt || '').replace(/https?:\/\/\S+/gi, '');
      const m = s.match(/[^？?。！!；;\n]*[？?]/g);
      return m ? m.filter(x => x.replace(/[？?\s]/g, '').length > 0).length : 0;
    }
    function getCardQuestionCount(c) {
      if (!c) return 0;
      let n = countQuestionSentencesInText(c.title) + countQuestionSentencesInText(c.body);
      if (c.kind === 'table') {
        (c.cols || []).forEach(v => { n += countQuestionSentencesInText(v); });
        (c.rows || []).forEach(r => (r || []).forEach(v => { n += countQuestionSentencesInText(v); }));
      } else if (c.kind === 'timeline') {
        (c.tlItems || []).forEach(it => { n += countQuestionSentencesInText(it.title) + countQuestionSentencesInText(it.desc); });
      } else if (c.kind === 'gantt') {
        (c.tasks || []).forEach(t => { n += countQuestionSentencesInText(t.name); });
      } else if (c.kind === 'todo') {
        (c.todoItems || []).forEach(it => { n += countQuestionSentencesInText(it.text) + countQuestionSentencesInText(it.note); });
      }
      return n;
    }
    window.toggleQuestionHighlight = () => {
      qhlEnabled = !qhlEnabled;
      document.body.classList.toggle('hide-q-hl', !qhlEnabled);
      const btn = document.getElementById('qhlToggleBtn');
      if (btn) btn.classList.toggle('qhl-on', qhlEnabled); const stTxt = document.getElementById('qhlStateTxt'); if (stTxt) stTxt.textContent = qhlEnabled ? '开' : '关';
      toast(qhlEnabled ? '已开启问句自动高亮' : '已暂时隐藏问句高亮');
    };
    window.jumpNextQuestion = () => {
      const hits = getVisibleCards().filter(c => getCardQuestionCount(c) > 0);
      if (!hits.length) { toast('当前白板没有带问号的待确认句子'); return; }
      if (!qhlEnabled) toggleQuestionHighlight();
      const c = hits[qJumpIdx % hits.length];
      qJumpIdx++;
      setSingleCardSelection(c.id);
      const b = getBox(c);
      view.scale = Math.max(view.scale, 0.88);
      view.x = window.innerWidth / 2 - b.cx * view.scale;
      view.y = window.innerHeight / 2 - b.cy * view.scale;
      applyTransform(); renderFrames(); renderCards(); requestAnimationFrame(renderConnections);
      toast(`待确认问句 (${((qJumpIdx - 1) % hits.length) + 1}/${hits.length})：${c.title || '未命名'}`);
    };
    function renderMarkdown(rawText, cardId = '') {
      const txt = String(rawText || '');
      if (!txt.trim()) return '';
      const norm = normalizeMdWrapText(normalizeMdWrapText(txt.replace(/\r\n/g, '\n'), '=='), '**');
      const lines = norm.split('\n');
      const spActive = !!(jumpSpotlight && cardId && jumpSpotlight.targetCid === cardId && jumpSpotlight.lineIndices && jumpSpotlight.lineIndices.size);
      return lines.map((raw, idx) => {
        const isHit = spActive && jumpSpotlight.lineIndices.has(idx);
        const hitCls = isHit ? (idx === jumpSpotlight.firstLineIdx ? ' md-jump-hit md-jump-hit-first' : ' md-jump-hit') : '';
        const lineAttr = ` data-md-line="${idx}"`;
        const line = raw.trimEnd();
        if (!line.trim()) return '<div class="md-gap"></div>';
        if (/^\s*(?:---|___|\*\*\*)\s*$/.test(line)) return '<hr class="md-hr" />';
        const h3 = line.match(/^\s*###\s+(.+)$/); if (h3) return `<div class="md-h3${hitCls}"${lineAttr}>${formatInlineMd(esc(h3[1]))}</div>`;
        const h2 = line.match(/^\s*##\s+(.+)$/);  if (h2) return `<div class="md-h2${hitCls}"${lineAttr}>${formatInlineMd(esc(h2[1]))}</div>`;
        const h1 = line.match(/^\s*#\s+(.+)$/);   if (h1) return `<div class="md-h1${hitCls}"${lineAttr}>${formatInlineMd(esc(h1[1]))}</div>`;
        const bq = line.match(/^\s*>\s?(.*)$/);   if (bq) return `<blockquote class="md-quote${hitCls}"${lineAttr}>${formatInlineMd(esc(bq[1]))}</blockquote>`;
        const chk = line.match(/^(\s*)[-*•◦▪]\s+\[([ xX])\]\s+(.+)$/);
        if (chk) {
          const done = chk[2].toLowerCase() === 'x';
          const depth = Math.min(4, Math.floor(chk[1].replace(/\t/g, '  ').length / 2));
          const pad = depth * 16;
          return `<div class="md-check ${done ? 'is-done' : ''}${hitCls}"${lineAttr} style="${pad ? 'padding-left:' + pad + 'px;' : ''}"><input type="checkbox" data-md-chk="1" ${done ? 'checked' : ''} onclick="event.stopPropagation(); toggleMdCheck('${cardId}', ${idx})" /><span>${formatInlineMd(esc(chk[3]))}</span></div>`;
        }
        const ul = line.match(/^(\s*)[-*•◦▪]\s+(.+)$/);
        if (ul) {
          const depth = Math.min(4, Math.floor(ul[1].replace(/\t/g, '  ').length / 2));
          const pad = depth * 16;
          const sym = depth === 0 ? '•' : (depth === 1 ? '◦' : '▪');
          return `<div class="md-li${hitCls}"${lineAttr} style="${pad ? 'padding-left:' + pad + 'px;' : ''}"><span class="md-li-dot">${sym}</span><span>${formatInlineMd(esc(ul[2]))}</span></div>`;
        }
        const ol = line.match(/^(\s*)(\d+)\.\s+(.+)$/);
        if (ol) {
          const depth = Math.min(4, Math.floor(ol[1].replace(/\t/g, '  ').length / 2));
          const pad = depth * 16;
          return `<div class="md-ol${hitCls}"${lineAttr} style="${pad ? 'padding-left:' + pad + 'px;' : ''}"><span class="md-ol-num">${ol[2]}.</span><span>${formatInlineMd(esc(ol[3]))}</span></div>`;
        }
        return `<div class="md-p${hitCls}"${lineAttr}>${formatInlineMd(esc(line))}</div>`;
      }).join('');
    }
    window.toggleMdCheck = function(cid, lineIdx) {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      const lines = String(c.body || '').replace(/\r\n/g, '\n').split('\n');
      if (lineIdx < 0 || lineIdx >= lines.length) return;
      const m = lines[lineIdx].match(/^(\s*[-*•]\s+\[)([ xX])(\]\s+.*)$/);
      if (!m) return;
      saveState();
      lines[lineIdx] = m[1] + (m[2].toLowerCase() === 'x' ? ' ' : 'x') + m[3];
      c.body = lines.join('\n');
      persistOnly(); renderAll();
    };
    function getChildren(pid) { return state.cards.filter(c => c.parentId === pid); }
    function countDescendants(id) { let n = 0; getChildren(id).forEach(ch => { n += 1 + countDescendants(ch.id); }); return n; }
    function isHiddenByCollapse(c) { let cur = c; const seen = new Set(); while (cur && cur.parentId && !seen.has(cur.id)) { seen.add(cur.id); const p = state.cards.find(x => x.id === cur.parentId); if (!p) break; if (p.collapsed) return true; cur = p; } return false; }
    function getVisibleCards() { return state.cards.filter(c => !isHiddenByCollapse(c)); }
    function isTreeRoot(c) { return c.kind !== 'gantt' && (!c.parentId || !state.cards.some(p => p.id === c.parentId)) && (c.role === 'root' || getChildren(c.id).length > 0); }

    window.autoLayoutAllMindMaps = function(withToast = false) {
      if (withToast) pushUndo();
      const H_GAP = 66, V_GAP = 18, subtreeH = {};
      function estH(c) { const el = cardsLayer.querySelector(`[data-cid="${c.id}"]`); if (el && el.offsetHeight > 40) return el.offsetHeight; return c.kind === 'image' ? 220 : Math.max(88, 66 + (c.body || '').split('\n').length * 18); }
      function measure(id, seen = new Set()) {
        if (seen.has(id)) return 100; seen.add(id); const c = state.cards.find(x => x.id === id); if (!c) return 100;
        const own = estH(c), kids = c.collapsed ? [] : getChildren(id);
        if (!kids.length) { subtreeH[id] = own; return own; }
        let sum = 0; kids.forEach((k, i) => { sum += measure(k.id, new Set(seen)) + (i > 0 ? V_GAP : 0); });
        subtreeH[id] = Math.max(own, sum); return subtreeH[id];
      }
      function place(id, x, topY, seen = new Set()) {
        if (seen.has(id)) return; seen.add(id); const c = state.cards.find(x => x.id === id); if (!c) return;
        const own = estH(c), sh = subtreeH[id] || own; c.x = Math.round(x); c.y = Math.round(topY + (sh - own) / 2);
        const kids = c.collapsed ? [] : getChildren(id); if (!kids.length) return;
        let tot = 0; kids.forEach((k, i) => { tot += (subtreeH[k.id] || 100) + (i > 0 ? V_GAP : 0); });
        let curY = topY + (sh - tot) / 2, nx = x + (c.w || 270) + H_GAP;
        kids.forEach(k => { place(k.id, nx, curY, new Set(seen)); curY += (subtreeH[k.id] || 100) + V_GAP; });
      }
      state.cards.filter(isTreeRoot).forEach((r, i) => {
        measure(r.id);
        const own = estH(r), sh = subtreeH[r.id] || own;
        const keepTopY = (r.y != null && (withToast || loadedFromStorage)) ? Math.max(40, Math.round(r.y - (sh - own) / 2)) : (i === 0 ? 60 : Math.max(40, Math.round((r.y ?? 60) - (sh - own) / 2)));
        place(r.id, r.x ?? 60, keepTopY);
      });

      if (!withToast && state.frames.length === 1 && state.frames[0].id === 'fr-free') {
        const treeMaxX = Math.max(980, ...state.cards.filter(c => c.parentId !== null).map(c => c.x + (c.w || 270)));
        if (state.frames[0].x < treeMaxX + 50) {
          const shift = (treeMaxX + 80) - state.frames[0].x;
          state.frames[0].x += shift;
          const freeCard = state.cards.find(c => c.id === 'free-1'); if (freeCard) freeCard.x += shift;
          const gMain = state.cards.find(c => c.id === 'gantt-main'); if (gMain) gMain.x += shift;
        }
      }
      persistOnly(); renderAll();
      if (withToast) toast('已自动理齐思维导图（甘特图、自由卡片与贴图位置不变）');
    };

    function updateStats() {
      const imgs = state.cards.filter(c => c.kind === 'image').length;
      const files = state.cards.filter(c => c.kind === 'file').length;
      const gantts = state.cards.filter(c => c.kind === 'gantt').length;
      const tls = state.cards.filter(c => c.kind === 'timeline').length;
      const todos = state.cards.filter(c => c.kind === 'todo').length;
      const open = state.cards.filter(c => c.status === 'open').length;
      const qTotal = state.cards.reduce((sum, c) => sum + getCardQuestionCount(c), 0);
      const stEl = document.getElementById('statsText');
      if (stEl) {
        stEl.innerHTML = `<span>${state.cards.length} 项</span>${open ? `<span class="stat-open-tag">待确认 ${open}</span>` : ''}`;
        stEl.title = `共 ${state.cards.length} 元素 · 待确认 ${open} · 待办清单 ${todos} · 时间线 ${tls} · 文件 ${files} · 贴图 ${imgs} · 甘特 ${gantts}`;
      }
      const qc = document.getElementById('qhlCount'); if (qc) qc.textContent = qTotal;
    }
    window.toggleTopMoreMenu = e => { if (e) e.stopPropagation(); const m = document.getElementById('topMoreMenu'); if (m) m.classList.toggle('hidden'); };
    window.closeTopMoreMenu = () => { const m = document.getElementById('topMoreMenu'); if (m) m.classList.add('hidden'); };
    document.addEventListener('pointerdown', e => { const m = document.getElementById('topMoreMenu'); if (m && !m.classList.contains('hidden') && !e.target.closest('.top-more-wrap')) m.classList.add('hidden'); });

    function fitDecisionDiamonds() {
      cardsLayer.querySelectorAll('.wb-card.kind-flow.fs-decision').forEach(el => {
        const inner = el.querySelector('.flow-inner');
        if (!inner) return;
        const innerH = inner.scrollHeight;
        if (!innerH) return;
        const padY = Math.max(36, Math.ceil(innerH * 0.64));
        el.style.paddingTop = padY + 'px';
        el.style.paddingBottom = padY + 'px';
      });
    }
    function renderAll() {
      renderFrames(); renderCards();
      fitDecisionDiamonds();
      if (typeof applyLockBadges === 'function') applyLockBadges();
      if (typeof applyFilterSpotlight === 'function') applyFilterSpotlight();
      requestAnimationFrame(() => {
        fitDecisionDiamonds();
        renderConnections(); renderSelectionBounds();
        if (typeof applyFilterSpotlight === 'function') applyFilterSpotlight();
        if (typeof scheduleMinimapDraw === 'function') scheduleMinimapDraw();
      });
      updateStats();
      if (typeof renderOutline === 'function') renderOutline();
      if (typeof renderDecisionDrawer === 'function') renderDecisionDrawer();
    }

    function renderFrames() {
      const counts = {};
      getVisibleCards().forEach(c => { if (c.frameId) counts[c.frameId] = (counts[c.frameId] || 0) + 1; });
      framesLayer.innerHTML = state.frames.map(f => {
        const hx = normalizeHex(f.color || 'slate', '#64748B');
        const isSel = isFrameSelected(f.id);
        const isDrop = f.id === dropTargetFrameId;
        const cnt = counts[f.id] || 0;
        const bgStyle = `background:${hexRgba(hx, 0.08)}; border-color:${isSel ? hx : hexRgba(hx, 0.52)};`;
        const hdStyle = `border-bottom-color:${hexRgba(hx, 0.28)}; background:${hexRgba(hx, 0.06)}; border-radius:16px 16px 0 0;`;
        return `
        <div class="wb-frame ${isSel ? 'frame-selected' : ''} ${isDrop ? 'frame-drop-target' : ''} ${f.locked ? 'frame-locked' : ''}" data-fid="${f.id}" style="left:${f.x}px; top:${f.y}px; width:${f.w}px; height:${f.h}px; --fr-accent:${hx};">
          <div class="frame-tab" style="border-color:${hexRgba(hx, 0.6)};">
            <span class="frame-tab-grip" data-fdrag="${f.id}" title="${f.locked ? '该分区已锁定，点击解锁后可拖动' : `拖动整组（自动带动已归入此分区的 ${cnt} 张卡片）`}">
              <span style="color:#94A3B8; font-size:12px; letter-spacing:-1px;">⋮⋮</span>
              ${f.badge ? `<span class="frame-badge-pill" data-badge-pick="frame:${f.id}" onclick="event.stopPropagation(); openBadgePopover(event, 'frame', '${f.id}')" title="点击直接更换分区编号/图标" style="background:${hx}; color:${isLightHex(hx) ? '#0F172A' : '#FFFFFF'}; cursor:pointer;">${esc(f.badge)}</span>` : `<span style="width:9px; height:9px; border-radius:50%; background:${hx}; flex-shrink:0;"></span>`}
              <span class="frame-title">${esc(f.title)}</span>
              <span class="frame-count">${cnt} 项</span>
            </span>
            ${f.locked ? `<span class="frame-lock-badge" onclick="event.stopPropagation(); toggleFrameLock('${f.id}')" title="点击解锁分区">${wbIcon("lock", 11)}<span>已锁定</span></span>` : `<span class="frame-tab-only" data-fdrag-only="${f.id}" title="只移动分组框本身，不带走卡片（松手按新位置自动归属）">⛶ 仅移框</span>`}
            <div class="frame-tools">
              <button class="tiny-btn" onclick="event.stopPropagation(); toggleFrameLock('${f.id}')" title="${f.locked ? '解锁分区' : '锁定分区防误拖误删'}">${wbIcon(f.locked ? 'unlock' : 'lock', 12)}</button>
              <button class="tiny-btn" onclick="event.stopPropagation(); openPdfExportModal('frame', '${f.id}')" title="直接按当前白板样式将本分区导出为 PDF">PDF</button>
              <button class="tiny-btn" onclick="event.stopPropagation(); addCardInsideFrame('${f.id}')">+ 卡片</button>
              <button class="tiny-btn" onclick="event.stopPropagation(); openFrameModal('${f.id}')">编辑</button>
            </div>
          </div>
          <div class="frame-surface" style="${bgStyle}">
            <div class="frame-hd" data-fdrag="${f.id}" style="${hdStyle}">
              <span class="frame-sub">${esc(f.sub || '把任意卡片拖入框内即自动归属本分区 · 拖上方标签可整组移动')}</span>
              <span class="frame-drop-hint">${wbIcon('download', 13)}<span>松手归入「${esc(f.title)}」</span></span>
            </div>
          </div>
          <div class="fr-edge e-n" data-fresize="${f.id}" data-fdir="n"></div>
          <div class="fr-edge e-s" data-fresize="${f.id}" data-fdir="s"></div>
          <div class="fr-edge e-w" data-fresize="${f.id}" data-fdir="w"></div>
          <div class="fr-edge e-e" data-fresize="${f.id}" data-fdir="e"></div>
          <div class="fr-corner c-nw" data-fresize="${f.id}" data-fdir="nw" title="拖拽缩放"></div>
          <div class="fr-corner c-ne" data-fresize="${f.id}" data-fdir="ne" title="拖拽缩放"></div>
          <div class="fr-corner c-sw" data-fresize="${f.id}" data-fdir="sw" title="拖拽缩放"></div>
          <div class="fr-corner c-se" data-fresize="${f.id}" data-fdir="se" title="拖拽缩放"></div>
        </div>
      `;
      }).join('');
    }

    function renderGanttCardHtml(c, isSel, isSrc) {
      const tasks = c.tasks || [];
      const range = getGanttRange(tasks);
      const tMs = parseDate(todayStr());
      const showToday = tMs >= range.minMs && tMs <= range.maxMs;
      const todayPct = showToday ? ((tMs - range.minMs) / (range.maxMs - range.minMs)) * 100 : -1;

      // Build clean date ticks (about 6~8 evenly spaced ticks)
      const tickCount = Math.min(8, Math.max(4, Math.floor((c.w || 760) / 110)));
      const ticks = [];
      for (let i = 0; i < tickCount; i++) {
        const frac = i / tickCount;
        const dStr = fmtDate(range.minMs + Math.round(frac * range.totalDays) * DAY_MS);
        ticks.push(`<span class="g-tick" style="left:${(frac * 100).toFixed(2)}%;">${shortDate(dStr)}</span>`);
      }

      const avgPct = tasks.length ? Math.round(tasks.reduce((s, t) => s + (Number(t.pct) || 0), 0) / tasks.length) : 0;
      const gHeadHex = normalizeHex(c.color || '#0F172A', '#0F172A');
      const gHeadText = isLightHex(gHeadHex) ? '#0F172A' : '#FFFFFF';
      const gHeadSub = isLightHex(gHeadHex) ? '#475569' : '#CBD5E1';

      return `
        <article class="wb-card kind-gantt ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''}"
                 data-cid="${c.id}" style="left:${c.x}px; top:${c.y}px; width:${c.w || 760}px; border-color:${hexRgba(gHeadHex, 0.55)};">
          <div class="gantt-hd" data-gantt-move="${c.id}" style="background:linear-gradient(90deg, ${gHeadHex}, ${darkenHex(gHeadHex, 0.78)}); color:${gHeadText};">
            <div>
              <div class="gantt-hd-title">${esc(c.title)}</div>
              ${c.body ? `<div class="gantt-hd-sub" style="color:${gHeadSub};">${esc(c.body)}</div>` : ''}
            </div>
            <div class="gantt-hd-acts">
              <button class="g-btn primary" onclick="event.stopPropagation(); openGanttTaskModal('${c.id}', null)">+ 添加任务</button>
              <button class="g-btn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="连线">${wbIcon('link', 12)}</button>
              <button class="g-btn" onclick="event.stopPropagation(); openGanttHeadModal('${c.id}')">设置</button>
            </div>
          </div>

          <div class="gantt-body">
            <div class="gantt-grid-hd">
              <div class="gantt-left-col"><span>任务 / 阶段（点击编辑）</span><span>进度</span></div>
              <div class="gantt-timeline-hd">${ticks.join('')}</div>
            </div>
            <div class="gantt-rows" data-gantt-rows="${c.id}" data-min-ms="${range.minMs}" data-total-days="${range.totalDays}">
              ${tasks.length ? tasks.map(t => {
                const sMs = parseDate(t.start);
                const eMs = Math.max(sMs + DAY_MS, parseDate(t.end) + DAY_MS);
                const leftPct = Math.max(0, ((sMs - range.minMs) / (range.maxMs - range.minMs)) * 100);
                const widthPct = Math.max(2.5, ((eMs - sMs) / (range.maxMs - range.minMs)) * 100);
                const days = Math.max(1, Math.round((parseDate(t.end) - sMs) / DAY_MS) + 1);
                const barHex = normalizeHex(t.color || t.status || 'doing', '#2563EB');
                const barTxt = isLightHex(barHex) ? '#0F172A' : '#FFFFFF';
                return `
                  <div class="gantt-row">
                    <div class="g-task-info" onclick="event.stopPropagation(); openGanttTaskModal('${c.id}', '${t.id}')">
                      <div class="g-task-name"><span style="display:flex;align-items:center;gap:5px;"><span style="width:8px;height:8px;border-radius:50%;background:${barHex};flex-shrink:0;"></span>${esc(t.name)}</span><span style="color:${barHex};font-size:11.5px;">${t.pct || 0}%</span></div>
                      <div class="g-task-meta"><span>${esc(t.owner || '待定')}</span><span>${shortDate(t.start)} ~ ${shortDate(t.end)} (${days}天)</span></div>
                    </div>
                    <div class="g-track" style="background-size:${(100 / tickCount).toFixed(2)}% 100%;">
                      ${showToday ? `<div class="g-today-line" style="left:${todayPct.toFixed(2)}%;"></div>` : ''}
                      <div class="g-bar"
                           data-gbar-move="${c.id}|${t.id}"
                           ondblclick="event.stopPropagation(); openGanttTaskModal('${c.id}', '${t.id}')"
                           style="left:${leftPct.toFixed(2)}%; width:${widthPct.toFixed(2)}%; background:${barHex}; color:${barTxt};"
                           title="左右拖动改起止日期，拖两端改工期，双击编辑">
                        <div class="g-bar-fill" style="width:${t.pct || 0}%; background:${isLightHex(barHex) ? 'rgba(15,23,42,0.16)' : 'rgba(255,255,255,0.28)'};"></div>
                        <div class="g-bar-hl" data-gbar-left="${c.id}|${t.id}"></div>
                        <span class="g-bar-text">${t.pct > 0 ? t.pct + '% · ' : ''}${shortDate(t.start)}~${shortDate(t.end)}</span>
                        <div class="g-bar-hr" data-gbar-right="${c.id}|${t.id}"></div>
                      </div>
                    </div>
                  </div>
                `;
              }).join('') : `<div style="padding:20px; text-align:center; font-size:12.5px; color:var(--muted);">暂无任务，点击右上角「+ 添加任务」</div>`}
            </div>
          </div>

          <div class="gantt-foot">
            <span>共 <strong>${tasks.length}</strong> 项任务 · 整体平均进度 <strong style="color:var(--blue);">${avgPct}%</strong></span>
            <span>红线为今日（${todayStr()}） · 拖动进度条可直接调整日期</span>
          </div>
          <div class="card-resize" data-cresize="${c.id}" title="拖拽调整甘特图宽度">↔</div>
        </article>
      `;
    }

    const TEXT_SIZE_ORDER = ['sm', 'md', 'lg', 'xl', '2xl'];
    const TEXT_FONT_SIZES = {
      banner:  { sm: 20, md: 26, lg: 34, xl: 46, '2xl': 60 },
      header:  { sm: 24, md: 32, lg: 44, xl: 58, '2xl': 74 },
      callout: { sm: 17, md: 22, lg: 28, xl: 36, '2xl': 46 },
      plain:   { sm: 16, md: 22, lg: 32, xl: 44, '2xl': 58 }
    };
    const NOTE_SIZE_ORDER = ['sm', 'md', 'lg', 'xl'];
    const NOTE_FONT_SIZES = { sm: 13, md: 15, lg: 19, xl: 25 };
    function renderNoteCardHtml(c, isSel, isSrc, isEdit) {
      const sz = c.fontSize || 'md';
      const fpx = NOTE_FONT_SIZES[sz] || 15;
      const bgMode = c.noteBg || 'transparent';
      const hx = normalizeHex(c.color || '#0F172A', '#0F172A');
      const boxStyle = bgMode === 'soft'
        ? `background:${mixWhite(hx === '#0F172A' ? '#64748B' : hx, 0.08)}; border-color:${hexRgba(hx, 0.28)};`
        : '';
      return `
        <article class="wb-card kind-note ${bgMode === 'transparent' ? 'note-transparent' : ''} ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''} ${isEdit ? 'is-editing' : ''}"
                 data-cid="${c.id}" style="left:${c.x}px; top:${c.y}px; width:${c.w || 340}px; ${boxStyle}">
          <div class="txt-float-bar">
            <button class="tiny-btn" onclick="event.stopPropagation(); toggleNoteBg('${c.id}')" title="切换透明无框 / 浅色底板">${bgMode === 'transparent' ? '加底板' : '变透明'}</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); stepNoteSize('${c.id}',-1)" title="缩小字号">A−</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); stepNoteSize('${c.id}',1)" title="放大字号">A+</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="拉连线">${wbIcon('link', 12)}</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); openNoteModal('${c.id}')" title="编辑颜色与 Markdown">编辑</button>
          </div>
          ${isEdit
            ? `<textarea class="note-md-ta editable-active" data-inline-field="body" data-cid="${c.id}" spellcheck="false" oninput="handleMdTaInput(event)" onkeydown="handleMdTaKey(event)" placeholder="输入 - 加空格自动变列表 · 回车自动续行 · 支持 **加粗** / ==高亮== / - [ ] 待办">${esc(c.body)}</textarea>
               <div class="md-mini-bar">
                 <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','ul')">• 列表</button>
                 <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','ol')">1. 编号</button>
                 <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','check')">☑ 待办</button>
                 <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','bold')">B 加粗</button>
                 <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','mark')">高亮</button>
                 <button type="button" class="md-mbtn" style="margin-left:auto;background:var(--blue);color:#FFF;border-color:var(--blue);" onmousedown="event.preventDefault()" onclick="commitInlineEdit()">完成</button>
               </div>`
            : `<div class="md-view" data-inline-field="body" data-cid="${c.id}" style="font-size:${fpx}px; color:${hx};">${c.body ? renderMarkdown(c.body, c.id) : '<span style="color:#94A3B8;font-style:italic;">双击输入 Markdown 文本...</span>'}</div>`
          }
          <div class="card-resize" data-cresize="${c.id}" title="拖拽调整宽度">↔</div>
        </article>
      `;
    }

    function renderTextCardHtml(c, isSel, isSrc, isEdit) {
      const styleMode = c.textStyle || 'banner';
      const szKey = c.fontSize || 'lg';
      const alignCls = c.textAlign === 'center' ? 'align-center' : '';
      const fpx = (TEXT_FONT_SIZES[styleMode] || TEXT_FONT_SIZES.banner)[szKey] || 32;
      const bodyPx = Math.max(13, Math.round(fpx * (styleMode === 'header' || styleMode === 'banner' ? 0.48 : 0.65)));
      const hx = normalizeHex(c.color || '#2563EB', '#2563EB');
      const lightBg = isLightHex(hx);
      let boxStyle = '', titleColor = '#0F172A', bodyColor = '#334155', badgeBg = hx, badgeTxt = lightBg ? '#0F172A' : '#FFFFFF';
      if (styleMode === 'banner') {
        boxStyle = `background:linear-gradient(135deg, ${hx}, ${darkenHex(hx, 0.78)}); border-color:${darkenHex(hx, 0.68)}; box-shadow:0 10px 26px ${hexRgba(hx, 0.34)};`;
        titleColor = lightBg ? '#0F172A' : '#FFFFFF';
        bodyColor = lightBg ? 'rgba(15,23,42,0.82)' : 'rgba(255,255,255,0.90)';
        badgeBg = lightBg ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.22)';
        badgeTxt = titleColor;
      } else if (styleMode === 'header') {
        boxStyle = `border-left-color:${hx}; border-bottom-color:${hexRgba(hx, 0.45)}; background:${hexRgba(hx, 0.06)};`;
        titleColor = darkenHex(hx, 0.38);
      } else if (styleMode === 'callout') {
        boxStyle = `background:${mixWhite(hx, 0.22)}; border-color:${hexRgba(hx, 0.72)}; border-left-color:${hx}; box-shadow:0 6px 18px ${hexRgba(hx, 0.16)};`;
        titleColor = darkenHex(hx, 0.32);
        bodyColor = '#1E293B';
      } else {
        titleColor = hx;
      }
      const badgeHtml = c.badge
        ? `<span class="txt-badge-chip" data-badge-pick="card:${c.id}" onclick="event.stopPropagation(); openBadgePopover(event, 'card', '${c.id}')" title="点击直接更换图标或编号" style="background:${badgeBg}; color:${badgeTxt}; font-size:${Math.max(12, Math.round(fpx * 0.56))}px;">${esc(c.badge)}</span>`
        : (isEdit ? `<span class="txt-badge-add" data-badge-pick="card:${c.id}" onclick="event.stopPropagation(); openBadgePopover(event, 'card', '${c.id}')" style="color:${titleColor}; border-color:${badgeTxt};">+ 图标</span>` : '');
      return `
        <article class="wb-card kind-text ts-${styleMode} ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''} ${isEdit ? 'is-editing' : ''}"
                 data-cid="${c.id}" style="left:${c.x}px; top:${c.y}px; width:${c.w || 460}px; ${boxStyle}">
          <div class="txt-float-bar">
            <button class="tiny-btn" style="${styleMode==='banner'?'background:#0F172A;color:#FFF;border-color:#0F172A;':''}" onclick="event.stopPropagation(); quickSetTextStyle('${c.id}','banner')" title="高对比实色大横幅">横幅</button>
            <button class="tiny-btn" style="${styleMode==='header'?'background:#EFF6FF;color:#2563EB;border-color:#93C5FD;':''}" onclick="event.stopPropagation(); quickSetTextStyle('${c.id}','header')" title="章节大标题">大标题</button>
            <button class="tiny-btn" style="${styleMode==='callout'?'background:#EFF6FF;color:#2563EB;border-color:#93C5FD;':''}" onclick="event.stopPropagation(); quickSetTextStyle('${c.id}','callout')" title="醒目提示条">提示条</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); stepTextSize('${c.id}',-1)" title="缩小字号">A−</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); stepTextSize('${c.id}',1)" title="放大字号">A+</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="拉连线">${wbIcon('link', 12)}</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); openTextModal('${c.id}')" title="编辑颜色、徽章与对齐">编辑</button>
          </div>
          <div class="txt-main-row ${alignCls}">
            ${badgeHtml}
            <div class="txt-title ${isEdit ? 'editable-active' : ''}" data-inline-field="title" data-cid="${c.id}" contenteditable="${isEdit ? 'true' : 'false'}" spellcheck="false" style="font-size:${fpx}px; color:${isEdit ? '#0F172A' : titleColor};">${esc(c.title)}</div>
          </div>
          <div class="txt-body ${alignCls} ${isEdit ? 'editable-active' : 'md-view'}" data-inline-field="body" data-cid="${c.id}" contenteditable="${isEdit ? 'true' : 'false'}" spellcheck="false" style="font-size:${bodyPx}px; color:${isEdit ? '#0F172A' : bodyColor};">${isEdit ? esc(c.body) : renderMarkdown(c.body, c.id)}</div>
          <div class="card-resize" data-cresize="${c.id}" style="color:${styleMode==='banner' ? titleColor : '#64748B'};" title="拖拽调整宽度">↔</div>
        </article>
      `;
    }

    function isTableStatusCol(colName) {
      return /^(当前|进度|任务|验收|确认)?状态$/.test(String(colName || '').trim());
    }
    function getTableStatusTone(val) {
      const s = String(val || '').trim();
      if (/🟢|✅|正常|已完成|已确认|通过/.test(s)) return 'tone-green';
      if (/🔴|阻塞|急需|超期|失败|待确认/.test(s)) return 'tone-red';
      if (/🟡|风险|推进中|摸底中|待收口|讨论中|联调中/.test(s)) return 'tone-amber';
      return 'tone-slate';
    }
    const TBL_STATUS_GROUPS = [
      { tone: 'tone-green', items: ['正常', '正常推进', '已完成', '已确认'] },
      { tone: 'tone-amber', items: ['推进中', '摸底中', '有风险', '待收口'] },
      { tone: 'tone-red',   items: ['阻塞', '急需拍板', '已超期'] },
      { tone: 'tone-slate', items: ['待输入', '待启动', '待前置'] }
    ];
    let activeTableStatusCtx = null;
    window.closeTableStatusPicker = () => {
      activeTableStatusCtx = null;
      const pop = document.getElementById('tblStatusPopover');
      if (pop) pop.classList.add('hidden');
    };
    window.openTableStatusPicker = (e, cid, ri, ci) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'table') return;
      if (typeof closeBadgePopover === 'function') closeBadgePopover();
      const curVal = String((c.rows[ri] && c.rows[ri][ci]) ?? '').trim();
      activeTableStatusCtx = { cid, ri, ci };
      const pop = document.getElementById('tblStatusPopover');
      const box = document.getElementById('tspOptions');
      const inp = document.getElementById('tspInput');
      if (!pop || !box) return;
      box.innerHTML = TBL_STATUS_GROUPS.map(g => `
        <div class="tsp-group">
          ${g.items.map(lbl => `<button type="button" class="tsp-opt ${g.tone} ${curVal === lbl ? 'active' : ''}" onclick="applyTableStatusPicker('${lbl.replace(/'/g, "\\'")}')">${esc(lbl)}</button>`).join('')}
        </div>
      `).join('');
      if (inp) inp.value = curVal;
      pop.classList.remove('hidden');
      const rect = e.currentTarget.getBoundingClientRect();
      const pw = pop.offsetWidth || 292, ph = pop.offsetHeight || 220;
      let left = rect.left, top = rect.bottom + 6;
      if (left + pw > window.innerWidth - 12) left = Math.max(12, window.innerWidth - pw - 12);
      if (top + ph > window.innerHeight - 12) top = Math.max(12, rect.top - ph - 6);
      pop.style.left = left + 'px';
      pop.style.top = top + 'px';
    };
    window.applyTableStatusPicker = val => {
      if (!activeTableStatusCtx) return;
      const { cid, ri, ci } = activeTableStatusCtx;
      const c = state.cards.find(x => x.id === cid);
      const nextVal = String(val || '').trim();
      closeTableStatusPicker();
      if (!c || c.kind !== 'table' || !nextVal) return;
      if (!c.rows[ri]) c.rows[ri] = [];
      if ((c.rows[ri][ci] || '') !== nextVal) {
        pushUndo();
        c.rows[ri][ci] = nextVal;
        persistOnly();
        renderAll();
      }
    };
    document.addEventListener('pointerdown', e => {
      const pop = document.getElementById('tblStatusPopover');
      if (pop && !pop.classList.contains('hidden') && !e.target.closest('#tblStatusPopover') && !e.target.closest('.tbl-status-pill')) {
        closeTableStatusPicker();
      }
    });

    function renderTableCardHtml(c, isSel, isSrc) {
      const cols = Array.isArray(c.cols) && c.cols.length ? c.cols : ['列 1', '列 2'];
      const rows = Array.isArray(c.rows) ? c.rows : [];
      const hx = normalizeHex(c.color || '#1E293B', '#1E293B');
      const hTxt = isLightHex(hx) ? '#0F172A' : '#FFFFFF';
      return `
        <article class="wb-card kind-table ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''}"
                 data-cid="${c.id}" style="left:${c.x}px; top:${c.y}px; width:${c.w || 580}px; border-color:${hexRgba(hx, 0.55)};">
          <div class="tbl-hd" data-table-move="${c.id}" style="background:linear-gradient(90deg, ${hx}, ${darkenHex(hx, 0.78)}); color:${hTxt};">
            <div>
              <div class="tbl-hd-title">${esc(c.title)}</div>
              ${c.body ? `<div class="tbl-hd-sub">${esc(c.body)}</div>` : ''}
            </div>
            <div class="gantt-hd-acts">
              <button class="g-btn" onclick="event.stopPropagation(); addTableRow('${c.id}', true)">+ 行</button>
              <button class="g-btn" onclick="event.stopPropagation(); addTableCol('${c.id}')">+ 列</button>
              <button class="g-btn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="连线">${wbIcon('link', 12)}</button>
              <button class="g-btn" onclick="event.stopPropagation(); openTableModal('${c.id}')">设置</button>
            </div>
          </div>
          <div class="tbl-wrap">
            <table class="wb-tbl">
              <thead>
                <tr>
                  ${cols.map((col, ci) => `
                    <th>
                      <div class="tbl-cell ${countQuestionSentencesInText(col) ? 'has-q' : ''}" contenteditable="true" spellcheck="false"
                           data-tbl-id="${c.id}" data-tbl-r="-1" data-tbl-c="${ci}"
                           onfocus="onTableCellFocus('${c.id}')"
                           onblur="commitTableCell('${c.id}', -1, ${ci}, this)"
                           onkeydown="handleTableCellKey(event, '${c.id}', -1, ${ci})">${esc(col)}</div>
                      ${cols.length > 1 ? `<button type="button" class="tbl-del-col" onclick="event.stopPropagation(); deleteTableCol('${c.id}', ${ci})" title="删除此列">×</button>` : ''}
                    </th>
                  `).join('')}
                  <th class="tbl-row-act"></th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((row, ri) => `
                  <tr>
                    ${cols.map((col, ci) => {
                      const cellVal = row[ci] ?? '';
                      if (isTableStatusCol(col)) {
                        const tone = getTableStatusTone(cellVal);
                        return `
                          <td>
                            <div class="tbl-status-wrap">
                              <button type="button" class="tbl-status-pill ${tone}"
                                      data-tbl-id="${c.id}" data-tbl-r="${ri}" data-tbl-c="${ci}"
                                      onclick="event.stopPropagation(); openTableStatusPicker(event, '${c.id}', ${ri}, ${ci})"
                                      title="点击下拉切换状态或自定义">
                                <span>${esc(String(cellVal || '待输入').replace(/^[🟢🟡🔴⚪✅]\s*/, ''))}</span><span class="tsp-caret">▾</span>
                              </button>
                            </div>
                          </td>`;
                      }
                      return `
                        <td>
                          <div class="tbl-cell ${countQuestionSentencesInText(cellVal) ? 'has-q' : ''}" contenteditable="true" spellcheck="false"
                               data-tbl-id="${c.id}" data-tbl-r="${ri}" data-tbl-c="${ci}"
                               onfocus="onTableCellFocus('${c.id}')"
                               onblur="commitTableCell('${c.id}', ${ri}, ${ci}, this)"
                               onkeydown="handleTableCellKey(event, '${c.id}', ${ri}, ${ci})">${esc(cellVal)}</div>
                        </td>`;
                    }).join('')}
                    <td class="tbl-row-act">
                      ${rows.length > 1 ? `<button type="button" class="tbl-del-row" onclick="event.stopPropagation(); deleteTableRow('${c.id}', ${ri})" title="删除此行">×</button>` : ''}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <div class="tbl-foot">
            <span>${rows.length} 行 × ${cols.length} 列 · 单击单元格直接编辑，Tab 跳下一格</span>
            <span>${(() => {
              if (!c.frameId) return '';
              const fr = state.frames.find(x => x.id === c.frameId); if (!fr) return '';
              const fhx = normalizeHex(fr.color || 'slate', '#64748B');
              return `<span class="c-frame-tag" style="border-color:${hexRgba(fhx, 0.45)};"><span style="width:6px;height:6px;border-radius:50%;background:${fhx};"></span>${esc(fr.title)}</span>`;
            })()}</span>
          </div>
          <div class="card-resize" data-cresize="${c.id}" title="拖拽调整表格宽度">↔</div>
        </article>
      `;
    }

    const FLOW_SHAPE_DEFAULTS = {
      start: '#059669',
      step: '#2563EB',
      decision: '#D97706',
      exception: '#DC2626'
    };
    function renderFlowCardHtml(c, isSel, isSrc, isEdit) {
      const sh = c.flowShape || 'step';
      const hx = normalizeHex(c.color || FLOW_SHAPE_DEFAULTS[sh] || '#2563EB', '#2563EB');
      const lightBg = isLightHex(hx);
      let boxStyle = '', titleColor = '#0F172A', subColor = '#475569', roleBg = hexRgba(hx, 0.14), roleTxt = darkenHex(hx, 0.55);
      if (sh === 'start') {
        boxStyle = `background:linear-gradient(135deg, ${hx}, ${darkenHex(hx, 0.78)}); border-color:${darkenHex(hx, 0.65)}; color:${lightBg ? '#0F172A' : '#FFFFFF'}; box-shadow:0 8px 20px ${hexRgba(hx, 0.28)};`;
        titleColor = lightBg ? '#0F172A' : '#FFFFFF';
        subColor = lightBg ? 'rgba(15,23,42,0.8)' : 'rgba(255,255,255,0.88)';
        roleBg = lightBg ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.22)'; roleTxt = titleColor;
      } else if (sh === 'step') {
        boxStyle = `background:${mixWhite(hx, 0.10)}; border-color:${hx}; border-top:4px solid ${hx};`;
        titleColor = '#0F172A';
      } else if (sh === 'exception') {
        boxStyle = `background:${mixWhite(hx, 0.14)}; border-color:${hx};`;
        titleColor = darkenHex(hx, 0.45);
      } else if (sh === 'decision') {
        titleColor = darkenHex(hx, 0.42);
      }
      const w = c.w || (sh === 'decision' ? 236 : (sh === 'start' ? 196 : 220));
      const isJumpTarget = !!(jumpSpotlight && jumpSpotlight.targetCid === c.id);
      return `
        <article class="wb-card kind-flow fs-${sh} ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''} ${isEdit ? 'is-editing' : ''} ${isJumpTarget ? 'jump-target-active' : ''}"
                 data-cid="${c.id}" style="left:${c.x}px; top:${c.y}px; width:${w}px; ${boxStyle}">
          ${sh === 'decision' ? `
            <svg class="flow-diamond-svg" viewBox="0 0 240 120" preserveAspectRatio="none">
              <polygon class="flow-diamond-poly" points="120,3 237,60 120,117 3,60" fill="${mixWhite(hx, 0.16)}" stroke="${hx}" stroke-width="2.4" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
            </svg>
          ` : ''}
          <div class="txt-float-bar">
            <button class="tiny-btn" style="${sh==='start'?'background:#ECFDF5;color:#059669;border-color:#6EE7B7;':''}" onclick="event.stopPropagation(); quickSetFlowShape('${c.id}','start')">起止</button>
            <button class="tiny-btn" style="${sh==='step'?'background:#EFF6FF;color:#2563EB;border-color:#93C5FD;':''}" onclick="event.stopPropagation(); quickSetFlowShape('${c.id}','step')">步骤</button>
            <button class="tiny-btn" style="${sh==='decision'?'background:#FFFBEB;color:#D97706;border-color:#FCD34D;':''}" onclick="event.stopPropagation(); quickSetFlowShape('${c.id}','decision')">判断◇</button>
            <button class="tiny-btn" style="${sh==='exception'?'background:#FEF2F2;color:#DC2626;border-color:#FCA5A5;':''}" onclick="event.stopPropagation(); quickSetFlowShape('${c.id}','exception')">异常</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="连线到已有节点">${wbIcon('link', 12)}</button>
            <button class="tiny-btn" onclick="event.stopPropagation(); openFlowModal('${c.id}')" title="改角色、颜色、分区">编辑</button>
          </div>
          <div class="flow-inner">
            ${c.owner ? `<span class="flow-role-tag" style="background:${roleBg}; color:${roleTxt};">${esc(c.owner)}</span>` : ''}
            <div class="flow-title ${isEdit ? 'editable-active' : ''}" data-inline-field="title" data-cid="${c.id}" contenteditable="${isEdit ? 'true' : 'false'}" spellcheck="false" style="color:${isEdit ? '#0F172A' : titleColor};">${isEdit ? esc(c.title) : escQ(c.title)}</div>
            <div class="flow-sub ${isEdit ? 'editable-active' : ''}" data-inline-field="body" data-cid="${c.id}" contenteditable="${isEdit ? 'true' : 'false'}" spellcheck="false" style="color:${isEdit ? '#0F172A' : subColor};">${isEdit ? esc(c.body) : escQ(c.body)}</div>
          </div>
          <button type="button" class="flow-qadd qa-r" onclick="event.stopPropagation(); addNextFlowNode('${c.id}','r')" title="${sh==='decision'?'向右延伸「是」分支':'向右延伸下一步'}">+</button>
          <button type="button" class="flow-qadd qa-b" onclick="event.stopPropagation(); addNextFlowNode('${c.id}','b')" title="${sh==='decision'?'向下延伸「否」分支':'向下延伸下一步'}">+</button>
          <button type="button" class="flow-qadd qa-l" onclick="event.stopPropagation(); addNextFlowNode('${c.id}','l')" title="向左延伸下一步">+</button>
          <button type="button" class="flow-qadd qa-t" onclick="event.stopPropagation(); addNextFlowNode('${c.id}','t')" title="向上延伸下一步">+</button>
          <div class="card-resize" data-cresize="${c.id}" style="color:${sh==='start'?titleColor:'#64748B'};" title="拖拽调整宽度">↔</div>
        </article>
      `;
    }

    function fmtFileSize(bytes) {
      const n = Number(bytes) || 0;
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / (1024 * 1024)).toFixed(2) + ' MB';
    }
    function getDefaultUploaderName() {
      return (wbStoreGet('wb_pref_uploader') || wbStoreGet('wb_pref_decider') || '我').trim() || '我';
    }
    function setDefaultUploaderName(name) {
      const v = String(name || '').trim();
      if (!v) return;
      wbStoreSet('wb_pref_uploader', v);
      wbStoreSet('wb_pref_decider', v);
    }
    function fmtUploadTime(ts) {
      if (!ts) return '';
      if (typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(ts.trim())) return ts.trim();
      const d = new Date(ts);
      if (Number.isNaN(d.getTime())) return String(ts);
      const pad = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    window.quickEditUploader = async cid => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      if (c.locked) { toast('该卡片已锁定，请先解锁再修改'); return; }
      const cur = c.uploadedBy || getDefaultUploaderName();
      const next = await wbPrompt('修改文件上传人（同时记为后续上传默认人）：', cur, '修改上传人');
      if (next === null) return;
      const val = next.trim();
      if (!val) return;
      saveState();
      c.uploadedBy = val;
      if (!c.uploadedAt) c.uploadedAt = new Date().toISOString();
      setDefaultUploaderName(val);
      persistOnly(); renderCards();
      toast(`已更新上传人为：${val}`);
    };
    function fileTypeStyle(name, mime) {
      const ext = ((name || '').split('.').pop() || '').toUpperCase().slice(0, 5);
      if (ext === 'PDF' || (mime || '').includes('pdf')) return { ext: 'PDF', ico: 'file-text', color: '#DC2626' };
      if (['XLS','XLSX','CSV','NUMB'].includes(ext)) return { ext: ext || 'XLS', ico: 'table', color: '#059669' };
      if (['DOC','DOCX','PAGES','RTF'].includes(ext)) return { ext: ext || 'DOC', ico: 'file-text', color: '#2563EB' };
      if (['PPT','PPTX','KEY'].includes(ext)) return { ext: ext || 'PPT', ico: 'banner', color: '#EA580C' };
      if (['MD','TXT','JSON','HTML','HTM','XML','YAML','YML'].includes(ext)) return { ext: ext || 'DOC', ico: 'code', color: '#7C3AED' };
      if (['ZIP','RAR','7Z','TAR','GZ'].includes(ext)) return { ext: ext || 'ZIP', ico: 'archive', color: '#D97706' };
      return { ext: ext || 'FILE', ico: 'paperclip', color: '#475569' };
    }
    function renderFileCardHtml(c, isSel, isSrc, isEdit) {
      const st = STATUS_MAP[c.status] || STATUS_MAP.idea;
      const fs = fileTypeStyle(c.fileName || c.title, c.fileType);
      const hx = normalizeHex(c.color || fs.color, fs.color);
      return `
        <article class="wb-card kind-file ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''} ${isEdit ? 'is-editing' : ''}"
                 data-cid="${c.id}" style="left:${c.x}px; top:${c.y}px; width:${c.w || 310}px; border-color:${hexRgba(hx, 0.55)}; border-top:4px solid ${hx}; background:${mixWhite(hx, 0.05)};">
          <div class="c-head">
            <div class="c-tags">
              <span class="pill ${st.cls}" style="cursor:pointer;" onclick="event.stopPropagation(); cycleCardStatus('${c.id}')">${renderStatusBadge(st)}</span>
              <span class="pill" style="background:${hexRgba(hx, 0.14)}; color:${darkenHex(hx, 0.6)};">${wbIcon('paperclip', 11)}<span>${esc(c.fileExt || fs.ext)}</span></span>
            </div>
            <div class="c-act">
              <button class="tiny-btn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="拉连线">${wbIcon('link', 12)}</button>
              <button class="tiny-btn" onclick="event.stopPropagation(); openCardModal('${c.id}')" title="编辑详情">编辑</button>
            </div>
          </div>
          <div class="file-banner">
            <div class="file-ext-box" style="background:${hx};">${wbIcon(fs.ico, 15)}<span>${esc((c.fileExt || fs.ext).slice(0,4))}</span></div>
            <div class="file-meta">
              <div class="file-name ${isEdit ? 'editable-active' : ''}" data-inline-field="title" data-cid="${c.id}" contenteditable="${isEdit ? 'true' : 'false'}" spellcheck="false">${esc(c.title)}</div>
              <div class="file-size">${esc(c.fileName || '')} · ${fmtFileSize(c.fileSize)}</div>
            </div>
          </div>
          <div class="file-upload-meta">
            <button type="button" class="file-uploader-btn" onclick="event.stopPropagation(); quickEditUploader('${c.id}')" title="点击修改上传人">${wbIcon('user', 11)}<span>${esc(c.uploadedBy || '未记上传人')}</span></button>
            <span>${wbIcon('clock', 11)}<span>${esc(fmtUploadTime(c.uploadedAt) || '未记时间')}</span></span>
          </div>
          <div class="file-acts">
            <button type="button" class="file-act-btn primary" onclick="event.stopPropagation(); previewFileCard('${c.id}')">${wbIcon('eye', 13)}<span>预览查看</span></button>
            <button type="button" class="file-act-btn" onclick="event.stopPropagation(); downloadFileCard('${c.id}')">${wbIcon('download', 13)}<span>下载</span></button>
          </div>
          ${isEdit
            ? `<textarea class="c-body-ta editable-active" data-inline-field="body" data-cid="${c.id}" spellcheck="false" oninput="handleMdTaInput(event)" onkeydown="handleMdTaKey(event)" placeholder="补充文件说明、版本号或关键结论（支持 Markdown）...">${esc(c.body)}</textarea>
               <div class="md-mini-bar"><button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','ul')">• 列表</button><button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','check')">☑ 待办</button><button type="button" class="md-mbtn" style="margin-left:auto;background:var(--blue);color:#FFF;border-color:var(--blue);" onmousedown="event.preventDefault()" onclick="commitInlineEdit()">完成</button></div>`
            : `<div class="c-body md-view" data-inline-field="body" data-cid="${c.id}">${renderMarkdown(c.body, c.id)}</div>`
          }
          <div class="c-foot">
            <span>${c.owner ? '对接：' + esc(c.owner) : '双击可补充文件备注'}</span>
            ${(() => {
              if (!c.frameId) return '';
              const fr = state.frames.find(x => x.id === c.frameId); if (!fr) return '';
              const fhx = normalizeHex(fr.color || 'slate', '#64748B');
              return `<span class="c-frame-tag" style="border-color:${hexRgba(fhx, 0.45)};"><span style="width:6px;height:6px;border-radius:50%;background:${fhx};flex-shrink:0;"></span>${esc(fr.title)}</span>`;
            })()}
          </div>
          <div class="card-resize" data-cresize="${c.id}" title="拖拽调整宽度">↔</div>
        </article>
      `;
    }

    const TL_STATUS_META = {
      todo:  { label: '待开始', icon: '○', color: '#64748B', bg: '#F1F5F9', fg: '#475569' },
      doing: { label: '进行中', icon: '●', color: '#2563EB', bg: '#DBEAFE', fg: '#1D4ED8' },
      done:  { label: '已完成', icon: '✓', color: '#059669', bg: '#D1FAE5', fg: '#047857' },
      risk:  { label: '风险/卡点', icon: '!', color: '#DC2626', bg: '#FEE2E2', fg: '#B91C1C' }
    };
    const TL_STATUS_ORDER = ['todo', 'doing', 'done', 'risk'];

    function renderTimelineCardHtml(c, isSel, isSrc) {
      const items = Array.isArray(c.tlItems) ? c.tlItems : [];
      const layout = c.tlLayout === 'vertical' ? 'vertical' : 'horizontal';
      const hx = normalizeHex(c.color || '#2563EB', '#2563EB');
      const lightHd = isLightHex(hx);
      const doneCnt = items.filter(it => it.status === 'done').length;
      const pct = items.length ? Math.round((doneCnt / items.length) * 100) : 0;
      const frameObj = c.frameId ? state.frames.find(x => x.id === c.frameId) : null;
      const framePill = frameObj ? (() => {
        const fhx = normalizeHex(frameObj.color || 'slate', '#64748B');
        return `<span class="c-frame-pill" style="border-color:${hexRgba(fhx, 0.45)};"><span class="c-frame-dot" style="background:${fhx};"></span><span style="overflow:hidden;text-overflow:ellipsis;">${esc(frameObj.title)}</span></span>`;
      })() : '';

      let bodyHtml = '';
      if (layout === 'horizontal') {
        const nodesHtml = items.map((it, idx) => {
          const sm = TL_STATUS_META[it.status] || TL_STATUS_META.todo;
          const nc = it.color ? normalizeHex(it.color, sm.color) : sm.color;
          const prevIt = idx > 0 ? items[idx - 1] : null;
          const leftDone = prevIt && prevIt.status === 'done';
          const rightDone = it.status === 'done';
          return `
            <div class="tl-h-node">
              <div class="tl-h-top">
                <span class="tl-date-pill" style="background:${hexRgba(nc, 0.12)}; color:${nc}; border-color:${hexRgba(nc, 0.35)};" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}','${it.id}')" title="点击编辑此节点">${esc(it.date || '待定')}</span>
                <div class="tl-node-ops">
                  ${idx > 0 ? `<button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); moveTimelineNode('${c.id}','${it.id}',-1)" title="前移">←</button>` : ''}
                  ${idx < items.length - 1 ? `<button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); moveTimelineNode('${c.id}','${it.id}',1)" title="后移">→</button>` : ''}
                  <button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}','${it.id}')" title="编辑节点">✎</button>
                </div>
              </div>
              <div class="tl-h-axis">
                ${idx > 0 ? `<div class="tl-h-line-l" style="background:${leftDone ? '#059669' : '#CBD5E1'};"></div>` : ''}
                ${idx < items.length - 1 ? `<div class="tl-h-line-r" style="background:${rightDone ? '#059669' : '#CBD5E1'};"></div>` : ''}
                <button type="button" class="tl-dot" style="background:${nc}; color:${nc};" onclick="event.stopPropagation(); cycleTimelineNodeStatus('${c.id}','${it.id}')" title="点击切换状态（当前：${sm.label}）"><span style="color:#FFF;">${sm.icon}</span></button>
              </div>
              <div class="tl-node-card" style="border-top:3px solid ${nc};" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}','${it.id}')">
                <div class="tl-node-title">${escQ(it.title || '未命名里程碑')}</div>
                ${it.desc ? `<div class="tl-node-desc md-view">${renderMarkdown(it.desc, c.id)}</div>` : ''}
                <div class="tl-node-meta">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.owner ? wbIcon('user', 11) + ' ' + esc(it.owner) : '点击补充责任人'}</span>
                  <span class="tl-st-badge" style="background:${sm.bg}; color:${sm.fg};">${sm.label}</span>
                </div>
              </div>
            </div>`;
        }).join('');
        bodyHtml = `<div class="tl-horiz-wrap">${nodesHtml}<button type="button" class="tl-h-add" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}', null)" title="新增一个时间线节点"><span style="font-size:18px; line-height:1;">＋</span><span>加节点</span></button></div>`;
      } else {
        const nodesHtml = items.map((it, idx) => {
          const sm = TL_STATUS_META[it.status] || TL_STATUS_META.todo;
          const nc = it.color ? normalizeHex(it.color, sm.color) : sm.color;
          return `
            <div class="tl-v-node">
              <div class="tl-v-rail">
                ${idx < items.length - 1 ? `<div class="tl-v-line" style="background:${it.status === 'done' ? '#059669' : '#CBD5E1'};"></div>` : ''}
                <button type="button" class="tl-dot" style="background:${nc}; color:${nc};" onclick="event.stopPropagation(); cycleTimelineNodeStatus('${c.id}','${it.id}')" title="点击切换状态（当前：${sm.label}）"><span style="color:#FFF;">${sm.icon}</span></button>
              </div>
              <div class="tl-node-card" style="border-left:3.5px solid ${nc};" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}','${it.id}')">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;">
                  <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <span class="tl-date-pill" style="background:${hexRgba(nc, 0.12)}; color:${nc}; border-color:${hexRgba(nc, 0.35)};">${esc(it.date || '待定')}</span>
                    <span class="tl-st-badge" style="background:${sm.bg}; color:${sm.fg};">${sm.label}</span>
                    ${it.owner ? `<span style="font-size:11px; color:var(--muted); font-weight:700;">${wbIcon('user', 11)}<span>${esc(it.owner)}</span></span>` : ''}
                  </div>
                  <div class="tl-node-ops">
                    ${idx > 0 ? `<button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); moveTimelineNode('${c.id}','${it.id}',-1)" title="上移">↑</button>` : ''}
                    ${idx < items.length - 1 ? `<button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); moveTimelineNode('${c.id}','${it.id}',1)" title="下移">↓</button>` : ''}
                    <button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}','${it.id}')" title="编辑节点">✎</button>
                  </div>
                </div>
                <div class="tl-node-title">${escQ(it.title || '未命名里程碑')}</div>
                ${it.desc ? `<div class="tl-node-desc md-view">${renderMarkdown(it.desc, c.id)}</div>` : ''}
              </div>
            </div>`;
        }).join('');
        bodyHtml = `<div class="tl-vert-wrap">${nodesHtml}<button type="button" class="tl-v-add" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}', null)">＋ 添加时间线节点</button></div>`;
      }

      return `
        <article class="wb-card kind-timeline ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''}" data-cid="${c.id}"
                 style="left:${c.x}px; top:${c.y}px; width:${c.w || (layout === 'horizontal' ? 860 : 480)}px;">
          <div class="tl-head" data-timeline-move="${c.id}" style="background:linear-gradient(135deg, ${darkenHex(hx, 0.38)}, ${hx}); color:${lightHd ? '#0F172A' : '#FFFFFF'};">
            <div class="tl-head-l">
              <div class="tl-head-title-row">
                <span class="tl-head-title">${esc(c.title || '⏳ 项目时间线')}</span>
                <span class="tl-head-pct">已完成 ${doneCnt}/${items.length} · ${pct}%</span>
              </div>
              ${c.body ? `<div class="tl-head-sub">${esc(c.body)}</div>` : ''}
            </div>
            <div class="tl-head-acts">
              <button type="button" class="tl-hbtn" onclick="event.stopPropagation(); toggleTimelineLayout('${c.id}')" title="一键切换横向 / 纵向时间轴">${layout === 'horizontal' ? '↕ 切纵向' : '↔ 切横向'}</button>
              <button type="button" class="tl-hbtn" onclick="event.stopPropagation(); openTimelineNodeModal('${c.id}', null)">＋ 节点</button>
              <button type="button" class="tl-hbtn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="连线">${wbIcon('link', 12)}</button>
              <button type="button" class="tl-hbtn" onclick="event.stopPropagation(); openTimelineHeadModal('${c.id}')">编辑</button>
            </div>
          </div>
          <div class="tl-body">${bodyHtml}</div>
          <div class="tl-foot">
            <span>点圆点切状态 · 点节点改时间/交付物 · 拖顶栏移动</span>
            <span style="display:flex; align-items:center; gap:6px;">
              ${framePill}
              <span style="cursor:ew-resize; padding:0 4px;" data-cresize="${c.id}" title="拖拽调整宽度">↔</span>
            </span>
          </div>
        </article>
      `;
    }

    const TODO_PRIO_ORDER = ['P0', 'P1', 'P2'];
    const TODO_MOD_ORDER = ['模块一', '模块二', '模块三', '模块四', '模块五', '模块六', '模块七', '模块八', '模块九', '线下筹备'];
    function getTodoItemModule(it) {
      if (it && it.module && String(it.module).trim()) return String(it.module).trim();
      const m = String((it && it.text) || '').match(/^【([^·】]+)/);
      return m ? m[1].trim() : '';
    }
    function formatTodoDisplayText(text, activeMod, itemMod) {
      const s = String(text || '未命名待办');
      if (!itemMod) return s;
      const prefix = '【' + itemMod + '·';
      if (s.startsWith(prefix)) {
        const rest = s.slice(prefix.length);
        const closeIdx = rest.indexOf('】');
        if (closeIdx > 0) return rest.slice(0, closeIdx) + '：' + rest.slice(closeIdx + 1);
      }
      return s;
    }
    function renderTodoCardHtml(c, isSel, isSrc) {
      const items = Array.isArray(c.todoItems) ? c.todoItems : [];
      const filter = c.todoFilter || 'all';
      const today = todayStr();
      const doneCnt = items.filter(it => it.done).length;
      const pct = items.length ? Math.round((doneCnt / items.length) * 100) : 0;
      const hx = normalizeHex(c.color || '#059669', '#059669');
      const lightHd = isLightHex(hx);

      // Collect unique modules sorted by natural module order
      const modCounts = {};
      items.forEach(it => {
        const m = getTodoItemModule(it);
        if (m) modCounts[m] = (modCounts[m] || 0) + 1;
      });
      const modList = Object.keys(modCounts).sort((a, b) => {
        const ia = TODO_MOD_ORDER.indexOf(a), ib = TODO_MOD_ORDER.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b, 'zh-CN');
      });
      const hasMods = modList.length > 0;
      let modFilter = c.todoModuleFilter || (hasMods ? modList[0] : 'all');
      if (modFilter !== 'all' && !modCounts[modFilter]) modFilter = hasMods ? modList[0] : 'all';

      const modScopedItems = (hasMods && modFilter !== 'all')
        ? items.filter(it => getTodoItemModule(it) === modFilter)
        : items;
      const scopedDoneCnt = modScopedItems.filter(it => it.done).length;
      const openCnt = modScopedItems.length - scopedDoneCnt;
      const overdueCnt = modScopedItems.filter(it => !it.done && it.due && it.due < today).length;
      const visibleItems = modScopedItems.filter(it => filter === 'open' ? !it.done : (filter === 'done' ? !!it.done : true));

      const modBarHtml = hasMods ? `
          <div class="td-mod-bar">
            ${modList.map(m => {
              const mItems = items.filter(it => getTodoItemModule(it) === m);
              const mDone = mItems.filter(it => it.done).length;
              const cntStr = mDone > 0 ? `${mDone}/${mItems.length}` : `${mItems.length}`;
              return `<button type="button" class="td-mod-tab ${modFilter === m ? 'active' : ''}" onclick="event.stopPropagation(); setTodoModuleFilter('${c.id}','${esc(m)}')">${esc(m)}<span class="td-mod-cnt">${cntStr}</span></button>`;
            }).join('')}
            <button type="button" class="td-mod-tab ${modFilter === 'all' ? 'active' : ''}" onclick="event.stopPropagation(); setTodoModuleFilter('${c.id}','all')">全部<span class="td-mod-cnt">${items.length}</span></button>
          </div>` : '';

      const frameObj = c.frameId ? state.frames.find(x => x.id === c.frameId) : null;
      const framePill = frameObj ? (() => {
        const fhx = normalizeHex(frameObj.color || 'slate', '#64748B');
        return `<span class="c-frame-pill" style="border-color:${hexRgba(fhx, 0.45)};"><span class="c-frame-dot" style="background:${fhx};"></span><span style="overflow:hidden;text-overflow:ellipsis;">${esc(frameObj.title)}</span></span>`;
      })() : '';

      const rowsHtml = visibleItems.length ? visibleItems.map(it => {
        const realIdx = items.findIndex(x => x.id === it.id);
        const pr = (it.priority || 'P1').toUpperCase();
        const prCls = pr === 'P0' ? 'p0' : (pr === 'P2' ? 'p2' : 'p1');
        const itemMod = getTodoItemModule(it);
        const modPillHtml = (hasMods && modFilter === 'all' && itemMod) ? `<span class="td-mod-pill">${esc(itemMod)}</span>` : '';
        const dispText = formatTodoDisplayText(it.text, modFilter, itemMod);
        const hasSrc = !!(it.sourceCardId && state.cards.some(x => x.id === it.sourceCardId));
        const mainClick = hasSrc
          ? `event.stopPropagation(); jumpToTodoSourceCard('${esc(it.sourceCardId)}','${c.id}','${esc(it.id)}')`
          : `event.stopPropagation(); openTodoItemModal('${c.id}','${it.id}')`;
        const mainTitle = hasSrc ? '点击直接跳转到原模块卡片并高亮对应内容' : '点击编辑待办详情';
        let dueHtml = '';
        if (it.due) {
          if (!it.done && it.due < today) dueHtml = `<span class="td-tag overdue" onclick="event.stopPropagation(); openTodoItemModal('${c.id}','${it.id}')" title="点击修改截止时间" style="cursor:pointer;">${wbIcon('alert-circle', 11)}<span>已超期 ${esc(it.due.slice(5))}</span></span>`;
          else if (!it.done && it.due === today) dueHtml = `<span class="td-tag today" onclick="event.stopPropagation(); openTodoItemModal('${c.id}','${it.id}')" title="点击修改截止时间" style="cursor:pointer;">${wbIcon('clock', 11)}<span>今日截止</span></span>`;
          else dueHtml = `<span class="td-tag" onclick="event.stopPropagation(); openTodoItemModal('${c.id}','${it.id}')" title="点击修改截止时间" style="cursor:pointer;">${wbIcon('calendar', 11)}<span>${esc(it.due.slice(5))}</span></span>`;
        } else {
          dueHtml = `<span class="td-due-add" onclick="event.stopPropagation(); openTodoItemModal('${c.id}','${it.id}')" title="点击自行填写截止时间">${wbIcon('calendar', 11)}<span>+填时间</span></span>`;
        }
        const srcHtml = hasSrc
          ? `<span class="td-src-link" onclick="event.stopPropagation(); jumpToTodoSourceCard('${esc(it.sourceCardId)}','${c.id}','${esc(it.id)}')" title="点击跳转到原卡片并高亮对应内容：${esc(it.sourceCardTitle || it.sourceCardId)}">↗ ${esc(it.sourceCardTitle || '原卡片')}</span>`
          : '';
        const isJumpOrigin = !!(jumpSpotlight && jumpSpotlight.fromTodoCid === c.id && jumpSpotlight.itemId === it.id);
        const confirmedHtml = it.confirmedText ? `<div class="td-confirmed">${wbIcon('check-circle', 12)}<span>${escQ(it.confirmedText)}</span></div>` : '';
        const detailHtml = it.detailText ? `<div class="td-detail">${escQ(it.detailText)}</div>` : '';
        return `
          <div class="td-row ${it.done ? 'is-done' : ''} ${isJumpOrigin ? 'td-jump-origin' : ''}" data-todo-item-id="${esc(it.id)}">
            <input type="checkbox" class="td-chk" ${it.done ? 'checked' : ''} onclick="event.stopPropagation(); toggleTodoItemDone('${c.id}','${it.id}')" />
            <div class="td-main" onclick="${mainClick}" title="${mainTitle}">
              <div class="td-text-row">
                <span class="td-prio ${prCls}" onclick="event.stopPropagation(); cycleTodoItemPrio('${c.id}','${it.id}')" title="点击切换优先级 (P0/P1/P2)">${pr}</span>
                ${modPillHtml}
                <span class="td-text">${escQ(dispText)}</span>
              </div>
              ${detailHtml}
              ${confirmedHtml}
              ${it.note ? `<div class="td-note">${escQ(it.note)}</div>` : ''}
              <div class="td-meta">${it.owner ? `<span class="td-tag">${wbIcon('user', 11)}<span>${esc(it.owner)}</span></span>` : ''}${srcHtml}${dueHtml}</div>
            </div>
            <div class="td-ops">
              ${realIdx > 0 ? `<button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); moveTodoItem('${c.id}','${it.id}',-1)" title="上移">↑</button>` : ''}
              ${realIdx < items.length - 1 ? `<button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); moveTodoItem('${c.id}','${it.id}',1)" title="下移">↓</button>` : ''}
              <button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); openTodoItemModal('${c.id}','${it.id}')" title="编辑详情">✎</button>
              <button type="button" class="tl-mini-btn" onclick="event.stopPropagation(); removeTodoItemDirect('${c.id}','${it.id}')" title="删除">×</button>
            </div>
          </div>`;
      }).join('') : `<div style="padding:18px 8px; text-align:center; font-size:12px; color:var(--muted);">${filter === 'done' ? '暂无已完成的待办' : (filter === 'open' ? '🎉 当前模块待办已全部完成！' : '暂无待办，在下方输入回车即可添加')}</div>`;

      return `
        <article class="wb-card kind-todo ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''}" data-cid="${c.id}"
                 style="left:${c.x}px; top:${c.y}px; width:${c.w || 460}px;">
          <div class="td-head" data-todo-move="${c.id}" style="background:linear-gradient(135deg, ${darkenHex(hx, 0.36)}, ${hx}); color:${lightHd ? '#0F172A' : '#FFFFFF'};">
            <div class="tl-head-l">
              <div class="tl-head-title-row">
                <span class="tl-head-title">${esc(c.title || '待办清单')}</span>
                <span class="tl-head-pct">${doneCnt}/${items.length} · ${pct}%</span>
              </div>
              ${c.body ? `<div class="tl-head-sub">${esc(c.body)}</div>` : ''}
            </div>
            <div class="tl-head-acts">
              <button type="button" class="tl-hbtn" onclick="event.stopPropagation(); sortTodoItems('${c.id}')" title="按优先级排序并把已完成事项沉底">⬇ 沉底</button>
              <button type="button" class="tl-hbtn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="连线">${wbIcon('link', 12)}</button>
              <button type="button" class="tl-hbtn" onclick="event.stopPropagation(); openTodoHeadModal('${c.id}')">设置</button>
            </div>
          </div>
          <div class="td-prog-track"><div class="td-prog-fill" style="width:${pct}%; background:${hx};"></div></div>
          ${modBarHtml}
          <div class="td-filter-bar">
            <div class="td-tabs">
              <button type="button" class="td-tab ${filter === 'all' ? 'active' : ''}" onclick="event.stopPropagation(); setTodoFilter('${c.id}','all')">全部 ${modScopedItems.length}</button>
              <button type="button" class="td-tab ${filter === 'open' ? 'active' : ''}" onclick="event.stopPropagation(); setTodoFilter('${c.id}','open')">未完成 ${openCnt}</button>
              <button type="button" class="td-tab ${filter === 'done' ? 'active' : ''}" onclick="event.stopPropagation(); setTodoFilter('${c.id}','done')">已完成 ${scopedDoneCnt}</button>
            </div>
            ${overdueCnt ? `<span class="td-overdue-pill">${wbIcon('alert-circle', 11)}<span>超期 ${overdueCnt}</span></span>` : ''}
          </div>
          <div class="td-list">${rowsHtml}</div>
          <div class="td-quick-add">
            <select class="td-quick-prio" id="td-qp-${c.id}" onclick="event.stopPropagation()">
              <option value="P0">P0</option>
              <option value="P1" selected>P1</option>
              <option value="P2">P2</option>
            </select>
            <input type="text" class="td-quick-inp" data-todo-quick="${c.id}" placeholder="＋ 输入待办事项，按 Enter 秒加..."
                   onclick="event.stopPropagation()"
                   onkeydown="if(event.key==='Enter'){ event.preventDefault(); event.stopPropagation(); quickAddTodoItem('${c.id}', this); }" />
            <button type="button" class="tbtn primary" style="padding:5px 10px; font-size:11.5px;" onclick="event.stopPropagation(); quickAddTodoItem('${c.id}', this.previousElementSibling)">添加</button>
          </div>
          <div class="td-foot">
            <span>点内容跳原卡片 · 点 +填时间 / ✎ 编辑 · 点优先级切 P0/P1/P2</span>
            <span style="display:flex; align-items:center; gap:6px;">
              ${framePill}
              <span style="cursor:ew-resize; padding:0 4px;" data-cresize="${c.id}" title="拖拽调整宽度">↔</span>
            </span>
          </div>
        </article>`;
    }

    function renderCards() {
      if (typeof syncActiveInlineEditToCard === 'function') syncActiveInlineEditToCard();
      const savedScrolls = {};
      cardsLayer.querySelectorAll('.td-list, .tl-horiz-wrap, .tbl-wrap').forEach(el => {
        const card = el.closest('[data-cid]');
        if (card && (el.scrollTop > 0 || el.scrollLeft > 0)) {
          savedScrolls[card.dataset.cid] = { top: el.scrollTop, left: el.scrollLeft };
        }
      });
      const visible = getVisibleCards();
      cardsLayer.innerHTML = visible.map(c => {
        const isSel = isCardSelected(c.id);
        const isSrc = c.id === connectSourceId;
        if (c.kind === 'gantt') return renderGanttCardHtml(c, isSel, isSrc);
        if (c.kind === 'timeline') return renderTimelineCardHtml(c, isSel, isSrc);
        if (c.kind === 'todo') return renderTodoCardHtml(c, isSel, isSrc);
        if (c.kind === 'table') return renderTableCardHtml(c, isSel, isSrc);
        if (c.kind === 'file') return renderFileCardHtml(c, isSel, isSrc, c.id === editingCardId);
        if (c.kind === 'note') return renderNoteCardHtml(c, isSel, isSrc, c.id === editingCardId);
        if (c.kind === 'text') return renderTextCardHtml(c, isSel, isSrc, c.id === editingCardId);
        if (c.kind === 'flow') return renderFlowCardHtml(c, isSel, isSrc, c.id === editingCardId);

        const st = STATUS_MAP[c.status] || STATUS_MAP.idea;
        const isEdit = c.id === editingCardId;
        const kidsCount = getChildren(c.id).length;
        const descCount = kidsCount ? countDescendants(c.id) : 0;
        const isImg = c.kind === 'image';
        const roleCls = c.role === 'root' ? 'role-root' : (c.role === 'branch' ? 'role-branch' : '');
        const cardHex = normalizeHex(c.color || (c.role === 'root' ? '#1E3A8A' : '#FFFFFF'), '#FFFFFF');
        let cardColorStyle = '';
        if (c.role === 'root') {
          const rTxt = isLightHex(cardHex) ? '#0F172A' : '#FFFFFF';
          cardColorStyle = `background:linear-gradient(135deg, ${darkenHex(cardHex, 0.72)}, ${cardHex}) !important; border-color:${cardHex} !important; color:${rTxt};`;
        } else if (isImg) {
          cardColorStyle = cardHex !== '#FFFFFF' ? `border-color:${hexRgba(cardHex, 0.7)}; border-top:4px solid ${cardHex};` : '';
        } else if (cardHex !== '#FFFFFF') {
          cardColorStyle = `background:${mixWhite(cardHex, 0.11)}; border-color:${hexRgba(cardHex, 0.55)}; border-top:3.5px solid ${cardHex};`;
        }

        const isJumpTarget = !!(jumpSpotlight && jumpSpotlight.targetCid === c.id);
        const isJumpTitleHit = !!(isJumpTarget && jumpSpotlight.wholeCardMatch);
        const isJumpDrawerOpen = openCardJumpDrawers.has(c.id);
        return `
          <article class="wb-card ${isImg ? 'kind-image' : ''} ${roleCls} ${isSel ? 'selected' : ''} ${isSrc ? 'connect-src' : ''} ${isEdit ? 'is-editing' : ''} ${isJumpTarget ? 'jump-target-active' : ''} ${isJumpDrawerOpen ? 'is-jump-open' : ''}"
                   data-cid="${c.id}"
                   style="left:${c.x}px; top:${c.y}px; width:${c.w || (isImg ? 320 : 270)}px; ${cardColorStyle}">
            <div class="c-head">
              <div class="c-tags">
                ${c.role === 'root'
                  ? `<span class="pill" style="background:rgba(255,255,255,0.18);color:#FDE047;">${wbIcon("mindmap", 12)}<span>思维导图中心</span></span>`
                  : `<span class="pill ${st.cls}" style="cursor:pointer;" title="点击切换状态" onclick="event.stopPropagation(); cycleCardStatus('${c.id}')">${renderStatusBadge(st)}</span>`}
              </div>
              <div class="c-act">
                <button class="tiny-btn" onclick="event.stopPropagation(); toggleCardLock('${c.id}')" title="${c.locked ? '解锁卡片' : '锁定卡片防误拖误删'}">${wbIcon(c.locked ? 'unlock' : 'lock', 12)}</button>
                <button class="tiny-btn" onclick="event.stopPropagation(); startConnectFrom('${c.id}')" title="拉连线">${wbIcon('link', 12)}</button>
                <button class="tiny-btn" onclick="event.stopPropagation(); openCardModal('${c.id}')" title="弹框编辑">编辑</button>
              </div>
            </div>

            ${isImg && (c.imgData || c.imgFile || c.imgKey) ? `
              <div class="img-wrap">
                <img data-img-cid="${c.id}" src="${resolveImageUrl(c)}" alt="${esc(c.title)}" onload="requestAnimationFrame(renderConnections)" />
                <button class="img-zoom-btn" onclick="event.stopPropagation(); openLightbox('${c.id}')">${wbIcon('zoom-in', 12)}<span>大图</span></button>
              </div>
              ${(c.uploadedBy || c.uploadedAt) ? `<div class="file-upload-meta" style="margin-top:2px;"><button type="button" class="file-uploader-btn" onclick="event.stopPropagation(); quickEditUploader('${c.id}')" title="点击修改上传人">${wbIcon('user', 11)}<span>${esc(c.uploadedBy || '未记上传人')}</span></button><span>${wbIcon('clock', 11)}<span>${esc(fmtUploadTime(c.uploadedAt) || '未记时间')}</span></span></div>` : ''}
            ` : ''}

            <div class="c-title ${isEdit ? 'editable-active' : ''} ${isJumpTitleHit ? 'md-jump-hit-title' : ''}" data-inline-field="title" data-cid="${c.id}" contenteditable="${isEdit ? 'true' : 'false'}" spellcheck="false">${isEdit ? esc(c.title) : escQ(c.title)}</div>
            ${isEdit
              ? `<textarea class="c-body-ta editable-active" data-inline-field="body" data-cid="${c.id}" spellcheck="false" oninput="handleMdTaInput(event)" onkeydown="handleMdTaKey(event)" placeholder="输入 - 加空格自动变无序列表，回车续行；支持 **加粗**、- [ ] 待办...">${esc(c.body)}</textarea>
                 <div class="md-mini-bar">
                   <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','ul')" title="给当前行或选中多行加无序列表">• 列表</button>
                   <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','ol')" title="给选中行加编号">1. 编号</button>
                   <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','check')" title="加可勾选待办">☑ 待办</button>
                   <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','bold')" title="加粗">B</button>
                   <button type="button" class="md-mbtn" onmousedown="event.preventDefault()" onclick="applyMdToolbar('${c.id}','mark')" title="荧光高亮">高亮</button>
                   <button type="button" class="md-mbtn" style="margin-left:auto;background:var(--blue);color:#FFF;border-color:var(--blue);" onmousedown="event.preventDefault()" onclick="commitInlineEdit()">完成</button>
                 </div>`
              : `<div class="c-body md-view" data-inline-field="body" data-cid="${c.id}">${renderMarkdown(c.body, c.id)}</div>`
            }

            ${!isEdit && Array.isArray(c.jumpLinks) && c.jumpLinks.length ? renderCardJumpLinksHtml(c) : ''}

            <div class="c-foot">
              <span>${c.owner ? '对接：' + esc(c.owner) : (isEdit ? '编辑中 · 点空白保存' : '双击直接改字')}</span>
              ${(() => {
                if (!c.frameId) return '';
                const fr = state.frames.find(x => x.id === c.frameId);
                if (!fr) return '';
                const fhx = normalizeHex(fr.color || 'slate', '#64748B');
                return `<span class="c-frame-tag" style="border-color:${hexRgba(fhx, 0.45)};" title="已归入分区：${esc(fr.title)}"><span style="width:6px;height:6px;border-radius:50%;background:${fhx};flex-shrink:0;"></span>${esc(fr.title)}</span>`;
              })()}
            </div>

            <button class="mm-add-child" onclick="event.stopPropagation(); addChildNode('${c.id}')" title="添加导图子节点 (Tab)">+</button>
            ${c.parentId ? `<button class="mm-add-sib" onclick="event.stopPropagation(); addSiblingNode('${c.id}')" title="添加同级节点 (Enter)">+</button>` : ''}
            ${kidsCount > 0 ? `<button class="mm-collapse ${c.collapsed ? 'is-collapsed' : ''}" onclick="event.stopPropagation(); toggleCollapse('${c.id}')">${c.collapsed ? '+' + descCount : '−'}</button>` : ''}
            <div class="card-resize" data-cresize="${c.id}" title="拖拽调整宽度">↔</div>
          </article>
        `;
      }).join('');
      Object.keys(savedScrolls).forEach(cid => {
        const el = cardsLayer.querySelector(`[data-cid="${cid}"] .td-list, [data-cid="${cid}"] .tl-horiz-wrap, [data-cid="${cid}"] .tbl-wrap`);
        if (el) { el.scrollTop = savedScrolls[cid].top; el.scrollLeft = savedScrolls[cid].left; }
      });
    }

    function getBox(c) {
      const el = cardsLayer.querySelector(`[data-cid="${c.id}"]`);
      const h = el ? el.offsetHeight : (c.kind === 'gantt' ? 320 : c.kind === 'timeline' ? 240 : c.kind === 'todo' ? 300 : 130);
      const w = c.w || (c.kind === 'gantt' ? 760 : c.kind === 'timeline' ? (c.tlLayout === 'vertical' ? 480 : 860) : c.kind === 'todo' ? 460 : c.kind === 'image' ? 320 : 270);
      return { x: c.x, y: c.y, w, h, cx: c.x + w / 2, cy: c.y + h / 2 };
    }
    function getBranchColor(c) {
      let cur = c; const seen = new Set();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        const hx = cur.color ? normalizeHex(cur.color, '') : '';
        if (hx && hx !== '#FFFFFF' && (cur.role === 'branch' || cur.role === 'root' || cur.color.startsWith('#'))) return hx;
        if (BRANCH_COLORS[cur.id]) return BRANCH_COLORS[cur.id];
        cur = state.cards.find(x => x.id === cur.parentId);
      }
      return '#64748B';
    }
    function anchorPoints(a, b) {
      const dx = b.cx - a.cx, dy = b.cy - a.cy;
      if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? { x1: a.x + a.w, y1: a.cy, x2: b.x, y2: b.cy, horiz: true } : { x1: a.x, y1: a.cy, x2: b.x + b.w, y2: b.cy, horiz: true };
      return dy >= 0 ? { x1: a.cx, y1: a.y + a.h, x2: b.cx, y2: b.y, horiz: false } : { x1: a.cx, y1: a.y, x2: b.cx, y2: b.y + b.h, horiz: false };
    }

    function renderConnections() {
      const visible = getVisibleCards(), map = {};
      visible.forEach(c => { map[c.id] = getBox(c); });
      const bp = [];
      visible.forEach(c => {
        if (!c.parentId || !map[c.parentId]) return;
        const a = map[c.parentId], b = map[c.id], x1 = a.x + a.w, y1 = a.cy, x2 = b.x, y2 = b.cy, mx = (x1 + x2) / 2;
        bp.push(`<path class="mm-branch" d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" stroke="${getBranchColor(c)}" stroke-opacity="0.82" />`);
      });
      branchesGroup.innerHTML = bp.join('');

      // Dynamic arrow markers for arbitrary custom edge colors
      const edgeColors = new Set(['#7C3AED']);
      state.edges.forEach(e => edgeColors.add(normalizeHex(e.color || '#7C3AED', '#7C3AED')));
      const defsEl = document.getElementById('edgesDefs');
      if (defsEl) {
        defsEl.innerHTML = Array.from(edgeColors).map(hx => `
          <marker id="arr-${hx.slice(1)}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="${hx}" />
          </marker>
        `).join('');
      }

      edgesGroup.innerHTML = state.edges.map(e => {
        const a = map[e.from], b = map[e.to]; if (!a || !b) return '';
        const eHex = normalizeHex(e.color || '#7C3AED', '#7C3AED');
        const p = anchorPoints(a, b), off = Math.max(45, Math.min(160, Math.hypot(p.x2 - p.x1, p.y2 - p.y1) * 0.35));
        const d = p.horiz ? `M ${p.x1} ${p.y1} C ${p.x1 + (p.x2 >= p.x1 ? off : -off)} ${p.y1}, ${p.x2 + (p.x2 >= p.x1 ? -off : off)} ${p.y2}, ${p.x2} ${p.y2}`
          : `M ${p.x1} ${p.y1} C ${p.x1} ${p.y1 + (p.y2 >= p.y1 ? off : -off)}, ${p.x2} ${p.y2 + (p.y2 >= p.y1 ? -off : off)}, ${p.x2} ${p.y2}`;
        const mx = (p.x1 + p.x2) / 2, my = (p.y1 + p.y2) / 2, lw = e.label ? Math.max(46, e.label.length * 12 + 18) : 0;
        const solidCls = e.style === 'solid' ? 'edge-solid' : '';
        return `<g class="edge-group"><path class="edge-hit" d="${d}" onclick="openEdgeModal('${e.id}')" /><path class="edge-path ${solidCls}" style="stroke:${eHex};" d="${d}" marker-end="url(#arr-${eHex.slice(1)})" />${e.label ? `<rect class="edge-label-bg" style="stroke:${hexRgba(eHex,0.55)};" x="${mx - lw/2}" y="${my - 12}" width="${lw}" height="24" onclick="openEdgeModal('${e.id}')" /><text class="edge-label-txt" x="${mx}" y="${my}">${esc(e.label)}</text>` : ''}</g>`;
      }).join('');
    }

    /* ==================== IMAGE UPLOAD / PASTE / DROP ==================== */
    function compressImageFile(file, maxDim = 1400, quality = 0.82) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onerror = reject;
        reader.onload = () => {
          const rawUrl = reader.result;
          if (file.size < 260 * 1024 || file.type === 'image/gif' || file.type === 'image/svg+xml') { resolve({ dataUrl: rawUrl, natW: 340 }); return; }
          const img = new Image(); img.onerror = () => resolve({ dataUrl: rawUrl, natW: 340 });
          img.onload = () => {
            let w = img.width, h = img.height;
            if (w > maxDim || h > maxDim) { const r = Math.min(maxDim / w, maxDim / h); w = Math.round(w * r); h = Math.round(h * r); }
            const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(img, 0, 0, w, h);
            const out = cv.toDataURL('image/jpeg', quality);
            resolve({ dataUrl: out.length < rawUrl.length ? out : rawUrl, natW: Math.min(420, Math.max(260, Math.round(w * 0.45))) });
          };
          img.src = rawUrl;
        };
        reader.readAsDataURL(file);
      });
    }
    function dataUrlToBlob(dataUrl) {
      const parts = String(dataUrl || '').split(',');
      const mime = (parts[0].match(/:(.*?);/) || ['', 'application/octet-stream'])[1];
      const bin = atob(parts[1] || '');
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }
    function sanitizeAssetName(name, fallbackExt = 'bin') {
      const raw = String(name || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
      const dot = raw.lastIndexOf('.');
      const base = (dot > 0 ? raw.slice(0, dot) : raw).slice(0, 48) || 'asset';
      const ext = (dot > 0 ? raw.slice(dot + 1) : fallbackExt).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || fallbackExt;
      return `${base}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,5)}.${ext}`;
    }
    const assetUrlCache = {};
    const assetLoadingSet = new Set();
    const BLANK_IMG_PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    function resolveImageUrl(c) {
      if (assetUrlCache[c.id]) return assetUrlCache[c.id];
      if (c.imgData) return c.imgData;
      hydrateImageCard(c);
      return BLANK_IMG_PLACEHOLDER;
    }
    async function hydrateImageCard(c) {
      if (!c || assetUrlCache[c.id] || assetLoadingSet.has(c.id)) return;
      assetLoadingSet.add(c.id);
      try {
        let dataUrl = c.imgData || null;
        const key = c.imgKey || c.imgFile;
        if (!dataUrl && key && window.LongeWhiteboardBridge.isAvailable()) {
          dataUrl = await window.LongeWhiteboardBridge.loadAssetDataUrl(key);
        }
        if (dataUrl) {
          assetUrlCache[c.id] = dataUrl;
          const imgEl = cardsLayer.querySelector(`img[data-img-cid="${c.id}"]`);
          if (imgEl) imgEl.src = dataUrl;
        }
      } catch (e) {} finally { assetLoadingSet.delete(c.id); }
    }
    async function addImageFilesAt(fileList, wx, wy) {
      const files = Array.from(fileList || []).filter(f => f.type && f.type.startsWith('image/')); if (!files.length) return;
      saveState(); let off = 0;
      for (const f of files) {
        const { dataUrl, natW } = await compressImageFile(f);
        const cid = 'img-' + Date.now() + '-' + Math.random().toString(36).slice(2,5);
        const imgKey = 'ib-' + Date.now() + '-' + Math.random().toString(36).slice(2,6);
        let storedInWorker = false;
        if (window.LongeWhiteboardBridge.isAvailable()) {
          try {
            await window.LongeWhiteboardBridge.saveAssetFromDataUrl(imgKey, dataUrl);
            storedInWorker = true;
          } catch (e) {}
        }
        assetUrlCache[cid] = dataUrl;
        const nowIso = new Date().toISOString();
        const uploader = getDefaultUploaderName();
        const card = {
          id: cid, kind: 'image', parentId: null, frameId: null, collapsed: false,
          x: Math.round(wx + off), y: Math.round(wy + off), w: natW || 340,
          color: 'white', status: 'img', owner: '',
          title: (f.name || '粘贴截图').replace(/\.[^.]+$/, ''), body: '',
          imgKey, imgData: storedInWorker ? undefined : dataUrl,
          uploadedAt: nowIso, uploadedBy: uploader
        };
        const tf = findFrameForCard(card); if (tf) card.frameId = tf.id;
        state.cards.push(card); selectedCardId = card.id; off += 36;
      }
      persistOnly(); renderAll();
      toast(`已贴入 ${files.length} 张图片并存入 Longe 本地档案`);
    }

    /* ==================== LONGE WORKER MULTI-BOARD & ASSET ENGINE ==================== */
    let activePreviewCardId = null, activePreviewBlobUrl = null;
    let projectRootHandle = null, projectDataDir = null, projectAssetsDir = null, projectBackupsDir = null;
    let savedPendingHandle = null, pendingBindRoot = null, diskSaveTimer = null, isDiskSaving = false;
    let diskWatchTimer = null, isCheckingDisk = false, isApplyingDiskLoad = false;
    let lastSyncedDiskMtime = 0, pendingSyncConflict = null, pendingDiskUpdateMtime = 0;
    let syncMeta = { lastSyncedAt: 0, lastLocalEditAt: 0, hasUnsyncedLocalChanges: false };
    let wbBoardSaving = false;

    function markLocalDirty() {
      syncMeta.lastLocalEditAt = Date.now();
      syncMeta.hasUnsyncedLocalChanges = true;
    }
    function markSyncedWithDisk(mtime) {
      lastSyncedDiskMtime = mtime || Date.now();
      syncMeta.lastSyncedAt = Date.now();
      syncMeta.hasUnsyncedLocalChanges = false;
      pendingSyncConflict = null;
      pendingDiskUpdateMtime = 0;
    }
    function fmtSyncTime(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      const p = n => String(n).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    function renderSyncAlertBar() {
      const bar = document.getElementById('syncAlertBar');
      if (bar) bar.classList.add('hidden');
    }
    function readFileAsDataUrl(file) {
      return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
    }
    async function getCardFileBlob(c) {
      if (c.fileDataUrl) return dataUrlToBlob(c.fileDataUrl);
      const key = c.fileKey || c.fileRelPath;
      if (key && window.LongeWhiteboardBridge.isAvailable()) {
        try {
          const dataUrl = await window.LongeWhiteboardBridge.loadAssetDataUrl(key);
          if (dataUrl) return dataUrlToBlob(dataUrl);
        } catch {}
      }
      return null;
    }
    async function addAnyFilesAt(fileList, wx, wy) {
      const all = Array.from(fileList || []); if (!all.length) return;
      const imgs = all.filter(f => f.type && f.type.startsWith('image/'));
      const docs = all.filter(f => !(f.type && f.type.startsWith('image/')));
      if (imgs.length) await addImageFilesAt(imgs, wx, wy);
      if (!docs.length) return;
      saveState(); let off = imgs.length ? 42 : 0;
      for (const f of docs) {
        const key = 'fb-' + Date.now() + '-' + Math.random().toString(36).slice(2,6);
        const fs = fileTypeStyle(f.name, f.type);
        let storedInWorker = false;
        let inlineUrl = '';
        try {
          const dataUrl = await readFileAsDataUrl(f);
          if (window.LongeWhiteboardBridge.isAvailable()) {
            await window.LongeWhiteboardBridge.saveAssetFromDataUrl(key, dataUrl);
            storedInWorker = true;
          } else if (f.size <= 350 * 1024) {
            inlineUrl = dataUrl;
          }
        } catch {}
        const nowIso = new Date().toISOString();
        const uploader = getDefaultUploaderName();
        const card = {
          id: 'file-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
          kind: 'file', parentId: null, frameId: null, collapsed: false,
          x: Math.round(wx + off), y: Math.round(wy + off), w: 316, color: fs.color,
          status: 'open', owner: '',
          title: (f.name || '附件文件').replace(/\.[^.]+$/, '') || f.name,
          body: '', fileKey: key, fileName: f.name || '未命名文件',
          fileType: f.type || 'application/octet-stream', fileSize: f.size || 0, fileExt: fs.ext,
          fileDataUrl: storedInWorker ? undefined : (inlineUrl || undefined),
          uploadedAt: nowIso, uploadedBy: uploader
        };
        const tf = findFrameForCard(card); if (tf) card.frameId = tf.id;
        state.cards.push(card); selectedCardId = card.id; off += 38;
      }
      persistOnly(); renderAll();
      toast(`已上传 ${docs.length} 个文件并存入 Longe 本地档案`);
    }

    function updateFsStatusUi(saving = false) {
      const btn = document.getElementById('fsStatusBtn');
      const brand = document.getElementById('brandTitleText');
      const meta = window.LongeWhiteboardBridge.getActiveBoardMeta();
      const bName = meta ? meta.name : '默认白板';
      if (brand) brand.textContent = '思维白板';
      if (btn) {
        btn.classList.remove('reconnect', 'conflict');
        btn.classList.add('connected');
        btn.innerHTML = saving
          ? `${wbIcon('clock', 13)}<span>保存中…</span>`
          : `${wbIcon('layers', 13)}<span>${esc(bName)}</span>${wbIcon('chevron-down', 12)}`;
        const syncTip = syncMeta.lastSyncedAt ? `（已保存 ${fmtSyncTime(syncMeta.lastSyncedAt)}）` : '';
        btn.title = `当前画板「${bName}」，点击切换或新建画板${syncTip}`;
      }
      const wsTitle = document.getElementById('wsStatusTitle');
      const wsDesc = document.getElementById('wsStatusDesc');
      if (wsTitle && wsDesc) {
        const boards = window.LongeWhiteboardBridge.getBoards();
        const syncInfo = syncMeta.lastSyncedAt ? `，最近保存：${fmtSyncTime(syncMeta.lastSyncedAt)}` : '';
        wsTitle.innerHTML = `<span class="wb-dot green"></span><span>当前画板：${esc(bName)}（共 ${boards.length} 个画板）</span>`;
        wsDesc.textContent = `自动保存在 Longe 本地私有目录${syncInfo}；可在「应用管理 → 思维白板 → 导出内容」中一键导出全部画板与附件。`;
      }
      renderBoardManagerList();
    }

    function renderBoardManagerList() {
      const listEl = document.getElementById('wbBoardList');
      if (!listEl) return;
      const boards = window.LongeWhiteboardBridge.getBoards();
      const activeId = window.LongeWhiteboardBridge.getActiveBoardId();
      if (!boards.length) {
        listEl.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:8px;">暂无画板</div>';
        return;
      }
      listEl.innerHTML = boards.map(b => {
        const isAct = b.id === activeId;
        const when = b.updatedAt ? fmtUploadTime(b.updatedAt) : '';
        return `<div class="wb-board-row ${isAct ? 'active' : ''}" data-bid="${esc(b.id)}">
          <div class="wb-board-meta">
            <div class="wb-board-name">${isAct ? '<span class="wb-dot green"></span>' : wbIcon('file-text', 13)}<span>${esc(b.name)}</span></div>
            <div class="wb-board-sub">${b.cardCount || 0} 卡片 · ${b.frameCount || 0} 分区${when ? ' · ' + esc(when) : ''}</div>
          </div>
          <div class="wb-board-acts">
            <button type="button" class="wb-board-act" data-bact="rename" data-bid="${esc(b.id)}">改名</button>
            ${boards.length > 1 ? `<button type="button" class="wb-board-act danger" data-bact="delete" data-bid="${esc(b.id)}">删除</button>` : ''}
          </div>
        </div>`;
      }).join('');
      listEl.querySelectorAll('.wb-board-row').forEach(row => {
        row.onclick = async ev => {
          const actBtn = ev.target.closest('[data-bact]');
          const bid = row.dataset.bid;
          if (actBtn) {
            ev.stopPropagation();
            const act = actBtn.dataset.bact;
            const target = boards.find(x => x.id === bid);
            if (!target) return;
            if (act === 'rename') {
              const nextName = await wbPrompt('输入新的画板名称：', target.name, '重命名画板');
              if (!nextName || !nextName.trim()) return;
              try {
                await window.LongeWhiteboardBridge.renameBoard(bid, nextName.trim());
                updateFsStatusUi(false);
                toast(`已重命名为「${nextName.trim()}」`);
              } catch (err) { toast('重命名失败：' + (err.message || err)); }
            } else if (act === 'delete') {
              const ok = await wbConfirm(`确定删除画板「${target.name}」吗？此操作不可撤销。`, '删除画板');
              if (!ok) return;
              try {
                const nextActive = await window.LongeWhiteboardBridge.deleteBoard(bid);
                if (bid === activeId) await switchActiveBoard(nextActive, true);
                else updateFsStatusUi(false);
                toast(`已删除画板「${target.name}」`);
              } catch (err) { toast('删除失败：' + (err.message || err)); }
            }
            return;
          }
          if (bid !== activeId) {
            await switchActiveBoard(bid, true);
            closeWorkspaceModal();
          }
        };
      });
    }

    async function switchActiveBoard(boardId, fit = true) {
      if (!window.LongeWhiteboardBridge.isAvailable()) return;
      if (editingCardId) commitInlineEdit();
      if (diskSaveTimer) {
        clearTimeout(diskSaveTimer); diskSaveTimer = null;
        await writeBoardJsonToDisk(false);
      }
      try {
        await window.LongeWhiteboardBridge.setActiveBoard(boardId);
        const loaded = await window.LongeWhiteboardBridge.readBoard(boardId);
        isApplyingDiskLoad = true;
        try {
          Object.keys(assetUrlCache).forEach(k => delete assetUrlCache[k]);
          historyStack = []; redoStack = []; updateHistoryButtons();
          state = loaded.state;
          syncMissingFrameMemberships();
          markSyncedWithDisk(Date.now());
        } finally {
          isApplyingDiskLoad = false;
        }
        clearSelection(true);
        renderAll();
        if (fit) fitView();
        updateFsStatusUi(false);
        const meta = window.LongeWhiteboardBridge.getActiveBoardMeta();
        if (meta) toast(`已切换到「${meta.name}」`);
      } catch (err) {
        toast('切换画板失败：' + (err.message || err));
      }
    }

    window.handleFsPillClick = () => openWorkspaceModal();
    window.openWorkspaceModal = () => {
      updateFsStatusUi(false);
      document.getElementById('workspaceModal').classList.remove('hidden');
    };
    window.closeWorkspaceModal = () => {
      const m = document.getElementById('workspaceModal'); if (m) m.classList.add('hidden');
    };

    async function writeBoardJsonToDisk(withDailyBackup = false) {
      if (!window.LongeWhiteboardBridge.isAvailable()) return false;
      clearTimeout(diskSaveTimer); diskSaveTimer = null;
      wbBoardSaving = true; updateFsStatusUi(true);
      try {
        const boardId = window.LongeWhiteboardBridge.getActiveBoardId();
        const jsonText = buildCacheableStateJson();
        await window.LongeWhiteboardBridge.saveBoard(boardId, jsonText, { backup: !!withDailyBackup });
        markSyncedWithDisk(Date.now());
        wbBoardSaving = false; updateFsStatusUi(false);
        return true;
      } catch (err) {
        wbBoardSaving = false; updateFsStatusUi(false);
        console.error('saveBoard failed', err);
        return false;
      }
    }
    function scheduleDiskSave() {
      if (!window.LongeWhiteboardBridge.isAvailable()) return;
      updateFsStatusUi(true);
      clearTimeout(diskSaveTimer);
      diskSaveTimer = setTimeout(() => { writeBoardJsonToDisk(false); }, 450);
    }
    window.syncNowToDisk = async (withBackup = true) => {
      const ok = await writeBoardJsonToDisk(withBackup);
      toast(ok ? '已保存到 Longe 本地档案（含今日备份）' : '保存失败，请稍后重试');
    };
    window.manualSaveBoard = async () => {
      const btn = document.getElementById('manualSaveBtn');
      if (editingCardId) commitInlineEdit();
      if (btn) { btn.disabled = true; btn.innerHTML = `${wbIcon('clock', 13)}<span>保存中…</span>`; }
      try {
        const ok = await writeBoardJsonToDisk(true);
        toast(ok ? '已保存到 Longe 本地档案（含今日备份）' : '保存失败');
        if (btn) {
          btn.innerHTML = ok ? `${wbIcon('check-circle', 13)}<span>已保存</span>` : `${wbIcon('save', 13)}<span>保存</span>`;
          setTimeout(() => { btn.innerHTML = `${wbIcon('save', 13)}<span>保存</span>`; btn.disabled = false; }, 1200);
          return;
        }
      } catch (err) {
        toast('保存失败：' + (err.message || err));
      }
      if (btn) { btn.innerHTML = `${wbIcon('save', 13)}<span>保存</span>`; btn.disabled = false; }
    };
    window.manualPullFromDisk = async () => {
      const btn = document.getElementById('manualPullBtn');
      if (editingCardId) commitInlineEdit();
      if (!window.LongeWhiteboardBridge.isAvailable()) return;
      if (btn) { btn.disabled = true; btn.innerHTML = `${wbIcon('clock', 14)}<span>刷新中…</span>`; }
      try {
        await window.LongeWhiteboardBridge.fetchState();
        const bid = window.LongeWhiteboardBridge.getActiveBoardId();
        const loaded = await window.LongeWhiteboardBridge.readBoard(bid);
        isApplyingDiskLoad = true;
        try {
          state = loaded.state;
          syncMissingFrameMemberships();
          markSyncedWithDisk(Date.now());
        } finally {
          isApplyingDiskLoad = false;
        }
        renderAll();
        updateFsStatusUi(false);
        toast(`已从 Longe 本地档案刷新（共 ${state.cards.length} 项）`);
      } catch (err) {
        toast('刷新失败：' + (err.message || err));
      } finally {
        if (btn) { btn.innerHTML = `${wbIcon('refresh', 14)}<span>从本地档案刷新</span>`; btn.disabled = false; }
      }
    };
    window.reloadFromProjectDirectory = async () => {
      const ok = await wbConfirm('重新读取本地已保存的画板内容？未保存的改动会被覆盖。', '重新读取画板');
      if (!ok) return;
      await window.manualPullFromDisk();
      closeWorkspaceModal();
    };
    window.createNewProjectWorkspace = async () => {
      if (!window.LongeWhiteboardBridge.isAvailable()) { toast('后台存储未就绪'); return; }
      const rawName = (document.getElementById('wsNewProjName')?.value || '').trim() || `新画板 ${window.LongeWhiteboardBridge.getBoards().length + 1}`;
      const mode = document.getElementById('wsNewProjMode')?.value || 'blank';
      const nowId = Date.now(), t0 = todayStr();
      let newState = { frames: [], cards: [], edges: [] };
      if (mode === 'clone') {
        newState = JSON.parse(JSON.stringify(state));
      } else if (mode === 'template') {
        newState = {
          frames: [
            { id: 'fr-biz-' + nowId, x: 60, y: 80, w: 420, h: 340, badge: '01', title: '一、目标与范围', sub: '把卡片拖入框内即自动归属', color: '#2563EB' },
            { id: 'fr-tech-' + nowId, x: 520, y: 80, w: 420, h: 340, badge: '02', title: '二、方案与实现', sub: '梳理关键设计与依赖', color: '#059669' },
            { id: 'fr-risk-' + nowId, x: 980, y: 80, w: 420, h: 340, badge: '03', title: '三、风险与待确认', sub: '记录阻塞点与决策项', color: '#D97706' }
          ],
          cards: [
            { id: 'c-' + nowId + '1', kind: 'card', parentId: null, frameId: 'fr-biz-' + nowId, collapsed: false, x: 90, y: 155, w: 350, color: '#2563EB', status: 'open', owner: '', title: `${rawName} · 核心目标`, body: '- 目标与边界是什么？\n- 关键里程碑与交付物是什么？' },
            { id: 'tl-' + nowId, kind: 'timeline', tlLayout: 'horizontal', parentId: null, frameId: null, collapsed: false, x: 60, y: 460, w: 860, color: '#2563EB', title: `${rawName} · 里程碑时间线`, body: '点圆点切换状态 · 点节点编辑时间与交付物', tlItems: [
              { id: 'tln-' + nowId + '1', date: t0.slice(5).replace('-', '/'), title: '启动对齐', owner: '', status: 'done', color: '', desc: '确定目标与关键范围' },
              { id: 'tln-' + nowId + '2', date: addDays(t0, 7).slice(5).replace('-', '/'), title: '方案评审', owner: '', status: 'doing', color: '', desc: '评审核心细节并冻结方案' },
              { id: 'tln-' + nowId + '3', date: addDays(t0, 21).slice(5).replace('-', '/'), title: '验收交付', owner: '', status: 'todo', color: '', desc: '完成联调测试并上线' }
            ]},
            { id: 'todo-' + nowId, kind: 'todo', todoFilter: 'all', parentId: null, frameId: null, collapsed: false, x: 960, y: 460, w: 440, color: '#059669', title: `${rawName} · 待办清单`, body: '回车直接加事项 · 超期自动标红', todoItems: [
              { id: 'td-' + nowId + '1', text: '补充项目背景资料与核心问题', done: false, priority: 'P0', owner: '', due: addDays(t0, 3), note: '' },
              { id: 'td-' + nowId + '2', text: '确认阶段性交付标准', done: false, priority: 'P1', owner: '', due: addDays(t0, 7), note: '' }
            ]}
          ],
          edges: []
        };
      }
      try {
        if (diskSaveTimer) { clearTimeout(diskSaveTimer); diskSaveTimer = null; await writeBoardJsonToDisk(false); }
        const created = await window.LongeWhiteboardBridge.createBoard(rawName);
        await window.LongeWhiteboardBridge.saveBoard(created.id, JSON.stringify(newState), { backup: true });
        isApplyingDiskLoad = true;
        try {
          Object.keys(assetUrlCache).forEach(k => delete assetUrlCache[k]);
          historyStack = []; redoStack = []; updateHistoryButtons();
          state = newState;
          syncMissingFrameMemberships();
          markSyncedWithDisk(Date.now());
        } finally {
          isApplyingDiskLoad = false;
        }
        const nameInp = document.getElementById('wsNewProjName');
        if (nameInp) nameInp.value = '';
        clearSelection(true);
        renderAll();
        fitView();
        updateFsStatusUi(false);
        closeWorkspaceModal();
        toast(`已新建画板「${rawName}」`);
      } catch (err) {
        toast('新建画板失败：' + (err.message || err));
      }
    };
    async function initSavedProjectDirectory() {
      if (!window.LongeWhiteboardBridge.isAvailable()) {
        updateFsStatusUi(false);
        return;
      }
      try {
        await window.LongeWhiteboardBridge.fetchState();
        // Reload prefs (custom palette & keybindings) from worker
        try {
          const rawPal = wbStoreGet(CUSTOM_PALETTE_KEY);
          if (rawPal) {
            const arr = JSON.parse(rawPal);
            if (Array.isArray(arr)) savedCustomColors = arr;
          }
        } catch {}
        if (typeof loadKeyConfig === 'function') loadKeyConfig();
        const activeId = window.LongeWhiteboardBridge.getActiveBoardId();
        const loaded = await window.LongeWhiteboardBridge.readBoard(activeId);
        const isEmptyDefault = activeId === 'wb-default' && loaded.state.cards.length === 0 && loaded.state.frames.length === 0;
        const isUntouchedLegacyStarter = activeId === 'wb-default'
          && loaded.state.frames.length === 1 && loaded.state.frames[0]?.id === 'fr-start'
          && loaded.state.cards.length === 3
          && loaded.state.cards.every(c => ['mm-root', 'mm-tip-1', 'mm-tip-2'].includes(c.id));
        const shouldLoadShowcase = isEmptyDefault || isUntouchedLegacyStarter;
        isApplyingDiskLoad = true;
        try {
          if (shouldLoadShowcase) {
            state = JSON.parse(JSON.stringify(DEFAULT_STATE));
            syncMissingFrameMemberships();
          } else {
            state = loaded.state;
            syncMissingFrameMemberships();
          }
          markSyncedWithDisk(Date.now());
        } finally {
          isApplyingDiskLoad = false;
        }
        renderAll();
        fitView();
        updateFsStatusUi(false);
        if (shouldLoadShowcase) {
          await writeBoardJsonToDisk(false);
        }
      } catch (err) {
        console.error('Longe whiteboard init failed', err);
        updateFsStatusUi(false);
      }
    }
    window.handleAnyFiles = files => { const wp = screenToWorld(lastPointer.x || window.innerWidth / 2, lastPointer.y || window.innerHeight / 2); addAnyFilesAt(files, wp.x - 155, wp.y - 90); };
    window.downloadFileCard = async cid => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      const blob = await getCardFileBlob(c);
      if (!blob) { toast('本地文件缓存未找到（可能是跨设备导入的大文件）'); return; }
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = u; a.download = c.fileName || (c.title || '附件'); a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1200);
    };
    window.downloadPreviewFile = () => { if (activePreviewCardId) downloadFileCard(activePreviewCardId); };
    let activePreviewExtraUrls = [];
    function clearPreviewExtraUrls() {
      activePreviewExtraUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch {} });
      activePreviewExtraUrls = [];
    }
    function decodeTextSmart(arrayBuffer) {
      const u8 = new Uint8Array(arrayBuffer);
      try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch {}
      try { return new TextDecoder('gb18030').decode(u8); } catch {}
      return new TextDecoder('utf-8').decode(u8);
    }
    async function wbUnzipOOXML(arrayBuffer) {
      const u8 = new Uint8Array(arrayBuffer);
      const dv = new DataView(arrayBuffer);
      let eocd = -1;
      const minOff = Math.max(0, u8.length - 65558);
      for (let i = u8.length - 22; i >= minOff; i--) {
        if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
      }
      if (eocd < 0) throw new Error('非有效 ZIP/Office 格式');
      const totalEntries = dv.getUint16(eocd + 10, true);
      const cdOffset = dv.getUint32(eocd + 16, true);
      const dec = new TextDecoder('utf-8');
      const entries = new Map();
      const lowerMap = new Map();
      let p = cdOffset;
      for (let i = 0; i < totalEntries && p + 46 <= u8.length; i++) {
        if (dv.getUint32(p, true) !== 0x02014b50) break;
        const method = dv.getUint16(p + 10, true);
        const compSize = dv.getUint32(p + 20, true);
        const nameLen = dv.getUint16(p + 28, true);
        const extraLen = dv.getUint16(p + 30, true);
        const commentLen = dv.getUint16(p + 32, true);
        const localOff = dv.getUint32(p + 42, true);
        const rawName = dec.decode(u8.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/').replace(/^\/+/, '');
        const reader = async () => {
          const lNameLen = dv.getUint16(localOff + 26, true);
          const lExtraLen = dv.getUint16(localOff + 28, true);
          const dataStart = localOff + 30 + lNameLen + lExtraLen;
          const raw = u8.subarray(dataStart, dataStart + compSize);
          if (method === 0) return raw;
          if (method === 8) {
            if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持原生解压，请下载查看');
            const ab = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
            return new Uint8Array(ab);
          }
          throw new Error('不支持的压缩方式: ' + method);
        };
        entries.set(rawName, reader);
        lowerMap.set(rawName.toLowerCase(), reader);
        p += 46 + nameLen + extraLen + commentLen;
      }
      return {
        get: name => entries.get(name) || lowerMap.get(String(name || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()),
        has: name => entries.has(name) || lowerMap.has(String(name || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()),
        keys: () => Array.from(entries.keys())
      };
    }
    function wbResolveZipPath(baseDir, target) {
      const t = String(target || '').replace(/\\/g, '/');
      if (t.startsWith('/')) return t.slice(1);
      const parts = (baseDir ? baseDir.replace(/\/+$/, '').split('/') : []).concat(t.split('/'));
      const out = [];
      for (const seg of parts) {
        if (!seg || seg === '.') continue;
        if (seg === '..') out.pop();
        else out.push(seg);
      }
      return out.join('/');
    }
    const DOCX_HL_MAP = {
      yellow: '#FEF08A', green: '#BBF7D0', cyan: '#A5F3FC', magenta: '#F5D0FE',
      blue: '#BFDBFE', red: '#FECACA', darkYellow: '#FDE047', lightGray: '#E5E7EB',
      darkGray: '#CBD5E1', darkBlue: '#93C5FD', darkGreen: '#86EFAC', darkRed: '#FCA5A5'
    };
    function highlightEscHtml(text, q) {
      const raw = String(text ?? '');
      if (!q) return esc(raw);
      const low = raw.toLowerCase(), ql = q.toLowerCase();
      let res = '', pos = 0;
      while (pos < raw.length) {
        const idx = low.indexOf(ql, pos);
        if (idx < 0) { res += esc(raw.slice(pos)); break; }
        res += esc(raw.slice(pos, idx)) + `<mark class="fp-match-hl">${esc(raw.slice(idx, idx + q.length))}</mark>`;
        pos = idx + q.length;
      }
      return res;
    }
    async function renderDocxPreviewInto(arrayBuffer, containerEl) {
      const zip = await wbUnzipOOXML(arrayBuffer);
      const getDoc = zip.get('word/document.xml');
      if (!getDoc) throw new Error('未找到 word/document.xml');
      const dec = new TextDecoder('utf-8');
      const parser = new DOMParser();
      const docXml = parser.parseFromString(dec.decode(await getDoc()), 'application/xml');
      const relMap = {}, extLinkMap = {};
      const getRels = zip.get('word/_rels/document.xml.rels');
      if (getRels) {
        const rXml = parser.parseFromString(dec.decode(await getRels()), 'application/xml');
        Array.from(rXml.getElementsByTagName('*')).forEach(el => {
          if (el.localName === 'Relationship') {
            const id = el.getAttribute('Id'), tgt = el.getAttribute('Target'), mode = el.getAttribute('TargetMode');
            if (!id || !tgt) return;
            if (mode === 'External' || /^https?:\/\//i.test(tgt) || /^mailto:/i.test(tgt)) extLinkMap[id] = tgt;
            else relMap[id] = wbResolveZipPath('word', tgt);
          }
        });
      }
      const imgUrlMap = {};
      for (const [rid, path] of Object.entries(relMap)) {
        if (/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(path) && zip.has(path)) {
          try {
            const bytes = await zip.get(path)();
            const ext = path.split('.').pop().toLowerCase();
            const mime = ext === 'jpg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : ('image/' + ext);
            let _b64 = ''; for (let _k = 0; _k < bytes.length; _k++) _b64 += String.fromCharCode(bytes[_k]);
            const u = `data:${mime};base64,${btoa(_b64)}`;
            activePreviewExtraUrls.push(u);
            imgUrlMap[rid] = u;
          } catch {}
        }
      }
      const findChild = (node, local) => node ? Array.from(node.childNodes).find(n => n.nodeType === 1 && n.localName === local) : null;
      const findChildren = (node, local) => node ? Array.from(node.childNodes).filter(n => n.nodeType === 1 && n.localName === local) : [];
      const getAttr = (el, local) => {
        if (!el) return '';
        for (const a of Array.from(el.attributes || [])) { if (a.localName === local) return a.value; }
        return '';
      };
      const plainChunks = [];
      let paraCount = 0, tableCount = 0;
      const renderRun = (r) => {
        const rPr = findChild(r, 'rPr');
        const styles = [];
        if (rPr) {
          const b = findChild(rPr, 'b'); if (b && getAttr(b, 'val') !== '0' && getAttr(b, 'val') !== 'false') styles.push('font-weight:700');
          const it = findChild(rPr, 'i'); if (it && getAttr(it, 'val') !== '0' && getAttr(it, 'val') !== 'false') styles.push('font-style:italic');
          const u = findChild(rPr, 'u'); if (u && getAttr(u, 'val') !== 'none') styles.push('text-decoration:underline');
          const st = findChild(rPr, 'strike'); if (st && getAttr(st, 'val') !== '0') styles.push('text-decoration:line-through');
          const col = findChild(rPr, 'color');
          const cval = getAttr(col, 'val');
          if (cval && /^[0-9a-fA-F]{6}$/.test(cval)) styles.push('color:#' + cval);
          const hl = findChild(rPr, 'highlight');
          const hval = getAttr(hl, 'val');
          if (hval && DOCX_HL_MAP[hval]) styles.push('background:' + DOCX_HL_MAP[hval] + ';padding:0 2px;border-radius:3px');
          else {
            const shd = findChild(rPr, 'shd');
            const fill = getAttr(shd, 'fill');
            if (fill && /^[0-9a-fA-F]{6}$/.test(fill) && fill.toUpperCase() !== 'FFFFFF') styles.push('background:#' + fill + ';padding:0 2px;border-radius:3px');
          }
          const sz = findChild(rPr, 'sz');
          const sval = parseInt(getAttr(sz, 'val'), 10);
          if (sval && sval >= 16 && sval <= 72) styles.push('font-size:' + Math.round(sval * 0.68) + 'px');
        }
        let out = '';
        for (const ch of Array.from(r.childNodes)) {
          if (ch.nodeType !== 1) continue;
          if (ch.localName === 't') out += esc(ch.textContent || '');
          else if (ch.localName === 'tab') out += '&emsp;';
          else if (ch.localName === 'br' || ch.localName === 'cr') out += '<br>';
          else if (ch.localName === 'drawing') {
            const blip = Array.from(ch.getElementsByTagName('*')).find(x => x.localName === 'blip');
            const rid = getAttr(blip, 'embed');
            if (rid && imgUrlMap[rid]) out += `<img src="${imgUrlMap[rid]}" style="max-width:100%;height:auto;border-radius:6px;margin:4px 0;">`;
          }
        }
        if (!out) return '';
        return styles.length ? `<span style="${styles.join(';')}">${out}</span>` : out;
      };
      const renderPara = (p, inCell = false) => {
        const pPr = findChild(p, 'pPr');
        let tag = 'p', styles = [], cls = '';
        if (pPr) {
          const ps = getAttr(findChild(pPr, 'pStyle'), 'val').toLowerCase().replace(/\s+/g, '');
          if (ps.includes('title') || ps === 'heading1' || ps === '1' || ps === '标题1') tag = 'h1';
          else if (ps === 'heading2' || ps === '2' || ps === '标题2') tag = 'h2';
          else if (ps === 'heading3' || ps === '3' || ps === '标题3') tag = 'h3';
          else if (ps === 'heading4' || ps === '4' || ps === '标题4') tag = 'h4';
          const jc = getAttr(findChild(pPr, 'jc'), 'val');
          if (jc === 'center' || jc === 'right') styles.push(`text-align:${jc}`);
          const numPr = findChild(pPr, 'numPr');
          if (numPr && tag === 'p') {
            const ilvl = Math.min(6, parseInt(getAttr(findChild(numPr, 'ilvl'), 'val'), 10) || 0);
            cls = ' class="fp-docx-li"';
            if (ilvl > 0) styles.push(`margin-left:${ilvl * 18}px`);
          }
        }
        let inner = '';
        for (const ch of Array.from(p.childNodes)) {
          if (ch.nodeType !== 1) continue;
          if (ch.localName === 'r') inner += renderRun(ch);
          else if (ch.localName === 'hyperlink') {
            let linkHtml = '';
            Array.from(ch.getElementsByTagName('*')).forEach(x => { if (x.localName === 'r') linkHtml += renderRun(x); });
            const href = extLinkMap[getAttr(ch, 'id')] || '';
            inner += (href && linkHtml) ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${linkHtml}</a>` : linkHtml;
          } else if (ch.localName === 'ins' || ch.localName === 'sdt') {
            Array.from(ch.getElementsByTagName('*')).forEach(x => { if (x.localName === 'r') inner += renderRun(x); });
          }
        }
        if (!inner.trim()) return '';
        if (!inCell) {
          paraCount++;
          plainChunks.push(p.textContent || '');
        }
        const stAttr = styles.length ? ` style="${styles.join(';')}"` : '';
        return `<${tag}${cls}${stAttr}>${inner}</${tag}>`;
      };
      const renderTable = (tbl) => {
        tableCount++;
        const trs = findChildren(tbl, 'tr');
        const grid = [];
        trs.forEach((tr, rIdx) => {
          const rowCells = [], rowPlain = [];
          let colIdx = 0;
          findChildren(tr, 'tc').forEach(tc => {
            const tcPr = findChild(tc, 'tcPr');
            const span = parseInt(getAttr(findChild(tcPr, 'gridSpan'), 'val'), 10) || 1;
            const vMergeEl = findChild(tcPr, 'vMerge');
            const vMergeVal = vMergeEl ? (getAttr(vMergeEl, 'val') || 'continue') : '';
            const fill = getAttr(findChild(tcPr, 'shd'), 'fill');
            const bg = (fill && /^[0-9a-fA-F]{6}$/.test(fill) && fill.toUpperCase() !== 'FFFFFF') ? ('#' + fill) : '';
            let cellHtml = '';
            for (const ch of Array.from(tc.childNodes)) {
              if (ch.nodeType !== 1) continue;
              if (ch.localName === 'p') cellHtml += renderPara(ch, true);
              else if (ch.localName === 'tbl') cellHtml += renderTable(ch);
            }
            rowPlain.push((tc.textContent || '').trim());
            if (vMergeVal === 'continue' && rIdx > 0) {
              for (let up = rIdx - 1; up >= 0; up--) {
                const prev = (grid[up] || []).find(c => c.col === colIdx && !c.skip);
                if (prev) { prev.rowspan += 1; break; }
              }
              rowCells.push({ col: colIdx, skip: true });
            } else {
              rowCells.push({ col: colIdx, colspan: span, rowspan: 1, bg, html: cellHtml || '&nbsp;', skip: false });
            }
            colIdx += span;
          });
          plainChunks.push(rowPlain.join('\t'));
          grid.push(rowCells);
        });
        let html = '<table class="fp-docx-tbl"><tbody>';
        grid.forEach(row => {
          html += '<tr>';
          row.forEach(cell => {
            if (cell.skip) return;
            const cs = cell.colspan > 1 ? ` colspan="${cell.colspan}"` : '';
            const rs = cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : '';
            const st = cell.bg ? ` style="background:${cell.bg};"` : '';
            html += `<td${cs}${rs}${st}>${cell.html}</td>`;
          });
          html += '</tr>';
        });
        return html + '</tbody></table>';
      };
      const body = Array.from(docXml.getElementsByTagName('*')).find(el => el.localName === 'body');
      if (!body) throw new Error('文档正文为空');
      let out = '';
      for (const ch of Array.from(body.childNodes)) {
        if (ch.nodeType !== 1) continue;
        if (ch.localName === 'p') out += renderPara(ch);
        else if (ch.localName === 'tbl') out += renderTable(ch);
      }
      const plainText = plainChunks.join('\n').trim();
      const baseHtml = out || '<p style="color:#64748B;">（空文档）</p>';
      containerEl.innerHTML = `<div class="fp-xlsx-wrap">
        <div class="fp-office-bar">
          <input type="text" class="fp-office-search" placeholder="文档内查找关键词..." />
          <button type="button" class="fp-office-btn" data-docx-copy>${wbIcon('copy', 12)}<span>复制全文</span></button>
          <span class="fp-office-info" data-docx-stat>${paraCount} 段落${tableCount ? ` · ${tableCount} 个表格` : ''} · 约 ${plainText.length} 字</span>
        </div>
        <div class="fp-docx-scroll"><div class="fp-docx-paper">${baseHtml}</div></div>
      </div>`;
      const paperEl = containerEl.querySelector('.fp-docx-paper');
      const statEl = containerEl.querySelector('[data-docx-stat]');
      const defaultStat = statEl.textContent;
      containerEl.querySelector('[data-docx-copy]').onclick = async () => {
        try { await navigator.clipboard.writeText(plainText); toast('已复制文档纯文本'); } catch { toast('剪贴板不可用'); }
      };
      containerEl.querySelector('.fp-office-search').oninput = e => {
        const q = e.target.value.trim();
        paperEl.innerHTML = baseHtml;
        if (!q) { statEl.textContent = defaultStat; return; }
        let hits = 0;
        const ql = q.toLowerCase();
        const walker = document.createTreeWalker(paperEl, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(tn => {
          const txt = tn.nodeValue || '';
          if (!txt.toLowerCase().includes(ql)) return;
          const frag = document.createDocumentFragment();
          let pos = 0;
          const low = txt.toLowerCase();
          while (pos < txt.length) {
            const idx = low.indexOf(ql, pos);
            if (idx < 0) { frag.appendChild(document.createTextNode(txt.slice(pos))); break; }
            if (idx > pos) frag.appendChild(document.createTextNode(txt.slice(pos, idx)));
            const mk = document.createElement('mark');
            mk.className = 'fp-match-hl';
            mk.textContent = txt.slice(idx, idx + q.length);
            frag.appendChild(mk);
            hits++;
            pos = idx + q.length;
          }
          tn.parentNode.replaceChild(frag, tn);
        });
        statEl.textContent = hits ? `命中 ${hits} 处` : '未找到匹配内容';
        const firstHit = paperEl.querySelector('.fp-match-hl');
        if (firstHit) firstHit.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };
    }
    function colRefToIdx(ref) {
      const m = /^([A-Z]+)(\d+)$/i.exec(ref || '');
      if (!m) return null;
      let col = 0;
      const letters = m[1].toUpperCase();
      for (let i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
      return { r: parseInt(m[2], 10) - 1, c: col - 1 };
    }
    function colIdxToName(idx) {
      let n = idx + 1, s = '';
      while (n > 0) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26); }
      return s;
    }
    function excelSerialToDateStr(serial, is1904 = false) {
      const n = Number(serial);
      if (!Number.isFinite(n) || n < 0 || n > 200000) return String(serial);
      const baseMs = is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
      const dt = new Date(baseMs + Math.floor(n) * 86400 * 1000);
      const y = dt.getUTCFullYear(), m = String(dt.getUTCMonth() + 1).padStart(2, '0'), d = String(dt.getUTCDate()).padStart(2, '0');
      const frac = n - Math.floor(n);
      if (frac > 0.0001) {
        const secs = Math.round(frac * 86400);
        const hh = String(Math.floor(secs / 3600)).padStart(2, '0');
        const mm = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
        return `${y}-${m}-${d} ${hh}:${mm}`;
      }
      return `${y}-${m}-${d}`;
    }
    function parseDelimitedRows(text, forcedDelim = '') {
      const s = String(text || '').replace(/^\uFEFF/, '');
      let delim = forcedDelim;
      if (!delim) {
        const firstLine = (s.split(/\r?\n/)[0] || '');
        const tabs = (firstLine.match(/\t/g) || []).length;
        const commas = (firstLine.match(/,/g) || []).length;
        const semis = (firstLine.match(/;/g) || []).length;
        delim = (tabs > commas && tabs >= semis) ? '\t' : (semis > commas && commas === 0 ? ';' : ',');
      }
      const rows = []; let row = [], field = '', inQ = false;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (inQ) {
          if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
          else if (ch === '"') inQ = false;
          else field += ch;
        } else {
          if (ch === '"') inQ = true;
          else if (ch === delim) { row.push(field); field = ''; }
          else if (ch === '\r') { if (s[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
          else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
          else field += ch;
        }
      }
      if (field.length || row.length) { row.push(field); rows.push(row); }
      return rows;
    }
    function mountSheetViewer(sheets, loadSheetFn, containerEl) {
      let activeIdx = 0, query = '', curData = null;
      const cache = new Map();
      const buildTableHtml = (data, q) => {
        const { maxR, maxC, cells, mergeSpan, mergeSkip, isNumeric } = data;
        const ql = q.toLowerCase();
        const visibleRows = [];
        for (let r = 0; r < maxR; r++) {
          if (!ql) { visibleRows.push(r); continue; }
          let matched = false;
          for (let c = 0; c < maxC; c++) {
            const v = cells.get(`${r},${c}`) ?? '';
            if (v && v.toLowerCase().includes(ql)) { matched = true; break; }
          }
          if (matched || r === 0) visibleRows.push(r);
        }
        const useMerges = !ql;
        let thead = '<thead><tr><th class="fp-rnum">#</th>';
        for (let c = 0; c < maxC; c++) thead += `<th>${colIdxToName(c)}</th>`;
        thead += '</tr></thead>';
        let tbody = '<tbody>';
        for (const r of visibleRows) {
          tbody += `<tr${r === 0 ? ' class="fp-row-head"' : ''}><td class="fp-rnum">${r + 1}</td>`;
          for (let c = 0; c < maxC; c++) {
            const key = `${r},${c}`;
            if (useMerges && mergeSkip && mergeSkip.has(key)) continue;
            const sp = useMerges && mergeSpan ? mergeSpan.get(key) : null;
            const attrs = sp ? `${sp.rs > 1 ? ` rowspan="${sp.rs}"` : ''}${sp.cs > 1 ? ` colspan="${sp.cs}"` : ''}` : '';
            const numCls = (isNumeric && isNumeric.has(key)) ? ' class="num"' : '';
            tbody += `<td${attrs}${numCls}>${highlightEscHtml(cells.get(key) ?? '', q)}</td>`;
          }
          tbody += '</tr>';
        }
        tbody += '</tbody>';
        const matchInfo = ql ? `筛选命中 ${Math.max(0, visibleRows.length - 1)} 行（共 ${maxR} 行）` : data.info;
        return { html: `<table class="fp-xlsx-tbl">${thead}${tbody}</table>`, info: matchInfo };
      };
      const render = async (idx) => {
        activeIdx = idx;
        if (!cache.has(idx)) cache.set(idx, await loadSheetFn(idx));
        curData = cache.get(idx);
        const built = buildTableHtml(curData, query);
        containerEl.innerHTML = `<div class="fp-xlsx-wrap">
          <div class="fp-office-bar">
            <input type="text" class="fp-office-search" value="${esc(query)}" placeholder="筛选/查找表格内容..." />
            <button type="button" class="fp-office-btn" data-xlsx-copy>${wbIcon('copy', 12)}<span>复制当前表 (TSV)</span></button>
            <span class="fp-office-info" data-xlsx-info>${esc(built.info)}</span>
          </div>
          <div class="fp-xlsx-grid">${built.html}</div>
          <div class="fp-xlsx-tabs">
            ${sheets.map((s, i) => `<button type="button" class="fp-xlsx-tab ${i === activeIdx ? 'active' : ''}" data-xlsx-tab="${i}">${esc(s.name)}</button>`).join('')}
          </div>
        </div>`;
        const gridEl = containerEl.querySelector('.fp-xlsx-grid');
        const infoEl = containerEl.querySelector('[data-xlsx-info]');
        const searchInp = containerEl.querySelector('.fp-office-search');
        searchInp.oninput = e => {
          query = e.target.value.trim();
          const b = buildTableHtml(curData, query);
          gridEl.innerHTML = b.html;
          infoEl.textContent = b.info;
        };
        containerEl.querySelector('[data-xlsx-copy]').onclick = async () => {
          const lines = [];
          for (let r = 0; r < curData.maxR; r++) {
            const rowVals = [];
            for (let c = 0; c < curData.maxC; c++) rowVals.push(String(curData.cells.get(`${r},${c}`) ?? '').replace(/\t|\r?\n/g, ' '));
            lines.push(rowVals.join('\t'));
          }
          try { await navigator.clipboard.writeText(lines.join('\n')); toast('已复制当前工作表（可直接粘贴到 Excel / 飞书）'); } catch { toast('剪贴板不可用'); }
        };
        containerEl.querySelectorAll('[data-xlsx-tab]').forEach(btn => {
          btn.onclick = () => { query = ''; render(parseInt(btn.dataset.xlsxTab, 10)); };
        });
      };
      return render(0);
    }
    async function renderCsvPreviewInto(arrayBuffer, ext, containerEl) {
      const txt = decodeTextSmart(arrayBuffer);
      const allRows = parseDelimitedRows(txt, ext === 'TSV' ? '\t' : '');
      const maxR = Math.min(allRows.length, 2000);
      const maxC = Math.min(100, allRows.slice(0, maxR).reduce((m, r) => Math.max(m, r.length), 1));
      const cells = new Map(), isNumeric = new Set();
      for (let r = 0; r < maxR; r++) {
        const row = allRows[r] || [];
        for (let c = 0; c < maxC; c++) {
          const v = row[c] ?? '';
          if (v !== '') {
            cells.set(`${r},${c}`, v);
            if (r > 0 && /^-?\d+(\.\d+)?%?$/.test(v.trim())) isNumeric.add(`${r},${c}`);
          }
        }
      }
      const info = allRows.length > maxR ? `仅预览前 ${maxR} 行（共 ${allRows.length} 行 × ${maxC} 列）` : `共 ${allRows.length} 行 × ${maxC} 列`;
      await mountSheetViewer([{ name: ext === 'TSV' ? 'TSV 数据表' : 'CSV 数据表' }], async () => ({ maxR: Math.max(maxR, 1), maxC, cells, isNumeric, info }), containerEl);
    }
    async function renderSpreadsheetMLInto(xmlText, containerEl) {
      const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
      const wsEls = Array.from(doc.getElementsByTagName('*')).filter(el => el.localName === 'Worksheet');
      if (!wsEls.length) throw new Error('未找到 Worksheet 节点');
      const sheets = wsEls.map((ws, i) => {
        let name = `Sheet${i + 1}`;
        for (const a of Array.from(ws.attributes || [])) { if (a.localName === 'Name') name = a.value; }
        return { name, ws };
      });
      await mountSheetViewer(sheets, async idx => {
        const ws = sheets[idx].ws;
        const cells = new Map(), mergeSpan = new Map(), mergeSkip = new Set(), isNumeric = new Set();
        let maxR = 0, maxC = 0, curR = 0;
        Array.from(ws.getElementsByTagName('*')).forEach(rowEl => {
          if (rowEl.localName !== 'Row') return;
          let rIdxAttr = 0;
          for (const a of Array.from(rowEl.attributes || [])) { if (a.localName === 'Index') rIdxAttr = parseInt(a.value, 10); }
          const r = rIdxAttr > 0 ? rIdxAttr - 1 : curR;
          curR = r + 1;
          if (r >= 2000) return;
          let curC = 0;
          Array.from(rowEl.childNodes).forEach(cEl => {
            if (cEl.nodeType !== 1 || cEl.localName !== 'Cell') return;
            let cIdxAttr = 0, mAcross = 0, mDown = 0;
            for (const a of Array.from(cEl.attributes || [])) {
              if (a.localName === 'Index') cIdxAttr = parseInt(a.value, 10);
              else if (a.localName === 'MergeAcross') mAcross = parseInt(a.value, 10) || 0;
              else if (a.localName === 'MergeDown') mDown = parseInt(a.value, 10) || 0;
            }
            const c = cIdxAttr > 0 ? cIdxAttr - 1 : curC;
            curC = c + 1 + mAcross;
            if (c >= 100) return;
            const dEl = Array.from(cEl.getElementsByTagName('*')).find(x => x.localName === 'Data');
            const val = dEl ? (dEl.textContent || '') : '';
            if (mAcross > 0 || mDown > 0) {
              mergeSpan.set(`${r},${c}`, { rs: mDown + 1, cs: mAcross + 1 });
              for (let rr = r; rr <= r + mDown; rr++) for (let cc = c; cc <= c + mAcross; cc++) if (rr !== r || cc !== c) mergeSkip.add(`${rr},${cc}`);
            }
            if (val !== '') {
              cells.set(`${r},${c}`, val);
              if (r > 0 && /^-?\d+(\.\d+)?%?$/.test(val.trim())) isNumeric.add(`${r},${c}`);
              if (r + 1 > maxR) maxR = r + 1;
              if (c + 1 + mAcross > maxC) maxC = c + 1 + mAcross;
            }
          });
        });
        maxR = Math.max(maxR, 1); maxC = Math.max(maxC, 1);
        return { maxR, maxC, cells, mergeSpan, mergeSkip, isNumeric, info: `共 ${maxR} 行 × ${maxC} 列` };
      }, containerEl);
    }
    async function renderXlsxInto(arrayBuffer, containerEl) {
      const zip = await wbUnzipOOXML(arrayBuffer);
      const dec = new TextDecoder('utf-8');
      const parser = new DOMParser();
      const wbEntry = zip.get('xl/workbook.xml');
      if (!wbEntry) throw new Error('未找到 xl/workbook.xml');
      const wbXml = parser.parseFromString(dec.decode(await wbEntry()), 'application/xml');
      const wbPr = Array.from(wbXml.getElementsByTagName('*')).find(el => el.localName === 'workbookPr');
      const is1904 = wbPr ? (wbPr.getAttribute('date1904') === '1' || wbPr.getAttribute('date1904') === 'true') : false;
      const relMap = {};
      const relsEntry = zip.get('xl/_rels/workbook.xml.rels');
      if (relsEntry) {
        const rXml = parser.parseFromString(dec.decode(await relsEntry()), 'application/xml');
        Array.from(rXml.getElementsByTagName('*')).forEach(el => {
          if (el.localName === 'Relationship') {
            const id = el.getAttribute('Id'), tgt = el.getAttribute('Target');
            if (id && tgt) relMap[id] = wbResolveZipPath('xl', tgt);
          }
        });
      }
      const sharedStrings = [];
      const ssEntry = zip.get('xl/sharedStrings.xml');
      if (ssEntry) {
        const ssXml = parser.parseFromString(dec.decode(await ssEntry()), 'application/xml');
        Array.from(ssXml.getElementsByTagName('*')).forEach(el => {
          if (el.localName === 'si') {
            let txt = '';
            Array.from(el.getElementsByTagName('*')).forEach(t => { if (t.localName === 't') txt += t.textContent || ''; });
            sharedStrings.push(txt);
          }
        });
      }
      const dateXfSet = new Set(), pctXfSet = new Set();
      const stylesEntry = zip.get('xl/styles.xml');
      if (stylesEntry) {
        try {
          const stXml = parser.parseFromString(dec.decode(await stylesEntry()), 'application/xml');
          const customDateIds = new Set(), customPctIds = new Set();
          Array.from(stXml.getElementsByTagName('*')).forEach(el => {
            if (el.localName === 'numFmt') {
              const id = parseInt(el.getAttribute('numFmtId'), 10);
              const code = (el.getAttribute('formatCode') || '').replace(/"[^"]*"/g, '').toLowerCase();
              if (code.includes('%')) customPctIds.add(id);
              else if (/[ymd]/.test(code) && !/\[h\]/.test(code)) customDateIds.add(id);
            }
          });
          const cellXfs = Array.from(stXml.getElementsByTagName('*')).find(el => el.localName === 'cellXfs');
          if (cellXfs) {
            let idx = 0;
            Array.from(cellXfs.childNodes).forEach(xf => {
              if (xf.nodeType !== 1 || xf.localName !== 'xf') return;
              const nid = parseInt(xf.getAttribute('numFmtId'), 10);
              if (nid === 9 || nid === 10 || customPctIds.has(nid)) pctXfSet.add(idx);
              else if ((nid >= 14 && nid <= 22) || (nid >= 27 && nid <= 36) || (nid >= 45 && nid <= 47) || (nid >= 50 && nid <= 58) || customDateIds.has(nid)) dateXfSet.add(idx);
              idx++;
            });
          }
        } catch {}
      }
      const sheets = [];
      Array.from(wbXml.getElementsByTagName('*')).forEach(el => {
        if (el.localName === 'sheet') {
          const name = el.getAttribute('name') || ('Sheet' + (sheets.length + 1));
          let rid = '';
          for (const a of Array.from(el.attributes)) { if (a.localName === 'id') rid = a.value; }
          const path = relMap[rid] || (`xl/worksheets/sheet${sheets.length + 1}.xml`);
          if (zip.has(path)) sheets.push({ name, path });
        }
      });
      if (!sheets.length) throw new Error('工作簿中未发现可读取的工作表');

      await mountSheetViewer(sheets, async sIdx => {
        const xml = parser.parseFromString(dec.decode(await zip.get(sheets[sIdx].path)()), 'application/xml');
        const mergeSpan = new Map(), mergeSkip = new Set(), isNumeric = new Set();
        Array.from(xml.getElementsByTagName('*')).forEach(mc => {
          if (mc.localName !== 'mergeCell') return;
          const [a, b] = (mc.getAttribute('ref') || '').split(':');
          const p1 = colRefToIdx(a), p2 = colRefToIdx(b);
          if (!p1 || !p2) return;
          mergeSpan.set(`${p1.r},${p1.c}`, { rs: p2.r - p1.r + 1, cs: p2.c - p1.c + 1 });
          for (let r = p1.r; r <= p2.r; r++) for (let c = p1.c; c <= p2.c; c++) if (r !== p1.r || c !== p1.c) mergeSkip.add(`${r},${c}`);
        });
        const cells = new Map();
        let maxR = 0, maxC = 0;
        Array.from(xml.getElementsByTagName('*')).forEach(rowEl => {
          if (rowEl.localName !== 'row') return;
          const rAttr = parseInt(rowEl.getAttribute('r'), 10);
          let fallbackC = 0;
          Array.from(rowEl.childNodes).forEach(cEl => {
            if (cEl.nodeType !== 1 || cEl.localName !== 'c') return;
            const ref = cEl.getAttribute('r');
            const pos = ref ? colRefToIdx(ref) : { r: (rAttr ? rAttr - 1 : maxR), c: fallbackC };
            if (!pos) return;
            fallbackC = pos.c + 1;
            if (pos.r >= 2000 || pos.c >= 100) return;
            const t = cEl.getAttribute('t') || '';
            const sStyle = parseInt(cEl.getAttribute('s'), 10);
            let val = '', numericFlag = false;
            if (t === 'inlineStr') {
              Array.from(cEl.getElementsByTagName('*')).forEach(x => { if (x.localName === 't') val += x.textContent || ''; });
            } else {
              const vEl = Array.from(cEl.childNodes).find(x => x.nodeType === 1 && x.localName === 'v');
              const rawV = vEl ? (vEl.textContent || '') : '';
              if (t === 's') val = sharedStrings[parseInt(rawV, 10)] ?? '';
              else if (t === 'b') val = rawV === '1' ? 'TRUE' : 'FALSE';
              else if (t === 'str' || t === 'e') val = rawV;
              else if (rawV !== '') {
                if (!Number.isNaN(sStyle) && dateXfSet.has(sStyle)) val = excelSerialToDateStr(rawV, is1904);
                else if (!Number.isNaN(sStyle) && pctXfSet.has(sStyle)) {
                  const num = Number(rawV);
                  val = Number.isFinite(num) ? (Number((num * 100).toFixed(2)) + '%') : rawV;
                  numericFlag = true;
                } else {
                  const num = Number(rawV);
                  val = Number.isFinite(num) ? String(Number(num.toPrecision(12))) : rawV;
                  numericFlag = true;
                }
              }
            }
            if (val !== '') {
              cells.set(`${pos.r},${pos.c}`, val);
              if (numericFlag && pos.r > 0) isNumeric.add(`${pos.r},${pos.c}`);
              if (pos.r + 1 > maxR) maxR = pos.r + 1;
              if (pos.c + 1 > maxC) maxC = pos.c + 1;
            }
          });
        });
        maxR = Math.max(maxR, 1); maxC = Math.max(maxC, 1);
        return {
          maxR, maxC, cells, mergeSpan, mergeSkip, isNumeric,
          info: `共 ${sheets.length} 个表 · ${maxR} 行 × ${maxC} 列${maxR >= 2000 ? '（仅预览前 2000 行）' : ''}`
        };
      }, containerEl);
    }
    async function renderPptxPreviewInto(arrayBuffer, containerEl) {
      const zip = await wbUnzipOOXML(arrayBuffer);
      const dec = new TextDecoder('utf-8');
      const parser = new DOMParser();
      const slidePaths = zip.keys()
        .map(k => ({ k, m: /^ppt\/slides\/slide(\d+)\.xml$/i.exec(k) }))
        .filter(x => x.m)
        .sort((a, b) => parseInt(a.m[1], 10) - parseInt(b.m[1], 10));
      if (!slidePaths.length) throw new Error('未找到可解析的幻灯片页面');
      const slidesHtml = [], allText = [];
      for (let i = 0; i < slidePaths.length; i++) {
        const sp = slidePaths[i];
        const sXml = parser.parseFromString(dec.decode(await zip.get(sp.k)()), 'application/xml');
        const imgMap = {};
        const relPath = `ppt/slides/_rels/slide${sp.m[1]}.xml.rels`;
        if (zip.has(relPath)) {
          const rXml = parser.parseFromString(dec.decode(await zip.get(relPath)()), 'application/xml');
          for (const el of Array.from(rXml.getElementsByTagName('*'))) {
            if (el.localName !== 'Relationship') continue;
            const id = el.getAttribute('Id'), tgt = el.getAttribute('Target');
            if (!id || !tgt) continue;
            const resolved = wbResolveZipPath('ppt/slides', tgt);
            if (/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(resolved) && zip.has(resolved)) {
              try {
                const bytes = await zip.get(resolved)();
                const ext = resolved.split('.').pop().toLowerCase();
                let _b64 = ''; for (let _k = 0; _k < bytes.length; _k++) _b64 += String.fromCharCode(bytes[_k]);
                const u = `data:${ext === 'jpg' ? 'image/jpeg' : ('image/' + ext)};base64,${btoa(_b64)}`;
                activePreviewExtraUrls.push(u);
                imgMap[id] = u;
              } catch {}
            }
          }
        }
        const blocks = [];
        const slideText = [];
        Array.from(sXml.getElementsByTagName('*')).forEach(el => {
          if (el.localName === 'p') {
            let line = '';
            Array.from(el.getElementsByTagName('*')).forEach(t => { if (t.localName === 't') line += t.textContent || ''; });
            if (line.trim()) {
              slideText.push(line.trim());
              blocks.push(blocks.length === 0 ? `<h3 style="font-size:16px;font-weight:800;margin:0 0 8px;">${esc(line)}</h3>` : `<p style="margin:0 0 5px;">${esc(line)}</p>`);
            }
          } else if (el.localName === 'blip') {
            for (const a of Array.from(el.attributes || [])) {
              if (a.localName === 'embed' && imgMap[a.value]) {
                blocks.push(`<img src="${imgMap[a.value]}" style="max-width:100%;max-height:360px;border-radius:8px;margin:8px 0;display:block;">`);
              }
            }
          }
        });
        allText.push(`--- 第 ${i + 1} 页 ---\n` + slideText.join('\n'));
        slidesHtml.push(`<div class="fp-pptx-slide"><span class="fp-pptx-badge">第 ${i + 1} / ${slidePaths.length} 页</span>${blocks.join('') || '<p style="color:#64748B;">（本页无文本内容）</p>'}</div>`);
      }
      const plainAll = allText.join('\n\n');
      containerEl.innerHTML = `<div class="fp-xlsx-wrap">
        <div class="fp-office-bar">
          <button type="button" class="fp-office-btn" data-pptx-copy>${wbIcon('copy', 12)}<span>复制全部页面文本</span></button>
          <span class="fp-office-info">共 ${slidePaths.length} 页幻灯片</span>
        </div>
        <div class="fp-pptx-scroll">${slidesHtml.join('')}</div>
      </div>`;
      containerEl.querySelector('[data-pptx-copy]').onclick = async () => {
        try { await navigator.clipboard.writeText(plainAll); toast('已复制 PPT 全部文本'); } catch { toast('剪贴板不可用'); }
      };
    }

    window.closeFilePreview = () => {
      document.getElementById('filePreviewModal').classList.add('hidden');
      document.getElementById('fpBody').innerHTML = '';
      if (activePreviewBlobUrl) { URL.revokeObjectURL(activePreviewBlobUrl); activePreviewBlobUrl = null; }
      clearPreviewExtraUrls();
      activePreviewCardId = null;
    };
    window.previewFileCard = async cid => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      const blob = await getCardFileBlob(c);
      if (!blob) { toast('本地文件缓存未找到，请重新上传'); return; }
      activePreviewCardId = cid;
      if (activePreviewBlobUrl) { URL.revokeObjectURL(activePreviewBlobUrl); activePreviewBlobUrl = null; }
      clearPreviewExtraUrls();
      const rawName = c.fileName || c.title || '';
      const ext = (c.fileExt || (rawName.includes('.') ? rawName.split('.').pop() : '') || '').toUpperCase();
      document.getElementById('fpTitle').textContent = rawName || '文件预览';
      const upMetaParts = [`${ext || 'FILE'} · ${fmtFileSize(c.fileSize)}`];
      if (c.uploadedBy) upMetaParts.push(`上传人：${c.uploadedBy}`);
      if (c.uploadedAt) upMetaParts.push(fmtUploadTime(c.uploadedAt));
      document.getElementById('fpMeta').textContent = upMetaParts.join(' · ');
      const bodyEl = document.getElementById('fpBody');
      const mime = (c.fileType || blob.type || '').toLowerCase();
      document.getElementById('filePreviewModal').classList.remove('hidden');
      const showPreviewError = (ico, msg) => {
        bodyEl.innerHTML = `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:var(--muted);padding:24px;text-align:center;">
          <div style="color:var(--muted);">${wbIcon(ico, 40)}</div>
          <div style="font-size:15px;font-weight:800;color:var(--ink);">${esc(rawName)}</div>
          <div style="font-size:12.5px;max-width:480px;line-height:1.6;">${esc(msg)}</div>
          <button type="button" class="tbtn primary" style="padding:8px 18px;font-size:13px;" onclick="downloadPreviewFile()">${wbIcon('download', 14)}<span>下载并用本机打开</span></button>
        </div>`;
      };
      if (ext === 'PDF' || mime.includes('pdf') || ext === 'HTML' || ext === 'HTM' || mime.includes('html')) {
        activePreviewBlobUrl = URL.createObjectURL(blob);
        bodyEl.innerHTML = `<iframe class="fp-iframe" src="${activePreviewBlobUrl}"></iframe>`;
      } else if (['DOCX','DOCM','DOTX'].includes(ext) || mime.includes('wordprocessingml')) {
        bodyEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:13px;">正在解析 Word 文档内容…</div>`;
        try { await renderDocxPreviewInto(await blob.arrayBuffer(), bodyEl); }
        catch (err) { showPreviewError('file-text', 'Word 文档解析失败：' + (err.message || err)); }
      } else if (['XLSX','XLSM','XLTX'].includes(ext) || mime.includes('spreadsheetml')) {
        bodyEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:13px;">正在解析 Excel 工作簿…</div>`;
        try { await renderXlsxInto(await blob.arrayBuffer(), bodyEl); }
        catch (err) { showPreviewError('table', 'Excel 表格解析失败：' + (err.message || err)); }
      } else if (['PPTX','PPTM'].includes(ext) || mime.includes('presentationml')) {
        bodyEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:13px;">正在解析 PPT 演示文稿…</div>`;
        try { await renderPptxPreviewInto(await blob.arrayBuffer(), bodyEl); }
        catch (err) { showPreviewError('banner', 'PPT 解析失败：' + (err.message || err)); }
      } else if (ext === 'CSV' || ext === 'TSV' || mime.includes('csv') || mime.includes('tab-separated')) {
        try { await renderCsvPreviewInto(await blob.arrayBuffer(), ext, bodyEl); }
        catch (err) { showPreviewError('table', 'CSV/TSV 解析失败：' + (err.message || err)); }
      } else if (['DOC','XLS','PPT'].includes(ext)) {
        const ab = await blob.arrayBuffer();
        const u8 = new Uint8Array(ab);
        const isZip = u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04;
        if (isZip) {
          try {
            if (ext === 'DOC') await renderDocxPreviewInto(ab, bodyEl);
            else if (ext === 'XLS') await renderXlsxInto(ab, bodyEl);
            else await renderPptxPreviewInto(ab, bodyEl);
          } catch (err) { showPreviewError(fileTypeStyle(c.fileName, c.fileType).ico, 'Office 文档解析失败：' + (err.message || err)); }
        } else {
          const head = decodeTextSmart(ab.slice(0, 4096)).trim().toLowerCase();
          if (ext === 'XLS' && (head.includes('<workbook') || head.includes('<worksheet'))) {
            try { await renderSpreadsheetMLInto(decodeTextSmart(ab), bodyEl); }
            catch (err) { showPreviewError('table', 'XML 表格解析失败：' + (err.message || err)); }
          } else if ((ext === 'XLS' || ext === 'DOC') && (head.startsWith('<!doctype') || head.startsWith('<html') || head.includes('<table'))) {
            const ifr = document.createElement('iframe');
            ifr.className = 'fp-iframe';
            ifr.setAttribute('sandbox', '');
            ifr.srcdoc = decodeTextSmart(ab);
            bodyEl.innerHTML = '';
            bodyEl.appendChild(ifr);
          } else {
            showPreviewError(fileTypeStyle(c.fileName, c.fileType).ico, `旧版二进制 .${ext.toLowerCase()}（Office 97-2003）格式不支持浏览器离线解析，建议另存为 .${ext.toLowerCase()}x 后重新上传，或直接下载用本机 Office / WPS 打开。`);
          }
        }
      } else if (['MD','MARKDOWN','TXT','JSON','XML','YAML','YML','LOG','SQL','JS','TS','CSS'].includes(ext) || mime.startsWith('text/')) {
        const txt = decodeTextSmart(await blob.arrayBuffer());
        bodyEl.innerHTML = (ext === 'MD' || ext === 'MARKDOWN')
          ? `<div class="fp-text md-view">${renderMarkdown(txt, '')}</div>`
          : `<pre class="fp-text" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;">${esc(txt)}</pre>`;
      } else if (mime.startsWith('image/') || ['PNG','JPG','JPEG','GIF','WEBP','SVG','BMP'].includes(ext)) {
        const imgDataUrl = await readFileAsDataUrl(blob);
        bodyEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto;background:#0F172A;"><img src="${imgDataUrl}" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;"></div>`;
      } else if (mime.startsWith('video/')) {
        activePreviewBlobUrl = URL.createObjectURL(blob);
        bodyEl.innerHTML = `<video controls style="width:100%;height:100%;background:#000;" src="${activePreviewBlobUrl}"></video>`;
      } else if (mime.startsWith('audio/')) {
        activePreviewBlobUrl = URL.createObjectURL(blob);
        bodyEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;padding:24px;"><audio controls src="${activePreviewBlobUrl}" style="width:100%;max-width:480px;"></audio></div>`;
      } else {
        showPreviewError(fileTypeStyle(c.fileName, c.fileType).ico, `浏览器暂不支持直接在线渲染 ${ext || '此类'} 文件，点击下方按钮即可下载并用本机应用打开。`);
      }
    };

    window.handleImageFiles = files => { const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2); addImageFilesAt(files, wp.x - 170, wp.y - 120); };
    window.copySelectedToClipboard = function() {
      const fids = new Set(selectedFrameIds); if (selectedFrameId) fids.add(selectedFrameId);
      const cids = new Set(selectedCardIds); if (selectedCardId) cids.add(selectedCardId);
      // Copying a frame also copies all cards belonging to that frame
      if (fids.size) state.cards.forEach(c => { if (c.frameId && fids.has(c.frameId)) cids.add(c.id); });
      const frames = state.frames.filter(f => fids.has(f.id)).map(f => JSON.parse(JSON.stringify(f)));
      const cards = state.cards.filter(c => cids.has(c.id)).map(c => JSON.parse(JSON.stringify(c)));
      if (!frames.length && !cards.length) { toast('请先选中卡片、文本标识、甘特图或分区，再按 Cmd/Ctrl+C 复制'); return false; }
      const edges = state.edges.filter(e => cids.has(e.from) && cids.has(e.to)).map(e => JSON.parse(JSON.stringify(e)));
      const boxes = [
        ...frames.map(f => ({ x1: f.x, y1: f.y, x2: f.x + f.w, y2: f.y + f.h })),
        ...cards.map(c => { const b = getBox(c); return { x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h }; })
      ];
      const minX = Math.min(...boxes.map(b => b.x1)), minY = Math.min(...boxes.map(b => b.y1));
      const maxX = Math.max(...boxes.map(b => b.x2)), maxY = Math.max(...boxes.map(b => b.y2));
      wbClipboard = {
        frames, cards, edges,
        cx: (minX + maxX) / 2, cy: (minY + maxY) / 2,
        lastCursor: { x: lastPointer.x, y: lastPointer.y },
        cascade: 0
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText('__WEPOZT_WB_CLIP__').catch(() => {});
      }
      const desc = frames.length ? `${frames.length} 个分区${cards.length ? '（含 ' + cards.length + ' 项）' : ''}` : `${cards.length} 项`;
      toast(`已复制 ${desc}（移到目标位置按 Cmd/Ctrl+V 粘贴）`);
      return true;
    };

    window.pasteFromClipboard = function() {
      if (!wbClipboard || (!wbClipboard.cards.length && !wbClipboard.frames.length)) return false;
      saveState();
      const movedCursor = Math.hypot(lastPointer.x - wbClipboard.lastCursor.x, lastPointer.y - wbClipboard.lastCursor.y) > 36;
      let dx = 0, dy = 0;
      if (movedCursor) {
        const wp = screenToWorld(lastPointer.x, lastPointer.y);
        dx = Math.round((wp.x - wbClipboard.cx) / 6) * 6;
        dy = Math.round((wp.y - wbClipboard.cy) / 6) * 6;
        wbClipboard.lastCursor = { x: lastPointer.x, y: lastPointer.y };
        wbClipboard.lastOffset = { dx, dy };
        wbClipboard.cascade = 1;
      } else {
        wbClipboard.cascade = (wbClipboard.cascade || 0) + 1;
        const base = wbClipboard.lastOffset || { dx: 0, dy: 0 };
        dx = base.dx + 36 * wbClipboard.cascade;
        dy = base.dy + 36 * wbClipboard.cascade;
      }
      const idMap = {};
      const newFrames = wbClipboard.frames.map(f => {
        const nf = JSON.parse(JSON.stringify(f));
        const nid = 'fr-' + Date.now() + '-' + Math.random().toString(36).slice(2,5);
        idMap[f.id] = nid; nf.id = nid;
        nf.x = Math.round(f.x + dx); nf.y = Math.round(f.y + dy);
        state.frames.push(nf); return nf;
      });
      const newCards = wbClipboard.cards.map(c => {
        const nc = JSON.parse(JSON.stringify(c));
        const prefix = c.kind === 'gantt' ? 'gantt-' : (c.kind === 'timeline' ? 'tl-' : (c.kind === 'todo' ? 'todo-' : (c.kind === 'text' ? 'txt-' : (c.kind === 'image' ? 'img-' : 'c-'))));
        const nid = prefix + Date.now() + '-' + Math.random().toString(36).slice(2,5);
        idMap[c.id] = nid; nc.id = nid;
        nc.x = Math.round(c.x + dx); nc.y = Math.round(c.y + dy);
        if (nc.role === 'root' && wbClipboard.cards.length === 1) nc.role = undefined;
        if (Array.isArray(nc.tasks)) nc.tasks = nc.tasks.map((t, i) => ({ ...t, id: 't-' + Date.now() + '-' + i + Math.random().toString(36).slice(2,4) }));
        if (Array.isArray(nc.tlItems)) nc.tlItems = nc.tlItems.map((it, i) => ({ ...it, id: 'tln-' + Date.now() + '-' + i + Math.random().toString(36).slice(2,4) }));
        if (Array.isArray(nc.todoItems)) nc.todoItems = nc.todoItems.map((it, i) => ({ ...it, id: 'td-' + Date.now() + '-' + i + Math.random().toString(36).slice(2,4) }));
        return nc;
      });
      newCards.forEach(nc => {
        nc.parentId = (nc.parentId && idMap[nc.parentId]) ? idMap[nc.parentId] : null;
        if (nc.frameId && idMap[nc.frameId]) nc.frameId = idMap[nc.frameId];
        else { const tf = findFrameForCard(nc); nc.frameId = tf ? tf.id : null; }
        state.cards.push(nc);
      });
      wbClipboard.edges.forEach(e => {
        if (idMap[e.from] && idMap[e.to]) {
          state.edges.push({ ...JSON.parse(JSON.stringify(e)), id: 'e-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), from: idMap[e.from], to: idMap[e.to] });
        }
      });
      selectedCardIds = new Set(newCards.map(c => c.id));
      selectedFrameIds = new Set(newFrames.map(f => f.id));
      selectedCardId = newCards.length ? newCards[0].id : null;
      selectedFrameId = (!newCards.length && newFrames.length) ? newFrames[0].id : null;
      persistOnly(); renderAll(); updateMultiBar();
      const desc = newFrames.length ? `${newFrames.length} 个分区${newCards.length ? '（含 ' + newCards.length + ' 项）' : ''}` : `${newCards.length} 项`;
      toast(`已粘贴 ${desc}`);
      return true;
    };

    document.addEventListener('paste', (e) => {
      if (editingCardId || ['INPUT','TEXTAREA'].includes(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
      const items = e.clipboardData && e.clipboardData.items;
      const imgs = [];
      if (items) {
        for (const it of items) { if (it.type && it.type.startsWith('image/')) { const f = it.getAsFile(); if (f) imgs.push(f); } }
      }
      if (imgs.length) {
        lastPasteHandledAt = Date.now();
        e.preventDefault();
        const wp = screenToWorld(lastPointer.x, lastPointer.y);
        addImageFilesAt(imgs, wp.x - 170, wp.y - 120);
        return;
      }
      if (wbClipboard && (wbClipboard.cards.length || wbClipboard.frames.length)) {
        lastPasteHandledAt = Date.now();
        e.preventDefault();
        pasteFromClipboard();
      }
    });
    viewport.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); viewport.classList.add('file-drag-over'); } });
    viewport.addEventListener('dragleave', () => viewport.classList.remove('file-drag-over'));
    viewport.addEventListener('drop', (e) => { viewport.classList.remove('file-drag-over'); if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); const wp = screenToWorld(e.clientX, e.clientY); addAnyFilesAt(e.dataTransfer.files, wp.x - 160, wp.y - 100); } });
    window.openLightbox = cid => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      const src = resolveImageUrl(c);
      if (!src || src === BLANK_IMG_PLACEHOLDER) return;
      document.getElementById('lightboxImg').src = src;
      document.getElementById('lightbox').classList.remove('hidden');
    };

    /* ==================== INLINE EDITING ==================== */
    const DEFAULT_PLACEHOLDER_TITLES = new Set(['新想法卡片', '新分支想法', '新思维导图主题', '未命名', '新模块大标题', '新醒目提示条', '新文本标注', '流程步骤', '条件判断？', '开始 / 结束', '异常处理']);
    function enterInlineEdit(cid, field = 'title') {
      if (editingCardId && editingCardId !== cid) commitInlineEdit();
      const targetCard = state.cards.find(x => x.id === cid);
      if (targetCard && targetCard.locked) { toast('该元素已锁定，点击右上角锁定图标解锁后再编辑'); return; }
      const actualField = (targetCard && targetCard.kind === 'note') ? 'body' : field;
      editingCardId = cid; selectedCardId = cid; selectedFrameId = null; renderFrames(); renderCards();
      requestAnimationFrame(() => {
        renderConnections();
        const el = cardsLayer.querySelector(`[data-cid="${cid}"] [data-inline-field="${actualField}"]`);
        const bTa = cardsLayer.querySelector(`[data-cid="${cid}"] textarea[data-inline-field="body"]`);
        if (bTa) { bTa.style.height = 'auto'; bTa.style.height = Math.max(bTa.classList.contains('note-md-ta') ? 110 : 78, bTa.scrollHeight + 8) + 'px'; }
        if (el) {
          el.focus();
          if (el.tagName === 'TEXTAREA') {
            if (el.value.startsWith('## 说明标题')) el.select(); else el.setSelectionRange(el.value.length, el.value.length);
          } else {
            const r = document.createRange();
            r.selectNodeContents(el);
            if (!(actualField === 'title' && DEFAULT_PLACEHOLDER_TITLES.has((el.innerText || '').trim()))) r.collapse(false);
            const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
          }
        }
      });
    }

    /* Live Markdown List Input (- / * -> •), Enter Auto-Continuation & Mini Toolbar */
    window.handleMdTaInput = function(e) {
      const ta = e.target; if (!ta || ta.tagName !== 'TEXTAREA') return;
      ta.style.height = 'auto';
      ta.style.height = Math.max(ta.classList.contains('note-md-ta') ? 110 : 78, ta.scrollHeight + 6) + 'px';
      if (e.isComposing) return;
      // Live convert "- " or "* " at start of current line to "• " immediately as user types Space
      const pos = ta.selectionStart;
      if (pos !== ta.selectionEnd || pos < 2) return;
      const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
      const beforeCaret = ta.value.slice(lineStart, pos);
      const mUl = beforeCaret.match(/^(\s*)[-*]\s$/);
      if (mUl) {
        const repl = mUl[1] + '• ';
        ta.value = ta.value.slice(0, lineStart) + repl + ta.value.slice(pos);
        const np = lineStart + repl.length;
        ta.setSelectionRange(np, np);
      } else {
        const mChk = beforeCaret.match(/^(\s*)(?:-\[\]|\[\])\s$/);
        if (mChk) {
          const repl = mChk[1] + '- [ ] ';
          ta.value = ta.value.slice(0, lineStart) + repl + ta.value.slice(pos);
          const np = lineStart + repl.length;
          ta.setSelectionRange(np, np);
        }
      }
      requestAnimationFrame(renderConnections);
    };

    window.handleMdTaKey = function(e) {
      const ta = e.target; if (!ta || ta.tagName !== 'TEXTAREA' || e.isComposing) return;
      if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault(); e.stopPropagation();
        const val = ta.value, s = ta.selectionStart, end = ta.selectionEnd;
        const blockStart = val.lastIndexOf('\n', s - 1) + 1;
        let blockEnd = val.indexOf('\n', end); if (blockEnd === -1) blockEnd = val.length;
        const prevLineEnd = blockStart - 1;
        const prevLineStart = prevLineEnd > 0 ? val.lastIndexOf('\n', prevLineEnd - 1) + 1 : 0;
        const prevLine = blockStart > 0 ? val.slice(prevLineStart, prevLineEnd) : '';
        const seg = val.slice(blockStart, blockEnd);
        const lines = seg.split('\n');
        let firstDelta = 0, totalDelta = 0;
        const nextLines = lines.map((line, idx) => {
          const origLen = line.length;
          let out = line;
          if (e.shiftKey) {
            if (out.startsWith('  ')) out = out.slice(2);
            else if (out.startsWith('\t')) out = out.slice(1);
            else if (out.startsWith(' ')) out = out.slice(1);
            const bm = out.match(/^(\s*)[•◦▪](\s+.*)$/);
            if (bm) {
              const d = Math.floor(bm[1].length / 2);
              out = bm[1] + (d === 0 ? '•' : (d === 1 ? '◦' : '▪')) + bm[2];
            }
          } else {
            const mChk = out.match(/^(\s*)([-*•◦▪]\s+\[[ xX]\]\s+)(.*)$/);
            const mUl = !mChk && out.match(/^(\s*)([-*•◦▪])(\s+)(.*)$/);
            const mOl = !mChk && !mUl && out.match(/^(\s*)(\d+)(\.\s+)(.*)$/);
            if (mChk) {
              out = '  ' + out;
            } else if (mUl) {
              const newInd = mUl[1] + '  ';
              const d = Math.floor(newInd.length / 2);
              out = newInd + (d === 1 ? '◦' : '▪') + mUl[3] + mUl[4];
            } else if (mOl) {
              const newInd = mOl[1] + '  ';
              const refLine = idx > 0 ? lines[idx - 1] : prevLine;
              const refOl = refLine.match(/^(\s*)(\d+)\.\s+/);
              const subNum = (refOl && refOl[1] === newInd) ? (Number(refOl[2]) + 1) : 1;
              out = newInd + subNum + mOl[3] + mOl[4];
            } else if (lines.length === 1 && s === end && idx === 0) {
              const pChk = prevLine.match(/^(\s*)[-*•◦▪]\s+\[[ xX]\]\s+/);
              const pOl = !pChk && prevLine.match(/^(\s*)\d+\.\s+/);
              const pUl = !pChk && !pOl && prevLine.match(/^(\s*)[-*•◦▪]\s+/);
              if (pChk) out = pChk[1] + '  - [ ] ' + out.replace(/^\s*/, '');
              else if (pOl) out = pOl[1] + '  1. ' + out.replace(/^\s*/, '');
              else if (pUl) {
                const newInd = pUl[1] + '  ';
                const d = Math.floor(newInd.length / 2);
                out = newInd + (d === 1 ? '◦ ' : '▪ ') + out.replace(/^\s*/, '');
              } else {
                const rel = s - blockStart;
                out = out.slice(0, rel) + '  ' + out.slice(rel);
              }
            } else {
              out = '  ' + out;
            }
          }
          const diff = out.length - origLen;
          if (idx === 0) firstDelta = diff;
          totalDelta += diff;
          return out;
        });
        ta.value = val.slice(0, blockStart) + nextLines.join('\n') + val.slice(blockEnd);
        const ns = Math.max(blockStart, s + firstDelta);
        const ne = Math.max(ns, end + totalDelta);
        ta.setSelectionRange(ns, ne);
        ta.style.height = 'auto';
        ta.style.height = Math.max(ta.classList.contains('note-md-ta') ? 110 : 78, ta.scrollHeight + 6) + 'px';
        requestAnimationFrame(renderConnections);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        const pos = ta.selectionStart;
        if (pos !== ta.selectionEnd) return;
        const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
        const lineText = ta.value.slice(lineStart, pos);
        const mChk = lineText.match(/^(\s*[-*•◦▪]\s+\[[ xX]\]\s+)(.*)$/);
        const mUl = !mChk && lineText.match(/^(\s*[•◦▪\-*]\s+)(.*)$/);
        const mOl = !mChk && !mUl && lineText.match(/^(\s*)(\d+)(\.\s+)(.*)$/);
        if (mChk || mUl || mOl) {
          e.preventDefault();
          const content = mChk ? mChk[2] : (mUl ? mUl[2] : mOl[4]);
          if (!content.trim()) {
            const lead = (lineText.match(/^(\s*)/) || ['', ''])[1];
            if (lead.length >= 2) {
              const upInd = lead.slice(2);
              const d = Math.floor(upInd.length / 2);
              const upPrefix = mChk ? (upInd + '- [ ] ') : (mOl ? (upInd + '1. ') : (upInd + (d === 0 ? '• ' : (d === 1 ? '◦ ' : '▪ '))));
              ta.value = ta.value.slice(0, lineStart) + upPrefix + ta.value.slice(pos);
              const np = lineStart + upPrefix.length;
              ta.setSelectionRange(np, np);
            } else {
              ta.value = ta.value.slice(0, lineStart) + ta.value.slice(pos);
              ta.setSelectionRange(lineStart, lineStart);
            }
          } else {
            const nextPrefix = mChk ? (mChk[1].replace(/\[[xX]\]/, '[ ]')) : (mUl ? mUl[1] : `${mOl[1]}${Number(mOl[2]) + 1}${mOl[3]}`);
            const ins = '\n' + nextPrefix;
            ta.value = ta.value.slice(0, pos) + ins + ta.value.slice(pos);
            const np = pos + ins.length;
            ta.setSelectionRange(np, np);
          }
          ta.style.height = 'auto';
          ta.style.height = Math.max(ta.classList.contains('note-md-ta') ? 110 : 78, ta.scrollHeight + 6) + 'px';
          requestAnimationFrame(renderConnections);
        }
      }
    };

    window.applyMdToolbar = function(cid, action) {
      const ta = cardsLayer.querySelector(`[data-cid="${cid}"] textarea[data-inline-field="body"]`);
      if (!ta) return;
      const val = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      if (action === 'bold' || action === 'mark') {
        const wrap = action === 'bold' ? '**' : '==';
        const res = applySmartInlineWrap(val, s, e, wrap);
        ta.value = res.value;
        ta.focus();
        ta.setSelectionRange(res.selStart, res.selEnd);
      } else {
        const blockStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
        const endNl = val.indexOf('\n', e);
        const blockEnd = endNl === -1 ? val.length : endNl;
        const lines = val.slice(blockStart, blockEnd).split('\n');
        const nextLines = lines.map((ln, idx) => {
          const stripped = ln.replace(/^(\s*)(?:[-*•]\s+\[[ xX]\]\s+|[-*•]\s+|\d+\.\s+)/, '$1');
          if (action === 'ul') return /^\s*[•\-*]\s+/.test(ln) && !/\[[ xX]\]/.test(ln) ? stripped : (stripped.trim() ? '• ' + stripped.trimStart() : '• ');
          if (action === 'ol') return `${idx + 1}. ${stripped.trimStart()}`;
          if (action === 'check') return /^\s*[-*•]\s+\[[ xX]\]\s+/.test(ln) ? stripped : `- [ ] ${stripped.trimStart()}`;
          return ln;
        });
        const joined = nextLines.join('\n');
        ta.value = val.slice(0, blockStart) + joined + val.slice(blockEnd);
        ta.focus();
        ta.setSelectionRange(blockStart, blockStart + joined.length);
      }
      ta.style.height = 'auto';
      ta.style.height = Math.max(ta.classList.contains('note-md-ta') ? 110 : 78, ta.scrollHeight + 6) + 'px';
      requestAnimationFrame(renderConnections);
    };
    function syncActiveInlineEditToCard() {
      if (!editingCardId) return false;
      const c = state.cards.find(x => x.id === editingCardId);
      if (!c) return false;
      const tEl = cardsLayer.querySelector(`[data-cid="${editingCardId}"] .editable-active[data-inline-field="title"]`);
      const bEl = cardsLayer.querySelector(`[data-cid="${editingCardId}"] .editable-active[data-inline-field="body"]`);
      if (!tEl && !bEl) return false;
      let changed = false;
      if (c.kind === 'note' && bEl) {
        const nb = (bEl.tagName === 'TEXTAREA' ? bEl.value : (bEl.innerText || '')).replace(/\r\n/g, '\n').trim();
        const firstLine = (nb.split('\n').find(l => l.trim()) || '纯文本').replace(/^#+\s*/, '').replace(/[*`>]/g, '').trim().slice(0, 40);
        if (nb !== c.body) { pushUndo(); c.body = nb; c.title = firstLine || '纯文本'; changed = true; }
      } else {
        const nt = tEl ? ((tEl.innerText || '').replace(/\n+/g, ' ').trim() || '未命名') : c.title;
        const nb = bEl ? (bEl.tagName === 'TEXTAREA' ? bEl.value : (bEl.innerText || '')).replace(/\r\n/g, '\n').trim() : c.body;
        if (nt !== c.title || nb !== c.body) { pushUndo(); c.title = nt; c.body = nb; changed = true; }
      }
      if (changed) persistOnly();
      return changed;
    }
    function commitInlineEdit() {
      if (!editingCardId) return;
      syncActiveInlineEditToCard();
      editingCardId = null; renderAll();
    }
    cardsLayer.addEventListener('input', () => { if (editingCardId) requestAnimationFrame(renderConnections); });
    cardsLayer.addEventListener('keydown', (e) => {
      if (!editingCardId) return;
      if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) { e.preventDefault(); commitInlineEdit(); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') { e.preventDefault(); const id = editingCardId; commitInlineEdit(); openSelectedEditModal(id); }
      else if (e.key === 'Enter' && !e.shiftKey && e.target && e.target.dataset.inlineField === 'title') {
        e.preventDefault();
        const bEl = cardsLayer.querySelector(`[data-cid="${editingCardId}"] [data-inline-field="body"]`);
        if (bEl) {
          bEl.focus();
          if (bEl.tagName === 'TEXTAREA') bEl.setSelectionRange(bEl.value.length, bEl.value.length);
          else { const r = document.createRange(); r.selectNodeContents(bEl); r.collapse(false); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
        }
      }
      else if (e.key === 'Tab') {
        if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.dataset.inlineField === 'body')) return;
        e.preventDefault();
        const bEl = cardsLayer.querySelector(`[data-cid="${editingCardId}"] [data-inline-field="body"]`);
        if (bEl) { bEl.focus(); if (bEl.tagName === 'TEXTAREA') bEl.setSelectionRange(bEl.value.length, bEl.value.length); }
      }
    });

    /* ==================== POINTER INTERACTIONS (INCLUDES GANTT BAR DRAG!) ==================== */
    let activeOp = null, lastTap = { time: 0, x: 0, y: 0, target: null };

    viewport.addEventListener('contextmenu', (e) => { if (e.target.closest('#viewport') && !editingCardId && !['INPUT','TEXTAREA'].includes(document.activeElement.tagName)) e.preventDefault(); });
    viewport.addEventListener('dragstart', (e) => { if (!editingCardId) e.preventDefault(); });
    function safeCapture(id) { try { viewport.setPointerCapture(id); } catch {} }

    viewport.addEventListener('pointerdown', (e) => {
      // 0. Hand tool, Spacebar temporary pan, Middle-click drag, or Right-click drag ALWAYS pan anywhere!
      if (tool === 'hand' || spacePanning || e.button === 1 || e.button === 2) {
        e.preventDefault();
        closeBadgePopover(); closeSlashMenu();
        if (editingCardId) commitInlineEdit();
        if (document.activeElement && ['INPUT','TEXTAREA','SELECT','BUTTON'].includes(document.activeElement.tagName)) document.activeElement.blur();
        activeOp = { type: 'pan', startX: e.clientX, startY: e.clientY, origX: view.x, origY: view.y };
        viewport.classList.add('panning'); safeCapture(e.pointerId); return;
      }
      if (isScrollbarGutterClick(e)) return;
      if (e.target.closest('button') || e.target.closest('input') || e.target.closest('select') || e.target.closest('.pill') || e.target.closest('[data-badge-pick]') || e.target.closest('.tbl-cell') || e.target.closest('[data-md-chk]') || e.target.closest('a.md-link') || e.target.closest('.c-jump-toggle') || e.target.closest('.c-jump-row')) return;
      closeBadgePopover(); closeSlashMenu();
      if (editingCardId && (e.target.closest(`[data-cid="${editingCardId}"] .editable-active`) || e.target.closest(`[data-cid="${editingCardId}"] .md-mini-bar`))) return;
      if (editingCardId) commitInlineEdit();
      if (document.activeElement && ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)) document.activeElement.blur();

      // 0b. Multi-selection bounding box / grip handle drag (drag ANYWHERE inside selection box or top pill!)
      if (e.target.closest('[data-group-drag]') && (selectedCardIds.size + selectedFrameIds.size) >= 2 && tool === 'select') {
        const dragList = Array.from(selectedCardIds).map(id => { const item = state.cards.find(x => x.id === id); return (item && !item.locked) ? { card: item, el: cardsLayer.querySelector(`[data-cid="${id}"]`), origX: item.x, origY: item.y } : null; }).filter(Boolean);
        const dragFrames = Array.from(selectedFrameIds).map(id => { const f = state.frames.find(x => x.id === id); return (f && !f.locked) ? { frame: f, el: framesLayer.querySelector(`[data-fid="${id}"]`), origX: f.x, origY: f.y } : null; }).filter(Boolean);
        if (!dragList.length && !dragFrames.length) { toast('所选元素均已锁定，请先解锁'); return; }
        const primary = dragList[0] ? dragList[0].card : null;
        const bOrigX = parseFloat(selectionBounds.style.left) || 0, bOrigY = parseFloat(selectionBounds.style.top) || 0;
        activeOp = { type: 'card', card: primary, el: dragList[0] ? dragList[0].el : null, dragList, dragFrames, boundsOrig: { x: bOrigX, y: bOrigY }, startX: e.clientX, startY: e.clientY, origX: primary ? primary.x : 0, origY: primary ? primary.y : 0, moved: false };
        safeCapture(e.pointerId); return;
      }

      // 1. Gantt bar left/right resize or move!
      const gl = e.target.closest('[data-gbar-left]');
      const gr = e.target.closest('[data-gbar-right]');
      const gm = e.target.closest('[data-gbar-move]');
      if ((gl || gr || gm) && tool === 'select') {
        const key = (gl || gr || gm).dataset[gl ? 'gbarLeft' : gr ? 'gbarRight' : 'gbarMove'];
        const [gid, tid] = key.split('|');
        const gCard = state.cards.find(x => x.id === gid);
        const task = gCard && gCard.tasks && gCard.tasks.find(t => t.id === tid);
        const trackEl = e.target.closest('.g-track');
        const rowsEl = e.target.closest('[data-gantt-rows]');
        if (!gCard || !task || !trackEl || !rowsEl) return;
        const totalDays = Number(rowsEl.dataset.totalDays) || 30;
        const pxPerDay = (trackEl.offsetWidth || 400) / totalDays;
        activeOp = {
          type: gl ? 'gbar-l' : gr ? 'gbar-r' : 'gbar-m',
          gCard, task, startX: e.clientX, pxPerDay,
          origStart: task.start, origEnd: task.end, moved: false
        };
        viewport.setPointerCapture(e.pointerId);
        return;
      }

      // 2. Card / Gantt / Image width resize
      const cr = e.target.closest('[data-cresize]');
      if (cr && tool !== 'hand') {
        const c = state.cards.find(x => x.id === cr.dataset.cresize); if (!c) return;
        if (c.locked) { toast('该元素已锁定，请先点击锁定图标解锁'); return; }
        activeOp = { type: 'cresize', card: c, startX: e.clientX, origW: c.w || (c.kind === 'gantt' ? 760 : c.kind === 'timeline' ? (c.tlLayout === 'vertical' ? 480 : 860) : c.kind === 'todo' ? 460 : c.kind === 'image' ? 320 : 270), moved: false };
        safeCapture(e.pointerId); return;
      }

      // 3. Frame 8-direction resize (4 corners + 4 edges)
      const fr = e.target.closest('[data-fresize]');
      if (fr && tool !== 'hand' && tool !== 'marquee') {
        const f = state.frames.find(x => x.id === fr.dataset.fresize); if (!f) return;
        if (f.locked) { toast('该分区已锁定，点击分区标签上的锁定图标解锁'); return; }
        setSingleFrameSelection(f.id); renderFrames(); renderCards();
        activeOp = { type: 'fresize', frame: f, dir: fr.dataset.fdir || 'se', startX: e.clientX, startY: e.clientY, origX: f.x, origY: f.y, origW: f.w, origH: f.h, moved: false };
        safeCapture(e.pointerId); return;
      }

      // 3b. Frame drag (floating top tab or inside header; "仅移框" or Shift moves frame alone)
      const fOnly = e.target.closest('[data-fdrag-only]');
      const fhd = fOnly || e.target.closest('[data-fdrag]');
      if (fhd && tool === 'select') {
        const fid = fOnly ? fOnly.dataset.fdragOnly : fhd.dataset.fdrag;
        const f = state.frames.find(x => x.id === fid); if (!f) return;
        if (f.locked) { setSingleFrameSelection(f.id); renderFrames(); renderCards(); toast('该分区已锁定，点击标签栏锁定图标解锁后可移动'); return; }
        const wasFrameInMulti = !fOnly && (selectedCardIds.size + selectedFrameIds.size) > 1 && selectedFrameIds.has(fid);
        if (wasFrameInMulti) {
          const dragList = Array.from(selectedCardIds).map(id => { const item = state.cards.find(x => x.id === id); return (item && !item.locked) ? { card: item, el: cardsLayer.querySelector(`[data-cid="${id}"]`), origX: item.x, origY: item.y } : null; }).filter(Boolean);
          const dragFrames = Array.from(selectedFrameIds).map(id => { const frIt = state.frames.find(x => x.id === id); return (frIt && !frIt.locked) ? { frame: frIt, el: framesLayer.querySelector(`[data-fid="${id}"]`), origX: frIt.x, origY: frIt.y } : null; }).filter(Boolean);
          const primary = dragList[0] ? dragList[0].card : null;
          const bOrigX = parseFloat(selectionBounds.style.left) || 0, bOrigY = parseFloat(selectionBounds.style.top) || 0;
          activeOp = { type: 'card', card: primary, el: dragList[0] ? dragList[0].el : null, dragList, dragFrames, boundsOrig: { x: bOrigX, y: bOrigY }, removeFrameFromMultiOnClick: fid, startX: e.clientX, startY: e.clientY, origX: primary ? primary.x : 0, origY: primary ? primary.y : 0, moved: false };
          safeCapture(e.pointerId); return;
        }
        setSingleFrameSelection(f.id); renderFrames(); renderCards();
        const frameOnly = !!fOnly || e.shiftKey || e.altKey;
        const innerCards = frameOnly ? [] : getVisibleCards().filter(c => c.frameId === f.id && !c.locked).map(c => ({ card: c, origX: c.x, origY: c.y }));
        activeOp = { type: 'frame', frame: f, frameOnly, innerCards, startX: e.clientX, startY: e.clientY, origX: f.x, origY: f.y, moved: false };
        safeCapture(e.pointerId); return;
      }

      // 4. Gantt / Table / Timeline / Todo card click/drag (supports click-to-deselect single item when multi-selected!)
      const specialEl = e.target.closest('.wb-card.kind-gantt, .wb-card.kind-table, .wb-card.kind-timeline, .wb-card.kind-todo');
      if (specialEl && tool !== 'hand' && tool !== 'marquee') {
        if (specialEl.classList.contains('kind-todo') && e.target.closest('.td-main, .td-chk, .td-prio, .td-mod-tab, .td-tab, .td-due-add, .td-src-link, .td-ops, .td-quick-add, button, input, select')) {
          return;
        }
        const cid = specialEl.dataset.cid;
        if (tool === 'connect') { handleConnectClick(cid); return; }
        const c = state.cards.find(x => x.id === cid); if (!c) return;
        if (e.shiftKey) {
          if (selectedCardIds.has(cid)) selectedCardIds.delete(cid); else selectedCardIds.add(cid);
          selectedCardId = selectedCardIds.size ? Array.from(selectedCardIds)[selectedCardIds.size - 1] : null;
          renderFrames(); renderCards(); updateMultiBar(); requestAnimationFrame(() => { renderConnections(); renderSelectionBounds(); }); return;
        }
        const wasInMulti = (selectedCardIds.size + selectedFrameIds.size) > 1 && selectedCardIds.has(cid);
        const onMoveHandle = !!(e.target.closest('[data-gantt-move]') || e.target.closest('[data-table-move]') || e.target.closest('[data-timeline-move]') || e.target.closest('[data-todo-move]'));
        if (wasInMulti && !onMoveHandle) { toggleRemoveFromMultiSelection('card', cid); return; }
        if (!wasInMulti) setSingleCardSelection(cid);
        renderFrames(); renderCards();
        if (onMoveHandle) {
          if (c.locked && !wasInMulti) { toast('该组件已锁定，点右上角锁定图标解锁后可移动'); return; }
          const dragList = Array.from(selectedCardIds).map(id => { const item = state.cards.find(x => x.id === id); return (item && !item.locked) ? { card: item, el: cardsLayer.querySelector(`[data-cid="${id}"]`), origX: item.x, origY: item.y } : null; }).filter(Boolean);
          const dragFrames = Array.from(selectedFrameIds).map(id => { const f = state.frames.find(x => x.id === id); return (f && !f.locked) ? { frame: f, el: framesLayer.querySelector(`[data-fid="${id}"]`), origX: f.x, origY: f.y } : null; }).filter(Boolean);
          if (!dragList.length && !dragFrames.length) return;
          activeOp = { type: 'card', card: c, el: cardsLayer.querySelector(`[data-cid="${cid}"]`), dragList, dragFrames, boundsOrig: wasInMulti ? { x: parseFloat(selectionBounds.style.left) || 0, y: parseFloat(selectionBounds.style.top) || 0 } : null, removeFromMultiOnClick: wasInMulti, startX: e.clientX, startY: e.clientY, origX: c.x, origY: c.y, moved: false };
          safeCapture(e.pointerId);
        }
        return;
      }

      // 5. Normal Card / Mind Map / Image click, Shift-multi-select, inline edit, or batch drag
      const cardEl = e.target.closest('.wb-card');
      if (cardEl && tool !== 'hand' && tool !== 'marquee') {
        const cid = cardEl.dataset.cid;
        if (tool === 'connect') { handleConnectClick(cid); return; }
        const c = state.cards.find(x => x.id === cid); if (!c) return;
        if (e.shiftKey) {
          if (selectedCardIds.has(cid)) selectedCardIds.delete(cid); else selectedCardIds.add(cid);
          selectedCardId = selectedCardIds.size ? Array.from(selectedCardIds)[selectedCardIds.size - 1] : null;
          renderFrames(); renderCards(); updateMultiBar(); requestAnimationFrame(() => { renderConnections(); renderSelectionBounds(); }); return;
        }
        const wasInMulti = (selectedCardIds.size + selectedFrameIds.size) > 1 && selectedCardIds.has(cid);
        const fieldEl = e.target.closest('[data-inline-field]'), clickedField = fieldEl ? fieldEl.dataset.inlineField : 'title';
        const wasSingleSel = selectedCardId === cid && selectedCardIds.size <= 1 && !wasInMulti, now = Date.now();
        if (!wasInMulti && lastTap.target === cid && now - lastTap.time < 320) { lastTap = { time: 0, target: null }; enterInlineEdit(cid, clickedField); return; }
        lastTap = wasInMulti ? { time: 0, target: null } : { time: now, target: cid, x: e.clientX, y: e.clientY };
        if (!wasInMulti) setSingleCardSelection(cid);
        else { selectedCardId = cid; updateMultiBar(); }
        renderFrames(); renderCards(); requestAnimationFrame(() => { renderConnections(); renderSelectionBounds(); });
        if (c.locked && !wasInMulti) { return; }
        const dragList = Array.from(selectedCardIds).map(id => { const item = state.cards.find(x => x.id === id); return (item && !item.locked) ? { card: item, el: cardsLayer.querySelector(`[data-cid="${id}"]`), origX: item.x, origY: item.y } : null; }).filter(Boolean);
        const dragFrames = Array.from(selectedFrameIds).map(id => { const f = state.frames.find(x => x.id === id); return (f && !f.locked) ? { frame: f, el: framesLayer.querySelector(`[data-fid="${id}"]`), origX: f.x, origY: f.y } : null; }).filter(Boolean);
        if (!dragList.length && !dragFrames.length) return;
        const bOrigX = parseFloat(selectionBounds.style.left) || 0, bOrigY = parseFloat(selectionBounds.style.top) || 0;
        activeOp = { type: 'card', card: c, el: cardsLayer.querySelector(`[data-cid="${cid}"]`), dragList, dragFrames, boundsOrig: wasInMulti ? { x: bOrigX, y: bOrigY } : null, removeFromMultiOnClick: wasInMulti, startX: e.clientX, startY: e.clientY, origX: c.x, origY: c.y, moved: false, enterEditOnClick: wasSingleSel && !!fieldEl, clickedField };
        safeCapture(e.pointerId); return;
      }

      // 6. Marquee box selection (Marquee tool OR Shift + drag blank canvas)
      if (e.target.closest('.edge-hit') || e.target.closest('.edge-label-bg')) return;
      if (tool === 'marquee' || e.shiftKey) {
        const additive = e.shiftKey && tool !== 'marquee';
        const baseCards = additive ? new Set(selectedCardIds) : new Set();
        const baseFrames = additive ? new Set(selectedFrameIds) : new Set();
        if (!additive) clearSelection(true);
        activeOp = { type: 'marquee', startX: e.clientX, startY: e.clientY, baseCards, baseFrames, moved: false };
        marqueeBox.style.left = e.clientX + 'px'; marqueeBox.style.top = e.clientY + 'px'; marqueeBox.style.width = '0px'; marqueeBox.style.height = '0px';
        marqueeBox.classList.remove('hidden');
        viewport.setPointerCapture(e.pointerId); return;
      }

      // 7. Blank canvas double-click or pan
      clearSelection(true);
      const now = Date.now();
      if (lastTap.target === 'blank' && now - lastTap.time < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 25) {
        lastTap = { time: 0, target: null }; const wp = screenToWorld(e.clientX, e.clientY); createCardAt(wp.x - 135, wp.y - 50, 'yellow', null, true); return;
      }
      lastTap = { time: now, target: 'blank', x: e.clientX, y: e.clientY };
      activeOp = { type: 'pan', startX: e.clientX, startY: e.clientY, origX: view.x, origY: view.y };
      viewport.classList.add('panning'); safeCapture(e.pointerId);
    });

    window.addEventListener('pointermove', (e) => {
      lastPointer.x = e.clientX; lastPointer.y = e.clientY;
      if (!activeOp) return;
      const dx = e.clientX - activeOp.startX, dy = e.clientY - activeOp.startY;
      if (activeOp.type === 'pan') {
        view.x = activeOp.origX + dx; view.y = activeOp.origY + dy; applyTransform();
      } else if (activeOp.type === 'gbar-m' || activeOp.type === 'gbar-l' || activeOp.type === 'gbar-r') {
        const deltaDays = Math.round((dx / view.scale) / Math.max(2, activeOp.pxPerDay));
        if (!activeOp.moved && Math.abs(deltaDays) >= 1) { activeOp.moved = true; pushUndo(); }
        if (activeOp.moved) {
          if (activeOp.type === 'gbar-m') {
            activeOp.task.start = addDays(activeOp.origStart, deltaDays);
            activeOp.task.end = addDays(activeOp.origEnd, deltaDays);
          } else if (activeOp.type === 'gbar-l') {
            const ns = addDays(activeOp.origStart, deltaDays);
            if (parseDate(ns) <= parseDate(activeOp.origEnd)) activeOp.task.start = ns;
          } else {
            const ne = addDays(activeOp.origEnd, deltaDays);
            if (parseDate(ne) >= parseDate(activeOp.origStart)) activeOp.task.end = ne;
          }
          renderCards();
        }
      } else if (activeOp.type === 'marquee') {
        activeOp.moved = true;
        const sx1 = Math.min(activeOp.startX, e.clientX), sy1 = Math.min(activeOp.startY, e.clientY);
        const sx2 = Math.max(activeOp.startX, e.clientX), sy2 = Math.max(activeOp.startY, e.clientY);
        marqueeBox.style.left = sx1 + 'px'; marqueeBox.style.top = sy1 + 'px';
        marqueeBox.style.width = (sx2 - sx1) + 'px'; marqueeBox.style.height = (sy2 - sy1) + 'px';
        const p1 = screenToWorld(sx1, sy1), p2 = screenToWorld(sx2, sy2);
        const nextCards = new Set(activeOp.baseCards), nextFrames = new Set(activeOp.baseFrames);
        getVisibleCards().forEach(c => {
          if (c.locked) return;
          const b = getBox(c);
          if (b.x < p2.x && b.x + b.w > p1.x && b.y < p2.y && b.y + b.h > p1.y) nextCards.add(c.id);
        });
        state.frames.forEach(f => {
          if (f.locked) return;
          if (f.x >= p1.x && f.x + f.w <= p2.x && f.y >= p1.y && f.y + f.h <= p2.y) nextFrames.add(f.id);
        });
        selectedCardIds = nextCards; selectedFrameIds = nextFrames;
        cardsLayer.querySelectorAll('.wb-card').forEach(el => el.classList.toggle('selected', selectedCardIds.has(el.dataset.cid)));
        framesLayer.querySelectorAll('.wb-frame').forEach(el => el.classList.toggle('frame-selected', selectedFrameIds.has(el.dataset.fid)));
      } else if (activeOp.type === 'card') {
        if (!activeOp.moved && Math.hypot(dx, dy) > 5) {
          activeOp.moved = true; pushUndo();
          (activeOp.dragList || [{ el: activeOp.el }]).forEach(it => { if (it.el) it.el.classList.add('dragging'); });
        }
        if (activeOp.moved) {
          let wdx = Math.round((dx / view.scale) / 2) * 2, wdy = Math.round((dy / view.scale) / 2) * 2;
          const list = activeOp.dragList || [{ card: activeOp.card, el: activeOp.el, origX: activeOp.origX, origY: activeOp.origY }];
          if (list.length === 1 && !(activeOp.dragFrames && activeOp.dragFrames.length) && list[0].card && !e.altKey && typeof computeSmartSnap === 'function') {
            const snapped = computeSmartSnap(list[0].card, list[0].origX + wdx, list[0].origY + wdy);
            wdx = snapped.x - list[0].origX;
            wdy = snapped.y - list[0].origY;
          } else if (typeof clearSmartGuides === 'function') {
            clearSmartGuides();
          }
          list.forEach(it => {
            it.card.x = it.origX + wdx; it.card.y = it.origY + wdy;
            if (it.el) { it.el.style.left = it.card.x + 'px'; it.el.style.top = it.card.y + 'px'; }
          });
          (activeOp.dragFrames || []).forEach(it => {
            it.frame.x = it.origX + wdx; it.frame.y = it.origY + wdy;
            if (it.el) { it.el.style.left = it.frame.x + 'px'; it.el.style.top = it.frame.y + 'px'; }
          });
          if (activeOp.boundsOrig && selectionBounds) {
            selectionBounds.style.left = (activeOp.boundsOrig.x + wdx) + 'px';
            selectionBounds.style.top = (activeOp.boundsOrig.y + wdy) + 'px';
          }
          const hoverFrame = activeOp.card ? findFrameForCard(activeOp.card) : null;
          setDropTargetFrame(hoverFrame ? hoverFrame.id : null);
          renderConnections();
        }
      } else if (activeOp.type === 'cresize') {
        if (!activeOp.moved && Math.abs(dx) > 2) { activeOp.moved = true; pushUndo(); }
        if (activeOp.moved) {
          const minW = activeOp.card.kind === 'gantt' ? 540 : (activeOp.card.kind === 'timeline' ? 360 : (activeOp.card.kind === 'todo' ? 340 : (activeOp.card.kind === 'table' ? 320 : 180)));
          const maxW = activeOp.card.kind === 'timeline' ? 1800 : ((activeOp.card.kind === 'gantt' || activeOp.card.kind === 'table') ? 1400 : ((activeOp.card.kind === 'text' || activeOp.card.kind === 'note' || activeOp.card.kind === 'todo') ? 960 : (activeOp.card.kind === 'image' ? 880 : 540)));
          activeOp.card.w = Math.max(minW, Math.min(maxW, Math.round(activeOp.origW + dx / view.scale)));
          const el = cardsLayer.querySelector(`[data-cid="${activeOp.card.id}"]`);
          if (el) el.style.width = activeOp.card.w + 'px';
          renderConnections();
        }
      } else if (activeOp.type === 'frame') {
        if (!activeOp.moved && Math.hypot(dx, dy) > 5) { activeOp.moved = true; pushUndo(); }
        if (activeOp.moved) {
          const wdx = Math.round((dx / view.scale) / 6) * 6, wdy = Math.round((dy / view.scale) / 6) * 6;
          activeOp.frame.x = activeOp.origX + wdx; activeOp.frame.y = activeOp.origY + wdy;
          const fel = framesLayer.querySelector(`[data-fid="${activeOp.frame.id}"]`); if (fel) { fel.style.left = activeOp.frame.x + 'px'; fel.style.top = activeOp.frame.y + 'px'; }
          activeOp.innerCards.forEach(item => { item.card.x = item.origX + wdx; item.card.y = item.origY + wdy; const cel = cardsLayer.querySelector(`[data-cid="${item.card.id}"]`); if (cel) { cel.style.left = item.card.x + 'px'; cel.style.top = item.card.y + 'px'; } });
          renderConnections();
        }
      } else if (activeOp.type === 'fresize') {
        if (!activeOp.moved && Math.hypot(dx, dy) > 2) { activeOp.moved = true; pushUndo(); }
        if (activeOp.moved) {
          const wdx = Math.round(dx / view.scale), wdy = Math.round(dy / view.scale);
          const dir = activeOp.dir || 'se';
          let nx = activeOp.origX, ny = activeOp.origY, nw = activeOp.origW, nh = activeOp.origH;
          if (dir.includes('e')) nw = Math.max(260, activeOp.origW + wdx);
          if (dir.includes('s')) nh = Math.max(180, activeOp.origH + wdy);
          if (dir.includes('w')) { nw = Math.max(260, activeOp.origW - wdx); nx = activeOp.origX + (activeOp.origW - nw); }
          if (dir.includes('n')) { nh = Math.max(180, activeOp.origH - wdy); ny = activeOp.origY + (activeOp.origH - nh); }
          activeOp.frame.x = nx; activeOp.frame.y = ny; activeOp.frame.w = nw; activeOp.frame.h = nh;
          const fel = framesLayer.querySelector(`[data-fid="${activeOp.frame.id}"]`);
          if (fel) { fel.style.left = nx + 'px'; fel.style.top = ny + 'px'; fel.style.width = nw + 'px'; fel.style.height = nh + 'px'; }
        }
      }
    });

    window.addEventListener('pointerup', () => {
      if (typeof clearSmartGuides === 'function') clearSmartGuides();
      if (!activeOp) return;
      const op = activeOp; activeOp = null;
      setDropTargetFrame(null);
      if (op.type === 'pan') viewport.classList.remove('panning');
      else if (op.type === 'marquee') {
        marqueeBox.classList.add('hidden');
        selectedCardId = selectedCardIds.size ? Array.from(selectedCardIds)[0] : null;
        selectedFrameId = (!selectedCardIds.size && selectedFrameIds.size) ? Array.from(selectedFrameIds)[0] : null;
        const total = selectedCardIds.size + selectedFrameIds.size;
        if (tool === 'marquee') setTool('select');
        renderFrames(); renderCards(); updateMultiBar(); requestAnimationFrame(renderConnections);
        if (total > 0) toast(`已框选 ${total} 项（拖任意项整体移动 · 单击某项可单独取消选中）`);
      } else if (op.type === 'card') {
        const list = op.dragList || [{ card: op.card, el: op.el }];
        list.forEach(it => { if (it.el) it.el.classList.remove('dragging'); });
        if (op.moved) {
          lastTap = { time: 0, target: null };
          let changedAny = false, lastTarget = null, lastRemovedFrom = null;
          list.forEach(it => {
            if (!it.card) return;
            const oldFid = it.card.frameId || null;
            const targetF = findFrameForCard(it.card);
            const newFid = targetF ? targetF.id : null;
            it.card.frameId = newFid;
            if (newFid !== oldFid) {
              changedAny = true;
              if (targetF) lastTarget = targetF;
              else if (oldFid) lastRemovedFrom = state.frames.find(x => x.id === oldFid);
            }
          });
          persistOnly();
          renderSelectionBounds();
          if (changedAny) {
            renderFrames(); renderCards(); requestAnimationFrame(() => { renderConnections(); renderSelectionBounds(); });
            if (list.length > 1) {
              if (lastTarget) toast(`已将 ${list.length} 项归入分区「${lastTarget.title}」`);
              else if (lastRemovedFrom) toast(`已将 ${list.length} 项移出分区「${lastRemovedFrom.title}」`);
            } else {
              if (lastTarget) toast(`已自动归入分区「${lastTarget.title}」`);
              else if (lastRemovedFrom) toast(`已移出分区「${lastRemovedFrom.title}」`);
            }
          }
        } else if (op.removeFrameFromMultiOnClick) {
          toggleRemoveFromMultiSelection('frame', op.removeFrameFromMultiOnClick);
        } else if (op.removeFromMultiOnClick && op.card) {
          toggleRemoveFromMultiSelection('card', op.card.id);
        } else if (op.enterEditOnClick && op.card) enterInlineEdit(op.card.id, op.clickedField);
      } else if ((op.type === 'fresize' && op.moved) || (op.type === 'frame' && op.frameOnly && op.moved)) {
        lastTap = { time: 0, target: null };
        const res = syncCardsForFrameGeometry(op.frame);
        persistOnly(); renderFrames(); renderCards(); requestAnimationFrame(renderConnections);
        if (res.added > 0 && res.removed > 0) toast(`分区「${op.frame.title}」已归入 ${res.added} 项、移出 ${res.removed} 项`);
        else if (res.added > 0) toast(`分区「${op.frame.title}」已自动归入 ${res.added} 项`);
        else if (res.removed > 0) toast(`已从分区「${op.frame.title}」移出 ${res.removed} 项`);
      } else if (op.type.startsWith('gbar-')) {
        if (op.moved) { persistOnly(); renderAll(); }
      } else if (op.moved) persistOnly();
    });

    function resetPointerState() {
      if (!activeOp && !spacePanning) return;
      activeOp = null; spacePanning = false; setDropTargetFrame(null);
      viewport.classList.remove('panning');
      if (tool !== 'hand') viewport.classList.remove('mode-hand');
      marqueeBox.classList.add('hidden');
    }
    window.addEventListener('pointercancel', resetPointerState);
    window.addEventListener('blur', resetPointerState);

    function findScrollableCardChild(target, dx, dy) {
      let el = target instanceof Element ? target : (target && target.parentElement);
      const wantY = Math.abs(dy) >= Math.abs(dx);
      while (el && el !== world && el !== viewport && el !== document.body) {
        const st = getComputedStyle(el);
        const canY = (st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
        const canX = (st.overflowX === 'auto' || st.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1;
        if (canY && (wantY || !canX)) return { el, axis: 'y' };
        if (canX && (!wantY || !canY)) return { el, axis: 'x' };
        el = el.parentElement;
      }
      return null;
    }
    function isScrollbarGutterClick(e) {
      let el = e.target instanceof Element ? e.target : null;
      while (el && el !== world && el !== viewport && el !== document.body) {
        const st = getComputedStyle(el);
        const canY = (st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
        const canX = (st.overflowX === 'auto' || st.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1;
        if (canY || canX) {
          const r = el.getBoundingClientRect();
          const sc = view.scale || 1;
          if (canY && e.clientX >= r.left + el.clientWidth * sc - 14 && e.clientX <= r.right + 2) return true;
          if (canX && e.clientY >= r.top + el.clientHeight * sc - 14 && e.clientY <= r.bottom + 2) return true;
        }
        el = el.parentElement;
      }
      return false;
    }

    viewport.addEventListener('wheel', (e) => {
      // Allow native scrolling inside scrollable card areas (todo lists, timelines, tables, textareas)
      if (!e.ctrlKey && !e.metaKey) {
        const sc = findScrollableCardChild(e.target, e.deltaX, e.deltaY);
        if (sc) {
          const el = sc.el;
          if (sc.axis === 'y') {
            const atTop = el.scrollTop <= 0 && e.deltaY < 0;
            const atBot = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
            if (atTop || atBot) e.preventDefault();
            return;
          } else {
            const dx = e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
            const atLeft = el.scrollLeft <= 0 && dx < 0;
            const atRight = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && dx > 0;
            if (atLeft || atRight) e.preventDefault();
            return;
          }
        }
      }
      e.preventDefault();
      // Mac trackpad two-finger scroll ALWAYS pans smoothly; pinch (ctrlKey), Cmd+wheel, or discrete 120px mouse wheel zooms
      const isPinchOrMouseWheel = e.ctrlKey || e.metaKey || e.deltaMode === 1 || (e.deltaX === 0 && e.deltaY !== 0 && Math.abs(e.deltaY) % 120 === 0);
      if (isPinchOrMouseWheel) {
        const factor = e.ctrlKey ? Math.exp(-e.deltaY * 0.01) : (e.deltaY < 0 ? 1.09 : 0.91);
        zoomAt(view.scale * factor, e.clientX, e.clientY);
      } else {
        view.x -= e.deltaX; view.y -= e.deltaY; applyTransform();
      }
    }, { passive: false });

    function zoomAt(ns, cx, cy) { const s = Math.max(0.08, Math.min(2.5, ns)), r = s / view.scale; view.x = cx - (cx - view.x) * r; view.y = cy - (cy - view.y) * r; view.scale = s; applyTransform(); }
    window.zoomStep = d => zoomAt(view.scale * (d > 0 ? 1.18 : 0.84), window.innerWidth / 2, window.innerHeight / 2);
    window.resetZoom = () => zoomAt(1.0, window.innerWidth / 2, window.innerHeight / 2);

    window.fitView = function() {
      const vis = getVisibleCards();
      const boxes = [
        ...state.frames.map(f => ({ x1: f.x, y1: f.y, x2: f.x + f.w, y2: f.y + f.h })),
        ...vis.map(c => ({ x1: c.x, y1: c.y, x2: c.x + (c.w || 270), y2: c.y + (c.kind === 'gantt' ? 340 : c.kind === 'image' ? 240 : 140) }))
      ];
      if (!boxes.length) return;
      const minX = Math.min(...boxes.map(b => b.x1)) - 45, minY = Math.min(...boxes.map(b => b.y1)) - 45;
      const maxX = Math.max(...boxes.map(b => b.x2)) + 45, maxY = Math.max(...boxes.map(b => b.y2)) + 75;
      const bw = Math.max(300, maxX - minX), bh = Math.max(300, maxY - minY);
      const s = Math.max(0.08, Math.min(1.0, Math.min((window.innerWidth - 40) / bw, (window.innerHeight - 130) / bh)));
      view.scale = s; view.x = (window.innerWidth - bw * s) / 2 - minX * s; view.y = (window.innerHeight - bh * s) / 2 - minY * s + 16; applyTransform();
    };

    /* ==================== CREATE ELEMENTS ==================== */
    function createCardAt(wx, wy, color = null, parentId = null, inlineEdit = true, role = undefined, explicitFrameId = undefined) {
      saveState();
      const st = 'idea';
      const resolvedColor = role === 'root' ? (color || '#2563EB') : getStatusDefaultColor(st);
      const card = { id: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), kind: 'card', role, parentId, frameId: explicitFrameId ?? null, collapsed: false, x: Math.round(wx), y: Math.round(wy), w: 265, color: resolvedColor, status: st, owner: '', title: role === 'root' ? '新思维导图主题' : '新想法卡片', body: '' };
      if (explicitFrameId === undefined) { const f = findFrameForCard(card); card.frameId = f ? f.id : null; }
      state.cards.push(card); persistOnly(); renderAll();
      if (inlineEdit) enterInlineEdit(card.id, 'title');
    }
    window.addFreeCardAtCenter = () => { const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2); createCardAt(wp.x - 135, wp.y - 50, 'yellow', null, true); };
    window.addNoteBoxAtCenter = (wx = null, wy = null) => {
      const wp = (wx !== null && wy !== null) ? { x: wx, y: wy } : screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
      saveState();
      const item = {
        id: 'note-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
        kind: 'note', fontSize: 'md', noteBg: 'transparent', parentId: null, frameId: null, collapsed: false,
        x: Math.round(wp.x - 180), y: Math.round(wp.y - 60), w: 360, color: '#0F172A', status: 'idea', owner: '',
        title: '说明标题',
        body: '## 说明标题\n- **支持加粗**、==高亮== 与 `代码`\n- [ ] 支持直接点击勾选待办'
      };
      const tf = findFrameForCard(item); if (tf) item.frameId = tf.id;
      state.cards.push(item); setSingleCardSelection(item.id); persistOnly(); renderAll(); enterInlineEdit(item.id, 'body');
      toast('已添加纯 Markdown 文本框（Cmd/Ctrl+Enter 或点空白立即渲染）');
    };
    window.stepNoteSize = (cid, delta) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'note') return;
      const cur = NOTE_SIZE_ORDER.indexOf(c.fontSize || 'md');
      saveState(); c.fontSize = NOTE_SIZE_ORDER[Math.max(0, Math.min(NOTE_SIZE_ORDER.length - 1, (cur < 0 ? 1 : cur) + delta))]; persistOnly(); renderAll();
    };
    window.toggleNoteBg = cid => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'note') return;
      saveState(); c.noteBg = (c.noteBg || 'transparent') === 'transparent' ? 'soft' : 'transparent'; persistOnly(); renderAll();
    };
    window.pickNoteSize = sz => { modalNoteSize = sz; document.querySelectorAll('#nmSizeGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.nsize === sz)); };
    window.pickNoteBg = bg => { modalNoteBg = bg; document.querySelectorAll('#nmBgGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.nbg === bg)); };
    window.openNoteModal = cid => {
      commitInlineEdit(); const c = state.cards.find(x => x.id === cid); if (!c) return;
      document.getElementById('nmId').value = c.id;
      document.getElementById('nmBody').value = c.body || '';
      pickNoteSize(c.fontSize || 'md');
      pickNoteBg(c.noteBg || 'transparent');
      const fsel = document.getElementById('nmFrame');
      fsel.innerHTML = ['<option value="">（不属于任何分区）</option>'].concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join('');
      fsel.value = c.frameId || '';
      pickerValues.note = normalizeHex(c.color || '#0F172A', '#0F172A');
      renderColorPicker('note', 'cp-note', false);
      document.getElementById('noteModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('nmBody').focus(), 30);
    };
    window.closeNoteModal = () => document.getElementById('noteModal').classList.add('hidden');
    window.submitNoteModal = e => {
      e.preventDefault(); const c = state.cards.find(x => x.id === document.getElementById('nmId').value); if (!c) return;
      saveState();
      c.body = document.getElementById('nmBody').value.trim();
      const firstLine = (c.body.split('\n').find(l => l.trim()) || '纯文本').replace(/^#+\s*/, '').replace(/[*`>]/g, '').trim().slice(0, 40);
      c.title = firstLine || '纯文本';
      c.fontSize = modalNoteSize; c.noteBg = modalNoteBg;
      c.color = normalizeHex(pickerValues.note, '#0F172A');
      const oldF = c.frameId || null, newF = document.getElementById('nmFrame').value || null; c.frameId = newF;
      if (newF && newF !== oldF) { const tf = state.frames.find(x => x.id === newF); if (tf) { const b = getBox(c); if (b.cx < tf.x || b.cx > tf.x + tf.w || b.cy < tf.y || b.cy > tf.y + tf.h) { c.x = Math.round(tf.x + 26); c.y = Math.round(tf.y + 76); } } }
      persistOnly(); closeNoteModal(); renderAll(); toast('纯文本框已更新');
    };
    window.deleteModalNote = () => { const id = document.getElementById('nmId').value; saveState(); state.cards = state.cards.filter(x => x.id !== id); state.edges = state.edges.filter(e => e.from !== id && e.to !== id); clearSelection(false); persistOnly(); closeNoteModal(); renderAll(); toast('已删除纯文本框'); };
    window.duplicateModalNote = () => { const id = document.getElementById('nmId').value; closeNoteModal(); duplicateCard(id); };

    window.addTextMarkerAtCenter = () => {
      const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
      saveState();
      const item = { id: 'txt-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), kind: 'text', textStyle: 'banner', fontSize: 'lg', textAlign: 'left', badge: '01', parentId: null, frameId: null, collapsed: false, x: Math.round(wp.x - 230), y: Math.round(wp.y - 45), w: 480, color: '#2563EB', status: 'idea', owner: '', title: '新模块大标题', body: '' };
      const tf = findFrameForCard(item); if (tf) item.frameId = tf.id;
      state.cards.push(item); persistOnly(); renderAll(); enterInlineEdit(item.id, 'title');
      toast('已添加高对比标识（悬停可一键切「横幅 / 大标题 / 提示条 / 纯文」及 A+/A− 调字号）');
    };
    window.quickSetTextStyle = (cid, styleMode) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'text') return;
      saveState(); c.textStyle = styleMode;
      if ((styleMode === 'callout' || styleMode === 'banner') && !c.badge) c.badge = styleMode === 'callout' ? 'TIP' : 'NOTE';
      persistOnly(); renderAll();
    };
    window.stepTextSize = (cid, delta) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'text') return;
      const cur = TEXT_SIZE_ORDER.indexOf(c.fontSize || 'lg');
      const next = Math.max(0, Math.min(TEXT_SIZE_ORDER.length - 1, (cur < 0 ? 2 : cur) + delta));
      saveState(); c.fontSize = TEXT_SIZE_ORDER[next]; persistOnly(); renderAll();
    };
    window.addNewMindRoot = () => { const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2); createCardAt(wp.x - 125, wp.y - 50, 'blue', null, true, 'root'); toast('已创建新导图中心，按 Tab 或点右侧 + 生出分支'); };
    window.addFlowNodeAtCenter = (shape = 'step') => {
      const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
      saveState();
      const col = FLOW_SHAPE_DEFAULTS[shape] || '#2563EB';
      const titleMap = { start: '开始 / 结束', step: '流程步骤', decision: '条件判断？', exception: '异常处理' };
      const node = {
        id: 'fl-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
        kind: 'flow', flowShape: shape, parentId: null, frameId: null, collapsed: false,
        x: Math.round(wp.x - 110), y: Math.round(wp.y - 36), w: shape === 'decision' ? 236 : 220,
        color: col, status: 'idea', owner: '', title: titleMap[shape] || '流程步骤', body: ''
      };
      const tf = findFrameForCard(node); if (tf) node.frameId = tf.id;
      state.cards.push(node); setSingleCardSelection(node.id); persistOnly(); renderAll(); enterInlineEdit(node.id, 'title');
      toast('已添加流程图节点（悬停四边点 + 可一键延伸下一步并自动连实线箭头）');
    };
    window.quickSetFlowShape = (cid, shape) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'flow') return;
      saveState();
      const oldDef = FLOW_SHAPE_DEFAULTS[c.flowShape || 'step'];
      c.flowShape = shape;
      if (!c.color || normalizeHex(c.color) === oldDef) c.color = FLOW_SHAPE_DEFAULTS[shape];
      if (shape === 'decision' && (c.w || 220) < 230) c.w = 236;
      persistOnly(); renderAll();
    };
    window.addNextFlowNode = (fromId, dir) => {
      const src = state.cards.find(x => x.id === fromId); if (!src) return;
      saveState();
      const b = getBox(src), gapX = 92, gapY = 76;
      const isDec = src.flowShape === 'decision';
      const nextShape = (isDec && dir === 'b') ? 'exception' : 'step';
      const nw = 220, nh = 68;
      let nx = src.x, ny = src.y;
      if (dir === 'r') { nx = Math.round(b.x + b.w + gapX); ny = Math.round(b.cy - nh / 2); }
      else if (dir === 'l') { nx = Math.round(b.x - nw - gapX); ny = Math.round(b.cy - nh / 2); }
      else if (dir === 'b') { nx = Math.round(b.cx - nw / 2); ny = Math.round(b.y + b.h + gapY); }
      else { nx = Math.round(b.cx - nw / 2); ny = Math.round(b.y - nh - gapY); }
      const node = {
        id: 'fl-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
        kind: 'flow', flowShape: nextShape, parentId: null, frameId: src.frameId || null, collapsed: false,
        x: nx, y: ny, w: nw, color: FLOW_SHAPE_DEFAULTS[nextShape], status: 'idea', owner: src.owner || '',
        title: nextShape === 'exception' ? '异常处理' : '流程步骤', body: ''
      };
      const tf = findFrameForCard(node); if (tf) node.frameId = tf.id;
      state.cards.push(node);
      const edgeLabel = isDec ? (dir === 'r' ? '是' : (dir === 'b' ? '否' : '')) : '';
      const edgeColor = isDec ? (dir === 'r' ? '#059669' : (dir === 'b' ? '#DC2626' : '#2563EB')) : '#2563EB';
      state.edges.push({ id: 'e-' + Date.now() + '-' + Math.random().toString(36).slice(2,4), from: src.id, to: node.id, label: edgeLabel, style: 'solid', color: edgeColor });
      setSingleCardSelection(node.id); persistOnly(); renderAll(); enterInlineEdit(node.id, 'title');
    };
    window.pickFlowShape = sh => {
      modalFlowShape = sh;
      document.querySelectorAll('#flmShapeGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.fshape === sh));
    };
    window.openFlowModal = cid => {
      commitInlineEdit(); const c = state.cards.find(x => x.id === cid); if (!c) return;
      document.getElementById('flmId').value = c.id;
      document.getElementById('flmTitle').value = c.title || '';
      document.getElementById('flmBody').value = c.body || '';
      document.getElementById('flmRole').value = c.owner || '';
      pickFlowShape(c.flowShape || 'step');
      const fsel = document.getElementById('flmFrame');
      fsel.innerHTML = ['<option value="">（不属于任何分区）</option>'].concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join('');
      fsel.value = c.frameId || '';
      pickerValues.flow = normalizeHex(c.color || FLOW_SHAPE_DEFAULTS[c.flowShape || 'step'] || '#2563EB', '#2563EB');
      renderColorPicker('flow', 'cp-flow', false);
      document.getElementById('flowModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('flmTitle').focus(), 30);
    };
    window.closeFlowModal = () => document.getElementById('flowModal').classList.add('hidden');
    window.submitFlowModal = e => {
      e.preventDefault(); const c = state.cards.find(x => x.id === document.getElementById('flmId').value); if (!c) return;
      saveState();
      c.title = document.getElementById('flmTitle').value.trim() || '流程步骤';
      c.body = document.getElementById('flmBody').value.trim();
      c.owner = document.getElementById('flmRole').value.trim();
      c.flowShape = modalFlowShape;
      c.color = normalizeHex(pickerValues.flow, '#2563EB');
      const oldF = c.frameId || null, newF = document.getElementById('flmFrame').value || null; c.frameId = newF;
      if (newF && newF !== oldF) { const tf = state.frames.find(x => x.id === newF); if (tf) { const b = getBox(c); if (b.cx < tf.x || b.cx > tf.x + tf.w || b.cy < tf.y || b.cy > tf.y + tf.h) { c.x = Math.round(tf.x + 28); c.y = Math.round(tf.y + 78); } } }
      persistOnly(); closeFlowModal(); renderAll(); toast('流程节点已更新');
    };
    window.deleteModalFlow = () => { const id = document.getElementById('flmId').value; saveState(); state.cards = state.cards.filter(x => x.id !== id); state.edges = state.edges.filter(e => e.from !== id && e.to !== id); clearSelection(false); persistOnly(); closeFlowModal(); renderAll(); toast('已删除流程节点'); };
    window.duplicateModalFlow = () => { const id = document.getElementById('flmId').value; closeFlowModal(); duplicateCard(id); };

    window.addTableAtCenter = () => {
      const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
      saveState();
      const tbl = {
        id: 'tbl-' + Date.now() + '-' + Math.random().toString(36).slice(2,5),
        kind: 'table', parentId: null, frameId: null, collapsed: false,
        x: Math.round(wp.x - 290), y: Math.round(wp.y - 120), w: 580, color: '#1E293B',
        title: '新建规则对照表', body: '单击单元格直接打字 · Tab 跳下一格 · 点设置可从 Excel/飞书直接粘贴导入',
        cols: ['规则 / 环节', '具体方案 / 口径', '对接人', '状态'],
        rows: [
          ['示例 1', '双击或单击这里直接输入内容', '待定', '待确认'],
          ['示例 2', '', '待定', '推进中']
        ]
      };
      const tf = findFrameForCard(tbl); if (tf) tbl.frameId = tf.id;
      state.cards.push(tbl); setSingleCardSelection(tbl.id); persistOnly(); renderAll();
      toast('已新增表格卡片（单击任意单元格直接编辑）');
    };
    window.onTableCellFocus = cid => {
      if (selectedCardId !== cid) { setSingleCardSelection(cid); }
    };
    window.commitTableCell = (cid, ri, ci, el) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'table') return;
      const val = (el.innerText || '').replace(/\r\n/g, '\n').trim();
      if (ri === -1) {
        if ((c.cols[ci] || '') !== val) { pushUndo(); c.cols[ci] = val || ('列 ' + (ci + 1)); persistOnly(); requestAnimationFrame(renderConnections); }
      } else {
        if (!c.rows[ri]) c.rows[ri] = [];
        if ((c.rows[ri][ci] || '') !== val) { pushUndo(); c.rows[ri][ci] = val; persistOnly(); requestAnimationFrame(renderConnections); }
      }
    };
    window.handleTableCellKey = (e, cid, ri, ci) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'table') return;
      if (e.key === 'Escape') { e.preventDefault(); e.target.blur(); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        commitTableCell(cid, ri, ci, e.target);
        const colCount = c.cols.length, rowCount = c.rows.length;
        let nr = ri, nc = ci + (e.shiftKey ? -1 : 1);
        if (nc >= colCount) { nc = 0; nr++; }
        else if (nc < 0) { nc = colCount - 1; nr--; }
        if (nr >= rowCount) { addTableRow(cid, true); return; }
        if (nr < -1) return;
        const nextEl = cardsLayer.querySelector(`.tbl-cell[data-tbl-id="${cid}"][data-tbl-r="${nr}"][data-tbl-c="${nc}"]`);
        if (nextEl) nextEl.focus();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commitTableCell(cid, ri, ci, e.target);
        const nr = ri + 1;
        if (nr >= c.rows.length) { addTableRow(cid, true, ci); return; }
        const nextEl = cardsLayer.querySelector(`.tbl-cell[data-tbl-id="${cid}"][data-tbl-r="${nr}"][data-tbl-c="${ci}"]`);
        if (nextEl) nextEl.focus();
      }
    };
    window.addTableRow = (cid, focusNew = false, focusCol = 0) => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'table') return;
      saveState(); c.rows = c.rows || [];
      c.rows.push(new Array((c.cols || []).length || 2).fill(''));
      persistOnly(); renderAll();
      if (focusNew) {
        const ri = c.rows.length - 1;
        setTimeout(() => { const el = cardsLayer.querySelector(`.tbl-cell[data-tbl-id="${cid}"][data-tbl-r="${ri}"][data-tbl-c="${focusCol}"]`); if (el) el.focus(); }, 20);
      }
    };
    window.addTableCol = cid => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'table') return;
      saveState(); c.cols = c.cols || []; c.cols.push('列 ' + (c.cols.length + 1));
      (c.rows || []).forEach(r => r.push(''));
      c.w = Math.min(1200, Math.max(c.w || 580, c.cols.length * 145));
      persistOnly(); renderAll();
    };
    window.deleteTableRow = (cid, ri) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !c.rows || c.rows.length <= 1) return;
      saveState(); c.rows.splice(ri, 1); persistOnly(); renderAll();
    };
    window.deleteTableCol = (cid, ci) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !c.cols || c.cols.length <= 1) return;
      saveState(); c.cols.splice(ci, 1); (c.rows || []).forEach(r => r.splice(ci, 1)); persistOnly(); renderAll();
    };
    window.openTableModal = cid => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      document.getElementById('tbmId').value = c.id;
      document.getElementById('tbmTitle').value = c.title || '';
      document.getElementById('tbmSub').value = c.body || '';
      document.getElementById('tbmPaste').value = '';
      const fsel = document.getElementById('tbmFrame');
      fsel.innerHTML = ['<option value="">（不属于任何分区）</option>'].concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join('');
      fsel.value = c.frameId || '';
      pickerValues.table = normalizeHex(c.color || '#1E293B', '#1E293B');
      renderColorPicker('table', 'cp-table', false);
      document.getElementById('tableModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('tbmTitle').focus(), 30);
    };
    window.closeTableModal = () => document.getElementById('tableModal').classList.add('hidden');
    window.submitTableModal = e => {
      e.preventDefault(); const c = state.cards.find(x => x.id === document.getElementById('tbmId').value); if (!c) return;
      saveState(); c.title = document.getElementById('tbmTitle').value.trim() || '数据表'; c.body = document.getElementById('tbmSub').value.trim();
      c.color = normalizeHex(pickerValues.table, '#1E293B');
      const oldF = c.frameId || null, newF = document.getElementById('tbmFrame').value || null; c.frameId = newF;
      if (newF && newF !== oldF) { const tf = state.frames.find(x => x.id === newF); if (tf) { const b = getBox(c); if (b.cx < tf.x || b.cx > tf.x + tf.w || b.cy < tf.y || b.cy > tf.y + tf.h) { c.x = Math.round(tf.x + 26); c.y = Math.round(tf.y + 76); } } }
      persistOnly(); closeTableModal(); renderAll(); toast('表格设置已更新');
    };
    window.importPasteIntoTable = () => {
      const c = state.cards.find(x => x.id === document.getElementById('tbmId').value);
      const raw = (document.getElementById('tbmPaste').value || '').trim();
      if (!c || !raw) { toast('请先粘贴表格内容'); return; }
      const rawLines = raw.split(/\r?\n/).filter(l => l.trim());
      const parsed = [];
      for (const line of rawLines) {
        if (/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line)) continue; // skip markdown divider
        let cells;
        if (line.includes('\t')) cells = line.split('\t').map(s => s.trim());
        else if (line.includes('|')) cells = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(s => s.trim());
        else cells = line.split(',').map(s => s.trim());
        if (cells.length) parsed.push(cells);
      }
      if (!parsed.length) { toast('未能识别表格内容'); return; }
      const maxCols = Math.max(...parsed.map(r => r.length));
      saveState();
      c.cols = Array.from({ length: maxCols }, (_, i) => parsed[0][i] || ('列 ' + (i + 1)));
      c.rows = parsed.slice(1).map(r => Array.from({ length: maxCols }, (_, i) => r[i] || ''));
      if (!c.rows.length) c.rows = [new Array(maxCols).fill('')];
      c.w = Math.min(1200, Math.max(c.w || 580, maxCols * 145));
      persistOnly(); closeTableModal(); renderAll();
      toast(`已导入 ${c.rows.length} 行 × ${c.cols.length} 列`);
    };
    window.deleteModalTable = () => { const id = document.getElementById('tbmId').value; saveState(); state.cards = state.cards.filter(x => x.id !== id); state.edges = state.edges.filter(e => e.from !== id && e.to !== id); clearSelection(false); persistOnly(); closeTableModal(); renderAll(); toast('已删除表格'); };
    window.duplicateModalTable = () => { const id = document.getElementById('tbmId').value; closeTableModal(); duplicateCard(id); };

    window.addGanttAtCenter = () => {
      const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
      const t0 = todayStr();
      saveState();
      const g = {
        id: 'gantt-' + Date.now(), kind: 'gantt', parentId: null, collapsed: false,
        x: Math.round(wp.x - 360), y: Math.round(wp.y - 140), w: 720,
        title: '新建专项进度甘特图',
        body: '拖进度条左右调日期，点任务行改进度与负责人',
        tasks: [
          { id: 't-' + Date.now() + 'a', name: '任务 1：待明确目标', owner: '待定', start: t0, end: addDays(t0, 7), pct: 0, status: 'doing' },
          { id: 't-' + Date.now() + 'b', name: '任务 2：执行与验证', owner: '待定', start: addDays(t0, 7), end: addDays(t0, 16), pct: 0, status: 'todo' }
        ]
      };
      state.cards.push(g); selectedCardId = g.id; persistOnly(); renderAll(); toast('已在白板新增甘特图');
    };

    window.addTimelineAtCenter = (wx = null, wy = null) => {
      const wp = (wx !== null && wy !== null) ? { x: wx, y: wy } : screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
      const nowId = Date.now();
      saveState();
      const tl = {
        id: 'tl-' + nowId, kind: 'timeline', tlLayout: 'horizontal', parentId: null, frameId: null, collapsed: false,
        x: Math.round(wp.x - 430), y: Math.round(wp.y - 125), w: 860, color: '#2563EB',
        title: '⏳ 项目关键里程碑时间线',
        body: '用于对齐各阶段核心节点与责任人 · 点圆点切状态',
        tlItems: [
          { id: 'tln-' + nowId + '1', date: 'Day 1', title: '需求与框架初稿', owner: '', status: 'done', color: '', desc: '梳理目标、范围与核心方案' },
          { id: 'tln-' + nowId + '2', date: 'Day 7', title: '方案评审与冻结', owner: '', status: 'doing', color: '', desc: '确认关键边界与验收标准' },
          { id: 'tln-' + nowId + '3', date: '01/15', title: '系统改造联调提测', owner: '研发团队', status: 'todo', color: '', desc: '打通不入库直派状态机、骑手端与报表' },
          { id: 'tln-' + nowId + '4', date: '02/28', title: '核心 5 区正式开跑', owner: '线下业务', status: 'todo', color: '', desc: '首批 8-10 名骑手上线试跑并监控日单盈亏' }
        ]
      };
      const tf = findFrameForCard(tl); if (tf) tl.frameId = tf.id;
      state.cards.push(tl); setSingleCardSelection(tl.id); persistOnly(); renderAll();
      toast('已新增时间线（支持横向/纵向一键切换）');
    };
    window.toggleTimelineLayout = cid => {
      const c = state.cards.find(x => x.id === cid); if (!c || c.kind !== 'timeline') return;
      saveState();
      c.tlLayout = c.tlLayout === 'vertical' ? 'horizontal' : 'vertical';
      c.w = c.tlLayout === 'vertical' ? Math.min(c.w || 480, 520) : Math.max(c.w || 860, 820);
      persistOnly(); renderAll();
      toast(c.tlLayout === 'vertical' ? '已切换为纵向时间轴' : '已切换为横向时间轴');
    };
    window.cycleTimelineNodeStatus = (cid, nid) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.tlItems)) return;
      const it = c.tlItems.find(x => x.id === nid); if (!it) return;
      saveState();
      const idx = TL_STATUS_ORDER.indexOf(it.status || 'todo');
      it.status = TL_STATUS_ORDER[(idx + 1) % TL_STATUS_ORDER.length];
      persistOnly(); renderAll();
      toast(`节点「${it.title}」→ ${(TL_STATUS_META[it.status] || TL_STATUS_META.todo).label}`);
    };
    window.moveTimelineNode = (cid, nid, delta) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.tlItems)) return;
      const idx = c.tlItems.findIndex(x => x.id === nid), ni = idx + delta;
      if (idx < 0 || ni < 0 || ni >= c.tlItems.length) return;
      saveState();
      const [item] = c.tlItems.splice(idx, 1);
      c.tlItems.splice(ni, 0, item);
      persistOnly(); renderAll();
    };
    window.openTimelineHeadModal = cid => {
      commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      document.getElementById('tlhmId').value = c.id;
      document.getElementById('tlhmTitle').value = c.title || '';
      document.getElementById('tlhmSub').value = c.body || '';
      document.getElementById('tlhmLayout').value = c.tlLayout === 'vertical' ? 'vertical' : 'horizontal';
      const fsel = document.getElementById('tlhmFrame');
      fsel.innerHTML = ['<option value="">（不属于任何分区）</option>'].concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join('');
      fsel.value = c.frameId || '';
      pickerValues.tlHead = normalizeHex(c.color || '#2563EB', '#2563EB');
      renderColorPicker('tlHead', 'cp-tl-head', false);
      document.getElementById('timelineHeadModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('tlhmTitle').focus(), 20);
    };
    window.closeTimelineHeadModal = () => document.getElementById('timelineHeadModal').classList.add('hidden');
    window.submitTimelineHeadModal = e => {
      e.preventDefault();
      const c = state.cards.find(x => x.id === document.getElementById('tlhmId').value); if (!c) return;
      saveState();
      c.title = document.getElementById('tlhmTitle').value.trim() || '⏳ 项目时间线';
      c.body = document.getElementById('tlhmSub').value.trim();
      const nl = document.getElementById('tlhmLayout').value;
      if (nl !== c.tlLayout) { c.tlLayout = nl; c.w = nl === 'vertical' ? 480 : 860; }
      c.frameId = document.getElementById('tlhmFrame').value || null;
      c.color = normalizeHex(pickerValues.tlHead, '#2563EB');
      persistOnly(); closeTimelineHeadModal(); renderAll(); toast('时间线设置已更新');
    };
    window.deleteTimelineCard = () => {
      const id = document.getElementById('tlhmId').value;
      saveState();
      state.cards = state.cards.filter(x => x.id !== id);
      state.edges = state.edges.filter(e => e.from !== id && e.to !== id);
      clearSelection(false); persistOnly(); closeTimelineHeadModal(); renderAll(); toast('已删除时间线');
    };
    window.duplicateModalTimeline = () => { const id = document.getElementById('tlhmId').value; closeTimelineHeadModal(); duplicateCard(id); };

    window.openTimelineNodeModal = (cid, nid) => {
      commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      if (!Array.isArray(c.tlItems)) c.tlItems = [];
      const it = nid ? c.tlItems.find(x => x.id === nid) : null;
      document.getElementById('tlnmCardId').value = cid;
      document.getElementById('tlnmNodeId').value = it ? it.id : '';
      document.getElementById('tlnmTitleHead').textContent = it ? '编辑时间线节点' : '新增时间线节点';
      document.getElementById('tlnmDate').value = it ? (it.date || '') : todayStr().slice(5).replace('-', '/');
      document.getElementById('tlnmTitle').value = it ? (it.title || '') : '';
      document.getElementById('tlnmOwner').value = it ? (it.owner || '') : '';
      document.getElementById('tlnmStatus').value = it ? (it.status || 'todo') : 'todo';
      document.getElementById('tlnmDesc').value = it ? (it.desc || '') : '';
      const sm = TL_STATUS_META[it ? (it.status || 'todo') : 'todo'] || TL_STATUS_META.todo;
      tlNodeUseCustomColor = !!(it && it.color);
      pickerValues.tlNode = normalizeHex((it && it.color) || sm.color, '#2563EB');
      renderColorPicker('tlNode', 'cp-tl-node', false);
      const cpEl = document.getElementById('cp-tl-node');
      if (cpEl) cpEl.onclick = () => { tlNodeUseCustomColor = true; };
      const idx = it ? c.tlItems.findIndex(x => x.id === it.id) : -1;
      document.getElementById('tlnmDelBtn').style.display = it ? '' : 'none';
      document.getElementById('tlnmPrevBtn').style.display = (it && idx > 0) ? '' : 'none';
      document.getElementById('tlnmNextBtn').style.display = (it && idx >= 0 && idx < c.tlItems.length - 1) ? '' : 'none';
      document.getElementById('timelineNodeModal').classList.remove('hidden');
      setTimeout(() => document.getElementById(it ? 'tlnmTitle' : 'tlnmDate').focus(), 20);
    };
    window.closeTimelineNodeModal = () => document.getElementById('timelineNodeModal').classList.add('hidden');
    window.clearTimelineNodeCustomColor = () => {
      tlNodeUseCustomColor = false;
      const st = document.getElementById('tlnmStatus').value;
      pickerValues.tlNode = (TL_STATUS_META[st] || TL_STATUS_META.todo).color;
      renderColorPicker('tlNode', 'cp-tl-node', false);
      toast('已恢复跟随节点状态色');
    };
    window.submitTimelineNodeModal = e => {
      e.preventDefault();
      const cid = document.getElementById('tlnmCardId').value;
      const nid = document.getElementById('tlnmNodeId').value;
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      if (!Array.isArray(c.tlItems)) c.tlItems = [];
      saveState();
      const payload = {
        date: document.getElementById('tlnmDate').value.trim() || '待定',
        title: document.getElementById('tlnmTitle').value.trim() || '未命名里程碑',
        owner: document.getElementById('tlnmOwner').value.trim(),
        status: document.getElementById('tlnmStatus').value || 'todo',
        desc: document.getElementById('tlnmDesc').value.trim(),
        color: tlNodeUseCustomColor ? normalizeHex(pickerValues.tlNode, '#2563EB') : ''
      };
      if (nid) {
        const it = c.tlItems.find(x => x.id === nid);
        if (it) Object.assign(it, payload);
      } else {
        c.tlItems.push({ id: 'tln-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), ...payload });
      }
      persistOnly(); closeTimelineNodeModal(); renderAll();
      toast(nid ? '时间线节点已更新' : '已添加新时间线节点');
    };
    window.deleteTimelineNode = () => {
      const cid = document.getElementById('tlnmCardId').value, nid = document.getElementById('tlnmNodeId').value;
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.tlItems)) return;
      saveState(); c.tlItems = c.tlItems.filter(x => x.id !== nid);
      persistOnly(); closeTimelineNodeModal(); renderAll(); toast('已删除时间线节点');
    };
    window.moveModalTimelineNode = delta => {
      const cid = document.getElementById('tlnmCardId').value, nid = document.getElementById('tlnmNodeId').value;
      moveTimelineNode(cid, nid, delta);
      openTimelineNodeModal(cid, nid);
    };

    window.addTodoListAtCenter = (wx = null, wy = null) => {
      const wp = (wx !== null && wy !== null) ? { x: wx, y: wy } : screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
      const nowId = Date.now(), d7 = addDays(todayStr(), 7), d14 = addDays(todayStr(), 14);
      saveState();
      const td = {
        id: 'todo-' + nowId, kind: 'todo', todoFilter: 'all', parentId: null, frameId: null, collapsed: false,
        x: Math.round(wp.x - 230), y: Math.round(wp.y - 160), w: 460, color: '#059669',
        title: '待办跟进清单',
        body: '回车直接加事项 · 点优先级切换 · 超期自动标红',
        todoItems: [
          { id: 'td-' + nowId + '1', text: '梳理核心目标与关键边界', done: false, priority: 'P0', owner: '', due: d7, note: '' },
          { id: 'td-' + nowId + '2', text: '确认里程碑节点与交付标准', done: false, priority: 'P1', owner: '', due: d7, note: '' },
          { id: 'td-' + nowId + '3', text: '拉齐研发确认直取直派状态机改造排期', done: false, priority: 'P1', owner: '研发团队', due: d14, note: '' }
        ]
      };
      const tf = findFrameForCard(td); if (tf) td.frameId = tf.id;
      state.cards.push(td); setSingleCardSelection(td.id); persistOnly(); renderAll();
      toast('已新增独立待办清单组件');
      setTimeout(() => { const inp = cardsLayer.querySelector(`[data-todo-quick="${td.id}"]`); if (inp) inp.focus(); }, 30);
    };
    window.quickAddTodoItem = (cid, inpEl) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !inpEl) return;
      const text = (inpEl.value || '').trim(); if (!text) return;
      const prioSel = document.getElementById('td-qp-' + cid);
      const prio = prioSel ? prioSel.value : 'P1';
      if (!Array.isArray(c.todoItems)) c.todoItems = [];
      saveState();
      const activeMod = (c.todoModuleFilter && c.todoModuleFilter !== 'all') ? c.todoModuleFilter : '';
      const parsedMod = (text.match(/^【([^·】]+)/) || [])[1] || activeMod;
      c.todoItems.push({ id: 'td-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), text, module: parsedMod, done: false, priority: prio, owner: c.owner || '', due: '', note: '' });
      if (c.todoFilter === 'done') c.todoFilter = 'all';
      persistOnly(); renderAll();
      setTimeout(() => { const el = cardsLayer.querySelector(`[data-todo-quick="${cid}"]`); if (el) el.focus(); }, 15);
    };
    window.toggleTodoItemDone = (cid, tid) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.todoItems)) return;
      const it = c.todoItems.find(x => x.id === tid); if (!it) return;
      saveState(); it.done = !it.done; persistOnly(); renderAll();
    };
    window.cycleTodoItemPrio = (cid, tid) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.todoItems)) return;
      const it = c.todoItems.find(x => x.id === tid); if (!it) return;
      saveState();
      const idx = TODO_PRIO_ORDER.indexOf((it.priority || 'P1').toUpperCase());
      it.priority = TODO_PRIO_ORDER[(idx + 1) % TODO_PRIO_ORDER.length];
      persistOnly(); renderAll();
    };
    window.setTodoFilter = (cid, f) => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      c.todoFilter = f; persistOnly(); renderCards();
    };
    window.setTodoModuleFilter = (cid, mod) => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      c.todoModuleFilter = mod; persistOnly(); renderCards();
    };
    function _normJumpMatchStr(s) {
      return String(s || '')
        .replace(/^\[模块[^\]]+\]\s*/, '')
        .replace(/[🔴🟡⚪🟢🔵🟣⚠️✅❓📌👉🎯🚨]+/g, '')
        .replace(/\*\*|==|`|~~/g, '')
        .replace(/^\s*(?:[-*•◦▪]\s+\[[ xX]\]\s+|[-*•◦▪]\s+|\d+[.、]\s+|[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮]\s*|#+\s+|>\s*)/, '')
        .replace(/^\s*P[012]\s*/i, '')
        .replace(/\s+/g, '')
        .trim();
    }
    function _computeJumpHighlightLines(targetCard, todoItem) {
      const body = String(targetCard.body || '').replace(/\r\n/g, '\n');
      const lines = body.split('\n');
      const normLines = lines.map(_normJumpMatchStr);
      const itemNorm = _normJumpMatchStr(todoItem ? todoItem.text : '');
      const head = itemNorm.split(/[：:]/)[0];
      const extraParts = [];
      if (todoItem) {
        ['detailText', 'confirmedText'].forEach(field => {
          const val = String(todoItem[field] || '').trim();
          if (val) {
            val.split(/\s*[｜|\n]\s*/).forEach(seg => {
              const ns = _normJumpMatchStr(seg);
              if (ns.length >= 3) extraParts.push(ns);
            });
          }
        });
      }
      const matched = new Set();
      let primaryIdx = -1;
      if (itemNorm) {
        const probe = itemNorm.slice(0, 22);
        for (let i = 0; i < normLines.length; i++) {
          const nl = normLines[i];
          if (!nl) continue;
          if (nl.includes(itemNorm) || itemNorm.includes(nl) || (probe.length >= 8 && nl.includes(probe))) {
            matched.add(i);
            if (primaryIdx < 0) primaryIdx = i;
          }
        }
      }
      if (!matched.size && head.length >= 3) {
        for (let i = 0; i < normLines.length; i++) {
          const nl = normLines[i];
          if (nl && nl.includes(head)) {
            matched.add(i);
            if (primaryIdx < 0) primaryIdx = i;
          }
        }
      }
      if (primaryIdx >= 0) {
        for (let j = primaryIdx + 1; j < lines.length; j++) {
          const raw = lines[j];
          const trimmed = raw.trim();
          if (!trimmed) {
            let nxt = -1;
            for (let k = j + 1; k < lines.length; k++) { if (lines[k].trim()) { nxt = k; break; } }
            if (nxt >= 0 && extraParts.some(ep => normLines[nxt].includes(ep.slice(0, 10)) || ep.includes(normLines[nxt]))) continue;
            break;
          }
          const nl = normLines[j];
          const matchesExtra = extraParts.some(ep => ep.length >= 4 && (nl.includes(ep.slice(0, 12)) || ep.includes(nl)));
          const isOwnerBullet = /^\s*[-*•◦▪]\s*(?:郭|靖|飞|张|爽|鑫|晴|业务|研发|财务|缅甸)[^\n]{0,28}负责/.test(raw);
          const isNewItem = /^\s*(?:[-*•]\s+(?:[🔴🟡⚪]|(?:\*\*)?[①②③④⑤⑥⑦⑧⑨⑩\d]|(?:\*\*)?[^：:\n]{2,18}[：:])|\d+[.、]\s+|[①②③④⑤⑥⑦⑧⑨⑩])/.test(raw);
          if (isNewItem && !matchesExtra && !isOwnerBullet) break;
          if (matchesExtra || isOwnerBullet || /^\s{2,}[◦▪\-*•]/.test(raw) || !/^\s*[-*•]\s+/.test(raw)) {
            matched.add(j);
          } else {
            break;
          }
        }
      }
      let wholeCardMatch = false;
      if (!matched.size) {
        wholeCardMatch = true;
      }
      const firstLineIdx = matched.size ? Math.min(...Array.from(matched)) : -1;
      return { lineIndices: matched, firstLineIdx, wholeCardMatch };
    }
    function renderCardJumpLinksHtml(c) {
      const links = Array.isArray(c.jumpLinks) ? c.jumpLinks : [];
      if (!links.length) return '';
      const isOpen = openCardJumpDrawers.has(c.id);
      const title = c.jumpLinksTitle || `查看 ${links.length} 处关联变动（点击直跳）`;
      const tagCls = t => (t === '新增' ? 't-new' : (t === '合并' ? 't-merge' : (t === '补充' ? 't-note' : 't-upd')));
      const rowsHtml = isOpen ? `<div class="c-jump-list">${links.map(lk => {
        const tid = esc(lk.targetId || '');
        const hk = esc(lk.highlightKey || '');
        const ttype = esc(lk.targetType || 'card');
        return `<button type="button" class="c-jump-row" onclick="event.stopPropagation(); jumpToChangelogTarget('${tid}','${c.id}','${hk}','${ttype}')" title="点击跳转到：${esc(lk.label || lk.targetId)}">
          <span class="c-jump-tag ${tagCls(lk.tag)}">${esc(lk.tag || '更新')}</span>
          <span class="c-jump-sec">${esc(lk.section || '')}</span>
          <span class="c-jump-lbl">${esc(lk.label || lk.targetId)}</span>
          <span class="c-jump-arrow">↗</span>
        </button>`;
      }).join('')}</div>` : '';
      return `<div class="c-jump-wrap">
        <button type="button" class="c-jump-toggle" onclick="event.stopPropagation(); toggleCardJumpDrawer('${c.id}')">
          <span class="c-jump-toggle-l"><span class="c-jump-caret">${isOpen ? '▾' : '▸'}</span><span>${esc(title)}</span></span>
          <span class="c-jump-cnt">${isOpen ? '收起' : links.length + ' 处'}</span>
        </button>
        ${rowsHtml}
      </div>`;
    }
    window.toggleCardJumpDrawer = (cid) => {
      if (openCardJumpDrawers.has(cid)) openCardJumpDrawers.delete(cid);
      else openCardJumpDrawers.add(cid);
      renderCards();
    };
    window.jumpToChangelogTarget = (targetId, fromCardId, highlightKey, targetType) => {
      if (targetType === 'frame') {
        const fr = state.frames.find(f => f.id === targetId);
        if (!fr) { toast('未找到对应分区'); return; }
        jumpSpotlight = { targetCid: null, targetFid: targetId, fromTodoCid: fromCardId || null, fromLabel: '更新说明', itemId: null, lineIndices: new Set(), firstLineIdx: -1, wholeCardMatch: true };
        setSingleFrameSelection(targetId);
        renderFrames(); renderCards(); renderJumpReturnBar();
        focusFrameSmooth(targetId);
        return;
      }
      const target = state.cards.find(x => x.id === targetId);
      if (!target) { toast('未找到对应卡片'); return; }
      const matched = new Set();
      if (highlightKey && target.body) {
        const lines = String(target.body).replace(/\r\n/g, '\n').split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes(highlightKey)) {
            matched.add(i);
            for (let j = i + 1; j < lines.length; j++) {
              if (!lines[j].trim()) break;
              if (/^\s*[-*•]\s+(?:[🔴🟡⚪🆕🔄]|(?:\*\*)?[①②③④⑤])/.test(lines[j]) && !lines[j].includes(highlightKey) && !lines[j].includes('后续迭代')) break;
              matched.add(j);
            }
          }
        }
      }
      const wholeCardMatch = matched.size === 0;
      const firstLineIdx = matched.size ? Math.min(...Array.from(matched)) : -1;
      jumpSpotlight = {
        targetCid: targetId,
        targetFid: null,
        fromTodoCid: fromCardId || null,
        fromLabel: '更新说明',
        itemId: null,
        lineIndices: matched,
        firstLineIdx,
        wholeCardMatch
      };
      setSingleCardSelection(targetId);
      renderFrames(); renderCards(); renderJumpReturnBar();
      const cardEl = cardsLayer.querySelector(`:scope > [data-cid="${targetId}"]`);
      const hitEl = cardEl ? (cardEl.querySelector('.md-jump-hit-first') || cardEl.querySelector('.md-jump-hit-title')) : null;
      if (cardEl && hitEl) {
        const b = getBox(target);
        const relTop = hitEl.offsetTop;
        const relH = Math.max(80, hitEl.offsetHeight);
        const padY = Math.min(180, Math.max(90, b.h * 0.25));
        smoothPanToBox(b.x, Math.max(b.y, b.y + relTop - padY), b.x + b.w, Math.min(b.y + b.h, b.y + relTop + relH + padY), 150, 1.12);
      } else {
        focusCardSmooth(targetId);
      }
    };
    window.renderJumpReturnBar = () => {
      const bar = document.getElementById('jumpReturnBar');
      if (!bar) return;
      if (!jumpSpotlight || (!jumpSpotlight.targetCid && !jumpSpotlight.targetFid)) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
        return;
      }
      const target = jumpSpotlight.targetCid ? state.cards.find(x => x.id === jumpSpotlight.targetCid) : null;
      const targetFr = jumpSpotlight.targetFid ? state.frames.find(f => f.id === jumpSpotlight.targetFid) : null;
      const fromCard = jumpSpotlight.fromTodoCid ? state.cards.find(x => x.id === jumpSpotlight.fromTodoCid) : null;
      const tTitle = target ? (target.title || target.id) : (targetFr ? targetFr.title : (jumpSpotlight.targetCid || jumpSpotlight.targetFid));
      const fromBtnLabel = jumpSpotlight.fromLabel
        ? `返回${jumpSpotlight.fromLabel}`
        : `返回${(fromCard ? (fromCard.title || '原看板').split('·')[0].replace(/^[\u{2600}-\u{27BF}\u{1F300}-\u{1FAFF}\u{FE0F}\s]+/u, '').trim() : '原看板')}看板`;
      const hitDesc = targetFr ? '已定位到分区' : (jumpSpotlight.wholeCardMatch ? '整卡对应' : `已高亮 ${jumpSpotlight.lineIndices.size} 行对应内容`);
      bar.innerHTML = `
        <span class="jump-return-txt">${wbIcon('target', 13)}<strong>${esc(tTitle)}</strong>（${hitDesc}）</span>
        ${fromCard ? `<button type="button" class="jump-ret-btn primary" onclick="returnFromJumpSpotlight()">↩ ${esc(fromBtnLabel)}</button>` : ''}
        <button type="button" class="jump-ret-btn ghost" onclick="clearJumpSpotlight()">✕ 清除高亮</button>
      `;
      bar.classList.remove('hidden');
    };
    window.clearJumpSpotlight = () => {
      if (!jumpSpotlight) return;
      jumpSpotlight = null;
      renderCards();
      renderJumpReturnBar();
    };
    window.returnFromJumpSpotlight = () => {
      if (!jumpSpotlight || !jumpSpotlight.fromTodoCid) { clearJumpSpotlight(); return; }
      const backCid = jumpSpotlight.fromTodoCid;
      const originItemId = jumpSpotlight.itemId;
      jumpSpotlight = { targetCid: null, fromTodoCid: backCid, itemId: originItemId, lineIndices: new Set(), firstLineIdx: -1, wholeCardMatch: false };
      setSingleCardSelection(backCid);
      renderFrames(); renderCards(); renderJumpReturnBar();
      focusCardSmooth(backCid);
      setTimeout(() => {
        const rowEl = document.querySelector(`#cardsLayer > [data-cid="${backCid}"] .td-row[data-todo-item-id="${originItemId}"]`);
        if (rowEl && typeof rowEl.scrollIntoView === 'function') {
          rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }, 120);
    };
    window.jumpToTodoSourceCard = (targetCid, fromTodoCid, itemId) => {
      const target = state.cards.find(x => x.id === targetCid);
      if (!target) { toast('未找到对应的原卡片'); return; }
      const fromCard = fromTodoCid ? state.cards.find(x => x.id === fromTodoCid) : null;
      const todoItem = (fromCard && Array.isArray(fromCard.todoItems) && itemId)
        ? fromCard.todoItems.find(x => x.id === itemId)
        : null;
      const hl = _computeJumpHighlightLines(target, todoItem);
      jumpSpotlight = {
        targetCid,
        fromTodoCid: fromTodoCid || null,
        itemId: itemId || null,
        lineIndices: hl.lineIndices,
        firstLineIdx: hl.firstLineIdx,
        wholeCardMatch: hl.wholeCardMatch
      };
      setSingleCardSelection(targetCid);
      renderFrames(); renderCards(); renderJumpReturnBar();
      const cardEl = cardsLayer.querySelector(`:scope > [data-cid="${targetCid}"]`);
      const hitEl = cardEl ? (cardEl.querySelector('.md-jump-hit-first') || cardEl.querySelector('.md-jump-hit-title')) : null;
      if (cardEl && hitEl) {
        const b = getBox(target);
        const relTop = hitEl.offsetTop;
        const relH = Math.max(80, hitEl.offsetHeight);
        const padY = Math.min(180, Math.max(90, b.h * 0.25));
        smoothPanToBox(b.x, Math.max(b.y, b.y + relTop - padY), b.x + b.w, Math.min(b.y + b.h, b.y + relTop + relH + padY), 150, 1.12);
      } else {
        focusCardSmooth(targetCid);
      }
    };
    window.sortTodoItems = cid => {
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.todoItems)) return;
      saveState();
      const rank = p => ({ P0: 0, P1: 1, P2: 2 }[(p || 'P1').toUpperCase()] ?? 1);
      c.todoItems.sort((a, b) => (Number(!!a.done) - Number(!!b.done)) || (rank(a.priority) - rank(b.priority)));
      persistOnly(); renderAll(); toast('已按优先级排序并将已完成沉底');
    };
    window.moveTodoItem = (cid, tid, delta) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.todoItems)) return;
      const idx = c.todoItems.findIndex(x => x.id === tid), ni = idx + delta;
      if (idx < 0 || ni < 0 || ni >= c.todoItems.length) return;
      saveState(); const [it] = c.todoItems.splice(idx, 1); c.todoItems.splice(ni, 0, it);
      persistOnly(); renderAll();
    };
    window.removeTodoItemDirect = (cid, tid) => {
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.todoItems)) return;
      saveState(); c.todoItems = c.todoItems.filter(x => x.id !== tid);
      persistOnly(); renderAll(); toast('已删除待办项');
    };
    window.openTodoHeadModal = cid => {
      commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      document.getElementById('tdhmId').value = c.id;
      document.getElementById('tdhmTitle').value = c.title || '';
      document.getElementById('tdhmSub').value = c.body || '';
      const fsel = document.getElementById('tdhmFrame');
      fsel.innerHTML = ['<option value="">（不属于任何分区）</option>'].concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join('');
      fsel.value = c.frameId || '';
      pickerValues.todoHead = normalizeHex(c.color || '#059669', '#059669');
      renderColorPicker('todoHead', 'cp-todo-head', false);
      document.getElementById('todoHeadModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('tdhmTitle').focus(), 20);
    };
    window.closeTodoHeadModal = () => document.getElementById('todoHeadModal').classList.add('hidden');
    window.submitTodoHeadModal = e => {
      e.preventDefault();
      const c = state.cards.find(x => x.id === document.getElementById('tdhmId').value); if (!c) return;
      saveState();
      c.title = document.getElementById('tdhmTitle').value.trim() || '待办清单';
      c.body = document.getElementById('tdhmSub').value.trim();
      c.frameId = document.getElementById('tdhmFrame').value || null;
      c.color = normalizeHex(pickerValues.todoHead, '#059669');
      persistOnly(); closeTodoHeadModal(); renderAll(); toast('待办清单设置已更新');
    };
    window.deleteTodoCard = () => {
      const id = document.getElementById('tdhmId').value;
      saveState(); state.cards = state.cards.filter(x => x.id !== id); state.edges = state.edges.filter(e => e.from !== id && e.to !== id);
      clearSelection(false); persistOnly(); closeTodoHeadModal(); renderAll(); toast('已删除待办清单');
    };
    window.duplicateModalTodo = () => { const id = document.getElementById('tdhmId').value; closeTodoHeadModal(); duplicateCard(id); };
    window.openTodoItemModal = (cid, tid) => {
      commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.todoItems)) return;
      const it = c.todoItems.find(x => x.id === tid); if (!it) return;
      document.getElementById('tdimCardId').value = cid;
      document.getElementById('tdimItemId').value = tid;
      document.getElementById('tdimText').value = it.text || '';
      document.getElementById('tdimPrio').value = (it.priority || 'P1').toUpperCase();
      document.getElementById('tdimDue').value = it.due || '';
      document.getElementById('tdimOwner').value = it.owner || '';
      document.getElementById('tdimDone').checked = !!it.done;
      document.getElementById('tdimNote').value = it.note || '';
      const idx = c.todoItems.findIndex(x => x.id === tid);
      document.getElementById('tdimUpBtn').style.display = idx > 0 ? '' : 'none';
      document.getElementById('tdimDnBtn').style.display = idx < c.todoItems.length - 1 ? '' : 'none';
      document.getElementById('todoItemModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('tdimText').focus(), 20);
    };
    window.closeTodoItemModal = () => document.getElementById('todoItemModal').classList.add('hidden');
    window.submitTodoItemModal = e => {
      e.preventDefault();
      const cid = document.getElementById('tdimCardId').value, tid = document.getElementById('tdimItemId').value;
      const c = state.cards.find(x => x.id === cid); if (!c || !Array.isArray(c.todoItems)) return;
      const it = c.todoItems.find(x => x.id === tid); if (!it) return;
      saveState();
      it.text = document.getElementById('tdimText').value.trim() || '未命名待办';
      it.priority = document.getElementById('tdimPrio').value || 'P1';
      it.due = document.getElementById('tdimDue').value || '';
      it.owner = document.getElementById('tdimOwner').value.trim();
      it.done = !!document.getElementById('tdimDone').checked;
      it.note = document.getElementById('tdimNote').value.trim();
      persistOnly(); closeTodoItemModal(); renderAll(); toast('待办项已更新');
    };
    window.deleteTodoItem = () => {
      const cid = document.getElementById('tdimCardId').value, tid = document.getElementById('tdimItemId').value;
      closeTodoItemModal(); removeTodoItemDirect(cid, tid);
    };
    window.moveModalTodoItem = delta => {
      const cid = document.getElementById('tdimCardId').value, tid = document.getElementById('tdimItemId').value;
      moveTodoItem(cid, tid, delta); openTodoItemModal(cid, tid);
    };
    window.addChildNode = pid => {
      const p = state.cards.find(x => x.id === pid); if (!p || p.kind === 'gantt') return;
      saveState(); p.collapsed = false;
      const kids = getChildren(p.id), last = kids[kids.length - 1];
      const ch = { id: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), kind: 'card', parentId: p.id, collapsed: false, x: Math.round(p.x + (p.w || 270) + 66), y: last ? Math.round(last.y + 135) : Math.round(p.y), w: 265, color: p.role === 'branch' ? p.color : 'yellow', status: 'idea', owner: p.owner || '', title: '新分支想法', body: '' };
      state.cards.push(ch); persistOnly(); autoLayoutAllMindMaps(false); renderAll(); enterInlineEdit(ch.id, 'title');
    };
    window.addSiblingNode = cid => { const c = state.cards.find(x => x.id === cid); addChildNode(c && c.parentId ? c.parentId : 'mm-root'); };
    window.addChildToSelected = () => { const c = state.cards.find(x => x.id === selectedCardId); addChildNode(c && c.kind !== 'gantt' ? c.id : 'mm-root'); };
    window.toggleCollapse = cid => { const c = state.cards.find(x => x.id === cid); if (!c) return; saveState(); c.collapsed = !c.collapsed; persistOnly(); autoLayoutAllMindMaps(false); renderAll(); };
    window.addCardInsideFrame = fid => { const f = state.frames.find(x => x.id === fid); if (f) createCardAt(f.x + 30 + Math.random() * 50, f.y + 80 + Math.random() * 50, 'yellow', null, true, undefined, f.id); };
    window.addFrameAtCenter = () => { const wp = screenToWorld(window.innerWidth / 2, window.innerHeight / 2); saveState(); const f = { id: 'fr-' + Date.now(), x: Math.round(wp.x - 230), y: Math.round(wp.y - 170), w: 460, h: 340, title: '新分组区', sub: '拖动标题栏可移动整组', color: 'slate' }; state.frames.push(f); persistOnly(); renderFrames(); openFrameModal(f.id); };

    window.setTool = t => { tool = t; connectSourceId = null; viewport.classList.toggle('mode-hand', t === 'hand'); viewport.classList.toggle('mode-connect', t === 'connect'); viewport.classList.toggle('mode-marquee', t === 'marquee'); ['Select','Marquee','Hand','Connect'].forEach(k => { const btn = document.getElementById('tool'+k); if (btn) btn.classList.toggle('active', t === k.toLowerCase()); }); document.getElementById('connectBanner').classList.toggle('hidden', t !== 'connect'); if (t === 'marquee') toast('框选模式：在画布上拖出矩形即可多选（也可随时 Shift + 拖空白）'); renderCards(); };
    window.startConnectFrom = cid => { commitInlineEdit(); setTool('connect'); connectSourceId = cid; document.getElementById('connectHint').textContent = '已选起点，请点击目标卡片/图片/甘特图'; renderCards(); };
    function handleConnectClick(cid) {
      if (!connectSourceId) { connectSourceId = cid; document.getElementById('connectHint').textContent = '已选起点，请点击目标元素'; renderCards(); }
      else if (connectSourceId === cid) { connectSourceId = null; renderCards(); }
      else {
        if (!state.edges.some(e => e.from === connectSourceId && e.to === cid)) {
          saveState();
          const a = state.cards.find(x => x.id === connectSourceId), b = state.cards.find(x => x.id === cid);
          const isFlowLink = (a && a.kind === 'flow') || (b && b.kind === 'flow');
          state.edges.push({ id: 'e-' + Date.now(), from: connectSourceId, to: cid, label: '', style: isFlowLink ? 'solid' : 'dashed', color: isFlowLink ? '#2563EB' : '#7C3AED' });
          persistOnly(); renderConnections(); toast('连线已添加（点击连线可写「是/否」说明、换实/虚线或反转方向）');
        }
        setTool('select');
      }
    }
    window.cycleCardStatus = cid => {
      if (editingCardId) commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      saveState();
      c.status = STATUS_CYCLE[(STATUS_CYCLE.indexOf(c.status) + 1) % STATUS_CYCLE.length];
      if (c.role !== 'root') c.color = getStatusDefaultColor(c.status);
      persistOnly(); renderAll();
      toast(`状态 → ${(STATUS_MAP[c.status] || STATUS_MAP.idea).label}（已同步默认配色）`);
    };
    window.syncCardColorWithStatus = st => {
      pickerValues.card = getStatusDefaultColor(st);
      renderColorPicker('card', 'cp-card', true);
    };

    /* ==================== GANTT MODALS ==================== */
    window.openGanttTaskModal = function(gid, tid) {
      const g = state.cards.find(x => x.id === gid); if (!g) return;
      document.getElementById('gtmGanttId').value = gid;
      const delBtn = document.getElementById('gtmDelBtn');
      if (tid) {
        const t = (g.tasks || []).find(x => x.id === tid); if (!t) return;
        document.getElementById('gtmHeading').textContent = '编辑进度任务';
        document.getElementById('gtmTaskId').value = tid;
        document.getElementById('gtmName').value = t.name;
        document.getElementById('gtmStart').value = t.start;
        document.getElementById('gtmEnd').value = t.end;
        document.getElementById('gtmOwner').value = t.owner || '';
        document.getElementById('gtmStatus').value = t.status || 'doing';
        document.getElementById('gtmPct').value = t.pct || 0;
        document.getElementById('gtmPctLabel').textContent = (t.pct || 0) + '%';
        pickerValues.ganttTask = normalizeHex(t.color || t.status || 'doing', '#2563EB');
        renderColorPicker('ganttTask', 'cp-gantt-task', false);
        delBtn.classList.remove('hidden');
        document.getElementById('gtmOrderBtns').style.display = 'flex';
      } else {
        const last = g.tasks && g.tasks.length ? g.tasks[g.tasks.length - 1] : null;
        const s = last ? last.end : todayStr();
        document.getElementById('gtmHeading').textContent = '新增进度任务';
        document.getElementById('gtmTaskId').value = '';
        document.getElementById('gtmName').value = '';
        document.getElementById('gtmStart').value = s;
        document.getElementById('gtmEnd').value = addDays(s, 7);
        document.getElementById('gtmOwner').value = '';
        document.getElementById('gtmStatus').value = 'doing';
        document.getElementById('gtmPct').value = 0;
        document.getElementById('gtmPctLabel').textContent = '0%';
        pickerValues.ganttTask = '#2563EB';
        renderColorPicker('ganttTask', 'cp-gantt-task', false);
        delBtn.classList.add('hidden');
        document.getElementById('gtmOrderBtns').style.display = 'none';
      }
      document.getElementById('ganttTaskModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('gtmName').focus(), 30);
    };
    window.closeGanttTaskModal = () => document.getElementById('ganttTaskModal').classList.add('hidden');
    window.submitGanttTask = function(e) {
      e.preventDefault();
      const gid = document.getElementById('gtmGanttId').value, tid = document.getElementById('gtmTaskId').value;
      const g = state.cards.find(x => x.id === gid); if (!g) return;
      g.tasks = g.tasks || [];
      let st = document.getElementById('gtmStart').value, en = document.getElementById('gtmEnd').value;
      if (parseDate(en) < parseDate(st)) en = st;
      const payload = {
        name: document.getElementById('gtmName').value.trim() || '新任务',
        start: st, end: en,
        owner: document.getElementById('gtmOwner').value.trim(),
        status: document.getElementById('gtmStatus').value,
        color: normalizeHex(pickerValues.ganttTask, '#2563EB'),
        pct: Number(document.getElementById('gtmPct').value) || 0
      };
      saveState();
      if (tid) { const i = g.tasks.findIndex(x => x.id === tid); if (i >= 0) g.tasks[i] = { ...g.tasks[i], ...payload }; }
      else { g.tasks.push({ id: 't-' + Date.now(), ...payload }); }
      persistOnly(); closeGanttTaskModal(); renderAll(); toast('甘特任务已更新');
    };
    window.deleteGanttTask = function() {
      const gid = document.getElementById('gtmGanttId').value, tid = document.getElementById('gtmTaskId').value;
      const g = state.cards.find(x => x.id === gid); if (!g || !tid) return;
      saveState(); g.tasks = (g.tasks || []).filter(x => x.id !== tid);
      persistOnly(); closeGanttTaskModal(); renderAll(); toast('已删除该任务行');
    };
    window.moveGanttTask = function(delta) {
      const gid = document.getElementById('gtmGanttId').value, tid = document.getElementById('gtmTaskId').value;
      const g = state.cards.find(x => x.id === gid); if (!g || !tid || !Array.isArray(g.tasks)) return;
      const idx = g.tasks.findIndex(x => x.id === tid), ni = idx + delta;
      if (idx < 0 || ni < 0 || ni >= g.tasks.length) return;
      saveState(); const [item] = g.tasks.splice(idx, 1); g.tasks.splice(ni, 0, item);
      persistOnly(); renderAll(); toast(delta < 0 ? '任务已上移' : '任务已下移');
    };

    window.openGanttHeadModal = function(gid) {
      const g = state.cards.find(x => x.id === gid); if (!g) return;
      document.getElementById('ghmId').value = gid;
      document.getElementById('ghmTitle').value = g.title;
      document.getElementById('ghmSub').value = g.body || '';
      pickerValues.ganttHead = normalizeHex(g.color || '#0F172A', '#0F172A');
      renderColorPicker('ganttHead', 'cp-gantt-head', false);
      document.getElementById('ganttHeadModal').classList.remove('hidden');
    };
    window.closeGanttHeadModal = () => document.getElementById('ganttHeadModal').classList.add('hidden');
    window.submitGanttHead = function(e) {
      e.preventDefault();
      const g = state.cards.find(x => x.id === document.getElementById('ghmId').value); if (!g) return;
      saveState(); g.title = document.getElementById('ghmTitle').value.trim(); g.body = document.getElementById('ghmSub').value.trim(); g.color = normalizeHex(pickerValues.ganttHead, '#0F172A');
      persistOnly(); closeGanttHeadModal(); renderAll();
    };
    window.deleteGanttCard = function() {
      const id = document.getElementById('ghmId').value;
      saveState(); state.cards = state.cards.filter(x => x.id !== id); state.edges = state.edges.filter(e => e.from !== id && e.to !== id);
      persistOnly(); closeGanttHeadModal(); renderAll(); toast('已删除甘特图');
    };

    /* ==================== CARD / FRAME / EDGE MODALS ==================== */
    function isDescendantOf(candId, ancestorId) {
      let cur = state.cards.find(x => x.id === candId); const seen = new Set();
      while (cur && cur.parentId && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (cur.parentId === ancestorId) return true;
        cur = state.cards.find(x => x.id === cur.parentId);
      }
      return false;
    }
    window.duplicateCard = cid => {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      saveState();
      const copy = JSON.parse(JSON.stringify(c));
      copy.id = (c.kind === 'gantt' ? 'gantt-' : c.kind === 'timeline' ? 'tl-' : c.kind === 'todo' ? 'todo-' : c.kind === 'image' ? 'img-' : 'c-') + Date.now() + '-' + Math.random().toString(36).slice(2,5);
      copy.x = Math.round((c.x || 0) + 32); copy.y = Math.round((c.y || 0) + 32);
      if (copy.role === 'root') copy.role = undefined;
      if (Array.isArray(copy.tlItems)) copy.tlItems = copy.tlItems.map((it, i) => ({ ...it, id: 'tln-' + Date.now() + '-' + i + Math.random().toString(36).slice(2,4) }));
      if (Array.isArray(copy.todoItems)) copy.todoItems = copy.todoItems.map((it, i) => ({ ...it, id: 'td-' + Date.now() + '-' + i + Math.random().toString(36).slice(2,4) }));
      copy.title = (copy.title || '卡片') + ' (副本)';
      state.cards.push(copy); selectedCardId = copy.id; selectedFrameId = null;
      persistOnly(); renderAll(); toast('已复制卡片（可随时拖拽或双击改字）');
    };
    window.duplicateModalCard = () => { const id = document.getElementById('cmId').value; closeCardModal(); duplicateCard(id); };
    window.openCardModal = cid => {
      commitInlineEdit(); const c = state.cards.find(x => x.id === cid); if (!c) return;
      document.getElementById('cmId').value = c.id; document.getElementById('cmTitle').value = c.title; document.getElementById('cmStatus').value = c.status; document.getElementById('cmOwner').value = c.owner || ''; document.getElementById('cmBody').value = c.body || '';
      pickerValues.card = normalizeHex(c.color || (c.role === 'root' ? '#1E3A8A' : '#FFFFFF'), '#FFFFFF');
      renderColorPicker('card', 'cp-card', true);
      const sel = document.getElementById('cmParent'); sel.innerHTML = ['<option value="">（自由摆放 / 不挂导图）</option>'].concat(state.cards.filter(x => x.id !== c.id && x.kind !== 'gantt' && !isDescendantOf(x.id, c.id)).map(x => `<option value="${x.id}">${esc(x.title)}</option>`)).join(''); sel.value = c.parentId || '';
      const fsel = document.getElementById('cmFrame'); fsel.innerHTML = ['<option value="">（不属于任何分区）</option>'].concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join(''); fsel.value = c.frameId || '';
      const upRow = document.getElementById('cmUploadRow');
      if (upRow) {
        const showUp = c.kind === 'file' || c.kind === 'image';
        upRow.classList.toggle('hidden', !showUp);
        if (showUp) {
          document.getElementById('cmUploadedBy').value = c.uploadedBy || '';
          document.getElementById('cmUploadedAt').value = fmtUploadTime(c.uploadedAt) || '';
        }
      }
      document.getElementById('cardModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('cmTitle').focus(), 30);
    };
    window.closeCardModal = () => document.getElementById('cardModal').classList.add('hidden');
    window.submitCardModal = e => {
      e.preventDefault(); const c = state.cards.find(x => x.id === document.getElementById('cmId').value); if (!c) return;
      saveState(); c.title = document.getElementById('cmTitle').value.trim() || '未命名'; c.status = document.getElementById('cmStatus').value; c.owner = document.getElementById('cmOwner').value.trim(); c.body = document.getElementById('cmBody').value.trim(); c.color = normalizeHex(pickerValues.card, '#FFFFFF');
      if (c.kind === 'file' || c.kind === 'image') {
        const ub = (document.getElementById('cmUploadedBy')?.value || '').trim();
        const ua = (document.getElementById('cmUploadedAt')?.value || '').trim();
        c.uploadedBy = ub || undefined;
        c.uploadedAt = ua || undefined;
        if (ub) setDefaultUploaderName(ub);
      }
      const oldP = c.parentId, newP = document.getElementById('cmParent').value || null;
      if (newP !== c.id && (!newP || !isDescendantOf(newP, c.id))) c.parentId = newP;
      const oldF = c.frameId || null, newF = document.getElementById('cmFrame').value || null;
      c.frameId = newF;
      if (newF && newF !== oldF) {
        const tf = state.frames.find(x => x.id === newF);
        if (tf) {
          const b = getBox(c);
          if (b.cx < tf.x || b.cx > tf.x + tf.w || b.cy < tf.y || b.cy > tf.y + tf.h) {
            c.x = Math.round(tf.x + 28 + Math.random() * Math.max(20, tf.w - (c.w || 270) - 56));
            c.y = Math.round(tf.y + 76 + Math.random() * Math.max(20, tf.h - 200));
          }
        }
      }
      persistOnly(); closeCardModal(); if (oldP !== newP && newP) autoLayoutAllMindMaps(false); renderAll(); toast('已保存');
    };
    window.deleteModalCard = () => { const id = document.getElementById('cmId').value, t = state.cards.find(x => x.id === id); if (!t) return; saveState(); state.cards.forEach(x => { if (x.parentId === id) x.parentId = t.parentId; }); state.cards = state.cards.filter(x => x.id !== id); state.edges = state.edges.filter(e => e.from !== id && e.to !== id); persistOnly(); closeCardModal(); renderAll(); toast('已删除'); };
    window.pickTextStyle = st => {
      modalTextStyle = st;
      document.querySelectorAll('#tmStyleGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.tstyle === st));
    };
    window.pickTextSize = sz => {
      modalTextSize = sz;
      document.querySelectorAll('#tmSizeGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.tsize === sz));
    };
    window.pickTextAlign = al => {
      modalTextAlign = al;
      document.querySelectorAll('#tmAlignGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.talign === al));
    };
    window.openTextModal = cid => {
      commitInlineEdit(); const c = state.cards.find(x => x.id === cid); if (!c) return;
      document.getElementById('tmId').value = c.id;
      document.getElementById('tmTitle').value = c.title || '';
      document.getElementById('tmBody').value = c.body || '';
      document.getElementById('tmBadge').value = c.badge || '';
      pickTextStyle(c.textStyle || 'banner');
      pickTextSize(c.fontSize || 'lg');
      pickTextAlign(c.textAlign || 'left');
      const fsel = document.getElementById('tmFrame');
      fsel.innerHTML = ['<option value="">（不属于任何分区）</option>'].concat(state.frames.map(f => `<option value="${f.id}">${esc(f.title)}</option>`)).join('');
      fsel.value = c.frameId || '';
      pickerValues.text = normalizeHex(c.color || '#2563EB', '#2563EB');
      renderColorPicker('text', 'cp-text', false);
      document.getElementById('textModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('tmTitle').focus(), 30);
    };
    window.closeTextModal = () => document.getElementById('textModal').classList.add('hidden');
    window.submitTextModal = e => {
      e.preventDefault(); const c = state.cards.find(x => x.id === document.getElementById('tmId').value); if (!c) return;
      saveState();
      c.title = document.getElementById('tmTitle').value.trim() || '未命名标题';
      c.body = document.getElementById('tmBody').value.trim();
      c.badge = document.getElementById('tmBadge').value.trim();
      c.textStyle = modalTextStyle; c.fontSize = modalTextSize; c.textAlign = modalTextAlign;
      c.color = normalizeHex(pickerValues.text, '#2563EB');
      const oldF = c.frameId || null, newF = document.getElementById('tmFrame').value || null;
      c.frameId = newF;
      if (newF && newF !== oldF) {
        const tf = state.frames.find(x => x.id === newF);
        if (tf) { const b = getBox(c); if (b.cx < tf.x || b.cx > tf.x + tf.w || b.cy < tf.y || b.cy > tf.y + tf.h) { c.x = Math.round(tf.x + 26); c.y = Math.round(tf.y + 72); } }
      }
      persistOnly(); closeTextModal(); renderAll(); toast('文本标识已更新');
    };
    window.deleteModalText = () => { const id = document.getElementById('tmId').value; saveState(); state.cards = state.cards.filter(x => x.id !== id); state.edges = state.edges.filter(e => e.from !== id && e.to !== id); clearSelection(false); persistOnly(); closeTextModal(); renderAll(); toast('已删除文本标识'); };
    window.duplicateModalText = () => { const id = document.getElementById('tmId').value; closeTextModal(); duplicateCard(id); };

    window.openFrameModal = fid => {
      const f = state.frames.find(x => x.id === fid); if (!f) return;
      document.getElementById('fmId').value = f.id; document.getElementById('fmBadge').value = f.badge || ''; document.getElementById('fmTitle').value = f.title; document.getElementById('fmSub').value = f.sub || '';
      pickerValues.frame = normalizeHex(f.color || 'slate', '#64748B');
      renderColorPicker('frame', 'cp-frame', false);
      document.getElementById('frameModal').classList.remove('hidden');
      setTimeout(() => { const inp = document.getElementById('fmTitle'); inp.focus(); inp.select(); }, 30);
    };
    window.closeFrameModal = () => document.getElementById('frameModal').classList.add('hidden');
    window.submitFrameModal = e => { e.preventDefault(); const f = state.frames.find(x => x.id === document.getElementById('fmId').value); if (!f) return; saveState(); f.badge = document.getElementById('fmBadge').value.trim(); f.title = document.getElementById('fmTitle').value.trim(); f.sub = document.getElementById('fmSub').value.trim(); f.color = normalizeHex(pickerValues.frame, '#64748B'); persistOnly(); closeFrameModal(); renderAll(); toast('分组框已更新'); };
    window.deleteModalFrame = () => { const id = document.getElementById('fmId').value; saveState(); state.frames = state.frames.filter(x => x.id !== id); state.cards.forEach(c => { if (c.frameId === id) c.frameId = null; }); if (selectedFrameId === id) selectedFrameId = null; persistOnly(); closeFrameModal(); renderAll(); toast('已删除框体（原框内卡片已保留）'); };
    window.pickEdgeStyle = st => {
      modalEdgeStyle = st;
      document.querySelectorAll('#emStyleGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.estyle === st));
    };
    window.openEdgeModal = eid => {
      const ed = state.edges.find(x => x.id === eid); if (!ed) return;
      document.getElementById('emId').value = ed.id; document.getElementById('emLabel').value = ed.label || '';
      pickEdgeStyle(ed.style === 'solid' ? 'solid' : 'dashed');
      pickerValues.edge = normalizeHex(ed.color || '#7C3AED', '#7C3AED');
      renderColorPicker('edge', 'cp-edge', false);
      document.getElementById('edgeModal').classList.remove('hidden');
      setTimeout(() => document.getElementById('emLabel').focus(), 30);
    };
    window.closeEdgeModal = () => document.getElementById('edgeModal').classList.add('hidden');
    window.submitEdgeModal = e => { e.preventDefault(); const ed = state.edges.find(x => x.id === document.getElementById('emId').value); if (!ed) return; saveState(); ed.label = document.getElementById('emLabel').value.trim(); ed.style = modalEdgeStyle; ed.color = normalizeHex(pickerValues.edge, '#7C3AED'); persistOnly(); closeEdgeModal(); renderConnections(); toast('连线已更新'); };
    window.flipModalEdge = () => { const ed = state.edges.find(x => x.id === document.getElementById('emId').value); if (!ed) return; saveState(); const tmp = ed.from; ed.from = ed.to; ed.to = tmp; persistOnly(); renderConnections(); toast('已反转连线箭头方向'); };
    window.deleteModalEdge = () => { const id = document.getElementById('emId').value; saveState(); state.edges = state.edges.filter(x => x.id !== id); persistOnly(); closeEdgeModal(); renderConnections(); toast('已删除连线'); };

    /* ==================== SEARCH / EXPORT / KEYS ==================== */
    window.searchNext = () => {
      const q = (document.getElementById('searchBox').value || '').trim().toLowerCase(); if (!q) { fitView(); return; }
      const cardHits = getVisibleCards().filter(c => {
        const taskTxt = (c.tasks || []).map(t => t.name + ' ' + t.owner).join(' ');
        const tlTxt = (c.tlItems || []).map(it => [it.date, it.title, it.desc, it.owner].join(' ')).join(' ');
        const tdTxt = (c.todoItems || []).map(it => [it.text, it.owner, it.due, it.note, it.priority].join(' ')).join(' ');
        const tblTxt = c.kind === 'table' ? [(c.cols || []).join(' '), (c.rows || []).map(r => r.join(' ')).join(' ')].join(' ') : '';
        return [c.title, c.body, c.owner, c.badge, c.fileName, taskTxt, tlTxt, tdTxt, tblTxt].join(' ').toLowerCase().includes(q);
      }).map(c => ({ type: 'card', item: c }));
      const frameHits = state.frames.filter(f => [f.title, f.sub].join(' ').toLowerCase().includes(q)).map(f => ({ type: 'frame', item: f }));
      const hits = [...frameHits, ...cardHits];
      if (!hits.length) { toast('未找到匹配内容'); return; }
      const hit = hits[searchIdx % hits.length]; searchIdx++;
      if (hit.type === 'frame') {
        const f = hit.item; selectedFrameId = f.id; selectedCardId = null;
        view.scale = Math.max(0.55, Math.min(0.95, Math.min((window.innerWidth - 100) / Math.max(300, f.w), (window.innerHeight - 160) / Math.max(240, f.h))));
        view.x = window.innerWidth / 2 - (f.x + f.w / 2) * view.scale; view.y = window.innerHeight / 2 - (f.y + f.h / 2) * view.scale;
      } else {
        const c = hit.item; selectedCardId = c.id; selectedFrameId = null;
        view.scale = Math.max(view.scale, 0.85);
        view.x = window.innerWidth / 2 - (c.x + (c.w || 270) / 2) * view.scale; view.y = window.innerHeight / 2 - (c.y + 100) * view.scale;
      }
      applyTransform(); renderFrames(); renderCards(); requestAnimationFrame(renderConnections);
    };

    window.exportMarkdown = () => {
      commitInlineEdit();
      const _bm = window.LongeWhiteboardBridge.getActiveBoardMeta(); const lines = [`# ${(_bm && _bm.name) || '思维白板'} · 白板导出`, ''];
      const visited = new Set();
      function walk(id, depth) {
        if (visited.has(id)) return; visited.add(id); const c = state.cards.find(x => x.id === id); if (!c) return;
        const st = c.kind === 'image' ? '🖼️ 图片' : (STATUS_MAP[c.status] || STATUS_MAP.idea).label;
        if (c.kind === 'todo') {
          lines.push(`### ${c.title}${c.body ? '（' + c.body + '）' : ''}`, '');
          (c.todoItems || []).forEach(it => {
            const meta = [it.owner ? '负责人：' + it.owner : '', it.due ? '截止：' + it.due : ''].filter(Boolean).join(' · ');
            lines.push(`- [${it.done ? 'x' : ' '}] **[${it.priority || 'P1'}]** ${it.text || '未命名待办'}${meta ? '（' + meta + '）' : ''}${it.note ? ' — ' + it.note.replace(/\n/g, ' ') : ''}`);
          });
          lines.push('');
          return;
        }
        if (c.kind === 'timeline') {
          lines.push(`### ${c.title}${c.body ? '（' + c.body + '）' : ''}`, '');
          (c.tlItems || []).forEach(it => {
            const sm = (TL_STATUS_META[it.status] || TL_STATUS_META.todo).label;
            lines.push(`- **${it.date || '待定'}｜[${sm}] ${it.title || '未命名'}**${it.owner ? '（' + it.owner + '）' : ''}${it.desc ? '：' + it.desc.replace(/\n/g, ' ') : ''}`);
          });
          lines.push('');
          return;
        }
        if (c.kind === 'file') {
          lines.push(`- **[📎 ${c.fileExt || '文件'}] ${c.title}**（${c.fileName || ''} · ${fmtFileSize(c.fileSize)}${c.owner ? ' · 对接：' + c.owner : ''}）`);
          if (c.body) c.body.split('\n').forEach(l => lines.push(`  - ${l}`));
          return;
        }
        if (c.kind === 'note') {
          if (c.body) lines.push(c.body, '');
          return;
        }
        if (c.kind === 'flow') {
          const shapeTag = { start: '🟢 起止', step: '🟦 步骤', decision: '🔶 判断', exception: '🔴 异常' }[c.flowShape || 'step'] || '🟦 步骤';
          lines.push(`- **[${shapeTag}${c.owner ? ' · ' + c.owner : ''}] ${c.title}**${c.body ? '：' + c.body.replace(/\n/g, ' ') : ''}`);
          return;
        }
        if (c.kind === 'table') {
          const cols = c.cols || [], rows = c.rows || [];
          lines.push(`### ${c.title}`, '', '| ' + cols.join(' | ') + ' |', '| ' + cols.map(() => ':---').join(' | ') + ' |');
          rows.forEach(r => lines.push('| ' + cols.map((_, i) => String(r[i] || '').replace(/\n/g, ' ')).join(' | ') + ' |'));
          lines.push('');
          return;
        }
        if (c.kind === 'text') {
          const prefix = c.badge ? `[${c.badge}] ` : '';
          if ((c.textStyle || 'header') === 'header') { lines.push(`### ${prefix}${c.title}`); if (c.body) lines.push(c.body); }
          else if (c.textStyle === 'callout') { lines.push(`> **${prefix}${c.title}**${c.body ? '\n> ' + c.body.replace(/\n/g, '\n> ') : ''}`); }
          else { lines.push(`- ${prefix}${c.title}${c.body ? '：' + c.body : ''}`); }
          return;
        }
        if (depth === 0) lines.push(`## 🧠 ${c.title}${c.body ? '（' + c.body + '）' : ''}`);
        else { const ind = '  '.repeat(depth - 1); lines.push(`${ind}- **[${st}] ${c.title}**${c.owner ? '（对接：' + c.owner + '）' : ''}`); if (c.body) c.body.split('\n').forEach(l => lines.push(`${ind}  - ${l}`)); }
        getChildren(id).forEach(ch => walk(ch.id, depth + 1)); if (depth === 0) lines.push('');
      }
      state.cards.filter(isTreeRoot).forEach(r => walk(r.id, 0));

      const gantts = state.cards.filter(c => c.kind === 'gantt');
      gantts.forEach(g => {
        visited.add(g.id);
        lines.push(`## ${g.title}`, '', '| 任务 / 阶段 | 负责人 | 开始日期 | 结束日期 | 进度 | 状态 |', '| :--- | :--- | :--- | :--- | ---: | :--- |');
        (g.tasks || []).forEach(t => lines.push(`| ${t.name} | ${t.owner || '-'} | ${t.start} | ${t.end} | ${t.pct || 0}% | ${t.status} |`));
        lines.push('');
      });

      state.frames.forEach(f => {
        const inFrame = state.cards.filter(c => !visited.has(c.id) && c.frameId === f.id);
        if (inFrame.length) {
          lines.push(`## 🗂️ ${f.title}`);
          inFrame.forEach(c => walk(c.id, 1));
          lines.push('');
        }
      });

      const free = state.cards.filter(c => !visited.has(c.id));
      if (free.length) { lines.push('## 自由白板卡片与贴图'); free.forEach(c => walk(c.id, 1)); lines.push(''); }
      if (state.edges.length) {
        lines.push('## 连线关联');
        const cmap = Object.fromEntries(state.cards.map(c => [c.id, c.title]));
        state.edges.forEach(e => { if (cmap[e.from] && cmap[e.to]) lines.push(`- ${cmap[e.from]} ──${e.label ? '[' + e.label + ']──' : ''}→ ${cmap[e.to]}`); });
      }
      const md = lines.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(md).then(() => toast('已复制完整 Markdown（含导图+甘特排期）')).catch(() => dl(md, '思维白板导出.md', 'text/markdown'));
      else dl(md, '思维白板导出.md', 'text/markdown');
    };

    window.exportJson = () => { commitInlineEdit(); dl(JSON.stringify(state, null, 2), '思维白板备份_' + todayStr() + '.json', 'application/json'); toast('已导出完整备份'); };

    /* ==================== WYSIWYG CANVAS PDF EXPORT (EXACT SELECTION STYLE) ==================== */
    let pdfCanvasState = { stageW: 1000, stageH: 700, pageMode: 'fit', title: '白板框选导出', previewZoom: 1 };

    function collectFrameCards(fid) {
      const f = state.frames.find(x => x.id === fid);
      return getVisibleCards().filter(c => {
        if (c.frameId === fid) return true;
        if (!c.frameId && f) {
          const b = getBox(c);
          return b.cx >= f.x && b.cx <= f.x + f.w && b.cy >= f.y && b.cy <= f.y + f.h;
        }
        return false;
      });
    }

    function applyPdfPageLayout() {
      const sheet = document.getElementById('pdfCanvasSheet');
      const stage = document.getElementById('canvasExportStage');
      const dynStyle = document.getElementById('pdfDynamicPrintStyle');
      if (!sheet || !stage || !dynStyle) return;

      const { stageW, stageH, pageMode } = pdfCanvasState;
      const pz = Math.max(0.5, Math.min(3.0, pdfCanvasState.previewZoom || 1));
      // Fit cleanly inside browser viewport for live preview, multiplied by safe internal preview zoom
      const availPrevW = Math.max(320, window.innerWidth - 56);
      const availPrevH = Math.max(260, window.innerHeight - 110);
      const fitScale = Math.min(availPrevW / stageW, availPrevH / stageH, 1);
      const prevScale = Math.min(2.2, fitScale * pz);
      sheet.style.setProperty('--prev-w', Math.ceil(stageW * prevScale) + 'px');
      sheet.style.setProperty('--prev-h', Math.ceil(stageH * prevScale) + 'px');
      stage.style.setProperty('--prev-scale', String(prevScale));
      const zLbl = document.getElementById('pdfPrevZoomLbl');
      if (zLbl) zLbl.textContent = Math.abs(pz - 1) < 0.02 ? '适配' : Math.round(pz * 100) + '%';

      // Print geometry (96 CSS px = 25.4 mm)
      const PX_TO_MM = 25.4 / 96;
      let printScale = 1, pageRule = '';
      if (pageMode === 'fit') {
        const maxMm = 800;
        const rawWmm = stageW * PX_TO_MM, rawHmm = stageH * PX_TO_MM;
        printScale = Math.min(1, maxMm / Math.max(rawWmm, rawHmm, 1));
        const pageWmm = Math.ceil(rawWmm * printScale) + 2;
        const pageHmm = Math.ceil(rawHmm * printScale) + 2;
        pageRule = `@page { size: ${pageWmm}mm ${pageHmm}mm; margin: 1mm; }`;
      } else if (pageMode === 'a4-land') {
        const availW = (297 - 12) / PX_TO_MM, availH = (210 - 12) / PX_TO_MM;
        printScale = Math.min(availW / stageW, availH / stageH, 1);
        pageRule = `@page { size: A4 landscape; margin: 6mm; }`;
      } else {
        const availW = (210 - 12) / PX_TO_MM, availH = (297 - 12) / PX_TO_MM;
        printScale = Math.min(availW / stageW, availH / stageH, 1);
        pageRule = `@page { size: A4 portrait; margin: 6mm; }`;
      }

      sheet.style.setProperty('--print-w', Math.floor(stageW * printScale) + 'px');
      sheet.style.setProperty('--print-h', Math.floor(stageH * printScale) + 'px');
      stage.style.setProperty('--print-scale', String(printScale));
      dynStyle.textContent = `@media print { ${pageRule} }`;

      document.querySelectorAll('.pdf-mode-btn[data-pmode]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.pmode === pageMode);
      });
    }

    window.stepPdfPreviewZoom = factor => {
      pdfCanvasState.previewZoom = Math.max(0.5, Math.min(3.0, (pdfCanvasState.previewZoom || 1) * factor));
      applyPdfPageLayout();
    };
    window.resetPdfPreviewZoom = () => {
      pdfCanvasState.previewZoom = 1;
      applyPdfPageLayout();
    };
    window.setPdfPageMode = mode => {
      pdfCanvasState.pageMode = mode || 'fit';
      applyPdfPageLayout();
    };
    window.togglePdfGrid = checked => {
      const stage = document.getElementById('canvasExportStage');
      if (stage) stage.classList.toggle('with-grid', !!checked);
    };
    window.closePdfPreview = () => {
      if (savedDocTitleBeforePrint !== null) { document.title = savedDocTitleBeforePrint; savedDocTitleBeforePrint = null; }
      const ov = document.getElementById('pdfPreviewOverlay');
      if (ov) ov.classList.add('hidden');
      const stage = document.getElementById('canvasExportStage');
      if (stage) stage.innerHTML = '';
      const dynStyle = document.getElementById('pdfDynamicPrintStyle');
      if (dynStyle) dynStyle.textContent = '';
      pdfCanvasState.previewZoom = 1;
      try { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.documentElement.scrollLeft = 0; } catch {}
      applyTransform();
      requestAnimationFrame(() => { renderConnections(); scheduleMinimapDraw(); });
    };
    window.closePdfExportModal = window.closePdfPreview;

    // Prevent browser-level trackpad pinch zoom anywhere on the page (especially inside PDF preview & floating UI)
    window.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const ov = document.getElementById('pdfPreviewOverlay');
      if (ov && !ov.classList.contains('hidden')) {
        e.preventDefault();
        stepPdfPreviewZoom(Math.exp(-e.deltaY * 0.01));
        return;
      }
      if (!e.target || !e.target.closest('#viewport')) {
        e.preventDefault();
      }
    }, { passive: false });
    let safariGestureScale = 1;
    document.addEventListener('gesturestart', e => { e.preventDefault(); safariGestureScale = 1; }, { passive: false });
    document.addEventListener('gesturechange', e => {
      e.preventDefault();
      const ratio = (e.scale || 1) / (safariGestureScale || 1);
      safariGestureScale = e.scale || 1;
      const ov = document.getElementById('pdfPreviewOverlay');
      if (ov && !ov.classList.contains('hidden')) stepPdfPreviewZoom(ratio);
      else if (e.target && e.target.closest('#viewport')) zoomAt(view.scale * ratio, e.clientX || window.innerWidth / 2, e.clientY || window.innerHeight / 2);
    }, { passive: false });
    document.addEventListener('gestureend', e => { e.preventDefault(); safariGestureScale = 1; }, { passive: false });
    window.addEventListener('afterprint', () => {
      if (savedDocTitleBeforePrint !== null) { document.title = savedDocTitleBeforePrint; savedDocTitleBeforePrint = null; }
      try { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.documentElement.scrollLeft = 0; } catch {}
      const ov = document.getElementById('pdfPreviewOverlay');
      if (ov && !ov.classList.contains('hidden')) applyPdfPageLayout();
      else applyTransform();
    });

    window.openPdfExportModal = (mode = 'auto', singleFrameId = null) => {
      commitInlineEdit();
      const visibleCards = getVisibleCards();
      const exportFrameIds = new Set();
      const exportCardIds = new Set();
      const projLabel = (document.getElementById('brandTitleText') && document.getElementById('brandTitleText').textContent.trim()) || '思维白板';
      let docTitle = projLabel;

      if (mode === 'frame' && singleFrameId) {
        exportFrameIds.add(singleFrameId);
        collectFrameCards(singleFrameId).forEach(c => exportCardIds.add(c.id));
        const f = state.frames.find(x => x.id === singleFrameId);
        if (f && f.title) docTitle = `${projLabel}_${f.title}`;
      } else {
        const selF = new Set(selectedFrameIds);
        if (selectedFrameId) selF.add(selectedFrameId);
        const selC = new Set(selectedCardIds);
        if (selectedCardId) selC.add(selectedCardId);
        const hasSel = (selF.size + selC.size) > 0;
        const useSelection = mode === 'selection' || (mode === 'auto' && hasSel);

        if (useSelection && hasSel) {
          selF.forEach(fid => {
            exportFrameIds.add(fid);
            collectFrameCards(fid).forEach(c => exportCardIds.add(c.id));
          });
          selC.forEach(cid => exportCardIds.add(cid));
          if (exportFrameIds.size === 1) {
            const f = state.frames.find(x => exportFrameIds.has(x.id));
            if (f && f.title) docTitle = `${projLabel}_${f.title}`;
          } else {
            docTitle = `${projLabel}_框选区域`;
          }
        } else {
          state.frames.forEach(f => exportFrameIds.add(f.id));
          visibleCards.forEach(c => exportCardIds.add(c.id));
          docTitle = `${projLabel}_全画布`;
        }
      }

      const exportFrames = state.frames.filter(f => exportFrameIds.has(f.id));
      const exportCards = visibleCards.filter(c => exportCardIds.has(c.id));
      if (!exportFrames.length && !exportCards.length) {
        toast('当前没有可导出的内容，请先框选分区或卡片');
        return;
      }

      // Compute exact world bounding box (including floating frame tab)
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const boxMap = {};
      exportFrames.forEach(f => {
        minX = Math.min(minX, f.x);
        minY = Math.min(minY, f.y - 44);
        maxX = Math.max(maxX, f.x + f.w);
        maxY = Math.max(maxY, f.y + f.h);
      });
      exportCards.forEach(c => {
        const b = getBox(c);
        boxMap[c.id] = b;
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w);
        maxY = Math.max(maxY, b.y + b.h);
      });

      const PAD = 36;
      const stageW = Math.max(240, Math.ceil((maxX - minX) + PAD * 2));
      const stageH = Math.max(180, Math.ceil((maxY - minY) + PAD * 2));
      const ox = -minX + PAD, oy = -minY + PAD;

      // Build WYSIWYG clone stage preserving 100% original whiteboard DOM & CSS
      const stage = document.getElementById('canvasExportStage');
      stage.innerHTML = '';
      stage.style.width = stageW + 'px';
      stage.style.height = stageH + 'px';
      const gridChk = document.getElementById('pdfGridToggle');
      stage.classList.toggle('with-grid', !gridChk || gridChk.checked);

      // 1. Cloned Frames Layer
      const expFramesDiv = document.createElement('div');
      expFramesDiv.style.cssText = 'position:absolute; inset:0; z-index:1;';
      exportFrames.forEach(f => {
        const src = framesLayer.querySelector(`.wb-frame[data-fid="${f.id}"]`);
        if (!src) return;
        const clone = src.cloneNode(true);
        clone.classList.remove('frame-selected', 'frame-drop-target');
        clone.style.left = (f.x + ox) + 'px';
        clone.style.top = (f.y + oy) + 'px';
        clone.querySelectorAll('[onclick]').forEach(el => el.removeAttribute('onclick'));
        expFramesDiv.appendChild(clone);
      });
      stage.appendChild(expFramesDiv);

      // 2. Vector SVG Connections Layer (independent defs markers so print never loses arrowheads)
      const svgNS = 'http://www.w3.org/2000/svg';
      const expSvg = document.createElementNS(svgNS, 'svg');
      expSvg.setAttribute('width', String(stageW));
      expSvg.setAttribute('height', String(stageH));
      expSvg.setAttribute('viewBox', `${minX - PAD} ${minY - PAD} ${stageW} ${stageH}`);
      expSvg.style.cssText = 'position:absolute; left:0; top:0; z-index:4; overflow:visible; pointer-events:none;';

      const relEdges = state.edges.filter(e => exportCardIds.has(e.from) && exportCardIds.has(e.to) && boxMap[e.from] && boxMap[e.to]);
      const edgeColors = new Set(['#7C3AED']);
      relEdges.forEach(e => edgeColors.add(normalizeHex(e.color || '#7C3AED', '#7C3AED')));
      const defsHtml = Array.from(edgeColors).map(hx =>
        `<marker id="exp-arr-${hx.slice(1)}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${hx}" /></marker>`
      ).join('');
      const branchPaths = [];
      exportCards.forEach(c => {
        if (!c.parentId || !boxMap[c.parentId] || !boxMap[c.id]) return;
        const a = boxMap[c.parentId], b = boxMap[c.id], x1 = a.x + a.w, y1 = a.cy, x2 = b.x, y2 = b.cy, mx = (x1 + x2) / 2;
        branchPaths.push(`<path class="mm-branch" d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" stroke="${getBranchColor(c)}" stroke-opacity="0.82" />`);
      });
      const edgePaths = relEdges.map(e => {
        const a = boxMap[e.from], b = boxMap[e.to];
        const eHex = normalizeHex(e.color || '#7C3AED', '#7C3AED');
        const p = anchorPoints(a, b), off = Math.max(45, Math.min(160, Math.hypot(p.x2 - p.x1, p.y2 - p.y1) * 0.35));
        const d = p.horiz ? `M ${p.x1} ${p.y1} C ${p.x1 + (p.x2 >= p.x1 ? off : -off)} ${p.y1}, ${p.x2 + (p.x2 >= p.x1 ? -off : off)} ${p.y2}, ${p.x2} ${p.y2}`
          : `M ${p.x1} ${p.y1} C ${p.x1} ${p.y1 + (p.y2 >= p.y1 ? off : -off)}, ${p.x2} ${p.y2 + (p.y2 >= p.y1 ? -off : off)}, ${p.x2} ${p.y2}`;
        const mx = (p.x1 + p.x2) / 2, my = (p.y1 + p.y2) / 2, lw = e.label ? Math.max(46, e.label.length * 12 + 18) : 0;
        const solidCls = e.style === 'solid' ? 'edge-solid' : '';
        return `<g class="edge-group"><path class="edge-path ${solidCls}" style="stroke:${eHex};" d="${d}" marker-end="url(#exp-arr-${eHex.slice(1)})" />${e.label ? `<rect class="edge-label-bg" style="stroke:${hexRgba(eHex,0.55)};" x="${mx - lw/2}" y="${my - 12}" width="${lw}" height="24" /><text class="edge-label-txt" x="${mx}" y="${my}">${esc(e.label)}</text>` : ''}</g>`;
      }).join('');
      expSvg.innerHTML = `<defs>${defsHtml}</defs><g>${branchPaths.join('')}</g><g>${edgePaths}</g>`;
      stage.appendChild(expSvg);

      // 3. Cloned Cards Layer
      const expCardsDiv = document.createElement('div');
      expCardsDiv.style.cssText = 'position:absolute; inset:0; z-index:10;';
      exportCards.forEach(c => {
        const src = cardsLayer.querySelector(`.wb-card[data-cid="${c.id}"]`);
        if (!src) return;
        const clone = src.cloneNode(true);
        clone.classList.remove('selected', 'connect-src', 'is-editing');
        clone.style.left = (c.x + ox) + 'px';
        clone.style.top = (c.y + oy) + 'px';
        clone.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
        clone.querySelectorAll('[onclick]').forEach(el => el.removeAttribute('onclick'));
        clone.querySelectorAll('.c-foot > span:first-child').forEach(sp => {
          if (sp.textContent.trim() === '双击直接改字' || sp.textContent.trim() === '编辑中 · 点空白保存') sp.textContent = '';
        });
        expCardsDiv.appendChild(clone);
      });
      stage.appendChild(expCardsDiv);

      pdfCanvasState = { stageW, stageH, pageMode: pdfCanvasState.pageMode || 'fit', title: docTitle, previewZoom: 1 };
      const fnInp = document.getElementById('pdfFileNameInp');
      if (fnInp) fnInp.value = (docTitle || '白板导出').replace(/[\\/:*?"<>|]/g, '_') + '_' + todayStr();
      const metaEl = document.getElementById('pdfCanvasMeta');
      if (metaEl) {
        metaEl.textContent = `${exportFrames.length ? exportFrames.length + ' 分区 · ' : ''}${exportCards.length} 项`;
      }
      document.getElementById('pdfPreviewOverlay').classList.remove('hidden');
      document.getElementById('pdfPreviewOverlay').scrollTop = 0;
      applyPdfPageLayout();
    };

    let savedDocTitleBeforePrint = null;
    window.triggerNativePdfPrint = () => {
      applyPdfPageLayout();
      const fnInp = document.getElementById('pdfFileNameInp');
      const rawName = (fnInp ? fnInp.value : '').trim().replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]/g, '_');
      const finalName = rawName || ((pdfCanvasState.title || '白板导出').replace(/[\\/:*?"<>|]/g, '_') + '_' + todayStr());
      if (fnInp && !rawName) fnInp.value = finalName;
      if (savedDocTitleBeforePrint === null) savedDocTitleBeforePrint = document.title;
      document.title = finalName;
      window.print();
    };
    window.addEventListener('resize', () => {
      const ov = document.getElementById('pdfPreviewOverlay');
      if (ov && !ov.classList.contains('hidden')) applyPdfPageLayout();
    });
    window.importJson = e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => { try { const p = JSON.parse(r.result); if (p && Array.isArray(p.cards)) { saveState(); state = { frames: p.frames || [], cards: p.cards || [], edges: p.edges || [] }; syncMissingFrameMemberships(); persistOnly(); renderAll(); fitView(); toast('导入成功'); } } catch { toast('备份文件格式错误'); } };
      r.readAsText(f); e.target.value = '';
    };
    window.resetBoard = async () => { if (!(await wbConfirm('将当前画板重置为功能介绍与全组件示例指南？（可按 Ctrl/Cmd+Z 撤销）', '恢复功能指南白板'))) return; saveState(); state = JSON.parse(JSON.stringify(DEFAULT_STATE)); syncMissingFrameMemberships(); persistOnly(); renderAll(); fitView(); toast('已恢复功能介绍与全组件示例白板'); };

    window.openSelectedEditModal = function(overrideCardId = null) {
      const cid = overrideCardId || selectedCardId || (selectedCardIds.size ? Array.from(selectedCardIds)[0] : null);
      if (cid) {
        const c = state.cards.find(x => x.id === cid);
        if (!c) return;
        if (c.kind === 'text') openTextModal(c.id);
        else if (c.kind === 'note') openNoteModal(c.id);
        else if (c.kind === 'flow') openFlowModal(c.id);
        else if (c.kind === 'table') openTableModal(c.id);
        else if (c.kind === 'gantt') openGanttHeadModal(c.id);
        else if (c.kind === 'timeline') openTimelineHeadModal(c.id);
        else if (c.kind === 'todo') openTodoHeadModal(c.id);
        else openCardModal(c.id);
        return;
      }
      const fid = selectedFrameId || (selectedFrameIds.size ? Array.from(selectedFrameIds)[0] : null);
      if (fid) { openFrameModal(fid); return; }
      toast('请先点选一张卡片、文本标识、分区或甘特图，再按 E 编辑');
    };

    /* ==================== DIRECT INLINE ICON / BADGE PICKER ==================== */
    const BP_EMOJIS = ['01','02','03','NOTE','TIP','KEY','WIP','NEW','FAQ','DOC','API','OK'];
    const BP_TAGS = ['01','02','03','04','05','主流程','异常分支','待确认','已确认','红线','风险','重点'];
    let badgePopTarget = null;
    window.openBadgePopover = function(ev, kind, id) {
      // Preserve any in-progress inline title/body edits before re-rendering
      if (editingCardId) {
        const ec = state.cards.find(x => x.id === editingCardId);
        const tEl = cardsLayer.querySelector(`[data-cid="${editingCardId}"] [data-inline-field="title"]`);
        const bEl = cardsLayer.querySelector(`[data-cid="${editingCardId}"] [data-inline-field="body"]`);
        if (ec && tEl && bEl) {
          ec.title = (tEl.innerText || '').replace(/\n+/g, ' ').trim() || ec.title;
          ec.body = (bEl.innerText || '').replace(/\r\n/g, '\n').trim();
        }
      }
      badgePopTarget = { kind, id };
      const item = kind === 'frame' ? state.frames.find(f => f.id === id) : state.cards.find(c => c.id === id);
      if (!item) return;
      document.getElementById('bpEmojiGrid').innerHTML = BP_EMOJIS.map(em => `<button type="button" class="bp-ico" onclick="applyBadgePopover('${em}')">${em}</button>`).join('');
      document.getElementById('bpTagRow').innerHTML = BP_TAGS.map(tg => `<button type="button" class="quick-chip" onclick="applyBadgePopover('${tg}')">${tg}</button>`).join('');
      const inp = document.getElementById('bpInput'); inp.value = item.badge || '';
      const pop = document.getElementById('badgePopover');
      const rect = ev.currentTarget.getBoundingClientRect();
      pop.classList.remove('hidden');
      const left = Math.max(12, Math.min(window.innerWidth - 300, rect.left));
      const top = (rect.bottom + 260 > window.innerHeight) ? Math.max(12, rect.top - 235) : rect.bottom + 8;
      pop.style.left = left + 'px'; pop.style.top = top + 'px';
      setTimeout(() => { inp.focus(); inp.select(); }, 20);
    };
    window.closeBadgePopover = function() {
      badgePopTarget = null;
      const pop = document.getElementById('badgePopover');
      if (pop) pop.classList.add('hidden');
    };
    window.applyBadgePopover = function(val) {
      if (!badgePopTarget) return;
      const { kind, id } = badgePopTarget;
      const item = kind === 'frame' ? state.frames.find(f => f.id === id) : state.cards.find(c => c.id === id);
      if (!item) { closeBadgePopover(); return; }
      saveState();
      item.badge = String(val || '').trim();
      persistOnly(); closeBadgePopover(); renderAll();
      toast(item.badge ? `已更换图标为「${item.badge}」` : '已清空图标');
    };
    document.addEventListener('pointerdown', (e) => {
      const pop = document.getElementById('badgePopover');
      if (pop && !pop.classList.contains('hidden') && !pop.contains(e.target) && !e.target.closest('[data-badge-pick]')) closeBadgePopover();
    });

    /* ==================== SLASH (/) QUICK-CREATE PALETTE ==================== */
    const SLASH_COMMANDS = [
      { id: 'card', ico: 'card', name: '自由卡片', desc: '便签/规则卡片（正文支持 Markdown）', key: 'N', kw: '卡片 便签 规则 note card n' },
      { id: 'note', ico: 'note', name: '纯 Markdown 文本框', desc: '无框纯文字，支持标题/加粗/列表/勾选', key: 'P', kw: '纯文本 文本 markdown 标注 注释 笔记 text plain p' },
      { id: 'banner', ico: 'banner', name: '实色大横幅', desc: '高对比模块醒目标识', key: 'T', kw: '横幅 标识 醒目 标题 banner header t' },
      { id: 'callout', ico: 'callout', name: '醒目提示条', desc: '写清分区用途或核心红线', key: '', kw: '提示 红线 警告 说明 callout' },
      { id: 'header', ico: 'header', name: '章节大标题', desc: '大号无框章节标题与分割线', key: '', kw: '大标题 章节 标题 header' },
      { id: 'flow-step', ico: 'flow-step', tint: '#2563EB', name: '流程图 · 步骤', desc: '支持四向 + 一键延伸箭头', key: 'G', kw: '流程 流程图 步骤 节点 flow step g' },
      { id: 'flow-decision', ico: 'flow-decision', tint: '#D97706', name: '流程图 · 菱形判断', desc: '自动延伸「是 / 否」分支', key: '', kw: '判断 菱形 条件 分支 流程 decision flow' },
      { id: 'flow-start', ico: 'flow-start', tint: '#059669', name: '流程图 · 开始/结束', desc: '胶囊圆角起止节点', key: '', kw: '开始 结束 起止 流程 start end flow' },
      { id: 'flow-exception', ico: 'flow-exception', tint: '#DC2626', name: '流程图 · 异常/兜底', desc: '虚线框异常分支处理', key: '', kw: '异常 兜底 失败 流程 exception flow' },
      { id: 'table', ico: 'table', name: '表格卡片', desc: '单元格直接编辑 · 支持粘贴表格', key: 'B', kw: '表格 对照 矩阵 table b' },
      { id: 'frame', ico: 'frame', name: '分组框（分区）', desc: '拖入卡片自动归纳与整组移动', key: 'F', kw: '分区 分组 框 区域 frame f' },
      { id: 'mind', ico: 'mindmap', name: '思维导图中心', desc: '新建一棵思维导图（Tab 长枝）', key: '', kw: '思维导图 导图 脑图 mind' },
      { id: 'gantt', ico: 'gantt', name: '甘特进度图', desc: '可拖动进度条调日期与工期', key: '', kw: '甘特 进度 排期 时间 gantt' },
      { id: 'timeline', ico: 'timeline', name: '里程碑时间线', desc: '横向/纵向时间轴 · 对齐关键节点与状态', key: 'X', kw: '时间线 时间轴 里程碑 对齐 阶段 timeline milestone shijianxian x' },
      { id: 'todo', ico: 'todo', name: '独立待办清单', desc: '进度条 · 优先级 P0/P1/P2 · 责任人与超期提醒', key: 'K', kw: '待办 清单 任务 勾选 checklist todo task daiban k' },
      { id: 'image', ico: 'image', name: '上传图片', desc: '选择本地图片贴到鼠标位置', key: '', kw: '图片 贴图 截图 image img' },
      { id: 'file', ico: 'paperclip', name: '上传项目文件', desc: 'PDF/Word/Excel/PPT/MD/HTML/ZIP', key: '', kw: '文件 附件 文档 上传 pdf word excel ppt file' }
    ];
    let slashWorldPos = null, slashFiltered = [], slashActiveIdx = 0;

    window.openSlashMenu = function() {
      closeBadgePopover();
      slashWorldPos = screenToWorld(lastPointer.x, lastPointer.y);
      const menu = document.getElementById('slashMenu');
      const inp = document.getElementById('slashInput');
      inp.value = '';
      renderSlashItems('');
      menu.classList.remove('hidden');
      const left = Math.max(12, Math.min(window.innerWidth - 308, lastPointer.x + 6));
      const top = (lastPointer.y + 370 > window.innerHeight) ? Math.max(12, window.innerHeight - 385) : Math.max(12, lastPointer.y + 6);
      menu.style.left = left + 'px'; menu.style.top = top + 'px';
      setTimeout(() => inp.focus(), 15);
    };
    window.closeSlashMenu = function() {
      const menu = document.getElementById('slashMenu');
      if (menu) menu.classList.add('hidden');
      slashWorldPos = null;
    };
    window.renderSlashItems = function(query = '') {
      const q = String(query || '').trim().toLowerCase();
      slashFiltered = q
        ? SLASH_COMMANDS.filter(it => (it.name + ' ' + it.desc + ' ' + it.kw).toLowerCase().includes(q))
        : SLASH_COMMANDS.slice();
      slashActiveIdx = 0;
      const list = document.getElementById('slashList');
      if (!slashFiltered.length) {
        list.innerHTML = `<div style="padding:14px; text-align:center; font-size:12px; color:var(--muted);">未匹配到组件，请换个关键词</div>`;
        return;
      }
      const slashKeyMap = { card:'addCard', note:'addNote', banner:'addBanner', 'flow-step':'addFlow', table:'addTable', frame:'addFrame', gantt:'addGantt', timeline:'addTimeline', todo:'addTodo' };
      list.innerHTML = slashFiltered.map((it, idx) => {
        const mappedKey = slashKeyMap[it.id] ? getKeyForAction(slashKeyMap[it.id]) : (it.key || '');
        const keyLabel = mappedKey ? formatKeyDisplay(mappedKey) : '';
        return `
        <button type="button" class="slash-item ${idx === slashActiveIdx ? 'active' : ''}" data-sidx="${idx}"
                onmouseenter="setSlashActive(${idx})" onclick="runSlashCommand('${it.id}')">
          <span class="slash-item-l">
            <span class="slash-item-ico" ${it.tint ? `style="color:${it.tint};"` : ""}>${wbIcon(it.ico, 15)}</span>
            <span style="min-width:0;">
              <div class="slash-item-name">${it.name}</div>
              <div class="slash-item-desc">${it.desc}</div>
            </span>
          </span>
          ${keyLabel ? `<span class="kbd">${esc(keyLabel)}</span>` : ''}
        </button>`;
      }).join('');
    };
    window.setSlashActive = function(idx) {
      slashActiveIdx = idx;
      document.querySelectorAll('#slashList .slash-item').forEach((el, i) => el.classList.toggle('active', i === idx));
    };
    window.handleSlashKey = function(e) {
      if (e.key === 'Escape') { e.preventDefault(); closeSlashMenu(); return; }
      if (!slashFiltered.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashActive((slashActiveIdx + 1) % slashFiltered.length);
        const activeEl = document.querySelector('#slashList .slash-item.active');
        if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashActive((slashActiveIdx - 1 + slashFiltered.length) % slashFiltered.length);
        const activeEl = document.querySelector('#slashList .slash-item.active');
        if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = slashFiltered[slashActiveIdx] || slashFiltered[0];
        if (chosen) runSlashCommand(chosen.id);
      }
    };
    window.runSlashCommand = function(cmdId) {
      const wp = slashWorldPos || screenToWorld(lastPointer.x, lastPointer.y);
      closeSlashMenu();
      if (cmdId === 'card') {
        createCardAt(wp.x - 132, wp.y - 45, 'yellow', null, true);
      } else if (cmdId === 'note') {
        addNoteBoxAtCenter(wp.x, wp.y);
      } else if (cmdId === 'banner' || cmdId === 'callout' || cmdId === 'header') {
        saveState();
        const cfg = {
          banner:  { badge: '01', title: '新模块大标题', color: '#2563EB', fontSize: 'lg', w: 460 },
          callout: { badge: 'TIP', title: '新醒目提示条', color: '#DC2626', fontSize: 'md', w: 420 },
          header:  { badge: '01', title: '新模块大标题', color: '#0F172A', fontSize: 'lg', w: 460 },
          plain:   { badge: '',   title: '新文本标注',   color: '#334155', fontSize: 'md', w: 320 }
        }[cmdId];
        const item = { id: 'txt-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), kind: 'text', textStyle: cmdId, fontSize: cfg.fontSize, textAlign: 'left', badge: cfg.badge, parentId: null, frameId: null, collapsed: false, x: Math.round(wp.x - cfg.w / 2), y: Math.round(wp.y - 36), w: cfg.w, color: cfg.color, status: 'idea', owner: '', title: cfg.title, body: '' };
        const tf = findFrameForCard(item); if (tf) item.frameId = tf.id;
        state.cards.push(item); setSingleCardSelection(item.id); persistOnly(); renderAll(); enterInlineEdit(item.id, 'title');
      } else if (cmdId.startsWith('flow-')) {
        const shape = cmdId.slice(5);
        saveState();
        const tm = { start: '开始 / 结束', step: '流程步骤', decision: '条件判断？', exception: '异常处理' };
        const w = shape === 'decision' ? 236 : (shape === 'start' ? 196 : 220);
        const node = { id: 'fl-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), kind: 'flow', flowShape: shape, parentId: null, frameId: null, collapsed: false, x: Math.round(wp.x - w / 2), y: Math.round(wp.y - 36), w, color: FLOW_SHAPE_DEFAULTS[shape] || '#2563EB', status: 'idea', owner: '', title: tm[shape] || '流程步骤', body: '' };
        const tf = findFrameForCard(node); if (tf) node.frameId = tf.id;
        state.cards.push(node); setSingleCardSelection(node.id); persistOnly(); renderAll(); enterInlineEdit(node.id, 'title');
      } else if (cmdId === 'table') {
        saveState();
        const tbl = { id: 'tbl-' + Date.now() + '-' + Math.random().toString(36).slice(2,5), kind: 'table', parentId: null, frameId: null, collapsed: false, x: Math.round(wp.x - 290), y: Math.round(wp.y - 100), w: 580, color: '#1E293B', title: '新建规则对照表', body: '单击单元格直接打字 · Tab 跳下一格', cols: ['规则 / 环节', '具体方案 / 口径', '对接人', '状态'], rows: [['示例 1', '', '待定', '🔴 待确认'], ['示例 2', '', '待定', '推进中']] };
        const tf = findFrameForCard(tbl); if (tf) tbl.frameId = tf.id;
        state.cards.push(tbl); setSingleCardSelection(tbl.id); persistOnly(); renderAll();
      } else if (cmdId === 'frame') {
        saveState();
        const f = { id: 'fr-' + Date.now(), x: Math.round(wp.x - 230), y: Math.round(wp.y - 170), w: 460, h: 340, title: '新分组区', sub: '把卡片拖入框内自动归属', color: '#64748B' };
        state.frames.push(f); persistOnly(); renderFrames(); openFrameModal(f.id);
      } else if (cmdId === 'mind') {
        createCardAt(wp.x - 125, wp.y - 50, 'blue', null, true, 'root');
      } else if (cmdId === 'gantt') {
        const t0 = todayStr(); saveState();
        const g = { id: 'gantt-' + Date.now(), kind: 'gantt', parentId: null, frameId: null, collapsed: false, x: Math.round(wp.x - 360), y: Math.round(wp.y - 120), w: 720, title: '新建专项进度甘特图', body: '拖进度条左右调日期，点任务行改进度', tasks: [{ id: 't-' + Date.now() + 'a', name: '阶段 1：规则确认', owner: '待定', start: t0, end: addDays(t0, 7), pct: 0, status: 'doing' }, { id: 't-' + Date.now() + 'b', name: '阶段 2：执行验证', owner: '待定', start: addDays(t0, 7), end: addDays(t0, 16), pct: 0, status: 'todo' }] };
        const tf = findFrameForCard(g); if (tf) g.frameId = tf.id;
        state.cards.push(g); setSingleCardSelection(g.id); persistOnly(); renderAll();
      } else if (cmdId === 'timeline') {
        addTimelineAtCenter(wp.x, wp.y);
      } else if (cmdId === 'todo') {
        addTodoListAtCenter(wp.x, wp.y);
      } else if (cmdId === 'image') {
        document.getElementById('imgFileInput').click();
      } else if (cmdId === 'file') {
        document.getElementById('anyFileInput').click();
      }
    };
    document.addEventListener('pointerdown', (e) => {
      const sm = document.getElementById('slashMenu');
      if (sm && !sm.classList.contains('hidden') && !sm.contains(e.target)) closeSlashMenu();
    });

    /* ==================== CUSTOMIZABLE SHORTCUTS & PRESETS (DEFAULT / FEISHU / NOTION) ==================== */
    const KB_STORE_KEY = 'wb_pref_keybindings_v1';
    const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
    const KEYBIND_PRESETS = {
      default: {
        name: '默认白板',
        desc: '白板原生单键习惯：N 卡片 · P 纯文本 · T 横幅 · B 表格 · G 流程图 · X 时间线 · K 待办 · F 分组框 · 0 适配全图',
        bindings: {
          slash: '/', help: '?', searchFocus: 'Mod+K', jumpQuestion: 'Q', fitView: '0',
          toolSelect: 'V', toolMarquee: 'M', toolHand: 'H', toolConnect: 'L',
          addCard: 'N', addNote: 'P', addBanner: 'T', addTable: 'B', addFlow: 'G', addFrame: 'F', addTimeline: 'X', addTodo: 'K', addGantt: 'Alt+G',
          editModal: 'E', duplicate: 'Mod+D', undo: 'Mod+Z', redo: 'Mod+Shift+Z'
        }
      },
      feishu: {
        name: '飞书方案',
        desc: '贴近飞书画板与飞书文档：S 便签卡片 · T 文本 · R 流程形状 · L 连线 · F 分组框 · C 待办清单 · Shift+1 适配全图 · ⌘/Ctrl+K 搜索',
        bindings: {
          slash: '/', help: '?', searchFocus: 'Mod+K', jumpQuestion: 'Q', fitView: 'Shift+1',
          toolSelect: 'V', toolMarquee: 'M', toolHand: 'H', toolConnect: 'L',
          addCard: 'S', addNote: 'T', addBanner: 'Shift+T', addTable: 'B', addFlow: 'R', addFrame: 'F', addTimeline: 'X', addTodo: 'C', addGantt: 'G',
          editModal: 'E', duplicate: 'Mod+D', undo: 'Mod+Z', redo: 'Mod+Shift+Z'
        }
      },
      notion: {
        name: 'Notion 方案',
        desc: '贴近 Notion 高效输入：/ 快捷插入 · ⌘/Ctrl+P 快速搜索定位 · ⌘/Ctrl+D 复制 · T 纯Markdown · Shift+H 大横幅 · H 抓手平移 · C 待办清单',
        bindings: {
          slash: '/', help: '?', searchFocus: 'Mod+P', jumpQuestion: 'Q', fitView: '0',
          toolSelect: 'V', toolMarquee: 'M', toolHand: 'H', toolConnect: 'L',
          addCard: 'N', addNote: 'T', addBanner: 'Shift+H', addTable: 'B', addFlow: 'G', addFrame: 'F', addTimeline: 'X', addTodo: 'C', addGantt: 'Alt+G',
          editModal: 'E', duplicate: 'Mod+D', undo: 'Mod+Z', redo: 'Mod+Shift+Z'
        }
      }
    };
    const KEYBIND_GROUPS = [
      {
        title: '导航、搜索与工具切换',
        items: [
          { id: 'slash', name: '快捷创建菜单', sub: '在鼠标位置呼出组件面板' },
          { id: 'searchFocus', name: '搜索定位', sub: '聚焦顶部搜索框定位元素' },
          { id: 'jumpQuestion', name: '核对下一个问句', sub: '跳转到带问号的待确认项' },
          { id: 'fitView', name: '一键适配全图', sub: '居中展示全部画布内容' },
          { id: 'toolSelect', name: '选择工具', sub: '默认点选与拖拽模式' },
          { id: 'toolMarquee', name: '拉框多选模式', sub: '框选批量拖动/归区/删除' },
          { id: 'toolHand', name: '抓手平移模式', sub: '拖动任意位置平移画布' },
          { id: 'toolConnect', name: '连线模式', sub: '给任意两个组件拉连线' }
        ]
      },
      {
        title: '快速创建各类组件',
        items: [
          { id: 'addCard', name: '新建自由卡片', sub: '规则/便签卡片（支持 Markdown）' },
          { id: 'addNote', name: '新建纯文本', sub: '纯 Markdown 文本框' },
          { id: 'addBanner', name: '新建横幅标识', sub: '醒目实色大横幅/章节标题' },
          { id: 'addTable', name: '新建表格卡片', sub: '单元格直编 · 支持粘贴 Excel' },
          { id: 'addFlow', name: '新建流程图节点', sub: '支持起止/步骤/菱形判断/异常' },
          { id: 'addFrame', name: '新建分组框', sub: '拖入卡片自动归属分区' },
          { id: 'addTimeline', name: '新建里程碑时间线', sub: '横向/纵向时间轴对齐里程碑' },
          { id: 'addTodo', name: '新建独立待办清单', sub: '进度条 · P0/P1/P2 · 超期提醒' },
          { id: 'addGantt', name: '新建甘特进度图', sub: '可拖拽进度条调整排期' }
        ]
      },
      {
        title: '编辑、复制与历史',
        full: true,
        items: [
          { id: 'editModal', name: '打开编辑弹框', sub: '编辑当前选中卡片/标识/分区/时间线/待办' },
          { id: 'duplicate', name: '原地快速复制', sub: '一键复制当前选中的组件' },
          { id: 'undo', name: '撤销上一步', sub: '支持 40 步历史撤销' },
          { id: 'redo', name: '重做下一步', sub: '恢复已撤销的操作' },
          { id: 'help', name: '开关本快捷设置面板', sub: '随时查看或调整快捷键' }
        ]
      }
    ];

    let keyConfig = { preset: 'default', custom: false, bindings: { ...KEYBIND_PRESETS.default.bindings } };
    let recordingActionId = null;

    function loadKeyConfig() {
      try {
        const raw = wbStoreGet(KB_STORE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const preset = KEYBIND_PRESETS[parsed.preset] ? parsed.preset : 'default';
          keyConfig = {
            preset,
            custom: !!parsed.custom,
            bindings: parsed.custom ? { ...KEYBIND_PRESETS[preset].bindings, ...(parsed.bindings || {}) } : { ...KEYBIND_PRESETS[preset].bindings }
          };
          return;
        }
      } catch {}
      keyConfig = { preset: 'default', custom: false, bindings: { ...KEYBIND_PRESETS.default.bindings } };
    }
    function saveKeyConfig() {
      try { wbStoreSet(KB_STORE_KEY, JSON.stringify(keyConfig)); } catch {}
    }
    function getKeyForAction(actionId) { return (keyConfig.bindings && keyConfig.bindings[actionId]) || ''; }
    function formatKeyDisplay(combo) {
      if (!combo) return '未绑定';
      return combo.split('+').map(p => {
        if (p === 'Mod') return IS_MAC ? '⌘' : 'Ctrl';
        if (p === 'Shift') return IS_MAC ? '⇧' : 'Shift';
        if (p === 'Alt') return IS_MAC ? '⌥' : 'Alt';
        return p;
      }).join(IS_MAC ? '' : '+');
    }
    function eventToKeyCombo(e) {
      if (['Meta','Control','Shift','Alt'].includes(e.key)) return null;
      const mod = IS_MAC ? e.metaKey : e.ctrlKey;
      const altMod = !IS_MAC ? e.metaKey : e.ctrlKey;
      const hasMod = mod || altMod;
      if (!hasMod && !e.altKey && (e.key === '?' || (e.shiftKey && (e.key === '/' || e.code === 'Slash')))) return '?';
      if (!hasMod && !e.altKey && !e.shiftKey && (e.key === '/' || e.code === 'Slash')) return '/';
      let main = '';
      if (e.code && /^Key[A-Z]$/.test(e.code)) main = e.code.slice(3);
      else if (e.code && /^Digit[0-9]$/.test(e.code)) main = e.code.slice(5);
      else if (e.code === 'Slash') main = '/';
      else if (e.code === 'Backquote') main = '`';
      else if (e.code === 'BracketLeft') main = '[';
      else if (e.code === 'BracketRight') main = ']';
      else if (e.code === 'Minus') main = '-';
      else if (e.code === 'Equal') main = '=';
      else if (e.code === 'Comma') main = ',';
      else if (e.code === 'Period') main = '.';
      else if (e.key && e.key.length === 1) main = e.key.toUpperCase();
      else if (/^F\d{1,2}$/.test(e.key || '')) main = e.key.toUpperCase();
      else return null;
      const parts = [];
      if (hasMod) parts.push('Mod');
      if (e.shiftKey) parts.push('Shift');
      if (e.altKey) parts.push('Alt');
      parts.push(main);
      return parts.join('+');
    }
    function isConfigMatchingPreset(presetId) {
      const base = KEYBIND_PRESETS[presetId] && KEYBIND_PRESETS[presetId].bindings; if (!base) return false;
      return Object.keys(base).every(k => (keyConfig.bindings[k] || '') === (base[k] || ''));
    }
    window.applyKeyPreset = presetId => {
      const p = KEYBIND_PRESETS[presetId]; if (!p) return;
      recordingActionId = null;
      keyConfig = { preset: presetId, custom: false, bindings: { ...p.bindings } };
      saveKeyConfig(); renderKeybindEditor();
      toast(`已切换为「${p.name}」快捷键方案`);
    };
    window.resetCurrentKeyPreset = () => applyKeyPreset(keyConfig.preset || 'default');
    window.startRecordShortcut = actionId => {
      recordingActionId = (recordingActionId === actionId) ? null : actionId;
      renderKeybindEditor();
    };
    window.clearShortcut = actionId => {
      recordingActionId = null;
      keyConfig.bindings[actionId] = '';
      keyConfig.custom = !isConfigMatchingPreset(keyConfig.preset);
      saveKeyConfig(); renderKeybindEditor(); toast('已解绑该快捷键');
    };
    function findActionMeta(actionId) {
      for (const g of KEYBIND_GROUPS) { const f = g.items.find(x => x.id === actionId); if (f) return f; }
      return { id: actionId, name: actionId };
    }
    function renderKeybindEditor() {
      const grid = document.getElementById('kbEditorGrid'); if (!grid) return;
      const preset = KEYBIND_PRESETS[keyConfig.preset] || KEYBIND_PRESETS.default;
      const tag = document.getElementById('kbSchemeTag');
      if (tag) tag.textContent = preset.name + (keyConfig.custom ? ' · 已自定义' : '');
      const desc = document.getElementById('kbPresetDesc');
      if (desc) desc.innerHTML = `<strong>${preset.name}：</strong>${esc(preset.desc)}<br/><span>提示：点击右侧任意按键即可录制新快捷键（支持单键或组合键，按 Esc 取消、Backspace 解绑）。</span>`;
      document.querySelectorAll('[data-kb-preset]').forEach(b => b.classList.toggle('active', b.dataset.kbPreset === keyConfig.preset));
      grid.innerHTML = KEYBIND_GROUPS.map(g => `
        <div class="help-sec" ${g.full ? 'style="grid-column:1 / -1;"' : ''}>
          <div class="help-sec-title">${g.title}</div>
          <div ${g.full ? 'style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:4px 18px;"' : 'style="display:flex; flex-direction:column; gap:3px;"'}>
            ${g.items.map(it => {
              const combo = getKeyForAction(it.id), isRec = recordingActionId === it.id;
              return `
                <div class="kb-row">
                  <div class="kb-label"><span class="kb-name">${it.name}</span><span class="kb-sub">${it.sub}</span></div>
                  <div class="kb-ctrl">
                    <button type="button" class="kb-bind-btn ${isRec ? 'recording' : ''} ${!combo && !isRec ? 'is-empty' : ''}"
                            onclick="startRecordShortcut('${it.id}')" title="点击录制新快捷键">
                      ${isRec ? '请按键...' : esc(formatKeyDisplay(combo))}
                    </button>
                    ${combo && !isRec ? `<button type="button" class="kb-clear-btn" onclick="clearShortcut('${it.id}')" title="解绑">×</button>` : ''}
                  </div>
                </div>`;
            }).join('')}
          </div>
        </div>
      `).join('');
    }
    function runShortcutAction(actionId) {
      if (actionId === 'slash') openSlashMenu();
      else if (actionId === 'help') { const m = document.getElementById('helpModal'); if (m.classList.contains('hidden')) openHelpModal(); else closeHelpModal(); }
      else if (actionId === 'searchFocus') { const sb = document.getElementById('searchBox'); if (sb) { sb.focus(); sb.select(); } }
      else if (actionId === 'jumpQuestion') jumpNextQuestion();
      else if (actionId === 'fitView') fitView();
      else if (actionId === 'toolSelect') setTool('select');
      else if (actionId === 'toolMarquee') setTool('marquee');
      else if (actionId === 'toolHand') setTool('hand');
      else if (actionId === 'toolConnect') setTool('connect');
      else if (actionId === 'addCard') addFreeCardAtCenter();
      else if (actionId === 'addNote') addNoteBoxAtCenter();
      else if (actionId === 'addBanner') addTextMarkerAtCenter();
      else if (actionId === 'addTable') addTableAtCenter();
      else if (actionId === 'addFlow') addFlowNodeAtCenter();
      else if (actionId === 'addFrame') addFrameAtCenter();
      else if (actionId === 'addTimeline') addTimelineAtCenter();
      else if (actionId === 'addTodo') addTodoListAtCenter();
      else if (actionId === 'addGantt') addGanttAtCenter();
      else if (actionId === 'editModal') openSelectedEditModal();
      else if (actionId === 'duplicate') { if (selectedCardIds.size || selectedCardId) duplicateSelectedItems(); }
      else if (actionId === 'undo') undo();
      else if (actionId === 'redo') redo();
    }

    window.openHelpModal = () => { recordingActionId = null; renderKeybindEditor(); document.getElementById('helpModal').classList.remove('hidden'); };
    window.closeHelpModal = () => { recordingActionId = null; document.getElementById('helpModal').classList.add('hidden'); };

    /* ==================== 6 PMO PRO FEATURES (FILTER, DECISION, PRESENT, OUTLINE, MINIMAP, GUIDES, LOCK) ==================== */
    let camAnimRaf = 0;
    function smoothPanToBox(minX, minY, maxX, maxY, pad = 90, maxScale = 1.15) {
      if (camAnimRaf) cancelAnimationFrame(camAnimRaf);
      const bw = Math.max(120, maxX - minX), bh = Math.max(80, maxY - minY);
      const vw = Math.max(320, window.innerWidth - pad * 2), vh = Math.max(240, window.innerHeight - pad * 2);
      const tScale = Math.max(0.08, Math.min(maxScale, vw / bw, vh / bh));
      const tX = (window.innerWidth - bw * tScale) / 2 - minX * tScale;
      const tY = (window.innerHeight - bh * tScale) / 2 - minY * tScale;
      const sX = view.x, sY = view.y, sScale = view.scale;
      const startTs = performance.now(), dur = 380;
      const tick = (now) => {
        const p = Math.min(1, (now - startTs) / dur);
        const ease = 1 - Math.pow(1 - p, 3);
        view.x = sX + (tX - sX) * ease;
        view.y = sY + (tY - sY) * ease;
        view.scale = sScale + (tScale - sScale) * ease;
        applyTransform();
        if (p < 1) camAnimRaf = requestAnimationFrame(tick);
        else camAnimRaf = 0;
      };
      camAnimRaf = requestAnimationFrame(tick);
    }
    function focusFrameSmooth(fid) {
      const f = state.frames.find(x => x.id === fid); if (!f) return;
      smoothPanToBox(f.x, f.y - 42, f.x + f.w, f.y + f.h, 88, 1.05);
    }
    function focusCardSmooth(cid) {
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      const b = getBox(c);
      smoothPanToBox(b.x, b.y, b.x + b.w, b.y + b.h, 140, 1.08);
    }
    function extractQuestionSentences(txt) {
      const s = String(txt || '').replace(/https?:\/\/\S+/gi, '').replace(/\r\n/g, '\n');
      const out = [];
      s.split('\n').forEach(line => {
        const cl = line.replace(/^\s*(?:[-*•◦▪]\s+\[[ xX]\]\s+|[-*•◦▪]\s+|\d+\.\s+|#+\s+|>\s*)/, '').trim();
        if (!cl || (!cl.includes('?') && !cl.includes('？'))) return;
        const m = cl.match(/[^？?。！!；;]*[？?]/g);
        if (m) m.forEach(q => { const t = q.trim(); if (t.replace(/[？?\s]/g, '').length > 1) out.push(t); });
      });
      return out;
    }
    function getAllOwnerTokens() {
      const counts = {};
      state.cards.forEach(c => {
        const raw = String(c.owner || '').trim();
        if (!raw) return;
        raw.split(/[\/／、,，&+]+/).map(s => s.trim()).filter(Boolean).forEach(tok => { counts[tok] = (counts[tok] || 0) + 1; });
      });
      return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(x => x[0]);
    }

    /* --- Feature 1: Spotlight Filter --- */
    const filterState = { status: '', owner: '', onlyQ: false, onlyUnlocked: false };
    function isFilterActive() {
      return !!(filterState.status || filterState.owner || filterState.onlyQ || filterState.onlyUnlocked);
    }
    function cardMatchesFilter(c) {
      if (filterState.status && (c.status || 'idea') !== filterState.status) return false;
      if (filterState.owner) {
        if (filterState.owner === '__none__') { if (String(c.owner || '').trim()) return false; }
        else if (!String(c.owner || '').toLowerCase().includes(filterState.owner.toLowerCase())) return false;
      }
      if (filterState.onlyQ && getCardQuestionCount(c) <= 0) return false;
      if (filterState.onlyUnlocked && c.locked) return false;
      return true;
    }
    function renderFilterPopover() {
      const stWrap = document.getElementById('filterStatusChips');
      const owWrap = document.getElementById('filterOwnerChips');
      if (!stWrap || !owWrap) return;
      const stList = [['', '全部'], ['open', `${wbIcon('alert-circle', 12)}<span>待确认</span>`], ['discussing', `${wbIcon('message-circle', 12)}<span>讨论中</span>`], ['confirmed', `${wbIcon('check-circle', 12)}<span>已确认</span>`], ['code', `${wbIcon('code', 12)}<span>源码核实</span>`], ['idea', `${wbIcon('lightbulb', 12)}<span>想法</span>`]];
      stWrap.innerHTML = stList.map(([k, lbl]) => `<button type="button" class="fp-chip ${filterState.status === k ? 'active' : ''}" onclick="setFilterStatus('${k}')">${lbl}</button>`).join('');
      const owners = getAllOwnerTokens();
      owWrap.innerHTML = `<button type="button" class="fp-chip ${filterState.owner === '' ? 'active' : ''}" onclick="setFilterOwner('')">全部</button>`
        + owners.map(o => `<button type="button" class="fp-chip ${filterState.owner === o ? 'active' : ''}" onclick="setFilterOwner('${esc(o).replace(/'/g, '&#39;')}')">${esc(o)}</button>`).join('')
        + `<button type="button" class="fp-chip ${filterState.owner === '__none__' ? 'active' : ''}" onclick="setFilterOwner('__none__')">未填对接方</button>`;
      const qChk = document.getElementById('filterOnlyQChk'); if (qChk) qChk.checked = filterState.onlyQ;
      const uChk = document.getElementById('filterOnlyUnlockedChk'); if (uChk) uChk.checked = filterState.onlyUnlocked;
    }
    function applyFilterSpotlight() {
      const active = isFilterActive();
      const vis = getVisibleCards();
      const hitSet = new Set();
      const frameHitCount = {};
      vis.forEach(c => {
        const hit = !active || cardMatchesFilter(c);
        if (hit) { hitSet.add(c.id); if (c.frameId) frameHitCount[c.frameId] = (frameHitCount[c.frameId] || 0) + 1; }
      });
      cardsLayer.querySelectorAll('.wb-card').forEach(el => {
        const hit = hitSet.has(el.dataset.cid);
        el.classList.toggle('filter-dim', active && !hit);
        el.classList.toggle('filter-hit', active && hit);
      });
      framesLayer.querySelectorAll('.wb-frame').forEach(el => {
        el.classList.toggle('filter-dim', active && !(frameHitCount[el.dataset.fid] > 0));
      });
      if (edgesGroup) edgesGroup.style.opacity = active ? '0.28' : '1';
      if (branchesGroup) branchesGroup.style.opacity = active ? '0.28' : '1';
      const btn = document.getElementById('filterToggleBtn');
      const cnt = (filterState.status ? 1 : 0) + (filterState.owner ? 1 : 0) + (filterState.onlyQ ? 1 : 0) + (filterState.onlyUnlocked ? 1 : 0);
      if (btn) {
        btn.classList.toggle('filter-active', active);
        btn.innerHTML = active ? `${wbIcon('filter', 13)}<span>筛选 (${hitSet.size})</span>` : `${wbIcon('filter', 13)}<span>筛选</span>`;
      }
      const hc = document.getElementById('filterHitCount');
      if (hc) hc.textContent = active ? `命中 ${hitSet.size} / ${vis.length} 项` : `全部显示 (${vis.length} 项)`;
    }
    window.toggleFilterPopover = e => {
      if (e) e.stopPropagation();
      const pop = document.getElementById('filterPopover'); if (!pop) return;
      const willOpen = pop.classList.contains('hidden');
      if (willOpen) { renderFilterPopover(); applyFilterSpotlight(); }
      pop.classList.toggle('hidden');
    };
    window.closeFilterPopover = () => { const p = document.getElementById('filterPopover'); if (p) p.classList.add('hidden'); };
    window.setFilterStatus = st => { filterState.status = filterState.status === st ? '' : st; renderFilterPopover(); applyFilterSpotlight(); scheduleMinimapDraw(); };
    window.setFilterOwner = ow => { filterState.owner = filterState.owner === ow ? '' : ow; renderFilterPopover(); applyFilterSpotlight(); scheduleMinimapDraw(); };
    window.setFilterOnlyQ = v => { filterState.onlyQ = !!v; applyFilterSpotlight(); scheduleMinimapDraw(); };
    window.setFilterOnlyUnlocked = v => { filterState.onlyUnlocked = !!v; applyFilterSpotlight(); scheduleMinimapDraw(); };
    window.clearFilterSpotlight = () => {
      filterState.status = ''; filterState.owner = ''; filterState.onlyQ = false; filterState.onlyUnlocked = false;
      renderFilterPopover(); applyFilterSpotlight(); scheduleMinimapDraw();
      toast('已清除筛选，恢复全画布显示');
    };
    window.focusFilteredItems = () => {
      const hits = getVisibleCards().filter(c => !isFilterActive() || cardMatchesFilter(c));
      if (!hits.length) { toast('当前筛选条件下没有命中任何卡片'); return; }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      hits.forEach(c => { const b = getBox(c); minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); });
      smoothPanToBox(minX, minY, maxX, maxY, 96, 1.05);
      closeFilterPopover();
    };
    document.addEventListener('pointerdown', e => {
      const fp = document.getElementById('filterPopover');
      if (fp && !fp.classList.contains('hidden') && !e.target.closest('.filter-pop-wrap')) fp.classList.add('hidden');
      const ap = document.getElementById('mbAlignPop');
      if (ap && !ap.classList.contains('hidden') && !e.target.closest('.mb-align-wrap')) ap.classList.add('hidden');
    });

    /* --- Feature 6: Lock / Unlock Cards & Frames --- */
    function applyLockBadges() {
      cardsLayer.querySelectorAll('.wb-card').forEach(el => {
        const c = state.cards.find(x => x.id === el.dataset.cid);
        const locked = !!(c && c.locked);
        el.classList.toggle('is-locked', locked);
        const old = el.querySelector(':scope > .lock-pill');
        if (locked && !old) {
          const pill = document.createElement('span');
          pill.className = 'lock-pill';
          pill.title = '已锁定（防误拖/误删），点击解锁';
          pill.innerHTML = `${wbIcon('lock', 10)}<span>已锁</span>`;
          pill.addEventListener('click', ev => { ev.stopPropagation(); toggleCardLock(c.id); });
          el.appendChild(pill);
        } else if (!locked && old) {
          old.remove();
        }
      });
    }
    window.toggleCardLock = cid => {
      if (editingCardId) commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      saveState(); c.locked = !c.locked; persistOnly(); renderAll(); updateMultiBar();
      toast(c.locked ? `已锁定「${c.title || '元素'}」` : `已解锁「${c.title || '元素'}」`);
    };
    window.toggleFrameLock = fid => {
      if (editingCardId) commitInlineEdit();
      const f = state.frames.find(x => x.id === fid); if (!f) return;
      saveState(); f.locked = !f.locked; persistOnly(); renderAll(); updateMultiBar();
      toast(f.locked ? `已锁定分区「${f.title}」（框选与拖拽自动保护）` : `已解锁分区「${f.title}」`);
    };
    window.toggleSelectedLock = () => {
      const cids = new Set(selectedCardIds); if (selectedCardId) cids.add(selectedCardId);
      const fids = new Set(selectedFrameIds); if (selectedFrameId) fids.add(selectedFrameId);
      if (!cids.size && !fids.size) return;
      const cards = Array.from(cids).map(id => state.cards.find(x => x.id === id)).filter(Boolean);
      const frames = Array.from(fids).map(id => state.frames.find(x => x.id === id)).filter(Boolean);
      const allLocked = cards.every(c => c.locked) && frames.every(f => f.locked);
      const next = !allLocked;
      saveState();
      cards.forEach(c => { c.locked = next; });
      frames.forEach(f => { f.locked = next; });
      persistOnly(); renderAll(); updateMultiBar();
      toast(next ? `已锁定 ${cards.length + frames.length} 项（防误拖/误删）` : `已解锁 ${cards.length + frames.length} 项`);
    };

    /* --- Feature 5: Smart Alignment Guides & Multi-Select Tidy --- */
    function clearSmartGuides() {
      const g = document.getElementById('guidesLayer');
      if (g) g.innerHTML = '';
    }
    function computeSmartSnap(dragCard, candX, candY) {
      const b = getBox(dragCard);
      const w = b.w, h = b.h;
      const thresh = Math.max(5, Math.min(8, 6 / Math.min(1, view.scale)));
      let bestDx = null, bestDy = null, bestAbsX = thresh + 1, bestAbsY = thresh + 1;
      let guideX = null, guideY = null;
      const others = getVisibleCards().filter(o => o.id !== dragCard.id);
      const dragXs = [candX, candX + w / 2, candX + w];
      const dragYs = [candY, candY + h / 2, candY + h];
      others.forEach(o => {
        const ob = getBox(o);
        const oxs = [ob.x, ob.cx, ob.x + ob.w];
        const oys = [ob.y, ob.cy, ob.y + ob.h];
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            const diffX = oxs[j] - dragXs[i];
            if (Math.abs(diffX) < bestAbsX) {
              bestAbsX = Math.abs(diffX); bestDx = diffX;
              guideX = { x: oxs[j], y1: Math.min(candY, ob.y) - 18, y2: Math.max(candY + h, ob.y + ob.h) + 18, isCenter: i === 1 && j === 1 };
            }
            const diffY = oys[j] - dragYs[i];
            if (Math.abs(diffY) < bestAbsY) {
              bestAbsY = Math.abs(diffY); bestDy = diffY;
              guideY = { y: oys[j], x1: Math.min(candX, ob.x) - 18, x2: Math.max(candX + w, ob.x + ob.w) + 18, isCenter: i === 1 && j === 1 };
            }
          }
        }
      });
      const fx = bestDx !== null ? Math.round(candX + bestDx) : candX;
      const fy = bestDy !== null ? Math.round(candY + bestDy) : candY;
      const g = document.getElementById('guidesLayer');
      if (g) {
        const lines = [];
        if (guideX) lines.push(`<line class="guide-line ${guideX.isCenter ? 'center' : ''}" x1="${guideX.x}" y1="${guideX.y1}" x2="${guideX.x}" y2="${guideX.y2}" />`);
        if (guideY) lines.push(`<line class="guide-line ${guideY.isCenter ? 'center' : ''}" x1="${guideY.x1}" y1="${guideY.y}" x2="${guideY.x2}" y2="${guideY.y}" />`);
        g.innerHTML = lines.join('');
      }
      return { x: fx, y: fy };
    }
    window.toggleAlignPop = e => {
      if (e) e.stopPropagation();
      const pop = document.getElementById('mbAlignPop');
      if (pop) pop.classList.toggle('hidden');
    };
    function getAlignTargets() {
      const items = [];
      selectedCardIds.forEach(id => {
        const c = state.cards.find(x => x.id === id);
        if (c && !c.locked) { const b = getBox(c); items.push({ kind: 'card', obj: c, x: b.x, y: b.y, w: b.w, h: b.h }); }
      });
      if (!items.length) {
        selectedFrameIds.forEach(id => {
          const f = state.frames.find(x => x.id === id);
          if (f && !f.locked) items.push({ kind: 'frame', obj: f, x: f.x, y: f.y, w: f.w, h: f.h });
        });
      }
      return items;
    }
    window.alignSelected = dir => {
      const ap = document.getElementById('mbAlignPop'); if (ap) ap.classList.add('hidden');
      const items = getAlignTargets();
      if (items.length < 2) { toast('请至少框选 2 个未锁定元素再对齐'); return; }
      saveState();
      const minX = Math.min(...items.map(i => i.x)), maxX = Math.max(...items.map(i => i.x + i.w));
      const minY = Math.min(...items.map(i => i.y)), maxY = Math.max(...items.map(i => i.y + i.h));
      const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
      items.forEach(it => {
        if (dir === 'left') it.obj.x = Math.round(minX);
        else if (dir === 'cx') it.obj.x = Math.round(midX - it.w / 2);
        else if (dir === 'right') it.obj.x = Math.round(maxX - it.w);
        else if (dir === 'top') it.obj.y = Math.round(minY);
        else if (dir === 'cy') it.obj.y = Math.round(midY - it.h / 2);
        else if (dir === 'bottom') it.obj.y = Math.round(maxY - it.h);
      });
      persistOnly(); renderAll(); updateMultiBar();
      toast(`已对齐 ${items.length} 个元素`);
    };
    window.distributeSelected = axis => {
      const ap = document.getElementById('mbAlignPop'); if (ap) ap.classList.add('hidden');
      const items = getAlignTargets();
      if (items.length < 3) { toast('等距分布需要至少选中 3 个未锁定元素'); return; }
      saveState();
      if (axis === 'h') {
        items.sort((a, b) => a.x - b.x);
        const totalW = items.reduce((s, it) => s + it.w, 0);
        const span = (items[items.length - 1].x + items[items.length - 1].w) - items[0].x;
        const gap = Math.max(16, (span - totalW) / (items.length - 1));
        let cur = items[0].x;
        items.forEach(it => { it.obj.x = Math.round(cur); cur += it.w + gap; });
      } else {
        items.sort((a, b) => a.y - b.y);
        const totalH = items.reduce((s, it) => s + it.h, 0);
        const span = (items[items.length - 1].y + items[items.length - 1].h) - items[0].y;
        const gap = Math.max(16, (span - totalH) / (items.length - 1));
        let cur = items[0].y;
        items.forEach(it => { it.obj.y = Math.round(cur); cur += it.h + gap; });
      }
      persistOnly(); renderAll(); updateMultiBar();
      toast(`已完成 ${items.length} 个元素${axis === 'h' ? '水平' : '垂直'}等距排列`);
    };
    window.tidyGridSelected = () => {
      const ap = document.getElementById('mbAlignPop'); if (ap) ap.classList.add('hidden');
      const items = getAlignTargets();
      if (items.length < 2) { toast('请至少框选 2 个未锁定元素'); return; }
      saveState();
      items.sort((a, b) => (Math.floor(a.y / 90) - Math.floor(b.y / 90)) || (a.x - b.x));
      const startX = Math.min(...items.map(i => i.x)), startY = Math.min(...items.map(i => i.y));
      const cols = Math.max(2, Math.min(4, Math.ceil(Math.sqrt(items.length))));
      const colW = Math.max(...items.map(i => i.w)) + 22;
      let curY = startY;
      for (let r = 0; r < items.length; r += cols) {
        const rowItems = items.slice(r, r + cols);
        let rowH = 0;
        rowItems.forEach((it, ci) => {
          it.obj.x = Math.round(startX + ci * colW);
          it.obj.y = Math.round(curY);
          rowH = Math.max(rowH, it.h);
        });
        curY += rowH + 20;
      }
      persistOnly(); renderAll(); updateMultiBar();
      toast(`已将 ${items.length} 个元素整理为 ${cols} 列整齐网格`);
    };

    /* --- Feature 4A: Left Collapsible Outline --- */
    const outlineExpanded = new Set();
    window.toggleOutlinePanel = force => {
      const panel = document.getElementById('outlinePanel'), btn = document.getElementById('outlineToggleBtn');
      if (!panel) return;
      const show = typeof force === 'boolean' ? force : panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !show);
      if (btn) btn.classList.toggle('outline-active', show);
      if (show) renderOutline();
    };
    window.expandAllOutline = flag => {
      outlineExpanded.clear();
      if (flag) state.frames.forEach(f => outlineExpanded.add(f.id));
      renderOutline();
    };
    window.toggleOutlineFrame = fid => {
      if (outlineExpanded.has(fid)) outlineExpanded.delete(fid); else outlineExpanded.add(fid);
      renderOutline();
    };
    window.jumpToOutlineFrame = fid => {
      setSingleFrameSelection(fid); renderFrames(); renderCards(); focusFrameSmooth(fid);
    };
    window.jumpToOutlineCard = cid => {
      setSingleCardSelection(cid); renderFrames(); renderCards(); focusCardSmooth(cid);
    };
    function renderOutline() {
      const panel = document.getElementById('outlinePanel'), body = document.getElementById('outlineBody');
      if (!panel || !body || panel.classList.contains('hidden')) return;
      const q = (document.getElementById('outlineSearch')?.value || '').trim().toLowerCase();
      const vis = getVisibleCards();
      const sortedFrames = [...state.frames].sort((a, b) => (Math.floor((a.y || 0) / 260) - Math.floor((b.y || 0) / 260)) || ((a.x || 0) - (b.x || 0)));
      const parts = [];
      sortedFrames.forEach(f => {
        const hx = normalizeHex(f.color || '#64748B', '#64748B');
        const members = vis.filter(c => c.frameId === f.id).sort((a, b) => (Math.floor((a.y || 0) / 80) - Math.floor((b.y || 0) / 80)) || ((a.x || 0) - (b.x || 0)));
        const matchedMembers = q ? members.filter(c => (c.title || '').toLowerCase().includes(q) || (c.body || '').toLowerCase().includes(q)) : members;
        const frameMatch = !q || (f.title || '').toLowerCase().includes(q) || matchedMembers.length > 0;
        if (!frameMatch) return;
        const openCnt = members.filter(c => c.status === 'open').length;
        const isExp = outlineExpanded.has(f.id) || (!!q && matchedMembers.length > 0);
        parts.push(`
          <div class="ol-frame-row" onclick="jumpToOutlineFrame('${f.id}')">
            <button type="button" class="ol-exp-btn" onclick="event.stopPropagation(); toggleOutlineFrame('${f.id}')" title="${isExp ? '收起' : '展开'}">${isExp ? '▾' : '▸'}</button>
            <span class="ol-dot" style="background:${hx};"></span>
            <span class="ol-title" title="${esc(f.title)}">${esc(f.title)}</span>
            ${openCnt ? `<span style="font-size:10px; padding:0 5px; border-radius:99px; background:#FEF2F2; color:#DC2626; font-weight:800;">${openCnt}</span>` : ''}
            <span class="ol-cnt">${members.length}</span>
            <button type="button" class="ol-lock-btn" onclick="event.stopPropagation(); toggleFrameLock('${f.id}')" title="${f.locked ? '点击解锁' : '点击锁定'}">${wbIcon(f.locked ? 'lock' : 'unlock', 12)}</button>
          </div>`);
        if (isExp && matchedMembers.length) {
          parts.push(`<div class="ol-children">${matchedMembers.map(c => {
            const icoName = c.kind === 'text' ? 'banner' : c.kind === 'timeline' ? 'timeline' : c.kind === 'todo' ? 'todo' : c.kind === 'gantt' ? 'gantt' : c.kind === 'file' ? 'paperclip' : c.kind === 'table' ? 'table' : c.kind === 'flow' ? 'flow' : c.kind === 'image' ? 'image' : c.kind === 'note' ? 'note' : c.status === 'confirmed' ? 'check-circle' : c.status === 'open' ? 'alert-circle' : 'card'; const ico = wbIcon(icoName, 12);
            return `<div class="ol-item ${c.kind === 'text' ? 'is-banner' : ''}" onclick="jumpToOutlineCard('${c.id}')" title="${esc(c.title || '未命名')}"><span>${ico}</span><span class="ol-title">${esc(c.title || '未命名')}</span>${c.locked ? `<span>${wbIcon('lock', 11)}</span>` : ''}</div>`;
          }).join('')}</div>`);
        }
      });
      const freeCards = vis.filter(c => !c.frameId && (!q || (c.title || '').toLowerCase().includes(q)));
      if (freeCards.length) {
        parts.push(`<div class="dec-sec-lbl" style="margin-top:6px;">分区外元素 (${freeCards.length})</div>`);
        freeCards.slice(0, 30).forEach(c => {
          parts.push(`<div class="ol-item" onclick="jumpToOutlineCard('${c.id}')"><span>•</span><span class="ol-title">${esc(c.title || '未命名')}</span>${c.locked ? `<span>${wbIcon('lock', 11)}</span>` : ''}</div>`);
        });
      }
      body.innerHTML = parts.join('') || '<div style="padding:18px; text-align:center; font-size:12px; color:var(--muted);">暂无匹配的分区或元素</div>';
    }

    /* --- Feature 4B: Bottom-Right Minimap (Adaptive Aspect Ratio + Retina Crisp Rendering) --- */
    let minimapRaf = 0, minimapBounds = null, minimapDragging = false, minimapHoverFrameId = null;
    window.toggleMinimap = () => {
      const box = document.getElementById('minimapBox'), btn = document.getElementById('minimapToggleBtn');
      const tip = document.getElementById('minimapHoverTip');
      if (!box) return;
      const coll = box.classList.toggle('collapsed');
      if (coll) { box.style.width = ''; if (tip) tip.classList.add('hidden'); }
      if (btn) btn.textContent = coll ? '+' : '−';
      if (!coll) scheduleMinimapDraw();
    };
    function scheduleMinimapDraw() {
      if (minimapRaf) return;
      minimapRaf = requestAnimationFrame(() => { minimapRaf = 0; drawMinimap(); });
    }
    function drawRoundRect(ctx, x, y, w, h, r) {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }
    function drawMinimap() {
      const box = document.getElementById('minimapBox'), cv = document.getElementById('minimapCanvas');
      if (!box || !cv || box.classList.contains('collapsed')) return;
      const vis = getVisibleCards();
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      state.frames.forEach(f => { minX = Math.min(minX, f.x); minY = Math.min(minY, f.y); maxX = Math.max(maxX, f.x + f.w); maxY = Math.max(maxY, f.y + f.h); });
      vis.forEach(c => { const b = getBox(c); minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); });
      if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 1200; maxY = 800; }
      const rawW = Math.max(200, maxX - minX), rawH = Math.max(200, maxY - minY);
      const padW = Math.max(120, rawW * 0.04), padH = Math.max(120, rawH * 0.04);
      minX -= padW; minY -= padH; maxX += padW; maxY += padH;
      const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
      const ar = bw / bh;

      // Adapt minimap canvas aspect ratio to match the board layout (portrait for tall boards, landscape for wide boards)
      let cssW, cssH;
      if (ar < 0.85) {
        cssH = 224;
        cssW = Math.max(114, Math.min(204, Math.round(cssH * ar) + 18));
      } else if (ar > 1.2) {
        cssW = 216;
        cssH = Math.max(108, Math.min(182, Math.round(cssW / ar) + 14));
      } else {
        cssW = 176;
        cssH = Math.max(128, Math.min(204, Math.round(cssW / ar)));
      }
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pxW = Math.round(cssW * dpr), pxH = Math.round(cssH * dpr);
      if (cv.width !== pxW || cv.height !== pxH) { cv.width = pxW; cv.height = pxH; }
      cv.style.width = cssW + 'px';
      cv.style.height = cssH + 'px';
      box.style.width = cssW + 'px';

      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      // Subtle architectural dot grid background
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.fillStyle = '#E2E8F0';
      for (let gx = 8; gx < cssW; gx += 12) {
        for (let gy = 8; gy < cssH; gy += 12) ctx.fillRect(gx, gy, 1, 1);
      }

      const pad = 7;
      const scale = Math.min((cssW - pad * 2) / bw, (cssH - pad * 2) / bh);
      const offX = (cssW - bw * scale) / 2 - minX * scale;
      const offY = (cssH - bh * scale) / 2 - minY * scale;
      minimapBounds = { scale, offX, offY, cssW, cssH };

      // 1. Frames (clean soft regions with subtle top accent bar)
      state.frames.forEach(f => {
        const hx = normalizeHex(f.color || '#64748B', '#64748B');
        const rx = f.x * scale + offX, ry = f.y * scale + offY;
        const rw = Math.max(4, f.w * scale), rh = Math.max(4, f.h * scale);
        const isHov = minimapHoverFrameId === f.id;
        drawRoundRect(ctx, rx, ry, rw, rh, 2.5);
        ctx.fillStyle = hexRgba(hx, isHov ? 0.22 : 0.11);
        ctx.fill();
        ctx.strokeStyle = hexRgba(hx, isHov ? 0.9 : 0.45);
        ctx.lineWidth = isHov ? 1.25 : 0.85;
        ctx.stroke();
        // Top accent strip
        ctx.fillStyle = hexRgba(hx, isHov ? 0.85 : 0.55);
        ctx.fillRect(rx + 0.5, ry + 0.5, Math.max(2, rw - 1), Math.min(2.2, rh * 0.25));
      });

      // 2. Cards (proportional, clean muted blocks without noisy overlap)
      const filtOn = isFilterActive();
      vis.forEach(c => {
        const b = getBox(c);
        const hit = !filtOn || cardMatchesFilter(c);
        const isSel = isCardSelected(c.id);
        const hx = normalizeHex(c.color || getStatusDefaultColor(c.status), '#64748B');
        const rx = b.x * scale + offX, ry = b.y * scale + offY;
        const rw = Math.max(1.8, b.w * scale), rh = Math.max(1.6, b.h * scale);
        if (isSel) ctx.fillStyle = '#2563EB';
        else if (!hit) ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
        else if (c.kind === 'text') ctx.fillStyle = hexRgba(hx, 0.82);
        else ctx.fillStyle = hexRgba(hx, 0.52);
        ctx.fillRect(rx, ry, rw, rh);
      });

      // 3. Current Viewport Lens (crisp blue frame with subtle white halo)
      const vp1 = screenToWorld(0, 0), vp2 = screenToWorld(window.innerWidth, window.innerHeight);
      const rawVx = vp1.x * scale + offX, rawVy = vp1.y * scale + offY;
      const rawVw = (vp2.x - vp1.x) * scale, rawVh = (vp2.y - vp1.y) * scale;
      const vx = Math.max(1.5, Math.min(cssW - 11.5, rawVx));
      const vy = Math.max(1.5, Math.min(cssH - 9.5, rawVy));
      const vw = Math.max(10, Math.min(cssW - 3, rawVw));
      const vh = Math.max(8, Math.min(cssH - 3, rawVh));
      drawRoundRect(ctx, vx, vy, vw, vh, 3);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = 1.45;
      ctx.stroke();
    }
    (function initMinimapEvents() {
      const cv = document.getElementById('minimapCanvas');
      const tip = document.getElementById('minimapHoverTip');
      if (!cv) return;
      const eventToWorld = e => {
        if (!minimapBounds) return null;
        const rect = cv.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        return {
          wx: (cx - minimapBounds.offX) / minimapBounds.scale,
          wy: (cy - minimapBounds.offY) / minimapBounds.scale,
          cy
        };
      };
      const panFromEvent = e => {
        const pt = eventToWorld(e); if (!pt) return;
        view.x = window.innerWidth / 2 - pt.wx * view.scale;
        view.y = window.innerHeight / 2 - pt.wy * view.scale;
        applyTransform();
      };
      const updateHover = e => {
        const pt = eventToWorld(e);
        if (!pt || !tip) return;
        const hitF = state.frames.find(f => pt.wx >= f.x && pt.wx <= f.x + f.w && pt.wy >= f.y && pt.wy <= f.y + f.h);
        const nextId = hitF ? hitF.id : null;
        if (nextId !== minimapHoverFrameId) { minimapHoverFrameId = nextId; scheduleMinimapDraw(); }
        if (hitF) {
          tip.textContent = hitF.title || '分区';
          tip.style.top = Math.max(24, Math.min((minimapBounds.cssH || 180) + 6, pt.cy + 14)) + 'px';
          tip.classList.remove('hidden');
        } else {
          tip.classList.add('hidden');
        }
      };
      cv.addEventListener('pointerdown', e => { e.stopPropagation(); minimapDragging = true; panFromEvent(e); try { cv.setPointerCapture(e.pointerId); } catch {} });
      cv.addEventListener('pointermove', e => { if (minimapDragging) panFromEvent(e); updateHover(e); });
      cv.addEventListener('pointerleave', () => {
        if (tip) tip.classList.add('hidden');
        if (minimapHoverFrameId) { minimapHoverFrameId = null; scheduleMinimapDraw(); }
      });
      window.addEventListener('pointerup', () => { minimapDragging = false; });
    })();

    /* --- Feature 3: Right Decision / Sign-off Drawer --- */
    let decTab = 'open', decExpandedCardId = null;
    window.toggleDecisionDrawer = force => {
      const dr = document.getElementById('decisionDrawer'), btn = document.getElementById('decisionDrawerBtn');
      if (!dr) return;
      const show = typeof force === 'boolean' ? force : dr.classList.contains('hidden');
      dr.classList.toggle('hidden', !show);
      if (btn) btn.classList.toggle('drawer-active', show);
      if (show) renderDecisionDrawer();
    };
    window.setDecisionTab = tab => {
      decTab = tab;
      document.querySelectorAll('.dec-tab').forEach(b => b.classList.toggle('active', b.dataset.dtab === tab));
      renderDecisionDrawer();
    };
    window.toggleDecisionForm = cid => {
      decExpandedCardId = decExpandedCardId === cid ? null : cid;
      renderDecisionDrawer();
    };
    window.confirmCardDecision = cid => {
      if (editingCardId) commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      const txtEl = document.getElementById('decTxt-' + cid);
      const byEl = document.getElementById('decBy-' + cid);
      const dateEl = document.getElementById('decDate-' + cid);
      const conclusion = (txtEl ? txtEl.value : '').trim();
      const by = (byEl ? byEl.value : '').trim() || '我';
      const dt = (dateEl ? dateEl.value : '').trim() || todayStr();
      try { wbStoreSet('wb_pref_decider', by); } catch {}
      saveState();
      c.status = 'confirmed';
      c.color = getStatusDefaultColor('confirmed');
      c.decision = { text: conclusion || '已评审确认按当前口径执行', by, date: dt };
      const stamp = `✅ **拍板结论**（${dt} · ${by}）：${c.decision.text}`;
      c.body = c.body ? (c.body.trimEnd() + '\n---\n' + stamp) : stamp;
      decExpandedCardId = null;
      persistOnly(); renderAll();
      toast(`已拍板确认「${c.title || '卡片'}」并自动翻绿留痕`);
    };
    window.markCardDiscussing = cid => {
      if (editingCardId) commitInlineEdit();
      const c = state.cards.find(x => x.id === cid); if (!c) return;
      saveState(); c.status = 'discussing'; c.color = getStatusDefaultColor('discussing');
      persistOnly(); renderAll();
      toast(`已标记「${c.title || '卡片'}」为讨论中`);
    };
    window.copyConfirmedDecisionsMd = () => {
      const conf = state.cards.filter(c => c.status === 'confirmed');
      if (!conf.length) { toast('目前还没有已拍板确认的卡片'); return; }
      const fmap = Object.fromEntries(state.frames.map(f => [f.id, f.title]));
      const lines = [`# 已拍板确认决策汇总（${todayStr()}）`, '', '| # | 所属分区 | 主题 | 对接方 | 拍板结论 / 摘要 | 拍板人与日期 |', '|---|---|---|---|---|---|'];
      conf.forEach((c, i) => {
        const dec = c.decision || {};
        const summary = (dec.text || (c.body || '').replace(/\n+/g, ' ').slice(0, 80) || '-').replace(/\|/g, '\\|');
        const who = dec.by ? `${dec.by} (${dec.date || ''})` : '-';
        lines.push(`| ${i + 1} | ${escMdCell(fmap[c.frameId] || '未分区')} | ${escMdCell(c.title || '未命名')} | ${escMdCell(c.owner || '-')} | ${summary} | ${who} |`);
      });
      const md = lines.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(md).then(() => toast(`已复制 ${conf.length} 条已拍板汇总 Markdown`));
      else dl(md, `已拍板决策汇总_${todayStr()}.md`, 'text/markdown');
    };
    function escMdCell(s) { return String(s || '').replace(/\|/g, '\\|').replace(/\n/g, ' '); }
    function renderDecisionDrawer() {
      const dr = document.getElementById('decisionDrawer'), body = document.getElementById('decisionBody');
      if (!dr || !body || dr.classList.contains('hidden')) return;
      const cards = state.cards.filter(c => c.kind !== 'text' && c.kind !== 'image');
      const openList = cards.filter(c => c.status === 'open' || c.status === 'discussing');
      const qList = cards.filter(c => getCardQuestionCount(c) > 0);
      const confList = cards.filter(c => c.status === 'confirmed');
      const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      setTxt('decCntOpen', openList.length); setTxt('decCntQ', qList.length); setTxt('decCntConf', confList.length);

      const owSel = document.getElementById('decOwnerSel');
      if (owSel) {
        const prev = owSel.value;
        const owners = getAllOwnerTokens();
        owSel.innerHTML = '<option value="">全部对接方</option>' + owners.map(o => `<option value="${esc(o)}" ${o === prev ? 'selected' : ''}>${esc(o)}</option>`).join('');
      }
      const q = (document.getElementById('decSearch')?.value || '').trim().toLowerCase();
      const ow = (owSel ? owSel.value : '').toLowerCase();
      const base = decTab === 'open' ? openList : (decTab === 'q' ? qList : confList);
      const filtered = base.filter(c => {
        if (ow && !String(c.owner || '').toLowerCase().includes(ow)) return false;
        if (q && !(c.title || '').toLowerCase().includes(q) && !(c.body || '').toLowerCase().includes(q) && !(c.owner || '').toLowerCase().includes(q)) return false;
        return true;
      });
      if (!filtered.length) {
        body.innerHTML = `<div style="padding:28px 12px; text-align:center; font-size:12.5px; color:var(--muted);">${decTab === 'confirmed' ? '暂无已拍板项，去「待确认」拍板第一条吧' : '🎉 当前条件下没有待处理条目'}</div>`;
        return;
      }
      const fmap = Object.fromEntries(state.frames.map(f => [f.id, f.title]));
      const groups = new Map();
      filtered.forEach(c => {
        const g = fmap[c.frameId] || '其他独立内容';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(c);
      });
      const defaultDecider = (() => { try { return wbStoreGet('wb_pref_decider') || '我'; } catch { return '我'; } })();
      const html = [];
      groups.forEach((list, secName) => {
        html.push(`<div class="dec-sec-lbl">${esc(secName)}（${list.length}）</div>`);
        list.forEach(c => {
          const st = STATUS_MAP[c.status] || STATUS_MAP.idea;
          const qs = Array.from(new Set([c.title, c.body].flatMap(extractQuestionSentences))).slice(0, 4);
          const isExp = decExpandedCardId === c.id;
          html.push(`
            <div class="dec-card ${c.status === 'confirmed' ? 'confirmed' : ''}">
              <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:6px; cursor:pointer;" onclick="jumpToOutlineCard('${c.id}')">
                <div style="min-width:0;">
                  <div style="font-size:12.5px; font-weight:800; color:var(--ink); line-height:1.35;">${esc(c.title || '未命名')}</div>
                  <div style="font-size:11px; color:var(--muted); margin-top:2px;">${c.owner ? '对接：' + esc(c.owner) + ' · ' : ''}<span style="color:${st.color}; font-weight:800;">${renderStatusBadge(st)}</span></div>
                </div>
                <div style="display:flex; gap:4px; flex-shrink:0;">
                  ${c.status !== 'confirmed' ? `<button type="button" class="tiny-btn" style="background:#ECFDF5; color:#047857; border-color:#6EE7B7;" onclick="event.stopPropagation(); toggleDecisionForm('${c.id}')">${wbIcon('zap', 11)}<span>拍板</span></button>` : `<button type="button" class="tiny-btn" onclick="event.stopPropagation(); toggleDecisionForm('${c.id}')">补充</button>`}
                </div>
              </div>
              ${qs.length ? `<div class="dec-q-list">${qs.map(qtxt => `<div class="dec-q-item">${esc(qtxt)}</div>`).join('')}</div>` : ''}
              ${c.decision ? `<div style="font-size:11.5px; color:#065F46; background:#DCFCE7; padding:5px 8px; border-radius:7px;"><strong>结论：</strong>${esc(c.decision.text)} <span style="opacity:0.75;">（${esc(c.decision.date)} · ${esc(c.decision.by)}）</span></div>` : ''}
              ${isExp ? `
                <div class="dec-form" onclick="event.stopPropagation()">
                  <textarea id="decTxt-${c.id}" rows="2" placeholder="输入最终拍板结论（如：按 V1 方案执行，周五前完成联调验收）...">${esc(c.decision ? c.decision.text : '')}</textarea>
                  <div style="display:flex; gap:6px;">
                    <input id="decBy-${c.id}" type="text" value="${esc(defaultDecider)}" placeholder="拍板人" />
                    <input id="decDate-${c.id}" type="date" value="${todayStr()}" style="width:132px; flex-shrink:0;" />
                  </div>
                  <div style="display:flex; justify-content:flex-end; gap:6px;">
                    <button type="button" class="tiny-btn" onclick="markCardDiscussing('${c.id}')">${wbIcon('message-circle', 12)}<span>标为讨论中</span></button>
                    <button type="button" class="tbtn primary" style="padding:4px 11px; font-size:11.5px;" onclick="confirmCardDecision('${c.id}')">${wbIcon('check-circle', 12)}<span>拍板确认</span></button>
                  </div>
                </div>` : ''}
            </div>`);
        });
      });
      body.innerHTML = html.join('');
    }

    /* --- Feature 2: Presentation / Slide Route Mode --- */
    const presentState = { active: false, slides: [], idx: 0, savedView: null };
    function buildPresentationSlides() {
      const frames = state.frames.filter(f => !f.hideInPresent);
      frames.sort((a, b) => {
        const ao = typeof a.slideOrder === 'number' ? a.slideOrder : 1e9;
        const bo = typeof b.slideOrder === 'number' ? b.slideOrder : 1e9;
        if (ao !== bo) return ao - bo;
        return (Math.floor((a.y || 0) / 260) - Math.floor((b.y || 0) / 260)) || ((a.x || 0) - (b.x || 0));
      });
      return frames.map(f => ({ kind: 'frame', id: f.id, title: f.title || '未命名分区', box: { minX: f.x, minY: f.y - 42, maxX: f.x + f.w, maxY: f.y + f.h } }));
    }
    window.startPresentation = (startIdx = 0) => {
      commitInlineEdit(); closeFilterPopover(); closeTopMoreMenu();
      const slides = buildPresentationSlides();
      if (!slides.length) { toast('请先至少创建一个分区，演示模式将按分区依次播放'); return; }
      presentState.active = true;
      presentState.slides = slides;
      presentState.idx = Math.max(0, Math.min(slides.length - 1, startIdx));
      presentState.savedView = { x: view.x, y: view.y, scale: view.scale };
      clearSelection(true);
      document.body.classList.add('present-mode');
      document.getElementById('presentHud').classList.remove('hidden');
      document.getElementById('presentRoutePop').classList.add('hidden');
      goPresentSlide(presentState.idx);
      toast('已进入演示模式：按 ← / → 或空格键切换分区，Esc 退出');
    };
    window.goPresentSlide = idx => {
      if (!presentState.active || !presentState.slides.length) return;
      presentState.idx = Math.max(0, Math.min(presentState.slides.length - 1, idx));
      const s = presentState.slides[presentState.idx];
      const btn = document.getElementById('presentTitleBtn');
      if (btn) btn.textContent = `${presentState.idx + 1} / ${presentState.slides.length} · ${s.title}`;
      smoothPanToBox(s.box.minX, s.box.minY, s.box.maxX, s.box.maxY, 72, 1.12);
      renderPresentRoutePop();
    };
    window.presentStep = delta => {
      if (!presentState.active) return;
      const next = presentState.idx + delta;
      if (next < 0) { toast('已经是第一页'); return; }
      if (next >= presentState.slides.length) { toast('已到最后一页，按 Esc 退出演示'); return; }
      goPresentSlide(next);
    };
    window.togglePresentRoutePop = () => {
      const pop = document.getElementById('presentRoutePop'); if (!pop) return;
      pop.classList.toggle('hidden');
      if (!pop.classList.contains('hidden')) renderPresentRoutePop();
    };
    window.movePresentSlideOrder = (idx, dir) => {
      const target = idx + dir;
      if (target < 0 || target >= presentState.slides.length) return;
      const arr = presentState.slides;
      [arr[idx], arr[target]] = [arr[target], arr[idx]];
      arr.forEach((s, i) => { const f = state.frames.find(x => x.id === s.id); if (f) f.slideOrder = i; });
      persistOnly();
      if (presentState.idx === idx) presentState.idx = target;
      else if (presentState.idx === target) presentState.idx = idx;
      goPresentSlide(presentState.idx);
    };
    function renderPresentRoutePop() {
      const pop = document.getElementById('presentRoutePop'); if (!pop || pop.classList.contains('hidden')) return;
      pop.innerHTML = `<div style="font-size:11.5px; color:#94A3B8; font-weight:800; padding:2px 4px 5px; display:flex; justify-content:space-between;"><span>🎬 汇报路线（可点 ↑↓ 调顺序）</span><span>共 ${presentState.slides.length} 页</span></div>`
        + presentState.slides.map((s, i) => `
          <div class="pr-route-row ${i === presentState.idx ? 'active' : ''}" onclick="goPresentSlide(${i})">
            <span style="opacity:0.75; width:20px;">${i + 1}.</span>
            <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(s.title)}</span>
            <button type="button" class="pr-ord-btn" onclick="event.stopPropagation(); movePresentSlideOrder(${i},-1)" title="前移">↑</button>
            <button type="button" class="pr-ord-btn" onclick="event.stopPropagation(); movePresentSlideOrder(${i},1)" title="后移">↓</button>
          </div>`).join('');
    }
    window.togglePresentFullscreen = () => {
      try {
        if (!document.fullscreenElement) document.documentElement.requestFullscreen();
        else document.exitFullscreen();
      } catch { toast('当前浏览器环境不支持全屏 API'); }
    };
    window.exitPresentation = () => {
      if (!presentState.active) return;
      presentState.active = false;
      document.body.classList.remove('present-mode');
      document.getElementById('presentHud').classList.add('hidden');
      document.getElementById('presentRoutePop').classList.add('hidden');
      try { if (document.fullscreenElement) document.exitFullscreen(); } catch {}
      if (presentState.savedView) {
        view.x = presentState.savedView.x; view.y = presentState.savedView.y; view.scale = presentState.savedView.scale;
        applyTransform();
      }
    };

    document.addEventListener('keydown', (e) => {
      if (presentState.active) {
        if (e.key === 'Escape') { e.preventDefault(); exitPresentation(); return; }
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.code === 'Space') { e.preventDefault(); presentStep(1); return; }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); presentStep(-1); return; }
        if (e.key === 'Home') { e.preventDefault(); goPresentSlide(0); return; }
        if (e.key === 'End') { e.preventDefault(); goPresentSlide(presentState.slides.length - 1); return; }
        return;
      }
      if (!recordingActionId && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        manualSaveBoard();
        return;
      }
      if (recordingActionId) {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { recordingActionId = null; renderKeybindEditor(); return; }
        if (e.key === 'Backspace' || e.key === 'Delete') { clearShortcut(recordingActionId); return; }
        const combo = eventToKeyCombo(e);
        if (!combo) return;
        const targetId = recordingActionId;
        let conflictName = '';
        Object.keys(keyConfig.bindings).forEach(k => {
          if (k !== targetId && keyConfig.bindings[k] === combo) {
            keyConfig.bindings[k] = '';
            conflictName = findActionMeta(k).name;
          }
        });
        keyConfig.bindings[targetId] = combo;
        keyConfig.custom = !isConfigMatchingPreset(keyConfig.preset);
        recordingActionId = null;
        saveKeyConfig(); renderKeybindEditor();
        toast(`已将「${findActionMeta(targetId).name}」设为 ${formatKeyDisplay(combo)}${conflictName ? `（已自动释放「${conflictName}」）` : ''}`);
        return;
      }
      if (editingCardId || ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName) || document.activeElement.isContentEditable) return;
      if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { spacePanning = true; viewport.classList.add('mode-hand'); } return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        const hasTxtSel = window.getSelection && window.getSelection().toString().trim().length > 0;
        if (!hasTxtSel && (selectedCardIds.size || selectedFrameIds.size || selectedCardId || selectedFrameId)) {
          e.preventDefault(); copySelectedToClipboard(); return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') {
        if (wbClipboard && (wbClipboard.cards.length || wbClipboard.frames.length)) {
          setTimeout(() => { if (Date.now() - lastPasteHandledAt > 80) { lastPasteHandledAt = Date.now(); pasteFromClipboard(); } }, 45);
          return;
        }
      }
      const combo = eventToKeyCombo(e);
      if (combo) {
        const matched = Object.keys(keyConfig.bindings).find(act => keyConfig.bindings[act] === combo);
        if (matched) { e.preventDefault(); runShortcutAction(matched); return; }
      }
      if (e.key === 'Tab' && selectedCardId) { e.preventDefault(); addChildToSelected(); }
      else if (e.key === 'Enter' && selectedCardId) { const c = state.cards.find(x => x.id === selectedCardId); if (c && c.parentId) { e.preventDefault(); addSiblingNode(selectedCardId); } }
      else if (e.key === 'Escape') { clearJumpSpotlight(); closeFilterPopover(); const ap = document.getElementById('mbAlignPop'); if (ap) ap.classList.add('hidden'); closePdfPreview(); closePdfExportModal(); closeWorkspaceModal(); closeTodoHeadModal(); closeTodoItemModal(); closeTimelineHeadModal(); closeTimelineNodeModal(); closeFilePreview(); closeSlashMenu(); closeBadgePopover(); closeHelpModal(); closeCardModal(); closeNoteModal(); closeTextModal(); closeFlowModal(); closeTableModal(); closeFrameModal(); closeEdgeModal(); closeGanttTaskModal(); closeGanttHeadModal(); document.getElementById('lightbox').classList.add('hidden'); clearSelection(true); setTool('select'); }
      else if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key) && (selectedCardIds.size || selectedFrameIds.size)) {
        e.preventDefault();
        const step = e.shiftKey ? 24 : 6;
        const dx = e.key === 'ArrowLeft' ? -step : (e.key === 'ArrowRight' ? step : 0);
        const dy = e.key === 'ArrowUp' ? -step : (e.key === 'ArrowDown' ? step : 0);
        saveState('nudge');
        selectedCardIds.forEach(id => { const c = state.cards.find(x => x.id === id); if (c && !c.locked) { c.x += dx; c.y += dy; } });
        selectedFrameIds.forEach(id => { const f = state.frames.find(x => x.id === id); if (f && !f.locked) { f.x += dx; f.y += dy; } });
        persistOnly(); renderAll();
      }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && (selectedCardIds.size || selectedFrameIds.size || selectedCardId || selectedFrameId)) {
        e.preventDefault(); deleteSelectedItems();
      }
    });
    document.addEventListener('keyup', (e) => {
      if (e.code === 'Space') { spacePanning = false; if (tool !== 'hand') viewport.classList.remove('mode-hand'); }
    });

    function dl(content, name, type) { const u = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 500); }
    function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(window._wbToast); window._wbToast = setTimeout(() => t.classList.add('hidden'), 2600); }

    loadKeyConfig();
    loadState();
    loadSessionHistory();
    renderAll();
    if (window.Longe && typeof window.Longe.ready === 'function') window.Longe.ready();
    if (!window.Longe?.checking) {
      initSavedProjectDirectory();
    }
    setTimeout(() => {
      fitView();
    }, 60);
    window.addEventListener('resize', () => requestAnimationFrame(renderConnections));
