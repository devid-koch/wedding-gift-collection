let allContributors = [];
let currentWeddingId = 1;
let currentSettings = null;
let currentFilter = 'all';
let searchQuery = '';
let pendingUploadId = null;
let isAdmin = false;
let adminUsername = null;
let adminPollTimer = null;
let lastKnownReceipts = new Map();
let justUploadedReceiptPaths = new Set();
let adminAudioUnlocked = false;
const adminNotificationAudio = new Audio('/sounds/poisa-ahil.mp3');
adminNotificationAudio.preload = 'auto';
const userUploadAudio = new Audio('/sounds/thank-you.mp3');
userUploadAudio.preload = 'auto';

function unlockAdminAudio() {
  if (!isAdmin || adminAudioUnlocked) return;
  try {
    adminNotificationAudio.volume = 0;
    adminNotificationAudio.muted = true;
    const p = adminNotificationAudio.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        adminNotificationAudio.pause();
        adminNotificationAudio.currentTime = 0;
        adminNotificationAudio.muted = false;
        adminNotificationAudio.volume = 1;
        adminAudioUnlocked = true;
      }).catch(() => {
        adminNotificationAudio.muted = false;
        adminNotificationAudio.volume = 1;
      });
    }
  } catch {
    adminNotificationAudio.muted = false;
    adminNotificationAudio.volume = 1;
  }
}

