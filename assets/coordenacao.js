/* ==========================================================
   Área da coordenação — lê a planilha via Apps Script
   ========================================================== */
(function () {
  "use strict";

  var CONFIG = window.PORTAL_CONFIG || {};
  var API_URL = (CONFIG.APPS_SCRIPT_URL || "").trim();
  var DEMO = !API_URL || /[?&]demo=1\b/.test(location.search);
  var KEY_STORAGE = "univc-coord-chave";

  var SIT_CORES = {
    "Aguardando análise": ["#fff4d6", "#8a5a00", "#e0a100"],
    "Em análise": ["#e7f0fd", "#1d4f91", "#3b7dd8"],
    "Pendência com o aluno": ["#fdecec", "#b42318", "#e5484d"],
    "Aprovado": ["#e2f5ea", "#0f8a4b", "#22a861"],
    "Relatório entregue": ["#def3f1", "#0b6b63", "#1aa198"],
    "Concluído": ["#d8eadf", "#06452c", "#06452c"],
    "Indeferido": ["#eceeed", "#4b5550", "#8b9590"],
  };
  var DOCS = [
    { link: "Link TCE", status: "Status TCE", label: "TCE", nome: "Termo de Compromisso" },
    { link: "Link Plano de Atividades", status: "Status Plano", label: "Plano", nome: "Plano de Atividades" },
    { link: "Link Seguro", status: "Status Seguro", label: "Seguro", nome: "Apólice de seguro", opcional: true },
    { link: "Link Relatório", status: "Status Relatório", label: "Relatório", nome: "Relatório final" },
    { link: "Link Avaliação", status: "Status Avaliação", label: "Avaliação", nome: "Ficha de avaliação", opcional: true },
    { link: "Link Frequência", status: "Status Frequência", label: "Frequência", nome: "Folha de frequência", opcional: true },
  ];
  var STATUS_RUIM = ["Privado", "Não encontrado", "Inválido", "Não verificado"];

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var state = {
    chave: "",
    estagios: [],
    empresas: [],
    situacoes: Object.keys(SIT_CORES),
    sort: { key: "Data do cadastro", dir: -1 },
    atual: null,
  };

  /* ---------------- utilidades ---------------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function norm(s) { return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
  function digits(s) { return String(s || "").replace(/\D/g, ""); }
  function store(fn) { try { return fn(window.sessionStorage); } catch (e) { return null; } }

  function fmtDate(v, withTime) {
    var s = String(v || "");
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
    if (!m) return s;
    var d = m[3] + "/" + m[2] + "/" + m[1];
    return withTime && m[4] ? d + " " + m[4] + ":" + m[5] : d;
  }

  function isSafeUrl(u) { return /^https:\/\//i.test(String(u || "")); }

  var toastTimer;
  function toast(msg) {
    var t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3000);
  }

  function sitBadge(s) {
    var c = SIT_CORES[s] || ["#eef2ef", "#5b6b62"];
    return '<span class="sit" style="--sb:' + c[0] + ";--sc:" + c[1] + '">' + esc(s || "—") + "</span>";
  }

  function linksRuins(e) {
    return DOCS.filter(function (d) { return e[d.link] && STATUS_RUIM.indexOf(e[d.status]) >= 0; });
  }

  /* ---------------- API ---------------- */
  function api(action, data) {
    if (DEMO) return demoApi(action, data);
    data = data || {};
    data.chave = state.chave;
    return fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: action, data: data }),
    }).then(function (r) {
      if (!r.ok) throw new Error("Falha de conexão (HTTP " + r.status + ").");
      return r.json();
    }).then(function (res) {
      if (res && res.auth === false && action !== "adminLogin") {
        logout();
        throw new Error(res.error);
      }
      if (res && !res.ok && /Ação desconhecida/.test(res.error || "")) {
        throw new Error("O Apps Script publicado ainda não tem a área da coordenação. Atualize o Code.gs e publique uma nova versão.");
      }
      return res;
    });
  }

  /* ---------------- login ---------------- */
  function showLogin(msg) {
    $("#loginView").hidden = false;
    $("#dashView").hidden = true;
    $("#topActions").hidden = true;
    var err = $("#loginError");
    err.hidden = !msg; err.textContent = msg || "";
    $("#chave").focus();
  }

  function logout() {
    state.chave = "";
    store(function (s) { s.removeItem(KEY_STORAGE); });
    closeDrawer();
    showLogin();
  }

  $("#loginForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var chave = $("#chave").value.trim();
    if (!chave && !DEMO) { showLogin("Informe a chave de acesso."); return; }
    var btn = $("#btnLogin");
    btn.disabled = true; btn.textContent = "Entrando…";
    state.chave = chave;
    api("adminLogin", {}).then(function (res) {
      if (!res.ok) throw new Error(res.error || "Não foi possível entrar.");
      if ($("#lembrar").checked) store(function (s) { s.setItem(KEY_STORAGE, chave); });
      $("#chave").value = "";
      return load();
    }).catch(function (err) {
      state.chave = "";
      showLogin(err.message);
    }).then(function () {
      btn.disabled = false; btn.textContent = "Entrar";
    });
  });

  $("#btnLogout").addEventListener("click", logout);

  /* ---------------- carga ---------------- */
  function load() {
    $("#loading").hidden = false;
    return api("adminListar", {}).then(function (res) {
      if (!res.ok) throw new Error(res.error || "Não foi possível carregar os dados.");
      state.estagios = res.estagios || [];
      state.empresas = res.empresas || [];
      if (res.situacoes && res.situacoes.length) state.situacoes = res.situacoes;
      if (res.planilhaUrl && isSafeUrl(res.planilhaUrl)) $("#btnSheet").href = res.planilhaUrl;
      else $("#btnSheet").hidden = true;
      $("#updatedAt").textContent = "Atualizado às " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      $("#loginView").hidden = true;
      $("#dashView").hidden = false;
      $("#topActions").hidden = false;
      fillFilterOptions();
      renderAll();
    }).catch(function (err) {
      if (!state.chave && !DEMO) return;
      if ($("#dashView").hidden) showLogin(err.message);
      else toast(err.message);
    }).then(function () {
      $("#loading").hidden = true;
    });
  }

  $("#btnRefresh").addEventListener("click", function () { load(); });

  /* ---------------- filtros ---------------- */
  function fillFilterOptions() {
    var cursos = {};
    state.estagios.forEach(function (e) { if (e.Curso) cursos[e.Curso] = true; });
    setOptions($("#fCurso"), "Todos os cursos", Object.keys(cursos).sort(function (a, b) { return a.localeCompare(b, "pt-BR"); }));
    setOptions($("#fSituacao"), "Todas as situações", state.situacoes);
    var sel = $("#dSituacao");
    sel.innerHTML = state.situacoes.map(function (s) { return "<option>" + esc(s) + "</option>"; }).join("");
  }

  function setOptions(sel, first, values) {
    var cur = sel.value;
    sel.innerHTML = '<option value="">' + esc(first) + "</option>" +
      values.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + "</option>"; }).join("");
    if (values.indexOf(cur) >= 0) sel.value = cur;
  }

  function filtrados() {
    var q = norm($("#fBusca").value.trim());
    var qd = digits(q);
    var curso = $("#fCurso").value, sit = $("#fSituacao").value, tipo = $("#fTipo").value;
    var soProb = $("#fProblema").checked, rel = $("#fRelatorio").value;
    return state.estagios.filter(function (e) {
      if (curso && e.Curso !== curso) return false;
      if (sit && e["Situação"] !== sit) return false;
      if (tipo && e.Tipo !== tipo) return false;
      if (soProb && !linksRuins(e).length) return false;
      if (rel === "sim" && !e["Link Relatório"]) return false;
      if (rel === "nao" && e["Link Relatório"]) return false;
      if (q) {
        var hay = norm([e.Nome, e.Protocolo, e["Matrícula"], e.Empresa, e["E-mail"], e.Orientador].join(" "));
        var hayD = digits([e.CPF, e.CNPJ, e["Matrícula"]].join(" "));
        if (hay.indexOf(q) < 0 && !(qd.length >= 3 && hayD.indexOf(qd) >= 0)) return false;
      }
      return true;
    });
  }

  ["#fBusca", "#fCurso", "#fSituacao", "#fTipo", "#fRelatorio", "#fProblema"].forEach(function (id) {
    $(id).addEventListener(id === "#fBusca" ? "input" : "change", renderAll);
  });

  $("#btnClear").addEventListener("click", function () {
    $("#fBusca").value = ""; $("#fCurso").value = ""; $("#fSituacao").value = ""; $("#fTipo").value = ""; $("#fRelatorio").value = "";
    $("#fProblema").checked = false;
    renderAll();
  });

  /* ---------------- render ---------------- */
  function renderAll() {
    renderKpis();
    renderCharts();
    renderTable();
    renderEmpresas();
  }

  function renderKpis() {
    var E = state.estagios;
    var count = function (s) { return E.filter(function (e) { return e["Situação"] === s; }).length; };
    var prob = E.filter(function (e) { return linksRuins(e).length; }).length;
    var rel = E.filter(function (e) { return e["Link Relatório"]; }).length;
    var kpis = [
      { label: "Cadastros", value: E.length, sub: state.empresas.length + " empresas", color: "#06452c", act: function () { $("#btnClear").click(); } },
      { label: "Aguardando análise", value: count("Aguardando análise"), sub: "novos para analisar", color: "#e0a100", act: function () { quick("Aguardando análise"); } },
      { label: "Pendências", value: count("Pendência com o aluno"), sub: "com o aluno", color: "#e5484d", act: function () { quick("Pendência com o aluno"); } },
      { label: "Relatórios entregues", value: rel, sub: E.length ? Math.round(rel / E.length * 100) + "% dos cadastros" : "—", color: "#1aa198", act: function () { $("#btnClear").click(); $("#fRelatorio").value = "sim"; renderAll(); } },
      { label: "Links com problema", value: prob, sub: "privados ou apagados", color: "#b42318", act: function () { $("#btnClear").click(); $("#fProblema").checked = true; renderAll(); } },
    ];
    var box = $("#kpis");
    box.innerHTML = kpis.map(function (k, i) {
      return '<button type="button" class="kpi" data-i="' + i + '" style="--kpi:' + k.color + '"><span class="kpi-label">' + esc(k.label) +
        '</span><span class="kpi-value">' + k.value + '</span><span class="kpi-sub">' + esc(k.sub) + "</span></button>";
    }).join("");
    $$(".kpi", box).forEach(function (b) {
      b.addEventListener("click", function () { kpis[Number(b.dataset.i)].act(); scrollToTable(); });
    });
  }

  function quick(sit) {
    $("#btnClear").click();
    $("#fSituacao").value = sit;
    renderAll();
  }

  function scrollToTable() {
    var t = $(".adm-tabs");
    window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - 90, behavior: "smooth" });
  }

  function bars(el, rows, activeValue, onPick) {
    if (!rows.length) { el.innerHTML = '<div class="bars-empty">Sem dados ainda.</div>'; return; }
    var max = Math.max.apply(null, rows.map(function (r) { return r.n; }));
    el.innerHTML = rows.map(function (r, i) {
      return '<button type="button" class="bar' + (r.key === activeValue ? " is-active" : "") + '" data-i="' + i + '" title="' + esc(r.key) + '">' +
        '<span class="bar-label">' + esc(r.key) + '</span><span class="bar-track"><span class="bar-fill" style="width:' + (r.n / max * 100) + "%" + (r.color ? ";--c:" + r.color : "") + '"></span></span>' +
        '<span class="bar-val">' + r.n + "</span></button>";
    }).join("");
    $$(".bar", el).forEach(function (b) {
      b.addEventListener("click", function () { onPick(rows[Number(b.dataset.i)].key); });
    });
  }

  function renderCharts() {
    var porCurso = {}, porSit = {};
    state.estagios.forEach(function (e) {
      porCurso[e.Curso || "—"] = (porCurso[e.Curso || "—"] || 0) + 1;
      porSit[e["Situação"] || "—"] = (porSit[e["Situação"] || "—"] || 0) + 1;
    });
    var cursoRows = Object.keys(porCurso).map(function (k) { return { key: k, n: porCurso[k] }; })
      .sort(function (a, b) { return b.n - a.n || a.key.localeCompare(b.key, "pt-BR"); });
    bars($("#chartCursos"), cursoRows, $("#fCurso").value, function (k) {
      $("#fCurso").value = $("#fCurso").value === k ? "" : k; renderAll();
    });
    var sitRows = state.situacoes.filter(function (s) { return porSit[s]; })
      .map(function (s) { return { key: s, n: porSit[s], color: (SIT_CORES[s] || [])[2] }; });
    bars($("#chartSituacoes"), sitRows, $("#fSituacao").value, function (k) {
      $("#fSituacao").value = $("#fSituacao").value === k ? "" : k; renderAll();
    });
  }

  function docChips(e) {
    return '<div class="docs">' + DOCS.filter(function (d) { return !d.opcional || e[d.link]; }).map(function (d) {
      var st = e[d.status];
      if (!e[d.link]) return '<span class="doc-chip" title="' + esc(d.nome) + ': não enviado">' + d.label + "</span>";
      var ok = st === "Público";
      return '<span class="doc-chip ' + (ok ? "ok" : "bad") + '" title="' + esc(d.nome) + ": " + esc(st || "?") + '">' + (ok ? "✓ " : "✗ ") + d.label + "</span>";
    }).join("") + "</div>";
  }

  function sortRows(rows) {
    var k = state.sort.key, dir = state.sort.dir;
    return rows.slice().sort(function (a, b) {
      var x = String(a[k] == null ? "" : a[k]), y = String(b[k] == null ? "" : b[k]);
      return x.localeCompare(y, "pt-BR", { numeric: true }) * dir;
    });
  }

  function renderTable() {
    var rows = sortRows(filtrados());
    var tbody = $("#tblEstagios tbody");
    tbody.innerHTML = rows.map(function (e) {
      return '<tr tabindex="0" data-proto="' + esc(e.Protocolo) + '">' +
        '<td><span class="t-proto">' + esc(e.Protocolo) + "</span></td>" +
        '<td><span class="t-main">' + esc(e.Nome) + '</span><span class="t-sub">Mat. ' + esc(e["Matrícula"]) + " · " + esc(e["Período"]) + " " + esc(e.Turno) + "</span></td>" +
        "<td>" + esc(e.Curso) + '<span class="t-sub">' + esc(e.Tipo) + "</span></td>" +
        "<td>" + esc(e.Empresa) + '<span class="t-sub">' + esc(e.Cidade) + (e.UF ? "/" + esc(e.UF) : "") + "</span></td>" +
        '<td class="nowrap">' + fmtDate(e["Início"]) + '<span class="t-sub">até ' + fmtDate(e["Término"]) + "</span></td>" +
        "<td>" + docChips(e) + "</td>" +
        "<td>" + sitBadge(e["Situação"]) + "</td>" +
        '<td class="nowrap">' + fmtDate(e["Data do cadastro"], true) + "</td></tr>";
    }).join("");
    $("#emptyEstagios").hidden = rows.length > 0;
    $("#countEstagios").textContent = state.estagios.length;
    $("#resultCount").textContent = rows.length === state.estagios.length
      ? rows.length + " cadastro(s)"
      : rows.length + " de " + state.estagios.length + " cadastro(s)";
    $$("tr", tbody).forEach(function (tr) {
      var open = function () { openDrawer(tr.dataset.proto); };
      tr.addEventListener("click", open);
      tr.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); } });
    });
    $$("#tblEstagios th[data-sort]").forEach(function (th) {
      var on = th.dataset.sort === state.sort.key;
      th.classList.toggle("is-sorted", on);
      th.classList.toggle("asc", on && state.sort.dir === 1);
      th.classList.toggle("desc", on && state.sort.dir === -1);
    });
  }

  $$("#tblEstagios th[data-sort]").forEach(function (th) {
    th.addEventListener("click", function () {
      var k = th.dataset.sort;
      state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : 1 };
      renderTable();
    });
  });

  function renderEmpresas() {
    var q = norm($("#fEmpresa").value.trim()), qd = digits(q);
    var rows = state.empresas.filter(function (c) {
      if (!q) return true;
      return norm([c["Razão social"], c.Cidade].join(" ")).indexOf(q) >= 0 || (qd.length >= 3 && digits(c.CNPJ).indexOf(qd) >= 0);
    }).sort(function (a, b) { return (Number(b["Nº de estagiários"]) || 0) - (Number(a["Nº de estagiários"]) || 0); });
    $("#tblEmpresas tbody").innerHTML = rows.map(function (c) {
      return '<tr data-cnpj="' + esc(c.CNPJ) + '"><td><span class="t-main">' + esc(c["Razão social"]) + '</span><span class="t-sub">' + esc(c["Endereço"]) + "</span></td>" +
        '<td class="nowrap">' + esc(c.CNPJ) + "</td><td>" + esc(c.Cidade) + (c.UF ? "/" + esc(c.UF) : "") + "</td>" +
        "<td>" + esc(c.Telefone) + '<span class="t-sub">' + esc(c["E-mail"]) + "</span></td>" +
        '<td class="num"><strong>' + esc(c["Nº de estagiários"]) + "</strong></td>" +
        '<td class="nowrap">' + fmtDate(c["Último cadastro"]) + "</td></tr>";
    }).join("");
    $("#emptyEmpresas").hidden = rows.length > 0;
    $("#countEmpresas").textContent = state.empresas.length;
    // clicar numa empresa mostra os estagiários dela
    $$("#tblEmpresas tbody tr").forEach(function (tr) {
      tr.addEventListener("click", function () {
        switchTab("estagios");
        $("#btnClear").click();
        $("#fBusca").value = tr.dataset.cnpj;
        renderAll();
      });
    });
  }

  $("#fEmpresa").addEventListener("input", renderEmpresas);

  /* ---------------- abas ---------------- */
  function switchTab(name) {
    $$(".adm-tab").forEach(function (t) {
      var on = t.dataset.tab === name;
      t.classList.toggle("is-active", on);
      t.setAttribute("aria-selected", on);
    });
    $$("[data-tabpanel]").forEach(function (p) { p.hidden = p.dataset.tabpanel !== name; });
  }
  $$(".adm-tab").forEach(function (t) { t.addEventListener("click", function () { switchTab(t.dataset.tab); }); });

  /* ---------------- detalhe ---------------- */
  var lastFocus = null;

  function dl(rows) {
    return '<dl class="d-grid">' + rows.filter(function (r) { return r[1] !== undefined; }).map(function (r) {
      return "<dt>" + r[0] + "</dt><dd>" + (r[2] ? r[1] : esc(r[1] === "" || r[1] == null ? "—" : r[1])) + "</dd>";
    }).join("") + "</dl>";
  }

  function mailto(v) { return v ? '<a href="mailto:' + esc(v) + '">' + esc(v) + "</a>" : "—"; }
  function tel(v) { var d = digits(v); return d ? '<a href="https://wa.me/55' + d + '" target="_blank" rel="noopener">' + esc(v) + "</a>" : "—"; }

  function renderDrawer(e) {
    $("#drawerProto").textContent = e.Protocolo;
    $("#drawerTitle").textContent = e.Nome || "";
    $("#drawerSub").textContent = [e.Curso, e["Período"] && e["Período"] + " período", e.Turno].filter(Boolean).join(" · ");

    var docs = DOCS.map(function (d) {
      var url = e[d.link], st = e[d.status];
      if (!url) return '<div class="d-doc missing"><span>' + esc(d.nome) + '</span><span>' + (d.opcional ? "não enviado (opcional)" : "não enviado") + "</span></div>";
      var ok = st === "Público";
      var open = isSafeUrl(url) ? '<a class="btn btn-ghost btn-sm" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Abrir ↗</a>' : "";
      return '<div class="d-doc"><span>' + esc(d.nome) + '</span><span class="d-doc-right"><span class="doc-chip ' + (ok ? "ok" : "bad") + '">' + (ok ? "✓ " : "✗ ") + esc(st || "?") + "</span>" + open + "</span></div>";
    }).join("");

    $("#drawerBody").innerHTML =
      '<div class="d-section"><h3>Documentos</h3><div class="d-docs">' + docs + "</div>" +
        '<p class="note">Última verificação dos links: ' + (fmtDate(e["Última verificação de links"], true) || "—") +
        (e["Data entrega relatório"] ? " · Relatório entregue em " + fmtDate(e["Data entrega relatório"], true) : "") + "</p></div>" +
      '<div class="d-section"><h3>Aluno</h3>' + dl([
        ["CPF", e.CPF], ["Matrícula", e["Matrícula"]], ["Nascimento", fmtDate(e["Data de nascimento"])],
        ["Celular", tel(e.Celular), true], ["E-mail", mailto(e["E-mail"]), true],
      ]) + "</div>" +
      '<div class="d-section"><h3>Estágio</h3>' + dl([
        ["Tipo", e.Tipo], ["Modalidade", e.Modalidade],
        ["Período", fmtDate(e["Início"]) + " a " + fmtDate(e["Término"])],
        ["Carga horária", (e["Horas/semana"] || "—") + " h/semana · " + (e["Carga total"] || "—") + " h no total"],
        ["Orientador(a)", e.Orientador], ["Atividades", e.Atividades],
      ]) + "</div>" +
      '<div class="d-section"><h3>Empresa</h3>' + dl([
        ["Empresa", e.Empresa], ["CNPJ", e.CNPJ], ["Endereço", [e["Endereço"], [e.Cidade, e.UF].filter(Boolean).join("/")].filter(Boolean).join(" — ")],
        ["Supervisor(a)", [e.Supervisor, e["Cargo do supervisor"]].filter(Boolean).join(" · ")],
        ["E-mail supervisor", mailto(e["E-mail do supervisor"]), true], ["Telefone supervisor", tel(e["Telefone do supervisor"]), true],
      ]) + "</div>" +
      '<div class="d-section"><h3>Registro</h3>' + dl([["Cadastrado em", fmtDate(e["Data do cadastro"], true)]]) + "</div>";

    $("#dSituacao").value = e["Situação"] || state.situacoes[0];
    $("#dObs").value = e["Observações da coordenação"] || "";
    $("#drawerError").hidden = true;
  }

  function openDrawer(proto) {
    var e = state.estagios.filter(function (x) { return x.Protocolo === proto; })[0];
    if (!e) return;
    state.atual = e;
    lastFocus = document.activeElement;
    renderDrawer(e);
    $("#drawer").hidden = false;
    $("#drawerBackdrop").hidden = false;
    document.body.style.overflow = "hidden";
    $("#drawerBody").scrollTop = 0;
    $("#drawerClose").focus();
  }

  function closeDrawer() {
    $("#drawer").hidden = true;
    $("#drawerBackdrop").hidden = true;
    document.body.style.overflow = "";
    state.atual = null;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  $("#drawerClose").addEventListener("click", closeDrawer);
  $("#drawerBackdrop").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("#drawer").hidden) closeDrawer(); });

  function replaceRow(novo) {
    state.estagios = state.estagios.map(function (x) { return x.Protocolo === novo.Protocolo ? novo : x; });
    state.atual = novo;
    renderAll();
    renderDrawer(novo);
  }

  $("#statusForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var e = state.atual;
    if (!e) return;
    var btn = $("#btnSave");
    btn.disabled = true; btn.textContent = "Salvando…";
    api("adminAtualizar", { protocolo: e.Protocolo, situacao: $("#dSituacao").value, observacoes: $("#dObs").value })
      .then(function (res) {
        if (!res.ok) throw new Error(res.error || "Não foi possível salvar.");
        replaceRow(res.estagio);
        toast("Situação salva na planilha.");
      }).catch(function (err) {
        var el = $("#drawerError"); el.textContent = err.message; el.hidden = false;
      }).then(function () { btn.disabled = false; btn.textContent = "Salvar"; });
  });

  $("#btnRecheck").addEventListener("click", function () {
    var e = state.atual;
    if (!e) return;
    var btn = this;
    btn.disabled = true; btn.textContent = "Verificando…";
    api("adminReverificar", { protocolo: e.Protocolo }).then(function (res) {
      if (!res.ok) throw new Error(res.error || "Não foi possível verificar.");
      replaceRow(res.estagio);
      var ruins = linksRuins(res.estagio).length;
      toast(ruins ? ruins + " link(s) com problema." : "Todos os links estão públicos.");
    }).catch(function (err) {
      var el = $("#drawerError"); el.textContent = err.message; el.hidden = false;
    }).then(function () { btn.disabled = false; btn.textContent = "↻ Reverificar links"; });
  });

  /* ---------------- CSV ---------------- */
  $("#btnCsv").addEventListener("click", function () {
    var rows = sortRows(filtrados());
    if (!rows.length) { toast("Nada para exportar."); return; }
    var cols = Object.keys(rows[0]);
    var cell = function (v) {
      var s = String(v == null ? "" : v);
      if (/^[=+\-@]/.test(s)) s = "'" + s;
      return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    var csv = [cols.map(cell).join(";")].concat(rows.map(function (r) {
      return cols.map(function (c) { return cell(r[c]); }).join(";");
    })).join("\r\n");
    var blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "estagios-univc-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  /* ---------------- dados de exemplo ---------------- */
  var demoDB = null;
  function demoApi(action, data) {
    if (!demoDB) demoDB = gerarDemo();
    return new Promise(function (resolve) {
      setTimeout(function () {
        if (action === "adminLogin") return resolve({ ok: true });
        if (action === "adminListar") return resolve({ ok: true, estagios: JSON.parse(JSON.stringify(demoDB.estagios)), empresas: demoDB.empresas, situacoes: Object.keys(SIT_CORES), planilhaUrl: "" });
        var e = demoDB.estagios.filter(function (x) { return x.Protocolo === data.protocolo; })[0];
        if (!e) return resolve({ ok: false, error: "Protocolo não encontrado." });
        if (action === "adminAtualizar") { e["Situação"] = data.situacao; e["Observações da coordenação"] = data.observacoes; }
        if (action === "adminReverificar") e["Última verificação de links"] = new Date().toISOString().slice(0, 19);
        resolve({ ok: true, estagio: JSON.parse(JSON.stringify(e)) });
      }, 350);
    });
  }

  function gerarDemo() {
    var nomes = ["Ana Beatriz Souza", "Carlos Eduardo Lima", "Fernanda Oliveira", "Gabriel Santos", "Juliana Rocha", "Lucas Pereira", "Mariana Costa", "Pedro Henrique Alves", "Rafaela Martins", "Thiago Ribeiro", "Vitória Gomes", "Bruno Carvalho", "Camila Nunes", "Diego Fernandes"];
    var cursos = ["Enfermagem", "Direito", "Administração", "Psicologia", "Engenharia Civil", "Odontologia", "Fisioterapia", "Agronomia", "Enfermagem", "Ciências Contábeis", "Farmácia", "Direito", "Medicina Veterinária", "Enfermagem"];
    var empresas = [
      ["Hospital Exemplo São Mateus Ltda", "11.222.333/0001-81", "São Mateus", "ES"],
      ["Escritório Modelo Advocacia", "22.333.444/0001-05", "São Mateus", "ES"],
      ["Agro Exemplo Cooperativa", "33.444.555/0001-30", "Linhares", "ES"],
      ["Clínica Fictícia Saúde", "44.555.666/0001-54", "Nova Venécia", "ES"],
      ["Construtora Exemplo S.A.", "55.666.777/0001-79", "São Mateus", "ES"],
    ];
    var sits = ["Aguardando análise", "Aguardando análise", "Em análise", "Pendência com o aluno", "Aprovado", "Relatório entregue", "Aprovado", "Aguardando análise", "Concluído", "Em análise", "Aguardando análise", "Pendência com o aluno", "Aprovado", "Relatório entregue"];
    var estagios = nomes.map(function (n, i) {
      var emp = empresas[i % empresas.length];
      var dia = String(1 + i * 2).padStart(2, "0");
      var temRel = sits[i] === "Relatório entregue" || sits[i] === "Concluído";
      var drive = "https://drive.google.com/file/d/exemplo" + i + "/view";
      return {
        "Protocolo": "EST-2026-" + String(i + 1).padStart(6, "0"),
        "Data do cadastro": "2026-11-" + dia + "T" + String(8 + i % 10).padStart(2, "0") + ":15:00",
        "Situação": sits[i],
        "Nome": n, "CPF": "000.000.000-00", "Matrícula": String(20230100 + i), "Data de nascimento": "2003-04-1" + (i % 9),
        "Celular": "(27) 99999-00" + String(i).padStart(2, "0"), "E-mail": n.split(" ")[0].toLowerCase() + "@exemplo.com",
        "Curso": cursos[i], "Turno": i % 3 ? "Noturno" : "Matutino", "Período": (5 + i % 5) + "º",
        "Empresa": emp[0], "CNPJ": emp[1], "Endereço": "Rua Exemplo, " + (100 + i), "Cidade": emp[2], "UF": emp[3],
        "Supervisor": "Supervisor Exemplo " + (i + 1), "Cargo do supervisor": "Coordenador(a)", "E-mail do supervisor": "supervisor@exemplo.com", "Telefone do supervisor": "",
        "Tipo": i % 4 ? "Obrigatório" : "Não obrigatório", "Modalidade": "Presencial",
        "Início": "2026-08-01", "Término": "2026-12-15", "Horas/semana": 20 + (i % 3) * 5, "Carga total": 300, "Orientador": "Prof. Exemplo",
        "Atividades": "Acompanhamento das rotinas do setor e apoio às atividades supervisionadas.",
        "Link TCE": drive, "Status TCE": i === 3 ? "Privado" : "Público",
        "Link Plano de Atividades": drive, "Status Plano": i === 11 ? "Não encontrado" : "Público",
        "Link Seguro": i % 2 ? drive : "", "Status Seguro": i % 2 ? "Público" : "",
        "Link Relatório": temRel ? drive : "", "Status Relatório": temRel ? "Público" : "",
        "Link Avaliação": "", "Status Avaliação": "", "Link Frequência": "", "Status Frequência": "",
        "Data entrega relatório": temRel ? "2026-11-25T10:00:00" : "", "Última verificação de links": "2026-11-29T06:00:00",
        "Observações da coordenação": i === 3 ? "TCE está privado; aluna avisada por e-mail." : "",
      };
    });
    var emp = empresas.map(function (e, i) {
      return { "CNPJ": e[1], "Razão social": e[0], "Endereço": "Rua Exemplo, " + (100 + i), "Cidade": e[2], "UF": e[3], "Telefone": "(27) 3700-000" + i, "E-mail": "contato@exemplo.com",
        "Primeiro cadastro": "2026-11-01T09:00:00", "Último cadastro": "2026-11-2" + i + "T09:00:00",
        "Nº de estagiários": estagios.filter(function (x) { return x.CNPJ === e[1]; }).length };
    });
    return { estagios: estagios, empresas: emp };
  }

  /* ---------------- início ---------------- */
  function init() {
    if (DEMO) {
      $("#demoBanner").hidden = false;
      $("#btnSheet").hidden = true;
      load();
      return;
    }
    var salva = store(function (s) { return s.getItem(KEY_STORAGE); });
    if (salva) {
      state.chave = salva;
      load();
    } else {
      showLogin();
    }
  }

  init();
})();
