/* VelaOra shared behaviour: header, menu, lead forms, one gentle popup. */
(function () {
  var FORMSPREE = 'https://formspree.io/f/mrevbyoa';
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function track(name, params) { if (typeof gtag === 'function') gtag('event', name, params || {}); }

  /* Header shadow */
  var header = document.getElementById('vo-header');
  if (header) window.addEventListener('scroll', function () { header.classList.toggle('is-scrolled', window.scrollY > 10); }, { passive: true });

  /* Topics dropdown */
  var vodds = [].slice.call(document.querySelectorAll('.vo-dd'));
  var canHover = function () { return window.matchMedia('(hover:hover)').matches; };
  vodds.forEach(function (dd) {
    var btn = dd.querySelector('.vo-dd-btn'), timer = null;
    function set(open) { clearTimeout(timer); dd.classList.toggle('open', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
    function closeOthers() { vodds.forEach(function (o) { if (o !== dd && o._voSet) o._voSet(false); }); }
    dd._voSet = set;
    btn.addEventListener('click', function (e) { e.stopPropagation(); closeOthers(); set(canHover() ? true : !dd.classList.contains('open')); });
    dd.addEventListener('mouseenter', function () { if (canHover()) { closeOthers(); set(true); } });
    dd.addEventListener('mouseleave', function () { if (canHover()) { clearTimeout(timer); timer = setTimeout(function () { set(false); }, 350); } });
    document.addEventListener('click', function (e) { if (!dd.contains(e.target)) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') set(false); });
  });

  /* Mobile drawer */
  var burger = document.querySelector('.vo-burger'), drawer = document.getElementById('vo-drawer');
  if (burger && drawer) burger.addEventListener('click', function () {
    var open = !drawer.classList.contains('open');
    drawer.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.style.overflow = open ? 'hidden' : '';
  });

  /* Mark current page in nav */
  var here = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  document.querySelectorAll('.vo-nav > a, .vo-dd-menu a').forEach(function (a) {
    if (a.getAttribute('href') === here) a.setAttribute('aria-current', 'page');
  });

  /* Old one-page anchors (e.g. velaora.co.nz/#wellness-club in old posts) now go to the new pages */
  if (here === '/' && location.hash) {
    var map = { '#perimenopause': '/perimenopause', '#menopause': '/menopause', '#fertility': '/fertility', '#anxiety': '/anxiety',
      '#separation': '/separation', '#articles': '/articles', '#wellness-club': '/wellness-club', '#wellness': '/wellness-club',
      '#about': '/about', '#contact': '/about#contact', '#news': '/resources', '#resources': '/resources' };
    if (map[location.hash]) location.replace(map[location.hash]);
    else if (location.hash === '#subscribe') setTimeout(function () { var f = document.querySelector('.vo-footer-band'); if (f) f.scrollIntoView(); }, 50);
  }

  /* Lead forms (GP guide, quiz): send to Formspree, then unlock the guide */
  document.querySelectorAll('form[data-vo-lead]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('button[type=submit]'), msg = form.parentNode.querySelector('.vo-msg');
      var label = btn.textContent; btn.disabled = true; btn.textContent = 'Sending…';
      var data = new FormData(form);
      data.append('source', form.getAttribute('data-vo-lead'));
      data.append('page', location.pathname);
      if (data.get('suggestion')) track('review_suggestion', { term: String(data.get('suggestion')).slice(0, 40) });
      if (!data.get('_subject')) data.append('_subject', 'New VelaOra signup: ' + form.getAttribute('data-vo-lead'));
      fetch(FORMSPREE, { method: 'POST', body: data, headers: { Accept: 'application/json' } }).then(function (r) {
        if (!r.ok) throw new Error('bad');
        if (['suggest', 'question', 'separation-question', 'separation-full-guide', 'separation-list'].indexOf(form.getAttribute('data-vo-lead')) < 0) { store('velaora_gp_unlocked', '1'); store('vo_subscribed', '1'); }
        track('generate_lead', { source: form.getAttribute('data-vo-lead') });
        var after = form.getAttribute('data-vo-after');
        if (after === 'restora') { store('restora_access', '1'); location.href = '/restora.html'; return; }
        if (after === 'separation-guide') { location.href = '/separation-guide'; return; }
        if (after === 'stay') {
          var ok = form.getAttribute('data-vo-ok');
          if (ok && msg) { msg.className = 'vo-msg ok'; msg.textContent = ok; form.style.display = 'none'; }
          form.dispatchEvent(new CustomEvent('vo:done')); return;
        }
        location.href = '/gp-guide#guide';
      }).catch(function () {
        btn.disabled = false; btn.textContent = label;
        if (msg) { msg.className = 'vo-msg err'; msg.textContent = 'Sorry, that didn\'t send. Please try again.'; }
      });
    });
  });

  /* Newsletter + other forms: analytics only */
  document.querySelectorAll('form[data-vo-track]').forEach(function (f) {
    f.addEventListener('submit', function () { store('vo_subscribed', '1'); track('newsletter_signup', { location: f.getAttribute('data-vo-track') }); });
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href*="iherb.com"], a[href*="rcode="]');
    if (a) track('affiliate_click', { link_url: a.href });
    var ev = e.target.closest && e.target.closest('[data-vo-event]');
    if (ev) track(ev.getAttribute('data-vo-event'), { location: ev.getAttribute('data-vo-where') || here });
  });

  /* Newsletter sign-up, on VelaOra itself.
     Every .vo-substack box (footer, popup, articles, quizzes) becomes our own form, so readers never leave
     the site or see Substack's pledge/payment and app screens. The email goes to Substack's free list through
     a hidden frame, and a backup copy goes to Formspree so no sign-up is ever lost. No JavaScript = old embed stays. */
  var SUBSTACK_FREE = 'https://velaora.substack.com/api/v1/free?nojs=true', subN = 0;
  function buildSignup(box) {
    if (box.getAttribute('data-vo-built')) return;
    box.setAttribute('data-vo-built', '1');
    var n = ++subN, frame = 'vo-sub-frame-' + n, dark = !!box.closest('.vo-footer-band');
    box.innerHTML =
      '<form class="vo-form vo-signup" method="post" action="' + SUBSTACK_FREE + '" target="' + frame + '" novalidate>' +
        '<input type="email" name="email" placeholder="Your email" aria-label="Your email" autocomplete="email" required>' +
        '<input type="hidden" name="first_url" value="' + location.href.replace(/"/g, '') + '">' +
        '<input type="hidden" name="first_referrer" value="' + (document.referrer || '').replace(/"/g, '') + '">' +
        '<button type="submit" class="vo-btn vo-btn-gold">Join free</button>' +
      '</form>' +
      '<p class="vo-msg" role="status" aria-live="polite"></p>' +
      '<p class="vo-fine vo-signup-note">Free, always. No payment, no app. One honest email at a time from Sarah, and you can unsubscribe any time.</p>' +
      '<iframe name="' + frame + '" title="Sign-up" aria-hidden="true" tabindex="-1" style="display:none"></iframe>';
    if (dark) box.classList.add('vo-signup-dark');
    var form = box.querySelector('form'), input = form.querySelector('input[type=email]'),
        msg = box.querySelector('.vo-msg'), note = box.querySelector('.vo-signup-note');
    form.addEventListener('submit', function (e) {
      var email = input.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        e.preventDefault(); msg.className = 'vo-msg err'; msg.textContent = 'Please check your email address.'; input.focus(); return;
      }
      // Let the form post into the hidden frame (the Substack subscription), then keep a backup copy.
      var d = new FormData();
      d.append('email', email); d.append('_subject', 'New VelaOra newsletter sign-up');
      d.append('source', 'newsletter'); d.append('page', location.pathname);
      fetch(FORMSPREE, { method: 'POST', body: d, headers: { Accept: 'application/json' } }).catch(function () {});
      store('vo_subscribed', '1');
      track('newsletter_signup', { location: here }); track('generate_lead', { source: 'newsletter' });
      setTimeout(function () {
        form.style.display = 'none'; note.style.display = 'none';
        msg.className = 'vo-msg ok';
        msg.innerHTML = 'You\'re in. Welcome! Your first email from Sarah is on its way. ' +
          'If you can\'t see it, check Promotions or spam. While you wait, <a href="/perimenopause-symptoms-checklist-nz">grab the free symptoms checklist</a>.';
        box.dispatchEvent(new CustomEvent('vo:subscribed', { bubbles: true }));
      }, 400);
    });
  }
  document.querySelectorAll('.vo-substack').forEach(buildSignup);
  if (window.MutationObserver) new MutationObserver(function (list) {
    list.forEach(function (m) { m.addedNodes.forEach(function (el) {
      if (el.nodeType !== 1) return;
      if (el.classList.contains('vo-substack')) buildSignup(el);
      el.querySelectorAll && el.querySelectorAll('.vo-substack').forEach(buildSignup);
    }); });
  }).observe(document.body, { childList: true, subtree: true });

  /* Scheduled articles: cards stay hidden until their release date (NZ time) */
  var todayNZ = (function () {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date()); }
    catch (e) { return new Date().toISOString().slice(0, 10); }
  })();
  document.querySelectorAll('.vo-card[data-release]').forEach(function (c) {
    if (c.getAttribute('data-release') > todayNZ) { c.classList.add('vo-unreleased'); c.style.display = 'none'; }
  });
  document.querySelectorAll('.vo-grid[data-limit]').forEach(function (g) {
    var n = parseInt(g.getAttribute('data-limit'), 10), shown = 0;
    g.querySelectorAll('.vo-card').forEach(function (c) {
      if (c.classList.contains('vo-unreleased')) return;
      if (shown >= n) c.style.display = 'none'; else shown++;
    });
  });

  /* Site search box (homepage): live suggestions from /search-index.json */
  document.querySelectorAll('form.vo-sitesearch').forEach(function (form) {
    var input = form.querySelector('input'), box = form.querySelector('.vo-sitesearch-results'), index = null, timer;
    function load(cb) {
      if (index) return cb();
      fetch('/search-index.json').then(function (r) { return r.json(); }).then(function (d) {
        index = d.filter(function (i) { return !i.r || i.r <= todayNZ; }); cb();
      }).catch(function () { index = []; cb(); });
    }
    function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function show() {
      var t = input.value.trim().toLowerCase();
      if (t.length < 2) { box.hidden = true; return; }
      var words = t.split(/\s+/);
      var hits = index.map(function (i) {
        var hay = (i.t + ' ' + i.d + ' ' + i.k).toLowerCase(), score = 0;
        words.forEach(function (w) { if (hay.indexOf(w) > -1) score += (i.t.toLowerCase().indexOf(w) > -1 ? 3 : 1); else score -= 5; });
        return { i: i, s: score };
      }).filter(function (h) { return h.s > 0; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 6);
      box.innerHTML = hits.length ? hits.map(function (h) {
        return '<a href="' + esc(h.i.u) + '"><span>' + esc(h.i.k) + '</span><strong>' + esc(h.i.t) + '</strong></a>';
      }).join('') + '<a class="vo-sitesearch-all" href="/articles?q=' + encodeURIComponent(input.value.trim()) + '">See all results for "' + esc(input.value.trim()) + '" →</a>'
        : '<p>Nothing yet for that. <a href="/questions#ask">Ask Sarah</a> and it might be her next article.</p>';
      box.hidden = false;
    }
    input.addEventListener('input', function () { load(show); clearTimeout(timer); timer = setTimeout(function () { if (input.value.trim().length > 2) track('search', { search_term: input.value.trim(), location: 'home' }); }, 1500); });
    input.addEventListener('focus', function () { load(function () {}); });
    document.addEventListener('click', function (e) { if (!form.contains(e.target)) box.hidden = true; });
  });

  /* One gentle popup: never mid-read. Shows on exit intent (desktop) or when you reach the end of a page (mobile).
     Not on quiz, guide or separation pages. At most once every 14 days, never after signing up. */
  var pop = document.getElementById('vo-pop');
  var skip = /^\/(quiz|find-your-people|what-to-do|gp-guide|separation|privacy|terms|restora)/.test(here);
  var last = parseInt(store('vo_pop_seen') || '0', 10);
  var recently = Date.now() - last < 14 * 864e5;
  if (pop && !skip && !recently && !store('vo_subscribed') && !store('velaora_gp_unlocked')) {
    var shown = false, armed = false;
    setTimeout(function () { armed = true; }, 12000);
    function show(why) {
      if (shown || !armed) return; shown = true;
      pop.classList.add('open'); store('vo_pop_seen', String(Date.now())); track('popup_shown', { trigger: why });
    }
    document.addEventListener('mouseout', function (e) { if (!e.relatedTarget && e.clientY < 8) show('exit'); });
    window.addEventListener('scroll', function () {
      var h = document.documentElement;
      if ((h.scrollTop + window.innerHeight) / h.scrollHeight > 0.9) show('end_of_page');
    }, { passive: true });
  }
  function closePop() { if (pop) pop.classList.remove('open'); }
  if (pop) {
    pop.addEventListener('click', function (e) { if (e.target === pop) closePop(); });
    pop.querySelector('.vo-pop-x').addEventListener('click', closePop);
    pop.querySelector('.vo-pop-no').addEventListener('click', closePop);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePop(); });
  }
})();
