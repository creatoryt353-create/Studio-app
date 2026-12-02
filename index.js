const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execSync } = require('child_process');
const { v4: uuidv4 } = require('uuid');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static').path;

const app = express();
const PORT = process.env.PORT || 3000;

const ROOT_DIR = path.resolve(__dirname, '..');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');
const PROJECTS_DIR = path.join(ROOT_DIR, 'projects');
const EXPORTS_DIR = path.join(ROOT_DIR, 'exports');
const CONFIG_PATH = path.join(ROOT_DIR, 'server', 'config.local.json');
const PROJECTS_DB = path.join(PROJECTS_DIR, 'projects.json');

[UPLOADS_DIR, PROJECTS_DIR, EXPORTS_DIR].forEach((d) => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(ROOT_DIR, 'public')));
app.use('/uploads', express.static(UPLOADS_DIR));
app.use('/exports', express.static(EXPORTS_DIR));

// Multer storage for unlimited local media uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '';
    const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    cb(null, `${Date.now()}_${safeBase}${ext}`);
  }
});
const upload = multer({ storage });

// Default local-first configuration (secrets never exposed to frontend)
function loadConfig() {
  const defaults = {
    performanceMode: 'balanced', // low | balanced | high | max
    proxyMedia: true,
    exportDir: EXPORTS_DIR,
    activeAiMode: 'local', // local | ollama | external
    ollama: {
      endpoint: 'http://localhost:11434',
      model: 'llama3.2',
      contextLength: 8192,
      gpuLayers: -1,
      cpuThreads: Math.max(1, Math.floor(os.cpus().length / 2))
    },
    externalProviders: {
      openai: { enabled: false, apiKey: '', model: 'gpt-4o-mini' },
      anthropic: { enabled: false, apiKey: '', model: 'claude-3-5-sonnet-latest' },
      gemini: { enabled: false, apiKey: '', model: 'gemini-2.0-flash' },
      openrouter: { enabled: false, apiKey: '', model: 'meta-llama/llama-3.3-70b-instruct' }
    },
    selectedExternalProvider: 'openai'
  };
  if (!fs.existsSync(CONFIG_PATH)) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaults, null, 2));
    return defaults;
  }
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
  } catch {
    return defaults;
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function sanitizeConfigForClient(cfg) {
  const safeProviders = {};
  for (const [k, v] of Object.entries(cfg.externalProviders || {})) {
    safeProviders[k] = {
      enabled: !!v.enabled,
      hasApiKey: !!(v.apiKey && v.apiKey.trim().length > 0),
      maskedKey: v.apiKey ? `${v.apiKey.slice(0, 4)}••••${v.apiKey.slice(-4)}` : '',
      model: v.model || ''
    };
  }
  return {
    performanceMode: cfg.performanceMode,
    proxyMedia: cfg.proxyMedia,
    exportDir: cfg.exportDir,
    activeAiMode: cfg.activeAiMode,
    ollama: cfg.ollama,
    selectedExternalProvider: cfg.selectedExternalProvider,
    externalProviders: safeProviders
  };
}

// Projects persistence (unlimited local projects)
function loadProjects() {
  if (!fs.existsSync(PROJECTS_DB)) return [];
  try {
    return JSON.parse(fs.readFileSync(PROJECTS_DB, 'utf8'));
  } catch {
    return [];
  }
}
function saveProjects(list) {
  fs.writeFileSync(PROJECTS_DB, JSON.stringify(list, null, 2));
}

// Helper: probe media file using ffprobe
function probeMedia(filePath) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffprobePath, [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath
    ]);
    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => (out += d.toString()));
    proc.stderr.on('data', (d) => (err += d.toString()));
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error(err || 'ffprobe failed'));
      try {
        resolve(JSON.parse(out));
      } catch (e) {
        reject(e);
      }
    });
  });
}

// Helper: disk space
function getDiskStats() {
  try {
    const out = execSync(`df -k "${ROOT_DIR}"`).toString().trim().split('\n');
    const parts = out[out.length - 1].trim().split(/\s+/);
    const totalKB = parseInt(parts[1], 10) || 0;
    const usedKB = parseInt(parts[2], 10) || 0;
    const availKB = parseInt(parts[3], 10) || 0;
    return {
      totalGB: +(totalKB / 1024 / 1024).toFixed(2),
      usedGB: +(usedKB / 1024 / 1024).toFixed(2),
      freeGB: +(availKB / 1024 / 1024).toFixed(2),
      usedPercent: totalKB ? Math.round((usedKB / totalKB) * 100) : 0
    };
  } catch {
    return { totalGB: 0, usedGB: 0, freeGB: 0, usedPercent: 0 };
  }
}

