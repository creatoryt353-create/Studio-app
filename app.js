// CutForge Studio — Unlimited Local AI Video Editor Frontend
const state = {
  projectId: null,
  projectName: 'My Pro Viral Edit',
  aspectRatio: '9:16',
  duration: 10,
  trimStart: 0,
  trimEnd: 0,
  rotation: 0,
  format: 'mp4',
  colorGrade: 'cinematic_teal_orange',
  vfx: { vignette: true, glow: true, filmGrain: false, glitch: false },
  captionStyle: {
    enabled: true,
    animation: 'karaoke_pop',
    position: 'bottom_center',
    fontSize: 48,
    color: '#FFE600'
  },
  captions: [
    { start: 0, end: 3.3, text: 'Sapne wo nahi jo neend me aaye' },
    { start: 3.3, end: 6.6, text: 'Sapne wo hain jo aapko sone na dein' },
    { start: 6.6, end: 10, text: 'CutForge Unlimited Local AI Studio' }
  ],
  media: {
    refVideo: null,
    mainVideo: null,
    voiceover: null,
    song: null,
    logo: null,
    stickerFile: null
  },
  sticker: { text: '', position: 'top_right' },
  premiumPolish: false,
  audioMix: { voiceoverVolume: 1.0, songVolume: 0.35 },
  styleBlueprint: null
};

// ========================
// UI HELPERS
// ========================
const $ = (id) => document.getElementById(id);

function closeModal(id) {
  $(id).style.display = 'none';
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabName));
  document.querySelectorAll('.tab-content').forEach((c) => c.classList.toggle('active', c.id === `tab-${tabName}`));
}

function updatePreviewAndTimeline() {
  const frame = $('previewCanvas');
  frame.className = `preview-frame ratio-${state.aspectRatio.replace(':', '-')}`;

  // Apply live CSS filter preview matching color grade
  let filter = '';
  if (state.colorGrade === 'cinematic_teal_orange') filter = 'contrast(1.12) saturate(1.18)';
  else if (state.colorGrade === 'vibrant_punch') filter = 'contrast(1.18) saturate(1.38)';
  else if (state.colorGrade === 'vintage_film') filter = 'sepia(0.3) contrast(1.06) saturate(0.8)';
  else if (state.colorGrade === 'bw_noir') filter = 'grayscale(1) contrast(1.3)';
  if (state.vfx.glow) filter += ' brightness(1.06)';
  frame.style.filter = filter;

  $('previewVfxOverlay').className = state.vfx.vignette ? 'vfx-overlay vfx-vignette' : 'vfx-overlay';
  $('previewTitleText').textContent = state.projectName;

  // Caption overlay preview
  const capEl = $('previewCaptionOverlay');
  capEl.textContent = state.captions[0]?.text || 'YOUR PRO LYRICS / CAPTIONS HERE';
  capEl.style.color = state.captionStyle.color;
  capEl.style.fontSize = `${Math.max(13, Math.round(state.captionStyle.fontSize * 0.42))}px`;
  capEl.style.top = state.captionStyle.position === 'top_center' ? '12%' : state.captionStyle.position === 'center' ? '45%' : 'auto';
  capEl.style.bottom = state.captionStyle.position === 'bottom_center' ? '14%' : 'auto';

  // Timeline labels
  $('trackVideoLabel').textContent = state.media.mainVideo
    ? `${state.media.mainVideo.originalName} (${state.media.mainVideo.duration || state.duration}s)`
    : `Procedural Pro Canvas (${state.aspectRatio} · ${state.duration}s)`;

  const activeVfx = Object.entries(state.vfx).filter(([, v]) => v).map(([k]) => k).join(', ') || 'None';
  $('trackVfxLabel').textContent = `${state.colorGrade} · VFX: ${activeVfx}${state.premiumPolish ? ' · ✨ PREMIUM POLISH' : ''}`;
  $('trackCaptionsLabel').textContent = `${state.captions.length} Timed Lines · ${state.captionStyle.animation}`;

  // Sticker overlay preview & track
  const stkEl = $('previewStickerOverlay');
  if (state.sticker.text) {
    stkEl.style.display = 'block';
    stkEl.textContent = state.sticker.text;
    stkEl.style.top = state.sticker.position.startsWith('top') ? '14px' : 'auto';
    stkEl.style.bottom = state.sticker.position.startsWith('bottom') ? '64px' : 'auto';
    stkEl.style.left = state.sticker.position === 'top_left' ? '14px' : state.sticker.position === 'top_center' ? '50%' : 'auto';
    stkEl.style.right = state.sticker.position.endsWith('right') ? '14px' : 'auto';
    stkEl.style.transform = state.sticker.position === 'top_center' ? 'translateX(-50%)' : 'none';
  } else {
    stkEl.style.display = 'none';
  }
  $('trackStickerLabel').textContent = state.media.stickerFile
    ? `PNG Sticker: ${state.media.stickerFile.originalName} (${state.sticker.position})`
    : state.sticker.text
      ? `Badge: ${state.sticker.text} (${state.sticker.position})`
      : 'No Sticker Selected';

  $('trackVoLabel').textContent = state.media.voiceover
    ? `${state.media.voiceover.originalName} (Vol ${Math.round(state.audioMix.voiceoverVolume * 100)}%)`
    : 'No Voiceover Uploaded';
  $('trackSongLabel').textContent = state.media.song
    ? `${state.media.song.originalName} (Vol ${Math.round(state.audioMix.songVolume * 100)}%)`
    : `No Song Uploaded (Vol ${Math.round(state.audioMix.songVolume * 100)}%)`;
}

