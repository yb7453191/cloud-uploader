import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore, collection, query, orderBy, onSnapshot, doc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import firebaseConfig from "./firebase-config.js";

// Check if firebase is configured
const isFirebaseConfigured = firebaseConfig.apiKey !== "YOUR_API_KEY" && firebaseConfig.apiKey !== "";

let auth;
let db;

const filesList = document.getElementById("files-list");
const emptyState = document.getElementById("empty-state");
const btnLogout = document.getElementById("btn-logout");
const adminUserInfo = document.getElementById("admin-user-info");

// Format byte size helper
function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// Format date helper
function formatDate(isoString) {
  const date = new Date(isoString);
  return date.toLocaleString();
}

if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);

  // Authenticate monitor
  onAuthStateChanged(auth, (user) => {
    if (!user) {
      // Not logged in, redirect to login
      window.location.href = "login.html";
    } else {
      adminUserInfo.textContent = `Logged in as: ${user.email}`;
      loadRealtimeUploads();
    }
  });

  btnLogout.addEventListener("click", () => {
    signOut(auth).then(() => {
      window.location.href = "index.html";
    });
  });

} else {
  // Mock Mode dashboard
  adminUserInfo.textContent = "Logged in as: admin@mock-mode.com (Demo Account)";
  loadMockUploads();

  btnLogout.addEventListener("click", () => {
    window.location.href = "index.html";
  });
}

// Load real data from Firestore
function loadRealtimeUploads() {
  const q = query(collection(db, "uploads"), orderBy("uploadedAt", "desc"));
  
  onSnapshot(q, (snapshot) => {
    filesList.innerHTML = "";
    if (snapshot.empty) {
      emptyState.style.display = "block";
      return;
    }

    emptyState.style.display = "none";
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const fileId = docSnap.id;
      appendFileRow(fileId, data);
    });
  });
}

// Toggle folder expansion
window.toggleFolderFiles = function(id) {
  const el = document.getElementById(`contents-${id}`);
  if (el) {
    if (el.style.display === "none") {
      el.style.display = "table-row";
    } else {
      el.style.display = "none";
    }
  }
};

// Append a row to the table (with folder listing support)
function appendFileRow(id, fileData) {
  const isFolder = fileData.isFolder === true;
  const folderFilesList = fileData.files || [];

  const rowHTML = `
    <tr id="row-${id}">
      <td>
        <div class="file-name-cell">
          ${isFolder ? '📁' : '📄'} ${fileData.name}
          ${isFolder ? `
            <button class="copy-btn" style="padding: 0.2rem 0.5rem; font-size: 0.75rem; margin-left: 0.5rem; background: rgba(124, 77, 255, 0.15); border-color: rgba(124, 77, 255, 0.3);" onclick="toggleFolderFiles('${id}')">
              Show Files (${folderFilesList.length})
            </button>
          ` : ''}
        </div>
        <span class="file-path">${fileData.relativePath}</span>
      </td>
      <td>${formatBytes(fileData.size)}</td>
      <td>${formatDate(fileData.uploadedAt)}</td>
      <td class="action-cell" style="text-align: right;">
        ${fileData.url ? `
          <a href="${fileData.url}" target="_blank" class="btn-icon btn-download" title="Download">
            📥
          </a>
        ` : ''}
        <button class="btn-icon btn-delete" onclick="deleteUploadedFile('${id}', '${fileData.fileId || ''}', '${fileData.guestToken || ''}')" title="Delete permanently">
          🗑️
        </button>
      </td>
    </tr>
    ${isFolder ? `
      <tr id="contents-${id}" style="display: none; background: rgba(124, 77, 255, 0.02);">
        <td colspan="4" style="padding: 1rem 2rem;">
          <div style="font-weight: 600; font-size: 0.85rem; color: var(--accent-color); margin-bottom: 0.5rem; text-transform: uppercase; letter-spacing: 0.5px;">Folder Contents:</div>
          <ul style="list-style: none; padding-left: 0; font-size: 0.85rem; display: flex; flex-direction: column; gap: 0.4rem; max-height: 200px; overflow-y: auto;">
            ${folderFilesList.map(f => `<li style="color: var(--text-secondary); display: flex; align-items: center; gap: 0.4rem;">📄 ${f}</li>`).join('')}
          </ul>
        </td>
      </tr>
    ` : ''}
  `;
  filesList.insertAdjacentHTML('beforeend', rowHTML);
}

// Delete file handler (removes record from GoFile Cloud and Firestore)
window.deleteUploadedFile = async function(docId, fileId, guestToken) {
  if (!confirm("Are you sure you want to delete this file permanently from both Cloud and Database?")) return;

  if (isFirebaseConfigured) {
    try {
      // 1. Delete from GoFile Cloud
      if (fileId && guestToken) {
        try {
          const goFileRes = await fetch("https://api.gofile.io/contents", {
            method: "DELETE",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${guestToken}`
            },
            body: JSON.stringify({
              contentsId: fileId
            })
          });
          const goFileData = await goFileRes.json();
          console.log("GoFile delete status:", goFileData);
        } catch (goFileErr) {
          console.error("Could not delete from GoFile cloud", goFileErr);
        }
      }

      // 2. Delete document from Firestore
      await deleteDoc(doc(db, "uploads", docId));
      alert("File permanently deleted from Cloud and Database!");
    } catch (error) {
      console.error("Delete failed", error);
      alert("Error deleting record: " + error.message);
    }
  } else {
    // Mock delete
    let mockList = JSON.parse(localStorage.getItem("mock_uploads") || "[]");
    mockList = mockList.filter(item => item.id !== docId);
    localStorage.setItem("mock_uploads", JSON.stringify(mockList));
    document.getElementById(`row-${docId}`).remove();
    
    const contentsEl = document.getElementById(`contents-${docId}`);
    if (contentsEl) contentsEl.remove();

    if (mockList.length === 0) {
      emptyState.style.display = "block";
    }
    alert("Mock file deleted!");
  }
};

// Mock data builder
function loadMockUploads() {
  let mockList = JSON.parse(localStorage.getItem("mock_uploads"));
  if (!mockList) {
    mockList = [
      {
        id: "mock_1",
        name: "Large_Video_Backup.mp4",
        relativePath: "Backups/Large_Video_Backup.mp4",
        size: 5368709120, // 5GB
        uploadedAt: new Date(Date.now() - 3600000).toISOString(),
        url: "#"
      },
      {
        id: "mock_2",
        name: "Project_Assets.zip",
        relativePath: "Project_Assets.zip",
        size: 1073741824, // 1GB
        uploadedAt: new Date(Date.now() - 7200000).toISOString(),
        url: "#",
        isFolder: true,
        files: [
          "assets/logo.png",
          "assets/background.jpg",
          "assets/fonts/Inter.woff2",
          "index.html",
          "app.js"
        ]
      }
    ];
    localStorage.setItem("mock_uploads", JSON.stringify(mockList));
  }

  filesList.innerHTML = "";
  if (mockList.length === 0) {
    emptyState.style.display = "block";
    return;
  }

  emptyState.style.display = "none";
  mockList.forEach((file) => {
    appendFileRow(file.id, file);
  });
}
