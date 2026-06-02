/* ============================================
   PixelShrink — Client-Side Lossless Image Compressor
   ============================================ */

(() => {
  'use strict';

  // ── DOM References ──────────────────────────
  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('file-input');
  const browseBtn = document.getElementById('browse-btn');
  const settingsBar = document.getElementById('settings-bar');
  const resultsSection = document.getElementById('results-section');
  const resultsGrid = document.getElementById('results-grid');
  const outputFormat = document.getElementById('output-format');
  const btnLossless = document.getElementById('btn-lossless');
  const btnNearLossless = document.getElementById('btn-near-lossless');
  const qualityGroup = document.getElementById('quality-group');
  const qualitySlider = document.getElementById('quality-slider');
  const qualityValue = document.getElementById('quality-value');
  const clearAllBtn = document.getElementById('clear-all-btn');
  const downloadAllBtn = document.getElementById('download-all-btn');
  const statCount = document.getElementById('stat-count');
  const statOriginal = document.getElementById('stat-original');
  const statCompressed = document.getElementById('stat-compressed');
  const statSaved = document.getElementById('stat-saved');
  const toastContainer = document.getElementById('toast-container');
  const downloadZipBtn = document.getElementById('download-zip-btn');

  // ── State ───────────────────────────────────
  let compressionMode = 'lossless'; // 'lossless' | 'near-lossless'
  let results = []; // { id, file, originalSize, compressedBlob, compressedSize, previewUrl, outputType }
  let idCounter = 0;

  // ── Utilities ───────────────────────────────
  function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  function getExtension(mime) {
    const map = {
      'image/png': 'png',
      'image/webp': 'webp',
      'image/jpeg': 'jpg',
      'image/bmp': 'bmp',
      'image/gif': 'gif',
    };
    return map[mime] || 'png';
  }

  function getMimeLabel(mime) {
    const map = {
      'image/png': 'PNG',
      'image/webp': 'WebP',
      'image/jpeg': 'JPEG',
      'image/bmp': 'BMP',
      'image/gif': 'GIF',
      'image/tiff': 'TIFF',
      'image/avif': 'AVIF',
      'image/svg+xml': 'SVG',
    };
    return map[mime] || mime.split('/')[1]?.toUpperCase() || 'IMG';
  }

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.classList.add('leaving');
      toast.addEventListener('animationend', () => toast.remove());
    }, 3000);
  }

  // ── ZIP Helpers ─────────────────────────────
  const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tiff', '.tif', '.avif', '.svg'];

  function isZipFile(file) {
    return file.type === 'application/zip' ||
           file.type === 'application/x-zip-compressed' ||
           file.type === 'application/x-zip' ||
           file.name.toLowerCase().endsWith('.zip');
  }

  function isImageFilename(filename) {
    const lower = filename.toLowerCase();
    return IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext));
  }

  function getMimeFromFilename(filename) {
    const ext = filename.toLowerCase().split('.').pop();
    const map = {
      'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg',
      'webp': 'image/webp', 'bmp': 'image/bmp', 'gif': 'image/gif',
      'tiff': 'image/tiff', 'tif': 'image/tiff', 'avif': 'image/avif',
      'svg': 'image/svg+xml',
    };
    return map[ext] || 'image/png';
  }

  /** Compress an image from an ArrayBuffer (used for ZIP entries) */
  function compressImageFromArrayBuffer(arrayBuffer, filename, mime) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([arrayBuffer], { type: mime });
      const img = new Image();
      const url = URL.createObjectURL(blob);

      img.onload = async () => {
        URL.revokeObjectURL(url);

        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);

        const selectedFormat = outputFormat.value;
        const quality = compressionMode === 'lossless' ? 1.0 : qualitySlider.value / 100;

        let candidates = [];

        if (selectedFormat === 'auto') {
          candidates = [
            { mime: 'image/webp', quality: quality },
            { mime: 'image/png', quality: undefined },
          ];
          if (mime && !candidates.some(c => c.mime === mime)) {
            candidates.push({ mime: mime, quality: mime === 'image/png' ? undefined : quality });
          }
        } else if (selectedFormat === 'original') {
          candidates = [{ mime: mime || 'image/png', quality: mime === 'image/png' ? undefined : quality }];
        } else {
          candidates = [{ mime: selectedFormat, quality: selectedFormat === 'image/png' ? undefined : quality }];
        }

        try {
          const blobPromises = candidates.map(c => {
            return new Promise((res) => {
              canvas.toBlob((b) => res({ blob: b, mime: c.mime }), c.mime, c.quality);
            });
          });

          const blobResults = await Promise.all(blobPromises);
          const validBlobs = blobResults.filter(b => b.blob !== null);

          if (validBlobs.length === 0) {
            canvas.toBlob((b) => resolve({ blob: b, mime: 'image/png' }), 'image/png');
            return;
          }

          let best = validBlobs[0];
          for (const candidate of validBlobs) {
            if (candidate.blob.size < best.blob.size) best = candidate;
          }

          if (selectedFormat === 'auto' && best.blob.size >= arrayBuffer.byteLength) {
            resolve({ blob: new Blob([arrayBuffer], { type: mime }), mime, keptOriginal: true });
          } else {
            resolve({ blob: best.blob, mime: best.mime });
          }
        } catch (err) {
          reject(err);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to decode: ' + filename));
      };

      img.src = url;
    });
  }

  // ── ZIP Processing ─────────────────────────
  async function processZipFile(zipFile) {
    if (typeof JSZip === 'undefined') {
      showToast('JSZip library not loaded. Please check your internet connection and refresh.', 'error');
      return;
    }

    settingsBar.classList.add('visible');
    resultsSection.style.display = 'block';

    // Show ZIP banner
    let banner = document.getElementById('zip-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'zip-banner';
      banner.id = 'zip-banner';
      resultsGrid.parentNode.insertBefore(banner, resultsGrid);
    }
    banner.innerHTML = `
      <div class="zip-banner-icon">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="2" y="2" width="20" height="20" rx="2"/>
          <path d="M9 2v6h6V2M9 22v-6h6v6"/>
        </svg>
      </div>
      <div class="zip-banner-text">
        <div class="zip-banner-title">Processing ZIP: ${zipFile.name}</div>
        <div class="zip-banner-subtitle">Extracting and compressing images…</div>
        <div class="zip-progress"><div class="zip-progress-fill" id="zip-progress-fill" style="width:0%"></div></div>
      </div>
    `;

    try {
      const zip = await JSZip.loadAsync(zipFile);
      const entries = [];

      zip.forEach((relativePath, zipEntry) => {
        if (!zipEntry.dir && isImageFilename(relativePath)) {
          entries.push({ path: relativePath, entry: zipEntry });
        }
      });

      if (entries.length === 0) {
        showToast(`No images found in ${zipFile.name}`, 'error');
        banner.remove();
        return;
      }

      showToast(`Found ${entries.length} images in ZIP`, 'info');
      const progressFill = document.getElementById('zip-progress-fill');

      for (let i = 0; i < entries.length; i++) {
        const { path, entry } = entries[i];
        const progress = ((i + 1) / entries.length) * 100;
        if (progressFill) progressFill.style.width = progress + '%';

        try {
          const arrayBuffer = await entry.async('arraybuffer');
          const mime = getMimeFromFilename(path);
          const fileName = path.split('/').pop();

          // Create a File object for the result tracking
          const originalFile = new File([arrayBuffer], fileName, { type: mime });

          // Show processing card
          const { card: processingCard, previewUrl } = createProcessingCard(originalFile);
          resultsGrid.prepend(processingCard);

          const { blob, mime: outMime, keptOriginal } = await compressImageFromArrayBuffer(arrayBuffer, fileName, mime);

          const id = ++idCounter;
          const result = {
            id,
            file: originalFile,
            originalSize: arrayBuffer.byteLength,
            compressedBlob: blob,
            compressedSize: blob.size,
            previewUrl,
            outputType: keptOriginal ? mime : outMime,
            keptOriginal: !!keptOriginal,
            zipPath: path, // preserve original path inside ZIP
            fromZip: zipFile.name,
          };

          results.push(result);
          const resultCard = createResultCard(result);
          processingCard.replaceWith(resultCard);
        } catch (err) {
          console.error(`Error processing ${path}:`, err);
          showToast(`Skipped: ${path.split('/').pop()}`, 'error');
        }
      }

      // Update banner to done
      const subtitle = banner.querySelector('.zip-banner-subtitle');
      if (subtitle) subtitle.textContent = `Done — ${entries.length} images compressed`;
      if (progressFill) progressFill.style.width = '100%';

      updateStats();
      showToast(`ZIP processed: ${entries.length} images compressed`, 'success');
    } catch (err) {
      console.error('ZIP error:', err);
      showToast(`Failed to read ZIP: ${err.message}`, 'error');
      banner.remove();
    }
  }

  // ── Compression Engine ──────────────────────
  async function compressImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);

      img.onload = async () => {
        URL.revokeObjectURL(url);

        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);

        const selectedFormat = outputFormat.value;
        const quality = compressionMode === 'lossless' ? 1.0 : qualitySlider.value / 100;

        // Determine output MIME types to try
        let candidates = [];

        if (selectedFormat === 'auto') {
          // Try multiple formats and pick smallest
          candidates = [
            { mime: 'image/webp', quality: quality },
            { mime: 'image/png', quality: undefined },
          ];
          // Also keep original format if it's not already in the list
          const origMime = file.type;
          if (origMime && !candidates.some(c => c.mime === origMime)) {
            candidates.push({ mime: origMime, quality: origMime === 'image/png' ? undefined : quality });
          }
        } else if (selectedFormat === 'original') {
          const origMime = file.type || 'image/png';
          candidates = [{ mime: origMime, quality: origMime === 'image/png' ? undefined : quality }];
        } else {
          candidates = [{ mime: selectedFormat, quality: selectedFormat === 'image/png' ? undefined : quality }];
        }

        try {
          // Generate blobs for all candidates
          const blobPromises = candidates.map(c => {
            return new Promise((res) => {
              canvas.toBlob((blob) => {
                res({ blob, mime: c.mime });
              }, c.mime, c.quality);
            });
          });

          const blobResults = await Promise.all(blobPromises);

          // Filter out null blobs (unsupported formats)
          const validBlobs = blobResults.filter(b => b.blob !== null);

          if (validBlobs.length === 0) {
            // Fallback to PNG
            canvas.toBlob((blob) => {
              resolve({ blob, mime: 'image/png' });
            }, 'image/png');
            return;
          }

          // Pick the smallest blob
          let best = validBlobs[0];
          for (const candidate of validBlobs) {
            if (candidate.blob.size < best.blob.size) {
              best = candidate;
            }
          }

          // If compressed is larger than original, and we're in auto mode, return original file as blob
          if (selectedFormat === 'auto' && best.blob.size >= file.size) {
            resolve({ blob: file, mime: file.type || 'image/png', keptOriginal: true });
          } else {
            resolve({ blob: best.blob, mime: best.mime });
          }
        } catch (err) {
          reject(err);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to decode image: ' + file.name));
      };

      img.src = url;
    });
  }

  // ── Result Card Rendering ───────────────────
  function createResultCard(result) {
    const card = document.createElement('div');
    card.className = 'result-card';
    card.id = `card-${result.id}`;
    card.style.animationDelay = `${results.indexOf(result) * 0.08}s`;

    const savings = result.originalSize > 0
      ? ((1 - result.compressedSize / result.originalSize) * 100)
      : 0;

    const savingsClass = savings > 0.5 ? 'positive' : savings < -0.5 ? 'negative' : 'neutral';
    const savingsText = savings > 0 ? `-${savings.toFixed(1)}%` : savings < 0 ? `+${Math.abs(savings).toFixed(1)}%` : '~0%';
    const barWidth = Math.min(100, (result.compressedSize / result.originalSize) * 100);

    const outputLabel = getMimeLabel(result.outputType);

    card.innerHTML = `
      <div class="card-preview">
        <img src="${result.previewUrl}" alt="${result.file.name}" loading="lazy">
        <span class="card-format-badge">${outputLabel}</span>
      </div>
      <div class="card-body">
        <div class="card-filename" title="${result.file.name}">${result.file.name}</div>
        <div class="card-stats">
          <div class="card-stat">
            <span class="card-stat-label">Original</span>
            <span class="card-stat-value">${formatBytes(result.originalSize)}</span>
          </div>
          <span class="card-arrow">→</span>
          <div class="card-stat">
            <span class="card-stat-label">Compressed</span>
            <span class="card-stat-value">${formatBytes(result.compressedSize)}</span>
          </div>
          <span class="card-savings ${savingsClass}">${savingsText}</span>
        </div>
        <div class="size-bar-container">
          <div class="size-bar-fill ${savings >= 0 ? 'shrunk' : 'grew'}" style="width: 0%;" data-target="${barWidth}"></div>
        </div>
        <div class="card-actions">
          <button class="card-download-btn" data-id="${result.id}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>
            Download
          </button>
          <button class="card-remove-btn" data-id="${result.id}" aria-label="Remove">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
    `;

    // Animate bar fill after card renders
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const bar = card.querySelector('.size-bar-fill');
        if (bar) bar.style.width = bar.dataset.target + '%';
      });
    });

    return card;
  }

  function createProcessingCard(file) {
    const card = document.createElement('div');
    card.className = 'result-card';
    card.id = `card-processing-${file.name}`;

    const previewUrl = URL.createObjectURL(file);

    card.innerHTML = `
      <div class="card-preview">
        <img src="${previewUrl}" alt="${file.name}" loading="lazy">
        <div class="card-processing">
          <div class="spinner"></div>
          <span class="processing-text">Compressing…</span>
        </div>
      </div>
      <div class="card-body">
        <div class="card-filename" title="${file.name}">${file.name}</div>
        <div class="card-stats">
          <div class="card-stat">
            <span class="card-stat-label">Original</span>
            <span class="card-stat-value">${formatBytes(file.size)}</span>
          </div>
          <span class="card-arrow">→</span>
          <div class="card-stat">
            <span class="card-stat-label">Compressed</span>
            <span class="card-stat-value">…</span>
          </div>
        </div>
      </div>
    `;

    return { card, previewUrl };
  }

  // ── Statistics Update ───────────────────────
  function updateStats() {
    const count = results.length;
    const totalOriginal = results.reduce((s, r) => s + r.originalSize, 0);
    const totalCompressed = results.reduce((s, r) => s + r.compressedSize, 0);
    const savings = totalOriginal > 0 ? ((1 - totalCompressed / totalOriginal) * 100) : 0;

    statCount.textContent = count;
    statOriginal.textContent = formatBytes(totalOriginal);
    statCompressed.textContent = formatBytes(totalCompressed);
    statSaved.textContent = savings > 0 ? `${savings.toFixed(1)}%` : savings < 0 ? `+${Math.abs(savings).toFixed(1)}%` : '0%';

    clearAllBtn.style.display = count > 0 ? 'flex' : 'none';
  }

  // ── Process Files ───────────────────────────
  async function processFiles(files) {
    if (files.length === 0) return;

    settingsBar.classList.add('visible');
    resultsSection.style.display = 'block';

    for (const file of files) {
      // Check if it's a ZIP file
      if (isZipFile(file)) {
        await processZipFile(file);
        continue;
      }

      // Validate it's an image
      if (!file.type.startsWith('image/')) {
        showToast(`Skipped: ${file.name} is not an image`, 'error');
        continue;
      }

      // Check for duplicates
      if (results.some(r => r.file.name === file.name && r.file.size === file.size)) {
        showToast(`Skipped: ${file.name} already added`, 'info');
        continue;
      }

      // Show processing card
      const { card: processingCard, previewUrl } = createProcessingCard(file);
      resultsGrid.prepend(processingCard);

      try {
        const { blob, mime, keptOriginal } = await compressImage(file);

        const id = ++idCounter;
        const result = {
          id,
          file,
          originalSize: file.size,
          compressedBlob: blob,
          compressedSize: blob.size,
          previewUrl,
          outputType: keptOriginal ? file.type : mime,
          keptOriginal: !!keptOriginal,
        };

        results.push(result);

        // Replace processing card with result card
        const resultCard = createResultCard(result);
        processingCard.replaceWith(resultCard);

        if (keptOriginal) {
          showToast(`${file.name}: original is already optimal`, 'info');
        }
      } catch (err) {
        console.error(err);
        processingCard.remove();
        URL.revokeObjectURL(previewUrl);
        showToast(`Error: ${err.message}`, 'error');
      }
    }

    updateStats();
  }

  // ── Re-compress all existing results ────────
  async function recompressAll() {
    if (results.length === 0) return;

    const files = results.map(r => r.file);
    // Clear results
    results = [];
    resultsGrid.innerHTML = '';

    await processFiles(files);
  }

  // ── Download Helpers ────────────────────────
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function downloadSingle(id) {
    const result = results.find(r => r.id === id);
    if (!result) return;

    const ext = getExtension(result.outputType);
    const baseName = result.file.name.replace(/\.[^.]+$/, '');
    const filename = result.keptOriginal
      ? result.file.name
      : `${baseName}_compressed.${ext}`;

    downloadBlob(result.compressedBlob, filename);
    showToast(`Downloaded ${filename}`, 'success');
  }

  function downloadAll() {
    if (results.length === 0) return;

    results.forEach(result => {
      const ext = getExtension(result.outputType);
      const baseName = result.file.name.replace(/\.[^.]+$/, '');
      const filename = result.keptOriginal
        ? result.file.name
        : `${baseName}_compressed.${ext}`;
      downloadBlob(result.compressedBlob, filename);
    });

    showToast(`Downloaded ${results.length} images`, 'success');
  }

  // ── Download as ZIP ─────────────────────────
  async function downloadAsZip() {
    if (results.length === 0) return;

    if (typeof JSZip === 'undefined') {
      showToast('JSZip library not loaded. Please check your internet connection and refresh.', 'error');
      return;
    }

    downloadZipBtn.disabled = true;
    downloadZipBtn.innerHTML = `
      <div class="spinner" style="width:16px;height:16px;border-width:2px;"></div>
      Building ZIP…
    `;

    try {
      const zip = new JSZip();

      for (const result of results) {
        const ext = getExtension(result.outputType);
        const baseName = result.file.name.replace(/\.[^.]+$/, '');
        let filename;

        if (result.zipPath) {
          // Preserve original folder structure from input ZIP
          const pathParts = result.zipPath.split('/');
          pathParts.pop(); // remove original filename
          const dir = pathParts.join('/');
          const newName = result.keptOriginal
            ? result.file.name
            : `${baseName}_compressed.${ext}`;
          filename = dir ? `${dir}/${newName}` : newName;
        } else {
          filename = result.keptOriginal
            ? result.file.name
            : `${baseName}_compressed.${ext}`;
        }

        const arrayBuf = await result.compressedBlob.arrayBuffer();
        zip.file(filename, arrayBuf);
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' }, (metadata) => {
        // Could use metadata.percent for progress
      });

      downloadBlob(zipBlob, 'compressed_images.zip');
      showToast(`Downloaded ZIP with ${results.length} images`, 'success');
    } catch (err) {
      console.error('ZIP creation error:', err);
      showToast('Failed to create ZIP file', 'error');
    } finally {
      downloadZipBtn.disabled = false;
      downloadZipBtn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="2"/><path d="M9 2v6h6V2M9 22v-6h6v6M9 8h2v2H9zM11 10h2v2h-2zM9 12h2v2H9zM11 14h2v2h-2z"/></svg>
        Download as ZIP
      `;
    }
  }

  function removeResult(id) {
    results = results.filter(r => r.id !== id);
    const card = document.getElementById(`card-${id}`);
    if (card) {
      card.style.transition = 'all 0.3s ease';
      card.style.opacity = '0';
      card.style.transform = 'scale(0.95) translateY(-10px)';
      setTimeout(() => card.remove(), 300);
    }
    updateStats();

    if (results.length === 0) {
      setTimeout(() => {
        resultsSection.style.display = 'none';
      }, 350);
    }
  }

  function clearAll() {
    results = [];
    resultsGrid.innerHTML = '';
    resultsSection.style.display = 'none';
    updateStats();
    showToast('All images cleared', 'info');
  }

  // ── Event Handlers ──────────────────────────

  // Drop zone click
  dropZone.addEventListener('click', (e) => {
    if (e.target !== browseBtn) {
      fileInput.click();
    }
  });

  browseBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  // Keyboard accessibility
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  // File input change
  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      processFiles(Array.from(e.target.files));
      fileInput.value = ''; // reset so same file can be re-added
    }
  });

  // Drag & Drop
  ['dragenter', 'dragover'].forEach(event => {
    dropZone.addEventListener(event, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach(event => {
    dropZone.addEventListener(event, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.remove('drag-over');
    });
  });

  dropZone.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer.files);
    processFiles(files);
  });

  // Also handle drop on the entire page
  document.addEventListener('dragover', (e) => {
    e.preventDefault();
  });

  document.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.target.closest('#drop-zone')) return; // Already handled
    const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/') || isZipFile(f));
    if (files.length > 0) {
      processFiles(files);
    }
  });

  // Compression toggle
  btnLossless.addEventListener('click', () => {
    compressionMode = 'lossless';
    btnLossless.classList.add('active');
    btnNearLossless.classList.remove('active');
    qualityGroup.style.display = 'none';
    recompressAll();
  });

  btnNearLossless.addEventListener('click', () => {
    compressionMode = 'near-lossless';
    btnNearLossless.classList.add('active');
    btnLossless.classList.remove('active');
    qualityGroup.style.display = 'block';
    recompressAll();
  });

  // Quality slider
  qualitySlider.addEventListener('input', () => {
    qualityValue.textContent = qualitySlider.value;
  });

  let qualityDebounce = null;
  qualitySlider.addEventListener('change', () => {
    clearTimeout(qualityDebounce);
    qualityDebounce = setTimeout(() => recompressAll(), 300);
  });

  // Output format change
  outputFormat.addEventListener('change', () => recompressAll());

  // Clear all
  clearAllBtn.addEventListener('click', clearAll);

  // Download all
  downloadAllBtn.addEventListener('click', downloadAll);

  // Download as ZIP
  downloadZipBtn.addEventListener('click', downloadAsZip);

  // Delegated events for result cards
  resultsGrid.addEventListener('click', (e) => {
    const dlBtn = e.target.closest('.card-download-btn');
    if (dlBtn) {
      downloadSingle(parseInt(dlBtn.dataset.id));
      return;
    }

    const rmBtn = e.target.closest('.card-remove-btn');
    if (rmBtn) {
      removeResult(parseInt(rmBtn.dataset.id));
      return;
    }
  });

  // Paste support
  document.addEventListener('paste', (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter(Boolean);

    if (imageFiles.length > 0) {
      e.preventDefault();
      processFiles(imageFiles);
      showToast(`Pasted ${imageFiles.length} image${imageFiles.length > 1 ? 's' : ''}`, 'success');
    }
  });
})();
