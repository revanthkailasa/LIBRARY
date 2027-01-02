'use strict';

(function () {
  const TOKEN_KEY = 'campus_lib_access_token';
  const REFRESH_KEY = 'campus_lib_refresh_token';
  const API_BASE_URL = (window.CAMPUS_LIBRARY_API_BASE_URL || '').replace(/\/+$/, '');

  const state = {
    user: null,
    accessToken: localStorage.getItem(TOKEN_KEY) || '',
    refreshToken: localStorage.getItem(REFRESH_KEY) || '',
    view: 'dashboard',
    bookFilters: { search: '', genre: '', availability: 'all', sortBy: 'popularity', order: 'desc', page: 1, limit: 8 },
    loanStatusFilter: '',
    loansMode: 'all', // 'all' | 'overdue'
    fineStatusFilter: '',
    memberFilters: { search: '', role: '' },
  };

  // DOM helpers
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isStaff() {
    return state.user && (state.user.role === 'admin' || state.user.role === 'librarian');
  }

  function isAdmin() {
    return state.user && state.user.role === 'admin';
  }

  function isVisitor() {
    return state.user && state.user.role === 'visitor';
  }

  function roleLabel(role) {
    return role === 'admin' ? 'Administrator' : role;
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return esc(iso);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function badgeClass(value) {
    const map = {
      available: 'badge-green',
      active: 'badge-indigo',
      returned: 'badge-green',
      fulfilled: 'badge-green',
      paid: 'badge-green',
      good: 'badge-green',
      new: 'badge-indigo',
      pending: 'badge-amber',
      reserved: 'badge-amber',
      fair: 'badge-amber',
      unpaid: 'badge-red',
      overdue: 'badge-red',
      suspended: 'badge-red',
      damaged: 'badge-red',
      lost: 'badge-red',
      cancelled: 'badge-slate',
      waived: 'badge-slate',
      expired: 'badge-slate',
      inactive: 'badge-slate',
      loaned: 'badge-amber',
      maintenance: 'badge-slate',
      admin: 'badge-red',
      librarian: 'badge-indigo',
      member: 'badge-green',
      visitor: 'badge-slate',
    };
    return map[String(value || '').toLowerCase()] || 'badge-slate';
  }

  function badge(label) {
    return `<span class="badge ${badgeClass(label)}">${esc(roleLabel(label))}</span>`;
  }

  function showToast(message, type = 'info', code = '') {
    const container = $('#toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `${esc(message)}${code ? `<span class="toast-code">${esc(code)}</span>` : ''}`;
    container.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function openModal(title, bodyHtml, { wide = false } = {}) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = bodyHtml;
    $('#modal-card').classList.toggle('wide', wide);
    $('#modal-backdrop').classList.remove('hidden');
  }

  function closeModal() {
    $('#modal-backdrop').classList.add('hidden');
    $('#modal-body').innerHTML = '';
  }

  function saveTokens(accessToken, refreshToken) {
    state.accessToken = accessToken || '';
    state.refreshToken = refreshToken || state.refreshToken || '';
    if (accessToken) localStorage.setItem(TOKEN_KEY, accessToken);
    else localStorage.removeItem(TOKEN_KEY);
    if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken);
    else if (!accessToken) localStorage.removeItem(REFRESH_KEY);
  }

  async function api(url, { method = 'GET', body = null, isForm = false, expectBlob = false } = {}) {
    const headers = { Accept: expectBlob ? '*/*' : 'application/json' };
    if (state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;
    if (body && !isForm) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${API_BASE_URL}${url}`, {
      method,
      headers,
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });

    if (expectBlob) {
      if (!res.ok) {
        let errMsg = `Request failed (${res.status})`;
        try {
          const j = await res.json();
          errMsg = j.message || errMsg;
        } catch {
          // ignore
        }
        throw Object.assign(new Error(errMsg), { status: res.status });
      }
      const disp = res.headers.get('content-disposition') || '';
      const match = disp.match(/filename="?([^"]+)"?/i);
      return { blob: await res.blob(), fileName: match ? match[1] : 'export.csv' };
    }

    const data = await res.json().catch(() => ({ success: false, message: `HTTP ${res.status}` }));
    if (!res.ok || data.success === false) {
      const err = new Error(data.message || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data.error && data.error.code;
      err.details = data.error && data.error.details;
      throw err;
    }
    return data;
  }

  function handleError(err) {
    let msg = err.message || 'Operation failed.';
    if (Array.isArray(err.details) && err.details.length > 0) {
      const first = err.details[0];
      msg += ` (${first.field}: ${first.message})`;
    }
    showToast(msg, 'error', err.code || (err.status ? `HTTP ${err.status}` : ''));
  }

  function triggerDownload({ blob, fileName }) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function syncUserUI() {
    if (!state.user) {
      $('#auth-screen').classList.remove('hidden');
      $('#app-shell').classList.add('hidden');
      return;
    }
    $('#auth-screen').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');
    $('#user-name').textContent = state.user.name;
    $('#user-avatar').textContent = (state.user.name || 'U').charAt(0).toUpperCase();
    const rb = $('#user-role-badge');
    rb.textContent = roleLabel(state.user.role);
    rb.className = `badge ${badgeClass(state.user.role)}`;
    $('#user-mem-no').textContent = state.user.membership_number || '';

    $$('.nav-item').forEach((el) => {
      const staffOnly = el.classList.contains('staff-only') && !isStaff();
      const visitorRestricted = isVisitor() && el.dataset.view !== 'books';
      el.classList.toggle('hidden', staffOnly || visitorRestricted);
    });
  }

  async function bootstrapAuth() {
    if (!state.accessToken) {
      syncUserUI();
      return;
    }
    try {
      const res = await api('/auth/me');
      state.user = res.data;
      syncUserUI();
      navigate(isVisitor() ? 'books' : 'dashboard');
    } catch {
      saveTokens('', '');
      state.user = null;
      syncUserUI();
    }
  }

  function setHeader(title, subtitle, actionsHtml = '') {
    $('#page-title').textContent = title;
    $('#page-subtitle').textContent = subtitle;
    $('#topbar-actions').innerHTML = actionsHtml;
  }

  function navigate(view) {
    if (isVisitor()) {
      view = 'books';
    } else if (!isStaff() && (view === 'members' || view === 'reports')) {
      view = 'dashboard';
    }
    state.view = view;
    $$('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));

    const handlers = {
      dashboard: renderDashboard,
      books: renderBooks,
      loans: renderLoans,
      reservations: renderReservations,
      fines: renderFines,
      members: renderMembers,
      reports: renderReports,
    };
    (handlers[view] || renderDashboard)();
  }

  // ==================== DASHBOARD ====================
  async function renderDashboard() {
    setHeader(
      'Dashboard',
      isStaff() ? 'Campus-wide circulation metrics and quick actions' : 'Your personal library circulation overview',
      `<button class="btn btn-secondary" id="dash-refresh" type="button">Refresh</button>`,
    );
    $('#dash-refresh').onclick = renderDashboard;

    const container = $('#view-container');
    container.innerHTML = `<div class="empty-state">Loading overview...</div>`;

    try {
      if (isStaff()) {
        const res = await api('/reports/circulation');
        const { summary, topBorrowedBooks, genreBreakdown } = res.data;
        const maxTitles = Math.max(1, ...genreBreakdown.map((g) => g.titles));

        container.innerHTML = `
          <div class="kpi-grid">
            <div class="kpi-card"><div class="kpi-label">Book Titles</div><div class="kpi-value">${esc(summary.total_titles)}</div><div class="kpi-sub">${esc(summary.total_copies)} total physical copies</div></div>
            <div class="kpi-card accent-success"><div class="kpi-label">Available Copies</div><div class="kpi-value">${esc(summary.available_copies)}</div><div class="kpi-sub">Ready to issue</div></div>
            <div class="kpi-card"><div class="kpi-label">Active Loans</div><div class="kpi-value">${esc(summary.active_loans)}</div><div class="kpi-sub">${esc(summary.active_members)} active members</div></div>
            <div class="kpi-card accent-danger"><div class="kpi-label">Overdue Loans</div><div class="kpi-value">${esc(summary.overdue_loans)}</div><div class="kpi-sub">Eligible for daily CSV export</div></div>
            <div class="kpi-card accent-warning"><div class="kpi-label">Pending Holds</div><div class="kpi-value">${esc(summary.pending_reservations)}</div><div class="kpi-sub">Active reservations</div></div>
            <div class="kpi-card accent-danger"><div class="kpi-label">Unpaid Fines</div><div class="kpi-value">₹${Number(summary.unpaid_fines_total || 0).toFixed(0)}</div><div class="kpi-sub">Outstanding balance</div></div>
          </div>
          <div class="grid-2">
            <div class="card">
              <div class="card-header"><h3>Top Borrowed Books</h3><button class="btn btn-secondary btn-xs" id="go-books" type="button">Open Catalogue</button></div>
              <div class="card-body">
                <div class="top-list">
                  ${topBorrowedBooks
                    .map(
                      (b) => `
                    <div class="top-row">
                      <div>
                        <div class="cell-title">${esc(b.title)}</div>
                        <div class="cell-sub">${esc(b.author)} &middot; ${esc(b.genre)}</div>
                      </div>
                      <span class="badge badge-indigo">${esc(b.times_borrowed)} borrows</span>
                    </div>`,
                    )
                    .join('')}
                </div>
              </div>
            </div>
            <div class="card">
              <div class="card-header"><h3>Collection by Genre</h3></div>
              <div class="card-body">
                <div class="bar-list">
                  ${genreBreakdown
                    .map(
                      (g) => `
                    <div>
                      <div class="bar-item-top"><strong>${esc(g.genre)}</strong><span class="cell-sub">${esc(g.titles)} title(s) &middot; ${esc(g.available_copies)}/${esc(g.total_copies)} avail</span></div>
                      <div class="bar-track"><div class="bar-fill" style="width:${Math.round((g.titles / maxTitles) * 100)}%"></div></div>
                    </div>`,
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </div>
        `;
        $('#go-books').onclick = () => navigate('books');
      } else {
        const res = await api(`/members/${state.user.id}/summary`);
        const { stats, loans, reservations, fines } = res.data;
        container.innerHTML = `
          <div class="kpi-grid">
            <div class="kpi-card"><div class="kpi-label">Active Loans</div><div class="kpi-value">${esc(stats.activeLoans)}</div><div class="kpi-sub">${esc(stats.totalLoans)} total borrowed</div></div>
            <div class="kpi-card accent-warning"><div class="kpi-label">Pending Reservations</div><div class="kpi-value">${esc(stats.pendingReservations)}</div><div class="kpi-sub">Active holds</div></div>
            <div class="kpi-card accent-danger"><div class="kpi-label">Unpaid Fines</div><div class="kpi-value">₹${Number(stats.unpaidFineTotal || 0).toFixed(0)}</div><div class="kpi-sub">Pay at library desk</div></div>
          </div>
          <div class="grid-2">
            <div class="card">
              <div class="card-header"><h3>My Recent Loans</h3><button class="btn btn-secondary btn-xs" id="go-my-loans" type="button">View All</button></div>
              <div class="table-wrap">
                ${
                  loans.length
                    ? `<table><thead><tr><th>Book</th><th>Due</th><th>Status</th></tr></thead><tbody>
                        ${loans.slice(0, 5).map((l) => `<tr><td><div class="cell-title">${esc(l.book_title)}</div><div class="cell-sub">${esc(l.copy_barcode)}</div></td><td>${fmtDate(l.due_date)}</td><td>${badge(l.status)}</td></tr>`).join('')}
                       </tbody></table>`
                    : `<div class="empty-state">No loans yet.</div>`
                }
              </div>
            </div>
            <div class="card">
              <div class="card-header"><h3>My Reservations &amp; Fines</h3></div>
              <div class="card-body">
                <div class="top-list">
                  ${reservations.slice(0, 3).map((r) => `<div class="top-row"><div><div class="cell-title">${esc(r.book_title)}</div><div class="cell-sub">Expires ${fmtDate(r.expires_at)}</div></div>${badge(r.status)}</div>`).join('') || '<div class="cell-sub">No reservations.</div>'}
                  ${fines.slice(0, 3).map((f) => `<div class="top-row"><div><div class="cell-title">₹${esc(f.amount)} — ${esc(f.book_title)}</div><div class="cell-sub">${esc(f.reason)}</div></div>${badge(f.status)}</div>`).join('')}
                </div>
              </div>
            </div>
          </div>
        `;
        $('#go-my-loans').onclick = () => navigate('loans');
      }
    } catch (err) {
      container.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  // ==================== BOOKS & COPIES ====================
  async function renderBooks() {
    const actions = [];
    const canAddBook = isStaff() || state.user.role === 'member';
    if (isStaff()) {
      actions.push(`<button class="btn btn-secondary" id="btn-import-csv" type="button">Bulk Import CSV</button>`);
    }
    if (canAddBook) {
      actions.push(`<button class="btn btn-primary" id="btn-add-book" type="button">+ Add Book</button>`);
    }
    setHeader(
      'Books & Copies',
      isVisitor() ? 'Browse the book catalogue' : 'Search, filter, sort, and manage the book catalogue',
      actions.join(''),
    );
    if ($('#btn-import-csv')) $('#btn-import-csv').onclick = openImportCsvModal;
    if ($('#btn-add-book')) $('#btn-add-book').onclick = openAddBookModal;

    const container = $('#view-container');
    const f = state.bookFilters;

    container.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <input type="search" id="book-search" placeholder="Search title or author..." value="${esc(f.search)}" />
          <input type="text" id="book-genre" placeholder="Genre (e.g. Databases)" value="${esc(f.genre)}" style="min-width:150px;flex:0" />
          <select id="book-avail">
            <option value="all" ${f.availability === 'all' ? 'selected' : ''}>All availability</option>
            <option value="available" ${f.availability === 'available' ? 'selected' : ''}>Available only</option>
            <option value="unavailable" ${f.availability === 'unavailable' ? 'selected' : ''}>Unavailable only</option>
          </select>
          <select id="book-sort">
            <option value="popularity" ${f.sortBy === 'popularity' ? 'selected' : ''}>Sort: Popularity</option>
            <option value="year" ${f.sortBy === 'year' ? 'selected' : ''}>Sort: Year</option>
            <option value="title" ${f.sortBy === 'title' ? 'selected' : ''}>Sort: Title</option>
          </select>
          <select id="book-order">
            <option value="desc" ${f.order === 'desc' ? 'selected' : ''}>Desc</option>
            <option value="asc" ${f.order === 'asc' ? 'selected' : ''}>Asc</option>
          </select>
          <button class="btn btn-primary" id="book-apply" type="button">Apply</button>
        </div>
        <div id="books-table-slot"><div class="empty-state">Loading catalogue...</div></div>
      </div>
    `;

    const applyFilters = () => {
      state.bookFilters.search = $('#book-search').value.trim();
      state.bookFilters.genre = $('#book-genre').value.trim();
      state.bookFilters.availability = $('#book-avail').value;
      state.bookFilters.sortBy = $('#book-sort').value;
      state.bookFilters.order = $('#book-order').value;
      state.bookFilters.page = 1;
      loadBooksTable();
    };

    $('#book-apply').onclick = applyFilters;
    $('#book-search').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') applyFilters();
    });
    await loadBooksTable();
  }

  async function loadBooksTable() {
    const f = state.bookFilters;
    const params = new URLSearchParams({
      availability: f.availability,
      sortBy: f.sortBy,
      order: f.order,
      page: String(f.page),
      limit: String(f.limit),
    });
    if (f.search) params.set('search', f.search);
    if (f.genre) params.set('genre', f.genre);

    const endpoint = `/books?${params}`;
    const slot = $('#books-table-slot');

    try {
      const res = await api(endpoint);
      const books = res.data || [];
      const meta = res.meta || { page: 1, totalPages: 1, totalItems: books.length };

      if (!books.length) {
        slot.innerHTML = `<div class="empty-state">No books match your filters.</div>`;
        return;
      }

      slot.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Title &amp; Author</th>
                <th>ISBN</th>
                <th>Genre</th>
                <th>Year</th>
                <th>Copies</th>
                <th>Popularity</th>
                ${isVisitor() ? '' : '<th>Actions</th>'}
              </tr>
            </thead>
            <tbody>
              ${books
                .map((b) => {
                  const id = b.id || b._id;
                  const year = b.publication_year ?? b.publicationYear;
                  const total = b.total_copies ?? b.totalCopies ?? 0;
                  const avail = b.available_copies ?? b.availableCopies ?? 0;
                  const pop = b.times_borrowed ?? b.popularityScore ?? 0;
                  return `
                  <tr>
                    <td><div class="cell-title">${esc(b.title)}</div><div class="cell-sub">${esc(b.author)}</div></td>
                    <td><code>${esc(b.isbn)}</code></td>
                    <td>${esc(b.genre)}</td>
                    <td>${esc(year)}</td>
                    <td><span class="badge ${avail > 0 ? 'badge-green' : 'badge-red'}">${esc(avail)} / ${esc(total)}</span></td>
                    <td>${esc(pop)} borrows</td>
                    ${
                      isVisitor()
                        ? ''
                        : `<td>
                            <div class="row-actions">
                              <button class="btn btn-secondary btn-xs" data-copies="${esc(id)}" data-title="${esc(b.title)}" type="button">Copies</button>
                              <button class="btn btn-secondary btn-xs" data-reserve="${esc(id)}" type="button">Reserve</button>
                              ${isAdmin() && /^\d+$/.test(String(id)) ? `<button class="btn btn-danger btn-xs" data-del-book="${esc(id)}" type="button">Delete</button>` : ''}
                            </div>
                          </td>`
                    }
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="pagination">
          <span>Page ${esc(meta.page)} of ${esc(meta.totalPages)} (${esc(meta.totalItems)} total)</span>
          <div class="pagination-btns">
            <button class="btn btn-secondary btn-xs" id="pg-prev" ${meta.page <= 1 ? 'disabled' : ''} type="button">Previous</button>
            <button class="btn btn-secondary btn-xs" id="pg-next" ${meta.page >= meta.totalPages ? 'disabled' : ''} type="button">Next</button>
          </div>
        </div>
      `;

      $('#pg-prev').onclick = () => {
        state.bookFilters.page = Math.max(1, f.page - 1);
        loadBooksTable();
      };
      $('#pg-next').onclick = () => {
        state.bookFilters.page = f.page + 1;
        loadBooksTable();
      };

      slot.querySelectorAll('[data-copies]').forEach((btn) => {
        btn.onclick = () => openCopiesModal(btn.dataset.copies, btn.dataset.title);
      });
      slot.querySelectorAll('[data-reserve]').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api('/reservations', { method: 'POST', body: { book_id: Number(btn.dataset.reserve) } });
            showToast('Reservation placed successfully!', 'success');
          } catch (err) {
            handleError(err);
          }
        };
      });
      slot.querySelectorAll('[data-del-book]').forEach((btn) => {
        btn.onclick = async () => {
          if (!confirm('Delete this book and all its copies?')) return;
          try {
            await api(`/books/${btn.dataset.delBook}`, { method: 'DELETE' });
            showToast('Book deleted.', 'success');
            loadBooksTable();
          } catch (err) {
            handleError(err);
          }
        };
      });
    } catch (err) {
      if (err.code === 'MONGODB_UNAVAILABLE') {
        slot.innerHTML = `<div class="empty-state">The catalogue is temporarily unavailable. Please try again shortly.</div>`;
        showToast('The catalogue is temporarily unavailable.', 'error');
      } else {
        slot.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
        handleError(err);
      }
    }
  }

  function openAddBookModal() {
    openModal(
      'Add New Book',
      `
      <form id="add-book-form" class="form-grid">
        <div class="field"><label>ISBN (10 or 13)</label><input name="isbn" required placeholder="9780134494166" /><span class="field-hint">Validated via real ISBN checksum</span></div>
        <div class="field"><label>Publication Year</label><input name="publication_year" type="number" min="1450" max="2100" value="2024" required /></div>
        <div class="field full"><label>Title</label><input name="title" required placeholder="Clean Architecture" /></div>
        <div class="field"><label>Author</label><input name="author" required placeholder="Robert C. Martin" /></div>
        <div class="field"><label>Genre</label><input name="genre" required placeholder="Software Engineering" /></div>
        <div class="field"><label>Publisher</label><input name="publisher" placeholder="Prentice Hall" /></div>
        <div class="field"><label>Initial Copies</label><input name="initial_copies" type="number" min="0" max="50" value="2" /></div>
        <div class="field full"><label>Shelf Location</label><input name="shelf_location" value="CS-A1" /></div>
        <div class="field full"><label>Description</label><textarea name="description" rows="2"></textarea></div>
        <div class="field full modal-footer">
          <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Book</button>
        </div>
      </form>`,
    );
    $('#m-cancel').onclick = closeModal;
    $('#add-book-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      body.publication_year = Number(body.publication_year);
      body.initial_copies = Number(body.initial_copies || 0);
      try {
        await api('/books', { method: 'POST', body });
        showToast('Book created successfully!', 'success');
        closeModal();
        loadBooksTable();
      } catch (err) {
        handleError(err);
      }
    };
  }

  function openImportCsvModal() {
    openModal(
      'Bulk Import Books (Transform Stream)',
      `
      <div class="form-stack">
        <p class="cell-sub" style="margin:0">
          Streams the CSV chunk-by-chunk through a Node.js <code>Transform</code> pipeline validating ISBN-10/ISBN-13 checksums.
          Rejected rows are written to <code>exports/rejects.csv</code>.
        </p>
        <form id="csv-import-form" class="form-stack">
          <div class="dropzone">
            <input type="file" id="csv-file-input" accept=".csv,text/csv" required />
            <div class="field-hint" style="margin-top:8px">Try <code>sample-data/books-import.csv</code> (4 valid, 6 rejected rows)</div>
          </div>
          <div class="modal-footer" style="margin-top:0">
            <button type="button" class="btn btn-secondary" id="dl-rejects">Download Last rejects.csv</button>
            <button type="submit" class="btn btn-primary">Run Stream Import</button>
          </div>
        </form>
        <div id="import-result"></div>
      </div>`,
    );

    $('#dl-rejects').onclick = async () => {
      try {
        const dl = await api('/books/import/rejects', { expectBlob: true });
        triggerDownload(dl);
      } catch (err) {
        handleError(err);
      }
    };

    $('#csv-import-form').onsubmit = async (e) => {
      e.preventDefault();
      const file = $('#csv-file-input').files[0];
      if (!file) return;
      const form = new FormData();
      form.append('file', file);
      try {
        const res = await api('/books/import', { method: 'POST', body: form, isForm: true });
        const d = res.data;
        $('#import-result').innerHTML = `
          <div class="summary-box">
            <strong>${esc(res.message)}</strong>
            <div class="cell-sub" style="margin-top:6px">
              Total rows: <strong>${esc(d.totalRows)}</strong> &middot;
              Imported: <strong style="color:var(--success)">${esc(d.importedCount)}</strong> &middot;
              Rejected: <strong style="color:var(--danger)">${esc(d.rejectedCount)}</strong>
            </div>
            ${d.rejectedCount > 0 ? `<button class="btn btn-secondary btn-xs" id="dl-new-rejects" type="button" style="margin-top:10px">Download rejects.csv</button>` : ''}
          </div>`;
        if ($('#dl-new-rejects')) {
          $('#dl-new-rejects').onclick = async () => {
            try {
              triggerDownload(await api('/books/import/rejects', { expectBlob: true }));
            } catch (err) {
              handleError(err);
            }
          };
        }
        showToast(res.message, 'success');
        loadBooksTable();
      } catch (err) {
        handleError(err);
      }
    };
  }

  async function openCopiesModal(bookId, title) {
    openModal(`Physical Copies — ${title}`, `<div class="empty-state">Loading copies...</div>`, { wide: true });
    try {
      const res = await api(`/books/${encodeURIComponent(bookId)}`);
      const copies = res.data.copies || [];
      const numericBookId = res.data.id;
      $('#modal-body').innerHTML = `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Barcode</th><th>Condition</th><th>Status</th><th>Shelf</th>${isStaff() ? '<th>Action</th>' : ''}</tr></thead>
            <tbody>
              ${
                copies.length
                  ? copies
                      .map(
                        (c) => `<tr>
                    <td><code>${esc(c.barcode)}</code></td>
                    <td>${badge(c.condition)}</td>
                    <td>${badge(c.status)}</td>
                    <td>${esc(c.shelf_location)}</td>
                    ${isStaff() ? `<td>${c.status !== 'loaned' ? `<button class="btn btn-danger btn-xs" data-del-copy="${esc(c.id)}" type="button">Delete</button>` : '<span class="cell-sub">On loan</span>'}</td>` : ''}
                  </tr>`,
                      )
                      .join('')
                  : `<tr><td colspan="5" class="empty-state">No physical copies registered.</td></tr>`
              }
            </tbody>
          </table>
        </div>
        ${
          isStaff() && numericBookId
            ? `<form id="add-copy-form" class="summary-box form-grid">
                <div class="field"><label>Barcode</label><input name="barcode" required placeholder="LIB-NEW-001" /></div>
                <div class="field"><label>Shelf Location</label><input name="shelf_location" required value="CS-A1" /></div>
                <div class="field"><label>Condition</label><select name="condition"><option value="new">new</option><option value="good" selected>good</option><option value="fair">fair</option><option value="damaged">damaged</option></select></div>
                <div class="field" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">+ Add Copy</button></div>
              </form>`
            : ''
        }
      `;
      $('#modal-body').querySelectorAll('[data-del-copy]').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api(`/copies/${btn.dataset.delCopy}`, { method: 'DELETE' });
            showToast('Copy removed.', 'success');
            openCopiesModal(bookId, title);
            loadBooksTable();
          } catch (err) {
            handleError(err);
          }
        };
      });
      if ($('#add-copy-form')) {
        $('#add-copy-form').onsubmit = async (e) => {
          e.preventDefault();
          const body = Object.fromEntries(new FormData(e.target).entries());
          body.book_id = Number(numericBookId);
          try {
            await api('/copies', { method: 'POST', body });
            showToast('Copy added.', 'success');
            openCopiesModal(bookId, title);
            loadBooksTable();
          } catch (err) {
            handleError(err);
          }
        };
      }
    } catch (err) {
      $('#modal-body').innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  // ==================== LOANS & OVERDUE EXPORT ====================
  async function renderLoans() {
    const actions = [];
    if (isStaff()) {
      actions.push(`<button class="btn btn-secondary" id="btn-export-overdue" type="button">Export Overdue CSV</button>`);
      actions.push(`<button class="btn btn-primary" id="btn-issue-loan" type="button">+ Issue Loan</button>`);
    }
    setHeader(
      'Loans & Overdue',
      isStaff() ? 'MongoDB-backed circulation with atomic issue, renew, return & daily CSV export' : 'Your borrowed books and due dates',
      actions.join(''),
    );

    if ($('#btn-issue-loan')) $('#btn-issue-loan').onclick = openIssueLoanModal;
    if ($('#btn-export-overdue')) {
      $('#btn-export-overdue').onclick = async () => {
        try {
          const dl = await api('/loans/export/overdue/stream', { expectBlob: true });
          triggerDownload(dl);
          showToast(`Streamed ${dl.fileName}`, 'success');
        } catch (err) {
          handleError(err);
        }
      };
    }

    const container = $('#view-container');
    container.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <div class="segmented">
            <button type="button" id="lm-all" class="${state.loansMode === 'all' ? 'active' : ''}">All Loans</button>
            ${isStaff() ? `<button type="button" id="lm-overdue" class="${state.loansMode === 'overdue' ? 'active' : ''}">Overdue Only</button>` : ''}
          </div>
          ${
            state.loansMode === 'all'
              ? `<select id="loan-status-filter">
                  <option value="">All statuses</option>
                  <option value="active" ${state.loanStatusFilter === 'active' ? 'selected' : ''}>Active</option>
                  <option value="overdue" ${state.loanStatusFilter === 'overdue' ? 'selected' : ''}>Overdue</option>
                  <option value="returned" ${state.loanStatusFilter === 'returned' ? 'selected' : ''}>Returned</option>
                </select>`
              : ''
          }
        </div>
        <div id="loans-table-slot"><div class="empty-state">Loading loans...</div></div>
      </div>
    `;

    $('#lm-all').onclick = () => {
      state.loansMode = 'all';
      renderLoans();
    };
    if ($('#lm-overdue')) {
      $('#lm-overdue').onclick = () => {
        state.loansMode = 'overdue';
        renderLoans();
      };
    }
    if ($('#loan-status-filter')) {
      $('#loan-status-filter').onchange = (e) => {
        state.loanStatusFilter = e.target.value;
        loadLoansTable();
      };
    }
    await loadLoansTable();
  }

  async function loadLoansTable() {
    const slot = $('#loans-table-slot');
    try {
      const url =
        state.loansMode === 'overdue'
          ? '/loans/overdue'
          : `/loans?limit=50${state.loanStatusFilter ? `&status=${encodeURIComponent(state.loanStatusFilter)}` : ''}`;
      const res = await api(url);
      const loans = res.data || [];

      if (!loans.length) {
        slot.innerHTML = `<div class="empty-state">No loans found for this filter.</div>`;
        return;
      }

      if (state.loansMode === 'overdue') {
        slot.innerHTML = `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Book &amp; Copy</th><th>Member</th><th>Due Date</th><th>Overdue</th><th>Est. Fine</th><th>Action</th></tr></thead>
              <tbody>
                ${loans
                  .map(
                    (l) => `<tr>
                  <td><div class="cell-title">${esc(l.book_title)}</div><div class="cell-sub">${esc(l.copy_barcode)}</div></td>
                  <td><div class="cell-title">${esc(l.member_name)}</div><div class="cell-sub">${esc(l.membership_number)}</div></td>
                  <td>${fmtDate(l.due_date)}</td>
                  <td>${badge(`${l.days_overdue} days`)}</td>
                  <td><strong style="color:var(--danger)">₹${esc(l.estimated_fine)}</strong></td>
                  <td><button class="btn btn-success btn-xs" data-return-loan="${esc(l.loan_id)}" type="button">Return &amp; Bill</button></td>
                </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`;
      } else {
        slot.innerHTML = `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Book &amp; Copy</th><th>Member</th><th>Issued</th><th>Due</th><th>Status</th>${isStaff() ? '<th>Actions</th>' : ''}</tr></thead>
              <tbody>
                ${loans
                  .map(
                    (l) => `<tr>
                  <td><div class="cell-title">${esc(l.book_title)}</div><div class="cell-sub">${esc(l.copy_barcode)}</div></td>
                  <td><div class="cell-title">${esc(l.member_name)}</div><div class="cell-sub">${esc(l.membership_number)}</div></td>
                  <td>${fmtDate(l.issued_at)}</td>
                  <td>${fmtDate(l.due_date)}</td>
                  <td>${badge(l.status)}</td>
                  ${
                    isStaff()
                      ? `<td><div class="row-actions">
                          ${
                            !l.returned_at
                              ? `<button class="btn btn-secondary btn-xs" data-renew-loan="${esc(l.id)}" type="button">Renew +7d</button>
                                 <button class="btn btn-success btn-xs" data-return-loan="${esc(l.id)}" type="button">Return</button>`
                              : `<span class="cell-sub">${fmtDate(l.returned_at)}</span>`
                          }
                        </div></td>`
                      : ''
                  }
                </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`;
      }

      slot.querySelectorAll('[data-renew-loan]').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api(`/loans/${btn.dataset.renewLoan}/renew`, { method: 'PATCH', body: { extra_days: 7 } });
            showToast('Loan renewed by 7 days.', 'success');
            loadLoansTable();
          } catch (err) {
            handleError(err);
          }
        };
      });
      slot.querySelectorAll('[data-return-loan]').forEach((btn) => {
        btn.onclick = async () => {
          try {
            const out = await api(`/loans/${btn.dataset.returnLoan}/return`, { method: 'PATCH' });
            showToast(out.message, out.data.fineIssued ? 'warning' : 'success');
            loadLoansTable();
          } catch (err) {
            handleError(err);
          }
        };
      });
    } catch (err) {
      slot.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  async function openIssueLoanModal() {
    openModal('Issue Book Copy', `<div class="empty-state">Loading available copies &amp; members...</div>`);
    try {
      const [copiesRes, membersRes] = await Promise.all([
        api('/copies?status=available&limit=100'),
        api('/members?status=active&limit=100'),
      ]);
      const copies = copiesRes.data || [];
      const members = membersRes.data || [];
      $('#modal-body').innerHTML = `
        <form id="issue-loan-form" class="form-stack">
          <div class="field">
            <label>Available Copy</label>
            <select name="copy_id" required>
              ${copies.map((c) => `<option value="${esc(c.id)}">${esc(c.barcode)} — ${esc(c.book_title)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Member</label>
            <select name="member_id" required>
              ${members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} (${esc(m.membership_number)} · ${esc(roleLabel(m.role))})</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Loan Duration (days)</label><input name="loan_days" type="number" min="1" max="60" value="14" required /></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" ${!copies.length ? 'disabled' : ''}>Issue Copy</button>
          </div>
        </form>`;
      $('#m-cancel').onclick = closeModal;
      $('#issue-loan-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/loans', {
            method: 'POST',
            body: {
              copy_id: Number(fd.get('copy_id')),
              member_id: Number(fd.get('member_id')),
              loan_days: Number(fd.get('loan_days')),
            },
          });
          showToast('Book copy issued!', 'success');
          closeModal();
          loadLoansTable();
        } catch (err) {
          handleError(err);
        }
      };
    } catch (err) {
      $('#modal-body').innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  // ==================== RESERVATIONS ====================
  async function renderReservations() {
    setHeader(
      'Reservations',
      'Hold books and track expiration or fulfillment status',
      `<button class="btn btn-primary" id="btn-new-res" type="button">+ New Reservation</button>`,
    );
    $('#btn-new-res').onclick = openNewReservationModal;

    const container = $('#view-container');
    container.innerHTML = `<div class="card"><div class="table-wrap" id="res-table-slot"><div class="empty-state">Loading reservations...</div></div></div>`;

    try {
      const res = await api('/reservations?limit=50');
      const rows = res.data || [];
      if (!rows.length) {
        $('#res-table-slot').innerHTML = `<div class="empty-state">No reservations yet.</div>`;
        return;
      }
      $('#res-table-slot').innerHTML = `
        <table>
          <thead><tr><th>Book</th><th>Member</th><th>Reserved</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            ${rows
              .map(
                (r) => `<tr>
              <td><div class="cell-title">${esc(r.book_title)}</div><div class="cell-sub">${esc(r.notes || r.book_author)}</div></td>
              <td><div class="cell-title">${esc(r.member_name)}</div><div class="cell-sub">${esc(r.membership_number)}</div></td>
              <td>${fmtDate(r.reserved_at)}</td>
              <td>${fmtDate(r.expires_at)}</td>
              <td>${badge(r.status)}</td>
              <td><div class="row-actions">
                ${r.status === 'pending' && isStaff() ? `<button class="btn btn-success btn-xs" data-res-status="fulfilled" data-res-id="${esc(r.id)}" type="button">Fulfill</button>` : ''}
                ${r.status === 'pending' ? `<button class="btn btn-secondary btn-xs" data-res-status="cancelled" data-res-id="${esc(r.id)}" type="button">Cancel</button>` : ''}
                <button class="btn btn-danger btn-xs" data-del-res="${esc(r.id)}" type="button">Delete</button>
              </div></td>
            </tr>`,
              )
              .join('')}
          </tbody>
        </table>`;

      $('#res-table-slot').querySelectorAll('[data-res-status]').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api(`/reservations/${btn.dataset.resId}`, { method: 'PATCH', body: { status: btn.dataset.resStatus } });
            showToast(`Reservation marked ${btn.dataset.resStatus}.`, 'success');
            renderReservations();
          } catch (err) {
            handleError(err);
          }
        };
      });
      $('#res-table-slot').querySelectorAll('[data-del-res]').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api(`/reservations/${btn.dataset.delRes}`, { method: 'DELETE' });
            showToast('Reservation deleted.', 'success');
            renderReservations();
          } catch (err) {
            handleError(err);
          }
        };
      });
    } catch (err) {
      $('#res-table-slot').innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  async function openNewReservationModal() {
    openModal('Place Reservation', `<div class="empty-state">Loading books...</div>`);
    try {
      const booksRes = await api('/books?limit=100');
      const books = booksRes.data || [];
      $('#modal-body').innerHTML = `
        <form id="new-res-form" class="form-stack">
          <div class="field">
            <label>Book</label>
            <select name="book_id" required>
              ${books.map((b) => `<option value="${esc(b.id)}">${esc(b.title)} — ${esc(b.author)} (${esc(b.available_copies)} avail)</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Notes (optional)</label><textarea name="notes" rows="2" placeholder="Hold for lab assignment"></textarea></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Reserve Book</button>
          </div>
        </form>`;
      $('#m-cancel').onclick = closeModal;
      $('#new-res-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/reservations', {
            method: 'POST',
            body: { book_id: Number(fd.get('book_id')), notes: fd.get('notes') || undefined },
          });
          showToast('Reservation placed!', 'success');
          closeModal();
          renderReservations();
        } catch (err) {
          handleError(err);
        }
      };
    } catch (err) {
      handleError(err);
    }
  }

  // ==================== FINES ====================
  async function renderFines() {
    setHeader(
      'Fines',
      'Late return charges, payment collection, and administrator waivers',
      isStaff() ? `<button class="btn btn-primary" id="btn-new-fine" type="button">+ Issue Fine</button>` : '',
    );
    if ($('#btn-new-fine')) $('#btn-new-fine').onclick = openNewFineModal;

    const container = $('#view-container');
    container.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <select id="fine-status-filter">
            <option value="">All statuses</option>
            <option value="unpaid" ${state.fineStatusFilter === 'unpaid' ? 'selected' : ''}>Unpaid</option>
            <option value="paid" ${state.fineStatusFilter === 'paid' ? 'selected' : ''}>Paid</option>
            <option value="waived" ${state.fineStatusFilter === 'waived' ? 'selected' : ''}>Waived</option>
          </select>
          <span id="unpaid-pill" class="badge badge-red">Unpaid Total: ...</span>
        </div>
        <div class="table-wrap" id="fines-table-slot"><div class="empty-state">Loading fines...</div></div>
      </div>`;

    $('#fine-status-filter').onchange = (e) => {
      state.fineStatusFilter = e.target.value;
      loadFinesTable();
    };
    await loadFinesTable();
  }

  async function loadFinesTable() {
    const slot = $('#fines-table-slot');
    try {
      const qs = state.fineStatusFilter ? `&status=${encodeURIComponent(state.fineStatusFilter)}` : '';
      const res = await api(`/fines?limit=50${qs}`);
      const rows = res.data || [];
      $('#unpaid-pill').textContent = `Unpaid Total: ₹${Number((res.meta && res.meta.unpaidAmountTotal) || 0).toFixed(2)}`;
      if (!rows.length) {
        slot.innerHTML = `<div class="empty-state">No fines found.</div>`;
        return;
      }
      slot.innerHTML = `
        <table>
          <thead><tr><th>Member</th><th>Book &amp; Reason</th><th>Amount</th><th>Issued</th><th>Status</th>${isStaff() ? '<th>Actions</th>' : ''}</tr></thead>
          <tbody>
            ${rows
              .map(
                (f) => `<tr>
              <td><div class="cell-title">${esc(f.member_name)}</div><div class="cell-sub">${esc(f.membership_number)}</div></td>
              <td><div class="cell-title">${esc(f.book_title)}</div><div class="cell-sub">${esc(f.reason)}</div></td>
              <td><strong>₹${esc(f.amount)}</strong></td>
              <td>${fmtDate(f.issued_at)}</td>
              <td>${badge(f.status)}</td>
              ${
                isStaff()
                  ? `<td><div class="row-actions">
                      ${f.status === 'unpaid' ? `<button class="btn btn-success btn-xs" data-fine-status="paid" data-fine-id="${esc(f.id)}" type="button">Mark Paid</button>` : ''}
                      ${f.status === 'unpaid' && isAdmin() ? `<button class="btn btn-secondary btn-xs" data-fine-status="waived" data-fine-id="${esc(f.id)}" type="button">Waive</button>` : ''}
                    </div></td>`
                  : ''
              }
            </tr>`,
              )
              .join('')}
          </tbody>
        </table>`;

      slot.querySelectorAll('[data-fine-status]').forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api(`/fines/${btn.dataset.fineId}`, { method: 'PATCH', body: { status: btn.dataset.fineStatus } });
            showToast(`Fine marked ${btn.dataset.fineStatus}.`, 'success');
            loadFinesTable();
          } catch (err) {
            handleError(err);
          }
        };
      });
    } catch (err) {
      slot.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  async function openNewFineModal() {
    openModal('Issue Manual Fine', `<div class="empty-state">Loading loans...</div>`);
    try {
      const loansRes = await api('/loans?limit=100');
      const loans = loansRes.data || [];
      $('#modal-body').innerHTML = `
        <form id="new-fine-form" class="form-stack">
          <div class="field">
            <label>Loan</label>
            <select name="loan_id" required>
              ${loans.map((l) => `<option value="${esc(l.id)}">#${esc(l.id)} — ${esc(l.book_title)} (${esc(l.member_name)})</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Amount (₹)</label><input name="amount" type="number" min="1" step="0.5" required value="50" /></div>
          <div class="field"><label>Reason</label><input name="reason" required placeholder="Damaged cover / lost bookmark" /></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Create Fine</button>
          </div>
        </form>`;
      $('#m-cancel').onclick = closeModal;
      $('#new-fine-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/fines', {
            method: 'POST',
            body: { loan_id: Number(fd.get('loan_id')), amount: Number(fd.get('amount')), reason: fd.get('reason') },
          });
          showToast('Fine issued.', 'success');
          closeModal();
          loadFinesTable();
        } catch (err) {
          handleError(err);
        }
      };
    } catch (err) {
      handleError(err);
    }
  }

  // ==================== MEMBERS ====================
  async function renderMembers() {
    setHeader(
      'Members',
      'Accounts, RBAC roles, and MongoDB circulation summaries',
      isAdmin() ? `<button class="btn btn-primary" id="btn-add-member" type="button">+ Create Account</button>` : '',
    );
    if ($('#btn-add-member')) $('#btn-add-member').onclick = openCreateMemberModal;

    const container = $('#view-container');
    container.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <input type="search" id="mem-search" placeholder="Search name, email, membership #..." value="${esc(state.memberFilters.search)}" />
          <select id="mem-role">
            <option value="">All roles</option>
            <option value="admin" ${state.memberFilters.role === 'admin' ? 'selected' : ''}>Administrator</option>
            <option value="librarian" ${state.memberFilters.role === 'librarian' ? 'selected' : ''}>Librarian</option>
            <option value="member" ${state.memberFilters.role === 'member' ? 'selected' : ''}>Member</option>
            <option value="visitor" ${state.memberFilters.role === 'visitor' ? 'selected' : ''}>Visitor</option>
          </select>
          <button class="btn btn-primary" id="mem-apply" type="button">Filter</button>
        </div>
        <div class="table-wrap" id="members-table-slot"><div class="empty-state">Loading members...</div></div>
      </div>`;

    const apply = () => {
      state.memberFilters.search = $('#mem-search').value.trim();
      state.memberFilters.role = $('#mem-role').value;
      loadMembersTable();
    };
    $('#mem-apply').onclick = apply;
    $('#mem-search').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') apply();
    });
    await loadMembersTable();
  }

  async function loadMembersTable() {
    const slot = $('#members-table-slot');
    const qs = new URLSearchParams({ limit: '50' });
    if (state.memberFilters.search) qs.set('search', state.memberFilters.search);
    if (state.memberFilters.role) qs.set('role', state.memberFilters.role);
    try {
      const res = await api(`/members?${qs}`);
      const rows = res.data || [];
      if (!rows.length) {
        slot.innerHTML = `<div class="empty-state">No members found.</div>`;
        return;
      }
      slot.innerHTML = `
        <table>
          <thead><tr><th>Name &amp; Email</th><th>Membership #</th><th>Role</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead>
          <tbody>
            ${rows
              .map(
                (m) => `<tr>
              <td><div class="cell-title">${esc(m.name)}</div><div class="cell-sub">${esc(m.email)}</div></td>
              <td><code>${esc(m.membership_number)}</code></td>
              <td>${badge(m.role)}</td>
              <td>${badge(m.status)}</td>
              <td>${fmtDate(m.created_at)}</td>
              <td><div class="row-actions">
                <button class="btn btn-secondary btn-xs" data-summary-id="${esc(m.id)}" type="button">Summary</button>
                ${isAdmin() && m.id !== state.user.id ? `<button class="btn btn-danger btn-xs" data-del-mem="${esc(m.id)}" type="button">Delete</button>` : ''}
              </div></td>
            </tr>`,
              )
              .join('')}
          </tbody>
        </table>`;
      slot.querySelectorAll('[data-summary-id]').forEach((btn) => {
        btn.onclick = () => openMemberSummaryModal(btn.dataset.summaryId);
      });
      slot.querySelectorAll('[data-del-mem]').forEach((btn) => {
        btn.onclick = async () => {
          if (!confirm('Delete this member account?')) return;
          try {
            await api(`/members/${btn.dataset.delMem}`, { method: 'DELETE' });
            showToast('Member deleted.', 'success');
            loadMembersTable();
          } catch (err) {
            handleError(err);
          }
        };
      });
    } catch (err) {
      slot.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  async function openMemberSummaryModal(id) {
    openModal('Member Circulation Summary', `<div class="empty-state">Loading summary...</div>`, { wide: true });
    try {
      const res = await api(`/members/${id}/summary`);
      const { member, stats, loans, reservations, fines } = res.data;
      $('#modal-body').innerHTML = `
        <div class="summary-box" style="margin-top:0;margin-bottom:14px">
          <strong>${esc(member.name)}</strong> (${esc(member.membership_number)}) &middot; ${badge(member.role)} ${badge(member.status)}
          <div class="cell-sub" style="margin-top:6px">
            Active loans: <strong>${esc(stats.activeLoans)}</strong> &middot;
            Total loans: <strong>${esc(stats.totalLoans)}</strong> &middot;
            Pending holds: <strong>${esc(stats.pendingReservations)}</strong> &middot;
            Unpaid fines: <strong style="color:var(--danger)">₹${esc(stats.unpaidFineTotal)}</strong>
          </div>
        </div>
        <h4 style="margin:12px 0 6px">Loans (${loans.length})</h4>
        <div class="table-wrap">${loans.length ? `<table><thead><tr><th>Book</th><th>Copy</th><th>Due</th><th>Status</th></tr></thead><tbody>${loans.map((l) => `<tr><td>${esc(l.book_title)}</td><td><code>${esc(l.copy_barcode)}</code></td><td>${fmtDate(l.due_date)}</td><td>${badge(l.status)}</td></tr>`).join('')}</tbody></table>` : '<div class="cell-sub">None</div>'}</div>
        <h4 style="margin:14px 0 6px">Reservations (${reservations.length})</h4>
        <div class="table-wrap">${reservations.length ? `<table><thead><tr><th>Book</th><th>Expires</th><th>Status</th></tr></thead><tbody>${reservations.map((r) => `<tr><td>${esc(r.book_title)}</td><td>${fmtDate(r.expires_at)}</td><td>${badge(r.status)}</td></tr>`).join('')}</tbody></table>` : '<div class="cell-sub">None</div>'}</div>
        <h4 style="margin:14px 0 6px">Fines (${fines.length})</h4>
        <div class="table-wrap">${fines.length ? `<table><thead><tr><th>Book</th><th>Reason</th><th>Amount</th><th>Status</th></tr></thead><tbody>${fines.map((f) => `<tr><td>${esc(f.book_title)}</td><td>${esc(f.reason)}</td><td>₹${esc(f.amount)}</td><td>${badge(f.status)}</td></tr>`).join('')}</tbody></table>` : '<div class="cell-sub">None</div>'}</div>
      `;
    } catch (err) {
      $('#modal-body').innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  function openCreateMemberModal() {
    openModal(
      'Create Account',
      `
      <form id="create-mem-form" class="form-grid">
        <div class="field"><label>Full Name</label><input name="name" required /></div>
        <div class="field"><label>Role</label><select name="role"><option value="member">member</option><option value="visitor">visitor</option><option value="librarian">librarian</option><option value="admin">Administrator</option></select></div>
        <div class="field full"><label>Email</label><input name="email" type="email" required /></div>
        <div class="field"><label>Password</label><input name="password" type="password" required minlength="8" /></div>
        <div class="field"><label>Phone</label><input name="phone" /></div>
        <div class="field full modal-footer">
          <button type="button" class="btn btn-secondary" id="m-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Account</button>
        </div>
      </form>`,
    );
    $('#m-cancel').onclick = closeModal;
    $('#create-mem-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      if (!body.phone) delete body.phone;
      try {
        await api('/members', { method: 'POST', body });
        showToast('Account created!', 'success');
        closeModal();
        loadMembersTable();
      } catch (err) {
        handleError(err);
      }
    };
  }

  // ==================== REPORTS & EXPORTS ====================
  async function renderReports() {
    setHeader(
      'Reports & Exports',
      'Generate daily overdue CSV reports and browse exported files on disk',
      `<button class="btn btn-primary" id="btn-gen-overdue" type="button">Generate Daily Overdue CSV</button>`,
    );
    $('#btn-gen-overdue').onclick = async () => {
      try {
        const res = await api('/reports/overdue-export', { method: 'POST' });
        showToast(`Exported ${res.data.fileName} (${res.data.overdueCount} row(s))`, 'success');
        renderReports();
      } catch (err) {
        handleError(err);
      }
    };

    const container = $('#view-container');
    container.innerHTML = `<div class="empty-state">Loading reports...</div>`;
    try {
      const [repRes, filesRes] = await Promise.all([api('/reports/circulation'), api('/reports/exports')]);
      const files = filesRes.data || [];
      const s = repRes.data.summary;

      container.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">Titles / Copies</div><div class="kpi-value">${esc(s.total_titles)} / ${esc(s.total_copies)}</div></div>
          <div class="kpi-card accent-success"><div class="kpi-label">Available</div><div class="kpi-value">${esc(s.available_copies)}</div></div>
          <div class="kpi-card accent-danger"><div class="kpi-label">Overdue Loans</div><div class="kpi-value">${esc(s.overdue_loans)}</div></div>
          <div class="kpi-card accent-danger"><div class="kpi-label">Unpaid Fines</div><div class="kpi-value">₹${esc(s.unpaid_fines_total)}</div></div>
        </div>
        <div class="card">
          <div class="card-header">
            <h3>Generated CSV Files (<code>exports/</code>)</h3>
            <button class="btn btn-secondary btn-xs" id="btn-dl-overdue-live" type="button">Stream Latest Overdue CSV</button>
          </div>
          <div class="table-wrap">
            ${
              files.length
                ? `<table><thead><tr><th>File Name</th><th>Size</th><th>Modified</th></tr></thead><tbody>
                    ${files.map((f) => `<tr><td><code>${esc(f.fileName)}</code></td><td>${esc(f.sizeBytes)} bytes</td><td>${fmtDate(f.modifiedAt)}</td></tr>`).join('')}
                   </tbody></table>`
                : `<div class="empty-state">No CSV exports generated yet. Click "Generate Daily Overdue CSV" above.</div>`
            }
          </div>
        </div>
      `;
      $('#btn-dl-overdue-live').onclick = async () => {
        try {
          triggerDownload(await api('/loans/export/overdue/stream', { expectBlob: true }));
        } catch (err) {
          handleError(err);
        }
      };
    } catch (err) {
      container.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      handleError(err);
    }
  }

  // ==================== EVENT WIRING ====================
  $('#tab-login').onclick = () => {
    $('#tab-login').classList.add('active');
    $('#tab-register').classList.remove('active');
    $('#login-form').classList.remove('hidden');
    $('#register-form').classList.add('hidden');
  };
  $('#tab-register').onclick = () => {
    $('#tab-register').classList.add('active');
    $('#tab-login').classList.remove('active');
    $('#register-form').classList.remove('hidden');
    $('#login-form').classList.add('hidden');
  };

  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api('/auth/login', {
        method: 'POST',
        body: { email: $('#login-email').value.trim(), password: $('#login-password').value },
      });
      saveTokens(res.data.accessToken, res.data.refreshToken);
      state.user = res.data.member;
      showToast(`Signed in as ${state.user.name} (${roleLabel(state.user.role)})`, 'success');
      syncUserUI();
      navigate(isVisitor() ? 'books' : 'dashboard');
    } catch (err) {
      handleError(err);
    }
  };

  $('#register-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const body = {
        name: $('#reg-name').value.trim(),
        email: $('#reg-email').value.trim(),
        password: $('#reg-password').value,
        role: $('#reg-role').value,
      };
      const phone = $('#reg-phone').value.trim();
      if (phone) body.phone = phone;
      const res = await api('/auth/register', { method: 'POST', body });
      saveTokens(res.data.accessToken, res.data.refreshToken);
      state.user = res.data.member;
      showToast('Account created & signed in!', 'success');
      syncUserUI();
      navigate(isVisitor() ? 'books' : 'dashboard');
    } catch (err) {
      handleError(err);
    }
  };

  $('#btn-logout').onclick = () => {
    saveTokens('', '');
    state.user = null;
    syncUserUI();
    showToast('Signed out.', 'info');
  };

  $('#btn-refresh-token').onclick = async () => {
    if (!state.refreshToken) {
      showToast('No refresh token available. Log in again.', 'warning');
      return;
    }
    try {
      const res = await api('/auth/refresh', { method: 'POST', body: { refreshToken: state.refreshToken } });
      saveTokens(res.data.accessToken, res.data.refreshToken);
      showToast(`JWT refreshed (expires in ${res.data.expiresIn})`, 'success');
    } catch (err) {
      handleError(err);
    }
  };

  $$('.nav-item').forEach((btn) => {
    btn.onclick = () => navigate(btn.dataset.view);
  });

  $('#modal-close').onclick = closeModal;
  $('#modal-backdrop').onclick = (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  };

  bootstrapAuth();
})();
