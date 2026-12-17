const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 10000;
const UPLOAD_DIR = path.join(__dirname, "uploads");

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(cors());
app.use(express.json({ limit: "25mb" }));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const safeName = `${Date.now()}-${(file.originalname || "game.html").replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    cb(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }
});

app.get("/", (req, res) => {
  res.json({ ok: true, service: "html2apk-ultra-server-v2" });
});

app.post("/upload", upload.single("file"), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No se recibió ningún archivo." });
    }
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    const downloadUrl = `${baseUrl}/download/${encodeURIComponent(req.file.filename)}`;
    return res.json({
      ok: true,
      filename: req.file.filename,
      downloadUrl
    });
  } catch (err) {
    console.error("Error en /upload:", err);
    return res.status(500).json({ error: err.message || "Error interno al subir archivo." });
  }
});

app.get("/download/:filename", (req, res) => {
  const safeFile = path.basename(req.params.filename);
  const fullPath = path.join(UPLOAD_DIR, safeFile);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: "Archivo no encontrado." });
  }
  return res.download(fullPath);
});

app.post("/trigger-win32", async (req, res) => {
  try {
    const { repo, gameName, game_url, token } = req.body || {};
    const ghToken = (token || process.env.GITHUB_TOKEN || "").trim();
    const targetRepo = (repo || "jeffersonhernandezdavila-ux/html2apk-ultra-server-v2").trim();

    if (!ghToken) {
      return res.status(400).json({ error: "Falta GITHUB_TOKEN en Render." });
    }
    if (!game_url) {
      return res.status(400).json({ error: "Falta game_url." });
    }

    const [owner, repoName] = targetRepo.split("/");
    if (!owner || !repoName) {
      return res.status(400).json({ error: "Repositorio inválido. Usa usuario/repo." });
    }

    const url = `https://api.github.com/repos/${owner}/${repoName}/actions/workflows/build-win32.yml/dispatches`;
    const ghRes = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          game_url: String(game_url),
          game_name: String(gameName || "JuegoWin32")
        }
      })
    });

    if (!ghRes.ok) {
      const errText = await ghRes.text();
      return res.status(ghRes.status).json({
        error: `GitHub rechazó el disparo (${ghRes.status}): ${errText}`
      });
    }

    return res.json({ ok: true, triggered: true, repo: targetRepo });
  } catch (err) {
    console.error("Error en /trigger-win32:", err);
    return res.status(500).json({ error: err.message || "Error al disparar GitHub Actions." });
  }
});

app.get("/check-exe", async (req, res) => {
  try {
    const targetRepo = (req.query.repo || "jeffersonhernandezdavila-ux/html2apk-ultra-server-v2").trim();
    const ghToken = (process.env.GITHUB_TOKEN || "").trim();
    const [owner, repoName] = targetRepo.split("/");
    if (!owner || !repoName) {
      return res.status(400).json({ ready: false, error: "Repositorio inválido." });
    }

    const headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (ghToken) headers.Authorization = `Bearer ${ghToken}`;

    const relRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/releases/tags/latest-win32`, { headers });
    if (!relRes.ok) {
      return res.json({ ready: false, status: "building" });
    }

    const relData = await relRes.json();
    const exeAsset = (relData.assets || []).find((a) => a.name && a.name.toLowerCase().endsWith(".exe"));
    if (!exeAsset) {
      return res.json({ ready: false, status: "building" });
    }

    return res.json({
      ready: true,
      status: "completed",
      fileName: exeAsset.name,
      exeUrl: exeAsset.browser_download_url
    });
  } catch (err) {
    return res.json({ ready: false, status: "checking", error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});