// ========================
// SYSTEM RESOURCES POLLING
// ========================
async function refreshResources() {
  try {
    const res = await fetch('/api/system/resources');
    const data = await res.json();
    $('statCpu').textContent = `${data.cpu.usagePercent}%`;
    $('statRam').textContent = `${data.ram.usagePercent}%`;
    $('statDisk').textContent = `${data.disk.freeGB} GB`;
    $('perfModeQuick').value = data.performanceMode;
  } catch {}
}

// ========================
// FILE UPLOADS
// ========================
async function uploadMediaFile(file) {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/upload', { method: 'POST', body: fd });
  return await res.json();
}

$('uploadRefVideo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const uploaded = await uploadMediaFile(file);
  state.media.refVideo = uploaded;
  appendChat('ai', `Reference video <strong>${uploaded.originalName}</strong> uploaded (${uploaded.width || '?'}x${uploaded.height || '?'}, ${uploaded.duration}s). Ab <strong>Analyze & Clone Reference Style</strong> dabayein!`);
});

$('uploadMainVideo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const uploaded = await uploadMediaFile(file);
  state.media.mainVideo = uploaded;
  if (uploaded.duration > 0) {
    state.duration = Math.min(300, Math.round(uploaded.duration));
    $('timelineDuration').value = state.duration;
  }
  $('mainVideoMeta').textContent = `✓ ${uploaded.originalName} (${uploaded.duration}s)`;
  const vid = $('previewVideo');
  vid.src = uploaded.url;
  vid.style.display = 'block';
  $('previewPlaceholder').style.display = 'none';
  updatePreviewAndTimeline();
});

$('uploadVoiceover').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const uploaded = await uploadMediaFile(file);
  state.media.voiceover = uploaded;
  $('voMeta').textContent = `✓ ${uploaded.originalName} (${uploaded.duration}s)`;
  updatePreviewAndTimeline();
});

$('uploadSong').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const uploaded = await uploadMediaFile(file);
  state.media.song = uploaded;
  $('songMeta').textContent = `✓ ${uploaded.originalName} (${uploaded.duration}s)`;
  updatePreviewAndTimeline();
});

$('uploadLogo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const uploaded = await uploadMediaFile(file);
  state.media.logo = uploaded;
  $('logoMeta').textContent = `✓ ${uploaded.originalName}`;
});

$('uploadSticker').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const uploaded = await uploadMediaFile(file);
  state.media.stickerFile = uploaded;
  $('stickerMeta').textContent = `✓ ${uploaded.originalName}`;
  updatePreviewAndTimeline();
});

$('stickerBadgeSelect').addEventListener('change', (e) => {
  state.sticker.text = e.target.value;
  updatePreviewAndTimeline();
});

$('stickerPosSelect').addEventListener('change', (e) => {
  state.sticker.position = e.target.value;
  updatePreviewAndTimeline();
});

