(function () {
  "use strict";

  let authToken = null;
  let onUnauthorized = null;

  function setToken(token) {
    authToken = token || null;
  }

  function getToken() {
    return authToken;
  }

  function setUnauthorizedHandler(fn) {
    onUnauthorized = fn;
  }

  function authHeaders(extra) {
    const h = Object.assign({}, extra || {});
    if (authToken) h["Authorization"] = "Bearer " + authToken;
    return h;
  }

  async function apiFetch(url, options) {
    const opts = Object.assign({}, options || {});
    opts.headers = authHeaders(opts.headers);
    if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData)) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    let data = null;
    try {
      data = await res.json();
    } catch (_err) {
      data = null;
    }
    if (res.status === 401 && onUnauthorized && !url.includes("/api/auth/login")) {
      onUnauthorized();
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || ("Request failed (" + res.status + ")"));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function apiUpload(url, file) {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(url, {
      method: "POST",
      headers: authHeaders(),
      body: fd,
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_err) {
      data = null;
    }
    if (res.status === 401 && onUnauthorized) {
      onUnauthorized();
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || ("Upload failed (" + res.status + ")"));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function fetchAuthBlob(url) {
    const res = await fetch(url, { headers: authHeaders() });
    if (res.status === 401 && onUnauthorized) {
      onUnauthorized();
    }
    if (!res.ok) {
      let msg = "Download failed (" + res.status + ")";
      try {
        const j = await res.json();
        if (j && j.error) msg = j.error;
      } catch (_err) {
        // ignore
      }
      throw new Error(msg);
    }
    return res.blob();
  }

  async function downloadAuthFile(url, fallbackName) {
    const blob = await fetchAuthBlob(url);
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = fallbackName || "document";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(objUrl); }, 2500);
  }

  async function openAuthPdf(url, pageNum) {
    const blob = await fetchAuthBlob(url);
    const objUrl = URL.createObjectURL(blob);
    const target = pageNum ? objUrl + "#page=" + encodeURIComponent(String(pageNum)) : objUrl;
    const modalTitle = document.getElementById("modalTitle");
    const modalBody = document.getElementById("modalBody");
    const modalScrim = document.getElementById("modalScrim");
    const modalDialog = document.getElementById("modalDialog");
    if (!modalScrim || !modalBody || !modalTitle || !modalDialog) {
      URL.revokeObjectURL(objUrl);
      return;
    }
    modalDialog.style.width = "min(960px, 100%)";
    modalTitle.textContent = "Original PDF" + (pageNum ? " — Page " + pageNum : "");
    clear(modalBody);

    const bar = el("div", { className: "modal-actions", style: { justifyContent: "space-between", paddingTop: "0", marginBottom: "10px" } }, [
      el("span", { className: "inline-note", text: "Authenticated copy served from the active matter vault." }),
      el("a", {
        className: "btn btn-outline btn-sm",
        href: objUrl,
        download: "case-document.pdf",
        text: "Save PDF",
      }),
    ]);

    const frame = el("iframe", {
      src: target,
      title: "Original PDF document",
      style: {
        width: "100%",
        height: "70vh",
        border: "1px solid var(--border)",
        borderRadius: "6px",
        background: "#fff",
      },
    });
    modalBody.appendChild(bar);
    modalBody.appendChild(frame);
    modalScrim.hidden = false;

    const cleanup = function () {
      URL.revokeObjectURL(objUrl);
      modalDialog.style.width = "";
      modalScrim.removeEventListener("lawlens:modal-closed", cleanup);
    };
    modalScrim.addEventListener("lawlens:modal-closed", cleanup);
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        const v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === "className") {
          node.className = v;
        } else if (k === "text") {
          node.textContent = String(v);
        } else if (k === "style" && typeof v === "object") {
          Object.assign(node.style, v);
        } else if (k.startsWith("on") && typeof v === "function") {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k === "checked" || k === "disabled" || k === "selected" || k === "hidden") {
          node[k] = Boolean(v);
        } else if (k === "href") {
          const s = String(v);
          if (/^(https?:|blob:)/i.test(s)) {
            node.setAttribute("href", s);
          }
        } else {
          node.setAttribute(k, String(v));
        }
      });
    }
    if (Array.isArray(children)) {
      children.forEach(function (c) {
        if (c === null || c === undefined || c === false) return;
        node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
      });
    } else if (typeof children === "string") {
      node.appendChild(document.createTextNode(children));
    } else if (children instanceof Node) {
      node.appendChild(children);
    }
    return node;
  }

  function svgIcon(paths, size) {
    const ns = "http://www.w3.org/2000/svg";
    const s = size || 15;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(s));
    svg.setAttribute("height", String(s));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    paths.forEach(function (d) {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    });
    return svg;
  }

  function toast(message, kind) {
    const region = document.getElementById("toastRegion");
    if (!region) return;
    const cls = "toast" + (kind === "error" ? " is-error" : kind === "ok" ? " is-ok" : "");
    const item = el("div", { className: cls, role: "status", text: message });
    region.appendChild(item);
    setTimeout(function () { item.remove(); }, kind === "error" ? 5000 : 3200);
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch (_err) {
      return String(iso);
    }
  }

  function humanStatus(s) {
    const map = {
      intake: "Intake",
      readiness_checked: "Readiness checked",
      drafting: "Drafting",
      awaiting_approval: "Awaiting approval",
      approved: "Approved",
      archived: "Archived",
    };
    return map[s] || String(s || "Open");
  }

  function humanRole(r) {
    return r === "signing_advocate" ? "Signing Advocate" : "Junior Advocate";
  }

  function humanKey(k) {
    return String(k || "")
      .replace(/_\d+$/, "")
      .replace(/_/g, " ")
      .replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }

  function isSafeHttpUrl(raw) {
    if (!raw) return false;
    try {
      const u = new URL(raw);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch (_err) {
      return false;
    }
  }

  window.LawLensAPI = {
    setToken: setToken,
    getToken: getToken,
    setUnauthorizedHandler: setUnauthorizedHandler,
    apiFetch: apiFetch,
    apiUpload: apiUpload,
    downloadAuthFile: downloadAuthFile,
    openAuthPdf: openAuthPdf,
    el: el,
    clear: clear,
    svgIcon: svgIcon,
    toast: toast,
    fmtDate: fmtDate,
    humanStatus: humanStatus,
    humanRole: humanRole,
    humanKey: humanKey,
    isSafeHttpUrl: isSafeHttpUrl,
  };
})();
