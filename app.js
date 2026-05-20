import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection, addDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import firebaseConfig from "./firebase-config.js";

// Check if firebase is configured
const isFirebaseConfigured = firebaseConfig.apiKey !== "YOUR_API_KEY" && firebaseConfig.apiKey !== "";

let db;

if (isFirebaseConfigured) {
  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
  } catch (error) {
    console.error("Failed to initialize Firebase", error);
  }
} else {
  // Show warning banner
  document.getElementById("config-warning").style.display = "flex";
}

const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");
const folderInput = document.getElementById("folder-input");
const btnSelectFiles = document.getElementById("btn-select-files");
const btnSelectFolder = document.getElementById("btn-select-folder");
const queueSection = document.getElementById("queue-section");
const queueList = document.getElementById("queue-list");
const historySection = document.getElementById("history-section");
const historyList = document.getElementById("history-list");

// Active uploads registry to keep track of XHR requests
const activeUploads = {};
let gofileServer = null;

// Helper to fetch the best GoFile server
async function getGoFileServer() {
  if (gofileServer) return gofileServer;
  try {
    const res = await fetch("https://api.gofile.io/servers");
    const json = await res.json();
    if (json.status === "success" && json.data.servers && json.data.servers.length > 0) {
      gofileServer = json.data.servers[0].name;
      return gofileServer;
    }
  } catch (e) {
    console.error("Failed to fetch GoFile server, using fallback", e);
  }
  return "store1"; // Fallback server
}

// Trigger file browsers
btnSelectFiles.addEventListener("click", (e) => {
  e.stopPropagation();
  fileInput.click();
});

btnSelectFolder.addEventListener("click", (e) => {
  e.stopPropagation();
  folderInput.click();
});

// Drag & Drop event handlers
dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("dragover");
});

dropzone.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");

  const items = e.dataTransfer.items;
  if (!items) return;

  const files = [];
  const traversePromises = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i].webkitGetAsEntry();
    if (item) {
      traversePromises.push(traverseFileTree(item).then(extractedFiles => {
        files.push(...extractedFiles);
      }));
    }
  }

  await Promise.all(traversePromises);
  if (files.length > 0) {
    handleUploadQueue(files);
  }
});

// Directory traverse helper (recursive drop support)
async function traverseFileTree(item, path = "") {
  return new Promise((resolve) => {
    if (item.isFile) {
      item.file((file) => {
        file.relativePath = path + file.name;
        resolve([file]);
      });
    } else if (item.isDirectory) {
      const dirReader = item.createReader();
      const allEntries = [];

      const readEntries = () => {
        dirReader.readEntries(async (entries) => {
          if (entries.length === 0) {
            const files = [];
            for (const entry of allEntries) {
              const entryFiles = await traverseFileTree(entry, path + item.name + "/");
              files.push(...entryFiles);
            }
            resolve(files);
          } else {
            allEntries.push(...entries);
            readEntries();
          }
        }, () => resolve([])); // Error handler
      };
      readEntries();
    } else {
      resolve([]);
    }
  });
}

// Input selection handlers
fileInput.addEventListener("change", (e) => {
  const files = Array.from(e.target.files).map(file => {
    file.relativePath = file.name;
    return file;
  });
  if (files.length > 0) handleUploadQueue(files);
});

folderInput.addEventListener("change", (e) => {
  const files = Array.from(e.target.files).map(file => {
    file.relativePath = file.webkitRelativePath || file.name;
    return file;
  });
  if (files.length > 0) handleUploadQueue(files);
});