function applyPremiumPolish() {
  state.premiumPolish = true;
  state.colorGrade = 'cinematic_teal_orange';
  state.vfx = { ...state.vfx, vignette: true, glow: true, filmGrain: true };
  state.captionStyle = { ...state.captionStyle, enabled: true, animation: 'karaoke_pop', color: '#FFE600', fontSize: 52 };
  if (!state.sticker.text && !state.media.stickerFile) {
    state.sticker.text = '⚡ PRO EDIT';
    $('stickerBadgeSelect').value = '⚡ PRO EDIT';
  }
  $('colorGradeSelect').value = state.colorGrade;
  $('vfxVignette').checked = true;
  $('vfxGlow').checked = true;
  $('vfxGrain').checked = true;
  $('captionColor').value = '#FFE600';
  $('captionSize').value = 52;
  $('capSizeVal').textContent = '52';
  updatePreviewAndTimeline();
}

$('btnPremiumPolish').addEventListener('click', () => {
  applyPremiumPolish();
  appendChat('ai', '<strong>✨ Premium Pro Polish Activated!</strong> Smooth fade-in/fade-out, Cinematic Teal-Orange LUT, Crisp Glow, 35mm Film Grain, Vignette, aur Pro Animated Lyrics apply ho gaye hain. Ab <strong>Render Local Video</strong> dabakar unlimited export karein!', 'Premium Pro Engine (Local)');
});

// ========================
// REFERENCE STYLE ANALYZER
// ========================
async function analyzeAndCloneStyle() {
  const res = await fetch('/api/style-analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: state.media.refVideo?.filename || null,
      stylePrompt: $('stylePromptInput').value
    })
  });
  const data = await res.json();
  if (!data.ok) return;
  const bp = data.blueprint;
  state.styleBlueprint = bp;

  // Apply blueprint to editor state
  state.aspectRatio = bp.aspectRatio;
  state.colorGrade = bp.colorGrade;
  state.vfx = { ...state.vfx, ...bp.vfx };
  state.captionStyle = { ...state.captionStyle, ...bp.captionStyle };

  // Sync UI controls
  document.querySelectorAll('.btn-aspect').forEach((b) => b.classList.toggle('active', b.dataset.aspect === bp.aspectRatio));
  $('colorGradeSelect').value = bp.colorGrade;
  $('vfxVignette').checked = !!bp.vfx.vignette;
  $('vfxGlow').checked = !!bp.vfx.glow;
  $('vfxGrain').checked = !!bp.vfx.filmGrain;
  $('vfxGlitch').checked = !!bp.vfx.glitch;
  $('captionColor').value = bp.captionStyle.color;
  $('captionSize').value = bp.captionStyle.fontSize;
  $('capSizeVal').textContent = bp.captionStyle.fontSize;

  const box = $('styleBlueprintBox');
  box.style.display = 'block';
  box.innerHTML = `
    <strong>✓ Style Blueprint Cloned!</strong><br/>
    Aspect: ${bp.aspectRatio} · Pacing: ${bp.pacing}<br/>
    Color: ${bp.colorGrade} · Captions: ${bp.captionStyle.animation}<br/>
    Transition: ${bp.transition}
  `;
  updatePreviewAndTimeline();
}
$('btnAnalyzeStyle').addEventListener('click', analyzeAndCloneStyle);

// ========================
// LYRICS AUTO-SYNC
// ========================
function syncLyricsFromTextarea() {
  const lines = $('lyricsScriptInput').value
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    state.captions = [];
    updatePreviewAndTimeline();
    return;
  }
  const perLine = +(state.duration / lines.length).toFixed(2);
  state.captions = lines.map((text, idx) => ({
    start: +(idx * perLine).toFixed(2),
    end: +((idx + 1) * perLine).toFixed(2),
    text
  }));
  updatePreviewAndTimeline();
}
$('btnSyncLyrics').addEventListener('click', () => {
  syncLyricsFromTextarea();
  appendChat('ai', `<strong>${state.captions.length} timed lyrics/caption lines</strong> timeline par sync ho gayi hain!`);
});