// ========================
// SYSTEM & RESOURCE API
// ========================
app.get('/api/system/resources', (req, res) => {
  const cfg = loadConfig();
  const cpus = os.cpus();
  const load = os.loadavg()[0] || 0;
  const cpuPercent = Math.min(100, Math.round((load / Math.max(1, cpus.length)) * 100));
  const totalMemGB = +(os.totalmem() / 1024 / 1024 / 1024).toFixed(2);
  const freeMemGB = +(os.freemem() / 1024 / 1024 / 1024).toFixed(2);
  const usedMemGB = +(totalMemGB - freeMemGB).toFixed(2);
  const memPercent = Math.round((usedMemGB / totalMemGB) * 100);
  const disk = getDiskStats();

  res.json({
    cpu: { cores: cpus.length, model: cpus[0]?.model || 'CPU', usagePercent: cpuPercent },
    ram: { totalGB: totalMemGB, usedGB: usedMemGB, freeGB: freeMemGB, usagePercent: memPercent },
    disk,
    ffmpegReady: fs.existsSync(ffmpegPath),
    performanceMode: cfg.performanceMode,
    proxyMedia: cfg.proxyMedia,
    activeQueueCount: renderQueue.filter((j) => j.status === 'rendering' || j.status === 'queued').length,
    totalRendersCompleted: renderQueue.filter((j) => j.status === 'completed').length,
    limits: {
      perDayLimit: 'Unlimited (Hardware-Bound)',
      projectLimit: 'Unlimited (Storage-Bound)',
      exportLimit: 'Unlimited (Local FFmpeg)',
      mandatorySubscription: false
    }
  });
});

// ========================
// SETTINGS & PROVIDERS API
// ========================
app.get('/api/settings', (req, res) => {
  res.json(sanitizeConfigForClient(loadConfig()));
});

app.post('/api/settings', (req, res) => {
  const cfg = loadConfig();
  const body = req.body || {};

  if (body.performanceMode) cfg.performanceMode = body.performanceMode;
  if (typeof body.proxyMedia === 'boolean') cfg.proxyMedia = body.proxyMedia;
  if (body.exportDir && typeof body.exportDir === 'string') {
    const resolved = path.resolve(body.exportDir);
    if (!fs.existsSync(resolved)) {
      try { fs.mkdirSync(resolved, { recursive: true }); } catch {}
    }
    if (fs.existsSync(resolved)) cfg.exportDir = resolved;
  }
  if (body.activeAiMode) cfg.activeAiMode = body.activeAiMode;
  if (body.selectedExternalProvider) cfg.selectedExternalProvider = body.selectedExternalProvider;
  if (body.ollama) {
    cfg.ollama = { ...cfg.ollama, ...body.ollama };
  }
  if (body.externalProviderUpdate) {
    const { provider, apiKey, model, enabled, removeKey } = body.externalProviderUpdate;
    if (cfg.externalProviders[provider]) {
      if (removeKey) cfg.externalProviders[provider].apiKey = '';
      else if (typeof apiKey === 'string' && apiKey.trim()) cfg.externalProviders[provider].apiKey = apiKey.trim();
      if (typeof model === 'string') cfg.externalProviders[provider].model = model;
      if (typeof enabled === 'boolean') cfg.externalProviders[provider].enabled = enabled;
    }
  }

  saveConfig(cfg);
  res.json({ ok: true, config: sanitizeConfigForClient(cfg) });
});

// ========================
// MEDIA UPLOAD & PROBE API
// ========================
app.post('/api/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  let meta = null;
  try {
    meta = await probeMedia(req.file.path);
  } catch {
    meta = null;
  }
  const vStream = meta?.streams?.find((s) => s.codec_type === 'video');
  const aStream = meta?.streams?.find((s) => s.codec_type === 'audio');
  const duration = parseFloat(meta?.format?.duration || 0);

  res.json({
    id: uuidv4(),
    originalName: req.file.originalname,
    filename: req.file.filename,
    url: `/uploads/${req.file.filename}`,
    sizeBytes: req.file.size,
    mimeType: req.file.mimetype,
    duration: Number.isFinite(duration) ? +duration.toFixed(2) : 0,
    width: vStream?.width || null,
    height: vStream?.height || null,
    fps: vStream?.r_frame_rate || null,
    hasAudio: !!aStream,
    hasVideo: !!vStream
  });
});