function playAudioElement(audioEl) {
  try {
    audioEl.muted = false;
    audioEl.volume = 1;
    audioEl.currentTime = 0;
    const p = audioEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch {
    // ignore audio playback errors
  }
}

function playAdminNotificationSound() {
  playAudioElement(adminNotificationAudio);
}

function playUserUploadSound() {
  playAudioElement(userUploadAudio);
}

document.addEventListener('pointerdown', () => {
  if (isAdmin && !adminAudioUnlocked) {
    unlockAdminAudio();
  }
});

const el = {
  weddingLoader: document.getElementById('weddingLoader'),
  loaderText: document.getElementById('loaderText'),
  loaderCustomImg: document.getElementById('loaderCustomImg'),
  loaderRingsSvg: document.getElementById('loaderRingsSvg'),
  weddingTitleHeading: document.getElementById('weddingTitleHeading'),
  payeeSubtitleName: document.getElementById('payeeSubtitleName'),
  lastDateBadge: document.getElementById('lastDateBadge'),
  kpiTotalCollected: document.getElementById('kpiTotalCollected'),
  kpiBudgetSub: document.getElementById('kpiBudgetSub'),
  dashboardQrCard: document.getElementById('dashboardQrCard'),
  dashboardQrImg: document.getElementById('dashboardQrImg'),
  dashboardQrPayee: document.getElementById('dashboardQrPayee'),
  dashboardQrUpiWrap: document.getElementById('dashboardQrUpiWrap'),
  dashboardQrUpi: document.getElementById('dashboardQrUpi'),
  dashboardQrAmountWrap: document.getElementById('dashboardQrAmountWrap'),
  dashboardQrAmount: document.getElementById('dashboardQrAmount'),
  kpiTotalContributors: document.getElementById('kpiTotalContributors'),
  kpiCollectedCount: document.getElementById('kpiCollectedCount'),
  methodBreakdownBody: document.getElementById('methodBreakdownBody'),
  contributorsBody: document.getElementById('contributorsBody'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  filterButtons: document.querySelectorAll('.filter-btn'),
  countAll: document.getElementById('countAll'),
  countPending: document.getElementById('countPending'),
  countReview: document.getElementById('countReview'),
  countDone: document.getElementById('countDone'),
  hiddenReceiptInput: document.getElementById('hiddenReceiptInput'),
  addGiverBtn: document.getElementById('addGiverBtn'),
  adminBadge: document.getElementById('adminBadge'),
  refreshBtn: document.getElementById('refreshBtn'),
  falseReceiptsCard: document.getElementById('falseReceiptsCard'),
  falseCountText: document.getElementById('falseCountText'),
  falseReceiptsList: document.getElementById('falseReceiptsList'),
  adminSettingsBtn: document.getElementById('adminSettingsBtn'),
  closeCollectionBtn: document.getElementById('closeCollectionBtn'),
  collectionClosingCard: document.getElementById('collectionClosingCard'),
  closingStatusBadge: document.getElementById('closingStatusBadge'),
  closingDateText: document.getElementById('closingDateText'),
  dashboardNoteText: document.getElementById('dashboardNoteText'),
  closingMediaRow: document.getElementById('closingMediaRow'),
  closeCollectionModal: document.getElementById('closeCollectionModal'),
  closeCollectionModalBtn: document.getElementById('closeCollectionModalBtn'),
  cancelCloseCollectionBtn: document.getElementById('cancelCloseCollectionBtn'),
  closeCollectionForm: document.getElementById('closeCollectionForm'),
  reopenCollectionBtn: document.getElementById('reopenCollectionBtn'),
  adminLogoutBtn: document.getElementById('adminLogoutBtn'),
  adminLoginModal: document.getElementById('adminLoginModal'),
  closeAdminModal: document.getElementById('closeAdminModal'),
  cancelAdminModal: document.getElementById('cancelAdminModal'),
  adminLoginForm: document.getElementById('adminLoginForm'),
  settingsModal: document.getElementById('settingsModal'),
  closeSettingsModal: document.getElementById('closeSettingsModal'),
  cancelSettingsModal: document.getElementById('cancelSettingsModal'),
  settingsForm: document.getElementById('settingsForm'),
  addModal: document.getElementById('addModal'),
  closeAddModal: document.getElementById('closeAddModal'),
  cancelAddModal: document.getElementById('cancelAddModal'),
  addGiverForm: document.getElementById('addGiverForm'),
  receiptModal: document.getElementById('receiptModal'),
  closeReceiptModal: document.getElementById('closeReceiptModal'),
  receiptPreviewBody: document.getElementById('receiptPreviewBody'),
  receiptModalTitle: document.getElementById('receiptModalTitle'),
  toastContainer: document.getElementById('toastContainer'),
};

function formatINR(value) {
  const num = Number(value || 0);
  return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function updateLoaderVisual(loaderPath) {
  if (loaderPath) {
    el.loaderCustomImg.src = loaderPath;
    el.loaderCustomImg.classList.remove('hidden');
    el.loaderRingsSvg.classList.add('hidden');
  } else {
    el.loaderCustomImg.src = '';
    el.loaderCustomImg.classList.add('hidden');
    el.loaderRingsSvg.classList.remove('hidden');
  }
}

function showLoader(message = 'Loading Wedding Collection...') {
  const cachedPath =
    currentSettings?.loader_image_path ||
    (currentWeddingId ? localStorage.getItem(`loaderImage_${currentWeddingId}`) : '') ||
    localStorage.getItem('loaderImage_default') ||
    '';
  updateLoaderVisual(cachedPath);
  el.loaderText.textContent = message;
  el.weddingLoader.classList.remove('hidden');
}

function hideLoader() {
  el.weddingLoader.classList.add('hidden');
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  el.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3600);
}

async function fetchWeddings() {
  try {
    const res = await fetch('/api/weddings');
    const data = await res.json();
    if (!res.ok) return;
    const weddings = data.weddings || [];
    if (weddings.length > 0) {
      currentWeddingId = weddings[0].id;
    }
  } catch {
    // ignore
  }
}

async function fetchSettings() {
  try {
    const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
    const res = await fetch(`/api/settings${q}`);
    const data = await res.json();
    if (res.ok) {
      applySettingsToUI(data);
    }
  } catch {
    // ignore
  }
}

function applySettingsToUI(data) {
  currentSettings = data;
  const title = data.wedding_title || "Pradunya's Wedding Gift Collection";
  document.title = title;
  el.weddingTitleHeading.textContent = title;
  el.payeeSubtitleName.textContent = data.payee_name || 'Nilam Jyoti Sharma';
  const budget = Number(data.total_budget || 0);
  if (budget > 0) {
    el.kpiBudgetSub.textContent = `Target Budget: ${formatINR(budget)}`;
    el.kpiBudgetSub.classList.remove('hidden');
  } else {
    el.kpiBudgetSub.classList.add('hidden');
  }

  if (data.loader_image_path) {
    if (currentWeddingId) {
      localStorage.setItem(`loaderImage_${currentWeddingId}`, data.loader_image_path);
    }
    localStorage.setItem('loaderImage_default', data.loader_image_path);
    updateLoaderVisual(data.loader_image_path);
  } else {
    if (currentWeddingId) {
      localStorage.removeItem(`loaderImage_${currentWeddingId}`);
    }
    localStorage.removeItem('loaderImage_default');
    updateLoaderVisual('');
  }

  if (data.last_collection_date) {
    const formattedDate = new Date(data.last_collection_date + 'T00:00:00').toLocaleDateString(
      'en-IN',
      { day: '2-digit', month: 'short', year: 'numeric' }
    );
    el.lastDateBadge.textContent = `Last Date: ${formattedDate}`;
    el.lastDateBadge.classList.remove('hidden');
  } else {
    el.lastDateBadge.classList.add('hidden');
  }

  // Closing / Gift / Dashboard Note Card
  const hasClosingContent =
    data.is_closed || data.closing_note || data.gift_photo_path || data.gift_receipt_path;
  if (hasClosingContent) {
    el.closingStatusBadge.textContent = data.is_closed ? 'Collection Closed' : 'Collection Update';
    el.closingDateText.textContent = data.closed_at
      ? `Closed on ${new Date(data.closed_at).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })}`
      : '';

    if (data.closing_note) {
      el.dashboardNoteText.textContent = data.closing_note;
      el.dashboardNoteText.classList.remove('hidden');
    } else {
      el.dashboardNoteText.classList.add('hidden');
    }

    const mediaItems = [];
    if (data.gift_photo_path) {
      mediaItems.push(`
        <div class="closing-media-item">
          <span>Gift Photo</span>
          <img src="${escapeHtml(data.gift_photo_path)}" alt="Gift Photo" onclick="previewMediaUrl('${escapeHtml(data.gift_photo_path)}', 'Wedding Gift Photo')" />
        </div>
      `);
    }
    if (data.gift_receipt_path) {
      const isPdf = data.gift_receipt_path.toLowerCase().endsWith('.pdf');
      mediaItems.push(`
        <div class="closing-media-item">
          <span>Gift Buying Receipt</span>
          ${
            isPdf
              ? `<button class="btn btn-secondary btn-sm" onclick="previewMediaUrl('${escapeHtml(data.gift_receipt_path)}', 'Gift Buying Receipt')">View Receipt PDF</button>`
              : `<img src="${escapeHtml(data.gift_receipt_path)}" alt="Gift Buying Receipt" onclick="previewMediaUrl('${escapeHtml(data.gift_receipt_path)}', 'Gift Buying Receipt')" />`
          }
        </div>
      `);
    }
    el.closingMediaRow.innerHTML = mediaItems.join('');
    el.collectionClosingCard.classList.remove('hidden');
  } else {
    el.collectionClosingCard.classList.add('hidden');
  }

  el.closeCollectionBtn.textContent = data.is_closed ? 'Edit Gift / Note' : 'Close Collection';

  const qrSrc = data.custom_qr_path || data.generated_qr_data_url || '';
  if (qrSrc || data.upi_id) {
    if (qrSrc) {
      el.dashboardQrImg.src = qrSrc;
      el.dashboardQrImg.classList.remove('hidden');
      document.getElementById('dashboardSaveQrBtn').href = qrSrc;
      document.getElementById('dashboardSaveQrBtn').classList.remove('hidden');
    } else {
      el.dashboardQrImg.classList.add('hidden');
      document.getElementById('dashboardSaveQrBtn').classList.add('hidden');
    }
    el.dashboardQrPayee.textContent = data.payee_name || 'Nilam Jyoti Sharma';
    const dashPayActions = document.getElementById('dashboardPayActions');
    if (data.upi_id) {
      el.dashboardQrUpi.textContent = data.upi_id;
      el.dashboardQrUpiWrap.classList.remove('hidden');
      document.getElementById('dashboardCopyUpiBtn').dataset.upi = data.upi_id;
      document.getElementById('dashboardCopyUpiBtn').classList.remove('hidden');
      dashPayActions.classList.remove('hidden');
    } else {
      el.dashboardQrUpiWrap.classList.add('hidden');
      document.getElementById('dashboardCopyUpiBtn').classList.add('hidden');
      if (qrSrc) {
        dashPayActions.classList.remove('hidden');
      } else {
        dashPayActions.classList.add('hidden');
      }
    }
    const defAmt = Number(data.default_amount || 0);
    if (defAmt > 0) {
      el.dashboardQrAmount.textContent = formatINR(defAmt);
      el.dashboardQrAmountWrap.classList.remove('hidden');
    } else {
      el.dashboardQrAmountWrap.classList.add('hidden');
    }
    el.dashboardQrCard.classList.remove('hidden');
  } else {
    el.dashboardQrCard.classList.add('hidden');
  }
}

async function fetchAdminStatus() {
  try {
    const res = await fetch('/api/admin/me');
    const data = await res.json();
    isAdmin = Boolean(data.isAdmin);
    adminUsername = data.username || null;
    updateAdminUI();
  } catch {
    isAdmin = false;
    adminUsername = null;
    updateAdminUI();
  }
}

function updateAdminUI() {
  if (isAdmin) {
    el.adminBadge.textContent = `Admin: ${adminUsername}`;
    el.adminBadge.classList.remove('hidden');
    el.adminSettingsBtn.classList.remove('hidden');
    el.closeCollectionBtn.classList.remove('hidden');
    el.addGiverBtn.classList.remove('hidden');
    el.adminLogoutBtn.classList.remove('hidden');
  } else {
    el.adminBadge.classList.add('hidden');
    el.adminSettingsBtn.classList.add('hidden');
    el.closeCollectionBtn.classList.add('hidden');
    el.addGiverBtn.classList.add('hidden');
    el.adminLogoutBtn.classList.add('hidden');
  }
}

function snapshotReceipts(list) {
  const map = new Map();
  for (const r of list || []) {
    map.set(r.id, r.receipt_path || '');
  }
  return map;
}

function startLiveUploadPolling() {
  if (adminPollTimer) clearInterval(adminPollTimer);
  if (allContributors.length > 0 && lastKnownReceipts.size === 0) {
    lastKnownReceipts = snapshotReceipts(allContributors);
  }
  adminPollTimer = setInterval(async () => {
    try {
      const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
      const res = await fetch(`/api/contributors${q}`);
      const data = await res.json();
      if (!res.ok) return;

      const incoming = data.contributors || [];
      if (lastKnownReceipts.size > 0) {
        const newlyUploaded = incoming.filter((r) => {
          const prev = lastKnownReceipts.get(r.id) || '';
          return (
            r.receipt_path &&
            r.receipt_path !== prev &&
            !justUploadedReceiptPaths.has(r.receipt_path)
          );
        });
        if (newlyUploaded.length > 0) {
          if (isAdmin) {
            playAdminNotificationSound();
          }
          const names = newlyUploaded.map((r) => r.giver_name).join(', ');
          showToast(`New payment screenshot uploaded by ${names}!`, 'success');
        }
      }

      justUploadedReceiptPaths.clear();
      lastKnownReceipts = snapshotReceipts(incoming);
      allContributors = incoming;
      renderSummary(data.summary);
      renderFilterCounts();
      renderFalseReceiptsCard();
      renderTable();
    } catch {
      // ignore transient polling errors
    }
  }, 10000);
}

async function fetchContributors() {
  try {
    const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
    const res = await fetch(`/api/contributors${q}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load data');

    if (data.weddingId && !currentWeddingId) {
      currentWeddingId = data.weddingId;
    }
    allContributors = data.contributors;
    lastKnownReceipts = snapshotReceipts(allContributors);
    renderSummary(data.summary);
    renderFilterCounts();
    renderFalseReceiptsCard();
    renderTable();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderSummary(summary) {
  el.kpiTotalCollected.textContent = formatINR(summary.totalCollected);
  el.kpiTotalContributors.textContent = summary.totalGivers;
  el.kpiCollectedCount.textContent = `${summary.totalContributors} / ${summary.totalGivers}`;

  el.methodBreakdownBody.innerHTML = summary.paymentMethods
    .map(
      (m) => `
      <tr>
        <td><strong>${escapeHtml(m.method)}</strong></td>
        <td>${m.count}</td>
        <td>${formatINR(m.totalAmount)}</td>
      </tr>
    `
    )
    .join('');
}

function isRowReview(row) {
  return row.payment_status === 'In Review';
}

function isRowPending(row) {
  return row.payment_status === 'Pending' || (row.payment_status !== 'Done' && row.payment_status !== 'In Review');
}

function renderFilterCounts() {
  const total = allContributors.length;
  const review = allContributors.filter(isRowReview).length;
  const done = allContributors.filter((r) => r.payment_status === 'Done').length;
  const pending = total - review - done;

  el.countAll.textContent = total;
  el.countPending.textContent = pending;
  el.countReview.textContent = review;
  el.countDone.textContent = done;
}

function matchesSearch(name, rawQuery) {
  const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const target = String(name || '').toLowerCase();
  return tokens.every((t) => target.includes(t));
}

function renderFalseReceiptsCard() {
  const flagged = allContributors.filter((r) => r.is_false_receipt);
  if (flagged.length === 0) {
    el.falseReceiptsCard.classList.add('hidden');
    return;
  }

  el.falseCountText.textContent = `${flagged.length} contributor${flagged.length > 1 ? 's' : ''}`;
  el.falseReceiptsList.innerHTML = flagged
    .map((r) => {
      const thumb = r.receipt_path
        ? r.receipt_path.toLowerCase().endsWith('.pdf')
          ? `<button class="btn btn-secondary btn-sm" onclick="previewReceipt(${r.id})">PDF</button>`
          : `<img class="receipt-thumb" src="${escapeHtml(r.receipt_path)}" alt="False Receipt" onclick="previewReceipt(${r.id})" />`
        : '';
      const clearBtn = isAdmin
        ? `<button class="btn btn-secondary btn-sm" onclick="flagFalseReceipt(${r.id}, false)">Clear</button>`
        : '';
      return `
        <div class="false-item">
          <div class="false-item-info">
            ${thumb}
            <div>
              <strong>${escapeHtml(r.giver_name)}</strong>
              <span>Uploaded false / invalid screenshot</span>
            </div>
          </div>
          ${clearBtn}
        </div>
      `;
    })
    .join('');
  el.falseReceiptsCard.classList.remove('hidden');
}

window.approveReview = async function (id) {
  await updateField(id, 'payment_status', 'Done');
};

window.flagFalseReceipt = async function (id, isFalse = true) {
  if (
    isFalse &&
    !confirm('Flag this contributor as having uploaded a false screenshot? Their status will revert to Pending.')
  ) {
    return;
  }
  showLoader(isFalse ? 'Flagging False Screenshot...' : 'Clearing Flag...');
  try {
    const res = await fetch(`/api/contributors/${id}/flag-false`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_false: isFalse }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update flag');
    showToast(
      isFalse ? 'Flagged as False Screenshot on dashboard.' : 'False screenshot flag cleared.',
      'success'
    );
    await fetchContributors();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
};

function renderTable() {
  const filtered = allContributors.filter((row) => {
    if (!matchesSearch(row.giver_name, searchQuery)) return false;
    if (currentFilter === 'pending') return isRowPending(row);
    if (currentFilter === 'review') return isRowReview(row);
    if (currentFilter === 'done') return row.payment_status === 'Done';
    return true;
  });

  if (filtered.length === 0) {
    el.contributorsBody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center; padding: 24px; color: #64748b;">
          No contributors match the current filter.
        </td>
      </tr>
    `;
    return;
  }

  const todayStr = new Date().toISOString().slice(0, 10);

  el.contributorsBody.innerHTML = filtered
    .map((row, idx) => {
      const rowClass =
        row.payment_status === 'Done'
          ? 'row-paid'
          : row.payment_status === 'In Review'
          ? 'row-review'
          : 'row-pending';
      const hasReceipt = Boolean(row.receipt_path);
      const isPdf = hasReceipt && row.receipt_path.toLowerCase().endsWith('.pdf');

      const receiptHtml = hasReceipt
        ? `
          <div class="receipt-cell">
            ${
              isPdf
                ? `<button class="btn btn-secondary btn-sm" onclick="previewReceipt(${row.id})">View PDF</button>`
                : `<img class="receipt-thumb" src="${escapeHtml(row.receipt_path)}" alt="Receipt" onclick="previewReceipt(${row.id})" title="Click to preview" />`
            }
            ${
              isAdmin || row.payment_status !== 'Done'
                ? `<button class="btn btn-secondary btn-sm" onclick="triggerUpload(${row.id})">Replace</button>`
                : ''
            }
            ${
              isAdmin
                ? `<button class="btn btn-danger btn-sm" onclick="removeReceipt(${row.id})" title="Remove receipt">✕</button>`
                : ''
            }
          </div>
        `
        : row.payment_status === 'Done'
        ? `<span style="color:#15803d;font-weight:600;font-size:0.8rem;">Verified</span>`
        : `
          <div class="receipt-cell">
            <span class="no-receipt-badge">No Receipt</span>
            <button class="btn btn-primary btn-sm" onclick="triggerUpload(${row.id})">Upload Screenshot</button>
          </div>
        `;

      const payStatusClass =
        row.payment_status === 'Done'
          ? 'status-done'
          : row.payment_status === 'In Review'
          ? 'status-review'
          : 'status-pending';

      const dateCellHtml = isAdmin
        ? `<input
              type="date"
              class="cell-input date-input"
              value="${escapeHtml(row.gift_date || todayStr)}"
              onchange="updateField(${row.id}, 'gift_date', this.value)"
            />`
        : `<span>${escapeHtml(row.gift_date || '—')}</span>`;

      const amountCellHtml = isAdmin
        ? `<input
              type="number"
              min="0"
              step="1"
              class="cell-input amount-input"
              value="${Number(row.amount || 0)}"
              onchange="updateField(${row.id}, 'amount', this.value)"
            />`
        : `<strong>${formatINR(row.amount)}</strong>`;

      const methodCellHtml = isAdmin
        ? `<select
              class="cell-select method-select"
              onchange="updateField(${row.id}, 'payment_method', this.value)"
            >
              <option value="" ${!row.payment_method ? 'selected' : ''}>— Select —</option>
              <option value="UPI" ${row.payment_method === 'UPI' ? 'selected' : ''}>UPI</option>
              <option value="Cash" ${row.payment_method === 'Cash' ? 'selected' : ''}>Cash</option>
            </select>`
        : `<span>${escapeHtml(row.payment_method || '—')}</span>`;

      const statusCellHtml = isAdmin
        ? `<select
              class="cell-select status-select ${payStatusClass}"
              onchange="handlePaymentStatusChange(${row.id}, this)"
            >
              <option value="Pending" ${row.payment_status === 'Pending' ? 'selected' : ''}>Pending</option>
              <option value="In Review" ${row.payment_status === 'In Review' ? 'selected' : ''}>In Review</option>
              <option value="Done" ${row.payment_status === 'Done' ? 'selected' : ''}>Done</option>
            </select>
            ${
              row.payment_status === 'In Review'
                ? `<div style="display:flex; gap:4px; margin-top:4px;">
                     <button class="btn btn-primary btn-sm" onclick="approveReview(${row.id})">✓ Approve</button>
                     <button class="btn btn-danger btn-sm" onclick="flagFalseReceipt(${row.id}, true)">✕ False</button>
                   </div>`
                : ''
            }`
        : `<span class="cell-select status-select ${payStatusClass}" style="display:inline-block;">${escapeHtml(
            row.payment_status
          )}</span>`;

      return `
        <tr class="${rowClass}" data-id="${row.id}">
          <td data-label="#">${idx + 1}</td>
          <td data-label="Giver" class="giver-name">
            ${escapeHtml(row.giver_name)}
            ${row.is_false_receipt ? '<span class="false-row-badge">False Screenshot</span>' : ''}
          </td>
          <td data-label="Date">${dateCellHtml}</td>
          <td data-label="Amount (₹)">${amountCellHtml}</td>
          <td data-label="Method">${methodCellHtml}</td>
          <td data-label="Receipt">${receiptHtml}</td>
          <td data-label="Status">${statusCellHtml}</td>
        </tr>
      `;
    })
    .join('');
}

window.handlePaymentStatusChange = async function (id, selectEl) {
  const newStatus = selectEl.value;
  const row = allContributors.find((c) => c.id === id);

  if (newStatus === 'Done' && !isAdmin) {
    selectEl.value = row ? row.payment_status : 'Pending';
    showToast('Payment must be approved by Admin to mark as Done.', 'error');
    return;
  }

  if (
    (!row || row.payment_method !== 'Cash') &&
    newStatus === 'Done' &&
    (!row || !row.receipt_path)
  ) {
    selectEl.value = row ? row.payment_status : 'Pending';
    showToast(
      'Cannot mark UPI payment as Done without uploading a payment receipt screenshot!',
      'error'
    );
    return;
  }

  await updateField(id, 'payment_status', newStatus);
};

window.updateField = async function (id, field, value) {
  showLoader('Saving Update...');
  try {
    const res = await fetch(`/api/contributors/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [field]: value }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Update failed');
    }
    showToast('Saved!', 'success');
    await fetchContributors();
  } catch (err) {
    showToast(err.message, 'error');
    await fetchContributors();
  } finally {
    hideLoader();
  }
};

window.triggerUpload = function (id) {
  pendingUploadId = id;
  el.hiddenReceiptInput.value = '';
  el.hiddenReceiptInput.click();
};

el.hiddenReceiptInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file || !pendingUploadId) return;

  showLoader('Verifying & Uploading Payment Receipt...');
  try {
    const formData = new FormData();
    formData.append('receipt', file);

    const res = await fetch(`/api/contributors/${pendingUploadId}/receipt`, {
      method: 'POST',
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Receipt upload failed');
    }
    if (data?.contributor?.receipt_path) {
      justUploadedReceiptPaths.add(data.contributor.receipt_path);
    }
    showToast('Payment screenshot verified & uploaded! Sent to In Review.', 'success');
    playUserUploadSound();
    await fetchContributors();
  } catch (err) {
    showToast(err.message, 'error');
    if (err.message.includes('payment screenshot')) {
      alert(err.message);
    }
  } finally {
    hideLoader();
    pendingUploadId = null;
  }
});

window.removeReceipt = async function (id) {
  if (!confirm('Remove this payment receipt? Payment status will revert to Pending.')) {
    return;
  }
  showLoader('Removing Receipt...');
  try {
    const res = await fetch(`/api/contributors/${id}/receipt`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to remove receipt');
    showToast('Receipt removed and payment status set to Pending.', 'success');
    await fetchContributors();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
};

window.previewReceipt = function (id) {
  const row = allContributors.find((c) => c.id === id);
  if (!row || !row.receipt_path) return;

  el.receiptModalTitle.textContent = `Payment Receipt — ${row.giver_name}`;
  const isPdf = row.receipt_path.toLowerCase().endsWith('.pdf');
  if (isPdf) {
    el.receiptPreviewBody.innerHTML = `<iframe src="${escapeHtml(row.receipt_path)}"></iframe>`;
  } else {
    el.receiptPreviewBody.innerHTML = `<img src="${escapeHtml(row.receipt_path)}" alt="Payment Receipt" />`;
  }
  el.receiptModal.classList.remove('hidden');
};

// Search & Filter
el.searchInput.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  if (searchQuery.trim()) {
    el.clearSearchBtn.classList.remove('hidden');
  } else {
    el.clearSearchBtn.classList.add('hidden');
  }
  renderTable();
});

el.clearSearchBtn.addEventListener('click', () => {
  el.searchInput.value = '';
  searchQuery = '';
  el.clearSearchBtn.classList.add('hidden');
  renderTable();
  el.searchInput.focus();
});

el.filterButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    el.filterButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.dataset.filter;
    renderTable();
  });
});

// Add Giver Modal
function closeAddModal() {
  el.addModal.classList.add('hidden');
  el.addGiverForm.reset();
}

el.addGiverBtn.addEventListener('click', () => {
  document.getElementById('newGiftDate').value = new Date().toISOString().slice(0, 10);
  el.addModal.classList.remove('hidden');
  document.getElementById('newGiverName').focus();
});

el.closeAddModal.addEventListener('click', closeAddModal);
el.cancelAddModal.addEventListener('click', closeAddModal);
el.addModal.querySelector('.modal-backdrop').addEventListener('click', closeAddModal);

el.addGiverForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    wedding_id: currentWeddingId,
    giver_name: document.getElementById('newGiverName').value.trim(),
    gift_date: document.getElementById('newGiftDate').value || null,
    amount: Number(document.getElementById('newAmount').value || 0),
    payment_method: document.getElementById('newMethod').value || null,
    payment_status: 'Pending',
  };

  showLoader('Adding Contributor...');
  try {
    const res = await fetch('/api/contributors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to add giver');

    closeAddModal();
    showToast(`Added ${payload.giver_name}`, 'success');
    await fetchContributors();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

// Receipt Modal close
function closeReceiptModal() {
  el.receiptModal.classList.add('hidden');
  el.receiptPreviewBody.innerHTML = '';
}
el.closeReceiptModal.addEventListener('click', closeReceiptModal);
el.receiptModal.querySelector('.modal-backdrop').addEventListener('click', closeReceiptModal);

// Admin Login Modal
function openAdminModal() {
  el.adminLoginModal.classList.remove('hidden');
  document.getElementById('adminUsername').focus();
}

function closeAdminModal() {
  el.adminLoginModal.classList.add('hidden');
  el.adminLoginForm.reset();
}

el.closeAdminModal.addEventListener('click', closeAdminModal);
el.cancelAdminModal.addEventListener('click', closeAdminModal);
el.adminLoginModal.querySelector('.modal-backdrop').addEventListener('click', closeAdminModal);

el.adminLoginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('adminUsername').value.trim();
  const password = document.getElementById('adminPassword').value;

  showLoader('Signing in...');
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');

    isAdmin = true;
    adminUsername = data.username;
    unlockAdminAudio();
    updateAdminUI();
    closeAdminModal();
    renderFalseReceiptsCard();
    renderTable();
    showToast(`Logged in as Admin (${adminUsername})`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

el.adminLogoutBtn.addEventListener('click', async () => {
  showLoader('Signing out...');
  try {
    await fetch('/api/admin/logout', { method: 'POST' });
    isAdmin = false;
    adminUsername = null;
    updateAdminUI();
    renderFalseReceiptsCard();
    renderTable();
    showToast('Logged out of Admin mode.', 'success');
  } finally {
    hideLoader();
  }
});

// Admin Settings Modal
function renderQrPreview(qrPath) {
  const wrap = document.getElementById('settingQrPreviewWrap');
  const img = document.getElementById('settingQrPreview');
  const removeBtn = document.getElementById('removeQrBtn');
  if (qrPath) {
    img.src = qrPath;
    wrap.classList.remove('hidden');
    removeBtn.classList.remove('hidden');
  } else {
    img.src = '';
    wrap.classList.add('hidden');
    removeBtn.classList.add('hidden');
  }
}

function updateBudgetSplitPreview() {
  const budget = Number(document.getElementById('settingTotalBudget').value || 0);
  const preview = document.getElementById('budgetSplitPreview');
  const count = allContributors.length;
  if (budget > 0 && count > 0) {
    const perPerson = Math.ceil(budget / count);
    preview.textContent = `${formatINR(budget)} ÷ ${count} contributors = ${formatINR(perPerson)} per person`;
    preview.classList.remove('hidden');
  } else {
    preview.classList.add('hidden');
  }
}

document
  .getElementById('settingTotalBudget')
  .addEventListener('input', updateBudgetSplitPreview);

async function compressImageBelow500KB(file, maxBytes = 500 * 1024) {
  if (!file || file.size <= maxBytes) {
    return file;
  }

  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Invalid image file.'));
    };
    image.src = url;
  });

  let maxDim = 800;
  let quality = 0.85;

  for (let attempt = 0; attempt < 8; attempt++) {
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    );

    if (blob && blob.size <= maxBytes) {
      return new File([blob], 'loader-compressed.jpg', { type: 'image/jpeg' });
    }

    if (quality > 0.4) {
      quality -= 0.15;
    } else {
      maxDim = Math.round(maxDim * 0.7);
    }
  }

  throw new Error('Could not compress loader image below 500 KB.');
}

function renderLoaderPreview(loaderPath) {
  const wrap = document.getElementById('settingLoaderPreviewWrap');
  const img = document.getElementById('settingLoaderPreview');
  const removeBtn = document.getElementById('removeLoaderBtn');
  if (loaderPath) {
    img.src = loaderPath;
    wrap.classList.remove('hidden');
    removeBtn.classList.remove('hidden');
  } else {
    img.src = '';
    wrap.classList.add('hidden');
    removeBtn.classList.add('hidden');
  }
}

async function openSettingsModal() {
  try {
    const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
    const res = await fetch(`/api/settings${q}`);
    const data = await res.json();
    document.getElementById('settingWeddingTitle').value =
      data.wedding_title || "Pradunya's Wedding Gift Collection";
    document.getElementById('settingUpiId').value = data.upi_id || '';
    document.getElementById('settingPayeeName').value = data.payee_name || 'Nilam Jyoti Sharma';
    document.getElementById('settingLastDate').value = data.last_collection_date || '';
    document.getElementById('settingTotalBudget').value = data.total_budget || 0;
    document.getElementById('settingDefaultAmount').value = data.default_amount || 0;
    document.getElementById('settingSplitBudget').checked = false;
    document.getElementById('settingApplyToZero').checked = false;
    document.getElementById('settingQrInput').value = '';
    document.getElementById('settingLoaderInput').value = '';
    updateBudgetSplitPreview();
    renderQrPreview(data.custom_qr_path);
    renderLoaderPreview(data.loader_image_path);
    el.settingsModal.classList.remove('hidden');
  } catch {
    showToast('Failed to load settings.', 'error');
  }
}

function closeSettingsModal() {
  el.settingsModal.classList.add('hidden');
}

el.adminSettingsBtn.addEventListener('click', openSettingsModal);
el.closeSettingsModal.addEventListener('click', closeSettingsModal);
el.cancelSettingsModal.addEventListener('click', closeSettingsModal);
el.settingsModal.querySelector('.modal-backdrop').addEventListener('click', closeSettingsModal);

document.getElementById('uploadQrBtn').addEventListener('click', async () => {
  const file = document.getElementById('settingQrInput').files[0];
  if (!file) {
    showToast('Please select a QR code image file first.', 'error');
    return;
  }
  const formData = new FormData();
  formData.append('qr', file);
  showLoader('Uploading QR Code...');
  try {
    const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
    const res = await fetch(`/api/settings/qr${q}`, { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to upload QR');
    renderQrPreview(data.custom_qr_path);
    await fetchSettings();
    showToast('Custom QR code uploaded!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

document.getElementById('removeQrBtn').addEventListener('click', async () => {
  showLoader('Removing QR Code...');
  try {
    const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
    const res = await fetch(`/api/settings/qr${q}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to remove QR');
    renderQrPreview('');
    await fetchSettings();
    showToast('Custom QR code removed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

document.getElementById('uploadLoaderBtn').addEventListener('click', async () => {
  const rawFile = document.getElementById('settingLoaderInput').files[0];
  if (!rawFile) {
    showToast('Please select a loader image file first.', 'error');
    return;
  }
  showLoader('Compressing & Uploading Loader...');
  try {
    const file = await compressImageBelow500KB(rawFile);
    const formData = new FormData();
    formData.append('loader', file);
    const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
    const res = await fetch(`/api/settings/loader${q}`, { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to upload loader image');
    renderLoaderPreview(data.loader_image_path);
    await fetchSettings();
    showToast(
      `Custom loader uploaded (${Math.round(file.size / 1024)} KB)!`,
      'success'
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

document.getElementById('removeLoaderBtn').addEventListener('click', async () => {
  showLoader('Removing Loader Image...');
  try {
    const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';
    const res = await fetch(`/api/settings/loader${q}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to remove loader image');
    renderLoaderPreview('');
    await fetchSettings();
    showToast('Custom loader image removed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

el.settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = currentWeddingId ? `?weddingId=${currentWeddingId}` : '';

  showLoader('Saving Settings...');
  try {
    const qrFile = document.getElementById('settingQrInput').files[0];
    if (qrFile) {
      const qrForm = new FormData();
      qrForm.append('qr', qrFile);
      const qrRes = await fetch(`/api/settings/qr${q}`, { method: 'POST', body: qrForm });
      if (!qrRes.ok) {
        const qrErr = await qrRes.json().catch(() => ({}));
        throw new Error(qrErr.error || 'Failed to upload QR code');
      }
    }

    const rawLoaderFile = document.getElementById('settingLoaderInput').files[0];
    if (rawLoaderFile) {
      const loaderFile = await compressImageBelow500KB(rawLoaderFile);
      const loaderForm = new FormData();
      loaderForm.append('loader', loaderFile);
      const loaderRes = await fetch(`/api/settings/loader${q}`, {
        method: 'POST',
        body: loaderForm,
      });
      if (!loaderRes.ok) {
        const loaderErr = await loaderRes.json().catch(() => ({}));
        throw new Error(loaderErr.error || 'Failed to upload loader image');
      }
    }

    const payload = {
      wedding_id: currentWeddingId,
      wedding_title: document.getElementById('settingWeddingTitle').value.trim(),
      upi_id: document.getElementById('settingUpiId').value.trim(),
      payee_name: document.getElementById('settingPayeeName').value.trim(),
      last_collection_date: document.getElementById('settingLastDate').value || '',
      total_budget: Number(document.getElementById('settingTotalBudget').value || 0),
      default_amount: Number(document.getElementById('settingDefaultAmount').value || 0),
      split_budget: document.getElementById('settingSplitBudget').checked,
      apply_to_zero: document.getElementById('settingApplyToZero').checked,
    };

    const res = await fetch(`/api/settings${q}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save settings');
    applySettingsToUI(data);
    await fetchWeddings();
    closeSettingsModal();
    showToast('Settings saved!', 'success');
    await fetchContributors();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

el.dashboardQrImg.addEventListener('click', () => {
  if (!el.dashboardQrImg.src) return;
  el.receiptModalTitle.textContent = 'Payment QR Code';
  el.receiptPreviewBody.innerHTML = `<img src="${escapeHtml(el.dashboardQrImg.src)}" alt="Payment QR Code" />`;
  el.receiptModal.classList.remove('hidden');
});

async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  if (!ok) throw new Error('Copy failed');
  return true;
}

document.getElementById('dashboardCopyUpiBtn').addEventListener('click', async (e) => {
  const upi = e.currentTarget.dataset.upi;
  if (!upi) return;
  try {
    await copyTextToClipboard(upi);
    showToast(`Copied ${upi}!`, 'success');
  } catch {
    showToast(`UPI ID: ${upi}`, 'success');
  }
});

window.previewMediaUrl = function (url, title) {
  if (!url) return;
  el.receiptModalTitle.textContent = title || 'Preview';
  const isPdf = url.toLowerCase().endsWith('.pdf');
  if (isPdf) {
    el.receiptPreviewBody.innerHTML = `<iframe src="${escapeHtml(url)}"></iframe>`;
  } else {
    el.receiptPreviewBody.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(title)}" />`;
  }
  el.receiptModal.classList.remove('hidden');
};

// Close Collection Modal
function openCloseCollectionModal() {
  document.getElementById('giftPhotoInput').value = '';
  document.getElementById('giftReceiptInput').value = '';
  document.getElementById('closingNoteInput').value = currentSettings?.closing_note || '';

  const photoHint = document.getElementById('giftPhotoCurrent');
  if (currentSettings?.gift_photo_path) {
    photoHint.textContent = 'A gift photo is already uploaded (upload a new one to replace).';
    photoHint.classList.remove('hidden');
  } else {
    photoHint.classList.add('hidden');
  }

  const receiptHint = document.getElementById('giftReceiptCurrent');
  if (currentSettings?.gift_receipt_path) {
    receiptHint.textContent = 'A gift buying receipt is already uploaded (upload a new one to replace).';
    receiptHint.classList.remove('hidden');
  } else {
    receiptHint.classList.add('hidden');
  }

  if (currentSettings?.is_closed) {
    el.reopenCollectionBtn.classList.remove('hidden');
  } else {
    el.reopenCollectionBtn.classList.add('hidden');
  }

  el.closeCollectionModal.classList.remove('hidden');
}

function closeCloseCollectionModal() {
  el.closeCollectionModal.classList.add('hidden');
}

el.closeCollectionBtn.addEventListener('click', openCloseCollectionModal);
el.closeCollectionModalBtn.addEventListener('click', closeCloseCollectionModal);
el.cancelCloseCollectionBtn.addEventListener('click', closeCloseCollectionModal);
el.closeCollectionModal
  .querySelector('.modal-backdrop')
  .addEventListener('click', closeCloseCollectionModal);

el.closeCollectionForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const photoFile = document.getElementById('giftPhotoInput').files[0];
  const receiptFile = document.getElementById('giftReceiptInput').files[0];
  const note = document.getElementById('closingNoteInput').value.trim();

  const formData = new FormData();
  if (photoFile) formData.append('gift_photo', photoFile);
  if (receiptFile) formData.append('gift_receipt', receiptFile);
  formData.append('closing_note', note);

  showLoader('Closing Collection...');
  try {
    const res = await fetch(`/api/weddings/${currentWeddingId}/close`, {
      method: 'POST',
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to close collection');
    applySettingsToUI(data.wedding);
    closeCloseCollectionModal();
    showToast('Collection closed and dashboard updated!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

el.reopenCollectionBtn.addEventListener('click', async () => {
  showLoader('Reopening Collection...');
  try {
    const res = await fetch(`/api/weddings/${currentWeddingId}/reopen`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to reopen collection');
    applySettingsToUI(data.wedding);
    closeCloseCollectionModal();
    showToast('Collection reopened!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    hideLoader();
  }
});

// Refresh button
el.refreshBtn.addEventListener('click', async () => {
  showLoader('Refreshing...');
  try {
    await Promise.all([fetchSettings(), fetchContributors()]);
    showToast('Data refreshed!', 'success');
  } finally {
    hideLoader();
  }
});

// Initial load (keep loader visible briefly so custom photo loader is clearly shown)
showLoader('Loading Wedding Collection...');
const minDelay = new Promise((r) => setTimeout(r, 650));
Promise.all([
  minDelay,
  fetchWeddings()
    .then(() => Promise.all([fetchSettings(), fetchAdminStatus()]))
    .then(fetchContributors),
]).finally(() => {
  hideLoader();
  const isAdminRoute =
    window.location.pathname === '/admin' ||
    new URLSearchParams(window.location.search).has('admin');
  if (isAdminRoute && !isAdmin) {
    openAdminModal();
  }
  startLiveUploadPolling();
});
