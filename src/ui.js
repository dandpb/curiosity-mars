// DOM user interface: tabs, sliders, component list, labels, telemetry, sequence bar.
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

export function createUI(app) {
  const $ = (id) => document.getElementById(id), root = $('app');
  const tabs = [...document.querySelectorAll('#tabs button')], panes = [...document.querySelectorAll('.tab')];
  function show(name) {
    tabs.forEach(b => { const on = b.dataset.tab === name; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    panes.forEach(p => p.classList.toggle('on', p.id === 'tab-' + name));
  }
  tabs.forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); return el; };

  // --- drive
  bind('btnStop', () => app.stop());
  bind('btnSite', () => app.goToDrillSite());
  bind('btnSeq', () => app.seqToggle());
  // --- mast
  const az = $('mastAz'), el = $('mastEl');
  const mastInput = () => { app.setMast(+az.value, +el.value); $('mastAzOut').textContent = (+az.value).toFixed(0) + '\u00b0'; $('mastElOut').textContent = (+el.value).toFixed(0) + '\u00b0'; };
  az.addEventListener('input', mastInput); el.addEventListener('input', mastInput);
  bind('mastAhead', () => app.mastLook('ahead')); bind('mastDrill', () => app.mastLook('drill')); bind('mastArm', () => app.mastLook('arm'));
  bind('mastFull', () => app.toggleMastFull());
  // --- arm
  const sliders = [...document.querySelectorAll('#tab-arm input[data-joint]')];
  sliders.forEach(s => {
    const out = s.parentElement.querySelector('output');
    s.addEventListener('input', () => { app.setJoint(+s.dataset.joint, +s.value * D2R); out.textContent = (+s.value).toFixed(0) + '\u00b0'; s.dataset.drag = '1'; });
    s.addEventListener('change', () => { s.dataset.drag = ''; });
  });
  document.querySelectorAll('#armTools button').forEach(b => b.addEventListener('click', () => app.setTool(b.dataset.tool)));
  bind('armStow', () => app.armPose('stow')); bind('armReady', () => app.armPose('ready'));
  bind('armPlace', () => app.togglePlaceMode()); bind('armDrill', () => app.drill());
  // --- parts
  const list = $('partsList'), labels = $('labels'), tip = $('tip');
  const pins = new Map();
  function buildParts(components) {
    list.innerHTML = ''; labels.innerHTML = ''; pins.clear();
    for (const c of components) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = c.name; b.dataset.id = c.id; b.className = 'part';
      b.addEventListener('click', () => app.selectComponent(c.id, true)); b.addEventListener('pointerenter', () => app.hoverComponent(c.id)); b.addEventListener('pointerleave', () => app.hoverComponent(null));
      list.appendChild(b);
      const p = document.createElement('button'); p.type = 'button'; p.className = 'pin'; p.textContent = c.name; p.dataset.id = c.id;
      p.addEventListener('click', () => app.selectComponent(c.id, true));
      labels.appendChild(p); pins.set(c.id, p);
    }
  }
  bind('labelsToggle', () => app.toggleLabels());
  // --- view
  document.querySelectorAll('#viewPresets button').forEach(b => b.addEventListener('click', () => app.setView(b.dataset.view)));
  bind('viewStow', () => app.armPose('stow'));   // close-up views deploy the arm; this puts it back
  bind('shadowToggle', () => app.toggleShadows());
  // --- sequence bar
  bind('seqPlay', () => app.seqToggle()); bind('seqReplay', () => app.seqRestart());
  const scrub = $('seqScrub'); let scrubbing = false;
  scrub.addEventListener('input', () => { scrubbing = true; app.seqSeek(+scrub.value / 1000); });
  scrub.addEventListener('change', () => { scrubbing = false; });
  // --- pip
  const pip = $('pip');
  let drag = null;
  pip.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; drag = { x: e.clientX, y: e.clientY }; pip.setPointerCapture(e.pointerId); });
  pip.addEventListener('pointermove', e => { if (!drag) return; app.mastNudge((e.clientX - drag.x) * 0.25, (e.clientY - drag.y) * 0.25); drag = { x: e.clientX, y: e.clientY }; });
  pip.addEventListener('pointerup', () => { drag = null; });
  bind('pipToggle', () => app.toggleMastFull());
  bind('pipClose', () => app.togglePip());

  const toastEl = $('toast'); let toastT = 0;
  const tel = $('telemetry');
  return {
    show, buildParts, root, pip,
    toast(msg) { toastEl.textContent = msg; toastEl.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), 2600); },
    setTip(text, x, y) { if (!text) { tip.style.display = 'none'; return; } tip.textContent = text; tip.style.display = 'block'; tip.style.transform = 'translate(' + Math.round(x + 14) + 'px,' + Math.round(y + 14) + 'px)'; },
    setSelected(id) { list.querySelectorAll('.part').forEach(b => b.classList.toggle('on', b.dataset.id === id)); pins.forEach((p, k) => p.classList.toggle('on', k === id)); const d = $('partDetail'); const c = app.componentById(id); d.textContent = c ? c.name + ' — ' + c.desc : 'Click a part on the rover or in the list.'; },
    setArm(q) { sliders.forEach(s => { if (s.dataset.drag) return; const v = q[+s.dataset.joint] * R2D; s.value = v; s.parentElement.querySelector('output').textContent = v.toFixed(0) + '\u00b0'; }); },
    setMast(a, e) { if (document.activeElement !== az) az.value = a * R2D; if (document.activeElement !== el) el.value = e * R2D; $('mastAzOut').textContent = (a * R2D).toFixed(0) + '\u00b0'; $('mastElOut').textContent = (e * R2D).toFixed(0) + '\u00b0'; },
    setTool(tool) { document.querySelectorAll('#armTools button').forEach(b => b.classList.toggle('on', b.dataset.tool === tool)); },
    setPlaceMode(on) { $('armPlace').classList.toggle('on', on); $('armPlace').textContent = on ? 'Click a rock or the ground…' : 'Place tool on click'; root.classList.toggle('placing', on); },
    setDrillReady(on) { $('armDrill').disabled = !on; },
    setLabels(on) { labels.classList.toggle('on', on); $('labelsToggle').classList.toggle('on', on); },
    setShadows(on) { $('shadowToggle').classList.toggle('on', on); },
    setMastFull(on) { $('mastFull').classList.toggle('on', on); $('pipToggle').textContent = on ? 'Show orbit view' : 'Expand'; $('pipTitle').textContent = on ? 'Orbit view' : 'Mast camera'; },
    setPip(on) { pip.style.display = on ? '' : 'none'; },
    setSeq(st) {
      $('seqPlay').textContent = st.state === 'playing' ? '\u23f8' : '\u25b6';
      $('seqPlay').setAttribute('aria-label', st.state === 'playing' ? 'Pause sequence' : 'Play sequence');
      $('seqPhase').textContent = st.state === 'idle' ? (st.t > 0 ? 'Complete' : 'Replay: approach, drill, retract') : st.phase;
      $('seqTime').textContent = st.t.toFixed(1) + ' / ' + st.duration.toFixed(1) + ' s';
      if (!scrubbing) scrub.value = st.duration > 0 ? Math.round(st.t / st.duration * 1000) : 0;
      $('btnSeq').textContent = st.state === 'playing' ? 'Pause drill sequence' : (st.state === 'paused' ? 'Resume drill sequence' : 'Replay drill sequence');
    },
    setStatus(t) { $('driveStatus').textContent = t; },
    setTelemetry(t) {
      const f = (v) => (v >= 0 ? '+' : '') + v.toFixed(1);
      const gaps = t.gaps.map((g, i) => '<i class="' + (g > 0.004 ? 'off' : 'on') + '" title="wheel ' + (i + 1) + '"></i>').join('');
      tel.innerHTML = '<div><b>Heading</b> ' + t.heading.toFixed(0) + '\u00b0 <b>Speed</b> ' + t.speed.toFixed(2) + ' m/s</div>' +
        '<div><b>Pitch</b> ' + f(t.pitch) + '\u00b0 <b>Roll</b> ' + f(t.roll) + '\u00b0 <b>Differential</b> ' + f(t.diff) + '\u00b0</div>' +
        '<div><b>Ground slope</b> ' + t.slope.toFixed(1) + '\u00b0 <b>Clearance</b> ' + t.clearance.toFixed(2) + ' m</div>' +
        '<div><b>Wheel contact</b> <span class="wheels">' + gaps + '</span></div>';
    },
    pin(id, x, y, visible) { const p = pins.get(id); if (!p) return; if (!visible) { p.style.display = 'none'; return; } p.style.display = 'block'; p.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)'; }
  };
}