// ========================
// AI COPILOT CHAT
// ========================
function appendChat(role, html, meta) {
  const box = $('chatMessages');
  const div = document.createElement('div');
  div.className = `msg msg-${role}`;
  if (meta) {
    div.innerHTML = `<div class="msg-meta">${meta}</div><div>${html}</div>`;
  } else {
    div.innerHTML = html;
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

async function sendChatMessage(customPrompt) {
  const input = $('chatInput');
  const text = (customPrompt || input.value).trim();
  if (!text) return;
  if (!customPrompt) input.value = '';
  appendChat('user', text, 'You');

  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, projectContext: { aspectRatio: state.aspectRatio, colorGrade: state.colorGrade, duration: state.duration } })
    });
    const data = await res.json();
    const formatted = (data.reply || '').replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br/>');
    appendChat('ai', formatted, data.providerUsed || 'Local Studio AI');

    // Execute returned editing actions automatically
    for (const act of data.actions || []) {
      if (act.type === 'set_aspect') {
        state.aspectRatio = act.value;
        document.querySelectorAll('.btn-aspect').forEach((b) => b.classList.toggle('active', b.dataset.aspect === act.value));
      } else if (act.type === 'set_color') {
        state.colorGrade = act.value;
        $('colorGradeSelect').value = act.value;
      } else if (act.type === 'set_vfx') {
        state.vfx = { ...state.vfx, ...act.value };
        $('vfxVignette').checked = !!state.vfx.vignette;
        $('vfxGlow').checked = !!state.vfx.glow;
        $('vfxGrain').checked = !!state.vfx.filmGrain;
        $('vfxGlitch').checked = !!state.vfx.glitch;
      } else if (act.type === 'set_captions') {
        state.captionStyle = { ...state.captionStyle, ...act.value };
        $('captionColor').value = state.captionStyle.color;
        $('captionSize').value = state.captionStyle.fontSize;
        $('capSizeVal').textContent = state.captionStyle.fontSize;
      } else if (act.type === 'apply_style_clone') {
        await analyzeAndCloneStyle();
      } else if (act.type === 'apply_premium_polish') {
        applyPremiumPolish();
      } else if (act.type === 'set_sticker') {
        state.sticker = { ...state.sticker, ...act.value };
        $('stickerBadgeSelect').value = state.sticker.text || '';
        $('stickerPosSelect').value = state.sticker.position || 'top_right';
      }
    }
    updatePreviewAndTimeline();
  } catch (err) {
    appendChat('ai', 'Local fallback active — aapka project safe hai. Please retry.', 'Automatic Fallback');
  }
}

$('btnSendChat').addEventListener('click', () => sendChatMessage());
$('chatInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendChatMessage();
  }
});
document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => sendChatMessage(c.dataset.prompt)));