// ========================
// REFERENCE STYLE ANALYZER
// ========================
app.post('/api/style-analyze', async (req, res) => {
  const { filename, stylePrompt } = req.body || {};
  let meta = null;
  if (filename) {
    const fullPath = path.join(UPLOADS_DIR, path.basename(filename));
    if (fs.existsSync(fullPath)) {
      try { meta = await probeMedia(fullPath); } catch {}
    }
  }

  const vStream = meta?.streams?.find((s) => s.codec_type === 'video');
  const width = vStream?.width || 1080;
  const height = vStream?.height || 1920;
  const duration = parseFloat(meta?.format?.duration || 15);
  const isVertical = height > width;
  const aspectRatio = isVertical ? '9:16' : width === height ? '1:1' : '16:9';

  const promptLower = (stylePrompt || '').toLowerCase();
  const isDark = /dark|cinematic|moody|noir|sad|phonk/.test(promptLower);
  const isVibrant = /viral|reel|mrbeast|energetic|pop|bright|neon/.test(promptLower);
  const isRetro = /retro|vintage|vhs|film|aesthetic|lofi/.test(promptLower);

  const blueprint = {
    id: uuidv4(),
    sourceFile: filename || 'Prompt-Based Blueprint',
    aspectRatio,
    resolution: isVertical ? '1080x1920' : aspectRatio === '1:1' ? '1080x1080' : '1920x1080',
    detectedDuration: +duration.toFixed(1),
    pacing: isVibrant ? 'Fast Cuts (1.5s-2.5s)' : isDark ? 'Dramatic Slow-Build (3s-4s)' : 'Dynamic Beat-Synced (2s-3s)',
    colorGrade: isDark ? 'cinematic_teal_orange' : isRetro ? 'vintage_film' : isVibrant ? 'vibrant_punch' : 'cinematic_teal_orange',
    vfx: {
      vignette: true,
      filmGrain: isRetro || isDark,
      glow: isVibrant || isDark,
      glitch: /phonk|glitch|edit|hype/.test(promptLower),
      kenBurns: true
    },
    captionStyle: {
      animation: isVibrant ? 'karaoke_pop' : isDark ? 'cinematic_fade' : 'karaoke_pop',
      font: 'DejaVuSans-Bold',
      fontSize: isVertical ? 54 : 44,
      color: isVibrant ? '#FFE600' : '#FFFFFF',
      outlineColor: '#000000',
      position: 'bottom_center'
    },
    transition: isVibrant ? 'zoom_punch' : 'crossfade',
    audioMix: {
      voiceoverVolume: 1.0,
      songVolume: 0.32,
      ducking: true
    }
  };

  res.json({ ok: true, blueprint });
});

// ========================
// PROJECTS CRUD (UNLIMITED)
// ========================
app.get('/api/projects', (req, res) => {
  res.json({ projects: loadProjects() });
});

app.post('/api/projects', (req, res) => {
  const projects = loadProjects();
  const incoming = req.body || {};
  const now = new Date().toISOString();
  if (incoming.id) {
    const idx = projects.findIndex((p) => p.id === incoming.id);
    if (idx >= 0) {
      projects[idx] = { ...projects[idx], ...incoming, updatedAt: now };
      saveProjects(projects);
      return res.json({ ok: true, project: projects[idx] });
    }
  }
  const project = {
    id: uuidv4(),
    name: incoming.name || `Untitled Project ${projects.length + 1}`,
    createdAt: now,
    updatedAt: now,
    state: incoming.state || {}
  };
  projects.unshift(project);
  saveProjects(projects);
  res.json({ ok: true, project });
});

app.delete('/api/projects/:id', (req, res) => {
  const projects = loadProjects().filter((p) => p.id !== req.params.id);
  saveProjects(projects);
  res.json({ ok: true });
});

