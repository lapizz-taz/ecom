/* Fullfilio Connect: checkout protection helpers. The decisions are made on the
 * server; this only tells the server that a person typed or tapped on the
 * checkout, and shows a hint under the phone field before the order is sent. */
(function () {
  'use strict'
  var cfg = window.ffcProtect || {}

  // --- a real person on the page ---
  if (cfg.humanUrl) {
    var sent = false
    var mark = function () {
      if (sent) return
      sent = true
      ;['keydown', 'pointerdown', 'touchstart'].forEach(function (t) { document.removeEventListener(t, mark, true) })
      try {
        fetch(cfg.humanUrl, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'h=1' })
      } catch (e) { /* the server decides; nothing to do here */ }
    }
    ;['keydown', 'pointerdown', 'touchstart'].forEach(function (t) { document.addEventListener(t, mark, true) })
  }

  // --- Cloudflare Turnstile on the block checkout ---
  // The classic checkout gets the widget from PHP. The block checkout has no hook by the
  // button, so the widget is drawn above it here and its token goes with the order as this
  // plugin's extension data (checked on the server like the classic form's).
  if (cfg.turnstile && window.wp && window.wp.data) blocksTurnstile(cfg.turnstile)

  function blocksTurnstile(sitekey) {
    var STORE = 'wc/store/checkout'
    var box = null
    var widget = null
    function setToken(token) {
      try {
        var d = window.wp.data.dispatch(STORE)
        var set = d && (d.setExtensionData || d.__internalSetExtensionData)
        if (set) set('ffc-protect', { turnstile: token || null })
      } catch (e) { /* the server refuses or flags an order without a token */ }
    }
    function render() {
      if (!window.turnstile || !box || widget !== null) return
      widget = window.turnstile.render(box, {
        sitekey: sitekey,
        callback: function (t) { setToken(t) },
        'expired-callback': function () { setToken(null) },
        'error-callback': function () { setToken(null) }
      })
    }
    function place() {
      if (box && document.body.contains(box)) return
      var button = document.querySelector('.wc-block-components-checkout-place-order-button')
      if (!button) return
      var row = button.closest('.wc-block-checkout__actions') || button.parentElement
      box = document.createElement('div')
      box.className = 'ffc-turnstile'
      box.style.margin = '12px 0'
      row.parentElement.insertBefore(box, row)
      widget = null
      render()
    }
    window.ffcTurnstileReady = render
    var s = document.createElement('script')
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=ffcTurnstileReady'
    s.async = true
    document.head.appendChild(s)
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true })
    place()
    // A token works once: after each try to place the order, ask for a new one.
    var busy = false
    window.wp.data.subscribe(function () {
      var sel = window.wp.data.select(STORE)
      if (!sel || !sel.isProcessing) return
      var now = sel.isProcessing()
      if (busy && !now && widget !== null && window.turnstile) {
        setToken(null)
        window.turnstile.reset(widget)
      }
      busy = now
    })
  }

  // --- phone hint (same rule as the server) ---
  if (!cfg.phoneCheck) return
  function normalize(v) {
    var d = String(v || '').replace(/\D/g, '')
    if (d.indexOf('00880') === 0) d = d.slice(2)
    if (d.indexOf('880') === 0) d = '0' + d.slice(3)
    else if (d.length === 10 && d[0] === '1') d = '0' + d
    return /^01[3-9]\d{8}$/.test(d) ? d : null
  }
  function hint(input) {
    var id = 'ffc-phone-hint'
    var box = document.getElementById(id)
    var ok = !input.value || normalize(input.value)
    if (ok) { if (box) box.remove(); return }
    if (!box) {
      box = document.createElement('small')
      box.id = id
      box.setAttribute('role', 'alert')
      box.style.cssText = 'display:block;color:#b32d2e;margin-top:4px'
      input.insertAdjacentElement('afterend', box)
    }
    box.textContent = cfg.phoneMessage || 'Please enter a valid Bangladeshi mobile number, for example 01712345678.'
  }
  document.addEventListener('focusout', function (e) {
    var t = e.target
    if (t && t.tagName === 'INPUT' && /(^|[-_])phone$/.test(t.id || '')) hint(t)
  }, true)
})()
