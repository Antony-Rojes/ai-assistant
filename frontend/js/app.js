(function () {
  "use strict";

  const {
    setToken,
    setUnauthorizedHandler,
    apiFetch,
    apiUpload,
    downloadAuthFile,
    openAuthPdf,
    el,
    clear,
    svgIcon,
    toast,
    fmtDate,
    humanStatus,
    humanRole,
    humanKey,
    isSafeHttpUrl,
  } = window.LawLensAPI;

  const { openSource, closeDrawer } = window.LawLensSource;

  const state = {
    setupRequired: false,
    chamber: null,
    member: null,
    matters: [],
    openMatters: 0,
    openMatterCap: 25,
    activeMatter: null,
    view: "files", // files | readiness | factors | events | worksheet | questions | audit | law | chamber
    filingTypes: [
      { id: "bail_application", label: "Bail Application", shortLabel: "Bail", description: "Regular bail application." },
      { id: "anticipatory_bail", label: "Anticipatory Bail", shortLabel: "Ant. Bail", description: "Pre-arrest bail application." },
      { id: "legal_notice", label: "Legal Notice", shortLabel: "Notice", description: "Formal legal notice." },
      { id: "affidavit", label: "Affidavit", shortLabel: "Affidavit", description: "Sworn factual affidavit." },
      { id: "appeal", label: "Criminal Appeal", shortLabel: "Appeal", description: "Appeal memorandum." },
    ],
    lawTexts: [],
    lawFilter: "",
    chamberMembers: [],
    chamberSeatsUsed: 0,
    chamberSeatLimit: 5,
    chamberAudit: [],
    editingSentenceId: null,
    auditFilter: "",
    busy: false,
    lastInviteToken: null,
  };

  const ICONS = {
    files: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6"],
    readiness: ["M9 11l3 3L22 4", "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"],
    factors: ["M12 2 2 7l10 5 10-5-10-5z", "M2 17l10 5 10-5", "M2 12l10 5 10-5"],
    events: ["M3 12h4l3-7 4 14 3-7h4"],
    worksheet: ["M4 6h16M4 12h16M4 18h10"],
    questions: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
    audit: ["M12 8v4l3 3", "M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0"],
    law: ["M4 19.5V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14.5", "M8 7h8M8 11h6"],
    chamber: ["M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8", "M23 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75"],
  };

  function filingLabel(typeId) {
    const found = state.filingTypes.find(function (t) { return t.id === typeId; });
    return found ? found.label : "Bail Application";
  }

  function isAdvocate() {
    return state.member && state.member.role === "signing_advocate";
  }

  function closeMobileSidebar() {
    const sb = document.getElementById("sidebar");
    const sc = document.getElementById("sidebarScrim");
    if (sb) sb.classList.remove("is-open");
    if (sc) sc.hidden = true;
  }

  function closeModal() {
    const scrim = document.getElementById("modalScrim");
    if (!scrim) return;
    scrim.hidden = true;
    scrim.dispatchEvent(new CustomEvent("lawlens:modal-closed"));
  }

  function showModal(title, contentNode) {
    const scrim = document.getElementById("modalScrim");
    const t = document.getElementById("modalTitle");
    const b = document.getElementById("modalBody");
    const dlg = document.getElementById("modalDialog");
    if (!scrim || !t || !b) return;
    if (dlg) dlg.style.width = "";
    t.textContent = title;
    clear(b);
    b.appendChild(contentNode);
    scrim.hidden = false;
  }

  function makeCiteButton(matterId, chunkId, quote, label) {
    return el("button", {
      type: "button",
      className: "cite-link",
      title: quote ? 'Open passage: "' + quote.slice(0, 140) + '"' : "Open source passage",
      text: label || chunkId,
      onClick: function () {
        openSource(matterId, chunkId, quote || "");
      },
    });
  }

  // ---------- Auth Gate ----------

  async function boot() {
    setUnauthorizedHandler(function () {
      signOut(true);
    });
    try {
      const status = await apiFetch("/api/status");
      state.setupRequired = Boolean(status.setup_required);
      state.chamber = status.chamber_name ? { name: status.chamber_name } : null;
      state.openMatterCap = status.open_matter_cap || 25;
      state.chamberSeatLimit = status.seat_limit || 5;
      if (Array.isArray(status.filing_types) && status.filing_types.length) {
        state.filingTypes = status.filing_types;
      }
      renderAuthGate(state.setupRequired ? "setup" : "login");
    } catch (err) {
      toast(err.message, "error");
      renderAuthGate("login");
    }
  }

  function renderAuthGate(activeTab) {
    document.getElementById("appRoot").hidden = true;
    const root = document.getElementById("authRoot");
    root.hidden = false;
    clear(root);

    const brief = el("section", { className: "auth-brief" }, [
      el("div", { className: "auth-brand" }, [
        el("div", { className: "auth-brand-mark" }, [
          svgIcon(["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14", "m20 20-3.5-3.5", "M8.5 10.5h5", "M8.5 13h3"], 18),
        ]),
        el("span", { text: "Law Lens" }),
      ]),
      el("div", { className: "auth-copy" }, [
        el("h1", { text: "The case-reading desk for criminal chambers." }),
        el("p", {
          text: "Read scanned FIRs, arrest memos, and remand reports in one matter vault. Catch conflicting dates before drafting, and export bail worksheets only when every fact points to a passage and the signing advocate approves.",
        }),
      ]),
      el("div", { className: "auth-principles" }, [
        el("div", null, [
          el("div", { className: "auth-principle-title", text: "Cited fact record" }),
          el("div", { className: "auth-principle-desc", text: "Every fact stays only when its verbatim quote is verified inside a passage." }),
        ]),
        el("div", null, [
          el("div", { className: "auth-principle-title", text: "Readiness gate" }),
          el("div", { className: "auth-principle-desc", text: "Required bail fields and date conflicts are checked before any draft opens." }),
        ]),
        el("div", null, [
          el("div", { className: "auth-principle-title", text: "Multi-filing desk" }),
          el("div", { className: "auth-principle-desc", text: "Bail, anticipatory bail, legal notices, affidavits, and criminal appeals." }),
        ]),
      ]),
    ]);

    const card = el("div", { className: "auth-card" });
    const titleText =
      activeTab === "setup"
        ? "Set up your chamber"
        : activeTab === "invite"
        ? "Accept junior invite"
        : "Sign in to Law Lens";
    const subText =
      activeTab === "setup"
        ? "Create the signing advocate account for this desk. Once set up, this screen locks."
        : activeTab === "invite"
        ? "Enter the invite token shared by your signing advocate."
        : state.chamber && state.chamber.name
        ? state.chamber.name
        : "Access your assigned matters and bail worksheets.";

    card.appendChild(el("h2", { text: titleText }));
    card.appendChild(el("p", { className: "auth-sub", text: subText }));

    const tabs = el("div", { className: "auth-tabs", role: "tablist" });
    if (state.setupRequired) {
      tabs.appendChild(
        el("button", {
          type: "button",
          className: "auth-tab" + (activeTab === "setup" ? " is-active" : ""),
          text: "First-run setup",
          onClick: function () { renderAuthGate("setup"); },
        })
      );
    }
    tabs.appendChild(
      el("button", {
        type: "button",
        className: "auth-tab" + (activeTab === "login" ? " is-active" : ""),
        text: "Sign in",
        onClick: function () { renderAuthGate("login"); },
      })
    );
    tabs.appendChild(
      el("button", {
        type: "button",
        className: "auth-tab" + (activeTab === "invite" ? " is-active" : ""),
        text: "Accept invite",
        onClick: function () { renderAuthGate("invite"); },
      })
    );
    card.appendChild(tabs);

    const errBox = el("div", { className: "form-error", hidden: true });
    card.appendChild(errBox);

    function showErr(msg) {
      errBox.textContent = msg;
      errBox.hidden = !msg;
    }

    if (activeTab === "setup" && state.setupRequired) {
      const chamberIn = el("input", { type: "text", id: "setupChamber", required: true, placeholder: "e.g. Menon Criminal Chambers" });
      const nameIn = el("input", { type: "text", id: "setupName", required: true, placeholder: "Adv. Priya Menon" });
      const emailIn = el("input", { type: "email", id: "setupEmail", required: true, placeholder: "advocate@chamber.in" });
      const passIn = el("input", { type: "password", id: "setupPass", required: true, minlength: 6, placeholder: "At least 6 characters" });
      const sampleIn = el("input", { type: "checkbox", id: "setupSample", checked: true });
      const submitBtn = el("button", { type: "submit", className: "btn btn-primary", text: "Create chamber" });

      const form = el("form", {
        className: "form-stack",
        onSubmit: async function (ev) {
          ev.preventDefault();
          showErr("");
          submitBtn.disabled = true;
          submitBtn.textContent = "Setting up...";
          try {
            const res = await apiFetch("/api/setup", {
              method: "POST",
              body: {
                chamber_name: chamberIn.value.trim(),
                name: nameIn.value.trim(),
                email: emailIn.value.trim(),
                password: passIn.value,
                load_sample: sampleIn.checked,
              },
            });
            await enterApp(res);
            toast("Chamber initialized.", "ok");
          } catch (err) {
            showErr(err.message);
          } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Create chamber";
          }
        },
      }, [
        el("div", { className: "field" }, [el("label", { for: "setupChamber", text: "Chamber name" }), chamberIn]),
        el("div", { className: "field" }, [el("label", { for: "setupName", text: "Signing advocate name" }), nameIn]),
        el("div", { className: "field" }, [el("label", { for: "setupEmail", text: "Email" }), emailIn]),
        el("div", { className: "field" }, [el("label", { for: "setupPass", text: "Password" }), passIn]),
        el("label", { className: "checkbox-row" }, [
          sampleIn,
          el("span", { text: "Load sample matter (FIR 214/2024 — 3 real PDFs with an arrest-date conflict)." }),
        ]),
        submitBtn,
      ]);
      card.appendChild(form);
    } else if (activeTab === "invite") {
      const tokenIn = el("input", { type: "text", id: "invToken", required: true, placeholder: "Paste one-time invite token" });
      const nameIn = el("input", { type: "text", id: "invName", required: true, placeholder: "Full name" });
      const passIn = el("input", { type: "password", id: "invPass", required: true, minlength: 6, placeholder: "Choose a password (6+ chars)" });
      const submitBtn = el("button", { type: "submit", className: "btn btn-primary", text: "Activate junior seat" });

      const form = el("form", {
        className: "form-stack",
        onSubmit: async function (ev) {
          ev.preventDefault();
          showErr("");
          submitBtn.disabled = true;
          try {
            const res = await apiFetch("/api/auth/accept-invite", {
              method: "POST",
              body: {
                invite_token: tokenIn.value.trim(),
                name: nameIn.value.trim(),
                password: passIn.value,
              },
            });
            await enterApp(res);
            toast("Welcome to the chamber.", "ok");
          } catch (err) {
            showErr(err.message);
          } finally {
            submitBtn.disabled = false;
          }
        },
      }, [
        el("div", { className: "field" }, [el("label", { for: "invToken", text: "Invite token" }), tokenIn]),
        el("div", { className: "field" }, [el("label", { for: "invName", text: "Your name" }), nameIn]),
        el("div", { className: "field" }, [el("label", { for: "invPass", text: "Create password" }), passIn]),
        submitBtn,
      ]);
      card.appendChild(form);
    } else {
      const emailIn = el("input", { type: "email", id: "loginEmail", required: true, placeholder: "you@chamber.in" });
      const passIn = el("input", { type: "password", id: "loginPass", required: true, placeholder: "Password" });
      const submitBtn = el("button", { type: "submit", className: "btn btn-primary", text: "Sign in" });

      const form = el("form", {
        className: "form-stack",
        onSubmit: async function (ev) {
          ev.preventDefault();
          showErr("");
          submitBtn.disabled = true;
          try {
            const res = await apiFetch("/api/auth/login", {
              method: "POST",
              body: { email: emailIn.value.trim(), password: passIn.value },
            });
            await enterApp(res);
          } catch (err) {
            showErr(err.message);
          } finally {
            submitBtn.disabled = false;
          }
        },
      }, [
        el("div", { className: "field" }, [el("label", { for: "loginEmail", text: "Email" }), emailIn]),
        el("div", { className: "field" }, [el("label", { for: "loginPass", text: "Password" }), passIn]),
        submitBtn,
      ]);
      card.appendChild(form);
    }

    root.appendChild(brief);
    root.appendChild(el("section", { className: "auth-panel-wrap" }, [card]));
  }

  async function enterApp(authRes) {
    setToken(authRes.token);
    state.member = authRes.member;
    state.chamber = authRes.chamber;
    state.setupRequired = false;
    state.lastInviteToken = null;
    document.getElementById("authRoot").hidden = true;
    document.getElementById("appRoot").hidden = false;

    await refreshMatters();
    await refreshChamberData();
    if (state.matters.length > 0) {
      await selectMatter(state.matters[0].id, "files");
    } else {
      state.activeMatter = null;
      state.view = "files";
      render();
    }
  }

  function signOut(silent) {
    closeDrawer();
    closeModal();
    setToken(null);
    state.member = null;
    state.activeMatter = null;
    state.matters = [];
    state.lastInviteToken = null;
    if (!silent) toast("Signed out.");
    renderAuthGate(state.setupRequired ? "setup" : "login");
  }

  // ---------- Data Fetching ----------

  async function refreshMatters() {
    const res = await apiFetch("/api/matters");
    state.matters = res.matters || [];
    state.openMatters = res.open_matters || 0;
    state.openMatterCap = res.open_matter_cap || 25;
    if (state.activeMatter) {
      const stillVisible = state.matters.some(function (m) { return m.id === state.activeMatter.id; });
      if (!stillVisible) state.activeMatter = null;
    }
  }

  async function refreshChamberData() {
    try {
      const [lawRes, memRes] = await Promise.all([
        apiFetch("/api/law"),
        apiFetch("/api/chamber/members"),
      ]);
      state.lawTexts = lawRes.law_texts || [];
      state.chamberMembers = memRes.members || [];
      state.chamberSeatsUsed = memRes.seats_used || 0;
      state.chamberSeatLimit = memRes.seat_limit || 5;
      state.openMatters = memRes.open_matters || state.openMatters;
      state.openMatterCap = memRes.open_matter_cap || state.openMatterCap;
      if (isAdvocate()) {
        const auditRes = await apiFetch("/api/chamber/audit");
        state.chamberAudit = auditRes.entries || [];
      }
    } catch (_err) {
      // handled per-view if needed
    }
  }

  async function selectMatter(matterId, targetView) {
    closeDrawer();
    closeMobileSidebar();
    state.editingSentenceId = null;
    try {
      const res = await apiFetch("/api/matters/" + encodeURIComponent(matterId));
      state.activeMatter = res.matter;
      if (targetView) state.view = targetView;
      else if (state.view === "law" || state.view === "chamber") state.view = "files";
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function applyMatterUpdate(matter) {
    state.activeMatter = matter;
    const idx = state.matters.findIndex(function (m) { return m.id === matter.id; });
    const summary = {
      id: matter.id,
      title: matter.title,
      case_number: matter.case_number,
      court: matter.court,
      police_station: matter.police_station,
      sections: matter.sections,
      filing_type: matter.filing_type || (matter.readiness && matter.readiness.draft_type) || "bail_application",
      status: matter.status,
      owner_id: matter.owner_id,
      assigned_to_ids: matter.assigned_to_ids,
      doc_count: matter.documents.length,
      fact_count: matter.fact_count,
      readiness_done: Boolean(matter.readiness),
      readiness_pct: matter.readiness ? matter.readiness.readiness.percent : null,
      conflict_count: matter.readiness ? matter.readiness.contradictions.items.length : 0,
      high_conflict_count: matter.high_conflict_count || 0,
      worksheet_status: matter.worksheet ? matter.worksheet.approval.status : null,
      worksheet_label: matter.worksheet ? matter.worksheet.label : null,
      updated_at: matter.updated_at,
    };
    if (idx === -1) state.matters.unshift(summary);
    else state.matters[idx] = summary;
  }

  // ---------- Modals ----------

  function openNewMatterModal() {
    const titleIn = el("input", { type: "text", id: "nmTitle", required: true, placeholder: "State vs. Accused Name" });
    const typeSel = el("select", { id: "nmType" }, state.filingTypes.map(function (ft) {
      return el("option", { value: ft.id, text: ft.label });
    }));
    const caseIn = el("input", { type: "text", id: "nmCase", placeholder: "FIR 214/2024" });
    const courtIn = el("input", { type: "text", id: "nmCourt", placeholder: "Sessions Court, District" });
    const psIn = el("input", { type: "text", id: "nmPs", placeholder: "Police Station" });
    const secIn = el("input", { type: "text", id: "nmSec", placeholder: "e.g. IPC 379, 411" });
    const errBox = el("div", { className: "form-error", hidden: true });
    const btn = el("button", { type: "submit", className: "btn btn-primary", text: "Open matter" });

    const form = el("form", {
      className: "form-stack",
      onSubmit: async function (ev) {
        ev.preventDefault();
        errBox.hidden = true;
        btn.disabled = true;
        try {
          const res = await apiFetch("/api/matters", {
            method: "POST",
            body: {
              title: titleIn.value.trim(),
              filing_type: typeSel.value,
              case_number: caseIn.value.trim(),
              court: courtIn.value.trim(),
              police_station: psIn.value.trim(),
              sections: secIn.value.trim(),
            },
          });
          closeModal();
          await refreshMatters();
          await selectMatter(res.matter.id, "files");
          toast("Opened new matter.", "ok");
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        } finally {
          btn.disabled = false;
        }
      },
    }, [
      errBox,
      el("div", { className: "field" }, [el("label", { for: "nmTitle", text: "Matter title" }), titleIn]),
      el("div", { className: "field" }, [el("label", { for: "nmType", text: "Filing type" }), typeSel]),
      el("div", { className: "form-grid-2" }, [
        el("div", { className: "field" }, [el("label", { for: "nmCase", text: "FIR / Case number" }), caseIn]),
        el("div", { className: "field" }, [el("label", { for: "nmSec", text: "Sections" }), secIn]),
      ]),
      el("div", { className: "form-grid-2" }, [
        el("div", { className: "field" }, [el("label", { for: "nmCourt", text: "Court" }), courtIn]),
        el("div", { className: "field" }, [el("label", { for: "nmPs", text: "Police station" }), psIn]),
      ]),
      el("div", { className: "modal-actions" }, [
        el("button", { type: "button", className: "btn btn-outline", text: "Cancel", onClick: closeModal }),
        btn,
      ]),
    ]);

    showModal("New matter", form);
  }

  function openInviteModal() {
    const emailIn = el("input", { type: "email", id: "invEmail", required: true, placeholder: "junior@chamber.in" });
    const nameIn = el("input", { type: "text", id: "invJuniorName", placeholder: "Junior advocate name" });
    const errBox = el("div", { className: "form-error", hidden: true });
    const btn = el("button", { type: "submit", className: "btn btn-primary", text: "Create invite" });

    const form = el("form", {
      className: "form-stack",
      onSubmit: async function (ev) {
        ev.preventDefault();
        errBox.hidden = true;
        btn.disabled = true;
        try {
          const res = await apiFetch("/api/chamber/invite", {
            method: "POST",
            body: { email: emailIn.value.trim(), name: nameIn.value.trim() },
          });
          state.lastInviteToken = {
            email: res.member.email,
            token: res.invite_token,
            expires_at: res.expires_at,
          };
          closeModal();
          await refreshChamberData();
          state.view = "chamber";
          render();
          toast("Invite created for " + res.member.email, "ok");
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        } finally {
          btn.disabled = false;
        }
      },
    }, [
      errBox,
      el("div", { className: "field" }, [el("label", { for: "invEmail", text: "Junior advocate email" }), emailIn]),
      el("div", { className: "field" }, [el("label", { for: "invJuniorName", text: "Name (optional)" }), nameIn]),
      el("p", { className: "inline-note", text: "A one-time invite token will be shown once so you can share it with the junior." }),
      el("div", { className: "modal-actions" }, [
        el("button", { type: "button", className: "btn btn-outline", text: "Cancel", onClick: closeModal }),
        btn,
      ]),
    ]);

    showModal("Invite junior advocate", form);
  }

  function openImportLawModal() {
    const titleIn = el("input", { type: "text", id: "lawTitle", required: true, placeholder: "Code of Criminal Procedure, 1973" });
    const secIn = el("input", { type: "text", id: "lawSec", required: true, placeholder: "Section 437" });
    const urlIn = el("input", { type: "url", id: "lawUrl", placeholder: "https://www.indiacode.nic.in/..." });
    const exIn = el("textarea", { id: "lawExcerpt", required: true, rows: 5, placeholder: "Paste the verified statutory text excerpt the chamber is permitted to store." });
    const errBox = el("div", { className: "form-error", hidden: true });
    const btn = el("button", { type: "submit", className: "btn btn-primary", text: "Import excerpt" });

    const form = el("form", {
      className: "form-stack",
      onSubmit: async function (ev) {
        ev.preventDefault();
        errBox.hidden = true;
        btn.disabled = true;
        try {
          await apiFetch("/api/law", {
            method: "POST",
            body: {
              title: titleIn.value.trim(),
              section: secIn.value.trim(),
              source_url: urlIn.value.trim(),
              excerpt: exIn.value.trim(),
            },
          });
          closeModal();
          await refreshChamberData();
          state.view = "law";
          render();
          toast("Law text imported.", "ok");
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        } finally {
          btn.disabled = false;
        }
      },
    }, [
      errBox,
      el("div", { className: "field" }, [el("label", { for: "lawTitle", text: "Act / statute title" }), titleIn]),
      el("div", { className: "form-grid-2" }, [
        el("div", { className: "field" }, [el("label", { for: "lawSec", text: "Section" }), secIn]),
        el("div", { className: "field" }, [el("label", { for: "lawUrl", text: "Source URL (https://)" }), urlIn]),
      ]),
      el("div", { className: "field" }, [el("label", { for: "lawExcerpt", text: "Statutory excerpt" }), exIn]),
      el("div", { className: "modal-actions" }, [
        el("button", { type: "button", className: "btn btn-outline", text: "Cancel", onClick: closeModal }),
        btn,
      ]),
    ]);

    showModal("Import law text", form);
  }

  function openApproveModal(matter) {
    const noteIn = el("textarea", { id: "appNote", rows: 3, placeholder: "Optional approval note (printed on exported DOCX/PDF)" });
    const errBox = el("div", { className: "form-error", hidden: true });
    const btn = el("button", { type: "submit", className: "btn btn-primary", text: "Approve for export" });

    const form = el("form", {
      className: "form-stack",
      onSubmit: async function (ev) {
        ev.preventDefault();
        errBox.hidden = true;
        btn.disabled = true;
        try {
          const res = await apiFetch("/api/matters/" + encodeURIComponent(matter.id) + "/worksheet/approve", {
            method: "POST",
            body: { note: noteIn.value.trim() },
          });
          applyMatterUpdate(res.matter);
          closeModal();
          render();
          toast("Bail worksheet approved for export.", "ok");
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
        } finally {
          btn.disabled = false;
        }
      },
    }, [
      errBox,
      el("p", {
        className: "inline-note",
        text: "Approving stamps your name and timestamp on all " + matter.worksheet.sentences.length + " sentences and unlocks DOCX and PDF export. Any subsequent edit clears approval until re-approved.",
      }),
      el("div", { className: "field" }, [el("label", { for: "appNote", text: "Approval note (optional)" }), noteIn]),
      el("div", { className: "modal-actions" }, [
        el("button", { type: "button", className: "btn btn-outline", text: "Cancel", onClick: closeModal }),
        btn,
      ]),
    ]);

    showModal("Approve bail worksheet", form);
  }

  // ---------- Render Shell ----------

  function render() {
    if (!state.member) return;
    document.getElementById("sidebarChamber").textContent = (state.chamber && state.chamber.name) || "Chamber";
    document.getElementById("memberName").textContent = state.member.name;
    document.getElementById("memberRole").textContent = humanRole(state.member.role);
    document.getElementById("matterCapLine").textContent = state.openMatters + " / " + state.openMatterCap + " open";

    // Matter vault list
    const mList = clear(document.getElementById("matterList"));
    if (!state.matters.length) {
      mList.appendChild(el("div", { className: "inline-note", style: { padding: "4px 6px" }, text: "No matters assigned yet." }));
    } else {
      state.matters.forEach(function (m) {
        const isCurrent = state.activeMatter && state.activeMatter.id === m.id && state.view !== "law" && state.view !== "chamber";
        const metaParts = [m.case_number || humanStatus(m.status)];
        if (m.conflict_count > 0) metaParts.push(m.conflict_count + " conflict" + (m.conflict_count === 1 ? "" : "s"));
        mList.appendChild(
          el("button", {
            type: "button",
            className: "matter-item" + (isCurrent ? " is-active" : ""),
            onClick: function () { selectMatter(m.id); },
          }, [
            el("span", { className: "matter-item-title", text: m.title }),
            el("span", { className: "matter-item-meta", text: metaParts.join(" · ") }),
          ])
        );
      });
    }

    // Active matter navigation
    const mNavGroup = document.getElementById("matterNavGroup");
    const mNav = clear(document.getElementById("matterNav"));
    if (state.activeMatter) {
      mNavGroup.hidden = false;
      const m = state.activeMatter;
      const items = [
        { id: "files", label: "Files & Facts", meta: String(m.documents.length) },
        { id: "readiness", label: "Readiness", meta: m.readiness ? m.readiness.readiness.required_found + "/" + m.readiness.readiness.required_total : "—" },
        { id: "factors", label: "Bail Factors", meta: m.bail_factors ? m.bail_factors.counts.favorable + "/" + m.bail_factors.factors.length : "—" },
        { id: "events", label: "Events", meta: m.events ? String(m.events.chains.length) : "—" },
        { id: "worksheet", label: "Worksheet", meta: m.readiness ? (m.worksheet ? humanStatus(m.worksheet.approval.status) === "Approved" ? "Approved" : "Open" : "Ready") : "Locked" },
        { id: "questions", label: "Questions", meta: m.questions.length ? String(m.questions.length) : "" },
        { id: "audit", label: "Audit Log", meta: String(m.audit_log.length) },
      ];
      items.forEach(function (it) {
        mNav.appendChild(
          el("button", {
            type: "button",
            className: "nav-link" + (state.view === it.id ? " is-active" : ""),
            onClick: function () {
              state.view = it.id;
              state.editingSentenceId = null;
              closeMobileSidebar();
              render();
            },
          }, [
            el("span", { className: "nav-link-left" }, [svgIcon(ICONS[it.id], 15), el("span", { text: it.label })]),
            it.meta ? el("span", { className: "nav-link-meta", text: it.meta }) : null,
          ])
        );
      });
    } else {
      mNavGroup.hidden = true;
    }

    // Chamber navigation
    const cNav = clear(document.getElementById("chamberNav"));
    [
      { id: "law", label: "Law Library", meta: String(state.lawTexts.length) },
      { id: "chamber", label: "Chamber", meta: state.chamberSeatsUsed + "/" + state.chamberSeatLimit },
    ].forEach(function (it) {
      cNav.appendChild(
        el("button", {
          type: "button",
          className: "nav-link" + (state.view === it.id ? " is-active" : ""),
          onClick: async function () {
            state.view = it.id;
            closeMobileSidebar();
            await refreshChamberData();
            render();
          },
        }, [
          el("span", { className: "nav-link-left" }, [svgIcon(ICONS[it.id], 15), el("span", { text: it.label })]),
          el("span", { className: "nav-link-meta", text: it.meta }),
        ])
      );
    });

    renderHeaderAndWorkspace();
  }

  function renderHeaderAndWorkspace() {
    const titleEl = document.getElementById("pageTitle");
    const metaEl = document.getElementById("pageMeta");
    const actionsEl = clear(document.getElementById("topbarActions"));
    const ws = clear(document.getElementById("workspace"));

    if (state.view === "law") {
      titleEl.textContent = "Statute Library";
      metaEl.textContent = state.lawTexts.length + " reference excerpts & chamber-imported statutes.";
      if (isAdvocate()) {
        actionsEl.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-outline btn-sm",
            text: "Load default statutes",
            onClick: async function () {
              try {
                const res = await apiFetch("/api/law/seed-defaults", { method: "POST" });
                await refreshChamberData();
                render();
                toast(res.added ? "Added " + res.added + " default statute summaries." : "All default statutes are already loaded.", "ok");
              } catch (err) {
                toast(err.message, "error");
              }
            },
          })
        );
        actionsEl.appendChild(el("button", { type: "button", className: "btn btn-primary btn-sm", text: "Import law text", onClick: openImportLawModal }));
      }
      renderLawView(ws);
      return;
    }

    if (state.view === "chamber") {
      titleEl.textContent = "Chamber";
      metaEl.textContent = state.chamberSeatsUsed + " of " + state.chamberSeatLimit + " seats · " + state.openMatters + " of " + state.openMatterCap + " open matters";
      if (isAdvocate()) {
        actionsEl.appendChild(el("button", { type: "button", className: "btn btn-primary btn-sm", text: "Invite junior", onClick: openInviteModal }));
      }
      renderChamberView(ws);
      return;
    }

    const m = state.activeMatter;
    if (!m) {
      titleEl.textContent = "Matter Vault";
      metaEl.textContent = "Select or open a criminal bail matter.";
      actionsEl.appendChild(el("button", { type: "button", className: "btn btn-primary btn-sm", text: "New matter", onClick: openNewMatterModal }));
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "No matter open" }),
          el("p", { text: "Open a new bail matter and upload FIR, arrest memo, or remand report PDFs to build a cited fact record." }),
          el("button", { type: "button", className: "btn btn-primary", text: "Open first matter", onClick: openNewMatterModal }),
        ])
      );
      return;
    }

    titleEl.textContent = m.title;
    const parts = [m.case_number || "No FIR number", m.court || "Court pending", humanStatus(m.status)];
    metaEl.textContent = parts.join(" · ");

    if (state.view === "files") {
      if (m.documents.length) {
        actionsEl.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: m.readiness ? "Re-run readiness" : "Run readiness gate",
            onClick: function () { runReadiness(m.id); },
          })
        );
      }
      renderFilesView(ws, m);
    } else if (state.view === "readiness") {
      actionsEl.appendChild(
        el("button", {
          type: "button",
          className: "btn btn-primary btn-sm",
          text: m.readiness ? "Re-run readiness gate" : "Run readiness gate",
          disabled: !m.documents.length,
          onClick: function () { runReadiness(m.id, m.filing_type || (m.readiness && m.readiness.draft_type)); },
        })
      );
      renderReadinessView(ws, m);
    } else if (state.view === "factors") {
      actionsEl.appendChild(
        el("button", {
          type: "button",
          className: "btn btn-primary btn-sm",
          text: m.bail_factors ? "Re-check bail factors" : "Run bail factor check",
          disabled: !m.documents.length,
          onClick: function () { runBailFactors(m.id); },
        })
      );
      renderBailFactorsView(ws, m);
    } else if (state.view === "events") {
      actionsEl.appendChild(
        el("button", {
          type: "button",
          className: "btn btn-outline btn-sm",
          text: "Rebuild chains",
          disabled: !m.documents.length,
          onClick: function () { rebuildEvents(m.id); },
        })
      );
      renderEventsView(ws, m);
    } else if (state.view === "worksheet") {
      if (m.readiness) {
        actionsEl.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-outline btn-sm",
            text: m.worksheet ? "Regenerate draft" : "Draft " + filingLabel(m.readiness.draft_type || m.filing_type),
            onClick: function () { generateWorksheet(m.id, ""); },
          })
        );
      }
      renderWorksheetView(ws, m);
    } else if (state.view === "questions") {
      renderQuestionsView(ws, m);
    } else if (state.view === "audit") {
      renderAuditView(ws, m);
    }
  }

  // ---------- Actions ----------

  async function uploadFilesToMatter(matterId, fileList) {
    const files = Array.from(fileList || []).filter(function (f) {
      return f.name.toLowerCase().endsWith(".pdf");
    });
    if (!files.length) {
      toast("Select one or more PDF files.", "error");
      return;
    }
    let uploaded = 0;
    for (const f of files) {
      try {
        toast("Reading " + f.name + "...");
        const res = await apiUpload("/api/matters/" + encodeURIComponent(matterId) + "/documents", f);
        applyMatterUpdate(res.matter);
        if (res.duplicate) {
          toast(res.message);
        } else {
          uploaded += 1;
          toast("Indexed " + f.name + " (" + Object.keys(res.document.facts || {}).length + " facts).", "ok");
        }
      } catch (err) {
        toast(err.message, "error");
      }
    }
    if (uploaded > 0 || state.activeMatter) render();
  }

  async function runReadiness(matterId, draftType) {
    toast("Running readiness gate...");
    try {
      const res = await apiFetch("/api/matters/" + encodeURIComponent(matterId) + "/readiness", {
        method: "POST",
        body: draftType ? { draft_type: draftType } : {},
      });
      applyMatterUpdate(res.matter);
      state.view = "readiness";
      render();
      toast("Readiness gate complete for " + res.matter.readiness.label + ".", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function runBailFactors(matterId) {
    try {
      const res = await apiFetch("/api/matters/" + encodeURIComponent(matterId) + "/bail-check", { method: "POST" });
      applyMatterUpdate(res.matter);
      state.view = "factors";
      render();
      toast("Bail factor check updated.", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function rebuildEvents(matterId) {
    try {
      const res = await apiFetch("/api/matters/" + encodeURIComponent(matterId) + "/events", { method: "POST" });
      applyMatterUpdate(res.matter);
      render();
      toast("Event chains rebuilt.", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function generateWorksheet(matterId, instructions) {
    toast("Drafting cited worksheet...");
    try {
      const res = await apiFetch("/api/matters/" + encodeURIComponent(matterId) + "/worksheet", {
        method: "POST",
        body: { instructions: instructions || "" },
      });
      applyMatterUpdate(res.matter);
      state.editingSentenceId = null;
      render();
      toast((res.matter.worksheet.label || "Worksheet") + " drafted.", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  }

  // ---------- View: Files & Facts ----------

  function renderFilesView(ws, m) {
    const fileInput = el("input", {
      type: "file",
      accept: ".pdf",
      multiple: true,
      hidden: true,
      onChange: function (ev) {
        uploadFilesToMatter(m.id, ev.target.files);
        ev.target.value = "";
      },
    });

    const dropzone = el("div", {
      className: "dropzone",
      role: "button",
      tabindex: "0",
      onClick: function () { fileInput.click(); },
      onKeydown: function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          fileInput.click();
        }
      },
      onDragover: function (ev) {
        ev.preventDefault();
        dropzone.classList.add("is-dragover");
      },
      onDragleave: function () { dropzone.classList.remove("is-dragover"); },
      onDrop: function (ev) {
        ev.preventDefault();
        dropzone.classList.remove("is-dragover");
        uploadFilesToMatter(m.id, ev.dataTransfer.files);
      },
    }, [
      el("div", null, [
        el("div", { className: "dropzone-title", text: "Add case PDFs to this matter" }),
        el("div", { className: "dropzone-sub", text: "FIR, arrest memo, remand report, or prior orders. Facts are kept only when their quote appears verbatim in a passage." }),
      ]),
      el("button", { type: "button", className: "btn btn-outline btn-sm", text: "Choose PDFs" }),
      fileInput,
    ]);
    ws.appendChild(dropzone);

    if (!m.documents.length) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "No documents uploaded yet" }),
          el("p", { text: "Drop one or more PDF files above to build the cited fact record for this matter." }),
        ])
      );
      return;
    }

    const totalFacts = m.documents.reduce(function (sum, d) { return sum + Object.keys(d.facts || {}).length; }, 0);
    const totalChunks = m.documents.reduce(function (sum, d) { return sum + (d.chunk_count || 0); }, 0);
    const conflicts = m.readiness ? m.readiness.contradictions.items.length : null;

    ws.appendChild(
      el("div", { className: "metrics-row" }, [
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Files in matter" }),
          el("div", { className: "metric-value", text: String(m.documents.length) }),
          el("div", { className: "metric-note", text: totalChunks + " indexed passages" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Verified facts" }),
          el("div", { className: "metric-value", text: String(totalFacts) }),
          el("div", { className: "metric-note", text: "Quote matched verbatim" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Bail readiness" }),
          el("div", { className: "metric-value" + (m.readiness && m.readiness.readiness.ready_for_draft ? " state-ok" : m.readiness ? " state-warn" : ""), text: m.readiness ? m.readiness.readiness.percent + "%" : "Pending" }),
          el("div", { className: "metric-note", text: m.readiness ? m.readiness.readiness.required_found + " of " + m.readiness.readiness.required_total + " required" : "Run gate to unlock draft" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Conflicts" }),
          el("div", { className: "metric-value" + (conflicts && conflicts > 0 ? " state-danger" : conflicts === 0 ? " state-ok" : ""), text: conflicts === null ? "—" : String(conflicts) }),
          el("div", { className: "metric-note", text: conflicts === null ? "Checked at readiness" : conflicts === 0 ? "None detected" : "Review both quotes" }),
        ]),
      ])
    );

    // Indexed documents table
    const tbody = el("tbody");
    m.documents.forEach(function (d) {
      tbody.appendChild(
        el("tr", null, [
          el("td", { className: "mono", text: d.doc_id }),
          el("td", null, [
            el("button", {
              type: "button",
              className: "text-link-btn",
              text: d.filename,
              onClick: function () {
                openAuthPdf("/api/matters/" + encodeURIComponent(m.id) + "/documents/" + encodeURIComponent(d.doc_id) + "/pdf", 1)
                  .catch(function (err) { toast(err.message, "error"); });
              },
            }),
          ]),
          el("td", { text: d.document_type || "Filing" }),
          el("td", { className: "mono", text: String(d.page_count) + (d.ocr_pages && d.ocr_pages.length ? " (" + d.ocr_pages.length + " OCR)" : "") }),
          el("td", { className: "mono", text: String(Object.keys(d.facts || {}).length) }),
          el("td", { text: d.extraction_method === "gemini" ? "Model + quote check" : "Parser + quote check" }),
        ])
      );
    });

    ws.appendChild(
      el("section", { className: "panel" }, [
        el("div", { className: "panel-head" }, [
          el("div", null, [
            el("h2", { className: "panel-title", text: "Matter files" }),
            el("p", { className: "panel-sub", text: "Click any filename to open the original PDF stored with this matter." }),
          ]),
        ]),
        el("div", { className: "panel-body tight table-wrap" }, [
          el("table", { className: "data-table" }, [
            el("thead", null, [
              el("tr", null, [
                el("th", { text: "ID" }),
                el("th", { text: "Document" }),
                el("th", { text: "Type" }),
                el("th", { text: "Pages" }),
                el("th", { text: "Facts" }),
                el("th", { text: "Method" }),
              ]),
            ]),
            tbody,
          ]),
        ]),
      ])
    );

    // Cited fact record
    const factsBody = el("div");
    m.documents.forEach(function (d) {
      const entries = Object.entries(d.facts || {});
      const grp = el("div", { className: "doc-facts-group" }, [
        el("div", { className: "doc-facts-head" }, [
          el("span", { className: "doc-facts-title", text: d.filename }),
          el("span", { className: "doc-facts-meta mono", text: d.doc_id + " · " + entries.length + " cited facts" }),
        ]),
      ]);
      if (!entries.length) {
        grp.appendChild(el("div", { className: "panel-body inline-note", text: "No structured facts extracted from this file yet." }));
      } else {
        entries.forEach(function (pair) {
          const key = pair[0];
          const fact = pair[1];
          grp.appendChild(
            el("div", { className: "fact-row" }, [
              el("div", { className: "fact-key", text: humanKey(key) }),
              el("div", null, [
                el("div", { className: "fact-val", text: fact.value }),
                el("div", { className: "fact-quote", text: '"' + fact.quote + '"' }),
              ]),
              el("div", null, [makeCiteButton(m.id, fact.chunk_id, fact.quote, fact.chunk_id)]),
            ])
          );
        });
      }
      factsBody.appendChild(grp);
    });

    ws.appendChild(
      el("section", { className: "panel" }, [
        el("div", { className: "panel-head" }, [
          el("div", null, [
            el("h2", { className: "panel-title", text: "Cited fact record" }),
            el("p", { className: "panel-sub", text: "Click any passage ID to open the source line highlighted in context." }),
          ]),
        ]),
        el("div", { className: "panel-body tight" }, [factsBody]),
      ])
    );
  }

  // ---------- View: Readiness Gate ----------

  function renderReadinessView(ws, m) {
    if (!m.documents.length) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "Upload case files first" }),
          el("p", { text: "The bail readiness gate checks required fields and conflicting dates across PDFs in this matter." }),
          el("button", { type: "button", className: "btn btn-primary", text: "Go to Files & Facts", onClick: function () { state.view = "files"; render(); } }),
        ])
      );
      return;
    }

    const activeType = (m.readiness && m.readiness.draft_type) || m.filing_type || "bail_application";
    const typeSelect = el("select", {
      className: "filing-select",
      "aria-label": "Filing type",
      onChange: function () {
        runReadiness(m.id, typeSelect.value);
      },
    }, state.filingTypes.map(function (ft) {
      return el("option", { value: ft.id, selected: ft.id === activeType, text: ft.label });
    }));
    const activeSpec = state.filingTypes.find(function (ft) { return ft.id === activeType; });
    ws.appendChild(
      el("div", { className: "filing-bar" }, [
        el("div", { className: "filing-bar-left" }, [
          el("span", { style: { fontSize: "12.5px", fontWeight: "600", color: "var(--ink-secondary)" }, text: "Filing type:" }),
          typeSelect,
          el("span", { className: "inline-note", text: activeSpec ? activeSpec.description : "" }),
        ]),
        el("button", {
          type: "button",
          className: "btn btn-outline btn-sm",
          text: "Check " + (activeSpec ? activeSpec.shortLabel : "filing"),
          onClick: function () { runReadiness(m.id, typeSelect.value); },
        }),
      ])
    );

    if (!m.readiness) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "Readiness gate not run" }),
          el("p", { text: "Choose a filing type above (Bail, Anticipatory Bail, Legal Notice, Affidavit, or Appeal) and run the readiness gate to check required fields and contradictions before drafting." }),
          el("button", { type: "button", className: "btn btn-primary", text: "Run readiness gate", onClick: function () { runReadiness(m.id, typeSelect.value); } }),
        ])
      );
      return;
    }

    const rep = m.readiness;
    const conflicts = rep.contradictions.items || [];

    ws.appendChild(
      el("div", { className: "metrics-row" }, [
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Required fields" }),
          el("div", { className: "metric-value" + (rep.readiness.ready_for_draft ? " state-ok" : " state-warn"), text: rep.readiness.required_found + " / " + rep.readiness.required_total }),
          el("div", { className: "metric-note", text: rep.readiness.status }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Readiness score" }),
          el("div", { className: "metric-value", text: rep.readiness.percent + "%" }),
          el("div", { className: "metric-note", text: "Checked " + fmtDate(rep.analyzed_at) }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Contradictions" }),
          el("div", { className: "metric-value" + (conflicts.length ? " state-danger" : " state-ok"), text: String(conflicts.length) }),
          el("div", { className: "metric-note", text: conflicts.length ? "Both quotes preserved" : "No conflicts found" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Bail worksheet" }),
          el("div", { className: "metric-value state-ok", text: "Unlocked" }),
          el("div", { className: "metric-note" }, [
            el("button", {
              type: "button",
              className: "text-link-btn",
              text: "Open Bail Worksheet",
              onClick: function () { state.view = "worksheet"; render(); },
            }),
          ]),
        ]),
      ])
    );

    // Contradictions panel
    const cPanel = el("section", { className: "panel" }, [
      el("div", { className: "panel-head" }, [
        el("div", null, [
          el("h2", { className: "panel-title", text: "Contradictions (" + conflicts.length + ")" }),
          el("p", { className: "panel-sub", text: "Conflicting claims across or within documents are kept side by side without choosing a side." }),
        ]),
      ]),
    ]);
    if (!conflicts.length) {
      cPanel.appendChild(el("div", { className: "panel-body inline-note", text: "No date or factual contradictions detected across the current files." }));
    } else {
      const cBody = el("div", { className: "panel-body tight" });
      conflicts.forEach(function (c) {
        const sides = el("div", { className: "conflict-sides" });
        (c.sides || []).forEach(function (s) {
          sides.appendChild(
            el("div", { className: "conflict-side" }, [
              el("div", { className: "conflict-side-head" }, [
                el("span", { text: s.filename || s.doc_id }),
                makeCiteButton(m.id, s.chunk_id, s.quote, s.chunk_id),
              ]),
              s.value ? el("div", { className: "conflict-side-val", text: s.value }) : null,
              el("div", { className: "conflict-side-quote", text: '"' + s.quote + '"' }),
            ])
          );
        });
        cBody.appendChild(
          el("div", { className: "conflict-card" }, [
            el("div", { className: "conflict-head" }, [
              el("span", { className: "conflict-topic", text: c.topic }),
              el("span", {
                className: "mono " + (c.severity === "high" ? "state-danger" : "state-warn"),
                style: { fontSize: "11.5px", fontWeight: "600" },
                text: c.severity.toUpperCase() + " · " + c.scope,
              }),
            ]),
            el("p", { className: "conflict-explanation", text: c.explanation }),
            sides,
          ])
        );
      });
      cPanel.appendChild(cBody);
    }
    ws.appendChild(cPanel);

    // Fields matrix
    const tbody = el("tbody");
    (rep.fields || []).forEach(function (f) {
      const stCls = f.status === "found" ? "state-ok" : f.status === "blank" ? "state-warn" : "state-danger";
      const srcCell = el("td");
      if (f.sources && f.sources.length) {
        const wrap = el("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } });
        f.sources.forEach(function (s) {
          wrap.appendChild(
            el("div", null, [
              el("span", { style: { fontWeight: "600", marginRight: "8px" }, text: s.value }),
              makeCiteButton(m.id, s.chunk_id, s.quote, s.chunk_id),
            ])
          );
        });
        srcCell.appendChild(wrap);
      } else if (f.possible_mentions && f.possible_mentions.length) {
        const pm = f.possible_mentions[0];
        srcCell.appendChild(
          el("div", { className: "inline-note" }, [
            "Check mention: ",
            makeCiteButton(m.id, pm.chunk_id, "", pm.chunk_id),
          ])
        );
      } else {
        srcCell.textContent = f.reason || "Not found in uploaded PDFs";
      }

      tbody.appendChild(
        el("tr", null, [
          el("td", null, [
            el("div", { style: { fontWeight: "600" }, text: f.label }),
            el("div", { className: "inline-note", text: f.importance === "required" ? "Required for bail" : "Recommended" }),
          ]),
          el("td", { className: stCls, style: { fontWeight: "600" }, text: f.status.charAt(0).toUpperCase() + f.status.slice(1) }),
          el("td", { className: "mono", style: { fontSize: "12px" }, text: f.confidence }),
          srcCell,
        ])
      );
    });

    ws.appendChild(
      el("section", { className: "panel" }, [
        el("div", { className: "panel-head" }, [
          el("div", null, [
            el("h2", { className: "panel-title", text: "Bail application checklist" }),
            el("p", { className: "panel-sub", text: "Each required and recommended field links to the exact passage to verify." }),
          ]),
        ]),
        el("div", { className: "panel-body tight table-wrap" }, [
          el("table", { className: "data-table" }, [
            el("thead", null, [
              el("tr", null, [
                el("th", { text: "Field" }),
                el("th", { text: "Status" }),
                el("th", { text: "Confidence" }),
                el("th", { text: "Passage & value" }),
              ]),
            ]),
            tbody,
          ]),
        ]),
      ])
    );

    if (rep.questions && rep.questions.length) {
      ws.appendChild(
        el("details", { className: "disclosure" }, [
          el("summary", null, [el("span", { text: "Follow-up questions to verify with client (" + rep.questions.length + ")" })]),
          el("div", { className: "disclosure-body" }, [
            el("ul", { style: { margin: "0", paddingLeft: "18px" } }, rep.questions.map(function (q) {
              return el("li", { style: { marginBottom: "5px" }, text: q });
            })),
          ]),
        ])
      );
    }
  }

  // ---------- View: File-Grounded Bail Factors ----------

  function renderBailFactorsView(ws, m) {
    if (!m.documents.length) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "Upload case files first" }),
          el("p", { text: "The bail factor check reviews only the uploaded PDFs in this matter and never guesses missing details." }),
        ])
      );
      return;
    }

    if (!m.bail_factors) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "Bail factor check not run yet" }),
          el("p", { text: "Review custody dates, conflicts, prior bail mentions, antecedents, recovery notes, and matching statute references — all strictly cited to this file." }),
          el("button", { type: "button", className: "btn btn-primary", text: "Run bail factor check", onClick: function () { runBailFactors(m.id); } }),
        ])
      );
      return;
    }

    const rep = m.bail_factors;
    ws.appendChild(
      el("div", { className: "notice-strip" }, [
        el("span", { text: rep.disclaimer }),
      ])
    );

    ws.appendChild(
      el("div", { className: "metrics-row" }, [
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Favorable in file" }),
          el("div", { className: "metric-value state-ok", text: String(rep.counts.favorable) }),
          el("div", { className: "metric-note", text: "Quoted support found" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "To address at hearing" }),
          el("div", { className: "metric-value state-danger", text: String(rep.counts.attention) }),
          el("div", { className: "metric-note", text: "Conflicts or risk mentions" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Missing from file" }),
          el("div", { className: "metric-value state-warn", text: String(rep.counts.missing) }),
          el("div", { className: "metric-note", text: "Confirm with client" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Statute references" }),
          el("div", { className: "metric-value", text: String((rep.law_references || []).length) }),
          el("div", { className: "metric-note", text: "From chamber library" }),
        ]),
      ])
    );

    const fPanel = el("section", { className: "panel" }, [
      el("div", { className: "panel-head" }, [
        el("div", null, [
          el("h2", { className: "panel-title", text: "Cited bail factor checklist" }),
          el("p", { className: "panel-sub", text: "Checked " + fmtDate(rep.checked_at) + " · Click any passage ID to verify the original quote." }),
        ]),
      ]),
    ]);
    const fBody = el("div", { className: "panel-body tight" });
    rep.factors.forEach(function (item) {
      const cls = item.status === "favorable" ? "state-ok" : item.status === "attention" ? "state-danger" : "state-warn";
      const label = item.status === "favorable" ? "Favorable" : item.status === "attention" ? "Address" : "Missing";
      const citeRow = el("div", { className: "factor-cites" });
      (item.citations || []).forEach(function (c) {
        citeRow.appendChild(makeCiteButton(m.id, c.chunk_id, c.quote, c.chunk_id));
      });
      fBody.appendChild(
        el("div", { className: "factor-row" }, [
          el("div", { className: "factor-status " + cls, text: label }),
          el("div", null, [
            el("div", { className: "factor-title", text: item.label }),
            el("p", { className: "factor-summary", text: item.summary }),
            item.citations && item.citations.length ? citeRow : null,
          ]),
        ])
      );
    });
    fPanel.appendChild(fBody);
    ws.appendChild(fPanel);

    if (rep.law_references && rep.law_references.length) {
      const lPanel = el("section", { className: "panel" }, [
        el("div", { className: "panel-head" }, [
          el("div", null, [
            el("h2", { className: "panel-title", text: "Relevant statute references" }),
            el("p", { className: "panel-sub", text: "Drawn solely from your chamber's Statute Library. Verify verbatim text at the official link." }),
          ]),
        ]),
      ]);
      rep.law_references.forEach(function (lc) {
        lPanel.appendChild(
          el("div", { className: "law-card" }, [
            el("div", { className: "law-card-head" }, [
              el("strong", { text: lc.title + " — " + lc.section }),
              isSafeHttpUrl(lc.source_url)
                ? el("a", { href: lc.source_url, target: "_blank", rel: "noopener noreferrer", style: { fontSize: "12px", fontWeight: "600" }, text: "Official source" })
                : null,
            ]),
            el("p", { className: "law-card-excerpt", text: lc.excerpt }),
          ])
        );
      });
      ws.appendChild(lPanel);
    }
  }

  // ---------- View: Event Possibilities ----------

  function renderEventsView(ws, m) {
    if (!m.documents.length) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "No files to sequence" }),
          el("p", { text: "Upload case PDFs to construct quoted event chains." }),
        ])
      );
      return;
    }

    if (!m.events) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "Event chains not built yet" }),
          el("p", { text: "Run the readiness gate or build chains to turn the file into parallel timelines supported by quotes." }),
          el("button", { type: "button", className: "btn btn-primary", text: "Build event chains", onClick: function () { rebuildEvents(m.id); } }),
        ])
      );
      return;
    }

    ws.appendChild(
      el("div", { className: "notice-strip" }, [
        el("span", { text: m.events.note || "Score measures how much of each chain is supported by verbatim quotes — not what happened." }),
        el("span", { className: "mono", style: { fontSize: "11.5px", whiteSpace: "nowrap" }, text: m.events.chains.length + " chain" + (m.events.chains.length === 1 ? "" : "s") }),
      ])
    );

    const grid = el("div", { className: "chains-grid" });
    m.events.chains.forEach(function (ch) {
      const stepsEl = el("div", { className: "chain-steps" });
      ch.steps.forEach(function (st) {
        const metaParts = [st.time || "time unknown", st.person || "person unknown", st.place || "place unknown"];
        stepsEl.appendChild(
          el("div", { className: "chain-step" }, [
            el("div", { className: "chain-step-head" }, [
              el("span", { className: "chain-step-label", text: st.order + ". " + st.label }),
              el("span", {
                className: "mono " + (st.status === "quoted" ? "state-ok" : "state-warn"),
                style: { fontSize: "11px", fontWeight: "600" },
                text: st.status === "quoted" ? "Quoted" : "Unknown",
              }),
            ]),
            el("div", { className: "chain-step-action", text: st.action }),
            el("div", { className: "chain-step-meta mono", text: metaParts.join(" · ") }),
            st.quote ? el("p", { className: "chain-step-quote", text: '"' + st.quote + '"' }) : null,
            st.conflict_note ? el("div", { className: "inline-note state-danger", style: { marginBottom: "6px" }, text: st.conflict_note }) : null,
            st.chunk_id ? makeCiteButton(m.id, st.chunk_id, st.quote || "", st.chunk_id) : null,
          ])
        );
      });

      grid.appendChild(
        el("article", { className: "chain-card" }, [
          el("div", { className: "chain-head" }, [
            el("div", { className: "chain-title-row" }, [
              el("h3", { className: "chain-title", text: ch.title }),
              el("span", { className: "chain-score", text: ch.quoted_steps + " / " + ch.total_steps + " quoted (" + ch.quoted_pct + "%)" }),
            ]),
            el("p", { className: "chain-basis", text: ch.basis }),
            el("div", { className: "progress-track" }, [
              el("div", { className: "progress-fill", style: { width: Math.max(0, Math.min(100, ch.quoted_pct)) + "%" } }),
            ]),
          ]),
          stepsEl,
        ])
      );
    });
    ws.appendChild(grid);
  }

  // ---------- View: Bail Worksheet ----------

  function renderWorksheetView(ws, m) {
    if (!m.readiness) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "Readiness gate required before drafting" }),
          el("p", { text: "Law Lens locks the bail worksheet until the readiness gate has checked required fields and contradictions across this matter." }),
          el("button", {
            type: "button",
            className: "btn btn-primary",
            text: "Go to Readiness Gate",
            onClick: function () { state.view = "readiness"; render(); },
          }),
        ])
      );
      return;
    }

    if (!m.worksheet) {
      const focusIn = el("input", { type: "text", id: "wsFocus", placeholder: "Optional focus (e.g. emphasize clean antecedents and arrest-date conflict)" });
      const activeLabel = filingLabel(m.readiness.draft_type || m.filing_type);
      ws.appendChild(
        el("section", { className: "panel" }, [
          el("div", { className: "panel-head" }, [
            el("div", null, [
              el("h2", { className: "panel-title", text: activeLabel + " worksheet ready" }),
              el("p", { className: "panel-sub", text: "Every sentence will be labeled Fact, Standard wording, or Missing. Facts must carry verified citations." }),
            ]),
          ]),
          el("div", { className: "panel-body form-stack" }, [
            el("div", { className: "field" }, [el("label", { for: "wsFocus", text: "Drafting instructions (optional)" }), focusIn]),
            el("div", null, [
              el("button", {
                type: "button",
                className: "btn btn-primary",
                text: "Draft " + activeLabel,
                onClick: function () { generateWorksheet(m.id, focusIn.value.trim()); },
              }),
            ]),
          ]),
        ])
      );
      return;
    }

    const w = m.worksheet;
    const isApproved = w.approval.status === "approved";

    // Build citation numbering map matching exporter order
    const citeIndex = new Map();
    let nextNum = 1;
    w.sentences.forEach(function (s) {
      (s.citations || []).forEach(function (c) {
        const key = c.chunk_id + "::" + c.quote;
        if (!citeIndex.has(key)) {
          citeIndex.set(key, nextNum);
          nextNum += 1;
        }
      });
    });

    // Approval & export bar
    const controls = el("div", { className: "approval-controls" });
    if (!isApproved) {
      if (w.approval.status !== "awaiting_approval") {
        controls.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-outline btn-sm",
            text: "Submit for approval",
            onClick: async function () {
              try {
                const res = await apiFetch("/api/matters/" + encodeURIComponent(m.id) + "/worksheet/submit", { method: "POST" });
                applyMatterUpdate(res.matter);
                render();
                toast("Submitted for signing advocate review.", "ok");
              } catch (err) {
                toast(err.message, "error");
              }
            },
          })
        );
      }
      if (isAdvocate()) {
        controls.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Approve for export",
            onClick: function () { openApproveModal(m); },
          })
        );
      } else {
        controls.appendChild(el("span", { className: "inline-note", text: "Signing advocate approval required to export" }));
      }
    }

    const fileSlug = w.draft_type || "bail_application";
    const docxBtn = el("button", {
      type: "button",
      className: "btn btn-outline btn-sm",
      text: "Export DOCX",
      disabled: !isApproved,
      onClick: function () {
        downloadAuthFile(
          "/api/matters/" + encodeURIComponent(m.id) + "/worksheet/export/docx",
          m.title.replace(/[^a-z0-9]+/gi, "_") + "_" + fileSlug + ".docx"
        ).catch(function (err) { toast(err.message, "error"); });
      },
    });
    const pdfBtn = el("button", {
      type: "button",
      className: "btn btn-outline btn-sm",
      text: "Export PDF",
      disabled: !isApproved,
      onClick: function () {
        downloadAuthFile(
          "/api/matters/" + encodeURIComponent(m.id) + "/worksheet/export/pdf",
          m.title.replace(/[^a-z0-9]+/gi, "_") + "_" + fileSlug + ".pdf"
        ).catch(function (err) { toast(err.message, "error"); });
      },
    });
    controls.appendChild(docxBtn);
    controls.appendChild(pdfBtn);

    const statusTitle = isApproved
      ? "Approved for export by " + w.approval.approved_by_name
      : w.approval.status === "awaiting_approval"
      ? "Awaiting signing advocate approval"
      : "Draft in review";
    const statusMeta = isApproved
      ? "Approved " + fmtDate(w.approval.approved_at) + (w.approval.approval_note ? " · " + w.approval.approval_note : "")
      : w.approval.submitted_by
      ? "Submitted by " + w.approval.submitted_by + " · " + fmtDate(w.approval.submitted_at)
      : "Accept or edit sentences below before submitting.";

    ws.appendChild(
      el("div", { className: "approval-bar" + (isApproved ? " is-approved" : "") }, [
        el("div", null, [
          el("div", { className: "approval-status-title", text: statusTitle }),
          el("div", { className: "approval-status-meta", text: statusMeta }),
        ]),
        controls,
      ])
    );

    const v = w.validation;
    ws.appendChild(
      el("div", { className: "metrics-row" }, [
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Sentences" }),
          el("div", { className: "metric-value", text: String(w.sentences.length) }),
          el("div", { className: "metric-note", text: v.verified + v.repaired + " verified facts" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Citations" }),
          el("div", { className: "metric-value", text: String(citeIndex.size) }),
          el("div", { className: "metric-note", text: v.citations_verified + " checked verbatim" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Unverified left" }),
          el("div", { className: "metric-value" + (v.fabrications_left === 0 ? " state-ok" : " state-danger"), text: String(v.fabrications_left) }),
          el("div", { className: "metric-note", text: (w.removed || []).length + " unverified claim(s) stripped" }),
        ]),
        el("div", { className: "metric-cell" }, [
          el("div", { className: "metric-label", text: "Accepted / edited" }),
          el("div", { className: "metric-value", text: String(w.sentences.filter(function (s) { return s.review_state !== "pending"; }).length) + "/" + w.sentences.length }),
          el("div", { className: "metric-note", text: w.source === "gemini" ? "Model + validator" : "Verified facts builder" }),
        ]),
      ])
    );

    // Group sentences by section
    const panel = el("section", { className: "panel" });
    w.sections.forEach(function (sec) {
      const list = w.sentences.filter(function (s) { return s.section_id === sec.id; });
      if (!list.length) return;
      const secEl = el("div", { className: "ws-section" }, [
        el("div", { className: "ws-section-head", text: sec.heading }),
      ]);

      list.forEach(function (s) {
        const kindText = s.type === "fact" ? "Fact" : s.type === "template" ? "Standard wording" : "Missing";
        const kindCls = s.type === "fact" ? "state-ok" : s.type === "missing" ? "state-warn" : "";
        const isEditing = state.editingSentenceId === s.id;

        const bodyCol = el("div");
        if (isEditing) {
          const ta = el("textarea", { text: s.text });
          ta.value = s.text;
          bodyCol.appendChild(
            el("div", { className: "ws-editor" }, [
              ta,
              el("div", { style: { display: "flex", gap: "8px" } }, [
                el("button", {
                  type: "button",
                  className: "btn btn-primary btn-sm",
                  text: "Save edit",
                  onClick: async function () {
                    try {
                      const res = await apiFetch(
                        "/api/matters/" + encodeURIComponent(m.id) + "/worksheet/sentences/" + encodeURIComponent(s.id),
                        { method: "PATCH", body: { text: ta.value.trim(), review_state: "edited" } }
                      );
                      applyMatterUpdate(res.matter);
                      state.editingSentenceId = null;
                      render();
                      toast("Sentence updated.", "ok");
                    } catch (err) {
                      toast(err.message, "error");
                    }
                  },
                }),
                el("button", {
                  type: "button",
                  className: "btn btn-outline btn-sm",
                  text: "Cancel",
                  onClick: function () { state.editingSentenceId = null; render(); },
                }),
              ]),
            ])
          );
        } else {
          bodyCol.appendChild(el("p", { className: "ws-text", text: s.text }));
          const citesRow = el("div", { className: "ws-cites" });
          (s.citations || []).forEach(function (c) {
            const num = citeIndex.get(c.chunk_id + "::" + c.quote);
            citesRow.appendChild(makeCiteButton(m.id, c.chunk_id, c.quote, "[" + num + "] " + c.chunk_id));
          });
          if (s.approved && s.approved_by) {
            citesRow.appendChild(el("span", { className: "state-ok", text: "Approved · " + s.approved_by }));
          } else if (s.review_state !== "pending") {
            citesRow.appendChild(el("span", { text: (s.review_state === "edited" ? "Edited" : "Accepted") + (s.edited_by ? " · " + s.edited_by : "") }));
          }
          bodyCol.appendChild(citesRow);
        }

        const actCol = el("div", { className: "ws-actions" });
        if (!isEditing) {
          actCol.appendChild(
            el("button", {
              type: "button",
              className: "btn btn-quiet btn-sm",
              text: s.review_state === "accepted" ? "Accepted" : "Accept",
              onClick: async function () {
                try {
                  const res = await apiFetch(
                    "/api/matters/" + encodeURIComponent(m.id) + "/worksheet/sentences/" + encodeURIComponent(s.id),
                    { method: "PATCH", body: { review_state: "accepted" } }
                  );
                  applyMatterUpdate(res.matter);
                  render();
                } catch (err) {
                  toast(err.message, "error");
                }
              },
            })
          );
          actCol.appendChild(
            el("button", {
              type: "button",
              className: "btn btn-outline btn-sm",
              text: "Edit",
              onClick: function () { state.editingSentenceId = s.id; render(); },
            })
          );
        }

        secEl.appendChild(
          el("div", { className: "ws-sentence" }, [
            el("div", { className: "ws-kind-col " + kindCls, text: kindText }),
            bodyCol,
            actCol,
          ])
        );
      });

      panel.appendChild(secEl);
    });
    ws.appendChild(panel);

    if (w.removed && w.removed.length) {
      ws.appendChild(
        el("details", { className: "disclosure" }, [
          el("summary", null, [el("span", { text: "Unverified claims stripped during validation (" + w.removed.length + ")" })]),
          el("div", { className: "disclosure-body" }, w.removed.map(function (r) {
            return el("div", { style: { marginBottom: "8px" } }, [
              el("div", { className: "serif", style: { textDecoration: "line-through", color: "var(--ink)" }, text: r.original_text }),
              el("div", { className: "inline-note", text: r.reason }),
            ]);
          })),
        ])
      );
    }
  }

  // ---------- View: Questions ----------

  function renderQuestionsView(ws, m) {
    const input = el("textarea", {
      placeholder: "Ask about this matter (e.g. When was the accused arrested? What does Section 437 say?)",
    });
    const sendBtn = el("button", { type: "submit", className: "btn btn-primary", text: "Ask" });

    const composer = el("form", {
      className: "qa-composer",
      onSubmit: async function (ev) {
        ev.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        sendBtn.disabled = true;
        sendBtn.textContent = "Checking...";
        try {
          const res = await apiFetch("/api/matters/" + encodeURIComponent(m.id) + "/ask", {
            method: "POST",
            body: { question: q },
          });
          applyMatterUpdate(res.matter);
          input.value = "";
          render();
        } catch (err) {
          toast(err.message, "error");
        } finally {
          sendBtn.disabled = false;
          sendBtn.textContent = "Ask";
        }
      },
    }, [input, sendBtn]);

    ws.appendChild(
      el("section", { className: "panel" }, [
        el("div", { className: "panel-head" }, [
          el("div", null, [
            el("h2", { className: "panel-title", text: "Ask about this matter" }),
            el("p", { className: "panel-sub", text: "Answers quote this matter's files only, or say the file does not contain it. Law is cited only from texts your chamber imported." }),
          ]),
        ]),
        el("div", { className: "panel-body" }, [composer]),
      ])
    );

    if (!m.questions.length) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "No questions asked yet" }),
          el("p", { text: "Follow-ups stay strictly inside " + m.title + ". Imported statute excerpts appear below matching answers with their source link." }),
        ])
      );
      return;
    }

    const hist = el("section", { className: "panel" });
    m.questions.slice().reverse().forEach(function (t) {
      const ansList = el("div", { className: "qa-answer-list" });
      (t.sentences || []).forEach(function (s) {
        const line = el("div", { className: "qa-sentence" }, [
          el("span", { text: s.text + " " }),
        ]);
        (s.citations || []).forEach(function (c, i) {
          line.appendChild(makeCiteButton(m.id, c.chunk_id, c.quote, "[" + (i + 1) + "] " + c.chunk_id));
        });
        ansList.appendChild(line);
      });

      const turnEl = el("div", { className: "qa-turn" }, [
        el("div", { className: "qa-q", text: t.question }),
        el("div", { className: "qa-meta mono", text: t.asked_by + " · " + fmtDate(t.asked_at) + " · " + t.source }),
        ansList,
      ]);

      if (t.law_citations && t.law_citations.length) {
        const lb = el("div", { className: "qa-law-box" }, [
          el("div", { className: "qa-law-title", text: "Imported chamber law" }),
        ]);
        t.law_citations.forEach(function (lc) {
          const item = el("div", { className: "qa-law-item" }, [
            el("div", null, [
              el("strong", { text: lc.title + " — " + lc.section + " " }),
              isSafeHttpUrl(lc.source_url)
                ? el("a", { href: lc.source_url, target: "_blank", rel: "noopener noreferrer", text: "Source link" })
                : null,
            ]),
            el("div", { className: "serif", text: lc.excerpt }),
          ]);
          lb.appendChild(item);
        });
        turnEl.appendChild(lb);
      }

      hist.appendChild(turnEl);
    });
    ws.appendChild(hist);
  }

  // ---------- View: Audit Log ----------

  function renderAuditView(ws, m) {
    const filterIn = el("input", {
      type: "search",
      placeholder: "Filter by actor or action...",
      style: { maxWidth: "280px", padding: "6px 10px", border: "1px solid var(--border-strong)", borderRadius: "6px", fontSize: "12.5px" },
      onInput: function (ev) {
        state.auditFilter = ev.target.value.toLowerCase();
        renderAuditTableBody(tbody, m.audit_log);
      },
    });
    filterIn.value = state.auditFilter;

    const tbody = el("tbody");
    renderAuditTableBody(tbody, m.audit_log);

    ws.appendChild(
      el("section", { className: "panel" }, [
        el("div", { className: "panel-head" }, [
          el("div", null, [
            el("h2", { className: "panel-title", text: "Matter audit log" }),
            el("p", { className: "panel-sub", text: "Chronological record of uploads, readiness checks, drafts, edits, approvals, and exports." }),
          ]),
          filterIn,
        ]),
        el("div", { className: "panel-body tight table-wrap" }, [
          el("table", { className: "data-table" }, [
            el("thead", null, [
              el("tr", null, [
                el("th", { text: "Timestamp" }),
                el("th", { text: "Actor" }),
                el("th", { text: "Action" }),
                el("th", { text: "Detail" }),
              ]),
            ]),
            tbody,
          ]),
        ]),
      ])
    );
  }

  function renderAuditTableBody(tbody, entries) {
    clear(tbody);
    const q = state.auditFilter || "";
    const filtered = (entries || []).filter(function (a) {
      if (!q) return true;
      return (
        String(a.actor_name || "").toLowerCase().includes(q) ||
        String(a.action || "").toLowerCase().includes(q) ||
        String(a.detail || "").toLowerCase().includes(q)
      );
    });
    if (!filtered.length) {
      tbody.appendChild(el("tr", null, [el("td", { colSpan: "4", className: "inline-note", text: "No audit entries match." })]));
      return;
    }
    filtered.forEach(function (a) {
      tbody.appendChild(
        el("tr", null, [
          el("td", { className: "mono", style: { whiteSpace: "nowrap", fontSize: "12px" }, text: fmtDate(a.at) }),
          el("td", null, [
            el("div", { style: { fontWeight: "600" }, text: a.actor_name }),
            el("div", { className: "inline-note", text: humanRole(a.actor_role) }),
          ]),
          el("td", { style: { fontWeight: "600", whiteSpace: "nowrap" }, text: a.action }),
          el("td", { text: a.detail }),
        ])
      );
    });
  }

  // ---------- View: Statute Library ----------

  function renderLawView(ws) {
    if (!state.lawTexts.length) {
      ws.appendChild(
        el("div", { className: "empty-state" }, [
          el("h3", { text: "No statute texts loaded yet" }),
          el("p", { text: "Load the default Constitution / CrPC / BNSS / IPC / BNS reference summaries or import excerpts your chamber is permitted to store." }),
          isAdvocate()
            ? el("div", { style: { display: "flex", gap: "8px", justifyContent: "center" } }, [
                el("button", {
                  type: "button",
                  className: "btn btn-outline",
                  text: "Load default statutes",
                  onClick: async function () {
                    try {
                      const res = await apiFetch("/api/law/seed-defaults", { method: "POST" });
                      await refreshChamberData();
                      render();
                      toast("Loaded " + res.added + " default statute summaries.", "ok");
                    } catch (err) {
                      toast(err.message, "error");
                    }
                  },
                }),
                el("button", { type: "button", className: "btn btn-primary", text: "Import excerpt", onClick: openImportLawModal }),
              ])
            : el("div", { className: "inline-note", text: "Ask your signing advocate to import statutes." }),
        ])
      );
      return;
    }

    const searchIn = el("input", {
      type: "search",
      className: "law-search",
      placeholder: "Filter by act, section, or keyword (e.g. 437, BNSS, Article 21)...",
      onInput: function (ev) {
        state.lawFilter = ev.target.value.toLowerCase();
        renderLawCards(panel);
      },
    });
    searchIn.value = state.lawFilter;

    const toolbar = el("div", { className: "law-toolbar" }, [
      searchIn,
      el("span", { className: "inline-note", text: "Reference summaries point to official India Code links. Always verify verbatim statutory text before filing." }),
    ]);
    ws.appendChild(toolbar);

    const panel = el("section", { className: "panel" });
    renderLawCards(panel);
    ws.appendChild(panel);
  }

  function renderLawCards(panel) {
    clear(panel);
    const q = state.lawFilter || "";
    const filtered = state.lawTexts.filter(function (l) {
      if (!q) return true;
      return (
        String(l.title || "").toLowerCase().includes(q) ||
        String(l.section || "").toLowerCase().includes(q) ||
        String(l.excerpt || "").toLowerCase().includes(q)
      );
    });
    if (!filtered.length) {
      panel.appendChild(el("div", { className: "panel-body inline-note", text: "No matching statute entries." }));
      return;
    }
    filtered.forEach(function (l) {
      const originLabel = l.origin === "builtin" ? "Built-in reference" : "Chamber imported";
      panel.appendChild(
        el("div", { className: "law-card" }, [
          el("div", { className: "law-card-head" }, [
            el("div", null, [
              el("strong", { text: l.title + " — " + l.section }),
              el("div", { className: "inline-note mono", text: originLabel + " · " + l.imported_by + " · " + fmtDate(l.imported_at) }),
            ]),
            isAdvocate()
              ? el("button", {
                  type: "button",
                  className: "btn btn-danger-outline btn-sm",
                  text: "Remove",
                  onClick: async function () {
                    try {
                      await apiFetch("/api/law/" + encodeURIComponent(l.id), { method: "DELETE" });
                      await refreshChamberData();
                      render();
                      toast("Law excerpt removed.");
                    } catch (err) {
                      toast(err.message, "error");
                    }
                  },
                })
              : null,
          ]),
          el("p", { className: "law-card-excerpt", text: l.excerpt }),
          isSafeHttpUrl(l.source_url)
            ? el("a", { href: l.source_url, target: "_blank", rel: "noopener noreferrer", style: { fontSize: "12.5px", fontWeight: "600" }, text: l.source_url })
            : el("span", { className: "inline-note", text: "No external link provided." }),
        ])
      );
    });
  }

  // ---------- View: Chamber Controls ----------

  function renderChamberView(ws) {
    if (state.lastInviteToken) {
      ws.appendChild(
        el("section", { className: "panel" }, [
          el("div", { className: "panel-head" }, [
            el("div", null, [
              el("h2", { className: "panel-title", text: "One-time invite token for " + state.lastInviteToken.email }),
              el("p", { className: "panel-sub", text: "Share this token so the junior can activate their seat via Accept Invite. It will not be shown again." }),
            ]),
            el("button", {
              type: "button",
              className: "btn btn-quiet btn-sm",
              text: "Dismiss",
              onClick: function () { state.lastInviteToken = null; render(); },
            }),
          ]),
          el("div", { className: "panel-body form-stack" }, [
            el("div", { className: "token-box", text: state.lastInviteToken.token }),
            el("div", { className: "inline-note mono", text: "Expires " + fmtDate(state.lastInviteToken.expires_at) }),
          ]),
        ])
      );
    }

    // Members table
    const memBody = el("tbody");
    state.chamberMembers.forEach(function (mem) {
      memBody.appendChild(
        el("tr", null, [
          el("td", { style: { fontWeight: "600" }, text: mem.name }),
          el("td", { className: "mono", style: { fontSize: "12px" }, text: mem.email }),
          el("td", { text: humanRole(mem.role) }),
          el("td", { className: mem.status === "active" ? "state-ok" : "state-warn", style: { fontWeight: "600" }, text: mem.status === "active" ? "Active" : "Invited" }),
        ])
      );
    });

    ws.appendChild(
      el("section", { className: "panel" }, [
        el("div", { className: "panel-head" }, [
          el("div", null, [
            el("h2", { className: "panel-title", text: "Chamber members" }),
            el("p", { className: "panel-sub", text: state.chamberSeatsUsed + " of " + state.chamberSeatLimit + " seats used." }),
          ]),
        ]),
        el("div", { className: "panel-body tight table-wrap" }, [
          el("table", { className: "data-table" }, [
            el("thead", null, [
              el("tr", null, [
                el("th", { text: "Name" }),
                el("th", { text: "Email" }),
                el("th", { text: "Role" }),
                el("th", { text: "Status" }),
              ]),
            ]),
            memBody,
          ]),
        ]),
      ])
    );

    // Matter assignments & archive (signing advocate only)
    if (isAdvocate()) {
      const juniors = state.chamberMembers.filter(function (mem) { return mem.role === "junior"; });
      const matBody = el("tbody");
      state.matters.forEach(function (m) {
        const assignCell = el("td");
        if (!juniors.length) {
          assignCell.appendChild(el("span", { className: "inline-note", text: "Invite a junior to assign matters" }));
        } else {
          const wrap = el("div", { className: "assign-chips" });
          juniors.forEach(function (j) {
            const cb = el("input", {
              type: "checkbox",
              checked: (m.assigned_to_ids || []).includes(j.id),
              onChange: async function () {
                const next = new Set(m.assigned_to_ids || []);
                if (cb.checked) next.add(j.id);
                else next.delete(j.id);
                try {
                  const res = await apiFetch("/api/matters/" + encodeURIComponent(m.id) + "/assign", {
                    method: "POST",
                    body: { member_ids: Array.from(next) },
                  });
                  m.assigned_to_ids = res.matter.assigned_to_ids;
                  if (state.activeMatter && state.activeMatter.id === m.id) applyMatterUpdate(res.matter);
                  toast("Assignment saved.", "ok");
                } catch (err) {
                  cb.checked = !cb.checked;
                  toast(err.message, "error");
                }
              },
            });
            wrap.appendChild(el("label", { className: "checkbox-row", style: { alignItems: "center" } }, [cb, el("span", { text: j.name })]));
          });
          assignCell.appendChild(wrap);
        }

        const isArch = m.status === "archived";
        matBody.appendChild(
          el("tr", null, [
            el("td", null, [
              el("button", { type: "button", className: "text-link-btn", text: m.title, onClick: function () { selectMatter(m.id, "files"); } }),
              el("div", { className: "inline-note mono", text: m.case_number || humanStatus(m.status) }),
            ]),
            assignCell,
            el("td", null, [
              el("button", {
                type: "button",
                className: "btn btn-outline btn-sm",
                text: isArch ? "Reopen" : "Archive",
                onClick: async function () {
                  try {
                    const res = await apiFetch("/api/matters/" + encodeURIComponent(m.id) + "/archive", {
                      method: "POST",
                      body: { archive: !isArch },
                    });
                    if (state.activeMatter && state.activeMatter.id === m.id) applyMatterUpdate(res.matter);
                    await refreshMatters();
                    await refreshChamberData();
                    render();
                  } catch (err) {
                    toast(err.message, "error");
                  }
                },
              }),
            ]),
          ])
        );
      });

      ws.appendChild(
        el("section", { className: "panel" }, [
          el("div", { className: "panel-head" }, [
            el("div", null, [
              el("h2", { className: "panel-title", text: "Matter assignments & status" }),
              el("p", { className: "panel-sub", text: "Juniors see only matters assigned to them. Archived matters free up open-matter slots." }),
            ]),
          ]),
          el("div", { className: "panel-body tight table-wrap" }, [
            el("table", { className: "data-table" }, [
              el("thead", null, [
                el("tr", null, [
                  el("th", { text: "Matter" }),
                  el("th", { text: "Assigned juniors" }),
                  el("th", { text: "Status" }),
                ]),
              ]),
              matBody,
            ]),
          ]),
        ])
      );

      // Chamber audit log
      const abody = el("tbody");
      state.chamberAudit.slice(0, 60).forEach(function (a) {
        abody.appendChild(
          el("tr", null, [
            el("td", { className: "mono", style: { whiteSpace: "nowrap", fontSize: "12px" }, text: fmtDate(a.at) }),
            el("td", { text: a.matter_title || "Chamber" }),
            el("td", { style: { fontWeight: "600" }, text: a.actor_name }),
            el("td", { style: { fontWeight: "600" }, text: a.action }),
            el("td", { text: a.detail }),
          ])
        );
      });
      ws.appendChild(
        el("section", { className: "panel" }, [
          el("div", { className: "panel-head" }, [
            el("div", null, [
              el("h2", { className: "panel-title", text: "Chamber audit trail" }),
              el("p", { className: "panel-sub", text: "Recent activity across the chamber and all matters." }),
            ]),
          ]),
          el("div", { className: "panel-body tight table-wrap" }, [
            el("table", { className: "data-table" }, [
              el("thead", null, [
                el("tr", null, [
                  el("th", { text: "Time" }),
                  el("th", { text: "Scope" }),
                  el("th", { text: "Actor" }),
                  el("th", { text: "Action" }),
                  el("th", { text: "Detail" }),
                ]),
              ]),
              abody,
            ]),
          ]),
        ])
      );
    }
  }

  // ---------- Wire static shell controls ----------

  document.addEventListener("DOMContentLoaded", function () {
    document.getElementById("newMatterBtn").addEventListener("click", openNewMatterModal);
    document.getElementById("signOutBtn").addEventListener("click", function () { signOut(false); });
    document.getElementById("modalClose").addEventListener("click", closeModal);
    document.getElementById("modalScrim").addEventListener("click", function (ev) {
      if (ev.target === ev.currentTarget) closeModal();
    });
    document.getElementById("mobileMenuBtn").addEventListener("click", function () {
      document.getElementById("sidebar").classList.add("is-open");
      document.getElementById("sidebarScrim").hidden = false;
    });
    document.getElementById("sidebarScrim").addEventListener("click", closeMobileSidebar);
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") closeModal();
    });
    boot();
  });
})();