// Format byte size
function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// Main queue router (separates and groups folders/files)
async function handleUploadQueue(files) {
  queueSection.style.display = "block";

  const groups = {
    rootFiles: [],
    folders: {}
  };

  // Group files by top-level folder name if they have folders
  files.forEach(file => {
    const relativePath = file.relativePath || file.name;
    const parts = relativePath.split('/');
    if (parts.length > 1 && parts[0] !== "") {
      const rootFolder = parts[0];
      if (!groups.folders[rootFolder]) {
        groups.folders[rootFolder] = [];
      }
      groups.folders[rootFolder].push(file);
    } else {
      groups.rootFiles.push(file);
    }
  });

  // 1. Process individual root files
  groups.rootFiles.forEach(file => {
    const uploadId = 'up_' + Math.random().toString(36).substr(2, 9);
    createQueueItemUI(uploadId, file);
    if (isFirebaseConfigured) {
      startGoFileUpload(uploadId, file);
    } else {
      startMockUpload(uploadId, file);
    }
  });

  // 2. Compress and process folders
  for (const folderName in groups.folders) {
    const folderFiles = groups.folders[folderName];
    const uploadId = 'up_' + Math.random().toString(36).substr(2, 9);
    
    // Calculate total size of files inside folder
    const totalFolderSize = folderFiles.reduce((acc, f) => acc + f.size, 0);
    const mockFileObj = {
      name: `${folderName}.zip`,
      relativePath: folderName,
      size: totalFolderSize
    };

    createQueueItemUI(uploadId, mockFileObj);
    const statusText = document.getElementById(`status-${uploadId}`);
    statusText.textContent = "Compressing folder (ZIP)...";

    try {
      // Perform client-side compression using JSZip
      const zip = new JSZip();
      folderFiles.forEach(file => {
        // Add files to zip using their relative path
        zip.file(file.relativePath, file);
      });

      const zipBlob = await zip.generateAsync({ type: "blob" });
      zipBlob.name = `${folderName}.zip`;
      zipBlob.relativePath = folderName;

      const folderMetadata = {
        isFolder: true,
        files: folderFiles.map(f => f.relativePath)
      };

      if (isFirebaseConfigured) {
        startGoFileUpload(uploadId, zipBlob, folderMetadata);
      } else {
        startMockUpload(uploadId, zipBlob, folderMetadata);
      }
    } catch (zipError) {
      console.error("Zipping failed for " + folderName, zipError);
      statusText.textContent = "Zipping failed: " + zipError.message;
      statusText.style.color = "var(--danger-color)";
    }
  }
}

// UI creation helper
function createQueueItemUI(uploadId, file) {
  const itemHTML = `
    <div class="queue-item" id="${uploadId}">
      <div class="item-info">
        <div class="item-name" title="${file.relativePath}">${file.relativePath}</div>
        <div class="item-status" id="status-${uploadId}">Preparing...</div>
      </div>
      <div class="progress-bar-container">
        <div class="progress-bar" id="progress-${uploadId}"></div>
      </div>
      <div class="item-stats">
        <span id="speed-${uploadId}">0 KB/s</span>
        <span id="transferred-${uploadId}">0 B / ${formatBytes(file.size)}</span>
        <div class="stat-group">
          <span id="eta-${uploadId}">ETA: --</span>
          <button class="btn-control" id="pause-btn-${uploadId}" title="Pause">⏸️</button>
          <button class="btn-control" id="cancel-btn-${uploadId}" title="Cancel">✖️</button>
        </div>
      </div>
    </div>
  `;
  queueList.insertAdjacentHTML('beforeend', itemHTML);
}

// Add to Session Upload History
function addToHistoryUI(fileName, size, url) {
  historySection.style.display = "block";
  const historyHTML = `
    <div class="history-item">
      <div class="history-info">
        <span class="history-name">${fileName}</span>
        <span class="history-meta">${formatBytes(size)} • Uploaded successfully</span>
      </div>
      ${url ? `<button class="copy-btn" onclick="navigator.clipboard.writeText('${url}').then(() => alert('Link copied to clipboard!'))">Copy Link</button>` : ''}
    </div>
  `;
  historyList.insertAdjacentHTML('afterbegin', historyHTML);
}

