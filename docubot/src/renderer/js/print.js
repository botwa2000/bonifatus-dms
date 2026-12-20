// Lays out the pages of one document for printing: #<doc>/<version>/<pages>/<l|p>
(async () => {
  const m = /^#(\d{1,15})\/(\d{1,7})\/(\d{1,4})\/[lp]$/.exec(location.hash);
  if (!m) return;
  let failed = false;
  for (let i = 0; i < Number(m[3]); i++) {
    const page = document.createElement('div');
    page.className = 'page';
    const img = document.createElement('img');
    img.alt = '';
    page.append(img);
    document.body.append(page);
    await new Promise((done) => {
      img.onload = done;
      img.onerror = () => {
        failed = true; // never print a document with silently missing pages
        done();
      };
      img.src = `dv://page/${m[1]}/${m[2]}/${i}?w=1800`;
    });
  }
  document.title = failed ? 'failed' : 'ready';
})();
