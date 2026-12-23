/* ══════════════════════════════════════════════
   BOOX E-INK ONLY — Handwritten To-Do Pad + AI Task Organizer
   Only renders when window.ANA_EINK is true (?view=eink / html.eink).
   TV, PC, and colour phone views are completely untouched.
══════════════════════════════════════════════ */
(function () {
  if (!window.ANA_EINK) return;

  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PR_MAP = { high: 5, medium: 3, low: 1 };
  const PILLAR_LABEL = { productivity: 'Work', body: 'Body', 'self-care': 'Self-Care', social: 'Social' };

  function localSplitNotes(raw) {
    const lines = String(raw || '')
      .split(/\r?\n+/)
      .map(l => l.replace(/^\s*(?:[-*•▪︎☐☑✓]+|\d+[.)])\s*/, '').trim())
      .filter(Boolean);
    const seen = new Set();
    const tasks = [];
    for (const line of lines) {
      const k = line.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      let pillar = 'productivity';
      if (/\b(gym|workout|lyfta|lift|run|protein|legs|upper|lower|cardio|creatine|träna|academia)\b/i.test(line)) pillar = 'body';
      else if (/\b(call|text|friend|mom|dad|mama|papa|mamma|pappa|dinner|coffee|fika|message|reply to)\b/i.test(line)) pillar = 'social';
      else if (/\b(rest|sleep|stretch|walk|meditate|break|water|journal|wind down|tea|vila|descansar)\b/i.test(line)) pillar = 'self-care';
      const priority = /[!]|\b(urgent|asap|today|must|deadline|idag|hoje)\b/i.test(line) ? 'high' : 'medium';
      tasks.push({
        title: line.slice(0, 140),
        firstStep: `Start with 2 calm minutes: ${line.slice(0, 50)}`,
        pillar,
        priority,
        estimateMin: 25,
        suggestedStart: null,
        suggestedEnd: null,
      });
      if (tasks.length >= 10) break;
    }
    return {
      source: 'local',
      transcription: lines.join('\n'),
      summary: tasks.length
        ? `Sorted ${tasks.length} note${tasks.length === 1 ? '' : 's'} locally. Connect ANA Hub in setup.html for Gemini Vision handwriting & time-blocking.`
        : 'Type one task per line first.',
      tasks,
    };
  }

  function mount() {
    if (document.getElementById('boox-notes-card')) return;
    const dash = document.querySelector('.dashboard');
    const header = document.querySelector('.dashboard > .header');
    if (!dash || !header) return;

    const card = document.createElement('section');
    card.id = 'boox-notes-card';
    card.className = 'card boox-notes-card';
    card.innerHTML =
      '<div class="bx-head">' +
        '<div class="card-title" style="margin:0;">✍️ Handwritten To-Do</div>' +
        '<div class="bx-tabs" role="tablist">' +
          '<button type="button" class="bx-tab active" data-bx="draw">✍️ Draw</button>' +
          '<button type="button" class="bx-tab" data-bx="text">⌨️ Text</button>' +
        '</div>' +
      '</div>' +
      '<div id="bx-draw-pane">' +
        '<div class="bx-canvas-wrap">' +
          '<canvas id="bx-canvas" aria-label="Handwriting pad for your to-do list"></canvas>' +
        '</div>' +
        '<div class="bx-controls">' +
          '<label class="bx-check"><input type="checkbox" id="bx-pen-only"> Pen only</label>' +
          '<button type="button" class="bx-btn" id="bx-undo">↶ Undo</button>' +
          '<button type="button" class="bx-btn" id="bx-clear">🗑 Clear</button>' +
          '<button type="button" class="bx-btn bx-primary" id="bx-organize-draw">✨ Organize with AI</button>' +
        '</div>' +
      '</div>' +
      '<div id="bx-text-pane" hidden>' +
        '<textarea id="bx-textarea" class="bx-textarea" rows="4" placeholder="Write with your Boox keyboard pen or type one task per line…"></textarea>' +
        '<div class="bx-controls">' +
          '<button type="button" class="bx-btn" id="bx-text-clear">🗑 Clear</button>' +
          '<button type="button" class="bx-btn bx-primary" id="bx-organize-text">✨ Organize with AI</button>' +
        '</div>' +
      '</div>' +
      '<div id="bx-status" class="bx-status" aria-live="polite"></div>' +
      '<div id="bx-results" class="bx-results" hidden></div>';

    header.insertAdjacentElement('afterend', card);
    wireCard(card);
  }

  function wireCard(card) {
    const canvas = card.querySelector('#bx-canvas');
    const ctx = canvas.getContext('2d');
    const penOnlyBox = card.querySelector('#bx-pen-only');
    const statusEl = card.querySelector('#bx-status');
    const resultsEl = card.querySelector('#bx-results');
    const textarea = card.querySelector('#bx-textarea');

    // Strokes stored normalized to canvas CSS width/height so resize/rotate never loses ink
    let strokes = [];
    let current = null;
    let mode = 'draw';
    let lastWidth = 0;
    let lastHeight = 0;

    function setStatus(text) {
      statusEl.textContent = text || '';
    }

    function sizeCanvas() {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(260, Math.round(rect.width || canvas.parentElement.clientWidth || 600));
      const h = 240;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      lastWidth = w;
      lastHeight = h;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw(true);
    }

    function redraw(withGuides) {
      const w = lastWidth || canvas.clientWidth || 600;
      const h = lastHeight || 240;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      if (withGuides) {
        ctx.strokeStyle = '#cccccc';
        ctx.lineWidth = 1;
        for (let y = 48; y < h; y += 48) {
          ctx.beginPath();
          ctx.moveTo(12, y);
          ctx.lineTo(w - 12, y);
          ctx.stroke();
        }
      }

      ctx.strokeStyle = '#000000';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.6;
      for (const s of strokes) {
        if (!s.length) continue;
        ctx.beginPath();
        ctx.moveTo(s[0].nx * w, s[0].ny * h);
        if (s.length === 1) {
          ctx.lineTo(s[0].nx * w + 0.5, s[0].ny * h + 0.5);
        } else {
          for (let i = 1; i < s.length; i++) {
            ctx.lineTo(s[i].nx * w, s[i].ny * h);
          }
        }
        ctx.stroke();
      }
    }

    function exportPngDataUrl() {
      const exportW = Math.min(1200, Math.max(600, Math.round(lastWidth * 1.5)));
      const exportH = Math.round(exportW * (240 / Math.max(260, lastWidth)));
      const off = document.createElement('canvas');
      off.width = exportW;
      off.height = exportH;
      const octx = off.getContext('2d');
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, exportW, exportH);
      octx.strokeStyle = '#000000';
      octx.lineCap = 'round';
      octx.lineJoin = 'round';
      octx.lineWidth = Math.max(3, Math.round(exportW / 240));
      for (const s of strokes) {
        if (!s.length) continue;
        octx.beginPath();
        octx.moveTo(s[0].nx * exportW, s[0].ny * exportH);
        if (s.length === 1) {
          octx.lineTo(s[0].nx * exportW + 1, s[0].ny * exportH + 1);
        } else {
          for (let i = 1; i < s.length; i++) {
            octx.lineTo(s[i].nx * exportW, s[i].ny * exportH);
          }
        }
        octx.stroke();
      }
      return off.toDataURL('image/png');
    }

    function pointFromEvent(ev) {
      const rect = canvas.getBoundingClientRect();
      return {
        nx: Math.min(1, Math.max(0, (ev.clientX - rect.left) / Math.max(1, rect.width))),
        ny: Math.min(1, Math.max(0, (ev.clientY - rect.top) / Math.max(1, rect.height))),
      };
    }

    canvas.addEventListener('pointerdown', ev => {
      if (penOnlyBox.checked && ev.pointerType && ev.pointerType !== 'pen') return;
      ev.preventDefault();
      try { canvas.setPointerCapture(ev.pointerId); } catch {}
      current = [pointFromEvent(ev)];
      strokes.push(current);
      redraw(true);
    });

    canvas.addEventListener('pointermove', ev => {
      if (!current) return;
      if (penOnlyBox.checked && ev.pointerType && ev.pointerType !== 'pen') return;
      ev.preventDefault();
      const pt = pointFromEvent(ev);
      const prev = current[current.length - 1];
      current.push(pt);
      const w = lastWidth || canvas.clientWidth || 600;
      const h = lastHeight || 240;
      ctx.strokeStyle = '#000000';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(prev.nx * w, prev.ny * h);
      ctx.lineTo(pt.nx * w, pt.ny * h);
      ctx.stroke();
    });

    function endStroke() { current = null; }
    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', endStroke);
    canvas.addEventListener('pointerleave', endStroke);

    window.addEventListener('resize', () => {
      if (mode === 'draw') sizeCanvas();
    });

    // Mode switch
    card.querySelectorAll('.bx-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        mode = tab.dataset.bx;
        card.querySelectorAll('.bx-tab').forEach(t => t.classList.toggle('active', t === tab));
        card.querySelector('#bx-draw-pane').hidden = mode !== 'draw';
        card.querySelector('#bx-text-pane').hidden = mode !== 'text';
        setStatus('');
        if (mode === 'draw') sizeCanvas();
      });
    });

    card.querySelector('#bx-undo').addEventListener('click', () => {
      strokes.pop();
      redraw(true);
    });

    card.querySelector('#bx-clear').addEventListener('click', () => {
      strokes = [];
      redraw(true);
      resultsEl.hidden = true;
      resultsEl.innerHTML = '';
      setStatus('');
    });

    card.querySelector('#bx-text-clear').addEventListener('click', () => {
      textarea.value = '';
      resultsEl.hidden = true;
      resultsEl.innerHTML = '';
      setStatus('');
    });

    async function addTaskToTickTick(task) {
      const priority = PR_MAP[task.priority] || 0;
      const tags = [task.pillar || 'productivity', 'boox'];
      const content = [
        task.firstStep ? `First step: ${task.firstStep}` : '',
        task.estimateMin ? `Estimate: ~${task.estimateMin} min` : '',
      ].filter(Boolean).join('\n');

      if (window.ANA_TT && ANA_TT.token()) {
        await ANA_TT.addTask({ title: task.title, content, priority, tags });
        return true;
      }
      if (window.ANA_HUB && ANA_HUB.ready()) {
        await ANA_HUB.call('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({ title: task.title, content, priority, tags }),
        });
        return true;
      }
      throw new Error('Connect TickTick in setup.html first');
    }

    function fmtHm(iso) {
      const m = String(iso || '').match(/T(\d{2}:\d{2})/);
      return m ? m[1] : '';
    }

    function renderResults(data) {
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      if (!tasks.length) {
        resultsEl.hidden = false;
        resultsEl.innerHTML = `<div class="bx-summary">${esc(data.summary || 'No tasks found.')}</div>`;
        return;
      }

      const itemsHtml = tasks.map((t, idx) => {
        const meta = [PILLAR_LABEL[t.pillar] || t.pillar, t.priority, t.estimateMin ? `~${t.estimateMin}m` : ''].filter(Boolean).join(' · ');
        const slot = t.suggestedStart && t.suggestedEnd ? `${fmtHm(t.suggestedStart)}–${fmtHm(t.suggestedEnd)}` : '';
        const canBlock = Boolean(slot && window.ANA_HUB && ANA_HUB.ready());
        return `<li class="bx-task" data-idx="${idx}">` +
          `<div class="bx-task-main">` +
            `<div class="bx-task-title">${esc(t.title)}</div>` +
            `<div class="bx-task-meta">${esc(meta)}${slot ? ` · ${esc(slot)}` : ''}</div>` +
            (t.firstStep ? `<div class="bx-task-step">→ ${esc(t.firstStep)}</div>` : '') +
          `</div>` +
          `<div class="bx-task-actions">` +
            (canBlock ? `<button type="button" class="bx-btn bx-block-btn" data-idx="${idx}">📅 Block</button>` : '') +
            `<button type="button" class="bx-btn bx-add-btn" data-idx="${idx}">+ TickTick</button>` +
          `</div>` +
        `</li>`;
      }).join('');

      resultsEl.hidden = false;
      resultsEl.innerHTML =
        `<div class="bx-summary">${esc(data.summary || '')}</div>` +
        (data.transcription ? `<div class="bx-transcribed"><b>Read:</b> ${esc(data.transcription).replace(/\n/g, ' / ')}</div>` : '') +
        `<ul class="bx-list">${itemsHtml}</ul>` +
        `<div class="bx-controls" style="margin-top:.55rem;">` +
          `<button type="button" class="bx-btn bx-primary" id="bx-add-all">+ Add all to TickTick</button>` +
        `</div>`;

      resultsEl.querySelectorAll('.bx-add-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (btn.classList.contains('done')) return;
          const task = tasks[Number(btn.dataset.idx)];
          btn.disabled = true;
          btn.textContent = '…';
          try {
            await addTaskToTickTick(task);
            btn.textContent = '✓ Added';
            btn.classList.add('done');
            if (typeof window.loadTickTickTasks === 'function') setTimeout(window.loadTickTickTasks, 500);
          } catch (e) {
            btn.disabled = false;
            btn.textContent = 'Retry';
            setStatus(e.message);
          }
        });
      });

      resultsEl.querySelectorAll('.bx-block-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (btn.classList.contains('done')) return;
          const task = tasks[Number(btn.dataset.idx)];
          btn.disabled = true;
          btn.textContent = '…';
          try {
            await ANA_HUB.applyPlan([{
              title: task.title,
              start: task.suggestedStart,
              end: task.suggestedEnd,
              pillar: task.pillar,
              reason: task.firstStep || '',
            }]);
            btn.textContent = '✓ Blocked';
            btn.classList.add('done');
          } catch (e) {
            btn.disabled = false;
            btn.textContent = 'Retry';
            setStatus(e.message);
          }
        });
      });

      resultsEl.querySelector('#bx-add-all')?.addEventListener('click', async e => {
        const allBtn = e.target;
        allBtn.disabled = true;
        allBtn.textContent = 'Adding…';
        let okCount = 0;
        for (const btn of resultsEl.querySelectorAll('.bx-add-btn:not(.done)')) {
          const task = tasks[Number(btn.dataset.idx)];
          try {
            await addTaskToTickTick(task);
            btn.textContent = '✓ Added';
            btn.classList.add('done');
            btn.disabled = true;
            okCount++;
          } catch (err) {
            setStatus(err.message);
          }
        }
        allBtn.textContent = okCount ? `✓ Added ${okCount} to TickTick` : 'Done';
        if (okCount && typeof window.loadTickTickTasks === 'function') setTimeout(window.loadTickTickTasks, 600);
      });
    }

    card.querySelector('#bx-organize-draw').addEventListener('click', async () => {
      if (!strokes.length) { setStatus('Write at least one line on the pad first.'); return; }
      if (!window.ANA_HUB || !ANA_HUB.ready()) {
        setStatus('Connect ANA Hub in setup.html to read handwritten drawings with Gemini Vision (or use the Text tab).');
        return;
      }
      setStatus('Reading handwriting with AI…');
      try {
        const imageBase64 = exportPngDataUrl();
        const data = await ANA_HUB.organizeNotes({ imageBase64, mimeType: 'image/png' });
        setStatus('');
        renderResults(data);
      } catch (e) {
        setStatus('Could not organize: ' + e.message);
      }
    });

    card.querySelector('#bx-organize-text').addEventListener('click', async () => {
      const text = textarea.value.trim();
      if (!text) { setStatus('Write or dictate at least one task first.'); return; }
      if (window.ANA_HUB && ANA_HUB.ready()) {
        setStatus('Organizing with AI…');
        try {
          const data = await ANA_HUB.organizeNotes({ text });
          setStatus('');
          renderResults(data);
          return;
        } catch (e) {
          setStatus('AI unavailable — sorted locally instead (' + e.message + ').');
        }
      } else {
        setStatus('');
      }
      renderResults(localSplitNotes(text));
    });

    // Initial render
    sizeCanvas();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
