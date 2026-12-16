
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const archiver = require("archiver");
const crypto = require("crypto");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = (process.env.BASE_URL ||
  "https://html2apk-ultra-server.onrender.com").replace(/\/$/, "");

const OWNER = "jeffersonhernandezdavila-ux";
const REPO = "html2apk-ultra-server-v2";
const WORKFLOW = "android-build.yml";
const BRANCH = "main";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024,
    files: 500
  }
});

const jobs = new Map();

app.use(cors());
app.use(express.json({ limit: "2mb" }));

app.get("/", (req, res) => {
  res.json({
    name: "HTML2APK ULTRA",
    version: "2.1.0",
    status: "online"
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

function cleanRelativePath(value) {
  const normalized = String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");

  const parts = normalized.split("/").filter(Boolean);

  if (
    !parts.length ||
    parts.some(p => p === "." || p === "..") ||
    normalized.includes("\0")
  ) {
    throw new Error("Nombre de archivo no permitido");
  }

  return parts.join("/");
}

function validApplicationId(value) {
  return /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(value);
}

app.post("/api/build", upload.array("files", 500), async (req, res) => {
  let job;

  try {
    if (!GITHUB_TOKEN) {
      return res.status(500).json({
        success: false,
        error: "Falta GITHUB_TOKEN en las variables de Render"
      });
    }

    const files = req.files || [];

    if (!files.length) {
      return res.status(400).json({
        success: false,
        error: "No se recibieron archivos del proyecto"
      });
    }

    let config;

    try {
      config = JSON.parse(req.body.config || "{}");
    } catch {
      return res.status(400).json({
        success: false,
        error: "La configuración del proyecto no es JSON válido"
      });
    }

    const appConfig = config.app || {};
    const projectConfig = config.project || {};

    const appName = String(
      appConfig.name || req.body.projectName || "Mi aplicación"
    ).trim();

    const applicationId = String(
      appConfig.applicationId || "com.html2apkultra.app"
    ).trim();

    if (!validApplicationId(applicationId)) {
      return res.status(400).json({
        success: false,
        error: "El identificador Android no es válido"
      });
    }

    const entry = cleanRelativePath(
      projectConfig.entry || "index.html"
    );

    if (!files.some(f => {
      try {
        return cleanRelativePath(
          f.originalname || f.filename
        ) === entry;
      } catch {
        return false;
      }
    })) {
      return res.status(400).json({
        success: false,
        error: `No se encontró el archivo principal: ${entry}`
      });
    }

    const id = crypto.randomUUID();
    const downloadToken = crypto.randomBytes(32).toString("hex");
    const callbackToken = crypto.randomBytes(32).toString("hex");

    job = {
      id,
      appName,
      applicationId,
      status: "preparing",
      error: null,
      zip: null,
      apk: null,
      downloadToken,
      callbackToken,
      createdAt: Date.now()
    };

    jobs.set(id, job);

    const archive = archiver("zip", {
      zlib: { level: 6 }
    });

    const chunks = [];

    archive.on("data", chunk => chunks.push(chunk));

    const finished = new Promise((resolve, reject) => {
      archive.on("end", resolve);
      archive.on("error", reject);
    });

    for (const file of files) {
      const name = cleanRelativePath(
        file.originalname || file.filename
      );

      archive.append(file.buffer, { name });
    }

    archive.append(JSON.stringify(config), {
      name: "__html2apk_config.json"
    });

    await archive.finalize();
    await finished;

    job.zip = Buffer.concat(chunks);
    job.status = "queued";

    const projectUrl =
      `${BASE_URL}/api/projects/${id}/download`;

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
      job.error = `GitHub Actions respondió ${response.status}: ${detail}`;
      job.zip = null;

      return res.status(502).json({
        success: false,
        id,
        error: job.error
      });
    }

    res.json({
      success: true,
      id,
      status: "queued",
      message: "Compilación enviada a GitHub Actions",
      statusUrl: `/api/build/${id}`
    });

  } catch (error) {
    if (job) {
      job.status = "failed";
      job.error = error.message;
      job.zip = null;
    }

    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

app.get("/api/projects/:id/download", (req, res) => {
  const job = jobs.get(req.params.id);

  if (
    !job ||
    !job.zip ||
    req.query.token !== job.downloadToken
  ) {
    return res.status(404).json({
      success: false,
      error: "Proyecto no encontrado o enlace vencido"
    });
  }

  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="project.zip"'
  );

  res.send(job.zip);
});

function authorizeCallback(req, res, job) {
  if (
    !job ||
    req.get("Authorization") !== `Bearer ${job.callbackToken}`
  ) {
    res.status(403).json({
      success: false,
      error: "Autorización no válida"
    });
    return false;
  }

  return true;
}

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
    downloadUrl: job.apk
      ? `${BASE_URL}/api/build/${job.id}/download`
      : null
  });
});

app.post(
  "/api/build/:id/result",
  upload.single("apk"),
  (req, res) => {
    const job = jobs.get(req.params.id);

    if (!authorizeCallback(req, res, job)) return;

    if (!req.file || !req.file.buffer.length) {
      return res.status(400).json({
        success: false,
        error: "No se recibió un APK válido"
      });
    }

    job.apk = req.file.buffer;
    job.zip = null;
    job.status = "completed";

    res.json({
      success: true,
      status: "completed"
    });
  }
);

app.post("/api/build/:id/failure", (req, res) => {
  const job = jobs.get(req.params.id);

  if (!authorizeCallback(req, res, job)) return;

  job.status = "failed";
  job.error = String(req.body?.error || "Falló la compilación");
  job.zip = null;

  res.json({ success: true });
});

app.get("/api/build/:id/download", (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job || !job.apk) {
    return res.status(404).json({
      success: false,
      error: "El APK todavía no está disponible"
    });
  }

  res.setHeader(
    "Content-Type",
    "application/vnd.android.package-archive"
  );

  res.setHeader(
    "Content-Disposition",
    'attachment; filename="application.apk"'
  );

  res.send(job.apk);
});

app.listen(PORT, () => {
  console.log(`HTML2APK ULTRA activo en el puerto ${PORT}`);
});
  
