/* =========================================================
   Padanam web — router, actions, forms and app lifecycle
   ========================================================= */
(function () {
  'use strict';

  var A = window.Padanam;
  var views = A && A.views;
  if (!A || !views) return;

  var viewEl = null;
  var current = null;
  var clock = null;
  var searchTimer = null;
  var examFinishing = false;

  /* ── Routes ──────────────────────────────────────────── */
  function decode(value) {
    try {
      return decodeURIComponent(value);
    } catch (err) {
      return value;
    }
  }

  function parseQuery(search) {
    var out = {};
    String(search || '').split('&').forEach(function (pair) {
      if (!pair) return;
      var eq = pair.indexOf('=');
      var key = eq < 0 ? pair : pair.slice(0, eq);
      var value = eq < 0 ? '' : pair.slice(eq + 1);
      out[decode(key.replace(/\+/g, ' '))] = decode(value.replace(/\+/g, ' '));
    });
    return out;
  }

  function parseRoute() {
    var raw = window.location.hash ? window.location.hash.replace(/^#/, '') : '';
    if (!raw) return { name: 'home', params: {}, query: {} };

    var q = raw.indexOf('?');
    var search = '';
    if (q >= 0) {
      search = raw.slice(q + 1);
      raw = raw.slice(0, q);
    }

    var parts = raw.replace(/\/+$/, '').split('/').filter(Boolean).map(decode);
    var query = parseQuery(search);
    var params = {};

    if (!parts.length || parts[0] === 'home') return { name: 'home', params: params, query: query };
    if (parts.length === 1 && parts[0] === 'library') return { name: 'library', params: params, query: query };
    if (parts.length === 1 && parts[0] === 'scan') return { name: 'scan', params: params, query: query };
    if (parts.length === 1 && parts[0] === 'progress') return { name: 'progress', params: params, query: query };
    if (parts.length === 1 && parts[0] === 'profile') return { name: 'profile', params: params, query: query };
    if (parts.length === 1 && parts[0] === 'settings') return { name: 'settings', params: params, query: query };
    if (parts.length === 1 && parts[0] === 'admin') return { name: 'admin', params: params, query: query };
    if (parts.length === 1 && parts[0] === 'bot') return { name: 'bot', params: params, query: query };
    if (parts[0] === 'bot' && parts[1]) {
      params.id = parts[1];
      return { name: 'botBatch', params: params, query: query };
    }
    if (parts.length === 1 && (parts[0] === 'login' || parts[0] === 'setup')) {
      return { name: parts[0], params: params, query: query };
    }

    if (parts[0] === 'decks') {
      if (parts.length === 1) return { name: 'decks', params: params, query: query };
      if (parts[1] === 'topic' && parts[2]) {
        params.topic = parts[2];
        return { name: 'deckTopic', params: params, query: query };
      }
      if (parts[1] === 'study' && parts[2]) {
        params.topic = parts[2];
        if (parts[3]) params.subtopic = parts[3];
        return { name: 'deckSession', params: params, query: query };
      }
    }

    if (parts[0] === 'set' && parts[1]) {
      params.id = parts[1];
      return { name: 'set', params: params, query: query };
    }
    if (parts[0] === 'exam' && parts[1] === 'setup' && parts[2]) {
      params.id = parts[2];
      return { name: 'setup', params: params, query: query };
    }
    if (parts[0] === 'exam' && parts[1] === 'run') {
      return { name: 'exam', params: params, query: query };
    }
    if (parts[0] === 'result' && parts[1]) {
      params.id = parts[1];
      return { name: 'result', params: params, query: query };
    }

    return { name: 'notFound', params: params, query: query };
  }

  function isAdmin() {
    return !!(A.auth && A.auth.isAdmin());
  }

  function adminOnlyView() {
    return {
      name: 'notFound',
      nav: 'library',
      html: views.notFound('This page is for the administrator. Scanning, library changes and account management are handled from the admin console.'),
      title: 'Admins only — Padanam'
    };
  }

  function routeView(route) {
    switch (route.name) {
      case 'home':
        return {
          name: 'home',
          nav: 'home',
          html: views.home(),
          title: 'Padanam — PSC practice, in your browser'
        };
      case 'library':
        return {
          name: 'library',
          nav: 'library',
          html: views.library(),
          title: 'Library — Padanam'
        };
      case 'decks':
        return {
          name: 'decks',
          nav: 'decks',
          html: views.deckLibrary(),
          title: 'Deck library — Padanam'
        };
      case 'deckTopic':
        return {
          name: 'deckTopic',
          nav: 'decks',
          html: views.deckTopic(route.params.topic),
          title: (route.params.topic || 'Deck') + ' — Padanam'
        };
      case 'deckSession':
        return {
          name: 'deckSession',
          nav: 'decks',
          html: views.deckStudy(route.params.topic, route.params.subtopic),
          title: 'Swipe deck — Padanam'
        };
      case 'set':
        return {
          name: 'set',
          nav: 'library',
          html: views.setDetail(route.params.id),
          title: (A.getSet(route.params.id) ? A.getSet(route.params.id).title : 'Set') + ' — Padanam'
        };
      case 'scan':
        return isAdmin()
          ? {
              name: 'scan',
              nav: 'scan',
              html: views.scan(route.query.mode === 'deck' ? 'deck' : 'set'),
              title: route.query.mode === 'deck' ? 'Scan deck cards — Padanam' : 'Scan a paper — Padanam'
            }
          : adminOnlyView();
      case 'setup':
        return {
          name: 'setup',
          nav: 'library',
          html: views.examSetup(route.params.id, route.query.mode),
          title: 'Exam setup — Padanam'
        };
      case 'exam':
        return {
          name: 'exam',
          nav: '',
          html: views.examRun(),
          title: 'Test in progress — Padanam'
        };
      case 'result':
        return {
          name: 'result',
          nav: 'progress',
          html: views.result(route.params.id),
          title: 'Result — Padanam'
        };
      case 'progress':
        return {
          name: 'progress',
          nav: 'progress',
          html: views.progress(),
          title: 'Progress — Padanam'
        };
      case 'profile':
        return {
          name: 'profile',
          nav: 'profile',
          html: views.profile(),
          title: 'Profile — Padanam'
        };
      case 'settings':
        return {
          name: 'settings',
          nav: 'settings',
          html: views.settings(),
          title: 'Settings — Padanam'
        };
      case 'admin':
        return isAdmin()
          ? {
              name: 'admin',
              nav: 'admin',
              html: views.admin(),
              title: 'Admin console — Padanam'
            }
          : adminOnlyView();
      case 'bot':
        return isAdmin()
          ? {
              name: 'bot',
              nav: 'bot',
              html: views.bot(),
              title: 'Telegram monitor — Padanam'
            }
          : adminOnlyView();
      case 'botBatch': {
        var botDetail = A.bot ? A.bot.detail(route.params.id) : null;
        var botTitle = botDetail && botDetail.data && botDetail.data.batch
          ? botDetail.data.batch.title
          : 'Telegram batch';
        return isAdmin()
          ? {
              name: 'botBatch',
              nav: 'bot',
              html: views.botBatch(route.params.id),
              title: botTitle + ' — Padanam'
            }
          : adminOnlyView();
      }
      case 'login':
        return {
          name: 'home',
          nav: 'home',
          html: views.home(),
          title: 'Padanam — PSC practice, in your browser'
        };
      default:
        return {
          name: 'notFound',
          nav: '',
          html: views.notFound('That page does not exist. Check the address, or head back to your library.'),
          title: 'Not found — Padanam'
        };
    }
  }

  /* ── Shell ───────────────────────────────────────────── */
  function setBound(name, value) {
    document.querySelectorAll('[data-bind="' + name + '"]').forEach(function (el) {
      el.textContent = value;
    });
  }

  function syncShell(view) {
    var active = view.nav || '';
    document.querySelectorAll('[data-nav]').forEach(function (link) {
      var on = link.getAttribute('data-nav') === active;
      link.classList.toggle('is-active', on);
      if (on) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    var goal = A.goal();
    setBound('goal-done', goal.done);
    setBound('goal-total', goal.total);
    setBound('goal-note', goal.note);
    document.querySelectorAll('[data-bind="goal-bar"]').forEach(function (el) {
      el.style.width = goal.pct + '%';
    });

    var account = A.auth ? A.auth.user() : null;
    var name = String(A.state.profile.name || '').trim();
    if (!name && account) name = String(account.displayName || account.username || '').trim();
    setBound('avatar', A.initials(name));
    setBound('user-name', name || 'Set up profile');
    setBound('user-role', account
      ? (account.role === 'admin' ? 'Administrator' : 'Learner')
      : 'Local mode');

    document.querySelectorAll('[data-admin-only]').forEach(function (el) {
      el.hidden = !isAdmin();
    });
  }

  function authGateView() {
    if (!A.auth) return null;
    if (A.auth.mode() === 'setup') {
      return { name: 'setup', title: 'Setup — Padanam', html: views.setup() };
    }
    if (A.auth.requiresLogin()) {
      return { name: 'login', title: 'Sign in — Padanam', html: views.login() };
    }
    return null;
  }

  function ensureAdminData() {
    if (!A.admin) return;
    if (!A.auth || !A.auth.isAccount()) return;
    var info = A.admin.info();
    if (info.checked || info.loading) return;
    A.admin.load().then(function () {
      if (current && current.name === 'admin') render({ preserveScroll: true });
    }).catch(function () {
      if (current && current.name === 'admin') render({ preserveScroll: true });
    });
  }

  function ensureBotData(route) {
    if (!A.bot || !A.auth || !A.auth.isAccount() || !isAdmin()) return;
    if (route.name === 'bot') {
      var info = A.bot.info();
      if (info.checked || info.loading) return;
      var done = function () {
        if (current && current.name === 'bot') render({ preserveScroll: true });
      };
      A.bot.load().then(done).catch(done);
      return;
    }
    if (route.name === 'botBatch') {
      var detail = A.bot.detail(route.params.id);
      if (detail.checked || detail.loading) return;
      var rendered = function () {
        if (current && current.name === 'botBatch' && current.params.id === route.params.id) {
          render({ preserveScroll: true });
        }
      };
      A.bot.loadDetail(route.params.id).then(rendered).catch(rendered);
    }
  }

  function render(opts) {
    opts = opts || {};
    if (!viewEl) viewEl = document.getElementById('view');
    if (!viewEl) return;

    var route = parseRoute();
    var scroll = window.scrollY || window.pageYOffset || 0;
    var gate = authGateView();
    var view;

    if (gate) {
      view = { name: gate.name, nav: '', html: gate.html, title: gate.title };
    } else {
      if (route.name === 'admin' && isAdmin()) ensureAdminData();
      if ((route.name === 'bot' || route.name === 'botBatch') && isAdmin()) ensureBotData(route);
      try {
        view = routeView(route);
      } catch (err) {
        console.error('Padanam view error', err);
        view = {
          name: 'notFound',
          nav: '',
          html: views.notFound('Something went wrong while opening this page. Go back home and try again.'),
          title: 'Something went wrong — Padanam'
        };
      }
    }

    current = route;
    current.view = view;
    if (A.deck && typeof A.deck.loadRemote === 'function' &&
        (view.name === 'home' || view.name === 'decks' ||
          view.name === 'deckTopic' || view.name === 'deckSession')) {
      A.deck.loadRemote();
    }
    viewEl.innerHTML = view.html;

    var focusedExam = view.name === 'exam' && !!A.state.activeExam;
    document.body.classList.toggle('is-exam', focusedExam);
    document.body.classList.toggle('is-deck', view.name === 'deckSession');
    document.body.classList.toggle('is-auth', view.name === 'login' || view.name === 'setup');
    document.body.classList.toggle('is-admin', isAdmin());
    if (view.name !== 'exam') examFinishing = false;
    syncShell(view);
    document.title = view.title;

    try {
      views.mount(view.name);
    } catch (err) {
      console.error('Padanam mount error', err);
    }

    if (view.name === 'admin' && isAdmin() && A.gemini) {
      var proxy = A.gemini.proxy();
      if (A.state.settings.provider === 'pages' && !proxy.checked && !proxy.checking) {
        A.gemini.refreshProxy(true).then(function () {
          var form = document.getElementById('settingsForm');
          if (!form) return;
          updateProxyPanel(form);
          var status = document.getElementById('settingsProviderStatus');
          if (status) status.textContent = settingsStatusText(form, 'pages');
        });
      }
    }

    if (opts.preserveScroll) window.scrollTo(0, scroll);
    else window.scrollTo(0, 0);

    if (opts.routeChange) {
      try {
        viewEl.focus({ preventScroll: true });
      } catch (err) {
        viewEl.focus();
      }
      A.live(view.title.replace(/ — Padanam$/, ''));
    }

    updateClock();
  }

  function refreshLibraryUI() {
    var host = document.getElementById('libraryResults');
    if (!host) {
      render({ preserveScroll: true });
      return;
    }
    var search = document.querySelector('[data-library-search]');
    if (search) A.ui.library.q = search.value;
    host.innerHTML = views.libraryResults();
    document.querySelectorAll('.filter-chip[data-action="library-source"]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-value') === A.ui.library.source);
    });
  }

  /* ── Clock ───────────────────────────────────────────── */
  function updateClock() {
    if (!current || current.name !== 'exam') return;
    var exam = A.state.activeExam;
    if (!exam) return;

    var valueEl = document.getElementById('examTimerValue');
    var labelEl = document.getElementById('examTimerLabel');
    var box = document.getElementById('examTimer');
    if (!valueEl) return;

    if (exam.timeLimitSec) {
      var remaining = A.examRemaining(exam);
      valueEl.textContent = A.fmtDuration(remaining);
      if (labelEl) labelEl.textContent = remaining > 0 ? 'Time left' : 'Time up';
      if (box) box.classList.toggle('is-urgent', remaining <= 60);
      if (remaining <= 0 && !examFinishing) {
        finishExam(true);
      }
    } else {
      valueEl.textContent = A.fmtDuration(A.examElapsed(exam));
      if (labelEl) labelEl.textContent = 'Elapsed';
      if (box) box.classList.remove('is-urgent');
    }
  }

  function finishExam(auto) {
    if (examFinishing) return;
    var exam = A.state.activeExam;
    if (!exam || !exam.questions || !exam.questions.length) return;

    examFinishing = true;
    var attempt = A.buildAttempt(exam);
    A.state.activeExam = null;
    A.addAttempt(attempt);

    A.go('#/result/' + attempt.id);
    A.toast({
      title: auto ? 'Time is up' : 'Test submitted',
      message: auto
        ? 'Your answers were submitted automatically and saved to this browser.'
        : 'Your result is ready. Take a moment to review the answers.',
      kind: auto ? 'info' : 'success'
    });
  }

  /* ── Helpers for action handlers ─────────────────────── */
  function examOrNull() {
    return A.state.activeExam || null;
  }

  function refreshExam() {
    render({ preserveScroll: true });
  }

  function gotoExam(index) {
    var exam = examOrNull();
    if (!exam) return;
    var next = A.clamp(parseInt(index, 10) || 0, 0, exam.questions.length - 1);
    if (next === exam.current) return;
    exam.current = next;
    A.save();
    render({ preserveScroll: false });
  }

  function stepExam(delta) {
    var exam = examOrNull();
    if (!exam) return;
    var next = A.clamp(exam.current + delta, 0, exam.questions.length - 1);
    if (next === exam.current) return;
    exam.current = next;
    A.save();
    render({ preserveScroll: false });
  }

  function chooseExamOption(index) {
    var exam = examOrNull();
    if (!exam) return;
    var question = exam.questions[exam.current];
    var choice = parseInt(index, 10);
    if (!question || isNaN(choice) || choice < 0 || choice >= question.en.options.length) return;
    exam.responses[exam.current] = choice;
    A.save();
    refreshExam();
  }

  function toggleExamFlag() {
    var exam = examOrNull();
    if (!exam) return;
    exam.flags[exam.current] = !exam.flags[exam.current];
    A.save();
    refreshExam();
  }

  function clearExamAnswer() {
    var exam = examOrNull();
    if (!exam) return;
    exam.responses[exam.current] = null;
    A.save();
    refreshExam();
  }

  function setExamLanguage(lang) {
    var exam = examOrNull();
    if (!exam || (lang !== 'en' && lang !== 'ml')) return;
    exam.lang = lang;
    A.save();
    refreshExam();
  }

  function submitExam() {
    var exam = examOrNull();
    if (!exam) return;
    var answered = exam.responses.filter(A.isAnswered).length;
    var unanswered = exam.questions.length - answered;

    if (!unanswered) {
      finishExam(false);
      return;
    }

    A.confirm({
      title: 'Submit with ' + A.plural(unanswered, 'unanswered question') + '?',
      message: 'Unanswered questions will be marked as skipped. You cannot change your answers after submitting.',
      confirmText: 'Submit test',
      cancelText: 'Keep working'
    }).then(function (ok) {
      if (ok) finishExam(false);
    });
  }

  function noteBox(kind, iconName, html) {
    return '<div class="inline-note' + (kind ? ' inline-note--' + kind : '') + '">' +
      A.icon(iconName) + '<div>' + html + '</div></div>';
  }

  function setSyncResult(html) {
    var out = document.getElementById('syncTestResult');
    if (out) out.innerHTML = html;
  }

  function cloudToken() {
    return A.sync ? A.sync.config().token : '';
  }

  function syncErrorText(err) {
    return A.esc(err && err.message ? err.message : 'Cloud sync failed. Try again.');
  }

  function noteCloudFallback() {
    if (!A.sync) return;
    A.state.meta.syncEpochMs = Math.max(Number(A.state.meta.syncEpochMs) || 0, Date.now());
    A.save();
    A.sync.schedule();
  }

  /* ── Actions ─────────────────────────────────────────── */
  var actions = {};

  function requireAdmin() {
    if (isAdmin()) return true;
    A.toast({
      title: 'Admin only',
      message: 'The administrator manages accounts, scanning and library content.',
      kind: 'error'
    });
    return false;
  }

  function allSubTopics(extra) {
    var values = [];
    A.state.sets.forEach(function (set) {
      var value = A.subTopicFor(set);
      if (value && values.indexOf(value) < 0) values.push(value);
    });
    if (extra && values.indexOf(extra) < 0) values.push(extra);
    return values;
  }

  function suggestTopics(btn, payload) {
    var settings = A.state.settings;
    var original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Thinking…';

    return A.gemini.classify({
      provider: settings.provider,
      apiKey: settings.apiKey,
      model: settings.model,
      baseUrl: settings.openaiUrl,
      openaiKey: settings.openaiKey,
      openaiModel: settings.openaiModel,
      title: payload.title,
      subject: payload.subject,
      subTopic: payload.subTopic,
      subTopics: allSubTopics(payload.subTopic),
      samples: payload.samples || []
    }).then(function (suggestion) {
      A.toast({
        title: 'Topic suggested',
        message: suggestion.mainTopic + ' · ' + suggestion.subTopic + '. Review it before saving.',
        kind: 'success'
      });
      return suggestion;
    }).catch(function (err) {
      var fallback = {
        mainTopic: A.inferMainTopic(payload.title, payload.subject),
        subTopic: payload.subTopic || payload.title || 'General'
      };
      A.toast({
        title: 'AI suggestion unavailable',
        message: (err && err.message ? err.message : 'The AI could not answer.') + ' Filled a local guess instead.',
        kind: 'info'
      });
      return fallback;
    }).then(function (suggestion) {
      btn.disabled = false;
      btn.innerHTML = original;
      return suggestion;
    });
  }

  actions['set-suggest-topic'] = function (btn) {
    if (!requireAdmin()) return;
    var form = btn.closest('form[data-form="set"]');
    if (!form) return;

    var setId = trim(field(form, 'setId'));
    var set = setId ? A.getSet(setId) : null;
    return suggestTopics(btn, {
      title: trim(field(form, 'title')),
      subject: trim(field(form, 'subject')) || 'General Knowledge',
      subTopic: trim(field(form, 'subTopic')),
      samples: set ? set.questions.slice(0, 8).map(function (q) { return q.en.stem; }) : []
    }).then(function (suggestion) {
      if (!form.isConnected) return;
      form.elements.mainTopic.value = suggestion.mainTopic;
      form.elements.subTopic.value = suggestion.subTopic;
    });
  };

  actions['scan-suggest-topic'] = function (btn) {
    if (!requireAdmin()) return;
    var info = views.scanTopicInfo();
    return suggestTopics(btn, info).then(function (suggestion) {
      views.applyScanTopics(suggestion.mainTopic, suggestion.subTopic);
      var topic = document.getElementById('scanMainTopic');
      var subTopic = document.getElementById('scanSubTopic');
      if (topic) topic.value = suggestion.mainTopic;
      if (subTopic) subTopic.value = suggestion.subTopic;
      views.updateScanRunner();
    });
  };

  actions['open-set-form'] = function (btn) {
    if (!requireAdmin()) return;
    views.openSetForm(btn.getAttribute('data-set') || null);
  };

  actions['add-question'] = function (btn) {
    if (!requireAdmin()) return;
    var setId = btn.getAttribute('data-set');
    if (!setId) return;
    views.openQuestionForm(setId, null);
  };

  actions['edit-question'] = function (btn) {
    if (!requireAdmin()) return;
    var setId = btn.getAttribute('data-set');
    var qid = btn.getAttribute('data-q');
    if (!setId || !qid) return;
    views.openQuestionForm(setId, qid);
  };

  actions['restore-demos'] = function () {
    if (!requireAdmin()) return;
    var before = A.state.sets.length;
    A.restoreDemos(true);
    var added = A.state.sets.length - before;
    A.refresh();
    A.toast({
      title: added ? added + ' demo ' + (added === 1 ? 'set' : 'sets') + ' restored' : 'Demo sets are already in your library',
      message: added ? 'Bilingual questions are ready to practise.' : 'Nothing needed restoring.',
      kind: 'info'
    });
  };

  actions['set-theme'] = function (btn) {
    if (!A.theme) return;
    var value = btn.getAttribute('data-value') || 'system';
    A.theme.set(value, true);
    var group = btn.closest('.theme-switch');
    if (!group) return;
    group.querySelectorAll('[data-action="set-theme"]').forEach(function (option) {
      var on = option === btn;
      option.classList.toggle('is-active', on);
      option.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  };

  actions['library-source'] = function (btn) {
    var value = btn.getAttribute('data-value') || 'all';
    A.ui.library.source = value;
    refreshLibraryUI();
  };

  actions['clear-library-filters'] = function () {
    A.ui.library.q = '';
    A.ui.library.mainTopic = 'all';
    A.ui.library.subject = 'all';
    A.ui.library.source = 'all';
    A.ui.library.sort = 'recent';
    render({ preserveScroll: true });
    var search = document.querySelector('[data-library-search]');
    if (search) search.focus();
  };

  actions['set-lang'] = function (btn) {
    A.ui.setLang = btn.getAttribute('data-value') === 'ml' ? 'ml' : 'en';
    render({ preserveScroll: true });
  };

  actions['deck-start'] = function (btn) {
    if (!A.deck) return;
    var topic = btn.getAttribute('data-topic');
    var subTopic = btn.getAttribute('data-subtopic') || '';
    if (!topic) return;

    var existing = A.deck.sessionFor(topic, subTopic);
    if (existing && !btn.hasAttribute('data-new') && !A.deck.sessionSummary(existing).complete) {
      A.go(A.deck.hrefFor(topic, subTopic));
      return;
    }

    var session = A.deck.start(topic, subTopic, {
      shuffle: btn.hasAttribute('data-shuffle')
    });
    if (!session) {
      A.toast({ title: 'No cards yet', message: 'Add questions to a set with this topic first.', kind: 'info' });
      return;
    }
    A.go(A.deck.hrefFor(topic, subTopic));
  };

  actions['deck-reveal'] = function () {
    if (!A.deck) return;
    A.deck.reveal();
    A.refresh();
  };

  actions['deck-again'] = function () {
    if (!A.deck) return;
    A.deck.sort('again');
    A.refresh();
  };

  actions['deck-gotit'] = function () {
    if (!A.deck) return;
    A.deck.sort('gotit');
    A.refresh();
  };

  actions['deck-undo'] = function () {
    if (!A.deck) return;
    if (!A.deck.undo()) {
      A.toast({ title: 'Nothing to undo', message: 'Sort a card first, then undo if you change your mind.', kind: 'info' });
      return;
    }
    A.refresh();
  };

  actions['deck-review-missed'] = function () {
    if (!A.deck) return;
    var session = A.deck.current();
    if (!session) return;
    var summary = A.deck.sessionSummary(session);
    if (!summary || !summary.missed.length) {
      A.toast({ title: 'No missed cards', message: 'This round is already fully known.', kind: 'info' });
      return;
    }
    A.deck.start(session.mainTopic, session.subTopic, {
      keys: summary.missed,
      round: session.round + 1
    });
    A.refresh();
  };

  actions['deck-shuffle'] = function () {
    if (!A.deck) return;
    var session = A.deck.current();
    if (!session) {
      A.go('#/decks');
      return;
    }
    A.deck.start(session.mainTopic, session.subTopic, {
      shuffle: true,
      round: session.round + 1
    });
    A.refresh();
  };

  actions['deck-guide'] = function () {
    if (A.deck) A.deck.showGuide();
  };

  actions['deck-browse-topics'] = function () {
    var grid = document.querySelector('.deck-topic-grid');
    if (grid && grid.scrollIntoView) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  actions['setup-choice'] = function (btn) {
    var form = btn.closest('form[data-form="start-exam"]');
    var group = btn.closest('[data-choice-group]');
    if (!form || !group) return;
    var name = btn.getAttribute('data-name');
    if (!name || !form.elements[name]) return;

    group.querySelectorAll('[data-action="setup-choice"]').forEach(function (choice) {
      choice.classList.toggle('is-active', choice === btn);
    });
    form.elements[name].value = btn.getAttribute('data-value');
    views.updateSetupSummary();
  };

  actions['discard-exam'] = function () {
    var exam = examOrNull();
    if (!exam) {
      A.refresh();
      return;
    }
    return A.confirm({
      title: 'Discard this test?',
      message: 'The open test and the answers saved in it will be deleted. Completed results are not affected.',
      confirmText: 'Discard test',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      A.state.activeExam = null;
      A.save();
      if (current && current.name === 'exam') A.go('#/home');
      else A.refresh();
      A.toast({ title: 'Test discarded', message: 'Your library and results were left untouched.', kind: 'info' });
    });
  };

  actions['exam-goto'] = function (btn) {
    gotoExam(btn.getAttribute('data-index'));
  };

  actions['exam-prev'] = function () {
    stepExam(-1);
  };

  actions['exam-next'] = function () {
    stepExam(1);
  };

  actions['exam-select'] = function (btn) {
    chooseExamOption(btn.getAttribute('data-index'));
  };

  actions['exam-clear'] = function () {
    clearExamAnswer();
  };

  actions['exam-flag'] = function () {
    toggleExamFlag();
  };

  actions['exam-lang'] = function (btn) {
    setExamLanguage(btn.getAttribute('data-value'));
  };

  actions['exam-submit'] = function () {
    submitExam();
  };

  actions['exam-quit'] = function () {
    var exam = examOrNull();
    if (!exam) {
      A.go('#/home');
      return;
    }
    return A.confirm({
      title: 'Leave this test?',
      message: 'Your answers are saved in this browser. ' +
        (exam.timeLimitSec ? 'The timer keeps running while you are away. ' : '') +
        'Resume from Home whenever you are ready.',
      confirmText: 'Leave test',
      cancelText: 'Keep working'
    }).then(function (ok) {
      if (!ok) return;
      A.go('#/home');
      A.toast({ title: 'Test saved', message: 'Resume it from Home when you are ready.', kind: 'info' });
    });
  };

  actions['review-filter'] = function (btn) {
    var value = btn.getAttribute('data-value') || 'all';
    A.ui.reviewFilter = value;
    document.querySelectorAll('.review-filters [data-action="review-filter"]').forEach(function (item) {
      item.classList.toggle('is-active', item.getAttribute('data-value') === value);
    });
    var host = document.getElementById('reviewList');
    var attempt = current && current.name === 'result' ? A.getAttempt(current.params.id) : null;
    if (host && attempt) host.innerHTML = views.reviewList(attempt);
  };

  actions['scroll-review'] = function () {
    var section = document.getElementById('reviewSection');
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  actions['goal-step'] = function (btn) {
    var input = document.getElementById('profileGoal');
    if (!input) return;
    var delta = parseInt(btn.getAttribute('data-delta'), 10) || 0;
    var value = A.clamp((parseInt(input.value, 10) || 20) + delta, 5, 200);
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  actions['profile-lang'] = function (btn) {
    var value = btn.getAttribute('data-value') === 'ml' ? 'ml' : 'en';
    var form = btn.closest('form');
    if (!form) return;
    var hidden = form.elements.language;
    if (hidden) hidden.value = value;
    form.querySelectorAll('.lang-choice').forEach(function (choice) {
      choice.classList.toggle('is-active', choice.getAttribute('data-value') === value);
    });
  };

  function settingsStatusText(form, provider) {
    if (provider === 'pages') {
      var proxy = A.gemini.proxy();
      if (!proxy.checked) return 'Checking the saved AI settings on this site…';
      if (proxy.ready) {
        return 'Site proxy is ready with ' + proxy.model + ' via ' +
          (proxy.provider === 'openai' ? 'an OpenAI-compatible endpoint' : 'Gemini') +
          (proxy.source === 'database' ? ', saved in Neon.' : ', from Cloudflare env vars.');
      }
      return proxy.error || 'The site proxy is not configured. Add a provider, model and key below.';
    }

    if (provider === 'openai') {
      var url = String((form.elements.openaiUrl && form.elements.openaiUrl.value) || '').trim();
      var model = String((form.elements.openaiModel && form.elements.openaiModel.value) || '').trim();
      var valid = false;
      try { valid = !!A.gemini.openAIEndpoint(url); } catch (err) { valid = false; }
      return valid && model
        ? 'Custom API is ready with ' + model + '.'
        : 'Add a base URL and model to enable custom scanning.';
    }

    var key = String((form.elements.apiKey && form.elements.apiKey.value) || '').trim();
    var geminiModel = String((form.elements.model && form.elements.model.value) || '').trim();
    return key
      ? 'Gemini is ready with ' + geminiModel + '.'
      : 'Add a Gemini API key to enable scanning.';
  }

  function serverProviderValue(form) {
    var select = form && form.elements.serverProvider;
    return select && select.value === 'openai' ? 'openai' : 'gemini';
  }

  function toggleServerBaseUrl(form) {
    var panel = form && form.querySelector('[data-provider-panel="pages"]');
    if (!panel) return;
    var box = panel.querySelector('[data-server-openai]');
    if (box) box.hidden = serverProviderValue(form) !== 'openai';
  }

  function updateProxyPanel(form) {
    var proxy = A.gemini.proxy();
    var panel = form && form.querySelector('[data-provider-panel="pages"]');

    if (panel) {
      if (proxy.checked && panel.getAttribute('data-proxy-filled') !== '1') {
        var providerSelect = panel.querySelector('[name="serverProvider"]');
        if (providerSelect) providerSelect.value = proxy.provider === 'openai' ? 'openai' : 'gemini';
        var modelInput = panel.querySelector('[name="serverModel"]');
        if (modelInput) modelInput.value = proxy.model || '';
        var baseInput = panel.querySelector('[name="serverBaseUrl"]');
        if (baseInput) baseInput.value = proxy.baseUrl || '';
        panel.setAttribute('data-proxy-filled', '1');
        toggleServerBaseUrl(form);
      }

      var source = panel.querySelector('[data-proxy-source]');
      if (source) {
        source.textContent = !proxy.checked
          ? 'Not checked yet'
          : proxy.source === 'database'
            ? 'Neon (saved here)'
            : proxy.source === 'environment'
              ? 'Cloudflare env vars'
              : 'Not saved yet';
      }

      var key = panel.querySelector('[data-proxy-key]');
      if (key) {
        key.textContent = !proxy.checked
          ? 'Not checked yet'
          : proxy.hasKey
            ? 'Saved'
            : 'Not set';
      }

      var host = panel.querySelector('[data-proxy-host]');
      if (host) host.textContent = proxy.host || '/api/scan';

      var updated = panel.querySelector('[data-proxy-updated]');
      if (updated) {
        updated.textContent = proxy.updatedMs
          ? A.fmtRelative(proxy.updatedMs) + (proxy.updatedBy ? ' by ' + proxy.updatedBy : '')
          : 'Not checked yet';
      }

      var keyInput = panel.querySelector('[name="serverKey"]');
      if (keyInput) {
        keyInput.placeholder = proxy.hasKey
          ? 'Key already set — leave blank to keep it'
          : 'Paste the API key';
      }
    }

    if (!form || !form.elements.provider || form.elements.provider.value !== 'pages') return;

    var chip = form.querySelector('.settings-card-head .chip');
    if (chip) {
      var ready = proxy.checked && proxy.ready;
      chip.className = 'chip ' + (ready ? 'chip--success' : 'chip--amber');
      chip.textContent = ready ? 'Ready' : proxy.checked ? 'Not set' : 'Check';
    }
  }

  function setModelStatus(provider, message, tone) {
    var id = provider === 'openai'
      ? 'openaiModelStatus'
      : provider === 'pages'
        ? 'pagesModelStatus'
        : 'geminiModelStatus';
    var el = document.getElementById(id);
    if (!el) return;

    el.textContent = message;
    el.classList.remove('is-error', 'is-success');
    if (tone === 'error') el.classList.add('is-error');
    else if (tone === 'success') el.classList.add('is-success');
  }

  function applyModelCatalog(provider, result) {
    var models = result && Array.isArray(result.models) ? result.models : [];
    var host = result && result.host ? result.host : 'the provider';

    if (provider === 'gemini') {
      var select = document.getElementById('model');
      if (select) {
        var current = String(select.value || A.state.settings.model || '');
        var options = models.slice();
        if (current && !options.some(function (model) { return model.id === current; })) {
          options.unshift({ id: current, label: current + ' (saved)' });
        }
        select.innerHTML = options.map(function (model) {
          return '<option value="' + A.esc(model.id) + '"' + (model.id === current ? ' selected' : '') + '>' +
            A.esc(model.label || model.id) + '</option>';
        }).join('');
        select.value = current;
      }
      setModelStatus('gemini', 'Fetched ' + A.plural(models.length, 'model') + ' from Gemini. Choose one below.', 'success');
      return;
    }

    if (provider === 'openai') {
      var list = document.getElementById('openaiModelList');
      if (list) {
        list.innerHTML = models.map(function (model) {
          return '<option value="' + A.esc(model.id) + '">' +
            (model.label && model.label !== model.id ? A.esc(model.label) : '') + '</option>';
        }).join('');
      }
      setModelStatus('openai', 'Fetched ' + A.plural(models.length, 'model') + ' from ' + host + '. The field stays editable.', 'success');
      return;
    }

    var catalog = document.getElementById('pagesModelCatalog');
    if (catalog) {
      catalog.innerHTML = models.map(function (model) {
        return '<button type="button" class="model-chip mono" data-action="use-pages-model" data-model="' + A.esc(model.id) + '" title="Use ' + A.esc(model.id) + '">' + A.esc(model.id) + '</button>';
      }).join('');
    }
    var list = document.getElementById('serverModelList');
    if (list) {
      list.innerHTML = models.map(function (model) {
        return '<option value="' + A.esc(model.id) + '">' +
          (model.label && model.label !== model.id ? A.esc(model.label) : '') + '</option>';
      }).join('');
    }
    var backend = result && result.provider
      ? result.provider === 'openai' ? ' via an OpenAI-compatible endpoint' : ' via Gemini'
      : '';
    var defaultModel = result && result.model ? ' Server default: ' + result.model + '.' : '';
    setModelStatus('pages', 'Fetched ' + A.plural(models.length, 'model') + ' from ' + host + backend + '.' + defaultModel, 'success');
  }

  function selectSettingsProvider(form, value) {
    var provider = value === 'openai' ? 'openai' : value === 'pages' ? 'pages' : 'gemini';
    var hidden = form.elements.provider;
    if (hidden) hidden.value = provider;

    form.querySelectorAll('[data-action="settings-provider"]').forEach(function (choice) {
      var on = choice.getAttribute('data-value') === provider;
      choice.classList.toggle('is-active', on);
      choice.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    form.querySelectorAll('[data-provider-panel]').forEach(function (panel) {
      panel.hidden = panel.getAttribute('data-provider-panel') !== provider;
    });

    var status = document.getElementById('settingsProviderStatus');
    if (status) status.textContent = settingsStatusText(form, provider);
    toggleServerBaseUrl(form);

    if (provider === 'pages') {
      if (status) status.textContent = 'Checking the saved AI settings on this site…';
      updateProxyPanel(form);
      var pagesPanel = form.querySelector('[data-provider-panel="pages"]');
      if (pagesPanel) pagesPanel.setAttribute('data-proxy-filled', '0');
      A.gemini.refreshProxy(true).then(function () {
        if (status) status.textContent = settingsStatusText(form, 'pages');
        updateProxyPanel(form);
      });
    }

    var out = document.getElementById('keyTestResult');
    if (out) out.innerHTML = '';
  }

  actions['settings-provider'] = function (btn) {
    var form = btn.closest('form');
    if (form) selectSettingsProvider(form, btn.getAttribute('data-value'));
  };

  actions['export-data'] = function () {
    if (!requireAdmin()) return;
    var payload = {
      app: 'padanam',
      kind: 'backup',
      version: A.VERSION,
      exportedAt: new Date().toISOString(),
      profile: A.clone(A.state.profile),
      settings: {
        provider: A.state.settings.provider,
        model: A.state.settings.model,
        openaiUrl: A.state.settings.openaiUrl,
        openaiModel: A.state.settings.openaiModel
      },
      sets: A.clone(A.state.sets),
      attempts: A.clone(A.state.attempts),
      meta: { createdAt: A.state.meta.createdAt }
    };
    var filename = 'padanam-backup-' + A.todayKey() + '.json';
    A.download(filename, JSON.stringify(payload, null, 2), 'application/json');
    A.toast({
      title: 'Backup downloaded',
      message: 'The file has ' + A.plural(payload.sets.length, 'set') + ' and ' + A.plural(payload.attempts.length, 'attempt') + '. Your API keys are not included.',
      kind: 'success'
    });
  };

  actions['import-data'] = function () {
    if (!requireAdmin()) return;
    var input = document.getElementById('importFile');
    if (input) input.click();
  };

  actions['export-deck'] = function () {
    if (!requireAdmin()) return;
    var progress = A.state.deckProgress || {};
    var session = A.state.deckSession ? A.clone(A.state.deckSession) : null;
    var entries = Object.keys(progress).map(function (key) {
      var entry = progress[key];
      return {
        key: key,
        status: entry.status,
        lastResult: entry.lastResult || '',
        seenAt: entry.seenAt || '',
        updatedAt: entry.updatedAt
      };
    });
    var payload = {
      app: 'padanam',
      kind: 'deck-backup',
      version: A.VERSION,
      exportedAt: new Date().toISOString(),
      deckProgress: entries,
      deckSession: session
    };
    var learned = entries.filter(function (entry) { return entry.status === 'known'; }).length;
    var filename = 'padanam-decks-' + A.todayKey() + '.json';
    A.download(filename, JSON.stringify(payload, null, 2), 'application/json');
    A.toast({
      title: 'Deck backup downloaded',
      message: 'The file has ' + A.plural(entries.length, 'deck card') + ' (' +
        A.plural(learned, 'learned card') + ')' +
        (session ? ' and the current round.' : '.'),
      kind: 'success'
    });
  };

  actions['import-deck'] = function () {
    if (!requireAdmin()) return;
    var input = document.getElementById('importDeckFile');
    if (input) input.click();
  };

  actions['toggle-key'] = function (btn) {
    var targetId = (btn && btn.getAttribute('data-target')) || 'apiKey';
    var input = document.getElementById(targetId);
    var isCustom = targetId === 'openaiKey';
    var isServer = targetId === 'serverKey';
    if (isServer) A.ui.showServerKey = !A.ui.showServerKey;
    else if (isCustom) A.ui.showOpenaiKey = !A.ui.showOpenaiKey;
    else A.ui.showKey = !A.ui.showKey;
    var shown = isServer ? A.ui.showServerKey : isCustom ? A.ui.showOpenaiKey : A.ui.showKey;
    if (input) input.type = shown ? 'text' : 'password';
    if (btn) btn.setAttribute('aria-label', shown ? 'Hide API key' : 'Show API key');
  };

  actions['toggle-sync-token'] = function (btn) {
    A.ui.showSyncToken = !A.ui.showSyncToken;
    var input = document.getElementById('syncToken');
    if (input) input.type = A.ui.showSyncToken ? 'text' : 'password';
    if (btn) btn.setAttribute('aria-label', A.ui.showSyncToken ? 'Hide sync code' : 'Show sync code');
  };

  actions['sync-now'] = function (btn) {
    if (!A.sync) return Promise.resolve();
    var account = !!(A.auth && A.auth.isAccount());
    if (!account && !cloudToken()) {
      A.toast({ title: 'Add a sync code', message: 'Save the sync code from Cloud backup first.', kind: 'error' });
      return Promise.resolve();
    }

    var original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner--sm"></span> Syncing…';
    }
    setSyncResult(noteBox('', 'refresh', 'Pulling the cloud copy, merging it with this browser and pushing changes…'));

    return A.sync.sync().then(function (result) {
      var message = 'Cloud has ' + A.plural(result.sets, 'set') + ' and ' + A.plural(result.attempts, 'attempt') + '.';
      A.refresh();
      setSyncResult(noteBox('success', 'check-circle', 'Synced. ' + message));
      A.toast({ title: 'Sync complete', message: message, kind: 'success' });
    }).catch(function (err) {
      setSyncResult(noteBox('danger', 'alert', syncErrorText(err)));
      A.toast({
        title: 'Sync failed',
        message: err && err.message ? err.message : 'Cloud sync failed. Try again.',
        kind: 'error'
      });
    }).then(function () {
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    });
  };

  actions['sync-forget'] = function () {
    if (!requireAdmin()) return;
    if (!A.sync) return;
    return A.confirm({
      title: 'Forget the sync code?',
      message: 'Cloud backup turns off in this browser. Your local library and the cloud copy are both kept; enter the code again to reconnect.',
      confirmText: 'Forget code',
      danger: false
    }).then(function (ok) {
      if (!ok) return;
      A.sync.saveConfig({ token: '', auto: false });
      A.refresh();
      A.toast({ title: 'Sync code removed', message: 'Cloud backup is off in this browser.', kind: 'info' });
    });
  };

  actions['reload-app'] = function () {
    window.location.reload();
  };

  actions['sign-out'] = function () {
    if (!A.auth) return;
    return A.confirm({
      title: 'Sign out?',
      message: 'Your library, attempts and profile stay saved for your account. Sign in again to pick up where you left off.',
      confirmText: 'Sign out',
      danger: false
    }).then(function (ok) {
      if (ok) A.auth.logout();
    });
  };

  function botBatchId(btn) {
    var id = btn ? btn.getAttribute('data-id') : '';
    if (id) return id;
    return current && current.name === 'botBatch' ? current.params.id : '';
  }

  function botBusy(btn, label) {
    if (!btn) return function () {};
    var original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner spinner--sm"></span> ' + A.esc(label || 'Working');
    return function () {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    };
  }

  function botReload() {
    if (!A.bot) return Promise.reject(new Error('The Telegram monitor is not loaded.'));
    var detailId = current && current.name === 'botBatch' ? current.params.id : '';
    return A.bot.refresh(detailId).then(function () {
      if (current && (current.name === 'bot' || current.name === 'botBatch')) {
        render({ preserveScroll: true });
      }
    });
  }

  function applyBotFilters(form) {
    if (!requireAdmin() || !A.bot) return;
    A.bot.setFilters({
      status: field(form, 'status') || 'all',
      mode: field(form, 'mode') || 'all',
      days: field(form, 'days') || '30',
      q: trim(field(form, 'q'))
    });
    return botReload();
  }

  actions['bot-refresh'] = function (btn) {
    if (!requireAdmin() || !A.bot) return;
    var restore = botBusy(btn, 'Refreshing');
    return botReload().catch(function (err) {
      A.toast({
        title: 'Could not refresh the monitor',
        message: err && err.message ? err.message : 'Try again in a moment.',
        kind: 'error'
      });
    }).then(restore);
  };

  actions['bot-filter'] = function (btn) {
    if (!requireAdmin() || !A.bot) return;
    var key = btn.getAttribute('data-filter');
    var value = btn.getAttribute('data-value');
    if (!key) return;
    var patch = {};
    patch[key] = value;
    var days = btn.getAttribute('data-days');
    if (days !== null) patch.days = days;
    A.bot.setFilters(patch);
    return botReload();
  };

  actions['bot-clear'] = function () {
    if (!requireAdmin() || !A.bot) return;
    A.bot.resetFilters();
    return botReload();
  };

  actions['bot-page'] = function (btn) {
    if (!requireAdmin() || !A.bot) return;
    A.bot.setPage(btn.getAttribute('data-page'));
    return botReload().then(function () {
      window.scrollTo(0, 0);
    });
  };

  actions['bot-retry'] = function (btn) {
    if (!requireAdmin() || !A.bot) return;
    var id = botBatchId(btn);
    var restore = botBusy(btn, 'Starting retry');
    return A.bot.retry(id).then(function () {
      return botReload().catch(function () { return null; });
    }).then(function () {
      A.toast({
        title: 'Retry started',
        message: 'The bot is reading the same photos again.',
        kind: 'info'
      });
    }).catch(function (err) {
      A.toast({
        title: 'Could not retry this batch',
        message: err && err.message ? err.message : 'Open the batch and check its last error.',
        kind: 'error'
      });
    }).then(restore);
  };

  actions['bot-undo'] = function (btn) {
    if (!requireAdmin() || !A.bot) return;
    var id = botBatchId(btn);
    return A.confirm({
      title: 'Undo this import?',
      message: 'This removes the saved question set or deck cards from Padanam. Copies already assigned to learners are removed too. This cannot be undone.',
      confirmText: 'Undo import',
      danger: true
    }).then(function (confirmed) {
      if (!confirmed) return;
      var restore = botBusy(btn, 'Removing import');
      return A.bot.undo(id).then(function (data) {
        return botReload().catch(function () { return null; }).then(function () {
          var result = data && data.undo ? data.undo : {};
          A.toast({
            title: 'Import removed',
            message: result.kind === 'deck'
              ? 'The deck cards from this batch were deleted.'
              : 'The question set from this batch was deleted.',
            kind: 'info'
          });
        });
      }).catch(function (err) {
        A.toast({
          title: 'Could not undo this import',
          message: err && err.message ? err.message : 'The saved import is still in Padanam.',
          kind: 'error'
        });
      }).then(restore);
    });
  };

  actions['bot-cancel'] = function (btn) {
    if (!requireAdmin() || !A.bot) return;
    var id = botBatchId(btn);
    return A.confirm({
      title: 'Cancel this batch?',
      message: 'The stored photo rows are deleted and the batch is marked cancelled. Use this for a batch that is stuck or no longer needed.',
      confirmText: 'Cancel batch',
      danger: true
    }).then(function (confirmed) {
      if (!confirmed) return;
      var restore = botBusy(btn, 'Cancelling');
      return A.bot.cancel(id).then(function () {
        return botReload().catch(function () { return null; }).then(function () {
          A.toast({
            title: 'Batch cancelled',
            message: 'The photos for this batch were removed.',
            kind: 'info'
          });
        });
      }).catch(function (err) {
        A.toast({
          title: 'Could not cancel this batch',
          message: err && err.message ? err.message : 'Try again in a moment.',
          kind: 'error'
        });
      }).then(restore);
    });
  };

  actions['admin-refresh'] = function (btn) {
    if (!requireAdmin()) return;
    if (!A.admin) return;
    var original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner--sm"></span> Refreshing…';
    }
    return A.admin.load(true).then(function () {
      A.refresh();
      A.toast({ title: 'Accounts refreshed', message: 'The admin console now matches Neon.', kind: 'info' });
    }).catch(function (err) {
      A.toast({
        title: 'Could not refresh accounts',
        message: err && err.message ? err.message : 'Try again in a moment.',
        kind: 'error'
      });
    }).then(function () {
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.innerHTML = original;
      }
    });
  };

  actions['test-key'] = function (btn) {
    if (!requireAdmin()) return;
    var form = document.getElementById('settingsForm');
    var out = document.getElementById('keyTestResult');
    if (!form || !out) return Promise.resolve();

    var providerValue = form.elements.provider ? form.elements.provider.value : 'gemini';
    var provider = providerValue === 'openai' ? 'openai' : providerValue === 'pages' ? 'pages' : 'gemini';
    var original = btn.innerHTML;

    function start(detail) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner--sm"></span> Testing…';
      out.innerHTML = noteBox('', 'spark', detail);
    }

    function finish() {
      btn.disabled = false;
      btn.innerHTML = original;
    }

    if (provider === 'pages') {
      start('Contacting this site’s <b>/api/scan</b> function. The key stays on the server…');

      return A.gemini.testProxy().then(function (result) {
        var status = document.getElementById('settingsProviderStatus');
        if (status) status.textContent = settingsStatusText(form, 'pages');
        updateProxyPanel(form);
        out.innerHTML = noteBox('success', 'check-circle',
          'The site proxy works with <b>' + A.esc(result.model || 'the server model') + '</b> via <b>' + A.esc(result.host || 'this site') + '</b>. It replied “' + A.esc(String(result.text || 'OK').slice(0, 30)) + '”.');
        A.toast({ title: 'Site proxy works', message: 'The API key stays on the server.', kind: 'success' });
      }).catch(function (err) {
        var status = document.getElementById('settingsProviderStatus');
        if (status) status.textContent = settingsStatusText(form, 'pages');
        updateProxyPanel(form);
        out.innerHTML = noteBox('danger', 'alert', A.esc(err && err.message ? err.message : 'The site proxy could not be tested.'));
      }).then(finish);
    }

    if (provider === 'openai') {
      var baseUrl = String(form.elements.openaiUrl.value || '').trim();
      var customKey = String(form.elements.openaiKey.value || '').trim();
      var customModel = String(form.elements.openaiModel.value || '').trim();

      if (!baseUrl) {
        out.innerHTML = noteBox('danger', 'alert', 'Enter the OpenAI-compatible base URL first.');
        return Promise.resolve();
      }
      if (!customModel) {
        out.innerHTML = noteBox('danger', 'alert', 'Enter a model name first.');
        return Promise.resolve();
      }

      var endpoint, host = baseUrl;
      try {
        endpoint = A.gemini.openAIEndpoint(baseUrl);
        host = new URL(endpoint).host;
      } catch (err) {
        out.innerHTML = noteBox('danger', 'alert', A.esc(err.message));
        return Promise.resolve();
      }

      start('Contacting <b>' + A.esc(host) + '</b>. This sends one tiny text request…');

      return A.gemini.testOpenAI({ baseUrl: baseUrl, apiKey: customKey, model: customModel }).then(function (result) {
        out.innerHTML = noteBox('success', 'check-circle',
          'The endpoint works with <b>' + A.esc(customModel) + '</b>. It replied “' + A.esc(String(result.text || 'OK').slice(0, 30)) + '”.');
        A.toast({ title: 'Connection works', message: 'You can scan papers with ' + customModel + '.', kind: 'success' });
      }).catch(function (err) {
        out.innerHTML = noteBox('danger', 'alert', A.esc(err && err.message ? err.message : 'The endpoint could not be tested.'));
      }).then(finish);
    }

    var apiKey = String(form.elements.apiKey.value || '').trim();
    var model = String(form.elements.model.value || 'gemini-2.5-flash').trim();
    if (!apiKey) {
      out.innerHTML = noteBox('danger', 'alert', 'Enter a Gemini API key first.');
      return Promise.resolve();
    }

    start('Contacting Gemini. This sends one tiny request…');

    return A.gemini.testKey({ apiKey: apiKey, model: model }).then(function (result) {
      out.innerHTML = noteBox('success', 'check-circle',
        'The key works with <b>' + A.esc(model) + '</b>. Gemini replied “' + A.esc(String(result.text || 'OK').slice(0, 30)) + '”.');
      A.toast({ title: 'Key works', message: 'You can scan papers with ' + model + '.', kind: 'success' });
    }).catch(function (err) {
      out.innerHTML = noteBox('danger', 'alert', A.esc(err && err.message ? err.message : 'The key could not be tested.'));
    }).then(finish);
  };

  actions['fetch-models'] = function (btn) {
    if (!requireAdmin()) return;
    var form = document.getElementById('settingsForm');
    if (!form) return Promise.resolve();

    var provider = btn.getAttribute('data-provider');
    provider = provider === 'openai' ? 'openai' : provider === 'pages' ? 'pages' : 'gemini';
    var opts = { provider: provider };

    if (provider === 'gemini') {
      opts.apiKey = String((form.elements.apiKey && form.elements.apiKey.value) || '').trim();
      if (!opts.apiKey) {
        setModelStatus('gemini', 'Add a Gemini API key above, then fetch the models it can use.', 'error');
        return Promise.resolve();
      }
    }

    if (provider === 'openai') {
      opts.baseUrl = String((form.elements.openaiUrl && form.elements.openaiUrl.value) || '').trim();
      opts.apiKey = String((form.elements.openaiKey && form.elements.openaiKey.value) || '').trim();
      if (!opts.baseUrl) {
        setModelStatus('openai', 'Add the OpenAI-compatible base URL above, then fetch the list.', 'error');
        return Promise.resolve();
      }
    }

    var original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner spinner--sm"></span> Fetching…';
    setModelStatus(provider, provider === 'pages'
      ? 'Asking this site’s /api/models function for the list…'
      : provider === 'openai'
        ? 'Asking the endpoint for its model list…'
        : 'Asking Gemini which models this key can use…');

    return A.gemini.fetchModels(opts).then(function (result) {
      applyModelCatalog(provider, result);
      A.toast({
        title: 'Models updated',
        message: A.plural(result.models.length, 'model') + ' available from ' + (result.host || 'the provider') + '.',
        kind: 'success'
      });
    }).catch(function (err) {
      var message = err && err.message ? err.message : 'The model list could not be loaded.';
      setModelStatus(provider, message, 'error');
      A.toast({ title: 'Could not fetch models', message: message, kind: 'error' });
    }).then(function () {
      btn.disabled = false;
      btn.innerHTML = original;
    });
  };

  actions['use-pages-model'] = function (btn) {
    var model = btn.getAttribute('data-model') || '';
    var input = document.getElementById('serverModel');
    if (!input || !model) return;
    input.value = model;
    var panel = input.closest('[data-provider-panel="pages"]');
    if (panel) panel.setAttribute('data-proxy-filled', '1');
    setModelStatus('pages', 'Model set to ' + model + '. Save settings to use it for scans.', 'success');
    try { input.focus(); } catch (err) { /* focus is best-effort */ }
  };

  actions['reset-server-ai'] = function (btn) {
    if (!requireAdmin()) return;
    if (!A.auth || !A.auth.isAccount || !A.auth.isAccount()) {
      A.toast({
        title: 'Deployed site only',
        message: 'Server AI settings are saved on the deployed site, not in local mode.',
        kind: 'info'
      });
      return Promise.resolve();
    }

    return A.confirm({
      title: 'Use Cloudflare env vars?',
      message: 'This removes the AI settings saved in Neon. The site falls back to SCAN_PROVIDER and the matching key in Cloudflare Pages.',
      confirmText: 'Remove saved settings',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      var original = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner--sm"></span> Resetting…';
      return A.gemini.resetServerSettings().then(function () {
        A.toast({
          title: 'Saved settings removed',
          message: 'The site will use Cloudflare env vars until you save new settings.',
          kind: 'success'
        });
        A.refresh();
      }).catch(function (err) {
        A.toast({
          title: 'Could not reset',
          message: err && err.message ? err.message : 'The saved settings were not changed.',
          kind: 'error'
        });
      }).then(function () {
        if (btn && btn.isConnected) {
          btn.disabled = false;
          btn.innerHTML = original;
        }
      });
    });
  };

  actions['scan-remove'] = function (btn) {
    views.scanRemove(parseInt(btn.getAttribute('data-index'), 10));
  };

  actions['scan-pick'] = function () {
    var input = document.getElementById('scanFiles');
    if (input) input.click();
  };

  actions['scan-camera'] = function () {
    var input = document.getElementById('scanCamera');
    if (input) input.click();
  };

  actions['scan-mode'] = function (btn) {
    var mode = btn.getAttribute('data-mode') === 'deck' ? 'deck' : 'set';
    A.go(mode === 'deck' ? '#/scan?mode=deck' : '#/scan');
  };

  actions['scan-run'] = function (btn) {
    if (!requireAdmin()) return;
    return views.scanRun(btn.getAttribute('data-demo') === '1');
  };

  actions['scan-demo'] = function () {
    if (!requireAdmin()) return;
    return views.scanRun(true);
  };

  actions['scan-save'] = function (btn) {
    if (!requireAdmin()) return;
    views.scanSave(btn.getAttribute('data-start') === '1');
  };

  actions['scan-save-deck'] = function () {
    if (!requireAdmin()) return;
    views.scanSaveDeck();
  };

  actions['scan-discard'] = function () {
    return A.confirm({
      title: 'Discard this draft?',
      message: 'The extracted ' + (scan.mode === 'deck' ? 'cards' : 'questions') + ' and the photos in this draft will be removed. Nothing has been added to your library yet.',
      confirmText: 'Discard draft',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      views.scanClear();
      A.toast({ title: 'Draft discarded', message: 'Your library was not changed.', kind: 'info' });
    });
  };

  /* ── Forms ───────────────────────────────────────────── */
  function field(form, name) {
    var el = form && form.elements ? form.elements[name] : null;
    return el && typeof el.value === 'string' ? el.value : '';
  }

  function trim(value) {
    return String(value || '').trim();
  }

  function reportError(err) {
    console.error('Padanam action error', err);
    A.toast({
      title: 'Something went wrong',
      message: err && err.message ? err.message : 'Please try that again.',
      kind: 'error'
    });
  }

  function saveSetForm(form) {
    if (!requireAdmin()) return;
    var id = field(form, 'setId');
    var title = trim(field(form, 'title'));
    var titleMl = trim(field(form, 'titleMl'));
    var subject = trim(field(form, 'subject')) || 'General Knowledge';
    var mainTopic = A.normalizeMainTopic(field(form, 'mainTopic'), title, subject);
    var subTopic = trim(field(form, 'subTopic')) || title;

    if (!title) {
      A.toast({ title: 'Add a title', message: 'Give this set a short name so you can find it later.', kind: 'error' });
      return;
    }

    if (id) {
      var updated = A.updateSet(id, { title: title, titleMl: titleMl, subject: subject, mainTopic: mainTopic, subTopic: subTopic });
      if (!updated) {
        A.toast({ title: 'Set not found', message: 'It may have been removed in another tab.', kind: 'error' });
        A.closeModal();
        return;
      }
      A.closeModal();
      A.refresh();
      A.toast({ title: 'Set updated', message: 'Your changes are saved.', kind: 'success' });
      return;
    }

    var now = new Date().toISOString();
    var set = {
      id: A.uid('set'),
      title: title,
      titleMl: titleMl,
      subject: subject,
      mainTopic: mainTopic,
      subTopic: subTopic,
      source: 'manual',
      createdAt: now,
      updatedAt: now,
      questions: []
    };
    A.addSet(set);
    A.closeModal();
    A.toast({
      title: 'Set created',
      message: 'Add questions by hand, or scan a paper to fill it.',
      kind: 'success'
    });
    A.go('#/set/' + set.id);
  }

  function saveQuestionForm(form) {
    if (!requireAdmin()) return;
    var setId = field(form, 'setId');
    var set = A.getSet(setId);
    if (!set) {
      A.toast({ title: 'Set not found', message: 'The set may have been removed in another tab.', kind: 'error' });
      A.closeModal();
      return;
    }

    var qid = field(form, 'qid');
    var count = A.clamp(parseInt(field(form, 'optionCount'), 10) || 4, 2, 6);
    var stemEn = trim(field(form, 'stemEn'));
    var enOptions = [];
    var mlOptions = [];

    for (var i = 0; i < count; i++) {
      enOptions.push(trim(field(form, 'optEn' + i)));
      mlOptions.push(trim(field(form, 'optMl' + i)));
    }

    if (!stemEn) {
      A.toast({ title: 'Add the question text', message: 'The English question is required.', kind: 'error' });
      return;
    }
    if (enOptions.some(function (option) { return !option; })) {
      A.toast({ title: 'Fill every option', message: 'Every English option in the editor needs text.', kind: 'error' });
      return;
    }

    var answer = A.clamp(parseInt(field(form, 'answer'), 10) || 0, 0, enOptions.length - 1);
    var mlStem = trim(field(form, 'stemMl'));
    var mlFilled = mlOptions.filter(Boolean).length;
    var ml = null;

    if (mlStem || mlFilled) {
      if (!mlStem || mlOptions.some(function (option) { return !option; })) {
        A.toast({
          title: 'Finish the Malayalam version',
          message: 'Fill the Malayalam question and all of its options, or clear the whole section.',
          kind: 'error'
        });
        return;
      }
      ml = {
        stem: mlStem,
        options: mlOptions,
        explanation: trim(field(form, 'explainMl'))
      };
    }

    var question = {
      id: qid || A.uid('q'),
      answer: answer,
      en: {
        stem: stemEn,
        options: enOptions,
        explanation: trim(field(form, 'explainEn'))
      },
      ml: ml
    };

    if (qid) {
      var index = set.questions.findIndex(function (item) { return item.id === qid; });
      if (index < 0) {
        A.toast({ title: 'Question not found', message: 'It may have been removed in another tab.', kind: 'error' });
        A.closeModal();
        return;
      }
      set.questions[index] = question;
    } else {
      set.questions.push(question);
    }

    set.updatedAt = new Date().toISOString();
    A.save();
    if (A.sync) A.sync.schedule();
    A.closeModal();
    A.refresh();
    A.toast({
      title: qid ? 'Question updated' : 'Question added',
      message: set.title + ' now has ' + A.plural(set.questions.length, 'question') + '.',
      kind: 'success'
    });
  }

  function saveProfileForm(form) {
    var name = trim(field(form, 'name'));
    var target = trim(field(form, 'target')) || 'Kerala PSC';
    var examDate = trim(field(form, 'examDate'));
    var goal = A.clamp(parseInt(field(form, 'dailyGoal'), 10) || 20, 5, 200);
    var language = field(form, 'language') === 'ml' ? 'ml' : 'en';

    A.state.profile.name = name;
    A.state.profile.target = target;
    A.state.profile.examDate = examDate;
    A.state.profile.dailyGoal = goal;
    A.state.profile.language = language;
    A.state.meta.profileUpdatedAt = new Date().toISOString();
    A.save();
    if (A.sync) A.sync.schedule();
    A.refresh();
    A.toast({
      title: 'Profile saved',
      message: name ? 'Welcome, ' + name.split(/\s+/)[0] + '.' : 'Your preferences are updated.',
      kind: 'success'
    });
  }

  function saveSettingsForm(form) {
    if (!requireAdmin()) return;
    var providerValue = field(form, 'provider');
    var provider = providerValue === 'openai' ? 'openai' : providerValue === 'pages' ? 'pages' : 'gemini';
    var apiKey = trim(field(form, 'apiKey'));
    var model = trim(field(form, 'model')) || 'gemini-2.5-flash';
    var openaiUrl = trim(field(form, 'openaiUrl'));
    var openaiKey = trim(field(form, 'openaiKey'));
    var openaiModel = trim(field(form, 'openaiModel'));
    var server = provider === 'pages'
      ? {
          provider: serverProviderValue(form),
          model: trim(field(form, 'serverModel')),
          baseUrl: trim(field(form, 'serverBaseUrl')),
          apiKey: trim(field(form, 'serverKey'))
        }
      : null;
    var saveServer = !!(server && A.auth && A.auth.isAccount && A.auth.isAccount());

    if (provider === 'openai' && openaiUrl) {
      try {
        A.gemini.openAIEndpoint(openaiUrl);
      } catch (err) {
        A.toast({ title: 'Check the API URL', message: err.message, kind: 'error' });
        var urlInput = form.elements.openaiUrl;
        if (urlInput) {
          try { urlInput.focus(); } catch (ignore) { /* focus is best-effort */ }
        }
        return;
      }
    }

    if (saveServer && !server.model) {
      A.toast({
        title: 'Add the server model',
        message: 'The site proxy needs a model name before it can scan.',
        kind: 'error'
      });
      var modelInput = form.elements.serverModel;
      if (modelInput) {
        try { modelInput.focus(); } catch (ignore) { /* focus is best-effort */ }
      }
      return;
    }

    A.state.settings.provider = provider;
    A.state.settings.apiKey = apiKey;
    A.state.settings.model = model;
    A.state.settings.openaiUrl = openaiUrl;
    A.state.settings.openaiKey = openaiKey;
    A.state.settings.openaiModel = openaiModel;
    A.save();

    var job = Promise.resolve(null);
    if (saveServer) {
      job = A.gemini.saveServerSettings(server).then(function () {
        return { ok: true };
      }).catch(function (err) {
        return {
          ok: false,
          error: err && err.message ? err.message : 'The server did not save the settings.'
        };
      });
    } else if (server) {
      job = Promise.resolve({ skipped: true });
    }

    return job.then(function (result) {
      A.refresh();
      var active = A.gemini.provider(A.state.settings);
      var message;
      var kind = active.ready ? 'success' : 'info';
      if (provider === 'pages') {
        if (result && result.ok) {
          var proxy = A.gemini.proxy();
          if (proxy.ready) {
            message = 'Site proxy saved in Neon with ' + proxy.model + ' via ' +
              (proxy.provider === 'openai' ? 'an OpenAI-compatible endpoint.' : 'Gemini.');
          } else {
            message = proxy.error || 'Server settings saved, but the proxy is not ready yet.';
            kind = 'info';
          }
        } else if (result && result.skipped) {
          message = 'Provider saved in this browser. Server AI settings need the deployed site with an admin account.';
          kind = 'info';
        } else {
          message = 'Provider saved in this browser, but the server settings were not saved: ' +
            (result && result.error ? result.error : 'unknown error');
          kind = 'error';
        }
      } else if (provider === 'openai') {
        message = active.ready
          ? 'Custom scanning is ready with ' + openaiModel + ' via ' + active.host + '.'
          : !openaiUrl
            ? 'Add an OpenAI-compatible base URL to enable custom scanning.'
            : !openaiModel
              ? 'Add a model name to enable custom scanning.'
              : 'Custom scanning is not ready yet.';
      } else {
        message = apiKey
          ? 'Gemini scanning is ready with ' + model + '.'
          : 'No key saved. Scanning will use the sample until you add one.';
      }

      A.toast({
        title: kind === 'error' ? 'Settings partly saved' : 'Settings saved',
        message: message,
        kind: kind
      });
    });
  }

  function saveSyncForm(form) {
    if (!requireAdmin()) return;
    if (!A.sync) {
      setSyncResult(noteBox('danger', 'alert', 'The cloud sync module did not load. Reload the page and try again.'));
      return Promise.resolve();
    }

    var token = trim(field(form, 'token'));
    var auto = !!(form.elements.auto && form.elements.auto.checked);
    var button = form.querySelector('button[type="submit"]');
    var original = button ? button.innerHTML : '';

    if (!token) {
      A.sync.saveConfig({ token: '', auto: auto });
      A.refresh();
      A.toast({ title: 'Sync code removed', message: 'Cloud backup is off in this browser. Your local library is unchanged.', kind: 'info' });
      return Promise.resolve();
    }

    if (token.length < 16) {
      setSyncResult(noteBox('danger', 'alert', 'The sync code must be at least 16 characters and must match the <span class="mono">SYNC_TOKEN</span> secret.'));
      return Promise.resolve();
    }

    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner spinner--sm"></span> Checking…';
    }
    setSyncResult(noteBox('', 'cloud', 'Contacting this site’s <b>/api/sync</b> function and Neon. The connection string stays on the server…'));

    return A.sync.test(token).then(function (result) {
      A.sync.saveConfig({ token: token, auto: auto });
      A.refresh();
      setSyncResult(noteBox('success', 'check-circle',
        'Connected to <b>' + A.esc(result.host || 'Neon') + '</b>. ' +
        (auto ? 'Automatic sync is on.' : 'Use Sync now whenever you want to update the cloud copy.')));

      A.toast({
        title: 'Cloud backup connected',
        message: auto ? 'Padanam will sync automatically from now on.' : 'Press Sync now whenever you want to update the cloud copy.',
        kind: 'success'
      });

      if (!auto) return null;
      return A.sync.sync().then(function (synced) {
        A.refresh();
        setSyncResult(noteBox('success', 'check-circle',
          'Connected. Cloud has <b>' + A.plural(synced.sets, 'set') + '</b> and <b>' + A.plural(synced.attempts, 'attempt') + '</b>.'));
      }).catch(function (err) {
        setSyncResult(noteBox('danger', 'alert', 'Connected, but the first sync did not finish: ' + syncErrorText(err)));
      });
    }).catch(function (err) {
      setSyncResult(noteBox('danger', 'alert', syncErrorText(err)));
      A.toast({
        title: 'Could not connect',
        message: err && err.message ? err.message : 'Check the sync code and the Pages secrets.',
        kind: 'error'
      });
    }).then(function () {
      if (button && button.isConnected) {
        button.disabled = false;
        button.innerHTML = original;
      }
    });
  }

  function loginForm(form) {
    var username = trim(field(form, 'username'));
    var password = field(form, 'password');
    var out = document.getElementById('loginError');
    var button = form.querySelector('button[type="submit"]');
    var original = button ? button.innerHTML : '';

    if (out) out.textContent = '';
    if (!username || !password) {
      if (out) out.textContent = 'Enter your username and password.';
      return Promise.resolve();
    }
    if (!A.auth) {
      if (out) out.textContent = 'The account module did not load. Reload the page and try again.';
      return Promise.resolve();
    }

    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner spinner--sm"></span> Signing in…';
    }

    return A.auth.login(username, password).then(function (user) {
      if (A.sync) A.sync.reload();
      A.go('#/home');
      A.refresh();
      if (A.sync) A.sync.start();
      A.toast({
        title: 'Signed in',
        message: 'Welcome, ' + (user && (user.displayName || user.username) ? (user.displayName || user.username) : 'back') + '.',
        kind: 'success'
      });
    }).catch(function (err) {
      var message = err && err.message ? err.message : 'Could not sign in. Check your username and password.';
      if (out && out.isConnected) out.textContent = message;
      else A.toast({ title: 'Could not sign in', message: message, kind: 'error' });
    }).then(function () {
      if (button && button.isConnected) {
        button.disabled = false;
        button.innerHTML = original;
      }
    });
  }

  function createUserForm(form) {
    if (!requireAdmin()) return;
    var username = trim(field(form, 'username'));
    var displayName = trim(field(form, 'displayName'));
    var password = field(form, 'password');
    var button = form.querySelector('button[type="submit"]');
    var original = button ? button.innerHTML : '';

    if (!username || !password) {
      A.toast({ title: 'Fill in the account', message: 'A username and first password are required.', kind: 'error' });
      return;
    }

    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner spinner--sm"></span> Creating…';
    }

    return A.admin.createUser({
      username: username,
      displayName: displayName,
      password: password
    }).then(function (user) {
      form.reset();
      A.toast({
        title: 'Account created',
        message: '@' + user.username + ' can sign in now. Assign a library below.',
        kind: 'success'
      });
      return A.admin.load(true).then(function () {
        A.refresh();
      });
    }).catch(function (err) {
      A.toast({
        title: 'Could not create the account',
        message: err && err.message ? err.message : 'Try a different username.',
        kind: 'error'
      });
    }).then(function () {
      if (button && button.isConnected) {
        button.disabled = false;
        button.innerHTML = original;
      }
    });
  }

  function resetPasswordForm(form) {
    if (!requireAdmin()) return;
    var userId = form.getAttribute('data-user-id');
    if (!userId) return;

    var password = field(form, 'password');
    if (!password || password.length < 8) {
      A.toast({
        title: 'Choose a new password',
        message: 'Use at least 8 characters.',
        kind: 'error'
      });
      return;
    }

    var button = form.querySelector('button[type="submit"]');
    var original = button ? button.innerHTML : '';
    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner spinner--sm"></span> Updating…';
    }

    return A.admin.resetPassword(userId, password).then(function (user) {
      form.reset();
      A.toast({
        title: 'Password updated',
        message: (user && user.username ? '@' + user.username : 'This learner') +
          ' can sign in with the new password. The current session stays valid until it expires.',
        kind: 'success'
      });
    }).catch(function (err) {
      A.toast({
        title: 'Could not reset the password',
        message: err && err.message ? err.message : 'Try again in a moment.',
        kind: 'error'
      });
    }).then(function () {
      if (button && button.isConnected) {
        button.disabled = false;
        button.innerHTML = original;
      }
    });
  }

  function assignSetsForm(form) {
    if (!requireAdmin()) return;
    var userId = form.getAttribute('data-user-id');
    if (!userId) return;

    var ids = Array.prototype.slice.call(form.querySelectorAll('input[name="setIds"]:checked')).map(function (input) {
      return input.value;
    });
    if (!ids.length) {
      A.toast({ title: 'Choose a set', message: 'Tick at least one set to assign to this account.', kind: 'error' });
      return;
    }

    var button = form.querySelector('button[type="submit"]');
    var original = button ? button.innerHTML : '';
    if (button) {
      button.disabled = true;
      button.innerHTML = '<span class="spinner spinner--sm"></span> Assigning…';
    }

    return A.admin.assignSets(userId, ids).then(function (data) {
      A.toast({
        title: 'Library assigned',
        message: A.plural(data && data.assigned ? data.assigned : ids.length, 'set') +
          ' will appear for this account on their next sync.',
        kind: 'success'
      });
      return A.admin.load(true).then(function () {
        A.refresh();
      });
    }).catch(function (err) {
      A.toast({
        title: 'Could not assign the library',
        message: err && err.message ? err.message : 'Press Sync now in the admin console, then try again.',
        kind: 'error'
      });
    }).then(function () {
      if (button && button.isConnected) {
        button.disabled = false;
        button.innerHTML = original;
      }
    });
  }

  function shuffleList(list) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    return list;
  }

  function startExam(form) {
    var setId = form.getAttribute('data-set-id');
    var set = A.getSet(setId);
    if (!set || !set.questions.length) {
      A.toast({ title: 'This set has no questions', message: 'Add or scan questions before starting a test.', kind: 'error' });
      return Promise.resolve();
    }

    var mode = field(form, 'mode') === 'practice' ? 'practice' : 'mock';
    var count = A.clamp(parseInt(field(form, 'count'), 10) || set.questions.length, 1, set.questions.length);
    var lang = field(form, 'lang') === 'ml' ? 'ml' : 'en';
    var pace = parseInt(field(form, 'pace'), 10);
    if (isNaN(pace) || pace < 10 || pace > 300) pace = 45;
    var shuffle = !!(form.elements.shuffle && form.elements.shuffle.checked);

    function build() {
      var questions = A.clone(set.questions);
      if (shuffle && questions.length > 1) shuffleList(questions);
      if (questions.length > count) questions = questions.slice(0, count);

      A.state.activeExam = {
        id: A.uid('exam'),
        setId: set.id,
        setTitle: set.title,
        titleMl: set.titleMl || '',
        subject: set.subject,
        mode: mode,
        lang: lang,
        startedAt: new Date().toISOString(),
        current: 0,
        questions: questions,
        responses: questions.map(function () { return null; }),
        flags: questions.map(function () { return false; }),
        timeLimitSec: mode === 'mock' ? questions.length * pace : null
      };
      examFinishing = false;
      A.save();
      A.go('#/exam/run');
      A.toast({
        title: mode === 'mock' ? 'Mock test started' : 'Practice started',
        message: questions.length + ' ' + (questions.length === 1 ? 'question' : 'questions') +
          (mode === 'mock' ? ' · ' + A.fmtMinutes(questions.length * pace) + ' on the clock' : ' · untimed'),
        kind: 'success'
      });
    }

    var active = A.state.activeExam;
    if (!active) {
      build();
      return Promise.resolve();
    }

    return A.confirm({
      title: 'Replace the open test?',
      message: 'You already have an unfinished ' + (active.mode === 'practice' ? 'practice run' : 'mock test') +
        ' on “' + active.setTitle + '”. Starting this test will discard it.',
      confirmText: 'Replace test',
      cancelText: 'Keep open test'
    }).then(function (ok) {
      if (ok) build();
    });
  }

  function deckProgressMap(value) {
    var out = {};
    if (Array.isArray(value)) {
      value.forEach(function (entry) {
        if (!entry || typeof entry !== 'object') return;
        var key = String(entry.key || '').trim();
        if (key) out[key] = entry;
      });
    } else if (value && typeof value === 'object') {
      out = value;
    }
    return out;
  }

  function deckPayload(source) {
    if (!source || typeof source !== 'object') {
      return { has: false, progress: null, session: null };
    }
    var deck = source.deck && typeof source.deck === 'object' ? source.deck : null;
    var rawProgress = source.deckProgress;
    var rawSession = source.deckSession;
    if (rawProgress === undefined && deck) {
      rawProgress = deck.progress !== undefined ? deck.progress : deck.deckProgress;
    }
    if (rawSession === undefined && deck) {
      rawSession = deck.session !== undefined ? deck.session : deck.deckSession;
    }
    var has = rawProgress !== undefined || rawSession !== undefined;
    return {
      has: has,
      progress: has ? A.normalizeDeckProgress(deckProgressMap(rawProgress)) : null,
      session: has ? A.normalizeDeckSession(rawSession) : null
    };
  }

  function handleDeckImportFile(file) {
    if (!requireAdmin()) return Promise.resolve();
    if (!file) return Promise.resolve();

    return A.readFileText(file).then(function (text) {
      var parsed;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        throw new Error('That file is not valid JSON. Choose a Padanam deck backup file.');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('That file does not look like a Padanam deck backup.');
      }

      var source = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
      var decks = deckPayload(source);
      if (!decks.has) {
        var isLibrary = Array.isArray(source.sets) || Array.isArray(source.attempts) ||
          (source.profile && typeof source.profile === 'object');
        throw new Error(isLibrary
          ? 'That is a library backup. Use “Import from a backup” to restore it.'
          : 'That file has no deck progress. Choose a file made with “Export deck backup”.');
      }

      var progress = decks.progress;
      var session = decks.session;
      var keys = Object.keys(progress);
      if (!keys.length && !session && source.kind !== 'deck-backup') {
        throw new Error('That file has no deck progress. Choose a file made with “Export deck backup”.');
      }
      var learned = keys.filter(function (key) {
        return progress[key].status === 'known';
      }).length;
      var roundCards = session ? session.keys.length : 0;

      return A.confirm({
        title: 'Import this deck backup?',
        message: '“' + file.name + '” has ' + A.plural(keys.length, 'deck card') + ' (' +
          A.plural(learned, 'learned card') + ')' +
          (session ? ' and a current round of ' + A.plural(roundCards, 'card') : ' and no current round') +
          '. Importing replaces this browser’s deck progress and current round. Your library, results and profile stay as they are.',
        confirmText: 'Import decks',
        danger: true
      }).then(function (ok) {
        if (!ok) return;

        A.state.deckProgress = progress;
        A.state.deckSession = session;
        A.save();
        if (A.sync && typeof A.sync.schedule === 'function') A.sync.schedule();
        A.refresh();
        A.toast({
          title: 'Deck backup imported',
          message: A.plural(keys.length, 'deck card') + ' restored' +
            (session ? ' with the current round.' : '.'),
          kind: 'success'
        });
      });
    });
  }

  function handleImportFile(file) {
    if (!requireAdmin()) return Promise.resolve();
    if (!file) return Promise.resolve();

    return A.readFileText(file).then(function (text) {
      var parsed;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        throw new Error('That file is not valid JSON. Choose a Padanam backup file.');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('That file does not look like a Padanam backup.');
      }

      var source = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
      var decks = deckPayload(source);
      var recognised = Array.isArray(source.sets) || Array.isArray(source.attempts) || (source.profile && typeof source.profile === 'object');
      if (!recognised) {
        throw new Error(decks.has
          ? 'That is a deck backup. Use “Import deck backup” to restore it.'
          : 'That file does not contain a Padanam library. Choose a backup made from Settings or Profile.');
      }

      var normalized = A.normalizeState(source);
      var includesDecks = decks.has;
      if (includesDecks) {
        normalized.deckProgress = decks.progress;
        normalized.deckSession = decks.session;
      } else {
        normalized.deckProgress = A.clone(A.state.deckProgress);
        normalized.deckSession = A.clone(A.state.deckSession);
      }
      var setCount = normalized.sets.length;
      var attemptCount = normalized.attempts.length;

      return A.confirm({
        title: 'Import this backup?',
        message: '“' + file.name + '” has ' + A.plural(setCount, 'set') + ' and ' + A.plural(attemptCount, 'attempt') +
          '. Importing replaces your current library, results and profile. ' +
          (includesDecks
            ? 'Deck progress from the file is restored too. '
            : 'Your deck progress stays in this browser. ') +
          'Your saved API keys stay in this browser.',
        confirmText: 'Import backup',
        danger: true
      }).then(function (ok) {
        if (!ok) return;

        var token = cloudToken();
        var previousSetIds = A.state.sets.map(function (set) { return set.id; });
        var previousAttemptIds = A.state.attempts.map(function (attempt) { return attempt.id; });

        normalized.settings.apiKey = A.state.settings.apiKey;
        normalized.settings.openaiKey = A.state.settings.openaiKey;
        normalized.activeExam = null;
        normalized.meta.seeded = true;
        normalized.meta.attemptsClearedAt = '';
        normalized.meta.profileUpdatedAt = new Date().toISOString();
        normalized.meta.syncEpochMs = Number(A.state.meta.syncEpochMs) || 0;
        normalized.meta.lastSyncAt = A.state.meta.lastSyncAt || '';
        A.state = normalized;

        if (A.sync) {
          if (token) {
            var importedSets = {};
            var importedAttempts = {};
            normalized.sets.forEach(function (set) { importedSets[set.id] = true; });
            normalized.attempts.forEach(function (attempt) { importedAttempts[attempt.id] = true; });
            previousSetIds.forEach(function (id) {
              if (!importedSets[id]) A.sync.noteDeletedSet(id);
            });
            previousAttemptIds.forEach(function (id) {
              if (!importedAttempts[id] && A.sync.noteDeletedAttempt) A.sync.noteDeletedAttempt(id);
            });
          } else {
            A.sync.clearTombstones();
          }
        }

        A.save();

        A.ui.library.q = '';
        A.ui.library.mainTopic = 'all';
        A.ui.library.subject = 'all';
        A.ui.library.source = 'all';
        A.ui.library.sort = 'recent';
        A.ui.setLang = null;
        A.ui.reviewFilter = 'all';
        views.scanClear();
        A.go('#/home');
        A.toast({
          title: 'Backup imported',
          message: A.plural(setCount, 'set') + ' and ' + A.plural(attemptCount, 'attempt') + ' restored.',
          kind: 'success'
        });

        if (!token) return;
        return A.sync.replaceCloud().then(function () {
          A.toast({ title: 'Cloud copy replaced', message: 'Neon now matches the imported backup.', kind: 'success' });
        }).catch(function (err) {
          noteCloudFallback();
          A.toast({
            title: 'Cloud copy not replaced',
            message: 'The backup is in this browser, but Neon could not be updated. Use Cloud backup → Sync now to retry. ' + syncErrorText(err),
            kind: 'error'
          });
        });
      });
    });
  }

  /* ── Events ──────────────────────────────────────────── */
  function onClick(event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var btn = target.closest('[data-action]');
    if (!btn) return;
    if (btn.disabled) return;

    var name = btn.getAttribute('data-action');
    var handler = actions[name];
    if (!handler) return;

    event.preventDefault();
    var job;
    try {
      job = handler(btn, event);
    } catch (err) {
      reportError(err);
      return;
    }
    if (job && typeof job.catch === 'function') job.catch(reportError);
  }

  function onSubmit(event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var form = target.closest('form[data-form]');
    if (!form) return;

    var kind = form.getAttribute('data-form');
    var handler = null;
    if (kind === 'set') handler = saveSetForm;
    else if (kind === 'question') handler = saveQuestionForm;
    else if (kind === 'profile') handler = saveProfileForm;
    else if (kind === 'settings') handler = saveSettingsForm;
    else if (kind === 'sync') handler = saveSyncForm;
    else if (kind === 'login') handler = loginForm;
    else if (kind === 'create-user') handler = createUserForm;
    else if (kind === 'reset-password') handler = resetPasswordForm;
    else if (kind === 'assign-sets') handler = assignSetsForm;
    else if (kind === 'bot-filters') handler = applyBotFilters;
    else if (kind === 'start-exam') handler = startExam;
    if (!handler) return;

    event.preventDefault();
    var job;
    try {
      job = handler(form);
    } catch (err) {
      reportError(err);
      return;
    }
    if (job && typeof job.catch === 'function') job.catch(reportError);
  }

  function onInput(event) {
    var target = event.target;
    if (!target || !target.matches) return;

    if (target.closest && target.closest('[data-provider-panel="pages"]')) {
      var pagesPanel = target.closest('[data-provider-panel="pages"]');
      pagesPanel.setAttribute('data-proxy-filled', '1');
    }

    if (target.matches('[data-library-search]')) {
      var value = target.value;
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () {
        A.ui.library.q = value;
        refreshLibraryUI();
      }, 120);
      return;
    }

    if (target.matches('[data-scan-field]')) {
      views.scanField(target.getAttribute('data-scan-field'), target.value);
    }
  }

  function onChange(event) {
    var target = event.target;
    if (!target || !target.matches) return;

    if (target.matches('[data-library-topic]')) {
      A.ui.library.mainTopic = target.value || 'all';
      refreshLibraryUI();
      return;
    }

    if (target.matches('[data-library-subject]')) {
      A.ui.library.subject = target.value || 'all';
      refreshLibraryUI();
      return;
    }

    if (target.matches('[data-library-sort]')) {
      A.ui.library.sort = target.value || 'recent';
      refreshLibraryUI();
      return;
    }

    if (target.matches('[data-scan-field]')) {
      views.scanField(target.getAttribute('data-scan-field'), target.value);
      return;
    }

    if (target.id === 'serverProvider') {
      var panel = target.form && target.form.querySelector('[data-provider-panel="pages"]');
      if (panel) panel.setAttribute('data-proxy-filled', '1');
      toggleServerBaseUrl(target.form);
      var status = document.getElementById('settingsProviderStatus');
      if (status) status.textContent = settingsStatusText(target.form, 'pages');
      return;
    }

    if (target.id === 'scanFiles' || target.id === 'scanCamera') {
      var files = Array.prototype.slice.call(target.files || []);
      target.value = '';
      if (files.length) {
        Promise.resolve(views.scanAddFiles(files)).catch(reportError);
      }
      return;
    }

    if (target.id === 'importDeckFile') {
      var deckFile = target.files && target.files[0];
      target.value = '';
      if (deckFile) handleDeckImportFile(deckFile).catch(reportError);
      return;
    }

    if (target.id === 'importFile') {
      var file = target.files && target.files[0];
      target.value = '';
      if (file) handleImportFile(file).catch(reportError);
      return;
    }

    if (target.id === 'answerSelect') {
      var form = target.form;
      var grid = form ? form.querySelector('.option-input-grid') : null;
      if (grid) {
        var answer = parseInt(target.value, 10);
        grid.querySelectorAll('.option-input').forEach(function (row, index) {
          row.classList.toggle('is-correct', index === answer);
        });
      }
    }
  }

  function onDeckKey(event) {
    if (document.body.classList.contains('modal-open')) return;
    var target = event.target;
    var tag = target && target.tagName ? target.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) return;
    if (!A.deck) return;

    var summary = A.deck.summary();
    var key = event.key;

    if (key === 'Escape') {
      event.preventDefault();
      A.go(A.deck.topicHref(current.params.topic));
      return;
    }
    if (!summary || summary.complete) return;

    if (key === 'ArrowLeft' || key === 'a' || key === 'A') {
      event.preventDefault();
      A.deck.sort('again');
      A.refresh();
      return;
    }
    if (key === 'ArrowRight' || key === 'd' || key === 'D') {
      event.preventDefault();
      A.deck.sort('gotit');
      A.refresh();
      return;
    }
    if (key === 'u' || key === 'U') {
      event.preventDefault();
      if (A.deck.undo()) A.refresh();
      return;
    }
    if (key === ' ' || key === 'Enter') {
      if (target && target.closest && target.closest('button, a, summary')) return;
      event.preventDefault();
      A.deck.reveal();
      A.refresh();
    }
  }

  function onKeydown(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!current) return;
    if (current.name === 'deckSession') {
      onDeckKey(event);
      return;
    }
    if (current.name !== 'exam') return;
    if (document.body.classList.contains('modal-open')) return;

    var target = event.target;
    var tag = target && target.tagName ? target.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) return;

    var key = event.key;
    if ((key === 'Enter' || key === ' ') && target && target.closest &&
        target.closest('button, a, summary, [role="button"]')) {
      return;
    }

    var exam = examOrNull();
    if (!exam) return;

    if (key === 'ArrowRight') {
      event.preventDefault();
      stepExam(1);
      return;
    }
    if (key === 'ArrowLeft') {
      event.preventDefault();
      stepExam(-1);
      return;
    }
    if (key === 'f' || key === 'F') {
      event.preventDefault();
      toggleExamFlag();
      return;
    }
    if (key === 'Enter') {
      event.preventDefault();
      if (exam.current < exam.questions.length - 1) stepExam(1);
      else submitExam();
      return;
    }
    if (/^[1-8]$/.test(key)) {
      var choice = parseInt(key, 10) - 1;
      var question = exam.questions[exam.current];
      if (question && choice < question.en.options.length) {
        event.preventDefault();
        chooseExamOption(choice);
      }
    }
  }

  /* ── Start ───────────────────────────────────────────── */
  async function init() {
    viewEl = document.getElementById('view');
    if (!viewEl) return;

    A.onRefresh = function () {
      render({ preserveScroll: true });
    };

    document.addEventListener('click', onClick);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) updateClock();
    });
    window.addEventListener('focus', updateClock);
    window.addEventListener('hashchange', function () {
      render({ routeChange: true });
    });

    if (A.auth) {
      try {
        await A.auth.boot();
      } catch (err) {
        console.error('Padanam auth error', err);
      }
    }

    render({ routeChange: true });
    clock = window.setInterval(updateClock, 1000);

    if (A.sync && typeof A.sync.reload === 'function') A.sync.reload();
    if (A.sync && typeof A.sync.start === 'function') A.sync.start();

    if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () {
          /* Offline caching is a bonus; the app still works online without it. */
        });
      });
    }
  }

  init();
})();
