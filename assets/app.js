/* Thailand Night Detections viewer.
 * Loads catalog/files.csv once, then fetches a day's CSV only when that day is opened.
 * No GitHub API calls. Data comes from raw.githubusercontent.com on the live site
 * (always the newest main, even before Pages rebuilds) and from relative paths locally.
 */
(function () {
  "use strict";

  var REPO_RAW = "https://raw.githubusercontent.com/racorus/EOG-Product-Thailand/main/";
  var BASE = /github\.io$/.test(location.hostname) ? REPO_RAW : "";
  var PAGE = 50;
  var FILL = 999999;

  var TYPES = {
    VNF: {
      note: "Night-time thermal anomalies (active fires, flares) detected by VIIRS shortwave and longwave infrared bands.",
      lat: ["Lat_GMTCO", "Lat_DNB"], lon: ["Lon_GMTCO", "Lon_DNB"],
      cols: ["Date_LTZ", "Lat_GMTCO", "Lon_GMTCO", "Temp_BB", "RH", "Area_BB", "Rad_DNB", "Cloud_Mask", "QF_Detect"],
      labels: { Date_LTZ: "Local time", Lat_GMTCO: "Latitude", Lon_GMTCO: "Longitude", Temp_BB: "Temp (K)", RH: "Radiant heat (MW)", Area_BB: "Area (m²)", Rad_DNB: "DNB radiance", Cloud_Mask: "Cloud", QF_Detect: "QF detect" },
      popup: ["Date_LTZ", "Temp_BB", "RH"]
    },
    VBD: {
      note: "Boats and other offshore lights detected at night by the VIIRS Day/Night Band.",
      lat: ["Lat_DNB"], lon: ["Lon_DNB"],
      cols: ["Date_LTZ", "Lat_DNB", "Lon_DNB", "Rad_DNB", "QF_Detect", "EEZ", "MPA"],
      labels: { Date_LTZ: "Local time", Lat_DNB: "Latitude", Lon_DNB: "Longitude", Rad_DNB: "DNB radiance", QF_Detect: "QF detect", EEZ: "EEZ", MPA: "Marine protected area" },
      popup: ["Date_LTZ", "Rad_DNB", "EEZ"]
    }
  };
  var PRODUCTS = {
    "all-thailand": "All Thailand",
    "national-parks": "National Parks",
    "regional": "Thailand Regional",
    "marine-parks": "Marine National Parks"
  };
  var SAT = { npp: "Suomi NPP", j01: "NOAA-20", j02: "NOAA-21" };
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  var state = { type: "VNF", product: null, date: null, page: 0, allCols: false };
  var catalog = [];          // rows of catalog/files.csv
  var csvCache = new Map();  // path -> Promise<{header, rows, invalid}>
  var map = null, layer = null;
  var t0 = performance.now();

  var $ = function (s) { return document.querySelector(s); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "class") n.className = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function fmtInt(n) { return n == null || n === "" ? "–" : Number(n).toLocaleString("en-US"); }
  function fmtBytes(b) {
    b = Number(b);
    if (b >= 1048576) return (b / 1048576).toFixed(1) + " MB";
    if (b >= 1024) return Math.round(b / 1024) + " KB";
    return b + " B";
  }
  function fmtDate(iso, opts) {
    var p = iso.split("-").map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.toLocaleDateString("en-GB", Object.assign({ timeZone: "UTC" }, opts || { day: "numeric", month: "long", year: "numeric" }));
  }

  /* RFC-4180 CSV parser (quotes, embedded commas/newlines). */
  function parseCSV(text) {
    var rows = [], row = [], f = "", i = 0, q = false, n = text.length, c;
    while (i < n) {
      c = text.charCodeAt(i);
      if (q) {
        if (c === 34) { if (text.charCodeAt(i + 1) === 34) { f += '"'; i += 2; continue; } q = false; i++; continue; }
        f += text[i]; i++; continue;
      }
      if (c === 34) { q = true; i++; continue; }
      if (c === 44) { row.push(f); f = ""; i++; continue; }
      if (c === 10 || c === 13) {
        row.push(f); f = "";
        if (row.length > 1 || row[0] !== "") rows.push(row);
        row = [];
        if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
        i++; continue;
      }
      var j = i;
      while (j < n) { c = text.charCodeAt(j); if (c === 44 || c === 10 || c === 13 || c === 34) break; j++; }
      f += text.slice(i, j); i = j;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    return rows;
  }

  function loadCatalog() {
    return fetch(BASE + "catalog/files.csv", { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("catalog HTTP " + r.status);
      return r.text();
    }).then(function (t) {
      var rows = parseCSV(t), h = rows.shift();
      catalog = rows.map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; });
    });
  }

  function loadCSV(path) {
    if (!csvCache.has(path)) {
      var p = fetch(BASE + path).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.arrayBuffer();
      }).then(gunzipIfNeeded).then(function (buf) {
        var rows = parseCSV(new TextDecoder("utf-8").decode(buf));
        var header = rows.shift() || [];
        var spec = TYPES[state.type];
        var la = pick(header, spec.lat), lo = pick(header, spec.lon);
        var good = [], invalid = 0;
        rows.forEach(function (r) {
          var lat = parseFloat(r[la]), lon = parseFloat(r[lo]);
          if (la < 0 || !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { invalid++; return; }
          r._lat = lat; r._lon = lon; good.push(r);
        });
        return { header: header, rows: good, invalid: invalid, la: la, lo: lo };
      });
      p.catch(function () { csvCache.delete(path); });
      csvCache.set(path, p);
    }
    return csvCache.get(path);
  }
  /* .csv.gz is stored as real gzip; detect by magic bytes (a server may also have
     decoded it already). DecompressionStream where available, pako otherwise. */
  function gunzipIfNeeded(buf) {
    var b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    if (!(b[0] === 0x1f && b[1] === 0x8b)) return Promise.resolve(buf);
    if (window.DecompressionStream) {
      var ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(ds).arrayBuffer();
    }
    return loadPako().then(function (pako) { return pako.ungzip(new Uint8Array(buf)).buffer; });
  }
  var pakoP = null;
  function loadPako() {
    if (!pakoP) pakoP = new Promise(function (ok, fail) {
      var s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/pako@2.1.0/dist/pako_inflate.min.js";
      s.onload = function () { ok(window.pako); };
      s.onerror = function () { pakoP = null; fail(new Error("gzip support unavailable in this browser")); };
      document.head.appendChild(s);
    });
    return pakoP;
  }
  function downloadCSV(path, name, btn) {
    var label = btn.textContent; btn.disabled = true; btn.textContent = "Preparing…";
    fetch(BASE + path).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.arrayBuffer(); })
      .then(gunzipIfNeeded).then(function (buf) {
        var url = URL.createObjectURL(new Blob([buf], { type: "text/csv" }));
        var a = el("a", { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        btn.textContent = label; btn.disabled = false;
      }).catch(function (e) { btn.textContent = "Failed: " + e.message; btn.disabled = false; });
  }

  function pick(header, names) {
    for (var i = 0; i < names.length; i++) { var k = header.indexOf(names[i]); if (k >= 0) return k; }
    return -1;
  }

  /* ---------- derived views of the catalog ---------- */
  function products(type) {
    var m = {};
    catalog.forEach(function (r) { if (r.type === type) m[r.product] = (m[r.product] || new Set()).add(r.data_date); });
    return Object.keys(m).sort().map(function (p) { return { id: p, days: m[p].size }; });
  }
  function days(type, product) {
    var m = {};
    catalog.forEach(function (r) {
      if (r.type !== type || r.product !== product) return;
      var d = m[r.data_date] || (m[r.data_date] = { date: r.data_date, files: [], detections: null });
      d.files.push(r);
      if (r.kind === "csv" && r.detections !== "" && r.detections != null) d.detections = (d.detections || 0) + Number(r.detections);
    });
    return Object.keys(m).sort().map(function (k) { return m[k]; });
  }

  /* ---------- rendering ---------- */
  function renderControls() {
    document.body.dataset.type = state.type;
    document.querySelectorAll(".seg button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.type === state.type)); });
    $("#type-note").textContent = TYPES[state.type].note;
    var box = $("#products"); box.innerHTML = "";
    products(state.type).forEach(function (p) {
      box.appendChild(el("button", {
        type: "button", class: "chip", "aria-pressed": String(p.id === state.product),
        onclick: function () { go(state.type, p.id, null); }
      }, [PRODUCTS[p.id] || p.id, el("span", { class: "n", text: p.days + (p.days === 1 ? " day" : " days") })]));
    });
  }

  function renderDates(list) {
    var box = $("#dates"); box.innerHTML = "";
    if (!list.length) { box.appendChild(el("div", { class: "state", text: "No data yet for this product." })); return; }
    var month = "";
    list.slice().reverse().forEach(function (d) {
      var m = d.date.slice(0, 7);
      if (m !== month) { month = m; box.appendChild(el("div", { class: "month", text: MONTHS[Number(m.slice(5)) - 1] + " " + m.slice(0, 4) })); }
      var btn = el("button", {
        type: "button", class: "date-btn", "aria-current": String(d.date === state.date), "data-date": d.date,
        onclick: function () { go(state.type, state.product, d.date); }
      }, [fmtDate(d.date, { day: "numeric", month: "short", weekday: "short" }), el("span", { class: "n", text: d.detections == null ? "–" : fmtInt(d.detections) })]);
      box.appendChild(btn);
    });
    var cur = box.querySelector('[aria-current="true"]');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" });
  }

  function renderChart(list) {
    var svg = $("#chart"), NS = "http://www.w3.org/2000/svg";
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!list.length) { $("#trend-range").textContent = ""; return; }
    var W = svg.clientWidth || 800, H = 120, padL = 40, padB = 20, padT = 8;
    var start = Date.parse(list[0].date + "T00:00:00Z"), end = Date.parse(list[list.length - 1].date + "T00:00:00Z");
    var nDays = Math.round((end - start) / 864e5) + 1;
    var max = Math.max.apply(null, list.map(function (d) { return d.detections || 0; })) || 1;
    var step = Math.pow(10, Math.floor(Math.log10(max))), top = Math.ceil(max / step) * step;
    var plotW = W - padL - 4, plotH = H - padB - padT, bw = plotW / nDays;
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    function mk(tag, a, txt) { var n = document.createElementNS(NS, tag); for (var k in a) n.setAttribute(k, a[k]); if (txt != null) n.textContent = txt; svg.appendChild(n); return n; }
    [0, top / 2, top].forEach(function (v) {
      var y = padT + plotH - (v / top) * plotH;
      mk("line", { x1: padL, x2: W - 4, y1: y, y2: y, class: "grid" });
      mk("text", { x: padL - 6, y: y + 4, "text-anchor": "end", class: "axis" }, v >= 1000 ? (v / 1000) + "k" : String(v));
    });
    list.forEach(function (d) {
      var i = Math.round((Date.parse(d.date + "T00:00:00Z") - start) / 864e5);
      var v = d.detections || 0, h = Math.max(v ? 2 : 0, (v / top) * plotH);
      var bwid = Math.max(1, Math.min(bw * 0.7, 28)); var r = mk("rect", { x: padL + i * bw + (bw - bwid) / 2, y: padT + plotH - h, width: bwid, height: h, rx: Math.min(2, bw * 0.2), class: "bar" + (d.date === state.date ? " sel" : "") });
      var t = document.createElementNS(NS, "title"); t.textContent = fmtDate(d.date) + ": " + fmtInt(d.detections) + " detections"; r.appendChild(t);
      r.addEventListener("click", function () { go(state.type, state.product, d.date); });
    });
    mk("text", { x: padL, y: H - 4, class: "axis" }, fmtDate(list[0].date, { day: "numeric", month: "short" }));
    mk("text", { x: W - 4, y: H - 4, "text-anchor": "end", class: "axis" }, fmtDate(list[list.length - 1].date, { day: "numeric", month: "short", year: "numeric" }));
    $("#trend-range").textContent = list.length + " data dates, " + nDays + " calendar days";
  }

  function renderDay(day) {
    var box = $("#day"); box.innerHTML = "";
    if (!day) { box.appendChild(el("div", { class: "state", text: "Choose a date to see its detections." })); return; }
    var csvs = day.files.filter(function (f) { return f.kind === "csv"; });
    var sats = Array.from(new Set(day.files.map(function (f) { return f.satellite; }).filter(Boolean))).map(function (s) { return SAT[s] || s; });
    box.appendChild(el("div", { class: "day-head" }, [
      el("div", null, [
        el("h2", { text: fmtDate(day.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) }),
        el("p", { text: (PRODUCTS[state.product] || state.product) + (sats.length ? ", " + sats.join(" and ") : "") })
      ]),
      el("div", { class: "stats" }, [
        el("div", { class: "stat" }, [el("b", { text: day.detections == null ? "–" : fmtInt(day.detections) }), el("span", { text: "detections" })]),
        el("div", { class: "stat" }, [el("b", { text: String(day.files.length) }), el("span", { text: day.files.length === 1 ? "file" : "files" })])
      ])
    ]));

    var order = { csv: 0, kmz: 1, image: 2 }, kindLabel = { csv: "CSV", kmz: "KMZ", image: "PNG" };
    var ul = el("ul", { class: "files" });
    day.files.slice().sort(function (a, b) { return order[a.kind] - order[b.kind]; }).forEach(function (f) {
      var name = f.path.split("/").pop(), gz = /\.gz$/i.test(name);
      var extra = null;
      if (gz && f.kind === "csv") {
        var b = el("button", { type: "button", class: "linkbtn", text: "CSV" });
        b.addEventListener("click", function () { downloadCSV(f.path, name.replace(/\.gz$/i, ""), b); });
        extra = b;
      }
      ul.appendChild(el("li", null, [
        el("span", { class: "kind", text: kindLabel[f.kind] || f.kind }),
        el("span", { class: "name", title: name, text: name }),
        el("span", { class: "size", text: fmtBytes(f.bytes) }),
        el("span", { class: "dls" }, [extra, el("a", { class: "dl", href: BASE + f.path, download: name, text: gz ? ".gz" : "Download" })])
      ]));
    });
    box.appendChild(el("div", { class: "section" }, [
      el("div", { class: "section-head" }, [el("h3", { text: "Files" }), el("span", { class: "meta", text: "CSV tables are stored gzip-compressed (.csv.gz); KMZ opens in Google Earth" })]), ul]));

    var mapSec = el("div", { class: "section" }, [
      el("div", { class: "section-head" }, [el("h3", { text: "Map" }), el("span", { class: "meta", id: "map-meta" })]),
      el("div", { id: "map" })]);
    var tblSec = el("div", { class: "section", id: "tbl-sec" });
    box.appendChild(mapSec); box.appendChild(tblSec);
    initMap();

    if (!csvs.length) {
      $("#map-meta").textContent = "No CSV for this date";
      tblSec.appendChild(el("div", { class: "state", text: "EOG did not deliver a CSV table for this date. The KMZ and image above are available." }));
      return;
    }
    tblSec.appendChild(el("div", { class: "state loading", text: "Loading detections…" }));
    var want = state.type + "/" + state.product + "/" + day.date;
    Promise.all(csvs.map(function (f) { return loadCSV(f.path); })).then(function (parts) {
      if (want !== state.type + "/" + state.product + "/" + state.date) return;
      var merged = { header: parts[0].header, rows: [], invalid: 0, la: parts[0].la, lo: parts[0].lo };
      parts.forEach(function (p) { merged.rows = merged.rows.concat(p.rows); merged.invalid += p.invalid; });
      drawPoints(merged);
      state.data = merged;
      renderTable();
      if (!window.__ttfd) { window.__ttfd = Math.round(performance.now() - t0); }
    }).catch(function (e) {
      tblSec.innerHTML = "";
      tblSec.appendChild(el("div", { class: "state err", text: "Could not load the CSV: " + e.message }));
      $("#map-meta").textContent = "";
    });
  }

  function initMap() {
    if (map) { map.remove(); map = null; }
    if (!window.L) { $("#map").appendChild(el("div", { class: "state", text: "Map library could not load." })); return; }
    map = L.map("map", { preferCanvas: true, scrollWheelZoom: false, attributionControl: true }).setView([13.2, 101.0], 5);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
  }

  function drawPoints(d) {
    if (!map) return;
    var color = getComputedStyle(document.body).getPropertyValue("--accent").trim() || "#a8431c";
    var spec = TYPES[state.type];
    var idx = spec.popup.map(function (c) { return d.header.indexOf(c); });
    layer = L.featureGroup();
    d.rows.forEach(function (r) {
      var m = L.circleMarker([r._lat, r._lon], { radius: 3.5, weight: 1, color: color, fillColor: color, fillOpacity: 0.55, opacity: 0.9 });
      m.bindPopup(function () {
        var html = "<b>" + r._lat.toFixed(4) + ", " + r._lon.toFixed(4) + "</b>";
        spec.popup.forEach(function (c, i) { if (idx[i] >= 0) html += "<br>" + (spec.labels[c] || c) + ": " + esc(show(r[idx[i]])); });
        return html;
      });
      layer.addLayer(m);
    });
    layer.addTo(map);
    if (d.rows.length) map.fitBounds(layer.getBounds(), { padding: [24, 24], maxZoom: 10 });
    $("#map-meta").textContent = fmtInt(d.rows.length) + " points";
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function show(v) { return v === "" || v == null || Number(v) === FILL ? "–" : v; }

  function renderTable() {
    var d = state.data, sec = $("#tbl-sec"); if (!d || !sec) return;
    sec.innerHTML = "";
    var spec = TYPES[state.type];
    var cols = state.allCols ? d.header.map(function (_, i) { return i; })
      : spec.cols.map(function (c) { return d.header.indexOf(c); }).filter(function (i) { return i >= 0; });
    var pages = Math.max(1, Math.ceil(d.rows.length / PAGE));
    state.page = Math.min(state.page, pages - 1);
    var from = state.page * PAGE, slice = d.rows.slice(from, from + PAGE);
    var numeric = cols.map(function (i) { return slice.length && slice.every(function (r) { return r[i] === "" || !isNaN(r[i]); }); });

    var cb = el("input", { type: "checkbox", onchange: function (e) { state.allCols = e.target.checked; renderTable(); } });
    cb.checked = state.allCols;
    sec.appendChild(el("div", { class: "section-head" }, [
      el("h3", { text: "Detections table" }),
      el("label", { class: "toggle" }, [cb, "Show all " + d.header.length + " columns"])
    ]));
    var thead = el("tr", null, cols.map(function (i, k) { var h = d.header[i]; return el("th", { class: numeric[k] ? "num" : "", title: h, text: (!state.allCols && spec.labels[h]) || h }); }));
    var tbody = el("tbody");
    slice.forEach(function (r) {
      tbody.appendChild(el("tr", null, cols.map(function (i, k) {
        var v = show(r[i]);
        return el("td", { class: (numeric[k] ? "num" : "") + (v === "–" ? " na" : ""), text: v });
      })));
    });
    sec.appendChild(el("div", { class: "tbl-wrap" }, [el("table", null, [el("thead", null, [thead]), tbody])]));
    var info = d.rows.length ? (fmtInt(from + 1) + "–" + fmtInt(from + slice.length) + " of " + fmtInt(d.rows.length) + " detections") : "No detections";
    if (d.invalid) info += " (" + d.invalid + " placeholder row" + (d.invalid > 1 ? "s" : "") + " without coordinates hidden)";
    sec.appendChild(el("div", { class: "pager" }, [
      el("span", { text: info }),
      el("div", { class: "btns" }, [
        pagerBtn("First", 0, state.page === 0), pagerBtn("Previous", state.page - 1, state.page === 0),
        pagerBtn("Next", state.page + 1, state.page >= pages - 1), pagerBtn("Last", pages - 1, state.page >= pages - 1)
      ])
    ]));
  }
  function pagerBtn(label, page, disabled) {
    var b = el("button", { type: "button", class: "btn", onclick: function () { state.page = page; renderTable(); } }, [label]);
    b.disabled = disabled; return b;
  }

  /* ---------- state & routing ---------- */
  function go(type, product, date) {
    var prods = products(type);
    if (!product || !prods.some(function (p) { return p.id === product; })) {
      // default: the product with the newest data date
      var best = null;
      catalog.forEach(function (r) { if (r.type === type && (!best || r.data_date > best.data_date)) best = r; });
      product = best ? best.product : null;
    }
    var list = product ? days(type, product) : [];
    if (!date || !list.some(function (d) { return d.date === date; })) date = list.length ? list[list.length - 1].date : null;
    var changedDay = state.type !== type || state.product !== product || state.date !== date;
    state.type = type; state.product = product; state.date = date;
    if (changedDay) { state.page = 0; state.data = null; }
    var hash = "#" + [type, product, date].filter(Boolean).join("/");
    if (location.hash !== hash) history.replaceState(null, "", hash);
    renderControls();
    renderChart(list);
    renderDates(list);
    if (changedDay || !$("#map")) renderDay(list.filter(function (d) { return d.date === date; })[0]);
  }

  function fromHash() {
    var p = decodeURIComponent(location.hash.slice(1)).split("/");
    var type = TYPES[p[0]] ? p[0] : "VNF";
    state.date = undefined; // force render
    go(type, p[1], p[2]);
  }

  document.querySelectorAll(".seg button").forEach(function (b) {
    b.addEventListener("click", function () { if (b.dataset.type !== state.type) go(b.dataset.type, null, null); });
  });
  window.addEventListener("hashchange", fromHash);
  var rt; window.addEventListener("resize", function () {
    clearTimeout(rt); rt = setTimeout(function () { if (state.product) renderChart(days(state.type, state.product)); }, 150);
  });

  $("#catalog-link").href = BASE + "catalog/files.csv";
  loadCatalog().then(function () {
    var last = catalog.reduce(function (m, r) { return r.data_date > m ? r.data_date : m; }, "");
    if (last) $("#updated").textContent = "Latest data date: " + fmtDate(last);
    fromHash();
  }).catch(function (e) {
    $("#dates").innerHTML = "";
    $("#dates").appendChild(el("div", { class: "state err", text: "Could not load the catalog (" + e.message + "). Please reload." }));
    $("#day").appendChild(el("div", { class: "state err", text: "The data catalog is unavailable right now." }));
  });
})();
