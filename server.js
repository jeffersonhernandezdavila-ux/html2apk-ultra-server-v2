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
  limits: { fileSize: 100 * 1024 * 1024 } // hasta 100 MB
});

app.get('/', (req, res) => {
  res.json({
    ok: true,
    service: 'html2apk-ultra-server-v2',
    endpoints: ['POST /upload', 'GET /download/:filename', 'POST /trigger-win32']
  });
});

// Recibe el archivo (.zip o .html) y devuelve la URL pública para GitHub Actions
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

// Sirve el archivo para que GitHub Actions lo descargue
app.get('/download/:filename', (req, res) => {
  const safeFile = path.basename(req.params.filename);
  const filePath = path.join(uploadsDir, safeFile);

  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Archivo no encontrado o expirado.');
  }

  return res.download(filePath, safeFile);
});

// Opcional: dispara el workflow build-win32.yml desde el servidor usando GITHUB_TOKEN en Render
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

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});
