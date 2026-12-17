const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safeName}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }
});

// Sirve el HTML principal cuando entras a la URL de Render
app.get('/', (req, res) => {
  const htmlPath = path.join(__dirname, 'index.html');
  if (fs.existsSync(htmlPath)) {
    return res.sendFile(htmlPath);
  }
  return res.json({
    ok: true,
    service: 'html2apk-ultra-server-v2',
    endpoints: ['POST /upload', 'GET /download/:filename', 'POST /trigger-win32', 'GET /build-status']
  });
});

app.post('/upload', upload.single('gameFile'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ ok: false, error: 'No se recibió ningún archivo.' });
  }

  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const downloadUrl = `${baseUrl}/download/${encodeURIComponent(req.file.filename)}`;

  return res.json({
    ok: true,
    filename: req.file.filename,
    downloadUrl
  });
});

app.get('/download/:filename', (req, res) => {
  const safeFile = path.basename(req.params.filename);
  const filePath = path.join(uploadsDir, safeFile);

  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Archivo no encontrado o expirado.');
  }

  return res.download(filePath, safeFile);
});

app.post('/trigger-win32', async (req, res) => {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO || 'jeffersonhernandezdavila-ux/html2apk-ultra-server-v2';

  if (!token) {
    return res.status(400).json({
      ok: false,
      error: 'Falta GITHUB_TOKEN en las variables de entorno de Render.'
    });
  }

  const {
    app_name = 'LaRebelionDeSanta',
    game_url = '',
    width = '1024',
    height = '600',
    fullscreen = 'false'
  } = req.body || {};

  try {
    const ghRes = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/build-win32.yml/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ref: 'main',
          inputs: {
            app_name: String(app_name),
            game_url: String(game_url),
            width: String(width),
            height: String(height),
            fullscreen: String(fullscreen)
          }
        })
      }
    );

    if (!ghRes.ok) {
      const errText = await ghRes.text();
      return res.status(ghRes.status).json({ ok: false, error: errText });
    }

    return res.json({ ok: true, message: 'Workflow build-win32.yml disparado en GitHub Actions.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Consulta el último run de GitHub Actions para mostrar estado y errores en el mini cuadro
app.get('/build-status', async (req, res) => {
  const repo = req.query.repo || process.env.GITHUB_REPO || 'jeffersonhernandezdavila-ux/html2apk-ultra-server-v2';
  const token = process.env.GITHUB_TOKEN;

  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const runsRes = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/build-win32.yml/runs?per_page=1`,
      { headers }
    );

    if (!runsRes.ok) {
      const txt = await runsRes.text();
      return res.status(runsRes.status).json({ ok: false, error: txt });
    }

    const runsData = await runsRes.json();
    const run = runsData.workflow_runs && runsData.workflow_runs[0];
    if (!run) {
      return res.json({ ok: true, status: 'none', message: 'Aún no hay ejecuciones registradas.' });
    }

    let failedSteps = [];
    if (run.conclusion === 'failure' && run.jobs_url) {
      const jobsRes = await fetch(run.jobs_url, { headers });
      if (jobsRes.ok) {
        const jobsData = await jobsRes.json();
        for (const job of jobsData.jobs || []) {
          for (const step of job.steps || []) {
            if (step.conclusion === 'failure') {
              failedSteps.push(`${job.name} -> ${step.name}`);
            }
          }
        }
      }
    }

    return res.json({
      ok: true,
      id: run.id,
      status: run.status,
      conclusion: run.conclusion,
      html_url: run.html_url,
      failedSteps
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});
    