// ========================
// LOCAL FFMPEG RENDER QUEUE
// ========================
async function triggerLocalRender() {
  syncLyricsFromTextarea();
  switchTab('queue');

  const payload = {
    projectName: state.projectName,
    aspectRatio: state.aspectRatio,
    duration: state.duration,
    trimStart: state.trimStart,
    trimEnd: state.trimEnd,
    rotation: state.rotation,
    format: state.format,
    colorGrade: state.colorGrade,
    vfx: state.vfx,
    captionStyle: state.captionStyle,
    captions: state.captions,
    audioMix: state.audioMix,
    videoFilename: state.media.mainVideo?.filename || null,
    voiceoverFilename: state.media.voiceover?.filename || null,
    songFilename: state.media.song?.filename || null,
    logoFilename: state.media.logo?.filename || null,
    stickerFilename: state.media.stickerFile?.filename || null,
    sticker: state.sticker,
    premiumPolish: state.premiumPolish
  };

  await fetch('/api/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  refreshRenderQueue();
}

async function refreshRenderQueue() {
  try {
    const res = await fetch('/api/render/queue');
    const data = await res.json();
    const list = data.queue || [];
    $('queueCount').textContent = list.length;

    const container = $('renderQueueList');
    if (list.length === 0) {
      container.innerHTML = '<p class="muted">No render jobs yet. Click <strong>Render Local Video</strong> to export!</p>';
      return;
    }

    container.innerHTML = list.map((job) => `
      <div class="queue-item">
        <div class="queue-top">
          <span>${job.projectName}</span>
          <span>${job.status.toUpperCase()} (${job.progress}%)</span>
        </div>
        <div class="progress-bar"><div class="progress-fill" style="width:${job.progress}%"></div></div>
        <div class="muted">${job.outputFile || 'Preparing...'} ${job.fileSizeMB ? `· ${job.fileSizeMB} MB` : ''}</div>
        ${job.error ? `<div style="color:#f87171;font-size:11px;margin-top:4px;">${job.error.slice(0, 120)}</div>` : ''}
        <div class="queue-actions">
          ${job.status === 'completed' ? `
            <button class="btn btn-primary btn-sm" onclick="playRenderedVideo('${job.outputUrl}')">Play in Studio</button>
            <a class="btn btn-outline btn-sm" href="${job.outputUrl}" download="${job.outputFile}" style="text-decoration:none;">Download</a>
          ` : ''}
          ${job.status === 'rendering' || job.status === 'queued' ? `
            <button class="btn btn-outline btn-sm" onclick="cancelRender('${job.id}')">Cancel</button>
          ` : ''}
          ${job.status === 'failed' || job.status === 'cancelled' ? `
            <button class="btn btn-outline btn-sm" onclick="retryRender('${job.id}')">Retry</button>
          ` : ''}
        </div>
      </div>
    `).join('');
  } catch {}
}

window.playRenderedVideo = (url) => {
  const vid = $('previewVideo');
  vid.src = url;
  vid.style.display = 'block';
  $('previewPlaceholder').style.display = 'none';
  $('previewCaptionOverlay').style.display = 'none';
  $('stageStatus').textContent = 'Playing Rendered Local Export';
  vid.play().catch(() => {});
};

window.cancelRender = async (id) => {
  await fetch(`/api/render/${id}/cancel`, { method: 'POST' });
  refreshRenderQueue();
};

window.retryRender = async (id) => {
  await fetch(`/api/render/${id}/retry`, { method: 'POST' });
  refreshRenderQueue();
};

$('btnRenderNow').addEventListener('click', triggerLocalRender);
$('btnRenderFromTools').addEventListener('click', triggerLocalRender);

// ========================
// PROJECTS (UNLIMITED LOCAL)
// ========================
async function refreshProjects() {
  const res = await fetch('/api/projects');
  const data = await res.json();
  const list = data.projects || [];
  $('projectCount').textContent = list.length;
  $('projectsListBody').innerHTML = list.length === 0
    ? '<p class="muted">No saved projects yet. Click <strong>Save Project</strong> to store locally with zero limits.</p>'
    : list.map((p) => `
      <div class="queue-item" style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <strong>${p.name}</strong>
          <div class="muted">Updated: ${new Date(p.updatedAt).toLocaleString()}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-primary btn-sm" onclick="loadProject('${p.id}')">Open</button>
          <button class="btn btn-outline btn-sm" onclick="deleteProject('${p.id}')">Delete</button>
        </div>
      </div>
    `).join('');
}

$('btnSaveProject').addEventListener('click', async () => {
  const res = await fetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: state.projectId, name: state.projectName, state })
  });
  const data = await res.json();
  if (data.ok) {
    state.projectId = data.project.id;
    refreshProjects();
    appendChat('ai', `Project <strong>${state.projectName}</strong> locally saved! (Unlimited local storage)`);
  }
});

$('btnProjectsModal').addEventListener('click', () => {
  refreshProjects();
  $('projectsModal').style.display = 'flex';
});

window.loadProject = async (id) => {
  const res = await fetch('/api/projects');
  const data = await res.json();
  const found = (data.projects || []).find((p) => p.id === id);
  if (!found) return;
  Object.assign(state, found.state, { projectId: found.id, projectName: found.name });
  $('projectNameInput').value = state.projectName;
  updatePreviewAndTimeline();
  closeModal('projectsModal');
};

window.deleteProject = async (id) => {
  await fetch(`/api/projects/${id}`, { method: 'DELETE' });
  refreshProjects();
};

// ========================
// SETTINGS & PROVIDERS MODAL
// ========================
async function loadSettings() {
  const res = await fetch('/api/settings');
  const cfg = await res.json();
  $('setAiMode').value = cfg.activeAiMode || 'local';
  $('setOllamaUrl').value = cfg.ollama?.endpoint || 'http://localhost:11434';
  $('setOllamaModel').value = cfg.ollama?.model || 'llama3.2';
  $('setOllamaCtx').value = cfg.ollama?.contextLength || 8192;
  $('setOllamaThreads').value = cfg.ollama?.cpuThreads || 4;
  $('setExtProvider').value = cfg.selectedExternalProvider || 'openai';
  $('setProxyMedia').checked = !!cfg.proxyMedia;
  $('setExportDir').value = cfg.exportDir || '';
  const pInfo = cfg.externalProviders?.[cfg.selectedExternalProvider];
  $('setExtModel').value = pInfo?.model || '';
  $('extKeyStatus').textContent = pInfo?.hasApiKey ? `Saved key: ${pInfo.maskedKey} (stored backend-only)` : 'No API key configured (Local tools remain 100% active)';
  $('aiModeBadge').textContent = cfg.activeAiMode === 'ollama' ? `Ollama (${cfg.ollama?.model})` : cfg.activeAiMode === 'external' ? `External (${cfg.selectedExternalProvider})` : 'Local AI · Zero Quota';
}

