package com.tzerone.notes

/**
 * WebView cannot save `blob:` downloads. The web app exports notes with
 * `<a download href="blob:...">` (jsPDF's save() and the .txt export). This shim catches
 * those clicks and hands the bytes to the native bridge, which writes them to Downloads.
 * script.js itself is not modified.
 */
object DownloadShim {
    val JS = """
(function(){
  if (window.__tzDownloadShim) return;
  window.__tzDownloadShim = true;

  function handle(a){
    try{
      if (!a || !a.hasAttribute || !a.hasAttribute('download')) return false;
      var href = a.href || '';
      if (href.indexOf('blob:') !== 0 && href.indexOf('data:') !== 0) return false;
      var name = a.getAttribute('download') || 'download';
      fetch(href).then(function(r){ return r.blob(); }).then(function(blob){
        var fr = new FileReader();
        fr.onloadend = function(){
          var res = String(fr.result || '');
          var b64 = res.substring(res.indexOf(',') + 1);
          window.TZNative.saveFile(name, blob.type || '', b64);
        };
        fr.readAsDataURL(blob);
      });
      return true;
    }catch(e){ return false; }
  }

  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){
    if (handle(this)) return;
    return origClick.apply(this, arguments);
  };

  var origDispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(ev){
    if (this instanceof HTMLAnchorElement && ev && ev.type === 'click' && handle(this)) return true;
    return origDispatch.apply(this, arguments);
  };
})();
""".trimIndent()
}
