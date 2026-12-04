/* =========================================================
   Padanam web — Telegram monitor client
   Reads the admin-only monitor API and keeps the last list,
   overview, activity feed and open batch in memory.
   ========================================================= */
(function () {
  'use strict';

  var A = window.Padanam;
  if (!A || !A.auth) return;

  var ENDPOINT = './api/telegram-monitor';
  var BATCH_ID = /^b_[a-z0-9]{6,40}$/;
  var DEFAULT_FILTERS = { status: 'all', mode: 'all', days: '30', q: '' };
  var state = {
    checked: false,
    loading: false,
    error: '',
    overview: null,
    list: null,
    events: null,
    filters: {
      status: DEFAULT_FILTERS.status,
      mode: DEFAULT_FILTERS.mode,
      days: DEFAULT_FILTERS.days,
      q: DEFAULT_FILTERS.q
    },
    page: 1,
    detail: {
      id: '',
      checked: false,
      loading: false,
      error: '',
      data: null
    },
    busy: ''
  };
  var inflight = null;
  var detailInflight = null;

  function allowed() {
    return !!(A.auth && A.auth.isAdmin());
  }

  function accommodated() {
    return !!(A.auth && A.auth.isAccount());
  }

  function filtersCopy() {
    return {
      status: state.filters.status,
      mode: state.filters.mode,
      days: state.filters.days,
      q: state.filters.q
    };
  }

  function info() {
    return {
      checked: state.checked,
      loading: state.loading,
      error: state.error,
      overview: state.overview,
      list: state.list,
      events: state.events,
      filters: filtersCopy(),
      page: state.page,
      busy: state.busy
    };
  }

  function detailInfo(id) {
    if (state.detail.id !== id) {
      return { checked: false, loading: false, error: '', data: null };
    }
    return {
      checked: state.detail.checked,
      loading: state.detail.loading,
      error: state.detail.error,
      data: state.detail.data
    };
  }

  function setFilters(patch) {
    if (!patch || typeof patch !== 'object') return filtersCopy();
    if (patch.status !== undefined) state.filters.status = String(patch.status || 'all');
    if (patch.mode !== undefined) state.filters.mode = String(patch.mode || 'all');
    if (patch.days !== undefined) state.filters.days = String(patch.days || '30');
    if (patch.q !== undefined) state.filters.q = String(patch.q || '').slice(0, 80);
    state.page = 1;
    state.checked = false;
    return filtersCopy();
  }

  function setPage(page) {
    var value = parseInt(page, 10);
    state.page = Number.isFinite(value) && value > 0 ? value : 1;
    state.checked = false;
    return state.page;
  }

  function resetFilters() {
    state.filters = {
      status: DEFAULT_FILTERS.status,
      mode: DEFAULT_FILTERS.mode,
      days: DEFAULT_FILTERS.days,
      q: DEFAULT_FILTERS.q
    };
    state.page = 1;
    state.checked = false;
    return filtersCopy();
  }

  function request(payload) {
    return A.auth.api(ENDPOINT, payload).then(function (data) {
      if (!data || data.ok === false) {
        throw new Error(data && data.error ? data.error : 'The monitor returned an unexpected response.');
      }
      return data;
    });
  }

  function recordError(err) {
    state.error = err && err.message ? err.message : 'Could not load the Telegram monitor.';
  }

  function load(force) {
    if (!allowed()) return Promise.reject(new Error('Admin access is required.'));
    if (!accommodated()) {
      state.checked = true;
      state.error = 'Sign in with the hosted administrator account to open the Telegram monitor.';
      return Promise.resolve(info());
    }
    if (state.loading && inflight) return inflight;
    if (state.checked && !force) return Promise.resolve(info());

    state.loading = true;
    state.error = '';

    var overviewJob = request({ action: 'overview' }).then(function (data) {
      state.overview = data.overview || null;
    }).catch(recordError);

    var listBody = {
      action: 'batches',
      status: state.filters.status,
      mode: state.filters.mode,
      days: state.filters.days,
      q: state.filters.q,
      page: state.page
    };
    var listJob = request(listBody).then(function (data) {
      state.list = {
        batches: Array.isArray(data.batches) ? data.batches : [],
        total: Number(data.total) || 0,
        page: Number(data.page) || 1,
        pageSize: Number(data.pageSize) || 20,
        pages: Number(data.pages) || 1,
        filters: data.filters || {}
      };
    }).catch(recordError);

    var eventsJob = request({
      action: 'events',
      page: 1,
      pageSize: 12,
      days: 0
    }).then(function (data) {
      state.events = Array.isArray(data.events) ? data.events : [];
    }).catch(recordError);

    inflight = Promise.all([overviewJob, listJob, eventsJob]).then(function () {
      state.checked = true;
      return info();
    }).finally(function () {
      state.loading = false;
      inflight = null;
    });

    return inflight;
  }

  function loadDetail(id, force) {
    var batchId = String(id || '').trim();
    if (!allowed()) return Promise.reject(new Error('Admin access is required.'));
    if (!BATCH_ID.test(batchId)) {
      state.detail = {
        id: batchId,
        checked: true,
        loading: false,
        error: 'That batch ID is not valid.',
        data: null
      };
      return Promise.reject(new Error('That batch ID is not valid.'));
    }
    if (!accommodated()) {
      state.detail = {
        id: batchId,
        checked: true,
        loading: false,
        error: 'Sign in with the hosted administrator account to open the Telegram monitor.',
        data: null
      };
      return Promise.reject(new Error(state.detail.error));
    }
    if (state.detail.id === batchId) {
      if (state.detail.loading && detailInflight) return detailInflight;
      if (state.detail.checked && state.detail.data && !force) {
        return Promise.resolve(detailInfo(batchId));
      }
    }

    state.detail = {
      id: batchId,
      checked: false,
      loading: true,
      error: '',
      data: null
    };

    detailInflight = request({ action: 'batch', batchId: batchId }).then(function (data) {
      state.detail = {
        id: batchId,
        checked: true,
        loading: false,
        error: '',
        data: {
          batch: data.batch || null,
          photos: Array.isArray(data.photos) ? data.photos : [],
          events: Array.isArray(data.events) ? data.events : []
        }
      };
      return detailInfo(batchId);
    }).catch(function (err) {
      state.detail = {
        id: batchId,
        checked: true,
        loading: false,
        error: err && err.message ? err.message : 'Could not load that batch.',
        data: null
      };
      throw err;
    }).finally(function () {
      state.detail.loading = false;
      detailInflight = null;
    });

    return detailInflight;
  }

  function refresh(id) {
    var batchId = String(id || '').trim();
    var jobs = [load(true)];
    if (batchId) jobs.push(loadDetail(batchId, true));
    return Promise.all(jobs);
  }

  function act(action, id) {
    if (!allowed()) return Promise.reject(new Error('Admin access is required.'));
    if (!BATCH_ID.test(String(id || ''))) {
      return Promise.reject(new Error('Choose a valid batch.'));
    }

    state.busy = action + ':' + id;
    return request({ action: action, batchId: id }).then(function (data) {
      state.checked = false;
      if (state.detail.id === id) state.detail.checked = false;
      return data;
    }).finally(function () {
      state.busy = '';
    });
  }

  function retry(id) {
    return act('retry', id);
  }

  function undo(id) {
    return act('undo', id);
  }

  function cancel(id) {
    return act('cancel', id);
  }

  A.bot = {
    allowed: allowed,
    info: info,
    detail: detailInfo,
    setFilters: setFilters,
    setPage: setPage,
    resetFilters: resetFilters,
    load: load,
    loadDetail: loadDetail,
    refresh: refresh,
    retry: retry,
    undo: undo,
    cancel: cancel
  };
})();
