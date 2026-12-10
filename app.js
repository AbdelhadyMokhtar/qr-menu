/* ==========================================================================
   منيو QR — كل المنطق هنا. من غير أي مكتبة خارجية.
   ========================================================================== */
(function () {
  "use strict";

  var PALETTE = [
    ["#4a2f1a", "#8a5527"],
    ["#3f211c", "#8a3b28"],
    ["#2c3a24", "#4f6d36"],
    ["#2b2b46", "#4c4675"],
    ["#43251f", "#96502f"],
    ["#1f3a37", "#316d62"]
  ];

  var state = {
    data: null,
    items: {},          /* id -> { item, section } */
    order: [],          /* ids بالترتيب */
    qty: {},            /* id -> كمية */
    query: "",
    table: "",
    sheetOpen: false,
    sheetMode: null,
    pending: null
  };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) { return Number(n).toLocaleString("en-US"); }

  /* بحث عربي مرن: شيل التشكيل ووحّد الحروف */
  function norm(s) {
    return String(s == null ? "" : s)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ؤ/g, "و")
      .replace(/ئ/g, "ي")
      .replace(/ة/g, "ه")
      .toLowerCase()
      .trim();
  }

  function storeKey() {
    var name = state.data && state.data.restaurant ? state.data.restaurant.name : "menu";
    return "qrmenu:" + norm(name).replace(/\s+/g, "-");
  }
  function save() {
    try {
      localStorage.setItem(storeKey(), JSON.stringify({ order: state.order, qty: state.qty, table: state.table }));
    } catch (e) { /* الوضع الخاص بيقفل التخزين، مش مشكلة */ }
  }
  function load() {
    try {
      var raw = localStorage.getItem(storeKey());
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && d.qty && d.order) {
        state.qty = {};
        state.order = [];
        d.order.forEach(function (id) {
          if (state.items[id] && d.qty[id] > 0) {
            state.order.push(id);
            state.qty[id] = Math.min(99, Math.max(1, parseInt(d.qty[id], 10) || 1));
          }
        });
        if (!state.table && d.table) state.table = String(d.table);
      }
    } catch (e) { /* تجاهل */ }
  }

  /* ------------------------------------------------------------------ */
  /* بناء الصفحة                                                        */
  /* ------------------------------------------------------------------ */

  function start(data) {
    state.data = data;
    var r = data.restaurant || {};

    document.title = "نسخة تجريبية · المنيو · " + (r.name || "مطعم");
    $("#restaurantName").textContent = r.name || "المنيو";
    $("#tagline").textContent = r.tagline || "";
    $("#logo").textContent = r.logo || "🍽️";
    $("#footNote").textContent = r.note || "";
    $("#footName").textContent = r.name || "";

    var meta = [];
    if (r.hours) meta.push(["#i-clock", r.hours]);
    if (r.address) meta.push(["#i-pin", r.address]);
    $("#meta").innerHTML = meta.map(function (m) {
      return '<li><svg class="i" aria-hidden="true"><use href="' + m[0] + '"/></svg><span>' + esc(m[1]) + "</span></li>";
    }).join("");

    var params = new URLSearchParams(location.search);
    if (params.get("t")) state.table = String(params.get("t")).slice(0, 12);

    buildSections();
    buildTabs();
    load();
    paint();
    bind();
    $("#skeleton").hidden = true;
  }

  function buildSections() {
    var html = state.data.sections.map(function (sec, si) {
      var cards = sec.items.map(function (item, ii) {
        var id = sec.id + ":" + ii;
        state.items[id] = { item: item, section: sec };
        var p = PALETTE[(si * 2 + ii) % PALETTE.length];
        var badges = (item.badges || []).map(function (b) {
          var cls = "badge";
          if (b === "حار") cls += " badge--hot";
          else if (b === "نباتي") cls += " badge--veg";
          else if (b === "جديد") cls += " badge--new";
          return '<span class="' + cls + '">' + esc(b) + "</span>";
        }).join("");
        return '<article class="card" data-id="' + id + '" data-search="' +
            esc(norm(item.name + " " + (item.desc || "") + " " + (item.badges || []).join(" "))) +
            '" style="--i:' + Math.min(ii, 6) + '">' +
            '<button class="card-open" type="button" data-open="' + id + '">' +
              '<span class="thumb" style="--a:' + p[0] + ";--b:" + p[1] + '"><span class="thumb-e" aria-hidden="true">' + esc(item.emoji || "🍽️") + "</span></span>" +
              '<span class="card-main">' +
                '<span class="line1"><span class="name">' + esc(item.name) + "</span>" + badges + "</span>" +
                '<span class="desc">' + esc(item.desc || "") + "</span>" +
                '<span class="price-row"><span class="price">' + money(item.price) + "<i>" + esc(state.data.restaurant.currency || "ج.م") + "</i></span></span>" +
              "</span>" +
            "</button>" +
            '<button class="add" type="button" data-add="' + id + '" aria-label="أضف ' + esc(item.name) + ' للطلب">' +
              '<svg class="i" aria-hidden="true"><use href="#i-plus"/></svg>' +
            "</button>" +
          "</article>";
      }).join("");

      return '<section class="sec" id="sec-' + esc(sec.id) + '" data-sec="' + esc(sec.id) + '" data-name="' + esc(norm(sec.name)) + '">' +
          '<header class="sec-head">' +
            '<span class="sec-ico" aria-hidden="true">' + esc(sec.emoji || "•") + "</span>" +
            "<h2>" + esc(sec.name) + "</h2>" +
            (sec.note ? '<p class="sec-note">' + esc(sec.note) + "</p>" : "") +
          "</header>" +
          '<div class="cards">' + cards + "</div>" +
        "</section>";
    }).join("");

    $("#menu").insertAdjacentHTML("afterbegin", html);
  }

  function buildTabs() {
    $("#tabs").innerHTML = state.data.sections.map(function (sec) {
      return '<button class="tab" type="button" role="tab" aria-current="false" data-goto="' + esc(sec.id) + '">' +
        '<span class="em" aria-hidden="true">' + esc(sec.emoji || "•") + "</span>" + esc(sec.name) + "</button>";
    }).join("");
  }

  function paint() {
    /* حالة السلة على الكروت */
    $$(".add").forEach(function (btn) {
      var id = btn.getAttribute("data-add");
      var q = state.qty[id] || 0;
      if (q > 0) btn.setAttribute("data-qty", q);
      else btn.removeAttribute("data-qty");
    });
    var count = 0, total = 0;
    state.order.forEach(function (id) {
      var q = state.qty[id] || 0;
      count += q;
      total += q * state.items[id].item.price;
    });

    var bar = $("#orderbar");
    $("#obCount").textContent = count;
    $("#obTotal").textContent = money(total) + " " + (state.data.restaurant.currency || "ج.م");
    $("#obItems").textContent = count === 1 ? "صنف واحد" : count + " أصناف";

    if (count > 0) {
      if (bar.hidden) {
        bar.hidden = false;
        requestAnimationFrame(function () { bar.classList.add("show"); });
      }
    } else if (!bar.hidden) {
      bar.classList.remove("show");
      clearTimeout(paint._t);
      paint._t = setTimeout(function () { bar.hidden = true; }, 460);
    }

    var link = waLink();
    $("#barSend").setAttribute("href", link);
    var send = $("#send");
    if (send) send.setAttribute("href", link);
    save();
  }

  /* ------------------------------------------------------------------ */
  /* الواتساب                                                           */
  /* ------------------------------------------------------------------ */

  function waLink() {
    var r = state.data.restaurant || {};
    var cur = r.currency || "ج.م";
    var lines = ["طلب جديد من منيو " + (r.name || "")];
    if (state.table) lines.push("طاولة: " + state.table);
    lines.push("");
    var total = 0;
    state.order.forEach(function (id) {
      var rec = state.items[id];
      var q = state.qty[id] || 0;
      if (!q) return;
      var sum = q * rec.item.price;
      total += sum;
      lines.push("• " + rec.item.name + " × " + q + " = " + money(sum) + " " + cur);
    });
    lines.push("");
    lines.push("الإجمالي: " + money(total) + " " + cur);
    /* نسخة تجريبية: بنحتفظ بنص الرسالة للمعاينة، ومفيش فتح لواتساب على رقم placeholder */
    state.waText = lines.join("\n");
    return "#";
  }

  /* ------------------------------------------------------------------ */
  /* الأحداث                                                            */
  /* ------------------------------------------------------------------ */

  /* ---------- معاينة رسالة واتساب (نسخة تجريبية) ---------- */
  /* الرقم في الملفات placeholder، فبدل ما نفتح واتساب على رقم وهمي بنعرض الرسالة */
  function demoPreview(text, note) {
    var old = document.getElementById("demoPreview");
    if (old && old.parentNode) old.parentNode.removeChild(old);

    var wrap = document.createElement("div");
    wrap.id = "demoPreview";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "معاينة رسالة واتساب");
    wrap.style.cssText = "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(8,7,6,.74)";

    var box = document.createElement("div");
    box.style.cssText = "width:100%;max-width:420px;max-height:85vh;overflow:auto;background:#151311;color:#f5efe4;border:1px solid rgba(233,185,94,.38);border-radius:18px;padding:16px;box-shadow:0 22px 60px rgba(0,0,0,.55);font-family:inherit;direction:rtl;text-align:right";

    var head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px";
    var h = document.createElement("b");
    h.style.cssText = "font-size:15px";
    h.textContent = "معاينة رسالة واتساب";
    var x = document.createElement("button");
    x.type = "button";
    x.setAttribute("aria-label", "قفل");
    x.style.cssText = "background:none;border:0;color:#e9b95e;font:inherit;font-size:22px;line-height:1;cursor:pointer;padding:0 2px";
    x.textContent = "\u00d7";
    x.addEventListener("click", close);
    head.appendChild(h);
    head.appendChild(x);

    var tag = document.createElement("div");
    tag.style.cssText = "font-size:11.5px;font-weight:800;letter-spacing:.3px;color:#e9b95e;margin-bottom:8px";
    tag.textContent = "نسخة تجريبية — مفيش رسالة بتتبعت";

    var pre = document.createElement("div");
    pre.style.cssText = "white-space:pre-wrap;word-break:break-word;background:#0e0d0c;border:1px solid rgba(255,255,255,.09);border-radius:12px;padding:12px;font-size:13.5px;line-height:1.9";
    pre.textContent = text || "";

    var p = document.createElement("p");
    p.style.cssText = "margin:12px 0 0;font-size:12.5px;line-height:1.8;color:#c8bfb1";
    p.textContent = note || "دي معاينة الرسالة اللي بتتبعت. في النسخة الحقيقية الرسالة بتوصل لرقم المحل على واتساب مباشرة — الرقم هنا placeholder مش متظبط.";

    var ok = document.createElement("button");
    ok.type = "button";
    ok.style.cssText = "width:100%;margin-top:14px;padding:12px;border-radius:12px;border:1px solid rgba(233,185,94,.45);background:rgba(233,185,94,.14);color:#e9b95e;font:inherit;font-weight:700;cursor:pointer";
    ok.textContent = "تمام";
    ok.addEventListener("click", close);

    box.appendChild(head);
    box.appendChild(tag);
    box.appendChild(pre);
    box.appendChild(p);
    box.appendChild(ok);
    wrap.appendChild(box);
    document.body.appendChild(wrap);
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    document.addEventListener("keydown", onKey);
    try { ok.focus({ preventScroll: true }); } catch (e) {}

    function close() {
      document.removeEventListener("keydown", onKey);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
  }

  function bind() {
    /* زرار واتساب (الشريط أو الشيت) بيعرض معاينة الرسالة بدل ما يفتح واتساب */
    document.addEventListener("click", function (e) {
      var a = e.target && e.target.closest ? e.target.closest("a.btn-wa") : null;
      if (!a) return;
      e.preventDefault();
      demoPreview(state.waText, "في النسخة الحقيقية الرسالة دي بتوصل لرقم المطعم على واتساب. النسخة دي تجريبية والرقم placeholder، فمفيش رسالة بتتبعت.");
    });
    $("#menu").addEventListener("click", function (e) {
      var add = e.target.closest("[data-add]");
      if (add) { e.preventDefault(); addTo(add.getAttribute("data-add")); return; }
      var open = e.target.closest("[data-open]");
      if (open) { e.preventDefault(); openItem(open.getAttribute("data-open")); }
    });

    $("#tabs").addEventListener("click", function (e) {
      var tab = e.target.closest("[data-goto]");
      if (!tab) return;
      var id = tab.getAttribute("data-goto");
      if (state.query) { $("#q").value = ""; state.query = ""; filter(""); }
      var sec = document.getElementById("sec-" + id);
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveTab(id);
    });

    var q = $("#q"), timer = null;
    q.addEventListener("input", function () {
      var v = q.value;
      $("#clear").hidden = !v;
      clearTimeout(timer);
      timer = setTimeout(function () { filter(v); }, 90);
    });
    q.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { q.value = ""; $("#clear").hidden = true; filter(""); }
    });
    $("#clear").addEventListener("click", function () {
      q.value = ""; $("#clear").hidden = true; filter(""); q.focus();
    });

    $("#review").addEventListener("click", openCart);
    $("#scrim").addEventListener("click", closeSheet);
    $("#sheetX").addEventListener("click", closeSheet);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && state.sheetOpen) closeSheet();
    });

    $("#sheetBody").addEventListener("click", function (e) {
      var step = e.target.closest("[data-step]");
      if (step) {
        change(step.getAttribute("data-step"), parseInt(step.getAttribute("data-by"), 10));
        return;
      }
      var pstep = e.target.closest("[data-pstep]");
      if (pstep) {
        stepPending(parseInt(pstep.getAttribute("data-pstep"), 10));
        return;
      }
      var addSheet = e.target.closest("[data-add-sheet]");
      if (addSheet) {
        var id = addSheet.getAttribute("data-add-sheet");
        var n = state.pending && state.pending.id === id ? state.pending.qty : 1;
        addTo(id, n);
        closeSheet();
      }
    });
    $("#sheetBody").addEventListener("input", function (e) {
      if (e.target.id === "tableInput") {
        state.table = e.target.value.replace(/[^\d\u0660-\u0669]/g, "").slice(0, 4);
        save();
      }
    });

    document.addEventListener("scroll", spy, { passive: true });
    observe();
  }

  function addTo(id, by) {
    if (!state.items[id]) return;
    var n = Math.max(1, parseInt(by, 10) || 1);
    if (!state.qty[id]) { state.qty[id] = Math.min(99, n); state.order.push(id); }
    else state.qty[id] = Math.min(99, state.qty[id] + n);
    paint();
    var c = $("#obCount");
    c.classList.remove("bump");
    void c.offsetWidth;
    c.classList.add("bump");
    toast("اتضاف: " + state.items[id].item.name);
    if (state.sheetOpen && state.sheetMode === "cart") renderSheet();
  }

  function change(id, by) {
    if (!state.qty[id]) return;
    state.qty[id] += by;
    if (state.qty[id] <= 0) {
      delete state.qty[id];
      state.order = state.order.filter(function (x) { return x !== id; });
    }
    paint();
    if (state.sheetMode === "cart") renderSheet();
    if (!state.order.length) toast("الطلب فضي");
  }

  function stepPending(by) {
    if (!state.pending) return;
    state.pending.qty = Math.max(1, Math.min(99, state.pending.qty + by));
    renderItemSheet();
  }

  /* ------------------------------------------------------------------ */
  /* البحث والفلترة                                                     */
  /* ------------------------------------------------------------------ */

  function filter(raw) {
    state.query = norm(raw);
    var shown = 0;
    $$(".sec").forEach(function (sec) {
      var secMatch = state.query && norm(sec.getAttribute("data-name")).indexOf(state.query) > -1;
      var visible = 0;
      $$(".card", sec).forEach(function (card) {
        var ok = !state.query || secMatch || card.getAttribute("data-search").indexOf(state.query) > -1;
        card.hidden = !ok;
        if (ok) { visible++; shown++; card.classList.add("in"); }
      });
      sec.hidden = visible === 0;
    });
    var empty = $("#empty");
    if (shown === 0 && state.query) {
      empty.textContent = "مفيش نتايج عن «" + raw.trim() + "». جرّب كلمة تانية زي «كشري» أو «عصير».";
      empty.hidden = false;
    } else {
      empty.hidden = true;
    }
  }

  /* ------------------------------------------------------------------ */
  /* التابات والحركة                                                    */
  /* ------------------------------------------------------------------ */

  function setActiveTab(id) {
    $$(".tab").forEach(function (t) {
      var on = t.getAttribute("data-goto") === id;
      t.setAttribute("aria-current", on ? "true" : "false");
      if (on && t.scrollIntoView) {
        var box = $("#tabs");
        var left = t.offsetLeft - box.clientWidth / 2 + t.clientWidth / 2;
        box.scrollTo({ left: left, behavior: "smooth" });
      }
    });
  }

  var lastSpy = 0;
  function spy() {
    var now = Date.now();
    if (now - lastSpy < 120) return;
    lastSpy = now;
    var secs = $$(".sec").filter(function (s) { return !s.hidden; });
    if (!secs.length) return;
    var top = 150, current = secs[0];
    secs.forEach(function (s) {
      if (s.getBoundingClientRect().top <= top) current = s;
    });
    setActiveTab(current.getAttribute("data-sec"));
  }

  function observe() {
    if (!("IntersectionObserver" in window)) {
      $$(".card").forEach(function (c) { c.classList.add("in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.05 });
    $$(".card").forEach(function (c) { io.observe(c); });
  }

  /* ------------------------------------------------------------------ */
  /* الشيت                                                              */
  /* ------------------------------------------------------------------ */

  function openSheet(title, bodyHTML, footHTML, mode) {
    state.sheetMode = mode;
    $("#sheetTitle").textContent = title;
    $("#sheetBody").innerHTML = bodyHTML;
    $("#sheetFoot").innerHTML = footHTML;
    $("#scrim").hidden = false;
    $("#sheet").hidden = false;
    state.sheetOpen = true;
    document.documentElement.style.overflow = "hidden";
    requestAnimationFrame(function () {
      $("#scrim").classList.add("show");
      $("#sheet").classList.add("show");
    });
    var link = waLink();
    var send = $("#send");
    if (send) send.setAttribute("href", link);
  }

  function closeSheet() {
    if (!state.sheetOpen) return;
    state.sheetOpen = false;
    state.sheetMode = null;
    $("#scrim").classList.remove("show");
    $("#sheet").classList.remove("show");
    document.documentElement.style.overflow = "";
    setTimeout(function () {
      if (state.sheetOpen) return;
      $("#scrim").hidden = true;
      $("#sheet").hidden = true;
    }, 450);
  }

  function artFor(id) {
    var rec = state.items[id];
    var si = state.data.sections.indexOf(rec.section);
    var ii = rec.section.items.indexOf(rec.item);
    return PALETTE[(si * 2 + ii) % PALETTE.length];
  }

  function badgesFor(it) {
    return (it.badges || []).map(function (b) {
      var cls = "badge";
      if (b === "حار") cls += " badge--hot";
      else if (b === "نباتي") cls += " badge--veg";
      else if (b === "جديد") cls += " badge--new";
      return '<span class="' + cls + '">' + esc(b) + "</span>";
    }).join(" ");
  }

  function openItem(id) {
    if (!state.items[id]) return;
    state.pending = { id: id, qty: 1 };
    openSheet(state.items[id].item.name, "", "", "item");
    renderItemSheet();
  }

  function renderItemSheet() {
    if (!state.pending) return;
    var id = state.pending.id;
    var q = state.pending.qty;
    var rec = state.items[id];
    var it = rec.item;
    var p = artFor(id);
    var cur = state.data.restaurant.currency || "ج.م";
    var badges = badgesFor(it);
    var inCart = state.qty[id] || 0;

    $("#sheetTitle").textContent = "تفاصيل الصنف";
    $("#sheetBody").innerHTML =
      '<div class="art" style="--a:' + p[0] + ";--b:" + p[1] + '"><span aria-hidden="true">' + esc(it.emoji || "🍽️") + "</span></div>" +
      "<h3>" + esc(it.name) + "</h3>" +
      (badges ? "<p>" + badges + "</p>" : "") +
      '<p class="long">' + esc(it.desc || "") + "</p>" +
      '<div class="sheet-price">' + money(it.price) + "<i>" + esc(cur) + "</i></div>" +
      '<div class="table-row"><span>الكمية</span>' +
        '<div class="stepper" style="margin-inline-start:auto">' +
          '<button type="button" data-pstep="-1" aria-label="أقل"><svg class="i"><use href="#i-minus"/></svg></button>' +
          '<span class="qty">' + q + "</span>" +
          '<button type="button" data-pstep="1" aria-label="أكتر"><svg class="i"><use href="#i-plus"/></svg></button>' +
        "</div></div>" +
      (inCart ? '<p class="hint" style="text-align:start;margin-top:10px">في طلبك ' + inCart + " من الصنف ده.</p>" : "");

    $("#sheetFoot").innerHTML =
      '<button class="btn-wa" type="button" data-add-sheet="' + id + '">' +
        '<svg class="i" aria-hidden="true"><use href="#i-plus"/></svg>' +
        "<span>أضف للطلب · " + money(it.price * q) + " " + esc(cur) + "</span></button>";
  }

  function openCart() {
    openSheet("طلبك", "", "", "cart");
    renderSheet();
  }

  function renderSheet() {
    if (!state.sheetOpen) return;
    var cur = state.data.restaurant.currency || "ج.م";
    var body = $("#sheetBody"), foot = $("#sheetFoot");

    if (!state.order.length) {
      body.innerHTML = '<p class="empty-order"><span aria-hidden="true">🧾</span>لسه مختارتش حاجة.<br>دوس على + جنب أي صنف وهيتحط هنا.</p>';
      foot.innerHTML = "";
      return;
    }

    var total = 0;
    var lines = state.order.map(function (id) {
      var rec = state.items[id];
      var q = state.qty[id] || 0;
      var sum = q * rec.item.price;
      total += sum;
      return '<li class="line">' +
          '<span><span class="line-name">' + esc(rec.item.name) + "</span>" +
          '<span class="line-sub">' + money(rec.item.price) + " " + esc(cur) + " للواحد</span></span>" +
          '<span class="stepper">' +
            '<button type="button" data-step="' + id + '" data-by="-1" aria-label="أقل"><svg class="i"><use href="#i-minus"/></svg></button>' +
            '<span class="qty">' + q + "</span>" +
            '<button type="button" data-step="' + id + '" data-by="1" aria-label="أكتر"><svg class="i"><use href="#i-plus"/></svg></button>' +
          "</span>" +
          '<span class="line-sum">' + money(sum) + "</span>" +
        "</li>";
    }).join("");

    body.innerHTML = '<ul class="lines">' + lines + "</ul>" +
      '<div class="table-row"><span>رقم الطاولة</span>' +
        '<input id="tableInput" type="text" inputmode="numeric" placeholder="اختياري" value="' + esc(state.table) + '" aria-label="رقم الطاولة" /></div>';

    foot.innerHTML =
      '<div class="totals"><span>الإجمالي</span><b>' + money(total) + " " + esc(cur) + "</b></div>" +
      '<a class="btn-wa" id="send" href="' + waLink() + '" target="_blank" rel="noopener">' +
        '<svg class="i" aria-hidden="true"><use href="#i-chat"/></svg><span>اطلب على واتساب</span></a>' +
      '<p class="hint">دوس وهتشوف معاينة الرسالة اللي بتوصل للمطعم في النسخة الحقيقية.</p>';
  }

  /* ------------------------------------------------------------------ */

  var toastT = null;
  function toast(msg) {
    var t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    requestAnimationFrame(function () { t.classList.add("show"); });
    clearTimeout(toastT);
    toastT = setTimeout(function () {
      t.classList.remove("show");
      setTimeout(function () { t.hidden = true; }, 300);
    }, 1700);
  }

  function fail(err) {
    $("#skeleton").hidden = true;
    $("#loadError").hidden = false;
    if (window.console) console.error(err);
  }

  var p = window.__menu || fetch("data/menu.json").then(function (r) { return r.json(); });
  p.then(start).catch(fail);
})();