// Real GoFile + Firestore Upload Logic
async function startGoFileUpload(uploadId, file, folderMetadata = null) {
  const statusText = document.getElementById(`status-${uploadId}`);
  const progressBar = document.getElementById(`progress-${uploadId}`);
  const transferredText = document.getElementById(`transferred-${uploadId}`);
  const speedText = document.getElementById(`speed-${uploadId}`);
  const etaText = document.getElementById(`eta-${uploadId}`);
  const pauseBtn = document.getElementById(`pause-btn-${uploadId}`);
  const cancelBtn = document.getElementById(`cancel-btn-${uploadId}`);

  // GoFile HTTP uploads don't support pausing, so hide it
  pauseBtn.style.display = "none";
  statusText.textContent = "Retrieving server...";

  const server = await getGoFileServer();
  const uploadUrl = `https://${server}.gofile.io/contents/uploadfile`;

  const xhr = new XMLHttpRequest();
  activeUploads[uploadId] = xhr;
  xhr.open("POST", uploadUrl, true);

  let startTime = Date.now();
  let lastBytesTransferred = 0;
  let lastTime = Date.now();

  cancelBtn.addEventListener("click", () => {
    xhr.abort();
    document.getElementById(uploadId).remove();
    delete activeUploads[uploadId];
  });

  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const bytesTransferred = e.loaded;
      const totalBytes = e.total;
      const progress = (bytesTransferred / totalBytes) * 100;

      progressBar.style.width = `${progress}%`;
      statusText.textContent = `${Math.round(progress)}% Uploading...`;
      transferredText.textContent = `${formatBytes(bytesTransferred)} / ${formatBytes(totalBytes)}`;

      const currentTime = Date.now();
      const timeElapsed = (currentTime - lastTime) / 1000;

      if (timeElapsed >= 0.5) {
        const bytesChunk = bytesTransferred - lastBytesTransferred;
        const currentSpeed = bytesChunk / timeElapsed; // bytes/sec

        speedText.textContent = `${formatBytes(currentSpeed)}/s`;

        const remainingBytes = totalBytes - bytesTransferred;
        if (currentSpeed > 0) {
          const remainingSeconds = remainingBytes / currentSpeed;
          const minutes = Math.floor(remainingSeconds / 60);
          const seconds = Math.floor(remainingSeconds % 60);
          etaText.textContent = `ETA: ${minutes}m ${seconds}s`;
        } else {
          etaText.textContent = "ETA: --";
        }

        lastBytesTransferred = bytesTransferred;
        lastTime = currentTime;
      }
    }
  };

  xhr.onload = async () => {
    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        const response = JSON.parse(xhr.responseText);
        if (response.status === "success" || response.status === "ok") {
          statusText.textContent = "Saving link to database...";
          statusText.style.color = "var(--success-color)";

          const downloadPage = response.data.downloadPage;

          // Save metadata to Cloud Firestore
          if (isFirebaseConfigured && db) {
            try {
              const meta = {
                name: file.name,
                relativePath: file.relativePath || file.name,
                size: file.size,
                url: downloadPage,
                fileId: response.data.id,
                guestToken: response.data.guestToken,
                uploadedAt: new Date().toISOString()
              };
              if (folderMetadata) {
                meta.isFolder = true;
                meta.files = folderMetadata.files;
              }
              await addDoc(collection(db, "uploads"), meta);
            } catch (firestoreErr) {
              console.error("Firestore save failed", firestoreErr);
              throw new Error(`Firestore Database Error: ${firestoreErr.message || firestoreErr.code || "Check if Firestore Rules are published"}`);
            }
          }

          addToHistoryUI(file.relativePath || file.name, file.size, downloadPage);
          document.getElementById(uploadId).remove();
        } else {
          const errMsg = response.data && typeof response.data === 'object' 
            ? (response.data.message || JSON.stringify(response.data)) 
            : (response.data || "Upload denied by server");
          throw new Error(`GoFile Server: ${errMsg}`);
        }
      } catch (err) {
        console.error("Upload process error", err);
        statusText.textContent = `Failed: ${err.message || err.toString()}`;
        statusText.style.color = "var(--danger-color)";
      }
    } else {
      statusText.textContent = `Failed: HTTP ${xhr.status}`;
      statusText.style.color = "var(--danger-color)";
    }
    delete activeUploads[uploadId];
  };

  xhr.onerror = () => {
    statusText.textContent = "Failed: Network connection error";
    statusText.style.color = "var(--danger-color)";
    delete activeUploads[uploadId];
  };

  const formData = new FormData();
  formData.append("file", file);
  xhr.send(formData);
}

