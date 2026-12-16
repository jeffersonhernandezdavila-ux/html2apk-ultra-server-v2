
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "10mb" }));

const jobs = new Map();

app.get("/", (req, res) => {
  res.json({
    name: "HTML2APK & EXE ULTRA",
    version: "2.0.0",
    status: "online",
    message: "Servidor funcionando correctamente"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    status: "online",
    timestamp: new Date().toISOString()
  });
});

app.post("/api/build", (req, res) => {
  const { projectName, platform } = req.body || {};

  if (!projectName || !platform) {
    return res.status(400).json({
      success: false,
      error: "Falta el nombre del proyecto o la plataforma"
    });
  }

  if (!["android", "windows"].includes(platform)) {
    return res.status(400).json({
      success: false,
      error: "Plataforma no válida"
    });
  }

  const id = crypto.randomUUID();

  const job = {
    id,
    projectName: String(projectName).slice(0, 80),
    platform,
    status: "waiting",
    message: "Solicitud recibida. Pendiente de un compilador.",
    createdAt: new Date().toISOString()
  };

  jobs.set(id, job);

  res.status(202).json({
    success: true,
    message: "Solicitud registrada correctamente",
    job
  });
});

app.get("/api/build/:id", (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job) {
    return res.status(404).json({
      success: false,
      error: "Trabajo no encontrado"
    });
  }

  res.json({ success: true, job });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`HTML2APK ULTRA funcionando en puerto ${PORT}`);
});
                      