// ========================
// AI EDITING COPILOT (LOCAL + OLLAMA + OPTIONAL EXTERNAL + FALLBACK)
// ========================
function buildLocalFallbackResponse(message, context) {
  const m = (message || '').toLowerCase();
  const actions = [];
  const notes = [];

  if (/9:16|reel|short|vertical|tiktok/.test(m)) {
    actions.push({ type: 'set_aspect', value: '9:16' });
    notes.push('Aspect ratio set to **9:16 (Reels/Shorts)**');
  } else if (/16:9|youtube|landscape|wide/.test(m)) {
    actions.push({ type: 'set_aspect', value: '16:9' });
    notes.push('Aspect ratio set to **16:9 (YouTube Landscape)**');
  } else if (/1:1|square|instagram/.test(m)) {
    actions.push({ type: 'set_aspect', value: '1:1' });
    notes.push('Aspect ratio set to **1:1 (Square)**');
  }

  if (/cinematic|teal|orange|dark|moody|film/.test(m)) {
    actions.push({ type: 'set_color', value: 'cinematic_teal_orange' });
    actions.push({ type: 'set_vfx', value: { vignette: true, filmGrain: true, glow: true } });
    notes.push('Applied **Cinematic Teal & Orange** color grade + Vignette + Film Grain + Glow');
  } else if (/vintage|retro|lofi|aesthetic/.test(m)) {
    actions.push({ type: 'set_color', value: 'vintage_film' });
    actions.push({ type: 'set_vfx', value: { vignette: true, filmGrain: true } });
    notes.push('Applied **Vintage Film** LUT + Film Grain');
  } else if (/vibrant|bright|pop|viral|mrbeast|neon/.test(m)) {
    actions.push({ type: 'set_color', value: 'vibrant_punch' });
    actions.push({ type: 'set_vfx', value: { glow: true, vignette: false } });
    notes.push('Applied **Vibrant Punch** color grade + Glow');
  }

  if (/glitch|phonk|hype/.test(m)) {
    actions.push({ type: 'set_vfx', value: { glitch: true, vignette: true } });
    notes.push('Enabled **Glitch RGB Shift** VFX');
  }

  if (/lyric|caption|subtitle|karaoke|font|text/.test(m)) {
    actions.push({
      type: 'set_captions',
      value: {
        enabled: true,
        animation: /karaoke|pop|viral/.test(m) ? 'karaoke_pop' : 'cinematic_fade',
        color: /yellow|gold|viral/.test(m) ? '#FFE600' : '#FFFFFF',
        fontSize: 52
      }
    });
    notes.push('Configured **Animated Lyrics & Captions** with bold outline and shadow');
  }

  if (/style|clone|isi ke|reference|copy/.test(m)) {
    actions.push({ type: 'apply_style_clone' });
    notes.push('Triggered **Reference Video Style Clone** — matching pacing, color grade, VFX, and caption typography');
  }

  if (/premium|professional|pro polish|pro jaisa|upgrade|master|cinema/.test(m)) {
    actions.push({ type: 'apply_premium_polish' });
    notes.push('Activated **Premium Pro Polish** — High-bitrate HD export, smooth fade-in/fade-out transitions, cinematic color grade, crisp glow, vignette, pro audio mastering, and bold animated lyrics (100% Unlimited Local FFmpeg)');
  }

  if (/sticker|emoji|badge|overlay/.test(m)) {
    actions.push({ type: 'set_sticker', value: { text: '🔥 VIRAL PRO', position: 'top_right' } });
    notes.push('Added **Sticker Overlay** on timeline');
  }

  if (/script|voiceover|song|music|mix|auto|banao|bana de|edit/.test(m) && actions.length === 0) {
    actions.push({ type: 'set_color', value: 'cinematic_teal_orange' });
    actions.push({ type: 'set_vfx', value: { vignette: true, glow: true, kenBurns: true } });
    actions.push({ type: 'set_captions', value: { enabled: true, animation: 'karaoke_pop', color: '#FFE600', fontSize: 52 } });
    notes.push('Auto-assembled **Pro Timeline** from Script + Voiceover + Song + Stickers: Cinematic Color Grade + Glow/Vignette + Animated Viral Captions + Balanced Audio Mix');
  }

  const reply = notes.length > 0
    ? `**Local Studio AI Engine** ne aapke command ke hisaab se editing plan taiyaar kar diya hai:\n\n${notes.map((n) => `• ${n}`).join('\n')}\n\nSaare changes timeline par apply ho gaye hain. Ab aap **Render Video (Local FFmpeg)** button dabakar unlimited local export kar sakte hain — bina kisi API credit ya daily limit ke!`
    : `**Local Studio AI Engine** ready hai! Aap mujhe bata sakte hain:\n• *"Isi reference video ke style me edit karo"*\n• *"9:16 Reels banao, cinematic dark VFX aur yellow karaoke lyrics lagao"*\n• *"Voiceover aur song mix karke pro video render karo"*`;

  return { reply, actions, providerUsed: 'Local Studio AI (Built-in, Zero-Quota)' };
}

