(function () {
  var doc = document;
  var root = doc.documentElement;
  var FAMILY = 'Material Symbols Outlined';
  var SPEC = '24px "' + FAMILY + '"';

  function show() {
    root.classList.add('fonts-loaded');
  }

  function iconFontReady() {
    if (!doc.fonts || !doc.fonts.forEach) return false;
    var found = false;
    var ready = true;
    doc.fonts.forEach(function (face) {
      var family = String(face.family || '').replace(/["']/g, '').trim();
      if (family === FAMILY) {
        found = true;
        if (face.status !== 'loaded') ready = false;
      }
    });
    return found && ready;
  }

  if (!doc.fonts || !doc.fonts.load) {
    show();
    return;
  }

  function attempt(remaining) {
    doc.fonts.load(SPEC, 'home automation tune error_outline schedule')
      .then(function () {
        if (iconFontReady()) {
          show();
        } else if (remaining > 0) {
          setTimeout(function () { attempt(remaining - 1); }, 250);
        } else {
          show();
        }
      })
      .catch(function () {
        if (remaining > 0) {
          setTimeout(function () { attempt(remaining - 1); }, 250);
        } else {
          show();
        }
      });
  }

  attempt(80);
  setTimeout(show, 30000);
})();