$('btnSettingsModal').addEventListener('click', async () => {
  await loadSettings();
  $('settingsModal').style.display = 'flex';
});

$('btnSaveSettings').addEventListener('click', async () => {
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      activeAiMode: $('setAiMode').value,
      proxyMedia: $('setProxyMedia').checked,
      exportDir: $('setExportDir').value,
      selectedExternalProvider: $('setExtProvider').value,
      ollama: {
        endpoint: $('setOllamaUrl').value,
        model: $('setOllamaModel').value,
        contextLength: parseInt($('setOllamaCtx').value, 10) || 8192,
        cpuThreads: parseInt($('setOllamaThreads').value, 10) || 4
      },
      externalProviderUpdate: {
        provider: $('setExtProvider').value,
        model: $('setExtModel').value,
        apiKey: $('setExtKey').value
      }
    })
  });
  $('setExtKey').value = '';
  await loadSettings();
  closeModal('settingsModal');
});

$('perfModeQuick').addEventListener('change', async (e) => {
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ performanceMode: e.target.value })
  });
});

// ========================
// WIRE ALL INSPECTOR CONTROLS
// ========================
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
document.querySelectorAll('.btn-aspect').forEach((b) => b.addEventListener('click', () => {
  state.aspectRatio = b.dataset.aspect;
  document.querySelectorAll('.btn-aspect').forEach((x) => x.classList.toggle('active', x === b));
  updatePreviewAndTimeline();
}));

$('projectNameInput').addEventListener('input', (e) => { state.projectName = e.target.value; updatePreviewAndTimeline(); });
$('timelineDuration').addEventListener('change', (e) => { state.duration = Math.max(3, parseFloat(e.target.value) || 10); syncLyricsFromTextarea(); });
$('trimStart').addEventListener('change', (e) => { state.trimStart = Math.max(0, parseFloat(e.target.value) || 0); });
$('trimEnd').addEventListener('change', (e) => { state.trimEnd = Math.max(0, parseFloat(e.target.value) || 0); });
$('colorGradeSelect').addEventListener('change', (e) => { state.colorGrade = e.target.value; updatePreviewAndTimeline(); });
$('vfxVignette').addEventListener('change', (e) => { state.vfx.vignette = e.target.checked; updatePreviewAndTimeline(); });
$('vfxGlow').addEventListener('change', (e) => { state.vfx.glow = e.target.checked; updatePreviewAndTimeline(); });
$('vfxGrain').addEventListener('change', (e) => { state.vfx.filmGrain = e.target.checked; updatePreviewAndTimeline(); });
$('vfxGlitch').addEventListener('change', (e) => { state.vfx.glitch = e.target.checked; updatePreviewAndTimeline(); });
$('captionAnim').addEventListener('change', (e) => { state.captionStyle.animation = e.target.value; updatePreviewAndTimeline(); });
$('captionPos').addEventListener('change', (e) => { state.captionStyle.position = e.target.value; updatePreviewAndTimeline(); });
$('captionSize').addEventListener('input', (e) => { state.captionStyle.fontSize = parseInt(e.target.value, 10); $('capSizeVal').textContent = e.target.value; updatePreviewAndTimeline(); });
$('captionColor').addEventListener('input', (e) => { state.captionStyle.color = e.target.value; updatePreviewAndTimeline(); });
$('voVolume').addEventListener('input', (e) => { state.audioMix.voiceoverVolume = e.target.value / 100; $('voVolVal').textContent = `${e.target.value}%`; updatePreviewAndTimeline(); });
$('songVolume').addEventListener('input', (e) => { state.audioMix.songVolume = e.target.value / 100; $('songVolVal').textContent = `${e.target.value}%`; updatePreviewAndTimeline(); });
$('rotateSelect').addEventListener('change', (e) => { state.rotation = parseInt(e.target.value, 10); });
$('formatSelect').addEventListener('change', (e) => { state.format = e.target.value; });

// Initial bootstrap
updatePreviewAndTimeline();
refreshResources();
refreshProjects();
loadSettings();
setInterval(refreshResources, 4000);
setInterval(refreshRenderQueue, 2000);