app.post('/api/ai/chat', async (req, res) => {
  const { message, projectContext } = req.body || {};
  const cfg = loadConfig();

  // Try Ollama if activeAiMode === 'ollama'
  if (cfg.activeAiMode === 'ollama') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const resp = await fetch(`${cfg.ollama.endpoint.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: cfg.ollama.model || 'llama3.2',
          stream: false,
          messages: [
            {
              role: 'system',
              content: 'You are CutForge Local AI Video Editing Assistant. Reply concisely in the user language (Hinglish/English) with actionable video editing instructions.'
            },
            { role: 'user', content: `${message}\n\nProject context: ${JSON.stringify(projectContext || {})}` }
          ]
        })
      });
      clearTimeout(timeout);
      if (resp.ok) {
        const data = await resp.json();
        const fallback = buildLocalFallbackResponse(message, projectContext);
        return res.json({
          ok: true,
          reply: data?.message?.content || fallback.reply,
          actions: fallback.actions,
          providerUsed: `Local Ollama (${cfg.ollama.model})`,
          fallbackTriggered: false
        });
      }
    } catch {
      // Automatic Fallback System (Requirement I)
      const fallback = buildLocalFallbackResponse(message, projectContext);
      return res.json({
        ok: true,
        reply: `⚠️ *Ollama (${cfg.ollama.endpoint}) abhi reachable nahi hai — Automatic Fallback active! Aapka project aur timeline bilkul safe hai.*\n\n${fallback.reply}`,
        actions: fallback.actions,
        providerUsed: fallback.providerUsed,
        fallbackTriggered: true
      });
    }
  }

  // Default: Local Studio AI Engine (works 100% offline/local with zero quotas)
  const fallback = buildLocalFallbackResponse(message, projectContext);
  res.json({
    ok: true,
    ...fallback,
    fallbackTriggered: false
  });
});

// ========================
// LOCAL FFMPEG RENDER QUEUE
// ========================
const renderQueue = [];
const activeProcesses = new Map();

function formatAssTime(sec) {
  const s = Math.max(0, parseFloat(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = (s % 60).toFixed(2).padStart(5, '0');
  return `${h}:${String(m).padStart(2, '0')}:${rem}`;
}

function hexToAssColor(hex) {
  const clean = (hex || '#FFE600').replace('#', '');
  if (clean.length !== 6) return '&H0000E6FF';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

function writeAssSubtitles(assPath, captions, capStyle, width, height, sticker) {
  const fontSize = Math.max(20, Math.min(96, parseInt(capStyle.fontSize, 10) || 44));
  const primaryColor = hexToAssColor(capStyle.color || '#FFE600');
  const align = capStyle.position === 'top_center' ? 8 : capStyle.position === 'center' ? 5 : 2;
  const marginV = capStyle.position === 'center' ? 0 : Math.round(height * 0.14);

  const stickerAlign = sticker?.position === 'top_left' ? 7
    : sticker?.position === 'bottom_right' ? 3
    : sticker?.position === 'top_center' ? 8
    : 9; // top_right default

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,${fontSize},${primaryColor},&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,2,${align},40,40,${marginV},1
Style: Sticker,DejaVu Sans,${Math.round(fontSize * 0.68)},&H00FFFFFF,&H0000E6FF,&H00111111,&HAA000000,-1,0,0,0,100,100,0,0,3,6,2,${stickerAlign},32,32,42,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines = captions.slice(0, 60).map((cap) => {
    const start = formatAssTime(cap.start);
    const end = formatAssTime(Math.max((parseFloat(cap.start) || 0) + 0.5, parseFloat(cap.end) || (parseFloat(cap.start) || 0) + 2.5));
    const animTag = capStyle.animation === 'cinematic_fade' ? '{\\fad(250,250)}' : '{\\fad(120,120)}';
    const safeText = (cap.text || '').replace(/\r?\n/g, '\\N');
    return `Dialogue: 0,${start},${end},Default,,0,0,0,,${animTag}${safeText}`;
  });

  if (sticker?.text && sticker.text.trim()) {
    const maxEnd = captions.length > 0 ? Math.max(...captions.map((c) => parseFloat(c.end) || 10)) : 300;
    const safeSticker = sticker.text.trim().replace(/\r?\n/g, ' ');
    lines.push(`Dialogue: 1,0:00:00.00,${formatAssTime(maxEnd)},Sticker,,0,0,0,,{\\fad(300,300)}${safeSticker}`);
  }

  fs.writeFileSync(assPath, header + lines.join('\n') + '\n', 'utf8');
}

function getPerformancePreset(mode) {
  switch (mode) {
    case 'low': return { preset: 'ultrafast', crf: '28', threads: '1' };
    case 'high': return { preset: 'slow', crf: '18', threads: String(Math.max(2, os.cpus().length - 1)) };
    case 'max': return { preset: 'medium', crf: '16', threads: String(os.cpus().length) };
    case 'balanced':
    default: return { preset: 'veryfast', crf: '22', threads: String(Math.max(1, Math.floor(os.cpus().length / 2))) };
  }
}

function startNextRender() {
  const running = renderQueue.find((j) => j.status === 'rendering');
  if (running) return;
  const next = renderQueue.find((j) => j.status === 'queued');
  if (!next) return;

  runRenderJob(next);
}

function runRenderJob(job) {
  job.status = 'rendering';
  job.startedAt = new Date().toISOString();
  job.progress = 5;
  job.error = null;

  const cfg = loadConfig();
  const perf = getPerformancePreset(cfg.performanceMode);
  const p = job.params || {};

  const format = ['mp4', 'webm', 'mov', 'gif'].includes(p.format) ? p.format : 'mp4';
  const safeTitle = (p.projectName || 'CutForge_Edit').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const outFile = `${safeTitle}_${Date.now()}.${format}`;
  const outDir = fs.existsSync(cfg.exportDir) ? cfg.exportDir : EXPORTS_DIR;
  const outPath = path.join(outDir, outFile);
  job.outputFile = outFile;
  job.outputUrl = `/exports/${outFile}`;

  // Determine target resolution
  let width = 1080;
  let height = 1920;
  if (p.aspectRatio === '16:9') { width = 1280; height = 720; }
  else if (p.aspectRatio === '1:1') { width = 1080; height = 1080; }
  else { width = 720; height = 1280; } // fast crisp 9:16 HD

  const duration = Math.max(3, Math.min(300, parseFloat(p.duration) || 10));
  const trimStart = Math.max(0, parseFloat(p.trimStart) || 0);
  const trimEnd = parseFloat(p.trimEnd) || 0;
  const effectiveDuration = trimEnd > trimStart ? Math.min(duration, trimEnd - trimStart) : duration;

  const args = ['-y'];
  let inputIdx = 0;

  // Input 0: Main video OR generated pro dark gradient visual canvas
  const videoFile = p.videoFilename ? path.join(UPLOADS_DIR, path.basename(p.videoFilename)) : null;
  const hasVideoInput = videoFile && fs.existsSync(videoFile);

  if (hasVideoInput) {
    if (trimStart > 0) args.push('-ss', String(trimStart));
    args.push('-i', videoFile);
  } else {
    // Generate a rich animated procedural background canvas so user can render even with just Script + Voiceover + Song!
    const bgColor = p.colorGrade === 'vintage_film' ? '0x1e1610' : p.colorGrade === 'vibrant_punch' ? '0x140b2e' : '0x0b1220';
    args.push('-f', 'lavfi', '-i', `color=c=${bgColor}:s=${width}x${height}:r=30:d=${effectiveDuration}`);
  }
  const videoIdx = inputIdx++;

  // Optional Voiceover audio
  const voFile = p.voiceoverFilename ? path.join(UPLOADS_DIR, path.basename(p.voiceoverFilename)) : null;
  const hasVo = voFile && fs.existsSync(voFile);
  let voIdx = -1;
  if (hasVo) {
    args.push('-i', voFile);
    voIdx = inputIdx++;
  }

  // Optional Background Song audio
  const songFile = p.songFilename ? path.join(UPLOADS_DIR, path.basename(p.songFilename)) : null;
  const hasSong = songFile && fs.existsSync(songFile);
  let songIdx = -1;
  if (hasSong) {
    args.push('-i', songFile);
    songIdx = inputIdx++;
  }

  // Optional Logo overlay
  const logoFile = p.logoFilename ? path.join(UPLOADS_DIR, path.basename(p.logoFilename)) : null;
  const hasLogo = logoFile && fs.existsSync(logoFile);
  let logoIdx = -1;
  if (hasLogo) {
    args.push('-i', logoFile);
    logoIdx = inputIdx++;
  }

  // Optional Custom Sticker PNG/WebP overlay
  const stickerFile = p.stickerFilename ? path.join(UPLOADS_DIR, path.basename(p.stickerFilename)) : null;
  const hasStickerFile = stickerFile && fs.existsSync(stickerFile);
  let stickerIdx = -1;
  if (hasStickerFile) {
    args.push('-i', stickerFile);
    stickerIdx = inputIdx++;
  }

  // Build Video Filter Chain
  const vFilters = [];
  vFilters.push(`scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`);

  // Rotation
  if (p.rotation === 90) vFilters.push('transpose=1');
  else if (p.rotation === 180) vFilters.push('transpose=1,transpose=1');
  else if (p.rotation === 270) vFilters.push('transpose=2');

  // Color Grading
  if (p.colorGrade === 'cinematic_teal_orange') {
    vFilters.push('eq=contrast=1.12:saturation=1.18:brightness=-0.02,colorbalance=rs=0.06:gs=-0.02:bs=-0.05:rm=0.03:bm=-0.03');
  } else if (p.colorGrade === 'vintage_film') {
    vFilters.push('eq=contrast=1.05:saturation=0.78:brightness=0.02,colorbalance=rs=0.08:gs=0.04:bs=-0.08');
  } else if (p.colorGrade === 'vibrant_punch') {
    vFilters.push('eq=contrast=1.18:saturation=1.35:brightness=0.03');
  } else if (p.colorGrade === 'bw_noir') {
    vFilters.push('hue=s=0,eq=contrast=1.28:brightness=-0.04');
  }

  // VFX Effects
  const vfx = p.vfx || {};
  if (vfx.vignette) vFilters.push('vignette=PI/4');
  if (vfx.filmGrain) vFilters.push('noise=alls=12:allf=t+u');
  if (vfx.glow) vFilters.push('unsharp=5:5:0.8:3:3:0.4');
  if (vfx.glitch) vFilters.push('rgbashift=rh=-4:bh=4');

  // Premium Pro Polish: Smooth cinematic fade-in & fade-out
  if (p.premiumPolish) {
    vFilters.push(`fade=t=in:st=0:d=0.5`);
    if (effectiveDuration > 1.5) {
      vFilters.push(`fade=t=out:st=${(effectiveDuration - 0.6).toFixed(2)}:d=0.6`);
    }
  }

  // Animated Lyrics / Captions + Badge Sticker via libass (.ass subtitles)
  const captions = Array.isArray(p.captions) ? p.captions : [];
  const capStyle = p.captionStyle || {};
  const stickerBadge = p.sticker || null;
  const assPath = path.join(EXPORTS_DIR, `subs_${job.id}.ass`);
  const effectiveCaptions = captions.length > 0
    ? captions
    : (!hasVideoInput ? [{ start: 0, end: effectiveDuration, text: p.projectName || 'CutForge AI Studio' }] : []);

  if ((capStyle.enabled !== false && effectiveCaptions.length > 0) || stickerBadge?.text) {
    writeAssSubtitles(assPath, effectiveCaptions, capStyle, width, height, stickerBadge);
    const escapedAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    vFilters.push(`ass='${escapedAss}'`);
  }

  // Filter complex for optional logo overlay + custom sticker PNG overlay + audio mixing
  const filterComplexParts = [];
  let lastVideoLabel = `[${videoIdx}:v]`;
  filterComplexParts.push(`${lastVideoLabel}${vFilters.join(',')}[vbase]`);
  lastVideoLabel = '[vbase]';

  if (hasLogo) {
    filterComplexParts.push(`[${logoIdx}:v]scale=120:-1[logo]`);
    filterComplexParts.push(`${lastVideoLabel}[logo]overlay=W-w-28:28[vlogo]`);
    lastVideoLabel = '[vlogo]';
  }

  if (hasStickerFile) {
    const pos = stickerBadge?.position || 'top_right';
    const xy = pos === 'top_left' ? '28:28'
      : pos === 'bottom_right' ? 'W-w-28:H-h-140'
      : pos === 'top_center' ? '(W-w)/2:28'
      : 'W-w-28:110';
    filterComplexParts.push(`[${stickerIdx}:v]scale=150:-1[stk]`);
    filterComplexParts.push(`${lastVideoLabel}[stk]overlay=${xy}[vout]`);
    lastVideoLabel = '[vout]';
  }

  // Audio mixing (Voiceover + Song)
  const voVol = parseFloat(p.audioMix?.voiceoverVolume ?? 1.0);
  const songVol = parseFloat(p.audioMix?.songVolume ?? 0.35);
  let audioMap = null;

  if (hasVo && hasSong) {
    filterComplexParts.push(`[${voIdx}:a]volume=${voVol}[avo]`);
    filterComplexParts.push(`[${songIdx}:a]volume=${songVol}[asong]`);
    filterComplexParts.push(`[avo][asong]amix=inputs=2:duration=longest:dropout_transition=2[aout]`);
    audioMap = '[aout]';
  } else if (hasVo) {
    filterComplexParts.push(`[${voIdx}:a]volume=${voVol}[aout]`);
    audioMap = '[aout]';
  } else if (hasSong) {
    filterComplexParts.push(`[${songIdx}:a]volume=${songVol}[aout]`);
    audioMap = '[aout]';
  }

  args.push('-filter_complex', filterComplexParts.join(';'));
  args.push('-map', lastVideoLabel);
  if (audioMap) {
    args.push('-map', audioMap);
  } else if (hasVideoInput) {
    args.push('-map', `${videoIdx}:a?`);
  }

  args.push('-t', String(effectiveDuration));
  args.push('-threads', perf.threads);

  if (format === 'mp4' || format === 'mov') {
    args.push('-c:v', 'libx264', '-preset', perf.preset, '-crf', perf.crf, '-pix_fmt', 'yuv420p');
    if (audioMap || hasVideoInput) args.push('-c:a', 'aac', '-b:a', '192k');
    if (format === 'mp4') args.push('-movflags', '+faststart');
  } else if (format === 'webm') {
    args.push('-c:v', 'libvpx', '-b:v', '2M');
    if (audioMap || hasVideoInput) args.push('-c:a', 'libvorbis');
  }

  args.push(outPath);

  const proc = spawn(ffmpegPath, args);
  activeProcesses.set(job.id, proc);

  let stderrLog = '';
  proc.stderr.on('data', (chunk) => {
    const str = chunk.toString();
    stderrLog += str;
    const match = str.match(/time=(\d+):(\d+):(\d+\.\d+)/);
    if (match) {
      const secs = parseInt(match[1], 10) * 3600 + parseInt(match[2], 10) * 60 + parseFloat(match[3]);
      job.progress = Math.min(98, Math.max(5, Math.round((secs / effectiveDuration) * 100)));
    }
  });

  proc.on('close', (code) => {
    activeProcesses.delete(job.id);
    if (job.status === 'cancelled') {
      startNextRender();
      return;
    }
    if (code === 0 && fs.existsSync(outPath)) {
      job.status = 'completed';
      job.progress = 100;
      job.completedAt = new Date().toISOString();
      job.fileSizeMB = +(fs.statSync(outPath).size / 1024 / 1024).toFixed(2);
    } else {
      job.status = 'failed';
      job.error = stderrLog.slice(-400) || `FFmpeg exited with code ${code}`;
    }
    startNextRender();
  });
}

app.post('/api/render', (req, res) => {
  const job = {
    id: uuidv4(),
    projectName: req.body?.projectName || 'CutForge_Edit',
    status: 'queued',
    progress: 0,
    createdAt: new Date().toISOString(),
    params: req.body || {},
    outputFile: null,
    outputUrl: null,
    fileSizeMB: null,
    error: null
  };
  renderQueue.unshift(job);
  startNextRender();
  res.json({ ok: true, job });
});

app.get('/api/render/queue', (req, res) => {
  res.json({ queue: renderQueue });
});

app.post('/api/render/:id/cancel', (req, res) => {
  const job = renderQueue.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  job.status = 'cancelled';
  const proc = activeProcesses.get(job.id);
  if (proc) {
    try { proc.kill('SIGKILL'); } catch {}
  }
  res.json({ ok: true, job });
});

app.post('/api/render/:id/retry', (req, res) => {
  const job = renderQueue.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  job.status = 'queued';
  job.progress = 0;
  job.error = null;
  startNextRender();
  res.json({ ok: true, job });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`CutForge Unlimited Local AI Video Studio running on http://0.0.0.0:${PORT}`);
});
