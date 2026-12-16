
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const archiver = require("archiver");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: 500 }
});

const jobs = new Map();
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const OWNER = "jeffersonhernandezdavila-ux";
const REPO = "html2apk-ultra-server-v2";
const WORKFLOW = "android-build.yml";
const BRANCH = "main";
const BASE_URL = process.env.BASE_URL ||
  "https://html2apk-ultra-server.onrender.com";

app.use(cors());
app.use(express.json({ limit: "2mb" }));

app.get("/", (req, res) => {
  res.json({
    name: "HTML2APK ULTRA",
    status: "online",
    version: "2.0.0"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    status: "online",
    service: "HTML2APK ULTRA",
    time: new Date().toISOString()
  });
});

function safeName(name) {
  return path.basename(String(name || "index.html"))
    .replace(/[^a-zA-Z0-9._-]/g, "_");
}

app.post("/api/build", upload.array("files", 500), async (req, res) => {
  try {
    if (!GITHUB_TOKEN) {
      return res.status(500).json({
        success: false,
        error: "Falta configurar GITHUB_TOKEN en Render"
      });
    }

    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({
        success: false,
        error: "No se recibieron archivos"
      });
    }

    let config = {};
    try {
      config = JSON.parse(req.body.config || "{}");
    } catch {
      return res.status(400).json({
        success: false,
        error: "Configuración JSON inválida"
      });
    }

    const appName = config.app?.name ||
      req.body.projectName || "Mi aplicación";

    const applicationId = config.app?.applicationId ||
      "com.html2apkultra.app";

    if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(applicationId)) {
      return res.status(400).json({
        success: false,
        error: "Application ID inválido"
      });
    }

    const id = crypto.randomUUID();
    const downloadToken = crypto.randomBytes(24).toString("hex");
    const callbackToken = crypto.randomBytes(24).toString("hex");

    const job = {
      id,
      status: "preparing",
      appName,
      applicationId,
      createdAt: Date.now(),
      downloadToken,
      callbackToken,
      result: null,
      error: null
    };

    jobs.set(id, job);

    const archive = archiver("zip", { zlib: { level: 6 } });
    const chunks = [];

    archive.on("data", chunk => chunks.push(chunk));

    const zipReady = new Promise((resolve, reject) => {
      archive.on("end", resolve);
      archive.on("error", reject);
    });

    for (const file of files) {
      const relative = String(file.originalname || file.fieldname)
        .replace(/\\/g, "/")
        .split("/")
        .filter(part =>
          part && part !== "." && part !== ".."
        )
        .join("/");

      if (!relative) continue;
      archive.append(file.buffer, { name: relative });
    }

    archive.append(JSON.stringify(config), {
      name: "__html2apk_config.json"
    });

    await archive.finalize();
    await zipReady;

    const zip = Buffer.concat(chunks);
    const projectUrl = `${BASE_URL}/api/projects/${id}/download`;

    job.zip = zip;
    job.status = "queued";

    const dispatchUrl =
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}/dispatches`;

    const response = await fetch(dispatchUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        ref: BRANCH,
        inputs: {
          job_id: id,
          project_url: projectUrl,
          download_token: downloadToken,
          callback_url: `${BASE_URL}/api/build/${id}/result`,
          callback_token: callbackToken
        }
      })
    });

    if (!response.ok) {
      const detail = await response.text();
      job.status = "failed";
      job.error = "GitHub no pudo iniciar la compilación: " + detail;
      return res.status(502).json({
        success: false,
        id,
        error: job.error
      });
    }

    res.json({
      success: true,
      id,
      status: job.status,
      message: "Compilación enviada a GitHub Actions",
      statusUrl: `/api/build/${id}`
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

app.get("/api/projects/:id/download", (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job || !job.zip ||
      req.query.token !== job.downloadToken) {
    return res.status(404).json({
      success: false,
      error: "Proyecto no encontrado"
    });
  }

  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="project.zip"'
  );
  res.send(job.zip);
});

app.get("/api/build/:id", (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job) {
    return res.status(404).json({
      success: false,
      error: "Trabajo no encontrado"
    });
  }

  res.json({
    success: true,
    id: job.id,
    status: job.status,
    appName: job.appName,
    error: job.error,
    downloadUrl: job.result
      ? `${BASE_URL}/api/build/${job.id}/download`
      : null
  });
});

app.post("/api/build/:id/result", upload.single("apk"), (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job ||
      req.headers.authorization !== `Bearer ${job.callbackToken}`) {
    return res.status(403).json({
      success: false,
      error: "Autorización inválida"
    });
  }

  if (!req.file) {
    return res.status(400).json({
      success: false,
      error: "No se recibió el APK"
    });
  }

  job.result = req.file.buffer;
  job.status = "completed";
  job.zip = null;

  res.json({ success: true, status: job.status });
});

app.get("/api/build/:id/download", (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job || !job.result) {
    return res.status(404).json({
      success: false,
      error: "APK todavía no disponible"
    });
  }

  res.setHeader("Content-Type", "application/vnd.android.package-archive");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="application.apk"'
  );

  res.send(job.result);
});

app.post("/api/build/:id/failure", express.json(), (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job ||
      req.headers.authorization !== `Bearer ${job.callbackToken}`) {
    return res.status(403).json({
      success: false,
      error: "Autorización inválida"
    });
  }

  job.status = "failed";
  job.error = String(req.body.error || "Error de compilación");
  job.zip = null;

  res.json({ success: true });
});

app.listen(PORT, () => {
  console.log(`HTML2APK ULTRA escuchando en ${PORT}`);
});
        