// Fallback Mock Upload Logic (for preview)
function startMockUpload(uploadId, file, folderMetadata = null) {
  const statusText = document.getElementById(`status-${uploadId}`);
  const progressBar = document.getElementById(`progress-${uploadId}`);
  const transferredText = document.getElementById(`transferred-${uploadId}`);
  const speedText = document.getElementById(`speed-${uploadId}`);
  const etaText = document.getElementById(`eta-${uploadId}`);
  const pauseBtn = document.getElementById(`pause-btn-${uploadId}`);
  const cancelBtn = document.getElementById(`cancel-btn-${uploadId}`);

  let uploadedBytes = 0;
  const totalBytes = file.size;
  const uploadSpeed = 50 * 1024 * 1024; // Simulated 50 MB/s
  let isPaused = false;
  let timer = null;

  pauseBtn.addEventListener("click", () => {
    isPaused = !isPaused;
    if (isPaused) {
      statusText.textContent = "Paused";
      pauseBtn.textContent = "▶️";
      speedText.textContent = "0 B/s";
      etaText.textContent = "Paused";
      clearInterval(timer);
    } else {
      statusText.textContent = "Uploading...";
      pauseBtn.textContent = "⏸️";
      runSimulation();
    }
  });

  cancelBtn.addEventListener("click", () => {
    clearInterval(timer);
    document.getElementById(uploadId).remove();
  });

  function runSimulation() {
    timer = setInterval(() => {
      if (isPaused) return;

      const increment = uploadSpeed * 0.1;
      uploadedBytes = Math.min(uploadedBytes + increment, totalBytes);
      const progress = (uploadedBytes / totalBytes) * 100;

      progressBar.style.width = `${progress}%`;
      statusText.textContent = `${Math.round(progress)}% Uploading...`;
      transferredText.textContent = `${formatBytes(uploadedBytes)} / ${formatBytes(totalBytes)}`;
      speedText.textContent = `${formatBytes(uploadSpeed)}/s`;

      const remainingBytes = totalBytes - uploadedBytes;
      const remainingSeconds = remainingBytes / uploadSpeed;
      const minutes = Math.floor(remainingSeconds / 60);
      const seconds = Math.floor(remainingSeconds % 60);
      etaText.textContent = `ETA: ${minutes}m ${seconds}s`;

      if (uploadedBytes >= totalBytes) {
        clearInterval(timer);
        statusText.textContent = "Success";
        statusText.style.color = "var(--success-color)";
        setTimeout(() => {
          addToHistoryUI(file.relativePath, file.size, null);
          
          // Save mock file to LocalStorage
          let mockList = JSON.parse(localStorage.getItem("mock_uploads") || "[]");
          const newMock = {
            id: 'mock_' + Math.random().toString(36).substr(2, 9),
            name: file.name,
            relativePath: file.relativePath || file.name,
            size: file.size,
            uploadedAt: new Date().toISOString()
          };
          if (folderMetadata) {
            newMock.isFolder = true;
            newMock.files = folderMetadata.files;
          }
          mockList.push(newMock);
          localStorage.setItem("mock_uploads", JSON.stringify(mockList));
          
          document.getElementById(uploadId).remove();
        }, 800);
      }
    }, 100);
  }

  runSimulation();
}
