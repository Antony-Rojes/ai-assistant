(function () {
  "use strict";

  const { apiFetch, openAuthPdf, el, clear, toast } = window.LawLensAPI;

  let currentPdfUrl = null;
  let currentPdfPage = 1;

  function renderHighlighted(container, text, quote) {
    const full = String(text || "");
    const rawQuote = String(quote || "").trim().replace(/^"+|"+$/g, "").trim();
    if (!rawQuote) {
      container.appendChild(document.createTextNode(full));
      return;
    }

    const parts = rawQuote.split(/\.\.\.|\u2026/).map(function (p) { return p.trim(); }).filter(Boolean);
    const lowFull = full.toLowerCase();
    let cursor = 0;

    for (let i = 0; i < parts.length; i++) {
      const needle = parts[i].toLowerCase();
      const idx = lowFull.indexOf(needle, cursor);
      if (idx === -1) continue;
      if (idx > cursor) {
        container.appendChild(document.createTextNode(full.slice(cursor, idx)));
      }
      container.appendChild(el("mark", { className: "quote-hl", text: full.slice(idx, idx + parts[i].length) }));
      cursor = idx + parts[i].length;
    }

    if (cursor < full.length) {
      container.appendChild(document.createTextNode(full.slice(cursor)));
    }
  }

  function closeDrawer() {
    const drawer = document.getElementById("sourceDrawer");
    const scrim = document.getElementById("drawerScrim");
    if (drawer) drawer.hidden = true;
    if (scrim) scrim.hidden = true;
  }

  async function openSource(matterId, chunkId, quote) {
    const drawer = document.getElementById("sourceDrawer");
    const scrim = document.getElementById("drawerScrim");
    const title = document.getElementById("drawerTitle");
    const meta = document.getElementById("drawerMeta");
    const body = document.getElementById("drawerBody");
    const openBtn = document.getElementById("drawerOpenPdf");
    if (!drawer || !scrim || !body) return;

    drawer.hidden = false;
    scrim.hidden = false;
    title.textContent = "Loading passage...";
    meta.textContent = chunkId;
    clear(body);
    body.appendChild(el("div", { className: "inline-note", text: "Retrieving exact passage from matter vault." }));

    try {
      const data = await apiFetch(
        "/api/matters/" + encodeURIComponent(matterId) + "/chunks/" + encodeURIComponent(chunkId)
      );
      title.textContent = data.filename || data.doc_id;
      meta.textContent =
        data.chunk.chunk_id +
        " · Page " + data.chunk.page +
        " · Paragraph " + data.chunk.paragraph +
        " · " + (data.chunk.source === "ocr" ? "OCR scan" : "PDF text");
      currentPdfUrl =
        "/api/matters/" +
        encodeURIComponent(matterId) +
        "/documents/" +
        encodeURIComponent(data.doc_id) +
        "/pdf";
      currentPdfPage = data.chunk.page || 1;
      if (openBtn) openBtn.disabled = false;

      clear(body);

      if (quote) {
        body.appendChild(
          el("div", { className: "inline-note" }, [
            "Highlighted verbatim quote: ",
            el("span", { className: "serif", style: { fontStyle: "italic", color: "var(--ink)" }, text: '"' + quote + '"' }),
          ])
        );
      }

      if (data.before) {
        body.appendChild(
          el("div", { className: "passage-card" }, [
            el("div", { className: "passage-card-label", text: "Preceding · " + data.before.chunk_id }),
            data.before.text,
          ])
        );
      }

      const targetCard = el("div", { className: "passage-card is-target" }, [
        el("div", { className: "passage-card-label", text: "Cited passage · " + data.chunk.chunk_id + " (Page " + data.chunk.page + ")" }),
      ]);
      const textWrap = el("div");
      renderHighlighted(textWrap, data.chunk.text, quote);
      targetCard.appendChild(textWrap);
      body.appendChild(targetCard);

      if (data.after) {
        body.appendChild(
          el("div", { className: "passage-card" }, [
            el("div", { className: "passage-card-label", text: "Following · " + data.after.chunk_id }),
            data.after.text,
          ])
        );
      }
    } catch (err) {
      title.textContent = "Source unavailable";
      clear(body);
      body.appendChild(el("div", { className: "form-error", text: err.message }));
      if (openBtn) openBtn.disabled = true;
      toast(err.message, "error");
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    const closeBtn = document.getElementById("drawerClose");
    const scrim = document.getElementById("drawerScrim");
    const openPdfBtn = document.getElementById("drawerOpenPdf");
    if (closeBtn) closeBtn.addEventListener("click", closeDrawer);
    if (scrim) scrim.addEventListener("click", closeDrawer);
    if (openPdfBtn) {
      openPdfBtn.addEventListener("click", function () {
        if (!currentPdfUrl) return;
        openAuthPdf(currentPdfUrl, currentPdfPage).catch(function (err) {
          toast(err.message, "error");
        });
      });
    }
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") closeDrawer();
    });
  });

  window.LawLensSource = {
    openSource: openSource,
    closeDrawer: closeDrawer,
  };
})();
