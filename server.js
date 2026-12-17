const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// Carpeta temporal para subidas y builds
const uploadDir = path.join(__dirname, 'uploads');
const buildsDir = path.join(__dirname, 'builds');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);
if (!fs.existsSync(buildsDir)) fs.mkdirSync(buildsDir);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`)
});
const upload = multer({ storage });

// Página sencilla para subir el juego
app.get('/', (req, res) => {
  res.send(`
    <h2>Generador EXE - La Rebelión de Santa</h2>
    <form action="/build" method="POST" enctype="multipart/form-data">
      <label>Nombre del juego:</label><br>
      <input type="text" name="appName" value="LaRebelionDeSanta" required><br><br>
      <label>Sube tu index.html o un .zip con el juego:</label><br>
      <input type="file" name="gameFile" accept=".html,.zip" required><br><br>
      <button type="submit">Compilar a .EXE</button>
    </form>
  `);
});

app.post('/build', upload.single('gameFile'), (req, res) => {
  if (!req.file) return res.status(400).send('No subiste ningún archivo.');

  const appName = (req.body.appName || 'LaRebelionDeSanta').replace(/[^a-zA-Z0-9_-]/g, '');
  const jobId = Date.now().toString();
  const workDir = path.join(buildsDir, jobId);
  const resourcesDir = path.join(workDir, 'resources');

  fs.mkdirSync(resourcesDir, { recursive: true });

  try {
    // 1. Si es .zip, lo descomprimimos; si es .html, lo copiamos como index.html
    if (req.file.originalname.endsWith('.zip')) {
      const zip = new AdmZip(req.file.path);
      zip.extractAllTo(resourcesDir, true);
    } else {
      fs.copyFileSync(req.file.path, path.join(resourcesDir, 'index.html'));
    }

    // 2. Creamos el archivo de configuración de Neutralinojs
    const neuConfig = {
      applicationId: `js.neutralino.${appName.toLowerCase()}`,
      version: "1.0.0",
      defaultMode: "window",
      documentRoot: "/resources/",
      url: "/",
      enableServer: true,
      enableNativeAPI: false,
      modes: {
        window: {
          title: appName,
          width: 1024,
          height: 600,
          fullScreen: false,
          alwaysOnTop: false,
          resizable: true,
          exitProcessOnClose: true
        }
      },
      cli: {
        binaryName: appName,
        resourcesPath: "/resources/",
        extensionsPath: "/extensions/",
        clientLibrary: "/resources/js/neutralino.js",
        binaryVersion: "5.4.0",
        clientVersion: "5.4.0"
      }
    };

    fs.writeFileSync(path.join(workDir, 'neutralino.config.json'), JSON.stringify(neuConfig, null, 2));

    // 3. Ejecutamos el build usando neu CLI (instalado en el Dockerfile / Render)
    exec('neu update && neu build', { cwd: workDir }, (error, stdout, stderr) => {
      if (error) {
        console.error(stderr);
        return res.status(500).send(`Error al compilar: <pre>${stderr || error.message}</pre>`);
      }

      // 4. Empaquetamos el .exe de Windows + resources.neu en un ZIP para descargar
      const distDir = path.join(workDir, 'dist', appName);
      if (!fs.existsSync(distDir)) {
        return res.status(500).send('No se generó la carpeta dist. Revisa los logs.');
      }

      const outZip = new AdmZip();
      const files = fs.readdirSync(distDir);
      files.forEach(file => {
        if (file.endsWith('-win_x64.exe') || file.endsWith('.neu')) {
          outZip.addLocalFile(path.join(distDir, file));
        }
      });

      const zipPath = path.join(buildsDir, `${appName}.zip`);
      outZip.writeZip(zipPath);

      // Limpiamos el archivo subido
      fs.unlinkSync(req.file.path);

      res.download(zipPath, `${appName}-Windows.zip`, () => {
        // Limpieza opcional después de descargar
        fs.rmSync(workDir, { recursive: true, force: true });
      });
    });
  } catch (err) {
    res.status(500).send(`Error interno: ${err.message}`);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor corriendo en puerto ${PORT}`));
                                               
